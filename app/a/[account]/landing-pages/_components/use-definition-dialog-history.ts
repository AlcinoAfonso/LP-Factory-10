"use client";

import { useEffect, useLayoutEffect, useRef } from "react";

// Keep Back within the current management page until the dialog resolves the exit.
export function useDefinitionDialogHistory(open: boolean, requestClose: () => void) {
  const request = useRef(requestClose);
  const entry = useRef(false);
  useLayoutEffect(() => { request.current = requestClose; });

  useEffect(() => {
    if (!open) return;
    const pushEntry = () => {
      window.history.pushState({ ...window.history.state }, "", window.location.href);
      entry.current = true;
    };
    pushEntry();
    function onBack() {
      if (!entry.current) return;
      pushEntry();
      request.current();
    }
    window.addEventListener("popstate", onBack);
    return () => {
      entry.current = false;
      window.removeEventListener("popstate", onBack);
    };
  }, [open]);

  return () => {
    if (entry.current) {
      entry.current = false;
      window.history.back();
    }
  };
}
