import type { Express } from 'express';
import { createRateLimiter } from './securityMiddleware';

export type CuratedSfxCategory = 'transition' | 'impact' | 'ui' | 'meme';

export interface ViralSfxItemDto {
  id: string;
  identifier: string;
  fileName: string;
  category: CuratedSfxCategory;
  nameTr: string;
  nameEn: string;
  descTr: string;
  descEn: string;
  durationSec: number;
  anchorSec: number;
  defaultVolume: number;
  accentHex: string;
  downloads: number;
  source: 'archive';
  streamUrl: string;
  tags?: string[];
}

interface CuratedArchiveSfx {
  id: string;
  identifier: string;
  fileName: string;
  category: CuratedSfxCategory;
  nameTr: string;
  nameEn: string;
  descTr: string;
  descEn: string;
  durationSec: number;
  anchorSec: number;
  defaultVolume: number;
  accentHex: string;
  baselineDownloads: number;
  tags: string[];
}

/**
 * Curated top most-searched & most-downloaded viral Reels/Shorts/TikTok/CapCut editing SFX,
 * backed by real verified audio files hosted on Internet Archive with live download counts.
 */
export const CURATED_VIRAL_ARCHIVE_SFX: CuratedArchiveSfx[] = [
  {
    id: 'vine_boom',
    identifier: 'vine-boom-sound-effect',
    fileName: 'Vine Boom Sound Effect.m4a',
    category: 'impact',
    nameTr: 'Vine Boom',
    nameEn: 'Vine Boom',
    descTr: 'Sosyal medyanın #1 şok & vurgu bası',
    descEn: '#1 viral comedic & dramatic bass boom',
    durationSec: 3.09,
    anchorSec: 0.05,
    defaultVolume: 0.8,
    accentHex: '#EF4444',
    baselineDownloads: 8113,
    tags: ['vine', 'boom', 'meme', 'impact', 'bass'],
  },
  {
    id: 'cash_register_kaching',
    identifier: 'cash-register-kaching-sound-effect-hd_202006',
    fileName: 'Cash Register (Kaching) - Sound Effect (HD).mp3',
    category: 'ui',
    nameTr: 'Kasa Sesi (Cha-Ching)',
    nameEn: 'Cash Register Cha-Ching',
    descTr: 'Para, satış ve kazanç vurguları',
    descEn: 'Money, sales & win moment classic',
    durationSec: 3.13,
    anchorSec: 0.08,
    defaultVolume: 0.72,
    accentHex: '#22C55E',
    baselineDownloads: 17404,
    tags: ['cash', 'money', 'kaching', 'para', 'coin'],
  },
  {
    id: 'fast_whoosh_real',
    identifier: 'fast-whoosh-sound-effect-created-by-homemadesfx',
    fileName: 'Fast Whoosh Sound Effect  Created by @homemadesfx.mp3',
    category: 'transition',
    nameTr: 'Hızlı Sinematik Whoosh',
    nameEn: 'Fast Cinematic Whoosh',
    descTr: 'Reels & Shorts kesim geçişlerinin vazgeçilmezi',
    descEn: 'Pro fast cut transition whoosh',
    durationSec: 2.93,
    anchorSec: 0.28,
    defaultVolume: 0.75,
    accentHex: '#38BDF8',
    baselineDownloads: 852,
    tags: ['whoosh', 'swoosh', 'transition', 'cut', 'geçiş'],
  },
  {
    id: 'whip_switch_swoosh',
    identifier: 'WhooshSwoosh',
    fileName: 'Shooting Switch.mp3',
    category: 'transition',
    nameTr: 'Whip Swoosh Geçiş',
    nameEn: 'Whip Switch Swoosh',
    descTr: 'Sıkı jump-cut & hızlı sahne geçişi',
    descEn: 'Snappy 1s whip transition for fast cuts',
    durationSec: 1.07,
    anchorSec: 0.22,
    defaultVolume: 0.78,
    accentHex: '#06B6D4',
    baselineDownloads: 608,
    tags: ['swoosh', 'whoosh', 'whip', 'cut'],
  },
  {
    id: 'windows_xp_error',
    identifier: 'windowsxperror1',
    fileName: 'windows_xp_error (1).mp3',
    category: 'meme',
    nameTr: 'Windows XP Hata',
    nameEn: 'Windows XP Error',
    descTr: 'Hata, şaşkınlık ve yanlış anlar',
    descEn: 'Iconic error ding for fails & brain freeze',
    durationSec: 1.07,
    anchorSec: 0.04,
    defaultVolume: 0.75,
    accentHex: '#F97316',
    baselineDownloads: 13346,
    tags: ['error', 'windows', 'fail', 'hata', 'meme'],
  },
  {
    id: 'sad_trombone',
    identifier: 'SadTrombone',
    fileName: '73581__benboncan__sad-trombone.mp3',
    category: 'meme',
    nameTr: 'Üzgün Trombon (Fail)',
    nameEn: 'Sad Trombone (Fail)',
    descTr: 'Komik başarısızlık & hayal kırıklığı',
    descEn: 'Classic comedic fail horn',
    durationSec: 3.0,
    anchorSec: 0.05,
    defaultVolume: 0.72,
    accentHex: '#A855F7',
    baselineDownloads: 5821,
    tags: ['fail', 'sad', 'trombone', 'comedy', 'meme'],
  },
  {
    id: 'camera_shutter_real',
    identifier: 'camera-shutter-6305-1',
    fileName: 'camera-shutter-6305 (1).mp3',
    category: 'transition',
    nameTr: 'DSLR Kamera Deklanşör',
    nameEn: 'DSLR Camera Shutter',
    descTr: 'Freeze-frame ve fotoğraf flaş geçişi',
    descEn: 'Crisp real shutter snap for freeze frames',
    durationSec: 0.34,
    anchorSec: 0.04,
    defaultVolume: 0.8,
    accentHex: '#FB923C',
    baselineDownloads: 3315,
    tags: ['camera', 'shutter', 'flash', 'freeze', 'photo'],
  },
  {
    id: 'glitch_hit_real',
    identifier: 'glitch-sound-effect',
    fileName: 'Glitch_Sound_Effect.mp3',
    category: 'transition',
    nameTr: 'Dijital Glitch Geçiş',
    nameEn: 'Digital Glitch Cut',
    descTr: 'Teknoloji & hızlı tempo sahne kesimi',
    descEn: 'Modern digital glitch transition hit',
    durationSec: 4.78,
    anchorSec: 0.08,
    defaultVolume: 0.68,
    accentHex: '#F472B6',
    baselineDownloads: 2136,
    tags: ['glitch', 'tech', 'digital', 'transition'],
  },
  {
    id: 'drum_roll_suspense',
    identifier: 'DrumRoll',
    fileName: 'DrumRoll.mp3',
    category: 'impact',
    nameTr: 'Gerilim Trampet (Drum Roll)',
    nameEn: 'Suspense Drum Roll',
    descTr: 'Büyük açıklama ve sonuç öncesi gerilim',
    descEn: 'Classic suspense build-up before a reveal',
    durationSec: 7.03,
    anchorSec: 0.1,
    defaultVolume: 0.68,
    accentHex: '#EAB308',
    baselineDownloads: 2038,
    tags: ['drum', 'roll', 'suspense', 'reveal', 'riser'],
  },
  {
    id: 'bruh_meme',
    identifier: 'movie_1_201907',
    fileName: 'movie_1.mp3',
    category: 'meme',
    nameTr: 'Bruh Efekti',
    nameEn: 'Bruh Sound Effect',
    descTr: 'En çok kullanılan viral tepki sesi',
    descEn: 'Top viral deadpan reaction meme',
    durationSec: 0.84,
    anchorSec: 0.03,
    defaultVolume: 0.78,
    accentHex: '#EC4899',
    baselineDownloads: 1522,
    tags: ['bruh', 'meme', 'reaction', 'comedy'],
  },
  {
    id: 'airhorn_hype',
    identifier: 'AirHorn',
    fileName: 'AirHorn.mp3',
    category: 'meme',
    nameTr: 'MLG Airhorn',
    nameEn: 'Hype Airhorn',
    descTr: 'Gol, zafer ve yüksek enerji anları',
    descEn: 'Classic hype horn for big wins',
    durationSec: 5.43,
    anchorSec: 0.04,
    defaultVolume: 0.64,
    accentHex: '#F59E0B',
    baselineDownloads: 1162,
    tags: ['airhorn', 'horn', 'hype', 'meme', 'win'],
  },
  {
    id: 'mouse_click_real',
    identifier: 'mouse-click-sound-effect_202609',
    fileName: 'Mouse Click Sound Effect.mp3',
    category: 'ui',
    nameTr: 'Mouse Tıklama',
    nameEn: 'Crisp Mouse Click',
    descTr: 'Ekran kaydı, buton & kelime vurgusu',
    descEn: 'Clean click for UI pop-ins & captions',
    durationSec: 0.91,
    anchorSec: 0.05,
    defaultVolume: 0.78,
    accentHex: '#60A5FA',
    baselineDownloads: 642,
    tags: ['click', 'mouse', 'ui', 'button', 'tık'],
  },
  {
    id: 'confetti_pop_real',
    identifier: 'confetti-pop-sound-effect',
    fileName: 'confetti-pop-sound-effect.mp3',
    category: 'ui',
    nameTr: 'Konfeti & Kelime Pop',
    nameEn: 'Confetti & Caption Pop',
    descTr: 'Altyazı patlaması & kutlama anı',
    descEn: 'Snappy pop for keywords & celebrations',
    durationSec: 1.78,
    anchorSec: 0.06,
    defaultVolume: 0.75,
    accentHex: '#FACC15',
    baselineDownloads: 370,
    tags: ['pop', 'confetti', 'caption', 'celebrate'],
  },
  {
    id: 'iphone_ping',
    identifier: 'iPhone-Notification-Sound-_HD_',
    fileName: 'iPhone-Notification-Sound-_HD_.mp3',
    category: 'ui',
    nameTr: 'iPhone Bildirim Sesi',
    nameEn: 'iPhone Notification Ping',
    descTr: 'Dikkat çeken mesaj & bildirim kancası',
    descEn: 'Scroll-stopping phone notification ping',
    durationSec: 3.0,
    anchorSec: 0.04,
    defaultVolume: 0.72,
    accentHex: '#38BDF8',
    baselineDownloads: 355,
    tags: ['iphone', 'notification', 'ping', 'ding', 'mesaj'],
  },
  {
    id: 'slack_confirm_chime',
    identifier: 'slack_sfx',
    fileName: 'confirm_delivery.mp3',
    category: 'ui',
    nameTr: 'Temiz Bildirim Zili',
    nameEn: 'Clean UI Chime',
    descTr: '1.4M indirmeli koleksiyondan modern ding',
    descEn: 'Modern clean chime from 1.4M+ download pack',
    durationSec: 0.71,
    anchorSec: 0.03,
    defaultVolume: 0.76,
    accentHex: '#2FB37E',
    baselineDownloads: 1410565,
    tags: ['ding', 'chime', 'notification', 'slack', 'ui'],
  },
  {
    id: 'cinematic_sub_boom',
    identifier: 'boom-sound-effects-low-bass-booms-cinematic-hits-no-copyright-sfx-cc-0',
    fileName: 'Ledakan 4.mp3',
    category: 'impact',
    nameTr: 'Sinematik Bas Patlaması',
    nameEn: 'Cinematic Sub Boom',
    descTr: 'Fragman & başlık düşüşü için derin boom',
    descEn: 'Trailer-grade deep bass hit (CC0)',
    durationSec: 4.7,
    anchorSec: 0.08,
    defaultVolume: 0.74,
    accentHex: '#DC2626',
    baselineDownloads: 310,
    tags: ['boom', 'cinematic', 'impact', 'hit', 'trailer'],
  },
  {
    id: 'glass_break_real',
    identifier: '11325622-glass-breaking-sound-effect-240679-2',
    fileName: '11325622-glass-breaking-sound-effect-240679 (2).mp3',
    category: 'impact',
    nameTr: 'Cam Kırılması',
    nameEn: 'Glass Shatter',
    descTr: 'Ani kesinti & beklenmedik plot twist',
    descEn: 'Sudden shock & plot twist shatter',
    durationSec: 1.54,
    anchorSec: 0.05,
    defaultVolume: 0.72,
    accentHex: '#94A3B8',
    baselineDownloads: 305,
    tags: ['glass', 'break', 'shatter', 'shock', 'cam'],
  },
  {
    id: 'wilhelm_scream',
    identifier: 'WilhelmScreamSample',
    fileName: 'WilhelmScream.mp3',
    category: 'meme',
    nameTr: 'Wilhelm Çığlığı',
    nameEn: 'Wilhelm Scream',
    descTr: 'Sinema tarihinin 356K+ indirmeli efsanesi',
    descEn: 'Legendary 356K+ download cinema scream',
    durationSec: 1.0,
    anchorSec: 0.04,
    defaultVolume: 0.7,
    accentHex: '#E11D48',
    baselineDownloads: 356413,
    tags: ['scream', 'wilhelm', 'cinema', 'meme', 'comedy'],
  },
  {
    id: 'anime_wow',
    identifier: 'anime-wow',
    fileName: 'anime-wow.mp3',
    category: 'meme',
    nameTr: 'Anime Wow',
    nameEn: 'Anime Wow',
    descTr: 'Abartılı şaşkınlık & komik beğeni',
    descEn: 'Viral exaggerated amazement reaction',
    durationSec: 4.18,
    anchorSec: 0.05,
    defaultVolume: 0.72,
    accentHex: '#C084FC',
    baselineDownloads: 84,
    tags: ['anime', 'wow', 'meme', 'reaction'],
  },
];

