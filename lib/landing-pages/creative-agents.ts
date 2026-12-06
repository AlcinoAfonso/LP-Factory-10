import "server-only";

import { z } from "zod";
import { openAiCostRecorder, openAiCostResponseEvidence, openAiCostWebSearchCallCount, type OpenAiCostOperationTerminal } from "../openai-costs";
import { admitCreativeBackground, hasCreativeBackgroundAdmission, type CreativeBackgroundTerminal } from "./creative-background-finance";
import { settleCreativeAgentDelivery } from "./creative-background";
import { readCreativeBackground, updateCreativeBackground, type CreativeBackgroundRun } from "./creative-background-persistence";
import { creativeCreationInstructions, type CreativePage } from "./creative-responses";
import {
  answerCreativeAgentImage, creativeAgentCallKey, creativeAgentCallStartedAt, creativeAgentImageTool, creativeAgentOperation,
  creativeAgentStorage, readCreativeAgentImage, readCreativeAgentImageResult,
} from "./creative-agents-images";
import {
  CreativeAgentHttpError, creativeAgentRequest, creativeAgentSessionId, listCreativeAgentArtifacts,
  readCreativeAgentArtifact, readCreativeAgentItems, readCreativeAgentSession, readCreativeAgentTurns, creativeAgentFunctionCall,
  type creativeAgentTurn, type CreativeAgentSession,
} from "./creative-agents-api";
import { readFrozenCreativeImage, type CreativeInputSnapshot } from "./creative-input";
import type { createServiceClient } from "../supabase/service";

type Client = ReturnType<typeof createServiceClient>;
type Turn = z.infer<typeof creativeAgentTurn>;
const previewBranch = "codex-app/d23a-agents-api-experiment";
const prefix = "/workspace/outputs/";
const manifestPath = prefix + "d23-delivery.json";
const manifestSchema = z.strictObject({
  name: z.string().trim().min(1).max(200),
  notes: z.string().max(2_000).nullable(),
  baseImages: z.array(z.string()).max(30),
  images: z.array(z.string().regex(/^assets\/generated\/[a-f0-9]{64}\.png$/)).max(16),
});
const siteFile = /^(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_.-]+\.(html|css|js|png|jpe?g|webp|woff2)$/;
const contentTypes: Record<string, string> = {
  html: "text/html", css: "text/css", js: "text/javascript",
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", woff2: "font/woff2",
};
const instructions = `
Trabalhe em /workspace/outputs e use arquivos reais. Renderize e inspecione a página em desktop e nas larguras de 320, 375 e 390 px antes de concluir. Corrija a página após a inspeção. Use caminhos locais relativos e index.html como entrada.
Os arquivos da Base estão nos caminhos relativos indicados, dentro de /workspace/outputs. Mantenha seus bytes originais se os referenciar. A ferramenta de imagens devolve um caminho de PNG. Caso um PNG ainda não esteja no workspace, prepare a página com esse caminho e inclua-o no manifesto. Ele será instalado antes do próximo turno. A ferramenta também aceita caminhos de originais autorizados ou resultados seus como fontes para edição.
Ao encerrar um turno com uma proposta de página, escreva /workspace/outputs/d23-delivery.json com exatamente name, notes (texto ou null), baseImages (caminhos relativos de originais usados) e images (caminhos relativos de PNGs da ferramenta usados). Deixe os dois arrays vazios quando não usar esses arquivos. Preserve os arquivos da página utilizados sob /workspace/outputs. Não inclua os insumos de trabalho na entrega.
`.trim();
const inspection = "Os arquivos PNG indicados no manifesto foram instalados. Renderize a página com eles, inspecione o resultado e refine o que precisar. Atualize os arquivos e gere o manifesto final.";

export function creativeAgentsPreview() {
  return process.env.VERCEL_ENV === "preview" && process.env.VERCEL_GIT_COMMIT_REF === previewBranch;
}

