import "server-only";

import { createHash } from "node:crypto";
import { z } from "zod";
import { closeOpenAiCostOccurrence } from "../openai-costs";
import { openAiResponseMatchesConfiguration } from "../openai-workloads/service-tier";
import type { createServiceClient } from "../supabase/service";
import {
  admitCreativeBackground, creativeOccurrence, creativeTerminalEvidence, finishCreativeBackgroundFinance, hasCreativeBackgroundAdmission,
  type CreativeBackgroundTerminal,
} from "./creative-background-finance";
import {
  readCreativeBackground, updateCreativeBackground, type CreativeBackgroundEnvironment, type CreativeBackgroundRun,
} from "./creative-background-persistence";
import { saveCreativeDelivery, type CreativeConversation } from "./creative-operations";
import { materializeCreativeImages, selectCreativeImages } from "./creative-input";
import { parseCreativeDelivery, type CreativePage } from "./creative-responses";
import { creativeResponseId } from "./creative-webhook";
import { authorizeReservedLandingPageWrite, hasReservedLandingPageVersion, readLandingPageDeliveryFiles } from "./persistence";

type Client = ReturnType<typeof createServiceClient>;
const endpoint = "https://api.openai.com/v1/responses";
const definiteRejection = new Set([400, 401, 403, 404, 413, 422, 429]);
const responseSchema = z.looseObject({
  id: creativeResponseId,
  metadata: z.record(z.string(), z.string()).nullish(),
  model: z.unknown().optional(),
  reasoning: z.unknown().optional(),
  service_tier: z.unknown().optional(),
  status: z.enum(["queued", "in_progress", "completed", "failed", "cancelled", "incomplete"]),
});

export function creativeTools(imageModel: string) {
  return {
    webSearch: { type: "web_search" },
    imageGeneration: { type: "image_generation", model: imageModel, output_format: "png" },
  } as const;
}

function openAiRequest(apiKey: string, responseId?: string): RequestInit {
  return {
    method: responseId ? "GET" : "POST", redirect: "error", cache: "no-store",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
  };
}

function scopedRun(client: Client, run: CreativeBackgroundRun) {
  return readCreativeBackground(client, run.environment, {
    id: run.id, accountId: run.accountId, landingPageId: run.landingPageId,
  });
}

export async function dispatchCreativeBackground(
  client: Client, apiKey: string, run: CreativeBackgroundRun, request: Readonly<Record<string, unknown>>,
) {
  if (!await admitCreativeBackground(run)) {
    // A partially acknowledged admission must never authorize a transport retry.
    await markUncertain(client, run);
    logBackground(run, "admission_unconfirmed");
    return "uncertain" as const;
  }
  const { configuration } = run;
  let response: Response;
  try {
    response = await fetch(endpoint, {
      ...openAiRequest(apiKey),
      body: JSON.stringify({
        ...request, background: true, store: false, service_tier: configuration.serviceTier,
        model: configuration.model, reasoning: { effort: configuration.reasoningEffort },
        metadata: { d23_generation: run.id, d23_environment: run.environment },
      }),
    });
  } catch {
    await markUncertain(client, run);
    logBackground(run, "acceptance_unconfirmed");
    return "uncertain" as const;
  }
  if (definiteRejection.has(response.status)) {
    const terminal = creativeTerminalEvidence(configuration, {
      result: "failure", failureCategory: "http_error", httpStatus: response.status,
      providerRequestId: response.headers.get("x-request-id"),
    });
    if (!await updateCreativeBackground(client, run, { creative_background_terminal: terminal })) return "busy" as const;
    await settleCreativeBackground(client, { ...run, terminal });
    return "generation_failed" as const;
  }
  const accepted = response.ok && creativeResponseId.safeParse((await response.json().catch(() => null))?.id);
  if (!accepted || !accepted.success) {
    await markUncertain(client, run);
    logBackground(run, "acceptance_unconfirmed");
    return "uncertain" as const;
  }
  // A terminal webhook may have already bound the response or even saved the version.
  if (await updateCreativeBackground(client, run, { creative_response_id: accepted.data })) {
    console.info(JSON.stringify({ event: "landing_page_creative_background", generationId: run.id, outcome: "accepted" }));
  }
  return "received" as const;
}

