import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { isUUID } from 'class-validator';
import { PrismaService } from 'database/prisma.service';
import { ExpensesService } from '../expense/expense.service';
import { CaisseHandoverService, type Db } from './caisse-handover.service';
import { tunisDbDay } from './shift-rules';
import { StaffShiftsService } from './staff-shifts.service';

/** What a worker may say about a dépense; the server decides the rest. */
export type StaffExpenseInput = {
  /** Chosen by the phone: sent again after a lost answer, the dépense is added once */
  id?: string;
  amount?: number;
  label?: string;
  category?: string;
};

/** Dépenses a worker pays from the drawer they hold, during their shift (owner, 1 Jan 2027). */
@Injectable()
export class StaffExpensesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly expenses: ExpensesService,
    private readonly handovers: CaisseHandoverService,
    private readonly shifts: StaffShiftsService,
  ) {}

  /** No salaries, nothing personal. */
  async categories() {
    const cats = await this.expenses.categories();
    return cats
      .filter((c) => !c.archived && !c.excludeFromProfit && c.key !== 'SALAIRES')
      .map((c) => ({ key: c.key, name: c.name, emoji: c.emoji, color: c.color }));
  }

  private async input(body: StaffExpenseInput) {
    const amount = Math.round(Number(body?.amount) * 100) / 100;
    if (!Number.isFinite(amount) || amount <= 0 || amount > 100_000) throw new BadRequestException('Montant invalide');
    const label = typeof body.label === 'string' ? body.label.trim().slice(0, 120) : '';
    if (!label) throw new BadRequestException("Écris c'était quoi");
    const cat = (await this.categories()).find((c) => c.key === body.category);
    if (!cat) throw new BadRequestException('Choisis une catégorie');
    return { amount, label, category: cat.key, source: 'CAISSE', isPersonal: false };
  }

  /** Same lock as the counts: a dépense is before the end count or refused, never in between. */
  private async withDrawer<T>(
    userId: string,
    organizationId: string,
    fn: (db: Db, drawer: { countedAt: Date }) => Promise<T>,
  ) {
    await this.shifts.closeStale(organizationId);
    return this.handovers.locked(organizationId, async (db) => {
      if (!(await this.handovers.runningShift(db, userId, organizationId))) {
        throw new ForbiddenException("Ta journée n'est pas en cours");
      }
      const drawer = await this.handovers.mineHeld(db, userId, organizationId);
      if (!drawer) throw new ForbiddenException("Tu n'as pas la caisse");
      return fn(db, drawer);
    });
  }

  private async mine(db: Db, userId: string, id: string, since: Date) {
    const e = await db.dailyExpense.findUnique({ where: { id } });
    if (!e || e.createdById !== userId) throw new NotFoundException('Dépense introuvable');
    if (e.createdAt < since || e.source !== 'CAISSE') throw new ForbiddenException('Déjà comptée : demande au gérant');
    return e;
  }

  async add(userId: string, organizationId: string, body: StaffExpenseInput) {
    const data = await this.input(body);
    const id = isUUID(body.id) ? body.id : undefined;
    return this.withDrawer(userId, organizationId, async (db, drawer) => {
      if (id && (await db.dailyExpense.findUnique({ where: { id }, select: { id: true } }))) {
        // Saved, but the answer was lost: what the worker sends now is right (maybe corrected meanwhile)
        await this.mine(db, userId, id, drawer.countedAt);
        await this.expenses.updateDailyExpense(id, data, db);
        return { id };
      }
      const row = await this.expenses.createDailyExpense(
        { ...data, kind: 'JOURNALIER', date: tunisDbDay().toISOString().slice(0, 10) },
        { db, id, createdById: userId },
      );
      return { id: row.id };
    });
  }

  async update(userId: string, organizationId: string, id: string, body: StaffExpenseInput) {
    const data = await this.input(body);
    return this.withDrawer(userId, organizationId, async (db, drawer) => {
      await this.mine(db, userId, id, drawer.countedAt);
      await this.expenses.updateDailyExpense(id, data, db);
      return { id };
    });
  }

  async remove(userId: string, organizationId: string, id: string) {
    return this.withDrawer(userId, organizationId, async (db, drawer) => {
      await this.mine(db, userId, id, drawer.countedAt);
      await db.dailyExpense.delete({ where: { id } });
      return { id };
    });
  }
}
