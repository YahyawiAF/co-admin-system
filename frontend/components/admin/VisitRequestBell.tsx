"use client";

import { useEffect, useMemo, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, DoorOpen, X } from "lucide-react";
import { toast } from "sonner";
import { useOpenRequest } from "@/lib/use-open-request";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { SeatField, SeatPickerScreen } from "@/components/admin/seats/SeatPickerScreen";
import { useArrivalPopupsHeld } from "@/lib/arrival-screen";
import { useIsNarrow } from "@/lib/use-is-phone";
import { FloorPlanCanvas } from "@/components/admin/FloorPlanCanvas";
import {
  bookingApi,
  facilityApi,
  visitRequestsApi,
} from "@/lib/api/resources";
import { queryKeys } from "@/lib/query-client";
import { NewClientBadge } from "@/components/admin/NewClientPopup";
import { useRealtime } from "@/lib/realtime/RealtimeProvider";
import type { MobileSeatMode, SpaceSeat, VisitRequest } from "@/lib/types";
import {
  priceAllowsWholeIn,
  spacesForPrice,
} from "@/lib/space-occupy";
import { memberLabel as personLabel } from "@/lib/member-label";

function isHoursPoolRequest(req: VisitRequest | null) {
  return (
    req?.type === "SUBSCRIPTION" && req.price?.billingUnit === "HOURLY"
  );
}

/** Subscription whose tarif has "place réservée" on — only then a seat is required. */
function needsDedicatedSeat(req: VisitRequest | null) {
  return req?.type === "SUBSCRIPTION" && !!req.price?.reserveSeat;
}

function skipsSeat(req: VisitRequest | null) {
  if (!req) return false;
  if (req.type === "SUBSCRIPTION") return !needsDedicatedSeat(req);
  if (req.occupyWhole) return true;
  if (req.price?.occupyWhole && req.price?.occupySeat === false) return true;
  return false;
}

function wantsWholeSpace(req: VisitRequest | null) {
  if (!req) return false;
  return (
    !!req.occupyWhole ||
    (!!req.price?.occupyWhole && req.price?.occupySeat === false)
  );
}

function memberLabel(req: VisitRequest) {
  return personLabel(req.member);
}

