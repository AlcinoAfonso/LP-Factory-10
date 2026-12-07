import "server-only";

import { z } from "zod";
import { readAccountOfficialNiche } from "../onboarding/niche-resolution/adapters/accountOfficialNicheAdapter";
import { requireAccess } from "./persistence";
import type { CreativeConversation } from "./creative-operations";
import type { CreativeReply } from "./creative-responses";

const dialogueColumns = "creative_niche_description,creative_approved_message_id,creative_approved_by,creative_approved_at,creative_environment,creative_failed_turn_ids,pending_turn_token,pending_turn_started_at,creative_generation_id,creative_generation_state,creative_generation_started_at,creative_delivery,creative_occurrence_closed";
const dialogueOrigin = "landing_page_creative";
type CreativeEnvironment = "development" | "preview" | "production";
const messageSchema = z.object({
  id: z.uuid(), role: z.enum(["user", "assistant"]), content: z.string(), creative_synthesis: z.boolean(),
});
export const creativeDeliverySchema = z.object({
  suggestedName: z.string(), entryFile: z.string(), notes: z.string().nullable(),
  googleFontsRevision: z.string().regex(/^[a-f0-9]{40}$/).optional(),
  files: z.array(z.object({ path: z.string(), contentType: z.string(), digest: z.hash("sha256") })),
});
export type CreativeDelivery = z.infer<typeof creativeDeliverySchema>;
export type CreativeGeneration = {
  id: string;
  state: "generating" | "saving" | "saved" | "failed" | "uncertain";
  startedAt: string | null;
  delivery: CreativeDelivery | null;
  occurrenceClosed: boolean;
  background?: boolean;
  responseId?: string | null;
};
export type CreativeDialogue = CreativeConversation & {
  environment: CreativeEnvironment | null;
  pending: { id: string; startedAt: string } | null;
  failedTurnIds: string[];
  generation: CreativeGeneration | null;
  canEdit: boolean;
};

export async function readCreativeEntry(account: string): Promise<"ready" | "viewer" | "niche_required" | "unavailable"> {
  const { accountId, role, client } = await requireAccess(account, false);
  if (role === "viewer") return "viewer";
  const [dialogues, niche] = await Promise.all([
    client.from("account_dialogues").select("creative_background_configuration").eq("origin", dialogueOrigin).limit(0),
    readAccountOfficialNiche(accountId),
  ]);
  if (dialogues.error || !niche.ok) return "unavailable";
  return niche.niche?.confirmed ? "ready" : "niche_required";
}

export async function openCreativeDialogue(account: string, landingPageId: string) {
  const { accountId, actorId, client } = await requireAccess(account, true);
  const current = await readAccountOfficialNiche(accountId);
  if (!current.ok) throw new Error("landing_page_niche_unavailable");
  if (!current.niche?.confirmed) throw new Error("landing_page_niche_required");
  const { data, error } = await client.rpc("open_landing_page_creative_dialogue_v1", {
    p_account_id: accountId,
    p_landing_page_id: landingPageId,
    p_actor_id: actorId,
    p_niche: current.niche.name,
  });
  if (error || data !== landingPageId) throw new Error("landing_page_dialogue_open_failed");
  return data;
}

export async function readCreativeDialogue(account: string, landingPageId: string): Promise<CreativeDialogue | null> {
  const { accountId, client, role } = await requireAccess(account, false);
  const read = <Columns extends string>(columns: Columns) => client.from("account_dialogues").select(columns)
    .eq("account_id", accountId).eq("origin", dialogueOrigin)
    .eq("landing_page_identity_id", landingPageId).maybeSingle();
  let { data, error } = await read(`${dialogueColumns},creative_background_configuration,creative_response_id` as const);
  if (error?.code === "42703" || error?.code === "PGRST204") {
    const legacy = await read(dialogueColumns);
    error = legacy.error;
    data = legacy.data && { ...legacy.data, creative_background_configuration: null, creative_response_id: null };
  }
  if (error) {
    // Deployments can serve existing LPs while the new dialogue migration is pending.
    if (error.code === "42703" || error.code === "PGRST204") return null;
    throw new Error("landing_page_dialogue_read_failed");
  }
  if (!data) return null;
  const messages: CreativeConversation["messages"][number][] = [];
  const pageSize = 1000;
  for (let from = 0;; from += pageSize) {
    const batch = await client.from("account_pending_setup_messages").select("id,role,content,creative_synthesis")
      .eq("creative_dialogue_id", landingPageId).order("ordinal").range(from, from + pageSize - 1);
    const parsed = z.array(messageSchema).safeParse(batch.data);
    if (batch.error || !parsed.success) throw new Error("landing_page_dialogue_read_failed");
    messages.push(...parsed.data.map((message) => ({
      id: message.id, role: message.role, text: message.content, synthesis: message.creative_synthesis,
    })));
    if (parsed.data.length < pageSize) break;
  }
  return {
    niche: data.creative_niche_description,
    messages,
    approval: data.creative_approved_by && data.creative_approved_at ? {
      messageId: data.creative_approved_message_id,
      actorId: data.creative_approved_by,
      at: data.creative_approved_at,
    } : null,
    environment: data.creative_environment ?? null,
    pending: data.pending_turn_token ? { id: data.pending_turn_token, startedAt: data.pending_turn_started_at } : null,
    failedTurnIds: data.creative_failed_turn_ids ?? [],
    generation: data.creative_generation_id ? {
      id: data.creative_generation_id, state: data.creative_generation_state,
      startedAt: data.creative_generation_started_at,
      delivery: data.creative_delivery ? creativeDeliverySchema.parse(data.creative_delivery) : null,
      occurrenceClosed: data.creative_occurrence_closed,
      background: Boolean(data.creative_background_configuration),
      responseId: data.creative_response_id ?? null,
    } : null,
    canEdit: role !== "viewer",
  };
}

