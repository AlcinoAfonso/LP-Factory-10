import assert from "node:assert/strict";
import { calculateOpenAiOperationCost, OPENAI_COST_PRICING_CATALOG, OPENAI_COST_PRICING_EFFECTIVE_AT,
  openAiFinancialCoverage } from "./pricing";
import { openAiCostResponseEvidence, openAiCostWebSearchCallCount, openAiCostImageGenerationEvidence } from "./recorder";
import { operationFinancialTerminal, operationFinishRpc } from "./adapters/activeCostTrackingAdapterCore";
import { requestOpenAiResponses, type OpenAiResponsesResult } from "../openai-responses/openAiResponsesAdapter";
import { resolveOpenAiProductWorkload } from "../openai-workloads";
import type { OpenAiCostOperationTerminal, OpenAiCostTrackingAdapter } from "./active-contracts";

const usage = { inputTokens: 1000, cachedInputTokens: 0, cacheWriteTokens: 0,
  outputTokens: 500, reasoningTokens: 400, totalTokens: 1500 };
const base = { model: "gpt-6.1-terra", appliedModel: "gpt-6.1-terra", modality: "responses_text",
  requestedServiceTier: "fast", appliedServiceTier: "default", startedAt: OPENAI_COST_PRICING_EFFECTIVE_AT, usage };

