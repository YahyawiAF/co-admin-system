import { isOnTime, isRoomRow, pickExpected } from './booking-arrival';

const at = (h: number, m = 0) => new Date(2026, 11, 30, h, m);
const slot = (from: number, to: number) => ({ startAt: at(from), endAt: at(to), journalId: `j${from}` });

describe('booking arrival', () => {
  it('takes the slot not finished yet, whatever the order', () => {
    expect(pickExpected([slot(18, 20), slot(9, 11), slot(14, 16)], at(13))?.journalId).toBe('j14');
    expect(pickExpected([slot(9, 11), slot(14, 16)], at(15))?.journalId).toBe('j14');
  });
  it('still answers the reservation when the person comes after it ended', () => {
    expect(pickExpected([slot(9, 11), slot(12, 13)], at(17))?.journalId).toBe('j12');
    expect(pickExpected([], at(17))).toBeNull();
  });
  it('is on time from 15 minutes before', () => {
    expect(isOnTime(slot(14, 16), at(13, 44))).toBe(false);
    expect(isOnTime(slot(14, 16), at(13, 45))).toBe(true);
    expect(isOnTime(slot(14, 16), at(15))).toBe(true);
  });
  it('knows a meeting room by its tarif', () => {
    expect(isRoomRow({ prices: { category: 'SALLE' } })).toBe(true);
    expect(isRoomRow({ prices: { category: 'JOURNEE' } })).toBe(false);
  });
});
