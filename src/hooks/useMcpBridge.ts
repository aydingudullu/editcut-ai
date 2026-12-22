import { useCallback, useEffect, useRef, useState } from 'react';
import type { AgentCursorState } from '../types/agentCursor';
import type { MediaAsset, ProjectState } from '../types/studio';

export interface McpTokenItem {
  id: number;
  label: string;
  prefix: string;
  createdAt: number;
  lastUsedAt: number | null;
}

export interface CreatedMcpTokenItem extends McpTokenItem {
  token: string;
}

export interface McpItem {
  id?: string;
  source: string;
  action: Record<string, unknown>;
  tool?: string;
  args?: Record<string, unknown>;
}

export interface UseMcpBridgeOptions {
  projectRef: React.RefObject<ProjectState>;
  currentTimeRef: React.RefObject<number>;
  isPlayingRef: React.RefObject<boolean>;
  totalDuration: number;
  assets: MediaAsset[];
  /** Runs one command and reports its result. Read through a ref: every command gets the latest render's version. */
  executeMcpItemRef: React.RefObject<(item: McpItem) => Promise<void>>;
  showExternalAgentCursor: (cursor: AgentCursorState | null) => void;
  agentCursorTimerRef: React.RefObject<ReturnType<typeof setTimeout> | null>;
}

/**
 * Manages the per-user isolated MCP live bridge:
 *  - Real-time SSE command & agent cursor stream (/api/mcp/events)
 *  - Periodic live timeline snapshot sync (/api/mcp/timeline/sync) + polling fallback
 *  - Personal MCP access token lifecycle (/api/mcp/tokens)
 */
