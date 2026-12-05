"use client";

import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  Bell,
  BellRing,
  Coffee,
  Clock,
  MessageCircle,
  X,
  XCircle,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useRealtime } from "@/lib/realtime/RealtimeProvider";
import {
  enableVisitorNotifications,
  ensurePushSubscription,
  hasSessionWarned,
  isNotifyOptIn,
  markSessionWarned,
  showVisitorNotification,
  unlockVisitorAudio,
} from "@/lib/visitor-notify";
import { useOrg } from "@/lib/org";
import { useRouter } from "next/navigation";
import { useMobileStatus } from "@/lib/hooks/use-mobile-status";
import { usePricingContext } from "@/lib/hooks/use-pricing-context";
import { useVisitorSession } from "@/lib/visitor-session";
import {
  liveRowPricing,
  pricingNoticeKey,
  pricingNoticeText,
} from "@/lib/session-pricing";

type CoffeeReady = {
  productName: string;
  quantity?: number;
  orderId?: string;
};

type VisitAlert = {
  status: "APPROVED" | "REJECTED";
  type?: string;
};

type InboxAlert = {
  fromName: string;
  text: string;
  fromMemberId: string;
};

type SessionWarn = {
  sessionId: string;
  title?: string;
  body?: string;
};

type OrderRefused = {
  productName: string;
};

const FIVE_MIN = 5 * 60 * 1000;

const NOTIFY_HIDDEN_KEY = "notify-banner-hidden";

