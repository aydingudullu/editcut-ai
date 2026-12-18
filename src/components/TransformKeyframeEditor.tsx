import React from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Diamond,
  Plus,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type {
  Language,
  TimelineClip,
  TransformKeyframeEasing,
} from '../types/studio';
import {
  MOTION_PRESETS,
  buildMotionPresetKeyframes,
  deleteTransformKeyframe,
  evaluateClipTransformAt,
  upsertTransformKeyframe,
} from '../engine/transformKeyframes';

interface TransformKeyframeEditorProps {
  lang: Language;
  clip: TimelineClip;
  currentTime: number;
  onSeek: (timeSec: number) => void;
  onUpdateClip: (clipId: string, patch: Partial<TimelineClip>) => void;
}

export const TransformKeyframeEditor: React.FC<TransformKeyframeEditorProps> = ({
  lang,
  clip,
  currentTime,
  onSeek,
  onUpdateClip,
}) => {
  const tr = lang === 'tr';
  const kfs = [...(clip.transformKeyframes ?? [])].sort((a, b) => a.timeSec - b.timeSec);
  const clipDuration = Math.max(0.1, clip.duration);
  const localTime = Math.max(0, Math.min(clipDuration, currentTime - clip.startTime));
  const isPlayheadInClip = currentTime >= clip.startTime && currentTime <= clip.startTime + clipDuration;

  const activeKf = kfs.find((k) => Math.abs(k.timeSec - localTime) <= 0.08) ?? null;
  const evaluated = evaluateClipTransformAt(clip, localTime);

  const handleAddOrUpdateKeyframe = () => {
    const next = upsertTransformKeyframe(
      kfs,
      {
        timeSec: localTime,
        scale: evaluated.scale,
        x: evaluated.x,
        y: evaluated.y,
        rotation: evaluated.rotation,
        opacity: evaluated.opacity,
        easing: activeKf?.easing ?? 'smooth',
      },
      clipDuration
    );
    onUpdateClip(clip.id, { transformKeyframes: next });
  };

  const handleDeleteActive = () => {
    if (!activeKf) return;
    const next = deleteTransformKeyframe(kfs, activeKf.id);
    onUpdateClip(clip.id, { transformKeyframes: next.length ? next : undefined });
  };

  const handleUpdateActiveValue = (patch: Partial<{ scale: number; x: number; y: number; easing: TransformKeyframeEasing }>) => {
    const next = upsertTransformKeyframe(
      kfs,
      {
        id: activeKf?.id,
        timeSec: activeKf ? activeKf.timeSec : localTime,
        scale: patch.scale ?? evaluated.scale,
        x: patch.x ?? evaluated.x,
        y: patch.y ?? evaluated.y,
        rotation: evaluated.rotation,
        opacity: evaluated.opacity,
        easing: patch.easing ?? activeKf?.easing ?? 'smooth',
      },
      clipDuration
    );
    onUpdateClip(clip.id, { transformKeyframes: next });
  };

  const prevKf = [...kfs].reverse().find((k) => k.timeSec < localTime - 0.09);
  const nextKf = kfs.find((k) => k.timeSec > localTime + 0.09);

  return (
    <div className="space-y-2.5 pt-2.5 border-t border-cc-border" data-testid="transform-keyframe-editor">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Diamond className="w-3.5 h-3.5 text-cc-accent-ink" />
          <span className="text-[11px] font-semibold text-cc-text">
            {tr ? 'Ölçek & Konum Keyframe' : 'Scale & Position Keyframes'}
          </span>
          {kfs.length > 0 && (
            <span className="text-[10px] font-mono tabular-nums text-cc-accent-ink">
              ({kfs.length})
            </span>
          )}
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={!prevKf}
            onClick={() => prevKf && onSeek(clip.startTime + prevKf.timeSec)}
            title={tr ? 'Önceki keyframe' : 'Previous keyframe'}
            className="p-1 rounded border border-cc-border text-cc-muted hover:text-cc-text disabled:opacity-30"
          >
            <ChevronLeft className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={handleAddOrUpdateKeyframe}
            title={
              activeKf
                ? tr
                  ? 'Bu noktadaki keyframe’i güncelle'
                  : 'Update keyframe at playhead'
                : tr
                  ? 'Oynatma çubuğuna keyframe ekle'
                  : 'Add keyframe at playhead'
            }
            className={`px-2 py-1 rounded text-[10.5px] font-medium flex items-center gap-1 transition-colors ${
              activeKf
                ? 'bg-cc-accent text-cc-accent-fg'
                : 'bg-cc-subtle hover:bg-cc-hover border border-cc-border text-cc-text'
            }`}
          >
            <Plus className="w-3 h-3" />
            {activeKf ? (tr ? 'Güncelle' : 'Update') : (tr ? 'Keyframe' : 'Keyframe')}
          </button>
          <button
            type="button"
            disabled={!nextKf}
            onClick={() => nextKf && onSeek(clip.startTime + nextKf.timeSec)}
            title={tr ? 'Sonraki keyframe' : 'Next keyframe'}
            className="p-1 rounded border border-cc-border text-cc-muted hover:text-cc-text disabled:opacity-30"
          >
            <ChevronRight className="w-3 h-3" />
          </button>
          {activeKf && (
            <button
              type="button"
              onClick={handleDeleteActive}
              title={tr ? 'Bu keyframe’i sil' : 'Delete this keyframe'}
              className="p-1 rounded border border-cc-border text-cc-muted hover:text-cc-danger"
            >
              <Trash2 className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>

      {/* Interactive Mini Keyframe Track Bar */}
      <div
        role="slider"
        aria-label={tr ? 'Klip keyframe zaman çubuğu' : 'Clip keyframe timeline'}
        aria-valuemin={0}
        aria-valuemax={Number(clipDuration.toFixed(2))}
        aria-valuenow={Number(localTime.toFixed(2))}
        tabIndex={0}
        onClick={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
          onSeek(clip.startTime + ratio * clipDuration);
        }}
        className="relative h-7 rounded-lg bg-cc-canvas border border-cc-border cursor-pointer overflow-hidden"
      >
        {/* Playhead Marker */}
        <div
          className={`absolute top-0 bottom-0 w-0.5 pointer-events-none ${
            isPlayheadInClip ? 'bg-cc-accent' : 'bg-cc-muted/50'
          }`}
          style={{ left: `${(localTime / clipDuration) * 100}%` }}
        />

        {/* Keyframe Diamonds */}
        {kfs.map((kf) => {
          const pct = (kf.timeSec / clipDuration) * 100;
          const isHere = activeKf?.id === kf.id;
          return (
            <button
              key={kf.id}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onSeek(clip.startTime + kf.timeSec);
              }}
              title={`${kf.timeSec.toFixed(2)}s · ${Math.round(kf.scale * 100)}% (${kf.x}, ${kf.y})`}
              style={{ left: `calc(${pct}% - 6px)` }}
              className={`absolute top-1/2 -translate-y-1/2 w-3 h-3 rotate-45 border transition-transform hover:scale-125 ${
                isHere
                  ? 'bg-cc-accent border-white scale-110'
                  : 'bg-amber-400 border-zinc-900'
              }`}
            />
          );
        })}

        {kfs.length === 0 && (
          <span className="absolute inset-0 flex items-center justify-center text-[10px] text-cc-muted pointer-events-none">
            {tr ? 'Zaman eklemek için tıkla veya hazır hareket seç' : 'Click bar + Keyframe or pick a motion preset'}
          </span>
        )}
      </div>

      {/* Live Keyframe Controls when Keyframes exist */}
      {kfs.length > 0 && (
        <div className="p-2 rounded-lg bg-cc-subtle/80 border border-cc-border space-y-2">
          <div className="flex items-center justify-between text-[10px] font-mono text-cc-muted">
            <span>
              {tr ? 'Nokta' : 'At'} {localTime.toFixed(2)}s / {clipDuration.toFixed(1)}s
            </span>
            <div className="flex items-center gap-1.5">
              <select
                value={activeKf?.easing ?? 'smooth'}
                onChange={(e) =>
                  handleUpdateActiveValue({ easing: e.target.value as TransformKeyframeEasing })
                }
                className="bg-cc-canvas border border-cc-border rounded px-1.5 py-0.5 text-[10px] text-cc-text focus:outline-none"
              >
                <option value="smooth">{tr ? 'Akıcı (Smooth)' : 'Smooth'}</option>
                <option value="ease_out">{tr ? 'Yavaşlayarak' : 'Ease Out'}</option>
                <option value="ease_in">{tr ? 'Hızlanarak' : 'Ease In'}</option>
                <option value="linear">{tr ? 'Doğrusal' : 'Linear'}</option>
              </select>
              <button
                type="button"
                onClick={() => onUpdateClip(clip.id, { transformKeyframes: undefined })}
                className="text-[10px] text-cc-muted hover:text-cc-danger"
              >
                {tr ? 'Temizle' : 'Clear'}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-1.5">
            <label className="space-y-0.5">
              <span className="text-[9.5px] text-cc-muted block">
                {tr ? 'Ölçek' : 'Scale'} ({Math.round(evaluated.scale * 100)}%)
              </span>
              <input
                type="range"
                min={0.4}
                max={2.4}
                step={0.02}
                value={evaluated.scale}
                onChange={(e) => handleUpdateActiveValue({ scale: Number(e.target.value) })}
                className="w-full accent-cc-accent"
              />
            </label>
            <label className="space-y-0.5">
              <span className="text-[9.5px] text-cc-muted block">X ({Math.round(evaluated.x)}px)</span>
              <input
                type="range"
                min={-300}
                max={300}
                step={2}
                value={evaluated.x}
                onChange={(e) => handleUpdateActiveValue({ x: Number(e.target.value) })}
                className="w-full accent-cc-accent"
              />
            </label>
            <label className="space-y-0.5">
              <span className="text-[9.5px] text-cc-muted block">Y ({Math.round(evaluated.y)}px)</span>
              <input
                type="range"
                min={-300}
                max={300}
                step={2}
                value={evaluated.y}
                onChange={(e) => handleUpdateActiveValue({ y: Number(e.target.value) })}
                className="w-full accent-cc-accent"
              />
            </label>
          </div>
        </div>
      )}

      {/* 1-Click Reels / Shorts Motion Presets */}
      <div className="space-y-1">
        <div className="flex items-center gap-1 text-[10px] text-cc-muted">
          <Sparkles className="w-3 h-3 text-cc-accent-ink" />
          <span>{tr ? 'Tek Tık Reels Hareket Şablonları' : 'One-Click Reels Motion Presets'}</span>
        </div>
        <div className="flex flex-wrap gap-1">
          {MOTION_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() => {
                const next = buildMotionPresetKeyframes(preset.id, clipDuration, clip.transform);
                onUpdateClip(clip.id, { transformKeyframes: next });
              }}
              title={tr ? preset.descTr : preset.descEn}
              className="px-2 py-1 rounded-md border border-cc-border bg-cc-subtle hover:bg-cc-hover hover:border-cc-accent text-[10px] font-medium text-cc-text transition-colors"
            >
              {tr ? preset.labelTr : preset.labelEn}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
