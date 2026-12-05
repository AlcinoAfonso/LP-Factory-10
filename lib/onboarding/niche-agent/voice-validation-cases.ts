import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { before, test } from "node:test";
import nodeModule from "node:module";
import { BlobSource, Input, MP4, WEBM } from "mediabunny";
import { calculateOpenAiOperationCost, clientOpenAiCostContext, createOpenAiCostRecorder, hasOpenAiTranscriptionTariff,
  lpFactoryOpenAiCostContext, OPENAI_ACTIVE_CONFIGURATION_MISMATCH,
  type OpenAiCostExecutionContext, type OpenAiCostOperationTerminal } from "../../openai-costs";
import { readWithOpenAiTranscriptionCompatibility } from "../../openai-workloads/adapters/operationalConfigurationAdapterCore";
import { translateOpenAiActiveCostRows } from "../../openai-costs/adapters/activeCostReadModelAdapterCore";
import { nicheVoiceMaxBytes } from "./voice-contract";

let requestOpenAiTranscription: typeof import("../../openai-audio/transcriptions").requestOpenAiTranscription;
let validateNicheVoiceAudio: typeof import("./voice-audio").validateNicheVoiceAudio;
let voice: typeof import("./voice");
before(async () => {
  const loader = nodeModule as unknown as { _load: (request: string, parent: unknown, main: boolean) => unknown };
  const original = loader._load;
  loader._load = (name, parent, main) => name === "server-only" ? {} : original.call(loader, name, parent, main);
  try {
    ({ requestOpenAiTranscription } = await import("../../openai-audio/transcriptions"));
    ({ validateNicheVoiceAudio } = await import("./voice-audio"));
    voice = await import("./voice");
  } finally {
    loader._load = original;
  }
});

const account = "d1500000-0000-4000-8000-000000000001";
const actor = "d1500000-0000-4000-8000-000000000002";
const dialogueId = "d1500000-0000-4000-8000-000000000003";
const input = {
  audio: { file: new Blob(["fixture"], { type: "audio/webm" }), name: "audio.webm" },
  apiKey: "stub", configuration: { model: "gpt-transcribe", environment: "preview", revision: "3" },
  captureId: "d1500000-0000-4000-8000-000000000004", actorId: actor, executionOrigin: "runtime",
  economicContext: clientOpenAiCostContext(account),
} as const;

function recorderFixture(delayAdmission = false) {
  const executions: OpenAiCostExecutionContext[] = [];
  const terminals: OpenAiCostOperationTerminal[] = [];
  const ids = new Set<string>();
  const recorder = createOpenAiCostRecorder({
    enabled: () => true,
    ...(delayAdmission ? { timeoutMs: 25 } : {}),
    emitFailure: () => {}, emitFinalization: () => {},
    adapter: {
      startExecution: async (value) => { executions.push(value); return true; },
      startOperation: async (value) => {
        if (ids.has(value.operationId)) return false;
        ids.add(value.operationId);
        if (delayAdmission) await new Promise((resolve) => setTimeout(resolve, 70));
        return true;
      },
      finishOperation: async (value) => { terminals.push(value); }, finishExecution: async () => {},
      closeOccurrence: async () => true,
    },
  });
  return { recorder, executions, terminals };
}

