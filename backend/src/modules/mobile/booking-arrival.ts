/** From this long before its slot, a reservation starts without asking « maintenant ou plus tard ? ». */
export const ON_TIME_MS = 15 * 60_000;

type Slot = { startAt: Date; endAt: Date; journalId: string | null };

/** A meeting room has its own price: a normal check-in must never absorb it. */
export function isRoomRow(row: { prices?: { category?: string | null } | null }) {
  return row.prices?.category === 'SALLE';
}

/**
 * The reservation a check-in answers to: the first slot not finished yet, else
 * the last finished one (came very late). Arrived ones are already filtered out.
 */
export function pickExpected<T extends Slot>(slots: T[], now: Date): T | null {
  const byStart = [...slots].sort((a, b) => a.startAt.getTime() - b.startAt.getTime());
  return byStart.find((s) => s.endAt > now) ?? byStart[byStart.length - 1] ?? null;
}

export function isOnTime(slot: { startAt: Date }, now: Date) {
  return slot.startAt.getTime() - now.getTime() <= ON_TIME_MS;
}
