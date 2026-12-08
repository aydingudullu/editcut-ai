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

export interface ScoreboardRoiBox {
  nx: number; // normalized 0..1 x
  ny: number; // normalized 0..1 y
  nw: number; // normalized 0..1 width
  nh: number; // normalized 0..1 height
}

/**
 * Returns the normalized bounding box for the target broadcast scoreboard corner.
 * Default is bottom-left (per football match broadcast overlays) with support for all 4 corners.
 */
export function getScoreboardRoiBox(corner: ScoreboardCorner): ScoreboardRoiBox {
  switch (corner) {
    case 'bottom-right':
      return { nx: 0.54, ny: 0.74, nw: 0.44, nh: 0.24 };
    case 'top-left':
      return { nx: 0.02, ny: 0.03, nw: 0.44, nh: 0.22 };
    case 'top-right':
      return { nx: 0.54, ny: 0.03, nw: 0.44, nh: 0.22 };
    case 'bottom-left':
    default:
      return { nx: 0.02, ny: 0.74, nw: 0.44, nh: 0.24 };
  }
}

export interface CroppedRoiFrame {
  mimeType: 'image/jpeg';
  data: string;
  lumaSignature: Uint8Array;
}

/**
 * Crops the scoreboard ROI from a decoded HTMLVideoElement frame onto an offscreen canvas
 * with mild contrast boost for crisp OCR digit recognition, plus a 16x8 luminance signature.
 */
export function cropScoreboardRoiFromVideo(
  video: HTMLVideoElement,
  corner: ScoreboardCorner
): CroppedRoiFrame | null {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh || video.readyState < 2) return null;

  const box = getScoreboardRoiBox(corner);
  const sx = Math.floor(box.nx * vw);
  const sy = Math.floor(box.ny * vh);
  const sw = Math.max(32, Math.floor(box.nw * vw));
  const sh = Math.max(24, Math.floor(box.nh * vh));

  const outW = 420;
  const outH = Math.max(96, Math.round((sh / sw) * outW));

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.filter = 'contrast(1.18) saturate(1.06)';
  ctx.drawImage(video, sx, sy, sw, sh, 0, 0, outW, outH);
  ctx.filter = 'none';

  const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
  const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;

  // Compact 16x8 grayscale signature for fast client-side pixel-diff gating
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
 * Sends a batch of cropped scoreboard ROI frames directly to browser-reachable Ollama first
 * (works for both localhost and HTTPS tunnels), falling back to /api/ai/scoreboard-ocr.
 */
