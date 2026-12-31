jest.mock('database/prisma.service', () => ({ PrismaService: class {} }), { virtual: true });
jest.mock('./performance.service', () => ({ PerformanceService: class {} }));

import { ContextService } from '../advisor/context.service';
import { DayLabelsService } from './day-labels.service';
import { FinanceYearService } from './finance-year.service';
import { clearForecastCache, computeMonthForecast } from './month-data';

const F = 'space';
const NOW = new Date(2026, 10, 17, 15);
const at = (key: string, h = 10) => new Date(`${key}T${String(h).padStart(2, '0')}:00:00`);
const keyOf = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

type Row = Record<string, any>;
const matches = (r: Row, w: Row = {}): boolean =>
  Object.entries(w).every(([k, v]) => {
    if (v === undefined) return true;
    if (k === 'OR') return (v as Row[]).some((x) => matches(r, x));
    if (k === 'facilityId_key' || k === 'facilityId_monthKey' || k === 'facilityId_externalId') return matches(r, v);
    if (v && typeof v === 'object' && !(v instanceof Date)) {
      return Object.entries(v).every(([op, x]: [string, any]) => {
        if (op === 'in') return x.includes(r[k]);
        if (op === 'not') return r[k] !== x;
        if (op === 'gte') return r[k] >= x;
        if (op === 'lte') return r[k] <= x;
        if (op === 'startsWith') return String(r[k]).startsWith(x);
        throw new Error(`where.${k}.${op}`);
      });
    }
    return r[k] === v;
  });

/** Just enough of Prisma, in memory: calendar, answers, frozen calendars and one pass of N DT per day. */
function space(money: (key: string, weekday: number) => number) {
  let n = 0;
  const table = (rows: Row[]) => ({
    rows,
    findMany: async ({ where, orderBy }: Row = {}) => {
      const out = rows.filter((r) => matches(r, where));
      const by = Array.isArray(orderBy) ? orderBy[0] : orderBy;
      const f = by && Object.keys(by)[0];
      return f ? [...out].sort((a, b) => (a[f] < b[f] ? -1 : 1)) : out;
    },
    findFirst: async (q: Row) => {
      const out = await (table(rows) as any).findMany(q);
      return out[0] ?? null;
    },
    findUnique: async ({ where }: Row) => rows.find((r) => matches(r, where)) ?? null,
    create: async ({ data }: Row) => {
      const row = { id: `r${++n}`, tag: null, endDate: null, externalId: null, createdAt: new Date(), ...data };
      rows.push(row);
      return row;
    },
    createMany: async ({ data }: Row) => {
      for (const d of data) if (!rows.some((r) => r.facilityId === d.facilityId && r.monthKey === d.monthKey)) rows.push({ id: `r${++n}`, ...d });
      return { count: data.length };
    },
    update: async ({ where, data }: Row) => Object.assign(rows.find((r) => matches(r, where))!, data),
    upsert: async ({ where, create, update }: Row) => {
      const r = rows.find((x) => matches(x, where));
      if (r) return Object.assign(r, update);
      rows.push({ id: `r${++n}`, ...create });
    },
    delete: async ({ where }: Row) => rows.splice(rows.findIndex((r) => matches(r, where)), 1)[0],
    deleteMany: async ({ where }: Row) => {
      for (let i = rows.length - 1; i >= 0; i--) if (matches(rows[i], where)) rows.splice(i, 1);
    },
  });
  const none = { findMany: async () => [], groupBy: async () => [], count: async () => 0 };
  const journals: Row[] = [];
  for (let d = new Date(2025, 8, 1); d <= NOW; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) {
    const m = money(keyOf(d), d.getDay());
    if (m) journals.push({ registredTime: at(keyOf(d)), payedAmount: m, isPayed: true, isReservation: false, priceId: 'p', prices: { name: 'Pass' } });
  }
  const db = {
    journal: {
      groupBy: async () => [],
      findMany: async ({ where }: Row) => journals.filter((j) => (!where.registredTime.gte || j.registredTime >= where.registredTime.gte) && (!where.registredTime.lte || j.registredTime <= where.registredTime.lte)),
    },
    abonnement: none,
    abonnementPayment: none,
    dailyProduct: none,
    eventRegistration: none,
    bookingRequest: none,
    advisorFact: table([]),
    businessAnswer: table([]),
    forecastCalendar: table([]),
  };
  const performance = { settings: async () => ({ facilityId: F }) } as any;
  const labels = new DayLabelsService(db as any, performance);
  return {
    db,
    labels,
    context: new ContextService(db as any, performance, labels),
    year: new FinanceYearService(db as any, performance, labels),
    /** Forecast of a month, never from the cache */
    month: (m: number, now = new Date()) => {
      clearForecastCache(F);
      return computeMonthForecast(db as any, F, 2026, m, now);
    },
    /** An entry put long before this month */
    before: (kind: string, tag: string | null, title: string, start: string, end = start) =>
      db.advisorFact.create({ data: { facilityId: F, kind, tag, title, startDate: at(start, 0), endDate: at(end, 0) } }),
  };
}
const prevu = (f: Awaited<ReturnType<typeof computeMonthForecast>>) => ({
  total: f.expected.total,
  fixed: f.projectedAll.fixed,
  low: f.expected.low,
  high: f.expected.high,
  days: f.days.map((d) => [d.key, d.expected, d.period?.label ?? null]),
});

