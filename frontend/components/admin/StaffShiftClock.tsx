"use client";

import { useEffect, useState } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { StaffCaisseMenu, formatHm, minutesOf, useStaffBeat } from "@/components/admin/StaffCaisse";
import { cn } from "@/lib/utils";

/** Staff header chip: hours and the drawer. Never what the drawer should contain. */
export function StaffShiftClock() {
  const { data, fetchStatus } = useStaffBeat();
  const [open, setOpen] = useState(false);
  // Tick between beats so the minutes move
  const [, setTick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setTick((n) => n + 1), 30_000);
    return () => clearInterval(t);
  }, []);

  if (!data) return null;
  const t = data.today;
  const running = !!t && !t.endedAt;
  const live = minutesOf(data);
  // Offline, or on another connection. Hours keep running either way
  const connect = !data.onWifi || fetchStatus === "paused";
  const till = data.till;
  const todo = !!till && (till.mustCount || !!till.recount || till.lateCount);

  const label = !t ? "⏱ —" : running ? `⏱ ${formatHm(live)}` : `✓ ${formatHm(live)}`;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          className={cn(
            "inline-flex min-h-11 items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-sm font-semibold transition-colors duration-200 sm:min-h-9",
            running && !connect && "bg-emerald-50 text-emerald-700",
            connect && "bg-amber-50 text-amber-800",
            !running && !connect && "bg-muted text-muted-foreground"
          )}
        >
          {running && !connect ? (
            <span className="h-2 w-2 rounded-full bg-emerald-500 motion-safe:animate-pulse" />
          ) : null}
          {connect ? (
            <span>
              📶 Connecte-toi<span className="max-sm:hidden"> au Wi-Fi</span>
            </span>
          ) : (
            label
          )}
          {till?.holds || till?.holder ? (
            <span className="staff-row-in">
              💵{till.holder ? <span className="max-sm:hidden"> {till.holder}</span> : null}
            </span>
          ) : null}
          {todo ? <span className="staff-row-in h-2.5 w-2.5 rounded-full bg-rose-500" aria-label="Caisse à compter" /> : null}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="max-h-[80dvh] w-72 space-y-3 overflow-y-auto">
        <div>
          <p className="text-xs text-muted-foreground">
            {running
              ? `Ton shift · depuis ${new Date(t!.startedAt).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}`
              : t
                ? "Shift terminé"
                : "Pas encore de shift aujourd'hui"}
          </p>
          <p className="text-3xl font-black">{formatHm(live)}</p>
          <p className={cn("text-xs", connect ? "text-amber-700" : "text-muted-foreground")}>
            {connect ? "Connecte-toi au Wi-Fi de l'espace." : "Reste connecté au Wi-Fi de l'espace."}
          </p>
        </div>
        <StaffCaisseMenu data={data} onPick={() => setOpen(false)} />
        <div className="grid grid-cols-2 gap-2 text-sm">
          <div className="rounded-lg bg-muted p-2">
            <p className="text-xs text-muted-foreground">Semaine</p>
            <p className="font-bold">{formatHm(data.weekMinutes)}</p>
          </div>
          <div className="rounded-lg bg-muted p-2">
            <p className="text-xs text-muted-foreground">Mois</p>
            <p className="font-bold">{formatHm(data.monthMinutes)}</p>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
