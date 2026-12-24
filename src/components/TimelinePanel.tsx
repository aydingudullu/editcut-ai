import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clapperboard,
  CopyPlus,
  Crop,
  Eye,
  EyeOff,
  Link2,
  Lock,
  Magnet,
  Merge,
  Mic,
  MousePointer2,
  Palette,
  Play,
  Plus,
  Redo2,
  RotateCcw,
  Rows3,
  ScanFace,
  ScanLine,
  Scissors,
  ShieldAlert,
  SlidersHorizontal,
  Snowflake,
  Sparkles,
  Square,
  Star,
  Trash2,
  Type,
  Undo2,
  Unlink2,
  Unlock,
  Volume1,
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
  VideoEffectId,
} from '../types/studio';
import {
  TRANSITIONS_CATALOG,
  VISUAL_FILTER_PRESETS,
  VisualFilterPresetId,
  getTransitionLabel,
  getVideoEffectLabel,
  matchVisualFilterPreset,
} from '../engine/effectsCatalog';
import { formatTimecode, formatWordTimestamp } from '../engine/harfiyenEngine';
import {
  getDynamicFilmstripUrl,
  quantizeFilmstripTime,
  requestDynamicFilmstripTimes,
  subscribeFilmstripUpdates,
} from '../engine/filmstripEngine';
import { t } from '../i18n/translations';
import { AudioPeaksLayer } from './AudioPeaksLayer';
import { PlayheadTimecode } from './PlayheadTimecode';
import { playheadStore, usePlayheadEffect } from '../app/playheadStore';
import type { AgentCursorState } from '../types/agentCursor';
import {
  clampTrimLeftStart,
  clampTrimRightEnd,
  type ClipPlacementMove,
} from '../engine/timelineLayout';
import {
  computeMarqueeSelection,
  type TrackRowBounds,
} from '../engine/timelineMarquee';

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
  isPlaying?: boolean;
  seekRevision?: number;
  zoomCommand?: { mode: 'fit' | 'in' | 'out'; pxPerSec?: number; rev: number } | null;
  totalDuration: number;
  selectedClipId: string | null;
  selectedClipIds?: string[];
  toolMode: ToolMode;
  snapEnabled: boolean;
  canUndo: boolean;
  canRedo: boolean;
  onSelectClip: (id: string | null) => void;
  onSetSelectedClipIds?: (ids: string[]) => void;
  onToggleSelectClip?: (id: string) => void;
  onClearMultiSelect?: () => void;
  onBatchDeleteClips?: (ids: string[], ripple?: boolean) => void;
  onBatchSetTransition?: (ids: string[], transition: TransitionType, durationSec: number) => void;
  onBatchSetSpeed?: (ids: string[], speed: number) => void;
  onBatchToggleMute?: (ids: string[]) => void;
  onBatchDeleteCaptionWords?: (captionIds: string[], translatedIds: string[]) => void;
  onBatchToggleCaptionCensor?: (captionIds: string[]) => void;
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
  onGenerateChaptersFromScenes?: () => void;
  onApplyCrossDissolveAllV1?: () => void;
  onDeleteMarker: (id: string) => void;
  onSetInPoint: () => void;
  onSetOutPoint: () => void;
  onClearInOut: () => void;
  onAddTrack: (type: 'video' | 'audio') => void;
  onDropAssetAtTimeline?: (assetId: string, dropTimeSec: number, targetTrackId?: string) => void;
  onDropEffectOnClip?: (clipId: string, effectId: VideoEffectId) => void;
  onDropTransitionOnClip?: (
    clipId: string,
    transition: TransitionType,
    target: 'in' | 'out' | 'both',
    durationSec: number
  ) => void;
  onOpenTransitionPanelForClip?: (clipId: string) => void;
  onOpenEffectPanelForClip?: (clipId: string) => void;
  onClearClipTransition?: (clipId: string, edge: 'in' | 'out' | 'both') => void;
  onClearClipEffect?: (clipId: string) => void;
  onUpdateClip: (clipId: string, patch: Partial<TimelineClip>, commitHistory?: boolean) => void;
  onUpdateClipsBatch: (
    patches: Array<{ clipId: string; patch: Partial<TimelineClip> }>,
    commitHistory?: boolean
  ) => void;
  onPlaceClips?: (
    moves: ClipPlacementMove[],
    allowCreateTrack?: boolean,
    commitHistory?: boolean
  ) => void;
  onToggleLinkClip: (clipId: string) => void;
  onAddTextLayerAtTime: (timeSec?: number) => void;
  onAddSolidLayerAtTime: (timeSec?: number) => void;
  onAddMarkerAtTime: (timeSec?: number) => void;
  onToggleCaptionCut: (wordId: string) => void;
  onToggleCaptionCensor: (wordId: string) => void;
  onOpenClipInspector: (clipId: string) => void;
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
  onCancelFaceTrack: () => void;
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
  onAddFocalKeyframeAtTime?: (timeSec: number) => void;
  onMoveFocalKeyframe?: (index: number, nextTimeSec: number) => void;
  onDeleteFocalKeyframe?: (index: number) => void;
  onApplyVisualFilterPresetToClip?: (clipId: string, presetId: VisualFilterPresetId) => void;
  agentCursor?: AgentCursorState | null;
}

interface LinkedDragMember {
  clipId: string;
  initialTrackId: string;
  initialStart: number;
  initialDuration: number;
  initialOffset: number;
  maxDuration: number;
}

interface TransitionTrackItem {
  id: string;
  clipId: string;
  clipName: string;
  trackId: string;
  edge: 'in' | 'out';
  transition: Exclude<TransitionType, 'none'>;
  duration: number;
  anchorTime: number;
  startTime: number;
  endTime: number;
  isCutJunction: boolean;
  locked: boolean;
}

interface TransitionEdgeAnchor {
  clipId: string;
  clipName: string;
  trackId: string;
  edge: 'in' | 'out';
  time: number;
  isCutJunction: boolean;
}

interface SnapGuideState {
  timeSec: number;
  kind: 'clip-edge' | 'marker' | 'playhead' | 'transition';
  label?: string;
}

