import { BadRequestException, Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { addDays, endOfDay, startOfDay } from 'date-fns';
import { PrismaService } from 'database/prisma.service';
import { dbDay, fromDbDay, localDayKey } from '../../../common/parse-local-day';
import { visitDaysByMember, visitNumberAt } from '../member/first-visit';
import { StockService } from '../stock/stock.service';
import { buildDeskTasks, RENEW_DAYS } from './desk-tasks';

@Injectable()
export class DeskTasksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stock: StockService,
  ) {}

  /** Today's « À faire » list for the Journal panel (open + done). */
  async today(organizationId?: string) {
    const now = new Date();
    const day = localDayKey(now);
    const [journals, gifts, abos, stock, unclosed, saved] = await Promise.all([
      this.prisma.journal.findMany({
        where: { registredTime: { gte: startOfDay(now), lte: endOfDay(now) }, isReservation: false, hiddenAt: null },
        select: {
          id: true,
          memberID: true,
          guestName: true,
          isPayed: true,
          isReservation: true,
          leaveTime: true,
          payedAmount: true,
          members: { select: { firstName: true, lastName: true } },
        },
      }),
      this.prisma.dailyProduct.findMany({
        where: { isGift: true, date: { gte: startOfDay(now), lte: endOfDay(now) }, memberId: { not: null } },
        select: { memberId: true },
      }),
      this.prisma.abonnement.findMany({
        where: {
          hiddenAt: null,
          terminatedAt: null,
          isReservation: false,
          leaveDate: { gte: startOfDay(now), lte: endOfDay(addDays(now, RENEW_DAYS)) },
        },
        select: {
          id: true,
          memberID: true,
          registredDate: true,
          leaveDate: true,
          serviceName: true,
          price: { select: { name: true } },
          members: { select: { firstName: true, lastName: true } },
        },
      }),
      this.stock.overview(organizationId).catch(() => null),
      this.prisma.caisseSession.findMany({ where: { closedAt: null, date: { lt: dbDay(day) } }, select: { date: true } }),
      this.prisma.deskTask.findMany({ where: { day: dbDay(day) } }),
    ]);

    const fullName = (m: { firstName: string | null; lastName: string | null } | null) =>
      [m?.firstName, m?.lastName].filter(Boolean).join(' ').trim();
    const visitDays = await visitDaysByMember(
      this.prisma,
      journals.map((j) => j.memberID).filter((id): id is string => !!id),
    );
    // A newer abonnement for the same member = already renewed
    const newer = abos.length
      ? await this.prisma.abonnement.findMany({
          where: { memberID: { in: abos.map((a) => a.memberID) }, hiddenAt: null, isReservation: false },
          select: { memberID: true, registredDate: true },
        })
      : [];
    const renewed = (a: (typeof abos)[number]) =>
      newer.some((n) => n.memberID === a.memberID && n.registredDate > a.registredDate);

    return {
      day,
      tasks: buildDeskTasks({
        day,
        visits: journals.map((j) => ({
          id: j.id,
          memberId: j.memberID,
          name: fullName(j.members) || j.guestName?.trim() || 'Visiteur',
          isPayed: j.isPayed,
          isReservation: j.isReservation,
          leaveTime: j.leaveTime,
          payedAmount: j.payedAmount,
          visitNumber: j.memberID ? visitNumberAt(visitDays.get(j.memberID), now) : 0,
        })),
        giftedMemberIds: gifts.map((g) => g.memberId!),
        abos: abos
          .filter((a) => !renewed(a))
          .map((a) => ({
            id: a.id,
            memberId: a.memberID,
            name: fullName(a.members) || 'Client',
            formula: a.serviceName || a.price?.name || null,
            leaveDay: localDayKey(a.leaveDate!),
          })),
        stock,
        unclosedDays: unclosed.map((s) => localDayKey(fromDbDay(s.date))),
        saved,
      }),
    };
  }

  /** Tick or untick one job of today; who + when are kept for the Directeur. */
  async tick(userId: string | undefined, body: { key?: string; label?: string; done?: boolean; auto?: boolean }) {
    const key = body.key?.trim();
    const label = body.label?.trim();
    if (!key || !label) throw new BadRequestException('key et label requis');
    const user = userId
      ? await this.prisma.user.findUnique({ where: { id: userId }, select: { fullname: true, email: true } })
      : null;
    const done = body.done !== false;
    const state = {
      doneAt: done ? new Date() : null,
      doneById: done ? userId ?? null : null,
      doneBy: done ? user?.fullname || user?.email || null : null,
      auto: done && !!body.auto,
    };
    const day = dbDay(localDayKey(new Date()));
    return this.prisma.deskTask.upsert({
      where: { day_key: { day, key } },
      create: { day, key, label: label.slice(0, 160), ...state },
      update: state,
    });
  }

  /** A task the Directeur (Claude) writes for the desk, for today unless a day is given. */
  async addFromDirector(labels: string[], day?: string) {
    const clean = labels.map((l) => l.trim().slice(0, 160)).filter(Boolean);
    if (!clean.length) return { count: 0 };
    return this.prisma.deskTask.createMany({
      data: clean.map((label) => ({ day: dbDay(day || localDayKey(new Date())), key: `boss:${randomUUID()}`, label, source: 'CLAUDE' })),
    });
  }
}
