import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  Clapperboard,
  CopyPlus,
  Crop,
  Eye,
  EyeOff,
  Lock,
  Magnet,
  Merge,
  Mic,
  MousePointer2,
  Plus,
  Redo2,
  ScanFace,
  ScanLine,
  Scissors,
  Snowflake,
  Square,
  Star,
  Trash2,
  Undo2,
  Unlock,
  Volume2,
  VolumeX,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  AspectRatio,
  CaptionWord,
  CropFrame,
  DirectorSceneCut,
  InOutRange,
  Language,
  MediaAsset,
  SpeakerProfile,
  TimelineClip,
  TimelineMarker,
  TimelineTrack,
  ToolMode,
  TransitionType,
} from '../types/studio';
import { formatTimecode } from '../engine/harfiyenEngine';
import { t } from '../i18n/translations';

interface TimelinePanelProps {
  lang: Language;
  tracks: TimelineTrack[];
  clips: TimelineClip[];
  assets: Map<string, MediaAsset>;
  markers: TimelineMarker[];
  inOut: InOutRange;
  beatTimes: number[];
  captions: CaptionWord[];
  translatedCaptions: CaptionWord[];
  speakers: SpeakerProfile[];
  translationLangBadge: string;
  currentTime: number;
  totalDuration: number;
  selectedClipId: string | null;
  toolMode: ToolMode;
  snapEnabled: boolean;
  canUndo: boolean;
  canRedo: boolean;
  onSelectClip: (id: string | null) => void;
  onSetToolMode: (mode: ToolMode) => void;
  onToggleSnap: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onSeek: (time: number) => void;
  onSplitAtPlayhead: () => void;
  onSplitClipAtTime: (clipId: string, timeSec: number) => void;
  onDeleteSelectedClip: (ripple?: boolean) => void;
  onCloseGaps: () => void;
  onDuplicateSelectedClip: () => void;
  onToggleFreezeFrame: () => void;
  onAddMarkerAtPlayhead: () => void;
  onDeleteMarker: (id: string) => void;
  onSetInPoint: () => void;
  onSetOutPoint: () => void;
  onClearInOut: () => void;
  onAddTrack: (type: 'video' | 'audio') => void;
  onUpdateClip: (clipId: string, patch: Partial<TimelineClip>, commitHistory?: boolean) => void;
  onUpdateTrack: (trackId: string, patch: Partial<TimelineTrack>) => void;
  onToggleTrackMute: (trackId: string) => void;
  onToggleTrackLock: (trackId: string) => void;
  onDeleteCaptionWord: (wordId: string) => void;
  onDeleteTranslatedWord: (wordId: string) => void;
  onClearCaptions: () => void;
  onClearTranslatedCaptions: () => void;
  aspectRatio: AspectRatio;
  cropFrame: CropFrame;
  cropOverlayOpen: boolean;
  onChangeAspectRatio: (ar: AspectRatio) => void;
  onToggleCropOverlay: () => void;
  onToggleCropFitMode: () => void;
  isScanningFaceTrack: boolean;
  faceTrackProgress: number;
  onQuickFaceTrack: () => void;
  isRecordingMic: boolean;
  micRecordSeconds: number;
  onToggleMicRecord: () => void;
  directorOverlayEnabled: boolean;
  directorSceneCuts: DirectorSceneCut[];
  onToggleDirectorOverlay: () => void;
  ocrEnabled: boolean;
  ocrScanning: boolean;
  onQuickScoreboardOcr: () => void;
}

type DragState =
  | {
      kind: 'move';
      clipId: string;
      clipType: TimelineClip['type'];
      initialX: number;
      initialY: number;
      initialStart: number;
      initialTrackId: string;
      duration: number;
    }
  | {
      kind: 'trim-left';
      clipId: string;
      initialX: number;
      initialStart: number;
      initialDuration: number;
      initialOffset: number;
    }
  | {
      kind: 'trim-right';
      clipId: string;
      initialX: number;
      initialDuration: number;
      maxDuration: number;
    }
  | {
      kind: 'volume';
      clipId: string;
      initialY: number;
      initialVolume: number;
      laneHeight: number;
    }
  | {
      kind: 'scrub';
    }
  | {
      kind: 'resize-timeline';
      initialY: number;
      initialHeight: number;
    }
  | {
      kind: 'resize-track';
      trackId: string;
      initialY: number;
      initialHeight: number;
    };

function transitionShortLabel(tr: TransitionType): string {
  switch (tr) {
    case 'cross_dissolve':
      return 'DIS';
    case 'dip_black':
      return 'BLK';
    case 'dip_white':
      return 'WHT';
    case 'slide_left':
      return 'SL←';
    case 'slide_right':
      return 'SL→';
    case 'wipe':
      return 'WIP';
    case 'wipe_vertical':
      return 'W↕';
    case 'zoom_in':
      return 'ZM+';
    case 'zoom_out':
      return 'ZM-';
    case 'whip_pan':
      return 'WHP';
    case 'blur_dissolve':
      return 'BLR';
    case 'glitch_cut':
      return 'GLT';
    case 'iris_circle':
      return 'IRS';
    default:
      return '';
  }
}

function volumeToDbLabel(vol: number): string {
  if (vol <= 0.005) return '-∞ dB';
  const db = 20 * Math.log10(vol);
  return `${db >= 0 ? '+' : ''}${db.toFixed(1)} dB`;
}

/** Build a smooth continuous mirrored SVG polygon path for an audio waveform. */
function buildWaveformPath(peaks: number[], gainScale = 1): string {
  if (peaks.length === 0) return '';
  const n = peaks.length;
  const topPts: string[] = [];
  const botPts: string[] = [];
  for (let i = 0; i < n; i++) {
    const x = (i / Math.max(1, n - 1)) * 100;
    const amp = Math.min(48, Math.max(2, peaks[i] * 44 * Math.min(1.6, gainScale)));
    topPts.push(`${x.toFixed(2)},${(50 - amp).toFixed(2)}`);
    botPts.unshift(`${x.toFixed(2)},${(50 + amp).toFixed(2)}`);
  }
  return `M ${topPts.join(' L ')} L ${botPts.join(' L ')} Z`;
}

