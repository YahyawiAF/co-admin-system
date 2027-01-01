"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ChevronRight, Loader2, MapPin } from "lucide-react";
import { toast } from "sonner";
import { format } from "date-fns";
import { PhoneScreen } from "@/components/admin/PhoneScreen";
import { Switch } from "@/components/ui/switch";
import { buildSlotPlan, sameSeat, suggestSeat, type PlanSeat, type SeatRef, type SlotTaken } from "@/lib/seat-plan";
import { SeatButton, SeatGroups, SeatLegend, SpaceBar } from "./SeatGrid";
import { useSeatPlan } from "./useSeatPlan";

const MAIN =
  "flex h-14 w-full items-center justify-center rounded-2xl bg-gradient-to-r from-indigo-600 to-violet-600 px-4 text-base font-extrabold text-white shadow-lg shadow-indigo-600/25 transition-[transform,opacity] duration-150 active:scale-[0.98] disabled:opacity-40 disabled:shadow-none motion-reduce:transition-none";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  /** Under the title: who it is for, or a warning */
  note?: ReactNode;
  /** « Mettre Sami à la place 7 » */
  action: (labels: string) => string;
  /** Where the person sits now */
  current?: SeatRef | null;
  /** Already chosen when it opens */
  value?: SeatRef[];
  /** Several places (groups) */
  multiple?: boolean;
  /** Their own fixed seat stays free for them */
  memberId?: string | null;
  /** The list of fixed seats can hold someone else today (abonnement screen) */
  allowTaken?: boolean;
  pending?: boolean;
  onConfirm: (seats: SeatRef[]) => void;
  /** Second action at the bottom (« Libérer la place ») */
  second?: ReactNode;
  /** Opens on this space */
  spaceId?: string | null;
  /** Only these spaces (a tarif can be limited to some) */
  onlySpaces?: string[];
  /** Exactly this many places (reservation for a group) */
  count?: number;
  /** A reservation slot: what is taken at that hour, instead of who sits here now */
  slot?: SlotTaken[];
};

