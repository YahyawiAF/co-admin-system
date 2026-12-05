"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { addDays, format } from "date-fns";
import { fr } from "date-fns/locale";
import {
  CalendarDays,
  ChevronRight,
  Coffee,
  Crown,
  CupSoda,
  Gift,
  ScrollText,
  Sparkles,
  Tags,
  Zap,
} from "lucide-react";
import { eventsApi, mobileApi } from "@/lib/api/resources";
import { ART } from "@/components/visitor/EventSpotlight";
import { EventStoryViewer } from "@/components/visitor/EventStories";
import { useHouseRules } from "@/components/visitor/HouseRules";
import { useAppGuide } from "@/components/visitor/AppGuide";
import { useMemberPromotions } from "@/components/visitor/VisitorSpotlight";
import { useOrg } from "@/lib/org";
import { usePricingContext } from "@/lib/hooks/use-pricing-context";
import { usePricePromos } from "@/components/visitor/PassPickerSheet";
import { QuestSheet } from "@/components/visitor/quest/QuestSheet";
import { QuestOption } from "@/components/visitor/quest/QuestOption";
import { dealTag, giftTag } from "@/lib/tarif-promos";
import { formatDt, uniqueTiersByDuration } from "@/lib/session-pricing";
import { isDrink } from "@/lib/drinks";
import { readLocalCache, writeLocalCache } from "@/lib/visitor-local-cache";
import { BillingUnit, PriceCategory, PriceType, type Price } from "@/lib/types";
import { cn } from "@/lib/utils";

const CARD = "rounded-3xl bg-white shadow-sm ring-1 ring-slate-900/5";
const LABEL = "text-[11px] font-bold uppercase tracking-wide text-slate-500";

function tierShort(hours: number) {
  return hours >= 7 ? "Jour" : `${hours}h`;
}

/** Tarif auto ladder (2h → 4h → 6h → Jour): you climb on your own; promo tier glows. */
export function TarifLadder({ tarifs }: { tarifs: Price[] }) {
  const { slug, href } = useOrg();
  const { data: ctx } = usePricingContext({ orgSlug: slug });
  const promos = usePricePromos();
  const tiers = useMemo(
    () =>
      uniqueTiersByDuration(ctx?.allTiers ?? []).slice(0, 4),
    [ctx?.allTiers]
  );
  const minSub = useMemo(() => {
    const subs = tarifs.filter(
      (t) =>
        (t.category === PriceCategory.ABONNEMENT || t.type === PriceType.abonnement) &&
        t.billingUnit !== BillingUnit.HOURLY &&
        (t.durationHours ?? 0) > 0
    );
    return subs.length ? Math.min(...subs.map((s) => s.price)) : null;
  }, [tarifs]);
  if (!tiers.length) return null;
  const promoTier = tiers.find((t) => promos.has(t.priceId)) ?? null;
  const promo = promoTier ? promos.get(promoTier.priceId)! : null;
  const cols = tiers.length;

  return (
    <section className={cn(CARD, "v-rise px-3.5 py-3 [animation-delay:120ms]")}>
      <div className="flex items-center justify-between gap-2">
        <p className={LABEL}>Tarifs · palier auto</p>
        {minSub != null ? (
          <Link
            href={href("/choose?mode=subscription")}
            className="text-xs font-bold text-indigo-700 transition-colors hover:text-indigo-900"
          >
            Abonnements dès {formatDt(minSub)}
          </Link>
        ) : null}
      </div>
      <div
        className="relative mt-3 grid"
        style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
      >
        <span
          aria-hidden
          className="absolute top-4 h-[3px] rounded-full bg-slate-200"
          style={{ left: `${50 / cols}%`, right: `${50 / cols}%` }}
        />
        <span
          aria-hidden
          className="v-bar-grow absolute top-4 h-[3px] rounded-full bg-indigo-600"
          style={{ left: `${50 / cols}%`, width: `${100 / cols}%` }}
        />
        {tiers.map((t, i) => {
          const gift = promos.has(t.priceId);
          const last = i === tiers.length - 1;
          return (
            <Link
              key={t.priceId}
              href={href(`/choose?mode=day&priceId=${encodeURIComponent(t.priceId)}`)}
              className="relative flex flex-col items-center gap-1 rounded-xl py-0.5 transition-transform duration-150 active:scale-95 motion-reduce:transition-none"
            >
              <span
                className={cn(
                  "relative flex h-8 w-8 items-center justify-center rounded-full text-[11px] font-black",
                  i === 0
                    ? "v-node-pulse bg-indigo-600 text-white"
                    : last
                      ? "bg-gradient-to-br from-amber-400 to-amber-500 text-amber-950"
                      : "border-2 border-indigo-200 bg-indigo-50 text-indigo-800"
                )}
              >
                {tierShort(t.durationHours)}
                {gift ? (
                  <span className="v-gift-glow absolute -right-1.5 -top-1.5 flex h-4 w-4 items-center justify-center rounded-full bg-amber-400 text-amber-950">
                    <Gift className="h-2.5 w-2.5" strokeWidth={3} />
                  </span>
                ) : null}
              </span>
              <span
                className={cn(
                  "text-[13px] font-extrabold tabular-nums",
                  i === 0 ? "text-slate-900" : "text-slate-700"
                )}
              >
                {formatDt(t.price)}
              </span>
            </Link>
          );
        })}
      </div>
      {promo && promoTier ? (
        <p className="mt-2 flex items-center justify-center gap-1.5 rounded-xl bg-amber-50 px-2 py-1.5 text-xs font-bold text-amber-900">
          <Gift className="v-wiggle h-3.5 w-3.5" />
          {promo.title} · pass {promoTier.name}
        </p>
      ) : (
        <p className="mt-2 text-center text-xs text-slate-600">
          Vous montez de palier tout seul selon votre temps.
        </p>
      )}
    </section>
  );
}

