import React, { useState } from 'react';
import { Bookmark, Check, Layers, Plus, Trash2 } from 'lucide-react';
import type { Language, TimelineClip } from '../types/studio';
import {
  CustomClipPreset,
  buildClipPatchFromCustomPreset,
  createCustomPresetFromClip,
  deleteCustomPreset,
  loadCustomPresets,
  saveCustomPreset,
} from '../engine/customPresets';

interface CustomPresetsPanelProps {
  lang: Language;
  selectedClip: TimelineClip;
  onApplyToSelected: (clipId: string, patch: Partial<TimelineClip>) => void;
  onApplyToAllV1?: (preset: CustomClipPreset) => void;
}

export const CustomPresetsPanel: React.FC<CustomPresetsPanelProps> = ({
  lang,
  selectedClip,
  onApplyToSelected,
  onApplyToAllV1,
}) => {
  const tr = lang === 'tr';
  const [presets, setPresets] = useState<CustomClipPreset[]>(() => loadCustomPresets());
  const [nameInput, setNameInput] = useState('');
  const [includeMotion, setIncludeMotion] = useState(true);
  const [justSavedId, setJustSavedId] = useState<string | null>(null);

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const label =
      nameInput.trim() ||
      (tr ? `Reels Şablon ${presets.length + 1}` : `Reels Preset ${presets.length + 1}`);
    const preset = createCustomPresetFromClip(label, selectedClip, includeMotion);
    setPresets((prev) => saveCustomPreset(prev, preset));
    setNameInput('');
    setJustSavedId(preset.id);
    setTimeout(() => setJustSavedId((cur) => (cur === preset.id ? null : cur)), 1500);
  };

  const handleDelete = (id: string) => {
    setPresets((prev) => deleteCustomPreset(prev, id));
  };

  return (
    <div className="space-y-2.5 pt-2.5 border-t border-cc-border" data-testid="custom-presets-panel">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1.5">
          <Bookmark className="w-3.5 h-3.5 text-cc-accent-ink" />
          <span className="text-[11px] font-semibold text-cc-text">
            {tr ? 'Kayıtlı Özel Şablonlarım' : 'My Custom Presets'}
          </span>
        </div>
        <span className="text-[10px] font-mono text-cc-muted">{presets.length}</span>
      </div>

      {/* Save Current Clip Look as Reusable Preset */}
      <form onSubmit={handleSave} className="space-y-1.5">
        <div className="flex items-center gap-1.5">
          <input
            type="text"
            value={nameInput}
            onChange={(e) => setNameInput(e.target.value)}
            placeholder={tr ? 'Şablon adı (örn: Reels Vurgu)...' : 'Preset name (e.g. Reels Look)...'}
            className="flex-1 min-w-0 bg-cc-canvas border border-cc-border focus:border-cc-accent rounded-lg px-2 py-1 text-[11px] text-cc-text placeholder:text-cc-muted focus:outline-none"
          />
          <button
            type="submit"
            className="px-2.5 py-1 rounded-lg bg-cc-cta hover:bg-cc-cta-hover text-cc-cta-text text-[11px] font-semibold flex items-center gap-1 shrink-0"
          >
            <Plus className="w-3 h-3" />
            {tr ? 'Kaydet' : 'Save'}
          </button>
        </div>
        <label className="flex items-center gap-1.5 text-[10px] text-cc-muted cursor-pointer">
          <input
            type="checkbox"
            checked={includeMotion}
            onChange={(e) => setIncludeMotion(e.target.checked)}
            className="accent-cc-accent"
          />
          <span>
            {tr
              ? 'Renk, efekt ve geçişlerle birlikte ölçek/keyframe hareketini de kaydet'
              : 'Include scale & keyframe motion along with color, effect & transitions'}
          </span>
        </label>
      </form>

      {/* Saved Custom Presets List */}
      {presets.length === 0 ? (
        <p className="text-[10.5px] text-cc-muted leading-relaxed">
          {tr
            ? 'Bu klibin renk, efekt, geçiş ve hareket ayarlarını tek tıkla tekrar kullanmak için şablon olarak kaydet.'
            : 'Save this clip’s color, effect, transitions, and motion as a reusable 1-click template.'}
        </p>
      ) : (
        <div className="space-y-1.5 max-h-44 overflow-y-auto pr-0.5">
          {presets.map((preset) => (
            <div
              key={preset.id}
              className="flex items-center justify-between gap-1.5 px-2 py-1.5 rounded-lg border border-cc-border bg-cc-subtle/70 hover:border-cc-strong transition-colors"
            >
              <button
                type="button"
                onClick={() =>
                  onApplyToSelected(
                    selectedClip.id,
                    buildClipPatchFromCustomPreset(preset, selectedClip.duration)
                  )
                }
                className="flex-1 min-w-0 text-left"
                title={tr ? 'Seçili klibe uygula' : 'Apply to selected clip'}
              >
                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] font-medium text-cc-text truncate">
                    {preset.name}
                  </span>
                  {justSavedId === preset.id && (
                    <Check className="w-3 h-3 text-cc-success shrink-0" />
                  )}
                </div>
                <span className="text-[9.5px] text-cc-muted block truncate">
                  {[
                    preset.color.lut !== 'none' ? preset.color.lut : null,
                    preset.videoEffect && preset.videoEffect !== 'none' ? preset.videoEffect : null,
                    preset.transformKeyframes?.length
                      ? `${preset.transformKeyframes.length} KF`
                      : null,
                  ]
                    .filter(Boolean)
                    .join(' · ') || (tr ? 'Renk & Stil' : 'Color & Style')}
                </span>
              </button>

              <div className="flex items-center gap-1 shrink-0">
                {onApplyToAllV1 && (
                  <button
                    type="button"
                    onClick={() => onApplyToAllV1(preset)}
                    title={tr ? 'Tüm V1 kliplerine uygula' : 'Apply to all V1 clips'}
                    className="p-1 rounded border border-cc-border text-cc-muted hover:text-cc-accent-ink hover:border-cc-accent transition-colors"
                  >
                    <Layers className="w-3 h-3" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleDelete(preset.id)}
                  title={tr ? 'Şablonu sil' : 'Delete preset'}
                  className="p-1 rounded border border-cc-border text-cc-muted hover:text-cc-danger transition-colors"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
