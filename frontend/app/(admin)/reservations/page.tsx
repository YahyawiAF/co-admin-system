"use client";

import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { SlidersHorizontal } from "lucide-react";
import { toast } from "sonner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DemandesView } from "@/components/admin/reservations/DemandesView";
import { DayPlanView } from "@/components/admin/reservations/DayPlanView";
import { ResaSettingsView } from "@/components/admin/reservations/ResaSettingsView";
import { pickMainFacility, seatSpacesOf } from "@/components/admin/reservations/shared";
import { bookingRequestsApi, facilityApi } from "@/lib/api/resources";
import { queryKeys } from "@/lib/query-client";
import { useStaffAccess } from "@/lib/staff-access";
import { cn } from "@/lib/utils";

type Tab = "demandes" | "jour" | "reglages";
/** Phones: a word with a line under it, not a boxed tab */
const PHONE_TAB =
  "max-sm:h-11 max-sm:rounded-none max-sm:border-b-[3px] max-sm:border-transparent max-sm:px-0.5 max-sm:text-[15px] max-sm:shadow-none max-sm:data-[state=active]:border-indigo-600 max-sm:data-[state=active]:bg-transparent max-sm:data-[state=active]:text-indigo-600 max-sm:data-[state=active]:shadow-none";
const DECIDE = ["booking-decision"];
const TABS: Tab[] = ["demandes", "jour", "reglages"];

