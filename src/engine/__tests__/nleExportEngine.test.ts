import { describe, expect, it } from 'vitest';
import type { CaptionWord, MediaAsset, ProjectState } from '../../types/studio';
import { detectRepeatedTakesAndFillers, exportProjectToFcpxml } from '../nleExportEngine';

let seq = 0;
function word(text: string, start: number, end: number): CaptionWord {
  return { id: `w${seq++}`, text, startTime: start, endTime: end, censored: false };
}

describe('detectRepeatedTakesAndFillers', () => {
  it('cuts filler sounds', () => {
    const words = [word('Merhaba', 0, 0.4), word('eee', 0.5, 0.8), word('arkadaşlar', 0.9, 1.4)];
    const { updated, fillerCount, retakeWordCount } = detectRepeatedTakesAndFillers(words, 'tr');
    expect(fillerCount).toBe(1);
    expect(retakeWordCount).toBe(0);
    expect(updated.filter((w) => w.cut).map((w) => w.text)).toEqual(['eee']);
  });

  it('cuts a false-start take that is repeated right after', () => {
    const words = [
      word('Bugün', 0, 0.3),
      word('size', 0.3, 0.6),
      word('anlatacağım', 0.6, 1.0),
      // pause > 0.45s starts a new phrase
      word('Bugün', 2.0, 2.3),
      word('size', 2.3, 2.6),
      word('yeni', 2.6, 2.9),
      word('bir', 2.9, 3.1),
      word('şey', 3.1, 3.4),
    ];
    const { updated, retakeWordCount } = detectRepeatedTakesAndFillers(words, 'tr');
    expect(retakeWordCount).toBe(3);
    expect(updated.slice(0, 3).every((w) => w.cut)).toBe(true);
    expect(updated.slice(3).some((w) => w.cut)).toBe(false);
  });

  it('does not mutate the input array', () => {
    const words = [word('ııı', 0, 0.2)];
    detectRepeatedTakesAndFillers(words, 'tr');
    expect(words[0].cut).toBeUndefined();
  });
});

describe('exportProjectToFcpxml', () => {
  it('writes a sequence with escaped names, clips and markers', () => {
    const project = {
      name: 'Tom & Jerry <Final>',
      fps: 30,
      aspectRatio: '9:16',
      clips: [
        {
          id: 'c1',
          assetId: 'a1',
          trackId: 'V1',
          name: 'Intro "cut"',
          type: 'video',
          startTime: 0,
          duration: 2,
          sourceOffset: 1,
        },
      ],
      markers: [{ id: 'm1', time: 1, label: 'Beat' }],
    } as unknown as ProjectState;
    const assets = new Map<string, MediaAsset>([
      ['a1', { id: 'a1', name: 'clip.mp4', type: 'video', duration: 10 } as unknown as MediaAsset],
    ]);

    const xml = exportProjectToFcpxml(project, assets);
    expect(xml).toContain('<fcpxml version="1.9">');
    expect(xml).toContain('width="1080" height="1920"');
    expect(xml).toContain('name="Tom &amp; Jerry &lt;Final&gt;"');
    expect(xml).toContain('name="Intro &quot;cut&quot;" ref="r_asset_2" offset="0/3000s" start="3000/3000s" duration="6000/3000s"');
    expect(xml).toContain('<marker start="3000/3000s" duration="1/30s" value="Beat" />');
    expect(xml).not.toMatch(/&(?!amp;|lt;|gt;|quot;|apos;)/);
  });
});
