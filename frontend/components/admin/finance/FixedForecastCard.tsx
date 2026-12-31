"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { addDays, format } from "date-fns";
import { fr } from "date-fns/locale";
import { ArrowRight } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { analyticsApi } from "@/lib/api/resources";
import type { DayLabel, ForecastDay, MonthForecast } from "@/lib/types";
import { ForecastScores } from "./ForecastScores";
import { ForecastDayPanel } from "./ForecastDayPanel";
import { ForecastInfo } from "./FinanceSummary";
import { InfoButton } from "./InfoModal";
import { DAY_LABELS, effectText, labelText, labelUi, labelsOf } from "./day-labels";
import { dayResult, dayWord } from "./forecast-words";
import { Fold, Pill, money, n0 } from "./finance-ui";

const signed = (n: number) => `${n >= 0 ? "+" : "−"}${n0(Math.abs(n))}`;
const pct = (factor: number) => `${factor >= 1 ? "+" : "−"}${Math.round(Math.abs(factor - 1) * 100)} %`;
const short = (key: string) => dayWord(key, "d MMM");
const cap = (s: string) => s.replace(/^./, (c) => c.toUpperCase());
const WEEK_LABEL = ["Dim", "Lun", "Mar", "Mer", "Jeu", "Ven", "Sam"];

type Term = "normal" | "calendar" | "abos" | "events";

/**
 * Finance › Prévision: what was expected and what really came in, day by day.
 * The prévu is fixed on the 1st and never moves; only « si ça continue » does.
 */
export function FixedForecastCard({ f, year, month }: { f: MonthForecast; year: number; month: number }) {
  const ov = useQuery({
    queryKey: ["performance", "overview", year, month],
    queryFn: () => analyticsApi.performanceOverview(year, month),
  });
  const unusual = useQuery({ queryKey: ["unusual-days"], queryFn: () => analyticsApi.unusualDays() });
  const [picked, setPicked] = useState<string | null>(null);

  const { isCurrent, isFuture } = f.period;
  const past = !isCurrent && !isFuture;
  const t = f.toDate;
  const ev = f.events;
  const fixed = f.projectedAll.fixed;
  // Everything that came in: passes + café + abonnements + events
  const real = ov.data?.current?.revenue ?? (t ? t.actual + t.subscriptions.actual + ev.paid : 0);
  const waiting = new Set((unusual.data?.days ?? []).filter((d) => !d.answer).map((d) => d.key));
  const today = format(new Date(), "yyyy-MM-dd");

  return (
    <div className="space-y-4 duration-300 animate-in fade-in-0">
      <Headline f={f} real={real} fixed={fixed} onPick={setPicked} />

      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1.75fr)_minmax(0,1fr)]">
        <Card className="shadow-none">
          <CardContent className="space-y-3 p-2.5 sm:p-5">
            <div className="flex items-start justify-between gap-2 px-1 sm:px-0">
              <div>
                <h2 className="text-base font-semibold">{cap(f.period.label)}, jour par jour</h2>
                <p className="text-sm text-muted-foreground">Passes et café. Touchez un jour pour comprendre ou l’étiqueter.</p>
              </div>
              <InfoButton title="Comment le prévu est calculé" wide>
                <MethodInfo f={f} />
                <ForecastInfo f={f} />
              </InfoButton>
            </div>
            <MonthGrid f={f} today={today} waiting={waiting} picked={picked} onPick={setPicked} />
            <Legend f={f} waiting={waiting} past={past} />
          </CardContent>
        </Card>

        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-2.5">
            <Total label={isFuture ? "Prévu" : "Prévu du mois"} value={money(fixed)} sub={isFuture ? "fixé le 1er du mois" : "fixé le 1er, ne bouge plus"} tone="text-violet-700 dark:text-violet-300" />
            <Total label={past ? "Réel du mois" : "Déjà encaissé"} value={isFuture ? "—" : money(real)} sub={isFuture ? "pas commencé" : past ? "les vrais chiffres" : `si ça continue : ${money(f.projectedAll.pace)}`} />
          </div>
          <Meaning f={f} real={real} fixed={fixed} target={ov.data?.target ?? null} today={today} onPick={setPicked} />
        </div>
      </div>

      <Fold title="D’où vient le prévu" hint="chaque morceau du calcul, et l’effet des jours spéciaux">
        <Origin f={f} real={real} />
      </Fold>
      <Fold title="Prévu contre réel" hint="le prévu tombe-t-il juste ? Les derniers mois finis">
        <ForecastScores />
      </Fold>

      <ForecastDayPanel f={f} dayKey={picked} toExplain={!!picked && waiting.has(picked)} onClose={() => setPicked(null)} />
    </div>
  );
}

