"use client";

import Link from "next/link";
import { format, isToday } from "date-fns";
import { ChevronRight } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { WEEKDAY_LABELS, WEEKDAYS_MON_FIRST } from "@/lib/traffic-utils";
import type { PerformanceOverview } from "@/lib/types";
import { InfoButton } from "./InfoModal";
import { money, n0 } from "./finance-ui";

/** The last such weekday of the month shown (never after today). */
function lastOne(data: PerformanceOverview, weekday: number) {
  const now = new Date();
  const d = data.period.isCurrent ? now : new Date(data.period.year, data.period.month, 0, 12);
  const back = (d.getDay() - weekday + 7) % 7;
  return format(new Date(d.getFullYear(), d.getMonth(), d.getDate() - back, 12), "yyyy-MM-dd");
}

/** Which days are strong, which are calm: the conclusion first, then seven bars. */
export function WeekdayPerformance({ data }: { data: PerformanceOverview }) {
  const rows = (data.current?.weekdays ?? []).filter((r) => r.occurrences > 0);
  if (!rows.some((r) => r.avgRevenue > 0 || r.avgVisits > 0)) return null;
  const max = Math.max(1, ...rows.map((r) => r.avgRevenue));
  const best = rows.find((r) => r.weekday === data.bestWeekday);
  const worst = rows.find((r) => r.weekday === data.worstWeekday && r.weekday !== best?.weekday);
  const closed = rows.reduce((a, r) => a + (r.closedDays ?? 0), 0);

  return (
    <Card className="shadow-none">
      <CardContent className="space-y-3 p-4 sm:p-5">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-base font-semibold">Vos jours de la semaine</h2>
            <InfoButton title="Comment ces jours sont comptés">
              <p>Chaque barre est la moyenne des mêmes jours de ce mois : passes + café. Les abonnements ne comptent pas pour un jour.</p>
              <p>Une personne qui passe deux fois dans la journée compte deux fois.</p>
              {data.period.isCurrent ? <p>Aujourd’hui est déjà dans la moyenne, même si la journée n’est pas finie : ce jour-là peut paraître un peu bas.</p> : null}
              {closed ? <p>{closed} jour{closed > 1 ? "s" : ""} « Fermé » sans visite : pas compté{closed > 1 ? "s" : ""} ici.</p> : null}
              {rows.some((r) => r.occupancyPct != null) ? (
                <div>
                  <p className="mb-1 font-medium">Places occupées en moyenne</p>
                  {WEEKDAYS_MON_FIRST.map((wd) => {
                    const r = rows.find((x) => x.weekday === wd);
                    return r?.occupancyPct != null ? (
                      <div key={wd} className="flex justify-between border-b py-1.5 tabular-nums last:border-0">
                        <span>{WEEKDAY_LABELS[wd]}</span>
                        <b>{Math.round(r.occupancyPct)} %</b>
                      </div>
                    ) : null;
                  })}
                </div>
              ) : null}
            </InfoButton>
          </div>
          {best ? (
            <p className="mt-1 text-[17px] leading-snug">
              <b>{WEEKDAY_LABELS[best.weekday]}</b> est votre meilleur jour : {money(best.avgRevenue)}.{" "}
              {worst ? (
                <>
                  <b>{WEEKDAY_LABELS[worst.weekday]}</b> est le plus calme : {money(worst.avgRevenue)}{data.period.isCurrent && worst.weekday === new Date().getDay() ? ", mais aujourd’hui n’est pas fini" : ""}.
                </>
              ) : null}
            </p>
          ) : null}
        </div>
        <ul>
          {WEEKDAYS_MON_FIRST.map((wd) => {
            const r = rows.find((x) => x.weekday === wd);
            if (!r) return null;
            const key = lastOne(data, wd);
            const partial = data.period.isCurrent && isToday(new Date(`${key}T12:00:00`));
            return (
              <li key={wd}>
                <Link
                  href={`/finance?tab=jour&date=${key}`}
                  aria-label={`${WEEKDAY_LABELS[wd]} : ${money(r.avgRevenue)} et ${n0(r.avgVisits)} personnes par jour. Voir le dernier`}
                  className="group -mx-2 grid min-h-11 grid-cols-[68px_minmax(0,1fr)_64px_72px_16px] items-center gap-2 rounded-lg px-2 text-sm transition-colors duration-200 hover:bg-muted sm:grid-cols-[88px_minmax(0,1fr)_76px_104px_16px] sm:gap-3"
                >
                  <span className="font-medium">
                    {WEEKDAY_LABELS[wd]}
                    {partial ? <span className="block text-xs font-normal text-muted-foreground">en cours</span> : null}
                  </span>
                  <span className="h-3.5 overflow-hidden rounded-full bg-muted">
                    <span
                      className={cn("block h-full rounded-full transition-[width] duration-300 ease-out", wd === best?.weekday ? "bg-emerald-500" : wd === worst?.weekday ? "bg-amber-500" : "bg-indigo-400")}
                      style={{ width: `${Math.max(3, (r.avgRevenue / max) * 100)}%` }}
                    />
                  </span>
                  <b className="text-right tabular-nums">{money(r.avgRevenue)}</b>
                  <span className="text-right tabular-nums text-muted-foreground">
                    {n0(r.avgVisits)} <span className="sm:hidden">pers.</span>
                    <span className="max-sm:hidden">personnes</span>
                  </span>
                  <ChevronRight className="h-4 w-4 text-muted-foreground transition-transform duration-200 group-hover:translate-x-0.5" aria-hidden />
                </Link>
              </li>
            );
          })}
        </ul>
        <p className="text-[13px] text-muted-foreground">Par jour, passes et café. Touchez un jour pour voir le dernier en détail.</p>
      </CardContent>
    </Card>
  );
}
