"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { analyticsApi } from "@/lib/api/resources";
import type { ForecastScores as Scores } from "@/lib/types";
import { cn } from "@/lib/utils";
import { InfoButton } from "./InfoModal";
import { Pill, money } from "./finance-ui";

type Month = Scores["months"][number];
const FROM: Record<Month["lines"][number]["key"], string> = { passes: "des passes", cafe: "du café", abos: "des abonnements", events: "des événements" };

/** The gap between the two numbers as they are written, so the subtraction reads right. */
const gap = (x: { expected: number; actual: number }) => Math.round(x.actual) - Math.round(x.expected);
const gapWords = (d: number) => (d === 0 ? "comme prévu" : d > 0 ? `▲ ${money(d)} de plus` : `▼ ${money(-d)} de moins`);
const tone = (m: Month) => (m.diffPct == null || Math.abs(m.diffPct) < 5 ? "calm" : m.diff > 0 ? "good" : "warn");

/** Was the prévu right? The finished months, prévu next to réel, each opening on its parts. */
export function ForecastScores() {
  const q = useQuery({ queryKey: ["performance", "forecast", "scores"], queryFn: () => analyticsApi.performanceForecastScores(), staleTime: 5 * 60_000 });
  const [open, setOpen] = useState<string | null>(null);

  if (q.isPending) return <Skeleton className="h-40 rounded-xl" />;
  if (q.isError) {
    return (
      <div className="flex flex-wrap items-center gap-3 text-[15px]">
        <span>Impossible de comparer les mois : {q.error.message}</span>
        <Button variant="outline" className="min-h-11" onClick={() => q.refetch()}>Réessayer</Button>
      </div>
    );
  }
  const { months, summary: s } = q.data;
  if (!months.length) return <p className="text-[15px] text-muted-foreground">Pas encore de mois fini à comparer.</p>;

  const side = s.months >= 3 && s.above === s.months ? "Il était toujours trop bas." : s.months >= 3 && s.below === s.months ? "Il était toujours trop haut." : null;
  return (
    <div className="space-y-3 duration-300 animate-in fade-in-0">
      <div className="flex items-start justify-between gap-2">
        <p className="text-[17px] leading-snug">
          {s.months === 1 ? "Sur le dernier mois fini" : `Sur les ${s.months} derniers mois finis`}, le prévu s’est trompé de <b>{Math.round(s.missPct ?? 0)}&nbsp;%</b>
          {s.months > 1 ? " en moyenne" : ""}. {side ? <b>{side} </b> : null}
          {s.weakest ? <>L’écart vient surtout <b>{FROM[s.weakest.key]}</b>.</> : null}
        </p>
        <InfoButton title="Comment on compare">
          <p>Le prévu de chaque mois est recalculé comme il l’aurait été le 1er, avec les ventes d’avant ce jour et la méthode d’aujourd’hui.</p>
          <p>L’erreur moyenne compte autant un mois trop haut qu’un mois trop bas : ils ne s’annulent pas.</p>
          <p>Les étiquettes ajoutées après un mois ne changent pas son prévu.</p>
        </InfoButton>
      </div>
      <div className="divide-y rounded-xl border">
        {months.map((m) => {
          const key = `${m.year}-${m.month}`;
          const on = open === key;
          return (
            <div key={key}>
              <button
                type="button"
                aria-expanded={on}
                onClick={() => setOpen(on ? null : key)}
                className="flex min-h-[56px] w-full items-center gap-3 px-3 py-2.5 text-left transition-colors duration-200 hover:bg-muted/50 sm:px-4"
              >
                <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-6 gap-y-1">
                  <b className="w-full first-letter:uppercase sm:w-40">{m.label}</b>
                  <span className="text-[15px] tabular-nums sm:w-32">prévu <b className="text-violet-700 dark:text-violet-300">{money(m.expected)}</b></span>
                  <span className="text-[15px] tabular-nums sm:w-32">réel <b>{money(m.actual)}</b></span>
                  <Pill tone={tone(m)}>
                    {gapWords(gap(m))}
                    {m.diffPct != null && Math.round(Math.abs(m.diffPct)) > 0 ? ` (${Math.round(Math.abs(m.diffPct))}\u00a0%)` : ""}
                  </Pill>
                </span>
                <ChevronDown className={cn("h-5 w-5 shrink-0 text-muted-foreground transition-transform duration-300", on && "rotate-180")} />
              </button>
              <div className={cn("grid transition-[grid-template-rows,visibility] duration-300 ease-out", on ? "visible grid-rows-[1fr]" : "invisible grid-rows-[0fr]")}>
                <div className="min-h-0 overflow-hidden">
                  <div className="space-y-2 bg-muted/30 px-3 py-3 sm:px-4">
                    {m.lines.map((l) => (
                      <div key={l.key} className="flex flex-wrap items-baseline gap-x-6 text-[15px] tabular-nums">
                        <span className="w-full font-medium sm:w-40">{l.label}</span>
                        <span className="sm:w-32">prévu {money(l.expected)}</span>
                        <span className="sm:w-32">réel {money(l.actual)}</span>
                        <span className="text-muted-foreground">{gapWords(gap(l))}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
