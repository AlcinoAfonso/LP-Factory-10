"use client";

import * as Dialog from "@radix-ui/react-dialog";
import Form from "next/form";
import Link from "next/link";
import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactElement, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const focus = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";
const compact = "inline-flex min-h-11 min-w-11 items-center gap-1 rounded-md px-2 text-xs font-medium text-brand-700 hover:underline dark:text-primary";
const tinted = "rounded-md bg-brand-50 dark:bg-primary/10";

export type ListColumn = "nome" | "nicho" | "estado" | "data";
export type ListOrderOption = { label: string; href: string; active: boolean };
export type ListCriterion = { column: ListColumn; label: string; value: string; href: string };
type Direction = "asc" | "desc";
type Choice = { label: string; href: string; active: boolean };
type Filter =
  | { kind: "text"; name: "nome" | "nicho"; label: string; value: string; extra?: Choice }
  | { kind: "choices"; choices: Choice[]; message?: string }
  | { kind: "dates"; from: string; to: string };
type ColumnProps = {
  column: ListColumn;
  label: string;
  mobileLabel?: string;
  activeValue: string;
  action: string;
  preserved: Record<string, string>;
  filter: Filter;
  direction?: Direction;
  orders?: ListOrderOption[];
  isMobileColumns?: boolean;
};

function controlId(column: ListColumn) {
  return "landing-page-control-" + column;
}

function ListPopup({ title, trigger, children, align = "start", width = 256 }: {
  title: string;
  trigger: ReactElement;
  children: (close: () => void) => ReactNode;
  align?: "start" | "end";
  width?: number;
}) {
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
              <button type="button" aria-label="Fechar" className={"size-11 shrink-0 rounded-md text-lg hover:bg-muted " + focus}>×</button>
            </Dialog.Close>
          </div>
          {children(() => setOpen(false))}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function Funnel({ active }: { active: boolean }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" className="size-3.5 shrink-0" fill={active ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round">
      <path d="M2 3h12L9.5 8.5v3.75l-3 1.25v-5z" />
    </svg>
  );
}

function Arrow({ direction }: { direction: Direction }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" className="size-3 shrink-0 text-brand-700 dark:text-primary" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
      <path d={direction === "asc" ? "M8 13V3m-4 4 4-4 4 4" : "M8 3v10m-4-4 4 4 4-4"} />
    </svg>
  );
}

function Choices({ items }: { items: Choice[] }) {
  return (
    <ul>
      {items.map(({ label, href, active }) => (
        <li key={label}>
          <Dialog.Close asChild>
            <Link href={href} prefetch={false} scroll={false} aria-current={active || undefined} className={"flex min-h-11 items-center justify-between gap-2 rounded-md px-2 text-sm hover:bg-muted " + focus + (active ? " " + tinted + " font-semibold text-brand-700 dark:text-primary" : "")}>
              {label}
              {active && <span aria-hidden="true">✓</span>}
            </Link>
          </Dialog.Close>
        </li>
      ))}
    </ul>
  );
}

function FilterFields({ filter, action, preserved, close }: Pick<ColumnProps, "filter" | "action" | "preserved"> & { close: () => void }) {
  if (filter.kind === "choices") {
    return filter.message ? <p className="p-2 text-sm text-muted-foreground">{filter.message}</p> : <Choices items={filter.choices} />;
  }

  return (
    <>
      <Form action={action} scroll={false} onSubmit={close} className="space-y-2 px-2">
        {Object.entries(preserved).map(([key, value]) => <input key={key} name={key} value={value} type="hidden" />)}
        {filter.kind === "text" ? (
          <label className="block space-y-1 text-xs font-medium text-muted-foreground">
            <span>{filter.label}</span>
            <Input name={filter.name} defaultValue={filter.value} maxLength={160} className="min-h-11 min-w-0" />
          </label>
        ) : (
          <>
            <label className="block space-y-1 text-xs font-medium text-muted-foreground">
              <span>Data inicial</span>
              <Input name="de" type="date" defaultValue={filter.from} className="min-h-11 min-w-0" />
            </label>
            <label className="block space-y-1 text-xs font-medium text-muted-foreground">
              <span>Data final</span>
              <Input name="ate" type="date" defaultValue={filter.to} className="min-h-11 min-w-0" />
            </label>
          </>
        )}
        <Button type="submit" className="min-h-11 px-3">Aplicar</Button>
      </Form>
      {filter.kind === "text" && filter.extra && <div className="mt-1"><Choices items={[filter.extra]} /></div>}
    </>
  );
}

