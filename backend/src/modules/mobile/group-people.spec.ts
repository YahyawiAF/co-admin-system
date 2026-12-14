import { amountAtLeave, scaleForPeople, visitAmountAt } from './visit-amount';
import { computeRowPricing, pricingPayload } from './session-pricing-context';
import { DEFAULT_PRICING_RULES } from './session-pricing';


const tier = (id: string, h: number, price: number) => ({
  priceId: id,
  name: `${h}h`,
  durationHours: h,
  price,
  category: 'OPEN_SPACE',
});
const ctx = {
  ladder: [tier('p2h', 2, 3.5), tier('p4h', 4, 7), tier('pday', 12, 12)],
  rules: DEFAULT_PRICING_RULES,
};
const at = (hhmm: string) => new Date(`2026-12-14T${hhmm}:00`);
const pass4h = (people: number) => ({
  registredTime: at('09:00'),
  payedAmount: 7 * people,
  priceId: 'p4h',
  pricingMode: 'FIXED' as const,
  fixedPriceId: 'p4h',
  fixedDurationHours: 4,
  fixedAmount: 7,
  people,
  prices: { id: 'p4h', name: '4h', price: 7, durationHours: 4, billingUnit: 'PACK', category: 'OPEN_SPACE' },
});

describe('group check-in (people × tarif)', () => {
  it('bills 3 friends on a 4h pass 3 × 7 = 21 DT', () => {
    expect(computeRowPricing(pass4h(3), ctx, at('11:00'))?.amountDue).toBe(21);
  });

  it('multiplies overtime by the group size too', () => {
    const one = computeRowPricing(pass4h(1), ctx, at('14:00'))!.amountDue;
    const three = computeRowPricing(pass4h(3), ctx, at('14:00'))!.amountDue;
    expect(one).toBeGreaterThan(7);
    expect(three).toBeCloseTo(one * 3, 3);
  });

  it('keeps fixedAmount per person in the API payload', () => {
    const p = pricingPayload(pass4h(3), ctx, at('11:00'))!;
    expect(p.fixedAmount).toBe(7);
    expect(p.amountDue).toBe(21);
    expect(p.people).toBe(3);
  });

  it('re-bills a corrected departure for the whole group', () => {
    expect(amountAtLeave({ ...pass4h(2), leaveTime: at('12:00') }, ctx, at('12:00'))).toBe(14);
  });

  it('bills an hourly meter × people', () => {
    const hourly = {
      registredTime: at('09:00'),
      payedAmount: 0,
      people: 2,
      prices: { price: 2, billingUnit: 'HOURLY', category: 'OPEN_SPACE' },
    };
    expect(visitAmountAt(hourly, ctx, at('11:00'))).toBe(8);
  });

  it('one person stays unchanged', () => {
    expect(computeRowPricing({ ...pass4h(1), people: null }, ctx, at('11:00'))?.amountDue).toBe(7);
  });
});

describe('scaleForPeople', () => {
  it('2 → 3 people: 14 DT owed becomes 21', () => {
    expect(scaleForPeople({ people: 2, payedAmount: 14 }, 3)).toEqual({ payedAmount: 21 });
  });

  it('keeps a staff gift as is', () => {
    // 1 person, 7 DT pass, 2 DT offered → 5 owed; 2 people → 14 − 2 = 12
    expect(scaleForPeople({ people: 1, payedAmount: 5, offeredAmount: 2 }, 2)).toEqual({ payedAmount: 12 });
  });

  it('scales the checkout amount of a visit that left unpaid', () => {
    expect(scaleForPeople({ people: 3, payedAmount: 21, amountAtCheckout: 21 }, 2)).toEqual({
      payedAmount: 14,
      amountAtCheckout: 14,
    });
  });
});
