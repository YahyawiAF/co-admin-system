"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { fr } from "date-fns/locale";
import { Banknote, History, Lock, Moon, Trash2, Users } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { JournalTile } from "@/components/admin/JournalTile";
import { cn } from "@/lib/utils";
import { caisseApi } from "@/lib/api/resources";
import { dt, invalidateMoney } from "@/lib/finance-queries";
import { useStaffAccess } from "@/lib/staff-access";
import { CloseDialog, MovementDialog, NotNetNote, type MoveKind } from "@/components/admin/finance/FinanceCaisseTab";

const dayName = (key: string) => format(new Date(`${key}T12:00:00`), "EEEE d MMM", { locale: fr });

const ACTIONS: Array<{ id: MoveKind | "expense"; icon: string; label: string }> = [
  { id: "expense", icon: "🧾", label: "Dépense" },
  { id: "to-coffre", icon: "🏦", label: "Verser au coffre" },
  { id: "from-coffre", icon: "🪙", label: "Monnaie du coffre" },
  { id: "out", icon: "↗️", label: "Sortie" },
  { id: "in", icon: "↙️", label: "Entrée" },
];

/**
 * Journal « Caisse »: state of the drawer, side panel with the day's cash actions, and
 * « Fermer la journée » (check-out of who is still here → blind count → coffre).
 */
