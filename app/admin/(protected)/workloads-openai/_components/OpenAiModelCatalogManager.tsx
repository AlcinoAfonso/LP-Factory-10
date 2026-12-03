"use client";

import { useActionState, useState } from "react";

import { AdminStatusBadge } from "@/components/admin/AdminStatusBadge";
import { Input } from "@/components/ui/input";
import type { NicheTranscriptionCatalogEntry } from "@/openai-workloads/adapters/nicheTranscriptionConfigurationAdapter";
import {
  openAiImageQualities,
  openAiReasoningEfforts,
  type OpenAiModelCatalogModel,
  type OpenAiModelCatalogParameter,
} from "@/openai-workloads/contracts";
import {
  addOpenAiModelCatalogModelAction,
  addOpenAiModelCatalogReasoningEffortAction,
  manageNicheTranscriptionCatalogAction,
  reconcileOpenAiModelCatalogLunaAction,
  setOpenAiModelCatalogModelAvailabilityAction,
  setOpenAiModelCatalogParameterAvailabilityAction,
  type OpenAiModelCatalogActionState,
} from "../catalogActions";

type Props = Readonly<{
  models: readonly OpenAiModelCatalogModel[] | null;
  readErrorCode?: string | null;
  transcriptionModels?: readonly NicheTranscriptionCatalogEntry[] | null;
}>;

const initialState: OpenAiModelCatalogActionState = {
  status: "idle",
  code: null,
  message: "",
};

const buttonClassName =
  "inline-flex min-h-11 items-center justify-center rounded-md border border-border bg-background px-3 py-2 text-sm font-medium text-foreground outline-none transition hover:bg-muted focus-visible:ring-4 focus-visible:ring-brand-600/30 disabled:cursor-not-allowed disabled:opacity-60";
const primaryButtonClassName =
  "inline-flex min-h-11 items-center justify-center rounded-md bg-brand-700 px-4 py-2 text-sm font-medium text-white outline-none transition hover:bg-brand-dark-800 focus-visible:ring-4 focus-visible:ring-brand-600/30 disabled:cursor-not-allowed disabled:opacity-60";
const fieldClassName =
  "mt-1 min-h-11 w-full rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground outline-none focus-visible:ring-4 focus-visible:ring-brand-600/30 disabled:cursor-not-allowed disabled:opacity-60";

export function OpenAiModelCatalogManager({ models, readErrorCode = null, transcriptionModels = null }: Props) {
  const [openModelPlacement, setOpenModelPlacement] = useState<{ key: string; secondary: boolean } | null>(null);
  const [adding, setAdding] = useState(false);
  const openModelKey = openModelPlacement?.key ?? null;
  const belongsToSecondary = (model: OpenAiModelCatalogModel) => {
    const key = `${model.apiKind}:${model.model}`;
    return openModelPlacement?.key === key ? openModelPlacement.secondary : isSecondaryModel(model);
  };
  const primaryModels = models?.filter((model) => !belongsToSecondary(model)) ?? [];
  const secondaryModels = models?.filter(belongsToSecondary) ?? [];

  return (
    <section aria-labelledby="model-catalog-title">
      <header className="flex flex-col gap-3 border-b border-border p-4 sm:flex-row sm:items-start sm:justify-between sm:p-5">
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Catálogo global</p>
          <h2 id="model-catalog-title" className="mt-1 text-lg font-semibold text-foreground">Catálogo de modelos OpenAI</h2>
          <p className="mt-1 max-w-3xl text-sm leading-6 text-muted-foreground">
            A disponibilidade afeta somente novas escolhas. Revisões ativas, histórico e rollback permanecem preservados.
          </p>
        </div>
        <button
          type="button"
          className={primaryButtonClassName}
          disabled={models === null}
          aria-expanded={adding}
          aria-controls="new-catalog-model-form"
          onClick={() => {
            setAdding((current) => !current);
            setOpenModelPlacement(null);
          }}
        >
          {adding ? "Cancelar adição" : "Adicionar modelo"}
        </button>
      </header>

      {models === null ? (
        <div className="m-4 rounded-md border border-red-200 bg-red-50 p-4 text-sm leading-6 text-red-900 sm:m-5" role="alert">
          <p className="font-semibold">Catálogo indisponível</p>
          <p className="mt-1">A gestão e as novas candidatas permanecem bloqueadas. A configuração ativa dos workloads não foi alterada.</p>
          {readErrorCode ? <p className="mt-2 font-mono text-xs">Código: {readErrorCode}</p> : null}
        </div>
      ) : (
        <div className="space-y-4 p-4 sm:p-5">
          {adding ? <CreateModelForm /> : null}

          {models.length === 0 ? (
            <p className="rounded-md border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950" role="status">
              Nenhum modelo foi retornado pelo catálogo.
            </p>
          ) : (
            <div className="space-y-4">
              <CatalogModelTable models={primaryModels} openModelKey={openModelKey} onToggle={(key) => {
                setOpenModelPlacement((current) => current?.key === key ? null : { key, secondary: false });
                setAdding(false);
              }} />
              {secondaryModels.length > 0 ? (
                <details className="overflow-hidden rounded-lg border border-border bg-background">
                  <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm font-semibold text-foreground outline-none focus-visible:ring-4 focus-visible:ring-brand-600/30">
                    <span>Identidades históricas e modelos 5.6 indisponíveis</span>
                    <AdminStatusBadge tone="neutral">{secondaryModels.length}</AdminStatusBadge>
                  </summary>
                  <div className="border-t border-border">
                    <CatalogModelTable models={secondaryModels} openModelKey={openModelKey} onToggle={(key) => {
                      setOpenModelPlacement((current) => current?.key === key ? null : { key, secondary: true });
                      setAdding(false);
                    }} />
                  </div>
                </details>
              ) : null}
            </div>
          )}
          {transcriptionModels ? <TranscriptionCatalog models={transcriptionModels} /> : null}
        </div>
      )}
    </section>
  );
}

