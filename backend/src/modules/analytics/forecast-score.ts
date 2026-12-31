/**
 * « Prévu contre réel »: how close the prévu of the finished months was.
 * Plain functions, no database.
 */

export type ScoreLine = { key: 'passes' | 'cafe' | 'abos' | 'events'; label: string; expected: number; actual: number; diff: number };

export type MonthScore = {
  year: number;
  month: number;
  label: string;
  expected: number;
  actual: number;
  /** Réel − prévu, in DT */
  diff: number;
  /** The same, in % of the prévu */
  diffPct: number | null;
  lines: ScoreLine[];
};

export type ScoreSummary = {
  months: number;
  /** Average distance to the prévu, whatever the direction (%) */
  missPct: number | null;
  /** Finished above the prévu */
  above: number;
  below: number;
  /** The part with the biggest gaps, all months added; null when it is not clearly one part */
  weakest: { key: ScoreLine['key']; label: string } | null;
};

const r1 = (n: number) => Math.round(n * 10) / 10;

export function scoreMonth(m: { year: number; month: number; label: string }, parts: Array<Omit<ScoreLine, 'diff'>>): MonthScore {
  const lines = parts.map((p) => ({ ...p, expected: r1(p.expected), actual: r1(p.actual), diff: r1(p.actual - p.expected) }));
  const expected = r1(parts.reduce((a, p) => a + p.expected, 0));
  const actual = r1(parts.reduce((a, p) => a + p.actual, 0));
  return { ...m, expected, actual, diff: r1(actual - expected), diffPct: expected > 0 ? r1(((actual - expected) / expected) * 100) : null, lines };
}

export function summarize(months: MonthScore[]): ScoreSummary {
  const rated = months.filter((m) => m.diffPct != null);
  const gaps = new Map<ScoreLine['key'], { label: string; sum: number }>();
  for (const m of months) {
    for (const l of m.lines) gaps.set(l.key, { label: l.label, sum: (gaps.get(l.key)?.sum ?? 0) + Math.abs(l.diff) });
  }
  const total = [...gaps.values()].reduce((a, g) => a + g.sum, 0);
  const top = [...gaps.entries()].sort((a, b) => b[1].sum - a[1].sum)[0];
  return {
    months: months.length,
    missPct: rated.length ? r1(rated.reduce((a, m) => a + Math.abs(m.diffPct!), 0) / rated.length) : null,
    above: months.filter((m) => m.diff > 0).length,
    below: months.filter((m) => m.diff < 0).length,
    weakest: top && total > 0 && top[1].sum / total >= 0.5 ? { key: top[0], label: top[1].label } : null,
  };
}
