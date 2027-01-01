import { randomInt } from 'crypto';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Role, ScanCode } from '@prisma/client';
import { endOfDay, startOfDay } from 'date-fns';
import { PrismaService } from 'database/prisma.service';
import { EventsGateway } from '../webSocket/events.gateway';
import { parseMemberRef } from '../member/member-ref';
import { isMemberQr, verifyMemberQr } from './member-qr';
import { withMemberLock } from './member-lock';
import { MobileService } from './mobile.service';

/** « Faire scanner »: the QR is good for one person, 10 minutes. */
export const SCAN_CODE_TTL_MS = 10 * 60_000;
/** The phone screen keeps the people who scanned just before */
const RECENT_MS = 30 * 60_000;
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 10;
/** Wrong codes accepted from one person before we stop looking them up */
const MAX_WRONG = 8;
const WRONG_WINDOW_MS = 10 * 60_000;

const PLATFORM_ROLES: Role[] = [Role.SUPER_ADMIN, Role.ADMIN];
const ADMIN_ROLES: Role[] = [...PLATFORM_ROLES, Role.ORG_ADMIN, Role.FACILITY_ADMIN];

/** What the member's phone is told. Never who else scanned. */
export type ScanResult = 'linked' | 'seat-taken' | 'used' | 'expired' | 'unknown';

export type ScanActor = { userId: string; organizationId: string };

const PERSON = {
  id: true,
  firstName: true,
  lastName: true,
  ref: true,
  visitorNumber: true,
  avatarUrl: true,
} as const;

