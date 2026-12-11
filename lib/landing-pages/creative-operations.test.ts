import assert from "node:assert/strict";
import Module from "node:module";
import test from "node:test";
import type { CreativeConversation } from "./creative-operations";
import type { receiveLandingPageDelivery } from "./receive-delivery";
import { parseTaskDefinition } from "./task-definition";

test("traffic source is optional and accepts complementary details for multiple channels or other sources", () => {
  const form = new FormData();
  for (const [key, value] of Object.entries({ landingPageId: "00000000-0000-4000-8000-000000000001",
    name: "QA", funnelStage: "top", promotion: "business", audience: "existing", visitorAction: "learn_business" })) {
    form.set(key, value);
  }
  function source() {
    const result = parseTaskDefinition(form);
    assert.ok(result.success);
    return result.data.tasks.trafficSource;
  }
  assert.equal(source(), undefined);
  form.set("trafficSource", "other");
  form.set("trafficSourceDetail", "  Indicação  ");
  assert.deepEqual(source(), { choice: "other", detail: "Indicação" });
  form.set("trafficSource", "multiple");
  assert.deepEqual(source(), { choice: "multiple", detail: "Indicação" });
  form.set("trafficSource", "organic_search");
  assert.deepEqual(source(), { choice: "organic_search" });
  form.set("trafficSource", "");
  assert.equal(source(), undefined);
  form.set("trafficSource", "improvisado");
  assert.equal(parseTaskDefinition(form).success, false);
});

test("uses only approved creative context and sends the original delivery to Stage 3", async () => {
  const saved: Parameters<typeof receiveLandingPageDelivery>[] = [];
  const loader = Module as unknown as { _load: (name: string, parent: unknown, isMain: boolean) => unknown };
  const originalLoad = loader._load;
  loader._load = function (name, parent, isMain) {
    if (name === "server-only") return {};
    if (name === "./receive-delivery") return {
      receiveLandingPageDelivery: (...args: Parameters<typeof receiveLandingPageDelivery>) => {
        saved.push(args);
        return Promise.resolve({ id: args[2].versionId, versionNumber: 1 });
      },
    };
    return originalLoad.call(this, name, parent, isMain);
  };
  const operations = await import("./creative-operations").finally(() => { loader._load = originalLoad; });

  const conversation: CreativeConversation = {
    niche: "Paisagismo",
    messages: [
      { id: "pergunta", role: "user", text: "Preparar o lançamento.", synthesis: false },
      { id: "sintese", role: "assistant", text: "Objetivo: gerar contatos.", synthesis: true },
    ],
    approval: { messageId: "sintese", actorId: "ator-da-aprovacao", at: "2026-11-29T20:00:00Z" },
  };
  const tools = { webSearch: { type: "web_search" as const }, imageGeneration: { type: "image_generation" as const } };
  const chat = operations.prepareCreativeDialogue(conversation);
  assert.deepEqual(chat.request.input, [
    { role: "user", content: '{"nicho":"Paisagismo"}' },
    { role: "user", content: "Preparar o lançamento." }, { role: "assistant", content: "Objetivo: gerar contatos." },
  ]);
  assert.throws(() => operations.prepareCreativeCreation({ ...conversation, approval: null }, tools), /approval_required/);
  assert.throws(() => operations.prepareCreativeCreation({
    ...conversation, messages: [...conversation.messages, { id: "outra", role: "user", text: "Mude as tarefas.", synthesis: false }],
  }, tools), /approval_required/);

  const creation = operations.prepareCreativeCreation(conversation, tools);
  assert.deepEqual(JSON.parse(String(creation.request.input)), { nicho: "Paisagismo" });
  assert.equal(creation.promptVersion, "d23a-creation-v2");
  const page = {
    suggestedName: "Lançamento", entryFile: "index.html",
    files: [{ path: "index.html", contentType: "text/html", data: new TextEncoder().encode("<h1>Original</h1>") }],
    notes: "Ressalva preservada",
  };
  assert.deepEqual(await operations.saveCreativeDelivery("qa", "lp", "versao", conversation, page), {
    id: "versao", versionNumber: 1,
  });
  const [account, identity, delivery] = saved[0];
  assert.deepEqual([account, identity], ["qa", "lp"]);
  assert.equal(delivery.files, page.files);
  assert.deepEqual(delivery.tasks, { "Síntese aprovada": "Objetivo: gerar contatos." });
  assert.deepEqual(delivery.contextSnapshot, {
    synthesisMessageId: "sintese", approvedBy: "ator-da-aprovacao",
    approvedAt: "2026-11-29T20:00:00Z", notes: "Ressalva preservada",
  });

  // The direct creation click is the authorization; no message or tasks are invented.
  const direct: CreativeConversation = { ...conversation, messages: [], approval: {
    messageId: null, actorId: "ator-da-aprovacao", at: "2026-11-29T20:00:00Z",
  } };
  assert.deepEqual(JSON.parse(String(operations.prepareCreativeCreation(direct, tools).request.input)), { nicho: "Paisagismo" });
  await operations.saveCreativeDelivery("qa", "lp-direta", "versao-direta", direct, page);
  assert.deepEqual(saved[1][2].tasks, {});
  assert.deepEqual(saved[1][2].contextSnapshot, {
    authorization: "create_click", approvedBy: "ator-da-aprovacao",
    approvedAt: "2026-11-29T20:00:00Z", notes: "Ressalva preservada",
  });
});
