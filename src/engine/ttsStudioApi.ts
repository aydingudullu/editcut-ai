// Client calls for the server's TTS studio routes (/api/tts/*). Provider keys
// never reach the browser: every call goes through our own server.
import type { DubProviderId, DubProviderStatusInfo, DubVoiceInfo } from './dubbingCatalog';

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

const defaultFetch: FetchLike = (input, init) => fetch(input, init);

export class TtsStudioError extends Error {
  readonly status: number;
  readonly code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'TtsStudioError';
    this.status = status;
    this.code = code;
  }
}

async function readJson<T>(resp: Response, fallback: string): Promise<T> {
  let data: unknown = null;
  try {
    data = await resp.json();
  } catch {
    data = null;
  }
  if (!resp.ok) {
    const err = (data ?? {}) as { error?: string; code?: string };
    throw new TtsStudioError(err.error || `${fallback} (HTTP ${resp.status})`, resp.status, err.code);
  }
  return data as T;
}

function postJson(fetchFn: FetchLike, url: string, body: unknown, signal?: AbortSignal) {
  return fetchFn(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });
}

/** Fresh provider catalog with each vendor's live model list (bypasses the server cache). */
export async function refreshTtsCatalog(fetchFn: FetchLike = defaultFetch): Promise<DubProviderStatusInfo[]> {
  const data = await readJson<{ providers?: DubProviderStatusInfo[] }>(
    await fetchFn('/api/tts/catalog?refresh=1'),
    'Model listesi alınamadı'
  );
  return Array.isArray(data.providers) ? data.providers : [];
}

export async function listTtsVoices(
  provider: DubProviderId,
  opts: { search?: string; language?: string; refresh?: boolean; signal?: AbortSignal } = {},
  fetchFn: FetchLike = defaultFetch
): Promise<DubVoiceInfo[]> {
  const params = new URLSearchParams({ provider });
  if (opts.search?.trim()) params.set('search', opts.search.trim());
  if (opts.language?.trim()) params.set('language', opts.language.trim());
  if (opts.refresh) params.set('refresh', '1');
  const data = await readJson<{ voices?: DubVoiceInfo[] }>(
    await fetchFn(`/api/tts/voices?${params.toString()}`, { signal: opts.signal }),
    'Sesler alınamadı'
  );
  return Array.isArray(data.voices) ? data.voices : [];
}

export interface CloneSample {
  name: string;
  mimeType: string;
  dataBase64: string;
}

export async function cloneTtsVoice(
  input: {
    provider: DubProviderId;
    name: string;
    description?: string;
    files: CloneSample[];
    removeBackgroundNoise?: boolean;
    /** Must be true: the user confirmed they own the voice or have the owner's permission. */
    consent: boolean;
  },
  fetchFn: FetchLike = defaultFetch
): Promise<{ voiceId: string; name: string }> {
  if (input.consent !== true) {
    throw new TtsStudioError('Ses klonlamak için izin onayı gerekli.', 400, 'CONSENT_REQUIRED');
  }
  return readJson(await postJson(fetchFn, '/api/tts/clone', { ...input, consent: true }), 'Ses klonlanamadı');
}

export interface DesignPreview {
  generatedVoiceId: string;
  audioBase64: string;
  mimeType: string;
  durationSecs?: number;
}

export async function designTtsVoice(
  input: { provider: DubProviderId; description: string; text?: string; model?: string },
  fetchFn: FetchLike = defaultFetch
): Promise<DesignPreview[]> {
  const data = await readJson<{ previews?: DesignPreview[] }>(
    await postJson(fetchFn, '/api/tts/design', input),
    'Ses tasarlanamadı'
  );
  return Array.isArray(data.previews) ? data.previews : [];
}

export async function saveDesignedTtsVoice(
  input: { provider: DubProviderId; generatedVoiceId: string; name: string; description: string },
  fetchFn: FetchLike = defaultFetch
): Promise<{ voiceId: string; name: string }> {
  return readJson(await postJson(fetchFn, '/api/tts/design/save', input), 'Ses kaydedilemedi');
}

export async function changeTtsVoice(
  input: {
    provider: DubProviderId;
    voiceId: string;
    audioBase64: string;
    mimeType?: string;
    model?: string;
    removeBackgroundNoise?: boolean;
    stability?: number;
    similarityBoost?: number;
  },
  fetchFn: FetchLike = defaultFetch
): Promise<{ blob: Blob; mimeType: string; voiceName?: string }> {
  const data = await readJson<{ audioBase64?: string; mimeType?: string; voiceName?: string }>(
    await postJson(fetchFn, '/api/tts/voice-changer', input),
    'Ses dönüştürülemedi'
  );
  if (!data.audioBase64) throw new TtsStudioError('Sunucu ses döndürmedi.', 502);
  const mimeType = data.mimeType || 'audio/mpeg';
  return { blob: base64ToBlob(data.audioBase64, mimeType), mimeType, voiceName: data.voiceName };
}

export function base64ToBlob(b64: string, mimeType: string): Blob {
  const clean = b64.includes(',') ? b64.slice(b64.indexOf(',') + 1) : b64;
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mimeType });
}

/** Reads a File or Blob as base64 without the data: prefix. */
export async function blobToBase64(blob: Blob): Promise<string> {
  const buf = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < buf.length; i += chunk) {
    bin += String.fromCharCode(...buf.subarray(i, i + chunk));
  }
  return btoa(bin);
}

/** Overlays a refreshed catalog on the list the app loaded at start, by provider id. */
export function mergeProviderStatus(
  base: DubProviderStatusInfo[],
  refreshed: DubProviderStatusInfo[] | null | undefined
): DubProviderStatusInfo[] {
  if (!refreshed || refreshed.length === 0) return base;
  const byId = new Map(refreshed.map((p) => [p.id, p]));
  const merged = base.map((p) => (byId.has(p.id) ? { ...p, ...byId.get(p.id)! } : p));
  for (const p of refreshed) {
    if (!base.some((b) => b.id === p.id)) merged.push(p);
  }
  return merged;
}

export function audioExtensionFor(mimeType: string): string {
  if (/mpeg|mp3/i.test(mimeType)) return 'mp3';
  if (/ogg|opus/i.test(mimeType)) return 'ogg';
  if (/aac|mp4/i.test(mimeType)) return 'm4a';
  return 'wav';
}
