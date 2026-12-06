import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Cpu,
  Download,
  HardDrive,
  Keyboard,
  Moon,
  RefreshCw,
  RotateCcw,
  Settings,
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

export type SettingsTab = 'models' | 'shortcuts' | 'magic' | 'performance';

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

const SHORTCUT_LABELS: Record<ShortcutAction, { tr: string; en: string }> = {
  playPause: { tr: 'Oynat / Duraklat', en: 'Play / Pause' },
  selectTool: { tr: 'Seçim Aracı', en: 'Select Tool' },
  bladeTool: { tr: 'Jilet / Kesme Aracı', en: 'Blade / Cut Tool' },
  split: { tr: 'Oynatma Kafasından Böl', en: 'Split at Playhead' },
  rippleDelete: { tr: 'Boşluksuz Sil (Ripple Delete)', en: 'Ripple Delete' },
  marker: { tr: 'İşaretçi Ekle (Marker)', en: 'Add Marker' },
  markIn: { tr: 'Giriş Noktası (Mark In)', en: 'Mark In Point' },
  markOut: { tr: 'Çıkış Noktası (Mark Out)', en: 'Mark Out Point' },
  cropToggle: { tr: 'Kadraj Kırpma Kutusu', en: 'Toggle Crop Overlay' },
  compareGrade: { tr: 'Renk Önce / Sonra Karşılaştır', en: 'Before / After Grade' },
  freezeFrame: { tr: 'Kare Dondur (Freeze Frame)', en: 'Freeze Frame' },
  duplicateClip: { tr: 'Klibi Çoğalt', en: 'Duplicate Clip' },
  magicPanel: { tr: 'Magic AI Paneli', en: 'Magic AI Panel' },
  saveProject: { tr: 'Projeyi Yerel Kaydet', en: 'Save Local Project' },
};

