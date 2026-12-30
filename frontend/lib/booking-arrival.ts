import { format } from "date-fns";

/** Same as the server: from 15 min before the slot, a reservation starts without asking. */
const ON_TIME_MS = 15 * 60_000;

export function isEarly(startAt: string | Date, now = Date.now()) {
  return new Date(startAt).getTime() - now > ON_TIME_MS;
}

export const slotTime = (startAt: string | Date) => format(new Date(startAt), "HH:mm");

/** « Dans 50 min », « Dans 2 h 05 », then « C'est l'heure ». */
export function untilSlot(startAt: string | Date, now = Date.now()) {
  const min = Math.ceil((new Date(startAt).getTime() - now) / 60_000);
  if (min <= 0) return "C’est l’heure";
  if (min < 60) return `Dans ${min} min`;
  const rest = min % 60;
  return `Dans ${Math.floor(min / 60)} h${rest ? ` ${String(rest).padStart(2, "0")}` : ""}`;
}
