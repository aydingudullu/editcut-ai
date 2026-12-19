import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownToLine,
  AudioWaveform,
  Flame,
  Loader2,
  Mic,
  Music,
  Play,
  Plus,
  Scissors,
  Search,
  Sparkles,
  Square,
  Trash2,
  Volume2,
  Wand2,
  X,
} from 'lucide-react';
import type { Language } from '../types/studio';
import {
  VIRAL_SFX_PRESETS,
  VOICE_CLARITY_PRESETS,
  buildSfxWavAssetPayload,
  fetchTrendingViralSfx,
  formatDownloadCount,
  searchInternetViralSfx,
  type ViralSfxCategory,
  type ViralSfxPreset,
} from '../engine/viralSfxEngine';

export interface ViralAudioPolishPanelProps {
  lang: Language;
  cutCount: number;
  keywordCount: number;
  musicClipCount: number;
  sfxClipCount: number;
  activeVoiceClarity: 'off' | 'studio' | 'podcast' | 'broadcast';
  onPlaceSfxAtPlayhead: (sfx: ViralSfxPreset) => Promise<void> | void;
  onAutoPlaceSfxOnCuts: (sfx: ViralSfxPreset) => Promise<void> | void;
  onAutoPlaceSfxOnKeywords: (sfx: ViralSfxPreset) => Promise<void> | void;
  onClearSfxTrack: () => void;
  onAutoDuckMusic: (duckLevel: number) => void;
  onApplyVoiceClarity: (preset: 'off' | 'studio' | 'podcast' | 'broadcast') => void;
}

type CategoryFilter = 'all' | 'transition' | 'impact' | 'ui' | 'meme' | 'music';
type SortMode = 'trending' | 'downloads';

const QUICK_SEARCH_TERMS = ['vine boom', 'whoosh', 'cash', 'glitch', 'click', 'applause'];

const BUILTIN_MUSIC_BEDS = VIRAL_SFX_PRESETS.filter((p) => p.category === 'music');

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildSearchHighlightRegex(query: string): RegExp | null {
  const tokens = Array.from(
    new Set(
      query
        .trim()
        .split(/\s+/)
        .map((t) => t.trim())
        .filter(Boolean)
    )
  ).sort((a, b) => b.length - a.length);
  if (tokens.length === 0) return null;
  // Support Turkish dotted/dotless i matching alongside standard case-insensitive search
  const pattern = tokens
    .map((tok) =>
      escapeRegExp(tok).replace(/[iIİı]/g, '[iIİı]')
    )
    .join('|');
  return new RegExp(`(${pattern})`, 'gi');
}

function renderHighlightedText(text: string, regex: RegExp | null): React.ReactNode {
  if (!regex || !text) return text;
  const parts = text.split(regex);
  if (parts.length <= 1) return text;
  return parts.map((part, idx) =>
    idx % 2 === 1 ? (
      <mark
        key={idx}
        className="bg-[#00CAE0]/25 text-[#00CAE0] font-semibold rounded-[3px] px-0.5"
      >
        {part}
      </mark>
    ) : (
      <React.Fragment key={idx}>{part}</React.Fragment>
    )
  );
}