test("transcrição admite uma única operação por captura, separada do diálogo e do envio", async () => {
  const { recorder, executions, terminals } = recorderFixture();
  const bodies: FormData[] = [];
  const transport: typeof fetch = async (url, options) => {
    assert.equal(url, "https://api.openai.com/v1/audio/transcriptions");
    assert.equal(options?.redirect, "error");
    assert.ok(options?.body instanceof FormData);
    bodies.push(options.body);
    return Response.json({ text: "Texto de QA", usage: { type: "duration", seconds: 2.4 } }, { headers: { "x-request-id": "req_qa" } });
  };
  const dependencies = { fetch: transport, recorder };
  const attempts = await Promise.all([requestOpenAiTranscription(input, dependencies), requestOpenAiTranscription(input, dependencies)]);
  assert.equal(attempts.filter((value) => value.ok).length, 1);
  assert.equal(bodies.length, 1);
  assert.ok(bodies[0].get("file") instanceof Blob);
  assert.equal(bodies[0].get("model"), "gpt-transcribe");
  assert.equal(bodies[0].get("response_format"), "json");
  assert.equal(bodies[0].get("prompt"), null);
  assert.equal(executions[0].workload, "pending_setup_conversation");
  assert.equal(executions[0].economicContext.accountId, account);
  assert.equal(executions[0].economicContext.event, null);
  assert.equal(new Set([executions[0].executionId, executions[0].occurrenceId, terminals[0].operationId]).size, 3);
  assert.equal(executions[0].occurrenceId, executions[1].occurrenceId);
  assert.equal((await requestOpenAiTranscription(input, dependencies)).ok, false);
  assert.equal((await requestOpenAiTranscription({ ...input, captureId: input.captureId.toUpperCase() }, dependencies)).ok, false);
  assert.equal(bodies.length, 1);
  assertPersistedAudioIsReadable(executions[0], terminals[0]);
  const linked = clientOpenAiCostContext(account, { kind: "niche_resolution", eventId: dialogueId });
  await requestOpenAiTranscription({ ...input, captureId: crypto.randomUUID(), economicContext: linked }, dependencies);
  assert.equal(executions.at(-1)?.economicContext.event?.eventId, dialogueId);
  assert.notEqual(executions.at(-1)?.occurrenceId, dialogueId);
});

function assertPersistedAudioIsReadable(execution: OpenAiCostExecutionContext, operation: OpenAiCostOperationTerminal) {
  const started = "2026-12-04T12:00:00.000Z";
  const finished = "2026-12-04T12:00:01.000Z";
  const model = "gpt-transcribe";
  const price = calculateOpenAiOperationCost({ ...operation, model, startedAt: started });
  const startTime = Date.parse(started) / 1000;
  const read = translateOpenAiActiveCostRows({
    period: { startTime, endTime: startTime + 60 }, coverageRows: [], economicDimensionStatus: "v3_operation_period",
    rows: [{
      cursor_started_at: started, execution_started_at: started, execution_finished_at: finished,
      execution_id: execution.executionId, operation_id: operation.operationId, operation_sequence: 1,
      occurrence_id: execution.occurrenceId, occurrence_closed_at: finished,
      action_kind: null, product_type: null, product_instance_id: null,
      workload: execution.workload, environment: execution.environment, execution_origin: execution.executionOrigin,
      universe: execution.economicContext.universe, attribution_status: execution.economicContext.attributionStatus,
      account_id: execution.economicContext.accountId, account_name: "QA", economic_event_id: null,
      economic_event_kind: null, landing_page_id: null, landing_page_name: null, taxon_id: null, taxon_name: null,
      execution_result: "success", execution_failure_category: null, baseline_reference: null, baseline_version: null,
      operation_started_at: started, operation_finished_at: finished, operation_result: operation.result,
      operation_failure_category: null, retry_of_operation_id: null, model, reasoning_effort: "not_applicable",
      configuration_source: "supabase_operational", configuration_revision: "3", prompt_version: null, contract_version: null,
      input_tokens: null, output_tokens: null, total_tokens: null, reasoning_tokens: null, cached_input_tokens: null,
      cache_write_tokens: null, web_search_call_count: null, web_search_tool_version: null, web_search_price_per_call_usd: null,
      pricing_version: price.pricingVersion, pricing_effective_at: price.pricingEffectiveAt, pricing_snapshot: price.pricingSnapshot,
      cost_status: price.costStatus, cost_usd: price.costUsd, cost_unavailable_reason: price.costUnavailableReason,
    }],
  });
  assert.ok(read.ok);
  assert.equal(read.value.executions[0].occurrence?.id, execution.occurrenceId);
  assert.equal(read.value.executions[0].operations[0].operationId, operation.operationId);
  assert.equal(read.value.executions[0].calculatedCostUsd, "0.00018");
}

