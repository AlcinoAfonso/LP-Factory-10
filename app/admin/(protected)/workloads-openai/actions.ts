"use server";

import { revalidatePath } from "next/cache";

import { requirePlatformAdmin } from "@/lib/access/guards";
import {
  openAiReasoningEfforts,
  listOpenAiWorkloadPresentations,
  isEligibleOpenAiServiceTier,
  type OpenAiServiceTier,
  resolveOpenAiProductWorkload,
  type OpenAiManagedWorkloadEnvironment,
  type OpenAiProductWorkloadId,
  type OpenAiReasoningEffort,
  type ResolvedOpenAiProductWorkload,
} from "@/openai-workloads";
import {
  checkOpenAiModelCatalogConfigurationAvailable,
  readOpenAiModelCatalog,
} from "@/openai-workloads/adapters/modelCatalogAdapter";
import { isOpenAiModelCatalogConfigurationAvailable } from "@/openai-workloads/adapters/modelCatalogAdapterCore";
import {
  activateOpenAiConfigurationRevision,
  discardOpenAiConfigurationCandidate,
  promoteOpenAiConfigurationCandidate,
  readOpenAiCandidateConfiguration,
  rollbackOpenAiConfigurationRevision,
  saveOpenAiConfigurationCandidate,
} from "@/openai-workloads/adapters/operationalConfigurationAdapter";
import { readNicheTranscriptionCatalog } from "@/openai-workloads/adapters/nicheTranscriptionConfigurationAdapter";
import { requestOpenAiTranscription } from "@/openai-audio/transcriptions";
import { lpFactoryOpenAiCostContext } from "@/openai-costs";
import { validateNicheVoiceAudio } from "@/onboarding/niche-agent/voice-audio";
import { applyOpenAiConfigurationCore } from "./applyCore";
import { resolveSavedCandidateProofFile } from "./savedCandidateProofAudio";
import { runOpenAiTechnicalConfigurationProof } from "./serviceTierProof";

const ADMIN_PATH = "/admin/workloads-openai";

const manageableWorkloads = new Set(listOpenAiWorkloadPresentations().map(({ workload }) => workload));

export type OpenAiOperationalActionState = Readonly<{
  status: "idle" | "success" | "error";
  code: string | null;
  message: string;
  configurationVersion: number | null;
}>;

type UnitInput = Readonly<{
  environment: OpenAiManagedWorkloadEnvironment;
  workload: OpenAiProductWorkloadId;
  expectedVersion: number;
}>;

export async function saveOpenAiConfigurationCandidateAction(
  _previous: OpenAiOperationalActionState,
  formData: FormData,
): Promise<OpenAiOperationalActionState> {
  if (formData.get("intent") === "apply") return saveAndApplyOpenAiConfigurationAction(_previous, formData);
  const authorized = await authorizedUnit(formData);
  if (!authorized.ok) return authorized.state;

  const candidate = await parseCandidate(formData, authorized.unit);
  if (!candidate.ok) return candidate.state;
  if (!(await candidateIsEligibleForSave(candidate))) {
    return failure(
      "catalog",
      "A combinação não está disponível no catálogo operacional.",
    );
  }

  const { data, error } = await saveOpenAiConfigurationCandidate({
    environment: authorized.unit.environment,
    workload: authorized.unit.workload,
    model: candidate.model,
    reasoningEffort: candidate.reasoningEffort,
    quality: candidate.quality,
    imageModel: candidate.imageModel,
    transcriptionModel: candidate.transcriptionModel,
    serviceTier: candidate.serviceTier,
    actorUserId: authorized.actorUserId,
    expectedVersion: authorized.unit.expectedVersion,
  });

  if (error) return databaseFailure(error);
  revalidatePath(ADMIN_PATH);
  return success("Candidata salva. Ela ainda não altera o runtime.", data);
}

