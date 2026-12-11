import { getEmotion, toneSpeed } from '../emotions';
import { TTS_MODEL_REGISTRY } from '../modelRegistry';
import { TtsError, type TtsProviderAdapter } from '../types';
import { baseLanguage, clamp, ensureAudio, hasEnvKey, isSafeModelId, isSafeVoiceId, requireKey, vendorFetch } from '../util';

const PROVIDER = 'Fish Audio';

export function createFishAudioAdapter(): TtsProviderAdapter {
  const adapter: TtsProviderAdapter = {
    id: 'fishaudio',
    label: PROVIDER,
    envKeys: ['FISH_AUDIO_API_KEY'],
    defaultModel: 's3-pro',
    capabilities: {
      voiceList: false,
      voiceClone: false,
      voiceDesign: false,
      voiceChanger: false,
      emotion: true,
      voiceSettings: false,
      multiSpeaker: false,
    },
    isConfigured: (env) => hasEnvKey(env, 'FISH_AUDIO_API_KEY'),

    async synthesize(input, ctx) {
      const key = requireKey(adapter, ctx.env);
      const model = isSafeModelId(input.model) ? input.model : adapter.defaultModel;
      const raw =
        input.mode === 'dual' && input.secondText?.trim()
          ? `${input.text}\n${input.secondText.trim()}`
          : input.text;
      const known = TTS_MODEL_REGISTRY.fishaudio.find((m) => m.id === model);
      const tag = getEmotion(input.emotion).fishTag;
      const text = tag && (known ? known.supportsAudioTags : true) ? `${tag} ${raw}` : raw;

      const body: Record<string, unknown> = {
        text,
        format: 'mp3',
        prosody: {
          speed: clamp(toneSpeed(input.tone, input.speed), 0.5, 2, 1),
          volume: 0,
          // Same loudness for every utterance of a dub.
          normalize_loudness: true,
        },
        // Fish docs: 'normal' is the higher-quality mode, and conditioning on earlier chunks
        // keeps one voice consistent across a long text.
        latency: 'normal',
        normalize: true,
        condition_on_previous_chunks: true,
      };
      const lang = baseLanguage(input.language);
      if (lang) body.language = lang;
      const ref = input.voiceId?.trim();
      if (ref) {
        if (!isSafeVoiceId(ref)) {
          throw new TtsError('Geçersiz Fish Audio referans kimliği.', { status: 400, code: 'BAD_VOICE', provider: PROVIDER });
        }
        body.reference_id = ref;
      }

      const resp = await vendorFetch(ctx, PROVIDER, 'https://api.fish.audio/v1/tts', {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', model },
        body: JSON.stringify(body),
      });
      const audio = ensureAudio(Buffer.from(await resp.arrayBuffer()), PROVIDER);
      return { audio, mimeType: 'audio/mpeg', modelUsed: model, voiceUsed: ref || model };
    },
  };
  return adapter;
}
