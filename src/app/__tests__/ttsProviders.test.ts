import express from 'express';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  TtsError,
  buildTtsCatalog,
  createTtsRegistry,
  handleAdapterTts,
  mergeModels,
  parseExtraModels,
  registerTtsRoutes,
  resolveVoiceId,
  type FetchLike,
  type GeminiTtsClient,
  type TtsContext,
} from '../../../server/tts';
import { createCartesiaAdapter } from '../../../server/tts/providers/cartesia';
import { buildElevenVoiceSettings, createElevenLabsAdapter } from '../../../server/tts/providers/elevenlabs';
import { createFishAudioAdapter } from '../../../server/tts/providers/fishaudio';
import { GEMINI_VOICES, createGeminiAdapter } from '../../../server/tts/providers/gemini';
import { createInworldAdapter } from '../../../server/tts/providers/inworld';
import { createMiniMaxAdapter } from '../../../server/tts/providers/minimax';
import { createQwenAdapter, isAllowedQwenAudioUrl } from '../../../server/tts/providers/qwen';
import { createSpeechifyAdapter } from '../../../server/tts/providers/speechify';
import { TtlCache, isWav, pcmToWav } from '../../../server/tts/util';

/*
 * Every vendor call here goes to a fake fetch: no test spends API credits.
 */

interface Call {
  url: string;
  init: RequestInit;
}

const FAKE_AUDIO = Buffer.alloc(256, 7);

function fakeFetch(handler: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const fn: FetchLike = async (url, init = {}) => {
    calls.push({ url, init });
    return handler(url, init);
  };
  return { fn, calls };
}

const audioResponse = () => new Response(new Uint8Array(FAKE_AUDIO), { status: 200, headers: { 'Content-Type': 'audio/mpeg' } });
const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function ctxWith(fetchFn: FetchLike, env: Record<string, string> = {}): TtsContext {
  return { fetch: fetchFn, env };
}

function headersOf(call: Call): Record<string, string> {
  return call.init.headers as Record<string, string>;
}

function bodyOf(call: Call): Record<string, unknown> {
  return JSON.parse(String(call.init.body));
}

