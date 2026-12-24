"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import {
  LayoutDashboard,
  ClipboardList,
  Users,
  UsersRound,
  Tags,
  CreditCard,
  Building2,
  Package,
  Banknote,
  Calendar,
  Coffee,
  LogOut,
  Menu,
  Globe2,
  Wallet,
  Megaphone,
  Brain,
  BadgePercent,
  UserCog,
  History,
  GraduationCap,
  Bell,
  MoreHorizontal,
} from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { membersApi, outreachApi, staffApi } from "@/lib/api/resources";
import { StaffShiftClock } from "@/components/admin/StaffShiftClock";
import { queryKeys } from "@/lib/query-client";
import { useStaffAccess } from "@/lib/staff-access";
import { cn } from "@/lib/utils";
import { useAuth } from "@/lib/auth/AuthContext";
import { useAdminOrg } from "@/lib/admin-org-context";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTrigger } from "@/components/ui/sheet";
import { VisitRequestBell } from "@/components/admin/VisitRequestBell";
import { NewClientPopup } from "@/components/admin/NewClientPopup";
import { ProductOrderBell } from "@/components/admin/ProductOrderBell";
import { StaffInboxBell } from "@/components/admin/StaffInboxBell";
import { BookingRequestBell } from "@/components/admin/BookingRequestBell";
import { CheckoutNotify } from "@/components/admin/CheckoutNotify";
import { AdminAlerts } from "@/components/admin/AdminAlerts";
import { disableAdminPush } from "@/lib/admin-alerts";
import { JournalAlertNavBell, useDueBills } from "@/components/admin/JournalAlertCenter";
import { SeatOccupancyBoard } from "@/components/admin/SeatOccupancyBoard";
import { JournalAlertsProvider } from "@/lib/journal-alerts-context";
import { RefreshButton } from "@/components/RefreshButton";
import { useState, type ReactNode } from "react";

const NAV = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { href: "/journal", label: "Journal", icon: ClipboardList },
  { href: "/relances", label: "Relances", icon: Megaphone },
  { href: "/directeur", label: "Directeur", icon: Brain },
  { href: "/promotions", label: "Promotions", icon: BadgePercent },
  { href: "/impayes", label: "Impayés", icon: Wallet },
  { href: "/reservations", label: "Réservations", icon: Calendar },
  { href: "/abonnements", label: "Abonnements", icon: CreditCard },
  { href: "/finance", label: "Finance", icon: Banknote },
  { href: "/members", label: "Members", icon: Users },
  { href: "/members?tab=groups", label: "Groupes", icon: UsersRound },
  { href: "/tarifs", label: "Services", icon: Tags },
  { href: "/facility", label: "Facility / Map", icon: Building2 },
  { href: "/events", label: "Événements", icon: Calendar },
  { href: "/learn-share", label: "Learn & Share", icon: GraduationCap },
  { href: "/commandes", label: "Commandes", icon: Coffee },
  { href: "/products", label: "Products", icon: Package },
];

