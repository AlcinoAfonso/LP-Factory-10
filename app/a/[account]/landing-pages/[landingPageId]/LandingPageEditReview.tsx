import { useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import type { DraftField, ManualEditDraft } from "../../../../../lib/landing-pages/manual-edit-snapshot";
import { LandingPageEditorIcon } from "./LandingPageEditorIcon";

export type ReviewDetail = {
  sectionId: number;
  sectionLabel: string;
  elementLabel?: string;
  originals: Partial<Record<DraftField, string>>;
};

const fieldLabels: Record<DraftField, string> = {
  text: "Texto", destination: "Destino", image: "Imagem", family: "Fonte",
  size: "Tamanho da fonte", weight: "Peso da fonte", color: "Cor do texto", background: "Cor de fundo",
};

function displayValue(field: DraftField, value: string) {
  if (!value.trim()) return "Vazio";
  if (field === "size") return `${value} px`;
  if (field === "background" && value === "transparent") return "Transparente";
  return value.length > 160 ? `${value.slice(0, 159)}…` : value;
}

export function LandingPageEditReview({ draft, details, changeCount, version, saving, unconfirmed, canSave, onLocate, onContinue, onSave }: {
  draft: ManualEditDraft;
  details: ReadonlyMap<number, ReviewDetail>;
  changeCount: number;
  version: number;
  saving: boolean;
  unconfirmed: boolean;
  canSave: boolean;
  onLocate: (id: number) => void;
  onContinue: () => void;
  onSave: () => void;
}) {
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => { title.current?.focus(); }, []);

  const sections = new Map<number, { label: string; items: { id: number; field: DraftField; value: string; detail?: ReviewDetail }[] }>();
  for (const [id, fields] of draft) {
    const detail = details.get(id);
    const groupId = detail?.sectionId ?? 0;
    const section = sections.get(groupId) ?? { label: detail?.sectionLabel ?? "Página", items: [] };
    for (const [field, value] of Object.entries(fields) as [DraftField, string][]) {
      section.items.push({ id, field, value, detail });
    }
    sections.set(groupId, section);
  }

  return (
    <section aria-labelledby="landing-page-review-title" className="flex min-h-0 flex-col">
      <h3 ref={title} tabIndex={-1} id="landing-page-review-title" className="shrink-0 px-3 py-2 text-sm font-semibold sm:px-4">
        Revisar alterações ({changeCount})
      </h3>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain border-y border-border px-3 sm:px-4">
        {[...sections].map(([id, section]) => (
          <div key={id} className="py-1.5">
            <h4 className="break-words text-xs font-semibold text-muted-foreground">{section.label}</h4>
            <ul className="divide-y divide-border">
              {section.items.map(({ id, field, value, detail }) => {
                const label = fieldLabels[field];
                const before = detail?.originals[field];
                const element = field === "text" ? undefined : detail?.elementLabel;
                const target = element ?? (field === "text" ? displayValue(field, before ?? value) : "");
                return (
                  <li key={`${id}:${field}`}>
                    <button type="button" aria-label={`Localizar ajuste na prévia: ${label}${target ? ` — ${target}` : ""}`}
                      disabled={saving || unconfirmed} onClick={() => onLocate(id)}
                      className="flex min-h-11 w-full min-w-0 items-center gap-2 rounded px-1 py-1.5 text-left text-sm hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring disabled:opacity-50">
                      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                        <span className="line-clamp-1 font-medium">{label}{element && ` — ${element}`}</span>
                        {before !== undefined && <span className="line-clamp-1 text-xs text-muted-foreground">Antes: {displayValue(field, before)}</span>}
                        <span className="line-clamp-2 text-xs">{before !== undefined && "Depois: "}{displayValue(field, value)}</span>
                      </span>
                      <span className="shrink-0 text-muted-foreground"><LandingPageEditorIcon name="next" /></span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
      <div className="shrink-0 space-y-1.5 px-3 py-2 sm:px-4">
        <p role={canSave ? undefined : "status"} className="text-xs text-muted-foreground">
          {canSave ? `A versão ${version} continuará disponível no histórico.` : "Volte à edição para conferir as alterações na prévia."}
        </p>
        <div className="flex flex-wrap gap-1.5">
          <Button type="button" className="min-h-11 flex-1 whitespace-nowrap !px-2 text-xs sm:text-sm"
            disabled={saving || !canSave} onClick={onSave}>
            {saving ? "Salvando…" : unconfirmed ? "Tentar novamente" : "Salvar como nova versão"}
          </Button>
          <Button type="button" variant="secondary" className="min-h-11 flex-1 whitespace-nowrap border border-border !px-2 text-xs sm:text-sm"
            disabled={saving || unconfirmed} onClick={onContinue}>Continuar editando</Button>
        </div>
      </div>
    </section>
  );
}
