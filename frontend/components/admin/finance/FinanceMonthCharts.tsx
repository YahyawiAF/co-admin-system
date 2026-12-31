"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { analyticsApi } from "@/lib/api/resources";
import type { MonthFinanceSummary } from "@/lib/types";

const MONTH_LABELS = [
  "Jan",
  "Fév",
  "Mar",
  "Avr",
  "Mai",
  "Juin",
  "Juil",
  "Aoû",
  "Sep",
  "Oct",
  "Nov",
  "Déc",
];

function fmtDt(n: number) {
  return `${Number(n || 0).toLocaleString("fr-FR", { maximumFractionDigits: 1 })}\u00a0DT`;
}


export function FinanceYearCharts({ year }: { year: number }) {
  const { data: yearData } = useQuery({
    queryKey: ["analytics-finance-year", year],
    queryFn: () => analyticsApi.financeMonthly(year),
  });

  const yearChart = useMemo(
    () =>
      (yearData?.months || []).map((m) => ({
        label: MONTH_LABELS[m.month - 1] || String(m.month),
        Passes: Math.round(m.revenueJournal * 10) / 10,
        Abonnements: Math.round(m.revenueAbonnements * 10) / 10,
        Produits: Math.round(m.revenueProducts * 10) / 10,
        Dépenses: Math.round(m.expenses * 10) / 10,
        Bénéfice: Math.round(m.net * 10) / 10,
      })),
    [yearData],
  );

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card className="shadow-none">
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Bénéfice, mois par mois</CardTitle>
        </CardHeader>
        <CardContent className="h-64 pt-2">
          {yearChart.length ? (
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={yearChart}>
                <CartesianGrid strokeDasharray="3 3" className="stroke-muted" />
                <XAxis dataKey="label" tick={{ fontSize: 12 }} />
                <YAxis tick={{ fontSize: 12 }} width={48} tickFormatter={(v) => Number(v).toLocaleString("fr-FR")} />
                <Tooltip formatter={(v: number) => fmtDt(v)} />
                <Area
                  type="monotone"
                  dataKey="Bénéfice"
                  stroke="hsl(var(--primary))"
                  fill="hsl(var(--primary) / 0.2)"
                  strokeWidth={2}
                />
              </AreaChart>
            </ResponsiveContainer>
          ) : (
            <p className="text-sm text-muted-foreground">Aucune donnée annuelle</p>
          )}
        </CardContent>
      </Card>

      <Card className="shadow-none">
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Dépenses, mois par mois</CardTitle>
        </CardHeader>
        <CardContent className="h-48 pt-2">
          {yearChart.length ? (
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={yearChart}>
                <CartesianGrid strokeDasharray="3 3" className="stroke-muted" />
                <XAxis dataKey="label" tick={{ fontSize: 12 }} />
                <YAxis tick={{ fontSize: 12 }} width={48} tickFormatter={(v) => Number(v).toLocaleString("fr-FR")} />
                <Tooltip formatter={(v: number) => fmtDt(v)} />
                <Area
                  type="monotone"
                  dataKey="Dépenses"
                  stroke="hsl(var(--destructive))"
                  fill="hsl(var(--destructive) / 0.15)"
                  strokeWidth={2}
                />
              </AreaChart>
            </ResponsiveContainer>
          ) : (
            <p className="text-sm text-muted-foreground">Aucune donnée annuelle</p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

export function FinanceDaysChart({ year, month }: { year: number; month: number }) {
  const { data: daysData } = useQuery({
    queryKey: ["analytics-finance-days", year, month],
    queryFn: () => analyticsApi.financeMonthDays(year, month),
  });

  const dayChart = useMemo(
    () =>
      (daysData?.days || []).map((d) => ({
        label: d.date.slice(8, 10),
        Passes: Math.round(d.revenueJournal * 10) / 10,
        Abonnements: Math.round(d.revenueAbonnements * 10) / 10,
        Produits: Math.round(d.revenueProducts * 10) / 10,
        Dépenses: Math.round(d.expenses * 10) / 10,
        Reste: Math.round(d.net * 10) / 10,
        Visites: d.visits ?? 0,
      })),
    [daysData],
  );

  const dayTotals = useMemo(() => {
    const days = daysData?.days || [];
    return days.reduce(
      (acc, d) => ({
        Passes: acc.Passes + (d.revenueJournal || 0),
        Abonnements: acc.Abonnements + (d.revenueAbonnements || 0),
        Produits: acc.Produits + (d.revenueProducts || 0),
        Dépenses: acc.Dépenses + (d.expenses || 0),
        Reste: acc.Reste + (d.net || 0),
        Visites: acc.Visites + (d.visits || 0),
      }),
      { Passes: 0, Abonnements: 0, Produits: 0, Dépenses: 0, Reste: 0, Visites: 0 },
    );
  }, [daysData]);

  return (
      <Card className="shadow-none">
        <CardHeader className="pb-2">
          <CardTitle className="text-base">
            Jour par jour
          </CardTitle>
          <p className="text-xs text-muted-foreground">
            Barres = argent, ligne violette = visites. Touchez un jour pour lire ses chiffres.
          </p>
        </CardHeader>
        <CardContent className="pt-2">
          {dayChart.length ? (
            <>
              <div className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={dayChart}>
                    <CartesianGrid strokeDasharray="3 3" className="stroke-muted" />
                    <XAxis dataKey="label" tick={{ fontSize: 12 }} />
                    <YAxis
                      yAxisId="money"
                      tick={{ fontSize: 12 }}
                      width={44}
                      domain={[0, "auto"]}
                      allowDataOverflow
                    />
                    <YAxis
                      yAxisId="visits"
                      orientation="right"
                      tick={{ fontSize: 12 }}
                      width={36}
                      allowDecimals={false}
                    />
                    <Tooltip
                      formatter={(v: number, name: string) =>
                        name === "Visites" ? [v, name] : [fmtDt(v), name]
                      }
                    />
                    <Legend wrapperStyle={{ fontSize: 13 }} />
                    <Bar
                      yAxisId="money"
                      dataKey="Passes"
                      stackId="a"
                      fill="#4f46e5"
                    />
                    <Bar
                      yAxisId="money"
                      dataKey="Abonnements"
                      stackId="a"
                      fill="#059669"
                    />
                    <Bar
                      yAxisId="money"
                      dataKey="Produits"
                      stackId="a"
                      fill="#d97706"
                    />
                    <Bar
                      yAxisId="money"
                      dataKey="Dépenses"
                      fill="hsl(var(--destructive))"
                      radius={[2, 2, 0, 0]}
                    />
                    <Line
                      yAxisId="money"
                      dataKey="Reste"
                      stroke="transparent"
                      legendType="none"
                      dot={false}
                      activeDot={false}
                    />
                    <Line
                      yAxisId="visits"
                      type="linear"
                      dataKey="Visites"
                      stroke="hsl(270 60% 45%)"
                      strokeWidth={2}
                      dot={{ r: 2 }}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
              <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 border-t pt-2 text-xs text-muted-foreground">
                <span className="font-medium text-violet-700 dark:text-violet-300">
                  Visites {dayTotals.Visites}
                  {dayChart.length
                    ? `, environ ${Math.round(dayTotals.Visites / dayChart.length)} par jour`
                    : ""}
                </span>
                <span>Passes {fmtDt(dayTotals.Passes)}</span>
                <span>Abonnements {fmtDt(dayTotals.Abonnements)}</span>
                <span>Produits {fmtDt(dayTotals.Produits)}</span>
                <span className="text-destructive">
                  Dépenses {fmtDt(dayTotals.Dépenses)}
                </span>
                <span className="font-medium text-foreground">
                  Reste {fmtDt(dayTotals.Reste)}
                </span>
              </div>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">
              Aucune vente ce mois
            </p>
          )}
        </CardContent>
      </Card>
  );
}

export function FinanceMixChart({ monthData }: { monthData?: MonthFinanceSummary | null }) {
  const mixChart = useMemo(() => {
    if (!monthData) return [];
    return [
      { name: "Passes", value: monthData.revenueJournal },
      { name: "Abonnements", value: monthData.revenueAbonnements },
      { name: "Produits", value: monthData.revenueProducts },
      { name: "Dépenses", value: monthData.expenses },
      { name: "Reste", value: monthData.net },
    ].filter((r) => Math.abs(r.value) > 0);
  }, [monthData]);

  return (
      <Card className="shadow-none">
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Répartition du mois</CardTitle>
        </CardHeader>
        <CardContent className="h-64 pt-2">
          {mixChart.length ? (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={mixChart} layout="vertical" margin={{ left: 16 }}>
                <CartesianGrid strokeDasharray="3 3" className="stroke-muted" />
                <XAxis type="number" tick={{ fontSize: 12 }} />
                <YAxis
                  type="category"
                  dataKey="name"
                  width={100}
                  tick={{ fontSize: 12 }}
                />
                <Tooltip formatter={(v: number) => fmtDt(v)} />
                <Bar dataKey="value" name="Montant" fill="hsl(var(--primary))" radius={4} />
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <p className="text-sm text-muted-foreground">Rien d’encaissé ce mois</p>
          )}
        </CardContent>
      </Card>
  );
}
