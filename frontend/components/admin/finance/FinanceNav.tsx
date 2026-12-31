"use client";

import { useState } from "react";
import { BarChart3, CalendarRange, ChevronLeft, ChevronRight, Home, Wallet } from "lucide-react";
import { format } from "date-fns";
import { fr } from "date-fns/locale";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

/**
 * Four questions instead of twelve tabs. The ids are the `?tab=` values used by links
 * all over the app and in the backend: never rename them.
 */
export const FINANCE_GROUPS = [
  { id: "apercu", label: "Aperçu", icon: Home, tabs: [{ id: "apercu", label: "Vue d’ensemble" }] },
  {
    id: "prevision",
    label: "Prévision",
    icon: CalendarRange,
    tabs: [
      { id: "prevision", label: "Le mois, jour par jour" },
      { id: "annee", label: "L’année scolaire" },
    ],
  },
  {
    id: "argent",
    label: "Argent",
    icon: Wallet,
    tabs: [
      { id: "caisse", label: "Caisse" },
      { id: "depenses", label: "Dépenses" },
      { id: "coffre", label: "Coffre" },
      { id: "argent", label: "Disponible" },
    ],
  },
  {
    id: "analyse",
    label: "Analyse",
    icon: BarChart3,
    tabs: [
      { id: "jour", label: "Un jour" },
      { id: "mois", label: "Bilan du mois" },
      { id: "frequentation", label: "Affluence" },
      { id: "cafe", label: "Café" },
      { id: "nouveaux", label: "Clients" },
    ],
  },
] as const;

export type FinanceTab = (typeof FINANCE_GROUPS)[number]["tabs"][number]["id"];
export const isFinanceTab = (t: string | null): t is FinanceTab => FINANCE_GROUPS.some((g) => g.tabs.some((x) => x.id === t));
/** Tabs about one month: they share the month picker of the page. */
export const MONTH_TABS: FinanceTab[] = ["apercu", "prevision", "depenses", "mois", "cafe"];

export function FinanceNav({ tab, onTab }: { tab: FinanceTab; onTab: (t: FinanceTab) => void }) {
  const group = FINANCE_GROUPS.find((g) => g.tabs.some((t) => t.id === tab)) ?? FINANCE_GROUPS[0];
  // Coming back to a group opens the tab left there
  const [last, setLast] = useState<Record<string, FinanceTab>>({});
  const go = (t: FinanceTab) => {
    setLast((l) => ({ ...l, [group.id]: tab }));
    onTab(t);
  };
  return (
    <nav aria-label="Finance" className="space-y-2">
      <div className="grid grid-cols-4 gap-1 rounded-2xl bg-muted p-1 sm:max-w-2xl">
        {FINANCE_GROUPS.map((g) => {
          const on = g.id === group.id;
          return (
            <button
              key={g.id}
              type="button"
              aria-current={on ? "true" : undefined}
              onClick={() => (on ? undefined : go(last[g.id] ?? g.tabs[0].id))}
              className={cn(
                "flex min-h-12 items-center justify-center gap-2 rounded-xl px-1 text-sm font-semibold transition-[background-color,color,box-shadow] duration-200 max-sm:flex-col max-sm:gap-0.5 max-sm:py-1.5 max-sm:text-[13px]",
                on ? "bg-gradient-to-br from-indigo-600 to-violet-600 text-white shadow-sm" : "text-muted-foreground hover:bg-background hover:text-foreground",
              )}
            >
              <g.icon className="h-4 w-4 shrink-0" aria-hidden />
              {g.label}
            </button>
          );
        })}
      </div>
      {group.tabs.length > 1 ? (
        <div
          key={group.id}
          className={cn(
            "grid gap-1.5 duration-300 animate-in fade-in-0 slide-in-from-top-1 sm:flex sm:flex-wrap",
            group.tabs.length === 2 ? "grid-cols-2" : group.tabs.length === 4 ? "grid-cols-4" : "grid-cols-3",
          )}
        >
          {group.tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              aria-current={t.id === tab ? "page" : undefined}
              onClick={() => go(t.id)}
              className={cn(
                "min-h-11 rounded-xl border px-1.5 text-[13px] font-medium leading-tight transition-colors duration-200 sm:px-4 sm:text-sm",
                t.id === tab
                  ? "border-indigo-600 bg-indigo-50 text-indigo-800 dark:border-indigo-400 dark:bg-indigo-950/60 dark:text-indigo-200"
                  : "bg-card text-muted-foreground hover:border-indigo-300 hover:text-foreground",
              )}
            >
              {t.label}
            </button>
          ))}
        </div>
      ) : null}
    </nav>
  );
}

const shift = (key: string, by: number) => format(new Date(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1 + by, 1), "yyyy-MM");
const name = (key: string, f: string) => format(new Date(`${key}-15T12:00:00`), f, { locale: fr });

/** The one month picker of Finance: ‹ novembre 2026 ›, tap the name to jump further. */
export function MonthPicker({ value, onChange }: { value: string; onChange: (key: string) => void }) {
  const [open, setOpen] = useState(false);
  const [year, setYear] = useState(Number(value.slice(0, 4)));
  const now = format(new Date(), "yyyy-MM");
  const arrow = "fin-icon grid h-10 w-10 shrink-0 place-items-center rounded-full transition-colors duration-200 hover:bg-muted";
  return (
    <div className="inline-flex items-center rounded-full border bg-card p-0.5">
      <button type="button" aria-label="Mois précédent" className={arrow} onClick={() => onChange(shift(value, -1))}>
        <ChevronLeft className="h-4 w-4" />
      </button>
      <Popover
        open={open}
        onOpenChange={(o) => {
          setYear(Number(value.slice(0, 4)));
          setOpen(o);
        }}
      >
        <PopoverTrigger asChild>
          <button type="button" aria-label={`Mois affiché : ${name(value, "MMMM yyyy")}. Changer`} className="h-10 min-w-36 rounded-full px-2 text-center font-bold capitalize transition-colors duration-200 hover:bg-muted">
            {name(value, "MMMM yyyy")}
          </button>
        </PopoverTrigger>
        <PopoverContent className="fin w-72 p-3" align="center">
          <div className="mb-2 flex items-center justify-between">
            <button type="button" aria-label="Année précédente" className={arrow} onClick={() => setYear(year - 1)}>
              <ChevronLeft className="h-4 w-4" />
            </button>
            <b className="tabular-nums">{year}</b>
            <button type="button" aria-label="Année suivante" className={arrow} onClick={() => setYear(year + 1)}>
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, "0")}`).map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={k === value}
                onClick={() => {
                  onChange(k);
                  setOpen(false);
                }}
                className={cn(
                  "min-h-11 rounded-lg text-sm capitalize transition-colors duration-200",
                  k === value ? "bg-indigo-600 font-semibold text-white" : "hover:bg-muted",
                  k === now && k !== value && "ring-1 ring-indigo-500",
                )}
              >
                {name(k, "MMM")}
              </button>
            ))}
          </div>
          {value !== now ? (
            <button
              type="button"
              className="mt-2 min-h-11 w-full rounded-lg text-sm font-semibold text-indigo-700 transition-colors duration-200 hover:bg-muted dark:text-indigo-300"
              onClick={() => {
                onChange(now);
                setOpen(false);
              }}
            >
              Revenir à ce mois
            </button>
          ) : null}
        </PopoverContent>
      </Popover>
      <button type="button" aria-label="Mois suivant" className={arrow} onClick={() => onChange(shift(value, 1))}>
        <ChevronRight className="h-4 w-4" />
      </button>
    </div>
  );
}
