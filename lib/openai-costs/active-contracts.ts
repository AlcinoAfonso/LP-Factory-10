import type {
  OpenAiConfigurationSource,
  OpenAiReasoningEffort,
  OpenAiWorkloadEnvironment,
  OpenAiWorkloadFailureCategory,
  OpenAiWorkloadId,
  OpenAiWorkloadUsage,
} from "../openai-workloads";

export const OPENAI_ACTIVE_COST_CONTRACT_VERSION = "e21.5.6-v2";
export const OPENAI_RETIRED_COST_WORKLOAD_IDS = ["landing_page_dynamic_market_research", "taxon_input_catalog_sufficiency_evaluation"] as const;

export type OpenAiRetiredCostWorkloadId = (typeof OPENAI_RETIRED_COST_WORKLOAD_IDS)[number];
export type OpenAiCostWorkloadId = OpenAiWorkloadId | "landing_page_creative";
export type OpenAiCostReadWorkloadId = OpenAiCostWorkloadId | OpenAiRetiredCostWorkloadId;

export type OpenAiCostEnvironment = Exclude<OpenAiWorkloadEnvironment, "unknown">;
export type OpenAiCostExecutionOrigin = "runtime" | "administrative_proof";
export type OpenAiCostUniverse = "lp_factory" | "client";
export type OpenAiCostAttributionStatus = "attributed" | "unassigned";
export type OpenAiCostResult = "success" | "failure";
export type OpenAiEconomicDimensionStatus = "v3_operation_period" | "v2_active" | "v1_fallback";

export const openAiCostActionKinds = [
  "category_3_generate", "communication_base_generate", "communication_base_adjust",
  "niche_resolution", "initial_attendance", "landing_page_create",
] as const;
export type OpenAiCostActionKind = (typeof openAiCostActionKinds)[number];
export type OpenAiCostOccurrenceDimensions = Readonly<{
  action: OpenAiCostActionKind;
  product: Readonly<{ type: "communication_base" | "landing_page"; instanceId: string }> | null;
}>;

export type OpenAiCostEconomicEvent =
  | Readonly<{
      kind: "landing_page";
      eventId: string;
      landingPageId: string;
    }>
  | Readonly<{
      kind: "niche_resolution";
      eventId: string;
    }>
  | Readonly<{
      kind: "lp_factory_internal";
      eventId: string;
      taxonId: string | null;
    }>;

export type OpenAiCostEconomicContext = Readonly<{
  universe: OpenAiCostUniverse;
  attributionStatus: OpenAiCostAttributionStatus;
  accountId: string | null;
  event?: OpenAiCostEconomicEvent | null;
  occurrenceDimensions?: OpenAiCostOccurrenceDimensions;
}>;

export type OpenAiCostExecutionContext = Readonly<{
  executionId: string;
  occurrenceId?: string;
  workload: OpenAiCostWorkloadId;
  environment: OpenAiCostEnvironment;
  executionOrigin: OpenAiCostExecutionOrigin;
  economicContext: OpenAiCostEconomicContext;
  baselineReference?: string | null;
  baselineVersion?: string | null;
  startedAt: string;
}>;

export type OpenAiCostOperationContext = Readonly<{
  operationId: string;
  admissionScope?: Readonly<{ environment: OpenAiCostEnvironment; workload: OpenAiCostWorkloadId }>; 
  executionId: string;
  sequence: number;
  retryOfOperationId?: string | null;
  model: string;
  reasoningEffort: OpenAiReasoningEffort | "not_applicable";
  configurationSource: OpenAiConfigurationSource | "github_actions_default_reference";
  configurationRevision: string;
  promptVersion?: string | null;
  contractVersion?: string | null;
  requestId?: string | null;
  startedAt: string;
}>;

export type OpenAiImageGenerationEvidence = Readonly<{
  requested: boolean;
  model: string | null;
  callCount: number | null;
  inputTokens: number | null;
  textInputTokens: number | null;
  imageInputTokens: number | null;
  outputTokens: number | null;
  imageOutputTokens: number | null;
  textOutputTokens: number | null;
  totalTokens: number | null;
  cachedTokens: number | null;
  cachedImageTokens: number | null;
  cachedTextTokens: number | null;
}>;

