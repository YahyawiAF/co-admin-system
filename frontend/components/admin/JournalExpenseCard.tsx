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
    <div className="col-span-full flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border-2 border-rose-200/70 bg-card px-3 py-2.5 dark:border-rose-900/60">
      <button type="button" onClick={onOpen} className="flex items-baseline gap-2 text-left">
        <span className="text-xs font-medium text-muted-foreground">Sorti aujourd&apos;hui</span>
        <span key={total} className="text-xl font-extrabold tabular-nums text-rose-600 animate-in zoom-in-95 fade-in-0 duration-300 motion-reduce:animate-none">
          −{dt(total)}
        </span>
      </button>
      <div className="flex flex-1 flex-wrap gap-1.5">
        {habits.map((s) => (
          <button
            key={s.label}
            type="button"
            disabled={add.isPending}
            onClick={() =>
              add.mutate({ amount: s.lastAmount, label: s.label, date, source: s.lastSource, kind: "JOURNALIER", category: s.category })
            }
            className="inline-flex items-center gap-1.5 rounded-full bg-muted/70 px-3 py-1.5 text-xs font-semibold transition-[background-color,transform] duration-150 hover:bg-primary/10 active:scale-95 disabled:opacity-60 motion-reduce:transition-none"
            title={`Ajouter ${s.label} ${dt(s.lastAmount, 2)}`}
          >
            <span aria-hidden>{categoryOf(cats, s.category).emoji}</span>+ {s.label}
            <b className="tabular-nums text-rose-600">{String(s.lastAmount).replace(".", ",")}</b>
          </button>
        ))}
        <button
          type="button"
          onClick={onOpen}
          className="inline-flex items-center gap-1 rounded-full bg-gradient-to-br from-indigo-600 to-violet-600 px-3 py-1.5 text-xs font-bold text-white transition-transform duration-150 active:scale-95 motion-reduce:transition-none"
        >
          <Plus className="h-3.5 w-3.5" />
          {habits.length ? "Autre" : "Dépense"}
          <kbd className="ml-1 hidden rounded border border-white/40 px-1 text-[11px] font-semibold sm:inline">D</kbd>
        </button>
      </div>
    </div>
  );
}
