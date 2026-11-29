"use client";

import { Button } from "@/components/ui/button";
import { FeedbackMessage } from "@/components/ui/feedback-message";

export default function LandingPagesError() {
  return (
    <main className="mx-auto max-w-6xl space-y-3 px-3 py-5 sm:px-4">
      <h1 className="text-2xl font-semibold">Landing Pages</h1>
      <FeedbackMessage tone="error">Não foi possível carregar as Landing Pages.</FeedbackMessage>
      <Button variant="secondary" className="min-h-11 border border-border" onClick={() => window.location.reload()}>
        Tentar novamente
      </Button>
    </main>
  );
}
