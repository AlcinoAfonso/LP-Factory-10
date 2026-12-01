import { COMMUNICATION_IMAGE_MAX_BYTES, imageExtension } from "../../../../../lib/communication-base/materials";

export const VISUAL_IDENTITY_IMAGE_TYPES = "image/png,image/jpeg,image/webp";

export function suggestVisualIdentityName(file: File): string {
  return file.name.replace(/\.[^.]+$/, "").replace(/[_\s-]+/g, " ").trim().slice(0, 120).trim() || "Imagem";
}

export async function prepareVisualIdentityImage(file: File): Promise<File | null> {
  const signature = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const extension = imageExtension(signature, file.type);
  if (!extension) return null;
  if (extension === "webp") return file;

  try {
    if (extension === "png" && !(await canConvertPng(file))) return file;
    const image = await createImageBitmap(file, { imageOrientation: "from-image" });
    try {
      const { width, height } = image;
      // Bound the canvas allocation. Leave unusually large images in their original format.
      if (width * height > 32_000_000) return file;
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d");
      if (!context) return file;

      context.drawImage(image, 0, 0);
      const webp = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/webp", 0.95));
      if (webp?.type !== "image/webp" || webp.size === 0 || webp.size > COMMUNICATION_IMAGE_MAX_BYTES) return file;
      // Avoid a lossy re-encode for marginal savings unless it makes the upload fit.
      if (file.size <= COMMUNICATION_IMAGE_MAX_BYTES && webp.size >= file.size * 0.95) return file;

      const name = file.name.replace(/\.[^.]+$/, "") || "imagem";
      return new File([webp], name + ".webp", { type: webp.type, lastModified: file.lastModified });
    } finally {
      image.close();
    }
  } catch {
    return file;
  }
}

async function canConvertPng(file: File): Promise<boolean> {
  // acTL precedes IDAT in an animated PNG. Preserve the original if the header
  // is inconclusive or the source has greater color depth than WebP supports.
  const header = new DataView(await file.slice(0, 64 * 1024).arrayBuffer());
  if (header.byteLength < 33 || header.getUint8(24) === 16) return false;
  for (let offset = 8; offset + 8 <= header.byteLength;) {
    const type = header.getUint32(offset + 4);
    if (type === 0x6163544c) return false; // acTL
    if (type === 0x49444154) return true; // IDAT
    offset += header.getUint32(offset) + 12;
  }
  return false;
}
