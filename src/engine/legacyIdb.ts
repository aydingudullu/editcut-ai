// The browser databases were renamed from "editroom_*" to "clipcut_*". IndexedDB cannot rename a
// database, so a browser that already holds data under the old name keeps using that database;
// a fresh browser starts under the new name. Nothing is copied or deleted.

const cache = new Map<string, Promise<string>>();

export function resolveIdbName(current: string, legacy: string): Promise<string> {
  const key = `${current}\u0000${legacy}`;
  let pending = cache.get(key);
  if (!pending) {
    pending = pickName(current, legacy);
    cache.set(key, pending);
  }
  return pending;
}

async function pickName(current: string, legacy: string): Promise<string> {
  try {
    if (typeof indexedDB === 'undefined' || typeof indexedDB.databases !== 'function') return current;
    const names = new Set((await indexedDB.databases()).map((d) => d.name));
    if (!names.has(current) && names.has(legacy)) return legacy;
  } catch {
    // databases() can be blocked in private windows; fall back to the new name.
  }
  return current;
}

/** Test hook. */
export function __resetIdbNameCache(): void {
  cache.clear();
}
