/**
 * Journal « À faire » panel: today's jobs for the desk, built from the day's data.
 * Pure (no DB) so the rules are tested; DeskTasksService loads the inputs.
 */

export const DESK_GROUPS = ['money', 'abo', 'gift', 'stock', 'boss'] as const;
export type DeskGroup = (typeof DESK_GROUPS)[number];
/** What the main button opens in the Journal; null = only « Fait » */
export type DeskAction = 'pay' | 'caisse' | 'gift' | 'buy' | 'fill' | null;

/** An abonnement ending within this many days asks for a renewal */
export const RENEW_DAYS = 3;
/** Same rule as the Journal Stock card: « bientôt » under this many days left */
export const STOCK_SOON_DAYS = 3;

export type DeskVisit = {
  id: string;
  memberId: string | null;
  name: string;
  isPayed: boolean;
  isReservation: boolean;
  leaveTime: Date | string | null;
  payedAmount: number | null;
  /** Visit days up to today (2 = 2nd visit) */
  visitNumber: number;
};
export type DeskAbo = { id: string; memberId: string; name: string; formula: string | null; leaveDay: string };
export type DeskStock = {
  items: Array<{ id: string; name: string; left: number; daysLeft: number | null; usedBy: string[] }>;
  products: Array<{ id: string; name: string; tracked: boolean; stock: number }>;
};
export type DeskSaved = {
  id: string;
  key: string;
  label: string;
  source: string;
  doneAt: Date | null;
  doneBy: string | null;
  auto: boolean;
};

export type DeskTaskItem = {
  key: string;
  group: DeskGroup;
  label: string;
  sub: string;
  amount: number | null;
  action: DeskAction;
  /** journalId (pay), memberId (gift), stock item / product id (buy / fill), day (caisse) */
  ref: string | null;
  done: { at: Date; by: string | null; auto: boolean } | null;
};

export type DeskInput = {
  /** Today, yyyy-MM-dd */
  day: string;
  visits: DeskVisit[];
  /** Members who already got their gift today */
  giftedMemberIds: string[];
  abos: DeskAbo[];
  stock: DeskStock | null;
  /** Earlier days whose caisse is still open, yyyy-MM-dd */
  unclosedDays: string[];
  saved: DeskSaved[];
};

const DAY_MS = 86_400_000;
const dayDiff = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);
const shortDay = (key: string) =>
  new Date(`${key}T12:00:00Z`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', timeZone: 'UTC' });

/** Group of a saved key (a ticked job that is no longer computed keeps its place). */
export function groupOfKey(key: string): DeskGroup {
  const kind = key.split(':')[0];
  if (kind === 'pay' || kind === 'caisse') return 'money';
  if (kind === 'renew') return 'abo';
  if (kind === 'gift') return 'gift';
  if (kind === 'buy' || kind === 'fill') return 'stock';
  return 'boss';
}

export function buildDeskTasks(input: DeskInput): DeskTaskItem[] {
  const built: Omit<DeskTaskItem, 'done'>[] = [];
  const push = (t: Omit<DeskTaskItem, 'done' | 'amount' | 'ref'> & Partial<Pick<DeskTaskItem, 'amount' | 'ref'>>) =>
    built.push({ amount: null, ref: null, ...t });

  // Argent: left without paying today, then caisses never closed
  for (const v of input.visits) {
    if (v.isReservation || v.isPayed || !v.leaveTime || !(v.payedAmount && v.payedAmount > 0)) continue;
    push({ key: `pay:${v.id}`, group: 'money', label: v.name, sub: 'Parti sans payer', amount: v.payedAmount, action: 'pay', ref: v.id });
  }
  // One job for all open caisses: close the oldest first (the next one shows after)
  const unclosed = input.unclosedDays.filter((d) => d < input.day).sort();
  if (unclosed.length) {
    const d = unclosed[0];
    const more = unclosed.length - 1;
    push({ key: `caisse:${d}`, group: 'money', label: `Caisse du ${shortDay(d)}`, sub: more ? `Pas clôturée · +${more} jour${more > 1 ? 's' : ''}` : 'Pas clôturée', action: 'caisse', ref: d });
  }

  // Abonnements ending today … in RENEW_DAYS days (renewed ones are filtered out by the loader)
  const abos = input.abos
    .map((a) => ({ a, left: dayDiff(input.day, a.leaveDay) }))
    .filter(({ left }) => left >= 0 && left <= RENEW_DAYS)
    .sort((x, y) => x.left - y.left);
  for (const { a, left } of abos) {
    const when = left === 0 ? 'Fin aujourd’hui' : left === 1 ? 'Fin demain' : `Fin dans ${left} j`;
    push({ key: `renew:${a.id}`, group: 'abo', label: a.name, sub: a.formula ? `${when} · ${a.formula}` : when, action: null });
  }

  // 2nd visit today, gift not given yet (one per member)
  const gifted = new Set(input.giftedMemberIds);
  const seen = new Set<string>();
  for (const v of input.visits) {
    if (!v.memberId || v.isReservation || v.visitNumber !== 2 || gifted.has(v.memberId) || seen.has(v.memberId)) continue;
    seen.add(v.memberId);
    push({ key: `gift:${v.memberId}`, group: 'gift', label: v.name, sub: '2ᵉ visite', action: 'gift', ref: v.memberId });
  }

  // Stock: empty articles that block a product, then « bientôt », then products sold as-is at 0
  const stock = input.stock;
  if (stock) {
    for (const i of stock.items) {
      if (i.left <= 0 && i.usedBy.length) push({ key: `buy:${i.id}`, group: 'stock', label: i.name, sub: 'Vide', action: 'buy', ref: i.id });
    }
    for (const i of stock.items) {
      if (i.left > 0 && i.daysLeft != null && i.daysLeft <= STOCK_SOON_DAYS) {
        push({ key: `buy:${i.id}`, group: 'stock', label: i.name, sub: `Reste ~${Math.max(1, Math.round(i.daysLeft))} j`, action: 'buy', ref: i.id });
      }
    }
    for (const p of stock.products) {
      if (!p.tracked && p.stock <= 0) push({ key: `fill:${p.id}`, group: 'stock', label: p.name, sub: 'Rupture', action: 'fill', ref: p.id });
    }
  }

  const savedByKey = new Map(input.saved.map((s) => [s.key, s]));
  const doneOf = (s: DeskSaved | undefined) => (s?.doneAt ? { at: s.doneAt, by: s.doneBy, auto: s.auto } : null);
  const out: DeskTaskItem[] = built.map((t) => ({ ...t, done: doneOf(savedByKey.get(t.key)) }));
  const builtKeys = new Set(built.map((t) => t.key));

  for (const s of input.saved) {
    if (builtKeys.has(s.key)) continue;
    if (s.source === 'CLAUDE') {
      out.push({ key: s.key, group: 'boss', label: s.label, sub: '', amount: null, action: null, ref: s.id, done: doneOf(s) });
    } else if (s.doneAt) {
      // Ticked earlier today, job no longer pending (paid, bought…): stays in « Fait »
      out.push({ key: s.key, group: groupOfKey(s.key), label: s.label, sub: '', amount: null, action: null, ref: null, done: doneOf(s) });
    }
  }

  const order = (g: DeskGroup) => DESK_GROUPS.indexOf(g);
  return out.map((t, i) => ({ t, i })).sort((a, b) => order(a.t.group) - order(b.t.group) || a.i - b.i).map(({ t }) => t);
}
