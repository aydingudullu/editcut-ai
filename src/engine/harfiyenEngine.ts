import {
  asksForNewTranscript,
  detectThemeTemplate,
  isMatchHighlightRequest,
  parseAssemblyOptions,
} from './editIntent';
import {
  CaptionWord,
  CensorMode,
  Language,
  MagicAction,
  ProfanitySensitivity,
  SpeakerProfile,
} from '../types/studio';
import { extractTopicFromShortVideoPrompt } from './editorCommandsEngine';
import { semanticLineBreak, type SemanticBreakOptions } from './captionLayout';
import { detectCaptionLocale } from './captionLocale';

// Curated Turkish & English profanity / sensitive dictionary tiered by sensitivity (low / medium / high)
const PROFANITY_LOW_CORE = new Set([
  'amk',
  'aq',
  'siktir',
  'sik',
  'fuck',
  'fucking',
  'shit',
  'bullshit',
  'bitch',
  'asshole',
]);

const PROFANITY_MEDIUM_EXTRA = new Set([
  'lanet',
  'bok',
  'boktan',
  'salak',
  'aptal',
  'gerizekalı',
  'gerizekali',
  'damn',
  'crap',
  'idiot',
  'stupid',
]);

const PROFANITY_HIGH_EXTRA = new Set([
  'saçmalık',
  'sacmalik',
  'zırva',
  'zirva',
  'oha',
  'yuh',
  'lan',
  'ulan',
  'dangalak',
  'pislik',
  'rezil',
  'hell',
  'suck',
  'sucks',
  'wtf',
]);

