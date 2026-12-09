import React, { useMemo } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Diamond,
  Plus,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  AspectRatio,
  CameraTrackKeyframe,
  CropFrame,
  KeyframeInterpolation,
  Language,
  ScoreboardCorner,
  VerticalLayoutPreset,
} from '../types/studio';
import {
  deleteCameraKeyframeAt,
  evaluateCropFocalAtTime,
  upsertCameraKeyframe,
} from '../engine/faceTrackingEngine';
import { formatTimecode } from '../engine/harfiyenEngine';

interface LayoutOption {
  id: VerticalLayoutPreset;
  tr: string;
  en: string;
  hintTr: string;
  hintEn: string;
}

const VERTICAL_LAYOUT_OPTIONS: LayoutOption[] = [
  {
    id: 'auto_speaker',
    tr: 'Tekli Takip',
    en: 'Single Track',
    hintTr: 'Aktif konuşmacıyı veya yüzü kadraj merkezinde yumuşakça takip eder.',
    hintEn: 'Smoothly centers and follows the active speaker or tracked face.',
  },
  {
    id: 'split_2up',
    tr: 'İkili Bölünmüş',
    en: '2-Up Split',
    hintTr: 'Ayrı köşelerdeki 2 kişiyi üst ve alt panellere bölerek ikisini de net gösterir.',
    hintEn: 'Splits two far-apart subjects into independent top and bottom portrait panes.',
  },
  {
    id: 'blurred_fill',
    tr: 'Bulanık Geniş',
    en: 'Blurred Wide',
    hintTr: 'Tüm yatay sahneyi kırpmadan korur, alt-üst boşluğu bulanık arka planla doldurur.',
    hintEn: 'Preserves full wide framing over a Gaussian-blurred ambient mirror backdrop.',
  },
  {
    id: 'wide_zoom_out',
    tr: 'Geniş Zoom-Out',
    en: 'Wide Zoom-Out',
    hintTr: 'Kadraja sığmayan geniş sahnelerde geri çekilerek tüm kişileri ekranda tutar.',
    hintEn: 'Pulls back to keep wide multi-subject scenes comfortably inside portrait bounds.',
  },
  {
    id: 'split_top_face',
    tr: 'Üst Yüz / İçerik',
    en: 'Top Face Split',
    hintTr: 'Üst panelde konuşmacı yakın çekimi, alt panelde ana ekran/aksiyon.',
    hintEn: 'Speaker close-up on top with main screen or action below.',
  },
  {
    id: 'split_bottom_face',
    tr: 'Alt Yüz / İçerik',
    en: 'Bottom Face Split',
    hintTr: 'Üst panelde ana içerik, alt panelde tepki/konuşmacı kamerası.',
    hintEn: 'Main content on top with reaction/speaker camera below.',
  },
  {
    id: 'pip_circle',
    tr: 'Yuvarlak PiP',
    en: 'Circle PiP',
    hintTr: 'Geniş ana ekran üzerine köşede yuvarlak konuşmacı kamerası yerleştirir.',
    hintEn: 'Full wide content with a circular speaker PiP window in any corner.',
  },
  {
    id: 'trio_grid',
    tr: '1+2 Panel Grid',
    en: '1+2 Panel Grid',
    hintTr: 'Üstte geniş sahne, altta yan yana 2 konuşmacı yakın çekimi (podcast/tartışma).',
    hintEn: 'Wide establishing shot on top with 2 side-by-side speaker close-ups below.',
  },
];

interface VerticalFramingKeyframePanelProps {
  lang: Language;
  aspectRatio: AspectRatio;
  cropFrame: CropFrame;
  currentTime: number;
  onUpdateCropFrame: (patch: Partial<CropFrame>) => void;
  onSeek?: (sec: number) => void;
}

