import { assertSeatAllowed, isMonthTarif, nextSeatFee } from './reserved-seat-rules';

describe('« Place réservée » rules', () => {
  it('only 1-month tarifs may hold a seat', () => {
    expect(isMonthTarif({ periodDays: 30 })).toBe(true);
    expect(isMonthTarif({ periodDays: 31 })).toBe(true);
    expect(isMonthTarif({ periodDays: 7 })).toBe(false);
    expect(isMonthTarif({ periodDays: 90 })).toBe(false);
    expect(isMonthTarif({ periodDays: null })).toBe(false);
    expect(() => assertSeatAllowed({ price: { periodDays: 7 }, limit: null, heldNow: 0 })).toThrow('1 mois');
  });

  it('refuses a new seat once the limit is reached, no limit when empty', () => {
    expect(() => assertSeatAllowed({ price: { periodDays: 30 }, limit: 3, heldNow: 2 })).not.toThrow();
    expect(() => assertSeatAllowed({ price: { periodDays: 30 }, limit: 3, heldNow: 3 })).toThrow('3/3');
    expect(() => assertSeatAllowed({ price: { periodDays: 30 }, limit: 0, heldNow: 0 })).toThrow();
    expect(() => assertSeatAllowed({ price: { periodDays: 30 }, limit: null, heldNow: 99 })).not.toThrow();
  });

  it('charges today’s supplement for a new seat, keeps the old one, drops it with the seat', () => {
    expect(nextSeatFee({ hadSeat: false, hasSeat: true, facilityFee: 50 })).toBe(50);
    expect(nextSeatFee({ hadSeat: true, hasSeat: true, currentFee: 40, facilityFee: 50 })).toBe(40);
    // seats given before the rule had no supplement: still none
    expect(nextSeatFee({ hadSeat: true, hasSeat: true, currentFee: null, facilityFee: 50 })).toBe(0);
    expect(nextSeatFee({ hadSeat: true, hasSeat: false, currentFee: 40, facilityFee: 50 })).toBe(0);
    expect(nextSeatFee({ hadSeat: false, hasSeat: false, facilityFee: 50 })).toBe(0);
  });
});
