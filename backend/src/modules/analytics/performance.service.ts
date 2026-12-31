import {
  HouseRulesSettings,
  houseRulesReaders,
  houseRulesSettings,
  updateHouseRules,
} from '../mobile/house-rules';
import { popupSettings, updatePopupSettings } from '../mobile/popup-settings';
import { BadRequestException, Injectable } from '@nestjs/common';
import { orderUnitPrice } from '../product/order-price';
import { PrismaService } from 'database/prisma.service';
import {
  addDays,
  differenceInCalendarDays,
  endOfDay,
  endOfMonth,
  format,
  getDaysInMonth,
  startOfDay,
  startOfMonth,
  subDays,
  subMonths,
} from 'date-fns';
import { fr } from 'date-fns/locale';
import { MemberService } from '../member/member.service';
import { ExpensesService } from '../expense/expense.service';
import { abonnementPaymentsInRange } from '../abonnement/abonnement-revenue';
import { expenseAmount, expensesInPeriod } from '../expense/expense-amount';
import { dbDay, fromDbDay, localDayKey } from '../../../common/parse-local-day';
import { round1, visitEnd } from './traffic';
import { openHoursForDay, paidJournalsIn, visitsIn } from './money-rules';
import { computeOffers } from './offers';
import { isClosed, loadCalendar } from './calendar';
import { abonnementMonth, computeMonthForecast, loadAbonnements } from './month-data';
import { expectedShare } from '../../business-manager-core';

const HOUR_MS = 3_600_000;
const WEEKDAYS = [
  'dimanche',
  'lundi',
  'mardi',
  'mercredi',
  'jeudi',
  'vendredi',
  'samedi',
];

export type PerformanceSettings = {
  facilityId: string;
  openHour: number;
  closeHour: number;
  alwaysOpen: boolean;
  regularVisitsPerWeek: number;
  inactiveAlertDays: number;
  googleReviewUrl: string | null;
  reviewAfterVisits: number;
  referralPoints: number;
};

export type InsightSeverity =
  | 'critical'
  | 'warning'
  | 'opportunity'
  | 'info'
  | 'success';

export type Insight = {
  id: string;
  severity: InsightSeverity;
  title: string;
  detail: string;
  cta?: { label: string; href?: string; action?: 'target' };
  items?: Array<{ label: string; detail?: string; href?: string }>;
};

const SEVERITY_ORDER: Record<InsightSeverity, number> = {
  critical: 0,
  warning: 1,
  opportunity: 2,
  info: 3,
  success: 4,
};

function pct(part: number, total: number) {
  return total > 0 ? round1((part / total) * 100) : null;
}

function money(n: number) {
  return `${Math.round(n).toLocaleString('fr-FR')} DT`;
}

function memberLabel(m?: {
  firstName?: string | null;
  lastName?: string | null;
} | null) {
  return [m?.firstName, m?.lastName].filter(Boolean).join(' ') || 'Client';
}

function hourLabel(h: number) {
  return `${((h % 24) + 24) % 24}h`;
}

