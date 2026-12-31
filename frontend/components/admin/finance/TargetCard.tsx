"use client";

import { useState } from "react";
import { format } from "date-fns";
import { fr } from "date-fns/locale";
import { Pencil, Target } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import type { PerformanceOverview } from "@/lib/types";
import { Choice, Pill, money, versus, type Tone } from "./finance-ui";
import { InfoButton, InfoCalc, ProgressBar } from "./InfoModal";

const pct = (v: number | null, goal: number) => (v == null || !(goal > 0) ? "—" : `${Math.round((v / goal) * 100)} %`);

/** What the change is measured against, in words. */
export const comparedTo = (data: PerformanceOverview) => (data.period.comparedTo.mode === "SAME_WEEKDAYS" ? "qu’il y a 4 semaines" : "que le mois d’avant");

/** « Objectif du mois »: one sentence, one bar, one button. The method is behind ⓘ. */
export function TargetCard({ data, onEdit }: { data: PerformanceOverview; onEdit: () => void }) {
  const t = data.target;
  const [basis, setBasis] = useState<"ca" | "net">("ca");
  const { isCurrent, isFuture } = data.period;
  const revenue = data.current?.revenue ?? 0;
  const monthEnd = format(new Date(data.period.year, data.period.month, 0), "d MMMM", { locale: fr });
  const change = data.current && !isFuture ? versus(data.deltas?.revenue, comparedTo(data)) : null;

  if (!t) {
    return (
      <Card className="shadow-none">
        <CardContent className="flex flex-wrap items-center justify-between gap-4 p-4 sm:p-5">
          <div className="flex min-w-0 flex-[1_1_260px] items-center gap-3">
            <Target className="h-8 w-8 shrink-0 text-indigo-500" aria-hidden />
            <div>
              <p className="text-lg font-medium leading-snug">
                {isFuture ? "Pas encore d’objectif pour ce mois." : <><b>{money(revenue)}</b> encaissés{isCurrent ? " depuis le 1er" : ""}.</>}
              </p>
              <p className="text-sm text-muted-foreground">
                {change ? `${change.text.replace(/^./, (c) => c.toUpperCase())}. ` : ""}Fixez un objectif : la page dira chaque jour si vous êtes en avance ou en retard.
              </p>
            </div>
          </div>
          <Button className="min-h-11 max-sm:w-full" onClick={onEdit}>
            Fixer un objectif
          </Button>
        </CardContent>
      </Card>
    );
  }

  const onNet = basis === "net";
  const net = t.net;
  const now = onNet ? (net?.now ?? data.current?.net ?? 0) : revenue;
  const goal = onNet ? (net?.revenue ?? 0) : t.revenue;
  const should = onNet ? (net?.expectedByNow ?? 0) : t.expectedByNow;
  const gap = onNet ? (net?.gap ?? 0) : t.gap;
  const toCollect = onNet ? (net?.remaining ?? 0) : t.remaining;
  const perDay = onNet ? (net?.neededPerDay ?? null) : t.neededPerDay;
  const projected = onNet ? (net?.projected ?? null) : data.projected;
  const noNet = onNet && !net;
  const reached = goal > 0 && now >= goal;

  const status: { tone: Tone; text: string } | null = noNet || isFuture
    ? null
    : reached
      ? { tone: "good", text: "Objectif atteint" }
      : !isCurrent
        ? { tone: "warn", text: `Il a manqué ${money(goal - now)}` }
        : Math.abs(gap) < Math.max(1, goal * 0.01)
          ? { tone: "good", text: "Juste à l’heure" }
          : gap > 0
            ? { tone: "good", text: `En avance de ${money(gap)}` }
            : { tone: "warn", text: `En retard de ${money(-gap)}` };

  return (
    <Card className="shadow-none">
      <CardContent className="space-y-4 p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <div className="flex items-center gap-2">
            <h2 className="text-base font-semibold">Objectif du mois</h2>
            <InfoButton title="Comment lire l’objectif">
              <p>
                <b>Argent encaissé</b> = passes + café + abonnements + événements payés. <b>Bénéfice</b> = argent encaissé − dépenses.
              </p>
              {!noNet && !isFuture ? (
                <InfoCalc>
                  Fait : {money(now)} sur {money(goal)} = {pct(now, goal)}
                  {isCurrent ? (
                    <>
                      <br />
                      Il faudrait en être à {money(should)} aujourd’hui = {pct(should, goal)}
                      <br />
                      {onNet ? "Bénéfice prévu à la fin du mois" : "Prévu à la fin du mois"} : {money(projected)} = {pct(projected, goal)} de l’objectif
                    </>
                  ) : null}
                </InfoCalc>
              ) : null}
              <p>
                « Où il faudrait être aujourd’hui » {t.pacedByWeekday ? "tient compte des jours de semaine : un samedi pèse plus qu’un mardi calme." : "avance du même montant chaque jour."}
              </p>
              {onNet && net ? <p>Dépenses attendues ce mois : {money(net.expensesExpected)}. Celles qui restent à payer s’ajoutent à ce qu’il faut encore encaisser.</p> : null}
              {t.inherited && t.fromMonth ? <p>Objectif repris de {format(new Date(t.fromMonth.year, t.fromMonth.month - 1, 1), "MMMM yyyy", { locale: fr })} : il reste valable tant que vous ne le changez pas.</p> : null}
              <p>L’objectif est votre choix. Le prévu, lui, est calculé avec vos jours passés : les deux sont séparés.</p>
            </InfoButton>
          </div>
          <Choice label="Objectif sur" value={basis} onChange={setBasis} options={[["ca", "Argent encaissé"], ["net", "Bénéfice"]]} className="max-sm:w-full" />
        </div>

        <div key={basis} className="space-y-4 duration-300 animate-in fade-in-0">
          {noNet ? (
            <p className="text-lg leading-snug">
              Bénéfice du mois : <b className="tabular-nums">{money(data.current?.net ?? 0)}</b>. Pas encore d’objectif de bénéfice.
            </p>
          ) : isFuture ? (
            <p className="text-lg leading-snug">
              But : <b className="tabular-nums">{money(goal)}</b>. Le mois n’a pas commencé.
            </p>
          ) : (
            <>
              <p className="text-lg leading-snug sm:text-xl">
                <b className="tabular-nums">{money(now)}</b> sur <b className="tabular-nums">{money(goal)}</b>.{" "}
                {reached ? (
                  now - goal >= 1 ? `C’est ${money(now - goal)} de plus que l’objectif.` : ""
                ) : isCurrent ? (
                  <>
                    {onNet ? "Il faut encore encaisser" : "Il reste"} <b className="tabular-nums">{money(toCollect)}</b>
                    {perDay != null ? (
                      <>
                        , soit <b className="tabular-nums">{money(perDay)} par jour</b> jusqu’au {monthEnd}
                      </>
                    ) : null}
                    .
                  </>
                ) : null}
              </p>
              <div>
                <ProgressBar value={Math.max(0, now)} max={goal} marker={isCurrent && !reached ? Math.max(0, should) : null} tone={reached ? "good" : "primary"} label={`${pct(now, goal)} de l’objectif`} />
                {isCurrent && !reached ? (
                  <p className="mt-2 flex items-center gap-1.5 text-[13px] text-muted-foreground">
                    <span className="inline-block h-3.5 w-0.5 rounded bg-foreground/70" aria-hidden /> où il faudrait être aujourd’hui
                  </p>
                ) : null}
              </div>
            </>
          )}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            {status ? <Pill tone={status.tone}>{status.text}</Pill> : null}
            {change && !onNet ? <span className="text-sm text-muted-foreground">{change.text.replace(/^./, (c) => c.toUpperCase())}.</span> : null}
            <Button variant="outline" size="sm" className="ml-auto min-h-10 max-sm:w-full" onClick={onEdit}>
              <Pencil className="mr-1.5 h-4 w-4" />
              {noNet ? "Fixer un objectif de bénéfice" : "Changer l’objectif"}
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
