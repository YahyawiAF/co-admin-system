/** Why a seat can't be booked on a slot. */
export type SeatTakenBy = 'booking' | 'abonnement';

export type TakenSeat = { spaceId: string | null; label: string; by: SeatTakenBy; memberId?: string };

type BookingRow = {
  id?: string;
  kind: string;
  spaceId: string | null;
  seatSpaceId: string | null;
  seatLabel: string | null;
  seatLabels?: string[] | null;
};

type AbonnementRow = {
  memberID: string;
  registredDate: Date;
  leaveDate: Date | null;
  terminatedAt?: Date | null;
  reservedSeatLabel: string | null;
  reservedSeatSpaceId: string | null;
  spaceId?: string | null;
  price: {
    reserveSeat?: boolean | null;
    reserveSeatFromHour?: number | null;
    reserveSeatToHour?: number | null;
  } | null;
};

export function bookingLabels(r: Pick<BookingRow, 'seatLabel' | 'seatLabels'>) {
  return r.seatLabels?.length ? r.seatLabels : r.seatLabel ? [r.seatLabel] : [];
}

const hourOf = (d: Date) => d.getHours() + d.getMinutes() / 60;

/** Does the dedicated-seat hour window (null / equal = all day, may wrap midnight) meet [startAt, endAt)? */
export function seatWindowOverlaps(
  from: number | null | undefined,
  to: number | null | undefined,
  startAt: Date,
  endAt: Date,
) {
  if (from == null || to == null || from === to) return true;
  const s = hourOf(startAt);
  // A slot ending at midnight reads as 24h
  const e = hourOf(endAt) || 24;
  if (from < to) return s < to && e > from;
  return e > from || s < to;
}

/**
 * Seats that can't be booked on [startAt, endAt): seats of other pending /
 * accepted bookings on that slot (rows are already filtered by time), and fixed
 * seats (« Place réservée ») of abonnements running that day, within the
 * tarif's dedicated hours when it has some.
 */
export function takenSeats(opts: {
  bookings: BookingRow[];
  abonnements: AbonnementRow[];
  startAt: Date;
  endAt: Date;
  /** Booking being edited: its own seats don't count */
  exceptBookingId?: string;
  /** The booker: their own abonnement seat stays free for them */
  exceptMemberId?: string;
}): TakenSeat[] {
  const out: TakenSeat[] = [];
  for (const b of opts.bookings) {
    if (b.kind !== 'SEAT' || (opts.exceptBookingId && b.id === opts.exceptBookingId)) continue;
    for (const label of bookingLabels(b)) {
      out.push({ spaceId: b.seatSpaceId || b.spaceId, label, by: 'booking' });
    }
  }
  const dayStart = new Date(opts.startAt);
  dayStart.setHours(0, 0, 0, 0);
  for (const a of opts.abonnements) {
    // Any running abonnement with a « Place réservée » owns it (as on the admin occupancy board)
    if (!a.reservedSeatLabel) continue;
    if (opts.exceptMemberId && a.memberID === opts.exceptMemberId) continue;
    if (a.registredDate.getTime() >= opts.endAt.getTime()) continue;
    // leaveDate on day D is valid until the end of D (same as getActiveSubscription)
    if (a.leaveDate && a.leaveDate.getTime() < dayStart.getTime()) continue;
    if (a.terminatedAt && a.terminatedAt.getTime() <= opts.startAt.getTime()) continue;
    if (!seatWindowOverlaps(a.price?.reserveSeatFromHour, a.price?.reserveSeatToHour, opts.startAt, opts.endAt)) {
      continue;
    }
    out.push({
      spaceId: a.reservedSeatSpaceId || a.spaceId || null,
      label: a.reservedSeatLabel,
      by: 'abonnement',
      memberId: a.memberID,
    });
  }
  return out;
}

/** Wanted labels in `spaceId` that are taken (a taken seat with no space blocks that label everywhere). */
export function seatClashes(taken: TakenSeat[], spaceId: string, labels: string[]) {
  return labels.filter((l) => taken.some((t) => t.label === l && (!t.spaceId || t.spaceId === spaceId)));
}
