"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { FeedbackMessage } from "@/components/ui/feedback-message";
import { LoadingState } from "@/components/ui/loading-state";
import { Select } from "@/components/ui/select";
import {
  manualEditFontSize, manualEditQuery, manualEditSaveLimit, manualEditSaveResult, readManualEditDestination, readManualEditFrameEvent,
  type ManualEditCommand, type ManualEditFrameEvent, type ManualEditMaterialReference, type ManualEditSelection, type ManualEditStyle,
} from "../../../../../lib/landing-pages/manual-edit-protocol";
import { confirmedManualEdits, type DraftField, type ManualEditDraft } from "../../../../../lib/landing-pages/manual-edit-snapshot";
import { connectLandingPagePreview } from "../../../../../lib/landing-pages/preview-bridge";
import { useDefinitionDialogHistory } from "../_components/use-definition-dialog-history";
import { LandingPageEditFields } from "./LandingPageEditFields";
import { LandingPageEditReview, type ReviewDetail } from "./LandingPageEditReview";
import { LandingPageEditorIcon } from "./LandingPageEditorIcon";
import { LandingPageImagePicker } from "./LandingPageImagePicker";
import { previewFrameWidthClass, type LandingPageViewport } from "./preview-frame-width";

type FrameState = "loading" | "ready" | "failed";
type EditSelection = ManualEditSelection & { unavailable?: boolean };
type SaveSnapshot = Extract<ManualEditFrameEvent, { type: "save-snapshot" }>;
const incompatibleDraft = "Algumas alterações não puderam ser reproduzidas. Revise ou desfaça as mudanças incompatíveis e tente novamente. Seu rascunho foi mantido.";

