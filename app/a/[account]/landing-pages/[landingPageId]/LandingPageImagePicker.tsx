"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { FeedbackMessage } from "@/components/ui/feedback-message";
import { FormFieldLabel } from "@/components/ui/form-field";
import { LoadingState } from "@/components/ui/loading-state";
import { Select } from "@/components/ui/select";
import { COMMUNICATION_IMAGE_MAX_BYTES } from "../../../../../lib/communication-base/materials";
import { manualEditRasterTypes, type ManualEditImageType, type ManualEditMaterialReference } from "../../../../../lib/landing-pages/manual-edit-protocol";

type Material = { id: string; section: string; name: string };
type MaterialPreview = { url: string; bytes: ArrayBuffer; mime: ManualEditImageType; name: string; reference: ManualEditMaterialReference };

function itemKey(item: Material) {
  return item.section + "/" + item.id;
}

export function LandingPageImagePicker({ src, name, disabled, onImage, onReset }: {
  src: string;
  name?: string;
  disabled: boolean;
  onImage: (bytes: ArrayBuffer, mime: ManualEditImageType, name: string, reference: ManualEditMaterialReference) => void;
  onReset: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const request = useRef<AbortController | null>(null);
  const imageUrl = useRef<string | null>(null);
  const [items, setItems] = useState<Material[] | null>(null);
  const [item, setItem] = useState("");
  const [preview, setPreview] = useState<MaterialPreview | null>(null);
  const [decoded, setDecoded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);

  useEffect(() => () => {
    request.current?.abort();
    if (imageUrl.current) URL.revokeObjectURL(imageUrl.current);
  }, []);

  function clearImage() {
    if (imageUrl.current) URL.revokeObjectURL(imageUrl.current);
    imageUrl.current = null;
    setPreview(null);
    setDecoded(false);
  }

  async function readMaterial(material?: Material) {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    setError(false);
    try {
      const query = new URLSearchParams();
      if (material) {
        query.set("section", material.section);
        query.set("item", material.id);
      }
      const response = await fetch(src + "/materiais?" + query, {
        credentials: "same-origin", redirect: "error", cache: "no-store", signal: controller.signal,
      });
      if (!response.ok) throw new Error("material_unavailable");
      if (!material) {
        const list: Material[] = await response.json();
        if (!controller.signal.aborted) setItems(list);
        return;
      }
      const mime = manualEditRasterTypes.find((type) => type === response.headers.get("content-type"));
      const digest = response.headers.get("x-landing-page-material-digest");
      const bytes = await response.arrayBuffer();
      if (!mime || !digest || !/^[\da-f]{64}$/.test(digest) || bytes.byteLength <= 0 || bytes.byteLength > COMMUNICATION_IMAGE_MAX_BYTES) {
        throw new Error("material_invalid");
      }
      if (controller.signal.aborted) return;
      const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
      imageUrl.current = url;
      setPreview({ url, bytes, mime, name: material.name, reference: { id: material.id, section: material.section, digest } });
    } catch {
      if (!controller.signal.aborted) setError(true);
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  return (
    <div className="space-y-2">
      {name && <p className="break-words text-sm text-muted-foreground">{name}</p>}
      <div className="flex flex-wrap gap-2">
        <Button ref={trigger} type="button" variant="secondary" className="min-h-11" disabled={disabled} onClick={() => {
          setItems(null);
          setItem("");
          dialog.current?.showModal();
          void readMaterial();
        }}>
          Trocar imagem
        </Button>
        {name && <Button type="button" variant="secondary" className="min-h-11" disabled={disabled} onClick={onReset}>Restaurar original</Button>}
      </div>
      <dialog ref={dialog} aria-labelledby="landing-page-material-title"
        className="max-h-[85dvh] w-[calc(100%-2rem)] max-w-sm space-y-3 overflow-y-auto rounded-lg border border-border bg-background p-4 text-foreground shadow-lg backdrop:bg-black/50"
        onClose={() => {
          request.current?.abort();
          clearImage();
          trigger.current?.focus({ preventScroll: true });
        }}>
        <h3 id="landing-page-material-title" className="text-base font-semibold">Trocar imagem</h3>
        <p className="text-sm text-muted-foreground">As opções são imagens armazenadas no acervo da conta.</p>
        {items?.length ? (
          <div className="space-y-1">
            <FormFieldLabel htmlFor="landing-page-material">Imagem do acervo</FormFieldLabel>
            <Select id="landing-page-material" className="min-h-11" value={item} onChange={(event) => {
              const selected = items.find((entry) => itemKey(entry) === event.target.value);
              setItem(event.target.value);
              clearImage();
              if (selected) void readMaterial(selected);
            }}>
              <option value="" disabled>Selecione uma imagem</option>
              {items.map((entry) => <option value={itemKey(entry)} key={itemKey(entry)}>{entry.name}</option>)}
            </Select>
          </div>
        ) : items && <p className="text-sm text-muted-foreground">Nenhuma imagem do acervo disponível para substituir.</p>}
        {loading && <LoadingState label={item ? "Carregando imagem…" : "Carregando imagens do acervo…"} />}
        {preview && (
          <Image src={preview.url} width={256} height={144} unoptimized alt={preview.name}
            className="h-32 w-full rounded-md bg-muted object-contain"
            onLoad={() => setDecoded(true)} onError={() => {
              clearImage();
              setError(true);
            }} />
        )}
        {error && <FeedbackMessage tone="warning">Não foi possível abrir {item ? "esta imagem" : "o acervo"}. Tente de novo.</FeedbackMessage>}
        <div className="flex flex-wrap gap-2">
          <Button type="button" className="min-h-11" disabled={!preview || !decoded || disabled} onClick={() => {
            if (!preview || !decoded) return;
            onImage(preview.bytes, preview.mime, preview.name, preview.reference);
            dialog.current?.close();
          }}>Usar imagem</Button>
          <Button type="button" variant="secondary" className="min-h-11" onClick={() => dialog.current?.close()}>Cancelar</Button>
        </div>
      </dialog>
    </div>
  );
}
