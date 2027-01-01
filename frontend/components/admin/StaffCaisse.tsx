"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Banknote, LogOut, Pencil, Receipt, Trash2, Users } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { CashCounter, cashCounted } from "@/components/admin/CashCounter";
import { staffShiftsApi, type MyExpense, type MyShiftHours, type MyTill } from "@/lib/api/resources";
import { dt } from "@/lib/finance-queries";
import { useModalFree } from "@/lib/modal-gate";
import { cn } from "@/lib/utils";

const parseAmount = (s: string) => Number(s.replace(",", "."));

const BEAT_KEY = ["staff-shift-beat"];
const BEAT_MS = 2 * 60_000;
/** While the owner has an answer to give, or a colleague has the drawer */
const WAITING_MS = 30_000;
const SNOOZE_MS = 5 * 60_000;
const SNOOZE_KEY = "caisse-snooze";

const GRAD = "bg-gradient-to-br from-indigo-600 to-violet-600 text-white";
const BIG =
  "flex min-h-14 w-full items-center justify-center gap-2 rounded-2xl px-4 text-lg font-bold transition-[opacity,transform,background-color] duration-200 active:scale-[0.98] disabled:opacity-50 motion-reduce:transition-none";

export function formatHm(min: number) {
  const m = Math.max(0, Math.round(min));
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")}`;
}

/** Opens the shift on the space Wi-Fi; returns the worker's hours and the state of the drawer. */
export function useStaffBeat(enabled = true) {
  return useQuery({
    queryKey: BEAT_KEY,
    queryFn: () => staffShiftsApi.beat(),
    enabled,
    refetchInterval: ({ state }) => {
      const t = state.data?.till;
      return t && (t.start?.status === "PENDING" || t.end?.status === "PENDING" || t.holder) ? WAITING_MS : BEAT_MS;
    },
    refetchIntervalInBackground: true,
    refetchOnWindowFocus: "always",
    retry: false,
  });
}

export const minutesOf = (h: MyShiftHours | undefined) => {
  const t = h?.today;
  if (!t) return 0;
  return t.endedAt ? t.minutes : Math.max(t.minutes, (Date.now() - new Date(t.startedAt).getTime()) / 60_000);
};

/** What the worker can do with the drawer now: the same list for the chip, the Journal and the keyboard. */
export const canAddExpense = (h: MyShiftHours | undefined) => !!h?.till?.holds && !!h.today && !h.today.endedAt;

type View = "start" | "end" | "expense";
const StaffCaisseContext = createContext<{ open: (v: View) => void }>({ open: () => undefined });
export const useStaffCaisse = () => useContext(StaffCaisseContext);

/** Mounted once around the admin: the chip is on the page twice, its screens are not. */
export function StaffCaisseProvider({ enabled, children }: { enabled: boolean; children: ReactNode }) {
  const [view, setView] = useState<View | null>(null);
  const value = useMemo(() => ({ open: setView }), []);
  return (
    <StaffCaisseContext.Provider value={value}>
      {children}
      {enabled ? <StaffCaisseScreens view={view} setView={setView} /> : null}
    </StaffCaisseContext.Provider>
  );
}

