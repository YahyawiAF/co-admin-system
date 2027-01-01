import { BadRequestException, Injectable, HttpStatus } from '@nestjs/common';
import { createMember } from '../member/member-ref';
import { realName } from '../member/member-name';
import { PrismaService } from '../../../database/prisma.service';
import { firstVisitTimes, onFirstVisitDay, visitDaysByMember, visitNumberAt } from '../member/first-visit';
import { UpdateJournalDto } from './dtos/updateJournal.dto';
import { Journal, Prisma, Subscription } from '@prisma/client';
import { PaginatedResult } from 'common/dtos/PaginatedOutputDto';
import { createPaginator } from 'prisma-pagination';
import { AddJournalDto } from './dtos/createJournal.dto';
import { ErrorCode, GeneralException } from '@/exceptions';
import { JournalEntity } from './entities/journal.entity';
import { endOfDay, startOfDay } from 'date-fns';
import { EventsGateway } from '../webSocket/events.gateway';
import { maybeAwardVisitPaidPoints, maybeRevokeVisitPaidPoints } from '../mobile/visit-paid-points';
import { saleSnapshotFromPrice } from '../mobile/sale-snapshot';
import { giveGuestSeatToMember, releaseGuestSeat } from '../mobile/guest-seat';
import { isMemberQr, verifyMemberQr } from '../mobile/member-qr';
import {
  isTierPricedRow,
  loadPricingContext,
  memberDiscountPercent,
  PricedJournalRow,
  PricingContext,
  pricingPayload,
} from '../mobile/session-pricing-context';
import {
  amountAtLeave,
  isLeftUnpaid,
  tarifFixedAfterLeave,
  LatePaymentRow,
  latePaymentInfo,
  scaleForPeople,
} from '../mobile/visit-amount';
import { SyncOutboxService } from '../erp-sync/sync-outbox.service';

export const roundsOfHashing = 10;

type SearchCriteria = {
  createdAt?: string;
  // Add other fields as needed
};

type JournalBooking = { startAt: Date; waitingSince: Date | null; feeOwed: number };

@Injectable()
export class JournalService {
  constructor(
    private prisma: PrismaService,
    private readonly eventsGateway: EventsGateway,
    private readonly syncOutbox: SyncOutboxService,
  ) {}
  async create(createJournalDto: AddJournalDto) {
    try {
      const { memberID, priceId } = createJournalDto;
      const isAnonymous = !!createJournalDto.isAnonymous || !memberID;

      // Vérifier si le prix existe
      const existingPrice = await this.prisma.price.findUnique({
        where: { id: priceId },
      });

      if (!existingPrice) {
        throw new GeneralException(
          HttpStatus.NOT_FOUND,
          ErrorCode.NOT_FOUND,
          `The selected price does not exist.`,
        );
      }

      if (existingPrice.category === 'ABONNEMENT') {
        throw new GeneralException(
          HttpStatus.BAD_REQUEST,
          ErrorCode.INVALID_INPUT,
          `Les abonnements ne s’ajoutent pas au journal.`,
        );
      }

      const now = new Date(createJournalDto.registredTime);
      const startOfTheDay = startOfDay(now);
      const endOfTheDay = endOfDay(now);

      if (memberID) {
        const existingJournal = await this.prisma.journal.findFirst({
          where: {
            memberID,
            registredTime: {
              gte: startOfTheDay,
              lt: endOfTheDay,
            },
          },
        });

        if (existingJournal) {
          throw new GeneralException(
            HttpStatus.CONFLICT,
            ErrorCode.ALREADY_EXIST,
            `A journal entry for this member already exists today.`,
          );
        }
      }

      const snap = saleSnapshotFromPrice(existingPrice);
      const journal = await this.prisma.journal.create({
        data: {
          memberID: memberID || null,
          registredTime: createJournalDto.registredTime,
          leaveTime: createJournalDto.leaveTime,
          isPayed: createJournalDto.isPayed,
          isReservation: createJournalDto.isReservation,
          payedAmount: createJournalDto.payedAmount,
          priceId: createJournalDto.priceId,
          createdbyUserID: createJournalDto.createdbyUserID,
          isAnonymous,
          guestName: createJournalDto.guestName || null,
          groupVisitId: createJournalDto.groupVisitId || null,
          paidAmount: createJournalDto.isPayed
            ? createJournalDto.paidAmount ?? createJournalDto.payedAmount
            : 0,
          paidAt: createJournalDto.isPayed ? new Date() : null,
          ...(existingPrice.billingUnit !== 'HOURLY' &&
          existingPrice.durationHours &&
          existingPrice.durationHours > 0
            ? {
                fixedPriceId: existingPrice.id,
                fixedServiceName: existingPrice.name,
                fixedDurationHours: existingPrice.durationHours,
                fixedAmount: createJournalDto.payedAmount,
                fixedAt: new Date(),
              }
            : {}),
          serviceName: snap.serviceName,
          listPrice: snap.listPrice,
          spaceId: snap.spaceId,
          spaceName: snap.spaceName,
        },
      });
      await this.syncOutbox.enqueue('journal', journal.id, 'CREATE');
      return journal;
    } catch (error) {
      throw new GeneralException(
        HttpStatus.BAD_REQUEST,
        ErrorCode.ALREADY_EXIST,
        (error as Error).message,
      );
    }
  }