export async function validatePricingCorrection() {
  // Independent expected totals from official per-million tables, not a second calculator.
  for (const [model, tier, expected] of [
    ["gpt-6.1-terra", "default", "0.0035"], ["gpt-6.1-terra", "fast", "0.007"],
    ["gpt-6.1-terra", "priority", "0.007"], ["gpt-6.1-sol", "default", "0.007"],
    ["gpt-6.1-sol", "fast", "0.014"], ["gpt-6.1-sol", "ultrafast", "0.042"],
    ["gpt-6-luna", "default", "0.00035"], ["gpt-6-luna", "fast", "0.0007"],
    ["gpt-5.4-mini", "fast", "0.006"], ["gpt-4.1-mini", "fast", "0.0021"],
    ["gpt-4.1-mini-2025-04-14", "default", "0.0012"], ["gpt-5.4-mini-2026-03-17", "default", "0.003"],
  ]) {
    const actual = calculateOpenAiOperationCost({ ...base, model, appliedModel: model, appliedServiceTier: tier });
    assert.equal(actual.costUsd, expected, `${model}/${tier}`);
    assert.equal(actual.pricingSnapshot?.requestedServiceTier, "fast");
    assert.equal(actual.pricingSnapshot?.appliedServiceTier, tier);
    assert.deepEqual(actual.pricingSnapshot?.sourceUrls, OPENAI_COST_PRICING_CATALOG.sourceUrls);
  }
  for (const [tokens, expected, band] of [[272000, "0.272", "short"], [272001, "0.544002", "long"]] as const) {
    const actual = calculateOpenAiOperationCost({ ...base, usage: { ...usage, inputTokens: tokens, outputTokens: 0,
      reasoningTokens: 0, totalTokens: tokens } });
    assert.equal(actual.costUsd, expected);
    assert.equal(actual.pricingSnapshot?.contextBand, band);
  }
  const mixed = { ...base, usage: { ...usage, inputTokens: 12000, cachedInputTokens: 4000, cacheWriteTokens: 7000,
    outputTokens: 1000, reasoningTokens: 1000, totalTokens: 13000 }, cacheWriteTokens30m: 3000, cacheWriteTokens12h: 4000 };
  assert.equal(calculateOpenAiOperationCost(mixed).costUsd, "0.01995");
  assert.equal(calculateOpenAiOperationCost({ ...mixed, webSearchRequested: true, webSearchCallCount: 2 }).costUsd, "0.03995");
  assert.equal(calculateOpenAiOperationCost({ ...mixed, appliedServiceTier: "fast" }).costUsd, "0.0399");
  assert.equal(calculateOpenAiOperationCost({ ...mixed, model: "gpt-6.1-sol", appliedModel: "gpt-6.1-sol",
    appliedServiceTier: "ultrafast" }).costUsd, "0.2394");
  const longMixed = calculateOpenAiOperationCost({ ...mixed, usage: { ...mixed.usage, inputTokens: 300000, totalTokens: 301000 } });
  assert.equal(longMixed.costUsd, "0.6134");
  assert.equal(longMixed.pricingSnapshot?.cacheWrite12hPerMillionUsd, "5");
  for (const [patch, reason] of [
    [{ appliedServiceTier: null }, "applied_service_tier_missing"],
    [{ appliedServiceTier: "auto" }, "pricing_not_found"],
    [{ appliedServiceTier: "ultrafast" }, "pricing_not_found"],
    [{ appliedModel: null }, "applied_model_missing"],
    [{ appliedModel: "gpt-6.1-terra-2099-01-01" }, "pricing_not_found"],
    [{ modality: "image_generation" }, "modality_not_covered"],
    [{ usage: null }, "usage_missing"],
    [{ usage: { ...usage, cachedInputTokens: null } }, "usage_component_missing_or_invalid"],
    [{ usage: { ...usage, cacheWriteTokens: null } }, "usage_component_missing_or_invalid"],
    [{ usage: { ...usage, inputTokens: Number.MAX_SAFE_INTEGER + 1 } }, "usage_component_missing_or_invalid"],
    [{ usage: { ...usage, cachedInputTokens: 1001 } }, "usage_overlap"],
    [{ usage: { ...usage, totalTokens: 2 } }, "usage_total_mismatch"],
    [{ webSearchRequested: true, webSearchCallCount: null }, "web_search_usage_missing"],
    [{ webSearchCallCount: -1 }, "web_search_usage_invalid"],
  ] as const) {
    const actual = calculateOpenAiOperationCost({ ...base, ...patch });
    assert.equal(actual.costUnavailableReason, reason);
    assert.equal(actual.costUsd, null);
    assert.ok(actual.pricingSnapshot, "retain safe financial evidence even when unavailable");
  }
  assert.equal(calculateOpenAiOperationCost({ ...mixed, cacheWriteTokens30m: null }).costUnavailableReason, "cache_retention_usage_missing");
  assert.equal(calculateOpenAiOperationCost({ ...mixed, cacheWriteTokens12h: 3999 }).costUnavailableReason, "cache_retention_usage_mismatch");
  assert.equal(calculateOpenAiOperationCost({ ...base, startedAt: "2026-11-16T10:31:56.999Z" }).costUsd, null,
    "new prices cannot be applied before the controlled coverage cut");
  assert.equal(calculateOpenAiOperationCost(base, { ...OPENAI_COST_PRICING_CATALOG, effectiveUntil: base.startedAt }).costUsd, null);
  assert.equal(openAiFinancialCoverage("gpt-6.1-terra", "ultrafast", base.startedAt).covered, false);
  assert.equal(openAiFinancialCoverage("gpt-6.1-sol", "ultrafast", base.startedAt).covered, true);
  assert.equal(openAiFinancialCoverage("unreviewed-model", "default", base.startedAt).covered, false);
  assert.equal(openAiFinancialCoverage("gpt-6.1-terra", null, base.startedAt).covered, false);

  const safe = openAiCostResponseEvidence({ model: base.model, service_tier: "fast", usage: {
    input_tokens: 12000, input_tokens_details: { cached_tokens: 4000, cache_write_tokens: 7000,
      cache_write_tokens_details: { ttl_30m_tokens: 3000, ttl_12h_tokens: 4000 } },
    output_tokens: 1000, total_tokens: 13000 }, output_text: "PRIVATE_BUSINESS_PAYLOAD", secret: "PRIVATE_SECRET" });
  assert.equal(safe.cacheWriteTokens12h, 4000);
  assert.ok(!JSON.stringify(safe).includes("PRIVATE_"));
  assert.equal(openAiCostWebSearchCallCount({ output: [
    { type: "web_search_call", action: { type: "search" } },
    { type: "web_search_call", action: { type: "open_page" } },
    { type: "web_search_call", action: { type: "find_in_page" } },
  ] }, true), 1, "only search actions incur the search tool fee");
  assert.equal(openAiCostWebSearchCallCount({ output: [{ type: "web_search_call" }] }, true), null);
  assert.equal(openAiCostWebSearchCallCount({}, true), null);
  assert.equal(openAiCostWebSearchCallCount({ tool_usage: { web_search: { num_requests: 2 } }, output: [] }, true), 2);
  assert.equal(openAiCostWebSearchCallCount({ tool_usage: { web_search: { num_requests: -1 } }, output: [] }, true), null);
  const terminal: OpenAiCostOperationTerminal = { operationId: "40000000-0000-4000-8000-000000000001",
    result: "failure", failureCategory: "provider_error", ...safe, requestedServiceTier: "fast", finishedAt: "2026-11-16T10:32:00.000Z" };
  const financial = operationFinancialTerminal({ model: base.model, started_at: base.startedAt, finished_at: null }, terminal);
  assert.equal(financial.costUsd, "0.0399", "a failed functional response still has its actual billable usage");
  const closed = { model: base.model, started_at: base.startedAt, finished_at: terminal.finishedAt,
    cost_status: "calculated", cost_usd: "0.000000000001", cost_unavailable_reason: null,
    pricing_snapshot: financial.pricingSnapshot, pricing_version: "historical-frozen-tariff",
    pricing_effective_at: base.startedAt, web_search_tool_version: null, web_search_price_per_call_usd: null };
  assert.equal(operationFinancialTerminal(closed, terminal).costUsd, "0.000000000001",
    "replay must retain the exact closed amount rather than recalculate it");
  assert.throws(() => operationFinancialTerminal(closed, { ...terminal, appliedServiceTier: "default" }), /conflict/);
  assert.equal(operationFinishRpc(terminal, financial).p_cost_usd, "0.0399");
  validateGpt62SolStandard();
  validateAstraPricing();
  validateMultimodalImageEvidence();
  await validateTransportEvidence();
  console.log("PASS D10 pricing: official tiers/context/mixed retention/search/missing evidence/closed replay");
}

