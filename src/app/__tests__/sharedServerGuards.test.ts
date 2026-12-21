import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import express, { type Express } from 'express';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createAiQuotaMiddleware, createTtsQuotaMiddleware, resolveAiQuotaConfig } from '../../../server/aiQuota';
import { AuthStore, type AuthService, type AuthUser } from '../../../server/auth';
import { registerStaticClient } from '../../../server/staticFiles';
import { StudioStore } from '../../../server/studioStore';
import { createTtsRegistry, registerTtsRoutes, type FetchLike } from '../../../server/tts';
import { createVoiceAccess } from '../../../server/voiceAccess';

const MIDDAY = Date.UTC(2026, 4, 10, 12);

describe('guards for a server shared by many users', () => {
  let authStore: AuthStore;
  let store: StudioStore;
  let users: Record<string, AuthUser>;
  let auth: AuthService;
  let server: Server | null;
  let base: string;

  beforeEach(() => {
    authStore = new AuthStore(':memory:');
    users = {
      admin: authStore.createUser('admin', 'h', 'admin'),
      alice: authStore.createUser('alice', 'h', 'user'),
      bob: authStore.createUser('bob', 'h', 'user'),
    };
    store = new StudioStore(authStore.getDb(), { enforceUserForeignKey: true });
    // The signed-in user is named by a header instead of a session cookie.
    auth = {
      userFromRequest: (req: express.Request) => users[String(req.headers['x-user'])] ?? null,
    } as unknown as AuthService;
    server = null;
  });

  afterEach(async () => {
    const running = server;
    if (running) await new Promise<void>((resolve) => running.close(() => resolve()));
    authStore.close();
  });

  async function start(app: Express) {
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server!.address();
    base = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
  }

  const post = (url: string, user: string, body: unknown) =>
    fetch(`${base}${url}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-user': user },
      body: JSON.stringify(body),
    });

  describe('daily AI request quota', () => {
    beforeEach(async () => {
      const config = resolveAiQuotaConfig({ DAILY_AI_QUOTA: '1' });
      const app = express();
      app.use(express.json());
      app.use('/any', createAiQuotaMiddleware({ store, auth, config }));
      app.use('/cloud', createAiQuotaMiddleware({ store, auth, config, alwaysCloud: true }));
      app.post(['/any', '/cloud'], (_req, res) => {
        res.json({ ok: true });
      });
      await start(app);
    });

    it('exempts only the exact value that is really sent to Ollama', async () => {
      expect((await post('/any', 'alice', {})).status).toBe(200);
      for (const provider of ['local', 'OLLAMA', ' ollama', 'gemini', ['ollama']]) {
        expect((await post('/any', 'alice', { provider })).status, String(provider)).toBe(429);
      }
      expect((await post('/any', 'alice', { provider: 'ollama' })).status).toBe(200);
    });

    it('has no local exemption on routes that always call a paid model', async () => {
      expect((await post('/cloud', 'alice', { provider: 'ollama' })).status).toBe(200);
      expect((await post('/cloud', 'alice', { provider: 'ollama' })).status).toBe(429);
    });
  });

  describe('daily speech character budget', () => {
    beforeEach(async () => {
      const config = resolveAiQuotaConfig({ DAILY_TTS_CHAR_QUOTA: '10' });
      const app = express();
      app.use(express.json());
      app.post('/api/tts', createTtsQuotaMiddleware({ store, auth, config }), (req, res) => {
        res.status(req.body.fail ? 502 : 200).json({});
      });
      await start(app);
    });

    it('counts both dialogue texts and refuses what does not fit, per user', async () => {
      expect((await post('/api/tts', 'alice', { provider: 'gemini', text: 'abcd', secondText: 'efgh' })).status).toBe(200);
      const refused = await post('/api/tts', 'alice', { provider: 'gemini', text: 'abc' });
      expect(refused.status).toBe(429);
      expect(await refused.json()).toMatchObject({ code: 'TTS_DAILY_QUOTA_EXCEEDED', quota: { used: 8, remaining: 2 } });
      expect((await post('/api/tts', 'alice', { provider: 'gemini', text: 'ab' })).status).toBe(200);
      expect((await post('/api/tts', 'bob', { provider: 'gemini', text: 'abc' })).status).toBe(200);
    });

    it('leaves out free engines and admins', async () => {
      const text = 'x'.repeat(50);
      expect((await post('/api/tts', 'alice', { provider: 'edge', text })).status).toBe(200);
      expect((await post('/api/tts', 'alice', { provider: 'elevenlabs', text })).status).toBe(429);
      expect((await post('/api/tts', 'admin', { provider: 'elevenlabs', text })).status).toBe(200);
    });

    it('gives the characters back when the vendor fails', async () => {
      const text = 'x'.repeat(10);
      expect((await post('/api/tts', 'alice', { provider: 'gemini', text, fail: true })).status).toBe(502);
      expect((await post('/api/tts', 'alice', { provider: 'gemini', text })).status).toBe(200);
    });

    it('starts again on the next UTC day', () => {
      expect(store.consumeTtsChars(users.alice.id, 10, 10, MIDDAY).allowed).toBe(true);
      expect(store.consumeTtsChars(users.alice.id, 1, 10, MIDDAY).allowed).toBe(false);
      expect(store.consumeTtsChars(users.alice.id, 1, 10, MIDDAY + 86_400_000).allowed).toBe(true);
    });
  });

  describe('custom voices on the shared vendor account', () => {
    const vendorVoices = [
      { voice_id: 'stockVoice001', name: 'Stock', category: 'premade' },
      { voice_id: 'aliceClone001', name: 'Alice', category: 'cloned' },
      { voice_id: 'unknownClone1', name: 'Old clone', category: 'cloned' },
    ];
    let vendorCalls: string[];

    beforeEach(async () => {
      vendorCalls = [];
      const vendor: FetchLike = async (url) => {
        vendorCalls.push(String(url));
        const body = String(url).includes('/voices/add')
          ? { voice_id: 'aliceClone001' }
          : { voices: vendorVoices, has_more: false };
        return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
      };
      const app = express();
      app.use(express.json({ limit: '5mb' }));
      registerTtsRoutes(app, {
        registry: createTtsRegistry({ getGeminiClient: () => ({ models: { generateContent: async () => ({}) } }) }),
        voiceAccess: createVoiceAccess({ store, auth }),
        env: { ELEVENLABS_API_KEY: 'k' },
        fetch: vendor,
      });
      await start(app);
      const cloned = await post('/api/tts/clone', 'alice', {
        provider: 'elevenlabs',
        name: 'Alice',
        consent: true,
        files: [{ dataBase64: Buffer.alloc(4096, 1).toString('base64'), mimeType: 'audio/wav' }],
      });
      expect(cloned.status).toBe(200);
    });

    const listed = async (user: string) => {
      const res = await fetch(`${base}/api/tts/voices?provider=elevenlabs`, { headers: { 'x-user': user } });
      const { voices } = (await res.json()) as { voices: Array<{ id: string }> };
      return voices.map((v) => v.id).sort();
    };

    it('lists a clone only for its owner and admins, also from the cache', async () => {
      expect(await listed('alice')).toEqual(['aliceClone001', 'stockVoice001']);
      expect(await listed('bob')).toEqual(['stockVoice001']);
      expect(await listed('admin')).toEqual(['aliceClone001', 'stockVoice001', 'unknownClone1']);
    });

    it("refuses to convert speech into another user's voice before calling the vendor", async () => {
      vendorCalls.length = 0;
      const body = {
        provider: 'elevenlabs',
        voiceId: 'aliceClone001',
        audioBase64: Buffer.alloc(4096, 1).toString('base64'),
      };
      const refused = await post('/api/tts/voice-changer', 'bob', body);
      expect(refused.status).toBe(403);
      expect(await refused.json()).toMatchObject({ code: 'VOICE_FORBIDDEN' });
      expect(vendorCalls).toHaveLength(0);
      expect((await post('/api/tts/voice-changer', 'alice', body)).status).not.toBe(403);
    });
  });

  describe('static client', () => {
    let dist: string;

    beforeEach(() => {
      dist = mkdtempSync(path.join(tmpdir(), 'editcut-dist-'));
      mkdirSync(path.join(dist, 'assets'));
      writeFileSync(path.join(dist, 'index.html'), '<!doctype html><title>app</title>');
      writeFileSync(path.join(dist, 'assets/index-AbC_12-x.js'), 'console.log(1);'.repeat(500));
      writeFileSync(path.join(dist, 'assets/logo.png'), 'png');
    });

    afterEach(() => rmSync(dist, { recursive: true, force: true }));

    it('compresses and caches hashed files for good, and keeps index.html fresh', async () => {
      const app = express();
      registerStaticClient(app, dist);
      await start(app);
      const script = await fetch(`${base}/assets/index-AbC_12-x.js`);
      expect(script.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
      expect(script.headers.get('content-encoding')).toBeTruthy();
      expect(await script.text()).toHaveLength(7500);
      for (const url of ['/', '/assets/logo.png', '/some/client/route']) {
        const res = await fetch(`${base}${url}`);
        expect(res.status, url).toBe(200);
        expect(res.headers.get('cache-control'), url).toBe('public, max-age=0');
      }
      expect((await fetch(`${base}/api/unknown`)).status).toBe(404);
    });

    it('can leave compression off for the desktop app', async () => {
      const app = express();
      registerStaticClient(app, dist, { compress: false });
      await start(app);
      const script = await fetch(`${base}/assets/index-AbC_12-x.js`);
      expect(script.headers.get('content-encoding')).toBeNull();
    });
  });
});
