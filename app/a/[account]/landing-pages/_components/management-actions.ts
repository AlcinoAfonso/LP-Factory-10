"use server";

import { revalidatePath } from "next/cache";
import { redirect, RedirectType } from "next/navigation";
import { z } from "zod";
import { startCreativeBriefGeneration } from "../../../../../lib/landing-pages/creative-runtime";
import { createLandingPageBrief, renameLandingPage } from "../../../../../lib/landing-pages/persistence";
import { managementNameSchema, parseTaskDefinition } from "../../../../../lib/landing-pages/task-definition";

export async function createLandingPageAction(
  account: string, _previous: string | null, form: FormData,
): Promise<string | null> {
  const request = parseTaskDefinition(form);
  if (!request.success) return "Confira as escolhas, os campos complementares e o nome da Landing Page.";
  const { id, name, tasks } = request.data;
  let landingPageId: string;
  try {
    landingPageId = await createLandingPageBrief(account, id, name, tasks);
  } catch (error) {
    if (error instanceof Error && error.message === "landing_page_access_denied") {
      return "A sessão atual não pode criar Landing Pages nesta conta. Reabra a conta com uma sessão autorizada.";
    }
    if (error instanceof Error && error.message === "landing_page_niche_required") {
      return "Defina o nicho oficial da conta para criar a Landing Page.";
    }
    return "Não foi possível salvar a Landing Page. Tente novamente.";
  }
  const list = `/a/${encodeURIComponent(account)}/landing-pages`;
  try {
    await startCreativeBriefGeneration(account, landingPageId);
  } catch {
    // The confirmed identity remains accessible even if the status read or dispatch fails.
  }
  revalidatePath(list);
  revalidatePath(`${list}/${landingPageId}`);
  redirect(`${list}/${landingPageId}`, RedirectType.replace);
}

export async function renameLandingPageAction(account: string, id: string, value: string) {
  const name = managementNameSchema.safeParse(value);
  if (!z.uuid().safeParse(id).success || !name.success) {
    return { error: "Informe o nome da Landing Page." };
  }
  try {
    const savedName = await renameLandingPage(account, id, name.data);
    const list = `/a/${encodeURIComponent(account)}/landing-pages`;
    revalidatePath(list);
    revalidatePath(`${list}/${id.toLowerCase()}`);
    return { name: savedName };
  } catch {
    return { error: "Não foi possível salvar o nome. Tente novamente." };
  }
}
