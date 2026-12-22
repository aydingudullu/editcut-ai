/**
 * Multi-user isolated MCP room manager.
 * Each authenticated user gets an independent room (`user:<id>`) holding their
 * own live timeline snapshot, SSE browser clients, agent cursor, action queue,
 * command history, and pending acks — preventing cross-user interference.
 */
import type express from 'express';

export interface McpQueuedAction {
  id: string;
  createdAt: number;
  source: string;
  /** For a tool call this only names the tool, so cursor and history can show it. */
  action: Record<string, unknown>;
  /** Set when the studio should run an agent tool and send its result back. */
  tool?: string;
  args?: Record<string, unknown>;
}

/** "no_change": it ran but the project stayed the same. "partial": some of its actions were left out. */
export type McpCommandOutcome = 'applied' | 'partial' | 'no_change' | 'error';

export interface McpCommandRecord {
  id: string;
  createdAt: number;
  updatedAt: number;
  source: string;
  actionType: string;
  status: 'queued' | 'dispatched' | McpCommandOutcome;
  detail?: string;
  tabId?: string;
}

export interface McpAgentCursor {
  visible: boolean;
  actor: string;
  label: string;
  timeSec: number;
  clipId?: string | null;
  updatedAt: number;
}

export interface McpAckResult {
  status: McpCommandOutcome | 'running';
  detail?: string;
  result?: unknown;
}

export interface McpRoom {
  roomId: string;
  latestTimelineSnapshot: Record<string, unknown>;
  actionQueue: McpQueuedAction[];
  commandHistory: McpCommandRecord[];
  /** Open studio tabs by the id each one made up when it loaded. */
  tabs: Map<string, express.Response>;
  /** When the user last touched each tab. */
  tabActivity: Map<string, number>;
  /** The tab the agent's last tool call went to. */
  agentTabId: string | null;
  /** One command can have several waiters: the call itself and later polls. */
  pendingAcks: Map<string, Set<(ack: McpAckResult) => void>>;
  /** Recent results, for agents that come back for a long job. */
  results: Map<string, McpAckResult>;
  lastSyncAt: number;
  latestAgentCursor: McpAgentCursor | null;
  lastActivityAt: number;
}

function createInitialSnapshot(): Record<string, unknown> {
  return {
    projectName: 'Yeni Proje',
    duration: 0,
    playhead: 0,
    aspectRatio: '16:9',
    clips: [],
    tracks: [],
    markers: [],
    assets: [],
    captionsCount: 0,
    updatedAt: Date.now(),
  };
}

export class McpHub {
  private rooms = new Map<string, McpRoom>();
  private allowedActionTypes: Set<string>;

  constructor(allowedActionTypes: Set<string>) {
    this.allowedActionTypes = allowedActionTypes;
  }

  getRoom(roomId: string): McpRoom {
    const key = roomId || 'local';
    let room = this.rooms.get(key);
    if (!room) {
      room = {
        roomId: key,
        latestTimelineSnapshot: createInitialSnapshot(),
        actionQueue: [],
        commandHistory: [],
        tabs: new Map(),
        tabActivity: new Map(),
        agentTabId: null,
        pendingAcks: new Map(),
        results: new Map(),
        lastSyncAt: 0,
        latestAgentCursor: null,
        lastActivityAt: Date.now(),
      };
      this.rooms.set(key, room);
      this.pruneIdleRooms();
    } else {
      room.lastActivityAt = Date.now();
    }
    return room;
  }

  private pruneIdleRooms(maxRooms = 200, idleMs = 6 * 60 * 60_000): void {
    if (this.rooms.size <= maxRooms) return;
    const now = Date.now();
    for (const [id, room] of this.rooms.entries()) {
      if (
        room.tabs.size === 0 &&
        room.pendingAcks.size === 0 &&
        now - room.lastActivityAt > idleMs
      ) {
        this.rooms.delete(id);
      }
    }
  }

  connectTab(roomId: string, tabId: string, res: express.Response): void {
    const room = this.getRoom(roomId);
    room.tabs.set(tabId, res);
    // A reconnect keeps its old activity; a tab we have not seen was just opened by the user.
    if (!room.tabActivity.has(tabId)) room.tabActivity.set(tabId, Date.now());
    if (room.tabActivity.size > 50) {
      for (const id of room.tabActivity.keys()) if (!room.tabs.has(id)) room.tabActivity.delete(id);
    }
  }

  disconnectTab(roomId: string, tabId: string, res: express.Response): void {
    const room = this.getRoom(roomId);
    if (room.tabs.get(tabId) === res) room.tabs.delete(tabId);
  }

