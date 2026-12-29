"use client";

import { useEffect, useState } from "react";
import { Check } from "lucide-react";
import { QuestSheet } from "@/components/visitor/quest/QuestSheet";
import { useHouseRules } from "@/components/visitor/HouseRules";
import { usePopupSettings } from "@/lib/hooks/use-popups";
import { useModalFree } from "@/lib/modal-gate";
import { exploreKeepsQuiet, statusIsFresh } from "@/lib/popups";
import { markExplore, readExplore } from "@/lib/visitorCache";
import { cn } from "@/lib/utils";

const PRESS =
  "transition-[transform,background-color] duration-150 active:scale-[0.98] motion-reduce:transition-none";
const YES =
  "v-glow relative flex w-full items-center justify-center gap-2.5 overflow-hidden rounded-full bg-gradient-to-r from-indigo-600 to-violet-600 font-extrabold text-white";

/**
 * « Tu es arrivé ? » when the app opens. It only asks: the check-in starts on the
 * member's tap (`onYes`), never by itself, and it is not asked again after a refusal.
 */
export function ArrivalSheet({
  slug,
  memberId,
  firstName,
  canAsk,
  onSpaceWifi,
  checkedAt,
  onYes,
}: {
  slug: string;
  memberId: string;
  firstName?: string | null;
  /** Confirmed by the server: no session, no request; and no check-in tried or running here */
  canAsk: boolean;
  onSpaceWifi: boolean;
  /** When the server gave this answer */
  checkedAt?: number;
  onYes: () => void;
}) {
  const { settled: rulesSettled } = useHouseRules();
  const { settings, settled } = usePopupSettings(memberId);
  const [open, setOpen] = useState(false);
  /** Which question: kept while the sheet is open, even if the phone changes network */
  const [here, setHere] = useState(false);

  const fresh = () => statusIsFresh(checkedAt, Date.now());
  const free = useModalFree(
    canAsk &&
      !open &&
      rulesSettled &&
      settled &&
      settings.arrival &&
      fresh() &&
      !exploreKeepsQuiet(readExplore(slug, memberId), onSpaceWifi, Date.now())
  );
  useEffect(() => {
    if (!free || !fresh()) return;
    setHere(onSpaceWifi);
    setOpen(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- opens once, on the answer of that moment
  }, [free, checkedAt]);

  // Checked in meanwhile (reception, another phone): nothing left to ask
  useEffect(() => {
    if (!canAsk) setOpen(false);
  }, [canAsk]);

  const yes = () => {
    if (!open) return;
    setOpen(false);
    onYes();
  };
  const explore = () => {
    if (!open) return;
    markExplore(slug, memberId, { at: Date.now(), away: !onSpaceWifi });
    setOpen(false);
  };

  const shine = (
    <span
      aria-hidden
      className="v-shine absolute inset-y-0 left-0 w-1/3 bg-gradient-to-r from-white/0 via-white/35 to-white/0"
    />
  );

  return (
    <QuestSheet
      open={open}
      onOpenChange={(o) => !o && explore()}
      tone="violet"
      eyebrow={`Salut${firstName ? ` ${firstName}` : ""} 👋`}
      title={here ? "Tu es arrivé ?" : "Tu es où ?"}
    >
      {here ? (
        <div className="v-rise space-y-2 pb-1 pt-1 [animation-duration:.3s]">
          <button type="button" onClick={yes} className={cn(YES, PRESS, "h-16 text-lg")}>
            {shine}
            <span className="relative flex h-9 w-9 items-center justify-center rounded-full bg-white text-indigo-600">
              <Check className="h-5 w-5" strokeWidth={3} />
            </span>
            <span className="relative">Oui, je pointe</span>
          </button>
          <button
            type="button"
            onClick={explore}
            className={cn(
              PRESS,
              "h-12 w-full rounded-full text-[15px] font-semibold text-slate-600 hover:bg-slate-100"
            )}
          >
            Non, j&apos;explore
          </button>
        </div>
      ) : (
        <div className="v-rise space-y-3 pb-1 pt-1 [animation-duration:.3s]">
          <button
            type="button"
            onClick={yes}
            className={cn(YES, PRESS, "h-[72px] rounded-3xl text-lg")}
          >
            {shine}
            <span aria-hidden className="relative text-2xl">📍</span>
            <span className="relative">Je suis à Collabora</span>
          </button>
          <button
            type="button"
            onClick={explore}
            className={cn(
              PRESS,
              "flex h-[72px] w-full items-center justify-center gap-2.5 rounded-3xl bg-white text-lg font-bold text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50"
            )}
          >
            <span aria-hidden className="text-2xl">👀</span>
            J&apos;explore l&apos;app
          </button>
        </div>
      )}
    </QuestSheet>
  );
}
