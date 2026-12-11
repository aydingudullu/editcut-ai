import { getEmotion, toneSpeed } from '../emotions';
import { TTS_MODEL_REGISTRY } from '../modelRegistry';
import {
  TtsError,
  type TtsAlignment,
  type TtsAudioResult,
  type TtsContext,
  type TtsModelInfo,
  type TtsProviderAdapter,
  type TtsSynthesisInput,
  type TtsVoiceInfo,
  type TtsVoiceSettings,
} from '../types';
import {
  clamp,
  ensureAudio,
  hasEnvKey,
  isSafeModelId,
  isSafeVoiceId,
  readJson,
  requireKey,
  vendorFetch,
} from '../util';

const API = 'https://api.elevenlabs.io';
const PROVIDER = 'ElevenLabs';
const DEFAULT_VOICE = '21m00Tcm4TlvDq8ikWAM'; // "Rachel", a premade library voice
const OUTPUT_FORMAT = 'mp3_44100_128';

interface ElevenModel {
  model_id: string;
  name?: string;
  description?: string;
  can_do_text_to_speech?: boolean;
  requires_alpha_access?: boolean;
  maximum_text_length_per_request?: number;
  languages?: Array<{ language_id?: string; name?: string }>;
}

const VOICE_PAGE_LIMIT = 5;

interface ElevenVoice {
  voice_id: string;
  name?: string;
  category?: string;
  description?: string;
  preview_url?: string;
  labels?: Record<string, string>;
}

function supportsAudioTags(model: string): boolean {
  const known = TTS_MODEL_REGISTRY.elevenlabs.find((m) => m.id === model);
  if (known) return Boolean(known.supportsAudioTags);
  // New generations (v3 and later) read audio tags; v2 and flash models speak them aloud.
  const m = /^eleven_v(\d+)/.exec(model);
  return Boolean(m && Number(m[1]) >= 3);
}

/** Request stitching is documented as unavailable for Eleven v3. */
export function supportsRequestStitching(model: string): boolean {
  return model !== 'eleven_v3';
}

/** language_code is documented as unsupported on multilingual_v2; other models ignore unknown codes. */
function supportsLanguageCode(model: string): boolean {
  return !/multilingual_v2/.test(model);
}

/**
 * Body for POST /v1/text-to-speech/{voice_id}[/with-timestamps], with the continuity fields from
 * ElevenLabs' docs: previous_text / next_text, previous_request_ids (not on v3), seed,
 * apply_text_normalization and language_code.
 */
export function buildElevenTtsBody(model: string, text: string, input: TtsSynthesisInput): Record<string, unknown> {
  const body: Record<string, unknown> = {
    text,
    model_id: model,
    voice_settings: buildElevenVoiceSettings(model, input),
    apply_text_normalization: 'auto',
  };
  const c = input.continuity;
  const ids = c?.previousRequestIds?.slice(-3) ?? [];
  if (ids.length > 0 && supportsRequestStitching(model)) {
    // The docs say request ids take precedence over previous_text when both are sent.
    body.previous_request_ids = ids;
  } else if (c?.previousText) {
    body.previous_text = c.previousText;
  }
  if (c?.nextText) body.next_text = c.nextText;
  if (typeof c?.seed === 'number') body.seed = c.seed;
  const lang = input.language?.trim().toLowerCase().split(/[-_]/)[0];
  if (lang && /^[a-z]{2}$/.test(lang) && supportsLanguageCode(model)) body.language_code = lang;
  return body;
}

function supportsCloneStrength(model: string): boolean {
  const m = /^eleven_v(\d+)/.exec(model);
  return Boolean(m && Number(m[1]) >= 4);
}

export function buildElevenVoiceSettings(
  model: string,
  input: Pick<TtsSynthesisInput, 'emotion' | 'tone' | 'speed' | 'voiceSettings'>
): Record<string, unknown> {
  const emo = getEmotion(input.emotion);
  const vs: TtsVoiceSettings = input.voiceSettings ?? {};
  const settings: Record<string, unknown> = {
    stability: clamp(vs.stability, 0, 1, emo.elevenStability),
    similarity_boost: clamp(vs.similarityBoost, 0, 1, 0.78),
    style: clamp(vs.style, 0, 1, emo.elevenStyle),
    use_speaker_boost: vs.useSpeakerBoost ?? true,
    speed: clamp(toneSpeed(input.tone, input.speed), 0.7, 1.2, 1),
  };
  if (supportsCloneStrength(model) && typeof vs.cloneStrength === 'number') {
    settings.clone_strength = clamp(vs.cloneStrength, 0, 1, 0);
  }
  return settings;
}

