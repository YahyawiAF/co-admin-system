"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Switch } from "@/components/ui/switch";
import { ListPager } from "@/components/ui/list-pager";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { staffShiftsApi, type StaffShiftBoardRow } from "@/lib/api/resources";
import { CaisseHistory, CaisseTill } from "@/components/admin/CaisseHandover";
import { CountsToAnswer } from "@/components/admin/CaisseCountReview";
import { formatHm } from "@/components/admin/StaffCaisse";
import { cn } from "@/lib/utils";

const TABS = [
  { id: "today", label: "Aujourd'hui" },
  { id: "week", label: "Semaine" },
  { id: "pay", label: "À payer", money: true },
  { id: "rate", label: "Tarifs", money: true },
] as const;
type Tab = (typeof TABS)[number]["id"];

/** Display order Mon→Sun; values are JS weekdays (0 = Sunday). */
const DAYS = [
  { d: 1, l: "L" },
  { d: 2, l: "M" },
  { d: 3, l: "M" },
  { d: 4, l: "J" },
  { d: 5, l: "V" },
  { d: 6, l: "S" },
  { d: 0, l: "D" },
];
const SOURCES = [
  { id: "CAISSE", label: "💵 Caisse" },
  { id: "COFFRE", label: "🔐 Coffre" },
  { id: "AUTRE", label: "🏦 Autre" },
];
const GRAD = "bg-gradient-to-br from-indigo-600 to-violet-600 text-white";
const hhmm = (d: string | Date) =>
  new Date(d).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
const errMsg = (e: unknown) =>
  (e as { response?: { data?: { message?: string } } })?.response?.data?.message ||
  (e instanceof Error ? e.message : "Erreur");
const pay = (r: StaffShiftBoardRow, min: number) =>
  r.payMode === "SHIFT" ? r.payRate ?? 0 : Math.round(((r.payRate ?? 0) * min) / 60 * 100) / 100;

