import { describe, expect, it } from 'vitest';
import { isRtlText, joinCaptionTexts, SENTENCE_END, textWidth, tokenizeCaptionText, visualWordOrder } from '../captionText';

describe('words in scripts without spaces', () => {
  it('splits Japanese and Chinese into words and joins them back unchanged', () => {
    for (const text of ['今日は天気がいいですね。', '我们今天去公园。', '「こんにちは」と言った。']) {
      const tokens = tokenizeCaptionText(text);
      expect(tokens.length).toBeGreaterThan(2);
      expect(joinCaptionTexts(tokens)).toBe(text);
    }
  });

  it('leaves spaced languages as they are', () => {
    expect(tokenizeCaptionText('Merhaba,  nasılsın?')).toEqual(['Merhaba,', 'nasılsın?']);
    expect(joinCaptionTexts(['Merhaba,', 'nasılsın?'])).toBe('Merhaba, nasılsın?');
    expect(joinCaptionTexts(['안녕하세요', '여러분'])).toBe('안녕하세요 여러분');
  });

  it('knows sentence ends of other scripts and counts wide characters twice', () => {
    expect(['です。', 'كيف؟', '好！', 'Evet.'].every((w) => SENTENCE_END.test(w))).toBe(true);
    expect(textWidth('日本go')).toBe(6);
  });
});

describe('right-to-left rows', () => {
  it('finds the direction from the first letter', () => {
    expect(isRtlText('123 مرحبا')).toBe(true);
    expect(isRtlText('Merhaba مرحبا')).toBe(false);
  });

  it('draws Arabic words from the right and keeps Latin words in order', () => {
    expect(visualWordOrder(['مرحبا', 'بكم', 'جميعا'], true)).toEqual([2, 1, 0]);
    expect(visualWordOrder(['استخدم', 'Google', 'Maps', 'الآن'], true)).toEqual([3, 1, 2, 0]);
    expect(visualWordOrder(['a', 'b'], false)).toEqual([0, 1]);
  });
});
