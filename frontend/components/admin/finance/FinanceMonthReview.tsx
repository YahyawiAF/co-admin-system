"use client";

import { useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import { fr } from "date-fns/locale";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { analyticsApi, caisseApi } from "@/lib/api/resources";
import { dt } from "@/lib/finance-queries";
import { FinanceDaysChart, FinanceMixChart, FinanceYearCharts } from "./FinanceMonthCharts";
import { FinanceProductsInsight } from "./FinanceProductsInsight";
import { FinanceServicesInsight } from "./FinanceServicesInsight";
import { Answer, Figure, Fold, money } from "./finance-ui";

/** Finance › Analyse › Bilan du mois: what came in, what went out, what is left. */
export function FinanceMonthReview({ year, month, onOpenDay, onGoTab }: { year: number; month: number; onOpenDay: (dateKey: string) => void; onGoTab: (tab: string) => void }) {
  const { data: m, isError, error, refetch } = useQuery({ queryKey: ["caisse-month", year, month], queryFn: () => caisseApi.month(year, month) });
  const { data: perf } = useQuery({ queryKey: ["performance", "overview", year, month], queryFn: () => analyticsApi.performanceOverview(year, month) });
  const label = format(new Date(year, month - 1, 1), "MMMM yyyy", { locale: fr }).replace(/^./, (c) => c.toUpperCase());

  if (isError && !m) {
    return (
      <Card className="shadow-none">
        <CardContent className="space-y-3 p-6 text-center">
          <p className="text-destructive">Impossible de charger le bilan : {(error as Error).message}</p>
          <Button variant="outline" onClick={() => void refetch()}>Réessayer</Button>
        </CardContent>
      </Card>
    );
  }
  if (!m) return <Skeleton className="h-96 rounded-xl" />;

  const gross = m.revenueJournal + m.revenueAbonnements + m.revenueProducts;
  const open = m.sessions.filter((s) => !s.closedAt).length;
  const c = perf?.current;
  return (
    <div className="space-y-4">
      {gross || m.expenses ? (
        <Answer
          sub={
            c ? (
              <>
                {c.visits} visites, {c.uniqueVisitors} personnes différentes.
                {c.revenueEvents > 0 ? ` Les événements payés (${money(c.revenueEvents)}) ne sont pas dans la caisse : ils s’ajoutent dans la vue d’ensemble, qui affiche ${money(c.revenue)}.` : ""}
              </>
            ) : undefined
          }
        >
          {label} : <b>{money(gross)}</b> encaissés, <b>{money(m.expenses)}</b> dépensés. {m.net >= 0 ? <>Il reste <b>{money(m.net)}</b>.</> : <>Il manque <b>{money(-m.net)}</b>.</>}
        </Answer>
      ) : (
        <Answer>{new Date(year, month - 1, 1) > new Date() ? `${label} n’a pas commencé.` : `${label} : rien d’encaissé et rien de dépensé.`}</Answer>
      )}
      <div className="grid grid-cols-2 gap-2.5 sm:gap-3 lg:grid-cols-4">
        <Figure label="Passes" value={dt(m.revenueJournal)} sub="vendus au Journal" />
        <Figure label="Abonnements" value={dt(m.revenueAbonnements)} />
        <Figure label="Café et produits" value={dt(m.revenueProducts)} onClick={() => onGoTab("cafe")} />
        <Figure label="Dépenses" value={dt(m.expenses)} sub="voir le détail" onClick={() => onGoTab("depenses")} />
      </div>

      <FinanceDaysChart year={year} month={month} />

      <Fold title="Clôtures de caisse" hint={open ? `${open} jour${open > 1 ? "s" : ""} à clôturer` : m.sessions.length ? "tout est clôturé" : "aucune ce mois"}>
        <Table className="fin-cards">
          <TableHeader>
            <TableRow>
              <TableHead>Jour</TableHead>
              <TableHead>État</TableHead>
              <TableHead>Attendu</TableHead>
              <TableHead>Compté</TableHead>
              <TableHead>Écart</TableHead>
              <TableHead>Note</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {m.sessions.map((s) => (
              <TableRow key={s.dateKey} className="cursor-pointer" onClick={() => onOpenDay(s.dateKey)}>
                <TableCell data-title className="font-medium">
                  <button type="button" className="capitalize underline-offset-2 hover:underline">
                    {format(new Date(`${s.dateKey}T12:00:00`), "EEE d MMM", { locale: fr })}
                  </button>
                </TableCell>
                <TableCell data-label="État">{s.closedAt ? "Clôturée" : <span className="font-medium text-amber-700 dark:text-amber-400">À clôturer</span>}</TableCell>
                <TableCell data-label="Attendu">{s.expectedClose != null ? dt(s.expectedClose) : "—"}</TableCell>
                <TableCell data-label="Compté">{s.countedClose != null ? dt(s.countedClose) : "—"}</TableCell>
                <TableCell
                  data-label="Écart"
                  className={cn(s.difference != null && Math.abs(s.difference) >= 0.5 && (s.difference < 0 ? "text-rose-700 dark:text-rose-400" : "text-amber-700 dark:text-amber-400"))}
                >
                  {s.difference != null ? dt(s.difference) : "—"}
                </TableCell>
                <TableCell data-label={s.notes ? "Note" : undefined} className="max-w-[220px] text-muted-foreground md:truncate">{s.notes || ""}</TableCell>
              </TableRow>
            ))}
            {!m.sessions.length ? (
              <TableRow>
                <TableCell colSpan={6} data-wide className="text-muted-foreground">Aucune journée de caisse ce mois</TableCell>
              </TableRow>
            ) : null}
          </TableBody>
        </Table>
      </Fold>
      <Fold title="Ce qui est le plus demandé" hint="services et espaces">
        <FinanceServicesInsight year={year} month={month} />
      </Fold>
      <Fold title="Ce que le café laisse" hint="gagné par produit, stock, ventes par heure">
        <FinanceProductsInsight year={year} month={month} />
      </Fold>
      <Fold title={`Toute l’année ${year}`} hint="bénéfice et dépenses, mois par mois">
        <FinanceYearCharts year={year} />
        <FinanceMixChart monthData={m} />
      </Fold>
    </div>
  );
}
