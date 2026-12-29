"use client";

import { createContext, useContext, useEffect, useState } from "react";

/**
 * While something must be read first (the space rules), other popups wait:
 * the shared Dialog / Sheet stay closed and open right after.
 * Default: nothing waits (admin and everywhere outside the visitor app).
 */
export const ModalGateContext = createContext<{ blocked: boolean }>({ blocked: false });

export function useModalGate() {
  return useContext(ModalGateContext).blocked;
}

const OPEN_MODAL =
  '[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"], [aria-modal="true"]';
const CHECK_MS = 400;

/**
 * True once nothing else is on screen (rules, team message, guide, stories, a sheet the
 * member opened): for pop-ups that open by themselves. Turns false again with `want`.
 */
export function useModalFree(want: boolean) {
  const blocked = useModalGate();
  const active = want && !blocked;
  const [free, setFree] = useState(false);
  useEffect(() => {
    setFree(false);
    if (!active) return;
    const t = window.setInterval(() => {
      if (document.querySelector(OPEN_MODAL)) return;
      window.clearInterval(t);
      setFree(true);
    }, CHECK_MS);
    return () => window.clearInterval(t);
  }, [active]);
  return active && free;
}
