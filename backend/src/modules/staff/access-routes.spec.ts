import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { PrismaService } from 'database/prisma.service';
import * as request from 'supertest';

/**
 * The whole app over HTTP with a fake database: which routes answer without a
 * login, and what each account gets. A new route is closed unless listed here.
 */
const ID = '11111111-1111-4111-8111-111111111111';
const ORG = '22222222-2222-4222-8222-222222222222';

const PUBLIC = `
GET /
GET /img/:file
POST /auth/login
POST /auth/signup
GET /auth/refresh
POST /auth/forgot-password
POST /auth/reset-password/:token
POST /auth/logout
GET /auth/protected
GET /organizations
GET /organizations/admin-gate/check
GET /organizations/admin-gate/verify
GET /organizations/:slug
GET /users/:id
PATCH /users/change-password
PATCH /users/:id
POST /mobile/auth/register
POST /mobile/auth/login
POST /mobile/auth/pin-login
POST /mobile/auth/set-pin
POST /mobile/auth/renew
POST /mobile/auth/magic-consume
POST /mobile/auth/quick-register
POST /mobile/auth/lookup-phone
GET /mobile/tarifs
GET /mobile/seat-settings
GET /mobile/floor-plan
GET /mobile/status/:memberId
GET /mobile/points/:memberId
POST /mobile/points/award
POST /mobile/points/claim
GET /mobile/history/:memberId
GET /mobile/subscriptions/:memberId
PATCH /mobile/profile
GET /mobile/community
GET /mobile/community/feed
GET /mobile/community/member/:id
GET /mobile/products
POST /mobile/order
PATCH /mobile/order/:id
PATCH /mobile/order/:id/cancel
GET /mobile/orders/:memberId
GET /mobile/messages/:memberId
GET /mobile/messages/:memberId/thread/:peerId
POST /mobile/messages
GET /mobile/resume
POST /mobile/session/start
POST /mobile/session/scan-in
POST /mobile/session/start-auto
PATCH /mobile/session/:id/fix-tariff
GET /mobile/pricing-context
POST /mobile/session/claim-seat
PATCH /mobile/session/:id/checkout
POST /mobile/subscription/start
POST /mobile/visit-request
GET /mobile/visit-request/:id
PATCH /mobile/visit-request/:id/cancel
POST /mobile/staff-message
PATCH /mobile/staff-thread/:memberId/read
GET /mobile/staff-messages/:memberId
PATCH /mobile/staff-messages/:id/read
GET /mobile/push/vapid-public-key
POST /mobile/push/subscribe
POST /mobile/push/unsubscribe
POST /mobile/booking-request
GET /mobile/booking-availability
GET /mobile/review/:memberId
GET /mobile/popups/:memberId
GET /mobile/house-rules/:memberId
POST /mobile/house-rules/:memberId/accept
POST /mobile/review/:memberId/:action
GET /mobile/qr/:memberId
GET /mobile/referral/:memberId
POST /mobile/referral/claim
POST /mobile/public/booking-request
GET /mobile/booking-request/:memberId
PATCH /mobile/booking-request/:id/cancel
PATCH /mobile/booking-request/:id/wait
GET /mobile/member/:memberId/booking-fees
GET /mobile/onboarding
POST /mobile/onboarding
GET /mobile/offers
POST /mobile/links/:code/open
GET /mobile/events
GET /mobile/events/mine/:memberId
GET /mobile/events/:id/attendees
GET /mobile/events/:id
POST /mobile/events/:id/register
POST /mobile/events/:id/register-guest
DELETE /mobile/events/:id/register
POST /mobile/events/:id/feedback
GET /mobile/promotions
GET /mobile/promotions/vouchers
POST /mobile/promotions/:id/track
GET /mobile/surveys/:org/:slug
POST /mobile/surveys/:org/:slug/visit
POST /mobile/surveys/:org/:slug/start
POST /mobile/surveys/:org/:slug/responses
`
  .trim()
  .split('\n')
  .sort();

const day = new Date('2027-01-01T10:00:00Z');
const expense = (id: string, over: object) => ({
  id, label: id, amount: 10, category: 'STOCK_CAFE', source: 'CAISSE', kind: 'JOURNALIER',
  isPersonal: false, expenseId: null, expense: null, Summary: null, coffreEntry: null, date: day, createdAt: day, ...over,
});
const EXPENSES = [
  expense('lait', {}),
  expense('ancien-sans-categorie-café', { label: 'Café', category: null }),
  expense('salaire', { label: 'Sami', category: 'SALAIRES' }),
  expense('salaire-mal-range', { label: 'Salaire Sami', category: 'AUTRE' }),
  expense('salaire-en-note', { label: 'Divers', category: 'AUTRE', Summary: 'salaire décembre' }),
  expense('a-classer', { label: 'Avance Sami', category: null }),
  expense('perso', { isPersonal: true }),
  expense('perso-categorie', { category: 'PERSO' }),
  expense('coffre', { source: 'COFFRE', coffreEntry: { id: 'c' } }),
  expense('banque', { source: 'AUTRE' }),
  expense('charge', { kind: 'MENSUEL' }),
  expense('charge-modele', { expenseId: 'e', expense: { name: 'Box', amount: 50, type: 'MENSUEL' } }),
];
const SEEN_BY_STAFF = ['ancien-sans-categorie-café', 'lait'];

