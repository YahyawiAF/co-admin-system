"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, ChevronLeft, LogIn, MessageCircle, QrCode, RefreshCw, ScrollText } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { mobileApi } from "@/lib/api/resources";
import { cn } from "@/lib/utils";
import { useOrg } from "@/lib/org";
import { useVisitorSession } from "@/lib/visitor-session";
import { useMobileStatus } from "@/lib/hooks/use-mobile-status";
import { useVisibleInterval } from "@/lib/hooks/use-page-visible";
import {
  readLocalCache,
  writeLocalCache,
} from "@/lib/visitor-local-cache";
import { MemberQrSheet } from "@/components/visitor/MemberQrSheet";
import { MyRefChip } from "@/components/visitor/MemberRef";
import { VisitorLoginDialog } from "@/components/visitor/VisitorLoginDialog";
import { RefreshButton } from "@/components/RefreshButton";
import { useHouseRules } from "@/components/visitor/HouseRules";

const TITLE_BY_SUFFIX: Record<string, string> = {
  "": "Accueil",
  "/session": "Session",
  "/cafe": "Café & boutique",
  "/cafe/commandes": "Mes commandes",
  "/history": "Historique",
  "/profile": "Profil",
  "/community": "Communauté",
  "/events": "Événements",
  "/tarifs": "Tarifs",
  "/offres": "Mes offres",
  "/subscription": "Abonnement",
  "/choose": "Pass",
  "/staff": "Accueil",
  "/reserve": "Réserver",
  "/reservations": "Mes réservations",
};

/** Bottom-nav destinations: they show the org logo instead of a back arrow. */
const TAB_ROOTS = new Set(["", "/cafe", "/reserve", "/community", "/profile"]);

function parentOf(suffix: string) {
  if (suffix.startsWith("/cafe/")) return "/cafe";
  if (suffix.startsWith("/events/")) return "/events";
  if (suffix.startsWith("/u/")) return "/community";
  return "";
}

