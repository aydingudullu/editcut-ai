import {
  AiProviderId,
  AutoEditPlan,
  DirectorSceneCut,
  Language,
  MatchEventType,
  MatchScorebugEvent,
  ProjectState,
  ScoreboardCorner,
  ScoreboardOcrReading,
  TimelineMarker,
} from '../types/studio';
import { callOllamaDirectJson } from './ollamaClient';
import { DEFAULT_OLLAMA_MODEL } from './ollamaProtocol';

export interface ScoreboardRoiBox {
  nx: number; // normalized 0..1 x
  ny: number; // normalized 0..1 y
  nw: number; // normalized 0..1 width
  nh: number; // normalized 0..1 height
}

/**
 * Returns the normalized bounding box for the target broadcast scoreboard corner.
 * Football broadcast scoreboards (beIN Sports, UEFA, Premier League, TRT Spor, Exxen)
 * are almost always anchored in the top-left corner (`top-left`).
 */
export function getScoreboardRoiBox(corner: ScoreboardCorner = 'top-left'): ScoreboardRoiBox {
  switch (corner) {
    case 'bottom-right':
      return { nx: 0.48, ny: 0.76, nw: 0.52, nh: 0.24 };
    case 'bottom-left':
      return { nx: 0.0, ny: 0.76, nw: 0.52, nh: 0.24 };
    case 'top-right':
      return { nx: 0.48, ny: 0.0, nw: 0.52, nh: 0.22 };
    case 'top-left':
    default:
      return { nx: 0.0, ny: 0.0, nw: 0.52, nh: 0.22 };
  }
}

export interface CroppedRoiFrame {
  mimeType: 'image/jpeg';
  data: string;
  lumaSignature: Uint8Array;
}

/**
 * Crops the scoreboard ROI from a decoded HTMLVideoElement frame onto an offscreen canvas
 * at high clarity (640px wide) for crisp OCR digit recognition, plus a 16x8 luminance signature.
 */
export function cropScoreboardRoiFromVideo(
  video: HTMLVideoElement,
  corner: ScoreboardCorner = 'top-left'
): CroppedRoiFrame | null {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh || video.readyState < 2) return null;

  const box = getScoreboardRoiBox(corner);
  const sx = Math.max(0, Math.floor(box.nx * vw));
  const sy = Math.max(0, Math.floor(box.ny * vh));
  const sw = Math.max(32, Math.min(vw - sx, Math.floor(box.nw * vw)));
  const sh = Math.max(24, Math.min(vh - sy, Math.floor(box.nh * vh)));

  const outW = 640;
  const outH = Math.max(120, Math.round((sh / sw) * outW));

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.filter = 'contrast(1.12) saturate(1.04)';
  ctx.drawImage(video, sx, sy, sw, sh, 0, 0, outW, outH);
  ctx.filter = 'none';

  const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
  const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;

  // Compact 16x8 grayscale signature for optional live-playback delta telemetry
  const sigCanvas = document.createElement('canvas');
  sigCanvas.width = 16;
  sigCanvas.height = 8;
  const sigCtx = sigCanvas.getContext('2d');
  const lumaSignature = new Uint8Array(16 * 8);
  if (sigCtx) {
    sigCtx.drawImage(canvas, 0, 0, 16, 8);
    const img = sigCtx.getImageData(0, 0, 16, 8).data;
    for (let i = 0, p = 0; i < img.length; i += 4, p++) {
      lumaSignature[p] = Math.round(0.299 * img[i] + 0.587 * img[i + 1] + 0.114 * img[i + 2]);
    }
  }

  return {
    mimeType: 'image/jpeg',
    data: base64,
    lumaSignature,
  };
}

/**
 * Returns normalized mean absolute luminance delta (0..1) between two ROI signatures.
 */
export function computeRoiDelta(prev: Uint8Array | null, next: Uint8Array): number {
  if (!prev || prev.length !== next.length) return 1;
  let sum = 0;
  for (let i = 0; i < prev.length; i++) {
    sum += Math.abs(prev[i] - next[i]);
  }
  return sum / (prev.length * 255);
}

/**
 * Sends cropped scoreboard ROI frames in clean multi-batch chunks (14 frames per request)
 * so long match videos get dense OCR coverage without hitting payload limits or degrading digit clarity.
 */
