import { openAiResponseMatchesConfiguration } from "../openai-workloads/service-tier";
import {
  createOpenAiWorkloadFailureEvent,
  createOpenAiWorkloadSuccessEvent,
  emitOpenAiWorkloadEvent,
  isValidResolvedOpenAiProductWorkload,
  normalizeOpenAiResponseUsage,
  normalizeOpenAiAppliedServiceTier,
  resolveOpenAiWorkloadEnvironment,
  type OpenAiWorkloadEnvironment,
  type OpenAiWorkloadEvent,
  type OpenAiWorkloadFailureCategory,
  type OpenAiWorkloadUsage,
  type ResolvedOpenAiProductWorkload,
} from "../openai-workloads";
import {
  newOpenAiCostId,
  openAiCostRecorder,
  openAiCostResponseEvidence,
  openAiCostImageGenerationEvidence,
  openAiCostWebSearchCallCount,
  confirmOpenAiCostAdmission,
  closeOpenAiCostOccurrence,
  resolveOpenAiOccurrenceId,
  type OpenAiCostEconomicContext,
  type OpenAiCostExecutionOrigin,
  type OpenAiCostRecorder,
} from "../openai-costs";

export type OpenAiResponsesParser<T> = (
  payload: unknown,
) =>
  | Readonly<{ ok: true; value: T; telemetry?: OpenAiResponsesTelemetry }>
  | Readonly<{
      ok: false;
      kind: "invalid_response" | "refusal" | "provider_error";
      reason: string;
      telemetry?: OpenAiResponsesTelemetry;
    }>;

export type OpenAiResponsesTelemetry = Readonly<{
  webSearchCallCount?: number;
  webSearchSourceCount?: number;
}>;

export type OpenAiResponsesInput<T> = Readonly<{
  apiKey?: string;
  configuration: ResolvedOpenAiProductWorkload;
  environment?: OpenAiWorkloadEnvironment;
  request: Readonly<Record<string, unknown>>;
  parseResponse: OpenAiResponsesParser<T>;
  expectedWorkload?: ResolvedOpenAiProductWorkload["id"];
  requestId?: string;
  promptVersion?: string;
  contractVersion?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  financialContext: OpenAiCostEconomicContext;
  executionOrigin: OpenAiCostExecutionOrigin;
  baselineReference?: string;
  occurrenceId?: string;
  closeOccurrenceOnCompletion?: true;
}>;

export type OpenAiResponsesDependencies = Readonly<{
  fetchImpl?: typeof fetch;
  emitEvent?: (event: OpenAiWorkloadEvent) => void;
  now?: () => number;
  nowIso?: () => string;
  costRecorder?: OpenAiCostRecorder;
  createId?: () => string;
}>;

export type OpenAiResponsesResult<T> =
  | Readonly<{
      ok: true;
      value: T;
      responseId: string | null;
      providerRequestId: string | null;
      latencyMs: number;
      usage: OpenAiWorkloadUsage;
      appliedServiceTier: string | null;
    }>
  | Readonly<{
      ok: false;
      kind:
        | "configuration_invalid"
        | "timeout"
        | "transport_error"
        | "http_error"
        | "provider_error"
        | "invalid_response"
        | "refusal";
      reason: string;
    }>;

const DEFAULT_TIMEOUT_MS = 120_000;
const CREATIVE_TIMEOUT_MS = 210_000;

