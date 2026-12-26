"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { format } from "date-fns";
import { fr } from "date-fns/locale";
import {
  AlarmClock,
  Bell,
  CalendarClock,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  MoreHorizontal,
  PackageX,
  Receipt,
  TimerOff,
  Wallet,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { Abonnement, Journal } from "@/lib/types";
import {
  hasUnpaidOvertime,
  isActiveVisit,
  isLeavingSoon,
  isLikelyForgotCheckout,
  isOverstay,
  memberOf,
  remainingMs,
  rowPricing,
  visitBalanceDue,
  visitorLabel,
} from "@/lib/journal-utils";
import { formatDt, formatMinutes } from "@/lib/session-pricing";
import {
  daysLeft,
  isPaymentRemindToday,
  isPaymentRemindTomorrow,
  paymentRemindDaysLeft,
  subscriptionExpiryLabel,
} from "@/lib/subscription-utils";
import { useJournalAlerts } from "@/lib/journal-alerts-context";
import { dailyExpensesApi, type DueBill } from "@/lib/api/resources";
import { useStaffAccess } from "@/lib/staff-access";
import { isSoundOn } from "@/lib/admin-alerts";
import { playNotifySound } from "@/lib/visitor-notify";
import { PayChargeDialog } from "@/components/admin/finance/FinanceExpensesTab";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";

export type JournalAlertItem = {
  id: string;
  kind:
    | "session_ending"
    | "overstay"
    | "tier_change_soon"
    | "overtime_unpaid"
    | "leaving_soon"
    | "sub_expiring"
    | "sub_today"
    | "sub_expired"
    | "reservation_tomorrow"
    | "payment_remind_today"
    | "payment_remind_tomorrow"
    | "payment_remind_overdue"
    | "stock_out"
    | "bill_late"
    | "bill_today"
    | "bill_soon";
  title: string;
  detail: string;
  severity: "urgent" | "warning" | "info";
  journalId?: string;
  memberId?: string;
  abonnementId?: string;
  bill?: DueBill;
};

const BILL_KINDS: JournalAlertItem["kind"][] = ["bill_late", "bill_today", "bill_soon"];

/** Monthly charges late or due within 3 days (owners only: staff cannot open Finance). */
export function useDueBills() {
  const { canOpen } = useStaffAccess();
  const { data } = useQuery({
    queryKey: ["expenses-due"],
    queryFn: () => dailyExpensesApi.due(),
    enabled: canOpen("/finance"),
    staleTime: 5 * 60_000,
    refetchInterval: 15 * 60_000,
  });
  // An older API (deploy window, stale local backend) answers {} here: never crash the admin shell.
  return Array.isArray(data) ? data : [];
}

function billAlerts(bills: DueBill[]): JournalAlertItem[] {
  const thisMonth = format(new Date(), "yyyy-MM");
  return bills.map((b) => ({
    id: `bill-${b.id}-${b.forMonth}`,
    kind: b.days < 0 ? "bill_late" : b.days === 0 ? "bill_today" : "bill_soon",
    // Last month's unpaid bill: say which month, or it looks like a duplicate
    title: b.forMonth === thisMonth ? b.name : `${b.name} · ${format(new Date(`${b.forMonth}-15T12:00:00`), "MMMM", { locale: fr })}`,
    detail: `${formatDt(b.amount)} · ${
      b.days < 0 ? `en retard ${-b.days} j` : b.days === 0 ? "aujourd'hui" : `le ${Number(b.dueDate.slice(8))}`
    }`,
    severity: b.days <= 0 ? "urgent" : "warning",
    bill: b,
  }));
}

type BuildInput = {
  rows: Journal[];
  subByMember: Map<string, Abonnement>;
  tomorrowReservations: Journal[];
  paymentRemindAbos?: Abonnement[];
  outOfStock?: { id: string; name: string }[];
  now: number;
};

export function buildJournalAlerts({
  rows,
  subByMember,
  tomorrowReservations,
  paymentRemindAbos = [],
  outOfStock = [],
  now,
}: BuildInput): JournalAlertItem[] {
  const items: JournalAlertItem[] = [];
  const FIVE_MIN = 5 * 60_000;
  const TEN_MIN = 10 * 60_000;

  for (const row of rows) {
    if (!isActiveVisit(row)) continue;
    const name = memberOf(row)?.firstName || visitorLabel(row);
    const rem = remainingMs(row, now);

    if (rem != null && rem > 0 && rem <= FIVE_MIN) {
      items.push({
        id: `session-${row.id}`,
        kind: "session_ending",
        title: name,
        detail: "Moins de 5 min restantes sur la session",
        severity: "urgent",
        journalId: row.id,
        memberId: row.memberID || undefined,
      });
    }

    const pricing = rowPricing(row, now);
    if (
      pricing?.nextChangeAt != null &&
      pricing.nextAmount != null &&
      pricing.nextChangeAt > now &&
      pricing.nextChangeAt - now <= TEN_MIN
    ) {
      items.push({
        id: `tier-${row.id}-${pricing.nextChangeAt}`,
        kind: "tier_change_soon",
        title: name,
        detail: `${pricing.nextTierName ? `Passe au tarif ${pricing.nextTierName}` : "Supplément"} (${formatDt(pricing.nextAmount)}) dans ${formatMinutes(pricing.nextChangeAt - now)}`,
        severity: "warning",
        journalId: row.id,
        memberId: row.memberID || undefined,
      });
    }
    if (hasUnpaidOvertime(row, now)) {
      items.push({
        id: `ot-unpaid-${row.id}`,
        kind: "overtime_unpaid",
        title: name,
        detail: `${
          pricing?.mode === "FIXED"
            ? `Forfait ${pricing.fixedServiceName ?? ""} (${formatDt(pricing.fixedAmount)}) dépassé`
            : "Dépassement"
        } · reste ${formatDt(visitBalanceDue(row, now))}${
          isLikelyForgotCheckout(row, now) ? " · checkout oublié ?" : ""
        }`,
        severity: "urgent",
        journalId: row.id,
        memberId: row.memberID || undefined,
      });
    }

    if (isOverstay(row, now)) {
      items.push({
        id: `overstay-${row.id}`,
        kind: "overstay",
        title: name,
        detail:
          pricing?.mode === "FIXED"
            ? `Forfait ${pricing.fixedServiceName ?? ""} dépassé de ${formatMinutes(pricing.overtimeMs)}`
            : "Session dépassée",
        severity: "urgent",
        journalId: row.id,
        memberId: row.memberID || undefined,
      });
    } else if (isLeavingSoon(row, now)) {
      items.push({
        id: `leaving-${row.id}`,
        kind: "leaving_soon",
        title: name,
        detail: "Départ dans moins de 30 min",
        severity: "warning",
        journalId: row.id,
        memberId: row.memberID || undefined,
      });
    }

    if (row.memberID) {
      const sub = subByMember.get(row.memberID);
      if (sub) {
        const left = daysLeft(sub);
        const label = subscriptionExpiryLabel(left);
        if (left != null && left < 0) {
          items.push({
            id: `sub-exp-${row.memberID}`,
            kind: "sub_expired",
            title: name,
            detail: `Abonnement expiré · ${sub.price?.name || "Abo"}`,
            severity: "urgent",
            journalId: row.id,
            memberId: row.memberID,
          });
        } else if (left === 0) {
          items.push({
            id: `sub-today-${row.memberID}`,
            kind: "sub_today",
            title: name,
            detail: `Abonnement expire aujourd'hui · ${sub.price?.name || "Abo"}`,
            severity: "urgent",
            journalId: row.id,
            memberId: row.memberID,
          });
        } else if (left != null && left <= 3) {
          items.push({
            id: `sub-warn-${row.memberID}`,
            kind: "sub_expiring",
            title: name,
            detail: `Abonnement · ${label} · ${sub.price?.name || "Abo"}`,
            severity: left <= 3 ? "warning" : "info",
            journalId: row.id,
            memberId: row.memberID,
          });
        }
      }
    }
  }

  for (const r of tomorrowReservations) {
    const name = memberOf(r)?.firstName || visitorLabel(r);
    const time = format(new Date(r.registredTime), "HH:mm", { locale: fr });
    items.push({
      id: `res-${r.id}`,
      kind: "reservation_tomorrow",
      title: name,
      detail: `Réservation demain à ${time}`,
      severity: "info",
      journalId: r.id,
      memberId: r.memberID || undefined,
    });
  }

  for (const a of paymentRemindAbos) {
    if (a.isPayed || !a.paymentRemindAt) continue;
    const name = a.members?.firstName || "Client";
    const formula = a.price?.name || "Abonnement";
    const left = paymentRemindDaysLeft(a);
    if (left == null) continue;
    if (left < 0) {
      items.push({
        id: `pay-overdue-${a.id}`,
        kind: "payment_remind_overdue",
        title: name,
        detail: `Relance paiement en retard (${Math.abs(left)} j) · ${formula}`,
        severity: "urgent",
        memberId: a.memberID,
        abonnementId: a.id,
      });
    } else if (isPaymentRemindToday(a)) {
      items.push({
        id: `pay-today-${a.id}`,
        kind: "payment_remind_today",
        title: name,
        detail: `Demander le paiement aujourd'hui · ${formula}`,
        severity: "urgent",
        memberId: a.memberID,
        abonnementId: a.id,
      });
    } else if (isPaymentRemindTomorrow(a)) {
      items.push({
        id: `pay-tomorrow-${a.id}`,
        kind: "payment_remind_tomorrow",
        title: name,
        detail: `Relance paiement demain · ${formula}`,
        severity: "warning",
        memberId: a.memberID,
        abonnementId: a.id,
      });
    }
  }

  for (const p of outOfStock) {
    items.push({
      id: `stock-out-${p.id}`,
      kind: "stock_out",
      title: p.name,
      detail: "Rupture de stock · caché sur l'appli mobile",
      severity: "warning",
    });
  }

  const order = { urgent: 0, warning: 1, info: 2 };
  return items.sort((a, b) => order[a.severity] - order[b.severity]);
}

const SESSION_KINDS: JournalAlertItem["kind"][] = [
  "session_ending",
  "overstay",
  "tier_change_soon",
  "overtime_unpaid",
  "leaving_soon",
];

const KIND_LABEL: Record<JournalAlertItem["kind"], string> = {
  session_ending: "Fin imminente",
  overstay: "Dépassement",
  tier_change_soon: "Tarif suivant bientôt",
  overtime_unpaid: "Reste à payer",
  leaving_soon: "Bientôt parti",
  sub_expiring: "Abo bientôt fini",
  sub_today: "Abo expire aujourd'hui",
  sub_expired: "Abo expiré",
  reservation_tomorrow: "Demain",
  payment_remind_today: "Relance auj.",
  payment_remind_tomorrow: "Relance demain",
  payment_remind_overdue: "Relance en retard",
  stock_out: "Rupture",
  bill_late: "Facture en retard",
  bill_today: "Facture auj.",
  bill_soon: "Facture bientôt",
};

export function useJournalAlertData() {
  const { data, snoozed } = useJournalAlerts();
  const bills = useDueBills();

  const alerts = useMemo(() => {
    const all = [...billAlerts(bills), ...(data ? buildJournalAlerts(data) : [])];
    const now = Date.now();
    return all.filter((a) => !(snoozed[a.id] > now));
  }, [data, bills, snoozed]);

  const counts = useMemo(() => {
    const session = alerts.filter((a) =>
      SESSION_KINDS.includes(a.kind),
    ).length;
    const sub = alerts.filter((a) =>
      ["sub_expiring", "sub_today", "sub_expired"].includes(a.kind),
    ).length;
    const tomorrow = alerts.filter(
      (a) => a.kind === "reservation_tomorrow",
    ).length;
    const relance = alerts.filter((a) =>
      [
        "payment_remind_today",
        "payment_remind_tomorrow",
        "payment_remind_overdue",
      ].includes(a.kind),
    ).length;
    return { session, sub, tomorrow, relance, total: alerts.length };
  }, [alerts]);

  return { data, alerts, counts };
}

function AlertIcon({ kind }: { kind: JournalAlertItem["kind"] }) {
  if (kind.startsWith("bill")) {
    return <Receipt className="h-4 w-4 text-rose-700" />;
  }
  if (kind === "overstay") {
    return <TimerOff className="h-4 w-4 text-amber-700" />;
  }
  if (kind === "overtime_unpaid") {
    return <Wallet className="h-4 w-4 text-rose-700" />;
  }
  if (kind === "tier_change_soon") {
    return <AlarmClock className="h-4 w-4 text-amber-700" />;
  }
  if (kind === "session_ending" || kind === "leaving_soon") {
    return <AlarmClock className="h-4 w-4 text-sky-700" />;
  }
  if (kind.startsWith("payment_remind")) {
    return <Wallet className="h-4 w-4 text-orange-700" />;
  }
  if (kind === "stock_out") {
    return <PackageX className="h-4 w-4 text-rose-700" />;
  }
  if (kind.startsWith("sub")) {
    return <CreditCard className="h-4 w-4 text-violet-700" />;
  }
  return <CalendarClock className="h-4 w-4 text-violet-600" />;
}

function useHandleAlertItem() {
  const { data, actionsRef, setOpen } = useJournalAlerts();
  const router = useRouter();
  const rowById = useMemo(
    () => new Map(data?.rows.map((r) => [r.id, r]) ?? []),
    [data?.rows],
  );

  return (item: JournalAlertItem) => {
    const actions = actionsRef.current;
    if (item.kind === "overstay") {
      actions.onFilterOverstay?.();
      setOpen(false);
      return;
    }
    if (item.kind === "leaving_soon") {
      actions.onFilterLeavingSoon?.();
      setOpen(false);
      return;
    }
    if (item.kind === "reservation_tomorrow") {
      actions.onViewTomorrow?.();
      setOpen(false);
      return;
    }
    if (item.kind.startsWith("payment_remind")) {
      if (actions.onViewPaymentRemind) {
        actions.onViewPaymentRemind();
      } else {
        router.push("/impayes");
      }
      setOpen(false);
      return;
    }
    if (item.bill) {
      router.push("/finance?tab=depenses");
      setOpen(false);
      return;
    }
    if (item.kind === "stock_out") {
      router.push("/products?tab=stock");
      setOpen(false);
      return;
    }
    if (item.journalId) {
      const row = rowById.get(item.journalId);
      if (row) actions.onFocusRow?.(row);
      setOpen(false);
    }
  };
}

/** Icon button for AdminShell top nav (journal / abonnements). */
export function JournalAlertNavBell() {
  const pathname = usePathname();
  const { open, setOpen, data } = useJournalAlerts();
  const { counts } = useJournalAlertData();

  const onAlertsPage =
    pathname.startsWith("/journal") ||
    pathname.startsWith("/abonnements") ||
    pathname.startsWith("/impayes");
  if (!onAlertsPage) return null;

  return (
    <>
      <Button
        variant="ghost"
        size="icon"
        className="relative shrink-0"
        title="Alertes journal"
        onClick={() => setOpen(true)}
        disabled={!data}
      >
        <Bell className="h-5 w-5" />
        {counts.total > 0 ? (
          <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full border-2 border-card bg-rose-600 px-1 text-[10px] font-bold text-white">
            {counts.total > 9 ? "9+" : counts.total}
          </span>
        ) : null}
      </Button>
      <JournalAlertsDialog open={open} onOpenChange={setOpen} />
    </>
  );
}

const URGENT_SHOWN = 3;

/** Top of the Journal: everything late, red and first, with its action (owner, 16 Dec 2026). */
export function JournalUrgentBlock({ onMore }: { /** Computers: open the Rappels panel for the other late items */ onMore: () => void }) {
  const { setOpen } = useJournalAlerts();
  const { alerts } = useJournalAlertData();
  const handleItem = useHandleAlertItem();
  const [paying, setPaying] = useState<DueBill | null>(null);
  const [snoozing, setSnoozing] = useState<JournalAlertItem | null>(null);

  // Late bills first, then the rest of what is late
  const late = alerts
    .filter((a) => a.kind !== "stock_out" && LEVEL[a.kind] === "late")
    .sort((a, b) => Number(b.kind === "bill_late") - Number(a.kind === "bill_late"));
  const lateBills = late.filter((a) => a.kind === "bill_late").length;

  // Ding once when the Journal opens with a late bill (owner's choice, 15 Dec 2026)
  const dinged = useRef(false);
  useEffect(() => {
    if (dinged.current || !lateBills) return;
    dinged.current = true;
    if (isSoundOn()) playNotifySound("alert");
  }, [lateBills]);

  if (!late.length) return null;
  const act = (item: JournalAlertItem) => (item.bill ? setPaying(item.bill) : handleItem(item));

  return (
    <section
      role="alert"
      className="rounded-2xl bg-gradient-to-br from-rose-600 to-rose-700 p-3 text-white shadow-md sm:flex sm:items-center sm:gap-3 sm:rounded-xl sm:py-1 sm:pl-3.5 sm:pr-1.5 animate-in fade-in-0 slide-in-from-top-1 duration-300 motion-reduce:animate-none"
    >
      <p className="mb-2 flex items-center gap-2 text-xs sm:mb-0 sm:shrink-0 font-extrabold uppercase tracking-wider">
        <span className="h-2 w-2 animate-pulse rounded-full bg-white motion-reduce:animate-none" />
        Urgent · {late.length}
      </p>
      {/* Computers: one line with the most urgent item, the rest behind « +N » */}
      <ul className="space-y-2 sm:min-w-0 sm:flex-1">
        {late.slice(0, URGENT_SHOWN).map((item, i) => (
          <li key={item.id} className={cn("flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl bg-white/10 px-3 py-2 sm:flex-nowrap sm:bg-transparent sm:p-0", i > 0 && "sm:hidden")}>
            <span className="shrink-0 [&_svg]:h-5 [&_svg]:w-5 [&_svg]:text-white">
              <AlertIcon kind={item.kind} />
            </span>
            <div className="min-w-0 flex-1 sm:flex sm:items-baseline sm:gap-2">
              <p className="truncate font-extrabold sm:shrink-0 sm:text-sm">{item.title}</p>
              <p className="truncate text-xs opacity-90">{item.detail}</p>
            </div>
            <div className="flex gap-1.5 max-sm:w-full">
              <Button size="sm" className="h-9 rounded-full bg-white px-4 font-extrabold text-rose-700 hover:bg-rose-50 max-sm:flex-1" onClick={() => act(item)}>
                {ACTION_LABEL[item.kind] ?? "Voir"}
              </Button>
              <Button size="sm" variant="ghost" className="h-9 rounded-full bg-white/15 px-4 font-bold text-white hover:bg-white/25 hover:text-white" onClick={() => setSnoozing(item)}>
                Reporter
              </Button>
            </div>
          </li>
        ))}
      </ul>
      {late.length > 1 ? (
        <button type="button" onClick={onMore} className="h-9 shrink-0 rounded-full px-3 text-sm font-bold transition-colors duration-200 hover:bg-white/15 max-sm:hidden">
          +{late.length - 1} autre{late.length > 2 ? "s" : ""}
        </button>
      ) : null}
      {late.length > URGENT_SHOWN ? (
        <button type="button" onClick={() => setOpen(true)} className="mt-2 text-sm font-bold underline-offset-2 hover:underline sm:hidden">
          +{late.length - URGENT_SHOWN} autre{late.length - URGENT_SHOWN > 1 ? "s" : ""} en retard
        </button>
      ) : null}
      {paying ? (
        <PayChargeDialog open onOpenChange={(o) => !o && setPaying(null)} charge={paying} monthKey={paying.forMonth} />
      ) : null}
      <SnoozeDialog item={snoozing} onClose={() => setSnoozing(null)} />
    </section>
  );
}

/** Strip groups: what the admin has to do, by type. Stock lives in its own Journal card. */
const STRIP_GROUPS: {
  id: string;
  label: string;
  icon: typeof Wallet;
  kinds: JournalAlertItem["kind"][];
}[] = [
  { id: "payer", label: "À payer", icon: Receipt, kinds: BILL_KINDS },
  {
    id: "argent",
    label: "À encaisser",
    icon: Wallet,
    kinds: ["overtime_unpaid", "payment_remind_today", "payment_remind_tomorrow", "payment_remind_overdue"],
  },
  {
    id: "temps",
    label: "Temps",
    icon: AlarmClock,
    kinds: ["session_ending", "overstay", "tier_change_soon", "leaving_soon"],
  },
  { id: "abos", label: "Abonnements", icon: CreditCard, kinds: ["sub_expiring", "sub_today", "sub_expired"] },
  { id: "demain", label: "Demain", icon: CalendarClock, kinds: ["reservation_tomorrow"] },
];

type Level = "late" | "today" | "soon";

/** En retard / Aujourd'hui / 3 jours, per kind. */
const LEVEL: Record<JournalAlertItem["kind"], Level> = {
  overstay: "late",
  overtime_unpaid: "late",
  payment_remind_overdue: "late",
  sub_expired: "late",
  bill_late: "late",
  session_ending: "today",
  tier_change_soon: "today",
  leaving_soon: "today",
  sub_today: "today",
  payment_remind_today: "today",
  bill_today: "today",
  stock_out: "today",
  sub_expiring: "soon",
  payment_remind_tomorrow: "soon",
  reservation_tomorrow: "soon",
  bill_soon: "soon",
};

const LEVELS: { id: Level; label: string; dot: string }[] = [
  { id: "late", label: "En retard", dot: "bg-rose-500" },
  { id: "today", label: "Aujourd'hui", dot: "bg-violet-500" },
  { id: "soon", label: "3 jours", dot: "bg-slate-400" },
];

const ACTION_LABEL: Partial<Record<JournalAlertItem["kind"], string>> = {
  overtime_unpaid: "Encaisser",
  payment_remind_today: "Relancer",
  payment_remind_tomorrow: "Relancer",
  payment_remind_overdue: "Relancer",
  bill_late: "Payer",
  bill_today: "Payer",
  bill_soon: "Payer",
  overstay: "Voir",
};

const STRIP_PER_PAGE = 6;

function startOfDayIn(days: number) {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + days);
  return d.getTime();
}

