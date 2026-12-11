import { describe, expect, it, vi } from 'vitest';
import type { NextFunction, Request, Response } from 'express';
import {
  buildContentSecurityPolicy,
  classifyIp,
  createCspMiddleware,
  resolveCspMode,
  createCrossSiteGuard,
  createForbiddenLogger,
  createHostHeaderGuard,
  createMcpAuthMiddleware,
  isSafeOutboundHostResolved,
} from '../../../server/securityMiddleware';

function mockRes() {
  let statusCode = 200;
  const res = {
    setHeader: () => undefined,
    status: (code: number) => {
      statusCode = code;
      return res;
    },
    json: () => res,
  } as unknown as Response;
  return { res, getStatus: () => statusCode };
}

function run(
  middleware: (req: Request, res: Response, next: NextFunction) => void,
  headers: Record<string, string>
) {
  const m = mockRes();
  const next = vi.fn() as unknown as NextFunction;
  middleware({ headers } as unknown as Request, m.res, next);
  return { passed: (next as unknown as ReturnType<typeof vi.fn>).mock.calls.length === 1, status: m.getStatus() };
}

describe('MCP auth fails closed on network-facing servers', () => {
  it('returns 503 when no token is configured and a token is required', () => {
    const guard = createMcpAuthMiddleware('', { requireToken: true });
    const r = run(guard, {});
    expect(r.passed).toBe(false);
    expect(r.status).toBe(503);
  });

  it('keeps loopback studio usage open when no token is configured', () => {
    const guard = createMcpAuthMiddleware('', { requireToken: false });
    expect(run(guard, {}).passed).toBe(true);
  });

  it('still accepts a valid token when a token is required', () => {
    const guard = createMcpAuthMiddleware('tok-123456', { requireToken: true });
    expect(run(guard, { 'x-mcp-token': 'tok-123456' }).passed).toBe(true);
    expect(run(guard, { 'x-mcp-token': 'wrong' }).status).toBe(401);
  });
});

describe('Host header guard (DNS rebinding)', () => {
  it('allows loopback names and rejects other hosts while bound to loopback', () => {
    const guard = createHostHeaderGuard('127.0.0.1', '');
    expect(run(guard, { host: 'localhost:3000' }).passed).toBe(true);
    expect(run(guard, { host: '127.0.0.1:51234' }).passed).toBe(true);
    expect(run(guard, { host: '[::1]:3000' }).passed).toBe(true);
    const evil = run(guard, { host: 'rebind.attacker.example:3000' });
    expect(evil.passed).toBe(false);
    expect(evil.status).toBe(421);
  });

  it('honours ALLOWED_HOSTS and is off when bound to the network', () => {
    expect(run(createHostHeaderGuard('127.0.0.1', 'studio.lan'), { host: 'studio.lan:3000' }).passed).toBe(true);
    expect(run(createHostHeaderGuard('0.0.0.0', ''), { host: 'anything.example' }).passed).toBe(true);
  });
});

describe('Cross-site request guard', () => {
  const guard = createCrossSiteGuard('');

  it('allows same-origin browser requests and non-browser clients', () => {
    expect(run(guard, { host: 'localhost:3000', 'sec-fetch-site': 'same-origin' }).passed).toBe(true);
    expect(
      run(guard, { host: 'localhost:3000', origin: 'http://localhost:3000', 'sec-fetch-site': 'same-origin' }).passed
    ).toBe(true);
    expect(run(guard, { host: 'localhost:3000' }).passed).toBe(true);
    expect(run(guard, { host: 'localhost:3000', 'sec-fetch-site': 'none' }).passed).toBe(true);
  });

  it('rejects cross-site, same-site (other localhost port) and mismatched-origin requests', () => {
    expect(run(guard, { host: 'localhost:3000', 'sec-fetch-site': 'cross-site' }).status).toBe(403);
    expect(run(guard, { host: 'localhost:3000', 'sec-fetch-site': 'same-site' }).status).toBe(403);
    expect(run(guard, { host: 'localhost:3000', origin: 'https://evil.example' }).status).toBe(403);
    expect(run(guard, { host: 'localhost:3000', origin: 'null' }).status).toBe(403);
  });

  it('allows origins listed in ALLOWED_ORIGINS', () => {
    const g = createCrossSiteGuard('https://studio.example.com');
    expect(
      run(g, { host: 'api.example.com', origin: 'https://studio.example.com', 'sec-fetch-site': 'cross-site' }).passed
    ).toBe(true);
  });
});

