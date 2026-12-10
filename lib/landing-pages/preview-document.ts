import { randomUUID } from "node:crypto";
import { init, parse as parseImports } from "es-module-lexer";
import { defaultTreeAdapter, parse, serialize, type DefaultTreeAdapterTypes } from "parse5";
import postcss from "postcss";
import cssValue from "postcss-value-parser";
import { isFontMediaType, validatePackagedFont } from "./font-files";
import { googleFontReference, type GoogleFontReference } from "./google-font-reference";
import { manualEditDestinationAttribute, manualEditSourceAttribute, readManualEditDestination } from "./manual-edit-protocol";
import type { PreviewRequest, PreviewResourceKind, PreviewTemplate } from "./preview-protocol";

const virtualOrigin = "https://landing-page.invalid";
const utf8 = new TextDecoder("utf-8", { fatal: true });
const excludedTags = new Set(["base", "iframe", "frame", "frameset", "object", "embed", "portal"]);
const resources = new Map([
  ["img", ["src"]], ["input", ["src"]], ["source", ["src"]], ["video", ["src", "poster"]],
  ["audio", ["src"]], ["track", ["src"]], ["image", ["href"]], ["use", ["href"]],
]);

function encodedPath(path: string) {
  return path.split("/").map(encodeURIComponent).join("/");
}

function fileReference(reference: string, from: string) {
  const url = new URL(reference, `${virtualOrigin}/${encodedPath(from)}`);
  if (url.origin !== virtualOrigin) throw new Error("landing_page_external_resource");
  return { path: decodeURIComponent(url.pathname.slice(1)), hash: url.hash };
}

// A srcset URL token may contain literal commas, including in a data URL.
function rewriteSourceSet(source: string, rewrite: (reference: string) => string) {
  const components: string[] = [];
  let rest = source.trim();
  while (rest) {
    rest = rest.replace(/^[,\t\n\f\r ]+/, "");
    if (!rest) break;
    const url = rest.match(/^[^\t\n\f\r ]+/)?.[0];
    if (!url) break;
    rest = rest.slice(url.length);
    if (url.endsWith(",")) {
      components.push(rewrite(url.replace(/,+$/, "")));
      continue;
    }
    const separator = rest.indexOf(",");
    const descriptor = (separator === -1 ? rest : rest.slice(0, separator)).trim();
    components.push([rewrite(url), descriptor].filter(Boolean).join(" "));
    rest = separator === -1 ? "" : rest.slice(separator + 1);
  }
  return components.join(", ");
}

function textContent(element: DefaultTreeAdapterTypes.Element) {
  return element.childNodes.map((node) => defaultTreeAdapter.isTextNode(node) ? node.value : "").join("");
}

function setText(element: DefaultTreeAdapterTypes.Element, text: string) {
  element.childNodes = [];
  defaultTreeAdapter.insertText(element, text);
}

type PreviewTextKind = "entry" | "style" | "module";

