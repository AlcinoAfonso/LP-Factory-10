"use client";

import * as Dialog from "@radix-ui/react-dialog";
import Form from "next/form";
import Link from "next/link";
import { useId } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AccountListPopover, accountControlFocus } from "./AccountListPopover";

type Choice = { label: string; href: string; selected: boolean };
export type AccountOrderChoice = Choice & { direction: "ascending" | "descending"; shortLabel: string };

type ColumnFilter =
  | { kind: "choices"; activeValue: string; options: readonly Choice[] }
  | { kind: "text"; activeValue: string; name: "q" | "niche"; otherFilters: Record<string, string>; clearHref: string };

type Props = { label: string; orders: readonly AccountOrderChoice[]; filter?: ColumnFilter };

export function AccountOrderOptions({ options }: { options: readonly AccountOrderChoice[] }) {
  return (
    <ul>
      {options.map((option) => (
        <li key={option.href}>
          <Dialog.Close asChild>
            <Link href={option.href} scroll={false} prefetch={false} aria-current={option.selected || undefined} className={`flex min-h-11 items-center justify-between gap-2 rounded-md px-2 text-sm hover:bg-muted ${accountControlFocus} ${option.selected ? "bg-primary/10 font-semibold text-primary" : ""}`}>
              {option.label}
              {option.selected && <span aria-hidden="true">✓</span>}
            </Link>
          </Dialog.Close>
        </li>
      ))}
    </ul>
  );
}

export function AccountColumnFilter({ label, orders, filter }: Props) {
  const inputId = useId();
  const activeOrder = orders.find(({ selected }) => selected);
  const activeFilter = filter?.activeValue;
  const action = filter ? "Filtrar e ordenar por" : "Ordenar por";
  const description = [`${action} ${label}`, activeOrder?.label, activeFilter ? `filtro ativo: ${activeFilter}` : ""].filter(Boolean).join(", ");

  return (
    <AccountListPopover title={label} trigger={
      <button
        type="button"
        aria-label={description}
        className={`inline-flex min-h-11 min-w-11 items-center gap-1 rounded-sm whitespace-nowrap uppercase hover:text-primary ${accountControlFocus}`}
      >
        {label}
        {activeFilter && (
          <svg aria-hidden="true" viewBox="0 0 16 16" className="size-3 shrink-0 text-primary" fill="currentColor">
            <path d="M2 3h12L9.5 8.5v3.75l-3 1.25v-5z" />
          </svg>
        )}
        <svg aria-hidden="true" viewBox="0 0 16 16" className={`size-3 shrink-0 ${activeOrder ? "text-primary" : ""}`} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
          {activeOrder
            ? <path d={activeOrder.direction === "ascending" ? "M8 13V3m-4 4 4-4 4 4" : "M8 3v10m-4-4 4 4 4-4"} />
            : <path d="m4 6 4 4 4-4" />}
        </svg>
      </button>
    }>
      {(close) => (
        <>
          {filter && <p className="px-2 text-xs font-medium text-muted-foreground">Ordenar</p>}
          <AccountOrderOptions options={orders} />
          {filter && (
            <div className="mt-2 border-t border-border pt-2">
              <p className="px-2 text-xs font-medium text-muted-foreground">Filtrar</p>
              {filter.kind === "choices" ? (
                <ul>
                  {filter.options.map((option) => (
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
                  {Object.entries(filter.otherFilters).map(([name, value]) => value && (
                    <input key={name} type="hidden" name={name} value={value} />
                  ))}
                  <label htmlFor={inputId} className="text-xs font-medium">
                    {filter.name === "q" ? "Nome, subdomínio ou domínio" : "Contém"}
                  </label>
                  <Input id={inputId} name={filter.name} className="h-11" defaultValue={filter.activeValue} maxLength={filter.name === "niche" ? 120 : undefined} />
                  <div className="flex items-center justify-end gap-2">
                    {activeFilter && (
                      <Dialog.Close asChild>
                        <Link href={filter.clearHref} scroll={false} prefetch={false} className={`inline-flex min-h-11 items-center rounded-md px-2 text-sm text-primary hover:underline ${accountControlFocus}`}>
                          {filter.name === "q" ? "Limpar busca" : "Limpar nicho"}
                        </Link>
                      </Dialog.Close>
                    )}
                    <Button className="min-h-11" type="submit">Aplicar</Button>
                  </div>
                </Form>
              )}
            </div>
          )}
        </>
      )}
    </AccountListPopover>
  );
}
