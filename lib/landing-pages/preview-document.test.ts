import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { installManualEdit } from "./manual-edit-frame";
import { manualEditFingerprint, manualEditVersionId, materializeManualEdit } from "./manual-edit-delivery";
import { confirmedManualEdits } from "./manual-edit-snapshot";
import {
  manualEditTextLimit, readManualEditDestination, readManualEditFrameEvent,
  type ManualEditCommand, type ManualEditFrameEvent, type ManualEditSavedChange,
} from "./manual-edit-protocol";
import { preparePreviewText, validatePreviewReferences } from "./preview-document";
import { renderPreviewFrame } from "./preview-frame";
import { previewFrameConnect, type PreviewRequest, type PreviewTemplate } from "./preview-protocol";

const file = (path: string, content: string | Buffer) => ({
  path, contentType: "text/plain", data: typeof content === "string" ? Buffer.from(content) : content,
});
const entryFile = "pages/index.html";
const html = (content: string) => file(entryFile, `<!doctype html><html>${content}</html>`);

test("materializes all confirmed edit kinds inside a new standalone delivery", async () => {
  const markup = '<!doctype html><html><body><h1 style="font-size:12px"> Texto <em>original</em> final </h1>' +
    '<a href="#old">Contato</a><section><picture><source srcset="../old.png 2x"><img src="../old.png" srcset="../old.png 1x" alt="Oferta"></picture></section>' +
    '<script>document.addEventListener("scroll", () => {});</script></body></html>';
  const anchor = (tag: string) => ({ offset: markup.indexOf(`<${tag}`), tag });
  const bytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const digest = createHash("sha256").update(bytes).digest("hex");
  const reference = { id: "image-1", section: "materials", digest };
  const entry = { ...file(entryFile, markup), contentType: "text/html" };
  const originalImage = { ...file("old.png", bytes), contentType: "image/png" };
  const changes: ManualEditSavedChange[] = [
    { type: "text", source: anchor("h1"), index: 0, original: " Texto ", value: "Nova <oferta> & detalhes" },
    { type: "style", source: anchor("h1"), property: "family", value: "Georgia, serif", cssFamily: "Georgia, serif" },
    { type: "style", source: anchor("h1"), property: "size", value: 28 },
    { type: "style", source: anchor("h1"), property: "weight", value: 700 },
    { type: "style", source: anchor("h1"), property: "color", value: "#123456" },
    { type: "style", source: anchor("section"), property: "background", value: "transparent" },
    { type: "destination", source: anchor("a"), attribute: "href", original: "#old", value: "https://example.com/contato" },
    { type: "image", source: anchor("img"), material: reference },
  ];
  const preview = await preparePreviewText(markup, entryFile, "entry", true);
  assert.match(preview.text, new RegExp(`data-d23-edit-source="${anchor("h1").offset}"`));
  const result = await materializeManualEdit(entryFile, [entry, originalImage], changes, async (req) => {
    assert.deepEqual(req, reference);
    return { bytes, mime: "image/png", extension: "png", digest };
  });
  await validatePreviewReferences(entryFile, result);
  const saved = new TextDecoder().decode(result.find(file => file.path === entryFile)?.data);
  assert.match(saved, /Nova &lt;oferta&gt; &amp; detalhes <em>original<\/em> final/);
  assert.match(saved, /font-size:12px;font-family:Georgia, serif !important;font-size:28px !important;font-weight:700 !important;color:#123456 !important/);
  assert.match(saved, /background-color:transparent !important/);
  assert.match(saved, /href="https:\/\/example.com\/contato"/);
  assert.match(saved, /document.addEventListener\("scroll"/);
  assert.doesNotMatch(saved, /srcset=|blob:|data-d23-edit-source/);
  assert.deepEqual(result.find(file => file.path === `pages/manual-edits/${digest}.png`)?.data, bytes);
  assert.equal(result.find(file => file.path === "old.png"), originalImage);
  assert.equal(new TextDecoder().decode(entry.data), markup);
});

test("rejects targets, stale originals, unsafe values and changed materials before writing a delivery", async () => {
  const markup = '<h1>Original</h1><a href="#old">Contato</a><img src="../old.png">';
  const entry = file(entryFile, markup);
  const title = { offset: 0, tag: "h1" };
  const cases: ManualEditSavedChange[] = [
    { type: "text", source: { offset: 111, tag: "h1" }, index: 0, original: "Original", value: "Mudou" },
    { type: "text", source: title, index: 0, original: "Inserido por script", value: "Mudou" },
    { type: "style", source: title, property: "family", value: "url(https://example.invalid)", cssFamily: "url(https://example.invalid)" },
    { type: "destination", source: { offset: markup.indexOf("<a"), tag: "a" }, attribute: "href", original: "#old", value: "javascript:void(0)" },
    { type: "image", source: { offset: markup.indexOf("<img"), tag: "img" }, material: { id: "ref", section: "s", digest: "0".repeat(64) } },
  ];
  for (const change of cases) {
    await assert.rejects(materializeManualEdit(entryFile, [entry], [change], async () => null), /landing_page_manual_not_reproducible/);
  }
});

test("requires an exact preview snapshot and derives a stable, content-checked save attempt", () => {
  const draft = new Map([[1, { text: "Novo" }], [2, { size: "20.0" }]]);
  const snapshot = [
    { id: 1, change: { type: "text" as const, source: { offset: 10, tag: "h1" }, index: 0, original: "Velho", value: "Novo" } },
    { id: 2, change: { type: "style" as const, source: { offset: 10, tag: "h1" }, property: "size" as const, value: 20 } },
  ];
  assert.equal(confirmedManualEdits(snapshot.slice(0, 1), draft, new Map()), null);
  assert.equal(confirmedManualEdits([snapshot[0], snapshot[0]], draft, new Map()), null);
  const changes = confirmedManualEdits(snapshot, draft, new Map());
  assert.ok(changes);
  assert.deepEqual(changes, confirmedManualEdits(snapshot.toReversed(), draft, new Map()));
  assert.notEqual(manualEditFingerprint(changes), manualEditFingerprint(changes.slice(1)));
  const request = ["account", "editor", "page", "original", "request"] as const;
  assert.equal(manualEditVersionId(...request), manualEditVersionId(...request));
  assert.notEqual(manualEditVersionId(...request), manualEditVersionId("other", ...request.slice(1) as [string, string, string, string]));
});

test("prepares HTML, CSS and modules independently with associated file references", async () => {
  const entry = await preparePreviewText(`<!doctype html><head><link rel="stylesheet" href="../css/main.css"></head>
    <body><picture><source srcset="../img/visual.png 1x, ../img/visual.png 2x">
    <img src="../img/visual.png" style="background-image:url(../img/visual.png)"></picture>
    <template><img src="../img/visual.png"></template>
    <script src="../js/regular.js" defer></script>
    <script type="module" src="../js/main.js"></script></body>`, entryFile, "entry");
  assert.match(entry.text, /<!DOCTYPE html>/);
  assert.match(entry.text, /srcset="__D23_[^"]+ 1x, __D23_[^"]+ 2x"/);
  assert.match(entry.text, /<template><img src="__D23_[^"]+"><\/template>/);
  assert.match(entry.text, /<script src="__D23_[^"]+" defer=""><\/script>/);
  assert.ok(entry.importMapMarker && entry.text.includes(entry.importMapMarker));
  assert.deepEqual(entry.references.map(({ kind, path }) => [kind, path]), [
    ["style", "css/main.css"], ...Array.from({ length: 5 }, () => ["asset", "img/visual.png"]),
    ["script", "js/regular.js"], ["module", "js/main.js"],
  ]);

  const css = await preparePreviewText(
    '@import "other.css"; @font-face { font-family: demo; src: url(../font/visual.woff2); }',
    "css/main.css", "style",
  );
  assert.deepEqual(new Set(css.references.map(({ kind, path }) => kind + ":" + path)),
    new Set(["style:css/other.css", "asset:font/visual.woff2"]));
  const moduleTemplate = await preparePreviewText(
    'import { mark } from "./mark.js"; await import("./mark.js"); mark();', "js/main.js", "module",
  );
  assert.match(moduleTemplate.text, /from "@d23\/js\/mark.js"; await import\("@d23\/js\/mark.js"\)/);
  assert.deepEqual(moduleTemplate.imports, [{ specifier: "@d23/js/mark.js", path: "js/mark.js" }]);
});

test("keeps an opaque preview, local fragment links and scripts with no content in the outer frame", async () => {
  const entry = await preparePreviewText(`<head><base href="https://example.invalid"><meta http-equiv="refresh" content="0; url=/a/home">
    <link rel="prefetch" href="/a/home"></head><body>
    <iframe src="https://example.invalid"></iframe><object data="/a/home"></object>
    <a href="https://example.invalid" target="_blank" ping="/a/home">External</a>
    <a href="#contact">Local</a><script>window.localFixture = true;</script></body>`, entryFile, "entry");
  assert.doesNotMatch(entry.text, /example\.invalid|http-equiv|prefetch|<iframe|<object|target=|ping=/);
  assert.match(entry.text, /<a>External<\/a>\s*<a href="about:srcdoc#contact">Local<\/a>/);
  assert.match(entry.text, /window\.localFixture = true/);
  const frame = renderPreviewFrame();
  assert.match(frame, /<iframe sandbox="allow-scripts" referrerpolicy="no-referrer" title="Landing Page" srcdoc="&lt;!doctype html&gt;/);
  assert.doesNotMatch(frame, /allow-same-origin|window\.localFixture|data:text\/html/);
});

test("exposes declared destinations only as inert editor metadata and rejects unsupported schemes", async () => {
  const source = '<a href="https://example.invalid/contact" target="_blank">Contact</a>' +
    '<a href="#contact">Local</a><button formaction="/other">Action</button><button>FAQ</button>' +
    '<p data-d23-edit-destination="https://example.invalid/untrusted">Text</p>';
  const normal = await preparePreviewText(source, entryFile, "entry");
  const editor = await preparePreviewText(source, entryFile, "entry", true);
  assert.doesNotMatch(normal.text, /data-d23-edit-destination="https:\/\/example\.invalid\/contact"/);
  assert.doesNotMatch(normal.text, /data-d23-edit-source/);
  assert.match(editor.text, /<a data-d23-edit-destination="https:\/\/example\.invalid\/contact" data-d23-edit-source="\d+">Contact<\/a>/);
  assert.match(editor.text, /href="about:srcdoc#contact" data-d23-edit-destination="#contact"/);
  assert.match(editor.text, /data-d23-edit-destination="\/other"/);
  assert.match(editor.text, /<button data-d23-edit-source="\d+">FAQ<\/button>/);
  assert.doesNotMatch(editor.text, /href="https:|\/untrusted|target=/);
  assert.equal(readManualEditDestination(" javascript:void(0) "), null);
  assert.equal(readManualEditDestination("https://user@example.invalid"), null);
  assert.equal(readManualEditDestination("#"), "#");
  assert.equal(readManualEditDestination("/contato"), "/contato");
  assert.equal(readManualEditDestination("//example.invalid/path"), null);
  assert.equal(readManualEditDestination("mailto:contact@example.invalid"), "mailto:contact@example.invalid");
});

test("validates the original references without composing a bundled preview or applying its former budgets", async () => {
  const original = Buffer.alloc(5 * 1024 * 1024, 42);
  const files = [html('<img src="../large.png">'.repeat(4) + 'a'.repeat(4_000_001)),
    file("large.png", original), ...Array.from({ length: 129 }, (_, index) => file("extra/" + index, "unused"))];
  await validatePreviewReferences(entryFile, files);
  assert.deepEqual(files[1].data, original);

  await assert.rejects(validatePreviewReferences(entryFile, [file(entryFile, " \n")]), /invalid_entry_file/);
  await assert.rejects(validatePreviewReferences(entryFile, [html('<img src="../missing.png">')]), /file_missing/);
  await assert.rejects(validatePreviewReferences(entryFile, [html('<script src="https://example.invalid/server.js"></script>')]), /external_resource/);
  await assert.rejects(validatePreviewReferences(entryFile, [
    html('<link rel="stylesheet" href="theme.css">'), file("pages/theme.css", '@import "theme.css";'),
  ]), /cyclic_stylesheet/);
  await assert.rejects(validatePreviewReferences(entryFile, [html(""), html("")]), /invalid_manifest/);
});

test("permits module cycles while requiring all literal imports in the version", async () => {
  const files = [html('<script type="module" src="main.js"></script>'),
    file("pages/main.js", 'import "./another.js";'), file("pages/another.js", 'import "./main.js";')];
  await validatePreviewReferences(entryFile, files);
  await assert.rejects(validatePreviewReferences(entryFile, files.slice(0, -1)), /file_missing/);
});

async function runFrame(templates: Map<string, PreviewTemplate>, editing = false) {
  const escaped = renderPreviewFrame(editing).match(/srcdoc="([^"]+)"/)?.[1];
  assert.ok(escaped);
  const source = escaped.replaceAll("&lt;", "<").replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"').replaceAll("&amp;", "&").match(/<script>([\s\S]+)<\/script>/)?.[1];
  assert.ok(source);
  const reads: string[] = [];
  const events: string[] = [];
  const lifecycle: string[] = [];
  const handlers = new Map<string, (event: unknown) => void | Promise<void>>();
  let written = "";
  const parent = {};
  const port = {
    onmessage: (_event: unknown) => {},
    postMessage(message: { type: string; id: number; request: PreviewRequest }) {
      if (message.type !== "file") {
        events.push(message.type);
        return;
      }
      const key = message.request.kind === "entry" ? "entry" : message.request.path;
      reads.push(key);
      const template = templates.get(key);
      queueMicrotask(() => port.onmessage({ data: { id: message.id, template, failed: !template } }));
    },
    close() { lifecycle.push("files-closed"); },
  };
  const editPort = {
    postMessage(message: { type: string }) { lifecycle.push("edit-" + message.type); },
  };
  runInNewContext(source, {
    parent,
    addEventListener: handlers.set.bind(handlers),
    removeEventListener: handlers.delete.bind(handlers),
    Blob,
    URL: { createObjectURL: () => "blob:test", revokeObjectURL() {} },
    MutationObserver: class { observe() { lifecycle.push("edit-installed"); } },
    document: {
      open() { lifecycle.push("document-open"); handlers.clear(); },
      write(value: string) { lifecycle.push("document-written"); written = value; },
      close() {},
      querySelector: () => ({}),
    },
  });
  const connect = handlers.get("message");
  assert.ok(connect);
  await connect({ source: parent, data: previewFrameConnect, ports: editing ? [port, editPort] : [port] });
  return { reads, events, written, lifecycle };
}

test("installs the opt-in edit port after closing file access and opening the isolated document", async () => {
  const entry = await preparePreviewText('<h1>Original <em>em destaque</em></h1><script>window.fixture = true</script>', "index.html", "entry");
  const templates = new Map([["entry", entry]]);
  const original = await runFrame(templates);
  const editor = await runFrame(templates, true);
  assert.deepEqual(editor.events, ["ready"]);
  assert.deepEqual(editor.lifecycle, ["files-closed", "document-open", "edit-installed", "document-written", "edit-ready"]);
  assert.deepEqual(original.lifecycle, ["files-closed", "document-open", "document-written"]);
  assert.equal(editor.written, original.written);
  assert.doesNotMatch(renderPreviewFrame(), /installManualEdit|event\.ports\[1\]/);
  assert.doesNotMatch(renderPreviewFrame(true), /allow-same-origin/);
});

test("exposes only bounded local editing events to the Dashboard", () => {
  const selection = { type: "selection", id: 1, kind: "text", text: "<strong>Texto literal</strong>", heading: true };
  assert.deepEqual(readManualEditFrameEvent(selection), selection);
  assert.equal(readManualEditFrameEvent({ ...selection, text: "a".repeat(manualEditTextLimit + 1) }), null);
  assert.equal(readManualEditFrameEvent({ ...selection, id: -1 }), null);
  assert.equal(readManualEditFrameEvent({ ...selection, kind: "form" }), null);
  assert.equal(readManualEditFrameEvent({ ...selection, families: Array(41).fill("Font") }), null);
  assert.equal(readManualEditFrameEvent({ ...selection, review: { sectionId: 1, sectionLabel: "a".repeat(121) } }), null);
  assert.equal(readManualEditFrameEvent({ type: "unavailable" }), null);
  assert.deepEqual(readManualEditFrameEvent({ type: "unavailable", id: 1 }), { type: "unavailable", id: 1 });
  assert.equal(readManualEditFrameEvent({ type: "file", request: { kind: "entry" } }), null);
});

test("selects the button, groups it for review and locates only its changed targets", () => {
  const destination = "data-d23-edit-destination";
  type TextNode = { nodeType: number; isConnected: boolean; parentElement: FixtureElement; data: string };
  class FixtureElement {
    nodeType = 1;
    isConnected = true;
    childNodes: TextNode[] = [];
    scrolls = 0;
    properties = new Map<string, [string, string]>();
    style = {
      getPropertyValue: (name: string) => this.properties.get(name)?.[0] ?? "",
      getPropertyPriority: (name: string) => this.properties.get(name)?.[1] ?? "",
      setProperty: (name: string, value: string, priority: string) => { this.properties.set(name, [value, priority]); },
    };

    constructor(readonly tag: string, readonly display: string, readonly parentElement: FixtureElement | null = null) {}
    matches(selector: string) { return selector === this.tag; }
    closest(selector: string): FixtureElement | null {
      if (selector.includes("section") && this.tag === "section") return this;
      return this.parentElement?.closest(selector) ?? null;
    }
    querySelector() { return { textContent: "Primeira seção" }; }
    getAttribute(name: string) {
      return this.tag === "a" && name === destination ? "https://example.invalid/contato" : null;
    }
    hasAttribute(name: string) { return this.getAttribute(name) !== null; }
    contains(node: TextNode) {
      return node.parentElement === this || node.parentElement.parentElement === this;
    }
    scrollIntoView() { this.scrolls += 1; }
  }
  const body = new FixtureElement("body", "block");
  const section = new FixtureElement("section", "block", body);
  const button = new FixtureElement("a", "inline-flex", section);
  const buttonLabel = new FixtureElement("span", "inline", button);
  const plainLink = new FixtureElement("a", "inline", body);
  buttonLabel.childNodes.push({ nodeType: 3, isConnected: true, parentElement: buttonLabel, data: "Converse sobre sua página" });
  plainLink.childNodes.push({ nodeType: 3, isConnected: true, parentElement: plainLink, data: "Ver a entrega" });
  const events: ManualEditFrameEvent[] = [];
  const port = {
    onmessage: (_event: { data: ManualEditCommand }) => {},
    postMessage(message: unknown) {
      const event = readManualEditFrameEvent(message);
      assert.ok(event);
      events.push(event);
    },
  };
  const handlers = new Map<string, (event: object) => void>();
  runInNewContext(`${installManualEdit}\ninstallManualEdit(port)();`, {
    port, Blob, URL, Element: FixtureElement, HTMLElement: FixtureElement, HTMLButtonElement: class {},
    Node: { TEXT_NODE: 3 },
    NodeFilter: { SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_SKIP: 3 },
    addEventListener: handlers.set.bind(handlers),
    document: {
      body,
      createTreeWalker: () => ({ nextNode: () => buttonLabel.childNodes[0] }),
      createRange: () => ({ selectNodeContents() {}, getClientRects: () => [{ left: 0, top: 0, right: 10, bottom: 10 }] }),
    },
    getComputedStyle: (element: FixtureElement) => ({
      display: element.display, visibility: "visible", fontFamily: "sans-serif", fontSize: "16px",
      fontWeight: "400", backgroundImage: "none", backgroundColor: "rgba(0, 0, 0, 0)", color: "rgb(0, 0, 0)",
    }),
    MutationObserver: class { observe() {} },
  });
  const click = handlers.get("click");
  assert.ok(click);
  click({ isTrusted: true, button: 0, target: buttonLabel, clientX: 4, clientY: 4, preventDefault() {}, stopImmediatePropagation() {} });
  const selected = events.at(-1);
  assert.ok(selected?.type === "selection" && selected.kind === "button" && selected.appearance && selected.textId);
  assert.equal(selected.text, "Converse sobre sua página");
  assert.deepEqual(selected.review, { sectionId: 1, sectionLabel: "Primeira seção", elementLabel: "Converse sobre sua página" });
  assert.ok(selected.choices?.some(choice => choice.kind === "text" && choice.id === selected.textId));
  port.onmessage({ data: { type: "locate-change", id: selected.appearance.id } });
  assert.equal(button.scrolls, 0);
  port.onmessage({ data: { type: "style", id: selected.appearance.id, property: "background", value: "#ccff00" } });
  assert.equal(button.style.getPropertyValue("background-color"), "#ccff00");
  assert.equal(buttonLabel.style.getPropertyValue("background-color"), "");
  port.onmessage({ data: { type: "locate-change", id: selected.appearance.id } });
  assert.equal(button.scrolls, 1);
  port.onmessage({ data: { type: "style", id: selected.appearance.id, property: "background", value: "transparent" } });
  assert.equal(button.style.getPropertyValue("background-color"), "transparent");
  port.onmessage({ data: { type: "style", id: selected.appearance.id, property: "background", value: null } });
  assert.equal(button.style.getPropertyValue("background-color"), "");
  click({ isTrusted: true, button: 0, target: plainLink, clientX: 4, clientY: 4, preventDefault() {}, stopImmediatePropagation() {} });
  const linkSelection = events.at(-1);
  assert.ok(linkSelection?.type === "selection" && linkSelection.kind === "text");
  assert.ok(linkSelection.choices?.some(choice => choice.kind === "link"));
});

function textEditFrameFixture() {
  type TextMutation =
    | { type: "characterData"; target: object }
    | { type: "childList"; target: object; removedNodes: { nodeType: number; parentNode: object | null }[] };
  const records: TextMutation[] = [];
  const parentElement = {
    localName: "h1",
    parentElement: null,
    closest: () => null,
    getAttribute: () => "10",
    scrollIntoView() {},
    style: { getPropertyValue: () => "", getPropertyPriority: () => "", setProperty() {} },
    childNodes: [] as { nodeType: number; data: string }[],
  };
  let currentText = "Original";
  const node = {
    nodeType: 3, isConnected: true, parentElement,
    get data() { return currentText; },
    set data(value: string) {
      currentText = value;
      records.push({ type: "characterData", target: node });
    },
  };
  parentElement.childNodes.push(node);
  const original = { ...parentElement, childNodes: [{ nodeType: 3, data: "Original" }] };
  const events: ManualEditFrameEvent[] = [];
  const port = {
    onmessage: (_event: { data: ManualEditCommand }) => {},
    postMessage(message: unknown) {
      const event = readManualEditFrameEvent(message);
      assert.ok(event);
      events.push(event);
    },
  };
  let onMutation: (records: TextMutation[]) => void = () => assert.fail("Mutation observer was not installed");
  runInNewContext(`${installManualEdit}\ninstallManualEdit(port, "source markup")();`, {
    port,
    Blob, URL,
    addEventListener() {},
    Node: { TEXT_NODE: 3 },
    HTMLElement: class {},
    getComputedStyle: () => ({
      visibility: "visible", fontFamily: "serif", fontSize: "16px", fontWeight: "400",
      color: "rgb(0, 0, 0)", backgroundColor: "rgba(0, 0, 0, 0)", backgroundImage: "none",
    }),
    document: {
      body: { contains: () => true },
      createTreeWalker: () => ({ nextNode: () => node }),
      querySelectorAll: () => [parentElement],
    },
    DOMParser: class { parseFromString() { return { querySelectorAll: () => [original] }; } },
    NodeFilter: { SHOW_TEXT: 4 },
    MutationObserver: class {
      constructor(callback: (records: TextMutation[]) => void) { onMutation = callback; }
      observe() {}
      takeRecords() { return records.splice(0); }
    },
  });
  return { events, node, parentElement, port, notify: () => onMutation(records.splice(0)), records };
}

test("retires an edited target when the page replaces its text and selects it with the new original", () => {
  const { events, node, port, notify } = textEditFrameFixture();

  port.onmessage({ data: { type: "select", direction: "next" } });
  port.onmessage({ data: { type: "text", id: 1, text: "Rascunho" } });
  assert.equal(node.data, "Rascunho");
  node.data = "Texto atualizado pela página";
  notify();
  port.onmessage({ data: { type: "text", id: 1, text: "Edição obsoleta" } });
  assert.equal(node.data, "Texto atualizado pela página");
  port.onmessage({ data: { type: "select", direction: "next" } });

  assert.deepEqual(events.map((event) => event.type === "selection" ? {
    type: event.type, id: event.id, text: event.text, heading: event.heading,
  } : event), [
    { type: "ready" },
    { type: "selection", id: 1, text: "Original", heading: false },
    { type: "unavailable", id: 1 },
    { type: "selection", id: 3, text: "Texto atualizado pela página", heading: false },
  ]);
});

test("blocks saving text rewritten to its source value while allowing editor writes and unrelated mutations", () => {
  for (const authoredWrite of ["characterData", "replacement", "unrelated"] as const) {
    const { events, node, parentElement, port, notify, records } = textEditFrameFixture();
    if (authoredWrite === "characterData") node.data = "Original";
    else {
      const target = authoredWrite === "replacement" ? parentElement : {};
      records.push({ type: "childList", target, removedNodes: [{ nodeType: 3, parentNode: null }] });
      notify();
    }
    port.onmessage({ data: { type: "select", direction: "next" } });
    port.onmessage({ data: { type: "text", id: 1, text: "Rascunho" } });
    port.onmessage({ data: { type: "save-snapshot", request: 1 } });
    assert.equal(node.data, "Rascunho");
    assert.deepEqual(events.at(-1), {
      type: "save-snapshot", request: 1,
      changes: authoredWrite === "unrelated" ? [{ id: 1, change: {
        type: "text", source: { offset: 10, tag: "h1" }, index: 0, original: "Original", value: "Rascunho",
      } }] : null,
    }, authoredWrite);
  }
});

test("replays an observed font stack without accepting a new one from an edit command", () => {
  const authoredFamily = '"Plus Jakarta Sans", sans-serif';
  const styles = new Map<string, string>();
  const element = {
    isConnected: true,
    closest: () => null,
    scrollIntoView() {},
    style: {
      getPropertyValue: (name: string) => styles.get(name) ?? "",
      getPropertyPriority: () => "",
      setProperty: (name: string, value: string) => styles.set(name, value),
    },
  };
  const node = { nodeType: 3, data: "Título da LP", isConnected: true, parentElement: element };
  const targetIds: number[] = [];
  const port = {
    onmessage: (_event: { data: ManualEditCommand }) => {},
    postMessage(message: unknown) {
      const event = readManualEditFrameEvent(message);
      if (event?.type === "selection" && event.appearance) targetIds.push(event.appearance.id);
    },
  };
  let family = authoredFamily;
  runInNewContext(`${installManualEdit}\ninstallManualEdit(port)();`, {
    port, Blob, URL, addEventListener() {},
    Node: { TEXT_NODE: 3 }, NodeFilter: { SHOW_TEXT: 4 }, HTMLElement: class {},
    getComputedStyle: () => ({
      visibility: "visible", fontFamily: family, fontSize: "16px", fontWeight: "400",
      color: "rgb(0, 0, 0)", backgroundColor: "rgba(0, 0, 0, 0)", backgroundImage: "none",
    }),
    document: {
      body: {},
      createTreeWalker: () => ({ nextNode: () => node }),
    },
    MutationObserver: class { observe() {} },
  });

  port.onmessage({ data: { type: "select", direction: "next" } });
  const [id] = targetIds;
  assert.ok(id);
  family = "Georgia, serif";
  port.onmessage({ data: { type: "style", id, property: "family", value: authoredFamily } });
  assert.equal(styles.get("font-family"), authoredFamily);
  port.onmessage({ data: { type: "style", id, property: "family", value: "Unobserved, monospace" } });
  assert.equal(styles.get("font-family"), authoredFamily);
});

test("keeps a new authored image source when the previous edit is retired", () => {
  class PictureElement {
    nodeType = 1;
    tagName = "IMG";
    isConnected = true;
    parentElement = null;
    values = new Map([["src", "blob:original"], ["srcset", "blob:original 1x"]]);
    style = { getPropertyValue: () => "", getPropertyPriority: () => "", setProperty() {} };
    closest() { return null; }
    matches(selector: string) { return selector === "img"; }
    getAttribute(name: string) { return this.values.get(name) ?? null; }
    setAttribute(name: string, value: string) { this.values.set(name, value); }
    removeAttribute(name: string) { this.values.delete(name); }
    scrollIntoView() {}
  }
  const image = new PictureElement();
  const events: ManualEditFrameEvent[] = [];
  const port = {
    onmessage: (_event: { data: ManualEditCommand }) => {},
    postMessage(message: unknown) {
      const event = readManualEditFrameEvent(message);
      assert.ok(event);
      events.push(event);
    },
  };
  let onMutation: () => void = () => assert.fail("Mutation observer was not installed");
  runInNewContext(`${installManualEdit}\ninstallManualEdit(port)();`, {
    port, Blob, ArrayBuffer,
    URL: { createObjectURL: () => "blob:replacement", revokeObjectURL() {} },
    HTMLElement: PictureElement, HTMLButtonElement: class {},
    Node: { TEXT_NODE: 3 }, NodeFilter: { SHOW_ELEMENT: 1, SHOW_TEXT: 4 },
    getComputedStyle: () => ({ visibility: "visible" }),
    addEventListener() {},
    document: { body: {}, createTreeWalker: () => ({ nextNode: () => image }) },
    MutationObserver: class {
      constructor(callback: (records: MutationRecord[]) => void) { onMutation = () => callback([]); }
      observe() {}
    },
  });
  port.onmessage({ data: { type: "select", direction: "next" } });
  port.onmessage({ data: { type: "image", id: 1, bytes: new ArrayBuffer(3), mime: "image/png" } });
  onMutation();
  assert.equal(image.getAttribute("src"), "blob:replacement");
  assert.equal(image.getAttribute("srcset"), null);

  image.setAttribute("src", "blob:updated-by-page");
  onMutation();
  port.onmessage({ data: { type: "image-reset", id: 1 } });
  assert.equal(image.getAttribute("src"), "blob:updated-by-page");
  assert.equal(image.getAttribute("srcset"), null);
  assert.deepEqual(events.at(-1), { type: "unavailable", id: 1 });
});

test("does not offer an old declared destination after the page changes the live link", () => {
  const destination = "data-d23-edit-destination";
  const attributes = new Map([[destination, "https://example.invalid/original"]]);
  class Anchor {
    nodeType = 1;
    isConnected = true;
    parentElement = null;
    style = { getPropertyValue: () => "", getPropertyPriority: () => "", setProperty() {} };
    closest() { return null; }
    matches(selector: string) { return selector === "a"; }
    hasAttribute(name: string) { return attributes.has(name); }
    getAttribute(name: string) { return attributes.get(name) ?? null; }
    setAttribute(name: string, value: string) { attributes.set(name, value); }
    removeAttribute(name: string) { attributes.delete(name); }
    scrollIntoView() {}
  }
  const link = new Anchor();
  const events: ManualEditFrameEvent[] = [];
  const port = {
    onmessage: (_event: { data: ManualEditCommand }) => {},
    postMessage(message: unknown) {
      const event = readManualEditFrameEvent(message);
      assert.ok(event);
      events.push(event);
    },
  };
  let onMutation: () => void = () => assert.fail("Mutation observer was not installed");
  runInNewContext(`${installManualEdit}\ninstallManualEdit(port)();`, {
    port, Blob, URL,
    HTMLElement: Anchor, HTMLButtonElement: class {},
    Node: { TEXT_NODE: 3 }, NodeFilter: { SHOW_ELEMENT: 1, SHOW_TEXT: 4 },
    getComputedStyle: () => ({ visibility: "visible", display: "inline", backgroundImage: "none", backgroundColor: "rgba(0, 0, 0, 0)" }),
    addEventListener() {},
    document: { body: {}, createTreeWalker: () => ({ nextNode: () => link }) },
    MutationObserver: class {
      constructor(callback: (records: MutationRecord[]) => void) { onMutation = () => callback([]); }
      observe() {}
    },
  });
  port.onmessage({ data: { type: "select", direction: "next" } });
  assert.equal(events[1].type === "selection" && events[1].destination, "https://example.invalid/original");
  port.onmessage({ data: { type: "destination", id: 1, value: "#editado" } });
  assert.equal(attributes.get(destination), "#editado");
  link.setAttribute("href", "#autoral");
  onMutation();
  assert.deepEqual(events.at(-1), { type: "unavailable", id: 1 });
  port.onmessage({ data: { type: "select", direction: "next" } });
  const after = events.at(-1);
  assert.ok(after?.type === "selection" && after.destination === undefined);
  assert.equal(attributes.get("href"), "#autoral");
});

test("expands a shared stylesheet once even when every ancestor imports it twice", async () => {
  const templates = new Map([["entry", await preparePreviewText('<link rel="stylesheet" href="0.css">', "index.html", "entry")]]);
  const expansions = new Map<number, number>();
  for (let depth = 0; depth < 17; depth++) {
    const source = depth === 16 ? "body { color: red }" : `@import "${depth + 1}.css";`.repeat(2);
    const template = await preparePreviewText(source, depth + ".css", "style");
    const references = template.references;
    templates.set(depth + ".css", { ...template, get references() {
      expansions.set(depth, (expansions.get(depth) ?? 0) + 1);
      return references;
    } });
  }
  const result = await runFrame(templates);
  assert.deepEqual(result.events, ["ready"]);
  assert.equal(result.reads.length, 18);
  assert.equal(expansions.size, 17);
  assert.ok([...expansions.values()].every(count => count === 1));
  assert.match(result.written, /href="blob:test"/);
});

test("fails closed instead of waiting on a shared in-flight stylesheet cycle", async () => {
  const templates = new Map([
    ["entry", await preparePreviewText('<link rel="stylesheet" href="a.css"><link rel="stylesheet" href="b.css">', "index.html", "entry")],
    ["a.css", await preparePreviewText('@import "b.css";', "a.css", "style")],
    ["b.css", await preparePreviewText('@import "a.css";', "b.css", "style")],
  ]);
  const result = await runFrame(templates);
  assert.deepEqual(result.events, ["failed"]);
  assert.equal(result.written, "");
});
