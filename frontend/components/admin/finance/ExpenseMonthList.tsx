"use client";

import { useMemo } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { fr } from "date-fns/locale";
import { CalendarRange, MoreHorizontal, Pencil, Plus, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ListPager, usePaged } from "@/components/ui/list-pager";
import { cn } from "@/lib/utils";
import { dailyExpensesApi, type DailyExpense, type ExpenseCategoryDef, type ExpenseMonthOverview } from "@/lib/api/resources";
import { EXPENSE_SOURCE_LABEL, dt, invalidateMoney } from "@/lib/finance-queries";
import { categoryOf } from "@/lib/expense-categories";
import { InfoButton, InfoCalc } from "./InfoModal";

const shiftMonth = (key: string, by: number) => format(new Date(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1 + by, 1), "yyyy-MM");
const monthName = (key: string) => format(new Date(`${key}-15T12:00:00`), "MMMM yyyy", { locale: fr });
const monthShort = (key: string) => format(new Date(`${key}-15T12:00:00`), "MMM yy", { locale: fr });
const dayKey = (r: DailyExpense) => format(new Date(r.date ?? r.createdAt), "yyyy-MM-dd");
const pill = "inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold";

export type ExpenseRow = DailyExpense & { group: "fixe" | "jour" };

/** Every expense that counts in the month (charges + daily). */
export function monthRows(data: ExpenseMonthOverview): ExpenseRow[] {
  const fixed = [...data.recurring.flatMap((c) => c.payments), ...data.oneOff].map((r) => ({ ...r, group: "fixe" as const }));
  const daily = data.daily.rows.map((r) => ({ ...r, group: "jour" as const }));
  return [...fixed, ...daily].sort((a, b) => (b.date ?? b.createdAt).localeCompare(a.date ?? a.createdAt));
}