test("timeout de admissão e reenvio tardio falham fechados antes do transporte", async () => {
  const { recorder, terminals } = recorderFixture(true);
  let sent = 0;
  const transport: typeof fetch = async () => { sent++; throw new Error("despacho inesperado"); };
  assert.deepEqual(await requestOpenAiTranscription(input, { recorder, fetch: transport }), { ok: false, reason: "admission" });
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.deepEqual(await requestOpenAiTranscription(input, { recorder, fetch: transport }), { ok: false, reason: "admission" });
  assert.equal(sent, 0);
  assert.equal(terminals.length, 0);
});

test("falha após consumo preserva duração comprovada e tokens sem tarifa ficam indisponíveis", async () => {
  const { recorder, terminals } = recorderFixture();
  const response = async () => Response.json({ usage: { type: "duration", seconds: 2.4 } });
  assert.equal((await requestOpenAiTranscription(input, { recorder, fetch: response })).ok, false);
  assert.equal(terminals[0].result, "failure");
  assert.deepEqual(terminals[0].transcriptionUsage, { type: "duration", seconds: "2.4" });
  const priceInput = { model: "gpt-transcribe", startedAt: "2026-12-04T00:00:00Z" };
  const priced = calculateOpenAiOperationCost({ ...priceInput, ...terminals[0] });
  assert.equal(priced.costUsd, "0.00018");
  assert.equal(priced.costStatus, "calculated");
  assert.equal(hasOpenAiTranscriptionTariff(priceInput.model), true);
  assert.equal(hasOpenAiTranscriptionTariff("other-audio"), false);
  assert.equal(calculateOpenAiOperationCost({ ...priceInput, ...terminals[0], model: "other-audio" }).costUsd, null);
  await requestOpenAiTranscription({ ...input, captureId: crypto.randomUUID() }, {
    recorder, fetch: async () => Response.json({ text: "Pode entrar no rascunho", usage: { type: "tokens", input_tokens: 7 } }),
  });
  const unavailable = calculateOpenAiOperationCost({ ...priceInput, ...terminals[1] });
  assert.equal(terminals[1].result, "success");
  assert.equal(terminals[1].usage?.inputTokens, 7);
  assert.equal(unavailable.costStatus, "unavailable");
  assert.equal(unavailable.costUsd, null);
  assert.deepEqual(unavailable.pricingSnapshot?.transcriptionUsage, { type: "tokens" });
  assert.ok(!JSON.stringify(terminals).includes("Pode entrar no rascunho"));
});

test("modelo ausente é aceito sem modelo aplicado e modelo explícito exige identidade exata", async () => {
  const { recorder, terminals } = recorderFixture();
  const priceInput = { model: input.configuration.model, startedAt: "2026-12-04T00:00:00Z" };
  for (const responseModel of [{}, { model: input.configuration.model }]) {
    const result = await requestOpenAiTranscription({ ...input, captureId: crypto.randomUUID() }, {
      recorder, fetch: async () => Response.json({ text: "Rascunho", ...responseModel }),
    });
    assert.equal(result.ok && result.text, "Rascunho");
    assert.equal(terminals.at(-1)?.appliedModel, responseModel.model ?? null);
  }

  for (const [model, sanitizedModel] of [["other-audio", "other-audio"], [" model com espaços ", null],
    [" gpt-transcribe ", null], ["", null], [null, null], [42, null]] as const) {
    const result = await requestOpenAiTranscription({
      ...input, captureId: crypto.randomUUID(), executionOrigin: "administrative_proof", economicContext: lpFactoryOpenAiCostContext,
    }, {
      recorder, fetch: async () => Response.json({ model, text: "Texto que deve ser descartado",
        usage: { type: "duration", seconds: 2.4 } }, { headers: { "x-request-id": "req_model_check" } }),
    });
    assert.deepEqual(result, { ok: false, reason: "provider" });
    const terminal = terminals.at(-1)!;
    assert.equal(terminal.result, "failure");
    assert.equal(terminal.failureCategory, "provider_error");
    assert.equal(terminal.providerErrorCode, OPENAI_ACTIVE_CONFIGURATION_MISMATCH);
    assert.equal(terminal.providerRequestId, "req_model_check");
    assert.equal(terminal.httpStatus, 200);
    assert.equal(terminal.appliedModel, sanitizedModel);
    assert.deepEqual(terminal.transcriptionUsage, { type: "duration", seconds: "2.4" });
    const financial = calculateOpenAiOperationCost({ ...priceInput, ...terminal });
    assert.equal(financial.costUsd, null);
    assert.equal(financial.costUnavailableReason, "transcription_model_incompatible");
    assert.deepEqual(financial.pricingSnapshot?.transcriptionUsage, terminal.transcriptionUsage);
    assert.ok(!JSON.stringify(terminal).includes("Texto que deve ser descartado"));
  }
  assert.equal(terminals.length, 8);
});