  /**
   * The one tab that gets commands: the tab still working on earlier ones, else the tab the user
   * touched last. Each tab holds its own project, so a command must never run in two of them.
   */
  targetTab(room: McpRoom): string | null {
    const busy = room.commandHistory.find(
      (h) => h.status === 'dispatched' && h.tabId && room.tabs.has(h.tabId) && Date.now() - h.createdAt < 30 * 60_000
    );
    if (busy) return busy.tabId!;
    let best: string | null = null;
    for (const id of room.tabs.keys()) {
      if (best === null || (room.tabActivity.get(id) ?? 0) > (room.tabActivity.get(best) ?? 0)) best = id;
    }
    return best;
  }

  private send(room: McpRoom, event: string, data: unknown): void {
    const tabId = this.targetTab(room);
    const res = tabId ? room.tabs.get(tabId) : undefined;
    if (!tabId || !res) return;
    try {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    } catch {
      room.tabs.delete(tabId);
    }
  }

  recordHistory(room: McpRoom, entry: McpCommandRecord): void {
    room.commandHistory.unshift(entry);
    if (room.commandHistory.length > 60) {
      room.commandHistory.length = 60;
    }
  }

  inferCursorTime(room: McpRoom, action: Record<string, unknown>): { timeSec: number; clipId?: string | null } {
    const clipId = typeof action.clipId === 'string' ? action.clipId : null;
    const directTime = [action.timeSec, action.seekSec, action.startTime, action.trimStartSec, action.inPoint].find(
      (v) => typeof v === 'number' && Number.isFinite(v)
    ) as number | undefined;
    if (directTime !== undefined) {
      return { timeSec: Math.max(0, directTime), clipId };
    }
    if (clipId && Array.isArray(room.latestTimelineSnapshot.clips)) {
      const match = (room.latestTimelineSnapshot.clips as Array<{ id?: string; startTime?: number }>).find(
        (c) => c.id === clipId
      );
      if (match && typeof match.startTime === 'number') {
        return { timeSec: Math.max(0, match.startTime), clipId };
      }
    }
    const fallback =
      typeof room.latestTimelineSnapshot.playhead === 'number' ? room.latestTimelineSnapshot.playhead : 0;
    return { timeSec: Math.max(0, fallback), clipId };
  }

  enqueueValidatedAction(
    roomId: string,
    action: Record<string, unknown>,
    source = 'mcp-agent'
  ): McpQueuedAction | null {
    const rawType = typeof action?.type === 'string' ? action.type.trim() : '';
    if (!this.allowedActionTypes.has(rawType)) {
      return null;
    }
    return this.dispatch(roomId, { ...action, type: rawType }, source);
  }

  /** Hands one agent tool call to the studio tab; its result comes back through ackCommands. */
  enqueueToolCall(roomId: string, tool: string, args: Record<string, unknown>, source: string): McpQueuedAction {
    // For edits the cursor and history show the first action instead of the tool's name.
    const first = Array.isArray(args.actions) ? (args.actions[0] as Record<string, unknown> | undefined) : undefined;
    const time = Array.isArray(args.times) ? args.times[0] : undefined;
    return this.dispatch(roomId, first ?? { type: tool, timeSec: time }, source, { tool, args });
  }