export type OpenAiCostOperationTerminal = Readonly<{
  operationId: string;
  result: OpenAiCostResult;
  failureCategory?: OpenAiWorkloadFailureCategory | null;
  httpStatus?: number | null;
  providerResponseId?: string | null;
  providerRequestId?: string | null;
  providerErrorCode?: string | null;
  providerErrorType?: string | null;
  usage?: OpenAiWorkloadUsage | null;
  requestedServiceTier?: string | null;
  appliedServiceTier?: string | null;
  appliedModel?: string | null;
  modality?: string | null;
  transcriptionUsage?: OpenAiTranscriptionUsage;
  cacheWriteTokens30m?: number | null;
  cacheWriteTokens12h?: number | null;
  webSearchCallCount?: number | null;
  webSearchRequested?: boolean;
  imageGeneration?: OpenAiImageGenerationEvidence | null;
  finishedAt: string;
}>;

export type OpenAiTranscriptionUsage = Readonly<
  { type: "duration"; seconds: string } | { type: "tokens" } | { type: "unavailable" }
>;

export type OpenAiCostExecutionTerminal = Readonly<{
  executionId: string;
  result: OpenAiCostResult;
  failureCategory?: OpenAiWorkloadFailureCategory | null;
  finishedAt: string;
}>;

export type OpenAiCostOccurrenceContext = Readonly<{
  occurrenceId: string;
  environment: OpenAiCostEnvironment;
  executionOrigin: OpenAiCostExecutionOrigin;
  economicContext: Pick<OpenAiCostEconomicContext, "universe" | "accountId">;
}>;

export type OpenAiCostTrackingAdapter = Readonly<{
  startExecution(input: OpenAiCostExecutionContext): Promise<boolean>;
  startOperation(input: OpenAiCostOperationContext): Promise<boolean>;
  finishOperation(input: OpenAiCostOperationTerminal): Promise<void>;
  finishExecution(input: OpenAiCostExecutionTerminal): Promise<void>;
  closeOccurrence?(input: OpenAiCostOccurrenceContext): Promise<boolean>;
}>;

export type OpenAiCostRecorder = OpenAiCostTrackingAdapter;

export type OpenAiActiveCostOperation = Readonly<{
  transcriptionUsage?: OpenAiTranscriptionUsage | null;
  imageGeneration?: Readonly<{
    model: string | null;
    callCount: number | null;
    calculatedCostUsd: string | null;
  }> | null;
  operationId: string;
  sequence: number;
  retryOfOperationId: string | null;
  model: string;
  reasoningEffort: OpenAiReasoningEffort | "not_applicable";
  configurationSource: OpenAiConfigurationSource | "github_actions_default_reference";
  configurationRevision: string;
  promptVersion: string | null;
  contractVersion: string | null;
  startedAt: string;
  finishedAt: string | null;
  result: OpenAiCostResult | null;
  failureCategory: string | null;
  inputTokens: number | null;
  cachedInputTokens: number | null;
  cacheWriteTokens: number | null;
  outputTokens: number | null;
  reasoningTokens: number | null;
  totalTokens: number | null;
  webSearchCallCount: number | null;
  webSearchToolVersion: string | null;
  webSearchPricePerCallUsd: string | null;
  pricingVersion: string | null;
  pricingEffectiveAt: string | null;
  requestedServiceTier?: string | null;
  appliedServiceTier?: string | null;
  appliedModel?: string | null;
  pricingModel?: string | null;
  modality?: string | null;
  contextBand?: string | null;
  cacheWriteTokens30m?: number | null;
  cacheWriteTokens12h?: number | null;
  costStatus: "calculated" | "unavailable";
  costUnavailableReason: string | null;
  costUsd: string | null;
}>;

export type OpenAiActiveCostExecution = Readonly<{
  executionId: string;
  occurrence?: Readonly<{
    id: string;
    closedAt: string | null;
    dimensions: OpenAiCostOccurrenceDimensions | null;
  }> | null;
  workload: OpenAiCostReadWorkloadId;
  environment: OpenAiCostEnvironment;
  executionOrigin: OpenAiCostExecutionOrigin;
  universe: OpenAiCostUniverse;
  attributionStatus: OpenAiCostAttributionStatus;
  accountId: string | null;
  accountName: string | null;
  economicEvent: OpenAiCostEconomicEvent | null;
  landingPageName: string | null;
  taxonName: string | null;
  baselineReference: string | null;
  baselineVersion: string | null;
  startedAt: string;
  finishedAt: string | null;
  result: OpenAiCostResult | null;
  failureCategory: string | null;
  calculatedCostUsd: string;
  pendingOperationCount: number;
  unavailableOperationCount: number;
  operations: readonly OpenAiActiveCostOperation[];
}>;

