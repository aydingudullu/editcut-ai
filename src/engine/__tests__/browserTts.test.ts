import { describe, expect, it } from 'vitest';
import { pieces, torchRandn } from '../browserTts/ahenkCep';
import { alphabet, chunk, words } from '../browserTts/ema';
import { BROWSER_TTS_MODELS, isBrowserTtsModel } from '../browserTts/models';
import {
  autoLocalPitch,
  DUB_PROVIDER_MODELS,
  localVoiceFor,
  resolveDubSegmentConfig,
  resolvedToSynthesisOptions,
  type DubSynthesisOptions,
} from '../dubbingCatalog';
import { isLocalTtsModel } from '../localTurkishTtsEngine';

const VOCAB = new Set([...' .,!?\'-:;"()abcçdefgğhıijklmnoöprsştuüvyzqwx']);

describe('browser voice catalog', () => {
  it('lists the three free models with their download sizes', () => {
    expect(BROWSER_TTS_MODELS.map((m) => m.id)).toEqual(['ema-lightning-tr', 'antalia-mini-tr', 'ahenk-cep-tr']);
    for (const m of BROWSER_TTS_MODELS) expect(m.sizeMb).toBeGreaterThan(10);
    const local = DUB_PROVIDER_MODELS.clipcut_local.map((m) => m.id);
    expect(local).toEqual(['ema-lightning-tr', 'antalia-mini-tr', 'ahenk-cep-tr', 'supertonic-onnx']);
    expect(DUB_PROVIDER_MODELS.clipcut_local[1].labelTr).toContain('23 MB');
    expect(isBrowserTtsModel('ahenk-cep-tr')).toBe(true);
    expect(isBrowserTtsModel('supertonic-onnx')).toBe(false);
    expect(isLocalTtsModel('supertonic-onnx')).toBe(true);
    expect(isLocalTtsModel('nope')).toBe(false);
  });
});

describe('per-speaker browser voices', () => {
  const defaults: DubSynthesisOptions = {
    provider: 'clipcut_local',
    model: 'ema-lightning-tr',
    voiceName: 'Kore',
    tone: 'normal',
    emotion: 'neutral',
  };
  const pools = { gemini: new Map(), edge: new Map(), openai: new Map(), eleven: new Map() };
  const segment = { index: 0, startTime: 0, endTime: 1, text: 'Merhaba.', speakerId: 'a' };

  it("uses the speaker's own model, pitch and seed", () => {
    const resolved = resolveDubSegmentConfig({
      segment,
      speaker: {
        id: 'a',
        name: 'A',
        color: '#fff',
        dubProvider: 'clipcut_local',
        dubVoiceId: 'ahenk-cep-tr',
        dubLocalPitch: 7,
        dubLocalSeed: 5.7,
      },
      autoMultiSpeaker: true,
      defaults,
      pools,
    });
    expect(resolved.model).toBe('ahenk-cep-tr');
    expect(resolved.localPitch).toBe(3);
    expect(resolved.localSeed).toBe(5);
    const opts = resolvedToSynthesisOptions(defaults, resolved);
    expect(opts.localPitch).toBe(3);
    expect(opts.model).toBe('ahenk-cep-tr');
  });

  it('leaves pitch and seed open for a speaker without them', () => {
    const resolved = resolveDubSegmentConfig({
      segment,
      speaker: { id: 'a', name: 'A', color: '#fff', dubProvider: 'clipcut_local', dubVoiceId: 'antalia-mini-tr' },
      autoMultiSpeaker: true,
      defaults,
      pools,
    });
    expect(resolved.model).toBe('antalia-mini-tr');
    expect(resolved.localPitch).toBeUndefined();
    expect(resolved.localSeed).toBeUndefined();
  });

  it('spreads speakers apart by pitch and seed when they have not picked their own', () => {
    const voices = [0, 1, 2, 3].map((i) => localVoiceFor({ speakerIndex: i, speakerCount: 4 }));
    expect(new Set(voices.map((v) => v.pitch)).size).toBe(4);
    expect(new Set(voices.map((v) => v.seed)).size).toBe(4);
    expect(voices[0]).toEqual({ pitch: 0, seed: 42 });
    expect(autoLocalPitch(0, 1)).toBe(0);
    expect(autoLocalPitch(3, 1)).toBe(0);
    // The panel's base pitch moves everyone, within three semitones.
    expect(localVoiceFor({ basePitch: 2, speakerIndex: 2, speakerCount: 3 }).pitch).toBe(3);
    // A speaker's own choice wins.
    expect(localVoiceFor({ speakerPitch: -1, speakerSeed: 9, speakerIndex: 2, speakerCount: 3 })).toEqual({
      pitch: -1,
      seed: 9,
    });
  });
});

describe('EMA Lightning text front', () => {
  it('maps Turkish casing and typography onto the model alphabet', () => {
    expect(alphabet('İSTANBUL’a «Iğdır» geldi…', VOCAB)).toBe('istanbul\'a "ığdır" geldi...');
    expect(alphabet('Ünlü ★ şarkıcı', VOCAB)).toBe('ünlü şarkıcı');
  });

  it('cuts long text at sentence ends and ends every piece with a full stop', () => {
    const long = Array.from({ length: 30 }, (_, i) => `Bu ${i}. cümle biraz uzun bir cümledir.`).join(' ');
    const parts = chunk(long, 1);
    expect(parts.length).toBeGreaterThan(1);
    for (const [p] of parts) {
      expect(p.length).toBeLessThanOrEqual(181);
      expect(/[.!?]$/.test(p)).toBe(true);
    }
    expect(parts[parts.length - 1][1]).toBe(0);
    expect(chunk('kısa bir cümle', 1)).toEqual([['kısa bir cümle.', 0]]);
  });

  it('gives each letter its word', () => {
    // As in the reference front-end, a space stays with the word before it.
    expect(words('iki kelime').cw).toEqual([0, 0, 0, 0, 1, 1, 1, 1, 1, 1]);
  });
});

describe('Ahenk Cep', () => {
  it('reads numbers, times and percentages aloud before the model sees them', () => {
    const out = pieces("Saat 14:30'da 3 kişi geldi, %25 indirim.", 1, VOCAB);
    expect(out).toHaveLength(1);
    expect(out[0][0]).toBe("saat on dört otuzda üç kişi geldi, yüzde yirmi beş indirim.");
  });

  it('draws the same noise for the same seed, and normal noise', () => {
    const a = torchRandn(7n, 4096);
    expect(torchRandn(7n, 4096)).toEqual(a);
    expect(torchRandn(8n, 4096)).not.toEqual(a);
    let sum = 0;
    let sq = 0;
    for (const v of a) {
      sum += v;
      sq += v * v;
    }
    const mean = sum / a.length;
    expect(Math.abs(mean)).toBeLessThan(0.08);
    expect(Math.abs(Math.sqrt(sq / a.length - mean * mean) - 1)).toBeLessThan(0.08);
  });
});
