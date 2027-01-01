import type { ScanOutcome } from "@/lib/api/resources";
import { isFreshScanTime } from "@/lib/visitorCache";

/**
 * « Faire scanner »: the QR on the team's phone is the normal entry address plus `?c=CODE`.
 * The code follows the member through login or signup (storage, and the address in case
 * storage is blocked), is sent once with the check-in, then forgotten.
 */
const key = (org: string) => `visitor-scan-code:${org}`;
const memory = new Map<string, { code: string; at: number }>();

const clean = (raw?: string | null) => {
  const v = (raw || "").trim().toUpperCase();
  return /^[A-Z0-9]{8,16}$/.test(v) ? v : null;
};

/** Code in a scanned address, or null (the printed QR has none). */
export function scanCodeIn(text: string): string | null {
  try {
    return clean(new URL(text, window.location.origin).searchParams.get("c"));
  } catch {
    return null;
  }
}

export const scanEntryUrl = (org: string, code: string) => `${window.location.origin}/m/${org}/entry?c=${code}`;

/** A new scan replaces the last one; the printed QR (null) drops it. */
export function rememberScanCode(org: string, code: string | null) {
  if (!code) return forgetScanCode(org);
  const saved = { code, at: Date.now() };
  memory.set(org, saved);
  try {
    localStorage.setItem(key(org), JSON.stringify(saved));
  } catch {
    /* storage blocked: memory and the address still hold it */
  }
}

export function readScanCode(org: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    const q = new URLSearchParams(window.location.search);
    const code = clean(q.get("c"));
    if (code && isFreshScanTime(Number(q.get("checkin") || q.get("at")))) return code;
  } catch {
    /* ignore */
  }
  let saved = memory.get(org) ?? null;
  try {
    saved = JSON.parse(localStorage.getItem(key(org)) || "null") ?? saved;
  } catch {
    /* ignore */
  }
  return saved && isFreshScanTime(saved.at) ? clean(saved.code) : null;
}

export function forgetScanCode(org: string) {
  memory.delete(org);
  try {
    localStorage.removeItem(key(org));
  } catch {
    /* ignore */
  }
  try {
    const url = new URL(window.location.href);
    if (!url.searchParams.has("c")) return;
    url.searchParams.delete("c");
    window.history.replaceState(window.history.state, "", url.toString());
  } catch {
    /* ignore */
  }
}

/* ───────────── what the member is told, after the page change ───────────── */

export type ScanNote = { good: boolean; text: string };
const noteKey = (org: string) => `visitor-scan-note:${org}`;

const REFUSED: ScanNote = { good: false, text: "Ce QR n’est plus valable. Demande un nouveau QR à l’accueil." };

export function scanNoteFor(outcome?: ScanOutcome | null, seatLabel?: string | null): ScanNote | null {
  switch (outcome) {
    case "linked":
      return seatLabel ? { good: true, text: `Bienvenue ! Ta place : ${seatLabel}` } : null;
    case "seat-taken":
      return { good: false, text: "Ton entrée est notée. Cette place vient d’être prise : l’accueil t’en donne une autre." };
    case "used":
      return { good: false, text: "Ton entrée est notée. Ce QR a déjà servi : l’accueil choisit ta place." };
    case "expired":
      return { good: false, text: "Ton entrée est notée. Ce QR a expiré : l’accueil choisit ta place." };
    case "unknown":
      return { good: false, text: "Ton entrée est notée. QR non reconnu : l’accueil choisit ta place." };
    default:
      return null;
  }
}

/** The check-in itself was refused although a staff QR was scanned. */
export const scanRefusedNote = (message: string): ScanNote =>
  message === "OFF_WIFI" ? REFUSED : { good: false, text: message };

export function saveScanNote(org: string, note: ScanNote | null) {
  if (!note) return;
  try {
    sessionStorage.setItem(noteKey(org), JSON.stringify(note));
  } catch {
    /* ignore */
  }
}

export function takeScanNote(org: string): ScanNote | null {
  try {
    const raw = sessionStorage.getItem(noteKey(org));
    sessionStorage.removeItem(noteKey(org));
    return raw ? (JSON.parse(raw) as ScanNote) : null;
  } catch {
    return null;
  }
}
