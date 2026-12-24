"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import {
  JournalReservationReminder,
  useDayBookings,
} from "@/components/admin/reservations/JournalReservationReminder";
import { cn } from "@/lib/utils";

const CELL = "min-w-0 px-3.5 py-[7px] text-left transition-colors duration-200 motion-reduce:transition-none";
const SUB = "block w-full truncate text-left text-[11px] leading-4 text-muted-foreground";

function Figure({ value, label, tone }: { value: string; label: string; tone?: string }) {
  return (
    <span className="flex items-baseline gap-2 whitespace-nowrap">
      <span className={cn("text-xl font-extrabold leading-6 tabular-nums", tone)}>{value}</span>
      <span className="truncate text-xs font-medium text-muted-foreground">{label}</span>
    </span>
  );
}

/** Journal, computers: the day in one row of 5 numbers (phones keep their own cards). */
export function JournalDayStrip({
  date,
  present,
  arrived,
  left,
  leftUnpaid,
  reservations,
  revenue,
  visits,
  abos,
  cafe,
  ifAllPay,
  unpaid,
  occupied,
  capacity,
  free,
  overflow,
  onPresent,
  onLeftUnpaid,
  onUnpaid,
  onPlan,
  onShowSeat,
}: {
  date: Date;
  present: number;
  arrived: number;
  left: number;
  leftUnpaid: number;
  reservations: number;
  revenue: number;
  visits: number;
  abos: number;
  cafe: number;
  ifAllPay: number;
  unpaid: number;
  occupied: number;
  capacity: number;
  free: number;
  /** « 0/5 », or null when the space has no overflow places */
  overflow: string | null;
  onPresent: () => void;
  onLeftUnpaid: () => void;
  onUnpaid: () => void;
  onPlan: () => void;
  onShowSeat: (label: string, spaceId: string | null) => void;
}) {
  const router = useRouter();
  const [bookingsOpen, setBookingsOpen] = useState(false);
  const { accepted, waiting, todo } = useDayBookings(date);
  const rest = ifAllPay - revenue;
  const pct = capacity ? occupied / capacity : 0;

  return (
    <div className="grid grid-cols-[1.05fr_1fr_1.75fr_.7fr_1.25fr] divide-x overflow-hidden rounded-xl border bg-card shadow-sm max-sm:hidden sm:max-lg:grid-cols-[1fr_1fr_1.8fr] sm:max-lg:divide-x-0">
      <div className={cn(CELL, "hover:bg-muted/60")}>
        <button type="button" onClick={onPresent} className="block w-full min-w-0">
          <Figure value={String(present)} label="Présents" />
        </button>
        {leftUnpaid ? (
          <button type="button" onClick={onLeftUnpaid} className={cn(SUB, "font-bold text-red-600 hover:underline")}>
            {leftUnpaid} parti{leftUnpaid > 1 ? "s" : ""} sans payer
          </button>
        ) : (
          <span className={SUB}>
            {arrived} venu{arrived > 1 ? "s" : ""} · {left} parti{left > 1 ? "s" : ""}
          </span>
        )}
      </div>

      <button
        type="button"
        onClick={() => (accepted.length || waiting ? setBookingsOpen(true) : router.push("/reservations?tab=jour"))}
        className={cn(CELL, "hover:bg-muted/60")}
      >
        <Figure value={String(reservations)} label="Réservations" />
        <span className={cn(SUB, waiting ? "font-bold text-red-600" : todo && "font-bold text-amber-700 dark:text-amber-400")}>
          {waiting
            ? `${waiting} en attente`
            : todo
              ? `${todo} place${todo > 1 ? "s" : ""} à marquer`
              : accepted.length
                ? "places marquées ✓"
                : "plan du jour"}
        </span>
      </button>

      <div className={CELL}>
        <span className="flex items-baseline gap-2">
          <Figure value={`${revenue.toFixed(1)} DT`} label="Encaissé" />
          <span
            title={`Si tout paie : ${ifAllPay.toFixed(1)} DT`}
            className={cn(
              "truncate rounded-full px-2 text-[11px] font-bold leading-5 tabular-nums transition-colors duration-300",
              rest > 0.05
                ? "bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300"
                : "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300"
            )}
          >
            {rest > 0.05 ? `reste ${rest.toFixed(1)} → ${ifAllPay.toFixed(1)}` : "✓ tout est réglé"}
          </span>
        </span>
        <span className={SUB}>
          Visites {visits.toFixed(1)} · Abonnements {abos.toFixed(1)} · Café {cafe.toFixed(1)}
        </span>
      </div>

      <button type="button" onClick={onUnpaid} className={cn(CELL, "hover:bg-muted/60")}>
        <Figure value={String(unpaid)} label="Impayés" tone={unpaid ? "text-red-600" : undefined} />
        <span className={SUB}>{unpaid ? "voir" : "aucun"}</span>
      </button>

      <button type="button" onClick={onPlan} title="Plan & places" className={cn(CELL, "hover:bg-muted/60")}>
        <Figure
          value={capacity ? String(free) : "—"}
          label="Places libres"
          tone={pct >= 1 ? "text-red-600" : pct >= 0.8 ? "text-amber-600" : undefined}
        />
        <span className={SUB}>
          {capacity ? `${occupied}/${capacity} occupées` : "Plan & places"}
          {overflow ? ` · Overflow ${overflow}` : ""}
        </span>
      </button>

      <Sheet open={bookingsOpen} onOpenChange={setBookingsOpen}>
        <SheetContent side="right" className="flex w-full flex-col gap-4 overflow-y-auto p-5 data-[state=open]:duration-300 sm:max-w-md">
          <SheetTitle>Réservations du jour</SheetTitle>
          <JournalReservationReminder
            date={date}
            stacked
            onShowSeat={(label, spaceId) => {
              setBookingsOpen(false);
              onShowSeat(label, spaceId);
            }}
          />
        </SheetContent>
      </Sheet>
    </div>
  );
}
