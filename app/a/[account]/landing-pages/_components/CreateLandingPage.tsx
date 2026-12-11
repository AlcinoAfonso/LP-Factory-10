"use client";

import { useActionState, useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { FeedbackMessage } from "@/components/ui/feedback-message";
import { FormField, FormFieldHint, FormFieldLabel } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  audiences, audienceDetails, funnelStages, orderVisitorActions, promotionDetails,
  promotions, suggestManagementName, trafficSources, visitorActions,
} from "../../../../../lib/landing-pages/task-definition";
import { createLandingPageAction } from "./management-actions";
import { CreativeImageWarning } from "./CreativeImageWarning";
import { useDefinitionDialogHistory } from "./use-definition-dialog-history";

const unavailable = {
  viewer: "Sua permissão nesta conta permite consultar as Landing Pages.",
  niche_required: "Defina o nicho oficial da conta para criar a Landing Page.",
  unavailable: "A abertura de novas Landing Pages está indisponível no momento.",
};

type CreationEntry = { state: "ready"; businessName: string } | { state: keyof typeof unavailable };
type Answers = {
  funnelStage: keyof typeof funnelStages | "";
  promotion: keyof typeof promotions | "";
  promotionDetail: string;
  audience: keyof typeof audiences | "";
  audienceDetail: string;
  visitorAction: keyof typeof visitorActions | "";
  visitorActionDetail: string;
  trafficSource: keyof typeof trafficSources | "";
  trafficSourceDetail: string;
  additionalInstructions: string;
  name: string | null;
};
const emptyAnswers: Answers = {
  funnelStage: "", promotion: "", promotionDetail: "", audience: "", audienceDetail: "",
  visitorAction: "", visitorActionDetail: "", trafficSource: "", trafficSourceDetail: "", additionalInstructions: "", name: null,
};
const titleId = "landing-page-definition-title";

function TaskSelect<K extends string>({ name, label, value, options, onChange, children, optional = false }: {
  name: string;
  label: string;
  value: K | "";
  options: Record<K, string>;
  onChange: (value: K | "") => void;
  children?: ReactNode;
  optional?: boolean;
}) {
  const id = "landing-page-" + name;
  const selected = value ? options[value] : null;
  const showHint = selected && selected.length > 42;
  return (
    <FormField className="gap-1">
      <FormFieldLabel htmlFor={id}>{label}</FormFieldLabel>
      <Select id={id} name={name} value={value} required={!optional} className="min-h-11"
        aria-describedby={showHint ? id + "-hint" : undefined}
        onChange={(event) => onChange(event.target.value as K | "")}>
        <option value="" disabled={!optional}>{optional ? "Sem definição" : "Selecione uma opção"}</option>
        {children ?? Object.entries(options).map(([key, text]) => <option key={key} value={key}>{String(text)}</option>)}
      </Select>
      {showHint && <FormFieldHint id={id + "-hint"} className="sm:sr-only">{selected}</FormFieldHint>}
    </FormField>
  );
}

function TaskDetail({ name, label, value, onChange, optional = false }: {
  name: string; label: string; value: string; onChange: (value: string) => void; optional?: boolean;
}) {
  const id = "landing-page-" + name;
  return (
    <FormField className="gap-1">
      <FormFieldLabel htmlFor={id}>{label}</FormFieldLabel>
      <Input id={id} name={name} value={value} onChange={(event) => onChange(event.target.value)}
        required={!optional} maxLength={optional ? 200 : undefined} className="min-h-11" />
    </FormField>
  );
}

