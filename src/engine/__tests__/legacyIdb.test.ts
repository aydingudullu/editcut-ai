import { afterEach, describe, expect, it, vi } from 'vitest';
import { __resetIdbNameCache, resolveIdbName } from '../legacyIdb';

function stubDatabases(names: string[]) {
  vi.stubGlobal('indexedDB', { databases: async () => names.map((name) => ({ name, version: 1 })) });
}

describe('resolveIdbName', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    __resetIdbNameCache();
  });

  it('keeps using the old database when only that one holds data', async () => {
    stubDatabases(['editroom_harfiyen_local_db']);
    expect(await resolveIdbName('clipcut_local_db', 'editroom_harfiyen_local_db')).toBe('editroom_harfiyen_local_db');
  });

  it('uses the new name on a fresh browser or once the new database exists', async () => {
    stubDatabases([]);
    expect(await resolveIdbName('clipcut_local_db', 'editroom_harfiyen_local_db')).toBe('clipcut_local_db');
    __resetIdbNameCache();
    stubDatabases(['clipcut_local_db', 'editroom_harfiyen_local_db']);
    expect(await resolveIdbName('clipcut_local_db', 'editroom_harfiyen_local_db')).toBe('clipcut_local_db');
  });

  it('falls back to the new name when the browser cannot list databases', async () => {
    vi.stubGlobal('indexedDB', {});
    expect(await resolveIdbName('clipcut_media_vault_v1', 'editroom_media_vault_v1')).toBe('clipcut_media_vault_v1');
  });
});
