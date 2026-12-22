"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { mobileApi } from "@/lib/api/resources";
import { savedQueryData, writeLocalCache } from "@/lib/visitor-local-cache";
import { PriceCategory } from "@/lib/types";
import { PromoPrice } from "@/components/visitor/PromoPrice";
import {
  memberAppPromos,
  pricedWithPromo,
  promoCategoriesOf,
} from "@/lib/promo-price";
import { useOrg } from "@/lib/org";
import { creneauLabel, hasCreneau, priceAvailableAt } from "@/lib/price-availability";
import { useVisitorSession } from "@/lib/visitor-session";
import { useMobileStatus } from "@/lib/hooks/use-mobile-status";

export default function MobileTarifsPage() {
  const { slug } = useOrg();
  const { memberId, onboarded } = useVisitorSession();
  const { data: status } = useMobileStatus({
    enabled: !!memberId && onboarded,
    intervalMs: false,
  });
  const { data: tarifs = [] } = useQuery({
    queryKey: ["mobile-tarifs", slug],
    queryFn: async () => {
      const data = await mobileApi.tarifs(slug);
      writeLocalCache("tarifs", data, slug);
      return data;
    },
    ...savedQueryData<Awaited<ReturnType<typeof mobileApi.tarifs>>>("tarifs", slug),
  });
  const { data: layout } = useQuery({
    queryKey: ["mobile-floor-plan", slug, memberId],
    queryFn: () => mobileApi.floorPlan(slug, memberId ?? undefined),
    ...savedQueryData<Awaited<ReturnType<typeof mobileApi.floorPlan>>>("floor-plan", slug),
    staleTime: 60_000,
  });
  const appPromos = memberAppPromos(layout?.facility, status?.member);
  const promoEligible = appPromos.eligible;
  const promoActive = appPromos.active;
  const promoOpts = promoActive
    ? { promos: appPromos.promos, globalPromo: appPromos.globalPromo }
    : { promos: null, globalPromo: null };

  const groups = useMemo(() => {
    const order = [
      PriceCategory.JOURNEE,
      PriceCategory.SALLE,
      PriceCategory.OPEN_SPACE,
      PriceCategory.ABONNEMENT,
    ];
    return order.map((cat) => ({
      cat,
      items: tarifs.filter((t) => t.category === cat),
    }));
  }, [tarifs]);

  return (
    <div>
      <h1 className="mb-2 text-2xl font-bold">Tarifs</h1>
      <p className="mb-4 text-sm text-slate-500">
        En cas de dépassement, le prix du pass reste affiché ; l&apos;accueil
        peut ajuster.
        {promoEligible && !promoActive ? (
          <>
            {" "}
            Installez l&apos;app pour activer votre promo sur ces tarifs.
          </>
        ) : null}
      </p>
      <div className="space-y-6">
        {groups.map(({ cat, items }) =>
          items.length ? (
            <div key={cat}>
              <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-500">
                {cat.replace("_", " ")}
              </h2>
              <div className="space-y-2">
                {items.map((p) => {
                  const priced = pricedWithPromo(p.price, p.id, {
                    ...promoOpts,
                    categories: promoCategoriesOf(p),
                  });
                  return (
                    <Card key={p.id}>
                      <CardHeader className="flex flex-row items-center justify-between space-y-0 p-4 pb-2">
                        <CardTitle className="text-base">
                          {p.name}
                          {priced.hasPromo ? (
                            <Badge
                              variant="secondary"
                              className="ml-2 align-middle text-[10px] text-amber-700"
                            >
                              Promo
                            </Badge>
                          ) : null}
                        </CardTitle>
                        <PromoPrice {...priced} />
                      </CardHeader>
                      <CardContent className="px-4 pb-4 pt-0">
                        <div className="flex gap-1">
                          {p.durationHours ? (
                            <Badge variant="secondary">
                              {p.durationHours}h
                            </Badge>
                          ) : null}
                          {p.periodDays ? (
                            <Badge variant="secondary">{p.periodDays}j</Badge>
                          ) : null}
                          {p.billingUnit ? (
                            <Badge variant="outline">{p.billingUnit}</Badge>
                          ) : null}
                          {hasCreneau(p) ? (
                            <Badge
                              className={
                                priceAvailableAt(p)
                                  ? "bg-amber-500 hover:bg-amber-500"
                                  : "bg-slate-200 text-slate-600 hover:bg-slate-200"
                              }
                            >
                              {priceAvailableAt(p) ? "Maintenant · " : ""}
                              {creneauLabel(p)}
                            </Badge>
                          ) : null}
                        </div>
                      </CardContent>
                    </Card>
                  );
                })}
              </div>
            </div>
          ) : null
        )}
      </div>
    </div>
  );
}
