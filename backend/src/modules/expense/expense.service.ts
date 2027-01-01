// src/expenses/expenses.service.ts
import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { ExpenseType, Prisma } from '@prisma/client';
import {
  differenceInCalendarDays,
  endOfDay,
  endOfMonth,
  getDaysInMonth,
  startOfDay,
  startOfMonth,
  subDays,
} from 'date-fns';
import { CreateExpenseDto } from './dtos/createExp.dto';
import { ExpenseEntity } from './entities/exp.entitie';
import { UpdateExpDto } from './dtos/updateExp.dto';
import { PrismaService } from 'database/prisma.service';
import { PushService } from '../push/push.service';
import {
  dbDay,
  localDayKey,
  parseLocalDay,
} from '../../../common/parse-local-day';
import {
  DEFAULT_CATEGORIES,
  expenseAmount,
  expenseLabel,
  expenseMonths,
  monthKeyOf,
  normalizeCategory,
  normalizeSource,
  pickDueBills,
  shareIn,
  staffCanSee,
  type CategoryDef,
} from './expense-amount';
import { addMonths, subMonths } from 'date-fns';

type Tx = Prisma.TransactionClient;

export type QuickExpenseInput = {
  expenseId?: string | null;
  amount?: number | null;
  label?: string | null;
  date?: string | Date | null;
  kind?: ExpenseType | null;
  source?: string | null;
  Summary?: string | null;
  /** yyyy-MM the expense is for (null = month of the date) */
  forMonth?: string | null;
  /** Spread over N months from forMonth */
  spreadMonths?: number | null;
  category?: string | null;
  /** Dépense perso : ne compte pas dans le bénéfice du business */
  isPersonal?: boolean | null;
};

export type CategoryInput = Partial<Pick<CategoryDef, 'name' | 'emoji' | 'color' | 'keywords' | 'excludeFromProfit' | 'defaultSource' | 'archived'>> & {
  sortOrder?: number;
};

/** « Pour quel mois » input: yyyy-MM or null; throws on anything else. */
function monthInput(v: string | null | undefined) {
  if (v == null || v === '') return null;
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(v)) throw new BadRequestException('Mois invalide (aaaa-mm)');
  return v;
}

function spreadInput(v: number | null | undefined) {
  if (v == null) return 1;
  const n = Math.round(Number(v));
  if (!Number.isFinite(n) || n < 1 || n > 36) throw new BadRequestException('Répartition : 1 à 36 mois');
  return n;
}

const withExpense = { expense: true, coffreEntry: { select: { id: true } }, createdBy: { select: { fullname: true } } } as const;

const round2 = (n: number) => Math.round(n * 100) / 100;

@Injectable()
export class ExpensesService {
  private readonly logger = new Logger(ExpensesService.name);

  constructor(
    private prisma: PrismaService,
    private push: PushService,
  ) {}

  /** Monthly charges late or due within 3 days, last month's unpaid included (Journal « Rappels »). */
  async dueBills(now = new Date()) {
    const today = startOfDay(now);
    const prev = subMonths(today, 1);
    const [last, cur, templates] = await Promise.all([
      this.monthOverview(prev.getFullYear(), prev.getMonth() + 1),
      this.monthOverview(today.getFullYear(), today.getMonth() + 1),
      this.prisma.expense.findMany({ where: { type: 'MENSUEL' }, select: { id: true, createdAt: true } }),
    ]);
    return pickDueBills(
      [
        { forMonth: monthKeyOf(prev), recurring: last.recurring },
        { forMonth: monthKeyOf(today), recurring: cur.recurring },
      ],
      new Map(templates.map((t) => [t.id, t.createdAt])),
      today,
    );
  }

  /** 8:00 every day: phone push for charges due today or late (the owner missed Internet on 15 Dec 2026). */
  @Cron('0 8 * * *', { timeZone: 'Africa/Tunis' })
  async pushDueBills() {
    try {
      const bills = (await this.dueBills()).filter((b) => b.days <= 0);
      if (!bills.length) return;
      const first = bills[0];
      const title =
        bills.length === 1
          ? `${first.name} · ${first.amount} DT ${first.days < 0 ? `en retard ${-first.days} j` : "à payer aujourd'hui"}`
          : `${bills.length} factures à payer`;
      const body = bills.map((b) => `${b.name} ${b.amount} DT`).join(' · ');
      const orgs = await this.prisma.adminPushSubscription.findMany({
        distinct: ['organizationId'],
        select: { organizationId: true },
      });
      for (const o of orgs) {
        await this.push.sendToOrgAdmins(o.organizationId, { title, body, tag: 'bills-due', url: '/journal' });
      }
    } catch (err) {
      this.logger.error('Bills push failed', err as Error);
    }
  }

