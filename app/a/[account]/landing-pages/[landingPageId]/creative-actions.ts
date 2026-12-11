"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { creativeImageConfirmationSchema, type CreativeImageIssues } from "../../../../../lib/landing-pages/creative-input";
import {
  createApprovedLandingPage, recoverCreativeOperation, startCreativeBriefGeneration,
  type CreativeActionStatus,
} from "../../../../../lib/landing-pages/creative-runtime";

const requestSchema = z.discriminatedUnion("intent", [
  z.object({ intent: z.literal("create") }),
  z.object({ intent: z.literal("start_brief"), confirmInvalidImages: creativeImageConfirmationSchema.optional() }),
  z.object({ intent: z.literal("recover") }),
]);

export async function creativeConversationAction(
  account: string, landingPageId: string, form: FormData,
): Promise<CreativeActionStatus | CreativeImageIssues | "invalid"> {
  const parsed = requestSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success || !z.uuid().safeParse(landingPageId).success) return "invalid";
  const target = landingPageId.toLowerCase();
  const request = parsed.data;
  let status: CreativeActionStatus | CreativeImageIssues;
  try {
    switch (request.intent) {
      case "create":
        status = await createApprovedLandingPage(account, target);
        break;
      case "start_brief":
        status = await startCreativeBriefGeneration(account, target, request.confirmInvalidImages);
        break;
      case "recover":
        status = await recoverCreativeOperation(account, target);
        break;
    }
  } catch {
    status = "unavailable";
  }
  if (typeof status !== "string") return status;
  const list = `/a/${encodeURIComponent(account)}/landing-pages`;
  revalidatePath(`${list}/${target}`);
  if (status === "saved") revalidatePath(list);
  return status;
}
