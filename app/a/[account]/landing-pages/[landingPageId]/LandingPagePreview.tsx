"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { LoadingState } from "@/components/ui/loading-state";
import { Select } from "@/components/ui/select";
import { connectLandingPagePreview } from "../../../../../lib/landing-pages/preview-bridge";
import { LandingPageManualEditor } from "./LandingPageManualEditor";
import { previewFrameWidthClass, type LandingPageViewport } from "./preview-frame-width";

const narrowViewport = "(max-width: 767px)";

function subscribeToViewport(callback: () => void) {
  const query = window.matchMedia(narrowViewport);
  query.addEventListener("change", callback);
  return () => query.removeEventListener("change", callback);
}

export function LandingPagePreview({ src, title, editableVersion }: { src: string; title: string; editableVersion?: number }) {
  const viewportMode = useSyncExternalStore<LandingPageViewport | null>(
    subscribeToViewport,
    () => window.matchMedia(narrowViewport).matches ? "mobile" : "desktop",
    () => null,
  );
  const [preferredMode, setPreferredMode] = useState<LandingPageViewport | null>(null);
  const [fullView, setFullView] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const mode = preferredMode ?? viewportMode ?? "desktop";

  useEffect(() => {
    if (!fullView) return;
    const root = document.documentElement;
    const previousOverflow = root.style.overflow;
    root.style.overflow = "hidden";
    return () => { root.style.overflow = previousOverflow; };
  }, [fullView]);

  return (
    <section aria-labelledby="landing-page-preview" className="min-w-0 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="landing-page-preview" className="text-base font-semibold text-foreground">Visualização privada</h2>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 text-sm">
            <span className="sr-only">Modo de visualização</span>
            <Select
              value={mode}
              onChange={(event) => setPreferredMode(event.target.value === "mobile" ? "mobile" : "desktop")}
              className="min-h-11 w-32"
            >
              <option value="desktop">Desktop</option>
              <option value="mobile">Celular</option>
            </Select>
          </label>
          <Button ref={trigger} variant="secondary" aria-haspopup="dialog" className="min-h-11 border border-border"
            onClick={() => {
              dialog.current?.showModal();
              setFullView(true);
            }}>
            Visualizar
          </Button>
          {editableVersion !== undefined && (
            <LandingPageManualEditor src={src} version={editableVersion} mode={mode} />
          )}
        </div>
      </div>
      <PrivatePreviewFrame src={src} title={title} mode={viewportMode ? mode : null} />

      <dialog
        ref={dialog}
        aria-labelledby="landing-page-full-preview-title"
        onClose={() => {
          setFullView(false);
          trigger.current?.focus({ preventScroll: true });
        }}
        className="fixed inset-0 !m-0 h-dvh max-h-none w-full max-w-none overflow-hidden border-0 bg-background p-0 text-foreground"
      >
        <div className="flex h-full flex-col">
          <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2 sm:px-4">
            <h2 id="landing-page-full-preview-title" className="text-base font-semibold">Visualização em tela inteira</h2>
            <Button variant="secondary" onClick={() => dialog.current?.close()} className="min-h-11 border border-border">
              Fechar visualização
            </Button>
          </header>
          {fullView && <PrivatePreviewFrame src={src} title={title} mode="full" />}
        </div>
      </dialog>
    </section>
  );
}

export function PrivatePreviewFrame({ src, title, mode, comparison = false }: {
  src: string; title: string; mode: LandingPageViewport | "full" | null; comparison?: boolean;
}) {
  const [loaded, setLoaded] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const disconnect = useRef<() => void>(null);
  const frameRef = useCallback((frame: HTMLIFrameElement | null) => {
    if (!frame) disconnect.current?.();
  }, []);
  const frameKey = src + ":" + attempt;
  const full = mode === "full";

  return (
    <>
      {loaded !== frameKey && <LoadingState label="Carregando visualização…" />}
      {failed === frameKey && (
        <Button type="button" variant="secondary" onClick={() => setAttempt((next) => next + 1)}>
          Recarregar visualização
        </Button>
      )}
      <div
        role="region"
        aria-label="Área de visualização da página"
        tabIndex={0}
        className={full
          ? "min-h-0 flex-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          : comparison
            ? "h-[min(72dvh,48rem)] overflow-x-auto rounded-md border border-border bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            : "-mx-3 h-[min(72vh,48rem)] min-h-[26rem] overflow-x-auto border-y border-border bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:-mx-4 md:mx-0 md:rounded-md md:border"}
      >
        {mode && (
          <iframe
            key={frameKey}
            ref={frameRef}
            src={src}
            title={title}
            sandbox="allow-scripts"
            referrerPolicy="no-referrer"
            onLoad={(event) => {
              setLoaded(frameKey);
              const target = event.currentTarget.contentWindow;
              if (!target) return;
              disconnect.current?.();
              disconnect.current = connectLandingPagePreview(target, src, () => setFailed(frameKey));
            }}
            className={`block h-full w-full border-0 bg-white ${mode === "full" ? "" : previewFrameWidthClass[mode]}`}
          />
        )}
      </div>
    </>
  );
}
