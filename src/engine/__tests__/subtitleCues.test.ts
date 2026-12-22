import { describe, expect, it } from 'vitest';
import type { CaptionWord } from '../../types/studio';
import { pickActiveCaptionCard } from '../captionLayout';
import { textWidth } from '../captionText';
import { exportDualSubtitles, exportToSRT } from '../harfiyenEngine';
import { buildSubtitleCues, wrapCueText } from '../subtitleCues';

const w = (text: string, startTime: number, endTime: number, speakerId?: string): CaptionWord => ({
  id: `${text}-${startTime}`,
  text,
  startTime,
  endTime,
  censored: false,
  ...(speakerId ? { speakerId } : {}),
});

describe('readable subtitle cues', () => {
  it('keeps a short cue on screen into the silence after it, never over the next one', () => {
    const cues = buildSubtitleCues([[w('Evet.', 0, 0.3)], [w('Uzun bir cümle burada.', 0.9, 2.5)], [w('Son.', 5, 5.2)]]);
    expect(cues[0].endTime).toBeCloseTo(0.83);
    expect(cues[1].endTime).toBe(2.5);
    expect(cues[2].endTime).toBeCloseTo(5.83);
  });

  it('joins a cue that would flash by with its neighbour, but not across speakers', () => {
    const flash = [[w('Ben', 0, 0.2)], [w('geldim.', 0.25, 1.2)]];
    expect(buildSubtitleCues(flash)).toHaveLength(1);
    expect(buildSubtitleCues([[w('Ben', 0, 0.2, 'a')], [w('geldim.', 0.25, 1.2, 'b')]])).toHaveLength(2);
  });

  it('gives a dense cue more reading time', () => {
    const [cue] = buildSubtitleCues([[w('Karmaşık açıklamalarımızı okuyabilirsiniz.', 0, 1)]]);
    expect(cue.endTime).toBeGreaterThan(2.3);
  });

  it('breaks long text into two rows of at most 42 characters', () => {
    const text = 'Dün akşam eve geldiğimde kapıda bekleyen kediyi görünce içeri aldım.';
    const rows = wrapCueText(text).split('\n');
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => textWidth(r) <= 42)).toBe(true);
    expect(rows.join(' ')).toBe(text);
  });
});

describe('subtitle files', () => {
  it('puts every translated word in exactly one bilingual cue', () => {
    const primary = [w('Bugün', 0, 0.5), w('hava', 0.5, 1), w('çok', 1, 1.5), w('güzel', 1.5, 2), w('dışarı', 2.1, 2.6), w('çıkalım.', 2.6, 3.2)];
    const secondary = 'The weather is lovely today, let us go outside.'.split(' ').map((t, i) => w(t, i * 0.35, i * 0.35 + 0.33));
    const srt = exportDualSubtitles(primary, secondary, 'srt', 2, 'open');
    const english = srt.split('\n').filter((l) => /[a-z]/i.test(l) && !/[çğışöüı]|hava|Bug/.test(l)).join(' ');
    expect(english).toBe('The weather is lovely today, let us go outside.');
  });

  it('writes Japanese without spaces', () => {
    expect(exportToSRT([w('今日は', 0, 0.5), w('いい', 0.5, 1), w('天気。', 1, 1.6)], 4, 'open')).toContain('今日はいい天気。');
  });
});

describe('short cards on screen', () => {
  it('stay for a moment when nothing follows and give way to the next card', () => {
    const a = [w('Evet.', 1, 1.2)];
    expect(pickActiveCaptionCard([a], 1.7)).toBe(a);
    expect(pickActiveCaptionCard([a], 1.9)).toBeUndefined();
    const b = [w('Tamam.', 1.5, 2.5)];
    expect(pickActiveCaptionCard([a, b], 1.55)).toBe(b);
  });
});