  findAllJournal() {
    return this.prisma.journal.findMany();
  }

  findAll(organizationId?: string) {
    return this.prisma.journal.findMany({
      where: organizationId
        ? {
            OR: [
              { members: { organizationId } },
              {
                AND: [
                  { OR: [{ isAnonymous: true }, { memberID: null }] },
                  {
                    OR: [
                      { prices: { organizationId } },
                      { prices: { organizationId: null } },
                    ],
                  },
                ],
              },
            ],
          }
        : undefined,
      include: {
        members: { include: { group: true } },
        createdBy: true,
        prices: true,
      },
    });
  }

  async findMany({
    where,
    orderBy = [{ registredTime: 'asc' }, { id: 'asc' }],
    page,
    perPage = 20,
  }: {
    where?: Prisma.JournalWhereInput;
    orderBy?:
      | Prisma.JournalOrderByWithRelationInput
      | Prisma.JournalOrderByWithRelationInput[];
    page?: number;
    perPage: number;
  }): Promise<PaginatedResult<Journal>> {
    const paginate = createPaginator({ perPage });
    const paginatedResult = await paginate(
      this.prisma.journal,
      {
        where,
        orderBy,
        include: {
          members: { include: { group: true } },
          createdBy: true,
          prices: true,
        },
      },
      {
        page,
      },
    );

    const rows = paginatedResult.data as Array<{
      memberID?: string | null;
      isPayed: boolean;
      payedAmount?: number;
      prices?: { price?: number } | null;
    }>;

    const memberIds = [
      ...new Set(
        rows.map((row) => row.memberID).filter((id): id is string => !!id),
      ),
    ];
    const [debt, firsts, visitDays, bookings] = await Promise.all([
      this.debtFlagsForMembers(memberIds),
      firstVisitTimes(this.prisma, memberIds),
      visitDaysByMember(this.prisma, memberIds),
      this.bookingsOf((rows as unknown as { id: string }[]).map((row) => row.id)),
    ]);

    const ctxByOrg = new Map<string, PricingContext>();
    const ctxFor = async (orgId: string | null | undefined) => {
      const key = orgId || '_';
      if (!ctxByOrg.has(key)) {
        ctxByOrg.set(key, await loadPricingContext(this.prisma, orgId));
      }
      return ctxByOrg.get(key)!;
    };

    const now = new Date();
    const data: Journal[] = [];
    for (const row of rows) {
      const flags = row.memberID ? debt.get(row.memberID) : undefined;
      const thisUnpaid = !row.isPayed
        ? Number(row.prices?.price ?? row.payedAmount ?? 0)
        : 0;
      const past = Math.max(0, (flags?.amount ?? 0) - thisUnpaid);
      const priced = row as unknown as PricedJournalRow & {
        members?: { organizationId?: string | null } | null;
        prices?: { organizationId?: string | null } | null;
      };
      const orgId =
        priced.members?.organizationId ?? priced.prices?.organizationId;
      const pricing = isTierPricedRow(priced)
        ? pricingPayload(priced, await ctxFor(orgId))
        : null;
      const latePayment = isLeftUnpaid(priced)
        ? latePaymentInfo(priced as LatePaymentRow, await ctxFor(orgId), now)
        : null;
      data.push(
        new JournalEntity({
          ...row,
          hasOpenDebt: past > 0.009,
          openDebtAmount: Math.round(past * 100) / 100,
          isFirstVisit: onFirstVisitDay(
            firsts,
            row.memberID,
            (row as unknown as { registredTime: Date }).registredTime,
          ),
          visitNumber: row.memberID
            ? visitNumberAt(
                visitDays.get(row.memberID),
                (row as unknown as { registredTime: Date }).registredTime,
              )
            : undefined,
          pricing,
          latePayment,
          booking: bookings.get((row as unknown as { id: string }).id) ?? null,
        } as any) as unknown as Journal,
      );
    }

    return {
      data,
      meta: paginatedResult.meta,
    };
  }

