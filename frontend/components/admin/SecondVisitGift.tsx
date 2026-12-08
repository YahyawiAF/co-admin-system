"use client";

import { useMemo, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { mobileApi, productsApi, type DailyProduct, type Product } from "@/lib/api/resources";
import { formatDt } from "@/lib/session-pricing";
import { cn } from "@/lib/utils";

/** The three gifts the owner offers on a 2nd visit, found by product name or category. */
const KINDS = [
  { icon: "☕", label: "Café", match: /caf[eé]|espresso|capuc/i },
  { icon: "💧", label: "Eau", match: /\beau\b/i },
  { icon: "🍰", label: "Gâteau", match: /g[aâ]teau|cake|cookie|croissant/i },
];

/**
 * 2nd visit: gold button on the Journal row → pick a free café / eau / gâteau.
 * The order is saved at 0 DT with the « cadeau » flag (not revenue, not lost).
 */
export function SecondVisitGift({
  memberId,
  journalId,
  name,
  orders,
  trigger,
}: {
  memberId: string;
  journalId: string | null;
  name: string;
  orders: DailyProduct[];
  /** Own button (Journal « À faire » panel) instead of the row's gold pill */
  trigger?: (open: () => void) => ReactNode;
}) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [pick, setPick] = useState<string | null>(null);
  const given = orders.some((o) => o.isGift);

  const { data: products = [] } = useQuery({
    queryKey: ["products"],
    queryFn: () => productsApi.list(),
    enabled: open,
    staleTime: 60_000,
  });
  const options = useMemo(
    () =>
      KINDS.flatMap((k) => {
        const p = products.find(
          (x: Product) => x.stock > 0 && (k.match.test(x.name) || k.match.test(x.category ?? ""))
        );
        return p ? [{ ...k, product: p }] : [];
      }),
    [products]
  );
  const chosen = options.find((o) => o.product.id === pick) ?? options[0];

  const give = useMutation({
    mutationFn: (productId: string) =>
      mobileApi.adminCreateOrder({ memberId, journalId, productId, quantity: 1, gift: true }),
    onSuccess: () => {
      setOpen(false);
      toast.success(`🎁 ${chosen?.label ?? "Cadeau"} offert à ${name}`);
      qc.invalidateQueries({ queryKey: ["daily-products"] });
      qc.invalidateQueries({ queryKey: ["products"] });
      qc.invalidateQueries({ queryKey: ["journal", "desk-tasks"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (given) {
    return (
      <span className="inline-flex h-6 items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2.5 text-[11px] font-bold text-amber-700 animate-in fade-in-0 zoom-in-95 duration-300 motion-reduce:animate-none dark:bg-amber-500/10 dark:text-amber-300">
        🎁 Cadeau offert
      </span>
    );
  }

  return (
    <>
      {trigger ? trigger(() => setOpen(true)) : <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex h-6 items-center gap-1 rounded-full bg-gradient-to-br from-amber-300 to-amber-500 px-2.5 text-[11px] font-extrabold text-amber-950 shadow-[0_0_12px_rgba(245,158,11,0.55)] transition-transform duration-150 hover:scale-105 motion-safe:animate-pulse motion-reduce:transition-none"
      >
        🎁 2ᵉ visite · Offrir
      </button>}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-md gap-0 overflow-hidden rounded-[28px] border-0 p-0">
          <div className="bg-gradient-to-br from-indigo-600 to-violet-600 p-5 text-white">
            <p className="text-[11px] font-bold uppercase tracking-wide opacity-80">2ᵉ visite</p>
            <DialogTitle className="mt-1 text-xl font-bold">🎁 Offrir à {name}</DialogTitle>
          </div>
          {options.length ? (
            <div className="grid grid-cols-3 gap-2.5 p-4">
              {options.map((o) => (
                <button
                  key={o.product.id}
                  type="button"
                  onClick={() => setPick(o.product.id)}
                  className={cn(
                    "rounded-2xl border-2 px-2 py-4 text-center transition-[border-color,background-color,transform] duration-200 hover:-translate-y-0.5 motion-reduce:transition-none",
                    chosen?.product.id === o.product.id
                      ? "border-amber-400 bg-amber-50 dark:bg-amber-500/10"
                      : "border-border bg-background"
                  )}
                >
                  <span className="text-3xl" aria-hidden>
                    {o.icon}
                  </span>
                  <b className="mt-1 block truncate text-sm">{o.product.name}</b>
                  <s className="text-xs text-muted-foreground">{formatDt(o.product.sellingPrice)}</s>
                </button>
              ))}
            </div>
          ) : (
            <p className="p-6 text-center text-sm text-muted-foreground">Aucun café, eau ou gâteau en stock.</p>
          )}
          <div className="flex gap-2 px-4 pb-4">
            <Button variant="outline" className="h-11 rounded-full" onClick={() => setOpen(false)}>
              Annuler
            </Button>
            <Button
              className="h-11 flex-1 rounded-full bg-gradient-to-br from-indigo-600 to-violet-600 font-extrabold text-white shadow-lg shadow-indigo-500/30"
              disabled={!chosen || give.isPending}
              onClick={() => chosen && give.mutate(chosen.product.id)}
            >
              Offrir {chosen?.label.toLowerCase() ?? ""}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
