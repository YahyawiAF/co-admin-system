"use client";

import { Fragment, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { format, subDays } from "date-fns";
import { ArrowRight } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { analyticsApi } from "@/lib/api/resources";
import { queryKeys } from "@/lib/query-client";
import {
  HOUR_STRENGTH_CLASS,
  HOUR_STRENGTH_LABEL,
  WEEKDAY_LABELS,
  WEEKDAYS_MON_FIRST,
  formatPeopleCount,
  formatPeopleDetail,
  hourLabel,
  hourStrength,
} from "@/lib/traffic-utils";
import {
  insightDotClass,
  weeklyInsights,
} from "@/lib/traffic-insights";
import type { WeeklyTrafficDay } from "@/lib/types";
import { Answer, Choice, Fold } from "./finance-ui";

type Metric = "arrivals" | "present";
const WEEK_OPTIONS = [4, 8, 12] as const;

export function FinanceWeeklyTraffic({ action }: { action?: ReactNode }) {
  const [metric, setMetric] = useState<Metric>("arrivals");
  const [weeks, setWeeks] = useState<(typeof WEEK_OPTIONS)[number]>(8);
  const range = useMemo(() => {
    const to = new Date();
    return {
      from: format(subDays(to, weeks * 7 - 1), "yyyy-MM-dd"),
      to: format(to, "yyyy-MM-dd"),
    };
  }, [weeks]);

  const { data, isLoading, isError } = useQuery({
    queryKey: queryKeys.analyticsTrafficWeekly(range.from, range.to),
    queryFn: () => analyticsApi.trafficWeekly(range),
  });

  const days = useMemo(() => data?.days ?? [], [data?.days]);
  const insights = useMemo(
    () => (days.length ? weeklyInsights(days, weeks) : []),
    [days, weeks],
  );

  /** Opening window: hours with any presence across the week (fallback 8h-20h). */
  const [firstHour, lastHour] = useMemo(() => {
    const active = new Set<number>();
    for (const d of days) {
      for (const h of d.hours) {
        if (h.avgPresent > 0 || h.avgArrivals > 0) active.add(h.hour);
      }
    }
    if (!active.size) return [8, 20];
    return [Math.min(...active), Math.max(...active)];
  }, [days]);

  const hours = useMemo(
    () => Array.from({ length: lastHour - firstHour + 1 }, (_, i) => firstHour + i),
    [firstHour, lastHour],
  );

  const summary = useMemo(() => {
    let totalVisits = 0;
    let bestWd: number | null = null;
    let bestAvg = -1;
    let worstWd: number | null = null;
    let worstAvg = Infinity;
    let peakHour = 8;
    let peakSum = -1;
    for (const d of days) {
      const visits = Math.round(d.avgVisits * d.occurrences);
      totalVisits += visits;
      if (d.occurrences >= 2 && d.avgVisits > bestAvg) {
        bestAvg = d.avgVisits;
        bestWd = d.weekday;
      }
      if (d.occurrences >= 2 && d.avgVisits < worstAvg) {
        worstAvg = d.avgVisits;
        worstWd = d.weekday;
      }
      for (const h of d.hours) {
        const v = metric === "arrivals" ? h.avgArrivals : h.avgPresent;
        const score = v * d.occurrences;
        if (score > peakSum) {
          peakSum = score;
          peakHour = h.hour;
        }
      }
    }
    return {
      totalVisits,
      avgPerDay: Math.round(totalVisits / Math.max(1, weeks * 7) * 10) / 10,
      bestWd,
      bestAvg,
      worstWd,
      worstAvg: Number.isFinite(worstAvg) ? worstAvg : 0,
      peakHour,
    };
  }, [days, weeks, metric]);

  const wd = (n: number | null) => (n == null ? "" : WEEKDAY_LABELS[n]);
  return (
    <div className="space-y-4">
      {isError ? (
        <Answer>Impossible de charger les visites. Rechargez la page.</Answer>
      ) : isLoading ? (
        <Skeleton className="h-20 rounded-xl" />
      ) : summary.bestWd != null ? (
        <Answer action={action} sub={`Moyenne des ${weeks} dernières semaines : ${summary.totalVisits} visites, environ ${formatPeopleCount(summary.avgPerDay)} par jour.`}>
          <b>{wd(summary.bestWd)}</b> est le jour le plus rempli : {formatPeopleCount(summary.bestAvg)} visites.{" "}
          {summary.worstWd != null && summary.worstWd !== summary.bestWd ? <><b>{wd(summary.worstWd)}</b> est le plus calme : {formatPeopleCount(summary.worstAvg)}. </> : null}
          {metric === "arrivals" ? "On arrive surtout vers" : "L’espace est le plus plein vers"} <b>{hourLabel(summary.peakHour)}</b>.
        </Answer>
      ) : (
        <Answer action={action}>Pas encore assez de visites pour voir vos jours forts.</Answer>
      )}
    <Card className="shadow-none">
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 space-y-0 pb-3 max-sm:p-4">
        <CardTitle className="text-base">Heure par heure</CardTitle>
        <div className="flex flex-wrap items-center gap-2 max-sm:w-full">
          <Choice label="Ce qu’on compte" value={metric} onChange={setMetric} options={[["arrivals", "Arrivées"], ["present", "Présents"]]} className="max-sm:w-full" />
          <Choice label="Période" value={weeks} onChange={setWeeks} options={WEEK_OPTIONS.map((w) => [w, `${w} sem.`] as [(typeof WEEK_OPTIONS)[number], string])} className="max-sm:w-full" />
        </div>
      </CardHeader>
      <CardContent className="space-y-4 max-sm:px-3">
        {isLoading ? (
          <Skeleton className="h-64 w-full" />
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
              {(["strong", "ok", "weak", "empty"] as const).map((s) => (
                <span key={s} className="inline-flex items-center gap-1.5">
                  <span
                    className={cn(
                      "inline-block h-3.5 w-5 rounded-sm",
                      HOUR_STRENGTH_CLASS[s],
                    )}
                  />
                  {HOUR_STRENGTH_LABEL[s]}
                </span>
              ))}
              <span>Chiffre = personnes, en moyenne. Touchez un jour pour l’analyser.</span>
            </div>

            <PhoneGrid days={days} hours={hours} metric={metric} />
            <div className="overflow-hidden rounded-lg border max-md:hidden">
              <table className="w-full table-fixed border-collapse text-xs">
                <thead>
                  <tr className="border-b bg-muted/40">
                    <th className="w-36 px-3 py-2 text-left font-medium">
                      Jour
                    </th>
                    {hours.map((h) => (
                      <th
                        key={h}
                        className="px-0.5 py-2 text-center font-normal text-muted-foreground"
                      >
                        {h}
                      </th>
                    ))}
                    <th className="w-20 px-3 py-2 text-right font-medium">Par jour</th>
                  </tr>
                </thead>
                <tbody>
                  {WEEKDAYS_MON_FIRST.map((wd) => {
                    const day = days.find((d) => d.weekday === wd);
                    if (!day) return null;
                    const peak =
                      metric === "arrivals" ? day.peakArrivals : day.peakPresent;
                    const peakHour =
                      metric === "arrivals" ? day.peakHour : day.peakPresentHour;
                    const totalForWeekday = Math.round(
                      day.avgVisits * day.occurrences,
                    );
                    return (
                      <tr key={wd} className="border-b last:border-0">
                        <td className="px-3 py-2">
                          <Link
                            href={`/finance?tab=jour&weekday=${wd}`}
                            className="group inline-flex items-center gap-1 font-semibold hover:underline"
                          >
                            {WEEKDAY_LABELS[wd]}
                            <ArrowRight className="h-3 w-3 opacity-0 transition-opacity group-hover:opacity-100" />
                          </Link>
                          <p className="text-xs text-muted-foreground">
                            {peak > 0
                              ? `Surtout vers ${hourLabel(peakHour)}`
                              : "Aucune donnée"}
                            {" · "}
                            {totalForWeekday} visites en {day.occurrences} jours
                          </p>
                        </td>
                        {hours.map((h) => {
                          const cell = day.hours.find((x) => x.hour === h);
                          const raw =
                            metric === "arrivals"
                              ? cell?.avgArrivals ?? 0
                              : cell?.avgPresent ?? 0;
                          const strength = hourStrength(raw, peak);
                          const shown = formatPeopleCount(raw);
                          return (
                            <td key={h} className="p-0.5">
                              <div
                                title={`${hourLabel(h)} · ${formatPeopleDetail(
                                  raw,
                                  metric === "arrivals" ? "arrivée" : "présent",
                                )} · ${HOUR_STRENGTH_LABEL[strength]}`}
                                className={cn(
                                  "flex h-9 items-center justify-center rounded-sm font-semibold tabular-nums",
                                  HOUR_STRENGTH_CLASS[strength],
                                )}
                              >
                                {strength === "empty" ? "" : shown}
                              </div>
                            </td>
                          );
                        })}
                        <td className="px-3 py-2 text-right font-semibold tabular-nums">
                          {formatPeopleCount(day.avgVisits)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </CardContent>
    </Card>
      {insights.length ? (
        <Fold title="Ce que vous pouvez faire" hint={`${insights.length} idée${insights.length > 1 ? "s" : ""}`}>
                <ul className="space-y-1.5 text-sm">
                  {insights.map((i, idx) => (
                    <li key={idx} className="flex items-start gap-2">
                      <span
                        className={cn(
                          "mt-1.5 h-2 w-2 shrink-0 rounded-full",
                          insightDotClass(i.tone),
                        )}
                      />
                      <span>{i.text}</span>
                    </li>
                  ))}
                </ul>
        </Fold>
      ) : null}
    </div>
  );
}

/** Phones: hours go down, the seven days fit across. Nothing scrolls sideways. */
function PhoneGrid({ days, hours, metric }: { days: WeeklyTrafficDay[]; hours: number[]; metric: Metric }) {
  const week = WEEKDAYS_MON_FIRST.map((wd) => days.find((d) => d.weekday === wd));
  return (
    <div className="grid grid-cols-[34px_repeat(7,minmax(0,1fr))] gap-0.5 text-[13px] md:hidden">
      <span />
      {WEEKDAYS_MON_FIRST.map((wd) => (
        <Link key={wd} href={`/finance?tab=jour&weekday=${wd}`} aria-label={`Analyser le dernier ${WEEKDAY_LABELS[wd].toLowerCase()}`} className="grid min-h-11 place-items-center rounded-lg font-semibold text-indigo-700 underline underline-offset-4 dark:text-indigo-300">
          {WEEKDAY_LABELS[wd].slice(0, 3)}
        </Link>
      ))}
      {hours.map((h) => (
        <Fragment key={h}>
          <span className="self-center text-muted-foreground">{h}h</span>
          {week.map((d, i) => {
            const cell = d?.hours.find((x) => x.hour === h);
            const raw = (metric === "arrivals" ? cell?.avgArrivals : cell?.avgPresent) ?? 0;
            const strength = hourStrength(raw, (metric === "arrivals" ? d?.peakArrivals : d?.peakPresent) ?? 0);
            return (
              <span key={i} className={cn("grid h-7 place-items-center rounded-sm font-semibold tabular-nums transition-colors duration-300", HOUR_STRENGTH_CLASS[strength])}>
                {strength === "empty" ? "" : formatPeopleCount(raw)}
              </span>
            );
          })}
        </Fragment>
      ))}
      <span className="self-center text-xs text-muted-foreground">Jour</span>
      {week.map((d, i) => <b key={i} className="grid h-8 place-items-center tabular-nums">{d ? formatPeopleCount(d.avgVisits) : "—"}</b>)}
    </div>
  );
}
