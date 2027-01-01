/**
 * Labels the app used to invent for people without a name (« Visite 12/11/2026 »,
 * « Visiteur 42 », « Anonyme 3 »). They are not names: screens show the reference instead.
 */
const INVENTED = /^(visite \d{2}\/\d{2}\/\d{4}|visiteur( anonyme)?( #?\d+)?|anonyme( \d+)?)$/i;

/** The name when it is a real one, else null */
export function realName(name: string | null | undefined): string | null {
  const n = (name || '').trim();
  return n && !INVENTED.test(n) ? n : null;
}
