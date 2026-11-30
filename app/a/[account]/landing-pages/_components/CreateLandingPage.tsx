"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { FeedbackMessage } from "@/components/ui/feedback-message";
import { openCreativeDialogueAction } from "./open-creative-dialogue";

const unavailable = {
  viewer: "Sua permissão nesta conta permite consultar as Landing Pages.",
  niche_required: "Defina o nicho oficial da conta para iniciar a conversa.",
  unavailable: "A abertura de novas Landing Pages está indisponível no momento.",
};

export function CreateLandingPage({ account, landingPageId, state }: {
  account: string; landingPageId: string; state: "ready" | keyof typeof unavailable;
}) {
  const [error, dispatch, pending] = useActionState(openCreativeDialogueAction.bind(null, account), null);
  return (
    <form action={dispatch} className="space-y-1">
      <input type="hidden" name="landingPageId" value={landingPageId} />
      <Button type="submit" disabled={state !== "ready" || pending} className="min-h-11"
        aria-describedby={state === "ready" ? undefined : "create-landing-page-status"}>
        {pending ? "Abrindo conversa…" : "Criar Landing Page"}
      </Button>
      {state !== "ready" && <p id="create-landing-page-status" className="text-sm text-muted-foreground">{unavailable[state]}</p>}
      {error && <FeedbackMessage tone="error">{error}</FeedbackMessage>}
    </form>
  );
}
