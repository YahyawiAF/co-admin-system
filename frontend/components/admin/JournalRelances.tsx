"use client";

import { useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ChevronLeft, ChevronRight, Hourglass, MessageCircle, RefreshCw, Trophy, Wallet, type LucideIcon } from "lucide-react";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { outreachApi } from "@/lib/api/resources";
import { unpaidLineText } from "@/lib/outreach-ui";
import { formatDt } from "@/lib/session-pricing";
import type { OutreachItem, OutreachReason } from "@/lib/types";
import { cn } from "@/lib/utils";

/** The 3 Relances lists the desk handles from the Journal, in this order. */
const GROUPS: { id: OutreachReason; title: string; icon: LucideIcon; tile: string }[] = [
  { id: "UNPAID", title: "Impayés", icon: Wallet, tile: "from-rose-400 to-rose-600 text-white" },
  { id: "ABO_EXPIRING", title: "Finit bientôt", icon: Hourglass, tile: "from-indigo-500 to-indigo-600 text-white" },
  { id: "ABO_ENDED", title: "Abo fini", icon: RefreshCw, tile: "from-violet-500 to-fuchsia-600 text-white" },
];
const PAGE = 20;

/**
 * Journal header « Relances » button + side panel: same list and same « relancé » log as the
 * Relances page (7-day message limit still applies). WhatsApp opens with the text written;
 * the person presses Send.
 */
