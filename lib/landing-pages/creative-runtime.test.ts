import assert from "node:assert/strict";
import Module from "node:module";
import test from "node:test";
import type { CreativeDialogue } from "./creative-dialogue-persistence";

test("creative click reserves and dispatches once; historical turns and uncertain generations stay recoverable", async (t) => {
  const accountId = "00000000-0000-4000-8000-000000000001";
  const landingPageId = "00000000-0000-4000-8000-000000000002";
  const configuration = {
    id: "landing_page_creative", model: "gpt-6.2-sol", imageModel: "imagem-governada",
    reasoningEffort: "high", serviceTier: "default", source: "supabase_operational", revision: "1",
  };
  const notices: string[] = [];
  let state: CreativeDialogue = {
    niche: "Paisagismo", messages: [], approval: null, pending: null, generation: null,
    environment: null, canEdit: true, failedTurnIds: [],
  };
  const loader = Module as unknown as { _load: (name: string, parent: unknown, isMain: boolean) => unknown };
  const realLoad = loader._load;
  loader._load = function (name, parent, isMain) {
    if (name === "server-only") return {};
    if (name === "./creative-dialogue-persistence") return {
      readCreativeDialogue: async () => structuredClone(state),
      claimCreativeBackground: async (_account: string, _lp: string, id: string, environment: "preview", messageId: string | null) => {
        if (state.generation || state.pending || (messageId && state.messages.at(-1)?.id !== messageId)) return false;
        state = { ...state, environment, approval: { messageId, actorId: accountId, at: new Date().toISOString() },
          generation: { id, state: "generating", startedAt: new Date().toISOString(), delivery: null,
            occurrenceClosed: false, background: true, responseId: "resp_synthetic" } };
        return true;
      },
      claimCreativeTurn: async (_account: string, _lp: string, id: string, text: string) => {
        if (state.pending || state.messages.some((message) => message.id === id)) return false;
        state = { ...state, pending: { id, startedAt: new Date().toISOString() },
          messages: [...state.messages, { id, role: "user", text, synthesis: false }] };
        return true;
      },
      failCreativeTurn: async (_account: string, _lp: string, id: string, expiredOnly: boolean) => {
        if (state.pending?.id !== id || (expiredOnly && Date.now() - Date.parse(state.pending.startedAt) < 300_000)) return false;
        state = { ...state, pending: null, failedTurnIds: [...state.failedTurnIds, id] };
        return true;
      },
    };
    if (name === "./creative-background-persistence") return {
      creativeBackgroundConfiguration: { safeParse: () => ({ success: true, data: configuration }) },
      readCreativeBackground: async () => state.generation,
    };
    if (name === "./creative-background") return {
      creativeTools: (imageModel: string) => ({ webSearch: { type: "web_search" }, imageGeneration: { type: "image_generation", model: imageModel } }),
      dispatchCreativeBackground: async (_client: unknown, _key: string, run: { id: string }, request: Record<string, unknown>) => {
        assert.equal(run.id, state.generation?.id);
        assert.deepEqual(JSON.parse(String(request.input)), { nicho: "Paisagismo" });
        notices.push("dispatch");
        return "received";
      },
      recoverCreativeBackground: async () => { notices.push("recover"); return false; },
    };
    if (name === "../openai-responses/openAiResponsesAdapter") return {
      requestOpenAiResponses: async () => {
        notices.push("dialogue");
        return { ok: false, kind: "timeout", reason: "openai_timeout" };
      },
    };
    if (name === "../openai-workloads") return {
      resolveOpenAiWorkloadEnvironment: () => "preview",
      resolveOpenAiProductWorkload: async () => ({ ok: true, value: configuration }),
      isValidResolvedOpenAiProductWorkload: () => true,
    };
    if (name === "./creative-background-finance") return { creativeOccurrence: () => ({ environment: "preview" }) };
    if (name === "../openai-costs") return {};
    if (name === "./persistence") return { requireAccess: async () => ({ accountId, client: {} }) };
    return realLoad.call(this, name, parent, isMain);
  };
  const runtime = await import("./creative-runtime").finally(() => { loader._load = realLoad; });
  const original = { ...process.env };
  t.after(() => {
    for (const name of ["OPENAI_API_KEY", "OPENAI_D23_WEBHOOK_SECRET", "D23_CREATIVE_ENABLED"]) {
      if (original[name] === undefined) delete process.env[name]; else process.env[name] = original[name];
    }
  });
  process.env.OPENAI_API_KEY = "synthetic";
  process.env.D23_CREATIVE_ENABLED = "true";
  delete process.env.OPENAI_D23_WEBHOOK_SECRET;
  assert.equal(await runtime.createApprovedLandingPage("qa", landingPageId), "unavailable");
  assert.equal(await runtime.sendCreativeMessage("qa", landingPageId, "first", "QA"), "turn_failed");
  state = { ...state, pending: { id: "lost", startedAt: "2020-01-01T00:00:00Z" } };
  assert.equal(await runtime.recoverCreativeOperation("qa", landingPageId), "turn_failed");
  assert.deepEqual(state.failedTurnIds, ["first", "lost"]);

  process.env.OPENAI_D23_WEBHOOK_SECRET = "whsec_" + Buffer.alloc(32, 1).toString("base64");
  state = { ...state, messages: [] };
  assert.deepEqual((await Promise.all([
    runtime.createApprovedLandingPage("qa", landingPageId),
    runtime.createApprovedLandingPage("qa", landingPageId),
  ])).sort(), ["received", "stale"]);
  assert.equal(state.approval?.messageId, null);
  assert.deepEqual(state.messages, []);
  assert.equal(await runtime.recoverCreativeOperation("qa", landingPageId), "busy");
  assert.deepEqual(notices, ["dialogue", "dispatch", "recover"]);

  state = { ...state, generation: {
    id: "historical", state: "uncertain", startedAt: null, delivery: null, occurrenceClosed: false,
  } };
  assert.equal(await runtime.recoverCreativeOperation("qa", landingPageId), "uncertain");
  assert.equal(await runtime.createApprovedLandingPage("qa", landingPageId), "stale");
  assert.deepEqual(notices, ["dialogue", "dispatch", "recover"]);
});
