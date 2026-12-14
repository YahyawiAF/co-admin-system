"use client";

import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { journalApi } from "@/lib/api/resources";
import { peopleOf, priceOf } from "@/lib/journal-utils";
import type { Journal } from "@/lib/types";

const MAX = 20;

/** Group visit: no stepper for reservations and subscriptions (friends need their own tarif). */
export function canSetPeople(row: Journal) {
  const p = priceOf(row);
  return !row.isReservation && p?.category !== "ABONNEMENT" && p?.type !== "abonnement";
}

/** 👥 − N + : one check-in counted for N friends (amount × N, saved after a short pause). */
export function JournalPeopleStepper({ row, perPerson }: { row: Journal; perPerson: number }) {
  const queryClient = useQueryClient();
  const saved = peopleOf(row);
  const [n, setN] = useState(saved);
  // Latest count, so two fast taps both count
  const live = useRef(saved);
  const [bump, setBump] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    live.current = saved;
    setN(saved);
  }, [saved, row.id]);
  useEffect(() => () => clearTimeout(timer.current), []);

  const step = (d: number) => {
    const next = Math.min(MAX, Math.max(1, live.current + d));
    if (next === live.current) return;
    live.current = next;
    setN(next);
    setBump((b) => b + 1);
    clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      try {
        await journalApi.update(row.id, { people: next });
        queryClient.invalidateQueries({ queryKey: ["journal"] });
      } catch (e) {
        live.current = saved;
        setN(saved);
        toast.error((e as Error).message);
      }
    }, 500);
  };

  const btn =
    "flex h-12 w-12 items-center justify-center rounded-full text-2xl font-black transition-[transform,opacity] duration-150 active:scale-90 disabled:opacity-35 motion-reduce:transition-none";
  return (
    <div className="flex items-center justify-between gap-3 rounded-2xl bg-gradient-to-r from-indigo-50 to-violet-50 p-3 ring-1 ring-violet-200 dark:from-indigo-950/40 dark:to-violet-950/40 dark:ring-violet-800">
      <div className="min-w-0">
        <p className="font-extrabold text-violet-900 dark:text-violet-100">👥 Personnes</p>
        <p className="text-xs tabular-nums text-violet-700 dark:text-violet-300">
          {n > 1 ? `${n} × ${perPerson.toFixed(1)} DT` : "Seul"}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <button
          type="button"
          aria-label="Une personne de moins"
          disabled={n <= 1}
          onClick={() => step(-1)}
          className={cn(btn, "bg-white text-violet-700 shadow dark:bg-card")}
        >
          −
        </button>
        <span
          key={bump}
          aria-live="polite"
          className="v-pop w-8 text-center text-2xl font-black tabular-nums text-violet-900 dark:text-violet-100"
        >
          {n}
        </span>
        <button
          type="button"
          aria-label="Une personne de plus"
          disabled={n >= MAX}
          onClick={() => step(1)}
          className={cn(
            btn,
            "bg-gradient-to-br from-indigo-600 to-violet-600 text-white shadow-md shadow-violet-500/30"
          )}
        >
          +
        </button>
      </div>
    </div>
  );
}

/** Small « 👥 N » chip next to the visitor's name. */
export function PeopleChip({ row, className }: { row: Journal; className?: string }) {
  const n = peopleOf(row);
  if (n < 2) return null;
  return (
    <span
      className={cn(
        "v-pop shrink-0 rounded-full bg-violet-600 px-2 py-0.5 text-[10px] font-bold text-white",
        className
      )}
    >
      👥 {n}
    </span>
  );
}
