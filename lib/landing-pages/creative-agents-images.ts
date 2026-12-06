import "server-only";

import { createHash } from "node:crypto";
import { z } from "zod";
import { CREDENTIAL_PATTERN } from "../communication-base/ai-core";
import { imageExtension } from "../communication-base/materials";
import { openAiCostImageGenerationEvidence, openAiCostRecorder, type OpenAiCostOperationTerminal } from "../openai-costs";
import { activeCostTrackingAdapter } from "../openai-costs/adapters/activeCostTrackingAdapter";
import { CreativeAgentHttpError, creativeAgentFunctionCall, creativeAgentRequest, readCreativeAgentSession, type CreativeAgentSession } from "./creative-agents-api";
import { updateCreativeBackground, type CreativeBackgroundRun } from "./creative-background-persistence";
import { readFrozenCreativeImage } from "./creative-input";
import { authorizeReservedLandingPageWrite, landingPageGenerationStorage } from "./persistence";
import type { createServiceClient } from "../supabase/service";

const imageArguments = z.strictObject({
  prompt: z.string().trim().min(1).max(8_000),
  sources: z.array(z.string().max(128)).max(4),
});
export const creativeAgentImageTool = {
  type: "function", name: "create_landing_page_image",
  description: "Cria uma imagem para a landing page, ou edita imagens pelos caminhos relativos fornecidos na Base ou retornados por esta ferramenta. Use sources vazio para criar. A saída informa o caminho local reservado do PNG.",
  parameters: z.toJSONSchema(imageArguments, { target: "draft-7" }),
  strict: true,
};
delete creativeAgentImageTool.parameters.$schema;

type Client = ReturnType<typeof createServiceClient>;
type GenerationStorage = ReturnType<typeof landingPageGenerationStorage>;
type ImageResult = { png: string | null; terminal: OpenAiCostOperationTerminal };
const imagePath = /^assets\/generated\/([a-f0-9]{64})\.png$/;
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder("utf-8", { fatal: true });
const imageResponse = z.object({
  data: z.tuple([z.object({ b64_json: z.string().max(6_990_508) })]),
  usage: z.looseObject({}).nullish(),
});

export async function creativeAgentStorage(client: Client, run: CreativeBackgroundRun) {
  const writer = await authorizeReservedLandingPageWrite(run.accountId, run.approval.actorId, client);
  return landingPageGenerationStorage(writer, run.landingPageId, run.id);
}

export function creativeAgentCallKey(run: CreativeBackgroundRun, turnId: string, callId: string) {
  return createHash("sha256").update(JSON.stringify([run.id, turnId, callId])).digest("hex");
}

export function creativeAgentOperation(key: string) {
  const operationId = `${key.slice(0, 8)}-${key.slice(8, 12)}-8${key.slice(13, 16)}-8${key.slice(17, 20)}-${key.slice(20, 32)}`;
  const sequence = 2 + (Number.parseInt(key.slice(32, 40), 16) % 2_147_483_645);
  return { operationId, sequence };
}

export async function reserveCreativeAgentCall(storage: GenerationStorage, key: string, startedAt: string) {
  return storage.write(key + ".json", textEncoder.encode(JSON.stringify({ startedAt })), "application/json");
}

export async function creativeAgentCallStartedAt(storage: GenerationStorage, key: string) {
  const existing = await storage.read(key + ".json");
  if (existing) return z.object({ startedAt: z.iso.datetime() }).parse(JSON.parse(textDecoder.decode(existing))).startedAt;
  const startedAt = new Date().toISOString();
  if (await reserveCreativeAgentCall(storage, key, startedAt)) return startedAt;
  const winner = await storage.read(key + ".json");
  return winner ? z.object({ startedAt: z.iso.datetime() }).parse(JSON.parse(textDecoder.decode(winner))).startedAt : null;
}

export function creativeAgentAttemptKey(key: string) {
  return createHash("sha256").update(key + ":attempt").digest("hex");
}

export async function readCreativeAgentImageResult(storage: GenerationStorage, key: string) {
  const bytes = await storage.read(imageResultKey(key));
  if (!bytes) return null;
  const result = JSON.parse(textDecoder.decode(bytes)) as ImageResult;
  if (result.terminal.operationId !== creativeAgentOperation(key).operationId) {
    throw new Error("landing_page_agents_image_result_invalid");
  }
  return result;
}

export async function readCreativeAgentImage(storage: GenerationStorage, path: string) {
  const match = imagePath.exec(path);
  if (!match) return null;
  const result = await readCreativeAgentImageResult(storage, match[1]);
  if (!result?.png) return null;
  const data = Buffer.from(result.png, "base64");
  if (imageExtension(data, "image/png") !== "png") throw new Error("landing_page_agents_image_result_invalid");
  return { path, contentType: "image/png", data };
}

function imageResultKey(key: string) {
  return createHash("sha256").update(key + ":result").digest("hex") + ".json";
}

