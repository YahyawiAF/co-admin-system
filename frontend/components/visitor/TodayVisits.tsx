"use client";

import { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { format, startOfDay } from "date-fns";
import { Check, ChevronRight, QrCode, Receipt } from "lucide-react";
import { mobileApi, type MobileVisitHistoryItem } from "@/lib/api/resources";
import { formatDt } from "@/lib/session-pricing";
import { formatDurationHm } from "@/lib/journal-utils";
import { MemberQrSheet } from "@/components/visitor/MemberQrSheet";
import { useOrg } from "@/lib/org";
import { cn } from "@/lib/utils";

const hm = (d?: string | null) => (d ? format(new Date(d), "HH:mm") : "—");
const amountOf = (v: MobileVisitHistoryItem) => (v.isPayed ? v.payedAmount : v.amountDue ?? 0);

/**
 * Home after « Terminer »: the last visit of today (rose = still to pay, green = paid),
 * today's other visits as small rows, older days behind « Historique ».
 */
export function TodayVisits({ memberId }: { memberId: string }) {
  const { href } = useOrg();
  const [qrOpen, setQrOpen] = useState(false);
  const since = startOfDay(new Date()).toISOString();
  const { data = [] } = useQuery({
    queryKey: ["visits-today", memberId, since],
    queryFn: () => mobileApi.history(memberId, since),
    // Re-check while something is unpaid, so the card turns green once the desk cashes it
    refetchInterval: (q) => (q.state.data?.some((v) => (v.amountDue ?? 0) > 0) ? 60_000 : false),
  });

  const closed = data.filter((v) => !v.isOpen);
  if (!closed.length) return null;
  const unpaid = closed.filter((v) => (v.amountDue ?? 0) > 0);
  const last = unpaid[0] ?? closed[0];
  const others = closed.filter((v) => v.id !== last.id);
  const due = unpaid.reduce((s, v) => s + (v.amountDue ?? 0), 0);
  const owes = due > 0.0005;

  return (
    <section
      className={cn(
        "v-rise overflow-hidden rounded-3xl bg-white shadow-sm ring-1 transition-colors duration-300 motion-reduce:transition-none",
        owes ? "ring-rose-200" : "ring-emerald-200"
      )}
    >
      <div className={cn("p-3.5", owes ? "bg-rose-50" : "bg-emerald-50")}>
        <p
          className={cn(
            "text-[11px] font-bold uppercase tracking-wide",
            owes ? "text-rose-700" : "text-emerald-700"
          )}
        >
          {owes && unpaid.length > 1 ? `${unpaid.length} sessions à payer` : "Session terminée"}
        </p>
        <div className="mt-1 flex items-end justify-between gap-3">
          <div className="min-w-0">
            <p className="text-2xl font-black tabular-nums text-slate-900">
              {formatDurationHm(last.durationMs ?? 0)}
            </p>
            <p className="text-xs font-semibold tabular-nums text-slate-600">
              {hm(last.registredTime)} → {hm(last.leaveTime)}
            </p>
          </div>
          <div className="shrink-0 text-right">
            <p className={cn("text-[11px] font-bold", owes ? "text-rose-700" : "text-emerald-700")}>
              {owes ? "À payer" : "Payé"}
            </p>
            <p
              key={owes ? "due" : "paid"}
              className={cn(
                "v-pop flex items-center justify-end gap-1 text-2xl font-black tabular-nums",
                owes ? "text-rose-700" : "text-emerald-700"
              )}
            >
              {owes ? null : <Check className="h-5 w-5" strokeWidth={3} aria-hidden />}
              {formatDt(owes ? due : last.payedAmount)}
            </p>
          </div>
        </div>
        {owes ? (
          <button
            type="button"
            onClick={() => setQrOpen(true)}
            className="mt-3 flex h-11 w-full items-center justify-center gap-2 rounded-full bg-rose-600 text-sm font-extrabold text-white shadow-md shadow-rose-600/30 transition-transform duration-150 active:scale-[0.98] motion-reduce:transition-none"
          >
            <QrCode className="h-4 w-4" aria-hidden />
            Payer à l’accueil
          </button>
        ) : null}
      </div>

      {others.length ? (
        <ul className="divide-y divide-slate-100 px-3.5">
          {others.map((v, i) => {
            const paid = v.isPayed || (v.amountDue ?? 0) <= 0.0005;
            return (
              <li
                key={v.id}
                style={{ animationDelay: `${Math.min(i * 40, 200)}ms` }}
                className="v-rise flex items-center gap-2 py-2 text-xs"
              >
                <Receipt className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden />
                <span className="flex-1 truncate font-semibold tabular-nums text-slate-700">
                  {hm(v.registredTime)} → {hm(v.leaveTime)} · {formatDurationHm(v.durationMs ?? 0)}
                </span>
                <span className="font-bold tabular-nums text-slate-900">{formatDt(amountOf(v))}</span>
                <span
                  className={cn(
                    "rounded-md px-1.5 py-0.5 text-[11px] font-extrabold",
                    paid ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700"
                  )}
                >
                  {paid ? "Payé" : "À payer"}
                </span>
              </li>
            );
          })}
        </ul>
      ) : null}

      <Link
        href={href("/history")}
        className="flex items-center justify-center gap-1 border-t border-slate-100 py-2.5 text-xs font-bold text-indigo-700 transition-colors duration-150 hover:bg-slate-50"
      >
        Historique
        <ChevronRight className="h-3.5 w-3.5" aria-hidden />
      </Link>

      <MemberQrSheet open={qrOpen} onOpenChange={setQrOpen} memberId={memberId} />
    </section>
  );
}
