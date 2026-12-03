"use client";

import { useState } from "react";
import { format } from "date-fns";
import { fr } from "date-fns/locale";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { AlertTriangle, History } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { ListPager, usePaged } from "@/components/ui/list-pager";
import { cn } from "@/lib/utils";
import { stockApi, type StockCountReason, type StockItemRow, type StockMove, type StockOverview } from "@/lib/api/resources";
import { buyUnit, countUnit, dt, parseNum, qty } from "./stock-ui";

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
const times = (r: number) => (r >= 10 ? Math.round(r) : Math.round(r * 10) / 10).toLocaleString("fr-FR");
/** Is a loss: count that took stock out, not marked as a typing mistake */
const isLoss = (m: { type: StockMove["type"]; reason?: StockCountReason | null }, delta: number) =>
  (m.type === "CORRECTION" || m.type === "PERTE") && delta < 0 && m.reason !== "ERREUR";

function useMoves() {
  return useQuery({ queryKey: movesKey, queryFn: () => stockApi.moves(), refetchInterval: 30_000 });
}

/**
 * Lines that look like a typing mistake: a purchase 3× cheaper or dearer than the other ones,
 * or a loss bigger than 3 days of sales.
 */
function flagOf(m: StockMove, item: StockItemRow | undefined, sameItem: StockMove[]): string | null {
  if (!item) return null;
  if (m.type === "ACHAT" && m.price != null && m.delta > 0) {
    const others = sameItem.filter((x) => x.type === "ACHAT" && x.id !== m.id && x.price != null && x.delta > 0).map((x) => x.price! / x.delta);
    if (!others.length) return null;
    const usual = others.sort((a, b) => a - b)[Math.floor(others.length / 2)];
    const unit = m.price / m.delta;
    const bu = buyUnit(item.unit);
    const label = `${(unit * bu.factor).toLocaleString("fr-FR", { maximumFractionDigits: 3 })} DT / ${bu.label}`;
    if (unit < usual / 3) return `${label} : ${times(usual / unit)} fois moins cher que d’habitude. Faute de frappe ?`;
    if (unit > usual * 3) return `${label} : ${times(unit / usual)} fois plus cher que d’habitude. Faute de frappe ?`;
  }
  if (isLoss(m, m.delta) && item.dailyUse > 0 && -m.delta > item.dailyUse * 3) {
    return `${qty(-m.delta, item.unit)} d’un coup : ${times(-m.delta / item.dailyUse)} jours de ventes. Faute de frappe ?`;
  }
  return null;
}