@Injectable()
export class PerformanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly members: MemberService,
    private readonly expenses: ExpensesService,
  ) {}

  /** Revenue needed this month to pay every charge and the daily spending. */
  private async breakEven(
    year: number,
    month: number,
    revenue: number,
    elapsedDays: number,
    daysInMonth: number,
    remainingDays: number,
    avgTicket: number | null,
    projected: number | null,
  ) {
    const [m, perDay] = await Promise.all([
      this.expenses.monthOverview(year, month),
      this.expenses.dailyAverage(28),
    ]);
    // Every expense counts in the month it is for (« pour quel mois »), not the day it is paid
    const fixed = m.totals.chargesPaid + m.totals.chargesRemaining;
    // Daily purchases still to come = the average day of the last 4 weeks, not the first days × 30
    const dailyProjected =
      remainingDays > 0 && elapsedDays < daysInMonth
        ? m.totals.daily + perDay * remainingDays
        : m.totals.daily;
    const total = round1(fixed + dailyProjected);
    const remaining = round1(Math.max(0, total - revenue));
    const neededPerDay = remainingDays > 0 ? round1(remaining / remainingDays) : null;
    return {
      hasCharges: m.recurring.length > 0 || m.oneOff.length > 0,
      fixed: round1(fixed),
      fixedRemaining: round1(m.totals.chargesRemaining),
      dailyProjected: round1(dailyProjected),
      dailyPerDay: perDay,
      paidForOtherMonths: m.totals.paidForOtherMonths,
      total,
      covered: round1(Math.min(revenue, total)),
      coveredPct: total > 0 ? round1(Math.min(100, (revenue / total) * 100)) : null,
      remaining,
      reached: total > 0 && revenue >= total,
      neededPerDay,
      visitsPerDay:
        neededPerDay != null && avgTicket && avgTicket > 0
          ? Math.ceil(neededPerDay / avgTicket)
          : null,
      projectedProfit: projected != null ? round1(projected - total) : null,
    };
  }

  /** The facility the admin works on (explicit id, else the one with the most spaces). */
  private async facility(facilityId?: string) {
    if (facilityId) {
      const f = await this.prisma.facility.findUnique({
        where: { id: facilityId },
      });
      if (f) return f;
    }
    const all = await this.prisma.facility.findMany({
      include: { _count: { select: { spaces: true } } },
      orderBy: { createdAt: 'asc' },
    });
    if (!all.length) throw new BadRequestException('Aucun espace configuré');
    return all.reduce((best, f) =>
      f._count.spaces > best._count.spaces ? f : best,
    );
  }

  async houseRules(facilityId?: string) {
    const f = await this.facility(facilityId);
    return houseRulesSettings(this.prisma, f.id);
  }

  async updateHouseRules(
    facilityId: string | undefined,
    body: Partial<Omit<HouseRulesSettings, 'facilityId' | 'version'>>,
  ) {
    const f = await this.facility(facilityId);
    return updateHouseRules(this.prisma, f.id, body);
  }

  async popupSettings(facilityId?: string) {
    const f = await this.facility(facilityId);
    return popupSettings(this.prisma, f.id);
  }

  async updatePopupSettings(facilityId: string | undefined, body: unknown) {
    const f = await this.facility(facilityId);
    return updatePopupSettings(this.prisma, f.id, body);
  }

  async houseRulesReaders(
    facilityId: string | undefined,
    page: number,
    filter: 'all' | 'read' | 'unread',
  ) {
    const f = await this.facility(facilityId);
    return houseRulesReaders(this.prisma, f.id, page, filter);
  }

  async settings(facilityId?: string): Promise<PerformanceSettings> {
    const f = await this.facility(facilityId);
    return {
      facilityId: f.id,
      openHour: f.openHour,
      closeHour: f.closeHour,
      alwaysOpen: f.alwaysOpen,
      regularVisitsPerWeek: f.regularVisitsPerWeek,
      inactiveAlertDays: f.inactiveAlertDays,
      googleReviewUrl: f.googleReviewUrl,
      reviewAfterVisits: f.reviewAfterVisits,
      referralPoints: f.referralPoints,
    };
  }

  async updateSettings(
    facilityId: string | undefined,
    body: Partial<Omit<PerformanceSettings, 'facilityId'>>,
  ) {
    const f = await this.facility(facilityId);
    const data: Partial<Omit<PerformanceSettings, 'facilityId'>> = {};
    const int = (v: unknown, min: number, max: number) => {
      const n = Math.round(Number(v));
      if (!Number.isFinite(n) || n < min || n > max) {
        throw new BadRequestException(`Valeur hors limites (${min}–${max})`);
      }
      return n;
    };
    if (body.openHour != null) data.openHour = int(body.openHour, 0, 23);
    if (body.closeHour != null) data.closeHour = int(body.closeHour, 1, 30);
    if (body.alwaysOpen != null) data.alwaysOpen = !!body.alwaysOpen;
    if (body.regularVisitsPerWeek != null)
      data.regularVisitsPerWeek = int(body.regularVisitsPerWeek, 1, 7);
    if (body.inactiveAlertDays != null)
      data.inactiveAlertDays = int(body.inactiveAlertDays, 2, 60);
    if (body.reviewAfterVisits != null)
      data.reviewAfterVisits = int(body.reviewAfterVisits, 1, 100);
    if (body.referralPoints != null)
      data.referralPoints = int(body.referralPoints, 0, 10000);
    if (body.googleReviewUrl !== undefined) {
      const url = (body.googleReviewUrl || '').trim();
      if (url && (!/^https:\/\/\S+$/.test(url) || url.length > 500)) {
        throw new BadRequestException('Lien Google invalide (doit commencer par https://)');
      }
      data.googleReviewUrl = url || null;
    }
    const open = data.openHour ?? f.openHour;
    const close = data.closeHour ?? f.closeHour;
    if (close <= open) {
      throw new BadRequestException(
        "L'heure de fermeture doit suivre l'ouverture (25 = 1h du matin)",
      );
    }
    await this.prisma.facility.update({ where: { id: f.id }, data });
    return this.settings(f.id);
  }

  async targets(facilityId: string | undefined, year: number) {
    const f = await this.facility(facilityId);
    const rows = await this.prisma.monthlyTarget.findMany({
      where: { facilityId: f.id, year },
      orderBy: { month: 'asc' },
    });
    return { facilityId: f.id, year, targets: rows };
  }

  async setTarget(body: {
    facilityId?: string;
    year: number;
    month: number;
    revenue?: number | null;
    netRevenue?: number | null;
    occupancyPct?: number | null;
  }) {
    const f = await this.facility(body.facilityId);
    const year = Math.round(Number(body.year));
    const month = Math.round(Number(body.month));
    if (!year || month < 1 || month > 12) {
      throw new BadRequestException('Mois invalide');
    }
    const revenue = Number(body.revenue ?? 0);
    const key = { facilityId: f.id, year, month };
    if (!(revenue > 0)) {
      await this.prisma.monthlyTarget.deleteMany({ where: key });
      return null;
    }
    const occ = body.occupancyPct == null ? null : Number(body.occupancyPct);
    const occupancyPct =
      occ != null && Number.isFinite(occ) && occ > 0 ? Math.min(100, occ) : null;
    const net = body.netRevenue == null || body.netRevenue === ('' as unknown) ? null : Number(body.netRevenue);
    // A net goal can be negative (a month planned at a loss) but must be a number
    const netRevenue = net != null && Number.isFinite(net) ? round1(net) : null;
    return this.prisma.monthlyTarget.upsert({
      where: { facilityId_year_month: key },
      create: { ...key, revenue, netRevenue, occupancyPct },
      update: { revenue, netRevenue, occupancyPct },
    });
  }

  /** This month's target, else the latest earlier one (carried over). */
  private async targetFor(facilityId: string, year: number, month: number) {
    const own = await this.prisma.monthlyTarget.findUnique({
      where: { facilityId_year_month: { facilityId, year, month } },
    });
    if (own) return { ...own, inherited: false };
    const prev = await this.prisma.monthlyTarget.findFirst({
      where: {
        facilityId,
        OR: [{ year: { lt: year } }, { year, month: { lt: month } }],
      },
      orderBy: [{ year: 'desc' }, { month: 'desc' }],
    });
    return prev ? { ...prev, inherited: true } : null;
  }

  /** Bookable places: active non-overflow seats, or the declared capacity of seatless spaces. */
  private async capacity(facilityId: string) {
    const spaces = await this.prisma.space.findMany({
      where: { facilityId },
      select: {
        capacityNormal: true,
        seats: { where: { isActive: true, isOverflow: false }, select: { id: true } },
      },
    });
    return spaces.reduce(
      (n, s) => n + (s.seats.length || Math.max(0, s.capacityNormal)),
      0,
    );
  }

  private async periodMetrics(
    s: PerformanceSettings,
    seats: number,
    start: Date,
    end: Date,
    now: Date,
    /** Days labelled « Fermé »: not counted in the average of their weekday */
    isClosedDay: (key: string) => boolean = () => false,
  ) {
    const [journals, aboPayments, dailyProducts, dailyExpenses, visits, eventRegs] =
      await Promise.all([
        this.prisma.journal.findMany({
          where: paidJournalsIn(start, end),
          select: { registredTime: true, payedAmount: true },
        }),
        this.prisma.abonnementPayment.findMany({
          where: abonnementPaymentsInRange(start, end),
          select: { paidAt: true, amount: true },
        }),
        this.prisma.dailyProduct.findMany({
          where: {
            date: { gte: start, lte: end },
            status: { notIn: ['PENDING', 'CANCELLED'] },
          },
          select: {
            date: true,
            quantite: true,
            unitPrice: true,
            product: { select: { sellingPrice: true } },
          },
        }),
        // « Pour quel mois »: rows paid before or after the period can count in it
        this.prisma.dailyExpense.findMany({
          where: { OR: [{ date: { gte: start, lte: end } }, { forMonth: { not: null } }, { spreadMonths: { gt: 1 } }] },
          select: { amount: true, date: true, createdAt: true, forMonth: true, spreadMonths: true, expense: { select: { amount: true } } },
        }),
        this.prisma.journal.findMany({
          where: visitsIn(start, end),
          select: {
            registredTime: true,
            leaveTime: true,
            memberID: true,
            isPayed: true,
            payedAmount: true,
          },
        }),
        this.prisma.eventRegistration.findMany({
          where: { paidAt: { gte: start, lte: end } },
          select: { paidAmount: true },
        }),
      ]);

    // Daily money = passes + café. Abonnements are never judged by the day they are paid.
    const passesByDay = new Map<string, number>();
    const productsByDay = new Map<string, number>();
    const addDay = (map: Map<string, number>, d: Date | null, amount: number) => {
      if (!d) return;
      const k = localDayKey(d);
      map.set(k, (map.get(k) || 0) + amount);
    };

    let journalRevenue = 0;
    for (const j of journals) {
      journalRevenue += j.payedAmount || 0;
      addDay(passesByDay, j.registredTime, j.payedAmount || 0);
    }
    let abonnements = 0;
    for (const p of aboPayments) abonnements += p.amount;
    let products = 0;
    for (const dp of dailyProducts) {
      const v = orderUnitPrice(dp) * dp.quantite;
      products += v;
      addDay(productsByDay, dp.date, v);
    }
    const expenses = expensesInPeriod(dailyExpenses, start, end);
    // Paid event places count as revenue, kept apart from the passes + café curve
    const events = eventRegs.reduce((a, r) => a + (r.paidAmount ?? 0), 0);
    const revenue = journalRevenue + abonnements + products + events;

    const observed = new Map<string, { first: number; last: number }>();
    const visitsByDay = new Map<string, number>();
    const usedByDay = new Map<string, number>();
    let seatHoursUsed = 0;
    let closedMinutes = 0;
    let closedCount = 0;
    const visitorKeys = new Set<string>();
    let anonymous = 0;
    let paidVisits = 0;
    for (const v of visits) {
      const dayStart = startOfDay(v.registredTime).getTime();
      const vEnd = Math.min(visitEnd(v, now).getTime(), end.getTime(), now.getTime());
      const hours = Math.max(0, Math.min(24, (vEnd - v.registredTime.getTime()) / HOUR_MS));
      seatHoursUsed += hours;
      if (v.leaveTime) {
        closedMinutes += hours * 60;
        closedCount += 1;
      }
      const k = localDayKey(v.registredTime);
      visitsByDay.set(k, (visitsByDay.get(k) || 0) + 1);
      usedByDay.set(k, (usedByDay.get(k) || 0) + hours);
      const first = (v.registredTime.getTime() - dayStart) / HOUR_MS;
      const last = (vEnd - dayStart) / HOUR_MS;
      const o = observed.get(k);
      if (!o) observed.set(k, { first: Math.floor(first), last: Math.ceil(last) });
      else {
        o.first = Math.min(o.first, Math.floor(first));
        o.last = Math.max(o.last, Math.ceil(last));
      }
      if (v.memberID) visitorKeys.add(v.memberID);
      else anonymous += 1;
      if (v.isPayed && (v.payedAmount || 0) > 0) paidVisits += 1;
    }

    const lastDay = end < now ? end : now;
    let openHoursTotal = 0;
    let days = 0;
    const weekdays = Array.from({ length: 7 }, (_, weekday) => ({
      weekday,
      occurrences: 0,
      closedDays: 0,
      passes: 0,
      products: 0,
      visits: 0,
      seatHoursUsed: 0,
      openHours: 0,
    }));
    for (let d = startOfDay(start); d <= lastDay; d = addDays(d, 1)) {
      const k = localDayKey(d);
      let h = openHoursForDay(s, observed.get(k));
      if (k === localDayKey(now)) {
        const sinceOpen = (now.getTime() - d.getTime()) / HOUR_MS - (s.alwaysOpen ? 0 : s.openHour);
        h = Math.max(0, Math.min(h, sinceOpen));
      }
      openHoursTotal += h;
      days += 1;
      const w = weekdays[d.getDay()];
      if (isClosedDay(k) && !visitsByDay.get(k)) {
        w.closedDays += 1;
        continue;
      }
      w.occurrences += 1;
      w.passes += passesByDay.get(k) || 0;
      w.products += productsByDay.get(k) || 0;
      w.visits += visitsByDay.get(k) || 0;
      w.seatHoursUsed += usedByDay.get(k) || 0;
      w.openHours += h;
    }

    const capacityHours = seats * openHoursTotal;
    return {
      revenue: round1(revenue),
      revenueJournal: round1(journalRevenue),
      revenueAbonnements: round1(abonnements),
      revenueProducts: round1(products),
      revenueEvents: round1(events),
      /** Passes + café: the money that follows the days */
      revenueVariable: round1(journalRevenue + products),
      expenses: round1(expenses),
      net: round1(revenue - expenses),
      marginPct: pct(revenue - expenses, revenue),
      recurringSharePct: pct(abonnements, revenue),
      days,
      revenuePerDay: days ? round1(revenue / days) : 0,
      revenuePerSeatDay: seats && days ? round1(revenue / (seats * days)) : null,
      visits: visits.length,
      uniqueVisitors: visitorKeys.size + anonymous,
      avgVisitsPerDay: days ? round1(visits.length / days) : 0,
      avgDurationMin: closedCount ? Math.round(closedMinutes / closedCount) : null,
      avgTicket: paidVisits ? round1(journalRevenue / paidVisits) : null,
      seatHoursUsed: round1(seatHoursUsed),
      capacityHours: round1(capacityHours),
      occupancyPct:
        capacityHours > 0
          ? Math.min(100, round1((seatHoursUsed / capacityHours) * 100))
          : null,
      weekdays: weekdays.map((w) => ({
        weekday: w.weekday,
        occurrences: w.occurrences,
        closedDays: w.closedDays,
        /** Passes + café per day (no abonnements) */
        avgRevenue: w.occurrences ? round1((w.passes + w.products) / w.occurrences) : 0,
        avgPasses: w.occurrences ? round1(w.passes / w.occurrences) : 0,
        avgProducts: w.occurrences ? round1(w.products / w.occurrences) : 0,
        avgVisits: w.occurrences ? round1(w.visits / w.occurrences) : 0,
        occupancyPct:
          seats && w.openHours > 0
            ? Math.min(100, round1((w.seatHoursUsed / (seats * w.openHours)) * 100))
            : null,
      })),
    };
  }

  private delta(cur: number | null, prev: number | null) {
    if (cur == null || prev == null) return null;
    if (prev === 0) return cur === 0 ? 0 : null;
    return round1(((cur - prev) / Math.abs(prev)) * 100);
  }

  async overview(opts: { facilityId?: string; year?: number; month?: number }) {
    const now = new Date();
    const year = opts.year || now.getFullYear();
    const month = opts.month || now.getMonth() + 1;
    const s = await this.settings(opts.facilityId);
    const seats = await this.capacity(s.facilityId);

    const start = startOfMonth(new Date(year, month - 1, 1));
    const monthEnd = endOfMonth(start);
    const isCurrent = now >= start && now <= monthEnd;
    const isFuture = start > now;
    const cutoff = isCurrent ? now : monthEnd;
    const daysInMonth = getDaysInMonth(start);

    const prevStart = startOfMonth(subMonths(start, 1));
    const prevMonthEnd = endOfMonth(prevStart);
    // Passes, café and visits follow the weekday (Sunday ≠ Thursday):
    // - month in progress → the same weekdays 4 weeks earlier (1–2 Nov ↔ 4–5 Oct)
    // - finished month → the previous month replayed on this month's calendar
    const cmpFrom = isCurrent ? subDays(start, 28) : prevStart;
    const cmpTo = isCurrent ? subDays(cutoff, 28) : prevMonthEnd;
    // Abonnements don't follow the weekday: same point of the previous month
    const aboPrevTo = isCurrent
      ? new Date(Math.min(subMonths(cutoff, 1).getTime(), prevMonthEnd.getTime()))
      : prevMonthEnd;

    const calendar = await loadCalendar(this.prisma, s.facilityId).catch(() => []);
    const closed = (key: string) => isClosed(calendar, key);
    const [current, previous, aboPrev, target, abos, forecast] = await Promise.all([
      isFuture ? null : this.periodMetrics(s, seats, start, cutoff, now, closed),
      this.periodMetrics(s, seats, cmpFrom, cmpTo, now, closed),
      this.prisma.abonnementPayment.aggregate({
        where: abonnementPaymentsInRange(prevStart, aboPrevTo),
        _sum: { amount: true },
      }),
      this.targetFor(s.facilityId, year, month),
      loadAbonnements(this.prisma),
      isCurrent ? computeMonthForecast(this.prisma, s.facilityId, year, month, now).catch(() => null) : null,
    ]);

    // Comparable previous figures
    const counts = new Array(7).fill(0);
    for (let d = start; d <= monthEnd; d = addDays(d, 1)) counts[d.getDay()] += 1;
    const replay = (pick: (w: (typeof previous.weekdays)[number]) => number) =>
      round1(previous.weekdays.reduce((a, w) => a + (pick(w) * counts[w.weekday] * w.occurrences) / (w.occurrences + w.closedDays || 1), 0));
    const cmpPasses = isCurrent ? previous.revenueJournal : replay((w) => w.avgPasses);
    const cmpProducts = isCurrent ? previous.revenueProducts : replay((w) => w.avgProducts);
    const cmpVisits = isCurrent ? previous.visits : replay((w) => w.avgVisits);
    const cmpAbonnements = round1(aboPrev._sum.amount ?? 0);
    const cmpRevenue = round1(cmpPasses + cmpProducts + cmpAbonnements + previous.revenueEvents);

    const openSpan = s.alwaysOpen ? 24 : Math.max(1, s.closeHour - s.openHour);
    const todayDone = isCurrent
      ? Math.max(0, Math.min(1, ((now.getTime() - startOfDay(now).getTime()) / HOUR_MS - (s.alwaysOpen ? 0 : s.openHour)) / openSpan))
      : 1;
    const elapsedDays = isFuture
      ? 0
      : isCurrent
        ? now.getDate() - 1 + todayDone
        : daysInMonth;
    // Share of the month expected by now, weighted by weekday (a Sunday weighs more than a Thursday)
    const weekdayShare = isCurrent && forecast ? expectedShare(forecast.days, localDayKey(now), todayDone) : null;
    const elapsedFraction = weekdayShare ?? elapsedDays / daysInMonth;
    const revenue = current?.revenue ?? 0;
    // Fin de mois prévue = the prévu fixed on the 1st (never below what is already in)
    const projected = isFuture
      ? null
      : !isCurrent
        ? revenue
        : forecast
          ? round1(Math.max(revenue, forecast.projectedAll.fixed))
          : elapsedDays > 0.5
            ? round1((revenue / elapsedDays) * daysInMonth)
            : null;
    // « Si ça continue »: the gap so far also moves the days left (moves every evening, ±30 % max)
    const projectedPace = forecast && isCurrent ? round1(Math.max(revenue, forecast.projectedAll.pace)) : null;
    const remainingDays = isCurrent ? daysInMonth - now.getDate() + 1 : 0;

    const breakEven = await this.breakEven(
      year,
      month,
      revenue,
      elapsedDays,
      daysInMonth,
      remainingDays,
      current?.avgTicket ?? previous.avgTicket,
      projected,
    );
    // Net goal: the revenue it takes (goal + the month's expenses) paced by
    // weekday, minus what was already spent
    const netGoal = target?.netRevenue ?? null;
    const netNow = current?.net ?? 0;
    const spent = current?.expenses ?? 0;
    const netBlock =
      target && netGoal != null
        ? (() => {
            const needCa = netGoal + breakEven.total;
            const expectedByNow = round1(needCa * elapsedFraction - spent);
            const projectedNet = projected != null ? round1(projected - breakEven.total) : null;
            const left = round1(Math.max(0, needCa - revenue));
            return {
              revenue: netGoal,
              now: round1(netNow),
              expensesExpected: breakEven.total,
              progressPct: netGoal > 0 ? round1((netNow / netGoal) * 100) : null,
              expectedByNow,
              expectedPct: netGoal > 0 ? round1((expectedByNow / netGoal) * 100) : null,
              gap: round1(netNow - expectedByNow),
              projected: projectedNet,
              projectedPct: projectedNet != null && netGoal > 0 ? round1((projectedNet / netGoal) * 100) : null,
              /** Revenue still to collect to reach the net goal */
              remaining: left,
              neededPerDay: remainingDays > 0 ? round1(left / remainingDays) : null,
            };
          })()
        : null;

    const targetBlock = target
      ? {
          revenue: target.revenue,
          occupancyPct: target.occupancyPct,
          inherited: target.inherited,
          fromMonth: target.inherited ? { year: target.year, month: target.month } : null,
          progressPct: round1((revenue / target.revenue) * 100),
          expectedPct: round1(elapsedFraction * 100),
          expectedByNow: round1(target.revenue * elapsedFraction),
          gap: round1(revenue - target.revenue * elapsedFraction),
          remaining: round1(Math.max(0, target.revenue - revenue)),
          neededPerDay:
            remainingDays > 0
              ? round1(Math.max(0, target.revenue - revenue) / remainingDays)
              : null,
          projectedPct:
            projected != null ? round1((projected / target.revenue) * 100) : null,
          pacedByWeekday: weekdayShare != null,
          net: netBlock,
        }
      : null;

    const deltas = current
      ? {
          revenue: this.delta(current.revenue, cmpRevenue),
          passes: this.delta(current.revenueJournal, cmpPasses),
          products: this.delta(current.revenueProducts, cmpProducts),
          abonnements: this.delta(current.revenueAbonnements, cmpAbonnements),
          net: this.delta(current.net, round1(cmpRevenue - previous.expenses)),
          visits: this.delta(current.visits, cmpVisits),
          occupancyPct:
            current.occupancyPct != null && previous.occupancyPct != null
              ? round1(current.occupancyPct - previous.occupancyPct)
              : null,
          revenuePerSeatDay: this.delta(current.revenuePerSeatDay, previous.revenuePerSeatDay),
          recurringSharePct:
            current.recurringSharePct != null && cmpRevenue > 0
              ? round1(current.recurringSharePct - (cmpAbonnements / cmpRevenue) * 100)
              : null,
          avgTicket: this.delta(current.avgTicket, previous.avgTicket),
          marginPct:
            current.marginPct != null && previous.marginPct != null
              ? round1(current.marginPct - previous.marginPct)
              : null,
          /** Finished month: raw change, before the calendar adjustment */
          revenueRaw: isCurrent ? null : this.delta(current.revenue, previous.revenue),
        }
      : null;

    // Last 7 days vs the 7 before: same weekdays by construction (passes + café)
    const weekEnd = now;
    const weekStart = startOfDay(subDays(now, 6));
    const [week, prevWeek] = await Promise.all([
      this.periodMetrics(s, seats, weekStart, weekEnd, now),
      this.periodMetrics(
        s,
        seats,
        subDays(weekStart, 7),
        new Date(weekEnd.getTime() - 7 * 86_400_000),
        now,
      ),
    ]);

    const ranked = (current?.weekdays ?? [])
      .filter((w) => w.occurrences > 0)
      .sort((a, b) => b.avgRevenue - a.avgRevenue);

    return {
      settings: s,
      seats,
      period: {
        year,
        month,
        from: start.toISOString(),
        to: cutoff.toISOString(),
        daysInMonth,
        elapsedDays: round1(elapsedDays),
        remainingDays,
        isCurrent,
        isFuture,
        comparedTo: {
          from: cmpFrom.toISOString(),
          to: cmpTo.toISOString(),
          likeForLike: isCurrent,
          /** SAME_WEEKDAYS: 4 weeks earlier · CALENDAR_EQUAL: previous month replayed on this calendar */
          mode: isCurrent ? 'SAME_WEEKDAYS' : 'CALENDAR_EQUAL',
          abonnementsFrom: prevStart.toISOString(),
          abonnementsTo: aboPrevTo.toISOString(),
        },
      },
      current,
      previous,
      /** The figures each delta is computed against */
      comparable: {
        revenue: cmpRevenue,
        passes: cmpPasses,
        products: cmpProducts,
        abonnements: cmpAbonnements,
        visits: cmpVisits,
        revenueRaw: isCurrent ? null : previous.revenue,
      },
      deltas,
      projected,
      projectedPace,
      projection: forecast && isCurrent
        ? {
            method: 'WEEKDAYS' as const,
            variable: forecast.toDate?.projectedVariable ?? forecast.expected.variable,
            subscriptions: forecast.toDate?.projectedSubscriptions ?? forecast.expected.subscriptions,
          }
        : null,
      target: targetBlock,
      breakEven,
      abonnements: isFuture ? null : await abonnementMonth(this.prisma, abos, year, month, now),
      bestWeekday: ranked[0]?.weekday ?? null,
      worstWeekday: ranked.length > 1 ? ranked[ranked.length - 1].weekday : null,
      week: {
        revenue: week.revenueVariable,
        visits: week.visits,
        occupancyPct: week.occupancyPct,
        revenueDelta: this.delta(week.revenueVariable, prevWeek.revenueVariable),
        visitsDelta: this.delta(week.visits, prevWeek.visits),
        bestWeekday:
          [...week.weekdays].sort((a, b) => b.avgRevenue - a.avgRevenue)[0]
            ?.weekday ?? null,
      },
    };
  }

  async insights(facilityId?: string) {
    const now = new Date();
    const today = startOfDay(now);
    const s = await this.settings(facilityId);
    const seats = await this.capacity(s.facilityId);
    const out: Insight[] = [];

    await Promise.all([
      this.abonnementInsights(out, today, now),
      this.unpaidInsight(out, today),
      this.conversionInsight(out),
      this.inactiveRegularsInsight(out, s, today),
      this.slotInsights(out, s, seats, today, now),
      this.monthInsights(out, s, seats, now),
      this.caisseInsights(out, today, now),
      this.stockInsight(out),
    ]);

    out.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
    return { generatedAt: now.toISOString(), insights: out };
  }

  private async abonnementInsights(out: Insight[], today: Date, now: Date) {
    const abos = await this.prisma.abonnement.findMany({
      where: {
        isReservation: false,
        leaveDate: { gte: subDays(today, 14) },
      },
      select: {
        id: true,
        memberID: true,
        registredDate: true,
        leaveDate: true,
        serviceName: true,
        price: { select: { name: true } },
        members: { select: { firstName: true, lastName: true, phone: true } },
      },
    });
    const latestEnd = new Map<string, number>();
    for (const a of abos) {
      const t = a.leaveDate!.getTime();
      if (t > (latestEnd.get(a.memberID) ?? 0)) latestEnd.set(a.memberID, t);
    }
    const isLatest = (a: (typeof abos)[number]) =>
      a.leaveDate!.getTime() === latestEnd.get(a.memberID);

    const expiring = abos
      .filter(
        (a) =>
          isLatest(a) &&
          a.registredDate <= now &&
          a.leaveDate! >= today &&
          a.leaveDate! <= endOfDay(addDays(today, 3)),
      )
      .sort((a, b) => a.leaveDate!.getTime() - b.leaveDate!.getTime());
    if (expiring.length) {
      out.push({
        id: 'abo-expiring',
        severity: 'warning',
        title: `${expiring.length} abonnement${expiring.length > 1 ? 's se terminent' : ' se termine'} d'ici 3 jours`,
        detail:
          'Proposez le renouvellement maintenant : un client relancé avant la fin renouvelle bien plus souvent.',
        cta: { label: 'Relancer', href: '/relances' },
        items: expiring.slice(0, 6).map((a) => {
          const d = differenceInCalendarDays(a.leaveDate!, today);
          return {
            label: memberLabel(a.members),
            detail: `${a.serviceName || a.price?.name || 'Abonnement'} · ${
              d === 0 ? "fin aujourd'hui" : d === 1 ? 'fin demain' : `fin ${format(a.leaveDate!, 'EEEE d', { locale: fr })}`
            }`,
            href: `/abonnements?memberId=${a.memberID}`,
          };
        }),
      });
    }

    const ended = abos
      .filter((a) => isLatest(a) && a.leaveDate! < today)
      .sort((a, b) => b.leaveDate!.getTime() - a.leaveDate!.getTime());
    if (ended.length) {
      out.push({
        id: 'abo-ended',
        severity: 'warning',
        title: `${ended.length} abonnement${ended.length > 1 ? 's terminés' : ' terminé'} sans renouvellement`,
        detail:
          'Terminés ces 14 derniers jours et pas encore renouvelés. Contactez-les avant qu\'ils prennent l\'habitude de ne plus venir.',
        cta: { label: 'Relancer', href: '/relances' },
        items: ended.slice(0, 6).map((a) => {
          const d = differenceInCalendarDays(today, a.leaveDate!);
          return {
            label: memberLabel(a.members),
            detail: `${a.serviceName || a.price?.name || 'Abonnement'} · terminé ${d === 1 ? 'hier' : `il y a ${d} jours`}${a.members?.phone ? ` · ${a.members.phone}` : ''}`,
            href: `/abonnements?memberId=${a.memberID}`,
          };
        }),
      });
    }
  }

  private async unpaidInsight(out: Insight[], today: Date) {
    const [{ members }, openVisits] = await Promise.all([
      this.members.listDebtors(),
      this.prisma.journal.findMany({
        where: { isPayed: false, leaveTime: null, registredTime: { gte: today } },
        select: { id: true },
      }),
    ]);
    const open = new Set(openVisits.map((v) => v.id));
    let total = 0;
    let oldest: Date | null = null;
    const rows: Array<{ id: string; name: string; amount: number }> = [];
    for (const m of members) {
      let owed = 0;
      for (const it of m.items) {
        if (it.settled) continue;
        if (it.source === 'VISIT' && it.journalId && open.has(it.journalId)) continue;
        owed += it.amount;
        const d = new Date(it.date);
        if (!oldest || d < oldest) oldest = d;
      }
      if (owed > 0.009) {
        total += owed;
        rows.push({
          id: m.memberId,
          name: [m.firstName, m.lastName].filter(Boolean).join(' ') || 'Client',
          amount: owed,
        });
      }
    }
    if (total <= 0.009) return;
    const oldestDays = oldest ? differenceInCalendarDays(today, oldest) : 0;
    rows.sort((a, b) => b.amount - a.amount);
    out.push({
      id: 'unpaid',
      severity: oldestDays > 7 || total > 200 ? 'critical' : 'warning',
      title: `${money(total)} à encaisser`,
      detail: `${rows.length} client${rows.length > 1 ? 's doivent' : ' doit'} de l'argent${
        oldestDays > 0 ? `, le plus ancien depuis ${oldestDays} jour${oldestDays > 1 ? 's' : ''}` : ''
      }. Récupérer cet argent est le gain le plus rapide.`,
      cta: { label: 'Voir les impayés', href: '/impayes' },
      items: rows.slice(0, 5).map((r) => ({
        label: r.name,
        detail: money(r.amount),
      })),
    });
  }

  /** Abonnement suggestions for the given members (Journal desk hint). */
  async offers(memberIds: string[]) {
    const map = await computeOffers(this.prisma, memberIds.slice(0, 300));
    return Object.fromEntries(map);
  }

  private async conversionInsight(out: Insight[]) {
    const offers = [...(await computeOffers(this.prisma, null)).values()].sort(
      (a, b) => b.projectedSpend - a.projectedSpend,
    );
    if (!offers.length) return;
    const people = await this.prisma.member.findMany({
      where: { id: { in: offers.map((o) => o.memberId) } },
      select: { id: true, firstName: true, lastName: true },
    });
    const name = new Map(people.map((p) => [p.id, memberLabel(p)]));
    out.push({
      id: 'convert',
      severity: 'opportunity',
      title: `${offers.length} client${offers.length > 1 ? 's paient' : ' paie'} presque un abonnement`,
      detail:
        "S'ils continuent comme ça, un abonnement leur coûterait autant (ou moins) que les passes. Proposez-le : c'est un revenu garanti pour vous.",
      cta: { label: 'Relancer', href: '/relances' },
      items: offers.slice(0, 6).map((o) => ({
        label: name.get(o.memberId) || 'Client',
        detail: `${o.observed} · ${o.headline}`,
        href: `/abonnements?new=1&memberId=${o.memberId}&priceId=${o.plan.id}`,
      })),
    });
  }

  private async inactiveRegularsInsight(
    out: Insight[],
    s: PerformanceSettings,
    today: Date,
  ) {
    const quietSince = subDays(today, s.inactiveAlertDays);
    const windowStart = subDays(quietSince, 28);
    const visits = await this.prisma.journal.findMany({
      where: {
        registredTime: { gte: windowStart },
        isReservation: false,
        memberID: { not: null },
      },
      select: {
        memberID: true,
        registredTime: true,
        members: { select: { firstName: true, lastName: true, phone: true } },
      },
    });
    const byMember = new Map<
      string,
      { name: string; phone?: string | null; days: Set<string>; last: Date; recent: boolean }
    >();
    for (const v of visits) {
      const id = v.memberID!;
      let row = byMember.get(id);
      if (!row) {
        row = { name: memberLabel(v.members), phone: v.members?.phone, days: new Set(), last: v.registredTime, recent: false };
        byMember.set(id, row);
      }
      if (v.registredTime >= quietSince) row.recent = true;
      else row.days.add(localDayKey(v.registredTime));
      if (v.registredTime > row.last) row.last = v.registredTime;
    }
    const minDays = Math.max(4, Math.round(s.regularVisitsPerWeek * 4 * 0.75));
    const lost = [...byMember.entries()]
      .filter(([, r]) => !r.recent && r.days.size >= minDays)
      .sort((a, b) => b[1].days.size - a[1].days.size);
    if (!lost.length) return;
    out.push({
      id: 'inactive-regulars',
      severity: 'warning',
      title: `${lost.length} habitué${lost.length > 1 ? 's ne sont plus venus' : " n'est plus venu"} depuis ${s.inactiveAlertDays} jours`,
      detail: `Ils venaient environ ${s.regularVisitsPerWeek} fois par semaine. Un message ou un appel suffit souvent à les faire revenir.`,
      cta: { label: 'Relancer', href: '/relances' },
      items: lost.slice(0, 6).map(([id, r]) => {
        const d = differenceInCalendarDays(today, r.last);
        return {
          label: r.name,
          detail: `${round1(r.days.size / 4)} visites/sem. · dernière il y a ${d} jours${r.phone ? ` · ${r.phone}` : ''}`,
          href: `/abonnements?memberId=${id}`,
        };
      }),
    });
  }

  /** Busy / empty weekday time slots over the last 8 weeks. */
  private async slotInsights(
    out: Insight[],
    s: PerformanceSettings,
    seats: number,
    today: Date,
    now: Date,
  ) {
    if (seats <= 0) return;
    const start = subDays(today, 56);
    const visits = await this.prisma.journal.findMany({
      where: { registredTime: { gte: start, lt: today }, isReservation: false },
      select: { registredTime: true, leaveTime: true },
    });
    if (visits.length < 20) return;
    const occurrences = Array(7).fill(0);
    for (let d = start; d < today; d = addDays(d, 1)) occurrences[d.getDay()] += 1;
    // present[weekday][hour] in seat-hours, hours 0..29 (24+ = after midnight)
    const present = Array.from({ length: 7 }, () => Array(30).fill(0));
    for (const v of visits) {
      const dayStart = startOfDay(v.registredTime).getTime();
      const from = v.registredTime.getTime();
      const to = Math.min(visitEnd(v, now).getTime(), dayStart + 30 * HOUR_MS);
      for (let h = 0; h < 30; h++) {
        const hs = dayStart + h * HOUR_MS;
        const overlap = Math.min(to, hs + HOUR_MS) - Math.max(from, hs);
        if (overlap > 0) present[v.registredTime.getDay()][h] += overlap / HOUR_MS;
      }
    }
    const occ = (w: number, h: number) =>
      occurrences[w] ? present[w][h] / occurrences[w] / seats : 0;

    type Slot = { weekday: number; from: number; to: number; pct: number };
    const busy: Slot[] = [];
    const quiet: Slot[] = [];
    const coreFrom = s.alwaysOpen ? 9 : Math.max(s.openHour, 9);
    const coreTo = s.alwaysOpen ? 20 : Math.min(s.closeHour, 20);
    for (let w = 0; w < 7; w++) {
      if (occurrences[w] < 3) continue;
      // saturated: consecutive hours >= 85 %
      let runStart = -1;
      let runSum = 0;
      for (let h = 0; h <= 30; h++) {
        const o = h < 30 ? occ(w, h) : 0;
        if (o >= 0.85) {
          if (runStart < 0) {
            runStart = h;
            runSum = 0;
          }
          runSum += o;
        } else if (runStart >= 0) {
          busy.push({ weekday: w, from: runStart, to: h, pct: Math.round((runSum / (h - runStart)) * 100) });
          runStart = -1;
        }
      }
      // quietest 3-hour block in core hours
      let best: Slot | null = null;
      for (let h = coreFrom; h + 3 <= coreTo; h++) {
        const avg = (occ(w, h) + occ(w, h + 1) + occ(w, h + 2)) / 3;
        if (!best || avg < best.pct / 100) {
          best = { weekday: w, from: h, to: h + 3, pct: Math.round(avg * 100) };
        }
      }
      if (best && best.pct < 20) quiet.push(best);
    }
    const slotLabel = (sl: Slot) =>
      `${WEEKDAYS[sl.weekday][0].toUpperCase()}${WEEKDAYS[sl.weekday].slice(1)} ${hourLabel(sl.from)}–${hourLabel(sl.to)}`;

    if (busy.length) {
      busy.sort((a, b) => b.pct - a.pct);
      out.push({
        id: 'slots-busy',
        severity: 'opportunity',
        title: `Créneau${busy.length > 1 ? 'x' : ''} presque plein${busy.length > 1 ? 's' : ''} : ${busy.slice(0, 2).map(slotLabel).join(', ')}`,
        detail:
          'Plus de 85 % des places occupées en moyenne (8 dernières semaines). Vous pouvez réserver ces heures aux abonnés, ouvrir des places en plus, ou augmenter le prix des passes sur ce créneau.',
        cta: { label: 'Gérer les tarifs', href: '/tarifs' },
        items: busy.slice(0, 5).map((sl) => ({ label: slotLabel(sl), detail: `${sl.pct} % occupé` })),
      });
    }
    if (quiet.length) {
      quiet.sort((a, b) => a.pct - b.pct);
      out.push({
        id: 'slots-quiet',
        severity: 'info',
        title: `Créneaux creux : ${quiet.slice(0, 2).map(slotLabel).join(', ')}`,
        detail:
          "Moins de 20 % des places occupées en journée. Créez un tarif « créneau » moins cher sur ces heures (Services → Créneau), organisez un atelier, ou louez la salle à un groupe.",
        cta: { label: 'Créer un tarif créneau', href: '/tarifs' },
        items: quiet.slice(0, 5).map((sl) => ({ label: slotLabel(sl), detail: `${sl.pct} % occupé` })),
      });
    }
  }

  private async monthInsights(
    out: Insight[],
    s: PerformanceSettings,
    seats: number,
    now: Date,
  ) {
    const start = startOfMonth(now);
    const m = await this.periodMetrics(s, seats, start, now, now);
    const target = await this.targetFor(s.facilityId, now.getFullYear(), now.getMonth() + 1);

    if (m.revenue > 0 && m.expenses > m.revenue) {
      out.push({
        id: 'expenses-over',
        severity: 'critical',
        title: 'Vous avez dépensé plus qu’encaissé ce mois-ci',
        detail: `${money(m.expenses)} de dépenses pour ${money(m.revenue)} encaissés. Vérifiez les grosses dépenses et ce qui reste à encaisser.`,
        cta: { label: 'Voir les dépenses', href: '/finance?tab=depenses' },
      });
    } else if (m.revenue > 0 && m.expenses / m.revenue > 0.5) {
      out.push({
        id: 'expenses-high',
        severity: 'warning',
        title: `Les dépenses font ${Math.round((m.expenses / m.revenue) * 100)} % de l’argent encaissé`,
        detail: `${money(m.expenses)} dépensés pour ${money(m.revenue)} encaissés ce mois-ci. Au-dessus de 50 %, la marge devient fragile.`,
        cta: { label: 'Voir les dépenses', href: '/finance?tab=depenses' },
      });
    }

    const charges = await this.expenses.monthOverview(now.getFullYear(), now.getMonth() + 1);
    if (!charges.recurring.length) {
      out.push({
        id: 'charges-missing',
        severity: 'info',
        title: 'Ajoutez vos charges mensuelles',
        detail:
          'Loyer, internet, électricité, salaires… Avec elles, la page calcule votre seuil de rentabilité : combien encaisser chaque jour pour ne pas perdre d\'argent.',
        cta: { label: 'Ajouter mes charges', href: '/finance?tab=depenses' },
      });
    }

    if (!target) {
      out.push({
        id: 'target-missing',
        severity: 'info',
        title: 'Fixez un objectif pour ce mois',
        detail:
          "Avec un objectif, la page vous dit chaque jour si vous êtes en avance ou en retard, et combien il faut encaisser par jour.",
        cta: { label: "Définir l'objectif", action: 'target' },
      });
      return;
    }
    const days = getDaysInMonth(now);
    const elapsed = now.getDate() - 1 + 0.5;
    const expected = target.revenue * (elapsed / days);
    const remainingDays = days - now.getDate() + 1;
    const needed = Math.max(0, target.revenue - m.revenue) / remainingDays;
    if (m.revenue >= target.revenue) {
      out.push({
        id: 'target-reached',
        severity: 'success',
        title: 'Objectif du mois atteint',
        detail: `${money(m.revenue)} encaissés pour un objectif de ${money(target.revenue)}. Bravo !`,
      });
    } else if (m.revenue < expected * 0.9) {
      out.push({
        id: 'target-behind',
        severity: 'warning',
        title: `En retard sur l'objectif : ${Math.round((m.revenue / target.revenue) * 100)} % atteint`,
        detail: `Il faudrait être à ${Math.round((elapsed / days) * 100)} % à cette date. Pour atteindre ${money(target.revenue)}, il faut encaisser ${money(needed)} par jour jusqu'à la fin du mois.`,
        cta: { label: "Voir l'objectif", action: 'target' },
      });
    } else {
      out.push({
        id: 'target-on-track',
        severity: 'success',
        title: `Objectif en bonne voie : ${Math.round((m.revenue / target.revenue) * 100)} % atteint`,
        detail: `Continuez à ${money(needed)} par jour pour atteindre ${money(target.revenue)}.`,
      });
    }
  }

  private async caisseInsights(out: Insight[], today: Date, now: Date) {
    const [unclosed, gaps] = await Promise.all([
      this.prisma.caisseSession.findMany({
        where: { closedAt: null, date: { lt: dbDay(today) } },
        orderBy: { date: 'desc' },
        take: 5,
        select: { date: true },
      }),
      this.prisma.caisseSession.findMany({
        where: { date: { gte: dbDay(startOfMonth(now)) }, difference: { not: null } },
        select: { date: true, difference: true },
      }),
    ]);
    if (unclosed.length) {
      const first = fromDbDay(unclosed[0].date);
      out.push({
        id: 'caisse-unclosed',
        severity: 'warning',
        title:
          unclosed.length > 1
            ? `${unclosed.length} caisses non clôturées`
            : `Caisse du ${format(first, 'EEEE d MMM', { locale: fr })} non clôturée`,
        detail:
          "Comptez les espèces et clôturez : vous saurez s'il manque de l'argent, et le reste part au coffre.",
        cta: {
          label: 'Clôturer',
          href: `/finance?tab=caisse&date=${localDayKey(first)}`,
        },
      });
    }
    const real = gaps.filter((g) => Math.abs(g.difference || 0) >= 1);
    if (real.length) {
      const sum = real.reduce((a, g) => a + (g.difference || 0), 0);
      out.push({
        id: 'caisse-gaps',
        severity: Math.abs(sum) >= 20 ? 'warning' : 'info',
        title: `${real.length} écart${real.length > 1 ? 's' : ''} de caisse ce mois-ci (${sum > 0 ? '+' : ''}${round1(sum)} DT)`,
        detail:
          'Un écart veut souvent dire une vente non saisie ou une erreur de monnaie. Vérifiez les jours concernés.',
        cta: { label: 'Voir la caisse', href: '/finance?tab=caisse' },
        items: real.slice(0, 5).map((g) => ({
          label: format(fromDbDay(g.date), 'EEEE d MMM', { locale: fr }),
          detail: `${(g.difference || 0) > 0 ? '+' : ''}${round1(g.difference || 0)} DT`,
        })),
      });
    }
  }

  private async stockInsight(out: Insight[]) {
    const low = await this.prisma.product.findMany({
      where: { stock: { lte: 5 } },
      orderBy: { stock: 'asc' },
      take: 8,
      select: { name: true, stock: true },
    });
    if (!low.length) return;
    const empty = low.filter((p) => p.stock <= 0).length;
    out.push({
      id: 'stock-low',
      severity: empty ? 'warning' : 'info',
      title: empty
        ? `${empty} produit${empty > 1 ? 's' : ''} en rupture`
        : `${low.length} produit${low.length > 1 ? 's' : ''} presque épuisé${low.length > 1 ? 's' : ''}`,
      detail: 'Réapprovisionnez avant de perdre des ventes.',
      cta: { label: 'Voir les produits', href: '/products' },
      items: low.map((p) => ({
        label: p.name,
        detail: p.stock <= 0 ? 'rupture' : `${p.stock} restant${p.stock > 1 ? 's' : ''}`,
      })),
    });
  }
}