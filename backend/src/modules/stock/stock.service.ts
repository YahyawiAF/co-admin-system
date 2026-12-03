import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ProductOrderStatus, StockItemKind } from '@prisma/client';
import { PrismaService } from 'database/prisma.service';
import { format } from 'date-fns';
import { computeStock, monthOf, type RecipeLine } from '../../business-manager-core/stock-lots';
import { stockMoves } from '../../business-manager-core/stock-moves';
import { orderUnitPrice } from '../product/order-price';
import { parseLocalDay } from '../../../common/parse-local-day';
import { ExpensesService } from '../expense/expense.service';
import { EventsGateway } from '../webSocket/events.gateway';

const UNITS = ['g', 'ml', 'pc'] as const;
const SOURCES = ['CAISSE', 'COFFRE', 'AUTRE', 'NONE'] as const;
const PAY_SOURCES = ['CAISSE', 'COFFRE', 'AUTRE'] as const;
const REASONS = ['CASSE', 'VENTE_OUBLIEE', 'ERREUR', 'AUTRE'] as const;
/** Label prefix of the expense of a purchase not paid yet */
const DUE_PREFIX = 'À payer — ';
const round2 = (n: number) => Math.round(n * 100) / 100;
const round3 = (n: number) => Math.round(n * 1000) / 1000;

type PurchaseLine = { stockItemId: string; quantity: number; price: number };

/** Short "1 kg", "6 L", "100 pc" for labels. */
export function qtyLabel(q: number, unit: string) {
  if (unit === 'g' || unit === 'ml') {
    const big = unit === 'g' ? 'kg' : 'L';
    return q >= 1000 ? `${+(q / 1000).toFixed(2)} ${big}` : `${+q.toFixed(0)} ${unit}`;
  }
  return `${+q.toFixed(2)} pc`;
}

