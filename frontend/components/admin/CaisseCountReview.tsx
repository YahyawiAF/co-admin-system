"use client";

import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { CashCounter, cashCounted } from "@/components/admin/CashCounter";
import { fireAdminAlert } from "@/lib/admin-alerts";
import { staffShiftsApi, type CaisseCountPending } from "@/lib/api/resources";
import { dt, invalidateMoney } from "@/lib/finance-queries";
import { cn } from "@/lib/utils";

const KEY = ["caisse-counts-pending"];
const ANSWER = ["caisse-count-answer"];
const GRAD = "bg-gradient-to-br from-indigo-600 to-violet-600 text-white";
const BIG =
  "flex min-h-14 w-full items-center justify-center rounded-2xl px-4 text-lg font-bold transition-[opacity,background-color] duration-200 disabled:opacity-50 motion-reduce:transition-none";
const hhmm = (d: string) => new Date(d).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
const round2 = (n: number) => Math.round(n * 100) / 100;

export function Gap({ gap }: { gap: number }) {
  if (!gap) return <b className="text-emerald-700 dark:text-emerald-400">✓ Juste</b>;
  return (
    <b className={gap < 0 ? "text-rose-700 dark:text-rose-400" : "text-amber-700 dark:text-amber-400"}>
      {gap < 0 ? "Manque" : "En plus"} {dt(Math.abs(gap), 2)}
    </b>
  );
}

const nameOf = (c: CaisseCountPending) => c.fullname || "Employé";
const kindOf = (c: CaisseCountPending) => (c.kind === "START" ? "début" : "fin");

function usePendingCounts() {
  return useQuery({
    queryKey: KEY,
    queryFn: () => staffShiftsApi.pendingCounts(),
    refetchInterval: 60_000,
    refetchIntervalInBackground: true,
    // The push notification brings this tab back to the front
    refetchOnWindowFocus: "always",
    retry: false,
  });
}

function useAnswer(onDone?: () => void) {
  const qc = useQueryClient();
  const answer = useMutation({
    mutationKey: ANSWER,
    // An answer about money never leaves later by itself
    networkMode: "always",
    mutationFn: ({ run }: { run: () => Promise<unknown>; done: string }) => run(),
    onSuccess: (r, { done }) => {
      const moved = (r as { toCoffre?: number } | undefined)?.toCoffre ?? 0;
      toast.success(moved > 0 ? `${done} · ${dt(moved, 2)} au coffre` : done);
      onDone?.();
    },
    onError: (e: Error) => {
      toast.error(e instanceof TypeError ? "Pas de connexion" : e.message);
      if (e.message === "Déjà traité") onDone?.();
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["staff-shifts-board"] });
      void qc.invalidateQueries({ queryKey: ["caisse-handovers"] });
      invalidateMoney(qc);
      return qc.invalidateQueries({ queryKey: KEY });
    },
  });
  return {
    busy: answer.isPending,
    send: (run: () => Promise<unknown>, done: string) => {
      // A double tap lands before the button is disabled
      if (!qc.isMutating({ mutationKey: ANSWER })) answer.mutate({ run, done });
    },
  };
}

type Mode = "review" | "refuse" | "own";