export function creativeAgentAccount(accountId: string) {
  if (!creativeAgentsPreview() || accountId !== process.env.D23_AGENTS_PREVIEW_ACCOUNT_ID) return false;
  const expected = process.env.D23_AGENTS_PREVIEW_SUPABASE_HOST;
  const configured = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  return Boolean(expected && expected !== "dpikmjgiteuafsbaubue.supabase.co" &&
    URL.canParse(configured) && new URL(configured).origin === "https://" + expected);
}

export function creativeAgentFixture(snapshot: CreativeInputSnapshot) {
  const { audience, funnelStage, promotion, visitorAction } = snapshot.brief.tasks;
  return snapshot.base?.version === 46 && funnelStage === "bottom" && audience.choice === "existing" &&
    promotion.choice === "existing_offers" && promotion.detail.trim().toLowerCase() === "landing page" &&
    visitorAction.choice === "whatsapp";
}

export async function dispatchCreativeAgents(client: Client, apiKey: string, run: CreativeBackgroundRun, context: string) {
  if (!run.snapshot || !creativeAgentAccount(run.accountId) || !creativeAgentFixture(run.snapshot)) return "unavailable" as const;
  const configuration = run.configuration;
  if (configuration.transport !== "agents" || configuration.model !== "gpt-6.2-sol" ||
      configuration.reasoningEffort !== "high" || configuration.serviceTier !== "default") return "unavailable" as const;
  const files = [];
  let fileSize = 0;
  for (const source of run.snapshot.images) {
    const file = await readFrozenCreativeImage(client, run.accountId, source);
    fileSize += file.data.byteLength;
    if (fileSize > 10 * 1024 * 1024) return "unavailable" as const;
    files.push({ type: "inline", path: prefix + file.path, data: file.data.toString("base64") });
  }
  if (!await admitCreativeBackground(run)) {
    await updateCreativeBackground(client, run, { creative_generation_state: "uncertain", creative_generation_started_at: null });
    return "uncertain" as const;
  }
  try {
    const response = await creativeAgentRequest(apiKey, "agents/sessions", {
      agent: {
        model: configuration.model, reasoning: { effort: configuration.reasoningEffort },
        service_tier: configuration.serviceTier, instructions: creativeCreationInstructions,
        multi_agent: { enabled: false },
        tools: [{ type: "web_search", mode: "live" }, creativeAgentImageTool],
      },
      environment: { type: "openai_hosted", files, network: { access: "disabled" } },
      metadata: { d23_generation: run.id, d23_environment: "preview" },
      input: context + "\n\n" + instructions,
    });
    const accepted = z.object({ id: creativeAgentSessionId }).parse(await response.json());
    await updateCreativeBackground(client, run, { creative_response_id: accepted.id });
    return "received" as const;
  } catch (error) {
    if (error instanceof CreativeAgentHttpError && [400, 401, 403, 404, 413, 422, 429].includes(error.status)) {
      await settleCreativeAgentDelivery(client, run, {
        result: "failure", failureCategory: "http_error", httpStatus: error.status, modality: "agents_text",
        finishedAt: new Date().toISOString(),
      });
      return "generation_failed" as const;
    }
    await updateCreativeBackground(client, run, { creative_generation_state: "uncertain", creative_generation_started_at: null });
    return "uncertain" as const;
  }
}

function evidence(session: CreativeAgentSession, turn: Turn, result: "success" | "failure",
  items: Awaited<ReturnType<typeof readCreativeAgentItems>>,
): CreativeBackgroundTerminal {
  if (turn.completed_at === null) throw new Error("landing_page_agents_turn_completion_missing");
  return {
    ...openAiCostResponseEvidence({
      model: session.agent.model, service_tier: session.agent.service_tier, usage: turn.usage,
    }),
    modality: "agents_text", result, providerResponseId: session.id, webSearchRequested: true,
    webSearchCallCount: openAiCostWebSearchCallCount({ output: items.filter((item) => item.turn_id === turn.id) }, true),
    failureCategory: result === "failure" ? "provider_error" : null,
    finishedAt: new Date(turn.completed_at * 1000 + 999).toISOString(),
  };
}

