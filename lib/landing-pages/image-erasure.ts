import { createHash } from "node:crypto";

export const landingPageFilesBucket = "landing-page-version-files";
export const approvedImageDigest = /^[a-f0-9]{64}$/;
export const imageErasureAccount = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
export const erasedImageContentType = "image/png";
// A transparent pixel has no source pixels or metadata.
export const erasedImageBytes = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNgYAAAAAMAASsJTYQAAAAASUVORK5CYII=",
  "base64",
);

export function imageDigest(bytes: Uint8Array) {
  return createHash("sha256").update(bytes).digest("hex");
}

export function imageDigestsInFile(bytes: Uint8Array): readonly string[] {
  const digests = new Set([imageDigest(bytes)]);
  const content = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("latin1");
  for (const [, metadata, payload] of content.matchAll(/data:(image\/[a-z0-9.+-]+(?:;[a-z0-9=._+-]+)*),([^\s"'<>\x60]+)/gi)) {
    // A closing parenthesis terminates an unquoted CSS url(), but is legal in a quoted URI.
    const closing = payload.indexOf(")");
    const candidates = closing > 0 ? [payload, payload.slice(0, closing)] : [payload];
    for (const candidate of candidates) {
      const raw = Buffer.from(candidate.replace(/%([0-9a-f]{2})/gi,
        (_, hex: string) => String.fromCharCode(parseInt(hex, 16))), "latin1");
      if (!metadata.toLowerCase().endsWith(";base64")) {
        digests.add(imageDigest(raw));
        continue;
      }
      const encoded = raw.toString("latin1");
      if (/^[a-z0-9+/]+={0,2}$/i.test(encoded)) digests.add(imageDigest(Buffer.from(encoded, "base64")));
    }
  }
  return [...digests];
}

export function erasedImagePrefix(accountId: string) {
  return `${accountId}/_image-erasure`;
}

export function erasedDigestKey(accountId: string, digest: string) {
  return `${erasedImageDigestPrefix(accountId)}/${digest}`;
}

export function erasedImageDigestPrefix(accountId: string) {
  return `${erasedImagePrefix(accountId)}/digests`;
}

export function erasedVersionImageKey(accountId: string, versionId: string, path: string) {
  const key = imageDigest(Buffer.from(path));
  return `${erasedImagePrefix(accountId)}/versions/${versionId}/${key}`;
}
