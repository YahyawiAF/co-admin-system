import { BillingUnit, PriceCategory } from '@prisma/client';
import { endOfDay } from 'date-fns';
import {
  computeRowPricing,
  fixedPackAmount,
  promoOutsidePrice,
  memberDiscountPercent,
  peopleOf,
  PricedJournalRow,
  PricingContext,
} from './session-pricing-context';

/** Quarter-hour billing, minimum 15 minutes. 1.5h stay → 1.5 × hourly rate. */
export function billableHours(from: Date, to: Date): number {
  const h = (to.getTime() - from.getTime()) / 3_600_000;
  return Math.max(0.25, Math.round(h * 4) / 4);
}

export function isHourlyVisitPrice(price: {
  billingUnit?: string | null;
  category?: string | null;
  type?: string | null;
}) {
  return (
    price.billingUnit === BillingUnit.HOURLY &&
    price.category !== PriceCategory.ABONNEMENT &&
    price.type !== 'abonnement'
  );
}

function percentOff(amount: number, percent: number) {
  if (!percent) return Math.round(amount * 100) / 100;
  return Math.round(amount * (1 - percent / 100) * 100) / 100;
}

/**
 * Amount owed for a non-subscription visit billed from arrival until `at`
 * (hourly meter or pack / auto tiers, member discounts included, app promo excluded).
 * Null when the visit is not metered (no tariff, reservation…).
 */
export function visitAmountAt(
  row: PricedJournalRow,
  ctx: PricingContext,
  at: Date,
): number | null {
  if (row.isReservation) return null;
  const p = row.prices;
  if (p && isHourlyVisitPrice(p)) {
    const hours = billableHours(new Date(row.registredTime), at);
    const rate = percentOff(
      p.price || 0,
      memberDiscountPercent(row.members, p),
    );
    return Math.max(row.payedAmount || 0, hours * rate * peopleOf(row));
  }
  const pricing = computeRowPricing(row, ctx, at);
  return pricing ? pricing.amountDue : null;
}

export type LatePaymentRow = PricedJournalRow & {
  amountAtCheckout?: number | null;
  promoDiscount?: number | null;
  priceBeforePromo?: number | null;
};

/** Checked out while still owing money. */
export function isLeftUnpaid(row: LatePaymentRow) {
  return (
    !row.isReservation &&
    !!row.leaveTime &&
    !row.isPayed &&
    (row.payedAmount || 0) > 0
  );
}

/**
 * Staff pinned the tarif once the visitor had left (fixedAt is the edit time):
 * that amount is final, a late payment no longer re-bills the time.
 */
export function tarifFixedAfterLeave(row: PricedJournalRow) {
  return (
    row.pricingMode !== 'AUTO' &&
    !!row.fixedAt &&
    !!row.leaveTime &&
    new Date(row.fixedAt).getTime() >= new Date(row.leaveTime).getTime()
  );
}

/**
 * Billing instant for a late payment: now, capped at the end of the visit day
 * so paying days later never bills several days.
 */
export function latePaymentBillAt(row: LatePaymentRow, now = new Date()): Date {
  const cap = endOfDay(new Date(row.registredTime)).getTime();
  const leave = row.leaveTime ? new Date(row.leaveTime).getTime() : 0;
  return new Date(Math.max(leave, Math.min(now.getTime(), cap)));
}

/** Forfait amount chosen for the visit (fixed pack / non-hourly tariff), member discount and promo applied. */
function fixedForfaitAmount(row: LatePaymentRow): number | null {
  const p = row.prices;
  let discounted: number | null = null;
  if (row.pricingMode !== 'AUTO' && row.fixedAmount != null) {
    // Stored pack price already carries the discount
    discounted = fixedPackAmount(row);
  } else if (p && !isHourlyVisitPrice(p) && row.pricingMode !== 'AUTO' && p.price != null) {
    discounted = percentOff(p.price, memberDiscountPercent(row.members, p));
  }
  if (discounted == null) return null;
  return Math.round(Math.max(0, discounted * peopleOf(row) - promoOutsidePrice(row)) * 1000) / 1000;
}

/**
 * Amount owed for a finished visit re-billed at a corrected leave time
 * (the stored amount, often the overtime day max, is ignored; promo applied).
 * Null when the visit is not metered or the leave is before the arrival.
 */
export function amountAtLeave(
  row: LatePaymentRow,
  ctx: PricingContext,
  leave: Date,
): number | null {
  if (leave.getTime() < new Date(row.registredTime).getTime()) return null;
  const raw = visitAmountAt({ ...row, payedAmount: null, leaveTime: leave }, ctx, leave);
  if (raw == null) return null;
  return Math.round(Math.max(0, raw - promoOutsidePrice(row)) * 1000) / 1000;
}

export type LateBillingMode = 'now' | 'checkout' | 'fixed';

/** What a visitor who left unpaid owes if they pay now (null when not applicable). */
export function latePaymentInfo(
  row: LatePaymentRow,
  ctx: PricingContext,
  now = new Date(),
) {
  if (!isLeftUnpaid(row)) return null;
  const amountAtCheckout = row.amountAtCheckout ?? row.payedAmount ?? 0;
  if (tarifFixedAfterLeave(row)) {
    const fixed = row.payedAmount || 0;
    return {
      amountAtCheckout: fixed,
      amountIfPaidNow: fixed,
      amountFixed: fixed,
      extra: 0,
      computedAt: new Date(row.leaveTime!).toISOString(),
    };
  }
  const billAt = latePaymentBillAt(row, now);
  const raw = visitAmountAt(row, ctx, billAt);
  if (raw == null) return null;
  const afterPromo = Math.max(0, raw - promoOutsidePrice(row));
  const amountIfPaidNow =
    Math.round(Math.max(row.payedAmount || 0, afterPromo) * 1000) / 1000;
  return {
    amountAtCheckout,
    amountIfPaidNow,
    amountFixed: fixedForfaitAmount(row),
    extra: Math.max(
      0,
      Math.round((amountIfPaidNow - amountAtCheckout) * 1000) / 1000,
    ),
    computedAt: billAt.toISOString(),
  };
}

export type LatePaymentInfo = NonNullable<ReturnType<typeof latePaymentInfo>>;

/** Amount to collect for a late payment in the chosen billing mode. */
export function lateAmountForMode(
  info: LatePaymentInfo,
  mode: LateBillingMode,
): number {
  if (mode === 'checkout') return info.amountAtCheckout;
  if (mode === 'fixed' && info.amountFixed != null) return info.amountFixed;
  return info.amountIfPaidNow;
}

/**
 * Stored amounts after the group size changes from `existing.people` to `people`
 * (the gift stays as it was; fixedAmount is per person so it does not move).
 */
export function scaleForPeople(
  existing: {
    people?: number | null;
    payedAmount: number;
    offeredAmount?: number | null;
    amountAtCheckout?: number | null;
  },
  people: number,
): { payedAmount: number; amountAtCheckout?: number } {
  const ratio = people / Math.max(1, existing.people || 1);
  const r3 = (n: number) => Math.round(n * 1000) / 1000;
  const gift = existing.offeredAmount || 0;
  return {
    payedAmount: r3(Math.max(0, ((existing.payedAmount || 0) + gift) * ratio - gift)),
    ...(existing.amountAtCheckout != null
      ? { amountAtCheckout: r3(existing.amountAtCheckout * ratio) }
      : {}),
  };
}
