import React, { useMemo, useState } from 'react';
import { Check, Layers, RotateCcw, SlidersHorizontal } from 'lucide-react';
import {
  VISUAL_FILTER_PRESETS,
  VisualFilterCategoryId,
  VisualFilterPresetId,
  matchVisualFilterPreset,
} from '../engine/effectsCatalog';
import { ColorGrade, Language } from '../types/studio';

export interface PresetFilterSelectorProps {
  lang: Language;
  currentColor?: ColorGrade;
  previewThumbUrl?: string;
  compact?: boolean;
  onSelectPreset: (presetId: VisualFilterPresetId, strength?: number, applyAllV1?: boolean) => void;
  onReset?: () => void;
  disabled?: boolean;
}

const FILTER_CATEGORIES: Array<{
  id: VisualFilterCategoryId;
  labelTr: string;
  labelEn: string;
}> = [
  { id: 'all', labelTr: 'Tümü', labelEn: 'All' },
  { id: 'cinema', labelTr: 'Sinema', labelEn: 'Cinema' },
  { id: 'warm', labelTr: 'Sıcak', labelEn: 'Warm' },
  { id: 'cool', labelTr: 'Serin', labelEn: 'Cool' },
  { id: 'vivid', labelTr: 'Canlı', labelEn: 'Vivid' },
  { id: 'mono', labelTr: 'Mono', labelEn: 'Mono' },
];