function validateMultimodalImageEvidence() {
  const response = { model: "gpt-6.2-sol", service_tier: "default",
    output: [{ type: "image_generation_call", id: "ig_1", result: "PRIVATE_IMAGE_BASE64" }],
    tool_usage: { image_gen: {
      input_tokens: 300, input_tokens_details: { text_tokens: 100, image_tokens: 200 },
      output_tokens: 90, total_tokens: 390, cached_tokens: 70,
      cached_tokens_details: { cached_text_tokens: 20, cached_image_tokens: 50 },
      output_tokens_details: { image_tokens: 90, text_tokens: 0 },
    } }, private_prompt: "SECRET_PROMPT" };
  const evidence = openAiCostImageGenerationEvidence(response, true, "gpt-image-2.6-sunburst");
  assert.ok(evidence);
  assert.equal(evidence.callCount, 1);
  assert.equal(evidence.cachedImageTokens, 50);
  assert.ok(!JSON.stringify(evidence).includes("PRIVATE_"));
  assert.ok(!JSON.stringify(evidence).includes("SECRET_"));
  const input = { ...base, model: "gpt-6.2-sol", appliedModel: "gpt-6.2-sol",
    requestedServiceTier: "default", appliedServiceTier: "default",
    startedAt: "2026-11-29T21:00:00.000Z", webSearchCallCount: 1,
    usage: { inputTokens: 1000, cachedInputTokens: 0, cacheWriteTokens: 0,
      outputTokens: 500, reasoningTokens: 0, totalTokens: 1500 }, imageGeneration: evidence };
  const priced = calculateOpenAiOperationCost(input);
  assert.equal(priced.costUsd, "0.021425", "text 0.007 + Web Search 0.01 + image 0.004425");
  const breakdown = priced.pricingSnapshot?.imageGeneration as Record<string, unknown>;
  assert.equal(breakdown.costUsd, "0.004425");
  assert.equal(breakdown.model, "gpt-image-2.6-sunburst");
  for (const [changes, reason] of [
    [{ cachedTokens: null }, "image_tool_usage_incomplete"],
    [{ cachedImageTokens: null }, "image_tool_usage_incomplete"],
    [{ cachedImageTokens: 51 }, "image_tool_usage_mismatch"],
    [{ callCount: 2 }, "image_tool_aggregate_not_provably_complete"],
    [{ model: null }, "image_tool_pricing_not_covered"],
    [{ outputTokens: null }, "image_tool_usage_incomplete"],
    [{ totalTokens: 1 }, "image_tool_usage_mismatch"],
  ] as const) {
    const unavailable = calculateOpenAiOperationCost({ ...input, imageGeneration: { ...evidence, ...changes } });
    assert.equal(unavailable.costUsd, null);
    assert.equal(unavailable.costUnavailableReason, reason);
  }
  const noImages = calculateOpenAiOperationCost({ ...input, imageGeneration: {
    ...evidence, callCount: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0,
    textInputTokens: 0, imageInputTokens: 0, cachedTokens: 0,
    cachedTextTokens: 0, cachedImageTokens: 0,
  } });
  assert.equal(noImages.costUsd, "0.017", "the unused tool must not incur a charge");
  const closed = { model: "gpt-6.2-sol", started_at: input.startedAt,
    finished_at: "2026-11-29T21:00:03.000Z", cost_status: "calculated", cost_usd: priced.costUsd,
    cost_unavailable_reason: null, pricing_snapshot: priced.pricingSnapshot,
    pricing_version: priced.pricingVersion, pricing_effective_at: priced.pricingEffectiveAt,
    web_search_tool_version: null, web_search_price_per_call_usd: null };
  const terminal: OpenAiCostOperationTerminal = { operationId: "40000000-0000-4000-8000-000000000001",
    result: "success", finishedAt: closed.finished_at, ...input };
  assert.equal(operationFinancialTerminal(closed, terminal).costUsd, "0.021425");
  assert.throws(() => operationFinancialTerminal(closed, { ...terminal,
    imageGeneration: { ...evidence, cachedImageTokens: 30 } }), /conflict/);
}