export async function saveAndApplyOpenAiConfigurationAction(
  _previous: OpenAiOperationalActionState, formData: FormData,
): Promise<OpenAiOperationalActionState> {
  const authorized = await authorizedUnit(formData);
  if (!authorized.ok) return authorized.state;
  if (formData.get("confirmApply") !== "true") return validationFailure("Confirme a aplicação da configuração.");
  const candidate = await parseCandidate(formData, authorized.unit);
  if (!candidate.ok) return candidate.state;
  if (!await candidateIsEligibleForSave(candidate)) return failure("catalog", "A combinação não está disponível no catálogo operacional.");
  const unit = { ...authorized.unit, actorUserId: authorized.actorUserId };
  try {
    const result = await applyOpenAiConfigurationCore({
      expectedVersion: unit.expectedVersion,
      prove: () => proveCandidate(candidate, unit, formData.get("transcriptionProofAudio")),
      save: expectedVersion => saveOpenAiConfigurationCandidate({ ...unit, expectedVersion,
        model: candidate.model, reasoningEffort: candidate.reasoningEffort, quality: candidate.quality,
        imageModel: candidate.imageModel, transcriptionModel: candidate.transcriptionModel, serviceTier: candidate.serviceTier }),
      promote: (expectedVersion, proofMetadata) => promoteOpenAiConfigurationCandidate({ ...unit, expectedVersion, proofMetadata }),
      activate: (expectedVersion, targetRevisionId) => activateOpenAiConfigurationRevision({ ...unit, expectedVersion, targetRevisionId }),
    });
    revalidatePath(ADMIN_PATH);
    if (!result.ok) {
      if (result.error) return databaseFailure(result.error);
      return failure(result.code, result.code.startsWith("proof_")
        ? "A OpenAI não confirmou a combinação de modelo, esforço e nível de serviço. A configuração ativa anterior foi preservada."
        : "Não foi possível confirmar a aplicação. Recarregue e confira o estado; nenhuma configuração alternativa foi aplicada.");
    }
    return success("Configuração validada e ativada. A próxima execução usará esta revisão.", result.version);
  } catch {
    revalidatePath(ADMIN_PATH);
    return failure("operation_failed", "A aplicação não pôde ser confirmada. Confira o estado antes de tentar novamente; nenhuma alternativa foi aplicada.");
  }
}

export async function discardOpenAiConfigurationCandidateAction(
  _previous: OpenAiOperationalActionState,
  formData: FormData,
): Promise<OpenAiOperationalActionState> {
  const authorized = await authorizedUnit(formData);
  if (!authorized.ok) return authorized.state;

  const { data, error } = await discardOpenAiConfigurationCandidate({
    environment: authorized.unit.environment,
    workload: authorized.unit.workload,
    actorUserId: authorized.actorUserId,
    expectedVersion: authorized.unit.expectedVersion,
  });

  if (error) return databaseFailure(error);
  revalidatePath(ADMIN_PATH);
  return success("Candidata descartada sem alterar a configuração ativa.", data);
}

export async function proveAndPromoteOpenAiConfigurationCandidateAction(
  _previous: OpenAiOperationalActionState,
  formData: FormData,
): Promise<OpenAiOperationalActionState> {
  const authorized = await authorizedUnit(formData);
  if (!authorized.ok) return authorized.state;

  const candidateRead = await readOpenAiCandidateConfiguration({
    environment: authorized.unit.environment,
    workload: authorized.unit.workload,
  });
  if (!candidateRead.ok && candidateRead.code === "READ_FAILED") {
    return failure("read", "A candidata não pôde ser lida para a prova.");
  }
  if (!candidateRead.ok && candidateRead.code === "NOT_FOUND") {
    return failure("read", "A unidade operacional está ausente ou duplicada.");
  }
  if (!candidateRead.ok) {
    return failure("lifecycle", "Não existe candidata apta para prova.");
  }
  if (candidateRead.value.configurationVersion !== authorized.unit.expectedVersion) {
    return failure(
      "concurrency",
      "A configuração mudou em outra sessão. Recarregue antes de provar.",
    );
  }
  const candidateForm = candidateFormData(candidateRead.value);
  const candidate = await parseCandidate(candidateForm, authorized.unit);
  if (!candidate.ok) return candidate.state;

  if (!(await candidateIsStillEligible(candidate, authorized.unit))) {
    return failure(
      "catalog",
      "A combinação deixou de estar disponível no catálogo; a prova não foi iniciada.",
    );
  }

  const proofFile = candidate.transcriptionModel
    ? await resolveSavedCandidateProofFile(formData.get("transcriptionProofAudio"))
    : null;
  const proof = await proveCandidate(candidate, { ...authorized.unit, actorUserId: authorized.actorUserId }, proofFile);
  if (!proof.ok) {
    return failure(
      "proof",
      proof.code === "configuration"
        ? "A prova requer configuração válida e, para transcrição, uma gravação compatível."
        : "A prova operacional falhou; a candidata permaneceu sem efeito no runtime.",
    );
  }

  const { data, error } = await promoteOpenAiConfigurationCandidate({
    environment: authorized.unit.environment,
    workload: authorized.unit.workload,
    proofMetadata: { ...proof.metadata },
    actorUserId: authorized.actorUserId,
    expectedVersion: authorized.unit.expectedVersion,
  });
  if (error) return databaseFailure(error);
  revalidatePath(ADMIN_PATH);
  const result = Array.isArray(data) && data.length === 1
    ? (data[0] as Record<string, unknown>)
    : null;
  return success(
    "Prova aprovada. A revisão validada aguarda ativação humana.",
    result?.configuration_version,
  );
}

