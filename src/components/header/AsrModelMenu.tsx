import React from 'react';
import { HARFIYEN_MODEL_SPECS } from '../../engine/localModelCatalog';
import { type Language, LocalModelId, type StudioSettings } from '../../types/studio';
import { Check } from 'lucide-react';

export interface AsrModelMenuProps {
  handleUpdateSettings: (patch: Partial<StudioSettings>) => void;
  lang: Language;
  setModelMenuOpen: React.Dispatch<React.SetStateAction<boolean>>;
  settings: StudioSettings;
  showToast: (msg: string) => void;
}

export function AsrModelMenu({
  handleUpdateSettings,
  lang,
  setModelMenuOpen,
  settings,
  showToast,
}: AsrModelMenuProps) {
  return (
    <div className="absolute right-0 top-full mt-1.5 w-72 bg-cc-surface border border-cc-strong rounded-lg shadow-2xl p-2 z-50 space-y-1">
      <p className="px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-cc-muted">
        {lang === 'tr' ? 'WHISPER & YAZIYA DÖKME MODELİ' : 'WHISPER & TRANSCRIPTION MODEL'}
      </p>
      {HARFIYEN_MODEL_SPECS.map((m) => (
        <button
          key={m.id}
          type="button"
          onClick={() => {
            handleUpdateSettings({ selectedModel: m.id as LocalModelId });
            setModelMenuOpen(false);
            showToast(
              lang === 'tr'
                ? `Model seçildi: ${m.name}`
                : `Selected model: ${m.name}`
            );
          }}
          className={`w-full text-left px-2.5 py-1.5 rounded-md flex items-center justify-between gap-2 transition-colors ${
            settings.selectedModel === m.id
              ? 'bg-cc-hover text-cc-text'
              : 'hover:bg-cc-subtle text-cc-secondary'
          }`}
        >
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <p className="text-xs font-medium truncate">{m.name}</p>
              {m.id === 'whisper_large_v3_turbo' && (
                <span className="px-1 py-px text-[9px] font-mono font-bold rounded bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 shrink-0">
                  TURBO
                </span>
              )}
            </div>
            <p className="text-[10px] text-cc-muted truncate">
              {m.sizeLabel} · {lang === 'tr' ? m.languagesTr : m.languagesEn}
            </p>
          </div>
          {settings.selectedModel === m.id && (
            <Check className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
          )}
        </button>
      ))}
    </div>
  );
}
