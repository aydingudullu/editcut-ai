// Deleted media stays here until the project closes, so undo can bring it back
// with its file. The stored copy is only removed at the next start: a file read
// from the vault stops working once the vault entry is gone.
import type { MediaAsset, ProjectState } from '../types/studio';
import { deleteMediaFromVault } from '../engine/mediaVault';

const PURGE_KEY = 'clipcut_deleted_media';

export interface TrashedMedia {
  asset: MediaAsset;
  /** Place in the media list. */
  index: number;
  mediaEl?: HTMLVideoElement | HTMLImageElement;
  audioEl?: HTMLAudioElement;
  /** `updatedAt` of the project it was deleted from; undo goes back to exactly that one. */
  deletedFrom: number;
}

function readPurgeList(): string[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(PURGE_KEY) ?? '[]');
    return Array.isArray(list) ? list.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

function writePurgeList(ids: string[]): void {
  try {
    localStorage.setItem(PURGE_KEY, JSON.stringify(ids));
  } catch {
    // Storage is full or blocked: the stored copies stay until deleted again.
  }
}

/** Removes the stored copies of media deleted in an earlier session. */
export async function purgeTrashedMedia(): Promise<void> {
  const ids = readPurgeList();
  if (ids.length === 0) return;
  writePurgeList([]);
  for (const id of ids) await deleteMediaFromVault(id);
}

export class MediaTrash {
  private entries = new Map<string, TrashedMedia>();

  put(entry: TrashedMedia): void {
    this.entries.set(entry.asset.id, entry);
    writePurgeList([...new Set([...readPurgeList(), entry.asset.id])]);
  }

  /** Takes out what this project needs: media its clips use, or that was still there at that point. */
  takeNeeded(project: Pick<ProjectState, 'clips' | 'updatedAt'>): TrashedMedia[] {
    if (this.entries.size === 0) return [];
    const used = new Set(project.clips.map((c) => c.assetId));
    const back = [...this.entries.values()].filter(
      (e) => used.has(e.asset.id) || e.deletedFrom === project.updatedAt
    );
    if (back.length === 0) return [];
    const ids = new Set(back.map((e) => e.asset.id));
    for (const id of ids) this.entries.delete(id);
    writePurgeList(readPurgeList().filter((id) => !ids.has(id)));
    return back;
  }

  /** Lets go of everything; undo can no longer reach it. */
  empty(): void {
    for (const { asset, mediaEl, audioEl } of this.entries.values()) {
      if (mediaEl instanceof HTMLVideoElement) mediaEl.src = '';
      if (audioEl) audioEl.src = '';
      if (asset.url.startsWith('blob:')) URL.revokeObjectURL(asset.url);
    }
    this.entries.clear();
  }
}
