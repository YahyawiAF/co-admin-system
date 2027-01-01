/**
 * One way to write a person everywhere on the team's side: « Sami Trabelsi · 12AF ».
 * Labels the app used to invent (« Visite 12/11/2026 », « Visiteur 42 ») are not names.
 */
const INVENTED = /^(visite \d{2}\/\d{2}\/\d{4}|visiteur( anonyme)?( #?\d+)?|anonyme( \d+)?)$/i;

export type PersonLike = {
  firstName?: string | null;
  lastName?: string | null;
  /** Some lists send one joined name */
  memberName?: string | null;
  name?: string | null;
  ref?: string | null;
};

export function realName(name?: string | null) {
  const n = (name || "").trim();
  return n && !INVENTED.test(n) ? n : null;
}

/** Full name, or null when nobody gave one. « Sami Sami » reads « Sami ». */
export function personName(p?: PersonLike | null) {
  if (!p) return null;
  const first = realName(p.firstName);
  const last = realName(p.lastName);
  const same = !!first && !!last && first.toLowerCase() === last.toLowerCase();
  const joined = [first, same ? null : last].filter(Boolean).join(" ");
  if (joined) return joined;
  const whole = realName(p.memberName ?? p.name);
  if (!whole) return null;
  const parts = whole.split(/\s+/);
  return parts.length === 2 && parts[0].toLowerCase() === parts[1].toLowerCase() ? parts[0] : whole;
}

export function personFirstName(p?: PersonLike | null) {
  return realName(p?.firstName) ?? personName(p)?.split(/\s+/)[0] ?? null;
}

/** « Sami Trabelsi · 12AF », or the reference alone without a name. */
export function memberLabel(p?: PersonLike | null) {
  const name = personName(p);
  if (name) return p?.ref ? `${name} · ${p.ref}` : name;
  return p?.ref || "Visiteur";
}

/** Short way to call someone on a button: « Sami », else « 12AF ». */
export function shortLabel(p?: PersonLike | null) {
  return personFirstName(p) ?? p?.ref ?? "Visiteur";
}

/** Same rule as the server: 4 hexadecimal characters with at least one letter. */
export function parseMemberRef(raw?: string | null) {
  const v = (raw || "").trim().replace(/^#/, "").toUpperCase();
  return /^[0-9A-F]{4}$/.test(v) && /[A-F]/.test(v) ? v : null;
}
