"use client";

import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import { fr } from "date-fns/locale";
import { AlertTriangle, ChevronDown } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { analyticsApi } from "@/lib/api/resources";
import { managerApi } from "@/lib/api/manager";
import { dt } from "@/lib/finance-queries";
import type { MonthForecast, PerformanceOverview } from "@/lib/types";
import { InfoButton, InfoCalc } from "./InfoModal";
import { MONEY_KEY } from "./MoneyQuestions";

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
      <p><b>Calendrier</b> : un jour d’examens, de vacances ou férié est multiplié par l’effet mesuré la dernière fois.</p>
      {f.cafe ? (
        <p>
          <b>Café</b> = visites prévues × {dt(f.cafe.perVisit, 2)} par visite
          {f.cafe.changedOn ? ` (depuis le changement du ${format(new Date(`${f.cafe.changedOn}T12:00:00`), "d MMM", { locale: fr })})` : " (14 derniers jours)"}.
        </p>
      ) : null}
      {t ? (
        <>
          <p><b>Si ça continue</b> (petite ligne, bouge chaque soir) : l’écart des jours vécus déplace aussi les jours restants, au plus ±30 %. Le prévu, lui, ne bouge pas.</p>
          <InfoCalc>
            {t.days} jours vécus : réel {dt(t.actual)} pour {dt(t.expected)} prévus ({t.gapPct != null ? `${t.gapPct > 0 ? "+" : ""}${Math.round(t.gapPct)} %` : "—"})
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

/** Folded section with a height transition (grid rows 0fr → 1fr). */
export function Fold({ title, hint, children, defaultOpen = false }: { title: string; hint?: string; children: ReactNode; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="rounded-xl border bg-card">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left">
        <span>
          <span className="font-semibold">{title}</span>
          {hint ? <span className="ml-2 text-sm text-muted-foreground">{hint}</span> : null}
        </span>
        <ChevronDown className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-300 motion-reduce:transition-none", open && "rotate-180")} />
      </button>
      <div className={cn("grid transition-[grid-template-rows] duration-300 ease-out motion-reduce:transition-none", open ? "grid-rows-[1fr]" : "grid-rows-[0fr]")}>
        <div className="min-h-0 overflow-hidden">{open ? <div className="space-y-4 px-4 pb-4">{children}</div> : null}</div>
      </div>
    </div>
  );
}

/**
 * Vue d'ensemble, compact: two progress bars and four numbers. The way each
 * number is computed opens from its ⓘ button.
 */
export function FinanceSummary({
  data,
  year,
  month,
  onGoTab,
}: {
  data: PerformanceOverview;
  year: number;
  month: number;
  onGoTab?: (tab: string) => void;
}) {
  const fq = useQuery({ queryKey: ["performance", "forecast", year, month], queryFn: () => analyticsApi.performanceForecast(year, month) });
  const money = useQuery({ queryKey: MONEY_KEY, queryFn: managerApi.money, enabled: data.period.isCurrent });
  const unusual = useQuery({ queryKey: ["unusual-days"], queryFn: () => analyticsApi.unusualDays(), enabled: data.period.isCurrent });
  const f = fq.data;
  const be = data.breakEven;
  const revenue = data.current?.revenue ?? 0;
  const projected = data.projected ?? (f ? f.projectedAll.fixed : null);
  const t = f?.toDate;
  const expectedNow = t && f ? t.expected + t.subscriptions.actual + f.events.paid : null;
  const profit = projected != null ? projected - be.total : null;
  const plan = money.data?.plan;
  const bank = plan?.lines.find((l) => l.key === "bank");
  const bankStale = !!bank?.source.at?.includes("à revoir");
  const coveredDay = (() => {
    if (!f || !be.total || revenue >= be.total) return null;
    let cum = revenue;
    for (const d of f.days.filter((x) => x.actual == null)) {
      cum += d.expected;
      if (cum >= be.total) return d.key;
    }
    return null;
  })();

  if (!f) return <Skeleton className="h-48 rounded-xl" />;
  const target = data.target?.revenue ?? null;
  const gap = expectedNow != null ? revenue - expectedNow : null;
  const scale = Math.max(target ?? 0, projected ?? 0, revenue) || 1;
  const at = (v: number) => `${Math.min(100, (v / scale) * 100)}%`;
  const line = (key: string) => plan?.lines.find((l) => l.key === key)?.amount ?? null;
  const isCurrent = data.period.isCurrent;
  return (
    <div className="flex flex-col gap-3">
      {/* Suis-je dans les temps ? */}
      <Card className="overflow-hidden shadow-none motion-safe:animate-in motion-safe:fade-in motion-safe:duration-300">
        <header className="flex min-h-[46px] flex-wrap items-center gap-2.5 border-b px-4 py-1.5">
          <h2 className="text-[15px] font-semibold">{isCurrent ? "Suis-je dans les temps ?" : "Le mois en un coup d’œil"}</h2>
          {gap != null && isCurrent ? (
            <span
              className={cn(
                "rounded-full px-2.5 py-0.5 text-[12.5px] font-semibold",
                gap >= 0 ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300" : "bg-amber-50 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300",
              )}
            >
              {gap >= 0 ? `Oui · en avance de ${dt(gap)} sur le prévu` : `Pas encore · en retard de ${dt(-gap)} sur le prévu`}
            </span>
          ) : null}
          <span className="ml-auto">
            <InfoButton title="Comment le prévu est calculé" wide>
              <ForecastInfo f={f} />
            </InfoButton>
          </span>
        </header>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4">
          <Big label="Encaissé" value={dt(revenue)} tone="text-emerald-700 dark:text-emerald-400" sub={expectedNow != null && isCurrent ? `le prévu attendait ${dt(expectedNow)}` : "passes, café, abonnements"} />
          <Big
            label="Prévu du mois"
            value={projected != null ? dt(projected) : "—"}
            tone="text-violet-700 dark:text-violet-300"
            sub={`fixé le 1er${f.versusPrevious ? ` · ${f.period.previousLabel} ${dt(f.versusPrevious.previousTotal + f.events.previousMonth)}` : ""}`}
            onClick={() => onGoTab?.("prevision")}
          />
          <Big
            label="Objectif"
            badge="votre choix"
            value={target != null ? dt(target) : "—"}
            sub={target != null && projected != null ? (projected >= target ? `le prévu le dépasse de ${dt(projected - target)}` : `le prévu est ${dt(target - projected)} en dessous`) : "pas encore fixé"}
            subTone={target != null && projected != null && projected < target ? "text-amber-700 dark:text-amber-400" : undefined}
          />
          <Big
            label={isCurrent ? "Si ça continue" : "Fin du mois"}
            value={isCurrent ? (data.projectedPace != null ? `≈ ${dt(data.projectedPace)}` : "—") : dt(revenue)}
            sub={isCurrent ? "bouge chaque soir" : "les vrais chiffres"}
            muted
          />
        </div>
        <div className="flex flex-col gap-2 px-4 pb-4 pt-5">
          <div className="relative h-4 rounded-full bg-muted" role="img" aria-label={`Encaissé ${dt(revenue)}, prévu ${projected != null ? dt(projected) : "?"}${target != null ? `, objectif ${dt(target)}` : ""}`}>
            <div className="absolute inset-y-0 left-0 rounded-full bg-emerald-500 transition-[width] duration-500 ease-out motion-reduce:transition-none" style={{ width: at(revenue) }} />
            {expectedNow != null && isCurrent ? <div className="absolute -inset-y-1 w-0.5 rounded bg-foreground" style={{ left: at(expectedNow) }} /> : null}
            {projected != null ? <div className="absolute -inset-y-1 w-[3px] rounded bg-violet-600" style={{ left: at(projected) }} /> : null}
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-[12.5px] text-muted-foreground">
            <span>
              <b className="text-emerald-500">■</b> encaissé {dt(revenue)}
            </span>
            {expectedNow != null && isCurrent ? (
              <span>
                <b className="text-foreground">|</b> attendu à ce jour {dt(expectedNow)}
              </span>
            ) : null}
            <span>
              <b className="text-violet-600">|</b> prévu {projected != null ? dt(projected) : "?"}
            </span>
            {target != null ? <span>fin de barre = {target >= (projected ?? 0) ? `objectif ${dt(target)}` : "prévu"}</span> : null}
            <button type="button" onClick={() => onGoTab?.("prevision")} className="ml-auto font-semibold text-indigo-600 underline-offset-2 hover:underline">
              Voir la prévision jour par jour →
            </button>
          </div>
        </div>
      </Card>

      <div className="grid gap-3 md:grid-cols-2">
        {/* Bénéfice prévu = prévu − charges */}
        <Card className="shadow-none">
          <CardContent className="space-y-2.5 p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[13.5px] font-semibold">
                Bénéfice prévu <span className="font-normal text-muted-foreground">· touchez un chiffre</span>
              </span>
              <InfoButton title="Comment le bénéfice est calculé">
                <InfoCalc>
                  Prévu du mois {projected != null ? dt(projected) : "?"}
                  <br />− charges du mois {dt(be.fixed)} (payées + à payer)
                  <br />− achats du jour {dt(be.dailyProjected)}
                  <br />= {profit != null ? dt(profit) : "?"}
                </InfoCalc>
                <p>Chaque dépense compte dans <b>le mois pour lequel elle est</b> (« pour quel mois »), pas le jour où elle est payée.</p>
                {be.paidForOtherMonths ? <p>Payé ce mois pour un autre mois : {dt(be.paidForOtherMonths)}, pas compté ici.</p> : null}
                <p>Achats du jour restants = la moyenne des 4 dernières semaines ({be.dailyPerDay != null ? `${dt(be.dailyPerDay, 2)} par jour` : "—"}), pas les premiers jours × 30.</p>
              </InfoButton>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-[14px]">
              <span className={cn("text-[24px] font-bold tabular-nums", profit == null ? "" : profit >= 0 ? "text-emerald-700 dark:text-emerald-400" : "text-rose-700 dark:text-rose-400")}>
                {profit != null ? `${profit >= 0 ? "+" : "−"}${dt(Math.abs(profit))}` : "—"}
              </span>
              <span>=</span>
              <Term value={projected != null ? dt(projected) : "?"} label="prévu" onClick={() => onGoTab?.("prevision")} />
              <span className="text-muted-foreground">−</span>
              <Term value={dt(be.total)} label="charges du mois" tone="bad" onClick={() => onGoTab?.("depenses")} />
            </div>
            <div className="text-[12.5px] text-muted-foreground">
              Calculé sur le prévu fixe, pas sur « si ça continue ».
              {coveredDay ? ` Charges couvertes vers le ${format(new Date(`${coveredDay}T12:00:00`), "d MMM", { locale: fr })}.` : be.reached ? " Charges déjà couvertes ✓" : ""}
            </div>
          </CardContent>
        </Card>

        {/* Argent disponible = caisse + coffre + banque */}
        <Card className="shadow-none">
          <CardContent className="space-y-2.5 p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[13.5px] font-semibold">
                Argent disponible <span className="font-normal text-muted-foreground">· touchez un chiffre</span>
              </span>
              <InfoButton title="L’argent disponible">
                <p>Caisse + coffre + banque. Chaque chiffre, d’où il vient et comment le changer : onglet Argent.</p>
                {bankStale ? <p>La banque vient d’une réponse de plus de 7 jours : mettez-la à jour.</p> : null}
              </InfoButton>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-[14px]">
              <span className="text-[24px] font-bold tabular-nums">{plan?.liquid != null ? dt(plan.liquid) : "—"}</span>
              <span>=</span>
              {(
                [
                  ["cash", "caisse"],
                  ["safe", "coffre"],
                  ["bank", "banque"],
                ] as const
              ).map(([k, label], i) => (
                <span key={k} className="flex items-center gap-2">
                  <Term value={line(k) != null ? dt(line(k)!) : "?"} label={k === "bank" && bankStale ? "banque à revoir" : label} tone={k === "bank" && bankStale ? "warn" : undefined} onClick={() => onGoTab?.("argent")} />
                  {i < 2 ? <span className="text-muted-foreground">+</span> : null}
                </span>
              ))}
            </div>
            <div className="text-[12.5px] text-muted-foreground">Les chiffres viennent de l’onglet Argent.</div>
          </CardContent>
        </Card>
      </div>

      {unusual.data?.toAnswer || bankStale || be.fixedRemaining > 0 ? (
        <Card className="shadow-none">
          <CardContent className="space-y-2 p-4">
            <div className="text-[13.5px] font-semibold">À faire</div>
            <div className="flex flex-wrap gap-2">
              {be.fixedRemaining > 0 ? <Alert onClick={() => onGoTab?.("depenses")}>{dt(be.fixedRemaining)} de charges encore à payer</Alert> : null}
              {unusual.data?.toAnswer ? (
                <Alert onClick={() => onGoTab?.("annee")}>{unusual.data.toAnswer} jour{unusual.data.toAnswer > 1 ? "s" : ""} inhabituel{unusual.data.toAnswer > 1 ? "s" : ""} à expliquer</Alert>
              ) : null}
              {bankStale ? <Alert onClick={() => onGoTab?.("argent")}>Banque à mettre à jour</Alert> : null}
            </div>
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}

function Alert({ children, onClick }: { children: ReactNode; onClick?: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-amber-200 bg-amber-50 px-3.5 text-[13.5px] font-semibold text-amber-900 transition-colors duration-200 hover:bg-amber-100 motion-reduce:transition-none dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200"
    >
      <AlertTriangle className="h-4 w-4" />
      {children} →
    </button>
  );
}

function Big({
  label,
  value,
  sub,
  tone,
  subTone,
  badge,
  muted,
  onClick,
}: {
  label: string;
  value: string;
  sub: string;
  tone?: string;
  subTone?: string;
  badge?: string;
  muted?: boolean;
  onClick?: () => void;
}) {
  return (
    <div className={cn("border-b p-4 last:border-b-0 sm:[&:nth-child(odd)]:border-r lg:border-b-0 lg:border-r lg:last:border-r-0", muted && "bg-muted/30")}>
      <div className="flex items-center gap-1.5 text-[13px] text-muted-foreground">
        {label}
        {badge ? <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-semibold">{badge}</span> : null}
      </div>
      <button type="button" onClick={onClick} disabled={!onClick} className="mt-1 block text-left disabled:cursor-default">
        <span className={cn("font-bold tabular-nums", muted ? "text-[22px] font-semibold text-muted-foreground" : "text-[28px]", tone)}>{value}</span>
      </button>
      <div className={cn("mt-1 text-[12.5px] text-muted-foreground", subTone)}>{sub}</div>
    </div>
  );
}

/** One tappable term of a sum (Bénéfice = prévu − charges). */
function Term({ value, label, tone, onClick }: { value: string; label: string; tone?: "bad" | "warn"; onClick?: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "flex min-h-[44px] flex-col items-start rounded-lg border px-3 py-1.5 text-left transition-colors duration-200 motion-reduce:transition-none",
        tone === "bad" ? "border-rose-200 bg-rose-50 hover:bg-rose-100 dark:border-rose-900 dark:bg-rose-950/40" : tone === "warn" ? "border-amber-200 bg-amber-50 hover:bg-amber-100 dark:border-amber-900 dark:bg-amber-950/40" : "bg-muted/30 hover:bg-muted",
      )}
    >
      <b className={cn("tabular-nums", tone === "bad" && "text-rose-700 dark:text-rose-400")}>{value}</b>
      <span className="text-[12px] text-muted-foreground">{label}</span>
    </button>
  );
}

/** Finance › Prévision: the forecast block, with its rule one tap away. */
export function ForecastTab({ year, month, children }: { year: number; month: number; children: ReactNode }) {
  const fq = useQuery({ queryKey: ["performance", "forecast", year, month], queryFn: () => analyticsApi.performanceForecast(year, month) });
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <h2 className="text-lg font-semibold">Prévision · {fq.data?.period.label ?? "…"}</h2>
        {fq.data ? (
          <InfoButton title="Comment la prévision est calculée" wide>
            <ForecastInfo f={fq.data} />
          </InfoButton>
        ) : null}
      </div>
      {children}
    </div>
  );
}
