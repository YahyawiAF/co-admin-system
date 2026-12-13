import { BadRequestException, ConflictException } from '@nestjs/common';
import type { PrismaService } from '../../../database/prisma.service';

/** A « Place réservée » is only sold with a 1-month abonnement. */
export function isMonthTarif(price: { periodDays?: number | null } | null | undefined) {
  const days = price?.periodDays ?? 0;
  return days >= 28 && days <= 31;
}

/**
 * Supplement after a seat change: a seat kept keeps its old supplement (older
 * abonnements had none), a new seat costs today's fee, no seat costs nothing.
 */
export function nextSeatFee(opts: {
  hadSeat: boolean;
  hasSeat: boolean;
  currentFee?: number | null;
  facilityFee: number;
}) {
  if (!opts.hasSeat) return 0;
  if (opts.hadSeat) return opts.currentFee ?? 0;
  return Math.max(0, opts.facilityFee || 0);
}

/** Owner's rules, checked when an abonnement gets a new « Place réservée ». */
export function assertSeatAllowed(opts: {
  price: { periodDays?: number | null } | null | undefined;
  limit: number | null | undefined;
  heldNow: number;
}) {
  if (!isMonthTarif(opts.price)) {
    throw new BadRequestException('Place réservée : seulement avec un abonnement 1 mois');
  }
  if (opts.limit != null && opts.heldNow >= opts.limit) {
    throw new ConflictException(
      `Plus de place réservée disponible (${opts.heldNow}/${opts.limit}) — augmentez la limite dans Réservations › Réglages`,
    );
  }
}

/** Facility settings + seats already reserved by other abonnements over [start, leave]. */
export async function reservedSeatContext(
  prisma: PrismaService,
  opts: { memberId: string; start: Date; leave: Date | null; exceptId?: string },
) {
  const member = await prisma.member.findUnique({
    where: { id: opts.memberId },
    select: { organizationId: true },
  });
  const facility = await prisma.facility.findFirst({
    where: member?.organizationId ? { organizationId: member.organizationId } : undefined,
    orderBy: { createdAt: 'asc' },
    select: { reservedSeatLimit: true, reservedSeatFee: true },
  });
  const heldNow = await prisma.abonnement.count({
    where: {
      reservedSeatLabel: { not: null },
      hiddenAt: null,
      terminatedAt: null,
      ...(opts.exceptId ? { NOT: { id: opts.exceptId } } : {}),
      ...(member?.organizationId ? { members: { organizationId: member.organizationId } } : {}),
      ...(opts.leave ? { registredDate: { lte: opts.leave } } : {}),
      OR: [{ leaveDate: null }, { leaveDate: { gte: opts.start } }],
    },
  });
  return {
    limit: facility?.reservedSeatLimit ?? null,
    fee: facility?.reservedSeatFee ?? 0,
    heldNow,
  };
}
