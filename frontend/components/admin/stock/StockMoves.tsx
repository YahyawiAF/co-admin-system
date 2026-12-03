"use client";

import { useState } from "react";
import { format } from "date-fns";
import { fr } from "date-fns/locale";
import { useQuery } from "@tanstack/react-query";
import { History } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { ListPager, usePaged } from "@/components/ui/list-pager";
import { cn } from "@/lib/utils";
import { stockApi, type StockItemRow, type StockMove, type StockOverview } from "@/lib/api/resources";
import { qty } from "./stock-ui";

export const movesKey = ["stock-moves"];

const TYPE: Record<StockMove["type"], { label: string; pill: string; dot: string }> = {
  ACHAT: { label: "Achat", pill: "bg-orange-100 text-orange-800 dark:bg-orange-950/50 dark:text-orange-300", dot: "bg-orange-500" },
  VENTE: { label: "Vente", pill: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300", dot: "bg-emerald-500" },
  CORRECTION: { label: "Correction", pill: "bg-indigo-100 text-indigo-800 dark:bg-indigo-950/50 dark:text-indigo-300", dot: "bg-indigo-500" },
  PERTE: { label: "Perte", pill: "bg-rose-100 text-rose-800 dark:bg-rose-950/50 dark:text-rose-300", dot: "bg-rose-500" },
};
const FILTERS: { id: "all" | StockMove["type"]; label: string }[] = [
  { id: "all", label: "Tout" },
  { id: "ACHAT", label: "Achats" },
  { id: "VENTE", label: "Ventes" },
  { id: "CORRECTION", label: "Corrections" },
  { id: "PERTE", label: "Pertes" },
];

const day = (d: string) => format(new Date(d), "d MMM yyyy", { locale: fr });
const signed = (n: number, unit: StockItemRow["unit"]) => `${n >= 0 ? "+" : "−"} ${qty(Math.abs(n), unit)}`;
const enter = (i: number) => ({
  className: "animate-in fade-in-0 slide-in-from-bottom-1 fill-mode-both duration-300 motion-reduce:animate-none",
  style: { animationDelay: `${Math.min(i, 8) * 30}ms` },
});

function useMoves() {
  return useQuery({ queryKey: movesKey, queryFn: () => stockApi.moves(), refetchInterval: 30_000 });
}

function TypePill({ type }: { type: StockMove["type"] }) {
  return <span className={cn("inline-block rounded-full px-2.5 py-0.5 text-xs font-bold", TYPE[type].pill)}>{TYPE[type].label}</span>;
}

/** Mouvements tab: everything that changed the stock, newest first. */
export function MovesTab({ overview, onHistory }: { overview: StockOverview; onHistory: (i: StockItemRow) => void }) {
  const [filter, setFilter] = useState<(typeof FILTERS)[number]["id"]>("all");
  const { data: moves = [], isLoading } = useMoves();
  const itemById = new Map(overview.items.map((i) => [i.id, i]));
  const list = moves.filter((m) => filter === "all" || m.type === filter);
  const paged = usePaged(list, 20, filter);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <p className="mr-auto text-[13px] text-muted-foreground">Tout ce qui a fait bouger le stock, du plus récent au plus ancien.</p>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filtrer les mouvements">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              aria-pressed={filter === f.id}
              onClick={() => setFilter(f.id)}
              className={cn(
                "min-h-9 rounded-full border px-3.5 text-[13px] font-semibold transition-colors duration-200 motion-reduce:transition-none",
                filter === f.id ? "border-foreground bg-foreground text-background" : "bg-background text-muted-foreground hover:border-indigo-300"
              )}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>
      <div className="overflow-hidden rounded-2xl border bg-card">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-[13px]">
            <thead className="border-b bg-muted/40 text-[11px] uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="px-4 py-2 text-left">Date</th>
                <th className="px-3 py-2 text-left">Article</th>
                <th className="px-3 py-2 text-left">Quoi</th>
                <th className="px-3 py-2 text-right">Quantité</th>
                <th className="px-3 py-2 text-right">Reste après</th>
                <th className="px-4 py-2 text-left">Détail</th>
              </tr>
            </thead>
            <tbody key={`${filter}-${paged.page}`}>
              {paged.pageItems.map((m, i) => {
                const it = itemById.get(m.itemId);
                const unit = it?.unit ?? "pc";
                const { className, style } = enter(i);
                return (
                  <tr key={m.id} style={style} className={cn(className, "border-b transition-colors last:border-0 hover:bg-indigo-50/40 dark:hover:bg-indigo-950/20")}>
                    <td className="whitespace-nowrap px-4 py-2.5 tabular-nums">{day(m.date)}</td>
                    <td className="px-3 py-2.5">
                      {it ? (
                        <button type="button" className="font-bold text-indigo-700 underline-offset-2 hover:underline dark:text-indigo-300" onClick={() => onHistory(it)}>
                          {it.name}
                        </button>
                      ) : (
                        "?"
                      )}
                    </td>
                    <td className="px-3 py-2.5">
                      <TypePill type={m.type} />
                    </td>
                    <td className="px-3 py-2.5 text-right font-bold tabular-nums">{signed(m.delta, unit)}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{qty(m.after, unit)}</td>
                    <td className="px-4 py-2.5 text-muted-foreground">{m.note}</td>
                  </tr>
                );
              })}
              {isLoading ? (
                <tr>
                  <td colSpan={6} className="p-4">
                    <Skeleton className="h-24 rounded-xl" />
                  </td>
                </tr>
              ) : !list.length ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-sm text-muted-foreground">
                    Aucun mouvement. Un achat, une vente ou une correction apparaîtra ici.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
        <ListPager page={paged.page} lastPage={paged.lastPage} total={paged.total} onPage={paged.setPage} />
      </div>
    </div>
  );
}

/** Side panel: one item's stock story, with the sum that gives today's quantity. */
export function HistorySheet({ item, onOpenChange }: { item: StockItemRow | null; onOpenChange: (o: boolean) => void }) {
  const { data: moves = [], isLoading } = useMoves();
  const rows = item ? moves.filter((m) => m.itemId === item.id) : [];
  const paged = usePaged(rows, 20, item?.id);
  const unit = item?.unit ?? "pc";
  const sum = (types: StockMove["type"][]) => rows.filter((m) => types.includes(m.type)).reduce((s, m) => s + m.delta, 0);
  const lines = [
    { label: "achetés", n: sum(["ACHAT"]) },
    { label: "vendus", n: sum(["VENTE"]) },
    { label: "corrections et pertes", n: sum(["CORRECTION", "PERTE"]) },
  ];

  return (
    <Sheet open={!!item} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-lg">
        <SheetHeader className="border-b px-5 py-4">
          <SheetTitle className="flex items-center gap-2">
            <History className="h-5 w-5 text-indigo-600" />
            Historique · {item?.name}
          </SheetTitle>
          <SheetDescription>Chaque achat, vente et correction, du plus récent au plus ancien.</SheetDescription>
        </SheetHeader>
        {item ? (
          <div className="border-b bg-indigo-50/60 px-5 py-3 text-sm dark:bg-indigo-950/30">
            <p className="mb-1 font-bold">Le calcul</p>
            {lines.map((l) => (
              <p key={l.label} className="tabular-nums">
                {signed(l.n, unit)} {l.label}
              </p>
            ))}
            <p className="mt-1 border-t border-indigo-200 pt-1 font-bold tabular-nums dark:border-indigo-900">= {qty(item.left, unit)} aujourd’hui</p>
          </div>
        ) : null}
        <div className="flex-1 overflow-y-auto px-5 py-2">
          {isLoading ? <Skeleton className="my-3 h-40 rounded-xl" /> : null}
          {!isLoading && !rows.length ? (
            <p className="py-10 text-center text-sm text-muted-foreground">Rien encore pour cet article.</p>
          ) : null}
          {paged.pageItems.map((m, i) => {
            const { className, style } = enter(i);
            return (
              <div key={m.id} style={style} className={cn(className, "flex gap-3 border-b py-3 last:border-0")}>
                <span className={cn("mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full", TYPE[m.type].dot)} aria-hidden />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <TypePill type={m.type} />
                    <b className="tabular-nums">{signed(m.delta, unit)}</b>
                  </div>
                  <p className="mt-1 text-[13px] text-muted-foreground">
                    {day(m.date)} · {m.note}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Reste après : <b className="text-foreground">{qty(m.after, unit)}</b>
                  </p>
                </div>
              </div>
            );
          })}
        </div>
        <ListPager page={paged.page} lastPage={paged.lastPage} total={paged.total} onPage={paged.setPage} />
      </SheetContent>
    </Sheet>
  );
}
