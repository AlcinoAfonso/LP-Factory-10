import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import Module from "node:module";
import test from "node:test";
import sharp from "sharp";
import type { CommunicationBase } from "../communication-base/contracts";
import type { OpenAiCostExecutionTerminal, OpenAiCostOperationTerminal } from "../openai-costs";
import type { CreativeBackgroundKey, CreativeBackgroundRun } from "./creative-background-persistence";
import type { VersionDelivery } from "./persistence";
import { readCreativeWebhook } from "./creative-webhook";
import { creativeCreationRequest } from "./creative-responses";
import { validatePreviewReferences } from "./preview-document";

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

test("retry and recovery verify the stored MIME and the bytes even if download adds a charset", async () => {
  const loader = Module as unknown as { _load: (name: string, parent: unknown, isMain: boolean) => unknown };
  const realLoad = loader._load;
  loader._load = function (name, parent, isMain) {
    return name === "server-only" ? {} : realLoad.call(this, name, parent, isMain);
  };
  const { readLandingPageDeliveryFiles, saveLandingPageVersion } = await import("./persistence")
    .finally(() => { loader._load = realLoad; });
  const accountId = "00000000-0000-4000-8000-000000000001";
  const landingPageId = "00000000-0000-4000-8000-000000000002";
  const actorId = "00000000-0000-4000-8000-000000000003";
  const versionId = "00000000-0000-4000-8000-000000000004";
  const file = { path: "index.html", contentType: "text/html", data: Buffer.from("<h1>Amostra</h1>") };
  const key = [accountId, landingPageId, versionId, file.path].join("/");
  let storedType = "text/html";
  let bytes = file.data;
  const writer = {
    accountId, actorId, client: {
      from() {
        let identity = false;
        const query = {
          select: () => query, not: () => query,
          eq: (column: string) => { identity ||= column === "identity_id"; return query; },
          maybeSingle: async () => ({ error: null, data: identity
            ? { id: landingPageId }
            : { id: versionId, created_by: actorId, files: [file.path] } }),
        };
        return query;
      },
      storage: { from: () => ({
        info: async (path: string) => {
          assert.equal(path, key);
          return { error: null, data: { metadata: { mimetype: storedType } } };
        },
        download: async (path: string) => {
          assert.equal(path, key);
          return { error: null, data: new Blob([bytes], { type: "text/html; charset=utf-8" }) };
        },
      }) },
      rpc: async () => ({ error: null, data: 1 }),
    },
  } as unknown as Exclude<Parameters<typeof saveLandingPageVersion>[0], string>;
  const delivery: VersionDelivery = { versionId, suggestedName: "QA", nicheDescription: "Amostra", tasks: {},
    contextSnapshot: {}, origin: "manual_edit", entryFile: file.path, files: [file] };
  assert.deepEqual(await saveLandingPageVersion(writer, landingPageId, delivery), { id: versionId, versionNumber: 1 });
  const recovered = await readLandingPageDeliveryFiles(writer, landingPageId, versionId, [file]);
  assert.deepEqual(Buffer.from(recovered![0].data), file.data);

  storedType = "text/plain";
  await assert.rejects(saveLandingPageVersion(writer, landingPageId, delivery), /landing_page_file_write_failed/);
  await assert.rejects(readLandingPageDeliveryFiles(writer, landingPageId, versionId, [file]), /landing_page_file_read_failed/);
  storedType = file.contentType;
  bytes = Buffer.from("<h1>Outro arquivo</h1>");
  await assert.rejects(saveLandingPageVersion(writer, landingPageId, delivery), /landing_page_file_write_failed/);
});

