import { TtsError, type TtsProviderAdapter, type TtsVoiceInfo } from '../types';
import { ensureAudio, hasEnvKey, isSafeModelId, isSafeVoiceId, readJson, requireKey, vendorFetch } from '../util';

const PROVIDER = 'Speechify';
const API = 'https://api.speechify.ai';

export function createSpeechifyAdapter(): TtsProviderAdapter {
  const adapter: TtsProviderAdapter = {
    id: 'speechify',
    label: PROVIDER,
    envKeys: ['SPEECHIFY_API_KEY'],
    defaultModel: 'simba-3.0',
    defaultVoiceId: 'geffen_32',
    capabilities: {
      voiceList: true,
      voiceClone: false,
      voiceDesign: false,
      voiceChanger: false,
      emotion: false,
      voiceSettings: false,
      multiSpeaker: false,
    },
    isConfigured: (env) => hasEnvKey(env, 'SPEECHIFY_API_KEY'),

    async listVoices(ctx, opts): Promise<TtsVoiceInfo[]> {
      const key = requireKey(adapter, ctx.env);
      const qs = new URLSearchParams({ limit: '200' });
      if (opts.language?.trim()) qs.set('locale', opts.language.trim().slice(0, 12));
      const resp = await vendorFetch(ctx, PROVIDER, `${API}/v1/voices?${qs}`, {
        headers: { Authorization: `Bearer ${key}` },
      }, 20_000);
      const data = await readJson<{
        voices?: Array<{ id?: string; display_name?: string; gender?: string; locale?: string; type?: string; preview_audio?: string }>;
      }>(resp, PROVIDER);
      const q = opts.search?.trim().toLowerCase();
      return (data.voices ?? [])
        .filter((v) => isSafeVoiceId(v.id))
        .map((v) => ({
          id: v.id as string,
          name: v.display_name || (v.id as string),
          gender: v.gender,
          language: v.locale,
          isCustom: v.type === 'personal',
          previewUrl: v.preview_audio?.startsWith('https://') ? v.preview_audio : undefined,
        }))
        .filter((v) => !q || v.id.toLowerCase().includes(q) || v.name.toLowerCase().includes(q));
    },

    async synthesize(input, ctx) {
      const key = requireKey(adapter, ctx.env);
      const model = isSafeModelId(input.model) ? input.model : adapter.defaultModel;
      const voiceId = input.voiceId?.trim() || adapter.defaultVoiceId!;
      if (!isSafeVoiceId(voiceId)) {
        throw new TtsError('Geçersiz Speechify ses kimliği.', { status: 400, code: 'BAD_VOICE', provider: PROVIDER });
      }
      const text =
        input.mode === 'dual' && input.secondText?.trim()
          ? `${input.text}\n${input.secondText.trim()}`
          : input.text;
      if (text.length > 2000) {
        throw new TtsError('Speechify tek istekte en fazla 2000 karakter okur.', {
          status: 400,
          code: 'TEXT_TOO_LONG',
          provider: PROVIDER,
        });
      }
      const body: Record<string, unknown> = {
        input: text,
        voice_id: voiceId,
        model,
        audio_format: 'mp3',
        // Speechify docs: numbers and dates read as words; same loudness for every utterance.
        options: { text_normalization: true, loudness_normalization: true },
      };
      if (input.language?.trim()) body.language = input.language.trim();
      const resp = await vendorFetch(ctx, PROVIDER, `${API}/v1/audio/speech`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await readJson<{ audio_data?: string; audio_format?: string }>(resp, PROVIDER);
      const audio = ensureAudio(Buffer.from(data.audio_data || '', 'base64'), PROVIDER);
      const mimeType = data.audio_format === 'wav' ? 'audio/wav' : 'audio/mpeg';
      return { audio, mimeType, modelUsed: model, voiceUsed: voiceId };
    },
  };
  return adapter;
}