export async function activateOpenAiConfigurationRevisionAction(
  _previous: OpenAiOperationalActionState,
  formData: FormData,
): Promise<OpenAiOperationalActionState> {
  const authorized = await authorizedUnit(formData);
  if (!authorized.ok) return authorized.state;
  const targetRevisionId = parseUuid(formData.get("targetRevisionId"));
  if (!targetRevisionId) return validationFailure("Revisão pendente inválida.");

  const { data, error } = await activateOpenAiConfigurationRevision({
    environment: authorized.unit.environment,
    workload: authorized.unit.workload,
    targetRevisionId,
    actorUserId: authorized.actorUserId,
    expectedVersion: authorized.unit.expectedVersion,
  });

  if (error) return databaseFailure(error);
  revalidatePath(ADMIN_PATH);
  return success("Revisão ativada por decisão administrativa explícita.", data);
}

export async function rollbackOpenAiConfigurationRevisionAction(
  _previous: OpenAiOperationalActionState,
  formData: FormData,
): Promise<OpenAiOperationalActionState> {
  const authorized = await authorizedUnit(formData);
  if (!authorized.ok) return authorized.state;
  const targetRevisionId = parseUuid(formData.get("targetRevisionId"));
  if (!targetRevisionId) return validationFailure("Revisão de rollback inválida.");

  const { data, error } = await rollbackOpenAiConfigurationRevision({
    environment: authorized.unit.environment,
    workload: authorized.unit.workload,
    targetRevisionId,
    actorUserId: authorized.actorUserId,
    expectedVersion: authorized.unit.expectedVersion,
  });

  if (error) return databaseFailure(error);
  revalidatePath(ADMIN_PATH);
  return success("Rollback concluído para uma revisão previamente ativa.", data);
}

async function authorizedUnit(formData: FormData): Promise<
  | Readonly<{ ok: true; actorUserId: string; unit: UnitInput }>
  | Readonly<{ ok: false; state: OpenAiOperationalActionState }>
> {
  const gate = await requirePlatformAdmin();
  if (!gate.allowed) {
    return {
      ok: false,
      state: failure(
        "unauthorized",
        "Acesso administrativo não autorizado.",
      ),
    };
  }

  const environment = parseEnvironment(formData.get("environment"));
  const workload = parseProductWorkload(formData.get("workload"));
  const expectedVersion = parsePositiveInteger(formData.get("expectedVersion"));
  if (!environment || !workload || expectedVersion === null) {
    return {
      ok: false,
      state: validationFailure("Unidade ou versão de configuração inválida."),
    };
  }

  return {
    ok: true,
    actorUserId: gate.actorUserId,
    unit: { environment, workload, expectedVersion },
  };
}

type ParsedCandidate = Readonly<{
  model: string;
  reasoningEffort: OpenAiReasoningEffort | null;
  quality: null;
  imageModel: string | null;
  transcriptionModel: string | null;
  serviceTier: OpenAiServiceTier | null;
  configuration: ResolvedOpenAiProductWorkload;
}>;

async function candidateIsEligibleForSave(candidate: ParsedCandidate) {
  const catalog = await readOpenAiModelCatalog();
  return await transcriptionIsEligible(candidate.transcriptionModel) && catalog.ok && (candidate.imageModel == null || catalog.value.some((entry) =>
    entry.apiKind === "image_generation" && entry.model === candidate.imageModel && entry.availableForSelection &&
    entry.parameters.some((parameter) => parameter.kind === "quality" && parameter.availableForSelection))) &&
    isOpenAiModelCatalogConfigurationAvailable(catalog.value, {
    apiKind: candidate.configuration.apiKind,
    model: candidate.model,
    reasoningEffort: candidate.reasoningEffort,
    quality: candidate.quality,
  });
}