describe('ElevenLabs adapter', () => {
  const env = { ELEVENLABS_API_KEY: 'xi-test' };

  it('sends v4 with audio tags, voice settings and the key only in the header', async () => {
    const { fn, calls } = fakeFetch(() => audioResponse());
    const res = await createElevenLabsAdapter().synthesize(
      { text: 'Merhaba', model: 'eleven_v4', voiceId: 'AbCdEf123456', emotion: 'whisper', speed: 1.1, voiceSettings: { cloneStrength: 0.2 } },
      ctxWith(fn, env)
    );
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://api.elevenlabs.io/v1/text-to-speech/AbCdEf123456?output_format=mp3_44100_128');
    expect(headersOf(calls[0])['xi-api-key']).toBe('xi-test');
    const body = bodyOf(calls[0]);
    expect(body.text).toBe('[whispers] Merhaba');
    expect(body.model_id).toBe('eleven_v4');
    expect(body.voice_settings).toMatchObject({ speed: 1.1, clone_strength: 0.2, use_speaker_boost: true });
    expect(res.mimeType).toBe('audio/mpeg');
    expect(res.modelUsed).toBe('eleven_v4');
    expect(res.audio.equals(FAKE_AUDIO)).toBe(true);
  });

  it('does not put audio tags into older models that would read them aloud', async () => {
    const { fn, calls } = fakeFetch(() => audioResponse());
    await createElevenLabsAdapter().synthesize(
      { text: 'Selam', model: 'eleven_multilingual_v2', emotion: 'excited' },
      ctxWith(fn, env)
    );
    expect(bodyOf(calls[0]).text).toBe('Selam');
    expect(bodyOf(calls[0]).voice_settings).not.toHaveProperty('clone_strength');
  });

  it('accepts a brand-new model id without a code change', async () => {
    const { fn, calls } = fakeFetch(() => audioResponse());
    await createElevenLabsAdapter().synthesize({ text: 'x', model: 'eleven_v5_preview', emotion: 'sad' }, ctxWith(fn, env));
    expect(bodyOf(calls[0]).model_id).toBe('eleven_v5_preview');
    expect(bodyOf(calls[0]).text).toBe('[sad] x');
  });

  it('clamps voice settings into the vendor range', () => {
    const vs = buildElevenVoiceSettings('eleven_v3', {
      speed: 3,
      voiceSettings: { stability: -1, similarityBoost: 5 },
    });
    expect(vs).toMatchObject({ stability: 0, similarity_boost: 1, speed: 1.2 });
  });

  it('reads the live model list and keeps only text-to-speech models', async () => {
    const { fn, calls } = fakeFetch(() =>
      jsonResponse([
        { model_id: 'eleven_v4', name: 'Eleven v4', can_do_text_to_speech: true, languages: [{ language_id: 'tr' }], maximum_text_length_per_request: 5000 },
        { model_id: 'eleven_multilingual_sts_v2', can_do_text_to_speech: false },
        { model_id: 'eleven_secret', can_do_text_to_speech: true, requires_alpha_access: true },
        { model_id: 'eleven_v5', name: 'Eleven v5', can_do_text_to_speech: true },
      ])
    );
    const live = await createElevenLabsAdapter().listLiveModels!(ctxWith(fn, env));
    expect(calls[0].url).toBe('https://api.elevenlabs.io/v1/models');
    expect(live.map((m) => m.id)).toEqual(['eleven_v4', 'eleven_v5']);
    expect(live[0].languages).toEqual(['tr']);
    expect(live[1].supportsAudioTags).toBe(true);
  });

  it('lists voices from /v2/voices and marks clones as custom', async () => {
    const { fn, calls } = fakeFetch(() =>
      jsonResponse({
        voices: [
          { voice_id: 'premade1234', name: 'Rachel', category: 'premade', preview_url: 'https://x/p.mp3' },
          { voice_id: 'clone567890', name: 'Benim sesim', category: 'cloned' },
          { voice_id: '../evil', name: 'bad' },
        ],
      })
    );
    const voices = await createElevenLabsAdapter().listVoices!(ctxWith(fn, env), { search: 'ra' });
    expect(calls[0].url).toBe('https://api.elevenlabs.io/v2/voices?page_size=100&search=ra');
    expect(voices.map((v) => v.id)).toEqual(['premade1234', 'clone567890']);
    expect(voices[1].isCustom).toBe(true);
  });

  it('follows voice pages so clones past the first 100 are listed', async () => {
    const { fn, calls } = fakeFetch((url) =>
      url.includes('next_page_token=tok2')
        ? jsonResponse({ voices: [{ voice_id: 'clonepage2x', name: 'Klon 2', category: 'cloned' }], has_more: false })
        : jsonResponse({
            voices: [{ voice_id: 'premade1234', name: 'Rachel', category: 'premade' }],
            has_more: true,
            next_page_token: 'tok2',
          })
    );
    const voices = await createElevenLabsAdapter().listVoices!(ctxWith(fn, env), {});
    expect(calls).toHaveLength(2);
    expect(calls[1].url).toBe('https://api.elevenlabs.io/v2/voices?page_size=100&next_page_token=tok2');
    expect(voices.map((v) => v.id)).toEqual(['premade1234', 'clonepage2x']);
    expect(voices[1].isCustom).toBe(true);
  });

  it('stops paging on a malformed page token', async () => {
    const { fn, calls } = fakeFetch(() =>
      jsonResponse({ voices: [{ voice_id: 'premade1234' }], has_more: true, next_page_token: '../../x?y' })
    );
    await createElevenLabsAdapter().listVoices!(ctxWith(fn, env), {});
    expect(calls).toHaveLength(1);
  });

  it('clones a voice through multipart /v1/voices/add', async () => {
    const { fn, calls } = fakeFetch(() => jsonResponse({ voice_id: 'newclone1234' }));
    const res = await createElevenLabsAdapter().cloneVoice!(
      { name: 'Aydın', files: [{ name: 'a.mp3', mimeType: 'audio/mpeg', data: Buffer.alloc(2048) }], removeBackgroundNoise: true },
      ctxWith(fn, env)
    );
    expect(calls[0].url).toBe('https://api.elevenlabs.io/v1/voices/add');
    const form = calls[0].init.body as FormData;
    expect(form.get('name')).toBe('Aydın');
    expect(form.get('remove_background_noise')).toBe('true');
    expect(form.getAll('files')).toHaveLength(1);
    expect(res.voiceId).toBe('newclone1234');
  });

  it('designs voices and saves the chosen preview', async () => {
    const { fn, calls } = fakeFetch((url) =>
      url.includes('/design')
        ? jsonResponse({ previews: [{ generated_voice_id: 'gen123456', audio_base_64: 'AAAA', media_type: 'audio/mpeg' }] })
        : jsonResponse({ voice_id: 'saved123456', name: 'Anlatıcı' })
    );
    const adapter = createElevenLabsAdapter();
    const previews = await adapter.designVoice!({ description: 'Sakin, derin sesli orta yaşlı anlatıcı' }, ctxWith(fn, env));
    expect(bodyOf(calls[0])).toMatchObject({ model_id: 'eleven_multilingual_ttv_v2', auto_generate_text: true });
    expect(previews[0].generatedVoiceId).toBe('gen123456');
    const saved = await adapter.saveDesignedVoice!(
      { generatedVoiceId: 'gen123456', name: 'Anlatıcı', description: 'Sakin, derin sesli orta yaşlı anlatıcı' },
      ctxWith(fn, env)
    );
    expect(calls[1].url).toBe('https://api.elevenlabs.io/v1/text-to-voice');
    expect(saved.voiceId).toBe('saved123456');
  });

  it('changes a voice through /v1/voice-changer', async () => {
    const { fn, calls } = fakeFetch(() => audioResponse());
    const res = await createElevenLabsAdapter().changeVoice!(
      { voiceId: 'target12345', audio: Buffer.alloc(4096), mimeType: 'audio/wav' },
      ctxWith(fn, env)
    );
    expect(calls[0].url).toBe('https://api.elevenlabs.io/v1/voice-changer/target12345?output_format=mp3_44100_128');
    expect((calls[0].init.body as FormData).get('model_id')).toBe('eleven_multilingual_sts_v2');
    expect(res.modelUsed).toBe('eleven_multilingual_sts_v2');
  });

  it('fails clearly without a key and never calls the vendor', async () => {
    const { fn, calls } = fakeFetch(() => audioResponse());
    await expect(createElevenLabsAdapter().synthesize({ text: 'x' }, ctxWith(fn, {}))).rejects.toMatchObject({
      code: 'KEY_MISSING',
      status: 400,
    });
    expect(calls).toHaveLength(0);
  });

  it('maps vendor errors to safe messages', async () => {
    const { fn } = fakeFetch(() => new Response('{"detail":"quota"}', { status: 401 }));
    const err = await createElevenLabsAdapter().synthesize({ text: 'x' }, ctxWith(fn, env)).catch((e) => e);
    expect(err).toBeInstanceOf(TtsError);
    expect(err.code).toBe('PROVIDER_AUTH');
    expect(err.message).not.toContain('xi-test');
    const { fn: limited } = fakeFetch(() => new Response('slow down', { status: 429 }));
    await expect(createElevenLabsAdapter().synthesize({ text: 'x' }, ctxWith(limited, env))).rejects.toMatchObject({ status: 429 });
  });
});

