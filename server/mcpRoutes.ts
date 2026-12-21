/**
 * Multi-user isolated MCP endpoints & personal MCP token management routes.
 * Extracted from server.ts so each authenticated user's browser tab and
 * external agent (Claude Desktop / Codex / CLI) communicate strictly within
 * their own isolated MCP room (`user:<id>`).
 */
import express, { type Request, type Response } from 'express';
import type { AuthService, AuthUser } from './auth';
import {
  getEffectiveDailyLimit,
  setQuotaHeaders,
  type AiQuotaConfig,
} from './aiQuota';
import { McpHub, type McpQueuedAction } from './mcpHub';
import { hasValidMcpToken, presentedMcpToken } from './securityMiddleware';
import type { StudioStore } from './studioStore';

export type McpAiProviderId = 'gemini' | 'openai' | 'claude' | 'ollama';

export interface McpResolvedIdentity {
  roomId: string;
  user: AuthUser | null;
  via: 'session' | 'personal-token' | 'legacy-token' | 'loopback-open';
}

export interface RegisterMcpRoutesDeps {
  app: express.Express;
  auth: AuthService;
  store: StudioStore;
  hub: McpHub;
  hostIsLoopback: boolean;
  quotaConfig: AiQuotaConfig;
  allowedActionTypes: Set<string>;
  allowedThemeTemplateIds: Set<string>;
  themeCatalog: ReadonlyArray<Record<string, unknown>>;
  toolDefinitions: ReadonlyArray<Record<string, unknown>>;
  planMagicEditActions: (params: {
    prompt: string;
    language: 'tr' | 'en';
    provider: McpAiProviderId;
    ollamaModel?: string;
    ollamaBaseUrl?: string;
    timelineSummary?: Record<string, unknown>;
  }) => Promise<{
    engine: McpAiProviderId;
    modelUsed: string;
    summary: string;
    actions: Array<Record<string, unknown>>;
  }>;
}

export function createMcpIdentityResolver(deps: {
  auth: AuthService;
  store: StudioStore;
  hostIsLoopback: boolean;
}) {
  const { auth, store, hostIsLoopback } = deps;

  return function resolveMcpIdentity(req: Request): McpResolvedIdentity | null {
    // 1. Authenticated browser session cookie (or localUser when AUTH_DISABLED=1 on loopback)
    const sessionUser = auth.userFromRequest(req);
    if (sessionUser) {
      if (!auth.config.enabled) {
        return { roomId: 'local', user: sessionUser, via: 'session' };
      }
      return { roomId: `user:${sessionUser.id}`, user: sessionUser, via: 'session' };
    }

    // 2. Per-user personal MCP access token (X-MCP-Token or Authorization: Bearer cc_mcp_...)
    const presented = presentedMcpToken(req);
    if (presented) {
      const verified = store.verifyMcpToken(presented);
      if (verified) {
        if (!auth.config.enabled) {
          return {
            roomId: 'local',
            user: { id: 0, username: 'yerel', role: 'admin', createdAt: 0 },
            via: 'personal-token',
          };
        }
        const owner = auth.store?.findUserById(verified.userId) ?? null;
        if (!owner) return null;
        return { roomId: `user:${owner.id}`, user: owner, via: 'personal-token' };
      }

      // 3. Legacy global MCP_AUTH_TOKEN (backwards compatibility for single-admin scripts)
      if (hasValidMcpToken(req)) {
        if (!auth.config.enabled) {
          return {
            roomId: 'local',
            user: { id: 0, username: 'yerel', role: 'admin', createdAt: 0 },
            via: 'legacy-token',
          };
        }
        const firstAdmin = auth.store?.listUsers().find((u) => u.role === 'admin') ?? null;
        return {
          roomId: firstAdmin ? `user:${firstAdmin.id}` : 'legacy-global',
          user: firstAdmin,
          via: 'legacy-token',
        };
      }

      // A token was supplied, but it did not match any personal or legacy token.
      return null;
    }

    // 4. Unauthenticated loopback mode ONLY when auth is disabled and no global token is set.
    const legacyTokenSet = Boolean((process.env.MCP_AUTH_TOKEN ?? '').trim());
    if (hostIsLoopback && !auth.config.enabled && !legacyTokenSet) {
      return {
        roomId: 'local',
        user: { id: 0, username: 'yerel', role: 'admin', createdAt: 0 },
        via: 'loopback-open',
      };
    }

    return null;
  };
}

