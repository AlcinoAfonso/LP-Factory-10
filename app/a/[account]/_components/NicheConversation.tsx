"use client";

import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, useTransition, type FormEvent, type Ref } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { FeedbackMessage } from "@/components/ui/feedback-message";
import { FormField, FormFieldHint, FormFieldLabel } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { AssistantMessageText } from "./AssistantMessageText";
import { useNicheVoice, type NicheVoiceControl } from "./useNicheVoice";
import type { NicheVoiceAction } from "@/onboarding/niche-agent/voice-contract";

type Message = Readonly<{ id: string; role: "user" | "assistant"; content: string }>;
type Submission = Readonly<{ account: string; dialogueId: string | null; version: number; requestId: string; content: string }>;

export const nicheConversationHeaderClass = "bg-brand-dark-900 px-4 py-3 text-white sm:px-6";
export const nicheConversationFieldClass = "!border-muted-foreground/80";

export function formatWhatsApp(raw: string) {
  const digits = raw.replace(/\D/g, "").slice(0, 11);
  if (!digits) return "";
  if (digits.length <= 2) return "(" + digits;
  return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}${digits.length > 7 ? "-" + digits.slice(7) : ""}`;
}

export function NicheConversation({
  account, dialogueId, version, messages, retry, introductoryMessage, label, ended, whatsappMode, focusOnOpen, submit,
  branded = false, voiceAction, voiceControl,
}: {
  account: string;
  dialogueId: string | null;
  version: number;
  messages: readonly Message[];
  retry?: Message | null;
  introductoryMessage: string;
  label: string;
  ended?: boolean;
  whatsappMode?: "correction";
  focusOnOpen?: boolean;
  branded?: boolean;
  voiceAction?: NicheVoiceAction;
  voiceControl?: Ref<NicheVoiceControl>;
  submit: (input: Submission) => Promise<{ ok: true } | { ok: false; message: string }>;
}) {
  const router = useRouter();
  const input = useRef<HTMLTextAreaElement>(null);
  const contactInput = useRef<HTMLInputElement>(null);
  const retryButton = useRef<HTMLButtonElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const restoreFocus = useRef(false);
  const [draft, setDraft] = useState("");
  const [whatsApp, setWhatsApp] = useState("");
  const [correctingWhatsApp, setCorrectingWhatsApp] = useState(false);
  const [failed, setFailed] = useState<Pick<Submission, "requestId" | "content"> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const voiceButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (focusOnOpen) (input.current ?? retryButton.current)?.focus();
  }, [focusOnOpen]);

  useEffect(() => {
    if (correctingWhatsApp) contactInput.current?.focus();
  }, [correctingWhatsApp]);

  useEffect(() => {
    if (!draft.trim() && !whatsApp) return;
    const here = window.location.href;
    const entry = window.history.state;
    const discard = () => window.confirm("Sair desta conversa e descartar a mensagem ainda não enviada?");
    const keepDraft = (event: BeforeUnloadEvent) => event.preventDefault();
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
      const current = new URL(here);
      if (destination.origin === current.origin && destination.href.split("#")[0] !== current.href.split("#")[0] && !discard()) {
        event.preventDefault();
        event.stopPropagation();
      }
    }
    window.addEventListener("beforeunload", keepDraft);
    window.addEventListener("popstate", onBack, true);
    document.addEventListener("click", onNavigate, true);
    return () => {
      window.removeEventListener("beforeunload", keepDraft);
      window.removeEventListener("popstate", onBack, true);
      document.removeEventListener("click", onNavigate, true);
    };
  }, [draft, whatsApp]);

  useEffect(() => {
    if (follow.current && log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [messages]);

  const showWhatsApp = whatsappMode === "correction" && correctingWhatsApp;
  const whatsAppComplete = showWhatsApp && /^\(\d{2}\) 9\d{4}-\d{4}$/u.test(whatsApp);
  const pendingMessage = retry ? { requestId: retry.id, content: retry.content } : failed;
  const composing = !pendingMessage && !ended;
  const voice = useNicheVoice({
    account, dialogueId, version, action: composing && !pending ? voiceAction : undefined,
    onText: text => setDraft(current => current ? current + "\n" + text : text),
  });
  useImperativeHandle(voiceControl, () => ({ cancel: voice.cancel, hasAudio: voice.hasAudio }));
  const recording = voice.phase === "recording";
  const voiceBusy = voice.phase !== "idle";
  const voiceStatus = voice.phase === "permission" ? "Aguardando microfone…"
    : recording ? "Gravando" : voice.phase === "transcribing" ? "Transcrevendo…" : null;
  const voiceLabel = recording ? "Parar gravação e transcrever" : voiceBusy ? "Cancelar gravação" : "Gravar áudio";
  const sendable = Boolean(draft.trim() || whatsAppComplete);
  useLayoutEffect(() => {
    const field = input.current;
    if (!branded || !composing || !field || CSS.supports("field-sizing", "content")) return;
    function resize() {
      if (!field) return;
      field.style.height = "auto";
      field.style.height = `${field.scrollHeight}px`;
    }
    resize();
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, [branded, composing, draft]);
  useEffect(() => {
    if (composing && restoreFocus.current) {
      input.current?.focus();
      restoreFocus.current = false;
    }
  }, [composing]);

  function cancelRecording() {
    voice.cancel();
    voiceButton.current?.focus();
  }

  function send(event: FormEvent) {
    event.preventDefault();
    if (pending || ended || voice.isBusy() || (!pendingMessage && !draft.trim() && !whatsAppComplete)) return;
    const content = [draft.trim(), whatsAppComplete && "WhatsApp para contato: " + whatsApp].filter(Boolean).join("\n");
    if (!pendingMessage && content.length > 4000) {
      setError("Reduza a mensagem para continuar.");
      return;
    }
    const submission = pendingMessage ?? { requestId: crypto.randomUUID(), content };
    setError(null);
    startTransition(async () => {
      try {
        const result = await submit({ ...submission, account, dialogueId, version });
        if (result.ok) {
          restoreFocus.current = input.current === null;
          setDraft("");
          setWhatsApp("");
          setCorrectingWhatsApp(false);
          setFailed(null);
          input.current?.focus();
        } else {
          setFailed(submission);
          setError(result.message);
        }
      } catch {
        setFailed(submission);
        setError("Não foi possível continuar agora. Tente novamente.");
      }
      router.refresh();
    });
  }

  const assistantBubble = cn("max-w-[92%] rounded-xl border border-border px-4 py-3 sm:max-w-[85%]",
    branded && "w-fit rounded-bl-sm bg-background");
  const userBubble = cn("ml-auto max-w-[92%] rounded-xl px-4 py-3 sm:max-w-[85%]",
    branded ? "w-fit rounded-br-sm bg-accent" : "bg-muted");
  const authorClass = "mb-1 text-xs font-semibold text-muted-foreground";
  const actionClass = "size-11 shrink-0 !rounded-full !p-0";
  const secondaryActionClass = "!text-foreground hover:!bg-accent";
  const primaryActionClass = "!bg-brand-700 !text-white hover:!bg-brand-700/90";
  const messageField = <>
    <FormFieldLabel htmlFor="niche-message" className={branded ? "sr-only" : undefined}>{label}</FormFieldLabel>
    <Textarea ref={input} id="niche-message" value={draft} onChange={event => setDraft(event.target.value)}
      maxLength={4000} rows={branded ? 2 : 3} readOnly={pending} placeholder={branded ? "Escreva sua mensagem…" : undefined}
      className={branded ? "max-h-[min(9rem,26dvh)] !min-h-14 resize-none overflow-y-auto !rounded-none !border-0 !bg-transparent !px-2 !pt-2 !pb-0 !text-base leading-6 focus-visible:!ring-0 focus-visible:!ring-offset-0 [field-sizing:content]" : undefined} />
  </>;

  return (
    <div className={branded ? "space-y-3" : "space-y-4"}>
      <div ref={log} className={cn("overflow-y-auto",
        branded ? "max-h-[min(48dvh,26rem)] space-y-3 rounded-xl bg-surface-app p-3 dark:bg-muted"
          : "max-h-[55vh] space-y-4 pr-1")} role="log"
        aria-label="Histórico da conversa" tabIndex={0}
        onScroll={event => {
          const view = event.currentTarget;
          follow.current = view.scrollHeight - view.scrollTop - view.clientHeight < 60;
        }}>
        {!messages.length ? branded ? (
          <div className={assistantBubble}>
            <p className={authorClass}>LP Factory</p>
            <p className="text-sm text-foreground [overflow-wrap:anywhere]">{introductoryMessage}</p>
          </div>
        ) : <p className="text-sm text-foreground">{introductoryMessage}</p> : null}
        {messages.map(message => (
          <div key={message.id} className={message.role === "user" ? userBubble : assistantBubble}>
            <p className={cn("mb-1 text-xs font-semibold",
              branded && message.role === "user" ? "text-accent-foreground" : "text-muted-foreground")}>
              {message.role === "user" ? "Você" : "LP Factory"}
            </p>
            <p className={cn("whitespace-pre-wrap break-words text-sm [overflow-wrap:anywhere]",
              branded && message.role === "user" ? "text-accent-foreground" : "text-foreground")}>
              {message.role === "assistant" ? <AssistantMessageText text={message.content} /> : message.content}
            </p>
          </div>
        ))}
      </div>
      {ended ? null : (
        <form onSubmit={send} className="space-y-3">
          {error ? <FeedbackMessage tone="error" className={branded ? "!text-foreground" : undefined}>{error}</FeedbackMessage> : null}
          {pendingMessage && !error && !pending ? <p role="status" className="text-sm text-muted-foreground">
            A conversa tem uma mensagem aguardando resposta.
          </p> : null}
          {pending ? <p role="status" className="text-sm text-muted-foreground">Preparando a resposta…</p> : null}
          {composing ? branded ? <>
            <div className={cn("rounded-2xl border bg-background p-1.5 has-[textarea:focus-visible]:ring-2 has-[textarea:focus-visible]:ring-ring",
              nicheConversationFieldClass)}>
              {messageField}
              {voiceAction || sendable ? <div className="flex min-h-11 items-center justify-between gap-1">
                <div className="min-w-0 px-2 text-xs text-muted-foreground sm:text-sm">
                  <span role="status" aria-atomic="true" className={voiceStatus ? undefined : "sr-only"}>
                    {voiceStatus ?? (!voice.notice?.error && voice.notice?.text ? "Transcrição no rascunho." : null)}
                  </span>
                  {recording ? <span aria-hidden="true" className="ml-1 whitespace-nowrap tabular-nums">
                    {Math.floor(voice.elapsed / 60)}:{String(voice.elapsed % 60).padStart(2, "0")}
                  </span> : null}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {recording ? <Button type="button" variant="secondary" className={cn(actionClass, secondaryActionClass)} aria-label="Cancelar gravação"
                    onClick={cancelRecording}>
                    <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                      <path d="m6 6 12 12M18 6 6 18" />
                    </svg>
                  </Button> : null}
                  {voiceAction ? <Button ref={voiceButton} type="button" variant="secondary"
                    className={cn(actionClass, recording ? primaryActionClass : secondaryActionClass)}
                    aria-label={voiceLabel} disabled={pending}
                    onClick={recording ? voice.stop : voiceBusy ? cancelRecording : voice.start}>
                    <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                      {recording ? <rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" stroke="none" />
                        : voiceBusy ? <path d="m6 6 12 12M18 6 6 18" /> : <>
                          <rect x="9" y="2" width="6" height="13" rx="3" />
                          <path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3m-3 0h6" />
                        </>}
                    </svg>
                  </Button> : null}
                  {sendable ? <Button type="submit" aria-label="Enviar mensagem" disabled={pending || voiceBusy}
                    className={cn(actionClass, primaryActionClass)}>
                    <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M12 19V5m-6 6 6-6 6 6" />
                    </svg>
                  </Button> : null}
                </div>
              </div> : null}
            </div>
            {voice.notice?.error ? <FeedbackMessage tone="error" className="!text-foreground">{voice.notice.text}</FeedbackMessage> : null}
            {draft.length > 4000 ? <FormFieldHint>Reduza a mensagem para até 4.000 caracteres antes de enviar.</FormFieldHint> : null}
          </> : <FormField>{messageField}</FormField> : null}
          {showWhatsApp && !pendingMessage ? <FormField>
            <FormFieldLabel htmlFor="niche-whatsapp">WhatsApp para contato com a LP Factory (opcional)</FormFieldLabel>
            <Input ref={contactInput} id="niche-whatsapp" type="tel" inputMode="numeric" autoComplete="tel"
              placeholder="(99) 99999-9999" maxLength={15} value={whatsApp}
              aria-describedby={whatsApp && !whatsAppComplete ? "niche-whatsapp-hint" : undefined}
              onChange={event => setWhatsApp(formatWhatsApp(event.target.value))} disabled={pending}
              className={branded ? cn("min-h-11", nicheConversationFieldClass) : undefined} />
            {whatsApp && !whatsAppComplete ? <FormFieldHint id="niche-whatsapp-hint">
              Número incompleto. A conversa pode continuar sem ele.
            </FormFieldHint> : null}
          </FormField> : null}
          {(!branded || pendingMessage) ? <Button ref={retryButton} className={cn("min-h-11",
            branded && "w-full !bg-brand-700 !text-white hover:!bg-brand-700/90")}
            type="submit" disabled={pending || voiceBusy || (!pendingMessage && !sendable)}>
            {pendingMessage ? "Tentar novamente" : "Enviar mensagem"}
          </Button> : null}
          {whatsappMode === "correction" && !showWhatsApp && !pendingMessage ? (
            <Button variant="secondary" className={cn("min-h-11", branded ? "!text-foreground hover:!bg-accent" : "ml-2")}
              disabled={pending} onClick={() => setCorrectingWhatsApp(true)}>
              Corrigir WhatsApp
            </Button>
          ) : null}
        </form>
      )}
    </div>
  );
}
