import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from 'database/prisma.service';
import { localDayKey, parseLocalDay } from '../../../common/parse-local-day';
import { dayNumber } from '../../business-manager-core';
import { CALENDAR_KINDS, DAY_LABELS, calendarType, freezeCalendar, labelOf } from './calendar';
import { clearForecastCache } from './month-data';
import { PerformanceService } from './performance.service';

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DAYS = 120;

export type DayLabelBody = {
  /** The day tapped */
  day?: string;
  /** Last day of the period (same day when absent) */
  until?: string | null;
  code?: string;
  /** Short text: the name of the event, or what « Autre » is */
  text?: string | null;
  /** Entry to change; absent = add */
  id?: string | null;
};

/**
 * Labels on a day of the forecast. They are the entries of Directeur › Mon
 * contexte (AdvisorFact), and they answer the unusual day waiting for a reason.
 */
@Injectable()
export class DayLabelsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly performance: PerformanceService,
  ) {}

  /**
   * Every write to the calendar goes through here: the prévu of this month and
   * of the past ones keeps the calendar it had, and no forecast is served from
   * before the change.
   */
  async change<T>(facilityId: string, write: () => Promise<T>): Promise<T> {
    await freezeCalendar(this.prisma, facilityId);
    try {
      return await write();
    } finally {
      clearForecastCache(facilityId);
    }
  }

  async save(facilityId: string | undefined, body: DayLabelBody) {
    const s = await this.performance.settings(facilityId);
    const def = DAY_LABELS.find((l) => l.code === body.code);
    if (!def) throw new BadRequestException('Étiquette invalide');
    const day = body.day ?? '';
    if (!DAY_RE.test(day) || localDayKey(parseLocalDay(day)) !== day) throw new BadRequestException('Jour invalide');
    const until = body.until || null;
    if (until && (!DAY_RE.test(until) || until < day)) throw new BadRequestException('La date de fin doit être après le jour choisi');
    if (until && dayNumber(until) - dayNumber(day) >= MAX_DAYS) throw new BadRequestException(`${MAX_DAYS} jours maximum`);
    const text = body.text?.trim().slice(0, 60) || null;

    const rows = await this.prisma.advisorFact.findMany({
      where: { facilityId: s.facilityId, kind: { in: CALENDAR_KINDS }, startDate: { not: null } },
      orderBy: { startDate: 'asc' },
    });
    const all = rows.map((f) => {
      const start = localDayKey(f.startDate!);
      return { f, start, end: f.endDate && f.endDate > f.startDate! ? localDayKey(f.endDate) : start };
    });
    const type = calendarType({ kind: def.kind, tag: def.tag, title: text ?? def.label });
    const end = until ?? day;

    // Which entry is it? The one being changed, else one that already says the same thing on
    // these days, else the label this very day already has. A new entry only when there is none.
    let target = body.id ? all.find((x) => x.f.id === body.id) : undefined;
    if (body.id && !target) throw new NotFoundException('Étiquette introuvable');
    const editing = !!target;
    if (!target) {
      const same = all.find(
        (x) =>
          x.start <= end &&
          x.end >= day &&
          x.f.kind === def.kind &&
          (def.kind !== 'PERIOD' || x.f.tag === def.tag) &&
          // Two events, or two notes, are the same one only with the same name
          (type === null || type.startsWith('event:') ? x.f.title === (text ?? def.label) : true),
      );
      target = same ?? all.find((x) => x.start === day && x.end === day && end === day);
    }

    const own = target && labelOf(target.f);
    // A name the owner typed is kept when only the kind of label changes; sent empty with an edit, it goes
    const cleared = editing && body.text !== undefined;
    const title = text ?? (!cleared && target && own && target.f.title !== own.label ? target.f.title : def.label);
    const from = target && target.start < day ? target.start : day;
    let to = end;
    if (target && !until) to = target.end > day ? target.end : day;
    else if (target && !editing && target.end > end) to = target.end;
    const data = {
      kind: def.kind,
      tag: def.tag,
      title,
      startDate: parseLocalDay(from),
      endDate: parseLocalDay(to),
      confirmed: true,
    };
    const key = `unusual:${day}`;
    const id = await this.change(s.facilityId, async () => {
      if (target) {
        await this.prisma.advisorFact.update({ where: { id: target.f.id }, data });
        return target.f.id;
      }
      const taken = all.some((x) => x.f.externalId === key);
      const row = await this.prisma.advisorFact.create({
        data: { ...data, facilityId: s.facilityId, source: 'MANUAL', externalId: taken ? null : key },
      });
      return row.id;
    });
    // The same tap answers « pourquoi ce jour ? »
    await this.prisma.businessAnswer.upsert({
      where: { facilityId_key: { facilityId: s.facilityId, key } },
      create: { facilityId: s.facilityId, key, label: def.label, note: text, unknown: false },
      update: { label: def.label, note: text, unknown: false, answeredAt: new Date() },
    });
    return { ok: true, id };
  }

  async remove(facilityId: string | undefined, id: string) {
    const s = await this.performance.settings(facilityId);
    const f = await this.prisma.advisorFact.findFirst({ where: { id, facilityId: s.facilityId, kind: { in: CALENDAR_KINDS } } });
    if (!f) throw new NotFoundException('Étiquette introuvable');
    await this.change(s.facilityId, () => this.prisma.advisorFact.delete({ where: { id } }));
    await this.forgetAnswers(s.facilityId, f);
    return { ok: true };
  }

  /** The label is gone: the unusual days it explained wait for a reason again. */
  async forgetAnswers(facilityId: string, f: { externalId?: string | null; kind: string; tag: string | null; title: string; startDate: Date | null; endDate: Date | null }) {
    if (!f.startDate) return;
    const start = localDayKey(f.startDate);
    const end = f.endDate && f.endDate > f.startDate ? localDayKey(f.endDate) : start;
    await this.prisma.businessAnswer.deleteMany({
      where: {
        facilityId,
        OR: [
          { key: { gte: `unusual:${start}`, lte: `unusual:${end}` }, label: labelOf(f).label },
          ...(f.externalId?.startsWith('unusual:') ? [{ key: f.externalId }] : []),
        ],
      },
    });
  }
}