async function readPage(client: Client, apiKey: string, session: CreativeAgentSession, turn: Turn, run: CreativeBackgroundRun) {
  const artifacts = await listCreativeAgentArtifacts(apiKey, session.id, turn.id);
  const manifest = artifacts.find((artifact) => artifact.path === manifestPath);
  if (!manifest || manifest.size_bytes > 10_000) throw new Error("landing_page_agents_manifest_invalid");
  const parseUtf8 = new TextDecoder("utf-8", { fatal: true });
  const metadata = manifestSchema.parse(JSON.parse(parseUtf8.decode(await readCreativeAgentArtifact(apiKey, session.id, manifest))));
  if (new Set(metadata.images).size !== metadata.images.length ||
      new Set(metadata.baseImages).size !== metadata.baseImages.length) throw new Error("landing_page_agents_manifest_invalid");
  const storage = await creativeAgentStorage(client, run);
  const missing: CreativePage["files"][number][] = [];
  const files: CreativePage["files"][number][] = [];
  const generated = new Set(metadata.images);
  const base = new Set(run.snapshot?.images.map(({ path }) => path));
  for (const path of metadata.images) {
    const image = await readCreativeAgentImage(storage, path);
    if (!image) throw new Error("landing_page_agents_image_missing");
    const artifact = artifacts.find((candidate) => candidate.path === prefix + path);
    if (!artifact) missing.push(image);
    else {
      const published = await readCreativeAgentArtifact(apiKey, session.id, artifact);
      if (Buffer.compare(published, image.data) !== 0) throw new Error("landing_page_agents_image_changed");
      files.push(image);
    }
  }
  for (const artifact of artifacts) {
    const path = artifact.path.slice(prefix.length);
    const extension = siteFile.exec(path)?.[1];
    if (!extension || base.has(path) || generated.has(path) || path.startsWith("assets/generated/")) continue;
    files.push({ path, contentType: contentTypes[extension], data: await readCreativeAgentArtifact(apiKey, session.id, artifact) });
  }
  if (!files.some((file) => file.path === "index.html")) throw new Error("landing_page_agents_index_missing");
  files.sort((a, b) => a.path.localeCompare(b.path));
  return {
    missing,
    page: { suggestedName: metadata.name, entryFile: "index.html", notes: metadata.notes, baseImagePaths: metadata.baseImages, files },
  };
}

async function inspectImages(
  client: Client, apiKey: string, run: CreativeBackgroundRun, session: CreativeAgentSession,
  turn: Turn, missing: CreativePage["files"],
) {
  if (!session.environment) return false;
  const storage = await creativeAgentStorage(client, run);
  const key = creativeAgentCallKey(run, turn.id, "inspect_images");
  const operation = creativeAgentOperation(key);
  // Uploads between turns replace the same paths with the same bytes and are safe to retry.
  for (const file of missing) {
    await creativeAgentRequest(apiKey, `agents/environments/${session.environment.id}/files`, {
      type: "inline", path: prefix + file.path, data: Buffer.from(file.data).toString("base64"),
    });
  }
  const startedAt = await creativeAgentCallStartedAt(storage, key);
  if (!startedAt) return false;
  const { model, reasoningEffort, source, revision, promptVersion } = run.configuration;
  if (!await openAiCostRecorder.startOperation({
    ...operation, executionId: run.id, admissionScope: { environment: run.environment, workload: "landing_page_creative" },
    model, reasoningEffort, configurationSource: source, configurationRevision: revision, promptVersion,
    requestId: operation.operationId, startedAt,
  })) return false;
  const latest = await readCreativeAgentTurns(apiKey, session.id);
  if (latest.data[0]?.id !== turn.id) return Boolean(latest.data[0]);
  await creativeAgentRequest(apiKey, `agents/sessions/${session.id}/events`, {
    events: [{ type: "agent.session.input.message", role: "user", content: inspection }],
  }, operation.operationId);
  return true;
}

