"use client";

import * as Dialog from "@radix-ui/react-dialog";
import Link from "next/link";
import { useLayoutEffect, useRef, useState, type MouseEvent } from "react";

import { AccountOrderOptions, type AccountOrderChoice } from "./AccountColumnFilter";
import { AccountListPopover, accountControlFocus } from "./AccountListPopover";

type Criterion = { label: string; value: string; removeHref: string };

type Props = {
  total: number | null;
  criteria: readonly Criterion[];
  dateOrders: readonly AccountOrderChoice[];
  domainOrders: readonly AccountOrderChoice[];
  showColumns: boolean;
  toggleColumnsHref: string;
  clearHref: string;
};

const compactControl = `relative inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-md px-2 text-xs font-medium text-primary before:pointer-events-none before:absolute before:inset-x-0 before:inset-y-1.5 before:rounded-md before:bg-primary/10 hover:before:bg-primary/15 ${accountControlFocus}`;
const clearControl = `inline-flex min-h-11 items-center whitespace-nowrap rounded-md px-2 text-xs font-medium text-primary hover:underline ${accountControlFocus}`;

function Chevron() {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" className="size-3 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.5">
      <path d="m4 6 4 4 4-4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function removalLabel({ label, value }: Criterion) {
  return `Remover filtro ${label}: ${value}`;
}

export function AccountListControls({ total, criteria, dateOrders, domainOrders, showColumns, toggleColumnsHref, clearHref }: Props) {
  const heading = useRef<HTMLHeadingElement>(null);
  const available = useRef<HTMLDivElement>(null);
  const strip = useRef<HTMLUListElement>(null);
  const restoreFocus = useRef(false);
  const [fits, setFits] = useState(false);
  const hasCriteria = criteria.length > 0;
  const dateLabel = dateOrders.find(({ selected }) => selected)?.shortLabel;
  const domainLabel = domainOrders.find(({ selected }) => selected)?.shortLabel;

  useLayoutEffect(() => {
    const row = available.current;
    const content = strip.current;
    if (!row || !content) return;

    const observer = new ResizeObserver(updateFit);
    function updateFit() {
      if (row && content) setFits(content.getBoundingClientRect().width <= row.clientWidth);
    }
    updateFit();
    observer.observe(row);
    observer.observe(content);
    return () => observer.disconnect();
  }, [hasCriteria]);

  useLayoutEffect(() => {
    if (!restoreFocus.current) return;
    restoreFocus.current = false;
    heading.current?.focus({ preventScroll: true });
  }, [criteria]);

  function focusAfterRemoval(event: MouseEvent<HTMLAnchorElement>) {
    if (event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
      restoreFocus.current = true;
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex min-h-11 items-center justify-between gap-2">
        <h1 ref={heading} tabIndex={-1} className="text-2xl font-semibold tracking-tight text-foreground">Contas</h1>
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          {total !== null && <span role="status">{`${total} registro${total === 1 ? "" : "s"}`}</span>}
          <AccountListPopover title="Colunas" align="end" width={240} trigger={
            <button type="button" className={`${compactControl} lg:hidden`}>
              <span className="relative">Colunas</span>
              {domainLabel && <span className="sr-only">, Domínio {domainLabel}</span>}
              {dateLabel && <span className="sr-only min-[561px]:hidden">, Criada em: {dateLabel}</span>}
              <Chevron />
            </button>
          }>
            {() => (
              <>
                <div className="mb-2 border-b border-border pb-2">
                  <Dialog.Close asChild>
                    <Link href={toggleColumnsHref} scroll={false} prefetch={false} className={`flex min-h-11 items-center rounded-md px-2 text-sm font-medium text-primary hover:bg-muted ${accountControlFocus}`}>
                      <span className="min-[561px]:hidden">{showColumns ? "Ocultar Domínio e data" : "Mostrar Domínio e data"}</span>
                      <span className="hidden min-[561px]:inline">{showColumns ? "Ocultar Domínio" : "Mostrar Domínio"}</span>
                    </Link>
                  </Dialog.Close>
                </div>
                <section className="min-[561px]:hidden" aria-label="Criada em">
                  <p className="px-2 text-xs font-medium text-muted-foreground">Criada em</p>
                  <AccountOrderOptions options={dateOrders} />
                </section>
                <section className="mt-2 border-t border-border pt-2 min-[561px]:mt-0 min-[561px]:border-0 min-[561px]:pt-0" aria-label="Domínio">
                  <p className="px-2 text-xs font-medium text-muted-foreground">Domínio</p>
                  <AccountOrderOptions options={domainOrders} />
                </section>
              </>
            )}
          </AccountListPopover>
        </div>
      </div>
      {hasCriteria && (
        <div ref={available} role="group" aria-label="Critérios ativos" className="relative">
          <div aria-hidden={!fits} inert={!fits} className={fits ? "" : "invisible absolute inset-x-0 top-0 h-0 overflow-hidden"}>
            <ul ref={strip} className="flex w-max items-center gap-1.5">
              {criteria.map((criterion) => (
                <li key={criterion.label}>
                  <Link href={criterion.removeHref} scroll={false} prefetch={false} onClick={focusAfterRemoval} aria-label={removalLabel(criterion)} className={compactControl}>
                    <span className="relative">{criterion.label}: {criterion.value}</span>
                    <span className="relative ml-0.5 text-sm" aria-hidden="true">×</span>
                  </Link>
                </li>
              ))}
              <li>
                <Link href={clearHref} scroll={false} prefetch={false} onClick={focusAfterRemoval} className={clearControl}>Limpar filtros</Link>
              </li>
            </ul>
          </div>
          {!fits && (
            <AccountListPopover title="Filtros ativos" width={304} dimBackground trigger={
              <button type="button" className={compactControl}>
                <span className="relative">Filtros ({criteria.length})</span> <Chevron />
              </button>
            }>
              {() => (
                <>
                  <ul className="divide-y divide-border border-t border-border">
                    {criteria.map((criterion) => (
                      <li key={criterion.label} className="flex items-center justify-between gap-2 pl-2 text-sm">
                        <span className="min-w-0 [overflow-wrap:anywhere]">{criterion.label}: {criterion.value}</span>
                        <Dialog.Close asChild>
                          <Link href={criterion.removeHref} scroll={false} prefetch={false} onClick={focusAfterRemoval} aria-label={removalLabel(criterion)} className={`inline-flex size-11 shrink-0 items-center justify-center rounded-md text-lg text-primary hover:bg-muted ${accountControlFocus}`}>×</Link>
                        </Dialog.Close>
                      </li>
                    ))}
                  </ul>
                  <Dialog.Close asChild>
                    <Link href={clearHref} scroll={false} prefetch={false} onClick={focusAfterRemoval} className={clearControl}>Limpar filtros</Link>
                  </Dialog.Close>
                </>
              )}
            </AccountListPopover>
          )}
        </div>
      )}
    </div>
  );
}