test("ausência do novo campo no banco permite a leitura administrativa legada", async () => {
  const calls: boolean[] = [];
  const result = await readWithOpenAiTranscriptionCompatibility(async (include) => {
    calls.push(include);
    return include
      ? { error: { code: "42703", message: "column transcription_model does not exist" }, data: null }
      : { error: null, data: [{ model: "gpt-5.4-mini" }] };
  });
  assert.deepEqual(calls, [true, false]);
  assert.equal(result.error, null);
  const unrelated = { error: { code: "42703", message: "column model does not exist" } };
  assert.equal(await readWithOpenAiTranscriptionCompatibility(async () => unrelated), unrelated);
});

test("recusa Blob vazio, assinatura forjada e arquivo acima do limite", async () => {
  const webm = { type: "audio/webm" };
  assert.equal(await validateNicheVoiceAudio(new Blob([], webm)), null);
  const headerOnly = new Uint8Array(20);
  headerOnly.set([0x1a, 0x45, 0xdf, 0xa3]);
  assert.equal(await validateNicheVoiceAudio(new Blob([headerOnly], webm)), null);
  assert.equal(await validateNicheVoiceAudio(new Blob([new Uint8Array(nicheVoiceMaxBytes + 1)], webm)), null);
});

test("valida a conta, estado e áudio antes da admissão; descarta a resposta se o contexto mudou", async () => {
  const form = new FormData();
  form.set("account", "fixture");
  form.set("dialogueId", dialogueId);
  form.set("captureId", input.captureId);
  form.set("version", "3");
  form.set("audio", input.audio.file, input.audio.name);
  const upload = voice.parseNicheVoiceUpload(form);
  assert.ok(upload);
  const authorized = { ok: true, actor: { accountId: account, userId: actor } } as const;
  const audio = { file: upload.file, name: "audio.webm" } as const;
  let reads = 0;
  let requests = 0;
  const dependencies = {
    validateAudio: async () => { reads++; return audio; },
    readConfiguration: async () => input.configuration,
    request: async (value: Parameters<typeof requestOpenAiTranscription>[0]) => {
      requests++;
      assert.equal(value.economicContext.accountId, account);
      assert.equal(value.economicContext.event?.eventId, dialogueId);
      return { ok: true, text: "Rascunho autorizado", providerRequestId: null } as const;
    },
  };
  assert.equal(await voice.transcribeNicheVoice(upload, async () => voice.nicheVoiceDenied, dependencies), voice.nicheVoiceDenied);
  assert.equal(reads, 0);
  assert.equal((await voice.transcribeNicheVoice(upload, async () => authorized, {
    ...dependencies, validateAudio: async () => null,
  })).ok, false);
  assert.equal(await voice.transcribeNicheVoice(upload, async () => authorized, {
    ...dependencies, readConfiguration: async () => null,
  }), voice.nicheVoiceDenied);
  let checks = 0;
  assert.equal(await voice.transcribeNicheVoice(upload, async () => ++checks < 2 ? authorized
    : { ok: true, actor: { ...authorized.actor, accountId: crypto.randomUUID() } }, dependencies), voice.nicheVoiceStale);
  assert.equal(requests, 0);
  checks = 0;
  assert.equal(await voice.transcribeNicheVoice(upload, async () => ++checks < 3 ? authorized : voice.nicheVoiceStale,
    dependencies), voice.nicheVoiceStale);
  assert.equal(requests, 1);
});

