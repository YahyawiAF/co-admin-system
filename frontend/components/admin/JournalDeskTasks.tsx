"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  Check,
  CheckCircle2,
  ChevronDown,
  Gift,
  ListChecks,
  RefreshCw,
  ShoppingCart,
  Sparkles,
  Trophy,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { SecondVisitGift } from "@/components/admin/SecondVisitGift";
import { deskTasksApi, type DeskTask } from "@/lib/api/resources";
import { formatDt } from "@/lib/session-pricing";
import { cn } from "@/lib/utils";

type Group = DeskTask["group"];

/** One group per kind of job, in this order. Gold = gifts only, violet = Directeur. */
const GROUPS: { id: Group; title: string; icon: LucideIcon; tile: string; bar: string }[] = [
  { id: "money", title: "Argent", icon: Wallet, tile: "from-rose-400 to-rose-600 text-white", bar: "bg-rose-500" },
  { id: "abo", title: "Abonnements", icon: RefreshCw, tile: "from-indigo-500 to-indigo-600 text-white", bar: "bg-indigo-500" },
  { id: "gift", title: "Cadeaux", icon: Gift, tile: "from-amber-300 to-amber-500 text-amber-950", bar: "bg-amber-400" },
  { id: "stock", title: "Stock", icon: ShoppingCart, tile: "from-sky-400 to-sky-600 text-white", bar: "bg-sky-500" },
  { id: "boss", title: "Directeur", icon: Sparkles, tile: "from-violet-500 to-fuchsia-600 text-white", bar: "bg-violet-500" },
];

const ACT_LABEL: Record<NonNullable<DeskTask["action"]>, string> = {
  pay: "Encaisser",
  caisse: "Clôturer",
  gift: "Offrir",
  buy: "Racheter",
  fill: "Remplir",
};

const MAIN_BTN =
  "h-11 shrink-0 rounded-full px-5 text-sm font-extrabold shadow-md transition-[transform,filter] duration-150 hover:-translate-y-0.5 hover:brightness-105 motion-reduce:transition-none";
const GRADIENT = "bg-gradient-to-br from-indigo-600 to-violet-600 text-white shadow-indigo-500/30";

/**
 * Journal header « À faire » button + wide side panel: today's desk jobs, grouped, one action each.
 * Ticks are saved (who + when); a job done through its button ticks itself once the app sees it done.
 */
