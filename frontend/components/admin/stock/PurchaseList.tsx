"use client";

import { useMemo, useState } from "react";
import { format } from "date-fns";
import { fr } from "date-fns/locale";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { ChevronDown, Info, Pencil, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ListPager, usePaged } from "@/components/ui/list-pager";
import { cn } from "@/lib/utils";
import { stockApi, type StockOverview, type StockPurchaseRow } from "@/lib/api/resources";
import { payLabel, perBuyUnit, today } from "./buys";
import type { BuyTarget } from "./BuyDialogs";
import { dt, qty } from "./stock-ui";

type PayFilter = "all" | "due" | "paid";
type PaySource = "CAISSE" | "COFFRE" | "AUTRE";
const SOURCES: { id: PaySource; label: string }[] = [
  { id: "CAISSE", label: "Caisse" },
  { id: "COFFRE", label: "Coffre" },
  { id: "AUTRE", label: "Autre" },
];

const day = (d: string) => format(new Date(d), "d MMM", { locale: fr });
const monthKey = (d: string | Date) => format(new Date(d), "yyyy-MM");
const isDue = (p: StockPurchaseRow) => p.paid === false;
const chip = (on: boolean) =>
  cn(
    "min-h-9 whitespace-nowrap rounded-full border px-3.5 text-[13px] font-semibold transition-colors duration-200 motion-reduce:transition-none",
    on ? "border-foreground bg-foreground text-background" : "bg-background text-muted-foreground hover:border-indigo-300"
  );

