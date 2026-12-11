"use client";

import { useActionState, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { FeedbackMessage } from "@/components/ui/feedback-message";
import { FormField, FormFieldLabel } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { runImageErasure, type ImageErasureState } from "./image-erasure-action";

const initial: ImageErasureState = { state: "idle" };

export function ImageErasureCard({ accountId, accountSubdomain, accountLabel }: {
  accountId: string; accountSubdomain: string | null; accountLabel: string;
}) {
  const [result, dispatch, pending] = useActionState(runImageErasure.bind(null, accountId, accountSubdomain), initial);
  const [outdated, setOutdated] = useState<ImageErasureState | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const review = useRef<HTMLButtonElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const inventory = result.state === "preview" && result !== outdated ? result : null;
  const hasMatches = inventory && (inventory.baseFiles > 0 || inventory.versionFiles > 0 || inventory.previouslyMarked);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Excluir foto</CardTitle>
        <CardDescription>{accountLabel} · Use o número do pedido, sem dados pessoais.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <form action={dispatch} onInput={() => { if (inventory) setOutdated(inventory); }}
          className="grid gap-3 md:grid-cols-[1fr_2fr_auto] md:items-end">
          <FormField>
            <FormFieldLabel htmlFor="image-erasure-case">Número do caso</FormFieldLabel>
            <Input className="min-h-11" id="image-erasure-case" name="caseId" minLength={3} maxLength={64} required disabled={pending} />
          </FormField>
          <FormField>
            <FormFieldLabel htmlFor="image-erasure-digest">SHA-256 da foto</FormFieldLabel>
            <Input className="min-h-11" id="image-erasure-digest" name="digest" pattern="[a-fA-F0-9]{64}" maxLength={64} required disabled={pending} />
          </FormField>
          <Button className="min-h-11" type="submit" variant="secondary" disabled={pending}>
            Conferir exclusão
          </Button>
        </form>
        {pending && <p className="text-sm text-muted-foreground" role="status">Verificando os arquivos da conta…</p>}
        {!pending && result.state === "error" && <FeedbackMessage tone="error">{result.message}</FeedbackMessage>}
        {!pending && result.state === "verified" && (
          <FeedbackMessage tone="success">
            Arquivos excluídos e conferidos. Caso {result.caseId}. Base: {result.baseFiles} arquivo(s).
            Versões privadas: {result.versionFiles} arquivo(s).
          </FeedbackMessage>
        )}
        {inventory && (
          <div className="space-y-3 text-sm">
            <p role="status">
              Caso {inventory.caseId} · {inventory.baseReferences} referência(s) na Base,
              {" "}{inventory.baseFiles} arquivo(s) da Base e {inventory.versionFiles} cópia(s) em versões privadas.
            </p>
            {inventory.versioning === "versioned" && (
              <FeedbackMessage tone="warning">O Storage mantém histórico de objetos. Trate as versões retidas antes de concluir o pedido.</FeedbackMessage>
            )}
            {!hasMatches && <p className="text-muted-foreground">Nenhum arquivo localizado. Confira a conta e o SHA-256.</p>}
            {hasMatches && inventory.versioning !== "versioned" && (
              <>
                <Button ref={review} variant="secondary" className="min-h-11" disabled={pending} onClick={() => {
                  dialog.current?.showModal();
                  cancel.current?.focus();
                }}>
                  Revisar exclusão
                </Button>
                <dialog ref={dialog} aria-labelledby="image-erasure-confirm-title"
                  onClose={() => review.current?.focus()}
                  onCancel={event => { if (pending) event.preventDefault(); }}
                  className="m-auto w-[min(calc(100%-2rem),36rem)] rounded-lg border border-border bg-card p-5 text-card-foreground backdrop:bg-black/50">
                  <h2 id="image-erasure-confirm-title" className="text-base font-semibold">Excluir foto e cópias?</h2>
                  <p className="mt-2">{accountLabel} · Caso {inventory.caseId}</p>
                  <p className="mt-2 break-all text-xs text-muted-foreground">{inventory.digest}</p>
                  <p className="mt-2">A exclusão permanente cobre {inventory.baseFiles} arquivo(s) da Base e {inventory.versionFiles} cópia(s) em versões privadas.</p>
                  <form action={dispatch} className="mt-4 space-y-3">
                    <input type="hidden" name="operation" value="apply" />
                    <input type="hidden" name="caseId" value={inventory.caseId} />
                    <input type="hidden" name="digest" value={inventory.digest} />
                    {inventory.versioning === "unconfirmed" && (
                      <label className="flex min-h-11 items-center gap-2">
                        <input name="unversioned" type="checkbox" required />
                        Conferi que o histórico de objetos nunca foi ativado nos dois buckets.
                      </label>
                    )}
                    <label className="flex min-h-11 items-center gap-2">
                      <input name="confirmed" type="checkbox" required />
                      Conferi o pedido, a conta, o SHA-256 e os usos localizados.
                    </label>
                    <div className="flex flex-wrap justify-end gap-2">
                      <Button ref={cancel} variant="secondary" className="min-h-11" disabled={pending} onClick={() => dialog.current?.close()}>
                        Cancelar
                      </Button>
                      <Button type="submit" className="min-h-11 bg-destructive text-destructive-foreground hover:bg-destructive/90" disabled={pending}>
                        {pending ? "Excluindo e verificando…" : "Excluir foto e cópias"}
                      </Button>
                    </div>
                  </form>
                </dialog>
              </>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
