import { isCommunicationResourcesEnabled } from "../../../../../../../../lib/communication-base/config";
import { isMaterialId } from "../../../../../../../../lib/communication-base/materials";
import { manualLandingPageEditEnabled } from "../../../../../../../../lib/landing-pages/manual-edit-environment";
import { downloadManualEditMaterial, readManualEditMaterials } from "../../../../../../../../lib/landing-pages/manual-edit-materials";
import { readLandingPageVersion } from "../../../../../../../../lib/landing-pages/persistence";

const headers = {
  "Cache-Control": "private, no-store",
  "Content-Security-Policy": "default-src 'none'; sandbox; frame-ancestors 'none'",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex, nofollow, noarchive",
};

function unavailable(status = 404) {
  return new Response(null, { status, headers });
}

export async function GET(request: Request, { params }: {
  params: Promise<{ account: string; landingPageId: string; versionId: string }>;
}) {
  if (!manualLandingPageEditEnabled() || !isCommunicationResourcesEnabled() ||
    request.headers.get("sec-fetch-site") !== "same-origin" || request.headers.get("sec-fetch-dest") !== "empty") {
    return unavailable();
  }
  const query = new URL(request.url).searchParams;
  const sectionKey = query.get("section");
  const itemId = query.get("item");
  if ((sectionKey !== null || itemId !== null) && (!sectionKey || !isMaterialId(itemId))) return unavailable();

  try {
    const { account, landingPageId, versionId } = await params;
    const version = await readLandingPageVersion(account, landingPageId, versionId, true);
    if (!version) return unavailable();
    const images = await readManualEditMaterials(account, sectionKey);
    if (!images) return unavailable();
    if (!itemId) {
      return Response.json(images.map(({ id, name, section }) => ({ id, name, section })), { headers });
    }
    const image = images.find(({ id }) => id === itemId);
    if (!image) return unavailable();
    const { bytes, mime, digest } = await downloadManualEditMaterial(image);
    return new Response(new Blob([new Uint8Array(bytes)]), { headers: {
      ...headers, "Content-Type": mime, "Content-Disposition": "attachment", "X-Landing-Page-Material-Digest": digest,
    } });
  } catch (error) {
    if (error instanceof Error && ["landing_page_access_denied", "landing_page_invalid_id"].includes(error.message)) {
      return unavailable();
    }
    console.warn(JSON.stringify({ scope: "landing_pages", event: "manual_edit_material_unavailable" }));
    return unavailable(503);
  }
}
