import { PrismaService } from 'database/prisma.service';
import { BillingUnit, PriceCategory } from '@prisma/client';
import {
  computeSessionPricing,
  PricingRules,
  PricingTier,
  resolveRules,
  SessionPricingResult,
} from './session-pricing';

export interface PricingContext {
  ladder: PricingTier[];
  rules: PricingRules;
}

const CACHE_MS = 30_000;
const cache = new Map<string, { at: number; ctx: PricingContext }>();

export function invalidatePricingContext() {
  cache.clear();
}

/** Day pack tiers + facility overtime rules for an organization (cached briefly). */
export async function loadPricingContext(
  prisma: PrismaService,
  organizationId?: string | null,
): Promise<PricingContext> {
  const key = organizationId || '_';
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.ctx;

  const [facility, prices] = await Promise.all([
    prisma.facility.findFirst({
      where: organizationId ? { organizationId } : undefined,
      orderBy: { createdAt: 'asc' },
      select: {
        sessionWarnBeforeMin: true,
        autoTierGraceMin: true,
        fixedGraceMin: true,
        overtimeSurchargeDt: true,
        overtimeNextTierMin: true,
        hourlyOvertimePassHours: true,
        hourlyOvertimeDt: true,
      },
    }),
    prisma.price.findMany({
      where: {
        isActive: true,
        billingUnit: BillingUnit.PACK,
        durationHours: { gt: 0 },
        type: 'journal',
        availableFromHour: null,
        NOT: { category: PriceCategory.ABONNEMENT },
        ...(organizationId
          ? { OR: [{ organizationId }, { organizationId: null }] }
          : {}),
      },
      select: {
        id: true,
        name: true,
        price: true,
        durationHours: true,
        category: true,
        categories: true,
      },
    }),
  ]);

  const ctx: PricingContext = {
    rules: resolveRules(facility),
    ladder: prices.map((p) => ({
      priceId: p.id,
      name: p.name,
      price: p.price,
      durationHours: p.durationHours || 0,
      category: p.category || p.categories?.[0] || PriceCategory.JOURNEE,
    })),
  };
  cache.set(key, { at: Date.now(), ctx });
  return ctx;
}

type DiscountFields = {
  discountForfait?: number | null;
  discountAbonnement?: number | null;
  discountSalle?: number | null;
  discountOpenSpace?: number | null;
};

/** A price (or just its category) as far as discounts are concerned. */
export type DiscountPrice =
  | string
  | null
  | undefined
  | {
      category?: string | null;
      categories?: string[] | null;
      billingUnit?: string | null;
    };

function discountField(category: string | null | undefined) {
  switch (category) {
    case PriceCategory.SALLE:
      return 'discountSalle' as const;
    case PriceCategory.OPEN_SPACE:
      return 'discountOpenSpace' as const;
    case PriceCategory.ABONNEMENT:
      return 'discountAbonnement' as const;
    default:
      return 'discountForfait' as const;
  }
}

/**
 * Discount fields to look at for a price, most specific first. A price can belong
 * to several categories (e.g. a 4h pack tagged OPEN_SPACE + JOURNEE). Packs tagged
 * JOURNEE use the "Forfait / journée" discount first; other non-salle packs fall
 * back to it.
 */
function discountFieldsFor(price: DiscountPrice) {
  if (typeof price === 'string') return [discountField(price)];
  if (!price) return [discountField(null)];
  const cats = [price.category, ...(price.categories ?? [])].filter(
    (c): c is string => !!c,
  );
  const isPack = price.billingUnit === BillingUnit.PACK;
  if (isPack && cats.includes(PriceCategory.JOURNEE)) {
    cats.unshift(PriceCategory.JOURNEE);
  }
  if (
    !cats.length ||
    (isPack &&
      !cats.includes(PriceCategory.SALLE) &&
      !cats.includes(PriceCategory.ABONNEMENT))
  ) {
    cats.push(PriceCategory.JOURNEE);
  }
  return [...new Set(cats.map(discountField))];
}

/**
 * Member discount for a price: the member's own % (first one set among the price's
 * categories) wins, otherwise the group's (first non-zero).
 */
