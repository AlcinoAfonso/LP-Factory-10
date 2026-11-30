import "server-only";

import { createHash } from "node:crypto";
import { closeOpenAiCostOccurrence, landingPageCostContext } from "../openai-costs";
import { requestOpenAiResponses } from "../openai-responses/openAiResponsesAdapter";
import { resolveOpenAiProductWorkload, resolveOpenAiWorkloadEnvironment } from "../openai-workloads";
import {
  approveCreativeTasks, changeCreativeGeneration, claimCreativeTurn, claimDirectCreativeGeneration, completeCreativeTurn, failCreativeTurn,
  readCreativeDialogue, type CreativeDialogue, type CreativeGeneration,
} from "./creative-dialogue-persistence";
import { prepareCreativeCreation, prepareCreativeDialogue, saveCreativeDelivery } from "./creative-operations";
import type { CreativePage } from "./creative-responses";
import { readLandingPageDeliveryFiles, readLandingPageVersion, requireAccess } from "./persistence";

const workload = "landing_page_creative";
// Matches the maximum invocation duration and the SQL turn expiry.
const operationLeaseMs = 300_000;

export function creativeRequestsEnabled() {
  return process.env.D23_CREATIVE_ENABLED === "true";
}

export function creativeOperationExpired(startedAt: string | null) {
  return Date.now() >= creativeRecoveryAt(startedAt);
}

export function creativeRecoveryAt(startedAt: string | null) {
  return startedAt === null ? 0 : Date.parse(startedAt) + operationLeaseMs;
}

async function creativeRuntime(accountId: string, landingPageId: string, conversation: CreativeDialogue) {
  const environment = resolveOpenAiWorkloadEnvironment();
  const apiKey = process.env.OPENAI_API_KEY;
  if (!creativeRequestsEnabled() || !apiKey?.trim() || environment === "unknown" ||
    (conversation.environment && conversation.environment !== environment)) return null;
  const resolved = await resolveOpenAiProductWorkload(workload, environment);
  if (!resolved.ok || !resolved.value.imageModel) return null;
  return { ...creativeOccurrence(accountId, landingPageId, environment), apiKey, configuration: resolved.value,
    imageModel: resolved.value.imageModel, expectedWorkload: workload } as const;
}

function creativeOccurrence(accountId: string, landingPageId: string, environment: NonNullable<CreativeDialogue["environment"]>) {
  const hex = createHash("sha256").update(JSON.stringify(["d23-creative", accountId, landingPageId, environment])).digest("hex");
  return {
    occurrenceId: [hex.slice(0, 8), hex.slice(8, 12), "8" + hex.slice(13, 16), "8" + hex.slice(17, 20), hex.slice(20, 32)].join("-"),
    environment, financialContext: landingPageCostContext(accountId, landingPageId), executionOrigin: "runtime",
  } as const;
}

export type CreativeActionStatus = "received" | "busy" | "unavailable" | "stale" | "turn_failed" | "generation_failed" |
  "uncertain" | "save_pending" | "saved";

export async function sendCreativeMessage(
  account: string, landingPageId: string, messageId: string, message: string,
): Promise<CreativeActionStatus> {
  const { accountId } = await requireAccess(account, true);
  const conversation = await readCreativeDialogue(account, landingPageId);
  if (!conversation) return "unavailable";
  if (conversation.messages.some(({ id }) => id === messageId)) return "received";
  const runtime = await creativeRuntime(accountId, landingPageId, conversation);
  if (!runtime) return "unavailable";
  if (!await claimCreativeTurn(account, landingPageId, messageId, message, runtime.environment)) return "busy";

  try {
    const claimed = await readCreativeDialogue(account, landingPageId);
    if (!claimed?.canEdit || claimed.pending?.id !== messageId) return "busy";
    const request = prepareCreativeDialogue(claimed);
    const result = await requestOpenAiResponses({ ...runtime, ...request, requestId: messageId });
    if (result.ok && await completeCreativeTurn(account, landingPageId, messageId, crypto.randomUUID(), result.value)) {
      return "received";
    }
  } catch {
    logFailure(landingPageId, "turn_completion");
  }
  return await failCreativeTurn(account, landingPageId, messageId, false) ? "turn_failed" : "received";
}

export async function createApprovedLandingPage(
  account: string, landingPageId: string, synthesisId?: string,
): Promise<CreativeActionStatus> {
  const { accountId } = await requireAccess(account, true);
  const conversation = await readCreativeDialogue(account, landingPageId);
  if (!conversation) return "unavailable";
  const runtime = await creativeRuntime(accountId, landingPageId, conversation);
  if (!runtime) return "unavailable";
  const generationId = crypto.randomUUID();
  const claimed = synthesisId === undefined
    ? await claimDirectCreativeGeneration(account, landingPageId, generationId, runtime.environment)
    : await approveCreativeTasks(account, landingPageId, synthesisId, generationId, runtime.environment);
  if (!claimed) return "stale";
  const approved = await readCreativeDialogue(account, landingPageId);
  const generation = approved?.generation;
  if (!approved?.canEdit || !generation || generation.id !== generationId || generation.state !== "generating") return "stale";

  // A reserved generation is never dispatched again. Only a known pre-transport rejection permits a new reservation.
  const result = await requestOpenAiResponses({
    ...runtime, ...prepareCreativeCreation(approved, {
      webSearch: { type: "web_search" },
      imageGeneration: { type: "image_generation", model: runtime.imageModel, output_format: "png" },
    }),
    requestId: generation.id, timeoutMs: 210_000,
  });
  if (!result.ok) {
    if (result.kind === "configuration_invalid" &&
      await changeCreativeGeneration(account, landingPageId, generation, null)) return "unavailable";
    const rejected = result.kind === "http_error" &&
      /^openai_http_(400|401|403|404|413|422|429)$/.test(result.reason);
    const definitive = result.kind === "refusal" || result.kind === "provider_error" ||
      rejected || (result.kind === "invalid_response" && result.reason === "creative_response_invalid");
    const state = definitive ? "failed" : "uncertain";
    await finishCreativeGeneration(account, accountId, landingPageId, approved, generation, state);
    return definitive ? "generation_failed" : "uncertain";
  }

  const page = result.value;
  const saving: CreativeGeneration = {
    ...generation, state: "saving", delivery: {
      suggestedName: page.suggestedName, entryFile: page.entryFile, notes: page.notes,
      files: page.files.map(({ path, contentType, data }) => ({ path, contentType, digest: digestFile(data) })),
    },
  };
  if (!await changeCreativeGeneration(account, landingPageId, generation, saving)) return "busy";
  return saveDelivery(account, accountId, landingPageId, approved, saving, page);
}

