"use client";

import { useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { FeedbackMessage } from "@/components/ui/feedback-message";

type Operation = "archive" | "unarchive" | "recover";
type Action = (id: string) => Promise<{ error: string }>;

export function LandingPageHistoryAction({ operation, number, action, disabled = false }: {
  operation: Operation; number?: number; action: Action; disabled?: boolean;
}) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const descriptionId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const requestId = useRef("");
  const labels = {
    archive: {
      action: "Arquivar",
      title: "Arquivar esta Landing Page?",
      description: "Ela sai da lista operacional. Você poderá consultar o histórico e desarquivá-la pelo filtro Arquivada.",
      confirm: "Arquivar Landing Page",
      pending: "Arquivando…",
    },
    unarchive: {
      action: "Desarquivar",
      title: "Desarquivar esta Landing Page?",
      description: "Ela volta à lista operacional e poderá ser editada.",
      confirm: "Desarquivar Landing Page",
      pending: "Desarquivando…",
    },
    recover: {
      action: "Recuperar versão",
      title: `Recuperar versão ${number}?`,
      description: "A recuperação cria uma nova versão com esse conteúdo e preserva todo o histórico.",
      confirm: "Criar versão recuperada",
      pending: "Recuperando…",
    },
  }[operation];

  async function confirm() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await action(requestId.current);
      if (result?.error) {
        setError(result.error);
      } else {
        requestId.current = "";
        dialog.current?.close();
      }
    } catch {
      setError("Não foi possível confirmar a operação. Tente novamente.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2">
      <Button ref={trigger} type="button" variant="secondary" className="min-h-11" aria-haspopup="dialog"
        disabled={disabled} onClick={() => {
          if (operation === "recover") requestId.current ||= crypto.randomUUID();
          setError("");
          dialog.current?.showModal();
        }}>
        {labels.action}
      </Button>
      <dialog ref={dialog} aria-label={labels.title} aria-describedby={descriptionId}
        onCancel={(event) => { if (busy) event.preventDefault(); }}
        onClose={() => trigger.current?.focus({ preventScroll: true })}
        className="m-auto w-[calc(100%-2rem)] max-w-md rounded-md border border-border bg-background p-4 text-foreground backdrop:bg-black/50 sm:p-5">
        <div className="space-y-3">
          <h2 className="text-base font-semibold">{labels.title}</h2>
          <p id={descriptionId} className="text-sm text-muted-foreground">{labels.description}</p>
          {error && <FeedbackMessage tone="error">{error}</FeedbackMessage>}
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="secondary" className="min-h-11" disabled={busy}
              onClick={() => dialog.current?.close()}>Cancelar</Button>
            <Button type="button" className="min-h-11" disabled={busy} onClick={confirm}>
              {busy ? labels.pending : labels.confirm}
            </Button>
          </div>
        </div>
      </dialog>
    </div>
  );
}
