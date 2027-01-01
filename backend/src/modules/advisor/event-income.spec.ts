import { eventIncome } from './event-income';

describe('Disponible · argent des événements', () => {
  const places = [
    { paidAt: new Date(2026, 11, 31, 23, 59), paidAmount: 40 },
    { paidAt: new Date(2027, 0, 1), paidAmount: 60 },
    { paidAt: new Date(2027, 0, 4), paidAmount: null },
    { paidAt: null, paidAmount: 500 },
  ];
  it('counts a paid place in the month it is paid, across the new year', () => {
    expect(eventIncome(places, new Date(2026, 11, 5))).toBe(40);
    expect(eventIncome(places, new Date(2027, 0, 20))).toBe(60);
  });
  it('a place not paid yet is not money in', () => {
    expect(eventIncome(places, new Date(2027, 1, 1))).toBe(0);
  });
});
