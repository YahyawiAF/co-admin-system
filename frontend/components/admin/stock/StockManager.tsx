"use client";

import { useMemo, useState } from "react";
import { differenceInCalendarDays } from "date-fns";
import { toast } from "sonner";
import { ClipboardCheck, History, Info, Pencil, ShoppingCart } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ListPager, usePaged } from "@/components/ui/list-pager";
import { cn } from "@/lib/utils";
import { stockApi, type StockCountReason, type StockItemRow, type StockOverview } from "@/lib/api/resources";
import { itemBuys, today } from "./buys";
import { COUNT_REASONS } from "./ItemDialogs";
import { countUnit, dt, parseNum, qty } from "./stock-ui";

type Status = "out" | "low" | "ok";
const ago = (d: number) => (d <= 0 ? "aujourd’hui" : d === 1 ? "hier" : `il y a ${d} jours`);
type Mode = "list" | "count" | "fill";
/** Days the suggested purchase should last */
const FILL_DAYS = 14;

function statusOf(it: StockItemRow): Status {
  if (it.hasLots && it.left <= 0) return "out";
  if (it.daysLeft != null && it.daysLeft < 7) return "low";
  return "ok";
}
const STATUS = {
  out: { label: "En rupture", dot: "bg-rose-500", bar: "bg-rose-500", pill: "bg-rose-100 text-rose-800 dark:bg-rose-950/50 dark:text-rose-300" },
  low: { label: "Bientôt fini", dot: "bg-amber-500", bar: "bg-amber-500", pill: "bg-amber-100 text-amber-900 dark:bg-amber-950/50 dark:text-amber-300" },
  ok: { label: "OK", dot: "bg-indigo-500", bar: "bg-indigo-500", pill: "bg-indigo-50 text-indigo-800 dark:bg-indigo-950/50 dark:text-indigo-300" },
} as const;

const chip = (on: boolean) =>
  cn(
    "inline-flex min-h-9 items-center gap-1.5 whitespace-nowrap rounded-full border px-3.5 text-[13px] font-semibold transition-colors duration-200 motion-reduce:transition-none",
    on ? "border-foreground bg-foreground text-background" : "bg-background text-muted-foreground hover:border-indigo-300"
  );

/** Last purchase of an item = its pack (24 bouteilles, 6 L…) and pack price; none → bought one by one. */
function packOf(overview: StockOverview, it: StockItemRow) {
  const last = itemBuys(overview, it.id).pop();
  return last
    ? { size: last.quantity, price: last.price, supplier: last.supplier, label: qty(last.quantity, it.unit) }
    : { size: countUnit(it.unit).factor, price: it.unitCost * countUnit(it.unit).factor, supplier: null, label: null };
}