  private dispatch(
    roomId: string,
    action: Record<string, unknown>,
    source: string,
    call?: { tool: string; args: Record<string, unknown> }
  ): McpQueuedAction {
    const rawType = String(action.type);
    const room = this.getRoom(roomId);
    const safeSource = String(source || 'mcp-agent').slice(0, 48);
    const item: McpQueuedAction = {
      id: `mcp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      createdAt: Date.now(),
      source: safeSource,
      action,
      ...call,
    };
    const tabId = this.targetTab(room);
    this.recordHistory(room, {
      id: item.id,
      createdAt: item.createdAt,
      updatedAt: item.createdAt,
      source: safeSource,
      actionType: rawType,
      status: tabId ? 'dispatched' : 'queued',
      ...(tabId ? { tabId } : {}),
    });

    if (tabId) {
      const { timeSec, clipId } = this.inferCursorTime(room, item.action);
      room.latestAgentCursor = {
        visible: true,
        actor: safeSource.replace(/^mcp-tool:/, 'MCP · ').replace(/^mcp-/, 'MCP · '),
        label: rawType,
        timeSec,
        clipId,
        updatedAt: Date.now(),
      };
      this.send(room, 'cursor', room.latestAgentCursor);
      this.send(room, 'command', item);
    } else {
      room.actionQueue.push(item);
      if (room.actionQueue.length > 100) {
        room.actionQueue.splice(0, room.actionQueue.length - 100);
      }
    }
    return item;
  }

  /** True while a studio tab listens on SSE, or polled us a moment ago where SSE is blocked. */
  isStudioOnline(roomId: string): boolean {
    const room = this.getRoom(roomId);
    return room.tabs.size > 0 || Date.now() - room.lastSyncAt < 15_000;
  }

  /** Resolves with the result, or with "running" when it takes longer than `timeoutMs`. */
  waitForAck(roomId: string, id: string, timeoutMs: number): Promise<McpAckResult> {
    const room = this.getRoom(roomId);
    const done = room.results.get(id);
    if (done) return Promise.resolve(done);
    return new Promise((resolve) => {
      const waiters = room.pendingAcks.get(id) ?? new Set();
      room.pendingAcks.set(id, waiters);
      const settle = (ack: McpAckResult) => {
        clearTimeout(timer);
        waiters.delete(settle);
        if (waiters.size === 0) room.pendingAcks.delete(id);
        resolve(ack);
      };
      const timer = setTimeout(() => {
        // Never picked up: take it back, so it cannot surprise the user when a tab opens later.
        const at = room.actionQueue.findIndex((q) => q.id === id);
        if (at < 0) {
          settle({ status: 'running' });
          return;
        }
        room.actionQueue.splice(at, 1);
        this.ackCommands(roomId, [id], 'error', 'The studio tab did not pick up this command, so it was cancelled.');
      }, timeoutMs);
      waiters.add(settle);
    });
  }

  ackCommands(
    roomId: string,
    ids: string[],
    status: McpCommandOutcome,
    detail?: string,
    result?: unknown
  ): void {
    const room = this.getRoom(roomId);
    const safeDetail = String(detail || '').slice(0, 200) || undefined;
    for (const id of ids.slice(0, 50)) {
      const rec = room.commandHistory.find((h) => h.id === id);
      // Unknown ids are not stored: only commands this room sent can have a result.
      if (!rec) continue;
      rec.status = status;
      rec.detail = safeDetail;
      rec.updatedAt = Date.now();
      const ack: McpAckResult = { status, detail: safeDetail, result };
      room.results.set(id, ack);
      if (room.results.size > 20) room.results.delete(room.results.keys().next().value!);
      for (const settle of [...(room.pendingAcks.get(id) ?? [])]) settle(ack);
    }
  }

  drainQueue(roomId: string): McpQueuedAction[] {
    const room = this.getRoom(roomId);
    const pending = room.actionQueue.splice(0, room.actionQueue.length);
    for (const item of pending) {
      const rec = room.commandHistory.find((h) => h.id === item.id);
      if (rec) {
        rec.status = 'dispatched';
        rec.updatedAt = Date.now();
      }
    }
    return pending;
  }

  /** `idleMs`: how long ago the user last touched the tab that sends this. */
  updateSnapshot(roomId: string, snapshot: Record<string, unknown>, tabId?: string, idleMs = 0): void {
    const room = this.getRoom(roomId);
    room.lastSyncAt = Date.now();
    if (tabId && room.tabs.has(tabId)) {
      room.tabActivity.set(tabId, Date.now() - Math.max(0, idleMs));
      // Another tab's project must not pass for the one commands go to.
      if (this.targetTab(room) !== tabId) return;
    }
    room.latestTimelineSnapshot = {
      ...snapshot,
      updatedAt: Date.now(),
    };
  }

  updateCursor(roomId: string, cursor: McpAgentCursor): McpAgentCursor {
    const room = this.getRoom(roomId);
    room.latestAgentCursor = cursor;
    this.send(room, 'cursor', cursor);
    return cursor;
  }

  getStatus(roomId: string) {
    const room = this.getRoom(roomId);
    const updatedAt =
      typeof room.latestTimelineSnapshot.updatedAt === 'number'
        ? room.latestTimelineSnapshot.updatedAt
        : null;
    return {
      roomId: room.roomId,
      connected: room.tabs.size > 0,
      clientCount: room.tabs.size,
      queuedCount: room.actionQueue.length,
      hasSnapshot:
        Array.isArray(room.latestTimelineSnapshot.clips) &&
        room.latestTimelineSnapshot.clips.length > 0,
      lastSnapshotAt: updatedAt,
      cursor: room.latestAgentCursor,
    };
  }
}