  /** App reservation behind each line: slot, « en attente », fee still owed. */
  private async bookingsOf(journalIds: string[]) {
    if (!journalIds.length) return new Map<string, JournalBooking>();
    const rows = await this.prisma.bookingRequest.findMany({
      where: { journalId: { in: journalIds }, status: 'APPROVED' },
      select: { journalId: true, startAt: true, waitingSince: true, fee: true, feeLedgerId: true },
    });
    const ledgerIds = rows.map((r) => r.feeLedgerId).filter((v): v is string => !!v);
    const owed = ledgerIds.length
      ? await this.prisma.memberLedger.findMany({ where: { id: { in: ledgerIds }, settled: false }, select: { id: true } })
      : [];
    const owedIds = new Set(owed.map((l) => l.id));
    return new Map<string, JournalBooking>(
      rows.map((r) => [
        r.journalId!,
        {
          startAt: r.startAt,
          waitingSince: r.waitingSince,
          feeOwed: r.feeLedgerId && owedIds.has(r.feeLedgerId) ? r.fee : 0,
        },
      ]),
    );
  }

  private async debtFlagsForMembers(memberIds: string[]) {
    const map = new Map<string, { amount: number }>();
    if (!memberIds.length) return map;
    const [journals, abos, ledgers] = await Promise.all([
      this.prisma.journal.findMany({
        where: { memberID: { in: memberIds }, isPayed: false },
        select: { memberID: true, payedAmount: true, prices: { select: { price: true } } },
      }),
      this.prisma.abonnement.findMany({
        where: { memberID: { in: memberIds }, isPayed: false },
        select: {
          memberID: true,
          payedAmount: true,
          amountDue: true,
          price: { select: { price: true } },
        },
      }),
      this.prisma.memberLedger.findMany({
        where: {
          memberId: { in: memberIds },
          settled: false,
          kind: 'CREDIT',
        },
        select: { memberId: true, amount: true },
      }),
    ]);
    const add = (id: string | null | undefined, amount: number) => {
      if (!id) return;
      const cur = map.get(id) || { amount: 0 };
      cur.amount += amount;
      map.set(id, cur);
    };
    for (const j of journals) {
      add(j.memberID, Number(j.payedAmount ?? j.prices?.price ?? 0));
    }
    for (const a of abos) {
      const catalog = Number(a.amountDue ?? a.price?.price ?? 0);
      const paid = Number(a.payedAmount ?? 0);
      let remaining = Math.max(0, catalog - paid);
      if (paid <= 0) remaining = catalog;
      else if (paid >= catalog - 0.009) remaining = catalog; // legacy unpaid full amount
      add(a.memberID, remaining || catalog);
    }
    for (const l of ledgers) add(l.memberId, l.amount);
    return map;
  }
  findOne(id: string) {
    return this.prisma.journal.findUnique({ where: { id } });
  }

