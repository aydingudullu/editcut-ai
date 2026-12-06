import {
  AiProviderId,
  CaptionWord,
  Language,
  MatchEventType,
  MatchScorebugEvent,
  MediaAsset,
  ScoreboardCorner,
  ScoreboardOcrReading,
  TimelineClip,
  TimelineMarker,
} from '../types/studio';
import { extractWaveformPeaks, groupWordsIntoLines } from './harfiyenEngine';
import {
  requestScoreboardOcrBatch,
  sampleScoreboardFramesFromVideo,
} from './directorOcrEngine';

export interface AnalyzedMatchHighlight {
  id: string;
  eventType: 'goal' | 'penalty' | 'red_card';
  triggerTime: number; // exact detected moment
  startTime: number; // strictly triggerTime - 5s (clamped >= 0)
  endTime: number; // strictly triggerTime + 15s (clamped <= totalDuration)
  label: string;
  scoreSnapshot?: string;
  minute?: string;
  confidence: number; // 0..1
  source: 'OCR + Harfiyen' | 'OCR' | 'Harfiyen';
  color: string;
  excerpt?: string;
}

export interface MatchAnalyzerResult {
  highlights: AnalyzedMatchHighlight[];
  markers: TimelineMarker[];
  scorebugEvents: MatchScorebugEvent[];
  readings: ScoreboardOcrReading[];
  homeTeam: string;
  awayTeam: string;
  ocrStatus: 'ok' | 'skipped' | 'error';
  ocrError?: string;
}

const GOAL_PATTERNS = [
  /\bgo+l+\b/i,
  /\bgo+a+l+\b/i,
  /\bağlarda\b/i,
  /\bfilelerde\b/i,
  /\bfileleri\b/i,
  /\btop\s+ağlarda\b/i,
  /\böne\s+geçti\b/i,
  /\bberaberlik\s+golü\b/i,
  /\bscores?\b/i,
  /\bback\s+of\s+the\s+net\b/i,
  /\bskor\s+\d/i,
];

const PENALTY_PATTERNS = [
  /\bpenalt[ıi]\b/i,
  /\bpenalty\b/i,
  /\bbeyaz\s+nokta\b/i,
  /\bpenalt[ıi]\s+noktas[ıi]\b/i,
  /\bspot\s+kick\b/i,
];

const RED_CARD_PATTERNS = [
  /\bk[ıi]rm[ıi]z[ıi]\s+kart\b/i,
  /\bred\s+card\b/i,
  /\boyundan\s+at[ıi]ld[ıi]\b/i,
  /\bihraç\b/i,
  /\bsent\s+off\b/i,
  /\bikinci\s+sar[ıi]\b/i,
  /\bsecond\s+yellow\b/i,
];

function getHighlightColor(eventType: 'goal' | 'penalty' | 'red_card'): string {
  if (eventType === 'goal') return '#10B981';
  if (eventType === 'penalty') return '#F59E0B';
  return '#EF4444';
}

function getEventDisplayName(eventType: 'goal' | 'penalty' | 'red_card', lang: Language): string {
  if (eventType === 'goal') return lang === 'tr' ? 'GOL' : 'GOAL';
  if (eventType === 'penalty') return lang === 'tr' ? 'PENALTI' : 'PENALTY';
  return lang === 'tr' ? 'KIRMIZI KART' : 'RED CARD';
}

/**
 * Uses HarfiyenEngine word-grouped transcript lines + audio excitement peaks
 * to detect goal, penalty, and red card commentary moments.
 */
