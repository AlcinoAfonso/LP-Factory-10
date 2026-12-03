import "server-only";
import { z } from "zod";
import { voicePreviewMaxBytes, type VoicePreviewResult } from "./voice-preview-contract";

const previewBranch = "codex-app/d15e-voice-preview";
const qaAccountIds = [
  "0b356bf5-cab5-4597-9a98-0ffcc1a61b1b", // Pending Setup fixture
  "ea31d2f5-5afd-4568-9549-bdbd779170b0", // Base de Comunicação fixture
];
const target = z.object({
  account: z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/),
  dialogueId: z.uuid().nullable(),
  version: z.string().regex(/^\d+$/).transform(Number).pipe(z.number().int().min(0).max(Number.MAX_SAFE_INTEGER)),
});

function isVoicePreviewDeployment() {
  return process.env.VERCEL_ENV === "preview" && process.env.VERCEL_GIT_COMMIT_REF === previewBranch;
}

export function canUseVoicePreview(accountId: string) {
  return isVoicePreviewDeployment() && qaAccountIds.includes(accountId);
}

export const voicePreviewDenied = {
  ok: false, message: "A transcrição de teste não está disponível para esta conversa. Você pode continuar digitando.",
} as const;

export const voicePreviewStale = {
  ok: false, message: "A conversa mudou. Atualize a página antes de gravar novamente.",
} as const;

export function parseVoicePreviewUpload(form: unknown) {
  if (!isVoicePreviewDeployment() || !(form instanceof FormData)) return null;
  const parsed = target.safeParse({
    account: form.get("account"), dialogueId: form.get("dialogueId"), version: form.get("version"),
  });
  const file = form.get("audio");
  return parsed.success && file instanceof Blob ? { ...parsed.data, file } : null;
}

export async function simulateVoicePreview(file: Blob): Promise<VoicePreviewResult> {
  if (file.size < 12 || file.size > voicePreviewMaxBytes) {
    return { ok: false, message: "A gravação está vazia ou excede 3 MB. Grave novamente ou continue digitando." };
  }
  const type = file.type.toLowerCase().split(";")[0];
  const bytes = new DataView(await file.slice(0, 12).arrayBuffer());
  const supported = (type === "audio/webm" && bytes.getUint32(0) === 0x1a45dfa3) ||
    (type === "audio/mp4" && bytes.getUint32(4) === 0x66747970);
  if (!supported) return { ok: false, message: "Formato de áudio indisponível. Você pode continuar digitando." };

  return { ok: true, text: "Trabalho com serviços de manutenção residencial." };
}
