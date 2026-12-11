import { describe, expect, it } from 'vitest';
import {
  buildPublishPack,
  chaptersFromMarkers,
  extractKeywords,
  formatTimestamp,
  publishPackText,
  toHashtag,
  transcriptText,
  words,
} from '../publishPack';
import type { CaptionWord, TimelineMarker } from '../../types/studio';

const speak = (text: string, start = 0): CaptionWord[] =>
  text.split(' ').map((t, i) => ({ id: `w${start}_${i}`, text: t, startTime: start + i * 0.4, endTime: start + i * 0.4 + 0.3, censored: false }));

const chapter = (time: number, label: string): TimelineMarker => ({ id: `m${time}`, time, label, color: '#fff', kind: 'chapter' });

describe('text helpers', () => {
  it('words drop Turkish apostrophe suffixes and punctuation', () => {
    expect(words("İstanbul'da Kadıköy'e gittik, çok güzeldi!")).toEqual(['istanbul', 'kadıköy', 'gittik', 'çok', 'güzeldi']);
  });

  it('keywords favour repeated meaningful words', () => {
    const text = 'Kahve demlemek kolay. Kahve için taze çekirdek lazım. Çekirdek önemli, kahve de önemli. Kahve sevenler bilir.';
    expect(extractKeywords(text, 3)).toEqual(['kahve', 'çekirdek', 'önemli']);
  });

  it('hashtags keep letters only', () => {
    expect(toHashtag('çekirdek')).toBe('#çekirdek');
    expect(toHashtag('a-b c')).toBe('#abc');
  });

  it('timestamps', () => {
    expect(formatTimestamp(0)).toBe('0:00');
    expect(formatTimestamp(65.9)).toBe('1:05');
    expect(formatTimestamp(3723)).toBe('1:02:03');
    expect(formatTimestamp(-4)).toBe('0:00');
  });

  it('transcript skips cut words and keeps time order', () => {
    const w = speak('bir iki üç');
    w[1].cut = true;
    expect(transcriptText([w[2], w[0], w[1]])).toBe('bir üç');
  });
});

describe('chapters', () => {
  it('starts at 0:00, drops chapters under 10 s and needs three', () => {
    const c = chaptersFromMarkers([chapter(5, 'Kurulum'), chapter(40, 'Demleme'), chapter(45, 'Çok yakın'), chapter(90, 'Tadım')], 120, 'tr');
    expect(c.map((x) => [x.time, x.label])).toEqual([
      [0, 'Giriş'],
      [40, 'Demleme'],
      [90, 'Tadım'],
    ]);
    expect(chaptersFromMarkers([chapter(0, 'A'), chapter(30, 'B')], 100, 'tr')).toEqual([]);
    // A last chapter shorter than 10 s is dropped.
    expect(chaptersFromMarkers([chapter(0, 'A'), chapter(30, 'B'), chapter(60, 'C'), chapter(95, 'D')], 100, 'en').map((x) => x.label)).toEqual(['A', 'B', 'C']);
    // Non-chapter markers are ignored.
    expect(chaptersFromMarkers([{ ...chapter(30, 'x'), kind: 'manual' }], 100, 'tr')).toEqual([]);
  });
});

describe('publish pack', () => {
  const captions = [
    ...speak('Bugün evde mükemmel filtre kahve nasıl demlenir anlatacağım.', 0),
    ...speak('Kahve çekirdeklerini taze öğütmek çok önemli.', 6),
    ...speak('Su sıcaklığı kahve için doksan iki derece olmalı.', 12),
  ];
  const markers = [chapter(0, 'Giriş'), chapter(30, 'Öğütme'), chapter(70, 'Demleme')];

  it('drafts every platform within limits', () => {
    const p = buildPublishPack({ projectName: 'Yeni Proje', captions, markers, totalSec: 120, lang: 'tr' });
    expect(p.title).toBe('Bugün evde mükemmel filtre kahve nasıl demlenir anlatacağım');
    expect(p.hashtags[0]).toBe('#kahve');
    expect(p.youtube.description).toContain('Bölümler:\n0:00 Giriş\n0:30 Öğütme\n1:10 Demleme');
    expect(p.shorts.title.endsWith('#shorts')).toBe(true);
    expect(p.shorts.title.length).toBeLessThanOrEqual(100);
    expect(p.shorts.description).toContain('#shorts');
    expect(p.tiktok.caption.length).toBeLessThanOrEqual(2200);
    expect(p.instagram.caption).toContain('#kahve');
    expect(p.warnings).toEqual([]);
    const txt = publishPackText(p, 'tr');
    expect(txt).toContain('== YouTube ==');
    expect(txt).toContain('== Instagram Reels ==');
  });

  it('prefers a clip title and hook, warns without transcript or with bad chapters', () => {
    const p = buildPublishPack({ projectName: 'Kahve rehberi', captions, markers: [], totalSec: 20, lang: 'tr', clipTitle: 'Doksan iki derece sırrı', hook: 'BUNU BİLMİYORDUN' });
    expect(p.title).toBe('Doksan iki derece sırrı');
    expect(p.shorts.title.startsWith('BUNU BİLMİYORDUN | ')).toBe(true);
    expect(p.tiktok.caption.startsWith('Bunu bilmiyordun Doksan')).toBe(true);

    const empty = buildPublishPack({ projectName: 'Kahve_rehberi', captions: [], markers: [chapter(0, 'A'), chapter(5, 'B')], totalSec: 20, lang: 'tr' });
    expect(empty.title).toBe('Kahve rehberi');
    expect(empty.hashtags).toEqual([]);
    expect(empty.warnings).toHaveLength(2);
  });

  it('long titles are cut at a word boundary', () => {
    const long = 'Bu başlık gerçekten çok uzun bir başlık olacak ki yetmiş karakter sınırını rahatça aşsın ve kesilsin';
    const p = buildPublishPack({ projectName: long, captions: [], markers: [], totalSec: 10, lang: 'tr' });
    expect(p.title.length).toBeLessThanOrEqual(70);
    expect(p.title.endsWith('…')).toBe(true);
    expect(p.title).not.toMatch(/\s…$/);
  });
});
