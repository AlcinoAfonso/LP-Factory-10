import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import test from "node:test";
import { compileLandingPagePreview, previewLimits, renderIsolatedLandingPagePreview, type PreviewFile } from "./preview-document";

const asset = (path: string, contentType: string, content: string): PreviewFile => ({
  path, contentType, data: Buffer.from(content),
});
const html = (content: string) => asset("pages/index.html", "text/html", `<!doctype html><html>${content}</html>`);

test("packages HTML, CSS, @import, images, srcset, fonts and both JavaScript formats", async () => {
  const result = await compileLandingPagePreview("pages/index.html", [
    html(`<head><link rel="stylesheet" href="../css/main.css"></head>
      <body><picture><source srcset="../img/visual.png 1x, ../img/visual.png 2x">
      <img src="../img/visual.png" style="background-image:url(../img/visual.png)"></picture>
      <template><img src="../img/visual.png"></template>
      <script src="../js/regular.js" defer></script>
      <script type="module" src="../js/main.js"></script></body>`),
    asset("css/main.css", "text/css", '@import "other.css"; @font-face { font-family: demo; src: url(../font/visual.woff2); }'),
    asset("css/other.css", "text/css", "main { background: url(../img/visual.png); }"),
    asset("img/visual.png", "image/png", "fixture image"),
    asset("font/visual.woff2", "font/woff2", "fixture font"),
    asset("js/regular.js", "text/javascript", "window.previewFixture = true;"),
    asset("js/main.js", "text/javascript", 'import { mark } from "./mark.js"; await import("./mark.js"); mark();'),
    asset("js/mark.js", "text/javascript", "export const mark = () => {};"),
  ]);
  assert.match(result, /<!DOCTYPE html>/);
  assert.match(result, /srcset="data:image\/png;base64,[^"]+ 1x, data:image\/png;base64,[^"]+ 2x"/);
  assert.match(result, /style="background-image:url\(&quot;data:image\/png;base64,/);
  assert.match(result, /<template><img src="data:image\/png;base64,[^"]+"><\/template>/);
  const style = Buffer.from(result.match(/data:text\/css;base64,([^"]+)/)![1], "base64").toString();
  assert.match(style, /data:font\/woff2;base64,/);
  const nestedStyle = Buffer.from(style.match(/data:text\/css;base64,([^"]+)/)![1], "base64").toString();
  assert.match(nestedStyle, /data:image\/png;base64,/);
  assert.match(result, /<script type="importmap">\{"imports":\{"@d23\/js\/mark.js"/);
  const scripts = [...result.matchAll(/src="data:text\/javascript;base64,([^"]+)"/g)]
    .map((match) => Buffer.from(match[1], "base64").toString());
  assert.equal(scripts[0], "window.previewFixture = true;");
  assert.match(scripts[1], /from "@d23\/js\/mark.js"; await import\("@d23\/js\/mark.js"\)/);
});

test("removes document navigators and external embeds but preserves local anchors and scripts", async () => {
  const result = await compileLandingPagePreview("pages/index.html", [
    html(`<head><base href="https://example.invalid"><meta http-equiv="refresh" content="0; url=/a/home">
      <link rel="prefetch" href="/a/home"></head><body>
      <iframe src="https://example.invalid"></iframe><object data="/a/home"></object>
      <a href="https://example.invalid" target="_blank" ping="/a/home">External</a>
      <a href="#contact">Local</a><script>window.localFixture = true;</script></body>`),
  ]);
  assert.doesNotMatch(result, /example\.invalid|http-equiv|prefetch|<iframe|<object|target=|ping=/);
  assert.match(result, /<a>External<\/a>\s*<a href="about:srcdoc#contact">Local<\/a>/);
  assert.match(result, /window\.localFixture = true/);
});

test("places the delivery only in the sandboxed inline frame of the containing document", async () => {
  const result = await renderIsolatedLandingPagePreview("pages/index.html", [
    html('<main aria-label="Conteúdo &amp; detalhes"><script>window.fixture = true;</script></main>'),
  ]);
  assert.match(result, /<iframe sandbox="allow-scripts" referrerpolicy="no-referrer" title="Landing Page" srcdoc="&lt;!DOCTYPE html&gt;/);
  assert.match(result, /aria-label=&quot;Conteúdo &amp;amp; detalhes&quot;/);
  assert.match(result, /&lt;script&gt;window\.fixture = true;&lt;\/script&gt;/);
  assert.doesNotMatch(result, /<main|<script|allow-same-origin/);
});

test("fails closed on missing files, external dependencies, CSS cycles and the package budget", async () => {
  await assert.rejects(compileLandingPagePreview("pages/index.html", [
    asset("pages/index.html", "text/html", " \n"),
  ]), /invalid_entry_file/);
  await assert.rejects(compileLandingPagePreview("pages/index.html", [html('<img src="../missing.png">')]), /file_missing/);
  await assert.rejects(compileLandingPagePreview("pages/index.html", [html('<script src="https://example.invalid/server.js"></script>')]), /external_resource/);
  await assert.rejects(compileLandingPagePreview("pages/index.html", [
    html('<link rel="stylesheet" href="theme.css">'),
    asset("pages/theme.css", "text/css", '@import "theme.css";'),
  ]), /cyclic_stylesheet/);
  await assert.rejects(compileLandingPagePreview("pages/index.html", [
    html(""), asset("large.bin", "application/octet-stream", "a".repeat(previewLimits.sourceBytes)),
  ]), /too_large/);
  await assert.rejects(compileLandingPagePreview("pages/index.html", [
    html('<img src="big.png">'.repeat(12)),
    asset("pages/big.png", "image/png", "a".repeat(1024 * 1024)),
  ]), /too_large/);
});
