"use client";

import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { format } from "date-fns";
import { toast } from "sonner";
import { NetworkError, isVisitorApp, keepQuery, restoreIfSlow, restoreQuery } from "@/lib/admin-offline";

function makeQueryClient() {
  const queryCache = new QueryCache({
    onSuccess: (_, query) => keepQuery(query),
    onError: (e, query) => {
      if (e instanceof NetworkError) void restoreQuery(query);
    },
  });
  queryCache.subscribe((e) => {
    if (e.type === "updated" && e.action.type === "fetch") restoreIfSlow(e.query);
  });
  return new QueryClient({
    queryCache,
    mutationCache: new MutationCache({
      // Actions without their own error message must not fail in silence offline
      onError: (e, _vars, _ctx, mutation) => {
        if (e instanceof NetworkError && !mutation.options.onError && !isVisitorApp()) {
          toast.error(e.message, { id: "offline" });
        }
      },
    }),
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        gcTime: 30 * 60_000,
        refetchOnWindowFocus: false,
        refetchOnReconnect: true,
        // Admin, no network: fail at once so the saved list shows (a retry would wait for the network)
        retry: (count) => count < 1 && (isVisitorApp() || navigator.onLine),
        networkMode: "offlineFirst",
      },
      mutations: {
        // Admin: an action refused offline must not leave by itself once the network is back
        networkMode: isVisitorApp() ? "online" : "always",
        retry: 0,
      },
    },
  });
}

let browserQueryClient: QueryClient | undefined;

function getQueryClient() {
  if (typeof window === "undefined") return makeQueryClient();
  if (!browserQueryClient) browserQueryClient = makeQueryClient();
  return browserQueryClient;
}

export function AppQueryProvider({ children }: { children: ReactNode }) {
  const [client] = useState(getQueryClient);
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

export const queryKeys = {
  journal: (date: Date | string) =>
    [
      "journal",
      typeof date === "string" ? date : format(date, "yyyy-MM-dd"),
    ] as const,
  members: ["members"] as const,
  membersList: (params: Record<string, unknown>) =>
    ["members", "list", params] as const,
  membersStats: ["members", "stats"] as const,
  prices: ["prices"] as const,
  facility: ["facility"] as const,
  abonnements: ["abonnements"] as const,
  visitRequestsPending: ["visit-requests", "pending"] as const,
  visitArrivals: ["visit-requests", "arrivals"] as const,
  bookingRequestsPending: ["booking-requests", "pending"] as const,
  productOrdersPending: ["product-orders", "pending"] as const,
  adminOrders: (date: string) => ["product-orders", "admin", date] as const,
  groups: ["groups"] as const,
  events: ["events"] as const,
  organization: (slug: string) => ["organization", slug] as const,
  debtors: ["debtors"] as const,
  seatHistory: (date: Date | string) =>
    [
      "seat-history",
      typeof date === "string" ? date : format(date, "yyyy-MM-dd"),
    ] as const,
  analyticsRegulars: (from: string, to: string) =>
    ["analytics", "regulars", from, to] as const,
  analyticsTopPoints: ["analytics", "top-points"] as const,
  analyticsTrafficWeekly: (from: string, to: string) =>
    ["analytics", "traffic-weekly", from, to] as const,
  analyticsTrafficDay: (date: string, compare: string, count: number) =>
    ["analytics", "traffic-day", date, compare, count] as const,
};
