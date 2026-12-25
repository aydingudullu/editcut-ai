import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Cpu,
  Download,
  Eye,
  HardDrive,
  Keyboard,
  Moon,
  RefreshCw,
  RotateCcw,
  Search,
  Server,
  Settings,
  ShieldCheck,
  Sparkles,
  Sun,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import {
  AccuracyMode,
  AiProviderId,
  AiProviderStatus,
  ComputeDeviceMode,
  DEFAULT_SHORTCUTS,
  Language,
  LocalModelId,
  OllamaModelInfo,
  ProfanitySensitivity,
  ProjectState,
  RuntimeCapabilities,
  ShortcutAction,
  StudioSettings,
  TargetLangCode,
  ThemeMode,
  TranscriptionLangCode,
  TranslationModelId,
} from '../types/studio';
import { OllamaModelPicker } from './OllamaModelPicker';
import {
  checkOllamaHealth,
  diagnoseOllamaConnection,
  normalizeOllamaBaseUrl,
  OllamaDiagnosticReport,
  OllamaHealthStatus,
  OllamaPortProbeResult,
  probeOllamaServerPort,
  subscribeTauriOllamaHealth,
} from '../engine/ollamaClient';
import {
  CachedModelStatus,
  CachedTranslationModelStatus,
  clearAllLocalModelCaches,
  deleteLocalModelCache,
  deleteTranslationModelCache,
  getModelCacheSummary,
  HARFIYEN_MODEL_SPECS,
  HARFIYEN_TRANSLATION_MODELS,
  inspectCachedModels,
  inspectCachedTranslationModels,
  loadLocalAsrPipeline,
  loadLocalTranslationPipeline,
  ModelCacheSummary,
  SUPPORTED_LANGUAGES,
} from '../engine/localModelEngine';
import { t } from '../i18n/translations';

export type SettingsTab = 'models' | 'local_ai' | 'shortcuts' | 'magic' | 'performance';

interface SettingsModalProps {
  lang: Language;
  isOpen: boolean;
  initialTab?: SettingsTab;
  onClose: () => void;
  settings: StudioSettings;
  onUpdateSettings: (patch: Partial<StudioSettings>) => void;
  onChangeComputeDevice: (device: ComputeDeviceMode) => void;
  gpuAdapterLabel: string;
  gpuAvailable: boolean;
  capabilities: RuntimeCapabilities;
  aiProviders: AiProviderStatus[];
  onRefreshProviders: () => void;
  ollamaModels: OllamaModelInfo[];
  ollamaReachable: boolean;
  ollamaVia: 'browser' | 'server' | 'offline';
  isLoadingOllamaModels: boolean;
  onRefreshOllamaModels: () => void;
  savedProjects: ProjectState[];
  onLoadProject: (proj: ProjectState) => void;
  onDeleteSavedProject: (id: string) => void;
}

type ShortcutGroup = 'essential' | 'tools' | 'workspace';

const SHORTCUT_META: Record<
  ShortcutAction,
  { tr: string; en: string; descTr: string; descEn: string; group: ShortcutGroup }
> = {
  playPause: {
    tr: 'Oynat / Duraklat',
    en: 'Play / Pause',
    descTr: 'Zaman çizelgesi oynatmayı başlatır veya durdurur',
    descEn: 'Toggle timeline playback',
    group: 'essential',
  },
  split: {
    tr: 'Oynatma Kafasından Böl (Split)',
    en: 'Split at Playhead',
    descTr: 'Seçili klibi veya oynatma kafasındaki klibi ikiye böler',
    descEn: 'Split the clip under the playhead',
    group: 'essential',
  },
  duplicateClip: {
    tr: 'Klibi Çoğalt (Duplicate)',
    en: 'Duplicate Clip',
    descTr: 'Seçili klibi hemen sonrasına kopyalar',
    descEn: 'Duplicate selected clip right after itself',
    group: 'essential',
  },
  deleteClip: {
    tr: 'Klibi Sil (Delete)',
    en: 'Delete Clip',
    descTr: 'Seçili klibi zaman çizelgesinden kaldırır',
    descEn: 'Delete the selected clip from the timeline',
    group: 'essential',
  },
  rippleDelete: {
    tr: 'Boşluksuz Sil (Ripple Delete)',
    en: 'Ripple Delete',
    descTr: 'Klibi siler ve sonraki klipleri boşluk bırakmadan kaydırır',
    descEn: 'Delete clip and close the resulting gap',
    group: 'essential',
  },
  selectTool: {
    tr: 'Seçim Aracı',
    en: 'Select Tool',
    descTr: 'Klip taşıma ve kırpma moduna geçer',
    descEn: 'Switch to selection & trim cursor',
    group: 'tools',
  },
  bladeTool: {
    tr: 'Jilet / Kesme Aracı',
    en: 'Blade / Razor Tool',
    descTr: 'Klip üzerine tıklayarak doğrudan kesim yapar',
    descEn: 'Click anywhere on a clip to cut',
    group: 'tools',
  },
  marker: {
    tr: 'İşaretçi Ekle (Marker)',
    en: 'Add Marker',
    descTr: 'Mevcut zamana işaretçi bırakır',
    descEn: 'Place a timeline marker at playhead',
    group: 'tools',
  },
  markIn: {
    tr: 'Giriş Noktası (Mark In)',
    en: 'Mark In Point',
    descTr: 'Dışa aktarma veya transkript başlangıç noktası',
    descEn: 'Set sequence range In point',
    group: 'tools',
  },
  markOut: {
    tr: 'Çıkış Noktası (Mark Out)',
    en: 'Mark Out Point',
    descTr: 'Dışa aktarma veya transkript bitiş noktası',
    descEn: 'Set sequence range Out point',
    group: 'tools',
  },
  freezeFrame: {
    tr: 'Kare Dondur (Freeze Frame)',
    en: 'Freeze Frame',
    descTr: 'Videoyu mevcut karede sabitler',
    descEn: 'Hold the current frame on selected video clip',
    group: 'tools',
  },
  cropToggle: {
    tr: 'Kadraj Kırpma Kutusu',
    en: 'Toggle Crop Overlay',
    descTr: 'Önizleme üzerinde 9:16/serbest kırpma kutusunu açar',
    descEn: 'Toggle interactive reframe crop box on preview',
    group: 'workspace',
  },
  compareGrade: {
    tr: 'Renk Önce / Sonra Karşılaştır',
    en: 'Before / After Grade',
    descTr: 'Bölünmüş ekran renk karşılaştırmasını açar/kapatır',
    descEn: 'Toggle split-screen color grade comparison',
    group: 'workspace',
  },
  magicPanel: {
    tr: 'Magic AI Paneli',
    en: 'Magic AI Panel',
    descTr: 'Doğal dil kurgu ve otomasyon penceresini açar',
    descEn: 'Open natural-language Magic AI editor',
    group: 'workspace',
  },
  saveProject: {
    tr: 'Projeyi Yerel Kaydet',
    en: 'Save Local Project',
    descTr: 'Mevcut proje durumunu yerel depoya kaydeder',
    descEn: 'Save current project to local storage',
    group: 'workspace',
  },
};

const SHORTCUT_PRESETS: Array<{
  id: string;
  labelTr: string;
  labelEn: string;
  map: Record<ShortcutAction, string>;
}> = [
  {
    id: 'default',
    labelTr: 'Varsayılan',
    labelEn: 'Default',
    map: { ...DEFAULT_SHORTCUTS },
  },
  {
    id: 'premiere',
    labelTr: 'Premiere / DaVinci',
    labelEn: 'Premiere / DaVinci',
    map: {
      ...DEFAULT_SHORTCUTS,
      playPause: 'Space',
      split: 'Ctrl+b',
      bladeTool: 'c',
      selectTool: 'v',
      duplicateClip: 'Ctrl+d',
      deleteClip: 'Delete',
      rippleDelete: 'Shift+Delete',
      cropToggle: 'Alt+c',
    },
  },
  {
    id: 'fcp',
    labelTr: 'Final Cut',
    labelEn: 'Final Cut',
    map: {
      ...DEFAULT_SHORTCUTS,
      playPause: 'Space',
      split: 'Ctrl+b',
      bladeTool: 'b',
      selectTool: 'a',
      duplicateClip: 'Alt+d',
      deleteClip: 'Backspace',
      rippleDelete: 'Shift+Backspace',
    },
  },
];

function formatKeycapParts(combo: string): string[] {
  if (!combo) return [];
  return combo.split('+').map((part) => {
    const low = part.toLowerCase();
    if (low === 'space') return 'Space';
    if (low === 'delete') return 'Del';
    if (low === 'backspace') return 'Backspace';
    if (part.length === 1) return part.toUpperCase();
    return part;
  });
}

const FALLBACK_PROVIDERS: AiProviderStatus[] = [
  { id: 'gemini', name: 'Google Gemini (Multimodal)', configured: true, defaultModel: 'gemini-4-hydrogen', supportsVision: true, envVar: 'GEMINI_API_KEY' },
  { id: 'openai', name: 'OpenAI (GPT / Vision)', configured: false, defaultModel: 'gpt-6.2-sol', supportsVision: true, envVar: 'OPENAI_API_KEY' },
  { id: 'claude', name: 'Anthropic Claude (Sonnet Vision)', configured: false, defaultModel: 'claude-sonnet-5-5', supportsVision: true, envVar: 'ANTHROPIC_API_KEY' },
  { id: 'ollama', name: 'Local Ollama (On-Device)', configured: true, defaultModel: 'qwen3-vl:4b-instruct', supportsVision: true, envVar: 'OLLAMA_BASE_URL' },
];

