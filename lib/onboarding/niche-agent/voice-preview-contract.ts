export const voicePreviewMaxBytes = 3_000_000;
export const voicePreviewMaxSeconds = 120;

export type VoicePreviewResult = Readonly<{ ok: true; text: string } | { ok: false; message: string }>;
export type VoicePreviewAction = (data: FormData) => Promise<VoicePreviewResult>;
