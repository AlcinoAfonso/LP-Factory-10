import "server-only";

import { BlobSource, EncodedPacketSink, Input, MP4, WEBM } from "mediabunny";
import { nicheVoiceMaxBytes, nicheVoiceMaxSeconds } from "./voice-contract";

export type NicheVoiceAudio = Readonly<{ file: Blob; name: "audio.webm" | "audio.mp4" }>;

export async function validateNicheVoiceAudio(file: Blob): Promise<NicheVoiceAudio | null> {
  if (file.size < 12 || file.size > nicheVoiceMaxBytes) return null;
  const type = file.type.split(";")[0];
  if (type !== "audio/webm" && type !== "audio/mp4") return null;
  const webm = type === "audio/webm";
  const format = webm ? WEBM : MP4;
  const media = new Input({ formats: [format], source: new BlobSource(file) });
  try {
    const [track, ...others] = await media.getTracks();
    if (!track?.isAudioTrack() || others.length || (await track.getCodec()) !== (webm ? "opus" : "aac")) return null;
    if (!webm && (await track.getCodecParameterString()) !== "mp4a.40.2") return null;
    const aacFrameSeconds = webm ? 0 : 1024 / await track.getSampleRate();
    if (!Number.isFinite(aacFrameSeconds) || aacFrameSeconds < 0 || aacFrameSeconds > 0.128) return null;

    // MediaRecorder often omits the header duration. Validate the encoded time line,
    // including fragmented MP4, without decoding or retaining the media.
    let first: number | null = null;
    let previousTimestamp = -Infinity;
    let end = 0;
    let sampleSeconds = 0;
    let packetCount = 0;
    for await (const { timestamp, duration, data, byteLength } of new EncodedPacketSink(track).packets()) {
      if (!Number.isFinite(timestamp) || !Number.isFinite(duration) || duration < 0 ||
        timestamp < previousTimestamp || data.length !== byteLength || !data.length || ++packetCount > 48_000) return null;
      previousTimestamp = timestamp;
      const frameSeconds = webm ? opusPacketSeconds(data) : aacFrameSeconds;
      if (frameSeconds === null || frameSeconds <= 0) return null;
      const boundedDuration = Math.max(duration, frameSeconds);
      first ??= timestamp;
      end = Math.max(end, timestamp + boundedDuration);
      sampleSeconds += frameSeconds;
      if (end > nicheVoiceMaxSeconds || end - first > nicheVoiceMaxSeconds ||
        sampleSeconds > nicheVoiceMaxSeconds) return null;
    }
    // Use a declared duration only as an additional upper bound.
    const declared = await media.getDurationFromMetadata();
    if (first === null || (declared !== null && (!Number.isFinite(declared) || declared > nicheVoiceMaxSeconds))) {
      return null;
    }
    return { file, name: type === "audio/webm" ? "audio.webm" : "audio.mp4" };
  } catch {
    return null;
  } finally {
    media.dispose();
  }
}

// RFC 6716 §3.1–3.2. The Opus TOC supplies the duration even for WebM
// blocks at the end of a cluster, where no next timestamp may be available.
function opusPacketSeconds(data: Uint8Array) {
  const config = data[0] >> 3;
  const packing = data[0] & 3;
  if ((packing === 1 && data.length % 2 === 0) || (packing >= 2 && data.length < 2)) return null;
  const frames = packing === 0 ? 1 : packing === 3 ? data[1] & 63 : 2;
  const size = config >= 16 ? [2.5, 5, 10, 20][config % 4]
    : config >= 12 ? [10, 20][config % 2] : [10, 20, 40, 60][config % 4];
  const milliseconds = frames * size;
  return milliseconds > 0 && milliseconds <= 120 ? milliseconds / 1000 : null;
}
