import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { creativeCreationRequest, creativeDialogueRequest, legacyCreativeCreationRequest } from "./creative-responses";
import { validatePreviewReferences } from "./preview-document";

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
  assert.equal(hash(creation.request.instructions), "1d46b51d48cbfa371acef29a2c7fc67f55b3f9eba497ff153f8f70c20a6aecc4");
  assert.equal(hash(legacy.request.instructions), "41838fc05172f42606e5edb6e13fdbb84798daa88ec3b911703953c9b6026369");
  assert.equal(dialogue.promptVersion, "d23a-dialogue-v1");
  assert.equal(creation.promptVersion, "d23a-creation-v10");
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
