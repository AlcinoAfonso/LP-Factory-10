import "server-only";

import { createHash } from "node:crypto";
import {
  confirmOpenAiCostAdmission, landingPageCostContext, openAiCostRecorder,
  openAiCostImageGenerationEvidence, openAiCostResponseEvidence, openAiCostWebSearchCallCount,
  type OpenAiCostOperationTerminal,
} from "../openai-costs";
import { activeCostTrackingAdapter } from "../openai-costs/adapters/activeCostTrackingAdapter";
import { parseOpenAiProviderErrorMetadata } from "../openai-costs/provider-error-metadata";
import type { CreativeBackgroundConfiguration, CreativeBackgroundRun } from "./creative-background-persistence";

export function creativeOccurrence(accountId: string, landingPageId: string, environment: CreativeBackgroundRun["environment"]) {
  const hex = createHash("sha256").update(JSON.stringify(["d23-creative", accountId, landingPageId, environment])).digest("hex");
  return {
    occurrenceId: [hex.slice(0, 8), hex.slice(8, 12), "8" + hex.slice(13, 16), "8" + hex.slice(17, 20), hex.slice(20, 32)].join("-"),
    environment, economicContext: landingPageCostContext(accountId, landingPageId), executionOrigin: "runtime",
  } as const;
}

export function admitCreativeBackground(run: CreativeBackgroundRun) {
  const { accountId, landingPageId, environment, id, configuration, startedAt } = run;
  if (!startedAt) return false;
  // Each of the two tables has its own key. The generation UUID binds both financial records.
  return confirmOpenAiCostAdmission(openAiCostRecorder, {
    ...creativeOccurrence(accountId, landingPageId, environment),
    executionId: id, workload: "landing_page_creative", startedAt,
  }, {
    operationId: id, executionId: id, sequence: 1, model: configuration.model,
    reasoningEffort: configuration.reasoningEffort, configurationSource: configuration.source,
    configurationRevision: configuration.revision, promptVersion: configuration.promptVersion,
    requestId: id, startedAt,
  });
}

export type CreativeBackgroundTerminal = Omit<OpenAiCostOperationTerminal, "operationId"> & {
  executionResult?: "success" | "failure";
  executionFinishedAt?: string;
  additionalOperations?: OpenAiCostOperationTerminal[];
};

export function creativeTerminalEvidence(
  configuration: CreativeBackgroundConfiguration,
  input: {
    result: CreativeBackgroundTerminal["result"];
    failureCategory?: CreativeBackgroundTerminal["failureCategory"];
    response?: Record<string, unknown>;
    responseId?: string;
    httpStatus?: number;
    providerRequestId?: string | null;
  },
): CreativeBackgroundTerminal {
  const { response, responseId, ...terminal } = input;
  return {
    ...terminal, ...openAiCostResponseEvidence(response),
    providerResponseId: responseId,
    ...parseOpenAiProviderErrorMetadata(response),
    requestedServiceTier: configuration.serviceTier,
    imageGeneration: openAiCostImageGenerationEvidence(response, true, configuration.imageModel),
    webSearchCallCount: openAiCostWebSearchCallCount(response, true),
    webSearchRequested: true,
    finishedAt: new Date().toISOString(),
  };
}

export async function finishCreativeBackgroundFinance(run: CreativeBackgroundRun, terminal: CreativeBackgroundTerminal) {
  // The existing recorder's synchronous finish is best-effort. Here the existing adapter
  // must confirm both idempotent writes before acknowledging completion.
  await activeCostTrackingAdapter.finishOperation({ ...terminal, operationId: run.id });
  await Promise.all(terminal.additionalOperations?.map((operation) => activeCostTrackingAdapter.finishOperation(operation)) ?? []);
  await activeCostTrackingAdapter.finishExecution({
    executionId: run.id, result: terminal.executionResult ?? terminal.result,
    failureCategory: terminal.executionResult === "failure" ? "provider_error" : terminal.failureCategory,
    finishedAt: terminal.executionFinishedAt ?? terminal.finishedAt,
  });
}

export async function hasCreativeBackgroundAdmission(
  client: Parameters<typeof import("./creative-background-persistence").readCreativeBackground>[0],
  run: CreativeBackgroundRun,
) {
  const occurrence = creativeOccurrence(run.accountId, run.landingPageId, run.environment);
  const [execution, operation] = await Promise.all([
    client.from("openai_cost_executions").select("id").eq("id", run.id)
      .eq("account_id", run.accountId).eq("environment", run.environment)
      .eq("workload", "landing_page_creative").eq("occurrence_id", occurrence.occurrenceId).maybeSingle(),
    client.from("openai_cost_operations").select("id").eq("id", run.id)
      .eq("execution_id", run.id).eq("request_id", run.id).maybeSingle(),
  ]);
  if (execution.error || operation.error) throw new Error("landing_page_background_admission_unavailable");
  return !!execution.data && !!operation.data;
}
