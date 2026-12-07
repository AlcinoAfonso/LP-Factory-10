import { confirmedCostRecorder } from "../openai-costs/fixtures/confirmed-recorder";
import assert from "node:assert/strict";
import { requestOpenAiResponses, type OpenAiResponsesResult } from "../openai-responses/openAiResponsesAdapter";
import { readWithOpenAiTierCompatibility } from "./adapters/operationalConfigurationAdapterCore";
import type { OpenAiReasoningEffort } from "./contracts";
import {
  listOpenAiServiceTiers, isEligibleOpenAiServiceTier, openAiServiceTierWasApplied,
  createOpenAiWorkloadSuccessEvent, resolveOpenAiProductWorkload, type OpenAiWorkloadEvent,
} from "./index";

export async function validateOpenAiServiceTiers() {
  assert.deepEqual(listOpenAiServiceTiers("gpt-6-luna"), ["default", "fast"]);
  assert.deepEqual(listOpenAiServiceTiers("gpt-6.1-sol"), ["default", "fast", "ultrafast"]);
  assert.deepEqual(listOpenAiServiceTiers("gpt-6.1-terra"), ["default", "fast"]);
  assert.equal(isEligibleOpenAiServiceTier("gpt-6.1-terra", "ultrafast"), false);
  for (const model of ["gpt-6-astra", "gpt-6.2-astra"]) {
    assert.deepEqual(listOpenAiServiceTiers(model, "landing_page_creative"), ["default", "fast", "ultrafast"]);
    assert.equal(isEligibleOpenAiServiceTier(model, "flex", "landing_page_creative"), false);
  }
  for (const model of ["gpt-6-sol", "GPT-6-Luna", "gpt-6-luna-unknown", "gpt-5.4-mini"]) {
    assert.deepEqual(listOpenAiServiceTiers(model), []);
    assert.equal(isEligibleOpenAiServiceTier(model, "fast"), false);
  }
  assert.equal(openAiServiceTierWasApplied("fast", "priority"), true);
  assert.equal(openAiServiceTierWasApplied("fast", "default"), false);

  const resolved = await resolveOpenAiProductWorkload("commercial_activation_draft_generation", "development");
  assert.equal(resolved.ok, true);
  if (!resolved.ok) return;
  for (const [tier, legacyRequest, expected, model] of [
    ["fast", "default", "fast", "gpt-6-luna"], ["default", "auto", "default", "gpt-6-luna"],
    ["ultrafast", undefined, "ultrafast", "gpt-6.1-sol"],
    ["fast", undefined, "fast", "gpt-6.1-terra"],
    ["fast", undefined, "fast", "gpt-6-astra"],
    ["ultrafast", undefined, "ultrafast", "gpt-6.2-astra"],
    [null, undefined, undefined, "gpt-6-luna"], [null, "default", "default", "gpt-6-luna"],
  ] as const) {
    const events: OpenAiWorkloadEvent[] = [];
    let sent: Record<string, unknown> = {};
    const reasoningEffort: OpenAiReasoningEffort = model === "gpt-6-astra" || model === "gpt-6.2-astra"
      ? "high" : resolved.value.reasoningEffort;
    const result: OpenAiResponsesResult<boolean> = await requestOpenAiResponses({
      apiKey: "fixture-key", configuration: { ...resolved.value, model, serviceTier: tier, reasoningEffort },
      environment: "development", executionOrigin: "administrative_proof",
      financialContext: { universe: "lp_factory", attributionStatus: "attributed", accountId: null },
      request: legacyRequest ? { service_tier: legacyRequest } : {},
      parseResponse: () => ({ ok: true, value: true }),
    }, {
      emitEvent: event => events.push(event),
      costRecorder: confirmedCostRecorder,
      fetchImpl: async (_url, init) => {
        sent = JSON.parse(String(init?.body));
        return new Response(JSON.stringify({ id: "resp_tier", status: "completed", service_tier: tier ?? "default" }));
      },
    });
    assert.equal(result.ok, true);
    assert.equal(sent.service_tier, expected);
    assert.equal(sent.model, model);
    assert.equal((sent.reasoning as { effort: string }).effort, reasoningEffort);
    assert.equal(events[0].requestedServiceTier, expected ?? null);
    assert.equal(events[0].appliedServiceTier, tier ?? "default");
  }
  for (const mismatch of [
    { service_tier: "default" }, { service_tier: null },
    { service_tier: "priority", model: "gpt-6.1-sol" },
    { service_tier: "priority", reasoning: { effort: "high" } },
  ]) {
    let parsed = false;
    const events: OpenAiWorkloadEvent[] = [];
    const result: OpenAiResponsesResult<boolean> = await requestOpenAiResponses({
      apiKey: "fixture-key", configuration: { ...resolved.value, model: "gpt-6-luna", reasoningEffort: "medium", serviceTier: "fast" },
      environment: "production", executionOrigin: "runtime", request: {},
      financialContext: { universe: "lp_factory", attributionStatus: "attributed", accountId: null },
      parseResponse: () => { parsed = true; return { ok: true, value: true }; },
    }, { emitEvent: event => events.push(event), costRecorder: confirmedCostRecorder, fetchImpl: async () => new Response(JSON.stringify({
      id: "resp_mismatch", status: "completed", ...mismatch,
    })) });
    assert.equal(result.ok, false);
    assert.equal(!result.ok && result.reason, "openai_configuration_incompatible");
    assert.equal(parsed, false);
    assert.equal(events[0].providerErrorCode, "active_configuration_mismatch");
    assert.equal(events[0].requestedServiceTier, "fast");
  }
  let called = false;
  const invalid = await requestOpenAiResponses({
    apiKey: "fixture-key", configuration: { ...resolved.value, model: "gpt-6-luna", serviceTier: "ultrafast" },
    environment: "development", executionOrigin: "administrative_proof", request: {},
    financialContext: { universe: "lp_factory", attributionStatus: "attributed", accountId: null },
    parseResponse: () => ({ ok: true, value: true }),
  }, { emitEvent: () => undefined, costRecorder: confirmedCostRecorder, fetchImpl: async () => { called = true; return new Response(); } });
  assert.equal(invalid.ok, false);
  assert.equal(called, false);

  for (const code of ["42501", "PGRST301", "08006", "42703"]) {
    let count = 0;
    await readWithOpenAiTierCompatibility(async () => {
      count++; return { data: null, error: { code, message: "another column does not exist" } };
    });
    assert.equal(count, 1);
  }
  let include: boolean[] = [];
  const legacy = await readWithOpenAiTierCompatibility(async withTier => {
    include.push(withTier);
    return withTier ? { data: null, error: { code: "42703", message: "column service_tier does not exist" } }
      : { data: [{ model: "gpt-6-luna" }], error: null };
  });
  assert.deepEqual(include, [true, false]);
  assert.equal(legacy.error, null);
  include = [];
  await readWithOpenAiTierCompatibility(async withTier => {
    include.push(withTier); return { data: [{ service_tier: "fast" }], error: null };
  });
  assert.deepEqual(include, [true]);

  const sanitized = createOpenAiWorkloadSuccessEvent({
    workload: resolved.value.id, configurationSource: resolved.value.source,
    configurationRevision: resolved.value.revision, model: resolved.value.model,
    reasoningEffort: resolved.value.reasoningEffort, requestedServiceTier: "secret-not-a-tier",
    appliedServiceTier: { unsafe: "payload" },
  });
  assert.equal(sanitized.requestedServiceTier, null);
  assert.equal(sanitized.appliedServiceTier, null);
  console.log("ok - E21.2 exact tiers, explicit wire precedence, legacy preservation, telemetry and narrow schema compatibility");
}
