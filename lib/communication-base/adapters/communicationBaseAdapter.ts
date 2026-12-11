import "server-only";

import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import type { CommunicationSectionDefinition } from "../registry";
import type { OfficialAccountNiche } from "../../onboarding/niche-resolution/official-niche-policy";
import type { AgentBaseEnvironment } from "../config";
import { isCommunicationResourcesEnabled, isE1011PassageEnabled } from "../config";
import type {
  CommunicationBase,
  CommunicationBaseResult,
  CommunicationSection,
  CommunicationSectionValue,
} from "../contracts";
import { selectPendingSetupBusinessContext, selectPendingSetupInitialContext, type PendingSetupInitialContext } from "../pending-setup-import";
import {
  parseStoredSections,
  projectCommunicationBase,
  withSection,
  withGeneratedIntelligence,
} from "../policy";

const COLUMNS = "account_id,sections_json,version,created_at,updated_at";

type BaseRow = Readonly<{
  account_id: string;
  sections_json: unknown;
  version: number;
  created_at: string;
  updated_at: string;
}>;

function projectBaseRow(row: BaseRow, definitions?: readonly CommunicationSectionDefinition[]): CommunicationBase | null {
  return projectCommunicationBase(row, definitions, isCommunicationResourcesEnabled());
}

export async function readCommunicationBase(
  accountId: string,
  definitions?: readonly CommunicationSectionDefinition[],
): Promise<CommunicationBaseResult<CommunicationBase | null>> {
  if (!accountId) return { ok: false, error: "invalid" };
  try {
    const client = await createClient();
    const { data, error } = await client
      .from("account_communication_bases")
      .select(COLUMNS)
      .eq("account_id", accountId)
      .limit(1)
      .maybeSingle();
    if (error) return { ok: false, error: "read_failed" };
    if (!data) return { ok: true, value: null };
    const base = projectBaseRow(data as BaseRow, definitions);
    return base ? { ok: true, value: base } : { ok: false, error: "read_failed" };
  } catch {
    return { ok: false, error: "read_failed" };
  }
}

// Niche definition is available without entitlement. This server-only consumer receives
// only confirmed classification context; direct Base reads retain their authenticated RLS.
export async function readBusinessContextForNiche(input: Readonly<{ accountId: string; actorUserId: string }>):
  Promise<CommunicationBaseResult<Readonly<Record<string, string>>>> {
  if (!input.accountId || !input.actorUserId) return { ok: false, error: "invalid" };
  try {
    const service = createServiceClient();
    const { data: member, error: memberError } = await service.from("account_users")
      .select("account_id,accounts!inner(status)").eq("account_id", input.accountId).eq("user_id", input.actorUserId)
      .eq("status", "active").in("role", ["owner", "admin", "editor"]).eq("accounts.status", "active").maybeSingle();
    if (memberError) return { ok: false, error: "read_failed" };
    if (!member) return { ok: false, error: "forbidden" };
    const keys = ["business_name", "business_context", "offers", "preferences"] as const;
    const { data, error } = await service.from("account_communication_bases")
      .select(keys.map(key => key + ":sections_json->" + key).join(","))
      .eq("account_id", input.accountId).maybeSingle();
    if (error) return { ok: false, error: "read_failed" };
    if (data !== null && (typeof data !== "object" || Array.isArray(data))) return { ok: false, error: "read_failed" };
    const row = data as unknown as Record<string, unknown> | null;
    const value: Record<string, string> = {};
    for (const key of keys) {
      const stored = row?.[key];
      if (stored === null || stored === undefined) continue;
      if (typeof stored !== "object" || Array.isArray(stored)) return { ok: false, error: "read_failed" };
      const section = stored as Record<string, unknown>;
      if (!["user_confirmed", "pending_setup_confirmed"].includes(String(section.origin))) continue;
      if (section.format !== "text" || typeof section.value !== "string") return { ok: false, error: "read_failed" };
      value[key] = section.value;
    }
    return { ok: true, value };
  } catch { return { ok: false, error: "read_failed" }; }
}

