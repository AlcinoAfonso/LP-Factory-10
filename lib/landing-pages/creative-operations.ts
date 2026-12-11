import "server-only";

import type { CreativeInputSnapshot } from "./creative-input";
import { legacyCreativeCreationRequest, creativeDialogueRequest, type CreativeMessage, type CreativePage } from "./creative-responses";
import { receiveLandingPageDelivery } from "./receive-delivery";

type CreativeApproval = Readonly<{ messageId: string | null; actorId: string; at: string }>;
type CreativeDialogueMessage = CreativeMessage & Readonly<{ id: string; synthesis: boolean }>;

export type CreativeConversation = Readonly<{
  niche: string;
  messages: readonly CreativeDialogueMessage[];
  approval: CreativeApproval | null;
}>;

type CreativeTools = Parameters<typeof import("./creative-responses").creativeCreationRequest>[0];

export function prepareCreativeDialogue(conversation: CreativeConversation) {
  return creativeDialogueRequest(conversation.niche, conversation.messages);
}

function approvedSynthesis(conversation: CreativeConversation) {
  const approval = conversation.approval;
  if (!approval) throw new Error("landing_page_approval_required");
  if (approval.messageId === null) return { approval, text: null };
  const latest = conversation.messages.at(-1);
  if (!latest?.synthesis || latest.role !== "assistant" || latest.id !== approval.messageId) {
    throw new Error("landing_page_approval_required");
  }
  return { approval, text: latest.text };
}

export function prepareCreativeCreation(conversation: CreativeConversation, tools: CreativeTools) {
  approvedSynthesis(conversation);
  return legacyCreativeCreationRequest({ ...tools, niche: conversation.niche });
}

// The transport and financial occurrence are supplied only by the validated E21/D10D integration.
export function saveCreativeDelivery(
  writer: Parameters<typeof receiveLandingPageDelivery>[0], landingPageId: string, versionId: string,
  conversation: CreativeConversation, page: CreativePage, snapshot?: CreativeInputSnapshot | null,
) {
  const { approval, text } = approvedSynthesis(conversation);
  return receiveLandingPageDelivery(writer, landingPageId, {
    versionId, suggestedName: page.suggestedName, nicheDescription: conversation.niche,
    tasks: snapshot?.brief.tasks ?? (text === null ? {} : { "Síntese aprovada": text }),
    contextSnapshot: {
      ...(approval.messageId === null ? { authorization: "create_click" } : { synthesisMessageId: approval.messageId }),
      approvedBy: approval.actorId, approvedAt: approval.at, notes: page.notes,
      ...(snapshot ? { officialNiche: snapshot.brief.officialNiche, communicationBase: snapshot.base, media: snapshot.images } : {}),
      ...(snapshot?.brief.tasks.trafficSource ? { trafficSource: snapshot.brief.tasks.trafficSource } : {}),
    },
    origin: "ai_generation", entryFile: page.entryFile, files: page.files,
  });
}
