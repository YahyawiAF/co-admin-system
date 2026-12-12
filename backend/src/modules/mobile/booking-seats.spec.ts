import { seatClashes, seatWindowOverlaps, takenSeats } from './booking-seats';

const at = (h: string) => new Date(`2026-12-14T${h}:00`);
const sub = (over: Record<string, unknown> = {}) => ({
  memberID: 'm-sub',
  registredDate: new Date('2026-12-01T09:00:00'),
  leaveDate: new Date('2026-12-31T09:00:00'),
  terminatedAt: null,
  reservedSeatLabel: 'A1',
  reservedSeatSpaceId: 'open',
  price: { reserveSeat: true, reserveSeatFromHour: null, reserveSeatToHour: null },
  ...over,
});
const slot = { startAt: at('09:00'), endAt: at('13:00') };

describe('takenSeats (what a booking may not pick)', () => {
  it('blocks the fixed seat of a running abonnement', () => {
    const taken = takenSeats({ bookings: [], abonnements: [sub()], ...slot });
    expect(seatClashes(taken, 'open', ['A1', 'A2'])).toEqual(['A1']);
    expect(seatClashes(taken, 'studio', ['A1'])).toEqual([]);
  });

  it('blocks it even when the tarif has no seat privilege (« Place réservée » set by staff)', () => {
    const a = sub({ price: { reserveSeat: false, reserveSeatFromHour: null, reserveSeatToHour: null } });
    expect(takenSeats({ bookings: [], abonnements: [a], ...slot })).toHaveLength(1);
  });

  it('frees it outside the abonnement period, after Terminer, or without a seat', () => {
    const cases = [
      sub({ registredDate: new Date('2026-12-20T09:00:00') }),
      sub({ leaveDate: new Date('2026-12-13T23:00:00') }),
      sub({ terminatedAt: new Date('2026-12-10T10:00:00') }),
      sub({ reservedSeatLabel: null }),
    ];
    for (const a of cases) {
      expect(takenSeats({ bookings: [], abonnements: [a], ...slot })).toEqual([]);
    }
  });

  it('keeps it taken on the last day (leaveDate that morning)', () => {
    const a = sub({ leaveDate: new Date('2026-12-14T08:00:00') });
    expect(takenSeats({ bookings: [], abonnements: [a], ...slot })).toHaveLength(1);
  });

  it('only blocks during the dedicated hours', () => {
    const evening = sub({ price: { reserveSeat: true, reserveSeatFromHour: 14, reserveSeatToHour: 22 } });
    expect(takenSeats({ bookings: [], abonnements: [evening], ...slot })).toEqual([]);
    expect(takenSeats({ bookings: [], abonnements: [evening], startAt: at('12:00'), endAt: at('15:00') })).toHaveLength(1);
  });

  it('leaves the abonnement holder their own seat', () => {
    expect(takenSeats({ bookings: [], abonnements: [sub()], ...slot, exceptMemberId: 'm-sub' })).toEqual([]);
  });

  it('blocks seats of other bookings, not the one being changed, not rooms', () => {
    const bookings = [
      { id: 'b1', kind: 'SEAT', spaceId: 'open', seatSpaceId: 'open', seatLabel: 'B1', seatLabels: ['B1', 'B2'] },
      { id: 'b2', kind: 'SEAT', spaceId: 'open', seatSpaceId: null, seatLabel: 'C1', seatLabels: [] },
      { id: 'b3', kind: 'ROOM', spaceId: 'studio', seatSpaceId: null, seatLabel: null, seatLabels: [] },
    ];
    const taken = takenSeats({ bookings, abonnements: [], ...slot, exceptBookingId: 'b1' });
    expect(taken).toEqual([{ spaceId: 'open', label: 'C1', by: 'booking' }]);
  });
});

describe('seatWindowOverlaps', () => {
  it('handles all-day and overnight windows', () => {
    expect(seatWindowOverlaps(null, null, at('09:00'), at('10:00'))).toBe(true);
    expect(seatWindowOverlaps(8, 8, at('09:00'), at('10:00'))).toBe(true);
    expect(seatWindowOverlaps(22, 6, at('09:00'), at('13:00'))).toBe(false);
    expect(seatWindowOverlaps(22, 6, at('20:00'), at('23:00'))).toBe(true);
    expect(seatWindowOverlaps(14, 22, at('09:00'), at('14:00'))).toBe(false);
  });
});
