import { getEmotion, toneSpeed } from '../emotions';
import { TtsError, type TtsProviderAdapter, type TtsVoiceInfo } from '../types';
import { baseLanguage, clamp, ensureAudio, hasEnvKey, isSafeModelId, isSafeVoiceId, readJson, requireKey, vendorFetch } from '../util';

const PROVIDER = 'MiniMax';
const HOSTS = new Set(['https://api.minimax.io', 'https://api.minimaxi.com']);

/** MiniMax `language_boost` names for the studio's common languages. */
const LANGUAGE_BOOST: Record<string, string> = {
  tr: 'Turkish',
  en: 'English',
  de: 'German',
  fr: 'French',
  es: 'Spanish',
  it: 'Italian',
  pt: 'Portuguese',
  ru: 'Russian',
  ar: 'Arabic',
  zh: 'Chinese',
  ja: 'Japanese',
  ko: 'Korean',
  nl: 'Dutch',
  pl: 'Polish',
  uk: 'Ukrainian',
  hi: 'Hindi',
  id: 'Indonesian',
  vi: 'Vietnamese',
};

function apiBase(env: Record<string, string | undefined>): string {
  const wanted = (env.MINIMAX_API_HOST || '').trim().replace(/\/+$/, '');
  return HOSTS.has(wanted) ? wanted : 'https://api.minimax.io';
}

interface MinimaxBaseResp {
  base_resp?: { status_code?: number; status_msg?: string };
}

function checkBaseResp(data: MinimaxBaseResp): void {
  const code = data.base_resp?.status_code;
  if (typeof code === 'number' && code !== 0) {
    throw new TtsError(`${PROVIDER} hata ${code}: ${(data.base_resp?.status_msg || '').slice(0, 200)}`, {
      status: code === 1002 ? 429 : 502,
      code: 'PROVIDER_ERROR',
      provider: PROVIDER,
    });
  }
}

export function createMiniMaxAdapter(): TtsProviderAdapter {
  const adapter: TtsProviderAdapter = {
    id: 'minimax',
    label: PROVIDER,
    envKeys: ['MINIMAX_API_KEY'],
    defaultModel: 'speech-2.8-hd',
    // System voice used in MiniMax's own API examples; pick another from the voice list.
    defaultVoiceId: 'male-qn-qingse',
    capabilities: {
      voiceList: true,
      voiceClone: false,
      voiceDesign: false,
      voiceChanger: false,
      emotion: true,
      voiceSettings: false,
      multiSpeaker: false,
    },
    isConfigured: (env) => hasEnvKey(env, 'MINIMAX_API_KEY'),

    async listVoices(ctx, opts): Promise<TtsVoiceInfo[]> {
      const key = requireKey(adapter, ctx.env);
      const resp = await vendorFetch(ctx, PROVIDER, `${apiBase(ctx.env)}/v1/get_voice`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ voice_type: 'all' }),
      }, 20_000);
      const data = await readJson<
        MinimaxBaseResp & {
          system_voice?: Array<{ voice_id?: string; voice_name?: string; description?: string[] | string }>;
          voice_cloning?: Array<{ voice_id?: string; voice_name?: string }>;
        }
      >(resp, PROVIDER);
      checkBaseResp(data);
      const q = opts.search?.trim().toLowerCase();
      const all: TtsVoiceInfo[] = [
        ...(data.voice_cloning ?? []).map((v) => ({
          id: v.voice_id || '',
          name: v.voice_name || v.voice_id || '',
          isCustom: true,
        })),
        ...(data.system_voice ?? []).map((v) => ({
          id: v.voice_id || '',
          name: v.voice_name || v.voice_id || '',
          description: Array.isArray(v.description) ? v.description.join(' ') : v.description,
        })),
      ];
      return all
        .filter((v) => isSafeVoiceId(v.id))
        .filter((v) => !q || v.id.toLowerCase().includes(q) || v.name.toLowerCase().includes(q));
    },

    async synthesize(input, ctx) {
      const key = requireKey(adapter, ctx.env);
      const model = isSafeModelId(input.model) ? input.model : adapter.defaultModel;
      const voiceId = input.voiceId?.trim() || adapter.defaultVoiceId!;
      if (!isSafeVoiceId(voiceId)) {
        throw new TtsError('Geçersiz MiniMax ses kimliği.', { status: 400, code: 'BAD_VOICE', provider: PROVIDER });
      }
      const text =
        input.mode === 'dual' && input.secondText?.trim()
          ? `${input.text}\n${input.secondText.trim()}`
          : input.text;
      const voiceSetting: Record<string, unknown> = {
        voice_id: voiceId,
        speed: clamp(toneSpeed(input.tone, input.speed), 0.5, 2, 1),
        vol: 1,
        pitch: input.tone === 'deep' ? -2 : input.tone === 'bright' ? 2 : 0,
      };
      const emotion = getEmotion(input.emotion).minimaxEmotion;
      if (emotion) voiceSetting.emotion = emotion;
      const lang = baseLanguage(input.language);

      const resp = await vendorFetch(ctx, PROVIDER, `${apiBase(ctx.env)}/v1/t2a_v2`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          text,
          stream: false,
          voice_setting: voiceSetting,
          audio_setting: { format: 'mp3', sample_rate: 32000, bitrate: 128000, channel: 1 },
          language_boost: (lang && LANGUAGE_BOOST[lang]) || 'auto',
          output_format: 'hex',
          // MiniMax docs: 'basic' is the recommended text normalization for most requests.
          text_normalization_mode: 'basic',
        }),
      });
      const data = await readJson<MinimaxBaseResp & { data?: { audio?: string } }>(resp, PROVIDER);
      checkBaseResp(data);
      const hex = data.data?.audio || '';
      if (!/^[0-9a-fA-F]*$/.test(hex)) {
        throw new TtsError(`${PROVIDER} beklenmeyen ses biçimi döndürdü.`, {
          status: 502,
          code: 'PROVIDER_BAD_RESPONSE',
          provider: PROVIDER,
        });
      }
      const audio = ensureAudio(Buffer.from(hex, 'hex'), PROVIDER);
      return { audio, mimeType: 'audio/mpeg', modelUsed: model, voiceUsed: voiceId };
    },
  };
  return adapter;
}
