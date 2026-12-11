import { describe, expect, it, vi } from 'vitest';
import type { CaptionWord, SpeakerProfile } from '../../types/studio';
import {
  buildCloudTtsFields,
  defaultModelFor,
  findLoadedVoice,
  groupCaptionWordsForDubbing,
  groupVoicesForPicker,
  resolvedToSynthesisOptions,
  modelOptionsFor,
  orderGenericVoicePool,
  resolveDubSegmentConfig,
  type DubProviderStatusInfo,
  type DubSynthesisOptions,
} from '../dubbingCatalog';
import {
  TtsStudioError,
  audioExtensionFor,
  base64ToBlob,
  blobToBase64,
  changeTtsVoice,
  cloneTtsVoice,
  listTtsVoices,
  mergeProviderStatus,
  refreshTtsCatalog,
} from '../ttsStudioApi';

const baseOptions = (over: Partial<DubSynthesisOptions> = {}): DubSynthesisOptions => ({
  provider: 'elevenlabs',
  model: 'eleven_v4',
  voiceName: 'Kore',
  tone: 'normal',
  emotion: 'neutral',
  ...over,
});

const status = (over: Partial<DubProviderStatusInfo>): DubProviderStatusInfo => ({
  id: 'elevenlabs',
  label: 'ElevenLabs',
  configured: true,
  supportsEmotion: true,
  models: [],
  ...over,
});