async function requestImage(apiKey: string, model: string, prompt: string, sources: readonly {
  path: string; contentType: string; data: Uint8Array;
}[]) {
  const headers: Record<string, string> = { Authorization: `Bearer ${apiKey}` };
  let body: string | FormData;
  if (sources.length) {
    body = new FormData();
    body.set("model", model);
    body.set("prompt", prompt);
    body.set("output_format", "png");
    for (const source of sources) {
      body.append("image[]", new Blob([Uint8Array.from(source.data)], { type: source.contentType }), source.path.split("/").at(-1));
    }
  } else {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify({ model, prompt, output_format: "png" });
  }
  return fetch(`https://api.openai.com/v1/images/${sources.length ? "edits" : "generations"}`, {
    method: "POST", headers, body, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(150_000),
  });
}

export async function answerCreativeAgentImage(
  client: Client, apiKey: string, run: CreativeBackgroundRun, session: CreativeAgentSession, rawAction: unknown,
) {
  const action = creativeAgentFunctionCall.parse(rawAction);
  if (action.name !== creativeAgentImageTool.name) return false;
  const args = imageArguments.parse(typeof action.arguments === "string" ? JSON.parse(action.arguments) : action.arguments);
  if (CREDENTIAL_PATTERN.test(args.prompt)) return false;
  const storage = await creativeAgentStorage(client, run);
  const key = creativeAgentCallKey(run, action.turn_id, action.call_id);
  const path = "assets/generated/" + key + ".png";
  const operation = creativeAgentOperation(key);
  let result = await readCreativeAgentImageResult(storage, key);
  if (!result) {
    if (process.env.D23_AGENTS_PAID_TEST_ENABLED !== "true") return false;
    const sources = [];
    for (const path of args.sources) {
      const original = run.snapshot?.images.find((source) => source.path === path);
      const source = original
        ? await readFrozenCreativeImage(client, run.accountId, original)
        : await readCreativeAgentImage(storage, path);
      if (!source) return false;
      sources.push(source);
    }
    const startedAt = await creativeAgentCallStartedAt(storage, key);
    if (!startedAt) return false;
    const { imageModel, source, revision, promptVersion } = run.configuration;
    if (!await openAiCostRecorder.startOperation({
      ...operation, executionId: run.id, admissionScope: { environment: run.environment, workload: "landing_page_creative" },
      model: imageModel, reasoningEffort: "not_applicable", configurationSource: source,
      configurationRevision: revision, promptVersion, requestId: operation.operationId, startedAt,
    })) return false;
    const attempt = creativeAgentAttemptKey(key);
    if (!await reserveCreativeAgentCall(storage, attempt, new Date().toISOString())) {
      const record = await storage.read(attempt + ".json");
      const dispatchedAt = record && z.object({ startedAt: z.iso.datetime() }).parse(JSON.parse(textDecoder.decode(record))).startedAt;
      if (dispatchedAt && Date.now() - Date.parse(dispatchedAt) >= 180_000) {
        await updateCreativeBackground(client, run, { creative_generation_state: "uncertain", creative_generation_started_at: null });
      }
      return false;
    }
    try {
      const response = await requestImage(apiKey, imageModel, args.prompt, sources);
      const terminal = {
        operationId: operation.operationId, modality: "images_api", httpStatus: response.status,
        providerRequestId: response.headers.get("x-request-id"), finishedAt: new Date().toISOString(),
      };
      if (!response.ok) {
        if (![400, 401, 403, 404, 413, 422, 429].includes(response.status)) throw new Error("landing_page_agents_image_unconfirmed");
        result = { png: null, terminal: { ...terminal, result: "failure", failureCategory: "http_error" } };
      } else {
        const payload = imageResponse.parse(await response.json());
        const png = payload.data[0].b64_json;
        if (imageExtension(Buffer.from(png, "base64"), "image/png") !== "png") throw new Error("landing_page_agents_image_invalid");
        result = {
          png, terminal: {
            ...terminal, result: "success", imageGeneration: openAiCostImageGenerationEvidence({
              output: [{ type: "image_generation_call" }], tool_usage: { image_gen: payload.usage },
            }, true, imageModel),
          },
        };
      }
      if (!await storage.write(imageResultKey(key), textEncoder.encode(JSON.stringify(result)), "application/json")) return false;
    } catch {
      await updateCreativeBackground(client, run, { creative_generation_state: "uncertain", creative_generation_started_at: null });
      return false;
    }
  }
  await activeCostTrackingAdapter.finishOperation(result.terminal).catch(() => false);
  const imageUrl = result.png ? "data:image/png;base64," + result.png : null;
  try {
    await creativeAgentRequest(apiKey, `agents/sessions/${session.id}/events`, {
      events: [{
        type: "agent.session.input.tool_result", call_id: action.call_id, turn_id: action.turn_id,
        success: Boolean(imageUrl), ...(imageUrl ? { output: [
          { type: "input_text", text: JSON.stringify({ path }) },
          ...(imageUrl.length <= 1_048_576 ? [{ type: "input_image", image_url: imageUrl }] : []),
        ] } : { error: "A chamada de imagem foi recusada pelo provedor." }),
      }],
    }, operation.operationId);
    return true;
  } catch (error) {
    if (!(error instanceof CreativeAgentHttpError) || ![400, 409].includes(error.status)) throw error;
    const current = await readCreativeAgentSession(apiKey, session.id);
    return !current.required_actions.some((pending) => pending.call_id === action.call_id && pending.turn_id === action.turn_id);
  }
}
