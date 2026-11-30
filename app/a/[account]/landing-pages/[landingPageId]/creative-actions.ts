"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import {
  createApprovedLandingPage, recoverCreativeOperation, sendCreativeMessage,
  type CreativeActionStatus,
} from "../../../../../lib/landing-pages/creative-runtime";

const requestSchema = z.discriminatedUnion("intent", [
  z.object({ intent: z.literal("send"), messageId: z.uuid(), message: z.string().trim().min(1) }),
  z.object({ intent: z.literal("create"), synthesisId: z.uuid() }),
  z.object({ intent: z.literal("recover") }),
]);

export async function creativeConversationAction(
  account: string, landingPageId: string, form: FormData,
): Promise<CreativeActionStatus | "invalid"> {
  const parsed = requestSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success || !z.uuid().safeParse(landingPageId).success) return "invalid";
  const target = landingPageId.toLowerCase();
  const request = parsed.data;
  let status: CreativeActionStatus;
  try {
    switch (request.intent) {
      case "send":
        status = await sendCreativeMessage(account, target, request.messageId.toLowerCase(), request.message);
        break;
      case "create":
        status = await createApprovedLandingPage(account, target, request.synthesisId.toLowerCase());
        break;
      case "recover":
        status = await recoverCreativeOperation(account, target);
        break;
    }
  } catch {
    status = "unavailable";
  }
  const list = `/a/${encodeURIComponent(account)}/landing-pages`;
  revalidatePath(`${list}/${target}`);
  if (status === "saved") revalidatePath(list);
  return status;
}
