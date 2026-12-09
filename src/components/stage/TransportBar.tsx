import React from 'react';
import { formatTimecode } from '../../engine/harfiyenEngine';
import {
  Camera,
  Check,
  ChevronUp,
  Clapperboard,
  Columns2,
  Crop,
  Frame,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  StepBack,
  StepForward,
  Subtitles,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  AspectRatio,
  type Language,
  type ProjectState,
  type ScoreboardOcrConfig,
} from '../../types/studio';
import { t } from '../../i18n/translations';

export interface TransportBarProps {
  commitProject: (updater: (prev: ProjectState) => ProjectState, recordHistory?: boolean) => void;
  cropOverlayOpen: boolean;
  currentTime: number;
  currentTimeRef: React.RefObject<number>;
  directorOverlayEnabled: boolean;
  directorPanelOpen: boolean;
  handleChangeMasterVolume: (vol: number) => void;
  handleExportFramePng: () => Promise<void>;
  handleSeek: (timeSec: number) => void;
  isPlaying: boolean;
  lang: Language;
  masterVolume: number;
  ocrConfig: ScoreboardOcrConfig;
  playbackRate: number;
  project: ProjectState;
  setCropOverlayOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setDirectorPanelOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setShowSafeMargins: React.Dispatch<React.SetStateAction<boolean>>;
  setSplitCompare: React.Dispatch<React.SetStateAction<boolean>>;
  showSafeMargins: boolean;
  splitCompare: boolean;
  togglePlayback: () => void;
  totalDuration: number;
}

