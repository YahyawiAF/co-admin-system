"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { ArrowRightLeft, Eraser, Loader2, LogOut, MapPin, UserRound } from "lucide-react";
import { toast } from "sonner";
import { AssignSeatDialog } from "@/components/admin/AssignSeatDialog";
import { AppMark, MemberTag } from "@/components/admin/MemberTag";
import { PhoneScreen } from "@/components/admin/PhoneScreen";
import { subscriptionSummaryLine } from "@/components/admin/SubscriptionMemberPanel";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { abonnementsApi, bookingApi, facilityApi, mobileApi, opsEventsApi } from "@/lib/api/resources";
import { BOOKING_EVENT_KEY } from "@/lib/facility-spaces";
import { expectedEndMs, groupOf, isActiveVisit, memberOf, priceOf, visitorLabel } from "@/lib/journal-utils";
import { shortLabel } from "@/lib/member-label";
import { queryKeys } from "@/lib/query-client";
import { timeLeft, type PlanSeat, type SeatRef } from "@/lib/seat-plan";
import { activeSubByMember, asAbonnementList, subscriptionForSeat } from "@/lib/subscription-utils";
import type { Journal } from "@/lib/types";
import { cn } from "@/lib/utils";
import { ClearSpaceDialog } from "./ClearSpaceDialog";
import { SeatButton, SeatGroups, SeatLegend, SpaceBar } from "./SeatGrid";
import { SeatPickerScreen } from "./SeatPickerScreen";
import { SeatTodayHistory } from "./SeatTodayHistory";
import { useSeatPlan } from "./useSeatPlan";

const WHO = [
  ["all", "Tous"],
  ["sub", "Abonnés"],
  ["visitor", "Visiteurs"],
] as const;
type Who = (typeof WHO)[number][0];

const ACTION =
  "flex h-14 w-full items-center justify-center gap-2 rounded-2xl text-base font-extrabold transition-[transform,opacity] duration-150 active:scale-[0.98] disabled:opacity-50 motion-reduce:transition-none";

