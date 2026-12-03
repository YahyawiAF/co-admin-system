"use client";

import { format } from "date-fns";
import { fr } from "date-fns/locale";
import { HandCoins, Info, ShoppingBasket } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ListPager, usePaged } from "@/components/ui/list-pager";
import { cn } from "@/lib/utils";
import type { StockOverview } from "@/lib/api/resources";
import { PurchaseList } from "./PurchaseList";
import { average, itemBuys, payLabel, perBuyUnit } from "./buys";
import type { BuyTarget } from "./BuyDialogs";
import { StatusPill, dt, qty } from "./stock-ui";

const day = (d: string) => format(new Date(d), "d MMM", { locale: fr });
const enter = (i: number) => ({
  className: "animate-in fade-in-0 slide-in-from-bottom-1 fill-mode-both duration-300 motion-reduce:animate-none",
  style: { animationDelay: `${Math.min(i, 8) * 35}ms` },
});

export function AchatsTab({
  overview,
  onBuy,
  onEdit,
  onPay,
  onWhy,
  onOpenLots,
  onChanged,
}: {
  overview: StockOverview;
  onBuy: (itemId: string | null) => void;
  onEdit: (t: BuyTarget) => void;
  onPay: (purchaseId: string) => void;
  onWhy: (itemId: string) => void;
  /** Stock › Par paquet */
  onOpenLots: () => void;
  onChanged: () => void;
}) {
  const due = overview.purchases.filter((p) => p.paid === false);
  const cards = usePaged(overview.items, 12);

  return (
    <div className="space-y-4">
      {due.length ? (
        <section className="animate-in fade-in-0 space-y-2 rounded-2xl border border-orange-200 bg-orange-50 p-4 duration-300 dark:border-orange-900 dark:bg-orange-950/30">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h2 className="text-base font-extrabold text-orange-800 dark:text-orange-300">À payer · {dt(overview.totals.due ?? 0)}</h2>
            <p className="text-xs text-orange-800/80 dark:text-orange-300/80">
              Déjà comptés en dépense pour le mois de l’achat. « Payer » = dire quand et d’où sort l’argent.
            </p>
          </div>
          {due.map((p, i) => {
            const { className, style } = enter(i);
            return (
              <div
                key={p.id}
                style={style}
                className={cn(className, "flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-orange-100 bg-card px-3 py-2.5 text-sm dark:border-orange-900/60")}
              >
                <b>{p.lots.map((l) => l.itemName).join(", ")}</b>
                <span className="text-[13px] text-muted-foreground">
                  {p.lots.map((l) => qty(l.quantity, l.unit)).join(" + ")} · acheté le {day(p.date)}
                  {p.supplier ? ` · ${p.supplier}` : ""}
                </span>
                <span className="flex-1" />
                <b className="tabular-nums">{dt(p.invested)}</b>
                <Button size="sm" className="rounded-xl bg-emerald-600 font-bold text-white hover:bg-emerald-700" onClick={() => onPay(p.id)}>
                  <HandCoins className="h-3.5 w-3.5" /> Payer
                </Button>
              </div>
            );
          })}
        </section>
      ) : null}

      <section className="rounded-2xl border bg-card p-4">
        <div className="mb-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 className="text-base font-extrabold">Dernier achat de chaque article</h2>
          <p className="text-[13px] text-muted-foreground">Avant de racheter : ce que tu as payé la dernière fois.</p>
        </div>
        {!overview.items.length ? (
          <p className="text-sm text-muted-foreground">Aucun article. Ajoute-les dans l’onglet Stock.</p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
            {cards.pageItems.map((it, i) => {
              const hist = itemBuys(overview, it.id);
              const last = hist[hist.length - 1];
              const avg = average(hist);
              const { className, style } = enter(i);
              return (
                <div
                  key={it.id}
                  style={style}
                  className={cn(
                    className,
                    "flex flex-col gap-1.5 rounded-2xl border p-3.5 transition-[transform,box-shadow,border-color] duration-200 hover:-translate-y-0.5 hover:border-indigo-200 hover:shadow-md motion-reduce:transition-none motion-reduce:hover:translate-y-0"
                  )}
                >
                  <div className="flex items-center gap-2">
                    <p className="min-w-0 flex-1 truncate font-bold">{it.name}</p>
                    <StatusPill tone="muted">{it.kind === "UNIT" ? "Vendu tel quel" : "Ingrédient"}</StatusPill>
                  </div>
                  {last ? (
                    <>
                      <Row label="Dernier achat">{day(last.date)}</Row>
                      <Row label="Quantité · prix">
                        {qty(last.quantity, last.unit)} · {dt(last.price)}
                      </Row>
                      <Row label="Prix unitaire">{perBuyUnit(last.price / last.quantity, last.unit)}</Row>
                      <Row label="Fournisseur">{last.supplier || "—"}</Row>
                      <Row label="Paiement">
                        <StatusPill tone={last.paid ? "ok" : "warn"}>{payLabel(last)}</StatusPill>
                      </Row>
                    </>
                  ) : (
                    <p className="py-2 text-[13px] text-muted-foreground">Jamais acheté.</p>
                  )}
                  <div className="mt-1 border-t pt-1.5">
                    <Row
                      label={
                        <span className="inline-flex items-center gap-1">
                          Coût moyen
                          <button
                            type="button"
                            aria-label={`Calcul du coût moyen de ${it.name}`}
                            onClick={() => onWhy(it.id)}
                            className="rounded-full p-0.5 text-indigo-600 transition-colors hover:bg-indigo-50 dark:hover:bg-indigo-950/50"
                          >
                            <Info className="h-3.5 w-3.5" />
                          </button>
                        </span>
                      }
                    >
                      <span className="text-indigo-700 dark:text-indigo-300">{hist.length ? perBuyUnit(avg.perBase, it.unit) : "—"}</span>
                    </Row>
                    <Row label="En stock">{qty(it.left, it.unit)}</Row>
                  </div>
                  <Button size="sm" className="mt-1 rounded-xl bg-indigo-600 font-bold text-white hover:bg-indigo-700" onClick={() => onBuy(it.id)}>
                    <ShoppingBasket className="h-3.5 w-3.5" /> Racheter
                  </Button>
                </div>
              );
            })}
          </div>
        )}
        <ListPager className="-mx-4 -mb-4 mt-3" page={cards.page} lastPage={cards.lastPage} total={cards.total} onPage={cards.setPage} />
      </section>

      <PurchaseList overview={overview} onEdit={onEdit} onOpenLots={onOpenLots} onChanged={onChanged} />
    </div>
  );
}

function Row({ label, children }: { label: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-2 text-[13px]">
      <span className="text-muted-foreground">{label}</span>
      <span className="truncate text-right font-bold tabular-nums">{children}</span>
    </div>
  );
}
