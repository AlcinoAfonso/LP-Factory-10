import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import Module from "node:module";
import test from "node:test";
import type { OpenAiCostExecutionTerminal, OpenAiCostOperationTerminal } from "../openai-costs";
import type { CreativeBackgroundKey, CreativeBackgroundRun } from "./creative-background-persistence";
import type { VersionDelivery } from "./persistence";
import { readCreativeWebhook } from "./creative-webhook";

test("webhook signature covers the original bytes and rejects stale timestamps", () => {
  const key = Buffer.alloc(32, 17);
  const body = Buffer.from('{"type":"response.completed","data":{"id":"resp_example"}}');
  const timestamp = "1796040000";
  const id = "wh_example";
  const signature = createHmac("sha256", key).update(id + "." + timestamp + ".").update(body).digest("base64");
  const headers = new Headers({ "webhook-id": id, "webhook-timestamp": timestamp, "webhook-signature": "v1," + signature });
  const now = Number(timestamp) * 1000;
  assert.deepEqual(readCreativeWebhook(body, headers, key, now), { responseId: "resp_example" });
  assert.equal(readCreativeWebhook(Buffer.concat([body, Buffer.from(" ")]), headers, key, now), null);
  assert.equal(readCreativeWebhook(body, headers, key, now + 301_000), null);
});

