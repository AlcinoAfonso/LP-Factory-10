import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { FormFieldError, FormFieldHint, FormFieldLabel } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { LandingPageColorField } from "./LandingPageColorField";
import { LandingPageEditorIcon } from "./LandingPageEditorIcon";
import {
  manualEditDestinationLimit, manualEditFontSize, manualEditTextLimit, readManualEditDestination,
  type ManualEditKind, type ManualEditSelection, type ManualEditStyle,
} from "../../../../../lib/landing-pages/manual-edit-protocol";

export type DraftField = ManualEditStyle | "text" | "destination" | "image";
export type ManualEditDraft = Map<number, Partial<Record<DraftField, string>>>;

const targetLabels: Record<ManualEditKind, string> = {
  text: "Trecho do texto", button: "Botão", link: "Link", image: "Imagem", section: "Seção",
};
const weightLabels: Readonly<Record<number, string>> = {
  100: "Fino", 200: "Extraleve", 300: "Leve", 400: "Normal", 500: "Médio",
  600: "Seminegrito", 700: "Negrito", 800: "Extranegrito", 900: "Muito pesado",
};

function targetLabel(kind: ManualEditKind, label?: string) {
  return kind === "section" && label ? "Seção — " + label : label ?? targetLabels[kind];
}

const styleProperties = {
  title: ["family", "size", "weight", "color"],
  text: ["family", "size", "weight", "color"],
  button: ["color", "background"],
  section: ["background"],
} as const satisfies Record<string, readonly ManualEditStyle[]>;

type FormattingKind = keyof typeof styleProperties;
const appearanceProperties = ["family", "size", "weight", "color", "background"] as const;
type CopiedFormatting = {
  kind: FormattingKind;
  source: number;
  styles: [ManualEditStyle, string][];
};

const formattingLabels: Record<FormattingKind, string> = {
  title: "título", text: "texto", button: "botão", section: "seção",
};

