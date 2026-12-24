import type { Language, ProjectState, TimelineClip, TransitionType } from '../types/studio';
import { applyJumpCut } from './jumpCut';
import { isFaceSafeCaptionsEnabled } from './faceSafeCaptions';

/**
 * Automated Post-Edit Quality Assurance (Auto-QA) & One-Click Repair Engine.
 *
 * Adapted from ghost-editor `qa.py` and ffmpeg-skill `check.py`:
 * Audits every AI/manual timeline edit across 6 production dimensions:
 *   1. silence_gap        — Forgotten long dead-air gaps (>0.85s) inside speech
 *   2. loudness_peak      — Clipping risk (gain > 1.35) or uneven speech levels
 *   3. sfx_balance        — Sound effects / music overpowering or buried under voice
 *   4. caption_safezone   — Vertical captions outside Reels/TikTok/Shorts safe area or covering face
 *   5. transition_budget  — Overused punchy transitions (>2) or >6 transitions/min
 *   6. av_sync            — Micro-gaps (<60ms black flashes) or A/V duration drift between primary streams
 */

export type EditQaCheckId =
  | 'silence_gap'
  | 'loudness_peak'
  | 'sfx_balance'
  | 'caption_safezone'
  | 'transition_budget'
  | 'av_sync';

export type EditQaSeverity = 'pass' | 'warn' | 'fail';

export interface EditQaItem {
  id: EditQaCheckId;
  severity: EditQaSeverity;
  title: string;
  detail: string;
  metric: string;
  fixable: boolean;
  fixLabel?: string;
  timestamps?: number[];
}

export interface EditQaReport {
  checkedAt: number;
  overall: EditQaSeverity;
  passedCount: number;
  warnCount: number;
  failCount: number;
  items: EditQaItem[];
}

const PUNCHY_TRANSITIONS = new Set<TransitionType>([
  'whip_pan',
  'glitch_cut',
  'zoom_in',
  'flash_burn',
  'spin_zoom',
  'shake_cut',
]);

function isClipMutedByTrack(clip: TimelineClip, project: ProjectState): boolean {
  const track = project.tracks.find((t) => t.id === clip.trackId);
  return Boolean(track?.muted);
}

function isMusicOrSfxClip(clip: TimelineClip, project: ProjectState): 'sfx' | 'music' | 'voice' {
  const track = project.tracks.find((t) => t.id === clip.trackId);
  const name = `${clip.name} ${track?.name ?? ''}`.toLowerCase();
  if (clip.type === 'video') return 'voice';
  if (/sfx|whoosh|pop|riser|hit|impact|beep|effect/.test(name)) {
    return 'sfx';
  }
  if (/music|müzik|bed|beat|ambient|bgm|track/.test(name)) {
    return 'music';
  }
  return 'voice';
}

function findPrimaryVideoTrackId(project: ProjectState): string | undefined {
  const v1 = project.tracks.find((t) => t.type === 'video' && t.id === 'V1');
  if (v1) return v1.id;
  const videoTracks = project.tracks.filter((t) => t.type === 'video');
  if (videoTracks.length === 0) return undefined;
  return videoTracks.reduce((best, tr) => {
    const count = project.clips.filter((c) => c.trackId === tr.id && c.type === 'video').length;
    const bestCount = project.clips.filter((c) => c.trackId === best.id && c.type === 'video').length;
    return count > bestCount ? tr : best;
  }, videoTracks[videoTracks.length - 1]).id;
}