function validateGpt62SolStandard() {
  const model = "gpt-6.2-sol";
  const startedAt = "2026-11-20T14:09:20.000Z";
  const before = "2026-11-20T14:09:19.999Z";
  const input = { ...base, model, appliedModel: model, startedAt, requestedServiceTier: "default",
    cacheWriteTokens30m: 3000, cacheWriteTokens12h: 4000, webSearchRequested: true, webSearchCallCount: 2 };
  const cases = [
    [272_000, "short", "0.5799", ["2", "0.1", "2.5", "5", "10"]],
    [272_001, "long", "1.134804", ["4", "0.2", "5", "10", "15"]],
  ] as const;
  for (const [inputTokens, band, total, rates] of cases) {
    const actual = calculateOpenAiOperationCost({ ...input, usage: { inputTokens, cachedInputTokens: 4000,
      cacheWriteTokens: 7000, outputTokens: 1000, reasoningTokens: 500, totalTokens: inputTokens + 1000 } });
    const snapshot = actual.pricingSnapshot;
    assert.equal(actual.costStatus, "calculated");
    assert.equal(actual.costUsd, total);
    assert.equal(actual.pricingVersion, "2026-11-20-gpt-6.2-sol-standard-v4");
    assert.equal(actual.pricingEffectiveAt, startedAt);
    assert.equal(snapshot?.currency, "usd");
    assert.equal(snapshot?.processing, "standard");
    assert.equal(snapshot?.contextBand, band);
    assert.equal(snapshot?.ordinaryInputTokens, inputTokens - 11_000);
    assert.deepEqual([snapshot?.inputPerMillionUsd, snapshot?.cachedInputPerMillionUsd, snapshot?.cacheWritePerMillionUsd,
      snapshot?.cacheWrite12hPerMillionUsd, snapshot?.outputPerMillionUsd], rates);
    assert.equal(actual.webSearchPricePerCallUsd, "0.01");
  }
  const plain = { ...input, cacheWriteTokens30m: 0, cacheWriteTokens12h: 0 };
  for (const [patch, reason] of [
    [{ startedAt: before }, "pricing_not_found"],
    [{ appliedServiceTier: "fast" }, "pricing_not_found"],
    [{ appliedServiceTier: "ultrafast" }, "pricing_not_found"],
    [{ appliedServiceTier: null }, "applied_service_tier_missing"],
    [{ appliedModel: "gpt-6.2-sol-2099-01-01" }, "pricing_not_found"],
    [{ usage: null }, "usage_missing"],
    [{ webSearchCallCount: null }, "web_search_usage_missing"],
    [{ usage: { ...usage, cacheWriteTokens: 1 }, cacheWriteTokens12h: null }, "cache_retention_usage_missing"],
  ] as const) {
    const actual = calculateOpenAiOperationCost({ ...plain, ...patch });
    assert.equal(actual.costUnavailableReason, reason);
    assert.equal(actual.costUsd, null);
  }
  assert.equal(openAiFinancialCoverage(model, "default", startedAt).covered, true);
  assert.equal(openAiFinancialCoverage(model, "default", before).covered, false);
  assert.equal(openAiFinancialCoverage(model, "fast", startedAt).covered, false);
  assert.deepEqual(calculateOpenAiOperationCost({ ...base, startedAt }), calculateOpenAiOperationCost(base),
    "the scoped tariff must leave existing models' prices and snapshot versions intact");
}

