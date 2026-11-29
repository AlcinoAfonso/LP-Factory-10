import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import test from "node:test";
import { preparePreviewText, validatePreviewReferences } from "./preview-document";
import { renderPreviewFrame } from "./preview-frame";

const file = (path: string, content: string | Buffer) => ({ path, data: typeof content === "string" ? Buffer.from(content) : content });
const entryFile = "pages/index.html";
const html = (content: string) => file(entryFile, `<!doctype html><html>${content}</html>`);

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
