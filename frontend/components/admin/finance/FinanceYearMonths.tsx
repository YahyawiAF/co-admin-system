"use client";

import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import type { SchoolYear, SchoolYearMonth } from "@/lib/types";
import { InfoButton, InfoCalc } from "./InfoModal";
import { money, plural } from "./finance-ui";

const GOOD = "text-emerald-700 dark:text-emerald-400";
const BAD = "text-rose-700 dark:text-rose-400";
const IN = "bg-indigo-500";
const IN_PALE = "bg-indigo-200 dark:bg-indigo-900";
const OUT = "bg-amber-500";

function Bar({ value, max, className }: { value: number; max: number; className: string }) {
  return <span className={cn("block h-2.5 rounded-full transition-[width] duration-500", className)} style={{ width: `${Math.max(value > 0 ? 1 : 0, (value / max) * 100)}%` }} />;
}

/** What the month says, in words: also read out loud by a screen reader. */
function words(m: SchoolYearMonth) {
  if (m.state === "FUTURE") {
    if (m.gap) return m.gap === "DATES" ? "pas encore renseigné" : "effet de l’été pas encore connu";
    return `environ ${money(m.expected)} attendus`;
  }
  return `${money(m.revenue)} encaissés, ${m.expenses ? `${money(m.expenses)} dépensés` : "aucune dépense notée"}`;
}

function MonthRow({ m, max, onMonth }: { m: SchoolYearMonth; max: number; onMonth: (key: string, future: boolean) => void }) {
  const future = m.state === "FUTURE";
  const net = m.net ?? 0;
  const rentPaid = !!m.rent && m.rentPaid >= m.rent - 1;
  const rent = !m.rent ? null : rentPaid ? "loyer payé" : m.past ? "loyer à payer" : null;
  return (
    <button
      type="button"
      onClick={() => onMonth(m.key, future)}
      className={cn(
        "group grid w-full grid-cols-[minmax(0,1fr)_auto_20px] items-center gap-x-3 gap-y-1.5 px-2 py-2.5 text-left transition-colors duration-200 hover:bg-muted/60 sm:grid-cols-[112px_minmax(0,1fr)_132px_20px]",
        m.state === "CURRENT" && "bg-muted/50",
      )}
    >
      <span className="text-sm sm:text-[15px]">
        <span className={cn("block font-medium first-letter:uppercase", future && "text-muted-foreground")}>{m.label}</span>
        {m.state === "CURRENT" ? <span className="block text-xs text-muted-foreground">en cours</span> : null}
        {rent ? <span className={cn("block text-xs", rentPaid ? "text-muted-foreground" : cn("font-semibold", BAD))}>{rent}</span> : null}
      </span>
      <span className="col-span-3 row-start-2 min-w-0 space-y-1 sm:col-span-1 sm:row-start-auto">
        {future ? (
          m.gap ? null : <Bar value={m.expected ?? 0} max={max} className={IN_PALE} />
        ) : (
          <>
            <span className="relative block">
              {m.state === "CURRENT" ? <Bar value={m.expected ?? 0} max={max} className={IN_PALE} /> : null}
              <span className={cn("block", m.state === "CURRENT" && "absolute inset-0")}><Bar value={m.revenue ?? 0} max={max} className={IN} /></span>
            </span>
            <Bar value={m.expenses ?? 0} max={max} className={OUT} />
          </>
        )}
        <span className="block text-[13px] text-muted-foreground">
          {words(m)}
          {m.state === "CURRENT" ? ` · environ ${money(m.expected)} attendus à la fin` : ""}
        </span>
      </span>
      <span className={cn("text-right text-[15px] font-semibold tabular-nums", future ? "text-muted-foreground" : net >= 0 ? GOOD : BAD)}>
        {future ? null : net >= 0 ? `${money(net)} gagnés` : `${money(-net)} perdus`}
      </span>
      <ChevronRight className="h-4 w-4 text-muted-foreground transition-transform duration-200 group-hover:translate-x-0.5" aria-hidden />
    </button>
  );
}

