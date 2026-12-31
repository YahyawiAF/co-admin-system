"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import { fr } from "date-fns/locale";
import { AlertTriangle, ArrowRight, CheckCircle2, Info, Lightbulb, Settings2, XOctagon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { analyticsApi, facilityApi } from "@/lib/api/resources";
import { queryKeys } from "@/lib/query-client";
import type { AbonnementMonth, InsightSeverity, PerformanceInsight, PerformanceOverview } from "@/lib/types";
import { BreakEvenCard } from "./BreakEvenCard";
import { ChangeQuestions, LeverMapCard } from "./FinanceForecast";
import { MonthEndAndCash } from "./FinanceSummary";
import { SettingsDialog, TargetDialog, closeLabel } from "./OverviewDialogs";
import { TargetCard, comparedTo } from "./TargetCard";
import { WeekdayPerformance } from "./WeekdayPerformance";
import { Figure, Fold, money, n0, versus } from "./finance-ui";

const dt = (n: number | null | undefined, digits = 0) =>
  n == null
    ? "—"
    : `${n.toLocaleString("fr-FR", { maximumFractionDigits: digits, minimumFractionDigits: 0 })} DT`;

const cap = (s: string) => s.replace(/^./, (c) => c.toUpperCase());

const SEVERITY_UI: Record<
  InsightSeverity,
  { icon: typeof Info; label: string; className: string; iconClass: string }
> = {
  critical: {
    icon: XOctagon,
    label: "Urgent",
    className: "border-rose-200 bg-rose-50/60 dark:border-rose-900 dark:bg-rose-950/30",
    iconClass: "text-rose-600",
  },
  warning: {
    icon: AlertTriangle,
    label: "À faire",
    className: "border-amber-200 bg-amber-50/60 dark:border-amber-900 dark:bg-amber-950/30",
    iconClass: "text-amber-600",
  },
  opportunity: {
    icon: Lightbulb,
    label: "Opportunité",
    className: "border-indigo-200 bg-indigo-50/60 dark:border-indigo-900 dark:bg-indigo-950/30",
    iconClass: "text-indigo-600",
  },
  info: {
    icon: Info,
    label: "À savoir",
    className: "border-slate-200 bg-slate-50/60 dark:border-slate-900 dark:bg-slate-950/30",
    iconClass: "text-slate-500",
  },
  success: {
    icon: CheckCircle2,
    label: "Bien",
    className: "border-emerald-200 bg-emerald-50/60 dark:border-emerald-900 dark:bg-emerald-950/30",
    iconClass: "text-emerald-600",
  },
};

function InsightCard({
  insight,
  onTarget,
}: {
  insight: PerformanceInsight;
  onTarget: () => void;
}) {
  const ui = SEVERITY_UI[insight.severity];
  const Icon = ui.icon;
  return (
    <div className={cn("rounded-xl border p-4", ui.className)}>
      <div className="flex gap-3">
        <Icon className={cn("mt-0.5 h-5 w-5 shrink-0", ui.iconClass)} />
        <div className="min-w-0 flex-1 space-y-2">
          <div>
            <div className={cn("text-xs font-semibold", ui.iconClass)}>
              {ui.label}
            </div>
            <div className="font-semibold leading-snug">{insight.title}</div>
            <p className="mt-0.5 text-sm text-muted-foreground">{insight.detail}</p>
          </div>
          {insight.items?.length ? (
            <ul className="divide-y rounded-lg border bg-background/70 text-sm">
              {insight.items.map((it, i) => {
                const body = (
                  <>
                    <span className="truncate font-medium">{it.label}</span>
                    {it.detail ? (
                      <span className="text-right text-xs text-muted-foreground">
                        {it.detail}
                      </span>
                    ) : null}
                  </>
                );
                return (
                  <li key={`${it.label}-${i}`}>
                    {it.href ? (
                      <Link
                        href={it.href}
                        className="flex min-h-11 items-center justify-between gap-3 px-3 py-1.5 transition-colors duration-200 hover:bg-muted/60"
                      >
                        {body}
                      </Link>
                    ) : (
                      <div className="flex items-center justify-between gap-3 px-3 py-1.5">
                        {body}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : null}
          {insight.cta ? (
            insight.cta.href ? (
              <Button asChild size="sm" variant="outline" className="min-h-11 h-auto gap-1.5 whitespace-normal bg-background text-left sm:min-h-9">
                <Link href={insight.cta.href}>
                  {insight.cta.label}
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </Button>
            ) : insight.cta.action === "target" ? (
              <Button size="sm" variant="outline" className="min-h-11 h-auto gap-1.5 whitespace-normal bg-background text-left sm:min-h-9" onClick={onTarget}>
                {insight.cta.label}
                <ArrowRight className="h-3.5 w-3.5" />
              </Button>
            ) : null
          ) : null}
        </div>
      </div>
    </div>
  );
}

function Compare({ now, before, unit = "" }: { now: number; before: number; unit?: string }) {
  const diff = Math.round((now - before) * 10) / 10;
  return (
    <span
      className={cn(
        "text-[13px] font-medium tabular-nums transition-colors duration-300",
        diff > 0 ? "text-emerald-700 dark:text-emerald-400" : diff < 0 ? "text-rose-700 dark:text-rose-400" : "text-muted-foreground",
      )}
    >
      {diff > 0 ? "+" : diff < 0 ? "−" : "±"}
      {Math.abs(diff).toLocaleString("fr-FR")}
      {unit}
    </span>
  );
}

/** Abonnements as monthly totals: never judged by the day they are paid. */
function AbonnementsMonth({ a, isCurrent }: { a: AbonnementMonth; isCurrent: boolean }) {
  const r = a.renewedFromLastMonth;
  const ratePrev = r.previousRatePct;
  const pointLabel = isCurrent
    ? `au ${format(new Date(a.previousPoint), "d MMM", { locale: fr })}`
    : "le mois d'avant";
  return (
    <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        <div className="grid content-start gap-1">
          <span className="text-[13px] font-medium text-muted-foreground">Abonnés actifs</span>
          <span className="flex items-baseline gap-2">
            <b className="text-2xl font-semibold tabular-nums">{a.active.now}</b>
            <Compare now={a.active.now} before={a.active.previous} />
          </span>
          <span className="text-[13px] text-muted-foreground">{a.active.previous} {pointLabel}</span>
        </div>
        <div className="grid content-start gap-1">
          <span className="text-[13px] font-medium text-muted-foreground">Renouvelés, sur ceux finis le mois dernier</span>
          <span className="flex items-baseline gap-2">
            <b className="text-2xl font-semibold tabular-nums">
              {r.renewed} / {r.ended}
            </b>
            {r.ratePct != null ? <span className="text-sm font-medium">{r.ratePct} %</span> : null}
          </span>
          <span className="text-[13px] text-muted-foreground">
            {ratePrev != null ? `${ratePrev} % le mois d'avant` : "pas de mois d'avant"}
            {r.otherOffer ? ` · ${r.otherOffer} avec une autre offre` : ""}
          </span>
        </div>
        <div className="grid content-start gap-1">
          <span className="text-[13px] font-medium text-muted-foreground">Nouveaux abonnés</span>
          <span className="flex items-baseline gap-2">
            <b className="text-2xl font-semibold tabular-nums">{a.newSubscribers.now}</b>
            <Compare now={a.newSubscribers.now} before={a.newSubscribers.previous} />
          </span>
          <span className="text-[13px] text-muted-foreground">
            {a.conversions.length
              ? `dont ${a.conversions.length} venu${a.conversions.length > 1 ? "s" : ""} d'abord en passes`
              : `${a.newSubscribers.previous} ${pointLabel}`}
          </span>
        </div>
        <div className="grid content-start gap-1">
          <span className="text-[13px] font-medium text-muted-foreground">Argent des abonnements</span>
          <span className="flex items-baseline gap-2">
            <b className="text-2xl font-semibold tabular-nums">{dt(a.money.paid)}</b>
            <Compare now={a.money.paid} before={a.money.paidPrevious} unit=" DT" />
          </span>
          <span className="text-[13px] text-muted-foreground">
            encaissés · {dt(a.money.earned)} pour les jours de ce mois
          </span>
        </div>
        {isCurrent && (a.thisMonth.ended || a.thisMonth.stillToEnd) ? (
          <p className="text-sm text-muted-foreground col-span-2 xl:col-span-4">
            Ce mois-ci : {a.thisMonth.renewed} renouvelé{a.thisMonth.renewed > 1 ? "s" : ""} sur {a.thisMonth.ended} fini
            {a.thisMonth.ended > 1 ? "s" : ""}, {a.thisMonth.stillToEnd} finissent encore d'ici la fin du mois.
          </p>
        ) : null}
        {r.notRenewed.length ? (
          <div className="flex flex-wrap items-center gap-1.5 text-sm col-span-2 xl:col-span-4">
            <span className="text-muted-foreground">Pas renouvelés :</span>
            {r.notRenewed.slice(0, 8).map((m) => (
              <span key={`${m.memberId}-${m.endedOn}`} className="rounded-full bg-muted px-2 py-0.5 text-[13px]">
                {m.name} · {m.plan}
              </span>
            ))}
            {r.notRenewed.length > 8 ? (
              <span className="text-[13px] text-muted-foreground">+{r.notRenewed.length - 8}</span>
            ) : null}
            <Link
              href="/relances"
              className="ml-1 inline-flex min-h-11 items-center gap-1 text-[13px] font-medium text-indigo-600 hover:underline"
            >
              Relancer <ArrowRight className="h-3 w-3" />
            </Link>
          </div>
        ) : null}
    </div>
  );
}

/** « 120 DT de plus qu'il y a 4 semaines » */
const versusDt = (now: number, before: number, than: string) => {
  const d = Math.round(now - before);
  return d === 0 ? `pareil ${than}` : `${money(Math.abs(d))} de ${d > 0 ? "plus" : "moins"} ${than}`;
};

/** Four numbers with a plain name; each one opens where it comes from. */
function Indicators({ data, onGoTab }: { data: PerformanceOverview; onGoTab?: (tab: string) => void }) {
  const c = data.current;
  if (!c) return null;
  const than = comparedTo(data);
  const visits = versus(data.deltas?.visits, than);
  const cur = data.period.isCurrent;
  const a = data.abonnements;
  const more = a ? a.active.now - a.active.previous : 0;
  return (
    <div className="grid grid-cols-2 gap-2.5 sm:gap-3 xl:grid-cols-4">
      <Figure label={cur ? "Dépensé à ce jour" : "Dépensé"} value={money(c.expenses)} sub={versusDt(c.expenses, data.previous.expenses, than)} onClick={() => onGoTab?.("depenses")} />
      <Figure
        label={cur ? "Bénéfice à ce jour" : "Bénéfice"}
        value={<span className={c.net < 0 ? "text-rose-700 dark:text-rose-400" : undefined}>{money(c.net)}</span>}
        sub={c.net < 0 ? "vous avez dépensé plus qu’encaissé" : "encaissé moins dépensé"}
        onClick={() => onGoTab?.("mois")}
      />
      <Figure label="Personnes par jour" value={c.avgVisitsPerDay.toLocaleString("fr-FR", { maximumFractionDigits: 0 })} sub={visits.text} tone={visits.tone} onClick={() => onGoTab?.("frequentation")} />
      {a ? (
        <Link href="/abonnements" className="block rounded-xl transition-shadow duration-200 hover:shadow-sm">
          <Figure label="Abonnés actifs" value={n0(a.active.now)} sub={more === 0 ? "comme le mois dernier" : `${Math.abs(more)} de ${more > 0 ? "plus" : "moins"} que le mois dernier`} tone={more > 0 ? "good" : more < 0 ? "bad" : "calm"} />
        </Link>
      ) : (
        <Figure label="Part des abonnements" value={c.recurringSharePct != null ? `${Math.round(c.recurringSharePct)} %` : "—"} sub="de l’argent encaissé" />
      )}
    </div>
  );
}

function Detail({ label, value, note }: { label: string; value: string; note?: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b py-2.5 text-[15px]">
      <span className="min-w-0">
        {label}
        {note ? <span className="block text-[13px] text-muted-foreground">{note}</span> : null}
      </span>
      <b className="whitespace-nowrap tabular-nums">{value}</b>
    </div>
  );
}

const minutes = (m: number) => (m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")}` : `${m} min`);

/** The rest of the numbers, one per line. */
function MoreDetails({ data }: { data: PerformanceOverview }) {
  const c = data.current;
  const d = data.deltas;
  if (!c) return null;
  const than = comparedTo(data);
  const lastMonth = data.period.isCurrent ? "qu’à la même date le mois dernier" : "que le mois d’avant";
  const pts = (v: number | null | undefined) => (v == null ? "" : Math.abs(v) < 0.5 ? `pareil ${than}` : `${Math.abs(v).toLocaleString("fr-FR")} points de ${v > 0 ? "plus" : "moins"} ${than}`);
  const occTarget = data.target?.occupancyPct ?? null;
  return (
    <>
      <div className="grid gap-x-8 lg:grid-cols-2">
        <div>
          <h3 className="pb-1 text-sm font-semibold text-muted-foreground">D’où vient l’argent</h3>
          <Detail label="Passes" value={dt(c.revenueJournal)} note={versus(d?.passes, than).text} />
          <Detail label="Café et produits" value={dt(c.revenueProducts)} note={versus(d?.products, than).text} />
          <Detail label="Abonnements" value={dt(c.revenueAbonnements)} note={versus(d?.abonnements, lastMonth).text} />
          {c.revenueEvents > 0 ? <Detail label="Événements" value={dt(c.revenueEvents)} /> : null}
          <Detail label="Total encaissé" value={dt(c.revenue)} note={d?.revenueRaw != null && Math.abs((d.revenueRaw ?? 0) - (d.revenue ?? 0)) >= 1 ? `sans tenir compte des jours de semaine : ${d.revenueRaw > 0 ? "+" : ""}${Math.round(d.revenueRaw)} %` : undefined} />
          <Detail label="En moyenne par jour" value={dt(c.revenuePerDay)} />
          <Detail label="Une visite rapporte" value={dt(c.avgTicket, 1)} />
          <Detail label="Part des abonnements" value={c.recurringSharePct != null ? `${Math.round(c.recurringSharePct)} %` : "—"} note={cap(pts(d?.recurringSharePct))} />
          <Detail label="Sur 100 DT encaissés, il reste" value={c.marginPct != null ? `${Math.round(c.marginPct)} DT` : "—"} note="une fois les dépenses payées ; sous 30 DT, c’est fragile" />
        </div>
        <div>
          <h3 className="pb-1 text-sm font-semibold text-muted-foreground max-lg:pt-4">Le monde et les places</h3>
          <Detail label="Visites" value={n0(c.visits)} />
          <Detail label="Personnes différentes" value={n0(c.uniqueVisitors)} />
          <Detail label="Temps passé sur place" value={c.avgDurationMin != null ? minutes(c.avgDurationMin) : "—"} />
          <Detail
            label="Places occupées"
            value={c.occupancyPct != null ? `${c.occupancyPct.toLocaleString("fr-FR")} %` : "—"}
            note={[c.occupancyPct != null ? pts(d?.occupancyPct) : "", occTarget != null ? `votre but : ${occTarget} %` : "", `${n0(c.seatHoursUsed)} h utilisées sur ${n0(c.capacityHours)} h (${data.seats} places)`].filter(Boolean).join(" · ")}
          />
          <Detail label="Une place rapporte par jour" value={dt(c.revenuePerSeatDay, 1)} note={d?.revenuePerSeatDay != null ? versus(d.revenuePerSeatDay, than).text : undefined} />
          {data.period.isCurrent ? (
            <>
              <h3 className="pb-1 pt-4 text-sm font-semibold text-muted-foreground">Les 7 derniers jours</h3>
              <Detail label="Passes et café" value={dt(data.week.revenue)} note={versus(data.week.revenueDelta, "que la semaine d’avant").text} />
              <Detail label="Visites" value={n0(data.week.visits)} />
              {data.week.occupancyPct != null ? <Detail label="Places occupées" value={`${data.week.occupancyPct} %`} /> : null}
            </>
          ) : null}
        </div>
      </div>
      <BreakEvenCard data={data} />
    </>
  );
}

export function FinanceOverview({ monthKey, onGoTab }: { monthKey: string; onGoTab?: (tab: string) => void }) {
  const year = Number(monthKey.slice(0, 4));
  const month = Number(monthKey.slice(5, 7));
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [targetOpen, setTargetOpen] = useState(false);

  const { data: facilities = [] } = useQuery({ queryKey: queryKeys.facility, queryFn: () => facilityApi.list() });
  const facilityId = facilities[0]?.id;
  const { data, isError, error, refetch } = useQuery({
    queryKey: ["performance", "overview", year, month, facilityId],
    queryFn: () => analyticsApi.performanceOverview(year, month, facilityId),
  });
  const { data: insightsData, isLoading: insightsLoading } = useQuery({
    queryKey: ["performance", "insights", facilityId],
    queryFn: () => analyticsApi.performanceInsights(facilityId),
    refetchInterval: 5 * 60_000,
  });
  const insights = insightsData?.insights ?? [];

  if (isError && !data) {
    return (
      <Card className="shadow-none">
        <CardContent className="space-y-3 p-6 text-center">
          <p className="text-destructive">Impossible de charger le mois : {(error as Error).message}</p>
          <Button variant="outline" onClick={() => void refetch()}>Réessayer</Button>
        </CardContent>
      </Card>
    );
  }
  if (!data) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-56 rounded-xl" />
        <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
          {Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-28 rounded-xl" />)}
        </div>
        <Skeleton className="h-80 rounded-xl" />
      </div>
    );
  }
  const { isFuture, isCurrent } = data.period;

  return (
    <div className="space-y-4 duration-300 animate-in fade-in-0 sm:space-y-5">
      <TargetCard key={monthKey} data={data} onEdit={() => setTargetOpen(true)} />
      <MonthEndAndCash data={data} year={year} month={month} onGoTab={onGoTab} />
      {isCurrent ? <ChangeQuestions /> : null}

      {!isFuture ? (
        <>
          <Indicators data={data} onGoTab={onGoTab} />
          <WeekdayPerformance data={data} />
          <Fold title="Plus de détails" hint="d’où vient l’argent, les places occupées, les dépenses à couvrir">
            <MoreDetails data={data} />
          </Fold>
          {data.abonnements ? (
            <Fold title="Abonnements du mois" hint="renouvelés, nouveaux, à relancer">
              <AbonnementsMonth a={data.abonnements} isCurrent={isCurrent} />
            </Fold>
          ) : null}
        </>
      ) : null}

      <Fold title="Ce que vous pouvez faire" hint={insights.length ? `${insights.length} idée${insights.length > 1 ? "s" : ""} pour aujourd’hui` : undefined}>
        <div className="space-y-3">
          {insightsLoading ? (
            <Skeleton className="h-24" />
          ) : insights.length ? (
            insights.map((i) => <InsightCard key={i.id} insight={i} onTarget={() => setTargetOpen(true)} />)
          ) : (
            <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50/60 p-4 text-sm text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-300">
              <CheckCircle2 className="h-5 w-5" />
              Tout est en ordre, rien à traiter pour le moment.
            </div>
          )}
        </div>
        <LeverMapCard />
      </Fold>

      <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
        <span>
          Heures d’ouverture utilisées : {data.settings.alwaysOpen ? "24h/24" : `${data.settings.openHour}h à ${closeLabel(data.settings.closeHour)}`}
        </span>
        <Button variant="outline" size="sm" className="min-h-10 gap-1.5" onClick={() => setSettingsOpen(true)}>
          <Settings2 className="h-4 w-4" />
          Réglages
        </Button>
      </div>

      <SettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} settings={data.settings} />
      <TargetDialog open={targetOpen} onOpenChange={setTargetOpen} data={data} facilityId={facilityId} />
    </div>
  );
}