export type OpenAiActiveCostGroup = Readonly<{
  universe: OpenAiCostUniverse;
  attributionStatus: OpenAiCostAttributionStatus;
  accountId: string | null;
  workload: OpenAiCostReadWorkloadId;
  calculatedCostUsd: string;
  executionCount: number;
  operationCount: number;
  pendingOperationCount: number;
  unavailableOperationCount: number;
}>;

export type OpenAiActiveCostCoverage = Readonly<{
  environment: OpenAiCostEnvironment;
  workload: OpenAiCostReadWorkloadId;
  activatedAt: string;
  contractVersion: string;
}>;

export type OpenAiActiveCostModelGroup = Readonly<{
  model: string | null;
  calculatedCostUsd: string | null;
  operationCount: number;
  pendingOperationCount: number;
  unavailableOperationCount: number;
}>;

export type OpenAiActiveCostReadModel = Readonly<{
  economicDimensionStatus: OpenAiEconomicDimensionStatus;
  totalCalculatedUsd: string;
  executionCount: number;
  operationCount: number;
  pendingOperationCount: number;
  unavailableOperationCount: number;
  unassignedExecutionCount: number;
  internalUpdatedAt: string | null;
  coverage: readonly OpenAiActiveCostCoverage[];
  groups: readonly OpenAiActiveCostGroup[];
  modelGroups: readonly OpenAiActiveCostModelGroup[];
  executions: readonly OpenAiActiveCostExecution[];
}>;

export type OpenAiActiveCostReadResult =
  | Readonly<{ ok: true; value: OpenAiActiveCostReadModel }>
  | Readonly<{
      ok: false;
      error: Readonly<{
        code: "READ_FAILED" | "INVALID_RESPONSE" | "PAGINATION_INCOMPLETE";
        message: string;
      }>;
    }>;

export type OpenAiActiveCostFilters = Readonly<{
  universe?: OpenAiCostUniverse | null;
  accountId?: string | null;
  workload?: OpenAiCostReadWorkloadId | null;
  product?: "communication_base" | "landing_page" | "unlinked" | null;
}>;

export function communicationBaseCostContext(
  accountId: string,
  action: Extract<OpenAiCostActionKind, "category_3_generate" | "communication_base_generate" | "communication_base_adjust">,
): OpenAiCostEconomicContext {
  return {
    ...clientOpenAiCostContext(accountId),
    occurrenceDimensions: { action, product: { type: "communication_base", instanceId: accountId } },
  };
}

export function landingPageCostContext(accountId: string, landingPageId: string): OpenAiCostEconomicContext {
  return {
    ...clientOpenAiCostContext(accountId),
    // This identity belongs to account_landing_page_records; legacy landing_page economic events are forbidden.
    occurrenceDimensions: { action: "landing_page_create", product: { type: "landing_page", instanceId: landingPageId } },
  };
}

export function clientOpenAiCostContext(
  accountId: string,
  event: Extract<OpenAiCostEconomicEvent, { kind: "landing_page" | "niche_resolution" }> | null = null,
): OpenAiCostEconomicContext {
  return {
    universe: "client", attributionStatus: "attributed", accountId, event,
    ...(event?.kind === "niche_resolution" && {
      occurrenceDimensions: { action: "niche_resolution", product: null },
    }),
  };
}

export const lpFactoryOpenAiCostContext: OpenAiCostEconomicContext = Object.freeze({
  universe: "lp_factory",
  attributionStatus: "attributed",
  accountId: null,
  event: null,
});

export function lpFactoryOpenAiEventCostContext(
  event: Extract<OpenAiCostEconomicEvent, { kind: "lp_factory_internal" }>,
): OpenAiCostEconomicContext {
  return { ...lpFactoryOpenAiCostContext, event };
}
