import { format } from "date-fns";
import type { SeatStay } from "@/lib/types";

/** Who sat here before, today. */
export function SeatTodayHistory({
  stays,
  occupied,
  excludeJournalId,
  excludeMemberId,
}: {
  stays: SeatStay[];
  occupied: boolean;
  excludeJournalId?: string | null;
  excludeMemberId?: string | null;
}) {
  const previous = stays
    .filter((s) => !!s.to)
    .filter((s) => !excludeJournalId || s.journalId !== excludeJournalId)
    .filter(
      (s) =>
        !excludeMemberId || !s.memberId || s.memberId !== excludeMemberId
    )
    .sort(
      (a, b) =>
        new Date(b.to as string).getTime() - new Date(a.to as string).getTime()
    )
    .slice(0, 3);
  if (!previous.length) return null;
  return (
    <div className="mt-3 border-t border-dashed pt-2">
      <p className="text-xs font-semibold uppercase max-sm:text-[13px] tracking-wide text-muted-foreground">
        {occupied ? "Avant sur cette place" : "Plus tôt aujourd'hui"}
      </p>
      <ul className="mt-1 space-y-0.5">
        {previous.map((s, i) => (
          <li
            key={`${s.memberId || s.memberName}-${s.from}-${i}`}
            className="text-xs text-muted-foreground max-md:text-sm"
          >
            <span className="font-medium text-foreground/70">
              {s.memberName}
            </span>
            <span className="tabular-nums">
              {" "}
              {format(new Date(s.from), "HH:mm")}–
              {format(new Date(s.to as string), "HH:mm")}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