export const PresetFilterSelector: React.FC<PresetFilterSelectorProps> = ({
  lang,
  currentColor,
  previewThumbUrl,
  compact = false,
  onSelectPreset,
  onReset,
  disabled = false,
}) => {
  const [category, setCategory] = useState<VisualFilterCategoryId>('all');
  const [strength, setStrength] = useState<number>(1);
  const [selectedPresetId, setSelectedPresetId] = useState<VisualFilterPresetId | null>(null);

  const matchedPresetId = useMemo(
    () => matchVisualFilterPreset(currentColor),
    [currentColor]
  );
  const activePresetId = matchedPresetId ?? selectedPresetId ?? 'natural';

  const visiblePresets = useMemo(() => {
    if (category === 'all') return VISUAL_FILTER_PRESETS;
    return VISUAL_FILTER_PRESETS.filter(
      (p) => p.id === 'natural' || p.category === category
    );
  }, [category]);

  const handleApply = (presetId: VisualFilterPresetId, nextStrength = strength, applyAll = false) => {
    setSelectedPresetId(presetId);
    if (presetId === 'natural') {
      setStrength(1);
    }
    onSelectPreset(presetId, presetId === 'natural' ? 1 : nextStrength, applyAll);
  };

  return (
    <div className={compact ? 'space-y-2.5' : 'space-y-3'}>
      {/* Header row with Reset */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <SlidersHorizontal className="w-3.5 h-3.5 text-cc-accent-ink shrink-0" />
          <span className="text-[11px] font-semibold text-cc-text truncate">
            {lang === 'tr' ? 'Hazır Görsel Filtreler' : 'Preset Visual Filters'}
          </span>
        </div>
        <button
          type="button"
          disabled={disabled}
          onClick={() => {
            setSelectedPresetId('natural');
            setStrength(1);
            if (onReset) onReset();
            else onSelectPreset('natural', 1, false);
          }}
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-cc-border bg-cc-subtle hover:bg-cc-hover hover:border-cc-strong text-[10px] font-medium text-cc-secondary hover:text-cc-text disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
        >
          <RotateCcw className="w-2.5 h-2.5" />
          {lang === 'tr' ? 'Sıfırla' : 'Reset'}
        </button>
      </div>

      {/* Category Filter Tabs */}
      <div className="flex items-center gap-1 overflow-x-auto no-scrollbar pb-0.5">
        {FILTER_CATEGORIES.map((cat) => {
          const isActive = category === cat.id;
          return (
            <button
              key={cat.id}
              type="button"
              onClick={() => setCategory(cat.id)}
              className={`px-2 py-1 rounded-md text-[10px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                isActive
                  ? 'bg-cc-accent-soft text-cc-accent-ink font-semibold'
                  : 'bg-cc-subtle text-cc-muted hover:text-cc-text'
              }`}
            >
              {lang === 'tr' ? cat.labelTr : cat.labelEn}
            </button>
          );
        })}
      </div>

      {/* Preset Cards Grid with Smooth Hover Scale & Shadow Transitions */}
      <div className={compact ? 'grid grid-cols-2 gap-1.5' : 'grid grid-cols-2 gap-2'}>
        {visiblePresets.map((preset) => {
          const isActive = activePresetId === preset.id;
          return (
            <button
              key={preset.id}
              type="button"
              disabled={disabled}
              onClick={() => handleApply(preset.id, strength, false)}
              title={lang === 'tr' ? preset.descTr : preset.descEn}
              aria-pressed={isActive}
              className={`group cc-hover-lift rounded-lg border overflow-hidden text-left disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cc-accent ${
                isActive
                  ? 'border-cc-accent ring-1 ring-cc-accent bg-cc-accent-soft/20'
                  : 'border-cc-border bg-cc-surface hover:border-cc-strong'
              }`}
            >
              <div className="relative w-full aspect-[16/9] bg-[#0B0D12] overflow-hidden">
                {previewThumbUrl ? (
                  <img
                    src={previewThumbUrl}
                    alt={lang === 'tr' ? preset.labelTr : preset.labelEn}
                    referrerPolicy="no-referrer"
                    draggable={false}
                    style={{ filter: preset.cssFilter === 'none' ? undefined : preset.cssFilter }}
                    className="w-full h-full object-cover transition-transform duration-200 ease-out group-hover:scale-105"
                  />
                ) : (
                  <div
                    style={{
                      background: preset.swatch,
                      filter: preset.cssFilter === 'none' ? undefined : preset.cssFilter,
                    }}
                    className="w-full h-full transition-transform duration-200 ease-out group-hover:scale-105 relative"
                  >
                    <div className="absolute inset-0 bg-gradient-to-tr from-black/45 via-transparent to-white/20" />
                  </div>
                )}

                <span
                  style={{ background: preset.swatch }}
                  aria-hidden="true"
                  className="absolute bottom-1 right-1 w-3 h-3 rounded-full border border-white/80 shadow-xs"
                />

                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute top-1 right-1 w-4 h-4 rounded-full bg-cc-accent text-[#051316] flex items-center justify-center shadow"
                  >
                    <Check className="w-2.5 h-2.5 stroke-[3]" />
                  </span>
                )}
              </div>

              <div className="px-2 py-1.5 bg-cc-surface">
                <p className="text-[10.5px] font-semibold text-cc-text truncate">
                  {lang === 'tr' ? preset.labelTr : preset.labelEn}
                </p>
                {!compact && (
                  <p className="text-[9.5px] text-cc-muted truncate mt-0.5">
                    {lang === 'tr' ? preset.descTr : preset.descEn}
                  </p>
                )}
              </div>
            </button>
          );
        })}
      </div>

      {/* Filter Strength Slider + Apply to All V1 */}
      <div className="pt-2 border-t border-cc-border space-y-2">
        <div className="flex items-center gap-2">
          <span className="text-[10px] text-cc-muted whitespace-nowrap">
            {lang === 'tr' ? 'Filtre Gücü' : 'Strength'}
          </span>
          <input
            type="range"
            min={0.2}
            max={1}
            step={0.05}
            disabled={disabled || activePresetId === 'natural'}
            value={strength}
            onChange={(e) => {
              const next = parseFloat(e.target.value);
              setStrength(next);
              if (activePresetId !== 'natural') {
                handleApply(activePresetId, next, false);
              }
            }}
            className="studio-slider flex-1 disabled:opacity-40"
          />
          <span className="text-[10px] font-mono tabular-nums text-cc-text w-8 text-right">
            {Math.round(strength * 100)}%
          </span>
        </div>

        <button
          type="button"
          disabled={disabled}
          onClick={() => handleApply(activePresetId, strength, true)}
          className="w-full cc-hover-lift inline-flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded-lg border border-cc-border bg-cc-subtle hover:bg-cc-hover hover:border-cc-strong text-[10.5px] font-medium text-cc-text disabled:opacity-40 whitespace-nowrap"
        >
          <Layers className="w-3 h-3 text-cc-accent-ink shrink-0" />
          {lang === 'tr' ? 'Filtreyi Tüm V1 Kliplerine Uygula' : 'Apply Filter to All V1 Clips'}
        </button>
      </div>
    </div>
  );
};
