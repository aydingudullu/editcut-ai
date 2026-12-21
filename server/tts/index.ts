import type { Express, Request, Response } from 'express';
import { defaultModelFromEnv, mergeModels } from './modelRegistry';
import { createCartesiaAdapter } from './providers/cartesia';
import { createElevenLabsAdapter } from './providers/elevenlabs';
import { createFishAudioAdapter } from './providers/fishaudio';
import { createGeminiAdapter, type GeminiTtsClient } from './providers/gemini';
import { createInworldAdapter } from './providers/inworld';
import { createMiniMaxAdapter } from './providers/minimax';
import { createQwenAdapter } from './providers/qwen';
import { createSpeechifyAdapter } from './providers/speechify';
import {
  TtsError,
  type FetchLike,
  type TtsCloneFile,
  type TtsContext,
  type TtsModelInfo,
  type TtsProviderAdapter,
  type TtsContinuity,
  type TtsSynthesisInput,
  type TtsVoiceInfo,
} from './types';
import { TtlCache, decodeBase64Payload, isSafeModelId, isSafeVoiceId } from './util';

export * from './types';
export { mergeModels, parseExtraModels, TTS_MODEL_REGISTRY } from './modelRegistry';
export type { GeminiTtsClient } from './providers/gemini';

export type TtsRegistry = Map<string, TtsProviderAdapter>;

export function createTtsRegistry(deps: { getGeminiClient: () => GeminiTtsClient }): TtsRegistry {
  const adapters = [
    createElevenLabsAdapter(),
    createGeminiAdapter(deps.getGeminiClient),
    createFishAudioAdapter(),
    createMiniMaxAdapter(),
    createCartesiaAdapter(),
    createQwenAdapter(),
    createInworldAdapter(),
    createSpeechifyAdapter(),
  ];
  return new Map(adapters.map((a) => [a.id, a]));
}

export interface TtsProviderSummary {
  id: string;
  label: string;
  configured: boolean;
  envKey: string;
  supportsEmotion: boolean;
  supportsVoiceClone: boolean;
  capabilities: TtsProviderAdapter['capabilities'];
  defaultModel: string;
  defaultVoiceId?: string;
  models: string[];
  modelDetails: TtsModelInfo[];
  liveModelsError?: string;
}

interface CatalogDeps {
  registry: TtsRegistry;
  env: TtsContext['env'];
  fetch: FetchLike;
  liveCache: TtlCache<TtsModelInfo[]>;
}

/** Provider list for the studio, with live ElevenLabs models when a key is set. Never includes keys. */
export async function buildTtsCatalog(deps: CatalogDeps, opts: { live?: boolean } = {}): Promise<TtsProviderSummary[]> {
  const ctx: TtsContext = { env: deps.env, fetch: deps.fetch };
  return Promise.all(
    [...deps.registry.values()].map(async (adapter) => {
      const configured = adapter.isConfigured(deps.env);
      let live: TtsModelInfo[] = [];
      let liveModelsError: string | undefined;
      if (opts.live !== false && configured && adapter.listLiveModels) {
        const cached = deps.liveCache.get(adapter.id);
        if (cached) {
          live = cached;
        } else {
          try {
            live = await adapter.listLiveModels(ctx);
            deps.liveCache.set(adapter.id, live);
          } catch (err) {
            liveModelsError = err instanceof Error ? err.message.slice(0, 200) : 'live model list failed';
          }
        }
      }
      const modelDetails = mergeModels(adapter.id, deps.env, live);
      const envDefault = defaultModelFromEnv(deps.env, adapter.id);
      return {
        id: adapter.id,
        label: adapter.label,
        configured,
        envKey: adapter.envKeys[0],
        supportsEmotion: adapter.capabilities.emotion,
        supportsVoiceClone: adapter.capabilities.voiceClone,
        capabilities: adapter.capabilities,
        defaultModel: envDefault ?? adapter.defaultModel,
        defaultVoiceId: adapter.defaultVoiceId,
        models: modelDetails.map((m) => m.id),
        modelDetails,
        ...(liveModelsError ? { liveModelsError } : {}),
      };
    })
  );
}

