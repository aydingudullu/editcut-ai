/**
 * Publish pack: title, description, hashtags and chapter timestamps for
 * YouTube, Shorts, TikTok and Instagram, drafted from the project itself
 * (transcript, chapter markers, viral clip title). Nothing is posted anywhere:
 * the user copies the text or downloads it with the video.
 */
import type { CaptionWord, TimelineMarker } from '../types/studio';

export interface PublishChapter {
  time: number;
  label: string;
}

export interface PublishPack {
  title: string;
  summary: string;
  hashtags: string[];
  chapters: PublishChapter[];
  youtube: { title: string; description: string };
  shorts: { title: string; description: string };
  tiktok: { caption: string };
  instagram: { caption: string };
  warnings: string[];
}

export const LIMITS = {
  youtubeTitle: 100,
  youtubeDescription: 5000,
  tiktokCaption: 2200,
  instagramCaption: 2200,
  instagramHashtags: 30,
  chapterMinGapSec: 10,
  chapterMinCount: 3,
};

const STOP = new Set(
  (
    've ile ama fakat veya ya da de da ki mi mı mu mü bu şu o bir iki çok daha en gibi için kadar sonra önce şimdi yani işte ben sen biz siz onlar ' +
    'var yok olan olarak oldu olur olsun ne neden nasıl hangi her hiç bunu şunu onu bana sana ona bize size bizim sizin onların benim senin ' +
    'evet hayır tamam şey böyle şöyle öyle burada orada zaten aslında gerçekten bence sadece hep belki artık bile değil diye kendi ' +
    'the a an and or but of to in on at for with from by is are was were be been it this that these those i you we they he she my your our ' +
    'their its as so if then than just very really about into out up down over not no yes do does did have has had can will would should ' +
    'like what when where who how why there here all some any one two get got going know think yeah okay'
  ).split(/\s+/)
);

const GENERIC_NAMES = /^(untitled|yeni proje|new project|proje|project|clipcut|editroom)(\s*\d+)?$/i;