test("a Action da Base compartilha uma leitura por guarda e respeita recusas antes e depois do provedor", async () => {
  const allowed = { account: { id: account, status: "active" }, member: { role: "editor", status: "active", userId: actor } };
  const revoked = { ...allowed, member: { ...allowed.member, status: "revoked" } };
  const viewer = { ...allowed, member: { ...allowed.member, role: "viewer" } };
  const inactiveAccount = { ...allowed, account: { ...allowed.account, status: "inactive" } };
  const missingActor = { ...allowed, member: { ...allowed.member, userId: "" } };
  const guard = ["access", "entitlement", "niche", "products", "dialogue"];
  const events: string[] = [];
  let snapshots: (typeof allowed | null | "failed")[] = [];
  let eligible = true;
  let hasProduct = false;
  let finance = recorderFixture();
  const loader = nodeModule as unknown as { _load: (request: string, parent: unknown, main: boolean) => unknown };
  const original = loader._load;
  loader._load = function(name, parent, main) {
    if (name === "server-only" || name === "next/cache") return {};
    if (name === "@/lib/access/getAccessContext") return {
      getAccessContext: async (args: unknown) => {
        events.push("access");
        assert.deepEqual(args, { params: { account: "fixture" }, throwOnReadError: true });
        assert.ok(snapshots.length, "a guarda não deve repetir a leitura");
        const context = snapshots.shift();
        if (context === "failed") throw new Error("leitura recusada");
        return context;
      },
    };
    if (name === "../commercial-entitlements") return {
      readCommercialEntitlementSignal: async (args: unknown) => {
        events.push("entitlement"); assert.deepEqual(args, { accountId: account });
        return { ok: true, signal: { isCommerciallyEligible: eligible } };
      },
    };
    if (name.includes("accountOfficialNicheAdapter")) return {
      readAccountOfficialNiche: async () => { events.push("niche"); return { ok: true, niche: { name: "QA" } }; },
    };
    if (name.includes("accountTaxonomyAdapter")) return {
      readAccountNicheProductGuard: async () => { events.push("products"); return hasProduct; },
    };
    if (name.includes("accountNicheDialogueAdapter")) return {
      isAccountNicheDialogueAvailableForVoice: async (args: { accountId: string; userId: string; dialogueId: string; version: number }) => {
        events.push("dialogue");
        assert.equal(args.accountId, account); assert.equal(args.userId, actor); assert.equal(args.dialogueId, dialogueId);
        return args.version === 3;
      },
    };
    if (name.endsWith("niche-agent/voice")) return {
      ...voice,
      transcribeNicheVoice: (...[upload, authorize, options]: Parameters<typeof voice.transcribeNicheVoice>) =>
        voice.transcribeNicheVoice(upload, authorize, {
          ...options,
          validateAudio: async (file) => { events.push("audio"); return { file, name: "audio.webm" }; },
          readConfiguration: async () => { events.push("e21"); return input.configuration; },
          request: (value) => requestOpenAiTranscription({ ...value, apiKey: "stub" }, {
            recorder: finance.recorder,
            fetch: async () => {
              events.push("provider");
              return Response.json({ text: "Rascunho de QA", usage: { type: "duration", seconds: 2 } });
            },
          }),
        }),
    };
    return original.call(this, name, parent, main);
  };
  const { transcribeBaseNicheAction } = await import("../../../app/a/[account]/niche-resolution-actions")
    .finally(() => { loader._load = original; });
  const previousGate = process.env.E25_1_COMMUNICATION_BASE_ENABLED;
  async function run(options: {
    contexts: typeof snapshots; expected: readonly string[]; result: Awaited<ReturnType<typeof transcribeBaseNicheAction>>;
    gate?: boolean; eligible?: boolean; product?: boolean; version?: string;
  }) {
    events.length = 0;
    snapshots = [...options.contexts];
    eligible = options.eligible ?? true;
    hasProduct = options.product ?? false;
    finance = recorderFixture();
    process.env.E25_1_COMMUNICATION_BASE_ENABLED = String(options.gate ?? true);
    const form = new FormData();
    form.set("account", "fixture");
    form.set("captureId", crypto.randomUUID());
    form.set("dialogueId", dialogueId);
    form.set("version", options.version ?? "3");
    form.set("audio", input.audio.file, input.audio.name);
    assert.deepEqual(await transcribeBaseNicheAction(form), options.result);
    assert.deepEqual(events, options.expected);
    assert.equal(snapshots.length, 0);
    const charged = Number(options.expected.includes("provider"));
    assert.equal(finance.executions.length, charged);
    assert.equal(finance.terminals.length, charged);
  }
  try {
    await run({ contexts: [], expected: [], gate: false, result: voice.nicheVoiceDenied });
    for (const context of [viewer, revoked, inactiveAccount, null, "failed"] as const) {
      await run({ contexts: [context], expected: ["access"], result: voice.nicheVoiceDenied });
    }
    await run({ contexts: [missingActor], expected: ["access", "entitlement"], result: voice.nicheVoiceDenied });
    await run({ contexts: [allowed], expected: ["access", "entitlement"], eligible: false, result: voice.nicheVoiceDenied });
    await run({ contexts: [allowed], expected: guard, product: true, version: "2", result: voice.nicheVoiceDenied });
    await run({ contexts: [allowed], expected: guard, version: "2", result: voice.nicheVoiceStale });
    await run({ contexts: [allowed, revoked], expected: [...guard, "audio", "access"], result: voice.nicheVoiceStale });
    const providerPath = [...guard, "audio", ...guard, "e21", "provider"];
    await run({ contexts: [allowed, allowed, revoked], expected: [...providerPath, "access"], result: voice.nicheVoiceStale });
    for (const role of ["owner", "admin", "editor"]) {
      const context = { ...allowed, member: { ...allowed.member, role } };
      await run({ contexts: [context, context, context], expected: [...providerPath, ...guard],
        result: { ok: true, text: "Rascunho de QA" } });
    }
  } finally {
    if (previousGate === undefined) delete process.env.E25_1_COMMUNICATION_BASE_ENABLED;
    else process.env.E25_1_COMMUNICATION_BASE_ENABLED = previousGate;
  }
});

