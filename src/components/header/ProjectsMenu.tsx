import React from 'react';
import {
  Download,
  FilePlus2,
  FileUp,
  FolderPlus,
  Moon,
  Save,
  Sparkles,
  Sun,
  Trash2,
} from 'lucide-react';
import { t } from '../../i18n/translations';
import { normalizeLoadedProject } from '../../app/projectFactory';
import { deleteLocalProject, listLocalProjects } from '../../engine/storageBridge';
import type { Language, ProjectState, StudioSettings } from '../../types/studio';

export interface ProjectsMenuProps {
  commitProject: (updater: (prev: ProjectState) => ProjectState, recordHistory?: boolean) => void;
  handleCloseAndClearProject: (customToast?: string) => void;
  handleExportHarfiyenFile: () => Promise<void>;
  handleMountFolder: () => Promise<void>;
  handleSaveProjectLocal: () => Promise<void>;
  handleUpdateSettings: (patch: Partial<StudioSettings>) => void;
  harfiyenImportRef: React.RefObject<HTMLInputElement | null>;
  lang: Language;
  projectRef: React.RefObject<ProjectState>;
  savedProjects: ProjectState[];
  setLang: React.Dispatch<React.SetStateAction<Language>>;
  setMagicOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setProjectsMenuOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setSavedProjects: React.Dispatch<React.SetStateAction<ProjectState[]>>;
  settings: StudioSettings;
  showToast: (msg: string) => void;
}