function StaffCaisseScreens({ view, setView }: { view: View | null; setView: (v: View | null) => void }) {
  const pathname = usePathname();
  const { data } = useStaffBeat();
  const till = data?.till;

  const [snoozedUntil, setSnoozedUntil] = useState(0);
  const [, tick] = useState(0);
  useEffect(() => setSnoozedUntil(Number(sessionStorage.getItem(SNOOZE_KEY)) || 0), []);
  useEffect(() => {
    const left = snoozedUntil - Date.now();
    if (left <= 0) return;
    const t = setTimeout(() => tick((n) => n + 1), left + 50);
    return () => clearTimeout(t);
  }, [snoozedUntil]);

  // Opens by itself once, before the first count. Never after a refusal
  const due = !!till?.mustCount && Date.now() >= snoozedUntil;
  const forced = useModalFree(due);

  // What was counted stays when the screen closes (a client is waiting) or the send fails
  const [startCounts, setStartCounts] = useState<Record<number, number>>({});
  const [endCounts, setEndCounts] = useState<Record<number, number>>({});

  const shown: View | null = view ?? (forced ? "start" : null);
  const close = () => setView(null);
  const mustStay = shown === "start" && !!till?.mustCount;

  return (
    <>
      <Dialog open={!!shown && !!till} onOpenChange={(o) => !o && !mustStay && close()}>
        <DialogContent
          phoneSheet
          className={cn(
            "max-h-[100dvh] max-w-md motion-reduce:!animate-none gap-4 overflow-y-auto p-5 sm:max-h-[94dvh] sm:rounded-3xl [&>button:last-child]:grid [&>button:last-child]:h-11 [&>button:last-child]:w-11 [&>button:last-child]:place-items-center [&>button:last-child]:right-2 [&>button:last-child]:top-2",
            mustStay && "max-sm:min-h-[100dvh] max-sm:content-start max-sm:rounded-none [&>button:last-child]:hidden"
          )}
          onOpenAutoFocus={(e) => e.preventDefault()}
        >
          {shown === "start" && till ? (
            <StartScreen
              till={till}
              counts={startCounts}
              setCounts={setStartCounts}
              onDone={close}
              onLater={() => {
                const until = Date.now() + SNOOZE_MS;
                sessionStorage.setItem(SNOOZE_KEY, String(until));
                setSnoozedUntil(until);
                close();
              }}
            />
          ) : null}
          {shown === "end" && data && till ? (
            <EndScreen data={data} till={till} counts={endCounts} setCounts={setEndCounts} onDone={close} />
          ) : null}
          {shown === "expense" && till ? <ExpenseScreen till={till} onDone={close} /> : null}
        </DialogContent>
      </Dialog>
      {till && !shown && pathname !== "/login" ? <RecountCard till={till} open={setView} /> : null}
    </>
  );
}

/** One send at a time, offline included: nothing leaves later by itself. */
function useSend<T>(fn: (arg: T) => Promise<unknown>, onSuccess: () => void) {
  const qc = useQueryClient();
  const busy = useRef(false);
  const m = useMutation({
    networkMode: "always",
    mutationFn: fn,
    onSuccess,
    onSettled: () => {
      busy.current = false;
      void qc.invalidateQueries({ queryKey: BEAT_KEY });
      void qc.invalidateQueries({ queryKey: ["expenses-day"] });
    },
  });
  const send = (arg: T) => {
    // A double tap lands before the button is disabled
    if (busy.current) return;
    busy.current = true;
    m.mutate(arg);
  };
  return { send, busy: m.isPending, error: m.error, reset: m.reset };
}

function SendError({ error, busy, onRetry }: { error: Error | null; busy: boolean; onRetry: () => void }) {
  if (!error) return null;
  return (
    <div role="alert" className="staff-row-in flex items-center gap-3 rounded-2xl bg-rose-50 p-3 text-rose-800 dark:bg-rose-950/40 dark:text-rose-200">
      <p className="min-w-0 flex-1 text-sm font-semibold">
        {error instanceof TypeError ? "Pas envoyé : pas de connexion." : error.message}
      </p>
      <button
        type="button"
        disabled={busy}
        onClick={onRetry}
        className="min-h-11 shrink-0 rounded-xl bg-rose-600 px-4 text-sm font-bold text-white transition-opacity duration-200 disabled:opacity-50 motion-reduce:transition-none"
      >
        Réessayer
      </button>
    </div>
  );
}

function Head({ title, sub }: { title: string; sub?: string | null }) {
  return (
    <div className="pr-10">
      <DialogTitle className="text-2xl font-black">{title}</DialogTitle>
      <DialogDescription className={cn("mt-1 text-sm", !sub && "sr-only")}>{sub || title}</DialogDescription>
    </div>
  );
}

function CountPad({
  counts,
  setCounts,
  busy,
  error,
  label,
  onSend,
}: {
  counts: Record<number, number>;
  setCounts: (c: Record<number, number>) => void;
  busy: boolean;
  error: Error | null;
  label: string;
  onSend: (amount: number) => void;
}) {
  const counted = cashCounted(counts);
  const [empty, setEmpty] = useState(false);
  const ready = counted > 0 || empty;
  return (
    <>
      <p key={counted} className="text-center text-5xl font-black tabular-nums" aria-live="polite">
        {dt(counted, 2)}
      </p>
      <CashCounter
        touch
        counts={counts}
        onChange={(c) => {
          setEmpty(false);
          setCounts(c);
        }}
        disabled={busy}
      />
      <SendError error={error} busy={busy} onRetry={() => onSend(counted)} />
      <button type="button" disabled={busy || !ready} onClick={() => onSend(counted)} className={`${BIG} ${GRAD}`}>
        {busy ? "Envoi…" : ready ? `${label} ${dt(counted, 2)}` : label}
      </button>
      {counted ? null : (
        <button
          type="button"
          aria-pressed={empty}
          disabled={busy}
          onClick={() => setEmpty(!empty)}
          className={cn(
            "min-h-11 rounded-xl text-sm font-semibold transition-colors duration-200 motion-reduce:transition-none",
            empty ? "bg-indigo-50 text-indigo-700 dark:bg-indigo-950/50 dark:text-indigo-200" : "text-muted-foreground"
          )}
        >
          {empty ? "✓ Le tiroir est vide" : "Le tiroir est vide"}
        </button>
      )}
    </>
  );
}

