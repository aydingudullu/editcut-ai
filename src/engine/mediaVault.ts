import { resolveIdbName } from './legacyIdb';
import type { MediaAsset, ProjectState } from '../types/studio';

const VAULT_DB_NAME = 'clipcut_media_vault_v1';
const LEGACY_VAULT_DB_NAME = 'editroom_media_vault_v1';
const VAULT_DB_VERSION = 1;
const BLOB_STORE = 'media_blobs';
const AUTOSAVE_STORE = 'autosave_snapshots';
const AUTOSAVE_KEY = 'latest_recovery';
const OPFS_DIR_NAME = 'clipcut_media_vault';

export interface VaultMediaMeta {
  assetId: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  savedAt: number;
}

interface StoredBlobRecord extends VaultMediaMeta {
  blob: Blob;
}

export interface AutosaveRecord {
  key: string;
  savedAt: number;
  project: ProjectState;
  assetManifest: Array<{
    id: string;
    name: string;
    type: MediaAsset['type'];
    sizeBytes?: number;
    duration: number;
    width: number;
    height: number;
    thumbnailUrl?: string;
    waveform?: number[];
  }>;
}

function sanitizeOpfsFilename(assetId: string): string {
  return assetId.replace(/[^a-zA-Z0-9._-]/g, '_') + '.bin';
}

async function openVaultDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return null;
  const dbName = await resolveIdbName(VAULT_DB_NAME, LEGACY_VAULT_DB_NAME);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(dbName, VAULT_DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(BLOB_STORE)) {
          db.createObjectStore(BLOB_STORE, { keyPath: 'assetId' });
        }
        if (!db.objectStoreNames.contains(AUTOSAVE_STORE)) {
          db.createObjectStore(AUTOSAVE_STORE, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function getOpfsVaultDir(): Promise<FileSystemDirectoryHandle | null> {
  try {
    if (
      typeof navigator === 'undefined' ||
      !navigator.storage ||
      typeof navigator.storage.getDirectory !== 'function'
    ) {
      return null;
    }
    const root = await navigator.storage.getDirectory();
    return await root.getDirectoryHandle(OPFS_DIR_NAME, { create: true });
  } catch {
    return null;
  }
}

export async function saveMediaToVault(
  assetId: string,
  file: Blob,
  meta?: { name?: string; mimeType?: string }
): Promise<boolean> {
  const name = meta?.name || (file instanceof File ? file.name : assetId);
  const mimeType = meta?.mimeType || file.type || 'application/octet-stream';

  // Prefer OPFS for large video files (avoids IndexedDB serialization limits)
  const dir = await getOpfsVaultDir();
  if (dir) {
    try {
      const fh = await dir.getFileHandle(sanitizeOpfsFilename(assetId), { create: true });
      const writable = await fh.createWritable();
      await writable.write(file);
      await writable.close();

      // Store lightweight metadata record in IndexedDB so we know original name/mime
      const db = await openVaultDb();
      if (db) {
        const tx = db.transaction(BLOB_STORE, 'readwrite');
        tx.objectStore(BLOB_STORE).put({
          assetId,
          name,
          mimeType,
          sizeBytes: file.size,
          savedAt: Date.now(),
          blob: new Blob([], { type: mimeType }), // marker only; payload lives in OPFS
        } satisfies StoredBlobRecord);
        db.close();
      }
      return true;
    } catch {
      // Fall back to IndexedDB below
    }
  }

  // IndexedDB fallback (cap at 250 MB per single blob to avoid quota thrashing)
  if (file.size > 250 * 1024 * 1024) return false;
  const db = await openVaultDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(BLOB_STORE, 'readwrite');
      tx.objectStore(BLOB_STORE).put({
        assetId,
        name,
        mimeType,
        sizeBytes: file.size,
        savedAt: Date.now(),
        blob: file,
      } satisfies StoredBlobRecord);
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
    } catch {
      db.close();
      resolve(false);
    }
  });
}

