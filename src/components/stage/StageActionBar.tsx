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

  return (
    <>
      <div className="absolute top-3 left-1/2 -translate-x-1/2 z-30 flex items-center gap-1 px-2 py-1 rounded-xl bg-cc-surface border border-cc-border shadow-sm">
        <button
          type="button"
          onClick={() => setMagicOpen(true)}
          className="cc-hover-lift flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium text-cc-text hover:bg-cc-subtle whitespace-nowrap"
        >
          <Sparkles className="w-3.5 h-3.5 text-cc-accent-ink" />
          <span>{lang === 'tr' ? 'Yapay zekâ ile düzenleyin' : 'Edit with AI'}</span>
        </button>
        <div className="h-4 w-px bg-cc-border mx-0.5" />

        {/* Instant Visual Preset Filter Selector */}
        {onApplyVisualFilterPreset && (
          <div ref={filterMenuRef} className="relative">
            <button
              type="button"
              onClick={() => setFilterMenuOpen((v) => !v)}
              aria-expanded={filterMenuOpen}
              title={
                lang === 'tr'
                  ? 'Anlık görsel ayarlar için hazır filtre seçici'
                  : 'Preset filter selector for instant visual adjustments'
              }
              className={`cc-hover-lift flex items-center gap-1.5 px-2 py-1 rounded-lg text-[11px] font-medium whitespace-nowrap ${
                filterMenuOpen || activePreset
                  ? 'bg-cc-accent-soft text-cc-accent-ink border border-cc-accent/40'
                  : 'text-cc-secondary hover:text-cc-text hover:bg-cc-subtle border border-transparent'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
              {activePreset && (
                <span
                  aria-hidden="true"
                  style={{ background: activePreset.swatch }}
                  className="w-2.5 h-2.5 rounded-full border border-white/70 shrink-0"
                />
              )}
              <span className="max-w-[96px] truncate">
                {activePreset
                  ? lang === 'tr'
                    ? activePreset.labelTr
                    : activePreset.labelEn
                  : lang === 'tr'
                    ? 'Filtreler'
                    : 'Filters'}
              </span>
            </button>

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

        <button
          type="button"
          onClick={() => setCropOverlayOpen((v) => !v)}
          title={lang === 'tr' ? 'Akıllı Kadraj / Kırpma (C)' : 'Smart Framing / Crop (C)'}
          className={`cc-hover-lift p-1.5 rounded-lg ${
            cropOverlayOpen
              ? 'bg-cc-accent-soft text-cc-accent-ink'
              : 'text-cc-secondary hover:text-cc-text hover:bg-cc-subtle'
          }`}
        >
          <Crop className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => setDirectorPanelOpen((v) => !v)}
          title={lang === 'tr' ? 'Yönetmen HUD & Skorboard OCR' : 'Director HUD & Scoreboard OCR'}
          className={`cc-hover-lift p-1.5 rounded-lg ${
            directorPanelOpen || directorOverlayEnabled
              ? 'bg-cc-accent-soft text-cc-accent-ink'
              : 'text-cc-secondary hover:text-cc-text hover:bg-cc-subtle'
          }`}
        >
          <Clapperboard className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => setSplitCompare((v) => !v)}
          title={t(lang, 'beforeAfter')}
          className={`cc-hover-lift p-1.5 rounded-lg ${
            splitCompare
              ? 'bg-cc-accent-soft text-cc-accent-ink'
              : 'text-cc-secondary hover:text-cc-text hover:bg-cc-subtle'
          }`}
        >
          <Columns2 className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => void handleCaptureFrameToLibrary()}
          title={
            lang === 'tr'
              ? 'Önemli anı yakala ve Görüntü Kütüphanesine (Assets) ekle'
              : 'Capture current video frame into Image Library (Assets)'
          }
          className="cc-hover-lift flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-cc-subtle hover:bg-cc-accent-soft border border-cc-border hover:border-cc-accent text-[11px] font-medium text-cc-text hover:text-cc-accent-ink whitespace-nowrap"
        >
          <Camera className="w-3.5 h-3.5 text-cc-accent-ink" />
          <span>{lang === 'tr' ? 'Kare Yakala' : 'Capture Frame'}</span>
          {assets.filter((a) => a.capturedKind === 'frame_capture').length > 0 && (
            <span className="px-1 py-px rounded bg-cc-accent text-[#051316] text-[9px] font-mono font-bold tabular-nums leading-none">
              {assets.filter((a) => a.capturedKind === 'frame_capture').length}
            </span>
          )}
        </button>
      </div>
    </>
  );
}
