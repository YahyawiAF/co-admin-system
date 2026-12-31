"use client";

import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import { fr } from "date-fns/locale";
import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { analyticsApi } from "@/lib/api/resources";
import { managerApi } from "@/lib/api/manager";
import { dt } from "@/lib/finance-queries";
import type { MonthForecast, PerformanceOverview } from "@/lib/types";
import { InfoButton, InfoCalc } from "./InfoModal";
import { MONEY_KEY } from "./MoneyQuestions";
import { Pill, money, plural } from "./finance-ui";

const WD = ["dim.", "lun.", "mar.", "mer.", "jeu.", "ven.", "sam."];

/** The forecast rule, with this month's own numbers. */
export function ForecastInfo({ f }: { f: MonthForecast }) {
  const t = f.toDate;
  const base = f.period.base;
  return (
    <>
      <p>
        <b>Un jour normal</b> = la moyenne du même jour de semaine sur{" "}
        les {base.days} jours normaux (sans examens, révisions ni fériés) du {format(new Date(`${base.from}T12:00:00`), "d MMM", { locale: fr })} au{" "}
        {format(new Date(`${base.to}T12:00:00`), "d MMM", { locale: fr })}
        .
      </p>
      <div className="grid grid-cols-7 gap-1 text-center text-xs tabular-nums">
        {[1, 2, 3, 4, 5, 6, 0].map((wd) => {
          const w = f.perWeekday.find((x) => x.weekday === wd);
          return (
            <div key={wd} className="rounded-lg bg-muted/60 px-1 py-2">
              <div className="text-muted-foreground">{WD[wd]}</div>
              <div className="font-semibold">{w ? Math.round(w.revenueVisits + w.products) : "—"}</div>
            </div>
          );
        })}
      </div>
      <p><b>Jours spéciaux</b> : un jour férié, d’examens, de révisions ou de vacances change selon l’effet déjà mesuré. Le prévu n’en garde que la moitié, par prudence. Pas encore mesuré = comme un jour normal.</p>
      {f.cafe ? (
        <p>
          <b>Café</b> = visites prévues × {dt(f.cafe.perVisit, 2)} par visite
          {f.cafe.changedOn ? ` (depuis le changement du ${format(new Date(`${f.cafe.changedOn}T12:00:00`), "d MMM", { locale: fr })})` : " (14 derniers jours)"}.
        </p>
      ) : null}
      {t ? (
        <>
          <p><b>Si ça continue</b> (petite ligne, bouge chaque soir) : l’écart des jours finis déplace aussi les jours restants, au plus ±30 %. Le prévu, lui, ne bouge pas.</p>
          <InfoCalc>
            {t.days} jours finis : réel {dt(t.actual)} pour {dt(t.expected)} prévus ({t.gapPct != null ? `${t.gapPct > 0 ? "+" : ""}${Math.round(t.gapPct)} %` : "—"})
            <br />
            poids {Math.round(t.pace.weight * 100)} % → jours restants × {t.pace.multiplier.toLocaleString("fr-FR")}
            <br />
            Si ça continue = réel + jours restants + abonnements ({dt(t.projectedSubscriptions)}) + événements ≈ {dt(f.projectedAll.pace)}
          </InfoCalc>
        </>
      ) : null}
      <p>Le prévu est calculé avec les jours d’avant le 1er et reste fixe tout le mois : il sert de repère pour voir si vous êtes en avance ou en retard.</p>
    </>
  );
}

/**
 * What the month should leave, the money there is today, and what waits for an
 * answer. Each number is a sum, and each term opens where it comes from.
 */
