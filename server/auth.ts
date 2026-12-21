/**
 * Local user accounts for the studio: a small SQLite file (node:sqlite, no native
 * modules), scrypt password hashes, HttpOnly session cookies, login throttling and
 * a registration policy (the first account becomes admin, then sign-up closes
 * unless the admin opens it or hands out an invite code).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { promisify } from 'node:util';
import express, { type NextFunction, type Request, type Response } from 'express';
import { noteDenyReason } from './securityMiddleware';

const scryptAsync = promisify(crypto.scrypt) as (
  password: crypto.BinaryLike,
  salt: crypto.BinaryLike,
  keylen: number,
  options: crypto.ScryptOptions
) => Promise<Buffer>;

// ---------------------------------------------------------------------------
// Password hashing (scrypt; parameters are stored with each hash)
// ---------------------------------------------------------------------------

export interface ScryptParams {
  N: number;
  r: number;
  p: number;
}

/** OWASP-recommended scrypt setting that costs about 64 MiB per hash. */
export const DEFAULT_SCRYPT_PARAMS: ScryptParams = { N: 2 ** 16, r: 8, p: 2 };
const KEY_LEN = 32;

function scryptMaxmem({ N, r }: ScryptParams): number {
  return 128 * N * r + 32 * 1024 * 1024;
}

export async function hashPassword(
  password: string,
  params: ScryptParams = DEFAULT_SCRYPT_PARAMS
): Promise<string> {
  const salt = crypto.randomBytes(16);
  const key = await scryptAsync(password.normalize('NFKC'), salt, KEY_LEN, {
    ...params,
    maxmem: scryptMaxmem(params),
  });
  return `scrypt$${params.N}$${params.r}$${params.p}$${salt.toString('base64url')}$${key.toString('base64url')}`;
}

export function parsePasswordHash(
  stored: string
): { params: ScryptParams; salt: Buffer; key: Buffer } | null {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return null;
  const [N, r, p] = [Number(parts[1]), Number(parts[2]), Number(parts[3])];
  if (![N, r, p].every((n) => Number.isInteger(n) && n > 0)) return null;
  if (N > 2 ** 20 || r > 32 || p > 16) return null;
  const salt = Buffer.from(parts[4], 'base64url');
  const key = Buffer.from(parts[5], 'base64url');
  if (salt.length < 8 || key.length !== KEY_LEN) return null;
  return { params: { N, r, p }, salt, key };
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parsed = parsePasswordHash(stored);
  if (!parsed) return false;
  const key = await scryptAsync(password.normalize('NFKC'), parsed.salt, KEY_LEN, {
    ...parsed.params,
    maxmem: scryptMaxmem(parsed.params),
  });
  return crypto.timingSafeEqual(key, parsed.key);
}

export function needsRehash(stored: string, params: ScryptParams): boolean {
  const parsed = parsePasswordHash(stored);
  if (!parsed) return true;
  return parsed.params.N !== params.N || parsed.params.r !== params.r || parsed.params.p !== params.p;
}

