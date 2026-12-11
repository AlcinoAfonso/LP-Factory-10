"use client";

import { useActionState, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { FeedbackMessage } from "@/components/ui/feedback-message";
import { LoadingState } from "@/components/ui/loading-state";
import type { CreativeGeneration } from "../../../../../lib/landing-pages/creative-dialogue-persistence";
import type { CreativeConversation as Conversation } from "../../../../../lib/landing-pages/creative-operations";
import { CreativeImageWarning } from "../_components/CreativeImageWarning";
import { creativeConversationAction } from "./creative-actions";

type CreativeView = Conversation & {
  pending: { retryAt: number } | null;
  failedTurnIds: string[];
  generation: {
    state: CreativeGeneration["state"]; retryAt: number; hasDelivery: boolean; occurrenceClosed: boolean;
    background: boolean; canQueryProvider: boolean;
  } | null;
};

const feedback = {
  busy: "Já há uma operação em andamento. Aguarde a atualização.",
  unavailable: "Não foi possível concluir esta ação agora. Confira o estado da página antes de tentar novamente.",
  stale: "A criação já foi solicitada. Confira o estado atualizado da página.",
  invalid: "Não foi possível iniciar esta ação.",
};

export function CreativeConversation({ conversation, saved, account, landingPageId, canEdit, canSend, brief = false }: {
  conversation: CreativeView; saved: boolean; account: string; landingPageId: string; canEdit: boolean; canSend: boolean; brief?: boolean;
}) {
  const router = useRouter();
  const [activeIntent, setActiveIntent] = useState<FormDataEntryValue | null>(null);
  const [now, setNow] = useState<number | null>(null);
  const [result, dispatch, pending] = useActionState(async (_previous: {
    status: Awaited<ReturnType<typeof creativeConversationAction>>;
    intent: FormDataEntryValue | null;
  } | null, form: FormData) => {
    const intent = form.get("intent");
    setActiveIntent(intent);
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
  const creating = generation?.state === "generating" && (generation.background || now === null || now < generation.retryAt);
  const awaitingAcceptance = creating && generation.background && !generation.canQueryProvider;
  const acceptanceUnconfirmed = awaitingAcceptance && now !== null && now >= generation.retryAt;
  const saving = generation?.state === "saving" && generation.retryAt !== 0 && (now === null || now < generation.retryAt);
  const waiting = pending || turning || creating || saving;
  const canStart = !saved && !turn && !generation && canSend;

  useEffect(() => {
    if (!waiting) return;
    const timer = window.setInterval(() => {
      setNow(Date.now());
      router.refresh();
    }, 8000);
    return () => window.clearInterval(timer);
  }, [waiting, router]);

  const retrySave = generation?.state === "saving" && !saving;
  const showSaving = saving || (pending && activeIntent === "recover" && retrySave);
  const recovery = canEdit && (
    turn && !turning ? "Atualizar status"
      : retrySave ? "Tentar salvar novamente"
        : (generation?.state === "generating" && (!creating || generation.canQueryProvider || acceptanceUnconfirmed)) ||
          (generation?.state === "uncertain" && generation.canQueryProvider) ||
          (saved && generation && !generation.occurrenceClosed) ||
          (generation?.state === "failed" && !generation.occurrenceClosed)
          ? "Atualizar status" : null
  );
  const status = result?.status;
  const actionFeedback = typeof status === "string" && status in feedback ? feedback[status as keyof typeof feedback] : null;
  const issues = status && typeof status !== "string" ? status : null;

  return (
    <section aria-labelledby="creative-conversation" className="min-w-0 space-y-4 rounded-md border border-border p-4">
      <h2 id="creative-conversation" className="text-base font-semibold">Especialista Criativo</h2>
      <details className="text-sm">
        <summary className="min-h-11 cursor-pointer py-2.5 font-medium">Nicho da Landing Page</summary>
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
            </li>
          ))}
        </ol>
      )}
      {turning && <LoadingState label="Concluindo operação anterior…" />}
      {!saved && !showSaving && !acceptanceUnconfirmed && (creating || (pending && activeIntent !== "recover")) && (
        <LoadingState label={!creating ? "Preparando sua Landing Page…" :
          awaitingAcceptance ? "Aguardando confirmação do envio…" : "Criando sua Landing Page…"} />
      )}
      {!saved && acceptanceUnconfirmed && (
        <FeedbackMessage tone="warning">Ainda não foi possível confirmar o início da criação.</FeedbackMessage>
      )}
      {!saved && showSaving && <LoadingState label="Salvando sua Landing Page…" />}
      {!saved && retrySave && !showSaving && <FeedbackMessage tone="warning">A criação terminou. O salvamento ainda precisa ser confirmado.</FeedbackMessage>}
      {!saved && generation?.background && (creating || showSaving || retrySave) &&
        <p className="text-sm text-muted-foreground">Você pode sair e voltar depois para acompanhar o resultado. A página será salva como rascunho.</p>}
      {!saved && generation?.state === "uncertain" && (
        <FeedbackMessage tone="warning">{generation.hasDelivery
          ? "Não foi possível recuperar todos os arquivos da entrega. O registro da Landing Page e o histórico existente foram preservados."
          : "Não foi possível confirmar o resultado da criação. O registro da Landing Page e o histórico existente foram preservados."}</FeedbackMessage>
      )}
      {!saved && generation?.state === "failed" && (
        <FeedbackMessage tone="error">A criação terminou sem uma entrega válida. O registro da Landing Page e o histórico existente foram preservados.</FeedbackMessage>
      )}
      {!saved && generation?.state === "generating" && !creating && (
        <FeedbackMessage tone="warning">A criação está sem confirmação. Atualize o status para conferir o resultado.</FeedbackMessage>
      )}
      {turn && !turning && <FeedbackMessage tone="warning">A operação anterior ficou sem confirmação. Atualize o status para continuar.</FeedbackMessage>}
      {recovery && (
        <form action={dispatch}>
          <input type="hidden" name="intent" value="recover" />
          <Button type="submit" variant="secondary" disabled={pending} className="min-h-11">{recovery}</Button>
        </form>
      )}
      {!saved && !turn && !generation && canEdit && (!brief || canSend) && (
        <form action={dispatch} className="space-y-2">
          <input type="hidden" name="intent" value={brief ? "start_brief" : "create"} />
          {!canSend && <p className="text-sm text-muted-foreground">O Especialista Criativo está indisponível no momento.</p>}
          {issues ? <CreativeImageWarning account={account} issues={issues} disabled={!canStart || pending} /> : (
            <Button type="submit" disabled={!canStart || pending} className="min-h-11">
              {pending ? "Preparando…" : brief ? "Tentar iniciar a geração" : "Criar Landing Page"}
            </Button>
          )}
        </form>
      )}
      {actionFeedback && <FeedbackMessage tone="warning">{actionFeedback}</FeedbackMessage>}
    </section>
  );
}
