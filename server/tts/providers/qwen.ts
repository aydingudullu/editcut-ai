import { TTS_MODEL_REGISTRY } from '../modelRegistry';
import { TtsError, type TtsProviderAdapter } from '../types';
import { baseLanguage, ensureAudio, hasEnvKey, isSafeModelId, isSafeVoiceId, readJson, requireKey, vendorFetch } from '../util';

const PROVIDER = 'Qwen TTS';
const HOSTS = new Set(['https://dashscope-intl.aliyuncs.com', 'https://dashscope.aliyuncs.com']);
const PATH = '/api/v1/services/aigc/multimodal-generation/generation';

/** Qwen `language_type` values; anything else (Turkish included) goes as "Auto". */
const LANGUAGE_TYPE: Record<string, string> = {
  zh: 'Chinese',
  en: 'English',
  de: 'German',
  it: 'Italian',
  pt: 'Portuguese',
  es: 'Spanish',
  ja: 'Japanese',
  ko: 'Korean',
  fr: 'French',
  ru: 'Russian',
};

function apiBase(env: Record<string, string | undefined>): string {
  const wanted = (env.DASHSCOPE_API_HOST || '').trim().replace(/\/+$/, '');
  return HOSTS.has(wanted) ? wanted : 'https://dashscope-intl.aliyuncs.com';
}

/** The audio link Qwen returns must stay on Alibaba Cloud storage over HTTPS. */
export function isAllowedQwenAudioUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && (u.hostname === 'aliyuncs.com' || u.hostname.endsWith('.aliyuncs.com'));
  } catch {
    return false;
  }
}

export function createQwenAdapter(): TtsProviderAdapter {
  const adapter: TtsProviderAdapter = {
    id: 'qwen',
    label: PROVIDER,
    envKeys: ['DASHSCOPE_API_KEY'],
    defaultModel: 'qwen3-tts-flash',
    defaultVoiceId: 'Cherry',
    capabilities: {
      voiceList: false,
      voiceClone: false,
      voiceDesign: false,
      voiceChanger: false,
      emotion: false,
      voiceSettings: false,
      multiSpeaker: false,
    },
    isConfigured: (env) => hasEnvKey(env, 'DASHSCOPE_API_KEY'),

    async synthesize(input, ctx) {
      const key = requireKey(adapter, ctx.env);
      const model = isSafeModelId(input.model) ? input.model : adapter.defaultModel;
      const voice = input.voiceId?.trim() || adapter.defaultVoiceId!;
      if (!isSafeVoiceId(voice)) {
        throw new TtsError('Geçersiz Qwen ses adı.', { status: 400, code: 'BAD_VOICE', provider: PROVIDER });
      }
      const text =
        input.mode === 'dual' && input.secondText?.trim()
          ? `${input.text}\n${input.secondText.trim()}`
          : input.text;
      const max = TTS_MODEL_REGISTRY.qwen.find((m) => m.id === model)?.maxChars;
      if (max && text.length > max) {
        throw new TtsError(`${model} tek istekte en fazla ${max} karakter okur.`, {
          status: 400,
          code: 'TEXT_TOO_LONG',
          provider: PROVIDER,
        });
      }
      const lang = baseLanguage(input.language);

      const resp = await vendorFetch(ctx, PROVIDER, `${apiBase(ctx.env)}${PATH}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          input: { text, voice, language_type: (lang && LANGUAGE_TYPE[lang]) || 'Auto' },
        }),
      });
      const data = await readJson<{
        output?: { audio?: { url?: string; data?: string } };
        code?: string;
        message?: string;
      }>(resp, PROVIDER);
      if (data.code) {
        throw new TtsError(`${PROVIDER}: ${data.code} ${(data.message || '').slice(0, 200)}`, {
          status: 502,
          code: 'PROVIDER_ERROR',
          provider: PROVIDER,
        });
      }
      const inline = data.output?.audio?.data;
      if (inline) {
        return {
          audio: ensureAudio(Buffer.from(inline, 'base64'), PROVIDER),
          mimeType: 'audio/wav',
          modelUsed: model,
          voiceUsed: voice,
        };
      }
      const url = data.output?.audio?.url;
      if (!url || !isAllowedQwenAudioUrl(url)) {
        throw new TtsError(`${PROVIDER} geçerli bir ses bağlantısı döndürmedi.`, {
          status: 502,
          code: 'PROVIDER_BAD_RESPONSE',
          provider: PROVIDER,
        });
      }
      const file = await vendorFetch(ctx, PROVIDER, url, { method: 'GET' }, 60_000);
      const mimeType = file.headers.get('content-type')?.split(';')[0] || 'audio/wav';
      const audio = ensureAudio(Buffer.from(await file.arrayBuffer()), PROVIDER);
      return { audio, mimeType: mimeType.startsWith('audio/') ? mimeType : 'audio/wav', modelUsed: model, voiceUsed: voice };
    },
  };
  return adapter;
}