function parseAlignment(raw: {
  characters?: unknown;
  character_start_times_seconds?: unknown;
  character_end_times_seconds?: unknown;
} | undefined): TtsAlignment | undefined {
  if (!raw) return undefined;
  const chars = raw.characters;
  const starts = raw.character_start_times_seconds;
  const ends = raw.character_end_times_seconds;
  if (!Array.isArray(chars) || !Array.isArray(starts) || !Array.isArray(ends)) return undefined;
  const n = chars.length;
  if (n === 0 || n > 20000 || starts.length !== n || ends.length !== n) return undefined;
  const okNum = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v < 3600;
  if (!chars.every((c) => typeof c === 'string') || !starts.every(okNum) || !ends.every(okNum)) return undefined;
  return { characters: chars as string[], startTimes: starts as number[], endTimes: ends as number[] };
}

export function createElevenLabsAdapter(): TtsProviderAdapter {
  const adapter: TtsProviderAdapter = {
    id: 'elevenlabs',
    label: PROVIDER,
    envKeys: ['ELEVENLABS_API_KEY'],
    defaultModel: 'eleven_v4',
    defaultVoiceId: DEFAULT_VOICE,
    capabilities: {
      voiceList: true,
      voiceClone: true,
      voiceDesign: true,
      voiceChanger: true,
      emotion: true,
      voiceSettings: true,
      multiSpeaker: false,
    },
    isConfigured: (env) => hasEnvKey(env, 'ELEVENLABS_API_KEY'),

    async listLiveModels(ctx: TtsContext): Promise<TtsModelInfo[]> {
      const key = requireKey(adapter, ctx.env);
      const resp = await vendorFetch(ctx, PROVIDER, `${API}/v1/models`, {
        headers: { 'xi-api-key': key, Accept: 'application/json' },
      }, 20_000);
      const models = await readJson<ElevenModel[]>(resp, PROVIDER);
      if (!Array.isArray(models)) return [];
      return models
        .filter((m) => m && isSafeModelId(m.model_id) && m.can_do_text_to_speech !== false)
        .filter((m) => !m.requires_alpha_access)
        .map((m) => ({
          id: m.model_id,
          label: m.name || m.model_id,
          description: m.description,
          languages: (m.languages ?? [])
            .map((l) => (l.language_id || '').toLowerCase())
            .filter(Boolean),
          maxChars: m.maximum_text_length_per_request,
          supportsAudioTags: supportsAudioTags(m.model_id),
          source: 'live' as const,
        }));
    },

    async listVoices(ctx, opts): Promise<TtsVoiceInfo[]> {
      const key = requireKey(adapter, ctx.env);
      // "My voices": premade, cloned, designed and the library voices the user
      // added. Up to five pages so large accounts don't lose their clones.
      const all: ElevenVoice[] = [];
      let pageToken: string | undefined;
      for (let page = 0; page < VOICE_PAGE_LIMIT; page++) {
        const qs = new URLSearchParams({ page_size: '100' });
        if (opts.search?.trim()) qs.set('search', opts.search.trim().slice(0, 80));
        if (pageToken) qs.set('next_page_token', pageToken);
        const resp = await vendorFetch(ctx, PROVIDER, `${API}/v2/voices?${qs}`, {
          headers: { 'xi-api-key': key, Accept: 'application/json' },
        }, 20_000);
        const data = await readJson<{ voices?: ElevenVoice[]; has_more?: boolean; next_page_token?: string | null }>(
          resp,
          PROVIDER
        );
        all.push(...(data.voices ?? []));
        const next = typeof data.next_page_token === 'string' ? data.next_page_token : '';
        if (!data.has_more || !/^[A-Za-z0-9_\-=.]{1,200}$/.test(next)) break;
        pageToken = next;
      }
      const seen = new Set<string>();
      return all
        .filter((v) => isSafeVoiceId(v.voice_id) && !seen.has(v.voice_id) && Boolean(seen.add(v.voice_id)))
        .map((v) => ({
          id: v.voice_id,
          name: v.name || v.voice_id,
          category: v.category,
          description: v.description || [v.labels?.accent, v.labels?.description].filter(Boolean).join(' · ') || undefined,
          gender: v.labels?.gender,
          language: v.labels?.language,
          isCustom: v.category === 'cloned' || v.category === 'generated' || v.category === 'professional',
          previewUrl: v.preview_url?.startsWith('https://') ? v.preview_url : undefined,
        }));
    },

    async synthesize(input, ctx): Promise<TtsAudioResult> {
      const key = requireKey(adapter, ctx.env);
      const model = isSafeModelId(input.model) ? input.model : adapter.defaultModel;
      const voiceId = input.voiceId?.trim() || DEFAULT_VOICE;
      if (!isSafeVoiceId(voiceId)) {
        throw new TtsError('Geçersiz ElevenLabs ses kimliği.', { status: 400, code: 'BAD_VOICE', provider: PROVIDER });
      }
      const raw =
        input.mode === 'dual' && input.secondText?.trim()
          ? `${input.text}\n${input.secondText.trim()}`
          : input.text;
      const tag = getEmotion(input.emotion).elevenTag;
      const text = tag && supportsAudioTags(model) ? `${tag} ${raw}` : raw;

      const body = buildElevenTtsBody(model, text, input);
      const path = input.wantAlignment ? '/with-timestamps' : '';
      const resp = await vendorFetch(
        ctx,
        PROVIDER,
        `${API}/v1/text-to-speech/${encodeURIComponent(voiceId)}${path}?output_format=${OUTPUT_FORMAT}`,
        {
          method: 'POST',
          headers: {
            'xi-api-key': key,
            'Content-Type': 'application/json',
            Accept: input.wantAlignment ? 'application/json' : 'audio/mpeg',
          },
          body: JSON.stringify(body),
        }
      );
      const requestId = resp.headers.get('request-id')?.trim() || undefined;
      if (input.wantAlignment) {
        const data = await readJson<{
          audio_base64?: string;
          alignment?: {
            characters?: unknown;
            character_start_times_seconds?: unknown;
            character_end_times_seconds?: unknown;
          };
        }>(resp, PROVIDER);
        const audio = ensureAudio(Buffer.from(data.audio_base64 || '', 'base64'), PROVIDER);
        return {
          audio,
          mimeType: 'audio/mpeg',
          modelUsed: model,
          voiceUsed: voiceId,
          requestId,
          alignment: parseAlignment(data.alignment),
        };
      }
      const audio = ensureAudio(Buffer.from(await resp.arrayBuffer()), PROVIDER);
      return { audio, mimeType: 'audio/mpeg', modelUsed: model, voiceUsed: voiceId, requestId };
    },

    async cloneVoice(input, ctx) {
      const key = requireKey(adapter, ctx.env);
      const form = new FormData();
      form.append('name', input.name);
      if (input.description) form.append('description', input.description);
      form.append('remove_background_noise', String(Boolean(input.removeBackgroundNoise)));
      if (input.labels && Object.keys(input.labels).length > 0) {
        form.append('labels', JSON.stringify(input.labels));
      }
      for (const file of input.files) {
        form.append('files', new Blob([new Uint8Array(file.data)], { type: file.mimeType }), file.name);
      }
      const resp = await vendorFetch(ctx, PROVIDER, `${API}/v1/voices/add`, {
        method: 'POST',
        headers: { 'xi-api-key': key },
        body: form,
      }, 120_000);
      const data = await readJson<{ voice_id?: string; requires_verification?: boolean }>(resp, PROVIDER);
      if (!data.voice_id || !isSafeVoiceId(data.voice_id)) {
        throw new TtsError('ElevenLabs ses klonunu oluşturamadı (yanıtta ses kimliği yok).', {
          status: 502,
          code: 'PROVIDER_BAD_RESPONSE',
          provider: PROVIDER,
        });
      }
      return { voiceId: data.voice_id, name: input.name };
    },

    async designVoice(input, ctx) {
      const key = requireKey(adapter, ctx.env);
      const model = input.model === 'eleven_ttv_v3' ? 'eleven_ttv_v3' : 'eleven_multilingual_ttv_v2';
      const body: Record<string, unknown> = {
        voice_description: input.description,
        model_id: model,
      };
      const sample = input.text?.trim();
      if (sample && sample.length >= 100) {
        body.text = sample.slice(0, 1000);
      } else {
        body.auto_generate_text = true;
      }
      if (typeof input.guidanceScale === 'number') body.guidance_scale = clamp(input.guidanceScale, 0, 100, 5);
      if (typeof input.loudness === 'number') body.loudness = clamp(input.loudness, -1, 1, 0.5);
      if (typeof input.seed === 'number' && Number.isInteger(input.seed)) body.seed = input.seed;

      const resp = await vendorFetch(
        ctx,
        PROVIDER,
        `${API}/v1/text-to-voice/design?output_format=${OUTPUT_FORMAT}`,
        {
          method: 'POST',
          headers: { 'xi-api-key': key, 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
        120_000
      );
      const data = await readJson<{
        previews?: Array<{
          generated_voice_id?: string;
          audio_base_64?: string;
          media_type?: string;
          duration_secs?: number;
          language?: string;
        }>;
      }>(resp, PROVIDER);
      return (data.previews ?? [])
        .filter((p) => p.generated_voice_id && p.audio_base_64)
        .map((p) => ({
          generatedVoiceId: p.generated_voice_id as string,
          audioBase64: p.audio_base_64 as string,
          mimeType: p.media_type || 'audio/mpeg',
          durationSecs: p.duration_secs,
          language: p.language,
        }));
    },

    async saveDesignedVoice(input, ctx) {
      const key = requireKey(adapter, ctx.env);
      if (!isSafeVoiceId(input.generatedVoiceId)) {
        throw new TtsError('Geçersiz önizleme kimliği.', { status: 400, code: 'BAD_VOICE', provider: PROVIDER });
      }
      const resp = await vendorFetch(ctx, PROVIDER, `${API}/v1/text-to-voice`, {
        method: 'POST',
        headers: { 'xi-api-key': key, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          voice_name: input.name,
          voice_description: input.description,
          generated_voice_id: input.generatedVoiceId,
        }),
      });
      const data = await readJson<{ voice_id?: string; name?: string }>(resp, PROVIDER);
      if (!data.voice_id || !isSafeVoiceId(data.voice_id)) {
        throw new TtsError('ElevenLabs tasarlanan sesi kaydedemedi.', {
          status: 502,
          code: 'PROVIDER_BAD_RESPONSE',
          provider: PROVIDER,
        });
      }
      return { voiceId: data.voice_id, name: data.name || input.name };
    },

    async changeVoice(input, ctx) {
      const key = requireKey(adapter, ctx.env);
      if (!isSafeVoiceId(input.voiceId)) {
        throw new TtsError('Geçersiz ElevenLabs ses kimliği.', { status: 400, code: 'BAD_VOICE', provider: PROVIDER });
      }
      const model = isSafeModelId(input.model) ? input.model : 'eleven_multilingual_sts_v2';
      const form = new FormData();
      form.append('audio', new Blob([new Uint8Array(input.audio)], { type: input.mimeType }), 'source-audio');
      form.append('model_id', model);
      form.append('remove_background_noise', String(Boolean(input.removeBackgroundNoise)));
      if (input.voiceSettings) {
        form.append(
          'voice_settings',
          JSON.stringify({
            stability: clamp(input.voiceSettings.stability, 0, 1, 0.5),
            similarity_boost: clamp(input.voiceSettings.similarityBoost, 0, 1, 0.75),
            style: clamp(input.voiceSettings.style, 0, 1, 0),
            use_speaker_boost: input.voiceSettings.useSpeakerBoost ?? true,
          })
        );
      }
      const resp = await vendorFetch(
        ctx,
        PROVIDER,
        `${API}/v1/voice-changer/${encodeURIComponent(input.voiceId)}?output_format=${OUTPUT_FORMAT}`,
        { method: 'POST', headers: { 'xi-api-key': key, Accept: 'audio/mpeg' }, body: form },
        180_000
      );
      const audio = ensureAudio(Buffer.from(await resp.arrayBuffer()), PROVIDER);
      return { audio, mimeType: 'audio/mpeg', modelUsed: model, voiceUsed: input.voiceId };
    },
  };
  return adapter;
}