// Presentation only: the caller has already authorized an active account and member.
export async function readCompletedPendingSetupName(accountId: string): Promise<string | null> {
  if (!isE1011PassageEnabled()) return null;
  const { data, error } = await createServiceClient().from("account_pending_setup_conversations")
    .select("business_display_name").eq("account_id", accountId).eq("stage", "completed")
    .not("business_display_name", "is", null).order("completed_at", { ascending: false }).order("id", { ascending: false }).limit(1).maybeSingle();
  return error ? null : (data as { business_display_name: string } | null)?.business_display_name ?? null;
}

export async function readPendingSetupBusinessContext(
  accountId: string,
): Promise<CommunicationBaseResult<string | null>> {
  if (!accountId) return { ok: false, error: "invalid" };
  try {
    const { data, error } = await createServiceClient()
      .from("account_pending_setup_conversations")
      .select("business_context_text,stage,completed_at")
      .eq("account_id", accountId)
      .eq("stage", "completed")
      .not("completed_at", "is", null)
      .limit(2);
    if (error) return { ok: false, error: "read_failed" };
    return { ok: true, value: selectPendingSetupBusinessContext(data) };
  } catch {
    return { ok: false, error: "read_failed" };
  }
}

export async function readPendingSetupInitialContext(
  accountId: string,
): Promise<CommunicationBaseResult<PendingSetupInitialContext | null>> {
  if (!accountId) return { ok: false, error: "invalid" };
  if (!isE1011PassageEnabled()) {
    const legacy = await readPendingSetupBusinessContext(accountId);
    return legacy.ok
      ? { ok: true, value: legacy.value ? { businessName: null, businessContext: legacy.value } : null }
      : legacy;
  }
  try {
    const { data, error } = await createServiceClient()
      .from("account_pending_setup_conversations")
      .select("business_display_name,business_context_text,stage,completed_at")
      .eq("account_id", accountId)
      .eq("stage", "completed")
      .not("completed_at", "is", null)
      .limit(2);
    if (error) return { ok: false, error: "read_failed" };
    return { ok: true, value: selectPendingSetupInitialContext(data) };
  } catch {
    return { ok: false, error: "read_failed" };
  }
}

export async function createCommunicationBase(
  accountId: string,
  initialSections: Record<string, unknown> = {},
): Promise<CommunicationBaseResult<CommunicationBase>> {
  if (!accountId || !parseStoredSections(initialSections)) {
    return { ok: false, error: "invalid" };
  }
  try {
    const service = createServiceClient();
    const { data, error } = await service
      .from("account_communication_bases")
      .insert({ account_id: accountId, sections_json: initialSections })
      .select(COLUMNS)
      .single();
    if (error) {
      if (error.code === "23505") {
        const latest = await readWithService(accountId);
        return latest ?? { ok: false, error: "read_failed" };
      }
      return { ok: false, error: "write_failed" };
    }
    const base = projectBaseRow(data as BaseRow);
    return base ? { ok: true, value: base } : { ok: false, error: "read_failed" };
  } catch {
    return { ok: false, error: "write_failed" };
  }
}

export async function saveCommunicationSection(input: Readonly<{
  accountId: string;
  key: string;
  value: CommunicationSectionValue;
  expectedVersion: number;
  origin: CommunicationSection["origin"];
  definitions?: readonly CommunicationSectionDefinition[];
  facts?: unknown;
  formatting?: unknown;
}>): Promise<CommunicationBaseResult<CommunicationBase>> {
  if (!input.accountId || !Number.isInteger(input.expectedVersion) || input.expectedVersion <= 0) {
    return { ok: false, error: "invalid" };
  }
  try {
    const service = createServiceClient();
    const { data: current, error: readError } = await service
      .from("account_communication_bases")
      .select(COLUMNS)
      .eq("account_id", input.accountId)
      .limit(1)
      .maybeSingle();
    if (readError) return { ok: false, error: "read_failed" };
    if (!current || current.version !== input.expectedVersion) {
      return { ok: false, error: "conflict" };
    }
    const sections = parseStoredSections(current.sections_json, input.definitions);
    if (!sections) return { ok: false, error: "read_failed" };
    const next = withSection(sections, input.key, input.value, input.origin, input.definitions, input.facts, input.formatting);
    if (!next) return { ok: false, error: "invalid" };

    const { data, error } = await service
      .from("account_communication_bases")
      .update({
        sections_json: next,
        version: input.expectedVersion + 1,
        updated_at: new Date().toISOString(),
      })
      .eq("account_id", input.accountId)
      .eq("version", input.expectedVersion)
      .maxAffected(1)
      .select(COLUMNS)
      .maybeSingle();
    if (error) return { ok: false, error: "write_failed" };
    if (!data) return { ok: false, error: "conflict" };
    const base = projectBaseRow(data as BaseRow, input.definitions);
    return base ? { ok: true, value: base } : { ok: false, error: "read_failed" };
  } catch {
    return { ok: false, error: "write_failed" };
  }
}