export function NavLinks({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { isSuperAdmin, organizationId } = useAdminOrg();
  const { isStaff, canOpen } = useStaffAccess();
  const groupsTab = searchParams.get("tab") === "groups";
  const { data: outreach } = useQuery({
    queryKey: ["outreach"],
    queryFn: () => outreachApi.list(),
    staleTime: 5 * 60_000,
    refetchInterval: 15 * 60_000,
    enabled: !isStaff,
  });
  const { data: staffSummary } = useQuery({
    queryKey: ["staff-actions-summary", organizationId],
    queryFn: () => staffApi.summary(),
    enabled: !isStaff && !!organizationId,
    refetchInterval: 60_000,
  });
  const { data: memberStats } = useQuery({
    queryKey: queryKeys.membersStats,
    queryFn: () => membersApi.stats(),
    enabled: canOpen("/members"),
    refetchInterval: 5 * 60_000,
  });
  const newClients = memberStats?.newToday ?? 0;
  const billsNow = useDueBills().filter((b) => b.days <= 0).length;
  const badges: Record<string, number> = {
    "/journal": billsNow,
    "/relances": outreach?.todo.length ?? 0,
    "/activite": staffSummary?.pending ?? 0,
  };
  const items = [
    ...NAV.filter((item) => canOpen(item.href.split("?")[0])),
    ...(isStaff
      ? []
      : [
          { href: "/equipe", label: "Équipe", icon: UserCog },
          { href: "/activite", label: "Activité staff", icon: History },
        ]),
    ...(isSuperAdmin
      ? [
          {
            href: "/platform/organizations",
            label: "Organisations",
            icon: Globe2,
          },
        ]
      : []),
  ];
  return (
    <nav className="flex flex-col gap-1 p-3">
      {items.map((item) => {
        const [path] = item.href.split("?");
        const isGroupsLink = item.href.includes("tab=groups");
        const onMembers =
          pathname === "/members" || pathname.startsWith("/members/");
        const active = isGroupsLink
          ? onMembers && groupsTab
          : item.href === "/members"
            ? onMembers && !groupsTab
            : pathname === path || pathname.startsWith(`${path}/`);
        const Icon = item.icon;
        return (
          <Link
            key={item.href}
            href={item.href}
            onClick={onNavigate}
            className={cn(
              "flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors",
              active
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:bg-accent hover:text-accent-foreground"
            )}
          >
            <Icon className="h-4 w-4" />
            {item.label}
            {item.href === "/members" && newClients ? (
              <span className="nc-badge ml-auto rounded-full px-1.5 text-[10px] font-bold text-white">
                {newClients} nouveau{newClients > 1 ? "x" : ""}
              </span>
            ) : null}
            {badges[item.href] ? (
              <span
                className={cn(
                  "ml-auto rounded-full px-1.5 text-[11px] font-semibold tabular-nums",
                  active
                    ? "bg-primary-foreground/20"
                    : item.href === "/journal"
                      ? "bg-rose-600 text-white"
                      : "bg-amber-100 text-amber-800",
                )}
              >
                {badges[item.href]}
              </span>
            ) : null}
          </Link>
        );
      })}
    </nav>
  );
}

/** Phone tabs (< sm): Journal, Café, Caisse, Alertes and Plus are views of /journal (?tab=). */
export const PHONE_TABS = [
  { id: "journal", label: "Journal", icon: ClipboardList },
  { id: "cafe", label: "Café", icon: Coffee },
  { id: "caisse", label: "Caisse", icon: Banknote },
  { id: "alertes", label: "Alertes", icon: Bell },
  { id: "plus", label: "Plus", icon: MoreHorizontal },
] as const;
export type PhoneTab = (typeof PHONE_TABS)[number]["id"];

function PhoneTabBar() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const onJournal = pathname === "/journal";
  const current = onJournal ? searchParams.get("tab") || "journal" : null;
  const date = onJournal ? searchParams.get("date") : null;
  const hrefOf = (tab: string) => {
    const q = new URLSearchParams();
    if (tab !== "journal") q.set("tab", tab);
    if (date) q.set("date", date);
    const qs = q.toString();
    return qs ? `/journal?${qs}` : "/journal";
  };
  return (
    <nav className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t bg-card/95 pb-[env(safe-area-inset-bottom)] backdrop-blur sm:hidden">
      {PHONE_TABS.map((t) => {
        const on = current === t.id;
        const Icon = t.icon;
        return (
          <Link
            key={t.id}
            href={hrefOf(t.id)}
            replace={onJournal}
            scroll
            className={cn(
              "flex h-16 flex-col items-center justify-center gap-1 text-[11px] font-bold transition-colors duration-200",
              on ? "text-indigo-600 dark:text-indigo-400" : "text-muted-foreground"
            )}
          >
            <Icon
              className={cn(
                "h-6 w-6 transition-transform duration-200 motion-reduce:transition-none",
                on && "-translate-y-0.5 scale-110"
              )}
            />
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}

export function AdminShell({ children }: { children: ReactNode }) {
  const { user, logout } = useAuth();
  const { isStaff, can } = useStaffAccess();
  const journalOps = can("journal", "read");
  const { organization, organizations, organizationId, setOrganizationId } =
    useAdminOrg();
  const [open, setOpen] = useState(false);
  const brand = organization?.name || "Co-Admin";

  return (
    <JournalAlertsProvider>
    <div className="flex min-h-screen bg-background">
      <aside className="hidden w-60 shrink-0 border-r bg-card md:flex md:flex-col">
        <div className="flex h-14 items-center border-b px-4">
          <span className="truncate text-sm font-bold tracking-wide text-primary">
            {brand}
          </span>
        </div>
        <div className="flex-1 overflow-y-auto">
          <NavLinks />
        </div>
        <div className="border-t p-3">
          {organizations.length > 1 ? (
            <select
              className="mb-2 w-full rounded-md border bg-background px-2 py-1.5 text-xs"
              value={organizationId || ""}
              onChange={(e) => setOrganizationId(e.target.value || null)}
            >
              {organizations.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          ) : null}
          <p className="truncate px-2 text-xs text-muted-foreground">
            {user?.fullname || user?.email}
            {isStaff ? " · Employé" : ""}
          </p>
          <Button
            variant="ghost"
            size="sm"
            className="mt-1 w-full justify-start gap-2"
            onClick={() => {
              void disableAdminPush();
              logout();
            }}
          >
            <LogOut className="h-4 w-4" />
            Déconnexion
          </Button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b bg-card/95 px-4 backdrop-blur">
          <Sheet open={open} onOpenChange={setOpen}>
            <SheetTrigger asChild>
              <Button variant="ghost" size="icon" className={cn("md:hidden", journalOps && "max-sm:hidden")}>
                <Menu className="h-5 w-5" />
              </Button>
            </SheetTrigger>
            <SheetContent side="left" className="w-64 p-0">
              <div className="flex h-14 items-center border-b px-4 font-bold text-primary">
                {brand}
              </div>
              <NavLinks onNavigate={() => setOpen(false)} />
            </SheetContent>
          </Sheet>
          {/* The Journal puts its date here on wide screens (JournalClient, portal) */}
          <div id="admin-header-slot" className="flex min-w-0 items-center gap-2 empty:hidden max-xl:hidden" />
          <div className="flex-1" />
          {isStaff ? <StaffShiftClock /> : null}
          {/* Phones with the Journal: refresh is in Plus, the plan in the Journal's top card */}
          <div className={cn("contents", journalOps && "max-sm:hidden")}>
            <RefreshButton />
          </div>
          {journalOps || can("reservations", "read") ? (
            <AdminAlerts
              journal={journalOps}
              reservations={can("reservations", "read")}
            />
          ) : null}
          {journalOps ? (
            <>
              <div className="contents max-sm:hidden">
                <SeatOccupancyBoard variant="icon" />
              </div>
              <JournalAlertNavBell />
              <StaffInboxBell />
              <ProductOrderBell />
            </>
          ) : null}
          {can("reservations", "read") ? <BookingRequestBell /> : null}
          {journalOps ? (
            <>
              <VisitRequestBell />
              <CheckoutNotify />
              <NewClientPopup />
            </>
          ) : null}
        </header>
        <main className={cn("flex-1 p-4 md:p-6", journalOps && "max-sm:pb-24")}>{children}</main>
        {journalOps ? <PhoneTabBar /> : null}
      </div>
    </div>
    </JournalAlertsProvider>
  );
}