/** Équipe › shifts: daily access, live hours, end confirmation, pay → Dépenses (owner, 22 Dec 2026). */
export function StaffShifts() {
  const qc = useQueryClient();
  const [tab, setTab] = useState<Tab>("today");
  const [page, setPage] = useState(1);
  const [ending, setEnding] = useState<StaffShiftBoardRow | null>(null);
  const [paying, setPaying] = useState<StaffShiftBoardRow | null>(null);

  const { data } = useQuery({
    queryKey: ["staff-shifts-board"],
    queryFn: () => staffShiftsApi.board(),
    refetchInterval: 60_000,
  });
  const list = useQuery({
    queryKey: ["staff-shifts-list", page],
    queryFn: () => staffShiftsApi.list(page),
    enabled: tab === "pay",
  });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["staff-shifts-board"] });
    void qc.invalidateQueries({ queryKey: ["staff-shifts-list"] });
  };
  const run = useMutation({
    mutationFn: (fn: () => Promise<unknown>) => fn(),
    onSuccess: refresh,
    onError: (e) => toast.error(errMsg(e)),
  });

  const money = !!data?.money;
  const staff = data?.staff ?? [];
  if (!data || !staff.length) return null;
  const tabs = TABS.filter((t) => money || !("money" in t));

  return (
    <section className="space-y-3">
      <div
        className="grid gap-1 rounded-xl bg-muted p-1 text-sm font-semibold"
        style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))` }}
      >
        {tabs.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={cn(
              "rounded-lg py-2.5 transition-colors duration-200",
              tab === t.id ? `${GRAD} shadow` : "text-muted-foreground"
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === "today" ? (
        <>
        <CountsToAnswer />
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {staff.map((r, i) => (
            <TodayCard
              key={r.userId}
              r={r}
              i={i}
              money={money}
              busy={run.isPending}
              onEnd={() => setEnding(r)}
              onToday={(open) => run.mutate(() => staffShiftsApi.today(r.userId, open))}
              caisseTaken={data.caisseTaken}
            />
          ))}
        </div>
        <CaisseHistory />
        </>
      ) : null}

      {tab === "week" ? (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {staff.map((r, i) => (
            <div key={r.userId} className="staff-row-in rounded-2xl border bg-card p-4" style={{ animationDelay: `${i * 40}ms` }}>
              <p className="font-bold">{r.fullname}</p>
              <div className="mt-3 grid grid-cols-7 gap-1.5">
                {DAYS.map(({ d, l }) => {
                  const on = r.workDays.includes(d);
                  return (
                    <button
                      key={d}
                      disabled={run.isPending}
                      onClick={() =>
                        run.mutate(() =>
                          staffShiftsApi.schedule(
                            r.userId,
                            on ? r.workDays.filter((x) => x !== d) : [...r.workDays, d]
                          )
                        )
                      }
                      className={cn(
                        "rounded-xl py-3 text-sm font-bold transition-colors duration-200",
                        on ? GRAD : "bg-muted text-muted-foreground"
                      )}
                    >
                      {l}
                    </button>
                  );
                })}
              </div>
              <label className="mt-3 flex items-center justify-between gap-3 border-t pt-3">
                <span>
                  <span className="block text-sm font-semibold">Commence sans attendre</span>
                  <span className="block text-xs text-muted-foreground">Tous les jours · tu acceptes ou fermes</span>
                </span>
                <Switch
                  checked={r.freeStart}
                  disabled={run.isPending}
                  onCheckedChange={(on) => run.mutate(() => staffShiftsApi.freeStart(r.userId, on))}
                />
              </label>
            </div>
          ))}
        </div>
      ) : null}

      {tab === "pay" && money ? (
        <div className="space-y-3">
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {staff.map((r, i) => (
              <div key={r.userId} className="staff-row-in rounded-2xl border bg-card p-4" style={{ animationDelay: `${i * 40}ms` }}>
                <p className="font-bold">{r.fullname}</p>
                <p className="mt-1 text-3xl font-black">{r.unpaid?.amount ?? 0} DT</p>
                <p className="text-sm text-muted-foreground">
                  {r.unpaid?.count ?? 0} shifts · {formatHm(r.unpaid?.minutes ?? 0)}
                </p>
                <button
                  disabled={!r.unpaid?.count}
                  onClick={() => setPaying(r)}
                  className="mt-4 w-full rounded-xl bg-emerald-600 py-3.5 text-lg font-bold text-white transition-opacity duration-200 disabled:bg-muted disabled:text-muted-foreground"
                >
                  💸 Payer
                </button>
              </div>
            ))}
          </div>
          <div className="rounded-2xl border bg-card p-4">
            <p className="mb-2 font-semibold">Shifts</p>
            <div className="divide-y text-sm">
              {(list.data?.data ?? []).map((s) => (
                <div key={s.id} className="flex items-center gap-3 py-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold">
                      {s.fullname} ·{" "}
                      {new Date(s.startedAt).toLocaleDateString("fr-FR", { weekday: "short", day: "numeric" })}
                    </p>
                    <p className="text-muted-foreground">
                      {hhmm(s.startedAt)} → {s.endedAt ? hhmm(s.endedAt) : "en cours"} · {formatHm(s.minutes)}
                      {s.autoEnded ? (
                        <span className="ml-1 rounded bg-amber-100 px-1.5 text-xs text-amber-800">
                          ⚠︎ arrêt auto à la fermeture
                        </span>
                      ) : null}
                    </p>
                  </div>
                  {s.amount != null ? <b>{s.amount} DT</b> : null}
                  <span
                    className={cn(
                      "rounded-full px-2 py-0.5 text-xs font-semibold",
                      s.paid ? "bg-emerald-50 text-emerald-700" : "bg-muted text-muted-foreground"
                    )}
                  >
                    {s.paid ? "Payé" : s.endedAt ? "À payer" : "En cours"}
                  </span>
                </div>
              ))}
            </div>
            {list.data && list.data.total > list.data.perPage ? (
              <ListPager
                className="mt-3"
                page={page}
                lastPage={Math.ceil(list.data.total / list.data.perPage)}
                total={list.data.total}
                onPage={setPage}
              />
            ) : null}
          </div>
        </div>
      ) : null}

      {tab === "rate" && money ? (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {staff.map((r) => (
            <RateCard
              key={r.userId}
              r={r}
              busy={run.isPending}
              onSave={(mode, rate) => run.mutate(() => staffShiftsApi.payRate(r.userId, mode, rate))}
            />
          ))}
        </div>
      ) : null}

      <EndSheet
        r={ending}
        money={money}
        onClose={() => setEnding(null)}
        onConfirm={(endedAt) =>
          run.mutate(() => staffShiftsApi.end(ending!.shift!.id, endedAt), {
            onSuccess: () => setEnding(null),
          })
        }
        busy={run.isPending}
      />
      <PaySheet
        r={paying}
        onClose={() => setPaying(null)}
        busy={run.isPending}
        onPay={(source) =>
          run.mutate(() => staffShiftsApi.pay(paying!.userId, source), {
            onSuccess: () => {
              toast.success("Ajouté dans Dépenses › Salaires");
              void qc.invalidateQueries({ queryKey: ["expenses"] });
              setPaying(null);
            },
          })
        }
      />
    </section>
  );
}

function TodayCard({
  r,
  i,
  money,
  busy,
  onEnd,
  onToday,
  caisseTaken,
}: {
  r: StaffShiftBoardRow;
  i: number;
  money: boolean;
  busy: boolean;
  onEnd: () => void;
  onToday: (open: boolean | null) => void;
  caisseTaken: boolean;
}) {
  const s = r.shift;
  const running = !!s && !s.endedAt;
  return (
    <div
      className={cn("staff-row-in rounded-2xl border bg-card p-4", !r.openToday && "border-dashed")}
      style={{ animationDelay: `${i * 40}ms` }}
    >
      <div className="flex items-center justify-between gap-2">
        <p className="text-lg font-bold">{r.fullname}</p>
        <span
          className={cn(
            "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold",
            running ? "bg-emerald-50 text-emerald-700" : r.openToday ? "bg-indigo-50 text-indigo-700" : "bg-muted text-muted-foreground"
          )}
        >
          {running ? <span className="h-2 w-2 rounded-full bg-emerald-500 motion-safe:animate-pulse" /> : null}
          {running ? "En shift" : s ? "✓ Terminé" : r.openToday ? "🔓 Ouvert · pas arrivé" : "🔒 Fermé aujourd'hui"}
        </span>
      </div>
      {s ? (
        <>
          <p className="mt-2 text-4xl font-black">{formatHm(s.minutes)}</p>
          <p className="text-sm text-muted-foreground">
            {hhmm(s.startedAt)} → {s.endedAt ? hhmm(s.endedAt) : "…"}
            {money && s.amount != null ? (
              <>
                {" · "}
                <b className="text-foreground">{s.amount} DT</b>
              </>
            ) : null}
          </p>
        </>
      ) : null}
      <CaisseTill r={r} taken={caisseTaken} />
      {running ? (
        <button
          onClick={onEnd}
          className={`${GRAD} mt-4 w-full rounded-xl py-3.5 text-lg font-bold transition-transform duration-150 active:scale-[0.98]`}
        >
          ⏹ Terminer le shift
        </button>
      ) : r.openToday ? (
        <button
          disabled={busy}
          onClick={() => onToday(false)}
          className="mt-4 w-full rounded-xl bg-muted py-3 font-semibold text-muted-foreground transition-colors duration-200"
        >
          🔒 Fermer aujourd&apos;hui
        </button>
      ) : (
        <button
          disabled={busy}
          onClick={() => onToday(true)}
          className="mt-4 w-full rounded-xl bg-emerald-600 py-3.5 text-lg font-bold text-white transition-colors duration-200"
        >
          🔓 Ouvrir aujourd&apos;hui
        </button>
      )}
    </div>
  );
}

function EndSheet({
  r,
  money,
  busy,
  onClose,
  onConfirm,
}: {
  r: StaffShiftBoardRow | null;
  money: boolean;
  busy: boolean;
  onClose: () => void;
  onConfirm: (endedAt?: string) => void;
}) {
  const [back, setBack] = useState(0);
  const s = r?.shift;
  const min = s ? Math.max(0, s.minutes - back) : 0;
  return (
    <Sheet open={!!s} onOpenChange={(o) => { if (!o) { setBack(0); onClose(); } }}>
      <SheetContent side="bottom" className="mx-auto max-w-lg rounded-t-3xl">
        {r && s ? (
          <div className="space-y-4">
            <SheetHeader>
              <SheetTitle className="text-left text-sm font-normal text-muted-foreground">
                {r.fullname} · depuis {hhmm(s.startedAt)}
              </SheetTitle>
            </SheetHeader>
            <div>
              <p className="text-5xl font-black">{formatHm(min)}</p>
              {money ? (
                <p className="text-lg font-semibold text-indigo-700">
                  {pay(r, min)} DT{" "}
                  <span className="text-sm font-normal text-muted-foreground">
                    {r.payMode === "SHIFT" ? "shift fixe" : `${r.payRate} DT/h`}
                  </span>
                </p>
              ) : null}
            </div>
            <div className="grid grid-cols-4 gap-2">
              {[
                ["Maintenant", 0],
                ["−15 min", 15],
                ["−30 min", 30],
                ["−1 h", 60],
              ].map(([l, b]) => (
                <button
                  key={l}
                  onClick={() => setBack(b as number)}
                  className={cn(
                    "rounded-xl py-3 text-sm font-semibold transition-colors duration-200",
                    back === b ? GRAD : "bg-muted"
                  )}
                >
                  {l}
                </button>
              ))}
            </div>
            <button
              disabled={busy}
              onClick={() =>
                onConfirm(back ? new Date(Date.now() - back * 60_000).toISOString() : undefined)
              }
              className={`${GRAD} w-full rounded-xl py-4 text-lg font-bold disabled:opacity-60`}
            >
              ✓ Confirmer
            </button>
          </div>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

function PaySheet({
  r,
  busy,
  onClose,
  onPay,
}: {
  r: StaffShiftBoardRow | null;
  busy: boolean;
  onClose: () => void;
  onPay: (source: string) => void;
}) {
  const [source, setSource] = useState("CAISSE");
  const u = r?.unpaid;
  return (
    <Sheet open={!!r} onOpenChange={(o) => !o && onClose()}>
      <SheetContent side="bottom" className="mx-auto max-w-lg rounded-t-3xl">
        {r && u ? (
          <div className="space-y-4">
            <SheetHeader>
              <SheetTitle className="text-left text-sm font-normal text-muted-foreground">
                Payer {r.fullname} · {u.count} shifts
              </SheetTitle>
            </SheetHeader>
            <p className="text-5xl font-black">{u.amount} DT</p>
            <div>
              <p className="mb-1 text-sm font-semibold">L&apos;argent sort de</p>
              <div className="grid grid-cols-3 gap-2">
                {SOURCES.map((s) => (
                  <button
                    key={s.id}
                    onClick={() => setSource(s.id)}
                    className={cn(
                      "rounded-xl py-3 text-sm font-semibold transition-colors duration-200",
                      source === s.id ? GRAD : "bg-muted"
                    )}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            </div>
            <p className="rounded-xl bg-violet-50 p-3 text-sm text-violet-800">
              👥 Dépenses › <b>Salaires</b>
            </p>
            <button
              disabled={busy}
              onClick={() => onPay(source)}
              className="w-full rounded-xl bg-emerald-600 py-4 text-lg font-bold text-white disabled:opacity-60"
            >
              ✓ Payé {u.amount} DT
            </button>
          </div>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

function RateCard({
  r,
  busy,
  onSave,
}: {
  r: StaffShiftBoardRow;
  busy: boolean;
  onSave: (mode: "HOUR" | "SHIFT", rate: number) => void;
}) {
  const mode = r.payMode ?? "HOUR";
  const rate = r.payRate ?? 0;
  const step = mode === "HOUR" ? 0.5 : 1;
  return (
    <div className="rounded-2xl border bg-card p-4">
      <p className="font-bold">{r.fullname}</p>
      <div className="mt-3 grid grid-cols-2 gap-1 rounded-xl bg-muted p-1 text-sm font-semibold">
        {(["HOUR", "SHIFT"] as const).map((m) => (
          <button
            key={m}
            disabled={busy}
            onClick={() => m !== mode && onSave(m, rate)}
            className={cn(
              "rounded-lg py-2.5 transition-colors duration-200",
              mode === m ? "bg-card shadow" : "text-muted-foreground"
            )}
          >
            {m === "HOUR" ? "Par heure" : "Par shift"}
          </button>
        ))}
      </div>
      <div className="mt-3 flex items-center gap-2">
        <button
          disabled={busy || rate <= 0}
          onClick={() => onSave(mode, Math.max(0, rate - step))}
          className="h-14 w-14 rounded-xl bg-muted text-2xl font-bold transition-transform duration-150 active:scale-95"
        >
          −
        </button>
        <p className="flex-1 text-center text-3xl font-black">
          {rate} DT
          <span className="text-base font-semibold text-muted-foreground">{mode === "HOUR" ? " / h" : " / shift"}</span>
        </p>
        <button
          disabled={busy}
          onClick={() => onSave(mode, rate + step)}
          className="h-14 w-14 rounded-xl bg-muted text-2xl font-bold transition-transform duration-150 active:scale-95"
        >
          +
        </button>
      </div>
    </div>
  );
}
