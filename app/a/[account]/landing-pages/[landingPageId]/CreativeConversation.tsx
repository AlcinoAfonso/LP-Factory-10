"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { FeedbackMessage } from "@/components/ui/feedback-message";
import { LoadingState } from "@/components/ui/loading-state";
import { Textarea } from "@/components/ui/textarea";
import type { CreativeGeneration } from "../../../../../lib/landing-pages/creative-dialogue-persistence";
import type { CreativeConversation as Conversation } from "../../../../../lib/landing-pages/creative-operations";
import { creativeConversationAction } from "./creative-actions";

type CreativeView = Conversation & {
  pending: { retryAt: number } | null;
  failedTurnIds: string[];
  generation: { state: CreativeGeneration["state"]; retryAt: number; hasDelivery: boolean; occurrenceClosed: boolean } | null;
};

const feedback = {
  busy: "Já há uma operação em andamento. Aguarde a atualização da conversa.",
  unavailable: "Não foi possível concluir esta ação agora. Confira o estado da conversa antes de tentar novamente.",
  stale: "Esta síntese já mudou ou foi confirmada. Confira o histórico atualizado.",
  invalid: "Confira a mensagem e tente novamente.",
};

export function CreativeConversation({ conversation, saved, account, landingPageId, canEdit, canSend }: {
  conversation: CreativeView; saved: boolean; account: string; landingPageId: string; canEdit: boolean; canSend: boolean;
}) {
  const router = useRouter();
  const composer = useRef<HTMLTextAreaElement>(null);
  const refocus = useRef(false);
  const [draft, setDraft] = useState({ id: "", text: "" });
  const [activeIntent, setActiveIntent] = useState<FormDataEntryValue | null>(null);
  const [now, setNow] = useState<number | null>(null);
  const sent = conversation.messages.some(({ id }) => id === draft.id);
  const message = sent ? "" : draft.text;
  const [result, dispatch, pending] = useActionState(async (_previous: {
    status: Awaited<ReturnType<typeof creativeConversationAction>>;
    intent: FormDataEntryValue | null;
  } | null, form: FormData) => {
    const intent = form.get("intent");
    setActiveIntent(intent);
    if (intent === "send") {
      const id = draft.id || crypto.randomUUID();
      form.set("messageId", id);
      setDraft({ id, text: message });
      refocus.current = true;
    }
    try {
      return { intent, status: await creativeConversationAction(account, landingPageId, form) };
    } catch {
      router.refresh();
      return { intent, status: "unavailable" as const };
    }
  }, null);

  const generation = conversation.generation;
  const turn = conversation.pending;
  const turning = !!turn && (now === null || now < turn.retryAt);
  const creating = generation?.state === "generating" && (now === null || now < generation.retryAt);
  const saving = generation?.state === "saving" && generation.retryAt !== 0 && (now === null || now < generation.retryAt);
  const waiting = pending || turning || creating || saving;
  const proposed = conversation.messages.at(-1);
  const canApprove = !saved && !turn && !generation && proposed?.synthesis && proposed.role === "assistant";
  const canCompose = canSend && !turn && !conversation.approval;
  useDraftProtection(!!message.trim());

  useEffect(() => {
    if (!waiting) return;
    const timer = window.setInterval(() => {
      setNow(Date.now());
      router.refresh();
    }, 8000);
    return () => window.clearInterval(timer);
  }, [waiting, router]);

  useEffect(() => {
    if (!waiting && canCompose && refocus.current) {
      refocus.current = false;
      composer.current?.focus({ preventScroll: true });
    }
  }, [waiting, canCompose]);

  const retrySave = generation?.state === "saving" && !saving;
  const showSaving = saving || (pending && activeIntent === "recover" && retrySave);
  const recovery = canEdit && (
    turn && !turning ? "Retomar conversa"
      : retrySave ? "Tentar salvar novamente"
        : (generation?.state === "generating" && !creating) ||
          (saved && generation && !generation.occurrenceClosed) ||
          (generation?.state === "failed" && !generation.occurrenceClosed)
          ? "Atualizar status" : null
  );
  const actionFeedback = result && result.status in feedback ? feedback[result.status as keyof typeof feedback] : null;
  const showComposer = !saved && !conversation.approval && canEdit;

  return (
    <section aria-labelledby="creative-conversation" className="min-w-0 space-y-4 rounded-md border border-border p-4">
      <h2 id="creative-conversation" className="text-base font-semibold">Especialista Criativo</h2>
      <details className="text-sm">
        <summary className="min-h-11 cursor-pointer py-2.5 font-medium">Contexto da conversa</summary>
        <p className="text-muted-foreground [overflow-wrap:anywhere]">{conversation.niche}</p>
      </details>
      {conversation.messages.length > 0 && (
        <ol aria-label="Histórico da conversa" className="space-y-3">
          {conversation.messages.map((item) => (
            <li key={item.id} className="rounded-md bg-muted p-3 text-sm">
              <p className="font-medium">{item.role === "user" ? "Você" : "Especialista Criativo"}</p>
              {item.synthesis && <p className="mt-1 font-medium">Tarefas para aprovação</p>}
              <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{item.text}</p>
              {conversation.failedTurnIds.includes(item.id) && (
                <p className="mt-2 text-muted-foreground">Mensagem registrada. A resposta não foi confirmada.</p>
              )}
              {conversation.approval?.messageId === item.id && <p className="mt-2 text-muted-foreground">Tarefas aprovadas</p>}
              {canApprove && proposed.id === item.id && canEdit && (
                <form action={dispatch} className="mt-3">
                  <input type="hidden" name="intent" value="create" />
                  <input type="hidden" name="synthesisId" value={item.id} />
                  <Button type="submit" disabled={!canSend || pending} className="h-auto min-h-11 whitespace-normal">
                    {conversation.approval ? "Criar Landing Page" : "Aprovar tarefas e criar Landing Page"}
                  </Button>
                </form>
              )}
            </li>
          ))}
        </ol>
      )}
      {(turning || (pending && activeIntent === "send")) && <LoadingState label="Preparando resposta…" />}
      {!saved && !showSaving && (creating || (pending && activeIntent === "create")) && <LoadingState label="Criando Landing Page…" />}
      {!saved && showSaving && <LoadingState label="Salvando Landing Page…" />}
      {!saved && retrySave && !showSaving && <FeedbackMessage tone="warning">A criação foi concluída. O salvamento ainda não foi confirmado.</FeedbackMessage>}
      {!saved && generation?.state === "uncertain" && (
        <FeedbackMessage tone="warning">{generation.hasDelivery
          ? "Não foi possível recuperar todos os arquivos da entrega. A conversa e as tarefas foram preservadas."
          : "Não foi possível confirmar o resultado da criação. A conversa e as tarefas foram preservadas."}</FeedbackMessage>
      )}
      {!saved && generation?.state === "failed" && (
        <FeedbackMessage tone="error">A criação terminou sem uma entrega válida. A conversa e as tarefas foram preservadas.</FeedbackMessage>
      )}
      {!saved && generation?.state === "generating" && !creating && (
        <FeedbackMessage tone="warning">A criação está sem confirmação. Atualize o status para conferir o resultado.</FeedbackMessage>
      )}
      {turn && !turning && <FeedbackMessage tone="warning">O envio ficou sem confirmação. Retome a conversa para continuar.</FeedbackMessage>}
      {recovery && (
        <form action={dispatch}>
          <input type="hidden" name="intent" value="recover" />
          <Button type="submit" variant="secondary" disabled={pending} className="min-h-11">{recovery}</Button>
        </form>
      )}
      {showComposer && (
        <form action={dispatch} className="space-y-3">
          <input type="hidden" name="intent" value="send" />
          {!canSend && (
            <p id="creative-conversation-availability" className="text-sm text-muted-foreground">
              O Especialista Criativo está indisponível. Você pode retomar por esta Landing Page.
            </p>
          )}
          <label className="block space-y-1 text-sm font-medium">
            <span>Sua mensagem</span>
            <Textarea ref={composer} name="message" value={message} disabled={!canCompose || pending} rows={3}
              aria-describedby={!canSend ? "creative-conversation-availability" : undefined}
              onChange={(event) => setDraft({ id: "", text: event.target.value })} />
          </label>
          <Button type="submit" disabled={!canCompose || pending || !message.trim()} className="min-h-11">
            {pending && !turning ? "Aguarde…" : "Enviar mensagem"}
          </Button>
        </form>
      )}
      {actionFeedback && <FeedbackMessage tone="warning">{actionFeedback}</FeedbackMessage>}
    </section>
  );
}