export function ProjectsMenu({
  commitProject,
  handleCloseAndClearProject,
  handleExportHarfiyenFile,
  handleMountFolder,
  handleSaveProjectLocal,
  handleUpdateSettings,
  harfiyenImportRef,
  lang,
  projectRef,
  savedProjects,
  setLang,
  setMagicOpen,
  setProjectsMenuOpen,
  setSavedProjects,
  settings,
  showToast,
}: ProjectsMenuProps) {
  return (
    <div className="absolute left-0 top-full mt-1.5 w-72 bg-cc-surface border border-cc-strong rounded-lg shadow-2xl p-2 z-50 space-y-1">
      <button
        type="button"
        onClick={() => {
          setProjectsMenuOpen(false);
          handleCloseAndClearProject(
            lang === 'tr' ? 'Yeni boş proje oluşturuldu.' : 'Created new empty project.'
          );
        }}
        className="w-full flex items-center gap-2 px-2.5 py-1.5 text-xs text-cc-secondary hover:bg-cc-hover rounded transition-colors"
      >
        <FilePlus2 className="w-3.5 h-3.5 text-[#2FB37E]" />
        {lang === 'tr' ? 'Yeni Boş Proje' : 'New Empty Project'}
      </button>

      <button
        type="button"
        onClick={() => {
          setProjectsMenuOpen(false);
          handleCloseAndClearProject();
        }}
        className="w-full flex items-center gap-2 px-2.5 py-1.5 text-xs text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:bg-rose-950/50 rounded transition-colors"
      >
        <Trash2 className="w-3.5 h-3.5 text-[#E5484D]" />
        {lang === 'tr' ? 'Projeyi Kapat / Temizle' : 'Close & Clear Project'}
      </button>

      <button
        type="button"
        onClick={() => {
          setProjectsMenuOpen(false);
          void handleSaveProjectLocal();
        }}
        className="w-full flex items-center gap-2 px-2.5 py-1.5 text-xs text-cc-secondary hover:bg-cc-hover rounded transition-colors"
      >
        <Save className="w-3.5 h-3.5 text-cc-accent-ink" />
        {lang === 'tr' ? 'Projeyi Kaydet (Ctrl+S)' : 'Save Project (Ctrl+S)'}
      </button>

      <button
        type="button"
        onClick={() => {
          setProjectsMenuOpen(false);
          void handleMountFolder();
        }}
        className="w-full flex items-center gap-2 px-2.5 py-1.5 text-xs text-cc-secondary hover:bg-cc-hover rounded transition-colors"
      >
        <FolderPlus className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
        {lang === 'tr' ? 'Yerel Klasör Bağla' : 'Mount Local Folder'}
      </button>

      <div className="grid grid-cols-2 gap-1 pt-1 border-t border-cc-border">
        <button
          type="button"
          onClick={() => {
            setProjectsMenuOpen(false);
            void handleExportHarfiyenFile();
          }}
          className="flex items-center justify-center gap-1 py-1.5 px-2 text-[11px] bg-cc-surface hover:bg-cc-hover border border-cc-border text-cc-secondary rounded"
        >
          <Download className="w-3 h-3 text-[#2FB37E]" />
          .clipcut {lang === 'tr' ? 'Kaydet' : 'Save'}
        </button>
        <button
          type="button"
          onClick={() => {
            setProjectsMenuOpen(false);
            harfiyenImportRef.current?.click();
          }}
          className="flex items-center justify-center gap-1 py-1.5 px-2 text-[11px] bg-cc-surface hover:bg-cc-hover border border-cc-border text-cc-secondary rounded"
        >
          <FileUp className="w-3 h-3 text-cc-accent-ink" />
          .clipcut {lang === 'tr' ? 'Aç' : 'Open'}
        </button>
      </div>

      <div className="pt-1 border-t border-cc-border flex items-center justify-between gap-1 px-1">
        <button
          type="button"
          onClick={() => {
            setProjectsMenuOpen(false);
            setMagicOpen(true);
          }}
          className="flex items-center gap-1 px-2 py-1 text-[11px] text-amber-600 dark:text-amber-400 hover:bg-cc-hover rounded"
        >
          <Sparkles className="w-3 h-3" />
          {t(lang, 'magicBtn')}
        </button>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() =>
              handleUpdateSettings({ theme: settings.theme === 'dark' ? 'light' : 'dark' })
            }
            title={settings.theme === 'dark' ? t(lang, 'themeLight') : t(lang, 'themeDark')}
            className="p-1.5 bg-cc-surface hover:bg-cc-hover text-cc-secondary border border-cc-border rounded"
          >
            {settings.theme === 'dark' ? (
              <Sun className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
            ) : (
              <Moon className="w-3.5 h-3.5 text-cc-accent-ink" />
            )}
          </button>
          <button
            type="button"
            onClick={() => setLang((l) => (l === 'tr' ? 'en' : 'tr'))}
            className="px-2 py-1 text-[11px] font-mono bg-cc-surface hover:bg-cc-hover text-cc-secondary border border-cc-border rounded"
          >
            {lang.toUpperCase()}
          </button>
        </div>
      </div>

      {/* Saved Local Projects with Direct Open & Delete */}
      {savedProjects.length > 0 && (
        <div className="pt-1.5 border-t border-cc-border space-y-1 max-h-44 overflow-y-auto">
          <p className="px-2 text-[10px] font-semibold uppercase tracking-wider text-cc-muted">
            {lang === 'tr' ? 'Kayıtlı Projeler' : 'Saved Projects'}
          </p>
          {savedProjects.map((sp) => (
            <div
              key={sp.id}
              className="flex items-center justify-between gap-1 px-2 py-1 rounded hover:bg-cc-hover group"
            >
              <button
                type="button"
                onClick={() => {
                  commitProject(() => normalizeLoadedProject(sp, lang));
                  setProjectsMenuOpen(false);
                  showToast(
                    lang === 'tr' ? `Proje açıldı: ${sp.name}` : `Opened: ${sp.name}`
                  );
                }}
                className="flex-1 text-left text-xs text-cc-secondary truncate hover:text-cc-text"
              >
                {sp.name}
              </button>
              <button
                type="button"
                onClick={async (e) => {
                  e.stopPropagation();
                  await deleteLocalProject(sp.id);
                  const list = await listLocalProjects();
                  setSavedProjects(list.map((r) => normalizeLoadedProject(r, lang)));
                  if (projectRef.current.id === sp.id) {
                    handleCloseAndClearProject(
                      lang === 'tr' ? 'Kayıtlı proje silindi.' : 'Saved project deleted.'
                    );
                  } else {
                    showToast(
                      lang === 'tr' ? `Silindi: ${sp.name}` : `Deleted: ${sp.name}`
                    );
                  }
                }}
                title={lang === 'tr' ? 'Kayıtlı projeyi sil' : 'Delete saved project'}
                className="p-1 text-cc-muted hover:text-[#E5484D] rounded"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
