import type { DialogueListResult } from "./dialogue-costs";
import { OPENAI_RETIRED_COST_WORKLOAD_IDS } from "./active-contracts";
import type {
  OpenAiActiveCostFilters,
  OpenAiActiveCostReadModel,
  OpenAiActiveCostReadResult,
} from "./active-contracts";
import {
  openAiOperationalWorkloadIds,
  openAiProductWorkloadIds,
} from "../openai-workloads";
import type {
  OpenAiCostsPeriod,
  OpenAiLpCostReadModel,
  OpenAiLpCostReadResult,
  OpenAiOfficialCostsReadResult,
} from "./contracts";
import { filterOpenAiActiveCosts } from "./adapters/activeCostReadModelAdapterCore";
import type { ProductLifetimeCost } from "./occurrence-period";
import {
  decimalFromNonNegativeString,
  formatDecimal,
  subtractDecimal,
} from "./decimal";
import {
  buildOpenAiEconomicHierarchy,
  type OpenAiEconomicHierarchy,
} from "./economic-hierarchy";

const MAX_CUSTOM_PERIOD_DAYS = 180;
const OPENAI_COST_WORKLOAD_IDS = [
  ...openAiProductWorkloadIds,
  ...openAiOperationalWorkloadIds,
  ...OPENAI_RETIRED_COST_WORKLOAD_IDS,
  "landing_page_creative",
] as const;

export type OpenAiCostsPeriodSelection = Readonly<{
  mode: "current_month" | "custom";
  startDate: string;
  endDate: string;
  period: OpenAiCostsPeriod;
  provisional: boolean;
}>;

export type OpenAiCostsDashboard = Readonly<{
  selection: OpenAiCostsPeriodSelection;
  officialTotalUsd: string;
  officialUpdatedAt: string;
  internal: OpenAiLpCostReadModel | null;
  internalErrorCode: string | null;
  reconciliationUsd: string | null;
  reconciliationAnomalous: boolean;
}>;

export type OpenAiCostsFinancialComposition = Readonly<{
  selection: OpenAiCostsPeriodSelection;
  officialTotalUsd: string | null;
  officialUpdatedAt: string | null;
  officialErrorCode: string | null;
  active: OpenAiActiveCostReadModel | null;
  activeErrorCode: string | null;
  filteredActive: OpenAiActiveCostReadModel | null;
  productLifetime?: ProductLifetimeCost | null;
  activeFilters: OpenAiActiveCostFilters;
  dialogues: DialogueListResult | null;
  legacy: OpenAiLpCostReadModel | null;
  legacyErrorCode: string | null;
  economicHierarchy: OpenAiEconomicHierarchy | null;
  globalReconciliationUsd: string | null;
  globalReconciliationAnomalous: boolean;
}>;

export function parseOpenAiCostsPeriodSelection(
  input: Readonly<{
    mode: unknown;
    startDate: unknown;
    endDate: unknown;
  }>,
  now = new Date(),
): OpenAiCostsPeriodSelection | null {
  if (Number.isNaN(now.getTime())) return null;
  const nowSeconds = Math.floor(now.getTime() / 1_000);
  const today = utcDate(now);
  const mode = input.mode === "current_month"
    ? "current_month"
    : input.mode === "custom"
      ? "custom"
      : null;
  if (!mode) return null;

  const startDate = mode === "current_month"
    ? `${today.slice(0, 7)}-01`
    : validDateText(input.startDate);
  const endDate = mode === "current_month" ? today : validDateText(input.endDate);
  if (!startDate || !endDate || endDate < startDate) return null;

  const startTime = utcDateStartSeconds(startDate);
  const endExclusive = utcDateStartSeconds(nextDate(endDate));
  const endTime = Math.min(endExclusive, nowSeconds);
  if (
    !Number.isSafeInteger(startTime) ||
    !Number.isSafeInteger(endTime) ||
    endTime <= startTime ||
    endTime - startTime > MAX_CUSTOM_PERIOD_DAYS * 86_400
  ) {
    return null;
  }

  return {
    mode,
    startDate,
    endDate,
    period: { startTime, endTime },
    provisional: endExclusive > nowSeconds,
  };
}

export function buildOpenAiCostsDashboard(input: Readonly<{
  selection: OpenAiCostsPeriodSelection;
  official: OpenAiOfficialCostsReadResult;
  internal: OpenAiLpCostReadResult;
}>): OpenAiCostsDashboard | null {
  if (!input.official.ok) return null;
  const official = decimalFromNonNegativeString(input.official.value.totalUsd);
  if (!official) return null;
  if (!input.internal.ok) {
    return {
      selection: input.selection,
      officialTotalUsd: input.official.value.totalUsd,
      officialUpdatedAt: input.official.value.fetchedAt,
      internal: null,
      internalErrorCode: input.internal.error.code,
      reconciliationUsd: null,
      reconciliationAnomalous: false,
    };
  }
  const internal = decimalFromNonNegativeString(input.internal.value.totalUsd);
  if (!internal) return null;
  const reconciliation = subtractDecimal(official, internal);
  return {
    selection: input.selection,
    officialTotalUsd: input.official.value.totalUsd,
    officialUpdatedAt: input.official.value.fetchedAt,
    internal: input.internal.value,
    internalErrorCode: null,
    reconciliationUsd: formatDecimal(reconciliation),
    reconciliationAnomalous: reconciliation.coefficient < 0n,
  };
}