  /** Accepts the raw code, `CHECKIN:CODE`, or any text ending with the code. */
  static parseCheckInCode(raw: string): string | null {
    const cleaned = (raw || '').trim().toUpperCase().replace(/[\s-]/g, '');
    const match = cleaned.match(/(?:CHECKIN[:=/])?([A-Z0-9]{6})$/);
    return match ? match[1] : null;
  }

  /** Check-in by its QR / short code — today's open visit first, then the latest one. */
  async findByCheckInCode(raw: string, organizationId?: string) {
    if (isMemberQr(raw)) return this.findByMemberQr(raw, organizationId);
    const code = JournalService.parseCheckInCode(raw);
    if (!code) {
      throw new BadRequestException('Code de pointage invalide');
    }
    const orgWhere: Prisma.JournalWhereInput = organizationId
      ? {
          OR: [
            { members: { organizationId } },
            {
              AND: [
                { OR: [{ isAnonymous: true }, { memberID: null }] },
                {
                  OR: [
                    { prices: { organizationId } },
                    { prices: { organizationId: null } },
                  ],
                },
              ],
            },
          ],
        }
      : {};
    const rows = await this.prisma.journal.findMany({
      where: { checkInCode: code, isReservation: false, ...orgWhere },
      include: { members: true, prices: true },
      orderBy: { registredTime: 'desc' },
      take: 5,
    });
    const now = new Date();
    const todayStart = startOfDay(now);
    const todayEnd = endOfDay(now);
    const journal =
      rows.find(
        (j) =>
          !j.leaveTime &&
          j.registredTime >= todayStart &&
          j.registredTime <= todayEnd,
      ) ?? rows[0];
    if (!journal) {
      throw new GeneralException(
        HttpStatus.NOT_FOUND,
        ErrorCode.NOT_FOUND,
        `Aucun pointage pour le code ${code}`,
      );
    }
    return journal;
  }

  /** Profile QR ("Mon QR"): the member's open visit today, so reception can give a place. */
  private async findByMemberQr(raw: string, organizationId?: string) {
    const check = verifyMemberQr(raw);
    if (check.ok === false) {
      throw new BadRequestException(
        check.reason === 'expired'
          ? 'QR expiré : demandez au membre de le rouvrir'
          : 'QR membre invalide',
      );
    }
    const now = new Date();
    const journal = await this.prisma.journal.findFirst({
      where: {
        memberID: check.memberId,
        isReservation: false,
        leaveTime: null,
        registredTime: { gte: startOfDay(now), lte: endOfDay(now) },
        ...(organizationId ? { members: { organizationId } } : {}),
      },
      include: { members: true, prices: true },
      orderBy: { registredTime: 'desc' },
    });
    if (!journal) {
      throw new GeneralException(
        HttpStatus.NOT_FOUND,
        ErrorCode.NOT_FOUND,
        'Aucune session ouverte : le membre doit d’abord pointer',
      );
    }
    return journal;
  }

  findByDate(criteria: SearchCriteria) {
    return this.prisma.journal.findMany({ where: { ...criteria } });
  }

