import {
  CaptionWord,
  DEFAULT_COLOR_GRADE,
  DEFAULT_TRANSFORM,
  Language,
  MediaAsset,
  ProjectState,
  TimelineClip,
  TimelineMarker,
  VerticalLayoutPreset,
  ViralClipCandidate,
  ViralMixMode,
} from '../types/studio';
import { HARFIYEN_CAPTION_THEMES } from './trailerTemplateEngine';
import { DEFAULT_VIRAL_CAPTION_THEME_ID } from './verticalCaptionThemes';
import { snapClipBoundaries } from './boundarySnapper';

/**
 * Standalone Coherence Red-Flag Detector (adapted from claude-shorts `scoring-rubric.md`).
 * Penalizes clips that open with prior-context references or end mid-thought.
 */
const CONTEXT_RED_FLAG_PATTERNS: Array<{ re: RegExp; labelTr: string; labelEn: string; penalty: number }> = [
  {
    re: /\b(as i mentioned|like i said earlier|going back to what|as we discussed|in the previous part)\b/i,
    labelTr: 'Önceki bağlama atıf var',
    labelEn: 'References prior context',
    penalty: 18,
  },
  {
    re: /\b(az önce dediğim|daha önce bahsettiğim|demin söylediğim|bir önceki bölüm|yukarıda anlattığım|kaldığımız yerden)\b/i,
    labelTr: 'Önceki bağlama atıf var',
    labelEn: 'References prior Turkish context',
    penalty: 18,
  },
  {
    re: /^(so anyway|anyways|and then he said|peki o zaman|neyse işte|işte o yüzden)\b/i,
    labelTr: 'Zayıf veya bağlam bağımlı açılış',
    labelEn: 'Weak / context-dependent opener',
    penalty: 12,
  },
];