export function detectHighlightsFromHarfiyenTranscript(
  captions: CaptionWord[],
  audioPeaks: number[],
  totalDuration: number
): Array<{
  eventType: 'goal' | 'penalty' | 'red_card';
  triggerTime: number;
  confidence: number;
  excerpt: string;
}> {
  const activeWords = captions.filter((w) => !w.cut);
  if (activeWords.length === 0) return [];

  const lines = groupWordsIntoLines(activeWords, 7);
  const raw: Array<{
    eventType: 'goal' | 'penalty' | 'red_card';
    triggerTime: number;
    confidence: number;
    excerpt: string;
  }> = [];

  const getPeakNear = (sec: number): number => {
    if (audioPeaks.length === 0 || totalDuration <= 0) return 0.5;
    const center = Math.floor((sec / totalDuration) * audioPeaks.length);
    let best = 0;
    for (let i = Math.max(0, center - 2); i <= Math.min(audioPeaks.length - 1, center + 2); i++) {
      best = Math.max(best, audioPeaks[i]);
    }
    return best;
  };

  for (const line of lines) {
    if (line.length === 0) continue;
    const phrase = line.map((w) => w.text).join(' ');
    const startSec = line[0].startTime;
    const peak = getPeakNear(startSec);

    let matched: 'goal' | 'penalty' | 'red_card' | null = null;
    if (RED_CARD_PATTERNS.some((re) => re.test(phrase))) {
      matched = 'red_card';
    } else if (PENALTY_PATTERNS.some((re) => re.test(phrase))) {
      matched = 'penalty';
    } else if (GOAL_PATTERNS.some((re) => re.test(phrase))) {
      matched = 'goal';
    }

    if (matched) {
      // Find exact keyword word timestamp if available
      const hitWord = line.find((w) =>
        (matched === 'goal'
          ? GOAL_PATTERNS
          : matched === 'penalty'
            ? PENALTY_PATTERNS
            : RED_CARD_PATTERNS
        ).some((re) => re.test(w.text))
      );
      const triggerTime = hitWord ? hitWord.startTime : startSec;
      const conf = Math.min(0.96, 0.68 + peak * 0.25);

      const isDup = raw.some(
        (prev) => prev.eventType === matched && Math.abs(prev.triggerTime - triggerTime) < 12
      );
      if (!isDup) {
        raw.push({
          eventType: matched,
          triggerTime: Number(triggerTime.toFixed(2)),
          confidence: Number(conf.toFixed(2)),
          excerpt: phrase.slice(0, 64),
        });
      }
    }
  }

  return raw;
}

/**
 * Full Match Highlight Analyzer (Maç Özeti Analizörü):
 * 1) Runs periodic Scoreboard OCR to track score deltas, goals, penalties, and red cards.
 * 2) Runs HarfiyenEngine transcript + waveform commentary analysis.
 * 3) Fuses both streams and creates exact Highlight Markers spanning [eventTime - 5s, eventTime + 15s].
 */
