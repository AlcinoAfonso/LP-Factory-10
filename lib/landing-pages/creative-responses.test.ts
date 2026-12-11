import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { creativeCreationRequest, creativeDialogueRequest, legacyCreativeCreationRequest } from "./creative-responses";
import { packageCreativeFonts } from "./google-font-delivery";
import { preparePreviewText, validatePreviewReferences } from "./preview-document";

const niche = "Paisagismo";
const tasks = "A página apresenta projetos residenciais e convida a pedir um orçamento.";
const webSearch = { type: "web_search" } as const;
const imageGeneration = { type: "image_generation", model: "fixture-image", output_format: "png" } as const;
const frozenInput = [{ type: "input_text" as const, text: JSON.stringify({
  nicho: niche, tarefas: { funnelStage: "top" }, baseDeComunicacao: null,
}) }];
const creation = creativeCreationRequest({ webSearch, imageGeneration }, frozenInput);
const legacy = legacyCreativeCreationRequest({ niche, webSearch, imageGeneration });

const page = {
  name: "Jardins residenciais",
  html: "<!doctype html><html lang='pt-BR'><title>Jardins</title><h1>Jardins</h1></html>",
  files: [],
  images: [],
  baseImages: [],
  notes: null,
};

function response(value: unknown, toolResults: unknown[] = []) {
  return { status: "completed", output: [
    ...toolResults,
    { type: "message", role: "assistant", content: [{ type: "output_text", text: JSON.stringify(value) }] },
  ] };
}

test("preserves the approved prompt texts and supplies only the authorized context", () => {
  const history = [{ role: "user", text: tasks, extra: "metadata outside the dialogue" }] as const;
  const dialogue = creativeDialogueRequest(niche, history);
  const hash = (value: unknown) => createHash("sha256").update(String(value), "utf8").digest("hex");
  assert.equal(hash(dialogue.request.instructions), "6fe4e630fe3720ad58f3b3ed457d9f6152cf7ababf6a506c11e1a0957c82c387");
  assert.equal(hash(creation.request.instructions), "ccdda434dc28fe192faf1dc6af5ca7da09ad2fedb315caddb51f6cd81cf736ef");
  assert.equal(hash(legacy.request.instructions), "41838fc05172f42606e5edb6e13fdbb84798daa88ec3b911703953c9b6026369");
  assert.equal(dialogue.promptVersion, "d23a-dialogue-v1");
  assert.equal(creation.promptVersion, "d23a-creation-v16");
  assert.deepEqual(dialogue.request.input, [
    { role: "user", content: JSON.stringify({ nicho: niche }) },
    { role: "user", content: tasks },
  ]);
  assert.deepEqual(creation.request.input, [{ role: "user", content: frozenInput }]);
  assert.deepEqual(JSON.parse(String(legacy.request.input)), { nicho: niche });
  assert.equal(dialogue.request.store, false);
  assert.equal(creation.request.store, false);
  assert.deepEqual(creation.request.tools, [webSearch, imageGeneration]);
  assert.equal(creation.request.tool_choice, "auto");
});

test("V15 adds only a visual reference to the unchanged V14 creation request", () => {
  const original = creativeCreationRequest({ webSearch, imageGeneration }, frozenInput);
  const visualReference = {
    type: "input_image",
    image_url: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+Xn1sAAAAASUVORK5CYII=",
    detail: "auto",
  } as const;
  const experimental = creativeCreationRequest({ webSearch, imageGeneration }, frozenInput, visualReference);
  assert.equal(original.promptVersion, "d23a-creation-v14");
  assert.equal(experimental.promptVersion, "d23a-creation-v15");
  assert.deepEqual(experimental.request, {
    ...original.request,
    input: [{ role: "user", content: [
      ...frozenInput,
      { type: "input_text", text: "Utilize a imagem anexa apenas como referência de elegância, leveza e proporcionalidade tipográfica, sem reproduzir sua identidade visual ou limitar sua liberdade criativa. Não inclua a imagem na landing page." },
      visualReference,
    ] }],
  });
  assert.deepEqual(experimental.parseResponse(response(page)), original.parseResponse(response(page)));
  assert.deepEqual(original.request.input, [{ role: "user", content: frozenInput }]);
});

