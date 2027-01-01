jest.mock('database/prisma.service', () => ({ PrismaService: class {} }), { virtual: true });

import { ConflictException, ForbiddenException } from '@nestjs/common';
import { authorize, normalizePermissions } from '../staff/permissions';
import { ScanCodeService } from './scan-code.service';
import { withMemberLock } from './member-lock';

type Code = Record<string, any>;

/** Codes, visits and places in memory. `wifi` = what the Wi-Fi check answers. */
function setup(opts: { wifi?: 'ok' | 'tag' | 'block' } = {}) {
  const codes: Code[] = [];
  const visits: any[] = [];
  const places: { memberId: string; seatId: string; spaceId: string }[] = [];
  const orgOf: Record<string, string> = { sami: 'o1', ines: 'o1', stranger: 'o2' };
  const matches = (c: Code, w: any) =>
    (!w.id || c.id === w.id) &&
    (!w.code || c.code === w.code) &&
    (!w.state || c.state === w.state) &&
    (!w.expiresAt || c.expiresAt > w.expiresAt.gt);
  const scanCode = {
    findUnique: jest.fn(async ({ where }: any) => {
      const c = codes.find((x) => matches(x, where));
      return c ? { ...c } : null;
    }),
    findUniqueOrThrow: async ({ where }: any) => ({ ...codes.find((c) => matches(c, where)) }),
    updateMany: async ({ where, data }: any) => {
      const hits = codes.filter((c) => matches(c, where));
      hits.forEach((c) => Object.assign(c, data));
      return { count: hits.length };
    },
    update: async ({ where, data }: any) => {
      const c = codes.find((x) => x.id === where.id)!;
      if (data.extraScans) c.extraScans += data.extraScans.increment;
      else Object.assign(c, data);
      return c;
    },
  };
  const prisma: any = {
    scanCode,
    member: { findUnique: async ({ where }: any) => (orgOf[where.id] ? { organizationId: orgOf[where.id] } : null) },
    journal: { update: async ({ where, data }: any) => Object.assign(visits.find((v) => v.id === where.id), data) },
    visitRequest: { updateMany: async () => ({ count: 1 }) },
    seatBooking: { findMany: async ({ where }: any) => places.filter((p) => p.memberId === where.memberId) },
  };
  const open = (memberId: string) => visits.find((v) => v.memberID === memberId && !v.leaveTime) ?? null;
  const take = (memberId: string, seatId: string, spaceId: string) => {
    if (places.some((p) => p.seatId === seatId && p.spaceId === spaceId)) throw new ConflictException('prise');
    const mine = places.findIndex((p) => p.memberId === memberId);
    if (mine >= 0) places.splice(mine, 1);
    places.push({ memberId, seatId, spaceId });
  };
  const mobile: any = {
    wifiVerdictFor: async () => opts.wifi ?? 'ok',
    getOpenSession: async (id: string) => open(id),
    enrichSessionWithSeat: async (s: any) => ({ ...s, seat: places.find((p) => p.memberId === s.memberID) ?? null }),
    startAutoSession: jest.fn(async (memberId: string) => {
      const running = open(memberId);
      await new Promise((r) => setTimeout(r, 2));
      if (running) return { ...running, alreadyOpen: true };
      const visit = { id: `j${visits.length + 1}`, memberID: memberId, leaveTime: null };
      visits.push(visit);
      return { ...visit };
    }),
    bookSeatForMember: async (m: string, label: string, o: any) => take(m, label, o.spaceId),
    moveSeat: async (d: any) => take(d.memberId, d.toSeatLabel, d.toSpaceId),
  };
  const sent: any[] = [];
  const service = new ScanCodeService(prisma, mobile, { sendTableUpdates: (d: any) => sent.push(d) } as any);
  const show = (o: Partial<Code> = {}) => {
    const c = {
      id: `c${codes.length + 1}`, code: `CODE${codes.length + 1}`, organizationId: 'o1', state: 'WAITING', extraScans: 0,
      memberId: null, journalId: null, seatLabel: null, seatSpaceId: null, presenceProof: false, seatProblem: null,
      expiresAt: new Date(Date.now() + 60_000), ...o,
    };
    codes.push(c);
    return c;
  };
  const scan = (memberId: string, code?: string) => service.startAuto(memberId, code, '1.2.3.4');
  return { service, prisma, mobile, show, scan, visits, places, sent, codes };
}

