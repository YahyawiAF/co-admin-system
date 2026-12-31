import { format } from "date-fns";
import { fr } from "date-fns/locale";
import type { ForecastDay } from "@/lib/types";
import { money, type Tone } from "./finance-ui";

export const dayWord = (key: string, f = "EEEE d") => format(new Date(`${key}T12:00:00`), f, { locale: fr });

/** Finished day: better, worse or as expected. A sign and words, so the colour is never alone. */
export function dayResult(d: ForecastDay): { sign: "▲" | "▼" | "="; tone: Tone; text: string } | null {
  if (!d.complete || d.actual == null) return null;
  // The gap between the two numbers as they are written, so 202 against 108 reads 94
  const diff = Math.round(d.actual) - Math.round(d.expected);
  // Under 5 DT or 5 %, a day went as expected
  if (Math.abs(diff) < Math.max(5, d.expected * 0.05)) return { sign: "=", tone: "calm", text: "Comme prévu" };
  return diff > 0 ? { sign: "▲", tone: "good", text: `${money(diff)} de plus que prévu` } : { sign: "▼", tone: "warn", text: `${money(-diff)} de moins que prévu` };
}