export function buildOpenAiCostsFinancialComposition(input: Readonly<{
  selection: OpenAiCostsPeriodSelection;
  official: OpenAiOfficialCostsReadResult;
  active: OpenAiActiveCostReadResult;
  legacy: OpenAiLpCostReadResult;
  activeFilters?: OpenAiActiveCostFilters;
  dialogues?: DialogueListResult | null;
  productLifetime?: ProductLifetimeCost | null;
}>): OpenAiCostsFinancialComposition {
  const official = input.official.ok ? input.official.value : null;
  const officialTotal = decimalFromNonNegativeString(official?.totalUsd);
  const activeTotal = decimalFromNonNegativeString(input.active.ok ? input.active.value.totalCalculatedUsd : null);
  const legacyTotal = decimalFromNonNegativeString(input.legacy.ok ? input.legacy.value.totalUsd : null);
  const activeFilters = Object.freeze({ ...(input.activeFilters ?? {}) });
  const active = input.active.ok && activeTotal ? input.active.value : null;
  const legacy = input.legacy.ok && legacyTotal ? input.legacy.value : null;
  const reconciliation = officialTotal && activeTotal && legacyTotal
    ? subtractDecimal(subtractDecimal(officialTotal, activeTotal), legacyTotal)
    : null;
  return Object.freeze({
    selection: input.selection,
    officialTotalUsd: officialTotal && official ? official.totalUsd : null,
    officialUpdatedAt: officialTotal && official ? official.fetchedAt : null,
    officialErrorCode: input.official.ok ? officialTotal ? null : "INVALID_RESPONSE" : input.official.error.code,
    active,
    activeErrorCode: input.active.ok ? active ? null : "INVALID_RESPONSE" : input.active.error.code,
    filteredActive: active ? filterOpenAiActiveCosts(active, activeFilters) : null,
    productLifetime: input.productLifetime ?? null,
    activeFilters,
    dialogues: input.dialogues ?? null,
    legacy,
    legacyErrorCode: input.legacy.ok ? legacy ? null : "INVALID_RESPONSE" : input.legacy.error.code,
    economicHierarchy: active || legacy
      ? buildOpenAiEconomicHierarchy(active, legacy)
      : null,
    globalReconciliationUsd: reconciliation ? formatDecimal(reconciliation) : null,
    globalReconciliationAnomalous: reconciliation !== null && reconciliation.coefficient < 0n,
  });
}

export function parseOpenAiActiveCostFilters(input: Readonly<{
  universe: unknown;
  accountId: unknown;
  workload: unknown;
  product?: unknown;
}>): OpenAiActiveCostFilters | null {
  const universe = input.universe === "" || input.universe === null
    ? null
    : input.universe === "lp_factory" || input.universe === "client"
      ? input.universe
      : undefined;
  const accountId = input.accountId === "" || input.accountId === null
    ? null
    : typeof input.accountId === "string" && isUuid(input.accountId)
      ? input.accountId.toLowerCase()
      : undefined;
  const workload = input.workload === "" || input.workload === null
    ? null
    : typeof input.workload === "string" &&
        (OPENAI_COST_WORKLOAD_IDS as readonly string[]).includes(input.workload)
      ? input.workload as OpenAiActiveCostFilters["workload"]
      : undefined;
  const product = input.product === "" || input.product == null ? null : input.product;
  if (product !== null && product !== "communication_base" && product !== "landing_page" && product !== "unlinked") return null;
  if (universe === undefined || accountId === undefined || workload === undefined) return null;
  if (universe === "lp_factory" && accountId !== null) return null;
  return Object.freeze({ universe, accountId, workload, ...(product !== null && { product }) });
}

export function defaultOpenAiCostsDates(now = new Date()) {
  const today = utcDate(now);
  return { startDate: `${today.slice(0, 7)}-01`, endDate: today };
}

function utcDate(value: Date) {
  return value.toISOString().slice(0, 10);
}

function validDateText(value: unknown) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return parsed.getUTCFullYear() === year &&
      parsed.getUTCMonth() === month - 1 &&
      parsed.getUTCDate() === day
    ? value
    : null;
}

function utcDateStartSeconds(value: string) {
  const [year, month, day] = value.split("-").map(Number);
  return Math.floor(Date.UTC(year, month - 1, day) / 1_000);
}

function nextDate(value: string) {
  const [year, month, day] = value.split("-").map(Number);
  const next = new Date(Date.UTC(year, month - 1, day + 1));
  return [
    next.getUTCFullYear(),
    String(next.getUTCMonth() + 1).padStart(2, "0"),
    String(next.getUTCDate()).padStart(2, "0"),
  ].join("-");
}

function isUuid(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}