test("transports a consultative reply or a free-form summary and rejects incomplete and refused output", () => {
  const dialogue = creativeDialogueRequest(niche, []);
  for (const reply of [
    { text: "Qual resultado você deseja com a página?", readyForApproval: false },
    { text: tasks, readyForApproval: true },
  ]) {
    assert.deepEqual(dialogue.parseResponse(response(reply)), { ok: true, value: reply });
  }
  assert.equal(dialogue.parseResponse(response({ text: "  ", readyForApproval: true })).ok, false);
  assert.equal(dialogue.parseResponse({ status: "incomplete", output: [] }).ok, false);
  const refusal = dialogue.parseResponse({ status: "completed", output: [{
    type: "message", role: "assistant", content: [{ type: "refusal", refusal: "Recusa" }],
  }] });
  assert.ok(!refusal.ok && refusal.kind === "refusal");
});

test("returns a page with or without generated images and preserves referenced bytes for D23", async () => {
  const withoutImage = creation.parseResponse(response(page));
  assert.ok(withoutImage.ok);
  assert.equal(withoutImage.value.entryFile, "index.html");
  assert.equal(withoutImage.value.files.length, 1);

  const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+Xn1sAAAAASUVORK5CYII=";
  const imagePage = {
    ...page,
    html: page.html.replace("</html>", "<img src='assets/hero.png' alt='Jardim'></html>"),
    images: [{ result: 1, path: "assets/hero.png" }],
  };
  const output = [{ type: "image_generation_call", status: "completed", result: png }];
  const result = creation.parseResponse(response(imagePage, output));
  assert.ok(result.ok);
  assert.equal(result.value.suggestedName, page.name);
  assert.deepEqual(Buffer.from(result.value.files[1].data), Buffer.from(png, "base64"));
  await validatePreviewReferences(result.value.entryFile, result.value.files);

  assert.equal(creation.parseResponse(response(imagePage)).ok, false);
  assert.equal(creation.parseResponse(response({
    ...imagePage, files: [{ path: "assets/hero.png", contentType: "text/plain", text: "duplicate" }],
  }, output)).ok, false);
});