async function candidateIsStillEligible(
  candidate: ParsedCandidate,
  unit: UnitInput,
) {
  const current = await checkOpenAiModelCatalogConfigurationAvailable({
    environment: unit.environment,
    workload: unit.workload,
    expectedVersion: unit.expectedVersion,
  });
  const imageCatalog = await readOpenAiModelCatalog();
  const imageAllowed = candidate.imageModel == null || (imageCatalog.ok && imageCatalog.value.some((entry) =>
    entry.apiKind === "image_generation" && entry.model === candidate.imageModel && entry.availableForSelection &&
    entry.parameters.some((parameter) => parameter.kind === "quality" && parameter.availableForSelection)));
  return await transcriptionIsEligible(candidate.transcriptionModel) && imageAllowed && current.ok &&
    current.value.apiKind === candidate.configuration.apiKind &&
    current.value.model === candidate.model &&
    current.value.reasoningEffort === candidate.reasoningEffort &&
    current.value.quality === candidate.quality;
}

async function parseCandidate(
  formData: FormData,
  unit: UnitInput,
): Promise<
  | Readonly<{
      ok: true;
      model: string;
      reasoningEffort: OpenAiReasoningEffort | null;
      quality: null;
      imageModel: string | null;
      transcriptionModel: string | null;
      serviceTier: OpenAiServiceTier | null;
      configuration: ResolvedOpenAiProductWorkload;
    }>
  | Readonly<{ ok: false; state: OpenAiOperationalActionState }>
> {
  const audioField = formData.get("transcriptionModel");
  const transcriptionModel = parseTechnicalValue(audioField, 128);
  if (audioField !== null && audioField !== "" && (!transcriptionModel || unit.workload !== "pending_setup_conversation")) {
    return { ok: false, state: validationFailure("Modelo de transcrição inválido para este workload.") };
  }
  const imageModel = parseTechnicalValue(formData.get("imageModel"), 128);
  if ((unit.workload === "landing_page_creative" && !imageModel) ||
      (unit.workload !== "landing_page_creative" && formData.get("imageModel") != null)) {
    return { ok: false, state: validationFailure("Modelo especializado de imagens inválido.") };
  }
  const model = parseTechnicalValue(formData.get("model"), 128);
  if (!model) return { ok: false, state: validationFailure("Modelo inválido.") };

  const rawTier = formData.get("serviceTier");
  if (rawTier !== null && rawTier !== "" && !isEligibleOpenAiServiceTier(model, rawTier, unit.workload)) {
    return { ok: false, state: validationFailure("Nível de serviço incompatível com o modelo.") };
  }
  const serviceTier = rawTier === null || rawTier === "" ? null : rawTier as OpenAiServiceTier;
  const reasoningEffort = parseReasoningEffort(formData.get("reasoningEffort"));
  if (!reasoningEffort || parseOptionalValue(formData.get("quality")) !== null) {
    return {
      ok: false,
      state: validationFailure("Configuração textual inválida."),
    };
  }
  const resolved = await resolveOpenAiProductWorkload(
    unit.workload as OpenAiProductWorkloadId,
    unit.environment,
    {
      operationalConfigurationEnabled: "true",
      readOperationalConfiguration: async () => ({
        ok: true,
        value: {
          environment: unit.environment,
          workload: unit.workload as OpenAiProductWorkloadId,
          apiKind: "responses_text",
          model,
          imageModel,
          reasoningEffort,
          serviceTier,
          revision: "1",
        },
      }),
    },
  );
  if (!resolved.ok) {
    return {
      ok: false,
      state: validationFailure("Combinação textual fora da allowlist."),
    };
  }
  return {
    ok: true,
    model,
    reasoningEffort,
    quality: null,
    imageModel,
    transcriptionModel,
    serviceTier,
    configuration: resolved.value,
  };
}

