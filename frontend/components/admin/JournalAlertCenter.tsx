"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { format } from "date-fns";
import { fr } from "date-fns/locale";
import {
  AlarmClock,
  Bell,
  CalendarClock,
  ChevronRight,
  CreditCard,
  PackageX,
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
    | "stock_out";
  title: string;
  detail: string;
  severity: "urgent" | "warning" | "info";
  journalId?: string;
  memberId?: string;
  abonnementId?: string;
};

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
};

function useJournalAlertData() {
  const { data } = useJournalAlerts();

  const alerts = useMemo(() => {
    if (!data) return [];
    return buildJournalAlerts(data);
  }, [data]);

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
          <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-600 px-1 text-[10px] font-bold text-white">
            {counts.total > 9 ? "9+" : counts.total}
          </span>
        ) : null}
      </Button>
      <JournalAlertsDialog open={open} onOpenChange={setOpen} />
    </>
  );
}

/** Strip groups: what the admin has to do, by type. Stock lives in its own Journal card. */
const STRIP_GROUPS: {
  id: string;
  label: string;
  icon: typeof Wallet;
  kinds: JournalAlertItem["kind"][];
}[] = [
  {
    id: "argent",
    label: "Argent",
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

const ACTION_LABEL: Partial<Record<JournalAlertItem["kind"], string>> = {
  overtime_unpaid: "Encaisser",
  payment_remind_today: "Relancer",
  payment_remind_tomorrow: "Relancer",
  payment_remind_overdue: "Relancer",
  overstay: "Voir",
};

const STRIP_MAX = 6;

/** Journal strip: client alerts by type (tabs), each with its action button. */
export function JournalAlertStrip() {
  const { setOpen } = useJournalAlerts();
  const { alerts } = useJournalAlertData();
  const handleItem = useHandleAlertItem();
  const [tab, setTab] = useState("all");

  const clientAlerts = useMemo(() => alerts.filter((a) => a.kind !== "stock_out"), [alerts]);
  if (!clientAlerts.length) return null;

  const inGroup = (id: string) =>
    id === "all"
      ? clientAlerts
      : clientAlerts.filter((a) => STRIP_GROUPS.find((g) => g.id === id)!.kinds.includes(a.kind));
  const shown = inGroup(tab);
  const tabs = [{ id: "all", label: "Tout", icon: Bell }, ...STRIP_GROUPS].filter(
    (g) => g.id === "all" || g.id === tab || inGroup(g.id).length
  );

  return (
    <section className="min-w-0 rounded-xl border bg-card p-4 shadow-sm">
      <div className="flex items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-sm font-bold">
          <Bell className="h-4 w-4 text-amber-500" />
          À faire maintenant
        </p>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-8 gap-1 text-primary"
          onClick={() => setOpen(true)}
        >
          Tout voir
          <ChevronRight className="h-4 w-4" />
        </Button>
      </div>
      <div className="-mx-1 mt-2 flex gap-1.5 overflow-x-auto px-1 pb-1 [scrollbar-width:none]">
        {tabs.map((g) => {
          const on = tab === g.id;
          const Icon = g.icon;
          return (
            <button
              key={g.id}
              type="button"
              aria-pressed={on}
              onClick={() => setTab(g.id)}
              className={cn(
                "flex min-h-9 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition-colors duration-200",
                on ? "border-primary bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:border-primary/40"
              )}
            >
              <Icon className="h-3.5 w-3.5" />
              {g.label}
              <span className="tabular-nums opacity-70">{inGroup(g.id).length}</span>
            </button>
          );
        })}
      </div>
      <ul key={tab} className="mt-2 space-y-1.5">
        {shown.slice(0, STRIP_MAX).map((item, i) => (
          <li
            key={item.id}
            style={{ animationDelay: `${i * 30}ms` }}
            className="animate-in fade-in-0 slide-in-from-top-1 fill-mode-both duration-200 motion-reduce:animate-none"
          >
            <div
              className={cn(
                "flex items-center gap-3 rounded-lg border border-l-4 px-3 py-1.5",
                item.severity === "urgent"
                  ? "border-l-rose-500"
                  : item.severity === "warning"
                    ? "border-l-amber-400"
                    : "border-l-sky-400"
              )}
            >
              <AlertIcon kind={item.kind} />
              <p className="min-w-0 flex-1 truncate text-sm">
                <span className="font-semibold">{item.title}</span>{" "}
                <span className="text-muted-foreground">· {item.detail}</span>
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 shrink-0 px-3 text-xs"
                onClick={() => handleItem(item)}
              >
                {ACTION_LABEL[item.kind] ?? "Voir"}
              </Button>
            </div>
          </li>
        ))}
      </ul>
      {shown.length > STRIP_MAX ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="mt-2 w-full text-center text-xs text-muted-foreground hover:text-foreground"
        >
          +{shown.length - STRIP_MAX} autres · Tout voir
        </button>
      ) : null}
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
      <DialogContent className="flex max-h-[85vh] max-w-lg flex-col gap-0 overflow-hidden p-0">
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
