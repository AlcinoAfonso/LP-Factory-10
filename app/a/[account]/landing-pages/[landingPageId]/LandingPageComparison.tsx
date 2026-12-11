"use client";

import { useRef, useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { PrivatePreviewFrame } from "./LandingPagePreview";
import type { LandingPageViewport } from "./preview-frame-width";

type Version = { id: string; version_number: number };
const slots = ["first", "second"] as const;
type Slot = typeof slots[number];
const labels = { first: "Primeira versão", second: "Segunda versão" };
const desktopQuery = "(min-width: 1024px)";

function subscribe(callback: () => void) {
  const query = window.matchMedia(desktopQuery);
  query.addEventListener("change", callback);
  return () => query.removeEventListener("change", callback);
}

export function LandingPageComparison({ versions, selected, previewBase, pageName }: {
  versions: Version[]; selected: Version; previewBase: string; pageName: string;
}) {
  const [opened, setOpened] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const other = versions.find((version) => version.id !== selected.id);
  if (!other) return null;

  return (
    <>
      <Button ref={trigger} type="button" variant="secondary" aria-haspopup="dialog" className="min-h-11"
        onClick={() => { dialog.current?.showModal(); setOpened(true); }}>
        Comparar versões
      </Button>
      <dialog ref={dialog} aria-labelledby="compare-landing-page-title"
        className="fixed inset-0 !m-0 h-dvh max-h-none w-full max-w-none overflow-y-auto bg-background p-0 text-foreground"
        onClose={() => { setOpened(false); trigger.current?.focus({ preventScroll: true }); }}>
        <header className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 border-b border-border bg-background px-3 py-2 sm:px-4">
          <h2 id="compare-landing-page-title" className="text-base font-semibold">Comparar versões</h2>
          <Button type="button" variant="secondary" className="min-h-11" onClick={() => dialog.current?.close()}>
            Fechar comparação
          </Button>
        </header>
        {opened && <ComparisonPanels versions={versions} selected={selected} other={other} previewBase={previewBase} pageName={pageName} />}
      </dialog>
    </>
  );
}

function ComparisonPanels({ versions, selected, other, previewBase, pageName }: {
  versions: Version[]; selected: Version; other: Version; previewBase: string; pageName: string;
}) {
  const desktop = useSyncExternalStore(subscribe, () => window.matchMedia(desktopQuery).matches, () => false);
  const [pair, setPair] = useState({ first: selected, second: other });
  const [visible, setVisible] = useState<Slot>("first");
  const [mode, setMode] = useState<LandingPageViewport>("desktop");
  const shown = desktop ? slots : [visible];

  function choose(slot: Slot, id: string) {
    const version = versions.find((item) => item.id === id);
    if (!version) return;
    const opposite = slot === "first" ? "second" : "first";
    setPair((current) => ({
      ...current,
      [slot]: version,
      [opposite]: current[opposite].id === id ? current[slot] : current[opposite],
    }));
    setVisible(slot);
  }

  return (
    <div className="space-y-3 px-3 py-3 sm:px-4">
      <div className="grid grid-cols-2 gap-2 lg:flex lg:flex-wrap">
        {slots.map((slot) => (
          <label key={slot} className="min-w-0 space-y-1 text-sm font-medium lg:w-44">
            <span>{labels[slot]}</span>
            <Select value={pair[slot].id} onChange={(event) => choose(slot, event.target.value)} className="min-h-11">
              {versions.map((version) => <option key={version.id} value={version.id}>Versão {version.version_number}</option>)}
            </Select>
          </label>
        ))}
        {desktop && (
          <label className="space-y-1 text-sm font-medium lg:w-44">
            <span>Modo de visualização</span>
            <Select value={mode} onChange={(event) => setMode(event.target.value === "mobile" ? "mobile" : "desktop")} className="min-h-11">
              <option value="desktop">Desktop</option>
              <option value="mobile">Celular</option>
            </Select>
          </label>
        )}
      </div>
      {!desktop && (
        <div role="group" aria-label="Alternar versão exibida" className="grid gap-1">
          {slots.map((slot) => (
            <Button key={slot} type="button" variant="secondary"
              aria-pressed={visible === slot} className="min-h-11 justify-start gap-2 aria-pressed:border-primary aria-pressed:bg-muted"
              onClick={() => setVisible(slot)}>
              <span aria-hidden="true">{visible === slot ? "⌄" : "›"}</span> Versão {pair[slot].version_number}
              {visible === slot && <span aria-hidden="true" className="ml-auto size-2 rounded-full bg-state-success" />}
            </Button>
          ))}
        </div>
      )}
      <div className="grid gap-3 lg:grid-cols-2">
        {shown.map((slot) => {
          const version = pair[slot];
          return (
            <section key={slot} className="min-w-0 space-y-2" aria-label={`Versão ${version.version_number}`}>
              {desktop && <h3 className="text-sm font-semibold">Versão {version.version_number}</h3>}
              <PrivatePreviewFrame src={`${previewBase}/${version.id}`}
                title={`${pageName}, versão ${version.version_number}`} mode={desktop ? mode : "mobile"} comparison />
            </section>
          );
        })}
      </div>
    </div>
  );
}
