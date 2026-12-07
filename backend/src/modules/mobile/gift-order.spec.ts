import { visitNumberAt } from '../member/first-visit';
import { counterOrderLine } from './gift-order';

describe('counter order line', () => {
  it('a gift is free, settled and flagged, even with a promo', () => {
    expect(counterOrderLine(true, false, { unitPrice: 2, promotionId: 'p' })).toEqual({
      isGift: true,
      isPayed: true,
      unitPrice: 0,
      promotionId: null,
    });
  });

  it('a normal order keeps the promo price and payment state', () => {
    expect(counterOrderLine(false, false, { unitPrice: 2, promotionId: 'p' })).toEqual({
      isGift: false,
      isPayed: false,
      unitPrice: 2,
      promotionId: 'p',
    });
    expect(counterOrderLine(false, true, null).unitPrice).toBeNull();
  });
});

describe('2nd visit detection', () => {
  const days = ['2026-12-01', '2026-12-05', '2026-12-07'];
  it('counts visit days up to that day', () => {
    expect(visitNumberAt(days, '2026-12-01T10:00:00')).toBe(1);
    expect(visitNumberAt(days, '2026-12-05T18:00:00')).toBe(2);
    expect(visitNumberAt(days, '2026-12-07T09:00:00')).toBe(3);
  });
  it('no visits → 0', () => {
    expect(visitNumberAt(undefined, '2026-12-05T10:00:00')).toBe(0);
  });
});