/** Words of a text, lowercased the Turkish way, punctuation and apostrophe suffixes dropped. */
export function words(text: string): string[] {
  return text
    .toLocaleLowerCase('tr')
    .replace(/['’][a-zçğıöşü]+/g, '')
    .split(/[^a-z0-9çğıöşüâîû]+/)
    .filter(Boolean);
}

/** Most frequent meaningful words, longest-first on ties. */
export function extractKeywords(text: string, max = 8): string[] {
  const counts = new Map<string, number>();
  for (const w of words(text)) {
    if (w.length < 4 || STOP.has(w) || /^\d+$/.test(w)) continue;
    counts.set(w, (counts.get(w) ?? 0) + 1);
  }
  return [...counts.entries()]
    .filter(([, n]) => n >= 2 || counts.size < 12)
    .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length || a[0].localeCompare(b[0], 'tr'))
    .slice(0, max)
    .map(([w]) => w);
}

export const toHashtag = (w: string) => `#${w.replace(/[^\p{L}\p{N}_]/gu, '')}`;

/** 0:00, 4:05, 1:02:03 — the form YouTube turns into chapter links. */
export function formatTimestamp(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

/**
 * Chapters from chapter markers, shaped the way YouTube accepts them: the
 * first at 0:00, each at least 10 s long, at least three in all. Returns []
 * when the markers can't make a valid list.
 */
export function chaptersFromMarkers(markers: TimelineMarker[], totalSec: number, lang: 'tr' | 'en'): PublishChapter[] {
  const raw = markers
    .filter((m) => m.kind === 'chapter' && Number.isFinite(m.time) && m.time < totalSec)
    .map((m) => ({ time: Math.max(0, m.time), label: m.label.replace(/\s+/g, ' ').trim().slice(0, 60) || '…' }))
    .sort((a, b) => a.time - b.time);
  if (raw.length === 0) return [];
  if (raw[0].time >= 1) raw.unshift({ time: 0, label: lang === 'tr' ? 'Giriş' : 'Intro' });
  else raw[0].time = 0;
  const out: PublishChapter[] = [];
  for (const c of raw) {
    const prev = out[out.length - 1];
    if (prev && c.time - prev.time < LIMITS.chapterMinGapSec) continue;
    out.push(c);
  }
  // The last chapter needs 10 s too.
  while (out.length > 1 && totalSec - out[out.length - 1].time < LIMITS.chapterMinGapSec) out.pop();
  return out.length >= LIMITS.chapterMinCount ? out : [];
}

/** Spoken text, cut words removed, in time order. */
export function transcriptText(captions: CaptionWord[]): string {
  return captions
    .filter((w) => !w.cut && w.text.trim())
    .sort((a, b) => a.startTime - b.startTime)
    .map((w) => w.text.trim())
    .join(' ');
}

const sentences = (text: string) =>
  (text.match(/[^.!?…]+[.!?…]+["'”’)]*|[^.!?…]+$/g) ?? []).map((s) => s.trim()).filter((s) => s.split(/\s+/).length >= 3);

const clip = (s: string, max: number) => {
  if (s.length <= max) return s;
  const cut = s.slice(0, max - 1);
  const sp = cut.lastIndexOf(' ');
  return `${(sp > max * 0.6 ? cut.slice(0, sp) : cut).replace(/[\s,;:–-]+$/, '')}…`;
};

const capitalize = (s: string, lang: 'tr' | 'en') => (s ? s.charAt(0).toLocaleUpperCase(lang) + s.slice(1) : s);

export function buildPublishPack(input: {
  projectName: string;
  captions: CaptionWord[];
  markers: TimelineMarker[];
  totalSec: number;
  lang: 'tr' | 'en';
  /** A viral clip's title and hook, when the export is a clip. */
  clipTitle?: string;
  hook?: string;
  extraHashtags?: string[];
}): PublishPack {
  const { lang } = input;
  const warnings: string[] = [];
  const text = transcriptText(input.captions);
  const sents = sentences(text);
  const keywords = extractKeywords(text, 8);

  const name = input.projectName.trim();
  const titleSource =
    input.clipTitle?.trim() ||
    (name && !GENERIC_NAMES.test(name) ? name.replace(/[_]+/g, ' ') : '') ||
    sents[0]?.replace(/[.!?…]+$/, '') ||
    (lang === 'tr' ? 'Yeni video' : 'New video');
  const title = clip(capitalize(titleSource, lang), 70);
  if (!text) warnings.push(lang === 'tr' ? 'Deşifre yok: açıklama ve etiketler zayıf kalır.' : 'No transcript: description and hashtags will be thin.');

  const summary = clip(sents.slice(0, 2).join(' '), 300);
  const extra = (input.extraHashtags ?? []).map((h) => h.replace(/^#/, '')).filter(Boolean);
  const hashtags = [...new Set([...extra, ...keywords].map(toHashtag))].filter((h) => h.length > 2).slice(0, 12);

  const chapters = chaptersFromMarkers(input.markers, input.totalSec, lang);
  const chapterMarkers = input.markers.filter((m) => m.kind === 'chapter').length;
  if (chapterMarkers > 0 && chapters.length === 0) {
    warnings.push(
      lang === 'tr'
        ? 'Bölüm işaretleri YouTube kurallarına uymuyor (en az 3 bölüm, her biri en az 10 sn).'
        : 'Chapter markers do not meet YouTube rules (at least 3 chapters, each 10 s or longer).'
    );
  }
  const chapterBlock = chapters.map((c) => `${formatTimestamp(c.time)} ${c.label}`).join('\n');

  const hook = input.hook?.trim();
  const ytDescription = [summary, chapterBlock && `${lang === 'tr' ? 'Bölümler' : 'Chapters'}:\n${chapterBlock}`, hashtags.slice(0, 5).join(' ')]
    .filter(Boolean)
    .join('\n\n');
  const shortTags = [...new Set(['#shorts', ...hashtags.slice(0, 3)])];
  const shortsTitle = clip(`${hook && hook.length < 40 && !title.toLocaleLowerCase(lang).includes(hook.toLocaleLowerCase(lang)) ? `${hook} | ` : ''}${title}`, LIMITS.youtubeTitle - 8);
  const socialLead = hook ? `${capitalize(hook.toLocaleLowerCase(lang), lang)} ${title}` : title;

  return {
    title,
    summary,
    hashtags,
    chapters,
    youtube: {
      title: clip(title, LIMITS.youtubeTitle),
      description: clip(ytDescription, LIMITS.youtubeDescription),
    },
    shorts: {
      title: `${shortsTitle} #shorts`,
      description: clip([summary, shortTags.join(' ')].filter(Boolean).join('\n\n'), LIMITS.youtubeDescription),
    },
    tiktok: { caption: clip([socialLead, hashtags.slice(0, 5).join(' ')].filter(Boolean).join('\n\n'), LIMITS.tiktokCaption) },
    instagram: {
      caption: clip(
        [socialLead, summary, hashtags.slice(0, Math.min(LIMITS.instagramHashtags, 10)).join(' ')].filter(Boolean).join('\n\n'),
        LIMITS.instagramCaption
      ),
    },
    warnings,
  };
}

/** Plain text file with every platform's fields, for saving next to the video. */
export function publishPackText(pack: PublishPack, lang: 'tr' | 'en'): string {
  const L = lang === 'tr'
    ? { yt: 'YouTube', shorts: 'YouTube Shorts', tt: 'TikTok', ig: 'Instagram Reels', title: 'Başlık', desc: 'Açıklama', cap: 'Metin' }
    : { yt: 'YouTube', shorts: 'YouTube Shorts', tt: 'TikTok', ig: 'Instagram Reels', title: 'Title', desc: 'Description', cap: 'Caption' };
  return [
    `== ${L.yt} ==`,
    `${L.title}: ${pack.youtube.title}`,
    `${L.desc}:\n${pack.youtube.description}`,
    '',
    `== ${L.shorts} ==`,
    `${L.title}: ${pack.shorts.title}`,
    `${L.desc}:\n${pack.shorts.description}`,
    '',
    `== ${L.tt} ==`,
    `${L.cap}:\n${pack.tiktok.caption}`,
    '',
    `== ${L.ig} ==`,
    `${L.cap}:\n${pack.instagram.caption}`,
    '',
  ].join('\n');
}
