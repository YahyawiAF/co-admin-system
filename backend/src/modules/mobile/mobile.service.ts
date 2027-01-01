import { LoginAttempts } from './login-attempts';
import { randomUUID, createHash, randomBytes } from 'crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import {
  addDays,
  addHours,
  endOfDay,
  format,
  isSameDay,
  startOfDay,
  subDays,
} from 'date-fns';
import { PrismaService } from 'database/prisma.service';
import {
  findMemberByPhone,
  nextVisitorNumber,
  parseTunisiaPhoneOrNull,
  phoneLookupVariants,
} from './member-phone';
import { issueMemberQr } from './member-qr';
import { createMember, parseMemberRef } from '../member/member-ref';
import { realName } from '../member/member-name';
import { withMemberLock } from './member-lock';
import {
  CheckoutSessionDto,
  CreateVisitRequestDto,
  MobileLoginDto,
  MobileRegisterDto,
  QuickCheckInDto,
  QuickRegisterDto,
  StartDaySessionDto,
  StartSubscriptionDto,
  MoveSeatDto,
} from './dtos/mobile.dto';
import {
  BillingUnit,
  MemberAvailability,
  MobileSeatMode,
  PriceCategory,
  ProductOrderStatus,
  Subscription,
  VisitRequestStatus,
  VisitRequestType,
  BookingRequestKind,
  EventRegistrationStatus,
  EventStatus,
  PointEvent,
  PointEntryStatus,
  PromoValueKind,
  LedgerKind,
  Prisma,
} from '@prisma/client';
import { Cron, CronExpression } from '@nestjs/schedule';
import { EventsGateway } from '../webSocket/events.gateway';
import { PushService } from '../push/push.service';
import {
  POINT_AMOUNTS,
  TROPHY_CATALOG,
  levelForSessions,
  LEVELED_SESSION_WHERE,
  nextTrophyThreshold,
  pointsToDt,
  redeemablePoints,
  POINTS_PER_DT,
  PROFILE_DETAILS_POINTS,
  PROFILE_AVATAR_POINTS,
} from './points';
import { creditPoints, debitPoints, earnPoints } from './points-ledger';
import {
  creneauLabel,
  priceAvailableAt,
  type CreneauPrice,
} from '../price/price-availability';
import {
  maybeAwardVisitPaidPoints as creditVisitPaidPoints,
  maybeAwardProductPaidPoints as creditProductPaidPoints,
  maybeRevokeVisitPaidPoints as revokeVisitPaidPoints,
  maybeRevokeProductPaidPoints as revokeProductPaidPoints,
} from './visit-paid-points';
import { claimReferral, referralSummary } from './referral';
import { markReview, reviewPrompt } from './review-prompt';
import { acceptHouseRules, houseRulesForMember } from './house-rules';
import { popupSettingsForMember } from './popup-settings';
import {
  assertPriceCanOccupy,
  linkedSpaceIds,
  priceCategoriesFor,
  spaceAllowsSeat,
  spaceAllowsWhole,
} from './space-occupy';
import { bookingLabels, seatClashes, takenSeats, type TakenSeat } from './booking-seats';
import { isOnTime, isRoomRow, pickExpected } from './booking-arrival';
import { assertSeatAllowed, nextSeatFee, reservedSeatContext } from '../abonnement/reserved-seat-rules';
import { saleSnapshotFromPrice } from './sale-snapshot';
import { guestSeatEvent, releaseGuestSeat } from './guest-seat';
import { switchOpenSessionToSubscription } from './session-to-subscription';
import { syncAbonnementPayments } from '../abonnement/abonnement-revenue';
import { ladderFor, pricingNoticeKey } from './session-pricing';
import {
  computeRowPricing,
  peopleOf,
  DiscountPrice,
  loadPricingContext,
  memberDiscountPercent,
  pricingPayload,
  PricedJournalRow,
  promoShare,
} from './session-pricing-context';
import {
  LateBillingMode,
  lateAmountForMode,
  LatePaymentRow,
  latePaymentInfo,
  visitAmountAt,
} from './visit-amount';
import { appPromoUsage, GLOBAL_APP_PROMO_KEY } from './app-install-promo-usage';
import { PromotionService } from '../promotion/promotion.service';
import { StockService } from '../stock/stock.service';
import { counterOrderLine } from './gift-order';
import { orderUnitPrice } from '../product/order-price';
import { firstVisitTodayIds } from '../member/first-visit';
import { isOnSpaceWifi, wifiVerdict } from './wifi-presence';

export const roundsOfHashing = 10;
/** Two people chose the same place at once: the database keeps the first (anything else is rethrown) */
const seatJustTaken = (e: unknown): true => {
  if ((e as { code?: string })?.code === 'P2002') return true;
  throw e;
};
/** Re-check-in this soon after a checkout resumes the same visit. */
const REOPEN_WINDOW_MS = 59 * 60_000;
/** Product fields the admin order replies need: the photo stays out (it can be a large inline image). */
const ADMIN_ORDER_PRODUCT = { select: { name: true, sellingPrice: true, stock: true } } as const;

/** MemberLedger source of a fee kept when an accepted booking is cancelled. */
export const BOOKING_CANCEL_SOURCE = 'reservation-cancel';
/** MemberLedger source of the fee owed once the booker has arrived. */
export const BOOKING_ARRIVAL_SOURCE = 'reservation-fee';

/** Same as the « remember this phone » cookie (the longest a browser keeps one) */
const MEMBER_TOKEN_DAYS = 400;