function validateAstraPricing() {
  const effectiveAt = "2026-12-07T15:39:15.000Z";
  const promotionEnd = "2027-03-01T08:00:00.000Z";
  const lastPromotionMoment = "2027-03-01T07:59:59.999Z";
  const cases = [
    ["gpt-6-astra", "default", effectiveAt, "2.8215", "5.59802"],
    ["gpt-6-astra", "priority", effectiveAt, "5.623", "11.17604"],
    ["gpt-6-astra", "ultrafast", effectiveAt, "16.829", "33.48812"],
    ["gpt-6.2-astra", "default", effectiveAt, "2.2596", "4.479216"],
    ["gpt-6.2-astra", "fast", effectiveAt, "4.4992", "8.938432"],
    ["gpt-6.2-astra", "ultrafast", lastPromotionMoment, "6.7388", "13.397648"],
    ["gpt-6.2-astra", "ultrafast", promotionEnd, "13.4576", "26.775296"],
  ] as const;
  for (const [model, tier, startedAt, shortCost, longCost] of cases) {
    for (const [inputTokens, band, cost] of [[272_000, "short", shortCost], [272_001, "long", longCost]] as const) {
      const result = calculateOpenAiOperationCost({
        ...base, model, appliedModel: model, appliedServiceTier: tier, startedAt,
        cacheWriteTokens30m: 3000, cacheWriteTokens12h: 4000,
        usage: { inputTokens, cachedInputTokens: 4000, cacheWriteTokens: 7000, outputTokens: 1000,
          reasoningTokens: 500, totalTokens: inputTokens + 1000 },
        webSearchRequested: true, webSearchCallCount: 2,
      });
      assert.equal(result.pricingSnapshot?.contextBand, band);
      assert.equal(result.costUsd, cost, `${model}/${tier}/${startedAt}/${band}`);
      assert.equal(result.pricingEffectiveAt, effectiveAt);
      assert.equal(result.pricingSnapshot?.effectiveUntil, startedAt === lastPromotionMoment ? promotionEnd : null);
      assert.equal(openAiFinancialCoverage(model, tier, startedAt).covered, true);
    }
  }
  for (const model of ["gpt-6-astra", "gpt-6.2-astra"]) {
    const input = { ...base, model, appliedModel: model, startedAt: effectiveAt };
    const snapshot = `${model}-2099-01-01`;
    assert.equal(calculateOpenAiOperationCost({ ...input, startedAt: "2026-12-07T15:39:14.999Z" }).costUsd, null);
    assert.equal(calculateOpenAiOperationCost({ ...input, appliedModel: snapshot }).costUsd, null);
    assert.equal(calculateOpenAiOperationCost({ ...input, appliedServiceTier: "flex" }).costUsd, null);
    const imageGeneration = openAiCostImageGenerationEvidence({
      output: [{ type: "image_generation_call" }],
    }, true, "gpt-image-2.6-sunburst");
    assert.equal(calculateOpenAiOperationCost({ ...input, imageGeneration }).costUnavailableReason, "image_tool_usage_incomplete");
  }
  assert.deepEqual(calculateOpenAiOperationCost({ ...base, startedAt: effectiveAt }), calculateOpenAiOperationCost(base));
}

