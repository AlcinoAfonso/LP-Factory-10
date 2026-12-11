import "server-only";

import { createHash } from "node:crypto";
import { closeOpenAiCostOccurrence } from "../openai-costs";
import { requestOpenAiResponses } from "../openai-responses/openAiResponsesAdapter";
import {
  isValidResolvedOpenAiProductWorkload, resolveOpenAiProductWorkload, resolveOpenAiWorkloadEnvironment,
} from "../openai-workloads";
import {
  changeCreativeGeneration, claimCreativeBackground, claimCreativeTurn, completeCreativeTurn, failCreativeTurn,
  readCreativeDialogue, type CreativeDialogue, type CreativeGeneration,
} from "./creative-dialogue-persistence";
import { creativeTools, dispatchCreativeBackground, recoverCreativeBackground } from "./creative-background";
import { creativeOccurrence } from "./creative-background-finance";
import { claimCreativeBrief, creativeBackgroundConfiguration, readCreativeBackground } from "./creative-background-persistence";
import { prepareCreativeInput, type CreativeImageIssues } from "./creative-input";
import { prepareCreativeCreation, prepareCreativeDialogue, saveCreativeDelivery } from "./creative-operations";
import { creativeCreationPromptVersion, creativeCreationRequest, legacyCreativeCreationPromptVersion, type CreativePage } from "./creative-responses";
import { creativeWebhookKey } from "./creative-webhook";
import {
  createLandingPageBrief, defineLandingPageBrief, readLandingPageCreationBrief,
  readLandingPageDeliveryFiles, readLandingPageVersion, requireAccess,
} from "./persistence";
import type { LandingPageTasks } from "./task-definition";

const workload = "landing_page_creative";
// Matches the maximum invocation duration and the SQL turn expiry.
const operationLeaseMs = 300_000;

export function creativeRequestsEnabled() {
  return process.env.D23_CREATIVE_ENABLED === "true" && Boolean(creativeWebhookKey());
}

export function creativeOperationExpired(startedAt: string | null) {
  return Date.now() >= creativeRecoveryAt(startedAt);
}

export function creativeRecoveryAt(startedAt: string | null) {
  return startedAt === null ? 0 : Date.parse(startedAt) + operationLeaseMs;
}

async function creativeRuntime(accountId: string, landingPageId: string, conversation?: Pick<CreativeDialogue, "environment">) {
  const environment = resolveOpenAiWorkloadEnvironment();
  const apiKey = process.env.OPENAI_API_KEY;
  if (process.env.D23_CREATIVE_ENABLED !== "true" || !apiKey?.trim() || environment === "unknown" ||
    (conversation?.environment && conversation.environment !== environment)) return null;
  const resolved = await resolveOpenAiProductWorkload(workload, environment);
  if (!resolved.ok || !resolved.value.imageModel || !isValidResolvedOpenAiProductWorkload(resolved.value)) return null;
  const { economicContext: financialContext, ...occurrence } = creativeOccurrence(accountId, landingPageId, environment);
  return { ...occurrence, financialContext, apiKey: apiKey.trim(), configuration: resolved.value,
    imageModel: resolved.value.imageModel, expectedWorkload: workload } as const;
}

export type CreativeActionStatus = "received" | "busy" | "unavailable" | "stale" | "turn_failed" | "generation_failed" |
  "uncertain" | "save_pending" | "saved";