  async update(id: string, updateJournalDto: UpdateJournalDto) {
    try {
      const { priceId } = updateJournalDto;

      if (priceId) {
        const existingPrice = await this.prisma.price.findUnique({
          where: { id: priceId },
        });

        if (!existingPrice) {
          throw new GeneralException(
            HttpStatus.NOT_FOUND,
            ErrorCode.NOT_FOUND,
            `The selected price does not exist.`,
          );
        }
      }

      const existing = await this.prisma.journal.findUnique({
        where: { id },
        include: { prices: true, members: { include: { group: true } } },
      });
      const data: Prisma.JournalUncheckedUpdateInput = { ...updateJournalDto };
      // "Offert": payedAmount is sent after the gift; the tarif itself stays the full price
      const offered =
        updateJournalDto.offeredAmount === undefined
          ? undefined
          : Math.round(Math.max(0, Number(updateJournalDto.offeredAmount) || 0) * 1000) / 1000;
      const fullBefore = existing
        ? (existing.payedAmount || 0) + (existing.offeredAmount || 0)
        : 0;
      let fullDue =
        offered === undefined
          ? undefined
          : updateJournalDto.payedAmount != null
            ? Number(updateJournalDto.payedAmount) + offered
            : fullBefore;
      if (existing) {
        const snapshot = await this.tariffEditSnapshot(
          { ...existing, payedAmount: fullBefore },
          fullDue === undefined
            ? updateJournalDto
            : { ...updateJournalDto, payedAmount: fullDue },
        );
        Object.assign(data, snapshot);
        // Departure corrected without a typed tarif: bill the real stay, not the overtime
        const rebilled = Object.keys(snapshot).length
          ? null
          : await this.leaveRebill(existing, updateJournalDto);
        if (rebilled != null) {
          data.amountAtCheckout = rebilled;
          if (offered === undefined) {
            data.payedAmount =
              Math.round(Math.max(0, rebilled - (existing.offeredAmount || 0)) * 1000) / 1000;
          } else {
            fullDue = rebilled;
          }
        }
      }
      // Group size changed: the amounts owed follow (N × tarif); live pricing does the rest
      const people = updateJournalDto.people;
      if (
        existing &&
        people !== undefined &&
        people !== (existing.people || 1) &&
        data.payedAmount === undefined &&
        fullDue === undefined
      ) {
        const scaled = scaleForPeople(existing, people);
        Object.assign(data, scaled);
      }
      if (fullDue !== undefined && offered !== undefined) {
        const gift = Math.min(offered, fullDue);
        data.payedAmount = Math.round(Math.max(0, fullDue - gift) * 1000) / 1000;
        data.offeredAmount = gift > 0.0005 ? gift : null;
      }
      if (updateJournalDto.isPayed === false) {
        data.paidAmount = 0;
        data.paidAt = null;
      } else if (
        updateJournalDto.isPayed === true &&
        updateJournalDto.paidAmount === undefined &&
        (!existing?.isPayed ||
          updateJournalDto.payedAmount !== undefined ||
          offered !== undefined)
      ) {
        data.paidAmount =
          (data.payedAmount as number | undefined) ?? existing?.payedAmount ?? 0;
        if (!existing?.isPayed) data.paidAt = new Date();
      } else if (updateJournalDto.isPayed === true && !existing?.isPayed) {
        data.paidAt = new Date();
      }
      const updated = await this.prisma.journal.update({
        where: { id },
        data,
      });
      if (existing && !existing.leaveTime && updated.leaveTime) {
        if (existing.memberID) await this.releaseDaySeats(existing.memberID, existing.id);
        else await releaseGuestSeat(this.prisma, existing.id);
      }
      if (existing?.isPayed && updateJournalDto.isPayed === false) {
        await maybeRevokeVisitPaidPoints(this.prisma, updated.id);
      } else {
        await maybeAwardVisitPaidPoints(this.prisma, updated.id);
      }
      await this.syncOutbox.enqueue('journal', updated.id, 'UPDATE');
      return updated;
    } catch (error) {
      throw new GeneralException(
        HttpStatus.BAD_REQUEST,
        ErrorCode.UPDATE_FAILED,
        (error as Error).message,
      );
    }
  }

