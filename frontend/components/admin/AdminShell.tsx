"use client";

import Link from "next/link";
import {
  LogOut,
  Menu,
} from "lucide-react";
import { StaffShiftClock } from "@/components/admin/StaffShiftClock";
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
import { AdminOffline } from "@/components/admin/AdminOffline";
import { AdminAlerts } from "@/components/admin/AdminAlerts";
import { disableAdminPush } from "@/lib/admin-alerts";
import { JournalAlertNavBell } from "@/components/admin/JournalAlertCenter";
import { SeatOccupancyBoard } from "@/components/admin/SeatOccupancyBoard";
import { JournalAlertsProvider } from "@/lib/journal-alerts-context";
import { RefreshButton } from "@/components/RefreshButton";
import { useNavItems } from "@/components/admin/admin-nav";
import { PhoneTabBar, PhoneTopBar, type BellRequests } from "@/components/admin/PhoneBars";
import { useEffect, useRef, useState, type ReactNode } from "react";

function NavLinks({ onNavigate }: { onNavigate?: () => void }) {
  const items = useNavItems();
  const nav = useRef<HTMLElement>(null);
  const current = items.find((i) => i.active)?.href;
  // On a short screen the menu scrolls: the open page is always in view in it
  useEffect(() => {
    nav.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: "nearest" });
  }, [current]);
  return (
    <nav ref={nav} className="flex flex-col gap-1 p-3 md:[@media(max-height:980px)]:gap-0">
      {items.map((item) => {
        const { active } = item;
        const Icon = item.icon;
        return (
          <Link
            key={item.href}
            href={item.href}
            onClick={onNavigate}
            aria-current={active ? "page" : undefined}
            className={cn(
              "flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors md:[@media(max-height:980px)]:py-1.5",
              active
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:bg-accent hover:text-accent-foreground"
            )}
          >
            <Icon className="h-4 w-4" />
            {item.label}
            {item.newClients ? (
              <span className="nc-badge ml-auto rounded-full px-1.5 text-[10px] font-bold text-white">
                {item.newClients} nouveau{item.newClients > 1 ? "x" : ""}
              </span>
            ) : null}
            {item.badge ? (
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
                {item.badge}
              </span>
            ) : null}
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
  /** Phones: the one bell asks these windows to open (their own buttons are hidden) */
  const [ask, setAsk] = useState<BellRequests>({ visits: 0, orders: 0, messages: 0, sound: 0 });
  const brand = organization?.name || "Co-Admin";

  const signOut = () => {
    void disableAdminPush();
    logout();
  };

  return (
    <JournalAlertsProvider>
    <div className="admin-shell flex min-h-screen bg-background">
      {/* Stays in place at the height of the screen: only the page scrolls. A long menu scrolls inside. */}
      <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 self-start border-r bg-card md:flex md:flex-col">
        <div className="flex h-14 shrink-0 items-center border-b px-4">
          <span className="truncate text-sm font-bold tracking-wide text-primary">
            {brand}
          </span>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          <NavLinks />
        </div>
        <div className="shrink-0 border-t p-3">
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
            onClick={signOut}
          >
            <LogOut className="h-4 w-4" />
            Déconnexion
          </Button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <PhoneTopBar
          brand={brand}
          onAsk={(key) => setAsk((a) => ({ ...a, [key]: a[key] + 1 }))}
          onLogout={signOut}
        >
          {isStaff ? <StaffShiftClock /> : null}
        </PhoneTopBar>
        {/* Phones: still mounted (live windows, sounds) but unseen; small menus open under the phone bell */}
        <header className="z-30 flex items-center max-sm:invisible max-sm:fixed max-sm:right-3 max-sm:top-3 max-sm:h-11 sm:sticky sm:top-0 sm:h-14 sm:gap-3 sm:border-b sm:bg-card/95 sm:px-4 sm:backdrop-blur max-sm:[&>*]:absolute max-sm:[&>*]:right-0">
          <Sheet open={open} onOpenChange={setOpen}>
            <SheetTrigger asChild>
              <Button variant="ghost" size="icon" className="max-sm:hidden md:hidden">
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
          {isStaff ? (
            <div className="contents max-sm:hidden">
              <StaffShiftClock />
            </div>
          ) : null}
          {/* Phones: refresh is in the menu, the plan in the Journal's top card */}
          <div className="contents max-sm:hidden">
            <RefreshButton />
          </div>
          {journalOps || can("reservations", "read") ? (
            <AdminAlerts
              journal={journalOps}
              reservations={can("reservations", "read")}
              openRequest={ask.sound}
            />
          ) : null}
          {journalOps ? (
            <>
              <div className="contents max-sm:hidden">
                <SeatOccupancyBoard variant="icon" />
              </div>
              <JournalAlertNavBell />
              <StaffInboxBell openRequest={ask.messages} />
              <ProductOrderBell openRequest={ask.orders} />
            </>
          ) : null}
          {can("reservations", "read") ? <BookingRequestBell /> : null}
          {journalOps ? (
            <>
              <VisitRequestBell openRequest={ask.visits} />
              <CheckoutNotify />
              <NewClientPopup />
            </>
          ) : null}
        </header>
        <AdminOffline />
        {/* Phones: the page title is in the top bar */}
        <main className={cn("flex-1 p-4 md:p-6 max-sm:pt-2 max-sm:[&_h1]:sr-only", journalOps && "max-sm:pb-32")}>{children}</main>
        {journalOps ? <PhoneTabBar /> : null}
      </div>
    </div>
    </JournalAlertsProvider>
  );
}