/** Stock › Ce qu'il reste: the list, « Faire l'inventaire » and « Remplir le stock ». */
export function StockManager({
  overview,
  onCount,
  onBuy,
  onEdit,
  onWhy,
  onHistory,
  onChanged,
  aside,
}: {
  overview: StockOverview;
  onCount: (i: StockItemRow) => void;
  onBuy: (itemId: string) => void;
  onEdit: (i: StockItemRow) => void;
  onWhy: (itemId: string) => void;
  onHistory: (i: StockItemRow) => void;
  onChanged: () => void;
  /** Shown next to the list (Corrections de stock) */
  aside?: React.ReactNode;
}) {
  const [mode, setMode] = useState<Mode>("list");
  const [filter, setFilter] = useState<"all" | Status>("all");
  const toBuy = overview.items.filter((i) => statusOf(i) !== "ok").length;
  const lastCount = overview.losses[0]?.date;
  const list = overview.items.filter((i) => filter === "all" || statusOf(i) === filter);
  const paged = usePaged(list, 20, filter);

  if (mode === "count") return <CountAll overview={overview} onBack={() => setMode("list")} onChanged={onChanged} />;
  if (mode === "fill") return <FillStock overview={overview} onBack={() => setMode("list")} onChanged={onChanged} />;

  return (
    <div className="space-y-4">
      <div className="grid gap-3 md:grid-cols-2">
        <button
          type="button"
          onClick={() => setMode("count")}
          disabled={!overview.items.length}
          className="flex items-center gap-4 rounded-2xl border-2 border-indigo-200 bg-indigo-50 p-4 text-left transition-[transform,box-shadow] duration-200 hover:-translate-y-0.5 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 disabled:opacity-50 motion-reduce:transition-none dark:border-indigo-900 dark:bg-indigo-950/30"
        >
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-indigo-600 text-white">
            <ClipboardCheck className="h-6 w-6" />
          </span>
          <span className="space-y-0.5">
            <b className="block text-lg text-indigo-950 dark:text-indigo-100">Faire l’inventaire</b>
            <span className="block text-sm text-indigo-900 dark:text-indigo-200">Compte ce qu’il reste vraiment. L’appli corrige et note les pertes.</span>
            <span className="block text-xs font-bold text-indigo-700 dark:text-indigo-300">
              {lastCount
                ? `Dernière correction : ${ago(differenceInCalendarDays(new Date(), new Date(lastCount)))}`
                : "Jamais fait"}
            </span>
          </span>
        </button>
        <button
          type="button"
          onClick={() => setMode("fill")}
          disabled={!overview.items.length}
          className="flex items-center gap-4 rounded-2xl border-2 border-orange-200 bg-orange-50 p-4 text-left transition-[transform,box-shadow] duration-200 hover:-translate-y-0.5 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-400 disabled:opacity-50 motion-reduce:transition-none dark:border-orange-900 dark:bg-orange-950/30"
        >
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-orange-600 text-white">
            <ShoppingCart className="h-6 w-6" />
          </span>
          <span className="space-y-0.5">
            <b className="block text-lg text-orange-950 dark:text-orange-100">Remplir le stock</b>
            <span className="block text-sm text-orange-900 dark:text-orange-200">La liste de courses est prête : ce qui manque, combien acheter.</span>
            <span className="block text-xs font-bold text-orange-700 dark:text-orange-300">
              {toBuy ? `${toBuy} article${toBuy > 1 ? "s" : ""} à racheter` : "Rien ne manque"}
            </span>
          </span>
        </button>
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0 space-y-3">
          <div className="flex flex-wrap gap-2" role="group" aria-label="Filtrer par état">
            {(["all", "out", "low", "ok"] as const).map((id) => {
              const n = id === "all" ? overview.items.length : overview.items.filter((i) => statusOf(i) === id).length;
              return (
                <button key={id} type="button" aria-pressed={filter === id} onClick={() => setFilter(id)} className={chip(filter === id)}>
                  {id !== "all" ? <span className={cn("h-2.5 w-2.5 rounded-[3px]", STATUS[id].dot)} aria-hidden /> : null}
                  {id === "all" ? "Tout" : STATUS[id].label} ({n})
                </button>
              );
            })}
          </div>
          <div className="overflow-hidden rounded-2xl border bg-card">
            {paged.pageItems.map((it, i) => {
              const st = statusOf(it);
              const pack = packOf(overview, it);
              const pct = Math.min(100, Math.round((it.left / Math.max(pack.size, it.left, 1)) * 100));
              return (
                <div
                  key={it.id}
                  style={{ animationDelay: `${Math.min(i, 8) * 30}ms` }}
                  className="grid animate-in grid-cols-1 items-center gap-3 border-b px-4 py-3 fade-in-0 slide-in-from-bottom-1 fill-mode-both duration-300 last:border-0 motion-reduce:animate-none md:grid-cols-[minmax(0,1.4fr)_minmax(0,1.3fr)_130px_auto]"
                >
                  <div className="min-w-0">
                    <b className="block truncate">{it.name}</b>
                    <p className="flex items-center gap-1 truncate text-xs text-muted-foreground">
                      {it.kind === "UNIT" ? "Vendu tel quel" : it.usedBy.length ? `Ingrédient · ${it.usedBy.join(", ")}` : "Ingrédient"}
                      {it.hasLots ? (
                        <button
                          type="button"
                          aria-label={`Calcul du coût moyen de ${it.name}`}
                          onClick={() => onWhy(it.id)}
                          className="rounded-full p-0.5 text-indigo-600 transition-colors hover:bg-indigo-50 dark:hover:bg-indigo-950/50"
                        >
                          <Info className="h-3.5 w-3.5" />
                        </button>
                      ) : null}
                    </p>
                  </div>
                  <div className="space-y-1.5">
                    <b key={it.left} className="block animate-in tabular-nums fade-in-0 duration-200 motion-reduce:animate-none">
                      {qty(it.left, it.unit)}
                    </b>
                    <div className="h-2 overflow-hidden rounded-full bg-muted">
                      <div className={cn("h-full rounded-full transition-[width] duration-500 motion-reduce:transition-none", STATUS[st].bar)} style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                  <span className={cn("justify-self-start whitespace-nowrap rounded-full px-3 py-1 text-xs font-bold md:justify-self-center", STATUS[st].pill)}>
                    {st === "out" ? "Rupture" : it.daysLeft != null ? `~${Math.max(1, Math.round(it.daysLeft))} jours` : it.hasLots ? "pas de vente" : "pas d’achat"}
                  </span>
                  <div className="flex flex-wrap justify-end gap-1.5">
                    <Button size="sm" variant="outline" className="h-9 rounded-lg" onClick={() => onHistory(it)}>
                      <History className="h-3.5 w-3.5" /> Historique
                    </Button>
                    <Button size="sm" variant="outline" className="h-9 rounded-lg" disabled={!it.hasLots} onClick={() => onCount(it)}>
                      <ClipboardCheck className="h-3.5 w-3.5" /> Corriger
                    </Button>
                    <Button
                      size="sm"
                      className={cn(
                        "h-9 rounded-lg",
                        st === "ok"
                          ? "border border-orange-200 bg-background text-orange-800 hover:bg-orange-50 dark:border-orange-900 dark:text-orange-300"
                          : "bg-orange-600 text-white hover:bg-orange-700"
                      )}
                      onClick={() => onBuy(it.id)}
                    >
                      + Racheter
                    </Button>
                    <Button size="icon" variant="ghost" className="h-9 w-9" aria-label={`Modifier ${it.name}`} onClick={() => onEdit(it)}>
                      <Pencil className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
              );
            })}
            {!list.length ? (
              <p className="px-4 py-10 text-center text-sm text-muted-foreground">
                {overview.items.length ? "Rien ici." : "Aucun article. Clique sur « + Ingrédient » : café grain, lait, gobelets, eau…"}
              </p>
            ) : null}
            <ListPager page={paged.page} lastPage={paged.lastPage} total={paged.total} onPage={paged.setPage} />
          </div>
        </div>
        {aside ? <aside className="space-y-3">{aside}</aside> : null}
      </div>
    </div>
  );
}