  /**
   * Staff picked another forfait or typed another amount: pin it as the
   * visit's fixed tariff. Without this the list keeps recomputing the price
   * from the old auto / fixed pass and the edit seems ignored.
   */
  private async tariffEditSnapshot(
    existing: {
      priceId: string | null;
      people?: number | null;
      payedAmount: number;
      leaveTime: Date | null;
      isReservation: boolean;
      members?: Parameters<typeof memberDiscountPercent>[0];
    },
    dto: UpdateJournalDto,
  ): Promise<Prisma.JournalUncheckedUpdateInput> {
    if (existing.isReservation || dto.isReservation) return {};
    const priceChanged = !!dto.priceId && dto.priceId !== existing.priceId;
    const amountChanged =
      dto.payedAmount !== undefined &&
      dto.payedAmount !== null &&
      Math.abs(Number(dto.payedAmount) - (existing.payedAmount || 0)) > 0.0005;
    // Same tarif picked again (e.g. after an unpaid leave): still pin it
    if (!priceChanged && !amountChanged && dto.pricingMode !== 'FIXED') return {};
    const priceId = dto.priceId || existing.priceId;
    const price = priceId
      ? await this.prisma.price.findUnique({ where: { id: priceId } })
      : null;
    // Amounts here are for the whole group; fixedAmount is kept per person
    const n = Math.max(1, dto.people ?? existing.people ?? 1);
    const amount =
      dto.payedAmount !== undefined && dto.payedAmount !== null
        ? Math.max(0, Number(dto.payedAmount))
        : price?.price != null
          ? Math.round(
              price.price * (1 - memberDiscountPercent(existing.members, price) / 100) * n * 1000,
            ) / 1000
          : Number(existing.payedAmount ?? 0);
    const isPack =
      !!price &&
      price.billingUnit !== 'HOURLY' &&
      price.category !== 'ABONNEMENT' &&
      price.type !== 'abonnement' &&
      !!price.durationHours &&
      price.durationHours > 0;
    const closed = !!(dto.leaveTime ?? existing.leaveTime);
    return {
      pricingMode: 'FIXED',
      payedAmount: amount,
      fixedPriceId: isPack ? price!.id : null,
      fixedServiceName: isPack ? price!.name : null,
      fixedDurationHours: isPack ? price!.durationHours : null,
      fixedAmount: isPack ? Math.round((amount / n) * 1000) / 1000 : null,
      fixedAt: new Date(),
      lastPricingNotice: null,
      // The edited amount becomes the base for a late payment
      ...(closed ? { amountAtCheckout: amount } : {}),
      ...(priceChanged && price
        ? { serviceName: price.name, listPrice: price.price }
        : {}),
    };
  }

  /**
   * New amount when staff move the departure of a finished visit (null when the
   * leave time did not change or the visit is not metered).
   */
  private async leaveRebill(
    existing: LatePaymentRow & {
      leaveTime: Date | null;
      members: { organizationId: string | null } | null;
    },
    dto: UpdateJournalDto,
  ): Promise<number | null> {
    if (!dto.leaveTime || !existing.leaveTime) return null;
    // Staff already fixed the tarif after the leave: it stays
    if (tarifFixedAfterLeave(existing)) return null;
    const leave = new Date(dto.leaveTime);
    // The edit form sends minutes only
    if (Math.abs(leave.getTime() - existing.leaveTime.getTime()) < 60_000) return null;
    const registredTime = dto.registredTime ?? existing.registredTime;
    if (leave.getTime() < new Date(registredTime).getTime()) {
      throw new BadRequestException('Le départ est avant l’arrivée');
    }
    const ctx = await loadPricingContext(
      this.prisma,
      existing.members?.organizationId ?? null,
    );
    return amountAtLeave({ ...existing, registredTime }, ctx, leave);
  }

  private async releaseDaySeats(memberId: string, journalId: string) {
    const current = await this.prisma.seatBooking.findMany({
      where: {
        memberId,
        isBooked: true,
        isPermanent: false,
        eventKey: 'collabora-hub',
      },
      include: { space: { select: { name: true } } },
    });
    for (const b of current) {
      await this.prisma.opsEvent.create({
        data: {
          type: 'seat.released',
          memberId,
          seatId: b.seatId,
          journalId,
          meta: {
            spaceId: b.spaceId,
            spaceName: b.space?.name || null,
            reason: 'checkout',
          },
        },
      });
    }
    if (current.length) {
      await this.prisma.seatBooking.deleteMany({
        where: { id: { in: current.map((b) => b.id) } },
      });
    }
  }

