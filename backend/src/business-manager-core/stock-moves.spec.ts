import { stockMoves } from './stock-moves';

const d = (s: string) => new Date(s);

describe('stockMoves', () => {
  it('lists purchase, grouped sales and counts with the balance after each', () => {
    const moves = stockMoves({
      lots: [{ id: 'l1', itemId: 'lait', purchaseId: 'p1', date: d('2026-12-01T09:00:00'), quantity: 12000, price: 21.6, note: 'Monoprix' }],
      sales: [
        { productId: 'cap', productName: 'Cappuccino', date: d('2026-12-02T10:00:00'), day: '2026-12-02', qty: 2 },
        { productId: 'cap', productName: 'Cappuccino', date: d('2026-12-02T15:00:00'), day: '2026-12-02', qty: 3 },
      ],
      recipes: new Map([['cap', [{ itemId: 'lait', quantity: 100 }]]]),
      adjustments: [{ id: 'a1', itemId: 'lait', date: d('2026-12-03T18:00:00'), quantity: 1000, reason: 'CASSE', note: null }],
    });
    expect(moves.map((m) => [m.type, m.delta, m.after])).toEqual([
      ['ACHAT', 12000, 12000],
      ['VENTE', -500, 11500],
      ['PERTE', -1000, 10500],
    ]);
    expect(moves[1].note).toBe('5 Cappuccino');
  });

  it('never goes below zero and a count that finds more adds stock', () => {
    const moves = stockMoves({
      lots: [],
      sales: [{ productId: 'eau', productName: 'Eau', date: d('2026-12-01T10:00:00'), day: '2026-12-01', qty: 3 }],
      recipes: new Map([['eau', [{ itemId: 'eau', quantity: 1 }]]]),
      adjustments: [{ id: 'a1', itemId: 'eau', date: d('2026-12-02T10:00:00'), quantity: -4, reason: 'ERREUR', note: 'carton oublié' }],
    });
    expect(moves.map((m) => m.after)).toEqual([0, 4]);
    expect(moves[1]).toMatchObject({ type: 'CORRECTION', delta: 4, note: 'Erreur de saisie · carton oublié' });
  });
});
