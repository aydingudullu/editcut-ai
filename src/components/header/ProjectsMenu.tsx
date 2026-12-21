import React, { useState } from 'react';
import {
  Cloud,
  CloudUpload,
  Download,
  FilePlus2,
  FileUp,
  FolderPlus,
  Moon,
  RefreshCw,
  Save,
  Sparkles,
  Sun,
  Trash2,
} from 'lucide-react';
import { t } from '../../i18n/translations';
import { normalizeLoadedProject } from '../../app/projectFactory';
import { deleteLocalProject, listLocalProjects } from '../../engine/storageBridge';
import type { CloudProjectItem } from '../../hooks/useCloudProjects';
import type { Language, ProjectState, StudioSettings } from '../../types/studio';

export interface ProjectsMenuProps {
  commitProject: (updater: (prev: ProjectState) => ProjectState, recordHistory?: boolean) => void;
  handleCloseAndClearProject: (customToast?: string) => void;
  handleExportClipCutFile: () => Promise<void>;
  handleMountFolder: () => Promise<void>;
  handleSaveProjectLocal: () => Promise<void>;
  handleUpdateSettings: (patch: Partial<StudioSettings>) => void;
  clipcutImportRef: React.RefObject<HTMLInputElement | null>;
  lang: Language;
  projectRef: React.RefObject<ProjectState>;
  savedProjects: ProjectState[];
  setLang: React.Dispatch<React.SetStateAction<Language>>;
  setMagicOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setProjectsMenuOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setSavedProjects: React.Dispatch<React.SetStateAction<ProjectState[]>>;
  settings: StudioSettings;
  showToast: (msg: string) => void;
  cloudProjects?: CloudProjectItem[];
  isLoadingCloud?: boolean;
  isSyncingCloud?: boolean;
  cloudError?: string | null;
  onSyncProjectToCloud?: () => Promise<void>;
  onLoadCloudProject?: (projectId: string) => Promise<void>;
  onDeleteCloudProject?: (projectId: string) => Promise<void>;
  onRefreshCloudProjects?: () => Promise<void>;
}