/** Sticky bar at the bottom of the inventory and restock screens */
function ActionBar({ children }: { children: React.ReactNode }) {
  return (
    <div className="sticky bottom-4 z-10 max-sm:bottom-28 flex animate-in flex-wrap items-center gap-3 rounded-2xl bg-slate-900 px-4 py-3 text-white shadow-xl fade-in-0 slide-in-from-bottom-2 duration-300 motion-reduce:animate-none dark:bg-slate-800">
      {children}
    </div>
  );
}

function ScreenHead({ title, text, tone, onBack }: { title: string; text: string; tone: "indigo" | "orange"; onBack: () => void }) {
  return (
    <div className="flex flex-wrap items-end gap-3">
      <Button variant="outline" className="rounded-xl" onClick={onBack}>
        ← Retour
      </Button>
      <div className="min-w-0 flex-1">
        <h2 className={cn("text-xl font-extrabold", tone === "indigo" ? "text-indigo-950 dark:text-indigo-100" : "text-orange-950 dark:text-orange-100")}>{title}</h2>
        <p className="text-sm text-muted-foreground">{text}</p>
      </div>
    </div>
  );
}

/** Count every item in one go; only the ones typed are saved. */
function CountAll({ overview, onBack, onChanged }: { overview: StockOverview; onBack: () => void; onChanged: () => void }) {
  const items = overview.items.filter((i) => i.hasLots);
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [reasons, setReasons] = useState<Record<string, StockCountReason>>({});
  const [saving, setSaving] = useState(false);

  const rows = items.map((it) => {
    const cu = countUnit(it.unit);
    const raw = typed[it.id];
    const real = raw != null && raw.trim() !== "" ? parseNum(raw) * cu.factor : null;
    const gap = real != null && Number.isFinite(real) ? real - it.left : null;
    return { it, cu, raw: raw ?? "", real, gap };
  });
  const counted = rows.filter((r) => r.gap != null);
  const loss = counted.reduce((s, r) => s + (r.gap! < 0 && (reasons[r.it.id] ?? "CASSE") !== "ERREUR" ? -r.gap! * r.it.unitCost : 0), 0);
  const step = (r: (typeof rows)[number], dir: 1 | -1) => {
    const base = r.real ?? r.it.left;
    const unitStep = r.it.unit === "pc" ? 1 : r.cu.factor === 1000 ? 250 : 50;
    const next = Math.max(0, base + dir * unitStep) / r.cu.factor;
    setTyped({ ...typed, [r.it.id]: String(+next.toFixed(3)).replace(".", ",") });
  };

  const save = async () => {
    setSaving(true);
    try {
      for (const r of counted) {
        if (Math.abs(r.gap!) < 1e-6) continue;
        await stockApi.count(r.it.id, r.real!, "Inventaire", reasons[r.it.id] ?? "CASSE");
      }
      toast.success(`Inventaire enregistré : ${counted.length} article${counted.length > 1 ? "s" : ""} compté${counted.length > 1 ? "s" : ""}.`);
      onChanged();
      onBack();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="animate-in space-y-4 fade-in-0 slide-in-from-bottom-1 duration-300 motion-reduce:animate-none">
      <ScreenHead
        tone="indigo"
        title="Inventaire du jour"
        text="Compte sur l’étagère, tape le chiffre. Laisse vide ce que tu ne comptes pas."
        onBack={onBack}
      />
      <div className="overflow-hidden rounded-2xl border border-indigo-200 bg-card dark:border-indigo-900">
        <div className="hidden grid-cols-[minmax(0,1.3fr)_130px_230px_140px_minmax(0,1.2fr)] gap-4 border-b bg-muted/40 px-4 py-2 text-[11px] font-bold uppercase tracking-wide text-muted-foreground md:grid">
          <span>Article</span>
          <span>L’appli pense</span>
          <span>J’ai compté</span>
          <span>Écart</span>
          <span>Pourquoi ?</span>
        </div>
        {rows.map((r) => {
          const g = r.gap;
          return (
            <div
              key={r.it.id}
              className={cn(
                "grid grid-cols-2 items-center gap-3 border-b px-4 py-3 transition-colors duration-300 last:border-0 motion-reduce:transition-none md:grid-cols-[minmax(0,1.3fr)_130px_230px_140px_minmax(0,1.2fr)]",
                g == null ? "" : g < -1e-6 ? "bg-rose-50/70 dark:bg-rose-950/20" : g > 1e-6 ? "bg-emerald-50/70 dark:bg-emerald-950/20" : "bg-indigo-50/40 dark:bg-indigo-950/20"
              )}
            >
              <b className="truncate">{r.it.name}</b>
              <span className="text-muted-foreground tabular-nums">{qty(r.it.left, r.it.unit)}</span>
              <div className="flex items-center gap-1.5">
                <Button size="icon" variant="outline" className="h-10 w-10 shrink-0" aria-label={`Moins de ${r.it.name}`} onClick={() => step(r, -1)}>
                  −
                </Button>
                <Input
                  inputMode="decimal"
                  aria-label={`Compté : ${r.it.name} (${r.cu.label})`}
                  className="h-10 w-20 text-center font-bold tabular-nums"
                  placeholder="—"
                  value={r.raw}
                  onChange={(e) => setTyped({ ...typed, [r.it.id]: e.target.value })}
                />
                <Button size="icon" variant="outline" className="h-10 w-10 shrink-0" aria-label={`Plus de ${r.it.name}`} onClick={() => step(r, 1)}>
                  +
                </Button>
                <span className="text-xs text-muted-foreground">{r.cu.label}</span>
              </div>
              <b
                className={cn(
                  "tabular-nums",
                  g == null || Math.abs(g) < 1e-6 ? "text-muted-foreground" : g < 0 ? "text-rose-700 dark:text-rose-300" : "text-emerald-700 dark:text-emerald-300"
                )}
              >
                {g == null ? "—" : Math.abs(g) < 1e-6 ? "0" : `${g > 0 ? "+" : "−"} ${qty(Math.abs(g), r.it.unit)}`}
              </b>
              {g != null && Math.abs(g) >= 1e-6 ? (
                <select
                  aria-label={`Raison de l’écart : ${r.it.name}`}
                  value={reasons[r.it.id] ?? "CASSE"}
                  onChange={(e) => setReasons({ ...reasons, [r.it.id]: e.target.value as StockCountReason })}
                  className="h-10 rounded-lg border bg-background px-2 text-sm font-semibold"
                >
                  {COUNT_REASONS.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.label}
                    </option>
                  ))}
                </select>
              ) : (
                <span className="text-[13px] text-muted-foreground">{g == null ? "Pas compté" : "Juste ✓"}</span>
              )}
            </div>
          );
        })}
      </div>
      <ActionBar>
        <b>
          {counted.length} / {items.length} comptés
        </b>
        <span className="text-indigo-200">{loss > 0 ? `Pertes trouvées : ${dt(loss)}` : "Aucune perte pour l’instant"}</span>
        <span className="flex-1" />
        <Button variant="ghost" className="text-white hover:bg-white/10 hover:text-white" onClick={onBack}>
          Annuler
        </Button>
        <Button className="rounded-xl bg-indigo-500 font-bold text-white hover:bg-indigo-400" disabled={!counted.length || saving} onClick={save}>
          Enregistrer l’inventaire
        </Button>
      </ActionBar>
    </div>
  );
}