const FALLBACK_PROVIDERS: AiProviderStatus[] = [
  { id: 'gemini', name: 'Google Gemini (Multimodal)', configured: true, defaultModel: 'gemini-4-hydrogen', supportsVision: true, envVar: 'GEMINI_API_KEY' },
  { id: 'openai', name: 'OpenAI (GPT-4o / Vision)', configured: false, defaultModel: 'gpt-4o', supportsVision: true, envVar: 'OPENAI_API_KEY' },
  { id: 'claude', name: 'Anthropic Claude (Sonnet Vision)', configured: false, defaultModel: 'claude-sonnet-4-20250514', supportsVision: true, envVar: 'ANTHROPIC_API_KEY' },
  { id: 'ollama', name: 'Local Ollama (On-Device)', configured: true, defaultModel: 'llama3.2-vision', supportsVision: true, envVar: 'OLLAMA_BASE_URL' },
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
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);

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
  const bashcutExample = `# Editroom bashcut / MCP örneği
curl -X POST http://localhost:3000/api/mcp/timeline/command \\
  -H "Content-Type: application/json" \\
  -d '{"source":"bashcut","action":{"type":"cut_to_beat"}}'`;

  const providerList = aiProviders.length > 0 ? aiProviders : FALLBACK_PROVIDERS;

  const tabs: Array<{ id: SettingsTab; label: string; icon: React.ReactNode }> = [
    { id: 'models', label: t(lang, 'modelsTab'), icon: <Cpu className="w-3.5 h-3.5" /> },
    { id: 'shortcuts', label: t(lang, 'shortcutsTab'), icon: <Keyboard className="w-3.5 h-3.5" /> },
    { id: 'magic', label: t(lang, 'aiProvidersTab'), icon: <Sparkles className="w-3.5 h-3.5" /> },
    { id: 'performance', label: t(lang, 'performanceTab'), icon: <HardDrive className="w-3.5 h-3.5" /> },
  ];

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-[2px] flex items-center justify-center p-4">
      <div className="w-full max-w-3xl max-h-[86vh] bg-[#111114] border border-[#27272E] rounded-lg overflow-hidden shadow-2xl flex flex-col">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[#242429] flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2">
            <Settings className="w-4 h-4 text-[#E5A93C]" />
            <h2 className="text-sm font-semibold text-[#F4F4F5]">{t(lang, 'settingsTitle')}</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-[#8E8E98] hover:text-white rounded transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="px-5 pt-2.5 pb-2 border-b border-[#242429] flex items-center gap-1.5 overflow-x-auto shrink-0">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                activeTab === tab.id
                  ? 'bg-[#22222A] text-[#F4F4F5]'
                  : 'text-[#8E8E98] hover:text-[#F4F4F5]'
              }`}
            >
              {tab.icon}
              {tab.label}
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* TAB 1: HARFIYEN MODELS (WEBGPU / WASM / ONNX + ACCURACY) */}
          {activeTab === 'models' && (
            <div className="space-y-4">
              {/* Device capability summary + batch download */}
              <div className="bg-[#16161A] border border-[#242429] rounded-md p-3.5 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <p className="text-xs font-medium text-[#F4F4F5]">
                    {lang === 'tr' ? 'Tarayıcı İçi Yerel Model Motoru (ONNX / Transformers.js)' : 'Local Browser ONNX Model Engine (Transformers.js)'}
                  </p>
                  <p className="text-[11px] text-[#8E8E98] font-mono tabular-nums">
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
              <div className="bg-[#16161A] border border-[#242429] rounded-md p-3 flex flex-wrap items-center justify-between gap-2.5">
                <div className="space-y-0.5 min-w-0">
                  <p className="text-[11px] font-medium text-[#D4D4D8]">
                    {lang === 'tr' ? 'Model Önbellek Depolaması' : 'Local Model Cache Storage'}
                  </p>
                  <p className="text-[11px] text-[#8E8E98] font-mono tabular-nums">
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
                    className="flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium bg-[#1F1F26] hover:bg-[#2A2A34] border border-[#2F2F38] text-[#D4D4D8] hover:text-white rounded transition-colors whitespace-nowrap"
                  >
                    <RefreshCw className="w-3 h-3" />
                    {t(lang, 'refreshCache')}
                  </button>
                  <button
                    type="button"
                    disabled={isClearingCache || downloadingId !== null}
                    onClick={() => void handleClearAllCaches()}
                    className="flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium bg-[#241316] hover:bg-[#341A1F] disabled:opacity-40 border border-[#5C242B] text-[#FCA5A5] rounded transition-colors whitespace-nowrap"
                  >
                    <Trash2 className="w-3 h-3" />
                    {t(lang, 'clearAllCache')}
                  </button>
                </div>
              </div>

              {cacheMessage && (
                <div className="text-xs text-[#A7F3D0] bg-[#13221C] border border-[#214B3A] rounded px-3 py-2">
                  {cacheMessage}
                </div>
              )}

              {/* Compute Device Selector (MODEL NEREDE ÇALIŞSIN: Otomatik / WebGPU / WASM) */}
              <div className="bg-[#16161A] border border-[#242429] rounded-md p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-[#A1A1AA]">
                    {lang === 'tr' ? 'Model Nerede Çalışsın (Performans)' : 'Compute Device (Performance)'}
                  </p>
                  <span className="text-[11px] font-mono text-[#E5A93C]">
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
                            ? 'bg-[#22222A] border-[#E5A93C] text-white'
                            : 'bg-[#111114] border-[#242429] text-[#A1A1AA] hover:border-[#34343E] hover:text-white'
                        }`}
                      >
                        <p className="text-xs font-semibold">
                          {lang === 'tr' ? opt.titleTr : opt.titleEn}
                        </p>
                        <p className="mt-0.5 text-[10px] text-[#8E8E98] leading-snug">
                          {lang === 'tr' ? opt.descTr : opt.descEn}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Accuracy Profile + Source & Target Language Selectors */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="bg-[#16161A] border border-[#242429] rounded-md p-3 space-y-2">
                  <p className="text-[11px] font-medium text-[#D4D4D8]">
                    {lang === 'tr' ? 'Doğruluk Profili' : 'Accuracy Mode'}
                  </p>
                  <div className="grid grid-cols-3 gap-1">
                    {(
                      [
                        { id: 'fast', tr: 'Hızlı', en: 'Fast' },
                        { id: 'balanced', tr: 'Dengeli', en: 'Balanced' },
                        { id: 'accurate', tr: 'Doğru', en: 'Accurate' },
                      ] as Array<{ id: AccuracyMode; tr: string; en: string }>
                    ).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => onUpdateSettings({ accuracyMode: m.id })}
                        className={`py-1.5 text-[11px] font-medium rounded border transition-colors ${
                          settings.accuracyMode === m.id
                            ? 'bg-[#22222A] border-[#E5A93C] text-white'
                            : 'bg-[#111114] border-[#242429] text-[#8E8E98] hover:text-white'
                        }`}
                      >
                        {lang === 'tr' ? m.tr : m.en}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="bg-[#16161A] border border-[#242429] rounded-md p-3 space-y-2">
                  <p className="text-[11px] font-medium text-[#D4D4D8]">
                    {lang === 'tr' ? 'Videodaki Dil (Kaynak)' : 'Source Video Language'}
                  </p>
                  <select
                    value={settings.transcriptionLang}
                    onChange={(e) =>
                      onUpdateSettings({
                        transcriptionLang: e.target.value as TranscriptionLangCode,
                      })
                    }
                    className="w-full bg-[#0E0E12] border border-[#2C2C35] rounded px-2 py-1.5 text-xs text-[#F4F4F5] focus:outline-none focus:border-[#E5A93C]"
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

                <div className="bg-[#16161A] border border-[#242429] rounded-md p-3 space-y-2">
                  <p className="text-[11px] font-medium text-[#D4D4D8]">
                    {lang === 'tr' ? 'Hedef Çeviri Dili' : 'Target Translation Lang'}
                  </p>
                  <select
                    value={settings.targetTranslationLang}
                    onChange={(e) =>
                      onUpdateSettings({
                        targetTranslationLang: e.target.value as TargetLangCode,
                      })
                    }
                    className="w-full bg-[#0E0E12] border border-[#2C2C35] rounded px-2 py-1.5 text-xs text-[#F4F4F5] focus:outline-none focus:border-[#E5A93C]"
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
                <div className="bg-[#18181E] border border-[#E5A93C]/50 rounded-md p-3 space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-[#F4F4F5] font-medium truncate">{downloadStatus}</span>
                    <span className="font-mono tabular-nums text-[#E5A93C]">{downloadProgress}%</span>
                  </div>
                  <div className="h-1.5 bg-[#09090B] rounded-full overflow-hidden">
                    <div
                      className="h-full bg-[#E5A93C] transition-all duration-150"
                      style={{ width: `${downloadProgress}%` }}
                    />
                  </div>
                </div>
              )}

              {modelError && (
                <div className="text-xs text-[#FCA5A5] bg-[#241316] border border-[#5C242B] rounded px-3 py-2">
                  {modelError}
                </div>
              )}

              {/* Harfiyen Model Cards */}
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
                          ? 'bg-[#1B1B22] border-[#E5A93C]'
                          : 'bg-[#16161A] border-[#242429] hover:border-[#34343E]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 space-y-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-xs font-semibold text-[#F4F4F5]">
                              {spec.name}
                            </span>
                            <span className="text-[11px] font-mono tabular-nums text-[#8E8E98]">
                              {cachedMb ?? spec.sizeLabel}
                            </span>
                            <span className="text-[#3A3A44]" aria-hidden="true">·</span>
                            <span className="text-[11px] text-[#A1A1AA]">
                              {lang === 'tr' ? spec.languagesTr : spec.languagesEn}
                            </span>
                          </div>
                          <p className="text-[11px] text-[#8E8E98] leading-relaxed">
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
                                : 'bg-[#222228] border-[#2F2F38] text-[#D4D4D8] hover:text-white'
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
                                className="flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium bg-[#1F1F26] hover:bg-[#2A2A34] disabled:opacity-40 border border-[#2F2F38] text-[#F4F4F5] rounded transition-colors whitespace-nowrap"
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
                                  className="p-1.5 text-[#8E8E98] hover:text-[#E5484D] bg-[#1F1F26] border border-[#2F2F38] rounded transition-colors"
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
                <p className="text-xs font-semibold text-[#F4F4F5]">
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
                          ? 'bg-[#1B1B22] border-[#60A5FA]'
                          : 'bg-[#16161A] border-[#242429] hover:border-[#34343E]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 space-y-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-xs font-semibold text-[#F4F4F5]">
                              {tspec.name}
                            </span>
                            <span className="text-[11px] font-mono tabular-nums text-[#8E8E98]">
                              {cachedMb ?? tspec.sizeLabel}
                            </span>
                          </div>
                          <p className="text-[11px] text-[#8E8E98] leading-relaxed">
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
                                : 'bg-[#222228] border-[#2F2F38] text-[#D4D4D8] hover:text-white'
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
                                className="flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium bg-[#1F1F26] hover:bg-[#2A2A34] disabled:opacity-40 border border-[#2F2F38] text-[#F4F4F5] rounded transition-colors whitespace-nowrap"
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
                                  className="p-1.5 text-[#8E8E98] hover:text-[#E5484D] bg-[#1F1F26] border border-[#2F2F38] rounded transition-colors"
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

          {/* TAB 2: EDITROOM EDITABLE KEYBOARD SHORTCUTS */}
          {activeTab === 'shortcuts' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <p className="text-xs text-[#A1A1AA]">
                  {lang === 'tr'
                    ? 'Herhangi bir kısayol tuşuna tıklayın ve yeni tuş kombinasyonuna basın. Değişiklikler yerel olarak kaydedilir.'
                    : 'Click any key binding and press a new key combo to rebind. Saved locally.'}
                </p>
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ shortcuts: { ...DEFAULT_SHORTCUTS } })}
                  className="flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium text-[#D4D4D8] hover:text-white bg-[#1B1B21] border border-[#2A2A32] rounded transition-colors whitespace-nowrap"
                >
                  <RotateCcw className="w-3 h-3" />
                  {t(lang, 'reset')}
                </button>
              </div>

              <div className="divide-y divide-[#222228] border border-[#242429] rounded-md bg-[#16161A]">
                {(Object.keys(SHORTCUT_LABELS) as ShortcutAction[]).map((action) => {
                  const isListening = listeningAction === action;
                  return (
                    <div
                      key={action}
                      className="px-3.5 py-2.5 flex items-center justify-between gap-4"
                    >
                      <span className="text-xs text-[#E4E4E7]">
                        {lang === 'tr' ? SHORTCUT_LABELS[action].tr : SHORTCUT_LABELS[action].en}
                      </span>
                      <button
                        type="button"
                        onClick={() => setListeningAction(isListening ? null : action)}
                        className={`min-w-[110px] px-2.5 py-1 text-xs font-mono text-center rounded border transition-colors ${
                          isListening
                            ? 'bg-[#E5A93C]/20 border-[#E5A93C] text-[#E5A93C]'
                            : 'bg-[#0E0E11] border-[#2C2C34] text-[#F4F4F5] hover:border-[#444452]'
                        }`}
                      >
                        {isListening
                          ? lang === 'tr'
                            ? 'Tuşa basın...'
                            : 'Press key...'
                          : settings.shortcuts[action]}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* TAB 3: MULTI-PROVIDER AI & MCP / BASHCUT */}
          {activeTab === 'magic' && (
            <div className="space-y-4">
              {/* Multi-Provider AI Selector (Server Env Proxy - No UI API Key Inputs) */}
              <div className="bg-[#16161A] border border-[#242429] rounded-md p-3.5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-medium text-[#F4F4F5]">
                      {lang === 'tr' ? 'Aktif AI Kurgu Sağlayıcısı' : 'Active AI Editing Provider'}
                    </p>
                    <p className="text-[11px] text-[#8E8E98]">
                      {lang === 'tr'
                        ? 'API anahtarları sunucu ortam değişkenlerinden (.env / Secrets) güvenle okunur.'
                        : 'API keys are read securely from server environment secrets (.env).'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={onRefreshProviders}
                    className="flex items-center gap-1 px-2 py-1 text-[11px] text-[#A1A1AA] hover:text-white bg-[#1F1F26] border border-[#2F2F38] rounded transition-colors"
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
                            ? 'bg-[#1D1D25] border-[#E5A93C]'
                            : 'bg-[#111114] border-[#242429] hover:border-[#34343E]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-[#F4F4F5]">{prov.name}</span>
                          <span
                            className={`text-[10px] font-mono ${
                              prov.configured ? 'text-[#2FB37E]' : 'text-[#8E8E98]'
                            }`}
                          >
                            {prov.configured
                              ? lang === 'tr'
                                ? 'Hazır'
                                : 'Ready'
                              : prov.envVar}
                          </span>
                        </div>
                        <p className="mt-1 text-[11px] font-mono text-[#8E8E98] truncate">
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

              <div className="bg-[#16161A] border border-[#242429] rounded-md p-3.5 space-y-2.5">
                <p className="text-xs font-medium text-[#F4F4F5]">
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
                          ? 'bg-[#22222A] border-[#E5A93C] text-white'
                          : 'bg-[#111114] border-[#242429] text-[#8E8E98] hover:text-white'
                      }`}
                    >
                      {lang === 'tr' ? mode.tr : mode.en}
                    </button>
                  ))}
                </div>
              </div>

              <div className="bg-[#16161A] border border-[#242429] rounded-md p-3.5 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-[#F4F4F5] flex items-center gap-1.5">
                    <Terminal className="w-3.5 h-3.5 text-[#E5A93C]" />
                    Editroom MCP & bashcut CLI
                  </span>
                  <button
                    type="button"
                    onClick={() => copyText('bashcut', bashcutExample)}
                    className="flex items-center gap-1 text-[11px] text-[#E5A93C]"
                  >
                    {copiedCmd === 'bashcut' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                    {copiedCmd === 'bashcut' ? t(lang, 'copied') : 'Copy'}
                  </button>
                </div>
                <p className="text-[11px] text-[#8E8E98]">
                  {lang === 'tr'
                    ? 'Açık zaman çizelgesi her 3.5 saniyede bir MCP köprüsüyle senkronize olur; Claude Code, Codex veya bashcut komutları doğrudan kurguya işlenir.'
                    : 'The open timeline syncs with the MCP bridge every 3.5s so Claude Code, Codex, or bashcut CLI agents can drive edits live.'}
                </p>
                <pre className="bg-[#09090B] border border-[#242429] rounded p-2.5 text-[11px] font-mono text-[#A1A1AA] overflow-x-auto">
                  {bashcutExample}
                </pre>
              </div>
            </div>
          )}

          {/* TAB 4: PERFORMANCE, THEME, SAVED PROJECTS & TAURI DESKTOP */}
          {activeTab === 'performance' && (
            <div className="space-y-4">
              {/* Studio Theme Switcher (Dark / Light) */}
              <div className="bg-[#16161A] border border-[#242429] rounded-md p-3 flex items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-medium text-[#F4F4F5]">
                    {lang === 'tr' ? 'Stüdyo Arayüz Teması' : 'Studio Interface Theme'}
                  </p>
                  <p className="text-[11px] text-[#8E8E98]">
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
                          ? 'bg-[#22222A] border-[#E5A93C] text-white'
                          : 'bg-[#111114] border-[#242429] text-[#8E8E98] hover:text-white'
                      }`}
                    >
                      {th.icon}
                      {th.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="bg-[#16161A] border border-[#242429] rounded-md p-3 space-y-2">
                  <p className="text-[11px] font-medium text-[#D4D4D8]">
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
                            ? 'bg-[#22222A] border-[#E5A93C] text-white'
                            : 'bg-[#111114] border-[#242429] text-[#8E8E98] hover:text-white'
                        }`}
                      >
                        {q === 'full' ? '100% Full' : '50% Fast'}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="bg-[#16161A] border border-[#242429] rounded-md p-3 space-y-2">
                  <p className="text-[11px] font-medium text-[#D4D4D8]">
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
                            ? 'bg-[#22222A] border-[#E5A93C] text-white'
                            : 'bg-[#111114] border-[#242429] text-[#8E8E98] hover:text-white'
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
                <p className="text-xs font-medium text-[#D4D4D8]">{t(lang, 'recentProjects')}</p>
                {savedProjects.length === 0 ? (
                  <p className="text-xs text-[#71717A] py-3 border border-dashed border-[#242429] rounded text-center">
                    {t(lang, 'noSavedProjects')}
                  </p>
                ) : (
                  <div className="max-h-36 overflow-y-auto space-y-1.5">
                    {savedProjects.map((proj) => (
                      <div
                        key={proj.id}
                        className="flex items-center justify-between gap-3 bg-[#16161A] border border-[#242429] rounded px-3 py-2"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-medium text-[#F4F4F5] truncate">{proj.name}</p>
                          <p className="text-[11px] text-[#8E8E98] font-mono tabular-nums">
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
                            className="px-2.5 py-1 text-[11px] font-medium bg-[#222228] hover:bg-[#2E2E38] text-white rounded transition-colors"
                          >
                            {t(lang, 'loadProject')}
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteSavedProject(proj.id)}
                            className="p-1 text-[#71717A] hover:text-[#E5484D] rounded transition-colors"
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
              <div className="bg-[#16161A] border border-[#242429] rounded-md p-3.5 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-[#F4F4F5]">
                    Tauri v2 (Rust) — {capabilities.isTauri ? 'Native Desktop Active' : 'Browser Mode (Build Ready)'}
                  </span>
                  <button
                    type="button"
                    onClick={() => copyText('tauri', tauriBuildCmd)}
                    className="flex items-center gap-1 text-[11px] text-[#E5A93C]"
                  >
                    {copiedCmd === 'tauri' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                    {copiedCmd === 'tauri' ? t(lang, 'copied') : 'Copy'}
                  </button>
                </div>
                <pre className="bg-[#09090B] border border-[#242429] rounded px-3 py-2 text-[11px] font-mono text-[#D4D4D8]">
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
