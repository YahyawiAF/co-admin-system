import { buildDeskTasks, DeskInput, DeskVisit } from './desk-tasks';

const visit = (o: Partial<DeskVisit>): DeskVisit => ({
  id: 'j1',
  memberId: 'm1',
  name: 'Nour',
  isPayed: true,
  isReservation: false,
  leaveTime: null,
  payedAmount: 0,
  visitNumber: 5,
  ...o,
});
const input = (o: Partial<DeskInput>): DeskInput => ({
  day: '2026-12-08',
  visits: [],
  giftedMemberIds: [],
  abos: [],
  stock: null,
  unclosedDays: [],
  saved: [],
  ...o,
});

describe('buildDeskTasks', () => {
  it('asks to collect visits that left without paying, not present or paid ones', () => {
    const tasks = buildDeskTasks(
      input({
        visits: [
          visit({ id: 'left', name: 'Youssef', isPayed: false, leaveTime: '2026-12-08T15:00:00Z', payedAmount: 7 }),
          visit({ id: 'here', isPayed: false, leaveTime: null, payedAmount: 3.5 }),
          visit({ id: 'paid', isPayed: true, leaveTime: '2026-12-08T12:00:00Z', payedAmount: 7 }),
          visit({ id: 'resa', isReservation: true, isPayed: false, leaveTime: '2026-12-08T12:00:00Z', payedAmount: 7 }),
        ],
      }),
    );
    expect(tasks.map((t) => t.key)).toEqual(['pay:left']);
    expect(tasks[0]).toMatchObject({ group: 'money', label: 'Youssef', amount: 7, action: 'pay', ref: 'left', done: null });
  });

  it('asks to close the oldest earlier caisse, counting the others, never today', () => {
    const tasks = buildDeskTasks(input({ unclosedDays: ['2026-12-05', '2026-12-08', '2026-12-03'] }));
    expect(tasks.map((t) => [t.key, t.label, t.sub])).toEqual([['caisse:2026-12-03', 'Caisse du 3 déc.', 'Pas clôturée · +1 jour']]);
    expect(buildDeskTasks(input({ unclosedDays: ['2026-12-08'] }))).toEqual([]);
  });

  it('asks renewals for abonnements ending in 0 to 3 days, soonest first', () => {
    const abo = (id: string, leaveDay: string) => ({ id, memberId: id, name: id, formula: 'Mois', leaveDay });
    const tasks = buildDeskTasks(
      input({ abos: [abo('in2', '2026-12-10'), abo('today', '2026-12-08'), abo('past', '2026-12-07'), abo('in4', '2026-12-12')] }),
    );
    expect(tasks.map((t) => t.key)).toEqual(['renew:today', 'renew:in2']);
    expect(tasks.map((t) => t.sub)).toEqual(['Fin aujourd’hui · Mois', 'Fin dans 2 j · Mois']);
  });

  it('offers one gift per member on a 2nd visit, until it is given', () => {
    const v2 = [visit({ id: 'a', memberId: 'nour', visitNumber: 2 }), visit({ id: 'b', memberId: 'nour', visitNumber: 2 })];
    expect(buildDeskTasks(input({ visits: v2 })).map((t) => t.key)).toEqual(['gift:nour']);
    expect(buildDeskTasks(input({ visits: v2, giftedMemberIds: ['nour'] }))).toEqual([]);
    expect(buildDeskTasks(input({ visits: [visit({ memberId: null, visitNumber: 2 })] }))).toEqual([]);
  });

  it('asks to buy again empty or almost empty stock, like the Stock card', () => {
    const tasks = buildDeskTasks(
      input({
        stock: {
          items: [
            { id: 'lait', name: 'Lait', left: 0, daysLeft: 0, usedBy: ['Café au lait'] },
            { id: 'unused', name: 'Vieux sirop', left: 0, daysLeft: null, usedBy: [] },
            { id: 'gob', name: 'Gobelets', left: 20, daysLeft: 1.6, usedBy: ['Café'] },
            { id: 'sucre', name: 'Sucre', left: 900, daysLeft: 30, usedBy: ['Café'] },
          ],
          products: [
            { id: 'eau', name: 'Eau', tracked: false, stock: 0 },
            { id: 'cafe', name: 'Café', tracked: true, stock: 0 },
          ],
        },
      }),
    );
    expect(tasks.map((t) => [t.key, t.sub, t.action])).toEqual([
      ['buy:lait', 'Vide', 'buy'],
      ['buy:gob', 'Reste ~2 j', 'buy'],
      ['fill:eau', 'Rupture', 'fill'],
    ]);
  });

  it('adds the Directeur tasks and keeps ticked jobs in « Fait » once resolved', () => {
    const at = new Date('2026-12-08T10:42:00Z');
    const tasks = buildDeskTasks(
      input({
        visits: [visit({ id: 'left', isPayed: false, leaveTime: at, payedAmount: 7, name: 'Youssef' })],
        saved: [
          { id: 's1', key: 'pay:left', label: 'Youssef', source: 'APP', doneAt: at, doneBy: 'Amine', auto: false },
          { id: 's2', key: 'boss:x', label: 'Proposer le Pack Révisions', source: 'CLAUDE', doneAt: null, doneBy: null, auto: false },
          { id: 's3', key: 'gift:old', label: 'Sarra', source: 'APP', doneAt: at, doneBy: null, auto: true },
          { id: 's4', key: 'buy:unticked', label: 'Lait', source: 'APP', doneAt: null, doneBy: null, auto: false },
        ],
      }),
    );
    expect(tasks.map((t) => [t.key, t.group, !!t.done])).toEqual([
      ['pay:left', 'money', true],
      ['gift:old', 'gift', true],
      ['boss:x', 'boss', false],
    ]);
    expect(tasks[0].done).toEqual({ at, by: 'Amine', auto: false });
  });
});