export function LandingPageManualEditor({ src, version, mode }: { src: string; version: number; mode: LandingPageViewport }) {
  const router = useRouter();
  const [editTarget, setEditTarget] = useState<{ src: string; version: number } | null>(null);
  const open = editTarget !== null;
  const [viewport, setViewport] = useState(mode);
  const [frameState, setFrameState] = useState<FrameState>("loading");
  const [attempt, setAttempt] = useState(0);
  const [selection, setSelection] = useState<EditSelection | null>(null);
  const [draft, setDraft] = useState<ManualEditDraft>(new Map());
  const [reviewDetails, setReviewDetails] = useState(new Map<number, ReviewDetail>());
  const [reviewing, setReviewing] = useState(false);
  const dirty = draft.size > 0;
  const changeCount = [...draft.values()].reduce((sum, fields) => sum + Object.keys(fields).length, 0);
  const [hasUnappliedEdits, setHasUnappliedEdits] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const [saved, setSaved] = useState<{ href: string; id: string; number: number } | null>(null);
  const edits = useRef<ManualEditDraft>(new Map());
  const materials = useRef(new Map<number, ManualEditMaterialReference>());
  const saveSequence = useRef(0);
  const saveRequest = useRef<{ id: number; timeout?: number } | null>(null);
  const lastAttempt = useRef<{ signature: string; body: string } | null>(null);
  const savedExit = useRef(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const reviewTrigger = useRef<HTMLButtonElement>(null);
  const editPanel = useRef<HTMLDivElement>(null);
  const returningFromReview = useRef(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const discard = useRef<HTMLDialogElement>(null);
  const continueEditing = useRef<HTMLButtonElement>(null);
  const port = useRef<MessagePort | null>(null);
  const disconnect = useRef<(() => void) | null>(null);
  const backFromFrame = useRef(requestBack);
  const closeHistory = useDefinitionDialogHistory(open, requestBack);
  const invalidDraft = [...draft.values()].some(fields =>
    (fields.destination !== undefined && readManualEditDestination(fields.destination) === null) ||
    (fields.size !== undefined && (!fields.size || Number(fields.size) < manualEditFontSize.min || Number(fields.size) > manualEditFontSize.max)));
  const editorLocked = saving || unconfirmed;
  const canSave = dirty && (unconfirmed || (frameState === "ready" && !invalidDraft && !hasUnappliedEdits));
  useLayoutEffect(() => { backFromFrame.current = requestBack; });

  useEffect(() => {
    if (reviewing || !returningFromReview.current) return;
    returningFromReview.current = false;
    (selection ? editPanel.current : reviewTrigger.current)?.focus({ preventScroll: true });
  }, [reviewing, selection]);

  useEffect(() => {
    if (!open) return;
    const root = document.documentElement;
    const previousOverflow = root.style.overflow;
    root.style.overflow = "hidden";
    return () => {
      root.style.overflow = previousOverflow;
      disconnect.current?.();
    };
  }, [open]);

  useEffect(() => {
    if (!dirty) return;
    function preventLoss(event: BeforeUnloadEvent) {
      if (!edits.current.size) return;
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener("beforeunload", preventLoss);
    return () => window.removeEventListener("beforeunload", preventLoss);
  }, [dirty]);

  function requestClose() {
    if (saveRequest.current || discard.current?.open) return;
    if (edits.current.size === 0) {
      dialog.current?.close();
      return;
    }
    discard.current?.showModal();
    continueEditing.current?.focus();
  }

  function requestBack() {
    if (discard.current?.open || !reviewing) requestClose();
    else if (!editorLocked) resumeEditing();
  }

  function resumeEditing() {
    returningFromReview.current = true;
    setReviewing(false);
  }

  function send(command: ManualEditCommand, transfer: Transferable[] = []) {
    port.current?.postMessage(command, transfer);
  }

  function updateDraft(id: number, property: DraftField, value?: string, original?: string) {
    const fields = { ...edits.current.get(id) };
    if (value === undefined) delete fields[property];
    else fields[property] = value;
    const next = new Map(edits.current);
    if (Object.keys(fields).length) next.set(id, fields);
    else next.delete(id);
    edits.current = next;
    setDraft(next);
    setReviewDetails((details) => {
      const updated = new Map(details);
      if (!next.has(id)) updated.delete(id);
      else {
        const detail = details.get(id) ?? { ...(selection?.review ?? { sectionId: 0, sectionLabel: "Página" }), originals: {} };
        const originals = { ...detail.originals };
        if (value === undefined) delete originals[property];
        else if (original !== undefined) originals[property] = original;
        updated.set(id, { ...detail, originals });
      }
      return updated;
    });
  }

  function editStyle(property: ManualEditStyle, value: string, original: string | null) {
    const appearance = selection?.appearance;
    if (!appearance || selection.unavailable) return;
    const numeric = property === "size" || property === "weight";
    const restore = value === original || (numeric && value !== "" && original !== null && Number(value) === Number(original));
    updateDraft(appearance.id, property, restore ? undefined : value, original ?? "transparent");
    if (!restore && property === "size" &&
        (!value || Number(value) < manualEditFontSize.min || Number(value) > manualEditFontSize.max)) return;
    send({ type: "style", id: appearance.id, property, value: restore ? null : numeric ? Number(value) : value });
  }

  function saveFailed(note: string, uncertain = false) {
    const timeout = saveRequest.current?.timeout;
    if (timeout !== undefined) window.clearTimeout(timeout);
    saveRequest.current = null;
    setSaving(false);
    setUnconfirmed(uncertain);
    setSaveMessage(note);
  }

  async function submitSave(versionSrc: string, body: string) {
    try {
      const response = await fetch(versionSrc + "/salvar", {
        method: "POST", headers: { "Content-Type": "application/json" }, body,
        credentials: "same-origin", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(310_000),
      });
      if (response.status === 422) {
        saveFailed(incompatibleDraft);
        return;
      }
      if (response.status === 404) {
        saveFailed("Não foi possível acessar esta versão para salvar. O rascunho foi mantido.");
        return;
      }
      if (response.status === 409) {
        saveFailed("Esta Landing Page foi arquivada. O rascunho foi mantido.");
        return;
      }
      if (!response.ok) throw new Error("save_unconfirmed");
      const confirmed = manualEditSaveResult.parse(await response.json());
      const href = `${window.location.pathname}?versao=${confirmed.id}#landing-page-preview`;
      savedExit.current = true;
      saveRequest.current = null;
      edits.current = new Map();
      setSaving(false);
      setDraft(edits.current);
      setSaved({ href, id: confirmed.id, number: confirmed.versionNumber });
      dialog.current?.close();
      router.replace(href);
    } catch {
      saveFailed("Não foi possível confirmar o salvamento. Seu rascunho foi mantido. Tente novamente.", true);
    }
  }

  function saveSnapshot(event: SaveSnapshot, versionSrc: string) {
    const pending = saveRequest.current;
    if (!pending || pending.id !== event.request || pending.timeout === undefined) return;
    window.clearTimeout(pending.timeout);
    saveRequest.current = { id: pending.id };
    const changes = confirmedManualEdits(event.changes, edits.current, materials.current);
    if (!changes) {
      saveFailed(incompatibleDraft);
      return;
    }
    const signature = JSON.stringify(changes);
    if (lastAttempt.current?.signature !== signature) {
      const body = JSON.stringify({ requestId: crypto.randomUUID(), changes });
      if (new TextEncoder().encode(body).byteLength > manualEditSaveLimit.bytes) {
        saveFailed("O conjunto de alterações é grande demais para salvar de uma vez. O rascunho foi mantido.");
        return;
      }
      lastAttempt.current = { signature, body };
    }
    void submitSave(versionSrc, lastAttempt.current.body);
  }

  function requestSave() {
    if (!editTarget || !reviewing || saveRequest.current || !canSave) return;
    const id = ++saveSequence.current;
    setSaveMessage(null);
    setSaving(true);
    if (unconfirmed && lastAttempt.current) {
      saveRequest.current = { id };
      void submitSave(editTarget.src, lastAttempt.current.body);
      return;
    }
    const timeout = window.setTimeout(() => saveFailed("A prévia não respondeu. Seu rascunho foi mantido. Tente novamente."), 5_000);
    saveRequest.current = { id, timeout };
    send({ type: "save-snapshot", request: id });
  }

  function connect(frame: HTMLIFrameElement, versionSrc: string) {
    if (!frame.contentWindow) return;
    if (disconnect.current) {
      disconnect.current();
      setFrameState("failed");
      return;
    }

    const channel = new MessageChannel();
    port.current = channel.port1;
    function fail() {
      disconnect.current?.();
      setFrameState("failed");
    }
    let ready = false;
    const timeout = window.setTimeout(fail, 30_000);
    channel.port1.onmessage = ({ data }: MessageEvent<unknown>) => {
      const event = readManualEditFrameEvent(data);
      if (!event) return;
      if (event.type === "ready") {
        ready = true;
        window.clearTimeout(timeout);
        setFrameState("ready");
      } else if (ready && event.type === "selection") {
        setMessage(null);
        setSelection(event);
      } else if (ready && event.type === "close") {
        if (discard.current?.open) discard.current.close();
        else backFromFrame.current();
      } else if (ready && event.type === "unavailable") {
        setSelection((current) => current &&
          (current.id === event.id || current.textId === event.id || current.appearance?.id === event.id)
          ? { ...current, unavailable: true } : current);
        if (edits.current.has(event.id)) setHasUnappliedEdits(true);
      } else if (ready && event.type === "empty") {
        setMessage("Nenhum elemento selecionável está visível.");
      } else if (ready && event.type === "save-snapshot") {
        saveSnapshot(event, versionSrc);
      }
    };
    const stopFiles = connectLandingPagePreview(frame.contentWindow, versionSrc, fail, channel.port2);
    disconnect.current = () => {
      window.clearTimeout(timeout);
      stopFiles();
      channel.port1.close();
      port.current = null;
      disconnect.current = null;
    };
  }

  function editText(text: string) {
    if (!selection?.textId || selection.unavailable) return;
    setMessage(null);
    updateDraft(selection.textId, "text", text === selection.text ? undefined : text, selection.text);
    send({ type: "text", id: selection.textId, text });
  }

  function editDestination(value: string) {
    if (!selection?.destination || selection.unavailable) return;
    const destination = readManualEditDestination(value);
    updateDraft(selection.id, "destination", destination === selection.destination ? undefined : value, selection.destination);
    if (destination !== null) send({ type: "destination", id: selection.id, value: destination });
  }

  return (
    <>
      <Button ref={trigger} type="button" variant="secondary" aria-haspopup="dialog"
        className="min-h-11 border border-border" onClick={() => {
          setViewport(mode);
          setFrameState("loading");
          setEditTarget({ src, version });
          dialog.current?.showModal();
        }}>
        Editar manualmente
      </Button>
      {saved && (
        <p role="status" className="text-sm text-muted-foreground">
          Versão {saved.number} salva. {!src.endsWith("/" + saved.id) && <a href={saved.href} className="underline">Abrir versão</a>}
        </p>
      )}
      <dialog ref={dialog} aria-labelledby="landing-page-edit-title"
        onCancel={(event) => {
          if (event.target !== event.currentTarget) return;
          event.preventDefault();
          requestBack();
        }}
        onClose={(event) => {
          if (event.target !== event.currentTarget) return;
          disconnect.current?.();
          edits.current = new Map();
          materials.current.clear();
          lastAttempt.current = null;
          setEditTarget(null);
          setDraft(edits.current);
          setReviewDetails(new Map());
          setReviewing(false);
          setHasUnappliedEdits(false);
          setSelection(null);
          setMessage(null);
          setSaveMessage(null);
          setUnconfirmed(false);
          if (savedExit.current) savedExit.current = false;
          else {
            closeHistory();
            trigger.current?.focus({ preventScroll: true });
          }
        }}
        className="fixed inset-0 !m-0 h-dvh max-h-none w-full max-w-none overflow-hidden border-0 bg-background p-0 text-foreground">
        {editTarget && (
          <div className="flex h-full flex-col">
            <header className="relative z-10 flex shrink-0 items-center justify-between gap-2 px-2.5 py-1 ring-1 ring-border sm:flex-wrap sm:px-4 sm:py-2">
              <div className="min-w-0">
                <h2 id="landing-page-edit-title" className="text-sm font-semibold leading-tight sm:text-base">Editar página</h2>
                <p className="text-xs text-muted-foreground sm:text-sm">Versão {editTarget.version}</p>
              </div>
              <div className="flex shrink-0 items-center gap-1 sm:gap-2">
                <Select aria-label="Modo de visualização da edição" value={viewport}
                  disabled={editorLocked}
                  onChange={(event) => setViewport(event.target.value === "mobile" ? "mobile" : "desktop")}
                  className="min-h-11 w-[5rem] max-w-28 !px-1.5 text-xs sm:w-full sm:!px-3 sm:text-sm">
                  <option value="desktop">Desktop</option>
                  <option value="mobile">Celular</option>
                </Select>
                {!reviewing && <Button ref={reviewTrigger} type="button" className="min-h-11 gap-1 whitespace-nowrap !px-2 max-sm:text-xs sm:!px-3"
                  aria-label={`Revisar alterações (${changeCount})`} disabled={!canSave} onClick={() => { setSaveMessage(null); setReviewing(true); }}>
                  Revisar<span className="hidden sm:inline">alterações</span>{dirty && ` (${changeCount})`}
                </Button>}
                <Button type="button" variant="secondary" aria-label="Fechar edição" title="Fechar edição"
                  className="min-h-11 min-w-11 border border-border px-0 sm:px-4" disabled={saving} onClick={requestClose}>
                  <span className="sm:hidden"><LandingPageEditorIcon name="close" /></span>
                  <span className="hidden sm:inline">Fechar edição</span>
                </Button>
              </div>
            </header>
            {saveMessage && <div className="relative z-10 shrink-0 px-3 py-1"><FeedbackMessage tone="error">{saveMessage}</FeedbackMessage></div>}
            <div className="flex min-h-0 flex-1 flex-col xl:flex-row">
              <div role="region" aria-label="Prévia editável da Landing Page" tabIndex={0} inert={editorLocked}
                className="min-h-0 min-w-0 flex-1 overflow-x-auto bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
                {frameState === "loading" && <LoadingState label="Carregando prévia de edição…" />}
                {frameState === "failed" && (
                  <div className="space-y-2 p-3">
                    <FeedbackMessage tone="error">Não foi possível carregar a prévia de edição.</FeedbackMessage>
                    {!dirty && <Button type="button" variant="secondary" className="min-h-11" onClick={() => {
                      setSelection(null);
                      setMessage(null);
                      setFrameState("loading");
                      setAttempt((next) => next + 1);
                    }}>Recarregar prévia</Button>}
                  </div>
                )}
                <iframe key={attempt} src={`${editTarget.src}?${manualEditQuery}=1`} title="Landing Page em edição"
                  sandbox="allow-scripts" referrerPolicy="no-referrer" onLoad={(event) => connect(event.currentTarget, editTarget.src)}
                  className={`h-full w-full border-0 bg-white ${frameState === "ready" ? "block" : "hidden"} ${previewFrameWidthClass[viewport]}`} />
              </div>
              {reviewing && <div className="relative flex max-h-[48dvh] shrink-0 flex-col ring-1 ring-border xl:max-h-none xl:w-80">
                <LandingPageEditReview draft={draft} details={reviewDetails} changeCount={changeCount} version={editTarget.version}
                  saving={saving} unconfirmed={unconfirmed} canSave={canSave}
                  onLocate={(id) => send({ type: "locate-change", id })} onContinue={resumeEditing} onSave={requestSave} />
              </div>}
              <div ref={editPanel} tabIndex={-1} hidden={reviewing} role="region" aria-label="Controles de edição"
                className="relative max-h-[34dvh] shrink-0 space-y-1.5 overflow-y-auto px-2.5 py-1 ring-1 ring-border sm:max-h-[42dvh] sm:space-y-2 sm:px-4 sm:py-2 xl:max-h-none xl:w-80">
                <div className="flex items-center justify-between gap-1 sm:block sm:space-y-2">
                  <p role="status" className="text-xs text-muted-foreground sm:text-sm">
                    {saving ? "Salvando alterações…" : dirty ? "Rascunho nesta sessão." : "As alterações ficam nesta sessão."}
                  </p>
                  {frameState === "ready" && (
                    <div className="flex shrink-0 gap-0.5 sm:gap-1">
                      <Button type="button" variant="secondary" className="min-h-11 min-w-11 px-0 sm:px-2"
                        disabled={editorLocked}
                        aria-label="Selecionar elemento anterior" title="Selecionar elemento anterior"
                        onClick={() => send({ type: "select", direction: "previous" })}>
                        <span className="sm:hidden"><LandingPageEditorIcon name="previous" /></span>
                        <span className="hidden sm:inline">Anterior</span>
                      </Button>
                      <Button type="button" variant="secondary" className="min-h-11 min-w-11 px-0 sm:px-2"
                        disabled={editorLocked}
                        aria-label="Selecionar próximo elemento" title="Selecionar próximo elemento"
                        onClick={() => send({ type: "select", direction: "next" })}>
                        <span className="sm:hidden"><LandingPageEditorIcon name="next" /></span>
                        <span className="hidden sm:inline">Próximo</span>
                      </Button>
                    </div>
                  )}
                </div>
                {selection ? (
                  <>
                    <LandingPageEditFields selection={selection} draft={draft}
                      disabled={editorLocked || frameState !== "ready" || Boolean(selection.unavailable)}
                      onTarget={(id) => send({ type: "target", id })}
                      onText={editText} onDestination={editDestination} onStyle={editStyle} />
                    {selection.kind === "image" && (
                      <LandingPageImagePicker key={selection.id} src={editTarget.src}
                        name={draft.get(selection.id)?.image}
                        disabled={editorLocked || frameState !== "ready" || Boolean(selection.unavailable)}
                        onImage={(bytes, mime, name, reference) => {
                          materials.current.set(selection.id, reference);
                          updateDraft(selection.id, "image", name);
                          send({ type: "image", id: selection.id, bytes, mime }, [bytes]);
                        }}
                        onReset={() => {
                          materials.current.delete(selection.id);
                          updateDraft(selection.id, "image");
                          send({ type: "image-reset", id: selection.id });
                        }} />
                    )}
                  </>
                ) : frameState === "ready" && (
                  <p className="text-sm text-muted-foreground">Selecione um elemento na prévia para editar.</p>
                )}
                {message && <FeedbackMessage tone="warning">{message}</FeedbackMessage>}
                {(hasUnappliedEdits || selection?.unavailable) && (
                  <FeedbackMessage tone="warning">
                    {hasUnappliedEdits
                      ? "A página mudou e parte do rascunho ficou fora da prévia."
                      : "Este elemento mudou na visualização. Selecione-o novamente para continuar."}
                  </FeedbackMessage>
                )}
              </div>
            </div>
          </div>
        )}
        <dialog ref={discard} aria-labelledby="landing-page-discard-title" aria-describedby="landing-page-discard-description"
          className="w-[calc(100%-2rem)] max-w-sm space-y-3 rounded-lg border border-border bg-background p-4 text-foreground shadow-lg backdrop:bg-black/50">
          <h3 id="landing-page-discard-title" className="text-base font-semibold">Descartar alterações?</h3>
          <p id="landing-page-discard-description" className="text-sm text-muted-foreground">As alterações desta sessão serão perdidas.</p>
          <div className="flex flex-wrap gap-2">
            <Button ref={continueEditing} type="button" className="min-h-11" onClick={() => discard.current?.close()}>
              Continuar editando
            </Button>
            <Button type="button" variant="secondary" className="min-h-11" onClick={() => {
              discard.current?.close();
              dialog.current?.close();
            }}>Descartar alterações</Button>
          </div>
        </dialog>
      </dialog>
    </>
  );
}
