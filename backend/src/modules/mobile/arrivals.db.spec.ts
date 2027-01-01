/**
 * Real Postgres checks (backfill, two admins on one place, two tabs). Skipped unless
 * TEST_DATABASE_URL points to an empty, migrated database that can be thrown away.
 */
import { PrismaClient } from '@prisma/client';
import { readFileSync } from 'fs';
import { join } from 'path';

jest.mock('database/prisma.service', () => ({ PrismaService: class {} }), { virtual: true });

import { createMember } from '../member/member-ref';
import { MobileService } from './mobile.service';

const url = process.env.TEST_DATABASE_URL;
const suite = url ? describe : describe.skip;

suite('arrivals on a real database', () => {
  let db: PrismaClient;
  let mobile: MobileService;
  let org: string;
  let spaceId: string;
  const members: string[] = [];

  beforeAll(async () => {
    db = new PrismaClient({ datasources: { db: { url } } });
    mobile = new MobileService(
      db as any,
      {} as any,
      new Proxy({}, { get: () => () => undefined }) as any,
      new Proxy({}, { get: () => async () => undefined }) as any,
      {} as any,
      {} as any,
    );
    org = (await db.organization.create({ data: { name: 'Test', slug: `t${Date.now()}` } })).id;
    const facility = await db.facility.create({
      data: { organizationId: org, name: 'T', numtel: '1', email: 'a@b.c', adresse: 'x', nbrPlaces: 4, socialNetworks: {}, places: {} },
    });
    spaceId = (await db.space.create({ data: { facilityId: facility.id, name: 'Salle' } })).id;
    await db.seat.createMany({ data: ['1', '2', '3'].map((label) => ({ spaceId, label })) });
    await db.price.create({
      data: { organizationId: org, name: '2h', price: 4, type: 'journal', category: 'JOURNEE', durationHours: 2, billingUnit: 'PACK', timePeriod: {} },
    });
    for (let i = 0; i < 4; i++) {
      members.push((await createMember(db as any, { data: { organizationId: org, firstName: `M${i}`, updatedAt: new Date() } })).id);
    }
  });
  afterAll(async () => {
    await db.seatBooking.deleteMany({ where: { spaceId } });
    await db.visitRequest.deleteMany({ where: { memberId: { in: members } } });
    await db.journal.deleteMany({ where: { memberID: { in: members } } });
    await db.organization.delete({ where: { id: org } });
    await db.$disconnect();
  });

  it('backfill: every existing member gets a valid reference, unique in the organization', async () => {
    const sql = readFileSync(
      join(__dirname, '../../../prisma/migrations/20270102100000_member_ref_scan_codes/migration.sql'),
      'utf8',
    );
    const pg = `backfill_${Date.now()}`;
    const other = new PrismaClient({ datasources: { db: { url: url!.replace(/\?.*$/, '') + `?schema=${pg}` } } });
    try {
      await db.$executeRawUnsafe(`CREATE SCHEMA "${pg}"`);
      for (const q of [
        'CREATE TABLE "organizations" ("id" TEXT PRIMARY KEY)',
        'CREATE TABLE "members" ("id" TEXT PRIMARY KEY, "organizationId" TEXT, "createdAt" TIMESTAMP DEFAULT now())',
        'CREATE TABLE "journals" ("id" TEXT PRIMARY KEY)',
        `INSERT INTO "members" SELECT g::text, 'o' || (g % 2) FROM generate_series(1, 8000) g`,
      ]) await other.$executeRawUnsafe(q);
      // One statement at a time; $$ bodies stay whole
      const statements = sql.replace(/^--.*$/gm, '').match(/(?:\$\$[\s\S]*?\$\$|[^;])+/g)!.map((s) => s.trim()).filter(Boolean);
      for (const s of statements) await other.$executeRawUnsafe(s);
      const [r] = await other.$queryRawUnsafe<any[]>(
        `SELECT count(*)::int AS n, count(DISTINCT ("organizationId", "ref"))::int AS refs,
                bool_and("ref" ~ '^[0-9A-F]{4}$' AND "ref" ~ '[A-F]') AS ok FROM "members"`,
      );
      expect(r).toEqual({ n: 8000, refs: 8000, ok: true });
    } finally {
      await other.$disconnect();
      await db.$executeRawUnsafe(`DROP SCHEMA "${pg}" CASCADE`);
    }
  });

  it('the database refuses the same reference twice in an organization', async () => {
    const { ref } = await db.member.findUniqueOrThrow({ where: { id: members[0] } });
    await expect(db.member.create({ data: { organizationId: org, ref } })).rejects.toMatchObject({ code: 'P2002' });
  });

  it('two admins on the same place: one wins, the other is refused and keeps what they had', async () => {
    await mobile.bookSeatForMember(members[1], '2', { spaceId });
    const res = await Promise.allSettled([
      mobile.bookSeatForMember(members[0], '1', { spaceId }),
      mobile.bookSeatForMember(members[1], '1', { spaceId }),
      mobile.moveSeat({ memberId: members[1], toSeatLabel: '1', toSpaceId: spaceId }),
    ]);
    const refused = res.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
    refused.forEach((r) => expect(r.reason.status).toBeGreaterThanOrEqual(400));
    refused.forEach((r) => expect(r.reason.status).toBeLessThan(500));
    expect(await db.seatBooking.count({ where: { spaceId, seatId: '1' } })).toBe(1);
    expect(await db.seatBooking.count({ where: { memberId: members[1] } })).toBe(1);
  });

  it('a guest’s place cannot be taken over', async () => {
    await db.seatBooking.create({ data: { eventKey: 'collabora-hub', spaceId, seatId: '3', isBooked: true } });
    await expect(mobile.bookSeatForMember(members[2], '3', { spaceId })).rejects.toMatchObject({ status: 409 });
  });

  it('two tabs at once: one visit', async () => {
    const res = await Promise.all([1, 2, 3].map(() => mobile.startAutoSession(members[3])));
    expect(new Set(res.map((r: any) => r.id)).size).toBe(1);
    expect(await db.journal.count({ where: { memberID: members[3] } })).toBe(1);
  });
});