@Injectable()
export class StockService {
  private readonly log = new Logger(StockService.name);
  private syncing: Promise<void> | null = null;
  private syncAgain = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly expenses: ExpensesService,
    private readonly events: EventsGateway,
  ) {}

  private orgWhere(organizationId?: string) {
    return organizationId ? { organizationId } : {};
  }

  /** Loads every row and runs the lot math. */
  private async compute(organizationId?: string) {
    const [items, purchases, products, adjustments] = await Promise.all([
      this.prisma.stockItem.findMany({ where: this.orgWhere(organizationId), orderBy: { name: 'asc' } }),
      this.prisma.stockPurchase.findMany({
        where: this.orgWhere(organizationId),
        include: { lots: { orderBy: { createdAt: 'asc' } }, dailyExpense: { select: { id: true, amount: true } } },
        orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
      }),
      this.prisma.product.findMany({
        where: this.orgWhere(organizationId),
        include: { recipeLines: true },
        orderBy: { name: 'asc' },
      }),
      this.prisma.stockAdjustment.findMany({
        where: { stockItem: this.orgWhere(organizationId) },
        orderBy: { date: 'asc' },
      }),
    ]);

    const recipes = new Map<string, RecipeLine[]>();
    for (const p of products) {
      if (p.recipeLines.length) {
        recipes.set(
          p.id,
          p.recipeLines.map((l) => ({ itemId: l.stockItemId, quantity: l.quantity })),
        );
      }
    }
    const firstPurchase = purchases[0]?.date;
    const recipeIds = [...recipes.keys()];
    const orders =
      firstPurchase && recipeIds.length
        ? await this.prisma.dailyProduct.findMany({
            where: {
              productId: { in: recipeIds },
              status: { not: ProductOrderStatus.CANCELLED },
              OR: [{ date: { gte: firstPurchase } }, { date: null, createdAt: { gte: firstPurchase } }],
            },
            select: { productId: true, quantite: true, unitPrice: true, date: true, createdAt: true },
          })
        : [];
    const priceOf = new Map(products.map((p) => [p.id, p.sellingPrice]));
    const lots = purchases.flatMap((pu) =>
      pu.lots.map((l) => ({
        id: l.id,
        itemId: l.stockItemId,
        purchaseId: pu.id,
        date: pu.date,
        quantity: l.quantity,
        price: l.price,
      })),
    );
    const result = computeStock({
      items,
      lots,
      recipes,
      sales: orders.map((o) => ({
        productId: o.productId,
        date: o.date ?? o.createdAt,
        qty: o.quantite,
        unitPrice: o.unitPrice ?? priceOf.get(o.productId) ?? 0,
      })),
      adjustments: adjustments.map((a) => ({ id: a.id, itemId: a.stockItemId, date: a.date, quantity: a.quantity })),
    });
    return { items, purchases, products, adjustments, result, orders };
  }

  async overview(organizationId?: string) {
    const { items, purchases, products, adjustments, result, orders } = await this.compute(organizationId);
    const itemById = new Map(items.map((i) => [i.id, i]));
    const productName = new Map(products.map((p) => [p.id, p.name]));
    const now = new Date();
    const DAY = 86_400_000;

    const soldSince = new Map<string, number>();
    for (const o of orders) soldSince.set(o.productId, (soldSince.get(o.productId) ?? 0) + o.quantite);

    const purchaseRows = purchases
      .map((pu) => {
        const lots = pu.lots.map((l) => {
          const r = result.lots.get(l.id)!;
          const item = itemById.get(l.stockItemId);
          const ir = result.items.get(l.stockItemId);
          const end = r.finishedAt ?? now;
          const usedNet = Math.max(0, r.used - r.lost);
          return {
            id: l.id,
            stockItemId: l.stockItemId,
            itemName: item?.name ?? '?',
            unit: item?.unit ?? 'pc',
            quantity: l.quantity,
            price: l.price,
            used: round3(r.used),
            left: round3(r.left),
            recovered: round2(r.recovered),
            result: round2(r.result),
            status: r.status,
            finishedAt: r.finishedAt,
            /** Days from purchase to the end (or today) */
            days: Math.max(1, Math.round((end.getTime() - pu.date.getTime()) / DAY)),
            /** Products made with this lot (fractions when one spans two lots) */
            gave: r.gave
              .map((g) => ({ productId: g.productId, name: productName.get(g.productId) ?? '?', units: round2(g.units), quantity: round3(g.quantity), recovered: round2(g.recovered) }))
              .sort((a, b) => b.units - a.units),
            sold: round3(usedNet),
            lost: round3(r.lost),
            /** Open lot: day it should run out at the recent pace */
            endsAround:
              r.status === 'OPEN' && ir && ir.dailyUse > 1e-9 ? new Date(now.getTime() + (r.left / ir.dailyUse) * DAY) : null,
          };
        });
        const invested = lots.reduce((s, l) => s + l.price, 0);
        const recovered = lots.reduce((s, l) => s + l.recovered, 0);
        return {
          id: pu.id,
          date: pu.date,
          source: pu.source,
          note: pu.note,
          supplier: pu.supplier,
          paid: pu.paid,
          paidAt: pu.paidAt,
          dailyExpenseId: pu.dailyExpenseId,
          invested: round2(invested),
          recovered: round2(recovered),
          result: round2(recovered - invested),
          done: lots.every((l) => l.status === 'DONE'),
          lots,
        };
      })
      .reverse();

    const itemRows = items.map((i) => {
      const r = result.items.get(i.id)!;
      const itemLots = purchaseRows.flatMap((p) => p.lots.filter((l) => l.stockItemId === i.id).map((l) => ({ ...l, purchaseDate: p.date })));
      const current = itemLots.find((l) => l.id === r.currentLotId) ?? null;
      const reserve = itemLots.filter((l) => l.status === 'RESERVE').reduce((s, l) => s + l.left, 0);
      return {
        id: i.id,
        name: i.name,
        unit: i.unit,
        kind: i.kind,
        left: round3(r.left),
        unitCost: r.unitCost,
        dailyUse: round3(r.dailyUse),
        daysLeft: r.daysLeft == null ? null : Math.round(r.daysLeft * 10) / 10,
        uncovered: round3(r.uncovered),
        reserve: round3(reserve),
        hasLots: itemLots.length > 0,
        currentLot: current
          ? { id: current.id, quantity: current.quantity, left: current.left, price: current.price, purchaseDate: current.purchaseDate }
          : null,
        usedBy: products.filter((p) => p.recipeLines.some((l) => l.stockItemId === i.id)).map((p) => p.name),
      };
    });

    const productRows = products.map((p) => {
      const r = result.products.get(p.id);
      return {
        id: p.id,
        name: p.name,
        description: p.description,
        category: p.category,
        img: p.img,
        sellingPrice: p.sellingPrice,
        purchasePrice: p.purchasePrice,
        stock: p.stock,
        tracked: !!r,
        // No purchase yet (cost 0): fall back to the buying price typed on the product
        unitCost: r && (r.unitCost > 0 || !p.purchasePrice) ? round3(r.unitCost) : p.purchasePrice,
        possible: r ? r.possible : p.stock,
        limitedBy: r?.limitedBy ? itemById.get(r.limitedBy)?.name ?? null : null,
        soldSinceFirstPurchase: soldSince.get(p.id) ?? 0,
        recipe: p.recipeLines.map((l) => ({
          stockItemId: l.stockItemId,
          quantity: l.quantity,
          itemName: itemById.get(l.stockItemId)?.name ?? '?',
          unit: itemById.get(l.stockItemId)?.unit ?? 'pc',
          kind: itemById.get(l.stockItemId)?.kind ?? StockItemKind.INGREDIENT,
          cost: round3(l.quantity * (result.items.get(l.stockItemId)?.unitCost ?? 0)),
        })),
      };
    });

    const adjById = new Map(adjustments.map((a) => [a.id, a]));
    const losses = result.losses
      .map((l) => ({
        id: l.adjustmentId,
        date: l.date,
        stockItemId: l.itemId,
        itemName: itemById.get(l.itemId)?.name ?? '?',
        unit: itemById.get(l.itemId)?.unit ?? 'pc',
        quantity: l.quantity,
        // A typing mistake fixes the stock but is not money lost
        amount: adjById.get(l.adjustmentId)?.reason === 'ERREUR' ? 0 : round2(l.amount),
        reason: adjById.get(l.adjustmentId)?.reason ?? null,
        note: adjById.get(l.adjustmentId)?.note ?? null,
      }))
      .reverse();

    const invested = purchaseRows.reduce((s, p) => s + p.invested, 0);
    const recovered = purchaseRows.reduce((s, p) => s + p.recovered, 0);
    // What is left, at the average cost
    const stockValue = itemRows.reduce((s, i) => s + i.left * i.unitCost, 0);
    const due = purchaseRows.filter((p) => !p.paid);
    // Sales, cost and margin of every product, month by month (12 months).
    // Recipe products: cost of the lots really used. Others: purchase price × qty (estimate).
    const since = new Date(now.getFullYear(), now.getMonth() - 11, 1);
    const sold = await this.prisma.dailyProduct.findMany({
      where: {
        productId: { in: products.map((p) => p.id) },
        status: { notIn: [ProductOrderStatus.PENDING, ProductOrderStatus.CANCELLED] },
        OR: [{ date: { gte: since } }, { date: null, createdAt: { gte: since } }],
      },
      select: { productId: true, quantite: true, unitPrice: true, date: true, createdAt: true, product: { select: { sellingPrice: true } } },
    });
    const unitCostOf = new Map(productRows.map((p) => [p.id, p.unitCost]));
    const sales = new Map<string, Map<string, { qty: number; revenue: number; cost: number; estimated: boolean }>>();
    for (const o of sold) {
      const key = monthOf(o.date ?? o.createdAt);
      const byMonth = sales.get(o.productId) ?? new Map();
      const m = byMonth.get(key) ?? { qty: 0, revenue: 0, cost: 0, estimated: false };
      m.qty += o.quantite;
      m.revenue += orderUnitPrice(o) * o.quantite;
      byMonth.set(key, m);
      sales.set(o.productId, byMonth);
    }
    for (const [pid, byMonth] of sales) {
      const real = result.productMonths.get(pid);
      for (const [key, m] of byMonth) {
        const r = real?.get(key);
        // Real FIFO cost for the units the lots covered; the rest at today's cost
        const covered = r ? Math.min(r.qty, m.qty) : 0;
        m.cost = (r ? r.cost * (covered / (r.qty || 1)) : 0) + (m.qty - covered) * (unitCostOf.get(pid) ?? 0);
        m.estimated = covered < m.qty;
      }
    }
    const monthKeys = Array.from({ length: 12 }, (_, i) => monthOf(new Date(now.getFullYear(), now.getMonth() - 11 + i, 1)));
    const purchasesByMonth: Record<string, number> = {};
    for (const p of purchaseRows) {
      const k = monthOf(new Date(p.date));
      purchasesByMonth[k] = round2((purchasesByMonth[k] ?? 0) + p.invested);
    }
    const salesRows = products
      .map((p) => {
        const byMonth = sales.get(p.id) ?? new Map();
        return {
          id: p.id,
          name: p.name,
          sellingPrice: p.sellingPrice,
          unitCost: unitCostOf.get(p.id) ?? p.purchasePrice,
          tracked: result.products.has(p.id),
          months: Object.fromEntries(
            [...byMonth.entries()].map(([k, m]) => [k, { qty: m.qty, revenue: round2(m.revenue), cost: round2(m.cost), estimated: m.estimated }]),
          ) as Record<string, { qty: number; revenue: number; cost: number; estimated: boolean }>,
        };
      })
      .filter((p) => Object.keys(p.months).length);

    return {
      sales: { months: monthKeys, products: salesRows, purchasesByMonth },
      totals: {
        invested: round2(invested),
        recovered: round2(recovered),
        result: round2(recovered - invested),
        stockValue: round2(stockValue),
        losses: round2(losses.reduce((s, l) => s + l.amount, 0)),
        purchases: purchaseRows.length,
        /** Bought on credit, supplier not paid yet */
        due: round2(due.reduce((s, p) => s + p.invested, 0)),
        dueCount: due.length,
        firstPurchaseDate: purchases[0]?.date ?? null,
      },
      items: itemRows,
      products: productRows,
      purchases: purchaseRows,
      losses,
    };
  }

  /** Every purchase, sale (per day) and count of each item, newest first. */
  async moves(organizationId?: string) {
    const { items, purchases, products, adjustments, orders } = await this.compute(organizationId);
    const recipes = new Map(
      products.filter((p) => p.recipeLines.length).map((p) => [p.id, p.recipeLines.map((l) => ({ itemId: l.stockItemId, quantity: l.quantity }))]),
    );
    const productName = new Map(products.map((p) => [p.id, p.name]));
    const moves = stockMoves({
      lots: purchases.flatMap((pu) => {
        const paid = pu.paid ? 'payé' : 'à payer';
        return pu.lots.map((l) => ({
          id: l.id,
          itemId: l.stockItemId,
          purchaseId: pu.id,
          date: pu.date,
          quantity: l.quantity,
          price: l.price,
          note: [pu.supplier, `${l.price.toFixed(2).replace('.', ',')} DT`, pu.source === 'NONE' ? 'stock de départ' : paid].filter(Boolean).join(' · '),
        }));
      }),
      sales: orders.map((o) => {
        const date = o.date ?? o.createdAt;
        return { productId: o.productId, productName: productName.get(o.productId) ?? '?', date, day: format(date, 'yyyy-MM-dd'), qty: o.quantite };
      }),
      recipes,
      adjustments: adjustments.map((a) => ({ id: a.id, itemId: a.stockItemId, date: a.date, quantity: a.quantity, reason: a.reason, note: a.note })),
    });
    const known = new Set(items.map((i) => i.id));
    return moves.filter((m) => known.has(m.itemId)).reverse();
  }

  /* ---------- Items ---------- */

  async createItem(body: { name?: string; unit?: string; kind?: StockItemKind; organizationId?: string }) {
    const name = body.name?.trim();
    if (!name) throw new BadRequestException('Nom requis');
    const unit = UNITS.includes(body.unit as (typeof UNITS)[number]) ? body.unit! : 'pc';
    return this.prisma.stockItem.create({
      data: {
        name,
        unit,
        kind: body.kind === StockItemKind.UNIT ? StockItemKind.UNIT : StockItemKind.INGREDIENT,
        organizationId: body.organizationId || (await this.defaultOrgId()),
      },
    });
  }

  async updateItem(id: string, body: { name?: string; unit?: string }) {
    const data: { name?: string; unit?: string } = {};
    if (body.name?.trim()) data.name = body.name.trim();
    if (body.unit && UNITS.includes(body.unit as (typeof UNITS)[number])) data.unit = body.unit;
    return this.prisma.stockItem.update({ where: { id }, data });
  }

  async removeItem(id: string) {
    await this.prisma.stockItem.delete({ where: { id } });
    await this.syncProductStock();
    return { ok: true };
  }

  /** Inventory count: the real remaining amount. The gap with the computed stock is saved as an adjustment. */
  async count(id: string, body: { remaining?: number; note?: string; reason?: string }, organizationId?: string) {
    const remaining = Number(body.remaining);
    if (!Number.isFinite(remaining) || remaining < 0) throw new BadRequestException('Quantité invalide');
    const item = await this.prisma.stockItem.findUnique({ where: { id } });
    if (!item) throw new NotFoundException('Article introuvable');
    const { result } = await this.compute(organizationId ?? item.organizationId ?? undefined);
    const left = result.items.get(id)?.left ?? 0;
    const gap = round3(left - remaining);
    if (Math.abs(gap) < 1e-6) return { gap: 0 };
    await this.prisma.stockAdjustment.create({
      data: {
        stockItemId: id,
        quantity: gap,
        reason: REASONS.includes(body.reason as (typeof REASONS)[number]) ? body.reason! : null,
        note: body.note?.trim() || null,
        date: new Date(),
      },
    });
    await this.syncProductStock();
    return { gap };
  }

  /**
   * Fix an old count. `remaining` = what was really counted that day (the gap is recomputed from
   * the stock just before it); `quantity` sets the gap directly (0 = cancelled, also used by « Rétablir »).
   */
  async updateAdjustment(id: string, body: { remaining?: number; quantity?: number; reason?: string | null; note?: string | null }) {
    const adj = await this.prisma.stockAdjustment.findUnique({ where: { id }, include: { stockItem: true } });
    if (!adj) throw new NotFoundException('Correction introuvable');
    let quantity = adj.quantity;
    if (body.quantity !== undefined) {
      quantity = Number(body.quantity);
      if (!Number.isFinite(quantity)) throw new BadRequestException('Quantité invalide');
    } else if (body.remaining !== undefined) {
      const remaining = Number(body.remaining);
      if (!Number.isFinite(remaining) || remaining < 0) throw new BadRequestException('Quantité invalide');
      const move = (await this.moves(adj.stockItem.organizationId ?? undefined)).find((m) => m.id === `adj-${id}`);
      const before = move ? move.after - move.delta : 0;
      quantity = round3(before - remaining);
    }
    const reason =
      body.reason === undefined ? adj.reason : REASONS.includes(body.reason as (typeof REASONS)[number]) ? body.reason : null;
    await this.prisma.stockAdjustment.update({
      where: { id },
      data: { quantity, reason, note: body.note === undefined ? adj.note : body.note?.trim() || null },
    });
    await this.syncProductStock();
    return { id, quantity, reason };
  }

  async removeAdjustment(id: string) {
    await this.prisma.stockAdjustment.delete({ where: { id } });
    await this.syncProductStock();
    return { ok: true };
  }

  /* ---------- Recipes ---------- */

  /**
   * mode RECIPE: lines as given. UNIT: the product is its own stock item (created if needed).
   * NONE: no tracking, stock typed by hand.
   */
  async setRecipe(productId: string, body: { mode?: 'RECIPE' | 'UNIT' | 'NONE'; lines?: { stockItemId: string; quantity: number }[] }) {
    const product = await this.prisma.product.findUnique({ where: { id: productId }, include: { recipeLines: { include: { stockItem: true } } } });
    if (!product) throw new NotFoundException('Produit introuvable');
    let lines: { stockItemId: string; quantity: number }[] = [];
    if (body.mode === 'UNIT') {
      const existing = product.recipeLines.find((l) => l.stockItem.kind === StockItemKind.UNIT);
      const item =
        existing?.stockItem ??
        (await this.prisma.stockItem.create({
          data: { name: product.name, unit: 'pc', kind: StockItemKind.UNIT, organizationId: product.organizationId },
        }));
      lines = [{ stockItemId: item.id, quantity: 1 }];
    } else if (body.mode !== 'NONE') {
      const seen = new Set<string>();
      for (const l of body.lines ?? []) {
        const q = Number(l.quantity);
        if (!l.stockItemId || !(q > 0) || seen.has(l.stockItemId)) continue;
        seen.add(l.stockItemId);
        lines.push({ stockItemId: l.stockItemId, quantity: q });
      }
      if (!lines.length) throw new BadRequestException('Ajoute au moins un ingrédient');
    }
    await this.prisma.$transaction([
      this.prisma.productRecipeLine.deleteMany({ where: { productId } }),
      ...lines.map((l) => this.prisma.productRecipeLine.create({ data: { productId, ...l } })),
    ]);
    await this.syncProductStock();
    return { ok: true };
  }

  /* ---------- Purchases ---------- */

  /**
   * `paid: false` = bought on credit: the expense is created now (it counts for the purchase
   * month) with source AUTRE and « À payer — » in its label, until `payPurchase`.
   */
  async createPurchase(body: {
    date?: string;
    source?: string;
    note?: string;
    supplier?: string;
    paid?: boolean;
    lines?: PurchaseLine[];
    organizationId?: string;
  }) {
    const lines = (body.lines ?? [])
      .map((l) => ({ stockItemId: l.stockItemId, quantity: Number(l.quantity), price: Number(l.price) }))
      .filter((l) => l.stockItemId && l.quantity > 0 && l.price >= 0);
    if (!lines.length) throw new BadRequestException('Ajoute au moins un article');
    const paid = body.paid !== false;
    const source = !paid ? 'AUTRE' : SOURCES.includes(body.source as (typeof SOURCES)[number]) ? body.source! : 'CAISSE';
    const items = await this.prisma.stockItem.findMany({ where: { id: { in: lines.map((l) => l.stockItemId) } } });
    if (items.length !== new Set(lines.map((l) => l.stockItemId)).size) throw new BadRequestException('Article introuvable');
    const byId = new Map(items.map((i) => [i.id, i]));
    const total = round2(lines.reduce((s, l) => s + l.price, 0));
    const date = parseLocalDay(body.date ?? null);
    const label = this.purchaseLabel(
      lines.map((l) => ({ name: byId.get(l.stockItemId)!.name, unit: byId.get(l.stockItemId)!.unit, quantity: l.quantity })),
      body.supplier,
      paid,
    );

    const expense =
      source !== 'NONE' && total > 0
        ? await this.expenses.createDailyExpense({ amount: total, label, date, source, Summary: body.note ?? null, category: 'STOCK_CAFE' })
        : null;
    try {
      const purchase = await this.prisma.stockPurchase.create({
        data: {
          date,
          source,
          note: body.note?.trim() || null,
          supplier: body.supplier?.trim() || null,
          paid,
          organizationId: body.organizationId || items[0].organizationId || (await this.defaultOrgId()),
          dailyExpenseId: expense?.id ?? null,
          lots: { create: lines.map((l) => ({ stockItemId: l.stockItemId, quantity: l.quantity, price: l.price })) },
        },
      });
      await this.syncProductStock();
      return { ...purchase, total, expenseId: expense?.id ?? null };
    } catch (e) {
      if (expense) await this.prisma.dailyExpense.delete({ where: { id: expense.id } }).catch(() => undefined);
      throw e;
    }
  }

  async removePurchase(id: string) {
    const purchase = await this.prisma.stockPurchase.findUnique({ where: { id } });
    if (!purchase) throw new NotFoundException('Achat introuvable');
    await this.prisma.$transaction(async (tx) => {
      await tx.stockPurchase.delete({ where: { id } });
      if (purchase.dailyExpenseId) {
        await tx.coffreEntry.deleteMany({ where: { dailyExpenseId: purchase.dailyExpenseId } });
        await tx.dailyExpense.delete({ where: { id: purchase.dailyExpenseId } });
      }
    });
    await this.syncProductStock();
    return { ok: true };
  }

  private purchaseLabel(lines: { name: string; unit: string; quantity: number }[], supplier: string | null | undefined, paid: boolean) {
    const what = lines.map((l) => `${l.name} ${qtyLabel(l.quantity, l.unit)}`).join(', ');
    const who = supplier?.trim() ? ` (${supplier.trim()})` : '';
    return `${paid ? '' : DUE_PREFIX}Achat stock — ${what}${who}`.slice(0, 180);
  }

  /**
   * Supplier paid: the expense moves to the day the money left and its real source;
   * « pour quel mois » keeps it in the purchase month.
   */
  async payPurchase(id: string, body: { source?: string; date?: string }) {
    const purchase = await this.prisma.stockPurchase.findUnique({ where: { id }, include: { lots: { include: { stockItem: true } } } });
    if (!purchase) throw new NotFoundException('Achat introuvable');
    if (purchase.paid) throw new BadRequestException('Achat déjà payé');
    const source = PAY_SOURCES.includes(body.source as (typeof PAY_SOURCES)[number]) ? body.source! : 'CAISSE';
    const paidAt = parseLocalDay(body.date ?? null);
    await this.prisma.stockPurchase.update({ where: { id }, data: { paid: true, paidAt, source } });
    if (purchase.dailyExpenseId) {
      await this.expenses.updateDailyExpense(purchase.dailyExpenseId, {
        source,
        date: paidAt,
        forMonth: monthOf(purchase.date),
        label: this.purchaseLabel(
          purchase.lots.map((l) => ({ name: l.stockItem.name, unit: l.stockItem.unit, quantity: l.quantity })),
          purchase.supplier,
          true,
        ),
      });
    }
    return { ok: true };
  }

  /**
   * Correct a purchase: date, supplier, note, quantity / price of its lots, paid or not.
   * Stock, average cost and the expense follow.
   */
  async updatePurchase(
    id: string,
    body: {
      date?: string;
      supplier?: string | null;
      note?: string | null;
      paid?: boolean;
      source?: string;
      lines?: { lotId: string; quantity: number; price: number }[];
    },
  ) {
    const purchase = await this.prisma.stockPurchase.findUnique({ where: { id }, include: { lots: { include: { stockItem: true } } } });
    if (!purchase) throw new NotFoundException('Achat introuvable');
    const changes = new Map((body.lines ?? []).map((l) => [l.lotId, { quantity: Number(l.quantity), price: Number(l.price) }]));
    for (const [lotId, c] of changes) {
      if (!purchase.lots.some((l) => l.id === lotId)) throw new BadRequestException('Ligne introuvable');
      if (!(c.quantity > 0) || !(c.price >= 0)) throw new BadRequestException('Quantité ou prix invalide');
    }
    const lots = purchase.lots.map((l) => ({ ...l, ...(changes.get(l.id) ?? {}) }));
    const total = round2(lots.reduce((s, l) => s + l.price, 0));
    const date = body.date ? parseLocalDay(body.date) : purchase.date;
    const supplier = body.supplier !== undefined ? body.supplier?.trim() || null : purchase.supplier;
    const paid = body.paid ?? purchase.paid;
    const wasNone = purchase.source === 'NONE';
    const source = !paid
      ? 'AUTRE'
      : body.source && SOURCES.includes(body.source as (typeof SOURCES)[number])
        ? body.source
        : purchase.paid
          ? purchase.source
          : 'CAISSE';
    // Paid later keeps its pay day; anything else is paid on the purchase day
    const paidAt = paid && purchase.paid ? purchase.paidAt : null;

    await this.prisma.$transaction([
      ...lots
        .filter((l) => changes.has(l.id))
        .map((l) => this.prisma.stockLot.update({ where: { id: l.id }, data: { quantity: l.quantity, price: l.price } })),
      this.prisma.stockPurchase.update({
        where: { id },
        data: {
          date,
          supplier,
          note: body.note !== undefined ? body.note?.trim() || null : undefined,
          paid,
          paidAt,
          source,
        },
      }),
    ]);

    const label = this.purchaseLabel(
      lots.map((l) => ({ name: l.stockItem.name, unit: l.stockItem.unit, quantity: l.quantity })),
      supplier,
      paid,
    );
    const expense = {
      amount: total,
      label,
      source: source === 'NONE' ? 'AUTRE' : source,
      date: paidAt ?? date,
      forMonth: paidAt ? monthOf(date) : null,
    };
    if (purchase.dailyExpenseId && total > 0 && !(source === 'NONE')) {
      await this.expenses.updateDailyExpense(purchase.dailyExpenseId, expense);
    } else if (!purchase.dailyExpenseId && total > 0 && source !== 'NONE' && !wasNone) {
      const created = await this.expenses.createDailyExpense({ ...expense, category: 'STOCK_CAFE' });
      await this.prisma.stockPurchase.update({ where: { id }, data: { dailyExpenseId: created.id } });
    }
    await this.syncProductStock();
    return { ok: true, total };
  }

  /* ---------- Product stock ---------- */

  /**
   * Products with a recipe get their stock from the ingredients, and their buying price from
   * the purchases (so every margin and check uses the same cost as Produits). Called after every
   * sale, purchase, count or recipe change. Runs one at a time; a call during a run queues one more.
   */
  syncProductStock(): Promise<void> {
    if (this.syncing) {
      this.syncAgain = true;
      return this.syncing;
    }
    this.syncing = (async () => {
      do {
        this.syncAgain = false;
        try {
          await this.syncOnce();
        } catch (e) {
          this.log.warn(`Stock sync failed: ${(e as Error).message}`);
        }
      } while (this.syncAgain);
    })().finally(() => {
      this.syncing = null;
    });
    return this.syncing;
  }

  private async syncOnce() {
    const orgs = await this.prisma.product.findMany({
      where: { recipeLines: { some: {} } },
      select: { organizationId: true },
      distinct: ['organizationId'],
    });
    for (const { organizationId } of orgs) {
      const { products, result } = await this.compute(organizationId ?? undefined);
      for (const p of products) {
        const r = result.products.get(p.id);
        if (!r) continue;
        const stock = Math.max(0, r.possible);
        // The price typed on the product long ago goes stale once purchases are recorded
        const cost = r.unitCost > 0 ? round3(r.unitCost) : p.purchasePrice;
        if (stock === p.stock && cost === p.purchasePrice) continue;
        await this.prisma.product.update({ where: { id: p.id }, data: { stock, purchasePrice: cost } });
        if (stock !== p.stock) this.events.sendProductUpdated({ type: 'product_updated', productId: p.id, name: p.name, stock });
      }
    }
  }

  private async defaultOrgId() {
    const org = await this.prisma.organization.findFirst({ orderBy: { createdAt: 'asc' }, select: { id: true } });
    return org?.id ?? null;
  }
}
