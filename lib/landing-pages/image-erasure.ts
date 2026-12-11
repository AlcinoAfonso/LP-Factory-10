import { createHash } from "node:crypto";

export const landingPageFilesBucket = "landing-page-version-files";
export const approvedImageDigest = /^[a-f0-9]{64}$/;
export const imageErasureAccount = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
export const storedImageExtension = /\.(png|jpe?g|webp|gif|svg|avif|bmp|ico|tiff?)$/i;
export const storedTextExtension = /\.(html?|css|m?js|json|svg)$/i;
export const erasedImageContentType = "image/png";
// A transparent pixel has no source pixels or metadata.
export const erasedImageBytes = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNgYAAAAAMAASsJTYQAAAAASUVORK5CYII=",
  "base64",
);

export function imageDigest(bytes: Uint8Array) {
  return createHash("sha256").update(bytes).digest("hex");
}

export function imageDigestsInFile(path: string, contentType: string, bytes: Uint8Array): readonly string[] {
  const digests = new Set<string>();
  if (contentType.startsWith("image/") || storedImageExtension.test(path)) digests.add(imageDigest(bytes));
  if (storedTextExtension.test(path) || /^(text\/|application\/(json|javascript))/i.test(contentType)) {
    const text = new TextDecoder().decode(bytes);
    for (const match of text.matchAll(/data:image\/[a-z0-9.+-]+;base64,((?:[a-z0-9+/=]|%[0-9a-f]{2})+)/gi)) {
      const encoded = match[1].replace(/%([0-9a-f]{2})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
      if (/^[a-z0-9+/]+={0,2}$/i.test(encoded)) digests.add(imageDigest(Buffer.from(encoded, "base64")));
    }
  }
  return [...digests];
}

export function erasedImagePrefix(accountId: string) {
  return `${accountId}/_image-erasure`;
}

export function erasedDigestKey(accountId: string, digest: string) {
  return `${erasedImagePrefix(accountId)}/digests/${digest}`;
}

export function erasedVersionImageKey(accountId: string, versionId: string, path: string) {
  const key = imageDigest(Buffer.from(path));
  return `${erasedImagePrefix(accountId)}/versions/${versionId}/${key}`;
}
