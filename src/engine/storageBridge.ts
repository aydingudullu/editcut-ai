import { resolveIdbName } from './legacyIdb';
import { ProjectState, RuntimeCapabilities, StudioSettings } from '../types/studio';

const DB_NAME = 'clipcut_local_db';
const LEGACY_DB_NAME = 'editroom_harfiyen_local_db';
const STORE_NAME = 'projects';
const SETTINGS_KEY = 'clipcut_settings_v2';
const LEGACY_SETTINGS_KEY = 'editroom_harfiyen_settings_v2';

interface TauriInvokeApi {
  invoke?: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
}

interface TauriEventApi {
  listen?: <T>(
    event: string,
    handler: (event: { payload: T }) => void
  ) => Promise<() => void>;
}

function getTauriInvoke(): TauriInvokeApi['invoke'] | null {
  const w = window as unknown as {
    __TAURI_INTERNALS__?: TauriInvokeApi;
    __TAURI__?: { core?: TauriInvokeApi; event?: TauriEventApi };
  };
  return w.__TAURI__?.core?.invoke ?? w.__TAURI_INTERNALS__?.invoke ?? null;
}

export async function invokeTauriCommand<T>(
  cmd: string,
  args?: Record<string, unknown>
): Promise<T | null> {
  const invoke = getTauriInvoke();
  if (!invoke) return null;
  try {
    return await invoke<T>(cmd, args);
  } catch {
    return null;
  }
}

export async function listenTauriEvent<T>(
  eventName: string,
  handler: (payload: T) => void
): Promise<(() => void) | null> {
  const w = window as unknown as {
    __TAURI__?: { event?: TauriEventApi };
  };
  const listen = w.__TAURI__?.event?.listen;
  if (!listen) return null;
  try {
    return await listen<T>(eventName, (ev) => {
      if (ev && ev.payload !== undefined) {
        handler(ev.payload);
      }
    });
  } catch {
    return null;
  }
}

export function detectRuntimeCapabilities(): RuntimeCapabilities {
  const isTauri = Boolean(getTauriInvoke());
  const nav = navigator as Navigator & {
    gpu?: unknown;
    deviceMemory?: number;
  };
  const win = window as unknown as {
    showOpenFilePicker?: unknown;
    SpeechRecognition?: unknown;
    webkitSpeechRecognition?: unknown;
  };

  return {
    isTauri,
    hasWebGPU: Boolean(nav.gpu),
    hasWebCodecs: typeof VideoEncoder !== 'undefined' && typeof VideoFrame !== 'undefined',
    hasFileSystemAccess: Boolean(win.showOpenFilePicker),
    hasWebSpeech: Boolean(win.SpeechRecognition || win.webkitSpeechRecognition),
    hasMediaRecorder: typeof MediaRecorder !== 'undefined',
    platform: navigator.platform || 'Desktop',
    memoryGb: nav.deviceMemory,
    cpuCores: navigator.hardwareConcurrency || 4,
  };
}

export async function detectWebGpuAdapterInfo(): Promise<{
  available: boolean;
  label: string;
}> {
  const nav = navigator as Navigator & {
    gpu?: {
      requestAdapter?: (opts?: { powerPreference?: string }) => Promise<{
        info?: {
          vendor?: string;
          architecture?: string;
          device?: string;
          description?: string;
        };
        requestAdapterInfo?: () => Promise<{
          vendor?: string;
          architecture?: string;
          device?: string;
          description?: string;
        }>;
      } | null>;
    };
  };

  if (!nav.gpu?.requestAdapter) {
    return { available: false, label: 'WASM (CPU)' };
  }

  try {
    const adapter =
      (await nav.gpu.requestAdapter({ powerPreference: 'high-performance' })) ??
      (await nav.gpu.requestAdapter());
    if (!adapter) {
      return { available: false, label: 'WASM (CPU)' };
    }
    const rawAdapter = adapter as unknown as {
      info?: {
        vendor?: string;
        architecture?: string;
        device?: string;
        description?: string;
      };
      requestAdapterInfo?: () => Promise<{
        vendor?: string;
        architecture?: string;
        device?: string;
        description?: string;
      }>;
    };
    const info =
      rawAdapter.info ??
      (rawAdapter.requestAdapterInfo ? await rawAdapter.requestAdapterInfo() : undefined);
    const parts = [info?.vendor, info?.architecture || info?.description || info?.device]
      .map((s) => (s ?? '').trim())
      .filter((s, idx, arr) => s.length > 0 && arr.indexOf(s) === idx);
    const label = parts.length > 0 ? parts.join(' ') : 'WebGPU GPU';
    return { available: true, label };
  } catch {
    return { available: false, label: 'WASM (CPU)' };
  }
}

const THEME_MIGRATION_KEY = 'clipcut_capcut_light_default_v1';

export function loadStudioSettings(fallback: StudioSettings): StudioSettings {
  try {
    const raw =
      localStorage.getItem(SETTINGS_KEY) ?? localStorage.getItem(LEGACY_SETTINGS_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<StudioSettings>;
    const migrated = localStorage.getItem(THEME_MIGRATION_KEY);
    let resolvedTheme = parsed.theme ?? fallback.theme;
    if (!migrated) {
      resolvedTheme = 'light';
      localStorage.setItem(THEME_MIGRATION_KEY, '1');
    }
    return {
      ...fallback,
      ...parsed,
      theme: resolvedTheme,
      shortcuts: {
        ...fallback.shortcuts,
        ...(parsed.shortcuts ?? {}),
      },
    };
  } catch {
    return fallback;
  }
}

export function saveStudioSettings(settings: StudioSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // ignore storage quota errors
  }
}