export function JournalDeskTasks({
  onPay,
  onBuy,
  giftJournalId,
}: {
  onPay: (journalId: string) => void;
  onBuy: (stockItemId: string) => void;
  giftJournalId: (memberId: string) => string | null;
}) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [group, setGroup] = useState<Group | null>(null);
  const [doneOpen, setDoneOpen] = useState(false);
  const [leaving, setLeaving] = useState<Set<string>>(new Set());
  /** Jobs started from their button: ticked « auto » when they leave the open list */
  const started = useRef(new Map<string, string>());

  // Under ["journal"]: every Journal refresh (payment, check-out…) refreshes it too
  const { data } = useQuery({
    queryKey: ["journal", "desk-tasks"],
    queryFn: () => deskTasksApi.today(),
    refetchInterval: open ? 15_000 : 60_000,
  });
  const tasks = useMemo(() => data?.tasks ?? [], [data]);
  const openTasks = tasks.filter((t) => !t.done);
  const doneTasks = tasks.filter((t) => t.done);

  const tick = useMutation({
    mutationFn: deskTasksApi.tick,
    onSettled: () => qc.invalidateQueries({ queryKey: ["journal", "desk-tasks"] }),
    onError: (e: Error) => toast.error(e.message),
  });

  useEffect(() => {
    if (!data) return;
    const stillOpen = new Set(data.tasks.filter((t) => !t.done).map((t) => t.key));
    for (const [key, label] of started.current) {
      if (stillOpen.has(key)) continue;
      started.current.delete(key);
      tick.mutate({ key, label, done: true, auto: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  const markDone = (t: DeskTask) => {
    started.current.delete(t.key);
    setLeaving((s) => new Set(s).add(t.key));
    tick.mutate(
      { key: t.key, label: t.label, done: true },
      { onSettled: () => setLeaving((s) => { const n = new Set(s); n.delete(t.key); return n; }) }
    );
  };
  const start = (t: DeskTask) => started.current.set(t.key, t.label);

  const shownGroup = group && openTasks.some((t) => t.group === group) ? group : null;
  const groups = GROUPS.map((g) => ({ ...g, list: openTasks.filter((t) => t.group === g.id) }));
  const total = tasks.length;
  const ring = 169.6 * (1 - (total ? doneTasks.length / total : 0));

  const mainButton = (t: DeskTask) => {
    if (!t.action) return null;
    const cls = cn(MAIN_BTN, GRADIENT);
    if (t.action === "gift" && t.ref) {
      return (
        <SecondVisitGift
          memberId={t.ref}
          journalId={giftJournalId(t.ref)}
          name={t.label}
          orders={[]}
          trigger={(openGift) => (
            <button
              type="button"
              onClick={() => { start(t); openGift(); }}
              className={cn(MAIN_BTN, "bg-gradient-to-br from-amber-300 to-amber-500 text-amber-950 shadow-amber-500/40")}
            >
              Offrir
            </button>
          )}
        />
      );
    }
    if (t.action === "caisse") {
      return (
        <Link href={`/finance?tab=caisse&date=${t.ref}`} onClick={() => start(t)} className={cn(cls, "inline-flex items-center")}>
          Clôturer
        </Link>
      );
    }
    if (t.action === "fill") {
      return (
        <Link href="/products?tab=stock" onClick={() => start(t)} className={cn(cls, "inline-flex items-center")}>
          Remplir
        </Link>
      );
    }
    return (
      <button
        type="button"
        className={cls}
        onClick={() => {
          start(t);
          if (t.action === "pay" && t.ref) onPay(t.ref);
          if (t.action === "buy" && t.ref) onBuy(t.ref);
        }}
      >
        {ACT_LABEL[t.action]}
      </button>
    );
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={cn(
          "flex h-10 items-center gap-2 rounded-full pl-3.5 pr-1.5 text-sm font-extrabold transition-[transform,background-color] duration-200 hover:-translate-y-0.5 motion-reduce:transition-none",
          !data || openTasks.length
            ? cn("bg-gradient-to-br from-indigo-600 to-violet-600 text-white shadow-md shadow-indigo-500/30", openTasks.length && "motion-safe:animate-[desk-pulse_2.2s_ease-in-out_infinite]")
            : "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-300"
        )}
      >
        <ListChecks className="h-4 w-4" />
        À faire
        {data ? <span
          key={openTasks.length}
          className={cn(
            "grid h-7 min-w-7 place-items-center rounded-full px-2 text-sm font-black tabular-nums animate-in zoom-in-50 duration-300 motion-reduce:animate-none",
            openTasks.length ? "bg-white text-violet-700" : "bg-emerald-600 text-white"
          )}
        >
          {openTasks.length || <Check className="h-4 w-4" />}
        </span> : null}
      </button>

      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent
          side="right"
          className="flex w-full flex-col gap-0 overflow-hidden border-0 bg-[#f3f6fb] p-0 data-[state=closed]:duration-200 data-[state=open]:duration-300 motion-reduce:animate-none dark:bg-slate-950 sm:max-w-[620px] sm:rounded-l-[28px] [&>button:last-child]:right-5 [&>button:last-child]:top-5 [&>button:last-child]:grid [&>button:last-child]:h-10 [&>button:last-child]:w-10 [&>button:last-child]:place-items-center [&>button:last-child]:rounded-full [&>button:last-child]:bg-white/15 [&>button:last-child]:text-white [&>button:last-child]:opacity-100"
        >
          <div className="relative shrink-0 bg-gradient-to-br from-indigo-600 to-violet-600 px-6 pb-4 pt-5 text-white">
            <span aria-hidden className="absolute right-32 top-5 text-xs motion-safe:animate-pulse">✦</span>
            <span aria-hidden className="absolute right-52 top-14 text-[10px] opacity-70 motion-safe:animate-pulse">✦</span>
            <div className="flex items-center gap-4 pr-12">
              <svg className="h-16 w-16 shrink-0 -rotate-90" viewBox="0 0 64 64" aria-hidden>
                <circle cx="32" cy="32" r="27" fill="none" stroke="rgba(255,255,255,.2)" strokeWidth="7" />
                <circle
                  cx="32"
                  cy="32"
                  r="27"
                  fill="none"
                  stroke="#fbbf24"
                  strokeWidth="7"
                  strokeLinecap="round"
                  strokeDasharray="169.6"
                  strokeDashoffset={ring}
                  className="transition-[stroke-dashoffset] duration-500 ease-out motion-reduce:transition-none"
                />
              </svg>
              <div className="min-w-0">
                <p className="text-[11px] font-bold uppercase tracking-wide opacity-80">Comptoir · aujourd’hui</p>
                <SheetTitle className="text-2xl font-black leading-tight text-white">À faire</SheetTitle>
                <p className="text-sm font-bold tabular-nums opacity-90">
                  {doneTasks.length} / {total} fait
                </p>
              </div>
            </div>

            <div className="mt-4 grid grid-cols-5 gap-2">
              {groups.map((g) => {
                const n = g.list.length;
                const Icon = n ? g.icon : Check;
                return (
                  <button
                    key={g.id}
                    type="button"
                    disabled={!n}
                    aria-pressed={shownGroup === g.id}
                    onClick={() => setGroup(shownGroup === g.id ? null : g.id)}
                    className={cn(
                      "flex min-w-0 flex-col items-center gap-1 rounded-2xl px-1 py-2.5 ring-1 transition-[background-color,color,box-shadow,transform,opacity] duration-200 motion-reduce:transition-none",
                      shownGroup === g.id
                        ? "bg-white text-indigo-950 shadow-lg ring-white"
                        : "bg-white/10 text-white ring-white/20 enabled:hover:-translate-y-0.5",
                      !n && "opacity-45"
                    )}
                  >
                    <span className={cn("grid h-9 w-9 place-items-center rounded-xl bg-gradient-to-br shadow", g.tile)}>
                      <Icon className="h-4 w-4" />
                    </span>
                    <span className="text-lg font-black leading-none tabular-nums">{n}</span>
                    <span className="w-full truncate text-center text-[11px] font-bold">{g.title}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
            {!data ? (
              <p className="py-10 text-center text-sm text-muted-foreground">Chargement…</p>
            ) : !openTasks.length ? (
              <div className="flex flex-col items-center py-10 text-center animate-in fade-in-0 zoom-in-90 duration-300 motion-reduce:animate-none">
                <span className="grid h-20 w-20 place-items-center rounded-full bg-gradient-to-br from-amber-300 to-amber-500 text-amber-950 shadow-[0_0_28px_rgba(245,158,11,.55)]">
                  <Trophy className="h-10 w-10" />
                </span>
                <p className="mt-3 text-xl font-black">Tout est fait</p>
              </div>
            ) : null}

            <div className="space-y-5">
              {groups
                .filter((g) => g.list.length && (!shownGroup || g.id === shownGroup))
                .map((g, gi) => (
                  <section
                    key={g.id}
                    className="animate-in fade-in-0 slide-in-from-bottom-2 duration-300 fill-mode-both motion-reduce:animate-none"
                    style={{ animationDelay: `${gi * 40}ms` }}
                  >
                    <p className="mb-2 flex items-center gap-2 px-1 text-[11px] font-bold uppercase tracking-wide text-slate-500">
                      <span className={cn("h-3 w-1 rounded-full", g.bar)} />
                      {g.title}
                      <span className="tabular-nums text-slate-400">{g.list.length}</span>
                    </p>
                    <div className="space-y-2">
                      {g.list.map((t) => (
                        <div
                          key={t.key}
                          className={cn(
                            "flex items-center gap-3.5 rounded-3xl border border-slate-200 bg-white p-3.5 shadow-sm transition-[opacity,transform,box-shadow] duration-300 ease-out hover:shadow-md motion-reduce:transition-none dark:border-slate-800 dark:bg-slate-900",
                            leaving.has(t.key) && "translate-x-12 opacity-0"
                          )}
                        >
                          <span className={cn("grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-gradient-to-br shadow-md", g.tile)}>
                            <g.icon className="h-5 w-5" />
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-base font-extrabold">
                              {t.label}
                              {t.amount ? <span className="tabular-nums text-rose-600"> · {formatDt(t.amount)}</span> : null}
                            </p>
                            {t.sub ? <p className="truncate text-xs text-slate-500">{t.sub}</p> : null}
                          </div>
                          <div className="flex shrink-0 items-center gap-2">
                            {mainButton(t)}
                            <button
                              type="button"
                              onClick={() => markDone(t)}
                              disabled={leaving.has(t.key)}
                              className={cn(
                                "flex h-11 items-center gap-1.5 rounded-full text-sm font-extrabold transition-[transform,border-color,color,filter] duration-150 hover:-translate-y-0.5 motion-reduce:transition-none",
                                t.action
                                  ? "border-2 border-slate-200 bg-white px-4 text-slate-600 hover:border-emerald-500 hover:text-emerald-700 dark:bg-slate-900"
                                  : cn("px-5 shadow-md", GRADIENT)
                              )}
                            >
                              <Check className="h-4 w-4" />
                              {t.group === "abo" ? "Demandé" : "Fait"}
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>
                ))}
            </div>

            {doneTasks.length ? (
              <div className="mt-6 border-t border-slate-200 pt-3 dark:border-slate-800">
                <button
                  type="button"
                  aria-expanded={doneOpen}
                  onClick={() => setDoneOpen((o) => !o)}
                  className="flex w-full items-center justify-between rounded-xl px-1 py-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-500 hover:text-slate-700"
                >
                  <span className="flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                    Fait aujourd’hui · {doneTasks.length}
                  </span>
                  <ChevronDown className={cn("h-4 w-4 transition-transform duration-200", doneOpen && "rotate-180")} />
                </button>
                <div
                  className={cn(
                    "grid transition-[grid-template-rows] duration-300 ease-out motion-reduce:transition-none",
                    doneOpen ? "grid-rows-[1fr]" : "grid-rows-[0fr]"
                  )}
                >
                  <div className="overflow-hidden">
                    <div className="space-y-1.5 pt-2">
                      {doneTasks.map((t) => (
                        <div key={t.key} className="flex items-center gap-2.5 rounded-2xl bg-white/60 px-3 py-2 text-sm dark:bg-slate-900/60">
                          <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-emerald-600 text-white">
                            <Check className="h-3.5 w-3.5" />
                          </span>
                          <span className="min-w-0 flex-1 truncate text-slate-500">{t.label}</span>
                          <span className="shrink-0 text-xs font-semibold text-emerald-700">
                            {t.done?.auto ? "auto" : t.done?.by || "—"} ·{" "}
                            {new Date(t.done!.at).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}
                          </span>
                          <button
                            type="button"
                            onClick={() => tick.mutate({ key: t.key, label: t.label, done: false })}
                            className="shrink-0 rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-semibold text-slate-500 transition-colors hover:text-slate-800 dark:bg-slate-900"
                          >
                            Annuler
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            ) : null}
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}
