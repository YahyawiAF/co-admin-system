import { parseMemberRef } from "@/lib/member-label";

/** Value encoded in the per-session QR (read by the admin scanner). */
export function checkInQrPayload(code: string) {
  return `CHECKIN:${code}`;
}

export function checkInQrImageUrl(code: string, size = 280) {
  return `https://api.qrserver.com/v1/create-qr-code/?size=${size}x${size}&margin=8&data=${encodeURIComponent(
    checkInQrPayload(code)
  )}`;
}

/** Profile QR from the visitor app ("Mon QR"): `MEMBER:<id>.<exp>.<sig>`, kept as-is. */
export function isMemberQrPayload(raw: string) {
  return /^MEMBER:[\w-]+\.\d+\.[\w-]+$/.test((raw || "").trim());
}

/**
 * Accepts `CHECKIN:ABC123`, a typed code (spaces / dashes ignored) or text ending with it,
 * or a visitor profile QR (`MEMBER:…`, returned unchanged — the server resolves it).
 */
export function parseCheckInCode(raw: string): string | null {
  if (isMemberQrPayload(raw)) return raw.trim();
  const cleaned = (raw || "").trim().toUpperCase().replace(/[\s-]/g, "");
  const match = cleaned.match(/(?:CHECKIN[:=/])?([A-Z0-9]{6})$/);
  return match ? match[1] : null;
}

/**
 * What « Scanner » accepts: « Mon QR », the session QR, a typed 6-character session code,
 * or a typed 4-character reference. The server tells them apart by their length too.
 */
export function parseScan(raw: string): string | null {
  return parseMemberRef(raw) ?? parseCheckInCode(raw);
}

/** "ABC123" → "ABC 123" for reading aloud / typing. */
export function formatCheckInCode(code: string) {
  return code.length === 6 ? `${code.slice(0, 3)} ${code.slice(3)}` : code;
}
