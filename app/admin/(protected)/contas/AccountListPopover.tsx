"use client";

import * as Dialog from "@radix-ui/react-dialog";
import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactElement, type ReactNode } from "react";

export const accountControlFocus = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

type Props = {
  title: string;
  trigger: ReactElement;
  children: (close: () => void) => ReactNode;
  align?: "start" | "end";
  width?: number;
  dimBackground?: boolean;
};

export function AccountListPopover({ title, trigger, children, align = "start", width = 256, dimBackground }: Props) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<CSSProperties>({});

  useLayoutEffect(() => {
    if (!open) return;

    function placePanel() {
      const anchor = triggerRef.current?.getBoundingClientRect();
      if (!anchor) return;
      const panelWidth = Math.min(width, window.innerWidth - 16);
      const preferredLeft = align === "end" ? anchor.right - panelWidth : anchor.left;
      const left = Math.max(8, Math.min(preferredLeft, window.innerWidth - panelWidth - 8));
      const below = window.innerHeight - anchor.bottom - 12;
      const above = anchor.top - 12;
      setPosition(below >= Math.min(above, 300)
        ? { left, width: panelWidth, top: anchor.bottom + 4, maxHeight: below }
        : { left, width: panelWidth, bottom: window.innerHeight - anchor.top + 4, maxHeight: above });
    }

    placePanel();
    window.addEventListener("resize", placePanel);
    return () => window.removeEventListener("resize", placePanel);
  }, [align, open, width]);

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger asChild ref={triggerRef}>{trigger}</Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className={`fixed inset-0 z-50 ${dimBackground ? "bg-black/10" : ""}`} />
        <Dialog.Content aria-describedby={undefined} style={position} className="fixed z-50 overflow-y-auto rounded-md border border-border bg-popover p-2 text-popover-foreground shadow-lg">
          <div className="flex items-center justify-between gap-2 pl-2">
            <Dialog.Title className="text-sm font-semibold">{title}</Dialog.Title>
            <Dialog.Close asChild>
              <button type="button" aria-label="Fechar" className={`size-11 shrink-0 rounded-md text-lg hover:bg-muted ${accountControlFocus}`}>×</button>
            </Dialog.Close>
          </div>
          {children(() => setOpen(false))}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
