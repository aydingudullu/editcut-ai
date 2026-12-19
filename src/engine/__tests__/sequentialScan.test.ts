import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  av1CodecString,
  bufferReader,
  keyIndexForTime,
  readMp4VideoIndex,
  rotationFromMatrix,
  type Mp4VideoIndex,
} from '../scan/mp4VideoIndex';
import { displaySize, FORWARD_JUMP_SEC, needsSeek, selectFrame } from '../scan/decodePlan';
import {
  buildAudioEnvelope,
  envelopeAt,
  medianFrameGap,
  mouthOpenness,
  talkingFaceScores,
  type MouthSample,
} from '../tracking/talkingFace';
import {
  ACCURATE_SCAN_FPS,
  FAST_SCAN_FPS,
  chooseScanStep,
  clipSourceTime,
  compactRawFocalTrack,
  disposeFaceTrackingModels,
  resolveAdaptiveSearchInterval,
  resolveScanFps,
} from '../faceTrackingEngine';

const FIX = join(__dirname, 'fixtures');
// ffprobe -show_packets of each fixture (pts, dts, size, byte position, key flag).
const packets = JSON.parse(readFileSync(join(FIX, 'packets.json'), 'utf8')) as Record<
  string,
  Array<{ pts: number; dts: number; size: number; pos: number; key: boolean }>
>;

async function indexOf(name: string): Promise<Mp4VideoIndex | null> {
  const buf = new Uint8Array(readFileSync(join(FIX, `${name}.mp4`)));
  return readMp4VideoIndex(bufferReader(buf), buf.length);
}

describe('MP4 video sample index', () => {
  for (const name of ['h264-bframes', 'h264-rotated', 'hevc', 'av1', 'vp9']) {
    it(`matches ffprobe packet for packet: ${name}`, async () => {
      const idx = await indexOf(name);
      expect(idx).not.toBeNull();
      const expected = packets[name];
      expect(idx!.samples.length).toBe(expected.length);
      // ffprobe lists packets in file (decode) order, as the index does.
      idx!.samples.forEach((s, i) => {
        expect(s.offset).toBe(expected[i].pos);
        expect(s.size).toBe(expected[i].size);
        expect(s.isKey).toBe(expected[i].key);
        expect(s.pts).toBeCloseTo(expected[i].pts, 4);
        expect(s.dts).toBeCloseTo(expected[i].dts, 4);
      });
      expect(idx!.codedWidth).toBe(64);
      expect(idx!.codedHeight).toBe(48);
    });
  }

  it('builds the codec strings the browser expects', async () => {
    expect((await indexOf('h264-bframes'))!.codec).toBe('avc1.64000a');
    expect((await indexOf('hevc'))!.codec).toMatch(/^hvc1\.1\.6\.L\d+(\.[0-9A-F]+)*$/);
    expect((await indexOf('av1'))!.codec).toMatch(/^av01\.0\.\d\dM\.08$/);
    expect((await indexOf('vp9'))!.codec).toMatch(/^vp09\.00\.\d\d\.08$/);
    // avcC / hvcC / av1C go to the decoder as its description; VP9 needs none.
    expect((await indexOf('h264-bframes'))!.description?.[0]).toBe(1);
    expect((await indexOf('hevc'))!.description?.[0]).toBe(1);
    expect((await indexOf('vp9'))!.description).toBeUndefined();
  });

  it('reads a file whose moov box comes after the frames', async () => {
    const idx = await indexOf('h264-moov-at-end');
    expect(idx).not.toBeNull();
    expect(idx!.samples.length).toBe(25);
    expect(idx!.samples[0].isKey).toBe(true);
  });

  it('refuses fragmented MP4, so the scan seeks instead', async () => {
    expect(await indexOf('fragmented')).toBeNull();
  });

  it('reads display rotation from the track matrix', async () => {
    // Written with ffmpeg -display_rotation 90, which is counter-clockwise: 270 clockwise.
    const idx = await indexOf('h264-rotated');
    expect(idx!.rotation).toBe(270);
    expect(displaySize(idx!)).toEqual({ width: 48, height: 64 });
    expect(rotationFromMatrix(1, 0, 0, 1)).toBe(0);
    expect(rotationFromMatrix(0, 1, -1, 0)).toBe(90);
    expect(rotationFromMatrix(-1, 0, 0, -1)).toBe(180);
  });

  it('describes AV1 bit depth and tier', () => {
    // seq_profile 0, level 8, high tier, 10-bit
    expect(av1CodecString(new Uint8Array([0x81, 0x08, 0xc0, 0x00]))).toBe('av01.0.08H.10');
  });

  it('starts decoding from the key frame at or before the time asked for', async () => {
    const idx = (await indexOf('h264-bframes'))!; // key frames every 15 frames at 30 fps
    expect(keyIndexForTime(idx, 0)).toBe(0);
    const k = keyIndexForTime(idx, 0.75);
    expect(idx.samples[k].isKey).toBe(true);
    expect(idx.samples[k].pts).toBeCloseTo(0.5, 3);
    expect(keyIndexForTime(idx, 99)).toBe(idx.keyIndices[idx.keyIndices.length - 1]);
  });
});