export const ViralAudioPolishPanel: React.FC<ViralAudioPolishPanelProps> = ({
  lang,
  cutCount,
  keywordCount,
  musicClipCount,
  sfxClipCount,
  activeVoiceClarity,
  onPlaceSfxAtPlayhead,
  onAutoPlaceSfxOnCuts,
  onAutoPlaceSfxOnKeywords,
  onClearSfxTrack,
  onAutoDuckMusic,
  onApplyVoiceClarity,
}) => {
  const [category, setCategory] = useState<CategoryFilter>('all');
  const [sortMode, setSortMode] = useState<SortMode>('trending');
  const [searchQuery, setSearchQuery] = useState('');
  const [trendingItems, setTrendingItems] = useState<ViralSfxPreset[]>([]);
  const [searchResults, setSearchResults] = useState<ViralSfxPreset[] | null>(null);
  const [isLoadingLibrary, setIsLoadingLibrary] = useState(true);
  const [isSearching, setIsSearching] = useState(false);
  const [busyItemId, setBusyItemId] = useState<string | null>(null);
  const [previewingId, setPreviewingId] = useState<string | null>(null);
  const [loadingPreviewId, setLoadingPreviewId] = useState<string | null>(null);
  const [duckLevel, setDuckLevel] = useState<number>(0.22);

  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const previewUrlCacheRef = useRef<Map<string, string>>(new Map());
  const searchDebounceRef = useRef<number | null>(null);

  // Fetch live trending viral internet SFX with real download counts on mount & sort change
  useEffect(() => {
    let cancelled = false;
    setIsLoadingLibrary(true);
    fetchTrendingViralSfx(sortMode)
      .then((items) => {
        if (!cancelled && items.length > 0) {
          setTrendingItems(items);
        }
      })
      .catch(() => {
        if (!cancelled && trendingItems.length === 0) {
          setTrendingItems(VIRAL_SFX_PRESETS.filter((p) => p.category !== 'music'));
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoadingLibrary(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sortMode]);

  // Debounced background internet search across Internet Archive sorted by downloads desc
  // (never blocks or hides instant local filtering)
  useEffect(() => {
    if (searchDebounceRef.current) {
      window.clearTimeout(searchDebounceRef.current);
      searchDebounceRef.current = null;
    }
    const q = searchQuery.trim();
    if (q.length < 2) {
      setSearchResults(null);
      setIsSearching(false);
      return;
    }

    let cancelled = false;
    setIsSearching(true);
    searchDebounceRef.current = window.setTimeout(() => {
      searchInternetViralSfx(q, 14)
        .then((items) => {
          if (!cancelled) setSearchResults(items);
        })
        .catch(() => {
          if (!cancelled) setSearchResults(null);
        })
        .finally(() => {
          if (!cancelled) setIsSearching(false);
        });
    }, 320);

    return () => {
      cancelled = true;
      if (searchDebounceRef.current) window.clearTimeout(searchDebounceRef.current);
    };
  }, [searchQuery]);

  useEffect(() => {
    const cache = previewUrlCacheRef.current;
    return () => {
      if (previewAudioRef.current) {
        previewAudioRef.current.pause();
        previewAudioRef.current = null;
      }
      cache.forEach((url) => {
        if (url.startsWith('blob:')) URL.revokeObjectURL(url);
      });
      cache.clear();
    };
  }, []);

  const displayedItems = useMemo(() => {
    const matchesCategory = (p: ViralSfxPreset): boolean => {
      if (category === 'all') return true;
      if (category === 'ui') return p.category === 'ui' || p.category === 'pop';
      return p.category === (category as ViralSfxCategory);
    };

    const baseLibrary =
      trendingItems.length > 0
        ? [...trendingItems, ...BUILTIN_MUSIC_BEDS]
        : VIRAL_SFX_PRESETS;

    const q = searchQuery.trim().toLocaleLowerCase('tr-TR');
    if (!q) {
      if (category === 'music') return BUILTIN_MUSIC_BEDS;
      const nonMusic = trendingItems.length > 0 ? trendingItems : VIRAL_SFX_PRESETS;
      return category === 'all' ? nonMusic : nonMusic.filter(matchesCategory);
    }

    // Instant client-side filter (0ms latency) across names, descriptions, tags & category
    const tokens = q.split(/\s+/).filter(Boolean);
    const localMatches = baseLibrary.filter((item) => {
      if (!matchesCategory(item)) return false;
      const haystack = `${item.nameTr} ${item.nameEn} ${item.descTr} ${item.category} ${(item.tags ?? []).join(' ')}`.toLocaleLowerCase('tr-TR');
      return tokens.every((tok) => haystack.includes(tok));
    });

    if (!searchResults || searchResults.length === 0) {
      return localMatches;
    }

    // Merge remote Archive.org results without duplicating instant matches
    const seen = new Set(localMatches.map((item) => item.id));
    const merged = [...localMatches];
    for (const remote of searchResults) {
      if (seen.has(remote.id)) continue;
      if (!matchesCategory(remote)) continue;
      seen.add(remote.id);
      merged.push(remote);
    }
    return merged;
  }, [searchQuery, searchResults, category, trendingItems]);

  const highlightRegex = useMemo(
    () => buildSearchHighlightRegex(searchQuery),
    [searchQuery]
  );

  const defaultCutWhoosh = useMemo(
    () =>
      trendingItems.find((p) => p.id === 'fast_whoosh_real') ??
      trendingItems.find((p) => p.id === 'whip_switch_swoosh') ??
      VIRAL_SFX_PRESETS[0],
    [trendingItems]
  );

  const defaultKeywordPop = useMemo(
    () =>
      trendingItems.find((p) => p.id === 'confetti_pop_real') ??
      trendingItems.find((p) => p.id === 'mouse_click_real') ??
      VIRAL_SFX_PRESETS[2],
    [trendingItems]
  );

  const handleTogglePreview = async (preset: ViralSfxPreset) => {
    if (previewAudioRef.current) {
      previewAudioRef.current.pause();
      previewAudioRef.current = null;
    }
    if (previewingId === preset.id) {
      setPreviewingId(null);
      setLoadingPreviewId(null);
      return;
    }

    setLoadingPreviewId(preset.id);
    let url = previewUrlCacheRef.current.get(preset.id);
    if (!url) {
      if (preset.streamUrl) {
        try {
          const resp = await fetch(preset.streamUrl, { credentials: 'same-origin' });
          if (!resp.ok) throw new Error(`Preview fetch failed (${resp.status})`);
          const blob = await resp.blob();
          url = URL.createObjectURL(blob);
          previewUrlCacheRef.current.set(preset.id, url);
        } catch {
          setLoadingPreviewId(null);
          setPreviewingId(null);
          return;
        }
      } else {
        const built = buildSfxWavAssetPayload(preset.id, lang);
        url = URL.createObjectURL(built.blob);
        previewUrlCacheRef.current.set(preset.id, url);
      }
    }

    const aud = new Audio(url);
    aud.volume = Math.min(1, preset.defaultVolume * 1.1);
    previewAudioRef.current = aud;

    aud.onplaying = () => {
      if (previewAudioRef.current === aud) {
        setLoadingPreviewId(null);
        setPreviewingId(preset.id);
      }
    };
    aud.onended = () => {
      if (previewAudioRef.current === aud) {
        previewAudioRef.current = null;
        setPreviewingId(null);
        setLoadingPreviewId(null);
      }
    };
    aud.onerror = () => {
      if (previewAudioRef.current === aud) {
        previewAudioRef.current = null;
        setPreviewingId(null);
        setLoadingPreviewId(null);
      }
    };

    try {
      await aud.play();
    } catch {
      setLoadingPreviewId(null);
      setPreviewingId(null);
    }
  };

  const runAction = async (id: string, fn: () => Promise<void> | void) => {
    setBusyItemId(id);
    try {
      await fn();
    } finally {
      setBusyItemId((cur) => (cur === id ? null : cur));
    }
  };

  return (
    <div className="space-y-3.5">
      {/* One-Click Auto-Place Viral SFX Shortcuts */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <p className="text-[11px] font-semibold text-cc-text flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-[#E5A93C]" />
            {lang === 'tr' ? 'Tek Tık Otomatik SFX' : 'One-Click Auto SFX'}
          </p>
          {sfxClipCount > 0 && (
            <button
              type="button"
              onClick={onClearSfxTrack}
              className="inline-flex items-center gap-1 text-[10px] text-cc-muted hover:text-rose-400 transition-colors"
            >
              <Trash2 className="w-3 h-3" />
              {lang === 'tr' ? `SFX Temizle (${sfxClipCount})` : `Clear SFX (${sfxClipCount})`}
            </button>
          )}
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            disabled={busyItemId !== null}
            onClick={() => void runAction('auto_cuts', () => onAutoPlaceSfxOnCuts(defaultCutWhoosh))}
            className="flex flex-col items-start gap-0.5 px-2.5 py-2 rounded-lg border border-cc-border bg-cc-surface hover:border-[#00CAE0] hover:bg-cc-subtle disabled:opacity-50 text-left transition-colors"
          >
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-cc-text whitespace-nowrap">
              {busyItemId === 'auto_cuts' ? (
                <Loader2 className="w-3 h-3 animate-spin text-[#38BDF8]" />
              ) : (
                <Scissors className="w-3 h-3 text-[#38BDF8]" />
              )}
              {lang === 'tr' ? 'Kesimlere Whoosh' : 'Whoosh on Cuts'}
            </span>
            <span className="text-[10px] font-mono tabular-nums text-cc-muted">
              {cutCount > 0
                ? lang === 'tr'
                  ? `${cutCount} kesim noktası`
                  : `${cutCount} cut seam${cutCount === 1 ? '' : 's'}`
                : lang === 'tr'
                  ? 'İmleçte uygula'
                  : 'Place at playhead'}
            </span>
          </button>

          <button
            type="button"
            disabled={busyItemId !== null}
            onClick={() => void runAction('auto_kw', () => onAutoPlaceSfxOnKeywords(defaultKeywordPop))}
            className="flex flex-col items-start gap-0.5 px-2.5 py-2 rounded-lg border border-cc-border bg-cc-surface hover:border-[#E5A93C] hover:bg-cc-subtle disabled:opacity-50 text-left transition-colors"
          >
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-cc-text whitespace-nowrap">
              {busyItemId === 'auto_kw' ? (
                <Loader2 className="w-3 h-3 animate-spin text-[#FACC15]" />
              ) : (
                <Wand2 className="w-3 h-3 text-[#FACC15]" />
              )}
              {lang === 'tr' ? 'Vurgulara Pop' : 'Pop on Keywords'}
            </span>
            <span className="text-[10px] font-mono tabular-nums text-cc-muted">
              {keywordCount > 0
                ? lang === 'tr'
                  ? `${keywordCount} vurgulu kelime`
                  : `${keywordCount} highlighted`
                : lang === 'tr'
                  ? 'Oto vurgula + pop'
                  : 'Auto-pop keywords'}
            </span>
          </button>
        </div>
      </div>

      {/* Live Most-Searched & Most-Downloaded Internet SFX Library */}
      <div className="space-y-2 pt-2 border-t border-cc-border">
        <div className="flex items-center justify-between gap-2">
          <p className="text-[11px] font-semibold text-cc-text flex items-center gap-1.5">
            <Flame className="w-3.5 h-3.5 text-[#E5A93C]" />
            {lang === 'tr' ? 'En Popüler İnternet SFX' : 'Trending Internet SFX'}
          </p>

          <div className="flex items-center gap-1 text-[10px]">
            <button
              type="button"
              onClick={() => setSortMode('trending')}
              className={`px-1.5 py-0.5 rounded transition-colors ${
                sortMode === 'trending'
                  ? 'bg-cc-subtle text-cc-text font-semibold'
                  : 'text-cc-muted hover:text-cc-text'
              }`}
            >
              {lang === 'tr' ? 'Viral' : 'Viral'}
            </button>
            <button
              type="button"
              onClick={() => setSortMode('downloads')}
              className={`px-1.5 py-0.5 rounded transition-colors ${
                sortMode === 'downloads'
                  ? 'bg-cc-subtle text-cc-text font-semibold'
                  : 'text-cc-muted hover:text-cc-text'
              }`}
            >
              {lang === 'tr' ? 'En Çok İndirilen' : 'Most Downloaded'}
            </button>
          </div>
        </div>

        {/* Instant Search & Filter Box (.sidebar-search) */}
        <div className="sidebar-search relative">
          <Search className="w-3.5 h-3.5 text-cc-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && searchQuery) {
                e.preventDefault();
                setSearchQuery('');
              }
            }}
            aria-label={
              lang === 'tr'
                ? 'Ses efektlerinde anlık ara ve filtrele'
                : 'Instant search and filter sound effects'
            }
            placeholder={
              lang === 'tr'
                ? 'Ses efektlerinde anlık ara & filtrele (whoosh, boom, kasa...)'
                : 'Instant filter & search SFX (whoosh, boom, cash...)'
            }
            className="w-full h-8 pl-8 pr-14 rounded-lg bg-cc-surface border border-cc-border text-[11px] text-cc-text placeholder:text-cc-muted focus:outline-none focus:border-[#00CAE0] [&::-webkit-search-cancel-button]:hidden"
          />
          <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1">
            {isSearching && (
              <Loader2 className="w-3 h-3 animate-spin text-[#00CAE0]" />
            )}
            {searchQuery.trim() && (
              <span className="text-[9.5px] font-mono tabular-nums text-cc-muted">
                {displayedItems.length}
              </span>
            )}
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label={lang === 'tr' ? 'Aramayı temizle' : 'Clear search'}
                className="text-cc-muted hover:text-cc-text transition-colors"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Quick Trending Search Chips */}
        {!searchQuery && (
          <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
            {QUICK_SEARCH_TERMS.map((term) => (
              <button
                key={term}
                type="button"
                onClick={() => setSearchQuery(term)}
                className="shrink-0 px-2 py-0.5 rounded border border-cc-border bg-cc-surface hover:bg-cc-subtle text-[10px] text-cc-secondary hover:text-cc-text transition-colors"
              >
                {term}
              </button>
            ))}
          </div>
        )}

        {/* Category Filter Tabs (always visible for instant combined filtering) */}
        <div className="grid grid-cols-6 gap-0.5 p-0.5 rounded-lg bg-cc-subtle border border-cc-border">
          {(
            [
              { id: 'all', tr: 'Tümü', en: 'All' },
              { id: 'transition', tr: 'Geçiş', en: 'Cuts' },
              { id: 'impact', tr: 'Etki', en: 'Hit' },
              { id: 'ui', tr: 'UI', en: 'UI' },
              { id: 'meme', tr: 'Meme', en: 'Meme' },
              { id: 'music', tr: 'Ritim', en: 'Beds' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setCategory(tab.id)}
              className={`py-1 rounded-md text-[10px] font-medium transition-colors whitespace-nowrap ${
                category === tab.id
                  ? 'bg-cc-surface text-cc-text shadow-xs'
                  : 'text-cc-muted hover:text-cc-text'
              }`}
            >
              {lang === 'tr' ? tab.tr : tab.en}
            </button>
          ))}
        </div>

        {/* Sound Rows */}
        <div className="space-y-1 max-h-[285px] overflow-y-auto pr-0.5">
          {(isLoadingLibrary && displayedItems.length === 0) ||
          (isSearching && displayedItems.length === 0) ? (
            <div className="py-6 flex items-center justify-center gap-2 text-[11px] text-cc-muted">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#00CAE0]" />
              <span>
                {isSearching
                  ? lang === 'tr'
                    ? 'En çok indirilen sesler aranıyor…'
                    : 'Searching top downloaded SFX…'
                  : lang === 'tr'
                    ? 'Popüler ses kütüphanesi yükleniyor…'
                    : 'Loading trending SFX library…'}
              </span>
            </div>
          ) : displayedItems.length === 0 ? (
            <div className="py-5 text-center space-y-1">
              <p className="text-[11px] text-cc-muted">
                {lang === 'tr'
                  ? 'Eşleşen ses bulunamadı. Filtreyi temizleyin veya farklı bir kelime yazın.'
                  : 'No matching sounds found. Clear filter or try another keyword.'}
              </p>
              {(searchQuery || category !== 'all') && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setCategory('all');
                  }}
                  className="text-[10.5px] font-medium text-[#00CAE0] hover:underline"
                >
                  {lang === 'tr' ? 'Filtreleri Sıfırla' : 'Reset Filters'}
                </button>
              )}
            </div>
          ) : (
            displayedItems.map((preset) => {
              const isPreviewing = previewingId === preset.id;
              const isLoadingPreview = loadingPreviewId === preset.id;
              const isAdding = busyItemId === preset.id;
              const isCutFriendly = preset.category === 'transition' || preset.category === 'impact';
              const dlText = formatDownloadCount(preset.downloads);
              const titleText = lang === 'tr' ? preset.nameTr : preset.nameEn;
              const descText = lang === 'tr' ? preset.descTr : preset.descEn;
              const matchedTag =
                highlightRegex && preset.tags
                  ? preset.tags.find((tag) => {
                      highlightRegex.lastIndex = 0;
                      const inTag = highlightRegex.test(tag);
                      highlightRegex.lastIndex = 0;
                      const inVisible = highlightRegex.test(`${titleText} ${descText}`);
                      return inTag && !inVisible;
                    })
                  : undefined;

              return (
                <div
                  key={preset.id}
                  className="flex items-center gap-2 px-2 py-1.5 rounded-lg border border-cc-border bg-cc-surface hover:border-cc-secondary/50 transition-colors"
                >
                  <button
                    type="button"
                    onClick={() => void handleTogglePreview(preset)}
                    aria-label={
                      isPreviewing
                        ? lang === 'tr'
                          ? 'Durdur'
                          : 'Stop'
                        : lang === 'tr'
                          ? 'Dinle'
                          : 'Preview'
                    }
                    className={`w-7 h-7 rounded-md flex items-center justify-center shrink-0 transition-colors ${
                      isPreviewing
                        ? 'bg-[#E5A93C] text-[#09090B]'
                        : 'bg-cc-subtle text-cc-secondary hover:text-cc-text'
                    }`}
                  >
                    {isLoadingPreview ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : isPreviewing ? (
                      <Square className="w-3 h-3 fill-current" />
                    ) : (
                      <Play className="w-3 h-3 fill-current ml-0.5" />
                    )}
                  </button>

                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-[11px] font-medium text-cc-text truncate">
                        {renderHighlightedText(titleText, highlightRegex)}
                      </span>
                      {matchedTag && (
                        <span className="shrink-0 text-[9.5px] px-1 py-px rounded bg-cc-subtle border border-cc-border text-cc-secondary">
                          {renderHighlightedText(matchedTag, highlightRegex)}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 text-[10px] text-cc-muted truncate">
                      <span className="font-mono tabular-nums shrink-0">
                        {preset.durationSec.toFixed(preset.durationSec >= 10 ? 0 : 1)}s
                      </span>
                      {dlText && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="inline-flex items-center gap-0.5 font-mono tabular-nums text-cc-secondary shrink-0">
                            <ArrowDownToLine className="w-2.5 h-2.5" />
                            {dlText}
                          </span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span className="truncate">
                        {renderHighlightedText(descText, highlightRegex)}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    {isCutFriendly && cutCount > 0 && (
                      <button
                        type="button"
                        disabled={busyItemId !== null}
                        onClick={() => void runAction(preset.id, () => onAutoPlaceSfxOnCuts(preset))}
                        title={
                          lang === 'tr'
                            ? `Tüm kesimlere ekle (${cutCount})`
                            : `Apply to all cuts (${cutCount})`
                        }
                        className="px-1.5 h-6 rounded border border-cc-border bg-cc-subtle text-[10px] font-medium text-cc-secondary hover:text-cc-text hover:border-[#00CAE0] disabled:opacity-40 transition-colors whitespace-nowrap"
                      >
                        {lang === 'tr' ? 'Kesimler' : 'Cuts'}
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busyItemId !== null}
                      onClick={() => void runAction(preset.id, () => onPlaceSfxAtPlayhead(preset))}
                      title={
                        preset.category === 'music'
                          ? lang === 'tr'
                            ? 'A2 Müzik kanalına ekle'
                            : 'Add to A2 Music track'
                          : lang === 'tr'
                            ? 'İmleç konumuna ekle'
                            : 'Add at playhead'
                      }
                      className="h-6 px-2 rounded bg-cc-accent-soft text-cc-accent-ink hover:bg-cc-accent hover:text-[#051316] disabled:opacity-40 text-[10px] font-semibold inline-flex items-center gap-0.5 transition-colors whitespace-nowrap"
                    >
                      {isAdding ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Plus className="w-3 h-3" />
                      )}
                      {lang === 'tr' ? 'Ekle' : 'Add'}
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Music Auto-Ducking */}
      <div className="space-y-2 pt-2.5 border-t border-cc-border">
        <div className="flex items-center justify-between gap-2">
          <p className="text-[11px] font-semibold text-cc-text flex items-center gap-1.5">
            <Music className="w-3.5 h-3.5 text-[#2FB37E]" />
            {lang === 'tr' ? 'Otomatik Müzik Kısma (Ducking)' : 'Auto-Duck Background Music'}
          </p>
          <span className="text-[10px] font-mono tabular-nums text-cc-muted">
            {musicClipCount > 0
              ? lang === 'tr'
                ? `${musicClipCount} klip`
                : `${musicClipCount} clip${musicClipCount === 1 ? '' : 's'}`
              : lang === 'tr'
                ? 'A2 boş'
                : 'No A2'}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <div className="grid grid-cols-3 gap-1 flex-1 p-0.5 rounded-lg bg-cc-subtle border border-cc-border">
            {[
              { val: 0.32, label: '32%' },
              { val: 0.22, label: '22%' },
              { val: 0.12, label: '12%' },
            ].map((opt) => (
              <button
                key={opt.val}
                type="button"
                onClick={() => setDuckLevel(opt.val)}
                className={`py-1 rounded text-[10px] font-mono tabular-nums transition-colors ${
                  duckLevel === opt.val
                    ? 'bg-cc-surface text-cc-text font-semibold'
                    : 'text-cc-muted hover:text-cc-text'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => onAutoDuckMusic(duckLevel)}
            className="px-2.5 py-1.5 rounded-lg border border-[#2FB37E]/50 bg-[#2FB37E]/12 text-[#2FB37E] hover:bg-[#2FB37E]/20 text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0"
          >
            {lang === 'tr' ? 'Konuşmada Kıs' : 'Auto-Duck'}
          </button>
        </div>
      </div>

      {/* One-Click Voice Clarity Presets */}
      <div className="space-y-2 pt-2.5 border-t border-cc-border">
        <p className="text-[11px] font-semibold text-cc-text flex items-center gap-1.5">
          <Mic className="w-3.5 h-3.5 text-[#E5A93C]" />
          {lang === 'tr' ? 'Tek Tık Ses Netliği (Voice Clarity)' : 'One-Click Voice Clarity'}
        </p>

        <div className="grid grid-cols-2 gap-1.5">
          {VOICE_CLARITY_PRESETS.map((preset) => {
            const active = activeVoiceClarity === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => onApplyVoiceClarity(preset.id)}
                className={`p-2 rounded-lg border text-left transition-colors ${
                  active
                    ? 'border-[#E5A93C] bg-[#E5A93C]/12 text-cc-text'
                    : 'border-cc-border bg-cc-surface hover:bg-cc-subtle text-cc-secondary hover:text-cc-text'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[11px] font-semibold truncate">
                    {lang === 'tr' ? preset.labelTr : preset.labelEn}
                  </span>
                  {preset.id !== 'off' && (
                    <Volume2 className="w-3 h-3 text-[#E5A93C] shrink-0" />
                  )}
                </div>
                <p className="text-[10px] text-cc-muted truncate mt-0.5">
                  {lang === 'tr' ? preset.descTr : preset.descEn}
                </p>
              </button>
            );
          })}
        </div>
      </div>

      {/* Subtle attribution line */}
      <p className="text-[10px] text-cc-muted flex items-center gap-1 pt-1">
        <AudioWaveform className="w-3 h-3 shrink-0" />
        {lang === 'tr'
          ? 'Gerçek sesler Internet Archive canlı indirme verileriyle sıralanır.'
          : 'Real audio ranked by live Internet Archive download counts.'}
      </p>
    </div>
  );
};
