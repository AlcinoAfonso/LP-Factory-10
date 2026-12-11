import { manualLandingPageEditEnabled } from "../../../../../../../../lib/landing-pages/manual-edit-environment";
import { manualEditQuery } from "../../../../../../../../lib/landing-pages/manual-edit-protocol";
import { readLandingPageFile } from "../../../../../../../../lib/landing-pages/persistence";
import { erasedImageBytes, erasedImageContentType } from "../../../../../../../../lib/landing-pages/image-erasure";
import { preparePreviewText } from "../../../../../../../../lib/landing-pages/preview-document";
import type { PreviewRequest } from "../../../../../../../../lib/landing-pages/preview-protocol";

const headers = {
  "Cache-Control": "private, no-store",
  "Content-Security-Policy": "default-src 'none'; sandbox; frame-ancestors 'none'",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex, nofollow, noarchive",
};

function parseRequest(params: URLSearchParams): PreviewRequest | null {
  const kind = params.get("kind");
  const path = params.get("path");
  if (kind === "entry") return { kind };
  if (path && (kind === "asset" || kind === "style" || kind === "script" || kind === "module")) return { kind, path };
  return null;
}

export async function GET(request: Request, { params }: {
  params: Promise<{ account: string; landingPageId: string; versionId: string }>;
}) {
  const query = new URL(request.url).searchParams;
  const fileRequest = parseRequest(query);
  const editing = query.get(manualEditQuery) === "1";
  if (!fileRequest || request.headers.get("sec-fetch-site") !== "same-origin" ||
      request.headers.get("sec-fetch-dest") !== "empty") {
    return new Response(null, { status: 404, headers });
  }
  if (editing && (fileRequest.kind !== "entry" || !manualLandingPageEditEnabled())) {
    return new Response(null, { status: 404, headers });
  }
  try {
    const { account, landingPageId, versionId } = await params;
    const file = await readLandingPageFile(account, landingPageId, versionId, fileRequest, editing);
    if (!file) return new Response(null, { status: 404, headers });
    if ("erased" in file) {
      return new Response(new Uint8Array(erasedImageBytes), { status: 410, headers: {
        ...headers,
        "Content-Type": "application/octet-stream",
        "X-Landing-Page-Content-Type": erasedImageContentType,
        "X-Landing-Page-Asset-Erased": "1",
      } });
    }
    if (fileRequest.kind === "asset" || fileRequest.kind === "script") {
      const mime = file.contentType?.split(";", 1)[0]?.trim();
      return new Response(file.stream, { headers: {
        ...headers,
        "Content-Type": "application/octet-stream",
        "Content-Disposition": "attachment",
        "X-Landing-Page-Content-Type": mime && /^[\w!#$&^.+-]+\/[\w!#$&^.+-]+$/.test(mime) ? mime : "application/octet-stream",
      } });
    }
    const text = new TextDecoder("utf-8", { fatal: true }).decode(await new Response(file.stream).arrayBuffer());
    const template = await preparePreviewText(text, file.path, fileRequest.kind, editing);
    return new Response(new Blob([JSON.stringify(template)]).stream(), { headers: {
      ...headers, "Content-Type": "application/json; charset=utf-8",
    } });
  } catch (error) {
    if (error instanceof Error && error.message === "landing_page_access_denied") {
      return new Response(null, { status: 404, headers });
    }
    console.warn(JSON.stringify({ scope: "landing_pages", event: "private_preview_file_unavailable" }));
    return new Response(null, { status: 503, headers });
  }
}
