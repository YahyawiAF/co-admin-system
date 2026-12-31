/**
 * The owner's calendar (Directeur › Mon contexte, and the labels put on a day in
 * Finance › Prévision: the same entries), and the copy of it each month's fixed
 * prévu uses.
 */
import { Prisma } from '@prisma/client';
import type { PrismaService } from 'database/prisma.service';
import { localDayKey } from '../../../common/parse-local-day';
import { CLOSED_TYPE, dayNumber, type CalendarEffect, type CalendarEntry } from '../../business-manager-core';

export const CALENDAR_KINDS = ['HOLIDAY', 'PERIOD', 'LOCAL_EVENT'];

/**
 * Labels of a day. Each one has its own tag, so each one learns its own effect:
 * « Révisions » (busy) and « Vacances » (calm) shared the tag `vacation` before.
 */
export const DAY_LABELS = [
  { code: 'HOLIDAY', label: 'Jour férié', kind: 'HOLIDAY', tag: null },
  { code: 'REVISION', label: 'Révisions', kind: 'PERIOD', tag: 'revision' },
  { code: 'EXAMS', label: 'Examens', kind: 'PERIOD', tag: 'exams' },
  { code: 'BREAK', label: 'Vacances', kind: 'PERIOD', tag: 'break' },
  { code: 'EVENT', label: 'Événement', kind: 'LOCAL_EVENT', tag: null },
  { code: 'CLOSED', label: 'Fermé', kind: 'PERIOD', tag: CLOSED_TYPE },
  { code: 'WEATHER', label: 'Météo', kind: 'PERIOD', tag: 'weather' },
  { code: 'OTHER', label: 'Autre', kind: 'PERIOD', tag: 'note' },
] as const;
export type DayLabelCode = (typeof DAY_LABELS)[number]['code'];

/** Notes only: they explain a day, the forecast never reads them. */
export const NOTE_TAGS = ['weather', 'note'];

export const CALENDAR_TYPE_LABEL: Record<string, string> = {
  holiday: 'Jours fériés',
  exams: 'Examens',
  revision: 'Révisions',
  break: 'Vacances',
  vacation: 'Vacances ou révisions (ancien)',
  ramadan: 'Ramadan',
  [CLOSED_TYPE]: 'Fermé',
};

type FactLike = { kind: string; tag: string | null; title: string; startDate: Date | null; endDate: Date | null };

const slug = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

const span = (f: FactLike) => {
  const start = localDayKey(f.startDate!);
  return { start, end: f.endDate && f.endDate > f.startDate! ? localDayKey(f.endDate) : start };
};

/** What the forecast learns under: null = nothing (a note). */
export function calendarType(f: Pick<FactLike, 'kind' | 'tag' | 'title'>): string | null {
  if (f.kind === 'HOLIDAY') return 'holiday';
  if (f.kind === 'LOCAL_EVENT') return `event:${slug(f.title)}`;
  if (f.tag && NOTE_TAGS.includes(f.tag)) return null;
  return f.tag && f.tag !== 'other' ? f.tag : `period:${slug(f.title)}`;
}

const PRIORITY: Record<string, number> = { HOLIDAY: 3, LOCAL_EVENT: 2, PERIOD: 1 };

/**
 * Entries the forecast uses. Public holidays share one learned effect; periods
 * are grouped by tag (exams, révisions, vacances, ramadan), other periods and
 * events by name so a yearly one learns from the last time.
 */
export function toCalendar(facts: FactLike[]): CalendarEntry[] {
  return facts.flatMap((f) => {
    const type = f.startDate ? calendarType(f) : null;
    if (!type) return [];
    return [{ type, label: f.title, ...span(f), priority: type === CLOSED_TYPE ? 4 : PRIORITY[f.kind] ?? 1 }];
  });
}

const factsOf = (prisma: PrismaService, facilityId: string) =>
  prisma.advisorFact.findMany({
    where: { facilityId, kind: { in: CALENDAR_KINDS }, startDate: { not: null } },
    select: { id: true, kind: true, tag: true, title: true, startDate: true, endDate: true },
  });

