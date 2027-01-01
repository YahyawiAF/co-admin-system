import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { LoginAttempts } from './login-attempts';
import { MobileService } from './mobile.service';

/** Visitor accounts: what a phone number opens, who sets a PIN, old tokens. */
const ORG = { id: 'org', slug: 'hub', isActive: true, facilities: [{ id: 'f' }] };
const PHONE = { light: '+21620111111', pin: '+21620222222', password: '+21620333333' };
process.env.JWT_ACCESS_SECRET = 'test-access';

describe('visitor login', () => {
  const jwt = new JwtService({});
  let members: any[];
  let codes: any[];
  let service: MobileService;

  const member = (id: keyof typeof PHONE, over: object = {}) => ({
    id, organizationId: 'org', phone: PHONE[id], firstName: 'Amel', lastName: 'B', visitorNumber: 1, isActive: true,
    plan: 'Journal', showInDirectory: true, pinHash: null, passwordHash: null, deletedAt: null, sessionVersion: 0, ...over,
  });
  const byId = (id: string) => members.find((m) => m.id === id) ?? null;
  const old = (sub: string, over: object = {}) =>
    `Bearer ${jwt.sign({ sub, kind: 'member', iat: Math.floor(Date.now() / 1000) - 30 * 86_400, ...over }, { secret: 'test-access', expiresIn: '7d' })}`;
  const status = (p: Promise<unknown>) => p.then(() => 200, (e) => e.getStatus?.() ?? String(e));

  beforeEach(() => {
    members = [
      member('light'),
      member('pin', { pinHash: bcrypt.hashSync('1234', 4) }),
      member('password', { passwordHash: bcrypt.hashSync('secret', 4) }),
    ];
    codes = [];
    const find = async ({ where }: any) => {
      if (where.id) return byId(where.id);
      const text = JSON.stringify(where);
      return members.find((m) => m.phone && text.includes(m.phone.slice(-8))) ?? null;
    };
    const prisma: any = {
      organization: { findUnique: async () => ORG, findFirst: async () => ORG },
      facility: { findFirst: async () => ORG.facilities[0] },
      member: {
        findUnique: find,
        findFirst: find,
        update: async ({ where, data }: any) => {
          const { sessionVersion, ...rest } = data;
          const m = byId(where.id);
          for (const [k, v] of Object.entries(rest)) if (v !== undefined) m[k] = v;
          if (sessionVersion?.increment) m.sessionVersion += sessionVersion.increment;
          return m;
        },
      },
      staffMessage: { findFirst: async () => ({ id: 'welcome' }) },
      memberLoginToken: {
        findFirst: async ({ where }: any) => codes.find((c) => c.memberId === where.memberId && c.shortCode === where.shortCode) ?? null,
        update: async () => null,
      },
    };
    service = new MobileService(prisma, jwt, {} as any, {} as any, {} as any, {} as any);
  });

  it('a phone number alone does not open an account with a PIN or a password', async () => {
    for (const phone of [PHONE.pin, PHONE.password]) {
      expect(await status(service.quickRegister({ orgSlug: 'hub', firstName: 'X', lastName: 'Y', phone } as any))).toBe(400);
      expect(await status(service.register({ orgSlug: 'hub', phone, requirePassword: false } as any))).toBe(400);
      expect(await status(service.resumeByPhone(phone, 'hub'))).toBe(400);
      expect(await status(service.login({ orgSlug: 'hub', phone } as any))).toBe(400);
    }
    // A new password is no way around the PIN either
    expect(await status(service.register({ orgSlug: 'hub', phone: PHONE.pin, password: 'mine1', requirePassword: true } as any))).toBe(400);
    expect(byId('pin').passwordHash).toBeNull();
    expect(byId('pin').firstName).toBe('Amel');
  });

  it('without a PIN the number still opens it, and the name stays', async () => {
    const r = await service.quickRegister({ orgSlug: 'hub', firstName: 'X', lastName: 'Y', phone: PHONE.light } as any);
    expect(r.member.firstName).toBe('Amel');
    expect(await status(service.login({ orgSlug: 'hub', phone: PHONE.light } as any))).toBe(200);
  });

  it('a label the app invented is replaced by the real name', async () => {
    byId('light').firstName = 'Visiteur 42';
    const r = await service.quickRegister({ orgSlug: 'hub', firstName: 'Sami', lastName: 'T', phone: PHONE.light } as any);
    expect([r.member.firstName, r.member.lastName]).toEqual(['Sami', 'T']);
  });

  it('a PIN is set only by the phone signed in to that account', async () => {
    const dto = { memberId: 'light', pin: '4321' };
    const { accessToken } = await service.login({ orgSlug: 'hub', phone: PHONE.light } as any);
    const other = (await service.loginWithPin({ phone: PHONE.pin, pin: '1234', orgSlug: 'hub' })).accessToken;
    expect(await status(service.setOwnPin(undefined, dto))).toBe(401);
    expect(await status(service.setOwnPin(`Bearer ${other}`, dto))).toBe(401);
    expect(await status(service.setOwnPin(`Bearer ${jwt.sign({ userId: 'light', role: 'ADMIN' }, { secret: 'test-access' })}`, dto))).toBe(401);
    expect(byId('light').pinHash).toBeNull();
    const mine = await service.setOwnPin(`Bearer ${accessToken}`, dto);
    // The PIN change ends the older sign-ins, not the phone that made it
    expect(await status(service.setOwnPin(`Bearer ${accessToken}`, dto))).toBe(401);
    expect(await status(service.renewMemberToken(`Bearer ${accessToken}`, { memberId: 'light', phone: PHONE.light }))).toBe(401);
    expect(await status(service.renewMemberToken(`Bearer ${mine.accessToken}`, { memberId: 'light' }))).toBe(200);
  });

  it('renews an old token silently, for its own member only', async () => {
    const { accessToken } = await service.renewMemberToken(old('pin'), { memberId: 'pin' });
    const p: any = jwt.decode(accessToken);
    expect([p.sub, p.v, Math.round((p.exp - p.iat) / 86_400)]).toEqual(['pin', 0, 400]);
    expect(await status(service.renewMemberToken(old('light'), { memberId: 'pin' }))).toBe(401);
    expect(await status(service.renewMemberToken(old('pin', { iat: 1 }), { memberId: 'pin' }))).toBe(401);
    const forged = `Bearer ${jwt.sign({ sub: 'pin', kind: 'member' }, { secret: 'other' })}`;
    expect(await status(service.renewMemberToken(forged, { memberId: 'pin' }))).toBe(401);
    // No token left: the number is enough only without a PIN
    expect(await status(service.renewMemberToken(undefined, { memberId: 'light', phone: PHONE.light }))).toBe(200);
    expect(await status(service.renewMemberToken(undefined, { memberId: 'light', phone: PHONE.pin }))).toBe(401);
    expect(await status(service.renewMemberToken(undefined, { memberId: 'light' }))).toBe(401);
    expect(await status(service.renewMemberToken(undefined, { memberId: 'pin', phone: PHONE.pin }))).toBe(401);
    byId('light').deletedAt = new Date();
    expect(await status(service.renewMemberToken(old('light'), { memberId: 'light', phone: PHONE.light }))).toBe(401);
  });

  it('5 wrong PINs block the account, parallel guesses included; reception unblocks it', async () => {
    const pin = (value: string) => status(service.loginWithPin({ phone: PHONE.pin, pin: value, orgSlug: 'hub' }));
    const tries = await Promise.all(Array.from({ length: 12 }, () => pin('0000')));
    expect(tries.filter((s) => s === 401)).toHaveLength(5);
    expect(tries.filter((s) => s === 429)).toHaveLength(7);
    expect(await pin('1234')).toBe(429);
    await service.setPin({ memberId: 'pin', pin: '9999' });
    expect(await pin('9999')).toBe(200);
  });

  it('passwords and reception codes have the same limit', async () => {
    const password = (v: string) => status(service.login({ orgSlug: 'hub', phone: PHONE.password, password: v } as any));
    const code = (v: string) => status(service.consumeLoginToken({ orgSlug: 'hub', phone: PHONE.light, shortCode: v }));
    codes.push({ id: 'c', memberId: 'light', shortCode: '123456', expiresAt: new Date(Date.now() + 1e6), usedAt: null, member: byId('light') });
    for (let i = 0; i < 5; i++) {
      expect(await password('wrong')).toBe(401);
      expect(await code('000000')).toBe(401);
    }
    expect(await password('secret')).toBe(429);
    expect(await code('123456')).toBe(429);
  });

  it('a good code resets the count, and the block ends after 15 minutes', () => {
    const a = new LoginAttempts();
    for (let i = 0; i < 4; i++) a.take('x', 0);
    a.clear('x');
    for (let i = 0; i < 5; i++) a.take('x', 0);
    expect(() => a.take('x', 14 * 60_000)).toThrow(/1 min/);
    expect(() => a.take('x', 15 * 60_000)).not.toThrow();
  });
});
