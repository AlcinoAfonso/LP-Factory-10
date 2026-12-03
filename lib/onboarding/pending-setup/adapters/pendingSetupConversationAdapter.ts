import "server-only";

import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { closeOpenAiNicheDialogueOccurrence } from "../../../openai-costs/recorder";
import type {
  PendingSetupConversation,
  PendingSetupConfirmationKind,
  PendingSetupMessage,
  PendingSetupResolutionOutcome,
  PendingSetupStage,
  PendingSetupWriteResult,
} from "../contracts";
import { pendingSetupProposal } from "../contracts";
import { readPendingSetupDialogueContext } from "./pendingSetupAccountContextAdapter";
import { resolvePreferredNameFromAuth } from "../policy";
import { isE1011PassageEnabled, isE1012AttendanceEnabled } from "../config";
import { z } from "zod";
import { readNicheBusinessNameCandidate, type SynthesisWrite } from "../../niche-agent/dialogue";
import { dialogueState } from "../../niche-agent/runtime";

type ConversationRow = {
  id: string;
  account_id: string;
  user_id: string;
  preferred_name: string | null;
  business_display_name?: string | null;
  business_context_text: string | null;
  stage: PendingSetupStage;
  confirmation_kind: PendingSetupConfirmationKind | null;
  resolution_outcome: PendingSetupResolutionOutcome | null;
  preferred_name_declined?: boolean;
  attendance_proposal?: PendingSetupConversation["attendanceProposal"];
  pending_turn_intent?: PendingSetupConversation["attendanceTurnIntent"];
  version: number | string;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
};

type MessageRow = {
  id: string;
  ordinal: number;
  role: "user" | "assistant";
  content: string;
  created_at: string;
};

function mapMessage(row: MessageRow): PendingSetupMessage {
  return {
    id: row.id,
    ordinal: Number(row.ordinal),
    role: row.role,
    content: row.content,
    createdAt: row.created_at,
  };
}

function mapConversation(
  row: ConversationRow,
  messages: readonly MessageRow[],
): PendingSetupConversation {
  return {
    id: row.id,
    accountId: row.account_id,
    userId: row.user_id,
    preferredName: row.preferred_name,
    businessDisplayName: row.business_display_name ?? null,
    businessContextText: row.business_context_text,
    stage: row.stage,
    confirmationKind: row.confirmation_kind,
    resolutionOutcome: row.resolution_outcome,
    attendanceEnabled: isE1012AttendanceEnabled(),
    preferredNameDeclined: row.preferred_name_declined ?? false,
    attendanceProposal: row.attendance_proposal ?? null,
    attendanceTurnIntent: row.pending_turn_intent ?? null,
    version: Number(row.version),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    completedAt: row.completed_at,
    messages: messages.map(mapMessage),
  };
}

function writeFailure(error: unknown): PendingSetupWriteResult {
  const code = String((error as { code?: unknown } | null)?.code ?? "");
  const message = String((error as { message?: unknown } | null)?.message ?? "");
  if (
    code === "40001"
    || message.includes("version_conflict")
    || message.includes("stage_not_claimable")
  ) {
    return { ok: false, reason: "conflict" };
  }
  if (code === "42501" || message.includes("actor_not_allowed")) {
    return { ok: false, reason: "forbidden" };
  }
  if (code === "22023" || code === "23514") {
    return { ok: false, reason: "invalid" };
  }
  return { ok: false, reason: "write_failed" };
}

export async function isPendingSetupDialogueAvailableForVoice(input: Readonly<{
  accountId: string; userId: string; dialogueId: string; version: number;
}>): Promise<boolean> {
  const service = createServiceClient();
  const [conversation, dialogue] = await Promise.all([
    service.from("account_pending_setup_conversations").select("version,stage,business_display_name")
      .eq("id", input.dialogueId).eq("account_id", input.accountId).eq("user_id", input.userId).maybeSingle(),
    service.from("account_dialogues").select("niche_state")
      .eq("id", input.dialogueId).eq("account_id", input.accountId).eq("user_id", input.userId)
      .eq("origin", "pending_setup").is("ended_at", null).is("pending_turn_token", null).maybeSingle(),
  ]);
  const state = dialogueState.safeParse(dialogue.data?.niche_state);
  if (conversation.error || dialogue.error || !conversation.data || !state.success) return false;
  const { version, stage, business_display_name } = conversation.data;
  const ready = stage === "ready_to_complete" && (!isE1011PassageEnabled() || Boolean(business_display_name));
  return Number(version) === input.version && !ready && stage !== "completed" &&
    (!state.data.requestId || state.data.requestId === state.data.lastRequestId);
}

