'use client';

import { useEffect, useId, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';

export function useHeaderMenu() {
  const id = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const insideClick = useRef<Event | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;

    function closeOnOutsideClick(event: Event) {
      if (event !== insideClick.current) setOpen(false);
    }

    document.addEventListener('click', closeOnOutsideClick);
    return () => document.removeEventListener('click', closeOnOutsideClick);
  }, [open]);

  return {
    id,
    open,
    triggerRef,
    close: () => setOpen(false),
    toggle: () => setOpen((value) => !value),
    onClickCapture(event: MouseEvent<HTMLDivElement>) {
      // React capture also receives clicks in the account switcher's portal.
      insideClick.current = event.nativeEvent;
    },
    onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
      if (!open || event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      setOpen(false);
      triggerRef.current?.focus({ preventScroll: true });
    },
  };
}
