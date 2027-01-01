"use client";

import { type ReactNode, useEffect } from "react";
import Link from "next/link";
import { useParams, usePathname, useRouter } from "next/navigation";
import {
  CalendarDays,
  Coffee,
  Home,
  Users,
  UserRound,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { orgHref } from "@/lib/org";
import { useVisitorSession } from "@/lib/visitor-session";
import { useMobileKeyboardOpen } from "@/lib/hooks/use-mobile-keyboard";
import { useApplyVisitorTheme } from "@/lib/visitor-theme";
import { MobileHeader } from "@/components/visitor/MobileHeader";
import { StaffMessageModal } from "@/components/visitor/StaffMessageModal";
import { VisitorAlerts } from "@/components/visitor/VisitorAlerts";
import { HouseRulesProvider } from "@/components/visitor/HouseRules";
import { AppGuideProvider, useAppGuide } from "@/components/visitor/AppGuide";
import { LevelUpWatcher } from "@/components/visitor/LevelUp";
import { useModalGate } from "@/lib/modal-gate";
import { ScanNoteToast } from "@/components/visitor/MemberRef";
import { OfflineBanner } from "@/components/visitor/OfflineBanner";
import { CheckinBar } from "@/components/visitor/StartSessionCard";

/** Every member, PIN or not, installed app or browser. Events live in Profil and the home stories. */
const MEMBER_NAV = [
  { path: "", label: "Accueil", icon: Home },
  { path: "/cafe", label: "Café", icon: Coffee },
  { path: "/reserve", label: "Réserver", icon: CalendarDays },
  { path: "/community", label: "Communauté", icon: Users },
  { path: "/profile", label: "Profil", icon: UserRound },
];

const GUEST_NAV = [
  { path: "", label: "Accueil", icon: Home },
  { path: "/profile", label: "Profil", icon: UserRound },
];

function isGuestAllowed(rest: string) {
  return (
    rest === "" ||
    // Tracked share links and the event they open (from Instagram, WhatsApp…)
    rest.startsWith("/l/") ||
    // Public surveys (Learn & Share): no login
    rest.startsWith("/s/") ||
    /^\/events\/[^/]+$/.test(rest) ||
    rest === "/" ||
    rest.startsWith("/entry") ||
    rest.startsWith("/profile") ||
    rest.startsWith("/recover") ||
    rest.startsWith("/join") ||
    rest.startsWith("/signup") ||
    rest === "/reserve" ||
    rest.startsWith("/tarifs")
  );
}

export function MobileShell({ children }: { children: ReactNode }) {
  return (
    <HouseRulesProvider>
      <AppGuideProvider>
        <MobileShellInner>{children}</MobileShellInner>
      </AppGuideProvider>
    </HouseRulesProvider>
  );
}

function MobileShellInner({ children }: { children: ReactNode }) {
  const rulesShowing = useModalGate();
  const { showing: guideShowing } = useAppGuide();
  const popupsWait = rulesShowing || guideShowing;
  const params = useParams<{ org: string }>();
  const orgSlug = params.org;
  const pathname = usePathname();
  const router = useRouter();
  const { ready, onboarded } = useVisitorSession();
  const keyboardOpen = useMobileKeyboardOpen();
  useApplyVisitorTheme(orgSlug);
  const nav = onboarded ? MEMBER_NAV : GUEST_NAV;
  const base = `/m/${orgSlug}`;
  const rest = pathname === base ? "" : pathname.slice(base.length);
  /** Public survey: its own full screen, no app header, menu or pop-ups */
  const surveyPage = rest.startsWith("/s/");
  const immersiveChat =
    rest.startsWith("/staff") || rest.startsWith("/chat/");

  useEffect(() => {
    if (ready && !onboarded && !isGuestAllowed(rest)) router.replace(base);
  }, [ready, onboarded, rest, base, router]);

  useEffect(() => {
    if (surveyPage) return;
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
      return;
    }
    void navigator.serviceWorker.register("/sw.js", {
      scope: "/",
      updateViaCache: "none",
    });
  }, [surveyPage]);

  if (surveyPage) {
    return (
      <div className="mobile-shell mx-auto min-h-dvh max-w-[480px] bg-white text-slate-900">
        {children}
      </div>
    );
  }

  return (
    <div
      className={cn(
        "mobile-shell mx-auto max-w-[480px] bg-[var(--v-bg,#f3f6fb)] text-slate-900 transition-colors duration-300",
        immersiveChat
          ? "h-dvh overflow-hidden"
          : keyboardOpen
            ? "min-h-dvh pb-4"
            : "min-h-dvh pb-24"
      )}
    >
      {immersiveChat ? (
        <div
          className={cn(
            "flex h-full min-h-0 flex-col",
            !keyboardOpen &&
              "pb-[calc(4.25rem+env(safe-area-inset-bottom))]"
          )}
        >
          <div className="min-h-0 flex-1">{children}</div>
          {onboarded ? <StaffMessageModal /> : null}
        </div>
      ) : (
        <div className="px-3 pb-3 pt-1.5">
          <MobileHeader />
          <OfflineBanner />
          <ScanNoteToast />
          {onboarded ? <VisitorAlerts promptNotify={rest === "" || rest === "/"} /> : null}
          {children}
          {onboarded ? (
            <CheckinBar hidden={keyboardOpen || rest.startsWith("/session")} />
          ) : null}
          {onboarded ? <StaffMessageModal /> : null}
        </div>
      )}
      {onboarded && !popupsWait ? <LevelUpWatcher /> : null}
      <nav
        aria-hidden={keyboardOpen}
        className={cn(
          "fixed bottom-0 left-0 right-0 z-40 border-t bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur transition-transform duration-200",
          keyboardOpen && "pointer-events-none translate-y-full"
        )}
      >
        <div className="mx-auto flex max-w-[480px]">
          {nav.map((item) => {
            const href = orgHref(orgSlug, item.path);
            const active =
              item.path === ""
                ? pathname === base || pathname === `${base}/`
                : pathname.startsWith(`${base}${item.path}`);
            const Icon = item.icon;
            if (item.path === "/reserve") {
              // Raised centre button, like the « Mission du jour » glow
              return (
                <Link
                  key={item.path}
                  href={href}
                  className="flex flex-1 flex-col items-center gap-0.5 pb-2.5 text-[10px] font-semibold text-indigo-700"
                >
                  <span
                    className={cn(
                      "-mt-5 flex h-14 w-14 items-center justify-center rounded-full bg-gradient-to-br from-indigo-600 to-violet-600 text-white shadow-lg shadow-indigo-600/40 ring-4 ring-white transition-transform duration-200 active:scale-95 motion-reduce:transition-none",
                      active && "scale-105"
                    )}
                  >
                    <Icon className="h-6 w-6" />
                  </span>
                  {item.label}
                </Link>
              );
            }
            return (
              <Link
                key={item.path || "home"}
                href={href}
                className={cn(
                  "flex flex-1 flex-col items-center gap-0.5 py-2.5 text-[10px] font-medium",
                  active ? "text-indigo-600" : "text-slate-500"
                )}
              >
                <span
                  className={cn(
                    "relative flex h-8 w-8 items-center justify-center rounded-full transition-colors duration-200",
                    active && "bg-indigo-50"
                  )}
                >
                  <Icon className="h-5 w-5" />
                </span>
                {item.label}
              </Link>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