function Total({ label, value, sub, tone }: { label: string; value: string; sub: string; tone?: string }) {
  return (
    <div className="rounded-xl border bg-card p-3.5">
      <div className="text-sm text-muted-foreground">{label}</div>
      <div className={cn("text-2xl font-bold tabular-nums", tone)}>{value}</div>
      <div className="text-[13px] text-muted-foreground">{sub}</div>
    </div>
  );
}

// ---------- the two sentences ----------

function Line({ children, onClick, end }: { children: ReactNode; onClick?: () => void; end?: ReactNode }) {
  const body = (
    <>
      <span className="min-w-0 flex-[1_1_240px] text-[17px] leading-snug sm:text-lg">{children}</span>
      {end}
    </>
  );
  const cls = "flex w-full flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-3 text-left sm:px-5";
  return onClick ? (
    <button type="button" onClick={onClick} className={cn(cls, "transition-colors duration-200 hover:bg-indigo-100/60 dark:hover:bg-indigo-900/40")}>{body}</button>
  ) : (
    <div className={cls}>{body}</div>
  );
}

function Headline({ f, real, fixed, onPick }: { f: MonthForecast; real: number; fixed: number; onPick: (key: string) => void }) {
  const { isCurrent, isFuture } = f.period;
  const today = new Date();
  const tomorrow = format(addDays(today, 1), "yyyy-MM-dd");
  const inMonth = f.days.find((d) => d.key === tomorrow);
  // On the last day of the month, tomorrow is in the next one
  const next = useQuery({
    queryKey: ["performance", "forecast", Number(tomorrow.slice(0, 4)), Number(tomorrow.slice(5, 7))],
    queryFn: () => analyticsApi.performanceForecast(Number(tomorrow.slice(0, 4)), Number(tomorrow.slice(5, 7))),
    enabled: isCurrent && !inMonth,
  });
  const ahead = inMonth ?? next.data?.days.find((d) => d.key === tomorrow);
  const last = [...f.days].reverse().find((d) => d.complete && d.actual != null);
  const box = "divide-y divide-indigo-200 overflow-hidden rounded-xl border border-indigo-200 bg-indigo-50/60 dark:divide-indigo-900 dark:border-indigo-900 dark:bg-indigo-950/30";

  if (isFuture) {
    const best = [...f.days].sort((a, b) => b.expected - a.expected)[0];
    return (
      <div className={box}>
        <Line>On prévoit <b>{money(fixed)}</b> pour {f.period.label}.</Line>
        {best ? <Line onClick={() => onPick(best.key)}>Le jour le plus fort devrait être le <b>{dayWord(best.key, "EEEE d")}</b> : environ {money(best.expected)}.</Line> : null}
      </div>
    );
  }
  if (!isCurrent) {
    const diff = real - fixed;
    const best = [...f.days].sort((a, b) => (b.actual ?? 0) - (a.actual ?? 0))[0];
    return (
      <div className={box}>
        <Line end={<Pill tone={diff >= 0 ? "good" : "warn"}>{Math.abs(diff) < 1 ? "= Comme prévu" : diff > 0 ? `▲ ${money(diff)} de plus` : `▼ ${money(-diff)} de moins`}</Pill>}>
          {cap(f.period.label)} a fait <b>{money(real)}</b>. On attendait {money(fixed)}.
        </Line>
        {best?.actual ? <Line onClick={() => onPick(best.key)}>Le meilleur jour : <b>{dayWord(best.key, "EEEE d")}</b>, {money(best.actual)}.</Line> : null}
      </div>
    );
  }
  const r = last ? dayResult(last) : null;
  const labels = ahead ? labelsOf((inMonth ? f : next.data ?? f).labels, ahead.key) : [];
  return (
    <div className={box}>
      {last ? (
        <Line onClick={() => onPick(last.key)} end={r ? <Pill tone={r.tone}><span aria-hidden>{r.sign}</span> {r.text}</Pill> : null}>
          {last.key === format(addDays(today, -1), "yyyy-MM-dd") ? `Hier, ${dayWord(last.key, "EEEE")}` : cap(dayWord(last.key))} : <b>{money(last.actual)}</b>. On attendait {money(last.expected)}.
        </Line>
      ) : (
        <Line>Le mois commence aujourd’hui : pas encore de journée finie.</Line>
      )}
      {ahead ? (
        <Line onClick={inMonth ? () => onPick(ahead.key) : undefined}>
          Demain, {dayWord(ahead.key, "EEEE")} : environ <b>{money(ahead.expected)}</b>, {n0(ahead.visitsExpected)} personnes.
          {labels.length ? <span className="text-muted-foreground"> {labelText(labels[0])}{ahead.withLabel != null ? ` : plutôt ${money(ahead.withLabel)}` : ""}.</span> : null}
        </Line>
      ) : null}
    </div>
  );
}

