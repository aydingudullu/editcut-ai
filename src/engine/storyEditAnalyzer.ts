import {
  AiProviderId,
  AutoEditPlan,
  AutoEditShotSpec,
  CaptionWord,
  EditPacing,
  Language,
  MediaAsset,
  TimelineMarker,
  TrailerTemplateId,
} from '../types/studio';
import { TRAILER_TEMPLATES, buildLocalAutoEditPlan } from './trailerTemplateEngine';
import { callOllamaDirectJson } from './ollamaClient';

export interface StoryBeatCandidate {
  beatType: 'hook' | 'setup' | 'dialogue' | 'turning_point' | 'action' | 'climax' | 'resolution';
  triggerTime: number;
  startTime: number;
  endTime: number;
  title: string;
  intensity: number; // 0..1
  quote?: string;
}

interface TranscriptChunkLine {
  startTime: number;
  endTime: number;
  text: string;
}

function groupWordsToStoryLines(words: CaptionWord[], totalDuration: number): TranscriptChunkLine[] {
  const active = words
    .filter((w) => !w.cut && w.text.trim().length > 0 && w.startTime >= 0 && w.startTime <= totalDuration + 2)
    .slice()
    .sort((a, b) => a.startTime - b.startTime);

  const lines: TranscriptChunkLine[] = [];
  let cur: CaptionWord[] = [];
  for (const w of active) {
    if (cur.length === 0) {
      cur.push(w);
      continue;
    }
    const first = cur[0];
    const prev = cur[cur.length - 1];
    const gap = w.startTime - prev.endTime;
    const span = w.endTime - first.startTime;
    if (gap > 1.8 || span > 7.5 || cur.length >= 22) {
      lines.push({
        startTime: Number(first.startTime.toFixed(2)),
        endTime: Number(Math.max(first.startTime + 0.4, prev.endTime).toFixed(2)),
        text: cur.map((x) => x.text).join(' ').trim(),
      });
      cur = [w];
    } else {
      cur.push(w);
    }
  }
  if (cur.length > 0) {
    const first = cur[0];
    const last = cur[cur.length - 1];
    lines.push({
      startTime: Number(first.startTime.toFixed(2)),
      endTime: Number(Math.max(first.startTime + 0.4, last.endTime).toFixed(2)),
      text: cur.map((x) => x.text).join(' ').trim(),
    });
  }
  return lines;
}

function extractWaveformStoryPeaks(
  waveform: number[] | undefined,
  duration: number,
  bucketCount: number
): Array<{ timeSec: number; intensity: number }> {
  if (!waveform || waveform.length < 16 || duration <= 0) return [];
  const safeBuckets = Math.max(4, Math.min(32, bucketCount));
  const step = Math.max(1, Math.floor(waveform.length / safeBuckets));
  const peaks: Array<{ timeSec: number; intensity: number }> = [];

  for (let b = 0; b < safeBuckets; b++) {
    const startIdx = b * step;
    const endIdx = Math.min(waveform.length, startIdx + step);
    let bestVal = -1;
    let bestIdx = startIdx;
    for (let i = startIdx; i < endIdx; i++) {
      const val = Number(waveform[i]) || 0;
      if (val > bestVal) {
        bestVal = val;
        bestIdx = i;
      }
    }
    if (bestVal > 0.12) {
      peaks.push({
        timeSec: Number(((bestIdx / waveform.length) * duration).toFixed(2)),
        intensity: Number(Math.min(1, bestVal).toFixed(3)),
      });
    }
  }
  return peaks;
}

