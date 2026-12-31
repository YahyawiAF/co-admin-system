import type { DayFact, DayFactor } from '../../business-manager-core';
import { averageExtras, schoolYearMonths, summerGap } from './school-year';

const day = (key: string, o: Partial<DayFact> = {}): DayFact => ({
  key, weekday: new Date(`${key}T12:00:00`).getDay(), revenueVisits: 0, visits: 0, newVisitors: 0, products: 0, subscriptions: 0, events: 0, ...o,
});
const KEYS = ['2026-09', '2026-10', '2026-11', '2026-12', '2027-01', '2027-02', '2027-03', '2027-04', '2027-05', '2027-06', '2027-07', '2027-08'];
const history = [
  day('2026-09-10', { revenueVisits: 500, products: 100, subscriptions: 200 }),
  day('2026-10-10', { revenueVisits: 700, products: 100, subscriptions: 300, events: 100 }),
  day('2026-11-03', { revenueVisits: 250, subscriptions: 50 }),
];
const run = (o: Partial<Parameters<typeof schoolYearMonths>[0]> = {}) =>
  schoolYearMonths({
    keys: KEYS, currentKey: '2026-11', history, expenses: { '2026-09': 1000, '2026-10': 400, '2026-11': 100, '2026-12': 90 },
    normal: Array(7).fill(10), factors: {}, currentExpected: 900, ...o,
  });
const summer = (type: string, factor: number, known: boolean): Record<string, DayFactor> =>
  Object.fromEntries(['07', '08'].flatMap((m) => Array.from({ length: 31 }, (_, i) => [`2027-${m}-${String(i + 1).padStart(2, '0')}`, { type, label: 'Été', factor, known }])));

describe('L’année scolaire', () => {
  it('shows what came in, went out and is left, lost months included', () => {
    const { months, year } = run();
    expect(months[0]).toMatchObject({ state: 'DONE', revenue: 800, expenses: 1000, net: -200 });
    expect(months[1]).toMatchObject({ revenue: 1200, net: 800 });
    // An expense already paid for December is not spent money of the year so far
    expect(year).toMatchObject({ done: 2300, spent: 1500, net: 800 });
  });

  it('months to come count subscriptions and events, not only passes and café', () => {
    // 31 days × 10 DT + the average of (200) and (300 + 100)
    expect(run().months[3]).toMatchObject({ state: 'FUTURE', revenue: null, expected: 610 });
  });

  it('the current month is the prévu of Vue d’ensemble, never below what is already in', () => {
    expect(run().months[2]).toMatchObject({ state: 'CURRENT', revenue: 300, expected: 900 });
    expect(run({ currentExpected: 200 }).months[2].expected).toBe(300);
  });

  it('adds up: money in + still to come = the total', () => {
    const { months, year } = run();
    expect(year.total).toBe(2000 + 900 + months.slice(3, 10).reduce((a, m) => a + m.expected!, 0));
    expect(year.done + year.toCome).toBeCloseTo(year.total, 5);
  });

  it('does not guess July and August without dates, nor with an effect never measured', () => {
    expect(run().missing).toEqual(['2027-07', '2027-08']);
    expect(run().months[10]).toMatchObject({ expected: null, gap: 'DATES' });
    expect(run({ factors: summer('break', 1, false) }).months[10].gap).toBe('EFFECT');
    expect(summerGap('2027-07', { '2027-07-25': { type: 'holiday', label: 'Fête', factor: 0.5, known: true } })).toBe('DATES');
    expect(summerGap('2027-06', {})).toBeNull();
  });

  it('estimates the summer once its effect is known, closing included', () => {
    expect(run({ factors: summer('break', 0.5, true) }).months[10]).toMatchObject({ expected: 455, gap: null });
    expect(run({ factors: summer('closed', 0, true) }).missing).toEqual([]);
  });

  it('a space that opened in October has no September, and no history gives no average', () => {
    expect(run({ history: history.slice(1), expenses: {} }).months[0].state).toBe('BEFORE_OPENING');
    expect(averageExtras([], '2026-11')).toEqual({ perMonth: 0, months: 0 });
  });
});
