import "server-only";

import { manualEditFingerprint, materializeManualEdit, manualEditVersionId } from "./manual-edit-delivery";
import { downloadManualEditMaterial, readManualEditMaterials } from "./manual-edit-materials";
import { readLandingPageVersion, readLandingPageVersionFiles, requireAccess, withLandingPageSaveLease } from "./persistence";
import { receiveLandingPageDelivery } from "./receive-delivery";
import type { ManualEditSavedChange } from "./manual-edit-protocol";

export async function saveManualEdit(account: string, landingPageId: string, sourceId: string, requestId: string,
  changes: readonly ManualEditSavedChange[]) {
  const write = await requireAccess(account, true);
  const source = await readLandingPageVersion(write, landingPageId, sourceId);
  if (!source) throw new Error("landing_page_not_found");
  const versionId = manualEditVersionId(write.accountId, write.actorId, landingPageId.toLowerCase(), source.id, requestId.toLowerCase());
  const fingerprint = manualEditFingerprint(changes);
  async function readConfirmed() {
    const existing = await readLandingPageVersion(write, landingPageId, versionId);
    if (!existing) return null;
    if (existing.created_by !== write.actorId || existing.version_origin !== "manual_edit" ||
        existing.context_snapshot.manualEditRequestFingerprint !== fingerprint) throw new Error("landing_page_version_conflict");
    return { id: existing.id, versionNumber: existing.version_number };
  }
  const confirmed = await readConfirmed();
  if (confirmed) return confirmed;

  return withLandingPageSaveLease(write, landingPageId, async () => {
    const originals = await readLandingPageVersionFiles(write, landingPageId, source);
    if (!originals) throw new Error("landing_page_file_read_failed");
    const materials = changes.some(change => change.type === "image")
      ? await readManualEditMaterials(account, null, write.accountId) : null;
    const files = await materializeManualEdit(source.entry_file, originals, changes, async reference => {
      const item = materials?.find(item => item.id === reference.id && item.section === reference.section);
      return item ? downloadManualEditMaterial(item) : null;
    });

    return receiveLandingPageDelivery(write, landingPageId, {
      versionId,
      suggestedName: source.suggested_name,
      nicheDescription: source.niche_description,
      tasks: source.tasks,
      contextSnapshot: { ...source.context_snapshot, manualEditRequestFingerprint: fingerprint },
      origin: "manual_edit",
      entryFile: source.entry_file,
      files,
    });
  }, readConfirmed);
}
