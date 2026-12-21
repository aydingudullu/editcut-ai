import { describe, expect, it } from 'vitest';
import type { CaptionWord } from '../../types/studio';
import {
  exportToPlainText,
  exportToSRT,
  exportToVTT,
  formatCensoredText,
  formatTimecode,
  formatWordTimestamp,
  groupWordsIntoLines,
  isProfaneWord,
  normalizeWordToken,
  parseLocalMagicPrompt,
  parseSrtOrVttBuffer,
} from '../harfiyenEngine';

let seq = 0;
function word(text: string, start: number, end: number, extra: Partial<CaptionWord> = {}): CaptionWord {
  return { id: `w${seq++}`, text, startTime: start, endTime: end, censored: false, ...extra };
}

function toBuffer(s: string): ArrayBuffer {
  const bytes = new TextEncoder().encode(s);
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

describe('normalizeWordToken', () => {
  it('lowercases with Turkish locale rules and strips punctuation', () => {
    expect(normalizeWordToken('İSTANBUL,')).toBe('istanbul');
    expect(normalizeWordToken('IŞIK!')).toBe('ışık');
    expect(normalizeWordToken('"Merhaba..."')).toBe('merhaba');
  });
});

describe('isProfaneWord', () => {
  it('flags core profanity and ignores clean words', () => {
    expect(isProfaneWord('Siktir!')).toBe(true);
    expect(isProfaneWord('merhaba')).toBe(false);
  });

  it('respects a custom word list', () => {
    expect(isProfaneWord('pırasa', ['pırasa'])).toBe(true);
  });
});

describe('formatCensoredText', () => {
  it('stars the word while keeping its first letter and punctuation', () => {
    expect(formatCensoredText('kötü!', 'stars')).toBe('k***!');
  });
  it('hides or keeps the word depending on the mode', () => {
    expect(formatCensoredText('kötü', 'hidden')).toBe('');
    expect(formatCensoredText('kötü', 'open')).toBe('kötü');
  });
});

describe('formatTimecode', () => {
  it('formats mm:ss:ff under an hour and hh:mm:ss:ff for long videos', () => {
    expect(formatTimecode(0)).toBe('00:00:00');
    expect(formatTimecode(65.5, 30)).toBe('01:05:15');
    expect(formatTimecode(-3)).toBe('00:00:00');
    expect(formatTimecode(3988.65, 30)).toBe('01:06:28:19');
  });

  it('formats word timestamps as mm:ss.d and h:mm:ss.d without raw 4-digit seconds', () => {
    expect(formatWordTimestamp(0)).toBe('00:00.0');
    expect(formatWordTimestamp(65.5)).toBe('01:05.5');
    expect(formatWordTimestamp(3988.7)).toBe('1:06:28.7');
    expect(formatWordTimestamp(-5)).toBe('00:00.0');
  });
});

describe('groupWordsIntoLines', () => {
  it('splits on the word limit, long gaps and sentence ends', () => {
    const words = [
      word('bir', 0, 0.3),
      word('iki', 0.3, 0.6),
      word('üç', 0.6, 0.9),
      word('dört', 0.9, 1.2),
      word('beş.', 1.2, 1.5),
      word('altı', 1.5, 1.8),
      word('yedi', 5, 5.3),
    ];
    // 3-word limit, then a sentence end after 2 words, then a >1.1s gap
    const lines = groupWordsIntoLines(words, 3).map((l) => l.map((w) => w.text));
    expect(lines).toEqual([['bir', 'iki', 'üç'], ['dört', 'beş.'], ['altı'], ['yedi']]);
  });
});

describe('subtitle export', () => {
  const words = [
    word('Merhaba', 0, 0.5, { speakerId: 's1' }),
    word('dünya.', 0.5, 1.25, { speakerId: 's1' }),
    word('eee', 1.3, 1.5, { cut: true }),
    word('Lanet', 2, 2.5, { censored: true }),
  ];
  const speakers = [{ id: 's1', name: 'Ayşe', color: '#fff' }];

  it('writes SRT with speaker prefix, skips cut words, censors flagged words', () => {
    const srt = exportToSRT(words, 2, 'stars', speakers);
    expect(srt).toContain('1\n00:00:00,000 --> 00:00:01,250\nAyşe: Merhaba dünya.\n');
    expect(srt).not.toContain('eee');
    expect(srt).toContain('L****');
  });

  it('writes VTT with header and voice tags', () => {
    const vtt = exportToVTT(words, 2, 'stars', speakers);
    expect(vtt.startsWith('WEBVTT\n\n')).toBe(true);
    expect(vtt).toContain('00:00:00.000 --> 00:00:01.250\n<v Ayşe>Merhaba dünya.');
  });

  it('writes plain text', () => {
    expect(exportToPlainText(words, 'hidden', speakers)).toBe('Ayşe: Merhaba dünya.');
  });
});

describe('parseSrtOrVttBuffer', () => {
  it('parses SRT blocks into timed words with speakers', () => {
    const srt = '﻿1\r\n00:00:01,000 --> 00:00:02,000\r\nAli: Selam millet\r\n\r\n2\r\n00:00:03,000 --> 00:00:04,500\r\nNasılsınız\r\n';
    const { words, speakers } = parseSrtOrVttBuffer(toBuffer(srt));
    expect(words.map((w) => w.text)).toEqual(['Selam', 'millet', 'Nasılsınız']);
    expect(speakers).toHaveLength(1);
    expect(speakers[0].name).toBe('Ali');
    expect(words[0].speakerId).toBe(speakers[0].id);
    expect(words[0].startTime).toBe(1);
    expect(words[1].endTime).toBeLessThanOrEqual(2);
    expect(words[2].startTime).toBe(3);
  });

  it('round-trips an exported VTT', () => {
    const original = [word('Bir', 0, 0.5), word('iki', 0.5, 1), word('üç', 2, 2.6)];
    const vtt = exportToVTT(original, 2, 'open');
    const { words } = parseSrtOrVttBuffer(toBuffer(vtt));
    expect(words.map((w) => w.text)).toEqual(['Bir', 'iki', 'üç']);
    expect(words[0].startTime).toBe(0);
    expect(words[2].startTime).toBe(2);
  });
});

describe('parseLocalMagicPrompt studio tools', () => {
  it('triggers transcribe_media with Turkish captions for "transkip oluştur tr alyazı oluştur"', () => {
    const res = parseLocalMagicPrompt('transkip oluştur tr alyazı oluştur', 'tr', 0);
    expect(res.actions.some((a) => a.type === 'transcribe_media')).toBe(true);
    const transcribeAct = res.actions.find((a) => a.type === 'transcribe_media');
    expect(transcribeAct?.transcriptionLang).toBe('tr');
    expect(transcribeAct?.showCaptions).toBe(true);
  });

  it('triggers translate_captions with targetLang en for English translation prompt', () => {
    const res = parseLocalMagicPrompt('altyazıları ingilizceye çevir', 'tr', 0);
    const translateAct = res.actions.find((a) => a.type === 'translate_captions');
    expect(translateAct).toBeDefined();
    expect(translateAct?.targetLang).toBe('en');
  });
});
