import assert from "node:assert/strict";
import Module from "node:module";
import test from "node:test";
import type { CreativeDialogue } from "./creative-dialogue-persistence";

test("eligible accounts dispatch once under existing controls and historical generations stay recoverable", async (t) => {
  const accountId = "00000000-0000-4000-8000-000000000001";
  const landingPageId = "00000000-0000-4000-8000-000000000002";
  const anotherAccountId = "00000000-0000-4000-8000-000000000003";
  let expectedAccountId = accountId;
  let workloadEnvironment: "preview" | "production" = "preview";
  const configuration = {
    id: "landing_page_creative", model: "gpt-6.2-sol", imageModel: "imagem-governada",
    reasoningEffort: "high", serviceTier: "default", source: "supabase_operational", revision: "1",
  };
  const notices: string[] = [];
  const brief = {
    officialNiche: { description: "Paisagismo", revision: "text:1" },
    tasks: { funnelStage: "bottom", promotion: { choice: "business" }, audience: { choice: "existing" },
      visitorAction: { choice: "request_quote" } },
  };
  const snapshot = { brief, base: null, images: [] };
  const experimentSnapshot = {
    ...snapshot, base: { version: 46, sections: [] },
    brief: { ...brief, tasks: { ...brief.tasks, promotion: { choice: "existing_offers", detail: "Landing page" }, visitorAction: { choice: "whatsapp" } } },
  };
  type Snapshot = typeof snapshot | typeof experimentSnapshot;
  let activeSnapshot: Snapshot = snapshot;
  const input = [{ type: "input_text", text: JSON.stringify({ nicho: "Paisagismo", tarefas: brief.tasks, baseDeComunicacao: null }) }];
  let reserved: Snapshot | null = null;
  let reservedConfiguration: typeof configuration & { transport?: "agents" } = configuration;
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
      creativeBackgroundConfiguration: { safeParse: (data: unknown) => ({ success: true, data }) },
      claimCreativeBrief: async (_db: unknown, scope: string, lp: string, actor: string, id: string,
        environment: typeof workloadEnvironment, config: typeof reservedConfiguration, candidate: Snapshot) => {
        assert.deepEqual([scope, lp, actor], [expectedAccountId, landingPageId, expectedAccountId]);
        if (state.generation) return false;
        reserved = structuredClone(candidate);
        reservedConfiguration = config;
        state = { ...state, environment, generation: { id, state: "generating", startedAt: new Date().toISOString(),
          delivery: null, occurrenceClosed: false, background: true } };
        return true;
      },
      readCreativeBackground: async () => state.generation && { ...state.generation, snapshot: reserved, configuration: reservedConfiguration },
    };
    if (name === "./creative-input") return {
      prepareCreativeInput: async (_client: unknown, scope: string) => {
        assert.equal(scope, expectedAccountId);
        return { snapshot: activeSnapshot, input };
      },
    };
    if (name === "./creative-background") return {
      creativeTools: (imageModel: string) => ({ webSearch: { type: "web_search" }, imageGeneration: { type: "image_generation", model: imageModel } }),
      dispatchCreativeBackground: async (_client: unknown, _key: string, run: { id: string }, request: Record<string, unknown>) => {
        assert.equal(run.id, state.generation?.id);
        if (reserved) {
          assert.deepEqual(reserved, activeSnapshot);
          assert.deepEqual(request.input, [{ role: "user", content: input }]);
        } else assert.deepEqual(JSON.parse(String(request.input)), { nicho: "Paisagismo" });
        notices.push("dispatch");
        return "received";
      },
      recoverCreativeBackground: async () => { notices.push("recover"); return false; },
    };
    if (name === "./creative-agents") return {
      ...(realLoad.call(this, name, parent, isMain) as Record<string, unknown>),
      dispatchCreativeAgents: async () => {
        assert.equal(reservedConfiguration.transport, "agents");
        assert.ok(state.generation);
        state = { ...state, generation: { ...state.generation, responseId: "sess_synthetic" } };
        notices.push("agents-dispatch");
        return "received";
      },
      completeCreativeAgents: async (_db: unknown, _key: string, providerId: string) => {
        assert.equal(providerId, "sess_synthetic");
        notices.push("agents-recover");
        return true;
      },
    };
    if (name === "../openai-responses/openAiResponsesAdapter") return {
      requestOpenAiResponses: async () => {
        notices.push("dialogue");
        return { ok: false, kind: "timeout", reason: "openai_timeout" };
      },
    };
    if (name === "../openai-workloads") return {
      resolveOpenAiWorkloadEnvironment: () => workloadEnvironment,
      resolveOpenAiProductWorkload: async () => ({ ok: true, value: configuration }),
      isValidResolvedOpenAiProductWorkload: () => true,
    };
    if (name === "./creative-background-finance") return { creativeOccurrence: () => ({ environment: workloadEnvironment }) };
    if (name === "../openai-costs") return {};
    if (name === "./persistence") return {
      requireAccess: async (account: string) => {
        if (account === "qa-ineligible") throw new Error("landing_page_access_denied");
        const scope = account === "qa-second" ? anotherAccountId : accountId;
        return { accountId: scope, actorId: scope, client: {} };
      },
      readLandingPageCreationBrief: async (_client: unknown, scope: string, lp: string, actor: string) => {
        assert.deepEqual([scope, lp, actor], [expectedAccountId, landingPageId, expectedAccountId]);
        return brief;
      },
    };
    return realLoad.call(this, name, parent, isMain);
  };
  const [runtime, agentApi] = await Promise.all([
    import("./creative-runtime"), import("./creative-agents-api"),
  ]).finally(() => { loader._load = realLoad; });
  const actionArguments = { prompt: "Refine a luz", sources: [] };
  assert.deepEqual(agentApi.creativeAgentFunctionCall.parse({
    type: "function_call", name: "create_landing_page_image",
    call_id: "call_preview", turn_id: "turn_preview", arguments: actionArguments,
  }).arguments, actionArguments);
  const original = { ...process.env };
  t.after(() => {
    for (const name of ["OPENAI_API_KEY", "OPENAI_D23_WEBHOOK_SECRET", "D23_CREATIVE_ENABLED", "D23_AGENTS_PRODUCTION_ACCOUNT_ID"]) {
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

  state = { ...state, generation: null };
  process.env.D23_CREATIVE_ENABLED = "false";
  assert.equal(await runtime.startCreativeBriefGeneration("qa", landingPageId), "unavailable");
  await assert.rejects(runtime.startCreativeBriefGeneration("qa-ineligible", landingPageId), /landing_page_access_denied/);
  assert.equal(reserved, null);
  process.env.D23_CREATIVE_ENABLED = "true";
  for (const [account, scope] of [["qa", accountId], ["qa-second", anotherAccountId]]) {
    expectedAccountId = scope;
    state = { ...state, generation: null };
    assert.deepEqual((await Promise.all([
      runtime.startCreativeBriefGeneration(account, landingPageId),
      runtime.startCreativeBriefGeneration(account, landingPageId),
    ])).sort(), ["received", "stale"]);
  }
  assert.deepEqual(notices, ["dialogue", "dispatch", "recover", "dispatch", "dispatch"]);

  process.env.D23_AGENTS_PRODUCTION_ACCOUNT_ID = accountId;
  activeSnapshot = experimentSnapshot;
  expectedAccountId = accountId;
  state = { ...state, generation: null };
  assert.equal(await runtime.startCreativeBriefGeneration("qa", landingPageId), "received");
  assert.equal(notices.at(-1), "dispatch");

  workloadEnvironment = "production";
  state = { ...state, generation: null };
  assert.equal(await runtime.startCreativeBriefGeneration("qa", landingPageId), "received");
  assert.equal(notices.at(-1), "agents-dispatch");
  delete process.env.D23_AGENTS_PRODUCTION_ACCOUNT_ID;
  assert.equal(await runtime.recoverCreativeOperation("qa", landingPageId), "busy");
  assert.equal(notices.at(-1), "agents-recover");

  state = { ...state, generation: null };
  assert.equal(await runtime.startCreativeBriefGeneration("qa", landingPageId), "received");
  assert.equal(notices.at(-1), "dispatch");
});