export function normalizeWordToken(word: string): string {
  return word
    .toLocaleLowerCase('tr-TR')
    .replace(/[.,!?;:"'()[\]{}…—–-]/g, '')
    .trim();
}

export function isProfaneWord(
  word: string,
  customProfanity: string[] = [],
  sensitivity: ProfanitySensitivity = 'medium'
): boolean {
  const clean = normalizeWordToken(word);
  if (!clean) return false;

  for (const custom of customProfanity) {
    const normCustom = normalizeWordToken(custom);
    if (!normCustom) continue;
    if (
      clean === normCustom ||
      (normCustom.length >= 3 && clean.startsWith(normCustom)) ||
      (sensitivity === 'high' && normCustom.length >= 3 && clean.includes(normCustom))
    ) {
      return true;
    }
  }

  const activeLists: Set<string>[] = [PROFANITY_LOW_CORE];
  if (sensitivity === 'medium' || sensitivity === 'high') {
    activeLists.push(PROFANITY_MEDIUM_EXTRA);
  }
  if (sensitivity === 'high') {
    activeLists.push(PROFANITY_HIGH_EXTRA);
  }

  const minPrefixLen = sensitivity === 'low' ? 5 : sensitivity === 'medium' ? 4 : 3;

  for (const list of activeLists) {
    if (list.has(clean)) return true;
    for (const bad of list) {
      if (bad.length >= minPrefixLen && clean.startsWith(bad)) {
        return true;
      }
      if (sensitivity === 'high' && bad.length >= 4 && clean.includes(bad)) {
        return true;
      }
    }
  }
  return false;
}

export function formatCensoredText(text: string, mode: CensorMode): string {
  if (mode === 'hidden') return '';
  if (mode === 'open' || mode === 'blur' || mode === 'bar') return text;
  const match = text.match(/^([^\wçğıöşüÇĞİÖŞÜ]*)([\wçğıöşüÇĞİÖŞÜ]+)([^\wçğıöşüÇĞİÖŞÜ]*)$/);
  if (!match) return '***';
  const [, pre, core, post] = match;
  if (core.length <= 1) return `${pre}*${post}`;
  return `${pre}${core[0]}${'*'.repeat(Math.max(2, core.length - 1))}${post}`;
}

export function formatTimecode(seconds: number, fps = 30): string {
  const clamped = Math.max(0, seconds);
  const totalSec = Math.floor(clamped);
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const frames = Math.floor((clamped - totalSec) * fps);
  const base = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}:${String(frames).padStart(2, '0')}`;
  return hrs > 0 ? `${String(hrs).padStart(2, '0')}:${base}` : base;
}

export function formatWordTimestamp(seconds: number): string {
  const clamped = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const tenthsTotal = Math.floor(clamped * 10 + 1e-6);
  const tenths = tenthsTotal % 10;
  const totalSec = Math.floor(tenthsTotal / 10);
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}

function formatSrtTimestamp(sec: number): string {
  const s = Math.max(0, sec);
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = Math.floor(s % 60);
  const ms = Math.floor((s - Math.floor(s)) * 1000);
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

function formatVttTimestamp(sec: number): string {
  return formatSrtTimestamp(sec).replace(',', '.');
}

export function groupWordsIntoLines(words: CaptionWord[], wordsPerLine: number): CaptionWord[][] {
  const sorted = [...words].sort((a, b) => a.startTime - b.startTime);
  const lines: CaptionWord[][] = [];
  let current: CaptionWord[] = [];
  const limit = Math.max(1, wordsPerLine);

  for (const w of sorted) {
    const gap = current.length > 0 ? w.startTime - current[current.length - 1].endTime : 0;
    const prevEndsSentence =
      current.length > 0 && /[.!?…]$/.test(current[current.length - 1].text);
    if (current.length >= limit || gap > 1.1 || (prevEndsSentence && current.length >= 2)) {
      lines.push(current);
      current = [];
    }
    current.push(w);
  }
  if (current.length > 0) lines.push(current);
  return lines;
}

/** How subtitle files group words: a word count, or semantic cards. */
export type SubtitleGrouping = number | SemanticBreakOptions;

function groupForExport(words: CaptionWord[], grouping: SubtitleGrouping): CaptionWord[][] {
  if (typeof grouping === 'number') return groupWordsIntoLines(words, grouping);
  return semanticLineBreak(words, grouping, detectCaptionLocale(words));
}

export function exportToSRT(
  words: CaptionWord[],
  wordsPerLine: SubtitleGrouping,
  censorMode: CensorMode,
  speakers: SpeakerProfile[] = []
): string {
  const activeWords = words.filter((w) => !w.cut);
  const speakerMap = new Map(speakers.map((s) => [s.id, s.name]));
  const lines = groupForExport(activeWords, wordsPerLine);
  let lastSpeakerId: string | undefined;
  return lines
    .map((line, idx) => {
      const start = line[0].startTime;
      const end = line[line.length - 1].endTime;
      const spkId = line[0].speakerId;
      const prefix =
        spkId && spkId !== lastSpeakerId && speakerMap.has(spkId)
          ? `${speakerMap.get(spkId)}: `
          : '';
      if (spkId) lastSpeakerId = spkId;
      const text = line
        .map((w) =>
          w.censored
            ? formatCensoredText(
                w.text,
                censorMode === 'blur' || censorMode === 'bar' ? 'stars' : censorMode
              )
            : w.text
        )
        .filter(Boolean)
        .join(' ');
      return `${idx + 1}\n${formatSrtTimestamp(start)} --> ${formatSrtTimestamp(end)}\n${prefix}${text}\n`;
    })
    .join('\n');
}

export function exportToVTT(
  words: CaptionWord[],
  wordsPerLine: SubtitleGrouping,
  censorMode: CensorMode,
  speakers: SpeakerProfile[] = []
): string {
  const activeWords = words.filter((w) => !w.cut);
  const speakerMap = new Map(speakers.map((s) => [s.id, s.name]));
  const lines = groupForExport(activeWords, wordsPerLine);
  const body = lines
    .map((line) => {
      const start = line[0].startTime;
      const end = line[line.length - 1].endTime;
      const spkId = line[0].speakerId;
      const spkName = spkId ? speakerMap.get(spkId) : undefined;
      const text = line
        .map((w) =>
          w.censored
            ? formatCensoredText(
                w.text,
                censorMode === 'blur' || censorMode === 'bar' ? 'stars' : censorMode
              )
            : w.text
        )
        .filter(Boolean)
        .join(' ');
      const lineBody = spkName ? `<v ${spkName}>${text}` : text;
      return `${formatVttTimestamp(start)} --> ${formatVttTimestamp(end)}\n${lineBody}\n`;
    })
    .join('\n');
  return `WEBVTT\n\n${body}`;
}

export function exportToPlainText(
  words: CaptionWord[],
  censorMode: CensorMode,
  speakers: SpeakerProfile[] = []
): string {
  const speakerMap = new Map(speakers.map((s) => [s.id, s.name]));
  const sorted = [...words].filter((w) => !w.cut).sort((a, b) => a.startTime - b.startTime);
  const chunks: string[] = [];
  let lastSpeaker: string | undefined;
  for (const w of sorted) {
    if (w.speakerId && w.speakerId !== lastSpeaker && speakerMap.has(w.speakerId)) {
      chunks.push(`\n${speakerMap.get(w.speakerId)}:`);
      lastSpeaker = w.speakerId;
    }
    const token = w.censored
      ? formatCensoredText(
          w.text,
          censorMode === 'blur' || censorMode === 'bar' ? 'stars' : censorMode
        )
      : w.text;
    if (token) chunks.push(token);
  }
  return chunks.join(' ').replace(/\s+\n/g, '\n').trim();
}

export function exportDualSubtitles(
  primaryWords: CaptionWord[],
  secondaryWords: CaptionWord[],
  format: 'srt' | 'vtt' | 'txt',
  wordsPerLine: number,
  censorMode: CensorMode,
  speakers: SpeakerProfile[] = []
): string {
  const activePrimary = primaryWords.filter((w) => !w.cut);
  const activeSecondary = secondaryWords.filter((w) => !w.cut);
  const speakerMap = new Map(speakers.map((s) => [s.id, s.name]));
  const primaryLines = groupWordsIntoLines(activePrimary, wordsPerLine);

  const renderWord = (w: CaptionWord) =>
    w.censored
      ? formatCensoredText(
          w.text,
          censorMode === 'blur' || censorMode === 'bar' ? 'stars' : censorMode
        )
      : w.text;

  const findOverlappingSecondary = (start: number, end: number): string => {
    const matched = activeSecondary.filter((w) => {
      const mid = (w.startTime + w.endTime) * 0.5;
      return mid >= start - 0.15 && mid <= end + 0.15;
    });
    return matched.map(renderWord).filter(Boolean).join(' ').trim();
  };

  if (format === 'txt') {
    return primaryLines
      .map((line) => {
        const start = line[0].startTime;
        const end = line[line.length - 1].endTime;
        const spkName = line[0].speakerId ? speakerMap.get(line[0].speakerId) : undefined;
        const top = line.map(renderWord).filter(Boolean).join(' ');
        const bottom = findOverlappingSecondary(start, end);
        const head = spkName ? `${spkName}: ` : '';
        return bottom ? `${head}${top}\n${bottom}` : `${head}${top}`;
      })
      .join('\n\n')
      .trim();
  }

  let lastSpeakerId: string | undefined;
  const cues = primaryLines.map((line, idx) => {
    const start = line[0].startTime;
    const end = line[line.length - 1].endTime;
    const spkId = line[0].speakerId;
    const spkName = spkId ? speakerMap.get(spkId) : undefined;
    const top = line.map(renderWord).filter(Boolean).join(' ');
    const bottom = findOverlappingSecondary(start, end);

    if (format === 'vtt') {
      const firstLine = spkName ? `<v ${spkName}>${top}` : top;
      const body = bottom ? `${firstLine}\n${bottom}` : firstLine;
      return `${formatVttTimestamp(start)} --> ${formatVttTimestamp(end)}\n${body}\n`;
    }

    const prefix =
      spkId && spkId !== lastSpeakerId && spkName ? `${spkName}: ` : '';
    if (spkId) lastSpeakerId = spkId;
    const body = bottom ? `${prefix}${top}\n${bottom}` : `${prefix}${top}`;
    return `${idx + 1}\n${formatSrtTimestamp(start)} --> ${formatSrtTimestamp(end)}\n${body}\n`;
  });

  return format === 'vtt' ? `WEBVTT\n\n${cues.join('\n')}` : cues.join('\n');
}

function parseTimestampToSec(raw: string): number {
  const cleaned = raw.trim().replace(',', '.');
  const parts = cleaned.split(':').map((p) => parseFloat(p));
  if (parts.some((n) => Number.isNaN(n))) return 0;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return parts[0] || 0;
}

/**
 * Harfiyen SRT / VTT importer with automatic UTF-8 + Windows-1254 (Turkish ANSI) decoding.
 */
export function parseSrtOrVttBuffer(
  buffer: ArrayBuffer,
  customProfanity: string[] = []
): { words: CaptionWord[]; speakers: SpeakerProfile[] } {
  let text = '';
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    try {
      text = new TextDecoder('windows-1254').decode(buffer);
    } catch {
      text = new TextDecoder('utf-8').decode(buffer);
    }
  }

  text = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const blocks = text.split(/\n{2,}/);
  const words: CaptionWord[] = [];
  const speakerColors = ['#E5A93C', '#2FB37E', '#38BDF8', '#A78BFA', '#F472B6', '#FB923C'];
  const speakerNameToId = new Map<string, string>();
  const speakers: SpeakerProfile[] = [];

  const getOrCreateSpeaker = (name: string): string => {
    const trimmed = name.trim();
    const existing = speakerNameToId.get(trimmed);
    if (existing) return existing;
    const id = `spk_${speakers.length + 1}`;
    speakerNameToId.set(trimmed, id);
    speakers.push({
      id,
      name: trimmed,
      color: speakerColors[speakers.length % speakerColors.length],
    });
    return id;
  };

  let idxCounter = 0;
  for (const block of blocks) {
    const lines = block
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) continue;
    const tsIdx = lines.findIndex((l) => l.includes('-->'));
    if (tsIdx === -1) continue;

    const tsMatch = lines[tsIdx].match(
      /(\d{1,2}:\d{2}(?::\d{2})?[.,]\d{1,3})\s*-->\s*(\d{1,2}:\d{2}(?::\d{2})?[.,]\d{1,3})/
    );
    if (!tsMatch) continue;
    const startSec = parseTimestampToSec(tsMatch[1]);
    const endSec = Math.max(startSec + 0.15, parseTimestampToSec(tsMatch[2]));

    let rawLineText = lines.slice(tsIdx + 1).join(' ');
    let speakerId: string | undefined;

    const vttSpeaker = rawLineText.match(/^<v\s+([^>]+)>/i);
    if (vttSpeaker) {
      speakerId = getOrCreateSpeaker(vttSpeaker[1]);
      rawLineText = rawLineText.replace(/^<v\s+[^>]+>/i, '').replace(/<\/v>/gi, '').trim();
    } else {
      const colonSpeaker = rawLineText.match(/^([A-ZÇĞİÖŞÜa-zçğıöşü0-9 ]{2,24}):\s+(.+)$/);
      if (colonSpeaker) {
        speakerId = getOrCreateSpeaker(colonSpeaker[1]);
        rawLineText = colonSpeaker[2].trim();
      }
    }

    rawLineText = rawLineText.replace(/<[^>]+>/g, '').trim();
    const tokens = rawLineText.split(/\s+/).filter(Boolean);
    if (tokens.length === 0) continue;

    const totalChars = Math.max(1, tokens.reduce((s, tk) => s + Math.max(2, tk.length), 0));
    const dur = endSec - startSec;
    let cursor = startSec;
    for (const tk of tokens) {
      const share = (Math.max(2, tk.length) / totalChars) * dur;
      const wStart = Number(cursor.toFixed(2));
      const wEnd = Number(Math.min(endSec, Math.max(cursor + 0.08, cursor + share)).toFixed(2));
      words.push({
        id: `w_imp_${Date.now()}_${idxCounter++}`,
        text: tk,
        startTime: wStart,
        endTime: wEnd,
        censored: isProfaneWord(tk, customProfanity),
        speakerId,
      });
      cursor = wEnd;
    }
  }

  return { words, speakers };
}

/**
 * Harfiyen Text-to-Transcript Aligner (lyrics, speeches, scripts).
 * Skips standalone [Nakarat] / (x2) headers, matches words to existing timestamps
 * via normalized token / fuzzy similarity, and interpolates unmatched words smoothly.
 */
export function alignTextToCaptions(
  rawText: string,
  existingCaptions: CaptionWord[],
  fallbackDurationSec: number,
  customProfanity: string[] = []
): CaptionWord[] {
  const cleanedLines = rawText
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !/^(\[.*\]|\(.*\))$/.test(l));

  const targetTokens = cleanedLines.join(' ').split(/\s+/).filter(Boolean);
  if (targetTokens.length === 0) return existingCaptions;

  const sortedExisting = [...existingCaptions].sort((a, b) => a.startTime - b.startTime);
  if (sortedExisting.length === 0) {
    const dur = Math.max(3, fallbackDurationSec);
    const totalChars = Math.max(1, targetTokens.reduce((s, tk) => s + Math.max(2, tk.length), 0));
    let cursor = 0.2;
    const span = Math.max(1, dur - 0.4);
    return targetTokens.map((tk, idx) => {
      const wDur = (Math.max(2, tk.length) / totalChars) * span;
      const start = Number(cursor.toFixed(2));
      const end = Number(Math.max(start + 0.08, cursor + wDur).toFixed(2));
      cursor = end;
      return {
        id: `w_aln_${Date.now()}_${idx}`,
        text: tk,
        startTime: start,
        endTime: end,
        censored: isProfaneWord(tk, customProfanity),
      };
    });
  }

  const normTarget = targetTokens.map(normalizeWordToken);
  const normSource = sortedExisting.map((w) => normalizeWordToken(w.text));

  const isSimilar = (a: string, b: string): boolean => {
    if (!a || !b) return false;
    if (a === b) return true;
    if (a.length >= 4 && b.length >= 4 && (a.startsWith(b.slice(0, 4)) || b.startsWith(a.slice(0, 4)))) {
      return true;
    }
    return false;
  };

  // Greedy forward anchor alignment within a sliding window
  const anchors: Array<{ tIdx: number; sIdx: number }> = [];
  let sCursor = 0;
  for (let tIdx = 0; tIdx < normTarget.length; tIdx++) {
    const maxLook = Math.min(normSource.length, sCursor + 12);
    for (let sIdx = sCursor; sIdx < maxLook; sIdx++) {
      if (isSimilar(normTarget[tIdx], normSource[sIdx])) {
        anchors.push({ tIdx, sIdx });
        sCursor = sIdx + 1;
        break;
      }
    }
  }

  const minT = sortedExisting[0].startTime;
  const maxT = sortedExisting[sortedExisting.length - 1].endTime;
  const result: CaptionWord[] = [];

  const getAnchorTime = (tIdx: number): { start: number; end: number; speakerId?: string } | null => {
    const hit = anchors.find((a) => a.tIdx === tIdx);
    if (!hit) return null;
    const src = sortedExisting[hit.sIdx];
    return { start: src.startTime, end: src.endTime, speakerId: src.speakerId };
  };

  let idx = 0;
  while (idx < targetTokens.length) {
    const exact = getAnchorTime(idx);
    if (exact) {
      result.push({
        id: `w_aln_${Date.now()}_${idx}`,
        text: targetTokens[idx],
        startTime: exact.start,
        endTime: exact.end,
        censored: isProfaneWord(targetTokens[idx], customProfanity),
        speakerId: exact.speakerId,
      });
      idx++;
      continue;
    }

    // Find run of unmatched words until next anchor
    let nextIdx = idx + 1;
    while (nextIdx < targetTokens.length && !getAnchorTime(nextIdx)) {
      nextIdx++;
    }
    const prevEnd = result.length > 0 ? result[result.length - 1].endTime : minT;
    const nextAnchor = nextIdx < targetTokens.length ? getAnchorTime(nextIdx) : null;
    const segEnd = nextAnchor ? Math.max(prevEnd + 0.15 * (nextIdx - idx), nextAnchor.start) : Math.max(prevEnd + 0.25 * (nextIdx - idx), maxT);
    const slice = targetTokens.slice(idx, nextIdx);
    const chars = Math.max(1, slice.reduce((s, tk) => s + Math.max(2, tk.length), 0));
    let cur = prevEnd;
    for (let k = 0; k < slice.length; k++) {
      const share = (Math.max(2, slice[k].length) / chars) * (segEnd - prevEnd);
      const wStart = Number(cur.toFixed(2));
      const wEnd = Number(Math.max(wStart + 0.08, cur + share).toFixed(2));
      result.push({
        id: `w_aln_${Date.now()}_${idx + k}`,
        text: slice[k],
        startTime: wStart,
        endTime: wEnd,
        censored: isProfaneWord(slice[k], customProfanity),
      });
      cur = wEnd;
    }
    idx = nextIdx;
  }

  return result;
}

const TR_UNITS: Record<string, number> = {
  sıfır: 0, bir: 1, iki: 2, üç: 3, dört: 4, beş: 5, altı: 6, yedi: 7, sekiz: 8, dokuz: 9,
};
const TR_TENS: Record<string, number> = {
  on: 10, yirmi: 20, otuz: 30, kırk: 40, elli: 50, altmış: 60, yetmiş: 70, seksen: 80, doksan: 90,
};

/**
 * Harfiyen Turkish Number Formatting Rules:
 * - 'tdk': 1-9 stay spelled out, >= 10 converted to digits (e.g. "bin dokuz yüz yirmi üç" -> "1923")
 * - 'digits': all spoken Turkish numbers converted to digits
 */
export function applyTurkishNumberRules(
  words: CaptionWord[],
  mode: 'tdk' | 'digits'
): CaptionWord[] {
  const out: CaptionWord[] = [];
  let i = 0;

  while (i < words.length) {
    let j = i;
    let total = 0;
    let current = 0;
    let matchedCount = 0;
    let trailingPunct = '';

    while (j < words.length) {
      const raw = words[j].text;
      const m = raw.match(/^([a-zA-ZçğıöşüÇĞİÖŞÜ]+)([.,!?;:]*)$/);
      if (!m) break;
      const tok = m[1].toLocaleLowerCase('tr-TR');
      if (tok in TR_UNITS) {
        current += TR_UNITS[tok];
        matchedCount++;
        trailingPunct = m[2];
        j++;
      } else if (tok in TR_TENS) {
        current += TR_TENS[tok];
        matchedCount++;
        trailingPunct = m[2];
        j++;
      } else if (tok === 'yüz') {
        current = (current === 0 ? 1 : current) * 100;
        matchedCount++;
        trailingPunct = m[2];
        j++;
      } else if (tok === 'bin') {
        total += (current === 0 ? 1 : current) * 1000;
        current = 0;
        matchedCount++;
        trailingPunct = m[2];
        j++;
      } else if (tok === 'milyon') {
        total += (current === 0 ? 1 : current) * 1_000_000;
        current = 0;
        matchedCount++;
        trailingPunct = m[2];
        j++;
      } else {
        break;
      }
      if (m[2]) break;
    }

    const val = total + current;
    if (matchedCount > 0 && (mode === 'digits' || val >= 10)) {
      const first = words[i];
      const last = words[j - 1];
      out.push({
        ...first,
        text: `${val}${trailingPunct}`,
        endTime: last.endTime,
      });
      i = j;
    } else {
      out.push(words[i]);
      i++;
    }
  }
  return out;
}

// Helper: compute Goertzel band energy at frequency fHz on 16kHz PCM window
function goertzelBandPower(pcm: Float32Array, start: number, len: number, sr: number, fHz: number): number {
  const end = Math.min(pcm.length, start + len);
  const n = end - start;
  if (n < 16) return 0;
  const omega = (2 * Math.PI * fHz) / sr;
  const coeff = 2 * Math.cos(omega);
  let s1 = 0;
  let s2 = 0;
  for (let i = start; i < end; i++) {
    const s0 = pcm[i] + coeff * s1 - s2;
    s2 = s1;
    s1 = s0;
  }
  const power = s1 * s1 + s2 * s2 - coeff * s1 * s2;
  return Math.max(0, power) / (n * n);
}

// Helper: estimate fundamental pitch F0 (75..340 Hz) via normalized autocorrelation on 16kHz PCM
function estimatePitchF0Hz(pcm: Float32Array, start: number, end: number, sr: number): number {
  const winLen = Math.min(1024, end - start);
  if (winLen < 320) return 155;
  // Pick the highest-energy 64ms frame inside the utterance for crisp voiced pitch
  const stride = Math.max(256, Math.floor((end - start - winLen) / 6));
  let bestOff = start;
  let bestEnergy = -1;
  for (let off = start; off + winLen <= end; off += stride) {
    let e = 0;
    for (let i = 0; i < winLen; i += 2) {
      const v = pcm[off + i];
      e += v * v;
    }
    if (e > bestEnergy) {
      bestEnergy = e;
      bestOff = off;
    }
  }
  if (bestEnergy < 1e-5) return 155;

  const minLag = Math.max(24, Math.floor(sr / 340)); // ~47 samples @ 16kHz
  const maxLag = Math.min(Math.floor(winLen * 0.48), Math.ceil(sr / 75)); // ~213 samples @ 16kHz
  let zeroLag = 0;
  const corrLen = winLen - maxLag;
  for (let i = 0; i < corrLen; i++) {
    const v = pcm[bestOff + i];
    zeroLag += v * v;
  }
  if (zeroLag < 1e-6) return 155;

  let bestLag = Math.round(sr / 155);
  let bestCorr = -1;
  for (let lag = minLag; lag <= maxLag; lag++) {
    let acc = 0;
    for (let i = 0; i < corrLen; i += 2) {
      acc += pcm[bestOff + i] * pcm[bestOff + i + lag];
    }
    const normCorr = (acc * 2) / zeroLag;
    if (normCorr > bestCorr) {
      bestCorr = normCorr;
      bestLag = lag;
    }
  }
  return bestCorr > 0.22 ? sr / bestLag : 155;
}

/**
 * Harfiyen-grade Browser-Native Speaker Diarization:
 * - Uses cached 16kHz mono PCM (works smoothly even on 90-minute MP4 videos!)
 * - Extracts 6D acoustic voice timbre vector per utterance:
 *   [Pitch F0 (75-340Hz), Band1 (100-350Hz), Band2 (350-1000Hz), Band3 (1-2.5kHz), Band4 (2.5-5kHz), ZCR]
 * - Auto-selects speaker count k ∈ {2, 3, 4} via silhouette score when requestedSpeakers === 0
 * - Applies turn-coherence smoothing & assigns pitch-matched default Turkish neural voices!
 */
export async function diarizeCaptionsFromAudio(
  words: CaptionWord[],
  audioBlob: Blob | null,
  requestedSpeakers: number, // 0 = auto (2..4)
  lang: Language,
  opts?: {
    cacheKey?: string;
    fallbackUrl?: string;
    /** Use the on-device speaker-verification model (default true); falls back to acoustic features. */
    useVoiceprint?: boolean;
    onProgress?: (done: number, total: number, downloadPct?: number) => void;
  }
): Promise<{
  words: CaptionWord[];
  speakers: SpeakerProfile[];
  /** 'voiceprint' = neural speaker embeddings, 'acoustic' = pitch/formant fallback. */
  method?: 'voiceprint' | 'acoustic';
  /** 0..1 cluster separation; low values mean the split is a guess. */
  confidence?: number;
  /** Why the voiceprint model was not used, when it was not. */
  fallbackReason?: string;
}> {
  const palette = ['#E5A93C', '#2FB37E', '#38BDF8', '#A78BFA', '#F472B6', '#FB923C'];
  const sorted = [...words].sort((a, b) => a.startTime - b.startTime);
  if (sorted.length === 0) {
    const fallbackK = Math.max(2, Math.min(6, requestedSpeakers > 0 ? requestedSpeakers : 2));
    return {
      words,
      speakers: Array.from({ length: fallbackK }, (_, idx) => ({
        id: `spk_${idx + 1}`,
        name: lang === 'tr' ? `Konuşmacı ${idx + 1}` : `Speaker ${idx + 1}`,
        color: palette[idx % palette.length],
      })),
    };
  }

  // Group into utterance phrases separated by >0.48s pause or sentence punctuation
  const phrases: CaptionWord[][] = [];
  let cur: CaptionWord[] = [];
  for (const w of sorted) {
    const prev = cur[cur.length - 1];
    if (
      cur.length > 0 &&
      (w.startTime - prev.endTime > 0.48 || /[.!?…]$/.test(prev.text.trim()) || cur.length >= 12)
    ) {
      phrases.push(cur);
      cur = [];
    }
    cur.push(w);
  }
  if (cur.length > 0) phrases.push(cur);

  // Extract 6D acoustic voice embedding per phrase from 16kHz PCM (supports huge files cleanly!)
  let features: number[][] | null = null;
  let rawPitches: number[] | null = null;
  let pcm16: Float32Array | null = null;

  if (audioBlob) {
    try {
      const { resampleTo16kMonoFloat32 } = await import('./localModelEngine');
      const { pcm } = await resampleTo16kMonoFloat32(audioBlob, {
        cacheKey: opts?.cacheKey,
        fallbackUrl: opts?.fallbackUrl,
      });
      pcm16 = pcm;
      const sr = 16000;
      rawPitches = [];
      features = phrases.map((ph) => {
        const sIdx = Math.max(0, Math.floor(ph[0].startTime * sr));
        const eIdx = Math.min(
          pcm.length,
          Math.max(sIdx + 640, Math.floor(ph[ph.length - 1].endTime * sr))
        );
        const span = Math.max(640, eIdx - sIdx);
        const mid = sIdx + Math.floor(span * 0.25);
        const anaLen = Math.min(4096, Math.max(512, eIdx - mid));

        // 1. Fundamental pitch F0
        const f0 = estimatePitchF0Hz(pcm, sIdx, eIdx, sr);
        rawPitches!.push(f0);

        // 2. 4-Band vocal formant spectral envelope (Goertzel probes across 100-5000 Hz)
        const b1 =
          goertzelBandPower(pcm, mid, anaLen, sr, 140) +
          goertzelBandPower(pcm, mid, anaLen, sr, 240);
        const b2 =
          goertzelBandPower(pcm, mid, anaLen, sr, 500) +
          goertzelBandPower(pcm, mid, anaLen, sr, 780);
        const b3 =
          goertzelBandPower(pcm, mid, anaLen, sr, 1350) +
          goertzelBandPower(pcm, mid, anaLen, sr, 2100);
        const b4 =
          goertzelBandPower(pcm, mid, anaLen, sr, 3200) +
          goertzelBandPower(pcm, mid, anaLen, sr, 4400);
        const totalB = Math.max(1e-9, b1 + b2 + b3 + b4);

        // 3. Zero-crossing rate
        let zcr = 0;
        let cnt = 0;
        const step = Math.max(1, Math.floor((eIdx - sIdx) / 3200));
        for (let n = sIdx + step; n < eIdx; n += step) {
          if ((pcm[n] >= 0 && pcm[n - step] < 0) || (pcm[n] < 0 && pcm[n - step] >= 0)) zcr++;
          cnt++;
        }
        const zcrRate = zcr / Math.max(1, cnt);

        return [
          Math.log2(Math.max(65, f0)),
          Math.log1p((b1 / totalB) * 10),
          Math.log1p((b2 / totalB) * 10),
          Math.log1p((b3 / totalB) * 10),
          Math.log1p((b4 / totalB) * 10),
          zcrRate,
        ];
      });
    } catch {
      features = null;
      rawPitches = null;
    }
  }

  // Preferred path: neural voice prints (WavLM x-vector) clustered in a worker.
  let voiceprint: { labels: number[]; confidence: number } | null = null;
  let fallbackReason: string | undefined;
  if (pcm16 && phrases.length >= 2 && opts?.useVoiceprint !== false) {
    try {
      const { diarizeByVoiceprint } = await import('./speakerEmbeddingClient');
      const res = await diarizeByVoiceprint(
        pcm16,
        phrases.map((ph) => ({ start: ph[0].startTime, end: ph[ph.length - 1].endTime })),
        requestedSpeakers,
        { cacheKey: opts?.cacheKey, onProgress: opts?.onProgress }
      );
      voiceprint = { labels: res.labels, confidence: res.confidence };
    } catch (err) {
      fallbackReason = err instanceof Error ? err.message : String(err);
    }
  }
  let confidence: number | undefined = voiceprint?.confidence;

  const runKMeans = (norm: number[][], kVal: number): { assignments: number[]; silhouette: number } => {
    const dims = norm[0].length;
    const weights = [1.85, 1.15, 1.15, 1.0, 0.85, 0.65]; // Pitch F0 + lower/mid formants lead speaker ID
    const distSq = (a: number[], b: number[]) => {
      let s = 0;
      for (let d = 0; d < dims; d++) s += weights[d] * (a[d] - b[d]) ** 2;
      return s;
    };

    // Deterministic k-means++ style seeding starting from lowest-pitch to highest-pitch quantiles
    const ranked = norm
      .map((v, idx) => ({ idx, score: v[0] * 1.6 + v[2] + v[3] }))
      .sort((a, b) => a.score - b.score);
    const centroids = Array.from({ length: kVal }, (_, c) => {
      const pick = ranked[Math.min(ranked.length - 1, Math.floor(((c + 0.5) / kVal) * ranked.length))];
      return [...norm[pick.idx]];
    });

    const assignments = new Array<number>(norm.length).fill(0);
    for (let iter = 0; iter < 18; iter++) {
      for (let p = 0; p < norm.length; p++) {
        let bestC = 0;
        let bestD = Infinity;
        for (let c = 0; c < kVal; c++) {
          const d = distSq(norm[p], centroids[c]);
          if (d < bestD) {
            bestD = d;
            bestC = c;
          }
        }
        assignments[p] = bestC;
      }
      for (let c = 0; c < kVal; c++) {
        const sum = new Array<number>(dims).fill(0);
        let cnt = 0;
        for (let p = 0; p < norm.length; p++) {
          if (assignments[p] === c) {
            for (let d = 0; d < dims; d++) sum[d] += norm[p][d];
            cnt++;
          }
        }
        if (cnt > 0) {
          centroids[c] = sum.map((v) => v / cnt);
        }
      }
    }

    // Compute approximate silhouette quality for auto-k selection
    let silSum = 0;
    const counts = new Array<number>(kVal).fill(0);
    assignments.forEach((a) => counts[a]++);
    const activeClusters = counts.filter((c) => c >= 2).length;
    if (activeClusters < kVal) return { assignments, silhouette: -1 };

    for (let p = 0; p < norm.length; p++) {
      const myC = assignments[p];
      const intra = Math.sqrt(distSq(norm[p], centroids[myC]));
      let nearestOther = Infinity;
      for (let c = 0; c < kVal; c++) {
        if (c === myC) continue;
        const d = Math.sqrt(distSq(norm[p], centroids[c]));
        if (d < nearestOther) nearestOther = d;
      }
      const denom = Math.max(intra, nearestOther, 1e-5);
      silSum += (nearestOther - intra) / denom;
    }
    return { assignments, silhouette: silSum / norm.length };
  };

  let chosenK = Math.max(2, Math.min(6, requestedSpeakers > 0 ? requestedSpeakers : 2));
  const phraseSpeakerIds: string[] = [];
  const clusterAvgPitch = new Map<number, number>();

  if (features && features.length >= 2) {
    const dims = features[0].length;
    const means = new Array<number>(dims).fill(0);
    const stds = new Array<number>(dims).fill(0);
    for (const f of features) {
      for (let d = 0; d < dims; d++) means[d] += f[d];
    }
    for (let d = 0; d < dims; d++) means[d] /= features.length;
    for (const f of features) {
      for (let d = 0; d < dims; d++) stds[d] += (f[d] - means[d]) ** 2;
    }
    for (let d = 0; d < dims; d++) stds[d] = Math.sqrt(stds[d] / features.length) || 1;
    const norm = features.map((f) => f.map((v, d) => (v - means[d]) / stds[d]));

    let bestAssignments: number[];
    if (voiceprint) {
      bestAssignments = [...voiceprint.labels];
    } else if (requestedSpeakers === 0 && norm.length >= 8) {
      // Auto-detect optimal number of speakers in {2, 3, 4} via silhouette score
      const maxCandidateK = Math.min(4, Math.floor(norm.length / 3));
      let bestSil = -2;
      bestAssignments = new Array<number>(norm.length).fill(0);
      for (let candK = 2; candK <= maxCandidateK; candK++) {
        const res = runKMeans(norm, candK);
        // Mild parsimony preference for k=2 unless k=3/4 separates clearly better
        const adjustedSil = res.silhouette - (candK - 2) * 0.045;
        if (adjustedSil > bestSil) {
          bestSil = adjustedSil;
          chosenK = candK;
          bestAssignments = res.assignments;
          confidence = Math.max(0, Math.min(1, res.silhouette));
        }
      }
    } else {
      chosenK = Math.min(chosenK, norm.length);
      const res = runKMeans(norm, chosenK);
      bestAssignments = res.assignments;
      confidence = Math.max(0, Math.min(1, res.silhouette));
    }

    // Turn-coherence smoothing: prevent 1-word/short mid-sentence speaker flickers when pause < 0.35s
    for (let p = 1; p < bestAssignments.length - 1; p++) {
      if (bestAssignments[p - 1] === bestAssignments[p + 1] && bestAssignments[p] !== bestAssignments[p - 1]) {
        const gapPrev = phrases[p][0].startTime - phrases[p - 1][phrases[p - 1].length - 1].endTime;
        const gapNext = phrases[p + 1][0].startTime - phrases[p][phrases[p].length - 1].endTime;
        if (phrases[p].length <= 3 && gapPrev < 0.4 && gapNext < 0.4) {
          bestAssignments[p] = bestAssignments[p - 1];
        }
      }
    }

    // Order speaker IDs chronologically by first appearance so "Konuşmacı 1" is always who speaks first!
    const remap = new Map<number, number>();
    let nextNew = 0;
    const remapped = bestAssignments.map((c) => {
      if (!remap.has(c)) remap.set(c, nextNew++);
      return remap.get(c)!;
    });
    chosenK = Math.max(1, nextNew);

    // Compute average pitch per speaker for smart default Turkish neural voice assignment
    if (rawPitches) {
      const pitchSums = new Array<number>(chosenK).fill(0);
      const pitchCnts = new Array<number>(chosenK).fill(0);
      remapped.forEach((c, idx) => {
        pitchSums[c] += rawPitches![idx];
        pitchCnts[c]++;
      });
      for (let c = 0; c < chosenK; c++) {
        clusterAvgPitch.set(c, pitchCnts[c] > 0 ? pitchSums[c] / pitchCnts[c] : 150);
      }
    }

    for (const c of remapped) {
      phraseSpeakerIds.push(`spk_${c + 1}`);
    }
  } else if (features) {
    // A single phrase: one speaker.
    chosenK = 1;
    for (let p = 0; p < phrases.length; p++) phraseSpeakerIds.push('spk_1');
  } else {
    // Without audio we cannot tell voices apart; inventing speakers from pauses
    // produced arbitrary labels, so fail clearly instead.
    throw new Error(
      lang === 'tr'
        ? 'Ses okunamadı, konuşmacılar ayrılamadı.'
        : 'Could not read the audio, so speakers could not be separated.'
    );
  }

  const defaultMaleVoices = ['tr-TR-AhmetNeural', 'en-US-AndrewMultilingualNeural'];
  const defaultFemaleVoices = ['tr-TR-EmelNeural', 'en-US-AvaMultilingualNeural'];
  let mIdx = 0;
  let fIdx = 0;

  const speakers: SpeakerProfile[] = Array.from({ length: chosenK }, (_, idx) => {
    const avgF0 = clusterAvgPitch.get(idx) ?? (idx % 2 === 0 ? 128 : 205);
    const isHigherPitch = avgF0 >= 165;
    const suggestedEdgeVoice = isHigherPitch
      ? defaultFemaleVoices[fIdx++ % defaultFemaleVoices.length]
      : defaultMaleVoices[mIdx++ % defaultMaleVoices.length];
    return {
      id: `spk_${idx + 1}`,
      name: lang === 'tr' ? `Konuşmacı ${idx + 1}` : `Speaker ${idx + 1}`,
      color: palette[idx % palette.length],
      dubProvider: 'edge',
      dubVoiceId: suggestedEdgeVoice,
    };
  });

  const wordSpeakerMap = new Map<string, string>();
  phrases.forEach((ph, idx) => {
    const spkId = phraseSpeakerIds[idx] ?? speakers[0].id;
    for (const w of ph) wordSpeakerMap.set(w.id, spkId);
  });

  const updated = words.map((w) => ({
    ...w,
    speakerId: wordSpeakerMap.get(w.id) ?? speakers[0].id,
  }));

  return {
    words: updated,
    speakers,
    method: voiceprint ? 'voiceprint' : 'acoustic',
    confidence: chosenK <= 1 ? 1 : confidence,
    fallbackReason,
  };
}

/**
 * Extracts the cleanest 4–9 second uninterrupted speech clip of a specific detected speaker
 * directly from the project's video/audio asset as a 16kHz WAV Data URL ready for instant
 * zero-shot Voice Cloning (VoxCPM2 / reference audio).
 */
export async function extractSpeakerReferenceSampleWav(
  audioBlob: Blob,
  words: CaptionWord[],
  speakerId: string,
  opts?: { cacheKey?: string; fallbackUrl?: string }
): Promise<{ dataUrl: string; durationSec: number; sampleText: string }> {
  const spWords = words
    .filter((w) => !w.cut && w.speakerId === speakerId && w.text.trim().length > 0)
    .sort((a, b) => a.startTime - b.startTime);

  if (spWords.length === 0) {
    throw new Error('Bu konuşmacıya ait aktif konuşma segmenti bulunamadı.');
  }

  // Group into continuous runs belonging strictly to this speaker
  const runs: Array<{ start: number; end: number; text: string }> = [];
  let curStart = spWords[0].startTime;
  let curEnd = spWords[0].endTime;
  let curTexts = [spWords[0].text.trim()];

  for (let i = 1; i < spWords.length; i++) {
    const w = spWords[i];
    if (w.startTime - curEnd <= 1.2 && w.endTime - curStart <= 9.5) {
      curEnd = Math.max(curEnd, w.endTime);
      curTexts.push(w.text.trim());
    } else {
      runs.push({ start: curStart, end: curEnd, text: curTexts.join(' ') });
      curStart = w.startTime;
      curEnd = w.endTime;
      curTexts = [w.text.trim()];
    }
  }
  runs.push({ start: curStart, end: curEnd, text: curTexts.join(' ') });

  const { resampleTo16kMonoFloat32 } = await import('./localModelEngine');
  const { pcm } = await resampleTo16kMonoFloat32(audioBlob, {
    cacheKey: opts?.cacheKey,
    fallbackUrl: opts?.fallbackUrl,
  });
  const sr = 16000;

  // Pick the cleanest run near the ideal 6–8s reference clone length with strong vocal RMS
  let bestRun = runs[0];
  let bestScore = -1;
  for (const r of runs) {
    const dur = Math.max(0.5, r.end - r.start);
    const sIdx = Math.max(0, Math.floor(r.start * sr));
    const eIdx = Math.min(pcm.length, Math.floor(r.end * sr));
    if (eIdx <= sIdx + 1600) continue;
    let sumSq = 0;
    for (let i = sIdx; i < eIdx; i += 2) sumSq += pcm[i] * pcm[i];
    const rms = Math.sqrt(sumSq / Math.max(1, (eIdx - sIdx) / 2));
    const durScore = dur >= 4.0 && dur <= 9.5 ? 1.5 : dur >= 2.2 ? 1.0 : 0.45;
    const score = rms * durScore * Math.min(1.4, dur / 4.5);
    if (score > bestScore) {
      bestScore = score;
      bestRun = r;
    }
  }

  const sliceStartSec = Math.max(0, bestRun.start - 0.08);
  const sliceEndSec = Math.min(pcm.length / sr, Math.min(sliceStartSec + 9.0, bestRun.end + 0.12));
  const sIdx = Math.max(0, Math.floor(sliceStartSec * sr));
  const eIdx = Math.min(pcm.length, Math.max(sIdx + sr, Math.floor(sliceEndSec * sr)));
  const slicePcm = pcm.subarray(sIdx, eIdx);

  const b64Wav = encodePcm16kToWavBase64(slicePcm);
  return {
    dataUrl: `data:audio/wav;base64,${b64Wav}`,
    durationSec: Number((slicePcm.length / sr).toFixed(1)),
    sampleText: bestRun.text.slice(0, 180),
  };
}

export async function extractWaveformPeaks(
  fileOrBlob: Blob,
  samples = 96
): Promise<{ peaks: number[]; duration: number; audioBuffer: AudioBuffer | null }> {
  // Never try to load multi-GB videos (e.g. 90-min MP4s) into a single ArrayBuffer at import time;
  // Whisper & Viral scanners stream the MP4 audio track directly in small 4 MB slices on demand.
  if (fileOrBlob.size > 220 * 1024 * 1024) {
    const peaks = Array.from({ length: samples }, (_, i) => 0.22 + 0.18 * Math.abs(Math.sin(i * 0.55)));
    return { peaks, duration: 0, audioBuffer: null };
  }
  try {
    const arrayBuffer = await fileOrBlob.arrayBuffer();
    const audioCtx = new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
    const audioBuffer = await audioCtx.decodeAudioData(arrayBuffer.slice(0));
    const channelData = audioBuffer.getChannelData(0);
    const blockSize = Math.max(1, Math.floor(channelData.length / samples));
    const peaks: number[] = [];
    for (let i = 0; i < samples; i++) {
      let max = 0;
      const start = i * blockSize;
      const end = Math.min(channelData.length, start + blockSize);
      for (let j = start; j < end; j++) {
        const abs = Math.abs(channelData[j]);
        if (abs > max) max = abs;
      }
      peaks.push(Math.min(1, max));
    }
    await audioCtx.close();
    return { peaks, duration: audioBuffer.duration, audioBuffer };
  } catch {
    const peaks = Array.from({ length: samples }, (_, i) => 0.15 + 0.15 * Math.sin(i * 0.4));
    return { peaks, duration: 0, audioBuffer: null };
  }
}

export function encodeAudioBufferToWavBase64(audioBuffer: AudioBuffer, maxDurationSec = 45): string {
  const targetRate = 16000;
  const sourceRate = audioBuffer.sampleRate;
  const maxSourceSamples = Math.min(
    audioBuffer.length,
    Math.floor(maxDurationSec * sourceRate)
  );
  const ratio = sourceRate / targetRate;
  const outLength = Math.max(1, Math.floor(maxSourceSamples / ratio));
  const channel0 = audioBuffer.getChannelData(0);

  const buffer = new ArrayBuffer(44 + outLength * 2);
  const view = new DataView(buffer);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + outLength * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, targetRate, true);
  view.setUint32(28, targetRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, outLength * 2, true);

  let offset = 44;
  for (let i = 0; i < outLength; i++) {
    const srcIdx = Math.min(maxSourceSamples - 1, Math.floor(i * ratio));
    const sample = Math.max(-1, Math.min(1, channel0[srcIdx]));
    view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
    offset += 2;
  }

  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function encodePcm16kToWavBase64(
  pcm16k: Float32Array,
  maxDurationSec = 120
): { base64: string; encodedDurationSec: number } {
  const targetRate = 16000;
  const outLength = Math.max(1, Math.min(pcm16k.length, Math.floor(maxDurationSec * targetRate)));
  const buffer = new ArrayBuffer(44 + outLength * 2);
  const view = new DataView(buffer);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + outLength * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, targetRate, true);
  view.setUint32(28, targetRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, outLength * 2, true);

  let offset = 44;
  for (let i = 0; i < outLength; i++) {
    const sample = Math.max(-1, Math.min(1, pcm16k[i]));
    view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
    offset += 2;
  }

  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return {
    base64: btoa(binary),
    encodedDurationSec: outLength / targetRate,
  };
}

export function createDemoVoiceoverWavBlob(durationSec = 14): { blob: Blob; waveform: number[] } {
  const sampleRate = 22050;
  const totalSamples = Math.floor(durationSec * sampleRate);
  const buffer = new ArrayBuffer(44 + totalSamples * 2);
  const view = new DataView(buffer);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + totalSamples * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, totalSamples * 2, true);

  const freqs = [110, 164.81, 220, 261.63, 329.63];
  const peaks: number[] = [];
  const peakCount = 96;
  const peakStep = Math.floor(totalSamples / peakCount);

  let offset = 44;
  let currentPeak = 0;
  for (let i = 0; i < totalSamples; i++) {
    const t = i / sampleRate;
    const phrase = 0.55 + 0.45 * Math.sin(t * 2.1) * Math.cos(t * 0.7);
    const fadeEnv = Math.min(1, t / 0.6) * Math.min(1, (durationSec - t) / 0.8);
    let sig = 0;
    for (let f = 0; f < freqs.length; f++) {
      sig += Math.sin(2 * Math.PI * freqs[f] * t + f * 0.4) * (0.08 / (f * 0.5 + 1));
    }
    const beatPos = t % 0.5;
    const kick = Math.exp(-beatPos * 18) * Math.sin(2 * Math.PI * (65 - beatPos * 40) * beatPos) * 0.16;
    const val = Math.max(-0.95, Math.min(0.95, (sig * phrase + kick) * fadeEnv));
    if (Math.abs(val) > currentPeak) currentPeak = Math.abs(val);
    if ((i + 1) % peakStep === 0 && peaks.length < peakCount) {
      peaks.push(Math.min(1, currentPeak * 2.6));
      currentPeak = 0;
    }
    view.setInt16(offset, val < 0 ? val * 0x8000 : val * 0x7fff, true);
    offset += 2;
  }

  return {
    blob: new Blob([buffer], { type: 'audio/wav' }),
    waveform: peaks.length === peakCount ? peaks : Array(peakCount).fill(0.4),
  };
}

export function createDemoCaptions(lang: Language): CaptionWord[] {
  const items =
    lang === 'tr'
      ? [
          { text: 'ClipCut', start: 0.3, end: 0.95, censored: false },
          { text: 'AI', start: 0.95, end: 1.35, censored: false },
          { text: 'ile', start: 1.35, end: 1.6, censored: false },
          { text: 'akıllı', start: 1.6, end: 2.35, censored: false },
          { text: 'kurgu', start: 2.4, end: 2.85, censored: false },
          { text: 'artık', start: 2.85, end: 3.15, censored: false },
          { text: 'tek', start: 3.15, end: 3.45, censored: false },
          { text: 'stüdyoda.', start: 3.45, end: 3.95, censored: false },
          { text: 'Ağır', start: 4.5, end: 4.95, censored: false },
          { text: 've', start: 4.95, end: 5.15, censored: false },
          { text: 'lanet', start: 5.15, end: 5.85, censored: true },
          { text: 'kurgu', start: 5.9, end: 6.4, censored: false },
          { text: 'yazılımlarını', start: 6.4, end: 7.25, censored: false },
          { text: 'unutun!', start: 7.25, end: 7.95, censored: false },
          { text: 'Dikey', start: 8.5, end: 8.95, censored: false },
          { text: 'kadraj,', start: 8.95, end: 9.5, censored: false },
          { text: 'ritim', start: 9.55, end: 9.95, censored: false },
          { text: 'kesimi', start: 9.95, end: 10.5, censored: false },
          { text: 've', start: 10.5, end: 10.75, censored: false },
          { text: 'yerel', start: 10.75, end: 11.2, censored: false },
          { text: 'WebGPU', start: 11.2, end: 11.85, censored: false },
          { text: 'MP4', start: 11.85, end: 12.35, censored: false },
          { text: 'çıktısı', start: 12.35, end: 12.95, censored: false },
          { text: 'hazır.', start: 12.95, end: 13.6, censored: false },
        ]
      : [
          { text: 'ClipCut', start: 0.3, end: 0.95, censored: false },
          { text: 'AI', start: 0.95, end: 1.35, censored: false },
          { text: 'brings', start: 1.35, end: 1.6, censored: false },
          { text: 'smart', start: 1.6, end: 2.35, censored: false },
          { text: 'editing', start: 2.4, end: 2.8, censored: false },
          { text: 'into', start: 2.8, end: 3.05, censored: false },
          { text: 'one', start: 3.05, end: 3.35, censored: false },
          { text: 'studio.', start: 3.35, end: 3.95, censored: false },
          { text: 'Forget', start: 4.5, end: 5.0, censored: false },
          { text: 'bloated', start: 5.0, end: 5.45, censored: false },
          { text: 'damn', start: 5.45, end: 6.0, censored: true },
          { text: 'video', start: 6.05, end: 6.55, censored: false },
          { text: 'editors!', start: 6.55, end: 7.4, censored: false },
          { text: 'Vertical', start: 8.2, end: 8.75, censored: false },
          { text: 'crop,', start: 8.75, end: 9.2, censored: false },
          { text: 'beat', start: 9.25, end: 9.65, censored: false },
          { text: 'cuts,', start: 9.65, end: 10.15, censored: false },
          { text: 'and', start: 10.15, end: 10.45, censored: false },
          { text: 'local', start: 10.45, end: 10.95, censored: false },
          { text: 'WebGPU', start: 10.95, end: 11.65, censored: false },
          { text: 'MP4', start: 11.65, end: 12.15, censored: false },
          { text: 'export', start: 12.15, end: 12.75, censored: false },
          { text: 'ready.', start: 12.75, end: 13.5, censored: false },
        ];

  return items.map((item, idx) => ({
    id: `w_demo_${idx}`,
    text: item.text,
    startTime: item.start,
    endTime: item.end,
    censored: item.censored,
  }));
}

export function parseLocalMagicPrompt(
  prompt: string,
  lang: Language,
  playhead: number
): { summary: string; actions: MagicAction[] } {
  const p = prompt.toLocaleLowerCase('tr-TR').replace(/\u0307/g, '');
  const actions: MagicAction[] = [];

  const assemblyOptions = parseAssemblyOptions(prompt);
  const isMatchHighlightIntent = isMatchHighlightRequest(prompt);

  const topicShortVideoIntent = !isMatchHighlightIntent
    ? extractTopicFromShortVideoPrompt(prompt)
    : null;

  const isGeneralSummaryOrMontageIntent =
    !isMatchHighlightIntent &&
    !topicShortVideoIntent &&
    detectThemeTemplate(prompt) !== null &&
    /(hazırla|hazirla|çıkar|cikar|oluştur|olustur|yap|kes|kurgu|create|make|build|generate|video|edit|özet|ozet|fragman|trailer|teaser)/.test(p);

  if (topicShortVideoIntent) {
    actions.push({
      type: 'cut_by_transcript',
      query: topicShortVideoIntent.topic,
      keep: true,
      paddingSec: 0.2,
    });
    if (/(9:16|dikey|reels|shorts|tiktok)/.test(p)) {
      actions.push({ type: 'set_aspect_ratio', aspectRatio: '9:16', fitMode: 'fill' });
    }
    return {
      summary:
        lang === 'tr'
          ? `"${topicShortVideoIntent.topic}" ile ilgili cümleler taranıyor ve kelimeleri bölmeden kısa video oluşturuluyor...`
          : `Finding complete sentences about "${topicShortVideoIntent.topic}" for a clean short video...`,
      actions,
    };
  }

  if (isMatchHighlightIntent) {
    actions.push({
      type: 'assemble_match_highlights',
      templateId: 'match_highlights',
      pacing: 'balanced',
      includeReplays: true,
      includeTitleCards: true,
      ...assemblyOptions,
      prompt,
    });
  } else if (isGeneralSummaryOrMontageIntent) {
    actions.push({
      type: 'assemble_auto_edit',
      templateId: detectThemeTemplate(prompt) ?? 'video_summary',
      pacing: 'balanced',
      includeTitleCards: true,
      ...assemblyOptions,
      includeReplays: false,
      prompt,
    });
  }

  // An assembled cut brings its own colour, titles and transitions; only looks the user names go on top.
  const assembled = isMatchHighlightIntent || isGeneralSummaryOrMontageIntent;
  const has = (source: string) => new RegExp(`(?<!\\p{L})(?:${source})(?!\\p{L})`, 'u').test(p);
  const wantsChapters = has('bölüm|chapters?') && has('oluştur|ekle|çıkar|hazırla|generate|create|add');
  const wantsShortsMacro =
    !assembled &&
    has('shorts|reels|tiktok') &&
    /(dönüştür|çevir|format|convert)/.test(p) &&
    /(yüz takib|face.?track|konuşmacı)/.test(p);

  // Built-in Studio Media Tools: Transcription, Subtitle Generation, Translation, Speakers, Viral Scan
  const detectLang = (): 'tr' | 'en' | 'de' | 'fr' | 'es' | 'ar' | 'ru' | 'ja' | 'ko' | 'zh' | 'pt' | 'it' | undefined => {
    if (/(türkçe|turkce|\btr\b|turkish)/.test(p)) return 'tr';
    if (/(ingilizce|\ben\b|english)/.test(p)) return 'en';
    if (/(almanca|\bde\b|german)/.test(p)) return 'de';
    if (/(fransızca|fransizca|\bfr\b|french)/.test(p)) return 'fr';
    if (/(ispanyolca|\bes\b|spanish)/.test(p)) return 'es';
    if (/(arapça|arapca|\bar\b|arabic)/.test(p)) return 'ar';
    if (/(rusça|rusca|\bru\b|russian)/.test(p)) return 'ru';
    if (/(japonca|\bja\b|japanese)/.test(p)) return 'ja';
    if (/(korece|\bko\b|korean)/.test(p)) return 'ko';
    if (/(çince|cince|\bzh\b|chinese)/.test(p)) return 'zh';
    if (/(portekizce|\bpt\b|portuguese)/.test(p)) return 'pt';
    if (/(italyanca|\bit\b|italian)/.test(p)) return 'it';
    return undefined;
  };
  const requestedLang = detectLang();
  const wantsTranscribe =
    asksForNewTranscript(prompt) ||
    (/(altyazı|altyazi|alyazı|alyazi|subtitle|caption)/.test(p) &&
      /(oluştur|olustur|çıkar|cikar|üret|uret|hazırla|hazirla|ekle|yap|create|generate|extract|auto[- ]?(?:caption|subtitle))/.test(p) &&
      !/(stil|style|renk|color|font|yazı tipi|büyüt|küçült|konum|position|gizle|kapat|hide|kutu|sarı)/.test(p));
  const wantsTranslate =
    /(çevir|cevir|tercüme|tercume|translate|çift altyazı|cift altyazi|dual subtitle)/.test(p) &&
    /(altyazı|altyazi|alyazı|alyazi|transkript|transkip|subtitle|caption|türkçe|turkce|ingilizce|almanca|fransızca|ispanyolca|arapça|rusça|\btr\b|\ben\b|\bde\b|english|turkish)/.test(p);

  if (wantsTranscribe) {
    actions.push({
      type: 'transcribe_media',
      transcriptionLang: requestedLang ?? 'auto',
      showCaptions: true,
    });
  }
  if (wantsTranslate) {
    actions.push({
      type: 'translate_captions',
      targetLang: requestedLang ?? (lang === 'tr' ? 'tr' : 'en'),
      displayMode: /(çift|cift|dual)/.test(p) ? 'dual' : 'translation',
    });
  }
  if (/(altyazı.*gizle|altyazı.*kapat|hide caption|hide subtitle)/.test(p)) {
    actions.push({ type: 'toggle_captions', showCaptions: false });
  } else if (/(altyazı.*göster|altyazı.*aç|show caption|show subtitle)/.test(p)) {
    actions.push({ type: 'toggle_captions', showCaptions: true });
  }
  if (/(konuşmacı|konusmaci|speaker).*(ayır|ayir|bul|tespit|diariz)/.test(p)) {
    actions.push({ type: 'detect_speakers' });
  }
  if (/(viral|shorts|reels).*(tara|bul|çıkar|cikar|scan|find|analiz)/.test(p)) {
    actions.push({ type: 'scan_viral_clips' });
  }

  if (wantsShortsMacro) {
    actions.push({ type: 'convert_to_shorts', includeCaptions: true, startFaceTracking: true });
  }
  if (wantsChapters) {
    actions.push({ type: 'generate_chapters' });
  }
  if (/(dolgu kelime|filler word)/.test(p) && /(temizle|sil|kes|çıkar|kaldır|remove|clean|cut)/.test(p)) {
    actions.push({ type: 'remove_filler_words', ripple: true });
  }
  if (/(auto.?duck|ducking|konuşma varken.*müzi)/.test(p)) {
    actions.push({ type: 'auto_duck_music', duckLevel: 0.22 });
  }
  if (/(stüdyo netli|sesini?.*(?:netleştir|güçlendir)|enhance.*(?:speech|speaker|vocal|voice))/.test(p)) {
    actions.push({ type: 'enhance_speech', enabled: true, enhancePreset: 'studio' });
  }
  if (/punch.?in/.test(p)) {
    const range = p.match(/(\d+(?:[.,]\d+)?)\s*(?:\.|s|sn|saniye)?\s*(?:ile|to|-)\s*(\d+(?:[.,]\d+)?)/);
    const pct = p.match(/%\s*(\d{3})|(\d{3})\s*%/);
    actions.push({
      type: 'add_zoom_punch',
      zoomStyle: 'punch_in',
      ...(range ? { startTime: parseFloat(range[1].replace(',', '.')), endTime: parseFloat(range[2].replace(',', '.')) } : {}),
      ...(pct ? { targetScale: Number(pct[1] ?? pct[2]) / 100 } : {}),
    });
  }
  const wantsLowerThird = /(lower.?third|alt band)/.test(p) && has('ekle|koy|add|insert');
  if (wantsLowerThird) {
    const [name, role] = (prompt.match(/["“]([^"”]+)["”]/)?.[1] ?? '').split(/\s+[—–-]\s+/);
    actions.push({
      type: 'add_lower_third',
      name: name?.trim() || (lang === 'tr' ? 'Konuşmacı Adı' : 'Speaker Name'),
      ...(role ? { role: role.trim() } : {}),
      ...(assemblyOptions.targetDurationSec ? { durationSec: assemblyOptions.targetDurationSec } : {}),
      timeSec: playhead,
    });
  }

  // Timeline Fit / Zoom commands
  if (/(timeline.*sığdır|zaman.*sığdır|ekrana sığdır|fit timeline|zoom fit|tüm videoyu göster)/.test(p)) {
    actions.push({ type: 'zoom_timeline', zoomMode: 'fit' });
  } else if (/(timeline.*yakınlaştır|zoom in)/.test(p)) {
    actions.push({ type: 'zoom_timeline', zoomMode: 'in' });
  } else if (/(timeline.*uzaklaştır|zoom out)/.test(p)) {
    actions.push({ type: 'zoom_timeline', zoomMode: 'out' });
  }

  // Video Effects (rendered on FX Overlay Lane)
  if (/(vhs|retro kaset)/.test(p)) {
    actions.push({ type: 'set_video_effect', effectId: 'vhs_retro', effectIntensity: 0.78 });
  } else if (/(glitch|rgb bozulma)/.test(p)) {
    actions.push({ type: 'set_video_effect', effectId: 'rgb_glitch', effectIntensity: 0.75 });
  } else if (/(sinema barı|letterbox|sinemaskop|cinema bars)/.test(p)) {
    actions.push({ type: 'set_video_effect', effectId: 'cinema_bars', effectIntensity: 0.85 });
  } else if (/(dreamy|rüya|glow|parlama)/.test(p)) {
    actions.push({ type: 'set_video_effect', effectId: 'dreamy_glow', effectIntensity: 0.7 });
  } else if (/(ışık sızıntısı|light leak|film gren|film grain)/.test(p)) {
    actions.push({ type: 'set_video_effect', effectId: 'light_leak', effectIntensity: 0.65 });
  } else if (/(vinyet odak|vignette focus)/.test(p)) {
    actions.push({ type: 'set_video_effect', effectId: 'vignette_focus', effectIntensity: 0.75 });
  } else if (/(sarsıntı|shake efekt)/.test(p)) {
    actions.push({ type: 'set_video_effect', effectId: 'shake', effectIntensity: 0.7 });
  } else if (/(efekti kaldır|efektleri temizle|clear effect|remove effect)/.test(p)) {
    actions.push({ type: 'clear_effect' });
  } else if (/(geçişleri kaldır|geçişi sil|clear transition|remove transition)/.test(p)) {
    actions.push({ type: 'clear_transitions', edge: 'both' });
  }

  if (/(geri al|\bundo\b)/.test(p)) {
    actions.push({ type: 'undo' });
  } else if (/(yinele|\bredo\b)/.test(p)) {
    actions.push({ type: 'redo' });
  }

  if (p.includes('kodachrome')) {
    actions.push({ type: 'set_lut', lut: 'kodachrome' });
    actions.push({ type: 'set_color', temperature: 16, contrast: 12, vignette: 24 });
  } else if (has('teal|turuncu|orange')) {
    actions.push({ type: 'set_lut', lut: 'teal_orange' });
  } else if (has('siyah beyaz|noir|monochrome|b&w')) {
    actions.push({ type: 'set_lut', lut: 'noir' });
  } else if (!assembled && has('sıcak|warm|sinematik|cinematic')) {
    actions.push({ type: 'set_lut', lut: 'kodachrome' });
    actions.push({ type: 'set_color', temperature: 16, contrast: 12, vignette: 24 });
  } else if (!assembled && has('matte|mat|film (?:görünümü|tonu|rengi|look)')) {
    actions.push({ type: 'set_lut', lut: 'matte_film' });
  }
  if (!assembled && /(doygunlu\S* artır|(?:increase|boost) saturation)/.test(p)) {
    actions.push({ type: 'set_color', saturation: 18 });
  }

  const speedMatch = p.match(/(\d+(?:[.,]\d+)?)\s*x/);
  if (speedMatch) {
    const spd = Math.max(0.25, Math.min(4, parseFloat(speedMatch[1].replace(',', '.'))));
    actions.push({ type: 'set_speed', speed: spd });
  } else if (!assembled && has('yavaşlat|slow(?: down| motion)?')) {
    actions.push({ type: 'set_speed', speed: 0.6, speedRamp: 'bullet_dip' });
  } else if (!assembled && has('hızlandır|faster|speed up')) {
    actions.push({ type: 'set_speed', speed: 1.5, speedRamp: 'ease_in_out' });
  }

  if (wantsShortsMacro) {
    // convert_to_shorts sets the frame itself.
  } else if (p.includes('9:16') || p.includes('dikey') || p.includes('reels') || p.includes('shorts') || p.includes('tiktok')) {
    actions.push({ type: 'set_aspect_ratio', aspectRatio: '9:16', fitMode: p.includes('sığdır') || p.includes('fit') ? 'fit' : 'fill' });
  } else if (p.includes('4:5') || p.includes('portre') || p.includes('portrait')) {
    actions.push({ type: 'set_aspect_ratio', aspectRatio: '4:5', fitMode: 'fill' });
  } else if (p.includes('1:1') || p.includes('kare') || p.includes('square')) {
    actions.push({ type: 'set_aspect_ratio', aspectRatio: '1:1', fitMode: 'fill' });
  } else if (p.includes('16:9') || p.includes('yatay') || (p.includes('youtube') && !wantsChapters)) {
    actions.push({ type: 'set_aspect_ratio', aspectRatio: '16:9' });
  }

  if (/riti?m/.test(p) || p.includes('beat')) {
    actions.push({ type: 'cut_to_beat' });
  }
  if (has('ters|tersten|reverse')) {
    actions.push({ type: 'reverse_clip' });
  }
  if (p.includes('dondur') || p.includes('freeze')) {
    actions.push({ type: 'freeze_frame', timeSec: playhead });
  }
  if (p.includes('sesi ayır') || p.includes('detach')) {
    actions.push({ type: 'detach_audio' });
  }
  if (p.includes('dengele') || p.includes('balance')) {
    actions.push({ type: 'auto_balance_audio' });
  }
  if (!wantsChapters && (p.includes('işaret') || p.includes('marker'))) {
    actions.push({ type: 'add_marker', timeSec: playhead, label: 'Magic Marker' });
  }
  if (!assembled && has('başlık|başlığı|title|metin ekle')) {
    actions.push({ type: 'add_text_layer', textContent: lang === 'tr' ? 'Yeni Başlık' : 'New Title' });
  }

  if (!assembled) {
    // "Crossfade" is a dissolve, and "siyah beyaz" is a colour, not a fade to black.
    if (/(cross.?fade|çapraz|erime|dissolve)/.test(p)) {
      actions.push(
        /(klipler|tüm|hepsi|all|transitions)/.test(p)
          ? { type: 'apply_transition_all', transition: 'cross_dissolve', durationSec: 0.45, trackId: 'V1' }
          : { type: 'add_transition', transitionIn: 'cross_dissolve', transitionOut: 'cross_dissolve' }
      );
    } else if (has('dip|siyaha|fade')) {
      actions.push({ type: 'add_transition', transitionIn: 'dip_black', transitionOut: 'dip_black', fadeInSec: 0.6, fadeOutSec: 0.6 });
    } else if (!/(geçişleri kaldır|geçişi sil|clear transition|remove transition)/.test(p) && has('geçiş|geçişi|transition')) {
      actions.push({ type: 'add_transition', transitionIn: 'cross_dissolve', transitionOut: 'cross_dissolve' });
    }
  }

  if (
    !isMatchHighlightIntent &&
    !isGeneralSummaryOrMontageIntent &&
    actions.length === 0 &&
    has('böl|kes|split|cut')
  ) {
    if (!/riti?m/.test(p) && !p.includes('beat') && !p.includes('jump')) {
      const timeMatch = p.match(/(\d+(?:[.,]\d+)?)\s*(?:sn|saniye|sec|s\b)/);
      const splitTime = timeMatch ? parseFloat(timeMatch[1].replace(',', '.')) : playhead;
      actions.push({ type: 'split_clip', timeSec: splitTime });
    }
  }

  if (p.includes('bip') || p.includes('sansür') || p.includes('küfür') || p.includes('bleep') || p.includes('censor')) {
    const mode: CensorMode = p.includes('bant') || p.includes('bar')
      ? 'bar'
      : p.includes('yıldız') || p.includes('star')
        ? 'stars'
        : p.includes('gizle') || p.includes('hidden')
          ? 'hidden'
          : 'blur';
    actions.push({ type: 'bleep_words', censorMode: mode });
  }

  if (p.includes('altyazı') || has('captions?') || p.includes('sarı') || p.includes('kalın') || p.includes('kutu')) {
    actions.push({
      type: 'set_caption_style',
      preset: p.includes('kutu') || p.includes('box') ? 'box' : p.includes('daktilo') ? 'typewriter' : 'karaoke',
      fontWeight: p.includes('kalın') || p.includes('bold') ? 800 : 700,
      activeColor: p.includes('sarı') || p.includes('yellow') ? '#FACC15' : p.includes('mavi') ? '#3B82F6' : '#E5A93C',
    });
  }

  if (p.includes('sessiz') || p.includes('silence') || p.includes('jump cut')) {
    actions.push({ type: 'jump_cut_silences', thresholdDb: -32 });
  }

  if (actions.length === 0) {
    return {
      summary:
        lang === 'tr'
          ? 'Yerel ayrıştırıcı eşleşen bir aksiyon bulamadı; maç özeti hazırla, fragman yap, 9:16, renk, ritme göre kes, jump cut, ters çevir veya bip komutlarını deneyin.'
          : 'Local parser found no matching command; try match highlight summary, trailer, 9:16, LUT, beat cut, jump cut, reverse, or bleep.',
      actions: [],
    };
  }

  return {
    summary: isMatchHighlightIntent
      ? lang === 'tr'
        ? 'Maç videosu analiz ediliyor ve özet cut kurgusu oluşturuluyor...'
        : 'Analyzing match footage and assembling highlight cut edit...'
      : isGeneralSummaryOrMontageIntent
        ? lang === 'tr'
          ? 'Video analiz ediliyor ve otomatik özet/montaj kurgusu kesiliyor...'
          : 'Analyzing footage and assembling automatic summary cut edit...'
        : lang === 'tr'
          ? `Yerel Magic motoru ${actions.length} zaman çizelgesi aksiyonunu anında uyguladı.`
          : `Local Magic engine applied ${actions.length} timeline action(s) immediately.`,
    actions,
  };
}