export const SettingsModal: React.FC<SettingsModalProps> = ({
  lang,
  isOpen,
  initialTab = 'models',
  onClose,
  settings,
  onUpdateSettings,
  onChangeComputeDevice,
  gpuAdapterLabel,
  gpuAvailable,
  capabilities,
  aiProviders,
  onRefreshProviders,
  ollamaModels,
  ollamaReachable,
  ollamaVia,
  isLoadingOllamaModels,
  onRefreshOllamaModels,
  savedProjects,
  onLoadProject,
  onDeleteSavedProject,
}) => {
  const [activeTab, setActiveTab] = useState<SettingsTab>(initialTab);
  const [modelCache, setModelCache] = useState<Record<LocalModelId, CachedModelStatus> | null>(null);
  const [translationCache, setTranslationCache] = useState<Record<
    TranslationModelId,
    CachedTranslationModelStatus
  > | null>(null);
  const [cacheSummary, setCacheSummary] = useState<ModelCacheSummary | null>(null);
  const [isClearingCache, setIsClearingCache] = useState(false);
  const [cacheMessage, setCacheMessage] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [downloadProgress, setDownloadProgress] = useState(0);
  const [downloadStatus, setDownloadStatus] = useState('');
  const [modelError, setModelError] = useState<string | null>(null);
  const [listeningAction, setListeningAction] = useState<ShortcutAction | null>(null);
  const [shortcutSearch, setShortcutSearch] = useState('');
  const [shortcutNotice, setShortcutNotice] = useState<{
    action: ShortcutAction;
    conflictWith: ShortcutAction;
    combo: string;
    previousCombo: string;
  } | null>(null);
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);
  const [localAiVisionOnly, setLocalAiVisionOnly] = useState(false);
  const [localAiShowSuggested, setLocalAiShowSuggested] = useState(false);
  const [localAiSearch, setLocalAiSearch] = useState('');
  const [isDiagnosingOllama, setIsDiagnosingOllama] = useState(false);
  const [ollamaDiagReport, setOllamaDiagReport] = useState<OllamaDiagnosticReport | null>(null);
  const [ollamaHealth, setOllamaHealth] = useState<OllamaHealthStatus | null>(null);
  const [isCheckingOllamaHealth, setIsCheckingOllamaHealth] = useState(false);
  const [isProbingOllamaPort, setIsProbingOllamaPort] = useState(false);
  const [ollamaPortProbe, setOllamaPortProbe] = useState<OllamaPortProbeResult | null>(null);

  const handleCheckOllamaHealth = useCallback(async () => {
    setIsCheckingOllamaHealth(true);
    try {
      const result = await checkOllamaHealth(settings.ollamaBaseUrl);
      setOllamaHealth(result);
    } finally {
      setIsCheckingOllamaHealth(false);
    }
  }, [settings.ollamaBaseUrl]);

  const handleProbeOllamaPort = useCallback(async (overrideUrl?: string) => {
    const targetUrl = overrideUrl ?? settings.ollamaBaseUrl;
    const normalized = normalizeOllamaBaseUrl(targetUrl);
    if (normalized !== settings.ollamaBaseUrl) {
      onUpdateSettings({ ollamaBaseUrl: normalized });
    }
    setIsProbingOllamaPort(true);
    try {
      const result = await probeOllamaServerPort(normalized);
      setOllamaPortProbe(result);
      if (result.ollamaRunning) {
        onRefreshOllamaModels();
      }
    } finally {
      setIsProbingOllamaPort(false);
    }
  }, [settings.ollamaBaseUrl, onUpdateSettings, onRefreshOllamaModels]);

  const handleRunOllamaDiagnostics = useCallback(async () => {
    setIsDiagnosingOllama(true);
    try {
      const [report, health] = await Promise.all([
        diagnoseOllamaConnection(settings.ollamaBaseUrl),
        checkOllamaHealth(settings.ollamaBaseUrl),
      ]);
      setOllamaDiagReport(report);
      setOllamaHealth(health);
    } finally {
      setIsDiagnosingOllama(false);
    }
  }, [settings.ollamaBaseUrl]);

  const refreshModelCacheState = useCallback(async () => {
    try {
      const [status, tStatus, summary] = await Promise.all([
        inspectCachedModels(),
        inspectCachedTranslationModels(),
        getModelCacheSummary(),
      ]);
      setModelCache(status);
      setTranslationCache(tStatus);
      setCacheSummary(summary);
    } catch {
      // Ignore cache API errors
    }
  }, []);

  useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab);
      setCacheMessage(null);
      void refreshModelCacheState();
      onRefreshProviders();
    }
  }, [isOpen, initialTab, onRefreshProviders, refreshModelCacheState]);

  // Live Ollama Port 11434 + OLLAMA_ORIGINS="*" background monitor while SettingsModal is open
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    let unlisten: (() => void) | null = null;

    void subscribeTauriOllamaHealth((payload) => {
      if (!cancelled) {
        setOllamaHealth(payload);
      }
    }).then((fn) => {
      if (cancelled) {
        fn();
      } else {
        unlisten = fn;
      }
    });

    const runProbe = async () => {
      if (cancelled) return;
      setIsCheckingOllamaHealth(true);
      try {
        const res = await checkOllamaHealth(settings.ollamaBaseUrl);
        if (!cancelled) {
          setOllamaHealth(res);
        }
      } finally {
        if (!cancelled) {
          setIsCheckingOllamaHealth(false);
        }
      }
    };

    const debounceTimer = window.setTimeout(() => {
      void runProbe();
    }, 180);

    const pollInterval = window.setInterval(() => {
      void runProbe();
    }, 5000);

    return () => {
      cancelled = true;
      window.clearTimeout(debounceTimer);
      window.clearInterval(pollInterval);
      if (unlisten) unlisten();
    };
  }, [isOpen, settings.ollamaBaseUrl]);

  // Listen for key press when rebinding a shortcut
  useEffect(() => {
    if (!listeningAction) return;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') {
        setListeningAction(null);
        return;
      }
      if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return;
      const parts: string[] = [];
      if (e.ctrlKey || e.metaKey) parts.push('Ctrl');
      if (e.shiftKey) parts.push('Shift');
      if (e.altKey) parts.push('Alt');
      const mainKey = e.code === 'Space' ? 'Space' : e.key.length === 1 ? e.key.toLowerCase() : e.key;
      parts.push(mainKey);
      const combo = parts.join('+');

      const existingConflict = (Object.keys(SHORTCUT_META) as ShortcutAction[]).find(
        (act) =>
          act !== listeningAction &&
          (settings.shortcuts[act] ?? '').toLowerCase() === combo.toLowerCase()
      );
      if (existingConflict) {
        setShortcutNotice({
          action: listeningAction,
          conflictWith: existingConflict,
          combo,
          previousCombo: settings.shortcuts[listeningAction],
        });
      } else {
        setShortcutNotice(null);
      }

      onUpdateSettings({
        shortcuts: {
          ...settings.shortcuts,
          [listeningAction]: combo,
        },
      });
      setListeningAction(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [listeningAction, onUpdateSettings, settings.shortcuts]);

  if (!isOpen) return null;

  const handleDownloadModel = async (modelId: LocalModelId) => {
    setDownloadingId(modelId);
    setDownloadProgress(2);
    setModelError(null);
    setCacheMessage(null);
    try {
      await loadLocalAsrPipeline(
        modelId,
        gpuAvailable || capabilities.hasWebGPU,
        (pct, status) => {
          setDownloadProgress(pct);
          setDownloadStatus(status);
        },
        settings.computeDevice
      );
      await refreshModelCacheState();
      onUpdateSettings({ selectedModel: modelId });
    } catch (err: unknown) {
      setModelError(err instanceof Error ? err.message : 'Model download failed');
    } finally {
      setDownloadingId(null);
    }
  };

  const handleDownloadTranslationModel = async (modelId: TranslationModelId) => {
    setDownloadingId(modelId);
    setDownloadProgress(2);
    setModelError(null);
    setCacheMessage(null);
    try {
      await loadLocalTranslationPipeline(
        modelId,
        gpuAvailable || capabilities.hasWebGPU,
        (pct, status) => {
          setDownloadProgress(pct);
          setDownloadStatus(status);
        },
        settings.computeDevice
      );
      await refreshModelCacheState();
      onUpdateSettings({ translationModel: modelId });
    } catch (err: unknown) {
      setModelError(err instanceof Error ? err.message : 'Translation model download failed');
    } finally {
      setDownloadingId(null);
    }
  };

  const handleBatchDownloadRecommended = async () => {
    const targets: LocalModelId[] =
      gpuAvailable || capabilities.hasWebGPU ? ['seda', 'whisper_turbo'] : ['seda', 'duyu'];
    for (const id of targets) {
      if (!modelCache?.[id]?.cached) {
        await handleDownloadModel(id);
      }
    }
  };

  const handleDeleteModel = async (modelId: LocalModelId) => {
    await deleteLocalModelCache(modelId);
    await refreshModelCacheState();
    setCacheMessage(
      lang === 'tr' ? `Model önbelleği temizlendi (${modelId}).` : `Cleared model cache (${modelId}).`
    );
  };

  const handleDeleteTranslationModel = async (modelId: TranslationModelId) => {
    await deleteTranslationModelCache(modelId);
    await refreshModelCacheState();
    setCacheMessage(
      lang === 'tr'
        ? `Çeviri modeli önbelleği temizlendi (${modelId}).`
        : `Cleared translation model cache (${modelId}).`
    );
  };

  const handleClearAllCaches = async () => {
    setIsClearingCache(true);
    setModelError(null);
    try {
      const res = await clearAllLocalModelCaches();
      await refreshModelCacheState();
      setCacheMessage(
        lang === 'tr'
          ? `Tüm yerel model önbelleği temizlendi (${res.deletedCaches} depo, ${res.deletedEntries} dosya silindi).`
          : `All local model caches cleared (${res.deletedCaches} cache store(s), ${res.deletedEntries} files removed).`
      );
    } catch (err: unknown) {
      setModelError(err instanceof Error ? err.message : 'Cache clear failed');
    } finally {
      setIsClearingCache(false);
    }
  };

  const copyText = (key: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedCmd(key);
    setTimeout(() => setCopiedCmd(null), 1800);
  };

  const tauriBuildCmd = 'npm install && npm run tauri:build';
  const bashcutExample = `# ClipCut bashcut / MCP örneği
curl -X POST http://localhost:3000/api/mcp/timeline/command \\
  -H "Content-Type: application/json" \\
  -d '{"source":"bashcut","action":{"type":"cut_to_beat"}}'`;

  const providerList = aiProviders.length > 0 ? aiProviders : FALLBACK_PROVIDERS;

  const tabs: Array<{ id: SettingsTab; label: string; icon: React.ReactNode }> = [
    { id: 'models', label: t(lang, 'modelsTab'), icon: <Cpu className="w-3.5 h-3.5" /> },
    {
      id: 'local_ai',
      label: lang === 'tr' ? 'Yerel AI' : 'Local AI',
      icon: <Server className="w-3.5 h-3.5" />,
    },
    {
      id: 'shortcuts',
      label: lang === 'tr' ? 'Kısayol Eşleme' : 'Shortcut Mapping',
      icon: <Keyboard className="w-3.5 h-3.5" />,
    },
    { id: 'magic', label: t(lang, 'aiProvidersTab'), icon: <Sparkles className="w-3.5 h-3.5" /> },
    { id: 'performance', label: t(lang, 'performanceTab'), icon: <HardDrive className="w-3.5 h-3.5" /> },
  ];

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-[2px] flex items-center justify-center p-4">
      <div className="w-full max-w-3xl max-h-[86vh] bg-cc-surface border border-cc-border rounded-lg overflow-hidden shadow-2xl flex flex-col">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-cc-border flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Settings className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
            <h2 className="text-sm font-semibold text-cc-text truncate">
              {t(lang, 'settingsTitle')}
            </h2>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {/* Live Real-Time Ollama Server 'Durum' Light (URL Validity + Port 11434 + Models + Latency) */}
            {(() => {
              const rawUrl = (settings.ollamaBaseUrl || '').trim();
              let isUrlValid = false;
              try {
                const candidate = /^https?:\/\//i.test(rawUrl) ? rawUrl : `http://${rawUrl}`;
                const parsed = new URL(candidate);
                isUrlValid =
                  (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
                  Boolean(parsed.hostname) &&
                  !/\s/.test(rawUrl);
              } catch {
                isUrlValid = false;
              }
              const installedCount =
                ollamaHealth && ollamaHealth.installedModelsCount > 0
                  ? ollamaHealth.installedModelsCount
                  : ollamaModels.filter((m) => m.installed).length;
              const liveStatus = !isUrlValid
                ? 'invalid_url'
                : ollamaHealth
                  ? ollamaHealth.status
                  : ollamaReachable
                    ? 'ready'
                    : isCheckingOllamaHealth
                      ? 'checking'
                      : 'offline';
              const dotColor =
                liveStatus === 'ready'
                  ? 'bg-[#2FB37E]'
                  : liveStatus === 'cors_missing'
                    ? 'bg-[#E5A93C]'
                    : liveStatus === 'checking'
                      ? 'bg-[#00CAE0]'
                      : 'bg-[#E5484D]';
              const pingColor =
                liveStatus === 'ready'
                  ? 'bg-[#2FB37E]/60'
                  : liveStatus === 'cors_missing'
                    ? 'bg-[#E5A93C]/60'
                    : 'bg-[#00CAE0]/60';
              const labelText =
                liveStatus === 'invalid_url'
                  ? lang === 'tr'
                    ? 'Durum: Geçersiz URL'
                    : 'Status: Invalid URL'
                  : liveStatus === 'ready'
                    ? lang === 'tr'
                      ? 'Durum: Bağlı (11434)'
                      : 'Status: Ready (11434)'
                    : liveStatus === 'cors_missing'
                      ? lang === 'tr'
                        ? 'Durum: CORS Eksik'
                        : 'Status: CORS Missing'
                      : liveStatus === 'checking'
                        ? lang === 'tr'
                          ? 'Durum: Kontrol...'
                          : 'Status: Checking...'
                        : lang === 'tr'
                          ? 'Durum: Kapalı (11434)'
                          : 'Status: Offline (11434)';
              const tooltipText = !isUrlValid
                ? lang === 'tr'
                  ? 'Ollama URL geçersiz. Örn: http://127.0.0.1:11434'
                  : 'Invalid Ollama URL. Example: http://127.0.0.1:11434'
                : ollamaHealth
                  ? `${ollamaHealth.message} · URL: OK · Port 11434: ${
                      ollamaHealth.port11434Open ? 'OK' : 'OFF'
                    } · OLLAMA_ORIGINS="*": ${
                      ollamaHealth.originsWildcardActive ? 'OK' : 'NO'
                    } · ${installedCount} model · ${ollamaHealth.latencyMs}ms`
                  : lang === 'tr'
                    ? 'Ollama 11434 portu, yüklü modeller, hız ve URL geçerliliği anlık izleniyor'
                    : 'Monitoring Ollama port 11434, models, speed, and URL validity live';

              return (
                <button
                  type="button"
                  onClick={() => {
                    if (activeTab !== 'local_ai') {
                      setActiveTab('local_ai');
                    }
                    void handleCheckOllamaHealth();
                  }}
                  title={tooltipText}
                  className="flex items-center gap-2 px-2.5 py-1 rounded-md bg-cc-subtle hover:bg-cc-hover border border-cc-border transition-colors"
                >
                  <span className="relative flex h-2.5 w-2.5 shrink-0">
                    {(liveStatus === 'ready' ||
                      liveStatus === 'cors_missing' ||
                      liveStatus === 'checking') && (
                      <span
                        className={`animate-ping absolute inline-flex h-full w-full rounded-full opacity-75 ${pingColor}`}
                      />
                    )}
                    <span
                      className={`relative inline-flex rounded-full h-2.5 w-2.5 ${dotColor}`}
                    />
                  </span>
                  <span className="text-[11px] font-medium text-cc-text whitespace-nowrap">
                    {labelText}
                  </span>
                  {isUrlValid && ollamaHealth && (
                    <span className="hidden sm:inline text-[10px] font-mono text-cc-muted tabular-nums">
                      {installedCount} {lang === 'tr' ? 'model' : 'mdl'}
                      {ollamaHealth.latencyMs > 0 ? ` · ${ollamaHealth.latencyMs}ms` : ''}
                    </span>
                  )}
                </button>
              );
            })()}

            <button
              type="button"
              onClick={onClose}
              className="p-1 text-cc-muted hover:text-cc-text rounded transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="px-5 pt-2.5 pb-2 border-b border-cc-border flex items-center gap-1.5 overflow-x-auto shrink-0">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                activeTab === tab.id
                  ? 'bg-cc-hover text-cc-text'
                  : 'text-cc-muted hover:text-cc-text'
              }`}
            >
              {tab.icon}
              {tab.label}
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* TAB 1: TRANSKRIPSİYON (PROFANITY SENSITIVITY + ACCURACY/SPEED MODE + LOCAL ONNX MODELS) */}
          {activeTab === 'models' && (
            <div className="space-y-4">
              {/* Dedicated Transcription Controls Panel: Profanity Sensitivity + Local Model Accuracy/Speed Mode */}
              <div className="bg-cc-subtle/50 border border-cc-border rounded-lg p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-cc-border">
                  <div className="space-y-0.5">
                    <p className="text-xs font-semibold text-cc-text">
                      {lang === 'tr'
                        ? 'Transkripsiyon & AI Filtreleme Ayarları'
                        : 'Transcription & AI Filtering Controls'}
                    </p>
                    <p className="text-[10.5px] text-cc-muted">
                      {lang === 'tr'
                        ? 'Yerel modelin doğruluk/hız dengesini ve AI küfür (profanity) sansür hassasiyetini tek panelden yönetin.'
                        : 'Configure local model accuracy/speed balance and AI profanity filtering sensitivity.'}
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {/* AI Sansür Hassasiyeti (Düşük / Orta / Yüksek) */}
                  <div className="bg-cc-surface border border-cc-border rounded-md p-3 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <ShieldCheck className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                        <p className="text-xs font-semibold text-cc-text">
                          {lang === 'tr' ? 'Sansür Hassasiyeti' : 'Profanity Sensitivity'}
                        </p>
                      </div>
                      <span className="text-[10px] font-mono text-amber-600 dark:text-amber-400 bg-amber-500/10 px-1.5 py-0.5 rounded">
                        {(settings.profanitySensitivity ?? 'medium') === 'low'
                          ? lang === 'tr'
                            ? 'Düşük'
                            : 'Low'
                          : (settings.profanitySensitivity ?? 'medium') === 'high'
                            ? lang === 'tr'
                              ? 'Yüksek'
                              : 'High'
                            : lang === 'tr'
                              ? 'Orta'
                              : 'Medium'}
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-1.5">
                      {(
                        [
                          {
                            id: 'low',
                            tr: 'Düşük',
                            en: 'Low',
                            subTr: 'Ağır küfür',
                            subEn: 'Severe only',
                          },
                          {
                            id: 'medium',
                            tr: 'Orta',
                            en: 'Medium',
                            subTr: 'Standart',
                            subEn: 'Standard',
                          },
                          {
                            id: 'high',
                            tr: 'Yüksek',
                            en: 'High',
                            subTr: 'Katı filtre',
                            subEn: 'Strict filter',
                          },
                        ] as Array<{
                          id: ProfanitySensitivity;
                          tr: string;
                          en: string;
                          subTr: string;
                          subEn: string;
                        }>
                      ).map((lvl) => {
                        const active = (settings.profanitySensitivity ?? 'medium') === lvl.id;
                        return (
                          <button
                            key={lvl.id}
                            type="button"
                            onClick={() => onUpdateSettings({ profanitySensitivity: lvl.id })}
                            className={`py-1.5 px-1.5 rounded border text-center transition-colors ${
                              active
                                ? 'bg-amber-500/15 border-[#E5A93C] text-cc-text'
                                : 'bg-cc-subtle/50 border-cc-border text-cc-muted hover:text-cc-text hover:border-cc-strong'
                            }`}
                          >
                            <span className="block text-[11px] font-semibold leading-tight">
                              {lang === 'tr' ? lvl.tr : lvl.en}
                            </span>
                            <span className="block text-[9px] text-cc-muted mt-0.5">
                              {lang === 'tr' ? lvl.subTr : lvl.subEn}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                    <p className="text-[10px] text-cc-muted leading-snug">
                      {(settings.profanitySensitivity ?? 'medium') === 'low'
                        ? lang === 'tr'
                          ? 'Yalnızca ağır küfürleri ve özel yasaklı listenizi sansürler.'
                          : 'Filters only explicit severe profanity and your custom word list.'
                        : (settings.profanitySensitivity ?? 'medium') === 'high'
                          ? lang === 'tr'
                            ? 'Hafif argo, hakaret ve kelime türevlerini de kapsayan katı yayın filtresi.'
                            : 'Strict broadcast filter including mild slang, insults, and partial stems.'
                          : lang === 'tr'
                            ? 'Standart küfür ve hakaretleri dengeli şekilde otomatik bip/sansürler.'
                            : 'Balanced automatic filtering for standard profanity and insults.'}
                    </p>
                  </div>

                  {/* Yerel Model Modu: Doğruluk / Hız Dengesi */}
                  <div className="bg-cc-surface border border-cc-border rounded-md p-3 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <Cpu className="w-3.5 h-3.5 text-cc-accent-ink shrink-0" />
                        <p className="text-xs font-semibold text-cc-text">
                          {lang === 'tr' ? 'Mod (Doğruluk / Hız)' : 'Mode (Accuracy / Speed)'}
                        </p>
                      </div>
                      <span className="text-[10px] font-mono text-cc-accent-ink bg-cc-accent-soft px-1.5 py-0.5 rounded">
                        {settings.accuracyMode === 'fast'
                          ? lang === 'tr'
                            ? 'Beam 1 · Hız'
                            : 'Beam 1 · Speed'
                          : settings.accuracyMode === 'balanced'
                            ? lang === 'tr'
                              ? 'Beam 2 · Dengeli'
                              : 'Beam 2 · Balanced'
                            : lang === 'tr'
                              ? 'Beam 4 · Doğruluk'
                              : 'Beam 4 · Accuracy'}
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-1.5">
                      {(
                        [
                          {
                            id: 'fast',
                            tr: 'Hızlı',
                            en: 'Fast',
                            subTr: 'En hızlı',
                            subEn: 'Fastest',
                          },
                          {
                            id: 'balanced',
                            tr: 'Dengeli',
                            en: 'Balanced',
                            subTr: 'Önerilen',
                            subEn: 'Recommended',
                          },
                          {
                            id: 'accurate',
                            tr: 'Doğru',
                            en: 'Accurate',
                            subTr: 'Maks. kalite',
                            subEn: 'Max quality',
                          },
                        ] as Array<{
                          id: AccuracyMode;
                          tr: string;
                          en: string;
                          subTr: string;
                          subEn: string;
                        }>
                      ).map((m) => {
                        const active = settings.accuracyMode === m.id;
                        return (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => onUpdateSettings({ accuracyMode: m.id })}
                            className={`py-1.5 px-1.5 rounded border text-center transition-colors ${
                              active
                                ? 'bg-cc-accent-soft border-[#00CAE0] text-cc-text'
                                : 'bg-cc-subtle/50 border-cc-border text-cc-muted hover:text-cc-text hover:border-cc-strong'
                            }`}
                          >
                            <span className="block text-[11px] font-semibold leading-tight">
                              {lang === 'tr' ? m.tr : m.en}
                            </span>
                            <span className="block text-[9px] text-cc-muted mt-0.5">
                              {lang === 'tr' ? m.subTr : m.subEn}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                    {/* Visual Speed <-> Accuracy Balance Bar */}
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[9.5px] text-cc-muted">
                        <span>{lang === 'tr' ? 'Hız' : 'Speed'}</span>
                        <span>{lang === 'tr' ? 'Doğruluk' : 'Accuracy'}</span>
                      </div>
                      <div className="h-1.5 rounded-full bg-cc-subtle overflow-hidden">
                        <div
                          className="h-full rounded-full bg-[#00CAE0] transition-all duration-200"
                          style={{
                            width:
                              settings.accuracyMode === 'fast'
                                ? '33%'
                                : settings.accuracyMode === 'balanced'
                                  ? '66%'
                                  : '100%',
                          }}
                        />
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Device capability summary + batch download */}
              <div className="bg-cc-surface border border-cc-border rounded-md p-3.5 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <p className="text-xs font-medium text-cc-text">
                    {lang === 'tr' ? 'Tarayıcı İçi Yerel Model Motoru (ONNX / Transformers.js)' : 'Local Browser ONNX Model Engine (Transformers.js)'}
                  </p>
                  <p className="text-[11px] text-cc-muted font-mono tabular-nums">
                    {capabilities.hasWebGPU ? 'WebGPU Aktif' : 'CPU / WASM Modu'} · {capabilities.cpuCores} Cores · {capabilities.hasWebCodecs ? 'WebCodecs MP4' : 'MediaRecorder'}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={downloadingId !== null}
                  onClick={handleBatchDownloadRecommended}
                  className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-[#F4F4F5] hover:bg-white disabled:opacity-40 text-[#09090B] rounded-md transition-colors whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  {lang === 'tr' ? 'Cihaza Uygunları İndir' : 'Download Recommended'}
                </button>
              </div>

              {/* Model Cache Storage Bar & Clear All Cache */}
              <div className="bg-cc-surface border border-cc-border rounded-md p-3 flex flex-wrap items-center justify-between gap-2.5">
                <div className="space-y-0.5 min-w-0">
                  <p className="text-[11px] font-medium text-cc-secondary">
                    {lang === 'tr' ? 'Model Önbellek Depolaması' : 'Local Model Cache Storage'}
                  </p>
                  <p className="text-[11px] text-cc-muted font-mono tabular-nums">
                    {cacheSummary
                      ? `${(cacheSummary.totalCachedBytes / (1024 * 1024)).toFixed(1)} MB (${cacheSummary.totalCachedFiles} ${
                          lang === 'tr' ? 'dosya' : 'files'
                        })${
                          cacheSummary.browserUsageBytes != null && cacheSummary.browserQuotaBytes
                            ? ` · ${lang === 'tr' ? 'Tarayıcı' : 'Browser'}: ${(
                                cacheSummary.browserUsageBytes /
                                (1024 * 1024)
                              ).toFixed(0)} MB`
                            : ''
                        }`
                      : lang === 'tr'
                        ? 'Önbellek taranıyor...'
                        : 'Inspecting cache...'}
                  </p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => void refreshModelCacheState()}
                    className="flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium bg-cc-subtle hover:bg-cc-hover border border-cc-strong text-cc-secondary hover:text-cc-text rounded transition-colors whitespace-nowrap"
                  >
                    <RefreshCw className="w-3 h-3" />
                    {t(lang, 'refreshCache')}
                  </button>
                  <button
                    type="button"
                    disabled={isClearingCache || downloadingId !== null}
                    onClick={() => void handleClearAllCaches()}
                    className="flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium bg-rose-50 dark:bg-rose-950/50 hover:bg-[#341A1F] disabled:opacity-40 border border-[#5C242B] text-rose-700 dark:text-rose-300 rounded transition-colors whitespace-nowrap"
                  >
                    <Trash2 className="w-3 h-3" />
                    {t(lang, 'clearAllCache')}
                  </button>
                </div>
              </div>

              {cacheMessage && (
                <div className="text-xs text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 border border-[#214B3A] rounded px-3 py-2">
                  {cacheMessage}
                </div>
              )}

              {/* Compute Device Selector (MODEL NEREDE ÇALIŞSIN: Otomatik / WebGPU / WASM) */}
              <div className="bg-cc-surface border border-cc-border rounded-md p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-cc-muted">
                    {lang === 'tr' ? 'Model Nerede Çalışsın (Performans)' : 'Compute Device (Performance)'}
                  </p>
                  <span className="text-[11px] font-mono text-amber-600 dark:text-amber-400">
                    {lang === 'tr' ? 'Şu an:' : 'Active:'} {gpuAdapterLabel}
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {(
                    [
                      {
                        id: 'auto' as ComputeDeviceMode,
                        titleTr: 'Otomatik',
                        titleEn: 'Auto',
                        descTr: 'Ekran kartı varsa kullanır, sorun çıkarsa işlemciye geçer.',
                        descEn: 'Uses GPU if available, falls back to CPU automatically.',
                      },
                      {
                        id: 'webgpu' as ComputeDeviceMode,
                        titleTr: 'Ekran kartı (WebGPU)',
                        titleEn: 'GPU (WebGPU)',
                        descTr: 'En hızlısı.',
                        descEn: 'Fastest hardware acceleration.',
                      },
                      {
                        id: 'wasm' as ComputeDeviceMode,
                        titleTr: 'İşlemci (WASM)',
                        titleEn: 'CPU (WASM)',
                        descTr: 'Daha yavaş, ama her cihazda çalışır.',
                        descEn: 'Slower, works on every device.',
                      },
                    ]
                  ).map((opt) => {
                    const active = settings.computeDevice === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => onChangeComputeDevice(opt.id)}
                        className={`text-left p-2.5 rounded-md border transition-colors ${
                          active
                            ? 'bg-cc-hover border-[#E5A93C] text-cc-text'
                            : 'bg-cc-surface border-cc-border text-cc-muted hover:border-[#34343E] hover:text-cc-text'
                        }`}
                      >
                        <p className="text-xs font-semibold">
                          {lang === 'tr' ? opt.titleTr : opt.titleEn}
                        </p>
                        <p className="mt-0.5 text-[10px] text-cc-muted leading-snug">
                          {lang === 'tr' ? opt.descTr : opt.descEn}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Source & Target Language Selectors */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="bg-cc-surface border border-cc-border rounded-md p-3 space-y-2">
                  <p className="text-[11px] font-medium text-cc-secondary">
                    {lang === 'tr' ? 'Videodaki Dil (Kaynak)' : 'Source Video Language'}
                  </p>
                  <select
                    value={settings.transcriptionLang}
                    onChange={(e) =>
                      onUpdateSettings({
                        transcriptionLang: e.target.value as TranscriptionLangCode,
                      })
                    }
                    className="w-full bg-cc-surface border border-cc-strong rounded px-2 py-1.5 text-xs text-cc-text focus:outline-none focus:border-[#E5A93C]"
                  >
                    <option value="auto">
                      {lang === 'tr' ? 'Otomatik Algıla (Auto)' : 'Auto Detect'}
                    </option>
                    {SUPPORTED_LANGUAGES.map((l) => (
                      <option key={l.code} value={l.code}>
                        {lang === 'tr' ? l.labelTr : l.labelEn} ({l.badge})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="bg-cc-surface border border-cc-border rounded-md p-3 space-y-2">
                  <p className="text-[11px] font-medium text-cc-secondary">
                    {lang === 'tr' ? 'Hedef Çeviri Dili' : 'Target Translation Lang'}
                  </p>
                  <select
                    value={settings.targetTranslationLang}
                    onChange={(e) =>
                      onUpdateSettings({
                        targetTranslationLang: e.target.value as TargetLangCode,
                      })
                    }
                    className="w-full bg-cc-surface border border-cc-strong rounded px-2 py-1.5 text-xs text-cc-text focus:outline-none focus:border-[#E5A93C]"
                  >
                    {SUPPORTED_LANGUAGES.map((l) => (
                      <option key={l.code} value={l.code}>
                        {lang === 'tr' ? l.labelTr : l.labelEn} ({l.badge})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {downloadingId && (
                <div className="bg-cc-subtle border border-[#E5A93C]/50 rounded-md p-3 space-y-1.5 w-full max-w-full overflow-hidden">
                  <div className="flex items-center justify-between gap-2 text-xs min-w-0">
                    <span className="text-cc-text font-medium truncate min-w-0 flex-1">{downloadStatus}</span>
                    <span className="font-mono tabular-nums text-amber-600 dark:text-amber-400 shrink-0">
                      {Math.min(100, Math.max(0, Math.round(downloadProgress)))}%
                    </span>
                  </div>
                  <div className="h-1.5 w-full bg-cc-canvas rounded-full overflow-hidden">
                    <div
                      className="h-full bg-[#E5A93C] transition-all duration-150"
                      style={{ width: `${Math.min(100, Math.max(2, downloadProgress))}%` }}
                    />
                  </div>
                </div>
              )}

              {modelError && (
                <div className="text-xs text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/50 border border-[#5C242B] rounded px-3 py-2">
                  {modelError}
                </div>
              )}

              {/* ClipCut ASR Model Cards */}
              <div className="space-y-2">
                {HARFIYEN_MODEL_SPECS.map((spec) => {
                  const status = modelCache?.[spec.id];
                  const isSelected = settings.selectedModel === spec.id;
                  const isCached = spec.id === 'gemini' || Boolean(status?.cached);
                  const cachedMb =
                    status && status.cachedBytes > 0
                      ? `${(status.cachedBytes / (1024 * 1024)).toFixed(1)} MB`
                      : null;

                  return (
                    <div
                      key={spec.id}
                      className={`p-3.5 rounded-md border transition-colors ${
                        isSelected
                          ? 'bg-cc-subtle border-[#E5A93C]'
                          : 'bg-cc-surface border-cc-border hover:border-[#34343E]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 space-y-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-xs font-semibold text-cc-text">
                              {spec.name}
                            </span>
                            <span className="text-[11px] font-mono tabular-nums text-cc-muted">
                              {cachedMb ?? spec.sizeLabel}
                            </span>
                            <span className="text-[#3A3A44]" aria-hidden="true">·</span>
                            <span className="text-[11px] text-cc-muted">
                              {lang === 'tr' ? spec.languagesTr : spec.languagesEn}
                            </span>
                          </div>
                          <p className="text-[11px] text-cc-muted leading-relaxed">
                            {lang === 'tr' ? spec.descTr : spec.descEn}
                          </p>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => onUpdateSettings({ selectedModel: spec.id })}
                            className={`px-2.5 py-1.5 text-[11px] font-medium rounded border transition-colors whitespace-nowrap ${
                              isSelected
                                ? 'bg-[#E5A93C] border-[#E5A93C] text-[#09090B] font-semibold'
                                : 'bg-cc-hover border-cc-strong text-cc-secondary hover:text-cc-text'
                            }`}
                          >
                            {isSelected
                              ? lang === 'tr'
                                ? 'Aktif'
                                : 'Active'
                              : lang === 'tr'
                                ? 'Seç'
                                : 'Select'}
                          </button>

                          {spec.hfModelId && (
                            <>
                              <button
                                type="button"
                                disabled={downloadingId !== null}
                                onClick={() => handleDownloadModel(spec.id)}
                                className="flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium bg-cc-subtle hover:bg-cc-hover disabled:opacity-40 border border-cc-strong text-cc-text rounded transition-colors whitespace-nowrap"
                              >
                                <Download className="w-3 h-3" />
                                {isCached
                                  ? lang === 'tr'
                                    ? 'Önbellekte'
                                    : 'Cached'
                                  : lang === 'tr'
                                    ? 'İndir'
                                    : 'Download'}
                              </button>
                              {isCached && (
                                <button
                                  type="button"
                                  onClick={() => handleDeleteModel(spec.id)}
                                  title={lang === 'tr' ? 'Önbellekten Sil' : 'Delete Cache'}
                                  className="p-1.5 text-cc-muted hover:text-[#E5484D] bg-cc-subtle border border-cc-strong rounded transition-colors"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Local ONNX Translation Models (NLLB-200 / M2M100 / AI Cloud) */}
              <div className="pt-2 space-y-2">
                <p className="text-xs font-semibold text-cc-text">
                  {lang === 'tr'
                    ? 'Yerel Çeviri Modelleri (ONNX · Çevrimdışı) & AI Çeviri'
                    : 'Local Translation Models (ONNX · Offline) & AI Translate'}
                </p>
                {HARFIYEN_TRANSLATION_MODELS.map((tspec) => {
                  const tStatus = translationCache?.[tspec.id];
                  const isSelected = settings.translationModel === tspec.id;
                  const isCached = !tspec.isLocal || Boolean(tStatus?.cached);
                  const cachedMb =
                    tStatus && tStatus.cachedBytes > 0
                      ? `${(tStatus.cachedBytes / (1024 * 1024)).toFixed(1)} MB`
                      : null;

                  return (
                    <div
                      key={tspec.id}
                      className={`p-3 rounded-md border transition-colors ${
                        isSelected
                          ? 'bg-cc-subtle border-[#60A5FA]'
                          : 'bg-cc-surface border-cc-border hover:border-[#34343E]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 space-y-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-xs font-semibold text-cc-text">
                              {tspec.name}
                            </span>
                            <span className="text-[11px] font-mono tabular-nums text-cc-muted">
                              {cachedMb ?? tspec.sizeLabel}
                            </span>
                          </div>
                          <p className="text-[11px] text-cc-muted leading-relaxed">
                            {lang === 'tr' ? tspec.descTr : tspec.descEn}
                          </p>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => onUpdateSettings({ translationModel: tspec.id })}
                            className={`px-2.5 py-1.5 text-[11px] font-medium rounded border transition-colors whitespace-nowrap ${
                              isSelected
                                ? 'bg-[#60A5FA] border-[#60A5FA] text-[#09090B] font-semibold'
                                : 'bg-cc-hover border-cc-strong text-cc-secondary hover:text-cc-text'
                            }`}
                          >
                            {isSelected
                              ? lang === 'tr'
                                ? 'Aktif'
                                : 'Active'
                              : lang === 'tr'
                                ? 'Seç'
                                : 'Select'}
                          </button>

                          {tspec.hfModelId && (
                            <>
                              <button
                                type="button"
                                disabled={downloadingId !== null}
                                onClick={() => void handleDownloadTranslationModel(tspec.id)}
                                className="flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium bg-cc-subtle hover:bg-cc-hover disabled:opacity-40 border border-cc-strong text-cc-text rounded transition-colors whitespace-nowrap"
                              >
                                <Download className="w-3 h-3" />
                                {isCached
                                  ? lang === 'tr'
                                    ? 'Önbellekte'
                                    : 'Cached'
                                  : lang === 'tr'
                                    ? 'İndir'
                                    : 'Download'}
                              </button>
                              {isCached && (
                                <button
                                  type="button"
                                  onClick={() => void handleDeleteTranslationModel(tspec.id)}
                                  title={lang === 'tr' ? 'Önbellekten Sil' : 'Delete Cache'}
                                  className="p-1.5 text-cc-muted hover:text-[#E5484D] bg-cc-subtle border border-cc-strong rounded transition-colors"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* TAB 2: SHORTCUT MAPPING (VIEW, SEARCH, CONFLICT CHECK & REBIND KEY COMBINATIONS) */}
          {activeTab === 'shortcuts' &&
            (() => {
              const allActions = Object.keys(SHORTCUT_META) as ShortcutAction[];
              const query = shortcutSearch.trim().toLowerCase();
              const filteredActions = allActions.filter((action) => {
                if (!query) return true;
                const meta = SHORTCUT_META[action];
                const binding = (settings.shortcuts[action] ?? '').toLowerCase();
                return (
                  meta.tr.toLowerCase().includes(query) ||
                  meta.en.toLowerCase().includes(query) ||
                  meta.descTr.toLowerCase().includes(query) ||
                  meta.descEn.toLowerCase().includes(query) ||
                  binding.includes(query)
                );
              });

              // Compute any duplicate bindings across the active map
              const comboCounts = new Map<string, ShortcutAction[]>();
              for (const act of allActions) {
                const key = (settings.shortcuts[act] ?? '').toLowerCase();
                if (!key) continue;
                const arr = comboCounts.get(key) ?? [];
                arr.push(act);
                comboCounts.set(key, arr);
              }

              const groups: Array<{ id: ShortcutGroup; titleTr: string; titleEn: string }> = [
                {
                  id: 'essential',
                  titleTr: 'Temel Kurgu Kısayolları',
                  titleEn: 'Essential Editing',
                },
                {
                  id: 'tools',
                  titleTr: 'Araçlar & İşaretçiler',
                  titleEn: 'Tools & Markers',
                },
                {
                  id: 'workspace',
                  titleTr: 'Görünüm & Çalışma Alanı',
                  titleEn: 'View & Workspace',
                },
              ];

              const modifiedCount = allActions.filter(
                (a) =>
                  (settings.shortcuts[a] ?? '').toLowerCase() !==
                  DEFAULT_SHORTCUTS[a].toLowerCase()
              ).length;

              return (
                <div className="space-y-4">
                  {/* Shortcut Mapping Header & Workflow Presets */}
                  <div className="bg-cc-surface border border-cc-border rounded-md p-3.5 space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <p className="text-xs font-semibold text-cc-text flex items-center gap-1.5">
                          <Keyboard className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                          {lang === 'tr' ? 'Kısayol Eşleme (Shortcut Mapping)' : 'Shortcut Mapping'}
                        </p>
                        <p className="text-[11px] text-cc-muted mt-0.5">
                          {lang === 'tr'
                            ? 'Oynat/Duraklat, Böl, Çoğalt ve Sil dahil tüm kurgu kısayollarını tıklayıp yeni tuş kombinasyonuna basarak yeniden atayın.'
                            : 'Click any binding to rebind Play/Pause, Split, Duplicate, Delete, and more. Press Esc to cancel.'}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          onUpdateSettings({ shortcuts: { ...DEFAULT_SHORTCUTS } });
                          setShortcutNotice(null);
                          setListeningAction(null);
                        }}
                        className="flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium text-cc-secondary hover:text-cc-text bg-cc-subtle border border-cc-border rounded transition-colors whitespace-nowrap"
                      >
                        <RotateCcw className="w-3 h-3" />
                        {lang === 'tr'
                          ? `Varsayılanlara Dön${modifiedCount > 0 ? ` (${modifiedCount})` : ''}`
                          : `Reset All${modifiedCount > 0 ? ` (${modifiedCount})` : ''}`}
                      </button>
                    </div>

                    {/* Search + Quick NLE Keymap Presets */}
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="relative flex-1 min-w-[180px]">
                        <Search className="w-3.5 h-3.5 text-cc-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="text"
                          value={shortcutSearch}
                          onChange={(e) => setShortcutSearch(e.target.value)}
                          placeholder={
                            lang === 'tr'
                              ? 'Eylem veya tuş ara (örn. Split, Delete, Space)...'
                              : 'Filter actions or keys (e.g. Split, Delete, Space)...'
                          }
                          className="w-full bg-cc-surface border border-cc-border focus:border-[#E5A93C] rounded pl-8 pr-2.5 py-1.5 text-xs text-cc-text placeholder:text-[#63636E] focus:outline-none"
                        />
                      </div>

                      <div className="flex items-center gap-1">
                        {SHORTCUT_PRESETS.map((preset) => (
                          <button
                            key={preset.id}
                            type="button"
                            onClick={() => {
                              onUpdateSettings({ shortcuts: { ...preset.map } });
                              setShortcutNotice(null);
                              setListeningAction(null);
                            }}
                            className="px-2 py-1.5 text-[10px] font-medium bg-cc-surface hover:bg-cc-hover border border-cc-border text-cc-secondary hover:text-cc-text rounded transition-colors whitespace-nowrap"
                          >
                            {lang === 'tr' ? preset.labelTr : preset.labelEn}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Conflict Warning Banner with 1-Click Swap */}
                  {shortcutNotice && (
                    <div className="bg-amber-50 dark:bg-amber-950/50 border border-[#E5A93C]/70 rounded-md px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2 text-[#FDE68A]">
                        <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                        <span>
                          {lang === 'tr'
                            ? `"${shortcutNotice.combo}" kısayolu "${SHORTCUT_META[shortcutNotice.conflictWith].tr}" ile çakışıyor.`
                            : `"${shortcutNotice.combo}" conflicts with "${SHORTCUT_META[shortcutNotice.conflictWith].en}".`}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            onUpdateSettings({
                              shortcuts: {
                                ...settings.shortcuts,
                                [shortcutNotice.action]: shortcutNotice.combo,
                                [shortcutNotice.conflictWith]: shortcutNotice.previousCombo,
                              },
                            });
                            setShortcutNotice(null);
                          }}
                          className="px-2.5 py-1 text-[11px] font-semibold bg-[#E5A93C] hover:bg-[#F0B84D] text-[#09090B] rounded transition-colors"
                        >
                          {lang === 'tr' ? 'Tuşları Takas Et' : 'Swap Keys'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setShortcutNotice(null)}
                          className="p-1 text-cc-muted hover:text-cc-text"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Grouped Shortcut Rows */}
                  {groups.map((group) => {
                    const rows = filteredActions.filter(
                      (act) => SHORTCUT_META[act].group === group.id
                    );
                    if (rows.length === 0) return null;
                    return (
                      <div key={group.id} className="space-y-1.5">
                        <p className="text-[10px] font-semibold uppercase tracking-wider text-cc-muted px-1">
                          {lang === 'tr' ? group.titleTr : group.titleEn}
                        </p>
                        <div className="divide-y divide-cc-border border border-cc-border rounded-md bg-cc-surface">
                          {rows.map((action) => {
                            const meta = SHORTCUT_META[action];
                            const isListening = listeningAction === action;
                            const combo = settings.shortcuts[action] ?? DEFAULT_SHORTCUTS[action];
                            const isModified =
                              combo.toLowerCase() !== DEFAULT_SHORTCUTS[action].toLowerCase();
                            const conflicts =
                              (comboCounts.get(combo.toLowerCase())?.length ?? 0) > 1;
                            const keyParts = formatKeycapParts(combo);

                            return (
                              <div
                                key={action}
                                className={`px-3.5 py-2.5 flex items-center justify-between gap-3 transition-colors ${
                                  isListening ? 'bg-amber-50 dark:bg-amber-950/50' : ''
                                }`}
                              >
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2">
                                    <span className="text-xs font-medium text-cc-secondary">
                                      {lang === 'tr' ? meta.tr : meta.en}
                                    </span>
                                    {conflicts && (
                                      <span className="text-[9px] font-semibold px-1.5 py-0.5 rounded bg-[#E5A93C]/20 text-amber-700 dark:text-amber-300">
                                        {lang === 'tr' ? 'Çakışma' : 'Conflict'}
                                      </span>
                                    )}
                                  </div>
                                  <p className="text-[10px] text-cc-muted truncate mt-0.5">
                                    {lang === 'tr' ? meta.descTr : meta.descEn}
                                  </p>
                                </div>

                                <div className="flex items-center gap-1.5 shrink-0">
                                  {isModified && !isListening && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onUpdateSettings({
                                          shortcuts: {
                                            ...settings.shortcuts,
                                            [action]: DEFAULT_SHORTCUTS[action],
                                          },
                                        })
                                      }
                                      title={
                                        lang === 'tr'
                                          ? `Varsayılana döndür (${DEFAULT_SHORTCUTS[action]})`
                                          : `Reset to default (${DEFAULT_SHORTCUTS[action]})`
                                      }
                                      className="p-1.5 text-cc-muted hover:text-cc-text rounded hover:bg-cc-hover transition-colors"
                                    >
                                      <RotateCcw className="w-3 h-3" />
                                    </button>
                                  )}

                                  <button
                                    type="button"
                                    onClick={() => setListeningAction(isListening ? null : action)}
                                    className={`min-w-[132px] px-2.5 py-1.5 text-xs font-mono rounded border transition-colors flex items-center justify-center gap-1 ${
                                      isListening
                                        ? 'bg-[#E5A93C]/20 border-[#E5A93C] text-amber-700 dark:text-amber-300 animate-pulse'
                                        : conflicts
                                          ? 'bg-amber-50 dark:bg-amber-950/50 border-[#E5A93C]/70 text-[#FDE68A]'
                                          : 'bg-cc-surface border-cc-strong text-cc-text hover:border-[#4A4A5A]'
                                    }`}
                                  >
                                    {isListening ? (
                                      <span>
                                        {lang === 'tr' ? 'Tuşa basın (Esc)...' : 'Press key (Esc)...'}
                                      </span>
                                    ) : (
                                      keyParts.map((kp, i) => (
                                        <React.Fragment key={`${action}_${i}`}>
                                          {i > 0 && (
                                            <span className="text-[10px] text-cc-muted">+</span>
                                          )}
                                          <kbd className="px-1.5 py-0.5 text-[10px] font-mono bg-cc-subtle border border-cc-strong rounded text-cc-text">
                                            {kp}
                                          </kbd>
                                        </React.Fragment>
                                      ))
                                    )}
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}

                  {filteredActions.length === 0 && (
                    <p className="text-xs text-center text-cc-muted py-6">
                      {lang === 'tr'
                        ? 'Aramanızla eşleşen kısayol bulunamadı.'
                        : 'No shortcuts match your search.'}
                    </p>
                  )}
                </div>
              );
            })()}

          {/* TAB 1B: DEDICATED YEREL AI (OLLAMA CONNECTION, DYNAMIC INSTALLED MODEL LIST & VISION TOGGLE) */}
          {activeTab === 'local_ai' && (() => {
            const installedList = ollamaModels.filter((m) => m.installed);
            const suggestedList = ollamaModels.filter((m) => !m.installed);
            const searchQuery = localAiSearch.trim().toLowerCase();
            const matchesFilters = (m: OllamaModelInfo) => {
              if (localAiVisionOnly && !m.supportsVision) return false;
              if (searchQuery && !`${m.name} ${m.family || ''}`.toLowerCase().includes(searchQuery)) {
                return false;
              }
              return true;
            };
            const filteredInstalled = installedList.filter(matchesFilters);
            const filteredSuggested = suggestedList.filter(matchesFilters);
            const installedVisionCount = installedList.filter((m) => m.supportsVision).length;
            const totalVisionCount = ollamaModels.filter((m) => m.supportsVision).length;
            const tunnelCmd =
              'cloudflared tunnel --url http://localhost:11434 --http-host-header="localhost:11434"';
            const winRestartCmd =
              'taskkill /IM ollama.exe /F; taskkill /IM "ollama app.exe" /F; $env:OLLAMA_ORIGINS="*"; ollama serve';
            const winCmdRestartCmd =
              'taskkill /IM ollama.exe /F & taskkill /IM "ollama app.exe" /F & set OLLAMA_ORIGINS=* & ollama serve';
            const winVerifyCorsCmd =
              'curl.exe -i -H "Origin: https://example.com" http://127.0.0.1:11434/api/tags';
            const corsMacCmd = 'OLLAMA_ORIGINS="*" ollama serve';

            return (
              <div className="space-y-4">
                {/* Connection Status & Quick Provider Switch Banner */}
                <div className="bg-cc-surface border border-cc-border rounded-md p-3.5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      {(() => {
                        const st = ollamaHealth
                          ? ollamaHealth.status
                          : ollamaReachable
                            ? 'ready'
                            : 'offline';
                        const dotCls =
                          st === 'ready'
                            ? 'bg-[#2FB37E]'
                            : st === 'cors_missing'
                              ? 'bg-[#E5A93C]'
                              : 'bg-[#E5484D]';
                        return (
                          <span className="relative flex h-3 w-3 shrink-0">
                            {st !== 'offline' && (
                              <span
                                className={`animate-ping absolute inline-flex h-full w-full rounded-full opacity-75 ${dotCls}`}
                              />
                            )}
                            <span
                              className={`relative inline-flex rounded-full h-3 w-3 ${dotCls}`}
                            />
                          </span>
                        );
                      })()}
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <p className="text-xs font-semibold text-cc-text">
                            {lang === 'tr'
                              ? 'Ollama Sunucu Durumu (Anlık)'
                              : 'Ollama Server Status (Live)'}
                          </p>
                          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-cc-subtle border border-cc-border text-cc-muted">
                            {ollamaHealth?.source === 'tauri'
                              ? lang === 'tr'
                                ? 'Tauri Arka Plan'
                                : 'Tauri Background'
                              : capabilities.isTauri
                                ? 'Tauri'
                                : lang === 'tr'
                                  ? 'Canlı · 5s'
                                  : 'Live · 5s'}
                          </span>
                        </div>
                        <p className="text-[11px] font-mono text-cc-muted truncate">
                          {ollamaHealth
                            ? ollamaHealth.message
                            : ollamaReachable
                              ? ollamaVia === 'browser'
                                ? lang === 'tr'
                                  ? `Bağlı (Doğrudan Yerel PC) · ${installedList.length} yüklü model bulundu`
                                  : `Connected (Direct Local PC) · ${installedList.length} installed model(s)`
                                : lang === 'tr'
                                  ? `Bağlı (Sunucu / Tünel) · ${installedList.length} yüklü model bulundu`
                                  : `Connected (Server / Tunnel) · ${installedList.length} installed model(s)`
                              : lang === 'tr'
                                ? 'Bağlantı yok — aşağıdan "Bağlantı Tanıla" ile tam sebebi görün veya HTTPS tüneli girin'
                                : 'Offline — click "Run Diagnostics" to inspect exact failure or enter an HTTPS tunnel'}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={isCheckingOllamaHealth}
                        onClick={() => void handleCheckOllamaHealth()}
                        className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium bg-cc-subtle hover:bg-cc-hover border border-cc-border disabled:opacity-50 text-cc-text rounded-md transition-colors whitespace-nowrap"
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 text-[#00CAE0] ${isCheckingOllamaHealth ? 'animate-spin' : ''}`}
                        />
                        {lang === 'tr' ? 'Durumu Test Et' : 'Test Status'}
                      </button>

                      <button
                        type="button"
                        disabled={isDiagnosingOllama}
                        onClick={() => void handleRunOllamaDiagnostics()}
                        className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium bg-cc-subtle hover:bg-cc-hover border border-[#323240] disabled:opacity-50 text-cc-secondary rounded-md transition-colors whitespace-nowrap"
                      >
                        <Terminal
                          className={`w-3.5 h-3.5 text-sky-700 dark:text-sky-300 ${isDiagnosingOllama ? 'animate-pulse' : ''}`}
                        />
                        {isDiagnosingOllama
                          ? lang === 'tr'
                            ? 'Taranıyor...'
                            : 'Testing...'
                          : lang === 'tr'
                            ? 'Bağlantı Tanıla (Debug)'
                            : 'Run Diagnostics'}
                      </button>

                      <button
                        type="button"
                        disabled={isLoadingOllamaModels}
                        onClick={() => {
                          onRefreshOllamaModels();
                          void handleCheckOllamaHealth();
                        }}
                        className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-[#E5A93C] hover:bg-[#F0B84D] disabled:opacity-50 text-[#09090B] rounded-md transition-colors whitespace-nowrap"
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 ${isLoadingOllamaModels ? 'animate-spin' : ''}`}
                        />
                        {isLoadingOllamaModels
                          ? lang === 'tr'
                            ? 'Yükleniyor...'
                            : 'Loading...'
                          : lang === 'tr'
                            ? 'Bağlan & Modelleri Yükle'
                            : 'Connect & Load Models'}
                      </button>
                    </div>
                  </div>

                  {/* Live Port 11434 + URL Validity + Installed Models + Latency Strip */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
                    {(() => {
                      const rawUrl = (settings.ollamaBaseUrl || '').trim();
                      let isUrlValid = false;
                      let parsedPort = '11434';
                      try {
                        const candidate = /^https?:\/\//i.test(rawUrl)
                          ? rawUrl
                          : `http://${rawUrl}`;
                        const parsed = new URL(candidate);
                        isUrlValid =
                          (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
                          Boolean(parsed.hostname) &&
                          !/\s/.test(rawUrl);
                        parsedPort = parsed.port || (parsed.protocol === 'https:' ? '443' : '80');
                      } catch {
                        isUrlValid = false;
                      }
                      const portOk =
                        isUrlValid && (ollamaHealth ? ollamaHealth.port11434Open : ollamaReachable);
                      const originsOk =
                        isUrlValid &&
                        (ollamaHealth
                          ? ollamaHealth.originsWildcardActive
                          : ollamaReachable && ollamaVia === 'browser');
                      const corsMissing = isUrlValid && ollamaHealth?.status === 'cors_missing';
                      const liveModelCount =
                        ollamaHealth && ollamaHealth.installedModelsCount > 0
                          ? ollamaHealth.installedModelsCount
                          : installedList.length;

                      return (
                        <>
                          <div className="flex flex-col justify-between gap-1 px-2.5 py-1.5 rounded bg-cc-canvas border border-cc-border">
                            <span className="text-[10px] text-cc-muted">
                              {lang === 'tr' ? 'URL Geçerliliği' : 'URL Validity'}
                            </span>
                            <div className="flex items-center justify-between gap-1">
                              <span className="text-[11px] font-mono text-cc-secondary truncate">
                                :{parsedPort}
                              </span>
                              <span
                                className={`text-[10px] font-mono font-semibold ${
                                  isUrlValid
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : 'text-rose-600 dark:text-rose-400'
                                }`}
                              >
                                {isUrlValid
                                  ? lang === 'tr'
                                    ? 'Geçerli'
                                    : 'Valid'
                                  : lang === 'tr'
                                    ? 'Geçersiz'
                                    : 'Invalid'}
                              </span>
                            </div>
                          </div>

                          <div className="flex flex-col justify-between gap-1 px-2.5 py-1.5 rounded bg-cc-canvas border border-cc-border">
                            <span className="text-[10px] text-cc-muted">
                              Port 11434 · CORS
                            </span>
                            <div className="flex items-center justify-between gap-1">
                              <span
                                className={`text-[10px] font-mono font-semibold ${
                                  portOk
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : 'text-rose-600 dark:text-rose-400'
                                }`}
                              >
                                {portOk
                                  ? lang === 'tr'
                                    ? 'Açık'
                                    : 'Open'
                                  : lang === 'tr'
                                    ? 'Kapalı'
                                    : 'Closed'}
                              </span>
                              <span
                                className={`text-[10px] font-mono font-semibold ${
                                  originsOk
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : corsMissing
                                      ? 'text-amber-600 dark:text-amber-400'
                                      : 'text-cc-muted'
                                }`}
                              >
                                {originsOk
                                  ? 'ORIGINS *'
                                  : corsMissing
                                    ? lang === 'tr'
                                      ? 'CORS Eksik'
                                      : 'No CORS'
                                    : '—'}
                              </span>
                            </div>
                          </div>

                          <div className="flex flex-col justify-between gap-1 px-2.5 py-1.5 rounded bg-cc-canvas border border-cc-border">
                            <span className="text-[10px] text-cc-muted">
                              {lang === 'tr' ? 'Yüklü Modeller' : 'Installed Models'}
                            </span>
                            <div className="flex items-center justify-between gap-1">
                              <span className="text-[11px] font-mono font-semibold tabular-nums text-cc-text">
                                {liveModelCount} {lang === 'tr' ? 'model' : 'models'}
                              </span>
                              <span className="text-[10px] font-mono text-cc-muted truncate">
                                {installedVisionCount > 0 ? `${installedVisionCount}V` : ''}
                              </span>
                            </div>
                          </div>

                          <div className="flex flex-col justify-between gap-1 px-2.5 py-1.5 rounded bg-cc-canvas border border-cc-border">
                            <span className="text-[10px] text-cc-muted">
                              {lang === 'tr' ? 'Bağlantı Hızı' : 'Connection Speed'}
                            </span>
                            <div className="flex items-center justify-between gap-1">
                              <span className="text-[11px] font-mono font-semibold tabular-nums text-cc-text">
                                {ollamaHealth && ollamaHealth.latencyMs > 0
                                  ? `${ollamaHealth.latencyMs} ms`
                                  : portOk
                                    ? '<1 ms'
                                    : '—'}
                              </span>
                              <span className="text-[10px] font-mono text-cc-muted">
                                {ollamaHealth
                                  ? ollamaHealth.source === 'tauri'
                                    ? 'Tauri'
                                    : ollamaHealth.source === 'browser'
                                      ? 'PC'
                                      : ollamaHealth.source === 'server'
                                        ? 'Srv'
                                        : 'Off'
                                  : '—'}
                              </span>
                            </div>
                          </div>
                        </>
                      );
                    })()}
                  </div>

                  {ollamaHealth?.status === 'cors_missing' && (
                    <div className="flex items-start gap-2 px-3 py-2 rounded bg-amber-50 dark:bg-amber-950/40 border border-[#E5A93C]/60 text-[11px] text-amber-800 dark:text-amber-200">
                      <AlertTriangle className="w-3.5 h-3.5 text-[#E5A93C] shrink-0 mt-0.5" />
                      <span>
                        {lang === 'tr'
                          ? 'Ollama 11434 portunda çalışıyor ancak OLLAMA_ORIGINS="*" aktif değil. Ollama’yı kapatıp OLLAMA_ORIGINS="*" ortam değişkeniyle yeniden başlatın.'
                          : 'Ollama is running on port 11434, but OLLAMA_ORIGINS="*" is not active. Quit Ollama and restart it with OLLAMA_ORIGINS="*".'}
                      </span>
                    </div>
                  )}

                  {/* Live Diagnostic Report Panel */}
                  {ollamaDiagReport && (
                    <div className="bg-cc-canvas border border-[#2A2A35] rounded-md p-3 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 text-[11px] font-semibold">
                          <span
                            className={`px-1.5 py-0.5 rounded font-mono text-[10px] ${
                              ollamaDiagReport.diagnosisCode === 'CONNECTED'
                                ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                                : ollamaDiagReport.diagnosisCode === 'CORS_BLOCKED'
                                  ? 'bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300'
                                  : 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300'
                            }`}
                          >
                            {ollamaDiagReport.diagnosisCode}
                          </span>
                          <span className="text-cc-muted font-mono text-[10px]">
                            {ollamaDiagReport.isHttps ? 'HTTPS' : 'HTTP'} ·{' '}
                            {ollamaDiagReport.isInIframe
                              ? lang === 'tr'
                                ? 'iframe içi'
                                : 'inside iframe'
                              : lang === 'tr'
                                ? 'üst sekme'
                                : 'top-level tab'}{' '}
                            · {ollamaDiagReport.timestamp}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setOllamaDiagReport(null)}
                          className="text-[10px] text-cc-muted hover:text-cc-text"
                        >
                          {lang === 'tr' ? 'Kapat' : 'Dismiss'}
                        </button>
                      </div>

                      <div className="space-y-1">
                        <p className="text-xs font-medium text-cc-text">
                          {lang === 'tr' ? ollamaDiagReport.summaryTr : ollamaDiagReport.summaryEn}
                        </p>
                        <p className="text-[11px] text-sky-700 dark:text-sky-300 leading-relaxed">
                          {lang === 'tr' ? ollamaDiagReport.nextStepTr : ollamaDiagReport.nextStepEn}
                        </p>
                      </div>

                      <div className="space-y-1 pt-1 border-t border-[#1F1F27]">
                        {ollamaDiagReport.steps.map((step) => (
                          <div
                            key={step.id}
                            className="flex items-start justify-between gap-2 text-[10px] font-mono bg-cc-surface border border-[#22222B] rounded px-2 py-1.5"
                          >
                            <div className="min-w-0 space-y-0.5">
                              <div className="flex items-center gap-1.5">
                                <span
                                  className={`font-bold ${
                                    step.status === 'pass'
                                      ? 'text-[#2FB37E]'
                                      : step.status === 'warn'
                                        ? 'text-[#F59E0B]'
                                        : 'text-[#F87171]'
                                  }`}
                                >
                                  {step.status === 'pass'
                                    ? 'PASS'
                                    : step.status === 'warn'
                                      ? 'WARN'
                                      : 'FAIL'}
                                </span>
                                <span className="text-cc-secondary">
                                  {lang === 'tr' ? step.labelTr : step.labelEn}
                                </span>
                                <span className="text-cc-muted truncate">{step.target}</span>
                              </div>
                              <p className="text-cc-muted font-sans text-[11px]">
                                {lang === 'tr' ? step.detailTr : step.detailEn}
                              </p>
                            </div>
                            <span className="text-cc-muted shrink-0">{step.latencyMs}ms</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Endpoint URL / Remote Server IP:Port Input + Port Prober */}
                  <div className="space-y-1.5">
                    <label className="text-[11px] text-cc-muted block">
                      {lang === 'tr'
                        ? 'Ollama Sunucu Adresi (Yerel PC, Sunucu IP:Port örn. 192.168.1.50:11434 veya HTTPS Tünel)'
                        : 'Ollama Endpoint (Local PC, Server IP:Port e.g. 192.168.1.50:11434, or HTTPS Tunnel)'}
                    </label>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <input
                        type="text"
                        value={settings.ollamaBaseUrl}
                        onChange={(e) => {
                          setOllamaPortProbe(null);
                          onUpdateSettings({ ollamaBaseUrl: e.target.value });
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            void handleProbeOllamaPort();
                          }
                        }}
                        placeholder="http://127.0.0.1:11434 veya 192.168.1.50:11434"
                        className="flex-1 min-w-[200px] bg-cc-canvas border border-cc-border focus:border-[#E5A93C] rounded px-2.5 py-1.5 text-xs font-mono text-cc-text focus:outline-none"
                      />
                      <button
                        type="button"
                        disabled={isProbingOllamaPort}
                        onClick={() => void handleProbeOllamaPort()}
                        className="px-2.5 py-1.5 text-[11px] font-semibold bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white rounded whitespace-nowrap flex items-center gap-1.5 transition-colors"
                      >
                        <RefreshCw className={`w-3 h-3 ${isProbingOllamaPort ? 'animate-spin' : ''}`} />
                        {isProbingOllamaPort
                          ? lang === 'tr'
                            ? 'Yoklanıyor...'
                            : 'Probing...'
                          : lang === 'tr'
                            ? 'Portu Yokla'
                            : 'Probe Port'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleProbeOllamaPort('http://127.0.0.1:11434')}
                        className="px-2 py-1.5 text-[11px] bg-cc-subtle hover:bg-cc-hover border border-cc-strong text-cc-muted hover:text-cc-text rounded whitespace-nowrap"
                      >
                        127.0.0.1
                      </button>
                      {typeof window !== 'undefined' &&
                        window.location.hostname &&
                        window.location.hostname !== 'localhost' &&
                        window.location.hostname !== '127.0.0.1' && (
                          <button
                            type="button"
                            onClick={() =>
                              void handleProbeOllamaPort(`http://${window.location.hostname}:11434`)
                            }
                            title={`http://${window.location.hostname}:11434`}
                            className="px-2 py-1.5 text-[11px] bg-cc-subtle hover:bg-cc-hover border border-cc-strong text-cc-muted hover:text-cc-text rounded whitespace-nowrap"
                          >
                            {lang === 'tr' ? 'Bu Sunucu' : 'This Host'}
                          </button>
                        )}
                    </div>

                    {ollamaPortProbe && (
                      <div
                        className={`rounded border px-2.5 py-2 text-[11px] flex flex-wrap items-center justify-between gap-2 ${
                          ollamaPortProbe.ollamaRunning
                            ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                            : ollamaPortProbe.tcpOpen
                              ? 'bg-amber-500/10 border-amber-500/40 text-amber-700 dark:text-amber-300'
                              : 'bg-rose-500/10 border-rose-500/40 text-rose-700 dark:text-rose-300'
                        }`}
                      >
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="font-semibold flex items-center gap-1.5">
                            <span
                              className={`w-2 h-2 rounded-full shrink-0 ${
                                ollamaPortProbe.ollamaRunning
                                  ? 'bg-emerald-500'
                                  : ollamaPortProbe.tcpOpen
                                    ? 'bg-amber-500'
                                    : 'bg-rose-500'
                              }`}
                            />
                            <span className="truncate">
                              {ollamaPortProbe.ollamaRunning
                                ? lang === 'tr'
                                  ? `Bağlandı: ${ollamaPortProbe.host}:${ollamaPortProbe.port} · ${ollamaPortProbe.installedCount} model bulundu`
                                  : `Connected: ${ollamaPortProbe.host}:${ollamaPortProbe.port} · ${ollamaPortProbe.installedCount} models`
                                : ollamaPortProbe.tcpOpen
                                  ? lang === 'tr'
                                    ? `TCP portu açık (${ollamaPortProbe.host}:${ollamaPortProbe.port}) ama Ollama API yanıt vermedi`
                                    : `TCP port open (${ollamaPortProbe.host}:${ollamaPortProbe.port}) but Ollama API did not respond`
                                  : lang === 'tr'
                                    ? `Port erişilemiyor (${ollamaPortProbe.host}:${ollamaPortProbe.port})`
                                    : `Port unreachable (${ollamaPortProbe.host}:${ollamaPortProbe.port})`}
                            </span>
                          </div>
                          {ollamaPortProbe.error && (
                            <p className="text-[10px] opacity-85 break-words">{ollamaPortProbe.error}</p>
                          )}
                        </div>
                        <span className="font-mono text-[10px] shrink-0 opacity-85">
                          {ollamaPortProbe.version ? `v${ollamaPortProbe.version} · ` : ''}
                          {ollamaPortProbe.latencyMs}ms
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Strict User-Controlled Active Provider Switch (Ollama <-> Gemini) */}
                  <div className="pt-2 border-t border-cc-border flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-[11px] text-cc-muted">
                      <ShieldCheck className="w-3.5 h-3.5 text-[#2FB37E] shrink-0" />
                      <span>
                        {lang === 'tr'
                          ? 'Otomatik geçiş kapalıdır — ek fatura çıkmaması için yalnızca seçtiğiniz motor kullanılır:'
                          : 'No silent auto-fallback — strictly uses your selected provider:'}
                      </span>
                    </div>
                    <div className="flex items-center bg-cc-canvas border border-cc-border rounded-md p-0.5">
                      <button
                        type="button"
                        onClick={() => onUpdateSettings({ aiProvider: 'ollama' })}
                        className={`px-2.5 py-1 text-[11px] font-semibold rounded transition-colors ${
                          settings.aiProvider === 'ollama'
                            ? 'bg-[#2FB37E] text-[#09090B]'
                            : 'text-cc-muted hover:text-cc-text'
                        }`}
                      >
                        {lang === 'tr' ? 'Yerel Ollama' : 'Local Ollama'}
                      </button>
                      <button
                        type="button"
                        onClick={() => onUpdateSettings({ aiProvider: 'gemini' })}
                        className={`px-2.5 py-1 text-[11px] font-semibold rounded transition-colors ${
                          settings.aiProvider === 'gemini'
                            ? 'bg-[#3B82F6] text-white'
                            : 'text-cc-muted hover:text-cc-text'
                        }`}
                      >
                        Google Gemini
                      </button>
                    </div>
                  </div>
                </div>

                {/* Dynamic Installed Ollama Models List with 'Vision Yetenekli' Toggle Switch */}
                <div className="bg-cc-surface border border-cc-border rounded-md p-3.5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2.5">
                    <div>
                      <div className="flex items-center gap-2">
                        <p className="text-xs font-semibold text-cc-text">
                          {lang === 'tr'
                            ? 'Yüklü Ollama Modelleri'
                            : 'Installed Ollama Models'}
                        </p>
                        <span className="px-1.5 py-0.5 rounded font-mono text-[10px] bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300">
                          {installedList.length}{' '}
                          {lang === 'tr' ? 'yüklü' : 'installed'}
                        </span>
                        {isLoadingOllamaModels && (
                          <span className="text-[10px] text-amber-600 dark:text-amber-400 font-mono">
                            {lang === 'tr' ? 'Çekiliyor...' : 'Fetching...'}
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-cc-muted">
                        {lang === 'tr'
                          ? 'Ollama sunucunuzdan dinamik olarak çekilir. Aktif yapmak için bir model seçin.'
                          : 'Dynamically fetched from your Ollama server. Select any model to activate it.'}
                      </p>
                    </div>

                    {/* Dedicated 'Vision Yetenekli' Toggle Switch */}
                    <button
                      type="button"
                      role="switch"
                      aria-checked={localAiVisionOnly}
                      onClick={() => setLocalAiVisionOnly((v) => !v)}
                      className={`flex items-center gap-2 px-2.5 py-1.5 rounded-md border text-[11px] font-medium transition-colors ${
                        localAiVisionOnly
                          ? 'bg-sky-50 dark:bg-sky-950/50 border-[#38BDF8] text-sky-700 dark:text-sky-300'
                          : 'bg-cc-surface border-[#2A2A34] text-cc-secondary hover:border-[#3E3E4C]'
                      }`}
                    >
                      <Eye
                        className={`w-3.5 h-3.5 ${
                          localAiVisionOnly ? 'text-[#38BDF8]' : 'text-cc-muted'
                        }`}
                      />
                      <span>
                        {lang === 'tr' ? 'Vision Yetenekli' : 'Vision-Capable'}
                      </span>
                      <span className="font-mono text-[10px] opacity-80">
                        ({installedList.length > 0 ? installedVisionCount : totalVisionCount})
                      </span>
                      <span
                        className={`w-7 h-4 rounded-full p-0.5 transition-colors flex items-center ${
                          localAiVisionOnly ? 'bg-[#38BDF8] justify-end' : 'bg-cc-hover justify-start'
                        }`}
                      >
                        <span className="w-3 h-3 rounded-full bg-white shadow-sm" />
                      </span>
                    </button>
                  </div>

                  {/* Quick Search Input when models are present */}
                  {(installedList.length > 4 || localAiShowSuggested) && (
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-cc-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        value={localAiSearch}
                        onChange={(e) => setLocalAiSearch(e.target.value)}
                        placeholder={
                          lang === 'tr'
                            ? 'Model adına göre filtrele (örn: qwen, llama, gemma)...'
                            : 'Filter models by name (e.g. qwen, llama, gemma)...'
                        }
                        className="w-full bg-cc-canvas border border-cc-border focus:border-[#E5A93C] rounded pl-8 pr-2.5 py-1.5 text-[11px] font-mono text-cc-text focus:outline-none"
                      />
                    </div>
                  )}

                  {/* Installed Models Dynamic List */}
                  {isLoadingOllamaModels && installedList.length === 0 ? (
                    <div className="p-5 text-center bg-cc-surface border border-cc-border rounded text-xs text-cc-muted flex items-center justify-center gap-2">
                      <RefreshCw className="w-3.5 h-3.5 animate-spin text-amber-600 dark:text-amber-400" />
                      {lang === 'tr'
                        ? 'Yüklü Ollama modelleri dinamik olarak çekiliyor...'
                        : 'Fetching installed Ollama models dynamically...'}
                    </div>
                  ) : filteredInstalled.length === 0 ? (
                    <div className="p-4 text-center bg-cc-surface border border-cc-border rounded space-y-1.5">
                      <p className="text-xs text-cc-muted">
                        {installedList.length === 0
                          ? lang === 'tr'
                            ? 'Bağlı yerel Ollama sunucusunda henüz yüklü model algılanmadı.'
                            : 'No installed models detected on the connected Ollama server yet.'
                          : localAiVisionOnly
                            ? lang === 'tr'
                              ? 'Yüklü modelleriniz arasında Vision (görsel işleme) destekli model bulunamadı.'
                              : 'None of your installed Ollama models support Vision.'
                            : lang === 'tr'
                              ? 'Aramanızla eşleşen yüklü model bulunamadı.'
                              : 'No installed models match your search.'}
                      </p>
                      {installedList.length === 0 ? (
                        <p className="text-[11px] text-cc-muted">
                          {lang === 'tr'
                            ? 'Ollama çalışıyorsa yukarıdan "Bağlan & Modelleri Yükle" veya "Bağlantı Tanıla (Debug)" butonuna tıklayın.'
                            : 'If Ollama is running, click "Connect & Load Models" or "Run Diagnostics" above.'}
                        </p>
                      ) : localAiVisionOnly ? (
                        <p className="text-[11px] font-mono text-sky-700 dark:text-sky-300">
                          ollama pull qwen3-vl:4b-instruct &nbsp;/&nbsp; ollama pull ministral-3:3b
                        </p>
                      ) : null}
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-64 overflow-y-auto pr-0.5">
                      {filteredInstalled.map((m) => {
                        const isSelected =
                          settings.ollamaModel.trim().toLowerCase() === m.name.toLowerCase();
                        return (
                          <button
                            key={m.name}
                            type="button"
                            onClick={() =>
                              onUpdateSettings({
                                ollamaModel: m.name,
                                aiProvider: 'ollama',
                              })
                            }
                            className={`text-left p-2.5 rounded-md border transition-colors flex items-center justify-between gap-2 ${
                              isSelected && settings.aiProvider === 'ollama'
                                ? 'bg-emerald-50 dark:bg-emerald-950/50 border-[#2FB37E]'
                                : isSelected
                                  ? 'bg-cc-subtle border-[#E5A93C]'
                                  : 'bg-cc-surface border-cc-border hover:border-cc-strong'
                            }`}
                          >
                            <div className="min-w-0 space-y-0.5">
                              <p className="text-xs font-mono font-semibold text-cc-text truncate">
                                {m.name}
                              </p>
                              <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                                <span className="font-mono text-cc-muted">{m.sizeLabel}</span>
                                <span className="px-1.5 py-px rounded bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 font-semibold">
                                  {lang === 'tr' ? 'Yüklü' : 'Installed'}
                                </span>
                                {m.supportsVision && (
                                  <span className="inline-flex items-center gap-0.5 px-1.5 py-px rounded bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300 font-semibold">
                                    <Eye className="w-2.5 h-2.5" />
                                    Vision
                                  </span>
                                )}
                              </div>
                            </div>
                            <span
                              className={`shrink-0 px-2 py-0.5 rounded text-[10px] font-semibold ${
                                isSelected && settings.aiProvider === 'ollama'
                                  ? 'bg-[#2FB37E] text-[#09090B]'
                                  : 'bg-cc-subtle text-cc-secondary'
                              }`}
                            >
                              {isSelected && settings.aiProvider === 'ollama'
                                ? lang === 'tr'
                                  ? 'Aktif'
                                  : 'Active'
                                : lang === 'tr'
                                  ? 'Seç'
                                  : 'Select'}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {/* Collapsible Suggested Models (for quick reference / pulling) */}
                  <div className="pt-1 border-t border-[#22222B]">
                    <button
                      type="button"
                      onClick={() => setLocalAiShowSuggested((v) => !v)}
                      className="text-[11px] text-cc-muted hover:text-cc-secondary flex items-center justify-between w-full py-1 transition-colors"
                    >
                      <span>
                        {lang === 'tr'
                          ? `Önerilen Ollama Modelleri (${filteredSuggested.length})`
                          : `Recommended Ollama Models (${filteredSuggested.length})`}
                      </span>
                      <span className="text-[10px] font-mono">
                        {localAiShowSuggested
                          ? lang === 'tr'
                            ? 'Gizle'
                            : 'Hide'
                          : lang === 'tr'
                            ? 'Göster'
                            : 'Show'}
                      </span>
                    </button>

                    {localAiShowSuggested && filteredSuggested.length > 0 && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-2">
                        {filteredSuggested.map((m) => {
                          const isSelected =
                            settings.ollamaModel.trim().toLowerCase() === m.name.toLowerCase();
                          return (
                            <button
                              key={m.name}
                              type="button"
                              onClick={() =>
                                onUpdateSettings({
                                  ollamaModel: m.name,
                                  aiProvider: 'ollama',
                                })
                              }
                              className={`text-left p-2 rounded-md border transition-colors flex items-center justify-between gap-2 ${
                                isSelected
                                  ? 'bg-cc-subtle border-[#E5A93C]'
                                  : 'bg-cc-canvas border-[#22222A] hover:border-[#343442]'
                              }`}
                            >
                              <div className="min-w-0 space-y-0.5">
                                <p className="text-[11px] font-mono font-medium text-cc-secondary truncate">
                                  {m.name}
                                </p>
                                <div className="flex items-center gap-1.5 text-[10px]">
                                  <span className="font-mono text-cc-muted">{m.sizeLabel}</span>
                                  {m.supportsVision && (
                                    <span className="inline-flex items-center gap-0.5 px-1.5 py-px rounded bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300 font-semibold">
                                      <Eye className="w-2.5 h-2.5" />
                                      Vision
                                    </span>
                                  )}
                                </div>
                              </div>
                              <span className="shrink-0 px-2 py-0.5 rounded text-[10px] bg-cc-subtle text-cc-muted">
                                {lang === 'tr' ? 'Seç' : 'Select'}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Custom Model Name Input */}
                  <div className="pt-1 flex items-center gap-2">
                    <span className="text-[11px] text-cc-muted shrink-0">
                      {lang === 'tr' ? 'Özel Model Etiketi:' : 'Custom Model Tag:'}
                    </span>
                    <input
                      type="text"
                      value={settings.ollamaModel}
                      onChange={(e) => onUpdateSettings({ ollamaModel: e.target.value })}
                      placeholder="qwen2.5vl:7b"
                      className="flex-1 bg-cc-canvas border border-cc-border focus:border-[#E5A93C] rounded px-2.5 py-1 text-xs font-mono text-cc-text focus:outline-none"
                    />
                  </div>
                </div>

                {/* Quick Copyable Setup Commands */}
                <div className="bg-cc-surface border border-cc-border rounded-md p-3.5 space-y-2.5">
                  <p className="text-xs font-semibold text-cc-text">
                    {lang === 'tr'
                      ? 'Bulut Önizlemeden Yerel PC’deki Ollama’ya Bağlanma Komutları'
                      : 'Commands to Connect Cloud Preview to Local PC Ollama'}
                  </p>
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2 bg-cc-canvas border border-cc-border rounded px-2.5 py-1.5">
                      <div className="min-w-0">
                        <p className="text-[10px] text-sky-700 dark:text-sky-300 font-semibold">
                          {lang === 'tr'
                            ? '1. HTTPS Tüneli (En Kolay · Oluşan https://...trycloudflare.com URL’sini yukarı yapıştırın)'
                            : '1. HTTPS Tunnel (Recommended · Paste the generated https:// URL above)'}
                        </p>
                        <code className="text-[11px] font-mono text-cc-secondary break-all">
                          {tunnelCmd}
                        </code>
                      </div>
                      <button
                        type="button"
                        onClick={() => copyText(tunnelCmd, 'ollama-tunnel')}
                        className="shrink-0 flex items-center gap-1 px-2 py-1 text-[10px] bg-cc-subtle hover:bg-cc-hover text-cc-secondary rounded"
                      >
                        {copiedCmd === 'ollama-tunnel' ? (
                          <Check className="w-3 h-3 text-[#2FB37E]" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        {copiedCmd === 'ollama-tunnel' ? 'OK' : lang === 'tr' ? 'Kopyala' : 'Copy'}
                      </button>
                    </div>

                    <div className="flex items-center justify-between gap-2 bg-cc-canvas border border-cc-border rounded px-2.5 py-1.5">
                      <div className="min-w-0">
                        <p className="text-[10px] text-emerald-700 dark:text-emerald-300 font-semibold">
                          {lang === 'tr'
                            ? '2. Windows PowerShell: Ollama’yı Tam Kapat + OLLAMA_ORIGINS="*" ile Yeniden Başlat'
                            : '2. Windows PowerShell: Kill Ollama + Restart with OLLAMA_ORIGINS="*"'}
                        </p>
                        <code className="text-[10px] font-mono text-cc-secondary break-all block">
                          {winRestartCmd}
                        </code>
                      </div>
                      <button
                        type="button"
                        onClick={() => copyText(winRestartCmd, 'ollama-win-restart')}
                        className="shrink-0 p-1 bg-cc-subtle hover:bg-cc-hover text-cc-secondary rounded"
                      >
                        {copiedCmd === 'ollama-win-restart' ? (
                          <Check className="w-3 h-3 text-[#2FB37E]" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                      </button>
                    </div>

                    <div className="flex items-center justify-between gap-2 bg-cc-canvas border border-cc-border rounded px-2.5 py-1.5">
                      <div className="min-w-0">
                        <p className="text-[10px] text-[#FDE68A] font-semibold">
                          {lang === 'tr'
                            ? '2b. Windows CMD (Komut İstemi) için OLLAMA_ORIGINS=* ile Yeniden Başlat'
                            : '2b. Windows CMD (Command Prompt): Restart with OLLAMA_ORIGINS=*'}
                        </p>
                        <code className="text-[10px] font-mono text-cc-secondary break-all block">
                          {winCmdRestartCmd}
                        </code>
                      </div>
                      <button
                        type="button"
                        onClick={() => copyText(winCmdRestartCmd, 'ollama-win-cmd')}
                        className="shrink-0 p-1 bg-cc-subtle hover:bg-cc-hover text-cc-secondary rounded"
                      >
                        {copiedCmd === 'ollama-win-cmd' ? (
                          <Check className="w-3 h-3 text-[#2FB37E]" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <div className="flex items-center justify-between gap-2 bg-cc-canvas border border-cc-border rounded px-2.5 py-1.5">
                        <div className="min-w-0">
                          <p className="text-[10px] text-amber-700 dark:text-amber-300 font-semibold">
                            {lang === 'tr' ? '3. CORS Header Testi (PowerShell)' : '3. Verify CORS Header'}
                          </p>
                          <code className="text-[10px] font-mono text-cc-secondary truncate block">
                            {winVerifyCorsCmd}
                          </code>
                        </div>
                        <button
                          type="button"
                          onClick={() => copyText(winVerifyCorsCmd, 'ollama-win-curl')}
                          className="shrink-0 p-1 bg-cc-subtle hover:bg-cc-hover text-cc-secondary rounded"
                        >
                          {copiedCmd === 'ollama-win-curl' ? (
                            <Check className="w-3 h-3 text-[#2FB37E]" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                        </button>
                      </div>

                      <div className="flex items-center justify-between gap-2 bg-cc-canvas border border-cc-border rounded px-2.5 py-1.5">
                        <div className="min-w-0">
                          <p className="text-[10px] text-emerald-700 dark:text-emerald-300 font-semibold">
                            macOS / Linux CORS
                          </p>
                          <code className="text-[10px] font-mono text-cc-secondary truncate block">
                            {corsMacCmd}
                          </code>
                        </div>
                        <button
                          type="button"
                          onClick={() => copyText(corsMacCmd, 'ollama-mac')}
                          className="shrink-0 p-1 bg-cc-subtle hover:bg-cc-hover text-cc-secondary rounded"
                        >
                          {copiedCmd === 'ollama-mac' ? (
                            <Check className="w-3 h-3 text-[#2FB37E]" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            );
          })()}

          {/* TAB 3: MULTI-PROVIDER AI & MCP / BASHCUT */}
          {activeTab === 'magic' && (
            <div className="space-y-4">
              {/* Multi-Provider AI Selector (Server Env Proxy - No UI API Key Inputs) */}
              <div className="bg-cc-surface border border-cc-border rounded-md p-3.5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-medium text-cc-text">
                      {lang === 'tr' ? 'Aktif AI Kurgu Sağlayıcısı' : 'Active AI Editing Provider'}
                    </p>
                    <p className="text-[11px] text-cc-muted">
                      {lang === 'tr'
                        ? 'API anahtarları sunucu ortam değişkenlerinden (.env / Secrets) güvenle okunur.'
                        : 'API keys are read securely from server environment secrets (.env).'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={onRefreshProviders}
                    className="flex items-center gap-1 px-2 py-1 text-[11px] text-cc-muted hover:text-cc-text bg-cc-subtle border border-cc-strong rounded transition-colors"
                  >
                    <RefreshCw className="w-3 h-3" />
                    {t(lang, 'refreshCache')}
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {providerList.map((prov) => {
                    const isSelected = settings.aiProvider === prov.id;
                    return (
                      <button
                        key={prov.id}
                        type="button"
                        onClick={() => onUpdateSettings({ aiProvider: prov.id as AiProviderId })}
                        className={`text-left p-3 rounded-md border transition-colors ${
                          isSelected
                            ? 'bg-cc-subtle border-[#E5A93C]'
                            : 'bg-cc-surface border-cc-border hover:border-[#34343E]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-cc-text">{prov.name}</span>
                          <span
                            className={`text-[10px] font-mono ${
                              prov.configured ? 'text-[#2FB37E]' : 'text-cc-muted'
                            }`}
                          >
                            {prov.configured
                              ? lang === 'tr'
                                ? 'Hazır'
                                : 'Ready'
                              : prov.envVar}
                          </span>
                        </div>
                        <p className="mt-1 text-[11px] font-mono text-cc-muted truncate">
                          {prov.id === 'ollama' ? settings.ollamaModel || prov.defaultModel : prov.defaultModel}
                        </p>
                      </button>
                    );
                  })}
                </div>

                {settings.aiProvider === 'ollama' && (
                  <div className="pt-1">
                    <OllamaModelPicker
                      lang={lang}
                      selectedModel={settings.ollamaModel}
                      onSelectModel={(model) => onUpdateSettings({ ollamaModel: model })}
                      ollamaBaseUrl={settings.ollamaBaseUrl}
                      onChangeBaseUrl={(url) => onUpdateSettings({ ollamaBaseUrl: url })}
                      models={ollamaModels}
                      reachable={ollamaReachable}
                      via={ollamaVia}
                      isLoading={isLoadingOllamaModels}
                      onRefresh={onRefreshOllamaModels}
                    />
                  </div>
                )}
              </div>

              <div className="bg-cc-surface border border-cc-border rounded-md p-3.5 space-y-2.5">
                <p className="text-xs font-medium text-cc-text">
                  {lang === 'tr' ? 'Varsayılan Magic Kurgu Motoru' : 'Default Magic Edit Engine'}
                </p>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      { id: 'hybrid', tr: 'Hibrit (Önerilen)', en: 'Hybrid (Rec.)' },
                      { id: 'local', tr: 'Yalnızca Yerel', en: 'Local Only' },
                      { id: 'gemini', tr: 'Yalnızca AI', en: 'AI Only' },
                    ] as const
                  ).map((mode) => (
                    <button
                      key={mode.id}
                      type="button"
                      onClick={() => onUpdateSettings({ magicEngineMode: mode.id })}
                      className={`py-2 text-xs font-medium rounded border transition-colors ${
                        settings.magicEngineMode === mode.id
                          ? 'bg-cc-hover border-[#E5A93C] text-cc-text'
                          : 'bg-cc-surface border-cc-border text-cc-muted hover:text-cc-text'
                      }`}
                    >
                      {lang === 'tr' ? mode.tr : mode.en}
                    </button>
                  ))}
                </div>
              </div>

              <div className="bg-cc-surface border border-cc-border rounded-md p-3.5 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-cc-text flex items-center gap-1.5">
                    <Terminal className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                    ClipCut MCP & bashcut CLI
                  </span>
                  <button
                    type="button"
                    onClick={() => copyText('bashcut', bashcutExample)}
                    className="flex items-center gap-1 text-[11px] text-amber-600 dark:text-amber-400"
                  >
                    {copiedCmd === 'bashcut' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                    {copiedCmd === 'bashcut' ? t(lang, 'copied') : 'Copy'}
                  </button>
                </div>
                <p className="text-[11px] text-cc-muted">
                  {lang === 'tr'
                    ? 'Açık zaman çizelgesi her 3.5 saniyede bir MCP köprüsüyle senkronize olur; Claude Code, Codex veya bashcut komutları doğrudan kurguya işlenir.'
                    : 'The open timeline syncs with the MCP bridge every 3.5s so Claude Code, Codex, or bashcut CLI agents can drive edits live.'}
                </p>
                <pre className="bg-cc-canvas border border-cc-border rounded p-2.5 text-[11px] font-mono text-cc-muted overflow-x-auto">
                  {bashcutExample}
                </pre>
              </div>
            </div>
          )}

          {/* TAB 4: PERFORMANCE, THEME, SAVED PROJECTS & TAURI DESKTOP */}
          {activeTab === 'performance' && (
            <div className="space-y-4">
              {/* Studio Theme Switcher (Dark / Light) */}
              <div className="bg-cc-surface border border-cc-border rounded-md p-3 flex items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-medium text-cc-text">
                    {lang === 'tr' ? 'Stüdyo Arayüz Teması' : 'Studio Interface Theme'}
                  </p>
                  <p className="text-[11px] text-cc-muted">
                    {lang === 'tr'
                      ? 'Açık temada video monitörü renk doğruluğu için mat siyah kalır.'
                      : 'Video monitor remains matte black in light mode for accurate color grading.'}
                  </p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {(
                    [
                      { id: 'dark' as ThemeMode, label: t(lang, 'themeDark'), icon: <Moon className="w-3.5 h-3.5" /> },
                      { id: 'light' as ThemeMode, label: t(lang, 'themeLight'), icon: <Sun className="w-3.5 h-3.5" /> },
                    ]
                  ).map((th) => (
                    <button
                      key={th.id}
                      type="button"
                      onClick={() => onUpdateSettings({ theme: th.id })}
                      className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded border transition-colors whitespace-nowrap ${
                        settings.theme === th.id
                          ? 'bg-cc-hover border-[#E5A93C] text-cc-text'
                          : 'bg-cc-surface border-cc-border text-cc-muted hover:text-cc-text'
                      }`}
                    >
                      {th.icon}
                      {th.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="bg-cc-surface border border-cc-border rounded-md p-3 space-y-2">
                  <p className="text-[11px] font-medium text-cc-secondary">
                    {lang === 'tr' ? 'Önizleme Çözünürlüğü (Düşük RAM)' : 'Preview Resolution (Low RAM)'}
                  </p>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(['full', 'half'] as const).map((q) => (
                      <button
                        key={q}
                        type="button"
                        onClick={() => onUpdateSettings({ previewQuality: q })}
                        className={`py-1.5 text-xs rounded border transition-colors ${
                          settings.previewQuality === q
                            ? 'bg-cc-hover border-[#E5A93C] text-cc-text'
                            : 'bg-cc-surface border-cc-border text-cc-muted hover:text-cc-text'
                        }`}
                      >
                        {q === 'full' ? '100% Full' : '50% Fast'}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="bg-cc-surface border border-cc-border rounded-md p-3 space-y-2">
                  <p className="text-[11px] font-medium text-cc-secondary">
                    {lang === 'tr' ? 'Otomatik Yerel Kayıt' : 'Auto-Save Interval'}
                  </p>
                  <div className="grid grid-cols-3 gap-1">
                    {[0, 30, 60].map((sec) => (
                      <button
                        key={sec}
                        type="button"
                        onClick={() => onUpdateSettings({ autosaveSeconds: sec })}
                        className={`py-1.5 text-xs font-mono rounded border transition-colors ${
                          settings.autosaveSeconds === sec
                            ? 'bg-cc-hover border-[#E5A93C] text-cc-text'
                            : 'bg-cc-surface border-cc-border text-cc-muted hover:text-cc-text'
                        }`}
                      >
                        {sec === 0 ? (lang === 'tr' ? 'Kapalı' : 'Off') : `${sec}s`}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Saved Local Projects */}
              <div className="space-y-2">
                <p className="text-xs font-medium text-cc-secondary">{t(lang, 'recentProjects')}</p>
                {savedProjects.length === 0 ? (
                  <p className="text-xs text-cc-muted py-3 border border-dashed border-cc-border rounded text-center">
                    {t(lang, 'noSavedProjects')}
                  </p>
                ) : (
                  <div className="max-h-36 overflow-y-auto space-y-1.5">
                    {savedProjects.map((proj) => (
                      <div
                        key={proj.id}
                        className="flex items-center justify-between gap-3 bg-cc-surface border border-cc-border rounded px-3 py-2"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-medium text-cc-text truncate">{proj.name}</p>
                          <p className="text-[11px] text-cc-muted font-mono tabular-nums">
                            {proj.aspectRatio} · {proj.clips.length} clips · {proj.captions.length} words
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              onLoadProject(proj);
                              onClose();
                            }}
                            className="px-2.5 py-1 text-[11px] font-medium bg-cc-hover hover:bg-cc-hover text-cc-text rounded transition-colors"
                          >
                            {t(lang, 'loadProject')}
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteSavedProject(proj.id)}
                            className="p-1 text-cc-muted hover:text-[#E5484D] rounded transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Tauri v2 Native Build */}
              <div className="bg-cc-surface border border-cc-border rounded-md p-3.5 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-cc-text">
                    Tauri v2 (Rust) — {capabilities.isTauri ? 'Native Desktop Active' : 'Browser Mode (Build Ready)'}
                  </span>
                  <button
                    type="button"
                    onClick={() => copyText('tauri', tauriBuildCmd)}
                    className="flex items-center gap-1 text-[11px] text-amber-600 dark:text-amber-400"
                  >
                    {copiedCmd === 'tauri' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                    {copiedCmd === 'tauri' ? t(lang, 'copied') : 'Copy'}
                  </button>
                </div>
                <pre className="bg-cc-canvas border border-cc-border rounded px-3 py-2 text-[11px] font-mono text-cc-secondary">
                  {tauriBuildCmd}
                </pre>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
