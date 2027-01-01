import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { abonnementsApi, bookingApi, bookingRequestsApi, facilityApi, journalApi } from "@/lib/api/resources";
import { queryKeys } from "@/lib/query-client";
import { buildSeatPlan, dayIso } from "@/lib/seat-plan";
import { useStaffAccess } from "@/lib/staff-access";
import type { Space } from "@/lib/types";
import { asAbonnementList } from "@/lib/subscription-utils";

const NO_ROOMS: Space[] = [];

/** Who sits where today, from the same cached lists as the plan; refreshed while it is open. */
export function useSeatPlan(enabled: boolean, date?: Date) {
  const { can } = useStaffAccess();
  const today = useMemo(() => date ?? new Date(), [date]);
  const every = enabled ? 15_000 : (false as const);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!enabled) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, [enabled]);

  const layout = useQuery({ queryKey: ["facility-layout"], queryFn: () => facilityApi.layout(), enabled });
  const bookings = useQuery({
    queryKey: ["bookings"],
    queryFn: () => bookingApi.list(),
    enabled,
    refetchInterval: every,
  });
  const journal = useQuery({
    queryKey: queryKeys.journal(today),
    queryFn: () => journalApi.list({ journalDate: today, perPage: 200 }),
    enabled,
    refetchInterval: every,
  });
  const abos = useQuery({ queryKey: queryKeys.abonnements, queryFn: () => abonnementsApi.list(), enabled, retry: false });
  const day = dayIso(today);
  const resa = useQuery({
    queryKey: ["booking-requests", "day", day],
    queryFn: () => bookingRequestsApi.list(undefined, day),
    enabled: enabled && can("reservations", "read"),
    retry: false,
  });

  const spaces = useMemo(
    () =>
      buildSeatPlan({
        spaces: layout.data?.spaces ?? [],
        bookings: bookings.data ?? [],
        journals: journal.data?.data ?? [],
        abonnements: asAbonnementList(abos.data),
        reservations: resa.data,
        now,
      }),
    [layout.data, bookings.data, journal.data, abos.data, resa.data, now],
  );
  return {
    spaces,
    rooms: layout.data?.spaces ?? NO_ROOMS,
    journals: journal.data?.data ?? [],
    loading: layout.isLoading || bookings.isLoading,
    failed: layout.isError || bookings.isError,
    refetch: () => Promise.all([bookings.refetch(), journal.refetch()]),
  };
}