describe('Outbound IP classification and DNS-resolved SSRF check', () => {
  it('classifies addresses', () => {
    expect(classifyIp('127.0.0.1')).toBe('loopback');
    expect(classifyIp('::1')).toBe('loopback');
    expect(classifyIp('169.254.169.254')).toBe('blocked');
    expect(classifyIp('::ffff:169.254.169.254')).toBe('blocked');
    expect(classifyIp('0.0.0.0')).toBe('blocked');
    expect(classifyIp('fe80::1')).toBe('blocked');
    expect(classifyIp('fd00:ec2::254')).toBe('blocked');
    expect(classifyIp('10.1.2.3')).toBe('private');
    expect(classifyIp('172.20.0.5')).toBe('private');
    expect(classifyIp('192.168.1.50')).toBe('private');
    expect(classifyIp('100.100.1.1')).toBe('private');
    expect(classifyIp('fd12::1')).toBe('private');
    expect(classifyIp('8.8.8.8')).toBe('public');
    expect(classifyIp('2606:4700::1111')).toBe('public');
  });

  const strict = { allowLoopback: false, allowPrivateLan: false };

  it('rejects public-looking names that resolve to internal addresses', async () => {
    const toLoopback = async () => [{ address: '127.0.0.1' }];
    const toMetadata = async () => [{ address: '169.254.169.254' }];
    const mixed = async () => [{ address: '1.1.1.1' }, { address: '10.0.0.1' }];
    expect(await isSafeOutboundHostResolved('tunnel.example.com', strict, toLoopback)).toBe(false);
    expect(await isSafeOutboundHostResolved('tunnel.example.com', strict, toMetadata)).toBe(false);
    expect(await isSafeOutboundHostResolved('tunnel.example.com', strict, mixed)).toBe(false);
  });

  it('accepts names that resolve only to public addresses and fails closed on lookup errors', async () => {
    const toPublic = async () => [{ address: '104.16.0.1' }];
    const failing = async () => {
      throw new Error('ENOTFOUND');
    };
    expect(await isSafeOutboundHostResolved('tunnel.example.com', strict, toPublic)).toBe(true);
    expect(await isSafeOutboundHostResolved('missing.example.com', strict, failing)).toBe(false);
  });

  it('applies the LAN policy to literal IPs without a DNS lookup', async () => {
    const lookup = vi.fn(async () => [{ address: '8.8.8.8' }]);
    expect(await isSafeOutboundHostResolved('192.168.1.50', { allowLoopback: true, allowPrivateLan: true }, lookup)).toBe(true);
    expect(await isSafeOutboundHostResolved('192.168.1.50', { allowLoopback: true, allowPrivateLan: false }, lookup)).toBe(false);
    expect(await isSafeOutboundHostResolved('[::1]', { allowLoopback: true, allowPrivateLan: false }, lookup)).toBe(true);
    expect(lookup).not.toHaveBeenCalled();
  });
});