export async function completeCreativeAgents(client: Client, apiKey: string, id: string) {
  if (!creativeAgentsPreview()) return true;
  let run = await readCreativeBackground(client, "preview", { responseId: id });
  if (run?.occurrenceClosed) return true;
  const session = await readCreativeAgentSession(apiKey, id);
  const generation = z.uuid().safeParse(session.metadata.d23_generation);
  if (!generation.success || session.metadata.d23_environment !== "preview") return !run;
  run ??= await readCreativeBackground(client, "preview", { id: generation.data });
  if (!run || !creativeAgentAccount(run.accountId) || run.configuration.transport !== "agents") return true;
  if (run.id !== generation.data || (run.responseId && run.responseId !== session.id)) return false;
  if (run.occurrenceClosed) return true;
  if (run.terminal && (run.state === "saved" || run.state === "failed" || !run.delivery)) {
    return settleCreativeAgentDelivery(client, run, run.terminal);
  }
  if (!run.responseId) {
    if (!await hasCreativeBackgroundAdmission(client, run) ||
        !await updateCreativeBackground(client, run, { creative_response_id: session.id })) return false;
    run = { ...run, responseId: session.id };
  }
  if (!await hasCreativeBackgroundAdmission(client, run)) return false;
  const validConfiguration = session.agent.model === run.configuration.model &&
    session.agent.reasoning.effort === run.configuration.reasoningEffort &&
    session.agent.service_tier === run.configuration.serviceTier;
  if (session.status === "requires_action") {
    if (!validConfiguration || !session.required_actions.length) return false;
    for (const action of session.required_actions) {
      if (!await answerCreativeAgentImage(client, apiKey, run, session, action)) return false;
    }
    return true;
  }
  if (session.status === "in_progress") return true;
  const { data, has_more } = await readCreativeAgentTurns(apiKey, id);
  if (has_more || data.some((turn) => turn.session_id !== id)) return false;
  const turn = data[0];
  if (!turn) {
    if (session.status !== "failed") return session.status === "idle";
    return settleCreativeAgentDelivery(client, run, {
      result: "failure", failureCategory: "provider_error", providerResponseId: id, modality: "agents_text",
      finishedAt: new Date().toISOString(),
    });
  }
  if (["queued", "in_progress", "waiting"].includes(turn.status)) return false;
  const items = await readCreativeAgentItems(apiKey, id);
  const result = turn.status === "completed" && validConfiguration ? "success" : "failure";
  const terminal = evidence(session, turn, result, items);
  const additionalOperations: OpenAiCostOperationTerminal[] = [];
  for (const [index, prior] of data.entries()) {
    const previous = data[index + 1];
    if (previous) {
      const operation = creativeAgentOperation(creativeAgentCallKey(run, previous.id, "inspect_images"));
      additionalOperations.push({
        ...evidence(session, prior, prior.status === "completed" ? "success" : "failure", items),
        operationId: operation.operationId,
      });
    }
  }
  const settlement: CreativeBackgroundTerminal = data.length > 1 ? {
    ...evidence(session, data.at(-1)!, "success", items), executionResult: result, executionFinishedAt: terminal.finishedAt,
  } : terminal;
  const storage = await creativeAgentStorage(client, run);
  for (const item of items) {
    const action = creativeAgentFunctionCall.safeParse(item);
    if (!action.success || action.data.name !== creativeAgentImageTool.name) continue;
    const key = creativeAgentCallKey(run, action.data.turn_id, action.data.call_id);
    const image = await readCreativeAgentImageResult(storage, key);
    if (image) additionalOperations.push(image.terminal);
  }
  if (result === "failure") return settleCreativeAgentDelivery(client, run, { ...settlement, additionalOperations });
  const page = await readPage(client, apiKey, session, turn, run);
  if (page.missing.length) {
    return process.env.D23_AGENTS_PAID_TEST_ENABLED === "true" && inspectImages(client, apiKey, run, session, turn, page.missing);
  }
  return settleCreativeAgentDelivery(client, run, { ...settlement, additionalOperations }, page.page);
}
