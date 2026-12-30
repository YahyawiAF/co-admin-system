"use client";

import { useEffect, useState } from "react";
import { Check, Clock3, Loader2, Play } from "lucide-react";
import { QuestSheet } from "@/components/visitor/quest/QuestSheet";
import { QuestOption } from "@/components/visitor/quest/QuestOption";
import type { TodayBooking } from "@/lib/types";
import { slotTime, untilSlot } from "@/lib/booking-arrival";

const placeOf = (b: TodayBooking) =>
  b.kind === "ROOM" ? b.spaceName || "Salle" : `${b.seatLabels.length > 1 ? "Places" : "Place"} ${b.seatLabels.join(", ")}`;

/** Re-render every 20 s: « Dans 12 min » and the « prête » sheet follow the clock. */
export function useMinuteClock(on: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => setNow(Date.now()), 20_000);
    return () => clearInterval(t);
  }, [on]);
  return now;
}

/** Home hero on a reservation day, in place of « Mission du jour ». */
export function BookingTodayCard({
  booking,
  now,
  pending,
  error,
  onStart,
}: {
  booking: TodayBooking;
  now: number;
  pending: boolean;
  error?: string | null;
  onStart: () => void;
}) {
  const waiting = !!booking.waitingSince;
  return (
    <section className="v-rise relative overflow-hidden rounded-3xl bg-gradient-to-br from-indigo-700 via-indigo-600 to-violet-600 p-3.5 text-white shadow-[0_14px_28px_-14px_rgb(var(--indigo-600)/0.85)] [animation-delay:60ms]">
      <span aria-hidden className="v-twinkle absolute right-28 top-5 h-[3px] w-[3px] rounded-full bg-amber-200" />
      <div className="flex items-center gap-1.5">
        <p className="flex-1 text-[11px] font-bold uppercase tracking-wide text-white/80">
          {waiting ? "Place gardée" : "Ta réservation"}
        </p>
        <span className="rounded-lg bg-white/15 px-2 py-0.5 text-[11px] font-extrabold tabular-nums">
          {untilSlot(booking.startAt, now)}
        </span>
      </div>
      <p className="mt-1 flex min-w-0 items-baseline gap-2">
        <span className="text-4xl font-black tabular-nums">{slotTime(booking.startAt)}</span>
        <span className="truncate text-sm font-bold text-white/90">{placeOf(booking)}</span>
      </p>
      <button
        type="button"
        disabled={pending}
        onClick={onStart}
        className="v-glow-light relative mt-3 flex h-14 w-full items-center justify-center gap-2.5 overflow-hidden rounded-full bg-white text-base font-extrabold text-indigo-700 transition-transform duration-150 active:scale-[0.98] disabled:opacity-80 motion-reduce:transition-none"
      >
        <span
          aria-hidden
          className="v-shine absolute inset-y-0 left-0 w-1/3 bg-gradient-to-r from-violet-500/0 via-violet-500/20 to-violet-500/0"
        />
        <span className="relative flex h-8 w-8 items-center justify-center rounded-full bg-gradient-to-br from-indigo-600 to-violet-600 text-white">
          {pending ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : waiting ? (
            <Play className="h-4 w-4" />
          ) : (
            <Check className="h-4 w-4" strokeWidth={3} />
          )}
        </span>
        <span className="relative whitespace-nowrap">
          {pending ? "Pointage…" : waiting ? "Commencer maintenant" : "Je suis arrivé"}
        </span>
      </button>
      {error ? (
        <p className="mt-2 rounded-xl bg-white/15 px-2 py-1 text-center text-xs font-semibold">{error}</p>
      ) : null}
    </section>
  );
}

/** Early: « maintenant ou plus tard ? ». Slot reached while waiting: one button, never starts alone. */
export function BookingArrivalSheet({
  booking,
  mode,
  busy,
  onStart,
  onWait,
  onClose,
}: {
  booking: TodayBooking;
  mode: "early" | "ready" | null;
  busy: boolean;
  onStart: () => void;
  onWait: () => void;
  onClose: () => void;
}) {
  // Keep the last content while the sheet slides out
  const [shown, setShown] = useState<"early" | "ready">("early");
  useEffect(() => {
    if (mode) setShown(mode);
  }, [mode]);
  const at = slotTime(booking.startAt);
  const early = (mode ?? shown) === "early";
  return (
    <QuestSheet
      open={!!mode}
      onOpenChange={(o) => !o && onClose()}
      tone="violet"
      eyebrow={early ? `Réservation ${at}` : placeOf(booking)}
      title={early ? "Tu es en avance !" : "Ta place est prête !"}
    >
      <div className="space-y-2 pb-1">
        <QuestOption
          selected
          tone="violet"
          disabled={busy}
          onClick={onStart}
          icon={<Play className="h-4 w-4" />}
          title={early ? "Commencer maintenant" : "Commencer"}
          hint={early ? "Le temps compte dès maintenant" : undefined}
        />
        {early ? (
          <QuestOption
            selected={false}
            tone="violet"
            disabled={busy}
            onClick={onWait}
            icon={<Clock3 className="h-4 w-4" />}
            title={`Garder pour ${at}`}
            hint="Rien ne compte avant"
          />
        ) : null}
      </div>
    </QuestSheet>
  );
}
