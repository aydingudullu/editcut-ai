import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import express from 'express';
import { afterEach, describe, expect, it } from 'vitest';
import {
  AuthStore,
  FailureLimiter,
  createAuthService,
  hashPassword,
  needsRehash,
  parseTrustProxy,
  readCookie,
  resolveAuthConfig,
  verifyPassword,
  type AuthConfig,
} from '../../../server/auth';

const FAST = { N: 2 ** 10, r: 8, p: 1 };

function config(overrides: Partial<AuthConfig> = {}): AuthConfig {
  return {
    enabled: true,
    dbPath: ':memory:',
    registrationMode: 'first-user',
    setupToken: '',
    cookieSecure: 'auto',
    scrypt: FAST,
    warnings: [],
    ...overrides,
  };
}

interface Harness {
  base: string;
  close: () => Promise<void>;
  service: ReturnType<typeof createAuthService>;
}

const open: Harness[] = [];

async function startApp(cfg: AuthConfig = config()): Promise<Harness> {
  const service = createAuthService(cfg, cfg.enabled ? new AuthStore(':memory:') : undefined);
  const app = express();
  app.use(express.json());
  app.use('/api/auth', service.router);
  app.use('/api', (req, res, next) => {
    if (req.path === '/health') return next();
    service.requireAuth({ allowMcpToken: (r) => r.headers['x-mcp-token'] === 'tok' })(req, res, next);
  });
  app.get('/api/health', (_req, res) => res.json({ ok: true }));
  app.get('/api/mcp/history', (_req, res) => res.json({ history: [] }));
  const server: Server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const { port } = server.address() as AddressInfo;
  const h: Harness = {
    base: `http://127.0.0.1:${port}`,
    service,
    close: () =>
      new Promise((resolve) => {
        service.close();
        server.close(() => resolve());
      }),
  };
  open.push(h);
  return h;
}

afterEach(async () => {
  while (open.length) await open.pop()!.close();
});