export function runEditQaAudit(project: ProjectState, lang: Language = 'tr'): EditQaReport {
  const items: EditQaItem[] = [];
  const videoClips = project.clips
    .filter((c) => c.type === 'video' && c.duration > 0)
    .sort((a, b) => a.startTime - b.startTime);
  const audioClips = project.clips.filter((c) => c.type === 'audio' && c.duration > 0);
  const totalDur = Math.max(
    0.1,
    ...project.clips.map((c) => c.startTime + c.duration)
  );

  // 1. Speech silence gaps (> 0.85s between active words)
  const activeWords = (project.captions ?? [])
    .filter((w) => !w.cut && w.text.trim().length > 0)
    .sort((a, b) => a.startTime - b.startTime);
  const longSilences: number[] = [];
  let maxGap = 0;
  for (let i = 1; i < activeWords.length; i++) {
    const gap = activeWords[i].startTime - activeWords[i - 1].endTime;
    if (gap > 0.85) {
      longSilences.push(Number(activeWords[i - 1].endTime.toFixed(2)));
      if (gap > maxGap) maxGap = gap;
    }
  }
  items.push({
    id: 'silence_gap',
    severity: longSilences.length >= 3 || maxGap >= 1.8 ? 'fail' : longSilences.length > 0 ? 'warn' : 'pass',
    title: lang === 'tr' ? 'Konuşma İçi Sessizlikler' : 'Dead-Air Silences',
    detail:
      longSilences.length > 0
        ? lang === 'tr'
          ? `${longSilences.length} uzun boşluk tespit edildi (maks. ${maxGap.toFixed(1)}s).`
          : `${longSilences.length} long silence gap(s) detected (max ${maxGap.toFixed(1)}s).`
        : lang === 'tr'
        ? 'Konuşma akışı temiz, uzun sessizlik yok.'
        : 'Speech cadence is tight with no dead air.',
    metric: longSilences.length > 0 ? `${longSilences.length}× · ${maxGap.toFixed(1)}s` : '0',
    fixable: longSilences.length > 0 && activeWords.length > 1,
    fixLabel: lang === 'tr' ? 'Sessizlikleri Kes' : 'Trim Silences',
    timestamps: longSilences.slice(0, 6),
  });

  // 2. Loudness / True-Peak Headroom
  const speakingClips = project.clips.filter(
    (c) =>
      (c.type === 'video' || (c.type === 'audio' && isMusicOrSfxClip(c, project) === 'voice')) &&
      !isClipMutedByTrack(c, project)
  );
  const hotClips = speakingClips.filter((c) => c.volume > 1.35);
  const vols = speakingClips.map((c) => c.volume).filter((v) => v > 0.05);
  const volSpread = vols.length >= 2 ? Math.max(...vols) - Math.min(...vols) : 0;
  const maxGain = vols.length > 0 ? Math.max(...vols) : 1;
  const peakSeverity: EditQaSeverity =
    hotClips.length > 0 ? 'fail' : volSpread > 0.45 ? 'warn' : 'pass';
  items.push({
    id: 'loudness_peak',
    severity: peakSeverity,
    title: lang === 'tr' ? 'Ses Şiddeti & Clipping' : 'Loudness & Peak Headroom',
    detail:
      hotClips.length > 0
        ? lang === 'tr'
          ? `${hotClips.length} klipte aşırı ses kazancı (${Math.round(maxGain * 100)}%), bozulma riski var.`
          : `${hotClips.length} clip(s) exceed safe peak gain (${Math.round(maxGain * 100)}%).`
        : volSpread > 0.45
        ? lang === 'tr'
          ? `Konuşma klipleri arasında dengesiz ses seviyesi farkı var.`
          : `Uneven volume levels detected across dialogue clips.`
        : lang === 'tr'
        ? 'Konuşma seviyeleri güvenli tavan (-1 dBTP) içinde.'
        : 'Voice levels stay safely within peak headroom.',
    metric: `${Math.round(maxGain * 100)}%`,
    fixable: peakSeverity !== 'pass',
    fixLabel: lang === 'tr' ? 'Sesleri Dengele' : 'Normalize Levels',
    timestamps: hotClips.map((c) => Number(c.startTime.toFixed(2))).slice(0, 6),
  });

  // 3. SFX & Music Balance vs Voice
  const voiceAvgVol =
    vols.length > 0 ? vols.reduce((s, v) => s + v, 0) / vols.length : 1.0;
  const refVoiceVol = Math.min(1.05, voiceAvgVol);
  const badSfx: TimelineClip[] = [];
  const badMusic: TimelineClip[] = [];
  for (const c of audioClips) {
    if (isClipMutedByTrack(c, project)) continue;
    const role = isMusicOrSfxClip(c, project);
    if (role === 'sfx' && (c.volume > refVoiceVol * 0.85 || c.volume < refVoiceVol * 0.08)) {
      badSfx.push(c);
    }
    if (role === 'music' && c.volume > refVoiceVol * 0.42) {
      badMusic.push(c);
    }
  }
  const mixProblems = [...badSfx, ...badMusic];
  items.push({
    id: 'sfx_balance',
    severity: badMusic.length > 0 ? 'fail' : badSfx.length > 0 ? 'warn' : 'pass',
    title: lang === 'tr' ? 'Müzik & SFX Dengesi' : 'Music & SFX Balance',
    detail:
      mixProblems.length > 0
        ? lang === 'tr'
          ? `${mixProblems.length} ses efekti/müzik klibi konuşma sesini bastırıyor veya duyulmuyor.`
          : `${mixProblems.length} SFX/music clip(s) clash with vocal level.`
        : lang === 'tr'
        ? 'Müzik ve efekt seviyeleri konuşmayla dengeli.'
        : 'SFX and music bed sit cleanly under the voice.',
    metric: mixProblems.length > 0 ? `${mixProblems.length} ${lang === 'tr' ? 'klip' : 'clips'}` : 'OK',
    fixable: mixProblems.length > 0,
    fixLabel: lang === 'tr' ? 'Mikseri Dengele' : 'Balance Mix',
    timestamps: mixProblems.map((c) => Number(c.startTime.toFixed(2))).slice(0, 6),
  });

  // 4. Caption Safe Zone & Face Avoidance
  const isVertical = project.aspectRatio === '9:16';
  const hasVisibleCaptions =
    activeWords.length > 0 && project.captionStyle.showCaptions !== false && project.captionStyle.sceneMode !== 'none';
  const faceSafeActive = isFaceSafeCaptionsEnabled(
    project.captionStyle,
    isVertical ? 1080 : 1920,
    isVertical ? 1920 : 1080
  );
  const riskyPosY =
    isVertical &&
    hasVisibleCaptions &&
    !faceSafeActive &&
    (project.captionStyle.positionY > 75 || project.captionStyle.positionY < 13);
  const faceSafeOffWarn = isVertical && hasVisibleCaptions && !faceSafeActive;
  items.push({
    id: 'caption_safezone',
    severity: riskyPosY ? 'fail' : faceSafeOffWarn ? 'warn' : 'pass',
    title: lang === 'tr' ? 'Altyazı Güvenli Alanı' : 'Caption Safe Zone',
    detail: riskyPosY
      ? lang === 'tr'
        ? `Altyazı konumu (%${Math.round(project.captionStyle.positionY)}) Reels/TikTok butonlarının altında kalabilir.`
        : `Caption Y (${Math.round(project.captionStyle.positionY)}%) risks colliding with Reels/TikTok UI.`
      : faceSafeOffWarn
      ? lang === 'tr'
        ? 'Yüzden ve butonlardan kaçan güvenli yerleşim kapalı.'
        : 'Face-safe & UI-safe placement is turned off.'
      : lang === 'tr'
      ? 'Altyazılar yüz ve platform güvenli alanı içinde.'
      : 'Captions stay clear of faces and platform UI.',
    metric: faceSafeActive ? 'Safe ON' : `Y ${Math.round(project.captionStyle.positionY)}%`,
    fixable: riskyPosY || faceSafeOffWarn,
    fixLabel: lang === 'tr' ? 'Güvenli Alanı Aç' : 'Enable Face-Safe',
  });

  // 5. Transition Budget (ghost-editor rule: ~95% crisp hard cuts, <=2 punchy transitions per reel)
  const clipsWithTx = videoClips.filter((c) => c.transitionIn && c.transitionIn !== 'none');
  const punchyTx = clipsWithTx.filter((c) => c.transitionIn && PUNCHY_TRANSITIONS.has(c.transitionIn));
  const txPerMin = clipsWithTx.length / Math.max(totalDur / 60, 0.25);
  const tooManyPunchy = punchyTx.length > 2;
  const tooDenseTx = clipsWithTx.length > 3 && txPerMin > 6;
  items.push({
    id: 'transition_budget',
    severity: tooManyPunchy && tooDenseTx ? 'fail' : tooManyPunchy || tooDenseTx ? 'warn' : 'pass',
    title: lang === 'tr' ? 'Geçiş Bütçesi' : 'Transition Budget',
    detail:
      tooManyPunchy || tooDenseTx
        ? lang === 'tr'
          ? `${clipsWithTx.length} geçiş (${punchyTx.length} sert efekt, ${txPerMin.toFixed(1)}/dk). En iyi kurguların %95'i düz kesimdir.`
          : `${clipsWithTx.length} transitions (${punchyTx.length} punchy, ${txPerMin.toFixed(1)}/min). Keep cuts crisp.`
        : lang === 'tr'
        ? `Geçiş temposu dengeli (${clipsWithTx.length} geçiş).`
        : `Transition pacing is restrained (${clipsWithTx.length} total).`,
    metric: `${clipsWithTx.length} · ${txPerMin.toFixed(1)}/m`,
    fixable: tooManyPunchy || tooDenseTx,
    fixLabel: lang === 'tr' ? 'Fazla Geçişleri Temizle' : 'Trim Transitions',
  });

  // 6. A/V Sync & Micro-Gap Black Flash Check
  const primaryTrackId = findPrimaryVideoTrackId(project);
  const v1Clips = videoClips.filter((c) => c.trackId === primaryTrackId);
  const microGaps: number[] = [];
  for (let i = 1; i < v1Clips.length; i++) {
    const gap = v1Clips[i].startTime - (v1Clips[i - 1].startTime + v1Clips[i - 1].duration);
    if (gap > 0.005 && gap < 0.08) {
      microGaps.push(Number(v1Clips[i].startTime.toFixed(2)));
    }
  }
  const v1End = v1Clips.length > 0 ? Math.max(...v1Clips.map((c) => c.startTime + c.duration)) : 0;
  const a1TrackClips = audioClips.filter((c) => c.trackId === 'A1' && isMusicOrSfxClip(c, project) === 'voice');
  const speechAudioClips =
    a1TrackClips.length > 0
      ? a1TrackClips
      : audioClips.filter((c) => isMusicOrSfxClip(c, project) === 'voice');
  const a1End =
    speechAudioClips.length > 0
      ? Math.max(...speechAudioClips.map((c) => c.startTime + c.duration))
      : v1End;
  const avDiff = Math.abs(v1End - a1End);
  const hasAvIssue = microGaps.length > 0 || (speechAudioClips.length > 0 && avDiff > 0.25);
  items.push({
    id: 'av_sync',
    severity: microGaps.length > 0 ? 'fail' : hasAvIssue ? 'warn' : 'pass',
    title: lang === 'tr' ? 'Görüntü/Ses Senkron & Boş Kare' : 'A/V Sync & Flash Frames',
    detail:
      microGaps.length > 0
        ? lang === 'tr'
          ? `${microGaps.length} kesim yerinde mikro boşluk (siyah kare flaşı) bulundu.`
          : `${microGaps.length} micro-gap flash frame(s) detected between cuts.`
        : hasAvIssue
        ? lang === 'tr'
          ? `Ses ve video bitişi arasında ${avDiff.toFixed(2)}s fark var.`
          : `Primary audio and video duration differ by ${avDiff.toFixed(2)}s.`
        : lang === 'tr'
        ? 'Kesim birleşimleri ve A/V süresi tam hizalı.'
        : 'All seams and A/V lengths are aligned cleanly.',
    metric: microGaps.length > 0 ? `${microGaps.length} gap` : `${avDiff.toFixed(2)}s`,
    fixable: microGaps.length > 0,
    fixLabel: lang === 'tr' ? 'Boş Kareleri Kapat' : 'Close Flash Gaps',
    timestamps: microGaps.slice(0, 6),
  });

  const failCount = items.filter((i) => i.severity === 'fail').length;
  const warnCount = items.filter((i) => i.severity === 'warn').length;
  const passedCount = items.filter((i) => i.severity === 'pass').length;
  const overall: EditQaSeverity = failCount > 0 ? 'fail' : warnCount > 0 ? 'warn' : 'pass';

  return {
    checkedAt: Date.now(),
    overall,
    passedCount,
    warnCount,
    failCount,
    items,
  };
}