async function validateTransportEvidence() {
  const resolved = await resolveOpenAiProductWorkload("communication_base_stage2_intelligence", "development");
  assert.ok(resolved.ok);
  const terminals: OpenAiCostOperationTerminal[] = [];
  const contexts: Parameters<OpenAiCostTrackingAdapter["startExecution"]>[0]["economicContext"][] = [];
  const recorder: OpenAiCostTrackingAdapter = { startExecution: async ({ economicContext }) => { contexts.push(economicContext); return true; }, startOperation: async () => true,
    finishOperation: async (terminal) => { terminals.push(terminal); }, finishExecution: async () => {} };
  for (const responseTier of ["fast", "default", null]) {
    const result: OpenAiResponsesResult<string> = await requestOpenAiResponses<string>({ apiKey: "fake-test-only-key", environment: "preview",
      configuration: { ...resolved.value, model: "gpt-6.1-terra", serviceTier: "fast" },
      request: { tools: [{ type: "web_search" }] }, parseResponse: () => ({ ok: true, value: "valid" }),
      financialContext: { universe: "client", attributionStatus: "attributed", accountId: "40000000-0000-4000-8000-000000000099" },
      executionOrigin: "runtime" }, { costRecorder: recorder, emitEvent: () => {}, nowIso: () => base.startedAt,
      fetchImpl: async () => new Response(JSON.stringify({ model: base.model, service_tier: responseTier, status: "completed",
        usage: { input_tokens: 1000, input_tokens_details: { cached_tokens: 0, cache_write_tokens: 0 },
          output_tokens: 500, total_tokens: 1500 }, output: [{ type: "web_search_call", action: { type: "search" } }] })) });
    assert.equal(result.ok, responseTier === "fast", "financial correction must preserve E21.2 compatibility behavior");
    const terminal = terminals.at(-1)!;
    assert.equal(terminal.appliedServiceTier, responseTier);
    assert.equal(terminal.requestedServiceTier, "fast");
    const calculated = calculateOpenAiOperationCost({ ...terminal, model: base.model, startedAt: base.startedAt });
    assert.equal(calculated.costUsd, responseTier === "fast" ? "0.017" : responseTier === "default" ? "0.0135" : null);
  }
  const model = "gpt-6.2-sol";
  const startedAt = "2026-11-20T14:09:20.000Z";
  const financialContext = { universe: "client", attributionStatus: "attributed",
    accountId: "40000000-0000-4000-8000-000000000099" } as const;
  const result = await requestOpenAiResponses({ apiKey: "fake-test-only-key", environment: "preview",
    // E21.2 has no explicit tier configured for this model. Standard comes from the provider response.
    configuration: { ...resolved.value, model, serviceTier: null }, request: {},
    parseResponse: () => ({ ok: true, value: "valid" }), financialContext, executionOrigin: "runtime" }, {
    costRecorder: recorder, emitEvent: () => {}, nowIso: () => startedAt,
    fetchImpl: async () => new Response(JSON.stringify({ model, service_tier: "default", status: "completed",
      usage: { input_tokens: 1000, input_tokens_details: { cached_tokens: 0, cache_write_tokens: 0 },
        output_tokens: 500, total_tokens: 1500 }, output: [] })),
  });
  assert.ok(result.ok);
  assert.deepEqual(contexts.at(-1), financialContext);
  const terminal = terminals.at(-1)!;
  const cost = operationFinancialTerminal({ model, started_at: startedAt, finished_at: null }, terminal);
  assert.equal(operationFinishRpc(terminal, cost).p_cost_usd, "0.007");
}