export function VisitRequestBell({ openRequest = 0 }: { openRequest?: number }) {
  const [menuOpen, setMenuOpen] = useState(false);
  useOpenRequest(openRequest, () => setMenuOpen(true));
  const queryClient = useQueryClient();
  const { socket } = useRealtime();
  const [current, setCurrent] = useState<VisitRequest | null>(null);
  const [arrivalsOpen, setArrivalsOpen] = useState(false);
  const [focusArrivalId, setFocusArrivalId] = useState<string | null>(null);
  const [spaceId, setSpaceId] = useState<string | null>(null);
  const [seatLabel, setSeatLabel] = useState<string | null>(null);
  const [allowOverflow, setAllowOverflow] = useState(false);
  const narrow = useIsNarrow();
  const { held, ref: heldRef } = useArrivalPopupsHeld();
  const [picking, setPicking] = useState(false);

  const { data: pending = [] } = useQuery({
    queryKey: queryKeys.visitRequestsPending,
    queryFn: () => visitRequestsApi.pending(),
    refetchInterval: 10_000,
  });

  const { data: arrivals = [] } = useQuery({
    queryKey: queryKeys.visitArrivals,
    queryFn: () => visitRequestsApi.arrivals(),
    refetchInterval: 10_000,
  });

  const { data: layout } = useQuery({
    queryKey: ["facility-layout"],
    queryFn: () => facilityApi.layout(),
    enabled: !!current || arrivalsOpen,
  });
  const { data: occupancy } = useQuery({
    queryKey: ["facility-occupancy"],
    queryFn: () => facilityApi.occupancy(),
    enabled: !!current || arrivalsOpen,
  });
  const { data: bookings = [] } = useQuery({
    queryKey: ["bookings"],
    queryFn: () => bookingApi.list(),
    enabled: !!current || arrivalsOpen,
  });
  const { data: seatSettings } = useQuery({
    queryKey: ["mobile-seat-settings"],
    queryFn: () =>
      facilityApi.list().then(async (list) => {
        const f = list[0];
        return {
          mobileSeatMode: (f?.mobileSeatMode ||
            "ADMIN_ASSIGN") as MobileSeatMode,
          receptionAway: !!f?.receptionAway,
        };
      }),
  });
  const seatMode: MobileSeatMode =
    seatSettings?.mobileSeatMode || "ADMIN_ASSIGN";
  const needsAdminSeat =
    needsDedicatedSeat(current) ||
    (seatMode === "ADMIN_ASSIGN" && !skipsSeat(current));
  const autoSeat = seatMode === "AUTO_ASSIGN";

  const spaces = layout?.spaces || [];
  const priceForSpaces = current?.price || arrivals[0]?.price;
  const visibleSpaces = priceForSpaces
    ? spacesForPrice(spaces, priceForSpaces)
    : spaces;

  useEffect(() => {
    if (!visibleSpaces.length) {
      setSpaceId(null);
      return;
    }
    if (!spaceId || !visibleSpaces.some((s) => s.id === spaceId)) {
      setSpaceId(visibleSpaces[0].id);
    }
  }, [visibleSpaces, spaceId]);

  useEffect(() => {
    if (!socket) return;
    const invalidateAll = () => {
      queryClient.invalidateQueries({
        queryKey: queryKeys.visitRequestsPending,
      });
      queryClient.invalidateQueries({ queryKey: queryKeys.visitArrivals });
      queryClient.invalidateQueries({ queryKey: ["bookings"] });
      queryClient.invalidateQueries({ queryKey: ["facility-occupancy"] });
      queryClient.invalidateQueries({ queryKey: ["journal"] });
    };
    const onRequest = (payload: VisitRequest) => {
      invalidateAll();
      if (payload.status && payload.status !== "PENDING") return;
      setCurrent(payload);
      setArrivalsOpen(false);
      setSeatLabel(null);
      toast.info("Nouvelle demande de visite");
    };
    const onArrival = (payload: VisitRequest) => {
      invalidateAll();
      if (heldRef.current) return;
      setCurrent(null);
      setArrivalsOpen(true);
      setFocusArrivalId(payload.id);
      if (payload.spaceId) setSpaceId(payload.spaceId);
      toast.info("Nouvel arrivant (auto)");
    };
    const onResolved = (payload: {
      id?: string;
      status?: string;
      autoApproved?: boolean;
    }) => {
      invalidateAll();
      if (payload.autoApproved && !heldRef.current) {
        setCurrent(null);
        setArrivalsOpen(true);
        if (payload.id) setFocusArrivalId(payload.id);
      } else if (current?.id === payload.id) {
        setCurrent(null);
      }
    };
    socket.on("visit_request", onRequest);
    socket.on("visit_arrival", onArrival);
    socket.on("visit_request_resolved", onResolved);
    return () => {
      socket.off("visit_request", onRequest);
      socket.off("visit_arrival", onArrival);
      socket.off("visit_request_resolved", onResolved);
    };
  }, [socket, queryClient, current?.id]);

  useEffect(() => {
    if (!pending.length) {
      setCurrent((prev) => (prev?.status === "PENDING" ? null : prev));
      return;
    }
    setCurrent((prev) => {
      if (prev && pending.some((p) => p.id === prev.id)) return prev;
      if (arrivalsOpen) return prev;
      return pending[0];
    });
  }, [pending, arrivalsOpen]);

  useEffect(() => {
    if (arrivals.length && !arrivalsOpen && !current) {
      // keep closed until socket/user opens — don't force open on refresh
    }
    if (!arrivals.length && arrivalsOpen) {
      setArrivalsOpen(false);
      setFocusArrivalId(null);
    }
  }, [arrivals.length, arrivalsOpen, current]);

  const focusArrival =
    arrivals.find((a) => a.id === focusArrivalId) || arrivals[0] || null;

  useEffect(() => {
    if (!arrivalsOpen || !focusArrival) return;
    if (focusArrival.spaceId) setSpaceId(focusArrival.spaceId);
  }, [arrivalsOpen, focusArrival?.id, focusArrival?.spaceId]);

  const bookedBySeat = useMemo(() => {
    const map = new Map<string, (typeof bookings)[0]>();
    for (const b of bookings) {
      if (!b.isBooked) continue;
      if (b.spaceId && spaceId && b.spaceId !== spaceId) continue;
      map.set(b.seatId, b);
    }
    return map;
  }, [bookings, spaceId]);

  const isFull = occupancy?.isFull ?? false;
  const showOverflow = isFull || allowOverflow;

  const spaceStats = useMemo(() => {
    return visibleSpaces.map((space) => {
      const seats = [
        ...(space.seats || []).filter((s) => s.isActive),
        ...(space.tables || []).flatMap((t) =>
          (t.seats || []).filter((s) => s.isActive)
        ),
      ];
      const byId = new Map(seats.map((s) => [s.id, s]));
      const unique = [...byId.values()];
      const normal = unique.filter((s) => !s.isOverflow);
      const overflow = unique.filter((s) => s.isOverflow);
      const freeNormal = normal.filter((s) => !bookedBySeat.has(s.label)).length;
      const freeOverflow = overflow.filter(
        (s) => !bookedBySeat.has(s.label)
      ).length;
      return {
        space,
        freeNormal,
        freeOverflow,
        normalTotal: normal.length,
        overflowTotal: overflow.length,
      };
    });
  }, [visibleSpaces, bookedBySeat]);

  const activeSpace = useMemo(() => {
    const raw =
      visibleSpaces.find((s) => s.id === spaceId) || visibleSpaces[0] || null;
    if (!raw) return null;
    if (showOverflow) return raw;
    return {
      ...raw,
      seats: (raw.seats || []).filter((s) => !s.isOverflow),
      tables: (raw.tables || []).map((t) => ({
        ...t,
        seats: (t.seats || []).filter((s) => !s.isOverflow),
      })),
    };
  }, [visibleSpaces, spaceId, showOverflow]);

  const canBookWhole =
    !!current?.price &&
    !!activeSpace &&
    (wantsWholeSpace(current) ||
      priceAllowsWholeIn(current.price, activeSpace));

  const selectedSeatId = useMemo(() => {
    if (!seatLabel || !activeSpace) return null;
    const all = [
      ...(activeSpace.seats || []),
      ...(activeSpace.tables || []).flatMap((t) => t.seats || []),
    ];
    return all.find((s) => s.label === seatLabel)?.id || null;
  }, [seatLabel, activeSpace]);

  const arrivalSeatIds = useMemo(() => {
    if (!activeSpace || !arrivals.length) return [] as string[];
    const labels = new Set(
      arrivals
        .filter((a) => !a.spaceId || a.spaceId === activeSpace.id)
        .map((a) => a.seatLabel)
        .filter(Boolean) as string[]
    );
    const all = [
      ...(activeSpace.seats || []),
      ...(activeSpace.tables || []).flatMap((t) => t.seats || []),
    ];
    return all.filter((s) => labels.has(s.label)).map((s) => s.id);
  }, [activeSpace, arrivals]);

  const focusArrivalSeatId = useMemo(() => {
    if (!focusArrival?.seatLabel || !activeSpace) return null;
    const all = [
      ...(activeSpace.seats || []),
      ...(activeSpace.tables || []).flatMap((t) => t.seats || []),
    ];
    return all.find((s) => s.label === focusArrival.seatLabel)?.id || null;
  }, [focusArrival, activeSpace]);

  const approve = useMutation({
    mutationFn: ({
      id,
      seatLabel: seat,
      occupyWhole,
    }: {
      id: string;
      seatLabel?: string;
      occupyWhole?: boolean;
    }) =>
      visitRequestsApi.approve(id, {
        seatLabel: occupyWhole ? undefined : seat,
        spaceId: spaceId || undefined,
        occupyWhole,
      }),
    onSuccess: (_d, vars) => {
      toast.success(
        vars.seatLabel
          ? `Confirmé · place ${vars.seatLabel}`
          : "Demande confirmée"
      );
      queryClient.invalidateQueries({
        queryKey: queryKeys.visitRequestsPending,
      });
      queryClient.invalidateQueries({ queryKey: ["journal"] });
      queryClient.invalidateQueries({ queryKey: ["bookings"] });
      queryClient.invalidateQueries({ queryKey: ["facility-occupancy"] });
      setCurrent(null);
      setSeatLabel(null);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const reject = useMutation({
    mutationFn: (id: string) => visitRequestsApi.reject(id),
    onSuccess: () => {
      toast.message("Demande refusée");
      queryClient.invalidateQueries({
        queryKey: queryKeys.visitRequestsPending,
      });
      setCurrent(null);
      setSeatLabel(null);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const ackArrivals = useMutation({
    mutationFn: (ids?: string[]) => visitRequestsApi.acknowledgeArrivals(ids),
    onSuccess: (res, ids) => {
      toast.success(
        res.acknowledged > 1
          ? `${res.acknowledged} arrivants marqués comme reçus`
          : "Arrivant marqué comme reçu"
      );
      queryClient.invalidateQueries({ queryKey: queryKeys.visitArrivals });
      if (!ids?.length || ids.length >= arrivals.length) {
        setArrivalsOpen(false);
        setFocusArrivalId(null);
      }
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const busy =
    approve.isPending || reject.isPending || ackArrivals.isPending;
  const bellCount = pending.length + arrivals.length;

  const pickSeat = (seat: SpaceSeat) => {
    if (arrivalsOpen) return;
    if (seat.isOverflow && !showOverflow) return;
    const booking = bookedBySeat.get(seat.label);
    if (booking) {
      toast.error("Cette place est déjà prise");
      return;
    }
    setSeatLabel(seat.label);
  };

  const pendingDialogOpen =
    !!current && current.status === "PENDING" && !arrivalsOpen && !held;

  return (
    <>
      <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" className="relative" title="Demandes d’entrée" aria-label="Demandes d’entrée">
            <DoorOpen className="h-5 w-5" />
            {bellCount > 0 ? (
              <Badge className="absolute -right-1 -top-1 h-5 min-w-5 justify-center rounded-full border-2 border-card bg-rose-600 px-1 text-[10px] text-white hover:bg-rose-600">
                {bellCount}
              </Badge>
            ) : null}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-80">
          <DropdownMenuLabel>
            {pending.length
              ? `${pending.length} demande(s) en attente`
              : "Aucune demande en attente"}
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          {arrivals.length ? (
            <>
              <button
                type="button"
                className="flex w-full items-center justify-between px-2 py-2 text-left text-sm hover:bg-muted/60"
                onClick={() => {
                  setCurrent(null);
                  setArrivalsOpen(true);
                  setFocusArrivalId(arrivals[0]?.id || null);
                }}
              >
                <span className="font-medium text-primary">
                  {arrivals.length} arrivant(s) auto
                </span>
                <Badge variant="secondary">Voir</Badge>
              </button>
              <DropdownMenuSeparator />
            </>
          ) : null}
          {pending.map((req) => (
            <div
              key={req.id}
              className="flex items-start justify-between gap-2 px-2 py-2"
            >
              <button
                type="button"
                className="min-w-0 flex-1 text-left text-sm"
                onClick={() => {
                  setArrivalsOpen(false);
                  setCurrent(req);
                  setSeatLabel(null);
                }}
              >
                <p className="truncate font-medium">{memberLabel(req)}</p>
                <p className="truncate text-muted-foreground">
                  {req.price?.name} · {req.type}
                </p>
              </button>
              <div className="flex shrink-0 gap-1">
                <Button
                  size="icon"
                  variant="ghost"
                  className="h-8 w-8 text-green-600"
                  disabled={busy}
                  onClick={() => {
                    if (needsDedicatedSeat(req)) {
                      setArrivalsOpen(false);
                      setCurrent(req);
                      setSeatLabel(null);
                      toast.message("Choisissez la place réservée");
                      return;
                    }
                    if (seatMode === "ADMIN_ASSIGN" && !skipsSeat(req)) {
                      setArrivalsOpen(false);
                      setCurrent(req);
                      setSeatLabel(null);
                      toast.message("Choisissez une place sur le plan");
                      return;
                    }
                    approve.mutate({ id: req.id });
                  }}
                >
                  <Check className="h-4 w-4" />
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  className="h-8 w-8 text-destructive"
                  disabled={busy}
                  onClick={() => reject.mutate(req.id)}
                >
                  <X className="h-4 w-4" />
                </Button>
              </div>
            </div>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>

      <SeatPickerScreen
        open={picking && pendingDialogOpen && narrow}
        onOpenChange={setPicking}
        title={current ? memberLabel(current) : "Place"}
        onlySpaces={visibleSpaces.map((s) => s.id)}
        memberId={current?.memberId}
        value={seatLabel && spaceId ? [{ label: seatLabel, spaceId }] : undefined}
        action={(label) => `Choisir la place ${label}`}
        onConfirm={([seat]) => {
          setSpaceId(seat.spaceId);
          setSeatLabel(seat.label);
          setPicking(false);
        }}
      />

      {/* Pending approve / assign seat */}
      <Dialog
        open={pendingDialogOpen}
        onOpenChange={(o) => {
          if (!o) {
            setCurrent(null);
            setSeatLabel(null);
          }
        }}
      >
        <DialogContent className="flex h-[min(94vh,900px)] w-[96vw] max-w-6xl flex-col gap-3 overflow-hidden sm:max-w-6xl">
          <DialogHeader>
            <DialogTitle className="flex flex-wrap items-center gap-2">
              Demande de visite
              <Badge variant="outline" className="font-normal">
                {needsAdminSeat
                  ? "Place : admin"
                  : autoSeat
                    ? "Place : auto"
                    : "Place : visiteur"}
              </Badge>
            </DialogTitle>
          </DialogHeader>
          {current ? (
            <div className="grid min-h-0 flex-1 gap-4 overflow-hidden text-sm lg:grid-cols-[1.35fr_1fr]">
              {narrow ? (
                <SeatField labels={seatLabel ? [seatLabel] : []} onOpen={() => setPicking(true)} />
              ) : null}
              <div className="flex min-h-0 flex-col gap-2 max-md:hidden">
                <div className="flex flex-wrap gap-2">
                  {spaceStats.map(
                    ({
                      space,
                      freeNormal,
                      freeOverflow,
                      normalTotal,
                      overflowTotal,
                    }) => (
                      <Button
                        key={space.id}
                        size="sm"
                        variant={
                          activeSpace?.id === space.id ? "default" : "outline"
                        }
                        onClick={() => {
                          setSpaceId(space.id);
                          setSeatLabel(null);
                        }}
                      >
                        {space.name}
                        <span className="ml-1 opacity-80">
                          {freeNormal}/{normalTotal}
                          {overflowTotal
                            ? ` · X${freeOverflow}/${overflowTotal}`
                            : ""}
                        </span>
                      </Button>
                    )
                  )}
                </div>
                <p className="text-xs text-muted-foreground">
                  {activeSpace?.name || "Espace"} — cliquez une place libre
                  {seatLabel ? (
                    <span className="font-medium text-foreground">
                      {" "}
                      · sélection : {seatLabel}
                    </span>
                  ) : null}
                </p>
                <div className="min-h-0 flex-1 overflow-hidden rounded-lg border bg-muted/20 p-1">
                  {activeSpace ? (
                    <FloorPlanCanvas
                      space={activeSpace}
                      bookings={bookings}
                      editMode={false}
                      variant="picker"
                      className="h-full min-h-[min(50vh,480px)]"
                      selectedSeatId={selectedSeatId}
                      onSelectSeat={pickSeat}
                    />
                  ) : (
                    <p className="p-4 text-muted-foreground">
                      Aucun plan d&apos;espace configuré.
                    </p>
                  )}
                </div>
              </div>

              <div className="flex min-h-0 flex-col gap-3 overflow-y-auto">
                <div className="grid gap-1 sm:grid-cols-1">
                  <p>
                    <span className="text-muted-foreground">Visiteur : </span>
                    {memberLabel(current)}
                  </p>
                  <p>
                    <span className="text-muted-foreground">Téléphone : </span>
                    {current.member?.phone || "—"}
                  </p>
                  <p>
                    <span className="text-muted-foreground">Forfait : </span>
                    {current.price?.name} ({current.price?.price} DT)
                  </p>
                  <p>
                    <span className="text-muted-foreground">Type : </span>
                    {current.type}
                  </p>
                </div>

                {occupancy ? (
                  <div className="flex flex-wrap gap-2">
                    <Badge variant="secondary">
                      Places {occupancy.normalOccupied}/
                      {occupancy.normalCapacity}
                    </Badge>
                    {occupancy.overflowCapacity > 0 ? (
                      <Badge variant="outline">
                        Overflow {occupancy.overflowOccupied}/
                        {occupancy.overflowCapacity}
                      </Badge>
                    ) : null}
                    {isFull ? (
                      <Badge className="bg-rose-600">Complet</Badge>
                    ) : null}
                  </div>
                ) : null}

                <div className="space-y-2 rounded-lg border p-3">
                  <p className="text-xs font-semibold uppercase text-muted-foreground">
                    Places restantes par espace
                  </p>
                  {!isFull ? (
                    <label className="flex items-center gap-2 text-xs text-muted-foreground">
                      <input
                        type="checkbox"
                        checked={allowOverflow}
                        onChange={(e) => setAllowOverflow(e.target.checked)}
                      />
                      Afficher places overflow
                    </label>
                  ) : null}
                  <p className="text-xs text-muted-foreground">
                    {needsDedicatedSeat(current)
                      ? "Abonnement avec place réservée : choisissez sa place (toujours à lui)."
                      : current?.type === "SUBSCRIPTION"
                        ? "Abonnement sans place réservée : confirmez directement. La place est attribuée à chaque venue, comme un visiteur. Si le client est déjà présent, sa session passe sur l’abonnement."
                        : needsAdminSeat
                          ? "Mode admin : sélectionnez une place puis confirmez."
                          : autoSeat
                            ? "Mode auto : une place libre sera attribuée à la confirmation."
                            : "Mode visiteur : le client choisira sa place après confirmation."}
                  </p>
                </div>
              </div>
            </div>
          ) : null}
          <DialogFooter className="gap-2 sm:justify-between">
            <Button
              variant="outline"
              disabled={busy || !current}
              onClick={() => current && reject.mutate(current.id)}
            >
              Refuser
            </Button>
            <div className="flex flex-wrap gap-2">
              {canBookWhole && current ? (
                <Button
                  variant={wantsWholeSpace(current) ? "default" : "secondary"}
                  disabled={busy || !(spaceId || current.spaceId)}
                  onClick={() =>
                    approve.mutate({
                      id: current.id,
                      occupyWhole: true,
                    })
                  }
                >
                  Réserver tout l’espace
                </Button>
              ) : null}
              {!needsAdminSeat && !wantsWholeSpace(current) ? (
                <Button
                  disabled={busy || !current}
                  onClick={() => current && approve.mutate({ id: current.id })}
                >
                  {autoSeat ? "Confirmer (place auto)" : "Confirmer"}
                </Button>
              ) : null}
              {!wantsWholeSpace(current) &&
              (needsAdminSeat || (seatLabel && !skipsSeat(current))) ? (
                <Button
                  disabled={busy || !current || (needsAdminSeat && !seatLabel)}
                  onClick={() => {
                    if (!current) return;
                    if (needsAdminSeat && !seatLabel) {
                      toast.error("Sélectionnez une place");
                      return;
                    }
                    approve.mutate({
                      id: current.id,
                      seatLabel: seatLabel || undefined,
                    });
                  }}
                >
                  {needsAdminSeat
                    ? "Confirmer + place"
                    : "Confirmer avec cette place"}
                </Button>
              ) : null}
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Auto arrivals: acknowledge reception saw them */}
      <Dialog
        open={arrivalsOpen && arrivals.length > 0 && !held}
        onOpenChange={(o) => {
          if (!o) {
            setArrivalsOpen(false);
            setFocusArrivalId(null);
          }
        }}
      >
        <DialogContent className="flex h-[min(94vh,900px)] w-[96vw] max-w-6xl flex-col gap-3 overflow-hidden sm:max-w-6xl">
          <DialogHeader>
            <DialogTitle className="flex flex-wrap items-center gap-2">
              Nouveaux arrivants
              <Badge variant="secondary" className="font-normal">
                Auto check-in
              </Badge>
            </DialogTitle>
          </DialogHeader>
          <div className="grid min-h-0 flex-1 gap-4 overflow-hidden text-sm lg:grid-cols-[1.35fr_1fr]">
            {/* Phones: each arrival below says its place */}
            <div className="flex min-h-0 flex-col gap-2 max-md:hidden">
              <div className="flex flex-wrap gap-2">
                {spaces.map((space) => {
                  const n = arrivals.filter(
                    (a) => a.spaceId === space.id || (!a.spaceId && !spaceId)
                  ).length;
                  return (
                    <Button
                      key={space.id}
                      size="sm"
                      variant={
                        activeSpace?.id === space.id ? "default" : "outline"
                      }
                      onClick={() => setSpaceId(space.id)}
                    >
                      {space.name}
                      {n ? (
                        <span className="ml-1 opacity-80">· {n}</span>
                      ) : null}
                    </Button>
                  );
                })}
              </div>
              <p className="text-xs text-muted-foreground">
                Places des arrivants mises en évidence sur le plan.
                {focusArrival?.seatLabel ? (
                  <span className="font-medium text-foreground">
                    {" "}
                    · focus : {focusArrival.seatLabel}
                  </span>
                ) : null}
              </p>
              <div className="min-h-0 flex-1 overflow-hidden rounded-lg border bg-muted/20 p-1">
                {activeSpace ? (
                  <FloorPlanCanvas
                    space={activeSpace}
                    bookings={bookings}
                    editMode={false}
                    variant="picker"
                    className="h-full min-h-[min(50vh,480px)]"
                    selectedSeatId={focusArrivalSeatId}
                    selectedSeatIds={arrivalSeatIds}
                    onSelectSeat={() => undefined}
                  />
                ) : (
                  <p className="p-4 text-muted-foreground">
                    Aucun plan d&apos;espace configuré.
                  </p>
                )}
              </div>
            </div>

            <div className="flex min-h-0 flex-col gap-3 overflow-y-auto">
              <p className="text-xs text-muted-foreground">
                Check-in déjà fait. Marquez « Reçu » quand l’accueil a vu le
                visiteur.
              </p>
              <div className="space-y-2">
                {arrivals.map((a) => {
                  const active = focusArrival?.id === a.id;
                  return (
                    <button
                      key={a.id}
                      type="button"
                      className={`w-full rounded-lg border px-3 py-2 text-left transition-colors ${
                        active
                          ? "border-primary bg-primary/5"
                          : a.isFirstVisit
                            ? "border-violet-200 bg-violet-50/70 hover:bg-violet-50 dark:border-violet-900 dark:bg-violet-950/30"
                            : "hover:bg-muted/50"
                      }`}
                      onClick={() => {
                        setFocusArrivalId(a.id);
                        if (a.spaceId) setSpaceId(a.spaceId);
                      }}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="flex min-w-0 items-center gap-1.5 font-medium">
                            <span className="truncate">{memberLabel(a)}</span>
                            {a.isFirstVisit ? (
                              <NewClientBadge label="1re visite" />
                            ) : null}
                          </p>
                          <p className="truncate text-xs text-muted-foreground">
                            {a.price?.name || "—"}
                            {a.member?.phone ? ` · ${a.member.phone}` : ""}
                          </p>
                        </div>
                        <Badge variant="outline">
                          {a.seatLabel || "Sans place"}
                        </Badge>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
          <DialogFooter className="gap-2 sm:justify-between">
            <Button
              variant="outline"
              disabled={busy || !focusArrival}
              onClick={() =>
                focusArrival && ackArrivals.mutate([focusArrival.id])
              }
            >
              Reçu (celui-ci)
            </Button>
            <Button
              disabled={busy || !arrivals.length}
              onClick={() => ackArrivals.mutate(undefined)}
            >
              Tous reçus ({arrivals.length})
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
