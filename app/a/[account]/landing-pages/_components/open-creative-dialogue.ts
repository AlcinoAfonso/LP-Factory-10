"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { openCreativeDialogue } from "../../../../../lib/landing-pages/creative-dialogue-persistence";

export async function openCreativeDialogueAction(
  account: string, _previous: string | null, formData: FormData,
): Promise<string | null> {
  const request = z.uuid().safeParse(formData.get("landingPageId"));
  if (!request.success) return "Não foi possível iniciar a conversa. Atualize a página e tente novamente.";
  let landingPageId: string;
  try {
    landingPageId = await openCreativeDialogue(account, request.data.toLowerCase());
  } catch (error) {
    if (error instanceof Error && error.message === "landing_page_niche_required") {
      return "Defina o nicho oficial da conta para iniciar a conversa.";
    }
    return "Não foi possível iniciar a conversa. Tente novamente.";
  }
  redirect(`/a/${encodeURIComponent(account)}/landing-pages/${landingPageId}`);
}