@Injectable()
export class MobileService {
  private readonly sessionEndWarned = new Set<string>();
  private readonly bookingReminded = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly eventsGateway: EventsGateway,
    private readonly pushService: PushService,
    private readonly promotions: PromotionService,
    private readonly stock: StockService,
  ) {}

  @Cron(CronExpression.EVERY_10_MINUTES)
  async sweepExpiredSubscriptionSeats() {
    await this.releaseStaleBookings();
  }

  /**
   * Push + vibrate even if the PWA is closed: pack/tier ending soon, grace,
   * overtime surcharge and tier changes. Also pings admin journals.
   */
  @Cron(CronExpression.EVERY_MINUTE)
  async notifySessionsEndingSoon() {
    const now = new Date();
    await this.remindWaitingBookings(now).catch(() => null);
    const sessions = await this.prisma.journal.findMany({
      where: {
        leaveTime: null,
        isReservation: false,
        memberID: { not: null },
        // Include forgotten sessions from previous days
        registredTime: { gte: addDays(startOfDay(now), -2) },
      },
      include: {
        prices: true,
        members: {
          include: {
            group: true,
            organization: { select: { slug: true } },
          },
        },
      },
    });
    for (const session of sessions) {
      const memberId = session.memberID;
      if (!memberId) continue;
      const slug = session.members?.organization?.slug;
      const url = slug ? `/m/${slug}` : '/m';
      const ctx = await loadPricingContext(
        this.prisma,
        session.members?.organizationId,
      );
      const pricing = computeRowPricing(
        session as unknown as PricedJournalRow,
        ctx,
        now,
      );

      if (!pricing) {
        if (this.sessionEndWarned.has(session.id)) continue;
        if (session.registredTime < startOfDay(now)) continue;
        const enriched = await this.enrichSessionWithSeat(session as any);
        const remaining = enriched?.remainingMs;
        const warnMs = ctx.rules.sessionWarnBeforeMin * 60_000;
        if (remaining == null || remaining <= 0 || remaining > warnMs) {
          continue;
        }
        this.sessionEndWarned.add(session.id);
        await this.pushService.sendToMember(memberId, {
          title: 'Fin de session bientôt',
          body: `Il vous reste moins de ${ctx.rules.sessionWarnBeforeMin} minutes. Pensez à finaliser.`,
          tag: `session-end-${session.id}`,
          url,
          vibrate: [200, 80, 200, 80, 400],
          requireInteraction: true,
        });
        continue;
      }

      const key = pricingNoticeKey(pricing);
      if (!key || key === session.lastPricingNotice) continue;
      await this.prisma.journal.update({
        where: { id: session.id },
        data: { lastPricingNotice: key },
      });
      const message = this.pricingNoticeMessage(pricing, now);
      if (message) {
        await this.pushService.sendToMember(memberId, {
          ...message,
          tag: `session-pricing-${session.id}`,
          url,
          vibrate: [200, 80, 200, 80, 400],
          requireInteraction: true,
        });
      }
      this.eventsGateway.sendSessionPricingChanged({
        journalId: session.id,
        memberId,
        stage: pricing.stage,
        mode: pricing.mode,
        tierName: pricing.currentTier.name,
        amountDue: pricing.amountDue,
        extraAmount: pricing.extraAmount,
        overtimeMs: pricing.overtimeMs,
      });
    }
    if (this.sessionEndWarned.size > 400) {
      this.sessionEndWarned.clear();
    }
  }

  private pricingNoticeMessage(
    p: ReturnType<typeof computeRowPricing> & object,
    now: Date,
  ): { title: string; body: string } | null {
    const dt = (n: number | null | undefined) => `${(n ?? 0).toFixed(3)} DT`;
    const inMin = (at: number | null) =>
      at == null ? null : Math.max(1, Math.round((at - now.getTime()) / 60_000));
    const nextIn = inMin(p.nextChangeAt);
    const tier = p.currentTier.name;
    const nextLine =
      p.nextChangeAt && p.nextAmount != null
        ? p.nextTierName
          ? `Tarif ${p.nextTierName} (${dt(p.nextAmount)}) dans ${nextIn} min.`
          : `+${(p.nextAmount - p.amountDue).toFixed(3)} DT dans ${nextIn} min.`
        : '';
    switch (p.stage) {
      case 'WARNING':
        return {
          title: `Pass ${tier} : fin dans ${inMin(p.tierEndsAt)} min`,
          body: `${nextLine} Pensez au check-out si vous partez.`.trim(),
        };
      case 'GRACE':
        return {
          title:
            p.mode === 'AUTO' ? `Pass ${tier} terminé` : `Pass ${tier} dépassé`,
          body: nextLine || 'Pensez au check-out.',
        };
      case 'SURCHARGE':
        return {
          title: `Dépassement : +${p.extraAmount.toFixed(3)} DT`,
          body: `Total ${dt(p.amountDue)}. ${nextLine}`.trim(),
        };
      case 'NEXT_TIER':
      case 'WITHIN':
        return {
          title: `Tarif ${tier} appliqué`,
          body: `Montant actuel ${dt(p.amountDue)}.`,
        };
      case 'OVERTIME':
        return {
          title: 'Durée maximale dépassée',
          body: `Montant ${dt(p.amountDue)}. Pensez au check-out.`,
        };
      default:
        return null;
    }
  }

  private isPeriodKind(kind: 'HOURS_POOL' | 'SEMI_DAY' | 'FULL_DAY' | null) {
    return kind === 'SEMI_DAY' || kind === 'FULL_DAY';
  }

  private periodDailyQuotaHours(price: {
    durationHours?: number | null;
  }, kind: 'SEMI_DAY' | 'FULL_DAY') {
    if (price.durationHours && price.durationHours > 0) {
      return price.durationHours;
    }
    return kind === 'SEMI_DAY' ? 6 : 12;
  }

  /** Hours already consumed today from subscription sessions (open + closed). */
  private async dailySubscriptionUsedHours(
    memberId: string,
    priceId: string,
    now = new Date(),
  ) {
    const rows = await this.prisma.journal.findMany({
      where: {
        memberID: memberId,
        priceId,
        registredTime: {
          gte: startOfDay(now),
          lt: endOfDay(now),
        },
      },
      select: { registredTime: true, leaveTime: true },
    });
    let hours = 0;
    for (const row of rows) {
      const end = row.leaveTime ? new Date(row.leaveTime).getTime() : now.getTime();
      const start = new Date(row.registredTime).getTime();
      hours += Math.max(0, (end - start) / 3600_000);
    }
    return hours;
  }

  private priceHasSeatPrivilege(price: {
    reserveSeat?: boolean | null;
  } | null | undefined) {
    return !!price?.reserveSeat;
  }

  /** Dedicated desk held now (all day or within hour window). */
  private seatPrivilegeActiveNow(
    price: {
      reserveSeat?: boolean | null;
      reserveSeatFromHour?: number | null;
      reserveSeatToHour?: number | null;
    } | null | undefined,
    now = new Date(),
  ) {
    if (!this.priceHasSeatPrivilege(price)) return false;
    const from = price?.reserveSeatFromHour;
    const to = price?.reserveSeatToHour;
    if (from == null || to == null) return true;
    const h = now.getHours() + now.getMinutes() / 60;
    if (from === to) return true;
    if (from < to) return h >= from && h < to;
    // overnight window e.g. 22 → 6
    return h >= from || h < to;
  }

  private async releaseStaleBookings() {
    await this.prisma.seatBooking.deleteMany({
      where: {
        eventKey: 'collabora-hub',
        isPermanent: false,
        bookedAt: { lt: startOfDay(new Date()) },
      },
    });
    const permanent = await this.prisma.seatBooking.findMany({
      where: { eventKey: 'collabora-hub', isPermanent: true, isBooked: true },
    });
    for (const booking of permanent) {
      if (!booking.memberId) {
        await this.prisma.seatBooking.delete({ where: { id: booking.id } });
        continue;
      }
      const sub = await this.getActiveSubscription(booking.memberId);
      if (!sub) {
        await this.prisma.seatBooking.delete({ where: { id: booking.id } });
        continue;
      }
      const kind = sub.price ? this.subscriptionKind(sub.price) : null;
      const keepDedicated =
        !!sub.reservedSeatLabel &&
        this.seatPrivilegeActiveNow(sub.price as any);
      if (!keepDedicated) {
        await this.prisma.seatBooking.delete({ where: { id: booking.id } });
        continue;
      }
      if (
        sub.reservedSeatLabel &&
        (sub.reservedSeatLabel !== booking.seatId ||
          (sub.reservedSeatSpaceId &&
            sub.reservedSeatSpaceId !== booking.spaceId))
      ) {
        await this.prisma.seatBooking.delete({ where: { id: booking.id } });
      }
    }
  }

  private isOpenSpaceDay(price: {
    category?: string | null;
    billingUnit?: string | null;
  }) {
    return (
      price.category === PriceCategory.OPEN_SPACE &&
      price.billingUnit !== BillingUnit.HOURLY
    );
  }

  private inferSpaceCategory(name: string): PriceCategory {
    if (/salle|r[ée]union|meeting/i.test(name || '')) {
      return PriceCategory.SALLE;
    }
    if (/open|ouvert/i.test(name || '')) {
      return PriceCategory.OPEN_SPACE;
    }
    return PriceCategory.JOURNEE;
  }

  private spaceKind(space: {
    name?: string | null;
    category?: PriceCategory | null;
  }): PriceCategory {
    return space.category || this.inferSpaceCategory(space.name || '');
  }

  /** Quarter-hour billing, minimum 15 minutes. 1.5h stay → 1.5 × hourly rate. */
  private billableHours(from: Date, to: Date): number {
    const h = (to.getTime() - from.getTime()) / 3_600_000;
    return Math.max(0.25, Math.round(h * 4) / 4);
  }

  private isHourlyVisit(price: {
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

  private isFullDayPack(price: {
    category?: string | null;
    durationHours?: number | null;
  }) {
    if (price.category === PriceCategory.OPEN_SPACE) return false;
    return (price.durationHours || 0) >= 12;
  }

  private applyPercentOff(amount: number, percent: number) {
    if (!percent) return Math.round(amount * 100) / 100;
    return Math.round(amount * (1 - percent / 100) * 100) / 100;
  }

  private applyPromoValue(
    amount: number,
    valueKind: PromoValueKind,
    value: number,
  ) {
    if (!Number.isFinite(amount) || amount < 0) return amount;
    if (!Number.isFinite(value) || value <= 0) return amount;
    let next =
      valueKind === PromoValueKind.PERCENT
        ? amount * (1 - value / 100)
        : amount - value;
    if (next < 0) next = 0;
    return Math.round(next * 100) / 100;
  }

  /**
   * App-install promo for this tarif: an unused tarif-linked promo first, else the
   * global one if unused and in scope. Each promo is single-use per member.
   */
  private async resolveAppInstallPromo(
    memberId: string | null | undefined,
    priceId: string,
  ): Promise<{ valueKind: PromoValueKind; value: number; key: string } | null> {
    if (!memberId) return null;
    const member = await this.prisma.member.findUnique({
      where: { id: memberId },
      select: {
        appInstallPromoClaimedAt: true,
        appInstallPromosUsed: true,
        pwaInstalledAt: true,
        organizationId: true,
      },
    });
    // Promo only activates after the visitor has installed the PWA
    if (!member || !member.pwaInstalledAt) return null;
    const usage = appPromoUsage(member);
    if (usage.exhausted) return null;

    const facility = await this.prisma.facility.findFirst({
      where: { organizationId: member.organizationId },
      orderBy: { createdAt: 'asc' },
    });
    if (!facility) return null;

    const linked = await this.prisma.appInstallPromo.findFirst({
      where: {
        facilityId: facility.id,
        priceId,
        isActive: true,
        value: { gt: 0 },
        ...(usage.used.length ? { id: { notIn: usage.used } } : {}),
      },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
    if (linked) {
      return { valueKind: linked.valueKind, value: linked.value, key: linked.id };
    }

    if (
      !usage.isUsed(GLOBAL_APP_PROMO_KEY) &&
      facility.appInstallGlobalPromoActive &&
      facility.appInstallGlobalPromoValue != null &&
      facility.appInstallGlobalPromoValue > 0 &&
      facility.appInstallGlobalPromoKind
    ) {
      const scopes = facility.appInstallGlobalPromoScopes ?? [];
      if (scopes.length) {
        const price = await this.prisma.price.findUnique({
          where: { id: priceId },
          select: { category: true, categories: true, type: true, billingUnit: true },
        });
        if (!price || !priceCategoriesFor(price).some((c) => scopes.includes(c))) {
          return null;
        }
      }
      return {
        valueKind: facility.appInstallGlobalPromoKind,
        value: facility.appInstallGlobalPromoValue,
        key: GLOBAL_APP_PROMO_KEY,
      };
    }
    return null;
  }

  /**
   * Apply the one-time install promo, mark the member as claimed when a
   * discount lands, and return the snapshot to store on the sale.
   */
  private async applyAppPromo(
    memberId: string | null | undefined,
    priceId: string,
    amountAfterGroupDiscount: number,
  ): Promise<{
    amount: number;
    snapshot: {
      priceBeforePromo: number | null;
      promoDiscount: number | null;
      promoLabel: string | null;
    };
    /** PromotionUse of a flash tarif promo — link it to the visit once created */
    useId?: string | null;
  }> {
    const none = {
      amount: amountAfterGroupDiscount,
      snapshot: { priceBeforePromo: null, promoDiscount: null, promoLabel: null },
      useId: null,
    };
    const promo = await this.resolveAppInstallPromo(memberId, priceId);
    const next = promo
      ? this.applyPromoValue(amountAfterGroupDiscount, promo.valueKind, promo.value)
      : amountAfterGroupDiscount;
    if (!promo || !memberId || next >= amountAfterGroupDiscount - 0.001) {
      // No install promo: a live flash offer (golden card) on this tarif applies instead
      const deal = await this.promotions.priceDeal(priceId, amountAfterGroupDiscount, memberId);
      if (!deal) return none;
      const off = Math.round((amountAfterGroupDiscount - deal.amount) * 1000) / 1000;
      const use = await this.promotions.recordUse({
        promotionId: deal.promotionId,
        memberId,
        amount: deal.amount,
        discount: off,
      });
      return {
        useId: use.id,
        amount: deal.amount,
        snapshot: {
          priceBeforePromo: amountAfterGroupDiscount,
          promoDiscount: off,
          promoLabel: deal.label,
        },
      };
    }
    await this.prisma.member.update({
      where: { id: memberId },
      data: {
        appInstallPromoClaimedAt: new Date(),
        appInstallPromosUsed: { push: promo.key },
      },
    });
    return {
      amount: next,
      snapshot: {
        priceBeforePromo: amountAfterGroupDiscount,
        promoDiscount: Math.round((amountAfterGroupDiscount - next) * 1000) / 1000,
        promoLabel:
          promo.valueKind === PromoValueKind.PERCENT
            ? `Promo app −${promo.value} %`
            : `Promo app −${promo.value} DT`,
      },
    };
  }

  private async resolveVisitDiscount(
    memberId: string | null | undefined,
    price: DiscountPrice,
  ): Promise<{ percent: number; groupName: string | null }> {
    if (!memberId) return { percent: 0, groupName: null };
    const member = await this.prisma.member.findUnique({
      where: { id: memberId },
      include: { group: true },
    });
    if (!member) return { percent: 0, groupName: null };
    return {
      percent: memberDiscountPercent(member, price),
      groupName: member.group?.name || null,
    };
  }

  private seatBookKey(spaceId: string, label: string) {
    return `${spaceId}:${label}`;
  }

  private async resolveSeatRow(seatLabel: string, spaceId?: string) {
    const seats = await this.prisma.seat.findMany({
      where: {
        label: seatLabel,
        isActive: true,
        ...(spaceId ? { spaceId } : {}),
      },
      include: { table: true, space: true },
      orderBy: { createdAt: 'asc' },
    });
    return seats[0] || null;
  }

  private async openJournalIdForMember(memberId: string) {
    const j = await this.prisma.journal.findFirst({
      where: { memberID: memberId, leaveTime: null, isReservation: false },
      orderBy: { registredTime: 'desc' },
      select: { id: true },
    });
    return j?.id || null;
  }

  private async attachSpaceSnapshotToJournal(
    journalId: string | null | undefined,
    spaceId?: string | null,
  ) {
    if (!journalId || !spaceId) return;
    const space = await this.prisma.space.findUnique({
      where: { id: spaceId },
      select: { id: true, name: true },
    });
    if (!space) return;
    await this.prisma.journal.update({
      where: { id: journalId },
      data: { spaceId: space.id, spaceName: space.name },
    });
  }

  private async recordSeatStay(input: {
    type: 'seat.assigned' | 'seat.moved' | 'seat.released';
    memberId?: string | null;
    seatId: string;
    journalId?: string | null;
    meta?: Record<string, unknown>;
  }) {
    if (!input.memberId && !input.seatId) return;
    await this.prisma.opsEvent.create({
      data: {
        type: input.type,
        memberId: input.memberId || undefined,
        seatId: input.seatId,
        journalId: input.journalId || undefined,
        meta: (input.meta || {}) as never,
      },
    });
  }

  private async snapshotAndReleaseSeats(
    memberId: string,
    where: { isPermanent?: boolean | { equals?: boolean } },
    journalId?: string | null,
  ) {
    const current = await this.prisma.seatBooking.findMany({
      where: {
        memberId,
        isBooked: true,
        eventKey: 'collabora-hub',
        ...where,
      },
      include: { space: { select: { name: true } } },
    });
    for (const b of current) {
      await this.recordSeatStay({
        type: 'seat.released',
        memberId,
        seatId: b.seatId,
        journalId: journalId || undefined,
        meta: {
          spaceId: b.spaceId,
          spaceName: b.space?.name || null,
          reason: 'checkout',
        },
      });
    }
    if (current.length) {
      await this.prisma.seatBooking.deleteMany({
        where: { id: { in: current.map((b) => b.id) } },
      });
    }
  }

  private async seatOccupants(labels: string[], spaceId?: string) {
    if (!labels.length) return [];
    const taken = await this.prisma.seatBooking.findMany({
      where: {
        eventKey: 'collabora-hub',
        isBooked: true,
        seatId: { in: labels },
        ...(spaceId ? { spaceId } : {}),
      },
      include: { member: true },
    });
    if (!taken.length) return [];
    const seats = await this.prisma.seat.findMany({
      where: {
        isActive: true,
        OR: taken.map((t) => ({ label: t.seatId, spaceId: t.spaceId })),
      },
      include: { space: true },
    });
    const spaceByKey = new Map(
      seats.map((s) => [
        this.seatBookKey(s.spaceId, s.label),
        s.space?.name || null,
      ]),
    );
    return taken.map((t) => ({
      memberId: t.memberId,
      name: t.member
        ? [t.member.firstName, t.member.lastName].filter(Boolean).join(' ') ||
          t.member.phone ||
          'Visiteur'
        : 'Visiteur',
      seatLabel: t.seatId,
      spaceName: spaceByKey.get(this.seatBookKey(t.spaceId, t.seatId)) || null,
    }));
  }

  private async throwOccupied(
    message: string,
    labels: string[],
    spaceId?: string,
  ): Promise<never> {
    const occupants = await this.seatOccupants(labels, spaceId);
    throw new ConflictException({ message, occupants });
  }

  private subscriptionKind(price: {
    category?: string | null;
    type?: string;
    billingUnit?: string | null;
    durationHours?: number | null;
  }): 'HOURS_POOL' | 'SEMI_DAY' | 'FULL_DAY' | null {
    if (
      price.category !== PriceCategory.ABONNEMENT &&
      price.type !== 'abonnement'
    ) {
      return null;
    }
    if (price.billingUnit === BillingUnit.HOURLY) return 'HOURS_POOL';
    if ((price.durationHours || 0) <= 6) return 'SEMI_DAY';
    return 'FULL_DAY';
  }

  private mapOrder(r: {
    id: string;
    quantite: number;
    status: ProductOrderStatus | string;
    isPayed: boolean;
    createdAt: Date;
    unitPrice?: number | null;
    product?: {
      name?: string;
      sellingPrice?: number;
      img?: string | null;
    } | null;
  }) {
    return {
      id: r.id,
      productName: r.product?.name || 'Produit',
      quantity: r.quantite,
      amount: orderUnitPrice(r) * r.quantite,
      img: r.product?.img || null,
      status: r.status,
      isPayed: r.isPayed,
      createdAt: r.createdAt,
      canEdit: r.status === ProductOrderStatus.PENDING,
      canCancel:
        r.status === ProductOrderStatus.PENDING ||
        r.status === ProductOrderStatus.CONFIRMED,
    };
  }

  normalizePhone(phone: string): string {
    return phone.replace(/\D/g, '');
  }

  private parseTunisiaPhone(raw: string): string {
    const phone = parseTunisiaPhoneOrNull(raw);
    if (!phone) {
      throw new BadRequestException(
        'Seuls les numéros tunisiens (+216) sont acceptés',
      );
    }
    return phone;
  }

  private phoneLookupVariants(phone: string): string[] {
    return phoneLookupVariants(phone);
  }

  private async findMemberByPhone(phone: string, organizationId: string) {
    return findMemberByPhone(this.prisma, phone, organizationId);
  }

  private phonesEqual(stored: string | null | undefined, submitted: string) {
    if (!stored) return false;
    const a = new Set(this.phoneLookupVariants(stored));
    return this.phoneLookupVariants(submitted).some((v) => a.has(v));
  }

  /** Visible in admin members + community + staff conversations. */
  private async activateMemberPresence(member: {
    id: string;
    organizationId: string;
    isActive: boolean;
    visitorNumber: number | null;
    ref?: string | null;
    showInDirectory: boolean | null;
    plan: Subscription | null;
    firstName?: string | null;
    lastName?: string | null;
    phone?: string | null;
    avatarUrl?: string | null;
  }) {
    const updates: {
      isActive?: boolean;
      visitorNumber?: number;
      showInDirectory?: boolean;
      plan?: Subscription;
    } = {};
    if (!member.isActive) updates.isActive = true;
    if (member.visitorNumber == null) {
      updates.visitorNumber = await this.nextVisitorNumber(
        member.organizationId,
      );
    }
    if (!member.showInDirectory) updates.showInDirectory = true;
    if (!member.plan) updates.plan = Subscription.Journal;
    const updated =
      Object.keys(updates).length > 0
        ? await this.prisma.member.update({
            where: { id: member.id },
            data: updates,
          })
        : member;
    await this.ensureStaffWelcome(updated);
    return updated;
  }

  private async ensureStaffWelcome(member: {
    id: string;
    firstName?: string | null;
    lastName?: string | null;
    phone?: string | null;
    visitorNumber?: number | null;
    ref?: string | null;
    avatarUrl?: string | null;
  }) {
    const existing = await this.prisma.staffMessage.findFirst({
      where: { toMemberId: member.id },
      select: { id: true },
    });
    if (existing) return;
    const created = await this.prisma.staffMessage.create({
      data: {
        toMemberId: member.id,
        direction: 'TO_STAFF',
        text: 'Nouveau visiteur connecté depuis mobile.',
      },
    });
    const memberName =
      [member.firstName, member.lastName].filter(Boolean).join(' ') ||
      member.firstName ||
      'Visiteur';
    this.eventsGateway.sendStaffMessage({
      id: created.id,
      memberId: member.id,
      toMemberId: member.id,
      text: created.text,
      createdAt: created.createdAt,
      direction: 'TO_STAFF',
      from: member.firstName || 'Visiteur',
      memberName,
      visitorNumber: member.visitorNumber,
      ref: member.ref,
      phone: member.phone,
      avatarUrl: member.avatarUrl,
    });
    this.eventsGateway.sendTableUpdates({
      type: 'staff_message',
      memberId: member.id,
      messageId: created.id,
      direction: 'TO_STAFF',
    });
  }

  async resolveOrganizationBySlug(orgSlug?: string) {
    if (!orgSlug) {
      throw new BadRequestException('Organisation (orgSlug) requise');
    }
    const org = await this.prisma.organization.findUnique({
      where: { slug: orgSlug },
      include: {
        facilities: { orderBy: { createdAt: 'asc' }, take: 1 },
      },
    });
    if (!org) throw new NotFoundException('Organisation introuvable');
    if (!org.isActive) {
      throw new BadRequestException('Cette organisation est désactivée');
    }
    return org;
  }

  async resolveFacilityBySlug(orgSlug?: string) {
    if (orgSlug) {
      const org = await this.resolveOrganizationBySlug(orgSlug);
      const facility = org.facilities[0];
      if (!facility) {
        throw new NotFoundException('Aucun espace pour cette organisation');
      }
      return facility;
    }
    return this.prisma.facility.findFirst({
      orderBy: { createdAt: 'asc' },
    });
  }

  private readonly attempts = new LoginAttempts();

  private async signMemberToken(memberId: string, phone: string | null) {
    const member = await this.prisma.member.findUnique({
      where: { id: memberId },
      select: { sessionVersion: true },
    });
    return this.jwtService.signAsync(
      { sub: memberId, phone, kind: 'member', v: member?.sessionVersion ?? 0 },
      {
        secret: process.env.JWT_ACCESS_SECRET,
        expiresIn: MEMBER_TOKEN_DAYS * 86_400,
      },
    );
  }

  /** The member a visitor token belongs to, or null. Made before the last PIN change = refused. */
  private async memberFromToken(authorization?: string, opts: { expired?: boolean } = {}) {
    const [type, token] = (authorization || '').split(' ');
    if (type !== 'Bearer' || !token) return null;
    let payload: { sub?: string; kind?: string; v?: number; iat?: number };
    try {
      payload = this.jwtService.verify(token, {
        secret: process.env.JWT_ACCESS_SECRET,
        ignoreExpiration: !!opts.expired,
      });
    } catch {
      return null;
    }
    if (payload?.kind !== 'member' || !payload.sub) return null;
    if (Date.now() / 1000 - (payload.iat ?? 0) > MEMBER_TOKEN_DAYS * 86_400) return null;
    const member = await this.prisma.member.findUnique({ where: { id: payload.sub } });
    if (!member || member.deletedAt || member.sessionVersion !== (payload.v ?? 0)) return null;
    return member;
  }

  /**
   * New token for a phone already signed in: from its old one (the first ones lasted
   * 7 days), or from the phone number when the account has no PIN or password.
   */
  async renewMemberToken(authorization: string | undefined, dto: { memberId?: string; phone?: string }) {
    const known = await this.memberFromToken(authorization, { expired: true });
    if (known && known.id === dto.memberId) {
      return { accessToken: await this.signMemberToken(known.id, known.phone) };
    }
    const member = dto.memberId
      ? await this.prisma.member.findUnique({ where: { id: dto.memberId } })
      : null;
    if (
      !member ||
      member.deletedAt ||
      member.pinHash ||
      member.passwordHash ||
      !dto.phone ||
      !this.phonesEqual(member.phone, dto.phone)
    ) {
      throw new UnauthorizedException('Reconnecte-toi avec ton numéro');
    }
    return { accessToken: await this.signMemberToken(member.id, member.phone) };
  }

  /** A phone number alone never opens an account that has a PIN or a password. */
  private assertOpensByPhone(member: { pinHash?: string | null; passwordHash?: string | null }) {
    if (member.pinHash) {
      throw new BadRequestException('Ce compte utilise un PIN — saisissez votre code PIN');
    }
    if (member.passwordHash) {
      throw new BadRequestException('Ce compte a un mot de passe — connectez-vous');
    }
  }

  private async checkPassword(member: { id: string; passwordHash: string | null }, password: string) {
    this.attempts.take(`password:${member.id}`);
    if (!(await bcrypt.compare(password, member.passwordHash!))) {
      throw new UnauthorizedException('Invalid phone or password');
    }
    this.attempts.clear(`password:${member.id}`);
  }

  private async nextVisitorNumber(organizationId: string): Promise<number> {
    return nextVisitorNumber(this.prisma, organizationId);
  }

  private async ensureVisitorIdentity(
    member: {
      id: string;
      organizationId: string;
      firstName: string | null;
      visitorNumber: number | null;
      ref?: string | null;
      plan: Subscription | null;
      passwordHash: string | null;
    },
    opts: { requirePassword: boolean; firstName?: string; lastName?: string },
  ) {
    const updates: {
      visitorNumber?: number;
      firstName?: string;
      lastName?: string;
      plan?: Subscription;
    } = {};

    if (member.visitorNumber == null) {
      updates.visitorNumber = await this.nextVisitorNumber(
        member.organizationId,
      );
    }

    // A real name replaces an empty or invented one, never another real name
    const firstName = opts.firstName?.trim();
    if (firstName && (opts.requirePassword || !realName(member.firstName))) {
      updates.firstName = firstName;
      if (opts.lastName?.trim()) updates.lastName = opts.lastName.trim();
    }

    if (Object.keys(updates).length === 0) {
      return this.prisma.member.findUnique({ where: { id: member.id } });
    }

    return this.prisma.member.update({
      where: { id: member.id },
      data: updates,
    });
  }

  async register(dto: MobileRegisterDto) {
    const org = await this.resolveOrganizationBySlug(
      (dto as { orgSlug?: string }).orgSlug,
    );
    const phone = this.normalizePhone(dto.phone);
    if (!phone) {
      throw new BadRequestException('Phone number is required');
    }
    if (dto.requirePassword && !dto.password) {
      throw new BadRequestException(
        'Password is required for subscription signup',
      );
    }

    const existing = await this.findMemberByPhone(phone, org.id);
    if (existing) {
      if (existing.pinHash || !dto.password) this.assertOpensByPhone(existing);
      if (dto.password) {
        if (!existing.passwordHash) {
          const passwordHash = await bcrypt.hash(dto.password, roundsOfHashing);
          await this.prisma.member.update({
            where: { id: existing.id },
            data: {
              passwordHash,
              isActive: true,
              plan: dto.requirePassword
                ? Subscription.Membership
                : existing.plan,
            },
          });
        } else {
          await this.checkPassword(existing, dto.password);
        }
      }

      const refreshed = await this.ensureVisitorIdentity(
        { ...existing, passwordHash: existing.passwordHash },
        {
          requirePassword: dto.requirePassword,
          firstName: dto.firstName,
        },
      );
      const member = refreshed || existing;
      const accessToken = await this.signMemberToken(member.id, member.phone);
      return { member: this.sanitizeMember(member as any), accessToken };
    }

    const passwordHash = dto.password
      ? await bcrypt.hash(dto.password, roundsOfHashing)
      : null;

    const visitorNumber = await this.nextVisitorNumber(org.id);
    const firstName = dto.firstName?.trim() || null;

    const member = await createMember(this.prisma, {
      data: {
        organizationId: org.id,
        phone,
        passwordHash,
        firstName,
        visitorNumber,
        credits: 0,
        isActive: true,
        openToCollaboration: true,
        showInDirectory: true,
        plan: dto.requirePassword
          ? Subscription.Membership
          : Subscription.Journal,
      },
    });

    const accessToken = await this.signMemberToken(member.id, member.phone);
    return { member: this.sanitizeMember(member), accessToken };
  }

  async quickRegister(dto: QuickRegisterDto) {
    const org = await this.resolveOrganizationBySlug(dto.orgSlug);
    await this.resolveFacilityBySlug(dto.orgSlug);
    const firstName = (dto.firstName || '').trim();
    // One word typed in « Prénom et nom »: older app versions send it twice
    const typedLast = (dto.lastName || '').trim();
    const lastName = typedLast === firstName ? null : typedLast || null;
    if (!firstName) throw new BadRequestException('Indiquez votre prénom');
    const phone = this.parseTunisiaPhone(dto.phone);
    let member = await this.findMemberByPhone(phone, org.id);
    if (member) {
      this.assertOpensByPhone(member);
      // Known visitor: their name stays, only a missing one is filled in
      const named = !!realName(member.firstName);
      member = await this.prisma.member.update({
        where: { id: member.id },
        data: {
          firstName: named ? undefined : firstName,
          lastName: named ? undefined : lastName,
          phone,
          visitorNumber:
            member.visitorNumber == null
              ? await this.nextVisitorNumber(org.id)
              : undefined,
          isActive: true,
        },
      });
    } else {
      member = await createMember(this.prisma, {
        data: {
          organizationId: org.id,
          phone,
          firstName,
          lastName,
          visitorNumber: await this.nextVisitorNumber(org.id),
          credits: 0,
          isActive: true,
          plan: Subscription.Journal,
          openToCollaboration: true,
          showInDirectory: true,
        },
      });
    }
    member = (await this.activateMemberPresence(member)) as typeof member;
    const accessToken = await this.signMemberToken(member.id, member.phone);
    return { member: this.sanitizeMember(member as any), accessToken };
  }

  async login(dto: MobileLoginDto) {
    const orgSlug = (dto as { orgSlug?: string }).orgSlug;
    const org = await this.resolveOrganizationBySlug(orgSlug);
    const member = await this.findMemberByPhone(dto.phone, org.id);
    if (!member) {
      throw new NotFoundException('Member not found');
    }
    // PIN accounts must use pin-login (not passwordless phone resume)
    if (member.pinHash) {
      throw new BadRequestException(
        'Ce compte utilise un PIN — saisissez votre code PIN',
      );
    }
    if (member.passwordHash) {
      if (!dto.password) {
        throw new BadRequestException('Password required');
      }
      await this.checkPassword(member, dto.password);
    }
    const ensured = await this.ensureVisitorIdentity(member, {
      requirePassword: !!member.passwordHash,
    });
    const present = await this.activateMemberPresence(ensured || member);
    const accessToken = await this.signMemberToken(
      present.id,
      present.phone,
    );
    return {
      member: this.sanitizeMember(present as any),
      accessToken,
    };
  }

  private sanitizeMember(member: {
    id: string;
    phone: string | null;
    firstName: string | null;
    lastName: string | null;
    plan: Subscription | null;
    isActive: boolean;
    visitorNumber?: number | null;
    ref?: string | null;
    passwordHash?: string | null;
    pinHash?: string | null;
    bio?: string | null;
    functionality?: string | null;
    avatarUrl?: string | null;
    email?: string | null;
    skills?: string[] | null;
    services?: string[] | null;
    linkedinUrl?: string | null;
    openToCollaboration?: boolean | null;
    showInDirectory?: boolean | null;
    availability?: MemberAvailability | null;
    lookingFor?: string[] | null;
    todayFocus?: string | null;
    todayFocusAt?: Date | null;
    shareAttendance?: boolean | null;
    appInstallPromoClaimedAt?: Date | null;
    appInstallPromosUsed?: string[] | null;
    pwaInstalledAt?: Date | null;
    points?: number | null;
  }) {
    const promoUsage = appPromoUsage(member);
    // "Focus du jour" expires daily
    const focusFresh =
      !!member.todayFocus &&
      !!member.todayFocusAt &&
      member.todayFocusAt >= startOfDay(new Date());
    return {
      id: member.id,
      phone: member.phone,
      firstName: member.firstName,
      lastName: member.lastName,
      plan: member.plan,
      isActive: member.isActive,
      visitorNumber: member.visitorNumber ?? null,
      ref: member.ref ?? null,
      isSubscribed:
        member.plan === Subscription.Membership || !!member.passwordHash,
      hasPin: !!member.pinHash,
      bio: member.bio || null,
      functionality: member.functionality || null,
      avatarUrl: member.avatarUrl || null,
      email: member.email || null,
      skills: member.skills || [],
      services: member.services || [],
      linkedinUrl: member.linkedinUrl || null,
      openToCollaboration: !!member.openToCollaboration,
      showInDirectory: !!member.showInDirectory,
      availability: member.availability ?? null,
      lookingFor: member.lookingFor || [],
      todayFocus: focusFresh ? member.todayFocus! : null,
      shareAttendance: !!member.shareAttendance,
      points: member.points ?? 0,
      appInstallPromoClaimedAt: member.appInstallPromoClaimedAt
        ? member.appInstallPromoClaimedAt.toISOString?.() ??
          String(member.appInstallPromoClaimedAt)
        : null,
      pwaInstalledAt: member.pwaInstalledAt
        ? member.pwaInstalledAt.toISOString?.() ?? String(member.pwaInstalledAt)
        : null,
      appInstallPromosUsed: promoUsage.used,
      appInstallPromoEligible: !promoUsage.exhausted,
      appInstallPromoActive: !promoUsage.exhausted && !!member.pwaInstalledAt,
    };
  }

  private hashToken(raw: string) {
    return createHash('sha256').update(raw).digest('hex');
  }

  private makeShortCode() {
    return String(Math.floor(100000 + Math.random() * 900000));
  }

  /** Visitor app: only for the account this phone is signed in to. */
  async setOwnPin(authorization: string | undefined, dto: { memberId: string; pin: string }) {
    const me = await this.memberFromToken(authorization);
    if (!me || me.id !== dto.memberId) {
      throw new UnauthorizedException('Reconnecte-toi avec ton numéro, puis réessaie');
    }
    return this.setPin(dto);
  }

  async setPin(dto: { memberId: string; pin: string }) {
    const pin = (dto.pin || '').trim();
    if (!/^\d{4}$/.test(pin)) {
      throw new BadRequestException('Le code PIN doit contenir 4 chiffres');
    }
    const member = await this.prisma.member.findUnique({
      where: { id: dto.memberId },
    });
    if (!member) throw new NotFoundException('Membre introuvable');
    const pinHash = await bcrypt.hash(pin, roundsOfHashing);
    const updated = await this.prisma.member.update({
      where: { id: member.id },
      // Other phones signed in to this account are signed out
      data: { pinHash, sessionVersion: { increment: 1 } },
    });
    this.attempts.clear(`pin:${member.id}`);
    const accessToken = await this.signMemberToken(updated.id, updated.phone);
    return { member: this.sanitizeMember(updated as any), accessToken };
  }

  async loginWithPin(dto: { phone: string; pin: string; orgSlug?: string }) {
    const pin = (dto.pin || '').trim();
    if (!/^\d{4}$/.test(pin)) {
      throw new BadRequestException('Le code PIN doit contenir 4 chiffres');
    }
    const org = await this.resolveOrganizationBySlug(dto.orgSlug);
    const phone = this.parseTunisiaPhone(dto.phone);
    const member = await this.findMemberByPhone(phone, org.id);
    if (!member) throw new NotFoundException('Numéro inconnu');
    if (!member.pinHash) {
      throw new BadRequestException(
        'Aucun code PIN défini — utilisez un lien de récupération à l’accueil',
      );
    }
    this.attempts.take(`pin:${member.id}`);
    const ok = await bcrypt.compare(pin, member.pinHash);
    if (!ok) throw new UnauthorizedException('PIN incorrect');
    this.attempts.clear(`pin:${member.id}`);
    const activated = await this.activateMemberPresence(member);
    const accessToken = await this.signMemberToken(
      activated.id,
      activated.phone,
    );
    return { member: this.sanitizeMember(activated as any), accessToken };
  }

  async createLoginToken(memberId: string, opts?: { hours?: number }) {
    const member = await this.prisma.member.findUnique({
      where: { id: memberId },
    });
    if (!member) throw new NotFoundException('Membre introuvable');
    const rawToken = randomBytes(32).toString('hex');
    const shortCode = this.makeShortCode();
    const hours = opts?.hours ?? 48;
    const expiresAt = addHours(new Date(), hours);
    await this.prisma.memberLoginToken.create({
      data: {
        memberId,
        tokenHash: this.hashToken(rawToken),
        shortCode,
        expiresAt,
      },
    });
    return {
      token: rawToken,
      shortCode,
      expiresAt,
      member: this.sanitizeMember(member as any),
    };
  }

  async consumeLoginToken(dto: {
    token?: string;
    shortCode?: string;
    phone?: string;
    orgSlug?: string;
  }) {
    const now = new Date();
    let row:
      | {
          id: string;
          memberId: string;
          expiresAt: Date;
          usedAt: Date | null;
          member: any;
        }
      | null = null;

    if (dto.token) {
      if (!dto.phone) {
        throw new BadRequestException('Confirmez votre numéro de téléphone');
      }
      row = await this.prisma.memberLoginToken.findUnique({
        where: { tokenHash: this.hashToken(dto.token.trim()) },
        include: { member: true },
      });
      if (dto.orgSlug && row?.member) {
        const org = await this.resolveOrganizationBySlug(dto.orgSlug);
        if (row.member.organizationId !== org.id) {
          throw new UnauthorizedException('Lien invalide pour cette organisation');
        }
      }
      if (row?.member) {
        const phone = this.parseTunisiaPhone(dto.phone);
        if (!this.phonesEqual(row.member.phone, phone)) {
          throw new UnauthorizedException(
            'Ce numéro ne correspond pas à ce profil',
          );
        }
      }
    } else if (dto.shortCode) {
      const code = dto.shortCode.trim();
      if (!/^\d{6}$/.test(code)) {
        throw new BadRequestException('Code à 6 chiffres invalide');
      }
      if (!dto.phone) {
        throw new BadRequestException('Téléphone requis avec le code');
      }
      const org = await this.resolveOrganizationBySlug(dto.orgSlug);
      const phone = this.parseTunisiaPhone(dto.phone);
      const member = await this.findMemberByPhone(phone, org.id);
      if (!member) throw new NotFoundException('Numéro inconnu');
      this.attempts.take(`code:${member.id}`);
      row = await this.prisma.memberLoginToken.findFirst({
        where: {
          memberId: member.id,
          shortCode: code,
          usedAt: null,
          expiresAt: { gt: now },
        },
        include: { member: true },
        orderBy: { createdAt: 'desc' },
      });
      if (row) this.attempts.clear(`code:${member.id}`);
    } else {
      throw new BadRequestException('Token ou code requis');
    }

    if (!row) throw new UnauthorizedException('Lien ou code invalide');
    if (row.usedAt) throw new BadRequestException('Lien déjà utilisé');
    if (row.expiresAt.getTime() < now.getTime()) {
      throw new BadRequestException('Lien expiré');
    }
    await this.prisma.memberLoginToken.update({
      where: { id: row.id },
      data: { usedAt: now },
    });
    const activated = await this.activateMemberPresence(row.member);
    const accessToken = await this.signMemberToken(
      activated.id,
      activated.phone,
    );
    return {
      member: this.sanitizeMember(activated as any),
      accessToken,
      needsPin: false,
    };
  }

  private hoursRemainingOnSub(sub: {
    hoursQuota?: number | null;
    hoursUsed?: number | null;
    price?: {
      category?: string | null;
      type?: string;
      billingUnit?: string | null;
      durationHours?: number | null;
    } | null;
  }) {
    if (this.subscriptionKind(sub.price || {}) !== 'HOURS_POOL') return null;
    return Math.max(
      0,
      (sub.hoursQuota || sub.price?.durationHours || 0) - (sub.hoursUsed || 0),
    );
  }

  private isHoursPoolExhausted(sub: {
    hoursQuota?: number | null;
    hoursUsed?: number | null;
    price?: {
      category?: string | null;
      type?: string;
      billingUnit?: string | null;
      durationHours?: number | null;
    } | null;
  }) {
    const left = this.hoursRemainingOnSub(sub);
    return left !== null && left <= 0;
  }

  async getActiveSubscription(memberId: string) {
    const now = new Date();
    // Inclusive calendar day: leaveDate on day D is valid until end of D
    // (UI shows "1 j. restant" on that day; timestamp `gt: now` expired at midnight).
    const dayStart = startOfDay(now);
    const candidates = await this.prisma.abonnement.findMany({
      where: {
        memberID: memberId,
        registredDate: { lte: now },
        OR: [{ leaveDate: null }, { leaveDate: { gte: dayStart } }],
      },
      include: { price: true },
      orderBy: { leaveDate: 'desc' },
    });
    const exhausted: string[] = [];
    for (const sub of candidates) {
      if (this.isHoursPoolExhausted(sub)) {
        exhausted.push(sub.id);
        continue;
      }
      if (exhausted.length) {
        await this.prisma.abonnement.updateMany({
          where: { id: { in: exhausted } },
          data: { leaveDate: now },
        });
      }
      return sub;
    }
    if (exhausted.length) {
      await this.prisma.abonnement.updateMany({
        where: { id: { in: exhausted } },
        data: { leaveDate: now },
      });
      await this.prisma.member.update({
        where: { id: memberId },
        data: { plan: Subscription.Journal },
      });
    }
    return null;
  }

  /**
   * Today's reservation this member has not arrived for: the app booking and / or
   * the Journal line waiting for them (reception books without an app booking).
   */
  private async expectedToday(memberId: string, journalId?: string) {
    const now = new Date();
    const day = { gte: startOfDay(now), lte: endOfDay(now) };
    const [bookings, rows] = await Promise.all([
      this.prisma.bookingRequest.findMany({
        where: { memberId, status: VisitRequestStatus.APPROVED, startAt: day },
      }),
      this.prisma.journal.findMany({
        where: { memberID: memberId, isReservation: true, hiddenAt: null, registredTime: day },
        include: { prices: true },
      }),
    ]);
    const slots = rows.map((row) => ({
      row,
      booking: bookings.find((b) => b.journalId === row.id) ?? null,
      journalId: row.id,
      startAt: row.registredTime,
      // Reception's reservations have no end: valid all day
      endAt: row.leaveTime ?? day.lte,
    }));
    if (journalId) return slots.find((s) => s.journalId === journalId) ?? null;
    // A desk room / seat of the slot comes before rooms booked for later
    const seats = slots.filter((s) => !isRoomRow(s.row));
    const roomsNow = slots.filter((s) => isRoomRow(s.row) && isOnTime(s, now) && s.endAt > now);
    return pickExpected(roomsNow, now) ?? pickExpected(seats, now);
  }

  /** Today's app booking shown on the member's home until they arrive. */
  private async homeBooking(memberId: string) {
    const now = new Date();
    const bookings = await this.prisma.bookingRequest.findMany({
      where: {
        memberId,
        status: VisitRequestStatus.APPROVED,
        startAt: { gte: startOfDay(now), lte: endOfDay(now) },
        endAt: { gt: now },
      },
    });
    if (!bookings.length) return null;
    const waiting = await this.prisma.journal.findMany({
      where: { id: { in: bookings.map((b) => b.journalId).filter((v): v is string => !!v) }, isReservation: true },
      select: { id: true },
    });
    const open = new Set(waiting.map((j) => j.id));
    const b = pickExpected(bookings.filter((x) => x.journalId && open.has(x.journalId)), now);
    if (!b) return null;
    return {
      id: b.id,
      kind: b.kind,
      spaceName: b.spaceName,
      seatLabels: bookingLabels(b),
      startAt: b.startAt,
      endAt: b.endAt,
      waitingSince: b.waitingSince,
    };
  }

  /** The visit row of a check-in: the reservation's own line when there is one, else a new line. */
  private async openVisit(
    memberId: string,
    expected: Awaited<ReturnType<MobileService['expectedToday']>>,
    data: Prisma.JournalUncheckedCreateInput,
  ) {
    const include = { prices: true, members: { include: { group: true } } } as const;
    const line = expected && !isRoomRow(expected.row) ? expected.row : null;
    if (!line) {
      const journal = await this.prisma.journal.create({ data, include });
      return { journal, undo: () => this.prisma.journal.delete({ where: { id: journal.id } }) };
    }
    const fresh = {
      fixedPriceId: null,
      fixedServiceName: null,
      fixedDurationHours: null,
      fixedAmount: null,
      fixedAt: null,
      pricingMode: 'FIXED' as const,
      ...data,
      groupVisitId: data.groupVisitId ?? line.groupVisitId,
    };
    // Two check-ins at the same moment: one wins
    const { count } = await this.prisma.journal.updateMany({
      where: { id: line.id, isReservation: true },
      data: fresh,
    });
    if (!count) throw new ConflictException('Session déjà en cours');
    const journal = await this.prisma.journal.findUniqueOrThrow({ where: { id: line.id }, include });
    const before = Object.fromEntries(Object.keys(fresh).map((k) => [k, line[k as keyof typeof line]]));
    return {
      journal,
      undo: () => this.prisma.journal.update({ where: { id: line.id }, data: before as Prisma.JournalUncheckedUpdateInput }),
    };
  }

  /** The booker is here: the reservation fee becomes due (once), collected with the visit in « Régler ». */
  private async chargeBookingFee(booking: { id: string; memberId: string; fee: number; startAt: Date } | null | undefined) {
    if (!booking || !(booking.fee > 0.009)) return;
    const at = booking.startAt.toLocaleString('fr-FR', {
      timeZone: 'Africa/Tunis',
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
    await this.prisma.$transaction(async (tx) => {
      const id = randomUUID();
      const { count } = await tx.bookingRequest.updateMany({
        where: { id: booking.id, feeLedgerId: null },
        data: { feeLedgerId: id },
      });
      if (!count) return;
      await tx.memberLedger.create({
        data: {
          id,
          memberId: booking.memberId,
          kind: LedgerKind.CREDIT,
          amount: booking.fee,
          note: `Frais de réservation · ${at}`,
          source: BOOKING_ARRIVAL_SOURCE,
        },
      });
    });
  }

  /** Booked seat, unless someone sits there or booked it until this slot (early arrival). */
  private async bookedSeatIfFree(
    booking: Prisma.BookingRequestGetPayload<object> | null | undefined,
    organizationId?: string,
  ): Promise<{ label: string; spaceId: string } | null> {
    if (!booking || booking.kind !== BookingRequestKind.SEAT) return null;
    const label = bookingLabels(booking)[0];
    const spaceId = booking.seatSpaceId || booking.spaceId;
    if (!label || !spaceId) return null;
    const taken = await this.prisma.seatBooking.findFirst({
      where: { eventKey: 'collabora-hub', isBooked: true, spaceId, seatId: label },
      select: { memberId: true },
    });
    if (taken && taken.memberId !== booking.memberId) return null;
    const now = new Date();
    if (booking.startAt > now) {
      const { seats } = await this.slotOccupancy(organizationId, now, booking.startAt, {
        bookingId: booking.id,
        memberId: booking.memberId,
      });
      if (seatClashes(seats, spaceId, [label]).length) return null;
    }
    return { label, spaceId };
  }

  /** Seats the arriving booker; the other places of the booking follow when they are free. */
  private async takeBookedSeats(
    memberId: string,
    first: { label: string; spaceId: string },
    booking: { seatLabel: string | null; seatLabels: string[] } | null | undefined,
  ) {
    const labels = [...new Set([first.label, ...(booking ? bookingLabels(booking) : [])])];
    for (const [i, label] of labels.entries()) {
      try {
        await this.bookSeatForMember(memberId, label, { spaceId: first.spaceId, keepExisting: i > 0 });
      } catch {
        /* seat taken meanwhile — reception assigns one */
      }
    }
  }

  /** Already here when the reservation starts: its line folds into the running visit. */
  private async foldReservation(
    expected: NonNullable<Awaited<ReturnType<MobileService['expectedToday']>>>,
    visitId: string,
  ) {
    const { row, booking } = expected;
    if (!booking || isRoomRow(row)) return false;
    const done = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.journal.deleteMany({ where: { id: row.id, isReservation: true, isPayed: false } });
      if (!count) return false;
      await tx.bookingRequest.update({ where: { id: booking.id }, data: { journalId: visitId, waitingSince: null } });
      return true;
    });
    if (!done) return false;
    const seat = await this.bookedSeatIfFree(booking);
    if (seat) await this.takeBookedSeats(booking.memberId, seat, booking);
    await this.chargeBookingFee(booking);
    this.eventsGateway.sendTableUpdates({ type: 'booking_arrived', journalId: visitId, memberId: booking.memberId });
    return true;
  }

  /** Line that keeps its own price (meeting room, reservation typed by reception): it just starts now. */
  private async startReservedLine(
    row: { id: string; memberID: string | null },
    booking: Prisma.BookingRequestGetPayload<object> | null,
  ) {
    const { count } = await this.prisma.journal.updateMany({
      where: { id: row.id, isReservation: true },
      data: { isReservation: false, registredTime: new Date(), leaveTime: null },
    });
    if (!count) throw new ConflictException('Déjà arrivé');
    if (booking?.kind === BookingRequestKind.ROOM && booking.spaceId) {
      await this.bookSeatsForMemberByKind(booking.memberId, { spaceId: booking.spaceId }).catch(() => null);
    }
    await this.chargeBookingFee(booking);
    this.eventsGateway.sendTableUpdates({ type: 'booking_arrived', journalId: row.id, memberId: row.memberID });
    return this.prisma.journal.findUniqueOrThrow({
      where: { id: row.id },
      include: { prices: true, members: { include: { group: true } } },
    });
  }

  /** Reception: « Est arrivé » on a reservation line. */
  async arriveReservation(journalId: string) {
    const row = await this.prisma.journal.findUnique({ where: { id: journalId } });
    if (!row) throw new NotFoundException('Réservation introuvable');
    if (!row.isReservation) throw new ConflictException('Déjà arrivé');
    const expected = row.memberID ? await this.expectedToday(row.memberID, journalId) : null;
    if (row.memberID && expected?.booking && !isRoomRow(expected.row)) {
      return this.startAutoSession(row.memberID, journalId);
    }
    return this.startReservedLine(row, expected?.booking ?? null);
  }

  /** Came early, keeps the slot: nothing starts, reception sees « En attente ». */
  async waitForBooking(where: { id: string; memberId: string } | { journalId: string }) {
    const row = await this.prisma.bookingRequest.findFirst({ where: { ...where, status: VisitRequestStatus.APPROVED } });
    const line = row?.journalId
      ? await this.prisma.journal.findFirst({ where: { id: row.journalId, isReservation: true }, select: { id: true } })
      : null;
    if (!row || !line) throw new NotFoundException('Réservation introuvable');
    await this.prisma.bookingRequest.updateMany({
      where: { id: row.id, waitingSince: null },
      data: { waitingSince: new Date() },
    });
    // Accepted days ago, the seat may not be held yet
    await this.holdBookingSeats(row.id).catch(() => null);
    this.eventsGateway.sendTableUpdates({ type: 'booking_waiting', journalId: line.id, memberId: row.memberId });
    return { ok: true };
  }

  /** Slot reached while waiting on site: remind them, never start the visit alone. */
  private async remindWaitingBookings(now: Date) {
    const due = await this.prisma.bookingRequest.findMany({
      where: {
        status: VisitRequestStatus.APPROVED,
        waitingSince: { not: null },
        startAt: { gt: new Date(now.getTime() - 5 * 60_000), lte: now },
      },
      include: { member: { select: { organization: { select: { slug: true } } } } },
    });
    for (const b of due) {
      if (!b.journalId || this.bookingReminded.has(b.id)) continue;
      this.bookingReminded.add(b.id);
      const line = await this.prisma.journal.findFirst({ where: { id: b.journalId, isReservation: true }, select: { id: true } });
      if (!line) continue;
      const slug = b.member.organization?.slug;
      await this.pushService.sendToMember(b.memberId, {
        title: 'Ta place est prête !',
        body: 'Ouvre l’app pour commencer.',
        tag: `booking-ready-${b.id}`,
        url: slug ? `/m/${slug}` : '/m',
      });
    }
    if (this.bookingReminded.size > 400) this.bookingReminded.clear();
  }

  /** Signed, short-lived profile QR + today's session code as a typed fallback. */
  async memberQr(memberId: string) {
    const member = await this.prisma.member.findUnique({
      where: { id: memberId },
      select: { id: true },
    });
    if (!member) throw new NotFoundException('Member not found');
    const open = await this.getOpenSession(memberId);
    return {
      ...issueMemberQr(memberId),
      checkInCode: (open as { checkInCode?: string | null } | null)?.checkInCode ?? null,
    };
  }

  async wifiVerdictFor(memberId: string, ip: string | null) {
    const member = await this.prisma.member.findUnique({
      where: { id: memberId },
      select: {
        organization: {
          select: { wifiCheck: true, spaceIp: true, spaceIpSeenAt: true },
        },
      },
    });
    const org = member?.organization;
    if (!org) return 'ok' as const;
    return wifiVerdict({
      mode: org.wifiCheck,
      spaceIp: org.spaceIp,
      seenAt: org.spaceIpSeenAt,
      ip,
    });
  }

  /** For the member app's arrival question; the address itself never leaves the server */
  async onSpaceWifi(memberId: string, ip: string | null): Promise<boolean> {
    const member = await this.prisma.member.findUnique({
      where: { id: memberId },
      select: { organization: { select: { spaceIp: true, spaceIpSeenAt: true } } },
    });
    const org = member?.organization;
    return isOnSpaceWifi({ spaceIp: org?.spaceIp, seenAt: org?.spaceIpSeenAt, ip });
  }

  async getOpenSession(memberId: string) {
    const now = new Date();
    return this.prisma.journal.findFirst({
      where: {
        memberID: memberId,
        leaveTime: null,
        isReservation: false,
        registredTime: {
          gte: startOfDay(now),
          lt: endOfDay(now),
        },
      },
      include: { prices: true, members: { include: { group: true } } },
      orderBy: { registredTime: 'desc' },
    });
  }

  async getStatus(memberId: string) {
    const [session, subscription, pendingRequest, seat, member] =
      await Promise.all([
        this.getOpenSession(memberId),
        this.getActiveSubscription(memberId),
        this.prisma.visitRequest.findFirst({
          where: {
            memberId,
            status: VisitRequestStatus.PENDING,
          },
          include: { price: true, member: true },
          orderBy: { createdAt: 'desc' },
        }),
        this.resolveSeatForMember(memberId),
        this.prisma.member.findUnique({
          where: { id: memberId },
          include: { organization: { select: { slug: true } } },
        }),
      ]);
    // Accueil: "terminé hier" / "commence demain" when no abonnement covers today
    const statusNow = new Date();
    const [lastEnded, upcoming] = subscription
      ? [null, null]
      : await Promise.all([
          this.prisma.abonnement.findFirst({
            where: {
              memberID: memberId,
              isReservation: false,
              leaveDate: { lt: statusNow },
            },
            include: { price: { select: { name: true } } },
            orderBy: { leaveDate: 'desc' },
          }),
          this.prisma.abonnement.findFirst({
            where: {
              memberID: memberId,
              isReservation: false,
              registredDate: { gt: statusNow },
            },
            include: { price: { select: { name: true } } },
            orderBy: { registredDate: 'asc' },
          }),
        ]);
    const subSummary = (
      a: NonNullable<typeof lastEnded>,
    ): {
      id: string;
      priceId: string;
      name: string;
      registredDate: Date;
      leaveDate: Date | null;
    } => ({
      id: a.id,
      priceId: a.priceId,
      name: a.serviceName || a.price?.name || 'Abonnement',
      registredDate: a.registredDate,
      leaveDate: a.leaveDate,
    });
    const daysRemaining = subscription?.leaveDate
      ? Math.max(
          0,
          Math.ceil(
            (new Date(subscription.leaveDate).getTime() - Date.now()) /
              (1000 * 60 * 60 * 24),
          ),
        )
      : null;
    const kind = subscription?.price
      ? this.subscriptionKind(subscription.price)
      : null;
    const hoursRemaining =
      kind === 'HOURS_POOL'
        ? Math.max(
            0,
            (subscription?.hoursQuota ||
              subscription?.price?.durationHours ||
              0) - (subscription?.hoursUsed || 0),
          )
        : null;

    let dailyCreditHours: number | null = null;
    let dailyCreditUsedHours: number | null = null;
    let dailyCreditRemainingHours: number | null = null;
    let canChooseForfait = false;
    if (kind === 'HOURS_POOL') {
      canChooseForfait = false;
    } else if (this.isPeriodKind(kind) && subscription?.price) {
      dailyCreditHours = this.periodDailyQuotaHours(
        subscription.price,
        kind as 'SEMI_DAY' | 'FULL_DAY',
      );
      dailyCreditUsedHours = await this.dailySubscriptionUsedHours(
        memberId,
        subscription.priceId,
      );
      dailyCreditRemainingHours = Math.max(
        0,
        dailyCreditHours - dailyCreditUsedHours,
      );
      // Forfait only after today's subscription credit is exhausted
      canChooseForfait = !session && dailyCreditRemainingHours <= 0.01;
    } else {
      canChooseForfait = true;
    }

    return {
      session: session
        ? await this.enrichSessionWithSeat(session as any)
        : null,
      subscription: subscription
        ? {
            ...subscription,
            kind,
            daysRemaining,
            hoursRemaining,
            reservedSeatLabel: subscription.reservedSeatLabel || null,
            hasSeatPrivilege: this.priceHasSeatPrivilege(
              subscription.price as any,
            ),
            seatPrivilegeActiveNow: this.seatPrivilegeActiveNow(
              subscription.price as any,
            ),
            dailyCreditHours,
            dailyCreditUsedHours,
            dailyCreditRemainingHours,
          }
        : null,
      hasActiveSubscription: !!subscription,
      lastSubscription: lastEnded ? subSummary(lastEnded) : null,
      upcomingSubscription: upcoming ? subSummary(upcoming) : null,
      canChooseForfait,
      mustScanToEnter:
        kind === 'HOURS_POOL' ||
        (this.isPeriodKind(kind) && (dailyCreditRemainingHours ?? 0) > 0.01),
      dailyCreditRemainingHours,
      pendingRequest,
      hasOpenSession: !!session,
      booking: session ? null : await this.homeBooking(memberId),
      seat,
      seatSettings: await this.getSeatSettings(member?.organization?.slug),
      member: member ? this.sanitizeMember(member as any) : null,
    };
  }

  async getSeatSettings(orgSlug?: string) {
    const facility = orgSlug
      ? await this.resolveFacilityBySlug(orgSlug)
      : await this.prisma.facility.findFirst({
          orderBy: { createdAt: 'asc' },
          select: {
            id: true,
            mobileSeatMode: true,
            receptionAway: true,
            receptionAwayStartedAt: true,
            reservationFee: true,
            reservationFeePerPlace: true,
            reservationMaxDaysAhead: true,
            reservationMaxPlaces: true,
            reservationAutoApprove: true,
          },
        });
    return {
      facilityId: facility?.id || null,
      mobileSeatMode: facility?.mobileSeatMode || MobileSeatMode.ADMIN_ASSIGN,
      receptionAway: facility?.receptionAway ?? false,
      receptionAwayStartedAt:
        (facility as { receptionAwayStartedAt?: Date | null } | null)
          ?.receptionAwayStartedAt || null,
      reservation: MobileService.reservationRules(facility),
    };
  }

  /** Visitor reservation rules (fee paid at reception on the day). */
  static reservationRules(
    facility?: {
      reservationFee?: number | null;
      reservationFeePerPlace?: boolean | null;
      reservationMaxDaysAhead?: number | null;
      reservationMaxPlaces?: number | null;
      reservationAutoApprove?: boolean | null;
    } | null,
  ) {
    return {
      fee: Math.max(0, facility?.reservationFee ?? 2),
      feePerPlace: !!facility?.reservationFeePerPlace,
      maxDaysAhead: Math.max(1, facility?.reservationMaxDaysAhead ?? 14),
      maxPlaces: Math.max(1, facility?.reservationMaxPlaces ?? 4),
      autoApprove: !!facility?.reservationAutoApprove,
    };
  }

  static reservationFeeFor(
    rules: { fee: number; feePerPlace: boolean },
    places: number,
  ) {
    return Math.round(rules.fee * (rules.feePerPlace ? Math.max(1, places) : 1) * 1000) / 1000;
  }

  private async reservationRulesForOrg(organizationId?: string | null) {
    const facility = await this.prisma.facility.findFirst({
      where: organizationId ? { organizationId } : undefined,
      orderBy: { createdAt: 'asc' },
      select: {
        reservationFee: true,
        reservationFeePerPlace: true,
        reservationMaxDaysAhead: true,
        reservationMaxPlaces: true,
        reservationAutoApprove: true,
      },
    });
    return MobileService.reservationRules(facility);
  }

  /**
   * Seats / rooms not bookable on that date and time: asked for by others
   * (pending or approved) or the fixed seat of a running abonnement.
   * The visitor map shows them as occupied.
   */
  async bookingAvailability(opts: {
    orgSlug?: string;
    date: string;
    startTime: string;
    endTime: string;
  }) {
    const org = await this.resolveOrganizationBySlug(opts.orgSlug);
    const startAt = new Date(`${opts.date}T${opts.startTime}:00`);
    const endAt = new Date(`${opts.date}T${opts.endTime}:00`);
    if (Number.isNaN(startAt.getTime()) || Number.isNaN(endAt.getTime())) {
      throw new BadRequestException('Horaires invalides');
    }
    const { seats, rooms } = await this.slotOccupancy(org.id, startAt, endAt);
    return { seats: seats.map(({ spaceId, label, by }) => ({ spaceId, label, by })), rooms };
  }

  /** Reception: seats a booking can't move to (other bookings + abonnement fixed seats, with names). */
  async bookingTakenSeats(id: string) {
    const row = await this.prisma.bookingRequest.findUnique({ where: { id }, include: { member: true } });
    if (!row) throw new NotFoundException('Réservation introuvable');
    const { seats } = await this.slotOccupancy(row.member.organizationId, row.startAt, row.endAt, {
      bookingId: row.id,
      memberId: row.memberId,
    });
    return this.withSeatNames(seats);
  }

  /** Reception's « Plan du jour »: abonnement fixed seats on a date / time range, with names. */
  async abonnementSeatsOn(date: string, startTime = '00:00', endTime = '23:59') {
    const startAt = new Date(`${date}T${startTime}:00`);
    const endAt = new Date(`${date}T${endTime}:00`);
    if (Number.isNaN(startAt.getTime()) || Number.isNaN(endAt.getTime())) {
      throw new BadRequestException('Date invalide');
    }
    // shortcut: not scoped by organization, like listBookingRequests; scope both if a second org books
    const { seats } = await this.slotOccupancy(undefined, startAt, endAt);
    return this.withSeatNames(seats.filter((t) => t.by === 'abonnement'));
  }

  private async withSeatNames(seats: TakenSeat[]) {
    const ids = [...new Set(seats.map((s) => s.memberId).filter((v): v is string => !!v))];
    const members = ids.length
      ? await this.prisma.member.findMany({ where: { id: { in: ids } }, select: { id: true, firstName: true, lastName: true } })
      : [];
    const nameOf = new Map(members.map((m) => [m.id, [m.firstName, m.lastName].filter(Boolean).join(' ')]));
    return seats.map(({ spaceId, label, by, memberId }) => ({
      spaceId,
      label,
      by,
      name: memberId ? nameOf.get(memberId) || null : null,
    }));
  }

  /** Bookings overlapping a slot + seats they and dedicated-seat abonnements hold. */
  private async slotOccupancy(
    organizationId: string | undefined,
    startAt: Date,
    endAt: Date,
    except: { bookingId?: string; memberId?: string } = {},
  ) {
    const bookings = await this.prisma.bookingRequest.findMany({
      where: {
        status: { in: [VisitRequestStatus.PENDING, VisitRequestStatus.APPROVED] },
        startAt: { lt: endAt },
        endAt: { gt: startAt },
        ...(organizationId ? { member: { organizationId } } : {}),
        ...(except.bookingId ? { NOT: { id: except.bookingId } } : {}),
      },
      select: { id: true, kind: true, spaceId: true, seatSpaceId: true, seatLabel: true, seatLabels: true },
    });
    const abonnements = await this.prisma.abonnement.findMany({
      where: {
        reservedSeatLabel: { not: null },
        hiddenAt: null,
        ...(organizationId ? { members: { organizationId } } : {}),
      },
      select: {
        memberID: true,
        registredDate: true,
        leaveDate: true,
        terminatedAt: true,
        reservedSeatLabel: true,
        reservedSeatSpaceId: true,
        spaceId: true,
        price: { select: { reserveSeat: true, reserveSeatFromHour: true, reserveSeatToHour: true } },
      },
    });
    return {
      bookings,
      seats: takenSeats({ bookings, abonnements, startAt, endAt, exceptMemberId: except.memberId }),
      rooms: bookings
        .filter((b) => b.kind === BookingRequestKind.ROOM && b.spaceId)
        .map((b) => b.spaceId as string),
    };
  }

  /** First free non-overflow seat (stable order), then overflow if needed. */
  async pickFreeSeat(
    allowOverflow = true,
  ): Promise<{ label: string; spaceId: string } | null> {
    const seats = await this.prisma.seat.findMany({
      where: { isActive: true },
      include: { space: { select: { sortOrder: true, name: true } } },
      orderBy: [
        { isOverflow: 'asc' },
        { space: { sortOrder: 'asc' } },
        { label: 'asc' },
      ],
    });
    const bookings = await this.prisma.seatBooking.findMany({
      where: { isBooked: true, eventKey: 'collabora-hub' },
      select: { seatId: true, spaceId: true },
    });
    const booked = new Set(
      bookings.map((b) => this.seatBookKey(b.spaceId, b.seatId)),
    );
    const isFree = (s: (typeof seats)[number]) =>
      !booked.has(this.seatBookKey(s.spaceId, s.label));
    const normal = seats.find((s) => !s.isOverflow && isFree(s));
    if (normal) return { label: normal.label, spaceId: normal.spaceId };
    if (!allowOverflow) return null;
    const overflow = seats.find((s) => s.isOverflow && isFree(s));
    return overflow
      ? { label: overflow.label, spaceId: overflow.spaceId }
      : null;
  }

  async pickFreeSeatLabel(allowOverflow = true): Promise<string | null> {
    const seat = await this.pickFreeSeat(allowOverflow);
    return seat?.label || null;
  }

  async getFloorPlanForVisitor(orgSlug?: string, memberId?: string) {
    const resolved = orgSlug
      ? await this.resolveFacilityBySlug(orgSlug)
      : await this.prisma.facility.findFirst({
          orderBy: { createdAt: 'asc' },
        });
    const facility = resolved
      ? await this.prisma.facility.findUnique({
          where: { id: resolved.id },
          include: {
            spaces: {
              orderBy: { sortOrder: 'asc' },
              include: {
                tables: {
                  orderBy: { sortOrder: 'asc' },
                  include: { seats: { where: { isActive: true } } },
                },
                seats: { where: { isActive: true } },
                walls: true,
                fixtures: true,
              },
            },
          },
        })
      : null;
    const bookings = await this.prisma.seatBooking.findMany({
      where: { eventKey: 'collabora-hub', isBooked: true },
    });
    const settings = await this.getSeatSettings(orgSlug);
    const promos = facility
      ? await this.prisma.appInstallPromo.findMany({
          where: { facilityId: facility.id, isActive: true },
          include: { price: { select: { id: true, name: true, price: true } } },
          orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
          take: 3,
        })
      : [];
    const globalActive =
      !!facility?.appInstallGlobalPromoActive &&
      facility.appInstallGlobalPromoValue != null &&
      facility.appInstallGlobalPromoValue > 0 &&
      !!facility.appInstallGlobalPromoKind;

    const usage = appPromoUsage(
      memberId
        ? (await this.prisma.member.findUnique({
            where: { id: memberId },
            select: { appInstallPromoClaimedAt: true, appInstallPromosUsed: true },
          })) ?? {}
        : {},
    );
    const remainingPromos = promos.filter((p) => !usage.isUsed(p.id));
    const globalRemaining = globalActive && !usage.isUsed(GLOBAL_APP_PROMO_KEY);
    const promoEligible = globalRemaining || remainingPromos.length > 0;

    return {
      facility: facility
        ? {
            id: facility.id,
            name: facility.name,
            mobileSeatMode: facility.mobileSeatMode,
            receptionAway: facility.receptionAway,
            appInstallGlobalPromo:
              globalRemaining
                ? {
                    valueKind: facility.appInstallGlobalPromoKind,
                    value: facility.appInstallGlobalPromoValue,
                    oneTime: true,
                    scopes: facility.appInstallGlobalPromoScopes ?? [],
                  }
                : null,
            appInstallPromos: promoEligible
              ? remainingPromos.map((p) => ({
                  id: p.id,
                  priceId: p.priceId,
                  priceName: p.price.name,
                  priceAmount: p.price.price,
                  valueKind: p.valueKind,
                  value: p.value,
                }))
              : [],
            appInstallPromoEligible: promoEligible,
          }
        : null,
      spaces: facility?.spaces || [],
      bookings,
      seatSettings: settings,
    };
  }

  async claimSeat(
    memberId: string,
    seatLabel: string,
    spaceId?: string,
    orgSlug?: string,
  ) {
    const member = await this.prisma.member.findUnique({
      where: { id: memberId },
      include: { organization: { select: { slug: true } } },
    });
    if (!member) throw new NotFoundException('Member not found');
    const settings = await this.getSeatSettings(
      orgSlug || member.organization?.slug,
    );
    if (settings.mobileSeatMode !== MobileSeatMode.VISITOR_CHOOSE) {
      throw new BadRequestException(
        'Le choix de place par le visiteur n’est pas activé',
      );
    }
    const open = await this.getOpenSession(memberId);
    if (!open) {
      throw new BadRequestException('Aucune session ouverte');
    }
    const space = spaceId
      ? await this.prisma.space.findUnique({ where: { id: spaceId } })
      : await this.prisma.space.findFirst({
          where: {
            seats: { some: { label: seatLabel.trim() } },
          },
        });
    if (open.prices && space) {
      const price = await this.prisma.price.findUnique({
        where: { id: open.prices.id },
        include: { offerSpaces: true },
      });
      if (price) {
        assertPriceCanOccupy({
          price,
          space,
          mode: 'seat',
        });
      }
    }
    const sub = await this.getActiveSubscription(memberId);
    const kind = sub?.price ? this.subscriptionKind(sub.price) : null;
    if (kind === 'HOURS_POOL') {
      throw new BadRequestException(
        'Abonnement heures : l’accueil attribue votre place',
      );
    }
    const existing = await this.resolveSeatForMember(memberId);
    if (existing) {
      throw new ConflictException('Une place est déjà assignée');
    }
    await this.bookSeatForMember(memberId, seatLabel.trim(), { spaceId });
    const seat = await this.resolveSeatForMember(memberId);
    this.eventsGateway.sendTableUpdates({
      type: 'seat_claimed',
      memberId,
      seatLabel: seatLabel.trim(),
      spaceId,
    });
    return { seat };
  }

  /** Créneau tarifs (happy hour) are only sold inside their hours. */
  private assertCreneau(price: CreneauPrice & { name: string }) {
    if (!priceAvailableAt(price)) {
      throw new BadRequestException(
        `« ${price.name} » est disponible uniquement ${creneauLabel(price)}`,
      );
    }
  }

  async startDaySession(dto: StartDaySessionDto) {
    return withMemberLock(dto.memberId, () => this.startDaySessionNow(dto));
  }

  private async startDaySessionNow(dto: StartDaySessionDto) {
    const member = await this.prisma.member.findUnique({
      where: { id: dto.memberId },
    });
    if (!member) throw new NotFoundException('Member not found');

    const price = await this.prisma.price.findUnique({
      where: { id: dto.priceId },
    });
    if (!price) throw new NotFoundException('Price not found');
    if (
      price.category === PriceCategory.ABONNEMENT ||
      price.type === 'abonnement'
    ) {
      throw new BadRequestException(
        'Les abonnements ne démarrent pas comme visite journalière',
      );
    }
    this.assertCreneau(price);

    const activeSub = await this.getActiveSubscription(dto.memberId);
    const subKind = activeSub?.price
      ? this.subscriptionKind(activeSub.price)
      : null;
    if (subKind === 'HOURS_POOL') {
      throw new BadRequestException(
        'Abonnement heures : pointez (scan) pour entrer. L’accueil attribue la place.',
      );
    }
    if (this.isPeriodKind(subKind) && activeSub?.price) {
      const quota = this.periodDailyQuotaHours(
        activeSub.price,
        subKind as 'SEMI_DAY' | 'FULL_DAY',
      );
      const used = await this.dailySubscriptionUsedHours(
        dto.memberId,
        activeSub.priceId,
      );
      if (used < quota - 0.01) {
        throw new BadRequestException(
          `Crédit abonnement du jour restant (${Math.max(0, quota - used).toFixed(1)} h). Pointez votre présence avant d’acheter un pass.`,
        );
      }
    }

    await this.releaseStaleBookings();

    const existing = await this.getOpenSession(dto.memberId);
    if (existing) {
      throw new ConflictException('An open session already exists today');
    }

    const now = new Date();
    const isHourly = this.isHourlyVisit(price);
    const prepaidHours =
      dto.hours && dto.hours > 0
        ? dto.hours
        : isHourly && price.durationHours && price.durationHours > 0
        ? price.durationHours
        : null;
    const durationHours = isHourly ? prepaidHours : price.durationHours || 2;
    const expectedLeave =
      durationHours != null ? addHours(now, durationHours) : null;

    const payedAmountRaw = isHourly
      ? prepaidHours
        ? price.price * prepaidHours
        : 0
      : price.price;
    const discount = await this.resolveVisitDiscount(dto.memberId, price);
    const afterGroup = this.applyPercentOff(payedAmountRaw, discount.percent);
    const {
      amount: payedAmount,
      snapshot: promoSnapshot,
      useId: promoUseId,
    } = await this.applyAppPromo(dto.memberId, dto.priceId, afterGroup);

    const snap = saleSnapshotFromPrice(price, {
      id: dto.spaceId || price.spaceId,
      name: null,
    });
    if (snap.spaceId && !snap.spaceName) {
      const sp = await this.prisma.space.findUnique({
        where: { id: snap.spaceId },
        select: { name: true },
      });
      snap.spaceName = sp?.name || null;
    }

    const expected = await this.expectedToday(dto.memberId);
    const { journal, undo } = await this.openVisit(dto.memberId, expected, {
      memberID: dto.memberId,
      priceId: dto.priceId,
      registredTime: now,
      leaveTime: null,
      isPayed: false,
      isReservation: false,
      payedAmount,
      ...promoSnapshot,
      groupVisitId: dto.groupVisitId || null,
      pricingMode: 'FIXED',
      ...(!isHourly && durationHours
        ? {
            fixedPriceId: price.id,
            fixedServiceName: price.name,
            fixedDurationHours: durationHours,
            fixedAmount: payedAmount,
            fixedAt: now,
          }
        : {}),
      serviceName: snap.serviceName,
      listPrice: snap.listPrice,
      spaceId: snap.spaceId,
      spaceName: snap.spaceName,
    });
    // This visit answers the reservation (a room keeps its own line)
    const booking = expected && !isRoomRow(expected.row) ? expected.booking : null;

    try {
      await this.applyVisitSpaceBooking(dto.memberId, price, {
        spaceId: dto.spaceId || (dto.seatLabel || dto.seatLabels?.length ? dto.seatSpaceId : undefined),
        reserveKind: dto.reserveKind,
        tableId: dto.tableId,
        seatLabel: dto.seatLabel,
        seatLabels: dto.seatLabels,
      });
    } catch (err) {
      await undo();
      throw err;
    }
    const choseSpace = !!(dto.seatLabel || dto.seatLabels?.length || dto.spaceId || dto.tableId || dto.reserveKind);
    const bookedSeat = choseSpace ? null : await this.bookedSeatIfFree(booking, member.organizationId);
    if (bookedSeat) await this.takeBookedSeats(dto.memberId, bookedSeat, booking);
    await this.chargeBookingFee(booking);
    await this.linkVisitPromos(journal.id, dto.memberId, dto.priceId, promoUseId, dto.bundleIds);

    const firstVisit = await this.announceFirstVisit(dto.memberId, journal.id);
    return {
      ...journal,
      firstVisit,
      expectedLeaveTime: expectedLeave,
      remainingMs: expectedLeave
        ? Math.max(0, expectedLeave.getTime() - Date.now())
        : null,
      overtime: false,
      amountDue: payedAmount,
      coveredBySubscription: false,
      discountPercent: discount.percent,
      discountGroup: discount.groupName,
    };
  }

  async resumeByPhone(phoneRaw: string, orgSlug?: string) {
    const phone = this.normalizePhone(phoneRaw || '');
    if (!phone) throw new BadRequestException('Phone is required');
    let organizationId: string | undefined;
    if (orgSlug) {
      const org = await this.resolveOrganizationBySlug(orgSlug);
      organizationId = org.id;
    } else {
      const org = await this.prisma.organization.findFirst({
        orderBy: { createdAt: 'asc' },
        select: { id: true },
      });
      organizationId = org?.id;
    }
    if (!organizationId) throw new NotFoundException('Organisation introuvable');
    const member = await this.findMemberByPhone(phone, organizationId);
    if (!member) throw new NotFoundException('Member not found');
    this.assertOpensByPhone(member);
    const accessToken = await this.signMemberToken(member.id, member.phone);
    const status = await this.getStatus(member.id);
    return {
      member: this.sanitizeMember(member),
      accessToken,
      ...status,
    };
  }

  async checkoutSession(journalId: string, dto: CheckoutSessionDto) {
    const journal = await this.prisma.journal.findUnique({
      where: { id: journalId },
      include: { prices: true, members: { include: { group: true } } },
    });
    if (!journal) throw new NotFoundException('Session not found');
    // Checkout = leaveTime only. Payment (isPayed) is independent.
    if (journal.leaveTime) {
      throw new ConflictException('Session already checked out');
    }

    let now = new Date();
    if (dto.leaveAt) {
      const leaveAt = new Date(dto.leaveAt);
      if (Number.isNaN(leaveAt.getTime())) {
        throw new BadRequestException('Heure de départ invalide');
      }
      if (leaveAt.getTime() < new Date(journal.registredTime).getTime()) {
        throw new BadRequestException('Le départ doit être après l’arrivée');
      }
      if (leaveAt.getTime() < now.getTime()) now = leaveAt;
    }
    const activeSub = journal.memberID
      ? await this.getActiveSubscription(journal.memberID)
      : null;
    const kind = activeSub?.price
      ? this.subscriptionKind(activeSub.price)
      : null;
    const isSubscriptionVisit =
      !!kind && !!activeSub && journal.priceId === activeSub.priceId;

    let payedAmount = journal.payedAmount;
    let recomputed = false;
    let promoSnapshot: Awaited<
      ReturnType<MobileService['applyAppPromo']>
    >['snapshot'] | null = null;
    if (isSubscriptionVisit) {
      payedAmount = 0;
    } else {
      const ctx = await loadPricingContext(
        this.prisma,
        journal.members?.organizationId,
      );
      const row = journal as unknown as PricedJournalRow;
      const due = visitAmountAt(row, ctx, now);
      if (due != null) {
        payedAmount = due;
        recomputed = true;
        if (
          journal.memberID &&
          !journal.promoDiscount &&
          (journal.pricingMode === 'AUTO' || !(journal.payedAmount > 0))
        ) {
          const pricing =
            journal.pricingMode === 'AUTO' ? computeRowPricing(row, ctx, now) : null;
          const promo = await this.applyAppPromo(
            journal.memberID,
            pricing?.currentTier.priceId || journal.priceId || '',
            payedAmount,
          );
          payedAmount = promo.amount;
          if (promo.snapshot.promoDiscount) promoSnapshot = promo.snapshot;
        }
      }
    }

    // "Offert": part of the price given away by staff, kept apart from the amount owed
    let offered = journal.offeredAmount ?? 0;
    const newGift =
      dto.isPayed === true && dto.offeredAmount !== undefined && !isSubscriptionVisit;
    if (newGift) offered = Math.max(0, Number(dto.offeredAmount) || 0);
    if (!isSubscriptionVisit && offered > 0 && (recomputed || newGift)) {
      const base = recomputed
        ? payedAmount
        : (journal.payedAmount || 0) + (journal.offeredAmount || 0);
      offered = Math.round(Math.min(offered, base) * 1000) / 1000;
      payedAmount = Math.round((base - offered) * 1000) / 1000;
    }

    const updated = await this.prisma.journal.update({
      where: { id: journalId },
      data: {
        leaveTime: now,
        ...(newGift || recomputed ? { offeredAmount: offered > 0 ? offered : null } : {}),
        // Keep existing payment status unless explicitly sent
        ...(dto.isPayed !== undefined
          ? {
              isPayed: dto.isPayed,
              paidAmount: dto.isPayed ? payedAmount : 0,
              paidAt: dto.isPayed ? journal.paidAt ?? new Date() : null,
            }
          : {}),
        payedAmount,
        ...(promoSnapshot ?? {}),
        ...(isSubscriptionVisit ? { isPayed: true, paidAmount: 0 } : {}),
      },
      include: { prices: true, members: true },
    });
    if (kind === 'HOURS_POOL' && activeSub) {
      const hours = Math.max(
        0.25,
        Math.ceil(
          ((now.getTime() - new Date(journal.registredTime).getTime()) /
            (1000 * 60 * 60)) *
            4,
        ) / 4,
      );
      await this.prisma.abonnement.update({
        where: { id: activeSub.id },
        data: { hoursUsed: { increment: hours } },
      });
      const after = await this.prisma.abonnement.findUnique({
        where: { id: activeSub.id },
        include: { price: true },
      });
      if (after && this.isHoursPoolExhausted(after)) {
        await this.prisma.abonnement.update({
          where: { id: after.id },
          data: { leaveDate: now },
        });
        const still = await this.getActiveSubscription(after.memberID);
        if (!still) {
          await this.prisma.member.update({
            where: { id: after.memberID },
            data: { plan: Subscription.Journal },
          });
        }
      }
    }

    if (journal.memberID) {
      // The "focus du jour" only makes sense while on site
      await this.prisma.member.updateMany({
        where: { id: journal.memberID },
        data: { todayFocus: null, todayFocusAt: null },
      });
      const keepDedicated =
        isSubscriptionVisit &&
        this.seatPrivilegeActiveNow(activeSub?.price as any) &&
        !!activeSub?.reservedSeatLabel;
      await this.snapshotAndReleaseSeats(
        journal.memberID,
        keepDedicated ? { isPermanent: false } : {},
        journal.id,
      );
    } else {
      await releaseGuestSeat(this.prisma, journal.id);
    }

    const durationMs = Math.max(
      0,
      now.getTime() - new Date(journal.registredTime).getTime(),
    );
    const totalMinutes = Math.floor(durationMs / (1000 * 60));
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    const durationLabel =
      hours > 0
        ? `${hours}h${minutes.toString().padStart(2, '0')}m`
        : `${minutes}min`;

    const awarded = await this.maybeAwardVisitPaidPoints(updated.id);
    const pointsAwarded = awarded?.amount ?? 0;
    const newTrophies = awarded?.newTrophies ?? [];

    this.eventsGateway.sendVisitorCheckout({
      journalId: updated.id,
      memberId: updated.memberID,
      visitorNumber: updated.members?.visitorNumber ?? null,
      ref: updated.members?.ref ?? null,
      visitLabel: updated.members?.firstName || 'Visiteur',
      memberPhone: updated.members?.phone || null,
      priceName: updated.prices?.name || null,
      payedAmount: updated.payedAmount,
      isPayed: updated.isPayed,
      durationLabel,
      leaveTime: updated.leaveTime,
      registredTime: updated.registredTime,
      pointsAwarded,
      newTrophies,
      memberPoints: awarded?.points,
    });
    this.eventsGateway.sendTableUpdates({
      type: 'visitor_checkout',
      journalId: updated.id,
      memberId: updated.memberID,
      pointsAwarded,
    });

    return {
      ...updated,
      pointsAwarded,
      newTrophies,
      memberPoints: awarded?.points,
    };
  }

  /** Mark payment without checking out — visitor can stay. */
  async setPaymentStatus(
    journalId: string,
    isPayed: boolean,
    billing: LateBillingMode = 'now',
    offeredAmount = 0,
    receivedAmount?: number,
  ) {
    const journal = await this.prisma.journal.findUnique({
      where: { id: journalId },
      include: { prices: true, members: { include: { group: true } } },
    });
    if (!journal) throw new NotFoundException('Session not found');

    let paidAmount = 0;
    let lateBilling: { payedAmount: number; amountAtCheckout: number } | null =
      null;
    if (isPayed) {
      paidAmount = journal.payedAmount || 0;
      if (!journal.leaveTime) {
        const enriched = await this.enrichSessionWithSeat(journal as any);
        paidAmount = Number(enriched?.amountDue ?? paidAmount);
      } else if (!journal.isPayed) {
        const ctx = await loadPricingContext(
          this.prisma,
          journal.members?.organizationId ?? journal.prices?.organizationId,
        );
        const late = latePaymentInfo(
          journal as unknown as LatePaymentRow,
          ctx,
          new Date(),
        );
        if (late) {
          const amount = lateAmountForMode(late, billing);
          if (Math.abs(amount - paidAmount) > 0.001) {
            paidAmount = amount;
            lateBilling = {
              payedAmount: amount,
              amountAtCheckout: late.amountAtCheckout,
            };
          }
        }
      }
    }

    // "Offert": the owed amount drops to what was collected, the gift is kept apart
    let gift: { payedAmount: number; offeredAmount: number | null } | null = null;
    // Amount received given instead: everything above it is the gift
    if (isPayed && receivedAmount != null) {
      offeredAmount = Math.max(0, paidAmount - receivedAmount);
    }
    if (isPayed && offeredAmount > 0) {
      const offered = Math.round(Math.min(offeredAmount, paidAmount) * 1000) / 1000;
      paidAmount = Math.round((paidAmount - offered) * 1000) / 1000;
      gift = { payedAmount: paidAmount, offeredAmount: offered > 0 ? offered : null };
    } else if (!isPayed && journal.offeredAmount) {
      // Unpaid again: the gift is cancelled, the full price is owed
      gift = {
        payedAmount: (journal.payedAmount || 0) + journal.offeredAmount,
        offeredAmount: null,
      };
    }

    const updated = await this.prisma.journal.update({
      where: { id: journalId },
      data: {
        isPayed,
        paidAmount,
        paidAt: isPayed ? new Date() : null,
        ...(lateBilling ?? {}),
        ...(gift ?? {}),
      },
      include: { prices: true, members: true },
    });

    const pointsDelta = isPayed
      ? await this.maybeAwardVisitPaidPoints(updated.id)
      : await this.maybeRevokeVisitPaidPoints(updated.id);

    this.eventsGateway.sendTableUpdates({
      type: 'payment_updated',
      journalId: updated.id,
      memberId: updated.memberID,
      isPayed: updated.isPayed,
      pointsAwarded: pointsDelta?.amount ?? 0,
    });

    if (pointsDelta && pointsDelta.amount !== 0 && updated.memberID) {
      this.eventsGateway.sendVisitorCheckout({
        journalId: updated.id,
        memberId: updated.memberID,
        pointsAwarded: pointsDelta.amount,
        newTrophies: pointsDelta.newTrophies,
        memberPoints: pointsDelta.points,
        isPayed,
        paymentOnly: true,
      });
    }

    return {
      ...updated,
      pointsAwarded: pointsDelta?.amount ?? 0,
      newTrophies: pointsDelta?.newTrophies ?? [],
      memberPoints: pointsDelta?.points,
    };
  }

  /**
   * QR scan without tariff choice: the session starts now in AUTO mode and
   * the price follows the day pack tiers (2h → 4h → …).
   */
  async startAutoSession(memberId: string, reservationId?: string) {
    return withMemberLock(memberId, () => this.startAutoSessionNow(memberId, reservationId));
  }

  private async startAutoSessionNow(memberId: string, reservationId?: string) {
    const member = await this.prisma.member.findUnique({
      where: { id: memberId },
      include: { group: true, organization: { select: { slug: true } } },
    });
    if (!member) throw new NotFoundException('Member not found');

    const expected = await this.expectedToday(memberId, reservationId);
    const alreadyOpen = await this.openSessionForRescan(memberId);
    if (alreadyOpen) {
      if (expected && (reservationId || isOnTime(expected, new Date()))) {
        await this.foldReservation(expected, alreadyOpen.id);
      }
      return alreadyOpen;
    }
    // A room of this slot, booked and priced on its own
    if (expected && isRoomRow(expected.row)) return this.arrivedOnLine(expected);

    const activeSub = await this.getActiveSubscription(memberId);
    const subKind = activeSub?.price
      ? this.subscriptionKind(activeSub.price)
      : null;
    if (subKind === 'HOURS_POOL' && activeSub?.price) {
      const left =
        (activeSub.hoursQuota || activeSub.price.durationHours || 0) -
        (activeSub.hoursUsed || 0);
      // Hours used up → the AUTO counter below instead of an error
      if (left > 0) return this.startSubscriptionSession(memberId);
    }
    if (this.isPeriodKind(subKind) && activeSub?.price) {
      const quota = this.periodDailyQuotaHours(
        activeSub.price,
        subKind as 'SEMI_DAY' | 'FULL_DAY',
      );
      const used = await this.dailySubscriptionUsedHours(
        memberId,
        activeSub.priceId,
      );
      if (used < quota - 0.01) return this.startSubscriptionSession(memberId);
    }

    // Tarif chosen by reception when it typed the reservation
    if (expected && !expected.booking) return this.arrivedOnLine(expected);

    await this.releaseStaleBookings();
    if (await this.getOpenSession(memberId)) {
      throw new ConflictException('Session déjà en cours');
    }
    const pending = await this.prisma.visitRequest.findFirst({
      where: { memberId, status: VisitRequestStatus.PENDING },
      select: { id: true },
    });
    if (pending) {
      throw new ConflictException('Une demande est déjà en attente');
    }

    const ctx = await loadPricingContext(this.prisma, member.organizationId);
    const first = ladderFor(ctx.ladder, PriceCategory.JOURNEE)[0];
    if (!first) {
      throw new BadRequestException(
        'Aucun pass (2h, 4h…) configuré pour le démarrage automatique',
      );
    }
    const price = await this.prisma.price.findUnique({
      where: { id: first.priceId },
    });
    if (!price) throw new NotFoundException('Price not found');

    const discountPercent = memberDiscountPercent(member, price);
    const payedAmount = this.applyPercentOff(price.price, discountPercent);
    const settings = await this.getSeatSettings(
      member.organization?.slug || undefined,
    );
    // Approved reservation for now: the member gets their reserved seat
    const reserved = await this.bookedSeatIfFree(expected?.booking, member.organizationId);
    const seat = reserved
      ? reserved
      : settings.mobileSeatMode === MobileSeatMode.AUTO_ASSIGN &&
          price.occupySeat !== false &&
          !this.isOpenSpaceDay(price)
        ? await this.pickFreeSeat(true)
        : null;

    const snap = saleSnapshotFromPrice(price, {
      id: seat?.spaceId || price.spaceId,
      name: null,
    });
    if (snap.spaceId && !snap.spaceName) {
      const sp = await this.prisma.space.findUnique({
        where: { id: snap.spaceId },
        select: { name: true },
      });
      snap.spaceName = sp?.name || null;
    }

    const now = new Date();
    const { journal } = await this.openVisit(memberId, expected, {
      memberID: memberId,
      priceId: price.id,
      registredTime: now,
      leaveTime: null,
      isPayed: false,
      isReservation: false,
      payedAmount,
      pricingMode: 'AUTO',
      serviceName: snap.serviceName,
      listPrice: snap.listPrice,
      spaceId: snap.spaceId,
      spaceName: snap.spaceName,
    });

    if (seat) await this.takeBookedSeats(memberId, seat, reserved ? expected?.booking : null);
    await this.chargeBookingFee(expected?.booking);

    // Shows up in reception's "arrivals" panel (seat assignment / ack)
    const arrival = await this.prisma.visitRequest.create({
      data: {
        memberId,
        priceId: price.id,
        type: VisitRequestType.DAY,
        status: VisitRequestStatus.APPROVED,
        autoApproved: true,
        seatLabel: seat?.label || null,
        spaceId: seat?.spaceId || null,
      },
    });
    const seatInfo = await this.resolveSeatForMember(memberId);
    this.eventsGateway.sendVisitArrival({
      id: arrival.id,
      status: arrival.status,
      type: arrival.type,
      memberId,
      memberName:
        [member.firstName, member.lastName].filter(Boolean).join(' ') ||
        'Visiteur',
      memberPhone: member.phone,
      visitorNumber: member.visitorNumber,
      ref: member.ref,
      priceName: `Auto (${price.name})`,
      seatLabel: seatInfo?.seatLabel || null,
      spaceId: seat?.spaceId || null,
      seat: seatInfo,
      createdAt: arrival.createdAt,
      journalId: journal.id,
      pricingMode: 'AUTO',
    });
    this.eventsGateway.sendTableUpdates({
      type: 'auto_session_started',
      journalId: journal.id,
      memberId,
    });

    const firstVisit = await this.announceFirstVisit(memberId, journal.id);
    const session = await this.enrichSessionWithSeat(journal as any);
    return session ? { ...session, firstVisit } : session;
  }

  private async arrivedOnLine(expected: NonNullable<Awaited<ReturnType<MobileService['expectedToday']>>>) {
    const journal = await this.startReservedLine(expected.row, expected.booking);
    const firstVisit = await this.announceFirstVisit(journal.memberID!, journal.id);
    const session = await this.enrichSessionWithSeat(journal as any);
    return session ? { ...session, firstVisit } : session;
  }

  /**
   * Very first journal row of this member: tell reception (live "Nouveau
   * client" pop-up) and let the app play its welcome. False on any later visit.
   */
  /** New visit: tie its tarif promo use to it and record the gift-with-pass answers. */
  private async linkVisitPromos(
    journalId: string,
    memberId: string | null | undefined,
    priceId: string,
    promoUseId: string | null | undefined,
    bundleIds: string[] | undefined,
  ) {
    if (promoUseId) {
      await this.prisma.promotionUse
        .update({ where: { id: promoUseId }, data: { journalId } })
        .catch(() => null);
    }
    if (bundleIds !== undefined) {
      await this.promotions.offerBundles({ journalId, memberId, priceId, acceptedIds: bundleIds });
    }
  }

  private async announceFirstVisit(memberId: string, journalId: string) {
    try {
      const visits = await this.prisma.journal.count({
        where: { memberID: memberId, isReservation: false },
      });
      if (visits !== 1) return false;
      const member = await this.prisma.member.findUnique({
        where: { id: memberId },
        select: { firstName: true, lastName: true, phone: true },
      });
      const seat = await this.resolveSeatForMember(memberId);
      this.eventsGateway.sendNewClient({
        memberId,
        journalId,
        memberName:
          [member?.firstName, member?.lastName].filter(Boolean).join(' ') ||
          'Visiteur',
        memberPhone: member?.phone ?? null,
        seatLabel: seat?.seatLabel || null,
        at: new Date(),
      });
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Fix / change the pack of an open session. Reception can pick any pack;
   * the member only a pack of their org still covering the elapsed time,
   * and only while nothing has been paid on the session.
   */
  async fixSessionTariff(
    journalId: string,
    priceId: string,
    opts: { byAdmin?: boolean; memberId?: string; bundleIds?: string[] } = {},
  ) {
    const journal = await this.prisma.journal.findUnique({
      where: { id: journalId },
      include: { prices: true, members: { include: { group: true } } },
    });
    if (!journal) throw new NotFoundException('Session not found');
    // Reception may re-price a finished visit (stayed less, forgot to fix the pass)
    if (journal.leaveTime && !opts.byAdmin) {
      throw new ConflictException('Session déjà terminée');
    }
    const price = await this.prisma.price.findUnique({ where: { id: priceId } });
    if (!price) throw new NotFoundException('Price not found');
    if (
      price.billingUnit === BillingUnit.HOURLY ||
      price.category === PriceCategory.ABONNEMENT ||
      price.type === 'abonnement' ||
      !price.durationHours ||
      price.durationHours <= 0
    ) {
      throw new BadRequestException('Choisissez un pass (2h, 4h, …)');
    }
    const now = new Date();
    if (!opts.byAdmin) {
      if (!opts.memberId || opts.memberId !== journal.memberID) {
        throw new ForbiddenException('Cette session ne vous appartient pas');
      }
      if (journal.isPayed || (journal.paidAmount || 0) > 0) {
        throw new ForbiddenException(
          'Session déjà payée — pour changer de pass, demandez à l’accueil',
        );
      }
      const ctx = await loadPricingContext(
        this.prisma,
        journal.members?.organizationId ?? null,
      );
      if (!ctx.ladder.some((t) => t.priceId === price.id)) {
        throw new BadRequestException('Pass indisponible');
      }
      const elapsedH =
        (now.getTime() - new Date(journal.registredTime).getTime()) / 3_600_000;
      if (price.durationHours <= elapsedH) {
        throw new BadRequestException(
          'Ce pass est plus court que le temps déjà passé',
        );
      }
    }
    const percent = memberDiscountPercent(journal.members, price);
    const listAmount = this.applyPercentOff(price.price, percent);

    // The visit's promo follows the pass at the same share (−20 % on 2h → −20 % on 4h);
    // a visit without one gets the live tarif promo of the new pass, if any.
    const prevUse = await this.prisma.promotionUse.findFirst({
      where: { journalId, dailyProductId: null },
      orderBy: { createdAt: 'desc' },
      select: { promotionId: true },
    });
    const share = promoShare(journal);
    await this.promotions.clearJournalPriceUses(journalId);
    const deal =
      share > 0
        ? {
            promotionId: prevUse?.promotionId ?? null,
            amount: Math.round(listAmount * (1 - share) * 1000) / 1000,
            label: journal.promoLabel,
          }
        : await this.promotions.priceDeal(price.id, listAmount, journal.memberID);
    let amount = listAmount;
    let promoData: {
      priceBeforePromo?: number | null;
      promoDiscount?: number | null;
      promoLabel?: string | null;
    } = {};
    if (deal && deal.amount < listAmount - 0.0005) {
      // Promo inside the pass price (fixedAmount), like at check-in
      const off = Math.round((listAmount - deal.amount) * 1000) / 1000;
      amount = deal.amount;
      promoData = { priceBeforePromo: listAmount, promoDiscount: off, promoLabel: deal.label };
      if (deal.promotionId) {
        await this.promotions.recordUse({
          promotionId: deal.promotionId,
          memberId: journal.memberID,
          journalId,
          amount: deal.amount,
          discount: off,
        });
      }
    } else if (journal.promoDiscount || prevUse) {
      promoData = { priceBeforePromo: null, promoDiscount: null, promoLabel: null };
    }

    let updated = await this.prisma.journal.update({
      where: { id: journalId },
      data: {
        pricingMode: 'FIXED',
        priceId: price.id,
        // Group visit: everyone gets the new pass (fixedAmount stays per person)
        payedAmount: Math.round(amount * peopleOf(journal) * 1000) / 1000,
        ...promoData,
        fixedPriceId: price.id,
        fixedServiceName: price.name,
        fixedDurationHours: price.durationHours,
        fixedAmount: amount,
        fixedAt: now,
        lastPricingNotice: null,
        serviceName: price.name,
        listPrice: price.price,
      },
      include: { prices: true, members: { include: { group: true } } },
    });
    if (updated.leaveTime) {
      // Finished visit: bill the new pass at the real departure time
      const ctx = await loadPricingContext(
        this.prisma,
        updated.members?.organizationId ?? null,
      );
      const due = visitAmountAt(
        updated as unknown as PricedJournalRow,
        ctx,
        updated.leaveTime,
      );
      // The promo is already in fixedAmount
      const billed = Math.round(Math.max(0, due ?? amount) * 1000) / 1000;
      updated = await this.prisma.journal.update({
        where: { id: journalId },
        data: { payedAmount: billed, amountAtCheckout: billed },
        include: { prices: true, members: { include: { group: true } } },
      });
    }

    if (opts.bundleIds !== undefined) {
      await this.promotions.offerBundles({
        journalId,
        memberId: journal.memberID,
        priceId: price.id,
        acceptedIds: opts.bundleIds,
      });
    }

    this.eventsGateway.sendTableUpdates({
      type: 'session_tariff_fixed',
      journalId,
      memberId: updated.memberID,
    });
    this.eventsGateway.sendSessionPricingChanged({
      journalId,
      memberId: updated.memberID,
      mode: 'FIXED',
      tierName: price.name,
      amountDue: amount,
    });
    if (updated.memberID) {
      void this.pushService.sendToMember(updated.memberID, {
        title: `Pass ${price.name} fixé`,
        body: `Montant ${amount.toFixed(3)} DT.`,
        tag: `session-pricing-${journalId}`,
        url: '/m',
      });
    }

    return this.enrichSessionWithSeat(updated as any);
  }

  /** Tier ladder + overtime rules (for live client-side price ticking). */
  async getPricingContext(orgSlug?: string, orgId?: string) {
    let organizationId: string | null = orgId || null;
    if (!organizationId && orgSlug) {
      try {
        organizationId = (await this.resolveOrganizationBySlug(orgSlug)).id;
      } catch {
        organizationId = null;
      }
    }
    const ctx = await loadPricingContext(this.prisma, organizationId);
    return {
      rules: ctx.rules,
      ladder: ladderFor(ctx.ladder, PriceCategory.JOURNEE),
      allTiers: ctx.ladder,
    };
  }

  async startSubscription(dto: StartSubscriptionDto) {
    const member = await this.prisma.member.findUnique({
      where: { id: dto.memberId },
    });
    if (!member) throw new NotFoundException('Member not found');

    const price = await this.prisma.price.findUnique({
      where: { id: dto.priceId },
    });
    if (!price) throw new NotFoundException('Price not found');
    if (
      price.category !== PriceCategory.ABONNEMENT &&
      price.type !== 'abonnement'
    ) {
      throw new BadRequestException('Selected price is not a subscription');
    }

    const active = await this.getActiveSubscription(dto.memberId);
    if (active) {
      throw new ConflictException('An active subscription already exists');
    }

    const now = new Date();
    const periodDays = price.periodDays || 30;
    const leaveDate = addDays(now, periodDays - 1);

    const discount = await this.resolveVisitDiscount(dto.memberId, price);
    const afterGroup = this.applyPercentOff(price.price, discount.percent);
    const { amount: promoPrice, snapshot: promoSnapshot } =
      await this.applyAppPromo(dto.memberId, dto.priceId, afterGroup);
    // « Place réservée »: 1-month tarifs only, within the limit, supplement added to the price
    let seatFee = 0;
    if (dto.reservedSeatLabel?.trim()) {
      const ctx = await reservedSeatContext(this.prisma, { memberId: dto.memberId, start: now, leave: leaveDate });
      assertSeatAllowed({ price, ...ctx });
      seatFee = nextSeatFee({ hadSeat: false, hasSeat: true, facilityFee: ctx.fee });
    }
    const remisedPrice = Math.round((promoPrice + seatFee) * 100) / 100;
    const isPayed = dto.isPayed ?? true;
    let spaceName: string | null = null;
    const spaceId = dto.reservedSeatSpaceId || price.spaceId || null;
    if (spaceId) {
      const space = await this.prisma.space.findUnique({
        where: { id: spaceId },
        select: { name: true },
      });
      spaceName = space?.name || null;
    }
    const snap = saleSnapshotFromPrice(price, { id: spaceId, name: spaceName });
    const abonnement = await this.prisma.abonnement.create({
      data: {
        memberID: dto.memberId,
        priceId: dto.priceId,
        registredDate: now,
        leaveDate,
        stayedPeriode: `${periodDays} days`,
        isPayed,
        paidAt: isPayed ? now : null,
        isReservation: false,
        // When unpaid: payedAmount = already received (0). When paid: full remised.
        payedAmount: isPayed ? remisedPrice : 0,
        ...promoSnapshot,
        discountPercent: discount.percent > 0 ? discount.percent : null,
        amountDue: remisedPrice,
        seatFee: seatFee || null,
        hoursQuota:
          price.billingUnit === BillingUnit.HOURLY ? price.durationHours : null,
        hoursUsed: 0,
        reservedSeatLabel: dto.reservedSeatLabel?.trim() || null,
        reservedSeatSpaceId: dto.reservedSeatSpaceId || null,
        serviceName: snap.serviceName,
        listPrice: snap.listPrice,
        spaceId: snap.spaceId,
        spaceName: snap.spaceName,
      },
      include: { price: true, members: true },
    });
    await syncAbonnementPayments(
      this.prisma,
      abonnement.id,
      0,
      abonnement.payedAmount,
      now,
    );

    await this.prisma.member.update({
      where: { id: dto.memberId },
      data: { plan: Subscription.Membership },
    });

    if (price.reserveSeat && dto.reservedSeatLabel) {
      await this.bookSeatForMember(dto.memberId, dto.reservedSeatLabel.trim(), {
        permanent: true,
        spaceId: dto.reservedSeatSpaceId,
      });
    }

    const switchedJournalId = await switchOpenSessionToSubscription(
      this.prisma,
      dto.memberId,
      price,
    );
    if (switchedJournalId) {
      this.eventsGateway.sendTableUpdates({
        type: 'session_switched_to_subscription',
        journalId: switchedJournalId,
        memberId: dto.memberId,
      });
      this.eventsGateway.sendSessionPricingChanged({
        journalId: switchedJournalId,
        memberId: dto.memberId,
        mode: 'SUBSCRIPTION',
        tierName: price.name,
        amountDue: 0,
      });
      void this.pushService.sendToMember(dto.memberId, {
        title: `Abonnement ${price.name} activé`,
        body: 'Votre session en cours passe sur votre abonnement.',
        tag: `session-pricing-${switchedJournalId}`,
        url: '/m',
      });
    }

    return { ...abonnement, switchedJournalId };
  }

  /**
   * Reception check-in. `auto` starts the visit on the pass ladder (price
   * follows the time spent, like a QR scan); `startedAt` backdates the arrival.
   */
  async quickCheckIn(dto: QuickCheckInDto) {
    let priceId = dto.priceId;
    if (dto.auto && !priceId) {
      const facility = await this.prisma.facility.findFirst({
        orderBy: { createdAt: 'asc' },
        select: { organizationId: true },
      });
      const member = dto.memberId
        ? await this.prisma.member.findUnique({
            where: { id: dto.memberId },
            select: { organizationId: true },
          })
        : null;
      const orgId = member?.organizationId || facility?.organizationId;
      if (!orgId) throw new BadRequestException('Aucune organisation configurée');
      const ctx = await loadPricingContext(this.prisma, orgId);
      priceId = ladderFor(ctx.ladder, PriceCategory.JOURNEE)[0]?.priceId;
      if (!priceId) {
        throw new BadRequestException(
          'Aucun pass (2h, 4h…) configuré pour le tarif auto',
        );
      }
    }
    if (!priceId) throw new BadRequestException('Tarif requis');

    let startedAt: Date | null = null;
    if (dto.startedAt) {
      const d = new Date(dto.startedAt);
      if (Number.isNaN(d.getTime())) throw new BadRequestException('Heure invalide');
      if (d.getTime() > Date.now() + 60_000) {
        throw new BadRequestException("L'heure d'arrivée est dans le futur");
      }
      // Only backdate when it is really earlier than now
      if (Date.now() - d.getTime() > 60_000) startedAt = d;
    }

    const res = (await this.quickCheckInPriced({ ...dto, priceId })) as {
      id?: string;
      journals?: { id: string }[];
    };
    const ids = res?.journals?.length
      ? res.journals.map((j) => j.id)
      : res?.id
        ? [res.id]
        : [];
    if (ids.length && (dto.auto || startedAt)) {
      if (startedAt) {
        await this.prisma.journal.updateMany({
          where: { id: { in: ids } },
          data: { registredTime: startedAt },
        });
      }
      if (dto.auto) {
        // Only the visit rows on the auto pass (not a subscription session)
        await this.prisma.journal.updateMany({
          where: { id: { in: ids }, priceId },
          data: {
            pricingMode: 'AUTO',
            fixedPriceId: null,
            fixedServiceName: null,
            fixedDurationHours: null,
            fixedAmount: null,
            fixedAt: null,
          },
        });
      }
      this.eventsGateway.sendTableUpdates({ type: 'quick_checkin_adjusted' });
    }
    return res;
  }

  private async quickCheckInPriced(dto: QuickCheckInDto & { priceId: string }) {
    const labels = [
      ...(dto.seatLabels || []),
      ...(dto.seatLabel ? [dto.seatLabel] : []),
    ]
      .map((s) => s.trim())
      .filter(Boolean);
    const unique = [...new Set(labels)];
    if (unique.length > 1) {
      return this.groupVisitCheckIn({ ...dto, seatLabels: unique });
    }

    if (dto.anonymous) {
      return this.startAnonymousDaySession(dto);
    }

    let memberId = dto.memberId;

    if (!memberId) {
      if (!dto.phone) {
        throw new BadRequestException('memberId or phone is required');
      }
      const facility = await this.prisma.facility.findFirst({
        orderBy: { createdAt: 'asc' },
        select: { organizationId: true },
      });
      const organizationId = facility?.organizationId;
      if (!organizationId) {
        throw new BadRequestException('Aucune organisation configurée');
      }
      const phone = this.normalizePhone(dto.phone);
      let member = await this.findMemberByPhone(phone, organizationId);
      if (!member) {
        const visitorNumber = await this.nextVisitorNumber(organizationId);
        member = await createMember(this.prisma, {
          data: {
            organizationId,
            phone,
            firstName: dto.firstName?.trim() || null,
            lastName: dto.lastName || null,
            visitorNumber,
            credits: 0,
            isActive: true,
            plan: Subscription.Journal,
          },
        });
      } else {
        member = (await this.ensureVisitorIdentity(member, {
          requirePassword: false,
          firstName: dto.firstName,
          lastName: dto.lastName,
        })) as typeof member;
      }
      memberId = member.id;
    } else {
      const member = await this.prisma.member.findUnique({
        where: { id: memberId },
      });
      if (member) {
        await this.ensureVisitorIdentity(member, { requirePassword: false });
      }
    }

    const activeSub = await this.getActiveSubscription(memberId);
    const subKind = activeSub?.price
      ? this.subscriptionKind(activeSub.price)
      : null;
    if (subKind === 'HOURS_POOL') {
      return this.startSubscriptionSession(memberId);
    }

    return this.startDaySession({
      memberId,
      priceId: dto.priceId,
      spaceId: dto.spaceId,
      reserveKind: dto.reserveKind,
      hours: dto.hours,
      tableId: dto.tableId,
      seatLabel: dto.seatLabel || unique[0],
      seatSpaceId: dto.seatSpaceId,
      seatLabels: dto.seatLabels,
      groupVisitId: dto.groupVisitId,
      bundleIds: dto.bundleIds,
    });
  }

  /**
   * Clear non-permanent (or all) seats in a space, optionally converting
   * each unique occupant to a day forfait (journal) with the given price.
   */
  async clearSpaceToForfait(dto: {
    spaceId: string;
    priceId: string;
    includePermanent?: boolean;
    convert?: boolean;
  }) {
    const space = await this.prisma.space.findUnique({
      where: { id: dto.spaceId },
    });
    if (!space) throw new NotFoundException('Espace introuvable');
    const where = {
      spaceId: dto.spaceId,
      isBooked: true,
      eventKey: 'collabora-hub',
      ...(dto.includePermanent ? {} : { isPermanent: false }),
    };
    const before = await this.prisma.seatBooking.findMany({
      where,
      select: { memberId: true, seatId: true },
    });
    const memberIds = [
      ...new Set(
        before.map((b) => b.memberId).filter((id): id is string => !!id),
      ),
    ];
    await this.prisma.seatBooking.deleteMany({ where });

    const converted: { memberId: string; ok: boolean; error?: string }[] = [];
    if (dto.convert !== false && dto.priceId) {
      for (const memberId of memberIds) {
        try {
          const open = await this.getOpenSession(memberId);
          if (open) {
            converted.push({
              memberId,
              ok: false,
              error: 'Session déjà ouverte',
            });
            continue;
          }
          await this.startDaySession({
            memberId,
            priceId: dto.priceId,
          });
          converted.push({ memberId, ok: true });
        } catch (e) {
          converted.push({
            memberId,
            ok: false,
            error: e instanceof Error ? e.message : 'Erreur',
          });
        }
      }
    }

    this.eventsGateway.sendTableUpdates({
      type: 'space_cleared',
      spaceId: dto.spaceId,
    });

    return {
      spaceId: dto.spaceId,
      spaceName: space.name,
      cleared: before.length,
      seats: before.map((b) => b.seatId),
      memberIds,
      converted,
    };
  }

  /** Unnamed walk-ins of the day: "Anonyme 1", "Anonyme 2"… */
  private async nextAnonymousLabel(at: Date) {
    const today = await this.prisma.journal.count({
      where: {
        isAnonymous: true,
        registredTime: { gte: startOfDay(at), lte: endOfDay(at) },
      },
    });
    return `Anonyme ${today + 1}`;
  }

  async groupVisitCheckIn(dto: QuickCheckInDto & { priceId: string }) {
    const labels = [...new Set((dto.seatLabels || []).map((s) => s.trim()))];
    if (labels.length < 2) {
      return this.quickCheckInPriced({
        ...dto,
        seatLabels: undefined,
        seatLabel: labels[0],
      });
    }
    const groupVisitId = dto.groupVisitId || randomUUID();
    const hostDto: QuickCheckInDto & { priceId: string } = {
      ...dto,
      seatLabel: labels[0],
      seatLabels: undefined,
      groupVisitId,
      reserveKind: 'none',
      spaceId: undefined,
      tableId: undefined,
    };
    const host = dto.anonymous
      ? await this.startAnonymousDaySession(hostDto)
      : await this.quickCheckInPriced({ ...hostDto, anonymous: false });
    const baseName =
      (dto.guestName || dto.firstName || '').trim() ||
      (host as { members?: { firstName?: string | null } | null }).members
        ?.firstName ||
      (host as { guestName?: string | null }).guestName ||
      'Groupe';
    const extras = [];
    for (let i = 1; i < labels.length; i++) {
      extras.push(
        await this.startAnonymousDaySession({
          ...dto,
          anonymous: true,
          guestName: `${baseName} · ${labels[i]}`,
          seatLabel: labels[i],
          seatLabels: undefined,
          groupVisitId,
          reserveKind: 'none',
          spaceId: undefined,
          tableId: undefined,
        }),
      );
    }
    return {
      groupVisitId,
      count: 1 + extras.length,
      journals: [host, ...extras],
      ...host,
    };
  }

  /** Walk-in journal with no Member row — counts in finance/journal. */
  async startAnonymousDaySession(dto: QuickCheckInDto & { priceId: string }) {
    const price = await this.prisma.price.findUnique({
      where: { id: dto.priceId },
    });
    if (!price) throw new NotFoundException('Price not found');

    const now = new Date();
    const isHourly = this.isHourlyVisit(price);
    const prepaidHours =
      dto.hours && dto.hours > 0
        ? dto.hours
        : isHourly && price.durationHours && price.durationHours > 0
        ? price.durationHours
        : null;
    const durationHours = isHourly ? prepaidHours : price.durationHours || 2;
    const expectedLeave =
      durationHours != null ? addHours(now, durationHours) : null;
    const payedAmountRaw = isHourly
      ? prepaidHours
        ? price.price * prepaidHours
        : 0
      : price.price;
    const discount = await this.resolveVisitDiscount(
      dto.bookForMemberId || dto.memberId,
      price,
    );
    const afterGroup = this.applyPercentOff(payedAmountRaw, discount.percent);
    const {
      amount: payedAmount,
      snapshot: promoSnapshot,
      useId: promoUseId,
    } = await this.applyAppPromo(
      dto.bookForMemberId || dto.memberId,
      dto.priceId,
      afterGroup,
    );

    const guestName =
      (dto.guestName || dto.firstName || '').trim() ||
      (await this.nextAnonymousLabel(now));

    const snap = saleSnapshotFromPrice(price, {
      id: dto.spaceId || price.spaceId,
      name: null,
    });
    if (snap.spaceId && !snap.spaceName) {
      const sp = await this.prisma.space.findUnique({
        where: { id: snap.spaceId },
        select: { name: true },
      });
      snap.spaceName = sp?.name || null;
    }

    const journal = await this.prisma.journal.create({
      data: {
        memberID: null,
        isAnonymous: true,
        guestName,
        priceId: dto.priceId,
        registredTime: now,
        leaveTime: null,
        isPayed: false,
        isReservation: false,
        payedAmount,
        ...promoSnapshot,
        createdbyUserID: dto.createdbyUserID || null,
        groupVisitId: dto.groupVisitId || null,
        serviceName: snap.serviceName,
        listPrice: snap.listPrice,
        spaceId: snap.spaceId,
        spaceName: snap.spaceName,
      },
      include: { prices: true, members: true },
    });
    await this.linkVisitPromos(journal.id, null, dto.priceId, promoUseId, dto.bundleIds);

    try {
      const seat = dto.seatLabel || dto.seatLabels?.[0];
      if (seat) {
        if (dto.bookForMemberId) {
          await this.bookSeatForMember(dto.bookForMemberId, seat, {
            keepExisting: true,
            spaceId: dto.spaceId || dto.seatSpaceId,
          });
        } else {
          await this.bookAnonymousSeat(seat, journal.id, dto.spaceId || dto.seatSpaceId);
        }
      }
    } catch (err) {
      await this.prisma.journal.delete({ where: { id: journal.id } });
      throw err;
    }

    this.eventsGateway.sendTableUpdates({
      type: 'anonymous_checkin',
      journalId: journal.id,
    });

    return {
      ...journal,
      expectedLeaveTime: expectedLeave,
      remainingMs: expectedLeave
        ? Math.max(0, expectedLeave.getTime() - Date.now())
        : null,
      overtime: false,
      amountDue: payedAmount,
      coveredBySubscription: false,
      discountPercent: discount.percent,
      discountGroup: discount.groupName,
    };
  }

  private async resolveSeatForMember(memberId: string | null | undefined) {
    if (!memberId) return null;
    const booking = await this.prisma.seatBooking.findFirst({
      where: { memberId, isBooked: true, eventKey: 'collabora-hub' },
    });
    if (!booking) return null;
    const seat = await this.prisma.seat.findFirst({
      where: {
        label: booking.seatId,
        spaceId: booking.spaceId,
        isActive: true,
      },
      include: {
        table: true,
        space: true,
      },
    });
    if (!seat) {
      const space = booking.spaceId
        ? await this.prisma.space.findUnique({ where: { id: booking.spaceId } })
        : null;
      return {
        seatLabel: booking.seatId,
        tableName: null as string | null,
        spaceName: space?.name || null,
        spaceId: booking.spaceId,
        isOverflow: false,
        wifiSsid: space?.wifiSsid || null,
        wifiPassword: space?.wifiPassword || null,
      };
    }
    return {
      seatLabel: seat.label,
      tableName: seat.table?.name || null,
      spaceName: seat.space?.name || null,
      spaceId: seat.spaceId,
      isOverflow: seat.isOverflow,
      wifiSsid: seat.space?.wifiSsid || null,
      wifiPassword: seat.space?.wifiPassword || null,
    };
  }

  async bookSeatForMember(
    memberId: string,
    seatLabel: string,
    opts?: { permanent?: boolean; keepExisting?: boolean; spaceId?: string },
  ) {
    const seat = await this.resolveSeatRow(seatLabel, opts?.spaceId);
    if (!seat) throw new NotFoundException('Place introuvable');
    const spaceId = seat.spaceId;
    const permanent = !!opts?.permanent;
    const existing = await this.prisma.seatBooking.findUnique({
      where: {
        eventKey_spaceId_seatId: {
          eventKey: 'collabora-hub',
          spaceId,
          seatId: seatLabel,
        },
      },
    });
    if (existing?.isBooked && existing.memberId !== memberId) {
      await this.throwOccupied('Cette place est déjà prise', [seatLabel], spaceId);
    }
    const previous = await this.prisma.seatBooking.findMany({
      where: {
        memberId,
        isBooked: true,
        eventKey: 'collabora-hub',
      },
    });
    // Take the new place first: when someone else just took it, the member keeps the old one
    const data = {
      isBooked: true,
      memberId,
      isPermanent: permanent || existing?.isPermanent || false,
      bookedAt: new Date(),
    };
    const taken = existing
      ? (
          await this.prisma.seatBooking.updateMany({
            where: { id: existing.id, OR: [{ isBooked: false }, { memberId }] },
            data,
          })
        ).count === 0
      : await this.prisma.seatBooking
          .create({ data: { ...data, eventKey: 'collabora-hub', seatId: seatLabel, spaceId } })
          .then(() => false, seatJustTaken);
    if (taken) await this.throwOccupied('Cette place vient d’être prise', [seatLabel], spaceId);
    if (!opts?.keepExisting) {
      await this.prisma.seatBooking.deleteMany({
        where: {
          memberId,
          isBooked: true,
          eventKey: 'collabora-hub',
          ...(permanent ? {} : { isPermanent: false }),
          NOT: { spaceId, seatId: seatLabel },
        },
      });
    }
    const booked = await this.prisma.seatBooking.findUniqueOrThrow({
      where: {
        eventKey_spaceId_seatId: { eventKey: 'collabora-hub', spaceId, seatId: seatLabel },
      },
    });
    const from = previous.find(
      (p) => !(p.spaceId === spaceId && p.seatId === seatLabel),
    );
    const journalId = await this.openJournalIdForMember(memberId);
    await this.attachSpaceSnapshotToJournal(journalId, spaceId);
    if (from && from.seatId !== seatLabel) {
      await this.recordSeatStay({
        type: 'seat.moved',
        memberId,
        seatId: seatLabel,
        journalId,
        meta: {
          fromSeat: from.seatId,
          fromSpaceId: from.spaceId,
          toSeat: seatLabel,
          spaceId,
          spaceName: seat.space?.name || null,
        },
      });
    } else if (!previous.some((p) => p.seatId === seatLabel && p.spaceId === spaceId && p.isBooked)) {
      await this.recordSeatStay({
        type: 'seat.assigned',
        memberId,
        seatId: seatLabel,
        journalId,
        meta: {
          spaceId,
          spaceName: seat.space?.name || null,
        },
      });
    }
    return booked;
  }

  async bookAnonymousSeat(seatLabel: string, journalId: string, spaceId?: string) {
    const seat = await this.resolveSeatRow(seatLabel, spaceId);
    if (!seat) throw new NotFoundException('Place introuvable');
    const existing = await this.prisma.seatBooking.findFirst({
      where: {
        eventKey: 'collabora-hub',
        seatId: seatLabel,
        spaceId: seat.spaceId,
        isBooked: true,
      },
    });
    if (existing) {
      await this.throwOccupied(
        'Cette place est déjà prise',
        [seatLabel],
        seat.spaceId,
      );
    }
    const id = randomUUID();
    const done = await this.prisma.$transaction([
      this.prisma.seatBooking.create({
        data: {
          id,
          eventKey: 'collabora-hub',
          seatId: seatLabel,
          spaceId: seat.spaceId,
          isBooked: true,
          bookedAt: new Date(),
          memberId: null,
        },
      }),
      this.prisma.opsEvent.create({
        data: guestSeatEvent(journalId, { id, seatId: seatLabel }),
      }),
    ]).catch((e) => {
      seatJustTaken(e);
      return this.throwOccupied('Cette place vient d’être prise', [seatLabel], seat.spaceId);
    });
    return done[0];
  }

    async applyVisitSpaceBooking(
    memberId: string,
    price: {
      spaceId?: string | null;
      category?: string | null;
      billingUnit?: string | null;
      occupySeat?: boolean;
      occupyWhole?: boolean;
    },
    opts?: {
      spaceId?: string;
      reserveKind?: 'open' | 'salle' | 'all' | 'none';
      tableId?: string;
      seatLabel?: string;
      seatLabels?: string[];
      occupyWhole?: boolean;
    },
  ) {
    const labels = [
      ...(opts?.seatLabels || []),
      ...(opts?.seatLabel ? [opts.seatLabel] : []),
    ]
      .map((s) => s.trim())
      .filter(Boolean);
    const unique = [...new Set(labels)];
    if (unique.length) {
      for (let i = 0; i < unique.length; i++) {
        await this.bookSeatForMember(memberId, unique[i], {
          keepExisting: i > 0,
          spaceId: opts?.spaceId,
        });
      }
      return;
    }
    if (opts?.reserveKind === 'none') return;
    const wholeSpaceId = opts?.spaceId || price.spaceId || undefined;
    const bookWhole =
      opts?.occupyWhole ||
      (!!price.occupyWhole && price.occupySeat === false);
    if (bookWhole && wholeSpaceId) {
      await this.bookSeatsForMemberByKind(memberId, { spaceId: wholeSpaceId });
      return;
    }
    if (opts?.reserveKind) {
      await this.bookSeatsForMemberByKind(memberId, {
        kind: opts.reserveKind,
      });
      return;
    }
    if (opts?.spaceId || opts?.tableId) {
      await this.bookSeatsForMemberByKind(memberId, {
        spaceId: opts.spaceId,
        tableId: opts?.tableId,
      });
    }
  }

  async bookSeatsForMemberByKind(
    memberId: string,
    opts: {
      spaceId?: string;
      kind?: 'open' | 'salle' | 'all' | 'none';
      tableId?: string;
    },
  ) {
    if (opts.kind === 'none') return;
    const spaces = await this.prisma.space.findMany({
      include: { seats: { where: { isActive: true } } },
      orderBy: { sortOrder: 'asc' },
    });
    let target = spaces;
    let label = 'espace';
    if (opts.tableId) {
      const table = await this.prisma.table.findUnique({
        where: { id: opts.tableId },
        include: { seats: { where: { isActive: true } }, space: true },
      });
      if (!table) throw new BadRequestException('Table introuvable');
      const seats = table.seats.filter((seat) => !seat.isOverflow);
      if (!seats.length) {
        throw new BadRequestException(`Aucune place sur ${table.name}`);
      }
      await this.bookSeatRows(memberId, seats, table.name);
      return { booked: seats.length, label: table.name };
    }
    if (opts.spaceId) {
      target = spaces.filter((s) => s.id === opts.spaceId);
      label = target[0]?.name || 'espace';
    } else if (opts.kind === 'open') {
      const open = spaces.filter(
        (s) => this.spaceKind(s) === PriceCategory.OPEN_SPACE,
      );
      if (!open.length) {
        throw new BadRequestException('Aucun open space créé');
      }
      target = open;
      label = 'open space';
    } else if (opts.kind === 'salle') {
      const salle = spaces.filter(
        (s) => this.spaceKind(s) === PriceCategory.SALLE,
      );
      if (!salle.length) {
        throw new BadRequestException('Aucune salle de réunion créée');
      }
      target = salle;
      label = 'salle de réunion';
    } else if (opts.kind === 'all') {
      label = 'tous les espaces';
    } else if (!opts.spaceId) {
      return;
    }

    const seats = target.flatMap((s) =>
      s.seats.filter((seat) => !seat.isOverflow),
    );
    if (!seats.length) {
      throw new BadRequestException(`Aucune place à réserver (${label})`);
    }
    await this.bookSeatRows(memberId, seats, label);
    return { booked: seats.length, label };
  }

  async moveSeat(dto: MoveSeatDto) {
    const toLabel = dto.toSeatLabel.trim();
    if (!toLabel) throw new BadRequestException('Place cible requise');
    if (!dto.memberId && !dto.fromSeatLabel) {
      throw new BadRequestException('memberId ou fromSeatLabel requis');
    }

    const destSeat = await this.resolveSeatRow(toLabel, dto.toSpaceId);
    if (!destSeat) throw new NotFoundException('Place cible introuvable');

    const dest = await this.prisma.seatBooking.findFirst({
      where: {
        eventKey: 'collabora-hub',
        seatId: toLabel,
        spaceId: destSeat.spaceId,
        isBooked: true,
      },
    });
    if (dest) {
      await this.throwOccupied(
        'La place cible est déjà prise',
        [toLabel],
        destSeat.spaceId,
      );
    }

    let booking = dto.fromSeatLabel
      ? await this.prisma.seatBooking.findFirst({
          where: {
            eventKey: 'collabora-hub',
            seatId: dto.fromSeatLabel.trim(),
            isBooked: true,
            ...(dto.fromSpaceId ? { spaceId: dto.fromSpaceId } : {}),
          },
        })
      : null;
    if (!booking && dto.memberId) {
      const many = await this.prisma.seatBooking.findMany({
        where: {
          memberId: dto.memberId,
          isBooked: true,
          eventKey: 'collabora-hub',
        },
      });
      if (many.length > 1 && !dto.fromSeatLabel) {
        throw new BadRequestException(
          'Plusieurs places — précisez fromSeatLabel',
        );
      }
      booking = many[0] || null;
    }
    if (!booking) throw new NotFoundException('Place source introuvable');
    if (dto.memberId && booking.memberId && booking.memberId !== dto.memberId) {
      throw new BadRequestException('Cette place n’appartient pas au visiteur');
    }

    const updated = await this.prisma.seatBooking
      .update({
        where: { id: booking.id },
        data: {
          seatId: toLabel,
          spaceId: destSeat.spaceId,
          bookedAt: new Date(),
        },
      })
      .catch((e) => {
        seatJustTaken(e);
        return this.throwOccupied('Cette place vient d’être prise', [toLabel], destSeat.spaceId);
      });
    const journalId = booking.memberId
      ? await this.openJournalIdForMember(booking.memberId)
      : null;
    await this.attachSpaceSnapshotToJournal(journalId, destSeat.spaceId);
    await this.recordSeatStay({
      type: 'seat.moved',
      memberId: booking.memberId,
      seatId: toLabel,
      journalId,
      meta: {
        fromSeat: booking.seatId,
        fromSpaceId: booking.spaceId,
        toSeat: toLabel,
        spaceId: destSeat.spaceId,
        spaceName: destSeat.space?.name || null,
      },
    });
    this.eventsGateway.sendTableUpdates({
      type: 'seat_moved',
      memberId: booking.memberId,
      fromSeatLabel: booking.seatId,
      toSeatLabel: toLabel,
      fromSpaceId: booking.spaceId,
      toSpaceId: destSeat.spaceId,
    });
    return updated;
  }

  private async bookSeatRows(
    memberId: string,
    seats: { label: string; spaceId: string }[],
    label: string,
  ) {
    const taken = await this.prisma.seatBooking.findMany({
      where: {
        eventKey: 'collabora-hub',
        isBooked: true,
        NOT: { memberId },
        OR: seats.map((s) => ({ spaceId: s.spaceId, seatId: s.label })),
      },
    });
    if (taken.length) {
      await this.throwOccupied(
        `${label} occupé (${taken.length} place(s) déjà prises)`,
        taken.map((t) => t.seatId),
      );
    }
    await this.prisma
      .$transaction([
        this.prisma.seatBooking.deleteMany({
          where: {
            memberId,
            isBooked: true,
            eventKey: 'collabora-hub',
            isPermanent: false,
          },
        }),
        this.prisma.seatBooking.createMany({
          data: seats.map((s) => ({
            eventKey: 'collabora-hub',
            seatId: s.label,
            spaceId: s.spaceId,
            isBooked: true,
            bookedAt: new Date(),
            memberId,
          })),
        }),
      ])
      .catch((e) => {
        seatJustTaken(e);
        return this.throwOccupied(`${label} vient d’être pris`, seats.map((x) => x.label));
      });
    const journalId = await this.openJournalIdForMember(memberId);
    for (const s of seats) {
      await this.recordSeatStay({
        type: 'seat.assigned',
        memberId,
        seatId: s.label,
        journalId,
        meta: { spaceId: s.spaceId },
      });
    }
  }

  async bookAllOpenSpaceSeats(memberId: string) {
    return this.bookSeatsForMemberByKind(memberId, { kind: 'open' });
  }

  /** Check-in for active subscription — creates a journal row (visible in admin journal). */
  async startSubscriptionSession(memberId: string) {
    return withMemberLock(memberId, () => this.startSubscriptionSessionNow(memberId));
  }

  private async startSubscriptionSessionNow(memberId: string) {
    const sub = await this.getActiveSubscription(memberId);
    if (!sub?.price) {
      throw new BadRequestException('Aucun abonnement actif');
    }

    await this.releaseStaleBookings();

    if (await this.getOpenSession(memberId)) {
      throw new ConflictException('Session déjà ouverte');
    }

    const kind = this.subscriptionKind(sub.price);
    let remainingCredit: number | null = null;
    if (this.isPeriodKind(kind)) {
      const quota = this.periodDailyQuotaHours(
        sub.price,
        kind as 'SEMI_DAY' | 'FULL_DAY',
      );
      const used = await this.dailySubscriptionUsedHours(memberId, sub.priceId);
      remainingCredit = Math.max(0, quota - used);
      if (remainingCredit <= 0.01) {
        throw new BadRequestException(
          'Crédit abonnement du jour épuisé. Vous pouvez prendre un pass.',
        );
      }
    }
    if (kind === 'HOURS_POOL') {
      const remaining =
        (sub.hoursQuota || sub.price.durationHours || 0) - (sub.hoursUsed || 0);
      if (remaining <= 0) {
        throw new BadRequestException('Heures d’abonnement épuisées');
      }
    }

    const now = new Date();
    const packHours =
      kind === 'SEMI_DAY' || kind === 'FULL_DAY'
        ? remainingCredit
        : null;
    const expectedLeave = packHours ? addHours(now, packHours) : null;

    const snap = saleSnapshotFromPrice(sub.price, {
      id: sub.reservedSeatSpaceId || sub.spaceId || sub.price.spaceId,
      name: sub.spaceName || null,
    });
    if (snap.spaceId && !snap.spaceName) {
      const sp = await this.prisma.space.findUnique({
        where: { id: snap.spaceId },
        select: { name: true },
      });
      snap.spaceName = sp?.name || null;
    }

    const expected = await this.expectedToday(memberId);
    const { journal } = await this.openVisit(memberId, expected, {
      memberID: memberId,
      priceId: sub.priceId,
      registredTime: now,
      leaveTime: null,
      isPayed: true,
      isReservation: false,
      payedAmount: 0,
      serviceName: snap.serviceName,
      listPrice: snap.listPrice,
      spaceId: snap.spaceId,
      spaceName: snap.spaceName,
    });
    const booking = expected && !isRoomRow(expected.row) ? expected.booking : null;
    const bookedSeat = await this.bookedSeatIfFree(booking);
    if (bookedSeat) await this.takeBookedSeats(memberId, bookedSeat, booking);
    await this.chargeBookingFee(booking);

    if (
      !bookedSeat &&
      sub.reservedSeatLabel &&
      this.seatPrivilegeActiveNow(sub.price as any)
    ) {
      await this.bookSeatForMember(memberId, sub.reservedSeatLabel, {
        permanent: true,
        spaceId: sub.reservedSeatSpaceId || undefined,
      });
    }

    const seat = await this.resolveSeatForMember(memberId);

    this.eventsGateway.sendTableUpdates({
      type: 'subscription_scan_in',
      journalId: journal.id,
      memberId,
      seatLabel: seat?.seatLabel || null,
    });
    const firstVisit = await this.announceFirstVisit(memberId, journal.id);

    return {
      ...journal,
      firstVisit,
      expectedLeaveTime: expectedLeave,
      remainingMs: expectedLeave
        ? Math.max(0, expectedLeave.getTime() - Date.now())
        : kind === 'HOURS_POOL'
        ? Math.max(
            0,
            ((sub.hoursQuota || sub.price.durationHours || 0) -
              (sub.hoursUsed || 0)) *
              3600_000,
          )
        : null,
      overtime: false,
      amountDue: 0,
      coveredBySubscription: true,
      subscriptionKind: kind,
      seat,
    };
  }

  async scanIn(memberId: string) {
    return withMemberLock(memberId, () => this.scanInNow(memberId));
  }

  private async scanInNow(memberId: string) {
    const alreadyOpen = await this.openSessionForRescan(memberId);
    if (alreadyOpen) return alreadyOpen;
    return this.startSubscriptionSession(memberId);
  }

  /**
   * Scanning again never restarts or closes a session: return the running one.
   * Checked out < 59 min ago → the same visit is reopened (first arrival time kept).
   */
  private async openSessionForRescan(memberId: string) {
    const running = await this.getOpenSession(memberId);
    const open = running ?? (await this.reopenRecentCheckout(memberId));
    if (!open) return null;
    const session = await this.enrichSessionWithSeat(open as any);
    return session ? { ...session, alreadyOpen: true, resumed: !running } : null;
  }

  /**
   * Check-out then check-in again within 59 min = one visit, not two rows.
   * Only unpaid visits (or subscription ones, nothing to cash) are reopened.
   */
  private async reopenRecentCheckout(memberId: string) {
    const now = new Date();
    const last = await this.prisma.journal.findFirst({
      where: {
        memberID: memberId,
        isReservation: false,
        leaveTime: { gte: new Date(now.getTime() - REOPEN_WINDOW_MS) },
        registredTime: { gte: startOfDay(now) },
      },
      orderBy: { leaveTime: 'desc' },
    });
    if (!last?.leaveTime) return null;
    const cashed = (last.paidAmount ?? 0) > 0 || (last.isPayed && last.payedAmount > 0);
    if (cashed) return null;

    // Hours-pool abonnement: checkout charged the hours, the next checkout charges the whole stay
    const sub = await this.getActiveSubscription(memberId);
    if (
      sub?.price &&
      sub.priceId === last.priceId &&
      this.subscriptionKind(sub.price) === 'HOURS_POOL'
    ) {
      const charged = Math.max(
        0.25,
        Math.ceil(
          ((last.leaveTime.getTime() - last.registredTime.getTime()) / 3600_000) * 4,
        ) / 4,
      );
      await this.prisma.abonnement.update({
        where: { id: sub.id },
        data: { hoursUsed: Math.max(0, (sub.hoursUsed || 0) - charged) },
      });
    }

    const reopened = await this.prisma.journal.update({
      where: { id: last.id },
      data: { leaveTime: null, amountAtCheckout: null },
      include: { prices: true, members: { include: { group: true } } },
    });

    // Give back the seat(s) released at checkout when still free
    const released = await this.prisma.opsEvent.findMany({
      where: {
        journalId: last.id,
        type: 'seat.released',
        occurredAt: { gte: new Date(last.leaveTime.getTime() - 60_000) },
      },
      orderBy: { createdAt: 'desc' },
    });
    const seen = new Set<string>();
    for (const ev of released) {
      if (!ev.seatId || seen.has(ev.seatId)) continue;
      seen.add(ev.seatId);
      const spaceId = (ev.meta as { spaceId?: string } | null)?.spaceId;
      try {
        await this.bookSeatForMember(memberId, ev.seatId, {
          spaceId: spaceId || undefined,
          keepExisting: true,
        });
      } catch {
        /* taken meanwhile — reception assigns one */
      }
    }

    this.eventsGateway.sendTableUpdates({
      type: 'session_resumed',
      journalId: reopened.id,
      memberId,
    });
    return reopened;
  }

  enrichSession(
    session: {
      id: string;
      registredTime: Date;
      leaveTime: Date | null;
      payedAmount: number;
      isPayed: boolean;
      prices: {
        durationHours: number | null;
        billingUnit: BillingUnit | null;
        price: number;
        name: string;
        category?: PriceCategory | null;
      } | null;
      members?: Parameters<typeof memberDiscountPercent>[0];
    } | null,
  ) {
    if (!session) return null;
    const isHourly = session.prices
      ? this.isHourlyVisit(session.prices)
      : false;
    const durationHours = isHourly
      ? session.prices?.durationHours && session.prices.durationHours > 0
        ? session.prices.durationHours
        : null
      : session.prices?.durationHours || 2;
    const expectedLeaveTime =
      durationHours != null
        ? addHours(new Date(session.registredTime), durationHours)
        : null;
    const now = Date.now();
    const remainingMs = expectedLeaveTime
      ? expectedLeaveTime.getTime() - now
      : null;
    const overtime = remainingMs !== null && remainingMs < 0;

    let amountDue = session.payedAmount;
    if (isHourly && session.prices && !session.leaveTime) {
      const elapsed = this.billableHours(
        new Date(session.registredTime),
        new Date(now),
      );
      const rate = this.applyPercentOff(
        session.prices.price,
        memberDiscountPercent(session.members, session.prices),
      );
      amountDue = Math.max(session.payedAmount || 0, elapsed * rate);
    }

    return {
      ...session,
      expectedLeaveTime,
      remainingMs,
      overtime,
      amountDue,
    };
  }

  async enrichSessionWithSeat(
    session: Parameters<MobileService['enrichSession']>[0] & {
      memberID?: string | null;
      priceId?: string;
    },
  ) {
    const base = this.enrichSession(session);
    if (!base) return null;
    const seat = await this.resolveSeatForMember(session?.memberID);
    const sub = session?.memberID
      ? await this.getActiveSubscription(session.memberID)
      : null;
    const kind =
      sub?.price && session.priceId === sub.priceId
        ? this.subscriptionKind(sub.price)
        : sub?.price && session.prices?.category === PriceCategory.ABONNEMENT
        ? this.subscriptionKind(sub.price)
        : null;
    const sessionElapsedMs = Math.max(
      0,
      Date.now() - new Date(session.registredTime).getTime(),
    );
    const hoursQuota = sub?.hoursQuota || sub?.price?.durationHours || 0;
    const hoursUsed = sub?.hoursUsed || 0;

    if (kind === 'HOURS_POOL' && sub && !session.leaveTime) {
      const remainingHours = Math.max(0, hoursQuota - hoursUsed);
      const elapsedHours = sessionElapsedMs / (1000 * 60 * 60);
      const poolRemainingMs = (remainingHours - elapsedHours) * 3600_000;
      return {
        ...base,
        seat,
        remainingMs: poolRemainingMs,
        sessionElapsedMs,
        overtime: poolRemainingMs < 0,
        amountDue: 0,
        coveredBySubscription: true,
        subscriptionKind: kind,
        hoursQuota,
        hoursUsed,
        hoursRemaining: Math.max(0, remainingHours - elapsedHours),
        hoursConsumedThisSession: elapsedHours,
      };
    }
    if (kind) {
      return {
        ...base,
        seat,
        sessionElapsedMs,
        amountDue: 0,
        coveredBySubscription: true,
        subscriptionKind: kind,
        hoursQuota: kind === 'HOURS_POOL' ? hoursQuota : null,
        hoursUsed: kind === 'HOURS_POOL' ? hoursUsed : null,
      };
    }
    const pricing = await this.sessionPricingPayload(session as any);
    if (pricing) {
      return {
        ...base,
        seat,
        sessionElapsedMs,
        expectedLeaveTime: new Date(pricing.tierEndsAt),
        remainingMs: pricing.tierEndsAt - Date.now(),
        overtime: pricing.overtime,
        amountDue: pricing.amountDue,
        pricing,
      };
    }
    return { ...base, seat, sessionElapsedMs };
  }

  private async sessionPricingPayload(
    session: PricedJournalRow & {
      memberID?: string | null;
      members?: (PricedJournalRow['members'] & { organizationId?: string | null }) | null;
    },
  ) {
    if (!session) return null;
    let members = session.members;
    if (session.memberID && (!members || members.group === undefined)) {
      members = await this.prisma.member.findUnique({
        where: { id: session.memberID },
        include: { group: true },
      });
    }
    let organizationId = members?.organizationId ?? null;
    if (!organizationId && session.prices?.id) {
      organizationId =
        (
          await this.prisma.price.findUnique({
            where: { id: session.prices.id },
            select: { organizationId: true },
          })
        )?.organizationId ?? null;
    }
    const ctx = await loadPricingContext(this.prisma, organizationId);
    return pricingPayload({ ...session, members }, ctx);
  }

  async createVisitRequest(dto: CreateVisitRequestDto) {
    const member = await this.prisma.member.findUnique({
      where: { id: dto.memberId },
      include: { organization: { select: { slug: true } } },
    });
    if (!member) throw new NotFoundException('Member not found');

    const price = await this.prisma.price.findUnique({
      where: { id: dto.priceId },
      include: { offerSpaces: true },
    });
    if (!price) throw new NotFoundException('Price not found');

    if (dto.type === VisitRequestType.DAY) {
      this.assertCreneau(price);
      const activeSub = await this.getActiveSubscription(dto.memberId);
      const subKind = activeSub?.price
        ? this.subscriptionKind(activeSub.price)
        : null;
      if (subKind === 'HOURS_POOL') {
        throw new BadRequestException(
          'Abonnement heures : pointez (scan) pour entrer. Pas de pass.',
        );
      }
      if (this.isPeriodKind(subKind) && activeSub?.price) {
        const quota = this.periodDailyQuotaHours(
          activeSub.price,
          subKind as 'SEMI_DAY' | 'FULL_DAY',
        );
        const used = await this.dailySubscriptionUsedHours(
          dto.memberId,
          activeSub.priceId,
        );
        if (used < quota - 0.01) {
          throw new BadRequestException(
            `Crédit abonnement du jour restant (${Math.max(0, quota - used).toFixed(1)} h). Pointez votre présence avant d’acheter un pass.`,
          );
        }
      }
      const openSession = await this.getOpenSession(dto.memberId);
      if (openSession) {
        throw new ConflictException(
          'You already have an open session today. Check out before starting another.',
        );
      }
    }

    const existing = await this.prisma.visitRequest.findFirst({
      where: {
        memberId: dto.memberId,
        status: VisitRequestStatus.PENDING,
      },
    });
    if (existing) {
      throw new ConflictException(
        'You already have a pending request. Please wait for reception.',
      );
    }

    const occupyWhole = !!dto.occupyWhole;
    if (occupyWhole || dto.spaceId) {
      const spaceId = dto.spaceId;
      if (!spaceId) {
        throw new BadRequestException('Choisissez l’espace à réserver');
      }
      const space = await this.prisma.space.findUnique({
        where: { id: spaceId },
      });
      if (!space) throw new NotFoundException('Espace introuvable');
      assertPriceCanOccupy({
        price,
        space,
        mode: occupyWhole ? 'whole' : 'seat',
      });
    }

    const request = await this.prisma.visitRequest.create({
        data: {
          memberId: dto.memberId,
          priceId: dto.priceId,
          type: dto.type,
          status: VisitRequestStatus.PENDING,
          seatLabel: occupyWhole ? null : dto.seatLabel?.trim() || null,
          spaceId: dto.spaceId || null,
          occupyWhole,
          bundleIds: dto.bundleIds ?? [],
          bundleAnswered: dto.bundleIds !== undefined,
        },
      include: {
        member: true,
        price: true,
      },
    });

    const payload = {
      id: request.id,
      type: request.type,
      status: request.status,
      priceName: request.price.name,
      priceAmount: request.price.price,
      memberName:
        [request.member.firstName, request.member.lastName]
          .filter(Boolean)
          .join(' ') || 'Visiteur',
      memberPhone: request.member.phone,
      visitorNumber: request.member.visitorNumber,
      ref: request.member.ref,
      memberId: request.memberId,
      priceId: request.priceId,
      createdAt: request.createdAt,
    };

    const settings = await this.getSeatSettings(member.organization?.slug);
    // Auto-accepter forfaits: DAY only — never auto-activate abonnements.
    const canAutoAccept =
      settings.receptionAway &&
      dto.type === VisitRequestType.DAY &&
      settings.mobileSeatMode !== MobileSeatMode.ADMIN_ASSIGN;

    if (canAutoAccept) {
      const approved = await this.approveVisitRequest(
        request.id,
        request.seatLabel || undefined,
        request.spaceId || undefined,
      );
      return {
        ...approved.request,
        autoApproved: true,
        seat: approved.seat,
        mobileSeatMode: settings.mobileSeatMode,
        receptionAway: settings.receptionAway,
      };
    }

    this.eventsGateway.sendVisitRequest(payload);
    void this.pushService.sendToOrgAdmins(member.organizationId, {
      title: '🚪 Demande d’entrée',
      body: `${payload.memberName} · ${request.price.name || 'Forfait'}`,
      tag: `visit-${request.id}`,
      url: '/dashboard',
    });

    return {
      ...request,
      mobileSeatMode: settings.mobileSeatMode,
      receptionAway: settings.receptionAway,
      autoApproved: false,
    };
  }

  async listVisitRequests(status?: VisitRequestStatus) {
    return this.prisma.visitRequest.findMany({
      where: status ? { status } : undefined,
      include: { member: true, price: { include: { offerSpaces: true } } },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
  }

  async getVisitRequest(id: string) {
    const request = await this.prisma.visitRequest.findUnique({
      where: { id },
      include: {
        member: { include: { organization: { select: { slug: true } } } },
        price: { include: { offerSpaces: true } },
      },
    });
    if (!request) throw new NotFoundException('Visit request not found');
    return request;
  }

  /** Two people deciding at the same moment: only the first one gets through. */
  private async claimVisitRequest(id: string, status: VisitRequestStatus) {
    const { count } = await this.prisma.visitRequest.updateMany({
      where: { id, status: VisitRequestStatus.PENDING },
      data: { status },
    });
    if (!count) throw new ConflictException('Request already resolved');
  }

  async approveVisitRequest(
    id: string,
    seatLabel?: string,
    spaceId?: string,
    occupyWholeFlag?: boolean,
  ) {
    const request = await this.getVisitRequest(id);
    if (request.status !== VisitRequestStatus.PENDING) {
      throw new ConflictException('Request already resolved');
    }

    const settings = await this.getSeatSettings(
      request.member.organization?.slug,
    );
    let assignedLabel = seatLabel?.trim() || request.seatLabel?.trim() || null;
    let assignedSpaceId = spaceId || request.spaceId || undefined;
    const requestKind = this.subscriptionKind(request.price);
    const isSubscriptionRequest =
      request.type === VisitRequestType.SUBSCRIPTION;
    const wantsDedicatedSeat =
      request.type === VisitRequestType.SUBSCRIPTION &&
      !!(request.price as { reserveSeat?: boolean }).reserveSeat;
    const occupyWhole =
      !!occupyWholeFlag ||
      !!request.occupyWhole ||
      (!!request.price.occupyWhole && request.price.occupySeat === false);
    // Subscriptions only take a seat now when the tarif reserves one;
    // otherwise the seat is assigned at each visit, like a day visitor.
    const skipSeat =
      occupyWhole || (isSubscriptionRequest && !wantsDedicatedSeat);

    if (wantsDedicatedSeat) {
      if (!assignedLabel) {
        throw new BadRequestException(
          'Sélectionnez la place réservée pour cet abonnement',
        );
      }
    } else if (occupyWhole) {
      assignedLabel = null;
      if (!assignedSpaceId) {
        assignedSpaceId =
          request.spaceId || linkedSpaceIds(request.price)[0] || undefined;
      }
      if (!assignedSpaceId) {
        throw new BadRequestException(
          'Choisissez l’espace entier à réserver',
        );
      }
      const space = await this.prisma.space.findUnique({
        where: { id: assignedSpaceId },
      });
      if (!space) throw new NotFoundException('Espace introuvable');
      assertPriceCanOccupy({
        price: request.price,
        space,
        mode: 'whole',
      });
    } else if (skipSeat) {
      assignedLabel = null;
      assignedSpaceId = undefined;
    } else if (
      settings.mobileSeatMode === MobileSeatMode.VISITOR_CHOOSE &&
      !assignedLabel
    ) {
      assignedLabel = null;
      assignedSpaceId = undefined;
    } else if (settings.mobileSeatMode === MobileSeatMode.AUTO_ASSIGN) {
      if (!assignedLabel) {
        const free = await this.pickFreeSeat(true);
        assignedLabel = free?.label || null;
        assignedSpaceId = free?.spaceId;
      }
      if (!assignedLabel) {
        throw new BadRequestException('Aucune place libre disponible');
      }
    } else if (settings.mobileSeatMode === MobileSeatMode.ADMIN_ASSIGN) {
      if (!assignedLabel) {
        throw new BadRequestException(
          'Sélectionnez une place sur le plan avant de confirmer',
        );
      }
    } else {
      assignedLabel = assignedLabel || null;
    }

    if (assignedLabel && !assignedSpaceId) {
      assignedSpaceId =
        (await this.resolveSeatRow(assignedLabel))?.spaceId || undefined;
    }

    await this.claimVisitRequest(id, VisitRequestStatus.APPROVED);
    let result: unknown;
    try {
      if (request.type === VisitRequestType.DAY) {
        result = await this.startDaySession({
          memberId: request.memberId,
          priceId: request.priceId,
          // Snapshot only — seat/space booking happens below in approveVisitRequest.
          // Without reserveKind: 'none', spaceId alone books the whole space
          // (often "salle de réunion") for every forfait.
          spaceId: assignedSpaceId,
          reserveKind: 'none',
          bundleIds: request.bundleAnswered ? request.bundleIds : undefined,
        });
      } else {
        result = await this.startSubscription({
          memberId: request.memberId,
          priceId: request.priceId,
          isPayed: true,
          reservedSeatLabel: wantsDedicatedSeat
            ? assignedLabel || undefined
            : undefined,
          reservedSeatSpaceId: wantsDedicatedSeat
            ? assignedSpaceId
            : undefined,
        });
      }

      if (occupyWhole && assignedSpaceId) {
        await this.bookSeatsForMemberByKind(request.memberId, {
          spaceId: assignedSpaceId,
        });
      } else if (assignedLabel && !this.isOpenSpaceDay(request.price)) {
        const activeSub = await this.getActiveSubscription(request.memberId);
        const memberKind = activeSub?.price
          ? this.subscriptionKind(activeSub.price)
          : requestKind;
        if (
          request.type === VisitRequestType.DAY &&
          this.isPeriodKind(memberKind)
        ) {
          // Keep permanent dedicated desk, but drop leftover room/day seats
          // so reservation→forfait does not leave the member’s name everywhere.
          await this.prisma.seatBooking.deleteMany({
            where: {
              memberId: request.memberId,
              isBooked: true,
              eventKey: 'collabora-hub',
              isPermanent: false,
            },
          });
        } else {
          await this.bookSeatForMember(request.memberId, assignedLabel, {
            permanent: wantsDedicatedSeat,
            spaceId: assignedSpaceId,
          });
        }
      }
    } catch (e) {
      // Not accepted after all: reception can try again
      await this.prisma.visitRequest.updateMany({
        where: { id, status: VisitRequestStatus.APPROVED },
        data: { status: VisitRequestStatus.PENDING },
      });
      throw e;
    }

    const updated = await this.prisma.visitRequest.update({
      where: { id },
      data: {
        status: VisitRequestStatus.APPROVED,
        autoApproved:
          settings.receptionAway &&
          settings.mobileSeatMode === MobileSeatMode.AUTO_ASSIGN,
        seatLabel: assignedLabel,
        spaceId: assignedSpaceId || request.spaceId || null,
      },
      include: { member: true, price: true },
    });

    const seat = assignedLabel
      ? await this.resolveSeatForMember(updated.memberId)
      : null;

    this.eventsGateway.sendVisitRequestResolved({
      id: updated.id,
      status: updated.status,
      type: updated.type,
      memberId: updated.memberId,
      seat,
      mobileSeatMode: settings.mobileSeatMode,
      autoApproved: updated.autoApproved,
    });
    if (updated.autoApproved) {
      this.eventsGateway.sendVisitArrival({
        id: updated.id,
        status: updated.status,
        type: updated.type,
        memberId: updated.memberId,
        memberName:
          [updated.member.firstName, updated.member.lastName]
            .filter(Boolean)
            .join(' ') || 'Visiteur',
        memberPhone: updated.member.phone,
        visitorNumber: updated.member.visitorNumber,
        ref: updated.member.ref,
        priceName: updated.price?.name,
        seatLabel: updated.seatLabel,
        spaceId: updated.spaceId,
        seat,
        createdAt: updated.createdAt,
      });
    }
    this.eventsGateway.sendTableUpdates({
      type: 'visit_approved',
      memberId: updated.memberId,
      requestId: updated.id,
      seatLabel: assignedLabel,
    });
    void this.pushService.sendToMember(updated.memberId, {
      title: 'Demande confirmée',
      body: 'Votre demande a été acceptée par l’accueil.',
      tag: `visit-ok-${updated.id}`,
      url: '/m',
    });

    return {
      request: updated,
      result,
      seat,
      mobileSeatMode: settings.mobileSeatMode,
    };
  }

  /** Auto-approved arrivals not yet acknowledged by reception (today). */
  async listUnackedArrivals() {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const rows = await this.prisma.visitRequest.findMany({
      where: {
        status: VisitRequestStatus.APPROVED,
        autoApproved: true,
        receptionAckedAt: null,
        createdAt: { gte: start },
      },
      include: { member: true, price: { include: { offerSpaces: true } } },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    const newToday = await firstVisitTodayIds(
      this.prisma,
      rows.map((r) => r.memberId),
    );
    return rows.map((r) => ({ ...r, isFirstVisit: newToday.has(r.memberId) }));
  }

  async acknowledgeArrivals(ids?: string[]) {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const where = {
      status: VisitRequestStatus.APPROVED,
      autoApproved: true,
      receptionAckedAt: null,
      createdAt: { gte: start },
      ...(ids?.length ? { id: { in: ids } } : {}),
    };
    const result = await this.prisma.visitRequest.updateMany({
      where,
      data: { receptionAckedAt: new Date() },
    });
    return { acknowledged: result.count };
  }

  async rejectVisitRequest(id: string) {
    const request = await this.getVisitRequest(id);
    if (request.status !== VisitRequestStatus.PENDING) {
      throw new ConflictException('Request already resolved');
    }

    await this.claimVisitRequest(id, VisitRequestStatus.REJECTED);
    const updated = await this.getVisitRequest(id);

    this.eventsGateway.sendVisitRequestResolved({
      id: updated.id,
      status: updated.status,
      type: updated.type,
      memberId: updated.memberId,
    });
    void this.pushService.sendToMember(updated.memberId, {
      title: 'Demande refusée',
      body: 'Votre demande a été refusée par l’accueil.',
      tag: `visit-no-${updated.id}`,
      url: '/m',
    });

    return updated;
  }

  /** Visitor cancels their own pending request to pick another pack. */
  async cancelVisitRequest(id: string, memberId: string) {
    const request = await this.getVisitRequest(id);
    if (request.memberId !== memberId) {
      throw new ConflictException('Not your visit request');
    }
    if (request.status !== VisitRequestStatus.PENDING) {
      throw new ConflictException('Request already resolved');
    }

    await this.claimVisitRequest(id, VisitRequestStatus.REJECTED);
    const updated = await this.getVisitRequest(id);

    this.eventsGateway.sendVisitRequestResolved({
      id: updated.id,
      status: 'CANCELLED',
      type: updated.type,
      memberId: updated.memberId,
    });
    this.eventsGateway.sendTableUpdates({
      type: 'visit_cancelled',
      memberId: updated.memberId,
      requestId: updated.id,
    });

    return updated;
  }

  /** `since` (ISO): only visits from then on (home shows today's), else the last 100. */
  async getVisitHistory(memberId: string, since?: string) {
    const member = await this.prisma.member.findUnique({
      where: { id: memberId },
    });
    if (!member) throw new NotFoundException('Member not found');

    const from = since ? new Date(since) : null;
    const journals = await this.prisma.journal.findMany({
      where: {
        memberID: memberId,
        // A reservation not arrived yet is not a visit to pay
        isReservation: false,
        ...(from && !Number.isNaN(from.getTime()) ? { registredTime: { gte: from } } : {}),
      },
      include: { prices: true },
      orderBy: { registredTime: 'desc' },
      take: 100,
    });

    const now = new Date();
    return journals.map((j) => {
      const end = j.leaveTime || now;
      const start = new Date(j.registredTime);
      const durationMs = Math.max(0, end.getTime() - start.getTime());
      const totalMinutes = Math.floor(durationMs / (1000 * 60));
      const hours = Math.floor(totalMinutes / 60);
      const minutes = totalMinutes % 60;
      const durationLabel =
        hours > 0
          ? `${hours}h${minutes.toString().padStart(2, '0')}m`
          : `${minutes}min`;

      return {
        id: j.id,
        date: j.registredTime,
        registredTime: j.registredTime,
        leaveTime: j.leaveTime,
        durationMs,
        durationLabel,
        payedAmount: j.payedAmount,
        // Still owed after leaving unpaid: the checkout amount minus what was already received
        amountDue:
          j.isPayed || !j.leaveTime
            ? 0
            : Math.max(0, Math.round(((j.amountAtCheckout ?? j.payedAmount) - (j.paidAmount ?? 0)) * 1000) / 1000),
        isPayed: j.isPayed,
        isOpen: !j.leaveTime,
        priceId: j.priceId || null,
        priceName: j.serviceName || j.prices?.name || null,
        price: j.prices
          ? {
              category: j.prices.category,
              categories: j.prices.categories,
              type: j.prices.type,
              billingUnit: j.prices.billingUnit,
              durationHours: j.prices.durationHours,
              periodDays: j.prices.periodDays,
            }
          : null,
      };
    });
  }

  /** All abonnements of a member, newest first (profile history). */
  async listMemberSubscriptions(memberId: string) {
    const rows = await this.prisma.abonnement.findMany({
      where: { memberID: memberId, isReservation: false },
      include: { price: true },
      orderBy: [{ registredDate: 'desc' }, { createdAt: 'desc' }],
      take: 60,
    });
    return rows.map((a) => ({
      id: a.id,
      priceId: a.priceId,
      name: a.serviceName || a.price?.name || 'Abonnement',
      kind: a.price ? this.subscriptionKind(a.price) : null,
      registredDate: a.registredDate,
      leaveDate: a.leaveDate,
      isPayed: a.isPayed,
      payedAmount: a.payedAmount,
      amountDue: a.amountDue ?? a.payedAmount,
      hoursQuota: a.hoursQuota ?? a.price?.durationHours ?? null,
      hoursUsed: a.hoursUsed ?? 0,
      reservedSeatLabel: a.reservedSeatLabel || null,
      price: a.price
        ? {
            category: a.price.category,
            categories: a.price.categories,
            type: a.price.type,
            billingUnit: a.price.billingUnit,
            durationHours: a.price.durationHours,
            periodDays: a.price.periodDays,
          }
        : null,
    }));
  }

  async updateProfile(dto: {
    memberId: string;
    firstName?: string;
    lastName?: string;
    functionality?: string;
    bio?: string;
    avatarUrl?: string;
    skills?: string[];
    services?: string[];
    linkedinUrl?: string;
    openToCollaboration?: boolean;
    showInDirectory?: boolean;
    availability?: MemberAvailability | null;
    lookingFor?: string[];
    todayFocus?: string | null;
    shareAttendance?: boolean;
  }) {
    const member = await this.prisma.member.findUnique({
      where: { id: dto.memberId },
    });
    if (!member) throw new NotFoundException('Member not found');
    const focus =
      dto.todayFocus !== undefined
        ? (dto.todayFocus || '').trim().slice(0, 120) || null
        : undefined;
    const cleanTags = (arr?: string[]) =>
      arr
        ?.map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 12);
    const data: {
      firstName?: string;
      lastName?: string;
      functionality?: string;
      bio?: string;
      avatarUrl?: string;
      skills?: string[];
      services?: string[];
      linkedinUrl?: string | null;
      openToCollaboration?: boolean;
      showInDirectory?: boolean;
      availability?: MemberAvailability | null;
      lookingFor?: string[];
      todayFocus?: string | null;
      todayFocusAt?: Date | null;
      shareAttendance?: boolean;
    } = {
      firstName: dto.firstName !== undefined ? dto.firstName.trim() : undefined,
      lastName: dto.lastName !== undefined ? dto.lastName.trim() : undefined,
      functionality:
        dto.functionality !== undefined ? dto.functionality.trim() : undefined,
      bio: dto.bio !== undefined ? dto.bio.trim() : undefined,
      skills: dto.skills !== undefined ? cleanTags(dto.skills) : undefined,
      services:
        dto.services !== undefined ? cleanTags(dto.services) : undefined,
      linkedinUrl:
        dto.linkedinUrl !== undefined
          ? dto.linkedinUrl.trim() || null
          : undefined,
      openToCollaboration: dto.openToCollaboration,
      showInDirectory: dto.showInDirectory,
      availability: dto.availability,
      lookingFor:
        dto.lookingFor !== undefined ? cleanTags(dto.lookingFor) : undefined,
      todayFocus: focus,
      todayFocusAt:
        focus === undefined ? undefined : focus ? new Date() : null,
      shareAttendance: dto.shareAttendance,
    };
    if (focus !== undefined) await this.publishDailyNote(member, focus);
    try {
      const updated = await this.prisma.member.update({
        where: { id: dto.memberId },
        data: { ...data, avatarUrl: dto.avatarUrl },
      });
      const rewards = await this.maybeAwardProfileMission(updated);
      return {
        ...this.sanitizeMember(updated as any),
        ...rewards,
        points: rewards.points,
      };
    } catch {
      const updated = await this.prisma.member.update({
        where: { id: dto.memberId },
        data,
      });
      const member = {
        ...(updated as any),
        avatarUrl: dto.avatarUrl || (updated as any).avatarUrl || null,
      };
      const rewards = await this.maybeAwardProfileMission(member);
      return {
        ...this.sanitizeMember(member),
        ...rewards,
        points: rewards.points,
      };
    }
  }

  /** True when core profile fields are filled (mission part 1). */
  private isProfileDetailsComplete(member: {
    firstName?: string | null;
    lastName?: string | null;
    functionality?: string | null;
    bio?: string | null;
    skills?: string[] | null;
  }) {
    const first = (member.firstName || '').trim();
    const last = (member.lastName || '').trim();
    const role = (member.functionality || '').trim();
    const bio = (member.bio || '').trim();
    const skills = (member.skills || []).filter((s) => !!s?.trim());
    return !!first && !!last && !!role && (skills.length > 0 || !!bio);
  }

  private isProfileAvatarComplete(member: { avatarUrl?: string | null }) {
    const url = (member.avatarUrl || '').trim();
    return url.length >= 24;
  }

  /** One-time PROFILE_DETAILS (800) + PROFILE_AVATAR (200) → gold trophy. */
  private async maybeAwardProfileMission(member: {
    id: string;
    points?: number | null;
    firstName?: string | null;
    lastName?: string | null;
    functionality?: string | null;
    bio?: string | null;
    skills?: string[] | null;
    avatarUrl?: string | null;
  }): Promise<{
    pointsAwarded: number;
    points: number;
    newTrophies: string[];
    profileRewards: { details: boolean; avatar: boolean };
  }> {
    let pointsAwarded = 0;
    let points = member.points ?? 0;
    const profileRewards = { details: false, avatar: false };
    let trigger: PointEvent | undefined;

    if (this.isProfileDetailsComplete(member)) {
      const already = await this.prisma.memberPointEntry.findFirst({
        where: {
          memberId: member.id,
          event: PointEvent.PROFILE_DETAILS,
          status: {
            in: [PointEntryStatus.CREDITED, PointEntryStatus.PENDING],
          },
        },
      });
      if (!already) {
        const credited = await earnPoints(this.prisma, {
          memberId: member.id,
          amount: PROFILE_DETAILS_POINTS,
          event: PointEvent.PROFILE_DETAILS,
          refId: member.id,
        });
        if (credited && credited.amount > 0) {
          pointsAwarded += credited.amount;
          points = credited.points;
          profileRewards.details = true;
          trigger = PointEvent.PROFILE_DETAILS;
        }
      }
    }

    if (this.isProfileAvatarComplete(member)) {
      const already = await this.prisma.memberPointEntry.findFirst({
        where: {
          memberId: member.id,
          event: PointEvent.PROFILE_AVATAR,
          status: {
            in: [PointEntryStatus.CREDITED, PointEntryStatus.PENDING],
          },
        },
      });
      if (!already) {
        const credited = await earnPoints(this.prisma, {
          memberId: member.id,
          amount: PROFILE_AVATAR_POINTS,
          event: PointEvent.PROFILE_AVATAR,
          refId: member.id,
        });
        if (credited && credited.amount > 0) {
          pointsAwarded += credited.amount;
          points = credited.points;
          profileRewards.avatar = true;
          trigger = PointEvent.PROFILE_AVATAR;
        }
      }
    }

    const newTrophies = await this.evaluateTrophies(member.id, trigger);

    return { pointsAwarded, points, newTrophies, profileRewards };
  }

  async listCommunity(excludeMemberId?: string) {
    let organizationId: string | undefined;
    if (excludeMemberId) {
      const self = await this.prisma.member.findUnique({
        where: { id: excludeMemberId },
        select: { organizationId: true },
      });
      organizationId = self?.organizationId;
    }
    // Community = people on site right now (open session today) only.
    const now = new Date();
    const open = await this.prisma.journal.findMany({
      where: {
        leaveTime: null,
        isReservation: false,
        memberID: { not: null },
        registredTime: { gte: startOfDay(now), lt: endOfDay(now) },
        ...(organizationId ? { members: { organizationId } } : {}),
      },
      select: { memberID: true, registredTime: true },
      orderBy: { registredTime: 'desc' },
    });
    const arrivedAt = new Map<string, Date>();
    for (const j of open) {
      if (j.memberID && !arrivedAt.has(j.memberID)) {
        arrivedAt.set(j.memberID, j.registredTime);
      }
    }
    if (excludeMemberId) arrivedAt.delete(excludeMemberId);
    if (!arrivedAt.size) return [];

    const ids = [...arrivedAt.keys()];
    const [members, seats] = await Promise.all([
      this.prisma.member.findMany({
        where: { id: { in: ids }, deletedAt: null, showInDirectory: true },
      }),
      this.seatsForMembers(ids),
    ]);
    return members
      .map((m) => ({
        ...this.communityMember(m),
        isPresent: true,
        presentSince: arrivedAt.get(m.id)!.toISOString(),
        seat: seats.get(m.id) ?? null,
      }))
      .sort((a, b) => b.presentSince.localeCompare(a.presentSince));
  }

  /** One note per member per day: replacing it bumps it to the top; null removes it. */
  private async publishDailyNote(
    member: { id: string; organizationId: string },
    text: string | null,
  ) {
    await this.prisma.communityNote.deleteMany({
      where: {
        memberId: member.id,
        createdAt: { gte: startOfDay(new Date()) },
      },
    });
    if (text) {
      await this.prisma.communityNote.create({
        data: {
          organizationId: member.organizationId,
          memberId: member.id,
          text,
        },
      });
    }
    this.eventsGateway.sendCommunityNote({
      type: 'community_note',
      organizationId: member.organizationId,
      memberId: member.id,
    });
  }

  /** "Fil du jour" for the viewer's organization + live presence count. */
  async communityFeed(viewerId?: string) {
    if (!viewerId) return { notes: [], presentCount: 0 };
    const viewer = await this.prisma.member.findUnique({
      where: { id: viewerId },
      select: { organizationId: true },
    });
    if (!viewer) throw new NotFoundException('Membre introuvable');
    const now = new Date();
    const [notes, open] = await Promise.all([
      this.prisma.communityNote.findMany({
        where: {
          organizationId: viewer.organizationId,
          createdAt: { gte: startOfDay(now) },
          member: { deletedAt: null, showInDirectory: true },
        },
        include: {
          member: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              avatarUrl: true,
              functionality: true,
            },
          },
        },
        orderBy: { createdAt: 'desc' },
        take: 50,
      }),
      this.prisma.journal.findMany({
        where: {
          leaveTime: null,
          isReservation: false,
          memberID: { not: null },
          registredTime: { gte: startOfDay(now), lt: endOfDay(now) },
          members: {
            organizationId: viewer.organizationId,
            deletedAt: null,
            showInDirectory: true,
          },
        },
        select: { memberID: true },
      }),
    ]);
    const presentIds = new Set(open.map((j) => j.memberID!));
    presentIds.delete(viewerId);
    return {
      presentCount: presentIds.size,
      notes: notes.map((n) => ({
        id: n.id,
        text: n.text,
        createdAt: n.createdAt.toISOString(),
        isMine: n.memberId === viewerId,
        author: { ...n.member, isPresent: presentIds.has(n.memberId) },
      })),
    };
  }

  @Cron(CronExpression.EVERY_DAY_AT_MIDNIGHT)
  async wipeYesterdayNotes() {
    await this.prisma.communityNote.deleteMany({
      where: { createdAt: { lt: startOfDay(new Date()) } },
    });
  }

  /** Public-facing member shape: no phone / email for other members. */
  private communityMember(m: Parameters<MobileService['sanitizeMember']>[0]) {
    const { phone: _phone, email: _email, ref: _ref, ...rest } = this.sanitizeMember(m);
    return rest;
  }

  /** Current seat (space + label) for many members in 3 queries. */
  private async seatsForMembers(memberIds: string[]) {
    const out = new Map<
      string,
      { seatLabel: string; spaceName: string | null; spaceId: string }
    >();
    if (!memberIds.length) return out;
    const bookings = await this.prisma.seatBooking.findMany({
      where: {
        memberId: { in: memberIds },
        isBooked: true,
        eventKey: 'collabora-hub',
      },
      select: { memberId: true, seatId: true, spaceId: true, isPermanent: true },
      orderBy: { bookedAt: 'desc' },
    });
    const spaceIds = [...new Set(bookings.map((b) => b.spaceId))];
    const spaces = spaceIds.length
      ? await this.prisma.space.findMany({
          where: { id: { in: spaceIds } },
          select: { id: true, name: true },
        })
      : [];
    const spaceName = new Map(spaces.map((s) => [s.id, s.name]));
    // Prefer today's (non-permanent) booking over a subscription's fixed seat
    const ordered = [
      ...bookings.filter((b) => !b.isPermanent),
      ...bookings.filter((b) => b.isPermanent),
    ];
    for (const b of ordered) {
      if (!b.memberId || out.has(b.memberId)) continue;
      out.set(b.memberId, {
        seatLabel: b.seatId,
        spaceId: b.spaceId,
        spaceName: spaceName.get(b.spaceId) ?? null,
      });
    }
    return out;
  }

  async getCommunityMember(memberId: string, viewerId?: string) {
    const member = await this.prisma.member.findUnique({
      where: { id: memberId },
    });
    if (!member || member.deletedAt) {
      throw new NotFoundException('Membre introuvable');
    }
    if (!member.showInDirectory && member.id !== viewerId) {
      throw new NotFoundException('Profil non publié');
    }
    const now = new Date();
    const present = await this.prisma.journal.findFirst({
      where: {
        memberID: memberId,
        isReservation: false,
        leaveTime: null,
        registredTime: { gte: startOfDay(now), lt: endOfDay(now) },
      },
      select: { id: true },
    });
    const events = await this.prisma.eventRegistration.findMany({
      where: {
        memberId,
        status: {
          in: [
            EventRegistrationStatus.ATTENDED,
            EventRegistrationStatus.REGISTERED,
          ],
        },
        event: { status: EventStatus.PUBLISHED },
      },
      include: {
        event: {
          select: {
            id: true,
            title: true,
            kind: true,
            startAt: true,
            endAt: true,
            location: true,
            coverImage: true,
            status: true,
          },
        },
      },
      orderBy: { event: { startAt: 'desc' } },
      take: 30,
    });
    const seat = present
      ? (await this.seatsForMembers([memberId])).get(memberId) ?? null
      : null;
    // Trophy shelf is public; streak & level only when the member opted in
    const unlocked = await this.prisma.memberTrophy.findMany({
      where: { memberId },
      orderBy: { unlockedAt: 'asc' },
    });
    const unlockedIds = new Map(unlocked.map((t) => [t.trophyId, t.unlockedAt]));
    const shareAttendance = member.shareAttendance || member.id === viewerId;
    const attendance = shareAttendance
      ? {
          streak: await this.computeStreak(memberId),
          level: levelForSessions(
            await this.prisma.journal.count({
              where: { memberID: memberId, ...LEVELED_SESSION_WHERE },
            }),
          ),
          shared: member.shareAttendance,
        }
      : null;
    return {
      member: {
        ...(member.id === viewerId
          ? this.sanitizeMember(member as any)
          : this.communityMember(member as any)),
        isPresent: !!present,
        seat,
      },
      trophies: TROPHY_CATALOG.filter((t) => unlockedIds.has(t.id)).map(
        (t) => ({
          ...t,
          unlocked: true,
          unlockedAt: unlockedIds.get(t.id) ?? null,
        }),
      ),
      attendance,
      events: events.map((r) => ({
        id: r.event.id,
        title: r.event.title,
        kind: r.event.kind,
        startAt: r.event.startAt,
        endAt: r.event.endAt,
        location: r.event.location,
        coverImage: r.event.coverImage,
        registrationStatus: r.status,
      })),
    };
  }

  async listMemberEvents(memberId: string) {
    const rows = await this.prisma.eventRegistration.findMany({
      where: {
        memberId,
        status: {
          in: [
            EventRegistrationStatus.ATTENDED,
            EventRegistrationStatus.REGISTERED,
          ],
        },
      },
      include: {
        event: true,
      },
      orderBy: { event: { startAt: 'desc' } },
      take: 40,
    });
    return rows.map((r) => ({
      id: r.event.id,
      title: r.event.title,
      kind: r.event.kind,
      startAt: r.event.startAt,
      endAt: r.event.endAt,
      location: r.event.location,
      coverImage: r.event.coverImage,
      status: r.event.status,
      registrationStatus: r.status,
    }));
  }

  async listProducts(orgSlug?: string) {
    let organizationId: string | undefined;
    if (orgSlug) {
      const org = await this.resolveOrganizationBySlug(orgSlug);
      organizationId = org.id;
    }
    const products = await this.prisma.product.findMany({
      where: organizationId ? { organizationId } : undefined,
      orderBy: { name: 'asc' },
    });
    return products.map((p) => ({
      id: p.id,
      name: p.name,
      description: p.description,
      sellingPrice: p.sellingPrice,
      stock: p.stock,
      img: p.img,
    }));
  }

  async createOrder(dto: {
    memberId: string;
    productId: string;
    quantity?: number;
  }) {
    const qty = Math.max(1, Math.floor(Number(dto.quantity) || 1));
    const [member, product] = await Promise.all([
      this.prisma.member.findUnique({ where: { id: dto.memberId } }),
      this.prisma.product.findUnique({ where: { id: dto.productId } }),
    ]);
    if (!member) throw new NotFoundException('Member not found');
    if (!product) throw new NotFoundException('Produit introuvable');
    if (product.stock < qty) {
      throw new BadRequestException('Stock insuffisant');
    }
    const open = await this.getOpenSession(dto.memberId);
    const deal = await this.promotions.productDeal(product.id, product.sellingPrice, dto.memberId, {
      qty,
      journalId: open?.id ?? null,
    });
    const [order] = await this.prisma.$transaction([
      this.prisma.dailyProduct.create({
        data: {
          productId: product.id,
          quantite: qty,
          date: new Date(),
          externalRef: dto.memberId,
          memberId: dto.memberId,
          journalId: open?.id || null,
          status: ProductOrderStatus.PENDING,
          channel: 'APP',
          isPayed: false,
          unitPrice: deal?.unitPrice ?? null,
          promotionId: deal?.promotionId ?? null,
        },
        include: { product: true },
      }),
      this.prisma.product.update({
        where: { id: product.id },
        data: { stock: { decrement: qty } },
      }),
    ]);
    if (deal) await this.recordProductDeal(deal, order.id, dto.memberId, product.sellingPrice, qty);
    void this.stock.syncProductStock();
    const mapped = this.mapOrder(order);
    const seat = await this.resolveSeatForMember(dto.memberId);
    const session = await this.getOpenSession(dto.memberId);
    this.eventsGateway.sendProductOrder({
      type: 'product_order',
      ...mapped,
      memberId: dto.memberId,
      memberName: member.firstName || 'Visiteur',
      visitorNumber: member.visitorNumber,
      ref: member.ref,
      phone: member.phone,
      avatarUrl: member.avatarUrl,
      productId: product.id,
      quantity: qty,
      label: product.name,
      orderId: order.id,
      status: order.status,
      seat,
      forfaitName: session?.prices?.name || null,
    });
    void this.pushService.sendToOrgAdmins(member.organizationId, {
      title: '☕ Nouvelle commande',
      body: `${member.firstName || 'Visiteur'} · ${qty}× ${product.name}${
        seat?.seatLabel ? ` · place ${seat.seatLabel}` : ''
      }`,
      tag: `order-${order.id}`,
      url: '/commandes',
    });
    this.eventsGateway.sendProductUpdated({
      type: 'product_updated',
      productId: product.id,
      name: product.name,
      stock: product.stock - qty,
    });
    this.eventsGateway.sendTableUpdates({
      type: 'product_order',
      memberId: dto.memberId,
      productId: product.id,
      quantity: qty,
      label: product.name,
      orderId: order.id,
    });
    return mapped;
  }

  /** Reception adds a product to a member's tab (served at the desk → already confirmed). */
  /**
   * Reception adds a café / product. Without a member it is anonymous: tied to
   * an anonymous visit (journalId) or, with neither, a counter sale.
   */
  async createAdminOrder(dto: {
    memberId?: string | null;
    productId: string;
    quantity?: number;
    isPayed?: boolean;
    journalId?: string | null;
    /** Free « cadeau » line (2nd visit): 0 DT, settled, never merged */
    gift?: boolean;
  }) {
    const gift = dto.gift === true;
    const qty = Math.max(1, Math.floor(Number(dto.quantity) || 1));
    const [member, product, journal] = await Promise.all([
      dto.memberId
        ? this.prisma.member.findUnique({ where: { id: dto.memberId } })
        : Promise.resolve(null),
      this.prisma.product.findUnique({ where: { id: dto.productId } }),
      dto.journalId
        ? this.prisma.journal.findUnique({
            where: { id: dto.journalId },
            select: { id: true, memberID: true, registredTime: true },
          })
        : Promise.resolve(null),
    ]);
    if (dto.memberId && !member) throw new NotFoundException('Membre introuvable');
    if (!product) throw new NotFoundException('Produit introuvable');
    if (dto.journalId && !journal) throw new NotFoundException('Pointage introuvable');
    if (product.stock < qty) {
      throw new BadRequestException(`Stock insuffisant (${product.stock})`);
    }
    if (journal && (journal.memberID ?? null) !== (dto.memberId ?? null)) {
      throw new BadRequestException('Ce pointage appartient à un autre membre');
    }
    const memberId = member?.id ?? null;
    const open =
      journal || !memberId ? null : await this.getOpenSession(memberId);
    const now = new Date();
    // Past journal day: keep the order on that day so caisse/journal totals match
    const date =
      journal && !isSameDay(journal.registredTime, now)
        ? journal.registredTime
        : now;

    const deal = gift
      ? null
      : await this.promotions.productDeal(product.id, product.sellingPrice, memberId, {
          qty,
          journalId: journal?.id ?? open?.id ?? null,
        });
    const line = counterOrderLine(gift, !!dto.isPayed, deal);
    // Same product, same day, same payment state, same price → one line with a bigger quantity
    const existing = deal || gift
      ? null
      : await this.prisma.dailyProduct.findFirst({
      where: {
        ...(memberId
          ? { OR: [{ memberId }, { externalRef: memberId }] }
          : { memberId: null, externalRef: null, journalId: journal?.id ?? null }),
        productId: product.id,
        status: ProductOrderStatus.CONFIRMED,
        isPayed: !!dto.isPayed,
        unitPrice: null,
        date: { gte: startOfDay(date), lt: endOfDay(date) },
      },
      orderBy: { createdAt: 'desc' },
    });

    const [order] = await this.prisma.$transaction([
      existing
        ? this.prisma.dailyProduct.update({
            where: { id: existing.id },
            data: { quantite: { increment: qty } },
            include: { product: ADMIN_ORDER_PRODUCT },
          })
        : this.prisma.dailyProduct.create({
            data: {
              productId: product.id,
              quantite: qty,
              date,
              externalRef: memberId,
              memberId,
              journalId: journal?.id || open?.id || null,
              status: ProductOrderStatus.CONFIRMED,
              channel: 'COUNTER',
              ...line,
            },
            include: { product: ADMIN_ORDER_PRODUCT },
          }),
      this.prisma.product.update({
        where: { id: product.id },
        data: { stock: { decrement: qty } },
      }),
    ]);
    if (deal) await this.recordProductDeal(deal, order.id, memberId, product.sellingPrice, qty);
    void this.stock.syncProductStock();
    if (!existing && dto.isPayed && !gift && memberId) {
      const awarded = await creditProductPaidPoints(this.prisma, order.id);
      if (awarded) {
        await this.evaluateTrophies(awarded.memberId, PointEvent.PRODUCT_PAID);
      }
    }
    this.eventsGateway.sendProductUpdated({
      type: 'product_updated',
      productId: product.id,
      name: product.name,
      stock: product.stock - qty,
    });
    this.eventsGateway.sendTableUpdates({
      type: 'product_order_admin',
      memberId,
      productId: product.id,
      quantity: qty,
      label: product.name,
      orderId: order.id,
    });
    return this.mapOrder(order);
  }

  private async recordProductDeal(
    deal: { promotionId: string; unitPrice: number; voucherId?: string | null },
    orderId: string,
    memberId: string | null,
    listPrice: number,
    qty: number,
  ) {
    if (deal.voucherId) await this.promotions.markVoucherUsed(deal.voucherId, orderId);
    return this.promotions.recordUse({
      promotionId: deal.promotionId,
      memberId,
      dailyProductId: orderId,
      amount: deal.unitPrice * qty,
      discount: (listPrice - deal.unitPrice) * qty,
    });
  }

  /** Reception changes a line's quantity (any status); 0 cancels it and restocks. */
  async setAdminOrderQuantity(id: string, quantity: number) {
    const qty = Math.max(0, Math.floor(Number(quantity) || 0));
    const order = await this.prisma.dailyProduct.findUnique({
      where: { id },
      include: { product: ADMIN_ORDER_PRODUCT },
    });
    if (!order) throw new NotFoundException('Commande introuvable');
    if (order.status === ProductOrderStatus.CANCELLED) {
      throw new BadRequestException('Commande annulée');
    }
    const memberId = order.memberId || order.externalRef || '';
    if (qty === 0) {
      return this.cancelOrder(id, memberId, { byAdmin: true });
    }
    const diff = qty - order.quantite;
    if (diff === 0) return this.mapOrder(order);
    if (diff > 0 && (order.product?.stock ?? 0) < diff) {
      throw new BadRequestException(
        `Stock insuffisant (${order.product?.stock ?? 0})`,
      );
    }
    const [updated] = await this.prisma.$transaction([
      this.prisma.dailyProduct.update({
        where: { id },
        data: { quantite: qty },
        include: { product: ADMIN_ORDER_PRODUCT },
      }),
      this.prisma.product.update({
        where: { id: order.productId },
        data: { stock: { decrement: diff } },
      }),
    ]);
    void this.stock.syncProductStock();
    this.eventsGateway.sendProductOrder({
      type: 'product_order_updated',
      orderId: id,
      memberId,
      quantity: qty,
    });
    this.eventsGateway.sendTableUpdates({
      type: 'product_order_updated',
      orderId: id,
      memberId,
    });
    return this.mapOrder(updated);
  }

  async listOrders(memberId: string) {
    // Refused / cancelled orders stay visible for a day, so the member sees the answer
    const since = new Date(Date.now() - 24 * 3600_000);
    const rows = await this.prisma.dailyProduct.findMany({
      where: {
        AND: [
          { OR: [{ memberId }, { externalRef: memberId }] },
          { OR: [{ status: { not: ProductOrderStatus.CANCELLED } }, { updatedAt: { gte: since } }] },
        ],
      },
      include: { product: true },
      orderBy: { createdAt: 'desc' },
      take: 40,
    });
    return rows.map((r) => this.mapOrder(r));
  }

  async updateOrder(id: string, memberId: string, quantity: number) {
    const qty = Math.max(1, Math.floor(Number(quantity) || 1));
    const order = await this.prisma.dailyProduct.findUnique({
      where: { id },
      include: { product: true },
    });
    if (!order) throw new NotFoundException('Commande introuvable');
    if (order.memberId !== memberId && order.externalRef !== memberId) {
      throw new ConflictException('Cette commande ne vous appartient pas');
    }
    if (order.status !== ProductOrderStatus.PENDING) {
      throw new BadRequestException(
        'Commande déjà confirmée — modification impossible',
      );
    }
    const diff = qty - order.quantite;
    if (diff > 0 && (order.product?.stock || 0) < diff) {
      throw new BadRequestException('Stock insuffisant');
    }
    const [updated] = await this.prisma.$transaction([
      this.prisma.dailyProduct.update({
        where: { id },
        data: { quantite: qty },
        include: { product: true },
      }),
      this.prisma.product.update({
        where: { id: order.productId },
        data: { stock: { decrement: diff } },
      }),
    ]);
    void this.stock.syncProductStock();
    this.eventsGateway.sendProductOrder({
      type: 'product_order_updated',
      orderId: id,
      memberId,
      quantity: qty,
    });
    return this.mapOrder(updated);
  }

  async cancelOrder(
    id: string,
    memberId: string,
    opts?: { byAdmin?: boolean },
  ) {
    const order = await this.prisma.dailyProduct.findUnique({
      where: { id },
      include: { product: true },
    });
    if (!order) throw new NotFoundException('Commande introuvable');
    if (
      !opts?.byAdmin &&
      order.memberId !== memberId &&
      order.externalRef !== memberId
    ) {
      throw new ConflictException('Cette commande ne vous appartient pas');
    }
    if (order.status === ProductOrderStatus.CANCELLED) {
      throw new BadRequestException('Commande déjà annulée');
    }
    const targetMemberId =
      order.memberId || order.externalRef || memberId || null;
    const [updated] = await this.prisma.$transaction([
      this.prisma.dailyProduct.update({
        where: { id },
        data: {
          status: ProductOrderStatus.CANCELLED,
          ...(order.isPayed ? { isPayed: false } : {}),
        },
        include: { product: true },
      }),
      this.prisma.product.update({
        where: { id: order.productId },
        data: { stock: { increment: order.quantite } },
      }),
    ]);
    if (order.isPayed) {
      await revokeProductPaidPoints(this.prisma, id);
    }
    await this.promotions.releaseVoucher(id);
    void this.stock.syncProductStock();
    const productName = updated.product?.name || order.product?.name || 'Commande';
    this.eventsGateway.sendProductOrder({
      type: 'product_order_cancelled',
      orderId: id,
      memberId: targetMemberId,
      status: ProductOrderStatus.CANCELLED,
      productName,
      quantity: order.quantite,
      byAdmin: !!opts?.byAdmin,
    });
    this.eventsGateway.sendTableUpdates({
      type: 'product_order_cancelled',
      orderId: id,
      memberId: targetMemberId,
    });
    const product = await this.prisma.product.findUnique({
      where: { id: order.productId },
    });
    if (product) {
      this.eventsGateway.sendProductUpdated({
        type: 'product_updated',
        productId: product.id,
        name: product.name,
        stock: product.stock,
      });
    }
    if (targetMemberId && opts?.byAdmin) {
      void this.pushService.sendToMember(targetMemberId, {
        title: 'Commande refusée',
        body: `${productName} a été refusée / annulée par l’accueil.`,
        tag: `order-cancel-${id}`,
        url: '/m',
      });
    }
    return this.mapOrder(updated);
  }

  async rejectOrderAdmin(id: string) {
    const order = await this.prisma.dailyProduct.findUnique({
      where: { id },
    });
    if (!order) throw new NotFoundException('Commande introuvable');
    return this.cancelOrder(id, order.memberId || order.externalRef || '', {
      byAdmin: true,
    });
  }

  async confirmOrder(id: string) {
    const order = await this.prisma.dailyProduct.findUnique({
      where: { id },
      include: { product: ADMIN_ORDER_PRODUCT, member: true },
    });
    if (!order) throw new NotFoundException('Commande introuvable');
    if (order.status === ProductOrderStatus.CANCELLED) {
      throw new BadRequestException('Commande annulée');
    }
    const updated = await this.prisma.dailyProduct.update({
      where: { id },
      data: { status: ProductOrderStatus.CONFIRMED },
      include: { product: ADMIN_ORDER_PRODUCT, member: true },
    });
    const memberId = updated.memberId || updated.externalRef;
    const productName = updated.product?.name || 'Commande';
    this.eventsGateway.sendProductOrder({
      type: 'product_order_confirmed',
      orderId: id,
      memberId,
      status: updated.status,
      productName,
      quantity: updated.quantite,
      ready: true,
    });
    this.eventsGateway.sendTableUpdates({
      type: 'product_order_confirmed',
      orderId: id,
      memberId,
    });
    if (memberId) {
      void this.pushService.sendToMember(memberId, {
        title: 'Commande prête ☕',
        body: `${productName} est prêt·e — venez récupérer à l’accueil.`,
        tag: `order-ready-${id}`,
        url: '/m',
      });
    }
    return this.mapOrder(updated);
  }

  async setOrderPaid(id: string, isPayed: boolean) {
    const order = await this.prisma.dailyProduct.findUnique({
      where: { id },
      include: { product: ADMIN_ORDER_PRODUCT },
    });
    if (!order) throw new NotFoundException('Commande introuvable');
    const updated = await this.prisma.dailyProduct.update({
      where: { id },
      data: { isPayed },
      include: { product: ADMIN_ORDER_PRODUCT },
    });
    if (isPayed) {
      const awarded = await creditProductPaidPoints(this.prisma, id);
      if (awarded) {
        await this.evaluateTrophies(awarded.memberId, PointEvent.PRODUCT_PAID);
      }
    } else {
      await revokeProductPaidPoints(this.prisma, id);
    }
    this.eventsGateway.sendTableUpdates({
      type: 'product_order_paid',
      orderId: id,
      isPayed,
    });
    return this.mapOrder(updated);
  }

  /** `date` is a local yyyy-MM-dd day (defaults to today). */
  /** Pay / unpay a day's orders: a member's, or anonymous ones (one visit, or the counter when journalId is null). */
  async payMemberDayOrders(
    memberId: string | null,
    isPayed: boolean,
    date?: string,
    journalId?: string | null,
  ) {
    const day =
      date && /^\d{4}-\d{2}-\d{2}$/.test(date)
        ? new Date(`${date}T12:00:00`)
        : new Date();
    const dayFilter = {
      ...(memberId
        ? { OR: [{ memberId }, { externalRef: memberId }] }
        : { memberId: null, externalRef: null, journalId: journalId ?? null }),
      date: { gte: startOfDay(day), lt: endOfDay(day) },
      status: { not: ProductOrderStatus.CANCELLED },
    };
    const targets = await this.prisma.dailyProduct.findMany({
      where: {
        ...dayFilter,
        isPayed: isPayed ? false : true,
      },
      select: { id: true },
    });
    await this.prisma.dailyProduct.updateMany({
      where: dayFilter,
      data: { isPayed },
    });
    if (isPayed) {
      for (const row of targets) {
        const awarded = await creditProductPaidPoints(this.prisma, row.id);
        if (awarded) {
          await this.evaluateTrophies(awarded.memberId, PointEvent.PRODUCT_PAID);
        }
      }
    } else {
      for (const row of targets) {
        await revokeProductPaidPoints(this.prisma, row.id);
      }
    }
    this.eventsGateway.sendTableUpdates({
      type: 'product_orders_paid',
      memberId,
      isPayed,
    });
    if (!memberId) return [];
    return this.listTodayOrders(memberId);
  }

  async listPendingOrders() {
    const rows = await this.prisma.dailyProduct.findMany({
      where: { status: ProductOrderStatus.PENDING },
      include: { product: true, member: true },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    const memberIds = [
      ...new Set(
        rows
          .map((r) => r.memberId || r.externalRef)
          .filter((id): id is string => !!id),
      ),
    ];
    const bookings = memberIds.length
      ? await this.prisma.seatBooking.findMany({
          where: {
            memberId: { in: memberIds },
            isBooked: true,
            eventKey: 'collabora-hub',
          },
        })
      : [];
    const sessions = memberIds.length
      ? await this.prisma.journal.findMany({
          where: {
            memberID: { in: memberIds },
            leaveTime: null,
            registredTime: {
              gte: startOfDay(new Date()),
              lt: endOfDay(new Date()),
            },
          },
          include: { prices: true },
        })
      : [];
    const bookingByMember = new Map<string, string>();
    for (const b of bookings) {
      if (b.memberId) bookingByMember.set(b.memberId, b.seatId);
    }
    const sessionByMember = new Map<string, (typeof sessions)[number]>();
    for (const s of sessions) {
      if (s.memberID) sessionByMember.set(s.memberID, s);
    }
    const seats = await this.prisma.seat.findMany({
      where: { isActive: true },
      include: { table: true, space: true },
    });
    const seatByLabel = new Map(seats.map((s) => [s.label, s]));

    return rows.map((r) => {
      const memberId = r.memberId || r.externalRef;
      const label = memberId ? bookingByMember.get(memberId) : null;
      const seatRow = label ? seatByLabel.get(label) : null;
      const session = memberId ? sessionByMember.get(memberId) : null;
      return {
        ...this.mapOrder(r),
        memberId,
        memberName:
          [r.member?.firstName, r.member?.lastName].filter(Boolean).join(' ') ||
          r.member?.firstName ||
          'Visiteur',
        visitorNumber: r.member?.visitorNumber || null,
        ref: r.member?.ref || null,
        phone: r.member?.phone || null,
        avatarUrl: r.member?.avatarUrl || null,
        seat: seatRow
          ? {
              seatLabel: seatRow.label,
              tableName: seatRow.table?.name || null,
              spaceName: seatRow.space?.name || null,
              isOverflow: seatRow.isOverflow,
            }
          : label
          ? {
              seatLabel: label,
              tableName: null,
              spaceName: null,
              isOverflow: false,
            }
          : null,
        forfaitName: session?.prices?.name || null,
      };
    });
  }

  async listAdminOrders(date?: string) {
    const day = date ? new Date(date) : new Date();
    if (Number.isNaN(day.getTime())) {
      throw new BadRequestException('Date invalide');
    }
    const rows = await this.prisma.dailyProduct.findMany({
      where: {
        date: { gte: startOfDay(day), lt: endOfDay(day) },
        status: { not: ProductOrderStatus.CANCELLED },
      },
      include: { product: true, member: true },
      orderBy: [{ isPayed: 'asc' }, { createdAt: 'desc' }],
      take: 300,
    });
    return rows.map((r) => ({
      ...this.mapOrder(r),
      memberId: r.memberId || r.externalRef,
      memberName:
        [r.member?.firstName, r.member?.lastName].filter(Boolean).join(' ') ||
        r.member?.firstName ||
        'Visiteur',
      visitorNumber: r.member?.visitorNumber || null,
      ref: r.member?.ref || null,
      phone: r.member?.phone || null,
      avatarUrl: r.member?.avatarUrl || null,
    }));
  }

  async listTodayOrders(memberId: string) {
    const now = new Date();
    const rows = await this.prisma.dailyProduct.findMany({
      where: {
        OR: [{ memberId }, { externalRef: memberId }],
        date: { gte: startOfDay(now), lt: endOfDay(now) },
        status: { not: ProductOrderStatus.CANCELLED },
      },
      include: { product: true },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map((r) => this.mapOrder(r));
  }

  async visitorDay(memberId: string) {
    await this.releaseStaleBookings();
    const [seat, subscription, orders, session] = await Promise.all([
      this.resolveSeatForMember(memberId),
      this.getActiveSubscription(memberId),
      this.listTodayOrders(memberId),
      this.getOpenSession(memberId),
    ]);
    const productsTotal = orders.reduce((a, o) => a + o.amount, 0);
    const productsUnpaid = orders
      .filter((o) => !o.isPayed)
      .reduce((a, o) => a + o.amount, 0);
    const packAmount = session?.payedAmount || 0;
    const kind = subscription?.price
      ? this.subscriptionKind(subscription.price)
      : null;
    const daysRemaining = subscription?.leaveDate
      ? Math.max(
          0,
          Math.ceil(
            (new Date(subscription.leaveDate).getTime() - Date.now()) /
              (1000 * 60 * 60 * 24),
          ),
        )
      : null;
    return {
      seat,
      subscription: subscription
        ? {
            ...subscription,
            kind,
            daysRemaining,
            hoursRemaining:
              kind === 'HOURS_POOL'
                ? Math.max(
                    0,
                    (subscription.hoursQuota ||
                      subscription.price.durationHours ||
                      0) - (subscription.hoursUsed || 0),
                  )
                : null,
          }
        : null,
      session,
      orders,
      totals: {
        pack: packAmount,
        products: productsTotal,
        productsUnpaid,
        grand: packAmount + productsTotal,
      },
    };
  }

  async listInbox(memberId: string) {
    try {
      const messages = await this.prisma.communityMessage.findMany({
        where: {
          OR: [{ fromMemberId: memberId }, { toMemberId: memberId }],
        },
        include: {
          fromMember: true,
          toMember: true,
        },
        orderBy: { createdAt: 'desc' },
        take: 120,
      });
      const byPeer = new Map<
        string,
        {
          peer: ReturnType<MobileService['sanitizeMember']>;
          lastMessage: string;
          lastAt: Date;
          unreadHint: boolean;
        }
      >();
      for (const msg of messages) {
        const peerId =
          msg.fromMemberId === memberId ? msg.toMemberId : msg.fromMemberId;
        if (byPeer.has(peerId)) continue;
        const peer =
          msg.fromMemberId === memberId ? msg.toMember : msg.fromMember;
        byPeer.set(peerId, {
          peer: { ...this.sanitizeMember(peer as any), ref: undefined },
          lastMessage: msg.text,
          lastAt: msg.createdAt,
          unreadHint: msg.toMemberId === memberId,
        });
      }
      return [...byPeer.values()];
    } catch {
      return [];
    }
  }

  async sendMessage(dto: {
    fromMemberId: string;
    toMemberId: string;
    text: string;
  }) {
    const text = (dto.text || '').trim();
    if (!text) throw new BadRequestException('Message vide');
    if (dto.fromMemberId === dto.toMemberId) {
      throw new BadRequestException('Impossible de se messager soi-même');
    }
    const [from, to] = await Promise.all([
      this.prisma.member.findUnique({ where: { id: dto.fromMemberId } }),
      this.prisma.member.findUnique({ where: { id: dto.toMemberId } }),
    ]);
    if (!from || !to) throw new NotFoundException('Membre introuvable');
    const created = await this.prisma.communityMessage.create({
      data: {
        fromMemberId: dto.fromMemberId,
        toMemberId: dto.toMemberId,
        text,
      },
    });
    this.eventsGateway.sendCommunityMessage({
      type: 'community_message',
      id: created.id,
      fromMemberId: dto.fromMemberId,
      toMemberId: dto.toMemberId,
      text,
      fromName: from.firstName || 'Membre',
      createdAt: created.createdAt,
    });
    this.eventsGateway.sendTableUpdates({
      type: 'community_message',
      fromMemberId: dto.fromMemberId,
      toMemberId: dto.toMemberId,
    });
    void this.pushService.sendToMember(dto.toMemberId, {
      title: `Message de ${from.firstName || 'la communauté'}`,
      body: text.slice(0, 120),
      tag: `msg-${created.id}`,
      url: '/m',
    });
    return created;
  }

  async thread(memberId: string, peerId: string) {
    try {
      return await this.prisma.communityMessage.findMany({
        where: {
          OR: [
            { fromMemberId: memberId, toMemberId: peerId },
            { fromMemberId: peerId, toMemberId: memberId },
          ],
        },
        orderBy: { createdAt: 'asc' },
        take: 80,
      });
    } catch {
      return [];
    }
  }

  async sendStaffMessage(dto: {
    memberId: string;
    text: string;
    fromUserId?: string;
  }) {
    const text = (dto.text || '').trim();
    if (!text) throw new BadRequestException('Message vide');
    const member = await this.prisma.member.findUnique({
      where: { id: dto.memberId },
    });
    if (!member) throw new NotFoundException('Membre introuvable');
    const created = await this.prisma.staffMessage.create({
      data: {
        toMemberId: dto.memberId,
        fromUserId: dto.fromUserId || null,
        direction: 'TO_MEMBER',
        text,
      },
    });
    const payload = {
      id: created.id,
      memberId: dto.memberId,
      toMemberId: dto.memberId,
      text: created.text,
      createdAt: created.createdAt,
      direction: 'TO_MEMBER' as const,
      from: 'Accueil',
    };
    this.eventsGateway.sendStaffMessage(payload);
    this.eventsGateway.sendTableUpdates({
      type: 'staff_message',
      memberId: dto.memberId,
      messageId: created.id,
      direction: 'TO_MEMBER',
    });
    void this.pushService.sendToMember(dto.memberId, {
      title: 'Message de l’accueil',
      body: created.text.slice(0, 120),
      tag: `staff-${created.id}`,
      url: '/m',
    });
    return created;
  }

  async sendVisitorToStaff(dto: { memberId: string; text: string }) {
    const text = (dto.text || '').trim();
    if (!text) throw new BadRequestException('Message vide');
    const member = await this.prisma.member.findUnique({
      where: { id: dto.memberId },
    });
    if (!member) throw new NotFoundException('Membre introuvable');
    const created = await this.prisma.staffMessage.create({
      data: {
        toMemberId: dto.memberId,
        direction: 'TO_STAFF',
        text,
      },
    });
    const payload = {
      id: created.id,
      memberId: dto.memberId,
      toMemberId: dto.memberId,
      text: created.text,
      createdAt: created.createdAt,
      direction: 'TO_STAFF' as const,
      from: member.firstName || 'Visiteur',
      memberName:
        [member.firstName, member.lastName].filter(Boolean).join(' ') ||
        member.firstName ||
        'Visiteur',
      visitorNumber: member.visitorNumber,
      ref: member.ref,
      phone: member.phone,
      avatarUrl: member.avatarUrl,
    };
    this.eventsGateway.sendStaffMessage(payload);
    void this.pushService.sendToOrgAdmins(member.organizationId, {
      title: `💬 ${payload.memberName}`,
      body: text.slice(0, 120),
      tag: `staff-in-${created.id}`,
      url: '/dashboard',
    });
    this.eventsGateway.sendTableUpdates({
      type: 'staff_message',
      memberId: dto.memberId,
      messageId: created.id,
      direction: 'TO_STAFF',
    });
    return created;
  }

  async listStaffMessages(memberId: string, unreadOnly = false) {
    return this.prisma.staffMessage.findMany({
      where: {
        toMemberId: memberId,
        ...(unreadOnly
          ? { readAt: null, direction: 'TO_MEMBER' }
          : {}),
      },
      orderBy: { createdAt: 'asc' },
      take: 100,
    });
  }

  /**
   * Admin « Messages »: people present now (even without a message yet) + unread conversations;
   * `q` searches every member of the organization instead (name, phone or #).
   */
  async listStaffInbox(q?: string, organizationId?: string) {
    const memberSelect = {
      id: true,
      firstName: true,
      lastName: true,
      phone: true,
      visitorNumber: true,
      ref: true,
      avatarUrl: true,
      createdAt: true,
    } as const;
    type M = { id: string; firstName: string | null; lastName: string | null; phone: string | null; visitorNumber: number | null; ref: string; avatarUrl: string | null; createdAt: Date };
    const query = q?.trim() ?? '';

    let members: M[];
    if (query.length >= 2) {
      const num = /^#?\d+$/.test(query) ? Number(query.replace('#', '')) : null;
      const ref = parseMemberRef(query);
      members = await this.prisma.member.findMany({
        where: {
          ...(organizationId ? { organizationId } : {}),
          OR: [
            { firstName: { contains: query, mode: 'insensitive' } },
            { lastName: { contains: query, mode: 'insensitive' } },
            { phone: { contains: query.replace(/\s+/g, '') } },
            ...(num != null ? [{ visitorNumber: num }] : []),
            ...(ref ? [{ ref }] : []),
          ],
        },
        select: memberSelect,
        orderBy: { updatedAt: 'desc' },
        take: 20,
      });
      if (ref) members.sort((a, b) => Number(b.ref === ref) - Number(a.ref === ref));
    } else {
      const since = new Date(Date.now() - 24 * 3600_000);
      const [open, unread] = await Promise.all([
        this.prisma.journal.findMany({
          where: {
            isReservation: false,
            leaveTime: null,
            registredTime: { gte: since },
            memberID: { not: null },
            ...(organizationId ? { members: { organizationId } } : {}),
          },
          select: { members: { select: memberSelect } },
          orderBy: { registredTime: 'desc' },
        }),
        this.prisma.staffMessage.findMany({
          where: {
            direction: 'TO_STAFF',
            readAt: null,
            ...(organizationId ? { toMember: { organizationId } } : {}),
          },
          select: { toMember: { select: memberSelect } },
          orderBy: { createdAt: 'desc' },
          take: 100,
        }),
      ]);
      const byId = new Map<string, M>();
      for (const row of [...unread.map((u) => u.toMember), ...open.map((j) => j.members)]) {
        if (row && !byId.has(row.id)) byId.set(row.id, row);
      }
      members = [...byId.values()];
    }
    if (!members.length) return [];

    const ids = members.map((m) => m.id);
    const [lastMessages, unreadRows, presentRows] = await Promise.all([
      this.prisma.staffMessage.findMany({
        where: { toMemberId: { in: ids } },
        orderBy: { createdAt: 'desc' },
        distinct: ['toMemberId'],
      }),
      this.prisma.staffMessage.findMany({
        where: { toMemberId: { in: ids }, direction: 'TO_STAFF', readAt: null },
        select: { toMemberId: true },
        distinct: ['toMemberId'],
      }),
      this.prisma.journal.findMany({
        where: {
          memberID: { in: ids },
          isReservation: false,
          leaveTime: null,
          registredTime: { gte: new Date(Date.now() - 24 * 3600_000) },
        },
        select: { memberID: true },
      }),
    ]);
    const last = new Map(lastMessages.map((m) => [m.toMemberId, m]));
    const unreadIds = new Set(unreadRows.map((r) => r.toMemberId));
    const presentIds = new Set(presentRows.map((r) => r.memberID));

    return members
      .map((mb) => {
        const msg = last.get(mb.id);
        return {
          id: msg?.id ?? `member-${mb.id}`,
          memberId: mb.id,
          text: msg?.text ?? '',
          createdAt: msg?.createdAt ?? mb.createdAt,
          direction: msg?.direction ?? null,
          unread: unreadIds.has(mb.id),
          present: presentIds.has(mb.id),
          memberName: [mb.firstName, mb.lastName].filter(Boolean).join(' ') || 'Visiteur',
          visitorNumber: mb.visitorNumber,
          ref: mb.ref,
          phone: mb.phone,
          avatarUrl: mb.avatarUrl,
        };
      })
      .sort(
        (a, b) =>
          Number(b.unread) - Number(a.unread) ||
          (msgTime(b) - msgTime(a)),
      );

    function msgTime(x: { createdAt: Date; text: string }) {
      return x.text ? new Date(x.createdAt).getTime() : 0;
    }
  }

  async markStaffThreadRead(memberId: string, as: 'member' | 'staff') {
    if (as === 'member') {
      await this.prisma.staffMessage.updateMany({
        where: {
          toMemberId: memberId,
          direction: 'TO_MEMBER',
          readAt: null,
        },
        data: { readAt: new Date() },
      });
    } else {
      await this.prisma.staffMessage.updateMany({
        where: {
          toMemberId: memberId,
          direction: 'TO_STAFF',
          readAt: null,
        },
        data: { readAt: new Date() },
      });
    }
    return { ok: true };
  }

  getVapidPublicKey() {
    return { publicKey: this.pushService.getPublicKey() };
  }

  async savePushSubscription(dto: {
    memberId: string;
    endpoint: string;
    keys: { p256dh: string; auth: string };
    userAgent?: string;
  }) {
    if (!dto.memberId || !dto.endpoint || !dto.keys?.p256dh || !dto.keys?.auth) {
      throw new BadRequestException('Abonnement push invalide');
    }
    const member = await this.prisma.member.findUnique({
      where: { id: dto.memberId },
    });
    if (!member) throw new NotFoundException('Membre introuvable');
    await this.pushService.saveSubscription({
      memberId: dto.memberId,
      endpoint: dto.endpoint,
      p256dh: dto.keys.p256dh,
      auth: dto.keys.auth,
      userAgent: dto.userAgent,
    });
    return { ok: true };
  }

  async removePushSubscription(dto: { memberId?: string; endpoint: string }) {
    if (!dto.endpoint) throw new BadRequestException('Endpoint manquant');
    await this.pushService.removeSubscription(dto.endpoint, dto.memberId);
    return { ok: true };
  }

  async markStaffMessageRead(id: string) {
    const msg = await this.prisma.staffMessage.findUnique({ where: { id } });
    if (!msg) throw new NotFoundException('Message introuvable');
    if (msg.readAt) return msg;
    return this.prisma.staffMessage.update({
      where: { id },
      data: { readAt: new Date() },
    });
  }

  async lookupPhone(dto: { phone: string; orgSlug?: string }) {
    const org = await this.resolveOrganizationBySlug(dto.orgSlug);
    const phone = this.parseTunisiaPhone(dto.phone);
    const member = await this.findMemberByPhone(phone, org.id);
    if (!member) return { exists: false, hasPin: false };
    return {
      exists: true,
      hasPin: !!member.pinHash,
      firstName: member.firstName || null,
    };
  }

  private serializeBooking(row: {
    id: string;
    memberId: string;
    kind: BookingRequestKind;
    spaceId: string | null;
    spaceName: string | null;
    seatLabel: string | null;
    seatLabels?: string[] | null;
    places?: number | null;
    fee?: number | null;
    seatSpaceId: string | null;
    date: Date;
    startAt: Date;
    endAt: Date;
    note: string | null;
    status: VisitRequestStatus;
    journalId: string | null;
    createdAt: Date;
    cancelledAt?: Date | null;
    cancelledBy?: string | null;
    cancelFee?: number | null;
    feePaid?: boolean;
    waitingSince?: Date | null;
    member?: {
      firstName: string | null;
      lastName: string | null;
      phone: string | null;
      visitorNumber: number | null;
      ref?: string | null;
      avatarUrl: string | null;
    } | null;
  }) {
    const memberName = row.member
      ? [row.member.firstName, row.member.lastName].filter(Boolean).join(' ') ||
        row.member.firstName ||
        'Visiteur'
      : 'Visiteur';
    return {
      id: row.id,
      memberId: row.memberId,
      kind: row.kind,
      spaceId: row.spaceId,
      spaceName: row.spaceName,
      seatLabel: row.seatLabel,
      seatLabels: row.seatLabels?.length
        ? row.seatLabels
        : row.seatLabel
          ? [row.seatLabel]
          : [],
      places: row.places ?? 1,
      fee: row.fee ?? 0,
      seatSpaceId: row.seatSpaceId,
      date: row.date,
      startAt: row.startAt,
      endAt: row.endAt,
      note: row.note,
      status: row.status,
      journalId: row.journalId,
      createdAt: row.createdAt,
      cancelledAt: row.cancelledAt ?? null,
      cancelledBy: row.cancelledBy ?? null,
      cancelFee: row.cancelFee ?? null,
      feePaid: row.feePaid ?? false,
      waitingSince: row.waitingSince ?? null,
      memberName,
      visitorNumber: row.member?.visitorNumber ?? null,
      ref: row.member?.ref ?? null,
      phone: row.member?.phone ?? null,
      avatarUrl: row.member?.avatarUrl ?? null,
    };
  }

  reviewPrompt(memberId: string) {
    return reviewPrompt(this.prisma, memberId);
  }

  markReview(memberId: string, action: 'click' | 'dismiss') {
    return markReview(this.prisma, memberId, action);
  }

  houseRules(memberId: string) {
    return houseRulesForMember(this.prisma, memberId);
  }

  acceptHouseRules(memberId: string, version: number) {
    return acceptHouseRules(this.prisma, memberId, version);
  }

  popupSettings(memberId: string) {
    return popupSettingsForMember(this.prisma, memberId);
  }

  referral(memberId: string) {
    return referralSummary(this.prisma, memberId);
  }

  claimReferral(memberId: string, code: string) {
    return claimReferral(this.prisma, memberId, code);
  }

  /**
   * Booking from the public link (no account yet): find or create the client by
   * phone, file the request, and sign them in so they can follow it.
   */
  async publicBookingRequest(dto: {
    orgSlug?: string;
    firstName?: string;
    lastName?: string;
    phone?: string;
    kind: 'ROOM' | 'SEAT';
    spaceId?: string;
    seatLabel?: string;
    seatSpaceId?: string;
    date: string;
    startTime: string;
    endTime: string;
    note?: string;
  }) {
    const org = await this.resolveOrganizationBySlug(dto.orgSlug);
    const firstName = (dto.firstName || '').trim();
    const lastName = (dto.lastName || '').trim();
    const { member, accessToken } = await this.guestIdentity(org.id, {
      firstName,
      lastName,
      phone: dto.phone || '',
      accountMessage:
        'Ce numéro a déjà un compte : connectez-vous pour réserver',
    });
    const booking = await this.createBookingRequest({
      memberId: member.id,
      kind: dto.kind,
      spaceId: dto.spaceId,
      seatLabel: dto.seatLabel,
      seatSpaceId: dto.seatSpaceId,
      date: dto.date,
      startTime: dto.startTime,
      endTime: dto.endTime,
      note: [`${firstName} ${lastName}`.trim(), dto.note?.trim()].filter(Boolean).join(' · '),
    });
    return { booking, member: this.sanitizeMember(member as any), accessToken };
  }

  /**
   * Visitor who acts without an account (reservation, session sign-up):
   * found by phone or created as a light visitor. A number that already has an
   * account must log in instead, so nobody acts on someone else's account.
   */
  async guestIdentity(
    organizationId: string,
    dto: {
      firstName: string;
      lastName?: string;
      phone: string;
      accountMessage: string;
    },
  ) {
    const firstName = (dto.firstName || '').trim().slice(0, 56);
    const lastName = (dto.lastName || '').trim().slice(0, 56);
    if (!firstName) throw new BadRequestException('Indiquez votre prénom');
    const phone = this.parseTunisiaPhone(dto.phone || '');
    let member = await this.findMemberByPhone(phone, organizationId);
    if (!member) {
      member = await createMember(this.prisma, {
        data: {
          organizationId,
          phone,
          firstName,
          lastName: lastName || null,
          visitorNumber: await this.nextVisitorNumber(organizationId),
          credits: 0,
          isActive: true,
          plan: Subscription.Journal,
          openToCollaboration: true,
          showInDirectory: true,
        },
      });
    } else if (member.pinHash || member.passwordHash) {
      throw new BadRequestException(dto.accountMessage);
    }
    const accessToken = await this.signMemberToken(member.id, member.phone);
    return {
      member,
      sanitized: this.sanitizeMember(member as any),
      accessToken,
    };
  }

  async createBookingRequest(dto: {
    memberId: string;
    kind: 'ROOM' | 'SEAT';
    spaceId?: string;
    seatLabel?: string;
    /** Several places in one request (preferred over seatLabel) */
    seatLabels?: string[];
    /** People for a room request */
    places?: number;
    seatSpaceId?: string;
    date: string;
    startTime: string;
    endTime: string;
    note?: string;
  }) {
    const member = await this.prisma.member.findUnique({
      where: { id: dto.memberId },
    });
    if (!member) throw new NotFoundException('Membre introuvable');
    const kind =
      dto.kind === 'SEAT' ? BookingRequestKind.SEAT : BookingRequestKind.ROOM;
    const rules = await this.reservationRulesForOrg(member.organizationId);
    const seatLabels = Array.from(
      new Set(
        (dto.seatLabels?.length ? dto.seatLabels : dto.seatLabel ? [dto.seatLabel] : [])
          .map((l) => (l || '').trim())
          .filter(Boolean),
      ),
    );
    if (kind === BookingRequestKind.ROOM && !dto.spaceId) {
      throw new BadRequestException('Choisissez une salle');
    }
    if (kind === BookingRequestKind.SEAT && !seatLabels.length) {
      throw new BadRequestException('Choisissez une place');
    }
    if (kind === BookingRequestKind.SEAT && seatLabels.length > rules.maxPlaces) {
      throw new BadRequestException(
        `Maximum ${rules.maxPlaces} places par réservation`,
      );
    }
    const places =
      kind === BookingRequestKind.SEAT
        ? seatLabels.length
        : Math.max(1, Math.round(Number(dto.places) || 1));
    const day = startOfDay(new Date(`${dto.date}T12:00:00`));
    const tomorrow = startOfDay(addDays(new Date(), 1));
    if (day.getTime() < tomorrow.getTime()) {
      throw new BadRequestException(
        'Réservation mobile à partir de demain — pour aujourd’hui, appelez l’accueil',
      );
    }
    const lastDay = startOfDay(addDays(new Date(), rules.maxDaysAhead));
    if (day.getTime() > lastDay.getTime()) {
      throw new BadRequestException(
        `Réservation possible jusqu’à ${rules.maxDaysAhead} jours à l’avance`,
      );
    }
    const startAt = new Date(`${dto.date}T${dto.startTime}:00`);
    const endAt = new Date(`${dto.date}T${dto.endTime}:00`);
    if (Number.isNaN(startAt.getTime()) || Number.isNaN(endAt.getTime())) {
      throw new BadRequestException('Horaires invalides');
    }
    if (endAt.getTime() <= startAt.getTime()) {
      throw new BadRequestException('L’heure de fin doit être après le début');
    }
    const pending = await this.prisma.bookingRequest.findFirst({
      where: { memberId: dto.memberId, status: VisitRequestStatus.PENDING },
    });
    if (pending) {
      throw new ConflictException('Vous avez déjà une réservation en attente');
    }
    let spaceName: string | null = null;
    const spaceIdToCheck =
      kind === BookingRequestKind.ROOM
        ? dto.spaceId
        : dto.seatSpaceId || dto.spaceId;
    if (!spaceIdToCheck) {
      throw new BadRequestException(
        kind === BookingRequestKind.ROOM
          ? 'Choisissez une salle'
          : 'Choisissez un espace',
      );
    }
    const space = await this.prisma.space.findUnique({
      where: { id: spaceIdToCheck },
    });
    if (!space) throw new NotFoundException('Espace introuvable');
    if (!space.openForReservation) {
      throw new BadRequestException(
        'Cet espace n’est pas ouvert aux réservations',
      );
    }
    if (kind === BookingRequestKind.ROOM && !spaceAllowsWhole(space.reserveMode)) {
      throw new BadRequestException(
        `${space.name} se réserve uniquement par place`,
      );
    }
    if (kind === BookingRequestKind.SEAT && !spaceAllowsSeat(space.reserveMode)) {
      throw new BadRequestException(
        `${space.name} se réserve entièrement, pas par place`,
      );
    }
    spaceName = space.name;
    // Same date + overlapping time: don't give the same seat / room twice,
    // nor an abonnement's fixed seat
    const occupancy = await this.slotOccupancy(member.organizationId, startAt, endAt, {
      memberId: member.id,
    });
    if (kind === BookingRequestKind.ROOM) {
      if (occupancy.rooms.includes(spaceIdToCheck)) {
        throw new ConflictException(`${space.name} est déjà réservée sur ce créneau`);
      }
    } else {
      const clash = seatClashes(occupancy.seats, spaceIdToCheck, seatLabels);
      if (clash.length) {
        throw new ConflictException(
          `Déjà pris sur ce créneau : ${clash.join(', ')}`,
        );
      }
    }
    const created = await this.prisma.bookingRequest.create({
      data: {
        memberId: dto.memberId,
        kind,
        spaceId:
          kind === BookingRequestKind.ROOM
            ? spaceIdToCheck
            : dto.spaceId || spaceIdToCheck,
        spaceName,
        seatLabel: seatLabels[0] || null,
        seatLabels,
        places,
        fee: MobileService.reservationFeeFor(rules, places),
        seatSpaceId:
          kind === BookingRequestKind.SEAT
            ? spaceIdToCheck
            : dto.seatSpaceId || null,
        date: day,
        startAt,
        endAt,
        note: (dto.note || '').trim() || null,
      },
      include: { member: true },
    });
    const payload = this.serializeBooking(created);
    this.eventsGateway.sendBookingRequest(payload);
    if (rules.autoApprove) return this.approveBookingRequest(created.id);
    void this.pushService.sendToOrgAdmins(created.member.organizationId, {
      title: '📅 Nouvelle réservation',
      body: [
        created.member.firstName || 'Visiteur',
        kind === BookingRequestKind.ROOM
          ? spaceName || 'Salle'
          : `Place ${seatLabels.join(', ')}`,
        startAt.toLocaleString('fr-FR', {
          day: 'numeric',
          month: 'short',
          hour: '2-digit',
          minute: '2-digit',
          timeZone: 'Africa/Tunis',
        }),
      ].join(' · '),
      tag: `booking-${created.id}`,
      url: '/reservations',
    });
    return payload;
  }

  async listBookingRequests(status?: VisitRequestStatus, date?: string) {
    // date = yyyy-MM-dd: every request whose slot starts that day (local time)
    let day: { gte: Date; lt: Date } | undefined;
    if (date) {
      const from = new Date(`${date}T00:00:00`);
      if (Number.isNaN(from.getTime())) throw new BadRequestException('Date invalide');
      const to = new Date(from);
      to.setDate(to.getDate() + 1);
      day = { gte: from, lt: to };
    }
    const rows = await this.prisma.bookingRequest.findMany({
      where: {
        ...(status ? { status } : {}),
        ...(day ? { startAt: day } : {}),
      },
      include: { member: true },
      orderBy: day ? { startAt: 'asc' } : { createdAt: 'desc' },
      take: day ? 300 : 50,
    });
    const paidFees = await this.settledFeeLedgers(rows);
    const withFee = <T extends { feeLedgerId: string | null }>(r: T) => ({
      ...r,
      feePaid: r.feeLedgerId ? paidFees.has(r.feeLedgerId) : false,
    });
    if (!day) return rows.map((r) => this.serializeBooking(withFee(r)));
    const held = await this.heldSeatLabels(rows.filter((r) => r.status === VisitRequestStatus.APPROVED));
    const visits = await this.prisma.journal.findMany({
      where: { id: { in: rows.map((r) => r.journalId).filter((v): v is string => !!v) }, isReservation: false },
      select: { id: true },
    });
    const arrived = new Set(visits.map((j) => j.id));
    return rows.map((raw) => {
      const r = withFee(raw);
      const labels = r.seatLabels?.length ? r.seatLabels : r.seatLabel ? [r.seatLabel] : [];
      const mine = held.get(r.memberId);
      const seatsHeld =
        r.status === VisitRequestStatus.APPROVED &&
        r.kind === BookingRequestKind.SEAT &&
        labels.length > 0 &&
        labels.every((l) => mine?.has(l));
      return { ...this.serializeBooking(r), seatsHeld, arrived: !!r.journalId && arrived.has(r.journalId) };
    });
  }

  /** Cancellation-fee ledger rows already collected, among these bookings. */
  private async settledFeeLedgers(rows: { feeLedgerId: string | null }[]) {
    const ids = rows.map((r) => r.feeLedgerId).filter((v): v is string => !!v);
    if (!ids.length) return new Set<string>();
    const paid = await this.prisma.memberLedger.findMany({
      where: { id: { in: ids }, settled: true },
      select: { id: true },
    });
    return new Set(paid.map((l) => l.id));
  }

  async listMemberBookingRequests(memberId: string) {
    const rows = await this.prisma.bookingRequest.findMany({
      where: { memberId },
      orderBy: { createdAt: 'desc' },
      take: 20,
    });
    const settled = await this.settledFeeLedgers(rows);
    return rows.map((r) =>
      this.serializeBooking({
        ...r,
        feePaid: r.feeLedgerId ? settled.has(r.feeLedgerId) : false,
      }),
    );
  }

  /**
   * Visitor cancels their own booking. Pending: free. Accepted: the fee is
   * kept as a debt, asked at the next visit.
   */
  async cancelBookingRequest(id: string, memberId: string) {
    const row = await this.prisma.bookingRequest.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Réservation introuvable');
    if (row.memberId !== memberId) {
      throw new ConflictException('Pas votre réservation');
    }
    if (row.status === VisitRequestStatus.REJECTED) {
      throw new ConflictException('Déjà annulée');
    }
    if (row.endAt.getTime() < Date.now()) {
      throw new ConflictException('Réservation déjà passée');
    }
    return this.cancelBooking(row, 'member', true);
  }

  /** Reception cancels a pending or accepted booking; keepFee records the fee as debt. */
  async adminCancelBookingRequest(id: string, keepFee = true) {
    const row = await this.prisma.bookingRequest.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Réservation introuvable');
    if (row.status === VisitRequestStatus.REJECTED) {
      throw new ConflictException('Déjà annulée ou refusée');
    }
    return this.cancelBooking(row, 'staff', keepFee);
  }

  private async cancelBooking(
    row: Prisma.BookingRequestGetPayload<object>,
    by: 'member' | 'staff',
    keepFee: boolean,
  ) {
    const wasApproved = row.status === VisitRequestStatus.APPROVED;
    const arrived =
      wasApproved && row.journalId
        ? await this.prisma.journal.findFirst({ where: { id: row.journalId, isReservation: false }, select: { id: true } })
        : null;
    if (arrived) throw new ConflictException('Déjà arrivé : la visite a commencé');
    if (wasApproved) await this.releaseBookingHold(row);
    const fee =
      wasApproved && keepFee && (row.fee || 0) > 0.009 ? row.fee : 0;
    const day = row.startAt.toLocaleDateString('fr-FR', {
      timeZone: 'Africa/Tunis',
      day: '2-digit',
      month: '2-digit',
    });
    const updated = await this.prisma.$transaction(async (tx) => {
      // Same status as read above, or someone else decided first: one fee, not two
      const { count } = await tx.bookingRequest.updateMany({
        where: { id: row.id, status: row.status },
        data: { status: VisitRequestStatus.REJECTED },
      });
      if (!count) throw new ConflictException('Déjà traitée');
      const ledger = fee
        ? await tx.memberLedger.create({
            data: {
              memberId: row.memberId,
              kind: LedgerKind.CREDIT,
              amount: fee,
              note: `Réservation annulée du ${day} · frais`,
              source: BOOKING_CANCEL_SOURCE,
            },
          })
        : null;
      return tx.bookingRequest.update({
        where: { id: row.id },
        data: {
          cancelledAt: new Date(),
          cancelledBy: by,
          cancelFee: fee || null,
          feeLedgerId: ledger?.id ?? null,
          journalId: wasApproved ? null : row.journalId,
        },
        include: { member: true },
      });
    });
    this.eventsGateway.sendBookingRequestResolved({
      id: updated.id,
      status: 'CANCELLED',
      memberId: updated.memberId,
    });
    if (wasApproved) {
      this.eventsGateway.sendTableUpdates({
        type: 'booking_cancelled',
        memberId: updated.memberId,
      });
    }
    if (by === 'staff') {
      void this.pushService.sendToMember(updated.memberId, {
        title: 'Réservation annulée',
        body: fee
          ? `Les frais de ${fee} DT restent dus : à régler à votre prochaine visite.`
          : 'L’accueil a annulé votre réservation.',
        tag: `book-cancel-${updated.id}`,
        url: '/m',
      });
    }
    return this.serializeBooking({ ...updated, feePaid: false });
  }

  /** Cancellation fees still owed by a member (shown in the visitor app). */
  async openBookingFees(memberId: string) {
    const rows = await this.prisma.memberLedger.findMany({
      where: {
        memberId,
        kind: LedgerKind.CREDIT,
        settled: false,
        hiddenAt: null,
        source: { in: [BOOKING_CANCEL_SOURCE, BOOKING_ARRIVAL_SOURCE] },
      },
      orderBy: { createdAt: 'asc' },
      select: { id: true, amount: true, note: true, createdAt: true, source: true },
    });
    const total = Math.round(rows.reduce((s, r) => s + r.amount, 0) * 1000) / 1000;
    return { total, items: rows };
  }

  /** Frees the seats held by an accepted booking and drops its unpaid reservation visit. */
  private async releaseBookingHold(row: {
    memberId: string;
    kind: BookingRequestKind;
    seatLabel: string | null;
    seatLabels: string[];
    seatSpaceId: string | null;
    spaceId: string | null;
    journalId: string | null;
  }) {
    const labels = row.seatLabels?.length ? row.seatLabels : row.seatLabel ? [row.seatLabel] : [];
    if (row.kind === BookingRequestKind.SEAT && labels.length) {
      await this.prisma.seatBooking.deleteMany({
        where: {
          eventKey: 'collabora-hub',
          memberId: row.memberId,
          isPermanent: false,
          seatId: { in: labels },
          ...(row.seatSpaceId || row.spaceId ? { spaceId: (row.seatSpaceId || row.spaceId)! } : {}),
        },
      });
    } else if (row.kind === BookingRequestKind.ROOM && row.spaceId) {
      await this.prisma.seatBooking.deleteMany({
        where: { eventKey: 'collabora-hub', memberId: row.memberId, isPermanent: false, spaceId: row.spaceId },
      });
    }
    if (row.journalId) {
      await this.prisma.journal.deleteMany({
        where: { id: row.journalId, isReservation: true, isPayed: false },
      });
    }
  }

  async approveBookingRequest(id: string) {
    const row = await this.prisma.bookingRequest.findUnique({
      where: { id },
      include: { member: true },
    });
    if (!row) throw new NotFoundException('Réservation introuvable');
    if (row.status !== VisitRequestStatus.PENDING) {
      throw new ConflictException('Déjà traitée');
    }
    if (row.kind === BookingRequestKind.SEAT) {
      // Taken since the request (abonnement fixed seat, other booking): change the seat first
      const { seats } = await this.slotOccupancy(row.member.organizationId, row.startAt, row.endAt, {
        bookingId: row.id,
        memberId: row.memberId,
      });
      const clash = seatClashes(seats, (row.seatSpaceId || row.spaceId) ?? '', bookingLabels(row));
      if (clash.length) {
        throw new ConflictException(`Déjà pris sur ce créneau : ${clash.join(', ')} — changez la place`);
      }
    }
    const price = await this.prisma.price.findFirst({
      where: {
        isActive: true,
        category:
          row.kind === BookingRequestKind.ROOM
            ? PriceCategory.SALLE
            : { in: [PriceCategory.JOURNEE, PriceCategory.OPEN_SPACE] },
      },
      orderBy: { createdAt: 'asc' },
    });
    const journalSpaceId = row.spaceId || row.seatSpaceId || price?.spaceId || null;
    // Two people accepting at the same moment: one wins, one visit
    const updated = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.bookingRequest.updateMany({
        where: { id, status: VisitRequestStatus.PENDING },
        data: { status: VisitRequestStatus.APPROVED },
      });
      if (!count) throw new ConflictException('Déjà traitée');
      const journal = price
        ? await tx.journal.create({
            data: {
              memberID: row.memberId,
              priceId: price.id,
              registredTime: row.startAt,
              leaveTime: row.endAt,
              isPayed: false,
              isReservation: true,
              payedAmount: price.price,
              serviceName: price.name,
              listPrice: price.price,
              spaceId: journalSpaceId,
              spaceName: null,
            },
          })
        : null;
      return tx.bookingRequest.update({
        where: { id },
        data: { journalId: journal?.id || null },
        include: { member: true },
      });
    });
    try {
      if (updated.journalId && journalSpaceId) {
        await this.attachSpaceSnapshotToJournal(updated.journalId, journalSpaceId);
      }
      const today = startOfDay(new Date());
      if (row.date.getTime() <= today.getTime()) {
        if (row.kind === BookingRequestKind.ROOM && row.spaceId) {
          await this.bookSeatsForMemberByKind(row.memberId, {
            spaceId: row.spaceId,
          });
        } else {
          const labels = row.seatLabels?.length
            ? row.seatLabels
            : row.seatLabel
              ? [row.seatLabel]
              : [];
          for (const [i, label] of labels.entries()) {
            await this.bookSeatForMember(row.memberId, label, {
              spaceId: row.seatSpaceId || undefined,
              keepExisting: i > 0,
            });
          }
        }
      }
    } catch (e) {
      // Seat taken meanwhile: back to « en attente », without its visit
      await this.prisma.$transaction(async (tx) => {
        const { count } = await tx.bookingRequest.updateMany({
          where: { id, status: VisitRequestStatus.APPROVED },
          data: { status: VisitRequestStatus.PENDING, journalId: null },
        });
        if (count && updated.journalId) {
          await tx.journal.deleteMany({ where: { id: updated.journalId, isPayed: false } });
        }
      });
      throw e;
    }
    this.eventsGateway.sendBookingRequestResolved({
      id: updated.id,
      status: updated.status,
      memberId: updated.memberId,
    });
    void this.pushService.sendToMember(updated.memberId, {
      title: 'Réservation confirmée',
      body: 'L’accueil a accepté votre réservation.',
      tag: `book-ok-${updated.id}`,
      url: '/m',
    });
    return this.serializeBooking(updated);
  }

  /** Seats of a booking that are held right now for its member (label list). */
  private async heldSeatLabels(rows: { memberId: string; kind: BookingRequestKind; seatLabel: string | null; seatLabels?: string[] | null }[]) {
    const memberIds = [...new Set(rows.filter((r) => r.kind === BookingRequestKind.SEAT).map((r) => r.memberId))];
    if (!memberIds.length) return new Map<string, Set<string>>();
    const held = await this.prisma.seatBooking.findMany({
      where: { eventKey: 'collabora-hub', isBooked: true, memberId: { in: memberIds } },
      select: { memberId: true, seatId: true },
    });
    const out = new Map<string, Set<string>>();
    for (const h of held) {
      if (!h.memberId) continue;
      if (!out.has(h.memberId)) out.set(h.memberId, new Set());
      out.get(h.memberId)!.add(h.seatId);
    }
    return out;
  }

  /**
   * Reception, on the day: mark the reserved places as taken on the plan
   * (accepted ahead of time, so nothing was held yet).
   */
  async holdBookingSeats(id: string) {
    const row = await this.prisma.bookingRequest.findUnique({ where: { id }, include: { member: true } });
    if (!row) throw new NotFoundException('Réservation introuvable');
    if (row.status !== VisitRequestStatus.APPROVED) {
      throw new ConflictException('Acceptez la réservation d’abord');
    }
    if (row.kind === BookingRequestKind.ROOM) {
      if (row.spaceId) await this.bookSeatsForMemberByKind(row.memberId, { spaceId: row.spaceId });
    } else {
      const labels = row.seatLabels?.length ? row.seatLabels : row.seatLabel ? [row.seatLabel] : [];
      for (const label of labels) {
        await this.bookSeatForMember(row.memberId, label, {
          spaceId: row.seatSpaceId || row.spaceId || undefined,
          keepExisting: true,
        });
      }
    }
    return { ...this.serializeBooking(row), seatsHeld: true };
  }

  /**
   * Reception moves a pending or accepted seat booking to other free seats
   * (same number of places, so the fee stays right). Seats already held on
   * the plan move with it.
   */
  async changeBookingSeats(id: string, dto: { seatLabels: string[]; seatSpaceId?: string }) {
    const row = await this.prisma.bookingRequest.findUnique({ where: { id }, include: { member: true } });
    if (!row) throw new NotFoundException('Réservation introuvable');
    if (row.kind !== BookingRequestKind.SEAT) {
      throw new BadRequestException('Réservation de salle : pas de place à changer');
    }
    if (row.status === VisitRequestStatus.REJECTED) {
      throw new ConflictException('Réservation annulée ou refusée');
    }
    if (row.endAt.getTime() < Date.now()) {
      throw new ConflictException('Réservation déjà passée');
    }
    const before = bookingLabels(row);
    const labels = [...new Set((dto.seatLabels || []).map((l) => (l || '').trim()).filter(Boolean))];
    if (labels.length !== before.length) {
      throw new BadRequestException(`Choisissez ${before.length} place(s)`);
    }
    const oldSpaceId = row.seatSpaceId || row.spaceId;
    const spaceId = dto.seatSpaceId || oldSpaceId;
    if (!spaceId) throw new BadRequestException('Choisissez un espace');
    const space = await this.prisma.space.findUnique({ where: { id: spaceId } });
    if (!space) throw new NotFoundException('Espace introuvable');
    const found = await this.prisma.seat.count({ where: { spaceId, label: { in: labels }, isActive: true } });
    if (found !== labels.length) throw new BadRequestException(`Place introuvable dans ${space.name}`);
    const { seats } = await this.slotOccupancy(row.member.organizationId, row.startAt, row.endAt, {
      bookingId: row.id,
      memberId: row.memberId,
    });
    const clash = seatClashes(seats, spaceId, labels);
    if (clash.length) throw new ConflictException(`Déjà pris sur ce créneau : ${clash.join(', ')}`);

    // Seats held on today's plan for this booking move too
    const held = oldSpaceId
      ? await this.prisma.seatBooking.findMany({
          where: {
            eventKey: 'collabora-hub',
            memberId: row.memberId,
            isPermanent: false,
            spaceId: oldSpaceId,
            seatId: { in: before },
          },
        })
      : [];
    if (held.length) {
      await this.prisma.seatBooking.deleteMany({ where: { id: { in: held.map((h) => h.id) } } });
      for (const label of labels) {
        await this.bookSeatForMember(row.memberId, label, { spaceId, keepExisting: true });
      }
    }
    const updated = await this.prisma.bookingRequest.update({
      where: { id },
      data: {
        seatLabel: labels[0],
        seatLabels: labels,
        seatSpaceId: spaceId,
        spaceId,
        spaceName: space.name,
      },
      include: { member: true },
    });
    await this.prisma.opsEvent.create({
      data: {
        type: 'booking.seat_changed',
        memberId: row.memberId,
        seatId: labels[0],
        meta: { bookingId: id, fromSeats: before, fromSpaceId: oldSpaceId, toSeats: labels, spaceId } as never,
      },
    });
    this.eventsGateway.sendTableUpdates({ type: 'booking_seat_changed', memberId: row.memberId });
    if (updated.status === VisitRequestStatus.APPROVED) {
      void this.pushService.sendToMember(updated.memberId, {
        title: 'Place changée',
        body: `Votre réservation : place ${labels.join(', ')} (${space.name}).`,
        tag: `book-seat-${updated.id}`,
        url: '/m',
      });
    }
    return { ...this.serializeBooking(updated), seatsHeld: held.length > 0 };
  }

  /**
   * Admin delete (any status, also after acceptance): frees the held places,
   * removes the unpaid reservation line from the journal, then the request.
   */
  async deleteBookingRequest(id: string) {
    const row = await this.prisma.bookingRequest.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Réservation introuvable');
    if (row.status === VisitRequestStatus.APPROVED) {
      await this.releaseBookingHold(row);
    }
    await this.prisma.bookingRequest.delete({ where: { id } });
    this.eventsGateway.sendBookingRequestResolved({
      id: row.id,
      status: 'DELETED',
      memberId: row.memberId,
    });
    if (row.status !== VisitRequestStatus.REJECTED) {
      void this.pushService.sendToMember(row.memberId, {
        title: 'Réservation annulée',
        body: 'L’accueil a annulé votre réservation.',
        tag: `book-del-${row.id}`,
        url: '/m',
      });
    }
    return { id: row.id, deleted: true };
  }

  async rejectBookingRequest(id: string) {
    const row = await this.prisma.bookingRequest.findUnique({
      where: { id },
      include: { member: true },
    });
    if (!row) throw new NotFoundException('Réservation introuvable');
    if (row.status !== VisitRequestStatus.PENDING) {
      throw new ConflictException('Déjà traitée');
    }
    const { count } = await this.prisma.bookingRequest.updateMany({
      where: { id, status: VisitRequestStatus.PENDING },
      data: { status: VisitRequestStatus.REJECTED },
    });
    if (!count) throw new ConflictException('Déjà traitée');
    const updated = { ...row, status: VisitRequestStatus.REJECTED };
    this.eventsGateway.sendBookingRequestResolved({
      id: updated.id,
      status: updated.status,
      memberId: updated.memberId,
    });
    void this.pushService.sendToMember(updated.memberId, {
      title: 'Réservation refusée',
      body: 'L’accueil a refusé votre réservation.',
      tag: `book-no-${updated.id}`,
      url: '/m',
    });
    return this.serializeBooking(updated);
  }

  // ─── Gamification points / trophies ───────────────────────────────────────

  /**
   * Earn when visit finished (leaveTime) AND admin marked paid.
   * Idempotent per journal via refId.
   */
  async maybeAwardVisitPaidPoints(journalId: string) {
    const res = await creditVisitPaidPoints(this.prisma, journalId);
    if (!res) return null;
    const newTrophies = await this.evaluateTrophies(
      res.memberId,
      PointEvent.VISIT_PAID,
    );
    const member = await this.prisma.member.findUnique({
      where: { id: res.memberId },
      select: { points: true },
    });
    return {
      memberId: res.memberId,
      amount: res.amount,
      points: member?.points ?? 0,
      newTrophies,
    };
  }

  /** Reverse VISIT_PAID when admin unmarks unpaid. */
  async maybeRevokeVisitPaidPoints(journalId: string) {
    const res = await revokeVisitPaidPoints(this.prisma, journalId);
    if (!res) return null;
    return {
      memberId: res.memberId,
      amount: res.amount,
      points: res.points,
      newTrophies: [] as string[],
    };
  }

  /** Admin: grant or revoke points (clamped at 0). */
  async adminAdjustPoints(dto: {
    memberId: string;
    delta: number;
    note?: string;
  }) {
    const delta = Math.trunc(Number(dto.delta));
    if (!Number.isFinite(delta) || delta === 0) {
      throw new BadRequestException('Delta invalide');
    }
    const member = await this.prisma.member.findUnique({
      where: { id: dto.memberId },
      select: { id: true, points: true },
    });
    if (!member) throw new NotFoundException('Membre introuvable');

    if (delta > 0) {
      const result = await creditPoints(this.prisma, {
        memberId: dto.memberId,
        amount: delta,
        event: PointEvent.ADMIN_ADJUST,
        refId: dto.note ? `adj:${Date.now()}:${dto.note.slice(0, 40)}` : null,
      });
      await this.evaluateTrophies(dto.memberId, PointEvent.ADMIN_ADJUST);
      return {
        delta,
        points: result?.points ?? member.points,
        message: `+${delta} pts`,
      };
    }

    const revoke = Math.min(member.points, Math.abs(delta));
    if (revoke <= 0) {
      return { delta: 0, points: member.points, message: 'Solde déjà à 0' };
    }
    const result = await debitPoints(this.prisma, {
      memberId: dto.memberId,
      amount: revoke,
      event: PointEvent.ADMIN_ADJUST,
      refId: dto.note ? `adj:${Date.now()}:${dto.note.slice(0, 40)}` : null,
    });
    return {
      delta: -revoke,
      points: result.points,
      message: `−${revoke} pts`,
    };
  }

  /**
   * Redeem points against a journal visit (1000 pts = 1 DT, whole blocks only:
   * 1200 pts → 1000 pts used). Full cover → isPayed; partial → remainder unpaid
   * (no visit earn on redeemed DT). `settle: false` only debits the points —
   * the Régler dialog collects the rest and marks the visit paid itself.
   */
  async adminRedeemVisitPoints(dto: {
    journalId: string;
    points: number;
    dueDt?: number;
    settle?: boolean;
  }) {
    const points = Math.floor(Number(dto.points));
    if (!Number.isFinite(points) || points <= 0) {
      throw new BadRequestException('Nombre de points invalide');
    }
    const settle = dto.settle !== false;

    const journal = await this.prisma.journal.findUnique({
      where: { id: dto.journalId },
      select: {
        id: true,
        memberID: true,
        isPayed: true,
        payedAmount: true,
        isReservation: true,
        isAnonymous: true,
      },
    });
    if (!journal) throw new NotFoundException('Visite introuvable');
    if (!journal.memberID || journal.isAnonymous) {
      throw new BadRequestException('Visite sans membre');
    }
    if (journal.isPayed) {
      throw new BadRequestException('Visite déjà payée');
    }

    const clientDue = Number(dto.dueDt);
    const due = Math.max(
      0,
      Number.isFinite(clientDue) && clientDue > 0
        ? clientDue
        : Number(journal.payedAmount || 0),
    );
    if (due <= 0) {
      throw new BadRequestException('Montant dû invalide');
    }

    const member = await this.prisma.member.findUnique({
      where: { id: journal.memberID },
      select: { points: true },
    });
    if (!member) throw new NotFoundException('Membre introuvable');

    const apply = redeemablePoints(Math.min(points, member.points), due);
    if (apply <= 0) {
      throw new BadRequestException(
        `Il faut au moins ${POINTS_PER_DT.toLocaleString('fr-FR')} pts (1 DT) et 1 DT à payer`,
      );
    }

    const debit = await debitPoints(this.prisma, {
      memberId: journal.memberID,
      amount: apply,
      event: PointEvent.REDEEM_VISIT,
      refId: journal.id,
    });

    const coveredDt = pointsToDt(apply);
    const fullyCovered = coveredDt + 1e-9 >= due;
    const updated = await this.prisma.journal.update({
      where: { id: journal.id },
      data: fullyCovered && settle ? { isPayed: true } : {},
      include: { members: true, prices: true },
    });

    // Full cover: maybeAward yields 0 earnable after redeem subtraction.
    if (fullyCovered && settle) {
      await this.maybeAwardVisitPaidPoints(updated.id);
    }

    this.eventsGateway.sendTableUpdates({
      type: 'journal_redeem_points',
      journalId: journal.id,
      points: apply,
      isPayed: fullyCovered && settle,
    });

    return {
      journalId: journal.id,
      pointsApplied: apply,
      dtCovered: coveredDt,
      fullyCovered,
      isPayed: fullyCovered && settle,
      remainingDue: fullyCovered
        ? 0
        : Math.round((due - coveredDt) * 100) / 100,
      memberPoints: debit.points,
      journal: updated,
    };
  }

  private async expirePendingPoints(memberId: string) {
    const now = new Date();
    await this.prisma.memberPointEntry.updateMany({
      where: {
        memberId,
        status: PointEntryStatus.PENDING,
        expiresAt: { lt: now },
      },
      data: { status: PointEntryStatus.EXPIRED },
    });
  }

  private async markPwaInstalled(memberId: string) {
    await this.prisma.member.updateMany({
      where: { id: memberId, pwaInstalledAt: null },
      data: { pwaInstalledAt: new Date() },
    });
  }

  /**
   * Consecutive-day check-in streak. Weekends never break the streak
   * (but count when the member does come in). Today counts once checked in;
   * otherwise the streak is still "alive" from yesterday.
   */
  private async computeStreak(memberId: string) {
    const rows = await this.prisma.journal.findMany({
      where: {
        memberID: memberId,
        isReservation: false,
        registredTime: { gte: subDays(startOfDay(new Date()), 366) },
      },
      select: { registredTime: true },
    });
    const days = new Set(rows.map((r) => format(r.registredTime, 'yyyy-MM-dd')));
    let cursor = startOfDay(new Date());
    if (!days.has(format(cursor, 'yyyy-MM-dd'))) cursor = subDays(cursor, 1);
    let streak = 0;
    for (let i = 0; i < 366; i++) {
      const dow = cursor.getDay();
      if (days.has(format(cursor, 'yyyy-MM-dd'))) streak += 1;
      else if (dow !== 0 && dow !== 6) break; // weekday gap ends the streak
      cursor = subDays(cursor, 1);
    }
    return streak;
  }

  async getMemberPoints(memberId: string, isPwa: boolean) {
    const member = await this.prisma.member.findUnique({
      where: { id: memberId },
      select: {
        id: true,
        points: true,
        pwaInstalledAt: true,
        shareAttendance: true,
      },
    });
    if (!member) throw new NotFoundException('Membre introuvable');

    // Do not trust ?pwa=1 alone to mark install — only claim in standalone does.

    await this.expirePendingPoints(memberId);

    const streak = await this.computeStreak(memberId);
    const [pendingAgg, trophies, journalCount, cafeCount, checkoutCount, paidClosedCount] =
      await Promise.all([
        this.prisma.memberPointEntry.aggregate({
          where: { memberId, status: PointEntryStatus.PENDING },
          _sum: { amount: true },
        }),
        this.prisma.memberTrophy.findMany({
          where: { memberId },
          orderBy: { unlockedAt: 'asc' },
        }),
        this.prisma.journal.count({ where: { memberID: memberId } }),
        this.prisma.dailyProduct.count({
          where: {
            OR: [{ memberId }, { externalRef: memberId }],
            status: { not: ProductOrderStatus.CANCELLED },
          },
        }),
        this.prisma.journal.count({
          where: { memberID: memberId, leaveTime: { not: null } },
        }),
        this.prisma.journal.count({
          where: { memberID: memberId, ...LEVELED_SESSION_WHERE },
        }),
      ]);

    // Points count in the browser too: installing the app is optional.
    const pendingPoints = pendingAgg._sum.amount || 0;
    const unlockedIds = new Set(trophies.map((t) => t.trophyId));
    const points = member.points;
    const next = nextTrophyThreshold(member.points);

    return {
      locked: false,
      points,
      pendingPoints,
      displayHint: member.points,
      nextTrophy: next,
      trophies: TROPHY_CATALOG.map((t) => ({
        ...t,
        unlocked: unlockedIds.has(t.id),
        unlockedAt:
          trophies.find((u) => u.trophyId === t.id)?.unlockedAt ?? null,
      })),
      stats: {
        sessions: journalCount,
        cafeOrders: cafeCount,
        checkouts: checkoutCount,
      },
      // Private by default — shown on the public profile only when opted in
      streak,
      level: levelForSessions(paidClosedCount),
      shareAttendance: member.shareAttendance,
    };
  }

  async awardPoints(dto: {
    memberId: string;
    event: PointEvent | keyof typeof POINT_AMOUNTS;
    isPwa: boolean;
  }) {
    const member = await this.prisma.member.findUnique({
      where: { id: dto.memberId },
      select: { id: true, points: true },
    });
    if (!member) throw new NotFoundException('Membre introuvable');

    const event = dto.event as PointEvent;
    if (
      event === PointEvent.VISIT_PAID ||
      event === PointEvent.PRODUCT_PAID ||
      event === PointEvent.CAFE_ORDER ||
      event === PointEvent.CHECK_IN ||
      event === PointEvent.CHECK_OUT ||
      event === PointEvent.ADMIN_ADJUST ||
      event === PointEvent.REDEEM_VISIT ||
      event === PointEvent.REDEEM_ORDER ||
      event === PointEvent.PROFILE_DETAILS ||
      event === PointEvent.PROFILE_AVATAR
    ) {
      throw new BadRequestException(
        'Ces points sont gérés côté serveur (paiement / admin / profil)',
      );
    }
    const amount = POINT_AMOUNTS[event];
    if (!amount || amount <= 0) {
      throw new BadRequestException('Événement points invalide');
    }

    // One-time install bonus
    if (event === PointEvent.INSTALL_PWA) {
      const already = await this.prisma.memberPointEntry.findFirst({
        where: {
          memberId: dto.memberId,
          event: PointEvent.INSTALL_PWA,
          status: {
            in: [PointEntryStatus.CREDITED, PointEntryStatus.PENDING],
          },
        },
      });
      if (already) {
        return {
          amount: 0,
          credited: already.status === PointEntryStatus.CREDITED,
          pending: already.status === PointEntryStatus.PENDING,
          points: member.points,
          flash: false,
          newTrophies: [] as string[],
          message: 'Bonus installation déjà attribué',
        };
      }
      if (!dto.isPwa) {
        throw new BadRequestException(
          'Le bonus installation nécessite l’app installée',
        );
      }
    }

    await this.expirePendingPoints(dto.memberId);

    if (dto.isPwa) await this.markPwaInstalled(dto.memberId);

    const now = new Date();
    const [, updated] = await this.prisma.$transaction([
      this.prisma.memberPointEntry.create({
        data: {
          memberId: dto.memberId,
          amount,
          event,
          status: PointEntryStatus.CREDITED,
          creditedAt: now,
        },
      }),
      this.prisma.member.update({
        where: { id: dto.memberId },
        data: { points: { increment: amount } },
        select: { points: true },
      }),
    ]);

    const newTrophies = await this.evaluateTrophies(dto.memberId, event);

    return {
      amount,
      credited: true,
      pending: false,
      points: updated.points,
      pendingPoints: 0,
      flash: true,
      newTrophies,
      message: `+${amount} pts`,
    };
  }

  async claimPendingPoints(memberId: string, isPwa: boolean) {
    if (!isPwa) {
      throw new BadRequestException(
        'Seule l’app installée peut sauvegarder les points',
      );
    }
    await this.markPwaInstalled(memberId);

    const member = await this.prisma.member.findUnique({
      where: { id: memberId },
      select: { id: true, points: true },
    });
    if (!member) throw new NotFoundException('Membre introuvable');

    await this.expirePendingPoints(memberId);

    const pending = await this.prisma.memberPointEntry.findMany({
      where: { memberId, status: PointEntryStatus.PENDING },
    });
    const sum = pending.reduce((acc, e) => acc + e.amount, 0);
    if (sum <= 0) {
      // Still try install bonus if never claimed
      const install = await this.awardPoints({
        memberId,
        event: PointEvent.INSTALL_PWA,
        isPwa: true,
      });
      const snapshot = await this.getMemberPoints(memberId, true);
      return {
        claimed: install.amount,
        points: snapshot.points,
        flash: install.amount > 0,
        newTrophies: install.newTrophies,
        message:
          install.amount > 0
            ? `+${install.amount} pts (bonus app)`
            : 'Aucun point en attente',
      };
    }

    const now = new Date();
    const ids = pending.map((p) => p.id);
    const [, updated] = await this.prisma.$transaction([
      this.prisma.memberPointEntry.updateMany({
        where: { id: { in: ids } },
        data: { status: PointEntryStatus.CREDITED, creditedAt: now },
      }),
      this.prisma.member.update({
        where: { id: memberId },
        data: { points: { increment: sum } },
        select: { points: true },
      }),
    ]);

    // Install bonus on first successful claim in PWA
    const install = await this.awardPoints({
      memberId,
      event: PointEvent.INSTALL_PWA,
      isPwa: true,
    });
    const newTrophies = [
      ...(await this.evaluateTrophies(memberId)),
      ...install.newTrophies,
    ];
    const uniqueTrophies = [...new Set(newTrophies)];
    const totalFlash = sum + (install.amount || 0);
    const finalPoints = updated.points + (install.amount || 0);

    return {
      claimed: totalFlash,
      points: finalPoints,
      flash: true,
      newTrophies: uniqueTrophies,
      message: `+${totalFlash} pts sauvegardés`,
    };
  }

  private async evaluateTrophies(
    memberId: string,
    triggerEvent?: PointEvent,
  ): Promise<string[]> {
    const member = await this.prisma.member.findUnique({
      where: { id: memberId },
      select: { points: true },
    });
    if (!member) return [];

    const [existing, journalCount, cafeCount, checkoutCount, hasInstall, profileAwards] =
      await Promise.all([
        this.prisma.memberTrophy.findMany({
          where: { memberId },
          select: { trophyId: true },
        }),
        this.prisma.journal.count({ where: { memberID: memberId } }),
        this.prisma.dailyProduct.count({
          where: {
            OR: [{ memberId }, { externalRef: memberId }],
            status: { not: ProductOrderStatus.CANCELLED },
          },
        }),
        this.prisma.journal.count({
          where: { memberID: memberId, leaveTime: { not: null } },
        }),
        this.prisma.memberPointEntry.findFirst({
          where: {
            memberId,
            event: PointEvent.INSTALL_PWA,
            status: PointEntryStatus.CREDITED,
          },
        }),
        this.prisma.memberPointEntry.findMany({
          where: {
            memberId,
            event: {
              in: [PointEvent.PROFILE_DETAILS, PointEvent.PROFILE_AVATAR],
            },
            status: PointEntryStatus.CREDITED,
          },
          select: { event: true },
        }),
      ]);

    const have = new Set(existing.map((t) => t.trophyId));
    const candidates: string[] = [];

    if (journalCount >= 1) candidates.push('first_checkin');
    if (hasInstall || triggerEvent === PointEvent.INSTALL_PWA) {
      candidates.push('install_pwa');
    }
    if (journalCount >= 10) candidates.push('sessions_10');
    if (member.points >= 500) candidates.push('points_500');
    if (member.points >= 2500) candidates.push('points_2500');
    if (member.points >= 10000) candidates.push('points_10000');
    if (cafeCount >= 5) candidates.push('cafe_5');
    if (checkoutCount >= 5) candidates.push('checkout_5');

    const profileEvents = new Set(profileAwards.map((e) => e.event));
    const hasProfileDetails =
      profileEvents.has(PointEvent.PROFILE_DETAILS) ||
      triggerEvent === PointEvent.PROFILE_DETAILS;
    const hasProfileAvatar =
      profileEvents.has(PointEvent.PROFILE_AVATAR) ||
      triggerEvent === PointEvent.PROFILE_AVATAR;
    if (hasProfileDetails && hasProfileAvatar) {
      candidates.push('profile_complete');
    }

    const unlocked: string[] = [];
    for (const trophyId of candidates) {
      if (have.has(trophyId)) continue;
      if (!TROPHY_CATALOG.some((t) => t.id === trophyId)) continue;
      try {
        await this.prisma.memberTrophy.create({
          data: { memberId, trophyId },
        });
        unlocked.push(trophyId);
      } catch {
        /* unique race */
      }
    }
    return unlocked;
  }
}
