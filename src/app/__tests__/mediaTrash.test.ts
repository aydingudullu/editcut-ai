// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MediaAsset, TimelineClip } from '../../types/studio';

const deleted: string[] = [];
vi.mock('../../engine/mediaVault', () => ({ deleteMediaFromVault: async (id: string) => void deleted.push(id) }));
import { MediaTrash, purgeTrashedMedia } from '../mediaTrash';

const asset = (id: string) => ({ id, name: id, url: '' }) as MediaAsset;
const uses = (...ids: string[]) => ids.map((assetId) => ({ assetId }) as TimelineClip);

describe('deleted media', () => {
  beforeEach(() => {
    deleted.length = 0;
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    });
  });

  it('comes back with the clips, or with the project state it was deleted from', () => {
    const trash = new MediaTrash();
    trash.put({ asset: asset('used'), index: 0, deletedFrom: 1 });
    trash.put({ asset: asset('unused'), index: 1, deletedFrom: 2 });
    expect(trash.takeNeeded({ clips: [], updatedAt: 3 })).toEqual([]);
    expect(trash.takeNeeded({ clips: [], updatedAt: 2 }).map((e) => e.asset.id)).toEqual(['unused']);
    expect(trash.takeNeeded({ clips: uses('used'), updatedAt: 9 }).map((e) => e.asset.id)).toEqual(['used']);
  });

  it('removes the stored file at the next start only if it was not brought back', async () => {
    const trash = new MediaTrash();
    trash.put({ asset: asset('gone'), index: 0, deletedFrom: 1 });
    trash.put({ asset: asset('back'), index: 1, deletedFrom: 1 });
    trash.takeNeeded({ clips: uses('back'), updatedAt: 5 });
    expect(deleted).toEqual([]);
    await purgeTrashedMedia();
    await purgeTrashedMedia();
    expect(deleted).toEqual(['gone']);
  });
});
