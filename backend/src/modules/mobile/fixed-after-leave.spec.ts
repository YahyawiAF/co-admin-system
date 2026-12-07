import { latePaymentInfo, tarifFixedAfterLeave } from './visit-amount';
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
const at = (hhmm: string) => new Date(`2026-12-07T${hhmm}:00`);
// Left at 11:00 without paying, 2h pass
const leftUnpaid = {
  registredTime: at('09:00'),
  leaveTime: at('11:00'),
  isPayed: false,
  payedAmount: 3.5,
  priceId: 'p2h',
  pricingMode: 'FIXED' as const,
  fixedPriceId: 'p2h',
  fixedDurationHours: 2,
  fixedAmount: 3.5,
  fixedAt: at('09:00'),
  prices: { id: 'p2h', name: '2h', price: 3.5, durationHours: 2, billingUnit: 'PACK', category: 'OPEN_SPACE' },
};

describe('tarif fixed after the visitor left', () => {
  it('re-bills the time when nobody fixed the tarif', () => {
    expect(tarifFixedAfterLeave(leftUnpaid)).toBe(false);
    expect(latePaymentInfo(leftUnpaid, ctx, at('20:00'))!.amountIfPaidNow).toBeGreaterThan(3.5);
  });

  it('keeps the staff-fixed tarif, paid now or later', () => {
    const fixed = { ...leftUnpaid, fixedAt: at('19:00') };
    expect(tarifFixedAfterLeave(fixed)).toBe(true);
    const info = latePaymentInfo(fixed, ctx, at('20:00'))!;
    expect(info.amountIfPaidNow).toBe(3.5);
    expect(info.amountFixed).toBe(3.5);
    expect(info.extra).toBe(0);
  });

  it('keeps another tarif staff picked from the list', () => {
    const day = { ...leftUnpaid, priceId: 'pday', fixedPriceId: 'pday', fixedDurationHours: 12, fixedAmount: 12, payedAmount: 12, fixedAt: at('19:00') };
    expect(latePaymentInfo(day, ctx, at('23:00'))!.amountIfPaidNow).toBe(12);
  });

  it('does not lock an auto-priced visit', () => {
    expect(tarifFixedAfterLeave({ ...leftUnpaid, pricingMode: 'AUTO', fixedAt: at('19:00') })).toBe(false);
  });
});