beforeEach(() => jest.useFakeTimers({ now: NOW, doNotFake: ['nextTick', 'setImmediate', 'setTimeout'] }));
afterEach(() => jest.useRealTimers());

// 100 DT every day; June 8–14 busy (150), June 22–28 calm (50); 15 October 40 DT
const usual = (k: string) => (k >= '2026-06-08' && k <= '2026-06-14' ? 150 : k >= '2026-06-22' && k <= '2026-06-28' ? 50 : k === '2026-10-15' ? 40 : 100);

describe('the prévu fixed on the 1st', () => {
  it('does not move when a label is added, changed or removed during the month', async () => {
    const s = space(usual);
    await s.before('HOLIDAY', null, 'Férié', '2026-10-15');
    await s.before('HOLIDAY', null, 'Férié de novembre', '2026-11-24');
    const start = { nov: prevu(await s.month(11)), oct: prevu(await s.month(10)), sep: prevu(await s.month(9)) };
    const same = async () => {
      expect(prevu(await s.month(11))).toEqual(start.nov);
      expect(prevu(await s.month(10))).toEqual(start.oct);
      expect(prevu(await s.month(9))).toEqual(start.sep);
    };

    const { id } = await s.labels.save(undefined, { day: '2026-11-10', code: 'HOLIDAY' });
    await same();
    await s.labels.save(undefined, { day: '2026-11-20', until: '2026-11-22', code: 'CLOSED' });
    await same();
    await s.labels.save(undefined, { day: '2026-10-05', until: '2026-10-09', code: 'CLOSED' });
    await same();
    await s.labels.save(undefined, { day: '2026-11-10', id, code: 'BREAK' });
    await same();
    // The entry that was there on the 1st, removed or moved from « Mon contexte »
    const old = s.db.advisorFact.rows.find((r) => r.title === 'Férié de novembre')!;
    await s.context.updateFact(old.id, { startDate: '2026-11-26', endDate: '2026-11-26' });
    await same();
    await s.context.deleteFact(old.id);
    await same();
    await s.context.createFact(undefined, { kind: 'PERIOD', tag: 'exams', title: 'Examens', startDate: '2026-11-23', endDate: '2026-11-28' });
    await same();
    await s.year.answerUnusual(undefined, { day: '2026-11-05', reason: 'REVISION' });
    await same();
    await s.labels.remove(undefined, id);
    await same();
  });

  it('keeps a past month as it was when the calendar changes in the next months', async () => {
    const s = space(usual);
    const nov = prevu(await s.month(11));
    jest.setSystemTime(new Date(2026, 11, 3, 12));
    await s.labels.save(undefined, { day: '2026-11-10', code: 'HOLIDAY' });
    jest.setSystemTime(new Date(2027, 1, 3, 12));
    await s.labels.save(undefined, { day: '2026-10-15', code: 'CLOSED' });
    expect(prevu(await s.month(11)).days).toEqual(nov.days);
  });

  it('is learned by the next month, and shown apart on a day still to come', async () => {
    const s = space(usual);
    const dec = await s.month(12);
    await s.labels.save(undefined, { day: '2026-10-15', code: 'HOLIDAY' });
    await s.labels.save(undefined, { day: '2026-11-24', code: 'HOLIDAY' });
    await s.labels.save(undefined, { day: '2026-12-25', code: 'HOLIDAY' });
    const nov = await s.month(11);
    const day = nov.days.find((d) => d.key === '2026-11-24')!;
    expect(day.expected).toBe(100);
    // Measured 40 % of a normal day, half of the effect used, like everywhere in the forecast
    expect(day.withLabel).toBe(70);
    expect(nov.labels.find((l) => l.start === '2026-11-24')).toMatchObject({ code: 'HOLIDAY', effect: 0.4, learns: true });
    const later = await s.month(12);
    expect(dec.days.find((d) => d.key === '2026-12-25')!.expected).toBe(100);
    expect(later.days.find((d) => d.key === '2026-12-25')!.expected).toBe(70);
  });

  it('is never served from the last minute after a change', async () => {
    const s = space(usual);
    clearForecastCache(F);
    const read = () => computeMonthForecast(s.db as any, F, 2026, 11);
    expect((await read()).labels).toHaveLength(0);
    const { id } = await s.labels.save(undefined, { day: '2026-11-10', code: 'WEATHER' });
    expect((await read()).labels).toHaveLength(1);
    await s.context.deleteFact(id);
    expect((await read()).labels).toHaveLength(0);
  });
});

