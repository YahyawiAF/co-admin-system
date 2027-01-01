"use client";

import { useState } from "react";
import { CalendarClock, Check, ChevronDown, Lock, UserRound } from "lucide-react";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { timeLeft, type PlanSeat, type PlanSpace } from "@/lib/seat-plan";
import { format } from "date-fns";
import { cn } from "@/lib/utils";

/** Spaces as one bar of at most 4 equal parts; the others open in a sheet. Never scrolls sideways. */
export function SpaceBar({
  spaces,
  value,
  onChange,
  count,
}: {
  spaces: PlanSpace[];
  value: string | null;
  onChange: (id: string) => void;
  /** Small number under the name */
  count: (s: PlanSpace) => string;
}) {
  const [more, setMore] = useState(false);
  if (spaces.length < 2) return null;
  const shown = spaces.length > 4 ? spaces.slice(0, 3) : spaces;
  const rest = spaces.slice(shown.length);
  const inRest = rest.find((s) => s.id === value);
  const part = (on: boolean) =>
    cn(
      "flex h-[52px] min-w-0 flex-col items-center justify-center rounded-[14px] px-1 transition-colors duration-200 motion-reduce:transition-none",
      on ? "bg-card text-indigo-700 shadow-sm dark:text-indigo-200" : "text-muted-foreground",
    );
  const text = (name: string, n: string) => (
    <>
      <span className="w-full truncate text-center text-sm font-extrabold leading-tight">{name}</span>
      <span className="text-xs font-semibold leading-tight tabular-nums">{n}</span>
    </>
  );
  return (
    <div
      role="group"
      aria-label="Espace"
      className="grid gap-1 rounded-[18px] bg-slate-200/70 p-1 dark:bg-muted"
      style={{ gridTemplateColumns: `repeat(${shown.length + (rest.length ? 1 : 0)}, minmax(0, 1fr))` }}
    >
      {shown.map((s) => (
        <button key={s.id} type="button" aria-pressed={s.id === value} onClick={() => onChange(s.id)} className={part(s.id === value)}>
          {text(s.name, count(s))}
        </button>
      ))}
      {rest.length ? (
        <button type="button" aria-pressed={!!inRest} aria-haspopup="dialog" onClick={() => setMore(true)} className={part(!!inRest)}>
          {inRest ? (
            text(inRest.name, count(inRest))
          ) : (
            <span className="flex items-center gap-0.5 text-sm font-extrabold">
              Autres <ChevronDown className="h-4 w-4" />
            </span>
          )}
        </button>
      ) : null}
      <Sheet open={more} onOpenChange={setMore}>
        <SheetContent
          side="bottom"
          aria-describedby={undefined}
          className="rounded-t-[28px] border-0 px-4 pb-[calc(1.25rem+env(safe-area-inset-bottom))] pt-5 duration-300 motion-reduce:animate-none"
        >
          <SheetTitle className="mb-2 text-xl font-extrabold">Espaces</SheetTitle>
          {spaces.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => {
                onChange(s.id);
                setMore(false);
              }}
              className="flex min-h-[56px] w-full items-center gap-3 border-b text-left text-base font-bold last:border-0"
            >
              <span className="min-w-0 flex-1 truncate">{s.name}</span>
              <span className="text-sm font-semibold tabular-nums text-muted-foreground">{count(s)}</span>
              {s.id === value ? <Check className="h-5 w-5 text-indigo-600" /> : null}
            </button>
          ))}
        </SheetContent>
      </Sheet>
    </div>
  );
}

const LOOK: Record<PlanSeat["state"], string> = {
  free: "border-2 border-emerald-500 bg-card text-emerald-800 dark:text-emerald-200",
  taken: "border-2 border-transparent bg-slate-200 text-slate-700 dark:bg-muted dark:text-foreground",
  reserved: "border-2 border-dashed border-sky-500 bg-sky-50 text-sky-900 dark:bg-sky-950 dark:text-sky-100",
  abonnement: "border-2 border-violet-300 bg-violet-100 text-violet-900 dark:border-violet-700 dark:bg-violet-950 dark:text-violet-100",
};

const ICON = { free: null, taken: UserRound, reserved: CalendarClock, abonnement: Lock } as const;

