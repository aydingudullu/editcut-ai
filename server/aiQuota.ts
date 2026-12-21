/**
 * Server-side daily AI quota middleware & status/admin routes.
 * Applies only to cloud AI calls (Gemini / OpenAI / Claude); local Ollama and
 * browser-local Whisper/rules remain completely exempt.
 */
import express, { type NextFunction, type Request, type Response } from 'express';
import type { AuthService, AuthUser } from './auth';
import type { AiQuotaSnapshot, StudioStore } from './studioStore';

export const DEFAULT_DAILY_AI_QUOTA = 60;
/** About 55 minutes of speech; one dub sends many requests, so speech is budgeted by characters. */
export const DEFAULT_DAILY_TTS_CHAR_QUOTA = 50_000;
export const SETTING_DAILY_AI_QUOTA = 'daily_ai_quota';

export interface AiQuotaConfig {
  envDefaultQuota: number;
  /** Daily cloud speech budget per standard user, in characters. */
  dailyTtsChars: number;
  adminUnlimited: boolean;
}

export function resolveAiQuotaConfig(env: Record<string, string | undefined>): AiQuotaConfig {
  const raw = Number(env.DAILY_AI_QUOTA);
  const envDefaultQuota =
    Number.isFinite(raw) && raw >= 1 && raw <= 100_000 ? Math.floor(raw) : DEFAULT_DAILY_AI_QUOTA;
  const adminUnlimited = !/^(0|false|no)$/i.test(env.ADMIN_AI_QUOTA_UNLIMITED?.trim() ?? '');
  const rawTts = Number(env.DAILY_TTS_CHAR_QUOTA);
  const dailyTtsChars =
    Number.isFinite(rawTts) && rawTts >= 1 && rawTts <= 100_000_000
      ? Math.floor(rawTts)
      : DEFAULT_DAILY_TTS_CHAR_QUOTA;
  return { envDefaultQuota, dailyTtsChars, adminUnlimited };
}

export function getEffectiveDailyLimit(
  store: StudioStore,
  config: AiQuotaConfig,
  user: AuthUser | null
): number | null {
  if (user?.role === 'admin' && config.adminUnlimited) return null;
  const saved = store.getSetting(SETTING_DAILY_AI_QUOTA);
  if (saved) {
    const parsed = Number(saved);
    if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 100_000) return parsed;
  }
  return config.envDefaultQuota;
}

export function getConfiguredStandardLimit(store: StudioStore, config: AiQuotaConfig): number {
  const saved = store.getSetting(SETTING_DAILY_AI_QUOTA);
  if (saved) {
    const parsed = Number(saved);
    if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 100_000) return parsed;
  }
  return config.envDefaultQuota;
}

/**
 * True only for the exact value the routes send to Ollama. They run any other value
 * ("OLLAMA", "local", " ollama") on Gemini, so those must be counted.
 */
function isLocalProviderRequest(req: Request): boolean {
  return (req.body as Record<string, unknown> | undefined)?.provider === 'ollama';
}

export function setQuotaHeaders(res: Response, snapshot: AiQuotaSnapshot): void {
  res.setHeader('X-AI-Quota-Used', String(snapshot.used));
  res.setHeader('X-AI-Quota-Limit', snapshot.limit == null ? 'unlimited' : String(snapshot.limit));
  res.setHeader(
    'X-AI-Quota-Remaining',
    snapshot.remaining == null ? 'unlimited' : String(snapshot.remaining)
  );
  res.setHeader('X-AI-Quota-Reset', new Date(snapshot.resetAt).toISOString());
}

export function createAiQuotaMiddleware(deps: {
  store: StudioStore;
  auth: AuthService;
  config: AiQuotaConfig;
  resolveUser?: (req: Request) => AuthUser | null;
  /** For routes that call a paid model whatever `provider` says. */
  alwaysCloud?: boolean;
}) {
  const { store, auth, config, resolveUser, alwaysCloud = false } = deps;

  return function aiQuotaMiddleware(req: Request, res: Response, next: NextFunction) {
    // Only POST mutations invoke upstream cloud AI models.
    if (req.method !== 'POST') {
      next();
      return;
    }
    // Local Ollama / rule-based execution never consumes cloud AI quota.
    if (!alwaysCloud && isLocalProviderRequest(req)) {
      next();
      return;
    }

    const user = resolveUser ? resolveUser(req) : auth.userFromRequest(req);
    const userId = user?.id ?? 0;
    const limit = getEffectiveDailyLimit(store, config, user);
    const result = store.consumeAiQuota(userId, limit);
    setQuotaHeaders(res, result);

    if (!result.allowed) {
      const retryAfterSec = Math.max(1, Math.ceil((result.resetAt - Date.now()) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error: `Günlük AI kullanım kotanıza (${result.limit}/${result.limit}) ulaştınız. Kota UTC 00:00'da yenilenir; yerel Ollama ve tarayıcı içi Whisper araçlarını sınırsız kullanmaya devam edebilirsiniz.`,
        code: 'AI_DAILY_QUOTA_EXCEEDED',
        quota: result,
        retryAfterSec,
      });
      return;
    }

    next();
  };
}

