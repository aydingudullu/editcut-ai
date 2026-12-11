import { describe, expect, it } from 'vitest';
import {
  applyBrollSuggestions,
  brollSources,
  buildBrollWindows,
  keywordScore,
  suggestBroll,
  tokenize,
  type BrollSource,
} from '../brollEngine';
import { createEmptyProject } from '../../app/projectFactory';
import type { CaptionWord, MediaAsset, VideoSceneAnalysis } from '../../types/studio';

function speak(text: string, start = 0, step = 0.4): CaptionWord[] {
  return text.split(' ').map((t, i) => ({ id: `w${start}_${i}`, text: t, startTime: start + i * step, endTime: start + i * step + 0.35, censored: false }));
}

function asset(id: string, name: string, type: MediaAsset['type'] = 'video', duration = 20): MediaAsset {
  return { id, name, type, url: `blob:${id}`, duration, width: 1920, height: 1080, sizeBytes: 1, waveform: [] };
}

const scene = (assetId: string, summary: string, tags: string[], highlightTimeSec = 8): VideoSceneAnalysis => ({
  assetId,
  assetName: assetId,
  summary,
  mood: 'calm',
  energy: 'medium',
  tags,
  highlightTimeSec,
});

describe('tokenize and keyword score', () => {
  it('handles Turkish letters, camelCase file names and stopwords', () => {
    expect(tokenize('İstanbul BoğazıDrone_çekimi.mp4')).toEqual(['istanbul', 'bogazi', 'drone', 'cekimi']);
    expect(tokenize('ve bu bir video ama')).toEqual([]);
  });

  it('scores shared stems and lists matched words', () => {
    const terms = { source: {} as BrollSource, stems: new Map([['istan', { word: 'istanbul', weight: 1 }], ['kopru', { word: 'kopru', weight: 0.6 }]]) };
    const r = keywordScore("Dün İstanbul'da köprüden geçerken", terms);
    expect(r.matched).toEqual(['istanbul', 'kopruden']);
    expect(r.score).toBeGreaterThan(0.5);
    expect(keywordScore('alakasız cümle burada', terms).score).toBe(0);
  });
});

describe('windows', () => {
  it('cuts at sentence ends near the target length and at long pauses', () => {
    const words = [
      ...speak('Bugün sizlere çok güzel bir şehir anlatacağım. Burası tarihi bir yer ve çok kalabalık.'),
      ...speak('Sonra deniz kenarına gittik.', 30),
    ];
    const w = buildBrollWindows(words, 4);
    expect(w.length).toBeGreaterThanOrEqual(2);
    expect(w[0].text.startsWith('Bugün')).toBe(true);
    expect(w.at(-1)!.text).toBe('Sonra deniz kenarına gittik.');
    expect(w.at(-1)!.start).toBe(30);
  });
});

describe('suggestions', () => {
  const project = (() => {
    const p = createEmptyProject('tr');
    return {
      ...p,
      clips: [
        {
          ...({} as (typeof p.clips)[number]),
          id: 'c1',
          assetId: 'main',
          trackId: 'V1',
          startTime: 0,
          duration: 60,
          sourceOffset: 0,
        },
      ],
    };
  })();
  const assets = [
    asset('main', 'roportaj.mp4', 'video', 60),
    asset('drone', 'istanbul_drone.mp4', 'video', 30),
    asset('cay', 'IMG_2231.jpg', 'image', 0),
    asset('song', 'muzik.mp3', 'audio', 120),
  ];
  const scenes = [scene('cay', 'Bir bardak demli çay ve simit, kahvaltı masası', ['çay', 'simit', 'kahvaltı'])];

  it('uses only other videos and images as sources', () => {
    const sources = brollSources(project, assets, scenes);
    expect(sources.map((s) => s.assetId)).toEqual(['drone', 'cay']);
    expect(sources[1].scene?.tags).toContain('çay');
  });

  it('matches speech to file names and scene tags, spaced and capped', () => {
    const words = [
      ...speak('Merhaba arkadaşlar bugün çok heyecanlıyım.', 0),
      ...speak("İstanbul'un manzarası gerçekten inanılmaz güzel.", 6),
      ...speak('Sabah kahvaltıda çay ve simit yedik.', 14),
      ...speak('İstanbul trafiği ise berbattı.', 22),
      ...speak('Sonuç olarak harika bir gündü.', 30),
    ];
    const windows = buildBrollWindows(words, 3);
    const s = suggestBroll(windows, brollSources(project, assets, scenes), { minGapSec: 2 });
    expect(s.map((x) => x.assetId)).toEqual(['drone', 'cay', 'drone']);
    expect(s[0].start).toBeGreaterThanOrEqual(3);
    expect(s[0].matched).toContain('istanbul');
    expect(s.every((x) => x.end - x.start <= 3.5 + 1e-9)).toBe(true);
    // The image starts at 0, the video around the middle of the file.
    expect(s[1].sourceOffset).toBe(0);
    expect(s[0].sourceOffset).toBeGreaterThan(0);

    const capped = suggestBroll(windows, brollSources(project, assets, scenes), { minGapSec: 2, maxUsesPerAsset: 1 });
    expect(capped.filter((x) => x.assetId === 'drone')).toHaveLength(1);
    const spaced = suggestBroll(windows, brollSources(project, assets, scenes), { minGapSec: 30 });
    expect(spaced).toHaveLength(1);
  });

  it('semantic scores can add matches keywords miss', () => {
    const windows = [{ start: 10, end: 16, text: 'Şehrin silüeti akşam çok etkileyiciydi' }];
    const sources = brollSources(project, assets, scenes);
    expect(suggestBroll(windows, sources)).toEqual([]);
    const s = suggestBroll(windows, sources, {}, (_wi, id) => (id === 'drone' ? 0.8 : undefined));
    expect(s).toHaveLength(1);
    expect(s[0].bySemantic).toBe(true);
  });

  it('places muted cutaways on V2 and skips busy spots', () => {
    const windows = buildBrollWindows(speak("İstanbul'un manzarası gerçekten inanılmaz güzel.", 6), 3);
    const s = suggestBroll(windows, brollSources(project, assets, scenes));
    expect(s).toHaveLength(1);
    const { project: next, placed } = applyBrollSuggestions(project, assets, s);
    expect(placed).toHaveLength(1);
    const added = next.clips.find((c) => c.trackId === 'V2')!;
    expect(added.assetId).toBe('drone');
    expect(added.audioMuted).toBe(true);
    expect(added.startTime).toBeCloseTo(s[0].start, 2);
    expect(added.sourceOffset).toBeLessThanOrEqual(30 - added.duration);
    expect(next.tracks.some((t) => t.id === 'V2')).toBe(true);
    // Second pass: the spot is taken now.
    expect(applyBrollSuggestions(next, assets, s).placed).toHaveLength(0);
  });
});
