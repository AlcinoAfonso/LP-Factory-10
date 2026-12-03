import "server-only";

import { z } from "zod";
import { createServiceClient } from "../../supabase/service";
import { resolveOpenAiWorkloadEnvironment } from "../observability";
import type { OpenAiTranscriptionConfiguration } from "../../openai-audio/transcriptions";
import { readCompleteOrderedPages } from "./modelCatalogAdapterCore";

const technicalId = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/);
const activeRevision = z.object({ model: technicalId, revision: z.string().regex(/^[1-9][0-9]*$/) });
const catalogEntry = z.object({ model: technicalId, available_for_selection: z.boolean(), catalog_version: z.number().int().positive() });
export type NicheTranscriptionCatalogEntry = z.output<typeof catalogEntry>;

export async function readActiveNicheTranscription(): Promise<OpenAiTranscriptionConfiguration | null> {
  const environment = resolveOpenAiWorkloadEnvironment();
  if (environment !== "preview" && environment !== "production") return null;
  try {
    // This projection is isolated from the textual resolver. Its absence before the
    // migration, and malformed or unavailable reads, all leave dictation disabled.
    const { data, error } = await createServiceClient().rpc("read_openai_active_niche_transcription_v1", {
      p_environment: environment,
    }).maybeSingle();
    const revision = activeRevision.safeParse(data);
    return !error && revision.success ? { environment, ...revision.data } : null;
  } catch {
    return null;
  }
}

export async function readNicheTranscriptionCatalog(): Promise<readonly NicheTranscriptionCatalogEntry[] | null> {
  try {
    const client = createServiceClient();
    const { data, error } = await readCompleteOrderedPages(async (from, to) => client.from("openai_model_catalog_transcription_models")
      .select("model,available_for_selection,catalog_version").order("model").range(from, to));
    const models = z.array(catalogEntry).safeParse(data);
    return !error && models.success ? models.data : null;
  } catch {
    return null;
  }
}

export async function addNicheTranscriptionCatalogModel(model: string, actorUserId: string) {
  return await createServiceClient().from("openai_model_catalog_transcription_models")
    .insert({ model, updated_by: actorUserId });
}

export async function setNicheTranscriptionCatalogAvailability(input: Readonly<{
  model: string; actorUserId: string; expectedVersion: number; available: boolean;
}>) {
  return await createServiceClient().from("openai_model_catalog_transcription_models")
    .update({ available_for_selection: input.available, catalog_version: input.expectedVersion + 1,
      updated_by: input.actorUserId, updated_at: new Date().toISOString() })
    .eq("model", input.model).eq("catalog_version", input.expectedVersion).select("model").maybeSingle();
}