/** Speech engines that cost the server owner nothing per character. */
const FREE_TTS_PROVIDERS = new Set(['edge', 'voxcpm2']);

/** Daily character budget for POST /api/tts. Failed requests are given back. */
export function createTtsQuotaMiddleware(deps: {
  store: StudioStore;
  auth: AuthService;
  config: AiQuotaConfig;
}) {
  const { store, auth, config } = deps;
  return function ttsQuotaMiddleware(req: Request, res: Response, next: NextFunction) {
    const body = (req.body ?? {}) as Record<string, unknown>;
    if (req.method !== 'POST' || FREE_TTS_PROVIDERS.has(body.provider as string)) {
      next();
      return;
    }
    const length = (v: unknown) => (typeof v === 'string' ? v.trim().length : 0);
    const chars = length(body.text) + length(body.secondText);
    const user = auth.userFromRequest(req);
    const userId = user?.id ?? 0;
    const limit = user?.role === 'admin' && config.adminUnlimited ? null : config.dailyTtsChars;
    const result = store.consumeTtsChars(userId, chars, limit);
    if (!result.allowed) {
      const retryAfterSec = Math.max(1, Math.ceil((result.resetAt - Date.now()) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error: `Günlük bulut seslendirme kotanız (${result.limit} karakter) bu metin için yetmiyor; kalan ${result.remaining} karakter. Kota UTC 00:00'da yenilenir; Edge ve tarayıcı içi sesleri kullanmaya devam edebilirsiniz.`,
        code: 'TTS_DAILY_QUOTA_EXCEEDED',
        quota: result,
        retryAfterSec,
      });
      return;
    }
    res.on('finish', () => {
      if (res.statusCode >= 400) store.refundTtsChars(userId, chars, result.dayKey);
    });
    next();
  };
}

export function registerAiQuotaRoutes(
  app: express.Express,
  deps: { store: StudioStore; auth: AuthService; config: AiQuotaConfig }
): void {
  const { store, auth, config } = deps;

  app.get('/api/ai/quota', (req, res) => {
    const user = auth.userFromRequest(req);
    if (!user) {
      res.status(401).json({ error: 'Oturum açmanız gerekiyor.', code: 'AUTH_REQUIRED' });
      return;
    }
    const limit = getEffectiveDailyLimit(store, config, user);
    const quota = store.getAiQuotaStatus(user.id, limit);
    res.json({
      quota,
      standardDailyLimit: getConfiguredStandardLimit(store, config),
      adminUnlimited: config.adminUnlimited,
      role: user.role,
    });
  });

  app.post('/api/ai/quota/config', (req, res) => {
    const user = auth.userFromRequest(req);
    if (!user) {
      res.status(401).json({ error: 'Oturum açmanız gerekiyor.', code: 'AUTH_REQUIRED' });
      return;
    }
    if (user.role !== 'admin') {
      res.status(403).json({ error: 'Bu ayar için yönetici yetkisi gerekiyor.' });
      return;
    }
    const rawLimit = Number((req.body as Record<string, unknown> | undefined)?.dailyLimit);
    if (!Number.isInteger(rawLimit) || rawLimit < 1 || rawLimit > 100_000) {
      res.status(400).json({ error: 'Günlük limit 1 ile 100000 arasında bir tam sayı olmalıdır.' });
      return;
    }
    store.setSetting(SETTING_DAILY_AI_QUOTA, String(rawLimit));
    const quota = store.getAiQuotaStatus(user.id, getEffectiveDailyLimit(store, config, user));
    res.json({
      ok: true,
      standardDailyLimit: rawLimit,
      quota,
    });
  });
}