export function useMcpBridge({
  projectRef,
  currentTimeRef,
  isPlayingRef,
  totalDuration,
  assets,
  executeMcpItemRef,
  showExternalAgentCursor,
  agentCursorTimerRef,
}: UseMcpBridgeOptions) {
  const [mcpConnected, setMcpConnected] = useState(false);
  const [mcpRoomId, setMcpRoomId] = useState<string | null>(null);
  const [mcpTokens, setMcpTokens] = useState<McpTokenItem[]>([]);
  const [latestCreatedToken, setLatestCreatedToken] = useState<string | null>(null);
  const [isLoadingTokens, setIsLoadingTokens] = useState(false);
  const [tokenError, setTokenError] = useState<string | null>(null);

  const refreshMcpTokens = useCallback(async () => {
    setIsLoadingTokens(true);
    setTokenError(null);
    try {
      const resp = await fetch('/api/mcp/tokens', { cache: 'no-store' });
      if (!resp.ok) {
        if (resp.status !== 401) {
          const data = (await resp.json().catch(() => ({}))) as { error?: string };
          setTokenError(data.error || `HTTP ${resp.status}`);
        }
        return;
      }
      const data = (await resp.json()) as { roomId?: string; tokens?: McpTokenItem[] };
      if (data.roomId) setMcpRoomId(data.roomId);
      setMcpTokens(Array.isArray(data.tokens) ? data.tokens : []);
    } catch {
      // ignore transient network errors
    } finally {
      setIsLoadingTokens(false);
    }
  }, []);

  const createMcpToken = useCallback(async (label: string): Promise<CreatedMcpTokenItem | null> => {
    setTokenError(null);
    try {
      const resp = await fetch('/api/mcp/tokens', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ label }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        token?: CreatedMcpTokenItem;
        error?: string;
      };
      if (!resp.ok || !data.token) {
        setTokenError(data.error || `HTTP ${resp.status}`);
        return null;
      }
      setLatestCreatedToken(data.token.token);
      setMcpTokens((prev) => [
        {
          id: data.token!.id,
          label: data.token!.label,
          prefix: data.token!.prefix,
          createdAt: data.token!.createdAt,
          lastUsedAt: data.token!.lastUsedAt,
        },
        ...prev,
      ]);
      return data.token;
    } catch {
      setTokenError('MCP anahtarı oluşturulamadı.');
      return null;
    }
  }, []);

  const revokeMcpToken = useCallback(async (tokenId: number): Promise<boolean> => {
    setTokenError(null);
    try {
      const resp = await fetch(`/api/mcp/tokens/${tokenId}`, { method: 'DELETE' });
      if (!resp.ok) {
        const data = (await resp.json().catch(() => ({}))) as { error?: string };
        setTokenError(data.error || `HTTP ${resp.status}`);
        return false;
      }
      setMcpTokens((prev) => prev.filter((t) => t.id !== tokenId));
      return true;
    } catch {
      setTokenError('MCP anahtarı iptal edilemedi.');
      return false;
    }
  }, []);

  // One id per page load: the server sends commands to a single tab, the one the user touched last.
  const [tabId] = useState(() => `tab_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`);
  const lastActiveRef = useRef(Date.now());
  const syncSnapshotRef = useRef<() => Promise<void>>(async () => {});
  const queueRef = useRef<Promise<void>>(Promise.resolve());
  // Commands run strictly one after another: "transcribe, then translate" needs the transcript first.
  const enqueue = useCallback(
    (items: McpItem[]) => {
      for (const item of items) {
        queueRef.current = queueRef.current
          .then(() => executeMcpItemRef.current(item))
          .then(() => syncSnapshotRef.current())
          .catch(() => {
            // executeMcpItem reports its own errors; a failed sync is retried by the timer
          });
      }
    },
    [executeMcpItemRef]
  );

  // Real-time SSE channel for instant MCP commands & live external AI cursor updates
  useEffect(() => {
    if (typeof EventSource === 'undefined') return;
    const es = new EventSource(`/api/mcp/events?tab=${tabId}`);
    es.addEventListener('connected', (ev) => {
      setMcpConnected(true);
      try {
        const data = JSON.parse((ev as MessageEvent<string>).data) as { roomId?: string };
        if (data?.roomId) setMcpRoomId(data.roomId);
      } catch {
        // ignore
      }
    });
    es.onopen = () => setMcpConnected(true);
    es.onerror = () => setMcpConnected(false);
    es.addEventListener('cursor', (ev) => {
      try {
        const data = JSON.parse((ev as MessageEvent<string>).data) as AgentCursorState;
        showExternalAgentCursor(data?.visible ? data : null);
      } catch {
        // ignore malformed cursor event
      }
    });
    es.addEventListener('command', (ev) => {
      try {
        const item = JSON.parse((ev as MessageEvent<string>).data) as McpItem;
        if (item && item.action) enqueue([item]);
      } catch {
        // ignore malformed command event
      }
    });
    return () => {
      es.close();
      setMcpConnected(false);
      if (agentCursorTimerRef.current) {
        clearTimeout(agentCursorTimerRef.current);
      }
    };
  }, [agentCursorTimerRef, enqueue, showExternalAgentCursor, tabId]);

  useEffect(() => {
    const touch = () => {
      lastActiveRef.current = Date.now();
    };
    const onFocus = () => {
      touch();
      // Tell the server at once, so the next command already lands in this tab.
      syncSnapshotRef.current().catch(() => {});
    };
    window.addEventListener('focus', onFocus);
    window.addEventListener('pointerdown', touch);
    window.addEventListener('keydown', touch);
    return () => {
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('pointerdown', touch);
      window.removeEventListener('keydown', touch);
    };
  }, []);

  // Sync live snapshot to server every 2.5s (and poll pending queue as fallback when SSE is down)
  useEffect(() => {
    syncSnapshotRef.current = async () => {
      const proj = projectRef.current;
      await fetch('/api/mcp/timeline/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tabId,
          idleMs: Date.now() - lastActiveRef.current,
          projectName: proj.name,
          aspectRatio: proj.aspectRatio,
          fitMode: proj.cropFrame.fitMode,
          playhead: Number(currentTimeRef.current.toFixed(2)),
          duration: Number(totalDuration.toFixed(2)),
          bpm: proj.detectedBpm,
          inOut: proj.inOut,
          markersCount: proj.markers.length,
          markers: proj.markers.slice(0, 60).map((m) => ({
            id: m.id,
            time: m.time,
            endTime: m.endTime,
            label: m.label,
            kind: m.kind,
          })),
          tracks: proj.tracks.map((tr) => ({
            id: tr.id,
            name: tr.name,
            type: tr.type,
            muted: tr.muted,
            locked: tr.locked,
          })),
          assets: assets.slice(0, 40).map((a) => ({
            id: a.id,
            name: a.name,
            type: a.type,
            duration: Number((a.duration || 0).toFixed(2)),
          })),
          clips: proj.clips.map((c) => ({
            id: c.id,
            name: c.name,
            type: c.type,
            trackId: c.trackId,
            startTime: Number(c.startTime.toFixed(2)),
            duration: Number(c.duration.toFixed(2)),
            sourceOffset: Number(c.sourceOffset.toFixed(2)),
            lut: c.color.lut,
            speed: c.speed,
            volume: c.volume,
            audioMuted: !!c.audioMuted,
            videoEffect: c.videoEffect || 'none',
            transitionIn: c.transitionIn,
            transitionOut: c.transitionOut,
          })),
          captionsCount: proj.captions.length,
          captionStyle: proj.captionStyle.presetId,
          targetLufs: proj.targetLufs,
        }),
      });
    };
    const timer = setInterval(async () => {
      if (isPlayingRef.current) return;
      try {
        await syncSnapshotRef.current();

        if (!mcpConnected) {
          const pollRes = await fetch('/api/mcp/timeline');
          if (pollRes.ok) {
            const data = (await pollRes.json()) as {
              pendingActions?: McpItem[];
            };
            if (Array.isArray(data.pendingActions) && data.pendingActions.length > 0) {
              enqueue(data.pendingActions);
            }
          }
        }
      } catch {
        // silent background sync
      }
    }, 2500);
    return () => clearInterval(timer);
  }, [assets, currentTimeRef, enqueue, tabId, isPlayingRef, mcpConnected, projectRef, totalDuration]);

  return {
    mcpConnected,
    mcpRoomId,
    mcpTokens,
    latestCreatedToken,
    isLoadingTokens,
    tokenError,
    refreshMcpTokens,
    createMcpToken,
    revokeMcpToken,
    clearLatestCreatedToken: () => setLatestCreatedToken(null),
  };
}