/** Drinks right on Accueil ("Boosts d'énergie") — tap opens the café. */
export function BoostsRow() {
  const { slug, href } = useOrg();
  const { data: products = [] } = useQuery({
    queryKey: ["mobile-products", slug],
    queryFn: async () => {
      const data = await mobileApi.products(slug);
      writeLocalCache("products", data, slug);
      return data;
    },
    staleTime: 60_000,
    placeholderData: () => readLocalCache("products", slug) ?? undefined,
  });
  const drinks = useMemo(
    () =>
      products
        .filter((p) => p.stock > 0 && isDrink(p.name, p.description))
        .sort((a, b) => a.sellingPrice - b.sellingPrice)
        .slice(0, 3),
    [products]
  );
  if (!drinks.length) return null;

  return (
    <section className={cn(CARD, "v-rise px-3.5 py-3 [animation-delay:180ms]")}>
      <div className="flex items-center gap-2.5">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-orange-100 text-orange-700">
          <Coffee className="h-5 w-5" />
        </span>
        <p className="flex-1 text-[15px] font-extrabold text-slate-900">Café</p>
        <span className="inline-flex items-center gap-1 text-[11px] font-bold uppercase tracking-wide text-slate-500">
          <Zap className="h-3.5 w-3.5 fill-amber-400 text-amber-600" />
          Boosts
        </span>
      </div>
      <div className="mt-2 grid grid-cols-3 gap-2">
        {drinks.map((p, i) => {
          const cold = /jus|juice|soda|cola|eau|water|smoothie|limonade|citronnade|milkshake|energy/i.test(p.name);
          return (
            <Link
              key={p.id}
              href={href(`/cafe`)}
              className="flex items-center gap-2 rounded-[18px] bg-slate-50 p-2 ring-1 ring-slate-900/5 transition-transform duration-150 active:scale-95 motion-reduce:transition-none"
            >
              <span
                className={cn(
                  "flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-xl",
                  cold ? "bg-orange-100 text-orange-800" : i % 2 ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800"
                )}
              >
                {p.img ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={p.img} alt="" className="h-full w-full object-cover" />
                ) : cold ? (
                  <CupSoda className="h-[18px] w-[18px]" />
                ) : (
                  <Coffee className="h-[18px] w-[18px]" />
                )}
              </span>
              <span className="min-w-0">
                <span className="block truncate text-[13px] font-extrabold text-slate-900">{p.name}</span>
                <span className="block whitespace-nowrap text-[11px] font-semibold text-slate-600">
                  {formatDt(p.sellingPrice)}
                </span>
              </span>
            </Link>
          );
        })}
      </div>
      <Link
        href={href("/cafe")}
        className="mt-2.5 flex h-11 items-center justify-center gap-1.5 rounded-full bg-indigo-50 text-sm font-extrabold text-indigo-700 ring-1 ring-indigo-200 transition-colors duration-200 hover:bg-indigo-100 active:scale-[0.98] motion-reduce:transition-none"
      >
        Voir le menu
        <ChevronRight className="h-4 w-4" />
      </Link>
    </section>
  );
}

