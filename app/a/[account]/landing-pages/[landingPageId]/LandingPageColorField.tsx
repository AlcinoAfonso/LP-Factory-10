import { useState } from "react";
import { FormFieldError, FormFieldHint, FormFieldLabel } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";

const hexColor = /^#?[\da-f]{6}$/i;

export function LandingPageColorField({ id, label, value, disabled, onChange }: {
  id: string;
  label: string;
  value: string | null;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const [custom, setCustom] = useState<{ source: string | null; text: string } | null>(null);
  const input = custom?.source === value ? custom.text : value?.toUpperCase() ?? "";
  const invalid = input !== "" && !hexColor.test(input);

  function choose(color: string) {
    setCustom(null);
    onChange(color);
  }

  return (
    <fieldset className="min-w-0 space-y-2" disabled={disabled}>
      <legend id={id + "-label"} className="text-sm font-medium">{label}</legend>
      <div className="grid grid-cols-2 items-end gap-2">
        <Input id={id} type="color" className="min-h-11 cursor-pointer px-2 py-1"
          aria-labelledby={id + "-label"} aria-describedby={value === null ? id + "-hint" : undefined}
          value={value ?? "#ffffff"} onInput={(event) => choose(event.currentTarget.value)} />
        <div className="space-y-1">
          <FormFieldLabel htmlFor={id + "-hex"}>Código hexadecimal</FormFieldLabel>
          <Input id={id + "-hex"} className="min-h-11" value={input} placeholder="#RRGGBB" maxLength={7}
            spellCheck={false} autoComplete="off" autoCapitalize="off"
            aria-invalid={invalid || undefined} aria-describedby={invalid ? id + "-error" : undefined}
            onChange={(event) => {
              const text = event.target.value;
              if (hexColor.test(text)) choose("#" + text.replace(/^#/, "").toLowerCase());
              else setCustom({ source: value, text });
            }} />
        </div>
      </div>
      {value === null && <FormFieldHint id={id + "-hint"}>Sem cor sólida.</FormFieldHint>}
      {invalid && <FormFieldError id={id + "-error"}>Digite um código completo, como #4CAF50.</FormFieldError>}
    </fieldset>
  );
}