function formatShortCloudDuration(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

export function ProjectsMenu({
  commitProject,
  handleCloseAndClearProject,
  handleExportClipCutFile,
  handleMountFolder,
  handleSaveProjectLocal,
  handleUpdateSettings,
  clipcutImportRef,
  lang,
  projectRef,
  savedProjects,
  setLang,
  setMagicOpen,
  setProjectsMenuOpen,
  setSavedProjects,
  settings,
  showToast,
  cloudProjects = [],
  isLoadingCloud = false,
  isSyncingCloud = false,
  cloudError = null,
  onSyncProjectToCloud,
  onLoadCloudProject,
  onDeleteCloudProject,
  onRefreshCloudProjects,
}: ProjectsMenuProps) {
  const [cloudSearch, setCloudSearch] = useState('');
  const filteredCloud = cloudSearch.trim()
    ? cloudProjects.filter((p) =>
        p.name.toLocaleLowerCase('tr-TR').includes(cloudSearch.trim().toLocaleLowerCase('tr-TR'))
      )
    : cloudProjects;

  return (
    <div className="absolute left-0 top-full mt-1.5 w-80 bg-cc-surface border border-cc-strong rounded-lg shadow-2xl p-2 z-50 space-y-1">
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
        {lang === 'tr' ? 'Yerel Kaydet (Ctrl+S)' : 'Save Locally (Ctrl+S)'}
      </button>

      {onSyncProjectToCloud && (
        <button
          type="button"
          disabled={isSyncingCloud}
          onClick={() => void onSyncProjectToCloud()}
          className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 text-xs text-cc-text hover:bg-cc-hover rounded transition-colors disabled:opacity-50"
        >
          <span className="flex items-center gap-2">
            <CloudUpload className="w-3.5 h-3.5 text-[#16A34A]" />
            {isSyncingCloud
              ? lang === 'tr'
                ? 'Sunucuya kaydediliyor...'
                : 'Syncing to server...'
              : lang === 'tr'
                ? 'Sunucuya Senkronize Et'
                : 'Sync Project to Server'}
          </span>
          <span className="text-[10px] font-mono text-cc-muted">SQLite</span>
        </button>
      )}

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
            void handleExportClipCutFile();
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
            clipcutImportRef.current?.click();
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

      {/* Cross-Device Server SQLite Synced Projects */}
      {onSyncProjectToCloud && (
        <div className="pt-1.5 border-t border-cc-border space-y-1.5">
          <div className="flex items-center justify-between px-1">
            <span className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-cc-muted">
              <Cloud className="w-3 h-3" />
              {lang === 'tr' ? 'Sunucu Projeleri' : 'Synced Projects'}
            </span>
            {onRefreshCloudProjects && (
              <button
                type="button"
                onClick={() => void onRefreshCloudProjects()}
                title={lang === 'tr' ? 'Listeyi yenile' : 'Refresh'}
                className="p-1 text-cc-muted hover:text-cc-text rounded"
              >
                <RefreshCw className={`w-3 h-3 ${isLoadingCloud ? 'animate-spin' : ''}`} />
              </button>
            )}
          </div>

          {cloudProjects.length > 3 && (
            <input
              type="text"
              value={cloudSearch}
              onChange={(e) => setCloudSearch(e.target.value)}
              placeholder={lang === 'tr' ? 'Projelerde ara...' : 'Search synced projects...'}
              className="w-full bg-cc-canvas border border-cc-border rounded px-2 py-1 text-[11px] text-cc-text focus:outline-none focus:border-[#E5A93C]"
            />
          )}

          {cloudError && (
            <p className="px-2 text-[10.5px] text-[#DC2626]">{cloudError}</p>
          )}

          {isLoadingCloud ? (
            <div className="space-y-1 px-1">
              <div className="h-8 bg-cc-subtle/70 rounded animate-pulse" />
              <div className="h-8 bg-cc-subtle/70 rounded animate-pulse" />
            </div>
          ) : filteredCloud.length === 0 ? (
            <div className="px-2 py-1.5 text-[10.5px] text-cc-muted space-y-1">
              <p>
                {cloudProjects.length === 0
                  ? lang === 'tr'
                    ? 'Henüz senkronize proje yok. Zaman çizelgesi ve altyazıları cihazlar arasında taşımak için kaydedin (medya dosyaları cihazda kalır).'
                    : 'No synced projects yet. Save to carry timelines and captions across devices (media stays local).'
                  : lang === 'tr'
                    ? 'Aramayla eşleşen proje yok.'
                    : 'No matching synced projects.'}
              </p>
            </div>
          ) : (
            <div className="max-h-44 overflow-y-auto space-y-0.5">
              {filteredCloud.map((cp) => (
                <div
                  key={cp.id}
                  className="flex items-center justify-between gap-1 px-2 py-1.5 rounded hover:bg-cc-hover"
                >
                  <button
                    type="button"
                    onClick={async () => {
                      if (onLoadCloudProject) {
                        await onLoadCloudProject(cp.id);
                        setProjectsMenuOpen(false);
                      }
                    }}
                    className="flex-1 text-left min-w-0"
                  >
                    <div className="text-xs text-cc-text truncate">{cp.name}</div>
                    <div className="text-[10px] font-mono tabular-nums text-cc-muted truncate">
                      {formatShortCloudDuration(cp.durationSec)} · {cp.clipCount}{' '}
                      {lang === 'tr' ? 'klip' : 'clips'} · {cp.captionCount}{' '}
                      {lang === 'tr' ? 'kelime' : 'words'}
                    </div>
                  </button>
                  {onDeleteCloudProject && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void onDeleteCloudProject(cp.id);
                      }}
                      title={lang === 'tr' ? 'Sunucudan sil' : 'Delete from server'}
                      className="p-1 text-cc-muted hover:text-[#DC2626] rounded shrink-0"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Saved Local Projects with Direct Open & Delete */}
      {savedProjects.length > 0 && (
        <div className="pt-1.5 border-t border-cc-border space-y-1 max-h-40 overflow-y-auto">
          <p className="px-2 text-[10px] font-semibold uppercase tracking-wider text-cc-muted">
            {lang === 'tr' ? 'Yerel Projeler' : 'Local Projects'}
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