@Injectable()
export class ScanCodeService {
  private readonly wrong = new Map<string, { n: number; until: number }>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly mobile: MobileService,
    private readonly events: EventsGateway,
  ) {}

  /* ───────────── who asks ───────────── */

  /** Organization the signed-in person works in: staff membership (guard), or checked here for admins. */
  async actor(req: {
    user?: { userId?: string };
    staff?: { userId: string; organizationId: string };
    query?: Record<string, unknown>;
    headers: Record<string, string | string[] | undefined>;
  }): Promise<ScanActor> {
    if (req.staff) return { userId: req.staff.userId, organizationId: req.staff.organizationId };
    const user = req.user?.userId
      ? await this.prisma.user.findUnique({
          where: { id: req.user.userId },
          select: {
            id: true,
            role: true,
            organizationMemberships: { select: { organizationId: true }, orderBy: { createdAt: 'asc' } },
          },
        })
      : null;
    if (!user || !ADMIN_ROLES.includes(user.role)) throw new ForbiddenException('Accès réservé à l’équipe');
    const asked = req.query?.organizationId || req.headers['x-organization-id'];
    const wanted = typeof asked === 'string' && asked ? asked : null;
    const own = user.organizationMemberships.map((m) => m.organizationId);
    if (PLATFORM_ROLES.includes(user.role)) {
      const org = await this.prisma.organization.findFirst({
        where: wanted || own[0] ? { id: wanted || own[0] } : {},
        orderBy: { createdAt: 'asc' },
        select: { id: true },
      });
      if (!org) throw new NotFoundException('Organisation introuvable');
      return { userId: user.id, organizationId: org.id };
    }
    const organizationId = wanted ?? own[0];
    if (!organizationId || !own.includes(organizationId)) {
      throw new ForbiddenException("Vous n'avez pas accès à cette organisation");
    }
    return { userId: user.id, organizationId };
  }

  /* ───────────── admin: « Faire scanner » ───────────── */

  async create(actor: ScanActor, seat?: { seatLabel?: string | null; spaceId?: string | null }) {
    const place = await this.checkedSeat(actor.organizationId, seat);
    const code = Array.from({ length: CODE_LENGTH }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
    const row = await this.prisma.scanCode.create({
      data: {
        code,
        organizationId: actor.organizationId,
        createdByUserId: actor.userId,
        ...place,
        expiresAt: new Date(Date.now() + SCAN_CODE_TTL_MS),
      },
    });
    return this.view(row.id, actor.organizationId);
  }

  /** The codes this person showed lately, newest first: the screen follows them all. */
  async recent(actor: ScanActor) {
    const rows = await this.prisma.scanCode.findMany({
      where: {
        organizationId: actor.organizationId,
        createdByUserId: actor.userId,
        createdAt: { gte: new Date(Date.now() - RECENT_MS) },
      },
      include: { member: { select: PERSON } },
      orderBy: { createdAt: 'desc' },
      take: 12,
    });
    return Promise.all(rows.map((r) => this.toView(r)));
  }

  /** Place chosen while the QR is already on screen. */
  async setSeat(actor: ScanActor, id: string, seat: { seatLabel?: string | null; spaceId?: string | null }) {
    const place = await this.checkedSeat(actor.organizationId, seat);
    const { count } = await this.prisma.scanCode.updateMany({
      where: { id, organizationId: actor.organizationId, state: 'WAITING' },
      data: place,
    });
    const view = await this.view(id, actor.organizationId);
    // Scanned at the very moment the place was chosen: the screen offers the picker for that person
    return { ...view, seatSaved: count > 0 };
  }

  private async checkedSeat(organizationId: string, seat?: { seatLabel?: string | null; spaceId?: string | null }) {
    const label = seat?.seatLabel?.trim();
    if (!label) return { seatLabel: null, seatSpaceId: null };
    const found = await this.prisma.seat.findFirst({
      where: {
        label,
        isActive: true,
        ...(seat?.spaceId ? { spaceId: seat.spaceId } : {}),
        space: { facility: { organizationId } },
      },
      select: { label: true, spaceId: true },
    });
    if (!found) throw new NotFoundException('Place introuvable');
    const held = await this.prisma.seatBooking.findFirst({
      where: { eventKey: 'collabora-hub', spaceId: found.spaceId, seatId: found.label, isBooked: true },
      select: { id: true },
    });
    if (held) throw new BadRequestException('Cette place est déjà prise');
    return { seatLabel: found.label, seatSpaceId: found.spaceId };
  }

  private async view(id: string, organizationId: string) {
    const row = await this.prisma.scanCode.findFirst({
      where: { id, organizationId },
      include: { member: { select: PERSON } },
    });
    if (!row) throw new NotFoundException('QR introuvable');
    return this.toView(row);
  }

  private async toView(row: ScanCode & { member: Record<string, unknown> | null }) {
    const seat = row.memberId
      ? await this.prisma.seatBooking.findFirst({
          where: { memberId: row.memberId, isBooked: true, eventKey: 'collabora-hub' },
          select: { seatId: true, spaceId: true },
          orderBy: { bookedAt: 'desc' },
        })
      : null;
    return {
      id: row.id,
      code: row.code,
      state: row.state === 'WAITING' && row.expiresAt <= new Date() ? 'EXPIRED' : row.state,
      seatLabel: row.seatLabel,
      seatSpaceId: row.seatSpaceId,
      seatProblem: row.seatProblem,
      extraScans: row.extraScans,
      expiresAt: row.expiresAt,
      createdAt: row.createdAt,
      usedAt: row.usedAt,
      journalId: row.journalId,
      member: row.member,
      /** Where the person sits now (chosen with the QR, or given since) */
      seat: seat ? { label: seat.seatId, spaceId: seat.spaceId } : null,
    };
  }

  /* ───────────── admin: « Scanner » ───────────── */

  /** « Mon QR », session QR / 6-character code, or 4-character reference → person, open visit, place. */
  async lookup(actor: ScanActor, raw: string) {
    const memberId = await this.memberIdFrom(actor.organizationId, raw);
    const member = memberId
      ? await this.prisma.member.findFirst({
          where: { id: memberId, organizationId: actor.organizationId, deletedAt: null },
          select: PERSON,
        })
      : null;
    if (!member) throw new NotFoundException('Aucun membre avec ce code');
    return this.person(member);
  }

  /** Check-in from the scan screen: same automatic tarif as the member's own scan. */
  async checkIn(actor: ScanActor, memberId: string) {
    const member = await this.prisma.member.findFirst({
      where: { id: memberId, organizationId: actor.organizationId, deletedAt: null },
      select: PERSON,
    });
    if (!member) throw new NotFoundException('Membre introuvable');
    await this.mobile.startAutoSession(member.id);
    await this.receivedByHand(member.id, null);
    return this.person(member);
  }

  private async person(member: { id: string } & Record<string, unknown>) {
    const now = new Date();
    const [journal, seat] = await Promise.all([
      this.prisma.journal.findFirst({
        where: {
          memberID: member.id,
          isReservation: false,
          leaveTime: null,
          registredTime: { gte: startOfDay(now), lte: endOfDay(now) },
        },
        orderBy: { registredTime: 'desc' },
        select: { id: true, registredTime: true },
      }),
      this.prisma.seatBooking.findFirst({
        where: { memberId: member.id, isBooked: true, eventKey: 'collabora-hub' },
        select: { seatId: true, spaceId: true },
        orderBy: { bookedAt: 'desc' },
      }),
    ]);
    return { member, journal, seat: seat ? { label: seat.seatId, spaceId: seat.spaceId } : null };
  }

  private async memberIdFrom(organizationId: string, raw: string): Promise<string | null> {
    if (isMemberQr(raw)) {
      const check = verifyMemberQr(raw);
      if (check.ok === true) return check.memberId;
      throw new BadRequestException(
        check.reason === 'expired' ? 'QR expiré : demandez au membre de le rouvrir' : 'QR membre invalide',
      );
    }
    const ref = parseMemberRef(raw);
    if (ref) {
      const m = await this.prisma.member.findUnique({
        where: { organizationId_ref: { organizationId, ref } },
        select: { id: true },
      });
      return m?.id ?? null;
    }
    const code = (raw || '').trim().toUpperCase().replace(/^CHECKIN[:=/]/, '').replace(/[\s-]/g, '');
    if (!/^[A-Z0-9]{6}$/.test(code)) {
      throw new BadRequestException('Code invalide : 4 caractères (référence) ou 6 (session)');
    }
    const now = new Date();
    const visit = await this.prisma.journal.findFirst({
      where: {
        checkInCode: code,
        isReservation: false,
        leaveTime: null,
        registredTime: { gte: startOfDay(now), lte: endOfDay(now) },
        members: { organizationId },
      },
      select: { memberID: true },
    });
    return visit?.memberID ?? null;
  }

  /* ───────────── member: the scan becomes a check-in ───────────── */

  /**
   * The member app's pointage. A code shown by staff proves the person is here, for this one
   * check-in: it stands in for the Wi-Fi check and gives the chosen place. It opens no account.
   */
  async startAuto(memberId: string, rawCode: string | undefined, ip: string | null) {
    return withMemberLock(memberId, async () => {
      const scan = rawCode ? await this.claim(memberId, rawCode, ip) : null;
      const verdict = await this.mobile.wifiVerdictFor(memberId, ip);
      const mine = scan?.result === 'linked';
      if (verdict === 'block' && !mine) {
        // Same person, same code, second tab: the visit is already open, nothing starts
        const open = scan?.again ? await this.mobile.getOpenSession(memberId) : null;
        if (!open) throw new ForbiddenException('OFF_WIFI');
        const session = await this.mobile.enrichSessionWithSeat(open as any);
        return { ...session, alreadyOpen: true, scan: 'linked' as ScanResult };
      }

      let session: any;
      try {
        session = await this.mobile.startAutoSession(memberId);
      } catch (e) {
        // Nothing opened: the QR can be scanned again
        if (mine) {
          await this.prisma.scanCode.update({
            where: { id: scan!.row!.id },
            data: { state: 'WAITING', memberId: null, usedAt: null },
          });
        }
        throw e;
      }
      if (!session) return session;
      if (!session.alreadyOpen) {
        await this.prisma.journal.update({
          where: { id: session.id },
          data: { viaApp: true, ...(verdict === 'tag' && !mine ? { offWifi: true } : {}) },
        });
      }
      if (!scan) return session;
      if (!mine) return { ...session, scan: scan.again ? 'linked' : scan.result };
      return this.link(memberId, scan.row!, session, verdict !== 'ok' && !session.alreadyOpen);
    });
  }

  private async link(memberId: string, code: ScanCode, session: any, presenceProof: boolean) {
    const row = await this.prisma.scanCode.findUniqueOrThrow({ where: { id: code.id } });
    let result: ScanResult = 'linked';
    if (row.seatLabel) {
      try {
        await this.seat(memberId, row.seatLabel, row.seatSpaceId);
      } catch {
        // Taken meanwhile: the visit stays, reception picks another place
        result = 'seat-taken';
      }
    }
    await this.prisma.scanCode.update({
      where: { id: row.id },
      data: {
        journalId: session.id,
        presenceProof,
        seatProblem: result === 'seat-taken' ? 'TAKEN' : null,
      },
    });
    await this.receivedByHand(memberId, result === 'linked' ? row : null);
    this.tell(row.id);
    const withSeat = row.seatLabel ? await this.mobile.enrichSessionWithSeat(session) : session;
    return { ...session, ...withSeat, scan: result };
  }

  /** Reception has this person in front of them: not one more arrival to « receive » later. */
  private async receivedByHand(memberId: string, place: { seatLabel: string | null; seatSpaceId: string | null } | null) {
    await this.prisma.visitRequest.updateMany({
      where: { memberId, autoApproved: true, receptionAckedAt: null, createdAt: { gte: startOfDay(new Date()) } },
      data: {
        receptionAckedAt: new Date(),
        ...(place?.seatLabel ? { seatLabel: place.seatLabel, spaceId: place.seatSpaceId } : {}),
      },
    });
  }

  private async seat(memberId: string, label: string, spaceId: string | null) {
    const now = await this.prisma.seatBooking.findMany({
      where: { memberId, isBooked: true, eventKey: 'collabora-hub' },
      select: { seatId: true, spaceId: true },
    });
    if (now.some((b) => b.seatId === label && (!spaceId || b.spaceId === spaceId))) return;
    if (now.length === 1) {
      await this.mobile.moveSeat({
        memberId,
        fromSeatLabel: now[0].seatId,
        fromSpaceId: now[0].spaceId,
        toSeatLabel: label,
        toSpaceId: spaceId || undefined,
      });
      return;
    }
    await this.mobile.bookSeatForMember(memberId, label, { spaceId: spaceId || undefined });
  }

  /** One person wins the code, whatever the number of phones that scan it. */
  private async claim(
    memberId: string,
    raw: string,
    ip: string | null,
  ): Promise<{ result: ScanResult; row?: ScanCode; again?: boolean }> {
    const code = raw.trim().toUpperCase();
    const keys = [`m:${memberId}`, `ip:${ip}`];
    if (this.tooManyWrong(keys)) return { result: 'unknown' };
    const member = await this.prisma.member.findUnique({
      where: { id: memberId },
      select: { organizationId: true },
    });
    const row = await this.prisma.scanCode.findUnique({ where: { code } });
    if (!row || !member || row.organizationId !== member.organizationId) {
      this.countWrong(keys);
      return { result: 'unknown' };
    }
    if (row.state === 'WAITING') {
      if (row.expiresAt <= new Date()) return { result: 'expired' };
      const { count } = await this.prisma.scanCode.updateMany({
        where: { id: row.id, state: 'WAITING', expiresAt: { gt: new Date() } },
        data: { state: 'USED', memberId, usedAt: new Date() },
      });
      if (count) return { result: 'linked', row };
      return this.claimLost(memberId, row.id);
    }
    return this.claimLost(memberId, row.id);
  }

  private async claimLost(memberId: string, id: string) {
    const row = await this.prisma.scanCode.findUniqueOrThrow({ where: { id } });
    if (row.memberId === memberId) return { result: 'used' as const, again: true };
    await this.prisma.scanCode.update({ where: { id }, data: { extraScans: { increment: 1 } } });
    this.tell(id);
    return { result: 'used' as const };
  }

  /** The socket reaches every connected phone: only the id leaves, staff screens then ask the API. */
  private tell(id: string) {
    this.events.sendTableUpdates({ type: 'scan_code', id });
  }

  private tooManyWrong(keys: string[]) {
    return keys.some((k) => {
      const w = this.wrong.get(k);
      // The whole space shares one address
      return !!w && w.until > Date.now() && w.n >= (k.startsWith('ip:') ? MAX_WRONG * 5 : MAX_WRONG);
    });
  }

  private countWrong(keys: string[]) {
    const now = Date.now();
    if (this.wrong.size > 2_000) this.wrong.clear();
    for (const k of keys) {
      const w = this.wrong.get(k);
      if (w && w.until > now) w.n++;
      else this.wrong.set(k, { n: 1, until: now + WRONG_WINDOW_MS });
    }
  }
}