/** The calendar as it is now. */
export async function loadCalendar(prisma: PrismaService, facilityId: string): Promise<CalendarEntry[]> {
  return toCalendar(await factsOf(prisma, facilityId));
}

export const isClosed = (calendar: CalendarEntry[], key: string) =>
  calendar.some((c) => c.type === CLOSED_TYPE && c.start <= key && key <= c.end);

// ---------- the calendar of a fixed prévu ----------

const monthKeyOf = (d: Date) => localDayKey(d).slice(0, 7);

/**
 * To call before any change to the calendar. The first change of a month keeps a
 * copy of the calendar as it was; the next ones find it and leave it alone.
 */
export async function freezeCalendar(prisma: PrismaService, facilityId: string, now = new Date()) {
  const monthKey = monthKeyOf(now);
  const done = await prisma.forecastCalendar.findUnique({
    where: { facilityId_monthKey: { facilityId, monthKey } },
    select: { id: true },
  });
  if (done) return;
  const entries = await loadCalendar(prisma, facilityId);
  await prisma.forecastCalendar.createMany({
    data: [{ facilityId, monthKey, entries: entries as unknown as Prisma.InputJsonValue }],
    skipDuplicates: true,
  });
}

/**
 * The calendar a month's prévu uses. Month in progress or past: the first copy
 * taken since that month, else the calendar now (nothing changed since). A
 * future month is not fixed yet: always the calendar now.
 */
export async function loadForecastCalendar(prisma: PrismaService, facilityId: string, year: number, month: number, now = new Date()): Promise<CalendarEntry[]> {
  const monthKey = `${year}-${String(month).padStart(2, '0')}`;
  if (monthKey <= monthKeyOf(now)) {
    const kept = await prisma.forecastCalendar.findFirst({
      where: { facilityId, monthKey: { gte: monthKey } },
      orderBy: { monthKey: 'asc' },
      select: { entries: true },
    });
    if (kept) return kept.entries as unknown as CalendarEntry[];
  }
  return loadCalendar(prisma, facilityId);
}

// ---------- labels, for display ----------

/** Label of an entry. Old `vacation` entries mixed two things: the owner says which one from the day panel. */
export function labelOf(f: Pick<FactLike, 'kind' | 'tag' | 'title'>): { code: string; label: string } {
  const known = DAY_LABELS.find((l) => l.kind === f.kind && (l.kind !== 'PERIOD' || l.tag === f.tag));
  if (known) return { code: known.code, label: known.label };
  if (f.tag === 'vacation') return { code: 'TO_CHECK', label: 'Vacances ou révisions ?' };
  if (f.tag === 'ramadan') return { code: 'RAMADAN', label: 'Ramadan' };
  return { code: 'PERIOD', label: f.title };
}

export type DayLabel = {
  id: string;
  code: string;
  label: string;
  title: string;
  /** yyyy-MM-dd, both included */
  start: string;
  end: string;
  days: number;
  /** false = a note, or closed: the forecast learns nothing from it */
  learns: boolean;
  /** What this kind of day did before vs normal days (0.6 = 40 % less); null = not measured yet */
  effect: number | null;
};

/** Every label touching [from, to], the strongest first when a day has several. */
export async function liveLabels(
  prisma: PrismaService,
  facilityId: string,
  from: string,
  to: string,
  effects: Record<string, CalendarEffect & { measured?: number }> = {},
): Promise<DayLabel[]> {
  const rows = await factsOf(prisma, facilityId);
  const rank = (code: string) => ['CLOSED', 'HOLIDAY', 'EVENT'].indexOf(code) + 1 || (['WEATHER', 'OTHER'].includes(code) ? 9 : 5);
  return rows
    .map((f) => {
      const type = calendarType(f);
      const { start, end } = span(f);
      const e = type ? effects[type] : undefined;
      return {
        id: f.id,
        ...labelOf(f),
        title: f.title,
        start,
        end,
        days: dayNumber(end) - dayNumber(start) + 1,
        learns: !!type && type !== CLOSED_TYPE,
        effect: e ? e.measured ?? e.factor : null,
      };
    })
    .filter((l) => l.start <= to && l.end >= from)
    .sort((a, b) => rank(a.code) - rank(b.code) || a.days - b.days);
}