function jsonResponse(body: unknown, init: { status?: number } = {}): Response {
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('model catalog helpers', () => {
  it('uses the server catalog when it has model details', () => {
    const st = status({
      modelDetails: [
        { id: 'eleven_v4', label: 'Eleven v4', recommended: true, supportsAudioTags: true, verified: true },
        { id: 'eleven_v5', label: 'Eleven v5', verified: false, source: 'env' },
      ],
      defaultModel: 'eleven_v5',
    });
    const opts = modelOptionsFor('elevenlabs', st);
    expect(opts.map((m) => m.id)).toEqual(['eleven_v4', 'eleven_v5']);
    expect(opts[1].verified).toBe(false);
    expect(defaultModelFor('elevenlabs', st)).toBe('eleven_v5');
  });

  it('falls back to the built-in list and its first entry', () => {
    const opts = modelOptionsFor('elevenlabs', undefined, 'en');
    expect(opts.length).toBeGreaterThan(0);
    expect(opts[0].id).toBe('eleven_v4');
    expect(defaultModelFor('elevenlabs')).toBe('eleven_v4');
  });

  it('ignores a server default that is not in the list', () => {
    const st = status({ modelDetails: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B', recommended: true }], defaultModel: 'zzz' });
    expect(defaultModelFor('elevenlabs', st)).toBe('b');
  });
});

describe('buildCloudTtsFields', () => {
  it('sends voiceId only for generic providers', () => {
    expect(buildCloudTtsFields(baseOptions({ voiceId: 'abc' })).voiceId).toBeUndefined();
    expect(buildCloudTtsFields(baseOptions({ provider: 'minimax', voiceId: ' abc ' })).voiceId).toBe('abc');
  });

  it('drops normal speed and a blank language', () => {
    const f = buildCloudTtsFields(baseOptions({ speed: 1, language: '  ' }));
    expect(f.speed).toBeUndefined();
    expect(f.language).toBeUndefined();
    const g = buildCloudTtsFields(baseOptions({ speed: 1.15, language: 'tr' }));
    expect(g.speed).toBe(1.15);
    expect(g.language).toBe('tr');
  });

  it('carries the ElevenLabs voice settings', () => {
    const f = buildCloudTtsFields(
      baseOptions({ elevenVoiceId: 'v1', stability: 0.4, similarityBoost: 0.8, useSpeakerBoost: true, cloneStrength: 0.7 })
    );
    expect(f).toMatchObject({ elevenVoiceId: 'v1', stability: 0.4, similarityBoost: 0.8, useSpeakerBoost: true, cloneStrength: 0.7 });
  });
});

describe('generic voice pool', () => {
  it('puts the chosen voice first and removes duplicates', () => {
    expect(orderGenericVoicePool('b', ['a', 'b', ' c ', ''])).toEqual(['b', 'a', 'c']);
    expect(orderGenericVoicePool(undefined, undefined)).toEqual([]);
  });

  it('gives each speaker its own voice only on the default provider', () => {
    const pools = {
      gemini: new Map(),
      edge: new Map(),
      openai: new Map(),
      eleven: new Map(),
      generic: new Map([['spk2', 'voice-b']]),
    };
    const defaults = baseOptions({ provider: 'cartesia', model: 'sonic-3.6', voiceId: 'voice-a' });
    const seg = { index: 0, startTime: 0, endTime: 1, text: 'Merhaba', speakerId: 'spk2' };
    expect(resolveDubSegmentConfig({ segment: seg, autoMultiSpeaker: true, defaults, pools }).voiceId).toBe('voice-b');
    expect(resolveDubSegmentConfig({ segment: seg, autoMultiSpeaker: false, defaults, pools }).voiceId).toBe('voice-a');
    const other = resolveDubSegmentConfig({
      segment: seg,
      segmentOverride: { provider: 'minimax' },
      autoMultiSpeaker: true,
      defaults,
      pools,
    });
    expect(other.provider).toBe('minimax');
    expect(other.voiceId).toBeUndefined();
    const picked = resolveDubSegmentConfig({
      segment: seg,
      segmentOverride: { provider: 'minimax', voiceId: 'mm-1' },
      autoMultiSpeaker: true,
      defaults,
      pools,
    });
    expect(picked.voiceId).toBe('mm-1');
  });
});

describe('ttsStudioApi', () => {
  it('refuses to clone without consent and never calls the server', async () => {
    const fetchFn = vi.fn();
    await expect(
      cloneTtsVoice({ provider: 'elevenlabs', name: 'x', files: [], consent: false }, fetchFn)
    ).rejects.toMatchObject({ code: 'CONSENT_REQUIRED' });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('posts the clone with consent and returns the voice', async () => {
    const fetchFn = vi.fn(async () => jsonResponse({ voiceId: 'new1', name: 'Benim sesim' }));
    const out = await cloneTtsVoice(
      { provider: 'elevenlabs', name: 'Benim sesim', files: [{ name: 'a.wav', mimeType: 'audio/wav', dataBase64: 'AAA=' }], consent: true },
      fetchFn
    );
    expect(out.voiceId).toBe('new1');
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/tts/clone');
    expect(JSON.parse(String(init.body)).consent).toBe(true);
  });

  it('builds the voice list query and surfaces server errors', async () => {
    const ok = vi.fn(async () => jsonResponse({ voices: [{ id: 'v', name: 'V' }] }));
    const voices = await listTtsVoices('minimax', { language: 'tr', refresh: true }, ok);
    expect(voices).toHaveLength(1);
    expect((ok.mock.calls[0] as unknown as [string])[0]).toBe('/api/tts/voices?provider=minimax&language=tr&refresh=1');

    const bad = vi.fn(async () => jsonResponse({ error: 'MINIMAX_API_KEY tanımlı değil', code: 'NOT_CONFIGURED' }, { status: 503 }));
    const err = await listTtsVoices('minimax', {}, bad).catch((e) => e);
    expect(err).toBeInstanceOf(TtsStudioError);
    expect(err.status).toBe(503);
    expect(err.message).toContain('MINIMAX_API_KEY');
  });

  it('refreshes the catalog and merges it over the start-up list', async () => {
    const fetchFn = vi.fn(async () =>
      jsonResponse({ providers: [status({ models: ['eleven_v5'] }), status({ id: 'cartesia', label: 'Cartesia' })] })
    );
    const fresh = await refreshTtsCatalog(fetchFn);
    expect((fetchFn.mock.calls[0] as unknown as [string])[0]).toBe('/api/tts/catalog?refresh=1');
    const merged = mergeProviderStatus([status({ models: ['eleven_v4'] }), status({ id: 'edge', label: 'Edge' })], fresh);
    expect(merged.map((p) => p.id)).toEqual(['elevenlabs', 'edge', 'cartesia']);
    expect(merged[0].models).toEqual(['eleven_v5']);
    expect(mergeProviderStatus([status({})], null)).toHaveLength(1);
  });

  it('turns the voice changer answer into a blob', async () => {
    const fetchFn = vi.fn(async () => jsonResponse({ audioBase64: btoa('abc'), mimeType: 'audio/mpeg' }));
    const out = await changeTtsVoice({ provider: 'elevenlabs', voiceId: 'v', audioBase64: 'AAA=' }, fetchFn);
    expect(out.mimeType).toBe('audio/mpeg');
    expect(out.blob.size).toBe(3);
    const none = vi.fn(async () => jsonResponse({}));
    await expect(changeTtsVoice({ provider: 'elevenlabs', voiceId: 'v', audioBase64: 'AAA=' }, none)).rejects.toBeInstanceOf(TtsStudioError);
  });

  it('round-trips base64 and picks file extensions', async () => {
    const blob = base64ToBlob(`data:audio/wav;base64,${btoa('hello')}`, 'audio/wav');
    expect(await blobToBase64(blob)).toBe(btoa('hello'));
    expect(audioExtensionFor('audio/mpeg')).toBe('mp3');
    expect(audioExtensionFor('audio/ogg; codecs=opus')).toBe('ogg');
    expect(audioExtensionFor('audio/wav')).toBe('wav');
  });
});

describe('speaker voice mapping', () => {
  const accountVoices = {
    elevenlabs: [
      { id: 'premadeRachel', name: 'Rachel', category: 'premade' },
      { id: 'cloneAydin01', name: 'Aydın · ClipCut', category: 'cloned', isCustom: true },
    ],
    minimax: [{ id: 'mm_male_1', name: 'Male 1' }],
  };

  it('lists clones first, then each account, for the voice menus', () => {
    const groups = groupVoicesForPicker(accountVoices, 'tr');
    expect(groups.map((g) => g.key)).toEqual(['elevenlabs_custom', 'elevenlabs_account', 'minimax_account']);
    expect(groups[0].voices.map((v) => v.id)).toEqual(['cloneAydin01']);
    expect(groups[0].label).toContain('klon');
    expect(groupVoicesForPicker({ gemini: [{ id: 'Kore', name: 'Kore' }] })).toEqual([]);
  });

  it('finds a loaded voice to store its name on the speaker', () => {
    expect(findLoadedVoice(accountVoices, 'elevenlabs', 'cloneAydin01')?.name).toBe('Aydın · ClipCut');
    expect(findLoadedVoice(accountVoices, 'minimax', 'nope')).toBeUndefined();
    expect(findLoadedVoice(accountVoices, undefined, 'x')).toBeUndefined();
  });

  it('dubs each diarized segment with its own speaker voice', () => {
    const w = (id: string, t: number, speakerId: string): CaptionWord => ({
      id,
      text: `${id}.`,
      startTime: t,
      endTime: t + 0.4,
      censored: false,
      speakerId,
    });
    const words = [w('a1', 0, 'spk_1'), w('b1', 3, 'spk_2'), w('c1', 6, 'spk_3'), w('a2', 9, 'spk_1')];
    const speakers: SpeakerProfile[] = [
      { id: 'spk_1', name: 'Aydın', color: '#fff', dubProvider: 'elevenlabs', dubVoiceId: 'cloneAydin01', dubVoiceName: 'Aydın · ClipCut' },
      { id: 'spk_2', name: 'Konuk', color: '#fff', dubProvider: 'minimax', dubVoiceId: 'mm_male_1' },
      { id: 'spk_3', name: 'Sunucu', color: '#fff' },
    ];
    const defaults = baseOptions({ provider: 'gemini', model: 'gemini-3.8-flash-tts', voiceName: 'Kore' });
    const pools = { gemini: new Map(), edge: new Map(), openai: new Map(), eleven: new Map() };
    const segments = groupCaptionWordsForDubbing(words);
    expect(segments.map((s) => s.speakerId)).toEqual(['spk_1', 'spk_2', 'spk_3', 'spk_1']);

    const bodies = segments.map((segment) => {
      const resolved = resolveDubSegmentConfig({
        segment,
        speaker: speakers.find((s) => s.id === segment.speakerId),
        autoMultiSpeaker: true,
        defaults,
        pools,
      });
      const opts = resolvedToSynthesisOptions(defaults, resolved);
      return { provider: opts.provider, model: opts.model, voiceName: opts.voiceName, ...buildCloudTtsFields(opts) } as Record<string, unknown>;
    });

    expect(bodies[0]).toMatchObject({ provider: 'elevenlabs', elevenVoiceId: 'cloneAydin01' });
    expect(bodies[0].model).toMatch(/^eleven_/);
    expect(bodies[1]).toMatchObject({ provider: 'minimax', voiceId: 'mm_male_1' });
    expect(bodies[2]).toMatchObject({ provider: 'gemini', voiceName: 'Kore', model: 'gemini-3.8-flash-tts' });
    expect(bodies[2].voiceId).toBeUndefined();
    expect(bodies[3]).toMatchObject({ provider: 'elevenlabs', elevenVoiceId: 'cloneAydin01' });
  });

  it('a segment override beats the speaker voice', () => {
    const speaker: SpeakerProfile = { id: 'spk_1', name: 'A', color: '#fff', dubProvider: 'elevenlabs', dubVoiceId: 'cloneAydin01' };
    const resolved = resolveDubSegmentConfig({
      segment: { index: 0, startTime: 0, endTime: 1, text: 'x', speakerId: 'spk_1' },
      segmentOverride: { provider: 'elevenlabs', voiceId: 'premadeRachel' },
      speaker,
      autoMultiSpeaker: true,
      defaults: baseOptions(),
      pools: { gemini: new Map(), edge: new Map(), openai: new Map(), eleven: new Map() },
    });
    expect(resolved.elevenVoiceId).toBe('premadeRachel');
  });
});