export async function requestScoreboardOcrBatch(params: {
  frames: Array<{ timeSec: number; mimeType: 'image/jpeg'; data: string }>;
  corner: ScoreboardCorner;
  language: Language;
  provider: AiProviderId;
  ollamaModel?: string;
  ollamaBaseUrl?: string;
  onBatchProgress?: (completedBatches: number, totalBatches: number) => void;
}): Promise<{ engine: string; modelUsed: string; readings: ScoreboardOcrReading[] }> {
  const BATCH_SIZE = params.provider === 'ollama' ? 1 : 14;
  const batches: Array<Array<{ timeSec: number; mimeType: 'image/jpeg'; data: string }>> = [];
  for (let i = 0; i < params.frames.length; i += BATCH_SIZE) {
    batches.push(params.frames.slice(i, i + BATCH_SIZE));
  }

  const allReadings: ScoreboardOcrReading[] = [];
  let engineUsed: string = params.provider;
  let modelUsed = 'gemini-4-hydrogen';

  for (let bIdx = 0; bIdx < batches.length; bIdx++) {
    const batch = batches[bIdx];
    let batchReadings: ScoreboardOcrReading[] | null = null;

    if (params.provider === 'ollama' && params.ollamaBaseUrl) {
      try {
        const res = await callOllamaDirectJson({
          baseUrl: params.ollamaBaseUrl,
          model: params.ollamaModel || DEFAULT_OLLAMA_MODEL,
          systemPrompt:
            'You are a precision football broadcast scoreboard OCR engine. Read ONLY what is visibly drawn in the cropped scoreboard image: team abbreviations (2-5 letters), integer scores (0-15, never confuse clock digits with scores), the exact match clock string (use MM:SS when seconds are shown, or empty string "" if unreadable), and event banners (goal/penalty/var/red_card). NEVER guess or invent a minute or score; if no scoreboard graphic is visible in the image (e.g. commercial, studio, replay, close-up), return visible:false, homeTeam:"", awayTeam:"", homeScore:-1, awayScore:-1, minute:"", eventType:"none", rawText:"". Return strictly valid JSON: {"readings":[{"frameIndex":0,"visible":true,"homeTeam":"<HOME>","awayTeam":"<AWAY>","homeScore":0,"awayScore":0,"minute":"<MM:SS or empty>","eventType":"none","rawText":"<verbatim text>","confidence":0.9}]}',
          userPrompt: `Read the ${params.corner} scoreboard graphic strictly from the pixels of ${batch.length === 1 ? 'this single cropped frame (#0)' : `these ${batch.length} cropped frames (#0..#${batch.length - 1})`}. Do not infer any minute from frame order.`,
          imagesBase64: batch.map((f) => f.data),
          imagesRequired: true,
        });
        const rawReadings = Array.isArray(res.json.readings)
          ? (res.json.readings as ScoreboardOcrReading[])
          : [];
        if (rawReadings.length > 0) {
          engineUsed = 'ollama';
          modelUsed = res.modelUsed;
          const frameOf = (r: ScoreboardOcrReading, idx: number) => {
            if (batch.length === 1) return batch[0];
            const named = (r as { frameIndex?: unknown }).frameIndex;
            return batch[typeof named === 'number' && batch[named] ? named : idx];
          };
          batchReadings = rawReadings
            .slice(0, batch.length)
            .map((r, idx) => ({ r, frame: frameOf(r, idx) }))
            .filter(({ frame }) => frame)
            .map(({ r, frame }) => {
              const rawText = String(r.rawText ?? '').trim();
              const rawMin = String(r.minute ?? '').trim();
              const exactClock = rawText.match(/\b\d{1,3}:\d{2}\b/)?.[0];
              const minute =
                rawMin === '-1' || /^<.*>$/.test(rawMin)
                  ? ''
                  : exactClock && !rawMin.includes(':')
                    ? exactClock
                    : rawMin;
              return {
                ...r,
                visible: Boolean(r.visible),
                homeTeam: String(r.homeTeam ?? '').trim(),
                awayTeam: String(r.awayTeam ?? '').trim(),
                minute,
                rawText,
                confidence: Number(r.confidence ?? 0.78),
                timeSec: frame.timeSec,
                homeScore: typeof r.homeScore === 'number' && r.homeScore >= 0 && r.homeScore <= 20 ? Math.round(r.homeScore) : null,
                awayScore: typeof r.awayScore === 'number' && r.awayScore >= 0 && r.awayScore <= 20 ? Math.round(r.awayScore) : null,
              };
            });
        }
      } catch {
        // Fall through to server proxy
      }
    }

    if (!batchReadings) {
      const resp = await fetch('/api/ai/scoreboard-ocr', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          frames: batch,
          corner: params.corner,
          language: params.language,
          provider: params.provider,
          ollamaModel: params.ollamaModel,
          ollamaBaseUrl: params.ollamaBaseUrl,
        }),
      });
      const data = (await resp.json()) as {
        engine?: string;
        modelUsed?: string;
        readings?: ScoreboardOcrReading[];
        error?: string;
      };
      if (!resp.ok) {
        throw new Error(data.error || `Scoreboard OCR failed (${resp.status})`);
      }
      engineUsed = data.engine ?? params.provider;
      modelUsed = data.modelUsed ?? 'gemini-4-hydrogen';
      batchReadings = Array.isArray(data.readings) ? data.readings : [];
    }

    allReadings.push(...batchReadings);
    params.onBatchProgress?.(bIdx + 1, batches.length);
  }

  return {
    engine: engineUsed,
    modelUsed,
    readings: allReadings.sort((a, b) => a.timeSec - b.timeSec),
  };
}

/**
 * Temporal score consensus filter:
 * Eliminates isolated single-frame OCR misreads (e.g., `1-0, 1-0, 7-0, 1-0` or clock digits mistaken as score)
 * while preserving EVERY legitimate persistent score change (including the very last frame of a video).
 */
export function smoothScoreboardReadings(readings: ScoreboardOcrReading[]): ScoreboardOcrReading[] {
  const sorted = [...readings].sort((a, b) => a.timeSec - b.timeSec);
  const withScores = sorted.filter(
    (r) =>
      r.visible &&
      r.homeScore !== null &&
      r.awayScore !== null &&
      r.homeScore >= 0 &&
      r.homeScore <= 15 &&
      r.awayScore >= 0 &&
      r.awayScore <= 15
  );
  if (withScores.length <= 2) return sorted;

  const isGlitchSet = new Set<ScoreboardOcrReading>();
  for (let i = 1; i < withScores.length - 1; i++) {
    const prev = withScores[i - 1];
    const cur = withScores[i];
    const next = withScores[i + 1];
    // If previous and next agree on the exact same score, and cur differs from both, cur is a 1-frame OCR glitch!
    if (
      prev.homeScore === next.homeScore &&
      prev.awayScore === next.awayScore &&
      (cur.homeScore !== prev.homeScore || cur.awayScore !== prev.awayScore)
    ) {
      isGlitchSet.add(cur);
    }
    // Also reject impossible massive jump (> +3 goals in one step) unless confirmed by next frame
    const prevTotal = (prev.homeScore ?? 0) + (prev.awayScore ?? 0);
    const curTotal = (cur.homeScore ?? 0) + (cur.awayScore ?? 0);
    const nextMatchesCur = cur.homeScore === next.homeScore && cur.awayScore === next.awayScore;
    if (Math.abs(curTotal - prevTotal) >= 4 && !nextMatchesCur) {
      isGlitchSet.add(cur);
    }
  }

  return sorted.map((r) =>
    isGlitchSet.has(r)
      ? { ...r, homeScore: null, awayScore: null, confidence: Math.min(r.confidence, 0.25) }
      : r
  );
}