/** Shopping list: what is low, enough for two weeks, in whole packs like the last purchase. */
function FillStock({ overview, onBack, onChanged }: { overview: StockOverview; onBack: () => void; onChanged: () => void }) {
  const base = useMemo(
    () =>
      overview.items.map((it) => {
        const pack = packOf(overview, it);
        const need = Math.max(0, it.dailyUse * FILL_DAYS - it.left);
        return { it, pack, suggested: Math.max(1, Math.ceil(need / pack.size)) };
      }),
    [overview]
  );
  const [packs, setPacks] = useState<Record<string, number>>(() => Object.fromEntries(base.map((b) => [b.it.id, b.suggested])));
  const [picked, setPicked] = useState<Record<string, boolean>>(() => Object.fromEntries(base.map((b) => [b.it.id, statusOf(b.it) !== "ok"])));
  const [paid, setPaid] = useState(true);
  const [saving, setSaving] = useState(false);

  const chosen = base.filter((b) => picked[b.it.id]);
  const total = chosen.reduce((s, b) => s + packs[b.it.id] * b.pack.price, 0);

  const save = async () => {
    setSaving(true);
    try {
      // One purchase per supplier, like the paper receipts
      const bySupplier = new Map<string, typeof chosen>();
      for (const b of chosen) {
        const k = b.pack.supplier ?? "";
        bySupplier.set(k, [...(bySupplier.get(k) ?? []), b]);
      }
      for (const [supplier, lines] of bySupplier) {
        await stockApi.createPurchase({
          date: today(),
          source: "CAISSE",
          paid,
          supplier: supplier || undefined,
          lines: lines.map((b) => ({ stockItemId: b.it.id, quantity: packs[b.it.id] * b.pack.size, price: Math.round(packs[b.it.id] * b.pack.price * 1000) / 1000 })),
        });
      }
      toast.success(`Achat de ${dt(total)} enregistré${paid ? "" : " (à payer)"}. Le stock monte, la dépense va dans Finance.`);
      onChanged();
      onBack();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="animate-in space-y-4 fade-in-0 slide-in-from-bottom-1 duration-300 motion-reduce:animate-none">
      <ScreenHead
        tone="orange"
        title="Remplir le stock"
        text={`Coché = à acheter. Quantité proposée = de quoi tenir ${FILL_DAYS} jours au rythme actuel, par paquet comme ton dernier achat.`}
        onBack={onBack}
      />
      <div className="overflow-hidden rounded-2xl border border-orange-200 bg-card dark:border-orange-900">
        <div className="hidden grid-cols-[36px_minmax(0,1.4fr)_120px_230px_130px_minmax(0,1fr)] gap-4 border-b bg-muted/40 px-4 py-2 text-[11px] font-bold uppercase tracking-wide text-muted-foreground md:grid">
          <span />
          <span>Article</span>
          <span>Il reste</span>
          <span>J’achète</span>
          <span>Prix (dernier)</span>
          <span>Fournisseur</span>
        </div>
        {base.map(({ it, pack }) => {
          const on = !!picked[it.id];
          const n = packs[it.id];
          const st = statusOf(it);
          return (
            <div
              key={it.id}
              className={cn(
                "grid grid-cols-[36px_1fr] items-center gap-3 border-b px-4 py-3 transition-opacity duration-200 last:border-0 motion-reduce:transition-none md:grid-cols-[36px_minmax(0,1.4fr)_120px_230px_130px_minmax(0,1fr)]",
                !on && "opacity-55"
              )}
            >
              <input
                type="checkbox"
                className="h-5 w-5 accent-orange-600"
                checked={on}
                aria-label={`Acheter ${it.name}`}
                onChange={() => setPicked({ ...picked, [it.id]: !on })}
              />
              <div className="min-w-0">
                <b className="block truncate">{it.name}</b>
                <p className={cn("text-xs font-bold", st === "out" ? "text-rose-700" : st === "low" ? "text-amber-700" : "text-muted-foreground")}>
                  {st === "out" ? "Rupture" : it.daysLeft != null ? `Tient ~${Math.max(1, Math.round(it.daysLeft))} j` : "Pas de vente récente"}
                </p>
              </div>
              <span className="tabular-nums">{qty(it.left, it.unit)}</span>
              <div className="flex items-center gap-1.5">
                <Button
                  size="icon"
                  variant="outline"
                  className="h-10 w-10 shrink-0"
                  aria-label={`Moins de ${it.name}`}
                  onClick={() => setPacks({ ...packs, [it.id]: Math.max(1, n - 1) })}
                >
                  −
                </Button>
                <span className="min-w-[88px] text-center">
                  <b className="block tabular-nums">{qty(n * pack.size, it.unit)}</b>
                  {pack.label ? <span className="text-[11px] text-muted-foreground">{n} × {pack.label}</span> : null}
                </span>
                <Button
                  size="icon"
                  variant="outline"
                  className="h-10 w-10 shrink-0"
                  aria-label={`Plus de ${it.name}`}
                  onClick={() => {
                    setPacks({ ...packs, [it.id]: n + 1 });
                    setPicked({ ...picked, [it.id]: true });
                  }}
                >
                  +
                </Button>
              </div>
              <span className="tabular-nums">{dt(n * pack.price)}</span>
              <span className="truncate text-[13px] text-muted-foreground">{pack.supplier || "—"}</span>
            </div>
          );
        })}
      </div>
      <ActionBar>
        <b>
          {chosen.length} article{chosen.length > 1 ? "s" : ""}
        </b>
        <span className="text-orange-200">Total : {dt(total)}</span>
        <span className="flex-1" />
        <div className="flex gap-1.5" role="group" aria-label="Paiement">
          {[
            [true, "Payé · Caisse"],
            [false, "À payer"],
          ].map(([v, label]) => (
            <button
              key={String(v)}
              type="button"
              aria-pressed={paid === v}
              onClick={() => setPaid(v as boolean)}
              className={cn(
                "min-h-9 rounded-full border px-3.5 text-[13px] font-semibold transition-colors duration-200 motion-reduce:transition-none",
                paid === v ? "border-white bg-white text-slate-900" : "border-white/30 text-white hover:border-white/60"
              )}
            >
              {label as string}
            </button>
          ))}
        </div>
        <Button className="rounded-xl bg-orange-600 font-bold text-white hover:bg-orange-500" disabled={!chosen.length || saving} onClick={save}>
          Enregistrer l’achat
        </Button>
      </ActionBar>
    </div>
  );
}