describe('scan code', () => {
  it('links the person, the visit and the chosen place', async () => {
    const t = setup();
    const c = t.show({ seatLabel: '7', seatSpaceId: 's1' });
    const res = await t.scan('sami', c.code.toLowerCase());
    expect(res).toMatchObject({ id: 'j1', scan: 'linked', seat: { seatId: '7' } });
    expect(c).toMatchObject({ state: 'USED', memberId: 'sami', journalId: 'j1', seatProblem: null });
    expect(t.visits[0].viaApp).toBe(true);
    expect(t.sent).toEqual([{ type: 'scan_code', id: c.id }]); // no name on the socket
  });

  it('serves one person: the second enters normally, without the place, and staff are told', async () => {
    const t = setup();
    const c = t.show({ seatLabel: '7', seatSpaceId: 's1' });
    const res = await Promise.all([t.scan('sami', c.code), t.scan('ines', c.code)]);
    expect(res.map((r) => r.scan).sort()).toEqual(['linked', 'used']);
    expect(t.visits).toHaveLength(2);
    expect(t.places).toHaveLength(1);
    expect(c.extraScans).toBe(1);
  });

  it('expired: normal entry, no place', async () => {
    const t = setup();
    const c = t.show({ seatLabel: '7', seatSpaceId: 's1', expiresAt: new Date(Date.now() - 1) });
    await expect(t.scan('sami', c.code)).resolves.toMatchObject({ id: 'j1', scan: 'expired' });
    expect(t.places).toHaveLength(0);
    expect(c.state).toBe('WAITING');
  });

  it('a code of another organization is just unknown', async () => {
    const t = setup();
    const c = t.show({ seatLabel: '7', seatSpaceId: 's1' });
    await expect(t.scan('stranger', c.code)).resolves.toMatchObject({ scan: 'unknown' });
    expect(c.state).toBe('WAITING');
  });

  it('place taken meanwhile: the check-in stays, staff choose another place', async () => {
    const t = setup();
    const c = t.show({ seatLabel: '7', seatSpaceId: 's1' });
    t.places.push({ memberId: 'ines', seatId: '7', spaceId: 's1' });
    await expect(t.scan('sami', c.code)).resolves.toMatchObject({ id: 'j1', scan: 'seat-taken' });
    expect(c).toMatchObject({ state: 'USED', journalId: 'j1', seatProblem: 'TAKEN' });
  });

  it('already checked in: no second visit, the person is moved', async () => {
    const t = setup();
    await t.scan('sami');
    t.places.push({ memberId: 'sami', seatId: '2', spaceId: 's1' });
    const c = t.show({ seatLabel: '7', seatSpaceId: 's1' });
    await expect(t.scan('sami', c.code)).resolves.toMatchObject({ id: 'j1', alreadyOpen: true, scan: 'linked' });
    expect(t.visits).toHaveLength(1);
    expect(t.places).toEqual([{ memberId: 'sami', seatId: '7', spaceId: 's1' }]);
  });

  it('double tap or two tabs: one visit', async () => {
    const t = setup();
    const c = t.show();
    const res = await Promise.all([t.scan('sami', c.code), t.scan('sami', c.code), t.scan('sami')]);
    expect(t.visits).toHaveLength(1);
    expect(new Set(res.map((r) => r.id))).toEqual(new Set(['j1']));
    expect(c.extraScans).toBe(0);
  });

  it('can be scanned again when the check-in could not open', async () => {
    const t = setup();
    const c = t.show();
    t.mobile.startAutoSession.mockRejectedValueOnce(new ConflictException('Une demande est déjà en attente'));
    await expect(t.scan('sami', c.code)).rejects.toThrow('déjà en attente');
    expect(c).toMatchObject({ state: 'WAITING', memberId: null });
  });
});

