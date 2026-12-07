import { amountAtLeave, visitAmountAt } from './visit-amount';
import { DEFAULT_PRICING_RULES, pricingNoticeKey } from './session-pricing';
import { computeRowPricing } from './session-pricing-context';

const tier = (id: string, h: number, price: number) => ({
  priceId: id,
  name: `${h}h`,
  durationHours: h,
  price,
  category: 'JOURNEE',
});
const ctx = {
  ladder: [
    tier('p1h', 1, 2),
    tier('p2h', 2, 3.5),
    tier('p4h', 4, 5),
    tier('p6h', 6, 7),
    tier('pday', 15, 12),
  ],
  rules: DEFAULT_PRICING_RULES,
};
const at = (hhmm: string) => new Date(`2026-12-07T${hhmm}:00`);
const pass = (hours: number, price: number) => ({
  registredTime: at('08:00'),
  priceId: `p${hours}h`,
  pricingMode: 'FIXED' as const,
  fixedPriceId: `p${hours}h`,
  fixedDurationHours: hours,
  fixedAmount: price,
  prices: { id: `p${hours}h`, name: `${hours}h`, price, durationHours: hours, billingUnit: 'PACK', category: 'JOURNEE' },
});
const pass6h = pass(6, 7);

describe('6h pass: +1 DT per started extra hour, max day price', () => {
  it.each([
    ['14:00', 7], // 6h
    ['14:10', 7], // grace
    ['14:30', 8], // 6h30
    ['15:00', 8], // 7h
    ['15:20', 9],
    ['16:00', 9], // 8h
    ['18:00', 11],
    ['20:00', 12], // 12h
    ['23:30', 12],
  ])('at %s costs %d DT', (time, amount) => {
    expect(visitAmountAt(pass6h, ctx, at(time))).toBe(amount);
  });

  it('keeps the member discount on the pass and the cap', () => {
    // −20 %: pass 5.6, day 9.6
    const member = { ...pass6h, fixedAmount: 5.6, members: { discountForfait: 20 } };
    expect(visitAmountAt(member, ctx, at('16:00'))).toBe(7.6);
    expect(visitAmountAt(member, ctx, at('22:00'))).toBe(9.6);
  });

  it('keeps a promo already inside the pass price', () => {
    const promo = { ...pass6h, fixedAmount: 6, priceBeforePromo: 7, promoDiscount: 1 };
    expect(amountAtLeave(promo, ctx, at('16:00'))).toBe(8);
  });

  it('tells the member about each new hour and says what is next', () => {
    const p = computeRowPricing(pass6h, ctx, at('14:30'))!;
    expect(p.stage).toBe('SURCHARGE');
    expect(p.nextAmount).toBe(9);
    expect(p.nextChangeAt).toBe(at('15:00').getTime());
    const next = computeRowPricing(pass6h, ctx, at('15:30'))!;
    expect(pricingNoticeKey(next)).not.toBe(pricingNoticeKey(p));
    const capped = computeRowPricing(pass6h, ctx, at('21:00'))!;
    expect(capped.currentTier.name).toBe('15h');
    expect(capped.nextChangeAt).toBeNull();
  });

  it('goes back to the day jump when the setting is off', () => {
    const off = { ...ctx, rules: { ...DEFAULT_PRICING_RULES, hourlyOvertimePassHours: 0 } };
    expect(visitAmountAt(pass6h, off, at('14:30'))).toBe(12);
  });
});

describe('other passes keep their overtime', () => {
  it.each([
    ['12:00', 5], // 4h
    ['12:20', 5.75], // surcharge
    ['12:30', 7], // 6h tier
    ['14:20', 7.75],
    ['14:30', 12], // day
    ['16:00', 12],
  ])('4h pass at %s costs %d DT', (time, amount) => {
    expect(visitAmountAt(pass(4, 5), ctx, at(time))).toBe(amount);
  });

  it('2h pass jumps to 4h then 6h as before', () => {
    expect(visitAmountAt(pass(2, 3.5), ctx, at('10:20'))).toBe(4.25);
    expect(visitAmountAt(pass(2, 3.5), ctx, at('10:30'))).toBe(5);
  });
});
