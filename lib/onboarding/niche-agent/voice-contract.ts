export const nicheVoiceMaxBytes = 3_000_000;
export const nicheVoiceMaxSeconds = 120;

export type NicheVoiceResult = Readonly<{ ok: true; text: string } | { ok: false; message: string }>;
export type NicheVoiceAction = (data: FormData) => Promise<NicheVoiceResult>;