describe('scan code and the Wi-Fi check', () => {
  it('proves the presence for that one check-in only, and it is recorded', async () => {
    const t = setup({ wifi: 'block' });
    const c = t.show();
    await expect(t.scan('sami')).rejects.toThrow('OFF_WIFI');
    await expect(t.scan('sami', c.code)).resolves.toMatchObject({ scan: 'linked' });
    expect(c.presenceProof).toBe(true);
    // Second tab: same visit. After leaving, the same code proves nothing any more.
    await expect(t.scan('sami', c.code)).resolves.toMatchObject({ id: 'j1', alreadyOpen: true });
    t.visits[0].leaveTime = new Date();
    await expect(t.scan('sami', c.code)).rejects.toThrow('OFF_WIFI');
    await expect(t.scan('ines', c.code)).rejects.toThrow('OFF_WIFI');
    expect(t.visits).toHaveLength(1);
  });

  it('expired, unknown or foreign codes prove nothing', async () => {
    const t = setup({ wifi: 'block' });
    const old = t.show({ expiresAt: new Date(Date.now() - 1) });
    for (const [who, code] of [['sami', old.code], ['sami', 'NOPE'], ['stranger', t.show().code]]) {
      await expect(t.scan(who, code)).rejects.toBeInstanceOf(ForbiddenException);
    }
  });

  it('without a code the 4G mark stays; with one it is not needed', async () => {
    const t = setup({ wifi: 'tag' });
    await t.scan('sami');
    await t.scan('ines', t.show().code);
    expect(t.visits[0].offWifi).toBe(true);
    expect(t.visits[1].offWifi).toBeUndefined();
  });

  it('stops looking codes up after too many wrong ones', async () => {
    const t = setup();
    for (let i = 0; i < 8; i++) await t.scan('sami', `WRONG${i}`);
    const c = t.show();
    await expect(t.scan('sami', c.code)).resolves.toMatchObject({ scan: 'unknown' });
    await expect(t.scan('ines', c.code)).resolves.toMatchObject({ scan: 'linked' });
  });

  it('gives no token: a code never logs anyone in', async () => {
    const t = setup();
    const res = await t.scan('sami', t.show().code);
    expect(JSON.stringify(res)).not.toMatch(/token/i);
  });
});

describe('who may use the scan screens', () => {
  const routes: [string, string][] = [
    ['POST', '/mobile/admin/scan-codes'],
    ['PATCH', '/mobile/admin/scan-codes/11111111-1111-4111-8111-111111111111/seat'],
    ['POST', '/mobile/admin/scan-lookup'],
    ['POST', '/mobile/admin/scan-checkin'],
  ];
  const perms = (journal: object) => normalizePermissions({ journal });

  it('staff with the journal right, not read-only staff nor another module', () => {
    for (const [method, path] of routes) {
      expect(authorize(perms({ read: true, write: true }), method, path).allowed).toBe(true);
      expect(authorize(perms({ read: true }), method, path).allowed).toBe(false);
      expect(authorize(normalizePermissions({ impayes: { read: true, write: true } }), method, path).allowed).toBe(false);
    }
  });

  it('an admin of another organization is refused', async () => {
    const t = setup();
    t.prisma.user = {
      findUnique: async () => ({ id: 'u1', role: 'ORG_ADMIN', organizationMemberships: [{ organizationId: 'o1' }] }),
    };
    const req = (org?: string) => ({ user: { userId: 'u1' }, headers: org ? { 'x-organization-id': org } : {} });
    await expect(t.service.actor(req())).resolves.toEqual({ userId: 'u1', organizationId: 'o1' });
    await expect(t.service.actor(req('o2'))).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('a signed-in account without a team role is refused', async () => {
    const t = setup();
    t.prisma.user = { findUnique: async () => ({ id: 'u1', role: 'USER', organizationMemberships: [] }) };
    await expect(t.service.actor({ user: { userId: 'u1' }, headers: {} })).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('withMemberLock', () => {
  it('runs one by one per member, can be re-entered, and survives an error', async () => {
    const log: string[] = [];
    const job = (n: string) => async () => {
      log.push(`${n}>`);
      await new Promise((r) => setTimeout(r, 3));
      await withMemberLock('m', async () => log.push(`${n}<`));
      if (n === 'a') throw new Error('a');
    };
    await Promise.allSettled([withMemberLock('m', job('a')), withMemberLock('m', job('b'))]);
    expect(log).toEqual(['a>', 'a<', 'b>', 'b<']);
  });
});