export function registerMcpRoutes(deps: RegisterMcpRoutesDeps): {
  resolveMcpIdentity: (req: Request) => McpResolvedIdentity | null;
} {
  const {
    app,
    auth,
    store,
    hub,
    hostIsLoopback,
    quotaConfig,
    allowedActionTypes,
    allowedThemeTemplateIds,
    themeCatalog,
    toolDefinitions,
    planMagicEditActions,
  } = deps;

  const resolveMcpIdentity = createMcpIdentityResolver({ auth, store, hostIsLoopback });

  function requireMcpIdentity(req: Request, res: Response): McpResolvedIdentity | null {
    const identity = resolveMcpIdentity(req);
    if (!identity) {
      res.status(401).json({
        error:
          'MCP kimlik doğrulaması gerekli. Sihirli Düzenleme penceresinden kişisel MCP erişim anahtarınızı oluşturup Authorization: Bearer <anahtar> başlığıyla gönderin.',
        code: 'MCP_AUTH_REQUIRED',
      });
      return null;
    }
    return identity;
  }

  function consumeMcpAiQuotaIfCloud(
    res: Response,
    identity: McpResolvedIdentity,
    provider: McpAiProviderId
  ): boolean {
    if (provider === 'ollama') return true;
    const userId = identity.user?.id ?? 0;
    const limit = getEffectiveDailyLimit(store, quotaConfig, identity.user);
    const result = store.consumeAiQuota(userId, limit);
    setQuotaHeaders(res, result);
    if (!result.allowed) {
      const retryAfterSec = Math.max(1, Math.ceil((result.resetAt - Date.now()) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error: `Günlük AI kullanım kotanıza (${result.limit}/${result.limit}) ulaştınız.`,
        code: 'AI_DAILY_QUOTA_EXCEEDED',
        quota: result,
        retryAfterSec,
      });
      return false;
    }
    return true;
  }

  // ---- Per-user personal MCP access tokens (session-only) ----
  app.get('/api/mcp/tokens', (req, res) => {
    const user = auth.userFromRequest(req);
    if (!user) {
      res.status(401).json({ error: 'Oturum açmanız gerekiyor.', code: 'AUTH_REQUIRED' });
      return;
    }
    const roomId = auth.config.enabled ? `user:${user.id}` : 'local';
    res.json({
      roomId,
      tokens: store.listMcpTokens(user.id),
    });
  });

  app.post('/api/mcp/tokens', (req, res) => {
    const user = auth.userFromRequest(req);
    if (!user) {
      res.status(401).json({ error: 'Oturum açmanız gerekiyor.', code: 'AUTH_REQUIRED' });
      return;
    }
    const label = typeof req.body?.label === 'string' ? req.body.label : 'Claude / Codex';
    try {
      const created = store.createMcpToken(user.id, label);
      res.status(201).json({ ok: true, token: created });
    } catch (err) {
      if (err instanceof Error && err.message === 'MCP_TOKEN_LIMIT') {
        res.status(409).json({
          error: 'En fazla 10 aktif MCP erişim anahtarınız olabilir. Kullanmadığınız bir anahtarı iptal edin.',
          code: 'MCP_TOKEN_LIMIT',
        });
        return;
      }
      console.error('[mcp-tokens] create failed:', err);
      res.status(500).json({ error: 'MCP anahtarı oluşturulamadı.' });
    }
  });

  app.delete('/api/mcp/tokens/:id', (req, res) => {
    const user = auth.userFromRequest(req);
    if (!user) {
      res.status(401).json({ error: 'Oturum açmanız gerekiyor.', code: 'AUTH_REQUIRED' });
      return;
    }
    const tokenId = Number(req.params.id);
    if (!Number.isInteger(tokenId) || tokenId <= 0) {
      res.status(400).json({ error: 'Geçersiz anahtar kimliği.' });
      return;
    }
    if (!store.revokeMcpToken(user.id, tokenId)) {
      res.status(404).json({ error: 'MCP anahtarı bulunamadı.' });
      return;
    }
    res.json({ ok: true });
  });

  // ---- MCP discovery & per-user isolated live room endpoints ----
  app.get('/api/mcp/tools', (req, res) => {
    if (!requireMcpIdentity(req, res)) return;
    res.json({
      server: {
        name: 'clipcut-ai-mcp',
        version: '2.1.0',
        protocolVersion: '2024-11-05',
      },
      endpoints: {
        jsonRpc: '/api/mcp',
        prompt: '/api/mcp/prompt',
        timeline: '/api/mcp/timeline',
        command: '/api/mcp/timeline/command',
        batch: '/api/mcp/timeline/batch',
        ack: '/api/mcp/timeline/ack',
        history: '/api/mcp/history',
        tokens: '/api/mcp/tokens',
      },
      themes: themeCatalog,
      allowedActionTypes: Array.from(allowedActionTypes),
      tools: toolDefinitions,
    });
  });

  app.get('/api/mcp/history', (req, res) => {
    const identity = requireMcpIdentity(req, res);
    if (!identity) return;
    const room = hub.getRoom(identity.roomId);
    res.json({
      roomId: room.roomId,
      queuedCount: room.actionQueue.length,
      history: room.commandHistory.slice(0, 30),
    });
  });

  app.get('/api/mcp/timeline', (req, res) => {
    const identity = requireMcpIdentity(req, res);
    if (!identity) return;
    const room = hub.getRoom(identity.roomId);
    const pendingActions = hub.drainQueue(identity.roomId);
    res.json({
      roomId: room.roomId,
      snapshot: room.latestTimelineSnapshot,
      pendingActions,
    });
  });

  app.post('/api/mcp/timeline/sync', (req, res) => {
    const identity = requireMcpIdentity(req, res);
    if (!identity) return;
    if (req.body && typeof req.body === 'object') {
      hub.updateSnapshot(identity.roomId, req.body as Record<string, unknown>);
    }
    res.json({ ok: true, roomId: identity.roomId });
  });

  app.get('/api/mcp/status', (req, res) => {
    const identity = requireMcpIdentity(req, res);
    if (!identity) return;
    res.json(hub.getStatus(identity.roomId));
  });

  // Real-time Server-Sent Events stream scoped strictly to the authenticated user's room
  app.get('/api/mcp/events', (req, res) => {
    const identity = requireMcpIdentity(req, res);
    if (!identity) return;
    const room = hub.getRoom(identity.roomId);
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    room.sseClients.add(res);
    res.write(
      `event: connected\ndata: ${JSON.stringify({ roomId: room.roomId, clientCount: room.sseClients.size })}\n\n`
    );

    if (room.actionQueue.length > 0) {
      const pending = hub.drainQueue(identity.roomId);
      for (const item of pending) {
        res.write(`event: command\ndata: ${JSON.stringify(item)}\n\n`);
      }
    }

    const heartbeat = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        clearInterval(heartbeat);
        room.sseClients.delete(res);
      }
    }, 25_000);

    req.on('close', () => {
      clearInterval(heartbeat);
      room.sseClients.delete(res);
    });
  });

  app.post('/api/mcp/cursor', (req, res) => {
    const identity = requireMcpIdentity(req, res);
    if (!identity) return;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const visible = body.visible !== false;
    const actor = String(body.actor ?? 'MCP Agent').slice(0, 48);
    const label = String(body.label ?? '').slice(0, 80);
    const rawTime = typeof body.timeSec === 'number' && Number.isFinite(body.timeSec) ? body.timeSec : 0;
    const timeSec = Math.max(0, Math.min(86_400, rawTime));
    const clipId = typeof body.clipId === 'string' ? body.clipId.slice(0, 80) : null;
    const cursor = hub.updateCursor(identity.roomId, {
      visible,
      actor,
      label,
      timeSec,
      clipId,
      updatedAt: Date.now(),
    });
    res.json({ ok: true, cursor });
  });

  app.post('/api/mcp/timeline/ack', (req, res) => {
    const identity = requireMcpIdentity(req, res);
    if (!identity) return;
    const { ids = [], status = 'applied', detail = '', result } = (req.body ?? {}) as {
      ids?: string[];
      status?: 'applied' | 'error';
      detail?: string;
      result?: unknown;
    };
    if (Array.isArray(ids)) {
      hub.ackCommands(identity.roomId, ids, status === 'error' ? 'error' : 'applied', detail, result);
    }
    res.json({ ok: true });
  });

  app.post('/api/mcp/timeline/command', (req, res) => {
    const identity = requireMcpIdentity(req, res);
    if (!identity) return;
    const { source = 'mcp-agent', action } = (req.body ?? {}) as {
      source?: string;
      action?: Record<string, unknown>;
    };
    if (!action || typeof action.type !== 'string') {
      res.status(400).json({ error: 'Invalid MCP action payload: missing action.type' });
      return;
    }
    const item = hub.enqueueValidatedAction(identity.roomId, action, source);
    if (!item) {
      res.status(400).json({
        error: `Unsupported MCP action type "${action.type}".`,
        allowedActionTypes: Array.from(allowedActionTypes),
      });
      return;
    }
    res.json({ ok: true, roomId: identity.roomId, queued: item });
  });

  app.post('/api/mcp/timeline/batch', (req, res) => {
    const identity = requireMcpIdentity(req, res);
    if (!identity) return;
    const { source = 'mcp-agent', actions = [] } = (req.body ?? {}) as {
      source?: string;
      actions?: Array<Record<string, unknown>>;
    };
    if (!Array.isArray(actions) || actions.length === 0) {
      res.status(400).json({ error: 'Provide a non-empty actions array.' });
      return;
    }
    const queued: McpQueuedAction[] = [];
    const rejected: string[] = [];
    for (const act of actions.slice(0, 40)) {
      const item = hub.enqueueValidatedAction(identity.roomId, act, source);
      if (item) queued.push(item);
      else rejected.push(String(act?.type ?? 'unknown'));
    }
    res.json({ ok: true, roomId: identity.roomId, queuedCount: queued.length, queued, rejected });
  });

  app.post('/api/mcp/prompt', async (req, res) => {
    const identity = requireMcpIdentity(req, res);
    if (!identity) return;
    try {
      const {
        prompt,
        language = 'tr',
        provider = 'gemini',
        ollamaModel,
        ollamaBaseUrl,
        source = 'mcp-prompt',
        autoQueue = true,
      } = (req.body ?? {}) as {
        prompt?: string;
        language?: 'tr' | 'en';
        provider?: McpAiProviderId;
        ollamaModel?: string;
        ollamaBaseUrl?: string;
        source?: string;
        autoQueue?: boolean;
      };

      if (!prompt || typeof prompt !== 'string' || !prompt.trim()) {
        res.status(400).json({ error: 'prompt is required.' });
        return;
      }

      const validProviders: McpAiProviderId[] = ['gemini', 'openai', 'claude', 'ollama'];
      const safeProvider: McpAiProviderId = validProviders.includes(provider) ? provider : 'gemini';

      if (!consumeMcpAiQuotaIfCloud(res, identity, safeProvider)) return;

      const room = hub.getRoom(identity.roomId);
      const planned = await planMagicEditActions({
        prompt: prompt.trim().slice(0, 2000),
        language: language === 'en' ? 'en' : 'tr',
        provider: safeProvider,
        ollamaModel,
        ollamaBaseUrl,
        timelineSummary: room.latestTimelineSnapshot,
      });

      const queued: McpQueuedAction[] = [];
      if (autoQueue) {
        for (const act of planned.actions.slice(0, 40)) {
          const item = hub.enqueueValidatedAction(identity.roomId, act, source);
          if (item) queued.push(item);
        }
      }

      res.json({
        ok: true,
        roomId: identity.roomId,
        engine: planned.engine,
        modelUsed: planned.modelUsed,
        summary: planned.summary,
        actions: planned.actions,
        queuedCount: queued.length,
        commandIds: queued.map((q) => q.id),
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'MCP prompt execution failed';
      console.error('[/api/mcp/prompt] Error:', message);
      res.status(500).json({ error: message });
    }
  });

  // Standard JSON-RPC 2.0 MCP Server Endpoint (isolated per user)
  app.post('/api/mcp', async (req, res) => {
    const identity = requireMcpIdentity(req, res);
    if (!identity) return;
    const room = hub.getRoom(identity.roomId);

    const rpc = (req.body ?? {}) as {
      jsonrpc?: string;
      id?: string | number | null;
      method?: string;
      params?: Record<string, unknown>;
    };
    const rpcId = rpc.id ?? null;
    const method = typeof rpc.method === 'string' ? rpc.method : '';

    const okRpc = (result: unknown) => {
      res.json({ jsonrpc: '2.0', id: rpcId, result });
    };
    const errRpc = (code: number, message: string) => {
      res.json({ jsonrpc: '2.0', id: rpcId, error: { code, message } });
    };

    try {
      if (method === 'initialize') {
        okRpc({
          protocolVersion: '2024-11-05',
          capabilities: { tools: {}, resources: {} },
          serverInfo: { name: 'clipcut-ai-mcp', version: '2.1.0' },
        });
        return;
      }

      if (method === 'tools/list') {
        okRpc({ tools: toolDefinitions });
        return;
      }

      if (method === 'resources/list') {
        okRpc({
          resources: [
            {
              uri: 'clipcut://timeline/snapshot',
              name: 'Live Timeline Snapshot',
              mimeType: 'application/json',
            },
            {
              uri: 'clipcut://themes/catalog',
              name: 'Ready-to-Use Video Themes Catalog',
              mimeType: 'application/json',
            },
            {
              uri: 'clipcut://commands/history',
              name: 'Recent MCP Command Execution History',
              mimeType: 'application/json',
            },
          ],
        });
        return;
      }

      if (method === 'resources/read') {
        const uri = String(rpc.params?.uri ?? '');
        const payload =
          uri === 'clipcut://themes/catalog'
            ? themeCatalog
            : uri === 'clipcut://commands/history'
              ? room.commandHistory.slice(0, 30)
              : room.latestTimelineSnapshot;
        okRpc({
          contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(payload, null, 2) }],
        });
        return;
      }

      if (method === 'tools/call') {
        const toolName = String(rpc.params?.name ?? '');
        const args = ((rpc.params?.arguments ?? {}) as Record<string, unknown>) || {};
        const wrapToolResult = (data: unknown, isError = false) =>
          okRpc({
            isError,
            content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
          });

        if (toolName === 'get_timeline_state') {
          wrapToolResult({
            roomId: room.roomId,
            snapshot: room.latestTimelineSnapshot,
            queuedCount: room.actionQueue.length,
            recentCommands: room.commandHistory.slice(0, 10),
          });
          return;
        }

        if (toolName === 'execute_prompt') {
          const prompt = String(args.prompt ?? '').trim();
          if (!prompt) {
            wrapToolResult({ error: 'prompt is required' }, true);
            return;
          }
          const validProviders: McpAiProviderId[] = ['gemini', 'openai', 'claude', 'ollama'];
          const safeProvider: McpAiProviderId = validProviders.includes(args.provider as McpAiProviderId)
            ? (args.provider as McpAiProviderId)
            : 'gemini';

          if (!consumeMcpAiQuotaIfCloud(res, identity, safeProvider)) return;

          const planned = await planMagicEditActions({
            prompt: prompt.slice(0, 2000),
            language: args.language === 'en' ? 'en' : 'tr',
            provider: safeProvider,
            timelineSummary: room.latestTimelineSnapshot,
          });
          const queued: McpQueuedAction[] = [];
          for (const act of planned.actions.slice(0, 40)) {
            const item = hub.enqueueValidatedAction(identity.roomId, act, 'mcp-rpc-prompt');
            if (item) queued.push(item);
          }
          wrapToolResult({
            ok: true,
            roomId: identity.roomId,
            summary: planned.summary,
            queuedCount: queued.length,
            actions: planned.actions,
            commandIds: queued.map((q) => q.id),
          });
          return;
        }

        const queueMany = async (
          list: Array<Record<string, unknown>>,
          label: string,
          awaitAck = true
        ) => {
          const queued: McpQueuedAction[] = [];
          for (const act of list.slice(0, 40)) {
            const item = hub.enqueueValidatedAction(identity.roomId, act, `mcp-tool:${label}`);
            if (item) queued.push(item);
          }
          if (awaitAck && room.sseClients.size > 0 && queued.length > 0) {
            const acks = await Promise.all(
              queued.map((q) => hub.waitForAck(identity.roomId, q.id, 12_000))
            );
            const results = acks.map((a, idx) => ({
              id: queued[idx].id,
              actionType: queued[idx].action.type,
              status: a.status,
              detail: a.detail,
              ...(a.result !== undefined ? { result: a.result } : {}),
            }));
            const anyError = acks.some((a) => a.status === 'error');
            wrapToolResult(
              {
                ok: !anyError,
                liveExecuted: true,
                appliedCount: acks.filter((a) => a.status === 'applied').length,
                commandIds: queued.map((q) => q.id),
                results,
                result: results.length === 1 ? results[0].result : undefined,
              },
              anyError
            );
            return;
          }
          wrapToolResult({
            ok: queued.length > 0,
            liveExecuted: false,
            queuedCount: queued.length,
            commandIds: queued.map((q) => q.id),
            actions: queued.map((q) => q.action),
          });
        };

        if (toolName === 'assemble_theme_edit') {
          const tpl = String(args.templateId ?? 'video_summary');
          const safeTpl = allowedThemeTemplateIds.has(tpl) ? tpl : 'video_summary';
          await queueMany(
            [
              {
                type: safeTpl === 'match_highlights' ? 'assemble_match_highlights' : 'assemble_auto_edit',
                templateId: safeTpl,
                targetDurationSec:
                  typeof args.targetDurationSec === 'number' && Number.isFinite(args.targetDurationSec)
                    ? Math.max(10, Math.min(600, args.targetDurationSec))
                    : undefined,
                pacing: ['fast', 'balanced', 'cinematic'].includes(String(args.pacing))
                  ? args.pacing
                  : 'balanced',
                includeTitleCards: args.includeTitleCards !== false,
                includeReplays: args.includeReplays !== false,
                prompt: typeof args.prompt === 'string' ? args.prompt.slice(0, 400) : '',
                homeTeam: typeof args.homeTeam === 'string' ? args.homeTeam.slice(0, 24) : undefined,
                awayTeam: typeof args.awayTeam === 'string' ? args.awayTeam.slice(0, 24) : undefined,
              },
            ],
            toolName
          );
          return;
        }

        if (toolName === 'apply_edit_actions') {
          const list = Array.isArray(args.actions) ? (args.actions as Array<Record<string, unknown>>) : [];
          await queueMany(list, toolName);
          return;
        }

        if (toolName === 'split_clip') {
          await queueMany([{ type: 'split_clip', clipId: args.clipId, timeSec: Number(args.timeSec ?? 0) }], toolName);
          return;
        }

        if (toolName === 'trim_clip') {
          await queueMany(
            [
              {
                type: 'trim_clip',
                clipId: args.clipId,
                trimStartSec: args.trimStartSec,
                trimEndSec: args.trimEndSec,
              },
            ],
            toolName
          );
          return;
        }

        if (toolName === 'move_clip') {
          await queueMany(
            [
              {
                type: 'move_clip',
                clipId: args.clipId,
                startTime: Math.max(0, Number(args.startTime ?? 0)),
                trackId: typeof args.trackId === 'string' ? args.trackId : undefined,
              },
            ],
            toolName
          );
          return;
        }

        if (toolName === 'delete_clip') {
          await queueMany(
            [{ type: args.ripple === false ? 'delete_clip' : 'ripple_delete', clipId: args.clipId }],
            toolName
          );
          return;
        }

        if (toolName === 'add_transition') {
          await queueMany(
            [
              {
                type: 'add_transition',
                clipId: args.clipId,
                transitionIn: args.transitionIn,
                transitionOut: args.transitionOut,
                transitionDurationSec: args.transitionDurationSec,
              },
            ],
            toolName
          );
          return;
        }

        if (toolName === 'set_video_effect') {
          const eff = String(args.effectId ?? 'none');
          await queueMany(
            [
              eff === 'none'
                ? { type: 'clear_effect', clipId: args.clipId }
                : {
                    type: 'set_video_effect',
                    clipId: args.clipId,
                    effectId: eff,
                    effectIntensity:
                      typeof args.effectIntensity === 'number'
                        ? Math.max(0.1, Math.min(1, args.effectIntensity))
                        : 0.75,
                  },
            ],
            toolName
          );
          return;
        }

        if (toolName === 'set_color_grade') {
          const acts: Array<Record<string, unknown>> = [];
          if (typeof args.lut === 'string') {
            acts.push({ type: 'set_lut', clipId: args.clipId, lut: args.lut });
          }
          if (
            args.exposure !== undefined ||
            args.contrast !== undefined ||
            args.saturation !== undefined ||
            args.temperature !== undefined ||
            args.tint !== undefined ||
            args.vignette !== undefined
          ) {
            acts.push({
              type: 'set_color',
              clipId: args.clipId,
              exposure: args.exposure,
              contrast: args.contrast,
              saturation: args.saturation,
              temperature: args.temperature,
              tint: args.tint,
              vignette: args.vignette,
            });
          }
          await queueMany(acts, toolName);
          return;
        }

        if (toolName === 'set_speed') {
          await queueMany(
            [
              {
                type: 'set_speed',
                clipId: args.clipId,
                speed: Math.max(0.25, Math.min(4, Number(args.speed ?? 1))),
                speedRamp: args.speedRamp,
              },
            ],
            toolName
          );
          return;
        }

        if (toolName === 'add_text_or_marker') {
          const isText = args.kind === 'text';
          await queueMany(
            [
              isText
                ? { type: 'add_text_layer', textContent: String(args.text ?? '').slice(0, 140), timeSec: args.timeSec }
                : { type: 'add_marker', label: String(args.text ?? '').slice(0, 64), timeSec: args.timeSec },
            ],
            toolName
          );
          return;
        }

        if (toolName === 'set_aspect_and_framing') {
          const acts: Array<Record<string, unknown>> = [];
          if (typeof args.aspectRatio === 'string') {
            acts.push({ type: 'set_aspect_ratio', aspectRatio: args.aspectRatio });
          }
          if (typeof args.fitMode === 'string') {
            acts.push({ type: 'set_crop_fit', fitMode: args.fitMode });
          }
          await queueMany(acts, toolName);
          return;
        }

        if (toolName === 'transcribe_media') {
          await queueMany(
            [
              {
                type: 'transcribe_media',
                transcriptionLang: typeof args.transcriptionLang === 'string' ? args.transcriptionLang : 'auto',
                showCaptions: args.showCaptions !== false,
              },
            ],
            toolName
          );
          return;
        }

        if (toolName === 'translate_captions') {
          await queueMany(
            [
              {
                type: 'translate_captions',
                targetLang: typeof args.targetLang === 'string' ? args.targetLang : 'tr',
                displayMode: typeof args.displayMode === 'string' ? args.displayMode : 'dual',
              },
            ],
            toolName
          );
          return;
        }

        if (toolName === 'toggle_captions') {
          await queueMany(
            [
              {
                type: 'toggle_captions',
                showCaptions: typeof args.showCaptions === 'boolean' ? args.showCaptions : undefined,
                displayMode: typeof args.displayMode === 'string' ? args.displayMode : undefined,
                showSpeakerNames: typeof args.showSpeakerNames === 'boolean' ? args.showSpeakerNames : undefined,
              },
            ],
            toolName
          );
          return;
        }

        if (toolName === 'detect_speakers') {
          await queueMany([{ type: 'detect_speakers' }], toolName);
          return;
        }

        if (toolName === 'scan_viral_clips') {
          await queueMany([{ type: 'scan_viral_clips' }], toolName);
          return;
        }

        if (toolName === 'navigate_timeline') {
          const acts: Array<Record<string, unknown>> = [];
          if (typeof args.seekSec === 'number') acts.push({ type: 'seek', timeSec: Math.max(0, args.seekSec) });
          if (typeof args.zoomMode === 'string' || typeof args.pxPerSec === 'number') {
            acts.push({ type: 'zoom_timeline', zoomMode: args.zoomMode || 'fit', pxPerSec: args.pxPerSec });
          }
          if (typeof args.inPoint === 'number' || typeof args.outPoint === 'number') {
            acts.push({ type: 'set_in_out', inPoint: args.inPoint, outPoint: args.outPoint });
          }
          if (args.closeGaps) acts.push({ type: 'close_gaps' });
          if (args.historyStep === 'undo') acts.push({ type: 'undo' });
          if (args.historyStep === 'redo') acts.push({ type: 'redo' });
          await queueMany(acts, toolName);
          return;
        }

        if (toolName === 'apply_jl_cut') {
          await queueMany(
            [
              {
                type: 'apply_jl_cut',
                mode: args.mode === 'l_cut' ? 'l_cut' : 'j_cut',
                overlapSec: typeof args.overlapSec === 'number' ? args.overlapSec : 0.4,
              },
            ],
            toolName
          );
          return;
        }

        if (toolName === 'snap_cuts_to_beats') {
          await queueMany(
            [
              {
                type: 'snap_cuts_to_beats',
                maxSnapWindowSec: typeof args.maxSnapWindowSec === 'number' ? args.maxSnapWindowSec : 0.28,
              },
            ],
            toolName
          );
          return;
        }

        if (toolName === 'select_best_takes') {
          await queueMany(
            [
              {
                type: 'select_best_takes',
                scriptText: typeof args.scriptText === 'string' ? args.scriptText : undefined,
              },
            ],
            toolName
          );
          return;
        }

        if (toolName === 'run_edit_qa') {
          await queueMany(
            [
              {
                type: args.autoFix ? 'apply_qa_fixes' : 'run_edit_qa',
              },
            ],
            toolName,
            true
          );
          return;
        }

        if (toolName === 'search_transcript') {
          await queueMany(
            [
              {
                type: 'mcp_query_search_transcript',
                query: String(args.query ?? '').slice(0, 200),
                maxResults:
                  typeof args.maxResults === 'number' && Number.isFinite(args.maxResults)
                    ? Math.max(1, Math.min(50, Math.round(args.maxResults)))
                    : 20,
              },
            ],
            toolName,
            true
          );
          return;
        }

        if (toolName === 'remove_filler_words') {
          await queueMany([{ type: 'remove_filler_words' }], toolName, true);
          return;
        }

        if (toolName === 'cut_by_transcript') {
          await queueMany(
            [
              {
                type: 'cut_by_transcript',
                text: String(args.text ?? '').slice(0, 300),
                keep: Boolean(args.keep),
              },
            ],
            toolName,
            true
          );
          return;
        }

        if (toolName === 'add_zoom_punch') {
          await queueMany(
            [
              {
                type: 'add_zoom_punch',
                clipId: typeof args.clipId === 'string' ? args.clipId : undefined,
                timeSec: typeof args.timeSec === 'number' ? Math.max(0, args.timeSec) : undefined,
                scale:
                  typeof args.scale === 'number'
                    ? Math.max(1.05, Math.min(1.6, args.scale))
                    : 1.18,
                durationSec:
                  typeof args.durationSec === 'number'
                    ? Math.max(0.2, Math.min(5, args.durationSec))
                    : 0.9,
              },
            ],
            toolName,
            true
          );
          return;
        }

        if (toolName === 'auto_duck_music') {
          await queueMany(
            [
              {
                type: 'auto_duck_music',
                duckLevel:
                  typeof args.duckLevel === 'number'
                    ? Math.max(0.05, Math.min(0.8, args.duckLevel))
                    : 0.25,
              },
            ],
            toolName,
            true
          );
          return;
        }

        if (toolName === 'generate_chapters') {
          await queueMany([{ type: 'generate_chapters' }], toolName, true);
          return;
        }

        errRpc(-32601, `Unknown MCP tool: ${toolName}`);
        return;
      }

      errRpc(-32601, `Unsupported MCP method: ${method}`);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'MCP execution error';
      console.error('[/api/mcp] Error:', msg);
      errRpc(-32603, msg);
    }
  });

  return { resolveMcpIdentity };
}
