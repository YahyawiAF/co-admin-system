"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ListPager } from "@/components/ui/list-pager";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Gap } from "@/components/admin/CaisseCountReview";
import { CashCounter, cashCounted } from "@/components/admin/CashCounter";
import { caisseApi, staffShiftsApi, type CaisseCountStatus, type StaffShiftBoardRow } from "@/lib/api/resources";
import { dt, invalidateMoney } from "@/lib/finance-queries";
import { cn } from "@/lib/utils";

const GRAD = "bg-gradient-to-br from-indigo-600 to-violet-600 text-white";
const BIG = "w-full rounded-xl py-4 text-lg font-bold transition-opacity duration-200 disabled:opacity-50";
const hhmm = (d: string) => new Date(d).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
const errMsg = (e: unknown) =>
  (e as { response?: { data?: { message?: string } } })?.response?.data?.message ||
  (e instanceof Error ? e.message : "Erreur");

/** Équipe card: give the drawer to this worker, then take it back (owner, 30 Dec 2026). */
export function CaisseTill({ r, taken }: { r: StaffShiftBoardRow; taken: boolean }) {
  const [open, setOpen] = useState(false);
  const c = r.caisse;
  const running = !!r.shift && !r.shift.endedAt;
  if (!c && !r.notCounted && (!running || taken)) return null;
  return (
    <>
      {r.notCounted || c?.forgotten ? (
        <p className="staff-row-in mt-4 rounded-xl bg-amber-50 p-3 text-sm font-semibold text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
          ⚠︎ {c?.forgotten ? "Caisse non comptée" : "Caisse pas comptée"}
        </p>
      ) : null}
      {c ? (
        <div className="staff-row-in mt-4 rounded-xl border border-teal-200 bg-teal-50 p-3 dark:border-teal-900 dark:bg-teal-950/30">
          <p className="text-sm text-muted-foreground">Doit rendre · depuis {hhmm(c.startedAt)}</p>
          <p className="text-4xl font-black tabular-nums">{dt(c.due, 2)}</p>
          <p className="text-sm text-muted-foreground">
            {dt(c.startAmount, 2)} au départ
            {c.unpaidCafe > 0 ? ` · ☕ ${dt(c.unpaidCafe, 2)} non payés` : ""}
          </p>
        </div>
      ) : null}
      <button
        onClick={() => setOpen(true)}
        className={cn(
          "mt-3 w-full rounded-xl py-3.5 text-lg font-bold transition-transform duration-150 active:scale-[0.98]",
          c ? "bg-emerald-600 text-white" : "bg-teal-100 text-teal-900 dark:bg-teal-950 dark:text-teal-200"
        )}
      >
        {c ? "💰 Récupérer la caisse" : "💵 Donner la caisse"}
      </button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="bottom" className="mx-auto max-h-[92dvh] max-w-lg overflow-y-auto rounded-t-3xl">
          <CountSheet r={r} onDone={() => setOpen(false)} />
        </SheetContent>
      </Sheet>
    </>
  );
}