function TranscriptionCatalog({ models }: Readonly<{ models: readonly NicheTranscriptionCatalogEntry[] }>) {
  return <details className="rounded-md border border-border bg-background">
    <summary className="flex min-h-11 cursor-pointer items-center px-4 font-semibold focus-visible:ring-4 focus-visible:ring-brand-600/30">
      Modelos de transcrição
    </summary>
    <div className="space-y-4 border-t border-border p-4">
      <ul className="divide-y divide-border">
        {models.map((entry) => <li key={entry.model} className="py-3"><TranscriptionCatalogForm entry={entry} /></li>)}
      </ul>
      <TranscriptionCatalogForm />
    </div>
  </details>;
}

function TranscriptionCatalogForm({ entry }: Readonly<{ entry?: NicheTranscriptionCatalogEntry }>) {
  const [state, action, pending] = useActionState(manageNicheTranscriptionCatalogAction, initialState);
  const label = entry?.available_for_selection ? "Indisponibilizar" : "Disponibilizar";
  return <form action={action} className="space-y-2">
    <div className="flex flex-wrap items-end justify-between gap-2">
      {entry ? <>
        <span className="break-all font-mono text-sm">{entry.model}</span>
        <input type="hidden" name="model" value={entry.model} />
        <input type="hidden" name="expectedVersion" value={entry.catalog_version} />
      </> : <label className="min-w-0 flex-1 text-sm">Identificador do modelo
        <Input className="mt-1 min-h-11" name="model" maxLength={128} required />
      </label>}
      <button type="submit" name="intent" value={entry ? (entry.available_for_selection ? "disable" : "enable") : "add"}
        className={buttonClassName} disabled={pending}>{entry ? label : "Adicionar modelo de transcrição"}</button>
    </div>
    <CatalogActionFeedback state={state} successTitle="Catálogo atualizado" />
  </form>;
}

