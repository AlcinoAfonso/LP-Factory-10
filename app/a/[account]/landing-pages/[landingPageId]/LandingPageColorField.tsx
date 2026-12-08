import { useState } from "react";
import { Button } from "@/components/ui/button";
import { FormFieldError, FormFieldLabel } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";

const colors = [
  { name: "Verde", hex: "#4caf50" },
  { name: "Azul", hex: "#3b82f6" },
  { name: "Rosa", hex: "#f9a8d4" },
  { name: "Amarelo", hex: "#facc15" },
  { name: "Vermelho", hex: "#ef4444" },
  { name: "Roxo", hex: "#8b5cf6" },
  { name: "Branco", hex: "#ffffff" },
  { name: "Cinza", hex: "#9ca3af" },
  { name: "Preto", hex: "#000000" },
] as const;

export function LandingPageColorField({ id, label, value, disabled, onChange }: {
  id: string;
  label: string;
  value: string | null;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const [custom, setCustom] = useState<{ source: string | null; text: string } | null>(null);
  const input = custom?.source === value ? custom.text : value ?? "";
  const invalid = input !== "" && !/^#?[\da-f]{6}$/i.test(input);
  const selected = colors.find((color) => color.hex === value?.toLowerCase());

  function choose(color: string) {
    setCustom(null);
    onChange(color);
  }

  return (
    <fieldset className="min-w-0 space-y-2" disabled={disabled}>
      <legend className="text-sm font-medium">{label}</legend>
      <p className="flex min-w-0 items-center gap-2 text-sm text-muted-foreground">
        {value && <span aria-hidden="true" className="size-4 shrink-0 rounded border border-border" style={{ backgroundColor: value }} />}
        {value
          ? <><span>Cor atual</span><span className="font-medium text-foreground">{selected?.name ?? "Personalizada " + value.toUpperCase()}</span></>
          : "Sem cor sólida."}
      </p>
      <div className="grid grid-cols-2 gap-1.5 min-[375px]:grid-cols-3">
        {colors.map((color) => (
          <Button key={color.hex} type="button" variant="secondary" aria-pressed={selected?.hex === color.hex}
            className="min-h-11 justify-start gap-1.5 border border-border px-2 py-1.5 text-xs aria-pressed:border-primary aria-pressed:bg-muted"
            onClick={() => choose(color.hex)}>
            <span aria-hidden="true" className="size-4 shrink-0 rounded border border-border" style={{ backgroundColor: color.hex }} />
            {color.name}
          </Button>
        ))}
      </div>
      <details>
        <summary className="min-h-11 w-fit cursor-pointer rounded-md px-2 py-3 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          Outra cor
        </summary>
        <div className="space-y-1">
          <FormFieldLabel htmlFor={id}>Código da cor</FormFieldLabel>
          <Input id={id} className="min-h-11" value={input} placeholder="#4CAF50" maxLength={7}
            spellCheck={false} autoComplete="off" autoCapitalize="off"
            aria-invalid={invalid || undefined} aria-describedby={invalid ? id + "-error" : undefined}
            onChange={(event) => {
              const text = event.target.value;
              if (/^#?[\da-f]{6}$/i.test(text)) choose("#" + text.replace(/^#/, "").toLowerCase());
              else setCustom({ source: value, text });
            }} />
          {invalid && <FormFieldError id={id + "-error"}>Digite um código completo, como #4CAF50.</FormFieldError>}
        </div>
      </details>
    </fieldset>
  );
}
