import { styleDirection } from '../emotions';
import {
  TtsError,
  type TtsAudioResult,
  type TtsProviderAdapter,
  type TtsVoiceInfo,
} from '../types';
import { ensureAudio, hasEnvKey, isSafeModelId, isWav, pcmRateFromMime, pcmToWav } from '../util';

const PROVIDER = 'Gemini TTS';

/** The 30 prebuilt voices listed in Google's speech-generation guide. */
export const GEMINI_VOICES: Array<{ id: string; character: string }> = [
  { id: 'Zephyr', character: 'Bright' },
  { id: 'Puck', character: 'Upbeat' },
  { id: 'Charon', character: 'Informative' },
  { id: 'Kore', character: 'Firm' },
  { id: 'Fenrir', character: 'Excitable' },
  { id: 'Leda', character: 'Youthful' },
  { id: 'Orus', character: 'Firm' },
  { id: 'Aoede', character: 'Breezy' },
  { id: 'Callirrhoe', character: 'Easy-going' },
  { id: 'Autonoe', character: 'Bright' },
  { id: 'Enceladus', character: 'Breathy' },
  { id: 'Iapetus', character: 'Clear' },
  { id: 'Umbriel', character: 'Easy-going' },
  { id: 'Algieba', character: 'Smooth' },
  { id: 'Despina', character: 'Smooth' },
  { id: 'Erinome', character: 'Clear' },
  { id: 'Algenib', character: 'Gravelly' },
  { id: 'Rasalgethi', character: 'Informative' },
  { id: 'Laomedeia', character: 'Upbeat' },
  { id: 'Achernar', character: 'Soft' },
  { id: 'Alnilam', character: 'Firm' },
  { id: 'Schedar', character: 'Even' },
  { id: 'Gacrux', character: 'Mature' },
  { id: 'Pulcherrima', character: 'Forward' },
  { id: 'Achird', character: 'Friendly' },
  { id: 'Zubenelgenubi', character: 'Casual' },
  { id: 'Sadachbia', character: 'Lively' },
  { id: 'Sadaltager', character: 'Knowledgeable' },
  { id: 'Sulafat', character: 'Warm' },
  { id: 'Vindemiatrix', character: 'Gentle' },
];
const VOICE_IDS = new Set(GEMINI_VOICES.map((v) => v.id));

/** The slice of the @google/genai client this adapter uses, so tests can fake it. */
export interface GeminiTtsClient {
  models: {
    generateContent(params: Record<string, unknown>): Promise<{
      candidates?: Array<{
        content?: { parts?: Array<{ inlineData?: { data?: string; mimeType?: string } }> };
      }>;
    }>;
  };
}

function pickVoice(id: string | undefined, fallback: string): string {
  return id && VOICE_IDS.has(id) ? id : fallback;
}

function toPlayableAudio(base64: string, mimeType: string | undefined): { audio: Buffer; mimeType: string } {
  const raw = ensureAudio(Buffer.from(base64, 'base64'), PROVIDER);
  if (isWav(raw)) return { audio: raw, mimeType: 'audio/wav' };
  const rate = pcmRateFromMime(mimeType);
  // Gemini answers with raw 16-bit PCM ("audio/L16;codec=pcm;rate=24000"),
  // which a browser cannot decode until it has a WAV header.
  if (rate || !mimeType || mimeType === 'audio/wav') {
    return { audio: pcmToWav(raw, rate ?? 24_000), mimeType: 'audio/wav' };
  }
  return { audio: raw, mimeType };
}

export function createGeminiAdapter(getClient: () => GeminiTtsClient): TtsProviderAdapter {
  const adapter: TtsProviderAdapter = {
    id: 'gemini',
    label: PROVIDER,
    envKeys: ['GEMINI_API_KEY'],
    defaultModel: 'gemini-3.8-flash-lite-tts',
    defaultVoiceId: 'Kore',
    capabilities: {
      voiceList: true,
      voiceClone: false,
      voiceDesign: false,
      voiceChanger: false,
      emotion: true,
      voiceSettings: false,
      multiSpeaker: true,
    },
    isConfigured: (env) => hasEnvKey(env, 'GEMINI_API_KEY'),

    async listVoices(_ctx, opts): Promise<TtsVoiceInfo[]> {
      const q = opts.search?.trim().toLowerCase();
      return GEMINI_VOICES.filter(
        (v) => !q || v.id.toLowerCase().includes(q) || v.character.toLowerCase().includes(q)
      ).map((v) => ({ id: v.id, name: v.id, description: v.character, language: 'multi' }));
    },

    async synthesize(input, ctx): Promise<TtsAudioResult> {
      if (!adapter.isConfigured(ctx.env)) {
        throw new TtsError('GEMINI_API_KEY tanımlı değil.', { status: 400, code: 'KEY_MISSING', provider: PROVIDER });
      }
      const model = isSafeModelId(input.model) && input.model.includes('tts') ? input.model : adapter.defaultModel;
      const primary = pickVoice(input.voiceId, 'Kore');
      const direction = styleDirection(input.emotion, input.style);
      const client = getClient();

      const dual = input.mode === 'dual' && Boolean(input.secondText?.trim());
      let params: Record<string, unknown>;
      let voiceUsed = primary;
      if (dual) {
        const sp1 = input.speakerOneName?.trim() || 'Speaker1';
        const sp2 = input.speakerTwoName?.trim() || 'Speaker2';
        const secondary = pickVoice(input.secondVoiceId, 'Puck');
        voiceUsed = `${primary} + ${secondary}`;
        params = {
          model,
          contents: [
            {
              role: 'user',
              parts: [
                {
                  text: `${direction ? `TTS the following conversation in this style (${direction}):\n` : ''}${sp1}: ${input.text}\n${sp2}: ${input.secondText!.trim()}`,
                },
              ],
            },
          ],
          config: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              multiSpeakerVoiceConfig: {
                speakerVoiceConfigs: [
                  { speaker: sp1, voiceConfig: { prebuiltVoiceConfig: { voiceName: primary } } },
                  { speaker: sp2, voiceConfig: { prebuiltVoiceConfig: { voiceName: secondary } } },
                ],
              },
            },
          },
        };
      } else {
        params = {
          model,
          contents: [
            {
              role: 'user',
              parts: [{ text: direction ? `Say in this style (${direction}):\n${input.text}` : input.text }],
            },
          ],
          config: {
            responseModalities: ['AUDIO'],
            speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: primary } } },
          },
        };
      }

      let response;
      try {
        response = await client.models.generateContent(params);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        throw new TtsError(`${PROVIDER}: ${msg.slice(0, 280)}`, { status: 502, code: 'PROVIDER_ERROR', provider: PROVIDER });
      }
      const inline = response.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data)?.inlineData;
      if (!inline?.data) {
        throw new TtsError(`${PROVIDER} ses verisi döndürmedi.`, { status: 502, code: 'PROVIDER_EMPTY_AUDIO', provider: PROVIDER });
      }
      const playable = toPlayableAudio(inline.data, inline.mimeType);
      return { ...playable, modelUsed: model, voiceUsed };
    },
  };
  return adapter;
}
