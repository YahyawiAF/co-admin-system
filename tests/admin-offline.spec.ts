/**
 * Admin without internet. Needs the built frontend, pointed at the stub API below:
 *   cd frontend && NEXT_PUBLIC_API_URL=http://localhost:5055 npx next build && npx next start -p 3055
 */
import { test, expect, type BrowserContext, type Page } from '@playwright/test';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

const APP = 'http://localhost:3055';
const today = () => new Date().toISOString();

let name = 'Amine';
let refuse = false; // answers 401, as when the sign-in is too old
let hits: string[] = [];

const member = () => ({ id: 'm1', firstName: name, lastName: 'Test', phone: '20000000', createdAt: today(), plan: 'Journal', credits: 0, points: 0 });
const row = () => ({ id: 'j1', memberID: 'm1', members: member(), registredTime: today(), createdAt: today(), leaveTime: null, isPayed: false, payedAmount: 0, isReservation: false, priceId: null, prices: null });

const api = http.createServer((req, res) => {
  const path = (req.url || '').split('?')[0];
  res.setHeader('Access-Control-Allow-Origin', req.headers.origin || '*');
  res.setHeader('Access-Control-Allow-Headers', 'content-type,authorization,x-app-module,x-organization-id');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,PUT,DELETE');
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  if (req.method === 'OPTIONS') return void res.writeHead(204).end();
  if (!path.startsWith('/socket.io')) hits.push(`${req.method} ${path}`);
  const send = (body: unknown, code = 200) => void res.writeHead(code, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
  if (path === '/auth/refresh') return void req.socket.destroy();
  if (path === '/organizations/admin-gate/check') return send({ hidden: false, allowed: true });
  if (refuse) return send({ message: 'Unauthorized' }, 401);
  if (path === '/journal') return send({ data: [row()], meta: { total: 1, lastPage: 1, currentPage: 1, perPage: 300 } });
  if (path === '/members/all') return send([member()]);
  if (path === '/members') return send({ data: [member()], meta: { total: 1, lastPage: 1, currentPage: 1, perPage: 20 } });
  if (/^\/organizations/.test(path)) return send([{ id: 'o1', name: 'Hub Test', slug: 'hub', isActive: true }]);
  if (/^\/(facilities|prices|products|booking|expenses|daily|abonnements|visit|product-orders)[^/]*(\/(all|pending|arrivals|admin))?$/.test(path)) return send([]);
  send({ message: 'stub' }, 404);
});
const sockets = new Set<import('node:net').Socket>();
api.on('connection', (s) => { sockets.add(s); s.on('close', () => sockets.delete(s)); });
const up = () => new Promise<void>((ok) => api.listen(5055, () => ok()));
const down = () => new Promise<void>((ok) => { api.close(() => ok()); sockets.forEach((s) => s.destroy()); });

test.describe.configure({ mode: 'serial' });
// shortcut: the GitHub job doesn't build or start the frontend, remove once it does
test.skip(!!process.env.CI, 'needs the built frontend on port 3055');
test.setTimeout(90_000);

const banner = (page: Page) => page.getByText(/Hors ligne.*lecture seule/);

async function openAdmin(context: BrowserContext) {
  await context.addInitScript(() => {
    if (localStorage.getItem('seeded')) return;
    localStorage.setItem('seeded', '1');
    localStorage.setItem('accessToken', 'a');
    localStorage.setItem('refreshToken', 'r');
    localStorage.setItem('user', JSON.stringify({ id: 'u1', fullname: 'Owner', role: 'SUPER_ADMIN', accessToken: 'a', refreshToken: 'r' }));
  });
  const page = await context.newPage();
  await page.goto(`${APP}/journal`);
  await expect(page.getByText('Amine').locator('visible=true').first()).toBeVisible();
  return page;
}

test.beforeAll(async () => { await up(); expect((api.address() as AddressInfo).port).toBe(5055); });
test.afterAll(down);
test.beforeEach(() => { name = 'Amine'; refuse = false; hits = []; });
test.use({ actionTimeout: 5_000, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

test('opens and reads offline, refuses to write, comes back fresh', async ({ context }) => {
  const errors: string[] = [];
  const page = await openAdmin(context);
  page.on('pageerror', (e) => errors.push(e.message));
  await expect(banner(page)).toBeHidden();
  await page.waitForFunction(() => !!localStorage.getItem('admin_pages_saved'), null, { timeout: 40_000 });

  await context.setOffline(true);
  await down();
  await page.reload();
  await expect(page.getByText('Amine').locator('visible=true').first()).toBeVisible();
  await expect(banner(page)).toBeVisible();

  // A page never opened on this phone, and one with a ?tab=
  await page.goto(`${APP}/members`);
  await expect(page).toHaveURL(/\/members/);
  await expect(banner(page)).toBeVisible();
  await page.getByRole('button', { name: '+ Nouveau membre' }).click();
  const form = page.getByRole('dialog').locator('form');
  await form.locator('input').nth(0).fill('Hors');
  await form.locator('input').nth(1).fill('Ligne');
  await form.locator('input[inputmode=tel]').fill('20111222');
  await form.locator('button[type=submit]').click();
  await expect(page.getByText(/rien n’est enregistré|vérifie avant de recommencer/)).toBeVisible();
  await page.goto(`${APP}/journal?tab=caisse`);
  await expect(banner(page)).toBeVisible();

  // Back: one refresh, new data, nothing sent by itself
  name = 'Salma';
  hits = [];
  await up();
  await context.setOffline(false);
  await expect(banner(page)).toBeHidden({ timeout: 15_000 });
  await page.goto(`${APP}/journal`);
  await expect(page.getByText('Salma').locator('visible=true').first()).toBeVisible();
  await expect(banner(page)).toBeHidden();
  expect(hits.filter((h) => !h.startsWith('GET') && !h.endsWith('/beat'))).toEqual([]);
  expect(errors).toEqual([]);
});

test('server down with the Wi-Fi up: list stays, no request storm', async ({ context }) => {
  const page = await openAdmin(context);
  await page.waitForTimeout(1500);
  await down();
  let calls = 0;
  page.on('request', (r) => { if (r.url().includes(':5055') && !r.url().includes('socket.io')) calls++; });
  await page.reload();
  await expect(banner(page)).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('Amine').locator('visible=true').first()).toBeVisible();
  await page.waitForTimeout(3000);
  calls = 0;
  await page.waitForTimeout(10_000);
  console.log('calls in 10 s, server down:', calls);
  expect(calls).toBeLessThan(25);
  await up();
});

test('an old sign-in and a dropped network do not sign out; signing out wipes the phone', async ({ context }) => {
  const page = await openAdmin(context);
  await page.waitForTimeout(1000);
  refuse = true;
  await page.reload();
  await page.waitForTimeout(3000);
  expect(await page.evaluate(() => localStorage.getItem('accessToken'))).toBe('a');
  await expect(page).toHaveURL(/journal/);
  refuse = false;
  expect(await page.evaluate(() => caches.has('collabora-admin-data-v1'))).toBe(true);
  await page.getByRole('button', { name: 'Menu' }).first().click();
  await page.getByText('Déconnexion').locator('visible=true').first().click();
  await expect(page).toHaveURL(/login/);
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => caches.has('collabora-admin-data-v1'))).toBe(false);
});