export const TimelinePanel: React.FC<TimelinePanelProps> = ({
  lang,
  tracks,
  clips,
  assets,
  markers,
  inOut,
  beatTimes,
  captions,
  translatedCaptions,
  speakers,
  translationLangBadge,
  currentTime,
  totalDuration,
  selectedClipId,
  toolMode,
  snapEnabled,
  canUndo,
  canRedo,
  onSelectClip,
  onSetToolMode,
  onToggleSnap,
  onUndo,
  onRedo,
  onSeek,
  onSplitAtPlayhead,
  onSplitClipAtTime,
  onDeleteSelectedClip,
  onCloseGaps,
  onDuplicateSelectedClip,
  onToggleFreezeFrame,
  onAddMarkerAtPlayhead,
  onDeleteMarker,
  onSetInPoint,
  onSetOutPoint,
  onClearInOut,
  onAddTrack,
  onUpdateClip,
  onUpdateTrack,
  onToggleTrackMute,
  onToggleTrackLock,
  onDeleteCaptionWord,
  onDeleteTranslatedWord,
  onClearCaptions,
  onClearTranslatedCaptions,
  aspectRatio,
  cropFrame,
  cropOverlayOpen,
  onChangeAspectRatio,
  onToggleCropOverlay,
  onToggleCropFitMode,
  isScanningFaceTrack,
  faceTrackProgress,
  onQuickFaceTrack,
  isRecordingMic,
  micRecordSeconds,
  onToggleMicRecord,
  directorOverlayEnabled,
  directorSceneCuts,
  onToggleDirectorOverlay,
  ocrEnabled,
  ocrScanning,
  onQuickScoreboardOcr,
}) => {
  const [pxPerSec, setPxPerSec] = useState(64);
  const [timelineHeight, setTimelineHeight] = useState(276);
  const [trackHeights, setTrackHeights] = useState<Record<string, number>>({});
  const [drag, setDrag] = useState<DragState | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const headersScrollRef = useRef<HTMLDivElement>(null);

  const defaultHeightForTrack = (tr: TimelineTrack): number => {
    if (tr.type === 'video') return 64;
    if (tr.type === 'audio') return 52;
    return 38;
  };

  const getTrackHeight = (tr: TimelineTrack): number =>
    trackHeights[tr.id] ?? defaultHeightForTrack(tr);

  // Dynamically show T1 (Transcript) only when captions exist, T2 (Translation) only when translated captions exist,
  // and keep empty V2/A2 tucked away until clips are placed on them (always show V1, A1, and custom V3+/A3+).
  const visibleTracks = useMemo(() => {
    return tracks.filter((tr) => {
      if (tr.type === 'caption') return captions.length > 0;
      if (tr.type === 'translation') return translatedCaptions.length > 0;
      if (tr.id === 'V2' || tr.id === 'A2') {
        return clips.some((c) => c.trackId === tr.id);
      }
      return true;
    });
  }, [tracks, captions.length, translatedCaptions.length, clips]);

  const applyLayerHeightPreset = (preset: 'sm' | 'md' | 'lg') => {
    const vH = preset === 'sm' ? 44 : preset === 'md' ? 64 : 96;
    const aH = preset === 'sm' ? 40 : preset === 'md' ? 52 : 78;
    const cH = preset === 'sm' ? 32 : preset === 'md' ? 38 : 48;
    const next: Record<string, number> = {};
    for (const tr of tracks) {
      next[tr.id] = tr.type === 'video' ? vH : tr.type === 'audio' ? aH : cH;
    }
    setTrackHeights(next);
  };

  const speakerColorMap = useMemo(
    () => new Map(speakers.map((s) => [s.id, s.color])),
    [speakers]
  );

  const timelineSeconds = Math.max(24, Math.ceil(totalDuration + 8));
  const timelineWidth = timelineSeconds * pxPerSec;

  const snapTime = (rawTime: number, excludeClipId?: string): number => {
    const clamped = Math.max(0, rawTime);
    if (!snapEnabled) return clamped;
    const threshold = 8 / pxPerSec;
    const targets: number[] = [
      0,
      currentTime,
      ...markers.flatMap((m) =>
        m.endTime && m.endTime > m.time
          ? [m.time, m.triggerTime ?? m.time, m.endTime]
          : [m.time]
      ),
      ...beatTimes,
      ...(directorOverlayEnabled ? directorSceneCuts.map((c) => c.timeSec) : []),
    ];
    for (const c of clips) {
      if (c.id === excludeClipId) continue;
      targets.push(c.startTime, c.startTime + c.duration);
    }
    for (const target of targets) {
      if (Math.abs(clamped - target) <= threshold) return target;
    }
    return clamped;
  };

  useEffect(() => {
    if (!drag) return;

    const handleMouseMove = (e: MouseEvent) => {
      if (drag.kind === 'resize-timeline') {
        const deltaY = drag.initialY - e.clientY;
        const maxH = Math.max(360, Math.round(window.innerHeight * 0.65));
        setTimelineHeight(Math.max(170, Math.min(maxH, drag.initialHeight + deltaY)));
        return;
      }

      if (drag.kind === 'resize-track') {
        const deltaY = e.clientY - drag.initialY;
        const nextH = Math.max(32, Math.min(160, Math.round(drag.initialHeight + deltaY)));
        setTrackHeights((prev) => ({ ...prev, [drag.trackId]: nextH }));
        return;
      }

      if (drag.kind === 'scrub') {
        const container = scrollContainerRef.current;
        if (!container) return;
        const rect = container.getBoundingClientRect();
        const x = e.clientX - rect.left + container.scrollLeft;
        onSeek(Math.max(0, Math.min(timelineSeconds, x / pxPerSec)));
        return;
      }

      if (drag.kind === 'volume') {
        const deltaY = drag.initialY - e.clientY;
        const nextVol = Math.max(
          0,
          Math.min(2, Number((drag.initialVolume + (deltaY / Math.max(22, drag.laneHeight)) * 1.8).toFixed(2)))
        );
        onUpdateClip(drag.clipId, { volume: nextVol }, false);
        return;
      }

      const deltaSec = (e.clientX - drag.initialX) / pxPerSec;

      if (drag.kind === 'move') {
        const snapped = snapTime(drag.initialStart + deltaSec, drag.clipId);
        // Support Editroom vertical cross-track layer dragging between compatible visible tracks
        const compatibleType = drag.clipType === 'audio' ? 'audio' : 'video';
        const compatibleTracks = visibleTracks.filter(
          (tr) => tr.type === compatibleType && !tr.locked
        );
        const avgRowH =
          compatibleTracks.length > 0
            ? compatibleTracks.reduce((acc, tr) => acc + (trackHeights[tr.id] ?? (tr.type === 'video' ? 64 : 52)), 0) /
              compatibleTracks.length
            : 54;
        const deltaRows = Math.round((e.clientY - drag.initialY) / Math.max(36, avgRowH));
        const origIdx = compatibleTracks.findIndex((tr) => tr.id === drag.initialTrackId);
        let nextTrackId = drag.initialTrackId;
        if (origIdx !== -1 && deltaRows !== 0) {
          const targetIdx = Math.max(0, Math.min(compatibleTracks.length - 1, origIdx + deltaRows));
          nextTrackId = compatibleTracks[targetIdx].id;
        }
        onUpdateClip(drag.clipId, { startTime: snapped, trackId: nextTrackId }, false);
      } else if (drag.kind === 'trim-left') {
        const maxTrim = drag.initialDuration - 0.25;
        const clampedDelta = Math.max(-drag.initialOffset, Math.min(maxTrim, deltaSec));
        onUpdateClip(
          drag.clipId,
          {
            startTime: Math.max(0, drag.initialStart + clampedDelta),
            duration: drag.initialDuration - clampedDelta,
            sourceOffset: Math.max(0, drag.initialOffset + clampedDelta),
          },
          false
        );
      } else if (drag.kind === 'trim-right') {
        const nextDur = Math.max(0.25, Math.min(drag.maxDuration, drag.initialDuration + deltaSec));
        onUpdateClip(drag.clipId, { duration: nextDur }, false);
      }
    };

    const handleMouseUp = () => setDrag(null);

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [
    drag,
    pxPerSec,
    snapEnabled,
    clips,
    visibleTracks,
    trackHeights,
    currentTime,
    timelineSeconds,
    markers,
    beatTimes,
    directorOverlayEnabled,
    directorSceneCuts,
    onSeek,
    onUpdateClip,
  ]);

  const handleRulerMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    const container = scrollContainerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const x = e.clientX - rect.left + container.scrollLeft;
    onSeek(Math.max(0, Math.min(timelineSeconds, x / pxPerSec)));
    setDrag({ kind: 'scrub' });
  };

  const tickStep = pxPerSec < 36 ? 5 : pxPerSec < 56 ? 2 : 1;
  const ticks: number[] = [];
  for (let s = 0; s <= timelineSeconds; s += tickStep) ticks.push(s);

  const hasInOut = inOut.inPoint != null || inOut.outPoint != null;
  const rangeStart = inOut.inPoint ?? 0;
  const rangeEnd = inOut.outPoint ?? totalDuration;

  return (
    <section
      style={{ height: `${timelineHeight}px` }}
      className="shrink-0 bg-[#0E0E11] border-t border-[#242429] flex flex-col select-none relative"
    >
      {/* Draggable Top Resize Handle for Overall Timeline Height */}
      <div
        onMouseDown={(e) => {
          e.preventDefault();
          setDrag({
            kind: 'resize-timeline',
            initialY: e.clientY,
            initialHeight: timelineHeight,
          });
        }}
        onDoubleClick={() => setTimelineHeight(276)}
        title={
          lang === 'tr'
            ? 'Timeline yüksekliğini ayarlamak için yukarı/aşağı sürükleyin (çift tıkla sıfırla)'
            : 'Drag vertically to resize timeline height (double-click to reset)'
        }
        className="h-1.5 -mt-0.5 w-full cursor-row-resize hover:bg-[#E5A93C]/50 active:bg-[#E5A93C] transition-colors flex items-center justify-center shrink-0 z-30 group/tlresize"
      >
        <div className="w-10 h-0.5 rounded-full bg-[#3A3A44] group-hover/tlresize:bg-[#E5A93C] transition-colors" />
      </div>

      {/* Timeline Toolbar */}
      <div className="h-9 px-3 border-b border-[#242429] bg-[#111114] flex items-center justify-between gap-2 overflow-x-auto no-scrollbar">
        <div className="flex items-center gap-1 shrink-0">
          {/* Select / Blade Tools */}
          <div className="flex items-center bg-[#18181C] border border-[#242429] rounded p-0.5">
            <button
              type="button"
              onClick={() => onSetToolMode('select')}
              title={t(lang, 'toolSelect')}
              className={`flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                toolMode === 'select'
                  ? 'bg-[#2A2A34] text-white'
                  : 'text-[#8E8E98] hover:text-white'
              }`}
            >
              <MousePointer2 className="w-3 h-3" />
              {lang === 'tr' ? 'Seç' : 'Select'}
            </button>
            <button
              type="button"
              onClick={() => onSetToolMode('blade')}
              title={t(lang, 'toolBlade')}
              className={`flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                toolMode === 'blade'
                  ? 'bg-[#E5A93C] text-[#09090B]'
                  : 'text-[#8E8E98] hover:text-white'
              }`}
            >
              <Scissors className="w-3 h-3" />
              {lang === 'tr' ? 'Jilet' : 'Blade'}
            </button>
          </div>

          <div className="h-4 w-px bg-[#242429] mx-0.5" />

          <button
            type="button"
            onClick={onSplitAtPlayhead}
            title={t(lang, 'splitAtPlayhead')}
            className="flex items-center gap-1 px-2 py-1 text-[11px] text-[#D4D4D8] hover:bg-[#1E1E24] rounded transition-colors whitespace-nowrap"
          >
            <Scissors className="w-3 h-3" />
            {lang === 'tr' ? 'Böl' : 'Split'}
          </button>

          <button
            type="button"
            disabled={!selectedClipId}
            onClick={() => onDeleteSelectedClip(true)}
            title={t(lang, 'rippleDelete')}
            className="flex items-center gap-1 px-2 py-1 text-[11px] text-[#D4D4D8] hover:text-[#FCA5A5] hover:bg-[#1E1E24] disabled:opacity-35 rounded transition-colors whitespace-nowrap"
          >
            <Trash2 className="w-3 h-3" />
            {t(lang, 'rippleDelete')}
          </button>

          <button
            type="button"
            onClick={onCloseGaps}
            title={t(lang, 'closeGaps')}
            className="flex items-center gap-1 px-2 py-1 text-[11px] text-[#D4D4D8] hover:bg-[#1E1E24] rounded transition-colors whitespace-nowrap"
          >
            <Merge className="w-3 h-3" />
            {t(lang, 'closeGaps')}
          </button>

          <button
            type="button"
            disabled={!selectedClipId}
            onClick={onDuplicateSelectedClip}
            title={t(lang, 'duplicateClip')}
            className="p-1.5 text-[#A1A1AA] hover:text-white disabled:opacity-30 rounded hover:bg-[#1E1E24] transition-colors"
          >
            <CopyPlus className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            disabled={!selectedClipId}
            onClick={onToggleFreezeFrame}
            title={t(lang, 'freezeFrame')}
            className="p-1.5 text-[#A1A1AA] hover:text-[#93C5FD] disabled:opacity-30 rounded hover:bg-[#1E1E24] transition-colors"
          >
            <Snowflake className="w-3.5 h-3.5" />
          </button>

          <div className="h-4 w-px bg-[#242429] mx-0.5" />

          {/* Markers & In/Out Controls */}
          <button
            type="button"
            onClick={onAddMarkerAtPlayhead}
            title={t(lang, 'addMarker')}
            className="flex items-center gap-1 px-2 py-1 text-[11px] text-[#E5A93C] hover:bg-[#E5A93C]/10 rounded transition-colors whitespace-nowrap"
          >
            <Bookmark className="w-3 h-3" />
            M
          </button>
          <button
            type="button"
            onClick={onSetInPoint}
            title="Mark In (I)"
            className="px-1.5 py-1 text-[11px] font-mono text-[#D4D4D8] hover:bg-[#1E1E24] rounded"
          >
            [I
          </button>
          <button
            type="button"
            onClick={onSetOutPoint}
            title="Mark Out (O)"
            className="px-1.5 py-1 text-[11px] font-mono text-[#D4D4D8] hover:bg-[#1E1E24] rounded"
          >
            O]
          </button>
          {hasInOut && (
            <button
              type="button"
              onClick={onClearInOut}
              className="px-1.5 py-1 text-[10px] font-mono text-[#FCA5A5] hover:bg-[#1E1E24] rounded"
            >
              ×I/O
            </button>
          )}

          <div className="h-4 w-px bg-[#242429] mx-0.5" />

          <button
            type="button"
            disabled={!canUndo}
            onClick={onUndo}
            title={t(lang, 'undo')}
            className="p-1.5 text-[#A1A1AA] hover:text-white disabled:opacity-30 rounded hover:bg-[#1E1E24] transition-colors"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={!canRedo}
            onClick={onRedo}
            title={t(lang, 'redo')}
            className="p-1.5 text-[#A1A1AA] hover:text-white disabled:opacity-30 rounded hover:bg-[#1E1E24] transition-colors"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onToggleSnap}
            title={t(lang, 'snap')}
            className={`p-1.5 rounded transition-colors ${
              snapEnabled
                ? 'text-[#E5A93C] bg-[#E5A93C]/10'
                : 'text-[#8E8E98] hover:text-white'
            }`}
          >
            <Magnet className="w-3.5 h-3.5" />
          </button>

          <div className="h-4 w-px bg-[#242429] mx-0.5" />

          {/* Direct Vertical Crop (9:16) & Interactive Reframe Controls */}
          <div className="flex items-center bg-[#18181C] border border-[#242429] rounded p-0.5">
            {(
              [
                { id: '16:9' as AspectRatio, label: '16:9' },
                { id: '9:16' as AspectRatio, label: lang === 'tr' ? '9:16 Dikey' : '9:16 Vert' },
                { id: '4:5' as AspectRatio, label: '4:5' },
                { id: '1:1' as AspectRatio, label: '1:1' },
              ]
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => onChangeAspectRatio(opt.id)}
                className={`px-1.5 py-0.5 text-[10px] font-mono rounded transition-colors whitespace-nowrap ${
                  aspectRatio === opt.id
                    ? 'bg-[#E5A93C] text-[#09090B] font-semibold'
                    : 'text-[#8E8E98] hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={onToggleCropOverlay}
            title={t(lang, 'toggleCropOverlay')}
            className={`flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border transition-colors whitespace-nowrap ${
              cropOverlayOpen
                ? 'bg-[#E5A93C]/15 border-[#E5A93C] text-[#E5A93C]'
                : 'bg-[#18181C] border-[#242429] text-[#D4D4D8] hover:text-white'
            }`}
          >
            <Crop className="w-3 h-3" />
            {lang === 'tr' ? 'Kadraj Kırp' : 'Crop'}
          </button>

          <button
            type="button"
            onClick={onToggleCropFitMode}
            title={lang === 'tr' ? 'Dikey Kırpma Doldur / Sığdır' : 'Vertical Crop Fill / Fit'}
            className="px-2 py-1 text-[10px] font-mono text-[#A1A1AA] hover:text-white bg-[#18181C] border border-[#242429] rounded transition-colors whitespace-nowrap"
          >
            {cropFrame.fitMode === 'fill'
              ? lang === 'tr'
                ? 'Doldur'
                : 'Fill'
              : lang === 'tr'
                ? 'Sığdır'
                : 'Fit'}
          </button>

          <button
            type="button"
            disabled={isScanningFaceTrack}
            onClick={onQuickFaceTrack}
            title={
              lang === 'tr'
                ? 'MediaPipe BlazeFace Yüz, Konuşan ve Kamera Takibi'
                : 'MediaPipe BlazeFace Face, Active Speaker & Camera Tracking'
            }
            className={`flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border transition-colors whitespace-nowrap ${
              cropFrame.trackingMode !== 'off' && cropFrame.focalTrack.length > 0
                ? 'bg-[#13261F] border-[#2FB37E] text-[#6EE7B7]'
                : 'bg-[#18181C] border-[#242429] text-[#D4D4D8] hover:border-[#2FB37E]/60'
            }`}
          >
            <ScanFace className="w-3 h-3 text-[#2FB37E]" />
            {isScanningFaceTrack
              ? `${Math.round(faceTrackProgress * 100)}%`
              : lang === 'tr'
                ? 'Yüz Takibi'
                : 'Face Track'}
          </button>

          {/* Director Overlay (Yönetmen Görünümü) Toggle */}
          <button
            type="button"
            onClick={onToggleDirectorOverlay}
            title={
              lang === 'tr'
                ? 'Yönetmen Görünümü: Sahne geçiş çizgileri, yüz noktaları ve kurgu planı HUD'
                : 'Director Overlay: Scene transition lines, face keypoints & edit plan HUD'
            }
            className={`flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border transition-colors whitespace-nowrap ${
              directorOverlayEnabled
                ? 'bg-[#0F2133] border-[#38BDF8] text-[#7DD3FC]'
                : 'bg-[#18181C] border-[#242429] text-[#D4D4D8] hover:border-[#38BDF8]/60'
            }`}
          >
            <Clapperboard className="w-3 h-3 text-[#38BDF8]" />
            {lang === 'tr' ? 'Yönetmen' : 'Director'}
          </button>

          {/* Match Scoreboard OCR Highlight Trigger */}
          <button
            type="button"
            onClick={onQuickScoreboardOcr}
            title={
              lang === 'tr'
                ? 'Skorboard OCR Tetikleyici: Alt köşeden gol/penaltı yakala ve highlight işle'
                : 'Scoreboard OCR Trigger: Read corner scorebug to auto-mark goal/penalty highlights'
            }
            className={`flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border transition-colors whitespace-nowrap ${
              ocrScanning
                ? 'bg-[#122620] border-[#10B981] text-[#6EE7B7] animate-pulse'
                : ocrEnabled
                  ? 'bg-[#261E0F] border-[#F59E0B] text-[#FCD34D]'
                  : 'bg-[#18181C] border-[#242429] text-[#D4D4D8] hover:border-[#F59E0B]/60'
            }`}
          >
            <ScanLine className="w-3 h-3 text-[#F59E0B]" />
            {ocrScanning
              ? 'OCR...'
              : lang === 'tr'
                ? 'Skor OCR'
                : 'Score OCR'}
          </button>

          <div className="h-4 w-px bg-[#242429] mx-0.5" />

          {/* Direct Timeline Microphone Recording */}
          <button
            type="button"
            onClick={onToggleMicRecord}
            title={lang === 'tr' ? 'A1 Kanalına Mikrofon Ses Kaydı' : 'Record Microphone to A1'}
            className={`flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border transition-colors whitespace-nowrap ${
              isRecordingMic
                ? 'bg-[#E5484D] border-[#E5484D] text-white'
                : 'bg-[#18181C] border-[#242429] text-[#FCA5A5] hover:border-[#E5484D]/60'
            }`}
          >
            {isRecordingMic ? (
              <>
                <Square className="w-2.5 h-2.5 fill-current" />
                <span className="font-mono tabular-nums">{micRecordSeconds.toFixed(1)}s</span>
              </>
            ) : (
              <>
                <Mic className="w-3 h-3 text-[#E5484D]" />
                {lang === 'tr' ? 'Ses Kaydet' : 'Rec Mic'}
              </>
            )}
          </button>
        </div>

        {/* Right Layer Height Presets, Zoom & Sequence Duration */}
        <div className="flex items-center gap-2.5 shrink-0">
          <div
            className="flex items-center bg-[#18181C] border border-[#242429] rounded p-0.5"
            title={lang === 'tr' ? 'Video & Ses katman yüksekliği' : 'Video & Audio layer height'}
          >
            {(
              [
                { id: 'sm' as const, label: 'S' },
                { id: 'md' as const, label: 'M' },
                { id: 'lg' as const, label: 'L' },
              ]
            ).map((sz) => (
              <button
                key={sz.id}
                type="button"
                onClick={() => applyLayerHeightPreset(sz.id)}
                className="px-1.5 py-0.5 text-[9px] font-mono text-[#A1A1AA] hover:text-white hover:bg-[#2A2A34] rounded transition-colors"
              >
                {sz.label}
              </button>
            ))}
          </div>
          <span className="text-[11px] font-mono tabular-nums text-[#8E8E98]">
            {formatTimecode(currentTime, 30)} / {formatTimecode(totalDuration, 30)}
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setPxPerSec((z) => Math.max(24, z - 12))}
              className="p-1 text-[#8E8E98] hover:text-white"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <input
              type="range"
              min={24}
              max={150}
              value={pxPerSec}
              onChange={(e) => setPxPerSec(Number(e.target.value))}
              className="studio-slider w-16"
            />
            <button
              type="button"
              onClick={() => setPxPerSec((z) => Math.min(150, z + 12))}
              className="p-1 text-[#8E8E98] hover:text-white"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Main Timeline Body */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Editroom Layer Track Headers: Eye Visibility, Solo, Mute, Lock & Inline Volume */}
        <div className="w-[188px] shrink-0 bg-[#111114] border-r border-[#242429] flex flex-col">
          <div className="h-6 border-b border-[#242429] px-2 flex items-center justify-between text-[10px] font-mono text-[#71717A] shrink-0">
            <span>{lang === 'tr' ? 'KATMANLAR' : 'LAYERS'}</span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => onAddTrack('video')}
                title={lang === 'tr' ? 'Video Katmanı Ekle' : 'Add Video Layer'}
                className="flex items-center text-[#60A5FA] hover:text-white px-1 rounded hover:bg-[#1E1E24]"
              >
                <Plus className="w-2.5 h-2.5" />V
              </button>
              <button
                type="button"
                onClick={() => onAddTrack('audio')}
                title={lang === 'tr' ? 'Ses Katmanı Ekle' : 'Add Audio Layer'}
                className="flex items-center text-[#2FB37E] hover:text-white px-1 rounded hover:bg-[#1E1E24]"
              >
                <Plus className="w-2.5 h-2.5" />A
              </button>
            </div>
          </div>
          <div
            ref={headersScrollRef}
            onScroll={(e) => {
              if (scrollContainerRef.current) {
                scrollContainerRef.current.scrollTop = e.currentTarget.scrollTop;
              }
            }}
            className="flex-1 overflow-y-auto no-scrollbar"
          >
            {visibleTracks.map((tr) => {
              const rowH = getTrackHeight(tr);
              return (
              <div
                key={tr.id}
                style={{ height: `${rowH}px` }}
                className="border-b border-[#1D1D22] px-2 flex flex-col justify-center gap-0.5 relative shrink-0"
              >
                <div className="flex items-center justify-between gap-1">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span
                      className={`text-[10px] font-mono font-semibold shrink-0 ${
                        tr.type === 'video'
                          ? 'text-[#60A5FA]'
                          : tr.type === 'audio'
                            ? 'text-[#2FB37E]'
                            : tr.type === 'translation'
                              ? 'text-[#38BDF8]'
                              : 'text-[#E5A93C]'
                      }`}
                    >
                      {tr.id}
                    </span>
                    <span className="text-[11px] text-[#A1A1AA] truncate">
                      {tr.type === 'translation'
                        ? `${tr.name} (${translationLangBadge})`
                        : tr.name}
                    </span>
                  </div>

                  <div className="flex items-center gap-0.5 shrink-0">
                    {tr.id === 'A1' && (
                      <button
                        type="button"
                        onClick={onToggleMicRecord}
                        title={lang === 'tr' ? 'A1 Mikrofon Kayıt' : 'Record Mic on A1'}
                        className={`p-0.5 rounded transition-colors ${
                          isRecordingMic
                            ? 'text-white bg-[#E5484D]'
                            : 'text-[#E5484D]/80 hover:text-[#E5484D] hover:bg-[#1E1E24]'
                        }`}
                      >
                        <Mic className="w-3 h-3" />
                      </button>
                    )}

                    {/* Eye Layer Visibility (Video / Caption / Translation) */}
                    {tr.type !== 'audio' && (
                      <button
                        type="button"
                        onClick={() => onUpdateTrack(tr.id, { hidden: !tr.hidden })}
                        title={
                          tr.hidden
                            ? lang === 'tr'
                              ? 'Katmanı göster'
                              : 'Show layer'
                            : lang === 'tr'
                              ? 'Katmanı gizle'
                              : 'Hide layer'
                        }
                        className={`p-0.5 rounded transition-colors ${
                          tr.hidden ? 'text-[#E5484D]' : 'text-[#71717A] hover:text-[#F4F4F5]'
                        }`}
                      >
                        {tr.hidden ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                      </button>
                    )}

                    {/* Solo Button (Video & Audio) */}
                    {(tr.type === 'video' || tr.type === 'audio') && (
                      <button
                        type="button"
                        onClick={() => onUpdateTrack(tr.id, { solo: !tr.solo })}
                        title="Solo"
                        className={`px-1 py-0 text-[9px] font-mono font-bold rounded transition-colors ${
                          tr.solo
                            ? 'bg-[#E5A93C] text-[#09090B]'
                            : 'text-[#71717A] hover:text-[#F4F4F5]'
                        }`}
                      >
                        S
                      </button>
                    )}

                    {/* Mute Button */}
                    <button
                      type="button"
                      onClick={() => onToggleTrackMute(tr.id)}
                      title={tr.muted ? 'Unmute' : 'Mute'}
                      className={`p-0.5 rounded transition-colors ${
                        tr.muted ? 'text-[#E5484D]' : 'text-[#71717A] hover:text-[#F4F4F5]'
                      }`}
                    >
                      {tr.muted ? <VolumeX className="w-3 h-3" /> : <Volume2 className="w-3 h-3" />}
                    </button>

                    {/* 1-Click Clear Lane Button for T1 (Transcript) & T2 (Translation) */}
                    {tr.type === 'caption' && captions.length > 0 && (
                      <button
                        type="button"
                        onClick={onClearCaptions}
                        title={lang === 'tr' ? 'Tüm transkript bloklarını temizle' : 'Clear all transcript blocks'}
                        className="p-0.5 rounded text-[#71717A] hover:text-[#E5484D] hover:bg-[#1E1E24] transition-colors"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    )}
                    {tr.type === 'translation' && translatedCaptions.length > 0 && (
                      <button
                        type="button"
                        onClick={onClearTranslatedCaptions}
                        title={lang === 'tr' ? 'Tüm çeviri bloklarını temizle' : 'Clear all translation blocks'}
                        className="p-0.5 rounded text-[#71717A] hover:text-[#E5484D] hover:bg-[#1E1E24] transition-colors"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    )}

                    {/* Lock Button */}
                    <button
                      type="button"
                      onClick={() => onToggleTrackLock(tr.id)}
                      title={
                        tr.locked
                          ? lang === 'tr'
                            ? 'Kilidi aç'
                            : 'Unlock'
                          : lang === 'tr'
                            ? 'Katmanı kilitle'
                            : 'Lock'
                      }
                      className={`p-0.5 rounded transition-colors ${
                        tr.locked ? 'text-[#E5A93C]' : 'text-[#5A5A64] hover:text-[#D4D4D8]'
                      }`}
                    >
                      {tr.locked ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                    </button>
                  </div>
                </div>

                {/* Inline Editroom Track Volume Mini-Slider for Audio Tracks */}
                {tr.type === 'audio' && (
                  <div className="flex items-center gap-1.5">
                    <input
                      type="range"
                      min={0}
                      max={1.5}
                      step={0.05}
                      value={tr.volume}
                      onChange={(e) =>
                        onUpdateTrack(tr.id, { volume: parseFloat(e.target.value) })
                      }
                      className="studio-slider flex-1 h-1"
                    />
                    <span className="text-[9px] font-mono tabular-nums text-[#71717A] w-8 text-right shrink-0">
                      {Math.round(tr.volume * 100)}%
                    </span>
                  </div>
                )}
                {/* Per-Layer Bottom Height Resize Handle */}
                <div
                  onMouseDown={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setDrag({
                      kind: 'resize-track',
                      trackId: tr.id,
                      initialY: e.clientY,
                      initialHeight: rowH,
                    });
                  }}
                  onDoubleClick={() =>
                    setTrackHeights((prev) => {
                      const next = { ...prev };
                      delete next[tr.id];
                      return next;
                    })
                  }
                  title={
                    lang === 'tr'
                      ? `${tr.id} katman yüksekliğini sürükleyerek ayarlayın (çift tıkla sıfırla)`
                      : `Drag to resize ${tr.id} layer height (double-click to reset)`
                  }
                  className="absolute left-0 right-0 bottom-0 h-1.5 cursor-row-resize hover:bg-[#E5A93C]/60 active:bg-[#E5A93C] transition-colors z-20"
                />
              </div>
              );
            })}
          </div>
        </div>

        {/* Scrollable Ruler + Tracks Canvas */}
        <div
          ref={scrollContainerRef}
          onScroll={(e) => {
            if (headersScrollRef.current) {
              headersScrollRef.current.scrollTop = e.currentTarget.scrollTop;
            }
          }}
          className="flex-1 overflow-x-auto overflow-y-auto relative bg-[#0A0A0D]"
        >
          <div style={{ width: `${timelineWidth}px` }} className="relative min-h-full flex flex-col">
            {/* Time Ruler with In/Out Range Highlight & Markers */}
            <div
              onMouseDown={handleRulerMouseDown}
              className="h-6 border-b border-[#242429] bg-[#111114] relative cursor-ew-resize shrink-0 sticky top-0 z-20"
            >
              {hasInOut && rangeEnd > rangeStart && (
                <div
                  style={{
                    left: `${rangeStart * pxPerSec}px`,
                    width: `${(rangeEnd - rangeStart) * pxPerSec}px`,
                  }}
                  className="absolute top-0 bottom-0 bg-[#3B82F6]/20 border-x border-[#3B82F6] pointer-events-none"
                />
              )}

              {ticks.map((sec) => (
                <div
                  key={sec}
                  style={{ left: `${sec * pxPerSec}px` }}
                  className="absolute top-0 bottom-0 border-l border-[#2B2B33] pl-1 text-[10px] font-mono tabular-nums text-[#71717A] pointer-events-none"
                >
                  {sec}s
                </div>
              ))}

              {markers.map((mk) => {
                const isHighlight = mk.kind === 'highlight' || Boolean(mk.eventType);
                const hasRange =
                  isHighlight && typeof mk.endTime === 'number' && mk.endTime > mk.time + 0.5;
                const rangeDur = hasRange ? mk.endTime! - mk.time : 0;
                const bgColor = isHighlight ? mk.color || '#10B981' : '#E5A93C';
                return (
                  <div
                    key={mk.id}
                    onMouseDown={(e) => e.stopPropagation()}
                    style={{
                      left: `${mk.time * pxPerSec}px`,
                      width: hasRange ? `${Math.max(54, rangeDur * pxPerSec)}px` : undefined,
                      backgroundColor: bgColor,
                    }}
                    title={
                      hasRange
                        ? `${mk.label} (${mk.time.toFixed(1)}s → ${mk.endTime!.toFixed(1)}s · ${rangeDur.toFixed(0)}s${mk.sourceBadge ? ` · ${mk.sourceBadge}` : ''})`
                        : `${mk.label} (${mk.time.toFixed(2)}s)`
                    }
                    className={`absolute top-0.5 ${
                      hasRange ? '' : '-ml-1.5'
                    } flex items-center justify-between gap-0.5 px-1.5 h-4 text-[#09090B] text-[9px] font-mono font-bold rounded-sm z-30 group/mk shadow-sm ${
                      isHighlight && !hasRange ? 'max-w-[120px]' : ''
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onSeek(mk.time)}
                      onDoubleClick={() => onDeleteMarker(mk.id)}
                      className="flex items-center gap-0.5 leading-none hover:opacity-80 truncate min-w-0"
                    >
                      {isHighlight ? (
                        <>
                          <Star className="w-2.5 h-2.5 fill-current shrink-0" />
                          <span className="truncate">
                            {hasRange
                              ? `${mk.label} · ${Math.round(rangeDur)}s`
                              : mk.label.slice(0, 14)}
                          </span>
                        </>
                      ) : (
                        'M'
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteMarker(mk.id);
                      }}
                      title={lang === 'tr' ? 'İşaretçiyi sil' : 'Remove marker'}
                      className="hidden group-hover/mk:flex items-center justify-center hover:text-[#B91C1C] shrink-0"
                    >
                      <X className="w-2.5 h-2.5" />
                    </button>
                  </div>
                );
              })}
            </div>

            {/* Track Lanes + Beat Grid + Highlight (-5s/+15s) Spans + Director Colored Vertical Scene Transition Lines */}
            <div className="flex-1 relative">
              {beatTimes.map((bt, idx) => (
                <div
                  key={idx}
                  style={{ left: `${bt * pxPerSec}px` }}
                  className="absolute top-0 bottom-0 w-px bg-[#E5A93C]/20 pointer-events-none z-0"
                />
              ))}

              {/* Full-height Highlight Range Spans (-5s .. +15s) & Exact Event Trigger Lines */}
              {markers
                .filter((mk) => mk.kind === 'highlight' || Boolean(mk.eventType))
                .map((mk) => {
                  const color = mk.color || '#10B981';
                  const hasRange = typeof mk.endTime === 'number' && mk.endTime > mk.time + 0.5;
                  const trig = typeof mk.triggerTime === 'number' ? mk.triggerTime : mk.time;
                  return (
                    <React.Fragment key={`hl_span_${mk.id}`}>
                      {hasRange && (
                        <div
                          style={{
                            left: `${mk.time * pxPerSec}px`,
                            width: `${(mk.endTime! - mk.time) * pxPerSec}px`,
                            backgroundColor: `${color}1C`,
                            borderColor: `${color}99`,
                          }}
                          className="absolute top-0 bottom-0 border-x border-dashed pointer-events-none z-15"
                        />
                      )}
                      <div
                        style={{
                          left: `${trig * pxPerSec}px`,
                          borderColor: color,
                        }}
                        className="absolute top-0 bottom-0 border-l-2 opacity-85 pointer-events-none z-20"
                      />
                    </React.Fragment>
                  );
                })}

              {/* Director Overlay: Colored Vertical Scene Transition & Edit-Plan Lines across all lanes */}
              {directorOverlayEnabled &&
                directorSceneCuts
                  .filter((cut) => cut.source !== 'highlight')
                  .map((cut) => (
                    <div
                      key={cut.id}
                      style={{ left: `${cut.timeSec * pxPerSec}px` }}
                      className="absolute top-0 bottom-0 pointer-events-none z-20"
                    >
                      <div
                        style={{
                          backgroundColor: cut.color,
                          boxShadow: `0 0 8px ${cut.color}88`,
                        }}
                        className="w-[2px] h-full opacity-85"
                      />
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onSeek(cut.timeSec);
                        }}
                        style={{
                          backgroundColor: cut.color,
                        }}
                        title={`${cut.label} (${cut.timeSec.toFixed(2)}s)`}
                        className="pointer-events-auto absolute top-0.5 left-0.5 px-1 py-px rounded text-[8px] font-mono font-bold text-[#09090B] whitespace-nowrap shadow opacity-90 hover:opacity-100"
                      >
                        {cut.label.slice(0, 14)}
                      </button>
                    </div>
                  ))}

              {visibleTracks.map((tr) => {
                const trackClips = clips.filter((c) => c.trackId === tr.id);
                const rowH = getTrackHeight(tr);

                return (
                  <div
                    key={tr.id}
                    style={{ height: `${rowH}px` }}
                    className={`border-b border-[#1A1A20] relative shrink-0 ${
                      tr.locked || tr.hidden ? 'opacity-65' : ''
                    }`}
                    onClick={(e) => {
                      if (e.target === e.currentTarget) onSelectClip(null);
                    }}
                  >
                    {tr.type === 'caption' ? (
                      <>
                        {captions.length === 0 ? (
                          <div className="h-full px-3 flex items-center text-[10px] text-[#5A5A64] pointer-events-none">
                            {lang === 'tr'
                              ? 'Orijinal transkript kelimeleri burada görünür'
                              : 'Original transcript words appear here'}
                          </div>
                        ) : (
                          captions.map((w) => {
                            const left = w.startTime * pxPerSec;
                            const width = Math.max(24, (w.endTime - w.startTime) * pxPerSec);
                            const spkColor = w.speakerId ? speakerColorMap.get(w.speakerId) : undefined;
                            return (
                              <div
                                key={w.id}
                                onClick={() => onSeek(w.startTime)}
                                style={{
                                  left: `${left}px`,
                                  width: `${width}px`,
                                  borderTopColor: spkColor ?? undefined,
                                  borderTopWidth: spkColor ? '2px' : undefined,
                                }}
                                title={`${w.text} (${w.startTime.toFixed(2)}s - ${w.endTime.toFixed(2)}s)${w.cut ? ' [KESİLDİ]' : ''}`}
                                className={`group/cap absolute top-1 bottom-1 rounded px-1.5 pr-4 flex items-center text-[10px] font-medium border cursor-pointer transition-colors ${
                                  w.cut
                                    ? 'bg-[#16161B] border-[#32323D] text-[#71717A] line-through opacity-50'
                                    : w.censored
                                      ? 'bg-[#36161B] border-[#E5484D] text-[#FCA5A5]'
                                      : 'bg-[#262014] border-[#8A6724] text-[#F5D08A] hover:border-[#E5A93C]'
                                }`}
                              >
                                <span className="truncate flex-1">
                                  {w.censored ? `BIP · ${w.text}` : w.text}
                                </span>
                                {!tr.locked && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onDeleteCaptionWord(w.id);
                                    }}
                                    title={lang === 'tr' ? 'Bloğu sil' : 'Delete block'}
                                    className="opacity-0 group-hover/cap:opacity-100 absolute right-0.5 top-1/2 -translate-y-1/2 p-0.5 rounded bg-[#09090B]/75 text-[#FCA5A5] hover:text-white hover:bg-[#E5484D] transition-opacity"
                                  >
                                    <X className="w-2.5 h-2.5" />
                                  </button>
                                )}
                              </div>
                            );
                          })
                        )}
                      </>
                    ) : tr.type === 'translation' ? (
                      <>
                        {translatedCaptions.length === 0 ? (
                          <div className="h-full px-3 flex items-center text-[10px] text-[#5A5A64] pointer-events-none">
                            {lang === 'tr'
                              ? `Çeviri metni (${translationLangBadge}) orijinal ile eşzamanlı burada görünür`
                              : `Translated subtitles (${translationLangBadge}) appear here simultaneously`}
                          </div>
                        ) : (
                          translatedCaptions.map((w) => {
                            const left = w.startTime * pxPerSec;
                            const width = Math.max(24, (w.endTime - w.startTime) * pxPerSec);
                            return (
                              <div
                                key={w.id}
                                onClick={() => onSeek(w.startTime)}
                                style={{ left: `${left}px`, width: `${width}px` }}
                                title={`${translationLangBadge}: ${w.text} (${w.startTime.toFixed(2)}s - ${w.endTime.toFixed(2)}s)`}
                                className="group/trcap absolute top-1 bottom-1 rounded px-1.5 pr-4 flex items-center text-[10px] font-medium border bg-[#132238] border-[#3B82F6] text-[#BFDBFE] hover:border-[#60A5FA] cursor-pointer transition-colors"
                              >
                                <span className="truncate flex-1">{w.text}</span>
                                {!tr.locked && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onDeleteTranslatedWord(w.id);
                                    }}
                                    title={lang === 'tr' ? 'Çeviri bloğunu sil' : 'Delete translation block'}
                                    className="opacity-0 group-hover/trcap:opacity-100 absolute right-0.5 top-1/2 -translate-y-1/2 p-0.5 rounded bg-[#09090B]/75 text-[#FCA5A5] hover:text-white hover:bg-[#E5484D] transition-opacity"
                                  >
                                    <X className="w-2.5 h-2.5" />
                                  </button>
                                )}
                              </div>
                            );
                          })
                        )}
                      </>
                    ) : (
                      trackClips.map((clip) => {
                        const left = clip.startTime * pxPerSec;
                        const width = Math.max(28, clip.duration * pxPerSec);
                        const isSelected = clip.id === selectedClipId;
                        const asset = assets.get(clip.assetId);
                        const hasAudioTrack =
                          (clip.type === 'audio' || clip.type === 'video') && !clip.audioMuted;
                        const wavePeaks = asset?.waveform ?? [];
                        const wavePath =
                          hasAudioTrack && wavePeaks.length > 0
                            ? buildWaveformPath(wavePeaks, clip.volume)
                            : '';

                        const baseColor =
                          clip.type === 'audio'
                            ? 'bg-[#122620] border-[#225C47]'
                            : clip.type === 'text'
                              ? 'bg-[#221933] border-[#5B438A]'
                              : clip.type === 'solid'
                                ? 'bg-[#261D17] border-[#785334]'
                                : 'bg-[#172133] border-[#2B436B]';

                        const trInTag = transitionShortLabel(clip.transitionIn);
                        const trOutTag = transitionShortLabel(clip.transitionOut);

                        // Draggable Volume Rubberband Y position (0..2 -> 92%..10%)
                        const volLineTopPct = Math.max(
                          10,
                          Math.min(92, 92 - (Math.min(2, Math.max(0, clip.volume)) / 2) * 82)
                        );
                        const isDraggingThisVol =
                          drag?.kind === 'volume' && drag.clipId === clip.id;

                        const fadeInPx = Math.min(width * 0.45, (clip.fadeIn || clip.audioFadeIn || 0) * pxPerSec);
                        const fadeOutPx = Math.min(width * 0.45, (clip.fadeOut || clip.audioFadeOut || 0) * pxPerSec);

                        return (
                          <div
                            key={clip.id}
                            style={{ left: `${left}px`, width: `${width}px` }}
                            onMouseDown={(e) => {
                              e.stopPropagation();
                              onSelectClip(clip.id);
                              if (tr.locked) return;
                              if (toolMode === 'blade') {
                                const rect = e.currentTarget.getBoundingClientRect();
                                const clickSec =
                                  clip.startTime + (e.clientX - rect.left) / pxPerSec;
                                onSplitClipAtTime(clip.id, clickSec);
                                return;
                              }
                              setDrag({
                                kind: 'move',
                                clipId: clip.id,
                                clipType: clip.type,
                                initialX: e.clientX,
                                initialY: e.clientY,
                                initialStart: clip.startTime,
                                initialTrackId: clip.trackId,
                                duration: clip.duration,
                              });
                            }}
                            className={`absolute top-0.5 bottom-0.5 rounded border overflow-hidden group z-10 ${
                              tr.locked
                                ? 'cursor-not-allowed'
                                : toolMode === 'blade'
                                  ? 'cursor-crosshair'
                                  : 'cursor-grab active:cursor-grabbing'
                            } ${baseColor} ${
                              isSelected ? 'ring-1 ring-[#E5A93C] border-[#E5A93C]' : ''
                            }`}
                          >
                            {/* Editroom Filmstrip Thumbnail Tiling on Video/Image Clips */}
                            {(clip.type === 'video' || clip.type === 'image') &&
                              asset?.thumbnailUrl && (
                                <div
                                  style={{
                                    backgroundImage: `url(${asset.thumbnailUrl})`,
                                    backgroundSize: 'auto 100%',
                                    backgroundRepeat: 'repeat-x',
                                  }}
                                  className="absolute inset-0 opacity-22 pointer-events-none"
                                />
                              )}

                            {/* Continuous Mirrored SVG Audio Waveform (Full height on Audio, Bottom strip on Video) */}
                            {wavePath && (
                              <svg
                                viewBox="0 0 100 100"
                                preserveAspectRatio="none"
                                className={`absolute left-0 right-0 pointer-events-none ${
                                  clip.type === 'audio'
                                    ? 'inset-y-0.5 h-[calc(100%-4px)] opacity-55'
                                    : 'bottom-0 h-4 opacity-50'
                                } w-full`}
                              >
                                <path
                                  d={wavePath}
                                  fill={clip.type === 'audio' ? '#2FB37E' : '#60A5FA'}
                                />
                              </svg>
                            )}

                            {/* Fade-In / Fade-Out Visual Ramps */}
                            {fadeInPx > 4 && (
                              <div
                                style={{
                                  width: `${fadeInPx}px`,
                                  clipPath: 'polygon(0 0, 100% 0, 0 100%)',
                                }}
                                className="absolute left-0 top-0 bottom-0 bg-black/40 pointer-events-none z-10"
                              />
                            )}
                            {fadeOutPx > 4 && (
                              <div
                                style={{
                                  width: `${fadeOutPx}px`,
                                  clipPath: 'polygon(0 0, 100% 0, 100% 100%)',
                                }}
                                className="absolute right-0 top-0 bottom-0 bg-black/40 pointer-events-none z-10"
                              />
                            )}

                            {/* Editroom Interactive Draggable Volume Rubberband Line */}
                            {hasAudioTrack && !tr.locked && width >= 44 && (
                              <div
                                onMouseDown={(e) => {
                                  e.stopPropagation();
                                  onSelectClip(clip.id);
                                  const parentRect =
                                    e.currentTarget.parentElement?.getBoundingClientRect();
                                  setDrag({
                                    kind: 'volume',
                                    clipId: clip.id,
                                    initialY: e.clientY,
                                    initialVolume: clip.volume,
                                    laneHeight: parentRect?.height ?? 38,
                                  });
                                }}
                                style={{ top: `${volLineTopPct}%` }}
                                title={
                                  lang === 'tr'
                                    ? `Ses seviyesi: ${Math.round(clip.volume * 100)}% (${volumeToDbLabel(clip.volume)}) — yukarı/aşağı sürükleyin`
                                    : `Clip volume: ${Math.round(clip.volume * 100)}% (${volumeToDbLabel(clip.volume)}) — drag vertically`
                                }
                                className="absolute left-2 right-2 h-2 -mt-1 cursor-ns-resize z-20 flex items-center group/vol"
                              >
                                <div
                                  className={`w-full h-[1.5px] transition-colors ${
                                    isDraggingThisVol
                                      ? 'bg-[#FACC15] h-[2px]'
                                      : clip.type === 'audio'
                                        ? 'bg-[#6EE7B7]/70 group-hover/vol:bg-[#FACC15]'
                                        : 'bg-[#93C5FD]/55 group-hover/vol:bg-[#FACC15]'
                                  }`}
                                />
                              </div>
                            )}

                            {/* Live dB Readout when dragging clip volume */}
                            {isDraggingThisVol && (
                              <span className="absolute left-1/2 -translate-x-1/2 top-0.5 px-1.5 py-0 text-[9px] font-mono font-bold bg-[#09090B]/90 border border-[#E5A93C] text-[#FACC15] rounded z-30 pointer-events-none">
                                {volumeToDbLabel(clip.volume)}
                              </span>
                            )}

                            {/* Visual Transition Edge Badges */}
                            {trInTag && (
                              <span
                                title={`In: ${clip.transitionIn} (${(clip.transitionDuration ?? 0.55).toFixed(2)}s)`}
                                className="absolute left-0.5 top-0.5 px-1 py-0 text-[8px] font-mono font-bold bg-[#E5A93C]/90 text-[#09090B] rounded-xs z-20 pointer-events-none"
                              >
                                {trInTag}
                              </span>
                            )}
                            {trOutTag && (
                              <span
                                title={`Out: ${clip.transitionOut} (${(clip.transitionDuration ?? 0.55).toFixed(2)}s)`}
                                className="absolute right-0.5 top-0.5 px-1 py-0 text-[8px] font-mono font-bold bg-[#38BDF8]/90 text-[#09090B] rounded-xs z-20 pointer-events-none"
                              >
                                {trOutTag}
                              </span>
                            )}

                            <div className="relative z-10 px-2 pt-0.5 flex items-center justify-between gap-2 pointer-events-none">
                              <span
                                className={`text-[11px] font-medium text-[#F4F4F5] truncate drop-shadow-xs ${
                                  trInTag ? 'pl-5' : ''
                                }`}
                              >
                                {clip.name}
                              </span>
                              <span
                                className={`text-[10px] font-mono tabular-nums text-[#D4D4D8] shrink-0 ${
                                  trOutTag ? 'pr-5' : ''
                                }`}
                              >
                                {clip.frozenAt != null ? 'FREEZE · ' : ''}
                                {clip.reversed ? 'REV · ' : ''}
                                {clip.speed !== 1 ? `${clip.speed.toFixed(1)}× · ` : ''}
                                {hasAudioTrack && clip.volume !== 1
                                  ? `${Math.round(clip.volume * 100)}% · `
                                  : ''}
                                {clip.duration.toFixed(1)}s
                              </span>
                            </div>

                            {/* Left Trim Handle */}
                            {!tr.locked && (
                              <div
                                onMouseDown={(e) => {
                                  e.stopPropagation();
                                  onSelectClip(clip.id);
                                  setDrag({
                                    kind: 'trim-left',
                                    clipId: clip.id,
                                    initialX: e.clientX,
                                    initialStart: clip.startTime,
                                    initialDuration: clip.duration,
                                    initialOffset: clip.sourceOffset,
                                  });
                                }}
                                className="absolute left-0 top-0 bottom-0 w-2 cursor-ew-resize hover:bg-[#E5A93C]/60 transition-colors z-20"
                              />
                            )}

                            {/* Right Trim Handle */}
                            {!tr.locked && (
                              <div
                                onMouseDown={(e) => {
                                  e.stopPropagation();
                                  onSelectClip(clip.id);
                                  setDrag({
                                    kind: 'trim-right',
                                    clipId: clip.id,
                                    initialX: e.clientX,
                                    initialDuration: clip.duration,
                                    maxDuration: Math.max(
                                      clip.duration + 30,
                                      clip.sourceDuration - clip.sourceOffset
                                    ),
                                  });
                                }}
                                className="absolute right-0 top-0 bottom-0 w-2 cursor-ew-resize hover:bg-[#E5A93C]/60 transition-colors z-20"
                              />
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                );
              })}
            </div>

            {/* Playhead Needle */}
            <div
              style={{ transform: `translateX(${currentTime * pxPerSec}px)` }}
              className="absolute top-0 bottom-0 left-0 w-px bg-[#E5A93C] pointer-events-none z-30 will-change-transform"
            >
              <div className="w-2.5 h-3 -ml-[5px] bg-[#E5A93C] rounded-b-sm" />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
