"use client";

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { addDays, format, setHours as setHoursOfDay, setMinutes, startOfDay } from "date-fns";
import { fr } from "date-fns/locale";
import { CalendarPlus } from "lucide-react";
import { toast } from "sonner";
import Fuse from "fuse.js";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useIsPhone } from "@/lib/use-is-phone";
import { useOpenRequest } from "@/lib/use-open-request";
import { cn } from "@/lib/utils";
import {
  facilityApi,
  journalApi,
  membersApi,
  mobileApi,
  pricesApi,
  bookingApi,
} from "@/lib/api/resources";
import { BOOKING_EVENT_KEY } from "@/lib/facility-spaces";
import { queryKeys } from "@/lib/query-client";
import { useAuth } from "@/lib/auth/AuthContext";
import { type Member, type SeatOccupant } from "@/lib/types";
import { memberDiscountPercent } from "@/lib/member-discount";
import { isJournalPack, memberDisplayName } from "@/lib/journal-utils";
import { formatTarifPrice, isHourlyVisitTarif } from "@/lib/tarif-labels";
import {
  VisitTarifSpacePickers,
  visitOccupyPayload,
  type OccupyMode,
  type ReserveKind,
} from "@/components/admin/VisitTarifSpacePickers";
import { CheckInOccupancyStep } from "@/components/admin/CheckInOccupancyStep";
import { Badge } from "@/components/ui/badge";
import { parseMemberRef } from "@/lib/member-label";

const STEP_TAB =
  "rounded-t-md rounded-b-none border border-b-0 px-4 data-[state=inactive]:bg-muted/50 max-sm:h-11 max-sm:rounded-xl max-sm:border-0 max-sm:px-1 max-sm:text-[13px] max-sm:font-semibold max-sm:transition-[background-color,color,box-shadow] max-sm:duration-200 max-sm:data-[state=inactive]:bg-transparent max-sm:data-[state=active]:bg-indigo-600 max-sm:data-[state=active]:text-white max-sm:data-[state=active]:shadow-md motion-reduce:transition-none";
const RESERVE = ["reserve-visit"];

type Props = {
  journalDate: Date;
  onDone?: () => void;
  openRequest?: number;
};