  async create(createExpenseDto: CreateExpenseDto) {
    return new ExpenseEntity(
      await this.prisma.expense.create({
        data: {
          ...createExpenseDto,
          amount: createExpenseDto.amount,
        },
      }),
    );
  }

  async findAll() {
    const expenses = await this.prisma.expense.findMany({
      orderBy: [{ dueDay: 'asc' }, { name: 'asc' }],
    });
    return expenses.map((expense) => new ExpenseEntity(expense));
  }

  /** Categories in order (the owner's table; the built-in list if it is empty). */
  async categories(): Promise<Array<CategoryDef & { id: string; sortOrder: number }>> {
    const rows = await this.prisma.expenseCategory.findMany({ orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] });
    return rows.length ? rows : DEFAULT_CATEGORIES.map((c, i) => ({ ...c, id: c.key, sortOrder: i + 1 }));
  }

  async createCategory(data: CategoryInput) {
    const name = data.name?.trim();
    if (!name) throw new BadRequestException('Nom obligatoire');
    const last = await this.prisma.expenseCategory.aggregate({ _max: { sortOrder: true } });
    const base = name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '') || 'CAT';
    const taken = await this.prisma.expenseCategory.count({ where: { key: { startsWith: base } } });
    return this.prisma.expenseCategory.create({
      data: {
        ...this.categoryData(data),
        name,
        key: taken ? `${base}_${taken + 1}` : base,
        sortOrder: data.sortOrder ?? (last._max.sortOrder ?? 0) + 1,
      },
    });
  }

  async updateCategory(id: string, data: CategoryInput) {
    const current = await this.prisma.expenseCategory.findUnique({ where: { id } });
    if (!current) throw new NotFoundException('Catégorie introuvable');
    if (data.name !== undefined && !data.name.trim()) throw new BadRequestException('Nom obligatoire');
    return this.prisma.$transaction(async (tx) => {
      const cat = await tx.expenseCategory.update({ where: { id }, data: { ...this.categoryData(data), sortOrder: data.sortOrder } });
      // « Hors bénéfice » switched: the category's expenses follow
      if (data.excludeFromProfit !== undefined && data.excludeFromProfit !== current.excludeFromProfit) {
        await tx.dailyExpense.updateMany({ where: { category: cat.key }, data: { isPersonal: cat.excludeFromProfit } });
      }
      return cat;
    });
  }

  private categoryData(data: CategoryInput) {
    return {
      name: data.name?.trim() || undefined,
      emoji: data.emoji?.trim() || undefined,
      color: data.color && /^#[0-9a-f]{6}$/i.test(data.color) ? data.color : undefined,
      keywords: data.keywords?.trim(),
      excludeFromProfit: data.excludeFromProfit,
      defaultSource: data.defaultSource ? normalizeSource(data.defaultSource) : undefined,
      archived: data.archived,
    };
  }

  /** Category to store: a known key, else the guess from the label (null = à classer). Perso follows its category. */
  private async categoryFor(category: string | null | undefined, label: string | null | undefined) {
    const cats = await this.categories();
    const key = normalizeCategory(category, label, cats);
    return { key, excludeFromProfit: !!cats.find((c) => c.key === key)?.excludeFromProfit };
  }

  private present<T extends Parameters<typeof expenseAmount>[0] & { date?: Date | null; createdAt?: Date | null; forMonth?: string | null; spreadMonths?: number | null; category?: string | null; isPersonal?: boolean }>(de: T, cats: CategoryDef[]) {
    const label = expenseLabel(de);
    const months = expenseMonths(de);
    const category = normalizeCategory(de.category, label, cats);
    const cat = cats.find((c) => c.key === category);
    return {
      ...de,
      amount: expenseAmount(de),
      label,
      /** null = à classer */
      category,
      categoryLabel: cat?.name ?? null,
      /** Shown guess, not chosen by the owner */
      categoryGuessed: !!category && category !== de.category,
      isPersonal: !!de.isPersonal || !!cat?.excludeFromProfit,
      /** Months it counts in (yyyy-MM) */
      months,
      /** Paid in a month, counted in another */
      otherMonth: months[0] !== monthKeyOf(de.date ?? de.createdAt ?? new Date()) || months.length > 1,
    };
  }

  /** Keeps the coffre OUT line in step with an expense paid from the coffre. */
  private async syncCoffre(
    tx: Tx,
    de: { id: string; date: Date | null; amount: number | null; label: string | null; source: string; afterCount?: boolean },
  ) {
    await tx.coffreEntry.deleteMany({ where: { dailyExpenseId: de.id } });
    // Declared after the count: the coffre already reflects it
    if (de.source !== 'COFFRE' || !de.amount || de.afterCount) return;
    await tx.coffreEntry.create({
      data: {
        date: dbDay(de.date ?? new Date()),
        type: 'OUT',
        amount: de.amount,
        label: `Dépense · ${de.label || 'Dépense'}`,
        dailyExpenseId: de.id,
      },
    });
  }

  /** `by`: a worker's dépense, inside the caller's transaction. Never filled from a request body. */
  async createDailyExpense(data: QuickExpenseInput, by: { db?: Tx; id?: string; createdById?: string } = {}) {
    let amount = data.amount != null ? Number(data.amount) : null;
    let label = data.label?.trim() || null;
    let kind = data.kind ?? ExpenseType.JOURNALIER;
    if (data.expenseId) {
      const tpl = await this.prisma.expense.findUnique({ where: { id: data.expenseId } });
      if (!tpl) throw new NotFoundException('Charge introuvable');
      amount ??= tpl.amount;
      label ||= tpl.name;
      kind = tpl.type;
    }
    if (amount == null || !Number.isFinite(amount) || amount <= 0) {
      throw new BadRequestException('Montant invalide');
    }
    const source = normalizeSource(data.source ?? (kind === 'MENSUEL' ? 'AUTRE' : 'CAISSE'));
    const cat = await this.categoryFor(data.category, label);
    const save = async (tx: Tx) => {
      const de = await tx.dailyExpense.create({
        data: {
          id: by.id,
          createdById: by.createdById,
          expenseId: data.expenseId || null,
          date: parseLocalDay(data.date ?? null),
          amount: round2(amount!),
          label: label || 'Dépense',
          kind,
          source,
          Summary: data.Summary?.trim() || null,
          forMonth: monthInput(data.forMonth),
          spreadMonths: spreadInput(data.spreadMonths),
          category: cat.key,
          isPersonal: data.isPersonal === true || cat.excludeFromProfit,
        },
      });
      await this.syncCoffre(tx, de);
      return tx.dailyExpense.findUniqueOrThrow({ where: { id: de.id }, include: withExpense });
    };
    const row = by.db ? await save(by.db) : await this.prisma.$transaction(save);
    return this.present(row, await this.categories());
  }

  async updateDailyExpense(id: string, data: QuickExpenseInput, db?: Tx) {
    const current = await this.prisma.dailyExpense.findUnique({ where: { id } });
    if (!current) throw new NotFoundException('Dépense introuvable');
    if (data.amount != null && !(Number(data.amount) > 0)) {
      throw new BadRequestException('Montant invalide');
    }
    const cat = data.category ? await this.categoryFor(data.category, data.label ?? current.label) : null;
    const save = async (tx: Tx) => {
      const de = await tx.dailyExpense.update({
        where: { id },
        data: {
          expenseId: data.expenseId,
          date: data.date != null ? parseLocalDay(data.date) : undefined,
          amount: data.amount != null ? round2(Number(data.amount)) : undefined,
          label: data.label != null ? data.label.trim() || 'Dépense' : undefined,
          source: data.source != null ? normalizeSource(data.source) : undefined,
          Summary: data.Summary !== undefined ? data.Summary?.trim() || null : undefined,
          forMonth: data.forMonth !== undefined ? monthInput(data.forMonth) : undefined,
          spreadMonths: data.spreadMonths !== undefined ? spreadInput(data.spreadMonths) : undefined,
          category: data.category !== undefined ? (cat?.key ?? null) : undefined,
          // A new category decides perso (Perso → hors bénéfice, else back in the bénéfice)
          isPersonal: data.isPersonal != null ? data.isPersonal === true : cat ? cat.excludeFromProfit : undefined,
        },
      });
      await this.syncCoffre(tx, de);
      return tx.dailyExpense.findUniqueOrThrow({ where: { id }, include: withExpense });
    };
    const row = db ? await save(db) : await this.prisma.$transaction(save);
    return this.present(row, await this.categories());
  }

  async removeDailyExpense(id: string) {
    return this.prisma.dailyExpense.delete({
      where: { id },
    });
  }

  /** `staffOnly`: only what a STAFF account may see (staffCanSee). */
  async findOneDailyExpense(id: string, staffOnly = false) {
    const row = await this.prisma.dailyExpense.findUnique({
      where: { id },
      include: withExpense,
    });
    const cats = await this.categories();
    return row && (!staffOnly || staffCanSee(row, cats)) ? this.present(row, cats) : null;
  }

  async findAllDailyExpenses(staffOnly = false) {
    const rows = await this.prisma.dailyExpense.findMany({
      include: withExpense,
      orderBy: { createdAt: 'desc' },
    });
    const cats = await this.categories();
    return rows.filter((r) => !staffOnly || staffCanSee(r, cats)).map((r) => this.present(r, cats));
  }

  async listDaily(from?: string, to?: string, staffOnly = false) {
    const start = startOfDay(parseLocalDay(from ?? null));
    const end = endOfDay(parseLocalDay(to ?? from ?? null));
    const rows = await this.prisma.dailyExpense.findMany({
      where: { date: { gte: start, lte: end } },
      include: withExpense,
      orderBy: { createdAt: 'desc' },
    });
    const cats = await this.categories();
    return rows.filter((r) => !staffOnly || staffCanSee(r, cats)).map((r) => this.present(r, cats));
  }

  /** Daily purchases per day over the last `days` complete days (for the end-of-month estimate). */
  async dailyAverage(days = 28, now = new Date()) {
    const to = subDays(startOfDay(now), 1);
    const from = subDays(to, days - 1);
    const rows = await this.prisma.dailyExpense.findMany({
      where: { kind: 'JOURNALIER', date: { gte: from, lte: endOfDay(to) } },
      include: { expense: true },
    });
    return round2(rows.reduce((a, r) => a + expenseAmount(r), 0) / days);
  }

  /** What was bought lately, most frequent first: « Récents » and each category's items (nothing is saved as a template). */
  async suggestions(staffOnly = false) {
    const [all, cats] = await Promise.all([
      this.prisma.dailyExpense.findMany({
        where: { expenseId: null, date: { gte: subDays(new Date(), 90) } },
        include: { expense: true },
        orderBy: { createdAt: 'desc' },
        take: 800,
      }),
      this.categories(),
    ]);
    const rows = staffOnly ? all.filter((r) => staffCanSee(r, cats)) : all;
    const byLabel = new Map<string, { label: string; lastAmount: number; lastSource: string; category: string | null; count: number; lastAt: Date }>();
    for (const r of rows) {
      const label = expenseLabel(r);
      const key = label.trim().toLowerCase();
      const cur = byLabel.get(key);
      if (cur) cur.count += 1;
      else
        byLabel.set(key, {
          label,
          lastAmount: expenseAmount(r),
          lastSource: normalizeSource(r.source),
          category: normalizeCategory(r.category, label, cats),
          count: 1,
          lastAt: r.createdAt,
        });
    }
    return [...byLabel.values()].sort((a, b) => b.count - a.count).slice(0, 60);
  }

  async monthOverview(year: number, month: number) {
    if (!year || month < 1 || month > 12) throw new BadRequestException('Mois invalide');
    const start = startOfMonth(new Date(year, month - 1, 1));
    const end = endOfMonth(start);
    const today = startOfDay(new Date());
    const [templates, rawRows, cats] = await Promise.all([
      this.prisma.expense.findMany({
        where: { type: 'MENSUEL' },
        orderBy: [{ dueDay: 'asc' }, { name: 'asc' }],
      }),
      // Paid up to 3 years before (spread) or a year after (paid late) can count in this month
      this.prisma.dailyExpense.findMany({
        where: { date: { gte: subMonths(start, 36), lte: addMonths(end, 13) } },
        include: withExpense,
        orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
      }),
      this.categories(),
    ]);
    const monthKey = monthKeyOf(start);
    const all = rawRows.map((r) => ({ ...this.present(r, cats), share: shareIn(r, monthKey) }));
    // Rows that count in this month: their share replaces the amount in every total
    const rows = all.filter((r) => r.share > 0).map((r) => ({ ...r, paidAmount: r.amount, amount: r.share }));
    /** Paid this month, for another month (cash out, not this month's bénéfice) */
    const inMonth = (r: (typeof all)[number]) => {
      const d = r.date ?? r.createdAt;
      return d >= start && d <= end;
    };
    const paidForOther = all.filter((r) => inMonth(r) && r.share < r.amount);
    const days = getDaysInMonth(start);

    const recurring = templates.map((t) => {
      const payments = rows.filter((r) => r.expenseId === t.id);
      const paid = round2(payments.reduce((a, p) => a + p.amount, 0));
      const dueDate = t.dueDay ? new Date(year, month - 1, Math.min(t.dueDay, days)) : null;
      const isPaid = payments.length > 0;
      return {
        id: t.id,
        name: t.name,
        description: t.description,
        amount: t.amount,
        dueDay: t.dueDay,
        dueDate: dueDate ? localDayKey(dueDate) : null,
        status: isPaid
          ? ('paid' as const)
          : dueDate && dueDate < today
            ? ('late' as const)
            : dueDate && differenceInCalendarDays(dueDate, today) <= 5
              ? ('soon' as const)
              : ('todo' as const),
        paid,
        payments,
      };
    });

    const oneOff = rows.filter((r) => r.kind === 'MENSUEL' && !templates.some((t) => t.id === r.expenseId));
    const daily = rows.filter((r) => r.kind === 'JOURNALIER');
    /** Business only: perso leaves cash but is not a business charge */
    const businessDaily = daily.filter((r) => !r.isPersonal);
    const businessRows = rows.filter((r) => !r.isPersonal);
    const personalTotal = round2(rows.filter((r) => r.isPersonal).reduce((a, r) => a + r.amount, 0));

    const byLabel = new Map<string, { label: string; total: number; count: number }>();
    for (const r of businessDaily) {
      const key = r.label.trim().toLowerCase();
      const cur = byLabel.get(key) ?? { label: r.label, total: 0, count: 0 };
      cur.total = round2(cur.total + r.amount);
      cur.count += 1;
      byLabel.set(key, cur);
    }
    const byDay = new Map<string, { date: string; total: number; count: number }>();
    for (const r of businessDaily) {
      const key = localDayKey(r.date ?? r.createdAt);
      const cur = byDay.get(key) ?? { date: key, total: 0, count: 0 };
      cur.total = round2(cur.total + r.amount);
      cur.count += 1;
      byDay.set(key, cur);
    }
    const bySource = { CAISSE: 0, COFFRE: 0, AUTRE: 0 } as Record<string, number>;
    for (const r of all.filter(inMonth)) bySource[r.source] = round2((bySource[r.source] || 0) + r.amount);
    const byCategory = new Map<string | null, { category: string | null; label: string; total: number; count: number }>();
    for (const r of businessRows) {
      const cur = byCategory.get(r.category) ?? { category: r.category, label: r.categoryLabel ?? 'À classer', total: 0, count: 0 };
      cur.total = round2(cur.total + r.amount);
      cur.count += 1;
      byCategory.set(r.category, cur);
    }

    const dailyTotal = round2(businessDaily.reduce((a, r) => a + r.amount, 0));
    const chargesPaid = round2(
      recurring.reduce((a, r) => a + r.paid, 0) + oneOff.filter((r) => !r.isPersonal).reduce((a, r) => a + r.amount, 0),
    );
    const chargesRemaining = round2(
      recurring.filter((r) => r.status !== 'paid').reduce((a, r) => a + r.amount, 0),
    );
    return {
      year,
      month,
      recurring,
      oneOff,
      daily: {
        total: dailyTotal,
        count: businessDaily.length,
        byLabel: [...byLabel.values()].sort((a, b) => b.total - a.total),
        byDay: [...byDay.values()].sort((a, b) => b.date.localeCompare(a.date)),
        rows: daily,
      },
      totals: {
        spent: round2(dailyTotal + chargesPaid),
        daily: dailyTotal,
        chargesPaid,
        chargesRemaining,
        chargesPlanned: round2(templates.reduce((a, t) => a + t.amount, 0)),
        /** Money that left the caisse / coffre / bank this month (whatever month it is for) */
        bySource,
        byCategory: [...byCategory.values()].sort((a, b) => b.total - a.total),
        /** Paid this month for another month */
        paidForOtherMonths: round2(paidForOther.reduce((a, r) => a + r.amount - r.share, 0)),
        /** Dépenses perso du mois : sorties d'argent, mais pas des charges du business */
        personal: personalTotal,
      },
      paidForOther: paidForOther.map((r) => ({ id: r.id, label: r.label, amount: r.amount, share: r.share, months: r.months, date: localDayKey(r.date ?? r.createdAt), source: r.source })),
    };
  }

  async findOne(id: string) {
    return new ExpenseEntity(
      await this.prisma.expense.findUnique({ where: { id } }),
    );
  }

  async update(id: string, updateExpDto: UpdateExpDto) {
    return new ExpenseEntity(
      await this.prisma.expense.update({
        where: { id },
        data: {
          ...updateExpDto,
          amount: updateExpDto.amount,
        },
      }),
    );
  }

  async remove(id: string) {
    return new ExpenseEntity(
      await this.prisma.expense.delete({ where: { id } }),
    );
  }
}