/** « Tous les achats »: one line per purchase, what was bought, the total and how it was paid. */
export function PurchaseList({
  overview,
  onEdit,
  onOpenLots,
  onChanged,
}: {
  overview: StockOverview;
  onEdit: (t: BuyTarget) => void;
  /** Stock › Par paquet, where each purchase's profit is */
  onOpenLots: () => void;
  onChanged: () => void;
}) {
  const now = new Date();
  const months = useMemo(() => {
    const keys = [...new Set(overview.purchases.map((p) => monthKey(p.date)))].sort().reverse().slice(0, 3);
    if (!keys.includes(monthKey(now))) keys.unshift(monthKey(now));
    return keys.slice(0, 3);
  }, [overview.purchases]); // eslint-disable-line react-hooks/exhaustive-deps
  const [month, setMonth] = useState<string>(monthKey(now));
  const [pay, setPay] = useState<PayFilter>("all");
  const [q, setQ] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [payingId, setPayingId] = useState<string | null>(null);
  const [source, setSource] = useState<PaySource>("CAISSE");
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [info, setInfo] = useState(false);

  // Unit price of the previous purchase of each lot's article (purchases come newest first)
  const prevUnit = useMemo(() => {
    const last = new Map<string, number>();
    const out = new Map<string, number>();
    for (const p of [...overview.purchases].reverse()) {
      for (const l of p.lots) {
        const prev = last.get(l.stockItemId);
        if (prev != null) out.set(l.id, prev);
        if (l.quantity > 0) last.set(l.stockItemId, l.price / l.quantity);
      }
    }
    return out;
  }, [overview.purchases]);

  const inMonth = overview.purchases.filter((p) => month === "all" || monthKey(p.date) === month);
  const needle = q.trim().toLowerCase();
  const list = inMonth.filter((p) => {
    if (pay === "due" && !isDue(p)) return false;
    if (pay === "paid" && isDue(p)) return false;
    if (needle && !`${p.supplier ?? ""} ${p.lots.map((l) => l.itemName).join(" ")}`.toLowerCase().includes(needle)) return false;
    return true;
  });
  const paged = usePaged(list, 20, `${month}-${pay}-${needle}`);
  const spent = inMonth.filter((p) => p.source !== "NONE").reduce((s, p) => s + p.invested, 0);
  const due = inMonth.filter(isDue);
  const monthWord =
    month === "all" ? "Depuis le début" : `En ${format(new Date(`${month}-01T12:00:00`), "MMMM", { locale: fr })}`;

  const payMut = useMutation({
    mutationFn: (p: StockPurchaseRow) => stockApi.payPurchase(p.id, { source, date: today() }),
    onSuccess: (_, p) => {
      toast.success(`Achat du ${day(p.date)} payé (${SOURCES.find((s) => s.id === source)?.label}). La dépense passe à aujourd’hui.`);
      setPayingId(null);
      onChanged();
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const removeMut = useMutation({
    mutationFn: (p: StockPurchaseRow) => stockApi.removePurchase(p.id),
    onSuccess: (_, p) => {
      toast.success(`Achat du ${day(p.date)} supprimé avec sa dépense.`);
      setDeleteId(null);
      onChanged();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="flex items-center gap-2 text-base font-extrabold">
            Tous les achats
            <button
              type="button"
              aria-label="Comment c’est compté"
              onClick={() => setInfo(true)}
              className="rounded-full p-1 text-indigo-600 transition-colors hover:bg-indigo-50 dark:hover:bg-indigo-950/50"
            >
              <Info className="h-4 w-4" />
            </button>
          </h2>
          <p key={`${month}-${spent}`} className="animate-in fade-in-0 text-[14px] text-muted-foreground duration-300 motion-reduce:animate-none">
            {monthWord} : {inMonth.length} achat{inMonth.length > 1 ? "s" : ""} · {dt(spent)} dépensés.{" "}
            {due.length ? <b className="text-orange-700 dark:text-orange-300">{dt(due.reduce((s, p) => s + p.invested, 0))} encore à payer.</b> : null}
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {[...months, "all"].map((m) => (
          <button key={m} type="button" aria-pressed={month === m} onClick={() => setMonth(m)} className={cn(chip(month === m), m !== "all" && "capitalize")}>
            {m === "all" ? "Tous les mois" : format(new Date(`${m}-01T12:00:00`), "MMMM", { locale: fr })}
          </button>
        ))}
        <span className="mx-1 h-6 w-px bg-border" aria-hidden />
        {(
          [
            ["all", "Tous"],
            ["due", `À payer (${due.length})`],
            ["paid", "Payés"],
          ] as const
        ).map(([id, label]) => (
          <button key={id} type="button" aria-pressed={pay === id} onClick={() => setPay(id)} className={chip(pay === id)}>
            {label}
          </button>
        ))}
        <span className="flex-1" />
        <label className="sr-only" htmlFor="buy-search">
          Chercher un article ou un fournisseur
        </label>
        <Input id="buy-search" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Article ou fournisseur…" className="h-9 w-56 max-w-full rounded-xl" />
      </div>

      <div className="overflow-hidden rounded-2xl border bg-card">
        <div className="hidden grid-cols-[90px_minmax(0,2.4fr)_minmax(0,1.1fr)_120px_210px_90px] gap-4 border-b bg-muted/40 px-4 py-2 text-[11px] font-bold uppercase tracking-wide text-muted-foreground lg:grid">
          <span>Date</span>
          <span>Ce que tu as acheté</span>
          <span>Fournisseur</span>
          <span className="text-right">Total</span>
          <span>Paiement</span>
          <span />
        </div>
        {paged.pageItems.map((p, i) => {
          const open = openId === p.id;
          const start = p.source === "NONE";
          const paying = payingId === p.id;
          return (
            <div
              key={p.id}
              style={{ animationDelay: `${Math.min(i, 8) * 30}ms` }}
              className="animate-in fade-in-0 slide-in-from-bottom-1 border-b fill-mode-both duration-300 last:border-0 motion-reduce:animate-none"
            >
              <button
                type="button"
                aria-expanded={open}
                onClick={() => {
                  setOpenId(open ? null : p.id);
                  setDeleteId(null);
                }}
                className="grid w-full grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1.5 px-4 py-3 text-left transition-colors hover:bg-indigo-50/40 lg:grid-cols-[90px_minmax(0,2.4fr)_minmax(0,1.1fr)_120px_210px_90px] dark:hover:bg-indigo-950/20"
              >
                <span className="font-bold tabular-nums">{day(p.date)}</span>
                <span className="col-span-2 flex flex-wrap gap-1.5 lg:col-span-1">
                  {p.lots.map((l) => (
                    <span key={l.id} className="inline-flex items-baseline gap-1.5 rounded-lg bg-muted px-2.5 py-1 text-sm">
                      <b>{l.itemName}</b>
                      <span className="text-muted-foreground">{qty(l.quantity, l.unit)}</span>
                    </span>
                  ))}
                </span>
                <span className="truncate text-sm text-muted-foreground">{start ? "Stock de départ" : p.supplier || "—"}</span>
                <span className="text-right text-base font-extrabold tabular-nums text-orange-800 dark:text-orange-300">− {dt(p.invested)}</span>
                <span>
                  <span
                    className={cn(
                      "inline-block whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-bold",
                      isDue(p)
                        ? "bg-orange-100 text-orange-800 dark:bg-orange-950/50 dark:text-orange-300"
                        : start
                          ? "bg-muted text-muted-foreground"
                          : "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300"
                    )}
                  >
                    {start ? "Stock de départ · pas de dépense" : payLabel({ paid: !isDue(p), source: p.source })}
                    {p.paidAt ? ` · ${day(p.paidAt)}` : ""}
                  </span>
                </span>
                <span className="flex items-center justify-end gap-1.5 text-[13px] font-semibold text-muted-foreground">
                  {open ? "Fermer" : "Détails"}
                  <ChevronDown className={cn("h-4 w-4 transition-transform duration-300 motion-reduce:transition-none", open && "rotate-180")} />
                </span>
              </button>

              {isDue(p) && !paying ? (
                <div className="flex flex-wrap items-center gap-2 px-4 pb-3">
                  <span className="text-[13px] text-orange-800 dark:text-orange-300">Déjà compté en dépense. Pas encore payé au fournisseur.</span>
                  <span className="flex-1" />
                  <Button size="sm" className="rounded-xl bg-emerald-600 font-bold text-white hover:bg-emerald-700" onClick={() => setPayingId(p.id)}>
                    Payer {dt(p.invested)}
                  </Button>
                </div>
              ) : null}
              {paying ? (
                <div className="mx-4 mb-3 flex animate-in flex-wrap items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 fade-in-0 duration-200 motion-reduce:animate-none dark:border-emerald-900 dark:bg-emerald-950/30">
                  <b className="text-sm text-emerald-900 dark:text-emerald-200">D’où sort l’argent ?</b>
                  {SOURCES.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      aria-pressed={source === s.id}
                      onClick={() => setSource(s.id)}
                      className={cn(chip(false), source === s.id && "border-emerald-600 bg-emerald-600 text-white")}
                    >
                      {s.label}
                    </button>
                  ))}
                  <span className="text-[13px] text-emerald-900 dark:text-emerald-200">Payé aujourd’hui</span>
                  <span className="flex-1" />
                  <Button size="sm" variant="ghost" onClick={() => setPayingId(null)}>
                    Annuler
                  </Button>
                  <Button size="sm" className="rounded-xl bg-emerald-600 font-bold text-white hover:bg-emerald-700" disabled={payMut.isPending} onClick={() => payMut.mutate(p)}>
                    Confirmer le paiement
                  </Button>
                </div>
              ) : null}

              <div className={cn("grid transition-[grid-template-rows] duration-300 ease-out motion-reduce:transition-none", open ? "grid-rows-[1fr]" : "grid-rows-[0fr]")}>
                <div className="overflow-hidden" inert={!open}>
                  <div className="mx-4 mb-4 space-y-3 rounded-xl border border-indigo-100 bg-indigo-50/40 p-3 dark:border-indigo-900 dark:bg-indigo-950/20">
                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[620px] text-sm">
                        <thead className="text-left text-[11px] uppercase tracking-wide text-muted-foreground">
                          <tr>
                            <th className="py-1.5 font-bold">Article</th>
                            <th className="font-bold">Ajouté au stock</th>
                            <th className="font-bold">Prix payé</th>
                            <th className="font-bold">Prix unitaire</th>
                            <th className="font-bold">Vs achat d’avant</th>
                            <th />
                          </tr>
                        </thead>
                        <tbody>
                          {p.lots.map((l) => {
                            const unit = l.quantity > 0 ? l.price / l.quantity : 0;
                            const prev = prevUnit.get(l.id);
                            const diff = prev != null ? unit - prev : null;
                            const same = diff != null && Math.abs(diff) < prev! * 0.005;
                            return (
                              <tr key={l.id} className="border-t border-indigo-100 dark:border-indigo-900">
                                <td className="py-2 font-bold">{l.itemName}</td>
                                <td className="font-bold text-indigo-700 dark:text-indigo-300">+ {qty(l.quantity, l.unit)}</td>
                                <td className="tabular-nums">{dt(l.price)}</td>
                                <td className="tabular-nums">{perBuyUnit(unit, l.unit)}</td>
                                <td
                                  className={cn(
                                    "text-[13px] font-semibold",
                                    diff == null || same ? "text-muted-foreground" : diff > 0 ? "text-amber-700" : "text-emerald-700"
                                  )}
                                >
                                  {diff == null
                                    ? "premier achat"
                                    : same
                                      ? "même prix"
                                      : `${diff > 0 ? "+" : "−"} ${perBuyUnit(Math.abs(diff), l.unit)} ${diff > 0 ? "plus cher" : "moins cher"}`}
                                </td>
                                <td className="text-right">
                                  <Button size="sm" variant="outline" className="h-8 rounded-lg" onClick={() => onEdit({ purchaseId: p.id, lotId: l.id })}>
                                    <Pencil className="h-3.5 w-3.5" /> Modifier
                                  </Button>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 border-t border-indigo-100 pt-3 dark:border-indigo-900">
                      <Button size="sm" variant="outline" className="rounded-xl" onClick={onOpenLots}>
                        Voir la rentabilité (Stock › Par paquet)
                      </Button>
                      <span className="flex-1" />
                      <Button
                        size="sm"
                        variant="outline"
                        className="rounded-xl border-rose-200 text-rose-700 hover:bg-rose-50 dark:border-rose-900 dark:text-rose-300"
                        onClick={() => setDeleteId(p.id)}
                      >
                        <Trash2 className="h-3.5 w-3.5" /> Supprimer
                      </Button>
                    </div>
                    {deleteId === p.id ? (
                      <div
                        role="alertdialog"
                        aria-label="Confirmer la suppression"
                        className="flex animate-in flex-wrap items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 fade-in-0 duration-200 motion-reduce:animate-none dark:border-rose-900 dark:bg-rose-950/30"
                      >
                        <span className="text-sm text-rose-800 dark:text-rose-300">
                          Supprimer l’achat du {day(p.date)} ?{p.dailyExpenseId ? ` Sa dépense de ${dt(p.invested)} part aussi de Finance,` : ""} et le stock baisse.
                        </span>
                        <span className="flex-1" />
                        <Button size="sm" variant="outline" onClick={() => setDeleteId(null)}>
                          Garder
                        </Button>
                        <Button size="sm" className="bg-rose-600 text-white hover:bg-rose-700" disabled={removeMut.isPending} onClick={() => removeMut.mutate(p)}>
                          Supprimer l’achat
                        </Button>
                      </div>
                    ) : null}
                  </div>
                </div>
              </div>
            </div>
          );
        })}
        {!list.length ? <p className="px-4 py-10 text-center text-sm text-muted-foreground">Aucun achat ici. Change le mois ou le filtre.</p> : null}
        <ListPager page={paged.page} lastPage={paged.lastPage} total={paged.total} onPage={paged.setPage} />
      </div>

      <Dialog open={info} onOpenChange={setInfo}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Comment c’est compté</DialogTitle>
          </DialogHeader>
          <div className="space-y-2 text-sm leading-relaxed">
            <p>
              Un achat = une <b>dépense</b> dans Finance, le jour de l’achat, même si tu paies plus tard.
            </p>
            <p>« À payer » = tu dois encore l’argent au fournisseur. « Payer » dit quand et d’où il sort.</p>
            <p>
              Le <b>prix unitaire</b> sert au coût moyen : tous les achats d’un article ÷ la quantité achetée.
            </p>
            <p>« Stock de départ » = ce que tu avais déjà : pas une dépense.</p>
          </div>
        </DialogContent>
      </Dialog>
    </section>
  );
}