async function analyzeStoryTranscriptChunks(params: {
  templateId: TrailerTemplateId;
  lines: TranscriptChunkLine[];
  totalDuration: number;
  targetDurationSec: number;
  prompt: string;
  lang: Language;
  provider: AiProviderId;
  ollamaModel?: string;
  ollamaBaseUrl?: string;
  audioPeaks: Array<{ timeSec: number; intensity: number }>;
  onProgress?: (pct: number, stage: string) => void;
}): Promise<StoryBeatCandidate[]> {
  const { lines, totalDuration } = params;
  if (lines.length === 0) return [];

  // Split transcript into manageable chunks (~120 lines per chunk, max 6 chunks for speed)
  const maxLinesPerChunk = 120;
  const rawChunks: TranscriptChunkLine[][] = [];
  for (let i = 0; i < lines.length; i += maxLinesPerChunk) {
    rawChunks.push(lines.slice(i, i + maxLinesPerChunk));
  }
  const chunks = rawChunks.slice(0, 8);
  const collected: StoryBeatCandidate[] = [];

  for (let idx = 0; idx < chunks.length; idx++) {
    const chunk = chunks[idx];
    const pct = Math.min(82, 18 + Math.round(((idx + 1) / chunks.length) * 60));
    params.onProgress?.(
      pct,
      params.lang === 'tr'
        ? `Hikaye & sahne analizi (Bölüm ${idx + 1}/${chunks.length})...`
        : `Story & scene beat analysis (Part ${idx + 1}/${chunks.length})...`
    );

    const chunkStart = chunk[0]?.startTime ?? 0;
    const chunkEnd = chunk[chunk.length - 1]?.endTime ?? totalDuration;
    const localPeaks = params.audioPeaks
      .filter((p) => p.timeSec >= chunkStart - 5 && p.timeSec <= chunkEnd + 5)
      .slice(0, 14);

    let rawBeats: Array<Record<string, unknown>> = [];

    if (params.provider === 'ollama') {
      try {
        const block = chunk
          .map((s) => `[${s.startTime.toFixed(1)}s - ${s.endTime.toFixed(1)}s] ${s.text}`)
          .join('\n');
        const res = await callOllamaDirectJson({
          baseUrl: params.ollamaBaseUrl || 'http://127.0.0.1:11434',
          model: params.ollamaModel || 'llama3.2',
          systemPrompt:
            'You are a master film trailer & video summary editor. Extract the most compelling dramatic beats, turning points, emotional lines, and climax moments with exact startTime/endTime timestamps. Return strictly valid JSON.',
          userPrompt: `Template: ${params.templateId}. Target reel duration: ${params.targetDurationSec}s. Part ${idx + 1}/${chunks.length} of ${totalDuration.toFixed(1)}s video. User note: "${params.prompt}".
Audio peaks: ${JSON.stringify(localPeaks)}
TRANSCRIPT:
${block}
Return ONLY JSON: {"beats":[{"beatType":"hook|setup|dialogue|turning_point|action|climax|resolution","triggerTime":12.5,"startTime":8.5,"endTime":18.5,"title":"...","intensity":0.9,"quote":"..."}]}`,
        });
        if (Array.isArray(res.json.beats)) {
          rawBeats = res.json.beats as Array<Record<string, unknown>>;
        } else if (Array.isArray(res.json.events)) {
          rawBeats = res.json.events as Array<Record<string, unknown>>;
        }
      } catch {
        // Fallback to server proxy below
      }
    }

    if (rawBeats.length === 0) {
      try {
        const resp = await fetch('/api/ai/analyze-story-transcript', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            templateId: params.templateId,
            segments: chunk,
            totalDuration,
            targetDurationSec: params.targetDurationSec,
            partIndex: idx + 1,
            totalParts: chunks.length,
            audioPeaks: localPeaks,
            prompt: params.prompt,
            language: params.lang,
            provider: params.provider,
            ollamaModel: params.ollamaModel,
            ollamaBaseUrl: params.ollamaBaseUrl,
          }),
        });
        if (resp.ok) {
          const data = (await resp.json()) as { beats?: Array<Record<string, unknown>> };
          if (Array.isArray(data.beats)) {
            rawBeats = data.beats;
          }
        }
      } catch {
        // Soft fallback to audio-peak / marker assembly
      }
    }

    const allowedTypes = new Set([
      'hook',
      'setup',
      'dialogue',
      'turning_point',
      'action',
      'climax',
      'resolution',
    ]);

    for (const item of rawBeats) {
      const bt = String(item.beatType ?? 'dialogue').toLowerCase();
      const beatType = (allowedTypes.has(bt) ? bt : 'dialogue') as StoryBeatCandidate['beatType'];
      const trig = Number(item.triggerTime ?? item.startTime ?? 0);
      if (!Number.isFinite(trig)) continue;
      const startTime = Math.max(
        0,
        Math.min(totalDuration - 2, Number(item.startTime ?? Math.max(0, trig - 3.5)))
      );
      const endTime = Math.min(
        totalDuration,
        Math.max(startTime + 2.5, Number(item.endTime ?? trig + 5.5))
      );
      collected.push({
        beatType,
        triggerTime: Number(trig.toFixed(2)),
        startTime: Number(startTime.toFixed(2)),
        endTime: Number(endTime.toFixed(2)),
        title: String(item.title ?? beatType).trim().slice(0, 64),
        intensity: Math.max(0.2, Math.min(1, Number(item.intensity ?? 0.78))),
        quote: item.quote ? String(item.quote).trim().slice(0, 100) : undefined,
      });
    }
  }

  return collected.sort((a, b) => a.startTime - b.startTime);
}

