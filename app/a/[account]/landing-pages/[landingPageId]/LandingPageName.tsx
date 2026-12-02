"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { FeedbackMessage } from "@/components/ui/feedback-message";
import { FormFieldLabel } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { renameLandingPageAction } from "../_components/management-actions";
import { useDefinitionDialogHistory } from "../_components/use-definition-dialog-history";

export function LandingPageName({ account, landingPageId, name, fallback, canRename }: {
  account: string; landingPageId: string; name: string | null; fallback: string; canRename: boolean;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, startTransition] = useTransition();
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const edit = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const editing = draft !== null;
  const dirty = editing && draft.trim() !== (name ?? "");
  const closeHistory = useDefinitionDialogHistory(editing, cancel);

  useEffect(() => {
    if (editing) input.current?.focus();
  }, [editing]);

  useEffect(() => {
    if (!dirty && !pending) return;
    function preventLoss(event: BeforeUnloadEvent) {
      event.preventDefault();
    }
    function confirmNavigation(event: MouseEvent) {
      if (!(event.target instanceof Element) || !event.target.closest("a[href]") ||
          event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      if (pending || !window.confirm("Descartar a alteração no nome?")) event.preventDefault();
    }
    window.addEventListener("beforeunload", preventLoss);
    document.addEventListener("click", confirmNavigation, true);
    return () => {
      window.removeEventListener("beforeunload", preventLoss);
      document.removeEventListener("click", confirmNavigation, true);
    };
  }, [dirty, pending]);

  function close() {
    setDraft(null);
    setError(null);
    setConfirmDiscard(false);
    closeHistory();
    edit.current?.focus();
  }

  function cancel() {
    if (pending) return;
    if (dirty) setConfirmDiscard(true);
    else close();
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h1 className="min-w-0 text-2xl font-semibold text-foreground [overflow-wrap:anywhere]">{name ?? fallback}</h1>
        {canRename && <Button ref={edit} variant="secondary" type="button" className="min-h-11"
          aria-expanded={editing} onClick={() => {
            if (editing) input.current?.focus();
            else {
              setSaved(false);
              setDraft(name ?? "");
            }
          }}>Editar nome</Button>}
      </div>
      {editing && (
        <form className="max-w-xl space-y-2" onSubmit={(event) => {
          event.preventDefault();
          if (!dirty || !draft.trim() || pending || confirmDiscard) return;
          setError(null);
          startTransition(async () => {
            try {
              const result = await renameLandingPageAction(account, landingPageId, draft);
              if (result.error) setError(result.error);
              else {
                close();
                setSaved(true);
              }
            } catch {
              setError("Não foi possível salvar o nome. Tente novamente.");
            }
          });
        }} onKeyDown={(event) => {
          if (event.key !== "Escape" || event.nativeEvent.isComposing || pending) return;
          event.preventDefault();
          if (confirmDiscard) {
            setConfirmDiscard(false);
            input.current?.focus();
          } else cancel();
        }}>
          <FormFieldLabel htmlFor="landing-page-management-name">Nome da Landing Page</FormFieldLabel>
          <Input ref={input} id="landing-page-management-name" value={draft} required className="min-h-11"
            readOnly={pending || confirmDiscard} onChange={(event) => setDraft(event.target.value)} />
          {error && <FeedbackMessage tone="error">{error}</FeedbackMessage>}
          {confirmDiscard ? (
            <div className="space-y-2">
              <p role="status" className="text-sm text-muted-foreground">Descartar a alteração no nome?</p>
              <div className="flex flex-wrap gap-2">
                <Button type="button" className="min-h-11" onClick={() => {
                  setConfirmDiscard(false);
                  input.current?.focus();
                }}>Continuar editando</Button>
                <Button type="button" variant="secondary" className="min-h-11" onClick={close}>Descartar alteração</Button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              <Button type="submit" className="min-h-11" disabled={pending || !dirty || !draft.trim()}>
                {pending ? "Salvando…" : "Salvar"}
              </Button>
              <Button type="button" variant="secondary" className="min-h-11" disabled={pending} onClick={cancel}>Cancelar</Button>
            </div>
          )}
        </form>
      )}
      {saved && <p role="status" className="text-sm text-muted-foreground">Nome atualizado.</p>}
    </div>
  );
}