/** One big seat button: number, who, time left. State shown by words and icon, not by color alone. */
export function SeatButton({
  seat,
  selected,
  current,
  dim,
  disabled,
  onTap,
}: {
  seat: PlanSeat;
  selected?: boolean;
  /** Where the person sits now */
  current?: boolean;
  dim?: boolean;
  disabled?: boolean;
  onTap: (s: PlanSeat) => void;
}) {
  const Icon = ICON[seat.state];
  const left = timeLeft(seat.remaining);
  const line =
    seat.state === "free"
      ? seat.isOverflow
        ? "En plus"
        : "Libre"
      : seat.state === "reserved"
        ? seat.reservedAt
          ? format(new Date(seat.reservedAt), "HH:mm")
          : "Réservée"
        : (left ?? (seat.state === "abonnement" ? "Abonné" : "Occupée"));
  return (
    <button
      type="button"
      aria-pressed={selected}
      disabled={disabled}
      onClick={() => onTap(seat)}
      aria-label={[
        `Place ${seat.label}`,
        { free: "libre", taken: "occupée", reserved: "réservée", abonnement: "abonné" }[seat.state],
        seat.fullName,
        seat.overstay ? `temps dépassé de ${left?.slice(1)}` : left ? `reste ${left}` : null,
      ]
        .filter(Boolean)
        .join(", ")}
      className={cn(
        "relative flex min-h-[72px] min-w-0 flex-col items-center justify-center rounded-2xl px-1 py-1.5 text-center transition-[transform,background-color,border-color,opacity] duration-150 active:scale-95 motion-reduce:transition-none",
        LOOK[seat.state],
        seat.overstay && "border-rose-400 bg-rose-50 text-rose-900 dark:bg-rose-950 dark:text-rose-100",
        selected && "!border-indigo-600 !bg-indigo-600 !text-white",
        current && !selected && "ring-2 ring-indigo-600 ring-offset-2 ring-offset-background",
        dim && "opacity-35",
      )}
    >
      <span className="flex max-w-full items-center gap-1 text-[17px] font-black leading-tight tabular-nums">
        {selected ? <Check className="h-4 w-4 shrink-0" /> : Icon ? <Icon className="h-3.5 w-3.5 shrink-0" /> : null}
        <span className="truncate">{seat.short}</span>
      </span>
      {seat.who ? <span className="max-w-full truncate text-[13px] font-bold leading-tight">{seat.who}</span> : null}
      <span className="max-w-full truncate text-xs font-semibold leading-tight tabular-nums">{current ? "Ici" : line}</span>
    </button>
  );
}

/** Seats of one space, table by table. */
export function SeatGroups({
  space,
  show,
  render,
  empty,
}: {
  space: PlanSpace;
  show?: (s: PlanSeat) => boolean;
  render: (s: PlanSeat) => React.ReactNode;
  empty: string;
}) {
  const groups = space.groups
    .map((g) => ({ ...g, seats: show ? g.seats.filter(show) : g.seats }))
    .filter((g) => g.seats.length);
  if (!groups.length) return <p className="py-10 text-center text-base font-semibold text-muted-foreground">{empty}</p>;
  return (
    <div key={space.id} className="animate-in fade-in-0 space-y-4 duration-200 motion-reduce:animate-none">
      {groups.map((g) => (
        <section key={g.id}>
          {g.name || groups.length > 1 ? (
            <h3 className="mb-1.5 text-sm font-extrabold">{g.name ?? "Autres places"}</h3>
          ) : null}
          <div className="grid grid-cols-4 gap-2">{g.seats.map(render)}</div>
        </section>
      ))}
    </div>
  );
}

export function SeatLegend() {
  const item = "flex items-center gap-1.5";
  return (
    <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs font-semibold text-muted-foreground">
      <span className={item}><i className="h-3.5 w-3.5 rounded border-2 border-emerald-500" />Libre</span>
      <span className={item}><UserRound className="h-3.5 w-3.5" />Occupée</span>
      <span className={item}><CalendarClock className="h-3.5 w-3.5 text-sky-700" />Réservée</span>
      <span className={item}><Lock className="h-3.5 w-3.5 text-violet-700" />Abonné</span>
    </p>
  );
}
