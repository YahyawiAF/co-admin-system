import { useSyncExternalStore } from "react";

const watch = (query: string) => ({
  subscribe: (cb: () => void) => {
    const mq = window.matchMedia(query);
    mq.addEventListener("change", cb);
    return () => mq.removeEventListener("change", cb);
  },
  now: () => window.matchMedia(query).matches,
});
const PHONE = watch("(max-width: 639px)");
const NARROW = watch("(max-width: 767px)");

/** Phone width (Tailwind `max-sm`), for screens built differently on phones. */
export function useIsPhone() {
  return useSyncExternalStore(PHONE.subscribe, PHONE.now, () => false);
}

/** Under 768 px: seats are chosen on the phone picker, never on the shrunken plan. */
export function useIsNarrow() {
  return useSyncExternalStore(NARROW.subscribe, NARROW.now, () => false);
}