async function markUncertain(client: Client, run: CreativeBackgroundRun) {
  await updateCreativeBackground(client, run, { creative_generation_state: "uncertain", creative_generation_started_at: null });
}

function logBackground(run: CreativeBackgroundRun, outcome: string) {
  console.warn(JSON.stringify({ event: "landing_page_creative_background", generationId: run.id, outcome }));
}

export function recoverCreativeBackground(
  client: Client, apiKey: string | undefined, run: CreativeBackgroundRun, dispatchExpired: boolean,
) {
  if (run.responseId && apiKey) return completeCreativeBackground(client, apiKey, run.environment, run.responseId, run);
  if (run.terminal) return settleCreativeBackground(client, run);
  if (!run.responseId && run.state === "generating" && dispatchExpired) return markUncertain(client, run);
  return false;
}

// Called only after webhook authentication, or for a response already bound to the authorized LP.
export async function completeCreativeBackground(
  client: Client, apiKey: string, environment: CreativeBackgroundEnvironment, responseId: string,
  recovery?: CreativeBackgroundRun,
) {
  let run = recovery ?? await readCreativeBackground(client, environment, { responseId });
  if (run?.occurrenceClosed) return true;
  if (run?.terminal && (run.state === "saved" || !run.delivery)) return settleCreativeBackground(client, run);
  if (run?.terminal && run.delivery) {
    if (await hasReservedLandingPageVersion(client, run.accountId, run.landingPageId, run.id, run.approval.actorId)) {
      return settleCreativeBackground(client, run, undefined, "saved");
    }
    try {
      const writer = await authorizeReservedLandingPageWrite(run.accountId, run.approval.actorId, client);
      const files = await readLandingPageDeliveryFiles(writer, run.landingPageId, run.id, run.delivery.files);
      if (files && files.every((file, index) => digestFile(file.data) === run?.delivery?.files[index].digest)) {
        return settleCreativeBackground(client, run, { ...run.delivery, files });
      }
    } catch (error) {
      if (isWriteDenied(error)) return settleCreativeBackground(client, run, undefined, await outcomeAfterWriteDenial(client, run));
      // Retrieve the original again if an interrupted upload left a partial manifest.
    }
  }

  const response = await fetch(`${endpoint}/${creativeResponseId.parse(responseId)}`, openAiRequest(apiKey, responseId));
  if (!response.ok) return false;
  const payload = responseSchema.parse(await response.json());
  if (payload.id !== responseId) return false;
  const correlation = z.uuid().safeParse(payload.metadata?.d23_generation);
  if (!correlation.success || payload.metadata?.d23_environment !== environment) return !run;
  run ??= await readCreativeBackground(client, environment, { id: correlation.data });
  if (!run) return true;
  if (run.id !== correlation.data || (run.responseId && run.responseId !== responseId)) return false;
  if (run.occurrenceClosed) return true;
  if (payload.status === "queued" || payload.status === "in_progress") return false;
  if (!run.terminal && !await hasCreativeBackgroundAdmission(client, run)) return false;

  let parsed = payload.status === "completed" && !payload.error && openAiResponseMatchesConfiguration(run.configuration, payload)
    ? parseCreativeDelivery(payload, Boolean(run.snapshot)) : { ok: false as const, kind: "provider_error" as const };
  let originals: ReturnType<typeof selectCreativeImages> = [];
  if (parsed.ok && run.snapshot) {
    try {
      originals = selectCreativeImages(parsed.value, run.snapshot);
    } catch {
      parsed = { ok: false, kind: "invalid_response", reason: "creative_response_invalid" };
    }
  }
  const page = parsed.ok ? parsed.value : undefined;
  if (!run.terminal) {
    const terminal = creativeTerminalEvidence(run.configuration, {
      result: parsed.ok ? "success" : "failure", failureCategory: parsed.ok ? null : parsed.kind,
      response: payload, responseId,
    });
    const delivery = page ? deliveryManifest(page, originals) : null;
    const updated = await updateCreativeBackground(client, run, {
      creative_response_id: responseId, creative_background_terminal: terminal,
      ...(delivery ? {
        creative_generation_state: "saving", creative_generation_started_at: terminal.finishedAt, creative_delivery: delivery,
      } : {}),
    });
    if (!updated) {
      const current = await scopedRun(client, run);
      // The POST and webhook can race to bind the ID. Ask for redelivery only if
      // the terminal is still pending after that binding.
      if (!current || current.responseId !== responseId || !current.terminal) return false;
      run = current;
    } else {
      run = {
        ...run, responseId, terminal, delivery, state: delivery ? "saving" : run.state,
        startedAt: delivery ? terminal.finishedAt : run.startedAt,
      };
    }
  }
  if (run.delivery && (!page || !sameDelivery(run.delivery, deliveryManifest(page, originals)))) return false;
  return settleCreativeBackground(client, run, page, undefined, originals);
}

