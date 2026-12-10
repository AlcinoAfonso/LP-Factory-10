import { createHash } from "node:crypto";
import { defaultTreeAdapter as tree, parse, serialize, type DefaultTreeAdapterTypes } from "parse5";
import cssValue from "postcss-value-parser";
import {
  manualEditFontSize, manualEditStyleNames, readManualEditDestination,
  type ManualEditMaterialReference, type ManualEditSavedChange,
} from "./manual-edit-protocol";
import type { VersionDelivery } from "./persistence";

type Element = DefaultTreeAdapterTypes.Element;
type File = VersionDelivery["files"][number];
type Material = { bytes: Uint8Array; mime: string; digest: string; extension: string };
const excluded = new Set(["script", "style", "noscript", "template", "svg", "math", "textarea", "input", "select",
  "option", "base", "iframe", "frame", "frameset", "object", "embed", "portal"]);

function incompatible(): never {
  throw new Error("landing_page_manual_not_reproducible");
}

function attribute(node: Element, name: string) {
  return node.attrs.find(item => item.name === name);
}

function setAttribute(node: Element, name: string, value: string) {
  const current = attribute(node, name);
  if (current) current.value = value;
  else node.attrs.push({ name, value });
}

function fontFamily(value: string) {
  // Family names, separators and whitespace are the only grammar written to style="".
  const tokens = cssValue(value).nodes.filter(token => token.type !== "space");
  let length = 0;
  let quoted = false;
  for (const token of tokens) {
    if (token.type === "div" && token.value === "," && length) {
      length = 0;
      quoted = false;
    } else if (!length && token.type === "string" && !token.unclosed && /^[\p{L}\p{M}\p{N} ._,'-]+$/u.test(token.value)) {
      length++;
      quoted = true;
    } else if (!quoted && token.type === "word" && /^[\p{L}\p{M}\p{N}_-]+$/u.test(token.value)) {
      length++;
    } else incompatible();
  }
  if (!length) incompatible();
  return value;
}

function styleValue(change: Extract<ManualEditSavedChange, { type: "style" }>) {
  const { value, property, cssFamily } = change;
  if (property === "family" && typeof value === "string" && cssFamily &&
      (cssFamily === value || cssFamily === JSON.stringify(value))) return fontFamily(cssFamily);
  if (property === "size" && typeof value === "number" && value >= manualEditFontSize.min && value <= manualEditFontSize.max) return `${value}px`;
  if (property === "weight" && typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 1000) return String(value);
  if (property === "background" && value === "transparent") return value;
  if ((property === "color" || property === "background") && typeof value === "string" && /^#[\da-f]{6}$/i.test(value)) return value;
  return incompatible();
}

export function manualEditVersionId(account: string, actor: string, landingPage: string, source: string, request: string) {
  const hex = createHash("sha256").update(JSON.stringify(["d23-manual", account, actor, landingPage, source, request])).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export function manualEditFingerprint(changes: readonly ManualEditSavedChange[]) {
  return createHash("sha256").update(JSON.stringify(changes)).digest("hex");
}

export async function materializeManualEdit(entryFile: string, originalFiles: readonly File[], changes: readonly ManualEditSavedChange[],
  resolveMaterial: (reference: ManualEditMaterialReference) => Promise<Material | null>): Promise<readonly File[]> {
  const files = new Map(originalFiles.map(file => [file.path, file]));
  const entry = files.get(entryFile);
  if (!entry) return incompatible();
  const document = parse(new TextDecoder("utf-8", { fatal: true }).decode(entry.data), { sourceCodeLocationInfo: true });
  const html = document.childNodes.find(tree.isElementNode);
  const body = html?.childNodes.find(node => tree.isElementNode(node) && node.tagName === "body");
  if (!body || !tree.isElementNode(body)) return incompatible();
  const elements = new Map<number, Element | null>();
  const submitControls: Element[] = [];

  function visit(parent: Element) {
    for (const node of parent.childNodes) {
      if (!tree.isElementNode(node) || node.namespaceURI !== "http://www.w3.org/1999/xhtml") continue;
      const type = attribute(node, "type")?.value.toLowerCase();
      if ((node.tagName === "button" && (!type || type === "submit")) ||
          (node.tagName === "input" && (type === "submit" || type === "image"))) submitControls.push(node);
      if (excluded.has(node.tagName) || attribute(node, "contenteditable") || attribute(node, "hidden") ||
          attribute(node, "aria-hidden")?.value === "true") continue;
      const offset = node.sourceCodeLocation?.startTag?.startOffset;
      if (offset !== undefined) elements.set(offset, elements.has(offset) ? null : node);
      visit(node);
    }
  }
  const bodyOffset = body.sourceCodeLocation?.startTag?.startOffset;
  if (bodyOffset !== undefined) elements.set(bodyOffset, body);
  visit(body);

  function usesForm(control: Element, form: Element) {
    if (attribute(control, "formaction")) return false;
    const explicit = attribute(control, "form");
    if (explicit) return explicit.value !== "" && explicit.value === attribute(form, "id")?.value;
    for (let parent = control.parentNode; parent && tree.isElementNode(parent); parent = parent.parentNode) {
      if (parent.tagName === "form") return parent === form;
    }
    return false;
  }

  const seen = new Set<string>();
  const materials = new Map<string, Material>();
  for (const change of changes) {
    const node = elements.get(change.source.offset);
    if (!node || node.tagName !== change.source.tag) return incompatible();
    const slot = change.type === "style" ? change.property : change.type === "text" ? change.index : "";
    const key = `${change.source.offset}:${change.type}:${slot}`;
    if (seen.has(key)) return incompatible();
    seen.add(key);
    switch (change.type) {
      case "text": {
        const text = node.childNodes.filter(tree.isTextNode)[change.index];
        if (!text || text.value !== change.original || !text.value.trim() || /[\u0000\r]/.test(change.value) ||
            text.value.trim() === change.value) return incompatible();
        text.value = text.value.match(/^\s*/u)![0] + change.value + text.value.match(/\s*$/u)![0];
        break;
      }
      case "style": {
        const previous = attribute(node, "style")?.value;
        const declaration = `${manualEditStyleNames[change.property]}:${styleValue(change)} !important`;
        setAttribute(node, "style", previous ? `${previous};${declaration}` : declaration);
        break;
      }
      case "destination": {
        const tags = { href: "a", formaction: "button", action: "form" } as const;
        const value = readManualEditDestination(change.value);
        const original = attribute(node, change.attribute)?.value;
        if (node.tagName !== tags[change.attribute] || !value || value === change.original ||
            original?.trim() !== change.original || !readManualEditDestination(change.original) ||
            (change.attribute === "formaction" && !submitControls.includes(node)) ||
            (change.attribute === "action" && submitControls.filter(control => usesForm(control, node)).length !== 1)) return incompatible();
        setAttribute(node, change.attribute, value);
        break;
      }
      case "image": {
        if (node.tagName !== "img") return incompatible();
        const materialKey = JSON.stringify(change.material);
        const image = materials.get(materialKey) ?? await resolveMaterial(change.material);
        if (!image || image.digest !== change.material.digest || !/^(png|jpg|webp)$/.test(image.extension)) return incompatible();
        materials.set(materialKey, image);
        const relative = `manual-edits/${image.digest}.${image.extension}`;
        const path = entryFile.slice(0, entryFile.lastIndexOf("/") + 1) + relative;
        const present = files.get(path);
        if (present && (present.contentType !== image.mime || createHash("sha256").update(present.data).digest("hex") !== image.digest)) return incompatible();
        if (!present) files.set(path, { path, contentType: image.mime, data: image.bytes });
        setAttribute(node, "src", relative);
        node.attrs = node.attrs.filter(item => item.name !== "srcset");
        const parent = node.parentNode;
        if (parent && tree.isElementNode(parent) && parent.tagName === "picture") {
          for (const child of parent.childNodes.filter(tree.isElementNode)) {
            if (child.tagName === "source") child.attrs = child.attrs.filter(item => item.name !== "srcset");
          }
        }
      }
    }
  }
  files.set(entryFile, { ...entry, data: new TextEncoder().encode(serialize(document)) });
  return [...files.values()];
}