/** "Réserver pour plus tard": pick a day, then the reserve page opens on it. */
export function ReserveLaterCard() {
  const { href } = useOrg();
  const days = useMemo(() => {
    const today = new Date();
    return [0, 1, 2, 3].map((n) => {
      const d = addDays(today, n);
      const wd = format(d, "EEEE", { locale: fr });
      return {
        iso: format(d, "yyyy-MM-dd"),
        top: n === 0 ? "Auj." : n === 1 ? "Demain" : `${wd.slice(0, 3)}.`,
        num: format(d, "d"),
        label: n === 0 ? "aujourd’hui" : n === 1 ? "demain" : `${wd} ${format(d, "d")}`,
      };
    });
  }, []);
  const [picked, setPicked] = useState(1);
  const day = days[picked];

  return (
    <section className={cn(CARD, "v-rise px-3.5 py-3 [animation-delay:240ms]")}>
      <div className="flex items-center justify-between">
        <p className={cn(LABEL, "flex items-center gap-1")}>
          <CalendarDays className="h-3.5 w-3.5" />
          Plus tard
        </p>
        <Link href={href("/reservations")} className="text-xs font-bold text-indigo-700 hover:text-indigo-900">
          Mes réservations
        </Link>
      </div>
      <div className="mt-2 grid grid-cols-4 gap-1.5" role="radiogroup" aria-label="Jour">
        {days.map((d, i) => {
          const on = i === picked;
          return (
            <button
              key={d.iso}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => setPicked(i)}
              className={cn(
                "flex h-14 flex-col items-center justify-center rounded-2xl capitalize transition-[background-color,color,box-shadow,transform] duration-200 active:scale-95 motion-reduce:transition-none",
                on
                  ? "bg-indigo-600 text-white shadow-md shadow-indigo-600/30"
                  : "bg-slate-50 text-slate-900 ring-1 ring-slate-200"
              )}
            >
              <span className="text-[11px] font-bold">{d.top}</span>
              <span className="text-lg font-black leading-none">{d.num}</span>
            </button>
          );
        })}
      </div>
      <Link
        href={href(`/reserve?date=${day.iso}`)}
        className="mt-2 flex h-12 items-center justify-center rounded-full bg-gradient-to-r from-indigo-600 to-violet-600 text-[15px] font-extrabold text-white shadow-md shadow-indigo-600/25 transition-transform duration-150 active:scale-[0.98] motion-reduce:transition-none"
      >
        Réserver {day.label}
      </Link>
    </section>
  );
}

type Story = {
  key: string;
  caption: string;
  /** Bright ring = something new */
  fresh: boolean;
  bg: string;
  img?: string | null;
  face: ReactNode;
} & ({ href: string } | { onTap: () => void });

