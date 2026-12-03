/**
 * Stock history: every purchase, sale and count that changed an item, with what was left after.
 * Sales are grouped per item and per day so the list stays short.
 */

export type MoveType = 'ACHAT' | 'VENTE' | 'CORRECTION' | 'PERTE';

export type StockMove = {
  id: string;
  itemId: string;
  date: Date;
  type: MoveType;
  /** + added to stock, − taken out (base unit) */
  delta: number;
  /** What is left of the item after this move */
  after: number;
  note: string;
  /** Purchase or count to open from the history */
  refId?: string;
  /** ACHAT: the purchase line and what was paid for it */
  lotId?: string;
  price?: number;
  /** CORRECTION / PERTE: CASSE | VENTE_OUBLIEE | ERREUR | AUTRE */
  reason?: string | null;
  /** CORRECTION / PERTE: what was really counted (null = only the gap is known) */
  counted?: number | null;
};

type MoveInput = {
  lots: { id: string; itemId: string; purchaseId: string; date: Date; quantity: number; price: number; note: string }[];
  /** One row per order line; `day` groups them */
  sales: { productId: string; productName: string; date: Date; day: string; qty: number }[];
  recipes: Map<string, { itemId: string; quantity: number }[]>;
  /** quantity > 0 = missing (loss), < 0 = more than expected */
  /** `counted` set: the count fixes the level (the gap is recomputed); null: `quantity` is the gap */
  adjustments: { id: string; itemId: string; date: Date; quantity: number; counted?: number | null; reason: string | null; note: string | null }[];
};

const REASON_LABEL: Record<string, string> = {
  CASSE: 'Casse',
  VENTE_OUBLIEE: 'Vente oubliée',
  ERREUR: 'Erreur de saisie',
  AUTRE: 'Autre',
};

const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** Oldest first. */
export function stockMoves({ lots, sales, recipes, adjustments }: MoveInput): StockMove[] {
  const moves: Omit<StockMove, 'after'>[] = [];

  for (const l of lots) {
    moves.push({ id: `lot-${l.id}`, itemId: l.itemId, date: l.date, type: 'ACHAT', delta: l.quantity, note: l.note, refId: l.purchaseId, lotId: l.id, price: l.price });
  }

  // item|day → used quantity, last sale time, units sold per product
  const byDay = new Map<string, { itemId: string; date: Date; used: number; units: Map<string, number> }>();
  for (const s of sales) {
    for (const line of recipes.get(s.productId) ?? []) {
      const key = `${line.itemId}|${s.day}`;
      const g = byDay.get(key) ?? { itemId: line.itemId, date: s.date, used: 0, units: new Map() };
      g.used += line.quantity * s.qty;
      if (s.date > g.date) g.date = s.date;
      g.units.set(s.productName, (g.units.get(s.productName) ?? 0) + s.qty);
      byDay.set(key, g);
    }
  }
  for (const [key, g] of byDay) {
    const note = [...g.units.entries()].map(([name, n]) => `${n} ${name}`).join(', ');
    moves.push({ id: `sale-${key}`, itemId: g.itemId, date: g.date, type: 'VENTE', delta: -g.used, note });
  }

  for (const a of adjustments) {
    const cancelled = a.quantity === 0 && a.counted == null;
    const reason = cancelled ? 'Correction annulée' : a.reason ? REASON_LABEL[a.reason] ?? a.reason : 'Compté';
    moves.push({
      id: `adj-${a.id}`,
      itemId: a.itemId,
      date: a.date,
      type: a.reason === 'CASSE' ? 'PERTE' : 'CORRECTION',
      delta: -a.quantity,
      note: a.note ? `${reason} · ${a.note}` : reason,
      refId: a.id,
      reason: a.reason,
      counted: a.counted ?? null,
    });
  }

  // Same day: purchases first, then sales, then counts (a count closes the day)
  const rank: Record<MoveType, number> = { ACHAT: 0, VENTE: 1, PERTE: 2, CORRECTION: 2 };
  moves.sort((a, b) => a.date.getTime() - b.date.getTime() || rank[a.type] - rank[b.type]);

  const left = new Map<string, number>();
  return moves.map((m) => {
    const before = left.get(m.itemId) ?? 0;
    // A count sets the level; sales with nothing bought yet do not make the stock negative (same as the lot math)
    const delta = m.counted != null ? m.counted - before : m.delta;
    const after = Math.max(0, before + delta);
    left.set(m.itemId, after);
    return { ...m, delta: r3(delta), after: r3(after) };
  });
}
