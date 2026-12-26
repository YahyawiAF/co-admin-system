"use client";

import { Suspense, useEffect, useMemo, useState, type CSSProperties } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  addDays,
  differenceInCalendarDays,
  endOfDay,
  format,
  parse,
  startOfDay,
  startOfMonth,
  endOfMonth,
  subDays,
  subMonths,
  subMilliseconds,
} from "date-fns";
import { fr } from "date-fns/locale";
import {
  Pencil,
  MapPin,
  MoreHorizontal,
  Banknote,
  RefreshCw,
  CalendarDays,
  ChevronDown,
  Layers,
  TriangleAlert,
  X,
  Check,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  MemberSearchSelect,
  type MemberLock,
} from "@/components/admin/MemberSearchSelect";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ListPager, usePaged } from "@/components/ui/list-pager";
import { Badge } from "@/components/ui/badge";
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
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { abonnementsApi, caisseApi, facilityApi, membersApi, pricesApi } from "@/lib/api/resources";
import { pickMainFacility } from "@/components/admin/reservations/shared";
import { queryKeys } from "@/lib/query-client";
import {
  PriceCategory,
  type Abonnement,
  type Member,
  type PaginatedResponse,
} from "@/lib/types";
import { cn } from "@/lib/utils";
import { useStaffAccess } from "@/lib/staff-access";
import { AbonnementSeatMap } from "@/components/admin/AbonnementSeatMap";
import { SeatOccupancyBoard } from "@/components/admin/SeatOccupancyBoard";
import { SubscriptionMemberPanel } from "@/components/admin/SubscriptionMemberPanel";
import { PromoPriceTag, promoPriceOf } from "@/components/admin/JournalPricingCells";
import { MemberLedgerDialog } from "@/components/admin/MemberLedgerDialog";
import { UnpaidDebtBadge } from "@/components/admin/UnpaidDebtBadge";
import { MemberRewardsBadges } from "@/components/admin/MemberRewardsBadges";
import { SubscriptionRequestsPanel } from "@/components/admin/SubscriptionRequestsPanel";
import {
  daysLeft,
  hoursLeft,
  isActiveSub,
  isTerminatedSub,
  isPaymentRemindDue,
  leaveDateFromPeriodStart,
  paidSubscriptionRevenueOnDay,
  paymentRemindDaysLeft,
  subKind,
} from "@/lib/subscription-utils";
import {
  useJournalAlerts,
  useJournalAlertsDataEffect,
} from "@/lib/journal-alerts-context";
import { JournalAlertStrip } from "@/components/admin/JournalAlertCenter";

const schema = z.object({
  memberID: z.string().min(1),
  priceId: z.string().min(1),
  registredDate: z.string().min(1),
  leaveDate: z.string().optional(),
  paymentRemindAt: z.string().optional(),
  /** Day the money was collected (late entry → counted in that day's caisse) */
  paymentDate: z.string().optional(),
  isPayed: z.boolean(),
  payedAmount: z.coerce.number().min(0),
  hoursUsed: z.coerce.number().min(0).optional(),
  reservedSeatLabel: z.string().optional(),
  reservedSeatSpaceId: z.string().optional(),
});

type FormValues = z.infer<typeof schema>;

/** "yyyy-MM-dd" as local midnight (not UTC). */
function parseLocalDay(s: string) {
  const d = parse(s, "yyyy-MM-dd", new Date());
  return Number.isNaN(d.getTime()) ? startOfDay(new Date()) : d;
}

/** First day of the renewal: the day after the previous abonnement's last day. */
function renewalStart(a: Abonnement) {
  return a.leaveDate
    ? addDays(startOfDay(new Date(a.leaveDate)), 1)
    : startOfDay(new Date());
}

const todayKey = () => format(new Date(), "yyyy-MM-dd");

/** Local noon of a past day (stays on that day in the caisse); undefined for today. */
function paymentDayIso(key?: string) {
  if (!key || key === todayKey()) return undefined;
  const d = parseLocalDay(key);
  d.setHours(12, 0, 0, 0);
  return d.toISOString();
}

/** Money collected for an abonnement, each amount on its own day. */
function paymentsOf(a: Abonnement) {
  if (a.payments) return a.payments;
  return a.payedAmount > 0
    ? [{ id: a.id, amount: a.payedAmount, paidAt: a.paidAt ?? a.registredDate }]
    : [];
}

type DateField = "start" | "end" | "paid";

const DATE_FIELDS: { id: DateField; label: string }[] = [
  { id: "start", label: "Début" },
  { id: "end", label: "Fin" },
  { id: "paid", label: "Payé le" },
];

function datePresets() {
  const today = new Date();
  const k = (d: Date) => format(d, "yyyy-MM-dd");
  const lastMonth = subMonths(today, 1);
  return [
    { label: "Aujourd’hui", from: k(today), to: k(today) },
    { label: "Hier", from: k(subDays(today, 1)), to: k(subDays(today, 1)) },
    { label: "7 jours", from: k(subDays(today, 6)), to: k(today) },
    { label: "Ce mois", from: k(startOfMonth(today)), to: k(today) },
    { label: "Mois dernier", from: k(startOfMonth(lastMonth)), to: k(endOfMonth(lastMonth)) },
  ];
}

function shortDay(d: Date) {
  return format(d, "EEE d MMM", { locale: fr });
}

function asList(
  data: Abonnement[] | PaginatedResponse<Abonnement> | undefined,
) {
  if (!data) return [];
  if (Array.isArray(data)) return data;
  return data.data || [];
}

type AboQuickFilter =
  | "all"
  | "active"
  | "expired"
  | "terminated"
  | "expiring"
  | "unpaid"
  | "remind"
  | "hours_low"
  | "hours_pool"
  | "semi_day"
  | "full_day";

export default function AbonnementsPage() {
  return (
    <Suspense fallback={<p className="text-muted-foreground">Chargement…</p>}>
      <AbonnementsInner />
    </Suspense>
  );
}

