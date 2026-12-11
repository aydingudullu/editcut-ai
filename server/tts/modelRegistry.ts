import type { TtsContext, TtsModelInfo } from './types';
import { isSafeModelId } from './util';

type RegistryEntry = Omit<TtsModelInfo, 'source'>;

/**
 * Known models per provider, checked against each vendor's own documentation
 * in December 2026. This is only the starting list: ElevenLabs models are also
 * read live from the vendor, and new ids can be added without a code change
 * through the TTS_EXTRA_MODELS environment variable (see .env.example).
 */
export const TTS_MODEL_REGISTRY: Record<string, RegistryEntry[]> = {
  elevenlabs: [
    {
      id: 'eleven_v4',
      label: 'Eleven v4',
      tier: 'quality',
      description: 'En duygulu ve doğal model, ses etiketleri ([whispers], [laughs]) destekler.',
      supportsAudioTags: true,
      recommended: true,
      verified: true,
    },
    {
      id: 'eleven_v4_turbo',
      label: 'Eleven v4 Turbo',
      tier: 'realtime',
      description: 'v4 kalitesine yakın, çok düşük gecikme.',
      supportsAudioTags: true,
      verified: true,
    },
    {
      id: 'eleven_v3',
      label: 'Eleven v3',
      tier: 'expressive',
      supportsAudioTags: true,
      verified: true,
    },
    { id: 'eleven_multilingual_v2', label: 'Multilingual v2', tier: 'balanced', verified: true },
    { id: 'eleven_flash_v2_5', label: 'Flash v2.5', tier: 'fast', verified: true },
  ],
  gemini: [
    { id: 'gemini-3.8-flash-tts', label: 'Gemini 3.8 Flash TTS', tier: 'quality', recommended: true, verified: true },
    { id: 'gemini-3.8-flash-lite-tts', label: 'Gemini 3.8 Flash Lite TTS', tier: 'fast', verified: true },
    { id: 'gemini-3.1-flash-tts-preview', label: 'Gemini 3.1 Flash TTS (preview)', tier: 'balanced', verified: true },
    { id: 'gemini-2.5-pro-preview-tts', label: 'Gemini 2.5 Pro TTS (preview)', tier: 'quality', verified: true },
  ],
  fishaudio: [
    { id: 's3-pro', label: 'Fish S3 Pro', tier: 'quality', supportsAudioTags: true, recommended: true, verified: true },
    { id: 'drama-3', label: 'Fish Drama 3', tier: 'expressive', supportsAudioTags: true, verified: true },
    { id: 's3-pro-free', label: 'Fish S3 Pro (free)', tier: 'balanced', supportsAudioTags: true, verified: true },
    { id: 's2.1-pro', label: 'Fish S2.1 Pro', tier: 'balanced', supportsAudioTags: true, verified: true },
    { id: 's2.1-pro-free', label: 'Fish S2.1 Pro (free)', tier: 'fast', supportsAudioTags: true, verified: true },
    { id: 's2-pro', label: 'Fish S2 Pro', tier: 'balanced', supportsAudioTags: true, verified: true },
    { id: 's1', label: 'Fish S1', tier: 'fast', verified: true },
  ],
  minimax: [
    { id: 'speech-2.8-hd', label: 'MiniMax Speech 2.8 HD', tier: 'quality', recommended: true, maxChars: 10_000, verified: true },
    { id: 'speech-2.8-turbo', label: 'MiniMax Speech 2.8 Turbo', tier: 'fast', maxChars: 10_000, verified: true },
    { id: 'speech-2.6-hd', label: 'MiniMax Speech 2.6 HD', tier: 'quality', maxChars: 10_000, verified: true },
    { id: 'speech-2.6-turbo', label: 'MiniMax Speech 2.6 Turbo', tier: 'fast', maxChars: 10_000, verified: true },
    { id: 'speech-02-hd', label: 'MiniMax Speech 02 HD', tier: 'balanced', maxChars: 10_000, verified: true },
    { id: 'speech-02-turbo', label: 'MiniMax Speech 02 Turbo', tier: 'fast', maxChars: 10_000, verified: true },
  ],
  cartesia: [
    { id: 'sonic-3.6', label: 'Cartesia Sonic 3.6', tier: 'realtime', recommended: true, verified: true },
    { id: 'sonic-3.5', label: 'Cartesia Sonic 3.5', tier: 'realtime', verified: true },
    { id: 'sonic-3', label: 'Cartesia Sonic 3', tier: 'fast', verified: true },
    { id: 'sonic-latest', label: 'Cartesia Sonic (latest)', tier: 'realtime', verified: true },
  ],
  qwen: [
    { id: 'qwen-audio-3.0-tts-plus', label: 'Qwen Audio 3.0 TTS Plus', tier: 'quality', recommended: true, verified: true },
    { id: 'qwen3-tts-flash', label: 'Qwen3 TTS Flash', tier: 'fast', maxChars: 600, verified: true },
    {
      id: 'qwen-audio-3.1-tts-plus',
      label: 'Qwen Audio 3.1 TTS Plus',
      tier: 'quality',
      description: 'Alibaba belgelerinde doğrulanamadı; hesabınızda açıksa çalışır.',
      verified: false,
    },
  ],
  inworld: [
    { id: 'inworld-tts-2', label: 'Inworld Realtime TTS-2', tier: 'realtime', recommended: true, maxChars: 2000, verified: true },
    {
      id: 'inworld-tts-1.5-max',
      label: 'Inworld TTS 1.5 Max',
      tier: 'quality',
      maxChars: 2000,
      description: 'Inworld belgelerinde doğrulanamadı.',
      verified: false,
    },
  ],
  speechify: [
    {
      id: 'simba-3.0',
      label: 'Speechify Simba 3.0',
      tier: 'balanced',
      languages: ['en', 'de', 'es', 'fr', 'it', 'pt'],
      maxChars: 2000,
      verified: true,
    },
    {
      id: 'simba-3.2',
      label: 'Speechify Simba 3.2 (yalnız İngilizce)',
      tier: 'realtime',
      languages: ['en'],
      maxChars: 2000,
      recommended: true,
      verified: true,
    },
    {
      id: 'simba-3.5',
      label: 'Speechify Simba 3.5',
      tier: 'quality',
      maxChars: 2000,
      description: 'Güncel API başvuru sayfası yalnız 3.0 ve 3.2 değerlerini listeliyor.',
      verified: false,
    },
  ],
};

