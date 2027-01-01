"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { format, parseISO } from "date-fns";
import { fr } from "date-fns/locale";
import {
  Banknote,
  Bell,
  CalendarClock,
  ChevronRight,
  ClipboardList,
  Coffee,
  DoorOpen,
  LayoutGrid,
  LogOut,
  MessageSquare,
  Moon,
  Plus,
  Receipt,
  RefreshCw,
  UserPlus,
  Volume2,
  type LucideIcon,
  QrCode,
  ScanLine,
} from "lucide-react";
import { useJournalAlertData } from "@/components/admin/JournalAlertCenter";
import { useNavItems, type PhoneTab } from "@/components/admin/admin-nav";
import { PhoneScreen } from "@/components/admin/PhoneScreen";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { useAdminOrg } from "@/lib/admin-org-context";
import { bookingRequestsApi, mobileApi, visitRequestsApi } from "@/lib/api/resources";
import { queryKeys } from "@/lib/query-client";
import { useStaffAccess } from "@/lib/staff-access";
import { cn } from "@/lib/utils";

/** Windows of the top bar that the phone bell can open. */
export type BellRequests = Record<"visits" | "orders" | "messages" | "sound", number>;

const SHEET = "rounded-t-[28px] border-0 px-4 pb-[calc(1.25rem+env(safe-area-inset-bottom))] pt-5";
const ROW =
  "flex min-h-[60px] w-full items-center gap-3 border-b text-left font-bold transition-colors duration-150 last:border-0 active:bg-muted/60";
const COUNT = "min-w-[22px] rounded-full bg-rose-600 px-1.5 text-center text-xs font-extrabold leading-[22px] text-white";

/** What waits, from the same cached lists as the computer bells (they do the refreshing). */
function useWaiting() {
  const { can } = useStaffAccess();
  const { organizationId } = useAdminOrg();
  const journal = can("journal", "read");
  const resa = can("reservations", "read");
  const { data: bookings = [] } = useQuery({
    queryKey: queryKeys.bookingRequestsPending,
    queryFn: () => bookingRequestsApi.pending(),
    enabled: resa,
  });
  const { data: orders = [] } = useQuery({
    queryKey: queryKeys.productOrdersPending,
    queryFn: () => mobileApi.pendingOrders(),
    enabled: journal,
  });
  const { data: visits = [] } = useQuery({
    queryKey: queryKeys.visitRequestsPending,
    queryFn: () => visitRequestsApi.pending(),
    enabled: journal,
  });
  const { data: arrivals = [] } = useQuery({
    queryKey: queryKeys.visitArrivals,
    queryFn: () => visitRequestsApi.arrivals(),
    enabled: journal,
  });
  const { data: inbox = [] } = useQuery({
    queryKey: ["staff-inbox", organizationId],
    queryFn: () => mobileApi.staffInbox({ organizationId }),
    enabled: journal,
  });
  const { counts } = useJournalAlertData();
  return {
    journal,
    resa,
    bookings: bookings.length,
    orders: orders.length,
    visits: visits.length + arrivals.length,
    messages: inbox.filter((m) => m.unread).length,
    reminders: journal ? counts.total : 0,
  };
}

const TAB_TITLE: Record<PhoneTab, string> = {
  journal: "Journal",
  cafe: "Café",
  caisse: "Caisse",
  alertes: "Rappels",
  plus: "Actions du jour",
};

function RowIcon({ icon: Icon }: { icon: LucideIcon }) {
  return (
    <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-indigo-50 text-indigo-600 dark:bg-indigo-950 dark:text-indigo-300">
      <Icon className="h-5 w-5" />
    </span>
  );
}

