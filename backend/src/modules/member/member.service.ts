import {
  Injectable,
  HttpStatus,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { orderUnitPrice } from '../product/order-price';
import { PrismaService } from '../../../database/prisma.service';
import { firstVisitTodayIds, newClientsTodayCount } from './first-visit';
import { AddMemberDto } from './dtos/createMember.dto';
import { UpdateMemberDto } from './dtos/updateMember.dto';
import {
  Prisma,
  Member,
  ProductOrderStatus,
  Subscription,
  LedgerKind,
  MemberProfileType,
} from '@prisma/client';
import { PaginatedResult } from 'common/dtos/PaginatedOutputDto';
import { createPaginator } from 'prisma-pagination';
import { ErrorCode, GeneralException } from '@/exceptions';
import { MemberEntity } from './entities/member.entity';
import { createMember, parseMemberRef } from './member-ref';
import { localDayKey } from '../../../common/parse-local-day';
import {
  startOfWeek,
  startOfDay,
  endOfDay,
  addWeeks,
  format,
  getHours,
  getDay,
  isSameDay,
} from 'date-fns';
import { SyncOutboxService } from '../erp-sync/sync-outbox.service';

@Injectable()
export class MemberService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly syncOutbox: SyncOutboxService,
  ) {}

  private async nextVisitorNumber(organizationId: string): Promise<number> {
    const last = await this.prisma.member.findFirst({
      where: { organizationId, visitorNumber: { not: null } },
      orderBy: { visitorNumber: 'desc' },
      select: { visitorNumber: true },
    });
    return (last?.visitorNumber || 0) + 1;
  }

  private async assertCanJoinGroup(groupId: string, excludeMemberId?: string) {
    const group = await this.prisma.memberGroup.findUnique({
      where: { id: groupId },
      include: { _count: { select: { members: true } } },
    });
    if (!group) throw new BadRequestException('Groupe introuvable');
    let count = group._count.members;
    if (excludeMemberId) {
      const current = await this.prisma.member.findUnique({
        where: { id: excludeMemberId },
        select: { groupId: true },
      });
      if (current?.groupId === groupId) return;
    }
    if (count >= group.maxMembers) {
      throw new BadRequestException(
        `Groupe plein (${group.maxMembers} membres max)`,
      );
    }
  }

  /**
   * Create a new member.
   * @param addMemberDto - Data to create a member.
   * @returns The created member.
   */
  async create(addMemberDto: AddMemberDto): Promise<MemberEntity> {
    try {
      if (addMemberDto.groupId) {
        await this.assertCanJoinGroup(addMemberDto.groupId);
      }
      let organizationId = (addMemberDto as { organizationId?: string })
        .organizationId;
      if (!organizationId) {
        const org = await this.prisma.organization.findFirst({
          orderBy: { createdAt: 'asc' },
          select: { id: true },
        });
        if (!org) {
          throw new BadRequestException('Aucune organisation configurée');
        }
        organizationId = org.id;
      }
      const visitorNumber = await this.nextVisitorNumber(organizationId);
      const member = await createMember(this.prisma, {
        data: {
          ...addMemberDto,
          organizationId,
          isActive: true,
          showInDirectory: true,
          plan: addMemberDto.plan || Subscription.Journal,
          visitorNumber,
        },
        include: { group: true },
      });
      await this.syncOutbox.enqueue('member', member.id, 'CREATE');
      return new MemberEntity(member);
    } catch (error) {
      throw new GeneralException(
        HttpStatus.BAD_REQUEST,
        ErrorCode.ALREADY_EXIST,
        `Failed to create member: ${(error as Error).message}`,
      );
    }
  }

  /**
   * Fetch all members.
   * @returns List of members.
   */
  async findAll(organizationId?: string): Promise<MemberEntity[]> {
    const members = await this.prisma.member.findMany({
      where: {
        deletedAt: null,
        ...(organizationId ? { organizationId } : {}),
      },
      include: { group: true },
      orderBy: { createdAt: 'desc' },
    });
    return members.map((member) => new MemberEntity(member));
  }

  /** Distinct member IDs with a currently active (non-exhausted) abonnement. */
  private async activeAbonnementMemberIds(
    organizationId?: string,
  ): Promise<Set<string>> {
    const now = new Date();
    const abos = await this.prisma.abonnement.findMany({
      where: {
        isReservation: false,
        registredDate: { lte: now },
        OR: [{ leaveDate: null }, { leaveDate: { gt: now } }],
        ...(organizationId ? { members: { organizationId } } : {}),
      },
      select: {
        memberID: true,
        hoursQuota: true,
        hoursUsed: true,
        price: { select: { billingUnit: true, durationHours: true } },
      },
    });
    const ids = new Set<string>();
    for (const a of abos) {
      if (a.price?.billingUnit === 'HOURLY') {
        const quota = a.hoursQuota || a.price.durationHours || 0;
        if (quota > 0 && (a.hoursUsed || 0) >= quota) continue;
      }
      ids.add(a.memberID);
    }
    return ids;
  }

  /** Member IDs currently checked in (open journal visit today). */
  private async presentMemberIds(organizationId?: string): Promise<Set<string>> {
    const now = new Date();
    const rows = await this.prisma.journal.findMany({
      where: {
        isReservation: false,
        leaveTime: null,
        memberID: { not: null },
        registredTime: { gte: startOfDay(now), lte: endOfDay(now) },
        ...(organizationId
          ? { members: { organizationId, deletedAt: null } }
          : {}),
      },
      select: { memberID: true },
      distinct: ['memberID'],
    });
    return new Set(
      rows.map((r) => r.memberID).filter((id): id is string => !!id),
    );
  }

  async stats(organizationId?: string) {
    const orgWhere = organizationId ? { organizationId } : {};
    const [total, activeIds, presentIds, newToday] = await Promise.all([
      this.prisma.member.count({
        where: { deletedAt: null, ...orgWhere },
      }),
      this.activeAbonnementMemberIds(organizationId),
      this.presentMemberIds(organizationId),
      newClientsTodayCount(this.prisma, organizationId),
    ]);
    return {
      total,
      activeAbonnements: activeIds.size,
      presentNow: presentIds.size,
      newToday,
    };
  }

  /**
   * Paginated fetch of members.
   * @param where - Filter criteria.
   * @param orderBy - Sort order.
   * @param page - Page number.
   * @param perPage - Items per page.
   * @returns Paginated result of members.
   */
  async findMany({
    where,
    orderBy = { createdAt: 'desc' },
    page = 1,
    perPage = 20,
    search,
    groupId,
    status,
    memberIds,
    organizationId,
    profileType,
    returnStatus,
    offer,
  }: {
    where?: Prisma.MemberWhereInput;
    orderBy?: Prisma.MemberOrderByWithRelationInput;
    page?: number;
    perPage?: number;
    search?: string;
    groupId?: string;
    status?: string;
    memberIds?: string[];
    organizationId?: string;
    /** STUDENT | PUPIL | PRO | none */
    profileType?: string;
    /** BACK | ONCE | AWAY */
    returnStatus?: string;
    /** with | without (personal or group discount) */
    offer?: string;
  }): Promise<PaginatedResult<MemberEntity>> {
    const pageNum = Math.max(1, Number(page) || 1);
    const perPageNum = Math.min(100, Math.max(1, Number(perPage) || 20));

    const base: Prisma.MemberWhereInput = {
      deletedAt: null,
      ...(organizationId ? { organizationId } : {}),
      ...where,
    };

    if (groupId === 'none') base.groupId = null;
    else if (groupId && groupId !== 'all') base.groupId = groupId;

    const and: Prisma.MemberWhereInput[] = [];
    if (profileType === 'none') base.profileType = null;
    else if (profileType && (Object.values(MemberProfileType) as string[]).includes(profileType)) {
      base.profileType = profileType as MemberProfileType;
    }
    if (offer === 'with' || offer === 'without') {
      const has: Prisma.MemberWhereInput = {
        OR: [
          { discountForfait: { gt: 0 } },
          { discountOpenSpace: { gt: 0 } },
          { discountSalle: { gt: 0 } },
          { discountAbonnement: { gt: 0 } },
          {
            group: {
              OR: [
                { discountForfait: { gt: 0 } },
                { discountOpenSpace: { gt: 0 } },
                { discountSalle: { gt: 0 } },
                { discountAbonnement: { gt: 0 } },
              ],
            },
          },
        ],
      };
      and.push(offer === 'with' ? has : { NOT: has });
    }
    if (and.length) base.AND = and;

    const q = search?.trim();
    if (q) {
      const asNum = /^#?\d+$/.test(q) ? Number(q.replace('#', '')) : null;
      const ref = parseMemberRef(q);
      const or: Prisma.MemberWhereInput[] = [
        { firstName: { contains: q, mode: 'insensitive' } },
        { lastName: { contains: q, mode: 'insensitive' } },
        { phone: { contains: q } },
        { email: { contains: q, mode: 'insensitive' } },
      ];
      if (asNum != null && asNum <= 2_147_483_647) or.push({ visitorNumber: asNum });
      if (ref) or.push({ ref });
      base.OR = or;
    }

    const intersectIds = (ids: string[]) => {
      if (!ids.length) {
        base.id = { in: ['__none__'] };
        return;
      }
      if (memberIds?.length) {
        const set = new Set(ids);
        const next = memberIds.filter((id) => set.has(id));
        base.id = { in: next.length ? next : ['__none__'] };
      } else {
        base.id = { in: ids };
      }
    };

    if (memberIds?.length && (!status || status === 'all')) {
      base.id = { in: memberIds };
    }

    if (status && status !== 'all') {
      if (status === 'present') {
        const present = await this.presentMemberIds(organizationId);
        intersectIds([...present]);
      } else if (status === 'absent') {
        const present = await this.presentMemberIds(organizationId);
        if (memberIds?.length) {
          base.id = {
            in: memberIds.filter((id) => !present.has(id)),
          };
        } else if (present.size) {
          base.NOT = { id: { in: [...present] } };
        }
      } else if (status === 'abonne') {
        const active = await this.activeAbonnementMemberIds(organizationId);
        intersectIds([...active]);
      } else if (status === 'expired') {
        const [active, anyAbo] = await Promise.all([
          this.activeAbonnementMemberIds(organizationId),
          this.prisma.abonnement.findMany({
            where: {
              isReservation: false,
              ...(organizationId ? { members: { organizationId } } : {}),
            },
            select: { memberID: true },
            distinct: ['memberID'],
          }),
        ]);
        const expiredIds = anyAbo
          .map((a) => a.memberID)
          .filter((id) => !active.has(id));
        intersectIds(expiredIds);
      } else if (status === 'visiteur') {
        const active = await this.activeAbonnementMemberIds(organizationId);
        if (memberIds?.length) {
          base.id = {
            in: memberIds.filter((id) => !active.has(id)),
          };
        } else {
          base.plan = { not: Subscription.Membership };
          if (active.size) {
            base.NOT = { id: { in: [...active] } };
          }
        }
      }
    }

    if (returnStatus && ['BACK', 'ONCE', 'AWAY'].includes(returnStatus)) {
      const stats = await this.visitStats(organizationId);
      intersectIds([...stats].filter(([, v]) => v.status === returnStatus).map(([id]) => id));
    }

    // An exact reference comes first, whatever the sort
    const refHit = await this.refHit(search, base, pageNum);

    const paginate = createPaginator({ perPage: perPageNum });
    const paginatedResult = await paginate(
      this.prisma.member,
      {
        where: base,
        orderBy,
        include: { group: true },
      },
      { page: pageNum },
    );
    if (refHit) {
      paginatedResult.data = [
        refHit,
        ...paginatedResult.data.filter((m: { id: string }) => m.id !== refHit.id),
      ].slice(0, perPageNum);
    }
    const pageIds = paginatedResult.data.map((m: { id: string }) => m.id);
    const [newToday, stats] = await Promise.all([
      firstVisitTodayIds(this.prisma, pageIds),
      this.visitStats(organizationId, pageIds),
    ]);
    return {
      data: paginatedResult.data.map((member: { id: string }) => {
        const st = stats.get(member.id);
        return new MemberEntity({
          ...member,
          isFirstVisitToday: newToday.has(member.id),
          visitDays: st?.days ?? 0,
          lastVisitAt: st?.last ?? null,
          returnStatus: st?.status ?? 'NONE',
        } as Partial<MemberEntity>);
      }),
      meta: paginatedResult.meta,
    };
  }

  /** Member whose reference is exactly the search text, within the same filters (first page only). */
  private async refHit(search: string | undefined, where: Prisma.MemberWhereInput, page: number) {
    const ref = parseMemberRef(search);
    if (!ref || page > 1) return null;
    return this.prisma.member.findFirst({ where: { AND: [where, { ref }] }, include: { group: true } });
  }

  /**
   * Visit days, last visit and return status per member:
   * ONCE = one visit day, AWAY = several days but none in the last 14, BACK = otherwise.
   */
  private async visitStats(organizationId?: string, ids?: string[]) {
    const rows = await this.prisma.journal.findMany({
      where: {
        isReservation: false,
        hiddenAt: null,
        registredTime: { lte: new Date() },
        memberID: ids ? { in: ids } : { not: null },
        ...(organizationId ? { members: { organizationId } } : {}),
      },
      select: { memberID: true, registredTime: true },
    });
    const quiet = Date.now() - 14 * 86_400_000;
    const acc = new Map<string, { daySet: Set<string>; last: Date }>();
    for (const r of rows) {
      const a = acc.get(r.memberID!) ?? { daySet: new Set<string>(), last: r.registredTime };
      a.daySet.add(localDayKey(r.registredTime));
      if (r.registredTime > a.last) a.last = r.registredTime;
      acc.set(r.memberID!, a);
    }
    const out = new Map<string, { days: number; last: Date; status: 'BACK' | 'ONCE' | 'AWAY' }>();
    for (const [id, a] of acc) {
      const days = a.daySet.size;
      out.set(id, {
        days,
        last: a.last,
        status: days <= 1 ? 'ONCE' : a.last.getTime() < quiet ? 'AWAY' : 'BACK',
      });
    }
    return out;
  }

  /**
   * Find a specific member by ID.
   * @param id - Member ID.
   * @returns The found member or null.
   */
  async findOne(id: string): Promise<MemberEntity | null> {
    try {
      const member = await this.prisma.member.findUnique({
        where: { id },
        include: { group: true },
      });
      return new MemberEntity(member);
    } catch (error) {
      throw new GeneralException(
        HttpStatus.NOT_FOUND,
        ErrorCode.NOT_FOUND,
        `Member with ID ${id} not found.`,
      );
    }
  }

  async insights(id: string) {
    const member = await this.prisma.member.findUnique({ where: { id } });
    if (!member) throw new NotFoundException('Membre introuvable');

    const [journals, orders, abos, seatEvents] = await Promise.all([
      this.prisma.journal.findMany({
        where: { memberID: id, isReservation: false },
        include: { prices: true },
        orderBy: { registredTime: 'desc' },
      }),
      this.prisma.dailyProduct.findMany({
        where: {
          OR: [{ memberId: id }, { externalRef: id }],
          status: { not: ProductOrderStatus.CANCELLED },
        },
        include: { product: true },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.abonnement.findMany({
        where: { memberID: id },
        include: { price: true },
        orderBy: { registredDate: 'desc' },
      }),
      this.prisma.opsEvent.findMany({
        where: {
          memberId: id,
          type: {
            in: [
              'seat.assigned',
              'seat.claimed',
              'seat_claimed',
              'seat.moved',
              'seat_moved',
              'seat.released',
            ],
          },
        },
        orderBy: { occurredAt: 'asc' },
        take: 500,
      }),
    ]);

    const weekdayNames = [
      'Dimanche',
      'Lundi',
      'Mardi',
      'Mercredi',
      'Jeudi',
      'Vendredi',
      'Samedi',
    ];
    const dayCounts = Array.from({ length: 7 }, () => 0);
    const hourCounts = Array.from({ length: 24 }, () => 0);
    const durations: number[] = [];
    let visitHours = 0;
    let spendVisits = 0;

    for (const j of journals) {
      const start = new Date(j.registredTime);
      dayCounts[getDay(start)] += 1;
      hourCounts[getHours(start)] += 1;
      spendVisits += j.payedAmount || 0;
      const end = j.leaveTime
        ? new Date(j.leaveTime)
        : j.prices?.durationHours
        ? new Date(start.getTime() + j.prices.durationHours * 3600_000)
        : null;
      if (end && end > start) {
        const mins = (end.getTime() - start.getTime()) / 60_000;
        durations.push(mins);
        visitHours += mins / 60;
      }
    }

    const spendCafe = orders.reduce(
      (s, o) => s + orderUnitPrice(o) * o.quantite,
      0,
    );
    const spendSubs = abos.reduce((s, a) => s + (a.payedAmount || 0), 0);

    const countMode = (arr: (string | null | undefined)[]) => {
      const map = new Map<string, number>();
      for (const v of arr) {
        if (!v) continue;
        map.set(v, (map.get(v) || 0) + 1);
      }
      let best: string | null = null;
      let n = 0;
      for (const [k, c] of map) {
        if (c > n) {
          best = k;
          n = c;
        }
      }
      return best;
    };

    const typicalDays = dayCounts
      .map((count, weekday) => ({
        weekday,
        label: weekdayNames[weekday],
        count,
      }))
      .filter((d) => d.count > 0)
      .sort((a, b) => b.count - a.count);

    let typicalArrivalHour: number | null = null;
    let maxH = 0;
    hourCounts.forEach((c, h) => {
      if (c > maxH) {
        maxH = c;
        typicalArrivalHour = h;
      }
    });

    const typicalDurationMin =
      durations.length > 0
        ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length)
        : null;

    const weekStart = startOfWeek(new Date(), { weekStartsOn: 1 });
    const weekly = Array.from({ length: 8 }, (_, i) => {
      const start = addWeeks(weekStart, -i);
      const end = addWeeks(start, 1);
      const weekJ = journals.filter((j) => {
        const t = new Date(j.registredTime);
        return t >= start && t < end;
      });
      const weekO = orders.filter((o) => {
        const t = new Date(o.createdAt);
        return t >= start && t < end;
      });
      const hours = weekJ.reduce((s, j) => {
        const a = new Date(j.registredTime);
        const b = j.leaveTime ? new Date(j.leaveTime) : null;
        if (!b || b <= a) return s;
        return s + (b.getTime() - a.getTime()) / 3600_000;
      }, 0);
      const spend =
        weekJ.reduce((s, j) => s + (j.payedAmount || 0), 0) +
        weekO.reduce(
          (s, o) => s + orderUnitPrice(o) * o.quantite,
          0,
        );
      return {
        weekStart: start.toISOString(),
        label: format(start, 'dd/MM'),
        visits: weekJ.length,
        hours: Math.round(hours * 10) / 10,
        spend: Math.round(spend * 10) / 10,
      };
    }).reverse();

    const seatLabelOf = (e: (typeof seatEvents)[number]) => {
      const meta = (e.meta || {}) as Record<string, unknown>;
      return (
        e.seatId ||
        (typeof meta.toSeat === 'string' ? meta.toSeat : null) ||
        null
      );
    };
    const spaceNameOf = (e: (typeof seatEvents)[number]) => {
      const meta = (e.meta || {}) as Record<string, unknown>;
      return typeof meta.spaceName === 'string' ? meta.spaceName : null;
    };
    const seatsForVisit = (j: (typeof journals)[number]) => {
      const start = new Date(j.registredTime).getTime() - 2 * 60_000;
      const end =
        (j.leaveTime ? new Date(j.leaveTime).getTime() : Date.now()) +
        2 * 60_000;
      const dayEvents = seatEvents.filter((e) => {
        if (e.journalId && e.journalId === j.id) return true;
        const t = e.occurredAt.getTime();
        return t >= start && t <= end;
      });
      const path: {
        label: string;
        spaceName: string | null;
        at: string;
        kind: string;
      }[] = [];
      for (const e of dayEvents) {
        const label = seatLabelOf(e);
        if (!label) continue;
        if (path[path.length - 1]?.label === label) continue;
        path.push({
          label,
          spaceName: spaceNameOf(e),
          at: e.occurredAt.toISOString(),
          kind: e.type,
        });
      }
      const changes = dayEvents
        .filter((e) => e.type === 'seat.moved' || e.type === 'seat_moved')
        .map((e) => {
          const meta = (e.meta || {}) as Record<string, unknown>;
          return {
            from:
              (typeof meta.fromSeat === 'string' && meta.fromSeat) || null,
            to: seatLabelOf(e),
            at: e.occurredAt.toISOString(),
            spaceName: spaceNameOf(e),
          };
        });
      return {
        seats: path.map((p) => p.label),
        lastSeat: path[path.length - 1]?.label || null,
        lastSpace: path[path.length - 1]?.spaceName || null,
        changes,
      };
    };

    return {
      member: {
        ...new MemberEntity(member),
        hasPin: !!member.pinHash,
        passwordHash: undefined,
        pinHash: undefined,
      },
      totals: {
        visits: journals.length,
        hours: Math.round(visitHours * 10) / 10,
        spendVisits: Math.round(spendVisits * 10) / 10,
        spendCafe: Math.round(spendCafe * 10) / 10,
        spendSubscriptions: Math.round(spendSubs * 10) / 10,
        spendTotal: Math.round((spendVisits + spendCafe + spendSubs) * 10) / 10,
      },
      routine: {
        typicalDays,
        typicalArrivalHour,
        typicalDurationMin,
        favoriteSeat: countMode(
          seatEvents.map((e) => seatLabelOf(e)).filter(Boolean) as string[],
        ),
        favoriteProduct: countMode(orders.map((o) => o.product?.name)),
        favoriteForfait: countMode(journals.map((j) => j.prices?.name)),
      },
      weekly,
      recentVisits: journals.slice(0, 30).map((j) => {
        const seat = seatsForVisit(j);
        return {
          id: j.id,
          registredTime: j.registredTime,
          leaveTime: j.leaveTime,
          payedAmount: j.payedAmount,
          isPayed: j.isPayed,
          forfait: j.prices?.name || null,
          seats: seat.seats,
          lastSeat: seat.lastSeat,
          lastSpace: seat.lastSpace,
          seatChanges: seat.changes,
        };
      }),
      recentOrders: orders.slice(0, 20).map((o) => ({
        id: o.id,
        createdAt: o.createdAt,
        productName: o.product?.name || 'Produit',
        quantity: o.quantite,
        amount: orderUnitPrice(o) * o.quantite,
        isPayed: o.isPayed,
      })),
      subscriptions: abos.map((a) => ({
        id: a.id,
        name: a.price?.name || 'Abonnement',
        registredDate: a.registredDate,
        leaveDate: a.leaveDate,
        payedAmount: a.payedAmount,
        isPayed: a.isPayed,
      })),
    };
  }

  /**
   * Search members by criteria.
   * @param criteria - Search criteria (e.g., createdAt, isActive).
   * @returns List of members matching the criteria.
   */
  async findByCriteria(criteria: Prisma.MemberWhereInput): Promise<Member[]> {
    return this.prisma.member.findMany({
      where: { ...criteria, deletedAt: null },
    });
  }

  /**
   * Update a member's information.
   * @param id - Member ID.
   * @param updateMemberDto - Data to update the member.
   * @returns The updated member.
   */
  async update(
    id: string,
    updateMemberDto: UpdateMemberDto,
  ): Promise<MemberEntity> {
    try {
      if (updateMemberDto.groupId) {
        await this.assertCanJoinGroup(updateMemberDto.groupId, id);
      }
      const member = await this.prisma.member.update({
        where: { id },
        data: {
          ...updateMemberDto,
          ...(updateMemberDto.profileType ? { profileTypeAt: new Date() } : {}),
          ...(updateMemberDto.heardFrom ? { heardFromAskedAt: new Date() } : {}),
        },
        include: { group: true },
      });
      await this.syncOutbox.enqueue('member', member.id, 'UPDATE');
      return new MemberEntity(member);
    } catch (error) {
      throw new GeneralException(
        HttpStatus.BAD_REQUEST,
        ErrorCode.UPDATE_FAILED,
        `Failed to update member: ${(error as Error).message}`,
      );
    }
  }

  /**
   * Soft-delete a member: hidden everywhere and signed out, but journals,
   * payments and subscriptions keep pointing at the row (hard delete is
   * blocked by those foreign keys and would wipe history).
   * @param id - Member ID.
   * @returns The deleted member.
   */
  async remove(id: string): Promise<MemberEntity> {
    const existing = await this.prisma.member.findUnique({ where: { id } });
    if (!existing || existing.deletedAt) {
      throw new NotFoundException('Membre introuvable');
    }
    const member = await this.prisma.$transaction(async (tx) => {
      await tx.memberLoginToken.deleteMany({ where: { memberId: id } });
      await tx.pushSubscription.deleteMany({ where: { memberId: id } });
      await tx.communityNote.deleteMany({ where: { memberId: id } });
      return tx.member.update({
        where: { id },
        data: {
          deletedAt: new Date(),
          isActive: false,
          showInDirectory: false,
          // Free the per-org unique phone so the person can register again
          phone: null,
          pinHash: null,
          passwordHash: null,
          groupId: null,
          todayFocus: null,
          todayFocusAt: null,
        },
      });
    });
    return new MemberEntity(member);
  }

  async listLedger(memberId: string) {
    const member = await this.prisma.member.findUnique({
      where: { id: memberId },
    });
    if (!member) throw new NotFoundException('Membre introuvable');

    const [rows, journals, abos] = await Promise.all([
      this.prisma.memberLedger.findMany({
        where: { memberId },
        orderBy: { createdAt: 'desc' },
        take: 80,
      }),
      this.prisma.journal.findMany({
        where: { memberID: memberId, isReservation: false },
        include: { prices: true },
        orderBy: { registredTime: 'desc' },
        take: 40,
      }),
      this.prisma.abonnement.findMany({
        where: { memberID: memberId, isPayed: false },
        include: { price: true },
        orderBy: { registredDate: 'desc' },
        take: 20,
      }),
    ]);

    const visitOf = (j: (typeof journals)[number]) => {
      const catalog = Number(j.prices?.price ?? 0);
      const dueOrPaid = Number(j.payedAmount ?? catalog);
      // Unpaid: payedAmount is the remised amount due. Paid: what was received.
      const amount = j.isPayed ? dueOrPaid : dueOrPaid || catalog;
      return {
        id: j.id,
        forfait: j.prices?.name || null,
        amount,
        catalogPrice: catalog || null,
        isPayed: j.isPayed,
        isOpen: !j.leaveTime,
        registredTime: j.registredTime.toISOString(),
        leaveTime: j.leaveTime ? j.leaveTime.toISOString() : null,
      };
    };

    const today = journals.find((j) =>
      isSameDay(j.registredTime, new Date()),
    );
    const unpaidVisits = journals
      .filter((j) => !j.isPayed && j.id !== today?.id)
      .map(visitOf);

    const journalById = new Map(journals.map((j) => [j.id, j]));
    const entries = rows.map((r) => {
      const j = r.journalId ? journalById.get(r.journalId) : undefined;
      return {
        ...r,
        forfaitName: j?.prices?.name || null,
        visitDate: j?.registredTime?.toISOString() || null,
        visitIsPayed: j?.isPayed ?? null,
      };
    });

    const open = rows.filter((r) => !r.settled);
    const ledgerCredit = open
      .filter((r) => r.kind === LedgerKind.CREDIT)
      .reduce((s, r) => s + r.amount, 0);
    const ledgerAvoir = open
      .filter((r) => r.kind === LedgerKind.ECHEANCE)
      .reduce((s, r) => s + r.amount, 0);
    const linkedJournalIds = new Set(
      open.filter((r) => r.journalId).map((r) => r.journalId as string),
    );
    const unpaidVisitSum = journals
      .filter((j) => !j.isPayed && !linkedJournalIds.has(j.id))
      .reduce(
        (s, j) => s + Number(j.payedAmount ?? j.prices?.price ?? 0),
        0,
      );
    const unpaidAboSum = abos.reduce((s, a) => {
      const catalog = Number(a.amountDue ?? a.price?.price ?? 0);
      const paid = Number(a.payedAmount ?? 0);
      // payedAmount = already received; remaining = catalog − paid
      const remaining = Math.max(0, catalog - paid);
      // Legacy: unpaid with payedAmount == catalog means nothing received yet
      if (!a.isPayed && paid > 0 && paid >= catalog - 0.009) {
        return s + catalog;
      }
      return s + (a.isPayed ? 0 : remaining || catalog);
    }, 0);
    const owedByMember = ledgerCredit + unpaidVisitSum + unpaidAboSum;
    const owedToMember = ledgerAvoir;

    return {
      entries,
      owedByMember,
      owedToMember,
      net: owedByMember - owedToMember,
      todayVisit: today ? visitOf(today) : null,
      unpaidVisits,
      unpaidAbos: abos.map((a) => {
        const catalog = Number(a.amountDue ?? a.price?.price ?? 0);
        const paid = Number(a.payedAmount ?? 0);
        let remaining = Math.max(0, catalog - paid);
        if (!a.isPayed && paid > 0 && paid >= catalog - 0.009) {
          remaining = catalog;
        } else if (!a.isPayed && paid <= 0) {
          remaining = catalog;
        }
        return {
          id: a.id,
          name: a.price?.name || 'Abonnement',
          amount: remaining || catalog,
          catalogPrice: catalog,
          payedAmount: paid,
          remaining,
          registredDate: a.registredDate.toISOString(),
          paymentRemindAt: a.paymentRemindAt
            ? a.paymentRemindAt.toISOString()
            : null,
        };
      }),
    };
  }

  /**
   * Merge source member into target: move all related data, then delete source.
   */
  async mergeMembers(targetId: string, sourceId: string) {
    if (targetId === sourceId) {
      throw new BadRequestException('Choisissez deux profils différents');
    }
    const [target, source] = await Promise.all([
      this.prisma.member.findUnique({ where: { id: targetId } }),
      this.prisma.member.findUnique({ where: { id: sourceId } }),
    ]);
    if (!target || !source) {
      throw new NotFoundException('Membre introuvable');
    }
    if (target.organizationId !== source.organizationId) {
      throw new BadRequestException(
        'Les deux profils doivent être dans la même organisation',
      );
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.journal.updateMany({
        where: { memberID: sourceId },
        data: { memberID: targetId },
      });
      await tx.abonnement.updateMany({
        where: { memberID: sourceId },
        data: { memberID: targetId },
      });
      await tx.reservation.updateMany({
        where: { memberID: sourceId },
        data: { memberID: targetId },
      });
      await tx.seatBooking.updateMany({
        where: { memberId: sourceId },
        data: { memberId: targetId },
      });
      await tx.visitRequest.updateMany({
        where: { memberId: sourceId },
        data: { memberId: targetId },
      });
      await tx.dailyProduct.updateMany({
        where: { memberId: sourceId },
        data: { memberId: targetId },
      });
      await tx.memberLedger.updateMany({
        where: { memberId: sourceId },
        data: { memberId: targetId },
      });
      await tx.bookingRequest.updateMany({
        where: { memberId: sourceId },
        data: { memberId: targetId },
      });
      await tx.staffMessage.updateMany({
        where: { toMemberId: sourceId },
        data: { toMemberId: targetId },
      });
      await tx.communityMessage.updateMany({
        where: { fromMemberId: sourceId },
        data: { fromMemberId: targetId },
      });
      await tx.communityMessage.updateMany({
        where: { toMemberId: sourceId },
        data: { toMemberId: targetId },
      });
      // Event registrations: drop duplicates on unique(eventId, memberId)
      const sourceRegs = await tx.eventRegistration.findMany({
        where: { memberId: sourceId },
      });
      for (const reg of sourceRegs) {
        const exists = await tx.eventRegistration.findFirst({
          where: { eventId: reg.eventId, memberId: targetId },
        });
        if (exists) {
          await tx.eventRegistration.delete({ where: { id: reg.id } });
        } else {
          await tx.eventRegistration.update({
            where: { id: reg.id },
            data: { memberId: targetId },
          });
        }
      }
      await tx.pushSubscription.deleteMany({ where: { memberId: sourceId } });
      await tx.memberLoginToken.deleteMany({ where: { memberId: sourceId } });
      await tx.opsEvent.updateMany({
        where: { memberId: sourceId },
        data: { memberId: targetId },
      });

      // Fill empty profile fields from source
      await tx.member.update({
        where: { id: targetId },
        data: {
          firstName: target.firstName || source.firstName,
          lastName: target.lastName || source.lastName,
          email: target.email || source.email,
          bio: target.bio || source.bio,
          avatarUrl: target.avatarUrl || source.avatarUrl,
          functionality: target.functionality || source.functionality,
          groupId: target.groupId || source.groupId,
          discountForfait: target.discountForfait ?? source.discountForfait,
          discountAbonnement:
            target.discountAbonnement ?? source.discountAbonnement,
          discountSalle: target.discountSalle ?? source.discountSalle,
          discountOpenSpace:
            target.discountOpenSpace ?? source.discountOpenSpace,
          phone: target.phone || source.phone,
          plan:
            target.plan === Subscription.Membership ||
            source.plan === Subscription.Membership
              ? Subscription.Membership
              : target.plan,
        },
      });

      // Free unique constraints on source before delete
      await tx.member.update({
        where: { id: sourceId },
        data: { phone: null, visitorNumber: null, email: null },
      });
      await tx.scanCode.updateMany({
        where: { memberId: sourceId },
        data: { memberId: targetId },
      });
      // The merged profile's reference is never given to someone else
      await tx.retiredMemberRef.create({
        data: { organizationId: source.organizationId, ref: source.ref },
      });
      await tx.member.delete({ where: { id: sourceId } });
    });

    return this.findOne(targetId);
  }

  async addLedger(dto: {
    memberId: string;
    kind: LedgerKind | 'CREDIT' | 'ECHEANCE';
    amount: number;
    note?: string;
    dueDate?: string | Date | null;
    source?: string;
    journalId?: string;
    abonnementId?: string;
  }) {
    const member = await this.prisma.member.findUnique({
      where: { id: dto.memberId },
    });
    if (!member) throw new NotFoundException('Membre introuvable');
    const amount = Number(dto.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new BadRequestException('Montant invalide');
    }
    const kind =
      String(dto.kind) === 'ECHEANCE'
        ? LedgerKind.ECHEANCE
        : LedgerKind.CREDIT;
    const created = await this.prisma.memberLedger.create({
      data: {
        memberId: dto.memberId,
        kind,
        amount,
        note: (dto.note || '').trim() || null,
        dueDate: dto.dueDate ? new Date(dto.dueDate) : null,
        source: dto.source || 'member',
        journalId: dto.journalId || null,
        abonnementId: dto.abonnementId || null,
      },
    });
    return created;
  }

  async settleLedger(id: string, settled = true) {
    const row = await this.prisma.memberLedger.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Écriture introuvable');
    return this.prisma.memberLedger.update({
      where: { id },
      data: { settled },
    });
  }

  /**
   * "Offert": the rest of a debt is a gift, not money owed. The ledger row is
   * closed and the gift is taken off the linked visit / abonnement, so revenue
   * only counts what was really received.
   */
  async offerLedger(id: string, received = 0) {
    const row = await this.prisma.memberLedger.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Écriture introuvable');
    if (row.kind !== LedgerKind.CREDIT || row.settled) {
      throw new BadRequestException('Cette dette est déjà réglée');
    }
    const r2 = (n: number) => Math.round(n * 100) / 100;
    const got = r2(Math.min(Math.max(Number(received) || 0, 0), row.amount));
    const offered = r2(row.amount - got);

    return this.prisma.$transaction(async (tx) => {
      if (offered > 0.009 && row.journalId) {
        const j = await tx.journal.findUnique({ where: { id: row.journalId } });
        if (j && j.payedAmount != null) {
          await tx.journal.update({
            where: { id: j.id },
            data: {
              payedAmount: r2(Math.max(0, j.payedAmount - offered)),
              offeredAmount: r2((j.offeredAmount || 0) + offered),
            },
          });
        }
      } else if (offered > 0.009 && row.abonnementId) {
        const a = await tx.abonnement.findUnique({ where: { id: row.abonnementId } });
        if (a && a.amountDue != null) {
          await tx.abonnement.update({
            where: { id: a.id },
            data: {
              amountDue: r2(Math.max(0, a.amountDue - offered)),
              offeredAmount: r2((a.offeredAmount || 0) + offered),
            },
          });
        }
      }
      const tag = offered > 0.009 ? `${offered} DT offert` : null;
      return tx.memberLedger.update({
        where: { id },
        data: {
          settled: true,
          ...(tag ? { note: row.note ? `${row.note} · ${tag}` : tag } : {}),
        },
      });
    });
  }

  async removeLedger(id: string) {
    const row = await this.prisma.memberLedger.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Écriture introuvable');
    return this.prisma.memberLedger.delete({ where: { id } });
  }

  async listDebtors(organizationId?: string, includeSettled = false) {
    const memberWhere = organizationId ? { organizationId } : undefined;
    const [journals, abos, ledgers] = await Promise.all([
      this.prisma.journal.findMany({
        where: {
          isPayed: false,
          memberID: { not: null },
          ...(memberWhere ? { members: memberWhere } : {}),
        },
        include: {
          members: { select: { id: true, firstName: true, lastName: true, visitorNumber: true, ref: true } },
          prices: { select: { name: true, price: true } },
        },
        orderBy: { registredTime: 'desc' },
        take: 400,
      }),
      this.prisma.abonnement.findMany({
        where: {
          isPayed: false,
          ...(memberWhere ? { members: memberWhere } : {}),
        },
        include: {
          members: { select: { id: true, firstName: true, lastName: true, visitorNumber: true, ref: true } },
          price: { select: { name: true, price: true } },
        },
        orderBy: { registredDate: 'desc' },
        take: 400,
      }),
      this.prisma.memberLedger.findMany({
        where: {
          kind: LedgerKind.CREDIT,
          ...(includeSettled ? {} : { settled: false }),
          ...(memberWhere ? { member: memberWhere } : {}),
        },
        include: {
          member: { select: { id: true, firstName: true, lastName: true, visitorNumber: true, ref: true } },
        },
        orderBy: { createdAt: 'desc' },
        take: 400,
      }),
    ]);

    const byMember = new Map<
      string,
      {
        memberId: string;
        firstName: string;
        lastName: string | null;
        visitorNumber: number | null;
        ref?: string | null;
        owedFromVisits: number;
        owedFromAbos: number;
        owedFromLedger: number;
        lastUnpaidAt: Date | null;
        items: Array<{
          id: string;
          source: 'VISIT' | 'ABONNEMENT' | 'LEDGER';
          amount: number;
          date: string;
          settled: boolean;
          label: string;
          journalId?: string | null;
          abonnementId?: string | null;
          ledgerId?: string | null;
          paid?: number;
          offered?: number;
          memberId: string;
          memberName: string;
          visitorNumber: number | null;
          ref?: string | null;
          paymentRemindAt?: string | null;
          /** VISIT: the pass's catalog price and when the person left */
          listPrice?: number | null;
          leaveTime?: string | null;
        }>;
      }
    >();

    const ensure = (m: {
      id: string;
      firstName?: string | null;
      lastName?: string | null;
      visitorNumber?: number | null;
      ref?: string | null;
    }) => {
      let row = byMember.get(m.id);
      if (!row) {
        row = {
          memberId: m.id,
          firstName: m.firstName || 'Visiteur',
          lastName: m.lastName || null,
          visitorNumber: m.visitorNumber ?? null,
          ref: m.ref ?? null,
          owedFromVisits: 0,
          owedFromAbos: 0,
          owedFromLedger: 0,
          lastUnpaidAt: null,
          items: [],
        };
        byMember.set(m.id, row);
      }
      return row;
    };

    const memberName = (m: {
      firstName?: string | null;
      lastName?: string | null;
    }) => [m.firstName, m.lastName].filter(Boolean).join(' ') || 'Visiteur';

    const bumpDate = (
      row: { lastUnpaidAt: Date | null },
      d: Date | null,
    ) => {
      if (!d) return;
      if (!row.lastUnpaidAt || d > row.lastUnpaidAt) row.lastUnpaidAt = d;
    };

    for (const j of journals) {
      if (!j.members || !j.memberID) continue;
      const row = ensure(j.members);
      const amount = Number(j.payedAmount ?? j.prices?.price ?? 0);
      row.owedFromVisits += amount;
      bumpDate(row, j.registredTime);
      row.items.push({
        id: j.id,
        source: 'VISIT',
        amount,
        date: j.registredTime.toISOString(),
        settled: false,
        label: j.prices?.name || 'Visite',
        listPrice: j.prices?.price ?? null,
        leaveTime: j.leaveTime ? j.leaveTime.toISOString() : null,
        journalId: j.id,
        memberId: j.memberID,
        memberName: memberName(j.members),
        visitorNumber: j.members.visitorNumber ?? null,
        ref: j.members.ref ?? null,
      });
    }

    for (const a of abos) {
      if (!a.members) continue;
      const row = ensure(a.members);
      const catalog = Number(a.amountDue ?? a.price?.price ?? 0);
      const paid = Number(a.payedAmount ?? 0);
      let amount = Math.max(0, catalog - paid);
      if (paid <= 0) amount = catalog;
      else if (paid >= catalog - 0.009) amount = catalog;
      row.owedFromAbos += amount;
      bumpDate(row, a.registredDate);
      row.items.push({
        id: a.id,
        source: 'ABONNEMENT',
        amount,
        date: a.registredDate.toISOString(),
        settled: false,
        label: a.price?.name || 'Abonnement',
        abonnementId: a.id,
        paid,
        offered: Number(a.offeredAmount ?? 0),
        memberId: a.memberID,
        memberName: memberName(a.members),
        visitorNumber: a.members.visitorNumber ?? null,
        ref: a.members.ref ?? null,
        paymentRemindAt: a.paymentRemindAt
          ? a.paymentRemindAt.toISOString()
          : null,
      });
    }

    for (const l of ledgers) {
      const row = ensure(l.member);
      if (!l.settled) row.owedFromLedger += l.amount;
      bumpDate(row, l.createdAt);
      row.items.push({
        id: l.id,
        source: 'LEDGER',
        amount: l.amount,
        date: l.createdAt.toISOString(),
        settled: l.settled,
        label: l.note || 'Crédit',
        ledgerId: l.id,
        journalId: l.journalId,
        abonnementId: l.abonnementId,
        memberId: l.memberId,
        memberName: memberName(l.member),
        visitorNumber: l.member.visitorNumber ?? null,
        ref: l.member.ref ?? null,
      });
    }

    const members = [...byMember.values()]
      .map((m) => ({
        ...m,
        net: m.owedFromVisits + m.owedFromAbos + m.owedFromLedger,
        lastUnpaidAt: m.lastUnpaidAt ? m.lastUnpaidAt.toISOString() : null,
      }))
      .filter((m) => includeSettled || m.net > 0.009)
      .sort((a, b) => b.net - a.net);

    return { members };
  }
}
