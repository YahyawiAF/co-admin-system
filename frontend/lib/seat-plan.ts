import { format } from "date-fns";
import type { SeatBooking } from "@/lib/api/resources";
import { isActiveVisit, isAbonnementVisit, isOverstay, memberOf, remainingMs, visitorLabel } from "@/lib/journal-utils";
import { memberLabel, personFirstName, shortLabel } from "@/lib/member-label";
import { bookingForSeatInSpace, compareNaturalLabel } from "@/lib/seat-booking";
import { isActiveSub } from "@/lib/subscription-utils";
import type { Abonnement, BookingRequest, Journal, Space, SpaceSeat } from "@/lib/types";

export type SeatRef = { label: string; spaceId: string };

/** free · taken (someone is on it) · abonnement (fixed seat) · reserved (booked later today) */
export type SeatState = "free" | "taken" | "abonnement" | "reserved";

export type PlanSeat = SeatRef & {
  key: string;
  /** What is printed on the button: « A3 » inside « Table A » */
  short: string;
  spaceName: string;
  tableName: string | null;
  isOverflow: boolean;
  state: SeatState;
  /** First name, or the reference */
  who: string | null;
  fullName: string | null;
  memberId: string | null;
  journal: Journal | null;
  booking: SeatBooking | null;
  remaining: number | null;
  overstay: boolean;
  isSubscriber: boolean;
  /** Booked later today: from when */
  reservedAt: string | null;
};

export type PlanSpace = {
  id: string;
  name: string;
  groups: { id: string; name: string | null; seats: PlanSeat[] }[];
  seats: PlanSeat[];
  free: number;
  taken: number;
  total: number;
};

export const sameSeat = (a?: SeatRef | null, b?: SeatRef | null) =>
  !!a && !!b && a.label === b.label && a.spaceId === b.spaceId;

/** « 1 h 20 », « 45 min », « +20 min » when the time is over. */
export function timeLeft(ms: number | null) {
  if (ms == null) return null;
  const min = Math.floor(Math.abs(ms) / 60_000);
  const h = Math.floor(min / 60);
  const text = h ? `${h} h ${String(min % 60).padStart(2, "0")}` : `${min} min`;
  return ms < 0 ? `+${text}` : text;
}