/**
 * Data-driven Story / Cinema Trailer / Movie Summary / Video Recap Edit Builder.
 * Uses real transcript AI story beats + audio waveform excitement peaks + manual markers
 * so Film Fragmanı, Film/Dizi Özeti, Teaser, and Akıllı Video Özeti assemble authentic cuts.
 */
export async function buildDataDrivenStoryEditPlan(params: {
  templateId: TrailerTemplateId;
  prompt: string;
  targetDurationSec: number;
  pacing: EditPacing;
  includeTitleCards: boolean;
  assets: MediaAsset[];
  captions: CaptionWord[];
  markers: TimelineMarker[];
  lang: Language;
  provider: AiProviderId;
  ollamaModel?: string;
  ollamaBaseUrl?: string;
  onProgress?: (pct: number, stage: string) => void;
}): Promise<AutoEditPlan> {
  const {
    templateId,
    prompt,
    targetDurationSec,
    pacing,
    includeTitleCards,
    assets,
    captions,
    markers,
    lang,
    provider,
    ollamaModel,
    ollamaBaseUrl,
    onProgress,
  } = params;

  const tpl = TRAILER_TEMPLATES.find((x) => x.id === templateId) ?? TRAILER_TEMPLATES[0];
  const visualAssets = assets.filter((a) => a.type === 'video' || a.type === 'image');
  if (visualAssets.length === 0) {
    return buildLocalAutoEditPlan({
      templateId,
      prompt,
      targetDurationSec,
      pacing,
      includeTitleCards,
      assets,
      lang,
    });
  }

  const primary = visualAssets[0];
  const primaryDur = Math.max(8, primary.duration || 30);
  const desiredShots =
    templateId === 'trailer'
      ? 9
      : templateId === 'teaser'
        ? 6
        : templateId === 'movie_summary'
          ? Math.max(7, Math.min(14, Math.round(targetDurationSec / 11)))
          : templateId === 'video_summary'
            ? Math.max(6, Math.min(12, Math.round(targetDurationSec / 9.5)))
            : 7;

  onProgress?.(
    10,
    lang === 'tr'
      ? `${tpl.nameTr} için ses ve sahne enerjisi taranıyor...`
      : `Scanning audio & scene energy for ${tpl.nameEn}...`
  );

  const audioPeaks = extractWaveformStoryPeaks(primary.waveform, primaryDur, desiredShots * 2);
  const lines = groupWordsToStoryLines(captions, primaryDur);

  // 1. Try AI transcript beat analysis when transcript exists
  let beats: StoryBeatCandidate[] = [];
  if (lines.length >= 4) {
    beats = await analyzeStoryTranscriptChunks({
      templateId,
      lines,
      totalDuration: primaryDur,
      targetDurationSec,
      prompt,
      lang,
      provider,
      ollamaModel,
      ollamaBaseUrl,
      audioPeaks,
      onProgress,
    });
  }

  // 2. Include user-placed manual markers as high-priority story anchors
  for (const mk of markers) {
    if (mk.time >= 0 && mk.time < primaryDur - 1) {
      const alreadyNear = beats.some((b) => Math.abs(b.triggerTime - mk.time) < 6);
      if (!alreadyNear) {
        const start = Math.max(0, mk.time - 3);
        const end = Math.min(primaryDur, mk.endTime && mk.endTime > mk.time + 2 ? mk.endTime : mk.time + 6);
        beats.push({
          beatType: 'turning_point',
          triggerTime: mk.time,
          startTime: start,
          endTime: end,
          title: mk.label || (lang === 'tr' ? 'İşaretli Sahne' : 'Marked Scene'),
          intensity: 0.92,
        });
      }
    }
  }

  // 3. Fill remaining chapter slots from real waveform audio excitement peaks (never blind equal intervals if audio exists!)
  if (beats.length < Math.min(5, desiredShots) && audioPeaks.length > 0) {
    const chapterSpan = primaryDur / desiredShots;
    for (let c = 0; c < desiredShots; c++) {
      const cStart = c * chapterSpan;
      const cEnd = (c + 1) * chapterSpan;
      const hasBeatInChapter = beats.some((b) => b.triggerTime >= cStart && b.triggerTime <= cEnd);
      if (hasBeatInChapter) continue;

      const chapterPeaks = audioPeaks
        .filter((p) => p.timeSec >= cStart + chapterSpan * 0.08 && p.timeSec <= cEnd - chapterSpan * 0.08)
        .sort((a, b) => b.intensity - a.intensity);
      const pick = chapterPeaks[0];
      if (pick) {
        const beatDur = Math.max(3.5, Math.min(12, targetDurationSec / desiredShots));
        const s = Math.max(0, pick.timeSec - beatDur * 0.42);
        const e = Math.min(primaryDur, s + beatDur);
        const beatType: StoryBeatCandidate['beatType'] =
          c === 0
            ? 'setup'
            : c === desiredShots - 1
              ? 'resolution'
              : c >= desiredShots - 2
                ? 'climax'
                : pick.intensity > 0.72
                  ? 'action'
                  : 'dialogue';
        beats.push({
          beatType,
          triggerTime: pick.timeSec,
          startTime: Number(s.toFixed(2)),
          endTime: Number(e.toFixed(2)),
          title:
            lang === 'tr'
              ? `Sahne ${c + 1} · ${
                  beatType === 'setup'
                    ? 'Açılış'
                    : beatType === 'climax'
                      ? 'Zirve'
                      : beatType === 'resolution'
                        ? 'Final'
                        : beatType === 'action'
                          ? 'Yüksek Tempo'
                          : 'Gelişme'
                }`
              : `Scene ${c + 1} · ${beatType.toUpperCase()}`,
          intensity: pick.intensity,
        });
      }
    }
  }

  if (beats.length < 3) {
    return buildLocalAutoEditPlan({
      templateId,
      prompt,
      targetDurationSec,
      pacing,
      includeTitleCards,
      assets,
      lang,
    });
  }

  onProgress?.(
    90,
    lang === 'tr'
      ? `${beats.length} gerçek sahne anından ${tpl.nameTr} kurgusu diziliyor...`
      : `Assembling ${tpl.nameEn} from ${beats.length} detected story moments...`
  );

  // Deduplicate & select top beats matching narrative arc
  const isTrailerStyle = templateId === 'trailer' || templateId === 'teaser';
  const sorted = beats.slice().sort((a, b) => a.startTime - b.startTime);
  const merged: StoryBeatCandidate[] = [];
  for (const b of sorted) {
    const prev = merged[merged.length - 1];
    if (prev && b.startTime <= prev.endTime + 1.5) {
      prev.endTime = Math.min(primaryDur, Math.max(prev.endTime, b.endTime));
      if (b.intensity > prev.intensity) {
        prev.title = b.title;
        prev.beatType = b.beatType;
        prev.intensity = b.intensity;
      }
    } else {
      merged.push({ ...b });
    }
  }

  // Pick up to desiredShots: preserve chronological order for summaries, escalate intensity for trailers
  let chosen = merged;
  if (merged.length > desiredShots) {
    if (isTrailerStyle) {
      const opening = merged[0];
      const rest = merged
        .slice(1)
        .sort((a, b) => b.intensity - a.intensity)
        .slice(0, desiredShots - 1)
        .sort((a, b) => a.intensity - b.intensity); // escalate toward highest-intensity climax!
      chosen = [opening, ...rest];
    } else {
      // Chronological spread keeping highest-intensity beats
      const ranked = merged
        .map((b, i) => ({ b, i, score: b.intensity + (i === 0 || i === merged.length - 1 ? 0.35 : 0) }))
        .sort((a, b) => b.score - a.score)
        .slice(0, desiredShots)
        .sort((a, b) => a.b.startTime - b.b.startTime)
        .map((x) => x.b);
      chosen = ranked;
    }
  }

  const cleanTitle =
    prompt.trim().length > 3
      ? prompt
          .trim()
          .split(/[.,!?\n]/)[0]
          .slice(0, 28)
          .toLocaleUpperCase(lang === 'tr' ? 'tr-TR' : 'en-US')
      : primary.name.replace(/\.[^/.]+$/, '').slice(0, 26).toLocaleUpperCase(lang === 'tr' ? 'tr-TR' : 'en-US');

  const rawTotalDur = chosen.reduce((s, b) => s + Math.max(2.2, b.endTime - b.startTime), 0) || 1;
  const durationScale = Math.max(0.45, Math.min(1.6, targetDurationSec / rawTotalDur));
  const pacingMult = pacing === 'fast' ? 0.8 : pacing === 'slow' ? 1.2 : 1.0;

  const shots: AutoEditShotSpec[] = chosen.map((beat, idx) => {
    const isFirst = idx === 0;
    const isLast = idx === chosen.length - 1;
    const isClimaxZone = idx >= chosen.length - 2;
    const rawDur = Math.max(2.0, beat.endTime - beat.startTime);
    const minClip = isTrailerStyle ? (isClimaxZone ? 1.4 : 2.2) : 4.0;
    const maxClip = isTrailerStyle ? 6.5 : 18.0;
    const dur = Number(Math.max(minClip, Math.min(maxClip, rawDur * durationScale * pacingMult)).toFixed(2));
    const offsetRatio = Number(Math.max(0, Math.min(0.96, beat.startTime / primaryDur)).toFixed(4));

    return {
      actLabel: beat.title || (lang === 'tr' ? `SAHNE ${idx + 1}` : `SCENE ${idx + 1}`),
      assetIndex: 0,
      sourceOffsetRatio: offsetRatio,
      durationSec: dur,
      speed: isTrailerStyle && isClimaxZone && !isLast ? 1.12 : 1.0,
      speedRamp: isTrailerStyle && isClimaxZone ? 'flash_fast' : isTrailerStyle ? 'ease_in_out' : 'constant',
      transitionIn: isFirst
        ? 'dip_black'
        : isTrailerStyle
          ? idx % 2 === 1
            ? 'dip_black'
            : 'cross_dissolve'
          : 'cross_dissolve',
      transitionOut: isLast ? 'dip_black' : 'none',
      lut: tpl.defaultLut,
      titleCard:
        includeTitleCards && (isFirst || isLast || (templateId === 'trailer' && idx === Math.floor(chosen.length / 2)))
          ? {
              headline: isFirst
                ? cleanTitle
                : isLast
                  ? isTrailerStyle
                    ? lang === 'tr'
                      ? 'YAKINDA'
                      : 'COMING SOON'
                    : lang === 'tr'
                      ? 'ÖZET SONU'
                      : 'END OF SUMMARY'
                  : lang === 'tr'
                    ? 'HER ŞEY DEĞİŞECEK'
                    : 'EVERYTHING CHANGES',
              subtext: isFirst ? (lang === 'tr' ? tpl.nameTr.toUpperCase() : tpl.nameEn.toUpperCase()) : cleanTitle,
              fullScreenBlack: isLast && isTrailerStyle,
            }
          : undefined,
    };
  });

  onProgress?.(100, lang === 'tr' ? 'Kurgu tamamlandı!' : 'Edit assembled!');

  return {
    templateId,
    title: cleanTitle,
    summary:
      lang === 'tr'
        ? `${tpl.nameTr}: ${shots.length} gerçek sahne anı (${lines.length > 0 ? 'AI Transkript + Ses Enerjisi' : 'Ses Zirveleri'}) ile kurgulandı.`
        : `${tpl.nameEn}: assembled ${shots.length} real story scenes (${lines.length > 0 ? 'AI Transcript + Audio Peaks' : 'Audio Peaks'}).`,
    aspectRatio: tpl.defaultAspect,
    targetLufs: tpl.defaultLufs,
    captionPresetId: tpl.captionPresetId,
    shots,
  };
}
