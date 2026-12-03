import type {
  OpenAiCostExecutionContext,
  OpenAiCostExecutionTerminal,
  OpenAiCostOperationContext,
  OpenAiCostOperationTerminal,
} from "../active-contracts";
import type { OpenAiCostFinancialTerminal } from "../pricing";
import { calculateOpenAiOperationCost, unavailableOpenAiOperationCost } from "../pricing";

export class OpenAiCostTrackingPersistenceError extends Error {
  constructor(readonly kind: "conflict" | "unavailable") {
    super(`openai_cost_persistence_${kind}`);
  }
}

export function openAiCostPersistenceFailure(error: unknown) {
  return error instanceof OpenAiCostTrackingPersistenceError && error.kind === "conflict"
    ? { status: 409 as const, code: "persistence_conflict" as const }
    : { status: 503 as const, code: "persistence_unavailable" as const };
}

export function executionStartRpc(input: OpenAiCostExecutionContext) {
  const event = input.economicContext.event ?? null;
  return {
    p_id: input.executionId,
    p_workload: input.workload,
    p_environment: input.environment,
    p_execution_origin: input.executionOrigin,
    p_universe: input.economicContext.universe,
    p_attribution_status: input.economicContext.attributionStatus,
    p_account_id: input.economicContext.accountId,
    p_economic_event_kind: event?.kind ?? null,
    p_economic_event_id: event?.eventId ?? null,
    p_landing_page_id: event?.kind === "landing_page" ? event.landingPageId : null,
    p_taxon_id: event?.kind === "lp_factory_internal" ? event.taxonId : null,
    p_baseline_reference: clean(input.baselineReference),
    p_baseline_version: clean(input.baselineVersion),
    p_started_at: input.startedAt,
  };
}

export function legacyExecutionStartRpc(input: OpenAiCostExecutionContext) {
  const payload = executionStartRpc(input);
  const {
    p_economic_event_kind: _eventKind,
    p_economic_event_id: _eventId,
    p_landing_page_id: _landingPageId,
    p_taxon_id: _taxonId,
    ...legacy
  } = payload;
  return legacy;
}

export function isExpectedMissingRpcError(error: unknown, rpcName: string) {
  if (!error || typeof error !== "object" || Array.isArray(error)) return false;
  const record = error as Record<string, unknown>;
  return record.code === "PGRST202" &&
    typeof record.message === "string" &&
    record.message.includes(`public.${rpcName}(`);
}

export function operationStartRpc(input: OpenAiCostOperationContext) {
  return {
    p_id: input.operationId,
    p_execution_id: input.executionId,
    p_sequence: input.sequence,
    p_retry_of_operation_id: input.retryOfOperationId ?? null,
    p_model: input.model,
    p_reasoning_effort: input.reasoningEffort,
    p_configuration_source: input.configurationSource,
    p_configuration_revision: input.configurationRevision,
    p_prompt_version: clean(input.promptVersion),
    p_contract_version: clean(input.contractVersion),
    p_request_id: clean(input.requestId),
    p_started_at: input.startedAt,
  };
}

export function operationFinishRpc(
  input: OpenAiCostOperationTerminal,
  financial: OpenAiCostFinancialTerminal = unavailableOpenAiOperationCost(),
) {
  const usage = input.usage;
  return {
    p_id: input.operationId,
    p_result: input.result,
    p_failure_category: input.failureCategory ?? null,
    p_http_status: input.httpStatus ?? null,
    p_provider_response_id: clean(input.providerResponseId),
    p_provider_request_id: clean(input.providerRequestId),
    p_provider_error_code: clean(input.providerErrorCode),
    p_provider_error_type: clean(input.providerErrorType),
    p_input_tokens: usage?.inputTokens ?? null,
    p_cached_input_tokens: usage?.cachedInputTokens ?? null,
    p_cache_write_tokens: usage?.cacheWriteTokens ?? null,
    p_output_tokens: usage?.outputTokens ?? null,
    p_reasoning_tokens: usage?.reasoningTokens ?? null,
    p_total_tokens: usage?.totalTokens ?? null,
    p_web_search_call_count: input.webSearchCallCount ?? null,
    p_web_search_tool_version: financial.webSearchToolVersion,
    p_web_search_price_per_call_usd: financial.webSearchPricePerCallUsd,
    p_pricing_version: financial.pricingVersion,
    p_pricing_effective_at: financial.pricingEffectiveAt,
    p_pricing_snapshot: financial.pricingSnapshot,
    p_cost_status: financial.costStatus,
    p_cost_unavailable_reason: financial.costUnavailableReason,
    p_cost_usd: financial.costUsd,
    p_finished_at: input.finishedAt,
  };
}

