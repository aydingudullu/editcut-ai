import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

export interface RateLimiterOptions {
  windowMs: number;
  max: number;
  keyPrefix?: string;
}

interface Bucket {
  count: number;
  resetAt: number;
}

/**
 * Lightweight sliding-window in-memory rate limiter for Express routes.
 */
export function createRateLimiter(options: RateLimiterOptions) {
  const { windowMs, max, keyPrefix = 'rl' } = options;
  const buckets = new Map<string, Bucket>();

  return function rateLimitMiddleware(req: Request, res: Response, next: NextFunction) {
    const now = Date.now();
    // Periodically prune expired buckets to avoid unbounded memory growth
    if (buckets.size > 2000) {
      for (const [k, b] of buckets.entries()) {
        if (b.resetAt <= now) buckets.delete(k);
      }
    }

    const ip =
      (typeof req.ip === 'string' && req.ip) ||
      req.socket?.remoteAddress ||
      'unknown';
    const key = `${keyPrefix}:${ip}`;
    const existing = buckets.get(key);

    if (!existing || existing.resetAt <= now) {
      buckets.set(key, { count: 1, resetAt: now + windowMs });
      res.setHeader('X-RateLimit-Limit', String(max));
      res.setHeader('X-RateLimit-Remaining', String(Math.max(0, max - 1)));
      next();
      return;
    }

    existing.count += 1;
    const remaining = Math.max(0, max - existing.count);
    res.setHeader('X-RateLimit-Limit', String(max));
    res.setHeader('X-RateLimit-Remaining', String(remaining));

    if (existing.count > max) {
      const retryAfterSec = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error: 'Çok fazla istek gönderildi. Lütfen kısa bir süre sonra tekrar deneyin.',
        retryAfterSec,
      });
      return;
    }

    next();
  };
}

/**
 * Adds baseline HTTP security headers without breaking iframe preview embedding.
 * Intentionally omits X-Frame-Options so AI Studio & desktop webviews work cleanly.
 */
export function securityHeadersMiddleware(_req: Request, res: Response, next: NextFunction) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'geolocation=(), payment=()');
  next();
}

function isIpv4PrivateOrLinkLocal(host: string): boolean {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return false;
  const a = Number(m[1]);
  const b = Number(m[2]);
  if (a === 10) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 169 && b === 254) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a === 0) return true;
  return false;
}

export function isLoopbackHost(host: string): boolean {
  const h = host.trim().toLowerCase().replace(/^\[|\]$/g, '');
  return h === 'localhost' || h === '127.0.0.1' || h === '::1' || h.startsWith('127.');
}

/**
 * Validates outbound Ollama proxy targets.
 * Always blocks cloud metadata endpoints, 0.0.0.0, link-local IPv6, and *.internal hosts.
 * When `allowPrivateLan` is false (e.g., public hosted deployment without opt-in),
 * also restricts private RFC1918 LAN targets while allowing loopback (127.0.0.1/localhost)
 * and public HTTPS tunnels (e.g., trycloudflare / custom domains).
 */
export function isSafeOutboundOllamaHost(
  hostname: string,
  allowPrivateLan = true
): boolean {
  const h = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return false;

  // Always block cloud metadata, unspecified, and link-local addresses
  if (
    h === '0.0.0.0' ||
    h === '::' ||
    h === '169.254.169.254' ||
    h.startsWith('169.254.') ||
    h.startsWith('fe80:') ||
    h === 'fd00:ec2::254' ||
    h === 'metadata.google.internal' ||
    h === 'metadata.goog' ||
    h.endsWith('.internal') ||
    h.endsWith('.metadata')
  ) {
    return false;
  }

  if (isLoopbackHost(h)) return true;

  if (!allowPrivateLan) {
    if (isIpv4PrivateOrLinkLocal(h)) return false;
    if (h.startsWith('fc') || h.startsWith('fd')) return false; // IPv6 ULA
  }

  return true;
}

function timingSafeCompare(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Protects MCP mutation routes:
 * - If `MCP_AUTH_TOKEN` is configured, requires a matching `X-MCP-Token` or `Authorization: Bearer <token>` header.
 * - If no token is configured, permits local/same-origin studio usage seamlessly.
 */
export function createMcpAuthMiddleware(configuredToken?: string) {
  return function mcpAuthMiddleware(req: Request, res: Response, next: NextFunction) {
    const token = (configuredToken ?? process.env.MCP_AUTH_TOKEN ?? '').trim();
    if (!token) {
      next();
      return;
    }

    const headerToken =
      typeof req.headers['x-mcp-token'] === 'string'
        ? req.headers['x-mcp-token'].trim()
        : '';
    const authHeader =
      typeof req.headers.authorization === 'string'
        ? req.headers.authorization.trim()
        : '';
    const bearerToken = authHeader.toLowerCase().startsWith('bearer ')
      ? authHeader.slice(7).trim()
      : '';

    const presented = headerToken || bearerToken;
    if (!presented || !timingSafeCompare(presented, token)) {
      res.status(401).json({
        error: 'MCP kimlik doğrulaması gerekli. Geçerli X-MCP-Token veya Bearer token gönderin.',
      });
      return;
    }

    next();
  };
}