/** Story bubbles at the top of Accueil: offers, events, rules, guide — tap opens it. */
export function HomeStories() {
  const { slug, href } = useOrg();
  const { showRules, hasRules } = useHouseRules();
  const { openGuide } = useAppGuide();
  const { data: promos = [] } = useMemberPromotions();
  const { data: events = [] } = useQuery({
    queryKey: ["mobile-events", slug, "upcoming"],
    queryFn: () => eventsApi.list(slug, "upcoming"),
    staleTime: 60_000,
  });
  const storyEvents = events.slice(0, 5);
  const [openAt, setOpenAt] = useState<number | null>(null);

  const stories: Story[] = [
    ...promos
      .filter((p) => p.liveNow)
      .slice(0, 2)
      .map((p) => ({
        key: `p-${p.id}`,
        caption: p.title,
        fresh: true,
        bg: "linear-gradient(135deg,#fbbf24,#f59e0b)",
        face: <span className="px-1 text-center text-[13px] font-black leading-none text-amber-950">{p.label}</span>,
        href: href(
          p.target === "PRODUCT"
            ? `/cafe?promo=${p.id}`
            : p.target === "PRICE" || p.target === "BUNDLE"
              ? "/choose?mode=day"
              : "/offres"
        ),
      })),
    ...storyEvents.map((e, k) => ({
      key: `e-${e.id}`,
      caption: e.title,
      fresh: !e.registration?.status,
      bg: ART[e.kind]?.bg ?? ART.OTHER.bg,
      img: e.coverImage,
      face: <CalendarDays className="h-6 w-6 text-white" />,
      onTap: () => setOpenAt(k),
    })),
    ...(hasRules
      ? [{
          key: "rules",
          caption: "Règles",
          fresh: false,
          bg: "linear-gradient(135deg,#334155,#0f172a)",
          face: <ScrollText className="h-6 w-6 text-white" />,
          onTap: showRules,
        }]
      : []),
    {
      key: "guide",
      caption: "Guide",
      fresh: false,
      bg: "linear-gradient(135deg,#4f46e5,#7c3aed)",
      face: <Sparkles className="h-6 w-6 text-white" />,
      onTap: () => openGuide(),
    },
  ];

  return (
    <>
      {openAt != null ? (
        <EventStoryViewer events={storyEvents} start={openAt} onClose={() => setOpenAt(null)} />
      ) : null}
      <nav
        aria-label="Stories"
        className="-mx-3 flex gap-3 overflow-x-auto px-3 pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {stories.map((s, i) => {
          const bubble = (
            <>
              <span
                className={cn(
                  "rounded-full p-[3px]",
                  s.fresh ? "bg-gradient-to-tr from-amber-400 via-violet-500 to-indigo-600" : "bg-slate-200"
                )}
              >
                <span
                  className="flex h-14 w-14 items-center justify-center overflow-hidden rounded-full ring-2 ring-white"
                  style={{ background: s.bg }}
                >
                  {s.img ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={s.img} alt="" className="h-full w-full object-cover" />
                  ) : (
                    s.face
                  )}
                </span>
              </span>
              <span className="w-16 truncate text-center text-[11px] font-semibold text-slate-700">{s.caption}</span>
            </>
          );
          const cls =
            "v-rise flex shrink-0 flex-col items-center gap-1 transition-transform duration-150 active:scale-95 motion-reduce:transition-none";
          const style = { animationDelay: `${i * 40}ms` };
          return "href" in s ? (
            <Link key={s.key} href={s.href} className={cls} style={style}>
              {bubble}
            </Link>
          ) : (
            <button key={s.key} type="button" onClick={s.onTap} className={cls} style={style}>
              {bubble}
            </button>
          );
        })}
      </nav>
    </>
  );
}

/** Tarifs row on Accueil: opens the tarif sheet (pass du jour / abonnements). */
export function TarifsRow() {
  const { slug } = useOrg();
  const { data: ctx } = usePricingContext({ orgSlug: slug });
  const [open, setOpen] = useState(false);
  const from = useMemo(() => {
    const prices = (ctx?.allTiers ?? []).map((t) => t.price).filter((p) => p > 0);
    return prices.length ? Math.min(...prices) : null;
  }, [ctx?.allTiers]);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={cn(CARD, "v-rise flex w-full items-center gap-3 px-3.5 py-3 text-left transition-transform duration-150 active:scale-[0.98] motion-reduce:transition-none [animation-delay:240ms]")}
      >
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-600">
          <Tags className="h-5 w-5" />
        </span>
        <span className="flex-1 text-[15px] font-extrabold text-slate-900">Tarifs</span>
        {from != null ? (
          <span className="text-xs font-semibold text-slate-600">dès {formatDt(from)}</span>
        ) : null}
        <ChevronRight className="h-4 w-4 text-indigo-600" />
      </button>
      <TarifsSheet open={open} onOpenChange={setOpen} from={from} />
    </>
  );
}

