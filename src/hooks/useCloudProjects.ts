import { useCallback, useEffect, useState } from 'react';
import type { ProjectState } from '../types/studio';

export interface CloudProjectItem {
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

/**
 * Manages cross-device project timeline JSON synchronization with the server's
 * SQLite database (`/api/projects`). Media files remain local and re-link cleanly.
 */
export function useCloudProjects() {
  const [cloudProjects, setCloudProjects] = useState<CloudProjectItem[]>([]);
  const [isLoadingCloud, setIsLoadingCloud] = useState(false);
  const [isSyncingCloud, setIsSyncingCloud] = useState(false);
  const [cloudError, setCloudError] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);

  const refreshCloudProjects = useCallback(async () => {
    setIsLoadingCloud(true);
    setCloudError(null);
    try {
      const resp = await fetch('/api/projects', { cache: 'no-store' });
      if (!resp.ok) {
        if (resp.status !== 401) {
          const data = (await resp.json().catch(() => ({}))) as { error?: string };
          setCloudError(data.error || `HTTP ${resp.status}`);
        }
        return;
      }
      const data = (await resp.json()) as { projects?: CloudProjectItem[] };
      setCloudProjects(Array.isArray(data.projects) ? data.projects : []);
    } catch {
      setCloudError('Sunucu projeleri alınamadı.');
    } finally {
      setIsLoadingCloud(false);
    }
  }, []);

  useEffect(() => {
    void refreshCloudProjects();
  }, [refreshCloudProjects]);

  const saveProjectToCloud = useCallback(
    async (project: ProjectState, totalDurationSec: number): Promise<CloudProjectItem | null> => {
      setIsSyncingCloud(true);
      setCloudError(null);
      try {
        // ProjectState stores pure JSON timeline/caption metadata; media files remain local
        const safeId = (project.id || `proj_${Date.now()}`).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
        const resp = await fetch(`/api/projects/${encodeURIComponent(safeId)}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: project.name,
            aspectRatio: project.aspectRatio,
            durationSec: Number(totalDurationSec.toFixed(2)),
            clipCount: project.clips.length,
            captionCount: project.captions.length,
            payload: project,
          }),
        });
        const data = (await resp.json().catch(() => ({}))) as {
          project?: CloudProjectItem;
          error?: string;
        };
        if (!resp.ok || !data.project) {
          setCloudError(data.error || `HTTP ${resp.status}`);
          return null;
        }
        const saved = data.project;
        setLastSyncedAt(saved.updatedAt);
        setCloudProjects((prev) => [saved, ...prev.filter((p) => p.id !== saved.id)]);
        return saved;
      } catch {
        setCloudError('Proje sunucuya senkronize edilemedi.');
        return null;
      } finally {
        setIsSyncingCloud(false);
      }
    },
    []
  );

  const loadProjectFromCloud = useCallback(async (projectId: string): Promise<ProjectState | null> => {
    setCloudError(null);
    try {
      const resp = await fetch(`/api/projects/${encodeURIComponent(projectId)}`, {
        cache: 'no-store',
      });
      const data = (await resp.json().catch(() => ({}))) as {
        project?: { payload?: ProjectState };
        error?: string;
      };
      if (!resp.ok || !data.project?.payload) {
        setCloudError(data.error || `HTTP ${resp.status}`);
        return null;
      }
      return data.project.payload;
    } catch {
      setCloudError('Proje sunucudan yüklenemedi.');
      return null;
    }
  }, []);

  const deleteProjectFromCloud = useCallback(async (projectId: string): Promise<boolean> => {
    setCloudError(null);
    try {
      const resp = await fetch(`/api/projects/${encodeURIComponent(projectId)}`, {
        method: 'DELETE',
      });
      if (!resp.ok) {
        const data = (await resp.json().catch(() => ({}))) as { error?: string };
        setCloudError(data.error || `HTTP ${resp.status}`);
        return false;
      }
      setCloudProjects((prev) => prev.filter((p) => p.id !== projectId));
      return true;
    } catch {
      setCloudError('Proje sunucudan silinemedi.');
      return false;
    }
  }, []);

  return {
    cloudProjects,
    isLoadingCloud,
    isSyncingCloud,
    cloudError,
    lastSyncedAt,
    refreshCloudProjects,
    saveProjectToCloud,
    loadProjectFromCloud,
    deleteProjectFromCloud,
  };
}
