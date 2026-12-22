"use client";

import { type ReactNode, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { organizationsApi } from "@/lib/api/resources";
import { queryKeys } from "@/lib/query-client";
import { readLocalCache, writeLocalCache } from "@/lib/visitor-local-cache";
import { OrgProvider } from "@/lib/org";
import { VisitorSessionProvider } from "@/lib/visitor-session";
import { MobileShell } from "@/components/visitor/MobileShell";
import { ReferralCapture } from "@/components/visitor/ReferralCard";

export default function OrgMobileLayout({
  children,
}: {
  children: ReactNode;
}) {
  const params = useParams<{ org: string }>();
  const slug = params.org;
  // Offline or server down: open the app with the last known space instead of « introuvable »
  // Read after mount: the server page has no localStorage (no hydration mismatch)
  // undefined = not read yet
  const [cachedOrg, setCachedOrg] = useState<Awaited<ReturnType<typeof organizationsApi.bySlug>> | null>();
  useEffect(() => {
    setCachedOrg(slug ? readLocalCache("org", slug) : null);
  }, [slug]);
  const { data, isLoading } = useQuery({
    queryKey: queryKeys.organization(slug),
    queryFn: async () => {
      const found = await organizationsApi.bySlug(slug);
      writeLocalCache("org", found, slug);
      return found;
    },
    enabled: !!slug,
    retry: 1,
    staleTime: 60_000,
  });
  const org = data ?? cachedOrg;

  if (!slug) {
    return (
      <div className="mobile-shell mx-auto flex min-h-dvh max-w-[480px] flex-col items-center justify-center gap-2 bg-[#f3f6fb] px-6 text-center">
        <p className="text-lg font-semibold">Lien invalide</p>
        <p className="text-sm text-slate-500">Organisation manquante dans l&apos;URL.</p>
      </div>
    );
  }

  if (!org && (isLoading || cachedOrg === undefined)) {
    return (
      <div className="mobile-shell mx-auto flex min-h-dvh max-w-[480px] items-center justify-center bg-[#f3f6fb] text-slate-500">
        Chargement…
      </div>
    );
  }

  if (!org) {
    return (
      <div className="mobile-shell mx-auto flex min-h-dvh max-w-[480px] flex-col items-center justify-center gap-2 bg-[#f3f6fb] px-6 text-center">
        <p className="text-lg font-semibold">Organisation introuvable</p>
        <p className="text-sm text-slate-500">
          Vérifiez le QR code ou l&apos;adresse.
        </p>
      </div>
    );
  }

  return (
    <OrgProvider org={org}>
      <VisitorSessionProvider orgSlug={org.slug}>
        <ReferralCapture />
        <MobileShell>{children}</MobileShell>
      </VisitorSessionProvider>
    </OrgProvider>
  );
}
