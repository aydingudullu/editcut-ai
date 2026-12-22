import React, { useState } from 'react';
import { Eye, RefreshCw } from 'lucide-react';
import { Language, OllamaModelInfo } from '../types/studio';
import {
  normalizeOllamaBaseUrl,
  OllamaPortProbeResult,
  probeOllamaServerPort,
} from '../engine/ollamaClient';

interface OllamaModelPickerProps {
  lang: Language;
  selectedModel: string;
  onSelectModel: (model: string) => void;
  ollamaBaseUrl: string;
  onChangeBaseUrl: (url: string) => void;
  models: OllamaModelInfo[];
  reachable: boolean;
  via: 'browser' | 'server' | 'offline';
  isLoading: boolean;
  onRefresh: () => void;
  compact?: boolean;
}

export const OllamaModelPicker: React.FC<OllamaModelPickerProps> = ({
  lang,
  selectedModel,
  onSelectModel,
  ollamaBaseUrl,
  onChangeBaseUrl,
  models,
  reachable,
  via,
  isLoading,
  onRefresh,
  compact = false,
}) => {
  const [visionOnly, setVisionOnly] = useState(false);
  const [isProbing, setIsProbing] = useState(false);
  const [probeResult, setProbeResult] = useState<OllamaPortProbeResult | null>(null);

  const handleProbe = async () => {
    const normalized = normalizeOllamaBaseUrl(ollamaBaseUrl);
    if (normalized !== ollamaBaseUrl) {
      onChangeBaseUrl(normalized);
    }
    setIsProbing(true);
    try {
      const res = await probeOllamaServerPort(normalized);
      setProbeResult(res);
      if (res.ollamaRunning) {
        onRefresh();
      }
    } finally {
      setIsProbing(false);
    }
  };

  const filteredModels = visionOnly ? models.filter((m) => m.supportsVision) : models;
  const installedModels = filteredModels.filter((m) => m.installed);
  const recommendedModels = filteredModels.filter((m) => !m.installed);
  const totalInstalledCount = models.filter((m) => m.installed).length;
  const visionCount = models.filter((m) => m.supportsVision).length;
  const isCustomModel =
    Boolean(selectedModel.trim()) &&
    !filteredModels.some((m) => m.name.toLowerCase() === selectedModel.trim().toLowerCase());

  return (
    <div
      className={`bg-cc-surface border border-cc-border rounded-md ${
        compact ? 'p-2.5 space-y-2' : 'p-3 space-y-2.5'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              reachable ? 'bg-[#2FB37E]' : 'bg-[#E5A93C]'
            }`}
          />
          <span className="text-[11px] font-semibold text-cc-text">
            {lang === 'tr' ? 'Ollama Model Seçimi' : 'Ollama Model Selector'}
          </span>
          <span className="text-[10px] font-mono text-cc-muted">
            {reachable
              ? via === 'browser'
                ? lang === 'tr'
                  ? `Bağlı (Yerel PC · ${totalInstalledCount} yüklü)`
                  : `Connected (Local PC · ${totalInstalledCount})`
                : lang === 'tr'
                  ? `Bağlı (Sunucu/Tünel · ${totalInstalledCount} yüklü)`
                  : `Connected (Server/Tunnel · ${totalInstalledCount})`
              : lang === 'tr'
                ? 'Çevrimdışı'
                : 'Offline'}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            role="switch"
            aria-checked={visionOnly}
            onClick={() => setVisionOnly((v) => !v)}
            title={
              lang === 'tr'
                ? 'Yalnızca görsel işleme (Vision) destekli modelleri göster'
                : 'Show only Vision-capable models'
            }
            className={`flex items-center gap-1.5 px-2 py-0.5 text-[10px] font-medium rounded border transition-colors ${
              visionOnly
                ? 'bg-sky-50 dark:bg-sky-950/50 border-[#38BDF8] text-sky-700 dark:text-sky-300'
                : 'bg-cc-subtle border-cc-strong text-cc-muted hover:text-cc-text'
            }`}
          >
            <Eye className="w-3 h-3" />
            <span>
              {lang === 'tr'
                ? `Vision Yetenekli (${visionCount})`
                : `Vision-Capable (${visionCount})`}
            </span>
            <span
              className={`w-6 h-3.5 rounded-full p-0.5 transition-colors flex items-center ${
                visionOnly ? 'bg-[#38BDF8] justify-end' : 'bg-cc-hover justify-start'
              }`}
            >
              <span className="w-2.5 h-2.5 rounded-full bg-white" />
            </span>
          </button>

          <button
            type="button"
            disabled={isLoading}
            onClick={onRefresh}
            className="flex items-center gap-1 px-2 py-0.5 text-[10px] font-medium bg-cc-hover hover:bg-cc-hover disabled:opacity-50 border border-cc-strong text-cc-secondary rounded transition-colors"
          >
            <RefreshCw className={`w-3 h-3 ${isLoading ? 'animate-spin text-amber-600 dark:text-amber-400' : ''}`} />
            {lang === 'tr' ? 'Modelleri Yenile' : 'Refresh Models'}
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <div className="space-y-1">
          <label className="text-[10px] text-cc-muted block">
            {lang === 'tr'
              ? visionOnly
                ? 'Vision Destekli Ollama Modeli'
                : 'Aktif Ollama Modeli'
              : visionOnly
                ? 'Vision-Capable Ollama Model'
                : 'Active Ollama Model'}
          </label>
          <select
            value={isCustomModel ? '__custom__' : selectedModel}
            onChange={(e) => {
              if (e.target.value !== '__custom__') {
                onSelectModel(e.target.value);
              }
            }}
            className="w-full bg-cc-canvas border border-cc-border focus:border-[#E5A93C] rounded px-2 py-1.5 text-[11px] font-mono text-cc-text focus:outline-none"
          >
            {installedModels.length > 0 && (
              <optgroup
                label={lang === 'tr' ? 'Yüklü Ollama Modelleri' : 'Installed Ollama Models'}
              >
                {installedModels.map((m) => (
                  <option key={m.name} value={m.name}>
                    {m.name} ({m.sizeLabel}
                    {m.supportsVision ? ' · Vision' : ''})
                  </option>
                ))}
              </optgroup>
            )}
            <optgroup
              label={lang === 'tr' ? 'Önerilen Modeller' : 'Recommended Models'}
            >
              {recommendedModels.map((m) => (
                <option key={m.name} value={m.name}>
                  {m.name} ({m.sizeLabel}
                  {m.supportsVision ? ' · Vision' : ''})
                </option>
              ))}
            </optgroup>
            {isCustomModel && (
              <option value="__custom__">{selectedModel} (Özel)</option>
            )}
          </select>
        </div>

        <div className="space-y-1">
          <label className="text-[10px] text-cc-muted block">
            {lang === 'tr' ? 'Özel Model Adı / Etiketi' : 'Custom Model Tag'}
          </label>
          <input
            type="text"
            value={selectedModel}
            onChange={(e) => onSelectModel(e.target.value)}
            placeholder="qwen3-vl:4b-instruct"
            className="w-full bg-cc-canvas border border-cc-border focus:border-[#E5A93C] rounded px-2 py-1.5 text-[11px] font-mono text-cc-text focus:outline-none"
          />
        </div>
      </div>

      <div className="space-y-1">
        <label className="text-[10px] text-cc-muted block">
          {lang === 'tr'
            ? 'Ollama Sunucu Adresi (Yerel PC, IP:Port örn. 192.168.1.50:11434 veya Tünel)'
            : 'Ollama Endpoint (Local PC, IP:Port e.g. 192.168.1.50:11434, or Tunnel)'}
        </label>
        <div className="flex items-center gap-1.5">
          <input
            type="text"
            value={ollamaBaseUrl}
            onChange={(e) => {
              setProbeResult(null);
              onChangeBaseUrl(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void handleProbe();
              }
            }}
            placeholder="http://127.0.0.1:11434 veya 192.168.1.50:11434"
            className="flex-1 min-w-0 bg-cc-canvas border border-cc-border focus:border-[#E5A93C] rounded px-2 py-1 text-[11px] font-mono text-cc-secondary focus:outline-none"
          />
          <button
            type="button"
            disabled={isProbing}
            onClick={() => void handleProbe()}
            className="px-2.5 py-1 text-[10px] font-semibold bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white rounded whitespace-nowrap transition-colors"
          >
            {isProbing
              ? lang === 'tr'
                ? 'Yoklanıyor...'
                : 'Probing...'
              : lang === 'tr'
                ? 'Portu Yokla'
                : 'Probe Port'}
          </button>
          <button
            type="button"
            onClick={onRefresh}
            className="px-2 py-1 text-[10px] font-medium bg-cc-subtle hover:bg-cc-hover border border-cc-strong text-cc-secondary rounded whitespace-nowrap"
          >
            {lang === 'tr' ? 'Bağlan' : 'Connect'}
          </button>
        </div>
        {probeResult && (
          <div
            className={`text-[10px] px-2 py-1 rounded border flex items-center justify-between gap-2 ${
              probeResult.ollamaRunning
                ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                : probeResult.tcpOpen
                  ? 'bg-amber-500/10 border-amber-500/40 text-amber-700 dark:text-amber-300'
                  : 'bg-rose-500/10 border-rose-500/40 text-rose-700 dark:text-rose-300'
            }`}
          >
            <span className="truncate">
              {probeResult.ollamaRunning
                ? lang === 'tr'
                  ? `Bağlı: ${probeResult.host}:${probeResult.port} (${probeResult.installedCount} model)`
                  : `Connected: ${probeResult.host}:${probeResult.port} (${probeResult.installedCount} models)`
                : probeResult.error ||
                  (lang === 'tr'
                    ? `${probeResult.host}:${probeResult.port} erişilemedi`
                    : `${probeResult.host}:${probeResult.port} unreachable`)}
            </span>
            <span className="font-mono shrink-0">{probeResult.latencyMs}ms</span>
          </div>
        )}
      </div>

      {!reachable && (
        <div className="text-[10px] text-amber-600 dark:text-amber-400/95 bg-cc-surface border border-cc-strong rounded p-2 space-y-1.5 leading-snug">
          <p className="font-semibold text-cc-text">
            {lang === 'tr'
              ? 'Yerel PC’deki Ollama’ya Bağlanma Rehberi:'
              : 'How to Connect Local PC Ollama:'}
          </p>
          <div className="space-y-1 text-cc-secondary">
            <p>
              <span className="text-amber-600 dark:text-amber-400 font-semibold">
                {lang === 'tr' ? '1) HTTPS Tünel (Önerilen · Kesin Çalışır):' : '1) HTTPS Tunnel (Recommended):'}
              </span>{' '}
              {lang === 'tr'
                ? 'PC terminalinde çalıştırıp oluşan https://...trycloudflare.com adresini yukarı yapıştırın:'
                : 'Run in your PC terminal and paste the https://...trycloudflare.com URL above:'}
            </p>
            <code
              onClick={() => navigator.clipboard?.writeText('cloudflared tunnel --url http://127.0.0.1:11434')}
              title={lang === 'tr' ? 'Kopyalamak için tıklayın' : 'Click to copy'}
              className="block px-2 py-1 rounded bg-cc-canvas border border-cc-border font-mono text-[10px] text-sky-700 dark:text-sky-300 cursor-pointer hover:border-[#38BDF8] select-all"
            >
              cloudflared tunnel --url http://127.0.0.1:11434
            </code>
            <p>
              <span className="text-amber-600 dark:text-amber-400 font-semibold">
                {lang === 'tr' ? '2) Doğrudan Localhost (CORS izni):' : '2) Direct Localhost (CORS):'}
              </span>{' '}
              {lang === 'tr'
                ? 'Windows PowerShell’de çalıştırıp Ollama’yı yeniden başlatın ve uygulamayı yeni sekmede açın:'
                : 'Run in Windows PowerShell, restart Ollama, and open the app in its own tab:'}
            </p>
            <code
              onClick={() => navigator.clipboard?.writeText('setx OLLAMA_ORIGINS "*"')}
              title={lang === 'tr' ? 'Kopyalamak için tıklayın' : 'Click to copy'}
              className="block px-2 py-1 rounded bg-cc-canvas border border-cc-border font-mono text-[10px] text-emerald-700 dark:text-emerald-300 cursor-pointer hover:border-[#2FB37E] select-all"
            >
              Windows: setx OLLAMA_ORIGINS &quot;*&quot; &nbsp;|&nbsp; macOS/Linux: OLLAMA_ORIGINS=&quot;*&quot; ollama serve
            </code>
          </div>
          <p className="text-cc-muted">
            {lang === 'tr'
              ? 'Not: Ek maliyet oluşmaması için otomatik Gemini geçişi kapalıdır. Sağlayıcı değişikliği yalnızca sizin tercihinizle yapılır.'
              : 'Note: Auto-fallback to Gemini is disabled to prevent unexpected billing. Switching providers is strictly manual.'}
          </p>
        </div>
      )}
    </div>
  );
};