describe('Gemini adapter', () => {
  it('wraps raw PCM in a WAV header and accepts all 30 voices', async () => {
    let seen: Record<string, unknown> = {};
    const client: GeminiTtsClient = {
      models: {
        async generateContent(params) {
          seen = params;
          return {
            candidates: [
              { content: { parts: [{ inlineData: { data: Buffer.alloc(4800).toString('base64'), mimeType: 'audio/L16;codec=pcm;rate=24000' } }] } },
            ],
          };
        },
      },
    };
    const res = await createGeminiAdapter(() => client).synthesize(
      { text: 'Merhaba', voiceId: 'Sulafat', model: 'gemini-3.8-flash-tts', emotion: 'cheerful' },
      ctxWith(fakeFetch(() => audioResponse()).fn, { GEMINI_API_KEY: 'g' })
    );
    expect(GEMINI_VOICES).toHaveLength(30);
    expect(isWav(res.audio)).toBe(true);
    expect(res.audio.readUInt32LE(24)).toBe(24000);
    expect(res.voiceUsed).toBe('Sulafat');
    expect(seen.model).toBe('gemini-3.8-flash-tts');
    expect(JSON.stringify(seen)).toContain('cheerful');
  });

  it('falls back to a known voice for an unknown name', async () => {
    const client: GeminiTtsClient = {
      models: { generateContent: async () => ({ candidates: [{ content: { parts: [{ inlineData: { data: pcmToWav(Buffer.alloc(200)).toString('base64'), mimeType: 'audio/wav' } }] } }] }) },
    };
    const res = await createGeminiAdapter(() => client).synthesize(
      { text: 'x', voiceId: 'NotAVoice' },
      ctxWith(fakeFetch(() => audioResponse()).fn, { GEMINI_API_KEY: 'g' })
    );
    expect(res.voiceUsed).toBe('Kore');
  });
});

