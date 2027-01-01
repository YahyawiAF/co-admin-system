export const EXPENSE_SOURCES = ['CAISSE', 'COFFRE', 'AUTRE'] as const;
export type ExpenseSource = (typeof EXPENSE_SOURCES)[number];

type ExpenseRow = {
  amount?: number | null;
  label?: string | null;
  expense?: { amount: number; name?: string } | null;
};

/** Spent amount (legacy rows fall back to the template amount). */
export function expenseAmount(de: ExpenseRow): number {
  return de.amount ?? de.expense?.amount ?? 0;
}

export function expenseLabel(de: ExpenseRow): string {
  return de.label || de.expense?.name || 'Dépense';
}

export function normalizeSource(source?: string | null): ExpenseSource {
  return (EXPENSE_SOURCES as readonly string[]).includes(source || '')
    ? (source as ExpenseSource)
    : 'CAISSE';
}

/** An expense category (table expense_categories; the owner can rename, add, reorder). */
export type CategoryDef = {
  key: string;
  name: string;
  emoji: string;
  color: string;
  /** Comma-separated words: a label starting a word with one of them gets this category */
  keywords: string;
  /** Perso: leaves the cash but does not count in the business bénéfice */
  excludeFromProfit: boolean;
  defaultSource: string;
  archived?: boolean;
};

/** Same rows as the 20261216120000_expense_categories migration seed (fallback when the table is not read). */
export const DEFAULT_CATEGORIES: CategoryDef[] = [
  { key: 'LOYER', name: 'Loyer', emoji: '🏠', color: '#6366f1', keywords: 'loyer, louer, location, rent', excludeFromProfit: false, defaultSource: 'AUTRE' },
  { key: 'FACTURES', name: 'Factures', emoji: '💡', color: '#0ea5e9', keywords: 'internet, connexion, connection, wifi, fibre, ooredoo, topnet, orange, steg, sonede, electri, électri, gaz, facture', excludeFromProfit: false, defaultSource: 'AUTRE' },
  { key: 'STOCK_CAFE', name: 'Café & stock', emoji: '☕', color: '#a16207', keywords: 'café, cafe, coffee, lait, milk, sucre, gobelet, goubl, eau, water, cake, brownie, gâteau, gateau, soda, jus', excludeFromProfit: false, defaultSource: 'CAISSE' },
  { key: 'SALAIRES', name: 'Salaires', emoji: '👥', color: '#7c3aed', keywords: 'salaire, cnss, paie', excludeFromProfit: false, defaultSource: 'CAISSE' },
  { key: 'MENAGE', name: 'Entretien & ménage', emoji: '🧽', color: '#0d9488', keywords: 'clean, ménage, menage, nettoy, air fresh, savon, javel, produit, plomb, répar, repar, sac poubelle', excludeFromProfit: false, defaultSource: 'CAISSE' },
  { key: 'EQUIPEMENT', name: 'Matériel', emoji: '🪑', color: '#64748b', keywords: 'chaise, table, rallonge, équipement, equipement, lampe, ampoule, clim, imprim, papier', excludeFromProfit: false, defaultSource: 'CAISSE' },
  { key: 'MARKETING', name: 'Marketing', emoji: '📣', color: '#db2777', keywords: 'flyer, pub, sponsor, instagram, facebook, affiche', excludeFromProfit: false, defaultSource: 'CAISSE' },
  { key: 'PERSO', name: 'Perso', emoji: '🙋', color: '#d97706', keywords: 'maison', excludeFromProfit: true, defaultSource: 'CAISSE' },
  { key: 'AUTRE', name: 'Autre', emoji: '📦', color: '#94a3b8', keywords: '', excludeFromProfit: false, defaultSource: 'CAISSE' },
];

const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Category from the label (a keyword starting a word); null when nothing matches (« À classer »). */
export function guessCategory(label?: string | null, cats: CategoryDef[] = DEFAULT_CATEGORIES): string | null {
  const l = fold(label || '');
  if (!l) return null;
  for (const c of cats) {
    if (c.archived) continue;
    const words = c.keywords.split(',').map((w) => fold(w.trim())).filter((w) => w.length >= 2);
    if (words.some((w) => new RegExp(`(^|[^a-z0-9])${escape(w)}`).test(l))) return c.key;
  }
  return null;
}

/** Stored category when it still exists, else the guess from the label (null = à classer). */
export function normalizeCategory(c?: string | null, label?: string | null, cats: CategoryDef[] = DEFAULT_CATEGORIES): string | null {
  return c && cats.some((x) => x.key === c) ? c : guessCategory(label, cats);
}

/** yyyy-MM of a date (local). */
export const monthKeyOf = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;

export function shiftMonthKey(key: string, by: number) {
  const [y, m] = key.split('-').map(Number);
  const d = new Date(y, m - 1 + by, 1);
  return monthKeyOf(d);
}

type Attributable = { date?: Date | null; createdAt?: Date | null; forMonth?: string | null; spreadMonths?: number | null };

