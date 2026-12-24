"use client";

import { useEffect, useState, type MouseEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Receipt } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { JournalTile } from "@/components/admin/JournalTile";
import { dailyExpensesApi } from "@/lib/api/resources";
import { EXPENSE_SOURCE_LABEL, dt, invalidateMoney } from "@/lib/finance-queries";
import { categoryOf, useExpenseCategories } from "@/lib/expense-categories";
import { useAddExpense, useExpenseSuggestions } from "@/components/admin/finance/QuickExpenseDialog";

/** Journal: what left the cash today + the usual purchases in one tap (undo in the toast). Key D opens the side panel. */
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
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const { data: rows = [] } = useQuery({
    queryKey: ["expenses-day", date],
    queryFn: () => dailyExpensesApi.list(date),
  });
  const remove = useMutation({
    mutationFn: (id: string) => dailyExpensesApi.remove(id),
    onSuccess: () => invalidateMoney(queryClient),
    onError: (e: Error) => toast.error(e.message),
  });
  const habits = suggestions.filter((s) => s.category && s.count > 1).slice(0, 4);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "d" || e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest("input, textarea, select, [contenteditable=true], [role=dialog]")) return;
      if (document.querySelector("[role=dialog][data-state=open]")) return;
      e.preventDefault();
      setOpen(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // detail > 1 = second tap of a double tap: one expense, not two
  const quickAdd = (e: MouseEvent, s: (typeof habits)[number]) =>
    e.detail < 2 &&
    add.mutate({ amount: s.lastAmount, label: s.label, date, source: s.lastSource, kind: "JOURNALIER", category: s.category });

  return (
    <>
    <JournalTile
      icon={<Receipt />}
      iconClass="bg-rose-100 text-rose-600 dark:bg-rose-950/50"
      title="Dépense"
      hotkey="D"
      sub={
        <>
          Sorti{" "}
          <b key={total} className="inline-block tabular-nums text-rose-600 animate-in zoom-in-95 fade-in-0 duration-300 motion-reduce:animate-none">
            −{dt(total)}
          </b>
        </>
      }
      onClick={() => setOpen(true)}
    />
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 data-[state=open]:duration-300 sm:max-w-md">
        <div className="border-b px-5 py-4 pr-12">
          <SheetTitle>
            Dépense · sorti <span className="tabular-nums text-rose-600">{dt(total, 2)}</span>
          </SheetTitle>
        </div>
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-5">
          {habits.length ? (
            <div className="grid grid-cols-2 gap-2">
              {habits.map((s) => (
                <button
                  key={s.label}
                  type="button"
                  disabled={add.isPending}
                  onClick={(e) => quickAdd(e, s)}
                  className="flex min-h-[60px] items-center gap-2 rounded-2xl bg-muted/70 px-3 py-2 text-left text-sm font-semibold transition-[background-color,transform] duration-150 hover:bg-rose-100 active:scale-95 disabled:opacity-60 motion-reduce:transition-none dark:hover:bg-rose-950/50"
                >
                  <span aria-hidden>{categoryOf(cats, s.category).emoji}</span>
                  <span className="min-w-0 flex-1 break-words leading-tight">{s.label}</span>
                  <b className="shrink-0 tabular-nums text-rose-600">{String(s.lastAmount).replace(".", ",")}</b>
                </button>
              ))}
            </div>
          ) : null}
          {rows.length ? (
            <div className="space-y-1.5">
              <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Ce jour</p>
              <ul className="divide-y rounded-xl border">
                {rows.map((r) => (
                  <li key={r.id} className="flex items-center gap-2 px-3 py-2 text-sm animate-in fade-in-0 duration-200 motion-reduce:animate-none">
                    <span aria-hidden>{categoryOf(cats, r.category).emoji}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{r.label}</span>
                      <span className="block text-xs text-muted-foreground">{EXPENSE_SOURCE_LABEL[r.source]}</span>
                    </span>
                    <b className="shrink-0 tabular-nums text-rose-600">−{dt(r.amount, 2)}</b>
                    <Button size="sm" variant="ghost" disabled={remove.isPending} onClick={() => remove.mutate(r.id)}>
                      Retirer
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
        <div className="border-t p-4">
          <Button
            className="h-12 w-full gap-2 rounded-full bg-gradient-to-br from-indigo-600 to-violet-600 text-base font-extrabold text-white hover:opacity-90"
            onClick={() => {
              setOpen(false);
              onOpen();
            }}
          >
            <Plus className="h-5 w-5" />
            Autre dépense
          </Button>
        </div>
      </SheetContent>
    </Sheet>
    {/* Phones */}
    <div className="sm:hidden col-span-full grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-2 rounded-xl border-2 border-rose-200/70 bg-card px-3 py-2.5 sm:flex sm:gap-4 dark:border-rose-900/60">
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
              onClick={(e) => quickAdd(e, s)}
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
    </>
  );
}
