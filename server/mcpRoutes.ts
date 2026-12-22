/**
 * Multi-user isolated MCP endpoints & personal MCP token management routes.
 * Extracted from server.ts so each authenticated user's browser tab and
 * external agent (Claude Desktop / Codex / CLI) communicate strictly within
 * their own isolated MCP room (`user:<id>`).
 */
import { randomUUID } from 'node:crypto';
import express, { type Request, type Response } from 'express';
import type { AuthService, AuthUser } from './auth';
import {
  getEffectiveDailyLimit,
  setQuotaHeaders,
  type AiQuotaConfig,
} from './aiQuota';
import { McpHub, type McpAckResult, type McpCommandOutcome, type McpQueuedAction } from './mcpHub';
import {
  checkActions,
  describeActions,
  MCP_INSTRUCTIONS,
  MCP_THEME_CATALOG,
  MCP_TOOL_DEFINITIONS,
  toMcpWording,
  toStudioCall,
} from './mcpTools';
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

/** Claude Code gives up on a remote tool call after 60 seconds by default; longer work is polled. */
const MCP_WAIT_MS = 45_000;

/** Turns what the studio sent back into the tool answer; rendered frames become image blocks. */
export function toToolReply(commandId: string, ack: McpAckResult, errors: string[] = []) {
  if (ack.status === 'running') {
    return {
      data: {
        status: 'running',
        commandId,
        note: 'Still working, or waiting for an earlier command. Call get_command_result with this commandId.',
        ...(errors.length ? { errors } : {}),
      } as Record<string, unknown>,
      images: [],
    };
  }
  const { frames, ...result } = (ack.result && typeof ack.result === 'object' ? ack.result : {}) as Record<string, unknown>;
  for (const key of ['error', 'note']) {
    if (typeof result[key] === 'string') result[key] = toMcpWording(result[key]);
  }
  const allErrors = [...errors, ...(Array.isArray(result.errors) ? result.errors : [])];
  const images = (Array.isArray(frames) ? (frames as Array<{ jpegBase64?: unknown }>) : [])
    .filter((f) => typeof f?.jpegBase64 === 'string')
    .map((f) => ({ type: 'image', data: f.jpegBase64, mimeType: 'image/jpeg' }));
  const data: Record<string, unknown> = {
    status: ack.status === 'applied' && allErrors.length ? 'partial' : ack.status,
    commandId,
    ...(ack.status === 'error' && !result.error && ack.detail ? { error: ack.detail } : {}),
    ...result,
    ...(allErrors.length ? { errors: allErrors } : {}),
  };
  return { data, images };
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
        version: '2.2.0',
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
      themes: MCP_THEME_CATALOG,
      allowedActionTypes: Array.from(allowedActionTypes),
      tools: MCP_TOOL_DEFINITIONS,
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
      const { tabId, idleMs, ...snapshot } = req.body as Record<string, unknown>;
      hub.updateSnapshot(
        identity.roomId,
        snapshot,
        typeof tabId === 'string' ? tabId : undefined,
        typeof idleMs === 'number' && Number.isFinite(idleMs) ? idleMs : 0
      );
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

    const tabId = (typeof req.query.tab === 'string' && req.query.tab.slice(0, 64)) || randomUUID();
    hub.connectTab(identity.roomId, tabId, res);
    res.write(
      `event: connected\ndata: ${JSON.stringify({ roomId: room.roomId, clientCount: room.tabs.size })}\n\n`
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
        hub.disconnectTab(identity.roomId, tabId, res);
      }
    }, 25_000);

    req.on('close', () => {
      clearInterval(heartbeat);
      hub.disconnectTab(identity.roomId, tabId, res);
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
      status?: McpCommandOutcome;
      detail?: string;
      result?: unknown;
    };
    if (Array.isArray(ids)) {
      const outcomes: McpCommandOutcome[] = ['applied', 'partial', 'no_change', 'error'];
      hub.ackCommands(identity.roomId, ids, outcomes.includes(status) ? status : 'applied', detail, result);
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
          serverInfo: { name: 'clipcut-ai-mcp', version: '2.2.0' },
          instructions: MCP_INSTRUCTIONS,
        });
        return;
      }

      if (method === 'tools/list') {
        okRpc({ tools: MCP_TOOL_DEFINITIONS });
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
            ? MCP_THEME_CATALOG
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
        const reply = (data: Record<string, unknown>, isError = false, images: unknown[] = []) =>
          okRpc({ isError, content: [{ type: 'text', text: JSON.stringify(data) }, ...images] });
        const finish = async (commandId: string, errors: string[] = [], extra: Record<string, unknown> = {}) => {
          const ack = await hub.waitForAck(identity.roomId, commandId, MCP_WAIT_MS);
          const { data, images } = toToolReply(commandId, ack, errors);
          reply({ ...data, ...extra }, data.status === 'error', images);
        };

        if (toolName === 'get_action_catalog') {
          const found = describeActions(args.types);
          reply(found, 'error' in found);
          return;
        }

        if (toolName === 'get_command_result') {
          const commandId = String(args.commandId ?? '');
          if (!room.commandHistory.some((h) => h.id === commandId)) {
            reply({ status: 'error', error: 'Unknown commandId, or too old to look up.' }, true);
            return;
          }
          if (!room.results.has(commandId) && !hub.isStudioOnline(identity.roomId)) {
            reply({ status: 'error', commandId, error: 'The studio tab was closed before this finished. Its result is lost.' }, true);
            return;
          }
          await finish(commandId);
          return;
        }

        const call = toolName === 'execute_prompt' ? null : toStudioCall(toolName, args);
        if (!call && toolName !== 'execute_prompt') {
          errRpc(-32601, `Unknown MCP tool: ${toolName}`);
          return;
        }
        if (call?.tool === 'edit_timeline' && (call.args.actions as unknown[]).length === 0) {
          reply({ status: 'error', errors: call.errors }, true);
          return;
        }
        if (!hub.isStudioOnline(identity.roomId)) {
          reply(
            { status: 'error', error: 'No ClipCut Studio tab is open for this account. Ask the user to open the studio and load the project, then try again. Nothing was queued.' },
            true
          );
          return;
        }

        // The user moved to another tab, or reloaded: that is another project. Let the agent look
        // before it changes or exports it.
        const tab = hub.targetTab(room);
        const moved = room.agentTabId !== null && tab !== null && tab !== room.agentTabId;
        if (tab) room.agentTabId = tab;
        if (moved && (!call || call.tool === 'edit_timeline' || call.tool === 'export_video')) {
          reply(
            {
              status: 'error',
              error:
                'The user has switched to another studio tab or reloaded it, so a different project may be open. Nothing was changed. Check get_timeline_state, then call again if it is the right project.',
            },
            true
          );
          return;
        }

        if (toolName === 'execute_prompt') {
          const prompt = String(args.prompt ?? '').trim();
          if (!prompt) {
            reply({ status: 'error', error: 'prompt is required' }, true);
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
          const { actions, errors } = checkActions(planned.actions);
          if (actions.length === 0) {
            reply({ status: 'error', plan: planned.summary, errors: planned.actions.length ? errors : ['The planner returned no actions.'] }, true);
            return;
          }
          const item = hub.enqueueToolCall(identity.roomId, 'edit_timeline', { actions }, 'mcp-rpc-prompt');
          await finish(item.id, errors, { plan: planned.summary, actions });
          return;
        }

        const item = hub.enqueueToolCall(identity.roomId, call!.tool, call!.args, `mcp-tool:${toolName}`);
        await finish(item.id, call!.errors);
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
