import "server-only";

import { creativeCreationRequest, creativeDialogueRequest, type CreativeMessage, type CreativePage } from "./creative-responses";
import { receiveLandingPageDelivery } from "./receive-delivery";

type CreativeApproval = Readonly<{ messageId: string; actorId: string; at: string }>;
type CreativeDialogueMessage = CreativeMessage & Readonly<{ id: string; synthesis: boolean }>;

export type CreativeConversation = Readonly<{
  niche: string;
  messages: readonly CreativeDialogueMessage[];
  approval: CreativeApproval | null;
}>;

type CreativeTools = Pick<Parameters<typeof creativeCreationRequest>[0], "webSearch" | "imageGeneration">;

export function prepareCreativeDialogue(conversation: CreativeConversation) {
  return creativeDialogueRequest(conversation.niche, conversation.messages);
}

function approvedSynthesis(conversation: CreativeConversation) {
  const approval = conversation.approval;
  const latest = conversation.messages.at(-1);
  if (!approval || !latest?.synthesis || latest.role !== "assistant" || latest.id !== approval.messageId) {
    throw new Error("landing_page_approval_required");
  }
  return { approval, text: latest.text };
}

export function prepareCreativeCreation(conversation: CreativeConversation, tools: CreativeTools) {
  const { text } = approvedSynthesis(conversation);
  return creativeCreationRequest({ niche: conversation.niche, approvedTasks: text, ...tools });
}

// The transport and financial occurrence are supplied only by the validated E21/D10D integration.
export function saveCreativeDelivery(
  account: string, landingPageId: string, versionId: string,
  conversation: CreativeConversation, page: CreativePage,
) {
  const { approval, text } = approvedSynthesis(conversation);
  return receiveLandingPageDelivery(account, landingPageId, {
    versionId, suggestedName: page.suggestedName, nicheDescription: conversation.niche,
    tasks: { "Síntese aprovada": text },
    contextSnapshot: { synthesisMessageId: approval.messageId, approvedBy: approval.actorId, approvedAt: approval.at, notes: page.notes },
    origin: "ai_generation", entryFile: page.entryFile, files: page.files,
  });
}