export function LandingPageEditFields({ selection, draft, disabled, onTarget, onText, onDestination, onStyle }: {
  selection: ManualEditSelection;
  draft: ManualEditDraft;
  disabled: boolean;
  onTarget: (id: number) => void;
  onText: (value: string) => void;
  onDestination: (value: string) => void;
  onStyle: (property: ManualEditStyle, value: string, original: string | null) => void;
}) {
  const [copied, setCopied] = useState<CopiedFormatting | null>(null);
  const [formattingFeedback, setFormattingFeedback] = useState<{ target: number; message: string } | null>(null);
  const copyButton = useRef<HTMLButtonElement>(null);
  const fieldPanel = useRef<HTMLDivElement>(null);
  const { id, kind, heading, choices, appearance, families, text, textId, destination } = selection;
  const formattingKind = kind === "text" && heading ? "title" : kind;
  const editableFormatting = formattingKind !== "link" && formattingKind !== "image" ? formattingKind : null;
  const pending = appearance ? draft.get(appearance.id) : undefined;
  const hasStyleEdits = appearanceProperties.some((property) => pending?.[property] !== undefined);
  const nextDestination = draft.get(id)?.destination ?? destination;
  const invalidDestination = nextDestination !== undefined && readManualEditDestination(nextDestination) === null;
  const size = pending?.size ?? String(appearance?.size ?? "");
  const invalidSize = kind === "text" && appearance &&
    (!size || Number(size) < manualEditFontSize.min || Number(size) > manualEditFontSize.max);
  const familyOptions = [...new Set([appearance?.family, pending?.family, ...(families ?? [])].filter(Boolean))];
  const weightOptions = [...new Set([...Object.keys(weightLabels).map(Number), appearance?.weight, Number(pending?.weight)]
    .filter((weight): weight is number => weight !== undefined && Number.isFinite(weight)))]
    .sort((a, b) => a - b);
  const label = kind === "text" && heading ? "Trecho do título" : targetLabel(kind);
  const canApply = copied && appearance && editableFormatting === copied.kind && appearance.id !== copied.source;
  const feedbackTarget = appearance?.id ?? id;
  const formattingMessage = formattingFeedback?.target === feedbackTarget ? formattingFeedback.message
    : copied && `Formatação de ${formattingLabels[copied.kind]} no pincel. ${canApply ? "Aplique ao elemento selecionado." : `Selecione outro elemento do tipo ${formattingLabels[copied.kind]}.`}`;

  function currentStyle(property: ManualEditStyle, original: string | number | null) {
    return pending?.[property] ?? String(original ?? "transparent");
  }

  function copyFormatting() {
    if (!appearance || !editableFormatting || invalidSize) return;
    const styles = styleProperties[editableFormatting].map((property): [ManualEditStyle, string] => [
      property, currentStyle(property, appearance[property]),
    ]);
    setFormattingFeedback(null);
    setCopied({ kind: editableFormatting, source: appearance.id, styles });
  }

  function applyFormatting() {
    if (!canApply || !copied || !appearance) return;
    const changes = copied.styles.filter(([property, value]) => value !== currentStyle(property, appearance[property]));
    for (const [property, value] of changes) {
      onStyle(property, value, String(appearance[property] ?? "transparent"));
    }
    setFormattingFeedback({
      target: appearance.id,
      message: changes.length ? "Formatação aplicada na prévia." : "Este elemento já tem essa formatação.",
    });
  }

  function focusFormattingTool() {
    const button = copyButton.current;
    (button && !button.disabled ? button : fieldPanel.current)?.focus({ preventScroll: true });
  }

  function emptyBrush() {
    setCopied(null);
    setFormattingFeedback({ target: feedbackTarget, message: "Pincel vazio. As alterações na página foram mantidas." });
    focusFormattingTool();
  }

  function restoreAppearance() {
    if (!appearance || !pending) return;
    for (const property of appearanceProperties) {
      if (pending[property] === undefined) continue;
      const original = String(appearance[property] ?? "");
      onStyle(property, original, original);
    }
    setFormattingFeedback({ target: appearance.id, message: "Aparência original restaurada." });
    focusFormattingTool();
  }

  return (
    <div ref={fieldPanel} tabIndex={-1} className="space-y-1.5 sm:space-y-2">
      {choices && choices.length > 1 ? (
        <div className="space-y-1">
          <FormFieldLabel className="text-xs sm:text-sm" htmlFor="landing-page-edit-target">Editar</FormFieldLabel>
          <Select id="landing-page-edit-target" className="min-h-11" value={id}
            onChange={(event) => onTarget(Number(event.target.value))}>
            {choices.map((choice) => <option key={choice.id} value={choice.id}>{targetLabel(choice.kind, choice.label)}</option>)}
          </Select>
        </div>
      ) : kind !== "text" && <p className="text-sm font-medium">{label}</p>}
      {text !== undefined && textId !== undefined && (
        <div className="space-y-1">
          <FormFieldLabel className="text-xs sm:text-sm" htmlFor="landing-page-edit-text">{kind === "button" ? "Texto do botão" : label}</FormFieldLabel>
          <Textarea id="landing-page-edit-text" rows={3} maxLength={manualEditTextLimit} className="max-sm:h-14 max-sm:min-h-14 max-sm:px-2 max-sm:py-1.5"
            value={draft.get(textId)?.text ?? text} readOnly={disabled}
            onChange={(event) => onText(event.target.value)} />
        </div>
      )}
      {(appearance && editableFormatting || copied) && (
        <fieldset className="min-w-0 space-y-1 border-b border-border pb-1 sm:pb-2">
          <legend className="sr-only sm:not-sr-only sm:text-sm sm:font-medium">Pincel de formatação</legend>
          <div className="flex flex-wrap items-center gap-1">
            {appearance && editableFormatting && (
              <div className="flex shrink-0 items-center gap-1">
                <Button ref={copyButton} type="button" variant="secondary" className="group relative min-h-11 min-w-11 border border-border !px-2"
                  aria-label="Pincel de formatação — copiar formatação" title="Copiar formatação"
                  disabled={disabled || Boolean(invalidSize)} onClick={copyFormatting}>
                  <LandingPageEditorIcon name="brush" />
                  <span className="text-xs sm:hidden">Pincel</span>
                  <span aria-hidden="true" className="pointer-events-none absolute bottom-full left-0 z-10 hidden whitespace-nowrap rounded bg-foreground px-2 py-1 text-xs text-background group-focus-visible:block">
                    Copiar formatação
                  </span>
                </Button>
                <Button type="button" variant="secondary" className="group relative min-h-11 min-w-11 border border-border !px-0"
                  aria-label="Restaurar aparência original" title="Restaurar aparência original"
                  disabled={disabled || !hasStyleEdits} onClick={restoreAppearance}>
                  <LandingPageEditorIcon name="restore" />
                  <span aria-hidden="true" className="pointer-events-none absolute bottom-full left-0 z-10 hidden whitespace-nowrap rounded bg-foreground px-2 py-1 text-xs text-background group-focus-visible:block">
                    Restaurar aparência original
                  </span>
                </Button>
              </div>
            )}
            {copied && (
              <>
                <Button type="button" variant="secondary" className="min-h-11 border border-border !px-2 max-sm:text-xs"
                  aria-label="Aplicar formatação" disabled={disabled || !canApply} onClick={applyFormatting}>
                  Aplicar<span className="hidden sm:inline">formatação</span>
                </Button>
                <Button type="button" variant="secondary" className="min-h-11 !px-2 max-sm:text-xs"
                  aria-label="Esvaziar pincel" title="Remover a formatação guardada no pincel" onClick={emptyBrush}>
                  Esvaziar<span className="hidden min-[375px]:inline">pincel</span>
                </Button>
              </>
            )}
          </div>
        </fieldset>
      )}
      <p role="status" className="text-xs text-muted-foreground sm:text-sm">{formattingMessage}</p>
      {appearance && editableFormatting && (
        <>
          {kind === "text" && (
            <>
              <div className="space-y-1">
                <FormFieldLabel htmlFor="landing-page-edit-font">Fonte</FormFieldLabel>
                <Select id="landing-page-edit-font" className="min-h-11" disabled={disabled}
                  value={pending?.family ?? appearance.family}
                  onChange={(event) => onStyle("family", event.target.value, appearance.family)}>
                  {familyOptions.map((family) => <option key={family} value={family}>{family}</option>)}
                </Select>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <FormFieldLabel htmlFor="landing-page-edit-size">Tamanho (px)</FormFieldLabel>
                  <Input id="landing-page-edit-size" className="min-h-11" type="number" step="any"
                    min={manualEditFontSize.min} max={manualEditFontSize.max} value={size} disabled={disabled}
                    aria-invalid={invalidSize || undefined}
                    aria-describedby={invalidSize ? "landing-page-edit-size-error" : undefined}
                    onChange={(event) => onStyle("size", event.target.value, String(appearance.size))} />
                </div>
                <div className="space-y-1">
                  <FormFieldLabel htmlFor="landing-page-edit-weight">Peso</FormFieldLabel>
                  <Select id="landing-page-edit-weight" className="min-h-11" value={pending?.weight ?? appearance.weight} disabled={disabled}
                    onChange={(event) => onStyle("weight", event.target.value, String(appearance.weight))}>
                    {weightOptions.map((weight) => <option key={weight} value={weight}>{weightLabels[weight] ?? `Peso atual (${weight})`}</option>)}
                  </Select>
                </div>
              </div>
              {invalidSize && <FormFieldError id="landing-page-edit-size-error">Informe um tamanho entre 1 e 512 px.</FormFieldError>}
            </>
          )}
          <div className="space-y-2 sm:space-y-3">
            {kind !== "section" && (
              <LandingPageColorField key={appearance.id + "-text"} id="landing-page-edit-color" label="Cor do texto"
                value={pending?.color ?? appearance.color} disabled={disabled}
                onChange={(value) => onStyle("color", value, appearance.color)} />
            )}
            {kind !== "text" && (
              <LandingPageColorField key={appearance.id + "-background"} id="landing-page-edit-background" label="Cor de fundo"
                value={pending?.background === "transparent" ? null : pending?.background ?? appearance.background} disabled={disabled}
                onChange={(value) => onStyle("background", value, appearance.background)} />
            )}
          </div>
          {appearance.layeredBackground && kind !== "text" && (
            <FormFieldHint>O fundo existente pode cobrir a cor.</FormFieldHint>
          )}
        </>
      )}
      {nextDestination !== undefined ? (
        <div className="space-y-1">
          <FormFieldLabel htmlFor="landing-page-edit-destination">Destino</FormFieldLabel>
          <Input id="landing-page-edit-destination" className="min-h-11" inputMode="url" spellCheck={false}
            maxLength={manualEditDestinationLimit} value={nextDestination} disabled={disabled} aria-invalid={invalidDestination}
            aria-describedby={invalidDestination ? "landing-page-edit-destination-error" : undefined}
            onChange={(event) => onDestination(event.target.value)} />
          {invalidDestination && <FormFieldError id="landing-page-edit-destination-error">
            Use um endereço HTTP ou HTTPS, um caminho como /contato, uma âncora, mailto: ou tel:.
          </FormFieldError>}
        </div>
      ) : (kind === "button" || kind === "link") && (
        <FormFieldHint>O destino deste elemento não está disponível para edição manual.</FormFieldHint>
      )}
    </div>
  );
}
