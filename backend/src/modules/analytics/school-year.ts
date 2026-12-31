import type { DayFact, DayFactor } from '../../business-manager-core';

const r1 = (n: number) => Math.round(n * 10) / 10;
const daysIn = (key: string) => new Date(Number(key.slice(0, 4)), Number(key.slice(5, 7)), 0).getDate();
const income = (d: DayFact) => d.revenueVisits + d.products + d.subscriptions + (d.events ?? 0);

/** Why a summer month has no estimate: no dates in the calendar, or dates whose effect was never measured. */
export type SummerGap = 'DATES' | 'EFFECT';

export interface SchoolYearMonth {
  key: string;
  state: 'BEFORE_OPENING' | 'DONE' | 'CURRENT' | 'FUTURE';
  /** Money in: passes, café, subscriptions and events (null for a month to come) */
  revenue: number | null;
  expenses: number | null;
  net: number | null;
  /** Money in expected for the whole month (null when finished, or when it can't be estimated) */
  expected: number | null;
  gap: SummerGap | null;
}

/** Subscriptions and events of an average month: the last three finished months with activity. */
export function averageExtras(history: DayFact[], currentKey: string) {
  const months = new Map<string, { extras: number; all: number }>();
  for (const d of history) {
    const k = d.key.slice(0, 7);
    if (k >= currentKey) continue;
    const m = months.get(k) ?? { extras: 0, all: 0 };
    m.extras += d.subscriptions + (d.events ?? 0);
    m.all += income(d);
    months.set(k, m);
  }
  const last = [...months.entries()].filter(([, m]) => m.all > 0).sort(([a], [b]) => (a < b ? 1 : -1)).slice(0, 3);
  return { perMonth: last.length ? r1(last.reduce((a, [, m]) => a + m.extras, 0) / last.length) : 0, months: last.length };
}

/** July and August are never guessed as normal months: half of the days need a known effect. */
export function summerGap(monthKey: string, factors: Record<string, DayFactor>): SummerGap | null {
  if (!['07', '08'].includes(monthKey.slice(5))) return null;
  const inside = Object.entries(factors).filter(([k, f]) => k.startsWith(monthKey) && !f.type.startsWith('holiday'));
  const half = daysIn(monthKey) / 2;
  if (inside.length < half) return 'DATES';
  return inside.filter(([, f]) => f.known).length < half ? 'EFFECT' : null;
}

/** The school year month by month: what came in, what went out, and what is still expected. */
export function schoolYearMonths(input: {
  keys: string[];
  currentKey: string;
  history: DayFact[];
  /** Expenses that count in each month (« pour quel mois ») */
  expenses: Record<string, number>;
  /** Passes + café of a normal day, by weekday (0 = Sunday) */
  normal: number[];
  factors: Record<string, DayFactor>;
  /** The month's prévu, the same as in Vue d'ensemble */
  currentExpected: number;
}) {
  const { currentKey, history } = input;
  const opening = history.find((d) => income(d) > 0)?.key.slice(0, 7) ?? currentKey;
  const extras = averageExtras(history, currentKey);
  const months = input.keys.map((key): SchoolYearMonth => {
    if (key > currentKey) {
      const gap = summerGap(key, input.factors);
      let expected = extras.perMonth;
      for (let i = 1; i <= daysIn(key); i++) {
        const k = `${key}-${String(i).padStart(2, '0')}`;
        expected += (input.normal[new Date(`${k}T12:00:00`).getDay()] ?? 0) * (input.factors[k]?.factor ?? 1);
      }
      return { key, state: 'FUTURE', revenue: null, expenses: null, net: null, expected: gap ? null : r1(expected), gap };
    }
    const revenue = r1(history.filter((d) => d.key.startsWith(key)).reduce((a, d) => a + income(d), 0));
    const expenses = r1(input.expenses[key] ?? 0);
    const current = key === currentKey;
    const state = current ? 'CURRENT' : key < opening && !expenses ? 'BEFORE_OPENING' : 'DONE';
    return { key, state, revenue, expenses, net: r1(revenue - expenses), expected: current ? r1(Math.max(revenue, input.currentExpected)) : null, gap: null };
  });
  const sum = (f: (m: SchoolYearMonth) => number | null) => r1(months.reduce((a, m) => a + (f(m) ?? 0), 0));
  const done = sum((m) => m.revenue);
  const total = sum((m) => m.expected ?? m.revenue);
  return {
    months,
    extras,
    year: { done, spent: sum((m) => m.expenses), net: sum((m) => m.net), toCome: r1(total - done), total },
    /** Months left out of the total because nothing says how the summer goes */
    missing: months.filter((m) => m.gap).map((m) => m.key),
  };
}