export function memberDiscountPercent(
  member: (DiscountFields & { group?: DiscountFields | null }) | null | undefined,
  price?: DiscountPrice,
): number {
  if (!member) return 0;
  const fields = discountFieldsFor(price);
  for (const f of fields) {
    const v = member[f];
    if (v != null) return v;
  }
  if (!member.group) return 0;
  for (const f of fields) {
    const v = member.group[f];
    if (v) return v;
  }
  return 0;
}

export type PricedJournalRow = {
  registredTime: Date | string;
  leaveTime?: Date | string | null;
  isReservation?: boolean | null;
  isPayed?: boolean | null;
  payedAmount?: number | null;
  priceId?: string | null;
  serviceName?: string | null;
  pricingMode?: 'FIXED' | 'AUTO' | null;
  fixedPriceId?: string | null;
  fixedServiceName?: string | null;
  fixedDurationHours?: number | null;
  fixedAmount?: number | null;
  fixedAt?: Date | string | null;
  paidAmount?: number | null;
  promoDiscount?: number | null;
  /** Friends on this one visit: amounts owed are × people (fixedAmount stays per person) */
  people?: number | null;
  prices?: {
    id?: string;
    name?: string | null;
    price?: number | null;
    durationHours?: number | null;
    billingUnit?: string | null;
    category?: string | null;
    categories?: string[] | null;
    type?: string | null;
  } | null;
  members?: (DiscountFields & { group?: DiscountFields | null }) | null;
};

/** True for pack / auto visits (not subscriptions, hourly meters or reservations). */
export function isTierPricedRow(row: PricedJournalRow): boolean {
  if (row.isReservation) return false;
  const p = row.prices;
  if (row.pricingMode === 'AUTO') return true;
  if (!p) return false;
  if (p.billingUnit === BillingUnit.HOURLY) return false;
  if (p.category === PriceCategory.ABONNEMENT || p.type === 'abonnement') {
    return false;
  }
  const hours = row.fixedDurationHours ?? p.durationHours;
  return !!hours && hours > 0;
}

