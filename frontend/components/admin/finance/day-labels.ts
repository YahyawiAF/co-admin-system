import { BookOpen, CalendarRange, CloudRain, DoorClosed, Flag, GraduationCap, Moon, PartyPopper, StickyNote, Tag, TreePalm, type LucideIcon } from "lucide-react";
import type { DayLabel } from "@/lib/types";

/** The labels the owner can put on a day, in the order of the buttons. Codes come from the backend. */
export const DAY_LABELS: Array<{ code: string; label: string; short: string; icon: LucideIcon }> = [
  { code: "HOLIDAY", label: "Jour férié", short: "Férié", icon: Flag },
  { code: "REVISION", label: "Révisions", short: "Révisions", icon: BookOpen },
  { code: "EXAMS", label: "Examens", short: "Examens", icon: GraduationCap },
  { code: "BREAK", label: "Vacances", short: "Vacances", icon: TreePalm },
  { code: "EVENT", label: "Événement", short: "Événement", icon: PartyPopper },
  { code: "CLOSED", label: "Fermé", short: "Fermé", icon: DoorClosed },
  { code: "WEATHER", label: "Météo", short: "Météo", icon: CloudRain },
  { code: "OTHER", label: "Autre", short: "Autre", icon: StickyNote },
];
const OTHERS: Record<string, { short: string; icon: LucideIcon }> = {
  TO_CHECK: { short: "À préciser", icon: Tag },
  RAMADAN: { short: "Ramadan", icon: Moon },
};

export const labelUi = (l: Pick<DayLabel, "code" | "title">) =>
  DAY_LABELS.find((x) => x.code === l.code) ?? OTHERS[l.code] ?? { short: l.title, icon: CalendarRange };

/** What an entry says: its kind, and the name the owner gave it when there is one. */
export const labelText = (l: DayLabel) => (l.title && l.title.toLowerCase() !== l.label.toLowerCase() ? `${l.label} · ${l.title}` : l.label);

export const labelsOf = (labels: DayLabel[], key: string) => labels.filter((l) => l.start <= key && key <= l.end);

/** « 40 % de moins qu'un jour normal » */
export function effectText(l: DayLabel): string {
  if (l.code === "CLOSED") return "pas compté comme un jour normal";
  if (!l.learns) return "une note : elle ne change pas les prochains prévus";
  if (l.effect == null) return "effet pas encore mesuré";
  const p = Math.round((l.effect - 1) * 100);
  return Math.abs(p) < 2 ? "mesuré : comme un jour normal" : `mesuré : ${Math.abs(p)} % de ${p > 0 ? "plus" : "moins"} qu’un jour normal`;
}