export interface ScoreChangeTransition {
  prevTimeSec: number;
  currTimeSec: number;
  prevHome: number;
  prevAway: number;
  newHome: number;
  newAway: number;
  goalsAdded: number;
  minute?: string;
  confidence: number;
}

/**
 * Extracts verified chronological score-increase transitions from smoothed OCR readings.
 * Returns the exact [prevTimeSec, currTimeSec] bracket where each goal occurred so a fine refinement pass
 * can pinpoint the exact second the scoreboard updated!
 */
export function extractScoreTransitionsFromReadings(
  readings: ScoreboardOcrReading[],
  existingBaseline: ScoreboardOcrReading | null = null
): {
  transitions: ScoreChangeTransition[];
  homeTeam: string;
  awayTeam: string;
  lastValidScore: ScoreboardOcrReading | null;
} {
  const cleaned = smoothScoreboardReadings(readings);
  const transitions: ScoreChangeTransition[] = [];

  // Majority vote for home/away team codes to avoid 1-frame typo
  const homeCounts = new Map<string, number>();
  const awayCounts = new Map<string, number>();
  for (const r of cleaned) {
    if (!r.visible) continue;
    const h = r.homeTeam.trim().toUpperCase();
    const a = r.awayTeam.trim().toUpperCase();
    if (h.length >= 2) homeCounts.set(h, (homeCounts.get(h) ?? 0) + 1);
    if (a.length >= 2) awayCounts.set(a, (awayCounts.get(a) ?? 0) + 1);
  }
  const topTeam = (map: Map<string, number>, fallback: string): string => {
    let best = fallback;
    let bestCnt = 0;
    map.forEach((cnt, key) => {
      if (cnt > bestCnt) {
        bestCnt = cnt;
        best = key;
      }
    });
    return best;
  };

  const homeTeam = topTeam(homeCounts, existingBaseline?.homeTeam || 'HOME');
  const awayTeam = topTeam(awayCounts, existingBaseline?.awayTeam || 'AWAY');

  let lastScore: ScoreboardOcrReading | null = existingBaseline;

  for (const r of cleaned) {
    if (!r.visible || r.homeScore === null || r.awayScore === null) continue;
    if (r.homeScore < 0 || r.homeScore > 15 || r.awayScore < 0 || r.awayScore > 15) continue;

    if (lastScore && lastScore.homeScore !== null && lastScore.awayScore !== null) {
      const dh = r.homeScore - lastScore.homeScore;
      const da = r.awayScore - lastScore.awayScore;
      // Score strictly increased for home and/or away (no decrease)
      if ((dh > 0 || da > 0) && dh >= 0 && da >= 0 && dh + da <= 4) {
        transitions.push({
          prevTimeSec: lastScore.timeSec,
          currTimeSec: r.timeSec,
          prevHome: lastScore.homeScore,
          prevAway: lastScore.awayScore,
          newHome: r.homeScore,
          newAway: r.awayScore,
          goalsAdded: dh + da,
          minute: r.minute || undefined,
          confidence: Math.max(0.84, r.confidence),
        });
        lastScore = r;
      } else if (dh === 0 && da === 0) {
        // Advance baseline timestamp so the [prevTimeSec, currTimeSec] bracket stays tight!
        lastScore = r;
      }
      // If score seemingly decreased (e.g., VAR disallowed or replay of older clip), do NOT corrupt lastScore unless 2+ frames confirm
    } else {
      lastScore = r;
    }
  }

  return { transitions, homeTeam, awayTeam, lastValidScore: lastScore };
}

/**
 * Parses a broadcast match clock string ("34:12", "45+2'", "67'", "90+4", "HT", "İY", "FT", "MS")
 * into numeric match minutes (0..125) so we can distinguish First Half (0-45') vs Second Half (45'-90'+).
 */
export function parseMatchClockMinutes(minuteStr?: string): number | null {
  if (!minuteStr) return null;
  const s = minuteStr.trim().toUpperCase();
  if (!s || s.startsWith('-')) return null;
  if (/^(HT|İY|IY|DEVRE|HALF)/.test(s)) return 45;
  if (/^(FT|MS|SON|FULL)/.test(s)) return 90;
  // e.g. "45+2'" or "90+4"
  const added = s.match(/(\d{1,3})\s*\+\s*(\d{1,2})/);
  if (added) {
    const base = Number(added[1]);
    const extra = Number(added[2]);
    if (base >= 0 && base <= 125) return base + extra;
  }
  // e.g. "34:18"
  const mmss = s.match(/(\d{1,3})\s*:\s*(\d{2})/);
  if (mmss) {
    const mins = Number(mmss[1]);
    const secs = Number(mmss[2]);
    if (mins >= 0 && mins <= 130 && secs < 60) return Number((mins + secs / 60).toFixed(2));
  }
  // e.g. "67'" or "67"
  const plain = s.match(/(\d{1,3})/);
  if (plain) {
    const val = Number(plain[1]);
    if (val >= 0 && val <= 130) return val;
  }
  return null;
}

