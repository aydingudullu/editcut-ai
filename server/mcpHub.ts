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
  action: Record<string, unknown>;
}

export interface McpCommandRecord {
  id: string;
  createdAt: number;
  updatedAt: number;
  source: string;
  actionType: string;
  status: 'queued' | 'dispatched' | 'applied' | 'error';
  detail?: string;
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
  status: 'applied' | 'error' | 'timeout';
  detail?: string;
  result?: unknown;
}

export interface McpRoom {
  roomId: string;
  latestTimelineSnapshot: Record<string, unknown>;
  actionQueue: McpQueuedAction[];
  commandHistory: McpCommandRecord[];
  sseClients: Set<express.Response>;
  pendingAcks: Map<
    string,
    {
      resolve: (ack: { status: 'applied' | 'error'; detail?: string; result?: unknown }) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >;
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
        sseClients: new Set(),
        pendingAcks: new Map(),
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
        room.sseClients.size === 0 &&
        room.pendingAcks.size === 0 &&
        now - room.lastActivityAt > idleMs
      ) {
        this.rooms.delete(id);
      }
    }
  }

  broadcast(room: McpRoom, event: string, data: unknown): void {
    if (room.sseClients.size === 0) return;
    const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const client of room.sseClients) {
      try {
        client.write(payload);
      } catch {
        room.sseClients.delete(client);
      }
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
    const room = this.getRoom(roomId);
    const safeSource = String(source || 'mcp-agent').slice(0, 48);
    const item: McpQueuedAction = {
      id: `mcp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      createdAt: Date.now(),
      source: safeSource,
      action: { ...action, type: rawType },
    };
    this.recordHistory(room, {
      id: item.id,
      createdAt: item.createdAt,
      updatedAt: item.createdAt,
      source: safeSource,
      actionType: rawType,
      status: room.sseClients.size > 0 ? 'dispatched' : 'queued',
    });

    if (room.sseClients.size > 0) {
      const { timeSec, clipId } = this.inferCursorTime(room, item.action);
      room.latestAgentCursor = {
        visible: true,
        actor: safeSource.replace(/^mcp-tool:/, 'MCP · ').replace(/^mcp-/, 'MCP · '),
        label: rawType,
        timeSec,
        clipId,
        updatedAt: Date.now(),
      };
      this.broadcast(room, 'cursor', room.latestAgentCursor);
      this.broadcast(room, 'command', item);
    } else {
      room.actionQueue.push(item);
      if (room.actionQueue.length > 100) {
        room.actionQueue.splice(0, room.actionQueue.length - 100);
      }
    }
    return item;
  }

  waitForAck(roomId: string, id: string, timeoutMs = 12_000): Promise<McpAckResult> {
    const room = this.getRoom(roomId);
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        room.pendingAcks.delete(id);
        resolve({ status: 'timeout', detail: 'Studio tab did not respond in time.' });
      }, timeoutMs);
      room.pendingAcks.set(id, { resolve, timer });
    });
  }

  ackCommands(
    roomId: string,
    ids: string[],
    status: 'applied' | 'error',
    detail?: string,
    result?: unknown
  ): void {
    const room = this.getRoom(roomId);
    const safeStatus = status === 'error' ? 'error' : 'applied';
    const safeDetail = String(detail || '').slice(0, 200);
    for (const id of ids.slice(0, 50)) {
      const rec = room.commandHistory.find((h) => h.id === id);
      if (rec) {
        rec.status = safeStatus;
        rec.detail = safeDetail || undefined;
        rec.updatedAt = Date.now();
      }
      const waiter = room.pendingAcks.get(id);
      if (waiter) {
        clearTimeout(waiter.timer);
        room.pendingAcks.delete(id);
        waiter.resolve({ status: safeStatus, detail: safeDetail || undefined, result });
      }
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

  updateSnapshot(roomId: string, snapshot: Record<string, unknown>): void {
    const room = this.getRoom(roomId);
    room.latestTimelineSnapshot = {
      ...snapshot,
      updatedAt: Date.now(),
    };
  }

  updateCursor(roomId: string, cursor: McpAgentCursor): McpAgentCursor {
    const room = this.getRoom(roomId);
    room.latestAgentCursor = cursor;
    this.broadcast(room, 'cursor', cursor);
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
      connected: room.sseClients.size > 0,
      clientCount: room.sseClients.size,
      queuedCount: room.actionQueue.length,
      hasSnapshot:
        Array.isArray(room.latestTimelineSnapshot.clips) &&
        room.latestTimelineSnapshot.clips.length > 0,
      lastSnapshotAt: updatedAt,
      cursor: room.latestAgentCursor,
    };
  }
}