export default function ReservationsAdminPage() {
  const { can, isStaff } = useStaffAccess();
  const mayWrite = can("reservations", "write");
  const queryClient = useQueryClient();

  // ?tab=jour|reglages keeps the view on reload and lets other pages link here
  const [tab, setTab] = useState<Tab>("demandes");
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get("tab") as Tab | null;
    if (t && TABS.includes(t)) setTab(t);
  }, []);
  const changeTab = (v: string) => {
    const t = v as Tab;
    setTab(t);
    const url = new URL(window.location.href);
    if (t === "demandes") url.searchParams.delete("tab");
    else url.searchParams.set("tab", t);
    window.history.replaceState(null, "", url.toString());
  };

  // Phones: the settings button lives in the top bar (PhoneTopBar)
  const [phoneSlot, setPhoneSlot] = useState<HTMLElement | null>(null);
  useEffect(() => setPhoneSlot(document.getElementById("phone-header-slot")), []);

  const { data: pending = [] } = useQuery({
    queryKey: queryKeys.bookingRequestsPending,
    queryFn: () => bookingRequestsApi.pending(),
    refetchInterval: 12_000,
  });
  const { data: approved = [] } = useQuery({
    queryKey: ["booking-requests", "APPROVED"],
    queryFn: () => bookingRequestsApi.list("APPROVED"),
  });
  const { data: rejected = [] } = useQuery({
    queryKey: ["booking-requests", "REJECTED"],
    queryFn: () => bookingRequestsApi.list("REJECTED"),
  });

  const { data: facilities = [] } = useQuery({
    queryKey: queryKeys.facility,
    queryFn: () => facilityApi.list(),
  });
  const facility = useMemo(() => pickMainFacility(facilities), [facilities]);
  const { data: layout } = useQuery({
    queryKey: ["facility-layout", facility?.id],
    queryFn: () => facilityApi.layout(facility?.id),
    enabled: !!facility?.id,
  });
  const spaces = useMemo(() => seatSpacesOf(layout?.spaces || []), [layout?.spaces]);
  const allSpaces = layout?.spaces || [];

  const markedDays = useMemo(
    () => new Set([...pending, ...approved].map((r) => format(new Date(r.startAt), "yyyy-MM-dd"))),
    [pending, approved]
  );

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: queryKeys.bookingRequestsPending });
    queryClient.invalidateQueries({ queryKey: ["booking-requests"] });
  };
  // A double tap sends one decision, not two
  const once = (run: () => void) => {
    if (!queryClient.isMutating({ mutationKey: DECIDE })) run();
  };
  const approve = useMutation({
    mutationKey: DECIDE,
    mutationFn: (id: string) => bookingRequestsApi.approve(id),
    onSuccess: () => {
      toast.success("Réservation acceptée");
      invalidate();
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const reject = useMutation({
    mutationKey: DECIDE,
    mutationFn: (id: string) => bookingRequestsApi.reject(id),
    onSuccess: () => {
      toast.success("Réservation refusée");
      invalidate();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const cancel = useMutation({
    mutationKey: DECIDE,
    mutationFn: ({ id, keepFee }: { id: string; keepFee: boolean }) => bookingRequestsApi.cancel(id, keepFee),
    onSuccess: (res) => {
      toast.success(
        res.cancelFee ? `Réservation annulée · ${res.cancelFee} DT gardés en dette` : "Réservation annulée"
      );
      invalidate();
      queryClient.invalidateQueries({ queryKey: ["journal"] });
      queryClient.invalidateQueries({ queryKey: queryKeys.debtors });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const remove = useMutation({
    mutationKey: DECIDE,
    mutationFn: (id: string) => bookingRequestsApi.remove(id),
    onSuccess: () => {
      toast.success("Réservation supprimée");
      invalidate();
      queryClient.invalidateQueries({ queryKey: ["journal"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <Tabs value={isStaff && tab === "reglages" ? "demandes" : tab} onValueChange={changeTab} className="space-y-4">
      {phoneSlot && !isStaff
        ? createPortal(
            <button
              type="button"
              aria-label="Réglages des réservations"
              aria-pressed={tab === "reglages"}
              onClick={() => changeTab(tab === "reglages" ? "demandes" : "reglages")}
              className={cn(
                "grid h-11 w-11 shrink-0 place-items-center rounded-full shadow-sm transition-[background-color,color,transform] duration-200 active:scale-90 motion-reduce:transition-none",
                tab === "reglages" ? "bg-indigo-600 text-white" : "bg-card"
              )}
            >
              <SlidersHorizontal className="h-5 w-5" />
            </button>,
            phoneSlot
          )
        : null}
      <div className="flex flex-wrap items-center gap-4">
        <div className="flex-1 max-sm:hidden">
          <h1 className="text-2xl font-bold tracking-tight">Réservations</h1>
          <p className="text-sm text-muted-foreground">
            {tab === "demandes"
              ? "Demandes du mobile, avec les chaises exactes sur le plan"
              : tab === "jour"
                ? "Toute la salle, jour par jour"
                : "Frais, règles et photos vues par les visiteurs"}
          </p>
        </div>
        <TabsList className="h-11 rounded-xl p-1 max-sm:w-full max-sm:justify-start max-sm:gap-6 max-sm:rounded-none max-sm:bg-transparent max-sm:p-0">
          <TabsTrigger value="demandes" className={cn("h-9 gap-1.5 rounded-lg px-4 font-bold", PHONE_TAB)}>
            Demandes
            {pending.length ? (
              <span className="rounded-full bg-rose-600 px-1.5 text-[11px] font-extrabold text-white max-sm:hidden">{pending.length}</span>
            ) : null}
          </TabsTrigger>
          <TabsTrigger value="jour" className={cn("h-9 rounded-lg px-4 font-bold", PHONE_TAB)}>
            Plan du jour
          </TabsTrigger>
          {!isStaff ? (
            <TabsTrigger value="reglages" className="h-9 rounded-lg px-4 font-bold max-sm:hidden">
              Réglages &amp; photos
            </TabsTrigger>
          ) : null}
        </TabsList>
      </div>

      <TabsContent value="demandes" className="mt-0 data-[state=active]:animate-in data-[state=active]:fade-in-0">
        <DemandesView
          lists={{ PENDING: pending, APPROVED: approved, REJECTED: rejected }}
          spaces={allSpaces}
          mayWrite={mayWrite}
          onApprove={(id) => once(() => approve.mutate(id))}
          onReject={(id) => once(() => reject.mutate(id))}
          onDelete={(id) => once(() => remove.mutate(id))}
          onCancel={(id, keepFee) => once(() => cancel.mutate({ id, keepFee }))}
          busy={approve.isPending || reject.isPending || remove.isPending || cancel.isPending}
        />
      </TabsContent>
      <TabsContent value="jour" className="mt-0 data-[state=active]:animate-in data-[state=active]:fade-in-0">
        <DayPlanView spaces={spaces} daysAhead={facility?.reservationMaxDaysAhead ?? 14} markedDays={markedDays} />
      </TabsContent>
      {!isStaff ? (
        <TabsContent value="reglages" className="mt-0 data-[state=active]:animate-in data-[state=active]:fade-in-0">
          <ResaSettingsView facility={facility} spaces={spaces} />
        </TabsContent>
      ) : null}
    </Tabs>
  );
}