const mediaDir = process.env.D15E_QA_MEDIA_DIR;
test("reconhece Opus e AAC produzidos pelo MediaRecorder sem duração útil no cabeçalho", { skip: !mediaDir }, async () => {
  for (const browser of ["chrome", "edge"]) {
    for (const extension of ["webm", "mp4"]) {
      const bytes = await readFile(join(mediaDir!, `${browser}.${extension}`));
      const file = new Blob([new Uint8Array(bytes)], { type: `audio/${extension}` });
      const media = new Input({ formats: [extension === "webm" ? WEBM : MP4], source: new BlobSource(file) });
      try {
        const declared = await media.getDurationFromMetadata();
        // Chromium can report an MP4 init edit-list duration that excludes later fragments.
        assert.ok(declared === null || declared < 0.1, `${browser} ${extension} declared ${declared}`);
      } finally {
        media.dispose();
      }
      assert.equal((await validateNicheVoiceAudio(file))?.name, `audio.${extension}`, `${browser} ${extension}`);
      assert.equal(await validateNicheVoiceAudio(file.slice(0, -1, file.type)), null, `${browser} ${extension} truncated`);
      assert.equal(await validateNicheVoiceAudio(new Blob([file, file], { type: file.type })), null, `${browser} ${extension} concatenated`);
    }
  }
});