/** Months an expense counts in (« pour quel mois », spread). */
export function expenseMonths(de: Attributable): string[] {
  const first = de.forMonth && /^\d{4}-\d{2}$/.test(de.forMonth) ? de.forMonth : monthKeyOf(de.date ?? de.createdAt ?? new Date());
  const n = Math.max(1, Math.min(36, de.spreadMonths ?? 1));
  return Array.from({ length: n }, (_, i) => shiftMonthKey(first, i));
}

/** Part of an expense that counts in a month (0 when it is for another month). */
export function shareIn(de: Attributable & Parameters<typeof expenseAmount>[0], monthKey: string) {
  const months = expenseMonths(de);
  return months.includes(monthKey) ? Math.round((expenseAmount(de) / months.length) * 100) / 100 : 0;
}

const monthBounds = (key: string) => {
  const [y, m] = key.split('-').map(Number);
  return { first: new Date(y, m - 1, 1), last: new Date(y, m, 0, 23, 59, 59, 999), days: new Date(y, m, 0).getDate() };
};

/**
 * Expenses that count in [start, end]. Plain daily purchases count on their
 * day. An expense « pour un mois » (or spread) counts in its month(s): in full
 * when the period starts on the 1st (month to date), else by the days covered.
 * Rows can be paid outside the period (last month's rent paid today).
 */
export function expensesInPeriod(rows: Array<Attributable & Parameters<typeof expenseAmount>[0]>, start: Date, end: Date) {
  let total = 0;
  for (const r of rows) {
    const paid = r.date ?? r.createdAt ?? null;
    const tagged = !!r.forMonth || (r.spreadMonths ?? 1) > 1;
    if (!tagged) {
      if (paid && paid >= start && paid <= end) total += expenseAmount(r);
      continue;
    }
    const months = expenseMonths(r);
    const part = expenseAmount(r) / months.length;
    for (const m of months) {
      const b = monthBounds(m);
      if (b.last < start || b.first > end) continue;
      if (start.getDate() === 1 && start.getMonth() === b.first.getMonth() && start.getFullYear() === b.first.getFullYear()) {
        total += part;
        continue;
      }
      const from = Math.max(b.first.getTime(), start.getTime());
      const to = Math.min(b.last.getTime(), end.getTime());
      const days = Math.max(0, Math.round((to - from) / 86_400_000));
      total += (part * Math.min(days, b.days)) / b.days;
    }
  }
  return Math.round(total * 100) / 100;
}

export type DueBill = {
  id: string;
  name: string;
  amount: number;
  dueDate: string;
  /** yyyy-MM the charge is for (pay it with this forMonth) */
  forMonth: string;
  /** Days until due: negative = late, 0 = today */
  days: number;
};

type ChargeLine = { id: string; name: string; amount: number; dueDate?: string | null; status: string };

/**
 * Unpaid monthly charges for the Journal: due within 3 days or late. Last month's
 * unpaid ones stay late (the Finance month view forgets them on the 1st), unless
 * the charge was created after that due date.
 */
export function pickDueBills(
  months: { forMonth: string; recurring: ChargeLine[] }[],
  createdAt: Map<string, Date>,
  today: Date,
): DueBill[] {
  const day = (key: string) => {
    const [y, m, d] = key.split('-').map(Number);
    return new Date(y, m - 1, d);
  };
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  return months
    .flatMap(({ forMonth, recurring }) =>
      recurring.flatMap((c) => {
        if (c.status === 'paid' || !c.dueDate) return [];
        const due = day(c.dueDate);
        const created = createdAt.get(c.id);
        if (created && created > new Date(due.getTime() + 86_400_000)) return [];
        const days = Math.round((due.getTime() - start.getTime()) / 86_400_000);
        return days <= 3 ? [{ id: c.id, name: c.name, amount: c.amount, dueDate: c.dueDate, forMonth, days }] : [];
      }),
    )
    .sort((a, b) => a.days - b.days);
}

/**
 * What a STAFF account may see: everyday purchases paid from the drawer.
 * Never a salary, a personal or coffre / bank dépense, or a monthly charge.
 * One without a category is hidden too: it may be a salary nobody filed yet.
 */
export function staffCanSee(
  de: {
    label?: string | null;
    category?: string | null;
    source?: string | null;
    kind?: string | null;
    isPersonal?: boolean | null;
    Summary?: string | null;
    expense?: { amount: number; name?: string; type?: string } | null;
  },
  cats: CategoryDef[] = DEFAULT_CATEGORIES,
): boolean {
  const label = expenseLabel(de);
  const category = normalizeCategory(de.category, label, cats);
  // The owner may have edited the words of the category: the built-in ones always count
  const salary = [label, de.Summary, de.expense?.name].some(
    (t) => guessCategory(t, cats) === 'SALAIRES' || guessCategory(t, SALARY_ONLY) === 'SALAIRES',
  );
  return (
    !!category &&
    category !== 'SALAIRES' &&
    !salary &&
    normalizeSource(de.source) === 'CAISSE' &&
    de.kind !== 'MENSUEL' &&
    de.expense?.type !== 'MENSUEL' &&
    !de.isPersonal &&
    !cats.find((c) => c.key === category)?.excludeFromProfit
  );
}

const SALARY_ONLY = DEFAULT_CATEGORIES.filter((c) => c.key === 'SALAIRES');