describe('labels learn apart', () => {
  it('« révisions » (busy) and « vacances » (calm) each have their own effect', async () => {
    const s = space(usual);
    await s.labels.save(undefined, { day: '2026-06-08', until: '2026-06-14', code: 'REVISION' });
    await s.labels.save(undefined, { day: '2026-06-22', until: '2026-06-28', code: 'BREAK' });
    await s.labels.save(undefined, { day: '2026-12-07', code: 'REVISION' });
    await s.labels.save(undefined, { day: '2026-12-21', code: 'BREAK' });
    await s.labels.save(undefined, { day: '2026-12-14', code: 'EXAMS' });
    const dec = await s.month(12);
    const on = (k: string) => dec.days.find((d) => d.key === k)!;
    expect(on('2026-12-07').expected).toBe(125);
    expect(on('2026-12-21').expected).toBe(75);
    // Never measured: a normal day
    expect(on('2026-12-14')).toMatchObject({ expected: 100, period: { factor: 1, known: false } });
    expect(dec.labels.find((l) => l.code === 'EXAMS')!.effect).toBeNull();
  });

  it('leaves the old « vacation » entries alone, to be checked by the owner', async () => {
    const s = space(usual);
    await s.before('PERIOD', 'vacation', 'Révisions examens', '2026-06-08', '2026-06-14');
    await s.labels.save(undefined, { day: '2026-12-21', code: 'BREAK' });
    const dec = await s.month(12);
    expect(dec.days.find((d) => d.key === '2026-12-21')!.period).toMatchObject({ type: 'break', known: false, factor: 1 });
    expect(s.db.advisorFact.rows[0]).toMatchObject({ tag: 'vacation', title: 'Révisions examens' });
    expect((await s.month(6)).labels[0]).toMatchObject({ code: 'TO_CHECK' });
  });
});

describe('« Fermé », « Météo » and « Autre »', () => {
  // The space was closed 5–11 November: 0 DT
  const closedWeek = (k: string) => (k >= '2026-11-05' && k <= '2026-11-11' ? 0 : 100);

  it('« Fermé » does not make normal days weaker, and expects nothing on a closed day', async () => {
    const s = space(closedWeek);
    expect((await s.month(12)).days[8].expected).toBeLessThan(100);
    await s.labels.save(undefined, { day: '2026-11-05', until: '2026-11-11', code: 'CLOSED' });
    await s.labels.save(undefined, { day: '2026-12-25', code: 'CLOSED' });
    const dec = await s.month(12);
    expect(dec.days.filter((d) => d.key !== '2026-12-25').every((d) => d.expected === 100)).toBe(true);
    expect(dec.days.find((d) => d.key === '2026-12-25')).toMatchObject({ expected: 0, usual: 100 });
    expect(dec.periods).toEqual([expect.objectContaining({ type: 'closed', effect: -100 })]);
    expect(dec.band.low).toBe(1);
    expect(dec.calendar.effects).toEqual([]);
  });

  it('« Météo » and « Autre » only explain: the forecast does not read them', async () => {
    const s = space(usual);
    const dec = prevu(await s.month(12));
    await s.labels.save(undefined, { day: '2026-10-15', code: 'WEATHER' });
    await s.labels.save(undefined, { day: '2026-10-20', code: 'OTHER', text: 'Panne internet' });
    await s.labels.save(undefined, { day: '2026-12-08', code: 'WEATHER' });
    await s.labels.save(undefined, { day: '2026-12-09', code: 'OTHER', text: 'Panne internet' });
    const after = await s.month(12);
    expect(prevu(after)).toEqual(dec);
    expect(after.labels.map((l) => [l.code, l.title, l.learns])).toEqual([
      ['WEATHER', 'Météo', false],
      ['OTHER', 'Panne internet', false],
    ]);
  });
});