/**
 * Generates wide-interval strategic probe timestamps from START, FIRST HALF, HALFTIME (45'),
 * SECOND HALF, and END (90'+) of a match video (10–14 frames total, 1 fast OCR batch!).
 * Gives immediate ground-truth start score, half-time score, final score, and wide goal brackets.
 */
export function buildSmartMatchReconTimestamps(clipDuration: number): number[] {
  const dur = Math.max(2, clipDuration);
  const ratios =
    dur <= 180
      ? [0.02, 0.1, 0.22, 0.35, 0.48, 0.6, 0.72, 0.84, 0.92, 0.98]
      : dur <= 1800
        ? [0.02, 0.06, 0.13, 0.21, 0.30, 0.39, 0.46, 0.51, 0.57, 0.65, 0.73, 0.81, 0.88, 0.94, 0.985]
        : [
            0.015, 0.05, 0.1, 0.155, 0.21, 0.265, 0.32, 0.375, 0.43, 0.475, 0.52, 0.575, 0.63,
            0.685, 0.74, 0.795, 0.85, 0.9, 0.945, 0.985,
          ];

  const out: number[] = [];
  for (const r of ratios) {
    const t = Number(Math.max(0.25, Math.min(dur - 0.35, dur * r)).toFixed(2));
    if (out.length === 0 || t - out[out.length - 1] >= 0.8) {
      out.push(t);
    }
  }
  return out;
}

export interface MatchReconSummary {
  homeTeam: string;
  awayTeam: string;
  startReading: ScoreboardOcrReading | null;
  halfTimeReading: ScoreboardOcrReading | null;
  endReading: ScoreboardOcrReading | null;
  startScore: string | null;
  halfTimeScore: string | null;
  finalScore: string | null;
  matchStartSec: number;
  halfTimeSec: number | null;
  matchEndSec: number;
  expectedTotalGoals: number;
  expectedFirstHalfGoals: number | null;
  expectedSecondHalfGoals: number | null;
  scoreBrackets: ScoreChangeTransition[];
}

/**
 * Analyzes wide-interval start/middle/end top-left scoreboard readings using football domain rules
 * (90 min match = 45 min 1st half + 45 min 2nd half) to derive:
 * - True match start & end boundaries (ignoring pre-match / post-match non-scoreboard footage)
 * - Start score, Half-Time (45') score, and Final (90'+) score
 * - Exact mathematical goal quota (expectedTotalGoals, 1st half goals, 2nd half goals)
 * - Exact wide [prevTimeSec, currTimeSec] score-increase brackets for transcript verification & binary goal search!
 */
export function analyzeMatchReconReadings(
  readings: ScoreboardOcrReading[],
  clipDuration: number
): MatchReconSummary {
  const cleaned = smoothScoreboardReadings(readings);
  const { transitions, homeTeam, awayTeam } = extractScoreTransitionsFromReadings(cleaned);

  const validScored = cleaned.filter(
    (r) =>
      r.visible &&
      r.homeScore !== null &&
      r.awayScore !== null &&
      r.homeScore >= 0 &&
      r.homeScore <= 15 &&
      r.awayScore >= 0 &&
      r.awayScore <= 15
  );

  const startReading = validScored[0] ?? null;
  const endReading = validScored[validScored.length - 1] ?? null;

  // Detect Half-Time (45') boundary using actual match clock when readable, else video midpoint
  let halfTimeReading: ScoreboardOcrReading | null = null;
  let bestHtDist = Infinity;
  for (const r of validScored) {
    const mins = parseMatchClockMinutes(r.minute);
    if (mins !== null && mins >= 38 && mins <= 50) {
      const dist = Math.abs(mins - 45);
      if (dist < bestHtDist) {
        bestHtDist = dist;
        halfTimeReading = r;
      }
    }
  }
  if (!halfTimeReading && validScored.length >= 4) {
    // Fallback to reading closest to middle of match window if match clock wasn't visible
    const midSec =
      startReading && endReading
        ? (startReading.timeSec + endReading.timeSec) / 2
        : clipDuration / 2;
    let bestSecDist = Infinity;
    for (const r of validScored) {
      const d = Math.abs(r.timeSec - midSec);
      if (d < bestSecDist) {
        bestSecDist = d;
        halfTimeReading = r;
      }
    }
  }

  const startScore =
    startReading && startReading.homeScore !== null && startReading.awayScore !== null
      ? `${startReading.homeScore}-${startReading.awayScore}`
      : null;
  const halfTimeScore =
    halfTimeReading && halfTimeReading.homeScore !== null && halfTimeReading.awayScore !== null
      ? `${halfTimeReading.homeScore}-${halfTimeReading.awayScore}`
      : null;
  const finalScore =
    endReading && endReading.homeScore !== null && endReading.awayScore !== null
      ? `${endReading.homeScore}-${endReading.awayScore}`
      : null;

  const expectedTotalGoals =
    startReading &&
    endReading &&
    startReading.homeScore !== null &&
    startReading.awayScore !== null &&
    endReading.homeScore !== null &&
    endReading.awayScore !== null
      ? Math.max(
          0,
          endReading.homeScore - startReading.homeScore + (endReading.awayScore - startReading.awayScore)
        )
      : transitions.reduce((acc, t) => acc + t.goalsAdded, 0);

  let expectedFirstHalfGoals: number | null = null;
  let expectedSecondHalfGoals: number | null = null;
  if (
    startReading &&
    halfTimeReading &&
    endReading &&
    startReading.homeScore !== null &&
    startReading.awayScore !== null &&
    halfTimeReading.homeScore !== null &&
    halfTimeReading.awayScore !== null &&
    endReading.homeScore !== null &&
    endReading.awayScore !== null
  ) {
    const g1 =
      halfTimeReading.homeScore -
      startReading.homeScore +
      (halfTimeReading.awayScore - startReading.awayScore);
    const g2 =
      endReading.homeScore -
      halfTimeReading.homeScore +
      (endReading.awayScore - halfTimeReading.awayScore);
    if (g1 >= 0 && g2 >= 0) {
      expectedFirstHalfGoals = g1;
      expectedSecondHalfGoals = g2;
    }
  }

  return {
    homeTeam,
    awayTeam,
    startReading,
    halfTimeReading,
    endReading,
    startScore,
    halfTimeScore,
    finalScore,
    matchStartSec: startReading ? Math.max(0, startReading.timeSec - 5) : 0,
    halfTimeSec: halfTimeReading ? halfTimeReading.timeSec : null,
    matchEndSec: endReading ? Math.min(clipDuration, endReading.timeSec + 10) : clipDuration,
    expectedTotalGoals,
    expectedFirstHalfGoals,
    expectedSecondHalfGoals,
    scoreBrackets: transitions,
  };
}

