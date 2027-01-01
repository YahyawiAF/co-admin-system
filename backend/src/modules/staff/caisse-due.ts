import { orderUnitPrice } from '../product/order-price';
import { expenseAmount } from '../expense/expense-amount';

export const round2 = (n: number) => Math.round(n * 100) / 100;

type Order = Parameters<typeof orderUnitPrice>[0] & { quantite: number };
type Expense = Parameters<typeof expenseAmount>[0];

export const ordersTotal = (rows: Order[]) => rows.reduce((a, o) => a + orderUnitPrice(o) * o.quantite, 0);

/** Net cash in the drawer from these rows (paid money in, drawer expenses and movements out). */
export function cashTotal(r: {
  visits: number;
  abonnements: number;
  paidOrders: Order[];
  drawerExpenses: Expense[];
  movements: { type: string; amount: number }[];
}) {
  return round2(
    r.visits +
      r.abonnements +
      ordersTotal(r.paidOrders) -
      r.drawerExpenses.reduce((a, e) => a + expenseAmount(e), 0) +
      r.movements.reduce((a, m) => a + (m.type === 'IN' ? m.amount : -m.amount), 0),
  );
}

/** What the worker must give back: starting cash + what moved since + earlier debts paid to them − cash a day closing sent to the coffre. */
export function dueAmount(d: { start: number; base: number; now: number; lateVisits: number; lateOrders: number; closedToCoffre: number }) {
  return round2(d.start + d.now - d.base + d.lateVisits + d.lateOrders - d.closedToCoffre);
}

/** What the drawer should hold now = what the last count found + what moved since. */
export function drawerNow(d: { held: number; dueThen: number; dueNow: number }) {
  return round2(d.held + d.dueNow - d.dueThen);
}

/** A start counted again later: the cash of the start, without what came in and out since. */
export function backdatedStart(d: { counted: number; start: number; dueNow: number }) {
  return round2(d.counted - (d.dueNow - d.start));
}