export async function loadMediaFromVault(assetId: string): Promise<File | null> {
  let metaName = assetId;
  let metaMime = 'application/octet-stream';
  let idbBlob: Blob | null = null;

  const db = await openVaultDb();
  if (db) {
    const rec = await new Promise<StoredBlobRecord | null>((resolve) => {
      try {
        const tx = db.transaction(BLOB_STORE, 'readonly');
        const req = tx.objectStore(BLOB_STORE).get(assetId);
        req.onsuccess = () => resolve((req.result as StoredBlobRecord | undefined) ?? null);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    db.close();
    if (rec) {
      metaName = rec.name || assetId;
      metaMime = rec.mimeType || 'application/octet-stream';
      if (rec.blob && rec.blob.size > 0) {
        idbBlob = rec.blob;
      }
    }
  }

  // Try OPFS first
  const dir = await getOpfsVaultDir();
  if (dir) {
    try {
      const fh = await dir.getFileHandle(sanitizeOpfsFilename(assetId));
      const f = await fh.getFile();
      if (f.size > 0) {
        return new File([f], metaName, { type: metaMime || f.type });
      }
    } catch {
      // Not present in OPFS
    }
  }

  if (idbBlob && idbBlob.size > 0) {
    return new File([idbBlob], metaName, { type: metaMime || idbBlob.type });
  }
  return null;
}

export async function deleteMediaFromVault(assetId: string): Promise<void> {
  const dir = await getOpfsVaultDir();
  if (dir) {
    try {
      await dir.removeEntry(sanitizeOpfsFilename(assetId));
    } catch {
      // Ignore if absent
    }
  }
  const db = await openVaultDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(BLOB_STORE, 'readwrite');
      tx.objectStore(BLOB_STORE).delete(assetId);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

function normalizeFileMatchName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/\.[^.]+$/, '');
}

export interface RelinkCandidate {
  id: string;
  name: string;
  sizeBytes?: number;
}

/**
 * Matches user-selected local files against missing media assets.
 * Priority:
 *  1) Exact filename + exact byte size
 *  2) Case-insensitive exact filename
 *  3) Normalized basename without extension (only when unambiguous)
 */
export function matchFilesToMissingAssets<T extends { name: string; size: number }>(
  missingAssets: RelinkCandidate[],
  candidateFiles: T[]
): Map<string, T> {
  const matched = new Map<string, T>();
  const usedFiles = new Set<T>();

  // Pass 1: exact name (case-insensitive) + exact size
  for (const asset of missingAssets) {
    if (matched.has(asset.id) || !asset.sizeBytes) continue;
    const hit = candidateFiles.find(
      (f) =>
        !usedFiles.has(f) &&
        f.name.trim().toLowerCase() === asset.name.trim().toLowerCase() &&
        f.size === asset.sizeBytes
    );
    if (hit) {
      matched.set(asset.id, hit);
      usedFiles.add(hit);
    }
  }

  // Pass 2: exact filename (case-insensitive)
  for (const asset of missingAssets) {
    if (matched.has(asset.id)) continue;
    const hit = candidateFiles.find(
      (f) => !usedFiles.has(f) && f.name.trim().toLowerCase() === asset.name.trim().toLowerCase()
    );
    if (hit) {
      matched.set(asset.id, hit);
      usedFiles.add(hit);
    }
  }

  // Pass 3: normalized stem (ignoring extension/casing)
  for (const asset of missingAssets) {
    if (matched.has(asset.id)) continue;
    const targetStem = normalizeFileMatchName(asset.name);
    if (!targetStem) continue;
    const stemMatches = candidateFiles.filter(
      (f) => !usedFiles.has(f) && normalizeFileMatchName(f.name) === targetStem
    );
    if (stemMatches.length === 1) {
      matched.set(asset.id, stemMatches[0]);
      usedFiles.add(stemMatches[0]);
    }
  }

  return matched;
}

/**
 * Strips heavy, regenerable/derived blobs (raw high-density focal tracks and
 * base64 face thumbnail arrays) before pushing into Undo/Redo history stacks.
 * Cuts RAM usage per snapshot dramatically while preserving every user edit.
 */
export function stripHeavyDerivedFieldsForHistory(project: ProjectState): ProjectState {
  const hasRawTrack = Boolean(
    project.cropFrame?.rawFocalTrack && project.cropFrame.rawFocalTrack.length > 0
  );
  const hasHeavyFaceIndex = Boolean(
    project.faceIndex &&
      (project.faceIndex.samples.length > 0 ||
        project.faceIndex.people.some((p) => Boolean(p.thumbnail)))
  );
  if (!hasRawTrack && !hasHeavyFaceIndex) return project;

  return {
    ...project,
    cropFrame: hasRawTrack
      ? {
          ...project.cropFrame,
          rawFocalTrack: undefined,
        }
      : project.cropFrame,
    faceIndex:
      hasHeavyFaceIndex && project.faceIndex
        ? {
            ...project.faceIndex,
            samples: [],
            people: project.faceIndex.people.map((p) => ({
              ...p,
              thumbnail: undefined,
            })),
          }
        : project.faceIndex,
  };
}

/**
 * Re-attaches heavy derived fields from the current live project onto a snapshot
 * popped from Undo/Redo when those derived tracks are still missing on the popped state.
 */
export function restoreHeavyDerivedFields(
  restored: ProjectState,
  liveDonor: ProjectState
): ProjectState {
  let next = restored;

  if (
    !restored.cropFrame?.rawFocalTrack?.length &&
    liveDonor.cropFrame?.rawFocalTrack?.length &&
    restored.cropFrame?.focalTrack?.length
  ) {
    next = {
      ...next,
      cropFrame: {
        ...next.cropFrame,
        rawFocalTrack: liveDonor.cropFrame.rawFocalTrack,
      },
    };
  }

  if (restored.faceIndex && liveDonor.faceIndex) {
    const thumbById = new Map(
      liveDonor.faceIndex.people
        .filter((p) => Boolean(p.thumbnail))
        .map((p) => [p.id, p.thumbnail])
    );
    const shouldRestoreSamples =
      restored.faceIndex.samples.length === 0 && liveDonor.faceIndex.samples.length > 0;
    if (thumbById.size > 0 || shouldRestoreSamples) {
      next = {
        ...next,
        faceIndex: {
          ...restored.faceIndex,
          samples: shouldRestoreSamples ? liveDonor.faceIndex.samples : restored.faceIndex.samples,
          people: restored.faceIndex.people.map((p) =>
            p.thumbnail ? p : { ...p, thumbnail: thumbById.get(p.id) }
          ),
        },
      };
    }
  }

  return next;
}

export async function saveAutosaveSnapshot(
  project: ProjectState,
  assets: MediaAsset[]
): Promise<boolean> {
  const db = await openVaultDb();
  if (!db) return false;
  const lightweightProject = stripHeavyDerivedFieldsForHistory(project);
  const record: AutosaveRecord = {
    key: AUTOSAVE_KEY,
    savedAt: Date.now(),
    project: lightweightProject,
    assetManifest: assets.map((a) => ({
      id: a.id,
      name: a.name,
      type: a.type,
      sizeBytes: a.sizeBytes,
      duration: a.duration,
      width: a.width,
      height: a.height,
      thumbnailUrl: a.thumbnailUrl,
      waveform: a.waveform?.slice(0, 96),
    })),
  };

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(AUTOSAVE_STORE, 'readwrite');
      tx.objectStore(AUTOSAVE_STORE).put(record);
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
    } catch {
      db.close();
      resolve(false);
    }
  });
}

export async function loadAutosaveSnapshot(): Promise<AutosaveRecord | null> {
  const db = await openVaultDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(AUTOSAVE_STORE, 'readonly');
      const req = tx.objectStore(AUTOSAVE_STORE).get(AUTOSAVE_KEY);
      req.onsuccess = () => {
        db.close();
        resolve((req.result as AutosaveRecord | undefined) ?? null);
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

export async function clearAutosaveSnapshot(): Promise<void> {
  const db = await openVaultDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(AUTOSAVE_STORE, 'readwrite');
      tx.objectStore(AUTOSAVE_STORE).delete(AUTOSAVE_KEY);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}