describe('content security policy', () => {
  const run = (mode: 'off' | 'report' | 'enforce') => {
    const headers: Record<string, string> = {};
    const res = { setHeader: (k: string, v: string) => (headers[k] = v) } as unknown as Response;
    const next = vi.fn();
    createCspMiddleware(mode)({} as Request, res, next as unknown as NextFunction);
    expect(next).toHaveBeenCalled();
    return headers;
  };

  it('defaults to report-only', () => {
    expect(resolveCspMode(undefined)).toBe('report');
    expect(resolveCspMode('garbage')).toBe('report');
    expect(Object.keys(run('report'))).toEqual(['Content-Security-Policy-Report-Only']);
  });

  it('enforces or turns off on request', () => {
    expect(resolveCspMode('ENFORCE')).toBe('enforce');
    expect(Object.keys(run('enforce'))).toEqual(['Content-Security-Policy']);
    expect(run('off')).toEqual({});
  });

  it('blocks inline scripts and plugins but allows WebAssembly', () => {
    const csp = buildContentSecurityPolicy();
    const scriptSrc = csp.split('; ').find((d) => d.startsWith('script-src')) ?? '';
    expect(scriptSrc).not.toContain('unsafe-inline');
    expect(scriptSrc).not.toContain("'unsafe-eval'");
    expect(scriptSrc).toContain("'wasm-unsafe-eval'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).not.toContain('frame-ancestors');
  });
});

describe('Cross-site guard behind a trusted proxy', () => {
  it('accepts the forwarded public host only when the proxy is trusted (browsers without Sec-Fetch-Site)', () => {
    const headers = {
      host: 'clipcut-abc.a.run.app',
      'x-forwarded-host': 'preview.example.com',
      origin: 'https://preview.example.com',
    };
    expect(run(createCrossSiteGuard('', { trustForwardedHost: true }), headers).passed).toBe(true);
    expect(run(createCrossSiteGuard('', { trustForwardedHost: false }), headers).status).toBe(403);
    expect(
      run(createCrossSiteGuard('', { trustForwardedHost: true }), {
        ...headers,
        origin: 'https://evil.example',
      }).status
    ).toBe(403);
  });

  it("trusts the browser's same-origin mark when a preview proxy rewrites Host (Google AI Studio)", () => {
    const headers = {
      host: 'localhost:3000',
      origin: 'https://ais-dev-abc-123.europe-west3.run.app',
      'sec-fetch-site': 'same-origin',
    };
    expect(run(createCrossSiteGuard(''), headers).passed).toBe(true);
    expect(run(createCrossSiteGuard(''), { ...headers, 'sec-fetch-site': 'cross-site' }).status).toBe(403);
  });
});

describe('403 logger', () => {
  function fakeRes(statusCode: number, reason?: string) {
    const handlers: Array<() => void> = [];
    const res = {
      statusCode,
      locals: reason ? { denyReason: reason } : {},
      on: (event: string, fn: () => void) => {
        if (event === 'finish') handlers.push(fn);
        return res;
      },
    };
    return { res: res as unknown as Response, finish: () => handlers.forEach((fn) => fn()) };
  }
  const req = {
    method: 'POST',
    originalUrl: '/api/auth/register',
    headers: { origin: 'https://a.example', host: 'localhost:3000\r\nX-Injected: 1', 'sec-fetch-site': 'same-origin' },
  } as unknown as Request;

  it('logs each 403 with its reason and the checked headers on one line', () => {
    const lines: string[] = [];
    const logger = createForbiddenLogger((l) => lines.push(l));
    const r = fakeRes(403, 'auth: SETUP_TOKEN_INVALID');
    logger(req, r.res, vi.fn() as unknown as NextFunction);
    r.finish();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('403 POST /api/auth/register reason=auth: SETUP_TOKEN_INVALID');
    expect(lines[0]).toContain('origin=https://a.example');
    expect(lines[0]).not.toMatch(/[\r\n]/);
  });

  it('ignores other statuses and caps the lines per minute', () => {
    const lines: string[] = [];
    const logger = createForbiddenLogger((l) => lines.push(l), 2);
    const ok = fakeRes(200);
    logger(req, ok.res, vi.fn() as unknown as NextFunction);
    ok.finish();
    for (let i = 0; i < 5; i++) {
      const r = fakeRes(403);
      logger(req, r.res, vi.fn() as unknown as NextFunction);
      r.finish();
    }
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain('reason=unknown');
  });
});
