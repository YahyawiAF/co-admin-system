"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  CreditCard,
  MessageSquare,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { mobileApi, type MobileSession } from "@/lib/api/resources";
import { WelcomeRegister } from "@/components/visitor/WelcomeRegister";
import { useOrg } from "@/lib/org";
import { useVisitorSession } from "@/lib/visitor-session";
import { ActiveSessionPanel } from "@/components/visitor/ActiveSessionPanel";
import { AppInstallPromo } from "@/components/visitor/AppInstallPromo";
import { ReviewPromptCard } from "@/components/visitor/ReviewPromptCard";
import { WifiCredentialsModal } from "@/components/visitor/WifiCredentialsModal";
import { WifiGateSheet } from "@/components/visitor/WifiGateSheet";
import { ArrivalSheet } from "@/components/visitor/ArrivalSheet";
import { PlayerCard } from "@/components/visitor/PlayerCard";
import {
  BoostsRow,
  HomeStories,
  ReserveLaterCard,
  TarifsRow,
} from "@/components/visitor/HomeBlocks";
import {
  QrWelcome,
  StartSessionCard,
} from "@/components/visitor/StartSessionCard";
import { EventSpotlight } from "@/components/visitor/EventSpotlight";
import { OffersStrip } from "@/components/visitor/VisitorSpotlight";
import { SubscriptionStatusCard } from "@/components/visitor/SubscriptionStatusCard";
import { useMobileStatus } from "@/lib/hooks/use-mobile-status";
import { usePageVisible } from "@/lib/hooks/use-page-visible";
import { statusIsFresh } from "@/lib/popups";
import { spacesForPrice } from "@/lib/space-occupy";
import { memberAppPromos } from "@/lib/promo-price";
import {
  readLocalCache,
  writeLocalCache,
} from "@/lib/visitor-local-cache";
import {
  clearQrEntry,
  clearTarifPrompt,
  markCheckinReward,
  markTarifPrompt,
} from "@/lib/visitorCache";
import {
  startFromQrEntry,
  wantsQrCheckin,
} from "@/lib/visitor-qr-checkin";
import {
  BookingArrivalSheet,
  BookingTodayCard,
  useMinuteClock,
} from "@/components/visitor/BookingToday";
import { isEarly } from "@/lib/booking-arrival";
import { BookingFeeNotice } from "@/components/visitor/BookingFeeNotice";
import { TodayVisits } from "@/components/visitor/TodayVisits";
import { useHouseRules } from "@/components/visitor/HouseRules";
import {
  forgetScanCode,
  readScanCode,
  rememberScanCode,
  saveScanNote,
  scanNoteFor,
  scanRefusedNote,
} from "@/lib/scan-code";

