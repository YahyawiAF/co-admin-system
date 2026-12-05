"use client";

import { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import { fr } from "date-fns/locale";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { analyticsApi } from "@/lib/api/resources";
import type { ForecastDay, MonthForecast } from "@/lib/types";
import { InfoButton } from "./InfoModal";

const n0 = (n: number) => Math.round(n).toLocaleString("fr-FR");
const signed = (n: number) => `${n >= 0 ? "+" : "−"}${n0(Math.abs(n))}`;
const pct = (factor: number) => `${factor >= 1 ? "+" : "−"}${Math.round(Math.abs(factor - 1) * 100)} %`;
const dayName = (key: string) => format(new Date(`${key}T12:00:00`), "EEEE d MMM", { locale: fr });
const WEEK_LABEL = ["Dim", "Lun", "Mar", "Mer", "Jeu", "Ven", "Sam"];

type Term = "normal" | "calendar" | "abos" | "events";
/** Calendar effects shown in plain words; the day before / after an entry stays in the ⓘ window */
const SHORT: Record<string, string> = { vacation: "Révisions / vacances", exams: "Examens", holiday: "Jour férié", ramadan: "Ramadan" };

/** How a day looks on the calendar: normal, busier, calmer or never measured. */
function dayLook(d: ForecastDay) {
  if (!d.period) return { tone: "normal" as const, label: "Jour normal" };
  if (!d.period.known) return { tone: "unknown" as const, label: `${d.period.label} · jamais mesuré (×1)` };
  if (d.period.factor > 1.02) return { tone: "busy" as const, label: `${d.period.label} · ${pct(d.period.factor)}` };
  if (d.period.factor < 0.98) return { tone: "calm" as const, label: `${d.period.label} · ${pct(d.period.factor)}` };
  return { tone: "normal" as const, label: `${d.period.label} · comme un jour normal` };
}
const TONE = {
  normal: "border-border bg-background",
  busy: "border-violet-300 bg-violet-50 dark:border-violet-800 dark:bg-violet-950/40",
  calm: "border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/40",
  unknown: "border-slate-300 bg-slate-100 dark:border-slate-700 dark:bg-slate-900",
};
const LEGEND = [
  ["normal", "Jour normal"],
  ["busy", "Plus de monde (mesuré)"],
  ["calm", "Plus calme (mesuré)"],
  ["unknown", "Jamais mesuré (×1)"],
] as const;

/**
 * « Prévu fixe »: one prévu computed on the 1st that does not move, the real
 * money next to what it expected by now, and a small « si ça continue » line.
 */
export function FixedForecastCard({ f, year, month }: { f: MonthForecast; year: number; month: number }) {
  const ov = useQuery({
    queryKey: ["performance", "overview", year, month],
    queryFn: () => analyticsApi.performanceOverview(year, month),
  });
  const [term, setTerm] = useState<Term | null>(null);
  const t = f.toDate;
  const [picked, setPicked] = useState<string | null>(null);

  const closed = !f.period.isCurrent && !f.period.isFuture;
  const ev = f.events;
  const fixed = f.projectedAll.fixed;
  const low = f.expected.low + ev.projected;
  const high = f.expected.high + ev.projected;
  const prevTotal = f.versusPrevious ? f.versusPrevious.previousTotal + ev.previousMonth : null;
  const real = t ? t.actual + t.subscriptions.actual + ev.paid : 0;
  const expectedNow = t ? t.expected + t.subscriptions.expected : 0;
  const gap = real - expectedNow;
  const target = ov.data?.target?.revenue ?? null;
  const lastKey = t ? f.days[t.days - 1]?.key : null;
  const monthName = f.period.label.split(" ")[0] ?? "";
  const ofMonth = /^[aeiouyéèêàâîôûh]/i.test(monthName) ? `d’${monthName}` : `de ${monthName}`;

  const normal = f.expected.variable - f.expected.periodsEffect;
  const terms: Array<{ key: Term; value: number; label: string }> = [
    { key: "normal", value: normal, label: "jours normaux" },
    { key: "calendar", value: f.expected.periodsEffect, label: "effet du calendrier" },
    { key: "abos", value: f.expected.subscriptions, label: "abonnements" },
    { key: "events", value: ev.projected, label: "événements" },
  ];

  const monthTypes = new Set(f.days.map((d) => d.period?.type));
  const effects = f.calendar.effects.filter((e) => SHORT[e.type] && monthTypes.has(e.type));

  // Calendar grid, Monday first
  const offset = f.days.length ? (f.days[0].weekday + 6) % 7 : 0;
  const sel = f.days.find((d) => d.key === picked) ?? (lastKey ? f.days.find((d) => d.key === lastKey) : f.days[0]);
  const selLook = sel ? dayLook(sel) : null;

  return (
    <Card className="overflow-hidden shadow-none motion-safe:animate-in motion-safe:fade-in motion-safe:duration-300">
      <header className="flex min-h-[46px] flex-wrap items-center gap-2.5 border-b px-4 py-1.5">
        <h2 className="text-[18px] font-semibold">{closed ? `Prévu et réel ${ofMonth}` : `Prévision de fin ${ofMonth}`}</h2>
        <span className="rounded-full bg-violet-50 px-2.5 py-0.5 text-[14px] font-semibold text-violet-700 dark:bg-violet-950/50 dark:text-violet-300">
          Fixé le 1er · ne bouge plus
        </span>
        {t ? (
          <span
            className={cn(
              "rounded-full px-2.5 py-0.5 text-[14px] font-semibold",
              gap >= 0 ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300" : "bg-amber-50 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300",
            )}
          >
            {gap >= 0 ? (closed ? "Au-dessus du prévu" : "En avance") : closed ? "En dessous du prévu" : "En retard"} · {signed(gap)} DT
            {expectedNow > 0 ? ` (${signed((gap / expectedNow) * 100)} %)` : ""}
          </span>
        ) : null}
        <span className="ml-auto">
          <InfoButton title="Comment le prévu est calculé" wide>
            <MethodInfo f={f} />
          </InfoButton>
        </span>
      </header>

      {/* The three answers */}
      <div className="grid grid-cols-1 border-b sm:grid-cols-3">
        <div className="border-b p-4 sm:border-b-0 sm:border-r">
          <div className="text-[15px] text-muted-foreground">Prévu du mois</div>
          <div className="mt-1 text-[30px] font-bold tabular-nums text-violet-700 dark:text-violet-300">{n0(fixed)} DT</div>
          <div className="mt-1 text-[14px] text-muted-foreground">
            entre {n0(low)} et {n0(high)}
            {prevTotal != null ? ` · ${f.period.previousLabel} ${n0(prevTotal)}` : ""}
          </div>
        </div>
        <div className="border-b p-4 sm:border-b-0 sm:border-r">
          <div className="text-[15px] text-muted-foreground">{lastKey ? `Réel au ${dayName(lastKey)}` : "Réel"}</div>
          <div className="mt-1 text-[30px] font-bold tabular-nums text-emerald-700 dark:text-emerald-400">{n0(real)} DT</div>
          <div className="mt-1 text-[14px] text-muted-foreground">{t ? `le prévu attendait ${n0(expectedNow)} DT à cette date` : "le mois n’a pas commencé"}</div>
        </div>
        <div className="bg-muted/30 p-4">
          <div className="text-[15px] text-muted-foreground">{closed ? "Fin du mois" : "Si ça continue comme ça"}</div>
          <div className="mt-2 text-[22px] font-semibold tabular-nums text-muted-foreground">
            {closed ? `${n0(real)} DT` : t ? `≈ ${n0(f.projectedAll.pace)} DT` : "—"}
          </div>
          <div className="mt-1 text-[14px] text-muted-foreground">{closed ? "les vrais chiffres" : "bouge chaque soir · au plus ±30 % sur les jours qui restent"}</div>
        </div>
      </div>

      {/* Target, kept apart from the prévu */}
      {target ? (
        <div className="flex flex-col gap-2 border-b px-4 py-3">
          <div className="flex flex-wrap items-center gap-2 text-[16px]">
            <b>Objectif {n0(target)} DT</b>
            <span className="rounded-full bg-muted px-2 py-0.5 text-[13px] font-semibold text-muted-foreground">votre choix</span>
            <span className={fixed >= target ? "text-emerald-700 dark:text-emerald-400" : "text-amber-700 dark:text-amber-400"}>
              {fixed >= target ? `Le prévu dépasse l’objectif de ${n0(fixed - target)} DT` : `Le prévu est sous l’objectif de ${n0(target - fixed)} DT`}
            </span>
          </div>
          <div className="relative h-3 rounded-full bg-muted" role="img" aria-label={`Réel ${n0(real)}, prévu ${n0(fixed)}, objectif ${n0(target)}`}>
            <div
              className="absolute inset-y-0 left-0 rounded-full bg-emerald-500 transition-[width] duration-500 ease-out motion-reduce:transition-none"
              style={{ width: `${Math.min(100, (real / Math.max(target, fixed)) * 100)}%` }}
            />
            <div className="absolute -inset-y-1 w-[3px] rounded bg-violet-600" style={{ left: `${Math.min(99.5, (fixed / Math.max(target, fixed)) * 100)}%` }} />
          </div>
          <div className="flex flex-wrap gap-4 text-[14px] text-muted-foreground">
            <span>
              <b className="text-emerald-600">■</b> réel {n0(real)}
            </span>
            <span>
              <b className="text-violet-600">|</b> prévu {n0(fixed)}
            </span>
            <span>fin de barre = {fixed > target ? "prévu" : "objectif"}</span>
          </div>
        </div>
      ) : null}

      {/* Where the prévu comes from */}
      <div className="border-b px-4 py-3">
        <div className="mb-2 text-[16px] font-semibold">
          D’où vient le prévu <span className="font-normal text-muted-foreground">· touchez un chiffre</span>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-[16px]">
          <b className="text-violet-700 dark:text-violet-300">{n0(fixed)}</b>
          <span>=</span>
          {terms.map((x, i) => (
            <span key={x.key} className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setTerm(x.key)}
                className="flex min-h-[44px] flex-col items-start rounded-lg border bg-muted/30 px-3 py-1.5 text-left transition-colors duration-200 hover:bg-muted motion-reduce:transition-none"
              >
                <b className="tabular-nums">{x.key === "calendar" ? signed(x.value) : n0(x.value)}</b>
                <span className="text-[14px] text-muted-foreground">{x.label}</span>
              </button>
              {i < terms.length - 1 ? <span className="text-muted-foreground">+</span> : null}
            </span>
          ))}
        </div>
      </div>

      <div className="flex flex-wrap gap-4 p-4">
        {/* The month day by day */}
        <div className="min-w-0 flex-[999_1_520px]">
          <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="text-[16px] font-semibold">{monthName.replace(/^./, (c) => c.toUpperCase())} jour par jour</span>
            <span className="text-[14px] text-muted-foreground">passes + café</span>
            {LEGEND.map(([k, label]) => (
              <span key={k} className="flex items-center gap-1.5 text-[14px] text-muted-foreground">
                <span className={cn("inline-block h-3 w-3 rounded border", TONE[k])} />
                {label}
              </span>
            ))}
          </div>
          <div className="mb-1 grid grid-cols-7 gap-1.5 text-[13px] text-muted-foreground">
            {[1, 2, 3, 4, 5, 6, 0].map((w) => (
              <span key={w}>{WEEK_LABEL[w]}</span>
            ))}
          </div>
          <div className="grid grid-cols-7 gap-1.5">
            {Array.from({ length: offset }, (_, i) => (
              <span key={`b${i}`} />
            ))}
            {f.days.map((d) => {
              const look = dayLook(d);
              const on = sel?.key === d.key;
              return (
                <button
                  key={d.key}
                  type="button"
                  aria-pressed={on}
                  aria-label={`${dayName(d.key)} · ${look.label}`}
                  onClick={() => setPicked(d.key)}
                  className={cn(
                    "flex min-h-[68px] flex-col items-start gap-0.5 rounded-lg border px-1.5 py-1 text-left transition-[transform,box-shadow] duration-200 hover:-translate-y-0.5 hover:shadow-sm motion-reduce:transition-none motion-reduce:hover:translate-y-0",
                    TONE[look.tone],
                    on && "ring-2 ring-violet-600",
                  )}
                >
                  <b className="text-[14px]">{Number(d.key.slice(8, 10))}</b>
                  <span className={cn("text-[13px] tabular-nums", d.complete ? "font-semibold text-emerald-700 dark:text-emerald-400" : "text-muted-foreground")}>
                    {d.complete ? n0(d.actual ?? 0) : n0(d.expected)}
                  </span>
                </button>
              );
            })}
          </div>
          {sel && selLook ? (
            <div key={sel.key} className="mt-3 rounded-lg bg-violet-50 px-3 py-2 text-[15px] motion-safe:animate-in motion-safe:fade-in motion-safe:duration-200 dark:bg-violet-950/40">
              <b className="capitalize">{dayName(sel.key)}</b> · {selLook.label} · prévu {n0(sel.expected)} DT
              {sel.complete ? ` · réel ${n0(sel.actual ?? 0)} DT (${signed((sel.actual ?? 0) - sel.expected)})` : ""}
            </div>
          ) : null}
        </div>

        {/* Measured effects */}
        <div className="min-w-0 flex-[1_1_280px]">
          <div className="mb-2 flex items-center gap-2">
            <span className="text-[16px] font-semibold">Effets du calendrier</span>
            <span className="text-muted-foreground">utilisé dans le prévu</span>
          </div>
          {effects.length ? (
            <ul className="flex flex-col gap-2 text-[16px]">
              {effects.map((e) => (
                <li key={e.type} className="flex items-baseline justify-between gap-3">
                  <span>{SHORT[e.type]}</span>
                  <b className={e.factor >= 1 ? "text-violet-700 dark:text-violet-300" : "text-amber-700 dark:text-amber-400"}>{pct(e.factor)}</b>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-[16px] text-muted-foreground">Aucun jour spécial ce mois.</p>
          )}
          <Link href="/directeur?contexte=1" className="mt-3 inline-block text-[15px] font-semibold text-indigo-600 underline-offset-2 hover:underline">
            Corriger le calendrier
          </Link>
        </div>
      </div>

      <Dialog open={term != null} onOpenChange={(o) => !o && setTerm(null)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{term ? `${terms.find((x) => x.key === term)?.label.replace(/^./, (c) => c.toUpperCase())} : ${n0(terms.find((x) => x.key === term)?.value ?? 0)} DT` : ""}</DialogTitle>
          </DialogHeader>
          {term ? <TermInfo f={f} term={term} /> : null}
        </DialogContent>
      </Dialog>
    </Card>
  );
}

function Row({ a, b }: { a: string; b: string }) {
  return (
    <div className="flex gap-3 border-b py-2 text-[16px] last:border-b-0">
      <span className="flex-1">{a}</span>
      <b className="whitespace-nowrap tabular-nums">{b}</b>
    </div>
  );
}

function TermInfo({ f, term }: { f: MonthForecast; term: Term }) {
  const s = f.subscriptions;
  if (term === "normal") {
    return (
      <div className="text-[16px]">
        {[1, 2, 3, 4, 5, 6, 0].map((w) => {
          const p = f.perWeekday.find((x) => x.weekday === w);
          const count = f.days.filter((d) => d.weekday === w).length;
          return <Row key={w} a={`${WEEK_LABEL[w]} (×${count} ce mois, ${p?.samples ?? 0} jour${(p?.samples ?? 0) > 1 ? "s" : ""} mesurés)`} b={`${n0((p?.revenueVisits ?? 0) + (p?.products ?? 0))} DT`} />;
        })}
        <p className="mt-3 text-[15px] text-muted-foreground">
          Jour normal = moyenne par jour de semaine des jours sans examens, révisions ni fériés, du {f.period.base.from} au {f.period.base.to} ({f.period.base.days} jours).
        </p>
      </div>
    );
  }
  if (term === "calendar") {
    return (
      <div className="text-[16px]">
        {f.periods.length ? (
          f.periods.map((p) => <Row key={`${p.label}-${p.from}`} a={`${p.label} (${p.from.slice(8)}–${p.to.slice(8)}, ${p.days} j) · ${p.known ? pct(p.factor) : "jamais mesuré"}`} b={`${signed(p.effect)} DT`} />)
        ) : (
          <p className="text-muted-foreground">Aucune période du calendrier ce mois.</p>
        )}
        <p className="mt-3 text-[15px] text-muted-foreground">Chaque type de période est mesuré sur vos jours passés ; le prévu n’en garde que la moitié, par prudence. Jamais mesuré = ×1.</p>
      </div>
    );
  }
  if (term === "abos") {
    return (
      <div className="text-[16px]">
        <Row a="Finissent ce mois" b={`${s.endingCount} · ${n0(s.endingValue)} DT`} />
        <Row a="Renouvellement" b={s.renewalRatePct != null ? `${s.renewalRatePct} %` : "40 %"} />
        <Row a="Nouveaux au rythme récent" b={`${n0(s.newPace)} DT`} />
      </div>
    );
  }
  return (
    <div className="text-[16px]">
      <Row a="Places payées" b={`${n0(f.events.paid)} DT`} />
      <Row a="Places réservées à venir" b={`${n0(f.events.upcoming)} DT`} />
      <p className="mt-3 text-[15px] text-muted-foreground">Un événement payant ajouté plus tard s’ajoute au prévu.</p>
    </div>
  );
}

function MethodInfo({ f }: { f: MonthForecast }) {
  return (
    <div className="text-[16px]">
      <Row a="1. Jour normal = moyenne par jour de semaine, jours sans examens, révisions ni fériés (6 dernières semaines)" b={`${n0(f.expected.variable - f.expected.periodsEffect)} DT`} />
      <Row a="2. Jours du calendrier × la moitié de l’effet mesuré (jamais mesuré = ×1)" b={`${signed(f.expected.periodsEffect)} DT`} />
      <Row a="3. Abonnements qui finissent × renouvellement + nouveaux au rythme récent" b={`${n0(f.expected.subscriptions)} DT`} />
      <Row a="4. Événements payants" b={`${n0(f.events.projected)} DT`} />
      {f.calendar.effects.map((e) => (
        <Row key={e.type} a={`${e.label} : mesuré ${pct(e.measured ?? e.factor)} sur ${e.days} jour${e.days > 1 ? "s" : ""}`} b={`utilisé ${pct(e.factor)}`} />
      ))}
      <Row a="Prévu, calculé avec les jours d’avant le 1er" b={`${n0(f.projectedAll.fixed)} DT`} />
      <p className="mt-3 text-[15px] text-muted-foreground">
        Le prévu ne bouge plus pendant le mois : il sert de repère pour savoir si vous êtes en avance ou en retard. Seul « Si ça continue » bouge chaque soir.
      </p>
    </div>
  );
}