export function detectStandaloneRedFlags(
  transcriptExcerpt: string,
  lang: Language = 'tr'
): { penalty: number; flags: string[] } {
  const clean = transcriptExcerpt.trim();
  if (!clean) return { penalty: 0, flags: [] };
  const flags: string[] = [];
  let penalty = 0;

  for (const rule of CONTEXT_RED_FLAG_PATTERNS) {
    if (rule.re.test(clean)) {
      penalty += rule.penalty;
      flags.push(lang === 'tr' ? rule.labelTr : rule.labelEn);
    }
  }
  // Penalize abrupt mid-thought endings that lack terminal punctuation on long excerpts
  if (clean.split(/\s+/).length >= 10 && !/[.!?…]["'”’)\]]*$/.test(clean)) {
    penalty += 8;
    flags.push(lang === 'tr' ? 'Cümle sonu noktalama eksik' : 'Incomplete ending punctuation');
  }
  return { penalty: Math.min(35, penalty), flags };
}

/**
 * Generate a complementary 2-line Hook overlay (first 3.5s) that frames curiosity
 * without repeating the opening spoken sentence verbatim (adapted from claude-shorts HookOverlay).
 */
export function buildComplementaryHookLines(
  title: string,
  transcriptExcerpt: string,
  lang: Language = 'tr'
): { hookLine1: string; hookLine2: string } {
  const cleanTitle = title.replace(/#\d+/g, '').trim();
  const words = transcriptExcerpt.trim().split(/\s+/).filter(Boolean);
  const opening4 = words.slice(0, 4).join(' ').toLowerCase();
  const titleStartsSame =
    opening4.length > 6 && cleanTitle.toLowerCase().startsWith(opening4.slice(0, 12));

  const hookLine1 =
    cleanTitle.length >= 8 && !titleStartsSame
      ? cleanTitle.slice(0, 42)
      : lang === 'tr'
      ? 'Çoğu Kişinin Kaçırdığı Kritik Nokta'
      : 'The Key Insight Most People Miss';

  const hasNumber = /\b\d+\b/.test(transcriptExcerpt);
  const hookLine2 = hasNumber
    ? lang === 'tr'
      ? 'Rakamlarla adım adım özet'
      : 'Step-by-step breakdown in seconds'
    : lang === 'tr'
    ? 'Sonuna kadar izle'
    : 'Watch the full takeaway';

  return { hookLine1, hookLine2 };
}

export interface ViralPreferenceWeights {
  loudnessW: number;
  raisedVoiceW: number;
  contrastW: number;
  dialogueW: number;
  ratingsCount: number;
}

interface StoredViralRating {
  id: string;
  rating: number; // 1..5
  audioEnergy: number;
  raisedVoice: number;
  dialogue: number;
  ts: number;
}

const PREF_STORAGE_KEY = 'clipcut_viral_ratings_v1';

const DEFAULT_WEIGHTS: Record<ViralMixMode, ViralPreferenceWeights> = {
  balanced: { loudnessW: 0.34, raisedVoiceW: 0.28, contrastW: 0.14, dialogueW: 0.24, ratingsCount: 0 },
  action: { loudnessW: 0.48, raisedVoiceW: 0.32, contrastW: 0.14, dialogueW: 0.06, ratingsCount: 0 },
  dialogue: { loudnessW: 0.16, raisedVoiceW: 0.22, contrastW: 0.10, dialogueW: 0.52, ratingsCount: 0 },
};

const EMOTION_KEYWORDS_RE =
  /\b(gol|penalt[ıi]|kırmızı|inanılmaz|şok|efsane|dikkat|sır|hata|asla|sakın|gerçek|nasıl|neden|bomba|skandal|müthiş|harika|oh my god|insane|crazy|unbelievable|wait|secret|never|shocking|goal|penalty|what|no way|stop|listen|truth)\b/gi;

export function loadViralRatings(): StoredViralRating[] {
  try {
    const raw = localStorage.getItem(PREF_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveViralClipRating(clip: ViralClipCandidate, rating: number): ViralPreferenceWeights {
  const clamped = Math.max(1, Math.min(5, Math.round(rating)));
  const existing = loadViralRatings().filter((r) => r.id !== clip.id);
  existing.push({
    id: clip.id,
    rating: clamped,
    audioEnergy: clip.audioEnergyScore,
    raisedVoice: clip.raisedVoiceScore,
    dialogue: clip.dialogueScore,
    ts: Date.now(),
  });
  const trimmed = existing.slice(-120);
  try {
    localStorage.setItem(PREF_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // ignore quota errors
  }
  return getCalibratedWeights('balanced');
}

/**
 * Lightweight local preference ranker (inspired by NeonClipping's learn.py):
 * Once the user rates >= 5 clips (1-5 stars), tilts loudness / raised-voice / dialogue weights
 * toward the features that correlate with 4-5 star ratings.
 */
export function getCalibratedWeights(mixMode: ViralMixMode): ViralPreferenceWeights {
  const base = { ...DEFAULT_WEIGHTS[mixMode] };
  const ratings = loadViralRatings();
  base.ratingsCount = ratings.length;
  if (ratings.length < 5) return base;

  const high = ratings.filter((r) => r.rating >= 4);
  const low = ratings.filter((r) => r.rating <= 2);
  if (high.length === 0 || low.length === 0) return base;

  const avg = (arr: StoredViralRating[], fn: (r: StoredViralRating) => number) =>
    arr.reduce((s, x) => s + fn(x), 0) / arr.length;

  const dAudio = (avg(high, (r) => r.audioEnergy) - avg(low, (r) => r.audioEnergy)) / 100;
  const dVoice = (avg(high, (r) => r.raisedVoice) - avg(low, (r) => r.raisedVoice)) / 100;
  const dDial = (avg(high, (r) => r.dialogue) - avg(low, (r) => r.dialogue)) / 100;

  let lW = Math.max(0.08, base.loudnessW + dAudio * 0.25);
  let vW = Math.max(0.08, base.raisedVoiceW + dVoice * 0.25);
  let dW = Math.max(0.08, base.dialogueW + dDial * 0.25);
  const cW = base.contrastW;
  const sum = lW + vW + dW + cW;
  lW /= sum;
  vW /= sum;
  dW /= sum;

  return {
    loudnessW: lW,
    raisedVoiceW: vW,
    contrastW: cW / sum,
    dialogueW: dW,
    ratingsCount: ratings.length,
  };
}

/**
 * 2nd-order digital biquad bandpass filter centered at 3000 Hz (2-4 kHz raised-voice band)
 * for 16 kHz PCM samples.
 */
function computeRaisedVoiceBandRms(pcm: Float32Array, start: number, len: number): number {
  if (len <= 4) return 0;
  const sr = 16000;
  const fc = 3000;
  const q = 1.25;
  const w0 = (2 * Math.PI * fc) / sr;
  const alpha = Math.sin(w0) / (2 * q);
  const cosW0 = Math.cos(w0);

  const a0 = 1 + alpha;
  const b0 = alpha / a0;
  const b1 = 0;
  const b2 = -alpha / a0;
  const a1 = (-2 * cosW0) / a0;
  const a2 = (1 - alpha) / a0;

  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  let sumSq = 0;
  const end = Math.min(pcm.length, start + len);

  for (let i = start; i < end; i++) {
    const x0 = pcm[i];
    const y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x0;
    y2 = y1;
    y1 = y0;
    sumSq += y0 * y0;
  }
  return Math.sqrt(sumSq / Math.max(1, end - start));
}

function snapRangeToSentenceBoundaries(
  rawStart: number,
  rawEnd: number,
  minDur: number,
  maxDur: number,
  totalDur: number,
  captions: CaptionWord[]
): { startTime: number; endTime: number; transcriptExcerpt: string } {
  const active = captions.filter((w) => !w.cut && w.text.trim().length > 0);
  let start = Math.max(0, rawStart);
  let end = Math.min(totalDur, rawEnd);
  const punchlineGraceSec = 8.0;

  if (active.length > 0) {
    const isSentenceStart = (idx: number): boolean => {
      if (idx === 0) return true;
      const cur = active[idx];
      const prev = active[idx - 1];
      if (cur.startTime - prev.endTime > 0.42) return true;
      if (/[.!?…]$/.test(prev.text.trim())) return true;
      if (cur.speakerId && prev.speakerId && cur.speakerId !== prev.speakerId) return true;
      return false;
    };

    const isSentenceEnd = (idx: number): boolean => {
      if (idx === active.length - 1) return true;
      const cur = active[idx];
      const next = active[idx + 1];
      if (/[.!?…]$/.test(cur.text.trim())) return true;
      if (next.startTime - cur.endTime > 0.48) return true;
      if (cur.speakerId && next.speakerId && cur.speakerId !== next.speakerId) return true;
      return false;
    };

    // Snap start backward up to 9s (or slightly forward up to 3.5s) to catch the setup of a joke/story
    const startCandidates: Array<{ word: CaptionWord; score: number }> = [];
    for (let idx = 0; idx < active.length; idx++) {
      const w = active[idx];
      if (w.startTime < Math.max(0, rawStart - 9.0) || w.startTime > rawStart + 3.5) continue;
      if (!isSentenceStart(idx)) continue;
      // Slightly prefer starting earlier to include setup context rather than cutting into middle of sentence
      const dist = w.startTime <= rawStart ? (rawStart - w.startTime) * 0.75 : (w.startTime - rawStart) * 1.35;
      startCandidates.push({ word: w, score: dist });
    }
    if (startCandidates.length > 0) {
      startCandidates.sort((a, b) => a.score - b.score);
      start = Math.max(0, startCandidates[0].word.startTime - 0.14);
    }

    // Snap end to a complete sentence/punchline ending, allowing up to +8s grace past maxDur so jokes finish cleanly
    const idealEnd = Math.min(totalDur, Math.max(start + minDur, rawEnd));
    const maxEndWithGrace = Math.min(totalDur, start + maxDur + punchlineGraceSec);
    const minEndAllowed = start + Math.max(3.0, minDur * 0.8);

    const endCandidates: Array<{ word: CaptionWord; dist: number; isPunct: boolean; withinMax: boolean }> = [];
    for (let idx = 0; idx < active.length; idx++) {
      const w = active[idx];
      if (w.endTime < minEndAllowed || w.endTime > maxEndWithGrace) continue;
      if (!isSentenceEnd(idx)) continue;
      const isPunct = /[.!?…]$/.test(w.text.trim());
      const withinMax = w.endTime <= start + maxDur;
      // Prefer real punctuation endings and finishing after idealEnd rather than cutting early
      let dist = Math.abs(w.endTime - idealEnd);
      if (isPunct) dist *= 0.75;
      if (w.endTime < idealEnd - 2.0) dist += 2.5;
      if (!withinMax) dist += 1.5;
      endCandidates.push({ word: w, dist, isPunct, withinMax });
    }

    if (endCandidates.length > 0) {
      endCandidates.sort((a, b) => a.dist - b.dist);
      end = Math.min(totalDur, endCandidates[0].word.endTime + 0.24);
    } else {
      // Even if no boundary fell inside [minEndAllowed, maxEndWithGrace], extend to the very next sentence end within 10s
      const nextFinish = active.find(
        (w, idx) => w.endTime >= idealEnd && w.endTime <= Math.min(totalDur, idealEnd + 10.0) && isSentenceEnd(idx)
      );
      if (nextFinish) {
        end = Math.min(totalDur, nextFinish.endTime + 0.24);
      }
    }
  }

  // Enforce safe bounds without chopping a completed sentence inside the punchline grace window
  if (end - start < minDur) {
    end = Math.min(totalDur, start + minDur);
    if (end - start < minDur) {
      start = Math.max(0, end - minDur);
    }
  }
  const hardMaxDur = active.length > 0 ? maxDur + punchlineGraceSec : maxDur;
  if (end - start > hardMaxDur) {
    end = Math.min(totalDur, start + hardMaxDur);
  }

  const excerptWords = active.filter((w) => w.endTime >= start && w.startTime <= end);
  const transcriptExcerpt = excerptWords
    .map((w) => w.text.trim())
    .join(' ')
    .replace(/\s+([.,!?;:])/g, '$1')
    .trim();

  return {
    startTime: Number(start.toFixed(2)),
    endTime: Number(end.toFixed(2)),
    transcriptExcerpt,
  };
}

export interface DetectViralCandidatesParams {
  asset: MediaAsset;
  assetIndex: number;
  captions: CaptionWord[];
  mixMode: ViralMixMode;
  minDurationSec: number;
  maxDurationSec: number;
  maxClips: number;
  defaultLayout: VerticalLayoutPreset;
  lang: Language;
  onProgress?: (pct: number, stage: string) => void;
}

export interface AcousticProfile {
  duration: number;
  hopSec: number;
  frameCount: number;
  loudnessJumpScore: Float32Array;
  raisedVoiceScore: Float32Array;
  contrastScore: Float32Array;
  peakDbDeltaArr: Float32Array;
  maxJump: number;
  maxVoice: number;
  maxContrast: number;
}

/**
 * Decode the asset's audio at 16 kHz and measure, every 0.5 s, the loudness jump
 * against a 2-minute baseline, 2-4 kHz raised-voice energy and quiet-to-loud contrast.
 */
export async function computeAcousticProfile(
  asset: MediaAsset,
  lang: Language,
  onProgress?: (pct: number, stage: string) => void
): Promise<AcousticProfile> {
  onProgress?.(
    12,
    lang === 'tr'
      ? '16kHz ses sinyali çözülüyor (ses zirveleri & 2-4kHz konuşma enerjisi)...'
      : 'Decoding 16kHz audio signal (loudness peaks & 2-4kHz voice energy)...'
  );

  const blob = asset.file;
  if (!blob) {
    throw new Error(
      lang === 'tr'
        ? 'Viral ses analizi için medya dosyası gerekli.'
        : 'Source media file is required for viral audio analysis.'
    );
  }

  // Loaded on demand so the local ASR engine stays out of the initial bundle.
  const { resampleTo16kMonoFloat32 } = await import('./localModelEngine');
  const { pcm, duration: fullDur } = await resampleTo16kMonoFloat32(blob, {
    cacheKey: asset.id,
    fallbackUrl: asset.url,
  });

  const hopSec = 0.5;
  const winSec = 1.5;
  const sr = 16000;
  const hopSamples = Math.floor(hopSec * sr);
  const winSamples = Math.floor(winSec * sr);
  const frameCount = Math.max(1, Math.floor((pcm.length - winSamples) / hopSamples) + 1);

  const rmsArr = new Float32Array(frameCount);
  const voiceBandArr = new Float32Array(frameCount);

  for (let f = 0; f < frameCount; f++) {
    const start = f * hopSamples;
    const end = Math.min(pcm.length, start + winSamples);
    let sumSq = 0;
    for (let i = start; i < end; i++) {
      const s = pcm[i];
      sumSq += s * s;
    }
    rmsArr[f] = Math.sqrt(sumSq / Math.max(1, end - start));
    voiceBandArr[f] = computeRaisedVoiceBandRms(pcm, start, end - start);
  }

  onProgress?.(
    36,
    lang === 'tr'
      ? '2 dakikalık yerel ses tabanı, ani sıçramalar ve diyalog yoğunluğu hesaplanıyor...'
      : 'Scoring 2-minute baseline jumps, raised voice peaks, and dialogue density...'
  );

  // Rolling 2-minute local baseline (NeonClipping fast-mode standard)
  const baselineHalfFrames = Math.round(60 / hopSec);
  const loudnessJumpScore = new Float32Array(frameCount);
  const raisedVoiceScore = new Float32Array(frameCount);
  const contrastScore = new Float32Array(frameCount);
  const peakDbDeltaArr = new Float32Array(frameCount);

  // Prefix sums for O(N) rolling baseline
  const rmsPrefix = new Float64Array(frameCount + 1);
  const voicePrefix = new Float64Array(frameCount + 1);
  for (let f = 0; f < frameCount; f++) {
    rmsPrefix[f + 1] = rmsPrefix[f] + rmsArr[f];
    voicePrefix[f + 1] = voicePrefix[f] + voiceBandArr[f];
  }

  let maxJump = 0.001;
  let maxVoice = 0.001;
  let maxContrast = 0.001;

  for (let f = 0; f < frameCount; f++) {
    const bStart = Math.max(0, f - baselineHalfFrames);
    const bEnd = Math.min(frameCount, f + baselineHalfFrames + 1);
    const bCount = Math.max(1, bEnd - bStart);
    const baseRms = Math.max(0.004, (rmsPrefix[bEnd] - rmsPrefix[bStart]) / bCount);
    const baseVoice = Math.max(0.002, (voicePrefix[bEnd] - voicePrefix[bStart]) / bCount);

    const ratio = rmsArr[f] / baseRms;
    const dbDelta = 20 * Math.log10(Math.max(0.25, ratio));
    peakDbDeltaArr[f] = dbDelta;

    const jump = Math.max(0, ratio - 1.0);
    const voiceRatio = Math.max(0, voiceBandArr[f] / baseVoice - 0.9);

    // Quiet-to-loud contrast vs preceding 2.5 seconds
    const prevStart = Math.max(0, f - 5);
    const prevCount = Math.max(1, f - prevStart);
    const prevRms =
      prevCount > 0 ? Math.max(0.004, (rmsPrefix[f] - rmsPrefix[prevStart]) / prevCount) : baseRms;
    const contrast = Math.max(0, rmsArr[f] / prevRms - 1.15);

    loudnessJumpScore[f] = jump;
    raisedVoiceScore[f] = voiceRatio;
    contrastScore[f] = contrast;
    if (jump > maxJump) maxJump = jump;
    if (voiceRatio > maxVoice) maxVoice = voiceRatio;
    if (contrast > maxContrast) maxContrast = contrast;
  }

  return {
    duration: fullDur,
    hopSec,
    frameCount,
    loudnessJumpScore,
    raisedVoiceScore,
    contrastScore,
    peakDbDeltaArr,
    maxJump,
    maxVoice,
    maxContrast,
  };
}

/** Audio excitement of a time span, 0..1: the mean of the loudest third of its frames. */
export function acousticEnergyIn(profile: AcousticProfile, start: number, end: number): number {
  const f0 = Math.max(0, Math.floor(start / profile.hopSec));
  const f1 = Math.min(profile.frameCount - 1, Math.ceil(end / profile.hopSec));
  if (f1 < f0) return 0;
  const vals: number[] = [];
  for (let f = f0; f <= f1; f++) {
    vals.push(
      0.45 * Math.min(1, profile.loudnessJumpScore[f] / profile.maxJump) +
        0.35 * Math.min(1, profile.raisedVoiceScore[f] / profile.maxVoice) +
        0.2 * Math.min(1, profile.contrastScore[f] / profile.maxContrast)
    );
  }
  vals.sort((x, y) => y - x);
  const top = vals.slice(0, Math.max(1, Math.ceil(vals.length / 3)));
  return top.reduce((sum, v) => sum + v, 0) / top.length;
}

/**
 * NeonClipping-inspired Audio-First Multi-Signal Highlight & Viral Candidate Finder:
 * Scores loudness jumps vs 2-minute rolling baseline, 2-4 kHz raised-voice energy,
 * quiet-to-loud transitions, and transcript keyword/dialogue density.
 */
export async function detectAudioViralCandidates(
  params: DetectViralCandidatesParams
): Promise<ViralClipCandidate[]> {
  const {
    asset,
    assetIndex,
    captions,
    mixMode,
    minDurationSec,
    maxDurationSec,
    maxClips,
    defaultLayout,
    lang,
    onProgress,
  } = params;

  const profile = await computeAcousticProfile(asset, lang, onProgress);
  const { duration: fullDur, hopSec, frameCount, loudnessJumpScore, raisedVoiceScore, contrastScore, peakDbDeltaArr } =
    profile;
  const { maxJump, maxVoice, maxContrast } = profile;

  const safeDur = Math.max(2, fullDur || asset.duration || 10);
  const effMinDur = Math.min(minDurationSec, Math.max(4, safeDur * 0.45));
  const effMaxDur = Math.min(maxDurationSec, safeDur);
  const targetWindowDur = Math.min(effMaxDur, Math.max(effMinDur, (effMinDur + effMaxDur) * 0.55));

  const weights = getCalibratedWeights(mixMode);
  const activeCaptions = captions.filter((w) => !w.cut && w.text.trim().length > 0);

  // Score every 2-second candidate anchor across the video
  const strideFrames = Math.max(1, Math.round(2.0 / hopSec));
  interface RawAnchor {
    peakTime: number;
    composite: number;
    audioEnergy: number;
    raisedVoice: number;
    dialogue: number;
    peakDbDelta: number;
  }
  const anchors: RawAnchor[] = [];

  for (let f = 0; f < frameCount; f += strideFrames) {
    const tSec = f * hopSec;
    // Measure max audio intensity in a local 6s neighborhood around tSec
    const localEnd = Math.min(frameCount, f + Math.round(6 / hopSec));
    let bestJump = 0;
    let bestVoice = 0;
    let bestContrast = 0;
    let bestDb = 0;
    for (let k = f; k < localEnd; k++) {
      if (loudnessJumpScore[k] > bestJump) bestJump = loudnessJumpScore[k];
      if (raisedVoiceScore[k] > bestVoice) bestVoice = raisedVoiceScore[k];
      if (contrastScore[k] > bestContrast) bestContrast = contrastScore[k];
      if (peakDbDeltaArr[k] > bestDb) bestDb = peakDbDeltaArr[k];
    }

    const normAudio = Math.min(1, bestJump / maxJump);
    const normVoice = Math.min(1, bestVoice / maxVoice);
    const normContrast = Math.min(1, bestContrast / maxContrast);

    // Dialogue & emotional keyword score inside candidate span
    let normDialogue = 0.35;
    if (activeCaptions.length > 0) {
      const spanWords = activeCaptions.filter(
        (w) => w.startTime >= tSec - targetWindowDur * 0.3 && w.startTime <= tSec + targetWindowDur * 0.7
      );
      const spanText = spanWords.map((w) => w.text).join(' ');
      const wordsPerSec = spanWords.length / Math.max(5, targetWindowDur);
      const kwMatches = (spanText.match(EMOTION_KEYWORDS_RE) || []).length;
      const questionOrExcl = (spanText.match(/[!?]/g) || []).length;
      normDialogue = Math.min(1, wordsPerSec * 0.28 + kwMatches * 0.16 + questionOrExcl * 0.08);
    }

    const composite =
      normAudio * weights.loudnessW +
      normVoice * weights.raisedVoiceW +
      normContrast * weights.contrastW +
      normDialogue * weights.dialogueW;

    anchors.push({
      peakTime: tSec,
      composite,
      audioEnergy: Math.round(Math.min(99, Math.max(12, normAudio * 92 + 7))),
      raisedVoice: Math.round(Math.min(99, Math.max(10, normVoice * 90 + 8))),
      dialogue: Math.round(Math.min(99, Math.max(10, normDialogue * 92 + 6))),
      peakDbDelta: Number(Math.max(0, bestDb).toFixed(1)),
    });
  }

  anchors.sort((a, b) => b.composite - a.composite);

  // Non-maximum suppression so clips never overlap and cover distinct parts of the video
  const picked: ViralClipCandidate[] = [];
  const minSeparationSec = Math.max(effMinDur * 0.8, 12);

  for (const a of anchors) {
    if (picked.length >= maxClips) break;
    // Place peak ~35% into the clip so there's a crisp lead-in hook + payoff
    const rawStart = Math.max(0, a.peakTime - targetWindowDur * 0.32);
    const rawEnd = Math.min(safeDur, rawStart + targetWindowDur);
    const snapped = snapRangeToSentenceBoundaries(
      rawStart,
      rawEnd,
      effMinDur,
      effMaxDur,
      safeDur,
      activeCaptions
    );

    const overlaps = picked.some(
      (p) =>
        !(snapped.endTime <= p.startTime + 2 || snapped.startTime >= p.endTime - 2) ||
        Math.abs((snapped.startTime + snapped.endTime) / 2 - (p.startTime + p.endTime) / 2) <
          minSeparationSec
    );
    if (overlaps) continue;

    const score100 = Math.round(Math.min(98, Math.max(42, 42 + a.composite * 56)));
    const firstSentence = snapped.transcriptExcerpt
      .split(/[.!?]/)[0]
      ?.trim()
      .slice(0, 62);

    const redFlagCheck = detectStandaloneRedFlags(snapped.transcriptExcerpt, lang);
    const adjustedScore = Math.max(25, Math.min(99, score100 - redFlagCheck.penalty));
    const clipTitle =
      firstSentence && firstSentence.length > 6
        ? firstSentence.slice(0, 48)
        : lang === 'tr'
          ? `Yüksek Enerji Anı #${picked.length + 1}`
          : `High-Energy Moment #${picked.length + 1}`;
    const hooks = buildComplementaryHookLines(clipTitle, snapped.transcriptExcerpt, lang);

    picked.push({
      id: `viral_${asset.id}_${picked.length}_${Math.round(snapped.startTime * 10)}`,
      assetId: asset.id,
      assetIndex,
      startTime: snapped.startTime,
      endTime: snapped.endTime,
      durationSec: Number((snapped.endTime - snapped.startTime).toFixed(1)),
      title: clipTitle,
      hookHeadline: hooks.hookLine1.toUpperCase().slice(0, 44),
      hookLine1: hooks.hookLine1,
      hookLine2: hooks.hookLine2,
      redFlags: redFlagCheck.flags.length > 0 ? redFlagCheck.flags : undefined,
      reason:
        lang === 'tr'
          ? `Ses sıçraması +${a.peakDbDelta} dB, 2-4kHz heyecan %${a.raisedVoice}, diyalog %${a.dialogue}.`
          : `Loudness jump +${a.peakDbDelta} dB, 2-4kHz voice energy ${a.raisedVoice}%, dialogue ${a.dialogue}%.`,
      viralScore: adjustedScore,
      audioEnergyScore: a.audioEnergy,
      raisedVoiceScore: a.raisedVoice,
      dialogueScore: a.dialogue,
      peakDbDelta: a.peakDbDelta,
      transcriptExcerpt: snapped.transcriptExcerpt,
      suggestedLayout: defaultLayout,
      scoredBy: lang === 'tr' ? 'Akustik Sinyal Analizi' : 'Acoustic Signal Analysis',
    });
  }

  // Guarantee at least 1 clip even for very short videos
  if (picked.length === 0) {
    const snapped = snapRangeToSentenceBoundaries(
      0,
      Math.min(safeDur, effMaxDur),
      Math.min(effMinDur, safeDur),
      effMaxDur,
      safeDur,
      activeCaptions
    );
    picked.push({
      id: `viral_${asset.id}_0`,
      assetId: asset.id,
      assetIndex,
      startTime: snapped.startTime,
      endTime: snapped.endTime,
      durationSec: Number(Math.max(1, snapped.endTime - snapped.startTime).toFixed(1)),
      title: lang === 'tr' ? 'Öne Çıkan Klip #1' : 'Featured Clip #1',
      hookHeadline: lang === 'tr' ? 'ÖNE ÇIKAN AN' : 'FEATURED MOMENT',
      reason:
        lang === 'tr'
          ? 'Video süresi kısa olduğu için en dengeli ana bölüm seçildi.'
          : 'Selected main segment based on clip duration.',
      viralScore: 70,
      audioEnergyScore: 68,
      raisedVoiceScore: 64,
      dialogueScore: 65,
      peakDbDelta: 2.4,
      transcriptExcerpt: snapped.transcriptExcerpt,
      suggestedLayout: defaultLayout,
      scoredBy: lang === 'tr' ? 'Akustik Sinyal Analizi' : 'Acoustic Signal Analysis',
    });
  }

  picked.sort((a, b) => b.viralScore - a.viralScore);
  return picked;
}

/**
 * Convert a chosen ViralClipCandidate into a ready-to-export 9:16 vertical timeline cut:
 * - Cuts [startTime, endTime] onto V1
 * - Switches aspect ratio to 9:16 + applies chosen VerticalLayoutPreset + Safe Zones preview
 * - Applies the default viral captions shifted cleanly to [0, durationSec]
 * - Places a 4.5s opening curiosity Hook Headline card on V2 (when includeHookCard is true)
 */
export function applyViralClipToProject(
  prev: ProjectState,
  clip: ViralClipCandidate,
  asset: MediaAsset,
  options: {
    layout: VerticalLayoutPreset;
    includeHookCard: boolean;
    showSafeZones: boolean;
    lang: Language;
  }
): ProjectState {
  const safeSrcDur = Math.max(2, asset.duration || clip.endTime || 10);
  // Audio/sentence-aware boundary snapping so clips never cut mid-word or mid-sentence
  const refined = snapClipBoundaries({
    startTime: clip.startTime,
    endTime: clip.endTime,
    words: prev.captions,
    totalDuration: safeSrcDur,
    minDurationSec: Math.min(8, Math.max(4, clip.endTime - clip.startTime)),
    maxDurationSec: Math.max(clip.endTime - clip.startTime + 6, 65),
  });
  const clipStart = refined.startTime;
  const clipEnd = refined.endTime;
  const dur = Math.max(1.5, Number((clipEnd - clipStart).toFixed(2)));

  const mainClip: TimelineClip = {
    id: `clip_viral_v1_${Date.now()}`,
    assetId: asset.id,
    trackId: 'V1',
    name: `${clip.title} (9:16)`,
    type: asset.type === 'image' ? 'image' : 'video',
    startTime: 0,
    duration: dur,
    sourceOffset: Number(Math.max(0, clipStart).toFixed(2)),
    sourceDuration: Math.max(dur, safeSrcDur),
    color: { ...DEFAULT_COLOR_GRADE },
    speed: 1,
    speedRamp: 'constant',
    transform: { ...DEFAULT_TRANSFORM },
    transitionIn: 'none',
    transitionOut: 'none',
    fadeIn: 0,
    fadeOut: 0.12,
    volume: 1,
    audioFadeIn: 0.04,
    audioFadeOut: 0.12,
  };

  const nextClips: TimelineClip[] = [mainClip];

  // Optional Complementary 2-Line Opening Hook Overlay on V2 (first 3.5s, above speaker's head)
  const fallbackHooks = buildComplementaryHookLines(clip.title, clip.transcriptExcerpt, options.lang);
  const cleanHook = (clip.hookLine1 || clip.hookHeadline || fallbackHooks.hookLine1).trim().slice(0, 42);
  const cleanHookSub = (clip.hookLine2 || fallbackHooks.hookLine2).trim().slice(0, 40);
  if (options.includeHookCard && cleanHook) {
    nextClips.push({
      id: `clip_viral_hook_${Date.now()}`,
      assetId: '',
      trackId: 'V2',
      name: cleanHook,
      type: 'text',
      startTime: 0,
      duration: Math.min(3.5, Math.max(2.0, dur * 0.2)),
      sourceOffset: 0,
      sourceDuration: 3.5,
      color: { ...DEFAULT_COLOR_GRADE },
      speed: 1,
      speedRamp: 'constant',
      transform: { ...DEFAULT_TRANSFORM, y: -440 },
      transitionIn: 'cross_dissolve',
      transitionOut: 'cross_dissolve',
      fadeIn: 0.12,
      fadeOut: 0.2,
      volume: 0,
      audioFadeIn: 0,
      audioFadeOut: 0,
      textConfig: {
        content: cleanHook,
        subtext: cleanHookSub,
        fontFamily: 'Montserrat',
        fontSize: 38,
        fontWeight: 800,
        color: '#FACC15',
        bgColor: 'rgba(9, 9, 11, 0.84)',
        align: 'center',
      },
    });
  }

  // Shift captions & translations cleanly into [0, dur] so word highlights stay 100% locked
  const shiftWords = (words: CaptionWord[]): CaptionWord[] =>
    words
      .filter((w) => !w.cut && w.endTime > clipStart && w.startTime < clipEnd)
      .map((w, idx) => ({
        ...w,
        id: `${w.id}_v_${idx}`,
        startTime: Number(Math.max(0, w.startTime - clipStart).toFixed(2)),
        endTime: Number(Math.min(dur, Math.max(0.08, w.endTime - clipStart)).toFixed(2)),
      }));

  const viralTheme = HARFIYEN_CAPTION_THEMES.find((th) => th.id === DEFAULT_VIRAL_CAPTION_THEME_ID);
  const nextCaptionStyle = viralTheme
    ? { ...prev.captionStyle, ...viralTheme.patch, positionY: 70, faceSafePlacement: true }
    : { ...prev.captionStyle, positionY: 70, faceSafePlacement: true };

  // Clean pinpoint marker at 0s (no giant orange range bar)
  const marker: TimelineMarker = {
    id: `mk_viral_${Date.now()}`,
    time: 0,
    label: `Viral ${clip.viralScore}/100 · ${clip.title}`,
    color: '#E5A93C',
    kind: 'manual',
  };

  return {
    ...prev,
    name: `${clip.title} (9:16 Viral)`,
    aspectRatio: '9:16',
    targetLufs: -14,
    cropFrame: {
      ...prev.cropFrame,
      fitMode: 'fill',
      verticalLayout: options.layout,
      showSafeZones: options.showSafeZones,
      trackingMode:
        options.layout === 'auto_speaker' ||
        options.layout === 'split_top_face' ||
        options.layout === 'split_bottom_face' ||
        options.layout === 'pip_circle'
          ? 'active_speaker'
          : prev.cropFrame.trackingMode,
    },
    clips: nextClips,
    captions: shiftWords(prev.captions),
    translatedCaptions: shiftWords(prev.translatedCaptions),
    captionStyle: nextCaptionStyle,
    markers: [marker],
    inOut: { inPoint: null, outPoint: null },
  };
}

/**
 * Compile multiple viral peak moments from DIFFERENT timestamps of the video into one
 * cohesive, editable 9:16 Viral Cut Montage on V1:
 * - Every beat is snapped to complete sentence/joke/pause boundaries (never mid-word or mid-punchline!)
 * - Snappy hard cuts between independent V1 clips so the user can freely trim, split, or reorder beats
 * - Optional top-safe Opening Hook Card on V2 (above speaker head, never center-face)
 */
export function buildMultiSegmentViralReelProject(
  prev: ProjectState,
  selectedClips: ViralClipCandidate[],
  asset: MediaAsset,
  options: {
    layout: VerticalLayoutPreset;
    includeHookCard: boolean;
    showSafeZones: boolean;
    targetTotalSec?: number;
    hookFirst?: boolean;
    lang: Language;
  }
): ProjectState {
  if (selectedClips.length === 0) return prev;
  if (selectedClips.length === 1) {
    return applyViralClipToProject(prev, selectedClips[0], asset, options);
  }

  const targetTotal = Math.max(18, Math.min(90, options.targetTotalSec ?? 45));
  const safeSrcDur = Math.max(5, asset.duration || 60);

  // Order segments: optionally place highest-scoring hook first, then chronological highlights
  const bestByScore = [...selectedClips].sort((a, b) => b.viralScore - a.viralScore)[0];
  const restChrono = selectedClips
    .filter((c) => c.id !== bestByScore.id)
    .sort((a, b) => a.startTime - b.startTime);

  const ordered: ViralClipCandidate[] =
    options.hookFirst !== false
      ? [bestByScore, ...restChrono]
      : [...selectedClips].sort((a, b) => a.startTime - b.startTime);

  // Allocate a coherent narrative duration budget per beat
  const perBeatBudget = Math.max(6.5, Math.min(18, targetTotal / ordered.length));
  const nextClips: TimelineClip[] = [];
  const nextCaptions: CaptionWord[] = [];
  const nextTranslated: CaptionWord[] = [];
  const nextMarkers: TimelineMarker[] = [];
  const usedRanges: Array<{ start: number; end: number }> = [];

  let cursorTime = 0;
  const nowTs = Date.now();

  ordered.forEach((cand, idx) => {
    const rawSpan = Math.max(3, cand.endTime - cand.startTime);
    const desiredDur = Math.min(rawSpan, perBeatBudget);
    const peakAnchor = cand.startTime + rawSpan * 0.36;
    const rawSliceStart = Math.max(
      cand.startTime,
      Math.min(Math.max(0, safeSrcDur - desiredDur), peakAnchor - desiredDur * 0.36)
    );
    const rawSliceEnd = Math.min(safeSrcDur, rawSliceStart + desiredDur);

    // Snap EVERY montage beat to a complete sentence / joke boundary!
    const snapped = snapRangeToSentenceBoundaries(
      rawSliceStart,
      rawSliceEnd,
      Math.max(4.5, desiredDur * 0.65),
      Math.max(9.0, desiredDur * 1.25),
      safeSrcDur,
      prev.captions
    );

    let sliceStart = snapped.startTime;
    let sliceEnd = snapped.endTime;

    // Avoid duplicating exact overlapping source footage across adjacent snapped beats
    for (const prevRange of usedRanges) {
      if (sliceStart < prevRange.end && sliceEnd > prevRange.start) {
        if (sliceStart >= prevRange.start && sliceEnd <= prevRange.end) {
          sliceEnd = sliceStart; // fully covered
        } else if (sliceStart < prevRange.end && sliceEnd > prevRange.end) {
          sliceStart = Math.min(sliceEnd, prevRange.end + 0.15);
        } else if (sliceEnd > prevRange.start && sliceStart < prevRange.start) {
          sliceEnd = Math.max(sliceStart, prevRange.start - 0.15);
        }
      }
    }

    const actualDur = Number((sliceEnd - sliceStart).toFixed(2));
    if (actualDur < 2.0) return;
    usedRanges.push({ start: sliceStart, end: sliceEnd });

    const isHookBeat = idx === 0 && options.hookFirst !== false;
    nextClips.push({
      id: `clip_viral_reel_${nowTs}_${idx}`,
      assetId: asset.id,
      trackId: 'V1',
      name: isHookBeat
        ? `${options.lang === 'tr' ? 'Kanca' : 'Hook'}: ${cand.title}`
        : `#${nextClips.length + 1} ${cand.title}`,
      type: asset.type === 'image' ? 'image' : 'video',
      startTime: Number(cursorTime.toFixed(2)),
      duration: actualDur,
      sourceOffset: Number(sliceStart.toFixed(2)),
      sourceDuration: safeSrcDur,
      color: { ...DEFAULT_COLOR_GRADE },
      speed: 1,
      speedRamp: 'constant',
      transform: { ...DEFAULT_TRANSFORM },
      // Crisp hard cut between beats so dialogue flows naturally and every clip is cleanly editable
      transitionIn: 'none',
      transitionOut: 'none',
      fadeIn: 0,
      fadeOut: 0,
      volume: 1,
      audioFadeIn: 0.03,
      audioFadeOut: 0.04,
    });

    // Pinpoint chapter marker at each cut point
    nextMarkers.push({
      id: `mk_viral_reel_${nowTs}_${idx}`,
      time: Number(cursorTime.toFixed(2)),
      label: isHookBeat
        ? `${options.lang === 'tr' ? 'Kanca' : 'Hook'} (${cand.viralScore})`
        : `#${nextClips.length} · ${cand.title}`,
      color: isHookBeat ? '#E5A93C' : '#38BDF8',
      kind: 'manual',
    });

    // Shift captions & translations from [sliceStart, sliceEnd] -> [cursorTime, cursorTime + actualDur]
    const shiftSlice = (words: CaptionWord[], target: CaptionWord[]) => {
      words
        .filter((w) => !w.cut && w.endTime > sliceStart && w.startTime < sliceEnd)
        .forEach((w, wi) => {
          const st = Math.max(0, w.startTime - sliceStart) + cursorTime;
          const en = Math.min(actualDur, Math.max(0.08, w.endTime - sliceStart)) + cursorTime;
          if (en > st + 0.02) {
            target.push({
              ...w,
              id: `${w.id}_vr_${idx}_${wi}`,
              startTime: Number(st.toFixed(2)),
              endTime: Number(en.toFixed(2)),
            });
          }
        });
    };
    shiftSlice(prev.captions, nextCaptions);
    shiftSlice(prev.translatedCaptions, nextTranslated);

    cursorTime += actualDur;
  });

  if (nextClips.length === 0) {
    return applyViralClipToProject(prev, bestByScore, asset, options);
  }

  // Optional Opening Hook Title Card on V2 — safely at top header (y: -440), never covering face
  const leadHook = bestByScore.hookHeadline.trim().slice(0, 34);
  if (options.includeHookCard && leadHook) {
    nextClips.push({
      id: `clip_viral_reel_hook_${nowTs}`,
      assetId: '',
      trackId: 'V2',
      name: leadHook,
      type: 'text',
      startTime: 0,
      duration: Math.min(3.4, Math.max(1.8, cursorTime * 0.2)),
      sourceOffset: 0,
      sourceDuration: 3.4,
      color: { ...DEFAULT_COLOR_GRADE },
      speed: 1,
      speedRamp: 'constant',
      transform: { ...DEFAULT_TRANSFORM, y: -440 },
      transitionIn: 'cross_dissolve',
      transitionOut: 'cross_dissolve',
      fadeIn: 0.12,
      fadeOut: 0.2,
      volume: 0,
      audioFadeIn: 0,
      audioFadeOut: 0,
      textConfig: {
        content: leadHook,
        fontFamily: 'Montserrat',
        fontSize: 38,
        fontWeight: 800,
        color: '#FACC15',
        bgColor: 'rgba(9, 9, 11, 0.84)',
        align: 'center',
      },
    });
  }

  const viralTheme = HARFIYEN_CAPTION_THEMES.find((th) => th.id === DEFAULT_VIRAL_CAPTION_THEME_ID);
  const nextCaptionStyle = viralTheme
    ? { ...prev.captionStyle, ...viralTheme.patch, positionY: 76 }
    : { ...prev.captionStyle, positionY: 76 };

  return {
    ...prev,
    name: `${options.lang === 'tr' ? 'Viral Kurgu' : 'Viral Cut'} (${nextClips.filter((c) => c.trackId === 'V1').length} ${
      options.lang === 'tr' ? 'Sahne' : 'Scenes'
    } · 9:16)`,
    aspectRatio: '9:16',
    targetLufs: -14,
    cropFrame: {
      ...prev.cropFrame,
      fitMode: 'fill',
      verticalLayout: options.layout,
      showSafeZones: options.showSafeZones,
      trackingMode:
        options.layout === 'auto_speaker' ||
        options.layout === 'split_top_face' ||
        options.layout === 'split_bottom_face' ||
        options.layout === 'pip_circle'
          ? 'active_speaker'
          : prev.cropFrame.trackingMode,
    },
    clips: nextClips,
    captions: nextCaptions,
    translatedCaptions: nextTranslated,
    captionStyle: nextCaptionStyle,
    markers: nextMarkers,
    inOut: { inPoint: null, outPoint: null },
  };
}