/** Phones (< sm): menu, page title, one bell. Shrinks once the page scrolls. */
export function PhoneTopBar({
  brand,
  onAsk,
  onLogout,
  children,
}: {
  brand: string;
  onAsk: (key: keyof BellRequests) => void;
  onLogout: () => void;
  children?: ReactNode;
}) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const items = useNavItems();
  const waiting = useWaiting();
  const [small, setSmall] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [bellOpen, setBellOpen] = useState(false);
  /** Opened once the bell's sheet is gone: two windows at once would block the taps */
  const next = useRef<keyof BellRequests | null>(null);

  useEffect(() => {
    const onScroll = () => setSmall(window.scrollY > 14);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  const onJournal = pathname === "/journal";
  const tab = (searchParams.get("tab") || "journal") as PhoneTab;
  const page = items.find((i) => i.active);
  const title = onJournal ? (TAB_TITLE[tab] ?? "Journal") : page ? labelOf(page) : brand;
  const date = searchParams.get("date");
  const sub = onJournal
    ? format(date ? parseISO(date) : new Date(), "EEEE d MMMM", { locale: fr })
    : pathname === "/reservations"
      ? waiting.bookings
        ? `${waiting.bookings} à valider`
        : "Tout est validé"
      : brand;

  const rows = [
    {
      key: "resa",
      icon: CalendarClock,
      label: "Réservations",
      count: waiting.bookings,
      show: waiting.resa,
      href: "/reservations",
    },
    {
      key: "visits",
      icon: DoorOpen,
      label: "Demandes d’entrée",
      count: waiting.visits,
      show: waiting.journal,
      ask: "visits" as const,
    },
    {
      key: "orders",
      icon: Coffee,
      label: "Commandes café",
      count: waiting.orders,
      show: waiting.journal,
      ask: "orders" as const,
    },
    {
      key: "messages",
      icon: MessageSquare,
      label: "Messages",
      count: waiting.messages,
      show: waiting.journal,
      ask: "messages" as const,
    },
    {
      key: "reminders",
      icon: Bell,
      label: "Rappels",
      count: waiting.reminders,
      show: waiting.journal,
      href: "/journal?tab=alertes",
    },
  ].filter((r) => r.show);
  const total = rows.reduce((n, r) => n + r.count, 0);

  return (
    <div className="pointer-events-none sticky top-0 z-30 h-[calc(76px+env(safe-area-inset-top))] sm:hidden">
      <div
        className={cn(
          "pointer-events-auto flex items-center gap-3 bg-background/85 px-3.5 pt-[env(safe-area-inset-top)] backdrop-blur-xl transition-[height,box-shadow] duration-[250ms] ease-out motion-reduce:transition-none",
          small
            ? "h-[calc(58px+env(safe-area-inset-top))] shadow-[0_1px_0_rgba(15,23,42,0.08)]"
            : "h-[calc(76px+env(safe-area-inset-top))]",
        )}
      >
        <button
          type="button"
          aria-label="Menu"
          onClick={() => setMenuOpen(true)}
          className={cn(
            "grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-indigo-600 to-violet-600 text-white transition-transform duration-200 active:scale-90 motion-reduce:transition-none",
            small && "scale-90",
          )}
        >
          <LayoutGrid className="h-5 w-5" />
        </button>
        <div className="min-w-0 flex-1">
          <p
            className={cn(
              "truncate font-extrabold leading-tight tracking-tight transition-[font-size] duration-[250ms] motion-reduce:transition-none",
              small ? "text-lg" : "text-[23px]",
            )}
          >
            {title}
          </p>
          <p
            className={cn(
              "truncate text-[13px] font-semibold leading-5 text-muted-foreground transition-[max-height,opacity] duration-[250ms] first-letter:uppercase motion-reduce:transition-none",
              small ? "max-h-0 opacity-0" : "max-h-5",
            )}
          >
            {sub}
          </p>
        </div>
        {children}
        {/* A page can put its own button here (Réservations: settings) */}
        <div id="phone-header-slot" className="contents" />
        <button
          type="button"
          aria-label={total ? `Alertes, ${total} en attente` : "Alertes"}
          onClick={() => setBellOpen(true)}
          className="relative grid h-11 w-11 shrink-0 place-items-center rounded-full bg-card shadow-sm transition-transform duration-150 active:scale-90"
        >
          <Bell className="h-[22px] w-[22px]" />
          {total ? (
            <span className={cn(COUNT, "absolute -right-0.5 -top-0.5 text-[11px] leading-[19px] min-w-[19px] px-1")}>
              {total > 99 ? "99+" : total}
            </span>
          ) : null}
        </button>
      </div>

      <Sheet open={bellOpen} onOpenChange={setBellOpen}>
        <SheetContent
          side="bottom"
          aria-describedby={undefined}
          className={SHEET}
          onCloseAutoFocus={(e) => {
            if (!next.current) return;
            e.preventDefault();
            onAsk(next.current);
            next.current = null;
          }}
        >
          <SheetTitle className="mb-2 text-xl font-extrabold">Alertes</SheetTitle>
          {rows.map((r) => {
            const body = (
              <>
                <RowIcon icon={r.icon} />
                <span className="flex-1">{r.label}</span>
                {r.count ? <span className={COUNT}>{r.count}</span> : null}
                <ChevronRight className="h-5 w-5 text-muted-foreground" />
              </>
            );
            return r.href ? (
              <Link key={r.key} href={r.href} className={ROW} onClick={() => setBellOpen(false)}>
                {body}
              </Link>
            ) : (
              <button
                key={r.key}
                type="button"
                className={ROW}
                onClick={() => {
                  next.current = r.ask!;
                  setBellOpen(false);
                }}
              >
                {body}
              </button>
            );
          })}
          {rows.length ? (
            <button
              type="button"
              className={ROW}
              onClick={() => {
                next.current = "sound";
                setBellOpen(false);
              }}
            >
              <RowIcon icon={Volume2} />
              <span className="flex-1">Son et notifications</span>
              <ChevronRight className="h-5 w-5 text-muted-foreground" />
            </button>
          ) : null}
        </SheetContent>
      </Sheet>

      <PhoneMenu open={menuOpen} onOpenChange={setMenuOpen} items={items} onLogout={onLogout} />
    </div>
  );
}

/** Computers keep their own words; phones say it in French */
const PHONE_LABEL: Record<string, string> = { "/members": "Membres", "/products": "Produits", "/facility": "Plan de salle" };
const labelOf = (i: { href: string; label: string }) => PHONE_LABEL[i.href] ?? i.label;

const GROUPS = [
  { title: "Clients", hrefs: ["/members", "/members?tab=groups", "/abonnements", "/impayes", "/relances", "/promotions"] },
  { title: "Argent et stock", hrefs: ["/finance", "/products", "/commandes", "/tarifs"] },
];
const GROUPED = GROUPS.flatMap((g) => g.hrefs);

/** Full-screen menu: every page that is not in the bottom bar, then the account. */
function PhoneMenu({
  open,
  onOpenChange,
  items,
  onLogout,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  items: ReturnType<typeof useNavItems>;
  onLogout: () => void;
}) {
  const queryClient = useQueryClient();
  const { can } = useStaffAccess();
  const { organizations, organizationId, setOrganizationId } = useAdminOrg();
  const journal = can("journal", "read");
  const inBar = journal ? ["/journal", "/reservations"] : [];
  const close = () => onOpenChange(false);
  const groups = [
    ...GROUPS.map((g) => ({ title: g.title, items: items.filter((i) => g.hrefs.includes(i.href)) })),
    { title: "L’espace", items: items.filter((i) => !GROUPED.includes(i.href) && !inBar.includes(i.href)) },
  ].filter((g) => g.items.length);
  const tile =
    "relative flex h-[92px] flex-col items-center justify-center gap-2 rounded-[20px] bg-card px-1 text-center text-[13px] font-bold leading-tight shadow-sm transition-transform duration-150 active:scale-95";

  return (
    <PhoneScreen open={open} onOpenChange={onOpenChange} title="Menu" side="left">
      {journal ? (
        <Link
          href="/journal?tab=plus"
          onClick={close}
          className="mb-5 flex items-center gap-3 rounded-[20px] bg-card p-3 font-bold shadow-sm transition-transform duration-150 active:scale-[0.98]"
        >
          <RowIcon icon={Moon} />
          <span className="flex-1">
            Actions du jour
            <span className="block text-[13px] font-medium text-muted-foreground">Fin de journée, export, accueil</span>
          </span>
          <ChevronRight className="h-5 w-5 text-muted-foreground" />
        </Link>
      ) : null}
      {groups.map((g) => (
        <section key={g.title} className="mb-5">
          <h2 className="mb-2 px-1 text-[13px] font-bold text-muted-foreground">{g.title}</h2>
          <div className="grid grid-cols-3 gap-2.5">
            {g.items.map((i) => (
              <Link
                key={i.href}
                href={i.href}
                onClick={close}
                aria-current={i.active ? "page" : undefined}
                className={cn(tile, i.active && "ring-2 ring-indigo-600")}
              >
                <i.icon className="h-6 w-6 text-indigo-600 dark:text-indigo-400" />
                {labelOf(i)}
                {i.badge || i.newClients ? (
                  <span className={cn(COUNT, "absolute right-2 top-2")}>{i.badge || i.newClients}</span>
                ) : null}
              </Link>
            ))}
          </div>
        </section>
      ))}
      {organizations.length > 1 ? (
        <select
          aria-label="Organisation"
          className="mb-2.5 h-12 w-full rounded-[20px] border-0 bg-card px-4 text-base font-bold shadow-sm"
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
      <div className="grid grid-cols-2 gap-2.5">
        <button
          type="button"
          className={cn(tile, "h-14 flex-row")}
          onClick={() => {
            void queryClient.invalidateQueries();
            close();
          }}
        >
          <RefreshCw className="h-5 w-5 text-indigo-600 dark:text-indigo-400" />
          Actualiser
        </button>
        <button type="button" className={cn(tile, "h-14 flex-row text-rose-600")} onClick={onLogout}>
          <LogOut className="h-5 w-5" />
          Déconnexion
        </button>
      </div>
    </PhoneScreen>
  );
}

const ADD = [
  { do: "arrivee", tab: null, label: "Nouvelle arrivée", icon: UserPlus },
  { do: "faire-scanner", tab: null, label: "Faire scanner", icon: QrCode },
  { do: "scanner", tab: null, label: "Scanner", icon: ScanLine },
  { do: "cafe", tab: "cafe", label: "Vente café", icon: Coffee },
  { do: "resa", tab: null, label: "Réservation", icon: CalendarClock },
  { do: "depense", tab: "caisse", label: "Dépense", icon: Receipt },
];

/** Phones (< sm): floating bar, two pages on each side of the big « + ». */
export function PhoneTabBar() {
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { can } = useStaffAccess();
  const waiting = useWaiting();
  const [addOpen, setAddOpen] = useState(false);
  const nextUrl = useRef<string | null>(null);

  const onJournal = pathname === "/journal";
  const current = onJournal ? searchParams.get("tab") || "journal" : pathname === "/reservations" ? "resa" : null;
  const date = onJournal ? searchParams.get("date") : null;
  const journalUrl = (params: Record<string, string | null>) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...params, date })) if (v) q.set(k, v);
    return q.size ? `/journal?${q}` : "/journal";
  };
  const tabs = [
    { id: "journal", label: "Journal", icon: ClipboardList, href: journalUrl({}), count: 0 },
    ...(can("reservations", "read")
      ? [{ id: "resa", label: "Résa", icon: CalendarClock, href: "/reservations", count: waiting.bookings }]
      : []),
    { id: "cafe", label: "Café", icon: Coffee, href: journalUrl({ tab: "cafe" }), count: waiting.orders },
    { id: "caisse", label: "Caisse", icon: Banknote, href: journalUrl({ tab: "caisse" }), count: 0 },
  ];
  const middle = tabs.length - 2;
  // Column of the highlight: the « + » takes one between the two sides
  const at = tabs.findIndex((t) => t.id === current);
  const column = at < middle ? at : at + 1;
  const columns = tabs.length + 1;

  const link = (t: (typeof tabs)[number]) => {
    const on = t.id === current;
    return (
      <Link
        key={t.id}
        href={t.href}
        replace={onJournal && t.id !== "resa"}
        aria-current={on ? "page" : undefined}
        className={cn(
          "group relative z-[1] flex h-[58px] flex-col items-center justify-center gap-1 text-xs font-bold transition-colors duration-200",
          on ? "text-indigo-600 dark:text-indigo-300" : "text-muted-foreground",
        )}
      >
        <span
          className={cn(
            "relative transition-transform duration-200 group-active:scale-90 motion-reduce:transition-none",
            on && "scale-110",
          )}
        >
          <t.icon className={cn("h-6 w-6", on && "fill-current [fill-opacity:0.16]")} />
          {t.count ? (
            <span className={cn(COUNT, "absolute -right-3 -top-2 min-w-[19px] px-1 text-[11px] leading-[19px] ring-2 ring-card")}>
              {t.count}
            </span>
          ) : null}
        </span>
        {t.label}
      </Link>
    );
  };

  return (
    <>
      <nav
        aria-label="Navigation"
        className="fixed inset-x-3 bottom-[calc(12px+env(safe-area-inset-bottom))] z-40 grid h-[70px] items-center rounded-[28px] bg-card/95 shadow-[0_10px_30px_rgba(30,27,75,0.18),0_1px_3px_rgba(15,23,42,0.1)] backdrop-blur-xl sm:hidden"
        style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
      >
        <span
          aria-hidden
          className={cn(
            "absolute left-0 top-1.5 h-[58px] px-1 transition-[transform,opacity] duration-300 ease-out motion-reduce:transition-none",
            at < 0 && "opacity-0",
          )}
          style={{ width: `${100 / columns}%`, transform: `translateX(${Math.max(0, column) * 100}%)` }}
        >
          <span className="block h-full rounded-[22px] bg-indigo-50 dark:bg-indigo-950" />
        </span>
        {tabs.slice(0, middle).map(link)}
        {can("journal", "write") ? (
          <button
            type="button"
            aria-label="Ajouter"
            onClick={() => setAddOpen(true)}
            className="z-[1] mx-auto -mt-8 grid h-[62px] w-[62px] place-items-center rounded-full bg-gradient-to-br from-indigo-600 to-violet-600 text-white shadow-lg shadow-indigo-600/40 ring-[6px] ring-background transition-transform duration-200 active:scale-90"
          >
            <Plus className="h-8 w-8" />
          </button>
        ) : (
          <span />
        )}
        {tabs.slice(middle).map(link)}
      </nav>

      <Sheet open={addOpen} onOpenChange={setAddOpen}>
        <SheetContent
          side="bottom"
          aria-describedby={undefined}
          className={SHEET}
          onCloseAutoFocus={(e) => {
            if (!nextUrl.current) return;
            e.preventDefault();
            router.push(nextUrl.current);
            nextUrl.current = null;
          }}
        >
          <SheetTitle className="mb-2 text-xl font-extrabold">Ajouter</SheetTitle>
          {ADD.map((a) => (
            <button
              key={a.do}
              type="button"
              className={ROW}
              onClick={() => {
                nextUrl.current = journalUrl({ tab: a.tab, do: a.do });
                setAddOpen(false);
              }}
            >
              <RowIcon icon={a.icon} />
              <span className="flex-1">{a.label}</span>
              <ChevronRight className="h-5 w-5 text-muted-foreground" />
            </button>
          ))}
        </SheetContent>
      </Sheet>
    </>
  );
}
