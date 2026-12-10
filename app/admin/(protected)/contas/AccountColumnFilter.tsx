"use client";

import * as Dialog from "@radix-ui/react-dialog";
import Form from "next/form";
import Link from "next/link";
import { useId } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AccountListPopover, accountControlFocus } from "./AccountListPopover";

type AccountColumnFilterProps = {
  activeValue: string;
} & (
  | { label: "Status"; options: Array<{ label: string; href: string; selected: boolean }> }
  | { label: "Conta" | "Nicho"; otherFilters: Record<string, string>; clearHref: string }
);

export function AccountColumnFilter(props: AccountColumnFilterProps) {
  const { label, activeValue } = props;
  const isAccountSearch = label === "Conta";
  const inputId = useId();
  const title = `Filtrar por ${label.toLowerCase()}`;

  return (
    <AccountListPopover title={title} trigger={
      <button
        type="button"
        aria-label={activeValue ? `${title}, filtro ativo: ${activeValue}` : title}
        className={`inline-flex min-h-11 min-w-11 items-center gap-1 rounded-sm uppercase hover:text-primary ${accountControlFocus}`}
      >
        {label}
        <svg aria-hidden="true" viewBox="0 0 16 16" className="size-3.5 shrink-0" fill={activeValue ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.25" strokeLinejoin="round">
          <path d="M2 3h12L9.5 8.5v3.75l-3 1.25v-5z" />
        </svg>
      </button>
    }>
      {(close) => props.label === "Status" ? (
        <ul>
          {props.options.map((option) => (
            <li key={option.label}>
              <Dialog.Close asChild>
                <Link href={option.href} scroll={false} prefetch={false} aria-current={option.selected || undefined} className={`flex min-h-11 items-center justify-between rounded-md px-2 text-sm hover:bg-muted ${accountControlFocus} ${option.selected ? "font-semibold text-primary" : ""}`}>
                  {option.label}
                  {option.selected && <span aria-hidden="true">✓</span>}
                </Link>
              </Dialog.Close>
            </li>
          ))}
        </ul>
      ) : (
        <Form action="/admin/contas" scroll={false} onSubmit={close} className="space-y-2 px-2 pb-2">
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
                <Link href={props.clearHref} scroll={false} prefetch={false} className={`inline-flex min-h-11 items-center rounded-md px-2 text-sm text-primary hover:underline ${accountControlFocus}`}>
                  {isAccountSearch ? "Limpar busca" : "Limpar nicho"}
                </Link>
              </Dialog.Close>
            )}
            <Button className="min-h-11" type="submit">Aplicar</Button>
          </div>
        </Form>
      )}
    </AccountListPopover>
  );
}