type Body = Record<string, unknown>;

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

/** Picks the voice id for a provider from the studio's (historical) request fields. */
export function resolveVoiceId(provider: string, body: Body): string | undefined {
  const generic = str(body.voiceId)?.trim();
  if (generic) return generic;
  if (provider === 'elevenlabs') return str(body.elevenVoiceId)?.trim() || str(body.voiceName)?.trim() || undefined;
  if (provider === 'fishaudio') return str(body.fishReferenceId)?.trim() || undefined;
  if (provider === 'gemini') return str(body.voiceName)?.trim() || undefined;
  return undefined;
}

export function toSynthesisInput(provider: string, body: Body, env: TtsContext['env']): TtsSynthesisInput {
  const model = str(body.model)?.trim();
  const tone = str(body.tone);
  return {
    text: (str(body.text) || '').trim(),
    secondText: str(body.secondText) || '',
    mode: body.mode === 'dual' ? 'dual' : 'single',
    model: model && isSafeModelId(model) ? model : defaultModelFromEnv(env, provider),
    voiceId: resolveVoiceId(provider, body),
    secondVoiceId: str(body.secondVoiceName)?.trim() || undefined,
    speakerOneName: str(body.speakerOneName),
    speakerTwoName: str(body.speakerTwoName),
    language: str(body.language)?.trim() || undefined,
    emotion: str(body.emotion),
    style: str(body.style),
    tone: tone === 'deep' || tone === 'bright' ? tone : 'normal',
    speed: num(body.speed),
    voiceSettings: {
      stability: num(body.stability),
      similarityBoost: num(body.similarityBoost),
      style: num(body.styleExaggeration),
      useSpeakerBoost: typeof body.useSpeakerBoost === 'boolean' ? body.useSpeakerBoost : undefined,
      cloneStrength: num(body.cloneStrength),
    },
    continuity: readContinuity(body),
    wantAlignment: body.wantAlignment === true,
  };
}

const REQUEST_ID_RE = /^[A-Za-z0-9_-]{6,80}$/;
const CONTEXT_TEXT_MAX = 600;