describe('one entry, shared with « Mon contexte »', () => {
  const peak = (k: string) => (k === '2026-11-10' ? 20 : 100);

  it('is the same entry, answers the unusual day, and goes back to waiting once removed', async () => {
    const s = space(peak);
    expect(await s.year.unusual(undefined, NOW)).toMatchObject({ toAnswer: 1 });
    const { id } = await s.labels.save(undefined, { day: '2026-11-10', code: 'WEATHER' });
    expect((await s.context.facts()).map((f) => [f.id, f.startDate])).toEqual([[id, '2026-11-10']]);
    const u = await s.year.unusual(undefined, NOW);
    expect(u.toAnswer).toBe(0);
    expect(u.days[0].answer).toEqual({ label: 'Météo', note: null });
    await s.context.deleteFact(id);
    expect((await s.year.unusual(undefined, NOW)).toAnswer).toBe(1);
  });

  it('never adds a second one', async () => {
    const s = space(peak);
    const rows = s.db.advisorFact.rows;
    await s.year.answerUnusual(undefined, { day: '2026-11-10', reason: 'HOLIDAY' });
    await s.labels.save(undefined, { day: '2026-11-10', code: 'HOLIDAY' });
    await s.labels.save(undefined, { day: '2026-11-10', code: 'WEATHER' });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ tag: 'weather', title: 'Météo' });
    await s.year.answerUnusual(undefined, { day: '2026-11-10', reason: 'PROMO' });
    expect(rows).toHaveLength(0);
    // Same period entered twice, or made longer
    await s.context.createFact(undefined, { kind: 'PERIOD', tag: 'exams', title: 'Examens fac', startDate: '2026-11-23', endDate: '2026-11-28' });
    await s.labels.save(undefined, { day: '2026-11-25', code: 'EXAMS' });
    await s.labels.save(undefined, { day: '2026-11-26', until: '2026-12-02', code: 'EXAMS' });
    expect(rows).toHaveLength(1);
    expect(rows[0].title).toBe('Examens fac');
    expect([keyOf(rows[0].startDate), keyOf(rows[0].endDate)]).toEqual(['2026-11-23', '2026-12-02']);
  });

  it('changes the whole period from one of its days, and keeps a public holiday inside it', async () => {
    const s = space(peak);
    const rows = s.db.advisorFact.rows;
    const old = await s.before('PERIOD', 'vacation', "Vacances d'hiver", '2026-12-21', '2027-01-03');
    await s.labels.save(undefined, { day: '2026-12-25', id: old.id, code: 'BREAK' });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ tag: 'break', title: "Vacances d'hiver" });
    expect([keyOf(rows[0].startDate), keyOf(rows[0].endDate)]).toEqual(['2026-12-21', '2027-01-03']);
    await s.labels.save(undefined, { day: '2027-01-01', code: 'HOLIDAY' });
    expect(rows).toHaveLength(2);
  });

  it('refuses a bad day or a bad end', async () => {
    const s = space(peak);
    await expect(s.labels.save(undefined, { day: '2026-02-31', code: 'HOLIDAY' })).rejects.toThrow('Jour invalide');
    await expect(s.labels.save(undefined, { day: '2026-11-10', until: '2026-11-09', code: 'HOLIDAY' })).rejects.toThrow('date de fin');
    await expect(s.labels.save(undefined, { day: '2026-11-10', code: 'NOPE' })).rejects.toThrow('Étiquette invalide');
  });
});
