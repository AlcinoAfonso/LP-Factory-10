import "server-only";

import { z } from "zod";
import type { createServiceClient } from "../supabase/service";
import { openAiReasoningEfforts, openAiWorkloadFailureCategories } from "../openai-workloads/contracts";
import type { CreativeBackgroundTerminal } from "./creative-background-finance";
import { creativeDeliverySchema } from "./creative-dialogue-persistence";
import { creativeInputSnapshot, type CreativeInputSnapshot } from "./creative-input";
import { creativeAgentSessionId, creativeResponseId } from "./creative-webhook";

type Client = ReturnType<typeof createServiceClient>;
const environments = ["production", "preview", "development"] as const;
export type CreativeBackgroundEnvironment = (typeof environments)[number];
export type CreativeBackgroundKey = { id: string; accountId?: string; landingPageId?: string } | { responseId: string };

export const creativeBackgroundConfiguration = z.object({
  model: z.string().min(1), imageModel: z.string().min(1),
  reasoningEffort: z.enum(openAiReasoningEfforts), serviceTier: z.enum(["default", "fast", "ultrafast"]),
  source: z.enum(["repo_catalog", "supabase_operational"]), revision: z.string().min(1),
  promptVersion: z.string().min(1),
  transport: z.literal("agents").optional(),
});
export type CreativeBackgroundConfiguration = z.infer<typeof creativeBackgroundConfiguration>;

// Only this server-side path writes the allowlisted terminal evidence.
const terminalSchema = z.looseObject({
  result: z.enum(["success", "failure"]), finishedAt: z.iso.datetime(),
  failureCategory: z.enum(openAiWorkloadFailureCategories).nullish(),
});

const runSchema = z.object({
  account_id: z.uuid(), landing_page_identity_id: z.uuid(),
  creative_generation_id: z.uuid(), creative_environment: z.enum(environments),
  creative_approved_message_id: z.uuid().nullable(), creative_approved_by: z.uuid(), creative_approved_at: z.string(),
  creative_niche_description: z.string(),
  creative_generation_state: z.enum(["generating", "saving", "saved", "failed", "uncertain"]),
  creative_generation_started_at: z.string().nullable(), creative_occurrence_closed: z.boolean(),
  creative_delivery: creativeDeliverySchema.nullable(),
  creative_response_id: z.union([creativeResponseId, creativeAgentSessionId]).nullable(),
  creative_background_configuration: creativeBackgroundConfiguration,
  creative_background_terminal: terminalSchema.nullable(),
  creative_input_snapshot: creativeInputSnapshot.nullish(),
}).refine((row) => {
  if (row.creative_background_configuration.transport === "agents") {
    return row.creative_environment === "production" &&
      (row.creative_response_id === null || creativeAgentSessionId.safeParse(row.creative_response_id).success);
  }
  return row.creative_response_id === null || creativeResponseId.safeParse(row.creative_response_id).success;
});

export async function readCreativeBackground(
  client: Client, environment: CreativeBackgroundEnvironment, key: CreativeBackgroundKey,
) {
  const columns = "account_id,landing_page_identity_id,creative_generation_id,creative_environment,creative_approved_message_id,creative_approved_by,creative_approved_at,creative_niche_description,creative_generation_state,creative_generation_started_at,creative_occurrence_closed,creative_delivery,creative_response_id,creative_background_configuration,creative_background_terminal";
  function read(includeInput: boolean) {
    let query = client.from("account_dialogues").select(includeInput ? `${columns},creative_input_snapshot` : columns)
      .eq("origin", "landing_page_creative").eq("creative_environment", environment).not("creative_background_configuration", "is", null);
    if ("responseId" in key) {
      query = query.eq("creative_response_id", key.responseId);
    } else {
      query = query.eq("creative_generation_id", key.id);
      if (key.accountId) query = query.eq("account_id", key.accountId);
      if (key.landingPageId) query = query.eq("landing_page_identity_id", key.landingPageId);
    }
    return query.maybeSingle();
  }
  let { data, error } = await read(true);
  if (error?.code === "42703" || error?.code === "PGRST204") ({ data, error } = await read(false));
  if (error) throw new Error("landing_page_background_read_failed");
  if (!data) return null;
  const row = runSchema.parse(data);
  return {
    id: row.creative_generation_id, accountId: row.account_id, landingPageId: row.landing_page_identity_id,
    environment: row.creative_environment, niche: row.creative_niche_description,
    approval: {
      messageId: row.creative_approved_message_id, actorId: row.creative_approved_by, at: row.creative_approved_at,
    },
    state: row.creative_generation_state, startedAt: row.creative_generation_started_at,
    delivery: row.creative_delivery, occurrenceClosed: row.creative_occurrence_closed,
    responseId: row.creative_response_id, configuration: row.creative_background_configuration,
    terminal: row.creative_background_terminal as CreativeBackgroundTerminal | null,
    snapshot: row.creative_input_snapshot ?? null,
  };
}

export type CreativeBackgroundRun = NonNullable<Awaited<ReturnType<typeof readCreativeBackground>>>;

export async function claimCreativeBrief(
  client: Client, accountId: string, landingPageId: string, actorId: string, generationId: string,
  environment: CreativeBackgroundEnvironment, configuration: CreativeBackgroundConfiguration, snapshot: CreativeInputSnapshot,
) {
  const { data, error } = await client.rpc("claim_landing_page_creative_brief_v1", {
    p_account_id: accountId, p_landing_page_id: landingPageId, p_actor_id: actorId,
    p_generation_id: generationId, p_environment: environment, p_configuration: configuration, p_snapshot: snapshot,
  });
  if (error || typeof data !== "boolean") throw new Error("landing_page_background_claim_failed");
  return data;
}

type RunPatch = Partial<{
  creative_response_id: string;
  creative_background_terminal: CreativeBackgroundTerminal;
  creative_generation_state: CreativeBackgroundRun["state"];
  creative_generation_started_at: string | null;
  creative_delivery: CreativeBackgroundRun["delivery"];
  creative_occurrence_closed: true;
}>;

export async function updateCreativeBackground(client: Client, run: CreativeBackgroundRun, patch: RunPatch) {
  let query = client.from("account_dialogues").update(patch).eq("origin", "landing_page_creative")
    .eq("account_id", run.accountId).eq("landing_page_identity_id", run.landingPageId)
    .eq("creative_generation_id", run.id).eq("creative_environment", run.environment)
    .eq("creative_generation_state", run.state).eq("creative_occurrence_closed", run.occurrenceClosed);
  query = run.responseId ? query.eq("creative_response_id", run.responseId) : query.is("creative_response_id", null);
  if (!run.terminal) query = query.is("creative_background_terminal", null);
  const { data, error } = await query.select("id").maybeSingle();
  if (error) throw new Error("landing_page_background_update_failed");
  return data !== null;
}
