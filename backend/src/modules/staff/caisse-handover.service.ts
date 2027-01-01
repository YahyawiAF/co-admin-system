import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { CaisseCount, CaisseHandover, Prisma, ProductOrderStatus, Role } from '@prisma/client';
import { PrismaService } from 'database/prisma.service';
import { RequestContext } from 'common/request-context';
import { CaisseService } from '../caisse/caisse.service';
import { expenseAmount, expenseLabel } from '../expense/expense-amount';
import { backdatedStart, cashTotal, drawerNow, dueAmount, ordersTotal, round2 } from './caisse-due';
import { tunisDayStart, tunisDbDay } from './shift-rules';

export type Db = Prisma.TransactionClient;
type Kind = 'START' | 'END';

const PER_PAGE = 20;
/** Earlier unpaid café orders looked at when the drawer is given */
const OLD_ORDERS_DAYS = 60;
const dayKey = (d: Date) => tunisDbDay(d).toISOString().slice(0, 10);
const SOLD = { notIn: [ProductOrderStatus.PENDING, ProductOrderStatus.CANCELLED] };
const ORDER_PRICE = { quantite: true, unitPrice: true, product: { select: { sellingPrice: true } } };
const WORKER = { user: { select: { fullname: true } } } as const;
const DONE = 'Déjà traité';
const gapOf = (c: { amount: number | null; expected: number | null }) =>
  c.amount == null || c.expected == null ? null : round2(c.amount - c.expected);

function cash(n: unknown) {
  const v = round2(Number(n));
  if (n == null || !Number.isFinite(v) || v < 0 || v > 100_000) throw new BadRequestException('Montant invalide');
  return v;
}

/**
 * One drawer, one worker at a time (owner, 30 Dec 2026): counted at the start, counted at the end;
 * the gap in between is the worker's. Since 1 Jan 2027 the worker counts alone and the owner
 * confirms or refuses each count (`CaisseCount`); nobody waits for that answer to work.
 * What a worker may see comes from `state()` only: never the expected amount, the due or the gap.
 */