function digestFile(data: Uint8Array) {
  return createHash("sha256").update(data).digest("hex");
}

function deliveryManifest(page: CreativePage, originals: ReturnType<typeof selectCreativeImages>) {
  return {
    suggestedName: page.suggestedName, entryFile: page.entryFile, notes: page.notes,
    files: [
      ...page.files.map(({ path, contentType, data }) => ({ path, contentType, digest: digestFile(data) })),
      ...originals.map(({ path, contentType, digest }) => ({ path, contentType, digest })),
    ],
  };
}

function sameDelivery(recorded: ReturnType<typeof deliveryManifest>, received: ReturnType<typeof deliveryManifest>) {
  // JSONB may reorder object keys.
  return recorded.suggestedName === received.suggestedName && recorded.entryFile === received.entryFile &&
    recorded.notes === received.notes && recorded.files.length === received.files.length &&
    received.files.every((file, index) => {
      const original = recorded.files[index];
      return original.path === file.path && original.contentType === file.contentType && original.digest === file.digest;
    });
}

export async function settleCreativeAgentDelivery(
  client: Client, run: CreativeBackgroundRun, terminal: CreativeBackgroundTerminal, page?: CreativePage,
) {
  if (run.occurrenceClosed) return true;
  const originals = page && run.snapshot ? selectCreativeImages(page, run.snapshot) : [];
  const delivery = page ? deliveryManifest(page, originals) : null;
  if (run.terminal) {
    if (run.state === "saved" || run.state === "failed" || !run.delivery) return settleCreativeBackground(client, run);
    if (!delivery || !sameDelivery(run.delivery, delivery)) return false;
    return settleCreativeBackground(client, run, page, undefined, originals);
  }
  if (!await updateCreativeBackground(client, run, {
    creative_background_terminal: terminal,
    ...(delivery ? {
      creative_generation_state: "saving", creative_generation_started_at: terminal.finishedAt, creative_delivery: delivery,
    } : {}),
  })) return false;
  return settleCreativeBackground(client, {
    ...run, terminal, delivery, state: delivery ? "saving" : run.state,
  }, page, undefined, originals);
}

async function settlementConversation(client: Client, run: CreativeBackgroundRun): Promise<CreativeConversation> {
  const { approval, niche } = run;
  if (!approval.messageId) return { niche, approval, messages: [] };
  const { data, error } = await client.from("account_pending_setup_messages").select("id,role,content,creative_synthesis")
    .eq("creative_dialogue_id", run.landingPageId).order("ordinal", { ascending: false }).limit(1).maybeSingle();
  if (error) throw new Error("landing_page_dialogue_read_failed");
  if (data?.id !== approval.messageId || data.role !== "assistant" || !data.creative_synthesis) {
    throw new Error("landing_page_approval_required");
  }
  return { niche, approval, messages: [{ id: data.id, role: "assistant", synthesis: true, text: data.content }] };
}

