import type { Query } from "@tanstack/react-query";

type AnyQuery = Query<unknown, unknown>;

/**
 * Admin without internet: every list read from the server is kept on this device, and
 * shown again only when the server cannot be reached. Nothing is ever sent later.
 */
const CACHE = "collabora-admin-data-v1";
/** Name of the saved list of spaces (AdminOrgProvider) */
export const SPACES = "admin-orgs";
const PAGES_SAVED = "admin_pages_saved";
const PAGES_EVERY_MS = 6 * 3_600_000;
const LAST_ONLINE = "admin_last_online";
/** shortcut: newest 200 lists only, raise it if a page is missing offline */
const MAX = 200;
/** No answer after this long (Wi-Fi up, internet down): show the saved list meanwhile */
const SLOW_MS = 8_000;

/** They ring or open a window by themselves: an old copy would announce what is already handled */
const LIVE_ONLY = new Set([
  "staff-shift-beat",
  "staff-shifts-to-review",
  "caisse-counts-pending",
  "space-wifi-beat",
  "staff-inbox",
  "scan-codes",
  "visit-requests",
]);

export const isVisitorApp = () =>
  typeof window !== "undefined" && /^\/m(\/|$)/.test(window.location.pathname);

/** The server cannot be reached. A TypeError, as fetch throws: several screens check for that. */
export class NetworkError extends TypeError {}

/** One copy per user and per space; null = nothing to keep (visitor app, signed out) */
function urlOf(name: string): string | null {
  if (typeof caches === "undefined" || isVisitorApp()) return null;
  try {
    const user = JSON.parse(localStorage.getItem("user") || "null") as { id?: string } | null;
    if (!user?.id || !localStorage.getItem("accessToken")) return null;
    // The list of spaces is the same whichever one is open
    const org = (name !== SPACES && localStorage.getItem("admin_organization_id")) || "";
    return `/__saved/${[user.id, org, name].map(encodeURIComponent).join("/")}`;
  } catch {
    return null;
  }
}

export async function saveAdminData(name: string, data: unknown) {
  const url = urlOf(name);
  if (!url) return;
  try {
    const cache = await caches.open(CACHE);
    await cache.put(url, new Response(JSON.stringify({ at: Date.now(), data })));
    const keys = await cache.keys();
    await Promise.all(keys.slice(0, Math.max(0, keys.length - MAX)).map((k) => cache.delete(k)));
    // Signed out while writing: leave nothing behind
    if (!localStorage.getItem("accessToken")) await clearAdminData();
  } catch {
    /* phone storage full or blocked: the app works as before, online */
  }
}

export async function loadAdminData<T>(name: string): Promise<{ at: number; data: T } | null> {
  const url = urlOf(name);
  if (!url) return null;
  try {
    const res = await (await caches.open(CACHE)).match(url);
    return res ? ((await res.json()) as { at: number; data: T }) : null;
  } catch {
    return null;
  }
}

/** Client names and money: gone from the device at sign-out */
export async function clearAdminData() {
  if (typeof caches === "undefined") return;
  localStorage.removeItem(LAST_ONLINE);
  await caches.delete(CACHE).catch(() => false);
}

export const lastOnlineAt = () => Number(localStorage.getItem(LAST_ONLINE)) || null;

const isKept = ({ queryKey }: AnyQuery) => !LIVE_ONLY.has(String(queryKey[0])) && queryKey[1] !== "pending";

export function keepQuery(query: AnyQuery) {
  if (isVisitorApp()) return;
  localStorage.setItem(LAST_ONLINE, String(Date.now()));
  if (isKept(query)) void saveAdminData(query.queryHash, query.state.data);
}

/** Puts the saved list on screen. Left stale, so the next contact with the server replaces it. */
export async function restoreQuery(query: AnyQuery) {
  if (isVisitorApp()) return;
  if (query.state.data !== undefined) {
    // Already on screen: keep showing it instead of an error
    if (query.state.status === "error") query.setState({ status: "success", error: null });
    return;
  }
  if (!isKept(query)) return;
  const saved = await loadAdminData(query.queryHash);
  if (!saved || query.state.data !== undefined) return;
  query.setState({
    data: saved.data,
    dataUpdatedAt: saved.at,
    status: "success",
    error: null,
    isInvalidated: true,
  });
}

export function restoreIfSlow(query: AnyQuery) {
  if (query.state.data !== undefined || isVisitorApp()) return;
  setTimeout(() => {
    if (query.state.data === undefined && query.state.fetchStatus !== "idle") void restoreQuery(query);
  }, SLOW_MS);
}

/* ───────────── is the server answering? ───────────── */

let failed = false;
const listeners = new Set<() => void>();
export function setServerFailed(v: boolean) {
  if (failed === v) return;
  failed = v;
  listeners.forEach((l) => l());
}
export const serverFailed = () => failed;
export function onServerChange(l: () => void) {
  listeners.add(l);
  return () => void listeners.delete(l);
}

/* ───────────── pages ───────────── */

/**
 * Downloads each page and its code every 6 h, so a page never opened also works offline.
 * The service worker stores them; files already on the device are not downloaded again.
 */
export async function savePages(paths: string[]) {
  const reg = await navigator.serviceWorker?.ready;
  if (!reg || !navigator.serviceWorker.controller) return;
  const [at, list] = (localStorage.getItem(PAGES_SAVED) || "").split("|");
  if (list === String(paths) && Date.now() - Number(at) < PAGES_EVERY_MS) return;
  for (const path of paths) {
    try {
      const res = await fetch(path, { headers: { "X-Save-Page": "1" } });
      if (!res.ok || res.redirected) continue;
      const files = new Set((await res.text()).match(/static\/(?:chunks|css)\/[^"'\\\s?]+\.(?:js|css)/g));
      await Promise.all([...files].map((f) => fetch(`/_next/${f}`)));
    } catch {
      return; // offline: next launch
    }
  }
  localStorage.setItem(PAGES_SAVED, `${Date.now()}|${paths}`);
}
