"use client";

import * as Dialog from "@radix-ui/react-dialog";
import Form from "next/form";
import Link from "next/link";
import { useId, useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent, type ReactElement, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const focus = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";
const compact = "inline-flex min-h-11 items-center gap-1 rounded-md px-2 text-xs font-medium text-brand-700 hover:underline dark:text-primary";
const tinted = "rounded-md bg-brand-50 dark:bg-primary/10";
const nameControlId = "landing-page-name-control";

type Direction = "asc" | "desc";
type OrderOption = { direction: Direction; label: string; href: string };
type PopupProps = {
  title: string;
  trigger: ReactElement;
  children: (close: () => void) => ReactNode;
  align?: "start" | "end";
  width?: number;
};

function ListPopup({ title, trigger, children, align = "start", width = 256 }: PopupProps) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<CSSProperties>({});

  useLayoutEffect(() => {
    if (!open) return;

    function place() {
      const anchor = triggerRef.current?.getBoundingClientRect();
      if (!anchor) return;
      const panelWidth = Math.min(width, window.innerWidth - 16);
      const aligned = align === "end" ? anchor.right - panelWidth : anchor.left;
      const left = Math.max(8, Math.min(aligned, window.innerWidth - panelWidth - 8));
      const below = window.innerHeight - anchor.bottom - 12;
      const above = anchor.top - 12;
      setPosition(below >= Math.min(above, 300)
        ? { left, width: panelWidth, top: anchor.bottom + 4, maxHeight: below }
        : { left, width: panelWidth, bottom: window.innerHeight - anchor.top + 4, maxHeight: above });
    }

    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [align, open, width]);

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger asChild ref={triggerRef}>{trigger}</Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50" />
        <Dialog.Content aria-describedby={undefined} style={position} className="fixed z-50 overflow-y-auto rounded-md border border-border bg-popover p-2 text-popover-foreground shadow-lg">
          <div className="flex items-center justify-between gap-1 pl-2">
            <Dialog.Title className="text-sm font-semibold">{title}</Dialog.Title>
            <Dialog.Close asChild>
              <button type="button" aria-label="Fechar" className={`size-11 shrink-0 rounded-md text-lg hover:bg-muted ${focus}`}>×</button>
            </Dialog.Close>
          </div>
          {children(() => setOpen(false))}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function Indicator({ direction }: { direction?: Direction }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" className="size-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round">
      <path d={direction === "asc" ? "M8 13V3m-4 4 4-4 4 4" : direction === "desc" ? "M8 3v10m-4-4 4 4 4-4" : "m4 6 4 4 4-4"} />
    </svg>
  );
}

function Orders({ items, active }: { items: readonly OrderOption[]; active?: Direction }) {
  return (
    <ul>
      {items.map(({ direction, label, href }) => (
        <li key={direction}>
          <Dialog.Close asChild>
            <Link href={href} prefetch={false} scroll={false} aria-current={active === direction || undefined} className={`flex min-h-11 items-center justify-between rounded-md px-2 text-sm hover:bg-muted ${focus} ${active === direction ? `${tinted} font-semibold text-brand-700 dark:text-primary` : ""}`}>
              {label}
              {active === direction && <span aria-hidden="true">✓</span>}
            </Link>
          </Dialog.Close>
        </li>
      ))}
    </ul>
  );
}

export function LandingPageOrder({ order, hrefs }: { order?: Direction; hrefs: Record<Direction, string> }) {
  const shortLabel = order === "asc" ? "Antigas" : order === "desc" ? "Recentes" : "Data";
  const orderLabel = order === "asc" ? "Mais antigas" : "Mais recentes";

  return (
    <ListPopup title="Última atualização" align="end" width={220} trigger={
      <button type="button" aria-label={`Ordenar por última atualização${order ? `. Ordem atual: ${orderLabel}` : ""}`} className={`inline-flex min-h-11 items-center gap-2 rounded-md whitespace-nowrap ${focus}`}>
        <span className="hidden lg:inline">Última atualização</span>
        <span className={`inline-flex items-center gap-1 px-2 py-1.5 text-xs font-medium text-brand-700 dark:text-primary ${tinted}`}>
          {shortLabel}
          <Indicator direction={order} />
        </span>
      </button>
    }>
      {() => <Orders active={order} items={[
        { direction: "desc", label: "Mais recentes", href: hrefs.desc },
        { direction: "asc", label: "Mais antigas", href: hrefs.asc },
      ]} />}
    </ListPopup>
  );
}

export function LandingPageNameFilter({ value, order, action, status, listOrder, hrefs, maxLength }: {
  value: string;
  order?: Direction;
  action: string;
  status: string;
  listOrder: string;
  hrefs: Record<Direction, string>;
  maxLength: number;
}) {
  const inputId = useId();
  const nameOrder = order === "asc" ? "A–Z" : "Z–A";
  const description = ["Filtrar e ordenar por nome", order && `Ordem atual: ${nameOrder}`, value && `Filtro ativo: ${value}`].filter(Boolean).join(". ");

  return (
    <ListPopup title="Nome" trigger={
      <button id={nameControlId} type="button" aria-label={description} className={`inline-flex min-h-11 min-w-11 items-center gap-1 rounded-md text-brand-700 dark:text-primary ${focus}`}>
        Nome
        {value && <svg aria-hidden="true" viewBox="0 0 16 16" className="size-3" fill="currentColor"><path d="M2 3h12L9.5 8.5v3.75l-3 1.25v-5z" /></svg>}
        <Indicator direction={order} />
      </button>
    }>
      {(close) => (
        <>
          <Form action={action} scroll={false} onSubmit={close} className="space-y-1 px-2">
            {status && <input type="hidden" name="estado" value={status} />}
            {listOrder && <input type="hidden" name="ordem" value={listOrder} />}
            <label htmlFor={inputId} className="text-xs font-medium text-muted-foreground">Buscar pelo nome</label>
            <div className="flex items-center gap-2">
              <Input id={inputId} name="nome" defaultValue={value} maxLength={maxLength} className="min-h-11 min-w-0" />
              <Button type="submit" className="min-h-11 shrink-0 px-3">Aplicar</Button>
            </div>
          </Form>
          <div className="mt-3 border-t border-border pt-2">
            <p className="px-2 text-xs font-medium text-muted-foreground">Ordenar por nome</p>
            <Orders active={order} items={[
              { direction: "asc", label: "A–Z", href: hrefs.asc },
              { direction: "desc", label: "Z–A", href: hrefs.desc },
            ]} />
          </div>
        </>
      )}
    </ListPopup>
  );
}

export function LandingPageNameCriterion({ value, resultCount, clearHref }: { value: string; resultCount: number; clearHref: string }) {
  const available = useRef<HTMLDivElement>(null);
  const chip = useRef<HTMLAnchorElement>(null);
  const restoreFocus = useRef(false);
  const [fits, setFits] = useState(false);
  const active = Boolean(value);
  const removeLabel = `Remover filtro Nome: ${value}`;

  useLayoutEffect(() => {
    const row = available.current;
    const content = chip.current;
    if (!row || !content) return;

    const updateFit = () => setFits(content.getBoundingClientRect().width <= row.clientWidth);
    const observer = new ResizeObserver(updateFit);
    updateFit();
    observer.observe(row);
    observer.observe(content);
    return () => observer.disconnect();
  }, [active]);

  useLayoutEffect(() => {
    if (!value && restoreFocus.current) {
      restoreFocus.current = false;
      document.getElementById(nameControlId)?.focus({ preventScroll: true });
    }
  }, [value]);

  function focusAfterRemoval(event: MouseEvent<HTMLAnchorElement>) {
    if (event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
      restoreFocus.current = true;
    }
  }

  if (!active) return null;

  return (
    <div className="flex items-center justify-between gap-2" role="group" aria-label="Critérios ativos">
      <div ref={available} className="relative min-w-0 flex-1">
        <div aria-hidden={!fits} inert={!fits} className={fits ? "" : "invisible absolute inset-x-0 top-0 h-0 overflow-hidden"}>
          <Link ref={chip} href={clearHref} prefetch={false} scroll={false} onClick={focusAfterRemoval} aria-label={removeLabel} className={`${compact} ${focus} w-max whitespace-nowrap`}>
            <span className={`${tinted} py-1.5 px-2`}>Nome: {value} <span aria-hidden="true">×</span></span>
          </Link>
        </div>
        {!fits && (
          <ListPopup title="Filtros ativos" width={304} trigger={
            <button type="button" className={`${compact} ${focus}`}>
              <span className={`${tinted} inline-flex items-center gap-1 px-2 py-1.5`}>Filtros (1)<Indicator /></span>
            </button>
          }>
            {() => (
              <div className="flex items-center justify-between gap-1 border-t border-border pl-2 text-sm">
                <span className="min-w-0 [overflow-wrap:anywhere]">Nome: {value}</span>
                <Dialog.Close asChild>
                  <Link href={clearHref} prefetch={false} scroll={false} onClick={focusAfterRemoval} aria-label={removeLabel} className={`inline-flex size-11 shrink-0 items-center justify-center rounded-md text-lg text-primary hover:bg-muted ${focus}`}>×</Link>
                </Dialog.Close>
              </div>
            )}
          </ListPopup>
        )}
      </div>
      <span role="status" className="shrink-0 whitespace-nowrap text-xs text-muted-foreground">{resultCount} {resultCount === 1 ? "resultado" : "resultados"}</span>
    </div>
  );
}