const IDENTIFIER_RE = /^[A-Za-z0-9._-]{1,120}$/;
const AUDIO_EXT_RE = /\.(mp3|wav|ogg|m4a)$/i;
const MAX_AUDIO_BYTES = 8 * 1024 * 1024;
const MAX_CACHE_ENTRIES = 36;
const MAX_CACHE_TOTAL_BYTES = 24 * 1024 * 1024;
const TRENDING_TTL_MS = 30 * 60 * 1000;
const SEARCH_TTL_MS = 10 * 60 * 1000;

export function isValidArchiveIdentifier(id: string): boolean {
  return typeof id === 'string' && IDENTIFIER_RE.test(id) && !id.includes('..');
}

export function isValidArchiveFileName(name: string): boolean {
  if (typeof name !== 'string' || name.length < 5 || name.length > 220) return false;
  if (name.includes('..') || name.includes('/') || name.includes('\\')) return false;
  if (/[\x00-\x1f\x7f]/.test(name)) return false;
  return AUDIO_EXT_RE.test(name);
}

export function sanitizeSfxSearchQuery(raw: string): string {
  return raw
    .replace(/["():\\^~*?!{}\[\]+|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}

export function buildArchiveStreamPath(identifier: string, fileName: string): string {
  return `/api/sfx/stream?identifier=${encodeURIComponent(identifier)}&file=${encodeURIComponent(fileName)}`;
}

function parseArchiveLengthSec(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) return raw;
  if (typeof raw !== 'string') return 2.0;
  const trimmed = raw.trim();
  if (/^\d+(\.\d+)?$/.test(trimmed)) return Number(trimmed);
  const parts = trimmed.split(':').map(Number);
  if (parts.every((n) => Number.isFinite(n))) {
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  }
  return 2.0;
}

function mimeForAudioFile(fileName: string): string {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.wav')) return 'audio/wav';
  if (lower.endsWith('.ogg')) return 'audio/ogg';
  if (lower.endsWith('.m4a')) return 'audio/mp4';
  return 'audio/mpeg';
}

interface CachedAudio {
  buffer: Buffer;
  contentType: string;
}

const audioCache = new Map<string, CachedAudio>();
let audioCacheBytes = 0;

function putCachedAudio(key: string, entry: CachedAudio): void {
  if (audioCache.has(key)) {
    const old = audioCache.get(key)!;
    audioCacheBytes -= old.buffer.byteLength;
    audioCache.delete(key);
  }
  audioCache.set(key, entry);
  audioCacheBytes += entry.buffer.byteLength;
  while (audioCache.size > MAX_CACHE_ENTRIES || audioCacheBytes > MAX_CACHE_TOTAL_BYTES) {
    const oldestKey = audioCache.keys().next().value;
    if (!oldestKey) break;
    const removed = audioCache.get(oldestKey);
    if (removed) audioCacheBytes -= removed.buffer.byteLength;
    audioCache.delete(oldestKey);
  }
}

let cachedTrending: { fetchedAt: number; items: ViralSfxItemDto[] } | null = null;
const searchCache = new Map<string, { fetchedAt: number; items: ViralSfxItemDto[] }>();

async function refreshTrendingDownloads(): Promise<ViralSfxItemDto[]> {
  if (cachedTrending && Date.now() - cachedTrending.fetchedAt < TRENDING_TTL_MS) {
    return cachedTrending.items;
  }

  const downloadMap = new Map<string, number>();
  try {
    const idClause = CURATED_VIRAL_ARCHIVE_SFX.map((c) => c.identifier).join(' OR ');
    const q = encodeURIComponent(`identifier:(${idClause})`);
    const url = `https://archive.org/advancedsearch.php?q=${q}&fl[]=identifier,downloads&rows=${CURATED_VIRAL_ARCHIVE_SFX.length + 5}&output=json`;
    const resp = await fetch(url, {
      signal: AbortSignal.timeout(4500),
      headers: { 'User-Agent': 'ClipCutStudio/1.0' },
    });
    if (resp.ok) {
      const json = (await resp.json()) as {
        response?: { docs?: Array<{ identifier?: string; downloads?: number }> };
      };
      for (const doc of json.response?.docs ?? []) {
        if (doc.identifier && typeof doc.downloads === 'number') {
          downloadMap.set(doc.identifier, doc.downloads);
        }
      }
    }
  } catch {
    // Graceful fallback to live-verified baseline counts
  }

  const items: ViralSfxItemDto[] = CURATED_VIRAL_ARCHIVE_SFX.map((c) => ({
    id: c.id,
    identifier: c.identifier,
    fileName: c.fileName,
    category: c.category,
    nameTr: c.nameTr,
    nameEn: c.nameEn,
    descTr: c.descTr,
    descEn: c.descEn,
    durationSec: c.durationSec,
    anchorSec: c.anchorSec,
    defaultVolume: c.defaultVolume,
    accentHex: c.accentHex,
    downloads: downloadMap.get(c.identifier) ?? c.baselineDownloads,
    source: 'archive',
    streamUrl: buildArchiveStreamPath(c.identifier, c.fileName),
    tags: c.tags,
  }));

  cachedTrending = { fetchedAt: Date.now(), items };
  return items;
}

async function resolvePlayableArchiveFile(
  identifier: string
): Promise<{ fileName: string; durationSec: number } | null> {
  if (!isValidArchiveIdentifier(identifier)) return null;
  try {
    const resp = await fetch(`https://archive.org/metadata/${encodeURIComponent(identifier)}`, {
      signal: AbortSignal.timeout(4500),
      headers: { 'User-Agent': 'ClipCutStudio/1.0' },
    });
    if (!resp.ok) return null;
    const meta = (await resp.json()) as {
      files?: Array<{ name?: string; size?: string | number; length?: string | number }>;
    };
    const candidates = (meta.files ?? [])
      .filter((f) => {
        if (!f.name || !isValidArchiveFileName(f.name)) return false;
        const size = Number(f.size ?? 0);
        if (size > MAX_AUDIO_BYTES) return false;
        const dur = parseArchiveLengthSec(f.length);
        return dur > 0.05 && dur <= 35;
      })
      .sort((a, b) => {
        const aMp3 = /\.mp3$/i.test(a.name || '') ? 0 : 1;
        const bMp3 = /\.mp3$/i.test(b.name || '') ? 0 : 1;
        if (aMp3 !== bMp3) return aMp3 - bMp3;
        return parseArchiveLengthSec(a.length) - parseArchiveLengthSec(b.length);
      });

    const best = candidates[0];
    if (!best?.name) return null;
    return {
      fileName: best.name,
      durationSec: Number(parseArchiveLengthSec(best.length).toFixed(2)),
    };
  } catch {
    return null;
  }
}

async function searchLiveInternetSfx(rawQuery: string, limit = 10): Promise<ViralSfxItemDto[]> {
  const clean = sanitizeSfxSearchQuery(rawQuery);
  if (!clean) return refreshTrendingDownloads();

  const cacheKey = `${clean.toLowerCase()}:${limit}`;
  const hit = searchCache.get(cacheKey);
  if (hit && Date.now() - hit.fetchedAt < SEARCH_TTL_MS) {
    return hit.items;
  }

  // First include matching curated viral hits (instant & verified)
  const trending = await refreshTrendingDownloads();
  const terms = clean.toLowerCase().split(' ').filter(Boolean);
  const curatedMatches = trending.filter((item) => {
    const haystack = `${item.nameTr} ${item.nameEn} ${item.descTr} ${item.descEn} ${(item.tags ?? []).join(' ')}`.toLowerCase();
    return terms.every((t) => haystack.includes(t));
  });

  // Query Internet Archive sorted by downloads descending
  const titleTerms = terms.map((t) => `title:${t}`).join(' AND ');
  const solr = encodeURIComponent(
    `mediatype:audio AND (${titleTerms}) NOT subject:librivox NOT subject:audiobook`
  );
  const url = `https://archive.org/advancedsearch.php?q=${solr}&fl[]=identifier,title,downloads&sort[]=downloads+desc&rows=12&output=json`;

  const liveItems: ViralSfxItemDto[] = [];
  try {
    const resp = await fetch(url, {
      signal: AbortSignal.timeout(5500),
      headers: { 'User-Agent': 'ClipCutStudio/1.0' },
    });
    if (resp.ok) {
      const json = (await resp.json()) as {
        response?: { docs?: Array<{ identifier?: string; title?: string; downloads?: number }> };
      };
      const seenIds = new Set(curatedMatches.map((m) => m.identifier));
      const docs = (json.response?.docs ?? [])
        .filter((d) => d.identifier && isValidArchiveIdentifier(d.identifier) && !seenIds.has(d.identifier))
        .slice(0, 7);

      const resolved = await Promise.all(
        docs.map(async (doc) => {
          const fileInfo = await resolvePlayableArchiveFile(doc.identifier!);
          if (!fileInfo) return null;
          const cleanTitle = String(doc.title || doc.identifier)
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 56);
          const item: ViralSfxItemDto = {
            id: `ia_${doc.identifier}`,
            identifier: doc.identifier!,
            fileName: fileInfo.fileName,
            category: 'impact',
            nameTr: cleanTitle,
            nameEn: cleanTitle,
            descTr: 'İnternet Arşivi · En çok indirilen SFX',
            descEn: 'Internet Archive · Top downloaded SFX',
            durationSec: fileInfo.durationSec,
            anchorSec: Math.min(0.15, fileInfo.durationSec * 0.15),
            defaultVolume: 0.74,
            accentHex: '#38BDF8',
            downloads: typeof doc.downloads === 'number' ? doc.downloads : 0,
            source: 'archive',
            streamUrl: buildArchiveStreamPath(doc.identifier!, fileInfo.fileName),
          };
          return item;
        })
      );

      for (const r of resolved) {
        if (r) liveItems.push(r);
      }
    }
  } catch {
    // Keep curated matches if live Archive query times out
  }

  const combined = [...curatedMatches, ...liveItems]
    .sort((a, b) => b.downloads - a.downloads)
    .slice(0, Math.max(1, Math.min(20, limit)));

  searchCache.set(cacheKey, { fetchedAt: Date.now(), items: combined });
  if (searchCache.size > 60) {
    const firstKey = searchCache.keys().next().value;
    if (firstKey) searchCache.delete(firstKey);
  }
  return combined;
}

export function registerViralSfxRoutes(app: Express): void {
  const sfxLimiter = createRateLimiter({ windowMs: 60_000, max: 90 });

  app.get('/api/sfx/trending', sfxLimiter, async (req, res) => {
    try {
      const sort = req.query.sort === 'downloads' ? 'downloads' : 'trending';
      const items = await refreshTrendingDownloads();
      const ordered = sort === 'downloads' ? [...items].sort((a, b) => b.downloads - a.downloads) : items;
      res.json({ ok: true, source: 'archive.org', items: ordered });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to load trending SFX',
      });
    }
  });

  app.get('/api/sfx/search', sfxLimiter, async (req, res) => {
    try {
      const q = typeof req.query.q === 'string' ? req.query.q : '';
      const rawLimit = Number(req.query.limit ?? 12);
      const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(20, Math.round(rawLimit))) : 12;
      const items = await searchLiveInternetSfx(q, limit);
      res.json({ ok: true, query: sanitizeSfxSearchQuery(q), source: 'archive.org', items });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Live SFX search failed',
      });
    }
  });

  app.get('/api/sfx/stream', sfxLimiter, async (req, res) => {
    const identifier = typeof req.query.identifier === 'string' ? req.query.identifier.trim() : '';
    const fileName = typeof req.query.file === 'string' ? req.query.file.trim() : '';

    if (!isValidArchiveIdentifier(identifier) || !isValidArchiveFileName(fileName)) {
      res.status(400).json({ error: 'Invalid SFX identifier or filename.' });
      return;
    }

    const cacheKey = `${identifier}/${fileName}`;
    const cached = audioCache.get(cacheKey);
    if (cached) {
      res.setHeader('Content-Type', cached.contentType);
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(cached.buffer);
      return;
    }

    try {
      const targetUrl = `https://archive.org/download/${encodeURIComponent(identifier)}/${encodeURIComponent(fileName)}`;
      const upstream = await fetch(targetUrl, {
        signal: AbortSignal.timeout(10_000),
        redirect: 'follow',
        headers: { 'User-Agent': 'ClipCutStudio/1.0' },
      });

      // Verify redirect stayed strictly on archive.org infrastructure
      const finalHost = new URL(upstream.url).hostname.toLowerCase();
      if (finalHost !== 'archive.org' && !finalHost.endsWith('.archive.org')) {
        res.status(502).json({ error: 'Blocked unexpected upstream audio host.' });
        return;
      }

      if (!upstream.ok) {
        res.status(upstream.status === 404 ? 404 : 502).json({ error: 'Audio file unavailable.' });
        return;
      }

      const contentLength = Number(upstream.headers.get('content-length') ?? 0);
      if (contentLength > MAX_AUDIO_BYTES) {
        res.status(413).json({ error: 'Audio file exceeds size limit.' });
        return;
      }

      const arr = await upstream.arrayBuffer();
      if (arr.byteLength === 0 || arr.byteLength > MAX_AUDIO_BYTES) {
        res.status(413).json({ error: 'Audio payload out of bounds.' });
        return;
      }

      const upstreamType = (upstream.headers.get('content-type') || '').toLowerCase();
      const contentType =
        upstreamType.startsWith('audio/') ? upstreamType.split(';')[0] : mimeForAudioFile(fileName);
      const buffer = Buffer.from(arr);

      putCachedAudio(cacheKey, { buffer, contentType });

      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(buffer);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to fetch audio stream.',
      });
    }
  });
}