/** Same seats, same rules as the plan on the computer, as a list for the thumb. */
export function buildSeatPlan(input: {
  spaces: Space[];
  bookings: SeatBooking[];
  journals: Journal[];
  abonnements: Abonnement[];
  /** Accepted reservations of the day */
  reservations?: BookingRequest[];
  now?: number;
}): PlanSpace[] {
  const now = input.now ?? Date.now();
  const present = new Map<string, Journal>();
  for (const j of input.journals) if (j.memberID && isActiveVisit(j)) present.set(j.memberID, j);
  const guests = input.journals.filter((j) => isActiveVisit(j) && (j.isAnonymous || !j.memberID));
  const subs = input.abonnements.filter(isActiveSub);
  const subMembers = new Set(subs.map((a) => a.memberID).filter(Boolean) as string[]);
  const nameOf = new Map(subs.map((a) => [a.memberID, a.members]));
  const soon = (input.reservations ?? []).filter(
    (r) => r.status === "APPROVED" && !r.arrived && new Date(r.endAt).getTime() > now,
  );

  return input.spaces.map((space) => {
    const inTable = new Set((space.tables || []).flatMap((t) => (t.seats || []).map((s) => s.id)));
    const toSeat = (seat: SpaceSeat, tableName: string | null, short: string): PlanSeat => {
      const booking = bookingForSeatInSpace(input.bookings, space.id, seat.label) ?? null;
      const journal =
        (booking?.memberId && present.get(booking.memberId)) ||
        (booking && guests.find((j) => (j.guestName || "").includes(seat.label))) ||
        null;
      const sub =
        subs.find((a) => a.reservedSeatLabel === seat.label && a.reservedSeatSpaceId === space.id) ??
        subs.find((a) => a.reservedSeatLabel === seat.label && !a.reservedSeatSpaceId) ??
        null;
      const held = soon.find(
        (r) =>
          (r.seatLabels?.length ? r.seatLabels : [r.seatLabel]).includes(seat.label) &&
          (!(r.seatSpaceId || r.spaceId) || (r.seatSpaceId || r.spaceId) === space.id),
      );
      const state: SeatState = journal
        ? "taken"
        : sub || booking?.isPermanent
          ? "abonnement"
          : held
            ? "reserved"
            : booking
              ? "taken"
              : "free";
      const person = journal
        ? memberOf(journal)
        : state === "abonnement"
          ? (sub?.members ?? (booking?.memberId ? nameOf.get(booking.memberId) : null))
          : null;
      const heldName = held ? { memberName: held.memberName, ref: held.ref } : null;
      return {
        key: `${space.id}:${seat.label}`,
        label: seat.label,
        short,
        spaceId: space.id,
        spaceName: space.name,
        tableName,
        isOverflow: seat.isOverflow,
        state,
        who: person
          ? shortLabel(person)
          : journal
            ? visitorLabel(journal)
            : state === "reserved"
              ? (personFirstName(heldName) ?? held?.ref ?? null)
              : null,
        fullName: journal
          ? visitorLabel(journal)
          : person
            ? memberLabel(person)
            : state === "reserved"
              ? memberLabel(heldName)
              : null,
        memberId: booking?.memberId ?? sub?.memberID ?? null,
        journal,
        booking,
        remaining: journal ? remainingMs(journal, now) : null,
        overstay: journal ? isOverstay(journal, now) : false,
        isSubscriber: journal ? isAbonnementVisit(journal, subMembers) : state === "abonnement",
        reservedAt: state === "reserved" && held ? held.startAt : null,
      };
    };
    const groups = [
      ...[...(space.tables || [])]
        .sort((a, b) => compareNaturalLabel(a.name, b.name))
        .map((t) => ({
          id: t.id,
          name: t.name as string | null,
          seats: group(t.seats || [], (s, short) => toSeat(s, t.name, short)),
        })),
      {
        id: "loose",
        name: null as string | null,
        seats: group(
          (space.seats || []).filter((s) => !inTable.has(s.id) && !s.tableId),
          (s, short) => toSeat(s, null, short),
        ),
      },
    ].filter((g) => g.seats.length);
    const seats = groups.flatMap((g) => g.seats);
    const normal = seats.filter((s) => !s.isOverflow);
    return {
      id: space.id,
      name: space.name,
      groups,
      seats,
      total: normal.length,
      free: normal.filter((s) => s.state === "free").length,
      taken: seats.filter((s) => s.state === "taken").length,
    };
  });
}

/** A seat already given on another day or hour */
export type SlotTaken = { spaceId: string | null; label: string; by: string; name: string | null };

/** The same list for a reservation slot: only what is taken at that hour counts, not who sits here now. */
export function buildSlotPlan(spaces: Space[], taken: SlotTaken[]): PlanSpace[] {
  return buildSeatPlan({ spaces, bookings: [], journals: [], abonnements: [] }).map((space) => {
    const mark = (s: PlanSeat): PlanSeat => {
      const t = taken.find((x) => x.label === s.label && (!x.spaceId || x.spaceId === s.spaceId));
      if (!t) return s;
      const who = personFirstName({ memberName: t.name }) ?? null;
      return { ...s, state: t.by === "abonnement" ? "abonnement" : "reserved", who, fullName: t.name };
    };
    const groups = space.groups.map((g) => ({ ...g, seats: g.seats.map(mark) }));
    const seats = groups.flatMap((g) => g.seats);
    return { ...space, groups, seats, free: seats.filter((s) => s.state === "free" && !s.isOverflow).length };
  });
}

/** Natural order; « T1-A, T1-B » under « T1 » print « A, B ». */
function group(seats: SpaceSeat[], make: (s: SpaceSeat, short: string) => PlanSeat) {
  const list = seats.filter((s) => s.isActive).sort((a, b) => compareNaturalLabel(a.label, b.label));
  const heads = new Set(list.map((s) => s.label.split("-").slice(0, -1).join("-")));
  const shared = list.length > 1 && heads.size === 1 && !heads.has("");
  return list.map((s) => make(s, shared ? s.label.split("-").pop()! : s.label));
}

/** One free place to propose: the space on screen first, then the others. Never an extra seat. */
export function suggestSeat(plan: PlanSpace[], spaceId?: string | null): PlanSeat | null {
  const order = [...plan].sort((a, b) => Number(b.id === spaceId) - Number(a.id === spaceId));
  for (const space of order) {
    const seat = space.seats.find((s) => s.state === "free" && !s.isOverflow);
    if (seat) return seat;
  }
  return null;
}

export const dayIso = (d: Date) => format(d, "yyyy-MM-dd");
