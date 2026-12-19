import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Camera,
  Clapperboard,
  Columns2,
  Crop,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';
import { t } from '../../i18n/translations';
import {
  VISUAL_FILTER_PRESETS,
  VisualFilterPresetId,
  matchVisualFilterPreset,
} from '../../engine/effectsCatalog';
import { PresetFilterSelector } from '../PresetFilterSelector';
import type { ColorGrade, Language, MediaAsset } from '../../types/studio';

export interface StageActionBarProps {
  assets: MediaAsset[];
  activeClipColor?: ColorGrade;
  activeClipThumbUrl?: string;
  hasVisualClip?: boolean;
  onApplyVisualFilterPreset?: (
    presetId: VisualFilterPresetId,
    strength?: number,
    applyAllV1?: boolean
  ) => void;
  cropOverlayOpen: boolean;
  directorOverlayEnabled: boolean;
  directorPanelOpen: boolean;
  handleCaptureFrameToLibrary: () => Promise<void>;
  lang: Language;
  setCropOverlayOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setDirectorPanelOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setMagicOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setSplitCompare: React.Dispatch<React.SetStateAction<boolean>>;
  splitCompare: boolean;
}

export function StageActionBar({
  assets,
  activeClipColor,
  activeClipThumbUrl,
  hasVisualClip = false,
  onApplyVisualFilterPreset,
  cropOverlayOpen,
  directorOverlayEnabled,
  directorPanelOpen,
  handleCaptureFrameToLibrary,
  lang,
  setCropOverlayOpen,
  setDirectorPanelOpen,
  setMagicOpen,
  setSplitCompare,
  splitCompare,
}: StageActionBarProps) {
  const [filterMenuOpen, setFilterMenuOpen] = useState(false);
  const filterMenuRef = useRef<HTMLDivElement>(null);
  const filterPopoverRef = useRef<HTMLDivElement>(null);
  const [popoverCoords, setPopoverCoords] = useState<{
    top: number;
    left: number;
    maxHeight: number;
  } | null>(null);

  const updatePopoverPosition = useCallback(() => {
    const triggerEl = filterMenuRef.current;
    if (!triggerEl) return;
    const rect = triggerEl.getBoundingClientRect();
    const popoverWidth = 310;
    const margin = 12;
    const centeredLeft = rect.left + rect.width / 2 - popoverWidth / 2;
    const left = Math.max(
      margin,
      Math.min(window.innerWidth - popoverWidth - margin, centeredLeft)
    );
    const top = Math.round(rect.bottom + 8);
    const maxHeight = Math.max(220, Math.min(window.innerHeight * 0.72, window.innerHeight - top - 16));
    setPopoverCoords({ top, left, maxHeight });
  }, []);

  useLayoutEffect(() => {
    if (!filterMenuOpen) return;
    updatePopoverPosition();
  }, [filterMenuOpen, updatePopoverPosition]);

  useEffect(() => {
    if (!filterMenuOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      const inTrigger = filterMenuRef.current?.contains(target) ?? false;
      const inPopover = filterPopoverRef.current?.contains(target) ?? false;
      if (!inTrigger && !inPopover) {
        setFilterMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFilterMenuOpen(false);
    };
    window.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', updatePopoverPosition);
    window.addEventListener('scroll', updatePopoverPosition, true);
    return () => {
      window.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', updatePopoverPosition);
      window.removeEventListener('scroll', updatePopoverPosition, true);
    };
  }, [filterMenuOpen, updatePopoverPosition]);

  const activePreset = useMemo(() => {
    const id = matchVisualFilterPreset(activeClipColor);
    if (!id || id === 'natural') return null;
    return VISUAL_FILTER_PRESETS.find((p) => p.id === id) ?? null;
  }, [activeClipColor]);

  const capturedFrameCount = useMemo(
    () => assets.filter((a) => a.capturedKind === 'frame_capture').length,
    [assets]
  );

  const tooltipClass =
    'pointer-events-none absolute top-full left-1/2 -translate-x-1/2 mt-2 px-2 py-1 rounded-md bg-cc-surface border border-cc-strong text-[10.5px] font-medium text-cc-text shadow-lg whitespace-nowrap opacity-0 translate-y-0.5 group-hover:opacity-100 group-hover:translate-y-0 group-focus-within:opacity-100 transition-all duration-150 z-40';

  const aiLabel = lang === 'tr' ? 'Yapay zekâ ile düzenleyin' : 'Edit with AI';
  const filterLabel = activePreset
    ? `${lang === 'tr' ? 'Filtreler' : 'Filters'}: ${lang === 'tr' ? activePreset.labelTr : activePreset.labelEn}`
    : lang === 'tr'
      ? 'Hazır Filtreler'
      : 'Preset Filters';
  const cropLabel = lang === 'tr' ? 'Akıllı Kadraj / Kırpma (C)' : 'Smart Framing / Crop (C)';
  const directorLabel =
    lang === 'tr' ? 'Yönetmen HUD & Skorboard OCR' : 'Director HUD & Scoreboard OCR';
  const compareLabel = t(lang, 'beforeAfter');
  const captureLabel =
    lang === 'tr'
      ? 'Kare Yakala (Kütüphaneye ekle)'
      : 'Capture Frame (Save to Library)';

  return (
    <>
      <div className="absolute top-3 left-1/2 -translate-x-1/2 z-30 flex items-center gap-1 px-1.5 py-1 rounded-xl bg-cc-surface border border-cc-border shadow-sm">
        <div className="relative group">
          <button
            type="button"
            onClick={() => setMagicOpen(true)}
            aria-label={aiLabel}
            title={aiLabel}
            className="cc-hover-lift p-1.5 rounded-lg text-cc-accent-ink hover:bg-cc-subtle transition-colors"
          >
            <Sparkles className="w-3.5 h-3.5" />
          </button>
          <span role="tooltip" className={tooltipClass}>
            {aiLabel}
          </span>
        </div>

        <div className="h-4 w-px bg-cc-border mx-0.5" />

        {/* Instant Visual Preset Filter Selector */}
        {onApplyVisualFilterPreset && (
          <div ref={filterMenuRef} className="relative group">
            <button
              type="button"
              onClick={() => setFilterMenuOpen((v) => !v)}
              aria-expanded={filterMenuOpen}
              aria-label={filterLabel}
              title={filterLabel}
              className={`cc-hover-lift relative p-1.5 rounded-lg transition-colors ${
                filterMenuOpen || activePreset
                  ? 'bg-cc-accent-soft text-cc-accent-ink'
                  : 'text-cc-secondary hover:text-cc-text hover:bg-cc-subtle'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
              {activePreset && (
                <span
                  aria-hidden="true"
                  style={{ background: activePreset.swatch }}
                  className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full border border-cc-surface"
                />
              )}
            </button>
            {!filterMenuOpen && (
              <span role="tooltip" className={tooltipClass}>
                {filterLabel}
              </span>
            )}

            {filterMenuOpen &&
              popoverCoords &&
              typeof document !== 'undefined' &&
              createPortal(
                <div
                  ref={filterPopoverRef}
                  style={{
                    top: `${popoverCoords.top}px`,
                    left: `${popoverCoords.left}px`,
                    maxHeight: `${popoverCoords.maxHeight}px`,
                  }}
                  className="fixed w-[310px] overflow-y-auto rounded-xl bg-cc-surface border border-cc-strong shadow-2xl p-3 z-[200]"
                >
                  <PresetFilterSelector
                    lang={lang}
                    compact
                    currentColor={activeClipColor}
                    previewThumbUrl={activeClipThumbUrl}
                    onSelectPreset={(presetId, strength, applyAllV1) => {
                      onApplyVisualFilterPreset(presetId, strength, applyAllV1);
                    }}
                    onReset={() => onApplyVisualFilterPreset('natural', 1, false)}
                  />
                  {!hasVisualClip && (
                    <p className="mt-2 text-[10px] text-cc-muted text-center">
                      {lang === 'tr'
                        ? 'Seçili filtre önizlemeye uygulanır ve ekleyeceğiniz ilk klibe otomatik aktarılır.'
                        : 'Selected filter previews live and auto-applies to your next added clip.'}
                    </p>
                  )}
                </div>,
                document.body
              )}
          </div>
        )}

        <div className="relative group">
          <button
            type="button"
            onClick={() => setCropOverlayOpen((v) => !v)}
            aria-label={cropLabel}
            title={cropLabel}
            className={`cc-hover-lift p-1.5 rounded-lg transition-colors ${
              cropOverlayOpen
                ? 'bg-cc-accent-soft text-cc-accent-ink'
                : 'text-cc-secondary hover:text-cc-text hover:bg-cc-subtle'
            }`}
          >
            <Crop className="w-3.5 h-3.5" />
          </button>
          <span role="tooltip" className={tooltipClass}>
            {cropLabel}
          </span>
        </div>

        <div className="relative group">
          <button
            type="button"
            onClick={() => setDirectorPanelOpen((v) => !v)}
            aria-label={directorLabel}
            title={directorLabel}
            className={`cc-hover-lift p-1.5 rounded-lg transition-colors ${
              directorPanelOpen || directorOverlayEnabled
                ? 'bg-cc-accent-soft text-cc-accent-ink'
                : 'text-cc-secondary hover:text-cc-text hover:bg-cc-subtle'
            }`}
          >
            <Clapperboard className="w-3.5 h-3.5" />
          </button>
          <span role="tooltip" className={tooltipClass}>
            {directorLabel}
          </span>
        </div>

        <div className="relative group">
          <button
            type="button"
            onClick={() => setSplitCompare((v) => !v)}
            aria-label={compareLabel}
            title={compareLabel}
            className={`cc-hover-lift p-1.5 rounded-lg transition-colors ${
              splitCompare
                ? 'bg-cc-accent-soft text-cc-accent-ink'
                : 'text-cc-secondary hover:text-cc-text hover:bg-cc-subtle'
            }`}
          >
            <Columns2 className="w-3.5 h-3.5" />
          </button>
          <span role="tooltip" className={tooltipClass}>
            {compareLabel}
          </span>
        </div>

        <div className="h-4 w-px bg-cc-border mx-0.5" />

        <div className="relative group">
          <button
            type="button"
            onClick={() => void handleCaptureFrameToLibrary()}
            aria-label={captureLabel}
            title={captureLabel}
            className="cc-hover-lift relative p-1.5 rounded-lg text-cc-accent-ink hover:bg-cc-accent-soft transition-colors"
          >
            <Camera className="w-3.5 h-3.5" />
            {capturedFrameCount > 0 && (
              <span className="absolute -top-1 -right-1 min-w-[14px] h-[14px] px-0.5 rounded-full bg-cc-accent text-[#051316] text-[8.5px] font-mono font-bold tabular-nums leading-[14px] text-center">
                {capturedFrameCount}
              </span>
            )}
          </button>
          <span role="tooltip" className={tooltipClass}>
            {captureLabel}
          </span>
        </div>
      </div>
    </>
  );
}
