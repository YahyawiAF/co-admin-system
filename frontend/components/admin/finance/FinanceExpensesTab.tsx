"use client";

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { fr } from "date-fns/locale";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CalendarClock,
  Check,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  MoreHorizontal,
  Pencil,
  Plus,
  Trash2,
  Undo2,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import {
  dailyExpensesApi,
  expensesApi,
  type DailyExpense,
  type ExpenseCategoryDef,
  type ExpenseMonthOverview,
  type ExpenseSource,
} from "@/lib/api/resources";
import { EXPENSE_CATEGORIES_KEY, useExpenseCategories } from "@/lib/expense-categories";
import { EXPENSE_SOURCE_LABEL, dt, invalidateMoney } from "@/lib/finance-queries";
import { QuickExpenseDialog } from "./QuickExpenseDialog";
import { ExpenseMonthList, monthRows } from "./ExpenseMonthList";
import { InfoButton, InfoCalc } from "./InfoModal";

type Charge = ExpenseMonthOverview["recurring"][number];

const todayKey = () => format(new Date(), "yyyy-MM-dd");
const shiftMonth = (key: string, by: number) => format(new Date(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1 + by, 1), "yyyy-MM");
const monthName = (key: string) => format(new Date(`${key}-15T12:00:00`), "MMMM yyyy", { locale: fr });

const dayLabel = (key: string) =>
  format(new Date(`${key}T12:00:00`), "EEEE d MMM", { locale: fr });

function SourcePicker({
  value,
  onChange,
}: {
  value: ExpenseSource;
  onChange: (v: ExpenseSource) => void;
}) {
  return (
    <div className="grid grid-cols-3 gap-1.5">
      {(Object.keys(EXPENSE_SOURCE_LABEL) as ExpenseSource[]).map((s) => (
        <button
          key={s}
          type="button"
          onClick={() => onChange(s)}
          className={cn(
            "rounded-lg border px-2 py-2 text-sm font-medium transition-colors",
            value === s ? "border-primary bg-primary/5 ring-1 ring-primary" : "hover:bg-muted/60",
          )}
        >
          {EXPENSE_SOURCE_LABEL[s]}
        </button>
      ))}
    </div>
  );
}

