import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Role, StaffShift } from '@prisma/client';
import { randomUUID } from 'crypto';
import { PrismaService } from 'database/prisma.service';
import { ExpensesService } from '../expense/expense.service';
import { wifiVerdict } from '../mobile/wifi-presence';
import { StaffAccessGuard } from './staff-access.guard';
import {
  autoEndAt,
  BEAT_MAX_GAP_MIN,
  dayOpen,
  PAY_MODES,
  shiftMinutes,
  shiftPay,
  tunisDayStart,
  tunisDbDay,
  tunisWeekMonthStart,
} from './shift-rules';

const PER_PAGE = 20;

@Injectable()
export class StaffShiftsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly expenses: ExpensesService,
    private readonly guard: StaffAccessGuard,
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
  private async closeStale(organizationId: string) {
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
      if (end && end <= now) await this.finish(s, end, null, true);
    }
  }

  private async finish(s: StaffShift, endedAt: Date, endedById: string | null, autoEnded = false) {
    const m = await this.prisma.organizationMembership.findUnique({
      where: { userId_organizationId: { userId: s.userId, organizationId: s.organizationId } },
      select: { payMode: true, payRate: true },
    });
    const mode = m?.payMode ?? 'HOUR';
    const rate = m?.payRate ?? 0;
    return this.prisma.staffShift.update({
      where: { id: s.id },
      data: {
        endedAt,
        endedById,
        autoEnded,
        payMode: mode,
        payRate: rate,
        amount: shiftPay(mode, rate, shiftMinutes(s.startedAt, endedAt, s.offWifiMinutes)),
      },
    });
  }

  /* ───────────── staff side ───────────── */

  /**
   * Called every 2 min by the staff's admin screen: opens the day's shift on the space Wi-Fi,
   * counts time off the Wi-Fi as unpaid. Returns hours only, never money.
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

    await this.prisma.$transaction(async (tx) => {
      // One beat at a time per staff: two tabs must not open two shifts
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${userId}))`;
      const open = await tx.staffShift.findFirst({ where: { userId, organizationId, endedAt: null } });
      if (open) {
        const gap = Math.min(BEAT_MAX_GAP_MIN, Math.floor((now.getTime() - open.lastBeatAt.getTime()) / 60_000));
        await tx.staffShift.update({
          where: { id: open.id },
          data: { lastBeatAt: now, ...(onWifi ? {} : { offWifiMinutes: { increment: gap } }) },
        });
        return;
      }
      // shortcut: one shift per calendar day; a second shift the same day needs a split-shift rule if the owner asks
      const today = await tx.staffShift.count({
        where: { userId, organizationId, startedAt: { gte: tunisDayStart(now) } },
      });
      if (!today && onWifi) {
        await tx.staffShift.create({ data: { userId, organizationId, startedAt: now, lastBeatAt: now } });
      }
    });
    return { onWifi, ...(await this.myHours(userId, organizationId)) };
  }

  private async myHours(userId: string, organizationId: string) {
    const now = new Date();
    const { week: weekStart, month: monthStart } = tunisWeekMonthStart(now);
    const rows = await this.prisma.staffShift.findMany({
      where: { userId, organizationId, startedAt: { gte: monthStart < weekStart ? monthStart : weekStart } },
      orderBy: { startedAt: 'desc' },
    });
    const mins = (s: StaffShift) => shiftMinutes(s.startedAt, s.endedAt ?? now, s.offWifiMinutes);
    const sum = (from: Date) => rows.filter((s) => s.startedAt >= from).reduce((a, s) => a + mins(s), 0);
    const today = rows.find((s) => s.startedAt >= tunisDayStart(now));
    return {
      today: today
        ? { startedAt: today.startedAt, endedAt: today.endedAt, minutes: mins(today), offWifiMinutes: today.offWifiMinutes }
        : null,
      weekMinutes: sum(weekStart),
      monthMinutes: sum(monthStart),
    };
  }

  /* ───────────── owner side ───────────── */

  async board(organizationId: string, viewerId: string) {
    await this.closeStale(organizationId);
    const money = await this.isSuperAdmin(viewerId);
    const now = new Date();
    const members = await this.prisma.organizationMembership.findMany({
      where: { organizationId, role: Role.STAFF, user: { isActive: true } },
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
    const [todayShifts, unpaid] = await Promise.all([
      this.prisma.staffShift.findMany({
        where: { organizationId, userId: { in: ids }, startedAt: { gte: tunisDayStart(now) } },
        orderBy: { startedAt: 'desc' },
      }),
      this.prisma.staffShift.findMany({
        where: { organizationId, userId: { in: ids }, endedAt: { not: null }, dailyExpenseId: null },
        select: { userId: true, startedAt: true, endedAt: true, offWifiMinutes: true, amount: true },
      }),
    ]);
    return {
      money,
      staff: members.map((m) => {
        const override = m.user.staffDayAccess[0]?.open ?? null;
        const s = todayShifts.find((x) => x.userId === m.userId);
        const minutes = s ? shiftMinutes(s.startedAt, s.endedAt ?? now, s.offWifiMinutes) : 0;
        const due = unpaid.filter((x) => x.userId === m.userId);
        return {
          userId: m.userId,
          fullname: m.user.fullname,
          workDays: m.workDays,
          override,
          openToday: dayOpen(m.workDays, override, now),
          shift: s
            ? {
                id: s.id,
                startedAt: s.startedAt,
                endedAt: s.endedAt,
                autoEnded: s.autoEnded,
                offWifiMinutes: s.offWifiMinutes,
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
                  minutes: due.reduce((a, x) => a + shiftMinutes(x.startedAt, x.endedAt!, x.offWifiMinutes), 0),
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
        minutes: shiftMinutes(s.startedAt, s.endedAt ?? now, s.offWifiMinutes),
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
    const done = await this.finish(s, end, actorId);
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