export async function recoverCreativeOperation(account: string, landingPageId: string): Promise<CreativeActionStatus> {
  const { accountId } = await requireAccess(account, true);
  const conversation = await readCreativeDialogue(account, landingPageId);
  if (!conversation || (conversation.environment &&
    conversation.environment !== resolveOpenAiWorkloadEnvironment())) return "unavailable";
  if (conversation.pending &&
    await failCreativeTurn(account, landingPageId, conversation.pending.id, true)) return "turn_failed";
  const generation = conversation.generation;
  if (!generation) return "busy";
  if (generation.state === "saved" || generation.state === "failed") {
    await closeCreativeOccurrence(account, accountId, landingPageId, conversation, generation);
    return generation.state === "saved" ? "saved" : "generation_failed";
  }
  if (generation.state === "uncertain") return "uncertain";
  if (await readLandingPageVersion(account, landingPageId, generation.id)) {
    await finishCreativeGeneration(account, accountId, landingPageId, conversation, generation, "saved");
    return "saved";
  }
  if (!creativeOperationExpired(generation.startedAt)) return "busy";
  if (generation.state === "generating") {
    await finishCreativeGeneration(account, accountId, landingPageId, conversation, generation, "uncertain");
    return "uncertain";
  }
  if (!generation.delivery) return "uncertain";
  const saving = { ...generation, startedAt: new Date().toISOString() };
  if (!await changeCreativeGeneration(account, landingPageId, generation, saving)) return "busy";
  try {
    const files = await readLandingPageDeliveryFiles(account, landingPageId, generation.id, generation.delivery.files);
    if (!files || files.some((file, index) => digestFile(file.data) !== generation.delivery?.files[index].digest)) {
      await finishCreativeGeneration(account, accountId, landingPageId, conversation, saving, "uncertain");
      return "uncertain";
    }
    return await saveDelivery(account, accountId, landingPageId, conversation, saving, { ...generation.delivery, files });
  } catch {
    return releaseSave(account, landingPageId, saving);
  }
}

async function saveDelivery(
  account: string, accountId: string, landingPageId: string, conversation: CreativeDialogue,
  saving: CreativeGeneration, page: CreativePage,
): Promise<CreativeActionStatus> {
  try {
    await saveCreativeDelivery(account, landingPageId, saving.id, conversation, page);
  } catch (error) {
    if (error instanceof Error && error.message === "landing_page_invalid_delivery") {
      await finishCreativeGeneration(account, accountId, landingPageId, conversation, saving, "failed");
      return "generation_failed";
    }
    return releaseSave(account, landingPageId, saving);
  }
  await finishCreativeGeneration(account, accountId, landingPageId, conversation, saving, "saved");
  return "saved";
}

async function releaseSave(account: string, landingPageId: string, generation: CreativeGeneration) {
  logFailure(landingPageId, "delivery_pending");
  await changeCreativeGeneration(account, landingPageId, generation, { ...generation, startedAt: null });
  return "save_pending" as const;
}

async function finishCreativeGeneration(
  account: string, accountId: string, landingPageId: string, conversation: CreativeDialogue, generation: CreativeGeneration,
  state: "failed" | "uncertain" | "saved",
) {
  const settled = { ...generation, state, startedAt: null, delivery: state === "saved" ? null : generation.delivery };
  if (!await changeCreativeGeneration(account, landingPageId, generation, settled)) return;
  if (state !== "saved") logFailure(landingPageId, state);
  if (state !== "uncertain") await closeCreativeOccurrence(account, accountId, landingPageId, conversation, settled);
}

async function closeCreativeOccurrence(
  account: string, accountId: string, landingPageId: string, conversation: CreativeDialogue, generation: CreativeGeneration,
) {
  if (generation.occurrenceClosed || !conversation.environment) return;
  const { financialContext: economicContext, ...scope } = creativeOccurrence(accountId, landingPageId, conversation.environment);
  if (await closeOpenAiCostOccurrence({ ...scope, economicContext })) {
    await changeCreativeGeneration(account, landingPageId, generation, { ...generation, occurrenceClosed: true });
  } else {
    logFailure(landingPageId, "occurrence_close_pending");
  }
}

function digestFile(data: Uint8Array) {
  return createHash("sha256").update(data).digest("hex");
}

function logFailure(landingPageId: string, outcome: string) {
  console.warn(JSON.stringify({ event: "landing_page_creative_failure", landingPageId, outcome }));
}
