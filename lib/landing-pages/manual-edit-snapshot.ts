import { readManualEditDestination, type ManualEditFrameEvent, type ManualEditMaterialReference,
  type ManualEditSavedChange, type ManualEditStyle } from "./manual-edit-protocol";

export type DraftField = ManualEditStyle | "text" | "destination" | "image";
export type ManualEditDraft = Map<number, Partial<Record<DraftField, string>>>;

export function confirmedManualEdits(snapshot: Extract<ManualEditFrameEvent, { type: "save-snapshot" }>["changes"],
  draft: ManualEditDraft, materials: ReadonlyMap<number, ManualEditMaterialReference>): ManualEditSavedChange[] | null {
  if (!snapshot?.length || snapshot.length !== [...draft.values()].reduce((sum, fields) => sum + Object.keys(fields).length, 0)) return null;
  const seen = new Set<string>();
  const changes: ManualEditSavedChange[] = [];
  for (const { id, change } of snapshot) {
    const field = change.type === "style" ? change.property : change.type;
    const key = `${id}:${field}`;
    const expected = draft.get(id)?.[field];
    if (seen.has(key) || expected === undefined) return null;
    seen.add(key);
    if (change.type === "image") {
      const material = materials.get(id);
      if (!material) return null;
      changes.push({ ...change, material });
    } else {
      const value = change.type === "destination" ? readManualEditDestination(expected)
        : typeof change.value === "number" ? Number(expected) : expected;
      if (value !== change.value) return null;
      changes.push(change);
    }
  }
  // Channel timing and reapplying a style can change insertion order without changing the draft.
  return changes.sort((a, b) => a.source.offset - b.source.offset || a.type.localeCompare(b.type) ||
    (a.type === "style" && b.type === "style" ? a.property.localeCompare(b.property) : 0) ||
    (a.type === "text" && b.type === "text" ? a.index - b.index : 0));
}