/**
 * Analyzes chronological OCR readings to detect goals (score changes) and penalty/VAR/red-card events,
 * producing TimelineMarker highlights and MatchScorebugEvent items.
 */
export function detectHighlightsFromOcrReadings(
  readings: ScoreboardOcrReading[],
  existingBaseline: ScoreboardOcrReading | null,
  lang: Language
): {
  markers: TimelineMarker[];
  scorebugEvents: MatchScorebugEvent[];
  lastValidScore: ScoreboardOcrReading | null;
  homeTeam: string;
  awayTeam: string;
} {
  const cleaned = smoothScoreboardReadings(readings);
  const { transitions, homeTeam, awayTeam, lastValidScore } = extractScoreTransitionsFromReadings(
    cleaned,
    existingBaseline
  );
  const markers: TimelineMarker[] = [];
  const scorebugEvents: MatchScorebugEvent[] = [];

  // Record initial visible score baseline
  const firstVisibleScore = cleaned.find(
    (r) => r.visible && r.homeScore !== null && r.awayScore !== null
  );
  if (firstVisibleScore) {
    scorebugEvents.push({
      timeSec: Number(firstVisibleScore.timeSec.toFixed(2)),
      minute: firstVisibleScore.minute || "0'",
      homeScore: firstVisibleScore.homeScore!,
      awayScore: firstVisibleScore.awayScore!,
    });
  }

  for (const tr of transitions) {
    const scoreStr = `${tr.newHome}-${tr.newAway}`;
    const minTag = tr.minute ? ` (${tr.minute})` : '';
    const teamTag = homeTeam && awayTeam ? ` · ${homeTeam} ${scoreStr} ${awayTeam}` : ` ${scoreStr}`;
    // Broadcast scoreboards update ~6-10s AFTER the ball crosses the line; anchor trigger slightly earlier
    const estimatedTrigger = Number(Math.max(tr.prevTimeSec, tr.currTimeSec - 6).toFixed(2));
    markers.push({
      id: `mk_hl_goal_${Math.round(estimatedTrigger * 100)}_${Math.random().toString(36).slice(2, 5)}`,
      time: estimatedTrigger,
      triggerTime: estimatedTrigger,
      label: `${lang === 'tr' ? 'GOL' : 'GOAL'}${teamTag}${minTag}`,
      color: '#10B981',
      kind: 'highlight',
      eventType: 'goal',
      scoreSnapshot: scoreStr,
    });
    scorebugEvents.push({
      timeSec: Number(tr.currTimeSec.toFixed(2)),
      minute: tr.minute || `${Math.max(1, Math.round(tr.currTimeSec / 60))}'`,
      homeScore: tr.newHome,
      awayScore: tr.newAway,
      eventType: 'goal',
      eventLabel: lang === 'tr' ? 'GOL!' : 'GOAL!',
    });
  }

  let lastGoalBannerTime = -999;
  let lastPenaltyTime = -999;
  let lastVarTime = -999;

  for (const r of cleaned) {
    if (!r.visible) continue;
    const hasScore = r.homeScore !== null && r.awayScore !== null;
    const rawUpper = r.rawText.toUpperCase();
    const isGoalGraphic = r.eventType === 'goal' || /\b(GOL|GOAL)\b/.test(rawUpper);
    const isPenaltyGraphic =
      r.eventType === 'penalty' || /\b(PEN|PENALTI|PENALTY)\b/.test(rawUpper);
    const isVarGraphic = r.eventType === 'var' || /\bVAR\b/.test(rawUpper);
    const isRedGraphic = r.eventType === 'red_card' || /\b(RED\s*CARD|KIRMIZI)\b/.test(rawUpper);

    if (
      isGoalGraphic &&
      r.timeSec - lastGoalBannerTime > 18 &&
      !markers.some((m) => m.eventType === 'goal' && Math.abs((m.triggerTime ?? m.time) - r.timeSec) <= 22)
    ) {
      lastGoalBannerTime = r.timeSec;
      const scoreStr = hasScore ? `${r.homeScore}-${r.awayScore}` : undefined;
      const minTag = r.minute ? ` (${r.minute})` : '';
      markers.push({
        id: `mk_hl_goalb_${Math.round(r.timeSec * 100)}_${Math.random().toString(36).slice(2, 5)}`,
        time: Number(r.timeSec.toFixed(2)),
        triggerTime: Number(r.timeSec.toFixed(2)),
        label: `${lang === 'tr' ? 'GOL' : 'GOAL'}${scoreStr ? ` ${scoreStr}` : ''}${minTag}`,
        color: '#10B981',
        kind: 'highlight',
        eventType: 'goal',
        scoreSnapshot: scoreStr,
      });
    }

    if (isPenaltyGraphic && r.timeSec - lastPenaltyTime > 15) {
      lastPenaltyTime = r.timeSec;
      const minTag = r.minute ? ` (${r.minute})` : '';
      markers.push({
        id: `mk_hl_pen_${Math.round(r.timeSec * 100)}_${Math.random().toString(36).slice(2, 5)}`,
        time: Number(r.timeSec.toFixed(2)),
        triggerTime: Number(r.timeSec.toFixed(2)),
        label: `${lang === 'tr' ? 'PENALTI' : 'PENALTY'}${minTag}`,
        color: '#F59E0B',
        kind: 'highlight',
        eventType: 'penalty',
        scoreSnapshot: hasScore ? `${r.homeScore}-${r.awayScore}` : undefined,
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
    } else if ((isVarGraphic || isRedGraphic) && r.timeSec - lastVarTime > 15) {
      lastVarTime = r.timeSec;
      const evType: MatchEventType = isRedGraphic ? 'red_card' : 'var';
      const minTag = r.minute ? ` (${r.minute})` : '';
      markers.push({
        id: `mk_hl_${evType}_${Math.round(r.timeSec * 100)}_${Math.random().toString(36).slice(2, 5)}`,
        time: Number(r.timeSec.toFixed(2)),
        triggerTime: Number(r.timeSec.toFixed(2)),
        label: `${
          evType === 'red_card' ? (lang === 'tr' ? 'KIRMIZI KART' : 'RED CARD') : 'VAR'
        }${minTag}`,
        color: '#F43F5E',
        kind: 'highlight',
        eventType: evType,
      });
    }
  }

  return {
    markers,
    scorebugEvents,
    lastValidScore,
    homeTeam,
    awayTeam,
  };
}

/**
 * Samples a video clip across its duration (or at exact `customTimestamps` for fine-grained goal pinpointing)
 * and crops the top-left (or chosen corner) scoreboard ROI from EVERY requested timestamp.
 * IMPORTANT: Never drops frames via coarse luminance diff, because a single digit changing from 0->1
 * changes <1% of ROI pixels and would otherwise miss goals!
 */
export async function sampleScoreboardFramesFromVideo(params: {
  videoUrl: string;
  sourceVideo?: HTMLVideoElement | null;
  clipStartTime: number;
  sourceOffset: number;
  clipDuration: number;
  clipSpeed: number;
  corner?: ScoreboardCorner;
  intervalSec: number;
  maxSamples?: number;
  customTimestamps?: number[]; // local clip seconds for targeted fine refinement
  onProgress?: (pct: number) => void;
  onError?: (message: string) => void;
}): Promise<Array<{ timeSec: number; mimeType: 'image/jpeg'; data: string }>> {
  const {
    videoUrl,
    sourceVideo,
    clipStartTime,
    sourceOffset,
    clipDuration,
    clipSpeed,
    corner = 'top-left',
    intervalSec,
    maxSamples = 44,
    customTimestamps,
    onProgress,
    onError,
  } = params;

  const hasValidDims = (v: HTMLVideoElement | null | undefined): v is HTMLVideoElement =>
    Boolean(v && v.videoWidth > 0 && Number.isFinite(v.duration) && v.duration > 0);
  const borrowed = sourceVideo && sourceVideo.readyState >= 1 && hasValidDims(sourceVideo) ? sourceVideo : null;
  const video = borrowed ?? document.createElement('video');
  const prevTime = borrowed ? borrowed.currentTime : 0;
  const prevMuted = borrowed ? borrowed.muted : true;
  if (borrowed) {
    if (!borrowed.paused) borrowed.pause();
    borrowed.muted = true;
  } else {
    video.muted = true;
    video.playsInline = true;
    video.preload = 'metadata';
    video.src = videoUrl;
  }
  const scheme = videoUrl.split(':')[0] || 'unknown';
  const borrowedState = sourceVideo
    ? `borrowedReady=${sourceVideo.readyState},borrowedSize=${sourceVideo.videoWidth}x${sourceVideo.videoHeight},borrowedDur=${sourceVideo.duration}`
    : 'borrowed=none';
  let loadFailureReason = '';

  const formatMediaErr = (): string => {
    const code = video.error?.code;
    const msg = video.error?.message;
    const codeName =
      code === 1
        ? 'MEDIA_ERR_ABORTED'
        : code === 2
          ? 'MEDIA_ERR_NETWORK'
          : code === 3
            ? 'MEDIA_ERR_DECODE'
            : code === 4
              ? 'MEDIA_ERR_SRC_NOT_SUPPORTED'
              : code != null
                ? `code=${code}`
                : 'no-error-code';
    return msg ? `${codeName}: ${msg}` : codeName;
  };

  try {
    if (!borrowed) {
      await new Promise<void>((resolve) => {
        if (video.readyState >= 1 && hasValidDims(video)) {
          resolve();
          return;
        }
        let settled = false;
        const cleanup = () => {
          clearTimeout(timer);
          video.removeEventListener('loadedmetadata', onReady);
          video.removeEventListener('loadeddata', onReady);
          video.removeEventListener('canplay', onReady);
          video.removeEventListener('error', onErr);
        };
        const finish = (reason?: string) => {
          if (settled) return;
          settled = true;
          if (reason) loadFailureReason = reason;
          cleanup();
          resolve();
        };
        const onReady = () => {
          if (hasValidDims(video)) finish();
        };
        const onErr = () => finish(`video error (${formatMediaErr()}, ${borrowedState})`);
        const timer = setTimeout(
          () =>
            finish(
              `timeout 12s (scheme=${scheme}, readyState=${video.readyState}, size=${video.videoWidth}x${video.videoHeight}, dur=${video.duration}, ${borrowedState})`
            ),
          12000
        );
        video.addEventListener('loadedmetadata', onReady);
        video.addEventListener('loadeddata', onReady);
        video.addEventListener('canplay', onReady);
        video.addEventListener('error', onErr);
        video.load();
      });
    }

    if (!video.videoWidth || !Number.isFinite(video.duration) || !video.duration) {
      onError?.(
        loadFailureReason ||
          `missing dimensions/duration (scheme=${scheme}, readyState=${video.readyState}, size=${video.videoWidth}x${video.videoHeight}, dur=${video.duration}, ${borrowedState})`
      );
      return [];
    }

    let timestamps: number[] = [];
    if (Array.isArray(customTimestamps) && customTimestamps.length > 0) {
      timestamps = customTimestamps
        .map((t) => Math.max(0.1, Math.min(Math.max(0.1, clipDuration - 0.15), t)))
        .sort((a, b) => a - b);
    } else {
      const safeMax = Math.max(4, Math.min(56, maxSamples));
      const effStep = Math.max(Math.max(1.5, intervalSec), clipDuration / Math.max(1, safeMax - 1));
      for (let local = 0.5; local < clipDuration - 0.3; local += effStep) {
        timestamps.push(Number(local.toFixed(2)));
        if (timestamps.length >= safeMax - 1) break;
      }
      const endSample = Math.max(0.25, Number((clipDuration - 0.6).toFixed(2)));
      if (timestamps.length === 0 || endSample - timestamps[timestamps.length - 1] > 1.5) {
        timestamps.push(endSample);
      }
    }

    const sampled: Array<{ timeSec: number; mimeType: 'image/jpeg'; data: string }> = [];
    let seekFailures = 0;

    for (let i = 0; i < timestamps.length; i++) {
      const local = timestamps[i];
      const srcTime = Math.max(0, Math.min(video.duration - 0.05, sourceOffset + local * clipSpeed));
      let didSeek = Math.abs(video.currentTime - srcTime) < 0.08 && video.readyState >= 2;
      if (!didSeek) {
        await new Promise<void>((resolve) => {
          let settled = false;
          const cleanup = () => {
            clearTimeout(seekTimer);
            video.removeEventListener('seeked', onSeeked);
            video.removeEventListener('error', onErr);
          };
          const finish = (ok: boolean) => {
            if (settled) return;
            settled = true;
            didSeek = ok;
            cleanup();
            resolve();
          };
          const onSeeked = () => finish(true);
          const onErr = () => finish(false);
          const seekTimer = setTimeout(() => finish(Math.abs(video.currentTime - srcTime) <= 2.5), 3500);
          video.addEventListener('seeked', onSeeked);
          video.addEventListener('error', onErr);
          try {
            video.currentTime = srcTime;
          } catch {
            finish(false);
          }
        });
        // Give the browser decoder one animation frame to paint the decoded video frame before canvas draw
        await new Promise<void>((r) => {
          if (typeof requestAnimationFrame === 'function') {
            requestAnimationFrame(() => setTimeout(r, 20));
          } else {
            setTimeout(r, 35);
          }
        });
      }

      if (didSeek && video.readyState >= 2 && Math.abs(video.currentTime - srcTime) <= 3.5) {
        const cropped = cropScoreboardRoiFromVideo(video, corner);
        if (cropped) {
          sampled.push({
            timeSec: Number((clipStartTime + local).toFixed(2)),
            mimeType: cropped.mimeType,
            data: cropped.data,
          });
        }
      } else {
        seekFailures++;
      }
      onProgress?.(Math.round(((i + 1) / timestamps.length) * 100));
    }

    if (sampled.length === 0) {
      onError?.(
        `0/${timestamps.length} frames decoded (seekFailures=${seekFailures}, readyState=${video.readyState}, ${formatMediaErr()})`
      );
    }
    return sampled;
  } finally {
    if (borrowed) {
      try {
        borrowed.muted = prevMuted;
        if (Number.isFinite(prevTime)) borrowed.currentTime = prevTime;
      } catch {
        // ignore restore errors
      }
    } else {
      video.removeAttribute('src');
      video.load();
    }
  }
}

/**
 * Fast browser-local visual scene cut detector (zero API cost).
 * Computes RGB frame differences on a 32x18 grid to locate camera cuts / scene transitions.
 */
export async function detectVisualSceneCuts(params: {
  videoUrl: string;
  clipStartTime: number;
  sourceOffset: number;
  clipDuration: number;
  clipSpeed: number;
  lang: Language;
  onProgress?: (pct: number) => void;
}): Promise<DirectorSceneCut[]> {
  const { videoUrl, clipStartTime, sourceOffset, clipDuration, clipSpeed, lang, onProgress } =
    params;

  const video = document.createElement('video');
  video.src = videoUrl;
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';

  await new Promise<void>((resolve) => {
    video.onloadeddata = () => resolve();
    video.onerror = () => resolve();
    setTimeout(resolve, 4000);
  });

  if (!video.videoWidth || !video.duration) return [];

  const gridW = 32;
  const gridH = 18;
  const canvas = document.createElement('canvas');
  canvas.width = gridW;
  canvas.height = gridH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return [];

  const stepSec = Math.max(0.5, Math.min(1.5, clipDuration / 48));
  const samples: Array<{ local: number; pixels: Uint8ClampedArray }> = [];

  const totalSteps = Math.max(2, Math.floor(clipDuration / stepSec));
  for (let i = 0; i <= totalSteps; i++) {
    const local = Math.min(clipDuration - 0.05, i * stepSec);
    const srcTime = Math.max(0, Math.min(video.duration - 0.05, sourceOffset + local * clipSpeed));
    video.currentTime = srcTime;
    await new Promise<void>((resolve) => {
      const done = () => {
        video.removeEventListener('seeked', done);
        resolve();
      };
      video.addEventListener('seeked', done);
      setTimeout(done, 450);
    });
    ctx.drawImage(video, 0, 0, gridW, gridH);
    const data = ctx.getImageData(0, 0, gridW, gridH).data;
    samples.push({ local, pixels: new Uint8ClampedArray(data) });
    onProgress?.(Math.round(((i + 1) / (totalSteps + 1)) * 100));
  }

  video.src = '';
  video.load();

  const diffs: Array<{ local: number; score: number }> = [];
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1].pixels;
    const b = samples[i].pixels;
    let total = 0;
    for (let p = 0; p < a.length; p += 4) {
      total += Math.abs(a[p] - b[p]) + Math.abs(a[p + 1] - b[p + 1]) + Math.abs(a[p + 2] - b[p + 2]);
    }
    const meanDiff = total / ((a.length / 4) * 3 * 255);
    diffs.push({ local: samples[i].local, score: meanDiff });
  }

  if (diffs.length === 0) return [];
  const avg = diffs.reduce((acc, d) => acc + d.score, 0) / diffs.length;
  const threshold = Math.max(0.16, avg * 1.85);

  const palette = ['#38BDF8', '#A78BFA', '#F59E0B', '#2DD4BF', '#FB7185'];
  const cuts: DirectorSceneCut[] = [];
  let lastCutLocal = -2.0;

  for (const d of diffs) {
    if (d.score >= threshold && d.local - lastCutLocal >= 1.5) {
      lastCutLocal = d.local;
      const idx = cuts.length + 1;
      cuts.push({
        id: `sc_cut_${Math.round((clipStartTime + d.local) * 100)}_${idx}`,
        timeSec: Number((clipStartTime + d.local).toFixed(2)),
        label: lang === 'tr' ? `Sahne ${idx + 1}` : `Scene ${idx + 1}`,
        source: 'scene_detect',
        color: palette[idx % palette.length],
      });
    }
  }

  return cuts;
}

