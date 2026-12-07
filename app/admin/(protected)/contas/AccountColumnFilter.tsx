"use client";

import * as Dialog from "@radix-ui/react-dialog";
import Form from "next/form";
import Link from "next/link";
import { useId, useState, type CSSProperties, type MouseEvent } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type AccountColumnFilterProps = {
  activeValue: string;
} & (
  | { label: "Status"; options: Array<{ label: string; href: string; selected: boolean }> }
  | { label: "Conta" | "Nicho"; otherFilters: Record<string, string>; clearHref: string }
);

const linkFocus = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

export function AccountColumnFilter(props: AccountColumnFilterProps) {
  const { label, activeValue } = props;
  const isAccountSearch = label === "Conta";
  const inputId = useId();
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<CSSProperties>({});

  function placePanel(event: MouseEvent<HTMLButtonElement>) {
    const trigger = event.currentTarget.getBoundingClientRect();
    const width = Math.min(256, window.innerWidth - 16);
    const left = Math.max(8, Math.min(trigger.left, window.innerWidth - width - 8));
    const below = window.innerHeight - trigger.bottom - 12;
    const above = trigger.top - 12;
    setPosition(below >= Math.min(above, 300)
      ? { left, width, top: trigger.bottom + 4, maxHeight: below }
      : { left, width, bottom: window.innerHeight - trigger.top + 4, maxHeight: above });
  }

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger asChild>
        <button
          type="button"
          onClick={placePanel}
          aria-label={`Filtrar por ${label.toLowerCase()}${activeValue ? `, filtro ativo: ${activeValue}` : ""}`}
          className={`inline-flex min-h-11 min-w-11 items-center gap-1 rounded-sm uppercase hover:text-primary ${linkFocus}`}
        >
          {label}
          <svg aria-hidden="true" viewBox="0 0 16 16" className="size-3.5 shrink-0" fill={activeValue ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.25" strokeLinejoin="round">
            <path d="M2 3h12L9.5 8.5v3.75l-3 1.25v-5z" />
          </svg>
        </button>
      </Dialog.Trigger>

      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50" />
        <Dialog.Content aria-describedby={undefined} style={position} className="fixed z-50 overflow-y-auto rounded-md border border-border bg-popover p-2 text-popover-foreground shadow-lg">
          <div className="flex items-center justify-between gap-2 pl-2">
            <Dialog.Title className="text-sm font-semibold">Filtrar por {label.toLowerCase()}</Dialog.Title>
            <Dialog.Close asChild>
              <button type="button" aria-label="Fechar filtro" className={`size-11 shrink-0 rounded-md text-lg hover:bg-muted ${linkFocus}`}>×</button>
            </Dialog.Close>
          </div>
          {props.label === "Status" ? (
            <ul>
              {props.options.map((option) => (
                <li key={option.label}>
                  <Dialog.Close asChild>
                    <Link href={option.href} scroll={false} prefetch={false} aria-current={option.selected || undefined} className={`flex min-h-11 items-center justify-between rounded-md px-2 text-sm hover:bg-muted ${linkFocus} ${option.selected ? "font-semibold text-primary" : ""}`}>
                      {option.label}
                      {option.selected && <span aria-hidden="true">✓</span>}
                    </Link>
                  </Dialog.Close>
                </li>
              ))}
            </ul>
          ) : (
            <Form action="/admin/contas" scroll={false} onSubmit={() => setOpen(false)} className="space-y-2 px-2 pb-2">
              {Object.entries(props.otherFilters).map(([name, value]) => value && (
                <input key={name} type="hidden" name={name} value={value} />
              ))}
              <label htmlFor={inputId} className="text-xs font-medium">
                {isAccountSearch ? "Nome, subdomínio ou domínio" : "Contém"}
              </label>
              <Input
                id={inputId}
                name={isAccountSearch ? "q" : "niche"}
                className="h-11"
                defaultValue={activeValue}
                maxLength={isAccountSearch ? undefined : 120}
              />
              <div className="flex items-center justify-end gap-2">
                {activeValue && (
                  <Dialog.Close asChild>
                    <Link href={props.clearHref} scroll={false} prefetch={false} className={`inline-flex min-h-11 items-center rounded-md px-2 text-sm text-primary hover:underline ${linkFocus}`}>
                      {isAccountSearch ? "Limpar busca" : "Limpar nicho"}
                    </Link>
                  </Dialog.Close>
                )}
                <Button className="min-h-11" type="submit">Aplicar</Button>
              </div>
            </Form>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
