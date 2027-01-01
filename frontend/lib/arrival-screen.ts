import { useEffect, useRef, useSyncExternalStore } from "react";

/**
 * « Faire scanner » / « Scanner » are on screen: the arrival they are about shows there,
 * so the arrival pop-ups wait instead of covering it.
 */
let open = 0;
const listeners = new Set<() => void>();
const set = (by: 1 | -1) => {
  open += by;
  listeners.forEach((l) => l());
};

export function useHoldArrivalPopups(active: boolean) {
  useEffect(() => {
    if (!active) return;
    set(1);
    return () => set(-1);
  }, [active]);
}

export function useArrivalPopupsHeld() {
  const held = useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => open > 0,
    () => false,
  );
  const ref = useRef(held);
  ref.current = held;
  return { held, ref };
}