export function LandingPageColumnControl({
  column, label, mobileLabel, activeValue, action, preserved, filter, direction, orders, isMobileColumns,
}: ColumnProps) {
  const selectedOrder = orders?.find(({ active }) => active)?.label;
  const description = [
    isMobileColumns ? "Colunas: " + label : (orders ? "Filtrar e ordenar por " : "Filtrar por ") + label,
    selectedOrder && "Ordem atual: " + selectedOrder,
    activeValue && "Filtro ativo: " + activeValue,
  ].filter(Boolean).join(". ");

  return (
    <ListPopup title={isMobileColumns ? "Colunas" : label} align={column === "data" || isMobileColumns ? "end" : "start"} trigger={
      <button id={isMobileColumns ? "landing-page-mobile-columns" : controlId(column)} type="button" aria-label={description} className={(isMobileColumns ? compact : "inline-flex min-h-11 min-w-11 items-center gap-1 rounded-md whitespace-nowrap hover:text-primary") + (activeValue ? " text-primary " : " ") + focus}>
        {isMobileColumns ? "Colunas" : mobileLabel ? <><span className="sm:hidden">{mobileLabel}</span><span className="hidden sm:inline">{label}</span></> : label}
        {!isMobileColumns && <Funnel active={Boolean(activeValue)} />}
        {!isMobileColumns && direction && <Arrow direction={direction} />}
      </button>
    }>
      {(close) => (
        <>
          {isMobileColumns && <p className="px-2 pb-2 text-sm font-medium">{label}</p>}
          <FilterFields filter={filter} action={action} preserved={preserved} close={close} />
          {orders && (
            <div className="mt-2 border-t border-border pt-2">
              <p className="px-2 text-xs font-medium text-muted-foreground">Ordenar</p>
              <Choices items={orders} />
            </div>
          )}
        </>
      )}
    </ListPopup>
  );
}

export function LandingPageCriteria({ items, resultCount, clearHref }: { items: ListCriterion[]; resultCount: number; clearHref: string }) {
  const available = useRef<HTMLDivElement>(null);
  const strip = useRef<HTMLUListElement>(null);
  const restoreFocus = useRef<ListColumn | "heading" | null>(null);
  const [fits, setFits] = useState(false);
  const active = items.length > 0;

  useLayoutEffect(() => {
    const row = available.current;
    const content = strip.current;
    if (!row || !content) return;

    const updateFit = () => setFits(content.getBoundingClientRect().width <= row.clientWidth);
    const observer = new ResizeObserver(updateFit);
    updateFit();
    observer.observe(row);
    observer.observe(content);
    return () => observer.disconnect();
  }, [active]);

  useLayoutEffect(() => {
    const destination = restoreFocus.current;
    if (!destination) return;
    restoreFocus.current = null;
    const heading = document.getElementById("landing-pages-heading");
    const control = destination === "heading" ? heading : document.getElementById(controlId(destination));
    const visibleControl = control?.getClientRects().length ? control : document.getElementById("landing-page-mobile-columns");
    (visibleControl ?? heading)?.focus({ preventScroll: true });
  }, [items]);

  if (!active) return null;

  return (
    <div className="flex items-center justify-between gap-2" role="group" aria-label="Critérios ativos">
      <div ref={available} className="relative min-w-0 flex-1">
        <div aria-hidden={!fits} inert={!fits} className={fits ? "" : "invisible absolute inset-x-0 top-0 h-0 overflow-hidden"}>
          <ul ref={strip} className="flex w-max items-center gap-1 whitespace-nowrap">
            {items.map(({ column, label, value, href }) => (
              <li key={column}>
                <Link href={href} prefetch={false} scroll={false} onNavigate={() => { restoreFocus.current = column; }} aria-label={"Remover filtro " + label + ": " + value} className={compact + " " + focus}>
                  <span className={tinted + " px-2 py-1.5"}>{label}: {value} <span aria-hidden="true">×</span></span>
                </Link>
              </li>
            ))}
            <li><Link href={clearHref} prefetch={false} scroll={false} onNavigate={() => { restoreFocus.current = "heading"; }} className={compact + " " + focus}>Limpar filtros</Link></li>
          </ul>
        </div>
        {!fits && (
          <ListPopup title="Filtros ativos" width={304} trigger={
            <button type="button" className={compact + " " + focus}>
              <span className={tinted + " inline-flex items-center gap-1 px-2 py-1.5"}>Filtros ({items.length})<Funnel active /></span>
            </button>
          }>
            {() => (
              <>
                <ul className="divide-y divide-border border-t border-border">
                  {items.map(({ column, label, value, href }) => (
                    <li key={column} className="flex items-center justify-between gap-2 pl-2 text-sm">
                      <span className="min-w-0 [overflow-wrap:anywhere]">{label}: {value}</span>
                      <Dialog.Close asChild>
                        <Link href={href} prefetch={false} scroll={false} onNavigate={() => { restoreFocus.current = column; }} aria-label={"Remover filtro " + label + ": " + value} className={"inline-flex size-11 shrink-0 items-center justify-center rounded-md text-lg text-primary hover:bg-muted " + focus}>×</Link>
                      </Dialog.Close>
                    </li>
                  ))}
                </ul>
                <Dialog.Close asChild>
                  <Link href={clearHref} prefetch={false} scroll={false} onNavigate={() => { restoreFocus.current = "heading"; }} className={compact + " " + focus}>Limpar filtros</Link>
                </Dialog.Close>
              </>
            )}
          </ListPopup>
        )}
      </div>
      <span role="status" className="shrink-0 whitespace-nowrap text-xs text-muted-foreground">{resultCount} {resultCount === 1 ? "resultado" : "resultados"}</span>
    </div>
  );
}
