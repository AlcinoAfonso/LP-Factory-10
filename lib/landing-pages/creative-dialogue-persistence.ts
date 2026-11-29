import "server-only";

import { z } from "zod";
import { readAccountOfficialNiche } from "../onboarding/niche-resolution/adapters/accountOfficialNicheAdapter";
import { requireAccess } from "./persistence";
import type { CreativeConversation } from "./creative-operations";
import type { CreativeReply } from "./creative-responses";

const dialogueColumns = "creative_niche_description,creative_approved_message_id,creative_approved_by,creative_approved_at";
const dialogueOrigin = "landing_page_creative";
const messageSchema = z.object({
  id: z.uuid(), role: z.enum(["user", "assistant"]), content: z.string(), creative_synthesis: z.boolean(),
});

export async function readCreativeEntry(account: string): Promise<"ready" | "viewer" | "niche_required" | "unavailable"> {
  const { accountId, role, client } = await requireAccess(account, false);
  if (role === "viewer") return "viewer";
  const [dialogues, niche] = await Promise.all([
    client.from("account_dialogues").select("landing_page_identity_id").eq("origin", dialogueOrigin).limit(0),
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

export async function readCreativeDialogue(account: string, landingPageId: string): Promise<CreativeConversation | null> {
  const { accountId, client } = await requireAccess(account, false);
  const { data, error } = await client.from("account_dialogues").select(dialogueColumns)
    .eq("account_id", accountId).eq("origin", dialogueOrigin)
    .eq("landing_page_identity_id", landingPageId).maybeSingle();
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
    approval: data.creative_approved_message_id ? {
      messageId: data.creative_approved_message_id,
      actorId: data.creative_approved_by,
      at: data.creative_approved_at,
    } : null,
  };
}

export async function approveCreativeTasks(account: string, landingPageId: string, messageId: string) {
  const { accountId, actorId, client } = await requireAccess(account, true);
  const { data, error } = await client.rpc("approve_landing_page_creative_tasks_v1", {
    p_account_id: accountId,
    p_landing_page_id: landingPageId,
    p_actor_id: actorId,
    p_message_id: messageId,
  });
  if (error || typeof data !== "boolean") throw new Error("landing_page_approval_failed");
  return data;
}

export async function claimCreativeTurn(account: string, landingPageId: string, messageId: string, message: string) {
  const { accountId, actorId, client } = await requireAccess(account, true);
  const { data, error } = await client.rpc("claim_landing_page_creative_turn_v1", {
    p_account_id: accountId, p_landing_page_id: landingPageId, p_actor_id: actorId,
    p_message_id: messageId, p_message: message,
  });
  if (error || typeof data !== "boolean") throw new Error("landing_page_turn_claim_failed");
  return data;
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
