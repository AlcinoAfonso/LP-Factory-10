import "server-only";

import { z } from "zod";
import { creativeAgentSessionId } from "./creative-webhook";

export { creativeAgentSessionId };
const providerId = z.string().regex(/^[A-Za-z0-9_-]+$/).max(128);

const requiredAction = z.looseObject({ type: z.string() });
export const creativeAgentFunctionCall = z.object({
  type: z.literal("function_call"), call_id: providerId, turn_id: providerId,
  name: z.string(), arguments: z.unknown(),
});
const session = z.object({
  id: creativeAgentSessionId,
  status: z.enum(["idle", "in_progress", "requires_action", "failed", "paused"]),
  metadata: z.record(z.string(), z.string()),
  environment: z.object({ id: providerId, type: z.literal("openai_hosted") }).nullish(),
  agent: z.object({ model: z.string(), reasoning: z.object({ effort: z.string() }), service_tier: z.string() }),
  required_actions: z.array(requiredAction),
  usage: z.looseObject({}).nullable(),
});
export type CreativeAgentSession = z.infer<typeof session>;

export const creativeAgentTurn = z.object({
  id: providerId, session_id: creativeAgentSessionId,
  status: z.enum(["queued", "in_progress", "waiting", "completed", "failed", "cancelled"]),
  completed_at: z.int().nonnegative().max(253_402_300_799).nullable(),
  usage: z.looseObject({}).nullable(),
});

const artifact = z.object({ id: providerId, path: z.string(), turn_id: providerId, size_bytes: z.int().nonnegative() });
export type CreativeAgentArtifact = z.infer<typeof artifact>;
const artifactPage = z.object({ data: z.array(artifact), has_more: z.boolean(), last_id: providerId.nullable() });
const itemPage = z.object({
  data: z.array(z.looseObject({ type: z.string(), turn_id: providerId.nullish() })),
  has_more: z.boolean(), last_id: providerId.nullable(),
});
const filesPrefix = "/workspace/outputs/";

export class CreativeAgentHttpError extends Error {
  constructor(readonly status: number) {
    super("landing_page_agents_provider_request_failed");
  }
}

export async function creativeAgentRequest(apiKey: string, path: string, body?: unknown, idempotencyKey?: string) {
  const response = await fetch(`https://api.openai.com/v1/${path}`, {
    method: body === undefined ? "GET" : "POST",
    redirect: "error", cache: "no-store", signal: AbortSignal.timeout(90_000),
    headers: {
      Authorization: `Bearer ${apiKey}`, "OpenAI-Beta": "agents=v1", "Content-Type": "application/json",
      ...(idempotencyKey && { "Idempotency-Key": idempotencyKey }),
    },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  if (!response.ok) throw new CreativeAgentHttpError(response.status);
  return response;
}

export async function readCreativeAgentSession(apiKey: string, id: string) {
  const result = session.parse(await (await creativeAgentRequest(apiKey, `agents/sessions/${creativeAgentSessionId.parse(id)}`)).json());
  if (result.id !== id) throw new Error("landing_page_agents_session_mismatch");
  return result;
}

export async function readCreativeAgentTurns(apiKey: string, sessionId: string) {
  const response = await creativeAgentRequest(apiKey, `agents/sessions/${sessionId}/turns?limit=10&order=desc`);
  return z.object({ data: z.array(creativeAgentTurn), has_more: z.boolean() }).parse(await response.json());
}

export async function readCreativeAgentItems(apiKey: string, sessionId: string) {
  const items: z.infer<typeof itemPage>["data"] = [];
  const seen = new Set<string>();
  let query = "limit=100";
  for (;;) {
    const response = await creativeAgentRequest(apiKey, `agents/sessions/${sessionId}/items?${query}`);
    const page = itemPage.parse(await response.json());
    items.push(...page.data);
    if (!page.has_more) return items;
    if (!page.last_id || seen.has(page.last_id) || seen.size >= 20) throw new Error("landing_page_agents_items_pagination");
    seen.add(page.last_id);
    query = `limit=100&after=${page.last_id}`;
  }
}

export async function listCreativeAgentArtifacts(apiKey: string, sessionId: string, turnId: string) {
  const files: CreativeAgentArtifact[] = [];
  const seen = new Set<string>();
  let query = "limit=100";
  for (;;) {
    const response = await creativeAgentRequest(apiKey, `agents/sessions/${sessionId}/artifacts?${query}`);
    const page = artifactPage.parse(await response.json());
    files.push(...page.data.filter((file) => file.turn_id === turnId && file.path.startsWith(filesPrefix)));
    if (files.length > 50) throw new Error("landing_page_agents_artifact_limit");
    if (!page.has_more) return files;
    if (!page.last_id || seen.has(page.last_id) || seen.size >= 10) throw new Error("landing_page_agents_artifact_pagination");
    seen.add(page.last_id);
    query = `limit=100&after=${page.last_id}`;
  }
}

export async function readCreativeAgentArtifact(apiKey: string, sessionId: string, file: CreativeAgentArtifact) {
  if (file.size_bytes > 5 * 1024 * 1024) throw new Error("landing_page_agents_artifact_limit");
  const response = await creativeAgentRequest(apiKey, `agents/sessions/${sessionId}/artifacts/${file.id}/content`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength !== file.size_bytes) throw new Error("landing_page_agents_artifact_incomplete");
  return bytes;
}
