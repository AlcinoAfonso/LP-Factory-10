import "server-only";

import { createHash } from "node:crypto";
import { requireCommunicationBaseAccess } from "../communication-base/access";
import { readCommunicationBase } from "../communication-base/adapters/communicationBaseAdapter";
import { readCommunicationDefinitions } from "../communication-base/adapters/communicationCatalogAdapter";
import { isCommunicationResourcesEnabled } from "../communication-base/config";
import {
  COMMUNICATION_IMAGE_MAX_BYTES, COMMUNICATION_MATERIAL_BUCKET, imageExtension,
  ownsMaterialPath, parseCommunicationMaterials,
} from "../communication-base/materials";
import { createServiceClient } from "../supabase/service";

export async function readManualEditMaterials(account: string, sectionKey?: string | null, expectedAccountId?: string) {
  if (!isCommunicationResourcesEnabled()) return null;
  const access = await requireCommunicationBaseAccess(account);
  if (!access.ok && access.error === "read_failed") throw new Error("materials_catalog_unavailable");
  if (!access.ok || (expectedAccountId && access.value.accountId !== expectedAccountId)) return null;
  const { accountId } = access.value;
  const definitions = await readCommunicationDefinitions();
  if (!definitions.ok) throw new Error("materials_catalog_unavailable");
  const base = await readCommunicationBase(accountId, definitions.value);
  if (!base.ok || (base.value && base.value.accountId !== accountId)) throw new Error("materials_unavailable");

  return definitions.value.flatMap(definition => {
    if (definition.stage !== 3 || (sectionKey && definition.key !== sectionKey)) return [];
    const section = base.value?.sections[definition.key];
    if (section?.format !== "material_items" || section.origin !== "user_confirmed") return [];
    const materials = parseCommunicationMaterials(section.value);
    if (!materials) throw new Error("materials_invalid");
    return materials.flatMap(item => item.source.type === "private" && ownsMaterialPath(accountId, item.id, item.source.path)
      ? [{ id: item.id, name: item.name, section: definition.key, source: item.source }] : []);
  });
}

export async function downloadManualEditMaterial(image: NonNullable<Awaited<ReturnType<typeof readManualEditMaterials>>>[number]) {
  const { path, mime } = image.source;
  const { data, error } = await createServiceClient().storage.from(COMMUNICATION_MATERIAL_BUCKET).download(path);
  if (error || !data || data.size <= 0 || data.size > COMMUNICATION_IMAGE_MAX_BYTES) throw new Error("material_file_unavailable");
  const bytes = new Uint8Array(await data.arrayBuffer());
  const extension = imageExtension(bytes, mime);
  if (!extension) throw new Error("material_file_invalid");
  return { bytes, mime, extension, digest: createHash("sha256").update(bytes).digest("hex") };
}
