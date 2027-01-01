jest.mock('database/prisma.service', () => ({ PrismaService: class {} }), { virtual: true });
jest.mock('common/request-context', () => jest.requireActual('../../../common/request-context'), { virtual: true });

import { RequestContext } from '../../../common/request-context';
import { CaisseService } from '../caisse/caisse.service';
import { ExpensesService } from '../expense/expense.service';
import { CaisseHandoverService } from './caisse-handover.service';
import { fakeDb } from '../../../test/fake-db';
import { authorize, normalizePermissions } from './permissions';
import { StaffExpensesService } from './staff-expenses.service';
import { StaffShiftsService } from './staff-shifts.service';

const ORG = 'org';
const OWNER = 'owner';
const ALI = 'ali';
const SONIA = 'sonia';
const MIN = 60_000;

/** Time moves one minute at each step, so every row has its own moment. */
const tick = (minutes = 1) => jest.setSystemTime(Date.now() + minutes * MIN);

async function setup(at = '2027-01-05T09:00:00+01:00') {
  jest.useFakeTimers({ now: new Date(at), doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
  const { db, rows } = fakeDb(() => !!RequestContext.get()?.isStaff);
  const push = { sendToOrgAdmins: jest.fn(async () => undefined) };
  const ops = { record: async () => undefined };
  const caisse = new CaisseService(db, ops as any, { get: () => undefined } as any);
  const expenses = new ExpensesService(db, push as any);
  const handovers = new CaisseHandoverService(db, caisse);
  const shifts = new StaffShiftsService(db, expenses, { invalidate: () => undefined } as any, push as any, handovers);
  const mine = new StaffExpensesService(db, expenses, handovers, shifts);
  await db.facility.create({ data: { organizationId: ORG, closeHour: 25, alwaysOpen: false } });
  for (const [id, fullname, role] of [[OWNER, 'Yahya', 'ORG_ADMIN'], [ALI, 'Ali', 'STAFF'], [SONIA, 'Sonia', 'STAFF']]) {
    await db.user.create({ data: { id, fullname, role } });
    await db.organizationMembership.create({ data: { userId: id, organizationId: ORG, role } });
  }
  await db.product.create({ data: { id: 'cafe', sellingPrice: 2 } });
  /** Every worker call runs in the staff context, as behind the guard */
  const as = <T>(userId: string, fn: () => Promise<T>) =>
    RequestContext.run(() => {
      Object.assign(RequestContext.get()!, { isStaff: true, userId, organizationId: ORG });
      return fn();
    });
  const start = async (userId: string) => {
    tick();
    await db.staffShift.create({ data: { userId, organizationId: ORG, startedAt: new Date() } });
    tick();
  };
  const visit = async (payedAmount: number, more = {}) => {
    tick();
    return db.journal.create({ data: { registredTime: new Date(), isPayed: true, payedAmount, paidAt: new Date(), ...more } });
  };
  const count = async (u: string, amount: number) => (tick(), as(u, () => shifts.countStart(u, ORG, amount)));
  const end = async (u: string, amount?: number) => (tick(), as(u, () => shifts.endMine(u, ORG, amount)));
  const spend = async (u: string, body: object) =>
    (tick(), as(u, () => mine.add(u, ORG, { label: 'Lait', category: 'STOCK_CAFE', ...body } as any)));
  const state = (u: string) => as(u, () => handovers.state(u, ORG));
  const pending = () => handovers.pending(ORG);
  const coffre = () => rows('coffreEntry').reduce((a, e) => a + (e.type === 'IN' ? e.amount : -e.amount), 0);
  return { db, rows, push, caisse, handovers, shifts, mine, as, start, visit, count, end, spend, state, pending, coffre };
}

afterEach(() => jest.useRealTimers());

describe('the worker counts the drawer', () => {
  it('start: counted, works at once, the owner sees the gap with the day caisse', async () => {
    const t = await setup();
    await t.caisse.open('2027-01-05', 100);
    await t.start(ALI);
    expect(await t.state(ALI)).toMatchObject({ mustCount: true, holds: false });
    await t.count(ALI, 95);
    expect(await t.state(ALI)).toMatchObject({ mustCount: false, holds: true, start: { amount: 95, status: 'PENDING' } });
    const [c] = await t.pending();
    expect(c).toMatchObject({ kind: 'START', fullname: 'Ali', amount: 95, expected: 100, gap: -5 });
  });

  it('café served but not paid is not expected in the drawer, and is shown apart', async () => {
    const t = await setup();
    await t.caisse.open('2027-01-05', 100);
    await t.db.dailyProduct.create({ data: { productId: 'cafe', quantite: 3, date: new Date(), status: 'CONFIRMED', isPayed: false } });
    await t.start(ALI);
    await t.count(ALI, 100);
    expect((await t.pending())[0]).toMatchObject({ expected: 100, gap: 0, unpaidCafe: 6 });
  });

  it('due = start + money in − worker dépenses, once', async () => {
    const t = await setup();
    await t.start(ALI);
    await t.count(ALI, 50);
    await t.visit(120);
    await t.spend(ALI, { amount: 10 });
    await t.spend(ALI, { amount: 5, label: 'Savon', category: 'MENAGE' });
    await t.end(ALI, 150);
    const c = (await t.pending()).find((x) => x.kind === 'END')!;
    expect(c).toMatchObject({ startAmount: 50, moneyIn: 120, spent: 15, moved: 0, expected: 155, amount: 150, gap: -5 });
    expect(c.expenses!.map((e) => [e.label, e.amount, e.by])).toEqual([['Lait', 10, 'Ali'], ['Savon', 5, 'Ali']]);
    const day = await t.caisse.daySummary('2027-01-05', { open: false });
    expect(day.expensesCash).toBe(15);
  });

  it('the due is frozen at the end count, and the shift ends then', async () => {
    const t = await setup();
    await t.start(ALI);
    await t.count(ALI, 50);
    await t.end(ALI, 50);
    const endedAt = t.rows('staffShift')[0].endedAt;
    expect(endedAt).toEqual(new Date());
    await t.visit(80);
    const c = (await t.pending()).find((x) => x.kind === 'END')!;
    expect(c).toMatchObject({ expected: 50, gap: 0 });
    await t.handovers.confirm(c.id, ORG, OWNER, 20);
    expect(t.rows('caisseHandover')[0]).toMatchObject({ dueAmount: 50, countedAmount: 50, keptAmount: 20 });
    expect(t.rows('staffShift')[0].endedAt).toEqual(endedAt);
  });

  it('a paid visit the worker has hidden still counts in the due', async () => {
    const t = await setup();
    await t.start(ALI);
    await t.count(ALI, 50);
    await t.visit(20, { hiddenAt: new Date() });
    await t.end(ALI, 50);
    expect((await t.pending()).find((x) => x.kind === 'END')).toMatchObject({ expected: 70, gap: -20 });
  });

  it('nothing goes to the coffre before the owner confirms', async () => {
    const t = await setup();
    await t.start(ALI);
    await t.count(ALI, 50);
    await t.visit(100);
    await t.end(ALI, 150);
    expect(t.coffre()).toBe(0);
    const c = (await t.pending()).find((x) => x.kind === 'END')!;
    await expect(t.handovers.confirm(c.id, ORG, OWNER, 30)).resolves.toMatchObject({ toCoffre: 120 });
    expect(t.coffre()).toBe(120);
    expect((await t.caisse.daySummary('2027-01-05', { open: false })).movementsOut).toBe(120);
  });

  it('the next worker starts before the answer: the gap of the first is not charged again', async () => {
    const t = await setup();
    await t.start(ALI);
    await t.count(ALI, 50);
    await t.visit(100);
    await t.end(ALI, 140);
    await t.start(SONIA);
    await t.visit(10);
    await t.count(SONIA, 150);
    const sonia = (await t.pending()).find((x) => x.fullname === 'Sonia')!;
    expect(sonia).toMatchObject({ expected: 150, gap: 0 });
    // Confirming Ali now moves nothing by itself: Sonia has the drawer
    const ali = (await t.pending()).find((x) => x.kind === 'END')!;
    expect(ali).toMatchObject({ gap: -10, holder: 'Sonia', canRecount: false });
    await expect(t.handovers.refuse(ali.id, ORG, OWNER)).rejects.toThrow('entre ton compte');
    await t.handovers.confirm(ali.id, ORG, OWNER);
    expect(t.coffre()).toBe(0);
  });

  it('the day was closed after the count: nothing more can go to the coffre', async () => {
    const t = await setup();
    await t.start(ALI);
    await t.count(ALI, 50);
    await t.end(ALI, 50);
    tick();
    await t.caisse.close('2027-01-05', { countedClose: 50, keptFloat: 20, notes: 'ok' });
    const before = t.coffre();
    tick(24 * 60);
    const c = (await t.pending()).find((x) => x.kind === 'END')!;
    expect(c.dayClosed).toBe(true);
    await expect(t.handovers.confirm(c.id, ORG, OWNER, 20)).rejects.toThrow('déjà fermée');
    await t.handovers.confirm(c.id, ORG, OWNER);
    expect(t.coffre()).toBe(before);
  });
});

describe('forgotten count', () => {
  it('closing time flags it; the next start count closes it for the owner to check', async () => {
    const t = await setup('2027-01-05T18:00:00+01:00');
    await t.start(ALI);
    await t.count(ALI, 50);
    await t.visit(30);
    jest.setSystemTime(new Date('2027-01-06T09:00:00+01:00'));
    await t.shifts.closeStale(ORG);
    expect(t.rows('staffShift')[0]).toMatchObject({ autoEnded: true });
    expect((await t.handovers.list(ORG)).data[0]).toMatchObject({ kind: 'END', status: 'MISSING', amount: null });
    await t.start(SONIA);
    expect(await t.state(SONIA)).toMatchObject({ mustCount: true, holder: null });
    await t.count(SONIA, 70);
    const ali = (await t.pending()).find((x) => x.fullname === 'Ali' && x.kind === 'END')!;
    expect(ali).toMatchObject({ expected: 80, amount: 70, gap: -10, countedBy: 'Sonia' });
    expect(await t.state(SONIA)).toMatchObject({ holds: true });
    expect(t.rows('caisseCount').filter((c) => c.status === 'MISSING')).toHaveLength(0);
  });

  it('a refused start count is counted again with the forgotten one', async () => {
    const t = await setup('2027-01-05T18:00:00+01:00');
    await t.start(ALI);
    await t.count(ALI, 50);
    jest.setSystemTime(new Date('2027-01-06T09:00:00+01:00'));
    await t.shifts.closeStale(ORG);
    await t.start(SONIA);
    await t.count(SONIA, 5);
    const s = (await t.pending()).find((x) => x.fullname === 'Sonia')!;
    await t.handovers.refuse(s.id, ORG, OWNER, 'Recompte les billets');
    await t.visit(10);
    await t.count(SONIA, 60);
    const ali = (await t.pending()).find((x) => x.fullname === 'Ali' && x.kind === 'END')!;
    expect(ali).toMatchObject({ amount: 50, expected: 50, gap: 0 });
    expect((await t.pending()).find((x) => x.fullname === 'Sonia')).toMatchObject({ amount: 60, expected: 60, gap: 0 });
  });

  it('the owner can still take it back with « Récupérer »', async () => {
    const t = await setup('2027-01-05T18:00:00+01:00');
    await t.start(ALI);
    await t.count(ALI, 50);
    jest.setSystemTime(new Date('2027-01-06T09:00:00+01:00'));
    await t.shifts.closeStale(ORG);
    const h = (await t.handovers.current(ORG))!;
    expect(h.forgotten).toBe(true);
    await t.handovers.collect(h.id, ORG, OWNER, 50, 20);
    expect((await t.handovers.list(ORG)).data.map((c) => [c.kind, c.status])).toEqual([['END', 'CONFIRMED'], ['START', 'PENDING']]);
    expect(t.coffre()).toBe(30);
  });

  it('a tab left open after midnight does not start the next shift', async () => {
    const t = await setup('2027-01-05T18:00:00+01:00');
    await t.start(ALI);
    await t.count(ALI, 50);
    jest.setSystemTime(new Date('2027-01-06T00:30:00+01:00'));
    expect((await t.as(ALI, () => t.shifts.beat(ALI, ORG, null))).today).toMatchObject({ endedAt: null });
    await t.spend(ALI, { amount: 5 });
    await t.end(ALI, 45);
    expect((await t.pending()).find((x) => x.kind === 'END')).toMatchObject({ expected: 45, spent: 5, gap: 0 });
    tick(2);
    await t.as(ALI, () => t.shifts.beat(ALI, ORG, null));
    expect(t.rows('staffShift')).toHaveLength(1);
  });
});

describe('the owner answers', () => {
  it('refuse → recount: history kept, hours unchanged, due compared at the new moment', async () => {
    const t = await setup();
    await t.start(ALI);
    await t.count(ALI, 50);
    await t.visit(100);
    await t.end(ALI, 100);
    const hours = { ...t.rows('staffShift')[0] };
    const c = (await t.pending()).find((x) => x.kind === 'END')!;
    await t.handovers.refuse(c.id, ORG, OWNER, 'Il manque des billets');
    expect(await t.state(ALI)).toMatchObject({ recount: 'END', end: { amount: 100, status: 'REFUSED', note: 'Il manque des billets' } });
    await t.visit(10);
    await t.end(ALI, 160);
    expect((await t.pending()).find((x) => x.kind === 'END')).toMatchObject({ amount: 160, expected: 160, gap: 0 });
    expect((await t.handovers.list(ORG)).data.filter((x) => x.kind === 'END').map((x) => x.status)).toEqual(['PENDING', 'REFUSED']);
    expect(t.rows('staffShift')[0]).toEqual(hours);
  });

  it('refused start: the recount replaces the start, money and dépenses since stay in the shift', async () => {
    const t = await setup();
    await t.caisse.open('2027-01-05', 100);
    await t.start(ALI);
    await t.count(ALI, 10);
    await t.visit(20);
    await t.spend(ALI, { amount: 5 });
    await t.handovers.refuse((await t.pending())[0].id, ORG, OWNER);
    expect(await t.state(ALI)).toMatchObject({ recount: 'START', holds: true });
    await t.count(ALI, 115);
    expect((await t.pending())[0]).toMatchObject({ amount: 115, expected: 115, gap: 0 });
    await t.end(ALI, 115);
    expect((await t.pending()).find((x) => x.kind === 'END')).toMatchObject({ startAmount: 100, moneyIn: 20, spent: 5, expected: 115, gap: 0 });
  });

  it('one answer wins', async () => {
    const t = await setup();
    await t.start(ALI);
    await t.count(ALI, 50);
    await t.end(ALI, 50);
    const c = (await t.pending()).find((x) => x.kind === 'END')!;
    const both = await Promise.allSettled([t.handovers.confirm(c.id, ORG, OWNER, 0), t.handovers.confirm(c.id, ORG, 'owner2', 0)]);
    expect(both.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect((both.find((r) => r.status === 'rejected') as PromiseRejectedResult).reason.message).toBe('Déjà traité');
    await expect(t.handovers.refuse(c.id, ORG, OWNER)).rejects.toThrow('Déjà traité');
    await expect(t.handovers.ownCount(c.id, ORG, OWNER, 40, 0)).rejects.toThrow('Déjà traité');
    expect(t.coffre()).toBe(50);
  });

  it('the worker has left: the owner enters their own count', async () => {
    const t = await setup();
    await t.start(ALI);
    await t.count(ALI, 50);
    await t.end(ALI, 30);
    const c = (await t.pending()).find((x) => x.kind === 'END')!;
    await t.handovers.refuse(c.id, ORG, OWNER);
    tick();
    await t.handovers.ownCount(c.id, ORG, OWNER, 48, 20);
    expect(t.coffre()).toBe(28);
    expect(t.rows('caisseHandover')[0]).toMatchObject({ countedAmount: 48, dueAmount: 50, keptAmount: 20 });
    // The worker keeps seeing what they counted, not the owner's number
    expect((await t.state(ALI)).end).toMatchObject({ amount: 30, status: 'CONFIRMED' });
  });

  it('a coffre that refuses gives the answer back to the owner', async () => {
    const t = await setup();
    await t.start(ALI);
    await t.count(ALI, 50);
    await t.end(ALI, 50);
    const c = (await t.pending()).find((x) => x.kind === 'END')!;
    jest.spyOn(t.caisse, 'addMovementForDate').mockRejectedValueOnce(new Error('coffre'));
    await expect(t.handovers.confirm(c.id, ORG, OWNER, 0)).rejects.toThrow('coffre');
    expect((await t.pending()).find((x) => x.id === c.id)).toBeTruthy();
    await t.handovers.confirm(c.id, ORG, OWNER, 0);
    expect(t.coffre()).toBe(50);
  });
});

describe('one drawer', () => {
  it('double tap and two workers at once: one holder', async () => {
    const t = await setup();
    await t.start(ALI);
    await t.start(SONIA);
    const all = await Promise.allSettled([t.count(ALI, 50), t.count(ALI, 50), t.count(SONIA, 50)]);
    expect(all.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(t.rows('caisseHandover')).toHaveLength(1);
    expect(await t.state(SONIA)).toMatchObject({ mustCount: false, holder: 'Ali', canTake: false });
  });

  it('the owner « Donner » needs no answer', async () => {
    const t = await setup();
    await t.start(ALI);
    await t.handovers.give(ALI, ORG, OWNER, 60);
    expect(await t.pending()).toHaveLength(0);
    expect(await t.state(ALI)).toMatchObject({ holds: true, start: { amount: 60, status: 'CONFIRMED' } });
  });
});

describe('worker dépenses', () => {
  it('forces CAISSE, today, not personal, whatever is sent', async () => {
    const t = await setup();
    await t.start(ALI);
    await t.count(ALI, 50);
    await t.spend(ALI, {
      amount: 7, source: 'COFFRE', date: '2026-11-01', isPersonal: true, forMonth: '2026-10', spreadMonths: 12,
      kind: 'MENSUEL', createdById: SONIA,
    });
    expect(t.rows('dailyExpense')[0]).toMatchObject({
      source: 'CAISSE', isPersonal: false, forMonth: null, spreadMonths: 1, kind: 'JOURNALIER', createdById: ALI, amount: 7,
    });
    expect(t.rows('dailyExpense')[0].date.toDateString()).toBe(new Date(2027, 0, 5).toDateString());
    expect(t.rows('coffreEntry')).toHaveLength(0);
  });

  it('no salaries, no personal category, nothing empty', async () => {
    const t = await setup();
    await t.start(ALI);
    await t.count(ALI, 50);
    for (const bad of [{ amount: 5, category: 'SALAIRES' }, { amount: 5, category: 'PERSO' }, { amount: 5, category: null }, { amount: 0 }, { amount: -3 }, { amount: 5, label: ' ' }]) {
      await expect(t.spend(ALI, bad)).rejects.toThrow();
    }
    expect(t.rows('dailyExpense')).toHaveLength(0);
  });

  it('refused outside the shift or without the drawer', async () => {
    const t = await setup();
    await expect(t.spend(ALI, { amount: 5 })).rejects.toThrow("n'est pas en cours");
    await t.start(ALI);
    await expect(t.spend(ALI, { amount: 5 })).rejects.toThrow("n'as pas la caisse");
    await t.start(SONIA);
    await t.count(SONIA, 50);
    await expect(t.spend(ALI, { amount: 5 })).rejects.toThrow("n'as pas la caisse");
    await t.end(SONIA, 50);
    await expect(t.spend(SONIA, { amount: 5 })).rejects.toThrow("n'est pas en cours");
  });

  it('corrects or removes only their own, until the end count', async () => {
    const t = await setup();
    await t.start(ALI);
    await t.count(ALI, 50);
    const { id } = await t.spend(ALI, { amount: 5 });
    const other = await t.db.dailyExpense.create({ data: { amount: 9, label: 'Loyer', source: 'CAISSE', date: new Date() } });
    const fix = { amount: 6, label: 'Lait', category: 'STOCK_CAFE', source: 'COFFRE' };
    await t.as(ALI, () => t.mine.update(ALI, ORG, id, fix));
    expect(t.rows('dailyExpense')[0]).toMatchObject({ amount: 6, source: 'CAISSE' });
    await expect(t.as(ALI, () => t.mine.remove(ALI, ORG, other.id))).rejects.toThrow('introuvable');
    await t.end(ALI, 35);
    await expect(t.as(ALI, () => t.mine.remove(ALI, ORG, id))).rejects.toThrow();
    expect(t.rows('dailyExpense')).toHaveLength(2);
  });

  it('sent twice after a lost answer, added once', async () => {
    const t = await setup();
    await t.start(ALI);
    await t.count(ALI, 50);
    const id = '3b241101-e2bb-4255-8caf-4136c566a962';
    await t.spend(ALI, { id, amount: 5 });
    await t.spend(ALI, { id, amount: 5 });
    expect(t.rows('dailyExpense')).toHaveLength(1);
  });
});

describe('what a worker receives', () => {
  const SECRET = /expected|due|gap|owed|attendu|écart|moneyIn|spent|kept|startAmount/i;
  const keys = (v: unknown): string[] =>
    v && typeof v === 'object' ? Object.entries(v).flatMap(([k, x]) => [k, ...keys(x)]) : [];

  it('never the expected amount, the due or the gap, in answers or errors', async () => {
    const t = await setup();
    await t.caisse.open('2027-01-05', 173.25);
    await t.start(ALI);
    const seen: unknown[] = [];
    const call = async (fn: () => Promise<unknown>) => seen.push(await fn().catch((e) => ({ message: e.message })));
    const beat = () => call(() => t.as(ALI, () => t.shifts.beat(ALI, ORG, null)));
    await beat();
    await call(() => t.count(ALI, 50));
    await call(() => t.count(ALI, 50));
    await beat();
    await t.visit(13.37);
    await call(() => t.spend(ALI, { amount: 5 }));
    await call(() => t.spend(ALI, { amount: 99_999 }));
    await t.handovers.refuse((await t.pending())[0].id, ORG, OWNER, 'Recompte');
    await beat();
    await call(() => t.count(ALI, 51));
    await t.visit(21.21);
    await call(() => t.end(ALI));
    await call(() => t.end(ALI, 41));
    await beat();
    await call(() => t.end(ALI, 41));
    for (const c of await t.pending()) await t.handovers.ownCount(c.id, ORG, OWNER, 42.75).catch(() => undefined);
    await beat();
    expect(keys(seen).filter((k) => SECRET.test(k))).toEqual([]);
    // The numbers the worker typed are theirs; every other one on the counts is a secret
    const typed = [50, 51, 41, 5, 99_999];
    const secrets = t
      .rows('caisseCount')
      .flatMap((c) => [c.expected, Math.round((c.amount - c.expected) * 100) / 100])
      .filter((n) => n && !typed.includes(n));
    expect(secrets.length).toBeGreaterThan(4);
    const text = JSON.stringify(seen);
    for (const n of secrets) expect(text).not.toMatch(new RegExp(`[^\\d.-]${String(n).replace('.', '\\.')}[^\\d.]`));
  });

  it('owner routes and the general expense writes stay closed; own dépenses are audited', () => {
    const all = normalizePermissions({
      journal: { read: true, write: true, delete: 'delete' },
      reservations: { read: true, write: true, delete: 'delete' },
      impayes: { read: true, write: true, delete: 'delete' },
      abonnements: { read: true, write: true, delete: 'delete' },
    });
    const id = '3b241101-e2bb-4255-8caf-4136c566a962';
    for (const [m, p] of [
      ['GET', '/staff-shifts/caisse/pending'],
      ['GET', '/staff-shifts/caisse'],
      ['GET', '/staff-shifts/board'],
      ['POST', `/staff-shifts/caisse/counts/${id}/confirm`],
      ['POST', `/staff-shifts/caisse/counts/${id}/refuse`],
      ['POST', `/staff-shifts/caisse/counts/${id}/own`],
      ['GET', '/caisse/summary'],
      ['POST', '/expenses/daily'],
      ['PATCH', `/expenses/daily/${id}`],
      ['DELETE', `/expenses/daily/${id}`],
    ]) {
      expect([p, authorize(all, m, p).allowed]).toEqual([p, false]);
    }
    const none = normalizePermissions({});
    expect(authorize(none, 'POST', '/staff-shifts/my/count').allowed).toBe(true);
    expect(authorize(none, 'POST', '/staff-shifts/my/expenses')).toMatchObject({ allowed: true, module: 'journal' });
    expect(authorize(none, 'DELETE', `/staff-shifts/my/expenses/${id}`)).toMatchObject({ allowed: true, module: 'journal' });
  });
});
