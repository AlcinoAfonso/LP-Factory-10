import type {
  OpenAiManagedWorkloadEnvironment,
  OpenAiOperationalConfigurationReader,
  ResolvedOpenAiProductWorkload,
} from "@/openai-workloads";
import type { StageTwoDraft } from "@/communication-base/ai-core";
import { parseSectionValue } from "@/communication-base/policy";
import { getCommunicationSection } from "@/communication-base/registry";

export type OpenAiCandidateProofMetadata = Readonly<{
  transcription_model?: string;
  transcription_provider_request_id?: string;
  schema_version: 1;
  proof_kind: "operational";
  proof_result: "approved";
  request_id: string;
  provider_request_id: string | null;
  latency_ms: number | null;
  contract_version: 1;
  source: "openai_api";
  requested_service_tier?: string;
  applied_service_tier?: string | null;
}>;

export type OpenAiCandidateProofAttempt =
  | Readonly<{
      ok: true;
      providerRequestId: string | null;
      latencyMs: number | null;
    }>
  | Readonly<{ ok: false; code: "configuration" | "provider" | "contract" }>;

export function isResearchedCommunicationStageTwoProof(draft: StageTwoDraft): boolean {
  const suggestion = draft.suggestions[0];
  const section = getCommunicationSection("market_insights");
  const normalizedValue = section && suggestion?.key === section.key
    ? parseSectionValue(section, suggestion.value)
    : null;
  return draft.researched && draft.suggestions.length === 1 &&
    draft.sources.length > 0 && Array.isArray(normalizedValue) && normalizedValue.length > 0;
}

type ProductProof = (
  workload: ResolvedOpenAiProductWorkload,
  environment: OpenAiManagedWorkloadEnvironment,
  apiKey: string,
  requestId: string,
) => Promise<OpenAiCandidateProofAttempt>;

export type OpenAiCandidateProofDependencies = Readonly<{
  niche: ProductProof;
  attendance: ProductProof;
  commercial: ProductProof;
  communicationStageOne: ProductProof;
  communicationStageTwo: ProductProof;
}>;

export async function runOpenAiCandidateProofCore(
  workload: ResolvedOpenAiProductWorkload,
  environment: OpenAiManagedWorkloadEnvironment,
  apiKey: string,
  requestId: string,
  dependencies: OpenAiCandidateProofDependencies,
): Promise<
  | Readonly<{ ok: true; metadata: OpenAiCandidateProofMetadata }>
  | Readonly<{ ok: false; code: "configuration" | "provider" | "contract" }>
> {
  const normalizedKey = apiKey.trim();
  const normalizedRequestId = technicalId(requestId);
  if (!normalizedKey || !normalizedRequestId) {
    return { ok: false, code: "configuration" };
  }

  let attempt: OpenAiCandidateProofAttempt;
  switch (workload.id) {
    case "pending_setup_conversation":
      attempt = await dependencies.attendance(workload, environment, normalizedKey, normalizedRequestId);
      break;
    case "niche_resolution":
      attempt = await dependencies.niche(
        workload,
        environment,
        normalizedKey,
        normalizedRequestId,
      );
      break;
    case "commercial_activation_draft_generation":
      attempt = await dependencies.commercial(
        workload,
        environment,
        normalizedKey,
        normalizedRequestId,
      );
      break;
    case "communication_base_stage1_assistance":
      attempt = await dependencies.communicationStageOne(
        workload, environment, normalizedKey, normalizedRequestId,
      );
      break;
    case "communication_base_stage2_intelligence":
      attempt = await dependencies.communicationStageTwo(
        workload, environment, normalizedKey, normalizedRequestId,
      );
      break;
    default:
      return { ok: false, code: "configuration" };
  }

  if (!attempt.ok) return attempt;
  return {
    ok: true,
    metadata: {
      schema_version: 1,
      proof_kind: "operational",
      proof_result: "approved",
      request_id: normalizedRequestId,
      provider_request_id: technicalId(attempt.providerRequestId),
      latency_ms: boundedLatency(attempt.latencyMs),
      contract_version: 1,
      source: "openai_api",
    },
  };
}

function technicalId(value: unknown) {
  if (typeof value !== "string") return null;
  const normalized = value.trim();
  return normalized.length >= 1 &&
    normalized.length <= 128 &&
    /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(normalized)
    ? normalized
    : null;
}

function boundedLatency(value: unknown) {
  return typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 0 &&
    value <= 900_000
    ? value
    : null;
}

export function proofResolver(
  workload: ResolvedOpenAiProductWorkload,
  environment: OpenAiManagedWorkloadEnvironment,
) {
  const readOperationalConfiguration: OpenAiOperationalConfigurationReader =
    async () => ({
      ok: true,
      value: {
        environment,
        workload: workload.id,
        apiKind: workload.apiKind,
        model: workload.model,
        reasoningEffort: workload.reasoningEffort,
        serviceTier: workload.serviceTier ?? null,
        revision: "1",
      },
    });
  return {
    operationalConfigurationEnabled: "true",
    readOperationalConfiguration,
  } as const;
}