export function JournalCaisseCard({
  date,
  present,
  onCheckoutAll,
  onExpense,
  closeRequest,
}: {
  /** yyyy-MM-dd */
  date: string;
  /** People still checked in */
  present: number;
  onCheckoutAll: () => Promise<unknown>;
  onExpense: () => void;
  /** Bumped by the Journal « Plus › Fin de journée » menu to start the flow */
  closeRequest: number;
}) {
  const queryClient = useQueryClient();
  const { canOpen } = useStaffAccess();
  // shortcut: hidden in the UI only (the API still sends expectedClose), move to the server if staff ever reads it there
  const seesExpected = canOpen("/finance");
  const [panelOpen, setPanelOpen] = useState(false);
  const [move, setMove] = useState<MoveKind | null>(null);
  /** Day being closed: today, or an earlier day left open */
  const [closeDay, setCloseDay] = useState(date);
  const [counting, setCounting] = useState(false);
  const [askPresent, setAskPresent] = useState(false);

  const { data: s } = useQuery({
    queryKey: ["caisse-summary", date],
    queryFn: () => caisseApi.summary(date),
    refetchInterval: 60_000,
  });
  const { data: closeSummary } = useQuery({
    queryKey: ["caisse-summary", closeDay],
    queryFn: () => caisseApi.summary(closeDay),
    enabled: counting,
  });

  const session = s?.session ?? null;
  const isClosed = !!session?.closedAt;
  const lateDay = s?.unclosedDays?.find((d) => d < date) ?? null;

  const openCaisse = useMutation({
    mutationFn: () => caisseApi.open(date, s?.suggestedFloat ?? 0),
    onSuccess: () => {
      toast.success(`Caisse ouverte · fond ${dt(s?.suggestedFloat ?? 0)}`);
      invalidateMoney(queryClient);
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const checkout = useMutation({
    mutationFn: onCheckoutAll,
    onSuccess: () => {
      setAskPresent(false);
      setCounting(true);
    },
  });
  const removeMovement = useMutation({
    mutationFn: (id: string) => caisseApi.removeMovement(id),
    onSuccess: () => invalidateMoney(queryClient),
    onError: (e: Error) => toast.error(e.message),
  });

  const startClose = (day: string) => {
    setCloseDay(day);
    setPanelOpen(false);
    // Earlier day or nobody here: go straight to the count
    if (day !== date || !present) setCounting(true);
    else setAskPresent(true);
  };
  const lastRequest = useRef(closeRequest);
  useEffect(() => {
    if (closeRequest === lastRequest.current) return;
    lastRequest.current = closeRequest;
    startClose(date);
    // Only a new request starts the flow
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [closeRequest]);

  const timeline = useMemo(() => {
    if (!s) return [];
    const rows = [
      ...(s.dailyExpenses ?? [])
        .filter((e) => e.source === "CAISSE")
        .map((e) => ({ id: `e-${e.id}`, at: e.createdAt, label: e.label, amount: -e.amount, movementId: null as string | null })),
      ...(session?.movements ?? []).map((m) => ({
        id: `m-${m.id}`,
        at: m.createdAt ?? "",
        label: m.label || (m.type === "IN" ? "Entrée" : "Sortie"),
        amount: m.type === "IN" ? m.amount : -m.amount,
        movementId: m.id,
      })),
    ];
    return rows.sort((a, b) => b.at.localeCompare(a.at));
  }, [s, session]);

  if (!s) return null;

  return (
    <>
      <JournalTile
        icon={isClosed ? <Lock /> : <Banknote />}
        iconClass={isClosed ? "bg-muted text-muted-foreground" : "bg-teal-100 text-teal-700 dark:bg-teal-950/50"}
        title={
          <>
            Caisse
            {isClosed ? (
              " fermée"
            ) : seesExpected && session ? (
              <span
                key={s.expectedClose}
                title="Attendu dans le tiroir"
                className="tabular-nums text-teal-700 animate-in fade-in-0 zoom-in-95 duration-300 motion-reduce:animate-none dark:text-teal-400"
              >
                {dt(s.expectedClose, 2)}
              </span>
            ) : null}
          </>
        }
        sub={
          isClosed
            ? `Compté ${dt(session?.countedClose ?? 0, 2)} · gardé ${dt(session?.keptFloat ?? 0)}`
            : session
              ? `fond ${String(s.openingFloat).replace(".", ",")} · ${timeline.length} mouvement${timeline.length > 1 ? "s" : ""}`
              : "pas ouverte"
        }
        onClick={() => setPanelOpen(true)}
        className={isClosed ? "bg-muted/40" : undefined}
      >
        {lateDay ? (
          <Button
            size="sm"
            variant="outline"
            title={`Fermer ${dayName(lateDay)}`}
            className="h-[34px] shrink-0 border-amber-400 bg-amber-50 px-2.5 text-xs font-bold text-amber-800 hover:bg-amber-100 hover:text-amber-900 dark:bg-amber-950/40 dark:text-amber-300"
            onClick={() => startClose(lateDay)}
          >
            Fermer {format(new Date(`${lateDay}T12:00:00`), "EEE d", { locale: fr })}
          </Button>
        ) : !session ? (
          <Button size="sm" className="h-[34px] shrink-0 bg-teal-700 px-2.5 text-xs font-bold text-white hover:bg-teal-800" disabled={openCaisse.isPending} onClick={() => openCaisse.mutate()}>
            Ouvrir · {dt(s.suggestedFloat ?? 0)}
          </Button>
        ) : !isClosed ? (
          <Button
            size="sm"
            title="Fermer la journée"
            className="h-[34px] shrink-0 gap-1.5 bg-gradient-to-br from-indigo-600 to-violet-600 px-2.5 text-xs font-bold text-white hover:opacity-90"
            onClick={() => startClose(date)}
          >
            <Moon className="h-4 w-4" />
            Fermer
          </Button>
        ) : null}
      </JournalTile>
      {/* Phones */}
      <div
        className={cn(
          "sm:hidden col-span-full flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border-2 bg-card px-3 py-2.5 transition-colors duration-300 motion-reduce:transition-none",
          isClosed ? "border-border bg-muted/40" : session ? "border-teal-200 dark:border-teal-900/60" : "border-dashed",
        )}
      >
        <span aria-hidden className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-teal-50 text-lg dark:bg-teal-950/40">
          {isClosed ? "🔒" : "💵"}
        </span>
        <button type="button" onClick={() => setPanelOpen(true)} className="min-w-[9rem] flex-1 text-left">
          <div className="flex items-center gap-2 font-bold">
            <span
              className={cn(
                "h-2 w-2 rounded-full",
                isClosed || !session ? "bg-muted-foreground" : "bg-emerald-500 motion-safe:animate-pulse",
              )}
            />
            {isClosed ? "Caisse fermée" : session ? `Caisse ouverte · fond ${dt(s.openingFloat)}` : "Caisse pas ouverte"}
          </div>
          <div className="text-xs text-muted-foreground">
            {isClosed
              ? `Compté ${dt(session?.countedClose ?? 0, 2)} · gardé ${dt(session?.keptFloat ?? 0)} pour demain`
              : session
                ? `${timeline.length} mouvement${timeline.length > 1 ? "s" : ""} aujourd'hui`
                : `Fond proposé ${dt(s.suggestedFloat ?? 0)}`}
          </div>
        </button>
        {seesExpected && !isClosed && session ? (
          <div className="text-right">
            <div className="text-[11px] text-muted-foreground">Attendu</div>
            <div className="text-lg font-extrabold tabular-nums text-teal-700 dark:text-teal-400">{dt(s.expectedClose, 2)}</div>
          </div>
        ) : null}
        {/* Phones: buttons on their own full-width row instead of squeezing the text */}
        <div className="flex w-full flex-wrap gap-2 sm:contents [&>button]:max-sm:h-10 [&>button]:max-sm:flex-1">
        {lateDay ? (
          <Button size="sm" variant="outline" className="border-amber-300 text-amber-800 dark:text-amber-300" onClick={() => startClose(lateDay)}>
            Fermer {dayName(lateDay)}
          </Button>
        ) : null}
        {!session ? (
          <Button size="sm" className="bg-teal-700 text-white hover:bg-teal-800" disabled={openCaisse.isPending} onClick={() => openCaisse.mutate()}>
            Ouvrir · {dt(s.suggestedFloat ?? 0)}
          </Button>
        ) : null}
        {!isClosed ? (
          <>
            <Button size="sm" variant="secondary" onClick={() => setPanelOpen(true)}>
              Caisse
            </Button>
            <Button
              size="sm"
              className="gap-1.5 bg-gradient-to-br from-indigo-600 to-violet-600 font-bold text-white hover:from-indigo-600 hover:to-violet-700"
              onClick={() => startClose(date)}
            >
              <Moon className="h-4 w-4" />
              Fermer la journée
            </Button>
          </>
        ) : null}
        </div>
      </div>

      <Sheet open={panelOpen} onOpenChange={setPanelOpen}>
        <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 data-[state=open]:duration-300 sm:max-w-md">
          <div className="px-5 pb-2 pt-5">
            <SheetTitle className="capitalize">💵 Caisse · {dayName(date)}</SheetTitle>
          </div>
          <div className="flex-1 space-y-4 overflow-y-auto px-5 pb-5">
            {seesExpected ? (
              <div className="space-y-2 rounded-2xl bg-muted/50 p-3">
                <div className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Attendu dans le tiroir</div>
                <div className="flex flex-wrap items-center gap-1.5 text-sm">
                  {[
                    ["Fond", s.openingFloat, "+"],
                    ["Visites", s.revenueJournal, "+"],
                    ["Abos", s.revenueAbonnements, "+"],
                    ["Café", s.revenueProducts, "+"],
                    ["Entrées", s.movementsIn, "+"],
                    ["Dépenses", s.expensesCash, "−"],
                    ["Sorties", s.movementsOut, "−"],
                  ]
                    .filter(([, v], i) => i === 0 || Number(v) > 0)
                    .map(([label, v, sign], i) => (
                      <span key={String(label)} className="contents">
                        {i ? <span className="font-bold text-muted-foreground">{sign}</span> : null}
                        <span className={cn("rounded-lg bg-background px-2 py-1 font-semibold tabular-nums", sign === "−" && "text-rose-600")}>
                          {label} {dt(Number(v), 2)}
                        </span>
                      </span>
                    ))}
                </div>
                <div className="text-2xl font-extrabold tabular-nums text-teal-700 dark:text-teal-400">= {dt(s.expectedClose, 2)}</div>
                <NotNetNote summary={s} />
              </div>
            ) : (
              <div className="rounded-2xl bg-muted/50 p-3 text-sm text-muted-foreground">🙈 Le montant attendu s&apos;affiche après le comptage.</div>
            )}

            {/* The tile has room for one button: the others stay reachable here */}
            {lateDay || !session ? (
              <div className="grid gap-2 max-sm:hidden">
                {lateDay ? (
                  <Button variant="outline" className="h-11 border-amber-400 bg-amber-50 font-bold text-amber-800 hover:bg-amber-100 hover:text-amber-900 dark:bg-amber-950/40 dark:text-amber-300" onClick={() => startClose(lateDay)}>
                    Fermer {dayName(lateDay)}
                  </Button>
                ) : null}
                {!session ? (
                  <Button className="h-11 bg-teal-700 font-bold text-white hover:bg-teal-800" disabled={openCaisse.isPending} onClick={() => openCaisse.mutate()}>
                    Ouvrir · {dt(s.suggestedFloat ?? 0)}
                  </Button>
                ) : null}
              </div>
            ) : null}

            {!isClosed ? (
              <div className="grid grid-cols-2 gap-2">
                {ACTIONS.map((a) => (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => (a.id === "expense" ? onExpense() : setMove(a.id))}
                    className="grid justify-items-center gap-1 rounded-2xl bg-muted/60 px-2 py-3.5 text-sm font-semibold transition-[background-color,transform] duration-150 hover:bg-primary/10 active:scale-95 motion-reduce:transition-none"
                  >
                    <span className="text-2xl" aria-hidden>{a.icon}</span>
                    {a.label}
                  </button>
                ))}
                {seesExpected ? (
                  <Link
                    href={`/finance?tab=caisse&date=${date}`}
                    className="grid justify-items-center gap-1 rounded-2xl bg-muted/60 px-2 py-3.5 text-sm font-semibold transition-colors duration-150 hover:bg-primary/10 motion-reduce:transition-none"
                  >
                    <History className="h-6 w-6" aria-hidden />
                    Historique
                  </Link>
                ) : null}
              </div>
            ) : null}

            <div>
              <div className="pb-1 text-xs font-bold uppercase tracking-wider text-muted-foreground">Mouvements du jour</div>
              {timeline.length ? (
                timeline.map((r) => (
                  <div key={r.id} className="flex items-center gap-3 border-b py-2 text-sm animate-in fade-in-0 duration-200 last:border-0 motion-reduce:animate-none">
                    <span className="w-11 tabular-nums text-muted-foreground">{r.at ? format(new Date(r.at), "HH:mm") : ""}</span>
                    <span className="min-w-0 flex-1 truncate">{r.label}</span>
                    <span className={cn("font-bold tabular-nums", r.amount < 0 ? "text-rose-600" : "text-emerald-700")}>
                      {r.amount < 0 ? "−" : "+"}
                      {dt(Math.abs(r.amount), 2)}
                    </span>
                    {r.movementId && !isClosed ? (
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-7 w-7 text-muted-foreground hover:text-destructive"
                        aria-label="Supprimer"
                        onClick={() => removeMovement.mutate(r.movementId!)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    ) : null}
                  </div>
                ))
              ) : (
                <p className="py-2 text-sm text-muted-foreground">Rien encore.</p>
              )}
            </div>
          </div>
          {!isClosed ? (
            <div className="border-t p-4">
              <Button className="h-12 w-full gap-2 rounded-full bg-gradient-to-br from-indigo-600 to-violet-600 text-base font-extrabold text-white hover:from-indigo-600 hover:to-violet-700" onClick={() => startClose(date)}>
                <Moon className="h-5 w-5" />
                Fermer la journée
              </Button>
            </div>
          ) : (
            <div className="flex items-center gap-2 border-t p-4 text-sm text-muted-foreground">
              <Lock className="h-4 w-4" />
              Fermée. Pour rouvrir : Finance › Caisse.
            </div>
          )}
        </SheetContent>
      </Sheet>

      {/* Step 1: who is still here */}
      <Dialog open={askPresent} onOpenChange={setAskPresent}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>🌙 Fermer la journée</DialogTitle>
            <DialogDescription>1 · Présents → 2 · Compter → 3 · Coffre</DialogDescription>
          </DialogHeader>
          <div className="flex items-center gap-3 rounded-2xl bg-muted/60 p-3">
            <Users className="h-6 w-6 text-muted-foreground" />
            <div className="font-semibold">
              {present} encore présent{present > 1 ? "s" : ""}
            </div>
          </div>
          <div className="grid gap-2">
            <Button size="lg" className="h-12 rounded-full font-bold" disabled={checkout.isPending} onClick={() => checkout.mutate()}>
              Check-out des {present}, puis compter
            </Button>
            <Button
              variant="ghost"
              onClick={() => {
                setAskPresent(false);
                setCounting(true);
              }}
            >
              Les garder, compter la caisse
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Steps 2–3: blind count for reception, then gap + coffre */}
      {closeSummary ? (
        <CloseDialog open={counting} onOpenChange={setCounting} summary={closeSummary} blind={!seesExpected} />
      ) : null}
      <MovementDialog kind={move} onClose={() => setMove(null)} date={date} />
    </>
  );
}