// ---------- the calendar ----------

function MonthGrid({ f, today, waiting, picked, onPick }: { f: MonthForecast; today: string; waiting: Set<string>; picked: string | null; onPick: (key: string) => void }) {
  const offset = f.days.length ? (f.days[0].weekday + 6) % 7 : 0;
  return (
    <div>
      <div className="mb-1 grid grid-cols-7 gap-1 text-center text-[13px] text-muted-foreground sm:gap-1.5">
        {[1, 2, 3, 4, 5, 6, 0].map((w) => <span key={w}>{WEEK_LABEL[w]}</span>)}
      </div>
      <div className="grid grid-cols-7 gap-1 sm:gap-1.5">
        {Array.from({ length: offset }, (_, i) => <span key={`b${i}`} />)}
        {f.days.map((d) => (
          <DayBlock key={d.key} d={d} isToday={d.key === today} label={labelsOf(f.labels, d.key)[0]} ask={waiting.has(d.key)} on={picked === d.key} onPick={onPick} />
        ))}
      </div>
    </div>
  );
}

function DayBlock({ d, isToday, label, ask, on, onPick }: { d: ForecastDay; isToday: boolean; label?: DayLabel; ask: boolean; on: boolean; onPick: (key: string) => void }) {
  const r = dayResult(d);
  const ui = label ? labelUi(label) : null;
  const words = [
    dayWord(d.key, "EEEE d MMMM"),
    `prévu ${money(d.expected)}`,
    d.actual != null ? `réel ${money(d.actual)}${isToday ? " pour l’instant" : ""}` : "",
    r?.text ?? "",
    label ? labelText(label) : "",
    ask && !label ? "à expliquer" : "",
  ];
  return (
    <button
      type="button"
      aria-label={words.filter(Boolean).join(", ")}
      onClick={() => onPick(d.key)}
      className={cn(
        "fin-free flex min-h-[84px] min-w-0 flex-col rounded-lg border px-1 py-1 text-left transition-[transform,box-shadow,border-color,background-color] duration-200 hover:-translate-y-0.5 hover:border-indigo-400 hover:shadow-sm sm:min-h-[96px] sm:px-2 sm:py-1.5",
        r?.tone === "good" && "border-emerald-200 bg-emerald-50 dark:border-emerald-900 dark:bg-emerald-950/40",
        r?.tone === "warn" && "border-amber-200 bg-amber-50 dark:border-amber-900 dark:bg-amber-950/40",
        r?.tone === "calm" && "bg-muted/50",
        isToday && "border-2 border-indigo-600 dark:border-indigo-400",
        on && "ring-2 ring-indigo-600",
      )}
    >
      <span className="flex w-full items-center justify-between gap-0.5">
        <span className={cn("text-[13px] font-semibold", isToday && "rounded-full bg-indigo-600 px-1.5 text-white")}>{Number(d.key.slice(8, 10))}</span>
        {ui ? <ui.icon className="h-4 w-4 shrink-0 text-indigo-600 dark:text-indigo-300" aria-hidden /> : ask ? <span className="grid h-[18px] w-[18px] place-items-center rounded-full bg-indigo-600 text-xs font-bold text-white" aria-hidden>?</span> : null}
      </span>
      {d.actual != null ? (
        <span className="mt-auto flex w-full items-baseline text-[13px] font-bold leading-tight tabular-nums max-sm:flex-col sm:text-[17px]">
          {r ? <span aria-hidden className={cn("text-xs leading-none sm:mr-1 sm:text-[13px]", r.tone === "good" ? "text-emerald-700 dark:text-emerald-400" : r.tone === "warn" ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground")}>{r.sign}</span> : null}
          <span className="max-sm:-tracking-tight">{n0(d.actual)}</span>
        </span>
      ) : (
        <span className="mt-auto" />
      )}
      <span className="w-full truncate text-xs leading-tight tabular-nums text-violet-700 dark:text-violet-300 sm:text-[13px]">
        <span className="max-sm:hidden">prévu </span>
        {n0(d.expected)}
      </span>
      {ui ? <span className="mt-0.5 w-full truncate text-xs font-medium text-indigo-700 dark:text-indigo-300 max-sm:hidden">{ui.short}</span> : null}
    </button>
  );
}

function Legend({ f, waiting, past }: { f: MonthForecast; waiting: Set<string>; past: boolean }) {
  const used = [...new Map(f.labels.map((l) => [labelUi(l).short, labelUi(l)])).values()];
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1.5 px-1 text-[13px] text-muted-foreground sm:px-0">
      {!f.period.isFuture ? (
        <>
          <span><b className="text-foreground">Gras</b> = réel</span>
          <span><b className="text-violet-700 dark:text-violet-300">Violet</b> = prévu</span>
          <span><b className="text-emerald-700 dark:text-emerald-400">▲</b> mieux que prévu</span>
          <span><b className="text-amber-700 dark:text-amber-400">▼</b> moins que prévu</span>
          <span><b>=</b> comme prévu</span>
        </>
      ) : (
        <span><b className="text-violet-700 dark:text-violet-300">Violet</b> = prévu</span>
      )}
      {f.days.some((d) => waiting.has(d.key) && !labelsOf(f.labels, d.key).length) ? <span><b className="text-indigo-700 dark:text-indigo-300">?</b> à expliquer</span> : null}
      {used.map((u) => (
        <span key={u.short} className="inline-flex items-center gap-1"><u.icon className="h-4 w-4 text-indigo-600 dark:text-indigo-300" aria-hidden /> {u.short}</span>
      ))}
      {!used.length && !past ? <span>Étiquettes possibles : {DAY_LABELS.map((x) => x.short.toLowerCase()).join(", ")}</span> : null}
    </div>
  );
}

// ---------- « Ce que ça veut dire » ----------

type Target = NonNullable<Awaited<ReturnType<typeof analyticsApi.performanceOverview>>["target"]>;

/** Facts and sums only: what is on track, what is missing, which days ahead are strong or calm. */
function Meaning({ f, real, fixed, target, today, onPick }: { f: MonthForecast; real: number; fixed: number; target: Target | null; today: string; onPick: (key: string) => void }) {
  const { isCurrent, isFuture } = f.period;
  const t = f.toDate;
  const ahead = f.days.filter((d) => d.key > today && !d.complete);
  const what = (d: ForecastDay) => d.withLabel ?? d.expected;
  const sorted = [...ahead].sort((a, b) => what(b) - what(a));
  const strong = sorted.slice(0, 2).sort((a, b) => a.key.localeCompare(b.key));
  const calm = sorted.length > 3 ? sorted.slice(-2).sort((a, b) => a.key.localeCompare(b.key)) : [];
  const special = f.labels.filter((l) => l.end > today);
  const perDayAhead = ahead.length ? ahead.reduce((a, d) => a + what(d), 0) / ahead.length : null;
  const dayLink = (d: ForecastDay) => (
    <button key={d.key} type="button" onClick={() => onPick(d.key)} className="rounded-lg border bg-background px-3 text-sm font-medium transition-colors duration-200 hover:border-indigo-400 sm:min-h-9">
      {cap(dayWord(d.key, "EEE d"))} <span className="tabular-nums text-violet-700 dark:text-violet-300">{money(what(d))}</span>
    </button>
  );

  const items: Array<{ key: string; title: string; body: ReactNode }> = [];
  if (t) {
    items.push({
      key: "days",
      title: "Passes et café",
      body: (
        <>
          {plural0(t.days)} ont fait <b>{money(t.actual)}</b>. On attendait {money(t.expected)} : {gapWords(t.gap)}.
        </>
      ),
    });
    items.push({
      key: "abos",
      title: "Abonnements",
      body: (
        <>
          <b>{money(t.subscriptions.actual)}</b> encaissés. On en {isCurrent ? "attend" : "attendait"} {money(t.subscriptions.expected)} sur tout le mois.
        </>
      ),
    });
  }
  if (target) {
    items.push({
      key: "target",
      title: "Votre objectif",
      body: isCurrent ? (
        real >= target.revenue ? (
          <>Les {money(target.revenue)} sont atteints.</>
        ) : (
          <>
            Il manque <b>{money(target.remaining)}</b> pour arriver à {money(target.revenue)}
            {target.neededPerDay != null ? <>, soit <b>{money(target.neededPerDay)} par jour</b></> : null}.
            {perDayAhead != null ? ` Un jour moyen d’ici la fin du mois est prévu à ${money(perDayAhead)}, sans les abonnements.` : ""}
          </>
        )
      ) : isFuture ? (
        <>But : {money(target.revenue)}. Le prévu est {fixed >= target.revenue ? `${money(fixed - target.revenue)} au-dessus` : `${money(target.revenue - fixed)} en dessous`}.</>
      ) : (
        <>{real >= target.revenue ? `Atteint : ${money(real - target.revenue)} de plus que ${money(target.revenue)}.` : `Il a manqué ${money(target.revenue - real)} pour arriver à ${money(target.revenue)}.`}</>
      ),
    });
  }

  return (
    <Card className="shadow-none">
      <CardContent className="space-y-3 p-4 sm:p-5">
        <h2 className="text-base font-semibold">Ce que ça veut dire</h2>
        <ul className="space-y-3 text-[15px] leading-snug">
          {items.map((i) => (
            <li key={i.key}>
              <span className="block text-[13px] font-semibold text-muted-foreground">{i.title}</span>
              {i.body}
            </li>
          ))}
          {!target ? (
            <li>
              <span className="block text-[13px] font-semibold text-muted-foreground">Votre objectif</span>
              Pas encore fixé. <Link href="/finance" className="font-medium text-indigo-700 underline-offset-2 hover:underline dark:text-indigo-300">Le fixer dans la vue d’ensemble</Link>
            </li>
          ) : null}
          {strong.length ? (
            <li>
              <span className="mb-1.5 block text-[13px] font-semibold text-muted-foreground">Les jours forts à venir</span>
              <span className="flex flex-wrap gap-1.5">{strong.map(dayLink)}</span>
            </li>
          ) : null}
          {calm.length ? (
            <li>
              <span className="mb-1.5 block text-[13px] font-semibold text-muted-foreground">Les jours calmes à venir</span>
              <span className="flex flex-wrap gap-1.5">{calm.map(dayLink)}</span>
            </li>
          ) : null}
          {special.length ? (
            <li>
              <span className="block text-[13px] font-semibold text-muted-foreground">Jours spéciaux à venir</span>
              {special.map((l) => (
                <span key={l.id} className="block">
                  {l.days > 1 ? `Du ${short(l.start)} au ${short(l.end)}` : cap(dayWord(l.start, "EEEE d MMM"))} : {labelText(l)}, {effectText(l)}.
                </span>
              ))}
            </li>
          ) : null}
        </ul>
      </CardContent>
    </Card>
  );
}
const plural0 = (n: number) => (n > 1 ? `Les ${n} jours finis` : "Le premier jour fini");
const gapWords = (gap: number) => (Math.abs(gap) < 1 ? "comme prévu" : gap > 0 ? `${money(gap)} de plus` : `${money(-gap)} de moins`);

// ---------- where the prévu comes from (folded) ----------

function Origin({ f, real }: { f: MonthForecast; real: number }) {
  const [term, setTerm] = useState<Term | null>(null);
  const t = f.toDate;
  const ev = f.events;
  const fixed = f.projectedAll.fixed;
  const terms: Array<{ key: Term; value: number; label: string }> = [
    { key: "normal", value: f.expected.variable - f.expected.periodsEffect, label: "jours normaux" },
    { key: "calendar", value: f.expected.periodsEffect, label: "jours spéciaux" },
    { key: "abos", value: f.expected.subscriptions, label: "abonnements" },
    { key: "events", value: ev.projected, label: "événements" },
  ];
  const monthTypes = new Set(f.days.map((d) => d.period?.type));
  const effects = f.calendar.effects.filter((e) => monthTypes.has(e.type));
  const open = terms.find((x) => x.key === term);
  return (
    <>
      <div className="space-y-2">
        <p className="text-sm text-muted-foreground">Touchez un chiffre pour voir le calcul.</p>
        <div className="flex flex-wrap items-center gap-2 text-base">
          <b className="text-xl text-violet-700 dark:text-violet-300">{money(fixed)}</b>
          <span>=</span>
          {terms.map((x, i) => (
            <span key={x.key} className="flex items-center gap-2">
              <button type="button" onClick={() => setTerm(x.key)} className="flex min-h-[52px] flex-col items-start justify-center rounded-lg border bg-muted/30 px-3 py-1.5 text-left transition-colors duration-200 hover:bg-muted">
                <b className="tabular-nums">{x.key === "calendar" ? signed(x.value) : n0(x.value)}</b>
                <span className="text-[13px] text-muted-foreground">{x.label}</span>
              </button>
              {i < terms.length - 1 ? <span className="text-muted-foreground">+</span> : null}
            </span>
          ))}
        </div>
      </div>
      <div className="grid gap-x-8 gap-y-4 lg:grid-cols-2">
        <div>
          <Row a="Le mois devrait tomber entre" b={`${n0(f.expected.low + ev.projected)} et ${money(f.expected.high + ev.projected)}`} />
          {f.versusPrevious ? <Row a={`${cap(f.period.previousLabel)} avait fait`} b={money(f.versusPrevious.previousTotal + ev.previousMonth)} /> : null}
          {t ? <Row a={`Tout encaissé, jours finis${f.days[t.days - 1] ? ` (au ${short(f.days[t.days - 1].key)})` : ""}`} b={money(t.actual + t.subscriptions.actual + ev.paid)} /> : null}
          {t && f.period.isCurrent ? <Row a="Le prévu à cette date, avec les abonnements de tout le mois" b={money(t.expected + t.subscriptions.expected)} /> : null}
          {f.period.isCurrent ? <Row a="Si ça continue (bouge chaque soir)" b={money(f.projectedAll.pace)} /> : null}
          {!f.period.isFuture ? <Row a="Encaissé, aujourd’hui compris" b={money(real)} /> : null}
        </div>
        <div>
          <h3 className="font-semibold">Les jours spéciaux dans ce prévu</h3>
          {effects.length ? (
            effects.map((e) => <Row key={e.type} a={`${e.label}, la moitié de l’effet mesuré`} b={pct(e.factor)} />)
          ) : (
            <p className="py-2 text-[15px] text-muted-foreground">Aucun effet mesuré n’entre dans ce mois.</p>
          )}
          <Link href="/directeur?contexte=1" className="mt-1 inline-flex min-h-11 items-center text-sm font-semibold text-indigo-700 underline-offset-2 hover:underline dark:text-indigo-300">
            Voir tout le calendrier <ArrowRight className="ml-1 h-4 w-4" />
          </Link>
        </div>
      </div>
      <Dialog open={term != null} onOpenChange={(o) => !o && setTerm(null)}>
        <DialogContent phoneSheet className="fin max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{open ? `${cap(open.label)} : ${money(open.value)}` : ""}</DialogTitle>
          </DialogHeader>
          {term ? <TermInfo f={f} term={term} /> : null}
        </DialogContent>
      </Dialog>
    </>
  );
}

function Row({ a, b }: { a: string; b: string }) {
  return (
    <div className="flex gap-3 border-b py-2 text-[15px] last:border-b-0">
      <span className="flex-1">{a}</span>
      <b className="whitespace-nowrap tabular-nums">{b}</b>
    </div>
  );
}

function TermInfo({ f, term }: { f: MonthForecast; term: Term }) {
  const s = f.subscriptions;
  if (term === "normal") {
    return (
      <div className="text-[15px]">
        {[1, 2, 3, 4, 5, 6, 0].map((w) => {
          const p = f.perWeekday.find((x) => x.weekday === w);
          const count = f.days.filter((d) => d.weekday === w).length;
          return <Row key={w} a={`${WEEK_LABEL[w]} : ${count} ce mois, moyenne de ${p?.samples ?? 0} jour${(p?.samples ?? 0) > 1 ? "s" : ""}`} b={`${n0((p?.revenueVisits ?? 0) + (p?.products ?? 0))} DT`} />;
        })}
        <p className="mt-3 text-sm text-muted-foreground">
          Jour normal = moyenne du même jour de semaine, sans les jours spéciaux, du {short(f.period.base.from)} au {short(f.period.base.to)} ({f.period.base.days} jours).
        </p>
      </div>
    );
  }
  if (term === "calendar") {
    return (
      <div className="text-[15px]">
        {f.periods.length ? (
          f.periods.map((p) => <Row key={`${p.label}-${p.from}`} a={`${p.label} (${p.days > 1 ? `${p.from.slice(8)} au ${p.to.slice(8)}` : `le ${p.from.slice(8)}`}) · ${p.known ? pct(p.factor) : "pas encore mesuré"}`} b={`${signed(p.effect)} DT`} />)
        ) : (
          <p className="text-muted-foreground">Aucun jour spécial connu avant le 1er.</p>
        )}
        <p className="mt-3 text-sm text-muted-foreground">Chaque sorte de jour spécial est mesurée sur vos jours passés. Le prévu n’en garde que la moitié, par prudence. Pas encore mesuré = comme un jour normal.</p>
      </div>
    );
  }
  if (term === "abos") {
    return (
      <div className="text-[15px]">
        <Row a="Finissent ce mois" b={`${s.endingCount} · ${n0(s.endingValue)} DT`} />
        <Row a="Part qui renouvelle d’habitude" b={s.renewalRatePct != null ? `${s.renewalRatePct} %` : "40 %"} />
        <Row a="Nouveaux, comme ces dernières semaines" b={`${n0(s.newPace)} DT`} />
      </div>
    );
  }
  return (
    <div className="text-[15px]">
      <Row a="Places payées" b={`${n0(f.events.paid)} DT`} />
      <Row a="Places réservées à venir" b={`${n0(f.events.upcoming)} DT`} />
      <p className="mt-3 text-sm text-muted-foreground">Un événement payant ajouté plus tard s’ajoute au prévu : c’est la seule chose qui peut le changer.</p>
    </div>
  );
}

function MethodInfo({ f }: { f: MonthForecast }) {
  return (
    <div className="text-[15px]">
      <Row a="1. Jours normaux : la moyenne du même jour de semaine, 6 dernières semaines" b={`${n0(f.expected.variable - f.expected.periodsEffect)} DT`} />
      <Row a="2. Jours spéciaux : la moitié de l’effet déjà mesuré" b={`${signed(f.expected.periodsEffect)} DT`} />
      <Row a="3. Abonnements : ceux qui renouvellent d’habitude + les nouveaux" b={`${n0(f.expected.subscriptions)} DT`} />
      <Row a="4. Événements payants" b={`${n0(f.events.projected)} DT`} />
      {f.calendar.effects.map((e) => (
        <Row key={e.type} a={`${e.label} : mesuré ${pct(e.measured ?? e.factor)} sur ${e.days} jour${e.days > 1 ? "s" : ""}`} b={`utilisé ${pct(e.factor)}`} />
      ))}
      <Row a="Prévu du mois, calculé avec les jours d’avant le 1er" b={`${n0(f.projectedAll.fixed)} DT`} />
      <p className="mt-3 text-sm text-muted-foreground">
        Le prévu ne bouge plus pendant le mois : il sert de repère pour savoir si vous êtes en avance ou en retard. Seul « Si ça continue » bouge chaque soir.
      </p>
    </div>
  );
}
