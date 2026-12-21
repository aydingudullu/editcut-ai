/**
 * SQLite-backed studio data store sharing the server's built-in node:sqlite DB:
 *  - Per-user personal MCP access tokens (SHA-256 hashed, never stored in plaintext)
 *  - Per-user daily server AI quota counters (atomic UTC day buckets)
 *  - Per-user synced cloud project timelines (JSON metadata/cuts/captions; media stays local)
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { openSqlite, type SqliteDatabase } from './auth';

export const MCP_TOKEN_PREFIX = 'cc_mcp_';
export const MAX_ACTIVE_MCP_TOKENS_PER_USER = 10;
export const MAX_PROJECTS_PER_USER = 50;
export const MAX_PROJECT_PAYLOAD_BYTES = 8 * 1024 * 1024;
export const PROJECT_ID_PATTERN = /^[a-zA-Z0-9_-]{3,80}$/;

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function utcDayKey(now = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10);
}

export function nextUtcResetMs(now = Date.now()): number {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1, 0, 0, 0, 0);
}

export interface McpTokenView {
  id: number;
  label: string;
  prefix: string;
  createdAt: number;
  lastUsedAt: number | null;
}

export interface CreatedMcpToken extends McpTokenView {
  token: string;
}

export interface VerifiedMcpToken {
  tokenId: number;
  userId: number;
  label: string;
}

export interface AiQuotaSnapshot {
  dayKey: string;
  used: number;
  limit: number | null;
  remaining: number | null;
  resetAt: number;
  unlimited: boolean;
}

export interface CloudProjectSummary {
  id: string;
  name: string;
  aspectRatio: string;
  durationSec: number;
  clipCount: number;
  captionCount: number;
  byteSize: number;
  version: number;
  createdAt: number;
  updatedAt: number;
}

export interface CloudProjectRecord extends CloudProjectSummary {
  payload: Record<string, unknown>;
}

export interface UpsertCloudProjectInput {
  id: string;
  name: string;
  aspectRatio?: string;
  durationSec?: number;
  clipCount?: number;
  captionCount?: number;
  payload: Record<string, unknown>;
}

interface McpTokenRow {
  id: number;
  user_id: number;
  label: string;
  token_prefix: string;
  token_hash: string;
  created_at: number;
  last_used_at: number | null;
  revoked_at: number | null;
}

interface ProjectRow {
  id: string;
  user_id: number;
  name: string;
  aspect_ratio: string;
  duration_sec: number;
  clip_count: number;
  caption_count: number;
  payload_json?: string;
  byte_size: number;
  version: number;
  created_at: number;
  updated_at: number;
}

export class StudioStore {
  private db: SqliteDatabase;
  private ownsDb: boolean;

  constructor(
    dbOrFile: SqliteDatabase | string,
    options: { enforceUserForeignKey?: boolean } = {}
  ) {
    if (typeof dbOrFile === 'string') {
      if (dbOrFile !== ':memory:') {
        fs.mkdirSync(path.dirname(path.resolve(dbOrFile)), { recursive: true, mode: 0o700 });
      }
      this.db = openSqlite(dbOrFile);
      this.ownsDb = true;
      this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
      if (dbOrFile !== ':memory:') {
        try {
          fs.chmodSync(dbOrFile, 0o600);
        } catch {
          // Non-fatal on Windows/read-only filesystems
        }
      }
    } else {
      this.db = dbOrFile;
      this.ownsDb = false;
    }

    const userFk = options.enforceUserForeignKey ? ' REFERENCES users(id) ON DELETE CASCADE' : '';

    this.db.exec(`
      CREATE TABLE IF NOT EXISTS user_mcp_tokens (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL${userFk},
        label TEXT NOT NULL,
        token_prefix TEXT NOT NULL,
        token_hash TEXT NOT NULL UNIQUE,
        created_at INTEGER NOT NULL,
        last_used_at INTEGER,
        revoked_at INTEGER
      );
      CREATE INDEX IF NOT EXISTS idx_user_mcp_tokens_user ON user_mcp_tokens(user_id);

      CREATE TABLE IF NOT EXISTS user_ai_usage (
        user_id INTEGER NOT NULL${userFk},
        day_key TEXT NOT NULL,
        request_count INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (user_id, day_key)
      );

      CREATE TABLE IF NOT EXISTS user_tts_usage (
        user_id INTEGER NOT NULL${userFk},
        day_key TEXT NOT NULL,
        char_count INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (user_id, day_key)
      );

      CREATE TABLE IF NOT EXISTS user_tts_voices (
        provider TEXT NOT NULL,
        voice_id TEXT NOT NULL,
        user_id INTEGER NOT NULL${userFk},
        created_at INTEGER NOT NULL,
        PRIMARY KEY (provider, voice_id)
      );

      CREATE TABLE IF NOT EXISTS studio_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS user_projects (
        id TEXT NOT NULL,
        user_id INTEGER NOT NULL${userFk},
        name TEXT NOT NULL,
        aspect_ratio TEXT NOT NULL DEFAULT '16:9',
        duration_sec REAL NOT NULL DEFAULT 0,
        clip_count INTEGER NOT NULL DEFAULT 0,
        caption_count INTEGER NOT NULL DEFAULT 0,
        payload_json TEXT NOT NULL,
        byte_size INTEGER NOT NULL DEFAULT 0,
        version INTEGER NOT NULL DEFAULT 1,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (user_id, id)
      );
      CREATE INDEX IF NOT EXISTS idx_user_projects_updated ON user_projects(user_id, updated_at DESC);
    `);
  }

  close(): void {
    if (this.ownsDb) this.db.close();
  }

  private transaction<T>(fn: () => T): T {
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

  // -------------------------------------------------------------------------
  // Settings
  // -------------------------------------------------------------------------

  getSetting(key: string): string | null {
    const row = this.db.prepare('SELECT value FROM studio_settings WHERE key = ?').get(key) as
      | { value: string }
      | undefined;
    return row ? row.value : null;
  }

  setSetting(key: string, value: string): void {
    this.db
      .prepare(
        'INSERT INTO studio_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
      )
      .run(key, value);
  }

  // -------------------------------------------------------------------------
  // Per-User MCP Tokens
  // -------------------------------------------------------------------------

  listMcpTokens(userId: number): McpTokenView[] {
    const rows = this.db
      .prepare(
        `SELECT id, label, token_prefix, created_at, last_used_at
         FROM user_mcp_tokens
         WHERE user_id = ? AND revoked_at IS NULL
         ORDER BY created_at DESC`
      )
      .all(userId) as McpTokenRow[];
    return rows.map((r) => ({
      id: Number(r.id),
      label: r.label,
      prefix: r.token_prefix,
      createdAt: Number(r.created_at),
      lastUsedAt: r.last_used_at != null ? Number(r.last_used_at) : null,
    }));
  }

  createMcpToken(userId: number, rawLabel = 'Claude / Codex'): CreatedMcpToken {
    const label = rawLabel.trim().slice(0, 48) || 'MCP Agent';
    const activeCountRow = this.db
      .prepare('SELECT COUNT(*) AS n FROM user_mcp_tokens WHERE user_id = ? AND revoked_at IS NULL')
      .get(userId) as { n: number };
    if (Number(activeCountRow.n) >= MAX_ACTIVE_MCP_TOKENS_PER_USER) {
      throw new Error('MCP_TOKEN_LIMIT');
    }

    const token = `${MCP_TOKEN_PREFIX}${crypto.randomBytes(24).toString('base64url')}`;
    const prefix = `${token.slice(0, 14)}...`;
    const tokenHash = sha256Hex(token);
    const now = Date.now();
    const res = this.db
      .prepare(
        `INSERT INTO user_mcp_tokens (user_id, label, token_prefix, token_hash, created_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(userId, label, prefix, tokenHash, now);

    return {
      id: Number(res.lastInsertRowid),
      label,
      prefix,
      token,
      createdAt: now,
      lastUsedAt: null,
    };
  }

  revokeMcpToken(userId: number, tokenId: number): boolean {
    const res = this.db
      .prepare(
        `UPDATE user_mcp_tokens
         SET revoked_at = ?
         WHERE id = ? AND user_id = ? AND revoked_at IS NULL`
      )
      .run(Date.now(), tokenId, userId);
    return Number(res.changes) > 0;
  }

  verifyMcpToken(rawToken: string, now = Date.now()): VerifiedMcpToken | null {
    const trimmed = rawToken.trim();
    if (!trimmed.startsWith(MCP_TOKEN_PREFIX) || trimmed.length < 24 || trimmed.length > 128) {
      return null;
    }
    const tokenHash = sha256Hex(trimmed);
    const row = this.db
      .prepare(
        `SELECT id, user_id, label, last_used_at
         FROM user_mcp_tokens
         WHERE token_hash = ? AND revoked_at IS NULL`
      )
      .get(tokenHash) as Pick<McpTokenRow, 'id' | 'user_id' | 'label' | 'last_used_at'> | undefined;
    if (!row) return null;

    // Throttle last_used_at writes to once per 60 seconds to avoid unnecessary disk I/O
    if (row.last_used_at == null || now - Number(row.last_used_at) > 60_000) {
      this.db
        .prepare('UPDATE user_mcp_tokens SET last_used_at = ? WHERE id = ?')
        .run(now, row.id);
    }

    return {
      tokenId: Number(row.id),
      userId: Number(row.user_id),
      label: row.label,
    };
  }

  // -------------------------------------------------------------------------
  // Per-User Daily AI Quota
  // -------------------------------------------------------------------------

  getAiQuotaStatus(userId: number, limit: number | null, now = Date.now()): AiQuotaSnapshot {
    const dayKey = utcDayKey(now);
    const row = this.db
      .prepare('SELECT request_count FROM user_ai_usage WHERE user_id = ? AND day_key = ?')
      .get(userId, dayKey) as { request_count: number } | undefined;
    const used = row ? Number(row.request_count) : 0;
    const unlimited = limit === null || limit <= 0;
    return {
      dayKey,
      used,
      limit: unlimited ? null : limit,
      remaining: unlimited ? null : Math.max(0, limit - used),
      resetAt: nextUtcResetMs(now),
      unlimited,
    };
  }

  consumeAiQuota(
    userId: number,
    limit: number | null,
    now = Date.now()
  ): AiQuotaSnapshot & { allowed: boolean } {
    const dayKey = utcDayKey(now);
    const unlimited = limit === null || limit <= 0;
    return this.transaction(() => {
      const row = this.db
        .prepare('SELECT request_count FROM user_ai_usage WHERE user_id = ? AND day_key = ?')
        .get(userId, dayKey) as { request_count: number } | undefined;
      const current = row ? Number(row.request_count) : 0;

      if (!unlimited && current >= limit) {
        return {
          allowed: false,
          dayKey,
          used: current,
          limit,
          remaining: 0,
          resetAt: nextUtcResetMs(now),
          unlimited: false,
        };
      }

      const nextCount = current + 1;
      this.db
        .prepare(
          `INSERT INTO user_ai_usage (user_id, day_key, request_count, updated_at)
           VALUES (?, ?, 1, ?)
           ON CONFLICT(user_id, day_key) DO UPDATE SET
             request_count = request_count + 1,
             updated_at = excluded.updated_at`
        )
        .run(userId, dayKey, now);

      return {
        allowed: true,
        dayKey,
        used: nextCount,
        limit: unlimited ? null : limit,
        remaining: unlimited ? null : Math.max(0, limit - nextCount),
        resetAt: nextUtcResetMs(now),
        unlimited,
      };
    });
  }

  // -------------------------------------------------------------------------
  // Per-User Daily Cloud Speech Budget (characters) & Custom Voice Ownership
  // -------------------------------------------------------------------------

  /** Reserves `chars` of today's speech budget; nothing is reserved when it does not fit. */
  consumeTtsChars(
    userId: number,
    chars: number,
    limit: number | null,
    now = Date.now()
  ): AiQuotaSnapshot & { allowed: boolean } {
    const dayKey = utcDayKey(now);
    return this.transaction(() => {
      const row = this.db
        .prepare('SELECT char_count FROM user_tts_usage WHERE user_id = ? AND day_key = ?')
        .get(userId, dayKey) as { char_count: number } | undefined;
      const current = row ? Number(row.char_count) : 0;
      const allowed = limit === null || current + chars <= limit;
      if (allowed) {
        this.db
          .prepare(
            `INSERT INTO user_tts_usage (user_id, day_key, char_count, updated_at)
             VALUES (?, ?, ?, ?)
             ON CONFLICT(user_id, day_key) DO UPDATE SET
               char_count = char_count + excluded.char_count,
               updated_at = excluded.updated_at`
          )
          .run(userId, dayKey, chars, now);
      }
      const used = allowed ? current + chars : current;
      return {
        allowed,
        dayKey,
        used,
        limit,
        remaining: limit === null ? null : Math.max(0, limit - used),
        resetAt: nextUtcResetMs(now),
        unlimited: limit === null,
      };
    });
  }

  /** Gives back characters reserved for a request that failed. */
  refundTtsChars(userId: number, chars: number, dayKey: string): void {
    this.db
      .prepare(
        'UPDATE user_tts_usage SET char_count = MAX(0, char_count - ?) WHERE user_id = ? AND day_key = ?'
      )
      .run(chars, userId, dayKey);
  }

  /** Remembers who cloned or designed a voice on the shared vendor account. */
  recordTtsVoice(userId: number, provider: string, voiceId: string, now = Date.now()): void {
    this.db
      .prepare(
        `INSERT INTO user_tts_voices (provider, voice_id, user_id, created_at)
         VALUES (?, ?, ?, ?) ON CONFLICT(provider, voice_id) DO NOTHING`
      )
      .run(provider, voiceId, userId, now);
  }

  getTtsVoiceOwner(provider: string, voiceId: string): number | null {
    const row = this.db
      .prepare('SELECT user_id FROM user_tts_voices WHERE provider = ? AND voice_id = ?')
      .get(provider, voiceId) as { user_id: number } | undefined;
    return row ? Number(row.user_id) : null;
  }

  // -------------------------------------------------------------------------
  // Per-User Cloud Project Sync
  // -------------------------------------------------------------------------

  private toProjectSummary(row: ProjectRow): CloudProjectSummary {
    return {
      id: row.id,
      name: row.name,
      aspectRatio: row.aspect_ratio,
      durationSec: Number(row.duration_sec),
      clipCount: Number(row.clip_count),
      captionCount: Number(row.caption_count),
      byteSize: Number(row.byte_size),
      version: Number(row.version),
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
    };
  }

  listProjects(userId: number): CloudProjectSummary[] {
    const rows = this.db
      .prepare(
        `SELECT id, user_id, name, aspect_ratio, duration_sec, clip_count, caption_count,
                byte_size, version, created_at, updated_at
         FROM user_projects
         WHERE user_id = ?
         ORDER BY updated_at DESC`
      )
      .all(userId) as ProjectRow[];
    return rows.map((r) => this.toProjectSummary(r));
  }

  getProject(userId: number, projectId: string): CloudProjectRecord | null {
    if (!PROJECT_ID_PATTERN.test(projectId)) return null;
    const row = this.db
      .prepare(
        `SELECT id, user_id, name, aspect_ratio, duration_sec, clip_count, caption_count,
                payload_json, byte_size, version, created_at, updated_at
         FROM user_projects
         WHERE user_id = ? AND id = ?`
      )
      .get(userId, projectId) as ProjectRow | undefined;
    if (!row || typeof row.payload_json !== 'string') return null;
    try {
      const payload = JSON.parse(row.payload_json) as Record<string, unknown>;
      return { ...this.toProjectSummary(row), payload };
    } catch {
      return null;
    }
  }

  upsertProject(userId: number, input: UpsertCloudProjectInput): CloudProjectSummary {
    const id = input.id.trim();
    if (!PROJECT_ID_PATTERN.test(id)) {
      throw new Error('INVALID_PROJECT_ID');
    }
    const name = (input.name || '').trim().slice(0, 120) || 'Adsız Proje';
    const aspectRatio = (input.aspectRatio || '16:9').trim().slice(0, 16) || '16:9';
    const durationSec = Number.isFinite(input.durationSec) ? Math.max(0, Number(input.durationSec)) : 0;
    const clipCount = Number.isFinite(input.clipCount) ? Math.max(0, Math.floor(Number(input.clipCount))) : 0;
    const captionCount = Number.isFinite(input.captionCount)
      ? Math.max(0, Math.floor(Number(input.captionCount)))
      : 0;

    const payloadJson = JSON.stringify(input.payload);
    const byteSize = Buffer.byteLength(payloadJson, 'utf8');
    if (byteSize > MAX_PROJECT_PAYLOAD_BYTES) {
      throw new Error('PROJECT_TOO_LARGE');
    }

    const now = Date.now();
    return this.transaction(() => {
      const existing = this.db
        .prepare('SELECT version, created_at FROM user_projects WHERE user_id = ? AND id = ?')
        .get(userId, id) as { version: number; created_at: number } | undefined;

      if (!existing) {
        const countRow = this.db
          .prepare('SELECT COUNT(*) AS n FROM user_projects WHERE user_id = ?')
          .get(userId) as { n: number };
        if (Number(countRow.n) >= MAX_PROJECTS_PER_USER) {
          throw new Error('PROJECT_LIMIT_REACHED');
        }
        this.db
          .prepare(
            `INSERT INTO user_projects
               (id, user_id, name, aspect_ratio, duration_sec, clip_count, caption_count,
                payload_json, byte_size, version, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
          )
          .run(
            id,
            userId,
            name,
            aspectRatio,
            durationSec,
            clipCount,
            captionCount,
            payloadJson,
            byteSize,
            now,
            now
          );
        return {
          id,
          name,
          aspectRatio,
          durationSec,
          clipCount,
          captionCount,
          byteSize,
          version: 1,
          createdAt: now,
          updatedAt: now,
        };
      }

      const nextVersion = Number(existing.version) + 1;
      this.db
        .prepare(
          `UPDATE user_projects
           SET name = ?, aspect_ratio = ?, duration_sec = ?, clip_count = ?, caption_count = ?,
               payload_json = ?, byte_size = ?, version = ?, updated_at = ?
           WHERE user_id = ? AND id = ?`
        )
        .run(
          name,
          aspectRatio,
          durationSec,
          clipCount,
          captionCount,
          payloadJson,
          byteSize,
          nextVersion,
          now,
          userId,
          id
        );
      return {
        id,
        name,
        aspectRatio,
        durationSec,
        clipCount,
        captionCount,
        byteSize,
        version: nextVersion,
        createdAt: Number(existing.created_at),
        updatedAt: now,
      };
    });
  }

  deleteProject(userId: number, projectId: string): boolean {
    if (!PROJECT_ID_PATTERN.test(projectId)) return false;
    const res = this.db
      .prepare('DELETE FROM user_projects WHERE user_id = ? AND id = ?')
      .run(userId, projectId);
    return Number(res.changes) > 0;
  }
}