describe('other vendor adapters', () => {
  it('Fish Audio sends the model header and reference id', async () => {
    const { fn, calls } = fakeFetch(() => audioResponse());
    await createFishAudioAdapter().synthesize(
      { text: 'Selam', model: 'drama-3', voiceId: 'ref_abc123', emotion: 'angry', language: 'tr-TR' },
      ctxWith(fn, { FISH_AUDIO_API_KEY: 'f' })
    );
    expect(calls[0].url).toBe('https://api.fish.audio/v1/tts');
    expect(headersOf(calls[0])).toMatchObject({ Authorization: 'Bearer f', model: 'drama-3' });
    expect(bodyOf(calls[0])).toMatchObject({ text: '[angry] Selam', reference_id: 'ref_abc123', language: 'tr' });
  });

  it('MiniMax decodes hex audio and sends Turkish language boost', async () => {
    const { fn, calls } = fakeFetch(() =>
      jsonResponse({ data: { audio: FAKE_AUDIO.toString('hex') }, base_resp: { status_code: 0 } })
    );
    const res = await createMiniMaxAdapter().synthesize(
      { text: 'Merhaba', language: 'tr', emotion: 'sad', voiceId: 'Turkish_Voice' },
      ctxWith(fn, { MINIMAX_API_KEY: 'm' })
    );
    expect(calls[0].url).toBe('https://api.minimax.io/v1/t2a_v2');
    expect(bodyOf(calls[0])).toMatchObject({
      model: 'speech-2.8-hd',
      language_boost: 'Turkish',
      output_format: 'hex',
      voice_setting: { voice_id: 'Turkish_Voice', emotion: 'sad' },
    });
    expect(res.audio.equals(FAKE_AUDIO)).toBe(true);
  });

  it('MiniMax surfaces a business error even on HTTP 200', async () => {
    const { fn } = fakeFetch(() => jsonResponse({ base_resp: { status_code: 1004, status_msg: 'auth failed' } }));
    await expect(createMiniMaxAdapter().synthesize({ text: 'x' }, ctxWith(fn, { MINIMAX_API_KEY: 'm' }))).rejects.toMatchObject({
      code: 'PROVIDER_ERROR',
    });
  });

  it('Cartesia sends the version header and voice id', async () => {
    const { fn, calls } = fakeFetch(() => audioResponse());
    const res = await createCartesiaAdapter().synthesize({ text: 'Hello', language: 'en-US' }, ctxWith(fn, { CARTESIA_API_KEY: 'c' }));
    expect(calls[0].url).toBe('https://api.cartesia.ai/tts/bytes');
    expect(headersOf(calls[0])['Cartesia-Version']).toBe('2026-08-14');
    expect(bodyOf(calls[0])).toMatchObject({ model_id: 'sonic-3.6', voice: 'db6b0ed5-d5d3-463d-ae85-518a07d3c2b4', language: 'en' });
    expect(res.mimeType).toBe('audio/wav');
  });

  it('Qwen downloads audio only from Alibaba Cloud storage', async () => {
    const { fn, calls } = fakeFetch((url) =>
      url.includes('dashscope')
        ? jsonResponse({ output: { audio: { url: 'https://dashscope-result.oss-cn-beijing.aliyuncs.com/a.wav' } } })
        : new Response(new Uint8Array(FAKE_AUDIO), { headers: { 'Content-Type': 'audio/wav' } })
    );
    const res = await createQwenAdapter().synthesize({ text: 'Hi', language: 'en' }, ctxWith(fn, { DASHSCOPE_API_KEY: 'q' }));
    expect(bodyOf(calls[0])).toMatchObject({ model: 'qwen3-tts-flash', input: { voice: 'Cherry', language_type: 'English' } });
    expect(calls[1].url).toContain('aliyuncs.com');
    expect(res.mimeType).toBe('audio/wav');
    expect(isAllowedQwenAudioUrl('https://evil.example.com/a.wav')).toBe(false);
    expect(isAllowedQwenAudioUrl('http://x.aliyuncs.com/a.wav')).toBe(false);

    const { fn: bad } = fakeFetch(() => jsonResponse({ output: { audio: { url: 'https://evil.example.com/a.wav' } } }));
    await expect(createQwenAdapter().synthesize({ text: 'Hi' }, ctxWith(bad, { DASHSCOPE_API_KEY: 'q' }))).rejects.toMatchObject({
      code: 'PROVIDER_BAD_RESPONSE',
    });
  });

  it('Qwen Flash refuses text over its 600 character limit before calling', async () => {
    const { fn, calls } = fakeFetch(() => audioResponse());
    await expect(
      createQwenAdapter().synthesize({ text: 'a'.repeat(601) }, ctxWith(fn, { DASHSCOPE_API_KEY: 'q' }))
    ).rejects.toMatchObject({ code: 'TEXT_TOO_LONG' });
    expect(calls).toHaveLength(0);
  });

  it('Inworld uses Basic auth and reads base64 audioContent', async () => {
    const { fn, calls } = fakeFetch(() => jsonResponse({ audioContent: FAKE_AUDIO.toString('base64') }));
    const res = await createInworldAdapter().synthesize({ text: 'Hi', tone: 'bright' }, ctxWith(fn, { INWORLD_API_KEY: 'aW4=' }));
    expect(calls[0].url).toBe('https://api.inworld.ai/tts/v1/voice');
    expect(headersOf(calls[0]).Authorization).toBe('Basic aW4=');
    expect(bodyOf(calls[0])).toMatchObject({ voiceId: 'Alex', modelId: 'inworld-tts-2', audioConfig: { audioEncoding: 'MP3', speakingRate: 1.04 } });
    expect(res.audio.equals(FAKE_AUDIO)).toBe(true);
  });

  it('Speechify reads base64 audio_data', async () => {
    const { fn, calls } = fakeFetch(() => jsonResponse({ audio_data: FAKE_AUDIO.toString('base64'), audio_format: 'mp3' }));
    const res = await createSpeechifyAdapter().synthesize({ text: 'Hi', model: 'simba-3.2' }, ctxWith(fn, { SPEECHIFY_API_KEY: 's' }));
    expect(bodyOf(calls[0])).toMatchObject({ input: 'Hi', voice_id: 'geffen_32', model: 'simba-3.2', audio_format: 'mp3' });
    expect(res.mimeType).toBe('audio/mpeg');
  });
});

