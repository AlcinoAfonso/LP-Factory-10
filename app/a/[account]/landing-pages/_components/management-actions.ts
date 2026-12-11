"use server";

import { revalidatePath } from "next/cache";
import { redirect, RedirectType } from "next/navigation";
import { z } from "zod";
import { creativeImageConfirmationSchema, type CreativeImageIssues } from "../../../../../lib/landing-pages/creative-input";
import { startCreativeBriefGeneration } from "../../../../../lib/landing-pages/creative-runtime";
import { recoverLandingPageVersion, renameLandingPage, setLandingPageArchived } from "../../../../../lib/landing-pages/persistence";
import { managementNameSchema, parseTaskDefinition } from "../../../../../lib/landing-pages/task-definition";

export async function createLandingPageAction(
  account: string, _previous: string | CreativeImageIssues | null, form: FormData,
): Promise<string | CreativeImageIssues | null> {
  const request = parseTaskDefinition(form);
  const confirmation = creativeImageConfirmationSchema.optional().safeParse(form.get("confirmInvalidImages") ?? undefined);
  if (!request.success || !confirmation.success) return "Confira as escolhas, os campos complementares e o nome da Landing Page.";
  const { id, name, tasks } = request.data;
  const landingPageId = id.toLowerCase();
  try {
    const status = await startCreativeBriefGeneration(account, landingPageId, confirmation.data, { name, tasks });
    if (typeof status !== "string") return status;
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

export async function changeLandingPageArchiveAction(account: string, id: string, archived: boolean, selected?: string) {
  if (!z.uuid().safeParse(id).success) return { error: "Landing Page indisponível." };
  try {
    await setLandingPageArchived(account, id, archived);
  } catch (error) {
    return {
      error: error instanceof Error && error.message === "landing_page_busy"
        ? "Aguarde a conclusão da criação ou do salvamento para arquivar."
        : "Não foi possível atualizar o estado da Landing Page. Tente novamente.",
    };
  }
  const list = `/a/${encodeURIComponent(account)}/landing-pages`;
  const detail = `${list}/${id}`;
  revalidatePath(list);
  revalidatePath(detail);
  redirect(selected ? `${detail}?versao=${selected}` : detail, RedirectType.replace);
}

export async function recoverLandingPageVersionAction(account: string, id: string, sourceId: string, requestId: string) {
  if (![id, sourceId, requestId].every((value) => z.uuid().safeParse(value).success)) {
    return { error: "Versão indisponível." };
  }
  try {
    await recoverLandingPageVersion(account, id, sourceId, requestId);
  } catch (error) {
    const code = error instanceof Error ? error.message : null;
    return {
      error: code === "landing_page_archived" ? "Desarquive a Landing Page antes de recuperar uma versão."
        : code === "landing_page_files_missing" ? "Os arquivos desta versão estão indisponíveis. Nenhuma versão foi criada."
        : "Não foi possível confirmar a recuperação. Tente novamente.",
    };
  }
  const list = `/a/${encodeURIComponent(account)}/landing-pages`;
  const detail = `${list}/${id}`;
  revalidatePath(list);
  revalidatePath(detail);
  redirect(`${detail}?versao=${requestId}#landing-page-preview`, RedirectType.replace);
}