export const VerticalFramingKeyframePanel: React.FC<VerticalFramingKeyframePanelProps> = ({
  lang,
  aspectRatio,
  cropFrame,
  currentTime,
  onUpdateCropFrame,
  onSeek,
}) => {
  const isVerticalLike =
    aspectRatio === '9:16' || aspectRatio === '4:5' || aspectRatio === '1:1';
  const track = cropFrame.focalTrack || [];

  const evaluated = useMemo(
    () => evaluateCropFocalAtTime(cropFrame, currentTime),
    [cropFrame, currentTime]
  );

  // Check if playhead is right on top of an existing keyframe (within 0.18s)
  const exactKfIndex = useMemo(
    () => track.findIndex((k) => Math.abs(k.time - currentTime) <= 0.18),
    [track, currentTime]
  );
  const exactKf = exactKfIndex >= 0 ? track[exactKfIndex] : null;

  const prevKf = useMemo(() => {
    for (let i = track.length - 1; i >= 0; i--) {
      if (track[i].time < currentTime - 0.12) return track[i];
    }
    return null;
  }, [track, currentTime]);

  const nextKf = useMemo(() => {
    for (let i = 0; i < track.length; i++) {
      if (track[i].time > currentTime + 0.12) return track[i];
    }
    return null;
  }, [track, currentTime]);

  const trackMaxTime = useMemo(() => {
    const lastT = track.length > 0 ? track[track.length - 1].time : 0;
    return Math.max(1, lastT, currentTime + 0.5);
  }, [track, currentTime]);

  const activeLayout: VerticalLayoutPreset = evaluated.verticalLayout;
  const activeLayoutMeta =
    VERTICAL_LAYOUT_OPTIONS.find((o) => o.id === activeLayout) ?? VERTICAL_LAYOUT_OPTIONS[0];
  const activeInterp: KeyframeInterpolation =
    exactKf?.transitionType ??
    (exactKf?.isSceneCut ? 'hold' : evaluated.activeKeyframe?.transitionType ?? 'smooth');

  const normX = evaluated.targetNormX ?? 0.5 - cropFrame.focalX * 0.35;
  const normY = evaluated.targetNormY ?? 0.36 - cropFrame.focalY * 0.3;

  // Helper: upsert a user-edited keyframe at currentTime with any partial override
  const commitKeyframeAtPlayhead = (patch: Partial<CameraTrackKeyframe>) => {
    const headroomY = cropFrame.smoothingParams?.verticalHeadroom ?? 0.35;
    const baseNx = patch.targetNormX ?? exactKf?.targetNormX ?? normX;
    const baseNy = patch.targetNormY ?? exactKf?.targetNormY ?? normY;
    const clampedNx = Math.max(0.06, Math.min(0.94, baseNx));
    const clampedNy = Math.max(0.1, Math.min(0.9, baseNy));
    const baseZoom = patch.zoom ?? exactKf?.zoom ?? evaluated.zoom;
    const baseLayout =
      patch.verticalLayout ?? exactKf?.verticalLayout ?? evaluated.verticalLayout;
    const baseTransition =
      patch.transitionType ??
      exactKf?.transitionType ??
      (exactKf?.isSceneCut ? 'hold' : 'smooth');

    const incoming: CameraTrackKeyframe = {
      id: exactKf?.id,
      time: exactKf ? exactKf.time : Number(currentTime.toFixed(3)),
      targetNormX: Number(clampedNx.toFixed(4)),
      targetNormY: Number(clampedNy.toFixed(4)),
      focalX: Number(Math.max(-1, Math.min(1, (0.5 - clampedNx) * 2)).toFixed(3)),
      focalY: Number(Math.max(-1, Math.min(1, (headroomY - clampedNy) * 2)).toFixed(3)),
      zoom: Number(Math.max(0.55, Math.min(2.8, baseZoom)).toFixed(3)),
      activeSpeakerId: exactKf?.activeSpeakerId ?? evaluated.activeKeyframe?.activeSpeakerId ?? null,
      faces: exactKf?.faces ?? evaluated.activeKeyframe?.faces ?? [],
      isSceneCut:
        patch.isSceneCut ?? (baseTransition === 'hold' ? true : exactKf?.isSceneCut ?? false),
      transitionType: baseTransition,
      framingMode: patch.framingMode ?? exactKf?.framingMode ?? 'manual',
      verticalLayout: baseLayout,
      splitTopX: Number(
        Math.max(0.06, Math.min(0.94, patch.splitTopX ?? exactKf?.splitTopX ?? evaluated.splitTopX)).toFixed(4)
      ),
      splitTopY: Number(
        Math.max(0.1, Math.min(0.9, patch.splitTopY ?? exactKf?.splitTopY ?? evaluated.splitTopY)).toFixed(4)
      ),
      splitBottomX: Number(
        Math.max(0.06, Math.min(0.94, patch.splitBottomX ?? exactKf?.splitBottomX ?? evaluated.splitBottomX)).toFixed(4)
      ),
      splitBottomY: Number(
        Math.max(0.1, Math.min(0.9, patch.splitBottomY ?? exactKf?.splitBottomY ?? evaluated.splitBottomY)).toFixed(4)
      ),
      splitRatio: Number(
        Math.max(0.28, Math.min(0.72, patch.splitRatio ?? exactKf?.splitRatio ?? evaluated.splitRatio)).toFixed(3)
      ),
      splitZoom: Number(
        Math.max(1.0, Math.min(2.4, patch.splitZoom ?? exactKf?.splitZoom ?? evaluated.splitZoom)).toFixed(3)
      ),
      isUserEdited: true,
    };

    const nextTrack = upsertCameraKeyframe(track, incoming, 0.18);
    // Reset global manual offset sliders when user works directly in keyframe space so offsets don't double-apply
    onUpdateCropFrame({
      focalTrack: nextTrack,
      focalX: 0,
      focalY: 0,
      zoom: 1,
      fitMode: isVerticalLike ? 'fill' : cropFrame.fitMode,
    });
  };

  const handleDeleteCurrentKeyframe = () => {
    if (exactKfIndex < 0) return;
    onUpdateCropFrame({
      focalTrack: deleteCameraKeyframeAt(track, exactKfIndex),
    });
  };

  const handleAutoPlaceTwoFaces = () => {
    const faces = evaluated.activeKeyframe?.faces ?? [];
    if (faces.length >= 2) {
      const sorted = [...faces].sort((a, b) => a.x + a.w * 0.5 - (b.x + b.w * 0.5));
      const left = sorted[0];
      const right = sorted[sorted.length - 1];
      const topX = Math.max(0.08, Math.min(0.92, left.x + left.w * 0.5));
      const topY = Math.max(0.14, Math.min(0.84, left.y + left.h * 0.4));
      const botX = Math.max(0.08, Math.min(0.92, right.x + right.w * 0.5));
      const botY = Math.max(0.14, Math.min(0.84, right.y + right.h * 0.4));
      if (track.length > 0) {
        commitKeyframeAtPlayhead({
          verticalLayout: activeLayout === 'trio_grid' ? 'trio_grid' : 'split_2up',
          splitTopX: topX,
          splitTopY: topY,
          splitBottomX: botX,
          splitBottomY: botY,
        });
      } else {
        onUpdateCropFrame({
          verticalLayout: activeLayout === 'trio_grid' ? 'trio_grid' : 'split_2up',
          splitTopX: topX,
          splitTopY: topY,
          splitBottomX: botX,
          splitBottomY: botY,
        });
      }
      return;
    }
    // Fallback sensible left/right corners
    if (track.length > 0) {
      commitKeyframeAtPlayhead({
        verticalLayout: activeLayout === 'trio_grid' ? 'trio_grid' : 'split_2up',
        splitTopX: 0.25,
        splitTopY: 0.38,
        splitBottomX: 0.75,
        splitBottomY: 0.38,
      });
    } else {
      onUpdateCropFrame({
        verticalLayout: activeLayout === 'trio_grid' ? 'trio_grid' : 'split_2up',
        splitTopX: 0.25,
        splitTopY: 0.38,
        splitBottomX: 0.75,
        splitBottomY: 0.38,
      });
    }
  };

  const showSplitControls =
    activeLayout === 'split_2up' ||
    activeLayout === 'trio_grid' ||
    activeLayout === 'split_top_face' ||
    activeLayout === 'split_bottom_face';

  const showDualPersonCoords = activeLayout === 'split_2up' || activeLayout === 'trio_grid';

  return (
    <div className="space-y-2.5 pt-1.5 border-t border-cc-border">
      {/* 1. Mobile Vertical Framing Technique Picker (for 9:16, 4:5, 1:1) */}
      {isVerticalLike && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[10.5px] font-semibold text-cc-text">
              {lang === 'tr' ? 'Mobil Kadrajlama Tekniği' : 'Mobile Framing Technique'}
            </span>
            <span className="text-[9.5px] font-mono text-cc-muted">{aspectRatio}</span>
          </div>

          <div className="grid grid-cols-2 gap-1">
            {VERTICAL_LAYOUT_OPTIONS.map((preset) => {
              const isSelected = activeLayout === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => {
                    if (track.length > 0) {
                      commitKeyframeAtPlayhead({
                        verticalLayout: preset.id,
                        isSceneCut: true,
                        transitionType: 'hold',
                      });
                    } else {
                      onUpdateCropFrame({ verticalLayout: preset.id });
                    }
                  }}
                  className={`py-1.5 px-2 text-[10px] font-medium rounded border transition-colors text-left truncate ${
                    isSelected
                      ? 'bg-cc-hover border-[#E5A93C] text-cc-text font-semibold'
                      : 'bg-cc-surface border-cc-border text-cc-muted hover:text-cc-text'
                  }`}
                >
                  {lang === 'tr' ? preset.tr : preset.en}
                </button>
              );
            })}
          </div>

          <p className="text-[10px] text-cc-muted leading-snug">
            {lang === 'tr' ? activeLayoutMeta.hintTr : activeLayoutMeta.hintEn}
          </p>

          {/* Auto-split toggle & Safe-frame preview guide */}
          <div className="space-y-1 pt-0.5">
            <label className="flex items-center gap-2 text-[10.5px] text-cc-secondary cursor-pointer">
              <input
                type="checkbox"
                checked={cropFrame.autoSplitWideDuo !== false}
                onChange={(e) => onUpdateCropFrame({ autoSplitWideDuo: e.target.checked })}
                className="accent-[#38BDF8]"
              />
              <span>
                {lang === 'tr'
                  ? '2 kişi ayrı köşedeyse otomatik Split keyframe at'
                  : 'Auto-insert 2-Up Split keyframes for wide 2-person shots'}
              </span>
            </label>
            <label className="flex items-center gap-2 text-[10.5px] text-cc-secondary cursor-pointer">
              <input
                type="checkbox"
                checked={!!cropFrame.showSafeZones}
                onChange={(e) => onUpdateCropFrame({ showSafeZones: e.target.checked })}
                className="accent-[#34D399]"
              />
              <span>
                {lang === 'tr'
                  ? 'Güvenli Çerçeve Rehberi (Reels / TikTok / Shorts)'
                  : 'Safe-Frame Guide (Reels / TikTok / Shorts)'}
              </span>
            </label>
          </div>
        </div>
      )}

      {/* 2. Interactive Framing Keyframe Editor */}
      <div className="space-y-2 rounded-lg border border-cc-border bg-cc-subtle/50 p-2.5">
        <div className="flex items-center justify-between gap-1.5">
          <div className="flex items-center gap-1.5 min-w-0">
            <Diamond className="w-3 h-3 text-[#E5A93C] shrink-0" />
            <span className="text-[11px] font-semibold text-cc-text truncate">
              {lang === 'tr' ? 'Kadraj Keyframe Editörü' : 'Framing Keyframe Editor'}
            </span>
          </div>
          <span className="text-[10px] font-mono tabular-nums text-cc-muted shrink-0">
            {track.length} KF
          </span>
        </div>

        {/* Navigation + Add/Update + Delete Bar */}
        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={!prevKf || !onSeek}
            onClick={() => prevKf && onSeek?.(prevKf.time)}
            title={lang === 'tr' ? 'Önceki keyframe' : 'Previous keyframe'}
            className="p-1.5 rounded border border-cc-border bg-cc-surface hover:bg-cc-hover disabled:opacity-35 text-cc-text transition-colors"
          >
            <ChevronLeft className="w-3 h-3" />
          </button>

          <button
            type="button"
            onClick={() => commitKeyframeAtPlayhead({})}
            className={`flex-1 flex items-center justify-center gap-1 py-1 px-2 rounded border text-[10.5px] font-semibold transition-colors whitespace-nowrap ${
              exactKf
                ? 'bg-[#E5A93C]/20 border-[#E5A93C] text-amber-700 dark:text-amber-300'
                : 'bg-cc-surface border-cc-border hover:border-[#E5A93C] text-cc-text'
            }`}
          >
            <Plus className="w-3 h-3" />
            <span>
              {exactKf
                ? lang === 'tr'
                  ? `Güncelle (${formatTimecode(exactKf.time)})`
                  : `Update (${formatTimecode(exactKf.time)})`
                : lang === 'tr'
                  ? `+ Keyframe (${formatTimecode(currentTime)})`
                  : `+ Keyframe (${formatTimecode(currentTime)})`}
            </span>
          </button>

          <button
            type="button"
            disabled={!nextKf || !onSeek}
            onClick={() => nextKf && onSeek?.(nextKf.time)}
            title={lang === 'tr' ? 'Sonraki keyframe' : 'Next keyframe'}
            className="p-1.5 rounded border border-cc-border bg-cc-surface hover:bg-cc-hover disabled:opacity-35 text-cc-text transition-colors"
          >
            <ChevronRight className="w-3 h-3" />
          </button>

          {exactKf && (
            <button
              type="button"
              onClick={handleDeleteCurrentKeyframe}
              title={lang === 'tr' ? 'Bu keyframe’i sil' : 'Delete this keyframe'}
              className="p-1.5 rounded border border-cc-border bg-cc-surface hover:border-rose-500/60 hover:text-rose-600 dark:hover:text-rose-400 text-cc-muted transition-colors"
            >
              <Trash2 className="w-3 h-3" />
            </button>
          )}
        </div>

        {/* Visual Mini Keyframe Scrubber Track */}
        {track.length > 0 && (
          <div className="space-y-1">
            <div className="relative h-6 rounded bg-cc-canvas border border-cc-border overflow-hidden">
              {/* Playhead needle */}
              <div
                style={{
                  left: `${Math.max(1, Math.min(99, (currentTime / trackMaxTime) * 100))}%`,
                }}
                className="absolute top-0 bottom-0 w-px bg-cc-text/75 z-10 pointer-events-none"
              />
              {/* Clickable Keyframe Diamonds */}
              {track.map((kf, idx) => {
                const pct = Math.max(2, Math.min(98, (kf.time / trackMaxTime) * 100));
                const isSelected = idx === exactKfIndex;
                const isSplitOrSpecial =
                  kf.verticalLayout && kf.verticalLayout !== 'auto_speaker';
                const colorClass = kf.isUserEdited
                  ? 'bg-[#E5A93C] border-amber-200'
                  : isSplitOrSpecial
                    ? 'bg-[#38BDF8] border-sky-200'
                    : 'bg-[#2FB37E] border-emerald-200';
                return (
                  <button
                    key={kf.id || `${kf.time}_${idx}`}
                    type="button"
                    onClick={() => onSeek?.(kf.time)}
                    style={{ left: `${pct}%` }}
                    title={`${formatTimecode(kf.time)} · ${
                      VERTICAL_LAYOUT_OPTIONS.find(
                        (o) => o.id === (kf.verticalLayout ?? 'auto_speaker')
                      )?.[lang === 'tr' ? 'tr' : 'en'] ?? 'Auto'
                    } · ${kf.zoom.toFixed(2)}×`}
                    className={`absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-2.5 h-2.5 rotate-45 border transition-transform hover:scale-125 ${colorClass} ${
                      isSelected ? 'scale-125 ring-2 ring-white/80 z-20' : 'z-10 opacity-90'
                    }`}
                  />
                );
              })}
            </div>
            <div className="flex items-center justify-between text-[9.5px] text-cc-muted">
              <span className="flex items-center gap-2">
                <span className="inline-flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rotate-45 bg-[#2FB37E] inline-block" />
                  {lang === 'tr' ? 'Oto Yüz' : 'Auto'}
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rotate-45 bg-[#38BDF8] inline-block" />
                  Split
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rotate-45 bg-[#E5A93C] inline-block" />
                  {lang === 'tr' ? 'Manuel' : 'Edited'}
                </span>
              </span>
              <span className="font-mono tabular-nums">{formatTimecode(currentTime)}</span>
            </div>
          </div>
        )}

        {/* Active Keyframe Interpolation + Position/Zoom Sliders */}
        <div className="space-y-2 pt-1 border-t border-cc-border/70">
          {/* Interpolation Mode */}
          <div className="space-y-1">
            <span className="text-[10px] text-cc-muted">
              {lang === 'tr' ? 'Keyframe Geçişi' : 'Keyframe Interpolation'}
            </span>
            <div className="grid grid-cols-3 gap-1">
              {(
                [
                  { id: 'smooth' as KeyframeInterpolation, tr: 'Yumuşak', en: 'Smooth' },
                  { id: 'linear' as KeyframeInterpolation, tr: 'Doğrusal', en: 'Linear' },
                  { id: 'hold' as KeyframeInterpolation, tr: 'Anlık Kesme', en: 'Hold Cut' },
                ]
              ).map((it) => (
                <button
                  key={it.id}
                  type="button"
                  onClick={() =>
                    commitKeyframeAtPlayhead({
                      transitionType: it.id,
                      isSceneCut: it.id === 'hold',
                    })
                  }
                  className={`py-1 text-[10px] font-medium rounded border transition-colors ${
                    activeInterp === it.id
                      ? 'bg-cc-hover border-[#E5A93C] text-cc-text font-semibold'
                      : 'bg-cc-surface border-cc-border text-cc-muted hover:text-cc-text'
                  }`}
                >
                  {lang === 'tr' ? it.tr : it.en}
                </button>
              ))}
            </div>
          </div>

          {/* Direct Keyframe X / Y / Zoom controls */}
          {!showDualPersonCoords && (
            <div className="space-y-1.5">
              <div className="space-y-0.5">
                <div className="flex items-center justify-between text-[10px]">
                  <span className="text-cc-muted">
                    {lang === 'tr' ? 'Keyframe Odak X' : 'Keyframe Focus X'}
                  </span>
                  <span className="font-mono tabular-nums text-cc-secondary">
                    {Math.round(normX * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0.08}
                  max={0.92}
                  step={0.01}
                  value={normX}
                  onChange={(e) =>
                    commitKeyframeAtPlayhead({ targetNormX: parseFloat(e.target.value) })
                  }
                  className="w-full accent-[#E5A93C] h-1.5 cursor-pointer"
                />
              </div>

              <div className="space-y-0.5">
                <div className="flex items-center justify-between text-[10px]">
                  <span className="text-cc-muted">
                    {lang === 'tr' ? 'Keyframe Odak Y' : 'Keyframe Focus Y'}
                  </span>
                  <span className="font-mono tabular-nums text-cc-secondary">
                    {Math.round(normY * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0.12}
                  max={0.86}
                  step={0.01}
                  value={normY}
                  onChange={(e) =>
                    commitKeyframeAtPlayhead({ targetNormY: parseFloat(e.target.value) })
                  }
                  className="w-full accent-[#E5A93C] h-1.5 cursor-pointer"
                />
              </div>

              <div className="space-y-0.5">
                <div className="flex items-center justify-between text-[10px]">
                  <span className="text-cc-muted">
                    {lang === 'tr' ? 'Keyframe Zoom' : 'Keyframe Zoom'}
                  </span>
                  <span className="font-mono tabular-nums text-cc-secondary">
                    {evaluated.zoom.toFixed(2)}×
                  </span>
                </div>
                <input
                  type="range"
                  min={0.6}
                  max={2.4}
                  step={0.02}
                  value={evaluated.zoom}
                  onChange={(e) =>
                    commitKeyframeAtPlayhead({ zoom: parseFloat(e.target.value) })
                  }
                  className="w-full accent-[#E5A93C] h-1.5 cursor-pointer"
                />
              </div>
            </div>
          )}

          {/* Split / 2-Person Controls */}
          {showSplitControls && (
            <div className="space-y-2 pt-1.5 border-t border-cc-border/70">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10.5px] font-semibold text-cc-text">
                  {lang === 'tr' ? 'Bölünmüş Ekran (Split) Ayarları' : 'Split-Screen Controls'}
                </span>
                {showDualPersonCoords && (
                  <button
                    type="button"
                    onClick={handleAutoPlaceTwoFaces}
                    className="flex items-center gap-1 px-1.5 py-0.5 rounded border border-cc-border bg-cc-surface hover:border-[#38BDF8] text-[9.5px] font-medium text-cc-text transition-colors whitespace-nowrap"
                  >
                    <Sparkles className="w-2.5 h-2.5 text-[#38BDF8]" />
                    {lang === 'tr' ? 'Yüzleri Hizala' : 'Auto-Align Faces'}
                  </button>
                )}
              </div>

              {showDualPersonCoords && (
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <div className="flex justify-between text-[9.5px] text-cc-muted">
                      <span>
                        {activeLayout === 'trio_grid'
                          ? lang === 'tr'
                            ? 'Sol Kişi X'
                            : 'Left X'
                          : lang === 'tr'
                            ? 'Üst Kişi X'
                            : 'Top X'}
                      </span>
                      <span className="font-mono tabular-nums">
                        {Math.round(evaluated.splitTopX * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.08}
                      max={0.92}
                      step={0.01}
                      value={evaluated.splitTopX}
                      onChange={(e) => {
                        const v = parseFloat(e.target.value);
                        if (track.length > 0) commitKeyframeAtPlayhead({ splitTopX: v });
                        else onUpdateCropFrame({ splitTopX: v });
                      }}
                      className="w-full accent-[#38BDF8] h-1.5 cursor-pointer"
                    />
                  </div>
                  <div className="space-y-1">
                    <div className="flex justify-between text-[9.5px] text-cc-muted">
                      <span>
                        {activeLayout === 'trio_grid'
                          ? lang === 'tr'
                            ? 'Sol Kişi Y'
                            : 'Left Y'
                          : lang === 'tr'
                            ? 'Üst Kişi Y'
                            : 'Top Y'}
                      </span>
                      <span className="font-mono tabular-nums">
                        {Math.round(evaluated.splitTopY * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.14}
                      max={0.84}
                      step={0.01}
                      value={evaluated.splitTopY}
                      onChange={(e) => {
                        const v = parseFloat(e.target.value);
                        if (track.length > 0) commitKeyframeAtPlayhead({ splitTopY: v });
                        else onUpdateCropFrame({ splitTopY: v });
                      }}
                      className="w-full accent-[#38BDF8] h-1.5 cursor-pointer"
                    />
                  </div>
                  <div className="space-y-1">
                    <div className="flex justify-between text-[9.5px] text-cc-muted">
                      <span>
                        {activeLayout === 'trio_grid'
                          ? lang === 'tr'
                            ? 'Sağ Kişi X'
                            : 'Right X'
                          : lang === 'tr'
                            ? 'Alt Kişi X'
                            : 'Bottom X'}
                      </span>
                      <span className="font-mono tabular-nums">
                        {Math.round(evaluated.splitBottomX * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.08}
                      max={0.92}
                      step={0.01}
                      value={evaluated.splitBottomX}
                      onChange={(e) => {
                        const v = parseFloat(e.target.value);
                        if (track.length > 0) commitKeyframeAtPlayhead({ splitBottomX: v });
                        else onUpdateCropFrame({ splitBottomX: v });
                      }}
                      className="w-full accent-[#38BDF8] h-1.5 cursor-pointer"
                    />
                  </div>
                  <div className="space-y-1">
                    <div className="flex justify-between text-[9.5px] text-cc-muted">
                      <span>
                        {activeLayout === 'trio_grid'
                          ? lang === 'tr'
                            ? 'Sağ Kişi Y'
                            : 'Right Y'
                          : lang === 'tr'
                            ? 'Alt Kişi Y'
                            : 'Bottom Y'}
                      </span>
                      <span className="font-mono tabular-nums">
                        {Math.round(evaluated.splitBottomY * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.14}
                      max={0.84}
                      step={0.01}
                      value={evaluated.splitBottomY}
                      onChange={(e) => {
                        const v = parseFloat(e.target.value);
                        if (track.length > 0) commitKeyframeAtPlayhead({ splitBottomY: v });
                        else onUpdateCropFrame({ splitBottomY: v });
                      }}
                      className="w-full accent-[#38BDF8] h-1.5 cursor-pointer"
                    />
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <div className="flex justify-between text-[9.5px] text-cc-muted">
                    <span>{lang === 'tr' ? 'Bölme Oranı' : 'Split Ratio'}</span>
                    <span className="font-mono tabular-nums">
                      {Math.round(evaluated.splitRatio * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.3}
                    max={0.7}
                    step={0.02}
                    value={evaluated.splitRatio}
                    onChange={(e) => {
                      const v = parseFloat(e.target.value);
                      if (track.length > 0) commitKeyframeAtPlayhead({ splitRatio: v });
                      else onUpdateCropFrame({ splitRatio: v });
                    }}
                    className="w-full accent-[#E5A93C] h-1.5 cursor-pointer"
                  />
                </div>
                <div className="space-y-1">
                  <div className="flex justify-between text-[9.5px] text-cc-muted">
                    <span>{lang === 'tr' ? 'Panel Zoom' : 'Pane Zoom'}</span>
                    <span className="font-mono tabular-nums">
                      {evaluated.splitZoom.toFixed(2)}×
                    </span>
                  </div>
                  <input
                    type="range"
                    min={1.0}
                    max={2.2}
                    step={0.04}
                    value={evaluated.splitZoom}
                    onChange={(e) => {
                      const v = parseFloat(e.target.value);
                      if (track.length > 0) commitKeyframeAtPlayhead({ splitZoom: v });
                      else onUpdateCropFrame({ splitZoom: v });
                    }}
                    className="w-full accent-[#E5A93C] h-1.5 cursor-pointer"
                  />
                </div>
              </div>
            </div>
          )}

          {/* PiP Corner Selector */}
          {activeLayout === 'pip_circle' && (
            <div className="space-y-1 pt-1.5 border-t border-cc-border/70">
              <span className="text-[10px] text-cc-muted">
                {lang === 'tr' ? 'PiP Konuşmacı Köşesi' : 'PiP Speaker Corner'}
              </span>
              <div className="grid grid-cols-2 gap-1">
                {(
                  [
                    { id: 'top-left' as ScoreboardCorner, tr: 'Sol Üst', en: 'Top Left' },
                    { id: 'top-right' as ScoreboardCorner, tr: 'Sağ Üst', en: 'Top Right' },
                    { id: 'bottom-left' as ScoreboardCorner, tr: 'Sol Alt', en: 'Bottom Left' },
                    { id: 'bottom-right' as ScoreboardCorner, tr: 'Sağ Alt', en: 'Bottom Right' },
                  ]
                ).map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => onUpdateCropFrame({ facecamCorner: c.id })}
                    className={`py-1 text-[10px] font-medium rounded border transition-colors ${
                      (cropFrame.facecamCorner ?? 'top-right') === c.id
                        ? 'bg-cc-hover border-[#E5A93C] text-cc-text font-semibold'
                        : 'bg-cc-surface border-cc-border text-cc-muted hover:text-cc-text'
                    }`}
                  >
                    {lang === 'tr' ? c.tr : c.en}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