/** Mounted with the sheet, so each opening starts from an empty count. */
function CountSheet({ r, onDone }: { r: StaffShiftBoardRow; onDone: () => void }) {
  const qc = useQueryClient();
  // Kept from the opening: the sheet must not change under the thumb when the board refreshes
  const [collecting] = useState(r.caisse);
  const [counts, setCounts] = useState<Record<number, number>>({});
  const [result, setResult] = useState(false);
  const [keep, setKeep] = useState(50);
  const counted = cashCounted(counts);
  const due = r.caisse?.due ?? collecting?.due ?? 0;
  const kept = r.caisse?.dayClosed ? counted : Math.min(keep, counted);

  const today = new Date();
  const { data: summary } = useQuery({
    queryKey: ["caisse-summary", today.toLocaleDateString("en-CA")],
    queryFn: () => caisseApi.summary(today),
    enabled: !collecting,
  });
  const planned = summary && !summary.session?.closedAt ? summary.expectedClose : 0;

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["staff-shifts-board"] });
    void qc.invalidateQueries({ queryKey: ["caisse-handovers"] });
    void qc.invalidateQueries({ queryKey: ["caisse-counts-pending"] });
    invalidateMoney(qc);
  };
  const give = useMutation({
    mutationFn: (amount: number) => staffShiftsApi.giveCaisse(r.userId, amount),
    onSuccess: () => {
      toast.success("Caisse donnée");
      onDone();
    },
    onError: (e) => toast.error(errMsg(e)),
    onSettled: refresh,
  });
  const collect = useMutation({
    mutationFn: () => staffShiftsApi.collectCaisse(collecting!.id, counted, kept),
    onSuccess: (d) => {
      toast.success(d.toCoffre > 0 ? `${dt(d.toCoffre, 2)} au coffre` : "Caisse récupérée");
      onDone();
    },
    onError: (e) => toast.error(errMsg(e)),
    onSettled: refresh,
  });
  const busy = give.isPending || collect.isPending;

  return (
    <div className="space-y-4">
      <SheetHeader>
        <SheetTitle className="text-left text-sm font-normal text-muted-foreground">
          {collecting ? "Récupérer · " : "Donner à "}
          {r.fullname}
        </SheetTitle>
      </SheetHeader>
      {result ? (
        <div key="result" className="staff-row-in space-y-4">
          <p className="text-5xl font-black">
            <Gap gap={Math.round((counted - due) * 100) / 100} />
          </p>
          <div className="space-y-1.5 rounded-xl bg-muted p-3">
            <p className="flex justify-between"><span>Compté</span><b className="tabular-nums">{dt(counted, 2)}</b></p>
            <p className="flex justify-between"><span>Devait rendre</span><b className="tabular-nums">{dt(due, 2)}</b></p>
          </div>
          {r.caisse?.dayClosed ? null : (
            <div>
              <p className="mb-1 text-sm font-semibold">Laisser dans le tiroir</p>
              <div className="grid grid-cols-4 gap-2">
                {[0, 20, 50, 100].map((v) => (
                  <button
                    key={v}
                    aria-pressed={kept === v}
                    disabled={v > counted}
                    onClick={() => setKeep(v)}
                    className={cn(
                      "rounded-xl py-3 font-semibold tabular-nums transition-colors duration-200 disabled:opacity-40",
                      kept === v ? GRAD : "bg-muted"
                    )}
                  >
                    {v}
                  </button>
                ))}
              </div>
            </div>
          )}
          <button disabled={busy} onClick={() => collect.mutate()} className={`${BIG} bg-emerald-600 text-white`}>
            {counted > kept ? `✓ ${dt(counted - kept, 2)} au coffre` : "✓ Tout reste dans le tiroir"}
          </button>
          <button disabled={busy} onClick={() => setResult(false)} className={`${BIG} bg-muted`}>
            Recompter
          </button>
        </div>
      ) : (
        <div key="count" className="staff-row-in space-y-4">
          <p className="text-5xl font-black tabular-nums">{dt(counted, 2)}</p>
          <CashCounter counts={counts} onChange={setCounts} disabled={busy} />
          {!collecting && planned > 0 && planned !== counted ? (
            <button disabled={busy} onClick={() => give.mutate(planned)} className={`${BIG} bg-muted`}>
              Comme prévu · {dt(planned, 2)}
            </button>
          ) : null}
          <button
            disabled={busy || (!collecting && !counted)}
            onClick={() => (collecting ? setResult(true) : give.mutate(counted))}
            className={`${BIG} ${GRAD}`}
          >
            {collecting ? "Voir le résultat" : `✓ Donner ${dt(counted, 2)}`}
          </button>
        </div>
      )}
    </div>
  );
}

const STATE: Record<CaisseCountStatus, { text: string; cls: string }> = {
  PENDING: { text: "En attente", cls: "bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-200" },
  CONFIRMED: { text: "Confirmé", cls: "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300" },
  REFUSED: { text: "Refusé", cls: "bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300" },
  MISSING: { text: "Non comptée", cls: "bg-muted text-muted-foreground" },
};

/** Every count, refused ones included. */
export function CaisseHistory() {
  const [page, setPage] = useState(1);
  const { data } = useQuery({
    queryKey: ["caisse-handovers", page],
    queryFn: () => staffShiftsApi.caisses(page),
    placeholderData: (prev) => prev,
  });
  if (!data?.total) return null;
  return (
    <div className="staff-row-in rounded-2xl border bg-card p-4">
      <p className="mb-2 font-semibold">Comptes de caisse</p>
      <div className="divide-y text-sm">
        {data.data.map((h) => (
          <div key={h.id} className="staff-row-in flex items-start gap-3 py-2.5">
            <div className="min-w-0 flex-1">
              <p className="font-semibold">
                {h.fullname} · {h.kind === "START" ? "début" : "fin"}
              </p>
              <p className="text-muted-foreground">
                {new Date(h.at).toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "short" })} · {hhmm(h.at)}
                {h.countedBy ? ` · par ${h.countedBy}` : ""}
              </p>
              {h.note ? <p className="break-words text-muted-foreground">« {h.note} »</p> : null}
            </div>
            <div className="shrink-0 text-right tabular-nums">
              <p>
                {h.amount == null ? "—" : dt(h.amount, 2)}
                {h.gap == null ? null : (
                  <>
                    {" · "}
                    <Gap gap={h.gap} />
                  </>
                )}
              </p>
              <span className={cn("mt-1 inline-block rounded-full px-2 py-0.5 text-xs font-semibold", STATE[h.status].cls)}>{STATE[h.status].text}</span>
            </div>
          </div>
        ))}
      </div>
      {data.total > data.perPage ? (
        <ListPager
          className="mt-3"
          page={page}
          lastPage={Math.ceil(data.total / data.perPage)}
          total={data.total}
          onPage={setPage}
        />
      ) : null}
    </div>
  );
}