const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];
const USERS: Record<string, any> = {};
const journalRead = { journal: { read: true, write: false, delete: 'none' } };

describe('access', () => {
  let app: INestApplication;
  let jwt: JwtService;
  const tokens: Record<string, string> = {};
  const updated: any[] = [];

  const sign = (payload: object) => jwt.sign(payload, { secret: process.env.JWT_ACCESS_SECRET, expiresIn: '1h' });
  const call = (method: string, path: string, token?: string) => {
    const r = (request(app.getHttpServer()) as any)[method.toLowerCase()](path);
    return token ? r.set('Authorization', `Bearer ${token}`) : r;
  };

  beforeAll(async () => {
    process.env.JWT_ACCESS_SECRET = 'test-access';
    process.env.JWT_REFRESH_SECRET = 'test-refresh';

    const model = (name: string) =>
      new Proxy({} as any, {
        get: (_t, fn: string) => async (args: any) => {
          if (name === 'user' && fn === 'findUnique') return USERS[args.where.id] ?? null;
          if (name === 'user' && fn === 'findFirst') {
            return Object.values(USERS).find((u) => u.accessToken && u.accessToken === args.where.accessToken) ?? null;
          }
          if (name === 'user' && fn === 'update') {
            updated.push(args);
            return { ...USERS[args.where.id], ...args.data };
          }
          if (name === 'dailyExpense' && fn === 'findMany') return EXPENSES;
          if (name === 'dailyExpense' && fn === 'findUnique') return EXPENSES.find((e) => e.id === args.where.id) ?? null;
          if (fn === 'findMany' || fn === 'groupBy') return [];
          if (fn === 'count') return 0;
          return null;
        },
      });
    const prisma = new Proxy({} as any, {
      get: (_t, k) => {
        if (typeof k !== 'string' || ['then', 'onModuleInit', 'onModuleDestroy', 'onApplicationBootstrap', 'onApplicationShutdown', 'beforeApplicationShutdown', 'enableShutdownHooks'].includes(k)) return undefined;
        return k.startsWith('$') ? async () => [] : model(k);
      },
    });

    const { AppModule } = await import('src/app.module');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(PrismaService).useValue(prisma).compile();
    app = mod.createNestApplication();
    app.useLogger(false);
    await app.init();
    jwt = new JwtService({});

    const user = (key: string, role: string, over: object = {}) => {
      const id = `${ID.slice(0, -1)}${Object.keys(USERS).length + 2}`;
      tokens[key] = sign({ userId: id, email: `${key}@x.tn`, role });
      USERS[id] = {
        id, role, isActive: false, deletedAt: null, accessToken: tokens[key], refreshToken: 'hash',
        organizationMemberships: [], staffDayAccess: [], ...over,
      };
      return id;
    };
    user('owner', 'ADMIN');
    user('orgAdmin', 'ORG_ADMIN');
    user('visitorAccount', 'USER');
    const staff = (permissions: object) => ({
      isActive: true,
      organizationMemberships: [{ organizationId: ORG, permissions, workDays: ALL_DAYS, freeStart: true }],
      staffDayAccess: [{ organizationId: ORG, open: true }],
    });
    user('worker', 'STAFF', staff(journalRead));
    user('noRights', 'STAFF', staff({}));
  }, 60_000);

  afterAll(() => app?.close());

  const routes = () =>
    (app.getHttpAdapter().getInstance()._router.stack as any[])
      .filter((l) => l.route)
      .flatMap((l) => Object.keys(l.route.methods).map((m) => `${m.toUpperCase()} ${l.route.path}`));
  const fill = (path: string) => path.replace(/:\w+/g, ID);
  const blocked = (r: any) => r.status === 401 && r.body.message === 'Connexion requise';

  it('without a login, only the listed routes answer', async () => {
    const open: string[] = [];
    for (const route of routes()) {
      const [method, path] = route.split(' ');
      if (!blocked(await call(method, fill(path)))) open.push(route);
    }
    expect(routes().length).toBeGreaterThan(300);
    expect(open.sort()).toEqual(PUBLIC);
  }, 60_000);

  it('reads and writes give 401 without a login or with a visitor, expired or reset token', async () => {
    const id = Object.keys(USERS)[0];
    const bad = {
      none: undefined,
      visitor: sign({ sub: ID, phone: null, kind: 'member' }),
      reset: sign({ userId: id, email: 'owner@x.tn' }),
      forged: jwt.sign({ userId: id, role: 'ADMIN' }, { secret: 'other' }),
      expired: jwt.sign({ userId: id, role: 'ADMIN' }, { secret: process.env.JWT_ACCESS_SECRET, expiresIn: -10 }),
    };
    for (const token of Object.values(bad)) {
      for (const r of ['GET /caisse/summary', 'POST /caisse/close', 'GET /expenses/daily', 'POST /expenses/daily', 'DELETE /expenses/x', 'GET /ops-events']) {
        const [m, p] = r.split(' ');
        expect([r, (await call(m, p, token)).status]).toEqual([r, 401]);
      }
    }
  });

  it('a self-made USER account gets no admin route', async () => {
    for (const p of ['/caisse/summary', '/expenses/daily', '/ops-events', '/members', '/journal']) {
      expect((await call('GET', p, tokens.visitorAccount)).status).toBe(403);
    }
  });

  it('owner: every dépense, as before', async () => {
    for (const who of ['owner', 'orgAdmin']) {
      for (const p of ['/expenses/daily', '/expenses/daily/all']) {
        const r = await call('GET', p, tokens[who]);
        expect(r.status).toBe(200);
        expect(r.body.map((e: any) => e.id).sort()).toEqual(EXPENSES.map((e) => e.id).sort());
      }
      expect((await call('GET', '/expenses/daily/salaire', tokens[who])).body.id).toBe('salaire');
      expect((await call('GET', '/expenses/daily/suggestions', tokens[who])).text).toContain('Salaire Sami');
    }
  });

  it('owner: two devices at once, until signed out', async () => {
    const id = Object.keys(USERS)[0];
    const phone = sign({ userId: id, email: 'phone', role: 'ADMIN' });
    for (const t of [phone, tokens.owner]) {
      expect((await call('GET', '/expenses/daily', t)).status).toBe(200);
      // Guarded a second time by JwtAuthGuard
      expect((await call('GET', '/auth/protected', t)).status).toBe(200);
    }
    const { StaffAccessGuard } = await import('./staff-access.guard');
    USERS[id].refreshToken = null;
    app.get(StaffAccessGuard).invalidate(id);
    expect((await call('GET', '/expenses/daily', phone)).status).toBe(401);
    USERS[id].refreshToken = 'hash';
    app.get(StaffAccessGuard).invalidate(id);
  });

  it('worker with Journal access: everyday purchases only', async () => {
    for (const p of ['/expenses/daily', '/expenses/daily/all']) {
      const r = await call('GET', p, tokens.worker);
      expect(r.status).toBe(200);
      expect(r.body.map((e: any) => e.id).sort()).toEqual(SEEN_BY_STAFF);
    }
    const s = await call('GET', '/expenses/daily/suggestions', tokens.worker);
    expect(s.body.map((e: any) => e.label).sort()).toEqual(['Café', 'lait']);
    for (const e of EXPENSES) {
      const r = await call('GET', `/expenses/daily/${encodeURIComponent(e.id)}`, tokens.worker);
      expect([e.id, r.body?.id === e.id]).toEqual([e.id, SEEN_BY_STAFF.includes(e.id)]);
    }
  });

  it('worker: no caisse, no charges, no writing; nothing at all without rights', async () => {
    for (const r of ['GET /caisse/summary', 'GET /caisse/coffre', 'GET /expenses', 'GET /expenses/month', 'POST /expenses/daily', 'DELETE /expenses/daily/lait']) {
      const [m, p] = r.split(' ');
      expect([r, (await call(m, p, tokens.worker)).status]).toEqual([r, 403]);
    }
    expect((await call('GET', '/expenses/daily', tokens.noRights)).status).toBe(403);
  });

  it('accounts: each edits only itself, never its role; an admin edits all', async () => {
    const ids = Object.keys(USERS);
    const [owner, , account] = ids;
    const patch = (id: string, token: string, body: object) => call('PATCH', `/users/${id}`, token).send(body);
    expect((await patch(owner, tokens.visitorAccount, { password: 'x' })).status).toBe(403);
    expect((await call('GET', `/users/${owner}`, tokens.visitorAccount)).status).toBe(403);
    expect((await call('DELETE', `/users/${owner}`, tokens.visitorAccount)).status).toBe(403);
    updated.length = 0;
    expect((await patch(account, tokens.visitorAccount, { email: 'new@x.tn', role: 'ADMIN' })).status).toBe(200);
    expect(updated[0].data).toEqual({ email: 'new@x.tn' });
    expect((await patch(account, tokens.owner, { role: 'ORG_ADMIN' })).status).toBe(200);
    expect(updated[1].data).toEqual({ role: 'ORG_ADMIN' });
  });
});