/** Owner, any admin page: a worker has counted the drawer → confirm or refuse. */
export function CaisseCountReview() {
  const { data } = usePendingCounts();
  const [hidden, setHidden] = useState<string[]>([]);
  const [open, setOpen] = useState<{ c: CaisseCountPending; mode: Mode } | null>(null);
  const waiting = (data ?? []).filter((c) => c.status === "PENDING" && !hidden.includes(c.id));
  const c = waiting[0];

  const alerted = useRef(new Set<string>());
  useEffect(() => {
    if (!c || alerted.current.has(c.id)) return;
    alerted.current.add(c.id);
    fireAdminAlert({
      title: `💵 ${nameOf(c)} a compté (${kindOf(c)}) : ${dt(c.amount, 2)}`,
      body: "Confirmer ou refuser",
      tag: `caisse-count-${c.id}`,
      url: "/equipe",
    });
  }, [c]);

  const { busy, send } = useAnswer();
  return (
    <>
      {c ? (
        <div key={c.id} role="status" className="staff-row-in pointer-events-auto relative rounded-3xl border bg-card p-4 shadow-xl">
          <button
            type="button"
            aria-label="Plus tard"
            onClick={() => setHidden((h) => [...h, c.id])}
            className="absolute right-1 top-1 grid h-11 w-11 place-items-center rounded-full text-muted-foreground"
          >
            <X className="h-4 w-4" />
          </button>
          <p className="pr-10 font-bold">
            💵 {nameOf(c)} · {kindOf(c)}
            {waiting.length > 1 ? <span className="ml-1 text-sm font-semibold text-muted-foreground">+{waiting.length - 1}</span> : null}
          </p>
          <p className="mt-1 text-2xl font-black">
            <Gap gap={c.gap} />
          </p>
          <p className="text-sm tabular-nums text-muted-foreground">
            Compté {dt(c.amount, 2)} · attendu {dt(c.expected, 2)}
          </p>
          <div className="mt-3 grid grid-cols-2 gap-2">
            {c.kind === "START" ? (
              <>
                {/* Day already ended: the end count is the one to discuss */}
                {c.canRecount ? (
                  <Button size="lg" variant="outline" className="h-12" disabled={busy} onClick={() => setOpen({ c, mode: "refuse" })}>
                    Refuser
                  </Button>
                ) : null}
                <Button
                  size="lg"
                  className={cn("h-12", GRAD, !c.canRecount && "col-span-2")}
                  disabled={busy}
                  onClick={() => send(() => staffShiftsApi.confirmCount(c.id), "Confirmé")}
                >
                  Confirmer
                </Button>
              </>
            ) : (
              <Button size="lg" className={`col-span-2 h-12 ${GRAD}`} onClick={() => setOpen({ c, mode: "review" })}>
                Vérifier
              </Button>
            )}
          </div>
        </div>
      ) : null}
      <AnswerDialog open={open} onClose={() => setOpen(null)} />
    </>
  );
}