export async function startCreativeBriefGeneration(
  account: string, landingPageId: string, confirmation?: string, creation?: { name: string; tasks: LandingPageTasks },
): Promise<CreativeActionStatus | CreativeImageIssues> {
  const authority = await requireAccess(account, true);
  const { accountId, actorId, client } = authority;
  if (!creation && !creativeRequestsEnabled()) return "unavailable";
  const brief = creation ? await defineLandingPageBrief(accountId, creation.tasks) :
    await readLandingPageCreationBrief(client, accountId, landingPageId, actorId);
  if (!brief) return "unavailable";
  let prepared: Awaited<ReturnType<typeof prepareCreativeInput>> | undefined;
  let runtime;
  let configuration;
  try {
    runtime = creativeRequestsEnabled() ? await creativeRuntime(accountId, landingPageId) : null;
    configuration = runtime && creativeBackgroundConfiguration.safeParse({
      ...runtime.configuration, promptVersion: creativeCreationPromptVersion,
    });
    if (configuration?.success) prepared = await prepareCreativeInput(client, accountId, brief);
  } catch {
    logFailure(landingPageId, "brief_preflight_failed");
  }
  if (prepared?.imageIssues) {
    const { images, fingerprint } = prepared.imageIssues;
    const expected = createHash("sha256").update(JSON.stringify([accountId, actorId, landingPageId, fingerprint])).digest("hex");
    if (confirmation !== expected) return { kind: "invalid_images", images, confirmation: expected };
  }

  // An unavailable runtime still leaves the confirmed tasks recoverable from the detail page.
  const current = prepared ? await requireAccess(account, true) : authority;
  if (current.accountId !== accountId || current.actorId !== actorId) throw new Error("landing_page_access_denied");
  if (creation) await createLandingPageBrief(current, landingPageId, creation.name, brief);
  if (!runtime || !configuration?.success || !prepared) return "unavailable";
  try {
    const { snapshot, input } = prepared;
    const generationId = crypto.randomUUID();
    if (!await claimCreativeBrief(client, accountId, landingPageId, actorId, generationId,
      runtime.environment, configuration.data, snapshot)) return "stale";
    const run = await readCreativeBackground(client, runtime.environment, { id: generationId, accountId, landingPageId });
    if (!run?.snapshot || run.state !== "generating") return "stale";
    const { request } = creativeCreationRequest(creativeTools(configuration.data.imageModel), input);
    return await dispatchCreativeBackground(client, runtime.apiKey, run, request);
  } catch {
    logFailure(landingPageId, "brief_generation_start_failed");
    return "unavailable";
  }
}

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
  const { accountId, client } = await requireAccess(account, true);
  if (!creativeRequestsEnabled()) return "unavailable";
  const conversation = await readCreativeDialogue(account, landingPageId);
  if (!conversation) return "unavailable";
  const runtime = await creativeRuntime(accountId, landingPageId, conversation);
  if (!runtime) return "unavailable";
  const configuration = creativeBackgroundConfiguration.safeParse({
    ...runtime.configuration, promptVersion: legacyCreativeCreationPromptVersion,
  });
  if (!configuration.success) return "unavailable";
  const generationId = crypto.randomUUID();
  const claimed = await claimCreativeBackground(
    account, landingPageId, generationId, runtime.environment, synthesisId ?? null, configuration.data,
  );
  if (!claimed) return "stale";
  const [run, approved] = await Promise.all([
    readCreativeBackground(client, runtime.environment, { id: generationId, accountId, landingPageId }),
    readCreativeDialogue(account, landingPageId),
  ]);
  if (!run || !approved?.canEdit || approved.generation?.id !== run.id || run.state !== "generating") return "stale";
  const { request } = prepareCreativeCreation(approved, creativeTools(configuration.data.imageModel));
  return dispatchCreativeBackground(client, runtime.apiKey, run, request);
}

export async function recoverCreativeOperation(account: string, landingPageId: string): Promise<CreativeActionStatus> {
  const { accountId, client } = await requireAccess(account, true);
  const conversation = await readCreativeDialogue(account, landingPageId);
  const environment = resolveOpenAiWorkloadEnvironment();
  if (!conversation || environment === "unknown" ||
    (conversation.environment && conversation.environment !== environment)) return "unavailable";
  if (conversation.pending &&
    await failCreativeTurn(account, landingPageId, conversation.pending.id, true)) return "turn_failed";
  const generation = conversation.generation;
  if (!generation) return "busy";
  if (generation.background) {
    const apiKey = process.env.OPENAI_API_KEY?.trim();
    const run = await readCreativeBackground(client, environment, { id: generation.id, accountId, landingPageId });
    if (!run) return "unavailable";
    if (!run.occurrenceClosed) {
      await recoverCreativeBackground(client, apiKey, run, creativeOperationExpired(run.startedAt));
    }
    const latest = await readCreativeDialogue(account, landingPageId);
    if (latest?.generation?.state === "saved") return "saved";
    if (latest?.generation?.state === "failed") return "generation_failed";
    if (latest?.generation?.state === "saving") return "save_pending";
    return latest?.generation?.state === "uncertain" ? "uncertain" : "busy";
  }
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
  if (await closeOpenAiCostOccurrence(creativeOccurrence(accountId, landingPageId, conversation.environment))) {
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