// The same parsers inspect links on receipt and emit a template only for a preview read.
async function processPreviewText(
  source: string, path: string, kind: PreviewTextKind,
  inspection?: { validateFont?: (path: string) => void; collectGoogleFont?: (font: GoogleFontReference) => void },
  editing = false,
): Promise<PreviewTemplate> {
  const render = !inspection;
  const nonce = render ? randomUUID().replaceAll("-", "") : "";
  const references: PreviewTemplate["references"] = [];
  const imports = new Map<string, string>();

  function resourceUrl(reference: string, resourceKind: PreviewResourceKind = "asset", fontSource = false) {
    const ref = reference.trim();
    if (resourceKind !== "module" && (!ref || ref.startsWith("#") || /^data:/i.test(ref))) return ref;
    const googleFont = resourceKind === "style" ? googleFontReference(ref) : undefined;
    if (googleFont) inspection?.collectGoogleFont?.(googleFont);
    const target = googleFont ? { path: googleFont.path, hash: "" } : fileReference(ref, path);
    if (fontSource) inspection?.validateFont?.(target.path);
    const marker = render ? `__D23_${nonce}_${references.length}__` : "";
    references.push({ marker, path: target.path, kind: resourceKind });
    return render ? marker + target.hash : ref;
  }

  function rewriteCssValue(value: string, resourceKind: "asset" | "style" | "font" = "asset") {
    const parsed = cssValue(value);
    if (resourceKind === "style") {
      const first = parsed.nodes.find((node) => node.type !== "space" && node.type !== "comment");
      if (first?.type === "string") first.value = resourceUrl(first.value, resourceKind);
    }
    parsed.walk((node) => {
      if (node.type !== "function") return;
      const name = node.value.toLowerCase();
      if (name === "url") {
        const argument = node.nodes.find((child) => child.type === "string" || child.type === "word");
        if (argument) {
          const url = resourceUrl(argument.value, resourceKind === "font" ? "asset" : resourceKind, resourceKind === "font");
          node.nodes = [{ type: "string", value: url, quote: '"',
            sourceIndex: argument.sourceIndex, sourceEndIndex: argument.sourceEndIndex }];
        }
        return false;
      }
      if (name === "image-set" || name === "-webkit-image-set") {
        for (const option of node.nodes) {
          if (option.type === "string") option.value = resourceUrl(option.value);
        }
      }
    });
    return render ? parsed.toString() : value;
  }

  function rewriteCss(css: string, inline = false) {
    const root = postcss.parse(inline ? `a{${css}}` : css, { from: undefined, map: false });
    root.walkDecls((declaration) => {
      const parent = declaration.parent;
      const isFontSource = declaration.prop.toLowerCase() === "src" &&
        parent?.type === "atrule" && parent.name.toLowerCase() === "font-face";
      declaration.value = rewriteCssValue(declaration.value, isFontSource ? "font" : "asset");
    });
    root.walkAtRules("import", (rule) => { rule.params = rewriteCssValue(rule.params, "style"); });
    if (!render) return css;
    const result = root.toString();
    return inline ? result.slice(2, -1) : result;
  }

  async function rewriteModule(code: string) {
    await init();
    const [specifiers] = parseImports(code);
    let result = code;
    for (const imported of specifiers.toReversed()) {
      const reference = imported.specifier;
      if (!reference || (imported.type === "dynamic" && imported.glob)) continue;
      if (!/^\.{1,2}\//.test(reference) && !reference.startsWith("/")) {
        throw new Error("landing_page_external_module");
      }
      const target = fileReference(reference, path).path;
      const specifier = `@d23/${encodedPath(target)}`;
      imports.set(specifier, target);
      if (render) {
        result = result.slice(0, imported.start)
          + (imported.type === "dynamic" ? JSON.stringify(specifier) : specifier) + result.slice(imported.end);
      }
    }
    return result;
  }

  async function walk(parent: DefaultTreeAdapterTypes.ParentNode) {
    for (const node of [...parent.childNodes]) {
      if (!defaultTreeAdapter.isElementNode(node)) continue;
      const { tagName } = node;
      const get = (name: string) => node.attrs.find((attribute) => attribute.name === name);
      const rel = get("rel")?.value.toLowerCase().split(/\s+/) ?? [];
      const scriptType = get("type")?.value.trim().toLowerCase();
      if (excludedTags.has(tagName) || (tagName === "meta" && (get("http-equiv") || get("name")?.value.toLowerCase() === "referrer")) ||
          (tagName === "link" && !rel.includes("stylesheet") && !rel.includes("icon")) ||
          (tagName === "script" && scriptType === "importmap")) {
        defaultTreeAdapter.detachNode(node);
        continue;
      }
      const destination = editing
        ? tagName === "a" ? get("href") : tagName === "button" ? get("formaction") : tagName === "form" ? get("action") : undefined
        : undefined;
      node.attrs = node.attrs.filter((attribute) => !["target", "formtarget", "ping", "integrity"].includes(attribute.name) &&
        !(editing && [manualEditDestinationAttribute, manualEditSourceAttribute].includes(attribute.name)) &&
        !((tagName === "a" || tagName === "area") && attribute.name === "href" && !attribute.value.startsWith("#")));
      if (destination) node.attrs.push({
        name: manualEditDestinationAttribute, value: readManualEditDestination(destination.value) ?? "",
      });
      const offset = node.sourceCodeLocation?.startTag?.startOffset;
      if (editing && offset !== undefined) node.attrs.push({ name: manualEditSourceAttribute, value: String(offset) });
      if (tagName === "a" || tagName === "area") {
        const href = get("href");
        if (href) href.value = `about:srcdoc${href.value}`;
      }

      for (const name of resources.get(tagName) ?? []) {
        const attribute = get(name);
        if (attribute) attribute.value = resourceUrl(attribute.value);
      }
      const style = get("style");
      if (style) style.value = rewriteCss(style.value, true);
      if (tagName === "img" || tagName === "source") {
        const srcset = get("srcset");
        if (srcset) srcset.value = rewriteSourceSet(srcset.value, (ref) => resourceUrl(ref));
      }
      if (tagName === "link") {
        const href = get("href");
        if (href) href.value = resourceUrl(href.value, rel.includes("stylesheet") ? "style" : "asset");
      }
      if (tagName === "style") setText(node, rewriteCss(textContent(node)));
      if (tagName === "script") {
        const src = get("src");
        if (src) src.value = resourceUrl(src.value, scriptType === "module" ? "module" : "script");
        else if (scriptType === "module") setText(node, await rewriteModule(textContent(node)));
      }
      if (tagName === "template" && "content" in node) {
        await walk(defaultTreeAdapter.getTemplateContent(node as DefaultTreeAdapterTypes.Template));
      }
      await walk(node);
    }
  }

  let text: string;
  let importMapMarker: string | undefined;
  if (kind === "entry") {
    if (!source.trim()) throw new Error("landing_page_invalid_entry_file");
    const document = parse(source, { sourceCodeLocationInfo: editing });
    await walk(document);
    if (!render) return { text: "", references, imports: [...imports].map(([specifier, path]) => ({ specifier, path })) };
    const html = document.childNodes.find(defaultTreeAdapter.isElementNode)!;
    const head = html.childNodes.find((node): node is DefaultTreeAdapterTypes.Element =>
      defaultTreeAdapter.isElementNode(node) && node.tagName === "head")!;
    const importMap = defaultTreeAdapter.createElement("script", head.namespaceURI, [{ name: "type", value: "importmap" }]);
    importMapMarker = `__D23_MAP_${nonce}__`;
    setText(importMap, importMapMarker);
    if (head.childNodes[0]) defaultTreeAdapter.insertBefore(head, importMap, head.childNodes[0]);
    else defaultTreeAdapter.appendChild(head, importMap);
    text = serialize(document);
  } else {
    text = kind === "style" ? rewriteCss(source) : await rewriteModule(source);
  }
  return { text, references, imports: [...imports].map(([specifier, path]) => ({ specifier, path })), importMapMarker };
}

