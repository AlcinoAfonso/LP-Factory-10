"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { FeedbackMessage } from "@/components/ui/feedback-message";
import { FormField, FormFieldError, FormFieldHint, FormFieldLabel } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import type { pendingSetupWhatsApp } from "../../../../lib/onboarding/niche-agent/dialogue";
import type { PendingSetupConversation as PendingSetupConversationContract } from "../../../../lib/onboarding/pending-setup/contracts";
import { formatWhatsApp, NicheConversation, nicheConversationFieldClass, nicheConversationHeaderClass } from "./NicheConversation";
import {
  completePendingSetupAction,
  conversePendingSetupAction,
  transcribePendingSetupPreviewAction,
  savePendingSetupBusinessDisplayNameAction,
  type PendingSetupActionState,
} from "../pending-setup-actions";

export function PendingSetupConversation({
  accountSubdomain,
  conversation,
  passageEnabled,
  whatsappMode,
  voicePreview,
}: {
  accountSubdomain: string;
  conversation: Pick<PendingSetupConversationContract,
    "id" | "version" | "preferredName" | "preferredNameDeclined" | "businessDisplayName" | "businessNameCandidate" |
    "attendanceEnabled" | "messages" | "stage" | "dialogueState">;
  passageEnabled: boolean;
  whatsappMode: ReturnType<typeof pendingSetupWhatsApp>;
  voicePreview?: boolean;
}) {
  const [completionState, completionAction, isCompletionPending] = useActionState<
    PendingSetupActionState,
    FormData
  >(completePendingSetupAction, { ok: true });
  const [nameState, nameAction, isNamePending] = useActionState<
    PendingSetupActionState,
    FormData
  >(savePendingSetupBusinessDisplayNameAction, { ok: true });
  const attendanceButtonClass = conversation.attendanceEnabled ? "!bg-brand-700 !text-white hover:!bg-brand-700/90" : "";
  const businessNameRef = useRef<HTMLInputElement | null>(null);
  const [whatsApp, setWhatsApp] = useState("");
  const whatsAppComplete = /^\(\d{2}\) 9\d{4}-\d{4}$/u.test(whatsApp);
  useEffect(() => {
    if (nameState.fieldError) businessNameRef.current?.focus();
  }, [nameState.fieldError]);

  const dialogue = conversation.dialogueState;
  const retry = dialogue?.requestId && dialogue.requestId !== dialogue.lastRequestId
    ? conversation.messages.find(message => message.id === dialogue.requestId && message.role === "user") : null;
  const ready = conversation.stage === "ready_to_complete" && (!passageEnabled || Boolean(conversation.businessDisplayName));

  return (
    <main className="mx-auto max-w-3xl px-4 py-8 sm:px-6 sm:py-12">
      <section
        className={cn("overflow-hidden rounded-2xl border shadow-card",
          conversation.attendanceEnabled ? "border-border bg-card text-card-foreground" : "border-surface-border bg-white")}
      >
        {conversation.attendanceEnabled ? (
          <>
            <header className={nicheConversationHeaderClass}>
              <h1 className="text-base font-semibold">Conte sobre seu negócio</h1>
            </header>
            <div className="p-3 sm:p-4">
              <NicheConversation account={accountSubdomain} dialogueId={conversation.id} version={conversation.version}
                messages={conversation.messages} retry={retry} ended={ready}
                whatsappMode={whatsappMode}
                introductoryMessage={conversation.preferredName
                  ? "Sou o Agente Nicho da LP Factory. Olá, " + conversation.preferredName + "! Conte um pouco sobre seu negócio."
                  : conversation.preferredNameDeclined
                    ? "Sou o Agente Nicho da LP Factory. Conte um pouco sobre seu negócio."
                    : "Olá! Sou o Agente Nicho da LP Factory. Como posso chamar você? Se preferir, pode começar falando sobre seu negócio."}
                label="Sua mensagem" branded submit={conversePendingSetupAction}
                voiceAction={voicePreview ? transcribePendingSetupPreviewAction : undefined} />
            </div>
          </>
        ) : null}
        {!conversation.attendanceEnabled && passageEnabled && !conversation.businessDisplayName ? (
          <form action={nameAction} className="border-t border-surface-border px-5 py-5 sm:px-8">
            <ConversationHiddenFields
              accountSubdomain={accountSubdomain}
              conversationId={conversation.id}
              version={conversation.version}
            />
            <FeedbackMessage tone="success">
              Entendimento concluído. Informe o nome que seus clientes devem ver.
            </FeedbackMessage>
            {nameState.formError ? (
              <FeedbackMessage tone="error" className="mt-4">{nameState.formError}</FeedbackMessage>
            ) : null}
            <FormField className="mt-5">
              <FormFieldLabel htmlFor="business_display_name">Nome público do negócio ou profissional</FormFieldLabel>
              <Input
                ref={businessNameRef}
                id="business_display_name"
                name="business_display_name"
                maxLength={120}
                autoComplete="organization"
                required
                disabled={isNamePending}
                aria-invalid={Boolean(nameState.fieldError)}
                aria-describedby={nameState.fieldError ? "business-name-error" : "business-name-hint"}
                className="h-11"
              />
              {nameState.fieldError ? (
                <FormFieldError id="business-name-error">{nameState.fieldError}</FormFieldError>
              ) : (
                <FormFieldHint id="business-name-hint">Use o nome pelo qual você quer ser conhecido pelos clientes.</FormFieldHint>
              )}
            </FormField>
            <Button type="submit" disabled={isNamePending} className={cn("mt-5 min-h-11", attendanceButtonClass)}>
              {isNamePending ? "Salvando…" : "Salvar e continuar"}
            </Button>
          </form>
        ) : null}

        {ready ? (
          <form action={completionAction} className="border-t border-surface-border px-5 py-5 sm:px-8">
            <ConversationHiddenFields
              accountSubdomain={accountSubdomain}
              conversationId={conversation.id}
              version={conversation.version}
            />
            <FeedbackMessage tone="success" className={conversation.attendanceEnabled ? "!text-foreground" : undefined}>
              {conversation.attendanceEnabled
                ? "Dados do negócio confirmados e salvos."
                : "Entendimento concluído. Falta apenas confirmar a passagem para a próxima etapa."}
            </FeedbackMessage>
            {completionState.formError ? (
              <FeedbackMessage tone="error" className={cn("mt-4", conversation.attendanceEnabled && "!text-foreground")}>
                {completionState.formError}
              </FeedbackMessage>
            ) : null}
            {conversation.attendanceEnabled ? (
              <FormField className="mt-5">
                <FormFieldLabel htmlFor="completion-whatsapp">WhatsApp para contato com a LP Factory (opcional)</FormFieldLabel>
                <Input id="completion-whatsapp" name="whatsapp_contact" type="tel" inputMode="numeric"
                  autoComplete="tel" placeholder="(99) 99999-9999" maxLength={15} value={whatsApp}
                  onChange={event => setWhatsApp(formatWhatsApp(event.target.value))} disabled={isCompletionPending}
                  className={cn("min-h-11", nicheConversationFieldClass)}
                  aria-describedby={whatsApp && !whatsAppComplete ? "completion-whatsapp-hint" : undefined} />
                {whatsApp && !whatsAppComplete ? (
                  <FormFieldHint id="completion-whatsapp-hint">Número incompleto. Você pode seguir sem informar.</FormFieldHint>
                ) : null}
              </FormField>
            ) : null}
            <Button type="submit" disabled={isCompletionPending} className={cn("mt-5 min-h-11", attendanceButtonClass)}>
              {isCompletionPending ? "Concluindo…" : conversation.attendanceEnabled ? "Ver página comercial" : "Continuar para a próxima etapa"}
            </Button>
          </form>
        ) : null}
      </section>
    </main>
  );
}

function ConversationHiddenFields({
  accountSubdomain,
  conversationId,
  version,
}: {
  accountSubdomain: string;
  conversationId: string;
  version: number;
}) {
  return (
    <>
      <input type="hidden" name="account_subdomain" value={accountSubdomain} />
      <input type="hidden" name="conversation_id" value={conversationId} />
      <input type="hidden" name="expected_version" value={version} />
    </>
  );
}
