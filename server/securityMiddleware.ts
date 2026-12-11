import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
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

export type CspMode = 'off' | 'report' | 'enforce';

export function resolveCspMode(raw: string | undefined): CspMode {
  const v = (raw ?? '').trim().toLowerCase();
  if (v === 'off' || v === 'enforce') return v;
  return 'report';
}

/**
 * Content Security Policy for the studio page (web and the Tauri desktop
 * window, which loads this same server).
 *
 * - Scripts: own bundle, WebAssembly (MediaPipe, ONNX) and the ONNX runtime
 *   files transformers.js fetches from jsDelivr. No inline scripts.
 * - Network: the browser talks to user-configured Ollama / OpenAI-compatible
 *   servers on any host, so connect-src stays broad (http/https).
 * - frame-ancestors is left out on purpose: the app is embedded in AI Studio.
 */
export function buildContentSecurityPolicy(): string {
  return [
    "default-src 'self'",
    "script-src 'self' 'wasm-unsafe-eval' https://cdn.jsdelivr.net",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "media-src 'self' data: blob:",
    "font-src 'self' data: blob:",
    "connect-src 'self' data: blob: http: https: ipc: http://ipc.localhost",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; ');
}

/**
 * Sends the CSP header. Defaults to report-only so a missing source shows up
 * as a console warning instead of breaking the studio; set CSP_MODE=enforce
 * once the console stays clean, or CSP_MODE=off to drop it.
 */
export function createCspMiddleware(mode: CspMode) {
  const policy = buildContentSecurityPolicy();
  const header =
    mode === 'enforce' ? 'Content-Security-Policy' : 'Content-Security-Policy-Report-Only';
  return function cspMiddleware(_req: Request, res: Response, next: NextFunction) {
    if (mode !== 'off') res.setHeader(header, policy);
    next();
  };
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
 * - If no token is configured and `requireToken` is false (server bound to loopback), permits local studio usage.
 * - If no token is configured and `requireToken` is true (server reachable from the network), fails closed
 *   with 503 so remote clients cannot queue timeline commands or spend AI credits through `/api/mcp/prompt`.
 */
/** The token an MCP client sent in `X-MCP-Token` or `Authorization: Bearer`. */
export function presentedMcpToken(req: Request): string {
  const headerToken =
    typeof req.headers['x-mcp-token'] === 'string' ? req.headers['x-mcp-token'].trim() : '';
  const authHeader =
    typeof req.headers.authorization === 'string' ? req.headers.authorization.trim() : '';
  const bearerToken = authHeader.toLowerCase().startsWith('bearer ')
    ? authHeader.slice(7).trim()
    : '';
  return headerToken || bearerToken;
}

/** True only when an MCP token is configured and the request presents it. */
export function hasValidMcpToken(
  req: Request,
  configuredToken = process.env.MCP_AUTH_TOKEN ?? ''
): boolean {
  const token = configuredToken.trim();
  if (!token) return false;
  const presented = presentedMcpToken(req);
  return Boolean(presented) && timingSafeCompare(presented, token);
}

export function createMcpAuthMiddleware(
  configuredToken?: string,
  options: { requireToken?: boolean } = {}
) {
  return function mcpAuthMiddleware(req: Request, res: Response, next: NextFunction) {
    const token = (configuredToken ?? process.env.MCP_AUTH_TOKEN ?? '').trim();
    if (!token) {
      if (options.requireToken) {
        res.status(503).json({
          error:
            'MCP uç noktaları ağa açık sunucuda kapalı. Kullanmak için sunucuda MCP_AUTH_TOKEN tanımlayın.',
        });
        return;
      }
      next();
      return;
    }

    if (!hasValidMcpToken(req, token)) {
      res.status(401).json({
        error: 'MCP kimlik doğrulaması gerekli. Geçerli X-MCP-Token veya Bearer token gönderin.',
      });
      return;
    }

    next();
  };
}

function parseHostHeaderHostname(hostHeader: string): string {
  const raw = hostHeader.trim().toLowerCase();
  if (raw.startsWith('[')) {
    const end = raw.indexOf(']');
    return end > 0 ? raw.slice(1, end) : raw;
  }
  const colon = raw.lastIndexOf(':');
  return colon > -1 ? raw.slice(0, colon) : raw;
}

function parseList(value?: string): string[] {
  return (value || '')
    .split(',')
    .map((v) => v.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * DNS-rebinding guard. When the server only listens on loopback, a malicious page can still
 * point its own domain at 127.0.0.1 and talk to the API "same-origin". Rejecting any Host
 * header that is not a loopback name (or explicitly allowed via `ALLOWED_HOSTS`) closes that.
 */
export function createHostHeaderGuard(boundHost: string, allowedHostsEnv = process.env.ALLOWED_HOSTS) {
  const enabled = isLoopbackHost(boundHost);
  const allowed = new Set(parseList(allowedHostsEnv));
  return function hostHeaderGuard(req: Request, res: Response, next: NextFunction) {
    if (!enabled) {
      next();
      return;
    }
    const hostHeader = typeof req.headers.host === 'string' ? req.headers.host : '';
    const hostname = parseHostHeaderHostname(hostHeader);
    if (hostname && (isLoopbackHost(hostname) || allowed.has(hostname))) {
      next();
      return;
    }
    res.status(421).json({ error: 'Bu sunucu yalnızca yerel adresten (localhost) erişime açık.' });
  };
}

/**
 * Cross-site request guard for the API. Browsers send `Sec-Fetch-Site` and `Origin` on requests;
 * any request that a browser marks as coming from another site (or another localhost port) is
 * rejected. Non-browser clients (MCP agents, curl) send neither header and are unaffected; their
 * mutation routes stay behind `MCP_AUTH_TOKEN`. Extra trusted origins can be listed in
 * `ALLOWED_ORIGINS` (comma separated, e.g. `https://studio.example.com`).
 *
 * Behind a trusted reverse proxy (`trustForwardedHost`), the proxy may rewrite `Host` to the
 * upstream address while the browser still sends the public `Origin`. Then the first
 * `X-Forwarded-Host` value counts as the public host too. Without a trusted proxy that header is
 * ignored, because any client can set it.
 */
export const CROSS_SITE_BLOCKED = 'CROSS_SITE_BLOCKED';

function crossSiteDenied(res: Response, origin: string, detail: string): void {
  const shownOrigin = origin && origin !== 'null' ? origin.slice(0, 200) : '';
  noteDenyReason(res, `cross-site guard: ${detail}`);
  res.status(403).json({
    error: shownOrigin
      ? `İstek, sunucunun tanımadığı bir adresten (${shownOrigin}) geldiği için reddedildi. Bu adres size aitse sunucuda ALLOWED_ORIGINS=${shownOrigin} ayarlayıp sunucuyu yeniden başlatın.`
      : 'Başka bir siteden gelen istek reddedildi.',
    code: CROSS_SITE_BLOCKED,
    detail,
  });
}

/**
 * Records why a request was refused, so the 403 logger below can print it. Middleware that
 * answers 403 calls this before sending the response.
 */
export function noteDenyReason(res: Response, reason: string): void {
  const locals = (res as { locals?: Record<string, unknown> }).locals;
  if (locals) locals.denyReason = reason;
}

function headerText(value: unknown, max = 200): string {
  const text = Array.isArray(value) ? value.join(',') : typeof value === 'string' ? value : '';
  // Keep log lines on one line and short; headers come from the client.
  return text.replace(/[\r\n\t]/g, ' ').slice(0, max) || '-';
}

/**
 * Logs every 403 the API answers with, with the reason and the request headers that the
 * cross-site and auth checks look at. At most `maxPerMinute` lines a minute, so a flood of
 * refused requests cannot fill the log.
 */
export function createForbiddenLogger(
  log: (line: string) => void = (line) => console.warn(line),
  maxPerMinute = 30
) {
  let windowStart = 0;
  let count = 0;
  let dropped = 0;
  return function forbiddenLogger(req: Request, res: Response, next: NextFunction) {
    res.on('finish', () => {
      if (res.statusCode !== 403) return;
      const now = Date.now();
      if (now - windowStart > 60_000) {
        if (dropped > 0) log(`[security] ${dropped} more 403 responses were not logged in the last minute.`);
        windowStart = now;
        count = 0;
        dropped = 0;
      }
      if (count >= maxPerMinute) {
        dropped += 1;
        return;
      }
      count += 1;
      const reason = (res.locals?.denyReason as string | undefined) ?? 'unknown (no reason recorded)';
      log(
        `[security] 403 ${req.method} ${headerText(req.originalUrl ?? req.url, 120)} reason=${reason}` +
          ` origin=${headerText(req.headers.origin)} host=${headerText(req.headers.host)}` +
          ` x-forwarded-host=${headerText(req.headers['x-forwarded-host'])}` +
          ` sec-fetch-site=${headerText(req.headers['sec-fetch-site'], 40)}`
      );
    });
    next();
  };
}

export function createCrossSiteGuard(
  allowedOriginsEnv = process.env.ALLOWED_ORIGINS,
  options: { trustForwardedHost?: boolean } = {}
) {
  const allowedOrigins = new Set(parseList(allowedOriginsEnv));
  return function crossSiteGuard(req: Request, res: Response, next: NextFunction) {
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin.trim().toLowerCase() : '';
    if (origin && allowedOrigins.has(origin)) {
      next();
      return;
    }

    const fetchSite =
      typeof req.headers['sec-fetch-site'] === 'string'
        ? req.headers['sec-fetch-site'].trim().toLowerCase()
        : '';
    if (fetchSite === 'cross-site' || fetchSite === 'same-site') {
      crossSiteDenied(res, origin, fetchSite);
      return;
    }
    // The browser itself sets Sec-Fetch-Site and a page cannot change it, so "same-origin" is
    // final. This matters behind preview proxies (Google AI Studio, Cloud Run) that rewrite the
    // Host header: comparing Origin with Host would wrongly refuse the app's own requests.
    if (fetchSite === 'same-origin') {
      next();
      return;
    }

    if (origin && origin !== 'null') {
      const hostHeader = typeof req.headers.host === 'string' ? req.headers.host.trim().toLowerCase() : '';
      const forwardedRaw = req.headers['x-forwarded-host'];
      const forwardedHost =
        options.trustForwardedHost && typeof forwardedRaw === 'string'
          ? (forwardedRaw.split(',')[0] ?? '').trim().toLowerCase()
          : '';
      let originHost = '';
      try {
        originHost = new URL(origin).host.toLowerCase();
      } catch {
        originHost = '';
      }
      if (!originHost || (originHost !== hostHeader && originHost !== forwardedHost)) {
        crossSiteDenied(res, origin, 'origin-host-mismatch');
        return;
      }
    } else if (origin === 'null') {
      crossSiteDenied(res, origin, 'null-origin');
      return;
    }

    next();
  };
}

function ipv4ToNumber(ip: string): number {
  return ip.split('.').reduce((acc, part) => (acc << 8) + Number(part), 0) >>> 0;
}

function inIpv4Cidr(ip: string, base: string, bits: number): boolean {
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  return (ipv4ToNumber(ip) & mask) === (ipv4ToNumber(base) & mask);
}

export type IpClass = 'loopback' | 'private' | 'blocked' | 'public';

/**
 * Classifies a literal IP address for outbound-request (SSRF) checks.
 * - `blocked`: never a valid target (unspecified, link-local incl. cloud metadata, multicast, reserved).
 * - `loopback`: 127.0.0.0/8, ::1.
 * - `private`: RFC1918, CGNAT, IPv6 ULA.
 */
export function classifyIp(ip: string): IpClass {
  let addr = ip.trim().toLowerCase().replace(/^\[|\]$/g, '');
  const zone = addr.indexOf('%');
  if (zone > -1) addr = addr.slice(0, zone);

  const mapped = /^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(addr);
  if (mapped) addr = mapped[1];

  if (net.isIPv4(addr)) {
    if (inIpv4Cidr(addr, '127.0.0.0', 8)) return 'loopback';
    if (
      inIpv4Cidr(addr, '0.0.0.0', 8) ||
      inIpv4Cidr(addr, '169.254.0.0', 16) ||
      inIpv4Cidr(addr, '224.0.0.0', 4) ||
      inIpv4Cidr(addr, '240.0.0.0', 4)
    ) {
      return 'blocked';
    }
    if (
      inIpv4Cidr(addr, '10.0.0.0', 8) ||
      inIpv4Cidr(addr, '172.16.0.0', 12) ||
      inIpv4Cidr(addr, '192.168.0.0', 16) ||
      inIpv4Cidr(addr, '100.64.0.0', 10) ||
      inIpv4Cidr(addr, '198.18.0.0', 15)
    ) {
      return 'private';
    }
    return 'public';
  }

  if (net.isIPv6(addr)) {
    if (addr === '::1') return 'loopback';
    if (addr === '::') return 'blocked';
    const first = parseInt(addr.split(':')[0] || '0', 16);
    if ((first & 0xffc0) === 0xfe80) return 'blocked'; // link-local
    if ((first & 0xff00) === 0xff00) return 'blocked'; // multicast
    if (addr.startsWith('fd00:ec2::')) return 'blocked'; // AWS metadata (IPv6)
    if ((first & 0xfe00) === 0xfc00) return 'private'; // ULA
    if (addr.startsWith('64:ff9b:')) return 'blocked'; // NAT64 can reach IPv4 internals
    return 'public';
  }

  return 'blocked';
}

export interface OutboundHostPolicy {
  allowLoopback: boolean;
  allowPrivateLan: boolean;
}

function isAllowedIpClass(cls: IpClass, policy: OutboundHostPolicy): boolean {
  if (cls === 'public') return true;
  if (cls === 'loopback') return policy.allowLoopback;
  if (cls === 'private') return policy.allowPrivateLan;
  return false;
}

/**
 * Resolves a hostname and checks every address it resolves to, so a public-looking name that
 * points at 127.0.0.1, a LAN address or the cloud metadata service is rejected.
 * Returns false when the name does not resolve.
 */
export async function isSafeOutboundHostResolved(
  hostname: string,
  policy: OutboundHostPolicy,
  lookup: (host: string) => Promise<Array<{ address: string }>> = (host) =>
    dns.lookup(host, { all: true, verbatim: true })
): Promise<boolean> {
  const h = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return false;
  if (net.isIP(h)) return isAllowedIpClass(classifyIp(h), policy);
  try {
    const addresses = await lookup(h);
    if (!addresses.length) return false;
    return addresses.every((a) => isAllowedIpClass(classifyIp(a.address), policy));
  } catch {
    return false;
  }
}
