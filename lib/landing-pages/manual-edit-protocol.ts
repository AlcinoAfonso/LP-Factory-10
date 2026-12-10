import { z } from "zod";

export const manualEditQuery = "editar";
export const manualEditTextLimit = 16_384;
export const manualEditDestinationAttribute = "data-d23-edit-destination";
export const manualEditSourceAttribute = "data-d23-edit-source";
export const manualEditDestinationLimit = 2048;
export const manualEditFontLimit = 160;
export const manualEditFontSize = { min: 1, max: 512 } as const;
export const manualEditGenericFonts = ["sans-serif", "serif", "monospace", "system-ui"] as const;
export const manualEditDestinationPattern = /^(?:(?:https?:\/\/|mailto:|tel:)[^\u0000-\u0020\u007f\\]+|(?:#|\/(?!\/)|\.{1,2}\/)[^\u0000-\u0020\u007f\\]*)$/i;
export const manualEditRasterTypes = ["image/png", "image/jpeg", "image/webp"] as const;

export function readManualEditDestination(raw: string) {
  const value = raw.trim();
  if (value.length > manualEditDestinationLimit || !manualEditDestinationPattern.test(value)) return null;
  if (value.startsWith("#") || value.startsWith("/") || value.startsWith("./") || value.startsWith("../")) return value;
  try {
    const url = new URL(value);
    return !url.username && !url.password ? value : null;
  } catch {
    return null;
  }
}

export const manualEditElementKinds = ["text", "button", "link", "image", "section"] as const;
const kind = z.enum(manualEditElementKinds);
const id = z.number().int().positive();
const color = z.string().regex(/^#[\da-f]{6}$/i);
const source = z.object({ offset: z.number().int().nonnegative().max(8_000_000), tag: z.string().regex(/^[a-z][\da-z-]{0,63}$/) });
const style = z.enum(["family", "size", "weight", "color", "background"]);
export const manualEditStyleNames = { family: "font-family", size: "font-size", weight: "font-weight", color: "color", background: "background-color" } as const;
export const manualEditSaveLimit = { changes: 256, bytes: 1_048_576 } as const;

const savedText = z.object({ type: z.literal("text"), source, index: z.number().int().nonnegative(),
  original: z.string().max(manualEditTextLimit * 2), value: z.string().max(manualEditTextLimit) });
const savedStyle = z.object({ type: z.literal("style"), source, property: style,
  value: z.union([z.string().max(256), z.number()]), cssFamily: z.string().max(256).optional() });
const savedDestination = z.object({ type: z.literal("destination"), source, attribute: z.enum(["href", "action", "formaction"]),
  original: z.string().max(manualEditDestinationLimit), value: z.string().max(manualEditDestinationLimit) });
const savedImage = z.object({ type: z.literal("image"), source });
const material = z.object({ id: z.string().min(1).max(128), section: z.string().min(1).max(128),
  digest: z.string().regex(/^[\da-f]{64}$/) });
const frameChange = z.discriminatedUnion("type", [savedText, savedStyle, savedDestination, savedImage]);
const savedChange = z.discriminatedUnion("type", [savedText, savedStyle, savedDestination, savedImage.extend({ material })]);
export const manualEditSaveSchema = z.object({ requestId: z.uuid(), changes: z.array(savedChange).min(1).max(manualEditSaveLimit.changes) });
export const manualEditSaveResult = z.object({ id: z.uuid(), versionNumber: z.number().int().positive() });
export type ManualEditSavedChange = z.infer<typeof savedChange>;
export type ManualEditMaterialReference = z.infer<typeof material>;
const choice = z.object({ id, kind, label: z.string().max(120).optional() });
const selection = z.object({
  type: z.literal("selection"), id, kind,
  text: z.string().max(manualEditTextLimit).optional(),
  textId: id.optional(),
  heading: z.boolean().optional(),
  destination: z.string().max(manualEditDestinationLimit).optional(),
  appearance: z.object({
    id,
    family: z.string().max(manualEditFontLimit),
    size: z.number().positive().max(10_000),
    weight: z.number().int().min(1).max(1000),
    color,
    background: color.nullable(),
    layeredBackground: z.boolean(),
  }).optional(),
  families: z.array(z.string().min(1).max(manualEditFontLimit)).max(40).optional(),
  choices: z.array(choice).max(12).optional(),
  review: z.object({ sectionId: z.number().int().nonnegative(), sectionLabel: z.string().max(120),
    elementLabel: z.string().max(120).optional() }).optional(),
});
const frameEvent = z.discriminatedUnion("type", [
  selection,
  z.object({ type: z.literal("unavailable"), id }),
  z.object({ type: z.literal("ready") }),
  z.object({ type: z.literal("close") }),
  z.object({ type: z.literal("empty") }),
  z.object({ type: z.literal("save-snapshot"), changes: z.array(z.object({ id, change: frameChange })).max(manualEditSaveLimit.changes).nullable(),
    request: id }),
]);

export type ManualEditSelection = z.infer<typeof selection>;
export type ManualEditFrameEvent = z.infer<typeof frameEvent>;
export type ManualEditImageType = (typeof manualEditRasterTypes)[number];
export type ManualEditKind = (typeof manualEditElementKinds)[number];
export type ManualEditStyle = z.infer<typeof style>;
export type ManualEditCommand =
  | { type: "text"; id: number; text: string }
  | { type: "select"; direction: "next" | "previous" }
  | { type: "target"; id: number }
  | { type: "locate-change"; id: number }
  | { type: "style"; id: number; property: ManualEditStyle; value: string | number | null }
  | { type: "destination"; id: number; value: string }
  | { type: "image-reset"; id: number }
  | { type: "save-snapshot"; request: number }
  | { type: "image"; id: number; bytes: ArrayBuffer; mime: ManualEditImageType };

export function readManualEditFrameEvent(value: unknown): ManualEditFrameEvent | null {
  const result = frameEvent.safeParse(value);
  return result.success ? result.data : null;
}