function useDraftProtection(unsent: boolean) {
  useEffect(() => {
    if (!unsent) return;
    const here = window.location.href;
    const entry = window.history.state;
    const discard = () => window.confirm("Sair desta conversa e descartar a mensagem ainda não enviada?");
    const warnOnUnload = (event: BeforeUnloadEvent) => event.preventDefault();
    function onBack(event: PopStateEvent) {
      if (window.location.href === here || discard()) return;
      event.stopImmediatePropagation();
      window.history.pushState(entry, "", here);
    }
    function onNavigate(event: MouseEvent) {
      if (event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href]") : null;
      if (!link || (link.target && link.target !== "_self") || link.hasAttribute("download")) return;
      const destination = new URL(link.href);
      if (destination.origin === window.location.origin && destination.href.split("#")[0] !== here.split("#")[0] && !discard()) {
        event.preventDefault();
        event.stopPropagation();
      }
    }
    window.addEventListener("beforeunload", warnOnUnload);
    window.addEventListener("popstate", onBack, true);
    document.addEventListener("click", onNavigate, true);
    return () => {
      window.removeEventListener("beforeunload", warnOnUnload);
      window.removeEventListener("popstate", onBack, true);
      document.removeEventListener("click", onNavigate, true);
    };
  }, [unsent]);
}
