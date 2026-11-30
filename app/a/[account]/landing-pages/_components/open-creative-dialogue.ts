"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { openCreativeDialogue } from "../../../../../lib/landing-pages/creative-dialogue-persistence";
import { createApprovedLandingPage, creativeRequestsEnabled } from "../../../../../lib/landing-pages/creative-runtime";

export async function openCreativeDialogueAction(
  account: string, _previous: string | null, formData: FormData,
): Promise<string | null> {
  const request = z.uuid().safeParse(formData.get("landingPageId"));
  if (!request.success) return "Não foi possível iniciar a criação. Atualize a página e tente novamente.";
  if (!creativeRequestsEnabled()) return "A criação de Landing Pages está indisponível no momento.";
  let landingPageId: string;
  try {
    landingPageId = await openCreativeDialogue(account, request.data.toLowerCase());
  } catch (error) {
    if (error instanceof Error && error.message === "landing_page_niche_required") {
      return "Defina o nicho oficial da conta para criar a Landing Page.";
    }
    return "Não foi possível iniciar a criação. Tente novamente.";
  }
  try {
    await createApprovedLandingPage(account, landingPageId);
  } catch {
    // The identity and any durable generation state remain accessible for recovery.
  }
  const list = `/a/${encodeURIComponent(account)}/landing-pages`;
  revalidatePath(list);
  revalidatePath(`${list}/${landingPageId}`);
  redirect(`${list}/${landingPageId}`);
}
