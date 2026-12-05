import "server-only";

import { z } from "zod";
import { requestOpenAiTranscription } from "../../openai-audio/transcriptions";
import { clientOpenAiCostContext, isOpenAiActiveCostTrackingEnabled } from "../../openai-costs";
import { readActiveNicheTranscription } from "../../openai-workloads/adapters/nicheTranscriptionConfigurationAdapter";
import { validateNicheVoiceAudio } from "./voice-audio";
import type { NicheVoiceResult } from "./voice-contract";

const target = z.object({
  account: z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/),
  dialogueId: z.uuid().nullable(),
  captureId: z.uuid({ version: "v4" }),
  version: z.string().regex(/^\d+$/).transform(Number).pipe(z.number().int().min(0).max(Number.MAX_SAFE_INTEGER)),
});

export const nicheVoiceDenied = {
  ok: false, message: "A transcrição não está disponível para esta conversa. Você pode continuar digitando.",
} as const;

export const nicheVoiceStale = {
  ok: false, message: "A conversa mudou. Atualize a página antes de gravar novamente.",
} as const;

export function parseNicheVoiceUpload(form: unknown) {
  if (!(form instanceof FormData)) return null;
  const parsed = target.safeParse({
    account: form.get("account"), dialogueId: form.get("dialogueId"),
    version: form.get("version"), captureId: form.get("captureId"),
  });
  const file = form.get("audio");
  return parsed.success && file instanceof Blob ? { ...parsed.data, file } : null;
}

async function voiceConfiguration() {
  if (!process.env.OPENAI_API_KEY?.trim()) return null;
  const configuration = await readActiveNicheTranscription();
  return configuration && isOpenAiActiveCostTrackingEnabled(configuration.environment) ? configuration : null;
}

export async function isNicheVoiceAvailable() {
  return Boolean(await voiceConfiguration());
}

type Actor = Readonly<{ accountId: string; userId: string }>;

export async function transcribeNicheVoice(
  input: NonNullable<ReturnType<typeof parseNicheVoiceUpload>>,
  authorize: () => Promise<Readonly<{ ok: true; actor: Actor }> | typeof nicheVoiceDenied | typeof nicheVoiceStale>,
  dependencies: Readonly<{
    readConfiguration?: typeof voiceConfiguration;
    validateAudio?: typeof validateNicheVoiceAudio;
    request?: typeof requestOpenAiTranscription;
    mark?: (stage: string) => void;
  }> = {},
): Promise<NicheVoiceResult> {
  const { mark } = dependencies;
  mark?.("initial_guard_start");
  const observed = await authorize();
  mark?.("initial_guard_end");
  if (!observed.ok) return observed;
  mark?.("audio_validation_start");
  const audio = await (dependencies.validateAudio ?? validateNicheVoiceAudio)(input.file);
  mark?.("audio_validation_end");
  if (!audio) return {
    ok: false, message: "Não foi possível validar a gravação. Use até 2 minutos e 3 MB ou continue digitando.",
  };
  const sameActor = async () => {
    const current = await authorize();
    return current.ok && current.actor.accountId === observed.actor.accountId && current.actor.userId === observed.actor.userId;
  };
  mark?.("pre_provider_guard_start");
  const stillAuthorized = await sameActor();
  mark?.("pre_provider_guard_end");
  if (!stillAuthorized) return nicheVoiceStale;
  mark?.("e21_start");
  const configuration = await (dependencies.readConfiguration ?? voiceConfiguration)();
  mark?.("e21_end");
  if (!configuration) return nicheVoiceDenied;
  const { accountId, userId } = observed.actor;
  mark?.("transcription_start");
  const result = await (dependencies.request ?? requestOpenAiTranscription)({
    audio, configuration, apiKey: process.env.OPENAI_API_KEY ?? "", captureId: input.captureId,
    actorId: userId, executionOrigin: "runtime",
    economicContext: clientOpenAiCostContext(accountId,
      input.dialogueId ? { kind: "niche_resolution", eventId: input.dialogueId } : null),
  }, mark ? { mark } : undefined);
  mark?.("transcription_end");
  if (!result.ok) return {
    ok: false, message: "Não foi possível transcrever a gravação. Você pode gravar de novo ou continuar digitando.",
  };
  mark?.("final_guard_start");
  const canReturnText = await sameActor();
  mark?.("final_guard_end");
  return canReturnText ? { ok: true, text: result.text } : nicheVoiceStale;
}