/**
 * Unifies all Director Overlay scene cuts & timings from:
 * 1) Video clip transition / cut boundaries
 * 2) Detected visual scene cuts (`project.directorSceneCuts`)
 * 3) Auto-Edit Director plan shots (`generatedPlan`)
 * 4) Match highlight markers (`project.markers` with `kind === 'highlight'`)
 */
export function buildUnifiedDirectorCuts(
  project: ProjectState,
  generatedPlan: AutoEditPlan | null,
  lang: Language
): DirectorSceneCut[] {
  const result: DirectorSceneCut[] = [];
  const videoTrackIds = new Set(project.tracks.filter((tr) => tr.type === 'video').map((tr) => tr.id));

  // 1. Video clip start/transition boundaries
  const vClips = project.clips
    .filter((c) => videoTrackIds.has(c.trackId))
    .sort((a, b) => a.startTime - b.startTime);

  vClips.forEach((clip, idx) => {
    const hasTrans = clip.transitionIn && clip.transitionIn !== 'none';
    result.push({
      id: `clip_cut_${clip.id}`,
      timeSec: Number(clip.startTime.toFixed(2)),
      endTimeSec: Number((clip.startTime + clip.duration).toFixed(2)),
      label: hasTrans
        ? `S${idx + 1} · ${clip.transitionIn.replace(/_/g, ' ')}`
        : `${lang === 'tr' ? 'Sahne' : 'Shot'} ${idx + 1} · ${clip.name.slice(0, 14)}`,
      source: 'clip_cut',
      transition: clip.transitionIn,
      color: hasTrans ? '#A78BFA' : '#38BDF8',
    });
  });

  // 2. Stored visual scene cuts
  for (const sc of project.directorSceneCuts ?? []) {
    if (!result.some((r) => Math.abs(r.timeSec - sc.timeSec) < 0.35)) {
      result.push(sc);
    }
  }

  // 3. Auto-Edit Director Plan timings (if generated)
  if (generatedPlan && generatedPlan.shots.length > 0) {
    let cursor = 0;
    generatedPlan.shots.forEach((shot, idx) => {
      const t = Number(cursor.toFixed(2));
      if (!result.some((r) => Math.abs(r.timeSec - t) < 0.35)) {
        result.push({
          id: `plan_shot_${idx}`,
          timeSec: t,
          endTimeSec: Number((cursor + shot.durationSec).toFixed(2)),
          label: shot.actLabel || `${lang === 'tr' ? 'Plan' : 'Act'} ${idx + 1}`,
          source: 'edit_plan',
          transition: shot.transitionIn,
          color: '#C084FC',
          eventType: shot.eventType,
          scoreLabel: shot.scoreDisplay,
        });
      }
      cursor += Math.max(0.5, shot.durationSec);
    });
  }

  // 4. Highlight markers (Goal / Penalty / VAR)
  for (const mk of project.markers) {
    if (mk.kind === 'highlight' || mk.eventType) {
      result.push({
        id: `hl_cut_${mk.id}`,
        timeSec: Number(mk.time.toFixed(2)),
        label: mk.label,
        source: 'highlight',
        color: mk.color || '#10B981',
        eventType: mk.eventType,
        scoreLabel: mk.scoreSnapshot,
      });
    }
  }

  return result.sort((a, b) => a.timeSec - b.timeSec);
}
