import { describe, expect, it } from 'vitest';
import type { CaptionWord } from '../../types/studio';
import { groupCaptionWordsIntoSentences, spreadTranslationOverSentences } from '../translationSentences';
import { translateItems, translationBudgets } from '../transcriptTranslation';

const speak = (text: string, start = 0, step = 0.4): CaptionWord[] =>
  text.split(' ').map((t, i) => ({
    id: `w${start}_${i}`,
    text: t,
    startTime: start + i * step,
    endTime: start + i * step + step * 0.9,
    censored: false,
  }));
const item = (text: string, startTime: number, endTime: number) => ({ text, startTime, endTime });
const asked = (prompt: string): Array<{ index: number }> => JSON.parse(prompt.slice(prompt.lastIndexOf('\n') + 1));
const base = { sourceName: 'Turkish', targetName: 'English', targetLang: 'en' };

describe('sentences to translate', () => {
  it('keeps a 15-word sentence whole', () => {
    const text = 'Dün akşam eve geldiğimde kapının önünde bekleyen küçük kediyi görünce hemen içeri alıp ona süt verdim.';
    expect(groupCaptionWordsIntoSentences(speak(text)).map((s) => s.text)).toEqual([text]);
  });

  it('splits only an overlong run, at a comma', () => {
    const left = `${Array(20).fill('sol').join(' ')},`;
    const right = `${Array(18).fill('sağ').join(' ')}.`;
    expect(groupCaptionWordsIntoSentences(speak(`${left} ${right}`, 0, 0.2)).map((s) => s.text)).toEqual([left, right]);
  });

  it('leaves an untranslated sentence empty and keeps pauses silent', () => {
    const words = [...speak('Bir iki.', 0), ...speak('Üç dört.', 3), ...speak('Beş altı.', 6)];
    const sentences = groupCaptionWordsIntoSentences(words);
    const out = spreadTranslationOverSentences(sentences, ['One two.', '', 'Five six.'], []);
    expect(out.map((w) => w.text)).toEqual(['One', 'two.', 'Five', 'six.']);
    expect(out[2].startTime).toBe(6);
  });
});

describe('translateItems', () => {
  const items = [item('Bir.', 0, 1), item('İki.', 1, 2), item('Üç.', 2, 3)];

  it('asks again for a skipped sentence instead of moving its neighbour up', async () => {
    let calls = 0;
    const out = await translateItems({
      ...base,
      items,
      ask: async (_s, prompt) => {
        calls += 1;
        const skip = calls === 1 ? 1 : -1;
        return { translations: asked(prompt).filter((q) => q.index !== skip).map((q) => ({ index: q.index, text: `T${q.index}` })) };
      },
    });
    expect(out).toEqual({ texts: ['T0', 'T1', 'T2'], missing: [] });
    expect(calls).toBe(2);
  });

  it('reports a sentence that is never translated', async () => {
    const out = await translateItems({
      ...base,
      items,
      ask: async () => ({ translations: [{ index: 0, text: 'One' }, { index: 2, text: 'Three' }, { index: 9, text: 'x' }] }),
    });
    expect(out).toEqual({ texts: ['One', null, 'Three'], missing: [1] });
  });

  it('asks for a shorter wording when the translation cannot be read in time', async () => {
    const long = 'This is a very long sentence that nobody could ever read aloud in one second.';
    const out = await translateItems({
      ...base,
      items: [items[0]],
      ask: async (_s, prompt) => ({ translations: [{ index: 0, text: prompt.includes('too long') ? 'Short one.' : long }] }),
    });
    expect(out.texts).toEqual(['Short one.']);
  });

  it('gives the error when nothing could be translated', async () => {
    await expect(
      translateItems({ ...base, items, ask: async () => Promise.reject(new Error('no key')) })
    ).rejects.toThrow('no key');
  });

  it('allows as much text as fits before the next line', () => {
    expect(translationBudgets([item('a', 0, 2), item('b', 2, 4)], 'en')).toEqual([30, 45]);
  });
});
