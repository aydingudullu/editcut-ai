import React from 'react';
import { RefreshCw } from 'lucide-react';
import { Language, OllamaModelInfo } from '../types/studio';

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
  const installedModels = models.filter((m) => m.installed);
  const recommendedModels = models.filter((m) => !m.installed);
  const isCustomModel =
    Boolean(selectedModel.trim()) &&
    !models.some((m) => m.name.toLowerCase() === selectedModel.trim().toLowerCase());

  return (
    <div
      className={`bg-[#16161A] border border-[#27272E] rounded-md ${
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
          <span className="text-[11px] font-semibold text-[#F4F4F5]">
            {lang === 'tr' ? 'Ollama Model Seçimi' : 'Ollama Model Selector'}
          </span>
          <span className="text-[10px] font-mono text-[#8E8E98]">
            {reachable
              ? via === 'browser'
                ? lang === 'tr'
                  ? `Bağlı (Yerel PC · ${installedModels.length} model)`
                  : `Connected (Local PC · ${installedModels.length})`
                : lang === 'tr'
                  ? `Bağlı (Sunucu · ${installedModels.length} model)`
                  : `Connected (Server · ${installedModels.length})`
              : lang === 'tr'
                ? 'Çevrimdışı'
                : 'Offline'}
          </span>
        </div>

        <button
          type="button"
          disabled={isLoading}
          onClick={onRefresh}
          className="flex items-center gap-1 px-2 py-0.5 text-[10px] font-medium bg-[#22222A] hover:bg-[#2E2E38] disabled:opacity-50 border border-[#32323D] text-[#D4D4D8] rounded transition-colors"
        >
          <RefreshCw className={`w-3 h-3 ${isLoading ? 'animate-spin text-[#E5A93C]' : ''}`} />
          {lang === 'tr' ? 'Modelleri Yenile' : 'Refresh Models'}
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <div className="space-y-1">
          <label className="text-[10px] text-[#8E8E98] block">
            {lang === 'tr' ? 'Aktif Ollama Modeli' : 'Active Ollama Model'}
          </label>
          <select
            value={isCustomModel ? '__custom__' : selectedModel}
            onChange={(e) => {
              if (e.target.value !== '__custom__') {
                onSelectModel(e.target.value);
              }
            }}
            className="w-full bg-[#09090B] border border-[#27272E] focus:border-[#E5A93C] rounded px-2 py-1.5 text-[11px] font-mono text-[#F4F4F5] focus:outline-none"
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
          <label className="text-[10px] text-[#8E8E98] block">
            {lang === 'tr' ? 'Özel Model Adı / Etiketi' : 'Custom Model Tag'}
          </label>
          <input
            type="text"
            value={selectedModel}
            onChange={(e) => onSelectModel(e.target.value)}
            placeholder="llama3.2-vision"
            className="w-full bg-[#09090B] border border-[#27272E] focus:border-[#E5A93C] rounded px-2 py-1.5 text-[11px] font-mono text-[#F4F4F5] focus:outline-none"
          />
        </div>
      </div>

      <div className="space-y-1">
        <label className="text-[10px] text-[#8E8E98] block">
          {lang === 'tr' ? 'Ollama Sunucu Adresi (Yerel veya Tünel URL)' : 'Ollama Endpoint URL (Local or Tunnel)'}
        </label>
        <div className="flex items-center gap-1.5">
          <input
            type="text"
            value={ollamaBaseUrl}
            onChange={(e) => onChangeBaseUrl(e.target.value)}
            placeholder="http://127.0.0.1:11434"
            className="flex-1 bg-[#09090B] border border-[#27272E] focus:border-[#E5A93C] rounded px-2 py-1 text-[11px] font-mono text-[#D4D4D8] focus:outline-none"
          />
          <button
            type="button"
            onClick={onRefresh}
            className="px-2.5 py-1 text-[10px] font-medium bg-[#1F1F26] hover:bg-[#2A2A34] border border-[#2F2F38] text-[#E4E4E7] rounded whitespace-nowrap"
          >
            {lang === 'tr' ? 'Bağlan' : 'Connect'}
          </button>
        </div>
      </div>

      {!reachable && (
        <div className="text-[10px] text-[#E5A93C]/95 bg-[#121216] border border-[#2C2C35] rounded p-2 space-y-1.5 leading-snug">
          <p className="font-semibold text-[#F4F4F5]">
            {lang === 'tr'
              ? 'Yerel PC’deki Ollama’ya Bağlanma Rehberi:'
              : 'How to Connect Local PC Ollama:'}
          </p>
          <div className="space-y-1 text-[#D4D4D8]">
            <p>
              <span className="text-[#E5A93C] font-semibold">
                {lang === 'tr' ? '1) HTTPS Tünel (Önerilen · Kesin Çalışır):' : '1) HTTPS Tunnel (Recommended):'}
              </span>{' '}
              {lang === 'tr'
                ? 'PC terminalinde çalıştırıp oluşan https://...trycloudflare.com adresini yukarı yapıştırın:'
                : 'Run in your PC terminal and paste the https://...trycloudflare.com URL above:'}
            </p>
            <code
              onClick={() => navigator.clipboard?.writeText('cloudflared tunnel --url http://127.0.0.1:11434')}
              title={lang === 'tr' ? 'Kopyalamak için tıklayın' : 'Click to copy'}
              className="block px-2 py-1 rounded bg-[#09090B] border border-[#27272E] font-mono text-[10px] text-[#7DD3FC] cursor-pointer hover:border-[#38BDF8] select-all"
            >
              cloudflared tunnel --url http://127.0.0.1:11434
            </code>
            <p>
              <span className="text-[#E5A93C] font-semibold">
                {lang === 'tr' ? '2) Doğrudan Localhost (CORS izni):' : '2) Direct Localhost (CORS):'}
              </span>{' '}
              {lang === 'tr'
                ? 'Windows PowerShell’de çalıştırıp Ollama’yı yeniden başlatın ve uygulamayı yeni sekmede açın:'
                : 'Run in Windows PowerShell, restart Ollama, and open the app in its own tab:'}
            </p>
            <code
              onClick={() => navigator.clipboard?.writeText('setx OLLAMA_ORIGINS "*"')}
              title={lang === 'tr' ? 'Kopyalamak için tıklayın' : 'Click to copy'}
              className="block px-2 py-1 rounded bg-[#09090B] border border-[#27272E] font-mono text-[10px] text-[#A7F3D0] cursor-pointer hover:border-[#2FB37E] select-all"
            >
              Windows: setx OLLAMA_ORIGINS &quot;*&quot; &nbsp;|&nbsp; macOS/Linux: OLLAMA_ORIGINS=&quot;*&quot; ollama serve
            </code>
          </div>
          <p className="text-[#8E8E98]">
            {lang === 'tr'
              ? 'Not: Ollama bağlı değilken AI işlemleri hata vermeden otomatik olarak Google Gemini ile devam eder.'
              : 'Note: While Ollama is offline, AI actions automatically fall back to Google Gemini.'}
          </p>
        </div>
      )}
    </div>
  );
};
