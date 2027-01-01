import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Role, StaffShift } from '@prisma/client';
import { randomUUID } from 'crypto';
import { PrismaService } from 'database/prisma.service';
import { CaisseHandoverService, type Db } from './caisse-handover.service';
import { ExpensesService } from '../expense/expense.service';
import { wifiVerdict } from '../mobile/wifi-presence';
import { PushService } from '../push/push.service';
import { StaffAccessGuard } from './staff-access.guard';
import {
  autoEndAt,
  dayOpen,
  PAY_MODES,
  shiftMinutes,
  shiftPay,
  tunisDayStart,
  tunisDbDay,
  tunisWeekMonthStart,
  withinRest,
} from './shift-rules';

const PER_PAGE = 20;

@Injectable()
export class StaffShiftsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly expenses: ExpensesService,
    private readonly guard: StaffAccessGuard,
    private readonly push: PushService,
    private readonly handovers: CaisseHandoverService,
  ) {}

  /** Only the super admin sees rates and DT (owner, 22 Dec 2026). */
  async isSuperAdmin(userId: string) {
    const u = await this.prisma.user.findUnique({ where: { id: userId }, select: { role: true } });
    return u?.role === Role.SUPER_ADMIN;
  }

  private async assertSuperAdmin(userId: string) {
    if (!(await this.isSuperAdmin(userId))) throw new ForbiddenException('Réservé au super admin');
  }

  private async staffMembership(userId: string, organizationId: string) {
    const m = await this.prisma.organizationMembership.findUnique({
      where: { userId_organizationId: { userId, organizationId } },
      include: { user: { select: { role: true, fullname: true } } },
    });
    if (!m || m.user.role !== Role.STAFF) throw new NotFoundException('Employé introuvable');
    return m;
  }

  /** End shifts left open past closing time (owner forgot): ended at closing, flagged to check. */
  async closeStale(organizationId: string) {
    const open = await this.prisma.staffShift.findMany({ where: { organizationId, endedAt: null } });
    if (!open.length) return;
    const facility = await this.prisma.facility.findFirst({
      where: { organizationId },
      orderBy: { createdAt: 'asc' },
      select: { closeHour: true, alwaysOpen: true },
    });
    const now = new Date();
    for (const s of open) {
      const end = autoEndAt(s.startedAt, facility ?? { closeHour: 25, alwaysOpen: false });
      if (end && end <= now && (await this.finish(s, end, null, { autoEnded: true }))) {
        await this.handovers.markUncounted(s.userId, organizationId, s.startedAt);
      }
    }
  }

  /** `again` = the owner corrects the end of a shift already over; else only a running shift ends (null = too late). */
  private async finish(
    s: StaffShift,
    endedAt: Date,
    endedById: string | null,
    opts: { autoEnded?: boolean; again?: boolean; db?: Db } = {},
  ) {
    const db = opts.db ?? this.prisma;
    const m = await db.organizationMembership.findUnique({
      where: { userId_organizationId: { userId: s.userId, organizationId: s.organizationId } },
      select: { payMode: true, payRate: true },
    });
    const mode = m?.payMode ?? 'HOUR';
    const rate = m?.payRate ?? 0;
    const { count } = await db.staffShift.updateMany({
      where: { id: s.id, ...(opts.again ? {} : { endedAt: null }) },
      data: {
        endedAt,
        endedById,
        autoEnded: !!opts.autoEnded,
        payMode: mode,
        payRate: rate,
        amount: shiftPay(mode, rate, shiftMinutes(s.startedAt, endedAt)),
      },
    });
    return count ? db.staffShift.findUniqueOrThrow({ where: { id: s.id } }) : null;
  }

  /* ───────────── staff side ───────────── */

  /**
   * Called every 2 min by the staff's admin screen: opens the day's shift on the space Wi-Fi,
   * then hours run from start to end (owner, 26 Dec 2026). Returns hours only, never money.
   */
  async beat(userId: string, organizationId: string, ip: string | null) {
    await this.closeStale(organizationId);
    const org = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      select: { spaceIp: true, spaceIpSeenAt: true },
    });
    // Mode NOTE: unknown or stale space IP counts as on the Wi-Fi (never block on missing data)
    const onWifi =
      wifiVerdict({ mode: 'NOTE', spaceIp: org?.spaceIp, seenAt: org?.spaceIpSeenAt, ip }) === 'ok';
    const now = new Date();

    const toReview = await this.prisma.$transaction(async (tx) => {
      // One beat at a time per staff: two tabs must not open two shifts
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${userId}))`;
      const open = await tx.staffShift.findFirst({ where: { userId, organizationId, endedAt: null } });
      if (open) {
        await tx.staffShift.update({ where: { id: open.id }, data: { lastBeatAt: now } });
        return null;
      }
      // shortcut: one shift per calendar day; a second shift the same day needs a split-shift rule if the owner asks
      const today = await tx.staffShift.count({
        where: { userId, organizationId, startedAt: { gte: tunisDayStart(now) } },
      });
      if (today || !onWifi) return null;
      // A shift that ended after midnight: the tab still open must not start the next day's shift
      const previous = await tx.staffShift.findFirst({
        where: { userId, organizationId, endedAt: { not: null } },
        orderBy: { endedAt: 'desc' },
        select: { endedAt: true },
      });
      if (withinRest(previous?.endedAt, now)) return null;
      const m = await tx.organizationMembership.findUnique({
        where: { userId_organizationId: { userId, organizationId } },
        select: { freeStart: true, user: { select: { fullname: true } } },
      });
      const needsReview = !!m?.freeStart;
      const s = await tx.staffShift.create({
        data: { userId, organizationId, startedAt: now, lastBeatAt: now, needsReview },
      });
      return needsReview ? { id: s.id, fullname: m.user.fullname } : null;
    });
    if (toReview) {
      void this.push
        .sendToOrgAdmins(
          organizationId,
          {
            title: `👋 ${toReview.fullname || 'Employé'} a commencé`,
            body: 'Accepter ou fermer',
            tag: `staff-start-${toReview.id}`,
            url: '/equipe',
          },
          userId,
        )
        .catch(() => undefined);
    }
    const [hours, till] = await Promise.all([
      this.myHours(userId, organizationId),
      this.handovers.state(userId, organizationId),
    ]);
    return { onWifi, ...hours, till };
  }

  /** Worker's count of the drawer (first count, « Prendre la caisse », or after a refusal). */
  async countStart(userId: string, organizationId: string, amount: number) {
    await this.closeStale(organizationId);
    const c = await this.handovers.startCount(userId, organizationId, amount);
    this.tellOwner(userId, organizationId, c, 'au début');
    return { ok: true };
  }

  /**
   * « Terminer ma journée »: the shift ends now; who has the drawer counts it first. Also the count
   * of a shift already stopped at closing time, and the recount of a refused one (hours unchanged).
   */
  async endMine(userId: string, organizationId: string, amount?: number | null) {
    await this.closeStale(organizationId);
    const count = await this.handovers.locked(organizationId, async (db) => {
      const [shift, h] = await Promise.all([
        this.handovers.runningShift(db, userId, organizationId),
        this.handovers.mineOpen(db, userId, organizationId),
      ]);
      if (!shift && !h) return this.handovers.recountEnd(db, userId, organizationId, amount as number);
      const now = new Date();
      if (h && amount == null) throw new BadRequestException('Compte la caisse pour terminer');
      const c = h ? await this.handovers.endCount(db, h, amount as number, userId, now) : null;
      if (shift) await this.finish(shift, now, userId, { db });
      return c;
    });
    this.guard.invalidate(userId);
    if (count) this.tellOwner(userId, organizationId, count, 'à la fin');
    return { ok: true };
  }

  /** To the owners only, never to the other workers' phones. */
  private tellOwner(userId: string, organizationId: string, c: { id: string; amount: number | null; expected: number | null }, when: string) {
    void (async () => {
      const u = await this.prisma.user.findUnique({ where: { id: userId }, select: { fullname: true } });
      const gap = Math.round(((c.amount ?? 0) - (c.expected ?? 0)) * 100) / 100;
      await this.push.sendToOrgAdmins(
        organizationId,
        {
          title: `💵 ${u?.fullname || 'Employé'} a compté ${when} : ${c.amount} DT`,
          body: !gap ? 'Juste · à confirmer' : `${gap < 0 ? 'Manque' : 'En plus'} ${Math.abs(gap)} DT · à confirmer`,
          tag: `caisse-count-${c.id}`,
          url: '/equipe',
        },
        userId,
      );
    })().catch(() => undefined);
  }

  private async myHours(userId: string, organizationId: string) {
    const now = new Date();
    const { week: weekStart, month: monthStart } = tunisWeekMonthStart(now);
    const rows = await this.prisma.staffShift.findMany({
      where: {
        userId,
        organizationId,
        // A shift still running since last month stays in
        OR: [{ startedAt: { gte: monthStart < weekStart ? monthStart : weekStart } }, { endedAt: null }],
      },
      orderBy: { startedAt: 'desc' },
    });
    const mins = (s: StaffShift) => shiftMinutes(s.startedAt, s.endedAt ?? now);
    const sum = (from: Date) => rows.filter((s) => s.startedAt >= from).reduce((a, s) => a + mins(s), 0);
    // Past midnight: the running shift, or the one that has just ended
    const today =
      rows.find((s) => !s.endedAt) ??
      rows.find((s) => s.startedAt >= tunisDayStart(now)) ??
      rows.find((s) => withinRest(s.endedAt, now));
    return {
      today: today
        ? { startedAt: today.startedAt, endedAt: today.endedAt, minutes: mins(today) }
        : null,
      weekMinutes: sum(weekStart),
      monthMinutes: sum(monthStart),
    };
  }

  /* ───────────── owner side ───────────── */

  /** Running shifts started without waiting: the owner accepts or closes (shown on every admin page). */
  async toReview(organizationId: string) {
    const rows = await this.prisma.staffShift.findMany({
      where: { organizationId, needsReview: true, endedAt: null },
      orderBy: { startedAt: 'asc' },
      select: { id: true, startedAt: true, user: { select: { fullname: true } } },
    });
    return rows.map((s) => ({ id: s.id, startedAt: s.startedAt, fullname: s.user.fullname }));
  }

  /** Close = shift ended now (time already worked stays due) and the account shut for today. */
  async review(shiftId: string, organizationId: string, actorId: string, accept: boolean) {
    // One answer wins: two owners, or a double tap
    const { count } = await this.prisma.staffShift.updateMany({
      where: { id: shiftId, organizationId, needsReview: true, endedAt: null },
      data: { needsReview: false },
    });
    if (!count) throw new ConflictException('Déjà traité');
    if (!accept) {
      const s = await this.end(shiftId, organizationId, actorId);
      await this.setToday(s.userId, organizationId, false);
    }
    return { ok: true };
  }

  async board(organizationId: string, viewerId: string) {
    await this.closeStale(organizationId);
    const money = await this.isSuperAdmin(viewerId);
    const now = new Date();
    const caisse = await this.handovers.current(organizationId);
    const members = await this.prisma.organizationMembership.findMany({
      where: {
        organizationId,
        role: Role.STAFF,
        // A deactivated worker who still has the drawer stays visible until it is taken back
        OR: [{ user: { isActive: true } }, ...(caisse ? [{ userId: caisse.userId }] : [])],
      },
      orderBy: { createdAt: 'asc' },
      include: {
        user: {
          select: {
            id: true,
            fullname: true,
            staffDayAccess: { where: { organizationId, day: tunisDbDay() }, select: { open: true } },
          },
        },
      },
    });
    const ids = members.map((m) => m.userId);
    const [todayShifts, unpaid, taken] = await Promise.all([
      this.prisma.staffShift.findMany({
        // A shift can pass midnight: it stays on the board while it runs
        where: { organizationId, userId: { in: ids }, OR: [{ startedAt: { gte: tunisDayStart(now) } }, { endedAt: null }] },
        orderBy: { startedAt: 'desc' },
      }),
      this.prisma.staffShift.findMany({
        where: { organizationId, userId: { in: ids }, endedAt: { not: null }, dailyExpenseId: null },
        select: { userId: true, startedAt: true, endedAt: true, amount: true },
      }),
      this.prisma.caisseHandover.findMany({
        where: { organizationId, startedAt: { gte: tunisDayStart(now, -1) } },
        select: { userId: true, startedAt: true },
      }),
    ]);
    return {
      money,
      caisseTaken: !!caisse,
      staff: members.map((m) => {
        const override = m.user.staffDayAccess[0]?.open ?? null;
        const s = todayShifts.find((x) => x.userId === m.userId);
        const minutes = s ? shiftMinutes(s.startedAt, s.endedAt ?? now) : 0;
        const due = unpaid.filter((x) => x.userId === m.userId);
        return {
          userId: m.userId,
          fullname: m.user.fullname,
          workDays: m.workDays,
          freeStart: m.freeStart,
          override,
          openToday: dayOpen(m.workDays, override, now, m.freeStart),
          caisse: caisse?.userId === m.userId ? caisse : null,
          /** Working, nobody has the drawer, and not counted yet */
          notCounted:
            !!s &&
            !s.endedAt &&
            (!caisse || caisse.forgotten) &&
            !taken.some((h) => h.userId === m.userId && h.startedAt >= s.startedAt),
          shift: s
            ? {
                id: s.id,
                startedAt: s.startedAt,
                endedAt: s.endedAt,
                autoEnded: s.autoEnded,
                minutes,
                ...(money ? { amount: s.amount ?? shiftPay(m.payMode, m.payRate, minutes) } : {}),
              }
            : null,
          ...(money
            ? {
                payMode: m.payMode,
                payRate: m.payRate,
                unpaid: {
                  count: due.length,
                  minutes: due.reduce((a, x) => a + shiftMinutes(x.startedAt, x.endedAt!), 0),
                  amount: Math.round(due.reduce((a, x) => a + (x.amount ?? 0), 0) * 100) / 100,
                },
              }
            : {}),
        };
      }),
    };
  }

  async list(organizationId: string, viewerId: string, page = 1) {
    const money = await this.isSuperAdmin(viewerId);
    const p = Math.max(1, Number(page) || 1);
    const where = { organizationId };
    const [total, rows] = await Promise.all([
      this.prisma.staffShift.count({ where }),
      this.prisma.staffShift.findMany({
        where,
        orderBy: { startedAt: 'desc' },
        skip: (p - 1) * PER_PAGE,
        take: PER_PAGE,
        include: { user: { select: { fullname: true } } },
      }),
    ]);
    const now = new Date();
    return {
      total,
      page: p,
      perPage: PER_PAGE,
      data: rows.map((s) => ({
        id: s.id,
        userId: s.userId,
        fullname: s.user.fullname,
        startedAt: s.startedAt,
        endedAt: s.endedAt,
        autoEnded: s.autoEnded,
        minutes: shiftMinutes(s.startedAt, s.endedAt ?? now),
        paid: !!s.dailyExpenseId,
        ...(money ? { amount: s.amount } : {}),
      })),
    };
  }

  /** Owner confirms the end. `endedAt` defaults to now; never before the start or in the future. */
  async end(shiftId: string, organizationId: string, actorId: string, endedAt?: string | null) {
    const s = await this.prisma.staffShift.findFirst({ where: { id: shiftId, organizationId } });
    if (!s) throw new NotFoundException('Shift introuvable');
    if (s.dailyExpenseId) throw new BadRequestException('Shift déjà payé');
    const now = new Date();
    let end = endedAt ? new Date(endedAt) : now;
    if (Number.isNaN(end.getTime())) throw new BadRequestException('Heure de fin invalide');
    if (end > now) end = now;
    if (end <= s.startedAt) throw new BadRequestException('La fin doit être après le début');
    const done = (await this.finish(s, end, actorId, { again: true }))!;
    await this.handovers.markUncounted(s.userId, organizationId, s.startedAt);
    this.guard.invalidate(s.userId);
    return done;
  }

  async setSchedule(userId: string, organizationId: string, workDays: number[]) {
    await this.staffMembership(userId, organizationId);
    const days = [...new Set((workDays || []).map(Number))].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6);
    await this.prisma.organizationMembership.update({
      where: { userId_organizationId: { userId, organizationId } },
      data: { workDays: days.sort() },
    });
    this.guard.invalidate(userId);
    return { workDays: days };
  }

  async setFreeStart(userId: string, organizationId: string, on: boolean) {
    await this.staffMembership(userId, organizationId);
    await this.prisma.organizationMembership.update({
      where: { userId_organizationId: { userId, organizationId } },
      data: { freeStart: on },
    });
    this.guard.invalidate(userId);
    return { freeStart: on };
  }

  /** Open or close today only. `open: null` goes back to the weekly days. */
  async setToday(userId: string, organizationId: string, open: boolean | null) {
    await this.staffMembership(userId, organizationId);
    const key = { userId_organizationId_day: { userId, organizationId, day: tunisDbDay() } };
    if (open == null) {
      await this.prisma.staffDayAccess.deleteMany({ where: { userId, organizationId, day: tunisDbDay() } });
    } else {
      await this.prisma.staffDayAccess.upsert({
        where: key,
        create: { userId, organizationId, day: tunisDbDay(), open: !!open },
        update: { open: !!open },
      });
    }
    // Closing the day logs the staff out right away
    if (open === false) {
      await this.prisma.user.update({ where: { id: userId }, data: { accessToken: null, refreshToken: null } });
    }
    this.guard.invalidate(userId);
    return { ok: true };
  }

  async setPay(userId: string, organizationId: string, actorId: string, payMode: string, payRate: number) {
    await this.assertSuperAdmin(actorId);
    await this.staffMembership(userId, organizationId);
    if (!PAY_MODES.includes(payMode as never)) throw new BadRequestException('HOUR ou SHIFT');
    const rate = Number(payRate);
    if (!Number.isFinite(rate) || rate < 0 || rate > 1000) throw new BadRequestException('Tarif invalide');
    await this.prisma.organizationMembership.update({
      where: { userId_organizationId: { userId, organizationId } },
      data: { payMode, payRate: Math.round(rate * 100) / 100 },
    });
    return { payMode, payRate: rate };
  }

  /** Pay every ended, unpaid shift of one staff member: one Salaires dépense, each shift paid once. */
  async pay(userId: string, organizationId: string, actorId: string, source?: string) {
    await this.assertSuperAdmin(actorId);
    const m = await this.staffMembership(userId, organizationId);
    const due = await this.prisma.staffShift.findMany({
      where: { userId, organizationId, endedAt: { not: null }, dailyExpenseId: null },
    });
    const amount = Math.round(due.reduce((a, s) => a + (s.amount ?? 0), 0) * 100) / 100;
    if (!due.length || amount <= 0) throw new BadRequestException('Rien à payer');

    // Claim the shifts first so a double tap cannot pay them twice
    const claim = `pending-${randomUUID()}`;
    const ids = due.map((s) => s.id);
    const claimed = await this.prisma.staffShift.updateMany({
      where: { id: { in: ids }, dailyExpenseId: null },
      data: { dailyExpenseId: claim },
    });
    if (claimed.count !== ids.length) {
      await this.prisma.staffShift.updateMany({ where: { dailyExpenseId: claim }, data: { dailyExpenseId: null } });
      throw new ConflictException('Paiement déjà en cours');
    }
    try {
      const expense = await this.expenses.createDailyExpense({
        amount,
        label: `Salaire ${m.user.fullname || 'employé'} · ${due.length} shift${due.length > 1 ? 's' : ''}`,
        category: 'SALAIRES',
        source: source || 'CAISSE',
      });
      await this.prisma.staffShift.updateMany({ where: { dailyExpenseId: claim }, data: { dailyExpenseId: expense.id } });
      return { amount, shifts: due.length, dailyExpenseId: expense.id };
    } catch (err) {
      await this.prisma.staffShift.updateMany({ where: { dailyExpenseId: claim }, data: { dailyExpenseId: null } });
      throw err;
    }
  }
}
