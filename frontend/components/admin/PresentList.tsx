"use client";

import { useState } from "react";
import { format } from "date-fns";
import { useQuery } from "@tanstack/react-query";
import { AssignSeatDialog } from "@/components/admin/AssignSeatDialog";
import { AddNameButton, AppMark, RefChip } from "@/components/admin/MemberTag";
import { bookingApi, facilityApi } from "@/lib/api/resources";
import { isActiveVisit, memberOf, visitorLabel } from "@/lib/journal-utils";
import { personName } from "@/lib/member-label";
import type { Journal } from "@/lib/types";
import { cn } from "@/lib/utils";

const FIRST = 8;

/** Who is here now: name, reference, place. Latest arrival first; tap to give or change the place. */
export function PresentList({ rows }: { rows: Journal[] }) {
  const [all, setAll] = useState(false);
  const [seating, setSeating] = useState<Journal | null>(null);
  const { data: bookings = [] } = useQuery({ queryKey: ["bookings"], queryFn: () => bookingApi.list() });
  const { data: layout } = useQuery({ queryKey: ["facility-layout"], queryFn: () => facilityApi.layout() });
  const spaces = layout?.spaces ?? [];
  const places = new Map<string, { seats: string[]; space: string | null }>();
  for (const b of bookings) {
    if (!b.isBooked || !b.memberId) continue;
    const seats = [...(places.get(b.memberId)?.seats ?? []), b.seatId];
    // Two spaces can both have a place 1
    places.set(b.memberId, { seats, space: spaces.length > 1 ? (spaces.find((s) => s.id === b.spaceId)?.name ?? null) : null });
  }
  const here = rows
    .filter((r) => isActiveVisit(r))
    .sort((a, b) => new Date(b.registredTime).getTime() - new Date(a.registredTime).getTime());
  const shown = all ? here : here.slice(0, FIRST);

  return (
    <section aria-label="Présents" className="rounded-3xl border bg-card p-4 shadow-sm">
      <h2 className="mb-2 flex items-baseline gap-2 text-lg font-extrabold">
        Présents <span className="text-base tabular-nums text-muted-foreground">{here.length}</span>
      </h2>
      {here.length ? (
        <ul className="divide-y md:grid md:grid-cols-2 md:gap-x-6 md:divide-y-0">
          {shown.map((r) => {
            const m = memberOf(r);
            const name = r.memberID ? personName(m) : visitorLabel(r);
            const seat = r.memberID ? places.get(r.memberID) : null;
            return (
              <li key={r.id} className="flex min-h-[60px] items-center gap-2 py-1.5 md:border-b">
                <div className="min-w-0 flex-1">
                  <p className="flex min-w-0 items-center gap-1.5 text-[15px] font-bold">
                    {name ? <span className="truncate">{name}</span> : null}
                    <RefChip value={m?.ref} />
                    {r.viaApp ? <AppMark /> : null}
                  </p>
                  {!name && r.memberID ? (
                    <AddNameButton memberId={r.memberID} refLabel={m?.ref} />
                  ) : (
                    <p className="text-[13px] font-semibold tabular-nums text-muted-foreground">{format(new Date(r.registredTime), "HH:mm")}</p>
                  )}
                </div>
                {r.memberID ? (
                  <button
                    type="button"
                    onClick={() => setSeating(r)}
                    className={cn(
                      "min-h-[46px] shrink-0 rounded-2xl px-4 text-sm font-extrabold leading-tight transition-transform duration-150 active:scale-95 motion-reduce:transition-none",
                      seat ? "bg-indigo-50 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-200" : "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-100",
                    )}
                  >
                    {seat ? `Place ${seat.seats.join(", ")}` : "Sans place"}
                    {seat?.space ? <span className="block text-xs font-semibold leading-tight">{seat.space}</span> : null}
                  </button>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="py-6 text-center text-base font-semibold text-muted-foreground">Personne pour le moment</p>
      )}
      {here.length > FIRST && !all ? (
        <button type="button" onClick={() => setAll(true)} className="mt-2 h-12 w-full rounded-2xl bg-muted text-[15px] font-extrabold">
          Voir les {here.length}
        </button>
      ) : null}
      <AssignSeatDialog journal={seating} open={!!seating} onOpenChange={(o) => !o && setSeating(null)} />
    </section>
  );
}