export function MonthEndAndCash({ data, year, month, onGoTab }: { data: PerformanceOverview; year: number; month: number; onGoTab?: (tab: string) => void }) {
  const { isCurrent, isFuture } = data.period;
  const fq = useQuery({ queryKey: ["performance", "forecast", year, month], queryFn: () => analyticsApi.performanceForecast(year, month) });
  const moneyQ = useQuery({ queryKey: MONEY_KEY, queryFn: managerApi.money, enabled: isCurrent });
  const unusual = useQuery({ queryKey: ["unusual-days"], queryFn: () => analyticsApi.unusualDays(), enabled: isCurrent });
  const f = fq.data;
  const be = data.breakEven;
  const revenue = data.current?.revenue ?? 0;
  // data.projected of a finished month is what came in: its prévu is the one fixed on the 1st
  const projected = (isCurrent ? data.projected : null) ?? (f ? f.projectedAll.fixed : null);
  const profit = projected != null ? projected - be.total : null;
  const plan = moneyQ.data?.plan;
  const bank = plan?.lines.find((l) => l.key === "bank");
  const bankStale = !!bank?.source.at?.includes("à revoir");
  const line = (key: string) => plan?.lines.find((l) => l.key === key)?.amount ?? null;
  const coveredDay = (() => {
    if (!f || !be.total || revenue >= be.total) return null;
    let cum = revenue;
    for (const d of f.days.filter((x) => x.actual == null)) {
      cum += d.expected;
      if (cum >= be.total) return d.key;
    }
    return null;
  })();
  if (fq.isError) return null;
  if (!f) return <Skeleton className="h-44 rounded-xl" />;
  const toAnswer = unusual.data?.toAnswer ?? 0;

  if (!isCurrent) {
    // Finished month: what it did against its prévu. Future month: the prévu alone.
    const diff = projected != null ? revenue - projected : null;
    return (
      <Card className="shadow-none">
        <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4 sm:p-5">
          <p className="min-w-0 flex-[1_1_240px] text-lg leading-snug">
            {isFuture ? <>On prévoit <b>{money(projected)}</b> pour {f.period.label}.</> : <>Le prévu était de <b>{money(projected)}</b>.</>}{" "}
            {!isFuture && diff != null ? (
              <Pill tone={diff >= 0 ? "good" : "warn"}>{Math.abs(diff) < 1 ? "Comme prévu" : diff > 0 ? `▲ ${money(diff)} de plus que prévu` : `▼ ${money(-diff)} de moins que prévu`}</Pill>
            ) : null}
          </p>
          <Button variant="outline" className="min-h-11 max-sm:w-full" onClick={() => onGoTab?.("prevision")}>Voir jour par jour</Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <>
      {toAnswer || bankStale || be.fixedRemaining > 0 ? (
        <div className="flex flex-wrap gap-2 duration-300 animate-in fade-in-0" aria-label="À faire">
          {be.fixedRemaining > 0 ? <Alert onClick={() => onGoTab?.("depenses")}>{money(be.fixedRemaining)} de charges à payer</Alert> : null}
          {toAnswer ? <Alert onClick={() => onGoTab?.("annee")}>{plural(toAnswer, "jour")} à expliquer</Alert> : null}
          {bankStale ? <Alert onClick={() => onGoTab?.("argent")}>Banque à mettre à jour</Alert> : null}
        </div>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="shadow-none">
          <CardContent className="space-y-3 p-4 sm:p-5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-semibold">Bénéfice prévu à la fin du mois</h2>
              <InfoButton title="Comment ce bénéfice est calculé" wide>
                <InfoCalc>
                  Prévu du mois {money(projected)}
                  <br />− charges du mois {money(be.fixed)} (payées + à payer)
                  <br />− achats du jour {money(be.dailyProjected)}
                  <br />= {money(profit)}
                </InfoCalc>
                <p>Chaque dépense compte dans <b>le mois pour lequel elle est</b>, pas le jour où elle est payée.</p>
                {be.paidForOtherMonths ? <p>Payé ce mois pour un autre mois : {money(be.paidForOtherMonths)}, pas compté ici.</p> : null}
                <p>Achats du jour restants = la moyenne des 4 dernières semaines ({be.dailyPerDay != null ? `${dt(be.dailyPerDay, 2)} par jour` : "—"}).</p>
                <h3 className="pt-2 text-base font-semibold">Et le prévu ?</h3>
                <ForecastInfo f={f} />
              </InfoButton>
            </div>
            <Sum total={profit != null ? `${profit < 0 ? "−" : ""}${money(Math.abs(profit))}` : "—"} tone={profit == null ? "" : profit >= 0 ? "text-emerald-700 dark:text-emerald-400" : "text-rose-700 dark:text-rose-400"}>
              <Term value={money(projected)} label="prévu" onClick={() => onGoTab?.("prevision")} />
              <span className="text-muted-foreground">−</span>
              <Term value={money(be.total)} label="dépenses" tone="bad" onClick={() => onGoTab?.("depenses")} />
            </Sum>
            <div className="space-y-1 text-sm text-muted-foreground">
              {f.toDate ? (
                <p>
                  Jours finis :{" "}
                  <b className="text-foreground">{Math.abs(f.toDate.gap) < 1 ? "comme prévu" : `${money(Math.abs(f.toDate.gap))} de ${f.toDate.gap > 0 ? "plus" : "moins"} que prévu`}</b>.
                  {data.projectedPace != null ? ` Si ça continue : ${money(data.projectedPace)} encaissés ce mois.` : ""}
                </p>
              ) : null}
              {be.reached ? <p>Les dépenses du mois sont déjà couvertes.</p> : coveredDay ? <p>Dépenses couvertes vers le {format(new Date(`${coveredDay}T12:00:00`), "d MMMM", { locale: fr })}.</p> : null}
            </div>
          </CardContent>
        </Card>

        <Card className="shadow-none">
          <CardContent className="space-y-3 p-4 sm:p-5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-semibold">Argent disponible aujourd’hui</h2>
              <InfoButton title="L’argent disponible">
                <p>Caisse + coffre + banque. D’où vient chaque chiffre et comment le changer : Argent › Disponible.</p>
                {bankStale ? <p>La banque vient d’une réponse de plus de 7 jours : mettez-la à jour.</p> : null}
              </InfoButton>
            </div>
            {plan ? (
              <>
            <Sum total={plan?.liquid != null ? money(plan.liquid) : "?"}>
              <Term value={line("cash") != null ? money(line("cash")) : "?"} label="caisse" onClick={() => onGoTab?.("caisse")} />
              <span className="text-muted-foreground">+</span>
              <Term value={line("safe") != null ? money(line("safe")) : "?"} label="coffre" onClick={() => onGoTab?.("coffre")} />
              <span className="text-muted-foreground">+</span>
              <Term value={line("bank") != null ? money(line("bank")) : "?"} label={bankStale ? "banque à revoir" : "banque"} tone={bankStale || line("bank") == null ? "warn" : undefined} onClick={() => onGoTab?.("argent")} />
            </Sum>
            <p className="text-sm text-muted-foreground">
              {plan && plan.liquid == null ? "Un « ? » manque : touchez-le pour le saisir." : "Touchez un chiffre pour voir d’où il vient."}
            </p>
              </>
            ) : moneyQ.isError ? (
              <p className="text-sm">
                Impossible de charger l’argent disponible.{" "}
                <button type="button" className="font-medium text-indigo-700 underline underline-offset-2 dark:text-indigo-300" onClick={() => void moneyQ.refetch()}>Réessayer</button>
              </p>
            ) : (
              <Skeleton className="h-24 rounded-lg" />
            )}
          </CardContent>
        </Card>
      </div>
    </>
  );
}

/** total = term + term, on one line when there is room */
function Sum({ total, tone, children }: { total: string; tone?: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className={cn("text-[28px] font-bold leading-none tabular-nums max-sm:w-full", tone)}>{total}</span>
      <span className="max-sm:hidden">=</span>
      {children}
    </div>
  );
}

function Alert({ children, onClick }: { children: ReactNode; onClick?: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-amber-200 bg-amber-50 px-3.5 text-sm font-semibold text-amber-900 max-sm:flex-1 transition-colors duration-200 hover:bg-amber-100 motion-reduce:transition-none dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200"
    >
      <AlertTriangle className="h-4 w-4" />
      {children} →
    </button>
  );
}

/** One tappable term of a sum (Bénéfice = prévu − charges). */
function Term({ value, label, tone, onClick }: { value: string; label: string; tone?: "bad" | "warn"; onClick?: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "flex min-h-[52px] flex-col items-start justify-center rounded-lg border px-3 py-1.5 text-left transition-colors duration-200 motion-reduce:transition-none",
        tone === "bad" ? "border-rose-200 bg-rose-50 hover:bg-rose-100 dark:border-rose-900 dark:bg-rose-950/40" : tone === "warn" ? "border-amber-200 bg-amber-50 hover:bg-amber-100 dark:border-amber-900 dark:bg-amber-950/40" : "bg-muted/30 hover:bg-muted",
      )}
    >
      <b className={cn("tabular-nums", tone === "bad" && "text-rose-700 dark:text-rose-400")}>{value}</b>
      <span className="text-[13px] text-muted-foreground">{label}</span>
    </button>
  );
}
