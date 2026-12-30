import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { CaisseHandover, ProductOrderStatus, Role } from '@prisma/client';
import { PrismaService } from 'database/prisma.service';
import { CaisseService } from '../caisse/caisse.service';
import { cashTotal, dueAmount, ordersTotal, round2 } from './caisse-due';
import { tunisDayStart, tunisDbDay } from './shift-rules';

const PER_PAGE = 20;
/** Earlier unpaid café orders looked at when the drawer is given */
const OLD_ORDERS_DAYS = 60;
const dayKey = (d: Date) => tunisDbDay(d).toISOString().slice(0, 10);
const SOLD = { notIn: [ProductOrderStatus.PENDING, ProductOrderStatus.CANCELLED] };
const ORDER_PRICE = { quantite: true, unitPrice: true, product: { select: { sellingPrice: true } } };

function cash(n: unknown) {
  const v = round2(Number(n));
  if (n == null || !Number.isFinite(v) || v < 0) throw new BadRequestException('Montant invalide');
  return v;
}

/**
 * One drawer, one worker at a time (owner, 30 Dec 2026): count it when given, count it when taken
 * back; the gap in between is the worker's.
 */
@Injectable()
export class CaisseHandoverService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly caisse: CaisseService,
  ) {}

  /** Cash of the start day and later days, so a shift past midnight keeps one running total. */
  private async total(startedAt: Date) {
    const from = tunisDayStart(startedAt);
    const [visits, abonnements, paidOrders, drawerExpenses, movements] = await Promise.all([
      this.prisma.journal.aggregate({ where: { registredTime: { gte: from }, isPayed: true }, _sum: { payedAmount: true } }),
      this.prisma.abonnementPayment.aggregate({ where: { paidAt: { gte: from } }, _sum: { amount: true } }),
      this.prisma.dailyProduct.findMany({ where: { date: { gte: from }, isPayed: true, status: SOLD }, select: ORDER_PRICE }),
      this.prisma.dailyExpense.findMany({
        where: { date: { gte: from }, source: 'CAISSE', afterCount: false },
        select: { amount: true, expense: { select: { amount: true } } },
      }),
      this.prisma.caisseMovement.findMany({
        where: { session: { date: { gte: tunisDbDay(startedAt) } } },
        select: { type: true, amount: true },
      }),
    ]);
    return cashTotal({
      visits: visits._sum.payedAmount ?? 0,
      abonnements: abonnements._sum.amount ?? 0,
      paidOrders,
      drawerExpenses,
      movements,
    });
  }

  private async due(h: CaisseHandover) {
    const [now, lateVisits, lateOrders, closings] = await Promise.all([
      this.total(h.startedAt),
      this.prisma.journal.aggregate({
        where: { registredTime: { lt: tunisDayStart(h.startedAt) }, isPayed: true, paidAt: { gte: h.startedAt } },
        _sum: { payedAmount: true },
      }),
      this.prisma.dailyProduct.findMany({
        where: { id: { in: h.openOrderIds }, isPayed: true, status: SOLD },
        select: ORDER_PRICE,
      }),
      this.prisma.caisseSession.findMany({
        where: { closedAt: { gte: h.startedAt } },
        select: { countedClose: true, keptFloat: true },
      }),
    ]);
    return dueAmount({
      start: h.startAmount,
      base: h.baseTotal,
      now,
      lateVisits: lateVisits._sum.payedAmount ?? 0,
      lateOrders: ordersTotal(lateOrders),
      closedToCoffre: closings.reduce((a, s) => a + (s.countedClose ?? 0) - (s.keptFloat ?? 0), 0),
    });
  }

  /** Day whose caisse gets the coffre deposit: the start day while it is open (past midnight), else today. */
  private async depositDay(h: CaisseHandover) {
    const start = await this.prisma.caisseSession.findUnique({
      where: { date: tunisDbDay(h.startedAt) },
      select: { closedAt: true },
    });
    if (start && !start.closedAt) return { day: dayKey(h.startedAt), closed: false };
    const today = await this.prisma.caisseSession.findUnique({
      where: { date: tunisDbDay() },
      select: { closedAt: true },
    });
    return { day: dayKey(new Date()), closed: !!today?.closedAt };
  }

  /** The drawer a worker has now, for the owner. */
  async current(organizationId: string) {
    const h = await this.prisma.caisseHandover.findFirst({ where: { organizationId, endedAt: null } });
    if (!h) return null;
    const [due, unpaid, deposit] = await Promise.all([
      this.due(h),
      this.prisma.dailyProduct.findMany({
        where: { date: { gte: h.startedAt }, isPayed: false, status: SOLD },
        select: ORDER_PRICE,
      }),
      this.depositDay(h),
    ]);
    return {
      id: h.id,
      userId: h.userId,
      startedAt: h.startedAt,
      startAmount: h.startAmount,
      due,
      /** Café served since, not marked paid: not owed, but worth a look */
      unpaidCafe: round2(ordersTotal(unpaid)),
      /** Day already closed: nothing more can go to the coffre from it */
      dayClosed: deposit.closed,
    };
  }

  /** Worker's own view: the starting amount only, never what is due. */
  mine(userId: string, organizationId: string) {
    return this.prisma.caisseHandover.findFirst({
      where: { userId, organizationId, endedAt: null },
      select: { startedAt: true, startAmount: true },
    });
  }

  async give(userId: string, organizationId: string, amount: number) {
    const startAmount = cash(amount);
    const m = await this.prisma.organizationMembership.findUnique({
      where: { userId_organizationId: { userId, organizationId } },
      select: { user: { select: { role: true } } },
    });
    if (m?.user.role !== Role.STAFF) throw new NotFoundException('Employé introuvable');
    const working = await this.prisma.staffShift.count({ where: { userId, organizationId, endedAt: null } });
    if (!working) throw new BadRequestException("Le shift n'a pas commencé");

    const startedAt = new Date();
    const from = tunisDayStart(startedAt);
    const [baseTotal, open] = await Promise.all([
      this.total(startedAt),
      this.prisma.dailyProduct.findMany({
        where: { date: { gte: tunisDayStart(startedAt, -OLD_ORDERS_DAYS), lt: from }, isPayed: false, status: SOLD },
        select: { id: true },
      }),
    ]);
    return this.prisma.$transaction(async (tx) => {
      // One drawer: a double tap or two owners must not give it twice
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`caisse-${organizationId}`}))`;
      const taken = await tx.caisseHandover.findFirst({
        where: { organizationId, endedAt: null },
        select: { user: { select: { fullname: true } } },
      });
      if (taken) throw new ConflictException(`${taken.user.fullname || 'Un employé'} a déjà la caisse`);
      return tx.caisseHandover.create({
        data: { userId, organizationId, startedAt, startAmount, baseTotal, openOrderIds: open.map((o) => o.id) },
        select: { id: true },
      });
    });
  }

  async collect(id: string, organizationId: string, actorId: string, countedRaw: number, keptRaw: number) {
    const counted = cash(countedRaw);
    const kept = cash(keptRaw);
    if (kept > counted) throw new BadRequestException('Tu ne peux pas laisser plus que le montant compté');
    const h = await this.prisma.caisseHandover.findFirst({
      where: { id, organizationId },
      include: { user: { select: { fullname: true } } },
    });
    if (!h) throw new NotFoundException('Caisse introuvable');
    const [due, deposit] = await Promise.all([this.due(h), this.depositDay(h)]);
    const toCoffre = round2(counted - kept);
    if (toCoffre > 0 && deposit.closed) {
      throw new BadRequestException('Journée déjà fermée : laisse tout dans le tiroir');
    }
    // Claim first so a double tap cannot send the cash to the coffre twice
    const { count } = await this.prisma.caisseHandover.updateMany({
      where: { id, endedAt: null },
      data: { endedAt: new Date(), endedById: actorId, dueAmount: due, countedAmount: counted, keptAmount: kept },
    });
    if (!count) throw new ConflictException('Caisse déjà récupérée');
    if (toCoffre > 0) {
      try {
        await this.caisse.addMovementForDate(deposit.day, {
          type: 'OUT',
          amount: toCoffre,
          label: `Caisse de ${h.user.fullname || 'employé'}`,
          coffre: true,
        });
      } catch (err) {
        await this.prisma.caisseHandover.update({
          where: { id },
          data: { endedAt: null, endedById: null, dueAmount: null, countedAmount: null, keptAmount: null },
        });
        throw err;
      }
    }
    return { due, counted, gap: round2(counted - due), toCoffre };
  }

  async list(organizationId: string, page = 1) {
    const p = Math.max(1, Math.floor(page));
    const where = { organizationId, endedAt: { not: null } };
    const [total, rows] = await Promise.all([
      this.prisma.caisseHandover.count({ where }),
      this.prisma.caisseHandover.findMany({
        where,
        orderBy: { endedAt: 'desc' },
        skip: (p - 1) * PER_PAGE,
        take: PER_PAGE,
        select: {
          id: true,
          startedAt: true,
          endedAt: true,
          dueAmount: true,
          countedAmount: true,
          user: { select: { fullname: true } },
        },
      }),
    ]);
    return {
      total,
      page: p,
      perPage: PER_PAGE,
      data: rows.map((h) => ({
        id: h.id,
        fullname: h.user.fullname,
        startedAt: h.startedAt,
        endedAt: h.endedAt,
        counted: h.countedAmount ?? 0,
        gap: round2((h.countedAmount ?? 0) - (h.dueAmount ?? 0)),
      })),
    };
  }
}
