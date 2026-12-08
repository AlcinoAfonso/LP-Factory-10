import { Button } from "@/components/ui/button";
import { FormFieldError, FormFieldHint, FormFieldLabel } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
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

const stylable = (kind: ManualEditKind) => kind === "text" || kind === "button" || kind === "section";

export function LandingPageEditFields({ selection, draft, disabled, onTarget, onText, onDestination, onStyle }: {
  selection: ManualEditSelection;
  draft: ManualEditDraft;
  disabled: boolean;
  onTarget: (id: number) => void;
  onText: (value: string) => void;
  onDestination: (value: string) => void;
  onStyle: (property: ManualEditStyle, value: string, original: string | null) => void;
}) {
  const { id, kind, heading, choices, appearance, families, text, textId, destination } = selection;
  const pending = appearance ? draft.get(appearance.id) : undefined;
  const nextDestination = draft.get(id)?.destination ?? destination;
  const invalidDestination = nextDestination !== undefined && readManualEditDestination(nextDestination) === null;
  const size = pending?.size ?? String(appearance?.size ?? "");
  const invalidSize = kind === "text" && appearance &&
    (!size || Number(size) < manualEditFontSize.min || Number(size) > manualEditFontSize.max);
  const familyOptions = [...new Set([appearance?.family, ...(families ?? [])].filter(Boolean))];
  const weightOptions = [...new Set([...Object.keys(weightLabels).map(Number), ...(appearance ? [appearance.weight] : [])])]
    .sort((a, b) => a - b);
  const label = kind === "text" && heading ? "Trecho do título" : targetLabel(kind);

  return (
    <div className="space-y-2">
      {choices && choices.length > 1 ? (
        <div className="space-y-1">
          <FormFieldLabel htmlFor="landing-page-edit-target">Editar</FormFieldLabel>
          <Select id="landing-page-edit-target" className="min-h-11" value={id}
            onChange={(event) => onTarget(Number(event.target.value))}>
            {choices.map((choice) => <option key={choice.id} value={choice.id}>{targetLabel(choice.kind, choice.label)}</option>)}
          </Select>
        </div>
      ) : kind !== "text" && <p className="text-sm font-medium">{label}</p>}
      {text !== undefined && textId !== undefined && (
        <div className="space-y-1">
          <FormFieldLabel htmlFor="landing-page-edit-text">{kind === "button" ? "Texto do botão" : label}</FormFieldLabel>
          <Textarea id="landing-page-edit-text" rows={3} maxLength={manualEditTextLimit}
            value={draft.get(textId)?.text ?? text} readOnly={disabled}
            onChange={(event) => onText(event.target.value)} />
        </div>
      )}
      {appearance && stylable(kind) && (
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
          <div className={kind === "button" ? "grid grid-cols-2 gap-2" : ""}>
            {kind !== "section" && (
              <div className="space-y-1">
                <FormFieldLabel htmlFor="landing-page-edit-color">Cor do texto</FormFieldLabel>
                <Input id="landing-page-edit-color" className="min-h-11 px-2 py-1" type="color"
                  value={pending?.color ?? appearance.color} disabled={disabled}
                  onInput={(event) => onStyle("color", event.currentTarget.value, appearance.color)} />
              </div>
            )}
            {kind !== "text" && (
              <div className="space-y-1">
                <FormFieldLabel htmlFor="landing-page-edit-background">Cor de fundo</FormFieldLabel>
                <Input id="landing-page-edit-background" className="min-h-11 px-2 py-1" type="color"
                  value={pending?.background ?? appearance.background ?? "#ffffff"} disabled={disabled}
                  onInput={(event) => onStyle("background", event.currentTarget.value, appearance.background)} />
                {appearance.background === null && !pending?.background && <FormFieldHint>Sem cor sólida.</FormFieldHint>}
              </div>
            )}
          </div>
          {appearance.layeredBackground && kind !== "text" && (
            <FormFieldHint>O fundo existente pode cobrir a cor.</FormFieldHint>
          )}
          {pending && (
            <Button type="button" variant="secondary" className="min-h-11" disabled={disabled} onClick={() => {
              for (const property of ["family", "size", "weight", "color", "background"] as const) {
                if (pending[property] !== undefined) {
                  const original = appearance[property];
                  onStyle(property, original === null ? "" : String(original), original === null ? "" : String(original));
                }
              }
            }}>Restaurar aparência</Button>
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