export default function MobileHomePage() {
  const router = useRouter();
  const { org, slug, href } = useOrg();
  const { onboarded, memberId, ready } = useVisitorSession();
  const { beforeForfait, settled: rulesSettled } = useHouseRules();
  const [wifiOpen, setWifiOpen] = useState(false);
  const [wifiGateOpen, setWifiGateOpen] = useState(false);
  /** localStorage and/or a fresh ?checkin=<scan time> (iPhone Camera → Safari). */
  const [fromQr, setFromQr] = useState(() =>
    typeof window !== "undefined" ? wantsQrCheckin(slug) : false,
  );

  useEffect(() => {
    setFromQr(wantsQrCheckin(slug));
  }, [slug, onboarded, memberId]);

  const {
    data: status,
    refetch,
    isPlaceholderData: statusIsPlaceholder,
    isError: statusFailed,
  } = useMobileStatus();
  // Back to the app after a while: ask the server now, not at the next 20 s poll
  const visible = usePageVisible();
  const checkedAt = status?.checkedAt;
  useEffect(() => {
    if (visible && checkedAt && !statusIsFresh(checkedAt, Date.now())) void refetch();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the app comes back on screen
  }, [visible]);
  /** A check-in was asked for on this page (button, bar, scan): the arrival question stays away */
  const [tried, setTried] = useState(false);
  /** One check-in at a time: a second tap can land before `isPending` is rendered */
  const startingRef = useRef(false);
  const qrAutoStartedRef = useRef(false);
  /** QR flag read before anything clears it: a scan while a session runs means "leaving?" */
  const qrAtLoadRef = useRef(
    typeof window !== "undefined" && wantsQrCheckin(slug)
  );
  const [leavePrompt, setLeavePrompt] = useState(false);
  /** Today's reservation: « maintenant ou plus tard ? » asked before an early start */
  const booking = status?.booking ?? null;
  const clock = useMinuteClock(!!booking);
  const [askEarly, setAskEarly] = useState(false);
  const [readyClosed, setReadyClosed] = useState(false);
  const bookingReady =
    !!booking?.waitingSince && new Date(booking.startAt).getTime() <= clock && !readyClosed;
  const wait = useMutation({
    mutationFn: () => mobileApi.waitForBooking(booking!.id, memberId!),
    onSuccess: () => {
      setAskEarly(false);
      void refetch();
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const { data: layout } = useQuery({
    queryKey: ["mobile-floor-plan", slug, memberId],
    queryFn: async () => {
      const data = await mobileApi.floorPlan(slug, memberId ?? undefined);
      writeLocalCache("floor-plan", data, slug);
      return data;
    },
    staleTime: 5 * 60_000,
    placeholderData: () => readLocalCache("floor-plan", slug) ?? undefined,
  });

  const cancel = useMutation({
    mutationFn: () => {
      const id = status?.pendingRequest?.id;
      if (!id || String(id).startsWith("optimistic")) {
        return Promise.resolve(null);
      }
      return mobileApi.cancelVisitRequest(id, memberId!);
    },
    onSuccess: () => {
      sessionStorage.removeItem("pendingVisitRequestId");
      refetch();
    },
  });

  const goSession = useCallback(
    (res?: MobileSession | null) => {
      if (res?.resumed) toast.success("Session reprise ✓");
      else if (res?.alreadyOpen) {
        toast.message("Votre session est déjà en cours");
      } else if (res) {
        markCheckinReward(slug, !!res.firstVisit);
      }
      clearQrEntry(slug);
      forgetScanCode(slug);
      setFromQr(false);
      void refetch();
      window.location.replace(href("/session"));
    },
    [slug, refetch, href],
  );

  /** A refused start is final for this QR intent: the member retries by hand (button or sheet). */
  const showStartError = useCallback(
    (e: Error) => {
      const scanned = !!readScanCode(slug);
      clearQrEntry(slug);
      forgetScanCode(slug);
      setFromQr(false);
      if (scanned) return void toast.error(scanRefusedNote(e.message).text, { duration: 8000 });
      // Server refuses app pointage off the space Wi-Fi (Espace › Pointage Wi-Fi « Bloquer »)
      if (e.message === "OFF_WIFI") setWifiGateOpen(true);
      else toast.error(e.message);
    },
    [slug],
  );

  /** Abonnement session when it covers today, otherwise the AUTO counter (tiers). */
  const startAuto = useMutation({
    mutationFn: () => mobileApi.startAutoSession(memberId!, readScanCode(slug)),
    networkMode: "always",
    onSuccess: (res) => {
      saveScanNote(slug, scanNoteFor(res?.scan, res?.seat?.seatLabel));
      goSession(res);
    },
    onSettled: () => {
      startingRef.current = false;
    },
    onError: (e: Error) => {
      // No auto-retry after a refusal: the QR effect would fire again on every render (21 Dec loop)
      clearTarifPrompt(slug);
      showStartError(e);
    },
  });

  const runStart = () => {
    if (startingRef.current) return;
    startingRef.current = true;
    startAuto.mutate();
  };

  /** One tap: the server covers it with the abonnement when one applies, else AUTO. */
  const startSession = (chosen = false) => {
    if (!memberId || startAuto.isPending || startingRef.current) return;
    setTried(true);
    if (status?.session || status?.pendingRequest) {
      toast.message("Votre session est déjà en cours");
      if (status.session) router.push(href("/session"));
      return;
    }
    // A room booked for later is a visit of its own: only a seat asks
    if (!chosen && booking?.kind === "SEAT" && isEarly(booking.startAt)) {
      setAskEarly(true);
      return;
    }
    setAskEarly(false);
    // Rules first when the admin asks for them before a forfait; then the
    // session screen opens the tarif modal right away (auto stays the default).
    beforeForfait(() => {
      markTarifPrompt(slug);
      runStart();
    });
  };

  // ?arrive=1 comes from the bottom « Je suis arrivé » bar on any tab or the guide's last step
  const searchParams = useSearchParams();
  const arriveAsked = searchParams.get("arrive") === "1";
  useEffect(() => {
    if (!arriveAsked || !ready || !memberId || !status || statusIsPlaceholder || !rulesSettled) return;
    router.replace(href(""));
    if (!status.session && !status.pendingRequest) startSession();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- run once per ?arrive=1
  }, [arriveAsked, ready, memberId, status, statusIsPlaceholder, rulesSettled]);

  /**
   * QR scan = pointage:
   * - idle → start AUTO (even right after signup; don't wait forever on placeholder)
   * - already in session → open /session (and leave prompt if scan was late)
   */
  useEffect(() => {
    const qr = fromQr || wantsQrCheckin(slug);
    if (!qr || qrAutoStartedRef.current) return;
    if (!ready || !onboarded || !memberId) return;
    if (startAuto.isPending) return;

    const liveSession =
      status?.session &&
      !statusIsPlaceholder &&
      !String(status.session.id || "").startsWith("optimistic");
    const pending = !!status?.pendingRequest && !statusIsPlaceholder;

    if (liveSession && readScanCode(slug)) {
      // Already here and scanned the team's QR: link it (place), never a second visit
      qrAutoStartedRef.current = true;
      setFromQr(false);
      void startFromQrEntry({ org: slug, memberId, force: true })
        .catch((e: Error) => saveScanNote(slug, scanRefusedNote(e.message)))
        .finally(() => {
          clearQrEntry(slug);
          forgetScanCode(slug);
          window.location.replace(href("/session"));
        });
      return;
    }

    if (liveSession) {
      qrAutoStartedRef.current = true;
      clearQrEntry(slug);
      setFromQr(false);
      const startedAt = status!.session!.registredTime
        ? new Date(status!.session!.registredTime).getTime()
        : 0;
      if (startedAt && Date.now() - startedAt > 3 * 60_000) {
        setLeavePrompt(true);
      }
      window.location.replace(href("/session"));
      return;
    }

    if (pending) return;

    // Fresh idle status, or new member with no session on placeholder
    const canStart =
      (status && !statusIsPlaceholder && !status.session) ||
      (!status?.session && !status?.pendingRequest && !!memberId);

    if (!canStart) return;
    // QR check-in shows the space rules too: wait until they are loaded.
    if (!rulesSettled) return;

    qrAutoStartedRef.current = true;
    setFromQr(false);
    beforeForfait(async () => {
      // The saved status can be old: ask the server before an early start
      const fresh = (await refetch().catch(() => null))?.data?.booking;
      if (fresh?.kind === "SEAT" && isEarly(fresh.startAt)) {
        clearQrEntry(slug);
        setTried(true);
        setAskEarly(true);
        return;
      }
      void startFromQrEntry({ org: slug, memberId, force: true })
        .then((session) => {
          if (!session) {
            runStart();
            return;
          }
          goSession(session);
        })
        .catch((e: Error) => showStartError(e));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- startAuto.isPending only
  }, [
    fromQr,
    ready,
    onboarded,
    memberId,
    status,
    statusIsPlaceholder,
    slug,
    startAuto.isPending,
    goSession,
    rulesSettled,
    beforeForfait,
    href,
  ]);

  const pending = status?.pendingRequest;
  const session = status?.session;
  const seat = session?.seat || status?.seat || null;
  const member = status?.member;
  const subKind = (status?.subscription as { kind?: string } | null)?.kind;
  const periodSub = subKind === "SEMI_DAY" || subKind === "FULL_DAY";
  const dailyRem =
    status?.dailyCreditRemainingHours ??
    (status?.subscription as { dailyCreditRemainingHours?: number } | null)
      ?.dailyCreditRemainingHours;
  const displayName =
    [member?.firstName, member?.lastName].filter(Boolean).join(" ") ||
    member?.firstName ||
    "Visiteur";
  const greetingName = member?.firstName || displayName;
  const facilityName = layout?.facility?.name || org.name;

  const wifiFallback = useMemo(() => {
    if (seat?.wifiSsid || seat?.wifiPassword) {
      return {
        wifiSsid: seat.wifiSsid,
        wifiPassword: seat.wifiPassword,
        spaceId: seat.spaceId,
        spaceName: seat.spaceName,
      };
    }
    const spaces = layout?.spaces || [];
    const withWifi = spaces.find(
      (s: { wifiSsid?: string | null; wifiPassword?: string | null }) =>
        s.wifiSsid || s.wifiPassword
    ) as
      | {
          id: string;
          name?: string;
          wifiSsid?: string | null;
          wifiPassword?: string | null;
        }
      | undefined;
    if (!withWifi) return null;
    return {
      wifiSsid: withWifi.wifiSsid,
      wifiPassword: withWifi.wifiPassword,
      spaceId: withWifi.id,
      spaceName: withWifi.name || null,
    };
  }, [seat, layout?.spaces]);

  const hasWifi = !!(wifiFallback?.wifiSsid || wifiFallback?.wifiPassword);
  const scanError =
    startAuto.isError && (startAuto.error as Error).message !== "OFF_WIFI"
      ? (startAuto.error as Error).message
      : null;
  const appPromos = memberAppPromos(layout?.facility, status?.member);
  const showInstallPromo =
    appPromos.eligible ||
    (!!status?.member &&
      !status.member.pwaInstalledAt &&
      status.member.appInstallPromoEligible !== false);

  const sessionPrice = session?.prices || session?.price || null;
  const allowedSpaceIds = useMemo(
    () =>
      sessionPrice && layout?.spaces
        ? spacesForPrice(layout.spaces, sessionPrice).map((s) => s.id)
        : undefined,
    [sessionPrice, layout?.spaces]
  );

  if (!ready) return <p className="text-slate-500">Chargement…</p>;
  if (!onboarded) return <WelcomeRegister />;

  const openWifi = () => setWifiOpen(true);

  const goSubscription = () => {
    router.push(
      href(
        status?.hasActiveSubscription
          ? "/subscription"
          : "/choose?mode=subscription"
      )
    );
  };
  const renewSubscription = (priceId?: string) => {
    router.push(
      href(
        priceId
          ? `/choose?mode=subscription&priceId=${encodeURIComponent(priceId)}`
          : "/choose?mode=subscription"
      )
    );
  };
  const idle = !session && !pending;
  const showQrWelcome = fromQr && idle;
  const subscriptionCard = (alertsOnly: boolean) => (
    <SubscriptionStatusCard
      subscription={status?.subscription}
      lastSubscription={status?.lastSubscription}
      upcomingSubscription={status?.upcomingSubscription}
      alertsOnly={alertsOnly}
      onOpen={goSubscription}
      onRenew={renewSubscription}
    />
  );

  return (
    <div className="space-y-3">
      <WifiCredentialsModal
        seat={seat}
        fallback={wifiFallback}
        forceOpen={wifiOpen}
        onClose={() => setWifiOpen(false)}
      />
      <WifiGateSheet
        open={wifiGateOpen}
        onOpenChange={setWifiGateOpen}
        spaces={layout?.spaces || []}
        memberId={memberId ?? null}
        retrying={startAuto.isPending}
        onRetry={runStart}
      />
      {memberId ? (
        <ArrivalSheet
          slug={slug}
          memberId={memberId}
          firstName={member?.firstName}
          canAsk={
            !!status &&
            !statusIsPlaceholder &&
            !statusFailed &&
            idle &&
            !tried &&
            !booking?.waitingSince &&
            !startAuto.isPending &&
            !arriveAsked &&
            !fromQr &&
            !qrAtLoadRef.current &&
            !qrAutoStartedRef.current &&
            !wantsQrCheckin(slug)
          }
          onSpaceWifi={status?.onSpaceWifi === true}
          checkedAt={checkedAt}
          onYes={() => startSession()}
        />
      ) : null}

      {booking && !session ? (
        <BookingArrivalSheet
          booking={booking}
          mode={askEarly ? "early" : bookingReady && !startAuto.isPending ? "ready" : null}
          busy={startAuto.isPending || wait.isPending}
          onStart={() => startSession(true)}
          onWait={() => wait.mutate()}
          onClose={() => {
            if (askEarly) setAskEarly(false);
            else setReadyClosed(true);
          }}
        />
      ) : null}

      {showQrWelcome ? (
        <QrWelcome
          facilityName={facilityName}
          receptionAway={!!layout?.facility?.receptionAway}
        />
      ) : null}

      {idle && !showQrWelcome ? <HomeStories /> : null}

      {/* Check-in first: above the level card, the strongest block of the screen */}
      {idle && booking ? (
        <BookingTodayCard
          booking={booking}
          now={clock}
          pending={startAuto.isPending}
          error={scanError}
          onStart={() => startSession(!!booking.waitingSince)}
        />
      ) : idle ? (
        <StartSessionCard
          hasActiveSubscription={!!status?.hasActiveSubscription}
          subscriptionName={status?.subscription?.price?.name}
          subscriptionHoursRemaining={status?.subscription?.hoursRemaining}
          dailyRemainingHours={periodSub ? dailyRem : null}
          pending={startAuto.isPending}
          error={scanError}
          onStart={() => startSession()}
          onScan={(code) => {
            rememberScanCode(slug, code);
            startSession();
          }}
        />
      ) : null}


      {/* Hero — compact greeting / post-pointage grace */}
      {session ? (
        <ActiveSessionPanel
          memberId={memberId!}
          session={session}
          seat={seat}
          seatSettings={status?.seatSettings}
          hasActiveSubscription={!!status?.hasActiveSubscription}
          subscriptionKind={subKind}
          allowedSpaceIds={allowedSpaceIds}
          onSwitchToSubscription={
            status?.hasActiveSubscription ? undefined : goSubscription
          }
          pendingSubscriptionName={
            pending?.type === "SUBSCRIPTION"
              ? pending.price?.name || "abonnement"
              : null
          }
          onWifi={hasWifi ? openWifi : undefined}
          promptCheckout={leavePrompt}
          belowSession={
            <>
              <OffersStrip />
              <EventSpotlight />
              {subscriptionCard(true)}
              {showInstallPromo ? (
                <AppInstallPromo
                  globalPromo={appPromos.globalPromo}
                  promos={appPromos.promos}
                  unlocked={appPromos.active}
                />
              ) : null}
            </>
          }
        />
      ) : showQrWelcome || !memberId ? null : (
        <PlayerCard
          memberId={memberId}
          name={displayName}
          greetingName={greetingName}
          avatarUrl={member?.avatarUrl}
          facilityName={facilityName}
          profileHref={href("/profile")}
          onWifi={hasWifi ? openWifi : undefined}
        />
      )}

      {memberId ? <BookingFeeNotice memberId={memberId} arrived={!!session} /> : null}

      {idle && memberId ? <TodayVisits memberId={memberId} /> : null}

      {idle ? subscriptionCard(true) : pending && !session ? subscriptionCard(false) : null}

      {idle ? <BoostsRow /> : null}

      {idle ? <ReserveLaterCard /> : null}

      {idle ? <TarifsRow /> : null}

      {/* Pending request */}
      {pending ? (
        <Alert className="rounded-3xl border-0 bg-white shadow-sm">
          <AlertDescription>
            En attente
            {pending.price?.name ? ` : ${pending.price.name}` : ""}.
            <div className="mt-3 flex gap-2">
              <Button
                size="sm"
                variant="outline"
                className="rounded-full"
                disabled={
                  cancel.isPending ||
                  String(pending.id || "").startsWith("optimistic")
                }
                onClick={() => cancel.mutate()}
              >
                {String(pending.id || "").startsWith("optimistic")
                  ? "Envoi…"
                  : "Annuler"}
              </Button>
              <Button size="sm" className="rounded-full" asChild>
                <Link
                  href={href(
                    `/choose?mode=${
                      pending.type === "SUBSCRIPTION" ? "subscription" : "day"
                    }`
                  )}
                >
                  Voir
                </Link>
              </Button>
            </div>
          </AlertDescription>
        </Alert>
      ) : null}

      {memberId && !session ? <ReviewPromptCard memberId={memberId} /> : null}

      {/* Points, mission, app install and events live in Profil; Café/Réserver/Communauté in the bottom nav */}
      <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2 pt-1">
        {status?.hasActiveSubscription && !session ? (
          <>
            <Link
              href={href("/subscription")}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-800"
            >
              <CreditCard className="h-3.5 w-3.5" />
              Mon abonnement
            </Link>
            <span className="text-slate-300">·</span>
          </>
        ) : null}
        <Link
          href={href("/staff")}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-800"
        >
          <MessageSquare className="h-3.5 w-3.5" />
          Contacter l&apos;accueil
        </Link>
      </div>
    </div>
  );
}