type GeneratedIntelligenceSave =
  | { ok: true; replayed: boolean }
  | { ok: false; error: "conflict" | "invalid" | "no_receipt" | "unconfirmed"; terminalGenerationFailure?: boolean };

export async function saveGeneratedIntelligence(input: Readonly<{
  accountId: string; expectedVersion: number; generationId: string; environment: AgentBaseEnvironment;
  requestDigest: string; catalogState: string;
  replacement: Readonly<{
    definitions: readonly CommunicationSectionDefinition[];
    sections: readonly Readonly<{ key: string; value: CommunicationSectionValue }>[];
    niche: OfficialAccountNiche;
  }> | null;
}>): Promise<GeneratedIntelligenceSave> {
  try {
    const service = createServiceClient();
    const replacement = input.replacement;
    let generatedSections = null;
    let validationFailed = false;
    if (replacement) {
      const { data: current, error } = await service.from("account_communication_bases")
        .select(COLUMNS).eq("account_id", input.accountId).limit(1).maybeSingle();
      const stored = !error && current && parseStoredSections(current.sections_json, replacement.definitions);
      const next = stored && withGeneratedIntelligence(stored, replacement.sections, replacement.definitions);
      if (next) {
        generatedSections = Object.fromEntries(replacement.sections.map(section => [section.key, next[section.key]]));
      } else {
        validationFailed = true;
      }
    }

    const niche = replacement?.niche;
    const { data, error } = await service.rpc("commit_generated_communication_intelligence_v2", {
      p_account_id: input.accountId, p_expected_version: input.expectedVersion,
      p_expected_catalog: JSON.parse(input.catalogState),
      p_expected_niche: niche ? {
        name: niche.name, textRevision: niche.textRevision, taxonId: niche.taxonId, legacyUpdatedAt: niche.legacyUpdatedAt,
      } : null,
      p_generated_sections: generatedSections,
      p_generation_id: input.generationId, p_environment: input.environment, p_request_digest: input.requestDigest,
    });
    if (error?.code === "40001" && error.message.startsWith("generation_")) {
      return { ok: false, error: "conflict", terminalGenerationFailure: error.message === "generation_base_changed" };
    }
    if (error?.code === "22023") {
      return { ok: false, error: "invalid", terminalGenerationFailure: error.message === "invalid_generation_sections" };
    }
    if (!error && (data === "saved" || data === "replayed")) return { ok: true, replayed: data === "replayed" };
    if (!error && data === "no_receipt" && !validationFailed) return { ok: false, error: "no_receipt" };
    return { ok: false, error: "unconfirmed" };
  } catch { return { ok: false, error: "unconfirmed" }; }
}

async function readWithService(
  accountId: string,
): Promise<CommunicationBaseResult<CommunicationBase> | null> {
  const { data, error } = await createServiceClient()
    .from("account_communication_bases")
    .select(COLUMNS)
    .eq("account_id", accountId)
    .limit(1)
    .maybeSingle();
  if (error || !data) return null;
  const base = projectBaseRow(data as BaseRow);
  return base ? { ok: true, value: base } : null;
}