/** People billed on the visit (1 when unset). */
export function peopleOf(row: { people?: number | null }): number {
  return Math.max(1, Math.round(row.people ?? 1));
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;

/** One person's pricing × n (group check-in). */
export function scalePricing(p: SessionPricingResult, n: number): SessionPricingResult {
  if (n === 1) return p;
  return {
    ...p,
    baseAmount: round3(p.baseAmount * n),
    extraAmount: round3(p.extraAmount * n),
    amountDue: round3(p.amountDue * n),
    nextAmount: p.nextAmount == null ? null : round3(p.nextAmount * n),
  };
}

/** Pricing of the whole visit: one person's tier / overtime × people. */
export function computeRowPricing(
  row: PricedJournalRow,
  ctx: PricingContext,
  at?: Date | number,
): SessionPricingResult | null {
  const n = peopleOf(row);
  // payedAmount is the group total; the per-person maths may fall back on it
  const one = onePersonPricing(
    n > 1 && row.payedAmount != null ? { ...row, payedAmount: row.payedAmount / n } : row,
    ctx,
    at,
  );
  return one && scalePricing(one, n);
}

function onePersonPricing(
  row: PricedJournalRow,
  ctx: PricingContext,
  at?: Date | number,
): SessionPricingResult | null {
  if (!isTierPricedRow(row)) return null;
  const p = row.prices;
  const leave = row.leaveTime ? new Date(row.leaveTime).getTime() : null;
  const when = at ?? leave ?? Date.now();
  if (row.pricingMode === 'AUTO') {
    return computeSessionPricing({
      mode: 'AUTO',
      registredTime: row.registredTime,
      at: when,
      ladder: ctx.ladder,
      rules: ctx.rules,
      discountPercent: memberDiscountPercent(row.members, PriceCategory.JOURNEE),
    });
  }
  const durationHours = (row.fixedDurationHours ?? p?.durationHours) || 0;
  return computeSessionPricing({
    mode: 'FIXED',
    registredTime: row.registredTime,
    at: when,
    ladder: ctx.ladder,
    rules: ctx.rules,
    discountPercent: memberDiscountPercent(row.members, p),
    fixed: {
      priceId: row.fixedPriceId ?? row.priceId ?? null,
      name: row.fixedServiceName ?? row.serviceName ?? p?.name ?? null,
      durationHours,
      amount: fixedPackAmount(row),
      category: p?.category ?? null,
    },
  });
}

/**
 * Price of the visit's fixed pack, member / group discount included.
 * A pack stored at the full list price (discount given after check-in, tarif
 * changed by hand…) gets the member's current discount applied.
 */
export function fixedPackAmount(row: PricedJournalRow): number {
  const p = row.prices;
  const stored = row.fixedAmount ?? row.payedAmount ?? p?.price ?? 0;
  const list = p?.price;
  const samePack = !p?.id || (row.fixedPriceId ?? row.priceId ?? p.id) === p.id;
  if (list == null || !samePack || (row.promoDiscount ?? 0) > 0.0005) return stored;
  if (Math.abs(stored - list) > 0.0005) return stored;
  const percent = memberDiscountPercent(row.members, p);
  if (!percent) return stored;
  return Math.round(list * (1 - percent / 100) * 1000) / 1000;
}

type PromoFields = {
  pricingMode?: string | null;
  fixedAmount?: number | null;
  priceBeforePromo?: number | null;
  promoDiscount?: number | null;
};

/** Share of the pass the visit's promo took off (0.2 = −20 %), 0 when none. */
export function promoShare(row: PromoFields): number {
  const off = row.promoDiscount || 0;
  const before = row.priceBeforePromo || 0;
  if (off <= 0.0005 || before <= 0.0005) return 0;
  return Math.min(1, off / before);
}

/**
 * Promo still to take off the computed amount. A fixed pass already carries it
 * (fixedAmount = price after promo); auto pricing / an older pass stored at the
 * price before promo does not.
 */
export function promoOutsidePrice(row: PromoFields): number {
  const off = row.promoDiscount || 0;
  if (off <= 0.0005) return 0;
  if (row.pricingMode === 'AUTO' || row.fixedAmount == null) return off;
  return row.priceBeforePromo != null && Math.abs(row.fixedAmount - row.priceBeforePromo) < 0.0005
    ? off
    : 0;
}

/** API payload attached to sessions / journal rows (`pricing`). */
export function pricingPayload(
  row: PricedJournalRow,
  ctx: PricingContext,
  at?: Date | number,
) {
  const pricing = computeRowPricing(row, ctx, at);
  if (!pricing) return null;
  const closed = !!row.leaveTime;
  const amountDue = closed ? row.payedAmount ?? pricing.amountDue : pricing.amountDue;
  const paidAmount =
    row.paidAmount && row.paidAmount > 0
      ? row.paidAmount
      : row.isPayed
        ? row.payedAmount ?? 0
        : 0;
  return {
    ...pricing,
    amountDue,
    extraAmount: closed
      ? Math.max(0, Math.round((amountDue - pricing.baseAmount) * 1000) / 1000)
      : pricing.extraAmount,
    closed,
    fixedPriceId: row.pricingMode === 'AUTO' ? null : row.fixedPriceId ?? row.priceId ?? null,
    fixedServiceName:
      row.pricingMode === 'AUTO'
        ? null
        : row.fixedServiceName ?? row.serviceName ?? row.prices?.name ?? null,
    fixedDurationHours:
      row.pricingMode === 'AUTO'
        ? null
        : row.fixedDurationHours ?? row.prices?.durationHours ?? null,
    // Per person: the frontend re-runs the tiers for one person, then × people
    fixedAmount:
      row.pricingMode === 'AUTO' ? null : round3(pricing.baseAmount / peopleOf(row)),
    people: peopleOf(row),
    fixedAt: row.fixedAt ?? null,
    paidAmount,
    balanceDue: Math.max(0, Math.round((amountDue - paidAmount) * 1000) / 1000),
    discountPercent: memberDiscountPercent(
      row.members,
      row.pricingMode === 'AUTO' ? PriceCategory.JOURNEE : row.prices,
    ),
    rules: ctx.rules,
  };
}

export type SessionPricingPayload = NonNullable<ReturnType<typeof pricingPayload>>;
