import { requireCommunicationBaseAccess } from "../../../../../../../../lib/communication-base/access";
import { readCommunicationBase } from "../../../../../../../../lib/communication-base/adapters/communicationBaseAdapter";
import { readCommunicationDefinitions } from "../../../../../../../../lib/communication-base/adapters/communicationCatalogAdapter";
import { isCommunicationResourcesEnabled } from "../../../../../../../../lib/communication-base/config";
import {
  COMMUNICATION_IMAGE_MAX_BYTES, COMMUNICATION_MATERIAL_BUCKET, imageExtension,
  isMaterialId, ownsMaterialPath, parseCommunicationMaterials,
} from "../../../../../../../../lib/communication-base/materials";
import { manualLandingPageEditEnabled } from "../../../../../../../../lib/landing-pages/manual-edit-environment";
import { readLandingPageVersion } from "../../../../../../../../lib/landing-pages/persistence";
import { createServiceClient } from "../../../../../../../../lib/supabase/service";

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
    const access = await requireCommunicationBaseAccess(account);
    if (!access.ok) return unavailable(access.error === "read_failed" ? 503 : 404);
    const { accountId } = access.value;
    const definitions = await readCommunicationDefinitions();
    if (!definitions.ok) throw new Error("materials_catalog_unavailable");
    const base = await readCommunicationBase(accountId, definitions.value);
    if (!base.ok || (base.value && base.value.accountId !== accountId)) throw new Error("materials_unavailable");

    const images = [];
    for (const definition of definitions.value) {
      if (definition.stage !== 3 || (sectionKey && definition.key !== sectionKey)) continue;
      const section = base.value?.sections[definition.key];
      if (section?.format !== "material_items" || section.origin !== "user_confirmed") continue;
      const materials = parseCommunicationMaterials(section.value);
      if (!materials) throw new Error("materials_invalid");
      for (const item of materials) {
        if (item.source.type !== "private" || !ownsMaterialPath(accountId, item.id, item.source.path)) continue;
        images.push({ id: item.id, name: item.name, section: definition.key, source: item.source });
      }
    }
    if (!itemId) {
      return Response.json(images.map(({ id, name, section }) => ({ id, name, section })), { headers });
    }
    const image = images.find(({ id }) => id === itemId);
    if (!image) return unavailable();
    const { path, mime } = image.source;
    const { data, error } = await createServiceClient().storage.from(COMMUNICATION_MATERIAL_BUCKET).download(path);
    if (error || !data || data.size <= 0 || data.size > COMMUNICATION_IMAGE_MAX_BYTES) throw new Error("material_file_unavailable");
    const bytes = await data.arrayBuffer();
    if (!imageExtension(new Uint8Array(bytes), mime)) throw new Error("material_file_invalid");
    return new Response(bytes, { headers: {
      ...headers, "Content-Type": mime, "Content-Disposition": "attachment",
    } });
  } catch (error) {
    if (error instanceof Error && ["landing_page_access_denied", "landing_page_invalid_id"].includes(error.message)) {
      return unavailable();
    }
    console.warn(JSON.stringify({ scope: "landing_pages", event: "manual_edit_material_unavailable" }));
    return unavailable(503);
  }
}