function candidateFormData(value: Readonly<{
  model: string;
  reasoningEffort: OpenAiReasoningEffort | null;
  imageModel: string | null;
  transcriptionModel?: string | null;
  serviceTier: OpenAiServiceTier | null;
}>) {
  const formData = new FormData();
  formData.set("model", value.model);
  if (value.imageModel) formData.set("imageModel", value.imageModel);
  if (value.transcriptionModel) formData.set("transcriptionModel", value.transcriptionModel);
  formData.set("serviceTier", value.serviceTier ?? "");
  if (value.reasoningEffort) {
    formData.set("reasoningEffort", value.reasoningEffort);
  }
  return formData;
}

async function transcriptionIsEligible(model: string | null) {
  return model === null || Boolean((await readNicheTranscriptionCatalog())?.some((entry) =>
    entry.model === model && entry.available_for_selection));
}

async function proveCandidate(candidate: ParsedCandidate, unit: UnitInput & { actorUserId: string }, file: FormDataEntryValue | null) {
  const apiKey = process.env.OPENAI_API_KEY ?? "";
  const runTextProof = () => runOpenAiTechnicalConfigurationProof(
    candidate.configuration, unit.environment, apiKey, crypto.randomUUID(),
  );
  const model = candidate.transcriptionModel;
  if (model === null) return runTextProof();
  const audio = file instanceof Blob ? await validateNicheVoiceAudio(file) : null;
  if (!audio || !await transcriptionIsEligible(model)) return { ok: false, code: "configuration" } as const;
  const proof = await requestOpenAiTranscription({
    audio, apiKey, captureId: crypto.randomUUID(), actorId: unit.actorUserId,
    configuration: { environment: unit.environment, model, revision: candidate.configuration.revision },
    executionOrigin: "administrative_proof", economicContext: lpFactoryOpenAiCostContext,
  });
  if (!proof.ok || !proof.providerRequestId) return { ok: false, code: "provider" } as const;
  const text = await runTextProof();
  return text.ok ? {
    ok: true as const,
    metadata: { ...text.metadata, transcription_model: model, transcription_provider_request_id: proof.providerRequestId },
  } : text;
}

function parseEnvironment(value: FormDataEntryValue | null) {
  return value === "production" || value === "preview" ? value : null;
}

function parseProductWorkload(value: FormDataEntryValue | null) {
  return typeof value === "string" &&
    manageableWorkloads.has(value as OpenAiProductWorkloadId)
    ? (value as UnitInput["workload"])
    : null;
}

function parseReasoningEffort(value: FormDataEntryValue | null) {
  return typeof value === "string" &&
    openAiReasoningEfforts.includes(value as OpenAiReasoningEffort)
    ? (value as OpenAiReasoningEffort)
    : null;
}

function parseOptionalValue(value: FormDataEntryValue | null) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function parseTechnicalValue(value: FormDataEntryValue | null, maximum: number) {
  if (typeof value !== "string") return null;
  const normalized = value.trim();
  return normalized.length > 0 && normalized.length <= maximum &&
    /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(normalized)
    ? normalized
    : null;
}

function parsePositiveInteger(value: FormDataEntryValue | null) {
  if (typeof value !== "string" || !/^[1-9]\d*$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

function parseUuid(value: FormDataEntryValue | null) {
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
    ? value
    : null;
}

function databaseFailure(error: Readonly<{ code?: string; message?: string }>) {
  const message = error.message ?? "";
  if (error.code === "40001" || message.includes("stale_version")) {
    return failure(
      "concurrency",
      "A configuração mudou em outra sessão. Recarregue antes de tentar novamente.",
    );
  }
  if (error.code === "22023" || error.code === "22004") {
    return validationFailure("A configuração foi rejeitada pelo contrato operacional.");
  }
  if (error.code === "55000") {
    return failure(
      "lifecycle",
      "A ação não é permitida no estado atual da configuração.",
    );
  }
  if (error.code === "P0002") {
    return failure("read", "A unidade de configuração não foi encontrada.");
  }
  return failure("operation_failed", "A operação não pôde ser concluída.");
}

function success(message: string, version: unknown): OpenAiOperationalActionState {
  return {
    status: "success",
    code: null,
    message,
    configurationVersion:
      typeof version === "number" && Number.isSafeInteger(version) && version > 0
        ? version
        : null,
  };
}

function validationFailure(message: string) {
  return failure("validation", message);
}

function failure(code: string, message: string): OpenAiOperationalActionState {
  return {
    status: "error",
    code,
    message,
    configurationVersion: null,
  };
}
