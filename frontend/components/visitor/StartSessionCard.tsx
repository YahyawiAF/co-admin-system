"use client";

import Link from "next/link";
import { useEffect } from "react";
import { Check, Crown, Loader2 } from "lucide-react";
import { useOrg } from "@/lib/org";
import { cn } from "@/lib/utils";
import { useMobileStatus } from "@/lib/hooks/use-mobile-status";
import { ScanQrPresence } from "@/components/visitor/ScanQrPresence";

const FACILITY_PHOTO =
  "https://images.unsplash.com/photo-1497366216548-37526070297c?auto=format&fit=crop&w=300&q=60";

/** "QR détecté" header: big check + welcome line. */
export function QrWelcome({
  facilityName,
  receptionAway,
}: {
  facilityName: string;
  receptionAway?: boolean;
}) {
  return (
    <div className="space-y-3">
      <div className="flex flex-col items-center pt-2 text-center">
        <span className="relative flex h-20 w-20 items-center justify-center">
          <span className="absolute inset-0 animate-ping rounded-full bg-indigo-100 [animation-iteration-count:2]" />
          <span className="absolute inset-1 rounded-full bg-indigo-50" />
          <span className="relative flex h-12 w-12 items-center justify-center rounded-full bg-indigo-600 text-white shadow-md">
            <Check className="h-6 w-6" strokeWidth={3} />
          </span>
        </span>
        <h1 className="mt-2 text-xl font-bold text-slate-900">
          Bienvenue à {facilityName}
        </h1>
        <p className="text-sm text-slate-500">Vous êtes au bon endroit 🎉</p>
      </div>
      <div className="flex items-center gap-3 rounded-3xl bg-white p-2.5 shadow-sm">
        <img
          src={FACILITY_PHOTO}
          alt=""
          className="h-14 w-16 shrink-0 rounded-2xl object-cover"
        />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-bold text-slate-900">
            {facilityName}
          </p>
          <p className="text-[11px] text-slate-500">
            {receptionAway ? "Accès libre — accueil absent" : "Géré par l’accueil"}
          </p>
        </div>
        <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
          Ouvert
        </span>
      </div>
    </div>
  );
}

type Props = {
  hasActiveSubscription: boolean;
  subscriptionName?: string | null;
  subscriptionHoursRemaining?: number | null;
  /** Period abonnement: hours left today (≤0 → counter on tiers). */
  dailyRemainingHours?: number | null;
  pending: boolean;
  error?: string | null;
  onStart: () => void;
};