test("lost acceptance, delayed callback, transient Storage failure and duplicate events converge without a session", async (t) => {
  const id = "00000000-0000-4000-8000-000000000004";
  const accountId = "00000000-0000-4000-8000-000000000001";
  const landingPageId = "00000000-0000-4000-8000-000000000002";
  const actorId = "00000000-0000-4000-8000-000000000003";
  const startedAt = new Date(Date.now() - 241_000).toISOString();
  const responseId = "resp_d23_test";
  const store = new Map<string, VersionDelivery>();
  const operations = new Map<string, OpenAiCostOperationTerminal>();
  const executions = new Map<string, OpenAiCostExecutionTerminal>();
  const admissions: string[] = [];
  let closed = 0;
  let closureReceipt = true;
  let ledgerClosedAt: string | null = null;
  let closureOccurrenceId: string | undefined;
  let uploads = 0;
  let providerReads = 0;
  let providerPosts = 0;
  let writeDenied = false;
  let missSavedVersionOnce = false;
  let submitted: Record<string, unknown> | undefined;
  let run: CreativeBackgroundRun = {
    id, accountId, landingPageId, environment: "preview", niche: "Paisagismo",
    state: "generating", startedAt, responseId: null, terminal: null, delivery: null, occurrenceClosed: false,
    approval: { messageId: null, actorId, at: startedAt },
    configuration: {
      model: "gpt-6.2-sol", imageModel: "gpt-image-2.6-sunburst", reasoningEffort: "high",
      serviceTier: "default", source: "supabase_operational", revision: "1", promptVersion: "d23a-creation-v2",
    },
  };
  const recorder = {
    startExecution: async ({ executionId }: { executionId: string }) => { assert.equal(executionId, id); return true; },
    startOperation: async ({ operationId }: { operationId: string }) => { admissions.push(operationId); return true; },
    finishOperation: async (terminal: OpenAiCostOperationTerminal) => {
      const existing = operations.get(terminal.operationId);
      if (existing) assert.deepEqual(terminal, existing);
      operations.set(terminal.operationId, terminal);
    },
    finishExecution: async (terminal: OpenAiCostExecutionTerminal) => {
      const existing = executions.get(terminal.executionId);
      if (existing) assert.deepEqual(terminal, existing);
      executions.set(terminal.executionId, terminal);
    },
  };

  const loader = Module as unknown as { _load: (name: string, parent: unknown, isMain: boolean) => unknown };
  const realLoad = loader._load;
  loader._load = function (name, parent, isMain) {
    if (name === "server-only") return {};
    if (name === "../openai-costs/adapters/activeCostTrackingAdapter") return { activeCostTrackingAdapter: recorder };
    if (name === "../openai-costs") return {
      ...realLoad.call(this, name, parent, isMain) as object, openAiCostRecorder: recorder,
      closeOpenAiCostOccurrence: async ({ occurrenceId }: { occurrenceId: string }) => {
        closureOccurrenceId = occurrenceId;
        if (closureReceipt) closed = 1;
        return closureReceipt;
      },
    };
    if (name === "./creative-background-persistence") return {
      readCreativeBackground: async (_client: unknown, environment: string, key: CreativeBackgroundKey) => {
        const found = environment === run.environment && ("responseId" in key ? key.responseId === run.responseId :
          key.id === run.id && (!key.accountId || key.accountId === accountId) && (!key.landingPageId || key.landingPageId === landingPageId));
        return found ? structuredClone(run) : null;
      },
      updateCreativeBackground: async (_client: unknown, before: CreativeBackgroundRun, patch: Record<string, unknown>) => {
        if (before.state !== run.state || before.responseId !== run.responseId ||
            !!before.terminal !== !!run.terminal || before.occurrenceClosed !== run.occurrenceClosed) return false;
        const keys = {
          creative_response_id: "responseId", creative_background_terminal: "terminal",
          creative_generation_state: "state", creative_generation_started_at: "startedAt",
          creative_delivery: "delivery", creative_occurrence_closed: "occurrenceClosed",
        } as const;
        run = { ...run, ...Object.fromEntries(Object.entries(patch).map(([key, value]) => [keys[key as keyof typeof keys], value])) };
        return true;
      },
    };
    if (name === "./persistence") return {
      ...realLoad.call(this, name, parent, isMain) as object,
      hasReservedLandingPageVersion: async () => {
        if (!missSavedVersionOnce) return store.has(id);
        missSavedVersionOnce = false;
        return false;
      },
      readLandingPageDeliveryFiles: async () => null,
      saveLandingPageVersion: async (writer: { accountId: string; actorId: string }, lp: string, delivery: VersionDelivery) => {
        assert.deepEqual([writer.accountId, writer.actorId, lp, delivery.versionId], [accountId, actorId, landingPageId, id]);
        if (++uploads <= 2) throw new Error("landing_page_file_write_failed");
        const existing = store.get(delivery.versionId);
        if (existing) assert.deepEqual(delivery, existing);
        store.set(delivery.versionId, delivery);
        return { id: delivery.versionId, versionNumber: 1 };
      },
    };
    return realLoad.call(this, name, parent, isMain);
  };
  const { completeCreativeBackground, dispatchCreativeBackground, recoverCreativeBackground } = await import("./creative-background")
    .finally(() => { loader._load = realLoad; });
  const client = { from: (table: string) => {
    const filters = new Map<string, string>();
    const query = {
      select: () => query,
      eq: (key: string, value: string) => { filters.set(key, value); return query; },
      in: () => query,
      maybeSingle: async () => {
        if (table === "accounts") {
          assert.equal(filters.get("id"), accountId);
          return { data: { id: accountId }, error: null };
        }
        if (table === "account_users") {
          assert.equal(filters.get("account_id"), accountId);
          assert.equal(filters.get("user_id"), actorId);
          return { data: writeDenied ? null : { user_id: actorId }, error: null };
        }
        if (table === "v_account_commercial_entitlement_effective") {
          assert.equal(filters.get("account_id"), accountId);
          return { data: { is_commercially_eligible: true }, error: null };
        }
        if (table === "openai_cost_occurrence_lifecycle") {
          assert.deepEqual(Object.fromEntries(filters), {
            occurrence_id: closureOccurrenceId, product_type: "landing_page",
            product_instance_id: landingPageId, action_kind: "landing_page_create",
          });
          return { data: { closed_at: ledgerClosedAt }, error: null };
        }
        return { data: admissions.includes(id) ? { id } : null, error: null };
      },
    };
    return query;
  },
  } as unknown as Parameters<typeof completeCreativeBackground>[0];
  const css = "body { color: blue; }";
  const html = '<!doctype html><html><head><link rel="stylesheet" href="style.css"></head><body><h1>Original</h1></body></html>';
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = async (_url, init) => {
    if (init?.method === "POST") {
      providerPosts++;
      submitted = JSON.parse(String(init.body));
      throw new Error("provider accepted but the connection dropped");
    }
    assert.equal(_url, "https://api.openai.com/v1/responses/" + responseId);
    providerReads++;
    return Response.json({
      id: responseId, metadata: { d23_generation: id, d23_environment: "preview" }, status: "completed",
      model: "gpt-6.2-sol", service_tier: "default", reasoning: { effort: "high" },
      usage: { input_tokens: 13, output_tokens: 21, total_tokens: 34 },
      output: [
        { type: "web_search_call", action: { type: "search" } },
        { type: "message", role: "assistant", content: [{ type: "output_text", text: JSON.stringify({
          name: "LP QA", html, notes: null, images: [], files: [{ path: "style.css", contentType: "text/css", text: css }],
        }) }] },
      ],
    });
  };

  assert.equal(await dispatchCreativeBackground(client, "synthetic", run, { input: '{"nicho":"Paisagismo"}' }), "uncertain");
  assert.deepEqual(submitted?.metadata, { d23_generation: id, d23_environment: "preview" });
  assert.equal(submitted?.background, true);
  assert.equal(submitted?.store, false);
  assert.equal(submitted?.background_options, undefined);
  assert.equal(submitted?.service_tier, "default");
  assert.equal(run.responseId, null);
  assert.ok(Date.now() - Date.parse(startedAt) > 210_000);
  // A terminated request may have left only the original reservation.
  run = { ...run, state: "generating", startedAt };
  await recoverCreativeBackground(client, "synthetic", run, true);
  assert.equal(run.state, "uncertain");
  assert.equal(await completeCreativeBackground(client, "synthetic", "production", responseId), true);
  assert.equal(store.size, 0);
  assert.equal(await completeCreativeBackground(client, "synthetic", "preview", responseId), false);
  assert.equal(run.responseId, responseId);
  assert.equal(run.state, "saving");
  const pendingDelivery = run.delivery;
  assert.equal(store.size, 0);
  assert.equal(closed, 0);
  assert.deepEqual(await Promise.all([
    completeCreativeBackground(client, "synthetic", "preview", responseId),
    completeCreativeBackground(client, "synthetic", "preview", responseId),
  ]), [true, true]);
  assert.equal(run.state, "saved");
  assert.equal(store.size, 1);
  assert.deepEqual(store.get(id)?.files.map((file) => [file.path, new TextDecoder().decode(file.data)]),
    [["index.html", html], ["style.css", css]]);
  assert.deepEqual(admissions, [id]);
  assert.equal(providerPosts, 1);
  assert.equal(operations.size, 1);
  assert.equal(executions.size, 1);
  assert.equal(operations.get(id)?.usage?.totalTokens, 34);
  assert.equal(operations.get(id)?.webSearchCallCount, 1);
  assert.equal(closed, 1);
  const reads = providerReads;
  assert.equal(await completeCreativeBackground(client, "synthetic", "preview", responseId), true);
  assert.equal(providerReads, reads);

  // An unconfirmed RPC alone cannot mark the occurrence closed. A durable
  // closure for the same identity can confirm it without contacting OpenAI.
  run = { ...run, occurrenceClosed: false };
  closureReceipt = false;
  assert.equal(await completeCreativeBackground(client, "synthetic", "preview", responseId), false);
  assert.equal(run.occurrenceClosed, false);
  ledgerClosedAt = new Date().toISOString();
  assert.equal(await completeCreativeBackground(client, "synthetic", "preview", responseId), true);
  assert.equal(run.occurrenceClosed, true);
  assert.equal(providerReads, reads);
  assert.equal(providerPosts, 1);
  assert.equal(store.size, 1);
  assert.equal(operations.size, 1);
  closureReceipt = true;

  // A concurrent callback may discover revocation just after another one saved the version.
  writeDenied = true;
  missSavedVersionOnce = true;
  run = { ...run, state: "saving", startedAt, delivery: pendingDelivery, occurrenceClosed: false };
  const priorUploads = uploads;
  assert.equal(await completeCreativeBackground(client, "synthetic", "preview", responseId), true);
  assert.equal(run.state, "saved");
  assert.equal(uploads, priorUploads);

  // Without an already committed version, revocation prevents any private bucket write.
  run = { ...run, state: "generating", startedAt, terminal: null, delivery: null, occurrenceClosed: false };
  store.clear();
  operations.clear();
  executions.clear();
  assert.equal(await completeCreativeBackground(client, "synthetic", "preview", responseId), true);
  assert.equal(run.state, "failed");
  assert.equal(uploads, priorUploads);
  assert.equal(operations.get(id)?.usage?.totalTokens, 34);
  assert.equal(providerPosts, 1);
});