export function MobileHeader() {
  const pathname = usePathname();
  const router = useRouter();
  const { org, slug, href } = useOrg();
  const { memberId, onboarded, ready } = useVisitorSession();
  const [loginOpen, setLoginOpen] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);
  const queryClient = useQueryClient();
  const { showRules, hasRules } = useHouseRules();
  const base = `/m/${slug}`;
  const suffix =
    pathname === base || pathname === `${base}/`
      ? ""
      : pathname.slice(base.length);
  const isRoot = TAB_ROOTS.has(suffix.replace(/\/$/, ""));
  const inboxInterval = useVisibleInterval(45_000);

  const { data: status } = useMobileStatus();

  const { data: inbox = [] } = useQuery({
    queryKey: ["mobile-inbox", memberId],
    queryFn: async () => {
      const data = await mobileApi.inbox(memberId!);
      writeLocalCache("inbox", data, memberId);
      return data;
    },
    enabled: !!memberId && onboarded,
    staleTime: 30_000,
    refetchInterval: inboxInterval,
    placeholderData: () =>
      memberId ? readLocalCache("inbox", memberId) ?? undefined : undefined,
  });
  const { data: layout } = useQuery({
    queryKey: ["mobile-floor-plan", slug],
    queryFn: async () => {
      const data = await mobileApi.floorPlan(slug);
      writeLocalCache("floor-plan", data, slug);
      return data;
    },
    staleTime: 5 * 60_000,
    placeholderData: () => readLocalCache("floor-plan", slug) ?? undefined,
  });

  const title =
    suffix === "" && status?.session
      ? "Session"
      : TITLE_BY_SUFFIX[suffix] ||
        (suffix.startsWith("/events")
          ? "Événements"
          : suffix.startsWith("/community")
            ? "Communauté"
            : suffix.startsWith("/chat/")
              ? "Message"
              : suffix.startsWith("/u/")
                ? "Profil"
                : org.name);
  const facilityName = layout?.facility?.name || org.name;

  const notices = useMemo(() => {
    const items: { id: string; title: string; href: string }[] = [];
    if (status?.pendingRequest) {
      items.push({
        id: "pending",
        title: `Demande en attente : ${status.pendingRequest.price?.name || "pass"}`,
        href: href("/choose"),
      });
    }
    if (status?.session && !status.session.isPayed) {
      items.push({
        id: "unpaid",
        title: "Session non payée",
        href: href(),
      });
    }
    if (
      status?.session &&
      !status.seat &&
      !(status.session as { seat?: unknown }).seat
    ) {
      items.push({
        id: "seat",
        title: "Place non assignée",
        href: href(),
      });
    }
    return items;
  }, [status, href]);

  const unread = inbox.filter((t) => t.unreadHint).length;
  const notifCount = notices.length + unread;
  /** Connexion only for guests: a phone-only (no PIN) login is still a login. */
  const showLogin = ready && !onboarded;

  return (
    <>
      <header className="sticky top-0 z-50 -mx-4 mb-3 border-b border-white/40 bg-white/90 px-3 py-2.5 backdrop-blur">
        <div className="flex items-center gap-2.5">
          {isRoot ? (
            <Link
              href={href()}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-600 text-sm font-bold text-white shadow-sm"
              aria-label="Accueil"
            >
              {(org.name || "C").trim().charAt(0).toUpperCase()}
            </Link>
          ) : (
            <Link
              href={href(parentOf(suffix))}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-slate-50 text-slate-700 ring-1 ring-slate-200/70 transition hover:bg-slate-100 active:scale-95"
              aria-label="Retour"
            >
              <ChevronLeft className="h-5 w-5" />
            </Link>
          )}
          <div className="min-w-0 flex-1">
            <p className="truncate text-[15px] font-semibold leading-tight">
              {title}
            </p>
            {onboarded ? (
              <MyRefChip />
            ) : (
              <p className="truncate text-xs text-slate-600">{facilityName}</p>
            )}
          </div>
          {showLogin ? (
            <Button
              variant="outline"
              size="sm"
              className="h-9 shrink-0 rounded-full border-slate-200 px-3 text-xs font-semibold"
              onClick={() => setLoginOpen(true)}
            >
              <LogIn className="mr-1.5 h-3.5 w-3.5" />
              Connexion
            </Button>
          ) : null}
          {onboarded && memberId ? (
            <button
              type="button"
              onClick={() => setQrOpen(true)}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-indigo-600 to-violet-600 text-white shadow-sm transition-transform duration-150 active:scale-95 motion-reduce:transition-none"
              aria-label="Mon QR"
              title="Mon QR"
            >
              <QrCode className="h-5 w-5" />
            </button>
          ) : null}
          {onboarded && hasRules ? (
            <button
              type="button"
              onClick={showRules}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-rose-50 text-rose-700 ring-1 ring-rose-200 transition hover:bg-rose-100 active:scale-95"
              aria-label="Voir les règles de l'espace"
              title="Règles"
            >
              <ScrollText className="h-5 w-5" />
            </button>
          ) : null}
          {onboarded ? null : <RefreshButton className="h-10 w-10 rounded-full bg-slate-50 text-indigo-600" />}
          {onboarded ? (
            <Button
              variant="ghost"
              size="icon"
              className="relative h-10 w-10 rounded-full bg-slate-50"
              onClick={() => router.push(href("/community"))}
              aria-label="Messages"
            >
              <MessageCircle className="h-5 w-5 text-indigo-600" />
              {unread > 0 ? (
                <span className="absolute right-1 top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-emerald-500 px-1 text-[9px] font-bold text-white">
                  {unread}
                </span>
              ) : null}
            </Button>
          ) : null}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="relative h-10 w-10 rounded-full bg-slate-50"
                aria-label="Notifications"
              >
                <Bell className="h-5 w-5 text-indigo-600" />
                {notifCount > 0 ? (
                  <span className="absolute right-1 top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-emerald-500 px-1 text-[9px] font-bold text-white">
                    {notifCount}
                  </span>
                ) : null}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-72">
              <DropdownMenuLabel>Notifications</DropdownMenuLabel>
              <DropdownMenuSeparator />
              {notices.length === 0 && unread === 0 ? (
                <p className="px-2 py-3 text-sm text-muted-foreground">
                  Rien de nouveau
                </p>
              ) : null}
              {notices.map((n) => (
                <DropdownMenuItem key={n.id} onClick={() => router.push(n.href)}>
                  {n.title}
                </DropdownMenuItem>
              ))}
              {unread > 0 ? (
                <DropdownMenuItem
                  onClick={() => router.push(href("/community"))}
                >
                  {unread} nouveau{unread > 1 ? "x" : ""} message
                  {unread > 1 ? "s" : ""}
                </DropdownMenuItem>
              ) : null}
              {onboarded ? (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem className="min-h-[44px]" onClick={() => void queryClient.invalidateQueries({ refetchType: "active" })}>
                    <RefreshCw className="mr-2 h-4 w-4 text-indigo-600" />
                    Actualiser
                  </DropdownMenuItem>
                </>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>
      {onboarded && memberId ? <MemberQrSheet open={qrOpen} onOpenChange={setQrOpen} memberId={memberId} /> : null}
      <VisitorLoginDialog open={loginOpen} onOpenChange={setLoginOpen} />
    </>
  );
}

export function visitorInitials(name?: string | null) {
  const parts = (name || "V").trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] || "V") + (parts[1]?.[0] || "")).toUpperCase();
}

export function VisitorAvatar({
  name,
  src,
  className,
}: {
  name?: string | null;
  src?: string | null;
  className?: string;
}) {
  if (src) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={src}
        alt={name || "Profil"}
        className={cn("rounded-full object-cover", className)}
      />
    );
  }
  return (
    <div
      className={cn(
        "flex items-center justify-center rounded-full bg-indigo-100 text-sm font-bold text-indigo-700",
        className
      )}
    >
      {visitorInitials(name)}
    </div>
  );
}
