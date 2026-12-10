import React, { useEffect, useState } from 'react';
import {
  Check,
  Cloud,
  Eye,
  RefreshCw,
  Server,
} from 'lucide-react';
import type { Language, OllamaModelInfo, StudioSettings } from '../../types/studio';
import type { SettingsTab } from '../SettingsModal';
import {
  normalizeOllamaBaseUrl,
  probeOllamaServerPort,
} from '../../engine/ollamaClient';

export interface AiProviderMenuProps {
  aiMenuVisionOnly: boolean;
  handleManualRefreshOllama: () => void;
  handleUpdateSettings: (patch: Partial<StudioSettings>) => void;
  isLoadingOllamaModels: boolean;
  lang: Language;
  ollamaModels: OllamaModelInfo[];
  ollamaReachable: boolean;
  refreshOllamaModels: (force?: boolean) => Promise<void>;
  setAiMenuOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setAiMenuVisionOnly: React.Dispatch<React.SetStateAction<boolean>>;
  setSettingsInitialTab: React.Dispatch<React.SetStateAction<SettingsTab>>;
  setSettingsOpen: React.Dispatch<React.SetStateAction<boolean>>;
  settings: StudioSettings;
  showToast: (msg: string) => void;
}

export function AiProviderMenu({
  aiMenuVisionOnly,
  handleManualRefreshOllama,
  handleUpdateSettings,
  isLoadingOllamaModels,
  lang,
  ollamaModels,
  ollamaReachable,
  refreshOllamaModels,
  setAiMenuOpen,
  setAiMenuVisionOnly,
  setSettingsInitialTab,
  setSettingsOpen,
  settings,
  showToast,
}: AiProviderMenuProps) {
  const [endpointDraft, setEndpointDraft] = useState(settings.ollamaBaseUrl);
  const [isProbingEndpoint, setIsProbingEndpoint] = useState(false);

  useEffect(() => {
    setEndpointDraft(settings.ollamaBaseUrl);
  }, [settings.ollamaBaseUrl]);

  const handleQuickProbeEndpoint = async () => {
    const normalized = normalizeOllamaBaseUrl(endpointDraft);
    setEndpointDraft(normalized);
    handleUpdateSettings({ ollamaBaseUrl: normalized });
    setIsProbingEndpoint(true);
    try {
      const res = await probeOllamaServerPort(normalized);
      if (res.ollamaRunning) {
        await refreshOllamaModels(true);
        showToast(
          lang === 'tr'
            ? `Ollama bağlı: ${res.host}:${res.port} (${res.installedCount} model · ${res.latencyMs}ms)`
            : `Ollama connected: ${res.host}:${res.port} (${res.installedCount} models · ${res.latencyMs}ms)`
        );
      } else {
        showToast(
          res.error ||
            (lang === 'tr'
              ? `${res.host}:${res.port} portunda Ollama bulunamadı.`
              : `No Ollama found at ${res.host}:${res.port}.`)
        );
      }
    } finally {
      setIsProbingEndpoint(false);
    }
  };

  return (
    <div className="absolute right-0 top-full mt-1.5 w-80 bg-cc-surface border border-cc-strong rounded-lg shadow-2xl p-2.5 z-[60] space-y-2.5">
      {/* Explicit Provider Quick Toggle: Gemini ↔ Ollama */}
      <div>
        <p className="px-1 text-[10px] font-semibold uppercase tracking-wider text-cc-muted mb-1.5">
          {lang === 'tr' ? 'HIZLI SAĞLAYICI GEÇİŞİ' : 'QUICK PROVIDER SWITCH'}
        </p>
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => {
              handleUpdateSettings({ aiProvider: 'gemini' });
              showToast(
                lang === 'tr'
                  ? 'AI sağlayıcısı: Google Gemini (Bulut)'
                  : 'AI Provider: Google Gemini (Cloud)'
              );
            }}
            className={`px-2.5 py-2 rounded-md border text-left transition-colors ${
              settings.aiProvider === 'gemini'
                ? 'bg-amber-50 dark:bg-amber-950/50 border-[#E5A93C] text-amber-700 dark:text-amber-300'
                : 'bg-cc-surface border-cc-border text-cc-muted hover:text-cc-text'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold flex items-center gap-1.5">
                <Cloud className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                Gemini
              </span>
              {settings.aiProvider === 'gemini' && (
                <Check className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
              )}
            </div>
            <p className="text-[10px] opacity-75 mt-0.5">
              {lang === 'tr' ? 'Bulut · Çoklu-ortam' : 'Cloud · Multimodal'}
            </p>
          </button>

          <button
            type="button"
            onClick={() => {
              handleUpdateSettings({ aiProvider: 'ollama' });
              void refreshOllamaModels(false);
              showToast(
                lang === 'tr'
                  ? `AI sağlayıcısı: Yerel Ollama (${settings.ollamaModel})`
                  : `AI Provider: Local Ollama (${settings.ollamaModel})`
              );
            }}
            className={`px-2.5 py-2 rounded-md border text-left transition-colors ${
              settings.aiProvider === 'ollama'
                ? 'bg-emerald-50 dark:bg-emerald-950/50 border-[#2FB37E] text-emerald-700 dark:text-emerald-300'
                : 'bg-cc-surface border-cc-border text-cc-muted hover:text-cc-text'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold flex items-center gap-1.5">
                <Server className="w-3.5 h-3.5 text-[#2FB37E]" />
                Ollama
              </span>
              {settings.aiProvider === 'ollama' && (
                <Check className="w-3.5 h-3.5 text-[#2FB37E]" />
              )}
            </div>
            <p className="text-[10px] opacity-75 mt-0.5">
              {ollamaReachable
                ? lang === 'tr'
                  ? 'Yerel · Çevrimiçi'
                  : 'Local · Online'
                : lang === 'tr'
                  ? 'Yerel · Çevrimdışı'
                  : 'Local · Offline'}
            </p>
          </button>
        </div>
        <p className="text-[10px] text-cc-muted mt-1 px-0.5">
          {lang === 'tr'
            ? 'Otomatik Gemini geçişi kapalıdır; sağlayıcı yalnızca sizin seçiminizle değişir.'
            : 'Auto-fallback to Gemini is disabled; provider switches only on your choice.'}
        </p>
      </div>

      {/* Ollama Models List with Vision Filter */}
      <div className="border-t border-cc-border pt-2">
        <div className="flex items-center justify-between gap-1.5 mb-1.5">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-cc-muted">
            {lang === 'tr' ? 'OLLAMA MODELLERİ' : 'OLLAMA MODELS'}
          </span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              role="switch"
              aria-checked={aiMenuVisionOnly}
              onClick={() => setAiMenuVisionOnly((v) => !v)}
              title={
                lang === 'tr'
                  ? 'Yalnızca görsel işleme (Vision) destekli modelleri göster'
                  : 'Show only Vision-capable models'
              }
              className={`flex items-center gap-1.5 px-1.5 py-0.5 rounded border text-[10px] font-medium transition-colors ${
                aiMenuVisionOnly
                  ? 'bg-sky-50 dark:bg-sky-950/50 border-[#38BDF8] text-sky-700 dark:text-sky-300'
                  : 'bg-cc-surface border-cc-border text-cc-muted hover:text-cc-text'
              }`}
            >
              <Eye className="w-2.5 h-2.5" />
              <span>{lang === 'tr' ? 'Vision Yetenekli' : 'Vision-Capable'}</span>
              <span
                className={`w-5 h-3 rounded-full p-0.5 transition-colors flex items-center ${
                  aiMenuVisionOnly ? 'bg-[#38BDF8] justify-end' : 'bg-cc-hover justify-start'
                }`}
              >
                <span className="w-2 h-2 rounded-full bg-white" />
              </span>
            </button>
            <button
              type="button"
              onClick={handleManualRefreshOllama}
              disabled={isLoadingOllamaModels}
              title={lang === 'tr' ? 'Yerel modelleri yenile' : 'Refresh local models'}
              className="p-1 rounded bg-cc-surface border border-cc-border text-cc-muted hover:text-cc-text transition-colors"
            >
              <RefreshCw
                className={`w-3 h-3 ${isLoadingOllamaModels ? 'animate-spin text-[#2FB37E]' : ''}`}
              />
            </button>
          </div>
        </div>

        <div className="max-h-48 overflow-y-auto space-y-1 pr-0.5">
          {ollamaModels
            .filter((m) => (aiMenuVisionOnly ? m.supportsVision : true))
            .map((m) => {
              const isActive =
                settings.aiProvider === 'ollama' && settings.ollamaModel === m.name;
              return (
                <button
                  key={m.name}
                  type="button"
                  onClick={() => {
                    handleUpdateSettings({
                      aiProvider: 'ollama',
                      ollamaModel: m.name,
                    });
                    setAiMenuOpen(false);
                    showToast(
                      lang === 'tr'
                        ? `Ollama modeli seçildi: ${m.name}`
                        : `Selected Ollama model: ${m.name}`
                    );
                  }}
                  className={`w-full text-left px-2 py-1.5 rounded-md border flex items-center justify-between gap-2 transition-colors ${
                    isActive
                      ? 'bg-emerald-50 dark:bg-emerald-950/50 border-[#2FB37E] text-white'
                      : 'bg-cc-surface border-transparent hover:border-cc-strong text-cc-secondary'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[11px] font-mono truncate">{m.name}</span>
                      {m.installed && (
                        <span className="text-[8px] font-semibold px-1 py-0.5 rounded bg-[#2FB37E]/20 text-emerald-700 dark:text-emerald-300 shrink-0">
                          {lang === 'tr' ? 'Yüklü' : 'Installed'}
                        </span>
                      )}
                      {m.supportsVision && (
                        <span className="text-[8px] font-semibold px-1 py-0.5 rounded bg-[#E5A93C]/20 text-amber-700 dark:text-amber-300 shrink-0">
                          Vision
                        </span>
                      )}
                    </div>
                    <p className="text-[10px] text-cc-muted truncate">
                      {m.sizeLabel}
                      {m.family ? ` · ${m.family}` : ''}
                      {m.supportsVision
                        ? lang === 'tr'
                          ? ' · Görüntü analizi'
                          : ' · Vision analysis'
                        : lang === 'tr'
                          ? ' · Metin / Kurgu'
                          : ' · Text / Editing'}
                    </p>
                  </div>
                  {isActive && <Check className="w-3.5 h-3.5 text-[#2FB37E] shrink-0" />}
                </button>
              );
            })}
        </div>
      </div>

      <div className="border-t border-cc-border pt-2 space-y-1.5">
        <div className="flex items-center gap-1">
          <input
            type="text"
            value={endpointDraft}
            onChange={(e) => setEndpointDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void handleQuickProbeEndpoint();
              }
            }}
            placeholder="192.168.1.50:11434"
            title={
              lang === 'tr'
                ? 'Yerel PC veya uzak sunucu IP:Port adresi'
                : 'Local PC or remote server IP:Port'
            }
            className="flex-1 min-w-0 bg-cc-canvas border border-cc-border focus:border-[#2FB37E] rounded px-2 py-1 text-[10px] font-mono text-cc-text focus:outline-none"
          />
          <button
            type="button"
            disabled={isProbingEndpoint}
            onClick={() => void handleQuickProbeEndpoint()}
            className="px-2 py-1 text-[10px] font-semibold bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white rounded whitespace-nowrap transition-colors"
          >
            {isProbingEndpoint
              ? '...'
              : lang === 'tr'
                ? 'Yokla'
                : 'Probe'}
          </button>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-[10px] text-cc-muted truncate max-w-[165px]">
            {lang === 'tr' ? 'Sunucu IP:Port destekler' : 'Supports server IP:Port'}
          </span>
          <button
            type="button"
            onClick={() => {
              setAiMenuOpen(false);
              setSettingsInitialTab('local_ai');
              setSettingsOpen(true);
            }}
            className="text-[11px] font-medium text-[#2FB37E] hover:text-emerald-700 dark:text-emerald-300 transition-colors whitespace-nowrap"
          >
            {lang === 'tr' ? 'Yerel AI Ayarları →' : 'Local AI Settings →'}
          </button>
        </div>
      </div>
    </div>
  );
}
