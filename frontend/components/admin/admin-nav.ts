"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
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
  Globe2,
  Wallet,
  Megaphone,
  Brain,
  BadgePercent,
  UserCog,
  History,
  GraduationCap,
} from "lucide-react";
import { useDueBills } from "@/components/admin/JournalAlertCenter";
import { useAdminOrg } from "@/lib/admin-org-context";
import { membersApi, outreachApi, staffApi } from "@/lib/api/resources";
import { queryKeys } from "@/lib/query-client";
import { useStaffAccess } from "@/lib/staff-access";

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

/** Views of /journal on phones (?tab=). */
export const PHONE_TABS = ["journal", "cafe", "caisse", "alertes", "plus"] as const;
export type PhoneTab = (typeof PHONE_TABS)[number];

/** Every page this user can open, with its badge and whether it is the current one. */
export function useNavItems() {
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
  return items.map((item) => {
    const [path] = item.href.split("?");
    const onMembers = pathname === "/members" || pathname.startsWith("/members/");
    const active = item.href.includes("tab=groups")
      ? onMembers && groupsTab
      : item.href === "/members"
        ? onMembers && !groupsTab
        : pathname === path || pathname.startsWith(`${path}/`);
    return { ...item, active, badge: badges[item.href] ?? 0, newClients: item.href === "/members" ? newClients : 0 };
  });
}