function AbonnementsInner() {
  const { can } = useStaffAccess();
  const mayDelete = can("abonnements", "delete");
  const queryClient = useQueryClient();
  const router = useRouter();
  const searchParams = useSearchParams();
  const focusMember = searchParams.get("memberId");
  const focusFilter = searchParams.get("filter");
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Abonnement | null>(null);
  const [renewFrom, setRenewFrom] = useState<Abonnement | null>(null);
  const [search, setSearch] = useState("");
  const [quickFilter, setQuickFilter] = useState<AboQuickFilter>(
    focusFilter === "remind" ||
      focusFilter === "unpaid" ||
      focusFilter === "expiring" ||
      focusFilter === "expired" ||
      focusFilter === "terminated"
      ? focusFilter
      : "active",
  );
  const [detailMemberId, setDetailMemberId] = useState<string | null>(null);
  const [occupancyOpen, setOccupancyOpen] = useState(false);
  const [focusSeatLabel, setFocusSeatLabel] = useState<string | null>(null);
  const [focusSpaceId, setFocusSpaceId] = useState<string | null>(null);
  const [moving, setMoving] = useState<Abonnement | null>(null);
  const [moveSeat, setMoveSeat] = useState<string | null>(null);
  const [moveSpaceId, setMoveSpaceId] = useState<string | null>(null);
  const [ending, setEnding] = useState<Abonnement | null>(null);
  const [deleting, setDeleting] = useState<Abonnement | null>(null);
  const [clearingAll, setClearingAll] = useState(false);
  const [ledgerAbo, setLedgerAbo] = useState<Abonnement | null>(null);
  /** Formules shown (empty = all) */
  const [formulaIds, setFormulaIds] = useState<string[]>([]);
  const [dateField, setDateField] = useState<DateField>("start");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  /** Payments of the abonnement being edited (their day can be corrected) */
  const [editPayments, setEditPayments] = useState<Abonnement["payments"]>([]);

  const { data: raw } = useQuery({
    queryKey: queryKeys.abonnements,
    queryFn: () => abonnementsApi.list(),
  });
  const { data: members = [] } = useQuery({
    queryKey: queryKeys.members,
    queryFn: () => membersApi.list(),
  });
  const { data: prices = [] } = useQuery({
    queryKey: queryKeys.prices,
    queryFn: () => pricesApi.list(),
  });
  // « Place réservée » rules (Réservations › Réglages): limit + supplement
  const { data: facilities = [] } = useQuery({
    queryKey: queryKeys.facility,
    queryFn: () => facilityApi.list(),
  });
  const facility = useMemo(() => pickMainFacility(facilities), [facilities]);
  const { data: debtorsData } = useQuery({
    queryKey: queryKeys.debtors,
    queryFn: () => membersApi.debtors(false),
  });
  const debtByMember = useMemo(() => {
    const map = new Map<
      string,
      { net: number; owedFromVisits: number; owedFromLedger: number }
    >();
    for (const m of debtorsData?.members || []) {
      map.set(m.memberId, {
        net: m.net,
        owedFromVisits: m.owedFromVisits,
        owedFromLedger: m.owedFromLedger,
      });
    }
    return map;
  }, [debtorsData]);

  const rows = asList(raw);
  const activeAboByMember = useMemo(() => {
    const map = new Map<string, Abonnement>();
    for (const a of rows) {
      if (isActiveSub(a) && !map.has(a.memberID)) map.set(a.memberID, a);
    }
    return map;
  }, [rows]);
  /** Latest abonnement per member (by start) — the one a renewal follows. */
  const latestAboByMember = useMemo(() => {
    const map = new Map<string, Abonnement>();
    for (const a of rows) {
      const cur = map.get(a.memberID);
      if (!cur || new Date(a.registredDate) > new Date(cur.registredDate)) {
        map.set(a.memberID, a);
      }
    }
    return map;
  }, [rows]);
  const aboLockFor = (m: Member): MemberLock | null => {
    const a = activeAboByMember.get(m.id);
    if (!a || a.id === editing?.id || m.id === renewFrom?.memberID) return null;
    const left = daysLeft(a);
    const hLeft = hoursLeft(a);
    return {
      title: "Déjà abonné",
      detail: [
        a.price?.name,
        a.leaveDate
          ? `jusqu'au ${format(new Date(a.leaveDate), "dd/MM/yyyy")}`
          : null,
        hLeft != null ? `${hLeft}h restantes` : left != null ? `${left} j.` : null,
        a.reservedSeatLabel ? `place ${a.reservedSeatLabel}` : null,
        a.isPayed ? null : "non payé",
      ]
        .filter(Boolean)
        .join(" · "),
    };
  };
  const paymentRemindAbos = useMemo(
    () => rows.filter((a) => isPaymentRemindDue(a, 1)),
    [rows],
  );
  const { actionsRef } = useJournalAlerts();
  const alertsData = useMemo(
    () => ({
      rows: [],
      subByMember: new Map(),
      tomorrowReservations: [],
      paymentRemindAbos,
      now: Date.now(),
    }),
    [paymentRemindAbos],
  );
  actionsRef.current = {
    onViewPaymentRemind: () => setQuickFilter("remind"),
  };
  useJournalAlertsDataEffect(alertsData);

  const subPrices = useMemo(
    () =>
      prices.filter(
        (p) =>
          p.isActive !== false &&
          (p.category === PriceCategory.ABONNEMENT || p.type === "abonnement"),
      ),
    [prices],
  );

  const kpis = useMemo(() => {
    const active = rows.filter(isActiveSub).length;
    const terminated = rows.filter(isTerminatedSub).length;
    const expired =
      rows.filter((a) => !isActiveSub(a)).length - terminated;
    const expiring = rows.filter((a) => {
      const d = daysLeft(a);
      return isActiveSub(a) && d != null && d <= 3;
    }).length;
    const unpaid = rows.filter((a) => !a.isPayed).length;
    const remind = rows.filter((a) => isPaymentRemindDue(a, 1)).length;
    const hoursLow = rows.filter((a) => {
      const h = hoursLeft(a);
      return isActiveSub(a) && h != null && h > 0 && h <= 5;
    }).length;
    const todayPaid = paidSubscriptionRevenueOnDay(rows, new Date());
    return {
      total: rows.length,
      active,
      expired,
      terminated,
      expiring,
      unpaid,
      remind,
      hoursLow,
      todayPaid,
    };
  }, [rows]);

  const quickChips: {
    id: AboQuickFilter;
    label: string;
    tone: string;
  }[] = [
    {
      id: "active",
      label: "Actifs",
      tone: "border-emerald-200 bg-emerald-50 text-emerald-800 data-[active=true]:bg-emerald-600 data-[active=true]:text-white",
    },
    {
      id: "expiring",
      label: "Expire ≤3j",
      tone: "border-amber-200 bg-amber-50 text-amber-800 data-[active=true]:bg-amber-600 data-[active=true]:text-white",
    },
    {
      id: "unpaid",
      label: "Impayés",
      tone: "border-red-200 bg-red-50 text-red-800 data-[active=true]:bg-red-600 data-[active=true]:text-white",
    },
    {
      id: "remind",
      label: "À relancer",
      tone: "border-orange-200 bg-orange-50 text-orange-800 data-[active=true]:bg-orange-600 data-[active=true]:text-white",
    },
    {
      id: "hours_low",
      label: "Heures faibles",
      tone: "border-violet-200 bg-violet-50 text-violet-800 data-[active=true]:bg-violet-600 data-[active=true]:text-white",
    },
    {
      id: "hours_pool",
      label: "Forfait heures",
      tone: "border-sky-200 bg-sky-50 text-sky-800 data-[active=true]:bg-sky-600 data-[active=true]:text-white",
    },
    {
      id: "semi_day",
      label: "Demi-journée",
      tone: "border-indigo-200 bg-indigo-50 text-indigo-800 data-[active=true]:bg-indigo-600 data-[active=true]:text-white",
    },
    {
      id: "full_day",
      label: "Journée",
      tone: "border-blue-200 bg-blue-50 text-blue-800 data-[active=true]:bg-blue-600 data-[active=true]:text-white",
    },
    {
      id: "expired",
      label: "Expirés",
      tone: "border-slate-200 bg-slate-50 text-slate-700 data-[active=true]:bg-slate-700 data-[active=true]:text-white",
    },
    {
      id: "terminated",
      label: "Terminés",
      tone: "border-stone-300 bg-stone-50 text-stone-700 data-[active=true]:bg-stone-700 data-[active=true]:text-white",
    },
  ];

  /** Formules that have abonnements, most used first */
  const formulaOptions = useMemo(() => {
    const map = new Map<string, { id: string; name: string; count: number }>();
    for (const a of rows) {
      const cur = map.get(a.priceId);
      if (cur) cur.count += 1;
      else
        map.set(a.priceId, {
          id: a.priceId,
          name: a.price?.name || a.priceId.slice(0, 8),
          count: 1,
        });
    }
    return [...map.values()].sort((x, y) => y.count - x.count || x.name.localeCompare(y.name));
  }, [rows]);

  const dateRange = useMemo(() => {
    if (!dateFrom && !dateTo) return null;
    const from = dateFrom ? startOfDay(parseLocalDay(dateFrom)) : null;
    const to = dateTo ? endOfDay(parseLocalDay(dateTo)) : null;
    return {
      inRange: (iso?: string | null) => {
        if (!iso) return false;
        const d = new Date(iso);
        return (!from || d >= from) && (!to || d <= to);
      },
    };
  }, [dateFrom, dateTo]);

  /** A date range looks at past abonnements too: leave the default "Actifs" chip. */
  const setRange = (from: string, to: string) => {
    if (!dateFrom && !dateTo && (from || to) && quickFilter === "active") {
      setQuickFilter("all");
    }
    setDateFrom(from);
    setDateTo(to);
  };

  const filtered = useMemo(() => {
    let list = rows;
    const q = search.trim().toLowerCase();
    if (q) {
      list = list.filter((a) => {
        const name = (a.members?.firstName || "").toLowerCase();
        const phone = (a.members?.phone || "").toLowerCase();
        const formula = (a.price?.name || "").toLowerCase();
        return name.includes(q) || phone.includes(q) || formula.includes(q);
      });
    }
    if (quickFilter === "active") list = list.filter(isActiveSub);
    else if (quickFilter === "expired")
      list = list.filter((a) => !isActiveSub(a) && !isTerminatedSub(a));
    else if (quickFilter === "terminated") list = list.filter(isTerminatedSub);
    else if (quickFilter === "expiring") {
      list = list.filter((a) => {
        const d = daysLeft(a);
        return isActiveSub(a) && d != null && d <= 3;
      });
    } else if (quickFilter === "unpaid") list = list.filter((a) => !a.isPayed);
    else if (quickFilter === "remind")
      list = list.filter((a) => isPaymentRemindDue(a, 1));
    else if (quickFilter === "hours_low") {
      list = list.filter((a) => {
        const h = hoursLeft(a);
        return isActiveSub(a) && h != null && h > 0 && h <= 5;
      });
    } else if (quickFilter === "hours_pool") {
      list = list.filter((a) => subKind(a) === "hours_pool");
    } else if (quickFilter === "semi_day") {
      list = list.filter((a) => subKind(a) === "semi_day");
    } else if (quickFilter === "full_day") {
      list = list.filter((a) => subKind(a) === "full_day");
    }
    if (formulaIds.length) {
      list = list.filter((a) => formulaIds.includes(a.priceId));
    }
    if (dateRange) {
      const { inRange } = dateRange;
      list = list.filter((a) =>
        dateField === "start"
          ? inRange(a.registredDate)
          : dateField === "end"
            ? inRange(a.leaveDate)
            : paymentsOf(a).some((p) => inRange(p.paidAt)),
      );
    }
    return list;
  }, [rows, search, quickFilter, formulaIds, dateRange, dateField]);

  /** Money collected in the date range by the listed abonnements (to check against the caisse). */
  const collectedInRange = useMemo(() => {
    if (!dateRange || dateField !== "paid") return null;
    let amount = 0;
    let count = 0;
    for (const a of filtered) {
      for (const p of paymentsOf(a)) {
        if (dateRange.inRange(p.paidAt)) {
          amount += p.amount;
          count += 1;
        }
      }
    }
    return { amount: Math.round(amount * 100) / 100, count };
  }, [filtered, dateRange, dateField]);

  const filterKey = `${quickFilter}|${search}|${formulaIds.join(",")}|${dateField}|${dateFrom}|${dateTo}`;
  const paged = usePaged(filtered, undefined, filterKey);

  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      memberID: "",
      priceId: "",
      registredDate: format(new Date(), "yyyy-MM-dd"),
      leaveDate: "",
      paymentRemindAt: "",
      isPayed: true,
      paymentDate: todayKey(),
      payedAmount: 0,
      hoursUsed: 0,
      reservedSeatLabel: "",
      reservedSeatSpaceId: "",
    },
  });

  /** Top-up from Relances: passes already paid, deducted from the abonnement price. */
  const [passCredit, setPassCredit] = useState(0);

  const discountPctFor = (memberId: string) => {
    const m = members.find((x) => x.id === memberId);
    return m?.discountAbonnement ?? m?.group?.discountAbonnement ?? 0;
  };

  const remisedPriceFor = (priceId: string, memberId: string) => {
    const p = subPrices.find((x) => x.id === priceId);
    if (!p) return null;
    const pct = discountPctFor(memberId);
    return pct > 0
      ? Math.round(p.price * (1 - pct / 100) * 100) / 100
      : p.price;
  };

  const amountDueFor = (priceId: string, memberId: string, credit = passCredit) => {
    const remised = remisedPriceFor(priceId, memberId);
    return remised == null ? null : Math.max(0, Math.round((remised - credit) * 100) / 100);
  };

  /** « Place réservée » supplement (same rule as the server): kept seat keeps its old one, new seat pays today's. */
  const seatFeeFor = (label: string | undefined) => {
    if (!label?.trim()) return 0;
    if (editing?.reservedSeatLabel) return editing.seatFee ?? 0;
    return Math.max(0, facility?.reservedSeatFee ?? 0);
  };

  /**
   * Price owed before any gift. Editing with the same tarif and member: the
   * stored price (keeps a top-up credit), plus the gift already given.
   * Both include the « Place réservée » supplement.
   */
  const formCatalog = (priceId: string, memberId: string) => {
    const seatFee = seatFeeFor(form.getValues("reservedSeatLabel"));
    if (
      editing &&
      editing.amountDue != null &&
      editing.priceId === priceId &&
      editing.memberID === memberId
    ) {
      return Math.round((editing.amountDue + (editing.offeredAmount || 0) + seatFee - (editing.seatFee ?? 0)) * 100) / 100;
    }
    const due = amountDueFor(priceId, memberId, editing ? 0 : passCredit);
    return due == null ? null : Math.round((due + seatFee) * 100) / 100;
  };

  /** Paid less than the price: the rest is still owed, or given away by staff ("Offert"). */
  const [restMode, setRestMode] = useState<"debt" | "gift">("debt");
  useEffect(() => {
    if (open) setRestMode((editing?.offeredAmount || 0) > 0 ? "gift" : "debt");
  }, [open, editing]);

  const syncPaidAmount = () => {
    const due = formCatalog(form.getValues("priceId"), form.getValues("memberID"));
    if (due == null) return;
    form.setValue("payedAmount", form.getValues("isPayed") ? due : 0);
  };

  const fillFromPrice = (priceId: string, startStr: string) => {
    const p = subPrices.find((x) => x.id === priceId);
    if (!p) return;
    syncPaidAmount();
    const start = parseLocalDay(startStr || form.getValues("registredDate"));
    const leave = leaveDateFromPeriodStart(start, p.periodDays || 30);
    form.setValue("leaveDate", format(leave, "yyyy-MM-dd"));
  };

  const openRenew = (a: Abonnement) => {
    setPassCredit(0);
    setEditing(null);
    setRenewFrom(a);
    setDetailMemberId(null);
    const start = format(renewalStart(a), "yyyy-MM-dd");
    const priceId = subPrices.some((p) => p.id === a.priceId) ? a.priceId : "";
    form.reset({
      memberID: a.memberID,
      priceId,
      registredDate: start,
      leaveDate: "",
      paymentRemindAt: "",
      isPayed: true,
      paymentDate: todayKey(),
      payedAmount: 0,
      hoursUsed: 0,
      reservedSeatLabel: a.reservedSeatLabel || "",
      reservedSeatSpaceId: a.reservedSeatSpaceId || "",
    });
    if (priceId) fillFromPrice(priceId, start);
    setOpen(true);
  };

  const setRenewStart = (day: Date) => {
    const start = format(day, "yyyy-MM-dd");
    form.setValue("registredDate", start);
    const priceId = form.getValues("priceId");
    if (priceId) fillFromPrice(priceId, start);
  };

  const openCreate = () => {
    setPassCredit(0);
    setEditing(null);
    setRenewFrom(null);
    form.reset({
      memberID: focusMember || "",
      priceId: "",
      registredDate: format(new Date(), "yyyy-MM-dd"),
      leaveDate: "",
      paymentRemindAt: "",
      isPayed: true,
      paymentDate: todayKey(),
      payedAmount: 0,
      hoursUsed: 0,
      reservedSeatLabel: "",
      reservedSeatSpaceId: "",
    });
    setOpen(true);
  };

  const openEdit = (a: Abonnement) => {
    setPassCredit(0);
    setEditing(a);
    setEditPayments(a.payments || []);
    setRenewFrom(null);
    form.reset({
      memberID: a.memberID,
      priceId: a.priceId,
      registredDate: format(new Date(a.registredDate), "yyyy-MM-dd"),
      leaveDate: a.leaveDate ? format(new Date(a.leaveDate), "yyyy-MM-dd") : "",
      paymentRemindAt: a.paymentRemindAt
        ? format(new Date(a.paymentRemindAt), "yyyy-MM-dd")
        : "",
      isPayed: a.isPayed,
      paymentDate: todayKey(),
      payedAmount: a.payedAmount,
      hoursUsed: a.hoursUsed || 0,
      reservedSeatLabel: a.reservedSeatLabel || "",
      reservedSeatSpaceId: a.reservedSeatSpaceId || "",
    });
    setOpen(true);
  };

  const createFor = searchParams.get("new") === "1" ? focusMember : null;
  const createPriceId = searchParams.get("priceId");
  const createCredit = Math.max(0, Number(searchParams.get("credit")) || 0);
  const createStart = searchParams.get("start");
  const [createdFromLink, setCreatedFromLink] = useState(false);
  useEffect(() => {
    if (createFor) return;
    if (!focusMember || !rows.length) return;
    setDetailMemberId(focusMember);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusMember, rows.length]);
  useEffect(() => {
    if (!createFor || createdFromLink || !subPrices.length || !members.length) return;
    setCreatedFromLink(true);
    openCreate();
    if (createStart && /^\d{4}-\d{2}-\d{2}$/.test(createStart)) {
      form.setValue("registredDate", createStart);
    }
    if (createPriceId && subPrices.some((p) => p.id === createPriceId)) {
      form.setValue("priceId", createPriceId);
      fillFromPrice(createPriceId, form.getValues("registredDate"));
      if (createCredit > 0) {
        setPassCredit(createCredit);
        const due = amountDueFor(createPriceId, form.getValues("memberID"), createCredit);
        form.setValue("payedAmount", form.getValues("isPayed") ? due ?? 0 : 0);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [createFor, createPriceId, subPrices.length, members.length]);

  const detailMember = useMemo(
    () => members.find((m) => m.id === detailMemberId) || null,
    [members, detailMemberId],
  );

  const save = useMutation({
    mutationFn: (v: FormValues) => {
      const price = subPrices.find((p) => p.id === v.priceId);
      if (price?.reserveSeat && !v.reservedSeatLabel?.trim()) {
        throw new Error("Choisissez une place dédiée pour ce tarif");
      }
      const start = parseLocalDay(v.registredDate);
      const leave = endOfDay(
        v.leaveDate
          ? parseLocalDay(v.leaveDate)
          : leaveDateFromPeriodStart(start, price?.periodDays || 30),
      );
      const catalog = formCatalog(v.priceId, v.memberID) ?? 0;
      let payedAmount = Number(v.payedAmount || 0);
      let isPayed = v.isPayed;
      const short = Math.round((catalog - payedAmount) * 100) / 100;
      // "Offert": the missing part is a gift → paid, nothing left to collect
      const gift = restMode === "gift" && short > 0.009 ? short : 0;
      // payedAmount = already received. Remaining = catalog − payedAmount.
      if (gift > 0) {
        isPayed = true;
      } else if (isPayed) {
        if (payedAmount < catalog - 0.009) {
          isPayed = false;
        } else {
          payedAmount = catalog;
        }
      }
      // New money only: a late entry is counted in the caisse of the day it was collected
      const newMoney = Math.round((payedAmount - (editing?.payedAmount || 0)) * 100) / 100;
      if (newMoney > 0.009 && v.paymentDate && v.paymentDate > todayKey()) {
        throw new Error("La date de paiement ne peut pas être dans le futur");
      }
      const paymentDate = newMoney > 0.009 ? paymentDayIso(v.paymentDate) : undefined;
      const payload = {
        memberID: v.memberID,
        priceId: v.priceId,
        registredDate: start.toISOString(),
        leaveDate: leave.toISOString(),
        isPayed,
        payedAmount,
        isReservation: false,
        paymentRemindAt:
          !isPayed && v.paymentRemindAt
            ? new Date(v.paymentRemindAt).toISOString()
            : null,
        hoursQuota:
          price?.billingUnit === "HOURLY" ? price.durationHours : null,
        hoursUsed: v.hoursUsed || 0,
        reservedSeatLabel: v.reservedSeatLabel?.trim() || null,
        reservedSeatSpaceId: v.reservedSeatSpaceId?.trim() || null,
        ...(!editing && passCredit > 0 ? { passCredit } : {}),
        ...(gift > 0 || (editing?.offeredAmount || 0) > 0 ? { offeredAmount: gift } : {}),
        ...(paymentDate ? { paymentDate } : {}),
      };
      return editing
        ? abonnementsApi.update(editing.id, payload)
        : abonnementsApi.create(payload);
    },
    onSuccess: (_res, v) => {
      const lateDay = v.paymentDate && v.paymentDate !== todayKey() ? v.paymentDate : null;
      if (lateDay && payDayCaisse?.session?.closedAt) warnClosedCaisse([lateDay]);
      toast.success(
        editing
          ? "Abonnement mis à jour"
          : renewFrom
            ? "Abonnement renouvelé"
            : "Abonnement créé",
      );
      setRenewFrom(null);
      queryClient.invalidateQueries({ queryKey: queryKeys.abonnements });
      queryClient.invalidateQueries({ queryKey: ["bookings"] });
      queryClient.invalidateQueries({ queryKey: ["facility-occupancy"] });
      queryClient.invalidateQueries({ queryKey: queryKeys.members });
      queryClient.invalidateQueries({ queryKey: ["caisse-summary"] });
      queryClient.invalidateQueries({ queryKey: ["analytics"] });
      queryClient.invalidateQueries({ queryKey: ["analytics-finance-days"] });
      queryClient.invalidateQueries({ queryKey: ["analytics-finance-year"] });
      queryClient.invalidateQueries({ queryKey: ["journal"] });
      queryClient.invalidateQueries({ queryKey: queryKeys.debtors });
      setOpen(false);
      setEditing(null);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  /** Caisse of the chosen payment day (late entry): is it already closed? */
  const payDay = form.watch("paymentDate") || todayKey();
  const { data: payDayCaisse } = useQuery({
    queryKey: ["caisse-summary", payDay],
    queryFn: () => caisseApi.summary(payDay),
    enabled: open && payDay !== todayKey() && payDay < todayKey(),
  });

  /** A closed caisse does not include money added afterwards: it must be reopened and recounted. */
  const warnClosedCaisse = (days: string[]) => {
    const label = days.map((d) => shortDay(parseLocalDay(d))).join(", ");
    toast.warning(`Caisse du ${label} déjà clôturée : rouvrez-la et recomptez.`, {
      duration: 10000,
      action: {
        label: "Voir la caisse",
        onClick: () => router.push(`/finance?tab=caisse&date=${days[0]}`),
      },
    });
  };

  const movePayment = useMutation({
    mutationFn: async ({ paymentId, day }: { paymentId: string; day: string; from: string }) => {
      if (!editing) throw new Error("Aucun abonnement");
      if (day > todayKey()) throw new Error("La date de paiement ne peut pas être dans le futur");
      const d = parseLocalDay(day);
      d.setHours(12, 0, 0, 0);
      return abonnementsApi.updatePaymentDate(editing.id, paymentId, d.toISOString());
    },
    onSuccess: async (res, { day, from }) => {
      setEditPayments(res.payments || []);
      toast.success(`Paiement déplacé au ${shortDay(parseLocalDay(day))}`);
      invalidateAbo();
      queryClient.invalidateQueries({ queryKey: ["caisse-summary"] });
      // Both days change: warn if one of them was already closed
      const days = [...new Set([from, day])].filter((d) => d !== todayKey());
      const closed: string[] = [];
      for (const d of days) {
        const sum = await queryClient
          .fetchQuery({ queryKey: ["caisse-summary", d], queryFn: () => caisseApi.summary(d) })
          .catch(() => null);
        if (sum?.session?.closedAt) closed.push(d);
      }
      if (closed.length) warnClosedCaisse(closed);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const invalidateAbo = () => {
    queryClient.invalidateQueries({ queryKey: queryKeys.abonnements });
    queryClient.invalidateQueries({ queryKey: ["bookings"] });
    queryClient.invalidateQueries({ queryKey: ["facility-occupancy"] });
    queryClient.invalidateQueries({ queryKey: queryKeys.members });
    queryClient.invalidateQueries({ queryKey: ["caisse-summary"] });
    queryClient.invalidateQueries({ queryKey: ["analytics"] });
    queryClient.invalidateQueries({ queryKey: ["analytics-finance-days"] });
    queryClient.invalidateQueries({ queryKey: ["analytics-finance-year"] });
    queryClient.invalidateQueries({ queryKey: ["caisse-month"] });
    queryClient.invalidateQueries({ queryKey: queryKeys.debtors });
    queryClient.invalidateQueries({ queryKey: ["outreach"] });
    queryClient.invalidateQueries({ queryKey: ["abo-offers"] });
    queryClient.invalidateQueries({ queryKey: ["performance"] });
  };

  const endNow = useMutation({
    mutationFn: (a: Abonnement) =>
      // leaveDate is the last valid day (inclusive), so "now" would keep access until midnight.
      abonnementsApi.update(a.id, {
        leaveDate: subMilliseconds(startOfDay(new Date()), 1).toISOString(),
        terminatedAt: new Date().toISOString(),
      }),
    onSuccess: () => {
      toast.success("Abonnement terminé — place libérée");
      setEnding(null);
      invalidateAbo();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const deleteAbo = useMutation({
    mutationFn: (a: Abonnement) => abonnementsApi.remove(a.id),
    onSuccess: () => {
      toast.success("Abonnement supprimé");
      setDeleting(null);
      invalidateAbo();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const clearSeat = useMutation({
    mutationFn: (a: Abonnement) =>
      abonnementsApi.update(a.id, {
        reservedSeatLabel: "",
        reservedSeatSpaceId: "",
      }),
    onSuccess: () => {
      toast.success("Place libérée");
      invalidateAbo();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const moveReserved = useMutation({
    mutationFn: () => {
      if (!moving) throw new Error("Aucun abonnement");
      return abonnementsApi.update(moving.id, {
        reservedSeatLabel: moveSeat || "",
        reservedSeatSpaceId: moveSpaceId || "",
      });
    },
    onSuccess: () => {
      toast.success(
        moveSeat ? `Place déplacée vers ${moveSeat}` : "Place libérée",
      );
      setMoving(null);
      setMoveSeat(null);
      invalidateAbo();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const clearAllSeats = useMutation({
    mutationFn: async () => {
      const targets = rows.filter((a) => isActiveSub(a) && a.reservedSeatLabel);
      for (const a of targets) {
        await abonnementsApi.update(a.id, {
          reservedSeatLabel: "",
          reservedSeatSpaceId: "",
        });
      }
      return targets.length;
    },
    onSuccess: (n) => {
      toast.success(
        n
          ? `${n} place${n > 1 ? "s" : ""} libérée${n > 1 ? "s" : ""}`
          : "Aucune place à libérer",
      );
      setClearingAll(false);
      invalidateAbo();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const selectedPrice = subPrices.find((p) => p.id === form.watch("priceId"));
  const isHoursPool = selectedPrice?.billingUnit === "HOURLY";
  const reservedSeatLabel = form.watch("reservedSeatLabel") || "";
  // Owner's rule: a « Place réservée » only with a 1-month abonnement (seats given before stay editable)
  const isMonthPrice = (selectedPrice?.periodDays ?? 0) >= 28 && (selectedPrice?.periodDays ?? 0) <= 31;
  const showSeatPicker = isMonthPrice || !!editing?.reservedSeatLabel;
  const seatsHeld = rows.filter((a) => isActiveSub(a) && a.reservedSeatLabel && a.id !== editing?.id).length;
  const seatLimit = facility?.reservedSeatLimit ?? null;
  const seatFull = seatLimit != null && seatsHeld >= seatLimit && !editing?.reservedSeatLabel;
  const seatFeeNow = seatFeeFor(reservedSeatLabel);

  const hasReservedSeats = rows.some(
    (a) => isActiveSub(a) && a.reservedSeatLabel,
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Abonnements</h1>
          <p className="text-muted-foreground">
            {filtered.length} affiché{filtered.length !== 1 ? "s" : ""} /{" "}
            {rows.length} total
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <SeatOccupancyBoard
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
          <Button
            variant="outline"
            disabled={!hasReservedSeats}
            onClick={() => setClearingAll(true)}
          >
            Libérer toutes les places
          </Button>
          <Dialog
            open={open}
            onOpenChange={(o) => {
              setOpen(o);
              if (!o) {
                setEditing(null);
                setRenewFrom(null);
              }
            }}
          >
            <DialogTrigger asChild>
              <Button size="lg" onClick={openCreate}>
                + Nouvel abonnement
              </Button>
            </DialogTrigger>
            <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
              <DialogHeader>
                <DialogTitle>
                  {editing
                    ? "Modifier l’abonnement"
                    : renewFrom
                      ? "Renouveler l’abonnement"
                      : "Nouvel abonnement"}
                </DialogTitle>
              </DialogHeader>
              <form
                className="space-y-3"
                onSubmit={form.handleSubmit((v) => save.mutate(v))}
              >
                {renewFrom ? (
                  (() => {
                    const prevEnd = renewFrom.leaveDate
                      ? new Date(renewFrom.leaveDate)
                      : null;
                    const start = parseLocalDay(form.watch("registredDate"));
                    const today = startOfDay(new Date());
                    const startsInPast = start < today;
                    return (
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg border border-indigo-200 bg-indigo-50/60 px-3 py-2 text-sm">
                        <RefreshCw className="h-4 w-4 shrink-0 text-indigo-600" />
                        <div className="min-w-0 flex-1">
                          <p className="font-medium text-slate-900">
                            Suite de « {renewFrom.price?.name || "abonnement"} »
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {prevEnd
                              ? `${prevEnd < today ? "Terminé" : "Se termine"} le ${shortDay(prevEnd)}`
                              : "Sans date de fin"}{" "}
                            · nouveau début le{" "}
                            <span className="font-medium text-slate-900">
                              {shortDay(start)}
                            </span>
                          </p>
                        </div>
                        {startsInPast ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-7 text-xs"
                            onClick={() => setRenewStart(today)}
                          >
                            Commencer aujourd’hui
                          </Button>
                        ) : null}
                      </div>
                    );
                  })()
                ) : null}
                <div className="space-y-2">
                  <Label>Membre</Label>
                  <MemberSearchSelect
                    members={Array.isArray(members) ? members : []}
                    lockedFor={aboLockFor}
                    value={form.watch("memberID")}
                    onChange={(v) => {
                      form.setValue("memberID", v, { shouldValidate: true });
                      if (!editing) syncPaidAmount();
                    }}
                  />
                </div>
                <div className="space-y-2">
                  <Label>Formule</Label>
                  <Select
                    value={form.watch("priceId")}
                    onValueChange={(v) => {
                      form.setValue("priceId", v);
                      fillFromPrice(v, form.getValues("registredDate"));
                    }}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Choisir" />
                    </SelectTrigger>
                    <SelectContent>
                      {subPrices.map((p) => (
                        <SelectItem key={p.id} value={p.id}>
                          {p.name} — {p.price} DT
                          {renewFrom?.priceId === p.id ? " · précédent" : ""}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-2">
                    <Label>Début</Label>
                    <Input
                      type="date"
                      {...form.register("registredDate")}
                      onChange={(e) => {
                        form.setValue("registredDate", e.target.value);
                        if (form.getValues("priceId")) {
                          fillFromPrice(
                            form.getValues("priceId"),
                            e.target.value,
                          );
                        }
                      }}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>Fin</Label>
                    <Input type="date" {...form.register("leaveDate")} />
                  </div>
                </div>
                <div className="flex items-center justify-between rounded-lg border px-3 py-2">
                  <Label>Payé intégralement</Label>
                  <Switch
                    checked={form.watch("isPayed")}
                    onCheckedChange={(v) => {
                      form.setValue("isPayed", v);
                      // Same price as the summary below (seat supplement, editing price)
                      if (v) {
                        syncPaidAmount();
                        setRestMode("debt");
                      }
                    }}
                  />
                </div>
                <div className="space-y-2">
                  <Label>Montant déjà reçu (DT)</Label>
                  <Input
                    type="number"
                    step="0.1"
                    {...form.register("payedAmount")}
                  />
                  {(() => {
                    const p = subPrices.find(
                      (x) => x.id === form.watch("priceId"),
                    );
                    const m = members.find(
                      (x) => x.id === form.watch("memberID"),
                    );
                    const pct =
                      m?.discountAbonnement ??
                      m?.group?.discountAbonnement ??
                      0;
                    const listPrice = p?.price || 0;
                    const remisedCatalog =
                      pct > 0
                        ? Math.round(listPrice * (1 - pct / 100) * 100) / 100
                        : listPrice;
                    const credit = editing ? 0 : Math.min(passCredit, remisedCatalog);
                    const catalog =
                      formCatalog(form.watch("priceId"), form.watch("memberID")) ??
                      Math.round((remisedCatalog - credit) * 100) / 100;
                    const received = Number(form.watch("payedAmount") || 0);
                    const remaining = Math.max(0, catalog - received);
                    if (!listPrice) return null;
                    return (
                      <p className="text-xs text-muted-foreground">
                        {credit > 0 ? (
                          <span className="mb-1 block rounded-md bg-violet-50 px-2 py-1 font-medium text-violet-800">
                            Passes déjà payés déduits : −{credit} DT → le client paie {catalog} DT
                          </span>
                        ) : null}
                        {pct > 0 ? (
                          <>
                            Tarif{" "}
                            <span className="line-through opacity-70">
                              {listPrice} DT
                            </span>{" "}
                            → {catalog} DT (−{pct}% remise{" "}
                            {m?.discountAbonnement != null ? "membre" : "groupe"})
                          </>
                        ) : (
                          <>Tarif : {catalog} DT</>
                        )}
                        {seatFeeNow > 0 ? (
                          <span className="font-medium text-amber-800"> (dont place réservée +{seatFeeNow.toFixed(1)} DT)</span>
                        ) : null}
                        {remaining > 0.009 && restMode === "gift" ? (
                          <span className="font-medium text-emerald-700">
                            {" "}
                            · {remaining.toFixed(1)} DT offert · soldé
                          </span>
                        ) : remaining > 0.009 ? (
                          <span className="font-medium text-rose-700">
                            {" "}
                            · reste à payer {remaining.toFixed(1)} DT
                          </span>
                        ) : (
                          <span className="text-emerald-700"> · soldé</span>
                        )}
                        <span
                          className={cn(
                            "grid transition-[grid-template-rows,opacity] duration-200 motion-reduce:transition-none",
                            remaining > 0.009 ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
                          )}
                          aria-hidden={remaining <= 0.009}
                        >
                          <span className="block overflow-hidden">
                            <button
                              type="button"
                              tabIndex={remaining > 0.009 ? undefined : -1}
                              onClick={() => {
                                form.setValue("payedAmount", catalog);
                                form.setValue("isPayed", true);
                                setRestMode("debt");
                              }}
                              className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-md bg-emerald-600 px-3 py-2 text-sm font-semibold text-white transition-[background-color,transform] duration-150 hover:bg-emerald-700 active:scale-[0.98] motion-reduce:transition-none"
                            >
                              <Check className="h-4 w-4" />
                              Encaisser {remaining.toFixed(1)} DT · payé
                            </button>
                            <span className="mt-2 grid grid-cols-2 gap-1.5">
                              {(
                                [
                                  { id: "debt", label: "Reste à payer", hint: "le client doit encore" },
                                  { id: "gift", label: "Offert", hint: "par moi, pas de dette" },
                                ] as const
                              ).map((o) => (
                                <button
                                  key={o.id}
                                  type="button"
                                  aria-pressed={restMode === o.id}
                                  onClick={() => setRestMode(o.id)}
                                  className={cn(
                                    "rounded-md border px-2 py-1.5 text-left text-xs text-foreground transition-[background-color,border-color,box-shadow] duration-150 motion-reduce:transition-none",
                                    restMode === o.id
                                      ? o.id === "gift"
                                        ? "border-emerald-500 bg-emerald-50 shadow-[inset_0_0_0_1px_theme(colors.emerald.500)] dark:bg-emerald-950/40"
                                        : "border-rose-400 bg-rose-50 shadow-[inset_0_0_0_1px_theme(colors.rose.400)] dark:bg-rose-950/40"
                                      : "bg-background hover:bg-muted/70",
                                  )}
                                >
                                  <span className="block font-semibold">{o.label}</span>
                                  <span className="block text-[10px] opacity-75">{o.hint}</span>
                                </button>
                              ))}
                            </span>
                          </span>
                        </span>
                      </p>
                    );
                  })()}
                </div>
                {(() => {
                  const received = Number(form.watch("payedAmount") || 0);
                  const newMoney =
                    Math.round((received - (editing?.payedAmount || 0)) * 100) / 100;
                  const show = newMoney > 0.009;
                  const late = payDay !== todayKey();
                  const closed = late && !!payDayCaisse?.session?.closedAt;
                  return (
                    <div
                      className={cn(
                        "grid transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none",
                        show ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
                      )}
                      aria-hidden={!show}
                    >
                      <div className="overflow-hidden">
                        <div className="space-y-2 pb-0.5">
                          <Label htmlFor="abo-payment-date">
                            {editing ? `Ces ${newMoney} DT reçus le` : "Payé le"}
                          </Label>
                          <div className="flex flex-wrap items-center gap-2">
                            <Input
                              id="abo-payment-date"
                              type="date"
                              max={todayKey()}
                              className="w-44"
                              tabIndex={show ? undefined : -1}
                              {...form.register("paymentDate")}
                            />
                            {late ? (
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                className="h-8 text-xs animate-in fade-in-0 duration-150 motion-reduce:animate-none"
                                onClick={() => form.setValue("paymentDate", todayKey())}
                              >
                                Aujourd’hui
                              </Button>
                            ) : null}
                          </div>
                          {!late ? (
                            <p className="text-xs text-muted-foreground">
                              Compté dans la caisse d’aujourd’hui. Oublié un autre jour ? Choisissez ce jour-là.
                            </p>
                          ) : closed ? (
                            <div className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 px-2.5 py-2 text-xs text-amber-900 animate-in fade-in-0 duration-200 motion-reduce:animate-none dark:bg-amber-950/40 dark:text-amber-200">
                              <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                              <span>
                                La caisse du {shortDay(parseLocalDay(payDay))} est déjà clôturée : elle
                                aura un écart de +{newMoney} DT. Rouvrez-la et recomptez.{" "}
                                <Link
                                  href={`/finance?tab=caisse&date=${payDay}`}
                                  className="font-medium underline"
                                >
                                  Voir la caisse
                                </Link>
                              </span>
                            </div>
                          ) : (
                            <p className="text-xs text-muted-foreground">
                              Compté dans la caisse du{" "}
                              <span className="font-medium text-foreground">
                                {shortDay(parseLocalDay(payDay))}
                              </span>
                              , pas dans celle d’aujourd’hui.
                            </p>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })()}
                {editing && (editPayments?.length || 0) > 0 ? (
                  <div className="space-y-2 rounded-lg border px-3 py-2">
                    <div>
                      <Label>Paiements reçus</Label>
                      <p className="text-xs text-muted-foreground">
                        Mauvais jour ? Corrigez la date : le montant passe dans la caisse de ce jour.
                      </p>
                    </div>
                    <ul className="space-y-1.5">
                      {editPayments!.map((p) => (
                        <PaymentDayRow
                          key={`${p.id}-${p.paidAt}`}
                          amount={p.amount}
                          paidAt={p.paidAt}
                          busy={movePayment.isPending}
                          onMove={(day) =>
                            movePayment.mutate({
                              paymentId: p.id,
                              day,
                              from: format(new Date(p.paidAt), "yyyy-MM-dd"),
                            })
                          }
                        />
                      ))}
                    </ul>
                  </div>
                ) : null}
                {!form.watch("isPayed") ? (
                  <div className="space-y-2">
                    <Label>Date de relance</Label>
                    <Input
                      type="date"
                      {...form.register("paymentRemindAt")}
                    />
                    <p className="text-xs text-muted-foreground">
                      Rappeler de demander le paiement au client ce jour-là.
                    </p>
                  </div>
                ) : null}
                {isHoursPool ? (
                  <div className="space-y-2">
                    <Label>
                      Heures utilisées / {selectedPrice?.durationHours || "?"} h
                    </Label>
                    <Input
                      type="number"
                      step="0.25"
                      {...form.register("hoursUsed")}
                    />
                  </div>
                ) : null}
                {showSeatPicker ? (
                  <div className="space-y-2">
                    <Label className="flex flex-wrap items-center gap-2">
                      Place réservée
                      {selectedPrice?.reserveSeat ? " (obligatoire)" : ""}
                      {(facility?.reservedSeatFee ?? 0) > 0 || seatFeeNow > 0 ? (
                        <span className="rounded-md bg-amber-100 px-1.5 py-px text-xs font-bold text-amber-900">
                          +{(reservedSeatLabel ? seatFeeNow : facility?.reservedSeatFee ?? 0).toFixed(1)} DT
                        </span>
                      ) : null}
                      {seatLimit != null ? (
                        <span className="text-xs font-normal text-muted-foreground">
                          {seatsHeld}/{seatLimit} prises
                        </span>
                      ) : null}
                    </Label>
                    {seatFull ? (
                      <p className="v-rise rounded-md bg-rose-50 px-2 py-1.5 text-xs font-medium text-rose-800">
                        Plus de place réservée disponible ({seatsHeld}/{seatLimit}). Changez la limite dans Réservations › Réglages.
                      </p>
                    ) : (
                      <AbonnementSeatMap
                        selectedLabel={reservedSeatLabel || null}
                        selectedSpaceId={form.watch("reservedSeatSpaceId") || null}
                        currentMemberId={form.watch("memberID") || null}
                        onSelect={(label, sid) => {
                          form.setValue("reservedSeatLabel", label || "");
                          form.setValue("reservedSeatSpaceId", sid || "");
                          // Paid ticked: the amount follows the new price (seat supplement included)
                          if (form.getValues("isPayed")) syncPaidAmount();
                        }}
                      />
                    )}
                  </div>
                ) : selectedPrice ? (
                  <p className="text-xs text-muted-foreground">
                    Place réservée : seulement avec un abonnement 1 mois.
                  </p>
                ) : null}
                <DialogFooter>
                  <Button type="submit" disabled={save.isPending}>
                    {editing ? "Enregistrer" : "Créer"}
                  </Button>
                </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>
        </div>
      </div>

      <JournalAlertStrip />

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[
          { label: "Total", value: String(kpis.total) },
          { label: "Actifs", value: String(kpis.active) },
          {
            label: "Encaissé aujourd’hui",
            value: `${kpis.todayPaid.toFixed(1)} DT`,
          },
          { label: "Expire ≤3j", value: String(kpis.expiring) },
          { label: "Impayés", value: String(kpis.unpaid) },
          { label: "À relancer", value: String(kpis.remind) },
          { label: "Heures faibles", value: String(kpis.hoursLow) },
          {
            label: "Expirés / Terminés",
            value: `${kpis.expired} / ${kpis.terminated}`,
          },
        ].map((k) => (
          <Card key={k.label}>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground">
                {k.label}
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold">{k.value}</div>
            </CardContent>
          </Card>
        ))}
      </div>

      <SubscriptionRequestsPanel />

      <div className="space-y-3">
        <Input
          placeholder="Rechercher membre, téléphone, formule…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="max-w-md"
        />
        <div className="flex flex-wrap gap-2">
          {quickChips.map((chip) => {
            const active = quickFilter === chip.id;
            return (
              <button
                key={chip.id}
                type="button"
                data-active={active}
                onClick={() => setQuickFilter(active ? "all" : chip.id)}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors",
                  chip.tone,
                )}
              >
                {chip.label}
              </button>
            );
          })}
          {quickFilter !== "all" ? (
            <button
              type="button"
              onClick={() => setQuickFilter("all")}
              className="text-xs text-muted-foreground underline"
            >
              Réinitialiser
            </button>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Popover>
            <PopoverTrigger asChild>
              <Button
                variant="outline"
                size="sm"
                className={cn(
                  "h-9 gap-1.5 transition-colors",
                  formulaIds.length > 0 && "border-primary bg-primary/5 text-primary",
                )}
              >
                <Layers className="h-4 w-4" />
                {formulaIds.length === 0
                  ? "Toutes les formules"
                  : formulaIds.length === 1
                    ? formulaOptions.find((f) => f.id === formulaIds[0])?.name || "1 formule"
                    : `${formulaIds.length} formules`}
                <ChevronDown className="h-3.5 w-3.5 opacity-60" />
              </Button>
            </PopoverTrigger>
            <PopoverContent align="start" className="w-72 p-2">
              <div className="flex items-center justify-between px-1 pb-1.5">
                <p className="text-xs font-medium text-muted-foreground">Formules</p>
                {formulaIds.length ? (
                  <button
                    type="button"
                    className="text-xs text-muted-foreground underline"
                    onClick={() => setFormulaIds([])}
                  >
                    Toutes
                  </button>
                ) : null}
              </div>
              <ul className="max-h-72 space-y-0.5 overflow-y-auto">
                {formulaOptions.map((f) => {
                  const checked = formulaIds.includes(f.id);
                  return (
                    <li key={f.id}>
                      <label
                        className={cn(
                          "flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm transition-colors hover:bg-muted",
                          checked && "bg-primary/5",
                        )}
                      >
                        <Checkbox
                          checked={checked}
                          onCheckedChange={(v) =>
                            setFormulaIds((ids) =>
                              v ? [...ids, f.id] : ids.filter((x) => x !== f.id),
                            )
                          }
                        />
                        <span className="min-w-0 flex-1 truncate">{f.name}</span>
                        <span className="text-xs tabular-nums text-muted-foreground">{f.count}</span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            </PopoverContent>
          </Popover>

          <div className="flex h-9 items-center gap-1 rounded-md border bg-background px-1.5 max-sm:h-auto max-sm:w-full max-sm:flex-wrap max-sm:py-1.5">
            <CalendarDays className="ml-1 h-4 w-4 text-muted-foreground" />
            <div className="flex rounded-md bg-muted p-0.5" role="radiogroup" aria-label="Date filtrée">
              {DATE_FIELDS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  role="radio"
                  aria-checked={dateField === f.id}
                  onClick={() => setDateField(f.id)}
                  className={cn(
                    "rounded px-2 py-0.5 text-xs font-medium transition-[background-color,color,box-shadow] duration-150 motion-reduce:transition-none",
                    dateField === f.id
                      ? "bg-background text-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {f.label}
                </button>
              ))}
            </div>
            <Input
              type="date"
              value={dateFrom}
              max={dateTo || undefined}
              onChange={(e) => setRange(e.target.value, dateTo)}
              className="h-7 w-36 border-0 px-1.5 text-xs shadow-none focus-visible:ring-1 max-sm:h-10 max-sm:w-auto max-sm:min-w-0 max-sm:flex-1"
              aria-label="Du"
            />
            <span className="text-xs text-muted-foreground">→</span>
            <Input
              type="date"
              value={dateTo}
              min={dateFrom || undefined}
              onChange={(e) => setRange(dateFrom, e.target.value)}
              className="h-7 w-36 border-0 px-1.5 text-xs shadow-none focus-visible:ring-1 max-sm:h-10 max-sm:w-auto max-sm:min-w-0 max-sm:flex-1"
              aria-label="Au"
            />
            {dateFrom || dateTo ? (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-7 w-7 animate-in fade-in-0 zoom-in-90 duration-150 motion-reduce:animate-none"
                aria-label="Effacer les dates"
                onClick={() => setRange("", "")}
              >
                <X className="h-3.5 w-3.5" />
              </Button>
            ) : null}
          </div>
          <div className="flex flex-wrap gap-1">
            {datePresets().map((p) => {
              const on = dateFrom === p.from && dateTo === p.to;
              return (
                <button
                  key={p.label}
                  type="button"
                  data-active={on}
                  onClick={() => (on ? setRange("", "") : setRange(p.from, p.to))}
                  className="rounded-full border px-2.5 py-1 text-xs text-muted-foreground transition-colors duration-150 hover:bg-muted data-[active=true]:border-primary data-[active=true]:bg-primary data-[active=true]:text-primary-foreground motion-reduce:transition-none"
                >
                  {p.label}
                </button>
              );
            })}
          </div>
          {collectedInRange ? (
            <span
              key={`${dateFrom}|${dateTo}`}
              className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-medium text-emerald-800 animate-in fade-in-0 duration-200 motion-reduce:animate-none dark:bg-emerald-950/40 dark:text-emerald-300"
            >
              {collectedInRange.amount} DT encaissés · {collectedInRange.count} paiement
              {collectedInRange.count !== 1 ? "s" : ""}
            </span>
          ) : null}
        </div>
      </div>

      <Card>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Membre</TableHead>
                <TableHead>Formule</TableHead>
                <TableHead>Place</TableHead>
                <TableHead>Début</TableHead>
                <TableHead>Fin</TableHead>
                <TableHead>Restant</TableHead>
                <TableHead>Montant</TableHead>
                <TableHead>Payé</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody key={`${filterKey}|${paged.page}`}>
              {!filtered.length ? (
                <TableRow>
                  <TableCell
                    colSpan={9}
                    className="py-10 text-center text-muted-foreground"
                  >
                    Aucun abonnement
                    {quickFilter !== "all" || search || formulaIds.length || dateRange
                      ? " pour ce filtre"
                      : ""}
                  </TableCell>
                </TableRow>
              ) : (
                paged.pageItems.map((a, i) => {
                  const left = daysLeft(a);
                  const hLeft = hoursLeft(a);
                  const active = isActiveSub(a);
                  const startsIn = differenceInCalendarDays(
                    new Date(a.registredDate),
                    new Date(),
                  );
                  const canRenew =
                    !!a.leaveDate &&
                    latestAboByMember.get(a.memberID)?.id === a.id;
                  const debt = debtByMember.get(a.memberID);
                  const visitDebt =
                    (debt?.owedFromVisits || 0) + (debt?.owedFromLedger || 0);
                  return (
                    <TableRow
                      key={a.id}
                      style={{ "--i": i } as CSSProperties}
                      className={cn(
                        "abo-row-in",
                        focusMember === a.memberID && "bg-primary/5",
                        !a.isPayed && "bg-rose-50/80",
                        !active && "text-muted-foreground opacity-70",
                      )}
                    >
                      <TableCell>
                        <button
                          type="button"
                          className="font-medium text-left hover:underline"
                          onClick={() => setDetailMemberId(a.memberID)}
                        >
                          {[a.members?.firstName, a.members?.lastName]
                            .filter(Boolean)
                            .join(" ") || a.memberID.slice(0, 8)}
                        </button>
                        <div className="text-xs text-muted-foreground">
                          {a.members?.phone || "—"}
                        </div>
                        <div className="mt-1 flex flex-wrap gap-1">
                          <MemberRewardsBadges
                            member={
                              members.find((m) => m.id === a.memberID) ||
                              a.members
                            }
                          />
                          <UnpaidDebtBadge
                            amount={visitDebt}
                            label="Crédit visites"
                          />
                        </div>
                      </TableCell>
                      <TableCell>
                        {a.price?.name || a.priceId.slice(0, 8)}
                      </TableCell>
                      <TableCell>
                        {a.reservedSeatLabel ? (
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-7 gap-1 px-2 text-xs"
                            title="Voir sur le plan"
                            onClick={() => {
                              setFocusSeatLabel(a.reservedSeatLabel || null);
                              setOccupancyOpen(true);
                            }}
                          >
                            <MapPin className="h-3 w-3" />
                            {a.reservedSeatLabel}
                          </Button>
                        ) : isActiveSub(a) ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-7 px-2 text-xs text-muted-foreground"
                            onClick={() => {
                              setMoving(a);
                              setMoveSeat(null);
                            }}
                          >
                            Assigner
                          </Button>
                        ) : (
                          "—"
                        )}
                      </TableCell>
                      <TableCell>
                        {format(new Date(a.registredDate), "dd/MM/yyyy")}
                      </TableCell>
                      <TableCell>
                        {a.leaveDate
                          ? format(new Date(a.leaveDate), "dd/MM/yyyy")
                          : "—"}
                      </TableCell>
                      <TableCell>
                        {isTerminatedSub(a) ? (
                          <Badge
                            variant="outline"
                            className="border-stone-300 text-stone-700"
                            title={`Terminé le ${format(new Date(a.terminatedAt!), "dd/MM/yyyy")}`}
                          >
                            Terminé
                          </Badge>
                        ) : startsIn > 0 ? (
                          <Badge
                            variant="outline"
                            className="border-indigo-200 text-indigo-700"
                          >
                            Débute {startsIn === 1 ? "demain" : `dans ${startsIn} j.`}
                          </Badge>
                        ) : left == null ? (
                          "—"
                        ) : (
                          <Badge
                            variant={left <= 3 ? "destructive" : "secondary"}
                          >
                            {left} j.
                          </Badge>
                        )}
                        {hLeft != null ? (
                          hLeft <= 0 ? (
                            <Badge variant="destructive" className="ml-1">
                              Heures épuisées
                            </Badge>
                          ) : (
                            <span className="ml-1 text-xs text-muted-foreground">
                              {hLeft}h
                            </span>
                          )
                        ) : a.price?.durationHours === 6 ? (
                          <span className="ml-1 text-xs text-muted-foreground">
                            6h/j
                          </span>
                        ) : a.price?.durationHours &&
                          a.price.durationHours >= 12 ? (
                          <span className="ml-1 text-xs text-muted-foreground">
                            journée
                          </span>
                        ) : null}
                      </TableCell>
                      <TableCell>
                        {a.payedAmount} DT
                        {a.discountPercent ? (
                          <Badge variant="outline" className="ml-1 h-5 text-[10px]">
                            −{a.discountPercent}%
                          </Badge>
                        ) : null}
                        {promoPriceOf(a) != null ? (
                          <div>
                            <PromoPriceTag row={a} compact />
                          </div>
                        ) : null}
                      </TableCell>
                      <TableCell>
                        {(() => {
                          const catalog =
                            a.amountDue ?? promoPriceOf(a) ?? (a.price?.price || 0);
                          const received = a.payedAmount || 0;
                          const remaining = Math.max(0, catalog - received);
                          const remindLeft = paymentRemindDaysLeft(a);
                          return (
                            <div className="flex flex-wrap items-center gap-1">
                              {a.isPayed ? (
                                <>
                                  <Badge variant="default">Payé</Badge>
                                  {(a.offeredAmount || 0) > 0 ? (
                                    <Badge
                                      variant="outline"
                                      className="border-emerald-400 text-emerald-800 dark:text-emerald-300"
                                    >
                                      Offert {Number(a.offeredAmount).toFixed(1)} DT
                                    </Badge>
                                  ) : null}
                                </>
                              ) : (
                                <RestPayButton abonnement={a} received={received} remaining={remaining} />
                              )}
                              {!a.isPayed && a.paymentRemindAt && remindLeft != null ? (
                                <Badge
                                  variant="outline"
                                  className={cn(
                                    remindLeft < 0 &&
                                      "border-rose-400 text-rose-800",
                                    remindLeft === 0 &&
                                      "border-orange-400 text-orange-800",
                                    remindLeft === 1 &&
                                      "border-amber-400 text-amber-800",
                                  )}
                                >
                                  Relance{" "}
                                  {remindLeft < 0
                                    ? `${Math.abs(remindLeft)}j`
                                    : remindLeft === 0
                                      ? "auj."
                                      : `J-${remindLeft}`}
                                </Badge>
                              ) : null}
                            </div>
                          );
                        })()}
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex items-center justify-end gap-1">
                        {canRenew ? (
                          <Button
                            size="sm"
                            variant="outline"
                            className={cn(
                              "h-8 gap-1.5 whitespace-nowrap px-2.5 text-xs",
                              (!active || (left != null && left <= 3)) &&
                                "border-indigo-300 bg-indigo-50 text-indigo-700 hover:bg-indigo-100",
                            )}
                            title={`Nouvel abonnement à partir du ${format(renewalStart(a), "dd/MM/yyyy")}`}
                            onClick={() => openRenew(a)}
                          >
                            <RefreshCw className="h-3.5 w-3.5" />
                            Renouveler · {format(renewalStart(a), "dd/MM")}
                          </Button>
                        ) : null}
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button size="icon" variant="ghost">
                              <MoreHorizontal className="h-4 w-4" />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem onClick={() => openEdit(a)}>
                              <Pencil className="mr-2 h-4 w-4" />
                              Modifier
                            </DropdownMenuItem>
                            <DropdownMenuItem onClick={() => openRenew(a)}>
                              <RefreshCw className="mr-2 h-4 w-4" />
                              Renouveler (dès le {shortDay(renewalStart(a))})
                            </DropdownMenuItem>
                            <DropdownMenuItem onClick={() => setLedgerAbo(a)}>
                              <Banknote className="mr-2 h-4 w-4" />
                              Compte
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              onClick={() => {
                                if (a.reservedSeatLabel) {
                                  setFocusSeatLabel(a.reservedSeatLabel);
                                  setOccupancyOpen(true);
                                } else {
                                  setMoving(a);
                                  setMoveSeat(null);
                                }
                              }}
                            >
                              <MapPin className="mr-2 h-4 w-4" />
                              {a.reservedSeatLabel
                                ? "Voir sur le plan"
                                : "Assigner une place"}
                            </DropdownMenuItem>
                            {isActiveSub(a) && a.reservedSeatLabel ? (
                              <DropdownMenuItem
                                onClick={() => {
                                  setMoving(a);
                                  setMoveSeat(a.reservedSeatLabel || null);
                                }}
                              >
                                Déplacer la place
                              </DropdownMenuItem>
                            ) : null}
                            {a.reservedSeatLabel ? (
                              <DropdownMenuItem
                                onClick={() => clearSeat.mutate(a)}
                              >
                                Libérer la place
                              </DropdownMenuItem>
                            ) : null}
                            {isActiveSub(a) ? (
                              <>
                                <DropdownMenuSeparator />
                                <DropdownMenuItem
                                  className="text-destructive"
                                  onClick={() => setEnding(a)}
                                >
                                  Terminer maintenant
                                </DropdownMenuItem>
                              </>
                            ) : null}
                            {mayDelete ? (
                              <DropdownMenuItem
                                className="text-destructive"
                                onClick={() => setDeleting(a)}
                              >
                                Supprimer
                              </DropdownMenuItem>
                            ) : null}
                          </DropdownMenuContent>
                        </DropdownMenu>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
          <ListPager
            page={paged.page}
            lastPage={paged.lastPage}
            total={paged.total}
            onPage={paged.setPage}
          />
        </CardContent>
      </Card>

      <Dialog
        open={!!moving}
        onOpenChange={(o) => {
          if (!o) {
            setMoving(null);
            setMoveSeat(null);
          }
        }}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>
              {moving?.reservedSeatLabel
                ? "Déplacer la place"
                : "Assigner une place"}
            </DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            {moving?.members?.firstName || "Membre"}
            {moving?.price?.name ? ` · ${moving.price.name}` : ""}
            {moving?.reservedSeatLabel
              ? ` · actuelle : ${moving.reservedSeatLabel}`
              : ""}
          </p>
          <AbonnementSeatMap
            selectedLabel={moveSeat}
            selectedSpaceId={moveSpaceId}
            currentMemberId={moving?.memberID || null}
            onSelect={(label, sid) => {
              setMoveSeat(label);
              setMoveSpaceId(sid || null);
            }}
          />
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                setMoving(null);
                setMoveSeat(null);
              }}
            >
              Annuler
            </Button>
            <Button
              disabled={moveReserved.isPending}
              onClick={() => moveReserved.mutate()}
            >
              {moveSeat ? "Enregistrer" : "Libérer"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={!!ending}
        onOpenChange={(o) => {
          if (!o) setEnding(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Terminer cet abonnement ?</AlertDialogTitle>
            <AlertDialogDescription>
              {ending?.members?.firstName || "Ce membre"} perd l’accès tout de
              suite. La place dédiée est libérée.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Annuler</AlertDialogCancel>
            <AlertDialogAction onClick={() => ending && endNow.mutate(ending)}>
              Terminer
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={!!deleting}
        onOpenChange={(o) => {
          if (!o) setDeleting(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Supprimer définitivement ?</AlertDialogTitle>
            <AlertDialogDescription>
              L&apos;abonnement de{" "}
              {deleting?.members?.firstName || "ce membre"} sera effacé (erreur
              de saisie). Il disparaît du journal Impayés et du chiffre
              d&apos;affaires (caisse / finance). Action irréversible.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Annuler</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => deleting && deleteAbo.mutate(deleting)}
            >
              Supprimer
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={clearingAll} onOpenChange={setClearingAll}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Libérer toutes les places ?</AlertDialogTitle>
            <AlertDialogDescription>
              Les abonnements restent actifs, mais plus aucune place n’est
              réservée.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Annuler</AlertDialogCancel>
            <AlertDialogAction onClick={() => clearAllSeats.mutate()}>
              Libérer tout
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Sheet
        open={!!detailMemberId}
        onOpenChange={(o) => {
          if (!o) setDetailMemberId(null);
        }}
      >
        <SheetContent className="w-full overflow-y-auto sm:max-w-lg">
          <SheetHeader>
            <SheetTitle>
              {detailMember?.firstName || "Membre"} — abonnements
            </SheetTitle>
          </SheetHeader>
          {detailMemberId ? (
            <div className="mt-4 space-y-4">
              <SubscriptionMemberPanel
                memberId={detailMemberId}
                memberName={detailMember?.firstName || "Membre"}
                abonnements={rows}
                onEdit={(a) => {
                  setDetailMemberId(null);
                  openEdit(a);
                }}
                onViewSeat={(label, spaceId) => {
                  setFocusSeatLabel(label);
                  setFocusSpaceId(spaceId || null);
                  setOccupancyOpen(true);
                }}
              />
              {latestAboByMember.get(detailMemberId)?.leaveDate ? (
                <Button
                  className="w-full gap-2"
                  onClick={() => openRenew(latestAboByMember.get(detailMemberId)!)}
                >
                  <RefreshCw className="h-4 w-4" />
                  Renouveler dès le{" "}
                  {shortDay(renewalStart(latestAboByMember.get(detailMemberId)!))}
                </Button>
              ) : null}
              <Button
                className="w-full"
                variant={
                  latestAboByMember.get(detailMemberId)?.leaveDate
                    ? "outline"
                    : "default"
                }
                onClick={() => {
                  setDetailMemberId(null);
                  setEditing(null);
                  setRenewFrom(null);
                  form.reset({
                    memberID: detailMemberId,
                    priceId: "",
                    registredDate: format(new Date(), "yyyy-MM-dd"),
                    leaveDate: "",
                    paymentRemindAt: "",
                    isPayed: true,
                    paymentDate: todayKey(),
                    payedAmount: 0,
                    hoursUsed: 0,
                    reservedSeatLabel: "",
                    reservedSeatSpaceId: "",
                  });
                  setOpen(true);
                }}
              >
                Nouvel abonnement
              </Button>
            </div>
          ) : null}
        </SheetContent>
      </Sheet>
      {ledgerAbo ? (
        <MemberLedgerDialog
          memberId={ledgerAbo.memberID}
          memberName={
            [ledgerAbo.members?.firstName, ledgerAbo.members?.lastName]
              .filter(Boolean)
              .join(" ") || "Membre"
          }
          source="abonnement"
          abonnementId={ledgerAbo.id}
          defaultAmount={
            !ledgerAbo.isPayed
              ? Math.max(
                  0,
                  (ledgerAbo.amountDue ?? ledgerAbo.price?.price ?? 0) -
                    (ledgerAbo.payedAmount || 0)
                )
              : undefined
          }
          open
          onOpenChange={(o) => {
            if (!o) setLedgerAbo(null);
          }}
        />
      ) : null}
    </div>
  );
}

/** Unpaid badge in the table: click → collect the rest (or part of it) today. */
function RestPayButton({
  abonnement: a,
  received,
  remaining,
}: {
  abonnement: Abonnement;
  received: number;
  remaining: number;
}) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState("");
  const pay = useMutation({
    mutationFn: (amt: number) =>
      abonnementsApi.update(a.id, {
        isPayed: true,
        payedAmount: Math.round((received + amt) * 100) / 100,
      }),
    onSuccess: (_r, amt) => {
      toast.success(amt >= remaining - 0.009 ? "Abonnement payé" : `${amt} DT encaissés`);
      setOpen(false);
      queryClient.invalidateQueries({ queryKey: queryKeys.abonnements });
      queryClient.invalidateQueries({ queryKey: queryKeys.debtors });
      queryClient.invalidateQueries({ queryKey: ["caisse-summary"] });
      queryClient.invalidateQueries({ queryKey: ["journal"] });
      queryClient.invalidateQueries({ queryKey: ["member-ledger", a.memberID] });
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const typed = Number(amount);
  const amt = amount.trim() && typed > 0 ? Math.min(typed, remaining) : remaining;
  const label = received > 0.009 ? `Reste ${remaining.toFixed(0)} DT` : "Non payé";
  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) setAmount("");
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(
            "inline-flex items-center rounded-md px-2 py-0.5 text-xs font-semibold transition-[background-color,box-shadow] duration-150 hover:shadow-[inset_0_0_0_1px_currentColor] motion-reduce:transition-none",
            received > 0.009
              ? "bg-amber-100 text-amber-900 hover:bg-amber-200"
              : "bg-secondary text-secondary-foreground hover:bg-secondary/70",
          )}
          aria-label={`${label} — encaisser`}
        >
          {label}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64 space-y-2 p-3">
        <p className="text-sm font-semibold">
          Reste {remaining.toFixed(1)} DT
          {received > 0.009 ? (
            <span className="font-normal text-muted-foreground"> · déjà {received.toFixed(1)} DT</span>
          ) : null}
        </p>
        <Button
          type="button"
          className="w-full gap-1.5 bg-emerald-600 hover:bg-emerald-700"
          disabled={pay.isPending || remaining <= 0.009}
          onClick={() => pay.mutate(remaining)}
        >
          <Check className="h-4 w-4" />
          Encaisser {remaining.toFixed(1)} DT
        </Button>
        <div className="flex items-center gap-1.5">
          <Input
            type="number"
            step="0.1"
            min={0}
            placeholder="Autre montant"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            className="h-8 text-sm"
            aria-label="Montant encaissé"
          />
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-8"
            disabled={pay.isPending || !(typed > 0)}
            onClick={() => pay.mutate(amt)}
          >
            OK
          </Button>
        </div>
        <p className="text-[11px] text-muted-foreground">Compté dans la caisse d’aujourd’hui.</p>
      </PopoverContent>
    </Popover>
  );
}

/** One received payment: its amount and the day it is counted in the caisse (editable). */
function PaymentDayRow({
  amount,
  paidAt,
  busy,
  onMove,
}: {
  amount: number;
  paidAt: string;
  busy: boolean;
  onMove: (day: string) => void;
}) {
  const saved = format(new Date(paidAt), "yyyy-MM-dd");
  const [day, setDay] = useState(saved);
  const changed = !!day && day !== saved;
  return (
    <li className="flex flex-wrap items-center gap-2 text-sm">
      <span className="w-20 font-medium tabular-nums">{amount} DT</span>
      <span className="text-xs text-muted-foreground">le</span>
      <Input
        type="date"
        max={todayKey()}
        value={day}
        onChange={(e) => setDay(e.target.value)}
        className="h-8 w-40"
        aria-label={`Date du paiement de ${amount} DT`}
      />
      {changed ? (
        <span className="flex items-center gap-1 animate-in fade-in-0 slide-in-from-left-1 duration-150 motion-reduce:animate-none">
          <Button type="button" size="sm" className="h-8 text-xs" disabled={busy} onClick={() => onMove(day)}>
            Déplacer
          </Button>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="h-8 w-8"
            aria-label="Annuler"
            onClick={() => setDay(saved)}
          >
            <X className="h-3.5 w-3.5" />
          </Button>
        </span>
      ) : null}
    </li>
  );
}