/** `promptNotify`: show the « Activer les notifications » bar (home only, until closed). */
export function VisitorAlerts({ promptNotify = false }: { promptNotify?: boolean }) {
  const queryClient = useQueryClient();
  const { socket } = useRealtime();
  const { href, slug } = useOrg();
  const router = useRouter();
  const { memberId } = useVisitorSession();
  const [optIn, setOptIn] = useState(false);
  const [coffee, setCoffee] = useState<CoffeeReady | null>(null);
  const [visit, setVisit] = useState<VisitAlert | null>(null);
  const [inbox, setInbox] = useState<InboxAlert | null>(null);
  const [sessionWarn, setSessionWarn] = useState<SessionWarn | null>(null);
  const [refused, setRefused] = useState<OrderRefused | null>(null);
  const warnedRef = useRef<string | null>(null);

  const [notifyHidden, setNotifyHidden] = useState(true);

  useEffect(() => {
    setOptIn(isNotifyOptIn());
    try {
      setNotifyHidden(localStorage.getItem(NOTIFY_HIDDEN_KEY) === "1");
    } catch {
      setNotifyHidden(false);
    }
  }, []);

  const hideNotify = () => {
    setNotifyHidden(true);
    try {
      localStorage.setItem(NOTIFY_HIDDEN_KEY, "1");
    } catch {
      /* ignore */
    }
  };

  useEffect(() => {
    if (!memberId || !optIn) return;
    void ensurePushSubscription(memberId);
    const onVisible = () => {
      if (document.visibilityState === "visible") {
        void ensurePushSubscription(memberId);
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    const t = window.setInterval(() => {
      void ensurePushSubscription(memberId);
    }, 5 * 60_000);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.clearInterval(t);
    };
  }, [memberId, optIn]);

  const { data: status } = useMobileStatus();
  const { data: pricingCtx } = usePricingContext({
    orgSlug: slug,
    enabled: !!status?.session?.pricing,
  });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!status?.session?.pricing) return;
    const t = window.setInterval(() => setTick((x) => x + 1), 30_000);
    return () => window.clearInterval(t);
  }, [status?.session?.pricing]);

  // Tier / overtime moments (AUTO + FIXED packs) — same keys as the server push
  useEffect(() => {
    const session = status?.session;
    if (!session?.id || !session.pricing) return;
    const live = liveRowPricing(session, pricingCtx?.allTiers);
    if (!live) return;
    const key = pricingNoticeKey(live);
    if (!key) return;
    const storeKey = `pricing-notice:${session.id}`;
    try {
      if (sessionStorage.getItem(storeKey) === key) return;
      sessionStorage.setItem(storeKey, key);
    } catch {
      /* ignore */
    }
    const msg = pricingNoticeText(live, live.rules);
    if (!msg) return;
    setSessionWarn({ sessionId: session.id, ...msg });
    showVisitorNotification({
      title: msg.title,
      body: msg.body,
      tag: `session-pricing-${session.id}`,
      sound: "alert",
    });
  }, [status?.session, pricingCtx?.allTiers, tick]);

  useEffect(() => {
    const session = status?.session as
      | {
          id?: string;
          remainingMs?: number | null;
          expectedLeaveTime?: string;
          pricing?: unknown;
        }
      | null
      | undefined;
    if (!session?.id || session.pricing) return;

    let remaining = session.remainingMs ?? null;
    if (remaining == null && session.expectedLeaveTime) {
      remaining =
        new Date(session.expectedLeaveTime).getTime() - Date.now();
    }
    if (remaining == null || remaining <= 0 || remaining > FIVE_MIN) return;
    if (hasSessionWarned(session.id) || warnedRef.current === session.id) return;

    warnedRef.current = session.id;
    markSessionWarned(session.id);
    setSessionWarn({ sessionId: session.id });
    showVisitorNotification({
      title: "Fin de session bientôt",
      body: "Il vous reste moins de 5 minutes.",
      tag: `session-end-${session.id}`,
      sound: "alert",
    });
  }, [status?.session]);

  useEffect(() => {
    if (!socket || !memberId) return;

    const onProductOrder = (payload: {
      type?: string;
      memberId?: string;
      status?: string;
      ready?: boolean;
      productName?: string;
      label?: string;
      quantity?: number;
      orderId?: string;
      byAdmin?: boolean;
    }) => {
      queryClient.invalidateQueries({ queryKey: ["mobile-products"] });
      queryClient.invalidateQueries({ queryKey: ["mobile-orders"] });

      const forMe = !payload.memberId || payload.memberId === memberId;
      if (!forMe) return;

      if (
        payload.type === "product_order_cancelled" ||
        payload.status === "CANCELLED"
      ) {
        const productName =
          payload.productName || payload.label || "Votre commande";
        if (payload.byAdmin) {
          setRefused({ productName });
          showVisitorNotification({
            title: "Commande refusée",
            body: `${productName} a été annulée par l’accueil.`,
            tag: `order-cancel-${payload.orderId || "x"}`,
            sound: "alert",
          });
        }
        return;
      }

      const confirmed =
        payload.type === "product_order_confirmed" ||
        payload.status === "CONFIRMED" ||
        payload.ready === true;
      if (!confirmed) return;

      const productName = payload.productName || payload.label || "Votre commande";
      setCoffee({
        productName,
        quantity: payload.quantity,
        orderId: payload.orderId,
      });
      showVisitorNotification({
        title: "Commande prête",
        body: `${productName} est prêt·e — venez récupérer.`,
        tag: `order-${payload.orderId || "ready"}`,
        sound: "ready",
      });
    };

    const onProductUpdated = () => {
      queryClient.invalidateQueries({ queryKey: ["mobile-products"] });
      queryClient.invalidateQueries({ queryKey: ["products"] });
    };

    const onVisitResolved = (payload: {
      memberId?: string;
      status?: string;
      type?: string;
    }) => {
      if (payload.memberId && payload.memberId !== memberId) return;
      queryClient.invalidateQueries({ queryKey: ["mobile-status"] });
      if (payload.status === "APPROVED" || payload.status === "REJECTED") {
        setVisit({
          status: payload.status,
          type: payload.type,
        });
        showVisitorNotification({
          title:
            payload.status === "APPROVED"
              ? "Demande confirmée"
              : "Demande refusée",
          body:
            payload.status === "APPROVED"
              ? "Votre demande a été acceptée par l’accueil."
              : "Votre demande a été refusée.",
          tag: `visit-${payload.status}`,
          sound: payload.status === "APPROVED" ? "ready" : "alert",
        });
      }
    };

    const onCommunity = (payload: {
      toMemberId?: string;
      fromMemberId?: string;
      fromName?: string;
      text?: string;
    }) => {
      if (payload.toMemberId !== memberId) return;
      queryClient.invalidateQueries({ queryKey: ["mobile-inbox"] });
      queryClient.invalidateQueries({ queryKey: ["mobile-thread"] });
      queryClient.invalidateQueries({ queryKey: ["mobile-community"] });
      setInbox({
        fromName: payload.fromName || "Membre",
        text: payload.text || "Nouveau message",
        fromMemberId: payload.fromMemberId || "",
      });
      showVisitorNotification({
        title: `Message de ${payload.fromName || "la communauté"}`,
        body: payload.text || "Vous avez reçu un message.",
        tag: `msg-${payload.fromMemberId}`,
        sound: "message",
      });
    };

    const onStaff = (payload: {
      memberId?: string;
      toMemberId?: string;
      direction?: string;
      text?: string;
    }) => {
      if (payload.direction === "TO_STAFF") return;
      if (payload.memberId && payload.memberId !== memberId) return;
      if (payload.toMemberId && payload.toMemberId !== memberId) return;
      queryClient.invalidateQueries({ queryKey: ["staff-thread", memberId] });
      queryClient.invalidateQueries({ queryKey: ["staff-messages", memberId] });
      // In-app modal handles foreground; avoid double sound/OS popup.
      // Background delivery is via Web Push only.
      if (typeof document !== "undefined" && document.visibilityState === "hidden") {
        showVisitorNotification({
          title: "Message de l’accueil",
          body: payload.text || "Nouveau message de l’équipe.",
          tag: "staff-message",
          sound: "message",
        });
      }
    };

    const onBookingResolved = (payload: {
      memberId?: string;
      status?: string;
    }) => {
      if (payload.memberId && payload.memberId !== memberId) return;
      queryClient.invalidateQueries({ queryKey: ["my-bookings", memberId] });
      if (payload.status === "APPROVED" || payload.status === "REJECTED") {
        setVisit({
          status: payload.status,
          type: "BOOKING",
        });
        showVisitorNotification({
          title:
            payload.status === "APPROVED"
              ? "Réservation confirmée"
              : "Réservation refusée",
          body:
            payload.status === "APPROVED"
              ? "L’accueil a accepté votre réservation."
              : "L’accueil a refusé votre réservation.",
          tag: `booking-${payload.status}`,
          sound: payload.status === "APPROVED" ? "ready" : "alert",
        });
      }
    };

    socket.on("product_order", onProductOrder);
    socket.on("product_order_confirmed", onProductOrder);
    socket.on("product_updated", onProductUpdated);
    socket.on("visit_request_resolved", onVisitResolved);
    socket.on("booking_request_resolved", onBookingResolved);
    socket.on("community_message", onCommunity);
    socket.on("staff_message", onStaff);

    return () => {
      socket.off("product_order", onProductOrder);
      socket.off("product_order_confirmed", onProductOrder);
      socket.off("product_updated", onProductUpdated);
      socket.off("visit_request_resolved", onVisitResolved);
      socket.off("booking_request_resolved", onBookingResolved);
      socket.off("community_message", onCommunity);
      socket.off("staff_message", onStaff);
    };
  }, [socket, memberId, queryClient]);

  const onEnable = async () => {
    const res = await enableVisitorNotifications(memberId);
    setOptIn(res.ok || isNotifyOptIn());
  };

  return (
    <>
      {promptNotify && !optIn && !notifyHidden ? (
        <div className="v-rise mb-2 flex items-center gap-1 rounded-xl border border-amber-200/80 bg-amber-50 text-amber-950">
          <button
            type="button"
            onClick={() => void onEnable()}
            className="flex min-w-0 flex-1 items-center gap-2.5 px-3 py-2 text-left"
          >
            <BellRing className="h-4 w-4 shrink-0 text-amber-600" />
            <span className="flex-1 text-[13px] leading-snug">Notifications</span>
            <span className="rounded-full bg-amber-600 px-2.5 py-0.5 text-[11px] font-semibold text-white">
              Activer
            </span>
          </button>
          <button
            type="button"
            onClick={hideNotify}
            aria-label="Masquer"
            className="mr-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-amber-700 transition-colors duration-150 hover:bg-amber-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      ) : null}

      <Dialog open={!!coffee} onOpenChange={(o) => !o && setCoffee(null)}>
        <DialogContent className="max-w-[420px] rounded-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Coffee className="h-5 w-5 text-primary" />
              Commande prête
            </DialogTitle>
          </DialogHeader>
          <p className="text-base leading-relaxed">
            {coffee?.productName}
            {coffee?.quantity && coffee.quantity > 1
              ? ` × ${coffee.quantity}`
              : ""}{" "}
            est prêt·e. Venez récupérer à l’accueil.
          </p>
          <DialogFooter>
            <Button
              className="h-11 w-full"
              onClick={() => {
                void unlockVisitorAudio();
                setCoffee(null);
              }}
            >
              OK, j’arrive
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!refused} onOpenChange={(o) => !o && setRefused(null)}>
        <DialogContent className="max-w-[420px] rounded-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <XCircle className="h-5 w-5 text-rose-600" />
              Commande refusée
            </DialogTitle>
          </DialogHeader>
          <p className="text-base leading-relaxed">
            {refused?.productName} a été annulée par l’accueil. Le stock a été
            remis.
          </p>
          <DialogFooter>
            <Button className="h-11 w-full" onClick={() => setRefused(null)}>
              OK
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!visit} onOpenChange={(o) => !o && setVisit(null)}>
        <DialogContent className="max-w-[420px] rounded-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Bell className="h-5 w-5 text-primary" />
              {visit?.type === "BOOKING"
                ? visit?.status === "APPROVED"
                  ? "Réservation confirmée"
                  : "Réservation refusée"
                : visit?.status === "APPROVED"
                  ? "Demande confirmée"
                  : "Demande refusée"}
            </DialogTitle>
          </DialogHeader>
          <p className="text-base leading-relaxed">
            {visit?.type === "BOOKING"
              ? visit?.status === "APPROVED"
                ? "L’accueil a accepté votre réservation."
                : "L’accueil a refusé votre réservation. Vous pouvez en faire une nouvelle."
              : visit?.status === "APPROVED"
                ? "L’accueil a accepté votre demande. Vous pouvez continuer."
                : "L’accueil a refusé votre demande. Vous pouvez en faire une nouvelle."}
          </p>
          <DialogFooter>
            <Button
              className="h-11 w-full"
              onClick={() => {
                setVisit(null);
                router.push(href());
              }}
            >
              OK
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!inbox} onOpenChange={(o) => !o && setInbox(null)}>
        <DialogContent className="max-w-[420px] rounded-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <MessageCircle className="h-5 w-5 text-primary" />
              Message de {inbox?.fromName}
            </DialogTitle>
          </DialogHeader>
          <p className="whitespace-pre-wrap text-base leading-relaxed">
            {inbox?.text}
          </p>
          <DialogFooter className="flex-col gap-2 sm:flex-col">
            {inbox?.fromMemberId ? (
              <Button
                className="h-11 w-full"
                onClick={() => {
                  const id = inbox.fromMemberId;
                  setInbox(null);
                  router.push(href(`/chat/${id}`));
                }}
              >
                Répondre
              </Button>
            ) : null}
            <Button
              variant="outline"
              className="h-11 w-full"
              onClick={() => setInbox(null)}
            >
              Fermer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={!!sessionWarn}
        onOpenChange={(o) => !o && setSessionWarn(null)}
      >
        <DialogContent className="max-w-[420px] rounded-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Clock className="h-5 w-5 text-amber-600" />
              {sessionWarn?.title ?? "Moins de 5 minutes"}
            </DialogTitle>
          </DialogHeader>
          <p className="text-base leading-relaxed">
            {sessionWarn?.body ??
              "Votre session se termine bientôt. Pensez à finaliser ou à demander une prolongation à l’accueil."}
          </p>
          <DialogFooter>
            <Button
              className="h-11 w-full"
              onClick={() => setSessionWarn(null)}
            >
              Compris
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