/**
 * Parses TTS_EXTRA_MODELS ("elevenlabs:eleven_v5, minimax:speech-3.0-hd") so a
 * vendor's new model can be offered the day it ships, without a release.
 */
export function parseExtraModels(raw: string | undefined): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  if (!raw) return out;
  for (const part of raw.split(/[\s,;]+/)) {
    const idx = part.indexOf(':');
    if (idx <= 0) continue;
    const provider = part.slice(0, idx).trim().toLowerCase();
    const model = part.slice(idx + 1).trim();
    if (!/^[a-z0-9_-]{2,32}$/.test(provider) || !isSafeModelId(model)) continue;
    (out[provider] ??= []).push(model);
  }
  return out;
}

export function defaultModelFromEnv(env: TtsContext['env'], provider: string): string | undefined {
  const raw = env[`TTS_DEFAULT_MODEL_${provider.toUpperCase()}`]?.trim();
  return raw && isSafeModelId(raw) ? raw : undefined;
}

/**
 * Merges live models (from the vendor), the registry and env extras. A live
 * entry wins for its id but keeps the registry's labels and flags.
 */
export function mergeModels(
  provider: string,
  env: TtsContext['env'],
  live: TtsModelInfo[] = []
): TtsModelInfo[] {
  const byId = new Map<string, TtsModelInfo>();
  for (const entry of TTS_MODEL_REGISTRY[provider] ?? []) {
    byId.set(entry.id, { ...entry, source: 'registry' });
  }
  for (const model of live) {
    const known = byId.get(model.id);
    byId.set(
      model.id,
      known
        ? {
            ...known,
            languages: model.languages?.length ? model.languages : known.languages,
            maxChars: model.maxChars ?? known.maxChars,
            description: known.description ?? model.description,
            verified: true,
            source: 'live',
          }
        : { ...model, verified: true, source: 'live' }
    );
  }
  for (const id of parseExtraModels(env.TTS_EXTRA_MODELS)[provider] ?? []) {
    if (!byId.has(id)) byId.set(id, { id, label: id, source: 'env', verified: false });
  }
  const tierOrder = ['quality', 'expressive', 'balanced', 'realtime', 'fast'];
  return [...byId.values()].sort((a, b) => {
    if (Boolean(b.recommended) !== Boolean(a.recommended)) return b.recommended ? 1 : -1;
    const ta = tierOrder.indexOf(a.tier ?? 'balanced');
    const tb = tierOrder.indexOf(b.tier ?? 'balanced');
    return ta - tb;
  });
}