function contextText(v: unknown, keep: 'start' | 'end'): string | undefined {
  const t = (str(v) || '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!t) return undefined;
  if (t.length <= CONTEXT_TEXT_MAX) return t;
  return keep === 'end' ? t.slice(-CONTEXT_TEXT_MAX) : t.slice(0, CONTEXT_TEXT_MAX);
}

/** Validates the continuity fields of an /api/tts body. Anything malformed is dropped. */
export function readContinuity(body: Body): TtsContinuity | undefined {
  const ids = Array.isArray(body.previousRequestIds)
    ? body.previousRequestIds.filter((id): id is string => typeof id === 'string' && REQUEST_ID_RE.test(id)).slice(-3)
    : [];
  const seedRaw = num(body.seed);
  const seed =
    seedRaw !== undefined && Number.isInteger(seedRaw) && seedRaw >= 0 && seedRaw <= 4294967295 ? seedRaw : undefined;
  const continuity: TtsContinuity = {
    previousText: contextText(body.previousText, 'end'),
    nextText: contextText(body.nextText, 'start'),
    previousRequestIds: ids.length > 0 ? ids : undefined,
    seed,
  };
  return Object.values(continuity).some((v) => v !== undefined) ? continuity : undefined;
}

export function sendTtsError(res: Response, err: unknown, route: string): void {
  if (err instanceof TtsError) {
    res.status(err.status).json({ error: err.message, code: err.code });
    return;
  }
  if ((err as { name?: string })?.name === 'AbortError') {
    if (!res.headersSent) res.status(499).json({ error: 'İstek iptal edildi.', code: 'ABORTED' });
    return;
  }
  const message = err instanceof Error ? err.message : 'TTS request failed';
  console.error(`[${route}] Error:`, message);
  res.status(500).json({ error: 'Seslendirme isteği başarısız oldu.', code: 'TTS_ERROR' });
}

/**
 * Runs one /api/tts request through an adapter. Returns false when the
 * provider has no adapter, so the caller can fall back to its own branches.
 */
export async function handleAdapterTts(
  registry: TtsRegistry,
  body: Body,
  res: Response,
  ctx: TtsContext
): Promise<boolean> {
  const provider = str(body.provider) || 'gemini';
  const adapter = registry.get(provider);
  if (!adapter) return false;
  try {
    const input = toSynthesisInput(provider, body, ctx.env);
    const result = await adapter.synthesize(input, ctx);
    res.json({
      audioBase64: result.audio.toString('base64'),
      mimeType: result.mimeType,
      providerUsed: adapter.id,
      modelUsed: result.modelUsed,
      voiceName: result.voiceUsed,
      ...(result.requestId && REQUEST_ID_RE.test(result.requestId) ? { requestId: result.requestId } : {}),
      ...(result.alignment ? { alignment: result.alignment } : {}),
    });
  } catch (err) {
    sendTtsError(res, err, '/api/tts');
  }
  return true;
}

const MAX_CLONE_FILES = 5;
const MAX_CLONE_BYTES = 20 * 1024 * 1024;
const MAX_CHANGER_BYTES = 20 * 1024 * 1024;

function cleanName(v: unknown, max = 100): string {
  return (str(v) || '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

function requireAdapter(registry: TtsRegistry, provider: unknown, feature: keyof TtsProviderAdapter['capabilities']): TtsProviderAdapter {
  const adapter = typeof provider === 'string' ? registry.get(provider) : undefined;
  if (!adapter) throw new TtsError('Bilinmeyen seslendirme sağlayıcısı.', { status: 400, code: 'UNKNOWN_PROVIDER' });
  if (!adapter.capabilities[feature]) {
    throw new TtsError(`${adapter.label} bu özelliği desteklemiyor.`, { status: 400, code: 'UNSUPPORTED', provider: adapter.id });
  }
  return adapter;
}

function audioMime(v: unknown, fallback: string): string {
  const m = str(v)?.trim().toLowerCase();
  return m && /^(audio|video)\/[a-z0-9.+-]{1,40}$/.test(m) ? m : fallback;
}

/**
 * All studio users share one vendor account, so its voice list mixes everyone's clones.
 * The studio decides who may see and use each one.
 */
export interface TtsVoiceAccess {
  /** May this user see the voice in the list? */
  canList(req: Request, provider: string, voice: TtsVoiceInfo): boolean;
  /** May this user speak with the voice id? */
  canUse(req: Request, provider: string, voiceId: string): boolean;
  /** Called after a clone or a designed voice was saved. */
  onCreated(req: Request, provider: string, voiceId: string): void;
}

export function voiceForbiddenError(provider?: string): TtsError {
  return new TtsError('Bu ses başka bir kullanıcıya ait.', { status: 403, code: 'VOICE_FORBIDDEN', provider });
}

export interface TtsRouteDeps {
  registry: TtsRegistry;
  voiceAccess?: TtsVoiceAccess;
  env?: TtsContext['env'];
  fetch?: FetchLike;
}

export function registerTtsRoutes(app: Express, deps: TtsRouteDeps) {
  const env = deps.env ?? process.env;
  const doFetch: FetchLike = deps.fetch ?? ((input, init) => fetch(input, init));
  const liveCache = new TtlCache<TtsModelInfo[]>(10 * 60_000);
  const voiceCache = new TtlCache<TtsVoiceInfo[]>(5 * 60_000);
  const ctxFor = (_req: Request, res: Response): TtsContext => {
    const ac = new AbortController();
    // Stop the vendor call when the browser goes away before we answered.
    res.on('close', () => {
      if (!res.writableEnded) ac.abort();
    });
    return { env, fetch: doFetch, signal: ac.signal };
  };
  const catalogDeps: CatalogDeps = { registry: deps.registry, env, fetch: doFetch, liveCache };

  app.get('/api/tts/catalog', async (req, res) => {
    try {
      if (req.query.refresh === '1') liveCache.clear();
      res.json({ providers: await buildTtsCatalog(catalogDeps) });
    } catch (err) {
      sendTtsError(res, err, '/api/tts/catalog');
    }
  });

  app.get('/api/tts/voices', async (req, res) => {
    try {
      const adapter = requireAdapter(deps.registry, req.query.provider, 'voiceList');
      const search = cleanName(req.query.search, 80);
      const language = cleanName(req.query.language, 12);
      const key = `${adapter.id}|${search}|${language}`;
      let voices = req.query.refresh === '1' ? undefined : voiceCache.get(key);
      if (!voices) {
        voices = await adapter.listVoices!(ctxFor(req, res), { search, language });
        voiceCache.set(key, voices);
      }
      const { voiceAccess } = deps;
      res.json({
        provider: adapter.id,
        // The cache holds the whole account's list; filter it per user.
        voices: voiceAccess ? voices.filter((v) => voiceAccess.canList(req, adapter.id, v)) : voices,
      });
    } catch (err) {
      sendTtsError(res, err, '/api/tts/voices');
    }
  });

  app.post('/api/tts/clone', async (req, res) => {
    try {
      const body = (req.body ?? {}) as Body;
      const adapter = requireAdapter(deps.registry, body.provider, 'voiceClone');
      if (body.consent !== true) {
        throw new TtsError(
          'Ses klonlamak için bu sesin sahibi olduğunuzu ya da sahibinin açık izni olduğunu onaylamanız gerekir.',
          { status: 400, code: 'CONSENT_REQUIRED', provider: adapter.id }
        );
      }
      const name = cleanName(body.name);
      if (!name) throw new TtsError('Klon için bir ad girin.', { status: 400, code: 'BAD_NAME' });
      const rawFiles = Array.isArray(body.files) ? (body.files as Body[]) : [];
      if (rawFiles.length === 0 || rawFiles.length > MAX_CLONE_FILES) {
        throw new TtsError(`1 ile ${MAX_CLONE_FILES} arasında ses örneği yükleyin.`, { status: 400, code: 'BAD_FILES' });
      }
      let total = 0;
      const files: TtsCloneFile[] = rawFiles.map((f, i) => {
        const payload = decodeBase64Payload(str(f.dataBase64) || str(f.dataUrl) || '');
        total += payload.data.length;
        if (payload.data.length < 1024) {
          throw new TtsError(`${i + 1}. ses örneği boş ya da okunamadı.`, { status: 400, code: 'BAD_FILES' });
        }
        return {
          name: cleanName(f.name, 80) || `sample-${i + 1}`,
          mimeType: audioMime(f.mimeType ?? payload.mimeType, 'audio/mpeg'),
          data: payload.data,
        };
      });
      if (total > MAX_CLONE_BYTES) {
        throw new TtsError('Ses örnekleri toplamda en fazla 20 MB olabilir.', { status: 413, code: 'TOO_LARGE' });
      }
      const result = await adapter.cloneVoice!(
        {
          name,
          description: cleanName(body.description, 500) || undefined,
          files,
          removeBackgroundNoise: body.removeBackgroundNoise === true,
          labels: { source: 'clipcut', consent: 'confirmed' },
        },
        ctxFor(req, res)
      );
      deps.voiceAccess?.onCreated(req, adapter.id, result.voiceId);
      voiceCache.clear();
      console.info(`[tts] voice clone created on ${adapter.id} (consent confirmed)`);
      res.json({ provider: adapter.id, ...result });
    } catch (err) {
      sendTtsError(res, err, '/api/tts/clone');
    }
  });

  app.post('/api/tts/design', async (req, res) => {
    try {
      const body = (req.body ?? {}) as Body;
      const adapter = requireAdapter(deps.registry, body.provider, 'voiceDesign');
      const description = cleanName(body.description, 1000);
      if (description.length < 20) {
        throw new TtsError('Sesi en az 20 karakterle tarif edin (yaş, ton, aksan, tempo).', { status: 400, code: 'BAD_DESCRIPTION' });
      }
      const previews = await adapter.designVoice!(
        {
          description,
          model: str(body.model),
          text: str(body.text)?.slice(0, 1000),
          guidanceScale: num(body.guidanceScale),
          loudness: num(body.loudness),
          seed: num(body.seed),
        },
        ctxFor(req, res)
      );
      res.json({ provider: adapter.id, previews });
    } catch (err) {
      sendTtsError(res, err, '/api/tts/design');
    }
  });

  app.post('/api/tts/design/save', async (req, res) => {
    try {
      const body = (req.body ?? {}) as Body;
      const adapter = requireAdapter(deps.registry, body.provider, 'voiceDesign');
      const name = cleanName(body.name);
      const description = cleanName(body.description, 1000);
      const generatedVoiceId = str(body.generatedVoiceId)?.trim() || '';
      if (!name || description.length < 20 || !isSafeVoiceId(generatedVoiceId)) {
        throw new TtsError('Kaydetmek için ad, tarif ve bir önizleme seçin.', { status: 400, code: 'BAD_REQUEST' });
      }
      const result = await adapter.saveDesignedVoice!({ generatedVoiceId, name, description }, ctxFor(req, res));
      deps.voiceAccess?.onCreated(req, adapter.id, result.voiceId);
      voiceCache.clear();
      res.json({ provider: adapter.id, ...result });
    } catch (err) {
      sendTtsError(res, err, '/api/tts/design/save');
    }
  });

  app.post('/api/tts/voice-changer', async (req, res) => {
    try {
      const body = (req.body ?? {}) as Body;
      const adapter = requireAdapter(deps.registry, body.provider, 'voiceChanger');
      const voiceId = str(body.voiceId)?.trim() || '';
      if (!isSafeVoiceId(voiceId)) {
        throw new TtsError('Hedef ses seçin.', { status: 400, code: 'BAD_VOICE', provider: adapter.id });
      }
      if (deps.voiceAccess && !deps.voiceAccess.canUse(req, adapter.id, voiceId)) {
        throw voiceForbiddenError(adapter.id);
      }
      const payload = decodeBase64Payload(str(body.audioBase64) || '');
      if (payload.data.length < 1024) {
        throw new TtsError('Dönüştürülecek ses boş ya da okunamadı.', { status: 400, code: 'BAD_AUDIO' });
      }
      if (payload.data.length > MAX_CHANGER_BYTES) {
        throw new TtsError('Dönüştürülecek ses en fazla 20 MB olabilir.', { status: 413, code: 'TOO_LARGE' });
      }
      const model = str(body.model)?.trim();
      const result = await adapter.changeVoice!(
        {
          voiceId,
          model: model && isSafeModelId(model) ? model : undefined,
          audio: payload.data,
          mimeType: audioMime(body.mimeType ?? payload.mimeType, 'audio/wav'),
          removeBackgroundNoise: body.removeBackgroundNoise === true,
          voiceSettings: {
            stability: num(body.stability),
            similarityBoost: num(body.similarityBoost),
            style: num(body.styleExaggeration),
          },
        },
        ctxFor(req, res)
      );
      res.json({
        audioBase64: result.audio.toString('base64'),
        mimeType: result.mimeType,
        providerUsed: adapter.id,
        modelUsed: result.modelUsed,
        voiceName: result.voiceUsed,
      });
    } catch (err) {
      sendTtsError(res, err, '/api/tts/voice-changer');
    }
  });

  return { catalog: () => buildTtsCatalog(catalogDeps), liveCache, voiceCache };
}