async function post(h: Harness, path: string, body: unknown, cookie = '') {
  const res = await fetch(`${h.base}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
    body: JSON.stringify(body),
  });
  const setCookie = res.headers.get('set-cookie') ?? '';
  const cookieValue = /editcut_session=([^;]*)/.exec(setCookie)?.[1] ?? '';
  return { res, json: (await res.json()) as Record<string, any>, setCookie, session: cookieValue ? `editcut_session=${cookieValue}` : '' };
}

async function get(h: Harness, path: string, cookie = '') {
  const res = await fetch(`${h.base}${path}`, { headers: cookie ? { Cookie: cookie } : {} });
  return { res, json: (await res.json()) as Record<string, any> };
}

describe('password hashing', () => {
  it('verifies the right password and rejects others', async () => {
    const stored = await hashPassword('correct horse battery', FAST);
    expect(stored.startsWith('scrypt$1024$8$1$')).toBe(true);
    expect(await verifyPassword('correct horse battery', stored)).toBe(true);
    expect(await verifyPassword('correct horse batterY', stored)).toBe(false);
    expect(await verifyPassword('x', 'not-a-hash')).toBe(false);
  });

  it('uses a fresh salt each time and flags old parameters for rehash', async () => {
    const a = await hashPassword('same password!', FAST);
    const b = await hashPassword('same password!', FAST);
    expect(a).not.toBe(b);
    expect(needsRehash(a, FAST)).toBe(false);
    expect(needsRehash(a, { N: 2 ** 11, r: 8, p: 1 })).toBe(true);
  });
});

describe('registration policy', () => {
  it('makes the first account admin, then closes sign-up', async () => {
    const h = await startApp();
    expect((await get(h, '/api/auth/me')).json.registration.firstUser).toBe(true);

    const first = await post(h, '/api/auth/register', { username: 'Aydin', password: 'birinci-sifre-1' });
    expect(first.res.status).toBe(201);
    expect(first.json.user).toMatchObject({ username: 'aydin', role: 'admin' });
    expect(first.setCookie).toMatch(/HttpOnly/);
    expect(first.setCookie).toMatch(/SameSite=Lax/);
    expect(first.setCookie).not.toMatch(/Secure/); // plain http in the test

    const second = await post(h, '/api/auth/register', { username: 'misafir', password: 'ikinci-sifre-2' });
    expect(second.res.status).toBe(403);
    expect(second.json.code).toBe('REGISTRATION_CLOSED');
  });

  it('lets an invite code in once, as a normal user', async () => {
    const h = await startApp();
    const admin = await post(h, '/api/auth/register', { username: 'admin', password: 'yonetici-sifre' });
    const invite = await post(h, '/api/auth/invites', {}, admin.session);
    expect(invite.res.status).toBe(201);

    const joined = await post(h, '/api/auth/register', {
      username: 'editor',
      password: 'editor-sifresi',
      inviteCode: invite.json.code,
    });
    expect(joined.res.status).toBe(201);
    expect(joined.json.user.role).toBe('user');

    const reused = await post(h, '/api/auth/register', {
      username: 'editor2',
      password: 'editor-sifresi',
      inviteCode: invite.json.code,
    });
    expect(reused.res.status).toBe(403);
    expect(reused.json.code).toBe('INVITE_INVALID');
  });

  it('lets the admin open sign-up, and only the admin', async () => {
    const h = await startApp();
    const admin = await post(h, '/api/auth/register', { username: 'admin', password: 'yonetici-sifre' });
    const inv = await post(h, '/api/auth/invites', {}, admin.session);
    const user = await post(h, '/api/auth/register', { username: 'kisi', password: 'kisi-sifresi-1', inviteCode: inv.json.code });

    expect((await post(h, '/api/auth/registration', { open: true }, user.session)).res.status).toBe(403);
    expect((await post(h, '/api/auth/registration', { open: true }, admin.session)).res.status).toBe(200);
    expect((await post(h, '/api/auth/register', { username: 'acik', password: 'acik-kayit-1' })).res.status).toBe(201);
  });

  it('requires AUTH_SETUP_TOKEN for the first account when set', async () => {
    const h = await startApp(config({ setupToken: 'kurulum-anahtari' }));
    expect((await get(h, '/api/auth/me')).json.registration.setupTokenRequired).toBe(true);
    const bad = await post(h, '/api/auth/register', { username: 'admin', password: 'yonetici-sifre', setupToken: 'yanlis' });
    expect(bad.res.status).toBe(403);
    const good = await post(h, '/api/auth/register', { username: 'admin', password: 'yonetici-sifre', setupToken: 'kurulum-anahtari' });
    expect(good.res.status).toBe(201);
  });

  it('rejects weak input', async () => {
    const h = await startApp();
    expect((await post(h, '/api/auth/register', { username: 'a', password: 'yeterince-uzun' })).res.status).toBe(400);
    expect((await post(h, '/api/auth/register', { username: 'admin', password: 'kisa' })).res.status).toBe(400);
    expect((await post(h, '/api/auth/register', { username: 'adminadmin', password: 'adminadmin' })).res.status).toBe(400);
  });
});

describe('sessions and protection', () => {
  it('protects the API until sign-in and after sign-out', async () => {
    const h = await startApp();
    expect((await get(h, '/api/health')).res.status).toBe(200);
    const locked = await get(h, '/api/mcp/history');
    expect(locked.res.status).toBe(401);
    expect(locked.json.code).toBe('AUTH_REQUIRED');

    const reg = await post(h, '/api/auth/register', { username: 'admin', password: 'yonetici-sifre' });
    expect((await get(h, '/api/mcp/history', reg.session)).res.status).toBe(200);

    await post(h, '/api/auth/logout', {}, reg.session);
    expect((await get(h, '/api/mcp/history', reg.session)).res.status).toBe(401);
  });

  it('lets a valid MCP token read the routes that allow it', async () => {
    const h = await startApp();
    const res = await fetch(`${h.base}/api/mcp/history`, { headers: { 'x-mcp-token': 'tok' } });
    expect(res.status).toBe(200);
  });

  it('logs in with the right password only, case-insensitive username', async () => {
    const h = await startApp();
    await post(h, '/api/auth/register', { username: 'admin', password: 'yonetici-sifre' });
    expect((await post(h, '/api/auth/login', { username: 'ADMIN', password: 'yonetici-sifre' })).res.status).toBe(200);
    expect((await post(h, '/api/auth/login', { username: 'admin', password: 'yanlis-sifre!' })).res.status).toBe(401);
    expect((await post(h, '/api/auth/login', { username: 'yok', password: 'yanlis-sifre!' })).res.status).toBe(401);
  });

  it('locks login after repeated failures from one address', async () => {
    const h = await startApp();
    await post(h, '/api/auth/register', { username: 'admin', password: 'yonetici-sifre' });
    for (let i = 0; i < 10; i += 1) {
      expect((await post(h, '/api/auth/login', { username: 'admin', password: `yanlis-${i}-sifre` })).res.status).toBe(401);
    }
    const blocked = await post(h, '/api/auth/login', { username: 'admin', password: 'yonetici-sifre' });
    expect(blocked.res.status).toBe(429);
    expect(blocked.res.headers.get('retry-after')).toBeTruthy();
  });

  it('changing the password signs out other sessions', async () => {
    const h = await startApp();
    const a = await post(h, '/api/auth/register', { username: 'admin', password: 'yonetici-sifre' });
    const b = await post(h, '/api/auth/login', { username: 'admin', password: 'yonetici-sifre' });
    const change = await post(h, '/api/auth/password', { currentPassword: 'yonetici-sifre', newPassword: 'yeni-yonetici-sifre' }, a.session);
    expect(change.res.status).toBe(200);
    expect((await get(h, '/api/mcp/history', a.session)).res.status).toBe(200);
    expect((await get(h, '/api/mcp/history', b.session)).res.status).toBe(401);
    expect((await post(h, '/api/auth/login', { username: 'admin', password: 'yeni-yonetici-sifre' })).res.status).toBe(200);
  });

  it('admin cannot delete themselves; deleting a user ends their session', async () => {
    const h = await startApp();
    const admin = await post(h, '/api/auth/register', { username: 'admin', password: 'yonetici-sifre' });
    const inv = await post(h, '/api/auth/invites', {}, admin.session);
    const user = await post(h, '/api/auth/register', { username: 'kisi', password: 'kisi-sifresi-1', inviteCode: inv.json.code });
    const del = async (id: number) =>
      fetch(`${h.base}/api/auth/users/${id}`, { method: 'DELETE', headers: { Cookie: admin.session } });
    expect((await del(admin.json.user.id)).status).toBe(400);
    expect((await del(user.json.user.id)).status).toBe(200);
    expect((await get(h, '/api/mcp/history', user.session)).res.status).toBe(401);
  });

  it('expired sessions are refused', () => {
    const store = new AuthStore(':memory:');
    const user = store.createUser('admin', 'scrypt$1$1$1$x$y');
    const { token } = store.createSession(user.id, -1);
    expect(store.getSessionUser(token)).toBeNull();
    store.close();
  });

  it('with login off, everything is open as the local admin', async () => {
    const h = await startApp(config({ enabled: false }));
    expect((await get(h, '/api/mcp/history')).res.status).toBe(200);
    expect((await get(h, '/api/auth/me')).json).toMatchObject({ authEnabled: false, authenticated: true });
  });
});

describe('configuration helpers', () => {
  it('ignores AUTH_DISABLED on a network-facing server', () => {
    const net = resolveAuthConfig({ AUTH_DISABLED: 'true' }, { hostIsLoopback: false, cwd: '/srv' });
    expect(net.enabled).toBe(true);
    expect(net.warnings.length).toBe(1);
    expect(net.dbPath).toBe('/srv/data/editcut-auth.db');
    const local = resolveAuthConfig({ AUTH_DISABLED: 'true' }, { hostIsLoopback: true });
    expect(local.enabled).toBe(false);
  });

  it('reads registration mode, cookie and db path settings', () => {
    const c = resolveAuthConfig(
      { AUTH_REGISTRATION: 'open', COOKIE_SECURE: 'true', AUTH_DB_PATH: '/x/users.db' },
      { hostIsLoopback: false }
    );
    expect(c).toMatchObject({ registrationMode: 'open', cookieSecure: true, dbPath: '/x/users.db' });
  });

  it('parses TRUST_PROXY to a hop count by default', () => {
    expect(parseTrustProxy(undefined)).toBeUndefined();
    expect(parseTrustProxy('false')).toBeUndefined();
    expect(parseTrustProxy('true')).toBe(1);
    expect(parseTrustProxy('2')).toBe(2);
    expect(parseTrustProxy('loopback')).toBe('loopback');
  });

  it('reads one cookie out of several', () => {
    const req = { headers: { cookie: 'a=1; editcut_session=abc%2Fdef; b=2' } } as any;
    expect(readCookie(req, 'editcut_session')).toBe('abc/def');
    expect(readCookie(req, 'missing')).toBe('');
  });

  it('failure limiter locks after max failures and clears', () => {
    const lim = new FailureLimiter(1000, 2);
    lim.fail('k', 0);
    expect(lim.retryAfter('k', 10)).toBe(0);
    lim.fail('k', 10);
    expect(lim.retryAfter('k', 20)).toBeGreaterThan(0);
    expect(lim.retryAfter('k', 2000)).toBe(0);
    lim.fail('k', 2000);
    lim.clear('k');
    expect(lim.retryAfter('k', 2001)).toBe(0);
  });
});