  async remove(id: string) {
    const journal = await this.prisma.journal.findUnique({ where: { id } });
    if (!journal) {
      throw new GeneralException(
        HttpStatus.NOT_FOUND,
        ErrorCode.NOT_FOUND,
        'Journal not found',
      );
    }

    await this.prisma.$transaction(async (tx) => {
      if (journal.memberID) {
        await tx.seatBooking.deleteMany({
          where: {
            memberId: journal.memberID,
            isBooked: true,
            isPermanent: false,
          },
        });
      } else {
        await releaseGuestSeat(tx, id);
      }
      await tx.journal.delete({ where: { id } });
      // The visit never happened: its reservation fee is not owed
      const booking = journal.memberID
        ? await tx.bookingRequest.findFirst({ where: { journalId: id, feeLedgerId: { not: null } } })
        : null;
      if (booking) {
        const { count } = await tx.memberLedger.deleteMany({ where: { id: booking.feeLedgerId!, settled: false } });
        if (count) await tx.bookingRequest.update({ where: { id: booking.id }, data: { feeLedgerId: null } });
      }
    });

    this.eventsGateway.sendMemberStatusChanged({
      memberId: journal.memberID,
      reason: 'journal_deleted',
      journalId: id,
    });
    this.eventsGateway.sendTableUpdates({
      type: 'journal_deleted',
      memberId: journal.memberID,
      journalId: id,
    });
    if (journal.memberID) {
      this.eventsGateway.sendVisitorCheckout({
        journalId: id,
        memberId: journal.memberID,
        reason: 'deleted',
      });
    }

    return { id, deleted: true };
  }

  /** Attach an existing member to an anonymous (or member-less) journal. */
  async linkMember(journalId: string, memberId: string) {
    const journal = await this.prisma.journal.findUnique({
      where: { id: journalId },
    });
    if (!journal) {
      throw new GeneralException(
        HttpStatus.NOT_FOUND,
        ErrorCode.NOT_FOUND,
        'Journal not found',
      );
    }
    const member = await this.prisma.member.findUnique({
      where: { id: memberId },
    });
    if (!member) {
      throw new GeneralException(
        HttpStatus.NOT_FOUND,
        ErrorCode.NOT_FOUND,
        'Member not found',
      );
    }

    const dayStart = startOfDay(journal.registredTime);
    const dayEnd = endOfDay(journal.registredTime);
    const conflict = await this.prisma.journal.findFirst({
      where: {
        memberID: memberId,
        id: { not: journalId },
        leaveTime: null,
        registredTime: { gte: dayStart, lt: dayEnd },
      },
    });
    if (conflict) {
      throw new GeneralException(
        HttpStatus.CONFLICT,
        ErrorCode.ALREADY_EXIST,
        'Ce membre a déjà une session ouverte aujourd’hui.',
      );
    }

    const updated = await this.prisma.journal.update({
      where: { id: journalId },
      data: {
        memberID: memberId,
        isAnonymous: false,
        guestName: null,
      },
      include: { members: true, prices: true, createdBy: true },
    });

    await giveGuestSeatToMember(this.prisma, journalId, memberId);
    return new JournalEntity(updated as any);
  }

  /** Create a member from guest fields and attach to the journal. */
  async promoteMember(
    journalId: string,
    data: { firstName?: string; phone?: string; lastName?: string },
  ) {
    const journal = await this.prisma.journal.findUnique({
      where: { id: journalId },
    });
    if (!journal) {
      throw new GeneralException(
        HttpStatus.NOT_FOUND,
        ErrorCode.NOT_FOUND,
        'Journal not found',
      );
    }

    const phone = data.phone?.replace(/\D/g, '') || null;
    const org = await this.prisma.organization.findFirst({
      orderBy: { createdAt: 'asc' },
      select: { id: true },
    });
    if (!org) {
      throw new BadRequestException('Aucune organisation configurée');
    }
    let member = phone
      ? await this.prisma.member.findFirst({
          where: { organizationId: org.id, phone },
        })
      : null;

    if (!member) {
      const max = await this.prisma.member.aggregate({
        where: { organizationId: org.id },
        _max: { visitorNumber: true },
      });
      const visitorNumber = (max._max.visitorNumber || 0) + 1;
      member = await createMember(this.prisma, {
        data: {
          organizationId: org.id,
          phone: phone || undefined,
          firstName:
            data.firstName?.trim() || realName(journal.guestName),
          lastName: data.lastName?.trim() || undefined,
          visitorNumber,
          credits: 0,
          isActive: true,
          plan: Subscription.Journal,
        },
      });
    }

    return this.linkMember(journalId, member.id);
  }
}

