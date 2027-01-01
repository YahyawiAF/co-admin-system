import { endOfMonth, startOfMonth } from 'date-fns';

/** Event places paid during the month of `d`: money in, like everywhere in Finance. */
export function eventIncome(places: Array<{ paidAt: Date | null; paidAmount: number | null }>, d: Date) {
  const from = startOfMonth(d);
  const to = endOfMonth(d);
  const sum = places.reduce((a, p) => a + (p.paidAt && p.paidAt >= from && p.paidAt <= to ? p.paidAmount ?? 0 : 0), 0);
  return Math.round(sum * 10) / 10;
}