export function ReservationPanel({ journalDate, onDone, openRequest = 0 }: Props) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const isPhone = useIsPhone();
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState("visitor");

  const defaultDate = useMemo(() => {
    const today = startOfDay(new Date());
    const viewed = startOfDay(journalDate);
    if (viewed.getTime() > today.getTime()) return format(viewed, "yyyy-MM-dd");
    return format(addDays(today, 1), "yyyy-MM-dd");
  }, [journalDate]);

  const [mode, setMode] = useState<"existing" | "new">("existing");
  const [search, setSearch] = useState("");
  const [member, setMember] = useState<Member | null>(null);
  const [priceId, setPriceId] = useState("");
  const [reservationDate, setReservationDate] = useState(defaultDate);
  const [newPhone, setNewPhone] = useState("");
  const [newName, setNewName] = useState("");
  const [reserveKind, setReserveKind] = useState<ReserveKind>("none");
  const [spaceId, setSpaceId] = useState("");
  const [hours, setHours] = useState("");
  const [tableId, setTableId] = useState("");
  const [occupyMode, setOccupyMode] = useState<OccupyMode>("bureau");
  const [seatLabel, setSeatLabel] = useState("");
  const [seatLabels, setSeatLabels] = useState<string[]>([]);
  const [seatSpaceId, setSeatSpaceId] = useState<string | null>(null);
  const [blockers, setBlockers] = useState<SeatOccupant[]>([]);

  const { data: membersRaw } = useQuery({
    queryKey: queryKeys.members,
    queryFn: () => membersApi.list(),
  });
  const { data: prices = [] } = useQuery({
    queryKey: queryKeys.prices,
    queryFn: () => pricesApi.list(),
  });
  const { data: layout } = useQuery({
    queryKey: ["facility-layout"],
    queryFn: () => facilityApi.layout(),
  });

  const members = useMemo(
    () => (Array.isArray(membersRaw) ? membersRaw : []),
    [membersRaw]
  );

  const filteredMembers = useMemo(() => {
    if (!search || search.length < 2) return members.slice(0, 12);
    const fuse = new Fuse(members, {
      keys: ["firstName", "lastName", "phone", "visitorNumber", "ref"],
      threshold: 0.3,
    });
    // The reference said at the desk: that person first
    const ref = parseMemberRef(search);
    const owner = ref ? members.find((m) => m.ref === ref) : undefined;
    const found = fuse.search(search).map((r) => r.item);
    return (owner ? [owner, ...found.filter((m) => m.id !== owner.id)] : found).slice(0, 12);
  }, [members, search]);

  const journeePacks = useMemo(() => {
    const spaces = layout?.spaces || [];
    const hasSeats = spaces.some(
      (s) =>
        (s.seats || []).length > 0 ||
        (s.tables || []).some((t) => (t.seats || []).length > 0)
    );
    const ids = new Set(spaces.map((s) => s.id));
    return prices.filter((p) => {
      if (p.isActive === false) return false;
      if (!isJournalPack(p)) return false;
      const cat = p.category || "JOURNEE";
      if (cat === "ABONNEMENT") return false;
      if (p.spaceId && !ids.has(p.spaceId)) return false;
      if (cat === "JOURNEE") return hasSeats;
      return true;
    });
  }, [prices, layout?.spaces]);

  // No default: the list order changes between loads, so a forgotten tarif booked a random price
  const selectedPack = journeePacks.find((p) => p.id === priceId);

  const minDate = format(startOfDay(new Date()), "yyyy-MM-dd");
  const isToday = reservationDate === format(new Date(), "yyyy-MM-dd");

  const reset = () => {
    setMember(null);
    setSearch("");
    setNewPhone("");
    setNewName("");
    setPriceId("");
    setMode("existing");
    setReservationDate(defaultDate);
    setStep("visitor");
    setReserveKind("none");
    setSpaceId("");
    setHours("");
    setTableId("");
    setOccupyMode("bureau");
    setSeatLabel("");
    setSeatLabels([]);
    setBlockers([]);
  };

  const onReserve = (kind: ReserveKind, id?: string, table?: string) => {
    setReserveKind(kind);
    setSpaceId(id || "");
    setTableId(table || "");
  };

  const reserve = useMutation({
    mutationKey: RESERVE,
    mutationFn: async () => {
      let memberId = member?.id;
      let host = member;
      if (mode === "new") {
        const created = await membersApi.create({
          phone: newPhone,
          firstName: newName || undefined,
        });
        memberId = created.id;
        host = created;
      }
      if (!memberId) throw new Error("Membre requis");

      const pack = selectedPack;
      if (!pack) throw new Error("Forfait requis");

      const occupy = visitOccupyPayload(
        occupyMode,
        reserveKind,
        spaceId,
        tableId,
        seatLabel,
        seatLabels
      );
      const billedHours =
        pack && isHourlyVisitTarif(pack) && Number(hours) > 0
          ? Number(hours)
          : pack && isHourlyVisitTarif(pack) && pack.durationHours
            ? pack.durationHours
            : null;
      const discountPct = memberDiscountPercent(host, pack);
      const raw = isHourlyVisitTarif(pack)
        ? billedHours
          ? pack.price * billedHours
          : 0
        : pack.price;
      const payedAmount = Math.round(raw * (1 - discountPct / 100) * 100) / 100;

      const day = startOfDay(new Date(`${reservationDate}T12:00:00`));
      const registredTime = setMinutes(setHoursOfDay(day, 9), 0);
      const groupVisitId =
        occupyMode === "group" && seatLabels.length > 1
          ? crypto.randomUUID()
          : undefined;
      const extraCount =
        occupyMode === "group" ? Math.max(0, seatLabels.length - 1) : 0;

      const journal = await journalApi.create({
        memberID: memberId,
        priceId: pack.id,
        registredTime: registredTime.toISOString(),
        leaveTime: null,
        isPayed: false,
        isReservation: true,
        payedAmount,
        createdbyUserID: user?.id,
        groupVisitId,
      });

      for (let i = 0; i < extraCount; i++) {
        await journalApi.create({
          isAnonymous: true,
          guestName: `${host?.firstName || "Groupe"} · ${seatLabels[i + 1]}`,
          priceId: pack.id,
          registredTime: registredTime.toISOString(),
          leaveTime: null,
          isPayed: false,
          isReservation: true,
          payedAmount,
          createdbyUserID: user?.id,
          groupVisitId,
        });
      }

      if (isToday) {
        const labels = occupy.seatLabels?.length
          ? occupy.seatLabels
          : occupy.seatLabel
            ? [occupy.seatLabel]
            : [];
        if (labels.length) {
          await bookingApi.create({
            eventKey: BOOKING_EVENT_KEY,
            seats: labels,
            memberId,
            spaceId: occupy.spaceId ?? seatSpaceId ?? undefined,
          });
        } else if (occupy.spaceId || occupy.reserveKind || occupy.tableId) {
          await mobileApi.bookSpace({
            memberId,
            spaceId: occupy.spaceId,
            kind: occupy.reserveKind as "open" | "salle" | "all" | undefined,
            tableId: occupy.tableId,
          });
        }
      }

      return journal;
    },
    onSuccess: () => {
      toast.success(
        isToday
          ? "Réservation enregistrée (places bloquées)"
          : "Réservation enregistrée — les places seront à bloquer le jour J"
      );
      queryClient.invalidateQueries({ queryKey: ["journal"] });
      reset();
      setOpen(false);
      onDone?.();
    },
    onError: (e: Error & { occupants?: SeatOccupant[] }) => {
      if (e.occupants?.length) {
        setBlockers(e.occupants);
        setStep("space");
      }
      toast.error(e.message);
    },
  });

  const hasVisitor = mode === "existing" ? !!member : !!newPhone;
  const canSubmit = hasVisitor && !!selectedPack;

  /** One booking per tap: a fast double tap arrives before the button is disabled. */
  const submit = () => {
    if (hasVisitor && !selectedPack) {
      setStep("tarif");
      return;
    }
    if (!canSubmit || queryClient.isMutating({ mutationKey: RESERVE })) return;
    reserve.mutate();
  };

  const today = startOfDay(new Date());
  const quickDays = [0, 1, 2].map((n) => {
    const d = addDays(today, n);
    return {
      iso: format(d, "yyyy-MM-dd"),
      label: n === 0 ? "Aujourd'hui" : n === 1 ? "Demain" : format(d, "EEE d MMM", { locale: fr }),
    };
  });
  const summary = [
    mode === "existing" ? member && memberDisplayName(member) : newName.trim() || newPhone.trim(),
    reservationDate && format(new Date(`${reservationDate}T12:00:00`), "EEE d MMM", { locale: fr }),
    selectedPack && `${selectedPack.name} ${formatTarifPrice(selectedPack)}`,
  ]
    .filter(Boolean)
    .join(" · ");

  const toggle = (v: boolean) => {
    setOpen(v);
    if (v) setReservationDate(defaultDate);
    else reset();
  };
  useOpenRequest(openRequest, () => toggle(true));

  return (
    <Dialog
      open={open}
      onOpenChange={toggle}
    >
      <DialogTrigger asChild>
        <Button variant="outline" size="lg">
          <CalendarPlus className="mr-2 h-4 w-4" />
          Réservation
        </Button>
      </DialogTrigger>
      <DialogContent className="flex h-[90vh] max-h-[90vh] w-[96vw] max-w-5xl flex-col gap-0 overflow-hidden p-0 max-sm:inset-0 max-sm:h-[100dvh] max-sm:max-h-none max-sm:w-screen max-sm:max-w-none max-sm:translate-x-0 max-sm:translate-y-0 max-sm:border-0 max-sm:[&>button]:right-4 max-sm:[&>button]:top-[calc(0.875rem+env(safe-area-inset-top))] max-sm:[&>button]:rounded-full max-sm:[&>button]:bg-white/20 max-sm:[&>button]:p-1.5 max-sm:[&>button]:text-white max-sm:[&>button]:opacity-100">
        <div className="border-b bg-muted/40 px-6 py-4 pr-12 max-sm:shrink-0 max-sm:border-0 max-sm:bg-gradient-to-br max-sm:from-indigo-700 max-sm:via-indigo-600 max-sm:to-violet-600 max-sm:px-4 max-sm:pb-3.5 max-sm:pt-[calc(0.875rem+env(safe-area-inset-top))] max-sm:text-white">
          <DialogHeader className="max-sm:text-left">
            <DialogTitle className="text-xl max-sm:flex max-sm:items-center max-sm:gap-2 max-sm:font-extrabold">
              <CalendarPlus className="h-6 w-6 sm:hidden" />
              Réservation</DialogTitle>
            <DialogDescription className="max-sm:sr-only">
              Date, visiteur, tarif par catégorie, puis un clic pour réserver
              open space, salle ou tout le space.
            </DialogDescription>
          </DialogHeader>
        </div>

        <Tabs
          value={step}
          onValueChange={setStep}
          className="flex min-h-0 flex-1 flex-col"
        >
          <div className="border-b px-4 pt-2 max-sm:px-3 max-sm:pb-2">
            <TabsList className="h-11 w-full justify-start gap-1 rounded-none bg-transparent p-0 max-sm:grid max-sm:h-auto max-sm:grid-cols-3 max-sm:rounded-2xl max-sm:bg-muted max-sm:p-1">
              <TabsTrigger
                value="visitor"
                className={STEP_TAB}
              >
                {isPhone ? "Visiteur" : "1. Date & visiteur"}
              </TabsTrigger>
              <TabsTrigger
                value="tarif"
                className={STEP_TAB}
              >
                {isPhone ? "Tarif" : "2. Tarif"}
              </TabsTrigger>
              <TabsTrigger
                value="space"
                className={STEP_TAB}
              >
                {isPhone ? "Espace" : "3. Espace"}
              </TabsTrigger>
            </TabsList>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4 max-sm:overscroll-contain max-sm:px-4">
            <TabsContent value="visitor" className="mt-0 space-y-4 max-sm:data-[state=active]:animate-in max-sm:data-[state=active]:fade-in-0 max-sm:data-[state=active]:duration-200 motion-reduce:animate-none">
              <div className="space-y-2">
                <Label htmlFor="reservationDate">Date de la réservation</Label>
                <div className="grid grid-cols-3 gap-2 sm:hidden">
                  {quickDays.map((d) => (
                    <button
                      key={d.iso}
                      type="button"
                      aria-pressed={reservationDate === d.iso}
                      onClick={() => setReservationDate(d.iso)}
                      className={cn(
                        "h-11 rounded-xl border text-[13px] font-semibold transition-colors duration-150 motion-reduce:transition-none",
                        reservationDate === d.iso ? "border-indigo-600 bg-indigo-600 text-white" : "bg-card"
                      )}
                    >
                      {d.label}
                    </button>
                  ))}
                </div>
                <Input
                  id="reservationDate"
                  type="date"
                  min={minDate}
                  value={reservationDate}
                  onChange={(e) => setReservationDate(e.target.value)}
                  className="max-w-xs max-sm:h-11 max-sm:max-w-none max-sm:rounded-xl"
                />
              </div>

              <Tabs
                value={mode}
                onValueChange={(v) => setMode(v as "existing" | "new")}
              >
                <TabsList className="grid w-full grid-cols-2 max-sm:h-11 max-sm:rounded-xl max-sm:[&>button]:h-9 max-sm:[&>button]:rounded-lg">
                  <TabsTrigger value="existing">Membre existant</TabsTrigger>
                  <TabsTrigger value="new">Nouveau membre</TabsTrigger>
                </TabsList>
              </Tabs>

              {mode === "existing" ? (
                <div className="space-y-2">
                  <Label className="max-sm:sr-only">Rechercher</Label>
                  <Input
                    placeholder="Nom, téléphone ou #visiteur"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    // Phones: the keyboard would cover half of the window
                    autoFocus={!isPhone}
                    aria-label="Rechercher un membre"
                    className="max-sm:h-11 max-sm:rounded-xl"
                  />
                  <div
                    className={cn(
                      "max-h-64 space-y-1 overflow-y-auto rounded-lg border bg-muted/30 p-1 max-sm:max-h-none max-sm:rounded-xl",
                      search.length < 2 && "max-sm:[&>button:nth-child(n+6)]:hidden"
                    )}
                  >
                    {filteredMembers.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setMember(m)}
                        className={cn(
                          "flex w-full flex-col rounded-md px-3 py-2.5 text-left text-sm hover:bg-background",
                          member?.id === m.id &&
                            "bg-primary text-primary-foreground hover:bg-primary"
                        )}
                      >
                        <span className="font-medium">
                          {memberDisplayName(m)}
                        </span>
                        <span
                          className={cn(
                            "text-xs",
                            member?.id === m.id
                              ? "text-primary-foreground/80"
                              : "text-muted-foreground"
                          )}
                        >
                          {m.phone}
                        </span>
                      </button>
                    ))}
                    {!filteredMembers.length ? (
                      <p className="p-3 text-sm text-muted-foreground">
                        Aucun membre — passez en « Nouveau »
                      </p>
                    ) : null}
                  </div>
                </div>
              ) : (
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label>Prénom</Label>
                    <Input
                      value={newName}
                      onChange={(e) => setNewName(e.target.value)}
                      placeholder="Optionnel"
                      className="max-sm:h-11 max-sm:rounded-xl"
                    />
                  </div>
                  <div className="space-y-2 sm:col-span-2">
                    <Label>Téléphone *</Label>
                    <Input
                      value={newPhone}
                      onChange={(e) => setNewPhone(e.target.value)}
                      inputMode="tel"
                      className="max-sm:h-11 max-sm:rounded-xl"
                      placeholder="ex: 20123456"
                    />
                  </div>
                </div>
              )}
            </TabsContent>

            <TabsContent value="tarif" className="mt-0 max-sm:data-[state=active]:animate-in max-sm:data-[state=active]:fade-in-0 max-sm:data-[state=active]:duration-200 motion-reduce:animate-none">
              <VisitTarifSpacePickers
                prices={prices}
                spaces={layout?.spaces || []}
                priceId={priceId}
                onPriceId={setPriceId}
                reserveKind={reserveKind}
                spaceId={spaceId}
                tableId={tableId}
                onReserve={onReserve}
                hours={hours}
                onHours={setHours}
                showTarif
                showSpace={false}
              />
            </TabsContent>

            <TabsContent value="space" className="mt-0 space-y-3 max-sm:data-[state=active]:animate-in max-sm:data-[state=active]:fade-in-0 max-sm:data-[state=active]:duration-200 motion-reduce:animate-none">
              {!isToday ? (
                <p className="rounded-xl bg-amber-50 px-3 py-2 text-[13px] font-medium text-amber-900 dark:bg-amber-950/40 dark:text-amber-100">
                  Place à bloquer le jour J : elle n&apos;est pas gardée avant.
                </p>
              ) : null}
              <CheckInOccupancyStep
                prices={prices}
                spaces={layout?.spaces || []}
                priceId={priceId}
                occupyMode={occupyMode}
                onOccupyMode={setOccupyMode}
                seatLabel={seatLabel}
                seatLabels={seatLabels}
                onSeatLabel={setSeatLabel}
                onSeatLabels={setSeatLabels}
                seatSpaceId={seatSpaceId}
                onSeatSpace={setSeatSpaceId}
                reserveKind={reserveKind}
                spaceId={spaceId}
                tableId={tableId}
                onReserve={onReserve}
                hours={hours}
                onHours={setHours}
                blockers={blockers}
                onBlockersCleared={() => {
                  setBlockers([]);
                  toast.success("Places libérées — réessayez la réservation");
                }}
              />
            </TabsContent>
          </div>
        </Tabs>

        <DialogFooter className="gap-2 border-t px-6 py-4 max-sm:shrink-0 max-sm:px-4 max-sm:pb-[calc(0.75rem+env(safe-area-inset-bottom))] max-sm:pt-2.5 sm:gap-0">
          <Button variant="outline" className="max-sm:hidden" onClick={() => setOpen(false)}>
            Annuler
          </Button>
          <Button
            className="max-sm:h-[52px] max-sm:rounded-2xl max-sm:bg-gradient-to-r max-sm:from-indigo-600 max-sm:to-violet-600 max-sm:text-base max-sm:font-bold max-sm:text-white"
            disabled={!hasVisitor || reserve.isPending || (step === "tarif" && !selectedPack)}
            onClick={submit}
          >
            {reserve.isPending ? "Enregistrement…" : hasVisitor && !selectedPack ? "Choisir le tarif" : "Réserver"}
          </Button>
          <p className="truncate text-center text-[13px] font-semibold text-muted-foreground sm:hidden">{summary}</p>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