export function preparePreviewText(source: string, path: string, kind: PreviewTextKind, editing = false) {
  return processPreviewText(source, path, kind, undefined, editing && kind === "entry");
}

export async function findGoogleFontReferences(
  entryFile: string, files: readonly { path: string; data: Uint8Array }[],
) {
  const manifest = new Map(files.map(({ path, data }) => [path, data]));
  const visited = new Set<string>();
  const found = new Map<string, GoogleFontReference>();

  async function read(path: string, kind: "entry" | "style") {
    if (visited.has(path) || found.has(path)) return;
    visited.add(path);
    const bytes = manifest.get(path);
    if (!bytes) return;
    const template = await processPreviewText(utf8.decode(bytes), path, kind, {
      collectGoogleFont(reference) { found.set(reference.path, reference); },
    });
    for (const reference of template.references) {
      if (reference.kind === "style") await read(reference.path, "style");
    }
  }

  await read(entryFile, "entry");
  return [...found.values()];
}

export async function validatePreviewReferences(
  entryFile: string, files: readonly { path: string; contentType: string; data: Uint8Array }[],
) {
  const manifest = new Map(files.map((file) => [file.path, file]));
  if (manifest.size !== files.length) throw new Error("landing_page_invalid_manifest");
  const visited = new Set<string>();
  const styles = new Set<string>();
  const fonts = new Set<string>();

  function validateFont(path: string) {
    if (fonts.has(path)) return;
    const file = manifest.get(path);
    if (!file) throw new Error("landing_page_preview_file_missing");
    validatePackagedFont(file, manifest.get(path + ".license.txt"));
    fonts.add(path);
  }

  for (const file of files) {
    if (isFontMediaType(file.contentType)) validateFont(file.path);
  }

  async function visit(request: PreviewRequest) {
    const path = request.kind === "entry" ? entryFile : request.path;
    const file = manifest.get(path);
    if (!file) throw new Error("landing_page_preview_file_missing");
    if (request.kind === "asset" || request.kind === "script") return;
    const key = request.kind + ":" + path;
    if (request.kind === "style" && styles.has(path)) throw new Error("landing_page_cyclic_stylesheet");
    if (visited.has(key)) return;
    visited.add(key);
    if (request.kind === "style") styles.add(path);
    const template = await processPreviewText(utf8.decode(file.data), path, request.kind, { validateFont });
    for (const resource of template.references) await visit(resource);
    for (const imported of template.imports) await visit({ kind: "module", path: imported.path });
    if (request.kind === "style") styles.delete(path);
  }

  await visit({ kind: "entry" });
}
