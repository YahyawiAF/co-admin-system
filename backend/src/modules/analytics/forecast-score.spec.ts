import { scoreMonth, summarize } from './forecast-score';

const month = (n: number, passes: [number, number], abos: [number, number]) =>
  scoreMonth({ year: 2026, month: n, label: `mois ${n}` }, [
    { key: 'passes', label: 'Passes', expected: passes[0], actual: passes[1] },
    { key: 'abos', label: 'Abonnements', expected: abos[0], actual: abos[1] },
  ]);

describe('Prévu contre réel', () => {
  it('adds the parts up to the total and its gap', () => {
    const m = month(10, [900, 950], [100, 250]);
    expect(m).toMatchObject({ expected: 1000, actual: 1200, diff: 200, diffPct: 20 });
    expect(m.lines.reduce((a, l) => a + l.diff, 0)).toBe(m.diff);
  });

  it('a month above and a month below do not cancel each other', () => {
    const s = summarize([month(9, [1000, 1100], [0, 0]), month(10, [1000, 900], [0, 0])]);
    expect(s).toMatchObject({ months: 2, missPct: 10, above: 1, below: 1 });
  });

  it('names the part that misses most, only when it is clearly one', () => {
    expect(summarize([month(10, [900, 910], [100, 250])]).weakest).toEqual({ key: 'abos', label: 'Abonnements' });
    expect(summarize([month(10, [900, 900], [100, 100])]).weakest).toBeNull();
  });

  it('says nothing without a finished month', () => {
    expect(summarize([])).toEqual({ months: 0, missPct: null, above: 0, below: 0, weakest: null });
  });
});