export async function loadPendingSetupConversation(input: {
  accountId: string;
  userId: string;
}): Promise<PendingSetupConversation | null> {
  const authClient = await createClient();
  const {
    data: { user },
  } = await authClient.auth.getUser();
  if (!user?.id || user.id !== input.userId) return null;

  const preferredName = resolvePreferredNameFromAuth(user.user_metadata, user.email);
  const service = createServiceClient();
  const attendanceEnabled = isE1012AttendanceEnabled();
  if (!attendanceEnabled) {
    const { data: ready, error: readyError } = await service.from("account_pending_setup_conversations")
      .select("id").eq("account_id", input.accountId).eq("user_id", input.userId)
      .eq("stage", "ready_to_complete").maybeSingle();
    if (readyError || !ready) return null;
  }

  const columns =
    "id,account_id,user_id,preferred_name,business_context_text,stage,confirmation_kind,resolution_outcome,version,created_at,updated_at,completed_at";
  const { data: conversationId, error: startError } = await service.rpc(
    attendanceEnabled ? "start_account_pending_setup_v2" : "start_account_pending_setup_v1",
    {
      p_account_id: input.accountId,
      p_user_id: input.userId,
      p_preferred_name: preferredName,
    },
  );

  if (startError || typeof conversationId !== "string") {
    console.error("pendingSetupConversation start failed", {
      code: (startError as { code?: unknown } | null)?.code ?? "invalid_response",
    });
    return null;
  }

  const [{ data: conversation, error: conversationError }, { data: messages, error: messagesError }] =
    await Promise.all([
      service
        .from("account_pending_setup_conversations")
        .select([
          columns,
          ...(isE1011PassageEnabled() ? ["business_display_name"] : []),
          ...(isE1012AttendanceEnabled() ? ["attendance_proposal,pending_turn_intent,preferred_name_declined"] : []),
        ].join(","))
        .eq("id", conversationId)
        .eq("account_id", input.accountId)
        .eq("user_id", input.userId)
        .maybeSingle(),
      isE1012AttendanceEnabled() ? Promise.resolve({ data: [], error: null }) : service
        .from("account_pending_setup_messages")
        .select("id,ordinal,role,content,created_at")
        .eq("conversation_id", conversationId)
        .order("ordinal", { ascending: true }),
    ]);

  if (conversationError || messagesError || !conversation) {
    console.error("pendingSetupConversation read failed", {
      conversation_code: (conversationError as { code?: unknown } | null)?.code ?? null,
      messages_code: (messagesError as { code?: unknown } | null)?.code ?? null,
    });
    return null;
  }

  if (isE1012AttendanceEnabled() && (conversation as unknown as ConversationRow).attendance_proposal &&
    !pendingSetupProposal.safeParse((conversation as unknown as ConversationRow).attendance_proposal).success) {
    console.error("pendingSetupConversation read failed", { conversation_code: "proposal_invalid" });
    return null;
  }
  const mapped = mapConversation(conversation as unknown as ConversationRow, ((messages ?? []) as MessageRow[]));
  if (!isE1012AttendanceEnabled()) return mapped;
  const dialogue = await readPendingSetupDialogueContext({ ...input, conversationId });
  return dialogue ? { ...mapped, messages: dialogue.messages, accountContext: dialogue.context,
    dialogueState: dialogue.state, businessNameCandidate: readNicheBusinessNameCandidate(dialogue.context.summary) } : null;
}

type PendingTurnFence = { conversationId: string; accountId: string; userId: string; version: number; token: string };
function turnFence(input: PendingTurnFence) {
  return { p_conversation_id: input.conversationId, p_account_id: input.accountId, p_user_id: input.userId,
    p_expected_version: input.version, p_turn_token: input.token };
}

export async function claimPendingNicheTurn(input: PendingTurnFence & { requestId: string; content: string }) {
  const { data, error } = await createServiceClient().rpc("claim_account_pending_setup_turn_v3", {
    ...turnFence(input), p_request_id: input.requestId, p_content: input.content,
  });
  const parsed = z.object({ version: z.number().int().positive(), replay: z.boolean() }).safeParse(data);
  return !error && parsed.success ? parsed.data : null;
}