test("acquires fonts and publisher licenses for authored Google CSS before saving the original delivery", async () => {
  const fixture = (path: string) => readFileSync(new URL("./fixtures/d23a-fonts/" + path, import.meta.url));
  const specimen = {
    ...page, html: fixture("index.html").toString("utf8"),
    files: [{ path: "typography.css", contentType: "text/css", text: fixture("typography.css").toString("utf8") }],
  };
  const parsed = creation.parseResponse(response(specimen));
  assert.ok(parsed.ok);
  const revision = "4662aa00aa3cbe69de11428b65ead922c2ab9683";
  const publisherFiles = new Map([
    ["fraunces/METADATA.pb", "fraunces.metadata.pb"],
    ["fraunces/OFL.txt", "fraunces.ttf.license.txt"],
    ["fraunces/Fraunces[SOFT,WONK,opsz,wght].ttf", "fraunces.ttf"],
    ["plusjakartasans/METADATA.pb", "plus-jakarta-sans.metadata.pb"],
    ["plusjakartasans/OFL.txt", "plus-jakarta-sans.ttf.license.txt"],
    ["plusjakartasans/PlusJakartaSans[wght].ttf", "plus-jakarta-sans.ttf"],
  ]);
  const calls: string[] = [];
  const fetchFile: typeof fetch = async (input, options) => {
    const url = new URL(String(input));
    assert.equal(url.origin, "https://raw.githubusercontent.com");
    assert.equal(options?.redirect, "error");
    const prefix = "/google/fonts/" + revision + "/ofl/";
    assert.ok(url.pathname.startsWith(prefix));
    const requested = decodeURIComponent(url.pathname.slice(prefix.length));
    const path = publisherFiles.get(requested);
    assert.ok(path, requested);
    calls.push(requested);
    return new Response(new Uint8Array(fixture(path)));
  };
  const { entryFile, files, googleFontsRevision } = await packageCreativeFonts(parsed.value, revision, fetchFile);
  assert.equal(googleFontsRevision, revision);
  assert.equal(calls.length, publisherFiles.size);
  assert.equal(new Set(calls).size, publisherFiles.size);
  assert.deepEqual(files[0], parsed.value.files[0]);
  assert.deepEqual(files[1], parsed.value.files[1]);
  await validatePreviewReferences(entryFile, files);
  const template = await preparePreviewText(specimen.html, entryFile, "entry");
  assert.doesNotMatch(template.text, /fonts\.googleapis\.com/);
  const localStylesheet = files.find(({ path }) => path.startsWith("fonts/google/") && path.endsWith(".css"))!;
  assert.doesNotMatch(Buffer.from(localStylesheet.data).toString("utf8"), /https?:/);
  for (const weight of [400, 450, 650, 700]) {
    assert.match(Buffer.from(localStylesheet.data).toString("utf8"), new RegExp("font-weight: " + weight + ";"));
  }
  assert.equal((Buffer.from(localStylesheet.data).toString("utf8")
    .match(/font-variation-settings: "opsz" 14, "SOFT" 0, "WONK" 0;/g) ?? []).length, 2);
  const record = JSON.parse(Buffer.from(files.find(({ path }) => path.endsWith("/provenance.json"))!.data).toString("utf8"));
  assert.equal(record.revision, revision);
  assert.equal(record.license, "OFL-1.1");
  for (const item of record.files) {
    const source = decodeURIComponent(new URL(item.source).pathname.split("/ofl/")[1]);
    const sourceFile = publisherFiles.get(source)!;
    for (const [path, digest, expected] of [
      [item.path, item.sha256, sourceFile], [item.licensePath, item.licenseSha256, sourceFile + ".license.txt"],
    ]) {
      const bytes = Buffer.from(files.find((file) => file.path === path)!.data);
      assert.deepEqual(bytes, fixture(expected));
      assert.equal(createHash("sha256").update(bytes).digest("hex"), digest);
    }
  }

  const firstFont = record.files[0];
  await assert.rejects(validatePreviewReferences(entryFile, files.filter(({ path }) => path !== firstFont.licensePath)),
    /landing_page_font_license_missing/);
  await assert.rejects(validatePreviewReferences(entryFile, files.filter(({ path }) => path !== firstFont.path)),
    /landing_page_preview_file_missing/);
  await assert.rejects(validatePreviewReferences(entryFile, files.map((file) =>
    file.path === firstFont.path ? { ...file, contentType: "text/plain" } : file)), /landing_page_invalid_font/);
  await assert.rejects(packageCreativeFonts(parsed.value, revision, (input, options) =>
    String(input).endsWith("/OFL.txt") ? Promise.resolve(new Response("Uma licença qualquer")) : fetchFile(input, options)),
  /landing_page_google_font_license_unverified/);
  await assert.rejects(validatePreviewReferences(entryFile, parsed.value.files), /landing_page_preview_file_missing/);
  const imported = creation.parseResponse(response({
    ...page, html: '<link rel="stylesheet" href="assets/main.css">',
    files: [{ path: "assets/main.css", contentType: "text/css",
      text: '@import url("https://fonts.googleapis.com/css?family=Fraunces:400&display=swap");' }],
  }));
  assert.ok(imported.ok);
  const nestedPackage = await packageCreativeFonts(imported.value, revision, fetchFile);
  await validatePreviewReferences(nestedPackage.entryFile, nestedPackage.files);
  const embedded = creation.parseResponse(response({
    ...page, html: '<style>@font-face {font-family: Fake; src: url("data:font/ttf;base64,YQ==")}</style>',
  }));
  assert.ok(embedded.ok);
  assert.equal(await packageCreativeFonts(embedded.value, revision, fetchFile), embedded.value);
  assert.equal(creation.parseResponse(response({ ...page, files: [
    { path: "inventada.ttf", contentType: "font/ttf", text: fixture("fraunces.ttf").toString("base64") },
  ] })).ok, false);
  for (const reference of [
    '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Fraunces&amp;text=conteudo">',
    '<style>@font-face {font-family: Fraunces; src: url(https://fonts.gstatic.com/a.woff2)}</style>',
  ]) {
    await assert.rejects(validatePreviewReferences(entryFile, [
      { path: entryFile, contentType: "text/html", data: Buffer.from(reference) },
    ]), /landing_page_external_resource/);
  }
});
