import { TtsError, type TtsContext, type TtsProviderAdapter } from './types';

const MODEL_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,95}$/;
const VOICE_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._:@-]{0,159}$/;

export function isSafeModelId(id: unknown): id is string {
  return typeof id === 'string' && MODEL_ID_RE.test(id) && !id.includes('..');
}

export function isSafeVoiceId(id: unknown): id is string {
  return typeof id === 'string' && VOICE_ID_RE.test(id) && !id.includes('..');
}

export function clamp(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, value));
}

export function hasEnvKey(env: TtsContext['env'], name: string): boolean {
  const v = (env[name] || '').trim();
  return v.length > 0 && !/^MY_[A-Z_]+$/.test(v);
}

export function requireKey(adapter: Pick<TtsProviderAdapter, 'envKeys' | 'label' | 'id'>, env: TtsContext['env']): string {
  for (const name of adapter.envKeys) {
    if (hasEnvKey(env, name)) return (env[name] as string).trim();
  }
  throw new TtsError(
    `${adapter.envKeys[0]} tanımlı değil. Sunucunun ortam değişkenlerine (.env) ${adapter.envKeys[0]} ekledikten sonra ${adapter.label} kullanılabilir.`,
    { status: 400, code: 'KEY_MISSING', provider: adapter.id }
  );
}

/** Two-letter base of a language tag: "tr-TR" → "tr". */
export function baseLanguage(lang?: string): string | undefined {
  if (!lang) return undefined;
  const m = /^([a-zA-Z]{2,3})(?:[-_].*)?$/.exec(lang.trim());
  return m ? m[1].toLowerCase() : undefined;
}

const DEFAULT_TIMEOUT_MS = 90_000;

/**
 * Calls a vendor endpoint and turns every failure into a `TtsError` whose
 * message is safe for the UI (it carries the vendor's own error text, never
 * the request headers).
 */
export async function vendorFetch(
  ctx: TtsContext,
  provider: string,
  url: string,
  init: RequestInit,
  timeoutMs = DEFAULT_TIMEOUT_MS
): Promise<Response> {
  const timeout = AbortSignal.timeout(timeoutMs);
  const signal = ctx.signal ? AbortSignal.any([ctx.signal, timeout]) : timeout;
  let resp: Response;
  try {
    resp = await ctx.fetch(url, { ...init, redirect: 'error', signal });
  } catch (err) {
    const name = (err as { name?: string })?.name;
    if (name === 'TimeoutError') {
      throw new TtsError(`${provider} zamanında yanıt vermedi.`, {
        status: 504,
        code: 'PROVIDER_TIMEOUT',
        provider,
      });
    }
    if (name === 'AbortError') throw err;
    throw new TtsError(`${provider} sunucusuna bağlanılamadı.`, {
      status: 502,
      code: 'PROVIDER_UNREACHABLE',
      provider,
    });
  }
  if (!resp.ok) {
    const body = (await resp.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 280);
    if (resp.status === 401 || resp.status === 403) {
      throw new TtsError(
        `${provider} isteği reddetti (HTTP ${resp.status}). API anahtarını ve anahtarın bu özelliğe izni olup olmadığını kontrol edin. ${body}`.trim(),
        { status: 502, code: 'PROVIDER_AUTH', provider }
      );
    }
    if (resp.status === 429) {
      throw new TtsError(`${provider} istek sınırına ulaşıldı (HTTP 429). ${body}`.trim(), {
        status: 429,
        code: 'PROVIDER_RATE_LIMIT',
        provider,
      });
    }
    throw new TtsError(`${provider} HTTP ${resp.status}: ${body}`.trim(), {
      status: resp.status >= 400 && resp.status < 500 ? 400 : 502,
      code: 'PROVIDER_ERROR',
      provider,
    });
  }
  return resp;
}

export async function readJson<T>(resp: Response, provider: string): Promise<T> {
  try {
    return (await resp.json()) as T;
  } catch {
    throw new TtsError(`${provider} geçersiz bir yanıt döndürdü.`, {
      status: 502,
      code: 'PROVIDER_BAD_RESPONSE',
      provider,
    });
  }
}

export function ensureAudio(buf: Buffer, provider: string): Buffer {
  if (!buf || buf.length < 64) {
    throw new TtsError(`${provider} boş ses döndürdü.`, {
      status: 502,
      code: 'PROVIDER_EMPTY_AUDIO',
      provider,
    });
  }
  return buf;
}

/** Wraps raw little-endian PCM in a RIFF/WAVE header so browsers can decode it. */
export function pcmToWav(pcm: Buffer, sampleRate = 24_000, channels = 1, bitsPerSample = 16): Buffer {
  const header = Buffer.alloc(44);
  const byteRate = (sampleRate * channels * bitsPerSample) / 8;
  const blockAlign = (channels * bitsPerSample) / 8;
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

/** Reads the sample rate from a mime type such as "audio/L16;codec=pcm;rate=24000". */
export function pcmRateFromMime(mime: string | undefined): number | null {
  if (!mime) return null;
  const lower = mime.toLowerCase();
  if (!lower.includes('l16') && !lower.includes('pcm')) return null;
  const m = /rate=(\d{4,6})/.exec(lower);
  return m ? Number(m[1]) : 24_000;
}

export function isWav(buf: Buffer): boolean {
  return buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WAVE';
}

/** Small in-memory TTL cache for vendor model / voice lists. */
export class TtlCache<T> {
  private store = new Map<string, { at: number; value: T }>();
  constructor(private ttlMs: number, private now: () => number = Date.now) {}

  get(key: string): T | undefined {
    const hit = this.store.get(key);
    if (!hit) return undefined;
    if (this.now() - hit.at > this.ttlMs) {
      this.store.delete(key);
      return undefined;
    }
    return hit.value;
  }

  set(key: string, value: T): void {
    this.store.set(key, { at: this.now(), value });
  }

  clear(): void {
    this.store.clear();
  }
}

/** Accepts plain base64 or a data URL ("data:audio/mpeg;base64,…"). */
export function decodeBase64Payload(value: string): { data: Buffer; mimeType?: string } {
  const m = /^data:([a-zA-Z0-9.+/-]+)?(?:;[^,]*)?,/.exec(value);
  const raw = m ? value.slice(m[0].length) : value;
  return { data: Buffer.from(raw, 'base64'), mimeType: m?.[1] };
}