/** The one phone screen to choose a seat: suggestion, spaces, big seats, one fixed button. */
export function SeatPickerScreen({
  open,
  onOpenChange,
  title,
  note,
  action,
  current,
  value,
  multiple = false,
  memberId,
  allowTaken = false,
  pending = false,
  onConfirm,
  second,
  spaceId: startSpace,
  onlySpaces,
  count,
  slot,
}: Props) {
  const today = useSeatPlan(open);
  const only = onlySpaces?.join();
  const plan = useMemo(() => {
    const all = slot ? buildSlotPlan(today.rooms, slot) : today.spaces;
    return { ...today, spaces: only ? all.filter((s) => only.split(",").includes(s.id)) : all };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the lists, not the query objects
  }, [today.spaces, today.rooms, today.loading, today.failed, slot, only]);
  const [spaceId, setSpaceId] = useState<string | null>(null);
  const [picked, setPicked] = useState<PlanSeat[]>([]);
  const [freeOnly, setFreeOnly] = useState(false);
  const ready = useRef(false);

  useEffect(() => {
    if (!open) {
      ready.current = false;
      setPicked([]);
      setFreeOnly(false);
      return;
    }
    if (ready.current || !plan.spaces.length) return;
    ready.current = true;
    const all = plan.spaces.flatMap((s) => s.seats);
    const chosen = (value ?? []).flatMap((v) => all.find((s) => sameSeat(s, v)) ?? []);
    setPicked(chosen);
    setSpaceId(
      chosen[0]?.spaceId ??
        current?.spaceId ??
        plan.spaces.find((s) => s.id === startSpace)?.id ??
        (plan.spaces.find((s) => s.free > 0) ?? plan.spaces[0]).id,
    );
  }, [open, plan.spaces, value, current, startSpace]);

  const space = plan.spaces.find((s) => s.id === spaceId) ?? plan.spaces[0] ?? null;
  const suggestion = useMemo(() => suggestSeat(plan.spaces, space?.id), [plan.spaces, space?.id]);
  const mine = (s: PlanSeat) => !!memberId && s.memberId === memberId;
  /** Someone holds it right now: the server refuses it too */
  const blocked = (s: PlanSeat) => !allowTaken && (slot ? s.state !== "free" : !!s.booking && !mine(s));

  // Given to someone else while this screen was open: never confirm a seat that is gone
  const live = picked.map((p) => space?.seats.find((s) => s.key === p.key) ?? p);
  const gone = live.find(blocked);
  useEffect(() => {
    if (!gone || pending) return;
    toast.error(`Place ${gone.label} vient d’être prise`);
    setPicked((list) => list.filter((s) => s.key !== gone.key));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gone?.key]);

  const tap = (seat: PlanSeat) => {
    if (pending) return;
    if (sameSeat(seat, current)) return toast.message("C’est déjà sa place");
    if (blocked(seat)) return toast.error(`Place ${seat.label} prise${seat.who ? ` · ${seat.who}` : ""}`);
    const on = picked.some((p) => p.key === seat.key);
    // The places of one group stay in one space, like on the computer
    if (multiple)
      setPicked(
        on
          ? picked.filter((p) => p.key !== seat.key)
          : [...picked.filter((p) => p.spaceId === seat.spaceId), seat].slice(count ? -count : 0),
      );
    else setPicked(on ? [] : [seat]);
  };
  const confirm = (seats: PlanSeat[]) => {
    if (!seats.length || pending) return;
    onConfirm(seats.map(({ label, spaceId }) => ({ label, spaceId })));
  };
  const enough = count ? picked.length === count : picked.length > 0;
  const warning = live.find((s) => s.state === "reserved" || (s.state === "abonnement" && !mine(s)));

  return (
    <PhoneScreen
      wide
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      footer={
        <div className="space-y-2">
          {warning ? (
            <p role="status" className="rounded-xl bg-sky-50 px-3 py-2 text-sm font-semibold text-sky-900 dark:bg-sky-950 dark:text-sky-100">
              {warning.state === "reserved"
                ? `Réservée${warning.reservedAt ? ` à ${format(new Date(warning.reservedAt), "HH:mm")}` : ""}${warning.who ? ` par ${warning.who}` : ""}`
                : `Place d’abonné${warning.who ? ` : ${warning.who}` : ""}`}
            </p>
          ) : null}
          <button type="button" className={MAIN} disabled={!enough || pending} onClick={() => confirm(live)}>
            {pending ? (
              <Loader2 className="h-5 w-5 animate-spin" />
            ) : (
              <span className="truncate">{enough ? action(picked.map((p) => p.label).join(", ")) : count && count > 1 ? `Choisis ${count} places (${picked.length}/${count})` : "Choisis une place"}</span>
            )}
          </button>
          {second}
        </div>
      }
    >
      <div className="space-y-4">
        {note ? <div className="text-[15px] font-semibold text-muted-foreground">{note}</div> : null}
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
        {space ? (
          <>
            {suggestion && !multiple ? (
              <button
                type="button"
                disabled={pending}
                onClick={() => confirm([suggestion])}
                className="flex min-h-[64px] w-full items-center gap-3 rounded-[20px] bg-emerald-600 px-4 text-left text-white shadow-md transition-transform duration-150 active:scale-[0.98] disabled:opacity-60 motion-reduce:transition-none"
              >
                <MapPin className="h-6 w-6 shrink-0" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-lg font-black leading-tight">Place {suggestion.label}</span>
                  <span className="block truncate text-[13px] font-semibold">
                    Proposée · {[suggestion.spaceName, suggestion.tableName].filter(Boolean).join(" · ")}
                  </span>
                </span>
                <ChevronRight className="h-6 w-6 shrink-0" />
              </button>
            ) : null}
            <SpaceBar
              spaces={plan.spaces}
              value={space.id}
              onChange={setSpaceId}
              count={(s) => `${s.free} libre${s.free > 1 ? "s" : ""}`}
            />
            <label className="flex min-h-[44px] items-center justify-between text-[15px] font-bold">
              Libres seulement
              <Switch checked={freeOnly} onCheckedChange={setFreeOnly} />
            </label>
            <SeatGroups
              space={space}
              show={freeOnly ? (s) => s.state === "free" || live.some((p) => p.key === s.key) : undefined}
              empty={freeOnly ? "Aucune place libre ici" : "Aucune place ici"}
              render={(s) => (
                <SeatButton
                  key={s.key}
                  seat={s}
                  selected={picked.some((p) => p.key === s.key)}
                  current={sameSeat(s, current)}
                  onTap={tap}
                />
              )}
            />
            {freeOnly ? null : <SeatLegend />}
          </>
        ) : plan.loading || plan.failed ? null : (
          <p className="py-10 text-center text-base font-semibold text-muted-foreground">Aucun plan de places</p>
        )}
      </div>
    </PhoneScreen>
  );
}

/** In a form: shows the chosen place and opens the picker. */
export function SeatField({
  labels,
  onOpen,
  empty = "Choisir une place",
}: {
  labels: string[];
  onOpen: () => void;
  empty?: string;
}) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex min-h-[60px] w-full items-center gap-3 rounded-2xl border-2 border-indigo-200 bg-card px-4 text-left transition-colors duration-150 active:bg-indigo-50 dark:border-indigo-900"
    >
      <MapPin className="h-6 w-6 shrink-0 text-indigo-600" />
      <span className="min-w-0 flex-1 truncate text-base font-extrabold">
        {labels.length ? `Place${labels.length > 1 ? "s" : ""} ${labels.join(", ")}` : empty}
      </span>
      <span className="shrink-0 text-sm font-bold text-indigo-700 dark:text-indigo-300">{labels.length ? "Changer" : ""}</span>
      <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground" />
    </button>
  );
}
