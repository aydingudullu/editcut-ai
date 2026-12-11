import { toneSpeed } from '../emotions';
import { TtsError, type TtsProviderAdapter, type TtsVoiceInfo } from '../types';
import { baseLanguage, clamp, ensureAudio, hasEnvKey, isSafeModelId, isSafeVoiceId, readJson, requireKey, vendorFetch } from '../util';

const PROVIDER = 'Inworld';

/** Inworld takes a BCP-47 tag such as "tr-TR"; a bare language code is passed as is. */
function inworldLanguage(lang?: string): string | undefined {
  const t = lang?.trim();
  return t && /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/.test(t) ? t : undefined;
}
const API = 'https://api.inworld.ai';

export function createInworldAdapter(): TtsProviderAdapter {
  const adapter: TtsProviderAdapter = {
    id: 'inworld',
    label: PROVIDER,
    // Inworld hands out an already base64-encoded key for HTTP Basic auth.
    envKeys: ['INWORLD_API_KEY'],
    defaultModel: 'inworld-tts-2',
    defaultVoiceId: 'Alex',
    capabilities: {
      voiceList: true,
      voiceClone: false,
      voiceDesign: false,
      voiceChanger: false,
      emotion: false,
      voiceSettings: false,
      multiSpeaker: false,
    },
    isConfigured: (env) => hasEnvKey(env, 'INWORLD_API_KEY'),

    async listVoices(ctx, opts): Promise<TtsVoiceInfo[]> {
      const key = requireKey(adapter, ctx.env);
      const lang = baseLanguage(opts.language);
      const qs = lang ? `?filter=${encodeURIComponent(`language=${lang}`)}` : '';
      const resp = await vendorFetch(ctx, PROVIDER, `${API}/tts/v1/voices${qs}`, {
        headers: { Authorization: `Basic ${key}` },
      }, 20_000);
      const data = await readJson<{
        voices?: Array<{ voiceId?: string; displayName?: string; description?: string; languages?: string[]; isCustom?: boolean }>;
      }>(resp, PROVIDER);
      const q = opts.search?.trim().toLowerCase();
      return (data.voices ?? [])
        .filter((v) => isSafeVoiceId(v.voiceId))
        .map((v) => ({
          id: v.voiceId as string,
          name: v.displayName || (v.voiceId as string),
          description: v.description,
          language: v.languages?.[0],
          isCustom: Boolean(v.isCustom),
        }))
        .filter((v) => !q || v.id.toLowerCase().includes(q) || v.name.toLowerCase().includes(q));
    },

    async synthesize(input, ctx) {
      const key = requireKey(adapter, ctx.env);
      const model = isSafeModelId(input.model) ? input.model : adapter.defaultModel;
      const voiceId = input.voiceId?.trim() || adapter.defaultVoiceId!;
      if (!isSafeVoiceId(voiceId)) {
        throw new TtsError('Geçersiz Inworld ses kimliği.', { status: 400, code: 'BAD_VOICE', provider: PROVIDER });
      }
      const text =
        input.mode === 'dual' && input.secondText?.trim()
          ? `${input.text}\n${input.secondText.trim()}`
          : input.text;
      if (text.length > 2000) {
        throw new TtsError('Inworld tek istekte en fazla 2000 karakter okur.', {
          status: 400,
          code: 'TEXT_TOO_LONG',
          provider: PROVIDER,
        });
      }
      const resp = await vendorFetch(ctx, PROVIDER, `${API}/tts/v1/voice`, {
        method: 'POST',
        headers: { Authorization: `Basic ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text,
          voiceId,
          modelId: model,
          ...(inworldLanguage(input.language) ? { language: inworldLanguage(input.language) } : {}),
          audioConfig: {
            audioEncoding: 'MP3',
            speakingRate: clamp(toneSpeed(input.tone, input.speed), 0.5, 1.5, 1),
          },
        }),
      });
      const data = await readJson<{ audioContent?: string }>(resp, PROVIDER);
      const audio = ensureAudio(Buffer.from(data.audioContent || '', 'base64'), PROVIDER);
      return { audio, mimeType: 'audio/mpeg', modelUsed: model, voiceUsed: voiceId };
    },
  };
  return adapter;
}
