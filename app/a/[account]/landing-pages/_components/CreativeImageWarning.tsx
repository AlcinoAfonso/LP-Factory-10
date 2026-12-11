"use client";

import { useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { FeedbackMessage } from "@/components/ui/feedback-message";
import type { CreativeImageIssues } from "../../../../../lib/landing-pages/creative-input";

export function CreativeImageWarning({ account, issues, disabled }: {
  account: string; issues: CreativeImageIssues; disabled: boolean;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, [issues]);

  return (
    <div className="mt-3 space-y-2">
      <FeedbackMessage tone="warning" className="space-y-2">
        <h3 ref={heading} tabIndex={-1} className="font-semibold">Algumas imagens precisam de atenção</h3>
        <p>Estes arquivos não puderam ser lidos como imagens válidas.</p>
        <ul className="list-disc pl-5 [overflow-wrap:anywhere]">
          {issues.images.map(({ id, name, section }) => <li key={id}>{name} ({section})</li>)}
        </ul>
        <p>Substitua os arquivos na Base de Comunicação e revalide, ou prossiga sem as imagens acima. As demais imagens serão mantidas.</p>
        <a href={`/a/${encodeURIComponent(account)}/base-comunicacao`} target="_blank" rel="noreferrer"
          className="inline-flex min-h-11 items-center rounded-sm underline focus-visible:ring-2 focus-visible:ring-ring">
          Abrir Base de Comunicação em outra aba
        </a>
      </FeedbackMessage>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" className="min-h-11" disabled={disabled}>Revalidar e criar</Button>
        <Button type="submit" name="confirmInvalidImages" value={issues.confirmation}
          variant="secondary" className="min-h-11" disabled={disabled}>Criar sem as imagens inválidas</Button>
      </div>
    </div>
  );
}
