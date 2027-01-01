"use client";

import { cn } from "@/lib/utils";

const DENOMS = [50, 20, 10, 5, 2, 1, 0.5, 0.2, 0.1];
export const cashCounted = (c: Record<number, number>) =>
  Math.round(DENOMS.reduce((a, d) => a + d * (c[d] ?? 0), 0) * 100) / 100;

/** Count the drawer with bill / coin buttons: tap « 20 » three times = 60 DT. */
export function CashCounter({
  counts,
  onChange,
  disabled,
  touch,
}: {
  counts: Record<number, number>;
  onChange: (c: Record<number, number>) => void;
  disabled?: boolean;
  /** Phones: « − » is a full-width button under the bill instead of a small corner one */
  touch?: boolean;
}) {
  const add = (d: number, by: number) => onChange({ ...counts, [d]: Math.max(0, (counts[d] ?? 0) + by) });
  return (
    <div className="grid grid-cols-3 gap-2">
      {DENOMS.map((d) => {
        const n = counts[d] ?? 0;
        return (
          <div
            key={d}
            className={cn(
              "relative",
              touch && "overflow-hidden rounded-2xl border-2 transition-colors duration-200 motion-reduce:transition-none",
              touch && (n ? "border-indigo-500 bg-indigo-50 dark:bg-indigo-950/40" : "border-transparent bg-muted/60")
            )}
          >
            <button
              type="button"
              disabled={disabled}
              onClick={() => add(d, 1)}
              className={cn(
                "grid w-full justify-items-center rounded-2xl px-2 py-2.5 transition-[background-color,border-color,transform] duration-150 active:scale-95 disabled:opacity-60 motion-reduce:transition-none",
                !touch && "border-2",
                !touch && (n ? "border-teal-600 bg-teal-50 dark:bg-teal-950/40" : "border-transparent bg-muted/60 hover:bg-muted")
              )}
            >
              <span className={cn("font-extrabold tabular-nums", touch ? "text-2xl" : "text-lg")}>
                {String(d).replace(".", ",")}
                {d >= 5 ? <span className="text-xs font-semibold text-muted-foreground"> DT</span> : null}
              </span>
              {touch ? null : <span className="text-xs font-semibold tabular-nums text-muted-foreground">×{n}</span>}
            </button>
            {touch ? (
              <button
                type="button"
                aria-label={`Retirer un ${d}`}
                disabled={disabled || !n}
                onClick={() => add(d, -1)}
                className={cn(
                  "flex h-11 w-full items-center justify-center gap-2 text-base font-bold tabular-nums transition-colors duration-200 motion-reduce:transition-none",
                  n ? "bg-indigo-100 text-indigo-800 dark:bg-indigo-900/50 dark:text-indigo-100" : "text-muted-foreground"
                )}
              >
                {n ? <span className="text-xl leading-none">−</span> : null}×{n}
              </button>
            ) : n && !disabled ? (
              <button
                type="button"
                aria-label={`Retirer un ${d}`}
                onClick={() => add(d, -1)}
                className="absolute right-1 top-1 grid h-6 w-6 place-items-center rounded-full bg-background text-sm font-bold shadow-sm animate-in zoom-in-50 duration-150 motion-reduce:animate-none"
              >
                −
              </button>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
