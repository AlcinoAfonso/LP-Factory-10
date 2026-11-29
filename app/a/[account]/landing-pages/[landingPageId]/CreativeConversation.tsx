import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import type { CreativeConversation as Conversation } from "../../../../../lib/landing-pages/creative-operations";

export function CreativeConversation({ conversation, saved }: { conversation: Conversation; saved: boolean }) {
  const proposed = conversation.messages.at(-1);
  return (
    <section aria-labelledby="creative-conversation" className="min-w-0 space-y-4 rounded-md border border-border p-4">
      <h2 id="creative-conversation" className="text-base font-semibold">Especialista Criativo</h2>
      <details className="text-sm">
        <summary className="min-h-11 cursor-pointer py-2.5 font-medium">Contexto da conversa</summary>
        <p className="text-muted-foreground [overflow-wrap:anywhere]">{conversation.niche}</p>
      </details>
      {conversation.messages.length > 0 && (
        <ol aria-label="Histórico da conversa" className="space-y-3">
          {conversation.messages.map((message) => (
            <li key={message.id} className="rounded-md bg-muted p-3 text-sm">
              <p className="font-medium">{message.role === "user" ? "Você" : "Especialista Criativo"}</p>
              {message.synthesis && <p className="mt-1 font-medium">Tarefas para aprovação</p>}
              <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{message.text}</p>
              {conversation.approval?.messageId === message.id && <p className="mt-2 text-muted-foreground">Tarefas aprovadas</p>}
            </li>
          ))}
        </ol>
      )}
      {!saved && (
        <div className="space-y-3">
          <p id="creative-conversation-availability" className="text-sm text-muted-foreground">
            O Especialista Criativo ainda está indisponível. Você pode fechar esta página e retomar por esta Landing Page.
          </p>
          {proposed?.role === "assistant" && proposed.synthesis && !conversation.approval && (
            <Button disabled className="min-h-11 whitespace-normal" aria-describedby="creative-conversation-availability">
              Aprovar tarefas e criar Landing Page
            </Button>
          )}
          <label className="block space-y-1 text-sm font-medium">
            <span>Sua mensagem</span>
            <Textarea disabled aria-describedby="creative-conversation-availability" rows={3} />
          </label>
          <Button disabled className="min-h-11" aria-describedby="creative-conversation-availability">Enviar mensagem</Button>
        </div>
      )}
    </section>
  );
}
