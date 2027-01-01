/* Test helper: a small in-memory Prisma for the specs of this folder (only what they use). */
import { randomUUID } from 'crypto';

type Row = Record<string, any>;
type Where = Record<string, any> | undefined;

/** model.relation → [other model, foreign key] */
const RELATIONS: Record<string, Record<string, [string, string]>> = {
  caisseHandover: { user: ['user', 'userId'] },
  caisseCount: { handover: ['caisseHandover', 'handoverId'] },
  caisseMovement: { session: ['caisseSession', 'sessionId'] },
  dailyExpense: { expense: ['expense', 'expenseId'], createdBy: ['user', 'createdById'] },
  dailyProduct: { product: ['product', 'productId'] },
  organizationMembership: { user: ['user', 'userId'] },
  staffShift: { user: ['user', 'userId'] },
};
const DEFAULTS: Record<string, Row> = {
  dailyExpense: { afterCount: false, spreadMonths: 1, isPersonal: false, createdById: null, expenseId: null },
  caisseHandover: { endedAt: null, endedById: null, dueAmount: null, countedAmount: null, keptAmount: null },
  caisseCount: {
    amount: null, expected: null, moneyIn: null, spent: null, countedById: null, fromCountId: null,
    note: null, answeredAt: null, answeredById: null,
  },
  caisseSession: { closedAt: null, countedClose: null, keptFloat: null, expectedClose: null },
  staffShift: { endedAt: null, autoEnded: false, needsReview: false, dailyExpenseId: null, amount: null },
  journal: { leaveTime: null, hiddenAt: null, isReservation: false, paidAt: null },
  organizationMembership: { payMode: 'HOUR', payRate: 0, freeStart: false },
};
const OPS = ['gte', 'gt', 'lte', 'lt', 'in', 'notIn', 'not', 'equals', 'startsWith'];
const val = (v: any) => (v instanceof Date ? v.getTime() : v ?? null);