describe('sequential decode plan', () => {
  const fakeIndex = (keyEverySec: number, durSec: number, fps = 30): Mp4VideoIndex => {
    const samples = [];
    const keyIndices: number[] = [];
    for (let i = 0; i < durSec * fps; i++) {
      const isKey = i % Math.round(keyEverySec * fps) === 0;
      if (isKey) keyIndices.push(i);
      samples.push({ offset: i * 100, size: 100, pts: i / fps, dts: i / fps, duration: 1 / fps, isKey });
    }
    return { codec: 'avc1.64001f', entryType: 'avc1', codedWidth: 1920, codedHeight: 1080, rotation: 0, timescale: 30, durationSec: durSec, samples, keyIndices };
  };

  it('seeks to start, to go back, and to jump far ahead, and otherwise keeps decoding', () => {
    const idx = fakeIndex(2, 60);
    expect(needsSeek(idx, { started: false, nextSample: 0, lastPts: null }, 1)).toBe(true);
    const cursor = { started: true, nextSample: 31, lastPts: 1.0 };
    expect(needsSeek(idx, cursor, 1.0667)).toBe(false); // next frame
    expect(needsSeek(idx, cursor, 2.5)).toBe(false); // past a key frame but close: decode through
    expect(needsSeek(idx, cursor, 0.5)).toBe(true); // behind
    expect(needsSeek(idx, cursor, 1 + FORWARD_JUMP_SEC + 2.5)).toBe(true); // far ahead
    expect(needsSeek(idx, cursor, 1.0)).toBe(false); // same frame again (frozen clip)
  });

  it('answers with the frame on screen at that time', () => {
    expect(selectFrame(null, 0, 0)).toBe('advance');
    expect(selectFrame(0, 1 / 30, 0)).toBe('answer-held');
    expect(selectFrame(0, 1 / 30, 1 / 30)).toBe('advance');
    expect(selectFrame(null, 0.5, 0.1)).toBe('answer-next'); // nothing earlier exists
    expect(selectFrame(1.9, null, 2.5)).toBe('answer-held'); // end of file
  });
});

