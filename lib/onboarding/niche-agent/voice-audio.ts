import "server-only";

import { BufferSource, EncodedPacketSink, Input, MP4, WEBM } from "mediabunny";
import { nicheVoiceMaxBytes, nicheVoiceMaxSeconds } from "./voice-contract";

export type NicheVoiceAudio = Readonly<{ file: Blob; name: "audio.webm" | "audio.mp4" }>;

export async function validateNicheVoiceAudio(file: Blob): Promise<NicheVoiceAudio | null> {
  if (file.size < 12 || file.size > nicheVoiceMaxBytes) return null;
  const type = file.type.split(";")[0];
  if (type !== "audio/webm" && type !== "audio/mp4") return null;
  const webm = type === "audio/webm";
  const format = webm ? WEBM : MP4;
  const bytes = await file.arrayBuffer().catch(() => null);
  if (!bytes || !(webm ? completeWebmElements(new Uint8Array(bytes), 0, bytes.byteLength, 0)
    : completeMp4Boxes(new DataView(bytes)))) return null;
  const media = new Input({ formats: [format], source: new BufferSource(bytes) });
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

// A demuxer can recover complete packets from an incomplete upload. Verify the
// outer boundaries independently before accepting those packets as a full recording.
function completeMp4Boxes(bytes: DataView) {
  let offset = 0;
  let movieBoxes = 0;
  while (offset < bytes.byteLength) {
    const remaining = bytes.byteLength - offset;
    if (remaining < 8) return false;
    let size = bytes.getUint32(offset);
    if (bytes.getUint32(offset + 4) === 0x6d6f6f76 && ++movieBoxes > 1) return false; // moov
    const headerSize = size === 1 ? 16 : 8;
    if (size === 1) {
      if (remaining < headerSize || bytes.getUint32(offset + 8) !== 0) return false;
      size = bytes.getUint32(offset + 12);
    }
    if (size < headerSize || size > remaining) return false;
    offset += size;
  }
  return movieBoxes === 1;
}

const webmSegment = 0x18538067;
const webmCluster = 0x1f43b675;

function completeWebmElements(bytes: Uint8Array, start: number, end: number, depth: number): boolean {
  let offset = start;
  let segments = 0;
  while (offset < end) {
    const id = readEbmlNumber(bytes, offset, end, false);
    const size = id && readEbmlNumber(bytes, id.next, end, true);
    if (!size || !id) return false;
    const segment = id.value === webmSegment;
    if (segment && (depth !== 0 || ++segments > 1)) return false;
    const cluster = id.value === webmCluster && depth === 1;
    const next = size.unknownSize ? end : size.next + size.value;
    if (!Number.isSafeInteger(next) || next > end) return false;
    if (size.unknownSize && cluster) {
      // Unknown-size clusters run until their next sibling. Both use the same
      // bounded element framing, so continue scanning instead of skipping bytes.
      offset = size.next;
      continue;
    }
    if (segment || cluster) {
      if (!completeWebmElements(bytes, size.next, next, depth + 1)) return false;
    } else if (size.unknownSize) return false;
    offset = next;
  }
  return depth !== 0 || segments === 1;
}

function readEbmlNumber(bytes: Uint8Array, offset: number, end: number, sizeField: boolean) {
  const first = bytes[offset];
  if (offset >= end || !first) return null;
  const width = Math.clz32(first) - 23;
  const next = offset + width;
  if (next > end || (!sizeField && width > 4)) return null;
  const marker = 0x80 >> (width - 1);
  let value = sizeField ? first ^ marker : first;
  let unknownSize = sizeField && value === marker - 1;
  for (let index = offset + 1; index < next; index++) {
    value = value * 256 + bytes[index];
    unknownSize &&= bytes[index] === 255;
  }
  return { value, next, unknownSize };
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