async function openProjectDb(): Promise<IDBDatabase> {
  const dbName = await resolveIdbName(DB_NAME, LEGACY_DB_NAME);
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(dbName, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveLocalProject(project: ProjectState): Promise<void> {
  const invoke = getTauriInvoke();
  if (invoke) {
    try {
      await invoke('save_project_json', {
        id: project.id,
        json: JSON.stringify(project, null, 2),
      });
    } catch {
      // Fall through to IndexedDB mirror
    }
  }
  const db = await openProjectDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put({ ...project, updatedAt: Date.now() });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function listLocalProjects(): Promise<ProjectState[]> {
  const db = await openProjectDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).getAll();
    req.onsuccess = () => {
      const rows = (req.result as ProjectState[]).sort((a, b) => b.updatedAt - a.updatedAt);
      resolve(rows);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function deleteLocalProject(id: string): Promise<void> {
  const db = await openProjectDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function pickLocalDirectoryFiles(): Promise<{ folderName: string; files: File[] } | null> {
  const win = window as unknown as {
    showDirectoryPicker?: () => Promise<FileSystemDirectoryHandle & { values: () => AsyncIterable<FileSystemHandle> }>;
  };

  if (win.showDirectoryPicker) {
    try {
      const dirHandle = await win.showDirectoryPicker();
      const files: File[] = [];
      for await (const entry of dirHandle.values()) {
        if (entry.kind === 'file') {
          const fileHandle = entry as FileSystemFileHandle;
          const file = await fileHandle.getFile();
          if (
            file.type.startsWith('video/') ||
            file.type.startsWith('audio/') ||
            file.type.startsWith('image/') ||
            /\.(mp4|mov|webm|mkv|mxf|mp3|wav|m4a|ogg|png|jpg|jpeg|webp)$/i.test(file.name)
          ) {
            files.push(file);
          }
        }
      }
      return { folderName: dirHandle.name, files };
    } catch {
      return null;
    }
  }
  return null;
}

/** `askWhere` false saves straight to the downloads folder: a save dialog needs a recent click. */
export async function saveBlobToDisk(blob: Blob, filename: string, mimeType: string, askWhere = true): Promise<void> {
  const win = window as unknown as {
    showSaveFilePicker?: (opts: {
      suggestedName: string;
      types?: Array<{ description: string; accept: Record<string, string[]> }>;
    }) => Promise<FileSystemFileHandle>;
  };

  if (askWhere && win.showSaveFilePicker && window.self === window.top) {
    try {
      const ext = filename.includes('.') ? `.${filename.split('.').pop()}` : '.bin';
      const handle = await win.showSaveFilePicker({
        suggestedName: filename,
        types: [{ description: filename, accept: { [mimeType]: [ext] } }],
      });
      const writable = await handle.createWritable();
      await writable.write(blob);
      await writable.close();
      return;
    } catch {
      // Fallback to anchor download
    }
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function buildFfmpegExportCommand(project: ProjectState): string {
  const firstVideo = project.clips.find((c) => c.type === 'video' || c.type === 'image');
  const inputName = firstVideo ? `"${firstVideo.name}"` : '"input.mp4"';
  const [w, h] =
    project.aspectRatio === '9:16'
      ? [1080, 1920]
      : project.aspectRatio === '4:5'
        ? [1080, 1350]
        : project.aspectRatio === '1:1'
          ? [1080, 1080]
          : [1920, 1080];

  const brightness = firstVideo ? (firstVideo.color.exposure / 250).toFixed(2) : '0.00';
  const contrast = firstVideo ? (1 + firstVideo.color.contrast / 100).toFixed(2) : '1.00';
  const saturation = firstVideo ? (1 + firstVideo.color.saturation / 100).toFixed(2) : '1.00';
  const speed = firstVideo ? firstVideo.speed : 1;

  const scaleFilter =
    project.cropFrame.fitMode === 'fill'
      ? `scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h}`
      : `scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2`;

  const vfParts = [
    scaleFilter,
    `eq=brightness=${brightness}:contrast=${contrast}:saturation=${saturation}`,
  ];
  if (firstVideo?.color.lut === 'custom' && firstVideo.color.customLutId) {
    vfParts.push(`lut3d=custom.cube`);
  }
  if (firstVideo?.reversed) {
    vfParts.push('reverse');
  }
  if (speed !== 1) {
    vfParts.push(`setpts=${(1 / speed).toFixed(3)}*PTS`);
  }
  if (project.captions.length > 0) {
    vfParts.push(`subtitles=captions.srt:force_style='FontName=${project.captionStyle.fontFamily},FontSize=22,Bold=1'`);
  }

  const censoredRanges = project.captions.filter((w) => w.censored);
  const afParts = [`loudnorm=I=${project.targetLufs}:TP=-1.5:LRA=11`];
  if (censoredRanges.length > 0 && project.captionStyle.bleepAudioEnabled) {
    const muteExpr = censoredRanges
      .map((r) => `between(t,${r.startTime.toFixed(2)},${r.endTime.toFixed(2)})`)
      .join('+');
    afParts.unshift(`volume=enable='${muteExpr}':volume=0`);
  }

  const trimFlags: string[] = [];
  if (project.inOut.inPoint != null) trimFlags.push(`-ss ${project.inOut.inPoint.toFixed(2)}`);
  if (project.inOut.outPoint != null) trimFlags.push(`-to ${project.inOut.outPoint.toFixed(2)}`);

  return `ffmpeg -y ${trimFlags.join(' ')} -i ${inputName} -vf "${vfParts.join(',')}" -af "${afParts.join(',')}" -c:v libx264 -preset fast -crf 18 -r ${project.fps} -c:a aac -b:a 192k "${project.name.replace(/\s+/g, '_')}_clipcut.mp4"`.replace(/\s+/g, ' ');
}