export function JournalRelances() {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [group, setGroup] = useState<OutreachReason | null>(null);
  const [page, setPage] = useState(1);
  const [leaving, setLeaving] = useState<Set<string>>(new Set());

  // Same key as the Relances page: one cache, refreshed by both
  const { data } = useQuery({
    queryKey: ["outreach"],
    queryFn: () => outreachApi.list(),
    staleTime: 60_000,
    refetchInterval: open ? 60_000 : 5 * 60_000,
  });
  const todo = (data?.todo ?? []).filter((i) => GROUPS.some((g) => g.id === i.reason));
  const shown = group ? todo.filter((i) => i.reason === group) : todo;
  const last = Math.max(1, Math.ceil(shown.length / PAGE));
  const cur = Math.min(page, last);
  const pageItems = shown.slice((cur - 1) * PAGE, cur * PAGE);

  const log = useMutation({
    mutationFn: (item: OutreachItem) =>
      outreachApi.log({ memberId: item.memberId, reason: item.reason, channel: "WHATSAPP", message: item.message }),
    onSuccess: () => {
      toast.success("Marqué « relancé »");
      qc.invalidateQueries({ queryKey: ["outreach"] });
      qc.invalidateQueries({ queryKey: ["outreach-suivi"] });
    },
    onError: (e: Error, item) => {
      toast.error(e.message);
      setLeaving((s) => {
        const n = new Set(s);
        n.delete(item.memberId);
        return n;
      });
    },
  });

  const send = (item: OutreachItem) => {
    window.open(`https://wa.me/${item.whatsapp}?text=${encodeURIComponent(item.message)}`, "_blank", "noopener");
    setLeaving((s) => new Set(s).add(item.memberId));
    log.mutate(item);
  };

  const sub = (item: OutreachItem) => {
    if (item.reason !== "UNPAID") return `${item.detail.split(" · ")[0]} · ${item.title.replace(/^Abonnement /, "")}`;
    const first = item.unpaid?.[0];
    if (!first) return item.detail;
    const t = unpaidLineText(first);
    const more = (item.unpaid?.length ?? 1) - 1;
    return `${t.pass} · ${t.when}${more ? ` · +${more}` : ""}`;
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={cn(
          "flex h-10 items-center gap-2 rounded-full pl-3.5 pr-1.5 text-sm font-extrabold transition-[transform,background-color] duration-200 hover:-translate-y-0.5 motion-reduce:transition-none",
          todo.length
            ? "bg-gradient-to-br from-emerald-500 to-emerald-600 text-white shadow-md shadow-emerald-500/30"
            : "bg-white text-slate-600 ring-1 ring-slate-200 dark:bg-slate-900 dark:text-slate-300 dark:ring-slate-700"
        )}
      >
        <MessageCircle className="h-4 w-4" />
        Relances
        {data ? (
          <span
            key={todo.length}
            className={cn(
              "grid h-7 min-w-7 place-items-center rounded-full px-2 text-sm font-black tabular-nums animate-in zoom-in-50 duration-300 motion-reduce:animate-none",
              todo.length ? "bg-white text-emerald-700" : "bg-slate-100 text-slate-500 dark:bg-slate-800"
            )}
          >
            {todo.length}
          </span>
        ) : null}
      </button>

      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent
          side="right"
          className="flex w-full flex-col gap-0 overflow-hidden border-0 bg-[#f3f6fb] p-0 data-[state=closed]:duration-200 data-[state=open]:duration-300 motion-reduce:animate-none dark:bg-slate-950 sm:max-w-[620px] sm:rounded-l-[28px] [&>button:last-child]:right-5 [&>button:last-child]:top-5 [&>button:last-child]:grid [&>button:last-child]:h-10 [&>button:last-child]:w-10 [&>button:last-child]:place-items-center [&>button:last-child]:rounded-full [&>button:last-child]:bg-white/15 [&>button:last-child]:text-white [&>button:last-child]:opacity-100"
        >
          <div className="relative shrink-0 bg-gradient-to-br from-indigo-600 to-violet-600 px-6 pb-4 pt-5 text-white">
            <span aria-hidden className="absolute right-32 top-5 text-xs motion-safe:animate-pulse">✦</span>
            <p className="pr-12 text-[11px] font-bold uppercase tracking-wide opacity-80">WhatsApp · vous appuyez sur Envoyer</p>
            <SheetTitle className="text-2xl font-black leading-tight text-white">Relances</SheetTitle>

            <div className="mt-4 grid grid-cols-3 gap-2">
              {GROUPS.map((g) => {
                const n = todo.filter((i) => i.reason === g.id).length;
                return (
                  <button
                    key={g.id}
                    type="button"
                    disabled={!n}
                    aria-pressed={group === g.id}
                    onClick={() => {
                      setGroup(group === g.id ? null : g.id);
                      setPage(1);
                    }}
                    className={cn(
                      "flex min-w-0 flex-col items-center gap-1 rounded-2xl px-1 py-2.5 ring-1 transition-[background-color,color,box-shadow,transform,opacity] duration-200 motion-reduce:transition-none",
                      group === g.id
                        ? "bg-white text-indigo-950 shadow-lg ring-white"
                        : "bg-white/10 text-white ring-white/20 enabled:hover:-translate-y-0.5",
                      !n && "opacity-45"
                    )}
                  >
                    <span className={cn("grid h-9 w-9 place-items-center rounded-xl bg-gradient-to-br shadow", g.tile)}>
                      <g.icon className="h-4 w-4" />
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
            ) : !shown.length ? (
              <div className="flex flex-col items-center py-10 text-center animate-in fade-in-0 zoom-in-90 duration-300 motion-reduce:animate-none">
                <span className="grid h-20 w-20 place-items-center rounded-full bg-gradient-to-br from-amber-300 to-amber-500 text-amber-950 shadow-[0_0_28px_rgba(245,158,11,.55)]">
                  <Trophy className="h-10 w-10" />
                </span>
                <p className="mt-3 text-xl font-black">Tout est relancé</p>
              </div>
            ) : (
              <div key={`${group}-${cur}`} className="space-y-2">
                {pageItems.map((item, i) => {
                  const g = GROUPS.find((x) => x.id === item.reason)!;
                  return (
                    <div
                      key={item.memberId}
                      style={{ animationDelay: `${Math.min(i, 10) * 30}ms` }}
                      className={cn(
                        "flex items-center gap-3 rounded-3xl border border-slate-200 bg-white p-3 shadow-sm transition-[opacity,transform] duration-300 ease-out animate-in fade-in-0 slide-in-from-bottom-2 fill-mode-both motion-reduce:animate-none motion-reduce:transition-none dark:border-slate-800 dark:bg-slate-900",
                        leaving.has(item.memberId) && "translate-x-12 opacity-0"
                      )}
                    >
                      <span className={cn("grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-gradient-to-br shadow-md", g.tile)}>
                        <g.icon className="h-5 w-5" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-base font-extrabold">
                          {item.name}
                          {item.owed > 0 ? <span className="tabular-nums text-rose-600"> · {formatDt(item.owed)}</span> : null}
                        </p>
                        <p className="truncate text-xs text-slate-500">{sub(item)}</p>
                      </div>
                      {item.whatsapp ? (
                        <button
                          type="button"
                          disabled={leaving.has(item.memberId)}
                          onClick={() => send(item)}
                          aria-label={`WhatsApp à ${item.name}`}
                          className="flex h-11 shrink-0 items-center gap-1.5 rounded-full bg-gradient-to-br from-emerald-500 to-emerald-600 px-3.5 text-sm sm:px-4 font-extrabold text-white shadow-md shadow-emerald-500/30 transition-[transform,filter] duration-150 hover:-translate-y-0.5 hover:brightness-105 disabled:opacity-60 motion-reduce:transition-none"
                        >
                          <MessageCircle className="h-4 w-4" />
                          <span className="hidden sm:inline">WhatsApp</span>
                        </button>
                      ) : (
                        <span className="shrink-0 text-xs font-semibold text-slate-400">Pas de numéro</span>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {last > 1 ? (
              <div className="mt-4 flex items-center justify-between text-sm font-bold text-slate-500">
                <button
                  type="button"
                  aria-label="Page précédente"
                  disabled={cur <= 1}
                  onClick={() => setPage(cur - 1)}
                  className="grid h-9 w-9 place-items-center rounded-full bg-white shadow-sm disabled:opacity-40 dark:bg-slate-900"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <span className="tabular-nums">
                  Page {cur} / {last}
                </span>
                <button
                  type="button"
                  aria-label="Page suivante"
                  disabled={cur >= last}
                  onClick={() => setPage(cur + 1)}
                  className="grid h-9 w-9 place-items-center rounded-full bg-white shadow-sm disabled:opacity-40 dark:bg-slate-900"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            ) : null}
            <Link href="/relances" className="mt-4 block text-center text-sm font-bold text-indigo-600 hover:underline">
              Tout voir dans Relances ›
            </Link>
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}