/** "Mission du jour": the home hero — one glowing tap (or the QR) to check in, tarif auto. */
export function StartSessionCard({
  hasActiveSubscription,
  subscriptionName,
  subscriptionHoursRemaining,
  dailyRemainingHours,
  pending,
  error,
  onStart,
}: Props) {
  const { slug } = useOrg();
  const creditUsed =
    hasActiveSubscription &&
    dailyRemainingHours != null &&
    dailyRemainingHours <= 0;
  const usesPass = hasActiveSubscription && !creditUsed;
  const hoursLeft = dailyRemainingHours ?? subscriptionHoursRemaining;

  const line = usesPass
    ? hoursLeft != null
      ? `${Number(hoursLeft).toFixed(1)} h dispo aujourd’hui`
      : null
    : creditUsed
      ? "Crédit du jour fini · tarif auto"
      : null;

  return (
    <section className="v-rise relative overflow-hidden rounded-3xl bg-gradient-to-br from-indigo-700 via-indigo-600 to-violet-600 p-3.5 text-white shadow-[0_14px_28px_-14px_rgb(var(--indigo-600)/0.85)] [animation-delay:60ms]">
      <span aria-hidden className="v-twinkle absolute right-10 top-2.5 h-1 w-1 rounded-full bg-indigo-100" />
      <span aria-hidden className="v-twinkle absolute right-28 top-5 h-[3px] w-[3px] rounded-full bg-amber-200 [animation-delay:0.8s]" />
      <div className="flex items-center gap-1.5">
        <p className="flex-1 text-[11px] font-bold uppercase tracking-wide text-white/80">
          Mission du jour
        </p>
        {usesPass ? (
          <span className="inline-flex items-center gap-1 rounded-lg bg-white/15 px-2 py-0.5 text-[11px] font-extrabold">
            <Crown className="h-3 w-3" />
            {subscriptionName || "Abonnement"}
          </span>
        ) : (
          <span className="rounded-full bg-gradient-to-br from-amber-300 to-amber-500 px-2 py-0.5 text-[11px] font-black text-amber-950">
            +50 pts / DT
          </span>
        )}
      </div>
      {line ? <p className="mt-1 text-[13px] font-semibold text-white/85">{line}</p> : null}
      <div className="mt-3 flex items-center gap-2">
        <button
          type="button"
          disabled={pending}
          onClick={onStart}
          className="v-glow-light relative flex h-14 flex-1 items-center justify-center gap-2.5 overflow-hidden rounded-full bg-white text-base font-extrabold text-indigo-700 transition-transform duration-150 active:scale-[0.98] disabled:opacity-80 motion-reduce:transition-none"
        >
          <span
            aria-hidden
            className="v-shine absolute inset-y-0 left-0 w-1/3 bg-gradient-to-r from-violet-500/0 via-violet-500/20 to-violet-500/0"
          />
          <span className="relative flex h-8 w-8 items-center justify-center rounded-full bg-gradient-to-br from-indigo-600 to-violet-600 text-white">
            {pending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Check className="h-4 w-4" strokeWidth={3} />
            )}
          </span>
          <span className="relative whitespace-nowrap">{pending ? "Pointage…" : "Je suis arrivé"}</span>
        </button>
        <ScanQrPresence slug={slug} variant="icon" pending={pending} onConfirmed={onStart} />
      </div>
      {error ? (
        <p className="mt-2 rounded-xl bg-white/15 px-2 py-1 text-center text-xs font-semibold">{error}</p>
      ) : null}
    </section>
  );
}

/**
 * « Je suis arrivé » above the bottom nav on every tab until the member checks in.
 * It opens the home with ?arrive=1, which runs the same check-in as the Mission du jour button.
 */
export function CheckinBar({ hidden }: { hidden?: boolean }) {
  const { href } = useOrg();
  const { data: status, isPlaceholderData } = useMobileStatus();
  const show =
    !hidden && !!status && !isPlaceholderData && !status.session && !status.pendingRequest;
  // Other bottom bars (café basket, community nudge) sit above it via this variable
  useEffect(() => {
    document.documentElement.style.setProperty("--checkin-bar", show ? "4.5rem" : "0px");
    return () => {
      document.documentElement.style.removeProperty("--checkin-bar");
    };
  }, [show]);
  return (
    <>
      {/* keeps the last card of each page above the bar */}
      <div aria-hidden className={show ? "h-20" : "h-0"} />
      <div
        aria-hidden={!show}
        className={cn(
          "fixed inset-x-0 bottom-[calc(6rem+env(safe-area-inset-bottom))] z-40 mx-auto max-w-[480px] px-3 transition-[opacity,transform] duration-300 motion-reduce:transition-none",
          show ? "translate-y-0 opacity-100" : "pointer-events-none translate-y-3 opacity-0"
        )}
      >
        <Link
          href={`${href("")}?arrive=1`}
          tabIndex={show ? 0 : -1}
          className="v-glow relative flex h-14 w-full items-center justify-center gap-2.5 overflow-hidden rounded-full bg-gradient-to-r from-indigo-600 to-violet-600 text-base font-extrabold text-white transition-transform duration-150 active:scale-[0.98] motion-reduce:transition-none"
        >
          <span
            aria-hidden
            className="v-shine absolute inset-y-0 left-0 w-1/3 bg-gradient-to-r from-white/0 via-white/35 to-white/0"
          />
          <span className="relative flex h-8 w-8 items-center justify-center rounded-full bg-white text-indigo-600">
            <Check className="h-4 w-4" strokeWidth={3} />
          </span>
          <span className="relative">Je suis arrivé</span>
          {status?.hasActiveSubscription ? null : (
            <span className="relative rounded-full bg-gradient-to-br from-amber-300 to-amber-500 px-2 py-0.5 text-[11px] font-black text-amber-950">
              +50 pts / DT
            </span>
          )}
        </Link>
      </div>
    </>
  );
}