function isWriteDenied(error: unknown) {
  return error instanceof Error && error.message === "landing_page_access_denied";
}

async function outcomeAfterWriteDenial(client: Client, run: CreativeBackgroundRun) {
  const saved = await hasReservedLandingPageVersion(client, run.accountId, run.landingPageId, run.id, run.approval.actorId);
  return saved ? "saved" as const : "failed" as const;
}

async function saveBackgroundDelivery(
  client: Client, run: CreativeBackgroundRun, page: CreativePage, originals: ReturnType<typeof selectCreativeImages>,
) {
  let delivery = page;
  async function commit() {
    const writer = await authorizeReservedLandingPageWrite(run.accountId, run.approval.actorId, client);
    if (delivery === page && originals.length > 0) {
      delivery = await materializeCreativeImages(client, run.accountId, page, originals);
    }
    await saveCreativeDelivery(writer, run.landingPageId, run.id, await settlementConversation(client, run), delivery, run.snapshot);
    return "saved" as const;
  }
  try {
    return await commit().catch((error: unknown) => {
      // The response is already in memory. Retry once before needing another
      // provider retrieval, while preserving the same version and originals.
      if (error instanceof Error &&
          (error.message === "landing_page_file_write_failed" || error.message === "landing_page_save_failed")) {
        return commit();
      }
      throw error;
    });
  } catch (error) {
    if (isWriteDenied(error)) return outcomeAfterWriteDenial(client, run);
    if (error instanceof Error && error.message === "landing_page_invalid_delivery") return "failed" as const;
    throw error;
  }
}

async function settleCreativeBackground(
  client: Client, run: CreativeBackgroundRun, page?: CreativePage, outcome?: "saved" | "failed",
  originals: ReturnType<typeof selectCreativeImages> = [],
) {
  if (run.occurrenceClosed) return true;
  const terminal: CreativeBackgroundTerminal | null = run.terminal;
  if (!terminal) return false;
  const alreadySettled = run.state === "saved" || run.state === "failed";
  if (!alreadySettled && run.delivery && !page && !outcome) return false;
  const [finance, delivery] = await Promise.allSettled([
    finishCreativeBackgroundFinance(run, terminal),
    alreadySettled ? run.state : page ? saveBackgroundDelivery(client, run, page, originals) : outcome ?? "failed",
  ]);
  if (delivery.status === "rejected") {
    logBackground(run, "delivery_pending");
    return false;
  }
  const state = delivery.value;
  let current = run;
  if (!alreadySettled) {
    const updated = await updateCreativeBackground(client, run, {
      creative_generation_state: state, creative_generation_started_at: null, creative_delivery: null,
    });
    if (!updated) {
      const latest = await scopedRun(client, run);
      if (latest?.state !== state) return false;
      current = latest;
    } else {
      current = { ...run, state, startedAt: null, delivery: null };
      console.info(JSON.stringify({ event: "landing_page_creative_background", generationId: run.id, outcome: state }));
    }
  }
  if (finance.status === "rejected") {
    logBackground(run, "financial_finalization_pending");
    return false;
  }
  if (current.occurrenceClosed) return true;
  const occurrence = creativeOccurrence(run.accountId, run.landingPageId, run.environment);
  if (!await closeOpenAiCostOccurrence(occurrence)) {
    // The recorder's deadline can expire even when the idempotent RPC commits.
    const { data, error } = await client.from("openai_cost_occurrence_lifecycle").select("closed_at")
      .eq("occurrence_id", occurrence.occurrenceId).eq("product_type", "landing_page")
      .eq("product_instance_id", run.landingPageId).eq("action_kind", "landing_page_create").maybeSingle();
    if (error || typeof data?.closed_at !== "string" || !Number.isFinite(Date.parse(data.closed_at))) return false;
  }
  if (await updateCreativeBackground(client, current, { creative_occurrence_closed: true })) return true;
  return (await scopedRun(client, current))?.occurrenceClosed === true;
}