/** "Abonnement 2 semaines (demi-journée)" → title "2 semaines", hint "demi-journée". */
function subTitle(name: string) {
  const m = name.replace(/^abonnement\s*/i, "").match(/^([^(]*)\(([^)]*)\)/);
  const title = (m ? m[1] : name.replace(/^abonnement\s*/i, "")).trim() || name;
  return { title: title.charAt(0).toUpperCase() + title.slice(1), hint: m?.[2].trim() };
}

function TarifsSheet({
  open,
  onOpenChange,
  from,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  from: number | null;
}) {
  const { slug, href } = useOrg();
  const router = useRouter();
  const { data: ctx } = usePricingContext({ orgSlug: slug });
  const promos = usePricePromos();
  const [tab, setTab] = useState<"day" | "sub">("day");
  const { data: tarifs = [] } = useQuery({
    queryKey: ["mobile-tarifs", slug],
    queryFn: () => mobileApi.tarifs(slug),
    staleTime: 5 * 60_000,
    enabled: open,
  });
  const tiers = useMemo(() => uniqueTiersByDuration(ctx?.allTiers ?? []), [ctx?.allTiers]);
  const subs = useMemo(
    () =>
      tarifs
        .filter(
          (t) =>
            (t.category === PriceCategory.ABONNEMENT || t.type === PriceType.abonnement) &&
            t.billingUnit !== BillingUnit.HOURLY &&
            (t.durationHours ?? 0) > 0
        )
        .sort((a, b) => a.price - b.price),
    [tarifs]
  );
  const go = (path: string) => {
    onOpenChange(false);
    router.push(href(path));
  };
  const tags = (priceId: string) => {
    const p = promos.get(priceId);
    return {
      gift: p?.target === "BUNDLE" ? giftTag(p) : null,
      deal: p?.target === "PRICE" ? dealTag(p) : null,
    };
  };

  return (
    <QuestSheet
      open={open}
      onOpenChange={onOpenChange}
      eyebrow="Tarif auto"
      title="Tarifs"
      icon={<Tags className="h-5 w-5" />}
      chip={from != null ? { label: "dès", value: formatDt(from) } : null}
      banner={
        <div role="tablist" className="mt-4 grid grid-cols-2 gap-1 rounded-full bg-white/15 p-1">
          {(
            [
              ["day", "Journée"],
              ["sub", "Abonnements"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={tab === key}
              onClick={() => setTab(key)}
              className={cn(
                "h-9 rounded-full text-sm font-extrabold transition-colors duration-200 motion-reduce:transition-none",
                tab === key ? "bg-white text-indigo-700" : "text-white/85"
              )}
            >
              {label}
            </button>
          ))}
        </div>
      }
      footer={
        <Link
          href={href("/tarifs")}
          onClick={() => onOpenChange(false)}
          className="flex h-11 items-center justify-center text-sm font-bold text-indigo-700"
        >
          Tous les tarifs
        </Link>
      }
    >
      <div key={tab} className="v-rise space-y-3 pt-1">
        {tab === "day"
          ? tiers.map((t) => (
              <QuestOption
                key={t.priceId}
                selected={false}
                onClick={() => go(`/choose?mode=day&priceId=${encodeURIComponent(t.priceId)}`)}
                icon={tierShort(t.durationHours)}
                title={t.durationHours >= 7 ? "Journée" : `Pass ${t.durationHours}h`}
                price={formatDt(t.price)}
                {...tags(t.priceId)}
              />
            ))
          : subs.map((t) => (
              <QuestOption
                key={t.id}
                tone="violet"
                selected={false}
                onClick={() => go(`/choose?mode=subscription&priceId=${encodeURIComponent(t.id)}`)}
                icon={<Crown className="h-5 w-5" />}
                {...subTitle(t.name)}
                price={formatDt(t.price)}
                {...tags(t.id)}
              />
            ))}
        {tab === "sub" && !subs.length ? (
          <p className="py-6 text-center text-sm text-slate-500">Aucun abonnement pour le moment.</p>
        ) : null}
      </div>
    </QuestSheet>
  );
}