export function TransportBar({
  commitProject,
  cropOverlayOpen,
  currentTime,
  currentTimeRef,
  directorOverlayEnabled,
  directorPanelOpen,
  handleChangeMasterVolume,
  handleExportFramePng,
  handleSeek,
  isPlaying,
  lang,
  masterVolume,
  ocrConfig,
  playbackRate,
  project,
  setCropOverlayOpen,
  setDirectorPanelOpen,
  setShowSafeMargins,
  setSplitCompare,
  showSafeMargins,
  splitCompare,
  togglePlayback,
  totalDuration,
}: TransportBarProps) {
  return (
    <>
      <div className="h-11 px-3.5 border-t border-cc-border bg-cc-surface flex items-center justify-between gap-2.5 shrink-0 select-none overflow-visible relative z-30">
        {/* Left: Timecode + Hover-Upward FPS Selector + Master Volume */}
        <div className="flex items-center gap-2 shrink-0">
          <span className="font-mono text-xs font-medium tabular-nums text-cc-text">
            {formatTimecode(currentTime, project.fps)}
          </span>

          {/* FPS Hover-Upward Popover */}
          <div className="relative group/stage-fps">
            <button
              type="button"
              onClick={() =>
                commitProject((prev) => ({ ...prev, fps: prev.fps === 30 ? 60 : 30 }))
              }
              className="flex items-center gap-1 text-[11px] font-mono tabular-nums text-cc-muted hover:text-cc-text px-1.5 py-0.5 rounded bg-cc-subtle border border-cc-border hover:border-cc-strong transition-colors"
            >
              <span>{project.fps} fps</span>
              <ChevronUp className="w-2.5 h-2.5 text-cc-muted group-hover/stage-fps:text-amber-600 dark:text-amber-400 transition-colors" />
            </button>
            <div className="absolute bottom-full left-0 pb-1.5 hidden group-hover/stage-fps:block group-focus-within/stage-fps:block z-50">
              <div className="w-36 bg-cc-surface border border-cc-strong rounded-lg shadow-2xl p-1 space-y-0.5">
                <div className="px-2 py-1 text-[9px] font-mono uppercase tracking-wider text-cc-muted">
                  {lang === 'tr' ? 'Kare Hızı (FPS)' : 'Frame Rate'}
                </div>
                {(
                  [
                    { fps: 24, descTr: 'Sinema', descEn: 'Cinema' },
                    { fps: 25, descTr: 'Yayın PAL', descEn: 'PAL' },
                    { fps: 30, descTr: 'Standart', descEn: 'Standard' },
                    { fps: 60, descTr: 'Akıcı', descEn: 'Smooth' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.fps}
                    type="button"
                    onClick={() => commitProject((prev) => ({ ...prev, fps: opt.fps }))}
                    className={`w-full flex items-center justify-between px-2 py-1 text-[11px] rounded transition-colors ${
                      project.fps === opt.fps
                        ? 'bg-cc-hover text-cc-text font-semibold'
                        : 'text-cc-secondary hover:bg-cc-subtle hover:text-cc-text'
                    }`}
                  >
                    <span className="font-mono">{opt.fps} fps</span>
                    <span className="flex items-center gap-1 text-[10px] text-cc-muted">
                      {lang === 'tr' ? opt.descTr : opt.descEn}
                      {project.fps === opt.fps && <Check className="w-3 h-3 text-amber-600 dark:text-amber-400" />}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Master Playback Volume Slider */}
          <div className="flex items-center gap-1 pl-1">
            <button
              type="button"
              onClick={() => handleChangeMasterVolume(masterVolume > 0 ? 0 : 1)}
              title={lang === 'tr' ? 'Ana ses seviyesi' : 'Master volume'}
              className="p-1 text-cc-muted hover:text-cc-text rounded"
            >
              {masterVolume === 0 ? (
                <VolumeX className="w-3.5 h-3.5 text-[#E5484D]" />
              ) : (
                <Volume2 className="w-3.5 h-3.5" />
              )}
            </button>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={masterVolume}
              onChange={(e) => handleChangeMasterVolume(parseFloat(e.target.value))}
              className="studio-slider w-14 h-1"
            />
          </div>
        </div>

        {/* Center: Transport Playback Controls */}
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => handleSeek(0)}
            className="p-1.5 text-cc-muted hover:text-cc-text rounded hover:bg-cc-subtle transition-colors"
          >
            <SkipBack className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => handleSeek(currentTimeRef.current - 1 / project.fps)}
            className="p-1.5 text-cc-muted hover:text-cc-text rounded hover:bg-cc-subtle transition-colors"
          >
            <StepBack className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={togglePlayback}
            className="mx-1 w-8 h-8 flex items-center justify-center rounded-full bg-cc-cta hover:bg-cc-cta-hover text-cc-cta-text shadow-xs transition-colors"
          >
            {isPlaying ? (
              <Pause className="w-3.5 h-3.5 fill-current" />
            ) : (
              <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
            )}
          </button>
          <button
            type="button"
            onClick={() => handleSeek(currentTimeRef.current + 1 / project.fps)}
            className="p-1.5 text-cc-muted hover:text-cc-text rounded hover:bg-cc-subtle transition-colors"
          >
            <StepForward className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => handleSeek(totalDuration)}
            className="p-1.5 text-cc-muted hover:text-cc-text rounded hover:bg-cc-subtle transition-colors"
          >
            <SkipForward className="w-3.5 h-3.5" />
          </button>
          {playbackRate !== 1 && (
            <span className="ml-1 text-[11px] font-mono tabular-nums text-amber-600 dark:text-amber-400">
              {playbackRate}×
            </span>
          )}
        </div>

        {/* Right: CC Toggle + HUD + Hover-Upward Aspect Ratios & View Options */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() =>
              commitProject((prev) => ({
                ...prev,
                captionStyle: {
                  ...prev.captionStyle,
                  showCaptions: prev.captionStyle.showCaptions === false ? true : false,
                },
              }))
            }
            title={lang === 'tr' ? 'Ekranda altyazıları göster / gizle (CC)' : 'Toggle captions (CC)'}
            className={`flex items-center gap-1 px-1.5 py-1 text-[10px] font-mono font-bold rounded border transition-colors ${
              project.captionStyle.showCaptions !== false
                ? 'bg-cc-hover border-[#60A5FA] text-cc-accent-ink'
                : 'bg-cc-subtle border-cc-border text-cc-muted hover:text-cc-text'
            }`}
          >
            <Subtitles className="w-3 h-3" />
            CC
          </button>

          {/* Director Overlay + Scoreboard OCR Panel Trigger in Transport Bar */}
          <button
            type="button"
            onClick={() => setDirectorPanelOpen((v) => !v)}
            title={
              lang === 'tr'
                ? 'Yönetmen Görünümü & Skorboard OCR Ayarları'
                : 'Director Overlay & Scoreboard OCR Settings'
            }
            className={`flex items-center gap-1 px-1.5 py-1 text-[10px] font-mono font-bold rounded border transition-colors ${
              directorOverlayEnabled || ocrConfig.enabled || directorPanelOpen
                ? 'bg-sky-50 dark:bg-sky-950/50 border-[#38BDF8] text-sky-700 dark:text-sky-300'
                : 'bg-cc-subtle border-cc-border text-cc-muted hover:text-cc-text'
            }`}
          >
            <Clapperboard className="w-3 h-3" />
            {lang === 'tr' ? 'HUD' : 'DIR'}
          </button>

          {/* Hover-Upward Screen Aspect Ratio & Crop Selector */}
          <div className="relative group/stage-aspect">
            <button
              type="button"
              onClick={() => setCropOverlayOpen((v) => !v)}
              title={
                lang === 'tr'
                  ? 'Ekran Ölçeği (Üzerine gelerek seçin · Tıkla: Kadraj Kutusu)'
                  : 'Aspect Ratio (Hover to select · Click: Crop Overlay)'
              }
              className={`flex items-center gap-1 px-2 py-1 text-[10px] font-mono font-semibold rounded border transition-colors ${
                cropOverlayOpen
                  ? 'bg-amber-50 dark:bg-amber-950/50 border-[#E5A93C] text-amber-700 dark:text-amber-300'
                  : 'bg-cc-subtle border-cc-border text-cc-secondary hover:border-cc-strong'
              }`}
            >
              <Crop className="w-3 h-3 text-amber-600 dark:text-amber-400" />
              <span>
                {project.aspectRatio === 'free'
                  ? lang === 'tr'
                    ? 'Serbest'
                    : 'Free'
                  : project.aspectRatio}
              </span>
              <ChevronUp className="w-2.5 h-2.5 text-cc-muted group-hover/stage-aspect:text-amber-600 dark:text-amber-400 transition-colors" />
            </button>
            <div className="absolute bottom-full right-0 pb-1.5 hidden group-hover/stage-aspect:block group-focus-within/stage-aspect:block z-50">
              <div className="w-48 bg-cc-surface border border-cc-strong rounded-lg shadow-2xl p-1.5 space-y-0.5">
                <div className="px-2 py-1 text-[9px] font-mono uppercase tracking-wider text-cc-muted">
                  {lang === 'tr' ? 'Ekran Ölçeği' : 'Aspect Ratio'}
                </div>
                {(
                  [
                    { id: '16:9' as AspectRatio, labelTr: '16:9 Yatay', labelEn: '16:9 Landscape', box: 'w-4 h-2.5' },
                    { id: '9:16' as AspectRatio, labelTr: '9:16 Dikey', labelEn: '9:16 Vertical', box: 'w-2.5 h-4' },
                    { id: '4:5' as AspectRatio, labelTr: '4:5 Sosyal', labelEn: '4:5 Portrait', box: 'w-3 h-3.5' },
                    { id: '1:1' as AspectRatio, labelTr: '1:1 Kare', labelEn: '1:1 Square', box: 'w-3 h-3' },
                    { id: 'free' as AspectRatio, labelTr: 'Serbest', labelEn: 'Free', box: 'w-3.5 h-3 border-dashed' },
                  ]
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => commitProject((prev) => ({ ...prev, aspectRatio: opt.id }))}
                    className={`w-full flex items-center justify-between gap-2 px-2 py-1.5 text-[11px] rounded transition-colors ${
                      project.aspectRatio === opt.id
                        ? 'bg-cc-hover text-cc-text font-semibold'
                        : 'text-cc-secondary hover:bg-cc-subtle hover:text-cc-text'
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <span className="w-4 flex items-center justify-center">
                        <span
                          className={`inline-block rounded-[2px] border ${opt.box} ${
                            project.aspectRatio === opt.id
                              ? 'border-[#E5A93C] bg-[#E5A93C]/20'
                              : 'border-[#71717A]'
                          }`}
                        />
                      </span>
                      <span>{lang === 'tr' ? opt.labelTr : opt.labelEn}</span>
                    </span>
                    {project.aspectRatio === opt.id && (
                      <Check className="w-3 h-3 text-amber-600 dark:text-amber-400" />
                    )}
                  </button>
                ))}
                <div className="my-1 border-t border-cc-border" />
                <button
                  type="button"
                  onClick={() => setCropOverlayOpen((v) => !v)}
                  className={`w-full flex items-center justify-between px-2 py-1.5 text-[11px] rounded transition-colors ${
                    cropOverlayOpen
                      ? 'bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 font-semibold'
                      : 'text-cc-secondary hover:bg-cc-subtle hover:text-cc-text'
                  }`}
                >
                  <span className="flex items-center gap-1.5">
                    <Crop className="w-3 h-3" />
                    {lang === 'tr' ? 'Kadraj Kutusu (C)' : 'Crop Overlay (C)'}
                  </span>
                  <span className="text-[9px] font-mono">
                    {cropOverlayOpen ? 'ON' : 'OFF'}
                  </span>
                </button>
              </div>
            </div>
          </div>

          {/* Hover-Upward Preview View & Frame Capture Options */}
          <div className="relative group/stage-view">
            <button
              type="button"
              className={`flex items-center gap-1 px-2 py-1 text-[10px] font-medium rounded border transition-colors ${
                splitCompare || showSafeMargins
                  ? 'bg-cc-hover border-[#E5A93C] text-amber-600 dark:text-amber-400'
                  : 'bg-cc-subtle border-cc-border text-cc-muted hover:text-cc-text hover:border-cc-strong'
              }`}
            >
              <Frame className="w-3 h-3" />
              <span>{lang === 'tr' ? 'Görünüm' : 'View'}</span>
              <ChevronUp className="w-2.5 h-2.5 text-cc-muted group-hover/stage-view:text-amber-600 dark:text-amber-400 transition-colors" />
            </button>
            <div className="absolute bottom-full right-0 pb-1.5 hidden group-hover/stage-view:block group-focus-within/stage-view:block z-50">
              <div className="w-48 bg-cc-surface border border-cc-strong rounded-lg shadow-2xl p-1.5 space-y-0.5">
                <div className="px-2 py-1 text-[9px] font-mono uppercase tracking-wider text-cc-muted">
                  {lang === 'tr' ? 'Önizleme Seçenekleri' : 'Preview Options'}
                </div>
                <button
                  type="button"
                  onClick={() => setSplitCompare((v) => !v)}
                  className={`w-full flex items-center justify-between px-2 py-1.5 text-[11px] rounded transition-colors ${
                    splitCompare
                      ? 'bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 font-semibold'
                      : 'text-cc-secondary hover:bg-cc-subtle hover:text-cc-text'
                  }`}
                >
                  <span className="flex items-center gap-1.5">
                    <Columns2 className="w-3 h-3" />
                    {t(lang, 'beforeAfter')}
                  </span>
                  <span className="text-[9px] font-mono text-cc-muted">\</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowSafeMargins((v) => !v)}
                  className={`w-full flex items-center justify-between px-2 py-1.5 text-[11px] rounded transition-colors ${
                    showSafeMargins
                      ? 'bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 font-semibold'
                      : 'text-cc-secondary hover:bg-cc-subtle hover:text-cc-text'
                  }`}
                >
                  <span className="flex items-center gap-1.5">
                    <Frame className="w-3 h-3" />
                    {t(lang, 'safeMargins')}
                  </span>
                  {showSafeMargins && <Check className="w-3 h-3 text-amber-600 dark:text-amber-400" />}
                </button>
                <div className="my-1 border-t border-cc-border" />
                <button
                  type="button"
                  onClick={handleExportFramePng}
                  className="w-full flex items-center gap-1.5 px-2 py-1.5 text-[11px] text-cc-secondary hover:bg-cc-subtle hover:text-cc-text rounded transition-colors"
                >
                  <Camera className="w-3 h-3 text-sky-700 dark:text-sky-300" />
                  {t(lang, 'exportFramePng')}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