export function fakeDb(hideFromStaff: () => boolean = () => false) {
  const tables: Record<string, Row[]> = {};
  const table = (m: string) => (tables[m] ??= []);
  const related = (m: string, row: Row, rel: string) => {
    const r = RELATIONS[m]?.[rel];
    return r ? table(r[0]).find((x) => x.id === row[r[1]]) ?? null : undefined;
  };

  const test = (v: any, cond: any): boolean => {
    if (cond === undefined) return true;
    if (cond === null || typeof cond !== 'object' || cond instanceof Date) return val(v) === val(cond);
    return Object.entries(cond).every(([op, c]: [string, any]) => {
      if (c === undefined) return true;
      if (op === 'in') return c.map(val).includes(val(v));
      if (op === 'notIn') return !c.map(val).includes(val(v));
      if (op === 'not') return !test(v, c);
      if (op === 'equals') return val(v) === val(c);
      if (v == null) return false;
      if (op === 'startsWith') return String(v).startsWith(c);
      if (op === 'gte') return val(v) >= val(c);
      if (op === 'gt') return val(v) > val(c);
      if (op === 'lte') return val(v) <= val(c);
      if (op === 'lt') return val(v) < val(c);
      throw new Error(`fake-db: ${op}`);
    });
  };
  const match = (m: string, row: Row, where: Where): boolean =>
    Object.entries(where ?? {}).every(([k, c]) => {
      if (c === undefined) return true;
      if (k === 'OR') return c.some((w: Where) => match(m, row, w));
      if (k === 'AND') return [].concat(c).every((w: Where) => match(m, row, w));
      if (k === 'NOT') return ![].concat(c).some((w: Where) => match(m, row, w));
      if (RELATIONS[m]?.[k] && c && typeof c === 'object') {
        const other = related(m, row, k);
        return !!other && match(RELATIONS[m][k][0], other, c);
      }
      // Compound unique key: { a_b: { a, b } }
      if (k.includes('_') && c && !Object.keys(c).some((x) => OPS.includes(x))) return match(m, row, c);
      return test(row[k], c);
    });
  const shape = (m: string, row: Row, args: Row = {}): Row => {
    const out = { ...row };
    for (const [rel, opt] of Object.entries({ ...(args.include ?? {}), ...(args.select ?? {}) }) as [string, any][]) {
      const other = related(m, row, rel);
      if (opt && other !== undefined) out[rel] = other && shape(RELATIONS[m][rel][0], other, opt === true ? {} : opt);
      else if (opt && !(rel in out)) out[rel] = rel === 'movements' ? table('caisseMovement').filter((x) => x.sessionId === row.id) : null;
    }
    return out;
  };
  const find = (m: string, args: Row = {}) => {
    let rows = table(m).filter(
      (r) => match(m, r, args.where) && !(m === 'journal' && hideFromStaff() && r.hiddenAt),
    );
    for (const o of ([] as Row[]).concat(args.orderBy ?? []).reverse()) {
      const [[k, dir]] = Object.entries(o);
      rows = [...rows].sort((a, b) => (val(a[k]) < val(b[k]) ? -1 : val(a[k]) > val(b[k]) ? 1 : 0) * (dir === 'desc' ? -1 : 1));
    }
    const skip = args.skip ?? 0;
    return rows.slice(skip, args.take ? skip + args.take : undefined);
  };
  const write = (row: Row, data: Row) => {
    for (const [k, v] of Object.entries(data)) if (v !== undefined) row[k] = v;
    return row;
  };
  const one = (m: string, args: Row) => {
    const row = find(m, args)[0];
    if (!row) throw new Error(`fake-db: ${m} not found`);
    return row;
  };

  const model = (m: string) => ({
    findMany: async (a: Row = {}) => find(m, a).map((r) => shape(m, r, a)),
    findFirst: async (a: Row = {}) => (find(m, a)[0] ? shape(m, find(m, a)[0], a) : null),
    findUnique: async (a: Row) => (find(m, a)[0] ? shape(m, find(m, a)[0], a) : null),
    findUniqueOrThrow: async (a: Row) => shape(m, one(m, a), a),
    count: async (a: Row = {}) => find(m, a).length,
    aggregate: async (a: Row) => ({
      _sum: Object.fromEntries(
        Object.keys(a._sum ?? {}).map((k) => [k, find(m, a).reduce((s, r) => s + (r[k] ?? 0), 0)]),
      ),
    }),
    create: async (a: Row) => {
      const row = write({ id: randomUUID(), createdAt: new Date(), ...DEFAULTS[m] }, a.data);
      table(m).push(row);
      return shape(m, row, a);
    },
    update: async (a: Row) => shape(m, write(one(m, a), a.data), a),
    updateMany: async (a: Row) => {
      const rows = find(m, a);
      rows.forEach((r) => write(r, a.data));
      return { count: rows.length };
    },
    delete: async (a: Row) => {
      const row = one(m, a);
      tables[m] = table(m).filter((r) => r !== row);
      return row;
    },
    deleteMany: async (a: Row) => {
      const rows = find(m, a);
      tables[m] = table(m).filter((r) => !rows.includes(r));
      return { count: rows.length };
    },
  });

  /** One transaction at a time, like the advisory lock. */
  let queue: Promise<unknown> = Promise.resolve();
  const db: any = new Proxy(
    {
      $executeRaw: async () => 0,
      $transaction: (fn: (tx: any) => Promise<unknown>) => {
        const next = queue.then(async () => {
          const before = Object.fromEntries(Object.entries(tables).map(([k, rows]) => [k, rows.map((r) => ({ ...r }))]));
          try {
            return await fn(db);
          } catch (err) {
            Object.keys(tables).forEach((k) => (tables[k] = before[k] ?? []));
            throw err;
          }
        });
        queue = next.catch(() => undefined);
        return next;
      },
    } as Row,
    { get: (t, k: string) => (k in t ? t[k] : typeof k === 'string' && k !== 'then' ? model(k) : undefined) },
  );
  return { db, rows: table };
}
