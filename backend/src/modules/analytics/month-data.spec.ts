import { recentRenewals, renewalOf, byMember, subscriptionsOutlook, type AboRow } from './month-data';

let n = 0;
const abo = (memberID: string, from: string, to: string, priceId = 'month', price = 150, extra: Partial<AboRow> = {}): AboRow => ({
  id: `a${++n}`,
  memberID,
  registredDate: new Date(`${from}T09:00:00`),
  leaveDate: new Date(`${to}T23:00:00`),
  createdAt: new Date(`${from}T09:00:00`),
  payedAmount: price,
  listPrice: price,
  amountDue: price,
  terminatedAt: null,
  priceId,
  serviceName: priceId === 'month' ? 'Mois' : 'Semaine',
  priceName: priceId === 'month' ? 'Mois' : 'Semaine',
  memberName: memberID,
  ...extra,
});

describe('renewalOf', () => {
  it('counts a renewal with another offer', () => {
    const old = abo('m1', '2026-10-01', '2026-10-31', 'month');
    const next = abo('m1', '2026-11-01', '2026-11-07', 'week', 45);
    expect(renewalOf(old, byMember([old, next]))?.id).toBe(next.id);
    const r = recentRenewals([old, next], new Date('2026-10-20'));
    expect(r).toEqual([expect.objectContaining({ name: 'm1', from: 'Mois', to: 'Semaine', sameOffer: false })]);
  });

  it('counts an early renewal and ignores one too late', () => {
    const old = abo('b', '2026-10-01', '2026-10-31');
    const early = abo('b', '2026-10-20', '2026-11-20');
    expect(renewalOf(old, byMember([old, early]))?.id).toBe(early.id);
    const late = abo('c', '2026-11-20', '2026-12-20');
    const ended = abo('c', '2026-10-01', '2026-10-31');
    expect(renewalOf(ended, byMember([ended, late]))).toBeNull();
  });
});

describe('subscriptionsOutlook', () => {
  it('uses the lower of last month and all history when few abonnements ended', () => {
    const rows: AboRow[] = [];
    // September: 4 ended, 1 renewed (25 %)
    for (const m of ['s1', 's2', 's3', 's4']) rows.push(abo(m, '2026-08-15', '2026-09-14'));
    rows.push(abo('s1', '2026-09-15', '2026-09-20', 'week', 45, { terminatedAt: new Date('2026-09-20T10:00:00') }));
    // October: 3 ended, all renewed (100 %)
    for (const m of ['o1', 'o2', 'o3']) {
      rows.push(abo(m, '2026-10-01', '2026-10-25'));
      rows.push(abo(m, '2026-10-26', '2026-11-25'));
    }
    rows.sort((a, b) => a.registredDate.getTime() - b.registredDate.getTime());
    const s = subscriptionsOutlook(rows, new Date(2026, 10, 1));
    expect(s.lastMonthRatePct).toBe(100);
    expect(s.historyRatePct).toBeLessThan(100);
    expect(s.renewalRateSource).toBe('CAREFUL');
    expect(s.renewalRatePct).toBe(s.historyRatePct);
  });

  it('is fixed on the 1st: abonnements sold, renewed or stopped during the month do not move it', () => {
    const start = new Date(2026, 10, 1);
    const known: AboRow[] = [];
    for (const m of ['a', 'b', 'c', 'd']) known.push(abo(m, '2026-09-20', '2026-10-05', 'week', 45), abo(m, '2026-10-06', '2026-10-12', 'week', 45));
    known.push(abo('e', '2026-10-15', '2026-11-14'), abo('g', '2026-10-28', '2026-11-27'));
    const byDate = (rows: AboRow[]) => [...rows].sort((x, y) => x.registredDate.getTime() - y.registredDate.getTime());
    const first = subscriptionsOutlook(byDate(known), start);
    expect(first).toMatchObject({ endingCount: 2, endingValue: 300 });

    const later = known.map((a) => (a.memberID === 'g' ? { ...a, terminatedAt: new Date('2026-11-10T10:00:00') } : a));
    later.push(
      abo('new1', '2026-11-01', '2026-11-07', 'week', 45),
      abo('new2', '2026-11-08', '2026-11-14', 'week', 45),
      abo('e', '2026-11-15', '2026-12-14'),
      abo('a', '2026-11-02', '2026-11-08', 'week', 45),
    );
    expect(subscriptionsOutlook(byDate(later), start)).toEqual(first);
  });

  it('still leaves out an abonnement stopped before the month', () => {
    const rows = [abo('x', '2026-10-15', '2026-11-14', 'month', 150, { terminatedAt: new Date('2026-10-20T10:00:00') })];
    expect(subscriptionsOutlook(rows, new Date(2026, 10, 1)).endingCount).toBe(0);
  });
});