function StartScreen({
  till,
  counts,
  setCounts,
  onDone,
  onLater,
}: {
  till: MyTill;
  counts: Record<number, number>;
  setCounts: (c: Record<number, number>) => void;
  onDone: () => void;
  onLater: () => void;
}) {
  const again = till.recount === "START";
  const { send, busy, error } = useSend(
    (amount: number) => staffShiftsApi.countStart(amount),
    () => {
      setCounts({});
      toast.success("Compte envoyé");
      onDone();
    }
  );
  // A colleague took the drawer, or it was counted on another tab
  const gone = !till.mustCount && !till.canTake && !again;
  useEffect(() => {
    if (gone && !busy) onDone();
  }, [gone, busy, onDone]);
  return (
    <div className="staff-row-in grid gap-4">
      <Head title={again ? "Recompte la caisse" : "Compte la caisse"} sub={again ? till.start?.note : null} />
      <CountPad counts={counts} setCounts={setCounts} busy={busy} error={error} label="Valider" onSend={send} />
      {till.mustCount ? (
        <button
          type="button"
          disabled={busy}
          onClick={onLater}
          className="min-h-11 rounded-xl text-sm font-semibold text-muted-foreground transition-colors duration-200 hover:bg-muted motion-reduce:transition-none"
        >
          Un client attend, dans 5 min
        </button>
      ) : null}
    </div>
  );
}

function EndScreen({
  data,
  till,
  counts,
  setCounts,
  onDone,
}: {
  data: MyShiftHours;
  till: MyTill;
  counts: Record<number, number>;
  setCounts: (c: Record<number, number>) => void;
  onDone: () => void;
}) {
  const running = !!data.today && !data.today.endedAt;
  // Fixed at the opening: the screen must not change under the thumb at the next beat
  const [again] = useState(till.recount === "END");
  const [counting] = useState(till.countToEnd || again);
  const [stillIn] = useState(running ? till.stillIn : 0);
  const [late] = useState(!running);
  const [step, setStep] = useState<"clients" | "count" | "done">(stillIn ? "clients" : "count");
  const [sent, setSent] = useState<number | null>(null);
  const { send, busy, error } = useSend(
    (amount: number | undefined) => staffShiftsApi.endMine(amount),
    () => {
      setSent(counting ? cashCounted(counts) : null);
      setCounts({});
      setStep("done");
    }
  );

  // Ended on another phone, or saved although the answer was lost
  const over = !late && !running && !till.countToEnd && !busy;
  useEffect(() => {
    if (over) setStep("done");
  }, [over]);
  const shownAmount = sent ?? (over ? till.end?.amount ?? null : null);

  if (step === "clients") {
    return (
      <div key="clients" className="staff-row-in grid gap-5">
        <Head title="Terminer ma journée" />
        <div className="flex items-center gap-4 rounded-2xl bg-amber-50 p-4 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
          <Users className="h-8 w-8 shrink-0" aria-hidden />
          <p className="text-xl font-bold">
            {stillIn} client{stillIn > 1 ? "s" : ""} encore là
          </p>
        </div>
        <button type="button" onClick={() => setStep("count")} className={`${BIG} ${GRAD}`}>
          Continuer
        </button>
        <button type="button" onClick={onDone} className={`${BIG} bg-muted`}>
          Retour
        </button>
      </div>
    );
  }
  if (step === "done") {
    return (
      <div key="done" className="staff-row-in grid gap-5 pt-4 text-center">
        <p className="text-5xl" aria-hidden>
          ✅
        </p>
        <div>
          <DialogTitle className="text-2xl font-black">{again || late ? "Compte envoyé" : "Journée finie"}</DialogTitle>
          <DialogDescription className="mt-1 text-base">
            {again || late ? "En attente de confirmation" : `${formatHm(minutesOf(data))} de travail`}
          </DialogDescription>
        </div>
        {shownAmount != null ? (
          <div className="rounded-2xl bg-muted p-4">
            <p className="text-sm text-muted-foreground">Caisse comptée</p>
            <p className="text-3xl font-black tabular-nums">{dt(shownAmount, 2)}</p>
            {again || late ? null : <p className="text-sm font-semibold text-amber-700 dark:text-amber-300">En attente de confirmation</p>}
          </div>
        ) : null}
        <button type="button" onClick={onDone} className={`${BIG} ${GRAD}`}>
          OK
        </button>
      </div>
    );
  }
  return (
    <div key="count" className="staff-row-in grid gap-4">
      <Head
        title={again ? "Recompte la caisse" : counting ? "Compte la caisse" : "Terminer ma journée"}
        sub={again ? till.end?.note : !late ? `${formatHm(minutesOf(data))} de travail` : null}
      />
      {counting ? (
        <CountPad
          counts={counts}
          setCounts={setCounts}
          busy={busy}
          error={error}
          label={late ? "Valider" : "Terminer ·"}
          onSend={send}
        />
      ) : (
        <>
          <SendError error={error} busy={busy} onRetry={() => send(undefined)} />
          <button type="button" disabled={busy} onClick={() => send(undefined)} className={`${BIG} ${GRAD}`}>
            {busy ? "Envoi…" : "Terminer"}
          </button>
          <button type="button" disabled={busy} onClick={onDone} className={`${BIG} bg-muted`}>
            Retour
          </button>
        </>
      )}
    </div>
  );
}