/** Change a row's category in one click (menu of the owner's categories). */
export function CategoryMenu({ row, cats }: { row: DailyExpense; cats: ExpenseCategoryDef[] }) {
  const qc = useQueryClient();
  const c = categoryOf(cats, row.category);
  const retag = useMutation({
    mutationFn: (key: string) => dailyExpensesApi.update(row.id, { category: key }),
    onSuccess: (r) => {
      toast.success(`${r.label} → ${r.categoryLabel}`);
      invalidateMoney(qc);
    },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`Catégorie : ${c.name}. Changer`}
          title="Changer la catégorie"
          style={{ ["--c" as string]: c.color }}
          className="fin-icon grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[color-mix(in_srgb,var(--c)_14%,transparent)] text-lg transition-[background-color] duration-200 hover:bg-[color-mix(in_srgb,var(--c)_30%,transparent)]"
        >
          <span aria-hidden>{c.emoji}</span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        {cats.filter((x) => !x.archived).map((x) => (
          <DropdownMenuItem key={x.key} onClick={() => retag.mutate(x.key)}>
            <span className="mr-2" aria-hidden>{x.emoji}</span>
            {x.name}
            {x.key === row.category && !row.categoryGuessed ? " ✓" : ""}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The month's expenses: filtered by the tile clicked above, as a list or day by day, 20 per page. */
export function ExpenseMonthList({
  data,
  monthKey,
  cats,
  filter,
  onFilter,
  view,
  onView,
  onEdit,
  onAddDay,
}: {
  data: ExpenseMonthOverview;
  monthKey: string;
  cats: ExpenseCategoryDef[];
  /** "all" | "fixe" | "jour" | category key | "todo" (à classer) */
  filter: string;
  onFilter: (f: string) => void;
  view: "list" | "day";
  onView: (v: "list" | "day") => void;
  onEdit: (row: DailyExpense) => void;
  onAddDay: (date: string) => void;
}) {
  const qc = useQueryClient();
  const rows = useMemo(() => monthRows(data), [data]);
  const shown = rows.filter(
    (r) => filter === "all" || r.group === filter || (filter === "todo" ? !r.category : r.category === filter),
  );
  const paged = usePaged(shown, 20, `${filter}-${view}`);
  const filterLabel =
    filter === "todo" ? "❔ À classer" : filter === "fixe" ? "Charges" : filter === "jour" ? "Achats du jour" : `${categoryOf(cats, filter).emoji} ${categoryOf(cats, filter).name}`;

  const retag = useMutation({
    mutationFn: ({ id, forMonth, spreadMonths }: { id: string; forMonth: string; spreadMonths: number }) =>
      dailyExpensesApi.update(id, { forMonth, spreadMonths }),
    onSuccess: (_r, v) => {
      toast.success(v.spreadMonths > 1 ? `Réparti sur ${v.spreadMonths} mois` : `Compte maintenant pour ${monthName(v.forMonth)}`);
      invalidateMoney(qc);
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const remove = useMutation({
    mutationFn: (id: string) => dailyExpensesApi.remove(id),
    onSuccess: () => {
      toast.success("Supprimé");
      invalidateMoney(qc);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  /** « ? » = the app guessed the category */
  const row = (r: ExpenseRow) => (r.categoryGuessed ? " ?" : "");
  const line = (r: ExpenseRow) => {
    const paid = r.paidAmount ?? r.amount;
    const c = categoryOf(cats, r.category);
    return (
      <div key={`${r.id}-${r.group}`} className="flex items-center gap-3 border-b py-1.5 animate-in fade-in-0 duration-200 motion-reduce:animate-none last:border-0">
        <CategoryMenu row={r} cats={cats} />
        <div className="min-w-0 flex-1">
          <div className="text-[15px] font-medium leading-snug">{r.label}</div>
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[13px] text-muted-foreground">
            <span>
              {[view === "list" ? format(new Date(r.date ?? r.createdAt), "dd/MM") : "", `${c.name}${row(r)}`, EXPENSE_SOURCE_LABEL[r.source], r.createdBy?.fullname, r.group === "fixe" ? "charge" : ""].filter(Boolean).join(" · ")}
            </span>
            {r.afterCount ? <span className={cn(pill, "bg-orange-100 text-orange-800")}>déclarée après coup</span> : null}
            {r.otherMonth && r.months?.length ? (
              <span className={cn(pill, "bg-sky-100 text-sky-800")}>
                {r.months.length > 1 ? `${monthShort(r.months[0])} → ${monthShort(r.months[r.months.length - 1])}` : `pour ${monthName(r.months[0])}`}
              </span>
            ) : null}
          </div>
        </div>
        <span className={cn("text-right font-bold tabular-nums", r.isPersonal && "text-muted-foreground")}>
          {dt(r.amount, 2)}
          {paid > r.amount + 0.01 ? <span className="block text-xs font-normal text-muted-foreground">sur {dt(paid, 2)} payés</span> : null}
        </span>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="icon" variant="ghost" className="h-8 w-8" aria-label="Actions">
              <MoreHorizontal className="h-4 w-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={() => onEdit(r)}>
              <Pencil className="mr-2 h-4 w-4" />
              Modifier
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            {[-1, 0, 1].map((by) => {
              const k = shiftMonth(monthKey, by);
              return (
                <DropdownMenuItem key={k} onClick={() => retag.mutate({ id: r.id, forMonth: k, spreadMonths: 1 })}>
                  <CalendarRange className="mr-2 h-4 w-4" />
                  Pour {monthName(k)}
                </DropdownMenuItem>
              );
            })}
            {[6, 12].map((n) => (
              <DropdownMenuItem key={n} onClick={() => retag.mutate({ id: r.id, forMonth: r.months?.[0] ?? monthKey, spreadMonths: n })}>
                <CalendarRange className="mr-2 h-4 w-4" />
                Répartir sur {n} mois
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuItem className="text-destructive" onClick={() => remove.mutate(r.id)}>
              <Trash2 className="mr-2 h-4 w-4" />
              Supprimer
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    );
  };

  const days = [...new Set(paged.pageItems.map(dayKey))];
  const viewBtn = (v: "list" | "day", text: string) => (
    <button
      type="button"
      onClick={() => onView(v)}
      aria-pressed={view === v}
      className={cn(
        "rounded-full px-3 py-1.5 text-xs font-semibold transition-colors duration-200 motion-reduce:transition-none",
        view === v ? "bg-background text-foreground shadow-sm" : "text-muted-foreground",
      )}
    >
      {text}
    </button>
  );

  return (
    <Card className="shadow-none">
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 space-y-0 pb-3">
        <div className="flex items-center gap-2">
          <CardTitle className="text-base">
            {filter === "all" ? "Toutes les dépenses" : `${filterLabel} · ${dt(shown.reduce((a, r) => a + r.amount, 0))}`}
          </CardTitle>
          <InfoButton title="Pour quel mois une dépense compte">
            <p>Chaque dépense compte dans <b>le mois pour lequel elle est</b>, pas le jour où elle est payée.</p>
            <InfoCalc>
              Loyer d’octobre payé le 4 novembre → bénéfice d’octobre −2 000
              <br />
              Novembre ne bouge pas, même si l’argent est sorti en novembre
            </InfoCalc>
            <p>« Répartir » divise une grosse dépense (matériel, réparation) sur plusieurs mois : 600 DT sur 6 mois = 100 DT par mois.</p>
            <p>Mal classée ? « ⋯ » → changez son mois. Mauvaise catégorie ? Touchez son image.</p>
          </InfoButton>
        </div>
        <div className="inline-flex rounded-full bg-muted p-0.5">
          {viewBtn("day", "Par jour")}
          {viewBtn("list", "Liste")}
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {filter !== "all" ? (
            <button
              type="button"
              onClick={() => onFilter("all")}
              className="inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-3 py-1.5 text-xs font-semibold text-primary animate-in zoom-in-95 fade-in-0 duration-200 motion-reduce:animate-none"
            >
              {filterLabel}
              <X className="h-3.5 w-3.5" aria-label="Retirer le filtre" />
            </button>
          ) : (
            (["fixe", "jour"] as const).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => onFilter(k)}
                className="rounded-full border px-3 py-1.5 text-xs font-medium transition-colors duration-200 hover:bg-muted/60 motion-reduce:transition-none"
              >
                {k === "fixe" ? "Charges" : "Achats du jour"}
              </button>
            ))
          )}
        </div>
        {shown.length ? (
          <div className="text-sm">
            {view === "list"
              ? paged.pageItems.map(line)
              : days.map((d) => {
                  const dayRows = paged.pageItems.filter((r) => dayKey(r) === d);
                  return (
                    <div key={d}>
                      <div className="mt-2 flex items-center gap-2 rounded-lg bg-muted/60 pl-3 text-sm font-semibold">
                        <span className="flex-1 first-letter:uppercase">{format(new Date(`${d}T12:00:00`), "EEEE d MMMM", { locale: fr })}</span>
                        <span className="tabular-nums">{dt(shown.filter((r) => dayKey(r) === d).reduce((a, r) => a + r.amount, 0), 2)}</span>
                        <Button size="icon" variant="ghost" className="fin-icon h-9 w-9" aria-label="Ajouter une dépense à ce jour" title="Ajouter une dépense à ce jour" onClick={() => onAddDay(d)}>
                          <Plus className="h-4 w-4" />
                        </Button>
                      </div>
                      {dayRows.map(line)}
                    </div>
                  );
                })}
            <ListPager page={paged.page} lastPage={paged.lastPage} total={paged.total} onPage={paged.setPage} className="px-0" />
          </div>
        ) : (
          <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">Aucune dépense ici.</p>
        )}

        {data.paidForOther?.length ? (
          <div className="rounded-xl bg-sky-50 p-3 text-sm dark:bg-sky-950/30">
            <div className="mb-1 font-semibold text-sky-900 dark:text-sky-200">
              Payé ce mois pour un autre mois · {dt(data.totals.paidForOtherMonths ?? 0)}
            </div>
            <p className="mb-2 text-xs text-sky-900/80 dark:text-sky-200/80">L’argent est sorti ce mois, mais ne compte pas dans son bénéfice.</p>
            {data.paidForOther.map((p) => (
              <div key={p.id} className="flex justify-between gap-2 py-0.5 tabular-nums">
                <span className="truncate">
                  {format(new Date(`${p.date}T12:00:00`), "dd/MM")} · {p.label} ·{" "}
                  {p.months.length > 1 ? `${p.months.length} mois` : `pour ${monthName(p.months[0])}`}
                </span>
                <span className="font-medium">{dt(p.amount, 2)}</span>
              </div>
            ))}
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