describe('scan spacing and clip timing', () => {
  it('scans 15 frames a second when decoding in order, sparser otherwise', () => {
    expect(chooseScanStep(60, true)).toBeCloseTo(1 / 15, 6);
    expect(chooseScanStep(60, false)).toBeCloseTo(0.387, 2);
    // A 20-minute timeline stays within the frame budget.
    expect(1200 / chooseScanStep(1200, true)).toBeLessThanOrEqual(9000);
  });

  it('supports adaptive scan speed presets while staying within lip-sync gap bounds', () => {
    expect(resolveScanFps('face', 'auto')).toBe(FAST_SCAN_FPS);
    expect(resolveScanFps('active_speaker', 'auto')).toBe(ACCURATE_SCAN_FPS);
    expect(resolveScanFps('active_speaker', 'fast')).toBe(FAST_SCAN_FPS);
    expect(resolveScanFps('face', 'accurate')).toBe(ACCURATE_SCAN_FPS);

    expect(chooseScanStep(60, true, FAST_SCAN_FPS)).toBeCloseTo(1 / FAST_SCAN_FPS, 6);
    expect(chooseScanStep(60, true, ACCURATE_SCAN_FPS)).toBeCloseTo(1 / ACCURATE_SCAN_FPS, 6);
    // Accurate/Auto speaker mode gap (0.10s) must stay <= 0.12s syllable sync limit.
    expect(chooseScanStep(60, true, ACCURATE_SCAN_FPS)).toBeLessThanOrEqual(0.12);

    expect(resolveAdaptiveSearchInterval('accurate', 0)).toBe(5);
    expect(resolveAdaptiveSearchInterval('accurate', 5)).toBe(5);
    expect(resolveAdaptiveSearchInterval('auto', 0)).toBe(5);
    expect(resolveAdaptiveSearchInterval('auto', 2)).toBeGreaterThan(5);
    expect(resolveAdaptiveSearchInterval('fast', 0)).toBeGreaterThan(
      resolveAdaptiveSearchInterval('auto', 2)
    );
  });

  it('compacts rawFocalTrack by stripping dense faces arrays and thinning steady runs', () => {
    const dense = Array.from({ length: 40 }, (_, i) => ({
      time: i * 0.1,
      focalX: i < 20 ? 0.1 : -0.3,
      focalY: 0,
      zoom: 1,
      activeSpeakerId: i < 20 ? 1 : 2,
      faces: [
        {
          id: i < 20 ? 1 : 2,
          x: 0.4,
          y: 0.2,
          w: 0.2,
          h: 0.3,
          confidence: 0.9,
          speechScore: i < 20 ? 0.8 : 0.1,
          isActiveSpeaker: i < 20,
        },
      ],
    }));
    const compacted = compactRawFocalTrack(dense);
    expect(compacted.length).toBeLessThan(dense.length);
    // All heavy per-frame face boxes are emptied to keep React/Undo memory light.
    expect(compacted.every((k) => k.faces.length === 0)).toBe(true);
    // First frame, speaker switch boundary (i=20), and last frame are preserved.
    expect(compacted[0].time).toBe(0);
    expect(compacted[compacted.length - 1].time).toBeCloseTo(3.9, 6);
    expect(
      compacted.some((k) => Math.abs(k.time - 2.0) < 1e-6 && k.activeSpeakerId === 2)
    ).toBe(true);
  });

  it('safely disposes cached face tracking models even when none are loaded', () => {
    expect(() => disposeFaceTrackingModels()).not.toThrow();
  });

  it('maps timeline time to source time through offsets, speed, reverse and freeze', () => {
    const base = { id: 'c', assetId: 'a', trackId: 'V1', type: 'video', startTime: 10, duration: 4, sourceOffset: 30, speed: 1 } as never;
    expect(clipSourceTime(base, 11)).toBeCloseTo(31, 6);
    expect(clipSourceTime({ ...(base as object), speed: 2 } as never, 11)).toBeCloseTo(32, 6);
    expect(clipSourceTime({ ...(base as object), reversed: true } as never, 11)).toBeCloseTo(33, 6);
    expect(clipSourceTime({ ...(base as object), frozenAt: 5 } as never, 13)).toBe(5);
  });
});