// Plain http (local network) has no randomUUID: the server then picks the id
const newId = () => globalThis.crypto?.randomUUID?.();

function ExpenseScreen({ till, onDone }: { till: MyTill; onDone: () => void }) {
  const { data: cats = [] } = useQuery({
    queryKey: ["my-expense-categories"],
    queryFn: () => staffShiftsApi.myExpenseCategories(),
    staleTime: 5 * 60_000,
  });
  const [id, setId] = useState(newId);
  const [editing, setEditing] = useState<string | null>(null);
  const [amount, setAmount] = useState("");
  const [label, setLabel] = useState("");
  const [category, setCategory] = useState("");
  const [removing, setRemoving] = useState<string | null>(null);

  const clear = () => {
    setId(newId());
    setEditing(null);
    setAmount("");
    setLabel("");
    setCategory("");
  };
  const value = parseAmount(amount);
  const ready = value > 0 && !!label.trim() && !!category;
  const save = useSend(
    () => {
      const body = { amount: value, label: label.trim(), category };
      return editing ? staffShiftsApi.updateMyExpense(editing, body) : staffShiftsApi.addMyExpense({ ...body, id });
    },
    () => {
      toast.success(`${label.trim()} · −${dt(value, 2)}`);
      clear();
    }
  );
  const remove = useSend((x: string) => staffShiftsApi.removeMyExpense(x), () => setRemoving(null));
  const busy = save.busy || remove.busy;

  // The drawer is no longer theirs (counted on another tab, taken back by the owner)
  const gone = !till.holds;
  useEffect(() => {
    if (gone && !busy) onDone();
  }, [gone, busy, onDone]);

  const edit = (e: MyExpense) => {
    save.reset();
    setEditing(e.id);
    setAmount(String(e.amount).replace(".", ","));
    setLabel(e.label);
    setCategory(e.category ?? "");
  };
  const total = till.expenses.reduce((a, e) => a + e.amount, 0);

  return (
    <div className="staff-row-in grid min-w-0 gap-4">
      <Head title={editing ? "Corriger la dépense" : "Dépense de la caisse"} />
      <form
        className="grid min-w-0 gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) save.send(undefined);
        }}
      >
        <label className="relative block">
          <span className="sr-only">Montant</span>
          <Input
            inputMode="decimal"
            placeholder="0"
            value={amount}
            disabled={busy}
            onChange={(e) => setAmount(e.target.value.replace(/[^\d.,]/g, ""))}
            className="h-20 rounded-2xl pr-16 text-center !text-5xl font-black tabular-nums"
          />
          <span className="pointer-events-none absolute right-5 top-1/2 -translate-y-1/2 text-lg font-bold text-muted-foreground">DT</span>
        </label>
        <label className="grid gap-1.5">
          <span className="text-sm font-semibold">C&apos;était quoi ?</span>
          <Input
            value={label}
            maxLength={120}
            disabled={busy}
            placeholder="Lait, sucre…"
            onChange={(e) => setLabel(e.target.value)}
            className="h-12 rounded-xl text-base"
          />
        </label>
        <div role="group" aria-label="Catégorie" className="flex flex-wrap gap-2">
          {cats.map((c) => (
            <button
              key={c.key}
              type="button"
              aria-pressed={category === c.key}
              disabled={busy}
              onClick={() => setCategory(c.key)}
              className={cn(
                "min-h-11 rounded-full px-4 text-sm font-semibold transition-colors duration-200 motion-reduce:transition-none",
                category === c.key ? GRAD : "bg-muted"
              )}
            >
              <span aria-hidden>{c.emoji}</span> {c.name}
            </button>
          ))}
        </div>
        <SendError error={save.error} busy={busy} onRetry={() => ready && save.send(undefined)} />
        <button type="submit" disabled={busy || !ready} className={`${BIG} ${GRAD}`}>
          {save.busy ? "Envoi…" : editing ? "Corriger" : `Ajouter${value > 0 ? ` ${dt(value, 2)}` : ""}`}
        </button>
        {editing ? (
          <button type="button" disabled={busy} onClick={clear} className="min-h-11 rounded-xl text-sm font-semibold text-muted-foreground">
            Annuler
          </button>
        ) : null}
      </form>
      {till.expenses.length && !editing ? (
        <div className="min-w-0">
          <p className="mb-1 flex justify-between text-sm font-semibold">
            <span>Tes dépenses</span>
            <span className="tabular-nums">−{dt(total, 2)}</span>
          </p>
          <SendError error={remove.error} busy={busy} onRetry={() => removing && remove.send(removing)} />
          <ul className="divide-y rounded-2xl border">
            {till.expenses.map((e) => (
              <li key={e.id} className="staff-row-in flex min-h-14 items-center gap-1 pl-3 pr-1">
                <span className="min-w-0 flex-1 truncate font-medium">{e.label}</span>
                <b className="shrink-0 tabular-nums">−{dt(e.amount, 2)}</b>
                {!e.editable ? (
                  <span className="px-3 text-xs text-muted-foreground">comptée</span>
                ) : removing === e.id ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => remove.send(e.id)}
                    className="staff-row-in ml-1 min-h-11 rounded-xl bg-rose-600 px-3 text-sm font-bold text-white disabled:opacity-50"
                  >
                    Retirer ?
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      aria-label={`Corriger ${e.label}`}
                      disabled={busy}
                      onClick={() => edit(e)}
                      className="grid h-11 w-11 place-items-center rounded-xl text-muted-foreground transition-colors duration-200 hover:bg-muted motion-reduce:transition-none"
                    >
                      <Pencil className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Retirer ${e.label}`}
                      disabled={busy}
                      // detail > 1 = second tap of a double tap
                      onClick={(ev) => ev.detail < 2 && setRemoving(e.id)}
                      className="grid h-11 w-11 place-items-center rounded-xl text-muted-foreground transition-colors duration-200 hover:bg-muted motion-reduce:transition-none"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </>
                )}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

/** Refused, or the shift stopped without a count: shown, never opened by itself. */
function RecountCard({ till, open }: { till: MyTill; open: (v: View) => void }) {
  const refused = till.recount ? (till.recount === "START" ? till.start : till.end) : null;
  const key = refused ? refused.at : till.lateCount ? "late" : null;
  const [hidden, setHidden] = useState<string | null>(null);
  if (!key || hidden === key) return null;
  return (
    <div
      role="status"
      className="staff-row-in fixed inset-x-3 bottom-[calc(118px+env(safe-area-inset-bottom))] z-40 rounded-3xl border bg-card p-4 shadow-xl sm:inset-x-auto sm:bottom-4 sm:right-4 sm:w-80"
    >
      <p className="font-bold">{refused ? "🔁 Caisse à recompter" : "💵 Caisse pas comptée"}</p>
      {refused?.note ? <p className="break-words text-sm text-muted-foreground">« {refused.note} »</p> : null}
      <div className="mt-3 grid grid-cols-2 gap-2">
        <button type="button" onClick={() => setHidden(key)} className="min-h-12 rounded-xl bg-muted font-semibold">
          Plus tard
        </button>
        <button type="button" onClick={() => open(till.recount === "START" ? "start" : "end")} className={`${GRAD} min-h-12 rounded-xl font-bold`}>
          {refused ? "Recompter" : "Compter"}
        </button>
      </div>
    </div>
  );
}

const STATUS = {
  PENDING: { text: "En attente de confirmation", cls: "text-amber-700 dark:text-amber-300" },
  CONFIRMED: { text: "Confirmé", cls: "text-emerald-700 dark:text-emerald-400" },
  REFUSED: { text: "À recompter", cls: "text-rose-700 dark:text-rose-400" },
  MISSING: { text: "", cls: "" },
} as const;

/** In the shift chip: who has the drawer, the state of my count, and my buttons. */
export function StaffCaisseMenu({ data, onPick }: { data: MyShiftHours; onPick: () => void }) {
  const { open } = useStaffCaisse();
  const till = data.till;
  const pick = useCallback(
    (v: View) => {
      onPick();
      open(v);
    },
    [onPick, open]
  );
  if (!till) return null;
  const running = !!data.today && !data.today.endedAt;
  const count = till.end ?? till.start;
  const btn = "flex min-h-12 w-full items-center justify-center gap-2 rounded-xl px-3 font-bold transition-[opacity,transform] duration-200 active:scale-[0.98] motion-reduce:transition-none";
  return (
    <div className="space-y-2">
      {till.holder ? (
        <p className="staff-row-in rounded-xl bg-muted p-3 text-sm">
          💵 Caisse chez <b>{till.holder}</b>
        </p>
      ) : null}
      {count ? (
        <div key={count.at + count.status} className="staff-row-in rounded-xl bg-muted p-3">
          <p className="text-xs text-muted-foreground">{till.end ? "Caisse comptée à la fin" : "Caisse comptée au début"}</p>
          <p className="text-xl font-black tabular-nums">{dt(count.amount, 2)}</p>
          <p className={cn("text-sm font-semibold", STATUS[count.status].cls)}>{STATUS[count.status].text}</p>
          {count.note ? <p className="break-words text-sm text-muted-foreground">« {count.note} »</p> : null}
        </div>
      ) : null}
      {till.recount ? (
        <button type="button" onClick={() => pick(till.recount === "START" ? "start" : "end")} className={`${btn} ${GRAD}`}>
          Recompter
        </button>
      ) : null}
      {till.mustCount || till.canTake ? (
        <button type="button" onClick={() => pick("start")} className={`${btn} ${GRAD}`}>
          <Banknote className="h-5 w-5" aria-hidden />
          {till.mustCount ? "Compter la caisse" : "Prendre la caisse"}
        </button>
      ) : null}
      {canAddExpense(data) ? (
        <button type="button" onClick={() => pick("expense")} className={`${btn} bg-indigo-50 text-indigo-700 dark:bg-indigo-950/50 dark:text-indigo-200`}>
          <Receipt className="h-5 w-5" aria-hidden />
          Dépense
        </button>
      ) : null}
      {running ? (
        <button type="button" onClick={() => pick("end")} className={`${btn} border`}>
          <LogOut className="h-5 w-5" aria-hidden />
          Terminer ma journée
        </button>
      ) : till.lateCount ? (
        <button type="button" onClick={() => pick("end")} className={`${btn} ${GRAD}`}>
          Compter la caisse
        </button>
      ) : null}
    </div>
  );
}

/** Journal: only for who holds the drawer, during their shift. Key D too. */
export function StaffExpenseButton() {
  const { data } = useStaffBeat();
  const { open } = useStaffCaisse();
  const on = canAddExpense(data);
  useEffect(() => {
    if (!on) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "d" || e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest("input, textarea, select, [contenteditable=true], [role=dialog]")) return;
      if (document.querySelector("[role=dialog][data-state=open]")) return;
      e.preventDefault();
      open("expense");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [on, open]);
  if (!on) return null;
  const rows = data!.till!.expenses;
  const total = rows.reduce((a, e) => a + e.amount, 0);
  return (
    <button
      type="button"
      onClick={() => open("expense")}
      className="staff-row-in flex h-14 w-full min-w-0 items-center gap-3 rounded-xl border bg-card px-3 text-left shadow-sm transition-[border-color] duration-200 hover:border-primary/40 motion-reduce:transition-none"
    >
      <span aria-hidden className="grid h-9 w-9 shrink-0 place-items-center rounded-[10px] bg-rose-100 text-rose-600 dark:bg-rose-950/50">
        <Receipt className="h-4 w-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-bold">Dépense</span>
        {rows.length ? (
          <span className="block truncate text-xs text-muted-foreground">
            Toi : −{dt(total, 2)}
          </span>
        ) : null}
      </span>
      <span className={`${GRAD} grid h-9 w-9 shrink-0 place-items-center rounded-full text-xl font-bold`} aria-hidden>
        +
      </span>
    </button>
  );
}
