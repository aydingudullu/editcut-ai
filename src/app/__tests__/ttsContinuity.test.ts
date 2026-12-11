import { describe, expect, it } from 'vitest';
import { handleAdapterTts, createTtsRegistry, readContinuity, type FetchLike } from '../../../server/tts';
import { buildElevenTtsBody, createElevenLabsAdapter } from '../../../server/tts/providers/elevenlabs';
import { createFishAudioAdapter } from '../../../server/tts/providers/fishaudio';
import { createInworldAdapter } from '../../../server/tts/providers/inworld';
import { createMiniMaxAdapter } from '../../../server/tts/providers/minimax';
import { createSpeechifyAdapter } from '../../../server/tts/providers/speechify';

/* Every vendor call goes to a fake fetch: no test spends API credits. */

interface Call {
  url: string;
  init: RequestInit;
}

function fakeFetch(handler: (url: string) => Response) {
  const calls: Call[] = [];
  const fn: FetchLike = async (url, init = {}) => {
    calls.push({ url, init });
    return handler(url);
  };
  return { fn, calls };
}

const AUDIO = Buffer.alloc(128, 5);
const json = (body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json', ...headers } });
const bodyOf = (c: Call) => JSON.parse(String(c.init.body)) as Record<string, unknown>;

describe('continuity fields from the /api/tts body', () => {
  it('keeps valid fields and drops malformed ones', () => {
    const c = readContinuity({
      previousText: 'a'.repeat(900),
      nextText: '  sonraki  cümle ',
      previousRequestIds: ['req_aaaaaa1', 'bad id!', 'req_bbbbbb2', 'req_cccccc3', 'req_dddddd4'],
      seed: 12345,
    });
    expect(c?.previousText).toHaveLength(600);
    expect(c?.nextText).toBe('sonraki cümle');
    expect(c?.previousRequestIds).toEqual(['req_bbbbbb2', 'req_cccccc3', 'req_dddddd4']);
    expect(c?.seed).toBe(12345);
    expect(readContinuity({ seed: -1, previousRequestIds: 'x' })).toBeUndefined();
    expect(readContinuity({ seed: 1.5 })).toBeUndefined();
  });
});

describe('ElevenLabs continuity', () => {
  const input = {
    text: 'Bugün',
    language: 'tr-TR',
    continuity: {
      previousText: 'Önceki cümle.',
      nextText: 'Sonraki cümle.',
      previousRequestIds: ['req_aaaaaa1'],
      seed: 77,
    },
  };

  it('stitches with request ids on v4 and keeps next text, seed, normalization and language', () => {
    const body = buildElevenTtsBody('eleven_v4', 'Bugün', input);
    expect(body.previous_request_ids).toEqual(['req_aaaaaa1']);
    expect(body.previous_text).toBeUndefined();
    expect(body.next_text).toBe('Sonraki cümle.');
    expect(body.seed).toBe(77);
    expect(body.apply_text_normalization).toBe('auto');
    expect(body.language_code).toBe('tr');
  });

  it('falls back to previous text on v3, where stitching is not available', () => {
    const body = buildElevenTtsBody('eleven_v3', 'Bugün', input);
    expect(body.previous_request_ids).toBeUndefined();
    expect(body.previous_text).toBe('Önceki cümle.');
  });

  it('leaves language_code off multilingual_v2', () => {
    expect(buildElevenTtsBody('eleven_multilingual_v2', 'x', input).language_code).toBeUndefined();
  });

  it('asks for timestamps and returns alignment plus the request id', async () => {
    const { fn, calls } = fakeFetch(() =>
      json(
        {
          audio_base64: AUDIO.toString('base64'),
          alignment: {
            characters: ['H', 'i'],
            character_start_times_seconds: [0, 0.1],
            character_end_times_seconds: [0.1, 0.2],
          },
        },
        { 'request-id': 'req_zzzzzz9' }
      )
    );
    const res = await createElevenLabsAdapter().synthesize(
      { text: 'Hi', model: 'eleven_v4', voiceId: 'AbCdEf123456', wantAlignment: true },
      { fetch: fn, env: { ELEVENLABS_API_KEY: 'k' } }
    );
    expect(calls[0].url).toContain('/v1/text-to-speech/AbCdEf123456/with-timestamps?');
    expect(res.requestId).toBe('req_zzzzzz9');
    expect(res.alignment?.startTimes).toEqual([0, 0.1]);
    expect(res.audio.equals(AUDIO)).toBe(true);
  });

  it('drops a malformed alignment instead of trusting it', async () => {
    const { fn } = fakeFetch(() =>
      json({
        audio_base64: AUDIO.toString('base64'),
        alignment: { characters: ['a', 'b'], character_start_times_seconds: [0], character_end_times_seconds: [0.1, 0.2] },
      })
    );
    const res = await createElevenLabsAdapter().synthesize(
      { text: 'ab', model: 'eleven_v4', voiceId: 'AbCdEf123456', wantAlignment: true },
      { fetch: fn, env: { ELEVENLABS_API_KEY: 'k' } }
    );
    expect(res.alignment).toBeUndefined();
  });

  it('passes continuity through /api/tts and returns requestId and alignment to the studio', async () => {
    const { fn, calls } = fakeFetch(() =>
      json(
        {
          audio_base64: AUDIO.toString('base64'),
          alignment: { characters: ['x'], character_start_times_seconds: [0], character_end_times_seconds: [0.2] },
        },
        { 'request-id': 'req_yyyyyy8' }
      )
    );
    const registry = createTtsRegistry({ getGeminiClient: () => ({ models: { generateContent: async () => ({}) } }) });
    let sent: Record<string, unknown> = {};
    const res = { json: (b: Record<string, unknown>) => (sent = b), status: () => res, headersSent: false };
    await handleAdapterTts(
      registry,
      {
        provider: 'elevenlabs',
        text: 'x',
        model: 'eleven_v4',
        elevenVoiceId: 'AbCdEf123456',
        previousText: 'Önce.',
        seed: 9,
        wantAlignment: true,
      },
      res as never,
      { fetch: fn, env: { ELEVENLABS_API_KEY: 'k' } }
    );
    expect(bodyOf(calls[0]).previous_text).toBe('Önce.');
    expect(bodyOf(calls[0]).seed).toBe(9);
    expect(sent.requestId).toBe('req_yyyyyy8');
    expect((sent.alignment as { endTimes: number[] }).endTimes).toEqual([0.2]);
  });
});

describe('other vendors follow their own naturalness guidance', () => {
  it('Fish Audio uses normal latency, text and loudness normalization and chunk conditioning', async () => {
    const { fn, calls } = fakeFetch(() => new Response(new Uint8Array(AUDIO)));
    await createFishAudioAdapter().synthesize({ text: 'x', voiceId: 'ref123456' }, { fetch: fn, env: { FISH_AUDIO_API_KEY: 'k' } });
    const b = bodyOf(calls[0]);
    expect(b.latency).toBe('normal');
    expect(b.normalize).toBe(true);
    expect(b.condition_on_previous_chunks).toBe(true);
    expect((b.prosody as Record<string, unknown>).normalize_loudness).toBe(true);
  });

  it('MiniMax asks for basic text normalization', async () => {
    const { fn, calls } = fakeFetch(() => json({ base_resp: { status_code: 0 }, data: { audio: AUDIO.toString('hex') } }));
    await createMiniMaxAdapter().synthesize({ text: 'x' }, { fetch: fn, env: { MINIMAX_API_KEY: 'k' } });
    expect(bodyOf(calls[0]).text_normalization_mode).toBe('basic');
  });

  it('Speechify normalizes text and loudness', async () => {
    const { fn, calls } = fakeFetch(() => json({ audio_data: AUDIO.toString('base64'), audio_format: 'mp3' }));
    await createSpeechifyAdapter().synthesize({ text: 'x', voiceId: 'george' }, { fetch: fn, env: { SPEECHIFY_API_KEY: 'k' } });
    expect(bodyOf(calls[0]).options).toEqual({ text_normalization: true, loudness_normalization: true });
  });

  it('Inworld sends the language tag', async () => {
    const { fn, calls } = fakeFetch(() => json({ audioContent: AUDIO.toString('base64') }));
    await createInworldAdapter().synthesize({ text: 'x', voiceId: 'Ashley', language: 'tr-TR' }, { fetch: fn, env: { INWORLD_API_KEY: 'k' } });
    expect(bodyOf(calls[0]).language).toBe('tr-TR');
  });
});