describe('model registry', () => {
  it('parses TTS_EXTRA_MODELS and ignores unsafe entries', () => {
    expect(parseExtraModels('elevenlabs:eleven_v5, minimax:speech-3.0-hd;bad:../x, :nope')).toEqual({
      elevenlabs: ['eleven_v5'],
      minimax: ['speech-3.0-hd'],
    });
  });

  it('merges live, registry and env models with recommended first', () => {
    const merged = mergeModels('elevenlabs', { TTS_EXTRA_MODELS: 'elevenlabs:eleven_v9' }, [
      { id: 'eleven_v4', label: 'live', languages: ['tr', 'en'], source: 'live' },
      { id: 'eleven_v5', label: 'Eleven v5', source: 'live' },
    ]);
    expect(merged[0].id).toBe('eleven_v4');
    expect(merged[0].label).toBe('Eleven v4');
    expect(merged[0].languages).toEqual(['tr', 'en']);
    expect(merged.find((m) => m.id === 'eleven_v5')?.source).toBe('live');
    expect(merged.find((m) => m.id === 'eleven_v9')).toMatchObject({ source: 'env', verified: false });
  });

  it('builds a catalog without ever exposing keys', async () => {
    const registry = createTtsRegistry({ getGeminiClient: () => ({ models: { generateContent: async () => ({}) } }) });
    const { fn } = fakeFetch(() => jsonResponse([{ model_id: 'eleven_v5', can_do_text_to_speech: true }]));
    const env = { ELEVENLABS_API_KEY: 'super-secret-key', MINIMAX_API_KEY: 'mm-secret', TTS_DEFAULT_MODEL_MINIMAX: 'speech-2.8-turbo' };
    const catalog = await buildTtsCatalog({ registry, env, fetch: fn, liveCache: new TtlCache(60_000) });
    const text = JSON.stringify(catalog);
    expect(text).not.toContain('super-secret-key');
    expect(text).not.toContain('mm-secret');
    const eleven = catalog.find((p) => p.id === 'elevenlabs')!;
    expect(eleven.configured).toBe(true);
    expect(eleven.models).toContain('eleven_v5');
    expect(catalog.find((p) => p.id === 'minimax')!.defaultModel).toBe('speech-2.8-turbo');
    expect(catalog.find((p) => p.id === 'cartesia')!.configured).toBe(false);
  });

  it('picks the voice field each provider historically used', () => {
    expect(resolveVoiceId('elevenlabs', { elevenVoiceId: 'abc12345' })).toBe('abc12345');
    expect(resolveVoiceId('fishaudio', { fishReferenceId: 'ref1', voiceName: 'Kore' })).toBe('ref1');
    expect(resolveVoiceId('minimax', { voiceName: 'Kore' })).toBeUndefined();
    expect(resolveVoiceId('minimax', { voiceId: 'mm-voice' })).toBe('mm-voice');
  });
});