type TimelineContextMenu =
  | {
      kind: 'clip';
      x: number;
      y: number;
      clipId: string;
      timeSec: number;
    }
  | {
      kind: 'transition';
      x: number;
      y: number;
      clipId: string;
      edge: 'in' | 'out';
    }
  | {
      kind: 'caption-word';
      x: number;
      y: number;
      wordId: string;
      lane: 'caption' | 'translation';
      timeSec: number;
    }
  | {
      kind: 'empty-lane';
      x: number;
      y: number;
      trackId: string;
      timeSec: number;
    }
  | {
      kind: 'track-header';
      x: number;
      y: number;
      trackId: string;
    }
  | {
      kind: 'ruler';
      x: number;
      y: number;
      timeSec: number;
    };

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
      linkedMembers: LinkedDragMember[];
    }
  | {
      kind: 'trim-left';
      clipId: string;
      trackId: string;
      initialX: number;
      initialStart: number;
      initialDuration: number;
      initialOffset: number;
      linkedMembers: LinkedDragMember[];
    }
  | {
      kind: 'trim-right';
      clipId: string;
      trackId: string;
      initialX: number;
      initialStart: number;
      initialDuration: number;
      maxDuration: number;
      linkedMembers: LinkedDragMember[];
    }
  | {
      kind: 'move-transition';
      sourceClipId: string;
      sourceEdge: 'in' | 'out';
      trackId: string;
      transition: Exclude<TransitionType, 'none'>;
      duration: number;
      initialX: number;
      initialAnchorTime: number;
    }
  | {
      kind: 'resize-transition';
      clipId: string;
      trackId: string;
      edge: 'in' | 'out';
      side: 'left' | 'right';
      isCutJunction: boolean;
      anchorTime: number;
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
    case 'flash_burn':
      return 'BRN';
    case 'split_reveal':
      return 'SPL';
    case 'spin_zoom':
      return 'SPN';
    case 'shake_cut':
      return 'SHK';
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
  isPlaying = false,
  seekRevision = 0,
  zoomCommand = null,
  totalDuration,
  selectedClipId,
  selectedClipIds = [],
  toolMode,
  snapEnabled,
  canUndo,
  canRedo,
  onSelectClip,
  onSetSelectedClipIds,
  onToggleSelectClip,
  onClearMultiSelect,
  onBatchDeleteClips,
  onBatchSetTransition,
  onBatchSetSpeed,
  onBatchToggleMute,
  onBatchDeleteCaptionWords,
  onBatchToggleCaptionCensor,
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
  onGenerateChaptersFromScenes,
  onApplyCrossDissolveAllV1,
  onDeleteMarker,
  onSetInPoint,
  onSetOutPoint,
  onClearInOut,
  onAddTrack,
  onDropAssetAtTimeline,
  onDropEffectOnClip,
  onDropTransitionOnClip,
  onOpenTransitionPanelForClip,
  onOpenEffectPanelForClip,
  onClearClipTransition,
  onClearClipEffect,
  onUpdateClip,
  onUpdateClipsBatch,
  onPlaceClips,
  onToggleLinkClip,
  onAddTextLayerAtTime,
  onAddSolidLayerAtTime,
  onAddMarkerAtTime,
  onToggleCaptionCut,
  onToggleCaptionCensor,
  onOpenClipInspector,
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
  onCancelFaceTrack,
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
  onAddFocalKeyframeAtTime,
  onMoveFocalKeyframe,
  onDeleteFocalKeyframe,
  onApplyVisualFilterPresetToClip,
  agentCursor,
}) => {
  const [pxPerSec, setPxPerSec] = useState(64);
  const [timelineHeight, setTimelineHeight] = useState(276);
  const [trackHeights, setTrackHeights] = useState<Record<string, number>>({});
  const [videoKeyframesOpen, setVideoKeyframesOpen] = useState<boolean>(false);
  const prevFocalCountRef = useRef<number>(cropFrame.focalTrack.length);
  useEffect(() => {
    const prev = prevFocalCountRef.current;
    const cur = cropFrame.focalTrack.length;
    if (prev === 0 && cur > 0) {
      setVideoKeyframesOpen(true);
    }
    prevFocalCountRef.current = cur;
  }, [cropFrame.focalTrack.length]);
  const [draggingFocalKf, setDraggingFocalKf] = useState<{
    index: number;
    startX: number;
    initialTime: number;
    previewTime: number;
    moved: boolean;
  } | null>(null);
  const draggingFocalKfRef = useRef(draggingFocalKf);
  draggingFocalKfRef.current = draggingFocalKf;

  useEffect(() => {
    if (!draggingFocalKf) return;
    const handleMove = (e: MouseEvent) => {
      const st = draggingFocalKfRef.current;
      if (!st) return;
      const dx = e.clientX - st.startX;
      const moved = st.moved || Math.abs(dx) > 3;
      const nextTime = Math.max(
        0,
        Math.min(
          Math.max(1, totalDuration),
          Number((st.initialTime + dx / Math.max(8, pxPerSecRef.current)).toFixed(2))
        )
      );
      setDraggingFocalKf({ ...st, previewTime: nextTime, moved });
    };
    const handleUp = () => {
      const st = draggingFocalKfRef.current;
      if (st) {
        if (st.moved && onMoveFocalKeyframe) {
          onMoveFocalKeyframe(st.index, st.previewTime);
        } else {
          onSeek(st.initialTime);
        }
      }
      setDraggingFocalKf(null);
    };
    window.addEventListener('mousemove', handleMove);
    window.addEventListener('mouseup', handleUp);
    return () => {
      window.removeEventListener('mousemove', handleMove);
      window.removeEventListener('mouseup', handleUp);
    };
  }, [draggingFocalKf !== null, totalDuration, onMoveFocalKeyframe, onSeek]);
  const [drag, setDrag] = useState<DragState | null>(null);
  const [contextMenu, setContextMenu] = useState<TimelineContextMenu | null>(null);
  const [selectedCaptionIds, setSelectedCaptionIds] = useState<string[]>([]);
  const [selectedTranslatedIds, setSelectedTranslatedIds] = useState<string[]>([]);
  const tracksCanvasRef = useRef<HTMLDivElement | null>(null);
  const suppressClickAfterMarqueeRef = useRef(false);
  const [marquee, setMarquee] = useState<{
    startX: number;
    startY: number;
    currentX: number;
    currentY: number;
    additive: boolean;
    initialClipIds: string[];
    initialCaptionIds: string[];
    initialTranslatedIds: string[];
    moved: boolean;
  } | null>(null);
  const marqueeRef = useRef(marquee);
  marqueeRef.current = marquee;

  // Keep subtitle selections pruned when captions change
  useEffect(() => {
    setSelectedCaptionIds((prev) => {
      if (prev.length === 0) return prev;
      const valid = new Set(captions.map((w) => w.id));
      const next = prev.filter((id) => valid.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [captions]);

  useEffect(() => {
    setSelectedTranslatedIds((prev) => {
      if (prev.length === 0) return prev;
      const valid = new Set(translatedCaptions.map((w) => w.id));
      const next = prev.filter((id) => valid.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [translatedCaptions]);

  const selectedCaptionSet = useMemo(() => new Set(selectedCaptionIds), [selectedCaptionIds]);
  const selectedTranslatedSet = useMemo(() => new Set(selectedTranslatedIds), [selectedTranslatedIds]);
  const totalSelectedSubtitles = selectedCaptionIds.length + selectedTranslatedIds.length;

  const clearAllSelections = useCallback(() => {
    setSelectedCaptionIds([]);
    setSelectedTranslatedIds([]);
    if (onClearMultiSelect) onClearMultiSelect();
    onSelectClip(null);
  }, [onClearMultiSelect, onSelectClip]);

  // Allow Delete / Backspace to remove marquee-selected subtitle blocks directly
  useEffect(() => {
    if (totalSelectedSubtitles === 0 || !onBatchDeleteCaptionWords) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Delete' && e.key !== 'Backspace') return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || (e.target as HTMLElement | null)?.isContentEditable) {
        return;
      }
      e.preventDefault();
      if (selectedClipIds.length >= 2 && onBatchDeleteClips) {
        onBatchDeleteClips(selectedClipIds, true);
      } else if (selectedClipIds.length === 1 && onBatchDeleteClips) {
        onBatchDeleteClips(selectedClipIds, true);
      }
      onBatchDeleteCaptionWords(selectedCaptionIds, selectedTranslatedIds);
      setSelectedCaptionIds([]);
      setSelectedTranslatedIds([]);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    onBatchDeleteCaptionWords,
    onBatchDeleteClips,
    selectedCaptionIds,
    selectedClipIds,
    selectedTranslatedIds,
    totalSelectedSubtitles,
  ]);

  const tracksRefForMarquee = useRef(tracks);
  tracksRefForMarquee.current = tracks;
  const clipsRefForMarquee = useRef(clips);
  clipsRefForMarquee.current = clips;
  const captionsRefForMarquee = useRef(captions);
  captionsRefForMarquee.current = captions;
  const translatedRefForMarquee = useRef(translatedCaptions);
  translatedRefForMarquee.current = translatedCaptions;

  const applyMarqueeHitTest = useCallback(
    (m: NonNullable<typeof marquee>) => {
      const canvas = tracksCanvasRef.current;
      if (!canvas) return;
      const trackById = new Map(tracksRefForMarquee.current.map((tr) => [tr.id, tr]));
      const rows: TrackRowBounds[] = [];
      const rowEls = canvas.querySelectorAll<HTMLElement>('[data-tl-track-id]');
      rowEls.forEach((el) => {
        const tid = el.dataset.tlTrackId;
        if (!tid) return;
        const tr = trackById.get(tid);
        if (!tr) return;
        rows.push({
          trackId: tid,
          type: tr.type,
          top: el.offsetTop,
          bottom: el.offsetTop + el.offsetHeight,
          locked: tr.locked,
          hidden: tr.hidden,
        });
      });

      const hit = computeMarqueeSelection({
        box: {
          left: Math.min(m.startX, m.currentX),
          right: Math.max(m.startX, m.currentX),
          top: Math.min(m.startY, m.currentY),
          bottom: Math.max(m.startY, m.currentY),
        },
        rows,
        clips: clipsRefForMarquee.current,
        captions: captionsRefForMarquee.current,
        translatedCaptions: translatedRefForMarquee.current,
        pxPerSec: pxPerSecRef.current,
      });

      const nextClips = m.additive
        ? Array.from(new Set([...m.initialClipIds, ...hit.clipIds]))
        : hit.clipIds;
      const nextCaps = m.additive
        ? Array.from(new Set([...m.initialCaptionIds, ...hit.captionIds]))
        : hit.captionIds;
      const nextTrans = m.additive
        ? Array.from(new Set([...m.initialTranslatedIds, ...hit.translatedIds]))
        : hit.translatedIds;

      if (onSetSelectedClipIds) {
        onSetSelectedClipIds(nextClips);
      } else {
        onSelectClip(nextClips.length > 0 ? nextClips[nextClips.length - 1] : null);
      }
      setSelectedCaptionIds(nextCaps);
      setSelectedTranslatedIds(nextTrans);
    },
    [onSelectClip, onSetSelectedClipIds]
  );

  useEffect(() => {
    if (!marquee) return;
    const handleMove = (e: MouseEvent) => {
      const cur = marqueeRef.current;
      const canvas = tracksCanvasRef.current;
      if (!cur || !canvas) return;
      const rect = canvas.getBoundingClientRect();
      const currentX = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
      const currentY = Math.max(0, Math.min(rect.height, e.clientY - rect.top));
      const moved =
        cur.moved ||
        Math.abs(currentX - cur.startX) > 4 ||
        Math.abs(currentY - cur.startY) > 4;
      const next = { ...cur, currentX, currentY, moved };
      setMarquee(next);
      if (moved) {
        applyMarqueeHitTest(next);
      }
    };
    const handleUp = () => {
      const cur = marqueeRef.current;
      if (cur?.moved) {
        suppressClickAfterMarqueeRef.current = true;
        window.setTimeout(() => {
          suppressClickAfterMarqueeRef.current = false;
        }, 60);
      }
      setMarquee(null);
    };
    window.addEventListener('mousemove', handleMove);
    window.addEventListener('mouseup', handleUp);
    return () => {
      window.removeEventListener('mousemove', handleMove);
      window.removeEventListener('mouseup', handleUp);
    };
  }, [marquee !== null, applyMarqueeHitTest]);

  const handleTracksMarqueeMouseDown = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (e.button !== 0 || toolMode === 'blade') return;
      const targetEl = e.target as HTMLElement | null;
      if (targetEl?.closest('button')) return;
      const canvas = tracksCanvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const startX = Math.max(0, e.clientX - rect.left);
      const startY = Math.max(0, e.clientY - rect.top);
      setSelectedTransition(null);
      setMarquee({
        startX,
        startY,
        currentX: startX,
        currentY: startY,
        additive: e.shiftKey || e.metaKey || e.ctrlKey,
        initialClipIds: selectedClipIds.length > 0 ? selectedClipIds : selectedClipId ? [selectedClipId] : [],
        initialCaptionIds: selectedCaptionIds,
        initialTranslatedIds: selectedTranslatedIds,
        moved: false,
      });
    },
    [selectedCaptionIds, selectedClipId, selectedClipIds, selectedTranslatedIds, toolMode]
  );

  const [scrollLeftPx, setScrollLeftPx] = useState(0);
  const [viewportWidthPx, setViewportWidthPx] = useState(1200);
  const [filmstripRevision, setFilmstripRevision] = useState(0);
  const [externalDrop, setExternalDrop] = useState<{
    timeSec: number;
    trackId: string | null;
  } | null>(null);
  const [clipDropTarget, setClipDropTarget] = useState<{
    clipId: string;
    kind: 'effect' | 'transition';
  } | null>(null);
  const [snapGuide, setSnapGuide] = useState<SnapGuideState | null>(null);
  const [selectedTransition, setSelectedTransition] = useState<{
    clipId: string;
    edge: 'in' | 'out';
  } | null>(null);
  const [transitionMovePreview, setTransitionMovePreview] = useState<{
    cursorTime: number;
    targetAnchor: TransitionEdgeAnchor | null;
    isSnapped: boolean;
    hasMoved: boolean;
  } | null>(null);
  const [transitionRowDrop, setTransitionRowDrop] = useState<{
    targetAnchor: TransitionEdgeAnchor;
  } | null>(null);
  const [fxRowDropActive, setFxRowDropActive] = useState(false);
  const transitionMovePreviewRef = useRef<{
    cursorTime: number;
    targetAnchor: TransitionEdgeAnchor | null;
    isSnapped: boolean;
    hasMoved: boolean;
  } | null>(null);
  const lastResizedTransitionDurRef = useRef<number | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const headersScrollRef = useRef<HTMLDivElement>(null);
  const zoomNavTrackRef = useRef<HTMLDivElement>(null);
  const pendingZoomScrollLeftRef = useRef<number | null>(null);
  const isZoomNavDraggingRef = useRef<boolean>(false);
  const pxPerSecRef = useRef<number>(pxPerSec);
  pxPerSecRef.current = pxPerSec;
  const [zoomNavDragMode, setZoomNavDragMode] = useState<'pan' | 'left' | 'right' | null>(null);
  const zoomNavDragRef = useRef<{
    mode: 'pan' | 'left' | 'right';
    startX: number;
    trackWidth: number;
    initStartRatio: number;
    initEndRatio: number;
  } | null>(null);
  const scrollRafRef = useRef<number | null>(null);
  const lastMoveIntentRef = useRef<ClipPlacementMove[] | null>(null);
  const dragHistoryRecordedRef = useRef(false);

  const selectedClip = useMemo(
    () => clips.find((c) => c.id === selectedClipId) ?? null,
    [clips, selectedClipId]
  );

  // Derive all transition clips & video segment cut junctions for the dedicated Transition (TR) row
  const { transitionTrackItems, transitionEdgeAnchors, emptyCutJunctions } = useMemo(() => {
    const lockedTrackIds = new Set(tracks.filter((tr) => tr.locked).map((tr) => tr.id));
    const visualClips = clips
      .filter((c) => c.type !== 'audio')
      .slice()
      .sort((a, b) => a.startTime - b.startTime);

    const byTrack = new Map<string, TimelineClip[]>();
    for (const c of visualClips) {
      const list = byTrack.get(c.trackId);
      if (list) list.push(c);
      else byTrack.set(c.trackId, [c]);
    }

    const items: TransitionTrackItem[] = [];
    const anchors: TransitionEdgeAnchor[] = [];
    const emptyCuts: TransitionEdgeAnchor[] = [];

    for (const [trackId, trackClips] of byTrack.entries()) {
      const isLocked = lockedTrackIds.has(trackId);
      for (let i = 0; i < trackClips.length; i++) {
        const clip = trackClips[i];
        const prev = i > 0 ? trackClips[i - 1] : null;
        const next = i < trackClips.length - 1 ? trackClips[i + 1] : null;
        const clipStart = clip.startTime;
        const clipEnd = clip.startTime + clip.duration;
        const prevTouches = prev != null && Math.abs(prev.startTime + prev.duration - clipStart) < 0.08;
        const nextTouches = next != null && Math.abs(next.startTime - clipEnd) < 0.08;
        const dur = Math.max(
          0.15,
          Math.min(clip.transitionDuration ?? 0.55, Math.max(0.2, clip.duration * 0.5))
        );

        if (!isLocked) {
          anchors.push({
            clipId: clip.id,
            clipName: clip.name,
            trackId,
            edge: 'in',
            time: clipStart,
            isCutJunction: prevTouches,
          });
          anchors.push({
            clipId: clip.id,
            clipName: clip.name,
            trackId,
            edge: 'out',
            time: clipEnd,
            isCutJunction: nextTouches,
          });
        }

        if (clip.transitionIn !== 'none') {
          const half = dur / 2;
          const spanStart = prevTouches ? Math.max(0, clipStart - half) : clipStart;
          const spanEnd = prevTouches ? clipStart + half : clipStart + dur;
          items.push({
            id: `${clip.id}::in`,
            clipId: clip.id,
            clipName: clip.name,
            trackId,
            edge: 'in',
            transition: clip.transitionIn,
            duration: dur,
            anchorTime: clipStart,
            startTime: spanStart,
            endTime: spanEnd,
            isCutJunction: prevTouches,
            locked: isLocked,
          });
        } else if (prevTouches && !isLocked && prev && prev.transitionOut === 'none') {
          emptyCuts.push({
            clipId: clip.id,
            clipName: clip.name,
            trackId,
            edge: 'in',
            time: clipStart,
            isCutJunction: true,
          });
        }

        if (clip.transitionOut !== 'none') {
          const nextHasIn = nextTouches && next != null && next.transitionIn !== 'none';
          const centerOnCut = nextTouches && !nextHasIn;
          const half = dur / 2;
          const spanStart = centerOnCut ? Math.max(0, clipEnd - half) : Math.max(0, clipEnd - dur);
          const spanEnd = centerOnCut ? clipEnd + half : clipEnd;
          items.push({
            id: `${clip.id}::out`,
            clipId: clip.id,
            clipName: clip.name,
            trackId,
            edge: 'out',
            transition: clip.transitionOut,
            duration: dur,
            anchorTime: clipEnd,
            startTime: spanStart,
            endTime: spanEnd,
            isCutJunction: centerOnCut,
            locked: isLocked,
          });
        }
      }
    }

    return {
      transitionTrackItems: items,
      transitionEdgeAnchors: anchors,
      emptyCutJunctions: emptyCuts,
    };
  }, [clips, tracks]);

  // Active video effects rendered on the dedicated FX Effects Overlay lane above video tracks
  const effectOverlayItems = useMemo(() => {
    const lockedTrackIds = new Set(tracks.filter((tr) => tr.locked).map((tr) => tr.id));
    return clips
      .filter((c) => c.type !== 'audio' && c.videoEffect && c.videoEffect !== 'none')
      .map((c) => ({
        clipId: c.id,
        clipName: c.name,
        trackId: c.trackId,
        effectId: c.videoEffect!,
        effectLabel: getVideoEffectLabel(c.videoEffect!, lang),
        intensity: c.videoEffectIntensity ?? 0.75,
        startTime: c.startTime,
        duration: c.duration,
        locked: lockedTrackIds.has(c.trackId),
      }))
      .sort((a, b) => a.startTime - b.startTime);
  }, [clips, tracks, lang]);

  const hasFxOverlayRow = effectOverlayItems.length > 0 || fxRowDropActive;

  // Auto-scroll timeline horizontally so the playhead is always positioned in view
  // (follows live playback like Premiere/Resolve/CapCut, and immediately jumps on |<, >|, marker/word seek)
  const dragKindRef = useRef<DragState['kind'] | null>(null);
  dragKindRef.current = drag?.kind ?? null;
  const lastAutoScrollSeekRevRef = useRef<number>(seekRevision);

  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;
    if (dragKindRef.current === 'scrub' || isZoomNavDraggingRef.current) return;

    const viewW = container.clientWidth;
    if (viewW <= 0) return;

    const curPxPerSec = pxPerSecRef.current;
    const playheadPx = currentTime * curPxPerSec;
    const curLeft = container.scrollLeft;
    const isExplicitSeek = seekRevision !== lastAutoScrollSeekRevRef.current;
    lastAutoScrollSeekRevRef.current = seekRevision;

    if (currentTime <= 0.05) {
      if (curLeft > 1) {
        container.scrollLeft = 0;
        setScrollLeftPx(0);
      }
      return;
    }

    const leftMargin = isPlaying ? 24 : 36;
    const rightMargin = isPlaying ? Math.min(72, viewW * 0.12) : 48;
    const isOffLeft = playheadPx < curLeft + leftMargin;
    const isOffRight = playheadPx > curLeft + viewW - rightMargin;

    if (isOffLeft || isOffRight || (isExplicitSeek && (playheadPx < curLeft + 16 || playheadPx > curLeft + viewW - 24))) {
      const targetOffsetRatio = isPlaying ? 0.16 : 0.28;
      const maxScroll = Math.max(0, container.scrollWidth - viewW);
      const nextLeft = Math.max(
        0,
        Math.min(maxScroll, Math.round(playheadPx - viewW * targetOffsetRatio))
      );
      if (Math.abs(nextLeft - curLeft) > 1) {
        container.scrollLeft = nextLeft;
        setScrollLeftPx(nextLeft);
      }
    }
  }, [currentTime, isPlaying, seekRevision]);

  const selectedTransitionItem = useMemo(() => {
    if (!selectedTransition) return null;
    return (
      transitionTrackItems.find(
        (item) =>
          item.clipId === selectedTransition.clipId && item.edge === selectedTransition.edge
      ) ?? null
    );
  }, [selectedTransition, transitionTrackItems]);

  // Clear stale transition selection if the transition was deleted externally
  useEffect(() => {
    if (selectedTransition && !selectedTransitionItem) {
      setSelectedTransition(null);
    }
  }, [selectedTransition, selectedTransitionItem]);

  // Allow Delete / Backspace to delete ONLY the selected transition clip (capture phase before clip delete)
  useEffect(() => {
    if (!selectedTransitionItem || selectedTransitionItem.locked) return;
    const handleTransitionKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        e.stopImmediatePropagation();
        onClearClipTransition?.(selectedTransitionItem.clipId, selectedTransitionItem.edge);
        setSelectedTransition(null);
      } else if (e.key === 'Escape') {
        setSelectedTransition(null);
      }
    };
    window.addEventListener('keydown', handleTransitionKeyDown, { capture: true });
    return () => {
      window.removeEventListener('keydown', handleTransitionKeyDown, { capture: true });
    };
  }, [selectedTransitionItem, onClearClipTransition]);

  // Track timeline viewport width & subscribe to zoom-dynamic filmstrip frame arrivals
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (el) {
      setViewportWidthPx(Math.max(480, el.clientWidth));
      if (typeof ResizeObserver !== 'undefined') {
        const ro = new ResizeObserver((entries) => {
          for (const entry of entries) {
            if (entry.contentRect.width > 0) {
              setViewportWidthPx(Math.max(480, Math.round(entry.contentRect.width)));
            }
          }
        });
        ro.observe(el);
        const unsub = subscribeFilmstripUpdates(() => {
          setFilmstripRevision((v) => v + 1);
        });
        return () => {
          ro.disconnect();
          unsub();
        };
      }
    }
    return subscribeFilmstripUpdates(() => {
      setFilmstripRevision((v) => v + 1);
    });
  }, []);

  // Close context menu on outside click or Escape
  useEffect(() => {
    if (!contextMenu) return;
    const handleClose = () => setContextMenu(null);
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setContextMenu(null);
    };
    window.addEventListener('click', handleClose);
    window.addEventListener('keydown', handleKey);
    window.addEventListener('resize', handleClose);
    return () => {
      window.removeEventListener('click', handleClose);
      window.removeEventListener('keydown', handleKey);
      window.removeEventListener('resize', handleClose);
    };
  }, [contextMenu]);

  const getLinkedMembers = (clip: TimelineClip): LinkedDragMember[] => {
    if (!clip.linkGroupId) {
      return [
        {
          clipId: clip.id,
          initialTrackId: clip.trackId,
          initialStart: clip.startTime,
          initialDuration: clip.duration,
          initialOffset: clip.sourceOffset,
          maxDuration: Math.max(clip.duration + 30, clip.sourceDuration - clip.sourceOffset),
        },
      ];
    }
    const members = clips.filter((c) => {
      if (c.linkGroupId !== clip.linkGroupId) return false;
      const track = tracks.find((tItem) => tItem.id === c.trackId);
      return !track?.locked;
    });
    const list = members.length > 0 ? members : [clip];
    return list.map((c) => ({
      clipId: c.id,
      initialTrackId: c.trackId,
      initialStart: c.startTime,
      initialDuration: c.duration,
      initialOffset: c.sourceOffset,
      maxDuration: Math.max(c.duration + 30, c.sourceDuration - c.sourceOffset),
    }));
  };

  const clientXToTimeSec = (clientX: number): number => {
    const container = scrollContainerRef.current;
    if (!container) return currentTime;
    const rect = container.getBoundingClientRect();
    const x = clientX - rect.left + container.scrollLeft;
    return Math.max(0, Math.min(timelineSeconds, Number((x / pxPerSec).toFixed(2))));
  };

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

  const [activeHeightPreset, setActiveHeightPreset] = useState<'sm' | 'md' | 'lg'>('md');

  const applyLayerHeightPreset = (preset: 'sm' | 'md' | 'lg') => {
    setActiveHeightPreset(preset);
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

  const timelineSeconds = Math.max(24, Math.ceil(totalDuration + Math.min(16, Math.max(6, totalDuration * 0.03))));

  // The needles follow playheadStore directly, so they move every frame while
  // playing without re-rendering the timeline.
  const needleRef = useRef<HTMLDivElement | null>(null);
  const miniNeedleRef = useRef<HTMLDivElement | null>(null);
  const placeNeedles = useCallback(
    (time: number) => {
      if (needleRef.current) needleRef.current.style.transform = `translateX(${time * pxPerSec}px)`;
      if (miniNeedleRef.current) {
        miniNeedleRef.current.style.left = `${Math.min(100, (time / Math.max(1, timelineSeconds)) * 100)}%`;
      }
    },
    [pxPerSec, timelineSeconds]
  );
  usePlayheadEffect(placeNeedles, [placeNeedles]);
  const setNeedleEl = useCallback(
    (el: HTMLDivElement | null) => {
      needleRef.current = el;
      if (el) placeNeedles(playheadStore.getTime());
    },
    [placeNeedles]
  );
  const setMiniNeedleEl = useCallback(
    (el: HTMLDivElement | null) => {
      miniNeedleRef.current = el;
      if (el) placeNeedles(playheadStore.getTime());
    },
    [placeNeedles]
  );
  const safeViewportW = Math.max(320, viewportWidthPx);
  const fitPxPerSec = Math.max(0.03, Math.min(120, (safeViewportW - 12) / timelineSeconds));
  const minPxPerSec = Math.min(fitPxPerSec, 12);
  const maxPxPerSec = 260;
  const effectivePxPerSec = Math.max(minPxPerSec, Math.min(maxPxPerSec, pxPerSec));
  const timelineWidth = Math.max(safeViewportW, Math.ceil(timelineSeconds * effectivePxPerSec));

  // Keep scroll position locked to anchor point synchronously whenever pxPerSec changes via zoom bar or controls
  useLayoutEffect(() => {
    if (pendingZoomScrollLeftRef.current === null) return;
    const el = scrollContainerRef.current;
    const targetLeft = Math.max(0, pendingZoomScrollLeftRef.current);
    pendingZoomScrollLeftRef.current = null;
    if (el) {
      el.scrollLeft = targetLeft;
      setScrollLeftPx(el.scrollLeft);
    }
  }, [pxPerSec, timelineWidth]);

  // Helper: fit entire timeline into viewport (works for 10-second clips AND 3-hour matches/movies!)
  const handleFitTimeline = useCallback(() => {
    pendingZoomScrollLeftRef.current = 0;
    setPxPerSec(fitPxPerSec);
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollLeft = 0;
      setScrollLeftPx(0);
    }
  }, [fitPxPerSec]);

  // Helper: zoom centered around playhead (or viewport center)
  const handleZoomByFactor = useCallback(
    (factor: number) => {
      const el = scrollContainerRef.current;
      const curPx = Math.max(minPxPerSec, pxPerSecRef.current);
      const nextPx = Math.max(minPxPerSec, Math.min(maxPxPerSec, curPx * factor));
      if (el) {
        const viewW = Math.max(320, el.clientWidth);
        const playheadPx = currentTime * curPx;
        const playheadInView = playheadPx >= el.scrollLeft && playheadPx <= el.scrollLeft + viewW;
        const anchorSec = playheadInView
          ? currentTime
          : (el.scrollLeft + viewW * 0.5) / curPx;
        const anchorOffsetPx = playheadInView ? playheadPx - el.scrollLeft : viewW * 0.5;
        pendingZoomScrollLeftRef.current = Math.max(0, anchorSec * nextPx - anchorOffsetPx);
      }
      setPxPerSec(nextPx);
    },
    [currentTime, minPxPerSec, maxPxPerSec]
  );

  // Logarithmic slider value 0..100 for ultra-smooth zooming across 0.04..260 px/s
  const logZoomRatio = Math.log(maxPxPerSec / Math.max(0.01, minPxPerSec));
  const zoomSliderValue = Math.max(
    0,
    Math.min(
      100,
      Math.round((Math.log(effectivePxPerSec / Math.max(0.01, minPxPerSec)) / Math.max(0.001, logZoomRatio)) * 100)
    )
  );
  const handleZoomSliderChange = (val0to100: number) => {
    const ratio = Math.max(0, Math.min(1, val0to100 / 100));
    const nextPx = Math.max(minPxPerSec, Math.min(maxPxPerSec, minPxPerSec * Math.pow(maxPxPerSec / minPxPerSec, ratio)));
    const el = scrollContainerRef.current;
    if (el) {
      const viewW = Math.max(320, el.clientWidth);
      const centerSec = (el.scrollLeft + viewW * 0.5) / Math.max(0.01, effectivePxPerSec);
      pendingZoomScrollLeftRef.current = Math.max(0, centerSec * nextPx - viewW * 0.5);
    }
    setPxPerSec(nextPx);
  };

  // Respond to external zoom commands (e.g. AI/MCP zoom_timeline action)
  const lastZoomCmdRevRef = useRef<number>(0);
  useEffect(() => {
    if (!zoomCommand || zoomCommand.rev === lastZoomCmdRevRef.current) return;
    lastZoomCmdRevRef.current = zoomCommand.rev;
    if (zoomCommand.mode === 'fit') {
      handleFitTimeline();
    } else if (typeof zoomCommand.pxPerSec === 'number' && Number.isFinite(zoomCommand.pxPerSec)) {
      setPxPerSec(Math.max(minPxPerSec, Math.min(maxPxPerSec, zoomCommand.pxPerSec)));
    } else if (zoomCommand.mode === 'in') {
      handleZoomByFactor(1.45);
    } else if (zoomCommand.mode === 'out') {
      handleZoomByFactor(0.65);
    }
  }, [zoomCommand, handleFitTimeline, handleZoomByFactor, minPxPerSec, maxPxPerSec]);

  // Premiere Pro Bottom Zoom-Navigator Scrollbar drag controller (center pan + left/right edge zoom)
  useEffect(() => {
    if (!zoomNavDragMode) return;
    const handleMove = (e: MouseEvent) => {
      const state = zoomNavDragRef.current;
      const el = scrollContainerRef.current;
      if (!state || !el) return;

      const viewW = Math.max(320, el.clientWidth);
      const deltaRatio = (e.clientX - state.startX) / Math.max(40, state.trackWidth);
      const minSpanRatio = Math.min(0.95, Math.max(0.004, viewW / (timelineSeconds * maxPxPerSec)));

      if (state.mode === 'pan') {
        const span = state.initEndRatio - state.initStartRatio;
        const nextStart = Math.max(0, Math.min(1 - span, state.initStartRatio + deltaRatio));
        const curWidth = Math.max(viewW, timelineSeconds * pxPerSecRef.current);
        const nextScroll = Math.max(0, Math.min(curWidth - viewW, nextStart * curWidth));
        el.scrollLeft = nextScroll;
        setScrollLeftPx(nextScroll);
      } else if (state.mode === 'right') {
        const leftTimeSec = state.initStartRatio * timelineSeconds;
        const nextEnd = Math.max(
          state.initStartRatio + minSpanRatio,
          Math.min(1, state.initEndRatio + deltaRatio)
        );
        const visibleSec = Math.max(0.5, (nextEnd - state.initStartRatio) * timelineSeconds);
        const nextPx = Math.max(minPxPerSec, Math.min(maxPxPerSec, viewW / visibleSec));
        pendingZoomScrollLeftRef.current = Math.max(0, leftTimeSec * nextPx);
        setPxPerSec(nextPx);
      } else if (state.mode === 'left') {
        const rightTimeSec = state.initEndRatio * timelineSeconds;
        const nextStart = Math.max(
          0,
          Math.min(state.initEndRatio - minSpanRatio, state.initStartRatio + deltaRatio)
        );
        const visibleSec = Math.max(0.5, (state.initEndRatio - nextStart) * timelineSeconds);
        const nextPx = Math.max(minPxPerSec, Math.min(maxPxPerSec, viewW / visibleSec));
        pendingZoomScrollLeftRef.current = Math.max(0, rightTimeSec * nextPx - viewW);
        setPxPerSec(nextPx);
      }
    };

    const handleUp = () => {
      zoomNavDragRef.current = null;
      isZoomNavDraggingRef.current = false;
      setZoomNavDragMode(null);
    };

    window.addEventListener('mousemove', handleMove);
    window.addEventListener('mouseup', handleUp);
    return () => {
      window.removeEventListener('mousemove', handleMove);
      window.removeEventListener('mouseup', handleUp);
    };
  }, [zoomNavDragMode, timelineSeconds, minPxPerSec, maxPxPerSec]);

  // Keyboard shortcut Shift+Z to fit entire timeline into view (Premiere / Resolve standard)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.shiftKey && (e.key === 'Z' || e.key === 'z') && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        handleFitTimeline();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleFitTimeline]);

  const computeClipFilmstripTileWidth = (asset: MediaAsset, rowH: number): number => {
    const ar =
      asset.width > 0 && asset.height > 0
        ? Math.max(0.65, Math.min(2.1, asset.width / asset.height))
        : 16 / 9;
    return Math.max(46, Math.min(112, Math.round(Math.max(32, rowH - 6) * ar)));
  };

  // Zoom-dynamic on-demand filmstrip scheduler: whenever zoom (pxPerSec), scroll position,
  // track heights, or video clips change, decode exact frames for the visible tiles.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const visStartPx = Math.max(0, scrollLeftPx - 240);
      const visEndPx = scrollLeftPx + viewportWidthPx + 240;
      const missingByAsset = new Map<
        string,
        { url: string; duration: number; aspectRatio: number; times: number[] }
      >();

      for (const clip of clips) {
        if (clip.type !== 'video') continue;
        const asset = assets.get(clip.assetId);
        if (!asset || !asset.url || asset.duration <= 0) continue;

        const clipLeftPx = clip.startTime * pxPerSec;
        const clipWidthPx = Math.max(28, clip.duration * pxPerSec);
        if (clipLeftPx + clipWidthPx < visStartPx || clipLeftPx > visEndPx) continue;

        const tr = tracks.find((tItem) => tItem.id === clip.trackId);
        const rowH = tr ? (trackHeights[tr.id] ?? (tr.type === 'video' ? 64 : 52)) : 64;
        const tileW = computeClipFilmstripTileWidth(asset, rowH);
        const totalTiles = Math.max(1, Math.ceil(clipWidthPx / tileW));
        const firstVisibleTile = Math.max(0, Math.floor((visStartPx - clipLeftPx) / tileW));
        const lastVisibleTile = Math.min(
          totalTiles - 1,
          Math.ceil((visEndPx - clipLeftPx) / tileW)
        );
        const speed = clip.speed || 1;
        const maxDeltaSec = Math.max(0.14, (tileW / Math.max(12, pxPerSec)) * 0.42 * speed);

        for (let ti = firstVisibleTile; ti <= lastVisibleTile; ti++) {
          const tileCenterPx = Math.min(clipWidthPx, (ti + 0.5) * tileW);
          const localTime = (tileCenterPx / Math.max(1, clipWidthPx)) * clip.duration;
          const rawSourceTime = clip.reversed
            ? Math.max(0, clip.sourceOffset + Math.max(0, clip.duration - localTime) * speed)
            : Math.max(0, clip.sourceOffset + localTime * speed);
          const qTime = quantizeFilmstripTime(rawSourceTime, pxPerSec, tileW);
          const { isExact } = getDynamicFilmstripUrl(
            asset.id,
            qTime,
            asset.filmstrip,
            asset.thumbnailUrl,
            maxDeltaSec
          );
          if (!isExact) {
            let bucket = missingByAsset.get(asset.id);
            if (!bucket) {
              bucket = {
                url: asset.url,
                duration: asset.duration,
                aspectRatio:
                  asset.width > 0 && asset.height > 0 ? asset.width / asset.height : 16 / 9,
                times: [],
              };
              missingByAsset.set(asset.id, bucket);
            }
            bucket.times.push(qTime);
          }
        }
      }

      for (const [assetId, req] of missingByAsset.entries()) {
        requestDynamicFilmstripTimes(assetId, req.url, req.duration, req.times, req.aspectRatio);
      }
    }, 75);

    return () => window.clearTimeout(timer);
  }, [assets, clips, pxPerSec, scrollLeftPx, trackHeights, tracks, viewportWidthPx, filmstripRevision]);

  const computeMagneticSnap = (opts: {
    rawTime: number;
    duration?: number;
    trackId?: string;
    excludeClipIds?: Set<string>;
  }): { snappedTime: number; guide: SnapGuideState | null } => {
    const clamped = Math.max(0, opts.rawTime);
    if (!snapEnabled) return { snappedTime: clamped, guide: null };

    const sameTrackThresholdSec = 10 / Math.max(12, pxPerSec);
    const playheadThresholdSec = 9 / Math.max(12, pxPerSec);
    const crossTrackThresholdSec = 7 / Math.max(12, pxPerSec);

    type SnapCandidate = {
      time: number;
      kind: SnapGuideState['kind'];
      thresholdSec: number;
      priorityPenaltyPx: number;
      label?: string;
    };

    const candidates: SnapCandidate[] = [
      {
        time: 0,
        kind: 'playhead',
        thresholdSec: playheadThresholdSec,
        priorityPenaltyPx: 1,
        label: '00:00',
      },
      {
        time: currentTime,
        kind: 'playhead',
        thresholdSec: playheadThresholdSec,
        priorityPenaltyPx: 1.5,
        label: lang === 'tr' ? 'İmleç' : 'Playhead',
      },
    ];

    for (const m of markers) {
      const markerPoints =
        m.endTime && m.endTime > m.time
          ? [m.time, m.triggerTime ?? m.time, m.endTime]
          : [m.time];
      for (const pt of markerPoints) {
        candidates.push({
          time: pt,
          kind: 'marker',
          thresholdSec: sameTrackThresholdSec,
          priorityPenaltyPx: 0.5,
          label: m.label || (lang === 'tr' ? 'İşaretçi' : 'Marker'),
        });
      }
    }

    for (const c of clips) {
      if (opts.excludeClipIds?.has(c.id)) continue;
      const isSameTrack = opts.trackId != null && c.trackId === opts.trackId;
      const thresh = isSameTrack ? sameTrackThresholdSec : crossTrackThresholdSec;
      const penalty = isSameTrack ? 0 : 3.2;
      candidates.push({
        time: c.startTime,
        kind: 'clip-edge',
        thresholdSec: thresh,
        priorityPenaltyPx: penalty,
        label: isSameTrack ? c.name : undefined,
      });
      candidates.push({
        time: c.startTime + c.duration,
        kind: 'clip-edge',
        thresholdSec: thresh,
        priorityPenaltyPx: penalty,
        label: isSameTrack ? c.name : undefined,
      });
    }

    for (const bt of beatTimes) {
      candidates.push({
        time: bt,
        kind: 'marker',
        thresholdSec: crossTrackThresholdSec,
        priorityPenaltyPx: 3.5,
      });
    }

    if (directorOverlayEnabled) {
      for (const cut of directorSceneCuts) {
        candidates.push({
          time: cut.timeSec,
          kind: 'marker',
          thresholdSec: crossTrackThresholdSec,
          priorityPenaltyPx: 2.5,
          label: cut.label,
        });
      }
    }

    let bestScore = Infinity;
    let bestSnappedStart = clamped;
    let bestGuide: SnapGuideState | null = null;

    const clipDur = typeof opts.duration === 'number' && opts.duration > 0 ? opts.duration : 0;

    for (const cand of candidates) {
      // Check leading edge (startTime)
      const distStartSec = Math.abs(clamped - cand.time);
      if (distStartSec <= cand.thresholdSec) {
        const score = distStartSec * pxPerSec + cand.priorityPenaltyPx;
        if (score < bestScore) {
          bestScore = score;
          bestSnappedStart = Math.max(0, cand.time);
          bestGuide = {
            timeSec: cand.time,
            kind: cand.kind,
            label: cand.label,
          };
        }
      }

      // Check trailing edge (startTime + duration) so clips magnetic-snap tail-to-head too
      if (clipDur > 0) {
        const rawEnd = clamped + clipDur;
        const distEndSec = Math.abs(rawEnd - cand.time);
        if (distEndSec <= cand.thresholdSec && cand.time - clipDur >= -0.001) {
          const score = distEndSec * pxPerSec + cand.priorityPenaltyPx;
          if (score < bestScore) {
            bestScore = score;
            bestSnappedStart = Math.max(0, cand.time - clipDur);
            bestGuide = {
              timeSec: cand.time,
              kind: cand.kind,
              label: cand.label,
            };
          }
        }
      }
    }

    return { snappedTime: bestSnappedStart, guide: bestGuide };
  };

  const snapTime = (
    rawTime: number,
    excludeClipIds?: Set<string>,
    trackId?: string,
    duration?: number
  ): number => {
    return computeMagneticSnap({ rawTime, excludeClipIds, trackId, duration }).snappedTime;
  };

  const findMagneticTransitionAnchor = (
    rawTime: number,
    preferredTrackId?: string,
    magneticOnly = false
  ): { anchor: TransitionEdgeAnchor | null; isSnapped: boolean; guide: SnapGuideState | null } => {
    if (transitionEdgeAnchors.length === 0) {
      return { anchor: null, isSnapped: false, guide: null };
    }
    const snapThreshSec = (snapEnabled ? 18 : 10) / Math.max(12, pxPerSec);
    let bestAnchor: TransitionEdgeAnchor | null = null;
    let bestScore = Infinity;
    let bestDistSec = Infinity;

    for (const a of transitionEdgeAnchors) {
      const distSec = Math.abs(rawTime - a.time);
      const trackPenalty = preferredTrackId && a.trackId !== preferredTrackId ? 0.08 : 0;
      const cutBonus = a.isCutJunction ? -0.02 : 0;
      const score = distSec + trackPenalty + cutBonus;
      if (score < bestScore) {
        bestScore = score;
        bestAnchor = a;
        bestDistSec = distSec;
      }
    }

    if (!bestAnchor) return { anchor: null, isSnapped: false, guide: null };
    const isSnapped = snapEnabled && bestDistSec <= snapThreshSec;
    if (magneticOnly && !isSnapped) {
      return { anchor: null, isSnapped: false, guide: null };
    }

    // Check if a marker also aligns near the snapped anchor
    const nearbyMarker = snapEnabled
      ? markers.find((m) => Math.abs(m.time - bestAnchor!.time) <= snapThreshSec)
      : undefined;

    return {
      anchor: bestAnchor,
      isSnapped,
      guide: isSnapped
        ? {
            timeSec: bestAnchor.time,
            kind: nearbyMarker ? 'marker' : 'transition',
            label: nearbyMarker
              ? nearbyMarker.label
              : `${bestAnchor.clipName} · ${bestAnchor.edge === 'in' ? 'IN' : 'OUT'}`,
          }
        : null,
    };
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

      if (drag.kind === 'move-transition') {
        const hasMoved = Math.abs(e.clientX - drag.initialX) > 4;
        const rawTime = Math.max(0, Math.min(timelineSeconds, drag.initialAnchorTime + deltaSec));
        const { anchor, isSnapped, guide } = findMagneticTransitionAnchor(
          rawTime,
          drag.trackId,
          false
        );
        const preview = {
          cursorTime: isSnapped && anchor ? anchor.time : rawTime,
          targetAnchor: anchor,
          isSnapped,
          hasMoved,
        };
        transitionMovePreviewRef.current = preview;
        setTransitionMovePreview(preview);
        setSnapGuide(hasMoved ? guide : null);
        return;
      }

      if (drag.kind === 'resize-transition') {
        const signedDelta = drag.side === 'right' ? deltaSec : -deltaSec;
        const scaleFactor = drag.isCutJunction ? 2 : 1;
        let nextDur = Math.max(
          0.15,
          Math.min(drag.maxDuration, drag.initialDuration + signedDelta * scaleFactor)
        );
        let resizeGuide: SnapGuideState | null = null;

        if (snapEnabled) {
          const movingEdgeTime = drag.isCutJunction
            ? drag.side === 'right'
              ? drag.anchorTime + nextDur / 2
              : Math.max(0, drag.anchorTime - nextDur / 2)
            : drag.edge === 'in'
              ? drag.anchorTime + nextDur
              : Math.max(0, drag.anchorTime - nextDur);
          const { snappedTime, guide } = computeMagneticSnap({
            rawTime: movingEdgeTime,
            trackId: drag.trackId,
            excludeClipIds: new Set([drag.clipId]),
          });
          if (guide) {
            const snappedDur = drag.isCutJunction
              ? Math.abs(snappedTime - drag.anchorTime) * 2
              : Math.abs(snappedTime - drag.anchorTime);
            if (snappedDur >= 0.15 && snappedDur <= drag.maxDuration) {
              nextDur = snappedDur;
              resizeGuide = guide;
            }
          }
        }

        const roundedDur = Number(nextDur.toFixed(2));
        lastResizedTransitionDurRef.current = roundedDur;
        setSnapGuide(resizeGuide);
        onUpdateClip(drag.clipId, { transitionDuration: roundedDur }, false);
        return;
      }

      if (drag.kind === 'move') {
        // Use all compatible unlocked tracks (including hidden-when-empty V2/A2) so dragging
        // upward from V1 or overlapping an existing clip can smoothly promote onto overlay tracks.
        const compatibleType = drag.clipType === 'audio' ? 'audio' : 'video';
        const compatibleTracks = tracks.filter(
          (tr) => tr.type === compatibleType && !tr.locked
        );
        const avgRowH =
          compatibleTracks.length > 0
            ? compatibleTracks.reduce(
                (acc, tr) => acc + (trackHeights[tr.id] ?? (tr.type === 'video' ? 64 : 52)),
                0
              ) / compatibleTracks.length
            : 54;
        const deltaRows = Math.round((e.clientY - drag.initialY) / Math.max(36, avgRowH));
        const origIdx = compatibleTracks.findIndex((tr) => tr.id === drag.initialTrackId);
        let desiredTrackId = drag.initialTrackId;
        if (origIdx !== -1 && deltaRows !== 0) {
          const targetIdx = Math.max(0, Math.min(compatibleTracks.length - 1, origIdx + deltaRows));
          desiredTrackId = compatibleTracks[targetIdx].id;
        }

        const excludeSet = new Set(drag.linkedMembers.map((m) => m.clipId));
        const { snappedTime, guide } = computeMagneticSnap({
          rawTime: drag.initialStart + deltaSec,
          duration: drag.duration,
          trackId: desiredTrackId,
          excludeClipIds: excludeSet,
        });
        setSnapGuide(guide);

        const minMemberStart = Math.min(...drag.linkedMembers.map((m) => m.initialStart));
        const appliedDelta = Math.max(-minMemberStart, snappedTime - drag.initialStart);

        const moves: ClipPlacementMove[] = drag.linkedMembers.map((m) => ({
          clipId: m.clipId,
          startTime: Math.max(0, m.initialStart + appliedDelta),
          trackId: m.clipId === drag.clipId ? desiredTrackId : m.initialTrackId,
        }));
        lastMoveIntentRef.current = moves;
        const shouldRecordHistory = !dragHistoryRecordedRef.current;
        dragHistoryRecordedRef.current = true;

        if (onPlaceClips) {
          onPlaceClips(moves, false, shouldRecordHistory);
        } else if (drag.linkedMembers.length > 1) {
          onUpdateClipsBatch(
            moves.map((mv) => ({
              clipId: mv.clipId,
              patch: { startTime: mv.startTime, trackId: mv.trackId },
            })),
            shouldRecordHistory
          );
        } else {
          onUpdateClip(
            moves[0].clipId,
            { startTime: moves[0].startTime, trackId: moves[0].trackId },
            shouldRecordHistory
          );
        }
      } else if (drag.kind === 'trim-left') {
        const minNegative = Math.max(...drag.linkedMembers.map((m) => -m.initialOffset));
        const maxPositive = Math.min(...drag.linkedMembers.map((m) => m.initialDuration - 0.25));
        const excludeSet = new Set(drag.linkedMembers.map((m) => m.clipId));
        const rawStart = Math.max(0, drag.initialStart + Math.max(minNegative, Math.min(maxPositive, deltaSec)));
        const { snappedTime, guide } = computeMagneticSnap({
          rawTime: rawStart,
          trackId: drag.trackId,
          excludeClipIds: excludeSet,
        });
        let clampedDelta = Math.max(
          minNegative,
          Math.min(maxPositive, snappedTime - drag.initialStart)
        );
        // Prevent left-edge trim from sliding underneath a preceding clip on the same track.
        for (const m of drag.linkedMembers) {
          const desiredStart = Math.max(0, m.initialStart + clampedDelta);
          const safeStart = clampTrimLeftStart({
            clips,
            trackId: m.initialTrackId,
            currentStart: m.initialStart,
            desiredStart,
            excludeClipIds: excludeSet,
          });
          const memberMinDelta = safeStart - m.initialStart;
          if (clampedDelta < memberMinDelta) {
            clampedDelta = Math.min(maxPositive, memberMinDelta);
          }
        }
        setSnapGuide(guide);

        const shouldRecordHistory = !dragHistoryRecordedRef.current;
        dragHistoryRecordedRef.current = true;

        if (drag.linkedMembers.length > 1) {
          onUpdateClipsBatch(
            drag.linkedMembers.map((m) => ({
              clipId: m.clipId,
              patch: {
                startTime: Math.max(0, m.initialStart + clampedDelta),
                duration: m.initialDuration - clampedDelta,
                sourceOffset: Math.max(0, m.initialOffset + clampedDelta),
              },
            })),
            shouldRecordHistory
          );
        } else {
          onUpdateClip(
            drag.clipId,
            {
              startTime: Math.max(0, drag.initialStart + clampedDelta),
              duration: drag.initialDuration - clampedDelta,
              sourceOffset: Math.max(0, drag.initialOffset + clampedDelta),
            },
            shouldRecordHistory
          );
        }
      } else if (drag.kind === 'trim-right') {
        const excludeSet = new Set(drag.linkedMembers.map((m) => m.clipId));
        const rawEnd = drag.initialStart + Math.max(0.25, drag.initialDuration + deltaSec);
        const { snappedTime, guide } = computeMagneticSnap({
          rawTime: rawEnd,
          trackId: drag.trackId,
          excludeClipIds: excludeSet,
        });
        const snappedDeltaSec = snappedTime - (drag.initialStart + drag.initialDuration);
        setSnapGuide(guide);

        const shouldRecordHistory = !dragHistoryRecordedRef.current;
        dragHistoryRecordedRef.current = true;

        if (drag.linkedMembers.length > 1) {
          const minDelta = Math.max(...drag.linkedMembers.map((m) => 0.25 - m.initialDuration));
          const maxDelta = Math.min(
            ...drag.linkedMembers.map((m) => m.maxDuration - m.initialDuration)
          );
          let clampedDelta = Math.max(minDelta, Math.min(maxDelta, snappedDeltaSec));
          // Prevent right-edge trim from extending underneath a following clip on the same track.
          for (const m of drag.linkedMembers) {
            const currentEnd = m.initialStart + m.initialDuration;
            const desiredEnd = currentEnd + clampedDelta;
            const safeEnd = clampTrimRightEnd({
              clips,
              trackId: m.initialTrackId,
              currentEnd,
              desiredEnd,
              excludeClipIds: excludeSet,
            });
            const memberMaxDelta = safeEnd - currentEnd;
            if (clampedDelta > memberMaxDelta) {
              clampedDelta = Math.max(minDelta, memberMaxDelta);
            }
          }
          onUpdateClipsBatch(
            drag.linkedMembers.map((m) => ({
              clipId: m.clipId,
              patch: { duration: Math.max(0.25, m.initialDuration + clampedDelta) },
            })),
            shouldRecordHistory
          );
        } else {
          const currentEnd = drag.initialStart + drag.initialDuration;
          const desiredDur = Math.max(
            0.25,
            Math.min(drag.maxDuration, drag.initialDuration + snappedDeltaSec)
          );
          const safeEnd = clampTrimRightEnd({
            clips,
            trackId: drag.trackId,
            currentEnd,
            desiredEnd: drag.initialStart + desiredDur,
            excludeClipIds: excludeSet,
          });
          const nextDur = Math.max(0.25, safeEnd - drag.initialStart);
          onUpdateClip(drag.clipId, { duration: nextDur }, shouldRecordHistory);
        }
      }
    };

    const handleMouseUp = () => {
      if (drag.kind === 'move') {
        if (onPlaceClips && lastMoveIntentRef.current) {
          // Finalize drop with track creation enabled if all existing tracks were occupied.
          onPlaceClips(lastMoveIntentRef.current, true, false);
        }
        lastMoveIntentRef.current = null;
        dragHistoryRecordedRef.current = false;
      } else if (drag.kind === 'trim-left' || drag.kind === 'trim-right') {
        dragHistoryRecordedRef.current = false;
      } else if (drag.kind === 'move-transition') {
        const preview = transitionMovePreviewRef.current;
        if (preview?.hasMoved && preview.targetAnchor) {
          const target = preview.targetAnchor;
          if (target.clipId !== drag.sourceClipId || target.edge !== drag.sourceEdge) {
            if (target.clipId === drag.sourceClipId) {
              // Flip IN <-> OUT on the same clip
              const patch: Partial<TimelineClip> =
                target.edge === 'in'
                  ? {
                      transitionIn: drag.transition,
                      transitionOut: 'none',
                      transitionDuration: drag.duration,
                    }
                  : {
                      transitionOut: drag.transition,
                      transitionIn: 'none',
                      transitionDuration: drag.duration,
                    };
              onUpdateClip(drag.sourceClipId, patch, true);
            } else {
              // Move transition from one clip edge to another clip edge atomically
              onUpdateClipsBatch(
                [
                  {
                    clipId: drag.sourceClipId,
                    patch:
                      drag.sourceEdge === 'in'
                        ? { transitionIn: 'none' }
                        : { transitionOut: 'none' },
                  },
                  {
                    clipId: target.clipId,
                    patch:
                      target.edge === 'in'
                        ? { transitionIn: drag.transition, transitionDuration: drag.duration }
                        : { transitionOut: drag.transition, transitionDuration: drag.duration },
                  },
                ],
                true
              );
            }
            onSelectClip(target.clipId);
            setSelectedTransition({ clipId: target.clipId, edge: target.edge });
          }
        }
        transitionMovePreviewRef.current = null;
        setTransitionMovePreview(null);
      } else if (drag.kind === 'resize-transition') {
        if (lastResizedTransitionDurRef.current != null) {
          onUpdateClip(
            drag.clipId,
            { transitionDuration: lastResizedTransitionDurRef.current },
            true
          );
          lastResizedTransitionDurRef.current = null;
        }
      }
      setSnapGuide(null);
      setDrag(null);
    };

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
    tracks,
    visibleTracks,
    trackHeights,
    currentTime,
    timelineSeconds,
    markers,
    beatTimes,
    directorOverlayEnabled,
    directorSceneCuts,
    transitionEdgeAnchors,
    lang,
    onSeek,
    onSelectClip,
    onUpdateClip,
    onUpdateClipsBatch,
    onPlaceClips,
  ]);

  const handleRulerMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    const container = scrollContainerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const x = e.clientX - rect.left + container.scrollLeft;
    onSeek(Math.max(0, Math.min(timelineSeconds, x / pxPerSec)));
    setDrag({ kind: 'scrub' });
  };

  // Adaptive & virtualized ruler ticks so 10-second clips AND 3-hour videos stay crisp and fast
  const tickStep = useMemo(() => {
    const candidates = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];
    for (const step of candidates) {
      if (step * effectivePxPerSec >= 56) return step;
    }
    return 3600;
  }, [effectivePxPerSec]);

  const ticks = useMemo(() => {
    const firstTick = Math.max(
      0,
      Math.floor((scrollLeftPx - 140) / Math.max(0.01, effectivePxPerSec) / tickStep) * tickStep
    );
    const lastTick = Math.min(
      timelineSeconds,
      Math.ceil((scrollLeftPx + safeViewportW + 140) / Math.max(0.01, effectivePxPerSec) / tickStep) *
        tickStep
    );
    const out: number[] = [];
    for (let s = firstTick; s <= lastTick; s += tickStep) out.push(s);
    return out;
  }, [scrollLeftPx, safeViewportW, effectivePxPerSec, tickStep, timelineSeconds]);

  const formatRulerTick = (sec: number): string => {
    if (sec < 60 && tickStep < 60) return `${sec}s`;
    const total = Math.max(0, Math.floor(sec));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    if (h > 0) {
      return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    }
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  const hasInOut = inOut.inPoint != null || inOut.outPoint != null;
  const rangeStart = inOut.inPoint ?? 0;
  const rangeEnd = inOut.outPoint ?? totalDuration;

  // Real-time Canvas AudioPeaks overlay state whenever an audio clip (A1/A2/etc.) is dragged or trimmed
  const activeAudioPeaksOverlay = useMemo(() => {
    if (
      !drag ||
      (drag.kind !== 'move' && drag.kind !== 'trim-left' && drag.kind !== 'trim-right')
    ) {
      return null;
    }
    const primaryClip = clips.find((c) => c.id === drag.clipId) ?? null;
    let audioClip: TimelineClip | null =
      primaryClip && primaryClip.type === 'audio' ? primaryClip : null;

    if (!audioClip && drag.linkedMembers.length > 1) {
      for (const m of drag.linkedMembers) {
        const candidate = clips.find((c) => c.id === m.clipId && c.type === 'audio');
        if (candidate) {
          audioClip = candidate;
          break;
        }
      }
    }
    if (!audioClip) return null;

    // Exact vertical offset inside track canvas: optional 26px FX overlay row + preceding visible tracks
    let topPx = hasFxOverlayRow ? 26 : 0;
    let heightPx = 52;
    let foundTrack = false;
    for (const tr of visibleTracks) {
      const h = trackHeights[tr.id] ?? (tr.type === 'video' ? 64 : tr.type === 'audio' ? 52 : 38);
      if (tr.id === audioClip.trackId) {
        heightPx = h;
        foundTrack = true;
        break;
      }
      topPx += h;
    }
    if (!foundTrack) return null;

    const waveform = assets.get(audioClip.assetId)?.waveform ?? [];
    const linkedMember = drag.linkedMembers.find((m) => m.clipId === audioClip.id);
    const deltaSec =
      drag.kind === 'move'
        ? audioClip.startTime - (linkedMember?.initialStart ?? drag.initialStart)
        : audioClip.duration - (linkedMember?.initialDuration ?? drag.initialDuration);

    return {
      clip: audioClip,
      waveform,
      trackTopPx: topPx,
      trackHeightPx: heightPx,
      dragKind: drag.kind,
      deltaSec,
    };
  }, [assets, clips, drag, hasFxOverlayRow, trackHeights, visibleTracks]);

  return (
    <section
      style={{ height: `${timelineHeight}px` }}
      className="shrink-0 bg-cc-surface border-t border-cc-border flex flex-col select-none relative"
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

      {/* Timeline Toolbar — Compact Hover-Upward Option Menus to Maximize Horizontal Space */}
      <div className="h-9 px-3 border-b border-cc-border bg-cc-surface flex items-center justify-between gap-2 overflow-visible relative z-40">
        <div className="flex items-center gap-1 shrink-0">
          {/* Hover-Upward Tool Mode Selector (Select / Blade) */}
          <div className="relative group/tl-tool">
            <button
              type="button"
              onClick={() => onSetToolMode(toolMode === 'select' ? 'blade' : 'select')}
              title={
                lang === 'tr'
                  ? 'Araç Modu (Üzerine gelin veya tıklayın: Seç / Jilet)'
                  : 'Tool Mode (Hover or click: Select / Blade)'
              }
              className={`flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border transition-colors whitespace-nowrap ${
                toolMode === 'blade'
                  ? 'bg-[#E5A93C] border-[#E5A93C] text-[#09090B]'
                  : 'bg-cc-subtle border-cc-border text-cc-text hover:border-cc-strong'
              }`}
            >
              {toolMode === 'blade' ? (
                <>
                  <Scissors className="w-3 h-3" />
                  <span>{lang === 'tr' ? 'Jilet' : 'Blade'}</span>
                </>
              ) : (
                <>
                  <MousePointer2 className="w-3 h-3" />
                  <span>{lang === 'tr' ? 'Seç' : 'Select'}</span>
                </>
              )}
              <ChevronUp
                className={`w-2.5 h-2.5 transition-colors ${
                  toolMode === 'blade'
                    ? 'text-[#09090B]/70'
                    : 'text-cc-muted group-hover/tl-tool:text-amber-600 dark:text-amber-400'
                }`}
              />
            </button>
            <div className="absolute bottom-full left-0 pb-1.5 hidden group-hover/tl-tool:block group-focus-within/tl-tool:block z-50">
              <div className="w-40 bg-cc-surface border border-cc-strong rounded-lg shadow-2xl p-1 space-y-0.5">
                <div className="px-2 py-1 text-[9px] font-mono uppercase tracking-wider text-cc-muted">
                  {lang === 'tr' ? 'Kurgu Aracı' : 'Edit Tool'}
                </div>
                <button
                  type="button"
                  onClick={() => onSetToolMode('select')}
                  className={`w-full flex items-center justify-between px-2 py-1.5 text-[11px] rounded transition-colors ${
                    toolMode === 'select'
                      ? 'bg-cc-hover text-cc-text font-semibold'
                      : 'text-cc-secondary hover:bg-cc-subtle hover:text-cc-text'
                  }`}
                >
                  <span className="flex items-center gap-1.5">
                    <MousePointer2 className="w-3 h-3" />
                    {lang === 'tr' ? 'Seç' : 'Select'}
                  </span>
                  <span className="text-[9px] font-mono text-cc-muted">V</span>
                </button>
                <button
                  type="button"
                  onClick={() => onSetToolMode('blade')}
                  className={`w-full flex items-center justify-between px-2 py-1.5 text-[11px] rounded transition-colors ${
                    toolMode === 'blade'
                      ? 'bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 font-semibold'
                      : 'text-cc-secondary hover:bg-cc-subtle hover:text-cc-text'
                  }`}
                >
                  <span className="flex items-center gap-1.5">
                    <Scissors className="w-3 h-3 text-amber-600 dark:text-amber-400" />
                    {lang === 'tr' ? 'Jilet / Kes' : 'Blade / Razor'}
                  </span>
                  <span className="text-[9px] font-mono text-cc-muted">B</span>
                </button>
              </div>
            </div>
          </div>

          <div className="h-4 w-px bg-cc-border mx-0.5" />

          {/* Direct 1-Click Split & Ripple Delete */}
          <button
            type="button"
            onClick={onSplitAtPlayhead}
            title={t(lang, 'splitAtPlayhead')}
            className="flex items-center gap-1 px-2 py-1 text-[11px] text-cc-secondary hover:bg-cc-subtle rounded transition-colors whitespace-nowrap"
          >
            <Scissors className="w-3 h-3" />
            {lang === 'tr' ? 'Böl' : 'Split'}
          </button>

          <button
            type="button"
            disabled={!selectedClipId && selectedClipIds.length === 0 && totalSelectedSubtitles === 0}
            onClick={() => {
              if (selectedClipIds.length >= 2 && onBatchDeleteClips) {
                onBatchDeleteClips(selectedClipIds, true);
              } else if (selectedClipId) {
                onDeleteSelectedClip(true);
              }
              if (totalSelectedSubtitles > 0 && onBatchDeleteCaptionWords) {
                onBatchDeleteCaptionWords(selectedCaptionIds, selectedTranslatedIds);
                setSelectedCaptionIds([]);
                setSelectedTranslatedIds([]);
              }
            }}
            title={t(lang, 'rippleDelete')}
            className="flex items-center gap-1 px-2 py-1 text-[11px] text-cc-secondary hover:text-rose-700 dark:text-rose-300 hover:bg-cc-subtle disabled:opacity-35 rounded transition-colors whitespace-nowrap"
          >
            <Trash2 className="w-3 h-3" />
            {selectedClipIds.length + totalSelectedSubtitles >= 2 || totalSelectedSubtitles > 0
              ? lang === 'tr'
                ? `Sil (${selectedClipIds.length + totalSelectedSubtitles})`
                : `Delete (${selectedClipIds.length + totalSelectedSubtitles})`
              : lang === 'tr'
                ? 'Sil'
                : 'Delete'}
          </button>

          {(selectedClipIds.length >= 2 || totalSelectedSubtitles > 0) && (
            <div
              className="flex items-center gap-1 px-2 py-0.5 rounded-lg bg-cc-accent-soft border border-cc-accent/40 text-[10.5px] whitespace-nowrap"
              data-testid="timeline-batch-bar"
            >
              <span className="font-semibold text-cc-accent-ink">
                {[
                  selectedClipIds.length > 0
                    ? lang === 'tr'
                      ? `${selectedClipIds.length} klip`
                      : `${selectedClipIds.length} clips`
                    : '',
                  totalSelectedSubtitles > 0
                    ? lang === 'tr'
                      ? `${totalSelectedSubtitles} altyazı`
                      : `${totalSelectedSubtitles} subs`
                    : '',
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
              {selectedClipIds.length > 0 && onBatchSetTransition && (
                <button
                  type="button"
                  onClick={() => onBatchSetTransition(selectedClipIds, 'cross_dissolve', 0.5)}
                  className="px-1.5 py-0.5 rounded bg-cc-surface hover:bg-cc-hover border border-cc-border text-cc-text transition-colors"
                  title={lang === 'tr' ? 'Seçili kliplere 0.5s Cross Dissolve uygula' : 'Apply 0.5s Cross Dissolve to selected'}
                >
                  {lang === 'tr' ? 'Dissolve' : 'Dissolve'}
                </button>
              )}
              {selectedClipIds.length > 0 && onBatchSetSpeed && (
                <>
                  <button
                    type="button"
                    onClick={() => onBatchSetSpeed(selectedClipIds, 1.25)}
                    className="px-1.5 py-0.5 rounded bg-cc-surface hover:bg-cc-hover border border-cc-border text-cc-text font-mono transition-colors"
                  >
                    1.25×
                  </button>
                  <button
                    type="button"
                    onClick={() => onBatchSetSpeed(selectedClipIds, 1.5)}
                    className="px-1.5 py-0.5 rounded bg-cc-surface hover:bg-cc-hover border border-cc-border text-cc-text font-mono transition-colors"
                  >
                    1.5×
                  </button>
                </>
              )}
              {selectedClipIds.length > 0 && onBatchToggleMute && (
                <button
                  type="button"
                  onClick={() => onBatchToggleMute(selectedClipIds)}
                  className="px-1.5 py-0.5 rounded bg-cc-surface hover:bg-cc-hover border border-cc-border text-cc-text transition-colors"
                >
                  {lang === 'tr' ? 'Sessiz' : 'Mute'}
                </button>
              )}
              {selectedCaptionIds.length > 0 && onBatchToggleCaptionCensor && (
                <button
                  type="button"
                  onClick={() => onBatchToggleCaptionCensor(selectedCaptionIds)}
                  className="px-1.5 py-0.5 rounded bg-cc-surface hover:bg-cc-hover border border-cc-border text-cc-text transition-colors"
                  title={lang === 'tr' ? 'Seçili altyazıları bip/sansürle' : 'Toggle bleep/censor on selected subtitles'}
                >
                  {lang === 'tr' ? 'Bip' : 'Bleep'}
                </button>
              )}
              {totalSelectedSubtitles > 0 && onBatchDeleteCaptionWords && (
                <button
                  type="button"
                  onClick={() => {
                    onBatchDeleteCaptionWords(selectedCaptionIds, selectedTranslatedIds);
                    setSelectedCaptionIds([]);
                    setSelectedTranslatedIds([]);
                  }}
                  className="px-1.5 py-0.5 rounded bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/40 text-rose-700 dark:text-rose-300 transition-colors"
                >
                  {lang === 'tr' ? 'Altyazı Sil' : 'Del Subs'}
                </button>
              )}
              <button
                type="button"
                onClick={clearAllSelections}
                title={lang === 'tr' ? 'Seçimi temizle' : 'Clear selection'}
                className="px-1 py-0.5 text-cc-muted hover:text-cc-text"
              >
                ×
              </button>
            </div>
          )}

          {/* Hover-Upward Secondary Clip Actions (Close Gaps, Duplicate, Freeze Frame) */}
          <div className="relative group/tl-clipops">
            <button
              type="button"
              className="flex items-center gap-1 px-2 py-1 text-[11px] text-cc-secondary hover:text-cc-text bg-cc-subtle border border-cc-border hover:border-cc-strong rounded transition-colors whitespace-nowrap"
            >
              <Merge className="w-3 h-3 text-cc-muted" />
              <span>{lang === 'tr' ? 'Klip' : 'Clip'}</span>
              <ChevronUp className="w-2.5 h-2.5 text-cc-muted group-hover/tl-clipops:text-amber-600 dark:text-amber-400 transition-colors" />
            </button>
            <div className="absolute bottom-full left-0 pb-1.5 hidden group-hover/tl-clipops:block group-focus-within/tl-clipops:block z-50">
              <div className="w-48 bg-cc-surface border border-cc-strong rounded-lg shadow-2xl p-1 space-y-0.5">
                <div className="px-2 py-1 text-[9px] font-mono uppercase tracking-wider text-cc-muted">
                  {lang === 'tr' ? 'Klip İşlemleri' : 'Clip Operations'}
                </div>
                <button
                  type="button"
                  disabled={!selectedClipId}
                  onClick={onDuplicateSelectedClip}
                  className="w-full flex items-center gap-2 px-2 py-1.5 text-[11px] text-cc-secondary hover:bg-cc-subtle hover:text-cc-text disabled:opacity-35 rounded transition-colors"
                >
                  <CopyPlus className="w-3 h-3 text-cc-accent-ink" />
                  {t(lang, 'duplicateClip')}
                </button>
                <button
                  type="button"
                  disabled={!selectedClipId}
                  onClick={onToggleFreezeFrame}
                  className="w-full flex items-center gap-2 px-2 py-1.5 text-[11px] text-cc-secondary hover:bg-cc-subtle hover:text-cc-text disabled:opacity-35 rounded transition-colors"
                >
                  <Snowflake className="w-3 h-3 text-sky-700 dark:text-sky-300" />
                  {t(lang, 'freezeFrame')}
                </button>
                <button
                  type="button"
                  onClick={onCloseGaps}
                  className="w-full flex items-center gap-2 px-2 py-1.5 text-[11px] text-cc-secondary hover:bg-cc-subtle hover:text-cc-text rounded transition-colors"
                >
                  <Merge className="w-3 h-3 text-amber-600 dark:text-amber-400" />
                  {t(lang, 'closeGaps')}
                </button>
              </div>
            </div>
          </div>

          {selectedClip && (selectedClip.type === 'video' || selectedClip.type === 'audio') && (
            <button
              type="button"
              onClick={() => onToggleLinkClip(selectedClip.id)}
              title={
                selectedClip.linkGroupId
                  ? lang === 'tr'
                    ? 'Ses & Görüntü Kilidini Çöz (Bağımsız hareket ettir)'
                    : 'Unlink Audio & Video (Move independently)'
                  : lang === 'tr'
                    ? 'Ses & Görüntüyü Bağla (Birlikte hareket ettir)'
                    : 'Link Audio & Video (Move together)'
              }
              className={`flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border transition-colors whitespace-nowrap ${
                selectedClip.linkGroupId
                  ? 'bg-amber-50 dark:bg-amber-950/50 border-[#E5A93C]/70 text-amber-700 dark:text-amber-300 hover:bg-[#332712]'
                  : 'bg-cc-subtle border-cc-border text-cc-muted hover:text-cc-text hover:border-[#3A3A46]'
              }`}
            >
              {selectedClip.linkGroupId ? (
                <>
                  <Link2 className="w-3 h-3" />
                  {lang === 'tr' ? 'A/V Bağlı' : 'A/V Linked'}
                </>
              ) : (
                <>
                  <Unlink2 className="w-3 h-3" />
                  {lang === 'tr' ? 'A/V Bağımsız' : 'A/V Unlinked'}
                </>
              )}
            </button>
          )}

          <div className="h-4 w-px bg-cc-border mx-0.5" />

          {/* Hover-Upward Markers & In/Out Controls */}
          <div className="relative group/tl-io">
            <button
              type="button"
              onClick={onAddMarkerAtPlayhead}
              title={
                lang === 'tr'
                  ? 'İşaretçi & I/O Aralığı (Tıkla: İşaretçi Ekle · Üzerine gel: [I / O])'
                  : 'Markers & I/O Range (Click: Add Marker · Hover: [I / O])'
              }
              className={`flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border transition-colors whitespace-nowrap ${
                hasInOut
                  ? 'bg-amber-50 dark:bg-amber-950/50 border-[#E5A93C]/70 text-amber-700 dark:text-amber-300'
                  : 'bg-cc-subtle border-cc-border text-amber-600 dark:text-amber-400 hover:border-cc-strong'
              }`}
            >
              <Bookmark className="w-3 h-3" />
              <span className="font-mono text-[10px]">M / I·O</span>
              <ChevronUp className="w-2.5 h-2.5 text-cc-muted group-hover/tl-io:text-amber-600 dark:text-amber-400 transition-colors" />
            </button>
            <div className="absolute bottom-full left-0 pb-1.5 hidden group-hover/tl-io:block group-focus-within/tl-io:block z-50">
              <div className="w-44 bg-cc-surface border border-cc-strong rounded-lg shadow-2xl p-1 space-y-0.5">
                <div className="px-2 py-1 text-[9px] font-mono uppercase tracking-wider text-cc-muted">
                  {lang === 'tr' ? 'İşaretçi & Aralık' : 'Markers & Range'}
                </div>
                <button
                  type="button"
                  onClick={onAddMarkerAtPlayhead}
                  className="w-full flex items-center justify-between px-2 py-1.5 text-[11px] text-amber-700 dark:text-amber-300 hover:bg-cc-subtle rounded transition-colors"
                >
                  <span className="flex items-center gap-1.5">
                    <Bookmark className="w-3 h-3" />
                    {lang === 'tr' ? 'İşaretçi Ekle' : 'Add Marker'}
                  </span>
                  <span className="text-[9px] font-mono text-cc-muted">M</span>
                </button>
                {onGenerateChaptersFromScenes && (
                  <button
                    type="button"
                    onClick={onGenerateChaptersFromScenes}
                    className="w-full flex items-center justify-between px-2 py-1.5 text-[11px] text-sky-700 dark:text-sky-300 hover:bg-cc-subtle rounded transition-colors"
                  >
                    <span className="flex items-center gap-1.5 truncate">
                      <Clapperboard className="w-3 h-3 shrink-0" />
                      <span className="truncate">
                        {lang === 'tr' ? 'Sahneden Bölümler' : 'Chapters from Scenes'}
                      </span>
                    </span>
                  </button>
                )}
                {onApplyCrossDissolveAllV1 && (
                  <button
                    type="button"
                    onClick={onApplyCrossDissolveAllV1}
                    className="w-full flex items-center justify-between px-2 py-1.5 text-[11px] text-cc-accent-ink hover:bg-cc-subtle rounded transition-colors"
                  >
                    <span className="flex items-center gap-1.5 truncate">
                      <Sparkles className="w-3 h-3 shrink-0" />
                      <span className="truncate">
                        {lang === 'tr' ? 'Tüm V1: Çapraz Erime' : 'Cross Dissolve All V1'}
                      </span>
                    </span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={onSetInPoint}
                  className="w-full flex items-center justify-between px-2 py-1.5 text-[11px] text-cc-secondary hover:bg-cc-subtle hover:text-cc-text rounded transition-colors"
                >
                  <span>{lang === 'tr' ? 'Giriş Noktası [I' : 'Mark In [I'}</span>
                  <span className="text-[9px] font-mono text-cc-muted">I</span>
                </button>
                <button
                  type="button"
                  onClick={onSetOutPoint}
                  className="w-full flex items-center justify-between px-2 py-1.5 text-[11px] text-cc-secondary hover:bg-cc-subtle hover:text-cc-text rounded transition-colors"
                >
                  <span>{lang === 'tr' ? 'Çıkış Noktası O]' : 'Mark Out O]'}</span>
                  <span className="text-[9px] font-mono text-cc-muted">O</span>
                </button>
                {hasInOut && (
                  <>
                    <div className="my-1 border-t border-cc-border" />
                    <button
                      type="button"
                      onClick={onClearInOut}
                      className="w-full flex items-center justify-between px-2 py-1.5 text-[11px] text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:bg-rose-950/50 rounded transition-colors"
                    >
                      <span>{lang === 'tr' ? 'I/O Aralığını Temizle' : 'Clear In/Out'}</span>
                      <span className="text-[9px] font-mono">×I/O</span>
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="h-4 w-px bg-cc-border mx-0.5" />

          <button
            type="button"
            disabled={!canUndo}
            onClick={onUndo}
            title={t(lang, 'undo')}
            className="p-1.5 text-cc-muted hover:text-cc-text disabled:opacity-30 rounded hover:bg-cc-subtle transition-colors"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={!canRedo}
            onClick={onRedo}
            title={t(lang, 'redo')}
            className="p-1.5 text-cc-muted hover:text-cc-text disabled:opacity-30 rounded hover:bg-cc-subtle transition-colors"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onToggleSnap}
            title={
              snapEnabled
                ? lang === 'tr'
                  ? 'Manyetik Yapışma Açık (Klip kenarları, geçişler ve işaretçilere otomatik yapışır)'
                  : 'Magnetic Snap ON (Snaps to clip edges, transitions & markers)'
                : lang === 'tr'
                  ? 'Manyetik Yapışma Kapalı (Açmak için tıklayın)'
                  : 'Magnetic Snap OFF (Click to enable)'
            }
            className={`flex items-center gap-1 px-1.5 py-1 rounded border text-[10px] font-medium transition-colors whitespace-nowrap ${
              snapEnabled
                ? 'border-[#00CAE0]/60 text-cc-accent-ink bg-cc-accent-soft'
                : 'border-transparent text-cc-muted hover:text-cc-text hover:bg-cc-subtle'
            }`}
          >
            <Magnet className="w-3.5 h-3.5" />
            <span className="hidden xl:inline">{lang === 'tr' ? 'Yapış' : 'Snap'}</span>
          </button>

          {/* Compact Selected Transition Quick-Edit Bar (appears when a transition on TR row is clicked) */}
          {selectedTransitionItem && (
            <>
              <div className="h-4 w-px bg-cc-border mx-0.5" />
              <div className="flex items-center gap-1.5 px-2 py-0.5 rounded-md border border-[#00CAE0]/70 bg-cc-accent-soft/60 text-[10.5px] shrink-0">
                <span className="font-semibold text-cc-text truncate max-w-[92px]">
                  {getTransitionLabel(selectedTransitionItem.transition, lang)}
                </span>
                <span className="px-1 py-px rounded bg-cc-surface text-[8.5px] font-mono font-bold text-cc-accent-ink border border-cc-border">
                  {selectedTransitionItem.isCutJunction
                    ? 'CUT'
                    : selectedTransitionItem.edge === 'in'
                      ? 'IN'
                      : 'OUT'}
                </span>
                <input
                  type="range"
                  min={0.15}
                  max={2.5}
                  step={0.05}
                  value={selectedTransitionItem.duration}
                  onChange={(e) =>
                    onUpdateClip(
                      selectedTransitionItem.clipId,
                      { transitionDuration: parseFloat(e.target.value) },
                      true
                    )
                  }
                  title={lang === 'tr' ? 'Geçiş süresi (sn)' : 'Transition duration (sec)'}
                  className="studio-slider w-14"
                />
                <span className="font-mono text-[9.5px] tabular-nums text-cc-text w-8">
                  {selectedTransitionItem.duration.toFixed(2)}s
                </span>
                <button
                  type="button"
                  onClick={() => onOpenTransitionPanelForClip?.(selectedTransitionItem.clipId)}
                  title={lang === 'tr' ? 'Geçiş ayarlarını aç' : 'Open transition settings'}
                  className="px-1.5 py-0.5 rounded bg-cc-surface hover:bg-cc-hover border border-cc-border text-[9.5px] font-medium text-cc-text transition-colors"
                >
                  {lang === 'tr' ? 'Ayarlar' : 'Edit'}
                </button>
                {!selectedTransitionItem.locked && (
                  <button
                    type="button"
                    onClick={() => {
                      onClearClipTransition?.(
                        selectedTransitionItem.clipId,
                        selectedTransitionItem.edge
                      );
                      setSelectedTransition(null);
                    }}
                    title={lang === 'tr' ? 'Seçili geçişi sil (Del)' : 'Delete selected transition (Del)'}
                    className="p-0.5 rounded text-cc-danger hover:bg-[#E5484D] hover:text-white transition-colors"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                )}
              </div>
            </>
          )}

          <div className="h-4 w-px bg-cc-border mx-0.5" />

          {/* Hover-Upward Screen Aspect Ratios + Crop Overlay + Fill/Fit Selector */}
          <div className="relative group/tl-aspect">
            <button
              type="button"
              onClick={onToggleCropOverlay}
              title={
                lang === 'tr'
                  ? 'Ekran Ölçeği & Kadraj (Üzerine gelerek seçin · Tıkla: Kadraj Kutusu)'
                  : 'Aspect Ratio & Framing (Hover to pick · Click: Crop Overlay)'
              }
              className={`flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border transition-colors whitespace-nowrap ${
                cropOverlayOpen
                  ? 'bg-amber-50 dark:bg-amber-950/50 border-[#E5A93C] text-amber-700 dark:text-amber-300'
                  : 'bg-cc-subtle border-cc-border text-cc-secondary hover:border-cc-strong'
              }`}
            >
              <Crop className="w-3 h-3 text-amber-600 dark:text-amber-400" />
              <span className="font-mono text-[10px] font-semibold">
                {aspectRatio === 'free' ? (lang === 'tr' ? 'Serbest' : 'Free') : aspectRatio}
              </span>
              <ChevronUp className="w-2.5 h-2.5 text-cc-muted group-hover/tl-aspect:text-amber-600 dark:text-amber-400 transition-colors" />
            </button>
            <div className="absolute bottom-full left-0 pb-1.5 hidden group-hover/tl-aspect:block group-focus-within/tl-aspect:block z-50">
              <div className="w-52 bg-cc-surface border border-cc-strong rounded-lg shadow-2xl p-1.5 space-y-0.5">
                <div className="px-2 py-1 text-[9px] font-mono uppercase tracking-wider text-cc-muted">
                  {lang === 'tr' ? 'Ekran Ölçeği' : 'Screen Aspect Ratio'}
                </div>
                {(
                  [
                    { id: '16:9' as AspectRatio, labelTr: '16:9 Yatay', labelEn: '16:9 Landscape', box: 'w-4 h-2.5' },
                    { id: '9:16' as AspectRatio, labelTr: '9:16 Dikey (Reels)', labelEn: '9:16 Vertical', box: 'w-2.5 h-4' },
                    { id: '4:5' as AspectRatio, labelTr: '4:5 Sosyal', labelEn: '4:5 Portrait', box: 'w-3 h-3.5' },
                    { id: '1:1' as AspectRatio, labelTr: '1:1 Kare', labelEn: '1:1 Square', box: 'w-3 h-3' },
                    { id: 'free' as AspectRatio, labelTr: 'Serbest', labelEn: 'Free', box: 'w-3.5 h-3 border-dashed' },
                  ]
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onChangeAspectRatio(opt.id)}
                    className={`w-full flex items-center justify-between gap-2 px-2 py-1.5 text-[11px] rounded transition-colors ${
                      aspectRatio === opt.id
                        ? 'bg-cc-hover text-cc-text font-semibold'
                        : 'text-cc-secondary hover:bg-cc-subtle hover:text-cc-text'
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <span className="w-4 flex items-center justify-center">
                        <span
                          className={`inline-block rounded-[2px] border ${opt.box} ${
                            aspectRatio === opt.id
                              ? 'border-[#E5A93C] bg-[#E5A93C]/20'
                              : 'border-[#71717A]'
                          }`}
                        />
                      </span>
                      <span>{lang === 'tr' ? opt.labelTr : opt.labelEn}</span>
                    </span>
                    {aspectRatio === opt.id && <Check className="w-3 h-3 text-amber-600 dark:text-amber-400" />}
                  </button>
                ))}

                <div className="my-1 border-t border-cc-border" />

                <button
                  type="button"
                  onClick={onToggleCropFitMode}
                  className="w-full flex items-center justify-between px-2 py-1.5 text-[11px] text-cc-secondary hover:bg-cc-subtle hover:text-cc-text rounded transition-colors"
                >
                  <span>{lang === 'tr' ? 'Kadraj Modu' : 'Fit Mode'}</span>
                  <span className="px-1.5 py-0.5 rounded bg-cc-hover text-[10px] font-mono text-amber-600 dark:text-amber-400">
                    {cropFrame.fitMode === 'fill'
                      ? lang === 'tr'
                        ? 'Doldur'
                        : 'Fill'
                      : lang === 'tr'
                        ? 'Sığdır'
                        : 'Fit'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={onToggleCropOverlay}
                  className={`w-full flex items-center justify-between px-2 py-1.5 text-[11px] rounded transition-colors ${
                    cropOverlayOpen
                      ? 'bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 font-semibold'
                      : 'text-cc-secondary hover:bg-cc-subtle hover:text-cc-text'
                  }`}
                >
                  <span className="flex items-center gap-1.5">
                    <Crop className="w-3 h-3" />
                    {lang === 'tr' ? 'Kadraj Kırp (C)' : 'Crop Overlay (C)'}
                  </span>
                  <span className="text-[9px] font-mono">{cropOverlayOpen ? 'ON' : 'OFF'}</span>
                </button>
              </div>
            </div>
          </div>

          {/* Hover-Upward AI Tracking & Analysis Menu (Face Track, Director HUD, Scoreboard OCR) */}
          {(() => {
            const hasActiveAi =
              (cropFrame.trackingMode !== 'off' && cropFrame.focalTrack.length > 0) ||
              directorOverlayEnabled ||
              ocrEnabled ||
              ocrScanning ||
              isScanningFaceTrack;
            return (
              <div className="relative group/tl-ai">
                <button
                  type="button"
                  className={`flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border transition-colors whitespace-nowrap ${
                    ocrScanning || isScanningFaceTrack
                      ? 'bg-emerald-50 dark:bg-emerald-950/50 border-[#10B981] text-emerald-700 dark:text-emerald-300 animate-pulse'
                      : hasActiveAi
                        ? 'bg-sky-50 dark:bg-sky-950/50 border-[#38BDF8]/80 text-sky-700 dark:text-sky-300'
                        : 'bg-cc-subtle border-cc-border text-cc-secondary hover:border-[#38BDF8]/60'
                  }`}
                >
                  <Sparkles className="w-3 h-3 text-[#38BDF8]" />
                  <span>
                    {isScanningFaceTrack
                      ? `${Math.round(faceTrackProgress * 100)}%`
                      : ocrScanning
                        ? 'OCR...'
                        : lang === 'tr'
                          ? 'AI Analiz'
                          : 'AI Track'}
                  </span>
                  {hasActiveAi && !ocrScanning && !isScanningFaceTrack && (
                    <span className="w-1.5 h-1.5 rounded-full bg-[#2FB37E]" />
                  )}
                  <ChevronUp className="w-2.5 h-2.5 text-cc-muted group-hover/tl-ai:text-[#38BDF8] transition-colors" />
                </button>
                <div className="absolute bottom-full left-0 pb-1.5 hidden group-hover/tl-ai:block group-focus-within/tl-ai:block z-50">
                  <div className="w-56 bg-cc-surface border border-cc-strong rounded-lg shadow-2xl p-1.5 space-y-1">
                    <div className="px-2 py-1 text-[9px] font-mono uppercase tracking-wider text-cc-muted">
                      {lang === 'tr' ? 'AI Takip & Yönetmen' : 'AI Tracking & Director'}
                    </div>
                    <button
                      type="button"
                      disabled={isScanningFaceTrack}
                      onClick={onQuickFaceTrack}
                      className={`w-full flex items-center justify-between gap-2 px-2 py-1.5 text-[11px] rounded transition-colors ${
                        cropFrame.trackingMode !== 'off' && cropFrame.focalTrack.length > 0
                          ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 font-semibold'
                          : 'text-cc-secondary hover:bg-cc-subtle hover:text-cc-text'
                      }`}
                    >
                      <span className="flex items-center gap-1.5">
                        <ScanFace className="w-3.5 h-3.5 text-[#2FB37E]" />
                        {isScanningFaceTrack
                          ? `${Math.round(faceTrackProgress * 100)}%`
                          : lang === 'tr'
                            ? 'Yüz & Konuşan Takibi'
                            : 'Face & Speaker Track'}
                      </span>
                      {cropFrame.trackingMode !== 'off' && cropFrame.focalTrack.length > 0 && (
                        <Check className="w-3 h-3 text-[#2FB37E]" />
                      )}
                    </button>

                    {isScanningFaceTrack && (
                      <button
                        type="button"
                        onClick={onCancelFaceTrack}
                        className="w-full flex items-center gap-1.5 px-2 py-1.5 text-[11px] rounded text-cc-secondary hover:bg-cc-subtle hover:text-cc-text transition-colors"
                      >
                        <X className="w-3.5 h-3.5" />
                        {lang === 'tr' ? 'Yüz Takibini İptal Et' : 'Cancel Face Tracking'}
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={onToggleDirectorOverlay}
                      className={`w-full flex items-center justify-between gap-2 px-2 py-1.5 text-[11px] rounded transition-colors ${
                        directorOverlayEnabled
                          ? 'bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300 font-semibold'
                          : 'text-cc-secondary hover:bg-cc-subtle hover:text-cc-text'
                      }`}
                    >
                      <span className="flex items-center gap-1.5">
                        <Clapperboard className="w-3.5 h-3.5 text-[#38BDF8]" />
                        {lang === 'tr' ? 'Yönetmen Görünümü (HUD)' : 'Director Overlay (HUD)'}
                      </span>
                      <span className="text-[9px] font-mono">
                        {directorOverlayEnabled ? 'ON' : 'OFF'}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={onQuickScoreboardOcr}
                      className={`w-full flex items-center justify-between gap-2 px-2 py-1.5 text-[11px] rounded transition-colors ${
                        ocrScanning
                          ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                          : ocrEnabled
                            ? 'bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 font-semibold'
                            : 'text-cc-secondary hover:bg-cc-subtle hover:text-cc-text'
                      }`}
                    >
                      <span className="flex items-center gap-1.5">
                        <ScanLine className="w-3.5 h-3.5 text-[#F59E0B]" />
                        {ocrScanning
                          ? lang === 'tr'
                            ? 'Skor OCR Taranıyor...'
                            : 'Scanning OCR...'
                          : lang === 'tr'
                            ? 'Skorboard OCR (Maç)'
                            : 'Scoreboard OCR'}
                      </span>
                      <span className="text-[9px] font-mono">
                        {ocrScanning ? '...' : ocrEnabled ? 'ON' : 'GO'}
                      </span>
                    </button>
                  </div>
                </div>
              </div>
            );
          })()}

          <div className="h-4 w-px bg-cc-border mx-0.5" />

          {/* Direct Timeline Microphone Recording */}
          <button
            type="button"
            onClick={onToggleMicRecord}
            title={lang === 'tr' ? 'A1 Kanalına Mikrofon Ses Kaydı' : 'Record Microphone to A1'}
            className={`flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border transition-colors whitespace-nowrap ${
              isRecordingMic
                ? 'bg-[#E5484D] border-[#E5484D] text-white'
                : 'bg-cc-subtle border-cc-border text-rose-700 dark:text-rose-300 hover:border-[#E5484D]/60'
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

        {/* Right: Hover-Upward Layer Height Presets, Timecode & Zoom */}
        <div className="flex items-center gap-2.5 shrink-0">
          <div className="relative group/tl-height">
            <button
              type="button"
              title={lang === 'tr' ? 'Katman Yüksekliği (Üzerine gelin: S / M / L)' : 'Layer Height (Hover: S / M / L)'}
              className="flex items-center gap-1 px-2 py-1 text-[10px] font-mono text-cc-secondary bg-cc-subtle border border-cc-border hover:border-cc-strong rounded transition-colors"
            >
              <Rows3 className="w-3 h-3 text-cc-muted" />
              <span>{activeHeightPreset === 'sm' ? 'S' : activeHeightPreset === 'md' ? 'M' : 'L'}</span>
              <ChevronUp className="w-2.5 h-2.5 text-cc-muted group-hover/tl-height:text-amber-600 dark:text-amber-400 transition-colors" />
            </button>
            <div className="absolute bottom-full right-0 pb-1.5 hidden group-hover/tl-height:block group-focus-within/tl-height:block z-50">
              <div className="w-36 bg-cc-surface border border-cc-strong rounded-lg shadow-2xl p-1 space-y-0.5">
                <div className="px-2 py-1 text-[9px] font-mono uppercase tracking-wider text-cc-muted">
                  {lang === 'tr' ? 'Katman Yüksekliği' : 'Layer Height'}
                </div>
                {(
                  [
                    { id: 'sm' as const, badge: 'S', labelTr: 'Kompakt', labelEn: 'Compact' },
                    { id: 'md' as const, badge: 'M', labelTr: 'Orta', labelEn: 'Medium' },
                    { id: 'lg' as const, badge: 'L', labelTr: 'Geniş', labelEn: 'Large' },
                  ]
                ).map((sz) => (
                  <button
                    key={sz.id}
                    type="button"
                    onClick={() => applyLayerHeightPreset(sz.id)}
                    className={`w-full flex items-center justify-between px-2 py-1.5 text-[11px] rounded transition-colors ${
                      activeHeightPreset === sz.id
                        ? 'bg-cc-hover text-cc-text font-semibold'
                        : 'text-cc-secondary hover:bg-cc-subtle hover:text-cc-text'
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <span className="font-mono text-[10px] text-amber-600 dark:text-amber-400">{sz.badge}</span>
                      <span>{lang === 'tr' ? sz.labelTr : sz.labelEn}</span>
                    </span>
                    {activeHeightPreset === sz.id && <Check className="w-3 h-3 text-amber-600 dark:text-amber-400" />}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <span className="text-[11px] font-mono tabular-nums text-cc-muted">
            <PlayheadTimecode fps={30} /> / {formatTimecode(totalDuration, 30)}
          </span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={handleFitTimeline}
              title={
                lang === 'tr'
                  ? 'Tüm videoyu zaman çizelgesine sığdır (Shift+Z)'
                  : 'Fit full video to timeline (Shift+Z)'
              }
              className="px-1.5 py-0.5 rounded text-[10px] font-mono text-cc-muted hover:text-cc-text hover:bg-cc-subtle border border-transparent hover:border-cc-border transition-colors"
            >
              {lang === 'tr' ? 'Sığdır' : 'Fit'}
            </button>
            <button
              type="button"
              onClick={() => handleZoomByFactor(0.68)}
              title={lang === 'tr' ? 'Uzaklaştır' : 'Zoom out'}
              className="p-1 text-cc-muted hover:text-cc-text"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <input
              type="range"
              min={0}
              max={100}
              value={zoomSliderValue}
              onChange={(e) => handleZoomSliderChange(Number(e.target.value))}
              className="studio-slider w-16"
            />
            <button
              type="button"
              onClick={() => handleZoomByFactor(1.45)}
              title={lang === 'tr' ? 'Yakınlaştır' : 'Zoom in'}
              className="p-1 text-cc-muted hover:text-cc-text"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Main Timeline Body */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* ClipCut Layer Track Headers: Eye Visibility, Solo, Mute, Lock & Inline Volume */}
        <div className="w-[188px] shrink-0 bg-cc-surface border-r border-cc-border flex flex-col">
          <div
            className={`${
              markers.some((mk) => mk.kind === 'highlight' || Boolean(mk.eventType)) ? 'h-11' : 'h-6'
            } border-b border-cc-border px-2 flex items-end pb-1 justify-between text-[10px] font-mono text-cc-muted shrink-0`}
          >
            <span>{lang === 'tr' ? 'KATMANLAR' : 'LAYERS'}</span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => onAddTrack('video')}
                title={lang === 'tr' ? 'Video Katmanı Ekle' : 'Add Video Layer'}
                className="flex items-center text-cc-accent-ink hover:text-cc-text px-1 rounded hover:bg-cc-subtle"
              >
                <Plus className="w-2.5 h-2.5" />V
              </button>
              <button
                type="button"
                onClick={() => onAddTrack('audio')}
                title={lang === 'tr' ? 'Ses Katmanı Ekle' : 'Add Audio Layer'}
                className="flex items-center text-[#2FB37E] hover:text-cc-text px-1 rounded hover:bg-cc-subtle"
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
            {/* On-Demand FX Effects Overlay Row Header (Adjustment / Overlay Layer above Video) */}
            {hasFxOverlayRow && (
              <div className="h-[26px] border-b border-cc-border px-2 flex items-center justify-between gap-1 bg-[#7C3AED]/10 shrink-0">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="w-4 h-4 rounded bg-[#7C3AED]/20 text-[#A78BFA] flex items-center justify-center shrink-0">
                    <Sparkles className="w-2.5 h-2.5" />
                  </span>
                  <span className="text-[10px] font-mono font-semibold text-[#A78BFA] shrink-0">
                    FX
                  </span>
                  <span className="text-[10.5px] text-cc-secondary truncate">
                    {lang === 'tr' ? 'Efekt Katmanı' : 'Effects Overlay'}
                  </span>
                  {effectOverlayItems.length > 0 && (
                    <span className="px-1 py-0 rounded bg-cc-surface border border-cc-border text-[9px] font-mono tabular-nums text-cc-muted shrink-0">
                      {effectOverlayItems.length}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const targetClip =
                      selectedClip && selectedClip.type !== 'audio'
                        ? selectedClip
                        : clips.find((c) => c.type !== 'audio');
                    if (targetClip) {
                      onOpenEffectPanelForClip?.(targetClip.id);
                    }
                  }}
                  title={
                    lang === 'tr'
                      ? 'Efekt kütüphanesini aç'
                      : 'Open effects library'
                  }
                  className="p-0.5 rounded text-[#A78BFA] hover:bg-[#7C3AED]/20 transition-colors shrink-0"
                >
                  <Plus className="w-3 h-3" />
                </button>
              </div>
            )}

            {visibleTracks.map((tr) => {
              const rowH = getTrackHeight(tr);
              const isPrimaryVideo = tr.id === 'V1';
              const showKfSubLane = isPrimaryVideo && videoKeyframesOpen;
              return (
              <React.Fragment key={tr.id}>
              <div
                style={{ height: `${rowH}px` }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setContextMenu({
                    kind: 'track-header',
                    x: e.clientX,
                    y: e.clientY,
                    trackId: tr.id,
                  });
                }}
                className="border-b border-cc-border px-2 flex flex-col justify-center gap-0.5 relative shrink-0"
              >
                <div className="flex items-center justify-between gap-1">
                  <div className="flex items-center gap-1 min-w-0">
                    {isPrimaryVideo && (
                      <button
                        type="button"
                        onClick={() => setVideoKeyframesOpen((v) => !v)}
                        title={
                          videoKeyframesOpen
                            ? lang === 'tr'
                              ? 'Keyframe alt katmanını gizle'
                              : 'Collapse keyframe sub-lane'
                            : lang === 'tr'
                              ? 'Video keyframe alt katmanını aç'
                              : 'Expand video keyframe sub-lane'
                        }
                        className={`p-0.5 rounded transition-colors shrink-0 ${
                          videoKeyframesOpen
                            ? 'text-[#2FB37E] bg-emerald-500/10'
                            : cropFrame.focalTrack.length > 0
                              ? 'text-[#2FB37E]/80 hover:bg-cc-subtle'
                              : 'text-cc-muted hover:text-cc-text hover:bg-cc-subtle'
                        }`}
                      >
                        {videoKeyframesOpen ? (
                          <ChevronDown className="w-3 h-3" />
                        ) : (
                          <ChevronRight className="w-3 h-3" />
                        )}
                      </button>
                    )}
                    <span
                      className={`text-[10px] font-mono font-semibold shrink-0 ${
                        tr.type === 'video'
                          ? 'text-cc-accent-ink'
                          : tr.type === 'audio'
                            ? 'text-[#2FB37E]'
                            : tr.type === 'translation'
                              ? 'text-[#38BDF8]'
                              : 'text-amber-600 dark:text-amber-400'
                      }`}
                    >
                      {tr.id}
                    </span>
                    <span className="text-[11px] text-cc-muted truncate">
                      {tr.type === 'translation'
                        ? `${tr.name} (${translationLangBadge})`
                        : tr.name}
                    </span>
                    {isPrimaryVideo && cropFrame.focalTrack.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setVideoKeyframesOpen((v) => !v)}
                        title={
                          lang === 'tr'
                            ? `${cropFrame.focalTrack.length} kadraj keyframe (aç/kapat)`
                            : `${cropFrame.focalTrack.length} framing keyframes (toggle)`
                        }
                        className="inline-flex items-center gap-0.5 px-1 py-0 text-[9px] font-mono rounded bg-emerald-500/15 text-[#2FB37E] border border-[#2FB37E]/30 hover:bg-emerald-500/25 shrink-0"
                      >
                        ◆{cropFrame.focalTrack.length}
                      </button>
                    )}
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
                            : 'text-[#E5484D]/80 hover:text-[#E5484D] hover:bg-cc-subtle'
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
                          tr.hidden ? 'text-[#E5484D]' : 'text-cc-muted hover:text-cc-text'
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
                            : 'text-cc-muted hover:text-cc-text'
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
                        tr.muted ? 'text-[#E5484D]' : 'text-cc-muted hover:text-cc-text'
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
                        className="p-0.5 rounded text-cc-muted hover:text-[#E5484D] hover:bg-cc-subtle transition-colors"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    )}
                    {tr.type === 'translation' && translatedCaptions.length > 0 && (
                      <button
                        type="button"
                        onClick={onClearTranslatedCaptions}
                        title={lang === 'tr' ? 'Tüm çeviri bloklarını temizle' : 'Clear all translation blocks'}
                        className="p-0.5 rounded text-cc-muted hover:text-[#E5484D] hover:bg-cc-subtle transition-colors"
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
                        tr.locked ? 'text-amber-600 dark:text-amber-400' : 'text-cc-muted hover:text-cc-secondary'
                      }`}
                    >
                      {tr.locked ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                    </button>
                  </div>
                </div>

                {/* Inline ClipCut Track Volume Mini-Slider for Audio Tracks */}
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
                    <span className="text-[9px] font-mono tabular-nums text-cc-muted w-8 text-right shrink-0">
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

              {/* Collapsible Keyframe Sub-Header nested right under V1 Video Track */}
              {showKfSubLane && (
                <div className="h-[26px] border-b border-cc-border bg-cc-canvas/55 pl-5 pr-2 flex items-center justify-between gap-1 shrink-0">
                  <div className="flex items-center gap-1 min-w-0">
                    <span className="text-[9px] text-[#2FB37E] shrink-0">◆</span>
                    <span className="text-[10px] font-medium text-cc-secondary truncate">
                      {lang === 'tr' ? 'Kadraj Keyframe' : 'Keyframes'}
                    </span>
                    <span className="text-[9px] font-mono text-cc-muted shrink-0">
                      ({cropFrame.focalTrack.length})
                    </span>
                  </div>
                  <div className="flex items-center gap-0.5 shrink-0">
                    {onAddFocalKeyframeAtTime && (
                      <button
                        type="button"
                        onClick={() => onAddFocalKeyframeAtTime(currentTime)}
                        title={
                          lang === 'tr'
                            ? 'Oynatma kafasına kadraj keyframe ekle'
                            : 'Add framing keyframe at playhead'
                        }
                        className="p-0.5 rounded text-[#2FB37E] hover:bg-emerald-500/15 transition-colors"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setVideoKeyframesOpen(false)}
                      title={lang === 'tr' ? 'Keyframe katmanını kapat' : 'Hide keyframes'}
                      className="p-0.5 rounded text-cc-muted hover:text-cc-text hover:bg-cc-subtle transition-colors"
                    >
                      <X className="w-2.5 h-2.5" />
                    </button>
                  </div>
                </div>
              )}
              </React.Fragment>
              );
            })}
          </div>
        </div>

        {/* Scrollable Ruler + Tracks Canvas */}
        <div
          ref={scrollContainerRef}
          onScroll={(e) => {
            const el = e.currentTarget;
            if (headersScrollRef.current) {
              headersScrollRef.current.scrollTop = el.scrollTop;
            }
            if (contextMenu) setContextMenu(null);
            if (scrollRafRef.current === null) {
              scrollRafRef.current = window.requestAnimationFrame(() => {
                scrollRafRef.current = null;
                if (scrollContainerRef.current) {
                  setScrollLeftPx(scrollContainerRef.current.scrollLeft);
                }
              });
            }
          }}
          onDragOver={(e) => {
            const types = Array.from(e.dataTransfer.types);
            if (
              types.includes('application/x-clipcut-effect') ||
              types.includes('application/x-clipcut-transition')
            ) {
              return;
            }
            if (types.includes('application/x-clipcut-asset') || types.includes('text/plain')) {
              e.preventDefault();
              e.dataTransfer.dropEffect = 'copy';
              const dropSec = snapTime(clientXToTimeSec(e.clientX));
              setExternalDrop((prev) =>
                prev && prev.timeSec === dropSec
                  ? prev
                  : { timeSec: dropSec, trackId: prev?.trackId ?? null }
              );
            }
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              setExternalDrop(null);
            }
          }}
          onDrop={(e) => {
            const assetId =
              e.dataTransfer.getData('application/x-clipcut-asset') ||
              (e.dataTransfer.getData('text/plain').startsWith('clipcut-asset:')
                ? e.dataTransfer.getData('text/plain').slice('clipcut-asset:'.length)
                : '');
            if (!assetId) return;
            e.preventDefault();
            e.stopPropagation();
            const dropSec = snapTime(clientXToTimeSec(e.clientX));
            const trackId = externalDrop?.trackId ?? undefined;
            setExternalDrop(null);
            onDropAssetAtTimeline?.(assetId, dropSec, trackId);
          }}
          className="flex-1 overflow-x-auto overflow-y-auto relative bg-cc-canvas"
        >
          <div style={{ width: `${timelineWidth}px` }} className="relative min-h-full flex flex-col">
            {/* Dedicated Highlight Strip ABOVE the Ruler + Unobstructed Time Ruler */}
            <div className="sticky top-0 z-20 shrink-0 flex flex-col">
              {markers.some((mk) => mk.kind === 'highlight' || Boolean(mk.eventType)) && (
                <div
                  data-testid="timeline-highlight-strip"
                  className="h-5 border-b border-cc-border/70 bg-cc-surface/95 relative overflow-hidden shrink-0"
                >
                  {markers
                    .filter((mk) => mk.kind === 'highlight' || Boolean(mk.eventType))
                    .map((mk) => {
                      const hasRange = typeof mk.endTime === 'number' && mk.endTime > mk.time + 0.5;
                      const rangeDur = hasRange ? mk.endTime! - mk.time : 0;
                      const bgColor = mk.color || '#10B981';
                      return (
                        <div
                          key={mk.id}
                          style={{
                            left: `${mk.time * pxPerSec}px`,
                            width: hasRange ? `${Math.max(18, rangeDur * pxPerSec - 2)}px` : undefined,
                            backgroundColor: bgColor,
                          }}
                          title={
                            hasRange
                              ? `${mk.label} (${mk.time.toFixed(1)}s → ${mk.endTime!.toFixed(1)}s · ${rangeDur.toFixed(0)}s${mk.sourceBadge ? ` · ${mk.sourceBadge}` : ''})`
                              : `${mk.label} (${mk.time.toFixed(2)}s)`
                          }
                          className={`absolute top-0.5 overflow-hidden ${
                            hasRange ? '' : '-ml-1.5 max-w-[110px]'
                          } flex items-center justify-between gap-0.5 px-1 h-4 text-[#09090B] text-[9px] font-mono font-bold rounded-sm z-10 group/mk shadow-xs`}
                        >
                          <button
                            type="button"
                            onClick={() => onSeek(mk.time)}
                            onDoubleClick={() => onDeleteMarker(mk.id)}
                            className="flex items-center gap-0.5 leading-none hover:opacity-80 truncate min-w-0"
                          >
                            <Star className="w-2.5 h-2.5 fill-current shrink-0" />
                            <span className="truncate">
                              {hasRange
                                ? `${mk.label} · ${Math.round(rangeDur)}s`
                                : mk.label.slice(0, 14)}
                            </span>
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
              )}

              {/* Time Ruler (100% open and clickable for seeking everywhere) */}
              <div
                onMouseDown={handleRulerMouseDown}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setContextMenu({
                    kind: 'ruler',
                    x: e.clientX,
                    y: e.clientY,
                    timeSec: clientXToTimeSec(e.clientX),
                  });
                }}
                className="h-6 border-b border-cc-border bg-cc-surface relative cursor-ew-resize shrink-0"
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
                    className="absolute top-0 bottom-0 border-l border-cc-border pl-1 text-[10px] font-mono tabular-nums text-cc-muted pointer-events-none whitespace-nowrap"
                  >
                    {formatRulerTick(sec)}
                  </div>
                ))}

                {/* Keep only compact manual 'M' pins in the ruler so highlight bars never block seeking */}
                {markers
                  .filter((mk) => mk.kind !== 'highlight' && !mk.eventType)
                  .map((mk) => (
                    <div
                      key={mk.id}
                      onMouseDown={(e) => e.stopPropagation()}
                      style={{
                        left: `${mk.time * pxPerSec}px`,
                        backgroundColor: '#E5A93C',
                      }}
                      title={`${mk.label} (${mk.time.toFixed(2)}s)`}
                      className="absolute top-0.5 -ml-1.5 flex items-center justify-between gap-0.5 px-1 h-4 text-[#09090B] text-[9px] font-mono font-bold rounded-sm z-30 group/mk shadow-xs"
                    >
                      <button
                        type="button"
                        onClick={() => onSeek(mk.time)}
                        onDoubleClick={() => onDeleteMarker(mk.id)}
                        className="flex items-center gap-0.5 leading-none hover:opacity-80"
                      >
                        M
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
                  ))}
              </div>
            </div>

            {/* Track Lanes + Beat Grid + Highlight (-5s/+15s) Spans + Director Colored Vertical Scene Transition Lines */}
            <div
              ref={tracksCanvasRef}
              onMouseDown={handleTracksMarqueeMouseDown}
              onClick={(e) => {
                if (suppressClickAfterMarqueeRef.current) return;
                if (e.target === e.currentTarget) {
                  clearAllSelections();
                  setSelectedTransition(null);
                }
              }}
              className="flex-1 relative pb-10 select-none"
            >
              {/* Live Mouse Marquee / Rubber-Band Selection Box */}
              {marquee && marquee.moved && (
                <div
                  data-testid="timeline-marquee-box"
                  style={{
                    left: `${Math.min(marquee.startX, marquee.currentX)}px`,
                    top: `${Math.min(marquee.startY, marquee.currentY)}px`,
                    width: `${Math.max(2, Math.abs(marquee.currentX - marquee.startX))}px`,
                    height: `${Math.max(2, Math.abs(marquee.currentY - marquee.startY))}px`,
                  }}
                  className="absolute border border-[#00CAE0] bg-[#00CAE0]/18 rounded-[2px] pointer-events-none z-50 shadow-[0_0_0_1px_rgba(0,202,224,0.25)]"
                />
              )}
              {beatTimes.map((bt, idx) => (
                <div
                  key={idx}
                  style={{ left: `${bt * pxPerSec}px` }}
                  className="absolute top-0 bottom-0 w-px bg-[#E5A93C]/20 pointer-events-none z-0"
                />
              ))}

              {/* Subtle Event Trigger Hairlines (keeps video filmstrips & audio waveforms unobstructed) */}
              {markers
                .filter((mk) => mk.kind === 'highlight' || Boolean(mk.eventType))
                .map((mk) => {
                  const color = mk.color || '#10B981';
                  const trig = typeof mk.triggerTime === 'number' ? mk.triggerTime : mk.time;
                  return (
                    <div
                      key={`hl_trig_${mk.id}`}
                      style={{
                        left: `${trig * pxPerSec}px`,
                        borderColor: color,
                      }}
                      className="absolute top-0 bottom-0 border-l border-dashed opacity-35 pointer-events-none z-10"
                    />
                  );
                })}

              {/* Director Overlay (Opt-In): Clean 1px Scene Transition Hairlines */}
              {directorOverlayEnabled &&
                directorSceneCuts
                  .filter((cut) => cut.source !== 'highlight')
                  .map((cut) => (
                    <div
                      key={cut.id}
                      style={{ left: `${cut.timeSec * pxPerSec}px` }}
                      className="absolute top-0 bottom-0 pointer-events-none z-15"
                    >
                      <div
                        style={{ backgroundColor: cut.color }}
                        className="w-px h-full opacity-55"
                      />
                    </div>
                  ))}

              {/* Real-Time Canvas AudioPeaks Layer for Millimeter-Accurate A1/A2 Audio Dragging & Trimming */}
              {activeAudioPeaksOverlay && (
                <AudioPeaksLayer
                  clip={activeAudioPeaksOverlay.clip}
                  waveform={activeAudioPeaksOverlay.waveform}
                  pxPerSec={pxPerSec}
                  scrollLeftPx={scrollLeftPx}
                  viewportWidthPx={viewportWidthPx}
                  trackTopPx={activeAudioPeaksOverlay.trackTopPx}
                  trackHeightPx={activeAudioPeaksOverlay.trackHeightPx}
                  dragKind={activeAudioPeaksOverlay.dragKind}
                  deltaSec={activeAudioPeaksOverlay.deltaSec}
                  isSnapped={snapGuide !== null}
                  lang={lang}
                />
              )}

              {/* Magnetic Snap-to-Edge Vertical Guideline */}
              {snapGuide && (
                <div
                  style={{ left: `${snapGuide.timeSec * pxPerSec}px` }}
                  className={`absolute top-0 bottom-0 w-[1.5px] pointer-events-none z-50 ${
                    snapGuide.kind === 'marker' || snapGuide.kind === 'playhead'
                      ? 'bg-[#F59E0B] shadow-[0_0_8px_#F59E0B]'
                      : 'bg-[#00CAE0] shadow-[0_0_8px_#00CAE0]'
                  }`}
                >
                  <div
                    className={`absolute top-0.5 left-1 px-1.5 py-0.5 rounded text-[8.5px] font-mono font-bold whitespace-nowrap shadow ${
                      snapGuide.kind === 'marker' || snapGuide.kind === 'playhead'
                        ? 'bg-[#F59E0B] text-[#09090B]'
                        : 'bg-[#00CAE0] text-[#051316]'
                    }`}
                  >
                    SNAP · {formatTimecode(snapGuide.timeSec, 30)}
                  </div>
                </div>
              )}

              {/* External Media Drag-and-Drop Vertical Guide & Timecode Badge */}
              {externalDrop && (
                <div
                  style={{ left: `${externalDrop.timeSec * pxPerSec}px` }}
                  className="absolute top-0 bottom-0 w-[2px] bg-[#00CAE0] shadow-[0_0_8px_#00CAE0] pointer-events-none z-40"
                >
                  <div className="absolute top-1 left-1.5 px-1.5 py-0.5 rounded bg-[#00CAE0] text-[#051316] text-[9px] font-mono font-bold whitespace-nowrap shadow">
                    {formatTimecode(externalDrop.timeSec, 30)}
                    {externalDrop.trackId ? ` · ${externalDrop.trackId}` : ''}
                  </div>
                </div>
              )}

              {/* On-Demand FX Effects Overlay Lane (Adjustment / Effects Layer Above Video Tracks) */}
              {hasFxOverlayRow && (
                <div
                  onDragOver={(e) => {
                    const types = Array.from(e.dataTransfer.types);
                    if (!types.includes('application/x-clipcut-effect')) return;
                    e.preventDefault();
                    e.stopPropagation();
                    e.dataTransfer.dropEffect = 'copy';
                    setFxRowDropActive(true);
                  }}
                  onDragLeave={(e) => {
                    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                      setFxRowDropActive(false);
                    }
                  }}
                  onDrop={(e) => {
                    const rawFx =
                      e.dataTransfer.getData('application/x-clipcut-effect') ||
                      (e.dataTransfer.getData('text/plain').startsWith('clipcut-effect:')
                        ? e.dataTransfer.getData('text/plain').slice('clipcut-effect:'.length)
                        : '');
                    setFxRowDropActive(false);
                    if (!rawFx) return;
                    e.preventDefault();
                    e.stopPropagation();
                    const dropSec = clientXToTimeSec(e.clientX);
                    const targetClip =
                      clips.find(
                        (c) =>
                          c.type !== 'audio' &&
                          dropSec >= c.startTime &&
                          dropSec <= c.startTime + c.duration
                      ) ?? clips.find((c) => c.type !== 'audio');
                    if (targetClip) {
                      onDropEffectOnClip?.(targetClip.id, rawFx as VideoEffectId);
                      onSelectClip(targetClip.id);
                    }
                  }}
                  className={`h-[26px] border-b border-cc-border relative shrink-0 transition-colors ${
                    fxRowDropActive
                      ? 'bg-[#7C3AED]/25 ring-1 ring-inset ring-[#A78BFA]'
                      : 'bg-[#7C3AED]/8'
                  }`}
                >
                  {effectOverlayItems.map((fx) => {
                    const leftPx = fx.startTime * pxPerSec;
                    const widthPx = Math.max(32, fx.duration * pxPerSec);
                    const isSel = fx.clipId === selectedClipId;
                    return (
                      <div
                        key={`fx_lane_${fx.clipId}`}
                        style={{ left: `${leftPx}px`, width: `${widthPx}px` }}
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectClip(fx.clipId);
                          onOpenEffectPanelForClip?.(fx.clipId);
                        }}
                        title={
                          lang === 'tr'
                            ? `Efekt Katmanı: ${fx.effectLabel} (${Math.round(fx.intensity * 100)}%) · ${fx.clipName}`
                            : `Effects Overlay: ${fx.effectLabel} (${Math.round(fx.intensity * 100)}%) · ${fx.clipName}`
                        }
                        className={`group/fxspan absolute top-0.5 bottom-0.5 rounded-xs border px-1.5 flex items-center justify-between gap-1 cursor-pointer select-none transition-colors z-15 ${
                          isSel
                            ? 'bg-[#7C3AED] border-[#DDD6FE] text-white shadow-xs'
                            : 'bg-[#7C3AED]/80 hover:bg-[#7C3AED] border-[#A78BFA]/70 text-white'
                        }`}
                      >
                        <div className="flex items-center gap-1 min-w-0">
                          <Sparkles className="w-2.5 h-2.5 shrink-0 opacity-90" />
                          <span className="text-[9px] font-semibold truncate leading-none">
                            {fx.effectLabel}
                          </span>
                        </div>
                        {!fx.locked && (
                          <button
                            type="button"
                            onMouseDown={(e) => e.stopPropagation()}
                            onClick={(e) => {
                              e.stopPropagation();
                              onClearClipEffect?.(fx.clipId);
                            }}
                            title={lang === 'tr' ? 'Efekti kaldır' : 'Remove effect'}
                            className="opacity-0 group-hover/fxspan:opacity-100 p-0.5 rounded hover:bg-black/25 transition-opacity shrink-0"
                          >
                            <X className="w-2.5 h-2.5" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {visibleTracks.map((tr) => {
                const trackClips = clips.filter((c) => c.trackId === tr.id);
                const trackTransitions =
                  tr.type === 'video'
                    ? transitionTrackItems.filter((item) => item.trackId === tr.id)
                    : [];
                const trackEmptyCuts =
                  tr.type === 'video'
                    ? emptyCutJunctions.filter((cut) => cut.trackId === tr.id)
                    : [];
                const rowH = getTrackHeight(tr);
                const isDropTargetTrack = externalDrop?.trackId === tr.id;
                const isTrDropTargetTrack =
                  tr.type === 'video' && transitionRowDrop?.targetAnchor.trackId === tr.id;

                const isPrimaryVideo = tr.id === 'V1';
                const showKfSubLane = isPrimaryVideo && videoKeyframesOpen;

                return (
                  <React.Fragment key={tr.id}>
                  <div
                    data-tl-track-id={tr.id}
                    style={{ height: `${rowH}px` }}
                    className={`group/lane border-b border-cc-border relative shrink-0 transition-colors ${
                      tr.locked || tr.hidden ? 'opacity-65' : ''
                    } ${
                      isDropTargetTrack || isTrDropTargetTrack
                        ? 'bg-cc-accent-soft/35 ring-1 ring-inset ring-cc-accent/60'
                        : ''
                    }`}
                    onDragOver={(e) => {
                      const types = Array.from(e.dataTransfer.types);
                      if (
                        tr.type === 'video' &&
                        !tr.locked &&
                        types.includes('application/x-clipcut-transition')
                      ) {
                        e.preventDefault();
                        e.stopPropagation();
                        e.dataTransfer.dropEffect = 'copy';
                        setExternalDrop(null);
                        const rawSec = clientXToTimeSec(e.clientX);
                        const { anchor, guide } = findMagneticTransitionAnchor(
                          rawSec,
                          tr.id,
                          false
                        );
                        if (anchor) {
                          setTransitionRowDrop({ targetAnchor: anchor });
                          setSnapGuide(
                            guide ?? {
                              timeSec: anchor.time,
                              kind: 'transition',
                              label: anchor.clipName,
                            }
                          );
                        }
                        return;
                      }
                      if (types.includes('application/x-clipcut-effect')) {
                        return;
                      }
                      if (
                        types.includes('application/x-clipcut-asset') ||
                        types.includes('text/plain')
                      ) {
                        e.preventDefault();
                        e.stopPropagation();
                        e.dataTransfer.dropEffect = 'copy';
                        const dropSec = snapTime(clientXToTimeSec(e.clientX), undefined, tr.id);
                        setExternalDrop({ timeSec: dropSec, trackId: tr.id });
                      }
                    }}
                    onDragLeave={(e) => {
                      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                        if (transitionRowDrop?.targetAnchor.trackId === tr.id) {
                          setTransitionRowDrop(null);
                          setSnapGuide(null);
                        }
                      }
                    }}
                    onDrop={(e) => {
                      const rawTrJson = e.dataTransfer.getData('application/x-clipcut-transition');
                      const rawTrFallback = e.dataTransfer
                        .getData('text/plain')
                        .startsWith('clipcut-transition:')
                        ? e.dataTransfer.getData('text/plain').slice('clipcut-transition:'.length)
                        : '';
                      if (tr.type === 'video' && !tr.locked && (rawTrJson || rawTrFallback)) {
                        e.preventDefault();
                        e.stopPropagation();
                        const rawSec = clientXToTimeSec(e.clientX);
                        const { anchor } = findMagneticTransitionAnchor(rawSec, tr.id, false);
                        setTransitionRowDrop(null);
                        setSnapGuide(null);
                        if (!anchor) return;
                        try {
                          const parsed = rawTrJson
                            ? (JSON.parse(rawTrJson) as {
                                transition: TransitionType;
                                duration?: number;
                              })
                            : { transition: rawTrFallback as TransitionType, duration: 0.35 };
                          onDropTransitionOnClip?.(
                            anchor.clipId,
                            parsed.transition,
                            anchor.edge,
                            parsed.duration ?? 0.35
                          );
                          onSelectClip(anchor.clipId);
                          setSelectedTransition({ clipId: anchor.clipId, edge: anchor.edge });
                        } catch {
                          // ignore malformed drag payload
                        }
                        return;
                      }

                      const assetId =
                        e.dataTransfer.getData('application/x-clipcut-asset') ||
                        (e.dataTransfer.getData('text/plain').startsWith('clipcut-asset:')
                          ? e.dataTransfer.getData('text/plain').slice('clipcut-asset:'.length)
                          : '');
                      if (!assetId) return;
                      e.preventDefault();
                      e.stopPropagation();
                      const dropSec = snapTime(clientXToTimeSec(e.clientX), undefined, tr.id);
                      setExternalDrop(null);
                      onDropAssetAtTimeline?.(assetId, dropSec, tr.id);
                    }}
                    onClick={(e) => {
                      if (suppressClickAfterMarqueeRef.current) return;
                      if (e.target === e.currentTarget) {
                        clearAllSelections();
                        setSelectedTransition(null);
                      }
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setContextMenu({
                        kind: 'empty-lane',
                        x: e.clientX,
                        y: e.clientY,
                        trackId: tr.id,
                        timeSec: clientXToTimeSec(e.clientX),
                      });
                    }}
                  >
                    {tr.type === 'caption' ? (
                      <>
                        {captions.length === 0 ? (
                          <div className="h-full px-3 flex items-center text-[10px] text-cc-muted pointer-events-none">
                            {lang === 'tr'
                              ? 'Orijinal transkript kelimeleri burada görünür'
                              : 'Original transcript words appear here'}
                          </div>
                        ) : (
                          captions.map((w) => {
                            const left = w.startTime * pxPerSec;
                            const width = Math.max(24, (w.endTime - w.startTime) * pxPerSec);
                            const spkColor = w.speakerId ? speakerColorMap.get(w.speakerId) : undefined;
                            const isCapSelected = selectedCaptionSet.has(w.id);
                            return (
                              <div
                                key={w.id}
                                data-tl-caption-id={w.id}
                                onClick={(e) => {
                                  if (suppressClickAfterMarqueeRef.current) return;
                                  e.stopPropagation();
                                  if (e.shiftKey || e.metaKey || e.ctrlKey) {
                                    setSelectedCaptionIds((prev) =>
                                      prev.includes(w.id)
                                        ? prev.filter((id) => id !== w.id)
                                        : [...prev, w.id]
                                    );
                                    return;
                                  }
                                  setSelectedCaptionIds([w.id]);
                                  setSelectedTranslatedIds([]);
                                  onSeek(w.startTime);
                                }}
                                onContextMenu={(e) => {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  setContextMenu({
                                    kind: 'caption-word',
                                    x: e.clientX,
                                    y: e.clientY,
                                    wordId: w.id,
                                    lane: 'caption',
                                    timeSec: w.startTime,
                                  });
                                }}
                                style={{
                                  left: `${left}px`,
                                  width: `${width}px`,
                                  borderTopColor: isCapSelected ? undefined : spkColor ?? undefined,
                                  borderTopWidth: !isCapSelected && spkColor ? '2px' : undefined,
                                }}
                                title={`${w.text} (${w.startTime.toFixed(2)}s - ${w.endTime.toFixed(2)}s)${w.cut ? ' [KESİLDİ]' : ''}`}
                                className={`group/cap absolute top-1 bottom-1 rounded px-1.5 pr-4 flex items-center text-[10px] font-medium border cursor-pointer transition-colors ${
                                  isCapSelected
                                    ? 'bg-amber-200 dark:bg-amber-500/40 border-[#00CAE0] ring-2 ring-[#00CAE0] text-amber-950 dark:text-amber-50 z-20 shadow-xs'
                                    : w.cut
                                      ? 'bg-cc-surface border-cc-strong text-cc-muted line-through opacity-50'
                                      : w.censored
                                        ? 'bg-rose-50 dark:bg-rose-950/50 border-[#E5484D] text-rose-700 dark:text-rose-300'
                                        : 'bg-amber-50 dark:bg-amber-950/50 border-[#8A6724] text-amber-700 dark:text-amber-300 hover:border-[#E5A93C]'
                                }`}
                              >
                                <span className="truncate flex-1">
                                  {w.censored ? `BIP · ${w.text}` : w.text}
                                </span>
                                {!tr.locked && (
                                  <button
                                    type="button"
                                    onMouseDown={(e) => e.stopPropagation()}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onDeleteCaptionWord(w.id);
                                    }}
                                    title={lang === 'tr' ? 'Bloğu sil' : 'Delete block'}
                                    className="opacity-0 group-hover/cap:opacity-100 absolute right-0.5 top-1/2 -translate-y-1/2 p-0.5 rounded bg-cc-canvas text-rose-700 dark:text-rose-300 hover:text-cc-text hover:bg-[#E5484D] transition-opacity"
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
                          <div className="h-full px-3 flex items-center text-[10px] text-cc-muted pointer-events-none">
                            {lang === 'tr'
                              ? `Çeviri metni (${translationLangBadge}) orijinal ile eşzamanlı burada görünür`
                              : `Translated subtitles (${translationLangBadge}) appear here simultaneously`}
                          </div>
                        ) : (
                          translatedCaptions.map((w) => {
                            const left = w.startTime * pxPerSec;
                            const width = Math.max(24, (w.endTime - w.startTime) * pxPerSec);
                            const isTrSelected = selectedTranslatedSet.has(w.id);
                            return (
                              <div
                                key={w.id}
                                data-tl-trans-id={w.id}
                                onClick={(e) => {
                                  if (suppressClickAfterMarqueeRef.current) return;
                                  e.stopPropagation();
                                  if (e.shiftKey || e.metaKey || e.ctrlKey) {
                                    setSelectedTranslatedIds((prev) =>
                                      prev.includes(w.id)
                                        ? prev.filter((id) => id !== w.id)
                                        : [...prev, w.id]
                                    );
                                    return;
                                  }
                                  setSelectedTranslatedIds([w.id]);
                                  setSelectedCaptionIds([]);
                                  onSeek(w.startTime);
                                }}
                                onContextMenu={(e) => {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  setContextMenu({
                                    kind: 'caption-word',
                                    x: e.clientX,
                                    y: e.clientY,
                                    wordId: w.id,
                                    lane: 'translation',
                                    timeSec: w.startTime,
                                  });
                                }}
                                style={{ left: `${left}px`, width: `${width}px` }}
                                title={`${translationLangBadge}: ${w.text} (${w.startTime.toFixed(2)}s - ${w.endTime.toFixed(2)}s)`}
                                className={`group/trcap absolute top-1 bottom-1 rounded px-1.5 pr-4 flex items-center text-[10px] font-medium border cursor-pointer transition-colors ${
                                  isTrSelected
                                    ? 'bg-sky-200 dark:bg-sky-500/40 border-[#00CAE0] ring-2 ring-[#00CAE0] text-sky-950 dark:text-sky-50 z-20 shadow-xs'
                                    : 'bg-sky-50 dark:bg-sky-950/50 border-[#3B82F6] text-sky-700 dark:text-sky-300 hover:border-[#60A5FA]'
                                }`}
                              >
                                <span className="truncate flex-1">{w.text}</span>
                                {!tr.locked && (
                                  <button
                                    type="button"
                                    onMouseDown={(e) => e.stopPropagation()}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onDeleteTranslatedWord(w.id);
                                    }}
                                    title={lang === 'tr' ? 'Çeviri bloğunu sil' : 'Delete translation block'}
                                    className="opacity-0 group-hover/trcap:opacity-100 absolute right-0.5 top-1/2 -translate-y-1/2 p-0.5 rounded bg-cc-canvas text-rose-700 dark:text-rose-300 hover:text-cc-text hover:bg-[#E5484D] transition-opacity"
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
                        const width = Math.max(pxPerSec < 4 ? 4 : 18, clip.duration * pxPerSec);
                        const isSelected = clip.id === selectedClipId;
                        const isMultiSelected = selectedClipIds.includes(clip.id);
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
                            ? 'bg-emerald-50 dark:bg-emerald-950/50 border-[#225C47]'
                            : clip.type === 'text'
                              ? 'bg-indigo-50 dark:bg-indigo-950/50 border-[#5B438A]'
                              : clip.type === 'solid'
                                ? 'bg-amber-50 dark:bg-amber-950/50 border-[#785334]'
                                : 'bg-sky-50 dark:bg-sky-950/50 border-[#2B436B]';

                        // Draggable Volume Rubberband Y position (0..2 -> 92%..10%)
                        const volLineTopPct = Math.max(
                          10,
                          Math.min(92, 92 - (Math.min(2, Math.max(0, clip.volume)) / 2) * 82)
                        );
                        const isDraggingThisVol =
                          drag?.kind === 'volume' && drag.clipId === clip.id;

                        const fadeInPx = Math.min(width * 0.45, (clip.fadeIn || (clip.audioFadeInFrom ? 0 : clip.audioFadeIn) || 0) * pxPerSec);
                        const fadeOutPx = Math.min(width * 0.45, (clip.fadeOut || (clip.audioFadeOutTo ? 0 : clip.audioFadeOut) || 0) * pxPerSec);

                        const isClipFxDropHover =
                          clipDropTarget?.clipId === clip.id && clipDropTarget.kind === 'effect';
                        const isClipTrDropHover =
                          clipDropTarget?.clipId === clip.id && clipDropTarget.kind === 'transition';

                        return (
                          <div
                            key={clip.id}
                            style={{ left: `${left}px`, width: `${width}px` }}
                            onDragOver={(e) => {
                              if (tr.locked || clip.type === 'audio') return;
                              const types = Array.from(e.dataTransfer.types);
                              if (types.includes('application/x-clipcut-effect')) {
                                e.preventDefault();
                                e.stopPropagation();
                                e.dataTransfer.dropEffect = 'copy';
                                setExternalDrop(null);
                                setClipDropTarget({ clipId: clip.id, kind: 'effect' });
                              } else if (types.includes('application/x-clipcut-transition')) {
                                e.preventDefault();
                                e.stopPropagation();
                                e.dataTransfer.dropEffect = 'copy';
                                setExternalDrop(null);
                                setClipDropTarget({ clipId: clip.id, kind: 'transition' });
                              }
                            }}
                            onDragLeave={() => {
                              if (clipDropTarget?.clipId === clip.id) {
                                setClipDropTarget(null);
                              }
                            }}
                            onDrop={(e) => {
                              if (tr.locked || clip.type === 'audio') return;
                              const rawFx =
                                e.dataTransfer.getData('application/x-clipcut-effect') ||
                                (e.dataTransfer.getData('text/plain').startsWith('clipcut-effect:')
                                  ? e.dataTransfer
                                      .getData('text/plain')
                                      .slice('clipcut-effect:'.length)
                                  : '');
                              if (rawFx) {
                                e.preventDefault();
                                e.stopPropagation();
                                setClipDropTarget(null);
                                setExternalDrop(null);
                                onSelectClip(clip.id);
                                onDropEffectOnClip?.(clip.id, rawFx as VideoEffectId);
                                return;
                              }
                              const rawTrJson = e.dataTransfer.getData(
                                'application/x-clipcut-transition'
                              );
                              const rawTrFallback = e.dataTransfer
                                .getData('text/plain')
                                .startsWith('clipcut-transition:')
                                ? e.dataTransfer
                                    .getData('text/plain')
                                    .slice('clipcut-transition:'.length)
                                : '';
                              if (rawTrJson || rawTrFallback) {
                                e.preventDefault();
                                e.stopPropagation();
                                setClipDropTarget(null);
                                setExternalDrop(null);
                                onSelectClip(clip.id);
                                try {
                                  if (rawTrJson) {
                                    const parsed = JSON.parse(rawTrJson) as {
                                      transition: TransitionType;
                                      target?: 'in' | 'out' | 'both';
                                      duration?: number;
                                    };
                                    // Smart edge detection: dropping near left 35% applies IN, right 35% applies OUT, middle uses drawer target
                                    const rect = e.currentTarget.getBoundingClientRect();
                                    const relX =
                                      rect.width > 0
                                        ? (e.clientX - rect.left) / rect.width
                                        : 0.5;
                                    const smartTarget: 'in' | 'out' | 'both' =
                                      relX < 0.33
                                        ? 'in'
                                        : relX > 0.67
                                          ? 'out'
                                          : parsed.target ?? 'in';
                                    onDropTransitionOnClip?.(
                                      clip.id,
                                      parsed.transition,
                                      smartTarget,
                                      parsed.duration ?? 0.35
                                    );
                                  } else if (rawTrFallback) {
                                    onDropTransitionOnClip?.(
                                      clip.id,
                                      rawTrFallback as TransitionType,
                                      'in',
                                      0.35
                                    );
                                  }
                                } catch {
                                  // ignore malformed drag payload
                                }
                              }
                            }}
                            onMouseDown={(e) => {
                              if (e.button === 2) return;
                              e.stopPropagation();
                              setSelectedTransition(null);
                              if ((e.shiftKey || e.metaKey || e.ctrlKey) && onToggleSelectClip) {
                                onToggleSelectClip(clip.id);
                                return;
                              }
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
                                linkedMembers: getLinkedMembers(clip),
                              });
                            }}
                            onContextMenu={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              onSelectClip(clip.id);
                              setContextMenu({
                                kind: 'clip',
                                x: e.clientX,
                                y: e.clientY,
                                clipId: clip.id,
                                timeSec: clientXToTimeSec(e.clientX),
                              });
                            }}
                            className={`absolute top-0.5 bottom-0.5 rounded border overflow-hidden group ${
                              drag?.kind === 'move' && drag.clipId === clip.id
                                ? 'z-30 shadow-lg transition-shadow'
                                : 'z-10 cc-clip-hover'
                            } ${
                              tr.locked
                                ? 'cursor-not-allowed'
                                : toolMode === 'blade'
                                  ? 'cursor-crosshair'
                                  : 'cursor-grab active:cursor-grabbing'
                            } ${baseColor} ${
                              isClipFxDropHover
                                ? 'ring-2 ring-[#A855F7] border-[#A855F7] shadow-[0_0_12px_rgba(168,85,247,0.45)]'
                                : isClipTrDropHover
                                  ? 'ring-2 ring-[#00CAE0] border-[#00CAE0] shadow-[0_0_12px_rgba(0,202,224,0.45)]'
                                  : isMultiSelected && selectedClipIds.length >= 2
                                    ? 'ring-2 ring-amber-400 border-amber-400'
                                    : isSelected
                                      ? 'ring-[1.5px] ring-[#00CAE0] border-[#00CAE0]'
                                      : ''
                            }`}
                          >
                            {/* Zoom-Dynamic Viewport-Aware Multi-Frame Filmstrip Tiling */}
                            {clip.type === 'video' && asset ? (
                              (() => {
                                const tileW = computeClipFilmstripTileWidth(asset, rowH);
                                const totalTiles = Math.max(1, Math.ceil(width / tileW));
                                const visStartPx = Math.max(0, scrollLeftPx - 240);
                                const visEndPx = scrollLeftPx + viewportWidthPx + 240;
                                const firstTile = Math.max(
                                  0,
                                  Math.floor((visStartPx - left) / tileW)
                                );
                                const lastTile = Math.min(
                                  totalTiles - 1,
                                  Math.ceil((visEndPx - left) / tileW)
                                );
                                const speed = clip.speed || 1;
                                const maxDeltaSec = Math.max(
                                  0.14,
                                  (tileW / Math.max(12, pxPerSec)) * 0.42 * speed
                                );
                                const tiles: React.ReactNode[] = [];
                                for (let ti = firstTile; ti <= lastTile; ti++) {
                                  const tileLeftPx = ti * tileW;
                                  const tileSpanW = Math.min(tileW + 0.5, width - tileLeftPx);
                                  if (tileSpanW <= 0) break;
                                  const tileCenterPx = Math.min(width, (ti + 0.5) * tileW);
                                  const localTime =
                                    (tileCenterPx / Math.max(1, width)) * clip.duration;
                                  const rawSourceTime = clip.reversed
                                    ? Math.max(
                                        0,
                                        clip.sourceOffset +
                                          Math.max(0, clip.duration - localTime) * speed
                                      )
                                    : Math.max(0, clip.sourceOffset + localTime * speed);
                                  const qTime = quantizeFilmstripTime(
                                    rawSourceTime,
                                    pxPerSec,
                                    tileW
                                  );
                                  const { url: frameUrl } = getDynamicFilmstripUrl(
                                    asset.id,
                                    qTime,
                                    asset.filmstrip,
                                    asset.thumbnailUrl,
                                    maxDeltaSec
                                  );
                                  tiles.push(
                                    <div
                                      key={ti}
                                      style={{
                                        left: `${tileLeftPx}px`,
                                        width: `${tileSpanW}px`,
                                        backgroundImage: frameUrl ? `url(${frameUrl})` : undefined,
                                      }}
                                      className="absolute top-0 bottom-0 bg-cover bg-center border-r border-black/15 opacity-80"
                                    />
                                  );
                                }
                                return (
                                  <div
                                    data-filmstrip-rev={filmstripRevision}
                                    className="absolute inset-0 overflow-hidden pointer-events-none"
                                  >
                                    {tiles}
                                    <div className="absolute inset-0 bg-gradient-to-b from-black/45 via-transparent to-black/35" />
                                  </div>
                                );
                              })()
                            ) : (
                              clip.type === 'image' &&
                              asset?.thumbnailUrl && (
                                <div
                                  style={{
                                    backgroundImage: `url(${asset.thumbnailUrl})`,
                                    backgroundSize: 'auto 100%',
                                    backgroundRepeat: 'repeat-x',
                                  }}
                                  className="absolute inset-0 opacity-45 pointer-events-none"
                                />
                              )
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

                            {/* ClipCut Interactive Draggable Volume Rubberband Line */}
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
                              <span className="absolute left-1/2 -translate-x-1/2 top-0.5 px-1.5 py-0 text-[9px] font-mono font-bold bg-cc-canvas border border-[#E5A93C] text-[#FACC15] rounded z-30 pointer-events-none">
                                {volumeToDbLabel(clip.volume)}
                              </span>
                            )}

                            {/* Clip Title & Metadata Header (Clean & Unobstructed — transitions live on cut seams, effects on FX overlay lane) */}
                            <div className="relative z-10 px-2 pt-0.5 flex items-center justify-between gap-2 pointer-events-none">
                              <div className="flex items-center gap-1 min-w-0">
                                {clip.linkGroupId && (
                                  <button
                                    type="button"
                                    onMouseDown={(e) => e.stopPropagation()}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onToggleLinkClip(clip.id);
                                    }}
                                    title={
                                      lang === 'tr'
                                        ? 'Ses & görüntü bağlı — ayırmak için tıklayın'
                                        : 'Audio & video linked — click to unlink'
                                    }
                                    className="pointer-events-auto shrink-0 p-0.5 rounded bg-[#E5A93C]/20 text-amber-700 dark:text-amber-300 hover:bg-[#E5A93C] hover:text-[#09090B] transition-colors"
                                  >
                                    <Link2 className="w-2.5 h-2.5" />
                                  </button>
                                )}
                                <span className="text-[11px] font-medium text-cc-text truncate drop-shadow-xs">
                                  {clip.name}
                                </span>
                              </div>
                              <span className="text-[10px] font-mono tabular-nums text-cc-secondary shrink-0">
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
                                  if (e.button === 2) return;
                                  e.stopPropagation();
                                  setSelectedTransition(null);
                                  onSelectClip(clip.id);
                                  setDrag({
                                    kind: 'trim-left',
                                    clipId: clip.id,
                                    trackId: clip.trackId,
                                    initialX: e.clientX,
                                    initialStart: clip.startTime,
                                    initialDuration: clip.duration,
                                    initialOffset: clip.sourceOffset,
                                    linkedMembers: getLinkedMembers(clip),
                                  });
                                }}
                                className="absolute left-0 top-0 bottom-0 w-2 cursor-ew-resize hover:bg-[#E5A93C]/60 transition-colors z-20"
                              />
                            )}

                            {/* Right Trim Handle */}
                            {!tr.locked && (
                              <div
                                onMouseDown={(e) => {
                                  if (e.button === 2) return;
                                  e.stopPropagation();
                                  setSelectedTransition(null);
                                  onSelectClip(clip.id);
                                  setDrag({
                                    kind: 'trim-right',
                                    clipId: clip.id,
                                    trackId: clip.trackId,
                                    initialX: e.clientX,
                                    initialStart: clip.startTime,
                                    initialDuration: clip.duration,
                                    maxDuration: Math.max(
                                      clip.duration + 30,
                                      clip.sourceDuration - clip.sourceOffset
                                    ),
                                    linkedMembers: getLinkedMembers(clip),
                                  });
                                }}
                                className="absolute right-0 top-0 bottom-0 w-2 cursor-ew-resize hover:bg-[#E5A93C]/60 transition-colors z-20"
                              />
                            )}
                          </div>
                        );
                      })
                    )}

                    {/* Standard NLE Cut-Seam Transitions (rendered directly between adjacent video clips inside the video track) */}
                    {tr.type === 'video' && (
                      <>
                        {/* Subtle hover-revealed + buttons on bare cut seams without transitions */}
                        {trackEmptyCuts.map((cut) => (
                          <button
                            key={`cut_${cut.clipId}_${cut.edge}`}
                            type="button"
                            style={{ left: `${cut.time * pxPerSec}px` }}
                            onMouseDown={(e) => e.stopPropagation()}
                            onClick={(e) => {
                              e.stopPropagation();
                              onDropTransitionOnClip?.(cut.clipId, 'cross_dissolve', 'in', 0.45);
                              onSelectClip(cut.clipId);
                              setSelectedTransition({ clipId: cut.clipId, edge: 'in' });
                            }}
                            title={
                              lang === 'tr'
                                ? `Kesim arasına geçiş ekle (${cut.time.toFixed(2)}s)`
                                : `Add Cross Dissolve at cut seam (${cut.time.toFixed(2)}s)`
                            }
                            className="opacity-0 group-hover/lane:opacity-65 hover:!opacity-100 absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-4 h-4 rounded-sm border border-cc-strong bg-cc-surface/90 hover:bg-[#E5A93C] hover:text-[#09090B] hover:border-[#9A6E1C] text-cc-muted flex items-center justify-center transition-all z-25 shadow-xs"
                          >
                            <Plus className="w-2.5 h-2.5" />
                          </button>
                        ))}

                        {/* External Transition Drop Magnetic Ghost Preview on this Video Track */}
                        {isTrDropTargetTrack && transitionRowDrop && (
                          <div
                            style={{
                              left: `${Math.max(0, (transitionRowDrop.targetAnchor.time - 0.22) * pxPerSec)}px`,
                              width: `${Math.max(28, 0.44 * pxPerSec)}px`,
                            }}
                            className="absolute top-1/2 -translate-y-1/2 h-6 rounded-sm border-2 border-dashed border-[#00CAE0] bg-[#00CAE0]/30 pointer-events-none z-30 flex items-center justify-center text-[8.5px] font-mono font-bold text-[#051316]"
                          >
                            ⋈
                          </div>
                        )}

                        {/* Active Draggable, Resizable, Clickable Cut-Seam Transitions */}
                        {trackTransitions.map((item) => {
                          const isBeingMoved =
                            drag?.kind === 'move-transition' &&
                            drag.sourceClipId === item.clipId &&
                            drag.sourceEdge === item.edge &&
                            transitionMovePreview?.hasMoved;
                          const isBeingResized =
                            drag?.kind === 'resize-transition' &&
                            drag.clipId === item.clipId &&
                            drag.edge === item.edge;
                          const isSelectedTr =
                            selectedTransition?.clipId === item.clipId &&
                            selectedTransition?.edge === item.edge;

                          const rawWidthPx = (item.endTime - item.startTime) * pxPerSec;
                          const displayWidthPx = Math.max(22, rawWidthPx);
                          const displayLeftPx =
                            rawWidthPx < displayWidthPx
                              ? Math.max(
                                  0,
                                  item.isCutJunction
                                    ? item.anchorTime * pxPerSec - displayWidthPx / 2
                                    : item.edge === 'out'
                                      ? item.anchorTime * pxPerSec - displayWidthPx
                                      : item.startTime * pxPerSec
                                )
                              : item.startTime * pxPerSec;

                          const trFullLabel = getTransitionLabel(item.transition, lang);
                          const trCode = transitionShortLabel(item.transition);

                          return (
                            <div
                              key={item.id}
                              style={{ left: `${displayLeftPx}px`, width: `${displayWidthPx}px` }}
                              onMouseDown={(e) => {
                                if (e.button === 2) return;
                                e.stopPropagation();
                                onSelectClip(item.clipId);
                                setSelectedTransition({ clipId: item.clipId, edge: item.edge });
                                if (item.locked) return;
                                setDrag({
                                  kind: 'move-transition',
                                  sourceClipId: item.clipId,
                                  sourceEdge: item.edge,
                                  trackId: item.trackId,
                                  transition: item.transition,
                                  duration: item.duration,
                                  initialX: e.clientX,
                                  initialAnchorTime: item.anchorTime,
                                });
                              }}
                              onDoubleClick={(e) => {
                                e.stopPropagation();
                                onSelectClip(item.clipId);
                                setSelectedTransition({ clipId: item.clipId, edge: item.edge });
                                onOpenTransitionPanelForClip?.(item.clipId);
                              }}
                              onContextMenu={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                onSelectClip(item.clipId);
                                setSelectedTransition({ clipId: item.clipId, edge: item.edge });
                                setContextMenu({
                                  kind: 'transition',
                                  x: e.clientX,
                                  y: e.clientY,
                                  clipId: item.clipId,
                                  edge: item.edge,
                                });
                              }}
                              title={`${trFullLabel} (${item.duration.toFixed(2)}s · ${
                                item.isCutJunction
                                  ? lang === 'tr'
                                    ? 'Kesim Geçişi'
                                    : 'Cut Transition'
                                  : item.edge === 'in'
                                    ? lang === 'tr'
                                      ? 'Giriş'
                                      : 'In'
                                    : lang === 'tr'
                                      ? 'Çıkış'
                                      : 'Out'
                              }) — ${
                                lang === 'tr'
                                  ? 'Sürükle taşı · Kenardan süre ayarla · Çift tıkla düzenle · Del sil'
                                  : 'Drag to move · Resize edge for duration · Double-click to edit · Del to delete'
                              }`}
                              className={`group/trblock absolute top-1/2 -translate-y-1/2 h-[22px] rounded-sm border flex items-center justify-center gap-0.5 px-1 select-none transition-shadow z-25 ${
                                item.locked
                                  ? 'cursor-not-allowed opacity-60'
                                  : 'cursor-grab active:cursor-grabbing'
                              } ${isBeingMoved ? 'opacity-35 border-dashed' : ''} ${
                                isSelectedTr
                                  ? 'bg-[#00CAE0] border-[#051316] text-[#051316] ring-2 ring-[#00CAE0]/50 shadow-md z-30'
                                  : 'bg-[#E5A93C]/95 hover:bg-[#F5B942] border-[#09090B]/70 text-[#09090B] shadow-sm'
                              }`}
                            >
                              <svg
                                viewBox="0 0 16 16"
                                className="w-2.5 h-2.5 fill-current shrink-0 opacity-90 pointer-events-none"
                                aria-hidden="true"
                              >
                                <path d="M2 3.5 L8 8 L2 12.5 Z M14 3.5 L8 8 L14 12.5 Z" />
                              </svg>
                              {displayWidthPx >= 38 && (
                                <span className="text-[8.5px] font-mono font-bold truncate leading-none pointer-events-none">
                                  {displayWidthPx >= 86 ? trFullLabel : trCode}
                                </span>
                              )}
                              {displayWidthPx >= 64 && (
                                <span className="text-[8px] font-mono tabular-nums font-semibold opacity-80 shrink-0 pointer-events-none">
                                  {item.duration.toFixed(1)}s
                                </span>
                              )}

                              {isBeingResized && (
                                <span className="absolute -top-5 left-1/2 -translate-x-1/2 px-1.5 py-0.5 rounded bg-[#051316] text-[#00CAE0] border border-[#00CAE0] text-[9px] font-mono font-bold whitespace-nowrap shadow z-40 pointer-events-none">
                                  {item.duration.toFixed(2)}s
                                </span>
                              )}

                              {!item.locked && (
                                <button
                                  type="button"
                                  onMouseDown={(e) => e.stopPropagation()}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onClearClipTransition?.(item.clipId, item.edge);
                                    if (isSelectedTr) setSelectedTransition(null);
                                  }}
                                  title={lang === 'tr' ? 'Geçişi sil' : 'Delete transition'}
                                  className={`${
                                    isSelectedTr
                                      ? 'opacity-100'
                                      : 'opacity-0 group-hover/trblock:opacity-100'
                                  } absolute -top-1.5 -right-1.5 w-3.5 h-3.5 rounded-full bg-[#E5484D] text-white flex items-center justify-center shadow transition-opacity z-30 hover:scale-110`}
                                >
                                  <X className="w-2.5 h-2.5" />
                                </button>
                              )}

                              {!item.locked && (
                                <div
                                  onMouseDown={(e) => {
                                    if (e.button === 2) return;
                                    e.stopPropagation();
                                    onSelectClip(item.clipId);
                                    setSelectedTransition({ clipId: item.clipId, edge: item.edge });
                                    const parentClip = clips.find((c) => c.id === item.clipId);
                                    setDrag({
                                      kind: 'resize-transition',
                                      clipId: item.clipId,
                                      trackId: item.trackId,
                                      edge: item.edge,
                                      side: 'left',
                                      isCutJunction: item.isCutJunction,
                                      anchorTime: item.anchorTime,
                                      initialX: e.clientX,
                                      initialDuration: item.duration,
                                      maxDuration: Math.min(
                                        2.5,
                                        Math.max(0.5, (parentClip?.duration ?? 5) * 0.5)
                                      ),
                                    });
                                  }}
                                  title={
                                    lang === 'tr'
                                      ? 'Geçiş süresini ayarlamak için sürükleyin'
                                      : 'Drag to adjust transition duration'
                                  }
                                  className="absolute left-0 top-0 bottom-0 w-1.5 cursor-ew-resize hover:bg-black/25 rounded-l-sm z-20"
                                />
                              )}

                              {!item.locked && (
                                <div
                                  onMouseDown={(e) => {
                                    if (e.button === 2) return;
                                    e.stopPropagation();
                                    onSelectClip(item.clipId);
                                    setSelectedTransition({ clipId: item.clipId, edge: item.edge });
                                    const parentClip = clips.find((c) => c.id === item.clipId);
                                    setDrag({
                                      kind: 'resize-transition',
                                      clipId: item.clipId,
                                      trackId: item.trackId,
                                      edge: item.edge,
                                      side: 'right',
                                      isCutJunction: item.isCutJunction,
                                      anchorTime: item.anchorTime,
                                      initialX: e.clientX,
                                      initialDuration: item.duration,
                                      maxDuration: Math.min(
                                        2.5,
                                        Math.max(0.5, (parentClip?.duration ?? 5) * 0.5)
                                      ),
                                    });
                                  }}
                                  title={
                                    lang === 'tr'
                                      ? 'Geçiş süresini ayarlamak için sürükleyin'
                                      : 'Drag to adjust transition duration'
                                  }
                                  className="absolute right-0 top-0 bottom-0 w-1.5 cursor-ew-resize hover:bg-black/25 rounded-r-sm z-20"
                                />
                              )}
                            </div>
                          );
                        })}

                        {/* Live Magnetic Ghost Preview While Dragging a Transition Horizontally */}
                        {drag?.kind === 'move-transition' &&
                          transitionMovePreview?.hasMoved &&
                          (transitionMovePreview.targetAnchor?.trackId ?? drag.trackId) === tr.id && (
                            <div
                              style={{
                                left: `${Math.max(
                                  0,
                                  transitionMovePreview.cursorTime * pxPerSec -
                                    Math.max(28, drag.duration * pxPerSec) / 2
                                )}px`,
                                width: `${Math.max(28, drag.duration * pxPerSec)}px`,
                              }}
                              className={`absolute top-1/2 -translate-y-1/2 h-6 rounded-sm border-2 pointer-events-none z-35 flex items-center justify-center gap-0.5 px-1 text-[8.5px] font-mono font-bold shadow-lg ${
                                transitionMovePreview.isSnapped
                                  ? 'bg-[#00CAE0]/90 border-white text-[#051316]'
                                  : 'bg-[#E5A93C]/75 border-dashed border-[#09090B] text-[#09090B]'
                              }`}
                            >
                              <span className="truncate">
                                {transitionShortLabel(drag.transition)}
                              </span>
                            </div>
                          )}
                      </>
                    )}

                    {/* Subtle inline mini-keyframe dots along bottom of V1 when keyframe sub-lane is collapsed */}
                    {isPrimaryVideo && !videoKeyframesOpen && cropFrame.focalTrack.length > 0 && (
                      <div className="absolute left-0 right-0 bottom-0 h-2.5 pointer-events-none z-25">
                        {cropFrame.focalTrack.map((kf, kfIdx) => (
                          <button
                            key={kf.id || `kf_mini_${kfIdx}_${kf.time}`}
                            type="button"
                            onMouseDown={(e) => e.stopPropagation()}
                            onClick={(e) => {
                              e.stopPropagation();
                              setVideoKeyframesOpen(true);
                              onSeek(kf.time);
                            }}
                            style={{ left: `${kf.time * pxPerSec}px` }}
                            title={
                              lang === 'tr'
                                ? `Keyframe (${kf.time.toFixed(2)}s) — Keyframe katmanını açmak için tıklayın`
                                : `Keyframe (${kf.time.toFixed(2)}s) — Click to expand keyframe lane`
                            }
                            className={`pointer-events-auto absolute bottom-0.5 -ml-[3px] w-1.5 h-1.5 rotate-45 border border-white/60 transition-transform hover:scale-150 ${
                              kf.isUserEdited
                                ? 'bg-[#E5A93C]'
                                : kf.isSceneCut
                                  ? 'bg-[#F97316]'
                                  : 'bg-[#2FB37E]'
                            }`}
                          />
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Collapsible Video Keyframe Sub-Lane directly underneath V1 */}
                  {showKfSubLane && (
                    <div
                      onDoubleClick={(e) => {
                        if (!onAddFocalKeyframeAtTime) return;
                        e.stopPropagation();
                        onAddFocalKeyframeAtTime(clientXToTimeSec(e.clientX));
                      }}
                      title={
                        lang === 'tr'
                          ? 'Keyframe eklemek için çift tıklayın · Sürükleyerek zamanı değiştirin · Alt+Tıkla silin'
                          : 'Double-click to add keyframe · Drag to retime · Alt+Click to delete'
                      }
                      className="h-[26px] border-b border-cc-border bg-cc-canvas/45 relative shrink-0 select-none"
                    >
                      {/* Center track rail */}
                      <div className="absolute left-0 right-0 top-1/2 -translate-y-1/2 h-px bg-cc-border/80 pointer-events-none" />

                      {/* Pan vs Cut connector segments between consecutive keyframes */}
                      {cropFrame.focalTrack.length > 1 &&
                        cropFrame.focalTrack.slice(0, -1).map((kf, idx) => {
                          const next = cropFrame.focalTrack[idx + 1];
                          const t1 =
                            draggingFocalKf?.index === idx ? draggingFocalKf.previewTime : kf.time;
                          const t2 =
                            draggingFocalKf?.index === idx + 1
                              ? draggingFocalKf.previewTime
                              : next.time;
                          const leftPx = Math.min(t1, t2) * pxPerSec;
                          const widthPx = Math.max(1, Math.abs(t2 - t1) * pxPerSec);
                          const isCutSeg = Boolean(next.isSceneCut);
                          return (
                            <div
                              key={`kf_seg_${idx}`}
                              style={{ left: `${leftPx}px`, width: `${widthPx}px` }}
                              className={`absolute top-1/2 -translate-y-1/2 pointer-events-none ${
                                isCutSeg
                                  ? 'h-0.5 border-t border-dashed border-[#F97316]/65'
                                  : 'h-0.5 bg-[#2FB37E]/45'
                              }`}
                            />
                          );
                        })}

                      {cropFrame.focalTrack.length === 0 ? (
                        <div className="h-full px-3 flex items-center text-[9.5px] text-cc-muted pointer-events-none">
                          {lang === 'tr'
                            ? 'Henüz kadraj keyframe yok — Yüz Takibi çalıştırın veya eklemek için çift tıklayın'
                            : 'No framing keyframes yet — run Face Tracking or double-click to add'}
                        </div>
                      ) : (
                        cropFrame.focalTrack.map((kf, kfIdx) => {
                          const displayTime =
                            draggingFocalKf?.index === kfIdx
                              ? draggingFocalKf.previewTime
                              : kf.time;
                          const isNearPlayhead = Math.abs(displayTime - currentTime) <= 0.18;
                          const isSplitOrSpecial =
                            kf.verticalLayout && kf.verticalLayout !== 'auto_speaker';
                          const kfColor = kf.isUserEdited
                            ? 'bg-[#E5A93C] border-amber-100'
                            : kf.isSceneCut
                              ? 'bg-[#F97316] border-orange-100'
                              : isSplitOrSpecial
                                ? 'bg-[#38BDF8] border-sky-100'
                                : 'bg-[#2FB37E] border-emerald-100';
                          const kindLabel = kf.isUserEdited
                            ? lang === 'tr'
                              ? 'Manuel'
                              : 'Manual'
                            : kf.isSceneCut
                              ? lang === 'tr'
                                ? 'Keskin Cut'
                                : 'Editorial Cut'
                              : lang === 'tr'
                                ? 'Yumuşak Pan'
                                : 'Smooth Pan';
                          return (
                            <button
                              key={kf.id || `kf_lane_${kfIdx}_${kf.time}`}
                              type="button"
                              onMouseDown={(e) => {
                                e.stopPropagation();
                                if (e.button === 2) return;
                                if (e.altKey && onDeleteFocalKeyframe) {
                                  e.preventDefault();
                                  onDeleteFocalKeyframe(kfIdx);
                                  return;
                                }
                                setDraggingFocalKf({
                                  index: kfIdx,
                                  startX: e.clientX,
                                  initialTime: kf.time,
                                  previewTime: kf.time,
                                  moved: false,
                                });
                              }}
                              onContextMenu={(e) => {
                                if (!onDeleteFocalKeyframe) return;
                                e.preventDefault();
                                e.stopPropagation();
                                onDeleteFocalKeyframe(kfIdx);
                              }}
                              style={{ left: `${displayTime * pxPerSec}px` }}
                              title={
                                lang === 'tr'
                                  ? `Keyframe (${displayTime.toFixed(2)}s) · ${kindLabel} · ${kf.zoom.toFixed(2)}× — Sürükle: zamanla · Alt+Tıkla/Sağ Tıkla: sil`
                                  : `Keyframe (${displayTime.toFixed(2)}s) · ${kindLabel} · ${kf.zoom.toFixed(2)}× — Drag: retime · Alt+Click/Right-click: delete`
                              }
                              className={`absolute top-1/2 -translate-y-1/2 -ml-[5px] w-2.5 h-2.5 rotate-45 border z-25 cursor-ew-resize transition-transform hover:scale-125 ${kfColor} ${
                                isNearPlayhead || draggingFocalKf?.index === kfIdx
                                  ? 'scale-125 ring-2 ring-white/80'
                                  : 'opacity-95'
                              }`}
                            />
                          );
                        })
                      )}
                    </div>
                  )}
                  </React.Fragment>
                );
              })}
            </div>

            {/* Playhead Needle */}
            <div
              ref={setNeedleEl}
              className="absolute top-0 bottom-0 left-0 w-px bg-[#E5A93C] pointer-events-none z-30 will-change-transform"
            >
              <div className="w-2.5 h-3 -ml-[5px] bg-[#E5A93C] rounded-b-sm" />
            </div>

            {/* Live AI / MCP Agent Cursor */}
            {agentCursor && agentCursor.visible && (
              <div
                aria-live="polite"
                className="absolute top-0 bottom-0 left-0 w-px bg-[#2FB37E] pointer-events-none z-30 transition-transform duration-150 ease-out will-change-transform"
                style={{
                  transform: `translateX(${Math.max(0, agentCursor.timeSec) * pxPerSec}px)`,
                }}
              >
                <div className="absolute top-0 left-1.5 px-1.5 py-0.5 bg-[#0E1F18]/95 border border-[#2FB37E]/60 rounded text-[10px] font-mono tabular-nums text-[#8FE8C0] whitespace-nowrap shadow-md">
                  {agentCursor.actor}
                  {agentCursor.label ? ` · ${agentCursor.label}` : ''}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Premiere Pro Style Bottom Zoom-Navigator Scrollbar (Left/Right Handles Zoom · Middle Drags/Pans · Double-Click Fits All) */}
      {(() => {
        const viewStartRatio = Math.max(0, Math.min(1, scrollLeftPx / Math.max(1, timelineWidth)));
        const viewSpanRatio = Math.max(0.015, Math.min(1, safeViewportW / Math.max(1, timelineWidth)));
        const clampedStart = Math.min(1 - viewSpanRatio, viewStartRatio);
        const clampedEnd = Math.min(1, clampedStart + viewSpanRatio);
        const visibleDurSec = Math.min(timelineSeconds, safeViewportW / Math.max(0.01, effectivePxPerSec));
        const isFullyFit = viewSpanRatio >= 0.985;

        const beginZoomNavDrag = (mode: 'pan' | 'left' | 'right', e: React.MouseEvent) => {
          e.preventDefault();
          e.stopPropagation();
          const trackEl = zoomNavTrackRef.current;
          if (!trackEl) return;
          const rect = trackEl.getBoundingClientRect();
          isZoomNavDraggingRef.current = true;
          zoomNavDragRef.current = {
            mode,
            startX: e.clientX,
            trackWidth: Math.max(40, rect.width),
            initStartRatio: clampedStart,
            initEndRatio: clampedEnd,
          };
          setZoomNavDragMode(mode);
        };

        return (
          <div className="h-[22px] shrink-0 border-t border-cc-border bg-cc-surface flex items-center select-none">
            {/* Left Info Cell aligned with 188px Track Header column */}
            <div className="w-[188px] shrink-0 h-full border-r border-cc-border px-2 flex items-center justify-between text-[9.5px] font-mono tabular-nums text-cc-muted">
              <span title={lang === 'tr' ? 'Görünür pencere süresi' : 'Visible timeline span'}>
                {formatRulerTick(Math.round(visibleDurSec))} / {formatRulerTick(Math.round(totalDuration))}
              </span>
              <button
                type="button"
                onClick={handleFitTimeline}
                title={
                  lang === 'tr'
                    ? 'Tüm videoyu ekrana sığdır (Shift+Z)'
                    : 'Fit entire video to screen (Shift+Z)'
                }
                className={`px-1 rounded text-[9px] transition-colors ${
                  isFullyFit
                    ? 'text-cc-accent-ink bg-cc-accent-soft'
                    : 'text-cc-muted hover:text-cc-text hover:bg-cc-subtle'
                }`}
              >
                {isFullyFit ? '100%' : lang === 'tr' ? 'Sığdır' : 'Fit'}
              </button>
            </div>

            {/* Right Interactive Zoom & Pan Navigator Track */}
            <div
              ref={zoomNavTrackRef}
              onMouseDown={(e) => {
                if (e.target !== e.currentTarget) return;
                const rect = e.currentTarget.getBoundingClientRect();
                const clickRatio = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
                const targetStart = Math.max(0, Math.min(1 - viewSpanRatio, clickRatio - viewSpanRatio / 2));
                const el = scrollContainerRef.current;
                if (el) {
                  const nextLeft = Math.round(targetStart * timelineWidth);
                  el.scrollLeft = nextLeft;
                  setScrollLeftPx(nextLeft);
                }
              }}
              onDoubleClick={handleFitTimeline}
              title={
                lang === 'tr'
                  ? 'Ortadan sürükleyerek kaydır · Sol/sağ uçlardan çekerek yakınlaştır/uzaklaştır · Çift tıkla tüm videoyu sığdır'
                  : 'Drag center to pan · Drag left/right handles to zoom · Double-click to fit entire timeline'
              }
              className="flex-1 h-full relative mx-2 my-0.5 cursor-pointer flex items-center"
            >
              {/* Background Track Rail + Subtle Minimap of Clips & Playhead */}
              <div className="absolute inset-x-0 top-[4px] bottom-[4px] rounded-full bg-cc-subtle/80 border border-cc-border/80 overflow-hidden pointer-events-none">
                {clips.slice(0, 120).map((c) => {
                  const leftPct = (c.startTime / Math.max(1, timelineSeconds)) * 100;
                  const widthPct = Math.max(0.35, (c.duration / Math.max(1, timelineSeconds)) * 100);
                  const barCls =
                    c.type === 'audio'
                      ? 'bg-emerald-500/35 bottom-0.5 h-[3px]'
                      : c.trackId === 'V2'
                        ? 'bg-amber-400/45 top-0.5 h-[3px]'
                        : 'bg-sky-400/45 top-1 h-[4px]';
                  return (
                    <div
                      key={`mini_${c.id}`}
                      style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                      className={`absolute rounded-xs ${barCls}`}
                    />
                  );
                })}
                {/* Playhead position indicator on minimap */}
                <div
                  ref={setMiniNeedleEl}
                  className="absolute top-0 bottom-0 w-[1.5px] bg-[#E5A93C] z-10"
                />
              </div>

              {/* Draggable Viewport Thumb with Premiere-Style Left & Right Circular Zoom Handles */}
              <div
                style={{
                  left: `${clampedStart * 100}%`,
                  width: `${Math.max(1.5, viewSpanRatio * 100)}%`,
                  minWidth: '28px',
                }}
                onMouseDown={(e) => beginZoomNavDrag('pan', e)}
                className={`absolute top-[2px] bottom-[2px] rounded-full border transition-colors flex items-center justify-between ${
                  zoomNavDragMode === 'pan'
                    ? 'bg-cc-accent/35 border-[#00CAE0] cursor-grabbing shadow-xs'
                    : 'bg-cc-strong/55 hover:bg-cc-strong/75 border-cc-muted/60 hover:border-[#00CAE0]/80 cursor-grab'
                }`}
              >
                {/* Left Zoom Resize Grip (Premiere Circle Handle) */}
                <div
                  onMouseDown={(e) => beginZoomNavDrag('left', e)}
                  title={
                    lang === 'tr'
                      ? 'Sola/sağa çekerek yakınlaştır veya uzaklaştır'
                      : 'Drag handle left/right to zoom timeline'
                  }
                  className={`w-3 h-3 -ml-0.5 rounded-full border flex items-center justify-center cursor-ew-resize shrink-0 transition-transform hover:scale-115 ${
                    zoomNavDragMode === 'left'
                      ? 'bg-[#00CAE0] border-white scale-115'
                      : 'bg-cc-surface border-cc-muted hover:border-[#00CAE0]'
                  }`}
                >
                  <div className="w-[2px] h-1.5 rounded-full bg-cc-muted/80" />
                </div>

                {/* Center Subtle Grip Lines */}
                <div className="flex items-center gap-[2px] opacity-60 pointer-events-none overflow-hidden px-1">
                  <span className="w-[2px] h-2 rounded-full bg-cc-text/50" />
                  <span className="w-[2px] h-2 rounded-full bg-cc-text/50" />
                  <span className="w-[2px] h-2 rounded-full bg-cc-text/50" />
                </div>

                {/* Right Zoom Resize Grip (Premiere Circle Handle) */}
                <div
                  onMouseDown={(e) => beginZoomNavDrag('right', e)}
                  title={
                    lang === 'tr'
                      ? 'Sağa/sola çekerek videoyu sığdır veya yakınlaştır'
                      : 'Drag handle right/left to fit or zoom timeline'
                  }
                  className={`w-3 h-3 -mr-0.5 rounded-full border flex items-center justify-center cursor-ew-resize shrink-0 transition-transform hover:scale-115 ${
                    zoomNavDragMode === 'right'
                      ? 'bg-[#00CAE0] border-white scale-115'
                      : 'bg-cc-surface border-cc-muted hover:border-[#00CAE0]'
                  }`}
                >
                  <div className="w-[2px] h-1.5 rounded-full bg-cc-muted/80" />
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Dynamic Viewport-Safe Right-Click Context Menu */}
      {contextMenu &&
        (() => {
          const menuWidth = 248;
          const estHeight = contextMenu.kind === 'clip' ? 370 : 250;
          const left = Math.max(8, Math.min(window.innerWidth - menuWidth - 10, contextMenu.x));
          const top = Math.max(8, Math.min(window.innerHeight - estHeight - 10, contextMenu.y));

          const runAndClose = (fn: () => void) => {
            fn();
            setContextMenu(null);
          };

          const itemCls =
            'w-full px-2.5 py-1.5 text-left text-[11px] text-cc-secondary hover:bg-cc-subtle hover:text-cc-text rounded flex items-center justify-between gap-2 transition-colors';
          const dangerCls =
            'w-full px-2.5 py-1.5 text-left text-[11px] text-rose-700 dark:text-rose-300 hover:bg-[#3A161A] hover:text-cc-text rounded flex items-center justify-between gap-2 transition-colors';

          if (contextMenu.kind === 'transition') {
            const clip = clips.find((c) => c.id === contextMenu.clipId);
            if (!clip) return null;
            const currentTr =
              contextMenu.edge === 'in' ? clip.transitionIn : clip.transitionOut;
            if (currentTr === 'none') return null;
            const curDur = clip.transitionDuration ?? 0.55;
            const quickSwapIds: TransitionType[] = [
              'cross_dissolve',
              'whip_pan',
              'dip_white',
              'dip_black',
              'zoom_in',
              'glitch_cut',
            ];

            return (
              <div
                style={{ left: `${left}px`, top: `${top}px`, width: `${menuWidth}px` }}
                onClick={(e) => e.stopPropagation()}
                onContextMenu={(e) => e.preventDefault()}
                className="fixed z-[70] bg-cc-surface border border-cc-strong rounded-lg shadow-2xl p-1.5 space-y-0.5 text-cc-text"
              >
                <div className="px-2 py-1 border-b border-cc-border flex items-center justify-between gap-2 mb-1">
                  <span className="text-[11px] font-semibold truncate">
                    {getTransitionLabel(currentTr, lang)}
                  </span>
                  <span className="text-[9px] font-mono uppercase px-1.5 py-0.5 rounded bg-cc-accent-soft text-cc-accent-ink shrink-0">
                    {contextMenu.edge.toUpperCase()} · {curDur.toFixed(2)}s
                  </span>
                </div>

                <button
                  type="button"
                  onClick={() =>
                    runAndClose(() => onOpenTransitionPanelForClip?.(clip.id))
                  }
                  className={itemCls}
                >
                  <span className="flex items-center gap-2">
                    <SlidersHorizontal className="w-3.5 h-3.5 text-cc-accent-ink" />
                    {lang === 'tr' ? 'Geçiş Ayarlarını Aç' : 'Open Transition Settings'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    runAndClose(() => {
                      const nextEdge = contextMenu.edge === 'in' ? 'out' : 'in';
                      const patch: Partial<TimelineClip> =
                        nextEdge === 'in'
                          ? { transitionIn: currentTr, transitionOut: 'none' }
                          : { transitionOut: currentTr, transitionIn: 'none' };
                      onUpdateClip(clip.id, patch, true);
                      setSelectedTransition({ clipId: clip.id, edge: nextEdge });
                    })
                  }
                  className={itemCls}
                >
                  <span className="flex items-center gap-2">
                    <RotateCcw className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                    {contextMenu.edge === 'in'
                      ? lang === 'tr'
                        ? 'Çıkışa Taşı (OUT)'
                        : 'Move to Clip End (OUT)'
                      : lang === 'tr'
                        ? 'Girişe Taşı (IN)'
                        : 'Move to Clip Start (IN)'}
                  </span>
                </button>

                <div className="px-2 pt-1 pb-0.5 text-[9px] font-mono uppercase tracking-wider text-cc-muted">
                  {lang === 'tr' ? 'Hızlı Süre' : 'Quick Duration'}
                </div>
                <div className="grid grid-cols-4 gap-1 px-1.5 pb-1">
                  {[0.25, 0.4, 0.6, 1.0].map((sec) => (
                    <button
                      key={sec}
                      type="button"
                      onClick={() =>
                        runAndClose(() =>
                          onUpdateClip(clip.id, { transitionDuration: sec }, true)
                        )
                      }
                      className={`py-1 rounded text-[10px] font-mono tabular-nums border transition-colors ${
                        Math.abs(curDur - sec) < 0.03
                          ? 'bg-cc-accent-soft border-[#00CAE0] text-cc-accent-ink font-semibold'
                          : 'bg-cc-subtle border-cc-border text-cc-secondary hover:text-cc-text'
                      }`}
                    >
                      {sec}s
                    </button>
                  ))}
                </div>

                <div className="px-2 pt-1 pb-0.5 text-[9px] font-mono uppercase tracking-wider text-cc-muted">
                  {lang === 'tr' ? 'Geçişi Değiştir' : 'Swap Transition'}
                </div>
                <div className="grid grid-cols-2 gap-1 px-1.5 pb-1">
                  {quickSwapIds.map((trId) => {
                    const catalogItem = TRANSITIONS_CATALOG.find((tItem) => tItem.id === trId);
                    if (!catalogItem) return null;
                    return (
                      <button
                        key={trId}
                        type="button"
                        onClick={() =>
                          runAndClose(() =>
                            onUpdateClip(
                              clip.id,
                              contextMenu.edge === 'in'
                                ? { transitionIn: trId }
                                : { transitionOut: trId },
                              true
                            )
                          )
                        }
                        className={`px-1.5 py-1 rounded text-[10px] truncate border text-left transition-colors ${
                          currentTr === trId
                            ? 'bg-cc-accent-soft border-[#00CAE0] text-cc-accent-ink font-semibold'
                            : 'bg-cc-subtle border-cc-border text-cc-secondary hover:text-cc-text'
                        }`}
                      >
                        {lang === 'tr' ? catalogItem.labelTr : catalogItem.labelEn}
                      </button>
                    );
                  })}
                </div>

                <div className="h-px bg-cc-subtle my-1" />

                <button
                  type="button"
                  onClick={() =>
                    runAndClose(() => {
                      onClearClipTransition?.(clip.id, contextMenu.edge);
                      setSelectedTransition(null);
                    })
                  }
                  className={dangerCls}
                >
                  <span className="flex items-center gap-2">
                    <Trash2 className="w-3.5 h-3.5" />
                    {lang === 'tr' ? 'Bu Geçişi Sil' : 'Delete Transition'}
                  </span>
                  <span className="text-[9px] font-mono opacity-70">Del</span>
                </button>
              </div>
            );
          }

          if (contextMenu.kind === 'clip') {
            const clip = clips.find((c) => c.id === contextMenu.clipId);
            if (!clip) return null;
            const isVideoLike = clip.type === 'video' || clip.type === 'image';
            const isAudio = clip.type === 'audio';
            const isTextOrSolid = clip.type === 'text' || clip.type === 'solid';
            const canSplitHere =
              contextMenu.timeSec > clip.startTime + 0.15 &&
              contextMenu.timeSec < clip.startTime + clip.duration - 0.15;

            return (
              <div
                style={{ left: `${left}px`, top: `${top}px`, width: `${menuWidth}px` }}
                onClick={(e) => e.stopPropagation()}
                onContextMenu={(e) => e.preventDefault()}
                className="fixed z-[70] bg-cc-surface border border-cc-strong rounded-lg shadow-2xl p-1.5 space-y-0.5 text-cc-text"
              >
                <div className="px-2 py-1 border-b border-cc-border flex items-center justify-between gap-2 mb-1">
                  <span className="text-[11px] font-semibold truncate">{clip.name}</span>
                  <span className="text-[9px] font-mono uppercase px-1.5 py-0.5 rounded bg-cc-subtle text-amber-600 dark:text-amber-400 shrink-0">
                    {clip.type}
                    {clip.linkGroupId ? ' · A/V' : ''}
                  </span>
                </div>

                {isVideoLike && onApplyVisualFilterPresetToClip && (
                  <div className="px-2 py-1.5 border-b border-cc-border mb-1 space-y-1">
                    <div className="text-[9.5px] font-semibold text-cc-muted">
                      {lang === 'tr' ? 'Anlık Hazır Filtre' : 'Instant Preset Filter'}
                    </div>
                    <div className="grid grid-cols-2 gap-1">
                      {VISUAL_FILTER_PRESETS.slice(0, 6).map((preset) => {
                        const isActive = matchVisualFilterPreset(clip.color) === preset.id;
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            onClick={() =>
                              runAndClose(() =>
                                onApplyVisualFilterPresetToClip(clip.id, preset.id)
                              )
                            }
                            className={`cc-hover-lift flex items-center gap-1.5 px-1.5 py-1 rounded border text-[10px] font-medium truncate ${
                              isActive
                                ? 'border-cc-accent bg-cc-accent-soft text-cc-accent-ink'
                                : 'border-cc-border bg-cc-subtle text-cc-secondary hover:text-cc-text'
                            }`}
                          >
                            <span
                              style={{ background: preset.swatch }}
                              className="w-2.5 h-2.5 rounded-full border border-white/60 shrink-0"
                            />
                            <span className="truncate">
                              {lang === 'tr' ? preset.labelTr : preset.labelEn}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {canSplitHere && (
                  <button
                    type="button"
                    onClick={() => runAndClose(() => onSplitClipAtTime(clip.id, contextMenu.timeSec))}
                    className={itemCls}
                  >
                    <span className="flex items-center gap-2">
                      <Scissors className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                      {lang === 'tr' ? 'Tıklanan Yerden Böl' : 'Split at Cursor'}
                    </span>
                    <span className="text-[9px] font-mono text-cc-muted">
                      {contextMenu.timeSec.toFixed(1)}s
                    </span>
                  </button>
                )}

                {(clip.type === 'video' || clip.type === 'audio') && (
                  <button
                    type="button"
                    onClick={() => runAndClose(() => onToggleLinkClip(clip.id))}
                    className={itemCls}
                  >
                    <span className="flex items-center gap-2">
                      {clip.linkGroupId ? (
                        <Unlink2 className="w-3.5 h-3.5 text-amber-700 dark:text-amber-300" />
                      ) : (
                        <Link2 className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-300" />
                      )}
                      {clip.linkGroupId
                        ? lang === 'tr'
                          ? 'Ses & Görüntü Kilidini Çöz (Ayır)'
                          : 'Unlink Audio & Video'
                        : lang === 'tr'
                          ? 'Ses & Görüntüyü Bağla'
                          : 'Link Audio & Video'}
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => runAndClose(() => onOpenClipInspector(clip.id))}
                  className={itemCls}
                >
                  <span className="flex items-center gap-2">
                    <SlidersHorizontal className="w-3.5 h-3.5 text-cc-accent-ink" />
                    {lang === 'tr' ? 'Denetçide Düzenle' : 'Edit in Inspector'}
                  </span>
                </button>

                {(clip.transitionIn !== 'none' || clip.transitionOut !== 'none') && (
                  <button
                    type="button"
                    onClick={() => runAndClose(() => onClearClipTransition?.(clip.id, 'both'))}
                    className={itemCls}
                  >
                    <span className="flex items-center gap-2 text-amber-600 dark:text-amber-400">
                      <X className="w-3.5 h-3.5" />
                      {lang === 'tr' ? 'Geçiş Efektlerini Kaldır' : 'Remove Transitions'}
                    </span>
                  </button>
                )}

                {clip.videoEffect && clip.videoEffect !== 'none' && (
                  <button
                    type="button"
                    onClick={() => runAndClose(() => onClearClipEffect?.(clip.id))}
                    className={itemCls}
                  >
                    <span className="flex items-center gap-2 text-purple-600 dark:text-purple-300">
                      <X className="w-3.5 h-3.5" />
                      {lang === 'tr' ? 'Video Efektini Kaldır' : 'Remove Video Effect'}
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => runAndClose(onDuplicateSelectedClip)}
                  className={itemCls}
                >
                  <span className="flex items-center gap-2">
                    <CopyPlus className="w-3.5 h-3.5 text-cc-muted" />
                    {lang === 'tr' ? 'Klibi Çoğalt' : 'Duplicate Clip'}
                  </span>
                  <span className="text-[9px] font-mono text-cc-muted">Ctrl+D</span>
                </button>

                <div className="h-px bg-cc-subtle my-1" />

                {isVideoLike && (
                  <>
                    <button
                      type="button"
                      onClick={() => runAndClose(onToggleFreezeFrame)}
                      className={itemCls}
                    >
                      <span className="flex items-center gap-2">
                        <Snowflake className="w-3.5 h-3.5 text-sky-700 dark:text-sky-300" />
                        {clip.frozenAt != null
                          ? lang === 'tr'
                            ? 'Kare Dondurmayı Kaldır'
                            : 'Unfreeze Frame'
                          : lang === 'tr'
                            ? 'Kare Dondur (Freeze)'
                            : 'Freeze Frame'}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        runAndClose(() =>
                          onUpdateClip(clip.id, { reversed: !clip.reversed }, true)
                        )
                      }
                      className={itemCls}
                    >
                      <span className="flex items-center gap-2">
                        <RotateCcw className="w-3.5 h-3.5 text-[#C084FC]" />
                        {clip.reversed
                          ? lang === 'tr'
                            ? 'Normal Oynat'
                            : 'Normal Playback'
                          : lang === 'tr'
                            ? 'Ters Çevir (Reverse)'
                            : 'Reverse Clip'}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        runAndClose(() =>
                          onUpdateClip(
                            clip.id,
                            {
                              transitionIn:
                                clip.transitionIn === 'cross_dissolve' ? 'none' : 'cross_dissolve',
                              transitionDuration: 0.6,
                            },
                            true
                          )
                        )
                      }
                      className={itemCls}
                    >
                      <span className="flex items-center gap-2">
                        <Sparkles className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                        {clip.transitionIn === 'cross_dissolve'
                          ? lang === 'tr'
                            ? 'Giriş Geçişini Kaldır'
                            : 'Remove In Transition'
                          : lang === 'tr'
                            ? 'Geçiş Ekle (Cross Dissolve)'
                            : 'Add Cross Dissolve'}
                      </span>
                    </button>
                  </>
                )}

                {isAudio && (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        runAndClose(() =>
                          onUpdateClip(clip.id, { audioMuted: !clip.audioMuted }, true)
                        )
                      }
                      className={itemCls}
                    >
                      <span className="flex items-center gap-2">
                        {clip.audioMuted ? (
                          <Volume2 className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-300" />
                        ) : (
                          <VolumeX className="w-3.5 h-3.5 text-rose-700 dark:text-rose-300" />
                        )}
                        {clip.audioMuted
                          ? lang === 'tr'
                            ? 'Klip Sesini Aç'
                            : 'Unmute Clip Audio'
                          : lang === 'tr'
                            ? 'Klip Sesini Kapat'
                            : 'Mute Clip Audio'}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        runAndClose(() =>
                          onUpdateClip(
                            clip.id,
                            {
                              audioFadeIn: (clip.audioFadeIn ?? 0) > 0 ? 0 : 0.6,
                              audioFadeOut: (clip.audioFadeOut ?? 0) > 0 ? 0 : 0.6,
                            },
                            true
                          )
                        )
                      }
                      className={itemCls}
                    >
                      <span className="flex items-center gap-2">
                        <Volume1 className="w-3.5 h-3.5 text-[#2FB37E]" />
                        {(clip.audioFadeIn ?? 0) > 0
                          ? lang === 'tr'
                            ? 'Ses Fade Kaldır'
                            : 'Remove Audio Fade'
                          : lang === 'tr'
                            ? 'Ses Fade In/Out Ekle (0.6s)'
                            : 'Add Audio Fade In/Out (0.6s)'}
                      </span>
                    </button>
                  </>
                )}

                {isTextOrSolid && (
                  <button
                    type="button"
                    onClick={() =>
                      runAndClose(() => onUpdateClip(clip.id, { duration: 5 }, true))
                    }
                    className={itemCls}
                  >
                    <span className="flex items-center gap-2">
                      <Sparkles className="w-3.5 h-3.5 text-[#C084FC]" />
                      {lang === 'tr' ? 'Süreyi 5 sn Yap' : 'Set Duration to 5s'}
                    </span>
                  </button>
                )}

                <div className="h-px bg-cc-subtle my-1" />

                <button
                  type="button"
                  onClick={() => runAndClose(() => onAddTextLayerAtTime(contextMenu.timeSec))}
                  className={itemCls}
                >
                  <span className="flex items-center gap-2">
                    <Type className="w-3.5 h-3.5 text-[#C084FC]" />
                    {lang === 'tr' ? 'Üstüne Metin (Text) Ekle' : 'Add Text Above'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => runAndClose(() => onAddSolidLayerAtTime(contextMenu.timeSec))}
                  className={itemCls}
                >
                  <span className="flex items-center gap-2">
                    <Palette className="w-3.5 h-3.5 text-[#F59E0B]" />
                    {lang === 'tr' ? 'Üstüne Solid Katman Ekle' : 'Add Solid Layer Above'}
                  </span>
                </button>

                <div className="h-px bg-cc-subtle my-1" />

                <button
                  type="button"
                  onClick={() => runAndClose(() => onDeleteSelectedClip(true))}
                  className={dangerCls}
                >
                  <span className="flex items-center gap-2">
                    <Trash2 className="w-3.5 h-3.5" />
                    {lang === 'tr' ? 'Boşluksuz Sil (Ripple)' : 'Ripple Delete'}
                  </span>
                  <span className="text-[9px] font-mono opacity-70">Shift+Del</span>
                </button>
                <button
                  type="button"
                  onClick={() => runAndClose(() => onDeleteSelectedClip(false))}
                  className={dangerCls}
                >
                  <span className="flex items-center gap-2">
                    <X className="w-3.5 h-3.5" />
                    {lang === 'tr' ? 'Klibi Sil' : 'Delete Clip'}
                  </span>
                  <span className="text-[9px] font-mono opacity-70">Del</span>
                </button>
              </div>
            );
          }

          if (contextMenu.kind === 'caption-word') {
            const list = contextMenu.lane === 'caption' ? captions : translatedCaptions;
            const word = list.find((w) => w.id === contextMenu.wordId);
            if (!word) return null;
            return (
              <div
                style={{ left: `${left}px`, top: `${top}px`, width: `${menuWidth}px` }}
                onClick={(e) => e.stopPropagation()}
                onContextMenu={(e) => e.preventDefault()}
                className="fixed z-[70] bg-cc-surface border border-cc-strong rounded-lg shadow-2xl p-1.5 space-y-0.5 text-cc-text"
              >
                <div className="px-2 py-1 border-b border-cc-border flex items-center justify-between gap-2 mb-1">
                  <span className="text-[11px] font-semibold truncate">“{word.text}”</span>
                  <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-cc-subtle text-amber-600 dark:text-amber-400 shrink-0">
                    {contextMenu.lane === 'caption' ? 'T1' : 'T2'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => runAndClose(() => onSeek(word.startTime))}
                  className={itemCls}
                >
                  <span className="flex items-center gap-2">
                    <Play className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                    {lang === 'tr' ? 'Kelime Başlangıcına Git' : 'Seek to Word'}
                  </span>
                  <span className="text-[9px] font-mono tabular-nums whitespace-nowrap text-cc-muted shrink-0">
                    {formatWordTimestamp(word.startTime)}
                  </span>
                </button>
                {contextMenu.lane === 'caption' && (
                  <>
                    <button
                      type="button"
                      onClick={() => runAndClose(() => onToggleCaptionCut(word.id))}
                      className={itemCls}
                    >
                      <span className="flex items-center gap-2">
                        <Scissors className="w-3.5 h-3.5 text-[#F59E0B]" />
                        {word.cut
                          ? lang === 'tr'
                            ? 'Kesilen Kelimeyi Geri Al'
                            : 'Restore Cut Word'
                          : lang === 'tr'
                            ? 'Videodan Bu Kelimeyi Kes'
                            : 'Cut Word from Video'}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => runAndClose(() => onToggleCaptionCensor(word.id))}
                      className={itemCls}
                    >
                      <span className="flex items-center gap-2">
                        <ShieldAlert className="w-3.5 h-3.5 text-rose-700 dark:text-rose-300" />
                        {word.censored
                          ? lang === 'tr'
                            ? 'Bip Sansürünü Kaldır'
                            : 'Remove Bleep Censor'
                          : lang === 'tr'
                            ? 'Bip Sansürü Ekle'
                            : 'Bleep Censor Word'}
                      </span>
                    </button>
                  </>
                )}
                <div className="h-px bg-cc-subtle my-1" />
                <button
                  type="button"
                  onClick={() =>
                    runAndClose(() =>
                      contextMenu.lane === 'caption'
                        ? onDeleteCaptionWord(word.id)
                        : onDeleteTranslatedWord(word.id)
                    )
                  }
                  className={dangerCls}
                >
                  <span className="flex items-center gap-2">
                    <Trash2 className="w-3.5 h-3.5" />
                    {lang === 'tr' ? 'Bu Bloğu Sil' : 'Delete Word Block'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    runAndClose(() =>
                      contextMenu.lane === 'caption'
                        ? onClearCaptions()
                        : onClearTranslatedCaptions()
                    )
                  }
                  className={dangerCls}
                >
                  <span className="flex items-center gap-2">
                    <X className="w-3.5 h-3.5" />
                    {contextMenu.lane === 'caption'
                      ? lang === 'tr'
                        ? 'Tüm Transkripti Temizle'
                        : 'Clear All Transcript'
                      : lang === 'tr'
                        ? 'Tüm Çeviriyi Temizle'
                        : 'Clear All Translation'}
                  </span>
                </button>
              </div>
            );
          }

          if (contextMenu.kind === 'track-header') {
            const tr = tracks.find((tItem) => tItem.id === contextMenu.trackId);
            if (!tr) return null;
            return (
              <div
                style={{ left: `${left}px`, top: `${top}px`, width: `${menuWidth}px` }}
                onClick={(e) => e.stopPropagation()}
                onContextMenu={(e) => e.preventDefault()}
                className="fixed z-[70] bg-cc-surface border border-cc-strong rounded-lg shadow-2xl p-1.5 space-y-0.5 text-cc-text"
              >
                <div className="px-2 py-1 border-b border-cc-border flex items-center justify-between gap-2 mb-1">
                  <span className="text-[11px] font-semibold truncate">
                    {tr.id} · {tr.name}
                  </span>
                  <span className="text-[9px] font-mono uppercase px-1.5 py-0.5 rounded bg-cc-subtle text-cc-accent-ink">
                    {tr.type}
                  </span>
                </div>
                {tr.type !== 'audio' && (
                  <button
                    type="button"
                    onClick={() => runAndClose(() => onUpdateTrack(tr.id, { hidden: !tr.hidden }))}
                    className={itemCls}
                  >
                    <span className="flex items-center gap-2">
                      {tr.hidden ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                      {tr.hidden
                        ? lang === 'tr'
                          ? 'Katmanı Göster'
                          : 'Show Layer'
                        : lang === 'tr'
                          ? 'Katmanı Gizle'
                          : 'Hide Layer'}
                    </span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => runAndClose(() => onToggleTrackMute(tr.id))}
                  className={itemCls}
                >
                  <span className="flex items-center gap-2">
                    {tr.muted ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
                    {tr.muted
                      ? lang === 'tr'
                        ? 'Katman Sesini Aç'
                        : 'Unmute Track'
                      : lang === 'tr'
                        ? 'Katmanı Sessize Al'
                        : 'Mute Track'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => runAndClose(() => onToggleTrackLock(tr.id))}
                  className={itemCls}
                >
                  <span className="flex items-center gap-2">
                    {tr.locked ? <Unlock className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" /> : <Lock className="w-3.5 h-3.5" />}
                    {tr.locked
                      ? lang === 'tr'
                        ? 'Katman Kilidini Aç'
                        : 'Unlock Track'
                      : lang === 'tr'
                        ? 'Katmanı Kilitle'
                        : 'Lock Track'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    runAndClose(() =>
                      setTrackHeights((prev) => {
                        const next = { ...prev };
                        delete next[tr.id];
                        return next;
                      })
                    )
                  }
                  className={itemCls}
                >
                  <span className="flex items-center gap-2">
                    <RotateCcw className="w-3.5 h-3.5 text-cc-muted" />
                    {lang === 'tr' ? 'Katman Yüksekliğini Sıfırla' : 'Reset Track Height'}
                  </span>
                </button>
                <div className="h-px bg-cc-subtle my-1" />
                <button
                  type="button"
                  onClick={() => runAndClose(() => onAddTrack('video'))}
                  className={itemCls}
                >
                  <span className="flex items-center gap-2">
                    <Plus className="w-3.5 h-3.5 text-cc-accent-ink" />
                    {lang === 'tr' ? 'Yeni Video Katmanı (+V)' : 'Add Video Layer (+V)'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => runAndClose(() => onAddTrack('audio'))}
                  className={itemCls}
                >
                  <span className="flex items-center gap-2">
                    <Plus className="w-3.5 h-3.5 text-[#2FB37E]" />
                    {lang === 'tr' ? 'Yeni Ses Katmanı (+A)' : 'Add Audio Layer (+A)'}
                  </span>
                </button>
              </div>
            );
          }

          if (contextMenu.kind === 'ruler') {
            return (
              <div
                style={{ left: `${left}px`, top: `${top}px`, width: `${menuWidth}px` }}
                onClick={(e) => e.stopPropagation()}
                onContextMenu={(e) => e.preventDefault()}
                className="fixed z-[70] bg-cc-surface border border-cc-strong rounded-lg shadow-2xl p-1.5 space-y-0.5 text-cc-text"
              >
                <div className="px-2 py-1 border-b border-cc-border flex items-center justify-between gap-2 mb-1">
                  <span className="text-[11px] font-semibold">
                    {lang === 'tr' ? 'Zaman Cetveli' : 'Time Ruler'}
                  </span>
                  <span className="text-[9px] font-mono text-amber-600 dark:text-amber-400">
                    {formatTimecode(contextMenu.timeSec, 30)}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => runAndClose(() => onAddMarkerAtTime(contextMenu.timeSec))}
                  className={itemCls}
                >
                  <span className="flex items-center gap-2">
                    <Bookmark className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                    {lang === 'tr' ? 'Buraya İşaretçi Ekle' : 'Add Marker Here'}
                  </span>
                  <span className="text-[9px] font-mono text-cc-muted">M</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    runAndClose(() => {
                      onSeek(contextMenu.timeSec);
                      onSetInPoint();
                    })
                  }
                  className={itemCls}
                >
                  <span className="flex items-center gap-2">
                    <span className="font-mono text-[10px] text-cc-accent-ink w-3.5">[I</span>
                    {lang === 'tr' ? 'Giriş Noktası İşaretle (In)' : 'Set In Point'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    runAndClose(() => {
                      onSeek(contextMenu.timeSec);
                      onSetOutPoint();
                    })
                  }
                  className={itemCls}
                >
                  <span className="flex items-center gap-2">
                    <span className="font-mono text-[10px] text-cc-accent-ink w-3.5">O]</span>
                    {lang === 'tr' ? 'Çıkış Noktası İşaretle (Out)' : 'Set Out Point'}
                  </span>
                </button>
                {hasInOut && (
                  <button
                    type="button"
                    onClick={() => runAndClose(onClearInOut)}
                    className={dangerCls}
                  >
                    <span className="flex items-center gap-2">
                      <X className="w-3.5 h-3.5" />
                      {lang === 'tr' ? 'In / Out Aralığını Temizle' : 'Clear In / Out'}
                    </span>
                  </button>
                )}
                <div className="h-px bg-cc-subtle my-1" />
                <button
                  type="button"
                  onClick={() => runAndClose(() => onAddTextLayerAtTime(contextMenu.timeSec))}
                  className={itemCls}
                >
                  <span className="flex items-center gap-2">
                    <Type className="w-3.5 h-3.5 text-[#C084FC]" />
                    {lang === 'tr' ? 'Buraya Metin Ekle' : 'Add Text Here'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => runAndClose(() => onAddSolidLayerAtTime(contextMenu.timeSec))}
                  className={itemCls}
                >
                  <span className="flex items-center gap-2">
                    <Palette className="w-3.5 h-3.5 text-[#F59E0B]" />
                    {lang === 'tr' ? 'Buraya Solid Ekle' : 'Add Solid Here'}
                  </span>
                </button>
              </div>
            );
          }

          // Default: empty-lane context menu
          return (
            <div
              style={{ left: `${left}px`, top: `${top}px`, width: `${menuWidth}px` }}
              onClick={(e) => e.stopPropagation()}
              onContextMenu={(e) => e.preventDefault()}
              className="fixed z-[70] bg-cc-surface border border-cc-strong rounded-lg shadow-2xl p-1.5 space-y-0.5 text-cc-text"
            >
              <div className="px-2 py-1 border-b border-cc-border flex items-center justify-between gap-2 mb-1">
                <span className="text-[11px] font-semibold">
                  {contextMenu.trackId} · {lang === 'tr' ? 'Hızlı Ekle' : 'Quick Insert'}
                </span>
                <span className="text-[9px] font-mono text-amber-600 dark:text-amber-400">
                  {formatTimecode(contextMenu.timeSec, 30)}
                </span>
              </div>
              <button
                type="button"
                onClick={() => runAndClose(() => onAddTextLayerAtTime(contextMenu.timeSec))}
                className={itemCls}
              >
                <span className="flex items-center gap-2">
                  <Type className="w-3.5 h-3.5 text-[#C084FC]" />
                  {lang === 'tr' ? 'Metin Katmanı Ekle (Text)' : 'Add Text Layer'}
                </span>
              </button>
              <button
                type="button"
                onClick={() => runAndClose(() => onAddSolidLayerAtTime(contextMenu.timeSec))}
                className={itemCls}
              >
                <span className="flex items-center gap-2">
                  <Palette className="w-3.5 h-3.5 text-[#F59E0B]" />
                  {lang === 'tr' ? 'Düz Renk / Solid Ekle' : 'Add Solid Layer'}
                </span>
              </button>
              <button
                type="button"
                onClick={() => runAndClose(() => onAddMarkerAtTime(contextMenu.timeSec))}
                className={itemCls}
              >
                <span className="flex items-center gap-2">
                  <Bookmark className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                  {lang === 'tr' ? 'Buraya İşaretçi Ekle' : 'Add Marker Here'}
                </span>
                <span className="text-[9px] font-mono text-cc-muted">M</span>
              </button>
              <button
                type="button"
                onClick={() => runAndClose(() => onSeek(contextMenu.timeSec))}
                className={itemCls}
              >
                <span className="flex items-center gap-2">
                  <Play className="w-3.5 h-3.5 text-cc-accent-ink" />
                  {lang === 'tr' ? 'Oynatma Çubuğunu Buraya Al' : 'Move Playhead Here'}
                </span>
              </button>
              <div className="h-px bg-cc-subtle my-1" />
              <button
                type="button"
                onClick={() => runAndClose(onCloseGaps)}
                className={itemCls}
              >
                <span className="flex items-center gap-2">
                  <Merge className="w-3.5 h-3.5 text-cc-muted" />
                  {lang === 'tr' ? 'Boşlukları Kapat' : 'Close Gaps'}
                </span>
              </button>
              <button
                type="button"
                onClick={() => runAndClose(() => onAddTrack('video'))}
                className={itemCls}
              >
                <span className="flex items-center gap-2">
                  <Plus className="w-3.5 h-3.5 text-cc-accent-ink" />
                  {lang === 'tr' ? 'Video Katmanı Ekle (+V)' : 'Add Video Layer (+V)'}
                </span>
              </button>
              <button
                type="button"
                onClick={() => runAndClose(() => onAddTrack('audio'))}
                className={itemCls}
              >
                <span className="flex items-center gap-2">
                  <Plus className="w-3.5 h-3.5 text-[#2FB37E]" />
                  {lang === 'tr' ? 'Ses Katmanı Ekle (+A)' : 'Add Audio Layer (+A)'}
                </span>
              </button>
            </div>
          );
        })()}
    </section>
  );
};
