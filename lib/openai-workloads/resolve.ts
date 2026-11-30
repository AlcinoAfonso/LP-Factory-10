import { isValidOpenAiServiceTierSnapshot } from "./service-tier";
import type {
  OpenAiOperationalConfiguration,
  OpenAiOperationalConfigurationReader,
  OpenAiProductWorkloadDefinition,
  OpenAiWorkloadDefinition,
  OpenAiWorkloadEnvironment,
  OpenAiWorkloadInventoryItem,
  ResolveOpenAiProductWorkloadResult,
  ResolvedOpenAiProductWorkload,
} from "./contracts";
import {
  openAiWorkloadRegistry,
} from "./registry";

export type OpenAiWorkloadResolverDependencies = Readonly<{
  operationalConfigurationEnabled?: string | null;
  readOperationalConfiguration?: OpenAiOperationalConfigurationReader;
}>;

const inventory = deepFreeze(
  openAiWorkloadRegistry.map(toInventoryItem),
) as readonly OpenAiWorkloadInventoryItem[];

export async function resolveOpenAiProductWorkload(
  workloadId: string,
  environment: OpenAiWorkloadEnvironment,
  dependencies: OpenAiWorkloadResolverDependencies = {},
): Promise<ResolveOpenAiProductWorkloadResult> {
  const workload = findWorkload(workloadId);
  if (!workload) {
    return failure(
      "UNKNOWN_WORKLOAD",
      `Unknown OpenAI workload: ${workloadId}`,
    );
  }
  if (workload.configurationKind !== "effective") {
    return failure(
      "NOT_PRODUCT_RUNTIME_WORKLOAD",
      `OpenAI workload is not available to product runtime: ${workloadId}`,
    );
  }
  if (!isTextWorkload(workload)) {
    return failure(
      "NOT_TEXT_PRODUCT_WORKLOAD",
      `OpenAI workload is not a Responses text workload: ${workloadId}`,
    );
  }

  if (environment === "unknown") return unknownEnvironmentFailure();
  if (environment === "development") {
    return success(toResolvedProductWorkload(workload));
  }

  const operational = await readOperationalConfiguration(
    { environment, workload: workload.id },
    dependencies,
  );
  if (!operational.ok) return operational.error;
  if (
    operational.value.apiKind !== "responses_text" ||
    operational.value.workload !== workload.id ||
    operational.value.environment !== environment ||
    !isDecimalRevision(operational.value.revision) ||
    !isTechnicalModel(operational.value.model) ||
    (workload.id === "landing_page_creative" ? !isTechnicalModel(operational.value.imageModel ?? "") : operational.value.imageModel != null) ||
    !isValidOpenAiServiceTierSnapshot(operational.value.model, operational.value.serviceTier, workload.id)
  ) {
    return failure(
      "OPERATIONAL_CONFIGURATION_INVALID",
      `Invalid active operational configuration: ${workload.id}`,
    );
  }

  return success(
    toResolvedProductWorkload(workload, {
      model: operational.value.model,
      imageModel: operational.value.imageModel ?? null,
      serviceTier: operational.value.serviceTier ?? null,
      reasoningEffort: operational.value.reasoningEffort,
      source: "supabase_operational",
      revision: operational.value.revision,
    }),
  );
}

export function listOpenAiWorkloadInventory(): readonly OpenAiWorkloadInventoryItem[] {
  return inventory;
}

function findWorkload(workloadId: string): OpenAiWorkloadDefinition | undefined {
  return openAiWorkloadRegistry.find((candidate) => candidate.id === workloadId);
}

function unknownEnvironmentFailure(): Extract<
  ResolveOpenAiProductWorkloadResult,
  { ok: false }
> {
  return failure(
    "UNKNOWN_ENVIRONMENT",
    "OpenAI workload environment could not be resolved",
  );
}

