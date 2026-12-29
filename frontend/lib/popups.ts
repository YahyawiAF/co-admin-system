/**
 * Pop-ups of the member app: which one shows, when. Pure (no imports, no DOM):
 * tested by tests/popups.spec.ts. The server cleans the saved settings
 * (backend modules/mobile/popup-settings.ts), same ids and defaults.
 */
export type PopupId = "tarif" | "reward" | "source" | "install" | "profile";

export type PopupSettings = {
  /** « Tu es arrivé ? » when the app opens: outside the order and the maximum */
  arrival: boolean;
  /** Pop-ups after one check-in, 0 to 5 */
  maxPerVisit: number;
  /** The admin's order */
  items: { id: PopupId; on: boolean }[];
};

export const MAX_POPUPS_PER_VISIT = 5;

/** Used while the settings can't be loaded. */
export const DEFAULT_POPUPS: PopupSettings = {
  arrival: true,
  maxPerVisit: 2,
  items: [
    { id: "tarif", on: true },
    { id: "reward", on: true },
    { id: "source", on: false },
    { id: "install", on: false },
    { id: "profile", on: true },
  ],
};

/** Has the pop-up something to show? undefined = still loading. */
export type PopupReady = Partial<Record<PopupId, boolean>>;

/**
 * Next pop-up of this check-in in the admin's order; one with nothing to show leaves
 * its place. "wait" = the next in line is still loading; null = nothing left.
 */
export function nextPopup(
  settings: PopupSettings,
  shown: readonly PopupId[],
  ready: PopupReady
): PopupId | "wait" | null {
  if (shown.length >= settings.maxPerVisit) return null;
  for (const { id, on } of settings.items) {
    if (!on || shown.includes(id) || ready[id] === false) continue;
    return ready[id] ? id : "wait";
  }
  return null;
}

/** Admin list: « Pop-up 1 », « Prochaine visite » (over the maximum), « Désactivé ». */
export function popupLabels(settings: PopupSettings): Record<PopupId, string> {
  const labels = {} as Record<PopupId, string>;
  let rank = 0;
  for (const { id, on } of settings.items) {
    if (on) rank += 1;
    labels[id] =
      !on || settings.maxPerVisit === 0
        ? "Désactivé"
        : rank <= settings.maxPerVisit
          ? `Pop-up ${rank}`
          : "Prochaine visite";
  }
  return labels;
}

export function movePopup(items: PopupSettings["items"], index: number, dir: -1 | 1) {
  const to = index + dir;
  if (to < 0 || to >= items.length) return items;
  const next = [...items];
  [next[index], next[to]] = [next[to], next[index]];
  return next;
}

/** « J'explore » on this device: at = when, away = not on the space Wi-Fi then. */
export type ExploreAnswer = { at: number; away: boolean };

export const EXPLORE_QUIET_MS = 3 * 3600_000;

/** Quiet for 3 h after « J'explore », unless it was said away and the phone is now on the space Wi-Fi. */
export function exploreKeepsQuiet(saved: ExploreAnswer | null, onSpaceWifi: boolean, now: number) {
  if (!saved) return false;
  const age = now - saved.at;
  if (age < 0 || age >= EXPLORE_QUIET_MS) return false;
  return !(saved.away && onSpaceWifi);
}

/** A Wi-Fi answer is only good for the network of that moment: older than this, ask the server again. */
export const STATUS_FRESH_MS = 30_000;

export function statusIsFresh(checkedAt: number | undefined, now: number) {
  return !!checkedAt && now - checkedAt >= 0 && now - checkedAt <= STATUS_FRESH_MS;
}