test("lost acceptance, delayed callback, transient Storage failure and duplicate events converge without a session", async (t) => {
  const id = "00000000-0000-4000-8000-000000000004";
  const accountId = "00000000-0000-4000-8000-000000000001";
  const landingPageId = "00000000-0000-4000-8000-000000000002";
  const actorId = "00000000-0000-4000-8000-000000000003";
  const startedAt = new Date(Date.now() - 241_000).toISOString();
  const responseId = "resp_d23_test";
  const itemId = "00000000-0000-4000-8000-000000000005";
  const assetPath = `${accountId}/${itemId}/00000000-0000-4000-8000-000000000006.png`;
  const png = await sharp({ create: { width: 2, height: 2, channels: 3, background: "#224466" } }).png().toBuffer();
  const mediaFiles = new Map([[assetPath, png]]);
  let currentBase: CommunicationBase = {
    accountId, version: 4, createdAt: startedAt, updatedAt: startedAt,
    sections: {
      offers: { format: "text", origin: "user_confirmed", value: "Oferta original" },
      audience: { format: "text", origin: "agent_generated", value: "Público original" },
      visual_identity: { format: "material_items", origin: "user_confirmed", value: [{
        id: itemId, kind: "image", name: "Logo QA", author: "", context: "Identidade", authorization: "Uso na LP de teste",
        source: { type: "private", bucket: "communication-base-assets", path: assetPath, mime: "image/png" },
      }] },
    },
  };
  let baseReads = 0;
  let imageReads = 0;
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
    snapshot: null,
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
    if (name === "../communication-base/adapters/communicationBaseAdapter") return {
      readCommunicationBase: async (scope: string) => {
        assert.equal(scope, accountId);
        baseReads++;
        return { ok: true, value: structuredClone(currentBase) };
      },
    };
    if (name === "../communication-base/adapters/communicationCatalogAdapter") return {
      readCommunicationDefinitions: async () => ({ ok: true, value: [
        { key: "offers", label: "Ofertas", stage: 1 },
        { key: "audience", label: "Público", stage: 2 },
        { key: "visual_identity", label: "Identidade visual", stage: 3 },
      ] }),
    };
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
    .catch((error: unknown) => { loader._load = realLoad; throw error; });
  const { prepareCreativeInput, selectCreativeImages } = await import("./creative-input").finally(() => { loader._load = realLoad; });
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
  storage: { from: (bucket: string) => {
    assert.equal(bucket, "communication-base-assets");
    return { download: async (path: string) => {
      imageReads++;
      const bytes = mediaFiles.get(path);
      return bytes ? { data: new Blob([Uint8Array.from(bytes)]), error: null } : { data: null, error: { message: "not found" } };
    } };
  } },
  } as unknown as Parameters<typeof completeCreativeBackground>[0];
  const css = "body { color: blue; }";
  const html = '<!doctype html><html><head><link rel="stylesheet" href="style.css"></head><body><h1>Original</h1></body></html>';
  let outputHtml = html;
  let baseImages: string[] | undefined;
  let fontSourceReads = 0;
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = async (_url, init) => {
    if (String(_url).startsWith("https://raw.githubusercontent.com/google/fonts/")) {
      fontSourceReads++;
      return new Response(null, { status: 503 });
    }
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
          name: "LP QA", html: outputHtml, notes: null, images: [], baseImages,
          files: [{ path: "style.css", contentType: "text/css", text: css }],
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

  // An independent simulated v3 generation reuses the same transport and finance path.
  const brief = {
    officialNiche: { description: "Nicho confirmado", revision: "text:4" },
    tasks: { funnelStage: "middle", promotion: { choice: "new_offer", detail: "Oferta de teste" },
      audience: { choice: "segment", detail: "Síndicos" }, visitorAction: { choice: "other", detail: "Catálogo" },
      trafficSource: { choice: "multiple", detail: "Busca orgânica e Instagram" },
      additionalInstructions: "Orientação de teste" },
  } as const;
  const { input, snapshot } = await prepareCreativeInput(client, accountId, brief);
  assert.deepEqual(JSON.parse(input[0].text!), {
    nicho: brief.officialNiche.description, tarefas: brief.tasks, baseDeComunicacao: snapshot.base,
  });
  assert.deepEqual(snapshot.base?.sections.map(({ category }) => category), ["business", "intelligence", "materials"]);
  assert.equal(input[2].type, "input_image");
  assert.equal(input[2].image_url, "data:image/png;base64," + png.toString("base64"));
  assert.equal(imageReads, 1);
  const originalPath = snapshot.images[0].path;
  assert.throws(() => selectCreativeImages({ files: [], entryFile: "index.html", suggestedName: "QA", notes: null,
    baseImagePaths: ["assets/base/outra-conta.png"] }, snapshot), /invalid_delivery/);
  baseImages = [originalPath];
  outputHtml = html.replace("</body>", `<img alt="Logo original" src="${originalPath}"></body>`);
  admissions.length = 0;
  operations.clear();
  executions.clear();
  writeDenied = false;
  run = { ...run, state: "generating", startedAt, terminal: null, responseId: null, delivery: null, occurrenceClosed: false,
    niche: brief.officialNiche.description, snapshot, configuration: { ...run.configuration, promptVersion: "d23a-creation-v16" } };
  const request = creativeCreationRequest({
    webSearch: { type: "web_search" }, imageGeneration: { type: "image_generation" },
  }, input);
  assert.equal(await dispatchCreativeBackground(client, "synthetic", run, request.request), "uncertain");
  assert.deepEqual(submitted?.input, request.request.input);
  currentBase = { ...currentBase, version: 5, sections: {} };
  assert.equal(await completeCreativeBackground(client, "synthetic", "preview", responseId), true);
  assert.equal(await completeCreativeBackground(client, "synthetic", "preview", responseId), true);
  assert.equal(baseReads, 1);
  assert.equal(imageReads, 2);
  assert.equal(store.size, 1);
  const personalized = store.get(id)!;
  assert.deepEqual(personalized.tasks, brief.tasks);
  assert.equal(personalized.nicheDescription, brief.officialNiche.description);
  assert.deepEqual(personalized.contextSnapshot.communicationBase, snapshot.base);
  assert.deepEqual(personalized.contextSnapshot.trafficSource, brief.tasks.trafficSource);
  assert.deepEqual(Buffer.from(personalized.files.find((file) => file.path === originalPath)!.data), png);
  await validatePreviewReferences(personalized.entryFile, personalized.files);
  assert.deepEqual(admissions, [id]);
  assert.equal(providerPosts, 2);
  assert.equal(operations.size, 1);
  assert.equal(executions.size, 1);
  assert.equal(run.occurrenceClosed, true);

  // An unavailable font publisher fails the delivery without losing the provider's paid usage.
  baseImages = [];
  outputHtml = html.replace("</head>", '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Fraunces"></head>');
  operations.clear();
  executions.clear();
  run = { ...run, state: "generating", startedAt, terminal: null, delivery: null, occurrenceClosed: false };
  const uploadsBeforeFontFailure = uploads;
  assert.equal(await completeCreativeBackground(client, "synthetic", "preview", responseId), true);
  assert.equal(run.state, "failed");
  assert.equal(run.occurrenceClosed, true);
  assert.equal(fontSourceReads, 2);
  assert.equal(uploads, uploadsBeforeFontFailure);
  assert.equal(providerPosts, 2);
  assert.equal(operations.get(id)?.usage?.totalTokens, 34);
  assert.equal(operations.get(id)?.result, "success");
  assert.equal(operations.get(id)?.failureCategory, null);

  const invalidId = "00000000-0000-4000-8000-000000000008";
  const invalidPath = `${accountId}/${invalidId}/00000000-0000-4000-8000-000000000009.png`;
  const valid = { id: itemId, kind: "image", name: "Logo válido", context: "", author: "", authorization: "",
    source: { type: "private", bucket: "communication-base-assets", path: assetPath, mime: "image/png" } } as const;
  const corrupt = { ...valid, id: invalidId, name: "Foto corrompida", source: { ...valid.source, path: invalidPath } };
  currentBase = { ...currentBase, version: 6, sections: {
    visual_identity: { format: "material_items", origin: "user_confirmed", value: [valid, corrupt] },
  } };
  mediaFiles.set(invalidPath, png.subarray(0, 31));
  const checked = await prepareCreativeInput(client, accountId, brief);
  assert.deepEqual(checked.imageIssues?.images.map(({ id, name }) => ({ id, name })), [{ id: invalidId, name: corrupt.name }]);
  assert.deepEqual(checked.snapshot.images.map(image => image.itemId), [itemId]);
  assert.equal(checked.input.filter(part => part.type === "input_image").length, 1);
  assert.equal(JSON.stringify(checked.snapshot).includes(corrupt.name), false);
  mediaFiles.set(invalidPath, png);
  const repaired = await prepareCreativeInput(client, accountId, brief);
  assert.equal(repaired.imageIssues, null);
  assert.equal(repaired.snapshot.images.length, 2);
  mediaFiles.delete(invalidPath);
  await assert.rejects(prepareCreativeInput(client, accountId, brief), /base_material_unavailable/);
});