/** Twelve months: what came in, what went out, what is left. */
export function FinanceYearMonths({ y, onMonth }: { y: SchoolYear; onMonth: (key: string, future: boolean) => void }) {
  const months = y.months.filter((m) => m.state !== "BEFORE_OPENING");
  const max = Math.max(1, ...months.map((m) => Math.max(m.revenue ?? 0, m.expenses ?? 0, m.expected ?? 0)));
  return (
    <Card className="shadow-none">
      <CardContent className="p-3 sm:p-5">
        <div className="flex items-center gap-2 px-2">
          <h2 className="text-base font-semibold">L’année {y.label}, mois par mois</h2>
          <InfoButton title="Comment lire les mois">
            <p><b>Encaissé</b> : passes, café, abonnements et événements payés dans le mois.</p>
            <p><b>Dépensé</b> : les dépenses qui comptent pour ce mois, même payées avant ou après.</p>
            <InfoCalc>Gagné = encaissé − dépensé</InfoCalc>
            <p><b>Mois en cours</b> : le même prévu que dans Vue d’ensemble. Les dépenses qui manquent encore vont baisser ce qui reste.</p>
            <p>
              <b>Mois à venir</b> : des jours normaux, avec vos examens et vacances du calendrier
              {y.extras.months ? <>, plus {money(y.extras.perMonth)} d’abonnements et d’événements par mois (moyenne {y.extras.months > 1 ? `des ${y.extras.months} derniers mois finis` : "du dernier mois fini"})</> : null}.
            </p>
            <p><b>Juillet et août</b> ne sont pas devinés : il faut des dates dans le calendrier, et un effet déjà mesuré une fois.</p>
          </InfoButton>
        </div>
        <div className="mb-1 mt-1 flex flex-wrap gap-x-4 gap-y-1 px-2 text-[13px] text-muted-foreground">
          <span className="inline-flex items-center gap-1.5"><span className={cn("h-2.5 w-2.5 rounded-sm", IN)} />Encaissé</span>
          <span className="inline-flex items-center gap-1.5"><span className={cn("h-2.5 w-2.5 rounded-sm", OUT)} />Dépensé</span>
          <span className="inline-flex items-center gap-1.5"><span className={cn("h-2.5 w-2.5 rounded-sm", IN_PALE)} />Attendu</span>
          <span>Touchez un mois pour voir le détail.</span>
        </div>
        <div className="divide-y">
          {months.map((m) => <MonthRow key={m.key} m={m} max={max} onMonth={onMonth} />)}
        </div>
      </CardContent>
    </Card>
  );
}

/** Ready for the summer? Two rents with few visitors. */
export function SummerCard({ y }: { y: SchoolYear }) {
  const { goal, perWeek, weeksLeft, rentPerMonth } = y.summer;
  const inSummer = ["07", "08"].includes(y.todayKey.slice(5, 7));
  const short = goal != null ? goal - y.year.net : 0;
  const noDates = y.months.some((m) => m.gap === "DATES");
  return (
    <Card className="shadow-none">
      <CardContent className="space-y-1.5 p-4 sm:p-5">
        <div className="flex items-center gap-2">
          <h2 className="text-base font-semibold">Prêt pour l’été ?</h2>
          <InfoButton title="La réserve d’été">
            <p>En juillet et août, peu d’élèves et d’étudiants viennent, mais le loyer reste à payer.</p>
            {goal != null && rentPerMonth != null ? (
              <InfoCalc>
                2 mois de loyer : 2 × {money(rentPerMonth)} = {money(goal)}
                {!inSummer && perWeek != null ? <><br />{plural(weeksLeft, "semaine")} avant le 1er juillet → {money(perWeek)} par semaine</> : null}
              </InfoCalc>
            ) : (
              <p>Le loyer n’est pas encore une charge mensuelle : ajoutez-le dans Dépenses → « Charge mensuelle ».</p>
            )}
            <p>L’app ne sait pas ce que vous avez vraiment gardé : elle compare avec ce qui reste depuis septembre (encaissé − dépensé).</p>
            <p>Des formations l’été baissent ce besoin.</p>
          </InfoButton>
        </div>
        {goal == null ? (
          <p className="text-[15px]">Ajoutez le loyer comme charge mensuelle, dans Dépenses, pour savoir combien garder.</p>
        ) : (
          <>
            <p className="text-[17px] leading-snug">
              Le loyer de juillet et août : <b>{money(goal)}</b>.
              {!inSummer && perWeek != null ? <> Mettez <b>{money(perWeek)} par semaine</b> de côté d’ici le 1er juillet.</> : null}
            </p>
            <p className="text-sm text-muted-foreground">
              {short <= 0 ? "Ce qui vous reste depuis septembre suffit déjà, si vous l’avez gardé." : `Avec ce qui vous reste depuis septembre, il manque encore ${money(short)}.`}
            </p>
          </>
        )}
        {noDates ? (
          <Link href="/directeur?contexte=1" className="inline-flex min-h-11 items-center text-sm font-medium text-primary hover:underline">
            Ajouter les dates de l’été
          </Link>
        ) : null}
      </CardContent>
    </Card>
  );
}