function TypePill({ type }: { type: StockMove["type"] }) {
  return <span className={cn("inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-bold", TYPE[type].pill)}>{TYPE[type].label}</span>;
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
        <p className="mr-auto text-[13px] text-muted-foreground">Tout ce qui a fait bouger le stock, du plus récent au plus ancien. Clique sur un article pour corriger.</p>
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
                const flag = flagOf(m, it, moves.filter((x) => x.itemId === m.itemId));
                const { className, style } = enter(i);
                return (
                  <tr key={m.id} style={style} className={cn(className, "border-b transition-colors last:border-0 hover:bg-indigo-50/40 dark:hover:bg-indigo-950/20", flag && "bg-amber-50/60 dark:bg-amber-950/20")}>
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
                    <td className="px-4 py-2.5 text-muted-foreground">
                      {m.note}
                      {flag ? (
                        <span className="mt-0.5 flex items-start gap-1 font-semibold text-amber-800 dark:text-amber-300">
                          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {flag}
                        </span>
                      ) : null}
                    </td>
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

type Draft =
  | { kind: "adj"; mode: "recount" | "error" | "cancel" | null; counted: string }
  | { kind: "buy"; qty: string; price: string }
  | { kind: "sale" };

/** Side panel: one item's stock story; click a line to fix it, with what changes shown before saving. */
export function HistorySheet({
  item: picked,
  overview,
  onOpenChange,
  onOpenSales,
  onChanged,
}: {
  item: StockItemRow | null;
  overview: StockOverview;
  onOpenChange: (o: boolean) => void;
  onOpenSales: () => void;
  onChanged: () => void;
}) {
  const { data: moves = [], isLoading } = useMoves();
  // Fresh numbers after a fix (the picked row is a snapshot)
  const item = picked ? overview.items.find((i) => i.id === picked.id) ?? picked : null;
  const rows = item ? moves.filter((m) => m.itemId === item.id) : [];
  const paged = usePaged(rows, 20, item?.id);
  const [selId, setSelId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const unit = item?.unit ?? "pc";
  const cu = countUnit(unit);
  const bu = buyUnit(unit);

  const sum = (types: StockMove["type"][]) => rows.filter((m) => types.includes(m.type)).reduce((s, m) => s + m.delta, 0);
  const lines = [
    { label: "achetés", n: sum(["ACHAT"]) },
    { label: "vendus", n: sum(["VENTE"]) },
    { label: "corrections et pertes", n: sum(["CORRECTION", "PERTE"]) },
  ];
  const flags = new Map(rows.map((m) => [m.id, flagOf(m, item ?? undefined, rows)]));
  const flagCount = [...flags.values()].filter(Boolean).length;

  const select = (m: StockMove) => {
    if (selId === m.id) {
      setSelId(null);
      return;
    }
    setSelId(m.id);
    if (m.type === "ACHAT") setDraft({ kind: "buy", qty: String(+(m.delta / bu.factor).toFixed(3)).replace(".", ","), price: String(m.price ?? 0).replace(".", ",") });
    else if (m.type === "VENTE") setDraft({ kind: "sale" });
    else setDraft({ kind: "adj", mode: null, counted: String(+(m.after / cu.factor).toFixed(3)).replace(".", ",") });
  };

  /** New delta (and price) of the selected line under the draft, or null if nothing to save yet */
  type Change = { delta: number; price?: number; reason?: StockCountReason | null; counted?: number | null };
  const planned = (m: StockMove): Change | null => {
    if (!draft) return null;
    if (draft.kind === "buy") {
      const q = parseNum(draft.qty) * bu.factor;
      const p = parseNum(draft.price);
      return q > 0 && p >= 0 ? { delta: q, price: p } : null;
    }
    if (draft.kind === "adj") {
      if (draft.mode === "cancel") return { delta: 0, counted: null, reason: m.reason };
      if (draft.mode === "error") return { delta: m.delta, counted: m.counted ?? null, reason: "ERREUR" };
      if (draft.mode === "recount") {
        const real = parseNum(draft.counted) * cu.factor;
        if (!Number.isFinite(real) || real < 0) return null;
        return { delta: real - (m.after - m.delta), counted: real, reason: m.reason };
      }
    }
    return null;
  };

  /** Replays the item's moves with one line changed: stock today, money lost, average cost, spent. */
  const replay = (changeId?: string, change?: Change) => {
    let left = 0;
    let bought = 0;
    let paid = 0;
    let lost = 0;
    for (const m of [...rows].reverse()) {
      const c = m.id === changeId ? change : undefined;
      // A count sets the level: its gap follows from what was left just before
      const counted = c && "counted" in c ? c.counted : m.counted;
      const delta = (m.type === "CORRECTION" || m.type === "PERTE") && counted != null ? counted - left : c ? c.delta : m.delta;
      const reason = c && "reason" in c ? c.reason : m.reason;
      left = Math.max(0, left + delta);
      if (m.type === "ACHAT") {
        bought += delta;
        paid += c?.price ?? m.price ?? 0;
      }
      // Loss valued at the average cost so far, so fixing a purchase price moves it too
      if (isLoss({ type: m.type, reason }, delta)) lost += -delta * (bought > 0 ? paid / bought : item!.unitCost);
    }
    return { left, lost, avg: bought > 0 ? paid / bought : 0, paid };
  };

  const save = async (m: StockMove) => {
    const p = planned(m);
    if (!p || !item) return;
    setSaving(true);
    try {
      let undo: () => Promise<unknown>;
      if (m.type === "ACHAT") {
        await stockApi.updatePurchase(m.refId!, { lines: [{ lotId: m.lotId!, quantity: p.delta, price: p.price! }] });
        undo = () => stockApi.updatePurchase(m.refId!, { lines: [{ lotId: m.lotId!, quantity: m.delta, price: m.price ?? 0 }] });
      } else {
        await stockApi.updateAdjustment(m.refId!, { counted: p.counted ?? null, quantity: -p.delta, reason: p.reason ?? null });
        undo = () => stockApi.updateAdjustment(m.refId!, { counted: m.counted ?? null, quantity: -m.delta, reason: m.reason ?? null });
      }
      const before = replay();
      const after = replay(m.id, p);
      setSelId(null);
      onChanged();
      toast.success(`Ligne du ${day(m.date)} corrigée. Stock : ${qty(before.left, unit)} → ${qty(after.left, unit)}.`, {
        duration: 10_000,
        action: {
          label: "Rétablir",
          onClick: () =>
            void undo()
              .then(() => {
                toast.message("Ligne rétablie");
                onChanged();
              })
              .catch((e: Error) => toast.error(e.message)),
        },
      });
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Sheet
      open={!!item}
      onOpenChange={(o) => {
        if (!o) setSelId(null);
        onOpenChange(o);
      }}
    >
      <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-2xl">
        <SheetHeader className="border-b px-5 py-4">
          <SheetTitle className="flex items-center gap-2">
            <History className="h-5 w-5 text-indigo-600" />
            Historique · {item?.name}
          </SheetTitle>
          <SheetDescription>Le stock est faux ? Clique sur la ligne et corrige-la. Tu vois l’effet avant d’enregistrer.</SheetDescription>
        </SheetHeader>
        {item ? (
          <div className="flex flex-wrap gap-4 border-b bg-indigo-50/60 px-5 py-3 text-sm dark:bg-indigo-950/30">
            <div className="min-w-0 flex-1">
              <p className="mb-1 font-bold">Le calcul</p>
              {lines.map((l) => (
                <p key={l.label} className="tabular-nums">
                  {signed(l.n, unit)} {l.label}
                </p>
              ))}
              <p className="mt-1 border-t border-indigo-200 pt-1 font-bold tabular-nums dark:border-indigo-900">= {qty(item.left, unit)} aujourd’hui</p>
            </div>
            {flagCount ? (
              <div className="self-start rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
                <p className="text-xs font-bold">À vérifier</p>
                <b className="text-xl">{flagCount}</b>
              </div>
            ) : null}
          </div>
        ) : null}
        <div className="flex-1 overflow-y-auto px-5 py-2">
          {isLoading ? <Skeleton className="my-3 h-40 rounded-xl" /> : null}
          {!isLoading && !rows.length ? <p className="py-10 text-center text-sm text-muted-foreground">Rien encore pour cet article.</p> : null}
          {paged.pageItems.map((m, i) => {
            const { className, style } = enter(i);
            const flag = flags.get(m.id);
            const open = selId === m.id;
            const p = open ? planned(m) : null;
            const now = open ? replay() : null;
            const next = p ? replay(m.id, p) : null;
            return (
              <div key={m.id} style={style} className={cn(className, "border-b last:border-0")}>
                <button
                  type="button"
                  aria-expanded={open}
                  onClick={() => select(m)}
                  className={cn(
                    "flex w-full gap-3 rounded-lg px-2 py-3 text-left transition-colors duration-200 hover:bg-indigo-50/60 motion-reduce:transition-none dark:hover:bg-indigo-950/30",
                    open && "bg-indigo-50 shadow-[inset_4px_0_0_theme(colors.indigo.600)] dark:bg-indigo-950/40",
                    !open && flag && "bg-amber-50/70 dark:bg-amber-950/20"
                  )}
                >
                  <span className={cn("mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full", TYPE[m.type].dot)} aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center justify-between gap-2">
                      <TypePill type={m.type} />
                      <b className="tabular-nums">{signed(m.delta, unit)}</b>
                    </span>
                    <span className="mt-1 block text-[13px] text-muted-foreground">
                      {day(m.date)} · {m.note}
                      {m.reason === "ERREUR" && m.delta !== 0 ? " · pas une perte" : ""}
                    </span>
                    {flag ? (
                      <span className="mt-1 flex items-start gap-1 text-[13px] font-semibold text-amber-800 dark:text-amber-300">
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {flag}
                      </span>
                    ) : null}
                    <span className="block text-xs text-muted-foreground">
                      Reste après : <b className="text-foreground">{qty(m.after, unit)}</b>
                    </span>
                  </span>
                </button>

                <div className={cn("grid transition-[grid-template-rows] duration-300 ease-out motion-reduce:transition-none", open ? "grid-rows-[1fr]" : "grid-rows-[0fr]")}>
                  <div className="overflow-hidden" inert={!open}>
                    {open && draft ? (
                      <div className="mb-3 space-y-3 rounded-xl border border-indigo-200 bg-card p-3 dark:border-indigo-900">
                        {draft.kind === "adj" ? (
                          <div className="space-y-2" role="radiogroup" aria-label="Qu’est-ce qui s’est passé ?">
                            <p className="text-[13px] font-bold text-indigo-700 dark:text-indigo-300">Qu’est-ce qui s’est passé ?</p>
                            {(
                              [
                                ["recount", "Le chiffre compté était faux", "Tu tapes le bon chiffre. Le stock et la perte sont recalculés."],
                                ["error", "Le stock était faux, mais ce n’est pas une perte", "« Erreur de saisie » : le stock reste corrigé, aucune perte en argent."],
                                ["cancel", "Cette correction n’aurait pas dû exister", "On l’annule. Tu peux la rétablir juste après."],
                              ] as const
                            ).map(([id, label, help]) => (
                              <button
                                key={id}
                                type="button"
                                role="radio"
                                aria-checked={draft.mode === id}
                                onClick={() => setDraft({ ...draft, mode: id })}
                                className={cn(
                                  "flex w-full items-start gap-3 rounded-xl border-2 px-3 py-2.5 text-left transition-colors duration-200 motion-reduce:transition-none",
                                  draft.mode === id ? "border-indigo-600 bg-indigo-50 dark:bg-indigo-950/40" : "hover:border-indigo-300"
                                )}
                              >
                                <span
                                  className={cn(
                                    "mt-0.5 h-4 w-4 shrink-0 rounded-full border-2 transition-colors duration-200",
                                    draft.mode === id ? "border-indigo-600 bg-indigo-600 shadow-[inset_0_0_0_2px_white]" : "border-muted-foreground/40"
                                  )}
                                  aria-hidden
                                />
                                <span>
                                  <b className="block text-sm">{label}</b>
                                  <span className="block text-[13px] text-muted-foreground">{help}</span>
                                </span>
                              </button>
                            ))}
                            {draft.mode === "recount" ? (
                              <label className="flex animate-in items-center gap-2 text-sm font-semibold fade-in-0 duration-200 motion-reduce:animate-none">
                                En vrai, j’avais compté
                                <Input
                                  inputMode="decimal"
                                  className="h-10 w-24 text-center font-bold tabular-nums"
                                  value={draft.counted}
                                  onChange={(e) => setDraft({ ...draft, counted: e.target.value })}
                                />
                                {cu.label}
                              </label>
                            ) : null}
                          </div>
                        ) : draft.kind === "buy" ? (
                          <div className="flex flex-wrap gap-3">
                            <label className="text-[13px] font-bold text-indigo-700 dark:text-indigo-300">
                              Quantité ({bu.label})
                              <Input inputMode="decimal" className="mt-1 h-10 w-28 tabular-nums" value={draft.qty} onChange={(e) => setDraft({ ...draft, qty: e.target.value })} />
                            </label>
                            <label className="text-[13px] font-bold text-indigo-700 dark:text-indigo-300">
                              Prix payé (DT)
                              <Input inputMode="decimal" className="mt-1 h-10 w-28 tabular-nums" value={draft.price} onChange={(e) => setDraft({ ...draft, price: e.target.value })} />
                            </label>
                            <p className="w-full text-xs text-muted-foreground">Date, fournisseur, paiement : « Modifier » dans Achats.</p>
                          </div>
                        ) : (
                          <div className="space-y-2">
                            <p className="text-sm text-muted-foreground">Une vente se corrige dans Ventes (produit, quantité, prix). Le stock suit tout seul.</p>
                            <Button size="sm" variant="outline" className="rounded-xl" onClick={onOpenSales}>
                              Ouvrir les ventes
                            </Button>
                          </div>
                        )}

                        {now && next ? (
                          <div className="animate-in space-y-1.5 rounded-xl border border-indigo-100 bg-indigo-50/60 p-3 text-sm fade-in-0 duration-200 motion-reduce:animate-none dark:border-indigo-900 dark:bg-indigo-950/30">
                            <b>Ce qui va changer</b>
                            {(
                              [
                                ["Stock aujourd’hui", qty(now.left, unit), qty(next.left, unit)],
                                ["Pertes en argent", dt(now.lost), dt(next.lost)],
                                ["Coût moyen", dt(now.avg * bu.factor), dt(next.avg * bu.factor)],
                                ["Dépenses dans Finance", dt(now.paid), dt(next.paid)],
                              ] as const
                            ).map(([label, a, b]) => (
                              <div key={label} className="grid grid-cols-[minmax(0,1fr)_auto_auto_auto] items-center gap-2">
                                <span className="text-muted-foreground">{label}</span>
                                <span className={cn("tabular-nums text-muted-foreground", a !== b && "line-through")}>{a}</span>
                                <span aria-hidden className="text-muted-foreground">
                                  →
                                </span>
                                <b className={cn("tabular-nums", a !== b ? "text-indigo-700 dark:text-indigo-300" : "text-muted-foreground")}>{b}</b>
                              </div>
                            ))}
                          </div>
                        ) : null}

                        {draft.kind !== "sale" ? (
                          <div className="flex justify-end gap-2">
                            <Button size="sm" variant="ghost" onClick={() => setSelId(null)}>
                              Fermer
                            </Button>
                            <Button size="sm" className="rounded-xl bg-indigo-600 font-bold text-white hover:bg-indigo-700" disabled={!p || saving} onClick={() => save(m)}>
                              Enregistrer
                            </Button>
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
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
