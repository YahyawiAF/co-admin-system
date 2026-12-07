import { amountAtLeave } from './visit-amount';
import { DEFAULT_PRICING_RULES } from './session-pricing';

const tier = (id: string, h: number, price: number) => ({
  priceId: id,
  name: `${h}h`,
  durationHours: h,
  price,
  category: 'OPEN_SPACE',
});
const ctx = {
  ladder: [tier('p2h', 2, 3.5), tier('p6h', 6, 7), tier('pday', 12, 12)],
  rules: DEFAULT_PRICING_RULES,
};
const arrival = new Date('2026-12-07T09:00:00');
const at = (hhmm: string) => new Date(`2026-12-07T${hhmm}:00`);
// 2h pass closed late at night: stored at the day max
const pass2h = {
  registredTime: arrival,
  leaveTime: at('23:50'),
  payedAmount: 12,
  priceId: 'p2h',
  pricingMode: 'FIXED' as const,
  fixedPriceId: 'p2h',
  fixedDurationHours: 2,
  fixedAmount: 3.5,
  prices: { id: 'p2h', name: '2h', price: 3.5, durationHours: 2, billingUnit: 'PACK', category: 'OPEN_SPACE' },
};

describe('amountAtLeave', () => {
  it('bills a 2h pass at 3.5 DT when the departure is moved back to 2h', () => {
    expect(amountAtLeave(pass2h, ctx, at('11:00'))).toBe(3.5);
  });

  it('follows the overtime rules at the corrected time', () => {
    expect(amountAtLeave(pass2h, ctx, at('15:00'))).toBe(7);
  });

  it('takes a promo outside the pass price off', () => {
    expect(
      amountAtLeave({ ...pass2h, pricingMode: 'AUTO', promoDiscount: 1 }, ctx, at('11:00')),
    ).toBe(2.5);
  });

  it('bills an hourly visit by the quarter hour, ignoring the stored amount', () => {
    const hourly = {
      registredTime: arrival,
      leaveTime: at('23:50'),
      payedAmount: 30,
      prices: { price: 2, billingUnit: 'HOURLY', category: 'OPEN_SPACE' },
    };
    expect(amountAtLeave(hourly, ctx, at('10:30'))).toBe(3);
  });

  it('refuses a departure before the arrival', () => {
    expect(amountAtLeave(pass2h, ctx, at('00:10'))).toBeNull();
  });
});