/** Apply a single non-destructive Auto-QA fix to a ProjectState. */
export function applyEditQaFix(project: ProjectState, checkId: EditQaCheckId): ProjectState {
  switch (checkId) {
    case 'silence_gap': {
      const res = applyJumpCut(project, { speechAware: true });
      return res ? res.project : project;
    }
    case 'loudness_peak': {
      return {
        ...project,
        clips: project.clips.map((c) => {
          if (isClipMutedByTrack(c, project)) return c;
          const role = isMusicOrSfxClip(c, project);
          if (role !== 'voice') return c;
          return { ...c, volume: Math.min(1.12, Math.max(0.92, c.volume > 1.35 ? 1.0 : c.volume)) };
        }),
      };
    }
    case 'sfx_balance': {
      const voiceClips = project.clips.filter(
        (c) => !isClipMutedByTrack(c, project) && isMusicOrSfxClip(c, project) === 'voice'
      );
      const voiceAvg =
        voiceClips.length > 0
          ? voiceClips.reduce((s, c) => s + c.volume, 0) / voiceClips.length
          : 1.0;
      const refVoice = Math.min(1.05, voiceAvg);
      return {
        ...project,
        clips: project.clips.map((c) => {
          if (isClipMutedByTrack(c, project) || c.type !== 'audio') return c;
          const role = isMusicOrSfxClip(c, project);
          if (role === 'music') {
            return { ...c, volume: Number(Math.min(c.volume, refVoice * 0.22).toFixed(2)) };
          }
          if (role === 'sfx') {
            return {
              ...c,
              volume: Number(Math.max(refVoice * 0.35, Math.min(refVoice * 0.58, c.volume)).toFixed(2)),
            };
          }
          return c;
        }),
      };
    }
    case 'caption_safezone': {
      return {
        ...project,
        captionStyle: {
          ...project.captionStyle,
          faceSafePlacement: true,
          safeZonePlatform: project.captionStyle.safeZonePlatform ?? 'all',
          positionY: Math.min(72, Math.max(18, project.captionStyle.positionY)),
        },
      };
    }
    case 'transition_budget': {
      // Keep at most 2 punchy transitions (at largest section gaps) and clear excessive ones
      const vClips = project.clips
        .filter((c) => c.type === 'video' && c.transitionIn && c.transitionIn !== 'none')
        .sort((a, b) => a.startTime - b.startTime);
      const keepIds = new Set<string>();
      let punchyKept = 0;
      let lastKeptTime = -10;
      for (const c of vClips) {
        const isPunchy = c.transitionIn ? PUNCHY_TRANSITIONS.has(c.transitionIn) : false;
        if (c.startTime - lastKeptTime < 10) continue;
        if (isPunchy && punchyKept >= 2) continue;
        keepIds.add(c.id);
        if (isPunchy) punchyKept++;
        lastKeptTime = c.startTime;
      }
      return {
        ...project,
        clips: project.clips.map((c) =>
          c.type === 'video' && c.transitionIn && c.transitionIn !== 'none' && !keepIds.has(c.id)
            ? { ...c, transitionIn: 'none', transitionDuration: 0 }
            : c
        ),
      };
    }
    case 'av_sync': {
      const primaryTrackId = findPrimaryVideoTrackId(project);
      const sortedV1 = project.clips
        .filter((c) => c.type === 'video' && c.trackId === primaryTrackId)
        .sort((a, b) => a.startTime - b.startTime);
      const adjustedStarts = new Map<string, number>();
      let shiftAccum = 0;
      for (let i = 1; i < sortedV1.length; i++) {
        const prev = sortedV1[i - 1];
        const prevStart = adjustedStarts.get(prev.id) ?? prev.startTime;
        const cur = sortedV1[i];
        const curShifted = cur.startTime - shiftAccum;
        const gap = curShifted - (prevStart + prev.duration);
        if (gap > 0.005 && gap < 0.08) {
          shiftAccum += gap;
          adjustedStarts.set(cur.id, Number((prevStart + prev.duration).toFixed(3)));
        } else if (shiftAccum > 0) {
          adjustedStarts.set(cur.id, Number((cur.startTime - shiftAccum).toFixed(3)));
        }
      }
      if (adjustedStarts.size === 0) return project;
      return {
        ...project,
        clips: project.clips.map((c) =>
          adjustedStarts.has(c.id) ? { ...c, startTime: adjustedStarts.get(c.id)! } : c
        ),
      };
    }
  }
}

export function applyAllEditQaFixes(
  project: ProjectState,
  lang: Language = 'tr'
): { project: ProjectState; fixedIds: EditQaCheckId[]; report: EditQaReport } {
  const before = runEditQaAudit(project, lang);
  let next = project;
  const fixedIds: EditQaCheckId[] = [];
  // Order matters: close micro-gaps & trim silences before audio/caption/transition polish
  const order: EditQaCheckId[] = [
    'av_sync',
    'silence_gap',
    'loudness_peak',
    'sfx_balance',
    'caption_safezone',
    'transition_budget',
  ];
  for (const id of order) {
    const live = runEditQaAudit(next, lang);
    const item = live.items.find((x) => x.id === id);
    if (item && item.severity !== 'pass' && item.fixable) {
      next = applyEditQaFix(next, id);
      fixedIds.push(id);
    }
  }
  return {
    project: next,
    fixedIds,
    report: runEditQaAudit(next, lang),
  };
}
