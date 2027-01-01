"use client";

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { fr } from "date-fns/locale";
import {
  ChevronRight,
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  Hand,
  Lock,
  Receipt,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Card, CardContent } from "@/components/ui/card";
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
import { cn } from "@/lib/utils";
import { caisseApi } from "@/lib/api/resources";
import type { CoffreEntry } from "@/lib/types";
import { dt, invalidateMoney } from "@/lib/finance-queries";

const REASONS: Record<"IN" | "OUT", string[]> = {
  IN: ["Apport", "Remboursement", "Paiement reçu hors caisse"],
  OUT: ["Dépôt à la banque", "Retrait gérant", "Salaire", "Achat"],
};

const KIND_UI: Record<CoffreEntry["kind"], { icon: typeof Lock; label: string }> = {
  CLOTURE: { icon: Lock, label: "Clôture de caisse" },
  DEPENSE: { icon: Receipt, label: "Dépense payée du coffre" },
  CAISSE: { icon: ArrowLeftRight, label: "Avec la caisse" },
  MANUEL: { icon: Hand, label: "Manuel" },
};

function CoffreDialog({
  type,
  onClose,
  balance,
}: {
  type: "IN" | "OUT" | null;
  onClose: () => void;
  balance: number;
}) {
  const queryClient = useQueryClient();
  const [amount, setAmount] = useState("");
  const [label, setLabel] = useState("");
  const [date, setDate] = useState(format(new Date(), "yyyy-MM-dd"));
  useEffect(() => {
    setAmount("");
    setLabel("");
    setDate(format(new Date(), "yyyy-MM-dd"));
  }, [type]);
  const value = Number(amount.replace(",", "."));
  const save = useMutation({
    mutationFn: () =>
      caisseApi.addCoffre({ type: type!, amount: value, label: label.trim() || undefined, date }),
    onSuccess: () => {
      toast.success(type === "IN" ? "Dépôt enregistré" : "Retrait enregistré");
      invalidateMoney(queryClient);
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <Dialog open={!!type} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>{type === "IN" ? "Déposer dans le coffre" : "Retirer du coffre"}</DialogTitle>
          <DialogDescription>
            {type === "OUT"
              ? `Solde actuel ${dt(balance, 2)}. Pour une dépense, utilisez plutôt « Dépense » avec « Coffre ».`
              : "Argent ajouté au coffre en dehors des clôtures de caisse."}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label>Montant (DT)</Label>
            <Input
              autoFocus
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value.replace(/[^\d.,]/g, ""))}
              className="h-12 text-2xl font-semibold"
            />
            <div className="flex flex-wrap gap-1.5">
              {[10, 50, 100, 500].map((s) => (
                <Button
                  key={s}
                  size="sm"
                  variant="outline"
                  className="rounded-full"
                  onClick={() => setAmount(String((Number.isFinite(value) ? value : 0) + s))}
                >
                  +{s}
                </Button>
              ))}
            </div>
          </div>
          <div className="space-y-1.5">
            <Label>Motif</Label>
            <Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Ex. dépôt banque" />
            {type ? (
              <div className="flex flex-wrap gap-1.5">
                {REASONS[type].map((r) => (
                  <button
                    key={r}
                    type="button"
                    className="rounded-full bg-muted px-2.5 py-1 text-xs hover:bg-muted/70"
                    onClick={() => setLabel(r)}
                  >
                    {r}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
          <div className="space-y-1.5">
            <Label>Date</Label>
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
          {type === "OUT" && value > balance ? (
            <p className="text-sm text-amber-700">Attention : c&apos;est plus que le solde du coffre.</p>
          ) : null}
        </div>
        <DialogFooter>
          <Button className="w-full" disabled={!(value > 0) || save.isPending} onClick={() => save.mutate()}>
            {type === "IN" ? "Déposer" : "Retirer"} {value > 0 ? dt(value, 2) : ""}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type CoffreMonth = { key: string; in: number; out: number; entries: CoffreEntry[] };
const day = (key: string, f: string) => format(new Date(`${key}T12:00:00`), f, { locale: fr });

function Amount({ value, className }: { value: number; className?: string }) {
  return (
    <span className={cn("shrink-0 font-semibold tabular-nums", value >= 0 ? "text-emerald-700 dark:text-emerald-400" : "text-rose-700 dark:text-rose-400", className)}>
      {value >= 0 ? "+" : "−"}
      {dt(Math.abs(value), 2)}
    </span>
  );
}

/** One month: what was taken out or put in by hand, one by one; the daily closings in one line. */
function Month({ m, defaultOpen, onRemove }: { m: CoffreMonth; defaultOpen: boolean; onRemove: (e: CoffreEntry) => void }) {
  const [open, setOpen] = useState(defaultOpen);
  const [all, setAll] = useState(false);
  const closings = m.entries.filter((e) => e.kind === "CLOTURE");
  const others = m.entries.filter((e) => e.kind !== "CLOTURE");
  const names = [...new Set(others.map((e) => e.label || KIND_UI[e.kind].label))];
  const row = (e: CoffreEntry) => {
    const ui = KIND_UI[e.kind];
    const Icon = ui.icon;
    return (
      <li key={e.id} className="flex min-h-11 items-center gap-3 py-1.5 text-sm">
        <Icon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
        <div className="min-w-0 flex-1">
          <div className="font-medium">{e.label || ui.label}</div>
          <div className="text-[13px] text-muted-foreground">
            {day(e.dateKey, "EEEE d")}
            {e.label && !ui.label.toLowerCase().startsWith(e.label.toLowerCase()) ? ` · ${ui.label.toLowerCase()}` : ""}
          </div>
        </div>
        <Amount value={e.type === "IN" ? e.amount : -e.amount} />
        {e.kind === "MANUEL" ? (
          <Button size="icon" variant="ghost" aria-label={`Supprimer ${e.label || "ce mouvement"}`} className="fin-icon h-9 w-9 text-muted-foreground hover:text-destructive" onClick={() => onRemove(e)}>
            <Trash2 className="h-4 w-4" />
          </Button>
        ) : (
          <span className="w-9 shrink-0 max-md:w-11" aria-hidden />
        )}
      </li>
    );
  };
  return (
    <div className="py-1">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex min-h-[52px] w-full items-center gap-2 text-left transition-colors duration-200 hover:bg-muted/50">
        <ChevronRight className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-200", open && "rotate-90")} aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-semibold first-letter:uppercase">{day(`${m.key}-01`, "MMMM yyyy")}</span>
          {!open && names.length ? <span className="block text-[13px] text-muted-foreground">{names.slice(0, 3).join(", ")}{names.length > 3 ? "…" : ""}</span> : null}
        </span>
        <span className="shrink-0 text-right text-[13px] tabular-nums text-muted-foreground">
          <span className="block">{dt(m.in)} entrés</span>
          <span className="block">{dt(m.out)} sortis</span>
        </span>
      </button>
      {open ? (
        <ul className="pb-2 pl-6 duration-300 animate-in fade-in-0">
          {others.map(row)}
          {closings.length ? (
            <li>
              <button type="button" aria-expanded={all} onClick={() => setAll(!all)} className="flex min-h-11 w-full items-center gap-3 py-1.5 text-left text-sm transition-colors duration-200 hover:bg-muted/50">
                <Lock className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{closings.length > 1 ? `${closings.length} clôtures de caisse` : "1 clôture de caisse"}</span>
                  <span className="block text-[13px] text-primary">{all ? "Cacher les jours" : "Voir chaque jour"}</span>
                </span>
                <Amount value={closings.reduce((a, e) => a + (e.type === "IN" ? e.amount : -e.amount), 0)} />
                <span className="grid w-9 shrink-0 place-items-center max-md:w-11">
                  <ChevronRight className={cn("h-4 w-4 text-muted-foreground transition-transform duration-200", all && "rotate-90")} aria-hidden />
                </span>
              </button>
              {all ? (
                <ul className="grid gap-x-8 rounded-lg bg-muted/50 px-3 py-1.5 text-sm duration-300 animate-in fade-in-0 sm:grid-cols-2">
                  {closings.map((e) => (
                    <li key={e.id} className="flex justify-between gap-3 py-1">
                      <span className="text-muted-foreground first-letter:uppercase">{day(e.dateKey, "EEEE d")}</span>
                      <Amount value={e.type === "IN" ? e.amount : -e.amount} className="font-medium" />
                    </li>
                  ))}
                </ul>
              ) : null}
            </li>
          ) : null}
        </ul>
      ) : null}
    </div>
  );
}

export function FinanceCoffreTab() {
  const queryClient = useQueryClient();
  const [removing, setRemoving] = useState<CoffreEntry | null>(null);
  const [dialog, setDialog] = useState<"IN" | "OUT" | null>(null);
  const { data, isLoading } = useQuery({
    queryKey: ["coffre"],
    queryFn: () => caisseApi.coffre(),
  });

  const remove = useMutation({
    mutationFn: (id: string) => caisseApi.removeCoffre(id),
    onSuccess: () => {
      toast.success("Supprimé");
      invalidateMoney(queryClient);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const months = useMemo(() => {
    const groups = new Map<string, CoffreMonth>();
    for (const e of data?.entries ?? []) {
      const key = e.dateKey.slice(0, 7);
      const g = groups.get(key) ?? { key, in: 0, out: 0, entries: [] };
      if (e.type === "IN") g.in += e.amount;
      else g.out += e.amount;
      g.entries.push(e);
      groups.set(key, g);
    }
    return [...groups.values()];
  }, [data]);

  const thisMonth = months.find((m) => m.key === format(new Date(), "yyyy-MM"));
  const lastClosing = data?.entries.find((e) => e.kind === "CLOTURE");
  const kept = thisMonth ? thisMonth.in - thisMonth.out : 0;

  if (isLoading || !data) return <Skeleton className="h-64" />;

  return (
    <div className="space-y-4">
      <Card className="border-indigo-200 bg-indigo-50/60 shadow-none dark:border-indigo-900 dark:bg-indigo-950/30">
        <CardContent className="flex flex-wrap items-center justify-between gap-4 p-5">
          <div className="min-w-0 flex-[1_1_280px]">
            <div className="text-sm font-medium text-muted-foreground">Il y a dans le coffre</div>
            <div className="text-4xl font-bold tabular-nums tracking-tight">{dt(data.balance, 2)}</div>
            <p className="mt-1.5 text-[15px] leading-snug">
              {thisMonth ? (
                <>
                  Ce mois : <b className="tabular-nums">{dt(thisMonth.in, 2)}</b> entrés, <b className="tabular-nums">{dt(thisMonth.out, 2)}</b> sortis.{" "}
                  {kept >= 0 ? <>Le coffre a gagné {dt(kept, 2)}.</> : <>Le coffre a baissé de {dt(-kept, 2)}.</>}
                </>
              ) : (
                "Rien n’est entré ni sorti ce mois."
              )}
            </p>
            <p className="mt-0.5 text-sm text-muted-foreground">
              {lastClosing
                ? `Dernière clôture : ${day(lastClosing.dateKey, "EEEE d MMMM")}, ${dt(lastClosing.amount, 2)}.`
                : "Chaque clôture de caisse arrive ici toute seule."}
            </p>
          </div>
          <div className="flex gap-2 max-sm:w-full max-sm:[&>*]:flex-1">
            <Button size="lg" variant="outline" onClick={() => setDialog("OUT")}>
              <ArrowUpRight className="mr-2 h-4 w-4" />
              Retirer
            </Button>
            <Button size="lg" onClick={() => setDialog("IN")}>
              <ArrowDownLeft className="mr-2 h-4 w-4" />
              Déposer
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card className="shadow-none">
        <CardContent className="p-4 sm:p-5">
          <h2 className="text-base font-semibold">Ce qui a bougé</h2>
          {!months.length ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              Rien pour l’instant. Clôturez une journée de caisse ou faites un dépôt.
            </p>
          ) : null}
          <div className="divide-y">
            {months.map((m, i) => (
              <Month key={m.key} m={m} defaultOpen={i === 0} onRemove={setRemoving} />
            ))}
          </div>
        </CardContent>
      </Card>

      <AlertDialog open={!!removing} onOpenChange={(o) => !o && setRemoving(null)}>
        <AlertDialogContent className="fin">
          <AlertDialogHeader>
            <AlertDialogTitle>Supprimer ce mouvement ?</AlertDialogTitle>
            <AlertDialogDescription>
              {removing
                ? `${removing.label || "Mouvement"}, ${day(removing.dateKey, "d MMMM")}, ${dt(removing.amount, 2)}. Le coffre passera à ${dt(data.balance + (removing.type === "IN" ? -removing.amount : removing.amount), 2)}.`
                : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Garder</AlertDialogCancel>
            <AlertDialogAction className="bg-rose-600 text-white hover:bg-rose-700" onClick={() => removing && remove.mutate(removing.id)}>
              Supprimer
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <CoffreDialog type={dialog} onClose={() => setDialog(null)} balance={data.balance} />
    </div>
  );
}
