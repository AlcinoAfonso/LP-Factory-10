import { Buffer } from "node:buffer";
import { init, parse as parseImports } from "es-module-lexer";
import { defaultTreeAdapter, parse, serialize, type DefaultTreeAdapterTypes } from "parse5";
import postcss from "postcss";
import cssValue from "postcss-value-parser";

export const previewLimits = {
  files: 128,
  sourceBytes: 3 * 1024 * 1024,
  documentBytes: 4_000_000,
};

export type PreviewFile = { path: string; contentType: string; data: Uint8Array };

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

function assertDocumentSize(value: string) {
  if (Buffer.byteLength(value) > previewLimits.documentBytes) throw new Error("landing_page_preview_too_large");
  return value;
}

function dataUrl(contentType: string, data: Uint8Array | string) {
  const mime = /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i.test(contentType)
    ? contentType : "application/octet-stream";
  const bytes = typeof data === "string" ? Buffer.from(data, "utf-8") : Buffer.from(data);
  return `data:${mime};base64,${bytes.toString("base64")}`;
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

export async function compileLandingPagePreview(entryFile: string, files: readonly PreviewFile[]) {
  if (files.length > previewLimits.files ||
      files.reduce((total, file) => total + file.data.byteLength, 0) > previewLimits.sourceBytes) {
    throw new Error("landing_page_preview_too_large");
  }
  const manifest = new Map(files.map((file) => [file.path, file]));
  if (manifest.size !== files.length) throw new Error("landing_page_invalid_manifest");
  const read = (path: string) => {
    const file = manifest.get(path);
    if (!file) throw new Error("landing_page_preview_file_missing");
    return file;
  };

  const cssCache = new Map<string, string>();
  const binaryCache = new Map<string, string>();
  const currentStylesheets = new Set<string>();
  const inlineModuleUrls = new Map<string, string>();
  const pendingModules = new Set<string>();
  const moduleKey = (path: string) => `@d23/${encodedPath(path)}`;
  let moduleParsingReady = false;
  let expandedBytes = 0;

  function reserveExpansion(value: string) {
    // Bound intermediate expansions before serialization, including repeated references.
    expandedBytes += Buffer.byteLength(value);
    if (expandedBytes > previewLimits.documentBytes * 3) throw new Error("landing_page_preview_too_large");
    return value;
  }

  function resourceUrl(reference: string, from: string, stylesheet = false) {
    const ref = reference.trim();
    if (!ref || ref.startsWith("#") || /^data:/i.test(ref)) return ref;
    const { path, hash } = fileReference(ref, from);
    const file = read(path);
    if (stylesheet) {
      if (currentStylesheets.has(path)) throw new Error("landing_page_cyclic_stylesheet");
      if (!cssCache.has(path)) {
        currentStylesheets.add(path);
        cssCache.set(path, dataUrl("text/css", rewriteCss(utf8.decode(file.data), path)));
        currentStylesheets.delete(path);
      }
      return reserveExpansion(cssCache.get(path)! + hash);
    }
    if (!binaryCache.has(path)) {
      binaryCache.set(path, dataUrl(file.contentType.split(";", 1)[0], file.data));
    }
    return reserveExpansion(binaryCache.get(path)! + hash);
  }

  function rewriteCssValue(value: string, from: string, stylesheet = false) {
    const parsed = cssValue(value);
    if (stylesheet) {
      const first = parsed.nodes.find((node) => node.type !== "space" && node.type !== "comment");
      if (first?.type === "string") first.value = resourceUrl(first.value, from, true);
    }
    parsed.walk((node) => {
      if (node.type !== "function") return;
      const name = node.value.toLowerCase();
      if (name === "url") {
        const argument = node.nodes.find((child) => child.type === "string" || child.type === "word");
        if (argument) {
          node.nodes = [{ type: "string", value: resourceUrl(argument.value, from, stylesheet), quote: '"',
            sourceIndex: argument.sourceIndex, sourceEndIndex: argument.sourceEndIndex }];
        }
        return false;
      }
      if (name === "image-set" || name === "-webkit-image-set") {
        for (const option of node.nodes) {
          if (option.type === "string") option.value = resourceUrl(option.value, from);
        }
      }
    });
    return assertDocumentSize(parsed.toString());
  }

  function rewriteCss(source: string, from: string, inline = false) {
    const root = postcss.parse(inline ? `a{${source}}` : source, { from: undefined, map: false });
    root.walkDecls((declaration) => { declaration.value = rewriteCssValue(declaration.value, from); });
    root.walkAtRules("import", (rule) => { rule.params = rewriteCssValue(rule.params, from, true); });
    const result = assertDocumentSize(root.toString());
    return inline ? result.slice(2, -1) : result;
  }

  async function rewriteModule(source: string, from: string) {
    if (!moduleParsingReady) {
      await init();
      moduleParsingReady = true;
    }
    const [imports] = parseImports(source);
    let result = source;
    for (const imported of imports.toReversed()) {
      const reference = imported.specifier;
      if (!reference || (imported.type === "dynamic" && imported.glob)) continue;
      if (!/^\.{1,2}\//.test(reference) && !reference.startsWith("/")) {
        throw new Error("landing_page_external_module");
      }
      const { path } = fileReference(reference, from);
      pendingModules.add(path);
      const key = moduleKey(path);
      result = result.slice(0, imported.start) + (imported.type === "dynamic" ? JSON.stringify(key) : key) + result.slice(imported.end);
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
      node.attrs = node.attrs.filter((attribute) => !["target", "formtarget", "ping", "integrity"].includes(attribute.name) &&
        !((tagName === "a" || tagName === "area") && attribute.name === "href" && !attribute.value.startsWith("#")));
      if (tagName === "a" || tagName === "area") {
        const href = get("href");
        if (href) href.value = `about:srcdoc${href.value}`;
      }

      for (const name of resources.get(tagName) ?? []) {
        const attribute = get(name);
        if (attribute) attribute.value = resourceUrl(attribute.value, entryFile);
      }
      const style = get("style");
      if (style) style.value = rewriteCss(style.value, entryFile, true);
      if (tagName === "img" || tagName === "source") {
        const srcset = get("srcset");
        if (srcset) srcset.value = rewriteSourceSet(srcset.value, (ref) => resourceUrl(ref, entryFile));
      }
      if (tagName === "link") {
        const href = get("href");
        if (href) href.value = resourceUrl(href.value, entryFile, rel.includes("stylesheet"));
      }
      if (tagName === "style") setText(node, rewriteCss(textContent(node), entryFile));
      if (tagName === "script") {
        const src = get("src");
        if (scriptType === "module") {
          if (src) {
            const { path } = fileReference(src.value, entryFile);
            const code = await rewriteModule(utf8.decode(read(path).data), path);
            src.value = reserveExpansion(dataUrl("text/javascript", code));
          } else {
            setText(node, await rewriteModule(textContent(node), entryFile));
          }
        } else if (src) {
          const ref = src.value.trim();
          src.value = /^data:/i.test(ref) ? ref : reserveExpansion(dataUrl("text/javascript", read(fileReference(ref, entryFile).path).data));
        }
      }
      if (tagName === "template" && "content" in node) {
        await walk(defaultTreeAdapter.getTemplateContent(node as DefaultTreeAdapterTypes.Template));
      }
      await walk(node);
    }
  }

  const source = utf8.decode(read(entryFile).data);
  if (!source.trim()) throw new Error("landing_page_invalid_entry_file");
  const document = parse(source);
  await walk(document);
  for (const path of pendingModules) {
    inlineModuleUrls.set(moduleKey(path), reserveExpansion(dataUrl("text/javascript", await rewriteModule(utf8.decode(read(path).data), path))));
  }
  if (inlineModuleUrls.size) {
    const html = document.childNodes.find(defaultTreeAdapter.isElementNode)!;
    const head = html.childNodes.find((node): node is DefaultTreeAdapterTypes.Element =>
      defaultTreeAdapter.isElementNode(node) && node.tagName === "head")!;
    const importMap = defaultTreeAdapter.createElement("script", head.namespaceURI, [{ name: "type", value: "importmap" }]);
    setText(importMap, JSON.stringify({ imports: Object.fromEntries(inlineModuleUrls) }));
    if (head.childNodes[0]) defaultTreeAdapter.insertBefore(head, importMap, head.childNodes[0]);
    else defaultTreeAdapter.appendChild(head, importMap);
  }
  return assertDocumentSize(serialize(document));
}

export async function renderIsolatedLandingPagePreview(entryFile: string, files: readonly PreviewFile[]) {
  const document = await compileLandingPagePreview(entryFile, files);
  const srcdoc = document.replaceAll("&", "&amp;").replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;").replaceAll(">", "&gt;");

  // The response's frame-src policy is enforced by this containing document on network navigation.
  return assertDocumentSize(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Visualização privada</title><style>html,body,iframe{display:block;width:100%;height:100%;margin:0;border:0;overflow:hidden}</style></head><body><iframe sandbox="allow-scripts" referrerpolicy="no-referrer" title="Landing Page" srcdoc="${srcdoc}"></iframe></body></html>`);
}
