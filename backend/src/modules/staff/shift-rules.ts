/**
 * Staff shifts (owner, 22 Dec 2026): weekly days + one-day exceptions decide access;
 * a shift runs from the first admin visit on the space Wi-Fi until the owner confirms the end,
 * or stops by itself at closing time.
 */
export const PAY_MODES = ['HOUR', 'SHIFT'] as const;
export type PayMode = (typeof PAY_MODES)[number];

/** Tunisia is UTC+1 all year (no summer time); the live server runs in UTC. */
const TUNIS_MS = 3_600_000;
const wall = (d: Date) => new Date(d.getTime() + TUNIS_MS);

/** Weekday in Tunis (0 = Sunday). */
export const tunisWeekday = (d: Date) => wall(d).getUTCDay();

/** Midnight in Tunis of `d`'s day, `addDays` later. */
export function tunisDayStart(d: Date, addDays = 0) {
  const w = wall(d);
  return new Date(Date.UTC(w.getUTCFullYear(), w.getUTCMonth(), w.getUTCDate() + addDays) - TUNIS_MS);
}

/** `@db.Date` value of the Tunis calendar day (UTC midnight, as Prisma stores it). */
export function tunisDbDay(d: Date = new Date()) {
  const w = wall(d);
  return new Date(Date.UTC(w.getUTCFullYear(), w.getUTCMonth(), w.getUTCDate()));
}

/** Monday 00:00 and the 1st 00:00 in Tunis. */
export function tunisWeekMonthStart(d: Date) {
  const w = wall(d);
  return {
    week: tunisDayStart(d, -((w.getUTCDay() + 6) % 7)),
    month: new Date(Date.UTC(w.getUTCFullYear(), w.getUTCMonth(), 1) - TUNIS_MS),
  };
}

/** Is the account open on this date? A one-day exception beats freeStart and the weekly days. */
export function dayOpen(workDays: number[], override: boolean | null | undefined, date: Date, freeStart = false) {
  if (override != null) return override;
  return freeStart || workDays.includes(tunisWeekday(date));
}

/** After the end of a shift, an open tab does not start another one: 4 h, or 8 h in the night (midnight to 6:00). */
export function withinRest(endedAt: Date | null | undefined, now: Date) {
  const hours = wall(now).getUTCHours() < 6 ? 8 : 4;
  return !!endedAt && now.getTime() - endedAt.getTime() < hours * 3_600_000;
}

/** Paid minutes: start → end. */
export function shiftMinutes(startedAt: Date, endedAt: Date) {
  return Math.max(0, Math.floor((endedAt.getTime() - startedAt.getTime()) / 60_000));
}

export function shiftPay(mode: string, rate: number, minutes: number) {
  const dt = mode === 'SHIFT' ? rate : (rate * minutes) / 60;
  return Math.round(dt * 100) / 100;
}

/**
 * When a shift that started at `startedAt` stops by itself: closing time of its day
 * (closeHour > 24 = after midnight). Null when the space is open 24h/24.
 */
export function autoEndAt(
  startedAt: Date,
  hours: { closeHour: number; alwaysOpen: boolean },
): Date | null {
  if (hours.alwaysOpen) return null;
  // A shift opened after midnight but before closing (e.g. 00:30 with close 1h) belongs to the day before.
  const dayBefore = hours.closeHour > 24 && wall(startedAt).getUTCHours() < hours.closeHour - 24;
  return new Date(tunisDayStart(startedAt, dayBefore ? -1 : 0).getTime() + hours.closeHour * 3_600_000);
}