export async function commitPendingNicheTurn(input: PendingTurnFence & {
  reply: string; summary: string | null; observed: NonNullable<PendingSetupConversation["accountContext"]>;
  understanding: string; preferredName: string | null; preferredNameDeclined: boolean;
  stage: PendingSetupStage; proposal: PendingSetupConversation["attendanceProposal"]; accept: boolean;
  observedTaxon: string | null; observedRevision: number; nameProposal: string | null;
  nameReaction: string; clearOperational: boolean; synthesis: SynthesisWrite;
}) {
  const { data, error } = await createServiceClient().rpc("commit_account_pending_setup_turn_v5", {
    ...turnFence(input), p_reply: input.reply, p_summary: input.summary,
    p_observed_summary: input.observed.summary, p_observed_summary_updated_at: input.observed.updatedAt,
    p_understanding: input.understanding, p_preferred_name: input.preferredName,
    p_preferred_name_declined: input.preferredNameDeclined, p_next_stage: input.stage,
    p_proposal: input.proposal, p_accept: input.accept, p_observed_primary_taxon_id: input.observedTaxon,
    p_observed_niche_revision: input.observedRevision, p_name_proposal: input.nameProposal,
    p_name_reaction: input.nameReaction, p_passage_enabled: isE1011PassageEnabled(),
    p_clear_operational: input.clearOperational,
    p_synthesis: input.synthesis,
  });
  return !error && Number.isSafeInteger(Number(data)) && Number(data) > input.version;
}

export async function releasePendingNicheTurn(input: PendingTurnFence) {
  return createServiceClient().rpc("release_account_pending_setup_turn_v2", turnFence(input));
}

export async function setPendingSetupBusinessDisplayName(input: {
  conversationId: string;
  accountId: string;
  userId: string;
  businessDisplayName: string;
  expectedVersion: number;
}): Promise<PendingSetupWriteResult> {
  if (!isE1011PassageEnabled()) return { ok: false, reason: "forbidden" };
  const { data, error } = await createServiceClient().rpc(
    "set_account_pending_setup_business_name_v1",
    {
      p_conversation_id: input.conversationId,
      p_account_id: input.accountId,
      p_user_id: input.userId,
      p_business_display_name: input.businessDisplayName,
      p_expected_version: input.expectedVersion,
    },
  );
  if (error) return writeFailure(error);
  const version = Number(data);
  return Number.isSafeInteger(version) && version >= 1
    ? { ok: true, version }
    : { ok: false, reason: "write_failed" };
}

export async function completePendingSetup(input: {
  conversationId: string;
  accountId: string;
  userId: string;
  expectedVersion: number;
  resolutionOutcome: PendingSetupResolutionOutcome;
  whatsapp?: string | null;
}): Promise<PendingSetupWriteResult> {
  const service = createServiceClient();
  const attendance = isE1012AttendanceEnabled();
  const completionRpc = attendance ? "complete_account_pending_setup_attendance_v3"
    : isE1011PassageEnabled() ? "complete_account_pending_setup_v2"
    : "complete_account_pending_setup_v1";
  const { data, error } = await service.rpc(completionRpc, {
    p_conversation_id: input.conversationId,
    p_account_id: input.accountId,
    p_user_id: input.userId,
    p_expected_version: input.expectedVersion,
    p_resolution_outcome: input.resolutionOutcome,
    ...(attendance ? { p_passage_enabled: isE1011PassageEnabled(), p_whatsapp: input.whatsapp ?? null } : {}),
  });

  if (error) return writeFailure(error);
  if (data !== true) return { ok: false, reason: "write_failed" };
  await closeOpenAiNicheDialogueOccurrence(input.accountId, input.conversationId);
  return { ok: true, version: input.expectedVersion + 1 };
}

// Presentation only: the caller has already authorized an active account and member.
export async function readCompletedPendingSetupName(accountId: string): Promise<string | null> {
  if (!isE1011PassageEnabled()) return null;
  const { data, error } = await createServiceClient().from("account_pending_setup_conversations")
    .select("business_display_name").eq("account_id", accountId).eq("stage", "completed")
    .not("business_display_name", "is", null).order("completed_at", { ascending: false }).order("id", { ascending: false }).limit(1).maybeSingle();
  return error ? null : (data as { business_display_name: string } | null)?.business_display_name ?? null;
}
