import { mobileApi } from "@/lib/api/resources";
import {
  REMEMBER_URL,
  forgetVisitor,
  loadVisitorCache,
  saveVisitorCache,
  saveVisitorToken,
} from "@/lib/visitorCache";

const RENEW_AFTER_S = 30 * 24 * 60 * 60;

/** Token made by this version (it has `v`) less than 30 days ago. */
function isRecent(token?: string) {
  try {
    const part = token!.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const { iat, v } = JSON.parse(atob(part)) as { iat: number; v?: number };
    return v !== undefined && Date.now() / 1000 - iat < RENEW_AFTER_S;
  } catch {
    return false;
  }
}

/**
 * Keeps this phone's login token fresh, silently. Phones signed in before tokens were
 * used get one from their old token or their number; with a PIN and no token left the
 * visitor types the PIN next time it is needed.
 */
export async function renewVisitorToken(org: string): Promise<void> {
  const cache = loadVisitorCache(org);
  if (!cache?.memberId || isRecent(cache.accessToken)) return;
  try {
    const { accessToken } = await mobileApi.renewToken({ memberId: cache.memberId, phone: cache.phone });
    saveVisitorToken(org, cache.memberId, accessToken);
  } catch {
    /* offline, or PIN needed */
  }
}

const inFlight = new Map<string, Promise<string | null>>();

/**
 * No visitor in localStorage: ask the cookie, check the member still exists,
 * and put them back in the local cache. Resolves to the member id or null.
 * Never takes longer than `timeoutMs` (the page must not hang on "Chargement…").
 */
export function restoreVisitor(org: string, timeoutMs = 2500): Promise<string | null> {
  if (typeof window === "undefined") return Promise.resolve(null);
  const running = inFlight.get(org);
  if (running) return running;
  const job = (async () => {
    const res = await fetch(`${REMEMBER_URL}?org=${encodeURIComponent(org)}`, {
      credentials: "same-origin",
      cache: "no-store",
    });
    if (!res.ok) return null;
    const { memberId, accessToken } = (await res.json()) as { memberId: string | null; accessToken?: string | null };
    if (!memberId) return null;
    const status = await mobileApi.status(memberId).catch(() => null);
    const m = status?.member;
    if (!m?.id) {
      forgetVisitor(org);
      return null;
    }
    saveVisitorCache(
      { id: m.id, phone: m.phone, firstName: m.firstName, lastName: m.lastName, visitorNumber: m.visitorNumber, ref: m.ref },
      accessToken || undefined,
      org
    );
    return m.id;
  })().catch(() => null);
  const timed = Promise.race([
    job,
    new Promise<null>((r) => setTimeout(() => r(null), timeoutMs)),
  ]).finally(() => inFlight.delete(org));
  inFlight.set(org, timed);
  return timed;
}
