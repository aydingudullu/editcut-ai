import type { GoogleGenAI } from '@google/genai';

export const GEMINI_PRIMARY_MODEL = 'gemini-4-hydrogen';
export const GEMINI_FALLBACK_MODEL = 'gemini-3.5-flash-lite';

export function isTransientGeminiError(err: unknown): boolean {
  const raw = err instanceof Error ? err.message : String(err ?? '');
  const status = (err as { status?: number; code?: number })?.status ?? (err as { code?: number })?.code;
  if (status === 503 || status === 429 || status === 502 || status === 504) return true;
  const lower = raw.toLowerCase();
  return (
    lower.includes('503') ||
    lower.includes('unavailable') ||
    lower.includes('high demand') ||
    lower.includes('overloaded') ||
    lower.includes('temporarily unavailable') ||
    lower.includes('resource_exhausted') ||
    lower.includes('429') ||
    lower.includes('deadline exceeded') ||
    lower.includes('econnreset')
  );
}

export function formatGeminiUserError(err: unknown, language: 'tr' | 'en' = 'tr'): string {
  const raw = err instanceof Error ? err.message : String(err ?? 'Gemini request failed');
  if (isTransientGeminiError(err)) {
    return language === 'tr'
      ? 'Gemini sunucuları şu an yoğun (503) ve yedek model de yanıt veremedi. Birkaç saniye sonra tekrar deneyebilir ya da Ayarlar’dan başka bir AI sağlayıcı seçebilirsin.'
      : 'Gemini servers are temporarily overloaded (503) and the fallback model did not respond. Try again in a few seconds or pick another AI provider in Settings.';
  }
  // Unwrap nested Google JSON error payloads cleanly if present
  try {
    const trimmed = raw.trim();
    const jsonStart = trimmed.indexOf('{');
    if (jsonStart >= 0) {
      const parsed = JSON.parse(trimmed.slice(jsonStart)) as { error?: { message?: string; code?: number } };
      if (parsed?.error?.message) {
        return parsed.error.code ? `Gemini (${parsed.error.code}): ${parsed.error.message}` : parsed.error.message;
      }
    }
  } catch {
    // Keep original message
  }
  return raw;
}

type GenerateContentArgs = Parameters<GoogleGenAI['models']['generateContent']>[0];
type GenerateContentResult = Awaited<ReturnType<GoogleGenAI['models']['generateContent']>>;

/**
 * Calls `ai.models.generateContent` with automatic backoff retry on transient 503/429
 * spikes and graceful fallback from `gemini-4-hydrogen` to `gemini-3.5-flash-lite`.
 */
export async function generateGeminiWithFallback(
  ai: GoogleGenAI,
  params: GenerateContentArgs,
  opts?: {
    fallbackModel?: string;
    allowFallback?: boolean;
    retryDelayMs?: number;
    sleep?: (ms: number) => Promise<void>;
    language?: 'tr' | 'en';
  }
): Promise<{ response: GenerateContentResult; modelUsed: string; fellBack: boolean }> {
  const primary = params.model || process.env.GEMINI_MODEL || GEMINI_PRIMARY_MODEL;
  const fallback = opts?.fallbackModel || GEMINI_FALLBACK_MODEL;
  const allowFallback = opts?.allowFallback !== false && primary !== fallback;
  const delayMs = opts?.retryDelayMs ?? 750;
  const sleep = opts?.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));

  const attempts: Array<{ model: string; waitBeforeMs: number; fellBack: boolean }> = [
    { model: primary, waitBeforeMs: 0, fellBack: false },
    { model: primary, waitBeforeMs: delayMs, fellBack: false },
  ];
  if (allowFallback) {
    attempts.push({ model: fallback, waitBeforeMs: Math.round(delayMs * 0.6), fellBack: true });
    attempts.push({ model: fallback, waitBeforeMs: delayMs, fellBack: true });
  }

  let lastErr: unknown;
  for (let i = 0; i < attempts.length; i++) {
    const att = attempts[i];
    if (att.waitBeforeMs > 0) await sleep(att.waitBeforeMs);
    try {
      const response = await ai.models.generateContent({
        ...params,
        model: att.model,
      });
      if (att.fellBack) {
        console.warn(`[GeminiRetry] Primary "${primary}" returned transient 503/429; succeeded via fallback "${att.model}".`);
      }
      return { response, modelUsed: att.model, fellBack: att.fellBack };
    } catch (err) {
      lastErr = err;
      const transient = isTransientGeminiError(err);
      if (!transient) {
        throw new Error(formatGeminiUserError(err, opts?.language ?? 'tr'));
      }
      const next = attempts[i + 1];
      if (next) {
        console.warn(
          `[GeminiRetry] "${att.model}" transient failure (attempt ${i + 1}/${attempts.length}); retrying with "${next.model}"...`
        );
      }
    }
  }

  throw new Error(formatGeminiUserError(lastErr, opts?.language ?? 'tr'));
}
