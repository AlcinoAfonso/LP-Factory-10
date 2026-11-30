import assert from "node:assert/strict";
import Module from "node:module";
import test from "node:test";
import type { OpenAiResponsesInput } from "../openai-responses/openAiResponsesAdapter";
import type { CreativeDialogue, CreativeGeneration } from "./creative-dialogue-persistence";
import type { CreativePage } from "./creative-responses";

test("guards dispatch, expires lost turns and resumes the same first version without calling the provider", async () => {
  const account = "qa";
  const accountId = "00000000-0000-4000-8000-000000000001";
  const landingPageId = "00000000-0000-4000-8000-000000000002";
  const page: CreativePage = { suggestedName: "QA", entryFile: "index.html", notes: "Ressalva",
    files: [{ path: "index.html", contentType: "text/html", data: new TextEncoder().encode("<h1>Original</h1>") }] };
  let state: CreativeDialogue = {
    niche: "Paisagismo", messages: [], approval: null, pending: null, generation: null,
    environment: null, canEdit: true, failedTurnIds: [],
  };
  let calls: OpenAiResponsesInput<unknown>[] = [];
  const originalSavers: string[] = [];
  const closed: string[] = [];
  let version: string | null = null;
  let failDialogue = true;
  let lostGeneration = false;
  let incompleteDelivery = false;
  let invalidCss = false;
  let httpFailure = 0;
  let savedFiles: CreativePage["files"] | null = null;
  const loader = Module as unknown as { _load: (name: string, parent: unknown, isMain: boolean) => unknown };
  const realLoad = loader._load;
  loader._load = function (name, parent, isMain) {
    if (name === "server-only") return {};
    if (name === "./creative-dialogue-persistence") return {
      readCreativeDialogue: async () => structuredClone(state),
      claimCreativeTurn: async (_account: string, _lp: string, id: string, text: string) => {
        if (state.pending || state.messages.some((message) => message.id === id)) return false;
        state = { ...state, environment: "preview", pending: { id, startedAt: new Date().toISOString() },
          messages: [...state.messages, { id, role: "user", text, synthesis: false }] };
        return true;
      },
      completeCreativeTurn: async () => {
        state = { ...state, pending: null,
          messages: [...state.messages, { id: "synthesis", role: "assistant", text: "Tarefas aceitas", synthesis: true }] };
        return true;
      },
      failCreativeTurn: async (_account: string, _lp: string, id: string, onlyExpired: boolean) => {
        if (!state.pending || state.pending.id !== id ||
          (onlyExpired && Date.now() - Date.parse(state.pending.startedAt) < 300_000)) return false;
        state = { ...state, pending: null, failedTurnIds: [...state.failedTurnIds, id] };
        return true;
      },
      approveCreativeTasks: async (_account: string, _lp: string, id: string, generationId: string) => {
        if (state.generation || state.messages.at(-1)?.id !== id) return false;
        state = { ...state, approval: { messageId: id, actorId: accountId, at: new Date().toISOString() },
          generation: { id: generationId, state: "generating", startedAt: new Date().toISOString(), delivery: null, occurrenceClosed: false } };
        return true;
      },
      claimDirectCreativeGeneration: async (_account: string, _lp: string, generationId: string, environment: "preview") => {
        if (state.pending || state.generation || (state.environment && state.environment !== environment)) return false;
        state = { ...state, environment, approval: state.approval ?? { messageId: null, actorId: accountId, at: new Date().toISOString() },
          generation: { id: generationId, state: "generating", startedAt: new Date().toISOString(), delivery: null, occurrenceClosed: false } };
        return true;
      },
      changeCreativeGeneration: async (_account: string, _lp: string, current: CreativeGeneration, next: CreativeGeneration) => {
        if (state.generation?.id !== current.id || state.generation?.state !== current.state ||
          state.generation?.startedAt !== current.startedAt) return false;
        state = { ...state, generation: next ? { ...next, id: current.id } : null };
        return true;
      },
    };
    if (name === "../openai-responses/openAiResponsesAdapter") return {
      requestOpenAiResponses: async (input: OpenAiResponsesInput<unknown>) => {
        calls.push(input);
        assert.equal(input.expectedWorkload, "landing_page_creative");
        assert.ok(state.pending || state.generation?.state === "generating");
        if (input.promptVersion === "d23a-dialogue-v1") return failDialogue
          ? { ok: false, kind: "timeout", reason: "openai_timeout" }
          : { ok: true, value: { text: "Tarefas aceitas", readyForApproval: true } };
        assert.equal(input.promptVersion, "d23a-creation-v2");
        assert.deepEqual(JSON.parse(String(input.request.input)), { nicho: state.niche });
        assert.equal(input.request.tools && (input.request.tools as Record<string, unknown>[])[1].model, "imagem-governada");
        if (httpFailure) return { ok: false, kind: "http_error", reason: `openai_http_${httpFailure}` };
        if (invalidCss) return { ok: true, value: { ...page, files: [{
          ...page.files[0], data: new TextEncoder().encode("<style>body { color: red;</style><h1>Original</h1>"),
        }] } };
        return lostGeneration ? { ok: false, kind: "transport_error", reason: "openai_transport_error" } : { ok: true, value: page };
      },
    };
    if (name === "../openai-workloads") return {
      resolveOpenAiWorkloadEnvironment: () => "preview",
      resolveOpenAiProductWorkload: async () => ({ ok: true, value: { id: "landing_page_creative", imageModel: "imagem-governada" } }),
    };
    if (name === "../openai-costs") return {
      landingPageCostContext: (account: string, lp: string) => ({ account, lp }),
      closeOpenAiCostOccurrence: async ({ occurrenceId }: { occurrenceId: string }) => {
        assert.equal(state.generation?.state, invalidCss || httpFailure !== 0 ? "failed" : "saved");
        closed.push(occurrenceId);
        return true;
      },
    };
    if (name === "./persistence") return {
      requireAccess: async () => ({ accountId }),
      readLandingPageVersion: async () => version,
      readLandingPageDeliveryFiles: async () => incompleteDelivery ? null : savedFiles,
      saveLandingPageVersion: async (_slug: string, _lp: string, delivery: { versionId: string; files: CreativePage["files"] }) => {
        originalSavers.push(delivery.versionId);
        assert.deepEqual(delivery.files, page.files);
        savedFiles = delivery.files;
        if (originalSavers.length === 1) throw new Error("landing_page_save_failed");
        version = delivery.versionId;
        return { id: version, versionNumber: 1 };
      },
    };
    return realLoad.call(this, name, parent, isMain);
  };
  const runtime = await import("./creative-runtime").finally(() => { loader._load = realLoad; });
  const oldKey = process.env.OPENAI_API_KEY;
  const oldFlag = process.env.D23_CREATIVE_ENABLED;
  process.env.OPENAI_API_KEY = "synthetic";
  try {
    process.env.D23_CREATIVE_ENABLED = "false";
    assert.equal(await runtime.sendCreativeMessage(account, landingPageId, "first", "QA"), "unavailable");
    assert.equal(calls.length, 0);
    process.env.D23_CREATIVE_ENABLED = "true";
    assert.equal(await runtime.sendCreativeMessage(account, landingPageId, "first", "QA"), "turn_failed");
    assert.equal(await runtime.sendCreativeMessage(account, landingPageId, "first", "QA"), "received");
    assert.equal(calls.length, 1);
    state = { ...state, pending: { id: "lost", startedAt: "2020-01-01T00:00:00Z" } };
    assert.equal(await runtime.recoverCreativeOperation(account, landingPageId), "turn_failed");
    assert.deepEqual(state.failedTurnIds, ["first", "lost"]);
    failDialogue = false;
    assert.equal(await runtime.sendCreativeMessage(account, landingPageId, "second", "Novo pedido"), "received");
    assert.equal(await runtime.createApprovedLandingPage(account, landingPageId, "old"), "stale");
    const approved = await Promise.all([
      runtime.createApprovedLandingPage(account, landingPageId, "synthesis"),
      runtime.createApprovedLandingPage(account, landingPageId, "synthesis"),
    ]);
    assert.deepEqual(approved.sort(), ["save_pending", "stale"]);
    assert.equal(version, null);
    assert.equal(closed.length, 0);
    assert.equal(calls.length, 3);
    assert.equal(new Set(calls.map(({ occurrenceId }) => occurrenceId)).size, 1);
    assert.equal(await runtime.recoverCreativeOperation(account, landingPageId), "saved");
    assert.deepEqual(originalSavers, [version, version]);
    assert.equal(closed[0], calls[0].occurrenceId);
    assert.equal(calls.length, 3);
    assert.equal(await runtime.recoverCreativeOperation(account, landingPageId), "saved");
    assert.equal(closed.length, 1);

    state = { ...state, approval: null, generation: null };
    calls = [];
    version = null;
    lostGeneration = true;
    assert.equal(await runtime.createApprovedLandingPage(account, landingPageId, "synthesis"), "uncertain");
    assert.equal(await runtime.createApprovedLandingPage(account, landingPageId, "synthesis"), "stale");
    assert.equal(await runtime.recoverCreativeOperation(account, landingPageId), "uncertain");
    assert.equal(calls.length, 1);
    assert.equal(closed.length, 1);

    // A previously received manifest without all objects never creates a version or dispatches again.
    state = { ...state, generation: { id: "incomplete", state: "saving", startedAt: null, occurrenceClosed: false,
      delivery: { suggestedName: page.suggestedName, entryFile: page.entryFile, notes: page.notes, files: [] } } };
    incompleteDelivery = true;
    assert.equal(await runtime.recoverCreativeOperation(account, landingPageId), "uncertain");
    assert.equal(version, null);
    assert.equal(calls.length, 1);

    // A preview parser failure is definitive and happens before any upload.
    state = { ...state, approval: null, generation: null };
    invalidCss = true;
    const writeAttempts = originalSavers.length;
    assert.equal(await runtime.createApprovedLandingPage(account, landingPageId, "synthesis"), "generation_failed");
    assert.equal(state.generation?.state, "failed");
    assert.equal(originalSavers.length, writeAttempts);
    assert.equal(closed.length, 2);
    assert.equal(await runtime.recoverCreativeOperation(account, landingPageId), "generation_failed");
    assert.equal(calls.length, 2);

    invalidCss = false;
    for (const status of [400, 401, 503]) {
      state = { ...state, approval: null, generation: null };
      httpFailure = status;
      const closureCount: number = closed.length;
      const definitive = status !== 503;
      const outcome = definitive ? "generation_failed" : "uncertain";
      assert.equal(await runtime.createApprovedLandingPage(account, landingPageId, "synthesis"), outcome);
      assert.equal(await runtime.recoverCreativeOperation(account, landingPageId), outcome);
      assert.equal(closed.length, closureCount + Number(definitive));
      assert.equal(originalSavers.length, writeAttempts);
    }
    assert.equal(calls.length, 5);

    // The new click flow performs no dialogue request and claims only one generation.
    state = { ...state, messages: [], approval: null, generation: null, pending: null, environment: null };
    calls = [];
    version = null;
    httpFailure = 0;
    lostGeneration = false;
    process.env.D23_CREATIVE_ENABLED = "false";
    assert.equal(await runtime.createApprovedLandingPage(account, landingPageId), "unavailable");
    assert.equal(calls.length, 0);
    process.env.D23_CREATIVE_ENABLED = "true";
    assert.deepEqual((await Promise.all([
      runtime.createApprovedLandingPage(account, landingPageId),
      runtime.createApprovedLandingPage(account, landingPageId),
    ])).sort(), ["saved", "stale"]);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].promptVersion, "d23a-creation-v2");
    assert.deepEqual(JSON.parse(String(calls[0].request.input)), { nicho: "Paisagismo" });
    assert.deepEqual(state.messages, []);
    assert.equal(state.approval?.messageId, null);
    assert.equal(await runtime.createApprovedLandingPage(account, landingPageId), "stale");
    assert.equal(calls.length, 1);
  } finally {
    if (oldKey === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = oldKey;
    if (oldFlag === undefined) delete process.env.D23_CREATIVE_ENABLED; else process.env.D23_CREATIVE_ENABLED = oldFlag;
  }
});