/** Pay a recurring charge (amount editable: électricité varies) or record a one-off charge. */
export function PayChargeDialog({
  open,
  onOpenChange,
  charge,
  monthKey,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  /** null = one-off charge of the month */
  charge: Pick<Charge, "id" | "name" | "amount"> | null;
  monthKey: string;
}) {
  const queryClient = useQueryClient();
  const [amount, setAmount] = useState("");
  const [label, setLabel] = useState("");
  const [date, setDate] = useState(todayKey());
  const [source, setSource] = useState<ExpenseSource>("AUTRE");
  const [forMonth, setForMonth] = useState(monthKey);

  useEffect(() => {
    if (!open) return;
    setAmount(charge ? String(charge.amount) : "");
    setLabel(charge?.name ?? "");
    // The day the money leaves; the month it is for is chosen apart
    setDate(todayKey());
    setForMonth(monthKey);
    setSource("AUTRE");
  }, [open, charge, monthKey]);

  const value = Number(amount.replace(",", "."));
  const save = useMutation({
    mutationFn: () =>
      dailyExpensesApi.create({
        expenseId: charge?.id,
        amount: value,
        label: label.trim() || undefined,
        date,
        source,
        kind: "MENSUEL",
        forMonth,
      }),
    onSuccess: () => {
      toast.success(charge ? `${charge.name} payé` : "Charge ajoutée");
      invalidateMoney(queryClient);
      onOpenChange(false);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{charge ? `Payer · ${charge.name}` : "Charge ponctuelle du mois"}</DialogTitle>
          <DialogDescription>
            {charge
              ? "Corrigez le montant s'il change ce mois-ci (électricité, eau…)."
              : "Une grosse dépense qui ne revient pas chaque mois : réparation, matériel…"}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          {!charge ? (
            <div className="space-y-1.5">
              <Label>Description</Label>
              <Input
                autoFocus
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="Ex. réparation climatiseur"
              />
            </div>
          ) : null}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>Montant (DT)</Label>
              <Input
                inputMode="decimal"
                autoFocus={!!charge}
                value={amount}
                onChange={(e) => setAmount(e.target.value.replace(/[^\d.,]/g, ""))}
                className="text-lg font-semibold"
              />
            </div>
            <div className="space-y-1.5">
              <Label>Date</Label>
              <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label>Pour quel mois ?</Label>
            <div className="flex flex-wrap gap-1.5">
              {[shiftMonth(monthKey, -1), monthKey, shiftMonth(monthKey, 1)].map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setForMonth(k)}
                  className={cn(
                    "rounded-full border px-3 py-1.5 text-xs font-medium transition-colors duration-200",
                    forMonth === k ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted/60",
                  )}
                >
                  {monthName(k)}
                </button>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">Compte dans le bénéfice de {monthName(forMonth)}, quel que soit le jour où vous payez.</p>
          </div>
          <div className="space-y-1.5">
            <Label>Payé avec</Label>
            <SourcePicker value={source} onChange={setSource} />
          </div>
        </div>
        <DialogFooter>
          <Button
            className="w-full"
            disabled={!(value > 0) || (!charge && !label.trim()) || save.isPending}
            onClick={() => save.mutate()}
          >
            {charge ? `Marquer payé · ${dt(value || 0, 2)}` : "Ajouter"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ChargeTemplateDialog({
  open,
  onOpenChange,
  editing,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  editing: Charge | null;
}) {
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [amount, setAmount] = useState("");
  const [dueDay, setDueDay] = useState("");

  useEffect(() => {
    if (!open) return;
    setName(editing?.name ?? "");
    setAmount(editing ? String(editing.amount) : "");
    setDueDay(editing?.dueDay ? String(editing.dueDay) : "");
  }, [open, editing]);

  const save = useMutation({
    mutationFn: () => {
      const data = {
        name: name.trim(),
        amount: Number(amount.replace(",", ".")),
        type: "MENSUEL" as const,
        dueDay: dueDay ? Number(dueDay) : null,
      };
      return editing ? expensesApi.update(editing.id, data) : expensesApi.create(data);
    },
    onSuccess: () => {
      toast.success(editing ? "Charge modifiée" : "Charge ajoutée");
      invalidateMoney(queryClient);
      onOpenChange(false);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const day = Number(dueDay);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>{editing ? "Modifier la charge" : "Nouvelle charge mensuelle"}</DialogTitle>
          <DialogDescription>
            Ce qui revient chaque mois : loyer, internet, électricité, salaire… Elle apparaîtra
            chaque mois avec un bouton « Payer ».
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label>Nom</Label>
            <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex. Loyer" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>Montant habituel (DT)</Label>
              <Input
                inputMode="decimal"
                value={amount}
                onChange={(e) => setAmount(e.target.value.replace(/[^\d.,]/g, ""))}
              />
            </div>
            <div className="space-y-1.5">
              <Label>À payer le (jour)</Label>
              <Input
                type="number"
                min={1}
                max={31}
                value={dueDay}
                onChange={(e) => setDueDay(e.target.value)}
                placeholder="ex. 5"
              />
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button
            className="w-full"
            disabled={
              !name.trim() ||
              !(Number(amount.replace(",", ".")) > 0) ||
              (!!dueDay && !(day >= 1 && day <= 31)) ||
              save.isPending
            }
            onClick={() => save.mutate()}
          >
            Enregistrer
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const STATUS_UI: Record<Charge["status"], { label: (c: Charge) => string; className: string }> = {
  paid: {
    label: (c) =>
      `Payé ${c.payments[0]?.date ? `le ${format(new Date(c.payments[0].date), "d MMM", { locale: fr })}` : ""}`,
    className: "bg-emerald-100 text-emerald-700",
  },
  late: {
    label: (c) => `En retard · échéance le ${c.dueDay}`,
    className: "bg-rose-100 text-rose-700",
  },
  soon: { label: (c) => `Bientôt · le ${c.dueDay}`, className: "bg-amber-100 text-amber-700" },
  todo: {
    label: (c) => (c.dueDay ? `À payer le ${c.dueDay}` : "À payer"),
    className: "bg-muted text-muted-foreground",
  },
};

const EMOJIS = ["🏠", "💡", "☕", "👥", "🧽", "🪑", "📣", "🙋", "📦", "🚗", "🧾", "🎉", "📚", "🔧", "🛒", "💻"];

/** Rename, reorder, add, hide categories; « hors bénéfice » for perso; words used to guess the category. */
function ManageCategoriesDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const queryClient = useQueryClient();
  const { data: cats = [] } = useExpenseCategories();
  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: EXPENSE_CATEGORIES_KEY });
    invalidateMoney(queryClient);
  };
  const update = useMutation({
    mutationFn: ({ id, ...data }: Partial<ExpenseCategoryDef> & { id: string }) => dailyExpensesApi.updateCategory(id, data),
    onSuccess: refresh,
    onError: (e: Error) => toast.error(e.message),
  });
  const create = useMutation({
    mutationFn: () => dailyExpensesApi.createCategory({ name: "Nouvelle", emoji: "🧾", color: "#22c55e" }),
    onSuccess: refresh,
    onError: (e: Error) => toast.error(e.message),
  });
  const swap = (i: number, j: number) => {
    const a = cats[i];
    const b = cats[j];
    if (!a || !b) return;
    update.mutate({ id: a.id, sortOrder: b.sortOrder });
    update.mutate({ id: b.id, sortOrder: a.sortOrder });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Catégories</DialogTitle>
          <DialogDescription>Touchez l&apos;icône pour la changer. Les mots servent à deviner la catégorie.</DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          {cats.map((c, i) => (
            <div
              key={c.id}
              style={{ ["--c" as string]: c.color }}
              className={cn("rounded-2xl bg-muted/50 p-2 transition-opacity duration-200 motion-reduce:transition-none", c.archived && "opacity-50")}
            >
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  aria-label="Changer l'icône"
                  onClick={() => update.mutate({ id: c.id, emoji: EMOJIS[(EMOJIS.indexOf(c.emoji) + 1) % EMOJIS.length] })}
                  className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[color-mix(in_srgb,var(--c)_18%,transparent)] text-lg transition-transform duration-150 active:scale-90 motion-reduce:transition-none"
                >
                  {c.emoji}
                </button>
                <Input
                  aria-label="Nom"
                  defaultValue={c.name}
                  className="h-9 min-w-0 flex-1 border-0 bg-transparent font-semibold shadow-none"
                  onBlur={(e) => e.target.value.trim() && e.target.value !== c.name && update.mutate({ id: c.id, name: e.target.value })}
                />
                <button
                  type="button"
                  aria-pressed={c.excludeFromProfit}
                  onClick={() => update.mutate({ id: c.id, excludeFromProfit: !c.excludeFromProfit })}
                  className={cn(
                    "whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-bold transition-colors duration-200 motion-reduce:transition-none",
                    c.excludeFromProfit ? "bg-amber-100 text-amber-800" : "bg-background text-muted-foreground",
                  )}
                >
                  {c.excludeFromProfit ? "hors bénéfice" : "bénéfice"}
                </button>
                <div className="flex">
                  <Button size="icon" variant="ghost" className="h-8 w-8" aria-label="Monter" disabled={!i} onClick={() => swap(i, i - 1)}>
                    <ArrowUp className="h-4 w-4" />
                  </Button>
                  <Button size="icon" variant="ghost" className="h-8 w-8" aria-label="Descendre" disabled={i === cats.length - 1} onClick={() => swap(i, i + 1)}>
                    <ArrowDown className="h-4 w-4" />
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="h-8 w-8"
                    aria-label={c.archived ? "Remettre" : "Cacher"}
                    title={c.archived ? "Remettre" : "Cacher (les anciennes dépenses gardent leur catégorie)"}
                    onClick={() => update.mutate({ id: c.id, archived: !c.archived })}
                  >
                    {c.archived ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
                  </Button>
                </div>
              </div>
              <Input
                aria-label="Mots pour deviner"
                defaultValue={c.keywords}
                placeholder="Mots pour deviner (ex. lait, sucre)"
                className="mt-1 h-8 border-0 bg-transparent text-xs text-muted-foreground shadow-none"
                onBlur={(e) => e.target.value !== c.keywords && update.mutate({ id: c.id, keywords: e.target.value })}
              />
            </div>
          ))}
        </div>
        <DialogFooter className="gap-2 sm:gap-2">
          <Button variant="outline" onClick={() => create.mutate()} disabled={create.isPending}>
            <Plus className="mr-1 h-4 w-4" />
            Catégorie
          </Button>
          <Button onClick={() => onOpenChange(false)}>Terminé</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function FinanceExpensesTab({
  monthKey,
  onMonthChange,
}: {
  monthKey: string;
  onMonthChange: (key: string) => void;
}) {
  const queryClient = useQueryClient();
  const year = Number(monthKey.slice(0, 4));
  const month = Number(monthKey.slice(5, 7));
  const [quickDate, setQuickDate] = useState<string | null>(null);
  const [editingRow, setEditingRow] = useState<DailyExpense | null>(null);
  const [paying, setPaying] = useState<{ charge: Charge | null } | null>(null);
  const [templateOpen, setTemplateOpen] = useState(false);
  const [editing, setEditing] = useState<Charge | null>(null);
  const [manageOpen, setManageOpen] = useState(false);
  const [filter, setFilter] = useState("all");
  const [view, setView] = useState<"list" | "day">("list");

  const { data, isLoading } = useQuery({
    queryKey: ["expenses-month", year, month],
    queryFn: () => dailyExpensesApi.month(year, month),
  });
  const { data: allCats = [] } = useExpenseCategories();

  const removeRow = useMutation({
    mutationFn: (id: string) => dailyExpensesApi.remove(id),
    onSuccess: () => {
      toast.success("Supprimé");
      invalidateMoney(queryClient);
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const removeTemplate = useMutation({
    mutationFn: (id: string) => expensesApi.remove(id),
    onSuccess: () => {
      toast.success("Charge retirée (les paiements passés restent)");
      invalidateMoney(queryClient);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const rows = useMemo(() => (data ? monthRows(data) : []), [data]);
  const isCurrentMonth = todayKey().startsWith(monthKey);
  const late = data?.recurring.filter((c) => c.status === "late") ?? [];
  const toPay = data?.recurring.filter((c) => c.status !== "paid") ?? [];
  const todo = rows.filter((r) => !r.category);
  // Archived categories still show while they hold expenses this month
  const tiles = allCats
    .map((c) => {
      const mine = rows.filter((r) => r.category === c.key);
      return { c, total: mine.reduce((a, r) => a + r.amount, 0), count: mine.length };
    })
    .filter((t) => !t.c.archived || t.count);
  const maxTile = Math.max(1, ...tiles.filter((t) => !t.c.excludeFromProfit).map((t) => t.total));
  const pickFilter = (f: string) => setFilter((cur) => (cur === f ? "all" : f));

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center rounded-full border bg-card p-1">
          <Button size="icon" variant="ghost" className="h-9 w-9 rounded-full" aria-label="Mois précédent" onClick={() => onMonthChange(shiftMonth(monthKey, -1))}>
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <span className="min-w-32 text-center font-bold capitalize">{monthName(monthKey)}</span>
          <Button size="icon" variant="ghost" className="h-9 w-9 rounded-full" aria-label="Mois suivant" onClick={() => onMonthChange(shiftMonth(monthKey, 1))}>
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
        <div className="flex-1" />
        <Button
          size="lg"
          className="h-12 w-full gap-2 rounded-full bg-gradient-to-br from-indigo-600 to-violet-600 px-7 text-base font-extrabold text-white shadow-lg shadow-indigo-500/30 transition-transform duration-150 hover:from-indigo-600 hover:to-violet-700 active:scale-[0.97] motion-reduce:transition-none sm:w-auto"
          onClick={() => setQuickDate(isCurrentMonth ? todayKey() : `${monthKey}-01`)}
        >
          <Plus className="h-5 w-5" />
          Dépense
        </Button>
      </div>

      {isLoading || !data ? (
        <Skeleton className="h-64" />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-[1.3fr_1fr_1fr]">
            <Card className="col-span-2 shadow-none lg:col-span-1">
              <CardContent className="space-y-1 p-4">
                <div className="flex items-center gap-2 text-xs font-semibold text-muted-foreground">
                  Dépensé ce mois
                  <InfoButton title="Dépensé ce mois">
                    <p>Ce qui compte dans le bénéfice du mois : les dépenses <b>pour</b> ce mois, même payées avant ou après. Perso n&apos;est pas compté.</p>
                    <InfoCalc>
                      Achats du jour {dt(data.totals.daily)} + Charges {dt(data.totals.chargesPaid)} = {dt(data.totals.spent)}
                    </InfoCalc>
                    <p>Payé ce mois pour un autre mois : {dt(data.totals.paidForOtherMonths ?? 0)} (pas compté ici).</p>
                  </InfoButton>
                </div>
                <div className="text-3xl font-extrabold tabular-nums">{dt(data.totals.spent)}</div>
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {(Object.keys(EXPENSE_SOURCE_LABEL) as ExpenseSource[]).map((s) => (
                    <span key={s} className="rounded-full bg-muted px-2.5 py-1 text-xs tabular-nums text-muted-foreground">
                      {EXPENSE_SOURCE_LABEL[s]} {dt(data.totals.bySource[s] ?? 0)}
                    </span>
                  ))}
                </div>
              </CardContent>
            </Card>
            <Card className={cn("shadow-none transition-colors duration-300", late.length && "border-rose-200 bg-rose-50/60 dark:bg-rose-950/20")}>
              <CardContent className="space-y-1 p-4">
                <div className="text-xs font-semibold text-muted-foreground">À payer</div>
                <div className={cn("text-3xl font-extrabold tabular-nums", late.length && "text-rose-600")}>{dt(data.totals.chargesRemaining)}</div>
                <div className={cn("text-xs", late.length ? "font-semibold text-rose-700" : "text-muted-foreground")}>
                  {toPay.length
                    ? late.length
                      ? `${late.map((c) => c.name).join(", ")} · en retard`
                      : `${toPay.length} charge${toPay.length > 1 ? "s" : ""}`
                    : data.recurring.length
                      ? "Tout est payé"
                      : "Aucune charge mensuelle"}
                </div>
              </CardContent>
            </Card>
            <Card className="shadow-none">
              <CardContent className="space-y-1 p-4">
                <div className="flex items-center gap-2 text-xs font-semibold text-muted-foreground">
                  Perso
                  <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-800">hors bénéfice</span>
                </div>
                <div className="text-3xl font-extrabold tabular-nums text-muted-foreground">{dt(data.totals.personal ?? 0)}</div>
              </CardContent>
            </Card>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">Par catégorie</h3>
              <Button size="sm" variant="ghost" className="gap-1 text-primary" onClick={() => setManageOpen(true)}>
                <Pencil className="h-3.5 w-3.5" />
                Gérer
              </Button>
            </div>
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
              {tiles.map(({ c, total, count }) => (
                <button
                  key={c.key}
                  type="button"
                  onClick={() => pickFilter(c.key)}
                  aria-pressed={filter === c.key}
                  style={{ ["--c" as string]: c.color }}
                  className={cn(
                    "grid gap-1.5 rounded-2xl border-2 bg-card p-3 text-left shadow-sm transition-[border-color,opacity,transform,box-shadow] duration-200 hover:-translate-y-0.5 hover:shadow-md motion-reduce:transition-none",
                    filter === c.key ? "border-[var(--c)]" : "border-transparent",
                    filter !== "all" && filter !== c.key && "opacity-60",
                  )}
                >
                  <span className="flex items-center gap-2">
                    <span aria-hidden className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-[color-mix(in_srgb,var(--c)_14%,transparent)]">
                      {c.emoji}
                    </span>
                    <span className="text-sm font-semibold leading-tight">{c.name}</span>
                  </span>
                  <span className={cn("text-lg font-extrabold tabular-nums", c.excludeFromProfit && "text-muted-foreground")}>{dt(total)}</span>
                  <span className="h-1.5 overflow-hidden rounded-full bg-muted">
                    <span
                      className="block h-full rounded-full bg-[var(--c)] transition-[width] duration-500 motion-reduce:transition-none"
                      style={{ width: `${c.excludeFromProfit ? 0 : (total / maxTile) * 100}%` }}
                    />
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {count}×{c.excludeFromProfit ? " · hors bénéfice" : ""}
                  </span>
                </button>
              ))}
              {todo.length ? (
                <button
                  type="button"
                  onClick={() => pickFilter("todo")}
                  aria-pressed={filter === "todo"}
                  className={cn(
                    "grid gap-1.5 rounded-2xl border-2 bg-amber-50 p-3 text-left shadow-sm transition-[border-color,opacity] duration-200 dark:bg-amber-950/30 motion-reduce:transition-none",
                    filter === "todo" ? "border-amber-500" : "border-transparent",
                    filter !== "all" && filter !== "todo" && "opacity-60",
                  )}
                >
                  <span className="flex items-center gap-2 text-sm font-semibold">
                    <span aria-hidden className="grid h-8 w-8 place-items-center rounded-lg bg-amber-100 dark:bg-amber-900/40">❔</span>
                    À classer
                  </span>
                  <span className="text-lg font-extrabold tabular-nums text-amber-700 dark:text-amber-400">{todo.length}</span>
                  <span className="text-xs text-muted-foreground">{dt(todo.reduce((a, r) => a + r.amount, 0))} · 1 tap chacune</span>
                </button>
              ) : null}
            </div>
          </div>

          <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)]">
            <div className="space-y-4">
              <Card className="shadow-none">
                <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0 pb-3">
                  <CardTitle className="text-base">Charges du mois</CardTitle>
                  <div className="flex gap-1">
                    <Button size="sm" variant="ghost" onClick={() => setPaying({ charge: null })}>
                      <Plus className="mr-1 h-4 w-4" />
                      Ponctuelle
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setEditing(null);
                        setTemplateOpen(true);
                      }}
                    >
                      <Plus className="mr-1 h-4 w-4" />
                      Charge
                    </Button>
                  </div>
                </CardHeader>
                <CardContent className="space-y-2">
                  {!data.recurring.length && !data.oneOff.length ? (
                    <div className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
                      Ex. Loyer 2 000 DT le 5 : vous verrez chaque mois ce qui est payé.
                    </div>
                  ) : null}
                  {data.recurring.map((c) => {
                    const ui = STATUS_UI[c.status];
                    return (
                      <div
                        key={c.id}
                        className={cn(
                          "flex flex-wrap items-center gap-3 rounded-xl border px-3 py-2.5 transition-colors duration-300",
                          c.status === "paid" && "bg-emerald-50/40 dark:bg-emerald-950/10",
                          c.status === "late" && "border-rose-200 bg-rose-50/40 dark:bg-rose-950/20",
                        )}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold">{c.name}</span>
                            <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-semibold", ui.className)}>
                              {c.status === "late" ? <AlertTriangle className="mr-1 inline h-3 w-3" /> : null}
                              {ui.label(c)}
                            </span>
                          </div>
                          <div className="text-xs text-muted-foreground">
                            {c.status === "paid"
                              ? `${dt(c.paid, 2)} · ${c.payments.map((p) => EXPENSE_SOURCE_LABEL[p.source]).join(", ")}`
                              : `Habituellement ${dt(c.amount, 2)}`}
                          </div>
                        </div>
                        {c.status === "paid" ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="gap-1 text-muted-foreground"
                            disabled={removeRow.isPending}
                            onClick={() => c.payments.forEach((p) => removeRow.mutate(p.id))}
                          >
                            <Undo2 className="h-3.5 w-3.5" />
                            Annuler
                          </Button>
                        ) : (
                          <Button size="sm" className={cn(c.status === "late" && "bg-rose-600 hover:bg-rose-700")} onClick={() => setPaying({ charge: c })}>
                            <Check className="mr-1 h-4 w-4" />
                            Payer
                          </Button>
                        )}
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button size="icon" variant="ghost" className="h-8 w-8" aria-label="Plus">
                              <MoreHorizontal className="h-4 w-4" />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem
                              onClick={() => {
                                setEditing(c);
                                setTemplateOpen(true);
                              }}
                            >
                              <Pencil className="mr-2 h-4 w-4" />
                              Modifier
                            </DropdownMenuItem>
                            <DropdownMenuItem className="text-destructive" onClick={() => removeTemplate.mutate(c.id)}>
                              <Trash2 className="mr-2 h-4 w-4" />
                              Ne plus suivre
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                    );
                  })}
                  {data.oneOff.length ? (
                    <div className="pt-2">
                      <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Ponctuelles ce mois</div>
                      {data.oneOff.map((r) => (
                        <div key={r.id} className="flex items-center gap-3 border-b px-1 py-2 text-sm last:border-0">
                          <CalendarClock className="h-4 w-4 text-muted-foreground" />
                          <div className="min-w-0 flex-1">
                            <div className="truncate font-medium">{r.label}</div>
                            <div className="text-xs text-muted-foreground">
                              {r.date ? dayLabel(format(new Date(r.date), "yyyy-MM-dd")) : ""} · {EXPENSE_SOURCE_LABEL[r.source]}
                            </div>
                          </div>
                          <span className="font-medium tabular-nums text-rose-600">−{dt(r.amount, 2)}</span>
                          <Button
                            size="icon"
                            variant="ghost"
                            className="h-8 w-8 text-muted-foreground hover:text-destructive"
                            aria-label="Supprimer"
                            onClick={() => removeRow.mutate(r.id)}
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                      ))}
                    </div>
                  ) : null}
                  <p className="pt-1 text-xs text-muted-foreground">🔔 Les rappels arrivent dans le Journal.</p>
                </CardContent>
              </Card>

              {todo.length ? (
                <Card className="border-amber-200 bg-amber-50/60 shadow-none dark:border-amber-900 dark:bg-amber-950/20">
                  <CardHeader className="pb-2">
                    <CardTitle className="text-base">❔ À classer · {todo.length}</CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    {todo.slice(0, 4).map((r) => (
                      <div key={r.id} className="space-y-1.5 animate-in fade-in-0 slide-in-from-left-1 duration-200 motion-reduce:animate-none">
                        <div className="text-sm font-semibold">
                          {r.label} · <span className="tabular-nums">{dt(r.amount, 2)}</span>
                          <span className="ml-1 text-xs font-normal text-muted-foreground">{format(new Date(r.date ?? r.createdAt), "dd/MM")}</span>
                        </div>
                        <TodoChips row={r} cats={allCats} />
                      </div>
                    ))}
                    {todo.length > 4 ? (
                      <Button size="sm" variant="ghost" className="px-1 text-amber-800 dark:text-amber-300" onClick={() => setFilter("todo")}>
                        Voir les {todo.length}
                      </Button>
                    ) : null}
                  </CardContent>
                </Card>
              ) : null}
            </div>

            <ExpenseMonthList
              data={data}
              monthKey={monthKey}
              cats={allCats}
              filter={filter}
              onFilter={setFilter}
              view={view}
              onView={setView}
              onEdit={setEditingRow}
              onAddDay={setQuickDate}
            />
          </div>
        </>
      )}

      <QuickExpenseDialog
        open={!!quickDate || !!editingRow}
        onOpenChange={(o) => {
          if (o) return;
          setQuickDate(null);
          setEditingRow(null);
        }}
        date={editingRow ? format(new Date(editingRow.date ?? editingRow.createdAt), "yyyy-MM-dd") : quickDate ?? todayKey()}
        editing={editingRow}
      />
      <PayChargeDialog
        open={!!paying}
        onOpenChange={(o) => !o && setPaying(null)}
        charge={paying?.charge ?? null}
        monthKey={monthKey}
      />
      <ChargeTemplateDialog open={templateOpen} onOpenChange={setTemplateOpen} editing={editing} />
      <ManageCategoriesDialog open={manageOpen} onOpenChange={setManageOpen} />
    </div>
  );
}

/** One-tap category for an expense the app could not guess. */
function TodoChips({ row, cats }: { row: DailyExpense; cats: ExpenseCategoryDef[] }) {
  const queryClient = useQueryClient();
  const set = useMutation({
    mutationFn: (key: string) => dailyExpensesApi.update(row.id, { category: key }),
    onSuccess: (r) => {
      toast.success(`${r.label} → ${r.categoryLabel}`);
      invalidateMoney(queryClient);
    },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <div className="flex flex-wrap gap-1.5">
      {cats.filter((c) => !c.archived).map((c) => (
        <button
          key={c.key}
          type="button"
          disabled={set.isPending}
          onClick={() => set.mutate(c.key)}
          style={{ ["--c" as string]: c.color }}
          className="rounded-full border bg-card px-2.5 py-1 text-xs font-semibold transition-[border-color,transform] duration-150 hover:border-[var(--c)] active:scale-95 disabled:opacity-50 motion-reduce:transition-none"
        >
          <span aria-hidden>{c.emoji}</span> {c.name}
        </button>
      ))}
    </div>
  );
}
