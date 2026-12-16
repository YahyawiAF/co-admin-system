"use client";

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { format, isToday } from "date-fns";
import { fr } from "date-fns/locale";
import { ChevronLeft, ChevronDown, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import {
  caisseApi,
  dailyExpensesApi,
  type DailyExpense,
  type DailyExpenseInput,
  type ExpenseCategoryDef,
  type ExpenseSource,
  type ExpenseSuggestion,
} from "@/lib/api/resources";
import { EXPENSE_SOURCE_LABEL, dt, invalidateMoney } from "@/lib/finance-queries";
import { categoryOf, useExpenseCategories } from "@/lib/expense-categories";

const STEPS = [0.5, 1, 2, 5, 10, 20, 50];
const SPREADS = [3, 6, 12];
const round2 = (n: number) => Math.round(n * 100) / 100;
const monthKey = (d: Date) => format(d, "yyyy-MM");
const monthName = (key: string) => format(new Date(`${key}-15T12:00:00`), "MMMM", { locale: fr });

/** What was bought lately (shared by the dialog and the Journal chips). */
export function useExpenseSuggestions(enabled = true) {
  return useQuery({
    queryKey: ["expense-suggestions"],
    queryFn: () => dailyExpensesApi.suggestions(),
    enabled,
    staleTime: 60_000,
  });
}

/** Save an expense, toast it with « Annuler » (undo = delete). */
export function useAddExpense(onSaved?: () => void) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: DailyExpenseInput) => dailyExpensesApi.create(input),
    onSuccess: (row) => {
      invalidateMoney(queryClient);
      toast.success(`${row.label} · −${dt(row.amount, 2)}${row.isPersonal ? " · perso" : ""}`, {
        action: {
          label: "Annuler",
          onClick: () =>
            dailyExpensesApi.remove(row.id).then(() => {
              invalidateMoney(queryClient);
              toast("Dépense annulée");
            }),
        },
      });
      onSaved?.();
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

export type ExpensePreset = { category?: string | null; label?: string; amount?: number };

const chipBase =
  "rounded-full border px-3 py-1.5 text-sm font-semibold transition-colors duration-200 motion-reduce:transition-none";
const chipOn = "border-foreground bg-foreground text-background";

/** Add an expense: category → known item → Ajouter. A preset (Récents, Journal) jumps to the form. */
export function QuickExpenseDialog({
  open,
  onOpenChange,
  date,
  preset,
  editing,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** yyyy-MM-dd */
  date: string;
  preset?: ExpensePreset | null;
  /** Modify this expense (label, amount, category, paid with) */
  editing?: DailyExpense | null;
}) {
  const queryClient = useQueryClient();
  const { data: allCats = [] } = useExpenseCategories();
  const cats = allCats.filter((c) => !c.archived);
  const { data: suggestions = [] } = useExpenseSuggestions(open);
  const [catKey, setCatKey] = useState<string | null>(null);
  const [amount, setAmount] = useState("");
  const [label, setLabel] = useState("");
  const [source, setSource] = useState<ExpenseSource>("CAISSE");
  /** "this" | "last" | number of months to spread over */
  const [forWhen, setForWhen] = useState<"this" | "last" | number>("this");
  const [more, setMore] = useState(false);

  const fill = (p: ExpensePreset | null | undefined, list: ExpenseCategoryDef[]) => {
    const cat = list.find((c) => c.key === p?.category) ?? null;
    const known = suggestions.find((s) => s.label === p?.label);
    setCatKey(cat?.key ?? null);
    setLabel(p?.label ?? "");
    setAmount(p?.amount ? String(p.amount) : "");
    setSource(known?.lastSource ?? cat?.defaultSource ?? "CAISSE");
    setForWhen("this");
    setMore(false);
  };

  useEffect(() => {
    if (!open) return;
    fill(editing ? { category: editing.category ?? cats.find((c) => c.key === "AUTRE")?.key, label: editing.label, amount: editing.amount } : preset, cats);
    if (editing) setSource(editing.source);
    // Reset only when the dialog opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const cat = cats.find((c) => c.key === catKey) ?? null;
  const thisMonth = date.slice(0, 7);
  const lastMonth = monthKey(new Date(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 2, 1));
  const value = Number(amount.replace(",", "."));
  const valid = Number.isFinite(value) && value > 0 && label.trim().length > 0;
  const day = new Date(`${date}T12:00:00`);

  const { data: dayRows = [] } = useQuery({
    queryKey: ["expenses-day", date],
    queryFn: () => dailyExpensesApi.list(date),
    enabled: open,
  });
  const { data: caisse } = useQuery({
    queryKey: ["caisse-summary", date],
    queryFn: () => caisseApi.summary(date),
    enabled: open && !!cat && source === "CAISSE",
  });
  const { data: coffre } = useQuery({
    queryKey: ["coffre"],
    queryFn: () => caisseApi.coffre(),
    enabled: open && !!cat && source === "COFFRE",
  });
  const dayTotal = dayRows.reduce((a, r) => a + r.amount, 0);

  const recents = suggestions.filter((s) => s.category).slice(0, 6);
  const items = useMemo(
    () => (cat ? suggestions.filter((s) => s.category === cat.key).slice(0, 8) : []),
    [cat, suggestions],
  );

  const add = useAddExpense(() => onOpenChange(false));
  const save = useMutation({
    mutationFn: (id: string) =>
      dailyExpensesApi.update(id, { amount: round2(value), label: label.trim(), source, category: cat?.key }),
    onSuccess: () => {
      toast.success("Modifié");
      invalidateMoney(queryClient);
      onOpenChange(false);
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const remove = useMutation({
    mutationFn: (id: string) => dailyExpensesApi.remove(id),
    onSuccess: () => invalidateMoney(queryClient),
    onError: (e: Error) => toast.error(e.message),
  });

  const pickItem = (s: ExpenseSuggestion) => {
    setLabel(s.label);
    setAmount(String(s.lastAmount));
    setSource(s.lastSource);
  };
  const bump = (step: number) => setAmount(String(round2((Number.isFinite(value) ? value : 0) + step)));
  const submit = () => {
    if (!valid || !cat) return;
    if (editing) return save.mutate(editing.id);
    add.mutate({
      amount: round2(value),
      label: label.trim(),
      date,
      source,
      kind: "JOURNALIER",
      category: cat.key,
      forMonth: forWhen === "last" ? lastMonth : thisMonth,
      spreadMonths: typeof forWhen === "number" ? forWhen : 1,
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* Phones: bottom sheet sized to the visible screen (dvh), so the keyboard never pushes it off */}
      {/* minmax(0,1fr): the sideways « Récents » row must not widen the grid past the screen */}
      <DialogContent className="max-h-[92dvh] grid-cols-[minmax(0,1fr)] overflow-y-auto overscroll-contain sm:max-w-xl max-sm:bottom-0 max-sm:left-0 max-sm:top-auto max-sm:max-w-none max-sm:translate-x-0 max-sm:translate-y-0 max-sm:rounded-t-3xl max-sm:p-4 max-sm:pb-[max(1rem,env(safe-area-inset-bottom))] max-sm:data-[state=open]:slide-in-from-left-0 max-sm:data-[state=open]:slide-in-from-bottom-10 max-sm:data-[state=open]:zoom-in-100 max-sm:data-[state=closed]:slide-out-to-left-0 max-sm:data-[state=closed]:slide-out-to-bottom-10 max-sm:data-[state=closed]:zoom-out-100">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-lg">
            {cat ? (
              <button
                type="button"
                onClick={() => setCatKey(null)}
                className="grid h-9 w-9 place-items-center rounded-full bg-muted transition-colors hover:bg-muted/70"
                aria-label="Retour aux catégories"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
            ) : null}
            {cat ? `${cat.emoji} ${cat.name}` : editing ? "Modifier · catégorie" : "Nouvelle dépense"}
          </DialogTitle>
          <DialogDescription className="capitalize">
            {isToday(day) ? "Aujourd'hui · " : ""}
            {format(day, "EEEE d MMMM", { locale: fr })}
          </DialogDescription>
        </DialogHeader>

        {!cat ? (
          <div key="pick" className="space-y-4 animate-in fade-in-0 slide-in-from-left-2 duration-200 motion-reduce:animate-none">
            {recents.length ? (
              <div className="space-y-2">
                <div className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Récents</div>
                <div className="flex gap-2 overflow-x-auto pb-1 [scrollbar-width:none]">
                  {recents.map((s) => {
                    const c = categoryOf(cats, s.category);
                    return (
                      <button
                        key={s.label}
                        type="button"
                        onClick={() => fill({ category: s.category, label: s.label, amount: s.lastAmount }, cats)}
                        className="flex shrink-0 items-center gap-2 rounded-2xl bg-muted/60 px-3.5 py-2.5 text-sm font-semibold transition-[background-color,transform] duration-150 hover:bg-primary/10 active:scale-95 motion-reduce:transition-none"
                      >
                        <span aria-hidden>{c.emoji}</span>
                        {s.label}
                        <b className="tabular-nums text-rose-600">{dt(s.lastAmount, 2)}</b>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : null}
            <div className="grid grid-cols-3 gap-2">
              {cats.map((c) => (
                <button
                  key={c.key}
                  type="button"
                  onClick={() => fill({ category: c.key }, cats)}
                  style={{ ["--c" as string]: c.color }}
                  className="grid justify-items-center gap-1 rounded-2xl border-2 border-transparent bg-[color-mix(in_srgb,var(--c)_10%,transparent)] px-2 py-3.5 text-sm font-semibold transition-[border-color,transform] duration-150 hover:border-[var(--c)] active:scale-95 motion-reduce:transition-none"
                >
                  <span className="text-2xl" aria-hidden>{c.emoji}</span>
                  <span className="text-center leading-tight">{c.name}</span>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <form
            key="form"
            className="min-w-0 space-y-4 animate-in fade-in-0 slide-in-from-right-2 duration-200 motion-reduce:animate-none"
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            {cat.excludeFromProfit ? (
              <div className="rounded-xl bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-800 dark:bg-amber-950/30 dark:text-amber-300">
                Hors bénéfice : sort de la caisse, ne compte pas dans le bénéfice.
              </div>
            ) : null}

            {items.length ? (
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {items.map((s) => (
                  <button
                    key={s.label}
                    type="button"
                    onClick={() => pickItem(s)}
                    aria-pressed={label === s.label}
                    className={cn(
                      "rounded-xl border-2 bg-muted/50 px-3 py-2 text-left transition-colors duration-200 motion-reduce:transition-none",
                      label === s.label ? "border-primary bg-primary/10" : "border-transparent hover:bg-muted",
                    )}
                  >
                    <div className="truncate text-sm font-semibold">{s.label}</div>
                    <div className="text-xs tabular-nums text-muted-foreground">{dt(s.lastAmount, 2)}</div>
                  </button>
                ))}
              </div>
            ) : null}
            <Input
              aria-label="C'était quoi ?"
              placeholder={items.length ? "Autre chose…" : "C'était quoi ?"}
              value={items.some((s) => s.label === label) ? "" : label}
              onChange={(e) => setLabel(e.target.value)}
              maxLength={120}
              autoFocus={!items.length && !label}
            />

            <div className="space-y-2">
              <div className="flex items-center gap-2 rounded-2xl bg-muted/60 px-4">
                <input
                  aria-label="Montant"
                  inputMode="decimal"
                  placeholder="0"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value.replace(/[^\d.,]/g, ""))}
                  className="h-16 w-full min-w-0 flex-1 bg-transparent text-4xl font-extrabold tabular-nums outline-none"
                />
                <span className="font-bold text-muted-foreground">DT</span>
                {amount ? (
                  <button type="button" onClick={() => setAmount("")} aria-label="Remettre à zéro" className="p-1 text-muted-foreground">
                    <X className="h-4 w-4" />
                  </button>
                ) : null}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {STEPS.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => bump(s)}
                    className="rounded-full bg-muted/60 px-3.5 py-2 text-sm font-bold tabular-nums transition-[background-color,transform] duration-150 hover:bg-primary/10 active:scale-95 motion-reduce:transition-none"
                  >
                    +{String(s).replace(".", ",")}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex flex-wrap gap-1.5">
                {(Object.keys(EXPENSE_SOURCE_LABEL) as ExpenseSource[]).map((s) => (
                  <button key={s} type="button" onClick={() => setSource(s)} aria-pressed={source === s} className={cn(chipBase, source === s ? chipOn : "hover:bg-muted/60")}>
                    {EXPENSE_SOURCE_LABEL[s]}
                  </button>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">
                {source === "CAISSE" && caisse && caisse.expectedClose > 0
                  ? <>Caisse après : <b className="tabular-nums text-foreground">{dt(caisse.expectedClose - (value || 0), 2)}</b></>
                  : source === "COFFRE" && coffre
                    ? <>Coffre après : <b className={cn("tabular-nums", coffre.balance - (value || 0) < 0 ? "text-rose-600" : "text-foreground")}>{dt(coffre.balance - (value || 0), 2)}</b></>
                    : source === "AUTRE"
                      ? "Carte ou virement : la caisse ne bouge pas."
                      : null}
              </p>
            </div>

            <div hidden={!!editing}>
              <button
                type="button"
                onClick={() => setMore((m) => !m)}
                className="flex items-center gap-1 text-sm font-semibold text-primary"
                aria-expanded={more}
              >
                Plus d&apos;options
                <ChevronDown className={cn("h-4 w-4 transition-transform duration-200 motion-reduce:transition-none", more && "rotate-180")} />
              </button>
              <div className={cn("grid transition-[grid-template-rows] duration-300 motion-reduce:transition-none", more ? "grid-rows-[1fr]" : "grid-rows-[0fr]")}>
                <div className="overflow-hidden">
                  <div className="flex flex-wrap gap-1.5 pt-2">
                    {(
                      [
                        ["this", `Pour ${monthName(thisMonth)}`],
                        ["last", `Pour ${monthName(lastMonth)}`],
                        ...SPREADS.map((n) => [n, `Répartir ${n} mois`] as const),
                      ] as Array<readonly ["this" | "last" | number, string]>
                    ).map(([k, text]) => (
                      <button key={String(k)} type="button" onClick={() => setForWhen(k)} aria-pressed={forWhen === k} className={cn(chipBase, forWhen === k ? chipOn : "hover:bg-muted/60")}>
                        {text}
                      </button>
                    ))}
                  </div>
                  {typeof forWhen === "number" && value > 0 ? (
                    <p className="pt-1 text-xs text-muted-foreground">{dt(value / forWhen, 2)} par mois pendant {forWhen} mois.</p>
                  ) : null}
                </div>
              </div>
            </div>

            <Button type="submit" size="lg" className="h-14 w-full rounded-full text-base font-extrabold" disabled={!valid || add.isPending || save.isPending}>
              {editing ? `Enregistrer · ${dt(value || 0, 2)}` : valid ? `Ajouter ${label.trim()} −${dt(value, 2)}` : "Ajouter"}
            </Button>
          </form>
        )}

        {!cat ? (
          <div className="space-y-2 border-t pt-4">
            <div className="flex items-center justify-between text-sm">
              <span className="font-semibold">Ce jour</span>
              <span className="tabular-nums text-muted-foreground">{dayRows.length ? `−${dt(dayTotal, 2)}` : "aucune"}</span>
            </div>
            {dayRows.length ? (
              <ul className="divide-y rounded-xl border">
                {dayRows.map((r) => {
                  const c = categoryOf(cats, r.category);
                  return (
                    <li key={r.id} className="flex items-center gap-2 px-3 py-2 text-sm animate-in fade-in-0 duration-200 motion-reduce:animate-none">
                      <span aria-hidden>{c.emoji}</span>
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-medium">{r.label}</div>
                        <div className="text-xs text-muted-foreground">
                          {c.name} · {EXPENSE_SOURCE_LABEL[r.source]} · {format(new Date(r.createdAt), "HH:mm")}
                        </div>
                      </div>
                      <span className="shrink-0 font-semibold tabular-nums text-rose-600">−{dt(r.amount, 2)}</span>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        className="h-8 w-8 shrink-0 text-muted-foreground hover:text-destructive"
                        disabled={remove.isPending}
                        onClick={() => remove.mutate(r.id)}
                        aria-label="Supprimer"
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
