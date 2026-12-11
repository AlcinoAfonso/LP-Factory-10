"use server";

import { revalidatePath } from "next/cache";
import { requireSuperAdmin } from "@/lib/access/guards";
import { eraseLandingPageImage } from "../../../../../lib/landing-pages/adapters/imageErasureAdapter";
import { createServiceClient } from "@/lib/supabase/service";

type Result = Awaited<ReturnType<typeof eraseLandingPageImage>>;
export type ImageErasureState = { state: "idle" | "error"; message?: string }
  | (Result & { caseId: string; digest: string });

export async function runImageErasure(accountId: string, accountSubdomain: string | null, _state: ImageErasureState, form: FormData): Promise<ImageErasureState> {
  const access = await requireSuperAdmin();
  if (!access.allowed) return { state: "error", message: "Acesso de superadmin necessário." };
  const apply = form.get("operation") === "apply";
  if (apply && form.get("confirmed") !== "on") return { state: "error", message: "Confirme a exclusão." };

  const caseId = String(form.get("caseId") ?? "").trim();
  const digest = String(form.get("digest") ?? "").trim().toLowerCase();
  try {
    const result = await eraseLandingPageImage(createServiceClient(), {
      accountId, caseId, digest, apply, unversionedBucketsVerified: form.get("unversioned") === "on",
    });
    if (result.state === "verified" && accountSubdomain) revalidatePath(`/a/${encodeURIComponent(accountSubdomain)}/base-comunicacao`);
    return { ...result, caseId, digest };
  } catch (error) {
    const code = error instanceof Error ? error.message : "";
    if (code === "image_erasure_invalid_request") return { state: "error", message: "Confira o número do caso e o SHA-256." };
    if (code === "image_erasure_bucket_versioning_unverified") {
      return { state: "error", message: "A exclusão requer confirmação de que nenhum dos dois buckets tem histórico de objetos." };
    }
    if (code === "image_erasure_no_matching_file") return { state: "error", message: "A foto não foi localizada nesta conta." };
    if (code === "image_erasure_embedded_copy") {
      return { state: "error", message: "Uma versão tem a foto incorporada ao código da página. Trate essa cópia antes de concluir ou repetir a exclusão." };
    }
    if (code === "image_erasure_busy") return { state: "error", message: "Há uma gravação de mídia em andamento na conta. Aguarde e confira novamente." };
    console.warn(JSON.stringify({ scope: "image_erasure", event: apply ? "apply_incomplete" : "inventory_unavailable" }));
    return { state: "error", message: apply
      ? "A exclusão pode estar parcial. Faça uma nova conferência antes de repetir ou encerrar o pedido."
      : "Não foi possível conferir os arquivos da conta. Tente novamente." };
  }
}
