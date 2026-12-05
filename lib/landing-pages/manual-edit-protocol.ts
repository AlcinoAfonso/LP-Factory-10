export const manualEditQuery = "editar";
export const manualEditTextLimit = 16_384;

export type ManualEditSelection = { type: "selection"; id: number; text: string; heading: boolean };
export type ManualEditFrameEvent =
  | ManualEditSelection
  | { type: "unavailable"; id: number }
  | { type: "ready" | "close" | "empty" };
export type ManualEditCommand =
  | { type: "text"; id: number; text: string }
  | { type: "select"; direction: "next" | "previous" };

export function readManualEditFrameEvent(value: unknown): ManualEditFrameEvent | null {
  if (!value || typeof value !== "object" || !("type" in value)) return null;
  switch (value.type) {
    case "ready":
    case "close":
    case "empty":
      return { type: value.type };
    case "unavailable":
      if ("id" in value && typeof value.id === "number" && Number.isSafeInteger(value.id) && value.id > 0) {
        return { type: value.type, id: value.id };
      }
      return null;
    case "selection":
      if ("id" in value && typeof value.id === "number" && Number.isSafeInteger(value.id) && value.id > 0 &&
        "text" in value && typeof value.text === "string" && value.text.length <= manualEditTextLimit &&
        "heading" in value && typeof value.heading === "boolean") {
        return { type: value.type, id: value.id, text: value.text, heading: value.heading };
      }
      return null;
    default:
      return null;
  }
}
