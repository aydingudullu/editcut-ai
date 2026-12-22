import { retimeFraming } from './tracking/framingRetime';
import {
  CameraTrackKeyframe,
  DEFAULT_COLOR_GRADE,
  DEFAULT_TRANSFORM,
  DirectorSceneCut,
  FadeCurve,
  Language,
  MediaAsset,
  ProjectState,
  TimelineClip,
  TimelineMarker,
  TransitionType,
  VideoSceneAnalysis,
} from '../types/studio';
import { findMusicClips } from './audioMixTools';
import { isDubClip } from './dubMix';

const r3 = (n: number): number => Number(n.toFixed(3));
const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

const uid = (prefix: string): string =>
  `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

function normalizeText(s: string): string {
  return s
    .toLocaleLowerCase('tr-TR')
    .replace(/\u0307/g, '')
    .replace(/[ıİ]/g, 'i')
    .replace(/[şŞ]/g, 's')
    .replace(/[ğĞ]/g, 'g')
    .replace(/[üÜ]/g, 'u')
    .replace(/[öÖ]/g, 'o')
    .replace(/[çÇ]/g, 'c')
    .replace(/[^a-z0-9\s]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function levenshteinDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const prev = new Array<number>(b.length + 1);
  const curr = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= b.length; j++) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j];
  }
  return prev[b.length];
}

/**
 * Typo- and Turkish-suffix-tolerant token matcher.
 * Examples: "familla" matches "familia" (edit distance 1), "fiyat" matches "fiyati".
 */
export function fuzzyTokenMatches(queryToken: string, wordToken: string): boolean {
  const q = normalizeText(queryToken);
  const w = normalizeText(wordToken);
  if (!q || !w) return false;
  if (w === q) return true;
  if (q.length >= 3 && (w.startsWith(q) || (w.length >= 4 && q.startsWith(w)))) return true;
  const qStem = q.length >= 5 ? q.slice(0, -1) : q;
  if (qStem.length >= 4 && w.startsWith(qStem)) return true;
  // Compare against word prefix of similar length (handles Turkish suffixes like "familiada" / "sagradayi")
  const wSlice = w.length > q.length + 2 ? w.slice(0, q.length + 1) : w;
  const maxDist = q.length >= 8 ? 2 : q.length >= 5 ? 1 : 0;
  if (maxDist > 0 && Math.abs(wSlice.length - q.length) <= maxDist) {
    if (levenshteinDistance(q, wSlice) <= maxDist) return true;
    if (w.length !== wSlice.length && Math.abs(w.length - q.length) <= maxDist) {
      if (levenshteinDistance(q, w) <= maxDist) return true;
    }
  }
  return false;
}

/**
 * Detects topic-focused short video / summary prompts in Turkish and English, e.g.:
 * "sagrada familla ile ilgili kısa video istiyorum" -> { topic: "sagrada familla" }
 * "make a 30s short video about Sagrada Familia" -> { topic: "Sagrada Familia", targetDurationSec: 30 }
 */
export function extractTopicFromShortVideoPrompt(
  prompt: string
): { topic: string; targetDurationSec?: number } | null {
  const raw = prompt.trim();
  if (raw.length < 6) return null;
  const lower = raw.toLocaleLowerCase('tr-TR').replace(/\u0307/g, '');

  const minMatch = lower.match(/(\d+(?:[.,]\d+)?)\s*(?:dk|dakika|min|minute)/);
  const secMatch = lower.match(/(\d+(?:[.,]\d+)?)\s*(?:sn|saniye|sec|second|s\b)/);
  const targetDurationSec = minMatch
    ? Math.round(parseFloat(minMatch[1].replace(',', '.')) * 60)
    : secMatch
      ? Math.round(parseFloat(secMatch[1].replace(',', '.')))
      : undefined;

  const isVideoBuildIntent =
    /(k[ıi]sa\s*video|video\s*(?:istiyorum|yap|haz[ıi]rla|olu[şs]tur|[çc][ıi]kar|kes|kurgula)|[öo]zet\s*(?:video|klip|yap|haz[ıi]rla|[çc][ıi]kar|istiyorum)|reels|shorts|klip\s*(?:yap|haz[ıi]rla|[çc][ıi]kar|istiyorum|kes)|short\s*video|clip\s*about|video\s*about|summary\s*about|highlights?\s*(?:of|about))/.test(
      lower
    );
  if (!isVideoBuildIntent) return null;

  // Turkish patterns: "<topic> ile ilgili ...", "<topic> hakkında ...", "<topic> konusundaki ...", "<topic> üzerine ..."
  const trPatterns = [
    /^(.+?)\s+(?:ile\s+ilgili|hakk[ıi]nda|hakk[ıi]ndaki|konusunda|konusundaki|konulu|[üu]zerine|dair)\b/i,
    /(?:sadece|yaln[ıi]zca)\s+(.+?)\s+(?:b[öo]l[üu]m|k[ıi]sm|yerler|anlat|bahset)/i,
  ];
  for (const rx of trPatterns) {
    const m = raw.match(rx);
    if (m && m[1]) {
      const cleaned = m[1]
        .replace(/^(?:bana|l[üu]tfen|bu\s+videoda|videodan|videodaki|sadece|yaln[ıi]zca)\s+/gi, '')
        .replace(/["'“”‘’]/g, '')
        .trim();
      const norm = normalizeText(cleaned);
      if (norm.length >= 2 && !/^(bu|su|o|video|klip|kisa|ozet|mac|futbol)$/.test(norm)) {
        return { topic: cleaned, targetDurationSec };
      }
    }
  }

  // English patterns: "short video about <topic>", "clip on <topic>", "highlights about <topic>"
  const enPatterns = [
    /\b(?:about|regarding|on|featuring|covering)\s+(.+?)(?:\s+(?:please|only|for\s+\d+)|$)/i,
  ];
  for (const rx of enPatterns) {
    const m = raw.match(rx);
    if (m && m[1]) {
      const cleaned = m[1]
        .replace(/\b(?:short\s+video|video|clip|reel|shorts|summary|please)\b/gi, '')
        .replace(/["'“”‘’?!.]/g, '')
        .trim();
      const norm = normalizeText(cleaned);
      if (norm.length >= 2) {
        return { topic: cleaned, targetDurationSec };
      }
    }
  }

  return null;
}

/**
 * Snap a source time range [rawStart, rawEnd] to clean spoken-word / sentence boundaries
 * using timed captions so cuts NEVER slice right through the middle of a spoken word.
 */
export function snapRangeToSentenceBoundaries(
  rawStart: number,
  rawEnd: number,
  captions: ProjectState['captions'],
  maxSnapSec = 2.2
): { start: number; end: number } {
  const words = captions
    .filter((w) => !w.cut && w.text.trim().length > 0)
    .slice()
    .sort((a, b) => a.startTime - b.startTime);
  if (words.length === 0 || rawEnd <= rawStart) {
    return { start: rawStart, end: rawEnd };
  }

  // Build sentence start & end timestamps
  const sentStarts: number[] = [];
  const sentEnds: number[] = [];
  let curStart = words[0].startTime;
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const next = words[i + 1];
    const endsPunct = /[.!?…]$/.test(w.text.trim());
    const pauseAfter = next ? next.startTime - w.endTime : 99;
    if (!next || endsPunct || pauseAfter > 0.55) {
      sentStarts.push(curStart);
      sentEnds.push(w.endTime);
      if (next) curStart = next.startTime;
    }
  }

  let start = rawStart;
  let end = rawEnd;

  // 1. Prefer nearest sentence boundary within maxSnapSec
  let bestStart = start;
  let bestStartDist = maxSnapSec + 1;
  for (const s of sentStarts) {
    const d = Math.abs(s - rawStart);
    if (d <= maxSnapSec && d < bestStartDist) {
      bestStartDist = d;
      bestStart = s;
    }
  }
  if (bestStartDist <= maxSnapSec) {
    start = bestStart;
  } else {
    // 2. Otherwise never start inside a word — snap to the start of the word containing rawStart (or next word)
    const inside = words.find((w) => rawStart > w.startTime + 0.03 && rawStart < w.endTime - 0.03);
    if (inside) start = inside.startTime;
  }

  let bestEnd = end;
  let bestEndDist = maxSnapSec + 1;
  for (const e of sentEnds) {
    const d = Math.abs(e - rawEnd);
    if (d <= maxSnapSec && d < bestEndDist && e > start + 0.6) {
      bestEndDist = d;
      bestEnd = e;
    }
  }
  if (bestEndDist <= maxSnapSec) {
    end = bestEnd;
  } else {
    // Otherwise never end mid-word — finish the word containing rawEnd
    const inside = words.find((w) => rawEnd > w.startTime + 0.03 && rawEnd < w.endTime - 0.03);
    if (inside) end = inside.endTime;
  }

  // Add subtle natural breath margin strictly inside surrounding silence gaps
  const firstIdx = words.findIndex((w) => w.startTime >= start - 0.02);
  if (firstIdx > 0) {
    const prevWord = words[firstIdx - 1];
    const gapBefore = words[firstIdx].startTime - prevWord.endTime;
    if (gapBefore > 0.04) {
      start = Math.max(prevWord.endTime + 0.02, words[firstIdx].startTime - Math.min(0.12, gapBefore * 0.45));
    }
  } else if (firstIdx === 0) {
    start = Math.max(0, words[0].startTime - 0.12);
  }

  let lastIdx = -1;
  for (let i = words.length - 1; i >= 0; i--) {
    if (words[i].endTime <= end + 0.04) {
      lastIdx = i;
      break;
    }
  }
  if (lastIdx >= 0 && lastIdx < words.length - 1) {
    const nextWord = words[lastIdx + 1];
    const gapAfter = nextWord.startTime - words[lastIdx].endTime;
    if (gapAfter > 0.04) {
      end = Math.min(nextWord.startTime - 0.02, words[lastIdx].endTime + Math.min(0.14, gapAfter * 0.45));
    }
  } else if (lastIdx === words.length - 1) {
    end = words[lastIdx].endTime + 0.14;
  }

  if (end <= start + 0.25) {
    return { start: r3(Math.max(0, rawStart)), end: r3(Math.max(rawStart + 0.5, rawEnd)) };
  }
  return { start: r3(Math.max(0, start)), end: r3(end) };
}

export const DEFAULT_FILLER_WORDS: string[] = [
  // Turkish verbal fillers
  'ii',
  'iii',
  'iiii',
  'ee',
  'eee',
  'eeee',
  'aa',
  'aaa',
  'mm',
  'mmm',
  'hmm',
  'hmmm',
  'sey',
  'yani',
  'hani',
  'iste',
  'falan',
  'filan',
  // English verbal fillers
  'um',
  'umm',
  'uh',
  'uhh',
  'uhhh',
  'er',
  'erm',
  'ah',
  'ahh',
  'basically',
  'literally',
];

function mergeRanges(
  ranges: Array<{ start: number; end: number }>,
  gapMergeSec = 0.08
): Array<{ start: number; end: number }> {
  const valid = ranges
    .filter((r) => Number.isFinite(r.start) && Number.isFinite(r.end) && r.end > r.start + 0.02)
    .sort((a, b) => a.start - b.start);
  if (valid.length === 0) return [];
  const merged: Array<{ start: number; end: number }> = [{ ...valid[0] }];
  for (let i = 1; i < valid.length; i++) {
    const prev = merged[merged.length - 1];
    if (valid[i].start <= prev.end + gapMergeSec) {
      prev.end = Math.max(prev.end, valid[i].end);
    } else {
      merged.push({ ...valid[i] });
    }
  }
  return merged;
}

/**
 * Cut [startTime, endTime] out of the timeline across all tracks, splitting clips that span
 * the range and shifting trailing clips, captions, markers, and camera keyframes left when ripple=true.
 */
export function applyCutRange(
  project: ProjectState,
  params: { startTime: number; endTime: number; ripple?: boolean }
): ProjectState {
  const start = Math.max(0, Number(params.startTime) || 0);
  const end = Math.max(start, Number(params.endTime) || 0);
  const cutLen = end - start;
  if (cutLen < 0.04) return project;
  const ripple = params.ripple !== false;

  const nextClips: TimelineClip[] = [];
  for (const c of project.clips) {
    const cStart = c.startTime;
    const cEnd = c.startTime + c.duration;

    // Completely before cut
    if (cEnd <= start + 0.01) {
      nextClips.push(c);
      continue;
    }
    // Completely inside cut -> remove
    if (cStart >= start - 0.01 && cEnd <= end + 0.01) {
      continue;
    }
    // Completely after cut
    if (cStart >= end - 0.01) {
      nextClips.push(
        ripple ? { ...c, startTime: r3(Math.max(0, cStart - cutLen)) } : c
      );
      continue;
    }
    // Spans across BOTH start and end -> split into left + right pieces
    if (cStart < start - 0.02 && cEnd > end + 0.02) {
      const leftDur = r3(start - cStart);
      const rightDur = r3(cEnd - end);
      const rightOffset = r3(c.sourceOffset + (end - cStart) * c.speed);
      const leftId = c.id;
      const rightId = uid('clip_cut');
      if (leftDur >= 0.08) {
        nextClips.push({ ...c, id: leftId, duration: leftDur });
      }
      if (rightDur >= 0.08) {
        nextClips.push({
          ...c,
          id: rightId,
          startTime: ripple ? r3(start) : r3(end),
          duration: rightDur,
          sourceOffset: rightOffset,
          linkGroupId: c.linkGroupId ? `${c.linkGroupId}_r` : undefined,
        });
      }
      continue;
    }
    // Overlaps start only (clip ends inside cut) -> trim tail to start
    if (cStart < start && cEnd > start && cEnd <= end + 0.02) {
      const newDur = r3(start - cStart);
      if (newDur >= 0.08) {
        nextClips.push({ ...c, duration: newDur });
      }
      continue;
    }
    // Overlaps end only (clip starts inside cut) -> trim head to end
    if (cStart >= start - 0.02 && cStart < end && cEnd > end) {
      const headCut = end - cStart;
      const newDur = r3(cEnd - end);
      if (newDur >= 0.08) {
        nextClips.push({
          ...c,
          startTime: ripple ? r3(start) : r3(end),
          duration: newDur,
          sourceOffset: r3(c.sourceOffset + headCut * c.speed),
        });
      }
    }
  }

  const shiftWords = (words: ProjectState['captions']) =>
    words
      .filter((w) => w.endTime <= start + 0.02 || w.startTime >= end - 0.02)
      .map((w) => {
        if (ripple && w.startTime >= end - 0.02) {
          return {
            ...w,
            startTime: r3(Math.max(0, w.startTime - cutLen)),
            endTime: r3(Math.max(0.05, w.endTime - cutLen)),
          };
        }
        return w;
      });

  const nextMarkers = project.markers
    .filter((m) => m.time < start || m.time >= end)
    .map((m) =>
      ripple && m.time >= end
        ? {
            ...m,
            time: r3(Math.max(0, m.time - cutLen)),
            endTime: m.endTime != null ? r3(Math.max(0, m.endTime - cutLen)) : undefined,
          }
        : m
    );

  const nextCropFrame = retimeFraming(
    project.cropFrame,
    (t) => (t < start ? t : t < end ? null : ripple ? t - cutLen : t),
    (t, edge) => {
      if (t <= start) return t;
      if (t >= end) return ripple ? t - cutLen : t;
      return edge === 'end' || ripple ? start : end;
    }
  );

  return {
    ...project,
    clips: nextClips,
    captions: shiftWords(project.captions),
    translatedCaptions: shiftWords(project.translatedCaptions),
    markers: nextMarkers,
    cropFrame: nextCropFrame,
  };
}

/**
 * Keep ONLY [startTime, endTime] across all tracks and shift the kept window to start at 0s.
 */
export function applyKeepRange(
  project: ProjectState,
  params: { startTime: number; endTime: number }
): ProjectState {
  const start = Math.max(0, Number(params.startTime) || 0);
  const end = Math.max(start, Number(params.endTime) || 0);
  if (end - start < 0.1) return project;

  const nextClips: TimelineClip[] = [];
  for (const c of project.clips) {
    const cStart = c.startTime;
    const cEnd = c.startTime + c.duration;
    const interStart = Math.max(cStart, start);
    const interEnd = Math.min(cEnd, end);
    if (interEnd - interStart < 0.05) continue;
    const headTrim = interStart - cStart;
    nextClips.push({
      ...c,
      startTime: r3(interStart - start),
      duration: r3(interEnd - interStart),
      sourceOffset: r3(c.sourceOffset + headTrim * c.speed),
    });
  }

  const clipWords = (words: ProjectState['captions']) =>
    words
      .filter((w) => w.endTime > start && w.startTime < end)
      .map((w) => ({
        ...w,
        startTime: r3(Math.max(0, w.startTime - start)),
        endTime: r3(Math.min(end - start, Math.max(0.05, w.endTime - start))),
      }));

  const nextMarkers = project.markers
    .filter((m) => m.time >= start && m.time <= end)
    .map((m) => ({
      ...m,
      time: r3(m.time - start),
      endTime: m.endTime != null ? r3(Math.min(end - start, m.endTime - start)) : undefined,
    }));

  const nextCropFrame = retimeFraming(
    project.cropFrame,
    (t) => (t >= start && t <= end ? t - start : null),
    (t) => Math.min(end, Math.max(start, t)) - start
  );

  return {
    ...project,
    clips: nextClips,
    captions: clipWords(project.captions),
    translatedCaptions: clipWords(project.translatedCaptions),
    markers: nextMarkers,
    cropFrame: nextCropFrame,
    inOut: {
      inPoint: null,
      outPoint: null,
    },
  };
}

/**
 * Detect and remove filler words ("ııı", "eee", "şey", "yani", "um", "uh", etc.) from captions
 * and ripple-cut their exact intervals from video/audio tracks.
 */
export function applyRemoveFillerWords(
  project: ProjectState,
  params?: { words?: string[]; ripple?: boolean }
): { project: ProjectState; removedCount: number; savedSec: number } {
  const fillerSet = new Set(
    (params?.words && params.words.length > 0 ? params.words : DEFAULT_FILLER_WORDS).map(
      normalizeText
    )
  );
  const hits = project.captions.filter((w) => {
    if (w.cut) return false;
    const norm = normalizeText(w.text);
    if (!norm) return false;
    if (fillerSet.has(norm)) return true;
    // Catch elongated Turkish/English hesitations like "ııııı", "eeeee", "uuuuu", "mmmm"
    if (/^(i{2,}|e{2,}|a{2,}|u{2,}|m{2,}|h+m+)$/.test(norm)) return true;
    return false;
  });

  if (hits.length === 0) {
    return { project, removedCount: 0, savedSec: 0 };
  }

  const merged = mergeRanges(
    hits.map((w) => ({
      start: Math.max(0, w.startTime - 0.02),
      end: w.endTime + 0.02,
    })),
    0.06
  );

  let next = project;
  let savedSec = 0;
  // Cut back-to-front so earlier timestamps remain accurate
  for (let i = merged.length - 1; i >= 0; i--) {
    const r = merged[i];
    savedSec += r.end - r.start;
    next = applyCutRange(next, {
      startTime: r.start,
      endTime: r.end,
      ripple: params?.ripple !== false,
    });
  }

  return {
    project: next,
    removedCount: hits.length,
    savedSec: r3(savedSec),
  };
}

/**
 * Search timed transcript sentences/phrases for `query` (typo- and suffix-tolerant) and
 * either cut them out (default) or keep only those matching complete sentences (`keep: true`).
 * All cut edges are clamped strictly to silence gaps between words so cuts NEVER slice mid-word.
 */
export function applyCutByTranscript(
  project: ProjectState,
  params: {
    query: string;
    keep?: boolean;
    paddingSec?: number;
    /** Optional pre-located semantic time ranges to keep/cut (still snapped to full sentences). */
    extraRanges?: Array<{ start: number; end: number }>;
  }
): { project: ProjectState; matchCount: number; matchedRanges: Array<{ start: number; end: number }> } {
  const qNorm = normalizeText(params.query || '');
  const sortedWords = project.captions
    .filter((w) => !w.cut && w.text.trim().length > 0)
    .slice()
    .sort((a, b) => a.startTime - b.startTime);

  if (sortedWords.length === 0 || (!qNorm && !params.extraRanges?.length)) {
    return { project, matchCount: 0, matchedRanges: [] };
  }
  const qTokens = qNorm.split(' ').filter((t) => t.length >= 2);

  // Group words into COMPLETE sentences (break on sentence punctuation or real pause > 0.65s).
  // Never force-split mid-sentence unless abnormally long (> 34 words) AND at a micro-pause.
  const sentences: Array<{
    start: number;
    end: number;
    firstWordIdx: number;
    lastWordIdx: number;
    text: string;
    norm: string;
    words: string[];
  }> = [];
  let curStartIdx = 0;
  let cur: typeof sortedWords = [];
  const flush = (endIdx: number) => {
    if (cur.length === 0) return;
    const text = cur.map((w) => w.text.trim()).join(' ');
    const norm = normalizeText(text);
    sentences.push({
      start: cur[0].startTime,
      end: cur[cur.length - 1].endTime,
      firstWordIdx: curStartIdx,
      lastWordIdx: endIdx,
      text,
      norm,
      words: norm.split(' ').filter(Boolean),
    });
    cur = [];
  };
  for (let i = 0; i < sortedWords.length; i++) {
    const w = sortedWords[i];
    const prev = cur[cur.length - 1];
    if (prev) {
      const pause = w.startTime - prev.endTime;
      const prevSentenceEnd = /[.!?…]$/.test(prev.text.trim());
      const tooLongAtPause = cur.length >= 34 && pause > 0.25;
      if (prevSentenceEnd || pause > 0.65 || tooLongAtPause) {
        flush(i - 1);
        curStartIdx = i;
      }
    } else {
      curStartIdx = i;
    }
    cur.push(w);
  }
  flush(sortedWords.length - 1);

  const matchedIndices = new Set<number>();
  if (qTokens.length > 0) {
    sentences.forEach((seg, idx) => {
      if (seg.norm.includes(qNorm)) {
        matchedIndices.add(idx);
        return;
      }
      // All query tokens match via typo-tolerant / stem-tolerant matching (e.g. "sagrada familla" -> "Sagrada Familia")
      if (qTokens.every((qt) => seg.words.some((w) => fuzzyTokenMatches(qt, w)))) {
        matchedIndices.add(idx);
        return;
      }
      // For multi-word queries split across two adjacent sentences, only join when BOTH sentences contribute tokens
      if (qTokens.length >= 2 && idx + 1 < sentences.length) {
        const nextSeg = sentences[idx + 1];
        if (nextSeg.start - seg.end < 1.2) {
          const curHasAny = qTokens.some((qt) => seg.words.some((w) => fuzzyTokenMatches(qt, w)));
          const nextHasAny = qTokens.some((qt) => nextSeg.words.some((w) => fuzzyTokenMatches(qt, w)));
          const nextHasAll = qTokens.every((qt) => nextSeg.words.some((w) => fuzzyTokenMatches(qt, w)));
          if (curHasAny && nextHasAny && !nextHasAll) {
            const combinedWords = [...seg.words, ...nextSeg.words];
            if (qTokens.every((qt) => combinedWords.some((w) => fuzzyTokenMatches(qt, w)))) {
              matchedIndices.add(idx);
              matchedIndices.add(idx + 1);
            }
          }
        }
      }
    });
  }

  // Incorporate optional semantic hit windows by selecting every complete sentence overlapping them
  if (params.extraRanges && params.extraRanges.length > 0) {
    for (const r of params.extraRanges) {
      sentences.forEach((seg, idx) => {
        if (seg.end >= r.start && seg.start <= r.end) {
          matchedIndices.add(idx);
        }
      });
    }
  }

  if (matchedIndices.size === 0) {
    return { project, matchCount: 0, matchedRanges: [] };
  }

  const orderedMatches = [...matchedIndices].sort((a, b) => a - b).map((idx) => sentences[idx]);
  const pad = clamp(Number(params.paddingSec ?? 0.18) || 0.18, 0, 1.0);

  // Clamp padding strictly within the silent gaps BEFORE firstWord and AFTER lastWord
  // so we NEVER intrude into the neighboring spoken word (zero mid-word chops!).
  const safeRanges = orderedMatches.map((m) => {
    const prevWord = m.firstWordIdx > 0 ? sortedWords[m.firstWordIdx - 1] : null;
    const nextWord = m.lastWordIdx + 1 < sortedWords.length ? sortedWords[m.lastWordIdx + 1] : null;
    const minAllowedStart = prevWord ? prevWord.endTime + 0.02 : 0;
    const maxAllowedEnd = nextWord ? nextWord.startTime - 0.02 : m.end + pad;

    const paddedStart =
      minAllowedStart < m.start
        ? Math.max(minAllowedStart, m.start - Math.min(pad, (m.start - minAllowedStart) * 0.65))
        : m.start;
    const paddedEnd =
      maxAllowedEnd > m.end
        ? Math.min(maxAllowedEnd, m.end + Math.min(pad, (maxAllowedEnd - m.end) * 0.65))
        : m.end;

    return { start: r3(Math.max(0, paddedStart)), end: r3(Math.max(paddedStart + 0.1, paddedEnd)) };
  });

  const ranges = mergeRanges(safeRanges, 0.35);

  if (params.keep) {
    // Keep only matched complete-sentence ranges: cut everything OUTSIDE the matched ranges
    const maxEnd = Math.max(
      ...project.clips.map((c) => c.startTime + c.duration),
      ...project.captions.map((w) => w.endTime),
      0
    );
    const cuts: Array<{ start: number; end: number }> = [];
    let cursor = 0;
    for (const r of ranges) {
      if (r.start > cursor + 0.05) cuts.push({ start: cursor, end: r.start });
      cursor = r.end;
    }
    if (maxEnd > cursor + 0.05) cuts.push({ start: cursor, end: maxEnd });

    let next = project;
    for (let i = cuts.length - 1; i >= 0; i--) {
      next = applyCutRange(next, { startTime: cuts[i].start, endTime: cuts[i].end, ripple: true });
    }
    return { project: next, matchCount: orderedMatches.length, matchedRanges: ranges };
  }

  let next = project;
  for (let i = ranges.length - 1; i >= 0; i--) {
    next = applyCutRange(next, { startTime: ranges[i].start, endTime: ranges[i].end, ripple: true });
  }
  return { project: next, matchCount: orderedMatches.length, matchedRanges: ranges };
}

/**
 * Update visual clip transform (scale, x, y, rotation, opacity, flipH, flipV, or reset).
 * Supports percentage scales (e.g. 120 -> 1.2) as well as direct multipliers (1.2).
 */
export function applySetTransform(
  project: ProjectState,
  targetIds: Set<string>,
  params: {
    scale?: number;
    x?: number;
    y?: number;
    rotation?: number;
    opacity?: number;
    flipH?: boolean;
    flipV?: boolean;
    reset?: boolean;
  }
): ProjectState {
  const normalizeScale = (raw?: number): number | undefined => {
    if (raw === undefined || !Number.isFinite(Number(raw))) return undefined;
    const n = Number(raw);
    const mult = n > 5 ? n / 100 : n;
    return r3(clamp(mult, 0.2, 3.0));
  };
  const nextScale = normalizeScale(params.scale);

  return {
    ...project,
    clips: project.clips.map((c) => {
      if (!targetIds.has(c.id)) return c;
      if (params.reset) {
        return { ...c, transform: { ...DEFAULT_TRANSFORM, flipH: false, flipV: false } };
      }
      return {
        ...c,
        transform: {
          ...c.transform,
          scale: nextScale ?? c.transform.scale,
          x: params.x !== undefined && Number.isFinite(Number(params.x)) ? clamp(Number(params.x), -500, 500) : c.transform.x,
          y: params.y !== undefined && Number.isFinite(Number(params.y)) ? clamp(Number(params.y), -500, 500) : c.transform.y,
          rotation:
            params.rotation !== undefined && Number.isFinite(Number(params.rotation))
              ? clamp(Number(params.rotation), -180, 180)
              : c.transform.rotation,
          opacity:
            params.opacity !== undefined && Number.isFinite(Number(params.opacity))
              ? clamp(Number(params.opacity) > 1 ? Number(params.opacity) / 100 : Number(params.opacity), 0, 1)
              : c.transform.opacity,
          flipH: typeof params.flipH === 'boolean' ? params.flipH : c.transform.flipH,
          flipV: typeof params.flipV === 'boolean' ? params.flipV : c.transform.flipV,
        },
      };
    }),
  };
}

/**
 * Add smooth camera zoom punch-in / Ken Burns keyframes into `project.cropFrame.focalTrack`.
 */
export function applyAddZoomPunch(
  project: ProjectState,
  params: {
    startTime?: number;
    endTime?: number;
    durationSec?: number;
    targetScale?: number;
    zoomStyle?: 'punch_in' | 'ken_burns_in' | 'ken_burns_out' | 'pulse';
    playheadSec?: number;
  }
): ProjectState {
  const maxDur = Math.max(
    1,
    project.clips.reduce((m, c) => Math.max(m, c.startTime + c.duration), 0)
  );
  const start = clamp(Number(params.startTime ?? params.playheadSec ?? 0) || 0, 0, Math.max(0, maxDur - 0.5));
  const rawEnd =
    params.endTime !== undefined && Number.isFinite(Number(params.endTime))
      ? Number(params.endTime)
      : start + (Number(params.durationSec) > 0 ? Number(params.durationSec) : 4);
  const end = clamp(Math.max(start + 0.6, rawEnd), start + 0.6, maxDur);
  const rawScale = Number(params.targetScale ?? 1.18);
  const peakZoom = clamp(rawScale > 5 ? rawScale / 100 : rawScale, 1.04, 2.4);
  const baseZoom = clamp(project.cropFrame.zoom || 1, 0.7, 2.0);
  const style = params.zoomStyle || 'punch_in';

  const makeKf = (time: number, zoom: number, label: string): CameraTrackKeyframe => ({
    id: uid('kf_zoom'),
    time: r3(time),
    focalX: project.cropFrame.focalX || 0,
    focalY: project.cropFrame.focalY || 0,
    zoom: r3(zoom),
    activeSpeakerId: null,
    faces: [],
    transitionType: 'smooth',
    isUserEdited: true,
    label,
  });

  const added: CameraTrackKeyframe[] = [];
  const span = end - start;
  const ramp = Math.min(0.45, span * 0.25);

  if (style === 'ken_burns_in') {
    added.push(makeKf(start, baseZoom, 'Ken Burns In'));
    added.push(makeKf(end, peakZoom, 'Ken Burns Peak'));
  } else if (style === 'ken_burns_out') {
    added.push(makeKf(start, peakZoom, 'Ken Burns Out'));
    added.push(makeKf(end, baseZoom, 'Ken Burns End'));
  } else if (style === 'pulse') {
    const mid = start + span / 2;
    added.push(makeKf(start, baseZoom, 'Pulse Start'));
    added.push(makeKf(mid, peakZoom, 'Pulse Peak'));
    added.push(makeKf(end, baseZoom, 'Pulse End'));
  } else {
    // punch_in: ramp in -> hold -> ramp out
    added.push(makeKf(start, baseZoom, 'Punch In'));
    added.push(makeKf(start + ramp, peakZoom, 'Punch Hold'));
    if (end - ramp > start + ramp + 0.15) {
      added.push(makeKf(end - ramp, peakZoom, 'Punch Hold End'));
    }
    added.push(makeKf(end, baseZoom, 'Punch Out'));
  }

  const kept = project.cropFrame.focalTrack.filter((kf) => kf.time < start - 0.05 || kf.time > end + 0.05);
  const merged = [...kept, ...added].sort((a, b) => a.time - b.time);

  return {
    ...project,
    cropFrame: {
      ...project.cropFrame,
      focalTrack: merged,
    },
  };
}

export interface AutoDuckResult {
  project: ProjectState;
  duckedCount: number;
  /** Why nothing was ducked. */
  reason?: 'no_music' | 'no_speech' | 'no_overlap';
  /** False when there were no captions and whole speech clips were used instead. */
  fromCaptions: boolean;
}

/** Puts the pieces an earlier auto-duck cut from a clip back together, at the clip's own volume. */
function undoAutoDuck(clips: TimelineClip[], musicIds: Set<string>): TimelineClip[] {
  const groups = new Map<string, TimelineClip[]>();
  for (const c of clips) {
    if (!c.duckGroupId || !musicIds.has(c.id)) continue;
    const list = groups.get(c.duckGroupId);
    if (list) list.push(c);
    else groups.set(c.duckGroupId, [c]);
  }
  if (groups.size === 0) return clips;

  const replaced = new Map<string, TimelineClip | null>();
  for (const list of groups.values()) {
    list.sort((a, b) => a.startTime - b.startTime);
    let run: TimelineClip[] = [];
    const flush = () => {
      if (run.length === 0) return;
      const first = run[0];
      const last = run[run.length - 1];
      const loud = run.find((c) => c.preDuckVolume === undefined);
      const { duckGroupId: _group, preDuckVolume, audioFadeInFrom: _from, audioFadeOutTo: _to, ...rest } = first;
      replaced.set(first.id, {
        ...rest,
        duration: r3(last.startTime + last.duration - first.startTime),
        volume: loud?.volume ?? preDuckVolume ?? first.volume,
        audioFadeIn: first.audioFadeInFrom === undefined ? first.audioFadeIn : 0,
        audioFadeOut: last.audioFadeOutTo === undefined ? last.audioFadeOut : 0,
      });
      for (const c of run.slice(1)) replaced.set(c.id, null);
      run = [];
    };
    for (const c of list) {
      const prev = run[run.length - 1];
      const continues =
        prev &&
        prev.trackId === c.trackId &&
        prev.speed === c.speed &&
        Math.abs(prev.startTime + prev.duration - c.startTime) < 0.02 &&
        Math.abs(prev.sourceOffset + prev.duration * prev.speed - c.sourceOffset) < 0.05;
      if (prev && !continues) flush();
      run.push(c);
    }
    flush();
  }
  return clips.flatMap((c) => {
    const r = replaced.get(c.id);
    return r === undefined ? [c] : r === null ? [] : [r];
  });
}

/**
 * Turns background music down while someone speaks. `duckLevel` is a share of
 * the music's own volume. The clip is cut into full and ducked pieces; the
 * volume glides between them inside the full pieces and never drops to silence.
 */
export function applyAutoDuckMusic(
  project: ProjectState,
  params?: { duckLevel?: number; trackId?: string }
): AutoDuckResult {
  const rawLevel = Number(params?.duckLevel ?? 0.22);
  const duckLevel = clamp(rawLevel > 2 ? rawLevel / 100 : rawLevel, 0.05, 0.85);

  const pickMusic = (clips: TimelineClip[]) =>
    params?.trackId
      ? clips.filter((c) => c.type === 'audio' && c.trackId === params.trackId && !isDubClip(c))
      : findMusicClips(clips);
  const clips = undoAutoDuck(project.clips, new Set(pickMusic(project.clips).map((c) => c.id)));
  const musicIds = new Set(pickMusic(clips).map((c) => c.id));

  // Speech comes from the captions; without them, from every clip that can carry a voice.
  const captionWindows = mergeRanges(
    project.captions
      .filter((w) => !w.cut && w.text.trim())
      .map((w) => ({ start: Math.max(0, w.startTime - 0.2), end: w.endTime + 0.35 })),
    0.6
  );
  const fromCaptions = captionWindows.length > 0;
  if (musicIds.size === 0) return { project, duckedCount: 0, reason: 'no_music', fromCaptions };

  const speechWindows = fromCaptions
    ? captionWindows
    : mergeRanges(
        clips
          .filter(
            (c) =>
              (c.type === 'video' || c.type === 'audio') &&
              c.trackId !== 'A3' &&
              !musicIds.has(c.id) &&
              !c.audioMuted &&
              c.volume > 0
          )
          .map((c) => ({ start: c.startTime, end: c.startTime + c.duration })),
        0.3
      );
  if (speechWindows.length === 0) return { project, duckedCount: 0, reason: 'no_speech', fromCaptions };

  const nextClips: TimelineClip[] = [];
  let duckedCount = 0;

  for (const c of clips) {
    if (!musicIds.has(c.id) || c.volume <= 0) {
      nextClips.push(c);
      continue;
    }
    const cStart = c.startTime;
    const cEnd = c.startTime + c.duration;
    // A leftover too short to be its own piece joins the ducked one.
    const edge = (from: number, to: number) => to - from < 0.2;
    const parts: Array<{ start: number; end: number; ducked: boolean }> = [];
    let cursor = cStart;
    for (const w of speechWindows) {
      const start = Math.max(cursor, w.start);
      const end = Math.min(cEnd, w.end);
      if (end - start < 0.25) continue;
      const from = edge(cursor, start) ? cursor : start;
      if (from > cursor) parts.push({ start: cursor, end: from, ducked: false });
      const to = edge(end, cEnd) ? cEnd : end;
      parts.push({ start: from, end: to, ducked: true });
      cursor = to;
    }
    if (parts.length === 0) {
      nextClips.push(c);
      continue;
    }
    if (cursor < cEnd) parts.push({ start: cursor, end: cEnd, ducked: false });

    const duckGroupId = uid('duck');
    parts.forEach((part, i) => {
      const duration = r3(part.end - part.start);
      const isFirst = i === 0;
      const isLast = i === parts.length - 1;
      const glide = r3(Math.min(0.35, duration * 0.4));
      const piece: TimelineClip = {
        ...c,
        id: isFirst ? c.id : uid('clip_duck'),
        duckGroupId,
        startTime: r3(part.start),
        duration,
        sourceOffset: r3(c.sourceOffset + (part.start - cStart) * c.speed),
        volume: part.ducked ? r3(c.volume * duckLevel) : c.volume,
        audioFadeIn: isFirst ? c.audioFadeIn : part.ducked ? 0 : glide,
        audioFadeOut: isLast ? c.audioFadeOut : part.ducked ? 0 : glide,
      };
      if (part.ducked) {
        piece.preDuckVolume = c.volume;
        duckedCount++;
      } else {
        if (!isFirst) piece.audioFadeInFrom = duckLevel;
        if (!isLast) piece.audioFadeOutTo = duckLevel;
      }
      nextClips.push(piece);
    });
  }

  if (duckedCount === 0) return { project, duckedCount, reason: 'no_overlap', fromCaptions };
  return { project: { ...project, clips: nextClips }, duckedCount, fromCaptions };
}

/** What auto-duck did, for a toast or the chat. */
export function autoDuckMessage(result: AutoDuckResult, lang: Language): string {
  const tr = lang === 'tr';
  if (result.duckedCount > 0) {
    const done = tr
      ? `Müzik ${result.duckedCount} konuşma bölümünde kısıldı.`
      : `Music turned down under ${result.duckedCount} speech section(s).`;
    if (result.fromCaptions) return done;
    return tr
      ? `${done} Altyazı olmadığı için sesli klipler boyunca kısıldı; altyazı oluşturursanız yalnızca konuşurken kısılır.`
      : `${done} There are no captions, so it stays down for whole clips with sound; add captions to duck only under words.`;
  }
  switch (result.reason) {
    case 'no_speech':
      return tr
        ? 'Zaman çizelgesinde konuşma bulunamadı: altyazı da sesli bir klip de yok.'
        : 'No speech found on the timeline: there are no captions and no clip with a voice.';
    case 'no_overlap':
      return tr ? 'Müzik ile konuşma üst üste gelmiyor, kısılacak yer yok.' : 'Music and speech never overlap, so nothing was ducked.';
    default:
      return tr
        ? 'Kısılacak müzik klibi bulunamadı. Önce zaman çizelgesine müzik ekleyin.'
        : 'No music clip found to duck. Add music to the timeline first.';
  }
}

/**
 * Set audio fade-in / fade-out durations on target clips and any linked audio companions.
 */
export function applySetAudioFade(
  project: ProjectState,
  targetIds: Set<string>,
  params: { fadeInSec?: number; fadeOutSec?: number }
): ProjectState {
  const expanded = new Set<string>(targetIds);
  for (const c of project.clips) {
    if (targetIds.has(c.id) && c.linkGroupId) {
      for (const peer of project.clips) {
        if (peer.linkGroupId === c.linkGroupId) expanded.add(peer.id);
      }
    }
  }

  return {
    ...project,
    clips: project.clips.map((c) => {
      if (!expanded.has(c.id)) return c;
      const maxFade = Math.max(0.1, c.duration * 0.45);
      return {
        ...c,
        audioFadeIn:
          params.fadeInSec !== undefined && Number.isFinite(Number(params.fadeInSec))
            ? r3(clamp(Number(params.fadeInSec), 0, maxFade))
            : c.audioFadeIn,
        audioFadeOut:
          params.fadeOutSec !== undefined && Number.isFinite(Number(params.fadeOutSec))
            ? r3(clamp(Number(params.fadeOutSec), 0, maxFade))
            : c.audioFadeOut,
        audioFadeInFrom: params.fadeInSec !== undefined ? undefined : c.audioFadeInFrom,
        audioFadeOutTo: params.fadeOutSec !== undefined ? undefined : c.audioFadeOutTo,
      };
    }),
  };
}

/**
 * Apply Studio Sound / Speech Enhancement preset (broadcast loudness + clean vocal gain + micro de-click).
 */
export function applyEnhanceSpeech(
  project: ProjectState,
  targetIds: Set<string>,
  params?: { enabled?: boolean; preset?: 'studio' | 'podcast' | 'broadcast' | 'off' }
): ProjectState {
  const preset = params?.enabled === false ? 'off' : params?.preset ?? 'studio';
  const expanded = new Set<string>(targetIds);
  for (const c of project.clips) {
    if (targetIds.has(c.id) && c.linkGroupId) {
      for (const peer of project.clips) {
        if (peer.linkGroupId === c.linkGroupId) expanded.add(peer.id);
      }
    }
  }

  const targetLufs = preset === 'broadcast' ? -23 : preset === 'podcast' ? -16 : -14;
  const raised = (volume: number, mode: TimelineClip['speechEnhance']) =>
    r3(Math.min(volume * (mode === 'podcast' ? 1.18 : 1.12), Math.max(1.8, volume)));

  const { preEnhanceLufs, ...base } = project;
  const stillOn = project.clips.some((c) => !expanded.has(c.id) && c.speechEnhance && c.speechEnhance !== 'off');
  return {
    ...base,
    ...(preset !== 'off'
      ? { targetLufs, preEnhanceLufs: preEnhanceLufs ?? project.targetLufs }
      : stillOn
        ? { preEnhanceLufs }
        : { targetLufs: preEnhanceLufs ?? project.targetLufs }),
    clips: project.clips.map((c) => {
      if (!expanded.has(c.id)) return c;
      if (c.type !== 'video' && c.type !== 'audio') return c;
      const { preEnhanceVolume, ...clip } = c;
      // A volume changed by hand since then stays as it is.
      const untouched =
        preEnhanceVolume !== undefined && Math.abs(c.volume - raised(preEnhanceVolume, c.speechEnhance)) < 0.002;
      const original = untouched ? preEnhanceVolume : c.volume;
      return {
        ...clip,
        speechEnhance: preset,
        volume: preset === 'off' ? original : raised(original, preset),
        ...(preset === 'off' ? {} : { preEnhanceVolume: original }),
        audioFadeIn: preset === 'off' ? c.audioFadeIn : Math.max(c.audioFadeIn, 0.04),
        audioFadeOut: preset === 'off' ? c.audioFadeOut : Math.max(c.audioFadeOut, 0.04),
      };
    }),
  };
}

/**
 * Add an existing MediaAsset from the library onto the timeline (V2 B-roll, A2 music, or V1).
 */
export function applyAddMediaToTimeline(
  project: ProjectState,
  assets: MediaAsset[],
  params: {
    assetId?: string;
    assetName?: string;
    trackId?: string;
    startTime?: number;
    durationSec?: number;
    asBroll?: boolean;
    playheadSec?: number;
  }
): { project: ProjectState; addedAssetName?: string } {
  const mediaAssets = assets.filter((a) => a.type !== 'subtitle');
  if (mediaAssets.length === 0) return { project };

  let chosen: MediaAsset | undefined;
  if (params.assetId) {
    chosen = mediaAssets.find((a) => a.id === params.assetId);
  }
  if (!chosen && params.assetName) {
    const q = normalizeText(params.assetName);
    chosen =
      mediaAssets.find((a) => normalizeText(a.name).includes(q)) ??
      mediaAssets.find((a) => q.includes(normalizeText(a.name))) ??
      (/(muzik|music|ses|audio|bgm|sarki)/.test(q)
        ? mediaAssets.find((a) => a.type === 'audio')
        : /(foto|gorsel|image|resim|logo)/.test(q)
          ? mediaAssets.find((a) => a.type === 'image')
          : mediaAssets.find((a) => a.type === 'video' || a.type === 'image'));
  }
  if (!chosen) {
    // Prefer an asset not already on the timeline if inserting B-roll or audio
    const usedIds = new Set(project.clips.map((c) => c.assetId));
    if (params.asBroll) {
      chosen =
        mediaAssets.find((a) => (a.type === 'video' || a.type === 'image') && !usedIds.has(a.id)) ??
        mediaAssets.find((a) => a.type === 'video' || a.type === 'image');
    } else if (params.trackId?.startsWith('A')) {
      chosen = mediaAssets.find((a) => a.type === 'audio') ?? mediaAssets[0];
    } else {
      chosen = mediaAssets.find((a) => !usedIds.has(a.id)) ?? mediaAssets[0];
    }
  }
  if (!chosen) return { project };

  const isAudio = chosen.type === 'audio';
  let desiredTrackId =
    params.trackId && project.tracks.some((t) => t.id === params.trackId)
      ? params.trackId
      : isAudio
        ? 'A2'
        : params.asBroll
          ? 'V2'
          : 'V1';

  const tracks = [...project.tracks];
  if (!tracks.some((t) => t.id === desiredTrackId)) {
    tracks.push({
      id: desiredTrackId,
      name: isAudio ? 'Audio 2' : 'Overlay V2',
      type: isAudio ? 'audio' : 'video',
      muted: false,
      solo: false,
      locked: false,
      volume: 1,
      pan: 0,
    });
  }

  const existingEndOnTrack = project.clips
    .filter((c) => c.trackId === desiredTrackId)
    .reduce((m, c) => Math.max(m, c.startTime + c.duration), 0);

  const startTime =
    params.startTime !== undefined && Number.isFinite(Number(params.startTime))
      ? Math.max(0, Number(params.startTime))
      : params.asBroll
        ? Math.max(0, Number(params.playheadSec ?? 0))
        : existingEndOnTrack;

  const naturalDur = chosen.type === 'image' ? 5 : Math.max(1, chosen.duration || 8);
  const duration =
    params.durationSec !== undefined && Number(params.durationSec) > 0.2
      ? Math.min(chosen.type === 'image' ? 60 : naturalDur, Number(params.durationSec))
      : params.asBroll && chosen.type === 'video'
        ? Math.min(naturalDur, 6)
        : naturalDur;

  const newClip: TimelineClip = {
    id: uid('clip_add'),
    assetId: chosen.id,
    trackId: desiredTrackId,
    name: chosen.name,
    type: chosen.type === 'audio' ? 'audio' : chosen.type === 'image' ? 'image' : 'video',
    startTime: r3(startTime),
    duration: r3(duration),
    sourceOffset: 0,
    sourceDuration: naturalDur,
    color: { ...DEFAULT_COLOR_GRADE },
    speed: 1,
    speedRamp: 'constant',
    audioMuted: params.asBroll ? true : false,
    transform: { ...DEFAULT_TRANSFORM },
    transitionIn: params.asBroll ? 'cross_dissolve' : 'none',
    transitionOut: params.asBroll ? 'cross_dissolve' : 'none',
    transitionDuration: params.asBroll ? 0.35 : 0.55,
    fadeIn: 0,
    fadeOut: 0,
    volume: isAudio ? 0.45 : 1,
    audioFadeIn: isAudio ? 0.5 : 0,
    audioFadeOut: isAudio ? 0.8 : 0,
  };

  return {
    project: {
      ...project,
      tracks,
      clips: [...project.clips, newClip],
    },
    addedAssetName: chosen.name,
  };
}

/**
 * Apply a transition uniformly to every clip (or every video clip when videoOnly=true)
 * on a track (default V1).
 */
export function applyTransitionAll(
  project: ProjectState,
  params: {
    transition?: TransitionType;
    durationSec?: number;
    trackId?: string;
    videoOnly?: boolean;
    fadeCurve?: FadeCurve;
    includeOuterEdges?: boolean;
  }
): { project: ProjectState; updatedCount: number } {
  const trackId = params.trackId || 'V1';
  const transition: TransitionType = params.transition || 'cross_dissolve';
  const dur = clamp(Number(params.durationSec ?? 0.45) || 0.45, 0.15, 2.5);
  const videoOnly = params.videoOnly ?? false;
  const includeOuterEdges = params.includeOuterEdges ?? true;

  const trackClips = project.clips
    .filter((c) => c.trackId === trackId && (!videoOnly || c.type === 'video'))
    .sort((a, b) => a.startTime - b.startTime);

  if (trackClips.length === 0) return { project, updatedCount: 0 };

  const orderMap = new Map<string, number>();
  trackClips.forEach((c, idx) => orderMap.set(c.id, idx));

  const clips = project.clips.map((c) => {
    const idx = orderMap.get(c.id);
    if (idx === undefined) return c;
    const isFirst = idx === 0;
    const isLast = idx === trackClips.length - 1;
    return {
      ...c,
      transitionIn: !includeOuterEdges && isFirst && trackClips.length > 1 ? c.transitionIn : transition,
      transitionOut: !includeOuterEdges && isLast && trackClips.length > 1 ? c.transitionOut : transition,
      transitionDuration: r3(dur),
      ...(params.fadeCurve ? { fadeCurve: params.fadeCurve } : {}),
    };
  });

  return { project: { ...project, clips }, updatedCount: trackClips.length };
}

/**
 * Split V1 clips (and linked A1 clips) at regular intervals (e.g. every 15s) or at scene cut timestamps.
 */
export function applySplitByInterval(
  project: ProjectState,
  scenes: VideoSceneAnalysis[],
  params: { intervalSec?: number; byScenes?: boolean }
): { project: ProjectState; cutCount: number } {
  const maxEnd = project.clips
    .filter((c) => c.trackId === 'V1')
    .reduce((m, c) => Math.max(m, c.startTime + c.duration), 0);
  if (maxEnd < 1) return { project, cutCount: 0 };

  let cutTimes: number[] = [];
  if (params.byScenes) {
    const fromMarkers = project.markers
      .filter((m) => m.kind === 'scene_cut' || m.kind === 'highlight')
      .map((m) => m.time);
    const fromScenes = scenes
      .map((s) => s.highlightTimeSec)
      .filter((t) => Number.isFinite(t) && t > 0.5 && t < maxEnd - 0.5);
    cutTimes = [...fromMarkers, ...fromScenes];
    // Deduplicate within 0.5s
    cutTimes = cutTimes
      .sort((a, b) => a - b)
      .filter((t, i, arr) => i === 0 || t - arr[i - 1] > 0.5);
  }

  if (cutTimes.length === 0) {
    const step = clamp(Number(params.intervalSec ?? 15) || 15, 1, 300);
    for (let t = step; t < maxEnd - 0.35; t += step) {
      cutTimes.push(r3(t));
    }
  }

  if (cutTimes.length === 0) return { project, cutCount: 0 };

  let clips = [...project.clips];
  let cutCount = 0;

  for (const t of cutTimes) {
    const nextList: TimelineClip[] = [];
    for (const c of clips) {
      const isMainOrLinked = c.trackId === 'V1' || (c.trackId === 'A1' && Boolean(c.linkGroupId));
      if (isMainOrLinked && t > c.startTime + 0.25 && t < c.startTime + c.duration - 0.25) {
        const leftDur = r3(t - c.startTime);
        const rightDur = r3(c.duration - leftDur);
        const suffix = `_${Math.round(t * 100)}`;
        nextList.push({ ...c, duration: leftDur });
        nextList.push({
          ...c,
          id: uid('clip_split'),
          startTime: r3(t),
          duration: rightDur,
          sourceOffset: r3(c.sourceOffset + leftDur * c.speed),
          linkGroupId: c.linkGroupId ? `${c.linkGroupId}${suffix}` : undefined,
        });
        if (c.trackId === 'V1') cutCount++;
      } else {
        nextList.push(c);
      }
    }
    clips = nextList;
  }

  return { project: { ...project, clips }, cutCount };
}

/**
 * Reorder clips on a track (e.g. move clip #2 to position #1) and reflow startTime sequentially.
 * Keeps linked A1 clips aligned with their parent V1 clips.
 */
export function applyReorderClip(
  project: ProjectState,
  params: { clipId?: string; fromIndex?: number; toIndex: number; trackId?: string }
): { project: ProjectState; moved: boolean } {
  const trackId = params.trackId || 'V1';
  const trackClips = project.clips
    .filter((c) => c.trackId === trackId)
    .sort((a, b) => a.startTime - b.startTime);

  if (trackClips.length < 2) return { project, moved: false };

  let srcIdx = -1;
  if (params.clipId) {
    srcIdx = trackClips.findIndex((c) => c.id === params.clipId);
  }
  if (srcIdx === -1 && params.fromIndex !== undefined && Number.isFinite(Number(params.fromIndex))) {
    // Support 1-based user indexing ("2. klibi başa al" -> fromIndex=2, toIndex=1)
    const rawFrom = Math.round(Number(params.fromIndex));
    srcIdx = rawFrom >= 1 ? rawFrom - 1 : rawFrom;
  }
  if (srcIdx < 0 || srcIdx >= trackClips.length) return { project, moved: false };

  const rawTo = Math.round(Number(params.toIndex));
  const dstIdx = clamp(rawTo >= 1 ? rawTo - 1 : rawTo, 0, trackClips.length - 1);
  if (srcIdx === dstIdx) return { project, moved: false };

  const reordered = [...trackClips];
  const [movedClip] = reordered.splice(srcIdx, 1);
  reordered.splice(dstIdx, 0, movedClip);

  let cursor = 0;
  const newStarts = new Map<string, number>();
  const linkGroupStarts = new Map<string, number>();
  for (const c of reordered) {
    newStarts.set(c.id, r3(cursor));
    if (c.linkGroupId) linkGroupStarts.set(c.linkGroupId, r3(cursor));
    cursor += c.duration;
  }

  const clips = project.clips.map((c) => {
    if (newStarts.has(c.id)) {
      return { ...c, startTime: newStarts.get(c.id)! };
    }
    if (c.linkGroupId && linkGroupStarts.has(c.linkGroupId)) {
      return { ...c, startTime: linkGroupStarts.get(c.linkGroupId)! };
    }
    return c;
  });

  return { project: { ...project, clips }, moved: true };
}

/**
 * Generate YouTube-style chapter markers across the timeline.
 * Prioritizes scene detection analyses (VideoSceneAnalysis[] and DirectorSceneCut[]
 * from visual scene-cut detection), enriching labels with scene summaries or nearby
 * transcript snippets, and falls back to transcript segments or V1 clip boundaries.
 */
export function applyGenerateChapters(
  project: ProjectState,
  scenes: VideoSceneAnalysis[],
  params: {
    maxChapters?: number;
    lang: Language;
    sceneCuts?: DirectorSceneCut[];
    preferScenes?: boolean;
  }
): { project: ProjectState; chapterCount: number; source: 'scene_detection' | 'transcript' | 'clips' } {
  const maxChapters = clamp(Math.round(Number(params.maxChapters ?? 6) || 6), 2, 12);
  const maxDur = Math.max(
    project.clips.reduce((m, c) => Math.max(m, c.startTime + c.duration), 0),
    project.captions.reduce((m, w) => Math.max(m, w.endTime), 0)
  );
  if (maxDur < 3) return { project, chapterCount: 0, source: 'clips' };

  const preferScenes = params.preferScenes !== false;
  const activeWords = project.captions.filter((w) => !w.cut && w.text.trim());
  const v1Clips = project.clips
    .filter((c) => c.trackId === 'V1')
    .sort((a, b) => a.startTime - b.startTime);

  const rawSceneCuts = (params.sceneCuts ?? project.directorSceneCuts ?? []).filter(
    (c) => (c.source === 'scene_detect' || c.source === 'edit_plan') && Number.isFinite(c.timeSec)
  );

  const snippetNear = (t: number): string => {
    if (activeWords.length === 0) return '';
    const nearby = activeWords.filter((w) => w.startTime >= Math.max(0, t - 0.35) && w.startTime <= t + 6);
    if (nearby.length === 0) return '';
    return nearby
      .slice(0, 5)
      .map((w) => w.text.replace(/[.,!?;:]+$/g, ''))
      .join(' ')
      .trim();
  };

  const chapters: Array<{ time: number; label: string }> = [];
  let source: 'scene_detection' | 'transcript' | 'clips' = 'clips';

  // 1. Scene Detection Analyses (AI Vision Scene Analyses + Visual Scene Cuts)
  if (preferScenes && (scenes.length > 0 || rawSceneCuts.length > 0)) {
    source = 'scene_detection';
    const candidates: Array<{ time: number; label: string; priority: number }> = [];

    // Map VideoSceneAnalysis entries onto timeline clock using matching V1 clips
    scenes.forEach((s, idx) => {
      const matchingClip = v1Clips.find((c) => c.assetId === s.assetId);
      let timeSec: number;
      if (matchingClip) {
        const rel = (s.highlightTimeSec - matchingClip.sourceOffset) / (matchingClip.speed || 1);
        const insideClip = Number.isFinite(rel) && rel >= 0 && rel <= matchingClip.duration;
        timeSec =
          scenes.length > 1 && idx > 0
            ? r3(matchingClip.startTime)
            : insideClip
              ? r3(matchingClip.startTime + rel)
              : r3(matchingClip.startTime);
      } else {
        timeSec = r3(clamp(Number(s.highlightTimeSec) || 0, 0, Math.max(0, maxDur - 0.5)));
      }
      const rawTitle = (s.summary || s.tags?.[0] || s.mood || '').trim();
      const label = rawTitle
        ? rawTitle.charAt(0).toUpperCase() + rawTitle.slice(1)
        : `${params.lang === 'tr' ? 'Sahne' : 'Scene'} ${idx + 1}`;
      candidates.push({ time: timeSec, label, priority: 2 });
    });

    // Add visual scene-cut detections on the timeline clock
    rawSceneCuts.forEach((cut, idx) => {
      const t = r3(clamp(cut.timeSec, 0, Math.max(0, maxDur - 0.25)));
      const matchingClip = v1Clips.find((c) => t >= c.startTime && t <= c.startTime + c.duration);
      const matchingScene = matchingClip ? scenes.find((s) => s.assetId === matchingClip.assetId) : undefined;
      const speech = snippetNear(t);
      const baseCutLabel = cut.label?.trim();
      const isGenericCutLabel =
        !baseCutLabel || /^(sahne|scene)\s*(kesimi|cut)?\s*\d*$/i.test(baseCutLabel);
      let label: string;
      if (!isGenericCutLabel) {
        label = baseCutLabel;
      } else if (speech) {
        label = speech.charAt(0).toUpperCase() + speech.slice(1);
      } else if (matchingScene?.summary) {
        label = `${params.lang === 'tr' ? 'Sahne' : 'Scene'} ${idx + 2} · ${matchingScene.summary}`;
      } else {
        label = `${params.lang === 'tr' ? 'Sahne' : 'Scene'} ${idx + 2}`;
      }
      candidates.push({ time: t, label, priority: 1 });
    });

    candidates.sort((a, b) => a.time - b.time || b.priority - a.priority);

    // Deduplicate scene candidates that are within 1.5s of each other (prefer higher priority)
    const deduped: Array<{ time: number; label: string }> = [];
    for (const cand of candidates) {
      const prev = deduped[deduped.length - 1];
      if (!prev || cand.time - prev.time >= 1.5) {
        deduped.push({ time: cand.time, label: cand.label });
      }
    }

    // Ensure chapter 1 opens cleanly at 0s if first detected scene cut is later in the timeline
    if (deduped.length > 0 && deduped[0].time >= 2.0) {
      const introSpeech = snippetNear(0);
      const openingScene = v1Clips[0] ? scenes.find((s) => s.assetId === v1Clips[0].assetId) : scenes[0];
      const introDetail = introSpeech || openingScene?.summary?.trim() || '';
      const introLabel = introDetail
        ? `${params.lang === 'tr' ? 'Giriş' : 'Intro'}: ${introDetail}`
        : params.lang === 'tr'
          ? 'Giriş'
          : 'Intro';
      deduped.unshift({ time: 0, label: introLabel });
    } else if (deduped.length > 0 && deduped[0].time < 2.0) {
      deduped[0] = {
        time: 0,
        label: deduped[0].label.toLowerCase().startsWith(params.lang === 'tr' ? 'giriş' : 'intro')
          ? deduped[0].label
          : `${params.lang === 'tr' ? 'Giriş' : 'Intro'}: ${deduped[0].label}`,
      };
    }

    // Evenly downsample if scene detection returned more chapters than maxChapters
    let selected = deduped;
    if (deduped.length > maxChapters) {
      selected = [deduped[0]];
      const remainingSlots = maxChapters - 1;
      for (let i = 1; i <= remainingSlots; i++) {
        const pickIdx = Math.min(
          deduped.length - 1,
          Math.max(1, Math.round((i * (deduped.length - 1)) / remainingSlots))
        );
        const item = deduped[pickIdx];
        if (item.time !== selected[selected.length - 1].time) {
          selected.push(item);
        }
      }
    }

    for (const ch of selected) {
      chapters.push({ time: r3(ch.time), label: ch.label.slice(0, 48) });
    }
  } else if (activeWords.length >= 6) {
    source = 'transcript';
    const segDur = maxDur / maxChapters;
    for (let i = 0; i < maxChapters; i++) {
      const targetT = i * segDur;
      const winWords = activeWords.filter(
        (w) => w.startTime >= targetT && w.startTime < (i + 1) * segDur
      );
      if (winWords.length === 0) continue;
      const startTime = i === 0 ? 0 : r3(winWords[0].startTime);
      const snippet = winWords
        .slice(0, 5)
        .map((w) => w.text.replace(/[.,!?;:]+$/g, ''))
        .join(' ')
        .trim();
      const label =
        i === 0
          ? params.lang === 'tr'
            ? `Giriş: ${snippet}`
            : `Intro: ${snippet}`
          : snippet.charAt(0).toUpperCase() + snippet.slice(1);
      chapters.push({ time: startTime, label: label.slice(0, 42) });
    }
  } else if (v1Clips.length >= 2) {
    source = 'clips';
    v1Clips.slice(0, maxChapters).forEach((c, idx) => {
      chapters.push({
        time: r3(c.startTime),
        label: `${params.lang === 'tr' ? 'Bölüm' : 'Chapter'} ${idx + 1} · ${c.name.slice(0, 24)}`,
      });
    });
  } else {
    source = 'clips';
    const count = Math.min(maxChapters, Math.max(2, Math.floor(maxDur / 15)));
    for (let i = 0; i < count; i++) {
      chapters.push({
        time: r3((maxDur / count) * i),
        label:
          i === 0
            ? params.lang === 'tr'
              ? 'Giriş'
              : 'Intro'
            : `${params.lang === 'tr' ? 'Bölüm' : 'Chapter'} ${i + 1}`,
      });
    }
  }

  if (chapters.length === 0) return { project, chapterCount: 0, source };

  const existingNonChapters = project.markers.filter((m) => m.kind !== 'chapter');
  const newMarkers: TimelineMarker[] = chapters.map((ch) => ({
    id: uid('mk_chap'),
    time: ch.time,
    label: ch.label,
    color: '#38BDF8',
    kind: 'chapter',
  }));

  return {
    project: {
      ...project,
      markers: [...existingNonChapters, ...newMarkers].sort((a, b) => a.time - b.time),
    },
    chapterCount: newMarkers.length,
    source,
  };
}

/**
 * Add a broadcast-styled Lower Third card (Speaker Name + Role/Title) on the overlay track.
 */
export function applyAddLowerThird(
  project: ProjectState,
  params: {
    name?: string;
    role?: string;
    timeSec?: number;
    durationSec?: number;
    accentColor?: string;
    position?: 'bottom_left' | 'bottom_right' | 'bottom_center';
    playheadSec?: number;
  }
): ProjectState {
  const headline = (params.name || 'Konuşmacı').trim();
  const subtext = params.role?.trim() || undefined;
  const startTime = Math.max(0, Number(params.timeSec ?? params.playheadSec ?? 0) || 0);
  const duration = clamp(Number(params.durationSec ?? 5) || 5, 1, 30);
  const pos = params.position || 'bottom_left';
  // The alignment alone puts the text at the left or right margin; an extra offset pushed it off screen.
  const align: 'left' | 'center' | 'right' =
    pos === 'bottom_left' ? 'left' : pos === 'bottom_right' ? 'right' : 'center';

  const tracks = [...project.tracks];
  let overlayTrack = tracks.find((t) => t.type === 'video' && t.id !== 'V1')?.id;
  if (!overlayTrack) {
    overlayTrack = 'V2';
    tracks.push({
      id: 'V2',
      name: 'Overlay V2',
      type: 'video',
      muted: false,
      solo: false,
      locked: false,
      volume: 1,
      pan: 0,
    });
  }

  const clip: TimelineClip = {
    id: uid('clip_l3'),
    assetId: '',
    trackId: overlayTrack,
    name: `Lower Third: ${headline.slice(0, 22)}`,
    type: 'text',
    startTime: r3(startTime),
    duration: r3(duration),
    sourceOffset: 0,
    sourceDuration: duration,
    color: { ...DEFAULT_COLOR_GRADE },
    speed: 1,
    speedRamp: 'constant',
    transform: {
      ...DEFAULT_TRANSFORM,
      x: 0,
      y: 260,
      opacity: 1,
    },
    transitionIn: 'slide_right',
    transitionOut: 'cross_dissolve',
    transitionDuration: 0.35,
    fadeIn: 0.25,
    fadeOut: 0.35,
    volume: 1,
    audioFadeIn: 0,
    audioFadeOut: 0,
    textConfig: {
      content: headline,
      subtext,
      fontFamily: 'Inter',
      fontSize: 44,
      fontWeight: 800,
      color: '#FFFFFF',
      bgColor: params.accentColor || 'rgba(15, 23, 42, 0.84)',
      align,
    },
  };

  return {
    ...project,
    tracks,
    clips: [...project.clips, clip],
  };
}

/**
 * Apply J-Cut (next audio leads into current picture) or L-Cut (current audio trails over next picture)
 * on sequential primary video cuts (adapted from ffmpeg-skill join.py --audio-lead / --audio-lag).
 */
export function applyJLCut(
  project: ProjectState,
  params: {
    mode: 'j_cut' | 'l_cut';
    overlapSec?: number;
    seamIndex?: number;
  }
): { project: ProjectState; appliedSeams: number } {
  const overlap = clamp(Number(params.overlapSec ?? 0.4) || 0.4, 0.1, 1.5);
  const videoTracks = project.tracks.filter((t) => t.type === 'video');
  const primaryVideoTrack =
    videoTracks
      .slice()
      .sort((a, b) => {
        const countA = project.clips.filter((c) => c.type === 'video' && c.trackId === a.id).length;
        const countB = project.clips.filter((c) => c.type === 'video' && c.trackId === b.id).length;
        if (countB !== countA) return countB - countA;
        if (a.id === 'V1') return -1;
        if (b.id === 'V1') return 1;
        return 0;
      })[0]?.id;
  if (!primaryVideoTrack) return { project, appliedSeams: 0 };

  const v1 = project.clips
    .filter((c) => c.type === 'video' && c.trackId === primaryVideoTrack && c.duration > overlap * 1.5)
    .sort((a, b) => a.startTime - b.startTime);

  if (v1.length < 2) return { project, appliedSeams: 0 };

  const tracks = [...project.tracks];
  let jlAudioTrack = tracks.find((t) => t.type === 'audio' && !t.locked)?.id;
  if (!jlAudioTrack) {
    jlAudioTrack = 'A1';
    tracks.push({
      id: 'A1',
      name: 'Audio A1',
      type: 'audio',
      muted: false,
      solo: false,
      locked: false,
      volume: 1,
      pan: 0,
    });
  }

  const nextClips = [...project.clips];
  let appliedSeams = 0;

  for (let i = 0; i < v1.length - 1; i++) {
    if (params.seamIndex != null && params.seamIndex !== i) continue;
    const prev = v1[i];
    const next = v1[i + 1];
    const seamGap = Math.abs(next.startTime - (prev.startTime + prev.duration));
    if (seamGap > 0.15) continue;

    if (params.mode === 'j_cut') {
      // Incoming clip's audio starts `overlap` seconds before visual cut
      const leadStart = Math.max(0, next.startTime - overlap);
      const leadSourceOffset = Math.max(0, next.sourceOffset - overlap * (next.speed || 1));
      const actualLead = next.startTime - leadStart;
      if (actualLead < 0.08) continue;

      nextClips.push({
        id: uid('clip_jcut'),
        assetId: next.assetId,
        trackId: jlAudioTrack,
        name: `J-Cut: ${next.name}`,
        type: 'audio',
        startTime: r3(leadStart),
        duration: r3(actualLead + 0.06),
        sourceOffset: r3(leadSourceOffset),
        sourceDuration: next.sourceDuration,
        color: { ...DEFAULT_COLOR_GRADE },
        speed: next.speed,
        speedRamp: 'constant',
        transform: { ...DEFAULT_TRANSFORM },
        transitionIn: 'none',
        transitionOut: 'none',
        transitionDuration: 0,
        fadeIn: 0,
        fadeOut: 0,
        volume: next.volume,
        audioFadeIn: r3(Math.min(0.18, actualLead * 0.45)),
        audioFadeOut: 0.05,
      });
      appliedSeams++;
    } else {
      // Outgoing clip's audio trails `overlap` seconds past visual cut
      const tailStart = prev.startTime + prev.duration;
      const tailSourceOffset = prev.sourceOffset + prev.duration * (prev.speed || 1);
      const maxRemaining = Math.max(0, prev.sourceDuration - tailSourceOffset);
      const actualTail = Math.min(overlap, next.duration * 0.6, maxRemaining > 0 ? maxRemaining : overlap);
      if (actualTail < 0.08) continue;

      nextClips.push({
        id: uid('clip_lcut'),
        assetId: prev.assetId,
        trackId: jlAudioTrack,
        name: `L-Cut: ${prev.name}`,
        type: 'audio',
        startTime: r3(tailStart - 0.04),
        duration: r3(actualTail + 0.04),
        sourceOffset: r3(Math.max(0, tailSourceOffset - 0.04 * (prev.speed || 1))),
        sourceDuration: prev.sourceDuration,
        color: { ...DEFAULT_COLOR_GRADE },
        speed: prev.speed,
        speedRamp: 'constant',
        transform: { ...DEFAULT_TRANSFORM },
        transitionIn: 'none',
        transitionOut: 'none',
        transitionDuration: 0,
        fadeIn: 0,
        fadeOut: 0,
        volume: prev.volume,
        audioFadeIn: 0.04,
        audioFadeOut: r3(Math.min(0.22, actualTail * 0.5)),
      });
      appliedSeams++;
    }
  }

  return {
    project: appliedSeams > 0 ? { ...project, tracks, clips: nextClips } : project,
    appliedSeams,
  };
}

/**
 * Snap sequential V1 cut boundaries to the nearest music beat timestamps
 * (adapted from ffmpeg-skill cut.py --snap beats).
 */
export function applyBeatSnapCuts(
  project: ProjectState,
  params: {
    beatTimesSec: number[];
    maxSnapWindowSec?: number;
  }
): { project: ProjectState; snappedCuts: number } {
  const beats = [...params.beatTimesSec].filter((t) => Number.isFinite(t) && t >= 0).sort((a, b) => a - b);
  if (beats.length === 0) return { project, snappedCuts: 0 };
  const maxWin = clamp(Number(params.maxSnapWindowSec ?? 0.28) || 0.28, 0.04, 0.8);
  const videoTracks = project.tracks.filter((t) => t.type === 'video');
  const primaryVideoTrack =
    videoTracks
      .slice()
      .sort((a, b) => {
        const countA = project.clips.filter((c) => c.type === 'video' && c.trackId === a.id).length;
        const countB = project.clips.filter((c) => c.type === 'video' && c.trackId === b.id).length;
        if (countB !== countA) return countB - countA;
        if (a.id === 'V1') return -1;
        if (b.id === 'V1') return 1;
        return 0;
      })[0]?.id;
  if (!primaryVideoTrack) return { project, snappedCuts: 0 };

  const v1 = project.clips
    .filter((c) => c.type === 'video' && c.trackId === primaryVideoTrack)
    .sort((a, b) => a.startTime - b.startTime);
  if (v1.length < 2) return { project, snappedCuts: 0 };

  const updatedById = new Map<string, TimelineClip>(v1.map((c) => [c.id, { ...c }]));
  let snappedCuts = 0;

  for (let i = 0; i < v1.length - 1; i++) {
    const prev = updatedById.get(v1[i].id)!;
    const next = updatedById.get(v1[i + 1].id)!;
    const cutTime = prev.startTime + prev.duration;
    if (Math.abs(next.startTime - cutTime) > 0.12) continue;

    let nearestBeat: number | null = null;
    let bestDist = Infinity;
    for (const bt of beats) {
      const d = Math.abs(bt - cutTime);
      if (d <= maxWin && d < bestDist) {
        bestDist = d;
        nearestBeat = bt;
      }
    }
    if (nearestBeat === null || bestDist < 0.01) continue;

    const delta = nearestBeat - cutTime;
    const newPrevDur = prev.duration + delta;
    const newNextDur = next.duration - delta;
    if (newPrevDur < 0.35 || newNextDur < 0.35) continue;

    prev.duration = r3(newPrevDur);
    next.startTime = r3(nearestBeat);
    next.duration = r3(newNextDur);
    next.sourceOffset = r3(Math.max(0, next.sourceOffset + delta * (next.speed || 1)));
    snappedCuts++;
  }

  if (snappedCuts === 0) return { project, snappedCuts: 0 };

  return {
    project: {
      ...project,
      clips: project.clips.map((c) => updatedById.get(c.id) ?? c),
    },
    snappedCuts,
  };
}