function AnswerDialog({ open, onClose }: { open: { c: CaisseCountPending; mode: Mode } | null; onClose: () => void }) {
  return (
    <Dialog open={!!open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent phoneSheet className="motion-reduce:!animate-none max-w-md gap-4 overflow-y-auto p-5 sm:rounded-3xl [&>button:last-child]:right-2 [&>button:last-child]:top-2 [&>button:last-child]:grid [&>button:last-child]:h-11 [&>button:last-child]:w-11 [&>button:last-child]:place-items-center" onOpenAutoFocus={(e) => e.preventDefault()}>
        {/* The row stays as it was at the opening: nothing moves under the thumb */}
        {open ? <AnswerSheet key={open.c.id} c={open.c} first={open.mode} onDone={onClose} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function Line({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <p className={cn("flex justify-between gap-3", strong && "font-bold")}>
      <span>{label}</span>
      <span className="tabular-nums">{value}</span>
    </p>
  );
}

function Details({ c }: { c: CaisseCountPending }) {
  const end = c.kind === "END";
  return (
    <>
      <div className="space-y-1.5 rounded-2xl bg-muted p-4">
        {end ? (
          <>
            <Line label="Au départ" value={dt(c.startAmount ?? 0, 2)} />
            <Line label="Entrées" value={`+${dt(c.moneyIn ?? 0, 2)}`} />
            <Line label="Dépenses" value={`−${dt(c.spent ?? 0, 2)}`} />
            {(c.expenses ?? []).map((e) => (
              <p key={e.id} className="flex justify-between gap-3 pl-3 text-sm text-muted-foreground">
                <span className="min-w-0 truncate">
                  {e.label}
                  {e.by ? ` · ${e.by}` : ""}
                </span>
                <span className="shrink-0 tabular-nums">{dt(e.amount, 2)}</span>
              </p>
            ))}
            {c.moved ? <Line label="Coffre et autres" value={`${c.moved > 0 ? "+" : "−"}${dt(Math.abs(c.moved), 2)}`} /> : null}
          </>
        ) : null}
        <div className={cn("space-y-1.5", end && "border-t pt-2")}>
          <Line label="Attendu" value={dt(c.expected, 2)} />
          <Line label="Compté" value={dt(c.amount, 2)} strong />
        </div>
      </div>
      {c.unpaidCafe > 0 ? <p className="text-sm text-muted-foreground">☕ {dt(c.unpaidCafe, 2)} servis, pas payés (à part)</p> : null}
      {c.countedBy ? <p className="text-sm font-semibold text-amber-700 dark:text-amber-300">Pas compté à la fin. Compté par {c.countedBy} ensuite.</p> : null}
    </>
  );
}

function KeepPicker({ c, amount, keep, setKeep }: { c: CaisseCountPending; amount: number; keep: number | null; setKeep: (v: number | null) => void }) {
  if (c.dayClosed) return <p className="rounded-xl bg-muted p-3 text-sm">Journée déjà fermée : rien ne va au coffre.</p>;
  return (
    <div>
      <p className="mb-1 text-sm font-semibold">Laisser dans le tiroir</p>
      {c.holder ? <p className="mb-2 text-sm text-amber-700 dark:text-amber-300">{c.holder} a la caisse maintenant.</p> : null}
      <div className="grid grid-cols-5 gap-2">
        {[0, 20, 50, 100, null].map((v) => (
          <button
            key={String(v)}
            type="button"
            aria-pressed={keep === v}
            disabled={v != null && v > amount}
            onClick={() => setKeep(v)}
            className={cn(
              "min-h-12 rounded-xl font-semibold tabular-nums transition-colors duration-200 disabled:opacity-40 motion-reduce:transition-none",
              keep === v ? GRAD : "bg-muted"
            )}
          >
            {v ?? "Tout"}
          </button>
        ))}
      </div>
    </div>
  );
}

function AnswerSheet({ c, first, onDone }: { c: CaisseCountPending; first: Mode; onDone: () => void }) {
  const [mode, setMode] = useState<Mode>(first);
  const [note, setNote] = useState("");
  const [counts, setCounts] = useState<Record<number, number>>({});
  const [empty, setEmpty] = useState(false);
  const own = cashCounted(counts);
  const amount = mode === "own" ? own : c.amount;
  const end = c.kind === "END";
  // null = everything stays. Someone else has the drawer, or the day is closed: move nothing
  const [keepRaw, setKeep] = useState<number | null>(c.holder || c.dayClosed ? null : 50);
  const keep = keepRaw != null && keepRaw >= amount ? null : keepRaw;
  const toCoffre = end && keep != null ? round2(amount - keep) : 0;
  const { busy, send } = useAnswer(onDone);
  const kept = end ? (keep ?? amount) : undefined;

  return (
    <div key={mode} className="staff-row-in grid min-w-0 gap-4">
      <div className="pr-8">
        <DialogDescription>
          {nameOf(c)} · {kindOf(c)} · {hhmm(c.at)}
        </DialogDescription>
        <DialogTitle className="mt-1 text-3xl font-black">
          {mode === "refuse" ? "Refuser ?" : mode === "own" ? "Mon compte" : <Gap gap={c.gap} />}
        </DialogTitle>
      </div>

      {mode === "review" ? (
        <>
          <Details c={c} />
          {end && c.status === "PENDING" ? <KeepPicker c={c} amount={amount} keep={keep} setKeep={setKeep} /> : null}
          {c.status === "PENDING" ? (
            <button type="button" disabled={busy} onClick={() => send(() => staffShiftsApi.confirmCount(c.id, kept), "Confirmé")} className={`${BIG} ${GRAD}`}>
              {toCoffre > 0 ? `Confirmer · ${dt(toCoffre, 2)} au coffre` : "Confirmer"}
            </button>
          ) : (
            <p className="rounded-xl bg-rose-50 p-3 text-sm font-semibold text-rose-800 dark:bg-rose-950/40 dark:text-rose-200">
              Refusé : {nameOf(c)} doit recompter.{c.note ? ` « ${c.note} »` : ""}
            </p>
          )}
          <div className={cn("grid gap-2", c.status === "PENDING" && c.canRecount && "grid-cols-2")}>
            {c.status === "PENDING" && c.canRecount ? (
              <button type="button" disabled={busy} onClick={() => setMode("refuse")} className="min-h-12 rounded-2xl bg-muted font-semibold">
                Refuser
              </button>
            ) : null}
            {end || c.canRecount ? (
              <button type="button" disabled={busy} onClick={() => setMode("own")} className="min-h-12 rounded-2xl bg-muted font-semibold">
                Entrer mon compte
              </button>
            ) : null}
          </div>
        </>
      ) : null}

      {mode === "refuse" ? (
        <>
          <p className="text-sm text-muted-foreground">{nameOf(c)} devra recompter. Ses heures ne changent pas.</p>
          <Textarea
            value={note}
            maxLength={200}
            rows={2}
            disabled={busy}
            placeholder="Un mot pour l'employé (optionnel)"
            onChange={(e) => setNote(e.target.value)}
            className="rounded-xl text-base"
          />
          <p className="text-xs text-muted-foreground">L&apos;employé lit ce mot : n&apos;écris pas le montant attendu.</p>
          <button
            type="button"
            disabled={busy}
            onClick={() => send(() => staffShiftsApi.refuseCount(c.id, note.trim()), "Refusé")}
            className={`${BIG} bg-rose-600 text-white`}
          >
            Refuser, à recompter
          </button>
          <button type="button" disabled={busy} onClick={() => (first === "refuse" ? onDone() : setMode("review"))} className="min-h-12 rounded-2xl bg-muted font-semibold">
            Retour
          </button>
        </>
      ) : null}

      {mode === "own" ? (
        <>
          <p className="text-center text-5xl font-black tabular-nums">{dt(own, 2)}</p>
          <CashCounter
            touch
            counts={counts}
            disabled={busy}
            onChange={(x) => {
              setEmpty(false);
              setCounts(x);
            }}
          />
          {own ? null : (
            <button type="button" aria-pressed={empty} onClick={() => setEmpty(!empty)} className="min-h-11 text-sm font-semibold text-muted-foreground">
              {empty ? "✓ Le tiroir est vide" : "Le tiroir est vide"}
            </button>
          )}
          {own && end ? <KeepPicker c={c} amount={own} keep={keep} setKeep={setKeep} /> : null}
          <button
            type="button"
            disabled={busy || (!own && !empty)}
            onClick={() => send(() => staffShiftsApi.ownCount(c.id, own, kept), "Compte enregistré")}
            className={`${BIG} ${GRAD}`}
          >
            {toCoffre > 0 ? `Valider · ${dt(toCoffre, 2)} au coffre` : "Valider"}
          </button>
          <button type="button" disabled={busy} onClick={() => setMode("review")} className="min-h-12 rounded-2xl bg-muted font-semibold">
            Retour
          </button>
        </>
      ) : null}
    </div>
  );
}

/** Équipe: every count that needs an answer, with its details one tap away. */
export function CountsToAnswer() {
  const { data } = usePendingCounts();
  const [open, setOpen] = useState<{ c: CaisseCountPending; mode: Mode } | null>(null);
  return (
    <>
      {data?.length ? (
        <div className="staff-row-in rounded-2xl border bg-card p-4">
          <p className="mb-1 font-semibold">Caisses à vérifier</p>
          <div className="divide-y">
            {data.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setOpen({ c, mode: "review" })}
                className="staff-row-in flex min-h-14 w-full items-center gap-3 py-2.5 text-left text-sm"
              >
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold">
                    {nameOf(c)} · {kindOf(c)}
                  </span>
                  <span className={cn("block", c.status === "REFUSED" ? "font-semibold text-rose-700 dark:text-rose-400" : "text-muted-foreground")}>
                    {c.status === "REFUSED" ? "Refusé, à recompter" : `${hhmm(c.at)} · compté ${dt(c.amount, 2)}`}
                  </span>
                </span>
                <span className="shrink-0 text-right tabular-nums">
                  <Gap gap={c.gap} />
                </span>
                <span aria-hidden className="text-muted-foreground">
                  ›
                </span>
              </button>
            ))}
          </div>
        </div>
      ) : null}
      <AnswerDialog open={open} onClose={() => setOpen(null)} />
    </>
  );
}

/** « Fermer la journée »: a reminder, never a block. */
export function WaitingCounts() {
  const { data } = usePendingCounts();
  const n = (data ?? []).filter((c) => c.status === "PENDING");
  if (!n.length) return null;
  return (
    <p role="status" className="staff-row-in rounded-xl bg-amber-50 p-3 text-sm font-semibold text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
      ⚠︎ {n.length} compte{n.length > 1 ? "s" : ""} de caisse à confirmer : {[...new Set(n.map(nameOf))].join(", ")}
    </p>
  );
}
