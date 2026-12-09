import React from 'react';
import {
  Clapperboard,
  Globe,
  Keyboard,
  Moon,
  PanelLeft,
  PanelRight,
  Settings,
  Sun,
} from 'lucide-react';
import { t } from '../../i18n/translations';
import type { Language, StudioSettings } from '../../types/studio';
import type { SettingsTab } from '../SettingsModal';

export interface OverflowMenuProps {
  handleUpdateSettings: (patch: Partial<StudioSettings>) => void;
  lang: Language;
  leftDrawerOpen: boolean;
  rightDrawerOpen: boolean;
  setLang: React.Dispatch<React.SetStateAction<Language>>;
  setLeftDrawerOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setOverflowMenuOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setRightDrawerOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setSettingsInitialTab: React.Dispatch<React.SetStateAction<SettingsTab>>;
  setSettingsOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setTrailerOpen: React.Dispatch<React.SetStateAction<boolean>>;
  settings: StudioSettings;
}

export function OverflowMenu({
  handleUpdateSettings,
  lang,
  leftDrawerOpen,
  rightDrawerOpen,
  setLang,
  setLeftDrawerOpen,
  setOverflowMenuOpen,
  setRightDrawerOpen,
  setSettingsInitialTab,
  setSettingsOpen,
  setTrailerOpen,
  settings,
}: OverflowMenuProps) {
  return (
    <div className="absolute right-0 top-full mt-1.5 w-60 bg-cc-surface border border-cc-border rounded-xl shadow-xl p-1.5 z-50 space-y-1 text-xs">
      {/* Workspace Controls */}
      <p className="px-2.5 pt-1 pb-0.5 text-[10px] font-medium text-cc-muted">
        {lang === 'tr' ? 'Çalışma Alanı' : 'Workspace'}
      </p>
      <button
        type="button"
        onClick={() => {
          setLeftDrawerOpen((v) => !v);
          setOverflowMenuOpen(false);
        }}
        className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-cc-text hover:bg-cc-subtle transition-colors"
      >
        <span className="flex items-center gap-2">
          <PanelLeft className="w-3.5 h-3.5 text-cc-muted" />
          {lang === 'tr' ? 'Sol kenar çubuğu' : 'Left sidebar'}
        </span>
        <span className="text-[10px] font-mono text-cc-accent-ink">
          {leftDrawerOpen ? (lang === 'tr' ? 'Açık' : 'On') : (lang === 'tr' ? 'Gizli' : 'Off')}
        </span>
      </button>
      <button
        type="button"
        onClick={() => {
          setRightDrawerOpen((v) => !v);
          setOverflowMenuOpen(false);
        }}
        className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-cc-text hover:bg-cc-subtle transition-colors"
      >
        <span className="flex items-center gap-2">
          <PanelRight className="w-3.5 h-3.5 text-cc-muted" />
          {lang === 'tr' ? 'Sağ denetçi paneli' : 'Right inspector'}
        </span>
        <span className="text-[10px] font-mono text-cc-accent-ink">
          {rightDrawerOpen ? (lang === 'tr' ? 'Açık' : 'On') : (lang === 'tr' ? 'Gizli' : 'Off')}
        </span>
      </button>
      <button
        type="button"
        onClick={() => {
          setOverflowMenuOpen(false);
          setTrailerOpen(true);
        }}
        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-cc-text hover:bg-cc-subtle transition-colors"
      >
        <Clapperboard className="w-3.5 h-3.5 text-cc-accent-ink" />
        {t(lang, 'directorBtn')}
      </button>

      {/* Preferences: Language, Theme, Shortcuts, Settings */}
      <div className="my-1 border-t border-cc-border" />
      <p className="px-2.5 pt-0.5 pb-0.5 text-[10px] font-medium text-cc-muted">
        {lang === 'tr' ? 'Ayarlar' : 'Settings'}
      </p>
      <button
        type="button"
        onClick={() => setLang((l) => (l === 'tr' ? 'en' : 'tr'))}
        className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-cc-text hover:bg-cc-subtle transition-colors"
      >
        <span className="flex items-center gap-2">
          <Globe className="w-3.5 h-3.5 text-cc-muted" />
          {lang === 'tr' ? 'Dil: Türkçe' : 'Language: English'}
        </span>
        <span className="text-[10px] font-mono font-semibold text-cc-accent-ink">
          {lang === 'tr' ? 'TR → EN' : 'EN → TR'}
        </span>
      </button>
      <button
        type="button"
        onClick={() =>
          handleUpdateSettings({
            theme: settings.theme === 'dark' ? 'light' : 'dark',
          })
        }
        className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-cc-text hover:bg-cc-subtle transition-colors"
      >
        <span className="flex items-center gap-2">
          {settings.theme === 'dark' ? (
            <Sun className="w-3.5 h-3.5 text-cc-warning" />
          ) : (
            <Moon className="w-3.5 h-3.5 text-cc-accent-ink" />
          )}
          {lang === 'tr' ? 'Tema' : 'Theme'}
        </span>
        <span className="text-[10px] font-medium text-cc-muted">
          {settings.theme === 'dark'
            ? lang === 'tr'
              ? 'Koyu → Açık'
              : 'Dark → Light'
            : lang === 'tr'
              ? 'Açık → Koyu'
              : 'Light → Dark'}
        </span>
      </button>
      <button
        type="button"
        onClick={() => {
          setOverflowMenuOpen(false);
          setSettingsInitialTab('shortcuts');
          setSettingsOpen(true);
        }}
        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-cc-text hover:bg-cc-subtle transition-colors"
      >
        <Keyboard className="w-3.5 h-3.5 text-cc-muted" />
        {lang === 'tr' ? 'Klavye Kısayolları' : 'Keyboard Shortcuts'}
      </button>
      <button
        type="button"
        onClick={() => {
          setOverflowMenuOpen(false);
          setSettingsInitialTab('models');
          setSettingsOpen(true);
        }}
        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-cc-text hover:bg-cc-subtle transition-colors"
      >
        <Settings className="w-3.5 h-3.5 text-cc-muted" />
        {lang === 'tr' ? 'Tüm Stüdyo Ayarları' : 'All Studio Settings'}
      </button>
    </div>
  );
}
