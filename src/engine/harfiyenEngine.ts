import { CaptionWord, CensorMode, Language, MagicAction, SpeakerProfile } from '../types/studio';

// Curated Turkish & English profanity / sensitive dictionary for Harfiyen auto-bleep
const PROFANITY_LIST = new Set([
  'amk',
  'aq',
  'siktir',
  'sik',
  'lanet',
  'bok',
  'boktan',
  'salak',
  'aptal',
  'gerizekalı',
  'gerizekali',
  'saçmalık',
  'zırva',
  'oha',
  'yuh',
  'damn',
  'shit',
  'fuck',
  'fucking',
  'crap',
  'hell',
  'bullshit',
  'idiot',
  'stupid',
  'bitch',
  'asshole',
]);

export function normalizeWordToken(word: string): string {
  return word
    .toLocaleLowerCase('tr-TR')
    .replace(/[.,!?;:"'()[\]{}…—–-]/g, '')
    .trim();
}

export function isProfaneWord(word: string, customProfanity: string[] = []): boolean {
  const clean = normalizeWordToken(word);
  if (!clean) return false;
  if (PROFANITY_LIST.has(clean)) return true;
  for (const custom of customProfanity) {
    const normCustom = normalizeWordToken(custom);
    if (normCustom && (clean === normCustom || (normCustom.length >= 3 && clean.startsWith(normCustom)))) {
      return true;
    }
  }
  for (const bad of PROFANITY_LIST) {
    if (bad.length >= 4 && clean.startsWith(bad)) {
      return true;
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
  const mins = Math.floor(clamped / 60);
  const secs = Math.floor(clamped % 60);
  const frames = Math.floor((clamped - Math.floor(clamped)) * fps);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}:${String(frames).padStart(2, '0')}`;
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

export function exportToSRT(
  words: CaptionWord[],
  wordsPerLine: number,
  censorMode: CensorMode,
  speakers: SpeakerProfile[] = []
): string {
  const activeWords = words.filter((w) => !w.cut);
  const speakerMap = new Map(speakers.map((s) => [s.id, s.name]));
  const lines = groupWordsIntoLines(activeWords, wordsPerLine);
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
  wordsPerLine: number,
  censorMode: CensorMode,
  speakers: SpeakerProfile[] = []
): string {
  const activeWords = words.filter((w) => !w.cut);
  const speakerMap = new Map(speakers.map((s) => [s.id, s.name]));
  const lines = groupWordsIntoLines(activeWords, wordsPerLine);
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

/**
 * Browser-native Speaker Diarization (Acoustic Spectral-Centroid + Pitch-Energy Clustering).
 * Segments transcript into utterances, extracts voice timbre features from PCM audio (if available),
 * and clusters into k speakers ("Konuşmacı 1", "Konuşmacı 2", ...).
 */
export async function diarizeCaptionsFromAudio(
  words: CaptionWord[],
  audioBlob: Blob | null,
  requestedSpeakers: number, // 0 = auto (2)
  lang: Language
): Promise<{ words: CaptionWord[]; speakers: SpeakerProfile[] }> {
  const palette = ['#E5A93C', '#2FB37E', '#38BDF8', '#A78BFA', '#F472B6', '#FB923C'];
  const k = Math.max(2, Math.min(6, requestedSpeakers > 0 ? requestedSpeakers : 2));
  const speakers: SpeakerProfile[] = Array.from({ length: k }, (_, idx) => ({
    id: `spk_${idx + 1}`,
    name: lang === 'tr' ? `Konuşmacı ${idx + 1}` : `Speaker ${idx + 1}`,
    color: palette[idx % palette.length],
  }));

  const sorted = [...words].sort((a, b) => a.startTime - b.startTime);
  if (sorted.length === 0) return { words, speakers };

  // Group into utterance phrases separated by >0.55s pause or sentence punctuation
  const phrases: CaptionWord[][] = [];
  let cur: CaptionWord[] = [];
  for (const w of sorted) {
    const prev = cur[cur.length - 1];
    if (
      cur.length > 0 &&
      (w.startTime - prev.endTime > 0.55 || /[.!?]$/.test(prev.text.trim()) || cur.length >= 10)
    ) {
      phrases.push(cur);
      cur = [];
    }
    cur.push(w);
  }
  if (cur.length > 0) phrases.push(cur);

  // Extract lightweight acoustic voice fingerprint [zeroCrossingRate, rms, lowMidRatio] per phrase
  let features: Array<[number, number, number]> | null = null;
  if (audioBlob) {
    try {
      const ab = await audioBlob.arrayBuffer();
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      const decoded = await ctx.decodeAudioData(ab.slice(0));
      const ch = decoded.getChannelData(0);
      const sr = decoded.sampleRate;
      features = phrases.map((ph) => {
        const sIdx = Math.max(0, Math.floor(ph[0].startTime * sr));
        const eIdx = Math.min(ch.length, Math.max(sIdx + 512, Math.floor(ph[ph.length - 1].endTime * sr)));
        let zcr = 0;
        let sumSq = 0;
        let diffSq = 0;
        const step = Math.max(1, Math.floor((eIdx - sIdx) / 4096));
        let count = 0;
        for (let n = sIdx + step; n < eIdx; n += step) {
          const v = ch[n];
          const prevV = ch[n - step];
          if ((v >= 0 && prevV < 0) || (v < 0 && prevV >= 0)) zcr++;
          sumSq += v * v;
          const d = v - prevV;
          diffSq += d * d;
          count++;
        }
        const rms = Math.sqrt(sumSq / Math.max(1, count));
        const zcrRate = zcr / Math.max(1, count);
        const brightness = Math.sqrt(diffSq / Math.max(1, count)) / Math.max(0.0001, rms);
        return [zcrRate, rms, brightness];
      });
      await ctx.close();
    } catch {
      features = null;
    }
  }

  const phraseSpeakerIds: string[] = [];
  if (features && features.length >= k) {
    // Normalize features & run deterministic 12-iteration k-means
    const dims = 3;
    const means = [0, 0, 0];
    const stds = [0, 0, 0];
    for (const f of features) {
      for (let d = 0; d < dims; d++) means[d] += f[d];
    }
    for (let d = 0; d < dims; d++) means[d] /= features.length;
    for (const f of features) {
      for (let d = 0; d < dims; d++) stds[d] += (f[d] - means[d]) ** 2;
    }
    for (let d = 0; d < dims; d++) stds[d] = Math.sqrt(stds[d] / features.length) || 1;
    const norm = features.map((f) => [
      (f[0] - means[0]) / stds[0],
      (f[1] - means[1]) / stds[1],
      (f[2] - means[2]) / stds[2],
    ]);

    // Seed centroids by sorted brightness/ZCR quantiles
    const ranked = norm
      .map((v, idx) => ({ idx, score: v[0] + v[2] }))
      .sort((a, b) => a.score - b.score);
    const centroids = Array.from({ length: k }, (_, c) => {
      const pick = ranked[Math.min(ranked.length - 1, Math.floor(((c + 0.5) / k) * ranked.length))];
      return [...norm[pick.idx]];
    });

    const assignments = new Array<number>(norm.length).fill(0);
    for (let iter = 0; iter < 12; iter++) {
      for (let p = 0; p < norm.length; p++) {
        let bestC = 0;
        let bestDist = Infinity;
        for (let c = 0; c < k; c++) {
          const dist =
            (norm[p][0] - centroids[c][0]) ** 2 +
            (norm[p][1] - centroids[c][1]) ** 2 * 0.4 +
            (norm[p][2] - centroids[c][2]) ** 2;
          if (dist < bestDist) {
            bestDist = dist;
            bestC = c;
          }
        }
        assignments[p] = bestC;
      }
      for (let c = 0; c < k; c++) {
        const sum = [0, 0, 0];
        let cnt = 0;
        for (let p = 0; p < norm.length; p++) {
          if (assignments[p] === c) {
            sum[0] += norm[p][0];
            sum[1] += norm[p][1];
            sum[2] += norm[p][2];
            cnt++;
          }
        }
        if (cnt > 0) {
          centroids[c] = [sum[0] / cnt, sum[1] / cnt, sum[2] / cnt];
        }
      }
    }
    for (const c of assignments) {
      phraseSpeakerIds.push(speakers[c].id);
    }
  } else {
    // Fallback: alternate speaker on longer pauses (>0.9s)
    let spkIdx = 0;
    for (let p = 0; p < phrases.length; p++) {
      if (p > 0) {
        const gap = phrases[p][0].startTime - phrases[p - 1][phrases[p - 1].length - 1].endTime;
        if (gap > 0.85) spkIdx = (spkIdx + 1) % k;
      }
      phraseSpeakerIds.push(speakers[spkIdx].id);
    }
  }

  const wordSpeakerMap = new Map<string, string>();
  phrases.forEach((ph, idx) => {
    const spkId = phraseSpeakerIds[idx] ?? speakers[0].id;
    for (const w of ph) wordSpeakerMap.set(w.id, spkId);
  });

  const updated = words.map((w) => ({
    ...w,
    speakerId: wordSpeakerMap.get(w.id) ?? speakers[0].id,
  }));

  return { words: updated, speakers };
}

export async function extractWaveformPeaks(
  fileOrBlob: Blob,
  samples = 96
): Promise<{ peaks: number[]; duration: number; audioBuffer: AudioBuffer | null }> {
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
          { text: 'Editroom', start: 0.3, end: 0.95, censored: false },
          { text: 'PC', start: 0.95, end: 1.35, censored: false },
          { text: 've', start: 1.35, end: 1.6, censored: false },
          { text: 'Harfiyen', start: 1.6, end: 2.35, censored: false },
          { text: 'artık', start: 2.4, end: 2.85, censored: false },
          { text: 'tek', start: 2.85, end: 3.15, censored: false },
          { text: 'stüdyoda.', start: 3.15, end: 3.95, censored: false },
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
          { text: 'Editroom', start: 0.3, end: 0.95, censored: false },
          { text: 'PC', start: 0.95, end: 1.35, censored: false },
          { text: 'and', start: 1.35, end: 1.6, censored: false },
          { text: 'Harfiyen', start: 1.6, end: 2.35, censored: false },
          { text: 'now', start: 2.4, end: 2.8, censored: false },
          { text: 'in', start: 2.8, end: 3.05, censored: false },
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
  const p = prompt.toLocaleLowerCase('tr-TR');
  const actions: MagicAction[] = [];

  if (p.includes('kodachrome') || p.includes('sıcak') || p.includes('warm') || p.includes('sinematik') || p.includes('cinematic')) {
    actions.push({ type: 'set_lut', lut: 'kodachrome' });
    actions.push({ type: 'set_color', temperature: 16, contrast: 12, vignette: 24 });
  } else if (p.includes('teal') || p.includes('turuncu') || p.includes('orange')) {
    actions.push({ type: 'set_lut', lut: 'teal_orange' });
  } else if (p.includes('siyah beyaz') || p.includes('noir') || p.includes('monochrome') || p.includes('b&w')) {
    actions.push({ type: 'set_lut', lut: 'noir' });
  } else if (p.includes('matte') || p.includes('film') || p.includes('mat')) {
    actions.push({ type: 'set_lut', lut: 'matte_film' });
  }

  const speedMatch = p.match(/(\d+(?:[.,]\d+)?)\s*x/);
  if (speedMatch) {
    const spd = Math.max(0.25, Math.min(4, parseFloat(speedMatch[1].replace(',', '.'))));
    actions.push({ type: 'set_speed', speed: spd });
  } else if (p.includes('yavaşlat') || p.includes('slow')) {
    actions.push({ type: 'set_speed', speed: 0.6, speedRamp: 'bullet_dip' });
  } else if (p.includes('hızlandır') || p.includes('fast')) {
    actions.push({ type: 'set_speed', speed: 1.5, speedRamp: 'ease_in_out' });
  }

  if (p.includes('9:16') || p.includes('dikey') || p.includes('reels') || p.includes('shorts') || p.includes('tiktok')) {
    actions.push({ type: 'set_aspect_ratio', aspectRatio: '9:16', fitMode: p.includes('sığdır') || p.includes('fit') ? 'fit' : 'fill' });
  } else if (p.includes('4:5') || p.includes('portre') || p.includes('portrait')) {
    actions.push({ type: 'set_aspect_ratio', aspectRatio: '4:5', fitMode: 'fill' });
  } else if (p.includes('1:1') || p.includes('kare') || p.includes('square')) {
    actions.push({ type: 'set_aspect_ratio', aspectRatio: '1:1', fitMode: 'fill' });
  } else if (p.includes('16:9') || p.includes('yatay') || p.includes('youtube')) {
    actions.push({ type: 'set_aspect_ratio', aspectRatio: '16:9' });
  }

  if (p.includes('ritim') || p.includes('beat')) {
    actions.push({ type: 'cut_to_beat' });
  }
  if (p.includes('ters') || p.includes('reverse')) {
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
  if (p.includes('işaret') || p.includes('marker')) {
    actions.push({ type: 'add_marker', timeSec: playhead, label: 'Magic Marker' });
  }
  if (p.includes('başlık') || p.includes('title') || p.includes('metin ekle')) {
    actions.push({ type: 'add_text_layer', textContent: lang === 'tr' ? 'Yeni Başlık' : 'New Title' });
  }

  if (p.includes('dip') || p.includes('siyah') || p.includes('fade')) {
    actions.push({ type: 'add_transition', transitionIn: 'dip_black', transitionOut: 'dip_black', fadeInSec: 0.6, fadeOutSec: 0.6 });
  } else if (p.includes('erime') || p.includes('dissolve') || p.includes('geçiş')) {
    actions.push({ type: 'add_transition', transitionIn: 'cross_dissolve', transitionOut: 'cross_dissolve' });
  }

  if (p.includes('böl') || p.includes('kes') || p.includes('split') || p.includes('cut')) {
    if (!p.includes('ritim') && !p.includes('beat') && !p.includes('jump')) {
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

  if (p.includes('altyazı') || p.includes('caption') || p.includes('sarı') || p.includes('kalın') || p.includes('kutu')) {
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
          ? 'Yerel ayrıştırıcı eşleşen bir aksiyon bulamadı; renk, 9:16, ritme göre kes, jump cut, ters çevir, dondur veya bip anahtar kelimelerini deneyin ya da Gemini AI modunu kullanın.'
          : 'Local parser found no matching command; try LUT, 9:16, beat cut, jump cut, reverse, freeze, or bleep, or run with Gemini AI.',
      actions: [],
    };
  }

  return {
    summary:
      lang === 'tr'
        ? `Yerel Magic motoru ${actions.length} zaman çizelgesi aksiyonunu anında uyguladı.`
        : `Local Magic engine applied ${actions.length} timeline action(s) immediately.`,
    actions,
  };
}