export function CreateLandingPage({ account, landingPageId, entry }: {
  account: string; landingPageId: string; entry: CreationEntry;
}) {
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const discard = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [answers, setAnswers] = useState(emptyAnswers);
  const [result, dispatch, pending] = useActionState(createLandingPageAction.bind(null, account), null);
  const [dismissedError, setDismissedError] = useState(false);
  const dirty = Object.values(answers).some((value) => value !== "" && value !== null);
  const closeHistory = useDefinitionDialogHistory(open, requestClose);

  useEffect(() => {
    if (!open) return;
    const modal = dialog.current;
    if (modal && !modal.open) {
      modal.showModal();
      modal.querySelector("select")?.focus({ preventScroll: true });
    }
  }, [open]);

  useEffect(() => {
    if (!open || (!dirty && !pending)) return;
    function preventLoss(event: BeforeUnloadEvent) {
      event.preventDefault();
    }
    window.addEventListener("beforeunload", preventLoss);
    return () => window.removeEventListener("beforeunload", preventLoss);
  }, [open, dirty, pending]);

  function close() {
    discard.current?.close();
    dialog.current?.close();
    setOpen(false);
    setAnswers(emptyAnswers);
    setDismissedError(true);
    closeHistory();
    trigger.current?.focus({ preventScroll: true });
  }

  function requestClose() {
    if (pending) return;
    if (dirty) {
      if (!discard.current?.open) discard.current?.showModal();
    }
    else close();
  }

  function change<K extends keyof Answers>(key: K, value: Answers[K]) {
    setAnswers((current) => ({ ...current, [key]: value }));
  }

  const createLabel = (
    <>
      <span className="sm:hidden"><span aria-hidden="true">+ </span>Criar</span>
      <span className="hidden sm:inline">Criar Landing Page</span>
    </>
  );

  if (entry.state !== "ready") {
    return (
      <div className="space-y-1">
        <Button disabled className="min-h-11 px-3 sm:px-4" aria-label="Criar Landing Page" aria-describedby="create-landing-page-status">{createLabel}</Button>
        <p id="create-landing-page-status" className="text-sm text-muted-foreground">{unavailable[entry.state]}</p>
      </div>
    );
  }

  const { priority, alternatives } = orderVisitorActions(answers.funnelStage);
  const name = answers.name ?? suggestManagementName(entry.businessName, answers.funnelStage, answers.visitorAction);
  const promotionLabel = promotionDetails[answers.promotion as keyof typeof promotionDetails];
  const audienceLabel = audienceDetails[answers.audience as keyof typeof audienceDetails];
  const issues = !dismissedError && result && typeof result !== "string" ? result : null;

  return (
    <>
      <Button ref={trigger} type="button" className="min-h-11 px-3 sm:px-4" aria-label="Criar Landing Page" onClick={() => setOpen(true)}>{createLabel}</Button>
      {open && (
        <dialog ref={dialog} aria-labelledby={titleId} aria-describedby="landing-page-definition-intro"
          className="m-auto max-h-[calc(100dvh-1rem)] w-[calc(100dvw-1rem)] max-w-xl overflow-y-auto overscroll-contain rounded-xl border border-border bg-background p-0 text-foreground shadow-xl backdrop:bg-black/40"
          onCancel={(event) => { event.preventDefault(); requestClose(); }}
          onClick={(event) => {
            if (event.target !== event.currentTarget) return;
            const rect = event.currentTarget.getBoundingClientRect();
            if (event.clientX < rect.left || event.clientX > rect.right ||
                event.clientY < rect.top || event.clientY > rect.bottom) requestClose();
          }}>
          <header className="flex items-start justify-between gap-2 border-b border-border px-3 py-2 sm:px-5 sm:py-3">
            <div className="space-y-1">
              <h2 id={titleId} className="text-lg font-semibold">Definir tarefas da Landing Page</h2>
              <p id="landing-page-definition-intro" className="text-sm text-muted-foreground">
                As informações da sua Base de Comunicação serão utilizadas na criação.
              </p>
            </div>
            <Button type="button" variant="secondary" className="min-h-11 shrink-0 px-2" disabled={pending} onClick={requestClose}>Fechar</Button>
          </header>
          <form action={dispatch} onSubmit={() => setDismissedError(false)} className="px-3 pb-3 pt-3 sm:px-5 sm:pb-5">
            <input type="hidden" name="landingPageId" value={landingPageId} />
            <fieldset disabled={pending} className="space-y-3">
              <TaskSelect name="funnelStage" label="Em qual etapa do funil deseja atuar?" value={answers.funnelStage}
                options={funnelStages} onChange={(value) => change("funnelStage", value)} />
              <TaskSelect name="promotion" label="O que deseja promover nesta página?" value={answers.promotion}
                options={promotions} onChange={(value) => setAnswers((current) => ({ ...current, promotion: value, promotionDetail: "" }))} />
              {promotionLabel && <TaskDetail name="promotionDetail" label={promotionLabel} value={answers.promotionDetail}
                onChange={(value) => change("promotionDetail", value)} />}
              <TaskSelect name="audience" label="Qual público deseja alcançar?" value={answers.audience}
                options={audiences} onChange={(value) => setAnswers((current) => ({ ...current, audience: value, audienceDetail: "" }))} />
              {audienceLabel && <TaskDetail name="audienceDetail" label={audienceLabel} value={answers.audienceDetail}
                onChange={(value) => change("audienceDetail", value)} />}
              <TaskSelect name="visitorAction" label="O que deseja que o visitante faça?" value={answers.visitorAction}
                options={visitorActions} onChange={(value) => setAnswers((current) => ({ ...current, visitorAction: value, visitorActionDetail: "" }))}>
                {priority.length > 0 && <optgroup label="Sugestões para esta etapa">
                  {priority.map((action) => <option key={action} value={action}>{visitorActions[action]}</option>)}
                </optgroup>}
                <optgroup label={priority.length ? "Outras ações" : "Ações"}>
                  {alternatives.map((action) => <option key={action} value={action}>{visitorActions[action]}</option>)}
                </optgroup>
              </TaskSelect>
              {answers.visitorAction === "other" && <TaskDetail name="visitorActionDetail" label="Qual outra ação?"
                value={answers.visitorActionDetail} onChange={(value) => change("visitorActionDetail", value)} />}
              <TaskSelect name="trafficSource" label="Origem do tráfego (opcional)" value={answers.trafficSource}
                options={trafficSources} optional
                onChange={(value) => setAnswers((current) => ({ ...current, trafficSource: value, trafficSourceDetail: "" }))} />
              {(answers.trafficSource === "multiple" || answers.trafficSource === "other") &&
                <TaskDetail name="trafficSourceDetail" optional
                  label={answers.trafficSource === "multiple" ? "Quais canais? (opcional)" : "Qual outra origem? (opcional)"}
                  value={answers.trafficSourceDetail} onChange={(value) => change("trafficSourceDetail", value)} />}
              <FormField className="gap-1">
                <FormFieldLabel htmlFor="landing-page-instructions">Orientações adicionais <span className="font-normal">(opcional)</span></FormFieldLabel>
                <Textarea id="landing-page-instructions" name="additionalInstructions" rows={2} className="min-h-16"
                  value={answers.additionalInstructions} onChange={(event) => change("additionalInstructions", event.target.value)} />
              </FormField>
              <FormField className="gap-1">
                <FormFieldLabel htmlFor="landing-page-name">Nome da Landing Page</FormFieldLabel>
                <Input id="landing-page-name" name="name" required value={name} className="min-h-11"
                  aria-describedby="landing-page-name-help" onChange={(event) => change("name", event.target.value)} />
                <FormFieldHint id="landing-page-name-help">Nome sugerido pelo sistema. Você pode mantê-lo ou editar agora ou depois.</FormFieldHint>
              </FormField>
            </fieldset>
            {pending && <p className="mt-2 text-sm text-muted-foreground" role="status">Verificando imagens e preparando sua Landing Page…</p>}
            {typeof result === "string" && !dismissedError && <FeedbackMessage tone="error" className="mt-2">{result}</FeedbackMessage>}
            {issues && <CreativeImageWarning account={account} issues={issues} disabled={pending} />}
            <div className="mt-3 flex flex-wrap justify-end gap-2">
              <Button type="button" variant="secondary" className="min-h-11" disabled={pending} onClick={requestClose}>Cancelar</Button>
              {!issues && <Button type="submit" className="min-h-11" disabled={pending}>Criar Landing Page</Button>}
            </div>
          </form>
        </dialog>
      )}
      <dialog ref={discard} aria-labelledby="landing-page-discard-title"
        className="m-auto w-[calc(100%-2rem)] max-w-md rounded-xl border border-border bg-background p-4 text-foreground shadow-xl backdrop:bg-black/40">
        <h2 id="landing-page-discard-title" className="text-lg font-semibold">Descartar alterações?</h2>
        <p className="mt-2 text-sm text-muted-foreground">As tarefas preenchidas serão descartadas.</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button type="button" className="min-h-11" onClick={() => discard.current?.close()}>Continuar editando</Button>
          <Button type="button" variant="secondary" className="min-h-11" onClick={close}>Descartar alterações</Button>
        </div>
      </dialog>
    </>
  );
}
