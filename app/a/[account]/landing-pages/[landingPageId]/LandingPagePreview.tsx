"use client";

import { useState, useSyncExternalStore } from "react";
import { LoadingState } from "@/components/ui/loading-state";
import { Select } from "@/components/ui/select";

type PreviewMode = "desktop" | "mobile";
const narrowViewport = "(max-width: 767px)";

function subscribeToViewport(callback: () => void) {
  const query = window.matchMedia(narrowViewport);
  query.addEventListener("change", callback);
  return () => query.removeEventListener("change", callback);
}

export function LandingPagePreview({ src, title }: { src: string; title: string }) {
  const viewportMode = useSyncExternalStore<PreviewMode | null>(
    subscribeToViewport,
    () => window.matchMedia(narrowViewport).matches ? "mobile" : "desktop",
    () => null,
  );
  const [preferredMode, setPreferredMode] = useState<PreviewMode | null>(null);
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
  const mode = preferredMode ?? viewportMode ?? "desktop";

  return (
    <section aria-labelledby="landing-page-preview" className="min-w-0 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="landing-page-preview" className="text-base font-semibold text-foreground">Visualização privada</h2>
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
      </div>
      {loadedSrc !== src && <LoadingState label="Carregando visualização…" />}
      <div
        role="region"
        aria-label="Área de visualização da página"
        tabIndex={0}
        className="h-[min(72vh,48rem)] min-h-[26rem] overflow-x-auto rounded-md border border-border bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {viewportMode && (
          <iframe
            key={src}
            src={src}
            title={title}
            sandbox="allow-scripts"
            referrerPolicy="no-referrer"
            onLoad={() => setLoadedSrc(src)}
            className={`block h-full w-full border-0 bg-white ${mode === "mobile" ? "mx-auto max-w-[375px]" : "min-w-[960px]"}`}
          />
        )}
      </div>
    </section>
  );
}
