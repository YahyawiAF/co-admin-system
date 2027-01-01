"use client";

import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { io, type Socket } from "socket.io-client";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { API_BASE_URL } from "@/lib/api/httpClient";
import { queryKeys } from "@/lib/query-client";
import type { VisitRequest } from "@/lib/types";
import type { Product } from "@/lib/api/resources";

type RealtimeContextValue = {
  socket: Socket | null;
  connected: boolean;
};

const RealtimeContext = createContext<RealtimeContextValue>({
  socket: null,
  connected: false,
});

/**
 * Debounced background invalidation — avoids flooding the network
 * when multiple socket events fire in quick succession.
 */
function debouncedInvalidate(qc: QueryClient, keys: readonly (readonly unknown[])[], ms = 300) {
  const tag = keys.map((k) => JSON.stringify(k)).join("|");
  const w = window as unknown as Record<string, ReturnType<typeof setTimeout> | undefined>;
  const timerKey = `__rt_inv_${tag}`;
  if (w[timerKey]) clearTimeout(w[timerKey]);
  w[timerKey] = setTimeout(() => {
    for (const k of keys) qc.invalidateQueries({ queryKey: k as unknown[] });
    w[timerKey] = undefined;
  }, ms);
}

export function RealtimeProvider({ children }: { children: ReactNode }) {
  const [socket, setSocket] = useState<Socket | null>(null);
  const [connected, setConnected] = useState(false);
  const queryClient = useQueryClient();
  const qcRef = useRef(queryClient);
  qcRef.current = queryClient;

  useEffect(() => {
    const raw =
      process.env.NEXT_PUBLIC_WS_URL ||
      API_BASE_URL.replace(/\/api\/?$/, "");
    const base = raw.replace(/\/$/, "");
    const s = io(base, {
      transports: ["websocket", "polling"],
      // Without this the client never falls back to polling when a proxy blocks WebSocket.
      tryAllTransports: true,
      autoConnect: true,
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1_000,
      reconnectionDelayMax: 5_000,
      timeout: 12_000,
    });

    s.on("connect", () => setConnected(true));
    s.on("disconnect", () => setConnected(false));

    // Events emitted while we were offline are lost — resync what's on screen.
    s.io.on("reconnect", () => {
      debouncedInvalidate(qcRef.current, [
        ["mobile-status"],
        ["journal"],
        queryKeys.visitRequestsPending,
        queryKeys.visitArrivals,
        ["bookings"],
        ["facility-occupancy"],
      ]);
    });

    // Background tabs / sleeping phones throttle reconnect timers; retry right away on resume.
    const onVisible = () => {
      if (document.visibilityState === "visible" && !s.connected) s.connect();
    };
    document.addEventListener("visibilitychange", onVisible);

    // --- Visit request: inject payload directly, then background-refetch ---
    s.on("visit_request", (payload: VisitRequest) => {
      const qc = qcRef.current;
      // Optimistically insert into pending list (instant bell)
      if (!payload.status || payload.status === "PENDING") {
        qc.setQueryData<VisitRequest[]>(
          queryKeys.visitRequestsPending,
          (old) => {
            if (!old) return [payload];
            if (old.some((r) => r.id === payload.id)) return old;
            return [payload, ...old];
          }
        );
      }
      debouncedInvalidate(qc, [
        queryKeys.visitRequestsPending,
        ["bookings"],
        ["facility-occupancy"],
      ]);
    });

    s.on("visit_request_resolved", (payload: { id?: string; status?: string; autoApproved?: boolean; memberId?: string }) => {
      const qc = qcRef.current;
      // Remove from pending list immediately
      if (payload.id) {
        qc.setQueryData<VisitRequest[]>(
          queryKeys.visitRequestsPending,
          (old) => old?.filter((r) => r.id !== payload.id)
        );
      }
      // Visitor side: poke mobile-status so accueil re-renders
      qc.invalidateQueries({ queryKey: ["mobile-status"] });
      debouncedInvalidate(qc, [
        queryKeys.visitRequestsPending,
        queryKeys.visitArrivals,
        ["journal"],
        ["bookings"],
        ["facility-occupancy"],
      ]);
    });

    s.on("visit_arrival", () => {
      debouncedInvalidate(qcRef.current, [
        queryKeys.visitArrivals,
        ["journal"],
        ["bookings"],
        ["facility-occupancy"],
      ]);
    });

    s.on("session_pricing_changed", () => {
      const qc = qcRef.current;
      qc.invalidateQueries({ queryKey: ["mobile-status"] });
      debouncedInvalidate(qc, [["journal"]]);
    });

    s.on("visitor_checkout", (payload?: {
      memberId?: string | null;
      pointsAwarded?: number;
      newTrophies?: string[];
      memberPoints?: number;
    }) => {
      const qc = qcRef.current;
      qc.invalidateQueries({ queryKey: ["mobile-status"] });
      qc.invalidateQueries({ queryKey: queryKeys.members });
      qc.invalidateQueries({ queryKey: ["journal"] });
      if (payload?.memberId) {
        qc.invalidateQueries({
          queryKey: ["member-points", payload.memberId],
        });
      }
      if (
        payload?.pointsAwarded &&
        payload.pointsAwarded > 0 &&
        typeof window !== "undefined"
      ) {
        window.dispatchEvent(
          new CustomEvent("visitor-points-award", {
            detail: {
              amount: payload.pointsAwarded,
              credited: true,
              pending: false,
              points: payload.memberPoints ?? payload.pointsAwarded,
              flash: true,
              newTrophies: payload.newTrophies ?? [],
              message: `+${payload.pointsAwarded} pts`,
            },
          })
        );
      }
      debouncedInvalidate(qc, [
        ["journal"],
        ["bookings"],
        ["facility-occupancy"],
        ["seat-history"],
      ]);
    });

    s.on("member_status_changed", (payload?: {
      memberId?: string | null;
      reason?: string;
    }) => {
      const qc = qcRef.current;
      const mid = payload?.memberId || null;
      const reason = payload?.reason || "";

      // Optimistic clear so Accueil updates before refetch returns
      if (mid) {
        qc.setQueryData(["mobile-status", mid], (old: Record<string, unknown> | undefined) => {
          if (!old) return old;
          if (reason === "journal_deleted") {
            return {
              ...old,
              session: null,
              hasOpenSession: false,
              seat: null,
              pendingRequest: null,
            };
          }
          if (reason === "abonnement_deleted") {
            return {
              ...old,
              subscription: null,
              hasActiveSubscription: false,
              canChooseForfait: true,
            };
          }
          return old;
        });
      }

      qc.invalidateQueries({ queryKey: ["mobile-status"] });
      debouncedInvalidate(qc, [
        ["journal"],
        ["mobile-history"],
        ["mobile-subscriptions"],
        queryKeys.abonnements,
        queryKeys.debtors,
        ["bookings"],
        ["facility-occupancy"],
        ["caisse-summary"],
      ]);
    });

    s.on("table_updates", (payload?: {
      type?: string;
      memberId?: string;
      pointsAwarded?: number;
    }) => {
      const qc = qcRef.current;
      const type = payload?.type || "";
      if (
        type.includes("abonnement") ||
        type.includes("journal") ||
        type === "visitor_checkout" ||
        type === "payment_updated" ||
        type === "journal_redeem_points"
      ) {
        qc.invalidateQueries({ queryKey: ["mobile-status"] });
        qc.invalidateQueries({ queryKey: queryKeys.members });
        qc.invalidateQueries({ queryKey: ["journal"] });
        debouncedInvalidate(qc, [["mobile-history"], ["mobile-subscriptions"]]);
      }
      // Someone came in from their phone: show them now, not at the next refresh (only staff screens hold these lists)
      if (/session|checkin|arrived/.test(type)) debouncedInvalidate(qc, [["journal"]]);
      if (type === "scan_code") debouncedInvalidate(qc, [["scan-codes"], ["journal"]]);
      if (type.startsWith("product_order")) {
        debouncedInvalidate(qc, [
          ["daily-products"],
          ["product-orders"],
          ["mobile-orders"],
          ["visitor-day"],
          ["caisse-summary"],
        ]);
      }
      if (type.includes("abonnement") || type === "payment_updated") {
        debouncedInvalidate(qc, [
          queryKeys.abonnements,
          ["caisse-summary"],
          ["analytics"],
          ["analytics-finance-days"],
          ["analytics-finance-year"],
        ]);
      }
      debouncedInvalidate(qc, [
        ["bookings"],
        ["facility-occupancy"],
        ["seat-history"],
      ]);
    });

    s.on("payment_updated", () => {
      const qc = qcRef.current;
      qc.invalidateQueries({ queryKey: ["mobile-status"] });
      qc.invalidateQueries({ queryKey: queryKeys.members });
      debouncedInvalidate(qc, [["journal"]]);
    });

    s.on("booking_request", () => {
      debouncedInvalidate(qcRef.current, [
        queryKeys.bookingRequestsPending,
        ["my-bookings"],
      ]);
    });
    s.on("booking_request_resolved", () => {
      debouncedInvalidate(qcRef.current, [
        queryKeys.bookingRequestsPending,
        ["my-bookings"],
      ]);
    });

    s.on("product_order", () => {
      debouncedInvalidate(qcRef.current, [
        queryKeys.productOrdersPending,
        ["mobile-orders"],
        ["visitor-day"],
      ]);
    });
    s.on("product_order_confirmed", () => {
      debouncedInvalidate(qcRef.current, [
        queryKeys.productOrdersPending,
        ["mobile-orders"],
        ["visitor-day"],
      ]);
    });
    s.on("product_updated", (p?: { productId?: string; stock?: number }) => {
      const qc = qcRef.current;
      debouncedInvalidate(qc, [["mobile-products"]]);
      // Stock change of a known product: patch it in place instead of reloading every product photo.
      // shortcut: a rename from another screen shows after the list goes stale (60 s), reload it here if that matters.
      const known =
        typeof p?.stock === "number" &&
        qc.getQueryData<Product[]>(["products"])?.some((x) => x.id === p.productId);
      if (known) {
        qc.setQueriesData<Product[]>({ queryKey: ["products"] }, (old) =>
          old?.map((x) => (x.id === p!.productId ? { ...x, stock: p!.stock as number } : x))
        );
      } else {
        debouncedInvalidate(qc, [["products"]]);
      }
    });

    setSocket(s);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      s.io.off("reconnect");
      s.removeAllListeners();
      s.disconnect();
    };
  }, []); // stable — qcRef avoids queryClient in deps

  const value = useMemo(
    () => ({ socket, connected }),
    [socket, connected]
  );

  return (
    <RealtimeContext.Provider value={value}>{children}</RealtimeContext.Provider>
  );
}

export function useRealtime() {
  return useContext(RealtimeContext);
}
