import { describe, expect, it } from 'vitest';
import type { CaptionWord, TimelineClip } from '../../types/studio';
import {
  joinedAudioToTimeline,
  mergeHeardWords,
  replaceLine,
  rewriteLineWords,
  speechPiecesForLine,
  wordsOfLine,
} from '../captionRevision';
import { groupCaptionWordsIntoPhrases } from '../localModelCatalog';

const word = (text: string, startTime: number, endTime: number, extra: Partial<CaptionWord> = {}): CaptionWord => ({
  id: `${text}-${startTime}`,
  text,
  startTime,
  endTime,
  censored: false,
  ...extra,
});
const clip = (patch: Partial<TimelineClip>): TimelineClip =>
  ({ id: patch.assetId, type: 'video', name: 'x', startTime: 0, duration: 10, sourceOffset: 0, speed: 1, ...patch }) as TimelineClip;

const line = [
  word('Bugün', 0, 0.4, { speakerId: 's1' }),
  word('hava', 0.4, 0.7, { speakerId: 's1', emphasis: true, highlightColor: '#FACC15' }),
  word('çok', 0.7, 0.9, { speakerId: 's1' }),
  word('kuzel.', 0.9, 1.4, { speakerId: 's1' }),
];
const next = [word('Ve', 1.4, 1.5, { speakerId: 's1' }), word('sıcak.', 1.5, 2, { speakerId: 's1' })];

describe('correcting one subtitle line', () => {
  it('does not take the short first word of the next line', () => {
    const all = [...line, ...next];
    const lines = groupCaptionWordsIntoPhrases(all);
    expect(wordsOfLine(all, 0, 1.4, lines)).toEqual(line);
    expect(wordsOfLine(all, 1.4, 2, lines)).toEqual(next);
  });

  it('keeps timing, ids and look of the words that did not change', () => {
    const fixed = rewriteLineWords(line, 'Bugün hava çok güzel.', { startTime: 0, endTime: 1.4 }, []);
    expect(fixed.slice(0, 3)).toEqual(line.slice(0, 3));
    expect(fixed[3]).toMatchObject({ text: 'güzel.', startTime: 0.9, endTime: 1.4, speakerId: 's1' });
  });

  it('fits added and removed words inside the line', () => {
    for (const text of ['Bugün burada hava gerçekten çok güzel.', 'hava çok', 'Bambaşka bir cümle']) {
      const words = rewriteLineWords(line, text, { startTime: 0, endTime: 1.4 }, []);
      expect(words.map((w) => w.text).join(' ')).toBe(text);
      expect(words[0].startTime).toBe(0);
      expect(words[words.length - 1].endTime).toBe(1.4);
      words.forEach((w, i) => {
        expect(w.endTime).toBeGreaterThan(w.startTime);
        expect(w.speakerId).toBe('s1');
        if (i > 0) expect(w.startTime).toBeGreaterThanOrEqual(words[i - 1].endTime - 0.001);
      });
      expect(new Set(words.map((w) => w.id)).size).toBe(words.length);
    }
  });

  it('writes a line that had no words, and removes one that was emptied', () => {
    const made = rewriteLineWords([], 'Hello there', { startTime: 2, endTime: 3 }, []);
    expect([made[0].startTime, made[1].endTime]).toEqual([2, 3]);
    expect(replaceLine([...line, ...next], line, [])).toEqual(next);
  });

  it('puts words heard again in place with their speaker and highlight', () => {
    const heard = [word('Bugün', 0.05, 0.35), word('hava', 0.42, 0.66), word('güzel.', 0.8, 1.3)];
    const merged = mergeHeardWords(line, heard);
    expect(merged[1]).toMatchObject({ emphasis: true, startTime: 0.42, speakerId: 's1' });
    expect(merged.every((w) => w.speakerId === 's1')).toBe(true);
  });
});

describe('finding the recording under a line', () => {
  const hasFile = () => true;
  const dub = clip({ assetId: 'dub', type: 'audio', dubRole: 'dub' });

  it('listens to the recording, never to the dub', () => {
    const music = clip({ assetId: 'music', type: 'audio' });
    const video = clip({ assetId: 'vid' });
    expect(speechPiecesForLine([dub, music, video], 1, 2, { hasFile })?.assetId).toBe('vid');
    expect(speechPiecesForLine([dub, music, video], 1, 2, { hasFile, preferredAssetId: 'music' })?.assetId).toBe('music');
    expect(speechPiecesForLine([dub], 1, 2, { hasFile })).toBeNull();
  });

  it('joins the pieces of a line that runs over a cut', () => {
    const found = speechPiecesForLine(
      [
        clip({ assetId: 'vid', duration: 2 }),
        clip({ id: 'v2', assetId: 'vid', startTime: 2, sourceOffset: 5, duration: 4, speed: 2 }),
      ],
      1,
      3,
      { hasFile }
    )!;
    expect(found.pieces.map((p) => [p.sourceStart, p.sourceEnd])).toEqual([
      [1, 2],
      [5, 7],
    ]);
    expect(joinedAudioToTimeline(0.5, found.pieces)).toBe(1.5);
    expect(joinedAudioToTimeline(2, found.pieces)).toBe(2.5);
  });
});
