import { createHash } from "node:crypto";
import {
  clientOpenAiCostContext,
  type OpenAiImageGenerationEvidence,
  type OpenAiCostExecutionContext,
  type OpenAiCostExecutionTerminal,
  type OpenAiCostOccurrenceContext,
  type OpenAiCostOperationContext,
  type OpenAiCostOperationTerminal,
  type OpenAiCostRecorder,
  type OpenAiCostTrackingAdapter,
} from "./active-contracts";
import { isOpenAiActiveCostTrackingEnabled } from "./active-gate";
import { normalizeOpenAiAppliedServiceTier, normalizeOpenAiResponseUsage, resolveOpenAiWorkloadEnvironment } from "../openai-workloads";

// Financial allowlist only: never forward a provider payload into the ledger.
export function openAiCostResponseEvidence(payload: unknown) {
  const row = record(payload);
  const details = record(record(row?.usage)?.input_tokens_details);
  const writes = record(details?.cache_write_tokens_details);
  return {
    appliedModel: typeof row?.model === "string" && /^[a-zA-Z0-9._-]{1,128}$/.test(row.model) ? row.model : null,
    appliedServiceTier: normalizeOpenAiAppliedServiceTier(row?.service_tier),
    modality: "responses_text",
    usage: normalizeOpenAiResponseUsage(row?.usage),
    cacheWriteTokens30m: metric(writes?.ttl_30m_tokens),
    cacheWriteTokens12h: metric(writes?.ttl_12h_tokens),
  } as const;
}

// The native tool can omit cached counts and even skip incomplete calls in aggregates.
// Return only non-sensitive metrics; never copy the provider payload to the ledger.
export function openAiCostImageGenerationEvidence(payload: unknown, requested: boolean, configuredModel: string | null): OpenAiImageGenerationEvidence | null {
  if (!requested) return null;
  const row = record(payload);
  const output = Array.isArray(row?.output) ? row.output : null;
  const callCount = output?.filter((item) => record(item)?.type === "image_generation_call").length ?? null;
  const tool = record(record(row?.tool_usage)?.image_gen);
  const details = record(tool?.input_tokens_details);
  const cached = record(tool?.cached_tokens_details);
  const outputDetails = record(tool?.output_tokens_details);
  return {
    requested,
    model: configuredModel,
    callCount,
    inputTokens: metric(tool?.input_tokens),
    textInputTokens: metric(details?.text_tokens),
    imageInputTokens: metric(details?.image_tokens),
    outputTokens: metric(tool?.output_tokens),
    imageOutputTokens: metric(outputDetails?.image_tokens),
    textOutputTokens: metric(outputDetails?.text_tokens),
    totalTokens: metric(tool?.total_tokens),
    cachedTokens: metric(tool?.cached_tokens),
    cachedImageTokens: metric(cached?.cached_image_tokens),
    cachedTextTokens: metric(cached?.cached_text_tokens),
  };
}

