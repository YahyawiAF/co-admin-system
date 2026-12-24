"use client";

import { useState } from "react";
import Link from "next/link";
import { ChevronRight, Package, ShoppingCart } from "lucide-react";
import type { StockOverview } from "@/lib/api/resources";
import { qty } from "@/components/admin/stock/stock-ui";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { JournalTile } from "@/components/admin/JournalTile";
import { cn } from "@/lib/utils";

/** Days of stock left under which an article shows as « bientôt ». */
const SOON_DAYS = 3;

/** Journal card: empty or almost empty articles, each with a quick « Acheter ». Never hidden among client alerts. */
export function JournalStockCard({
  overview,
  onBuy,
}: {
  overview: StockOverview | undefined;
  onBuy: (itemId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const items = overview?.items ?? [];
  const empty = items.filter((i) => i.left <= 0 && i.usedBy.length);
  const soon = items.filter((i) => i.left > 0 && i.daysLeft != null && i.daysLeft <= SOON_DAYS);
  // Products sold as-is (no ingredients) can't be bought here: fix their stock in Produits
  const emptyProducts = (overview?.products ?? []).filter((p) => !p.tracked && p.stock <= 0);
  const count = empty.length + emptyProducts.length;

  const list = (
    <>
        {!overview ? (
          <p className="py-6 text-center text-xs text-muted-foreground">Chargement…</p>
        ) : !count && !soon.length ? (
          <p className="py-6 text-center text-sm font-medium text-emerald-600">Tout est en stock ✓</p>
        ) : null}
        {[...empty.map((i) => ({ i, isEmpty: true })), ...soon.map((i) => ({ i, isEmpty: false }))].map(
          ({ i, isEmpty }) => (
            <div
              key={i.id}
              className={cn(
                "flex items-center gap-3 rounded-xl border px-3 py-2 animate-in fade-in-0 slide-in-from-top-1 duration-200 motion-reduce:animate-none",
                isEmpty
                  ? "border-red-200 bg-red-50/60 dark:border-red-900 dark:bg-red-950/20"
                  : "border-amber-200 bg-amber-50/60 dark:border-amber-900 dark:bg-amber-950/20"
              )}
            >
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold">
                  {i.name}{" "}
                  <span
                    className={cn(
                      "text-xs font-normal",
                      isEmpty ? "text-red-600" : "text-amber-700 dark:text-amber-400"
                    )}
                  >
                    · {isEmpty ? "vide" : `${qty(i.left, i.unit)} · ~${Math.max(1, Math.round(i.daysLeft ?? 0))} j`}
                  </span>
                </p>
                <p className="truncate text-[11px] text-muted-foreground">
                  {isEmpty ? "Bloque" : "Sert à"} : {i.usedBy.join(", ")}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onBuy(i.id);
                }}
                className={cn(
                  "flex h-9 shrink-0 items-center gap-1.5 rounded-lg px-3 text-xs font-bold transition-colors duration-200",
                  isEmpty
                    ? "bg-red-600 text-white hover:bg-red-700"
                    : "border border-amber-400 text-amber-800 hover:bg-amber-100 dark:text-amber-300 dark:hover:bg-amber-950/40"
                )}
              >
                <ShoppingCart className="h-3.5 w-3.5" />
                Acheter
              </button>
            </div>
          )
        )}
        {emptyProducts.map((p) => (
          <div
            key={p.id}
            className="flex items-center gap-3 rounded-xl border border-red-200 bg-red-50/60 px-3 py-2 dark:border-red-900 dark:bg-red-950/20"
          >
            <p className="min-w-0 flex-1 truncate text-sm font-semibold">
              {p.name} <span className="text-xs font-normal text-red-600">· rupture</span>
            </p>
            <Link
              href="/products?tab=stock"
              className="flex h-9 shrink-0 items-center rounded-lg border px-3 text-xs font-bold transition-colors duration-200 hover:bg-muted"
            >
              Remplir
            </Link>
          </div>
        ))}
    </>
  );

  const badges = (
    <>
      {count ? (
        <span className="shrink-0 rounded-full bg-red-600 px-2 py-0.5 text-[11px] font-bold text-white">
          {count} vide{count > 1 ? "s" : ""}
        </span>
      ) : null}
      {soon.length ? (
        <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-800 dark:bg-amber-950/50 dark:text-amber-300">
          {soon.length} bientôt
        </span>
      ) : null}
    </>
  );

  return (
    <>
    <JournalTile
      icon={<Package />}
      iconClass={count ? "bg-red-100 text-red-600 dark:bg-red-950/50" : "bg-emerald-100 text-emerald-600 dark:bg-emerald-950/50"}
      title="Stock"
      sub={overview && !count && !soon.length ? "Tout est en stock ✓" : undefined}
      onClick={() => setOpen(true)}
      className={count ? "border-red-200 dark:border-red-900" : undefined}
    >
      {badges}
    </JournalTile>
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 data-[state=open]:duration-300 sm:max-w-md">
        <div className="flex items-center gap-2 border-b px-5 py-4 pr-12">
          <SheetTitle>Stock</SheetTitle>
          {badges}
        </div>
        <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-5">{list}</div>
        <div className="border-t p-4">
          <Link
            href="/products?tab=stock"
            className="flex h-11 items-center justify-center gap-1 rounded-full border text-sm font-bold transition-colors duration-200 hover:bg-muted"
          >
            Produits
            <ChevronRight className="h-4 w-4" />
          </Link>
        </div>
      </SheetContent>
    </Sheet>
    {/* Phones */}
    <section
      className={cn(
        "sm:hidden min-w-0 rounded-xl border bg-card p-4 shadow-sm transition-colors duration-200",
        count && "border-red-200 dark:border-red-900"
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-sm font-bold">
          <Package className={cn("h-4 w-4", count ? "text-red-600" : "text-emerald-600")} />
          Stock
          {badges}
        </p>
        <Link
          href="/products?tab=stock"
          className="flex items-center text-xs font-semibold text-primary hover:underline"
        >
          Produits
          <ChevronRight className="h-3.5 w-3.5" />
        </Link>
      </div>

      <div className="mt-3 max-h-72 space-y-2 overflow-y-auto pr-1">{list}</div>
    </section>
    </>
  );
}
