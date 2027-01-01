"use client";

import dynamic from "next/dynamic";
import { createPortal } from "react-dom";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  addDays,
  format,
  isSameDay,
  parseISO,
  startOfDay,
} from "date-fns";
import { fr } from "date-fns/locale";
import { fuzzySearchByName } from "@/lib/fuzzy-search";
import {
  AlarmClock,
  ChevronLeft,
  ChevronRight,
  FilterX,
  LogIn,
  LogOut,
  MapPin,
  Moon,
  Pencil,
  Printer,
  Share2,
  TimerOff,
  Trash2,
  Wallet,
  X,
  UserRound,
  Banknote,
  MoreHorizontal,
  CalendarDays,
  Check,
  SlidersHorizontal,
  Map as MapIcon,
  RefreshCw,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { useStaffAccess } from "@/lib/staff-access";
import { QuickCheckInPanel } from "@/components/admin/QuickCheckInPanel";
import { SeatOccupancyBoard } from "@/components/admin/SeatOccupancyBoard";
import { ReservationPanel } from "@/components/admin/ReservationPanel";
import { JournalAlertStrip, JournalRappelsButton, JournalUrgentBlock } from "@/components/admin/JournalAlertCenter";
import { JournalReceptionToggles } from "@/components/admin/JournalReceptionToggles";
import { UnpaidDebtBadge } from "@/components/admin/UnpaidDebtBadge";
import { AbonnementOfferBadge } from "@/components/admin/AbonnementOfferBadge";
import { MemberRewardsBadges } from "@/components/admin/MemberRewardsBadges";
import {
  canSetPeople,
  JournalPeopleStepper,
  PeopleChip,
} from "@/components/admin/JournalPeopleStepper";
import { JournalCoffeeCell, type CafePerson } from "@/components/admin/JournalCoffeeCell";
import { JournalStockCard } from "@/components/admin/JournalStockCard";
import { NewClientBadge } from "@/components/admin/NewClientPopup";
import { SecondVisitGift } from "@/components/admin/SecondVisitGift";
import { JournalDeskTasks } from "@/components/admin/JournalDeskTasks";
import { JournalRelances } from "@/components/admin/JournalRelances";
import { JournalCommandesRail } from "@/components/admin/JournalCommandesRail";
import { StaffExpenseButton } from "@/components/admin/StaffCaisse";
import { JournalExpenseCard } from "@/components/admin/JournalExpenseCard";
import { JournalCaisseCard } from "@/components/admin/JournalCaisseCard";
import { JournalDayStrip } from "@/components/admin/JournalDayStrip";
import { VisitorAvatar } from "@/components/visitor/MobileHeader";
import { QuestSheet } from "@/components/visitor/quest/QuestSheet";
import {
  abonnementsApi,
  analyticsApi,
  bookingApi,
  dailyProductsApi,
  facilityApi,
  orderUnitPrice,
  journalApi,
  membersApi,
  mobileApi,
  opsEventsApi,
  pricesApi,
  dailyExpensesApi,
  productsApi,
  stockApi,
} from "@/lib/api/resources";
import { queryKeys } from "@/lib/query-client";
import {
  isActiveVisit,
  isLeavingSoon,
  isJournalPack,
  isOverstay,
  isPendingReservation,
  memberOf,
  priceOf,
  remainingMs,
  formatDurationHm,
  visitAmountDue,
  visitStatus,
  visitorLabel,
  isAnonymousVisit,
  groupOf,
  peopleOf,
  groupJournalByPerson,
  isAbonnementVisit,
  hasUnpaidOvertime,
  rowPricing,
  setJournalPricingLadder,
  isLeftUnpaid,
  isUnpaidVisit,
  amountIfPaidNow,
  type JournalListRow,
} from "@/lib/journal-utils";
import { usePricingContext } from "@/lib/hooks/use-pricing-context";
import { getAdminOrganizationId } from "@/lib/admin-org";
import {
  JournalForfaitCell,
  JournalPricingAmountCell,
  PromoPriceTag,
  promoPriceOf,
  JournalPricingStageChip,
} from "@/components/admin/JournalPricingCells";
import {
  buildDayWhatsAppText,
  openDayPrintView,
} from "@/lib/journal-export";
import type {
  Abonnement,
  Journal,
  Member,
  Space,
} from "@/lib/types";
import { compareNaturalLabel } from "@/lib/seat-booking";
import {
  activeSubByMember,
  daysLeft,
  paidSubscriptionRevenueOnDay,
  paymentRemindDaysLeft,
} from "@/lib/subscription-utils";
import { useJournalAlertsDataEffect, useJournalAlerts } from "@/lib/journal-alerts-context";
import { useArriveReservation } from "@/components/admin/reservations/ArriveReservation";
import { slotTime } from "@/lib/booking-arrival";
import { JournalReservationReminder } from "@/components/admin/reservations/JournalReservationReminder";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { PHONE_TABS, type PhoneTab } from "@/components/admin/admin-nav";
import { memberLabel, personName } from "@/lib/member-label";
import { AddNameButton, AppMark } from "@/components/admin/MemberTag";
import { ArrivalScanButtons, ArrivalScanScreens, type ArrivalScanKind } from "@/components/admin/ArrivalScan";

// Windows opened on demand: kept out of the first download so the Journal shows sooner on phones
const JournalEditSheet = dynamic(() => import("@/components/admin/JournalEditSheet").then((m) => m.JournalEditSheet));
const AssignSeatDialog = dynamic(() => import("@/components/admin/AssignSeatDialog").then((m) => m.AssignSeatDialog));
const BuyDialog = dynamic(() => import("@/components/admin/stock/BuyDialogs").then((m) => m.BuyDialog));
const MemberDetailSheet = dynamic(() => import("@/components/admin/MemberDetailSheet").then((m) => m.MemberDetailSheet));
const MemberLedgerDialog = dynamic(() => import("@/components/admin/MemberLedgerDialog").then((m) => m.MemberLedgerDialog));
const QuickExpenseDialog = dynamic(() => import("@/components/admin/finance/QuickExpenseDialog").then((m) => m.QuickExpenseDialog));
const JournalReglerDialog = dynamic(() => import("@/components/admin/JournalReglerDialog").then((m) => m.JournalReglerDialog));
const JournalCaisseDrawer = dynamic(() => import("@/components/admin/JournalCaisseDrawer").then((m) => m.JournalCaisseDrawer));

type QuickFilter =
  | "all"
  | "overstay"
  | "overtime_unpaid"
  | "leaving_soon"
  | "first_out"
  | "unpaid_present"
  | "left_unpaid";

type JournalSortMode = "arrival" | "seat";
const SORT_MODE_STORAGE_KEY = "journal-sort-mode";

function firstArrivalMs(row: JournalListRow): number {
  const times = (row.passages?.length ? row.passages : [row]).map((p) =>
    new Date(p.registredTime).getTime()
  );
  return Math.min(...times);
}

export default function JournalClient() {
  const { can, isStaff } = useStaffAccess();
  const canDelete = can("journal", "delete");
  const router = useRouter();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const dateParam = searchParams.get("date");
  const selectedDate = useMemo(() => {
    if (dateParam) {
      try {
        return parseISO(dateParam);
      } catch {
        return new Date();
      }
    }
    return new Date();
  }, [dateParam]);

  const setDate = (d: Date) => {
    router.push(`/journal?date=${format(d, "yyyy-MM-dd")}`);
  };

  /** Bumped to start « Fermer la journée » (check-out, count, coffre) */
  const [closeRequest, setCloseRequest] = useState(0);
  /** Bumped by the phone top card to open « + Check-in » */
  const [checkInRequest, setCheckInRequest] = useState(0);

  // Phones (< sm): each block belongs to a bottom tab; computers show everything as before
  const tabParam = searchParams.get("tab");
  const phoneTab: PhoneTab = PHONE_TABS.find((t) => t === tabParam) ?? "journal";
  const tabCls = (...tabs: PhoneTab[]) =>
    tabs.includes(phoneTab)
      ? "max-sm:animate-in max-sm:fade-in-0 max-sm:slide-in-from-bottom-2 max-sm:duration-300 motion-reduce:animate-none"
      : "max-sm:hidden";
  const goTab = (tab: PhoneTab) => {
    const q = new URLSearchParams();
    if (tab !== "journal") q.set("tab", tab);
    if (dateParam) q.set("date", dateParam);
    const qs = q.toString();
    router.replace(qs ? `/journal?${qs}` : "/journal", { scroll: true });
  };
  // The phone « + » lands here with ?do=: open that window once and clean the address
  const [resaRequest, setResaRequest] = useState(0);
  const [cafeRequest, setCafeRequest] = useState(0);
  const doParam = searchParams.get("do");
  // The screen opens once the address is clean: opened while the page is still changing,
  // it loses the focus and fights with the next screen on top (seat picker).
  const askedRef = useRef<string | null>(null);
  useEffect(() => {
    if (doParam) {
      askedRef.current = doParam;
      const q = new URLSearchParams(window.location.search);
      q.delete("do");
      router.replace(q.size ? `/journal?${q}` : "/journal", { scroll: false });
      return;
    }
    const asked = askedRef.current;
    askedRef.current = null;
    if (asked === "arrivee") setCheckInRequest((n) => n + 1);
    if (asked === "scanner") setScanKind("scan");
    if (asked === "faire-scanner") setScanKind("share");
    if (asked === "resa") setResaRequest((n) => n + 1);
    if (asked === "cafe") setCafeRequest((n) => n + 1);
    if (asked === "depense") setExpensesOpen(true);
  }, [doParam, router]);
  const isPhone = () => typeof window !== "undefined" && window.matchMedia("(max-width: 639px)").matches;
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [typeFilter, setTypeFilter] = useState("all");
  const [personFilter, setPersonFilter] = useState("all");
  const [payFilter, setPayFilter] = useState("all");
  const [tarifFilter, setTarifFilter] = useState("all");
  const [spaceFilter, setSpaceFilter] = useState("all");
  const [tableFilter, setTableFilter] = useState("all");
  const [quickFilter, setQuickFilter] = useState<QuickFilter>("all");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [sortMode, setSortModeState] = useState<JournalSortMode>("arrival");
  useEffect(() => {
    const saved = window.localStorage.getItem(SORT_MODE_STORAGE_KEY);
    if (saved === "arrival" || saved === "seat") setSortModeState(saved);
  }, []);
  const setSortMode = (mode: JournalSortMode) => {
    setSortModeState(mode);
    window.localStorage.setItem(SORT_MODE_STORAGE_KEY, mode);
  };
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [expandedPassages, setExpandedPassages] = useState<Set<string>>(
    new Set()
  );
  const [editRow, setEditRow] = useState<Journal | null>(null);
  const [seatRow, setSeatRow] = useState<Journal | null>(null);
  const [scanKind, setScanKind] = useState<ArrivalScanKind | null>(null);
  const [occupancyOpen, setOccupancyOpen] = useState(false);
  const [expensesOpen, setExpensesOpen] = useState(false);
  const openExpenses = useCallback(() => setExpensesOpen(true), []);
  const [rappelsOpen, setRappelsOpen] = useState(false);
  /** Empty left side of the admin top bar: holds the date on wide screens */
  const [headerSlot, setHeaderSlot] = useState<HTMLElement | null>(null);
  useEffect(() => setHeaderSlot(document.getElementById("admin-header-slot")), []);
  const [caisseOpen, setCaisseOpen] = useState(false);
  const [focusSeatLabel, setFocusSeatLabel] = useState<string | null>(null);
  const [focusSpaceId, setFocusSpaceId] = useState<string | null>(null);
  const [identityRow, setIdentityRow] = useState<Journal | null>(null);
  const [identityMode, setIdentityMode] = useState<"link" | "create">("link");
  const [detailMember, setDetailMember] = useState<Member | null>(null);
  const [linkMemberId, setLinkMemberId] = useState("");
  const [promoteForm, setPromoteForm] = useState({
    firstName: "",
    phone: "",
  });
  /** One dialog to settle a visit: departure, pass, late billing, debts. */
  const [reglerRow, setReglerRow] = useState<Journal | null>(null);
  // Phone: visit whose summary sheet is open (id, so it follows live data)
  const [sheetId, setSheetId] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(t);
  }, []);

  const [adminOrgId, setAdminOrgId] = useState<string | null>(null);
  useEffect(() => {
    setAdminOrgId(getAdminOrganizationId());
  }, []);
  const { data: pricingCtx } = usePricingContext({ organizationId: adminOrgId });
  // Rows tick live against the same ladder as the server
  setJournalPricingLadder(pricingCtx?.allTiers);

  // Clear selection when date or filters change (not on search: pick people across searches)
  useEffect(() => {
    setSelectedIds(new Set());
  }, [
    selectedDate,
    statusFilter,
    typeFilter,
    personFilter,
    payFilter,
    tarifFilter,
    spaceFilter,
    tableFilter,
    quickFilter,
  ]);

  useEffect(() => {
    setTableFilter("all");
  }, [spaceFilter]);

  const tomorrow = useMemo(() => addDays(startOfDay(new Date()), 1), []);

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: queryKeys.journal(selectedDate),
    queryFn: () =>
      journalApi.list({ journalDate: selectedDate, perPage: 300 }),
  });
  // Today's list goes first; the bigger lists below wait for it (phones open ~6 calls at a time)
  const firstLoaded = !isLoading;

  const { data: tomorrowPage } = useQuery({
    queryKey: queryKeys.journal(tomorrow),
    enabled: firstLoaded,
    queryFn: () => journalApi.list({ journalDate: tomorrow, perPage: 100 }),
  });

  const { data: facilities = [] } = useQuery({
    queryKey: queryKeys.facility,
    queryFn: () => facilityApi.list(),
  });

  const { data: prices = [] } = useQuery({
    queryKey: queryKeys.prices,
    queryFn: () => pricesApi.list(),
  });

  const journalTarifs = useMemo(
    () =>
      prices
        .filter((p) => p.isActive !== false && isJournalPack(p))
        .sort((a, b) => a.name.localeCompare(b.name, "fr")),
    [prices],
  );

  const { data: occupancy } = useQuery({
    queryKey: ["facility-occupancy"],
    queryFn: () => facilityApi.occupancy(),
    refetchInterval: 15_000,
  });

  const { data: bookings = [] } = useQuery({
    queryKey: ["bookings"],
    queryFn: () => bookingApi.list(),
    refetchInterval: 15_000,
  });

  const { data: layout } = useQuery({
    queryKey: ["facility-layout"],
    enabled: firstLoaded,
    queryFn: () => facilityApi.layout(),
  });

  const { data: seatHistory } = useQuery({
    queryKey: queryKeys.seatHistory(selectedDate),
    enabled: firstLoaded,
    queryFn: () => opsEventsApi.seatHistory(selectedDate),
    refetchInterval: 30_000,
  });

  const selectedDayKey = format(selectedDate, "yyyy-MM-dd");
  const { data: dayExpenses = [] } = useQuery({
    queryKey: ["expenses-day", selectedDayKey],
    // Workers only see their own dépenses (StaffExpenseButton)
    enabled: !isStaff,
    queryFn: () => dailyExpensesApi.list(selectedDayKey),
  });
  const dayExpensesTotal = dayExpenses.reduce((a, e) => a + e.amount, 0);

  // Out of stock = hidden on the mobile app; shown in the alerts so it gets bought again
  const { data: products } = useQuery({
    queryKey: ["products"],
    enabled: firstLoaded,
    queryFn: () => productsApi.list(),
    refetchInterval: 60_000,
  });
  // No `= []` default: a new array each render would re-send the alerts forever
  const outOfStock = useMemo(
    () => (products ?? []).filter((p) => p.stock <= 0).map((p) => ({ id: p.id, name: p.name })),
    [products],
  );

  /** Stock articles (same cache as Produits): Stock card, quick purchase, « Manque X » in the café panel. */
  const { data: stockOverview } = useQuery({
    queryKey: ["stock-overview"],
    enabled: firstLoaded,
    queryFn: () => stockApi.overview(),
    refetchInterval: 60_000,
  });
  const [buyItemId, setBuyItemId] = useState<string | null>(null);
  const missingItemOf = useCallback(
    (productId: string) => {
      const p = stockOverview?.products.find((x) => x.id === productId);
      const item = p?.limitedBy ? stockOverview?.items.find((i) => i.name === p.limitedBy) : undefined;
      return item ? { id: item.id, name: item.name } : null;
    },
    [stockOverview]
  );

  /** The selected day's orders: small, refreshed after every café action. */
  const dayRange = useMemo(
    () => ({
      from: startOfDay(selectedDate).toISOString(),
      to: addDays(startOfDay(selectedDate), 1).toISOString(),
    }),
    [selectedDate]
  );
  const { data: dayOrders = [] } = useQuery({
    queryKey: ["daily-products", dayRange.from],
    queryFn: () => dailyProductsApi.list(dayRange),
    placeholderData: (prev) => prev,
    refetchInterval: 20_000,
  });
  /** The 30 days before (popularity in the picker, older unpaid orders in Régler): loaded rarely. */
  const { data: pastOrders = [] } = useQuery({
    queryKey: ["daily-products-history", dayRange.from],
    enabled: firstLoaded,
    queryFn: () =>
      dailyProductsApi.list({
        from: addDays(startOfDay(selectedDate), -30).toISOString(),
        to: dayRange.from,
      }),
    placeholderData: (prev) => prev,
    staleTime: 5 * 60_000,
  });
  const dailyProducts = useMemo(
    // undated orders come back in both lists
    () => [...pastOrders.filter((o) => o.date), ...dayOrders],
    [pastOrders, dayOrders]
  );

  const { data: membersRaw } = useQuery({
    queryKey: queryKeys.members,
    enabled: firstLoaded,
    queryFn: () => membersApi.list(),
  });
  const { data: abonnementsRaw } = useQuery({
    queryKey: queryKeys.abonnements,
    enabled: firstLoaded,
    queryFn: () => abonnementsApi.list(),
    refetchInterval: 60_000,
  });
  const abonnements = useMemo((): Abonnement[] => {
    if (!abonnementsRaw) return [];
    return Array.isArray(abonnementsRaw)
      ? abonnementsRaw
      : abonnementsRaw.data || [];
  }, [abonnementsRaw]);
  const subByMember = useMemo(
    () => activeSubByMember(abonnements),
    [abonnements],
  );
  const allMembers = useMemo(
    () => (Array.isArray(membersRaw) ? membersRaw : []) as Member[],
    [membersRaw]
  );
  const memberById = useMemo(() => {
    const map = new Map<string, Member>();
    for (const m of allMembers) map.set(m.id, m);
    return map;
  }, [allMembers]);

  const seatByMember = useMemo(() => {
    const map = new Map<string, { seatId: string; spaceId?: string | null }>();
    for (const b of bookings) {
      if (b.isBooked && b.memberId) {
        map.set(b.memberId, { seatId: b.seatId, spaceId: b.spaceId });
      }
    }
    return map;
  }, [bookings]);

  const seatLabelsByMember = useMemo(() => {
    const map = new Map<string, string>();
    for (const [id, v] of seatByMember) map.set(id, v.seatId);
    return map;
  }, [seatByMember]);

  const journalSpaces: Space[] = layout?.spaces || [];

  const seatMetaByKey = useMemo(() => {
    const map = new Map<
      string,
      { spaceId: string; spaceName: string; tableName: string | null }
    >();
    for (const space of journalSpaces) {
      for (const t of space.tables || []) {
        for (const seat of t.seats || []) {
          map.set(`${space.id}:${seat.label}`, {
            spaceId: space.id,
            spaceName: space.name,
            tableName: t.name || null,
          });
        }
      }
      for (const seat of space.seats || []) {
        if (seat.tableId) continue;
        map.set(`${space.id}:${seat.label}`, {
          spaceId: space.id,
          spaceName: space.name,
          tableName: null,
        });
      }
    }
    return map;
  }, [journalSpaces]);

  const lookupSeatMeta = useCallback(
    (seatId: string, spaceId?: string | null) => {
      if (spaceId) {
        const keyed = seatMetaByKey.get(`${spaceId}:${seatId}`);
        if (keyed) return keyed;
      }
      for (const [key, meta] of seatMetaByKey) {
        if (key.endsWith(`:${seatId}`)) return meta;
      }
      return null;
    },
    [seatMetaByKey]
  );

  type ResolvedSeat = {
    seatId: string;
    spaceId: string | null;
    spaceName: string | null;
    tableName: string | null;
    live: boolean;
  };

  const resolveSeat = useCallback(
    (row: Journal): ResolvedSeat | null => {
      const status = visitStatus(row);
      const mid = row.memberID || memberOf(row)?.id || null;
      if (status === "present" || status === "reservation") {
        const live =
          (mid && seatByMember.get(mid)) ||
          (row.memberID && seatByMember.get(row.memberID)) ||
          null;
        if (!live) return null;
        const meta = lookupSeatMeta(live.seatId, live.spaceId);
        return {
          seatId: live.seatId,
          spaceId: live.spaceId || meta?.spaceId || null,
          spaceName: meta?.spaceName || null,
          tableName: meta?.tableName || null,
          live: true,
        };
      }
      const hist =
        seatHistory?.lastByJournalId[row.id] ||
        (mid ? seatHistory?.lastByMemberId[mid] : undefined);
      if (!hist?.seatId) return null;
      const meta = lookupSeatMeta(hist.seatId, hist.spaceId);
      return {
        seatId: hist.seatId,
        spaceId: hist.spaceId || meta?.spaceId || null,
        spaceName: hist.spaceName || meta?.spaceName || null,
        tableName: meta?.tableName || null,
        live: false,
      };
    },
    [seatByMember, seatHistory, lookupSeatMeta]
  );

  const tablesForFilter = useMemo(() => {
    const spaces =
      spaceFilter === "all"
        ? journalSpaces
        : journalSpaces.filter((s) => s.id === spaceFilter);
    const names = spaces.flatMap((s) =>
      (s.tables || []).map((t) => t.name).filter(Boolean)
    );
    return [...new Set(names)].sort(compareNaturalLabel);
  }, [journalSpaces, spaceFilter]);

  /**
   * Coffee / shop orders for the journal day: by member, by anonymous visit
   * (no member, journalId) and counter sales (no member, no visit).
   */
  const { coffeeByMember, coffeeByVisit, counterOrders } = useMemo(() => {
    const byMember = new Map<string, typeof dailyProducts>();
    const byVisit = new Map<string, typeof dailyProducts>();
    const counter: typeof dailyProducts = [];
    for (const dp of dailyProducts) {
      if (dp.status === "CANCELLED") continue;
      const d = dp.date ? new Date(dp.date) : null;
      if (d && !isSameDay(d, selectedDate)) continue;
      const mid = dp.memberId || dp.externalRef;
      if (mid) {
        byMember.set(mid, [...(byMember.get(mid) || []), dp]);
      } else if (dp.journalId) {
        byVisit.set(dp.journalId, [...(byVisit.get(dp.journalId) || []), dp]);
      } else {
        counter.push(dp);
      }
    }
    return { coffeeByMember: byMember, coffeeByVisit: byVisit, counterOrders: counter };
  }, [dailyProducts, selectedDate]);
  /** Most ordered products first in the quick-add picker (past days only, so tiles don't jump while clicking) */
  const productPopularity = useMemo(() => {
    const map = new Map<string, number>();
    for (const dp of pastOrders) {
      if (dp.status === "CANCELLED") continue;
      map.set(dp.productId, (map.get(dp.productId) ?? 0) + (dp.quantite || 0));
    }
    return map;
  }, [pastOrders]);
  /** Each member's products on their last café day before this one ("Comme d'habitude"). */
  const cafeHabit = useMemo(() => {
    const last = new Map<string, { day: string; ids: string[] }>();
    for (const dp of pastOrders) {
      const mid = dp.memberId || dp.externalRef;
      const day = (dp.date || dp.createdAt || "").slice(0, 10);
      if (!mid || !day || dp.status === "CANCELLED") continue;
      const seen = last.get(mid);
      if (!seen || day > seen.day) last.set(mid, { day, ids: [dp.productId] });
      else if (day === seen.day && !seen.ids.includes(dp.productId)) seen.ids.push(dp.productId);
    }
    return last;
  }, [pastOrders]);

  const orderMoney = (orders: { unitPrice?: number | null; quantite: number; product?: { sellingPrice?: number | null } | null }[]) =>
    orders.reduce((sum, order) => sum + orderUnitPrice(order) * (order.quantite || 0), 0);

  /** Café / products for this person today (once, not once per passage). */
  const cafeAmount = (row: JournalListRow) => {
    const anon = isAnonymousVisit(row);
    const mid = anon ? null : row.memberID || memberOf(row)?.id || null;
    if (mid) return orderMoney(coffeeByMember.get(mid) || []);
    const ids = row.passages?.length ? row.passages.map((p) => p.id) : [row.id];
    const seen = new Set<string>();
    let total = 0;
    for (const id of ids) {
      for (const order of coffeeByVisit.get(id) || []) {
        if (seen.has(order.id)) continue;
        seen.add(order.id);
        total += orderUnitPrice(order) * (order.quantite || 0);
      }
    }
    return total;
  };

  const rows = useMemo(() => data?.data ?? [], [data?.data]);

  /** Who can get a café: the counter + everyone present (chips in the café bar and window). */
  const cafePeople = useMemo(() => {
    const list: CafePerson[] = [
      { key: "passant", memberId: null, journalId: null, name: "Passant", orders: counterOrders },
    ];
    const seen = new Set<string>();
    for (const row of rows) {
      if (!isActiveVisit(row)) continue;
      const anon = isAnonymousVisit(row);
      const mid = anon ? null : row.memberID || memberOf(row)?.id || null;
      if (!mid && !(anon && !row.memberID && !row.isReservation)) continue;
      const key = mid ?? `v:${row.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      list.push({
        key,
        memberId: mid,
        journalId: row.id,
        name: visitorLabel(row),
        orders: (mid ? coffeeByMember.get(mid) : coffeeByVisit.get(row.id)) || [],
        habit: mid ? cafeHabit.get(mid)?.ids : undefined,
      });
    }
    return list;
  }, [rows, counterOrders, coffeeByMember, coffeeByVisit, cafeHabit]);

  const presentMemberIds = useMemo(
    () => rows.filter(isActiveVisit).map((r) => r.memberID || ""),
    [rows]
  );

  const offerMemberIds = useMemo(
    () =>
      [...new Set(rows.map((r) => r.memberID).filter((id): id is string => !!id))]
        .filter((id) => !subByMember.has(id))
        .sort(),
    [rows, subByMember]
  );
  const { data: offers } = useQuery({
    queryKey: ["abo-offers", offerMemberIds.join(",")],
    queryFn: () => analyticsApi.offers(offerMemberIds),
    enabled: offerMemberIds.length > 0,
    staleTime: 5 * 60_000,
  });

  const tomorrowReservations = useMemo(
    () => (tomorrowPage?.data ?? []).filter(isPendingReservation),
    [tomorrowPage]
  );

  const paymentRemindAbos = useMemo(
    () =>
      abonnements.filter(
        (a) =>
          !a.isPayed &&
          a.paymentRemindAt &&
          (() => {
            const left = paymentRemindDaysLeft(a);
            return left != null && left <= 1;
          })(),
      ),
    [abonnements],
  );

  const { actionsRef } = useJournalAlerts();

  const alertsData = useMemo(
    () => ({
      rows,
      subByMember,
      tomorrowReservations,
      paymentRemindAbos,
      outOfStock,
      now,
    }),
    [rows, subByMember, tomorrowReservations, paymentRemindAbos, outOfStock, now],
  );

  actionsRef.current = {
    onFocusRow: (row: Journal) => setEditRow(row),
    onFilterOverstay: () => setQuickFilter("overstay"),
    onFilterLeavingSoon: () => setQuickFilter("leaving_soon"),
    onViewTomorrow: () => setDate(tomorrow),
    onViewPaymentRemind: () => router.push("/impayes"),
  };

  useJournalAlertsDataEffect(alertsData);

  const overstayCount = useMemo(
    () => rows.filter((r) => isOverstay(r, now)).length,
    [rows, now]
  );
  const leavingSoonCount = useMemo(
    () => rows.filter((r) => isLeavingSoon(r, now)).length,
    [rows, now]
  );
  const unpaidPresentCount = useMemo(
    () => rows.filter((r) => isActiveVisit(r) && !r.isPayed).length,
    [rows]
  );
  const overtimeUnpaidCount = useMemo(
    () => rows.filter((r) => hasUnpaidOvertime(r, now)).length,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rows, now, pricingCtx?.allTiers]
  );

  const filtered = useMemo(() => {
    let list = rows;
    if (statusFilter === "present") list = list.filter(isActiveVisit);
    if (statusFilter === "left")
      list = list.filter((r) => visitStatus(r) === "left");
    if (statusFilter === "reservation") list = list.filter(isPendingReservation);
    if (typeFilter === "visits") list = list.filter((r) => !r.isReservation);
    if (typeFilter === "reservations")
      list = list.filter(isPendingReservation);
    if (personFilter === "abonnement")
      list = list.filter((r) => isAbonnementVisit(r, subByMember));
    if (personFilter === "visitor")
      list = list.filter((r) => !isAbonnementVisit(r, subByMember));
    if (payFilter === "paid") list = list.filter((r) => r.isPayed);
    if (payFilter === "unpaid") list = list.filter(isUnpaidVisit);
    if (tarifFilter === "abonnements") {
      list = list.filter((r) => isAbonnementVisit(r, subByMember));
    } else if (tarifFilter !== "all") {
      list = list.filter(
        (r) => r.priceId === tarifFilter || priceOf(r)?.id === tarifFilter,
      );
    }

    if (quickFilter === "overstay") {
      list = list.filter((r) => isOverstay(r, now));
    } else if (quickFilter === "overtime_unpaid") {
      list = list.filter((r) => hasUnpaidOvertime(r, now));
    } else if (quickFilter === "leaving_soon") {
      list = list.filter((r) => isLeavingSoon(r, now));
    } else if (quickFilter === "first_out") {
      list = list.filter(isActiveVisit).filter((r) => remainingMs(r, now) != null);
      list = [...list].sort((a, b) => {
        const ra = remainingMs(a, now) ?? Number.POSITIVE_INFINITY;
        const rb = remainingMs(b, now) ?? Number.POSITIVE_INFINITY;
        return ra - rb;
      });
    } else if (quickFilter === "unpaid_present") {
      list = list.filter((r) => isActiveVisit(r) && !r.isPayed);
    } else if (quickFilter === "left_unpaid") {
      list = list.filter(isLeftUnpaid);
    }

    if (search.trim().length >= 2) {
      list = fuzzySearchByName(list, search, (r) => {
        const m = memberOf(r);
        return {
          firstName: m?.firstName,
          lastName: m?.lastName,
          guestName: r.guestName,
          phone: m?.phone,
          visitorNumber: m?.visitorNumber,
          ref: m?.ref,
          extra: [r.prices?.name, r.price?.name],
        };
      });
    }
    return list;
  }, [rows, statusFilter, typeFilter, personFilter, payFilter, tarifFilter, quickFilter, search, now, subByMember]);

  const displayRows = useMemo(() => {
    let grouped = groupJournalByPerson(filtered);
    if (spaceFilter !== "all") {
      grouped = grouped.filter((r) => {
        const seat = resolveSeat(r);
        // Keep visits without a seat visible (hours-pool / check-in without place)
        if (!seat) return true;
        return seat.spaceId === spaceFilter;
      });
    }
    if (tableFilter !== "all") {
      grouped = grouped.filter(
        (r) => (resolveSeat(r)?.tableName || "sans-table") === tableFilter
      );
    }
    if (quickFilter === "first_out") return grouped;
    if (sortMode === "arrival") {
      return [...grouped].sort((a, b) => firstArrivalMs(a) - firstArrivalMs(b));
    }
    return [...grouped].sort((a, b) => {
      const sa = resolveSeat(a);
      const sb = resolveSeat(b);
      if (!sa && !sb) return 0;
      if (!sa) return 1;
      if (!sb) return -1;
      const sp = compareNaturalLabel(sa.spaceName || "", sb.spaceName || "");
      if (sp !== 0) return sp;
      const t = compareNaturalLabel(
        sa.tableName || "\uffff",
        sb.tableName || "\uffff"
      );
      if (t !== 0) return t;
      return compareNaturalLabel(sa.seatId, sb.seatId);
    });
  }, [filtered, spaceFilter, tableFilter, quickFilter, sortMode, resolveSeat]);

  const reservations = rows.filter(isPendingReservation).length;
  const people = useMemo(
    () => groupJournalByPerson(rows.filter((r) => !r.isReservation)),
    [rows]
  );
  const present = people.filter((p) => p.passages.some(isActiveVisit)).length;
  const arrived = people.length;
  const leftCount = arrived - present;
  const leftUnpaidCount = rows.filter(isLeftUnpaid).length;
  const revenueVisits = rows
    .filter((r) => r.isPayed)
    .reduce((a, r) => a + (r.payedAmount || 0), 0);
  const revenueAbo = paidSubscriptionRevenueOnDay(abonnements, selectedDate);
  let revenueCafe = orderMoney(counterOrders);
  for (const orders of coffeeByMember.values()) revenueCafe += orderMoney(orders);
  for (const orders of coffeeByVisit.values()) revenueCafe += orderMoney(orders);
  const revenue = revenueVisits + revenueAbo + revenueCafe;
  /** If every visit settles at tarif (checkout amount) + café + abo déjà encaissés. */
  const ifAllPayVisits = rows
    .filter((r) => !r.isReservation)
    .reduce((a, r) => {
      const late = amountIfPaidNow(r, now);
      const due = late ? late.amountAtCheckout : visitAmountDue(r, now);
      return a + due;
    }, 0);
  const ifAllPay = ifAllPayVisits + revenueCafe + revenueAbo;
  const unpaid = rows.filter(isUnpaidVisit).length;
  const capacity = occupancy?.normalCapacity || facilities[0]?.nbrPlaces || 0;
  const free = Math.max(
    0,
    (occupancy?.normalCapacity ?? capacity) - (occupancy?.normalOccupied ?? present)
  );
  const overflowOcc = occupancy?.overflowOccupied ?? 0;
  const occupied = occupancy?.normalOccupied ?? present;

  // From all rows: people picked before a new search stay in the bulk actions
  const allGroupedRows = useMemo(() => groupJournalByPerson(rows), [rows]);
  const selectedRows = useMemo(
    () =>
      allGroupedRows.filter((r) => {
        const ids = r.passages?.length ? r.passages.map((p) => p.id) : [r.id];
        return ids.some((id) => selectedIds.has(id));
      }),
    [allGroupedRows, selectedIds]
  );
  const selectedPresent = selectedRows.filter(isActiveVisit);
  const selectedJournalRows = useMemo(
    () => rows.filter((r) => selectedIds.has(r.id)),
    [rows, selectedIds]
  );
  const allFilteredSelected =
    displayRows.length > 0 &&
    displayRows.every((r) => {
      const ids = r.passages?.length ? r.passages.map((p) => p.id) : [r.id];
      return ids.every((id) => selectedIds.has(id));
    });

  const toggleSelect = (id: string, passageIds?: string[]) => {
    const ids = passageIds?.length ? passageIds : [id];
    setSelectedIds((prev) => {
      const next = new Set(prev);
      const allSelected = ids.every((x) => next.has(x));
      for (const x of ids) {
        if (allSelected) next.delete(x);
        else next.add(x);
      }
      return next;
    });
  };

  const toggleSelectAll = () => {
    const ids = displayRows.flatMap((r) =>
      r.passages?.length ? r.passages.map((p) => p.id) : [r.id]
    );
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        if (allFilteredSelected) next.delete(id);
        else next.add(id);
      }
      return next;
    });
  };

  // Ctrl+S, "/" or typing a character → search box (dialogs keep their own focus)
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const focusSearch = (opts?: { select?: boolean; cursorAt?: number }) => {
      const el = searchRef.current;
      if (!el) return;
      el.focus();
      if (opts?.select) el.select();
      else if (opts?.cursorAt != null) el.setSelectionRange(opts.cursorAt, opts.cursorAt);
    };
    const onKey = (e: KeyboardEvent) => {
      // Don't steal keys from dialogs, select menus, or dropdowns
      if (
        document.querySelector('[role="dialog"]') ||
        document.querySelector('[role="listbox"]') ||
        document.querySelector('[role="menu"]')
      ) {
        return;
      }
      const t = e.target as HTMLElement | null;
      const inField =
        !!t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
      const ctrlS = (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s";
      if (ctrlS || (e.key === "/" && !inField)) {
        e.preventDefault();
        focusSearch({ select: true });
        return;
      }
      // Start typing anywhere on the page → jump into search
      if (inField) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key.length !== 1) return;
      if (/^[cd]$/i.test(e.key)) return; // C = Café, D = Dépense
      e.preventDefault();
      setSearch((prev) => {
        const next = prev + e.key;
        requestAnimationFrame(() => focusSearch({ cursorAt: next.length }));
        return next;
      });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const hasActiveFilters =
    search.trim() !== "" ||
    statusFilter !== "all" ||
    typeFilter !== "all" ||
    personFilter !== "all" ||
    payFilter !== "all" ||
    tarifFilter !== "all" ||
    spaceFilter !== "all" ||
    tableFilter !== "all" ||
    quickFilter !== "all";

  const clearAllFilters = () => {
    setSearch("");
    setStatusFilter("all");
    setTypeFilter("all");
    setPersonFilter("all");
    setPayFilter("all");
    setTarifFilter("all");
    setSpaceFilter("all");
    setTableFilter("all");
    setQuickFilter("all");
    requestAnimationFrame(() => searchRef.current?.focus());
  };

  const clearSelection = () => setSelectedIds(new Set());

  const invalidateJournal = () => {
    queryClient.invalidateQueries({ queryKey: ["journal"] });
    queryClient.invalidateQueries({ queryKey: ["bookings"] });
    queryClient.invalidateQueries({ queryKey: ["facility-occupancy"] });
    queryClient.invalidateQueries({ queryKey: ["seat-history"] });
  };

  const bumpMemberPoints = (
    memberId: string | null | undefined,
    delta: number,
    absolute?: number
  ) => {
    if (!memberId || (delta === 0 && absolute == null)) return;
    queryClient.setQueryData(queryKeys.members, (old: unknown) => {
      const list = Array.isArray(old)
        ? old
        : (old as { data?: Member[] } | undefined)?.data;
      if (!Array.isArray(list)) return old;
      const next = list.map((m) => {
        if (m.id !== memberId) return m;
        const pts =
          absolute != null
            ? absolute
            : Math.max(0, Number(m.points ?? 0) + delta);
        return { ...m, points: pts };
      });
      return Array.isArray(old) ? next : { ...(old as object), data: next };
    });
  };

  const memberIdForJournal = (journalId: string) => {
    const hit = rows.find((r) => r.id === journalId);
    return hit?.memberID || hit?.members?.id || undefined;
  };

  const checkout = useMutation({
    mutationFn: (id: string) => mobileApi.checkout(id),
    onSuccess: (res, id) => {
      const awarded = res?.pointsAwarded ?? 0;
      toast.success(
        awarded > 0
          ? `Check-out · +${awarded.toLocaleString("fr-FR")} pts`
          : "Check-out effectué"
      );
      invalidateJournal();
      queryClient.invalidateQueries({ queryKey: queryKeys.members });
      if (awarded > 0) {
        bumpMemberPoints(memberIdForJournal(id), awarded, res?.memberPoints);
      }
    },
    onError: (e: Error) => toast.error(e.message),
  });


  const remove = useMutation({
    mutationFn: (id: string) => journalApi.remove(id),
    onSuccess: () => {
      toast.success("Entrée supprimée");
      invalidateJournal();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const arrival = useArriveReservation();
  const confirmArrival = (row: Journal) =>
    arrival.arrive({
      journalId: row.id,
      name: visitorLabel(row),
      startAt: row.booking?.startAt,
      waiting: !!row.booking?.waitingSince,
    });

  const linkMember = useMutation({
    mutationFn: () =>
      journalApi.linkMember(identityRow!.id, linkMemberId),
    onSuccess: () => {
      toast.success("Visiteur lié au membre");
      setIdentityRow(null);
      setLinkMemberId("");
      invalidateJournal();
      queryClient.invalidateQueries({ queryKey: queryKeys.members });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const promoteMember = useMutation({
    mutationFn: () =>
      journalApi.promoteMember(identityRow!.id, {
        firstName: promoteForm.firstName.trim() || undefined,
        phone: promoteForm.phone.trim() || undefined,
      }),
    onSuccess: () => {
      toast.success("Membre créé et lié");
      setIdentityRow(null);
      setPromoteForm({ firstName: "", phone: "" });
      invalidateJournal();
      queryClient.invalidateQueries({ queryKey: queryKeys.members });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const openIdentity = (row: Journal, mode: "link" | "create") => {
    setIdentityRow(row);
    setIdentityMode(mode);
    setLinkMemberId("");
    setPromoteForm({
      firstName: row.guestName || "",
      phone: "",
    });
  };

  const endOfDay = useMutation({
    mutationFn: async () => {
      const present = rows.filter(isActiveVisit);
      const results = await Promise.allSettled(
        present.map((r) => mobileApi.checkout(r.id))
      );
      const failed = results.filter((r) => r.status === "rejected").length;
      return { ok: present.length - failed, failed, total: present.length };
    },
    onSuccess: ({ ok, failed, total }) => {
      if (!total) {
        toast.message("Personne présent à check-outer");
        return;
      }
      if (ok) toast.success(`${ok} check-out${ok > 1 ? "s" : ""} — fin de journée`);
      if (failed) toast.error(`${failed} échec${failed > 1 ? "s" : ""}`);
      clearSelection();
      invalidateJournal();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const exportWhatsApp = async () => {
    const text = buildDayWhatsAppText(selectedDate, rows, seatLabelsByMember);
    try {
      await navigator.clipboard.writeText(text);
      toast.success("Liste copiée — collez dans WhatsApp");
    } catch {
      toast.error("Impossible de copier");
    }
    const url = `https://wa.me/?text=${encodeURIComponent(text)}`;
    window.open(url, "_blank", "noopener,noreferrer");
  };

  const exportPrint = () => {
    try {
      openDayPrintView(selectedDate, rows, seatLabelsByMember);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Export impossible");
    }
  };

  const bulkCheckout = useMutation({
    mutationFn: async (ids: string[]) => {
      const results = await Promise.allSettled(
        ids.map((id) => mobileApi.checkout(id))
      );
      const failed = results.filter((r) => r.status === "rejected").length;
      return { ok: ids.length - failed, failed };
    },
    onSuccess: ({ ok, failed }) => {
      if (ok) toast.success(`${ok} check-out${ok > 1 ? "s" : ""} effectué${ok > 1 ? "s" : ""}`);
      if (failed) toast.error(`${failed} échec${failed > 1 ? "s" : ""}`);
      clearSelection();
      invalidateJournal();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const bulkPay = useMutation({
    mutationFn: async ({
      ids,
      isPayed,
    }: {
      ids: string[];
      isPayed: boolean;
    }) => {
      const results = await Promise.allSettled(
        ids.map((id) => mobileApi.setPayment(id, isPayed))
      );
      const failed = results.filter((r) => r.status === "rejected").length;
      return { ok: ids.length - failed, failed, isPayed };
    },
    onSuccess: ({ ok, failed, isPayed }) => {
      if (ok)
        toast.success(
          `${ok} marqué${ok > 1 ? "s" : ""} ${isPayed ? "payé" : "non payé"}`
        );
      if (failed) toast.error(`${failed} échec${failed > 1 ? "s" : ""}`);
      clearSelection();
      invalidateJournal();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const bulkDelete = useMutation({
    mutationFn: async (ids: string[]) => {
      const results = await Promise.allSettled(
        ids.map((id) => journalApi.remove(id))
      );
      const failed = results.filter((r) => r.status === "rejected").length;
      return { ok: ids.length - failed, failed };
    },
    onSuccess: ({ ok, failed }) => {
      if (ok) toast.success(`${ok} entrée${ok > 1 ? "s" : ""} supprimée${ok > 1 ? "s" : ""}`);
      if (failed) toast.error(`${failed} échec${failed > 1 ? "s" : ""}`);
      clearSelection();
      invalidateJournal();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const durationLabel = (row: Journal) => {
    const start = new Date(row.registredTime).getTime();
    const end = row.leaveTime ? new Date(row.leaveTime).getTime() : now;
    return formatDurationHm(end - start);
  };

  const remainingLabel = (row: Journal) => {
    const rem = remainingMs(row, now);
    if (rem == null) return null;
    return formatDurationHm(rem, { signed: true });
  };

  const quickChips: {
    id: QuickFilter;
    label: string;
    /** Shorter name for computers, where all the filters share one line */
    short?: string;
    count?: number;
    icon: ReactNode;
    tone?: string;
  }[] = [
    {
      id: "overstay",
      label: "Dépassement",
      count: overstayCount,
      icon: <TimerOff className="h-3.5 w-3.5" />,
      tone: "border-amber-400 bg-amber-50 text-amber-900 data-[active=true]:bg-amber-500 data-[active=true]:text-white",
    },
    {
      id: "overtime_unpaid",
      label: "Dépassés / reste à payer",
      short: "Reste à payer",
      count: overtimeUnpaidCount,
      icon: <Wallet className="h-3.5 w-3.5" />,
      tone: "border-rose-400 bg-rose-50 text-rose-900 data-[active=true]:bg-rose-600 data-[active=true]:text-white",
    },
    {
      id: "leaving_soon",
      label: "Bientôt parti (30 min)",
      short: "Bientôt parti",
      count: leavingSoonCount,
      icon: <AlarmClock className="h-3.5 w-3.5" />,
      tone: "border-sky-300 bg-sky-50 text-sky-900 data-[active=true]:bg-sky-600 data-[active=true]:text-white",
    },
    {
      id: "first_out",
      label: "Premiers à partir",
      icon: <LogOut className="h-3.5 w-3.5" />,
      tone: "border-slate-300 bg-slate-50 text-slate-800 data-[active=true]:bg-slate-800 data-[active=true]:text-white",
    },
    {
      id: "unpaid_present",
      label: "Présents impayés",
      count: unpaidPresentCount,
      icon: <Wallet className="h-3.5 w-3.5" />,
      tone: "border-rose-300 bg-rose-50 text-rose-900 data-[active=true]:bg-rose-600 data-[active=true]:text-white",
    },
    {
      id: "left_unpaid",
      label: "Partis sans payer",
      count: leftUnpaidCount,
      icon: <LogOut className="h-3.5 w-3.5" />,
      tone: "border-orange-400 bg-orange-50 text-orange-900 data-[active=true]:bg-orange-600 data-[active=true]:text-white",
    },
  ];

  // Any other dialog opened from the phone sheet takes its place.
  useEffect(() => {
    if (reglerRow || editRow || seatRow || scanKind || detailMember || occupancyOpen || identityRow)
      setSheetId(null);
  }, [reglerRow, editRow, seatRow, scanKind, detailMember, occupancyOpen, identityRow]);

  /** What the visit costs now, café included (same sums as the table's À payer). */
  const visitTotal = (row: JournalListRow, cafe: number) =>
    (row.visitCount > 1 && row.passages?.length
      ? row.passages.reduce((sum, x) => sum + visitAmountDue(x, now), 0)
      : amountIfPaidNow(row, now)?.amountIfPaidNow ?? visitAmountDue(row, now)) + cafe;

  /** Every piece of one visit, shared by the desktop table row and the phone sheet. */
  const visitView = (row: JournalListRow) => {
    const m = memberOf(row);
    const p = priceOf(row);
    const over = isOverstay(row, now);
    const soon = isLeavingSoon(row, now);
    const status = visitStatus(row);
    const cafe = cafeAmount(row);
    const rem = remainingLabel(row);
    const passageIds = row.passages?.length
      ? row.passages.map((p) => p.id)
      : [row.id];
    const selected = passageIds.every((id) =>
      selectedIds.has(id)
    );
    const seatInfo = resolveSeat(row);
    const seat = seatInfo?.seatId || null;
    const leftUnpaid = (row.passages?.length
      ? row.passages
      : [row]
    ).some(isLeftUnpaid);
    // Only the admin ever receives hidden rows from the API.
    const staffHidden = (row.passages?.length
      ? row.passages
      : [row]
    ).some((x) => !!x.hiddenAt);
    // First visit ever on this day: reception greets them
    const firstVisit =
      !!row.isFirstVisit ||
      !!row.passages?.some((x) => x.isFirstVisit);
    const visitNumber = Math.max(
      row.visitNumber ?? 0,
      ...(row.passages ?? []).map((x) => x.visitNumber ?? 0)
    );
    const rowClass = cn(
      firstVisit &&
        "nc-row bg-gradient-to-r from-violet-50 to-transparent dark:from-violet-950/30",
      status === "reservation" &&
        "bg-violet-50/60 dark:bg-violet-950/20",
      !row.isPayed &&
        !(
          row.passages?.length &&
          row.passages.every((p) => p.isPayed)
        ) &&
        "bg-rose-50/80 dark:bg-rose-950/25",
      over && "bg-amber-50/70 dark:bg-amber-950/20",
      soon && !over && row.isPayed && "bg-sky-50/50 dark:bg-sky-950/15",
      leftUnpaid &&
        "bg-orange-100/80 shadow-[inset_4px_0_0_0_rgb(234_88_12)] dark:bg-orange-950/30",
      selected && "bg-primary/5",
      staffHidden &&
        "opacity-60 shadow-[inset_4px_0_0_0_rgb(217_119_6)]"
    );
    const badges = (
      <>
        <BookingChip row={row} />
        {row.viaApp ? <AppMark /> : null}
        {row.memberID && !personName(m) ? <AddNameButton memberId={row.memberID} refLabel={m?.ref} /> : null}
        {row.offWifi ? (
          <span
            title="Pointé depuis l’app hors du Wi-Fi de l’espace"
            className="rounded-md bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800"
          >
            📶 4G
          </span>
        ) : null}
        {firstVisit ? (
          <NewClientBadge />
        ) : visitNumber === 2 && (row.memberID || m?.id) ? (
          <SecondVisitGift
            memberId={(row.memberID || m?.id)!}
            journalId={row.id}
            name={visitorLabel(row)}
            orders={coffeeByMember.get((row.memberID || m?.id)!) || []}
          />
        ) : visitNumber > 1 ? (
          <span
            title={`${visitNumber} jours de visite au total`}
            className={cn(
              "inline-flex h-5 items-center rounded-full px-2 text-[10px] font-semibold tabular-nums",
              visitNumber === 2
                ? "bg-orange-100 text-orange-800 dark:bg-orange-500/15 dark:text-orange-300"
                : visitNumber < 8
                  ? "bg-sky-100 text-sky-800 dark:bg-sky-500/15 dark:text-sky-300"
                  : "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300"
            )}
          >
            {visitNumber}ᵉ visite
          </span>
        ) : null}
        {staffHidden ? (
          <Link
            href="/activite"
            title="Masqué par un employé — à confirmer ou restaurer"
            className="inline-flex h-5 items-center rounded-full bg-amber-100 px-2 text-[10px] font-semibold text-amber-800 transition-colors hover:bg-amber-200"
          >
            Masqué par le staff
          </Link>
        ) : null}
        {row.checkoutCount > 1 ? (
          <Badge variant="secondary" className="h-5 text-[10px]">
            {row.checkoutCount} check-out
          </Badge>
        ) : row.visitCount > 1 ? (
          <Badge variant="secondary" className="h-5 text-[10px]">
            {row.visitCount} passages
          </Badge>
        ) : null}
        {p?.category === "ABONNEMENT" ||
        p?.type === "abonnement" ? (
          <Badge className="h-5 bg-violet-600 text-[10px] hover:bg-violet-600">
            Abonné
          </Badge>
        ) : null}
        {(() => {
          const mid = row.memberID || m?.id;
          if (!mid) return null;
          const sub = subByMember.get(mid);
          if (!sub) return null;
          const left = daysLeft(sub);
          if (left == null || left < 0 || left > 3)
            return null;
          return (
            <Badge
              variant={
                left <= 3 ? "destructive" : "secondary"
              }
              className="h-5 text-[10px]"
            >
              Abo {left === 0 ? "J" : `J-${left}`}
            </Badge>
          );
        })()}
        {groupOf(row)?.name ? (
          <Badge variant="outline" className="h-5 text-[10px]">
            {groupOf(row)!.name}
          </Badge>
        ) : null}
        <MemberRewardsBadges
          member={
            (row.memberID && memberById.get(row.memberID)) ||
            m
          }
        />
        <UnpaidDebtBadge amount={row.openDebtAmount} />
        {row.memberID ? (
          <AbonnementOfferBadge
            offer={offers?.[row.memberID]}
            name={visitorLabel(row)}
          />
        ) : null}
      </>
    );
    return {
      m, p, status, over, cafe, passageIds, selected, leftUnpaid, firstVisit, visitNumber, rowClass, badges,
      select: (
        <Checkbox
          checked={selected}
          onCheckedChange={() =>
            toggleSelect(row.id, passageIds)
          }
          aria-label="Sélectionner"
        />
      ),
      visitor: (
        <div className="flex items-center gap-2">
          <span className="relative shrink-0">
            {firstVisit ? (
              <span
                aria-hidden
                className="nc-ping absolute inset-0 rounded-full bg-violet-400"
              />
            ) : null}
            <VisitorAvatar
              name={visitorLabel(row)}
              src={m?.avatarUrl}
              className="relative h-8 w-8"
            />
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-1.5 font-medium">
              <button
                type="button"
                className="text-left hover:underline"
                title="Cliquer pour sélectionner"
                onClick={() => toggleSelect(row.id, passageIds)}
              >
                {visitorLabel(row)}
              </button>
              {canSetPeople(row) ? (
                <button
                  type="button"
                  title="Nombre de personnes"
                  onClick={() => setSheetId(row.id)}
                  className={cn(
                    "rounded-full px-2 py-0.5 text-[11px] font-bold transition-colors duration-200",
                    peopleOf(row) > 1
                      ? "bg-violet-600 text-white"
                      : "bg-slate-100 text-slate-500 hover:bg-violet-100 hover:text-violet-800 dark:bg-muted"
                  )}
                >
                  👥 {peopleOf(row) > 1 ? peopleOf(row) : "+"}
                </button>
              ) : null}
        {badges}
            </div>
            <div className="text-xs text-muted-foreground">
              {isAnonymousVisit(row) ? (
                <>
                  <Badge variant="outline" className="mr-1 h-4 px-1 text-[10px]">
                    Anon
                  </Badge>
                  Sans fiche membre
                </>
              ) : (
                <>
                  {m?.phone || "—"}
                </>
              )}
            </div>
          </div>
        </div>
      ),
      cafeCell: (
        <>
        {(() => {
          const anon = isAnonymousVisit(row);
          const mid = anon ? null : row.memberID || m?.id || null;
          return (
            <JournalCoffeeCell
              memberId={mid}
              memberName={visitorLabel(row)}
              journalId={row.id}
              anonymous={anon && !row.memberID && !row.isReservation}
              dateKey={format(selectedDate, "yyyy-MM-dd")}
              orders={
                (mid
                  ? coffeeByMember.get(mid)
                  : coffeeByVisit.get(row.id)) || []
              }
              popularity={productPopularity}
              people={cafePeople}
              habit={mid ? cafeHabit.get(mid)?.ids : undefined}
            />
          );
        })()}
        </>
      ),
      forfait: (
        <JournalForfaitCell
          row={row}
          now={now}
          sub={(() => {
            const mid = row.memberID || m?.id;
            return mid ? subByMember.get(mid) ?? null : null;
          })()}
        />
      ),
      place: (
        <>
        {status === "present" || status === "reservation" ? (
          <Button
            variant="outline"
            size="sm"
            className="h-7 gap-1 px-2 text-xs"
            title={
              seat
                ? "Voir sur le plan (double-clic pour changer)"
                : "Assigner une place"
            }
            onClick={() => {
              if (isAnonymousVisit(row)) {
                toast.message(
                  "Liez ou créez un membre avant d’assigner une place"
                );
                openIdentity(row, "link");
                return;
              }
              if (seat) {
                setFocusSeatLabel(seat);
                setFocusSpaceId(seatInfo?.spaceId || null);
                setOccupancyOpen(true);
                return;
              }
              setSeatRow(row);
            }}
            onDoubleClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              if (isAnonymousVisit(row)) return;
              setSeatRow(row);
            }}
          >
            <MapPin className="h-3 w-3" />
            {seat || "Assigner"}
          </Button>
        ) : seat ? (
          <span
            className="inline-flex items-center gap-1 rounded-md border border-dashed border-muted-foreground/35 bg-muted/50 px-2 py-0.5 text-xs text-muted-foreground"
            title={
              seatInfo?.tableName
                ? `Place libérée · ${seatInfo.tableName}`
                : "Place utilisée aujourd'hui — libérée du plan"
            }
          >
            <MapPin className="h-3 w-3 opacity-40" />
            {seat}
          </span>
        ) : (
          "—"
        )}
        </>
      ),
      time: (
        <>
        <div className="whitespace-nowrap text-sm tabular-nums">
          {format(new Date(row.registredTime), "HH:mm")}
          {status === "left" && row.leaveTime ? (
            <span className="text-muted-foreground">
              {" "}→ {format(new Date(row.leaveTime), "HH:mm")}
            </span>
          ) : status === "present" ? (
            <span className="ml-1.5 inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500 motion-reduce:animate-none" />
              en cours
            </span>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
          <span>
            {status === "reservation"
              ? row.booking?.waitingSince
                ? `En attente depuis ${slotTime(row.booking.waitingSince)}`
                : "Attendu"
              : durationLabel(row)}
          </span>
          {status === "present" &&
          p?.billingUnit === "HOURLY" &&
          !p.durationHours &&
          p.category !== "ABONNEMENT" ? (
            <span className="text-xs text-muted-foreground">
              (compteur horaire)
            </span>
          ) : null}
          {status === "present" && rem ? (
            <span
              className={cn(
                "text-xs",
                over
                  ? "font-semibold text-amber-700"
                  : "text-muted-foreground"
              )}
            >
              ({over ? rem : `reste ${rem}`})
            </span>
          ) : null}
          {over ? (
            <Badge
              variant="outline"
              className="border-amber-400 text-amber-700"
            >
              Dépassement
            </Badge>
          ) : null}
          {soon && !over ? (
            <Badge
              variant="outline"
              className="border-sky-400 text-sky-700"
            >
              Bientôt
            </Badge>
          ) : null}
          <JournalPricingStageChip row={row} now={now} />
        </div>
        </>
      ),
      amount: (
        <>
        {row.visitCount > 1 && row.passages?.length ? (
          <div className="space-y-1.5">
            <button
              type="button"
              className="text-left text-sm font-medium text-primary underline-offset-2 hover:underline"
              onClick={() =>
                setExpandedPassages((prev) => {
                  const next = new Set(prev);
                  if (next.has(row.id)) next.delete(row.id);
                  else next.add(row.id);
                  return next;
                })
              }
            >
              {(
                row.passages.reduce(
                  (sum, p) => sum + visitAmountDue(p, now),
                  0
                ) + cafe
              ).toFixed(1)}{" "}
              DT · {row.visitCount} passages
              {cafe > 0.001 ? ` · café ${cafe.toFixed(1)}` : ""}
              {expandedPassages.has(row.id) ? " ▾" : " ▸"}
            </button>
            {expandedPassages.has(row.id)
              ? row.passages.map((p, i) => (
                  <div
                    key={p.id}
                    className="flex items-center justify-between gap-2 rounded-md border bg-slate-50 px-2 py-1 text-xs"
                  >
                    <span className="min-w-0 flex-1 truncate">
                      #{i + 1} ·{" "}
                      {format(
                        new Date(p.registredTime),
                        "HH:mm"
                      )}
                      {p.leaveTime
                        ? ` → ${format(
                            new Date(p.leaveTime),
                            "HH:mm"
                          )}`
                        : " · en cours"}{" "}
                      · {visitAmountDue(p, now).toFixed(1)} DT
                      {(() => {
                        const late = amountIfPaidNow(p, now);
                        if (!late || late.extra <= 0.001) return null;
                        return (
                          <span className="ml-1 font-semibold text-orange-700">
                            → {late.amountIfPaidNow.toFixed(1)} DT maintenant
                          </span>
                        );
                      })()}
                      {promoPriceOf(p) != null ? (
                        <s className="ml-1 text-muted-foreground">
                          {p.priceBeforePromo?.toFixed(1)}
                        </s>
                      ) : null}
                      {promoPriceOf(p) != null ? (
                        <span className="ml-1 font-medium text-emerald-700">
                          promo
                        </span>
                      ) : null}
                    </span>
                    <div className="flex shrink-0 items-center gap-0.5">
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        className="h-6 w-6"
                        title="Modifier ce passage"
                        onClick={() => setEditRow(p)}
                      >
                        <Pencil className="h-3 w-3" />
                      </Button>
                      <AlertDialog>
                        <AlertDialogTrigger asChild>
                          <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            className="h-6 w-6"
                            title="Supprimer ce passage"
                            hidden={!canDelete}
                          >
                            <Trash2 className="h-3 w-3 text-destructive" />
                          </Button>
                        </AlertDialogTrigger>
                        <AlertDialogContent>
                          <AlertDialogHeader>
                            <AlertDialogTitle>
                              Supprimer le passage #{i + 1} ?
                            </AlertDialogTitle>
                            <AlertDialogDescription>
                              {format(
                                new Date(p.registredTime),
                                "HH:mm"
                              )}{" "}
                              · {visitAmountDue(p, now).toFixed(1)}{" "}
                              DT — les autres passages restent.
                            </AlertDialogDescription>
                          </AlertDialogHeader>
                          <AlertDialogFooter>
                            <AlertDialogCancel>
                              Annuler
                            </AlertDialogCancel>
                            <AlertDialogAction
                              onClick={() =>
                                remove.mutate(p.id)
                              }
                            >
                              Supprimer
                            </AlertDialogAction>
                          </AlertDialogFooter>
                        </AlertDialogContent>
                      </AlertDialog>
                      <PayStateButton
                        status={visitStatus(p)}
                        paid={p.isPayed}
                        leftUnpaid={isLeftUnpaid(p)}
                        onClick={() => setReglerRow(p)}
                        small
                      />
                    </div>
                  </div>
                ))
              : null}
          </div>
        ) : amountIfPaidNow(row, now) ? (
          <LeftUnpaidAmount
            info={amountIfPaidNow(row, now)!}
            cafe={cafe}
          />
        ) : rowPricing(row, now) ? (
          <JournalPricingAmountCell row={row} now={now} addon={cafe} />
        ) : (
          <>
            {promoPriceOf(row) != null && cafe <= 0.001 ? (
              <PromoPriceTag
                row={row}
                amount={visitAmountDue(row, now)}
              />
            ) : (
              <>{(visitAmountDue(row, now) + cafe).toFixed(1)} DT</>
            )}
            {cafe > 0.001 ? (
              <div className="text-[11px] tabular-nums text-amber-800">
                dont café {cafe.toFixed(1)} DT
              </div>
            ) : null}
            {status === "present" &&
            p?.billingUnit === "HOURLY" &&
            p.category !== "ABONNEMENT" &&
            !p.durationHours ? (
              <span className="ml-1 text-xs text-muted-foreground">
                (compteur)
              </span>
            ) : null}
          </>
        )}
        {(row.booking?.feeOwed ?? 0) > 0 ? (
          <div className="text-[11px] font-semibold tabular-nums text-violet-800">
            + réservation {row.booking!.feeOwed.toFixed(1)} DT
          </div>
        ) : null}
        <div className="mt-1.5">
          {row.visitCount > 1 && row.passages?.length ? (
            <span className="text-[11px] text-muted-foreground">
              {row.passages.filter((p) => p.isPayed).length}/
              {row.passages.length} payés
            </span>
          ) : (
            <PayStateButton
              status={status}
              paid={row.isPayed}
              leftUnpaid={leftUnpaid}
              onClick={() => setReglerRow(row)}
            />
          )}
        </div>
        </>
      ),
      actions: (
        <div className="flex justify-end gap-1">
          {status === "reservation" ? (
            <Button
              size="sm"
              className="gap-1.5 bg-gradient-to-r from-indigo-600 to-violet-600 text-white hover:opacity-90"
              disabled={arrival.busy}
              onClick={() => confirmArrival(row)}
            >
              <LogIn className="h-4 w-4" />
              {row.booking?.waitingSince ? "Commencer" : "Est arrivé"}
            </Button>
          ) : null}
          {status === "present" ? (
            <Button
              size="icon"
              variant="ghost"
              title="Check-out"
              onClick={() => checkout.mutate(row.id)}
            >
              <LogOut className="h-4 w-4 text-primary" />
            </Button>
          ) : null}
          {isAnonymousVisit(row) && status === "present" ? (
            <>
              <Button
                size="sm"
                variant="outline"
                className="h-7 text-xs"
                title="Lier à un membre"
                onClick={() => openIdentity(row, "link")}
              >
                Lier
              </Button>
              <Button
                size="sm"
                variant="secondary"
                className="h-7 text-xs"
                title="Créer un membre"
                onClick={() => openIdentity(row, "create")}
              >
                Créer
              </Button>
            </>
          ) : null}
          <Button
            size="icon"
            variant="ghost"
            onClick={() => setEditRow(row)}
          >
            <Pencil className="h-4 w-4" />
          </Button>
          {m ? (
            <MemberLedgerDialog
              memberId={m.id}
              memberName={visitorLabel(row)}
              source="journal"
              journalId={row.id}
              defaultAmount={
                row.isPayed
                  ? undefined
                  : visitAmountDue(row, now)
              }
              trigger={
                <Button
                  size="icon"
                  variant="ghost"
                  title="Compte"
                >
                  <Banknote className="h-4 w-4" />
                </Button>
              }
            />
          ) : null}
          {m ? (
            <Button
              size="icon"
              variant="ghost"
              title="Fiche membre"
              onClick={() => setDetailMember(m)}
            >
              <UserRound className="h-4 w-4" />
            </Button>
          ) : null}
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button size="icon" variant="ghost" hidden={!canDelete}>
                <Trash2 className="h-4 w-4 text-destructive" />
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>
                  {row.visitCount > 1
                    ? `Supprimer les ${row.visitCount} passages ?`
                    : "Supprimer cette entrée ?"}
                </AlertDialogTitle>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Annuler</AlertDialogCancel>
                <AlertDialogAction
                  onClick={() => {
                    for (const id of passageIds) {
                      remove.mutate(id);
                    }
                  }}
                >
                  Supprimer
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>
      ),
    };
  };

  // Every filter as one-tap chips in one panel (owner: opening 7 dropdowns one by one to find the right one)
  const filterGroups: {
    label: string;
    value: string;
    set: (v: string) => void;
    options: { value: string; label: string }[];
  }[] = [
    {
      label: "Statut",
      value: statusFilter,
      set: setStatusFilter,
      options: [
        { value: "present", label: "Présent" },
        { value: "left", label: "Parti" },
        { value: "reservation", label: "Réservation" },
      ],
    },
    {
      label: "Paiement",
      value: payFilter,
      set: setPayFilter,
      options: [
        { value: "paid", label: "Payé" },
        { value: "unpaid", label: "Non payé" },
      ],
    },
    {
      label: "Profil",
      value: personFilter,
      set: setPersonFilter,
      options: [
        { value: "abonnement", label: "Abonnés" },
        { value: "visitor", label: "Visiteurs" },
      ],
    },
    {
      label: "Type",
      value: typeFilter,
      set: setTypeFilter,
      options: [
        { value: "visits", label: "Visites seules" },
        { value: "reservations", label: "Réservations seules" },
      ],
    },
    {
      label: "Tarif",
      value: tarifFilter,
      set: setTarifFilter,
      options: [
        { value: "abonnements", label: "Abonnements" },
        ...journalTarifs.map((p) => ({ value: p.id, label: p.name })),
      ],
    },
    ...(journalSpaces.length
      ? [
          {
            label: "Espace",
            value: spaceFilter,
            set: setSpaceFilter,
            options: journalSpaces.map((sp) => ({ value: sp.id, label: sp.name })),
          },
        ]
      : []),
    ...(tablesForFilter.length
      ? [
          {
            label: "Table",
            value: tableFilter,
            set: setTableFilter,
            options: tablesForFilter.map((name) => ({ value: name, label: name })),
          },
        ]
      : []),
  ];
  const activeFilters = filterGroups.flatMap((g) => {
    const o = g.options.find((x) => x.value === g.value);
    return g.value !== "all" && o ? [{ group: g, label: o.label }] : [];
  });

  const datePicker = (
    <>
      <Button
        variant="ghost"
        size="icon"
        className="h-8 w-8"
        onClick={() => setDate(addDays(selectedDate, -1))}
      >
        <ChevronLeft className="h-4 w-4" />
      </Button>
      <span className="min-w-[150px] flex-1 px-1 text-center text-sm font-medium sm:flex-none">
        {format(selectedDate, "EEEE d MMM yyyy", { locale: fr })}
      </span>
      <Button
        variant="ghost"
        size="icon"
        className="h-8 w-8"
        onClick={() => setDate(addDays(selectedDate, 1))}
      >
        <ChevronRight className="h-4 w-4" />
      </Button>
      <Button
        variant="ghost"
        size="sm"
        className="h-8"
        onClick={() => setDate(new Date())}
      >
        Aujourd&apos;hui
      </Button>
    </>
  );

  return (
    <div className="pb-24 max-sm:space-y-6 sm:flex sm:flex-col sm:gap-2.5">
      {arrival.dialog}
      {/* Late bills / late payments first, before anything else */}
      <div className={cn("sm:empty:hidden", tabCls("journal", "alertes"))}>
        <JournalUrgentBlock onMore={() => setRappelsOpen(true)} />
      </div>

      {/* Phones: the day in one card — 3 numbers, Check-in, Scanner, Plan */}
      <div className={cn("relative overflow-hidden rounded-[28px] bg-gradient-to-br from-indigo-600 to-violet-600 p-4 text-white shadow-lg shadow-indigo-500/30 sm:hidden", tabCls("journal"))}>
        <div className="mb-3 grid grid-cols-3 gap-2">
          {[
            { label: "Présents", value: String(present), on: () => setStatusFilter("present") },
            { label: "Encaissé", value: `${Math.round(revenue)} DT`, on: () => goTab("caisse") },
            { label: "Impayés", value: String(unpaid), on: () => setPayFilter("unpaid") },
          ].map((k) => (
            <button
              key={k.label}
              type="button"
              onClick={k.on}
              className="rounded-2xl bg-white/15 px-2.5 py-2 text-left transition-transform duration-150 active:scale-95"
            >
              <span className="block text-[11px] font-bold uppercase tracking-wide opacity-85">{k.label}</span>
              <span className="block text-xl font-black tabular-nums">{k.value}</span>
            </button>
          ))}
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setCheckInRequest((n) => n + 1)}
            className="h-14 flex-1 rounded-full bg-white text-lg font-black text-indigo-700 shadow-[0_0_0_6px_rgba(255,255,255,0.15)] transition-transform duration-150 active:scale-95"
          >
            + Check-in
          </button>
          <button
            type="button"
            onClick={() => setOccupancyOpen(true)}
            aria-label="Plan & places"
            className="relative grid h-14 w-14 place-items-center rounded-full border border-white/35 bg-white/15 transition-transform duration-150 active:scale-95"
          >
            <MapIcon className="h-6 w-6" />
            {capacity ? (
              <span className="absolute -right-1 -top-1 rounded-full bg-emerald-500 px-1.5 text-[11px] font-black tabular-nums">
                {free}
              </span>
            ) : null}
          </button>
        </div>
        <ArrivalScanButtons glass onOpen={setScanKind} className="mt-4" />
      </div>

      {/* Wide screens: the date and « Accueil » live in the top bar, always visible while scrolling */}
      {headerSlot
        ? createPortal(
            <>
              <div className="flex shrink-0 items-center gap-1">{datePicker}</div>
              <JournalReceptionToggles compact />
            </>,
            headerSlot
          )
        : null}
      <h1 className="sr-only">Journal</h1>
      <div className={cn("flex flex-wrap items-center gap-2 xl:hidden", tabCls("journal", "plus"))}>
        <div className={cn("flex w-full items-center gap-1 rounded-lg border bg-card px-1 py-1 sm:w-fit", tabCls("journal"))}>
          {datePicker}
        </div>
        <div className={cn("w-full sm:hidden", tabCls("plus"))}>
          <JournalReceptionToggles />
        </div>
        <div className="max-sm:hidden">
          <JournalReceptionToggles compact />
        </div>
      </div>

        <div className={cn("grid min-w-0 grid-cols-2 gap-2 max-sm:!mt-3 max-sm:[&>button]:h-14 max-sm:[&>button]:w-full max-sm:[&>button]:rounded-2xl sm:flex sm:flex-wrap sm:items-center", tabCls("journal"))}>
          {/* Phones: Check-in, Scanner and Plan are in the top card */}
          <div className="contents max-sm:hidden [&>button]:h-10 [&>button]:px-4">
            <QuickCheckInPanel
              presentMemberIds={presentMemberIds}
              onDone={() => refetch()}
              hotkey
              openRequest={checkInRequest}
            />
          </div>
          <JournalDeskTasks
            onPay={(id) => {
              const row = rows.find((r) => r.id === id);
              if (row) setReglerRow(row);
              else router.push("/journal");
            }}
            onBuy={setBuyItemId}
            giftJournalId={(memberId) => rows.find((r) => r.memberID === memberId)?.id ?? null}
          />
          <JournalRelances />
          <JournalRappelsButton open={rappelsOpen} onOpenChange={setRappelsOpen} />
          <ArrivalScanButtons onOpen={setScanKind} className="max-sm:hidden [&>button]:h-10 [&>button]:rounded-md [&>button]:border [&>button]:px-4 [&>button]:text-sm [&>button]:font-semibold" />
          <div className="contents sm:[&>button]:h-10 sm:[&>button]:px-4 max-sm:[&>button]:h-14 max-sm:[&>button]:w-full max-sm:[&>button]:rounded-2xl">
            <ReservationPanel
              journalDate={selectedDate}
              onDone={() => refetch()}
              openRequest={resaRequest}
            />
          </div>
          {/* Opened by « Places libres », Plus or a seat: no button of its own */}
          <SeatOccupancyBoard
            triggerClassName="hidden"
            date={selectedDate}
            open={occupancyOpen}
            onOpenChange={(o) => {
              setOccupancyOpen(o);
              if (!o) {
                setFocusSeatLabel(null);
                setFocusSpaceId(null);
              }
            }}
            focusSeatLabel={focusSeatLabel}
            focusSpaceId={focusSpaceId}
          />
          {/* Computers: in the Café tile */}
          <div className="contents sm:hidden [&>button]:h-14 [&>button]:w-full [&>button]:rounded-2xl">
            <JournalCommandesRail date={selectedDate} />
          </div>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="lg" title="Plus d’actions" className="ml-auto h-10 px-4 max-sm:hidden">
                <MoreHorizontal className="mr-2 h-4 w-4" />
                Plus
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={() => setOccupancyOpen(true)}>
                <MapIcon className="mr-2 h-4 w-4" />
                Plan & places
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <Link href="/abonnements">
                  <CalendarDays className="mr-2 h-4 w-4" />
                  Abonnements
                </Link>
              </DropdownMenuItem>
              <DropdownMenuItem onClick={exportPrint}>
                <Printer className="mr-2 h-4 w-4" />
                Imprimer / PDF
              </DropdownMenuItem>
              <DropdownMenuItem onClick={exportWhatsApp}>
                <Share2 className="mr-2 h-4 w-4" />
                Exporter sur WhatsApp
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                disabled={endOfDay.isPending}
                onClick={() => setCloseRequest((n) => n + 1)}
              >
                <Moon className="mr-2 h-4 w-4" />
                Fin de journée
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

      {/* Phones; computers open it from the Réservations number */}
      <div className={cn("empty:hidden sm:hidden", tabCls("journal"))}>
      <JournalReservationReminder
        date={selectedDate}
        onShowSeat={(label, spaceId) => {
          setFocusSeatLabel(label);
          setFocusSpaceId(spaceId);
          setOccupancyOpen(true);
        }}
      />
      </div>

      <JournalDayStrip
        date={selectedDate}
        present={present}
        arrived={arrived}
        left={leftCount}
        leftUnpaid={leftUnpaidCount}
        reservations={reservations}
        revenue={revenue}
        visits={revenueVisits}
        abos={revenueAbo}
        cafe={revenueCafe}
        ifAllPay={ifAllPay}
        unpaid={unpaid}
        occupied={occupied}
        capacity={capacity}
        free={free}
        overflow={occupancy?.overflowCapacity != null ? `${overflowOcc}/${occupancy.overflowCapacity}` : null}
        onPresent={() => setStatusFilter(statusFilter === "present" ? "all" : "present")}
        onLeftUnpaid={() => setQuickFilter("left_unpaid")}
        onUnpaid={() => setPayFilter(payFilter === "unpaid" ? "all" : "unpaid")}
        onPlan={() => setOccupancyOpen(true)}
        onShowSeat={(label, spaceId) => {
          setFocusSeatLabel(label);
          setFocusSpaceId(spaceId);
          setOccupancyOpen(true);
        }}
      />

      {/* Phones: number cards of the Caisse and Alertes tabs */}
      <div className={cn("grid grid-cols-3 gap-2 sm:hidden", tabCls("caisse", "alertes"))}>
        {[
          { label: "Réservations", value: String(reservations), tab: "alertes" as PhoneTab },
          {
            label: "Encaissé",
            tab: "caisse" as PhoneTab,
            value: `${revenue.toFixed(1)} DT`,
            hint: `Visites ${revenueVisits.toFixed(1)} · Abonnements ${revenueAbo.toFixed(1)} · Café ${revenueCafe.toFixed(1)} DT`,
          },
          {
            label: "Si tout paie",
            tab: "caisse" as PhoneTab,
            value: `${ifAllPay.toFixed(1)} DT`,
            hint:
              ifAllPay > revenue + 0.05
                ? `Reste ${(ifAllPay - revenue).toFixed(1)} DT à encaisser (tarifs + café)`
                : "Tout le monde a réglé (ou rien à facturer)",
          },
          { label: "Impayés", value: String(unpaid), href: "/impayes", tab: "caisse" as PhoneTab },
        ].map((k) => (
          <Card key={k.label} className={cn("px-3 py-2.5", tabCls(k.tab))}>
            <CardHeader className="p-0 pb-0.5">
              <CardTitle className="text-xs font-medium text-muted-foreground">
                {k.label}
              </CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              {"href" in k && k.href ? (
                <Link href={k.href} className="text-xl font-extrabold tabular-nums hover:underline">
                  {k.value}
                </Link>
              ) : (
                <div className="text-xl font-extrabold tabular-nums">{k.value}</div>
              )}
              {"hint" in k && k.hint ? (
                <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground max-sm:hidden">{k.hint}</p>
              ) : null}
            </CardContent>
          </Card>
        ))}
      </div>

      {/* One instance of each: a tile on computers, a card on phones */}
      <div className={cn("grid gap-2 max-sm:grid-cols-1 sm:grid-cols-2 sm:gap-2.5 lg:grid-cols-[1.1fr_.76fr_1.3fr_1.06fr]", phoneTab === "caisse" && "max-sm:!mt-2", tabCls("cafe", "caisse"))}>
        <div className={cn("min-w-0", tabCls("cafe"))}>
          <JournalCoffeeCell
            trigger="bar"
            anonymous
            memberId={null}
            journalId={null}
            memberName="Café comptoir (passant)"
            dateKey={selectedDayKey}
            orders={counterOrders}
            popularity={productPopularity}
            people={cafePeople}
            missingItemOf={missingItemOf}
            onBuy={setBuyItemId}
            openRequest={cafeRequest}
          />
        </div>
        <div className={cn("min-w-0", tabCls("caisse"))}>
          {isStaff ? (
            <StaffExpenseButton />
          ) : (
            <JournalExpenseCard date={selectedDayKey} total={dayExpensesTotal} onOpen={openExpenses} />
          )}
        </div>
        <div className={cn("min-w-0", tabCls("caisse"))}>
          <JournalCaisseCard
            date={selectedDayKey}
            present={present}
            onCheckoutAll={() => endOfDay.mutateAsync()}
            onExpense={openExpenses}
            closeRequest={closeRequest}
          />
        </div>
        <div className={cn("min-w-0 max-sm:mt-4", tabCls("cafe"))}>
          <JournalStockCard overview={stockOverview} onBuy={setBuyItemId} />
        </div>
      </div>

      {/* Phones; computers open it from « Rappels » */}
      <div className={cn("sm:hidden", tabCls("alertes"))}>
        <JournalAlertStrip />
      </div>
      {stockOverview ? (
        <BuyDialog
          open={!!buyItemId}
          onOpenChange={(o) => !o && setBuyItemId(null)}
          overview={stockOverview}
          preselect={buyItemId}
          edit={null}
          onDone={() => {
            queryClient.invalidateQueries({ queryKey: ["stock-overview"] });
            queryClient.invalidateQueries({ queryKey: ["products"] });
            queryClient.invalidateQueries({ queryKey: ["journal", "desk-tasks"] });
          }}
        />
      ) : null}

      {/* Computers: search, Filtres, chips that concern someone and the order, on one line */}
      <div className={cn("max-sm:space-y-3 sm:flex sm:flex-wrap sm:items-center sm:gap-2", tabCls("journal", "alertes"))}>
        {/* Phones: a 2-column grid in Alertes (no sideways scrolling); tapping one shows the list */}
        <div className={cn("grid grid-cols-2 gap-2 sm:order-2 sm:contents", tabCls("alertes"))}>
          {quickChips.map((chip) => {
            const active = quickFilter === chip.id;
            return (
              <button
                key={chip.id}
                type="button"
                data-active={active}
                onClick={() => {
                  setQuickFilter(active ? "all" : chip.id);
                  if (!active && isPhone()) goTab("journal");
                }}
                className={cn(
                  "inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors sm:order-2 max-sm:min-h-12 max-sm:rounded-2xl max-sm:text-sm",
                  !active && !chip.count && "sm:hidden",
                  chip.tone
                )}
              >
                <span className="contents sm:max-2xl:hidden">{chip.icon}</span>
                {chip.short ? (
                  <>
                    <span className="sm:hidden">{chip.label}</span>
                    <span className="max-sm:hidden">{chip.short}</span>
                  </>
                ) : (
                  chip.label
                )}
                {typeof chip.count === "number" ? (
                  <span
                    className={cn(
                      "rounded-full px-1.5 py-0.5 text-[10px] font-bold",
                      active ? "bg-white/25" : "bg-black/5"
                    )}
                  >
                    {chip.count}
                  </span>
                ) : null}
              </button>
            );
          })}
          {hasActiveFilters ? (
            <button
              type="button"
              onClick={clearAllFilters}
              className="inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-1.5 text-xs text-muted-foreground hover:text-foreground sm:order-4"
            >
              <FilterX className="h-3.5 w-3.5" />
              Tout effacer
            </button>
          ) : null}
          {/* Phones: in the Filtres sheet */}
          <div className="ml-auto inline-flex shrink-0 items-center rounded-full border bg-card p-0.5 text-xs sm:order-5 max-sm:hidden">
            {(
              [
                { id: "arrival", label: "Arrivée" },
                { id: "seat", label: "Place" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setSortMode(opt.id)}
                className={cn(
                  "rounded-full px-3 py-1 font-medium transition-colors",
                  sortMode === opt.id
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* Phones: 4 views that fit the width, the rest in Filtres */}
        <div className={cn("grid grid-cols-4 rounded-full bg-card p-1 shadow-sm sm:hidden", tabCls("journal"))}>
          {(
            [
              { label: "Tous", n: rows.length, on: statusFilter === "all" && payFilter === "all", set: () => { setStatusFilter("all"); setPayFilter("all"); } },
              { label: "Là", n: present, on: statusFilter === "present" && payFilter === "all", set: () => { setStatusFilter("present"); setPayFilter("all"); } },
              { label: "Impayés", n: unpaid, on: payFilter === "unpaid" && statusFilter === "all", set: () => { setStatusFilter("all"); setPayFilter("unpaid"); } },
              { label: "Partis", n: leftCount, on: statusFilter === "left" && payFilter === "all", set: () => { setStatusFilter("left"); setPayFilter("all"); } },
            ]
          ).map((v) => (
            <button
              key={v.label}
              type="button"
              aria-pressed={v.on}
              onClick={v.set}
              className={cn(
                "flex h-11 flex-col items-center justify-center rounded-full text-[13px] font-bold leading-tight transition-colors duration-200",
                v.on ? "bg-gradient-to-br from-indigo-600 to-violet-600 text-white" : "text-muted-foreground"
              )}
            >
              {v.label}
              <span className="text-xs tabular-nums">{v.n}</span>
            </button>
          ))}
        </div>

        <div className={cn("flex items-center gap-2 sm:order-1", tabCls("journal"))}>
          <div className="relative min-w-0 flex-1 sm:flex-none sm:basis-52 2xl:basis-60">
            <Input
              ref={searchRef}
              className="h-10 pr-9"
              placeholder="Nom, téléphone ou #"
              aria-label="Chercher un nom, un téléphone ou un numéro"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.preventDefault();
                  setSearch("");
                }
              }}
            />
            {search ? (
              <button
                type="button"
                onClick={() => {
                  setSearch("");
                  searchRef.current?.focus();
                }}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded-sm p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                aria-label="Effacer la recherche"
                title="Effacer la recherche (Échap)"
              >
                <X className="h-4 w-4" />
              </button>
            ) : null}
          </div>
          <Button
            type="button"
            variant={activeFilters.length ? "default" : "outline"}
            onClick={() => setFiltersOpen(true)}
            className={cn(
              "h-10 shrink-0 gap-1.5 rounded-full px-4 font-semibold",
              activeFilters.length && "bg-gradient-to-br from-indigo-600 to-violet-600 text-white hover:opacity-90"
            )}
          >
            <SlidersHorizontal className="h-4 w-4" />
            Filtres
            {activeFilters.length ? (
              <span className="rounded-full bg-white/25 px-1.5 text-xs font-bold tabular-nums">{activeFilters.length}</span>
            ) : null}
          </Button>
        </div>

        {/* Computers: one tap to see who has not paid (phones have « Impayés » in the bar above) */}
        <button
          type="button"
          aria-pressed={payFilter === "unpaid"}
          onClick={() => setPayFilter(payFilter === "unpaid" ? "all" : "unpaid")}
          className={cn(
            "inline-flex h-10 shrink-0 items-center gap-2 rounded-full border px-4 text-sm font-semibold transition-[background-color,color,border-color,transform] duration-200 active:scale-95 motion-reduce:transition-none sm:order-2 max-sm:hidden",
            payFilter === "unpaid"
              ? "border-transparent bg-rose-600 text-white hover:bg-rose-700"
              : "border-rose-200 bg-card text-rose-700 hover:bg-rose-50"
          )}
        >
          <Wallet className="h-4 w-4" />
          Non payé
          <span
            className={cn(
              "rounded-full px-1.5 text-xs font-bold tabular-nums",
              payFilter === "unpaid" ? "bg-white/25" : "bg-rose-100"
            )}
          >
            {unpaid}
          </span>
        </button>

        {activeFilters.length ? (
          <div className={cn("flex flex-wrap items-center gap-1.5 sm:order-3", tabCls("journal"))}>
            {activeFilters.map(({ group, label }) => (
              <button
                key={group.label}
                type="button"
                onClick={() => group.set("all")}
                className="inline-flex items-center gap-1 rounded-full bg-indigo-50 py-1 pl-3 pr-2 text-xs font-semibold text-indigo-700 transition-colors duration-150 animate-in fade-in-0 zoom-in-95 hover:bg-indigo-100 motion-reduce:animate-none dark:bg-indigo-950 dark:text-indigo-200"
                aria-label={`Retirer le filtre ${group.label} : ${label}`}
              >
                {label}
                <X className="h-3.5 w-3.5" />
              </button>
            ))}
          </div>
        ) : null}

        <Dialog open={filtersOpen} onOpenChange={setFiltersOpen}>
          <DialogContent phoneSheet className="gap-5 overflow-y-auto sm:max-w-lg max-sm:p-4">
            <DialogHeader className="text-left">
              <DialogTitle>Filtres</DialogTitle>
            </DialogHeader>
            <div className="space-y-2 sm:hidden">
              <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Ordre</p>
              <div className="flex flex-wrap gap-1.5">
                {(
                  [
                    { id: "arrival", label: "Ordre d'arrivée" },
                    { id: "seat", label: "Par place" },
                  ] as const
                ).map((o) => (
                  <button
                    key={o.id}
                    type="button"
                    aria-pressed={sortMode === o.id}
                    onClick={() => setSortMode(o.id)}
                    className={cn(
                      "min-h-10 rounded-full border px-4 text-sm font-semibold transition-colors duration-200",
                      sortMode === o.id
                        ? "border-transparent bg-gradient-to-br from-indigo-600 to-violet-600 text-white"
                        : "bg-background text-foreground"
                    )}
                  >
                    {o.label}
                  </button>
                ))}
              </div>
            </div>
            {/* Phones: these are in the Alertes tab */}
            <div className="space-y-2 max-sm:hidden">
              <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">À surveiller</p>
              <div className="flex flex-wrap gap-1.5">
                {quickChips.map((chip) => {
                  const on = quickFilter === chip.id;
                  return (
                    <button
                      key={chip.id}
                      type="button"
                      aria-pressed={on}
                      onClick={() => setQuickFilter(on ? "all" : chip.id)}
                      className={cn(
                        "min-h-10 rounded-full border px-4 text-sm font-semibold transition-[background-color,color,border-color,transform] duration-150 active:scale-95 motion-reduce:transition-none",
                        on
                          ? "border-transparent bg-gradient-to-br from-indigo-600 to-violet-600 text-white"
                          : "bg-background text-foreground hover:border-primary/40"
                      )}
                    >
                      {chip.label}
                      {typeof chip.count === "number" ? ` ${chip.count}` : ""}
                    </button>
                  );
                })}
              </div>
            </div>
            {filterGroups.map((g) => (
              <div key={g.label} className="space-y-2">
                <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">{g.label}</p>
                <div className="flex flex-wrap gap-1.5">
                  {[{ value: "all", label: "Tous" }, ...g.options].map((o) => {
                    const on = g.value === o.value;
                    return (
                      <button
                        key={o.value}
                        type="button"
                        aria-pressed={on}
                        onClick={() => g.set(o.value)}
                        className={cn(
                          "min-h-10 rounded-full border px-4 text-sm font-semibold transition-[background-color,color,border-color,transform] duration-150 active:scale-95 motion-reduce:transition-none",
                          on
                            ? "border-transparent bg-gradient-to-br from-indigo-600 to-violet-600 text-white"
                            : "bg-background text-foreground hover:border-primary/40"
                        )}
                      >
                        {o.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
            <div className="sticky bottom-0 -mx-1 flex gap-2 bg-background px-1 pt-2">
              {activeFilters.length ? (
                <Button
                  type="button"
                  variant="ghost"
                  className="h-12 rounded-full"
                  onClick={() => filterGroups.forEach((g) => g.set("all"))}
                >
                  Effacer
                </Button>
              ) : null}
              <Button
                type="button"
                className="h-12 flex-1 rounded-full bg-gradient-to-br from-indigo-600 to-violet-600 text-base font-bold text-white hover:opacity-90"
                onClick={() => setFiltersOpen(false)}
              >
                Voir {displayRows.length} {displayRows.length > 1 ? "personnes" : "personne"}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      </div>

      {/* Phones: « Actions du jour » (from the menu) — settings and day actions */}
      <div className={cn("space-y-3 sm:hidden", tabCls("plus"))}>
        <div className="grid grid-cols-2 gap-2 [&>*:last-child:nth-child(odd)]:col-span-2">
          {[
            { label: "Fin de journée", icon: Moon, on: () => setCloseRequest((n) => n + 1), disabled: endOfDay.isPending },
            { label: "Export WhatsApp", icon: Share2, on: exportWhatsApp },
            { label: "Imprimer", icon: Printer, on: exportPrint },
            { label: "Actualiser", icon: RefreshCw, on: () => queryClient.invalidateQueries() },
            { label: "Abonnements", icon: CalendarDays, on: () => router.push("/abonnements") },
          ].map((t) => (
            <button
              key={t.label}
              type="button"
              disabled={t.disabled}
              onClick={t.on}
              className="flex min-h-[88px] flex-col items-start justify-between rounded-3xl bg-card p-4 text-left font-bold shadow-sm transition-transform duration-150 active:scale-95 disabled:opacity-50"
            >
              <t.icon className="h-6 w-6 text-indigo-600 dark:text-indigo-400" />
              {t.label}
            </button>
          ))}
        </div>
      </div>

      <Card className={tabCls("journal")}>
        <CardContent className="p-0">
          {isLoading ? (
            <div className="space-y-2 p-4">
              {Array.from({ length: 5 }).map((_, i) => (
                <Skeleton key={i} className="h-12 w-full" />
              ))}
            </div>
          ) : isError ? (
            <div className="p-6 text-center">
              <p className="mb-2 text-sm text-destructive">
                Impossible de charger le journal
              </p>
              <Button variant="outline" onClick={() => refetch()}>
                Réessayer
              </Button>
            </div>
          ) : !displayRows.length ? (
            <div className="flex flex-col items-center gap-3 p-10 text-center">
              <p className="text-muted-foreground">
                {hasActiveFilters
                  ? "Aucun résultat pour cette recherche / ces filtres"
                  : "Aucune entrée pour cette date"}
              </p>
              {hasActiveFilters ? (
                <Button variant="outline" onClick={clearAllFilters}>
                  <FilterX className="mr-1.5 h-4 w-4" />
                  Effacer filtres
                </Button>
              ) : (
                <div className="flex flex-wrap justify-center gap-2">
                  <ReservationPanel journalDate={selectedDate} />
                  <QuickCheckInPanel presentMemberIds={presentMemberIds} />
                </div>
              )}
            </div>
          ) : (
            <>
              {/* Phone: one compact card per visit, tap → summary sheet */}
              <ul className="space-y-2 bg-slate-50 p-2 md:hidden dark:bg-transparent">
                {displayRows.map((row, i) => {
                  const v = visitView(row);
                  const allPaid =
                    row.isPayed ||
                    (!!row.passages?.length && row.passages.every((x) => x.isPayed));
                  const chip = v.firstVisit
                    ? { label: "Nouveau", tone: "bg-violet-100 text-violet-800" }
                    : v.leftUnpaid
                      ? { label: "Parti sans payer", tone: "bg-orange-100 text-orange-800" }
                      : v.over
                        ? { label: "Dépassement", tone: "bg-amber-100 text-amber-800" }
                        : v.p?.category === "ABONNEMENT" || v.p?.type === "abonnement"
                          ? { label: "Abonné", tone: "bg-violet-100 text-violet-800" }
                          : v.visitNumber > 1
                            ? { label: `${v.visitNumber}ᵉ visite`, tone: "bg-sky-100 text-sky-800" }
                            : null;
                  return (
                    <li
                      key={row.id}
                      className="v-rise"
                      style={{ animationDelay: `${Math.min(i, 10) * 30}ms` }}
                    >
                      <div
                        role="button"
                        tabIndex={0}
                        onClick={() => setSheetId(row.id)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            setSheetId(row.id);
                          }
                        }}
                        className={cn(
                          "flex cursor-pointer items-center gap-3 rounded-3xl bg-white p-3 shadow-sm transition-transform duration-150 active:scale-[0.98] motion-reduce:transition-none dark:bg-card",
                          !allPaid && v.status !== "reservation" &&
                            "shadow-[inset_4px_0_0_0_rgb(225_29_72)]",
                          v.leftUnpaid && "shadow-[inset_4px_0_0_0_rgb(234_88_12)]",
                          v.selected && "ring-2 ring-indigo-400"
                        )}
                      >
                        <span className="relative shrink-0">
                          <VisitorAvatar
                            name={visitorLabel(row)}
                            src={v.m?.avatarUrl}
                            className="h-11 w-11"
                          />
                          {v.status === "present" ? (
                            <span className="absolute -bottom-0.5 -right-0.5 h-3.5 w-3.5 rounded-full border-2 border-white bg-emerald-500" />
                          ) : null}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex min-w-0 items-center gap-1.5">
                            <p className="truncate font-bold text-slate-900 dark:text-foreground">
                              {visitorLabel(row)}
                            </p>
                            {row.viaApp ? <AppMark /> : null}
                            <PeopleChip row={row} />
                            <BookingChip row={row} />
                            {chip ? (
                              <span
                                className={cn(
                                  "shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold",
                                  chip.tone
                                )}
                              >
                                {chip.label}
                              </span>
                            ) : null}
                          </div>
                          <p className="truncate text-[13px] tabular-nums text-slate-500">
                            {v.status === "present" ? (
                              <strong className={resolveSeat(row) ? "text-indigo-700 dark:text-indigo-300" : "text-amber-700"}>
                                {resolveSeat(row) ? `Place ${resolveSeat(row)!.seatId}` : "Sans place"} ·{" "}
                              </strong>
                            ) : null}
                            {v.status === "reservation"
                              ? row.booking?.waitingSince
                                ? `En attente depuis ${slotTime(row.booking.waitingSince)}`
                                : "Réservation"
                              : `${format(new Date(row.registredTime), "HH:mm")}${
                                  v.status === "left" && row.leaveTime
                                    ? ` → ${format(new Date(row.leaveTime), "HH:mm")}`
                                    : ""
                                } · ${durationLabel(row)}`}
                            {v.p?.name ? ` · ${v.p.name}` : ""}
                          </p>
                          {row.memberID && !personName(v.m) ? <AddNameButton memberId={row.memberID} refLabel={v.m?.ref} /> : null}
                        </div>
                        <div
                          className="flex shrink-0 flex-col items-end gap-1"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <p
                            className={cn(
                              "text-sm font-extrabold tabular-nums",
                              allPaid ? "text-slate-900 dark:text-foreground" : "text-rose-600"
                            )}
                          >
                            {visitTotal(row, v.cafe).toFixed(1)} DT
                          </p>
                          {row.visitCount > 1 && row.passages?.length ? (
                            <span className="text-[11px] text-muted-foreground">
                              {row.passages.filter((x) => x.isPayed).length}/
                              {row.passages.length} payés
                            </span>
                          ) : (
                            <PayStateButton
                              status={v.status}
                              paid={row.isPayed}
                              leftUnpaid={v.leftUnpaid}
                              onClick={() => setReglerRow(row)}
                              small
                            />
                          )}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
              <div className="hidden md:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-10">
                    <Checkbox
                      checked={allFilteredSelected}
                      onCheckedChange={toggleSelectAll}
                      aria-label="Tout sélectionner"
                    />
                  </TableHead>
                  <TableHead>Visiteur</TableHead>
                  <TableHead>Café</TableHead>
                  <TableHead>Forfait</TableHead>
                  <TableHead>Place</TableHead>
                  <TableHead>Temps</TableHead>
                  <TableHead>À payer</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {displayRows.map((row) => {
                  const v = visitView(row);
                  return (
                    <TableRow
                      key={row.id}
                      data-state={v.selected ? "selected" : undefined}
                      className={v.rowClass}
                    >
                      <TableCell>{v.select}</TableCell>
                      <TableCell>{v.visitor}</TableCell>
                      <TableCell>{v.cafeCell}</TableCell>
                      <TableCell>{v.forfait}</TableCell>
                      <TableCell>{v.place}</TableCell>
                      <TableCell>{v.time}</TableCell>
                      <TableCell>{v.amount}</TableCell>
                      <TableCell className="text-right">{v.actions}</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {selectedIds.size > 0 ? (
        <div className="fixed bottom-4 left-1/2 z-40 max-sm:bottom-28 flex w-[min(920px,calc(100%-2rem))] -translate-x-1/2 flex-wrap items-center justify-between gap-3 rounded-xl border bg-card px-4 py-3 shadow-lg">
          <div className="flex items-center gap-2 text-sm font-medium">
            <Badge variant="secondary">{selectedIds.size}</Badge>
            sélectionné{selectedIds.size > 1 ? "s" : ""}
            <Button variant="ghost" size="sm" onClick={clearSelection}>
              Tout désélectionner
            </Button>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              className="bg-emerald-600 hover:bg-emerald-700"
              onClick={() => setCaisseOpen(true)}
            >
              <Banknote className="mr-1.5 h-3.5 w-3.5" />
              Encaisser ({selectedRows.length})
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={
                !selectedPresent.length || bulkCheckout.isPending
              }
              onClick={() =>
                bulkCheckout.mutate(selectedPresent.map((r) => r.id))
              }
            >
              <LogOut className="mr-1.5 h-3.5 w-3.5" />
              Check-out ({selectedPresent.length})
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={!selectedIds.size || bulkPay.isPending}
              onClick={() =>
                bulkPay.mutate({
                  ids: [...selectedIds],
                  isPayed: true,
                })
              }
            >
              <Wallet className="mr-1.5 h-3.5 w-3.5" />
              Marquer payé
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={!selectedIds.size || bulkPay.isPending}
              onClick={() =>
                bulkPay.mutate({
                  ids: [...selectedIds],
                  isPayed: false,
                })
              }
            >
              Marquer non payé
            </Button>
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button
                  size="sm"
                  variant="destructive"
                  hidden={!canDelete}
                  disabled={!selectedIds.size || bulkDelete.isPending}
                >
                  <Trash2 className="mr-1.5 h-3.5 w-3.5" />
                  Supprimer
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>
                    Supprimer {selectedIds.size} entrée
                    {selectedIds.size > 1 ? "s" : ""} ?
                  </AlertDialogTitle>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Annuler</AlertDialogCancel>
                  <AlertDialogAction
                    onClick={() => bulkDelete.mutate([...selectedIds])}
                  >
                    Supprimer
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </div>
        </div>
      ) : null}

      {(() => {
        const row = sheetId ? displayRows.find((r) => r.id === sheetId) : null;
        if (!row) return null;
        const v = visitView(row);
        const total = visitTotal(row, v.cafe);
        const multi = row.visitCount > 1 && !!row.passages?.length;
        const unpaidPassage = multi ? row.passages!.find((x) => !x.isPayed) : null;
        const allPaid = multi ? !unpaidPassage : row.isPayed;
        const tile =
          "flex flex-col items-center justify-center gap-1 rounded-2xl bg-slate-50 py-2 text-[11px] font-semibold text-slate-700 transition-colors hover:bg-slate-100 dark:bg-muted dark:text-foreground";
        const main =
          v.status === "reservation"
            ? { label: row.booking?.waitingSince ? "Commencer" : "Est arrivé", run: () => confirmArrival(row) }
            : !allPaid
              ? {
                  label: `Régler ${total.toFixed(1)} DT`,
                  run: () => setReglerRow(unpaidPassage ?? row),
                }
              : v.status === "present"
                ? { label: "Départ", run: () => checkout.mutate(row.id) }
                : { label: "Modifier", run: () => setEditRow(row) };
        return (
          <QuestSheet
            open
            onOpenChange={(o) => !o && setSheetId(null)}
            ignoreGate
            tone="violet"
            eyebrow="Visite du jour"
            icon={
              <VisitorAvatar
                name={visitorLabel(row)}
                src={v.m?.avatarUrl}
                className="h-10 w-10 ring-2 ring-amber-300"
              />
            }
            title={<span className="truncate">{visitorLabel(row)}</span>}
            subtitle={
              v.status === "reservation"
                ? "Réservation"
                : `${format(new Date(row.registredTime), "HH:mm")}${
                    row.leaveTime ? ` → ${format(new Date(row.leaveTime), "HH:mm")}` : " · en cours"
                  } · ${durationLabel(row)}`
            }
            reward={{ label: "À payer", value: `${total.toFixed(1)} DT` }}
            chip={{
              label: "État",
              value:
                v.status === "reservation"
                  ? "Réservé"
                  : allPaid
                    ? "Payé"
                    : v.leftUnpaid
                      ? "Parti"
                      : "À payer",
            }}
            footer={
              <div className="space-y-2">
                <button
                  type="button"
                  onClick={main.run}
                  className="h-14 w-full rounded-full bg-gradient-to-r from-indigo-600 to-violet-600 text-base font-extrabold text-white shadow-lg shadow-violet-500/30 transition-transform duration-150 active:scale-[0.98] motion-reduce:transition-none"
                >
                  {main.label}
                </button>
                <div className="grid grid-cols-4 gap-2">
                  <button type="button" className={tile} onClick={() => setEditRow(row)}>
                    <Pencil className="h-5 w-5" />
                    Modifier
                  </button>
                  {v.status === "present" ? (
                    <button type="button" className={tile} onClick={() => checkout.mutate(row.id)}>
                      <LogOut className="h-5 w-5" />
                      Départ
                    </button>
                  ) : null}
                  {v.m ? (
                    <MemberLedgerDialog
                      memberId={v.m.id}
                      memberName={visitorLabel(row)}
                      source="journal"
                      journalId={row.id}
                      defaultAmount={row.isPayed ? undefined : visitAmountDue(row, now)}
                      trigger={
                        <button type="button" className={tile}>
                          <Banknote className="h-5 w-5" />
                          Compte
                        </button>
                      }
                    />
                  ) : null}
                  {v.m ? (
                    <button type="button" className={tile} onClick={() => setDetailMember(v.m!)}>
                      <UserRound className="h-5 w-5" />
                      Fiche
                    </button>
                  ) : null}
                  {isAnonymousVisit(row) && v.status === "present" ? (
                    <>
                      <button type="button" className={tile} onClick={() => openIdentity(row, "link")}>
                        <UserRound className="h-5 w-5" />
                        Lier
                      </button>
                      <button type="button" className={tile} onClick={() => openIdentity(row, "create")}>
                        <UserRound className="h-5 w-5" />
                        Créer
                      </button>
                    </>
                  ) : null}
                </div>
                <div className="flex items-center justify-between pt-1">
                  <label className="flex h-10 items-center gap-2 text-xs font-semibold text-slate-600">
                    <Checkbox
                      checked={v.selected}
                      onCheckedChange={() => toggleSelect(row.id, v.passageIds)}
                    />
                    Sélectionner
                  </label>
                  {canDelete ? (
                    <AlertDialog>
                      <AlertDialogTrigger asChild>
                        <button type="button" className="h-10 px-2 text-xs font-semibold text-rose-600">
                          Supprimer
                        </button>
                      </AlertDialogTrigger>
                      <AlertDialogContent>
                        <AlertDialogHeader>
                          <AlertDialogTitle>
                            {row.visitCount > 1
                              ? `Supprimer les ${row.visitCount} passages ?`
                              : "Supprimer cette entrée ?"}
                          </AlertDialogTitle>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                          <AlertDialogCancel>Annuler</AlertDialogCancel>
                          <AlertDialogAction
                            onClick={() => {
                              for (const id of v.passageIds) remove.mutate(id);
                            }}
                          >
                            Supprimer
                          </AlertDialogAction>
                        </AlertDialogFooter>
                      </AlertDialogContent>
                    </AlertDialog>
                  ) : null}
                </div>
              </div>
            }
          >
            <div className="space-y-2">
              {canSetPeople(row) ? (
                <JournalPeopleStepper
                  row={row}
                  perPerson={visitAmountDue(row, now) / peopleOf(row)}
                />
              ) : null}
              <div className="flex flex-wrap items-center gap-1.5">
                {v.badges}
                {v.m?.phone ? (
                  <a href={`tel:${v.m.phone}`} className="text-xs font-medium text-indigo-700">
                    {v.m.phone}
                  </a>
                ) : null}
              </div>
              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    ["Pass", v.forfait],
                    ["Place", v.place],
                    ["Temps", v.time],
                    ["Café", v.cafeCell],
                  ] as const
                ).map(([label, node]) => (
                  <div key={label} className="min-w-0 rounded-2xl bg-slate-50 p-3 dark:bg-muted">
                    <p className="mb-1 text-[11px] font-bold uppercase tracking-wide text-slate-500">
                      {label}
                    </p>
                    {node}
                  </div>
                ))}
              </div>
              <div className="rounded-2xl bg-slate-50 p-3 dark:bg-muted">
                <p className="mb-1 text-[11px] font-bold uppercase tracking-wide text-slate-500">
                  À payer
                </p>
                {v.amount}
              </div>
            </div>
          </QuestSheet>
        );
      })()}

      <JournalEditSheet
        journal={editRow}
        open={!!editRow}
        onOpenChange={(o) => {
          if (!o) setEditRow(null);
        }}
      />
      <JournalReglerDialog
        row={reglerRow}
        tiers={pricingCtx?.allTiers ?? []}
        products={dailyProducts}
        visitIds={
          reglerRow
            ? [reglerRow.id, ...((reglerRow as JournalListRow).passages?.map((p) => p.id) ?? [])]
            : undefined
        }
        onOpenChange={(o) => {
          if (!o) setReglerRow(null);
        }}
      />
      <MemberDetailSheet
        member={detailMember}
        open={!!detailMember}
        onOpenChange={(o) => {
          if (!o) setDetailMember(null);
        }}
      />
      <ArrivalScanScreens open={scanKind} setOpen={setScanKind} />
      <AssignSeatDialog
        journal={seatRow}
        open={!!seatRow}
        onOpenChange={(o) => {
          if (!o) setSeatRow(null);
        }}
      />

      <Dialog
        open={!!identityRow}
        onOpenChange={(o) => {
          if (!o) setIdentityRow(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {identityMode === "link"
                ? "Lier à un membre existant"
                : "Créer un membre"}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">
              Visite :{" "}
              <span className="font-medium text-foreground">
                {identityRow ? visitorLabel(identityRow) : ""}
              </span>
            </p>
            <div className="flex gap-2">
              <Button
                size="sm"
                variant={identityMode === "link" ? "default" : "outline"}
                onClick={() => setIdentityMode("link")}
              >
                Lier existant
              </Button>
              <Button
                size="sm"
                variant={identityMode === "create" ? "default" : "outline"}
                onClick={() => setIdentityMode("create")}
              >
                Créer fiche
              </Button>
            </div>
            {identityMode === "link" ? (
              <div className="space-y-2">
                <Label>Membre</Label>
                <Select value={linkMemberId} onValueChange={setLinkMemberId}>
                  <SelectTrigger>
                    <SelectValue placeholder="Choisir…" />
                  </SelectTrigger>
                  <SelectContent>
                    {allMembers.map((m) => (
                      <SelectItem key={m.id} value={m.id}>
                        {memberLabel(m)}
                        {m.phone ? ` · ${m.phone}` : ""}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ) : (
              <div className="grid gap-3">
                <div className="space-y-2">
                  <Label>Prénom</Label>
                  <Input
                    value={promoteForm.firstName}
                    onChange={(e) =>
                      setPromoteForm((f) => ({
                        ...f,
                        firstName: e.target.value,
                      }))
                    }
                    placeholder="Optionnel"
                  />
                </div>
                <div className="space-y-2">
                  <Label>Téléphone</Label>
                  <Input
                    value={promoteForm.phone}
                    onChange={(e) =>
                      setPromoteForm((f) => ({
                        ...f,
                        phone: e.target.value,
                      }))
                    }
                    inputMode="tel"
                    placeholder="Optionnel"
                  />
                </div>
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setIdentityRow(null)}>
              Annuler
            </Button>
            <Button
              disabled={
                identityMode === "link"
                  ? !linkMemberId || linkMember.isPending
                  : promoteMember.isPending
              }
              onClick={() =>
                identityMode === "link"
                  ? linkMember.mutate()
                  : promoteMember.mutate()
              }
            >
              {identityMode === "link" ? "Lier" : "Créer et lier"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <JournalCaisseDrawer
        open={caisseOpen}
        onOpenChange={setCaisseOpen}
        rows={selectedJournalRows}
        dailyProducts={dailyProducts}
        date={selectedDate}
        now={now}
        onDone={clearSelection}
      />

      <QuickExpenseDialog
        open={expensesOpen}
        onOpenChange={setExpensesOpen}
        date={selectedDayKey}
      />
    </div>
  );
}

function LeftUnpaidAmount({
  info,
  cafe = 0,
}: {
  info: { amountAtCheckout: number; amountIfPaidNow: number; extra: number };
  cafe?: number;
}) {
  const nowAmount = info.amountIfPaidNow + cafe;
  return (
    <div className="space-y-0.5 leading-tight">
      <div className="text-xs text-muted-foreground">
        Dû au départ {info.amountAtCheckout.toFixed(1)} DT
      </div>
      <div className="font-semibold text-orange-700 dark:text-orange-400">
        Si paie maintenant {nowAmount.toFixed(1)} DT
        {info.extra > 0.001 ? (
          <span className="ml-1 text-xs font-bold">
            (+{info.extra.toFixed(1)})
          </span>
        ) : null}
      </div>
      {cafe > 0.001 ? (
        <div className="text-[11px] tabular-nums text-amber-800">
          dont café {cafe.toFixed(1)} DT
        </div>
      ) : null}
    </div>
  );
}

/** « Réservé 14:00 » stays on the line once the person is here: one line, not two. */
function BookingChip({ row }: { row: Journal }) {
  if (!row.booking) return null;
  return (
    <span className="shrink-0 rounded-md bg-violet-100 px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-violet-800">
      Réservé {slotTime(row.booking.startAt)}
    </span>
  );
}

/** Payment state + the single "Régler" entry point (pay, late billing, forgotten check-out, pass). */
function PayStateButton({
  status,
  paid,
  leftUnpaid,
  onClick,
  small,
}: {
  status: "reservation" | "present" | "left";
  paid: boolean;
  leftUnpaid: boolean;
  onClick: () => void;
  small?: boolean;
}) {
  if (status === "reservation") {
    return (
      <Badge variant="outline" className="border-violet-400 text-violet-800">
        Réservé
      </Badge>
    );
  }
  if (paid) {
    return (
      <button
        type="button"
        onClick={onClick}
        title="Payé — cliquer pour modifier"
        className={cn(
          "inline-flex items-center gap-1 rounded-xl bg-emerald-100 font-bold text-emerald-800 ring-1 ring-emerald-200 transition-colors duration-150 hover:bg-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:ring-emerald-900",
          small ? "h-7 px-2.5 text-[11px]" : "h-8 px-3 text-xs"
        )}
      >
        <Check className="h-3 w-3" />
        Payé
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl font-bold text-white shadow-sm transition-[background-color,transform,box-shadow] duration-150 hover:shadow-md active:scale-[.97] motion-reduce:transition-none",
        small ? "h-7 px-2.5 text-[11px]" : "h-8 px-3.5 text-xs",
        leftUnpaid ? "bg-orange-600 hover:bg-orange-700" : "bg-rose-600 hover:bg-rose-700"
      )}
    >
      <Wallet className="h-3 w-3" />
      {leftUnpaid ? "Parti · Régler" : "Régler"}
    </button>
  );
}