export async function runMatchHighlightAnalyzer(params: {
  videoClip: TimelineClip;
  asset: MediaAsset;
  captions: CaptionWord[];
  totalDuration: number;
  corner: ScoreboardCorner;
  intervalSec: number;
  lang: Language;
  provider: AiProviderId;
  ollamaModel?: string;
  ollamaBaseUrl?: string;
  preRollSec?: number; // default 5s before event
  postRollSec?: number; // default 15s after event
  onProgress?: (pct: number, stage: string) => void;
}): Promise<MatchAnalyzerResult> {
  const {
    videoClip,
    asset,
    captions,
    totalDuration,
    corner,
    intervalSec,
    lang,
    provider,
    ollamaModel,
    ollamaBaseUrl,
    preRollSec = 5,
    postRollSec = 15,
    onProgress,
  } = params;

  onProgress?.(
    8,
    lang === 'tr'
      ? 'Harfiyen transkript ve ses enerjisi analiz ediliyor...'
      : 'Analyzing Harfiyen transcript & audio energy...'
  );

  // 1. Harfiyen audio peak extraction + commentary transcript analysis
  let audioPeaks = asset.waveform;
  if ((!audioPeaks || audioPeaks.length === 0) && asset.file) {
    try {
      const extracted = await extractWaveformPeaks(asset.file, 96);
      audioPeaks = extracted.peaks;
    } catch {
      audioPeaks = [];
    }
  }

  const harfiyenCandidates = detectHighlightsFromHarfiyenTranscript(
    captions,
    audioPeaks,
    Math.max(totalDuration, videoClip.startTime + videoClip.duration)
  );

  // 2. Periodic Scoreboard OCR scan across the match video
  onProgress?.(
    22,
    lang === 'tr'
      ? 'Skorboard köşesi periyodik olarak örnekleniyor...'
      : 'Sampling scoreboard corner frames...'
  );

  let readings: ScoreboardOcrReading[] = [];
  let ocrStatus: 'ok' | 'skipped' | 'error' = 'ok';
  let ocrError: string | undefined;

  try {
    const frames = await sampleScoreboardFramesFromVideo({
      videoUrl: asset.url,
      clipStartTime: videoClip.startTime,
      sourceOffset: videoClip.sourceOffset,
      clipDuration: videoClip.duration,
      clipSpeed: videoClip.speed,
      corner,
      intervalSec,
      maxSamples: 20,
      onProgress: (p) =>
        onProgress?.(
          22 + Math.round(p * 0.45),
          lang === 'tr' ? 'Skorboard kareleri kırpılıyor...' : 'Cropping scoreboard ROI...'
        ),
    });

    if (frames.length > 0) {
      onProgress?.(
        70,
        lang === 'tr'
          ? `Skorboard OCR okunuyor (${frames.length} kare)...`
          : `Running Scoreboard OCR (${frames.length} frames)...`
      );
      const ocrRes = await requestScoreboardOcrBatch({
        frames,
        corner,
        language: lang,
        provider,
        ollamaModel,
        ollamaBaseUrl,
      });
      readings = ocrRes.readings;
    } else {
      ocrStatus = 'skipped';
    }
  } catch (err) {
    ocrStatus = 'error';
    ocrError = err instanceof Error ? err.message : 'OCR error';
  }

  onProgress?.(
    88,
    lang === 'tr'
      ? 'OCR skor değişimleri ve Harfiyen verileri birleştiriliyor (-5sn / +15sn)...'
      : 'Fusing OCR score changes with Harfiyen data (-5s / +15s)...'
  );

  // 3. Extract OCR events (score deltas, penalty banners, red card banners)
  const sortedReadings = [...readings].sort((a, b) => a.timeSec - b.timeSec);
  const ocrCandidates: Array<{
    eventType: 'goal' | 'penalty' | 'red_card';
    triggerTime: number;
    scoreSnapshot?: string;
    minute?: string;
    confidence: number;
  }> = [];
  const scorebugEvents: MatchScorebugEvent[] = [];

  let homeTeam = 'HOME';
  let awayTeam = 'AWAY';
  let lastValidScore: ScoreboardOcrReading | null = null;
  let lastPenTime = -999;
  let lastRedTime = -999;

  for (const r of sortedReadings) {
    if (!r.visible) continue;
    if (r.homeTeam) homeTeam = r.homeTeam;
    if (r.awayTeam) awayTeam = r.awayTeam;

    const hasScore = r.homeScore !== null && r.awayScore !== null;
    const rawUp = r.rawText.toUpperCase();
    const isGoalBanner = r.eventType === 'goal' || /\b(GOL|GOAL)\b/.test(rawUp);
    const isPenBanner = r.eventType === 'penalty' || /\b(PEN|PENALTI|PENALTY)\b/.test(rawUp);
    const isRedBanner = r.eventType === 'red_card' || /\b(RED\s*CARD|KIRMIZI)\b/.test(rawUp);

    if (hasScore) {
      const scoreStr = `${r.homeScore}-${r.awayScore}`;
      const prevTotal =
        lastValidScore && lastValidScore.homeScore !== null && lastValidScore.awayScore !== null
          ? lastValidScore.homeScore + lastValidScore.awayScore
          : null;
      const curTotal = r.homeScore! + r.awayScore!;
      const scoreChanged =
        prevTotal !== null &&
        (r.homeScore !== lastValidScore!.homeScore || r.awayScore !== lastValidScore!.awayScore) &&
        curTotal >= prevTotal;

      if (scoreChanged || (isGoalBanner && (!lastValidScore || r.timeSec - lastValidScore.timeSec > 10))) {
        ocrCandidates.push({
          eventType: 'goal',
          triggerTime: Number(r.timeSec.toFixed(2)),
          scoreSnapshot: scoreStr,
          minute: r.minute || undefined,
          confidence: Math.max(0.85, r.confidence),
        });
        scorebugEvents.push({
          timeSec: Number(r.timeSec.toFixed(2)),
          minute: r.minute || `${Math.max(1, Math.round(r.timeSec / 60))}'`,
          homeScore: r.homeScore!,
          awayScore: r.awayScore!,
          eventType: 'goal',
          eventLabel: lang === 'tr' ? 'GOL!' : 'GOAL!',
        });
      } else if (scorebugEvents.length === 0) {
        scorebugEvents.push({
          timeSec: Number(r.timeSec.toFixed(2)),
          minute: r.minute || "0'",
          homeScore: r.homeScore!,
          awayScore: r.awayScore!,
        });
      }
      lastValidScore = r;
    }

    if (isPenBanner && r.timeSec - lastPenTime > 12) {
      lastPenTime = r.timeSec;
      ocrCandidates.push({
        eventType: 'penalty',
        triggerTime: Number(r.timeSec.toFixed(2)),
        scoreSnapshot: hasScore ? `${r.homeScore}-${r.awayScore}` : undefined,
        minute: r.minute || undefined,
        confidence: Math.max(0.8, r.confidence),
      });
      if (hasScore) {
        scorebugEvents.push({
          timeSec: Number(r.timeSec.toFixed(2)),
          minute: r.minute || '',
          homeScore: r.homeScore!,
          awayScore: r.awayScore!,
          eventType: 'penalty',
          eventLabel: lang === 'tr' ? 'PENALTI' : 'PENALTY',
        });
      }
    }

    if (isRedBanner && r.timeSec - lastRedTime > 12) {
      lastRedTime = r.timeSec;
      ocrCandidates.push({
        eventType: 'red_card',
        triggerTime: Number(r.timeSec.toFixed(2)),
        scoreSnapshot: hasScore ? `${r.homeScore}-${r.awayScore}` : undefined,
        minute: r.minute || undefined,
        confidence: Math.max(0.8, r.confidence),
      });
      if (hasScore) {
        scorebugEvents.push({
          timeSec: Number(r.timeSec.toFixed(2)),
          minute: r.minute || '',
          homeScore: r.homeScore!,
          awayScore: r.awayScore!,
          eventType: 'red_card',
          eventLabel: lang === 'tr' ? 'KIRMIZI KART' : 'RED CARD',
        });
      }
    }
  }

  // 4. Fuse OCR + Harfiyen candidates and construct exact [-5s, +15s] Highlight Markers
  const seqEnd = Math.max(totalDuration, videoClip.startTime + videoClip.duration);
  const fused: AnalyzedMatchHighlight[] = [];
  const usedHarfiyenIndices = new Set<number>();

  for (const oc of ocrCandidates) {
    // Look for corroborating Harfiyen commentary within +-10 seconds
    const hIdx = harfiyenCandidates.findIndex(
      (hc, idx) =>
        !usedHarfiyenIndices.has(idx) &&
        hc.eventType === oc.eventType &&
        Math.abs(hc.triggerTime - oc.triggerTime) <= 10
    );
    const matchedH = hIdx >= 0 ? harfiyenCandidates[hIdx] : null;
    if (hIdx >= 0) usedHarfiyenIndices.add(hIdx);

    // If commentary caught the exact kick slightly before the TV scoreboard updated, anchor closer to live moment
    const triggerTime = matchedH
      ? Number(((matchedH.triggerTime * 0.6 + oc.triggerTime * 0.4)).toFixed(2))
      : oc.triggerTime;
    const startTime = Number(Math.max(0, triggerTime - preRollSec).toFixed(2));
    const endTime = Number(Math.min(seqEnd, triggerTime + postRollSec).toFixed(2));
    const evName = getEventDisplayName(oc.eventType, lang);
    const scorePart = oc.scoreSnapshot ? ` ${oc.scoreSnapshot}` : '';
    const minPart = oc.minute ? ` (${oc.minute})` : '';
    const source: AnalyzedMatchHighlight['source'] = matchedH ? 'OCR + Harfiyen' : 'OCR';

    fused.push({
      id: `mha_${oc.eventType}_${Math.round(triggerTime * 100)}_${Math.random().toString(36).slice(2, 5)}`,
      eventType: oc.eventType,
      triggerTime,
      startTime,
      endTime,
      label: `${evName}${scorePart}${minPart}`,
      scoreSnapshot: oc.scoreSnapshot,
      minute: oc.minute,
      confidence: matchedH ? Math.min(0.99, Math.max(oc.confidence, matchedH.confidence) + 0.08) : oc.confidence,
      source,
      color: getHighlightColor(oc.eventType),
      excerpt: matchedH?.excerpt,
    });
  }

  // Add Harfiyen-only detections (e.g., if scoreboard was temporarily hidden or replay cut)
  harfiyenCandidates.forEach((hc, idx) => {
    if (usedHarfiyenIndices.has(idx)) return;
    const dup = fused.some(
      (f) => f.eventType === hc.eventType && Math.abs(f.triggerTime - hc.triggerTime) < 12
    );
    if (dup) return;

    const startTime = Number(Math.max(0, hc.triggerTime - preRollSec).toFixed(2));
    const endTime = Number(Math.min(seqEnd, hc.triggerTime + postRollSec).toFixed(2));
    const evName = getEventDisplayName(hc.eventType, lang);

    fused.push({
      id: `mha_h_${hc.eventType}_${Math.round(hc.triggerTime * 100)}_${Math.random().toString(36).slice(2, 5)}`,
      eventType: hc.eventType,
      triggerTime: hc.triggerTime,
      startTime,
      endTime,
      label: `${evName} · Harfiyen`,
      confidence: hc.confidence,
      source: 'Harfiyen',
      color: getHighlightColor(hc.eventType),
      excerpt: hc.excerpt,
    });
  });

  fused.sort((a, b) => a.startTime - b.startTime);

  const markers: TimelineMarker[] = fused.map((hl) => ({
    id: `mk_${hl.id}`,
    time: hl.startTime,
    endTime: hl.endTime,
    triggerTime: hl.triggerTime,
    label: hl.label,
    color: hl.color,
    kind: 'highlight',
    eventType: hl.eventType as MatchEventType,
    scoreSnapshot: hl.scoreSnapshot,
    sourceBadge: hl.source,
  }));

  onProgress?.(100, lang === 'tr' ? 'Maç özeti analizi tamamlandı.' : 'Match highlight analysis complete.');

  return {
    highlights: fused,
    markers,
    scorebugEvents,
    readings,
    homeTeam,
    awayTeam,
    ocrStatus,
    ocrError,
  };
}
