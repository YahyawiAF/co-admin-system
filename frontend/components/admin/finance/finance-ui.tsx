"use client";

import { useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";

/** Whole DT, the way money is read out loud. */
export const money = (n: number | null | undefined) => (n == null ? "—" : `${Math.round(n).toLocaleString("fr-FR")}\u00a0DT`);
export const n0 = (n: number) => Math.round(n).toLocaleString("fr-FR");
export const plural = (n: number, one: string, many = `${one}s`) => `${n0(n)} ${Math.abs(n) >= 2 ? many : one}`;

export type Tone = "good" | "warn" | "bad" | "calm";
const PILL: Record<Tone, string> = {
  good: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300",
  warn: "bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-300",
  bad: "bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300",
  calm: "bg-muted text-muted-foreground",
};

export function Pill({ tone = "calm", children, className }: { tone?: Tone; children: ReactNode; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[13px] font-semibold transition-colors duration-300", PILL[tone], className)}>
      {children}
    </span>
  );
}

/** « 12 % de plus que le mois d'avant »: a change in words, not a sign to decode. */
export function versus(pct: number | null | undefined, than: string): { text: string; tone: Tone } {
  if (pct == null) return { text: "pas de comparaison possible", tone: "calm" };
  const p = Math.round(Math.abs(pct));
  if (p < 2) return { text: `pareil ${than}`, tone: "calm" };
  if (pct > 300) return { text: `beaucoup plus ${than}`, tone: "good" };
  return { text: `${p} % de ${pct > 0 ? "plus" : "moins"} ${than}`, tone: pct > 0 ? "good" : "bad" };
}

/** The answer of a tab, first and in one sentence. The rest of the tab explains it. */
export function Answer({ children, sub, action }: { children: ReactNode; sub?: ReactNode; action?: ReactNode }) {
  return (
    <Card className="border-indigo-200 bg-indigo-50/60 shadow-none duration-300 animate-in fade-in-0 dark:border-indigo-900 dark:bg-indigo-950/30">
      <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4 sm:px-5">
        <div className="min-w-0 flex-[1_1_260px]">
          <p className="text-[17px] font-medium leading-snug sm:text-lg">{children}</p>
          {sub ? <div className="mt-1 text-sm text-muted-foreground">{sub}</div> : null}
        </div>
        {action}
      </CardContent>
    </Card>
  );
}

/** Folded section with a height transition (grid rows 0fr → 1fr). */
export function Fold({ title, hint, children, defaultOpen = false }: { title: string; hint?: string; children: ReactNode; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  // Mounted at the first opening, then kept: closing animates too, and what was typed inside stays
  const [seen, setSeen] = useState(defaultOpen);
  return (
    <section className="rounded-xl border bg-card">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => {
          setSeen(true);
          setOpen(!open);
        }}
        className="flex min-h-[52px] w-full items-center justify-between gap-3 rounded-xl px-4 py-3 text-left transition-colors duration-200 hover:bg-muted/50"
      >
        <span className="min-w-0">
          <span className="font-semibold">{title}</span>
          {hint ? <span className="block text-sm text-muted-foreground sm:ml-2 sm:inline">{hint}</span> : null}
        </span>
        <ChevronDown className={cn("h-5 w-5 shrink-0 text-muted-foreground transition-transform duration-300", open && "rotate-180")} />
      </button>
      <div className={cn("grid transition-[grid-template-rows,visibility] duration-300 ease-out", open ? "visible grid-rows-[1fr]" : "invisible grid-rows-[0fr]")}>
        <div className="min-h-0 min-w-0 overflow-hidden">{seen ? <div className="space-y-4 px-3 pb-4 pt-1 sm:px-4">{children}</div> : null}</div>
      </div>
    </section>
  );
}

/** Two to four choices, equal parts. */
export function Choice<T extends string | number>({ value, onChange, options, label, className }: { value: T; onChange: (v: T) => void; options: Array<[T, string]>; label: string; className?: string }) {
  return (
    <div role="group" aria-label={label} className={cn("inline-flex rounded-xl bg-muted p-1 text-sm", className)}>
      {options.map(([v, text]) => (
        <button
          key={v}
          type="button"
          aria-pressed={value === v}
          onClick={() => onChange(v)}
          className={cn(
            "min-h-9 flex-1 whitespace-nowrap rounded-lg px-3 font-medium transition-[background-color,color,box-shadow] duration-200",
            value === v ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

/** One number: its plain name, the value, one line of comparison. */
export function Figure({ label, value, sub, tone, onClick, info }: { label: string; value: ReactNode; sub?: ReactNode; tone?: Tone; onClick?: () => void; info?: ReactNode }) {
  const color = tone === "good" ? "text-emerald-700 dark:text-emerald-400" : tone === "bad" ? "text-rose-700 dark:text-rose-400" : tone === "warn" ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground";
  return (
    <div className="relative flex min-w-0 flex-col rounded-xl border bg-card transition-[border-color,box-shadow] duration-200 has-[>button:hover]:border-indigo-300 has-[>button:hover]:shadow-sm">
      {onClick ? <button type="button" aria-label={`${label} : voir le détail`} onClick={onClick} className="absolute inset-0 rounded-xl" /> : null}
      <div className="flex flex-1 flex-col gap-1 p-3.5 sm:p-4">
        <div className="flex items-center justify-between gap-2 text-sm text-muted-foreground">
          <span>{label}</span>
          {info ? <span className="relative">{info}</span> : null}
        </div>
        <div className="text-xl font-bold tabular-nums sm:text-2xl">{value}</div>
        {sub ? <div className={cn("text-[13px] leading-snug", color)}>{sub}</div> : null}
      </div>
    </div>
  );
}
