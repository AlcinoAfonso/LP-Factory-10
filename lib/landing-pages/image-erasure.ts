import { createHash } from "node:crypto";
import { defaultTreeAdapter as tree, parse, type DefaultTreeAdapterTypes } from "parse5";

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
  collectDataImageDigests(content, digests);
  if (/<[a-z!]/i.test(content) && /&(?:#|[a-z])/i.test(content)) {
    function inspectMarkup(node: DefaultTreeAdapterTypes.Node) {
      if (tree.isElementNode(node)) {
        for (const { value } of node.attrs) {
          const trimmed = value.trim();
          if (/^data:image\//i.test(trimmed)) collectDataImageDigests(trimmed, digests, true);
          else if (/data:image\//i.test(value)) collectDataImageDigests(value, digests);
        }
      }
      if ("childNodes" in node) for (const child of node.childNodes) inspectMarkup(child);
      if ("content" in node) inspectMarkup(node.content);
    }
    inspectMarkup(parse(content));
  }
  return [...digests];
}

function collectDataImageDigests(content: string, digests: Set<string>, wholeValue = false) {
  for (const match of content.matchAll(/data:(image\/[a-z0-9.+-]+(?:;[a-z0-9=._+-]+)*),/gi)) {
    const [, metadata] = match;
    const start = match.index + match[0].length;
    const remainder = content.slice(start);
    let previous = match.index - 1;
    while (previous >= 0 && /\s/.test(content[previous])) previous--;
    const delimiter = content[previous];
    const quotedEnd = delimiter && /["'\x60]/.test(delimiter) ? remainder.indexOf(delimiter) : -1;
    let candidates: string[];
    if (wholeValue && match.index === 0) {
      candidates = [remainder];
    } else if (quotedEnd >= 0) {
      // The opposite quote and parentheses can occur inside this quoted URL.
      candidates = [remainder.slice(0, quotedEnd)];
    } else {
      const payload = remainder.match(/^[^\s"'<>\x60]+/)?.[0] ?? "";
      const closing = payload.indexOf(")");
      candidates = closing > 0 ? [payload, payload.slice(0, closing)] : [payload];
    }
    for (const candidate of candidates) {
      if (!candidate) continue;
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