export function openAiCostWebSearchCallCount(payload: unknown, requested: boolean): number | null {
  const row = record(payload);
  const searchUsage = record(record(row?.tool_usage)?.web_search);
  if (searchUsage && Object.hasOwn(searchUsage, "num_requests")) return metric(searchUsage.num_requests);
  if (!Array.isArray(row?.output)) return requested ? null : 0;
  let count = 0;
  for (const item of row.output) {
    const call = record(item);
    if (call?.type !== "web_search_call") continue;
    const action = record(call.action)?.type;
    if (action === "search") count += 1;
    else if (action !== "open_page" && action !== "find_in_page") return null;
  }
  return count;
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function metric(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

type RecorderPhase = keyof OpenAiCostTrackingAdapter;
type RecorderEventContext = Readonly<{
  phase: RecorderPhase;
  executionId: string;
  operationId: string | null;
  occurrenceId?: string;
}>;
type RecorderFailure = RecorderEventContext & Readonly<{
  event: "openai_cost_recording_failed";
  code: "timeout" | "adapter_error";
  elapsedMs?: number;
}>;
type FinalizationConfirmation = RecorderEventContext & Readonly<{
  event: "openai_cost_finalization_confirmation";
  status: "confirmed" | "confirmation_pending" | "confirmed_late";
  elapsedMs: number;
}>;
type RecorderDependencies = Readonly<{
  adapter?: OpenAiCostTrackingAdapter;
  enabled?: typeof isOpenAiActiveCostTrackingEnabled;
  timeoutMs?: number;
  emitFailure?: (event: RecorderFailure) => void;
  emitFinalization?: (event: FinalizationConfirmation) => void;
}>;

// Two sequential admission writes can add up to four seconds before transport.
const ADMISSION_BUDGET_MS = 2_000;
const FINALIZATION_BUDGET_MS = 350;
const DEADLINE_EXPIRED = Symbol("deadline_expired");

export function createOpenAiCostRecorder(
  dependencies: RecorderDependencies = {},
): OpenAiCostRecorder {
  const enabled = dependencies.enabled ?? isOpenAiActiveCostTrackingEnabled;
  const customEnabled = Boolean(dependencies.enabled);
  const emitFailure = dependencies.emitFailure ?? ((event) => console.warn(JSON.stringify(event)));
  const emitFinalization = dependencies.emitFinalization ?? ((event) => {
    const message = JSON.stringify(event);
    if (event.status === "confirmation_pending") console.warn(message);
    else console.info(message);
  });
  let adapterPromise: Promise<OpenAiCostTrackingAdapter> | null = null;

  function report(event: RecorderFailure | FinalizationConfirmation) {
    try {
      if (event.event === "openai_cost_recording_failed") emitFailure(event);
      else emitFinalization(event);
    } catch {
      // Diagnostics must not affect a receipt or reject the late observer.
    }
  }

  async function adapter() {
    if (dependencies.adapter) return dependencies.adapter;
    adapterPromise ??= import("./adapters/activeCostTrackingAdapter")
      .then((module) => module.activeCostTrackingAdapter);
    return adapterPromise;
  }

  async function attempt(
    phase: RecorderPhase,
    input: OpenAiCostExecutionContext | OpenAiCostExecutionTerminal |
      OpenAiCostOperationContext | OpenAiCostOperationTerminal | OpenAiCostOccurrenceContext,
  ) {
    const environment = "environment" in input ? input.environment : null;
    if (environment && !enabled(environment)) return false;
    if (!environment && !customEnabled && process.env.OPENAI_ACTIVE_COST_TRACKING_ENABLED?.trim().toLowerCase() !== "true") return false;

    const context = {
      phase,
      executionId: "executionId" in input ? input.executionId : "unknown",
      operationId: "operationId" in input ? input.operationId : null,
      ...(phase === "closeOccurrence" && "occurrenceId" in input ? { occurrenceId: input.occurrenceId } : {}),
    };
    const admission = phase === "startExecution" || phase === "startOperation";
    const finalization = phase === "finishOperation" || phase === "finishExecution";
    const phaseBudget = admission ? ADMISSION_BUDGET_MS : FINALIZATION_BUDGET_MS;
    const override = dependencies.timeoutMs;
    const budget = override !== undefined && Number.isFinite(override)
      ? Math.max(25, Math.min(override, phaseBudget))
      : phaseBudget;
    const startedAt = performance.now();
    const elapsed = () => performance.now() - startedAt;
    const completion = adapter().then(async (value) => {
      if (phase === "closeOccurrence") return value.closeOccurrence?.(input as OpenAiCostOccurrenceContext);
      return value[phase](input as never);
    });

    function reportConfirmation(status: FinalizationConfirmation["status"]) {
      report({ ...context, event: "openai_cost_finalization_confirmation", status, elapsedMs: Math.round(elapsed()) });
    }

    function reportFailure(code: RecorderFailure["code"]) {
      report({
        ...context, event: "openai_cost_recording_failed", code,
        ...(finalization ? { elapsedMs: Math.round(elapsed()) } : {}),
      });
    }

    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const receipt = await Promise.race([
        completion,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(DEADLINE_EXPIRED), budget);
        }),
      ]);
      if (elapsed() >= budget) throw DEADLINE_EXPIRED;
      // A fulfilled void result confirms a terminal write; other phases require true.
      if (finalization) reportConfirmation("confirmed");
      return finalization || receipt === true;
    } catch (error) {
      if (finalization) {
        if (error === DEADLINE_EXPIRED || elapsed() >= budget) {
          reportConfirmation("confirmation_pending");
          // Observe the existing promise without extending the caller's wait.
          void completion.then(
            () => reportConfirmation("confirmed_late"),
            () => reportFailure("adapter_error"),
          );
        } else {
          reportFailure("adapter_error");
        }
      } else {
        reportFailure(error === DEADLINE_EXPIRED || (error instanceof Error && error.message === "timeout")
          ? "timeout" : "adapter_error");
      }
      return false;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  return Object.freeze({
    startExecution: (input) => attempt("startExecution", input),
    startOperation: (input) => attempt("startOperation", input),
    finishOperation: async (input) => { await attempt("finishOperation", input); },
    finishExecution: async (input) => { await attempt("finishExecution", input); },
    closeOccurrence: (input) => attempt("closeOccurrence", input),
  });
}

export const openAiCostRecorder = createOpenAiCostRecorder();

export async function closeOpenAiCostOccurrence(input: OpenAiCostOccurrenceContext, recorder = openAiCostRecorder) {
  try {
    return await recorder.closeOccurrence?.(input) === true;
  } catch {
    return false;
  }
}

export async function closeOpenAiNicheDialogueOccurrence(accountId: string, dialogueId: string) {
  const environment = resolveOpenAiWorkloadEnvironment();
  if (environment === "unknown") return false;
  const economicContext = clientOpenAiCostContext(accountId, { kind: "niche_resolution", eventId: dialogueId });
  return closeOpenAiCostOccurrence({
    occurrenceId: resolveOpenAiOccurrenceId(economicContext, environment),
    environment, executionOrigin: "runtime", economicContext,
  });
}

export function newOpenAiCostId() {
  return crypto.randomUUID();
}

export async function confirmOpenAiCostAdmission(
  recorder: OpenAiCostRecorder,
  execution: OpenAiCostExecutionContext & { occurrenceId: string },
  operation: OpenAiCostOperationContext,
) {
  try {
    return await recorder.startExecution(execution) === true &&
      await recorder.startOperation({
        ...operation, admissionScope: { environment: execution.environment, workload: execution.workload },
      }) === true;
  } catch {
    return false;
  }
}

export function resolveOpenAiOccurrenceId(
  economicContext: OpenAiCostExecutionContext["economicContext"],
  environment: OpenAiCostExecutionContext["environment"],
) {
  const event = economicContext.event;
  if (event?.kind === "lp_factory_internal") return event.eventId;
  if (event?.kind !== "niche_resolution") return crypto.randomUUID();

  // A functional dialogue can be visible in a database shared by multiple environments.
  const hex = createHash("sha256").update(JSON.stringify([
    "openai-dialogue-occurrence-v1", economicContext.accountId, environment, event.eventId,
  ])).digest("hex");
  return [hex.slice(0, 8), hex.slice(8, 12), "8" + hex.slice(13, 16), "8" + hex.slice(17, 20), hex.slice(20, 32)].join("-");
}