function CatalogModelTable({ models, openModelKey, onToggle }: Readonly<{
  models: readonly OpenAiModelCatalogModel[];
  openModelKey: string | null;
  onToggle: (key: string) => void;
}>) {
  return (
    <div className="overflow-hidden rounded-lg border border-border bg-background">
      <div className="flex justify-between border-b border-border bg-muted px-4 py-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        <span>Modelo e parâmetros cadastrados</span><span>Ação</span>
      </div>
      {models.length === 0 ? (
        <p className="p-4 text-sm text-muted-foreground">Nenhum modelo canônico cadastrado.</p>
      ) : (
        <ul className="divide-y divide-border">
          {models.map((model) => {
            const key = `${model.apiKind}:${model.model}`;
            const open = openModelKey === key;
            return (
              <li key={key}>
                <div className={`grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 px-4 py-3 ${open ? "bg-brand-50/40" : "bg-background"}`}>
                  <p className="min-w-0 break-all font-mono text-sm font-semibold text-foreground">{model.model}</p>
                  <div className="col-start-1 row-start-2 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="text-xs text-foreground">{model.apiKind === "responses_text" ? "Texto" : "Imagem"}</span>
                    <AdminStatusBadge tone={model.availableForSelection ? "success" : "neutral"}>
                      {model.availableForSelection ? "Disponível" : "Indisponível"}
                    </AdminStatusBadge>
                    <span className="min-w-0 text-xs leading-5 text-foreground">
                      <span className="text-muted-foreground">Cadastrados: </span>
                      {model.parameters.length > 0
                        ? model.parameters.map((parameter) => parameterLabel(parameter.kind, parameter.value)).join(" · ")
                        : "Nenhum"}
                    </span>
                  </div>
                  <button
                    type="button"
                    className={`${buttonClassName} col-start-2 row-start-1 row-span-2 self-center`}
                    aria-expanded={open}
                    aria-controls={`catalog-model-${safeId(key)}`}
                    onClick={() => onToggle(key)}
                  >
                    {open ? "Fechar" : "Configurar"}
                  </button>
                </div>
                {open ? <ModelConfiguration id={`catalog-model-${safeId(key)}`} model={model} /> : null}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function isSecondaryModel(model: OpenAiModelCatalogModel) {
  return model.model === "GPT-6-Sol" || model.model === "GPT-6-luna" ||
    (model.model.toLowerCase().startsWith("gpt-5.6-") && !model.availableForSelection);
}

function CreateModelForm() {
  const [apiKind, setApiKind] = useState<"responses_text" | "image_generation">("responses_text");
  const [state, formAction, pending] = useActionState(addOpenAiModelCatalogModelAction, initialState);
  const values = apiKind === "responses_text" ? openAiReasoningEfforts : openAiImageQualities;
  const kind = apiKind === "responses_text" ? "reasoning_effort" : "quality";
  return (
    <form id="new-catalog-model-form" action={formAction} className="rounded-lg border border-brand-600/30 bg-brand-50/40 p-4 sm:p-5">
      <h3 className="text-sm font-semibold text-foreground">Adicionar modelo indisponível</h3>
      <p className="mt-1 text-sm leading-6 text-muted-foreground">Informe o identificador técnico e ao menos um parâmetro já suportado. O modelo nasce indisponível para seleção.</p>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="catalog-new-api-kind" className="text-sm font-medium text-foreground">Modalidade</label>
          <select id="catalog-new-api-kind" name="apiKind" value={apiKind} disabled={pending} className={fieldClassName} onChange={(event) => setApiKind(event.target.value as typeof apiKind)}>
            <option value="responses_text">Texto</option>
            <option value="image_generation">Imagem</option>
          </select>
        </div>
        <div>
          <label htmlFor="catalog-new-model" className="text-sm font-medium text-foreground">Identificador do modelo</label>
          <input id="catalog-new-model" name="model" required maxLength={128} autoComplete="off" spellCheck={false} disabled={pending} className={fieldClassName} placeholder="identificador-tecnico" />
        </div>
      </div>
      <fieldset className="mt-4">
        <legend className="text-sm font-medium text-foreground">Parâmetros suportados</legend>
        <div className="mt-2 grid gap-2 sm:grid-cols-3">
          {values.map((value) => (
            <label key={`${apiKind}:${value}`} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground focus-within:ring-4 focus-within:ring-brand-600/30">
              <input type="checkbox" name="parameterValues" value={value} disabled={pending} className="size-4 accent-brand-600" />
              {parameterLabel(kind, value)}
            </label>
          ))}
        </div>
      </fieldset>
      <input type="hidden" name="parameterKind" value={kind} />
      <button type="submit" className={`${primaryButtonClassName} mt-4`} disabled={pending}>
        {pending ? "Adicionando…" : "Adicionar ao catálogo"}
      </button>
      <CatalogActionFeedback state={state} successTitle="Modelo adicionado indisponível" />
    </form>
  );
}

function ModelConfiguration({ id, model }: Readonly<{ id: string; model: OpenAiModelCatalogModel }>) {
  return (
    <div id={id} className="space-y-4 border-t border-border bg-card p-4">
      <ModelAvailabilityForm model={model} />
      {model.apiKind === "responses_text" &&
        model.model !== "GPT-6-Sol" && model.model !== "GPT-6-luna"
        ? <AddReasoningEffortForm model={model} /> : null}
      {model.apiKind === "responses_text" && model.model === "GPT-6-luna"
        ? <ReconcileLunaForm model={model} /> : null}
      <div>
        <h4 className="text-sm font-semibold text-foreground">Parâmetros suportados</h4>
        <p className="mt-1 text-xs leading-5 text-muted-foreground">Uma combinação só é elegível quando modelo e parâmetro estão disponíveis.</p>
        <ul className="mt-3 space-y-2">
          {model.parameters.map((parameter) => (
            <li key={`${parameter.kind}:${parameter.value}`}>
              <ParameterAvailabilityForm model={model} parameter={parameter} />
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function AddReasoningEffortForm({ model }: Readonly<{ model: OpenAiModelCatalogModel }>) {
  const [state, formAction, pending] = useActionState(addOpenAiModelCatalogReasoningEffortAction, initialState);
  const missing = openAiReasoningEfforts.filter((effort) =>
    !model.parameters.some((parameter) => parameter.kind === "reasoning_effort" && parameter.value === effort),
  );
  if (missing.length === 0) return null;
  return (
    <form action={formAction} className="rounded-md border border-border bg-background p-3">
      <input type="hidden" name="model" value={model.model} />
      <input type="hidden" name="expectedVersion" value={model.version} />
      <label htmlFor={`add-effort-${safeId(model.model)}`} className="text-sm font-medium text-foreground">
        Acrescentar nível de raciocínio
      </label>
      <p className="mt-1 text-xs text-muted-foreground">O novo nível nasce indisponível para seleção.</p>
      <div className="mt-2 flex flex-col gap-2 sm:flex-row">
        <select id={`add-effort-${safeId(model.model)}`} name="reasoningEffort" required disabled={pending} className={fieldClassName}>
          <option value="">Selecione um nível</option>
          {missing.map((effort) => <option key={effort} value={effort}>{parameterLabel("reasoning_effort", effort)}</option>)}
        </select>
        <button type="submit" className={buttonClassName} disabled={pending}>
          {pending ? "Adicionando…" : "Acrescentar nível"}
        </button>
      </div>
      <CatalogActionFeedback state={state} successTitle="Nível de raciocínio acrescentado" />
    </form>
  );
}

function ReconcileLunaForm({ model }: Readonly<{ model: OpenAiModelCatalogModel }>) {
  const [state, formAction, pending] = useActionState(reconcileOpenAiModelCatalogLunaAction, initialState);
  return (
    <form action={formAction} className="rounded-md border border-amber-300 bg-amber-50 p-3">
      <input type="hidden" name="expectedVersion" value={model.version} />
      <p className="text-sm font-medium text-foreground">Reconciliar identidade histórica Luna</p>
      <p className="mt-1 text-xs text-muted-foreground">Confirma gpt-6-luna na OpenAI, cria a identidade canônica indisponível e retira esta variante das novas seleções em uma operação.</p>
      <button type="submit" className={`${buttonClassName} mt-2`} disabled={pending}>
        {pending ? "Reconciliando…" : "Reconciliar gpt-6-luna"}
      </button>
      <CatalogActionFeedback state={state} successTitle="Luna reconciliado" />
    </form>
  );
}

function ModelAvailabilityForm({ model }: Readonly<{ model: OpenAiModelCatalogModel }>) {
  const [state, formAction, pending] = useActionState(setOpenAiModelCatalogModelAvailabilityAction, initialState);
  const next = !model.availableForSelection;
  const historicalVariant = model.apiKind === "responses_text" &&
    (model.model === "GPT-6-Sol" || model.model === "GPT-6-luna");
  return (
    <form action={formAction} className="rounded-md border border-border bg-background p-3">
      <input type="hidden" name="apiKind" value={model.apiKind} />
      <input type="hidden" name="model" value={model.model} />
      <input type="hidden" name="expectedVersion" value={model.version} />
      <input type="hidden" name="availableForSelection" value={String(next)} />
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-sm font-medium text-foreground">Disponibilidade do modelo</p>
          <p className="mt-1 text-xs text-muted-foreground">{model.availableForSelection ? "Disponível para novas candidatas." : "Indisponível para novas candidatas."}</p>
          {historicalVariant && !model.availableForSelection ? (
            <p className="mt-1 text-xs text-muted-foreground">Identidade histórica preservada; novas seleções usam o identificador canônico.</p>
          ) : null}
        </div>
        <button type="submit" className={buttonClassName} disabled={pending || (historicalVariant && next)}>
          {pending ? "Atualizando…" : next ? "Disponibilizar modelo" : "Indisponibilizar modelo"}
        </button>
      </div>
      <CatalogActionFeedback state={state} successTitle="Disponibilidade atualizada" />
    </form>
  );
}

function ParameterAvailabilityForm({ model, parameter }: Readonly<{ model: OpenAiModelCatalogModel; parameter: OpenAiModelCatalogParameter }>) {
  const [state, formAction, pending] = useActionState(setOpenAiModelCatalogParameterAvailabilityAction, initialState);
  const next = !parameter.availableForSelection;
  return (
    <form action={formAction} className="rounded-md border border-border bg-background p-3">
      <input type="hidden" name="apiKind" value={model.apiKind} />
      <input type="hidden" name="model" value={model.model} />
      <input type="hidden" name="parameterKind" value={parameter.kind} />
      <input type="hidden" name="parameterValue" value={parameter.value} />
      <input type="hidden" name="expectedVersion" value={parameter.version} />
      <input type="hidden" name="availableForSelection" value={String(next)} />
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2">
          <span className="text-sm font-medium text-foreground">{parameterLabel(parameter.kind, parameter.value)}</span>
          <AdminStatusBadge tone={parameter.availableForSelection ? "success" : "neutral"}>
            {parameter.availableForSelection ? "Disponível" : "Indisponível"}
          </AdminStatusBadge>
        </div>
        <button type="submit" className={buttonClassName} disabled={pending}>
          {pending ? "Atualizando…" : next ? "Disponibilizar" : "Indisponibilizar"}
        </button>
      </div>
      <CatalogActionFeedback state={state} successTitle="Parâmetro atualizado" />
    </form>
  );
}

function CatalogActionFeedback({ state, successTitle }: Readonly<{ state: OpenAiModelCatalogActionState; successTitle: string }>) {
  if (state.status === "idle") return null;
  const error = state.status === "error";
  return (
    <div className={`mt-3 rounded-md border p-3 text-sm leading-5 ${error ? "border-red-200 bg-red-50 text-red-900" : "border-green-200 bg-green-50 text-green-900"}`} role={error ? "alert" : "status"} aria-live={error ? "assertive" : "polite"}>
      <p className="font-semibold">{error ? catalogErrorTitle(state.code) : successTitle}</p>
      <p className="mt-1">{state.message}</p>
      {state.code ? <p className="mt-1 font-mono text-xs">Código: {state.code}</p> : null}
    </div>
  );
}

function catalogErrorTitle(code: string | null) {
  if (code === "validation") return "Dados inválidos";
  if (code === "concurrency") return "Alteração concorrente";
  if (code === "unauthorized") return "Acesso não autorizado";
  if (code === "read") return "Leitura do catálogo falhou";
  return "Alteração do catálogo não concluída";
}

function parameterLabel(kind: "reasoning_effort" | "quality", value: string) {
  const labels: Record<string, string> = {
    none: "Nenhum",
    low: kind === "quality" ? "Baixa" : "Baixo",
    medium: kind === "quality" ? "Média" : "Médio",
    high: kind === "quality" ? "Alta" : "Alto",
    xhigh: "Extra-alto",
    max: "Máximo",
  };
  return labels[value] ?? value;
}

function safeId(value: string) {
  return value.replace(/[^a-z0-9_-]+/gi, "-").replace(/^-|-$/g, "");
}