@Injectable()
export class CaisseHandoverService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly caisse: CaisseService,
  ) {}

  /**
   * One change of the drawer at a time in an organisation: double taps, two tabs, two owners.
   * Out of the staff request context: a visit the worker has hidden must still count in the due.
   */
  locked<T>(organizationId: string, fn: (db: Db) => Promise<T>): Promise<T> {
    return RequestContext.run(() =>
      this.prisma.$transaction(
        async (db) => {
          await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`caisse-${organizationId}`}))`;
          return fn(db);
        },
        { maxWait: 10_000, timeout: 20_000 },
      ),
    );
  }

  /* ───────────── money ───────────── */

  /** Cash of the start day and later days, so a shift past midnight keeps one running total. */
  private async total(db: Db, startedAt: Date) {
    const from = tunisDayStart(startedAt);
    const [visits, abonnements, paidOrders, drawerExpenses, movements] = await Promise.all([
      db.journal.aggregate({ where: { registredTime: { gte: from }, isPayed: true }, _sum: { payedAmount: true } }),
      db.abonnementPayment.aggregate({ where: { paidAt: { gte: from } }, _sum: { amount: true } }),
      db.dailyProduct.findMany({ where: { date: { gte: from }, isPayed: true, status: SOLD }, select: ORDER_PRICE }),
      db.dailyExpense.findMany({
        where: { date: { gte: from }, source: 'CAISSE', afterCount: false },
        select: { amount: true, expense: { select: { amount: true } } },
      }),
      db.caisseMovement.findMany({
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

  private async due(db: Db, h: CaisseHandover) {
    const [now, lateVisits, lateOrders, closings] = await Promise.all([
      this.total(db, h.startedAt),
      db.journal.aggregate({
        where: { registredTime: { lt: tunisDayStart(h.startedAt) }, isPayed: true, paidAt: { gte: h.startedAt } },
        _sum: { payedAmount: true },
      }),
      db.dailyProduct.findMany({
        where: { id: { in: h.openOrderIds }, isPayed: true, status: SOLD },
        select: ORDER_PRICE,
      }),
      db.caisseSession.findMany({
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

  /** What the day's caisse says is in the drawer. Café not paid yet is not in it. */
  private async dayCash() {
    const s = await this.caisse.daySummary(dayKey(new Date()), { open: false });
    if (s.session?.closedAt) return round2((s.session.keptFloat ?? 0) + (s.driftSinceClose ?? 0));
    const unpaid = s.dailyProducts.filter((p) => !p.isPayed && p.status !== 'PENDING' && p.status !== 'CANCELLED');
    return round2(s.expectedClose - ordersTotal(unpaid));
  }

  /**
   * What the drawer should hold now while nobody has it: the last count and what moved since, so
   * the gap of the worker before is not charged again. After a day closing (a count too), or when
   * nobody had it before: what the day's caisse says.
   */
  private async expectedNow(db: Db, organizationId: string, day: number, before?: CaisseHandover) {
    const prev = await db.caisseHandover.findFirst({
      where: { organizationId, endedAt: before ? { not: null, lte: before.startedAt } : { not: null } },
      orderBy: { endedAt: 'desc' },
    });
    if (prev?.countedAmount == null || prev.dueAmount == null) return day;
    const last = await this.lastCount(db, prev.id, 'END');
    const closed = await db.caisseSession.count({ where: { closedAt: { gte: last?.createdAt ?? prev.endedAt! } } });
    if (closed) return day;
    return drawerNow({
      // Forgotten and counted by this same worker: nothing checks it yet but the amount due
      held: last?.fromCountId && last.status !== 'CONFIRMED' ? prev.dueAmount : prev.countedAmount,
      dueThen: prev.dueAmount,
      dueNow: await this.due(db, prev),
    });
  }

  /** Dépenses paid from the drawer since this worker has it */
  private drawerExpenses(db: Db, h: CaisseHandover) {
    return db.dailyExpense.findMany({
      where: {
        date: { gte: tunisDayStart(h.startedAt) },
        createdAt: { gte: h.startedAt, ...(h.endedAt ? { lte: h.endedAt } : {}) },
        source: 'CAISSE',
        afterCount: false,
      },
      orderBy: { createdAt: 'asc' },
      include: { expense: { select: { amount: true, name: true } }, createdBy: { select: { fullname: true } } },
    });
  }

  /** Money in and dépenses behind `due`, frozen with it. */
  private async figures(db: Db, h: CaisseHandover, due: number) {
    const [rows, moves, closings] = await Promise.all([
      this.drawerExpenses(db, h),
      db.caisseMovement.findMany({
        where: { createdAt: { gte: h.startedAt }, session: { date: { gte: tunisDbDay(h.startedAt) } } },
        select: { type: true, amount: true },
      }),
      db.caisseSession.findMany({
        where: { closedAt: { gte: h.startedAt } },
        select: { countedClose: true, keptFloat: true },
      }),
    ]);
    const spent = round2(rows.reduce((a, e) => a + expenseAmount(e), 0));
    const moved =
      moves.reduce((a, m) => a + (m.type === 'IN' ? m.amount : -m.amount), 0) -
      closings.reduce((a, s) => a + (s.countedClose ?? 0) - (s.keptFloat ?? 0), 0);
    return { spent, moneyIn: round2(due - h.startAmount + spent - moved) };
  }

  /* ───────────── who has the drawer ───────────── */

  runningShift(db: Db, userId: string, organizationId: string) {
    return db.staffShift.findFirst({ where: { userId, organizationId, endedAt: null }, orderBy: { startedAt: 'desc' } });
  }

  private open(db: Db, organizationId: string) {
    return db.caisseHandover.findFirst({ where: { organizationId, endedAt: null }, include: WORKER });
  }

  /** False = forgotten: the shift it was taken in is over and nobody counted it back. */
  private async isHeld(db: Db, h: CaisseHandover) {
    const shift = await this.runningShift(db, h.userId, h.organizationId);
    return !!shift && shift.startedAt <= h.startedAt;
  }

  private lastCount(db: Db, handoverId: string, kind: Kind) {
    return db.caisseCount.findFirst({ where: { handoverId, kind }, orderBy: { createdAt: 'desc' } });
  }

  /** The drawer was taken again after this one was counted: this one cannot be counted again. */
  private after(db: Db, h: CaisseHandover) {
    return db.caisseHandover.findFirst({
      where: { organizationId: h.organizationId, id: { not: h.id }, startedAt: { gte: h.endedAt! } },
      orderBy: { startedAt: 'desc' },
      include: WORKER,
    });
  }

  /** Write the END count; a « pas comptée » line becomes this count. */
  private async saveEnd(db: Db, h: CaisseHandover, data: Prisma.CaisseCountUncheckedUpdateInput & { status: string }) {
    const last = await this.lastCount(db, h.id, 'END');
    if (last?.status === 'MISSING') {
      return db.caisseCount.update({ where: { id: last.id }, data: { ...data, createdAt: new Date() } });
    }
    return db.caisseCount.create({
      data: {
        ...(data as Prisma.CaisseCountUncheckedCreateInput),
        handoverId: h.id,
        organizationId: h.organizationId,
        kind: 'END',
      },
    });
  }

  /* ───────────── worker ───────────── */

  /** First count of the shift, « Prendre la caisse », or the recount of a refused start. */
  async startCount(userId: string, organizationId: string, raw: number) {
    const amount = cash(raw);
    const day = await RequestContext.run(() => this.dayCash());
    return this.locked(organizationId, async (db) => {
      const shift = await this.runningShift(db, userId, organizationId);
      if (!shift) throw new BadRequestException("Ta journée n'est pas en cours");
      const open = await this.open(db, organizationId);
      if (open && (await this.isHeld(db, open))) {
        if (open.userId !== userId) throw new ConflictException(`${open.user.fullname || 'Un collègue'} a la caisse`);
        const last = await this.lastCount(db, open.id, 'START');
        if (last?.status !== 'REFUSED') throw new ConflictException('Caisse déjà comptée');
        return this.recountStart(db, open, last, amount, day, userId);
      }
      const startedAt = new Date();
      const [baseTotal, orders, expected] = await Promise.all([
        this.total(db, startedAt),
        this.openOrders(db, startedAt),
        open ? this.due(db, open) : this.expectedNow(db, organizationId, day),
      ]);
      const h = await db.caisseHandover.create({
        data: { userId, organizationId, startedAt, startAmount: amount, baseTotal, openOrderIds: orders },
      });
      const count = await db.caisseCount.create({
        data: {
          handoverId: h.id,
          organizationId,
          kind: 'START',
          status: 'PENDING',
          amount,
          expected,
          countedById: userId,
          createdAt: startedAt,
        },
      });
      if (open) {
        // Forgotten at the end of the last shift: this count closes it too, for the owner to check
        const figures = await this.figures(db, open, expected);
        await db.caisseHandover.update({
          where: { id: open.id },
          data: { endedAt: startedAt, endedById: userId, dueAmount: expected, countedAmount: amount },
        });
        await this.saveEnd(db, open, {
          status: 'PENDING',
          amount,
          expected,
          ...figures,
          countedById: userId,
          fromCountId: count.id,
        });
      }
      return count;
    });
  }

  /** The new count replaces the refused one; money and dépenses since the start stay in the shift. */
  private async recountStart(
    db: Db,
    h: CaisseHandover,
    last: CaisseCount,
    amount: number,
    day: number,
    countedById: string,
    status = 'PENDING',
  ) {
    const now = new Date();
    const startAmount = backdatedStart({ counted: amount, start: h.startAmount, dueNow: await this.due(db, h) });
    const expected = await this.expectedNow(db, h.organizationId, day, h);
    await db.caisseHandover.update({ where: { id: h.id }, data: { startAmount } });
    const count = await db.caisseCount.create({
      data: {
        handoverId: h.id,
        organizationId: h.organizationId,
        kind: 'START',
        status,
        amount,
        expected,
        countedById,
        createdAt: now,
        ...(status === 'PENDING' ? {} : { answeredAt: now, answeredById: countedById }),
      },
    });
    // The forgotten drawer closed by the refused count follows
    const linked = await db.caisseCount.findFirst({ where: { fromCountId: last.id, status: 'REFUSED' } });
    if (linked) {
      await db.caisseHandover.update({ where: { id: linked.handoverId }, data: { countedAmount: startAmount } });
      await db.caisseCount.create({
        data: {
          handoverId: linked.handoverId,
          organizationId: h.organizationId,
          kind: 'END',
          status: 'PENDING',
          amount: startAmount,
          expected: linked.expected,
          moneyIn: linked.moneyIn,
          spent: linked.spent,
          countedById,
          fromCountId: count.id,
          createdAt: now,
        },
      });
    }
    return count;
  }

  /** The drawer this worker still has to count back, forgotten or not. */
  mineOpen(db: Db, userId: string, organizationId: string) {
    return db.caisseHandover.findFirst({ where: { userId, organizationId, endedAt: null } });
  }

  /** The drawer in the hands of this worker during a running shift, for a dépense. Null = refused. */
  async mineHeld(db: Db, userId: string, organizationId: string) {
    const h = await this.mineOpen(db, userId, organizationId);
    if (!h || !(await this.isHeld(db, h))) return null;
    const last = await this.lastCount(db, h.id, 'START');
    /** Dépenses added before this moment are already inside a count */
    return { ...h, countedAt: last?.createdAt ?? h.startedAt };
  }

  /** The due is frozen here: money that comes later is not this worker's. */
  async endCount(db: Db, h: CaisseHandover, raw: number, countedById: string, now: Date) {
    const amount = cash(raw);
    const due = await this.due(db, h);
    const figures = await this.figures(db, h, due);
    await db.caisseHandover.update({
      where: { id: h.id },
      data: { endedAt: now, endedById: countedById, dueAmount: due, countedAmount: amount },
    });
    return this.saveEnd(db, h, { status: 'PENDING', amount, expected: due, ...figures, countedById });
  }

  /** Refused end count, counted again. Only while nobody took the drawer since. */
  async recountEnd(db: Db, userId: string, organizationId: string, raw: number) {
    const h = await db.caisseHandover.findFirst({
      where: { userId, organizationId, endedAt: { not: null } },
      orderBy: { endedAt: 'desc' },
    });
    const last = h && (await this.lastCount(db, h.id, 'END'));
    if (!h || last?.status !== 'REFUSED') throw new ConflictException('Journée déjà terminée');
    const next = await this.after(db, h);
    if (next) throw new ConflictException(`${next.user.fullname || 'Un collègue'} a déjà repris la caisse`);
    return this.replaceEnd(db, h, last, cash(raw), userId, 'PENDING', true);
  }

  private async replaceEnd(
    db: Db,
    h: CaisseHandover,
    last: CaisseCount,
    amount: number,
    countedById: string,
    status: string,
    /** The drawer is still as it was left: compare with what it should hold now */
    live: boolean,
  ) {
    const now = new Date();
    const due = live ? await this.due(db, h) : last.expected ?? 0;
    const figures = live ? await this.figures(db, h, due) : { moneyIn: last.moneyIn, spent: last.spent };
    await db.caisseHandover.update({ where: { id: h.id }, data: { dueAmount: due, countedAmount: amount } });
    return db.caisseCount.create({
      data: {
        handoverId: h.id,
        organizationId: h.organizationId,
        kind: 'END',
        status,
        amount,
        expected: due,
        ...figures,
        countedById,
        createdAt: now,
        ...(status === 'PENDING' ? {} : { answeredAt: now, answeredById: countedById }),
      },
    });
  }

  /** A shift ended and its drawer was not counted back: flag it (it never blocks anyone). */
  async markUncounted(userId: string, organizationId: string, shiftStart: Date) {
    await this.locked(organizationId, async (db) => {
      const h = await this.mineOpen(db, userId, organizationId);
      if (!h || h.startedAt < shiftStart || (await this.lastCount(db, h.id, 'END'))) return;
      await db.caisseCount.create({
        data: { handoverId: h.id, organizationId, kind: 'END', status: 'MISSING' },
      });
    });
  }

  /**
   * Everything a worker may know about the drawer. Only what they counted and the owner's answer:
   * nothing here may come from `expected`, `dueAmount` or `startAmount` (a recount changes it).
   */
  async state(userId: string, organizationId: string) {
    return RequestContext.run(async () => {
      const db = this.prisma;
      const [shift, open, last] = await Promise.all([
        this.runningShift(db, userId, organizationId),
        this.open(db, organizationId),
        db.caisseHandover.findFirst({ where: { userId, organizationId }, orderBy: { startedAt: 'desc' } }),
      ]);
      const held = !!open && (await this.isHeld(db, open));
      const holds = held && open.userId === userId;
      // The drawer of this shift, else the last one (its answer may come the day after)
      const mine = last && (!shift || last.startedAt >= shift.startedAt) ? last : null;
      const counts = mine
        ? await db.caisseCount.findMany({ where: { handoverId: mine.id }, orderBy: { createdAt: 'asc' } })
        : [];
      const seen = (kind: Kind) => {
        const rows = counts.filter((c) => c.kind === kind && c.status !== 'MISSING');
        const end = rows[rows.length - 1];
        if (!end) return null;
        // The owner counted instead: the worker keeps seeing their own number
        const own = [...rows].reverse().find((c) => c.countedById === userId);
        if (!own && kind === 'END') return null;
        return { amount: (own ?? end).amount, status: end.status, note: end.status === 'REFUSED' ? end.note : null, at: (own ?? end).createdAt };
      };
      const start = seen('START');
      const end = seen('END');
      const taken = mine?.endedAt ? await this.after(db, mine) : null;
      const expenses = mine && !mine.endedAt && holds ? await this.myExpenses(db, userId, mine) : [];
      const stillIn = shift
        ? await db.journal.count({
            where: {
              registredTime: { gte: tunisDayStart(shift.startedAt) },
              leaveTime: null,
              isReservation: false,
              hiddenAt: null,
            },
          })
        : 0;
      const mustCount = !!shift && !held && !mine;
      return {
        mustCount,
        canTake: !!shift && !held && !mustCount,
        holds,
        /** Shift over but the drawer not counted back yet */
        lateCount: !shift && !!open && open.userId === userId,
        /** « Terminer » asks for a count */
        countToEnd: !!open && open.userId === userId,
        holder: held && !holds ? open.user.fullname || 'Un collègue' : null,
        start,
        end,
        recount: (holds && start?.status === 'REFUSED' ? 'START' : end?.status === 'REFUSED' && !shift && !taken ? 'END' : null) as Kind | null,
        stillIn,
        expenses,
      };
    });
  }

  private async myExpenses(db: Db, userId: string, h: CaisseHandover) {
    const countedAt = (await this.lastCount(db, h.id, 'START'))?.createdAt ?? h.startedAt;
    const rows = await db.dailyExpense.findMany({
      where: { createdById: userId, createdAt: { gte: h.startedAt } },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map((e) => ({
      id: e.id,
      label: expenseLabel(e),
      amount: expenseAmount(e),
      category: e.category,
      at: e.createdAt,
      editable: e.createdAt >= countedAt,
    }));
  }

  /* ───────────── owner ───────────── */

  /** The drawer a worker has now (or has forgotten to count back). */
  async current(organizationId: string) {
    const db = this.prisma;
    const h = await this.open(db, organizationId);
    if (!h) return null;
    const [due, unpaidCafe, deposit, held] = await Promise.all([
      this.due(db, h),
      this.unpaidCafe(db, h.startedAt),
      this.depositDay(db, h),
      this.isHeld(db, h),
    ]);
    return {
      id: h.id,
      userId: h.userId,
      startedAt: h.startedAt,
      startAmount: h.startAmount,
      due,
      /** Café served since, not marked paid: not owed, but worth a look */
      unpaidCafe,
      /** Day already closed: nothing more can go to the coffre from it */
      dayClosed: deposit.closed,
      /** The shift ended without a count */
      forgotten: !held,
    };
  }

  private async unpaidCafe(db: Db, from: Date, to?: Date) {
    const rows = await db.dailyProduct.findMany({
      where: { date: { gte: from }, ...(to ? { createdAt: { lte: to } } : {}), isPayed: false, status: SOLD },
      select: ORDER_PRICE,
    });
    return round2(ordersTotal(rows));
  }

  /** Day whose caisse gets the coffre deposit: the start day while it is open (past midnight), else today. */
  private async depositDay(db: Db, h: CaisseHandover) {
    const start = await db.caisseSession.findUnique({
      where: { date: tunisDbDay(h.startedAt) },
      select: { closedAt: true },
    });
    if (start && !start.closedAt) return { day: dayKey(h.startedAt), closed: false };
    const today = await db.caisseSession.findUnique({
      where: { date: tunisDbDay() },
      select: { closedAt: true },
    });
    return { day: dayKey(new Date()), closed: !!today?.closedAt };
  }

  /** Can the counted cash still go to the coffre, and from which day's caisse? */
  private async deposit(db: Db, h: CaisseHandover) {
    const [day, closedSince, open] = await Promise.all([
      this.depositDay(db, h),
      // A day closing after the count already sent this cash to the coffre
      h.endedAt ? db.caisseSession.count({ where: { closedAt: { gte: h.endedAt } } }) : 0,
      this.open(db, h.organizationId),
    ]);
    return { day: day.day, closed: day.closed || closedSince > 0, holder: open && open.id !== h.id ? open : null };
  }

  private openOrders(db: Db, startedAt: Date) {
    return db.dailyProduct
      .findMany({
        where: {
          date: { gte: tunisDayStart(startedAt, -OLD_ORDERS_DAYS), lt: tunisDayStart(startedAt) },
          isPayed: false,
          status: SOLD,
        },
        select: { id: true },
      })
      .then((rows) => rows.map((o) => o.id));
  }

  async give(userId: string, organizationId: string, actorId: string, amount: number) {
    const startAmount = cash(amount);
    const m = await this.prisma.organizationMembership.findUnique({
      where: { userId_organizationId: { userId, organizationId } },
      select: { user: { select: { role: true } } },
    });
    if (m?.user.role !== Role.STAFF) throw new NotFoundException('Employé introuvable');
    return this.locked(organizationId, async (db) => {
      if (!(await this.runningShift(db, userId, organizationId))) {
        throw new BadRequestException("Le shift n'a pas commencé");
      }
      const taken = await this.open(db, organizationId);
      if (taken) throw new ConflictException(`${taken.user.fullname || 'Un employé'} a déjà la caisse`);
      const startedAt = new Date();
      const baseTotal = await this.total(db, startedAt);
      const openOrderIds = await this.openOrders(db, startedAt);
      const h = await db.caisseHandover.create({
        data: { userId, organizationId, startedAt, startAmount, baseTotal, openOrderIds },
      });
      await db.caisseCount.create({
        data: {
          handoverId: h.id,
          organizationId,
          kind: 'START',
          status: 'CONFIRMED',
          amount: startAmount,
          countedById: actorId,
          answeredById: actorId,
          answeredAt: startedAt,
          createdAt: startedAt,
        },
      });
      return { id: h.id };
    });
  }

  async collect(id: string, organizationId: string, actorId: string, countedRaw: number, keptRaw: number) {
    const counted = cash(countedRaw);
    const kept = cash(keptRaw);
    if (kept > counted) throw new BadRequestException('Tu ne peux pas laisser plus que le montant compté');
    const toCoffre = round2(counted - kept);
    const { h, due, day, end } = await this.locked(organizationId, async (db) => {
      const h = await db.caisseHandover.findFirst({ where: { id, organizationId }, include: WORKER });
      if (!h) throw new NotFoundException('Caisse introuvable');
      // Under the lock: a double tap cannot send the cash to the coffre twice
      if (h.endedAt) throw new ConflictException('Caisse déjà récupérée');
      const due = await this.due(db, h);
      const deposit = await this.depositDay(db, h);
      if (toCoffre > 0 && deposit.closed) {
        throw new BadRequestException('Journée déjà fermée : laisse tout dans le tiroir');
      }
      const now = new Date();
      const figures = await this.figures(db, h, due);
      await db.caisseHandover.update({
        where: { id },
        data: { endedAt: now, endedById: actorId, dueAmount: due, countedAmount: counted, keptAmount: kept },
      });
      const end = await this.saveEnd(db, h, {
        status: 'CONFIRMED',
        amount: counted,
        expected: due,
        ...figures,
        countedById: actorId,
        answeredById: actorId,
        answeredAt: now,
      });
      return { h, due, day: deposit.day, end };
    });
    await this.toCoffre(day, toCoffre, h.user.fullname, async () => {
      await this.prisma.caisseCount.delete({ where: { id: end.id } });
      await this.prisma.caisseHandover.update({
        where: { id },
        data: { endedAt: null, endedById: null, dueAmount: null, countedAmount: null, keptAmount: null },
      });
    });
    return { due, counted, gap: round2(counted - due), toCoffre };
  }

  /** Last step, after the answer is saved (so it runs once); undone when the coffre refuses. */
  private async toCoffre(day: string, amount: number, fullname: string | null, undo: () => Promise<unknown>) {
    if (amount <= 0) return;
    try {
      await this.caisse.addMovementForDate(day, {
        type: 'OUT',
        amount,
        label: `Caisse de ${fullname || 'employé'}`,
        coffre: true,
      });
    } catch (err) {
      await undo();
      throw err;
    }
  }

  private async countToAnswer(db: Db, id: string, organizationId: string, statuses: string[]) {
    const c = await db.caisseCount.findFirst({
      where: { id, organizationId },
      include: { handover: { include: WORKER } },
    });
    if (!c) throw new NotFoundException('Compte introuvable');
    const last = await this.lastCount(db, c.handoverId, c.kind as Kind);
    // One answer wins: two owners, a double tap, or a newer count
    if (!statuses.includes(c.status) || last?.id !== c.id) throw new ConflictException(DONE);
    return c;
  }

  /** How much of the counted cash goes to the coffre. Nothing said = nothing moves. */
  private async plan(db: Db, h: CaisseHandover, counted: number, keptRaw?: number | null) {
    const kept = keptRaw == null ? counted : cash(keptRaw);
    if (kept > counted) throw new BadRequestException('Tu ne peux pas laisser plus que le montant compté');
    const amount = round2(counted - kept);
    const d = await this.deposit(db, h);
    if (amount > 0 && d.closed) throw new BadRequestException('Journée déjà fermée : laisse tout dans le tiroir');
    if (amount > 0 && d.holder && amount > (await this.due(db, d.holder))) {
      throw new BadRequestException(`${d.holder.user.fullname || 'Un employé'} a la caisse : il n'y a plus autant dans le tiroir`);
    }
    await db.caisseHandover.update({ where: { id: h.id }, data: { keptAmount: kept } });
    return { day: d.day, amount };
  }

  async confirm(id: string, organizationId: string, actorId: string, kept?: number | null) {
    const { c, plan } = await this.locked(organizationId, async (db) => {
      const c = await this.countToAnswer(db, id, organizationId, ['PENDING']);
      const plan = c.kind === 'END' ? await this.plan(db, c.handover, c.amount ?? 0, kept) : null;
      await db.caisseCount.update({
        where: { id },
        data: { status: 'CONFIRMED', answeredAt: new Date(), answeredById: actorId },
      });
      return { c, plan };
    });
    if (plan) {
      await this.toCoffre(plan.day, plan.amount, c.handover.user.fullname, async () => {
        await this.prisma.caisseCount.update({
          where: { id },
          data: { status: 'PENDING', answeredAt: null, answeredById: null },
        });
        await this.prisma.caisseHandover.update({ where: { id: c.handoverId }, data: { keptAmount: null } });
      });
    }
    return { ok: true, toCoffre: plan?.amount ?? 0 };
  }

  /** The worker is asked to count again; hours do not change. */
  async refuse(id: string, organizationId: string, actorId: string, noteRaw?: string | null) {
    const note = String(noteRaw ?? '').trim().slice(0, 200) || null;
    return this.locked(organizationId, async (db) => {
      const c = await this.countToAnswer(db, id, organizationId, ['PENDING']);
      if (c.kind === 'END') {
        const next = await this.after(db, c.handover);
        if (next) {
          throw new ConflictException(`${next.user.fullname || 'Un employé'} a repris la caisse : entre ton compte`);
        }
      }
      const data = { status: 'REFUSED', note, answeredAt: new Date(), answeredById: actorId };
      await db.caisseCount.update({ where: { id }, data });
      // Same money, same answer: the forgotten drawer this count had closed
      if (c.kind === 'START') {
        await db.caisseCount.updateMany({ where: { fromCountId: id, status: 'PENDING' }, data });
      }
      return { ok: true };
    });
  }

  /** The worker has left, or cannot count again: the owner's own count, confirmed at once. */
  async ownCount(id: string, organizationId: string, actorId: string, raw: number, kept?: number | null) {
    const amount = cash(raw);
    const day = await this.dayCash();
    const done = await this.locked(organizationId, async (db) => {
      const c = await this.countToAnswer(db, id, organizationId, ['PENDING', 'REFUSED']);
      const h = c.handover;
      if (c.kind === 'START' && h.endedAt) {
        throw new BadRequestException('Journée finie : réponds au compte de fin');
      }
      if (c.status === 'PENDING') {
        await db.caisseCount.update({
          where: { id },
          data: { status: 'REFUSED', answeredAt: new Date(), answeredById: actorId },
        });
      }
      if (c.kind === 'START') {
        if (c.status === 'PENDING') {
          await db.caisseCount.updateMany({ where: { fromCountId: id, status: 'PENDING' }, data: { status: 'REFUSED' } });
        }
        await this.recountStart(db, h, c, amount, day, actorId, 'CONFIRMED');
        return null;
      }
      const plan = await this.plan(db, h, amount, kept);
      const count = await this.replaceEnd(db, h, c, amount, actorId, 'CONFIRMED', !(await this.after(db, h)));
      return { c, count, plan };
    });
    if (!done) return { ok: true, toCoffre: 0 };
    const { c, count, plan } = done;
    await this.toCoffre(plan.day, plan.amount, c.handover.user.fullname, async () => {
      await this.prisma.caisseCount.delete({ where: { id: count.id } });
      await this.prisma.caisseCount.update({
        where: { id },
        data: { status: c.status, answeredAt: c.answeredAt, answeredById: c.answeredById },
      });
      await this.prisma.caisseHandover.update({
        where: { id: c.handoverId },
        data: { keptAmount: null, dueAmount: c.handover.dueAmount, countedAmount: c.handover.countedAmount },
      });
    });
    return { ok: true, toCoffre: plan.amount };
  }

  /** Counts to answer, oldest first, then the refused ones nobody has counted again. */
  async pending(organizationId: string) {
    const db = this.prisma;
    const rows = await db.caisseCount.findMany({
      where: { organizationId, status: { in: ['PENDING', 'REFUSED'] } },
      orderBy: { createdAt: 'desc' },
      take: 50,
      include: { handover: { include: WORKER } },
    });
    const out = [];
    for (const c of rows.reverse()) {
      const h = c.handover;
      const last = await this.lastCount(db, h.id, c.kind as Kind);
      if (last?.id !== c.id) continue;
      if (c.status === 'REFUSED' && c.kind === 'START' && h.endedAt) continue;
      const end = c.kind === 'END';
      const [unpaidCafe, dep, next, expenses, by] = await Promise.all([
        this.unpaidCafe(db, end ? h.startedAt : tunisDayStart(h.startedAt), c.createdAt),
        this.deposit(db, h),
        end ? this.after(db, h) : null,
        end ? this.drawerExpenses(db, h) : [],
        c.countedById && c.countedById !== h.userId
          ? db.user.findUnique({ where: { id: c.countedById }, select: { fullname: true } })
          : null,
      ]);
      out.push({
        id: c.id,
        kind: c.kind as Kind,
        status: c.status,
        userId: h.userId,
        fullname: h.user.fullname,
        at: c.createdAt,
        startedAt: h.startedAt,
        endedAt: h.endedAt,
        amount: c.amount ?? 0,
        expected: c.expected ?? 0,
        gap: gapOf(c) ?? 0,
        unpaidCafe,
        note: c.note,
        /** Forgotten: counted by the next worker */
        countedBy: by?.fullname ?? null,
        canRecount: end ? !next : !h.endedAt,
        ...(end
          ? {
              startAmount: h.startAmount,
              moneyIn: c.moneyIn ?? 0,
              spent: c.spent ?? 0,
              /** Coffre, other cash in or out */
              moved: round2((c.expected ?? 0) - h.startAmount - (c.moneyIn ?? 0) + (c.spent ?? 0)),
              expenses: expenses.map((e) => ({
                id: e.id,
                label: expenseLabel(e),
                amount: expenseAmount(e),
                by: e.createdBy?.fullname ?? null,
                at: e.createdAt,
              })),
              dayClosed: dep.closed,
              holder: dep.holder?.user.fullname ?? (dep.holder ? 'Un employé' : null),
            }
          : {}),
      });
    }
    return [...out.filter((c) => c.status === 'PENDING'), ...out.filter((c) => c.status === 'REFUSED')];
  }

  /** Every count, newest first. */
  async list(organizationId: string, page = 1) {
    const p = Math.max(1, Math.floor(page));
    const where = { organizationId };
    const [total, rows] = await Promise.all([
      this.prisma.caisseCount.count({ where }),
      this.prisma.caisseCount.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: (p - 1) * PER_PAGE,
        take: PER_PAGE,
        include: { handover: { include: WORKER } },
      }),
    ]);
    const others = [...new Set(rows.map((c) => c.countedById).filter((x): x is string => !!x))];
    const names = await this.prisma.user.findMany({ where: { id: { in: others } }, select: { id: true, fullname: true } });
    return {
      total,
      page: p,
      perPage: PER_PAGE,
      data: rows.map((c) => ({
        id: c.id,
        kind: c.kind as Kind,
        status: c.status,
        fullname: c.handover.user.fullname,
        at: c.createdAt,
        amount: c.amount,
        gap: gapOf(c),
        note: c.note,
        countedBy:
          c.countedById && c.countedById !== c.handover.userId
            ? names.find((n) => n.id === c.countedById)?.fullname ?? null
            : null,
      })),
    };
  }
}