const SNOOZE_CHOICES = [
  { label: "Demain", until: () => startOfDayIn(1) },
  { label: "Dans 3 j", until: () => startOfDayIn(3) },
  // Next Monday (a week later when today is Monday)
  { label: "Lundi", until: () => startOfDayIn(((8 - new Date().getDay()) % 7) || 7) },
];

function SnoozeDialog({ item, onClose }: { item: JournalAlertItem | null; onClose: () => void }) {
  const { snooze } = useJournalAlerts();
  return (
    <Dialog open={!!item} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="gap-0 overflow-hidden rounded-3xl p-0 sm:max-w-sm">
        <div className="bg-gradient-to-br from-indigo-600 to-violet-600 px-5 py-4 text-white">
          <p className="text-[11px] font-bold uppercase tracking-wide opacity-80">Reporter</p>
          <DialogTitle className="mt-1 text-lg font-extrabold">{item?.title}</DialogTitle>
          <p className="mt-1 truncate text-sm opacity-90">{item?.detail}</p>
        </div>
        <div className="grid grid-cols-3 gap-2 p-4">
          {SNOOZE_CHOICES.map((c) => (
            <Button
              key={c.label}
              variant="outline"
              className="h-14 rounded-2xl text-sm font-bold"
              onClick={() => {
                if (item) {
                  snooze(item.id, c.until());
                  toast.success(`${item.title} · reporté (${c.label.toLowerCase()})`);
                }
                onClose();
              }}
            >
              {c.label}
            </Button>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Journal « Rappels » band: late bar, levels, tabs by type, one action per card. */
/** Journal, computers: the reminders behind one button, in a side panel. */
export function JournalRappelsButton({ open, onOpenChange: setOpen }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { alerts } = useJournalAlertData();
  const count = alerts.filter((a) => a.kind !== "stock_out").length;
  if (!count && !open) return null;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex h-10 items-center gap-2 rounded-full bg-slate-700 pl-3.5 pr-1.5 text-sm font-extrabold text-white shadow-md transition-transform duration-200 animate-in fade-in-0 zoom-in-95 hover:-translate-y-0.5 motion-reduce:animate-none motion-reduce:transition-none max-sm:hidden"
      >
        <Bell className="h-4 w-4" />
        Rappels
        <span
          key={count}
          className="grid h-7 min-w-7 place-items-center rounded-full bg-white px-2 text-sm font-black tabular-nums text-slate-700 animate-in zoom-in-50 duration-300 motion-reduce:animate-none"
        >
          {count}
        </span>
      </button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="right" className="flex w-full flex-col gap-4 overflow-y-auto p-5 data-[state=open]:duration-300 sm:max-w-xl">
          <SheetTitle>Rappels · {count}</SheetTitle>
          {count ? (
            <JournalAlertStrip onLeave={() => setOpen(false)} />
          ) : (
            <p className="py-10 text-center text-sm font-semibold text-muted-foreground">Rien ici</p>
          )}
        </SheetContent>
      </Sheet>
    </>
  );
}

export function JournalAlertStrip({ onLeave }: { /** Called when an action leaves the list (side panel closes) */ onLeave?: () => void } = {}) {
  const { setOpen } = useJournalAlerts();
  const { alerts } = useJournalAlertData();
  const handleItem = useHandleAlertItem();
  const [tab, setTab] = useState("all");
  const [level, setLevel] = useState<Level | null>(null);
  const [page, setPage] = useState(1);
  const [phoneOpen, setPhoneOpen] = useState(false);
  const [paying, setPaying] = useState<DueBill | null>(null);
  const [snoozing, setSnoozing] = useState<JournalAlertItem | null>(null);

  const clientAlerts = useMemo(
    () =>
      alerts
        .filter((a) => a.kind !== "stock_out")
        .sort((a, b) => LEVELS.findIndex((l) => l.id === LEVEL[a.kind]) - LEVELS.findIndex((l) => l.id === LEVEL[b.kind])),
    [alerts],
  );
  if (!clientAlerts.length) return null;

  const act = (item: JournalAlertItem) => {
    if (item.bill) return setPaying(item.bill);
    onLeave?.();
    handleItem(item);
  };
  const inGroup = (id: string) =>
    id === "all"
      ? clientAlerts
      : clientAlerts.filter((a) => STRIP_GROUPS.find((g) => g.id === id)!.kinds.includes(a.kind));
  const tabs = [{ id: "all", label: "Tout", icon: Bell }, ...STRIP_GROUPS].filter(
    (g) => g.id === "all" || g.id === tab || inGroup(g.id).length
  );
  const filtered = inGroup(tab).filter((a) => !level || LEVEL[a.kind] === level);
  const lastPage = Math.max(1, Math.ceil(filtered.length / STRIP_PER_PAGE));
  const current = Math.min(page, lastPage);
  const shown = filtered.slice((current - 1) * STRIP_PER_PAGE, current * STRIP_PER_PAGE);
  const count = (l: Level) => clientAlerts.filter((a) => LEVEL[a.kind] === l).length;
  const pick = (fn: () => void) => {
    fn();
    setPage(1);
  };

  return (
    <section className="min-w-0 space-y-3 rounded-3xl border bg-card p-3 shadow-sm sm:p-4">
      <button
        type="button"
        aria-expanded={phoneOpen}
        onClick={() => setPhoneOpen((v) => !v)}
        className="flex w-full items-center gap-2 rounded-2xl bg-gradient-to-br from-indigo-600 to-violet-600 px-4 py-2.5 text-left text-sm font-bold text-white md:hidden"
      >
        <Bell className="h-4 w-4" />
        Rappels · {clientAlerts.length}
        <ChevronDown className={cn("ml-auto h-4 w-4 transition-transform duration-200 motion-reduce:transition-none", phoneOpen && "rotate-180")} />
      </button>

      <div className={cn("space-y-3", !phoneOpen && "hidden md:block", phoneOpen && "animate-in fade-in-0 slide-in-from-top-1 duration-200 motion-reduce:animate-none")}>
        <div className="flex flex-wrap items-center gap-1.5">
          {LEVELS.map((l) => (
            <button
              key={l.id}
              type="button"
              aria-pressed={level === l.id}
              onClick={() => pick(() => setLevel(level === l.id ? null : l.id))}
              className={cn(
                "flex min-h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-bold transition-colors duration-200",
                level === l.id ? "border-transparent bg-foreground text-background" : "text-muted-foreground hover:border-primary/40"
              )}
            >
              <span className={cn("h-2 w-2 rounded-full", l.dot)} />
              {l.label}
              <span className="tabular-nums">{count(l.id)}</span>
            </button>
          ))}
          <Button type="button" variant="ghost" size="sm" className="ml-auto h-8 gap-1 text-primary" onClick={() => {
              onLeave?.();
              setOpen(true);
            }}>
            Tout voir
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>

        <div className={cn("-mx-1 flex gap-1.5 px-1 pb-1", onLeave ? "flex-wrap" : "overflow-x-auto [scrollbar-width:none]")}>
          {tabs.map((g) => {
            const on = tab === g.id;
            const Icon = g.icon;
            const items = inGroup(g.id);
            const late = items.some((a) => LEVEL[a.kind] === "late");
            return (
              <button
                key={g.id}
                type="button"
                aria-pressed={on}
                onClick={() => pick(() => setTab(g.id))}
                className={cn(
                  "flex min-h-9 shrink-0 items-center gap-1.5 rounded-xl px-3 text-xs font-semibold transition-colors duration-200",
                  on ? "bg-indigo-50 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-200" : "text-muted-foreground hover:bg-muted/60"
                )}
              >
                <Icon className="h-3.5 w-3.5" />
                {g.label}
                <span className={cn("rounded-full px-1.5 text-[11px] font-bold tabular-nums", late ? "bg-rose-600 text-white" : "bg-muted")}>
                  {items.length}
                </span>
              </button>
            );
          })}
        </div>

        {shown.length ? (
          <ul key={`${tab}-${level}-${current}`} className="grid grid-cols-[repeat(auto-fill,minmax(210px,1fr))] gap-2">
            {shown.map((item, i) => {
              const late = LEVEL[item.kind] === "late";
              return (
                <li
                  key={item.id}
                  style={{ animationDelay: `${i * 30}ms` }}
                  className={cn(
                    "flex flex-col gap-2 rounded-2xl border p-3 animate-in fade-in-0 slide-in-from-top-1 fill-mode-both duration-200 motion-reduce:animate-none",
                    late && "border-rose-200 bg-rose-50/60 dark:border-rose-900 dark:bg-rose-950/40"
                  )}
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className={cn("grid h-9 w-9 shrink-0 place-items-center rounded-xl", late ? "bg-rose-100 dark:bg-rose-900/60" : "bg-indigo-50 dark:bg-indigo-950")}>
                      <AlertIcon kind={item.kind} />
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-bold">{item.title}</p>
                      <p className={cn("truncate text-xs", late ? "font-semibold text-rose-700 dark:text-rose-300" : "text-muted-foreground")}>
                        {item.detail}
                      </p>
                    </div>
                  </div>
                  <div className="mt-auto flex gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      className={cn(
                        "h-9 flex-1 rounded-full font-bold text-white",
                        late ? "bg-rose-600 hover:bg-rose-700" : "bg-gradient-to-br from-indigo-600 to-violet-600 hover:opacity-90"
                      )}
                      onClick={() => act(item)}
                    >
                      {ACTION_LABEL[item.kind] ?? "Voir"}
                    </Button>
                    <Button
                      type="button"
                      size="icon"
                      variant="secondary"
                      className="h-9 w-9 rounded-full"
                      aria-label="Reporter"
                      title="Reporter"
                      onClick={() => setSnoozing(item)}
                    >
                      <MoreHorizontal className="h-4 w-4" />
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="py-4 text-center text-sm font-semibold text-muted-foreground">Rien ici</p>
        )}

        {lastPage > 1 ? (
          <div className="flex items-center justify-center gap-2 text-xs text-muted-foreground tabular-nums">
            <Button variant="secondary" size="icon" className="h-8 w-8 rounded-full" disabled={current <= 1} onClick={() => setPage(current - 1)} aria-label="Page précédente">
              <ChevronLeft className="h-4 w-4" />
            </Button>
            {current} / {lastPage}
            <Button variant="secondary" size="icon" className="h-8 w-8 rounded-full" disabled={current >= lastPage} onClick={() => setPage(current + 1)} aria-label="Page suivante">
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        ) : null}
      </div>

      {paying ? (
        <PayChargeDialog open onOpenChange={(o) => !o && setPaying(null)} charge={paying} monthKey={paying.forMonth} />
      ) : null}
      <SnoozeDialog item={snoozing} onClose={() => setSnoozing(null)} />
    </section>
  );
}

function JournalAlertsDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  const [tab, setTab] = useState("all");
  const { alerts, counts } = useJournalAlertData();
  const handleItem = useHandleAlertItem();

  const filtered = useMemo(() => {
    if (tab === "session") {
      return alerts.filter((a) =>
        SESSION_KINDS.includes(a.kind),
      );
    }
    if (tab === "sub") {
      return alerts.filter((a) =>
        ["sub_expiring", "sub_today", "sub_expired"].includes(a.kind),
      );
    }
    if (tab === "relance") {
      return alerts.filter((a) =>
        [
          "payment_remind_today",
          "payment_remind_tomorrow",
          "payment_remind_overdue",
        ].includes(a.kind),
      );
    }
    if (tab === "tomorrow") {
      return alerts.filter((a) => a.kind === "reservation_tomorrow");
    }
    return alerts;
  }, [alerts, tab]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent phoneSheet className="flex max-h-[85vh] max-w-lg flex-col gap-0 overflow-hidden p-0">
        <DialogHeader className="border-b px-5 py-4">
          <DialogTitle className="flex items-center gap-2">
            <Bell className="h-5 w-5" />
            Centre d&apos;alertes
            {counts.total > 0 ? (
              <Badge variant="secondary">{counts.total}</Badge>
            ) : null}
          </DialogTitle>
        </DialogHeader>

        <Tabs
          value={tab}
          onValueChange={setTab}
          className="flex min-h-0 flex-1 flex-col"
        >
          <TabsList className="mx-4 mt-3 grid w-auto grid-cols-5">
            <TabsTrigger value="all" className="text-xs">
              Tout {counts.total || ""}
            </TabsTrigger>
            <TabsTrigger value="session" className="text-xs">
              Sessions {counts.session || ""}
            </TabsTrigger>
            <TabsTrigger value="sub" className="text-xs">
              Abos {counts.sub || ""}
            </TabsTrigger>
            <TabsTrigger value="relance" className="text-xs">
              Relance {counts.relance || ""}
            </TabsTrigger>
            <TabsTrigger value="tomorrow" className="text-xs">
              Demain {counts.tomorrow || ""}
            </TabsTrigger>
          </TabsList>

          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
            {!filtered.length ? (
              <p className="py-8 text-center text-sm text-muted-foreground">
                Aucune alerte pour ce filtre.
              </p>
            ) : (
              <ul className="space-y-2">
                {filtered.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => handleItem(item)}
                      className={cn(
                        "flex w-full items-start gap-3 rounded-lg border px-3 py-2.5 text-left text-sm transition-colors hover:bg-muted/50",
                        item.severity === "urgent" &&
                          "border-rose-200 bg-rose-50/50",
                        item.severity === "warning" &&
                          "border-amber-200 bg-amber-50/50",
                      )}
                    >
                      <span className="mt-0.5 shrink-0">
                        <AlertIcon kind={item.kind} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-1.5">
                          <span className="font-medium">{item.title}</span>
                          <Badge variant="outline" className="h-5 text-[10px]">
                            {KIND_LABEL[item.kind]}
                          </Badge>
                        </span>
                        <span className="mt-0.5 block text-xs text-muted-foreground">
                          {item.detail}
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Tabs>

        <div className="flex flex-wrap gap-2 border-t px-4 py-3">
          <Button variant="outline" size="sm" asChild>
            <Link href="/abonnements?filter=remind">À relancer</Link>
          </Button>
          <Button variant="outline" size="sm" asChild>
            <Link href="/impayes">Impayés</Link>
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => onOpenChange(false)}
          >
            Fermer
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
