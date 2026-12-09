import React from 'react';
import {
  Camera,
  Clapperboard,
  Columns2,
  Crop,
  Sparkles,
} from 'lucide-react';
import { t } from '../../i18n/translations';
import type { Language, MediaAsset } from '../../types/studio';

export interface StageActionBarProps {
  assets: MediaAsset[];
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
  return (
    <>
      <div className="absolute top-3 left-1/2 -translate-x-1/2 z-30 flex items-center gap-1 px-2 py-1 rounded-xl bg-cc-surface border border-cc-border shadow-sm">
        <button
          type="button"
          onClick={() => setMagicOpen(true)}
          className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium text-cc-text hover:bg-cc-subtle transition-colors whitespace-nowrap"
        >
          <Sparkles className="w-3.5 h-3.5 text-cc-accent-ink" />
          <span>{lang === 'tr' ? 'Yapay zekâ ile düzenleyin' : 'Edit with AI'}</span>
        </button>
        <div className="h-4 w-px bg-cc-border mx-0.5" />
        <button
          type="button"
          onClick={() => setCropOverlayOpen((v) => !v)}
          title={lang === 'tr' ? 'Akıllı Kadraj / Kırpma (C)' : 'Smart Framing / Crop (C)'}
          className={`p-1.5 rounded-lg transition-colors ${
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
          className={`p-1.5 rounded-lg transition-colors ${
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
          className={`p-1.5 rounded-lg transition-colors ${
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
          className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-cc-subtle hover:bg-cc-accent-soft border border-cc-border hover:border-cc-accent text-[11px] font-medium text-cc-text hover:text-cc-accent-ink transition-colors whitespace-nowrap"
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