describe('TTS routes', () => {
  let server: ReturnType<express.Express['listen']>;
  let base = '';
  const vendor = fakeFetch((url) => {
    if (url.includes('/v1/voices/add')) return jsonResponse({ voice_id: 'clone123456' });
    if (url.includes('/v2/voices')) return jsonResponse({ voices: [{ voice_id: 'voice123456', name: 'Rachel' }] });
    return audioResponse();
  });

  beforeEach(async () => {
    vendor.calls.length = 0;
    const app = express();
    app.use(express.json({ limit: '30mb' }));
    const registry = createTtsRegistry({ getGeminiClient: () => ({ models: { generateContent: async () => ({}) } }) });
    registerTtsRoutes(app, { registry, env: { ELEVENLABS_API_KEY: 'k' }, fetch: vendor.fn });
    app.post('/api/tts', async (req, res) => {
      if (!(await handleAdapterTts(registry, req.body, res, { env: { ELEVENLABS_API_KEY: 'k' }, fetch: vendor.fn }))) {
        res.status(400).json({ error: 'legacy' });
      }
    });
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address();
    base = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
  });

  afterEach(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  const post = (path: string, body: unknown) =>
    fetch(`${base}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

  it('refuses to clone a voice without the consent confirmation', async () => {
    const sample = Buffer.alloc(4096, 1).toString('base64');
    const denied = await post('/api/tts/clone', { provider: 'elevenlabs', name: 'Ben', files: [{ name: 'a.mp3', dataBase64: sample }] });
    expect(denied.status).toBe(400);
    expect(((await denied.json()) as { code: string }).code).toBe('CONSENT_REQUIRED');
    expect(vendor.calls).toHaveLength(0);

    const ok = await post('/api/tts/clone', {
      provider: 'elevenlabs',
      name: 'Ben',
      consent: true,
      files: [{ name: 'a.mp3', dataBase64: `data:audio/mpeg;base64,${sample}` }],
    });
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { voiceId: string }).voiceId).toBe('clone123456');
  });

  it('rejects clone requests for providers without cloning', async () => {
    const res = await post('/api/tts/clone', { provider: 'cartesia', name: 'x', consent: true, files: [] });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { code: string }).code).toBe('UNSUPPORTED');
  });

  it('serves the voice list and synthesizes through the adapter', async () => {
    const voices = (await (await fetch(`${base}/api/tts/voices?provider=elevenlabs`)).json()) as { voices: Array<{ id: string }> };
    expect(voices.voices[0].id).toBe('voice123456');
    const tts = await post('/api/tts', { provider: 'elevenlabs', text: 'Merhaba', model: 'eleven_v4_turbo', elevenVoiceId: 'voice123456' });
    const data = (await tts.json()) as { audioBase64: string; modelUsed: string; providerUsed: string };
    expect(tts.status).toBe(200);
    expect(data.providerUsed).toBe('elevenlabs');
    expect(data.modelUsed).toBe('eleven_v4_turbo');
    expect(Buffer.from(data.audioBase64, 'base64').equals(FAKE_AUDIO)).toBe(true);
  });

  it('answers a missing key with a clear 400 and leaves other providers to legacy code', async () => {
    const missing = await post('/api/tts', { provider: 'minimax', text: 'x' });
    expect(missing.status).toBe(400);
    expect(((await missing.json()) as { code: string }).code).toBe('KEY_MISSING');
    const legacy = await post('/api/tts', { provider: 'edge', text: 'x' });
    expect(((await legacy.json()) as { error: string }).error).toBe('legacy');
  });

  it('serves the catalog with live ElevenLabs models', async () => {
    const res = (await (await fetch(`${base}/api/tts/catalog`)).json()) as { providers: Array<{ id: string; configured: boolean }> };
    expect(res.providers.map((p) => p.id)).toEqual(
      expect.arrayContaining(['elevenlabs', 'gemini', 'fishaudio', 'minimax', 'cartesia', 'qwen', 'inworld', 'speechify'])
    );
  });
});