/** « Places » on a phone: who is where; tap someone to move them or free the seat. */
export function SeatBoardPhone({
  open,
  onOpenChange,
  date,
  focusSeatLabel,
  focusSpaceId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  date?: Date;
  focusSeatLabel?: string | null;
  focusSpaceId?: string | null;
}) {
  const qc = useQueryClient();
  const today = useMemo(() => date ?? new Date(), [date]);
  const plan = useSeatPlan(open, today);
  const [spaceId, setSpaceId] = useState<string | null>(null);
  const [who, setWho] = useState<Who>("all");
  const [freeOnly, setFreeOnly] = useState(false);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [moving, setMoving] = useState<PlanSeat | null>(null);
  const [placing, setPlacing] = useState<Journal | null>(null);
  const [clearing, setClearing] = useState(false);

  const { data: occupancy } = useQuery({
    queryKey: ["facility-occupancy"],
    queryFn: () => facilityApi.occupancy(),
    enabled: open,
    refetchInterval: open ? 15_000 : false,
  });
  const { data: abosRaw } = useQuery({
    queryKey: queryKeys.abonnements,
    queryFn: () => abonnementsApi.list(),
    enabled: open,
    retry: false,
  });
  const { data: history } = useQuery({
    queryKey: queryKeys.seatHistory(today),
    queryFn: () => opsEventsApi.seatHistory(today),
    enabled: open && !!openKey,
  });

  const seats = plan.spaces.flatMap((s) => s.seats);
  const space = plan.spaces.find((s) => s.id === spaceId) ?? plan.spaces[0] ?? null;
  const shown = openKey ? (seats.find((s) => s.key === openKey) ?? null) : null;

  // Opened from a place in the Journal: go straight to it
  const focused = useRef<string | null>(null);
  useEffect(() => {
    if (!open) {
      focused.current = null;
      setOpenKey(null);
      return;
    }
    if (!focusSeatLabel || !seats.length || focused.current === focusSeatLabel) return;
    focused.current = focusSeatLabel;
    const same = seats.filter((s) => s.label === focusSeatLabel);
    const seat = same.find((s) => s.spaceId === focusSpaceId) ?? same.find((s) => s.journal) ?? same[0];
    if (!seat) return;
    setSpaceId(seat.spaceId);
    setOpenKey(seat.key);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per opening
  }, [open, focusSeatLabel, focusSpaceId, seats.length]);

  const seated = new Set(seats.map((s) => s.journal?.id).filter(Boolean));
  const seatedMembers = new Set(seats.filter((s) => s.booking?.memberId).map((s) => s.booking!.memberId));
  const here = plan.journals.filter((j) => isActiveVisit(j));
  const without = here.filter((j) => j.memberID && !seatedMembers.has(j.memberID) && !seated.has(j.id));
  const guests = here.filter((j) => !j.memberID && !seated.has(j.id)).length;

  const refresh = () => {
    for (const key of ["bookings", "facility-occupancy", "journal", "seat-history"]) void qc.invalidateQueries({ queryKey: [key] });
  };
  const move = useMutation({
    mutationFn: ({ from, to }: { from: PlanSeat; to: SeatRef }) =>
      mobileApi.moveSeat({
        memberId: from.booking?.memberId ?? from.journal?.memberID ?? undefined,
        fromSeatLabel: from.label,
        fromSpaceId: from.spaceId,
        toSeatLabel: to.label,
        toSpaceId: to.spaceId,
      }),
    onSuccess: (_r, { to }) => {
      toast.success(`Place ${to.label}`);
      setMoving(null);
      setOpenKey(null);
      setSpaceId(to.spaceId);
      refresh();
    },
    onError: (e: Error) => {
      toast.error(e.message);
      refresh();
    },
  });
  const free = useMutation({
    mutationFn: (seat: PlanSeat) => bookingApi.remove(seat.booking!.id),
    onSuccess: (_r, seat) => {
      toast.success(`Place ${seat.label} libre`);
      setOpenKey(null);
      refresh();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const abos = asAbonnementList(abosRaw);
  const byMember = activeSubByMember(abos);
  const fits = (s: PlanSeat) =>
    who === "all" || (s.state !== "free" && (who === "sub" ? s.isSubscriber : !s.isSubscriber));
  const clearable = space ? seats.filter((s) => s.spaceId === space.id && s.booking && !s.booking.isPermanent).length : 0;
  const title = occupancy
    ? `Places · ${occupancy.normalOccupied}/${occupancy.normalCapacity}${occupancy.overflowOccupied ? ` +${occupancy.overflowOccupied}` : ""}`
    : "Places";

  return (
    <PhoneScreen wide open={open} onOpenChange={onOpenChange} title={title}>
      <div className="space-y-4">
        {plan.failed ? (
          <button
            type="button"
            onClick={() => void plan.refetch()}
            className="w-full rounded-2xl bg-rose-50 p-4 text-base font-bold text-rose-800 dark:bg-rose-950 dark:text-rose-100"
          >
            Pas de réseau. Réessayer
          </button>
        ) : null}
        {plan.loading ? <Loader2 className="mx-auto my-16 h-7 w-7 animate-spin text-indigo-600" /> : null}

        {without.length ? (
          <section className="rounded-[20px] bg-amber-50 p-3 dark:bg-amber-950/40">
            <h3 className="mb-2 text-sm font-extrabold text-amber-950 dark:text-amber-100">Sans place ({without.length})</h3>
            <div className="grid grid-cols-2 gap-2">
              {without.map((j) => (
                <button
                  key={j.id}
                  type="button"
                  onClick={() => setPlacing(j)}
                  className="flex min-h-[52px] min-w-0 items-center gap-2 rounded-2xl bg-card px-3 text-left shadow-sm transition-transform duration-150 active:scale-95 motion-reduce:transition-none"
                >
                  <MapPin className="h-5 w-5 shrink-0 text-amber-700" />
                  <span className="min-w-0 truncate text-[15px] font-extrabold">{shortLabel(memberOf(j))}</span>
                </button>
              ))}
            </div>
          </section>
        ) : null}
        {guests ? (
          <p className="text-sm font-semibold text-muted-foreground">
            {guests} anonyme{guests > 1 ? "s" : ""} sans place : relie la personne dans le Journal d&apos;abord.
          </p>
        ) : null}

        {space ? (
          <>
            <SpaceBar spaces={plan.spaces} value={space.id} onChange={setSpaceId} count={(s) => `${s.total - s.free}/${s.total}`} />
            <div role="group" aria-label="Qui" className="grid grid-cols-3 gap-1 rounded-full bg-slate-200/70 p-1 dark:bg-muted">
              {WHO.map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={who === id}
                  onClick={() => {
                    setWho(id);
                    if (id !== "all") setFreeOnly(false);
                  }}
                  className={cn(
                    "h-11 rounded-full text-sm font-extrabold transition-colors duration-200 motion-reduce:transition-none",
                    who === id ? "bg-card text-indigo-700 shadow-sm dark:text-indigo-200" : "text-muted-foreground",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
            <label className="flex min-h-[44px] items-center justify-between text-[15px] font-bold">
              Libres seulement
              <Switch
                checked={freeOnly}
                onCheckedChange={(on) => {
                  setFreeOnly(on);
                  if (on) setWho("all");
                }}
              />
            </label>
            <SeatGroups
              space={space}
              show={freeOnly ? (s) => s.state === "free" : who === "all" ? undefined : fits}
              empty={freeOnly ? "Aucune place libre ici" : "Personne ici"}
              render={(s) => <SeatButton key={s.key} seat={s} onTap={() => setOpenKey(s.key)} />}
            />
            <SeatLegend />
            <button
              type="button"
              disabled={!clearable}
              onClick={() => setClearing(true)}
              className={cn(ACTION, "h-12 border-2 border-rose-200 text-[15px] text-rose-700 dark:border-rose-900 dark:text-rose-300")}
            >
              <Eraser className="h-5 w-5" />
              Libérer {space.name}
            </button>
            <ClearSpaceDialog open={clearing} onOpenChange={setClearing} spaceId={space.id} spaceName={space.name} count={clearable} />
          </>
        ) : plan.loading || plan.failed ? null : (
          <p className="py-10 text-center text-base font-semibold text-muted-foreground">Aucun plan de places</p>
        )}
      </div>

      <Sheet open={!!shown} onOpenChange={(o) => !o && setOpenKey(null)}>
        <SheetContent
          side="bottom"
          aria-describedby={undefined}
          className="max-h-[88dvh] overflow-y-auto rounded-t-[28px] px-4 pb-[calc(1rem+env(safe-area-inset-bottom))] pt-5 duration-300 data-[state=open]:duration-300 motion-reduce:animate-none"
        >
          {shown ? (
            <SeatDetail
              seat={shown}
              sub={
                (shown.journal?.memberID ? byMember.get(shown.journal.memberID) : null) ??
                subscriptionForSeat(abos, shown.label, shown.spaceId)
              }
              history={(history?.stays ?? []).filter((s) => s.seatId === shown.label && (!s.spaceId || s.spaceId === shown.spaceId))}
              busy={free.isPending || move.isPending}
              onMove={() => setMoving(shown)}
              onFree={() => free.mutate(shown)}
              waiting={without}
              onPlace={async (j) => {
                try {
                  await bookingApi.create({ eventKey: BOOKING_EVENT_KEY, seats: [shown.label], memberId: j.memberID!, spaceId: shown.spaceId });
                  toast.success(`${shortLabel(memberOf(j))} · Place ${shown.label}`);
                  setOpenKey(null);
                } catch (e) {
                  toast.error((e as Error).message);
                }
                refresh();
              }}
            />
          ) : null}
        </SheetContent>
      </Sheet>

      <SeatPickerScreen
        open={!!moving}
        onOpenChange={(o) => !o && setMoving(null)}
        title={moving?.fullName ?? "Déplacer"}
        note={moving ? `Place actuelle : ${moving.label}` : undefined}
        current={moving}
        memberId={moving?.booking?.memberId}
        action={(label) => `Déplacer ${moving?.who ?? ""} à la place ${label}`}
        pending={move.isPending}
        onConfirm={([to]) => moving && move.mutate({ from: moving, to })}
      />
      <AssignSeatDialog journal={placing} open={!!placing} onOpenChange={(o) => !o && setPlacing(null)} />
    </PhoneScreen>
  );
}

function SeatDetail({
  seat,
  sub,
  history,
  busy,
  onMove,
  onFree,
  waiting,
  onPlace,
}: {
  seat: PlanSeat;
  sub: Parameters<typeof subscriptionSummaryLine>[0];
  history: React.ComponentProps<typeof SeatTodayHistory>["stays"];
  busy: boolean;
  onMove: () => void;
  onFree: () => void;
  /** People here without a seat */
  waiting: Journal[];
  onPlace: (j: Journal) => void;
}) {
  const j = seat.journal;
  const price = j ? priceOf(j) : null;
  const end = j ? expectedEndMs(j) : null;
  const where = [`Place ${seat.label}`, seat.tableName, seat.spaceName].filter(Boolean).join(" · ");
  const facts: [string, string, string?][] = j
    ? [
        ["Arrivée", format(new Date(j.registredTime), "HH:mm")],
        [
          seat.overstay ? "Dépassé" : "Reste",
          timeLeft(seat.remaining) ?? "Sans limite",
          seat.overstay ? "text-rose-700 dark:text-rose-300" : undefined,
        ],
        ["Fin", end ? format(end, "HH:mm") : "Libre"],
        ["Pass", price?.name || "Auto"],
        ["Prix", `${j.payedAmount ?? price?.price ?? 0} DT`],
        ["Payé", j.isPayed ? "Oui" : "Non", j.isPayed ? "text-emerald-700 dark:text-emerald-300" : "text-rose-700 dark:text-rose-300"],
      ]
    : [];
  return (
    <div className="space-y-4">
      <div className="pr-10">
        <SheetTitle className="flex min-w-0 flex-wrap items-center gap-2 text-2xl font-black">
          {j?.memberID ? (
            <MemberTag person={memberOf(j)} memberId={j.memberID} canName />
          ) : (
            <span className="truncate">{j ? visitorLabel(j) : (seat.fullName ?? (seat.booking ? "Occupée" : "Libre"))}</span>
          )}
          {j?.viaApp ? <AppMark /> : null}
        </SheetTitle>
        <p className="mt-0.5 text-[15px] font-semibold text-muted-foreground">{where}</p>
        {j && groupOf(j)?.name ? <p className="text-[15px] font-semibold text-muted-foreground">Groupe {groupOf(j)!.name}</p> : null}
        {seat.state === "reserved" && seat.reservedAt ? (
          <p className="text-[15px] font-semibold text-sky-800 dark:text-sky-200">Réservée à {format(new Date(seat.reservedAt), "HH:mm")}</p>
        ) : null}
      </div>
      {facts.length ? (
        <dl className="grid grid-cols-3 gap-2">
          {facts.map(([k, v, tone]) => (
            <div key={k} className="min-w-0 rounded-2xl bg-muted px-3 py-2">
              <dt className="text-xs font-semibold text-muted-foreground">{k}</dt>
              <dd className={cn("truncate text-[15px] font-extrabold tabular-nums", tone)}>{v}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {sub && subscriptionSummaryLine(sub) ? (
        <p className="rounded-2xl bg-violet-50 px-3 py-2 text-sm font-semibold text-violet-900 dark:bg-violet-950 dark:text-violet-100">
          Abonnement : {subscriptionSummaryLine(sub)}
          {j ? "" : " · pas encore arrivé"}
        </p>
      ) : null}
      {j || (seat.booking && !seat.booking.isPermanent) ? (
        <div className="space-y-2">
          <button
            type="button"
            disabled={busy}
            onClick={onMove}
            className={cn(ACTION, "bg-gradient-to-r from-indigo-600 to-violet-600 text-white shadow-lg shadow-indigo-600/25")}
          >
            <ArrowRightLeft className="h-5 w-5" />
            Déplacer
          </button>
          {seat.booking ? (
            <button
              type="button"
              disabled={busy}
              onClick={onFree}
              className={cn(ACTION, "border-2 border-rose-200 text-rose-700 dark:border-rose-900 dark:text-rose-300")}
            >
              {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <LogOut className="h-5 w-5" />}
              Libérer la place
            </button>
          ) : null}
        </div>
      ) : !seat.booking && waiting.length ? (
        <div className="space-y-2">
          {waiting.slice(0, 4).map((w) => (
            <button
              key={w.id}
              type="button"
              onClick={() => onPlace(w)}
              className={cn(ACTION, "bg-gradient-to-r from-indigo-600 to-violet-600 text-white")}
            >
              <UserRound className="h-5 w-5" />
              Mettre {shortLabel(memberOf(w))} ici
            </button>
          ))}
        </div>
      ) : null}
      <SeatTodayHistory stays={history} occupied={!!j} excludeJournalId={j?.id} excludeMemberId={j?.memberID} />
    </div>
  );
}