async function readOperationalConfiguration(
  input: Readonly<{
    environment: "production" | "preview";
    workload: OpenAiProductWorkloadDefinition["id"];
  }>,
  dependencies: OpenAiWorkloadResolverDependencies,
): Promise<
  | Readonly<{ ok: true; value: OpenAiOperationalConfiguration }>
  | Readonly<{
      ok: false;
      error: Extract<ResolveOpenAiProductWorkloadResult, { ok: false }>;
    }>
> {
  const reader =
    dependencies.readOperationalConfiguration ??
    (await import("./adapters/operationalConfigurationAdapter"))
      .readOpenAiOperationalConfiguration;
  const result = await reader(input);
  if (!result.ok) {
    return {
      ok: false,
      error: failure(
        result.error.code === "READ_FAILED"
          ? "OPERATIONAL_CONFIGURATION_READ_FAILED"
          : "OPERATIONAL_CONFIGURATION_INVALID",
        result.error.message,
      ),
    };
  }
  return { ok: true, value: result.value };
}

function toInventoryItem(
  workload: OpenAiWorkloadDefinition,
): OpenAiWorkloadInventoryItem {
  if (workload.configurationKind === "effective") {
    return toInventoryProductWorkload(workload as OpenAiProductWorkloadDefinition);
  }

  return deepFreeze({
    id: workload.id,
    displayName: workload.displayName,
    classification: workload.classification,
    configurationKind: workload.configurationKind,
    consumer: workload.consumer,
    fallback: workload.fallback,
    model: workload.configuration.model,
    reasoningEffort: workload.configuration.reasoningEffort,
    source: workload.configuration.source,
    revision: workload.configuration.revision,
    effectiveConfigurationVerified: false,
  });
}

function toInventoryProductWorkload(
  workload: OpenAiProductWorkloadDefinition,
): Extract<OpenAiWorkloadInventoryItem, { apiKind: "responses_text" }> {
  return deepFreeze({
    ...toResolvedProductWorkload(workload),
    source: "repo_catalog" as const,
  });
}

function toResolvedProductWorkload(
  workload: OpenAiProductWorkloadDefinition,
  configuration: Readonly<{
    model: string;
    imageModel?: string | null;
    reasoningEffort: OpenAiProductWorkloadDefinition["configuration"]["reasoningEffort"];
    source: ResolvedOpenAiProductWorkload["source"];
    revision: string;
    serviceTier?: ResolvedOpenAiProductWorkload["serviceTier"];
  }> = workload.configuration,
): ResolvedOpenAiProductWorkload {
  return deepFreeze({
    id: workload.id,
    displayName: workload.displayName,
    classification: workload.classification,
    configurationKind: workload.configurationKind,
    apiKind: workload.configuration.apiKind,
    consumer: workload.consumer,
    fallback: workload.fallback,
    model: configuration.model,
    imageModel: configuration.imageModel ?? null,
    serviceTier: configuration.serviceTier ?? null,
    reasoningEffort: configuration.reasoningEffort,
    source: configuration.source,
    revision: configuration.revision,
    effectiveConfigurationVerified: true,
    webSearch: workload.webSearch,
  });
}

function isTextWorkload(
  workload: OpenAiWorkloadDefinition,
): workload is OpenAiProductWorkloadDefinition {
  return (
    workload.configurationKind === "effective" &&
    workload.configuration.apiKind === "responses_text"
  );
}

function isDecimalRevision(value: string) {
  return /^[1-9]\d*$/.test(value);
}

function isTechnicalModel(value: string) {
  return value.length <= 128 && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value);
}

function success<T>(value: T): Readonly<{ ok: true; value: T }> {
  return deepFreeze({ ok: true, value });
}

function failure(
  code: Extract<ResolveOpenAiProductWorkloadResult, { ok: false }>["error"]["code"],
  message: string,
): Extract<ResolveOpenAiProductWorkloadResult, { ok: false }> {
  return deepFreeze({ ok: false, error: { code, message } });
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    for (const nested of Object.values(value)) deepFreeze(nested);
    Object.freeze(value);
  }
  return value;
}
