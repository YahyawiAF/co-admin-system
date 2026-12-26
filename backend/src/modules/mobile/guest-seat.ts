import { Prisma } from '@prisma/client';

/**
 * Seat of a guest visit (no member). The booking id is kept on an ops event:
 * it survives a seat change, and a later booking of the same seat gets a new id.
 */
const GUEST_SEAT = 'seat.guest';

export function guestSeatEvent(journalId: string, booking: { id: string; seatId: string }) {
  return { type: GUEST_SEAT, journalId, seatId: booking.seatId, meta: { bookingId: booking.id } };
}

/** The visit's own booking, only while it still belongs to a guest. */
async function guestSeatWhere(
  db: Prisma.TransactionClient,
  journalId: string,
): Promise<Prisma.SeatBookingWhereInput | null> {
  const event = await db.opsEvent.findFirst({ where: { type: GUEST_SEAT, journalId } });
  const id = (event?.meta as { bookingId?: string } | null)?.bookingId;
  return id ? { id, memberId: null, isPermanent: false } : null;
}

/** The guest left or the visit was deleted. */
export async function releaseGuestSeat(db: Prisma.TransactionClient, journalId: string) {
  const where = await guestSeatWhere(db, journalId);
  if (where) await db.seatBooking.deleteMany({ where });
}

/** The guest became a member: the seat follows, so the member's checkout frees it. */
export async function giveGuestSeatToMember(
  db: Prisma.TransactionClient,
  journalId: string,
  memberId: string,
) {
  const where = await guestSeatWhere(db, journalId);
  if (where) await db.seatBooking.updateMany({ where, data: { memberId } });
}
