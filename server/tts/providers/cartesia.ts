import { toneSpeed } from '../emotions';
import { TtsError, type TtsProviderAdapter, type TtsVoiceInfo } from '../types';
import { baseLanguage, clamp, ensureAudio, hasEnvKey, isSafeModelId, isSafeVoiceId, readJson, requireKey, vendorFetch } from '../util';

const PROVIDER = 'Cartesia';
const API = 'https://api.cartesia.ai';
export const CARTESIA_VERSION = '2026-08-14';

export function createCartesiaAdapter(): TtsProviderAdapter {
  const adapter: TtsProviderAdapter = {
    id: 'cartesia',
    label: PROVIDER,
    envKeys: ['CARTESIA_API_KEY'],
    defaultModel: 'sonic-3.6',
    // "Skylar", the public voice used in Cartesia's API reference.
    defaultVoiceId: 'db6b0ed5-d5d3-463d-ae85-518a07d3c2b4',
    capabilities: {
      voiceList: true,
      voiceClone: false,
      voiceDesign: false,
      voiceChanger: false,
      emotion: false,
      voiceSettings: false,
      multiSpeaker: false,
    },
    isConfigured: (env) => hasEnvKey(env, 'CARTESIA_API_KEY'),

    async listVoices(ctx, opts): Promise<TtsVoiceInfo[]> {
      const key = requireKey(adapter, ctx.env);
      const qs = new URLSearchParams({ limit: '100' });
      if (opts.search?.trim()) qs.set('q', opts.search.trim().slice(0, 80));
      const lang = baseLanguage(opts.language);
      if (lang) qs.set('language', lang);
      const resp = await vendorFetch(ctx, PROVIDER, `${API}/voices?${qs}`, {
        headers: { Authorization: `Bearer ${key}`, 'Cartesia-Version': CARTESIA_VERSION },
      }, 20_000);
      const data = await readJson<{
        data?: Array<{ id?: string; name?: string; description?: string; gender?: string; language?: string; is_owner?: boolean }>;
      }>(resp, PROVIDER);
      return (data.data ?? [])
        .filter((v) => isSafeVoiceId(v.id))
        .map((v) => ({
          id: v.id as string,
          name: v.name || (v.id as string),
          description: v.description,
          gender: v.gender,
          language: v.language,
          isCustom: Boolean(v.is_owner),
        }));
    },

    async synthesize(input, ctx) {
      const key = requireKey(adapter, ctx.env);
      const model = isSafeModelId(input.model) ? input.model : adapter.defaultModel;
      const voiceId = input.voiceId?.trim() || adapter.defaultVoiceId!;
      if (!isSafeVoiceId(voiceId)) {
        throw new TtsError('Geçersiz Cartesia ses kimliği.', { status: 400, code: 'BAD_VOICE', provider: PROVIDER });
      }
      const transcript =
        input.mode === 'dual' && input.secondText?.trim()
          ? `${input.text} ${input.secondText.trim()}`
          : input.text;
      const body: Record<string, unknown> = {
        model_id: model,
        transcript,
        voice: voiceId,
        output_format: { container: 'wav', encoding: 'pcm_s16le', sample_rate: 44100 },
        generation_config: { speed: clamp(toneSpeed(input.tone, input.speed), 0.6, 1.5, 1) },
      };
      const lang = baseLanguage(input.language);
      if (lang) body.language = lang;

      const resp = await vendorFetch(ctx, PROVIDER, `${API}/tts/bytes`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${key}`,
          'Cartesia-Version': CARTESIA_VERSION,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      });
      const audio = ensureAudio(Buffer.from(await resp.arrayBuffer()), PROVIDER);
      return { audio, mimeType: 'audio/wav', modelUsed: model, voiceUsed: voiceId };
    },
  };
  return adapter;
}
