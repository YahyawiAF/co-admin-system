"use client";

import { useEffect } from "react";
import { Plus } from "lucide-react";
import { dt } from "@/lib/finance-queries";
import { categoryOf, useExpenseCategories } from "@/lib/expense-categories";
import { useAddExpense, useExpenseSuggestions } from "@/components/admin/finance/QuickExpenseDialog";

/** Journal: what left the cash today + the usual purchases in one tap (undo in the toast). Key D opens the full dialog. */
export function JournalExpenseCard({
  date,
  total,
  onOpen,
}: {
  /** yyyy-MM-dd */
  date: string;
  total: number;
  onOpen: () => void;
}) {
  const { data: cats = [] } = useExpenseCategories();
  const { data: suggestions = [] } = useExpenseSuggestions();
  const add = useAddExpense();
  const habits = suggestions.filter((s) => s.category && s.count > 1).slice(0, 4);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "d" || e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest("input, textarea, select, [contenteditable=true], [role=dialog]")) return;
      e.preventDefault();
      onOpen();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onOpen]);

  return (
    <div className="col-span-full grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-2 rounded-xl border-2 border-rose-200/70 bg-card px-3 py-2.5 sm:flex sm:gap-4 dark:border-rose-900/60">
      <button type="button" onClick={onOpen} className="min-w-0 text-left sm:shrink-0">
        <span className="block text-xs font-medium text-muted-foreground">Sorti aujourd&apos;hui</span>
        <span key={total} className="block text-xl font-extrabold tabular-nums text-rose-600 animate-in zoom-in-95 fade-in-0 duration-300 motion-reduce:animate-none">
          −{dt(total)}
        </span>
      </button>
      <button
        type="button"
        onClick={onOpen}
        className="inline-flex h-10 items-center gap-1 justify-self-end rounded-full bg-gradient-to-br from-indigo-600 to-violet-600 px-4 text-sm font-bold text-white transition-transform duration-150 active:scale-95 motion-reduce:transition-none sm:order-last sm:ml-auto"
      >
        <Plus className="h-4 w-4" />
        Dépense
        <kbd className="ml-1 hidden rounded border border-white/40 px-1 text-[11px] font-semibold sm:inline">D</kbd>
      </button>
      {habits.length ? (
        // Usual purchases in one tap; phones scroll them sideways instead of piling up
        <div className="col-span-2 -mx-1 flex min-w-0 gap-1.5 overflow-x-auto px-1 [scrollbar-width:none] sm:flex-1 sm:flex-wrap sm:overflow-visible">
          {habits.map((s) => (
            <button
              key={s.label}
              type="button"
              disabled={add.isPending}
              onClick={() =>
                add.mutate({ amount: s.lastAmount, label: s.label, date, source: s.lastSource, kind: "JOURNALIER", category: s.category })
              }
              className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full bg-muted/70 px-3 text-sm font-semibold transition-[background-color,transform] duration-150 hover:bg-primary/10 active:scale-95 disabled:opacity-60 motion-reduce:transition-none"
              title={`Ajouter ${s.label} ${dt(s.lastAmount, 2)}`}
            >
              <span aria-hidden>{categoryOf(cats, s.category).emoji}</span>+ {s.label}
              <b className="tabular-nums text-rose-600">{String(s.lastAmount).replace(".", ",")}</b>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