function sha256(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function randomToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

export const USERNAME_PATTERN = /^[a-z0-9][a-z0-9._-]{2,31}$/;
export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_LENGTH = 256;

export function normalizeUsername(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim().toLowerCase() : '';
}

export function validateUsername(username: string): string | null {
  if (!USERNAME_PATTERN.test(username)) {
    return 'Kullanıcı adı 3-32 karakter olmalı; harf, rakam, nokta, tire ve alt çizgi kullanılabilir.';
  }
  return null;
}

export function validatePassword(password: unknown, username = ''): string | null {
  if (typeof password !== 'string' || password.length < PASSWORD_MIN_LENGTH) {
    return `Şifre en az ${PASSWORD_MIN_LENGTH} karakter olmalı.`;
  }
  if (password.length > PASSWORD_MAX_LENGTH) {
    return `Şifre en fazla ${PASSWORD_MAX_LENGTH} karakter olabilir.`;
  }
  if (username && password.toLowerCase() === username) {
    return 'Şifre kullanıcı adıyla aynı olamaz.';
  }
  return null;
}

// ---------------------------------------------------------------------------
// Store (node:sqlite)
// ---------------------------------------------------------------------------

export type UserRole = 'admin' | 'user';

export interface AuthUser {
  id: number;
  username: string;
  role: UserRole;
  createdAt: number;
}

interface UserRow {
  id: number;
  username: string;
  role: string;
  password_hash: string;
  created_at: number;
}

// Minimal structural type for node:sqlite so the module type-checks on any @types/node.
export interface SqliteStatement {
  run(...params: unknown[]): { changes: number | bigint; lastInsertRowid: number | bigint };
  get(...params: unknown[]): unknown;
  all(...params: unknown[]): unknown[];
}
export interface SqliteDatabase {
  exec(sql: string): void;
  prepare(sql: string): SqliteStatement;
  close(): void;
}

export function openSqlite(file: string): SqliteDatabase {
  const require = createRequire(import.meta.url);
  // node:sqlite prints an "experimental" warning on first load; keep the console clean.
  const originalEmit = process.emitWarning;
  process.emitWarning = ((warning: string | Error, ...rest: unknown[]) => {
    const text = typeof warning === 'string' ? warning : warning?.message ?? '';
    if (/sqlite/i.test(text)) return;
    return (originalEmit as (...args: unknown[]) => void).call(process, warning, ...rest);
  }) as typeof process.emitWarning;
  let mod: { DatabaseSync: new (file: string) => SqliteDatabase };
  try {
    mod = require('node:sqlite');
  } catch (err) {
    throw new Error(
      `Kullanıcı veritabanı için Node.js 22.13 veya daha yenisi gerekiyor (çalışan sürüm ${process.version}). ` +
        `Ayrıntı: ${err instanceof Error ? err.message : String(err)}`
    );
  } finally {
    process.emitWarning = originalEmit;
  }
  return new mod.DatabaseSync(file);
}

export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export class AuthStore {
  private db: SqliteDatabase;

  constructor(file: string) {
    if (file !== ':memory:') fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true, mode: 0o700 });
    this.db = openSqlite(file);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('admin', 'user')),
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
      CREATE TABLE IF NOT EXISTS invites (
        code_hash TEXT PRIMARY KEY,
        created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        used_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        used_at INTEGER
      );
      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `);
    if (file !== ':memory:') {
      try {
        fs.chmodSync(file, 0o600);
      } catch {
        // Windows or read-only filesystems: not fatal.
      }
    }
  }

  /** Exposes the shared SQLite handle for companion studio tables (MCP tokens, quotas, projects). */
  getDb(): SqliteDatabase {
    return this.db;
  }

  close(): void {
    this.db.close();
  }

  private toUser(row: UserRow): AuthUser {
    return {
      id: Number(row.id),
      username: row.username,
      role: row.role === 'admin' ? 'admin' : 'user',
      createdAt: Number(row.created_at),
    };
  }

  userCount(): number {
    const row = this.db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number };
    return Number(row.n);
  }

  adminCount(): number {
    const row = this.db
      .prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'")
      .get() as { n: number };
    return Number(row.n);
  }

  findUserRow(username: string): (AuthUser & { passwordHash: string }) | null {
    const row = this.db
      .prepare('SELECT * FROM users WHERE username = ?')
      .get(username) as UserRow | undefined;
    return row ? { ...this.toUser(row), passwordHash: row.password_hash } : null;
  }

  findUserById(id: number): AuthUser | null {
    const row = this.db.prepare('SELECT * FROM users WHERE id = ?').get(id) as UserRow | undefined;
    return row ? this.toUser(row) : null;
  }

  listUsers(): AuthUser[] {
    return (this.db.prepare('SELECT * FROM users ORDER BY id').all() as UserRow[]).map((r) =>
      this.toUser(r)
    );
  }

  /** Inserts a user; the first account in an empty database always becomes admin. */
  createUser(username: string, passwordHash: string, role: UserRole = 'user'): AuthUser {
    const finalRole: UserRole = this.userCount() === 0 ? 'admin' : role;
    const now = Date.now();
    const result = this.db
      .prepare('INSERT INTO users (username, password_hash, role, created_at) VALUES (?, ?, ?, ?)')
      .run(username, passwordHash, finalRole, now);
    return { id: Number(result.lastInsertRowid), username, role: finalRole, createdAt: now };
  }

  setPasswordHash(userId: number, passwordHash: string): void {
    this.db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(passwordHash, userId);
  }

  deleteUser(userId: number): boolean {
    return Number(this.db.prepare('DELETE FROM users WHERE id = ?').run(userId).changes) > 0;
  }

  createSession(userId: number, ttlMs = SESSION_TTL_MS): { token: string; expiresAt: number } {
    const token = randomToken(32);
    const now = Date.now();
    const expiresAt = now + ttlMs;
    this.db
      .prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
      .run(sha256(token), userId, now, expiresAt);
    return { token, expiresAt };
  }

  getSessionUser(token: string): AuthUser | null {
    if (!token || token.length > 128) return null;
    const row = this.db
      .prepare(
        `SELECT u.*, s.expires_at AS session_expires FROM sessions s
         JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`
      )
      .get(sha256(token)) as (UserRow & { session_expires: number }) | undefined;
    if (!row) return null;
    if (Number(row.session_expires) <= Date.now()) {
      this.deleteSession(token);
      return null;
    }
    return this.toUser(row);
  }

  deleteSession(token: string): void {
    this.db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
  }

  deleteUserSessions(userId: number, exceptToken?: string): void {
    if (exceptToken) {
      this.db
        .prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?')
        .run(userId, sha256(exceptToken));
    } else {
      this.db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
    }
  }

  pruneExpired(now = Date.now()): void {
    this.db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now);
    this.db.prepare('DELETE FROM invites WHERE expires_at <= ? AND used_at IS NULL').run(now);
  }

  getSetting(key: string): string | null {
    const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as
      | { value: string }
      | undefined;
    return row ? row.value : null;
  }

  setSetting(key: string, value: string): void {
    this.db
      .prepare(
        'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
      )
      .run(key, value);
  }

  createInvite(createdBy: number, ttlMs = INVITE_TTL_MS): { code: string; expiresAt: number } {
    const code = randomToken(12);
    const now = Date.now();
    const expiresAt = now + ttlMs;
    this.db
      .prepare('INSERT INTO invites (code_hash, created_by, created_at, expires_at) VALUES (?, ?, ?, ?)')
      .run(sha256(code), createdBy, now, expiresAt);
    return { code, expiresAt };
  }

  isInviteValid(code: string): boolean {
    if (!code || code.length > 64) return false;
    const row = this.db
      .prepare('SELECT expires_at, used_at FROM invites WHERE code_hash = ?')
      .get(sha256(code)) as { expires_at: number; used_at: number | null } | undefined;
    return Boolean(row && row.used_at == null && Number(row.expires_at) > Date.now());
  }

  /** Marks an invite as used; false if it was already used or has expired. */
  consumeInvite(code: string, userId: number): boolean {
    const result = this.db
      .prepare(
        'UPDATE invites SET used_by = ?, used_at = ? WHERE code_hash = ? AND used_at IS NULL AND expires_at > ?'
      )
      .run(userId, Date.now(), sha256(code), Date.now());
    return Number(result.changes) > 0;
  }

  /** Runs `fn` inside one SQLite transaction. */
  transaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const value = fn();
      this.db.exec('COMMIT');
      return value;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }
}

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

export type RegistrationMode = 'first-user' | 'open';

export interface AuthConfig {
  enabled: boolean;
  dbPath: string;
  registrationMode: RegistrationMode;
  /** When set, creating the very first (admin) account requires this token. */
  setupToken: string;
  /** 'auto' marks the cookie Secure when the request arrived over HTTPS. */
  cookieSecure: 'auto' | boolean;
  /** Defaults to 'Lax'. Use 'None' (with Secure + Partitioned) when embedded in a cross-site HTTPS iframe. */
  cookieSameSite?: 'Lax' | 'None';
  scrypt: ScryptParams;
  warnings: string[];
}

export function resolveAuthConfig(
  env: Record<string, string | undefined>,
  opts: { hostIsLoopback: boolean; cwd?: string }
): AuthConfig {
  const warnings: string[] = [];
  const disabledRequested = /^(1|true|yes)$/i.test(env.AUTH_DISABLED?.trim() ?? '');
  let enabled = true;
  if (disabledRequested) {
    if (opts.hostIsLoopback) {
      enabled = false;
    } else {
      warnings.push(
        'AUTH_DISABLED yok sayıldı: sunucu ağa açık (HOST loopback değil), giriş zorunlu kalıyor.'
      );
    }
  }

  const rawMode = (env.AUTH_REGISTRATION ?? '').trim().toLowerCase();
  let registrationMode: RegistrationMode = 'first-user';
  if (rawMode === 'open') registrationMode = 'open';
  else if (rawMode && rawMode !== 'first-user') {
    warnings.push(`AUTH_REGISTRATION="${rawMode}" tanınmadı; "first-user" kullanılıyor.`);
  }

  const isAiStudioPreview = /^ais-(dev|pre)-/i.test(env.K_SERVICE?.trim() ?? '');
  const rawSameSite = (env.COOKIE_SAMESITE ?? '').trim().toLowerCase();
  const cookieSameSite: 'Lax' | 'None' =
    rawSameSite === 'none'
      ? 'None'
      : rawSameSite === 'lax'
        ? 'Lax'
        : isAiStudioPreview
          ? 'None'
          : 'Lax';

  const rawSecure = (env.COOKIE_SECURE ?? '').trim().toLowerCase();
  const cookieSecure: 'auto' | boolean =
    rawSecure === 'true' || rawSecure === '1'
      ? true
      : rawSecure === 'false' || rawSecure === '0'
        ? false
        : cookieSameSite === 'None'
          ? true
          : 'auto';

  const dataDir = env.DATA_DIR?.trim() || path.join(opts.cwd ?? process.cwd(), 'data');
  const dbPath = env.AUTH_DB_PATH?.trim() || path.join(dataDir, 'editcut-auth.db');

  return {
    enabled,
    dbPath,
    registrationMode,
    setupToken: env.AUTH_SETUP_TOKEN?.trim() ?? '',
    cookieSecure,
    cookieSameSite,
    scrypt: DEFAULT_SCRYPT_PARAMS,
    warnings,
  };
}

// ---------------------------------------------------------------------------
// Cookies
// ---------------------------------------------------------------------------

export const SESSION_COOKIE = 'editcut_session';

export function readCookie(req: Request, name: string): string {
  const header = req.headers.cookie;
  if (typeof header !== 'string' || !header) return '';
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    if (part.slice(0, idx).trim() !== name) continue;
    const value = part.slice(idx + 1).trim();
    try {
      return decodeURIComponent(value);
    } catch {
      return '';
    }
  }
  return '';
}

function isSecureRequest(req: Request, mode: 'auto' | boolean): boolean {
  if (mode !== 'auto') return mode;
  return req.secure === true;
}

function setSessionCookie(
  req: Request,
  res: Response,
  token: string,
  maxAgeMs: number,
  secureMode: 'auto' | boolean,
  sameSite: 'Lax' | 'None' = 'Lax'
): void {
  const parts = [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `SameSite=${sameSite}`,
    `Max-Age=${Math.max(0, Math.floor(maxAgeMs / 1000))}`,
  ];
  if (sameSite === 'None' || isSecureRequest(req, secureMode)) parts.push('Secure');
  if (sameSite === 'None') parts.push('Partitioned');
  res.append('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(
  req: Request,
  res: Response,
  secureMode: 'auto' | boolean,
  sameSite: 'Lax' | 'None' = 'Lax'
): void {
  setSessionCookie(req, res, '', 0, secureMode, sameSite);
}

// ---------------------------------------------------------------------------
// Login / sign-up throttling (failures only)
// ---------------------------------------------------------------------------

export class FailureLimiter {
  private buckets = new Map<string, { count: number; resetAt: number }>();

  constructor(
    private windowMs: number,
    private max: number
  ) {}

  /** Seconds to wait if `key` is locked out, otherwise 0. */
  retryAfter(key: string, now = Date.now()): number {
    const b = this.buckets.get(key);
    if (!b || b.resetAt <= now) return 0;
    return b.count >= this.max ? Math.ceil((b.resetAt - now) / 1000) : 0;
  }

  fail(key: string, now = Date.now()): void {
    if (this.buckets.size > 5000) {
      for (const [k, v] of this.buckets) if (v.resetAt <= now) this.buckets.delete(k);
    }
    const b = this.buckets.get(key);
    if (!b || b.resetAt <= now) this.buckets.set(key, { count: 1, resetAt: now + this.windowMs });
    else b.count += 1;
  }

  clear(key: string): void {
    this.buckets.delete(key);
  }
}

function clientIp(req: Request): string {
  return (typeof req.ip === 'string' && req.ip) || req.socket?.remoteAddress || 'unknown';
}

// ---------------------------------------------------------------------------
// Express wiring
// ---------------------------------------------------------------------------

const REGISTRATION_SETTING = 'registration_open';

export interface AuthService {
  config: AuthConfig;
  store: AuthStore | null;
  router: express.Router;
  /** Requires a signed-in user. `allowMcpToken` also lets a valid MCP_AUTH_TOKEN through. */
  requireAuth(options?: { allowMcpToken?: (req: Request) => boolean }): express.RequestHandler;
  userFromRequest(req: Request): AuthUser | null;
  registrationState(): RegistrationState;
  close(): void;
}

export interface RegistrationState {
  /** True while no account exists: the next sign-up becomes admin. */
  firstUser: boolean;
  /** Anyone may sign up without an invite. */
  open: boolean;
  /** Admin's switch (only meaningful in first-user mode). */
  adminOpened: boolean;
  mode: RegistrationMode;
  setupTokenRequired: boolean;
}

export type AuthedRequest = Request & { authUser?: AuthUser };

function publicUser(user: AuthUser) {
  return { id: user.id, username: user.username, role: user.role, createdAt: user.createdAt };
}

export function createAuthService(config: AuthConfig, injectedStore?: AuthStore): AuthService {
  const store = config.enabled ? injectedStore ?? new AuthStore(config.dbPath) : null;
  const loginIpLimiter = new FailureLimiter(15 * 60_000, 10);
  const loginUserLimiter = new FailureLimiter(15 * 60_000, 20);
  const registerIpLimiter = new FailureLimiter(60 * 60_000, 10);
  // Spent on unknown usernames so a login takes about as long either way.
  let dummyHash: Promise<string> | null = null;
  const getDummyHash = () => (dummyHash ??= hashPassword(randomToken(16), config.scrypt));

  let pruneTimer: NodeJS.Timeout | null = null;
  if (store) {
    store.pruneExpired();
    pruneTimer = setInterval(() => store.pruneExpired(), 60 * 60_000);
    pruneTimer.unref?.();
  }

  const localUser: AuthUser = { id: 0, username: 'yerel', role: 'admin', createdAt: 0 };

  function userFromRequest(req: Request): AuthUser | null {
    if (!store) return localUser;
    const token = readCookie(req, SESSION_COOKIE);
    return token ? store.getSessionUser(token) : null;
  }

  function registrationState(): RegistrationState {
    const firstUser = store ? store.userCount() === 0 : false;
    const adminOpened = store?.getSetting(REGISTRATION_SETTING) === 'true';
    return {
      firstUser,
      open: firstUser || config.registrationMode === 'open' || adminOpened,
      adminOpened,
      mode: config.registrationMode,
      setupTokenRequired: firstUser && Boolean(config.setupToken),
    };
  }

  function startSession(req: Request, res: Response, user: AuthUser): void {
    if (!store) return;
    const { token } = store.createSession(user.id);
    setSessionCookie(req, res, token, SESSION_TTL_MS, config.cookieSecure, config.cookieSameSite);
  }

  function deny(res: Response, status: number, error: string, extra: Record<string, unknown> = {}) {
    if (status === 403) noteDenyReason(res, `auth: ${typeof extra.code === 'string' ? extra.code : error}`);
    res.status(status).json({ error, ...extra });
  }

  function requireAuth(options: { allowMcpToken?: (req: Request) => boolean } = {}) {
    return function requireAuthMiddleware(req: Request, res: Response, next: NextFunction) {
      const user = userFromRequest(req);
      if (user) {
        (req as AuthedRequest).authUser = user;
        next();
        return;
      }
      if (options.allowMcpToken?.(req)) {
        next();
        return;
      }
      res.status(401).json({ error: 'Oturum açmanız gerekiyor.', code: 'AUTH_REQUIRED' });
    };
  }

  function requireAdmin(req: Request, res: Response, next: NextFunction) {
    const user = userFromRequest(req);
    if (!user) {
      deny(res, 401, 'Oturum açmanız gerekiyor.', { code: 'AUTH_REQUIRED' });
      return;
    }
    if (user.role !== 'admin') {
      deny(res, 403, 'Bu işlem için yönetici olmanız gerekiyor.');
      return;
    }
    (req as AuthedRequest).authUser = user;
    next();
  }

  const router = express.Router();
  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  router.get('/me', (req, res) => {
    const user = userFromRequest(req);
    res.json({
      authEnabled: config.enabled,
      authenticated: Boolean(user),
      user: user ? publicUser(user) : null,
      registration: store ? registrationState() : null,
      passwordMinLength: PASSWORD_MIN_LENGTH,
    });
  });

  router.post('/register', async (req, res) => {
    if (!store) {
      deny(res, 400, 'Bu sunucuda giriş kapalı.');
      return;
    }
    const ipKey = `ip:${clientIp(req)}`;
    const wait = registerIpLimiter.retryAfter(ipKey);
    if (wait) {
      res.setHeader('Retry-After', String(wait));
      deny(res, 429, 'Çok fazla kayıt denemesi. Lütfen daha sonra tekrar deneyin.', { retryAfterSec: wait });
      return;
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const username = normalizeUsername(body.username);
    const password = body.password;
    const inviteCode = typeof body.inviteCode === 'string' ? body.inviteCode.trim() : '';
    const setupToken = typeof body.setupToken === 'string' ? body.setupToken.trim() : '';

    const usernameError = validateUsername(username);
    if (usernameError) {
      deny(res, 400, usernameError);
      return;
    }
    const passwordError = validatePassword(password, username);
    if (passwordError) {
      deny(res, 400, passwordError);
      return;
    }

    const state = registrationState();
    const usingInvite = !state.open && Boolean(inviteCode);
    if (!state.open && !usingInvite) {
      deny(res, 403, 'Kayıt kapalı. Yöneticiden davet kodu isteyin.', { code: 'REGISTRATION_CLOSED' });
      return;
    }
    if (usingInvite && !store.isInviteValid(inviteCode)) {
      registerIpLimiter.fail(ipKey);
      deny(res, 403, 'Davet kodu geçersiz ya da süresi dolmuş.', { code: 'INVITE_INVALID' });
      return;
    }
    if (state.firstUser && config.setupToken) {
      const a = Buffer.from(sha256(setupToken));
      const b = Buffer.from(sha256(config.setupToken));
      if (!crypto.timingSafeEqual(a, b)) {
        registerIpLimiter.fail(ipKey);
        deny(res, 403, 'Kurulum anahtarı hatalı.', { code: 'SETUP_TOKEN_INVALID' });
        return;
      }
    }

    const passwordHash = await hashPassword(password as string, config.scrypt);
    let user: AuthUser;
    try {
      user = store.transaction(() => {
        if (store.findUserRow(username)) throw new Error('USERNAME_TAKEN');
        // Re-check inside the transaction: two "first" sign-ups must not both become admin.
        const fresh = registrationState();
        if (!fresh.open && !usingInvite) throw new Error('REGISTRATION_CLOSED');
        if (state.firstUser && !fresh.firstUser) throw new Error('REGISTRATION_CLOSED');
        const created = store.createUser(username, passwordHash, 'user');
        if (usingInvite && !store.consumeInvite(inviteCode, created.id)) throw new Error('INVITE_INVALID');
        return created;
      });
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      registerIpLimiter.fail(ipKey);
      if (code === 'USERNAME_TAKEN') deny(res, 409, 'Bu kullanıcı adı alınmış.', { code });
      else if (code === 'INVITE_INVALID') deny(res, 403, 'Davet kodu geçersiz ya da süresi dolmuş.', { code });
      else if (code === 'REGISTRATION_CLOSED') deny(res, 403, 'Kayıt kapalı. Yöneticiden davet kodu isteyin.', { code });
      else {
        console.error('[auth] register failed:', err);
        deny(res, 500, 'Kayıt sırasında bir hata oluştu.');
      }
      return;
    }
    startSession(req, res, user);
    res.status(201).json({ ok: true, user: publicUser(user) });
  });

  router.post('/login', async (req, res) => {
    if (!store) {
      deny(res, 400, 'Bu sunucuda giriş kapalı.');
      return;
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const username = normalizeUsername(body.username);
    const password = typeof body.password === 'string' ? body.password : '';
    const ipKey = `ip:${clientIp(req)}`;
    const userKey = `user:${username}`;
    const wait = Math.max(loginIpLimiter.retryAfter(ipKey), loginUserLimiter.retryAfter(userKey));
    if (wait) {
      res.setHeader('Retry-After', String(wait));
      deny(res, 429, 'Çok fazla hatalı giriş. Lütfen biraz bekleyip tekrar deneyin.', { retryAfterSec: wait });
      return;
    }
    if (!username || !password || password.length > PASSWORD_MAX_LENGTH) {
      loginIpLimiter.fail(ipKey);
      deny(res, 401, 'Kullanıcı adı veya şifre hatalı.');
      return;
    }
    const row = store.findUserRow(username);
    const ok = row
      ? await verifyPassword(password, row.passwordHash)
      : (await verifyPassword(password, await getDummyHash()), false);
    if (!row || !ok) {
      loginIpLimiter.fail(ipKey);
      loginUserLimiter.fail(userKey);
      deny(res, 401, 'Kullanıcı adı veya şifre hatalı.');
      return;
    }
    loginUserLimiter.clear(userKey);
    if (needsRehash(row.passwordHash, config.scrypt)) {
      store.setPasswordHash(row.id, await hashPassword(password, config.scrypt));
    }
    const user: AuthUser = { id: row.id, username: row.username, role: row.role, createdAt: row.createdAt };
    startSession(req, res, user);
    res.json({ ok: true, user: publicUser(user) });
  });

  router.post('/logout', (req, res) => {
    const token = readCookie(req, SESSION_COOKIE);
    if (store && token) store.deleteSession(token);
    clearSessionCookie(req, res, config.cookieSecure, config.cookieSameSite);
    res.json({ ok: true });
  });

  router.post('/password', async (req, res) => {
    const user = store ? userFromRequest(req) : null;
    if (!store || !user) {
      deny(res, 401, 'Oturum açmanız gerekiyor.', { code: 'AUTH_REQUIRED' });
      return;
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const current = typeof body.currentPassword === 'string' ? body.currentPassword : '';
    const next = body.newPassword;
    const userKey = `user:${user.username}`;
    const wait = loginUserLimiter.retryAfter(userKey);
    if (wait) {
      deny(res, 429, 'Çok fazla hatalı deneme. Lütfen biraz bekleyin.', { retryAfterSec: wait });
      return;
    }
    const row = store.findUserRow(user.username);
    if (!row || !(await verifyPassword(current, row.passwordHash))) {
      loginUserLimiter.fail(userKey);
      deny(res, 403, 'Mevcut şifre hatalı.');
      return;
    }
    const passwordError = validatePassword(next, user.username);
    if (passwordError) {
      deny(res, 400, passwordError);
      return;
    }
    store.setPasswordHash(user.id, await hashPassword(next as string, config.scrypt));
    // Sign out every other device; keep this one.
    store.deleteUserSessions(user.id, readCookie(req, SESSION_COOKIE));
    res.json({ ok: true });
  });

  // ---- admin ----
  router.get('/users', requireAdmin, (_req, res) => {
    res.json({ users: store!.listUsers().map(publicUser), registration: registrationState() });
  });

  router.delete('/users/:id', requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const me = (req as AuthedRequest).authUser!;
    if (!Number.isInteger(id) || id <= 0) {
      deny(res, 400, 'Geçersiz kullanıcı.');
      return;
    }
    if (id === me.id) {
      deny(res, 400, 'Kendi hesabınızı buradan silemezsiniz.');
      return;
    }
    if (!store!.deleteUser(id)) {
      deny(res, 404, 'Kullanıcı bulunamadı.');
      return;
    }
    res.json({ ok: true });
  });

  router.post('/registration', requireAdmin, (req, res) => {
    const open = (req.body as Record<string, unknown> | undefined)?.open === true;
    store!.setSetting(REGISTRATION_SETTING, open ? 'true' : 'false');
    res.json({ ok: true, registration: registrationState() });
  });

  router.post('/invites', requireAdmin, (req, res) => {
    const me = (req as AuthedRequest).authUser!;
    const invite = store!.createInvite(me.id);
    res.status(201).json({ ok: true, code: invite.code, expiresAt: invite.expiresAt });
  });

  return {
    config,
    store,
    router,
    requireAuth,
    userFromRequest,
    registrationState,
    close() {
      if (pruneTimer) clearInterval(pruneTimer);
      store?.close();
    },
  };
}

/**
 * Value for Express's `trust proxy` setting from the TRUST_PROXY env var, or undefined
 * when it is not set. "true" trusts one proxy hop (not every hop), so a client cannot
 * spoof its IP for the login limiter by sending its own X-Forwarded-For.
 */
/**
 * `trust proxy` for this process: TRUST_PROXY when set, otherwise one hop on Cloud Run (K_SERVICE
 * is set there, and every request arrives through Google's front end), otherwise none.
 */
export function resolveTrustProxy(env: NodeJS.ProcessEnv): number | string | undefined {
  if (env.TRUST_PROXY !== undefined && env.TRUST_PROXY.trim() !== '') return parseTrustProxy(env.TRUST_PROXY);
  return env.K_SERVICE?.trim() ? 1 : undefined;
}

export function parseTrustProxy(raw: string | undefined): number | string | undefined {
  const value = raw?.trim();
  if (!value || /^(0|false|no)$/i.test(value)) return undefined;
  if (/^(1|true|yes)$/i.test(value)) return 1;
  if (/^\d+$/.test(value)) return Number(value);
  return value;
}
