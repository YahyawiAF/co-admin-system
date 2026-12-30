"use client";

import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { staffShiftsApi } from "@/lib/api/resources";
import { dt } from "@/lib/finance-queries";
import { cn } from "@/lib/utils";

const BEAT_MS = 2 * 60_000;

export function formatHm(min: number) {
  const m = Math.max(0, Math.round(min));
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")}`;
}

/** Staff header chip: the beat opens the shift on the space Wi-Fi; shows hours, never money. */
export function StaffShiftClock() {
  const { data, fetchStatus } = useQuery({
    queryKey: ["staff-shift-beat"],
    queryFn: () => staffShiftsApi.beat(),
    refetchInterval: BEAT_MS,
    refetchIntervalInBackground: true,
    retry: false,
  });
  // Tick between beats so the minutes move
  const [, setTick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setTick((n) => n + 1), 30_000);
    return () => clearInterval(t);
  }, []);

  if (!data) return null;
  const t = data.today;
  const running = !!t && !t.endedAt;
  const live = running
    ? Math.max(t.minutes, (Date.now() - new Date(t.startedAt).getTime()) / 60_000)
    : t?.minutes ?? 0;
  // Offline, or on another connection. Hours keep running either way
  const connect = !data.onWifi || fetchStatus === "paused";

  const label = !t ? "⏱ —" : running ? `⏱ ${formatHm(live)}` : `✓ ${formatHm(live)}`;

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          className={cn(
            "inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-semibold transition-colors duration-200",
            running && !connect && "bg-emerald-50 text-emerald-700",
            connect && "bg-amber-50 text-amber-800",
            !running && !connect && "bg-muted text-muted-foreground"
          )}
        >
          {running && !connect ? (
            <span className="h-2 w-2 rounded-full bg-emerald-500 motion-safe:animate-pulse" />
          ) : null}
          {connect ? (
            <span className="whitespace-nowrap">
              📶 Connecte-toi<span className="max-sm:hidden"> au Wi-Fi</span>
            </span>
          ) : (
            label
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-64 space-y-3">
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
        {data.caisse ? (
          <div className="rounded-lg bg-teal-50 p-2 dark:bg-teal-950/40">
            <p className="text-xs text-muted-foreground">
              Caisse à toi · depuis {new Date(data.caisse.startedAt).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}
            </p>
            <p className="text-lg font-bold">{dt(data.caisse.startAmount, 2)} reçus</p>
          </div>
        ) : null}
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