export async function claimCreativeBackground(
  account: string, landingPageId: string, generationId: string, environment: CreativeEnvironment,
  messageId: string | null, configuration: Readonly<Record<string, unknown>>,
) {
  const { accountId, actorId, client } = await requireAccess(account, true);
  const { data, error } = await client.rpc("claim_landing_page_creative_background_v1", {
    p_account_id: accountId,
    p_landing_page_id: landingPageId,
    p_actor_id: actorId,
    p_generation_id: generationId,
    p_environment: environment,
    p_message_id: messageId,
    p_configuration: configuration,
  });
  if (error || typeof data !== "boolean") throw new Error("landing_page_generation_claim_failed");
  return data;
}

export async function claimCreativeTurn(
  account: string, landingPageId: string, messageId: string, message: string, environment: CreativeEnvironment,
) {
  const { accountId, actorId, client } = await requireAccess(account, true);
  const { data, error } = await client.rpc("claim_landing_page_creative_turn_v1", {
    p_account_id: accountId, p_landing_page_id: landingPageId, p_actor_id: actorId,
    p_message_id: messageId, p_message: message, p_environment: environment,
  });
  if (error || typeof data !== "boolean") throw new Error("landing_page_turn_claim_failed");
  return data;
}

export async function failCreativeTurn(account: string, landingPageId: string, messageId: string, expiredOnly: boolean) {
  const { accountId, actorId, client } = await requireAccess(account, true);
  const { data, error } = await client.rpc("fail_landing_page_creative_turn_v1", {
    p_account_id: accountId, p_landing_page_id: landingPageId, p_actor_id: actorId,
    p_message_id: messageId, p_expired_only: expiredOnly,
  });
  if (error || typeof data !== "boolean") throw new Error("landing_page_turn_resolution_failed");
  return data;
}

// Compare the state and lease so old invocations cannot change a different attempt.
export async function changeCreativeGeneration(
  account: string, landingPageId: string, current: CreativeGeneration,
  next: Omit<CreativeGeneration, "id"> | null,
) {
  const { accountId, client } = await requireAccess(account, true);
  let update = client.from("account_dialogues").update({
    creative_generation_id: next ? current.id : null,
    creative_generation_state: next?.state ?? null,
    creative_generation_started_at: next?.startedAt ?? null,
    creative_delivery: next?.delivery ?? null,
    creative_occurrence_closed: next?.occurrenceClosed ?? false,
  }).eq("account_id", accountId).eq("id", landingPageId).eq("origin", dialogueOrigin)
    .eq("creative_generation_id", current.id).eq("creative_generation_state", current.state)
    .eq("creative_occurrence_closed", current.occurrenceClosed);
  update = current.startedAt === null
    ? update.is("creative_generation_started_at", null)
    : update.eq("creative_generation_started_at", current.startedAt);
  const { data, error } = await update.select("id").maybeSingle();
  if (error) throw new Error("landing_page_generation_state_failed");
  return data !== null;
}

export async function completeCreativeTurn(account: string, landingPageId: string, messageId: string, replyId: string, reply: CreativeReply) {
  const { accountId, actorId, client } = await requireAccess(account, true);
  const { data, error } = await client.rpc("complete_landing_page_creative_turn_v1", {
    p_account_id: accountId, p_landing_page_id: landingPageId, p_actor_id: actorId,
    p_message_id: messageId, p_reply_id: replyId, p_reply: reply.text, p_synthesis: reply.readyForApproval,
  });
  if (error || typeof data !== "boolean") throw new Error("landing_page_turn_completion_failed");
  return data;
}