describe('talking-face score', () => {
  const fps = 15;
  const seconds = 4;
  // Loudness of a talker: syllables of uneven length (about 4 a second) and short pauses.
  const syllables = (seedStart: number) => {
    let s = seedStart;
    const r = () => ((s = (s * 48271) % 2147483647) / 2147483647);
    const bounds: Array<{ a: number; b: number; peak: number }> = [];
    for (let t = 0; t < seconds + 1; ) {
      const len = 0.12 + r() * 0.22;
      if (r() > 0.15) bounds.push({ a: t, b: t + len, peak: 0.5 + r() * 0.5 });
      t += len + 0.04 + r() * 0.08;
    }
    return (t: number) => {
      const syl = bounds.find((x) => t >= x.a && t < x.b);
      return syl ? syl.peak * Math.sin((Math.PI * (t - syl.a)) / (syl.b - syl.a)) : 0.03;
    };
  };
  const speech = syllables(11);
  const otherWords = syllables(97);
  const build = (open: (t: number) => number | null, audio: (t: number) => number | null): MouthSample[] => {
    const out: MouthSample[] = [];
    for (let i = 0; i < fps * seconds; i++) {
      const t = i / fps;
      out.push({ t, openness: open(t), audio: audio(t) });
    }
    return out;
  };
  const mean = (xs: Array<number | null>) => {
    const v = xs.filter((x): x is number => x != null);
    return v.reduce((s, x) => s + x, 0) / Math.max(1, v.length);
  };
  // Deterministic noise.
  let seed = 7;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

  it('scores the face whose lips move with the sound above a listener', () => {
    const speaker = talkingFaceScores(build((t) => 0.08 + 0.12 * speech(t), speech));
    const stillListener = talkingFaceScores(build(() => 0.05 + rand() * 0.005, speech));
    const chewingListener = talkingFaceScores(build((t) => 0.1 + 0.1 * Math.sin(2 * Math.PI * 1.3 * t + 1), speech));
    // Someone mouthing other words while the soundtrack is the first speaker.
    const outOfStep = talkingFaceScores(build((t) => 0.08 + 0.12 * otherWords(t), speech));
    expect(mean(speaker)).toBeGreaterThan(0.55);
    expect(mean(stillListener)).toBeLessThan(0.1);
    expect(mean(chewingListener)).toBeLessThan(mean(speaker) * 0.6);
    expect(mean(outOfStep)).toBeLessThan(mean(speaker) * 0.7);
  });

  it('keeps a held smile low and silent mouthing low', () => {
    const smile = talkingFaceScores(build(() => 0.3, speech));
    const silentMouthing = talkingFaceScores(build((t) => 0.08 + 0.12 * speech(t), () => 0.02));
    expect(mean(smile)).toBeLessThan(0.05);
    expect(mean(silentMouthing)).toBeLessThan(0.45);
  });

  it('gives no score when frames are too far apart to see syllables', () => {
    const sparse: MouthSample[] = [];
    for (let t = 0; t < 8; t += 0.3) sparse.push({ t, openness: 0.1 + 0.1 * Math.sin(t * 9), audio: 0.5 });
    expect(medianFrameGap(sparse)).toBeCloseTo(0.3, 6);
    expect(talkingFaceScores(sparse).every((s) => s === null)).toBe(true);
  });

  it('falls back to lip movement alone without a soundtrack', () => {
    const scores = talkingFaceScores(build((t) => 0.08 + 0.12 * speech(t), () => null));
    expect(mean(scores)).toBeGreaterThan(0.3);
    expect(Math.max(...scores.filter((s): s is number => s != null))).toBeLessThanOrEqual(0.65);
  });

  it('combines lip ratio and jaw into one openness value', () => {
    expect(mouthOpenness(0, 0)).toBe(0);
    expect(mouthOpenness(1, 1)).toBe(1);
    expect(mouthOpenness(0.2, 0.4)).toBeCloseTo(0.29, 6);
  });

  it('turns PCM into a 0..1 loudness curve that ignores room tone', () => {
    const sr = 16000;
    const pcm = new Int16Array(sr * 2);
    for (let i = 0; i < pcm.length; i++) {
      const t = i / sr;
      const loud = t >= 1 ? 8000 : 60; // a second of hiss, then a second of tone
      pcm[i] = Math.round(Math.sin(2 * Math.PI * 220 * t) * loud);
    }
    const env = buildAudioEnvelope(pcm, sr, 100);
    expect(env.values.length).toBe(200);
    expect(envelopeAt(env, 0.5)).toBeLessThan(0.05);
    expect(envelopeAt(env, 1.5)).toBeGreaterThan(0.9);
  });
});