export async function requestOpenAiResponses<T>(
  input: OpenAiResponsesInput<T>,
  dependencies: OpenAiResponsesDependencies = {},
): Promise<OpenAiResponsesResult<T>> {
  const environment = input.environment ?? resolveOpenAiWorkloadEnvironment();
  const eventContext = {
    workload: input.configuration.id,
    configurationSource: input.configuration.source,
    configurationRevision: input.configuration.revision,
    model: input.configuration.model,
    reasoningEffort: input.configuration.reasoningEffort,
    requestedServiceTier: input.configuration.serviceTier ?? input.request.service_tier,
    environment,
    requestId: input.requestId,
    promptVersion: input.promptVersion,
    contractVersion: input.contractVersion,
  } as const;
  const emitEvent = dependencies.emitEvent ?? emitOpenAiWorkloadEvent;
  const apiKey = input.apiKey?.trim();
  const validConfiguration =
    isValidResolvedOpenAiProductWorkload(input.configuration) &&
    (!input.expectedWorkload || input.configuration.id === input.expectedWorkload);

  if (!apiKey || !validConfiguration) {
    emitEvent(createOpenAiWorkloadFailureEvent(eventContext, "configuration_invalid"));
    return {
      ok: false,
      kind: "configuration_invalid",
      reason: "missing_or_invalid_openai_configuration",
    };
  }

  const timeoutMs = boundedTimeout(input.timeoutMs, input.configuration.id === "landing_page_creative");
  if (timeoutMs === 0 || input.signal?.aborted) {
    emitEvent(createOpenAiWorkloadFailureEvent(eventContext, "timeout"));
    return { ok: false, kind: "timeout", reason: "openai_timeout" };
  }

  const fetchImpl = dependencies.fetchImpl ?? fetch;
  const now = dependencies.now ?? Date.now;
  const nowIso = dependencies.nowIso ?? (() => new Date().toISOString());
  const recorder = dependencies.costRecorder ?? openAiCostRecorder;
  const createId = dependencies.createId ?? newOpenAiCostId;
  const requestedTools = Array.isArray(input.request.tools) ? input.request.tools : [];
  const webSearchRequested = requestedTools.some((tool) => asRecord(tool)?.type === "web_search");
  const imageTools = requestedTools.filter((tool) => asRecord(tool)?.type === "image_generation");
  const imageModel = "imageModel" in input.configuration && typeof input.configuration.imageModel === "string"
    ? input.configuration.imageModel : null;
  const imageToolRequested = imageTools.length > 0;
  const isCreative = (input.configuration.id as string) === "landing_page_creative";
  const lpProduct = input.financialContext.occurrenceDimensions?.product?.type === "landing_page";
  // Both the provider tool's model and the D23 identity must come from governed contracts.
  if ((imageToolRequested && (!isCreative || imageTools.length !== 1 || !imageModel ||
      asRecord(imageTools[0])?.model !== imageModel)) ||
      (lpProduct && (!isCreative || !input.occurrenceId || input.closeOccurrenceOnCompletion))) {
    emitEvent(createOpenAiWorkloadFailureEvent(eventContext, "configuration_invalid"));
    return { ok: false, kind: "configuration_invalid", reason: "creative_tool_or_occurrence_invalid" };
  }
  const executionId = createId();
  const operationId = createId();
  const financialStartedAt = nowIso();
  const occurrence = environment === "unknown" ? null : {
    occurrenceId: input.occurrenceId ?? resolveOpenAiOccurrenceId(input.financialContext, environment),
    environment,
    executionOrigin: input.executionOrigin,
    economicContext: input.financialContext,
  };
  if (!occurrence || !await confirmOpenAiCostAdmission(recorder, {
    ...occurrence,
    executionId,
    workload: input.configuration.id,
    baselineReference: input.baselineReference,
    startedAt: financialStartedAt,
  }, {
    operationId,
    executionId,
    sequence: 1,
    model: input.configuration.model,
    reasoningEffort: input.configuration.reasoningEffort,
    configurationSource: input.configuration.source,
    configurationRevision: input.configuration.revision,
    promptVersion: input.promptVersion,
    contractVersion: input.contractVersion?.toString(),
    requestId: input.requestId,
    startedAt: financialStartedAt,
  })) {
    if (occurrence && input.closeOccurrenceOnCompletion) await closeOpenAiCostOccurrence(occurrence, recorder);
    emitEvent(createOpenAiWorkloadFailureEvent(eventContext, "configuration_invalid"));
    return { ok: false, kind: "configuration_invalid", reason: "financial_admission_unconfirmed" };
  }
  let financialResponse: unknown = null;
  const finishFinancial = async (input: Readonly<{
    result: "success" | "failure";
    failureCategory?: OpenAiWorkloadFailureCategory | null;
    httpStatus?: number | null;
    responseId?: string | null;
    providerRequestId?: string | null;
    providerErrorCode?: string | null;
    providerErrorType?: string | null;
    usage?: unknown;
    webSearchCallCount?: number | null;
  }>) => {
    const finishedAt = nowIso();
    await Promise.resolve().then(() => recorder.finishOperation({
      operationId,
      ...openAiCostResponseEvidence(financialResponse),
      ...(imageToolRequested ? { imageGeneration: openAiCostImageGenerationEvidence(financialResponse, true, imageModel) } : {}),
      requestedServiceTier: normalizeOpenAiAppliedServiceTier(eventContext.requestedServiceTier),
      result: input.result,
      failureCategory: input.failureCategory,
      httpStatus: input.httpStatus,
      providerResponseId: input.responseId,
      providerRequestId: input.providerRequestId,
      providerErrorCode: input.providerErrorCode,
      providerErrorType: input.providerErrorType,
      usage: normalizeOpenAiResponseUsage(input.usage),
      webSearchCallCount: openAiCostWebSearchCallCount(financialResponse, webSearchRequested),
      webSearchRequested,
      finishedAt,
    })).catch(() => undefined);
    await Promise.resolve().then(() => recorder.finishExecution({
      executionId,
      result: input.result,
      failureCategory: input.failureCategory,
      finishedAt,
    })).catch(() => undefined);
  };
  const startedAt = now();
  const controller = new AbortController();
  const abortFromParent = () => controller.abort();
  input.signal?.addEventListener("abort", abortFromParent, { once: true });
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    if (input.signal?.aborted) throw new DOMException("Aborted", "AbortError");
    const response = await fetchImpl("https://api.openai.com/v1/responses", {
      method: "POST",
      redirect: "error",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        ...input.request,
        ...(input.configuration.serviceTier == null ? {} : { service_tier: input.configuration.serviceTier }),
        model: input.configuration.model,
        reasoning: { effort: input.configuration.reasoningEffort },
      }),
      signal: controller.signal,
      cache: "no-store",
    });
    const latencyMs = now() - startedAt;
    const providerRequestId = nonEmptyString(response.headers.get("x-request-id"));

    if (!response.ok) {
      const providerError = await readProviderErrorMetadata(response);
      emitEvent(createOpenAiWorkloadFailureEvent({
        ...eventContext,
        latencyMs,
        httpStatus: response.status,
        providerRequestId,
        ...providerError,
      }, "http_error"));
      await finishFinancial({
        result: "failure",
        failureCategory: "http_error",
        httpStatus: response.status,
        providerRequestId,
        ...providerError,
      });
      return { ok: false, kind: "http_error", reason: `openai_http_${response.status}` };
    }

    let payload: unknown;
    try {
      payload = await response.json();
      financialResponse = payload;
    } catch {
      emitEvent(createOpenAiWorkloadFailureEvent({
        ...eventContext,
        latencyMs,
        providerRequestId,
      }, "invalid_response"));
      await finishFinancial({
        result: "failure",
        failureCategory: "invalid_response",
        providerRequestId,
      });
      return { ok: false, kind: "invalid_response", reason: "openai_invalid_response" };
    }

    const responseRecord = asRecord(payload);
    const observedWebSearchCalls = Array.isArray(responseRecord?.output)
      ? responseRecord.output.filter((item) => asRecord(item)?.type === "web_search_call").length
      : null;
    const webSearchCallCount = observedWebSearchCalls ?? (webSearchRequested ? null : 0);
    const eventWebSearchCallCount = webSearchRequested || observedWebSearchCalls !== null
      ? webSearchCallCount : undefined;
    const responseMetadata = {
      appliedServiceTier: normalizeOpenAiAppliedServiceTier(responseRecord?.service_tier),
      responseId: responseRecord?.id,
      providerRequestId,
      latencyMs,
      usage: responseRecord?.usage,
    } as const;
    const providerError = asRecord(responseRecord?.error);
    if (providerError || responseRecord?.status === "incomplete") {
      emitEvent(createOpenAiWorkloadFailureEvent({
        ...eventContext,
        ...responseMetadata,
        providerErrorCode: providerError?.code,
        providerErrorType: providerError?.type,
        webSearchCallCount: eventWebSearchCallCount,
      }, "provider_error"));
      await finishFinancial({
        result: "failure",
        failureCategory: "provider_error",
        responseId: nonEmptyString(responseRecord?.id),
        providerRequestId,
        providerErrorCode: nonEmptyString(providerError?.code),
        providerErrorType: nonEmptyString(providerError?.type),
        usage: responseRecord?.usage,
        webSearchCallCount,
      });
      return {
        ok: false,
        kind: "provider_error",
        reason: responseRecord?.status === "incomplete"
          ? "openai_incomplete"
          : nonEmptyString(providerError?.type) ?? "openai_response_error",
      };
    }

    if (!openAiResponseMatchesConfiguration(input.configuration, responseRecord)) {
      emitEvent(createOpenAiWorkloadFailureEvent({
        ...eventContext, ...responseMetadata, providerErrorCode: "active_configuration_mismatch",
      }, "provider_error"));
      await finishFinancial({ result: "failure", failureCategory: "provider_error",
        responseId: nonEmptyString(responseRecord?.id), providerRequestId, usage: responseRecord?.usage,
        webSearchCallCount });
      return { ok: false, kind: "provider_error", reason: "openai_configuration_incompatible" };
    }

    const parsed = input.parseResponse(payload);
    if (!parsed.ok) {
      emitEvent(createOpenAiWorkloadFailureEvent({
        ...eventContext,
        ...responseMetadata,
        ...parsed.telemetry,
        webSearchCallCount: observedWebSearchCalls ?? parsed.telemetry?.webSearchCallCount ?? eventWebSearchCallCount,
      }, parsed.kind));
      await finishFinancial({
        result: "failure",
        failureCategory: parsed.kind,
        responseId: nonEmptyString(responseRecord?.id),
        providerRequestId,
        usage: responseRecord?.usage,
        webSearchCallCount: observedWebSearchCalls ?? parsed.telemetry?.webSearchCallCount ?? webSearchCallCount,
      });
      return { ok: false, kind: parsed.kind, reason: parsed.reason };
    }

    emitEvent(createOpenAiWorkloadSuccessEvent({
      ...eventContext,
      ...responseMetadata,
      ...("telemetry" in parsed ? parsed.telemetry : undefined),
      webSearchCallCount: observedWebSearchCalls ?? parsed.telemetry?.webSearchCallCount ?? eventWebSearchCallCount,
    }));
    await finishFinancial({
      result: "success",
      responseId: nonEmptyString(responseRecord?.id),
      providerRequestId,
      usage: responseRecord?.usage,
      webSearchCallCount: observedWebSearchCalls ?? parsed.telemetry?.webSearchCallCount ?? webSearchCallCount,
    });
    return {
      ok: true,
      value: parsed.value,
      responseId: nonEmptyString(responseRecord?.id),
      providerRequestId,
      latencyMs,
      usage: normalizeOpenAiResponseUsage(responseRecord?.usage),
      appliedServiceTier: normalizeOpenAiAppliedServiceTier(responseRecord?.service_tier),
    };
  } catch (error) {
    const timedOut = error instanceof Error && error.name === "AbortError";
    const failureCategory: OpenAiWorkloadFailureCategory = timedOut
      ? "timeout"
      : "transport_error";
    emitEvent(createOpenAiWorkloadFailureEvent({
      ...eventContext,
      latencyMs: now() - startedAt,
    }, failureCategory));
    await finishFinancial({ result: "failure", failureCategory });
    return {
      ok: false,
      kind: failureCategory,
      reason: timedOut ? "openai_timeout" : "openai_transport_error",
    };
  } finally {
    clearTimeout(timeout);
    input.signal?.removeEventListener("abort", abortFromParent);
    if (input.closeOccurrenceOnCompletion) await closeOpenAiCostOccurrence(occurrence, recorder);
  }
}

async function readProviderErrorMetadata(response: Response) {
  try {
    const payload = asRecord(await response.clone().json());
    const error = asRecord(payload?.error);
    return {
      providerErrorCode: nonEmptyString(error?.code),
      providerErrorType: nonEmptyString(error?.type),
    };
  } catch {
    return {};
  }
}

function boundedTimeout(value: number | undefined, creative: boolean) {
  if (value === undefined) return DEFAULT_TIMEOUT_MS;
  const limit = creative ? CREATIVE_TIMEOUT_MS : DEFAULT_TIMEOUT_MS;
  return Number.isSafeInteger(value) && value >= 0 && value <= limit
    ? value
    : DEFAULT_TIMEOUT_MS;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0
    ? value.trim()
    : null;
}