test("background recovery loads validated context independently of the prompt version", async () => {
  const loader = Module as unknown as { _load: (name: string, parent: unknown, isMain: boolean) => unknown };
  const realLoad = loader._load;
  loader._load = function (name, parent, isMain) {
    if (name === "server-only") return {};
    return realLoad.call(this, name, parent, isMain);
  };
  const { readCreativeBackground } = await import("./creative-background-persistence")
    .finally(() => { loader._load = realLoad; });
  const id = "00000000-0000-4000-8000-000000000004";
  const recordedAt = "2026-12-01T15:00:00Z";
  const snapshot = {
    brief: {
      officialNiche: { description: "Paisagismo", revision: "text:1" },
      tasks: { funnelStage: "middle", promotion: { choice: "new_offer", detail: "Oferta de teste" },
        audience: { choice: "segment", detail: "Síndicos" }, visitorAction: { choice: "other", detail: "Catálogo" },
        additionalInstructions: "Orientação de teste" },
    },
    base: null, images: [],
  };
  const row = {
    account_id: "00000000-0000-4000-8000-000000000001",
    landing_page_identity_id: "00000000-0000-4000-8000-000000000002",
    creative_generation_id: id, creative_environment: "preview", creative_approved_message_id: null,
    creative_approved_by: "00000000-0000-4000-8000-000000000003", creative_approved_at: recordedAt,
    creative_niche_description: "Paisagismo", creative_generation_state: "generating",
    creative_generation_started_at: recordedAt, creative_occurrence_closed: false, creative_delivery: null,
    creative_response_id: "resp_recovery_test", creative_background_terminal: null,
    creative_background_configuration: {
      model: "gpt-6.2-sol", imageModel: "gpt-image-2.6-sunburst", reasoningEffort: "high",
      serviceTier: "default", source: "supabase_operational", revision: "1", promptVersion: "d23a-creation-v3",
    },
  };
  const read = (promptVersion: string, persistedSnapshot: unknown) => {
    const query = {
      select: () => query, eq: () => query, not: () => query,
      maybeSingle: async () => ({
        data: { ...row, creative_background_configuration: { ...row.creative_background_configuration, promptVersion },
          creative_input_snapshot: persistedSnapshot },
        error: null,
      }),
    };
    const client = { from: () => query } as unknown as Parameters<typeof readCreativeBackground>[0];
    return readCreativeBackground(client, "preview", { id });
  };
  for (const promptVersion of ["d23a-creation-v3", "d23a-creation-next"]) {
    const run = await read(promptVersion, snapshot);
    assert.deepEqual(run?.snapshot, snapshot);
    assert.equal(run?.configuration.promptVersion, promptVersion);
  }
  assert.equal((await read("d23a-creation-v2", null))?.snapshot, null);
  assert.equal((await read("d23a-creation-v2", undefined))?.snapshot, null);
  await assert.rejects(read("d23a-creation-next", { ...snapshot, images: {} }), /creative_input_snapshot/);
});
