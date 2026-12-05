import "server-only";

import { createHash } from "node:crypto";
import {
  boundedOpenAiProviderErrorMetadata, closeOpenAiCostOccurrence, confirmOpenAiCostAdmission,
  OPENAI_ACTIVE_CONFIGURATION_MISMATCH, openAiCostRecorder, readOpenAiProviderErrorMetadata,
  type OpenAiCostEconomicContext, type OpenAiCostExecutionOrigin, type OpenAiCostOperationTerminal,
  type OpenAiCostRecorder, type OpenAiTranscriptionUsage,
} from "../openai-costs";
import { decimalFromNonNegativeNumber, formatDecimal } from "../openai-costs/decimal";
import type { OpenAiManagedWorkloadEnvironment, OpenAiWorkloadUsage } from "../openai-workloads";

export type OpenAiTranscriptionConfiguration = Readonly<{
  environment: OpenAiManagedWorkloadEnvironment;
  model: string;
  revision: string;
}>;

type TranscriptionResult = Readonly<
  { ok: true; text: string; providerRequestId: string | null } |
  { ok: false; reason: "configuration" | "admission" | "provider" }
>;
const captureNamespace = Buffer.from("2d93a91e57a64b0aa15898079c589084", "hex");

export async function requestOpenAiTranscription(input: Readonly<{
  audio: Readonly<{ file: Blob; name: string }>;
  apiKey: string;
  configuration: OpenAiTranscriptionConfiguration;
  captureId: string;
  actorId: string;
  executionOrigin: OpenAiCostExecutionOrigin;
  economicContext: OpenAiCostEconomicContext;
}>, dependencies: Readonly<{
  recorder?: OpenAiCostRecorder; fetch?: typeof fetch; mark?: (stage: string) => void;
}> = {}): Promise<TranscriptionResult> {
  const { mark } = dependencies;
  const { environment, model, revision } = input.configuration;
  const apiKey = input.apiKey.trim();
  if (!apiKey || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(model)) return { ok: false, reason: "configuration" };
  const recorder = dependencies.recorder ?? openAiCostRecorder;
  const captureId = input.captureId.toLowerCase();
  const scope = [environment, input.executionOrigin, input.economicContext.accountId?.toLowerCase() ?? null,
    input.actorId.toLowerCase(), captureId];
  const occurrence = {
    occurrenceId: captureIdentity(scope, "occurrence"), environment,
    executionOrigin: input.executionOrigin, economicContext: input.economicContext,
  };
  const executionId = captureIdentity(scope, "execution");
  const operationId = captureIdentity(scope, "operation");
  const startedAt = new Date().toISOString();
  mark?.("d10d_admission_start");
  const admitted = await confirmOpenAiCostAdmission(recorder, {
    ...occurrence, executionId, workload: "pending_setup_conversation", startedAt,
  }, {
    operationId, executionId, sequence: 1, model, reasoningEffort: "not_applicable",
    configurationSource: "supabase_operational", configurationRevision: revision,
    requestId: captureId, startedAt,
  });
  mark?.("d10d_admission_end");
  if (!admitted) return { ok: false, reason: "admission" };

  const form = new FormData();
  form.set("file", input.audio.file, input.audio.name);
  form.set("model", model);
  form.set("response_format", "json");
  const signal = AbortSignal.timeout(30_000);
  mark?.("provider_start");
  const { terminal, text } = await dispatch(apiKey, model, form, signal, dependencies.fetch ?? fetch);
  mark?.("provider_end");
  const finishedAt = new Date().toISOString();
  await Promise.allSettled([
    recorder.finishOperation({ ...terminal, modality: "audio_transcription", operationId, finishedAt }),
    recorder.finishExecution({ executionId, result: terminal.result, failureCategory: terminal.failureCategory, finishedAt }),
  ]);
  mark?.("d10d_terminal_end");
  await closeOpenAiCostOccurrence(occurrence, recorder);
  mark?.("d10d_occurrence_closed");
  return text ? { ok: true, text, providerRequestId: terminal.providerRequestId ?? null }
    : { ok: false, reason: "provider" };
}

function captureIdentity(scope: readonly (string | null)[], purpose: "occurrence" | "execution" | "operation") {
  const bytes = createHash("sha1").update(captureNamespace)
    .update(JSON.stringify(["pending_setup_conversation", "audio_transcription", purpose, ...scope])).digest();
  // RFC 9562 UUIDv5, compatible with the ID contracts of all D10D readers.
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.subarray(0, 16).toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

type ProviderResult = Readonly<{
  text?: string;
  terminal: Omit<OpenAiCostOperationTerminal, "operationId" | "finishedAt">;
}>;

async function dispatch(apiKey: string, requestedModel: string, body: FormData, signal: AbortSignal, transport: typeof fetch): Promise<ProviderResult> {
  try {
    const response = await transport("https://api.openai.com/v1/audio/transcriptions", {
      method: "POST", headers: { Authorization: `Bearer ${apiKey}` }, body, signal, cache: "no-store", redirect: "error",
    });
    const providerRequestId = boundedOpenAiProviderErrorMetadata(response.headers.get("x-request-id"));
    const receipt = { providerRequestId, httpStatus: response.status };
    if (!response.ok) return {
      terminal: { ...receipt, ...await readOpenAiProviderErrorMetadata(response), result: "failure", failureCategory: "http_error" },
    };
    const payload: unknown = await response.json().catch(() => null);
    const record = asRecord(payload);
    const text = typeof record?.text === "string" ? record.text.trim() : "";
    const usage = asRecord(record?.usage);
    const returnedModel = record?.model;
    const safeModel = boundedOpenAiProviderErrorMetadata(returnedModel);
    const appliedModel = safeModel === returnedModel ? safeModel : null;
    const transcriptionUsage = readDurationUsage(usage);
    const tokens = transcriptionUsage.type === "tokens" ? readTokens(usage) : null;
    const evidence = { ...receipt, appliedModel, transcriptionUsage, usage: tokens };
    if (record && Object.hasOwn(record, "model") && appliedModel !== requestedModel) return {
      terminal: { ...evidence, result: "failure", failureCategory: "provider_error",
        providerErrorCode: OPENAI_ACTIVE_CONFIGURATION_MISMATCH },
    };
    if (!text || text.length > 4000 || signal.aborted) return {
      terminal: { ...evidence, result: "failure", failureCategory: signal.aborted ? "timeout" : "invalid_response" },
    };
    return { text, terminal: { ...evidence, result: "success" } };
  } catch {
    return { terminal: { result: "failure", failureCategory: signal.aborted ? "timeout" : "transport_error" } };
  }
}

function readDurationUsage(usage: Record<string, unknown> | null): OpenAiTranscriptionUsage {
  if (usage?.type === "tokens") return { type: "tokens" };
  const seconds = usage?.type === "duration" ? decimalFromNonNegativeNumber(usage.seconds) : null;
  return seconds && Number(usage?.seconds) <= 180 ? { type: "duration", seconds: formatDecimal(seconds) }
    : { type: "unavailable" };
}

function readTokens(usage: Record<string, unknown> | null): OpenAiWorkloadUsage {
  const count = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
  return {
    inputTokens: count(usage?.input_tokens), outputTokens: count(usage?.output_tokens),
    totalTokens: count(usage?.total_tokens), cachedInputTokens: null, reasoningTokens: null, cacheWriteTokens: null,
  };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
