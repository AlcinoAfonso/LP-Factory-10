import { Buffer } from "node:buffer";

const formats = new Map([
  ["font/woff2", { extension: ".woff2", signature: 0x774f4632, headerSize: 48 }],
  ["font/woff", { extension: ".woff", signature: 0x774f4646, headerSize: 44 }],
  ["font/ttf", { extension: ".ttf", signature: 0x00010000, headerSize: 12 }],
  ["font/otf", { extension: ".otf", signature: 0x4f54544f, headerSize: 12 }],
]);

type PackagedFile = { path: string; contentType: string; data: Uint8Array };
const utf8 = new TextDecoder("utf-8", { fatal: true });

export function isFontMediaType(contentType: string) {
  return contentType.trim().toLowerCase().startsWith("font/");
}

function matchesFontFormat({ path, contentType, data }: PackagedFile) {
  const format = formats.get(contentType.trim().toLowerCase());
  if (!format || !path.toLowerCase().endsWith(format.extension) || data.byteLength <= format.headerSize) return false;

  const header = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (header.getUint32(0) !== format.signature) return false;
  if (format.headerSize === 12) {
    const tableCount = header.getUint16(4);
    return tableCount > 0 && data.byteLength > format.headerSize + tableCount * 16;
  }
  return header.getUint16(12) > 0 && header.getUint32(8) === data.byteLength;
}

// The structured response carries text. Decode it before recording the original file.
export function decodeFontFile(path: string, contentType: string, text: string): Uint8Array | null {
  if (!text.length || text.length % 4 !== 0) return null;
  const data = Buffer.from(text, "base64");
  return data.toString("base64") === text && matchesFontFormat({ path, contentType, data }) ? data : null;
}

export function validatePackagedFont(file: PackagedFile, license: PackagedFile | undefined) {
  if (!matchesFontFormat(file)) throw new Error("landing_page_invalid_font");
  if (license?.contentType.trim().toLowerCase() !== "text/plain" || !utf8.decode(license.data).trim()) {
    throw new Error("landing_page_font_license_missing");
  }
}