export async function requestScoreboardOcrBatch(params: {
  frames: Array<{ timeSec: number; mimeType: 'image/jpeg'; data: string }>;
  corner: ScoreboardCorner;
  language: Language;
  provider: AiProviderId;
  ollamaModel?: string;
  ollamaBaseUrl?: string;
}): Promise<{ engine: string; modelUsed: string; readings: ScoreboardOcrReading[] }> {
  if (params.provider === 'ollama' && params.ollamaBaseUrl) {
    try {
      const batch = params.frames.slice(0, 6);
      const res = await callOllamaDirectJson({
        baseUrl: params.ollamaBaseUrl,
        model: params.ollamaModel || 'llama3.2-vision',
        systemPrompt:
          'You are a sports broadcast scoreboard OCR reader. Read ONLY visible team codes, scores, clock minute, and event banners (goal/penalty/var/red_card). Never hallucinate. Return strictly valid JSON: {"readings":[{"timeSec":0,"visible":true,"homeTeam":"GS","awayTeam":"FB","homeScore":1,"awayScore":0,"minute":"24\'","eventType":"none","rawText":"GS 1-0 FB 24\'"}]}',
        userPrompt: `Read the ${params.corner} scoreboard corner in these ${batch.length} cropped frames at timestamps (seconds): ${batch
          .map((f) => f.timeSec.toFixed(1))
          .join(', ')}.`,
        imagesBase64: batch.map((f) => f.data),
      });
      const rawReadings = Array.isArray(res.json.readings)
        ? (res.json.readings as ScoreboardOcrReading[])
        : [];
      if (rawReadings.length > 0) {
        return {
          engine: 'ollama',
          modelUsed: res.modelUsed,
          readings: rawReadings,
        };
      }
    } catch {
      // Fall through to server proxy
    }
  }

  const resp = await fetch('/api/ai/scoreboard-ocr', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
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
  return {
    engine: data.engine ?? params.provider,
    modelUsed: data.modelUsed ?? 'gemini-4-hydrogen',
    readings: Array.isArray(data.readings) ? data.readings : [],
  };
}

/**
 * Analyzes chronological OCR readings to detect goals (score changes) and penalty/VAR events,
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
  const sorted = [...readings].sort((a, b) => a.timeSec - b.timeSec);
  const markers: TimelineMarker[] = [];
  const scorebugEvents: MatchScorebugEvent[] = [];

  let lastScore: ScoreboardOcrReading | null = existingBaseline;
  let homeTeam = existingBaseline?.homeTeam || 'HOME';
  let awayTeam = existingBaseline?.awayTeam || 'AWAY';
  let lastPenaltyTime = -999;
  let lastVarTime = -999;

  for (const r of sorted) {
    if (!r.visible) continue;
    if (r.homeTeam) homeTeam = r.homeTeam;
    if (r.awayTeam) awayTeam = r.awayTeam;

    const hasScore = r.homeScore !== null && r.awayScore !== null;
    const rawUpper = r.rawText.toUpperCase();
    const isPenaltyGraphic =
      r.eventType === 'penalty' || /\b(PEN|PENALTI|PENALTY)\b/.test(rawUpper);
    const isGoalGraphic = r.eventType === 'goal' || /\b(GOL|GOAL)\b/.test(rawUpper);
    const isVarGraphic = r.eventType === 'var' || /\bVAR\b/.test(rawUpper);
    const isRedGraphic = r.eventType === 'red_card';

    if (hasScore) {
      const prevTotal =
        lastScore && lastScore.homeScore !== null && lastScore.awayScore !== null
          ? lastScore.homeScore + lastScore.awayScore
          : null;
      const curTotal = r.homeScore! + r.awayScore!;
      const scoreChanged =
        prevTotal !== null &&
        (r.homeScore !== lastScore!.homeScore || r.awayScore !== lastScore!.awayScore) &&
        curTotal >= prevTotal;

      if (scoreChanged || (isGoalGraphic && (!lastScore || Math.abs(r.timeSec - lastScore.timeSec) > 8))) {
        const scoreStr = `${r.homeScore}-${r.awayScore}`;
        const minTag = r.minute ? ` (${r.minute})` : '';
        const teamTag = homeTeam && awayTeam ? ` · ${homeTeam} ${scoreStr} ${awayTeam}` : ` ${scoreStr}`;
        markers.push({
          id: `mk_hl_goal_${Math.round(r.timeSec * 100)}_${Math.random().toString(36).slice(2, 5)}`,
          time: Number(r.timeSec.toFixed(2)),
          label: `${lang === 'tr' ? 'GOL' : 'GOAL'}${teamTag}${minTag}`,
          color: '#10B981',
          kind: 'highlight',
          eventType: 'goal',
          scoreSnapshot: scoreStr,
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
      lastScore = r;
    }

    if (isPenaltyGraphic && r.timeSec - lastPenaltyTime > 10) {
      lastPenaltyTime = r.timeSec;
      const minTag = r.minute ? ` (${r.minute})` : '';
      markers.push({
        id: `mk_hl_pen_${Math.round(r.timeSec * 100)}_${Math.random().toString(36).slice(2, 5)}`,
        time: Number(r.timeSec.toFixed(2)),
        label: `${lang === 'tr' ? 'PENALTI' : 'PENALTY'}${minTag}`,
        color: '#F59E0B',
        kind: 'highlight',
        eventType: 'penalty',
        scoreSnapshot:
          r.homeScore !== null && r.awayScore !== null ? `${r.homeScore}-${r.awayScore}` : undefined,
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
    } else if ((isVarGraphic || isRedGraphic) && r.timeSec - lastVarTime > 10) {
      lastVarTime = r.timeSec;
      const evType: MatchEventType = isRedGraphic ? 'red_card' : 'var';
      const minTag = r.minute ? ` (${r.minute})` : '';
      markers.push({
        id: `mk_hl_${evType}_${Math.round(r.timeSec * 100)}_${Math.random().toString(36).slice(2, 5)}`,
        time: Number(r.timeSec.toFixed(2)),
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
    lastValidScore: lastScore,
    homeTeam,
    awayTeam,
  };
}

/**
 * Samples a video clip across its duration at `intervalSec` (capped at maxSamples for responsiveness)
 * and crops the target scoreboard ROI from each frame.
 */
export async function sampleScoreboardFramesFromVideo(params: {
  videoUrl: string;
  clipStartTime: number;
  sourceOffset: number;
  clipDuration: number;
  clipSpeed: number;
  corner: ScoreboardCorner;
  intervalSec: number;
  maxSamples?: number;
  onProgress?: (pct: number) => void;
}): Promise<Array<{ timeSec: number; mimeType: 'image/jpeg'; data: string }>> {
  const {
    videoUrl,
    clipStartTime,
    sourceOffset,
    clipDuration,
    clipSpeed,
    corner,
    intervalSec,
    maxSamples = 20,
    onProgress,
  } = params;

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

  const effStep = Math.max(intervalSec, clipDuration / Math.max(1, maxSamples));
  const timestamps: number[] = [];
  for (let local = 0.25; local < clipDuration - 0.1; local += effStep) {
    timestamps.push(local);
    if (timestamps.length >= maxSamples) break;
  }
  if (timestamps.length === 0) timestamps.push(Math.min(0.25, clipDuration / 2));

  const sampled: Array<{ timeSec: number; mimeType: 'image/jpeg'; data: string }> = [];
  let prevSig: Uint8Array | null = null;

  for (let i = 0; i < timestamps.length; i++) {
    const local = timestamps[i];
    const srcTime = Math.max(0, Math.min(video.duration - 0.05, sourceOffset + local * clipSpeed));
    video.currentTime = srcTime;
    await new Promise<void>((resolve) => {
      const done = () => {
        video.removeEventListener('seeked', done);
        resolve();
      };
      video.addEventListener('seeked', done);
      setTimeout(done, 700);
    });

    const cropped = cropScoreboardRoiFromVideo(video, corner);
    if (cropped) {
      // Keep first frame, last frame, or any frame where scoreboard ROI visibly changed (> 1.6% delta)
      const delta = computeRoiDelta(prevSig, cropped.lumaSignature);
      if (i === 0 || i === timestamps.length - 1 || delta > 0.016) {
        sampled.push({
          timeSec: Number((clipStartTime + local).toFixed(2)),
          mimeType: cropped.mimeType,
          data: cropped.data,
        });
        prevSig = cropped.lumaSignature;
      }
    }
    onProgress?.(Math.round(((i + 1) / timestamps.length) * 60));
  }

  video.src = '';
  video.load();
  return sampled;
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