export function operationFinancialTerminal(
  row: Record<string, unknown>, input: OpenAiCostOperationTerminal,
): OpenAiCostFinancialTerminal {
  if (row.finished_at == null) {
    return calculateOpenAiOperationCost({ ...input,
      model: typeof row.model === "string" ? row.model : "",
      startedAt: typeof row.started_at === "string" ? row.started_at : "",
    });
  }
  // Replay must use the closed snapshot, even after a tariff update.
  const snapshot = row.pricing_snapshot as Record<string, unknown> | null;
  if (snapshot?.modality === "audio_transcription") {
    const evidence = snapshot.transcriptionUsage as OpenAiCostOperationTerminal["transcriptionUsage"];
    const usage = input.transcriptionUsage ?? { type: "unavailable" };
    if (input.modality !== snapshot.modality || (input.appliedModel ?? null) !== snapshot.appliedModel ||
      evidence?.type !== usage.type || (evidence?.type === "duration" &&
        (usage.type !== "duration" || evidence.seconds !== usage.seconds))) {
      throw new OpenAiCostTrackingPersistenceError("conflict");
    }
  }
  if (snapshot && Object.hasOwn(snapshot, "appliedServiceTier")) {
    for (const key of ["requestedServiceTier", "appliedServiceTier", "appliedModel", "modality",
      "cacheWriteTokens30m", "cacheWriteTokens12h"] as const) {
      if ((snapshot[key] ?? null) !== (input[key] ?? null)) throw new OpenAiCostTrackingPersistenceError("conflict");
    }
    // The frozen image-price evidence belongs to the same idempotent operation.
    const imageSnapshot = snapshot.imageGeneration as Record<string, unknown> | null | undefined;
    const imageAttempt = input.imageGeneration ?? null;
    if ((imageSnapshot == null) !== (imageAttempt == null)) {
      throw new OpenAiCostTrackingPersistenceError("conflict");
    }
    if (imageSnapshot && imageAttempt) {
      for (const key of ["model", "requested", "callCount", "inputTokens", "textInputTokens",
        "imageInputTokens", "outputTokens", "imageOutputTokens", "textOutputTokens",
        "totalTokens", "cachedTokens", "cachedImageTokens", "cachedTextTokens"] as const) {
        if ((imageSnapshot[key] ?? null) !== (imageAttempt[key] ?? null)) {
          throw new OpenAiCostTrackingPersistenceError("conflict");
        }
      }
    }
  }
  if (row.cost_status !== "calculated" && row.cost_status !== "unavailable") {
    throw new OpenAiCostTrackingPersistenceError("unavailable");
  }
  return {
    costStatus: row.cost_status,
    costUnavailableReason: typeof row.cost_unavailable_reason === "string" ? row.cost_unavailable_reason : null,
    costUsd: typeof row.cost_usd === "string" ? row.cost_usd : null,
    pricingVersion: typeof row.pricing_version === "string" ? row.pricing_version : null,
    pricingEffectiveAt: typeof row.pricing_effective_at === "string" ? row.pricing_effective_at : null,
    pricingSnapshot: snapshot,
    webSearchToolVersion: typeof row.web_search_tool_version === "string" ? row.web_search_tool_version : null,
    webSearchPricePerCallUsd: typeof row.web_search_price_per_call_usd === "string" ? row.web_search_price_per_call_usd : null,
  };
}

export function executionFinishRpc(input: OpenAiCostExecutionTerminal) {
  return {
    p_id: input.executionId,
    p_result: input.result,
    p_failure_category: input.failureCategory ?? null,
    p_finished_at: input.finishedAt,
  };
}

function clean(value: string | null | undefined) {
  const normalized = value?.trim();
  return normalized ? normalized.slice(0, 128) : null;
}
