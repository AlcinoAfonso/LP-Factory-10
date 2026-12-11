"use client";

import * as Dialog from "@radix-ui/react-dialog";
import Link from "next/link";
import { useState, type CSSProperties, type MouseEvent } from "react";

const focus = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

const orders = [
  { value: "desc", label: "Mais recentes", shortLabel: "Recentes" },
  { value: "asc", label: "Mais antigas", shortLabel: "Antigas" },
] as const;

type Order = (typeof orders)[number]["value"];

export function LandingPageOrder({ order, hrefs }: { order: Order; hrefs: Record<Order, string> }) {
  const [position, setPosition] = useState<CSSProperties>({});
  const selected = order === "asc" ? orders[1] : orders[0];

  function placePanel(event: MouseEvent<HTMLButtonElement>) {
    const anchor = event.currentTarget.getBoundingClientRect();
    const width = Math.min(220, window.innerWidth - 16);
    const left = Math.max(8, Math.min(anchor.right - width, window.innerWidth - width - 8));
    const below = window.innerHeight - anchor.bottom - 12;
    const above = anchor.top - 12;
    setPosition(below >= Math.min(above, 164)
      ? { left, width, top: anchor.bottom + 2, maxHeight: below }
      : { left, width, bottom: window.innerHeight - anchor.top + 2, maxHeight: above });
  }

  return (
    <Dialog.Root>
      <Dialog.Trigger asChild>
        <button
          type="button"
          onClick={placePanel}
          aria-label={`Ordenar por última atualização. Ordem atual: ${selected.label}`}
          className={`inline-flex min-h-11 items-center gap-2 rounded-md whitespace-nowrap ${focus}`}
        >
          <span className="hidden lg:inline">Última atualização</span>
          <span className="inline-flex items-center gap-1 rounded-md bg-brand-50 px-2 py-1.5 text-xs font-medium text-brand-700 dark:bg-primary/10 dark:text-primary">
            {selected.shortLabel}
            <svg aria-hidden="true" viewBox="0 0 16 16" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round">
              <path d={order === "asc" ? "M8 13V3m-4 4 4-4 4 4" : "M8 3v10m-4-4 4 4 4-4"} />
            </svg>
          </span>
        </button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50" />
        <Dialog.Content aria-describedby={undefined} style={position} className="fixed z-50 overflow-y-auto rounded-md border border-border bg-popover p-2 text-popover-foreground shadow-lg">
          <div className="flex items-center justify-between gap-1 pl-2">
            <Dialog.Title className="text-sm font-semibold">Última atualização</Dialog.Title>
            <Dialog.Close asChild>
              <button type="button" aria-label="Fechar ordenação" className={`size-11 shrink-0 rounded-md text-lg hover:bg-muted ${focus}`}>×</button>
            </Dialog.Close>
          </div>
          <ul>
            {orders.map(({ value, label }) => (
              <li key={value}>
                <Dialog.Close asChild>
                  <Link href={hrefs[value]} prefetch={false} scroll={false} aria-current={order === value || undefined} className={`flex min-h-11 items-center justify-between rounded-md px-2 text-sm hover:bg-muted ${focus} ${order === value ? "bg-brand-50 font-semibold text-brand-700 dark:bg-primary/10 dark:text-primary" : ""}`}>
                    {label}
                    {order === value && <span aria-hidden="true">✓</span>}
                  </Link>
                </Dialog.Close>
              </li>
            ))}
          </ul>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
