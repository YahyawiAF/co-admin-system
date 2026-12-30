import { cashTotal, dueAmount } from './caisse-due';

const rows = { visits: 0, abonnements: 0, paidOrders: [], drawerExpenses: [], movements: [] };

describe('caisse given to a worker', () => {
  it('owner example: 50 given, 120 in, 15 out → 155', () => {
    const base = cashTotal({ ...rows, visits: 80 });
    const now = cashTotal({
      visits: 180,
      abonnements: 0,
      paidOrders: [{ quantite: 10, unitPrice: null, product: { sellingPrice: 2 } }],
      drawerExpenses: [{ amount: 15 }],
      movements: [],
    });
    expect(dueAmount({ start: 50, base, now, lateVisits: 0, lateOrders: 0, closedToCoffre: 0 })).toBe(155);
  });

  it('counts earlier debts paid during the shift', () => {
    expect(dueAmount({ start: 50, base: 0, now: 0, lateVisits: 7, lateOrders: 3, closedToCoffre: 0 })).toBe(60);
  });

  it('coffre deposits and a day closing leave the drawer', () => {
    const now = cashTotal({ ...rows, movements: [{ type: 'OUT', amount: 20 }, { type: 'IN', amount: 5 }] });
    expect(dueAmount({ start: 100, base: 0, now, lateVisits: 0, lateOrders: 0, closedToCoffre: 35 })).toBe(50);
  });

  it('has no float dust', () => {
    expect(dueAmount({ start: 0.1, base: 0, now: 0.2, lateVisits: 0, lateOrders: 0, closedToCoffre: 0 })).toBe(0.3);
  });
});
