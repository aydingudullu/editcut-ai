import { PublishPackPanel } from './PublishPackPanel';
import { hasDubClips, type ExportAudioVersion } from '../engine/dubMix';
import React, { useState } from 'react';
import {
  AlertTriangle,
  Camera,
  Check,
  Copy,
  Download,
  FileAudio,
  FileCode2,
  Film,
  FolderOpen,
  KeyRound,
  Plus,
  Sparkles,
  Subtitles,
  Terminal,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import {
  AiProviderId,
  AiProviderStatus,
  ExportFormat,
  ExportResolution,
  Language,
  OllamaModelInfo,
  ProjectState,
  RuntimeCapabilities,
} from '../types/studio';
import { buildFfmpegExportCommand } from '../engine/storageBridge';
import {
  getExportPixelDimensions,
  type ExportTelemetry,
  type HardwareMode,
} from '../engine/mp4ExportEngine';
import {
  assessExportRamRisk,
  supportsDirectDiskExport,
} from '../engine/mediaMemoryAdvisor';
import type { AiQuotaState } from '../hooks/useAiQuota';
import type { CreatedMcpTokenItem, McpTokenItem } from '../hooks/useMcpBridge';
import { OllamaModelPicker } from './OllamaModelPicker';
import { t } from '../i18n/translations';

function formatExportEta(etaSec: number | null, lang: Language): string {
  if (etaSec === null || !Number.isFinite(etaSec) || etaSec < 0) {
    return lang === 'tr' ? 'Hesaplanıyor...' : 'Calculating...';
  }
  const total = Math.max(0, Math.ceil(etaSec));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function formatHardwareMode(mode: HardwareMode, lang: Language): string {
  if (mode === 'gpu') return 'GPU';
  if (mode === 'cpu') return 'CPU';
  return lang === 'tr' ? 'Otomatik' : 'Auto';
}

/* ==================== MAGIC AI & MCP MODAL ==================== */
interface MagicModalProps {
  lang: Language;
  isOpen: boolean;
  onClose: () => void;
  activeProvider: AiProviderId;
  aiProviders: AiProviderStatus[];
  onSelectProvider: (id: AiProviderId) => void;
  ollamaModel: string;
  onSelectOllamaModel: (model: string) => void;
  ollamaBaseUrl: string;
  onChangeOllamaBaseUrl: (url: string) => void;
  ollamaModels: OllamaModelInfo[];
  ollamaReachable: boolean;
  ollamaVia: 'browser' | 'server' | 'offline';
  isLoadingOllamaModels: boolean;
  onRefreshOllamaModels: () => void;
  isApplying: boolean;
  lastSummary: string | null;
  lastError: string | null;
  onRunGemini: (prompt: string) => void;
  onRunLocal: (prompt: string) => void;
  mcpConnected?: boolean;
  mcpRoomId?: string | null;
  mcpTokens?: McpTokenItem[];
  latestCreatedToken?: string | null;
  isLoadingMcpTokens?: boolean;
  mcpTokenError?: string | null;
  onRefreshMcpTokens?: () => void;
  onCreateMcpToken?: (label: string) => Promise<CreatedMcpTokenItem | null>;
  onRevokeMcpToken?: (tokenId: number) => Promise<boolean>;
  aiQuota?: AiQuotaState | null;
}

export const MagicModal: React.FC<MagicModalProps> = ({
  lang,
  isOpen,
  onClose,
  activeProvider,
  aiProviders,
  onSelectProvider,
  ollamaModel,
  onSelectOllamaModel,
  ollamaBaseUrl,
  onChangeOllamaBaseUrl,
  ollamaModels,
  ollamaReachable,
  ollamaVia,
  isLoadingOllamaModels,
  onRefreshOllamaModels,
  isApplying,
  lastSummary,
  lastError,
  onRunGemini,
  onRunLocal,
  mcpConnected = false,
  mcpRoomId = null,
  mcpTokens = [],
  latestCreatedToken = null,
  isLoadingMcpTokens = false,
  mcpTokenError = null,
  onRefreshMcpTokens,
  onCreateMcpToken,
  onRevokeMcpToken,
  aiQuota = null,
}) => {
  const [prompt, setPrompt] = useState('');
  const [copiedMcp, setCopiedMcp] = useState(false);
  const [copiedRawToken, setCopiedRawToken] = useState(false);
  const [mcpTab, setMcpTab] = useState<'claude' | 'codex' | 'curl'>('claude');
  const [newTokenLabel, setNewTokenLabel] = useState('Claude Desktop');
  const [isCreatingToken, setIsCreatingToken] = useState(false);

  React.useEffect(() => {
    if (isOpen) onRefreshMcpTokens?.();
  }, [isOpen, onRefreshMcpTokens]);

  if (!isOpen) return null;

  const quickPrompts =
    lang === 'tr'
      ? [
          'Dikey 9:16 doldur yap, kalın sarı kutu altyazı koy ve küfürleri buzlama ile biple',
          'Müziğin ritmine göre kes, sıcak Kodachrome LUT uygula ve sesleri dengele',
          'Sessizlikleri at (jump cut) ve oynatma kafasına yeni başlık katmanı ekle',
          'Seçili klibi ters çevir, 1.25x hızlandır ve siyaha düşüş geçişi ekle',
          'Konuşmada geçen yerlere kütüphanemdeki videolardan B-roll ekle',
        ]
      : [
          'Switch to 9:16 vertical fill, bold yellow box captions, and bleep profanity with blur',
          'Cut to the beat of music, apply warm Kodachrome LUT, and auto-balance audio',
          'Jump cut silences and add a title layer at the playhead',
          'Reverse selected clip, speed up 1.25x, and add dip to black transition',
          'Add B-roll from my library where the speech mentions it',
        ];

  const mcpOrigin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'http://localhost:3000';

  const snippetToken =
    latestCreatedToken || (lang === 'tr' ? 'cc_mcp_KISISEL_ANAHTARINIZ' : 'cc_mcp_YOUR_PERSONAL_TOKEN');

  const claudeMcpConfig = JSON.stringify(
    {
      mcpServers: {
        clipcut: {
          url: `${mcpOrigin}/api/mcp`,
          transport: 'http',
          headers: {
            Authorization: `Bearer ${snippetToken}`,
          },
        },
      },
    },
    null,
    2
  );

  const codexMcpConfig = `# Codex / CLI MCP JSON-RPC (izole oda: ${mcpRoomId ?? 'user'})
curl -X POST ${mcpOrigin}/api/mcp \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer ${snippetToken}" \\
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"run_edit_qa","arguments":{"autoFix":false}}}'`;

  const mcpCurlSnippet = `curl -X POST ${mcpOrigin}/api/mcp/timeline/command \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer ${snippetToken}" \\
  -d '{"source":"bashcut","action":{"type":"remove_filler_words"}}'`;

  const activeMcpSnippet =
    mcpTab === 'claude' ? claudeMcpConfig : mcpTab === 'codex' ? codexMcpConfig : mcpCurlSnippet;

  const quotaPct =
    aiQuota && aiQuota.limit && aiQuota.limit > 0
      ? Math.min(100, Math.round((aiQuota.used / aiQuota.limit) * 100))
      : 0;
  const quotaTone =
    aiQuota && !aiQuota.unlimited && aiQuota.remaining === 0
      ? 'text-[#DC2626]'
      : quotaPct >= 80
        ? 'text-[#D97706]'
        : 'text-cc-muted';

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-[2px] flex items-center justify-center p-4">
      <div className="w-full max-w-2xl max-h-[90vh] bg-cc-surface border border-cc-border rounded-lg overflow-hidden shadow-2xl flex flex-col">
        <div className="px-5 py-3.5 border-b border-cc-border flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-amber-600 dark:text-amber-400" />
            <h2 className="text-sm font-semibold text-cc-text">{t(lang, 'magicTitle')}</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-cc-muted hover:text-cc-text rounded transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto flex-1">
          {aiQuota && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-cc-canvas border border-cc-border rounded text-[11px]">
              <span className={`font-mono tabular-nums ${quotaTone}`}>
                {aiQuota.unlimited
                  ? lang === 'tr'
                    ? `Günlük Bulut AI: ${aiQuota.used} istek · Sınırsız (Yönetici)`
                    : `Daily Cloud AI: ${aiQuota.used} requests · Unlimited (Admin)`
                  : lang === 'tr'
                    ? `Günlük Bulut AI Kotası: ${aiQuota.used} / ${aiQuota.limit} (Kalan ${aiQuota.remaining})`
                    : `Daily Cloud AI Quota: ${aiQuota.used} / ${aiQuota.limit} (${aiQuota.remaining} left)`}
              </span>
              <span className="text-[10.5px] text-cc-muted">
                {lang === 'tr'
                  ? 'Ollama ve yerel Whisper sınırsız'
                  : 'Ollama & local Whisper unlimited'}
              </span>
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-cc-muted leading-relaxed">{t(lang, 'magicSubtitle')}</p>
            <div className="flex items-center bg-cc-subtle border border-cc-border rounded p-0.5 shrink-0">
              {(
                ['gemini', 'openai', 'claude', 'ollama'] as AiProviderId[]
              ).map((pid) => {
                const st = aiProviders.find((p) => p.id === pid);
                const label =
                  pid === 'gemini'
                    ? 'Gemini'
                    : pid === 'openai'
                      ? 'OpenAI'
                      : pid === 'claude'
                        ? 'Claude'
                        : 'Ollama';
                return (
                  <button
                    key={pid}
                    type="button"
                    onClick={() => onSelectProvider(pid)}
                    className={`px-2 py-0.5 text-[11px] font-medium rounded transition-colors ${
                      activeProvider === pid
                        ? 'bg-cc-hover text-cc-text'
                        : 'text-cc-muted hover:text-cc-text'
                    }`}
                    title={st?.defaultModel}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>

          {activeProvider === 'ollama' && (
            <OllamaModelPicker
              lang={lang}
              selectedModel={ollamaModel}
              onSelectModel={onSelectOllamaModel}
              ollamaBaseUrl={ollamaBaseUrl}
              onChangeBaseUrl={onChangeOllamaBaseUrl}
              models={ollamaModels}
              reachable={ollamaReachable}
              via={ollamaVia}
              isLoading={isLoadingOllamaModels}
              onRefresh={onRefreshOllamaModels}
              compact
            />
          )}

          <textarea
            rows={3}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder={t(lang, 'magicPlaceholder')}
            className="w-full bg-cc-canvas border border-cc-border focus:border-[#E5A93C] rounded-md p-3 text-sm text-cc-text placeholder:text-cc-muted focus:outline-none resize-none"
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
            {quickPrompts.map((qp) => (
              <button
                key={qp}
                type="button"
                onClick={() => setPrompt(qp)}
                className="text-left text-[11px] text-cc-muted hover:text-cc-text bg-cc-surface hover:bg-cc-subtle border border-cc-border rounded px-2.5 py-2 transition-colors leading-snug"
              >
                {qp}
              </button>
            ))}
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              disabled={!prompt.trim() || isApplying}
              onClick={() => onRunLocal(prompt)}
              className="px-3.5 py-2 text-xs font-medium bg-cc-subtle hover:bg-cc-hover disabled:opacity-40 text-cc-secondary border border-cc-border rounded-md transition-colors whitespace-nowrap"
            >
              {t(lang, 'magicLocalRun')}
            </button>
            <button
              type="button"
              disabled={!prompt.trim() || isApplying}
              onClick={() => onRunGemini(prompt)}
              className="flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-[#F4F4F5] hover:bg-white disabled:opacity-40 text-[#09090B] rounded-md transition-colors whitespace-nowrap"
            >
              <Wand2 className="w-3.5 h-3.5" />
              {isApplying ? t(lang, 'magicApplying') : t(lang, 'magicRun')}
            </button>
          </div>

          {lastSummary && (
            <div className="text-xs text-cc-secondary bg-emerald-50 dark:bg-emerald-950/50 border border-[#234836] rounded px-3 py-2">
              {lastSummary}
            </div>
          )}
          {lastError && (
            <div className="text-xs text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/50 border border-[#5C242B] rounded px-3 py-2">
              {lastError}
            </div>
          )}

          {/* ClipCut Live MCP & External Agent Bridge (Per-User Isolated Room) */}
          <div className="pt-4 border-t border-cc-border space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-medium text-cc-secondary">
                <Terminal className="w-3.5 h-3.5 text-cc-muted" />
                <span>{t(lang, 'mcpBridgeTitle')}</span>
                <span className="text-[10px] font-mono text-cc-muted">·</span>
                <span
                  className={`flex items-center gap-1 text-[10px] font-mono ${
                    mcpConnected ? 'text-[#16A34A]' : 'text-cc-muted'
                  }`}
                >
                  {mcpConnected && (
                    <span className="w-1.5 h-1.5 rounded-full bg-[#16A34A]" aria-hidden="true" />
                  )}
                  {mcpConnected
                    ? lang === 'tr'
                      ? 'Canlı SSE bağlı'
                      : 'Live SSE connected'
                    : lang === 'tr'
                      ? 'Kuyruk modu'
                      : 'Queue fallback'}
                </span>
                {mcpRoomId && (
                  <>
                    <span className="text-[10px] font-mono text-cc-muted">·</span>
                    <span className="text-[10px] font-mono text-cc-muted">{mcpRoomId}</span>
                  </>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(activeMcpSnippet);
                  setCopiedMcp(true);
                  setTimeout(() => setCopiedMcp(false), 1800);
                }}
                className="flex items-center gap-1 text-[11px] text-cc-muted hover:text-cc-text transition-colors whitespace-nowrap"
              >
                {copiedMcp ? <Check className="w-3 h-3 text-[#16A34A]" /> : <Copy className="w-3 h-3" />}
                {copiedMcp ? t(lang, 'copied') : lang === 'tr' ? 'Kopyala' : 'Copy'}
              </button>
            </div>

            {/* Personal MCP Access Token Management */}
            {onCreateMcpToken && (
              <div className="bg-cc-canvas border border-cc-border rounded p-2.5 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-[11px] font-medium text-cc-secondary">
                    <KeyRound className="w-3.5 h-3.5 text-cc-muted" />
                    <span>
                      {lang === 'tr'
                        ? 'Kişisel MCP Erişim Anahtarları'
                        : 'Personal MCP Access Tokens'}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={newTokenLabel}
                      onChange={(e) => setNewTokenLabel(e.target.value)}
                      maxLength={48}
                      placeholder={lang === 'tr' ? 'Etiket (ör. Claude)' : 'Label (e.g. Claude)'}
                      className="w-36 bg-cc-surface border border-cc-border rounded px-2 py-1 text-[11px] text-cc-text focus:outline-none focus:border-[#E5A93C]"
                    />
                    <button
                      type="button"
                      disabled={isCreatingToken}
                      onClick={async () => {
                        setIsCreatingToken(true);
                        try {
                          await onCreateMcpToken(newTokenLabel.trim() || 'MCP Agent');
                        } finally {
                          setIsCreatingToken(false);
                        }
                      }}
                      className="flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-cc-subtle hover:bg-cc-hover border border-cc-border text-cc-text rounded transition-colors whitespace-nowrap disabled:opacity-45"
                    >
                      <Plus className="w-3 h-3" />
                      {lang === 'tr' ? 'Anahtar Üret' : 'Generate'}
                    </button>
                  </div>
                </div>

                {latestCreatedToken && (
                  <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 bg-emerald-500/10 border border-[#16A34A]/40 rounded text-[11px]">
                    <span className="font-mono text-cc-text truncate select-all">
                      {latestCreatedToken}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard.writeText(latestCreatedToken);
                        setCopiedRawToken(true);
                        setTimeout(() => setCopiedRawToken(false), 1800);
                      }}
                      className="flex items-center gap-1 text-[10.5px] font-medium text-[#16A34A] whitespace-nowrap shrink-0"
                    >
                      {copiedRawToken ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                      {copiedRawToken
                        ? lang === 'tr'
                          ? 'Kopyalandı'
                          : 'Copied'
                        : lang === 'tr'
                          ? 'Tek seferlik kopyala'
                          : 'Copy once'}
                    </button>
                  </div>
                )}

                {mcpTokenError && (
                  <p className="text-[11px] text-[#DC2626]">{mcpTokenError}</p>
                )}

                {isLoadingMcpTokens ? (
                  <div className="h-6 bg-cc-subtle/70 rounded animate-pulse" />
                ) : mcpTokens.length === 0 ? (
                  <p className="text-[10.5px] text-cc-muted">
                    {lang === 'tr'
                      ? 'Henüz kişisel anahtar yok. Claude Desktop veya Codex bağlamak için bir anahtar üretin.'
                      : 'No personal tokens yet. Generate one to connect Claude Desktop or Codex to your isolated room.'}
                  </p>
                ) : (
                  <div className="divide-y divide-cc-border border-t border-cc-border pt-1 max-h-28 overflow-y-auto">
                    {mcpTokens.map((tk) => (
                      <div
                        key={tk.id}
                        className="flex items-center justify-between gap-2 py-1 text-[11px]"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="font-medium text-cc-text truncate">{tk.label}</span>
                          <span className="font-mono text-[10px] text-cc-muted tabular-nums">
                            {tk.prefix}
                          </span>
                        </div>
                        {onRevokeMcpToken && (
                          <button
                            type="button"
                            onClick={() => void onRevokeMcpToken(tk.id)}
                            title={lang === 'tr' ? 'Anahtarı iptal et' : 'Revoke token'}
                            className="p-1 text-cc-muted hover:text-[#DC2626] rounded transition-colors shrink-0"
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

            <div className="flex items-center gap-1 bg-cc-subtle border border-cc-border rounded p-0.5 w-fit">
              {(
                [
                  { id: 'claude', label: 'Claude Desktop' },
                  { id: 'codex', label: 'Codex / Auto-QA' },
                  { id: 'curl', label: 'cURL Komut' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setMcpTab(tab.id)}
                  className={`px-2 py-0.5 text-[10.5px] font-medium rounded transition-colors whitespace-nowrap ${
                    mcpTab === tab.id
                      ? 'bg-cc-hover text-cc-text'
                      : 'text-cc-muted hover:text-cc-text'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
            <p className="text-[11px] text-cc-muted">{t(lang, 'mcpBridgeDesc')}</p>
            <pre className="bg-cc-canvas border border-cc-border rounded p-2.5 text-[11px] font-mono text-cc-muted overflow-x-auto">
              {activeMcpSnippet}
            </pre>
          </div>
        </div>
      </div>
    </div>
  );
};

export type SubtitleExportChannel = 'original' | 'translation' | 'dual';
export type SubtitleExportFormat = 'srt' | 'vtt' | 'txt';

/* ==================== EXPORT STUDIO MODAL (MP4 WEBCODECS + VERTICAL + IN/OUT + WAV + PNG) ==================== */
interface ExportModalProps {
  lang: Language;
  isOpen: boolean;
  onClose: () => void;
  project: ProjectState;
  capabilities: RuntimeCapabilities;
  isRendering: boolean;
  renderProgress: number;
  renderStage: string;
  exportTelemetry?: ExportTelemetry | null;
  exportError?: string | null;
  exportSuccess?: string | null;
  onClearExportStatus?: () => void;
  sourceLangCode?: string;
  translationLangCode?: string;
  onExportVideo: (
    format: ExportFormat,
    resolution: ExportResolution,
    useInOut: boolean,
    audioVersion: ExportAudioVersion
  ) => void;
  onCancelExport?: () => void;
  onExportAudioWav: (useInOut: boolean, audioVersion: ExportAudioVersion) => void;
  onExportFramePng: () => void;
  onExportSrt: (channel: SubtitleExportChannel) => void;
  onExportVtt: (channel: SubtitleExportChannel) => void;
  onExportTxt: (channel: SubtitleExportChannel) => void;
  onExportFcpxml: () => void;
  onExportPremiereXml: () => void;
  onExportProjectJson: () => void;
  onImportProjectJson: (file: File) => void;
  onChangeAspectRatio?: (ar: ProjectState['aspectRatio']) => void;
}

export const ExportModal: React.FC<ExportModalProps> = ({
  lang,
  isOpen,
  onClose,
  project,
  capabilities,
  isRendering,
  renderProgress,
  renderStage,
  exportTelemetry,
  exportError,
  exportSuccess,
  onClearExportStatus,
  sourceLangCode,
  translationLangCode,
  onExportVideo,
  onCancelExport,
  onExportAudioWav,
  onExportFramePng,
  onExportSrt,
  onExportVtt,
  onExportTxt,
  onExportFcpxml,
  onExportPremiereXml,
  onExportProjectJson,
  onImportProjectJson,
  onChangeAspectRatio,
}) => {
  const [format, setFormat] = useState<ExportFormat>(capabilities.hasWebCodecs ? 'mp4' : 'webm');
  const [resolution, setResolution] = useState<ExportResolution>('1080p');
  const [useInOut, setUseInOut] = useState(
    project.inOut.inPoint != null || project.inOut.outPoint != null
  );
  const [subtitleChannel, setSubtitleChannel] = useState<SubtitleExportChannel>('original');
  const [subtitleFormat, setSubtitleFormat] = useState<SubtitleExportFormat>('srt');
  const [copiedFfmpeg, setCopiedFfmpeg] = useState(false);
  const [audioVersionChoice, setAudioVersionChoice] = useState<ExportAudioVersion>('timeline');

  if (!isOpen) return null;

  const projectHasDub = hasDubClips(project.clips);
  const audioVersion: ExportAudioVersion = projectHasDub ? audioVersionChoice : 'timeline';

  const dims = getExportPixelDimensions(project.aspectRatio, resolution, project.cropFrame);
  const hasInOut = project.inOut.inPoint != null || project.inOut.outPoint != null;
  const ffmpegCmd = buildFfmpegExportCommand(project);

  const computedTotalDuration = project.clips.reduce(
    (max, c) => Math.max(max, c.startTime + c.duration),
    0
  );
  const exportDurationSec =
    useInOut && hasInOut
      ? Math.max(
          0,
          (project.inOut.outPoint ?? computedTotalDuration) - (project.inOut.inPoint ?? 0)
        )
      : computedTotalDuration;
  const navMem =
    typeof navigator !== 'undefined'
      ? (navigator as unknown as { deviceMemory?: number }).deviceMemory
      : undefined;
  const ramAdvisory = assessExportRamRisk({
    durationSec: exportDurationSec,
    resolution,
    format,
    canStreamToDisk: supportsDirectDiskExport(),
    deviceMemoryGb: navMem,
  });

  const originalWordCount = project.captions.filter((w) => !w.cut && w.text.trim()).length;
  const translatedWordCount = project.translatedCaptions.filter((w) => !w.cut && w.text.trim()).length;
  const hasOriginalCaptions = originalWordCount > 0;
  const hasTranslatedCaptions = translatedWordCount > 0;

  // Ensure selected channel stays valid if captions/translations were cleared
  const effectiveChannel: SubtitleExportChannel =
    subtitleChannel === 'translation' && !hasTranslatedCaptions
      ? 'original'
      : subtitleChannel === 'dual' && (!hasOriginalCaptions || !hasTranslatedCaptions)
        ? hasTranslatedCaptions
          ? 'translation'
          : 'original'
        : subtitleChannel;

  const canExportSelectedSubtitle =
    effectiveChannel === 'translation'
      ? hasTranslatedCaptions
      : effectiveChannel === 'dual'
        ? hasOriginalCaptions && hasTranslatedCaptions
        : hasOriginalCaptions;

  const srcBadge =
    sourceLangCode && sourceLangCode !== 'auto' ? sourceLangCode.toUpperCase() : 'T1';
  const trBadge = translationLangCode ? translationLangCode.toUpperCase() : 'T2';

  const handleTriggerSubtitleExport = () => {
    if (!canExportSelectedSubtitle) return;
    if (subtitleFormat === 'srt') onExportSrt(effectiveChannel);
    else if (subtitleFormat === 'vtt') onExportVtt(effectiveChannel);
    else onExportTxt(effectiveChannel);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-[2px] flex items-center justify-center p-4">
      <div className="w-full max-w-2xl max-h-[88vh] bg-cc-surface border border-cc-border rounded-lg overflow-hidden shadow-2xl flex flex-col">
        <div className="px-5 py-3.5 border-b border-cc-border flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2">
            <Film className="w-4 h-4 text-amber-600 dark:text-amber-400" />
            <h2 className="text-sm font-semibold text-cc-text">{t(lang, 'exportTitle')}</h2>
          </div>
          <button
            type="button"
            disabled={isRendering}
            onClick={() => {
              onClearExportStatus?.();
              onClose();
            }}
            className="p-1 text-cc-muted hover:text-cc-text rounded transition-colors disabled:opacity-40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* Sequence & Dimensions Metadata */}
          <div className="flex flex-wrap items-center gap-2 text-xs text-cc-muted font-mono tabular-nums">
            <span className="text-cc-text font-sans font-medium">{project.name}</span>
            <span aria-hidden="true">·</span>
            <span>{project.aspectRatio} ({dims.width}×{dims.height})</span>
            <span aria-hidden="true">·</span>
            <span>{project.cropFrame.fitMode === 'fill' ? 'Fill' : 'Fit'}</span>
            <span aria-hidden="true">·</span>
            <span>{project.fps} fps</span>
            <span aria-hidden="true">·</span>
            <span>{project.targetLufs} LUFS</span>
          </div>

          {/* 1-Click Social Export Presets (Reels / TikTok / Shorts / YouTube) */}
          <div className="space-y-1.5" data-testid="social-export-presets">
            <p className="text-[11px] font-medium text-cc-secondary">
              {lang === 'tr' ? 'Tek Tık Sosyal Medya Şablonları' : 'One-Click Social Export Presets'}
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
              {(
                [
                  {
                    id: 'reels_shorts',
                    label: lang === 'tr' ? 'Reels / Shorts' : 'Reels / Shorts',
                    sub: '9:16 · 1080p',
                    ar: '9:16' as const,
                    res: '1080p' as ExportResolution,
                  },
                  {
                    id: 'youtube_hd',
                    label: 'YouTube HD',
                    sub: '16:9 · 1080p',
                    ar: '16:9' as const,
                    res: '1080p' as ExportResolution,
                  },
                  {
                    id: 'youtube_4k',
                    label: 'YouTube 4K',
                    sub: '16:9 · 4K',
                    ar: '16:9' as const,
                    res: '4k' as ExportResolution,
                  },
                  {
                    id: 'square_feed',
                    label: lang === 'tr' ? 'Kare Akış' : 'Square Feed',
                    sub: '1:1 · 1080p',
                    ar: '1:1' as const,
                    res: '1080p' as ExportResolution,
                  },
                ]
              ).map((preset) => {
                const isActive = project.aspectRatio === preset.ar && resolution === preset.res;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    disabled={isRendering}
                    onClick={() => {
                      if (onChangeAspectRatio && project.aspectRatio !== preset.ar) {
                        onChangeAspectRatio(preset.ar);
                      }
                      setResolution(preset.res);
                      setFormat(capabilities.hasWebCodecs ? 'mp4' : 'webm');
                      onClearExportStatus?.();
                    }}
                    className={`p-2 rounded-lg border text-left transition-colors disabled:opacity-40 ${
                      isActive
                        ? 'bg-cc-accent-soft border-cc-accent text-cc-text'
                        : 'bg-cc-subtle/70 border-cc-border hover:border-cc-strong text-cc-secondary hover:text-cc-text'
                    }`}
                  >
                    <div className="text-[11px] font-semibold truncate">{preset.label}</div>
                    <div className="text-[10px] font-mono text-cc-muted">{preset.sub}</div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Primary Video Render Card */}
          <div className="bg-cc-surface border border-cc-border rounded-md p-4 space-y-3.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {/* Format Selector */}
              <div className="space-y-1.5">
                <p className="text-[11px] font-medium text-cc-secondary">
                  {lang === 'tr' ? 'Video Formatı' : 'Video Format'}
                </p>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    disabled={!capabilities.hasWebCodecs}
                    onClick={() => {
                      setFormat('mp4');
                      onClearExportStatus?.();
                    }}
                    className={`py-1.5 px-2 text-xs font-medium rounded border transition-colors ${
                      format === 'mp4'
                        ? 'bg-cc-hover border-[#E5A93C] text-cc-text'
                        : 'bg-cc-surface border-cc-border text-cc-muted disabled:opacity-35'
                    }`}
                  >
                    MP4 (WebCodecs)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setFormat('webm');
                      onClearExportStatus?.();
                    }}
                    className={`py-1.5 px-2 text-xs font-medium rounded border transition-colors ${
                      format === 'webm'
                        ? 'bg-cc-hover border-[#E5A93C] text-cc-text'
                        : 'bg-cc-surface border-cc-border text-cc-muted'
                    }`}
                  >
                    WebM
                  </button>
                </div>
              </div>

              {/* Resolution Selector */}
              <div className="space-y-1.5">
                <p className="text-[11px] font-medium text-cc-secondary">
                  {lang === 'tr' ? 'Çözünürlük' : 'Resolution'}
                  {project.aspectRatio === '9:16' && (
                    <span className="ml-1.5 text-[10px] text-amber-600 dark:text-amber-400">
                      (9:16 → 1080p önerilir)
                    </span>
                  )}
                </p>
                <div className="grid grid-cols-3 gap-1">
                  {(['720p', '1080p', '4k'] as ExportResolution[]).map((res) => (
                    <button
                      key={res}
                      type="button"
                      onClick={() => setResolution(res)}
                      className={`py-1.5 text-xs font-mono rounded border transition-colors ${
                        resolution === res
                          ? 'bg-cc-hover border-[#E5A93C] text-cc-text'
                          : 'bg-cc-surface border-cc-border text-cc-muted hover:text-cc-text'
                      }`}
                    >
                      {res.toUpperCase()}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {projectHasDub && (
              <div className="space-y-1.5">
                <p className="text-[11px] font-medium text-cc-secondary">
                  {lang === 'tr' ? 'Ses sürümü' : 'Audio version'}
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
                  {(
                    [
                      {
                        id: 'dub',
                        tr: 'Dublajlı',
                        en: 'Dubbed',
                        hintTr: 'Dublaj, müzik ve efektler; orijinal konuşma kapalı',
                        hintEn: 'Dub, music and effects; original speech off',
                      },
                      {
                        id: 'original',
                        tr: 'Orijinal',
                        en: 'Original',
                        hintTr: 'Dublaj yok; orijinal ses eski seviyesinde',
                        hintEn: 'No dub; original audio at its earlier level',
                      },
                      {
                        id: 'timeline',
                        tr: 'Timeline\'daki gibi',
                        en: 'As on timeline',
                        hintTr: 'Zaman çizelgesindeki miks olduğu gibi',
                        hintEn: 'The timeline mix as it is',
                      },
                    ] as Array<{ id: ExportAudioVersion; tr: string; en: string; hintTr: string; hintEn: string }>
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setAudioVersionChoice(opt.id)}
                      title={lang === 'tr' ? opt.hintTr : opt.hintEn}
                      className={`px-2.5 py-2 rounded border text-left transition-colors ${
                        audioVersion === opt.id
                          ? 'bg-cc-hover border-[#E5A93C] text-cc-text'
                          : 'bg-cc-surface border-cc-border text-cc-muted hover:text-cc-text'
                      }`}
                    >
                      <span className="block text-xs font-medium">{lang === 'tr' ? opt.tr : opt.en}</span>
                      <span className="block text-[10px] leading-snug text-cc-muted">
                        {lang === 'tr' ? opt.hintTr : opt.hintEn}
                      </span>
                    </button>
                  ))}
                </div>
                <p className="text-[10px] text-cc-muted">
                  {lang === 'tr'
                    ? 'Seçim videoya ve WAV sese uygulanır; dosya adına _orijinal ya da _dublaj eklenir.'
                    : 'Applies to the video and the WAV export; the file name gets _orijinal or _dublaj.'}
                </p>
              </div>
            )}

            {hasInOut && (
              <label className="flex items-center gap-2 text-xs text-cc-secondary cursor-pointer">
                <input
                  type="checkbox"
                  checked={useInOut}
                  onChange={(e) => setUseInOut(e.target.checked)}
                  className="accent-[#E5A93C]"
                />
                {lang === 'tr'
                  ? `Yalnızca In–Out aralığını dışa aktar (${(project.inOut.inPoint ?? 0).toFixed(1)}s – ${(project.inOut.outPoint ?? 0).toFixed(1)}s)`
                  : `Export In–Out range only (${(project.inOut.inPoint ?? 0).toFixed(1)}s – ${(project.inOut.outPoint ?? 0).toFixed(1)}s)`}
              </label>
            )}

            {ramAdvisory.needsWarning && (
              <div
                className={`flex items-start gap-2.5 px-3 py-2.5 rounded border text-xs ${
                  ramAdvisory.severity === 'critical'
                    ? 'bg-rose-500/10 border-[#DC2626]/50 text-rose-700 dark:text-rose-300'
                    : 'bg-amber-500/10 border-[#D97706]/50 text-amber-800 dark:text-amber-300'
                }`}
              >
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <div className="space-y-0.5 min-w-0">
                  <p className="font-medium tabular-nums">
                    {lang === 'tr' ? ramAdvisory.reasonTr : ramAdvisory.reasonEn}
                  </p>
                  <p className="text-[11px] opacity-90">
                    {lang === 'tr'
                      ? ramAdvisory.recommendationTr
                      : ramAdvisory.recommendationEn}
                  </p>
                </div>
              </div>
            )}

            {ramAdvisory.willStreamToDisk && (
              <p className="text-[11px] font-mono tabular-nums text-[#16A34A]">
                {lang === 'tr'
                  ? `Doğrudan diske akış (StreamTarget) hazır · Tahmini çıktı ~${ramAdvisory.estimatedMb} MB`
                  : `Direct-to-disk streaming (StreamTarget) ready · Estimated output ~${ramAdvisory.estimatedMb} MB`}
              </p>
            )}

            <div className="flex items-center justify-between gap-4 pt-1">
              <p className="text-[11px] text-cc-muted">
                {lang === 'tr'
                  ? 'Renk/.cube LUT, dikey kadraj, ClipCut kinetik altyazı, ses miksajı ve 1 kHz bip tonu doğrudan tarayıcıda işlenir.'
                  : 'Renders color/.cube LUT, vertical crop, ClipCut kinetic captions, audio mix, and 1 kHz bleep locally in browser.'}
              </p>
              <div className="flex items-center gap-2 shrink-0">
                {isRendering && onCancelExport && (
                  <button
                    type="button"
                    onClick={onCancelExport}
                    className="px-3 py-2 text-xs font-medium bg-cc-danger-soft hover:bg-cc-danger/20 text-cc-danger border border-cc-danger/40 rounded-md transition-colors whitespace-nowrap"
                  >
                    {lang === 'tr' ? 'İptal Et' : 'Cancel'}
                  </button>
                )}
                <button
                  type="button"
                  disabled={isRendering}
                  onClick={() => onExportVideo(format, resolution, useInOut && hasInOut, audioVersion)}
                  className="px-4 py-2 text-xs font-semibold bg-[#F4F4F5] hover:bg-white disabled:opacity-50 text-[#09090B] rounded-md transition-colors whitespace-nowrap shrink-0"
                >
                  {isRendering ? t(lang, 'rendering') : `${t(lang, 'startRender')} (.${format})`}
                </button>
              </div>
            </div>

            {isRendering && (
              <div className="space-y-2 pt-1">
                <div className="h-1.5 bg-cc-canvas rounded-full overflow-hidden">
                  <div
                    className="h-full bg-[#E5A93C] transition-all duration-150"
                    style={{ width: `${Math.round(renderProgress * 100)}%` }}
                  />
                </div>
                <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-cc-muted">
                  <span className="truncate">{renderStage}</span>
                  <span>{Math.round(renderProgress * 100)}%</span>
                </div>
                {exportTelemetry && (
                  <div
                    className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1.5 border-t border-cc-border/70 text-[11px]"
                    data-testid="export-telemetry-panel"
                  >
                    <div>
                      <div className="text-[10px] text-cc-muted">
                        {lang === 'tr' ? 'Donanım Modu' : 'Hardware'}
                      </div>
                      <div className="font-mono tabular-nums font-medium text-cc-text">
                        {lang === 'tr'
                          ? `${formatHardwareMode(exportTelemetry.decoderMode, lang)} / ${formatHardwareMode(exportTelemetry.encoderMode, lang)}`
                          : `${formatHardwareMode(exportTelemetry.decoderMode, lang)} / ${formatHardwareMode(exportTelemetry.encoderMode, lang)}`}
                      </div>
                      <div className="text-[10px] text-cc-muted truncate">
                        {exportTelemetry.engine === 'mediabunny_webcodecs'
                          ? 'Mediabunny + WebCodecs'
                          : exportTelemetry.engine === 'hybrid'
                            ? lang === 'tr'
                              ? 'Hibrit (Hızlı + Yedek)'
                              : 'Hybrid (Fast + Fallback)'
                            : lang === 'tr'
                              ? 'Klasik <video> Yedek'
                              : 'Legacy <video> Fallback'}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-cc-muted">
                        {lang === 'tr' ? 'Anlık Hız' : 'Speed'}
                      </div>
                      <div className="font-mono tabular-nums font-medium text-cc-text">
                        {exportTelemetry.fps > 0
                          ? `${exportTelemetry.fps.toFixed(1)} FPS`
                          : '—'}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-cc-muted">
                        {lang === 'tr' ? 'Kareler' : 'Frames'}
                      </div>
                      <div className="font-mono tabular-nums font-medium text-cc-text">
                        {exportTelemetry.currentFrame} / {exportTelemetry.totalFrames}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-cc-muted">
                        {lang === 'tr' ? 'Tahmini Kalan' : 'ETA'}
                      </div>
                      <div className="font-mono tabular-nums font-medium text-cc-text">
                        {formatExportEta(exportTelemetry.etaSec, lang)}
                      </div>
                    </div>
                    {exportTelemetry.fallbackReason && (
                      <div className="col-span-2 sm:col-span-4 text-[10px] text-amber-600 dark:text-amber-400 leading-snug">
                        {exportTelemetry.fallbackReason}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {!isRendering && exportError && (
              <div
                role="alert"
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 px-3 py-2.5 rounded-md border border-red-500/40 bg-red-500/10 text-xs text-red-700 dark:text-red-300"
              >
                <span className="leading-snug">{exportError}</span>
                {format === 'mp4' && (
                  <button
                    type="button"
                    onClick={() => {
                      setFormat('webm');
                      onClearExportStatus?.();
                      onExportVideo('webm', resolution, useInOut && hasInOut, audioVersion);
                    }}
                    className="px-2.5 py-1.5 text-[11px] font-semibold bg-red-600 hover:bg-red-500 text-white rounded shrink-0 transition-colors whitespace-nowrap"
                  >
                    {lang === 'tr' ? 'WebM ile Dışa Aktar' : 'Export as WebM'}
                  </button>
                )}
              </div>
            )}

            {!isRendering && !exportError && exportSuccess && (
              <div
                role="status"
                className="px-3 py-2 rounded-md border border-emerald-500/35 bg-emerald-500/10 text-xs text-emerald-700 dark:text-emerald-300"
              >
                {exportSuccess}
              </div>
            )}
          </div>

          {/* Dedicated Subtitle Export Section (Transcript T1 / Translation T2 / Dual T1+T2 + SRT/VTT/TXT) */}
          <div className="bg-cc-surface border border-cc-border rounded-md p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Subtitles className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                <h3 className="text-xs font-semibold text-cc-text">
                  {lang === 'tr' ? 'Altyazı Dışa Aktarım' : 'Subtitle Export'}
                </h3>
              </div>
              <span className="text-[10px] font-mono text-cc-muted">
                {hasTranslatedCaptions
                  ? lang === 'tr'
                    ? `T1: ${originalWordCount} · T2 (${trBadge}): ${translatedWordCount}`
                    : `T1: ${originalWordCount} · T2 (${trBadge}): ${translatedWordCount}`
                  : lang === 'tr'
                    ? `T1: ${originalWordCount} kelime`
                    : `T1: ${originalWordCount} words`}
              </span>
            </div>

            {/* Channel / Language Radio Selection */}
            <div className="space-y-1.5">
              <p className="text-[11px] font-medium text-cc-secondary">
                {lang === 'tr' ? 'Altyazı Kanalı / Dili' : 'Subtitle Track / Language'}
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
                <label
                  className={`flex items-center gap-2 px-2.5 py-2 rounded border text-xs transition-colors ${
                    !hasOriginalCaptions
                      ? 'opacity-40 cursor-not-allowed bg-cc-surface border-cc-border text-cc-muted'
                      : effectiveChannel === 'original'
                        ? 'bg-cc-hover border-[#E5A93C] text-cc-text cursor-pointer'
                        : 'bg-cc-surface border-cc-border text-cc-muted hover:text-cc-text cursor-pointer'
                  }`}
                >
                  <input
                    type="radio"
                    name="export-subtitle-channel"
                    value="original"
                    checked={effectiveChannel === 'original'}
                    disabled={!hasOriginalCaptions}
                    onChange={() => setSubtitleChannel('original')}
                    className="accent-[#E5A93C]"
                  />
                  <div className="min-w-0">
                    <div className="font-medium truncate">
                      {lang === 'tr' ? `Transkript (${srcBadge})` : `Transcript (${srcBadge})`}
                    </div>
                    <div className="text-[10px] text-cc-muted font-mono">
                      {lang === 'tr' ? `T1 · ${originalWordCount} kelime` : `T1 · ${originalWordCount} words`}
                    </div>
                  </div>
                </label>

                <label
                  className={`flex items-center gap-2 px-2.5 py-2 rounded border text-xs transition-colors ${
                    !hasTranslatedCaptions
                      ? 'opacity-40 cursor-not-allowed bg-cc-surface border-cc-border text-cc-muted'
                      : effectiveChannel === 'translation'
                        ? 'bg-sky-50 dark:bg-sky-950/50 border-[#60A5FA] text-white cursor-pointer'
                        : 'bg-cc-surface border-cc-border text-cc-muted hover:text-cc-text cursor-pointer'
                  }`}
                >
                  <input
                    type="radio"
                    name="export-subtitle-channel"
                    value="translation"
                    checked={effectiveChannel === 'translation'}
                    disabled={!hasTranslatedCaptions}
                    onChange={() => setSubtitleChannel('translation')}
                    className="accent-[#60A5FA]"
                  />
                  <div className="min-w-0">
                    <div className="font-medium truncate">
                      {lang === 'tr' ? `Çeviri (${trBadge})` : `Translation (${trBadge})`}
                    </div>
                    <div className="text-[10px] text-cc-muted font-mono truncate">
                      {hasTranslatedCaptions
                        ? lang === 'tr'
                          ? `T2 · ${translatedWordCount} kelime`
                          : `T2 · ${translatedWordCount} words`
                        : lang === 'tr'
                          ? 'Henüz çeviri yok'
                          : 'No translation yet'}
                    </div>
                  </div>
                </label>

                <label
                  className={`flex items-center gap-2 px-2.5 py-2 rounded border text-xs transition-colors ${
                    !hasOriginalCaptions || !hasTranslatedCaptions
                      ? 'opacity-40 cursor-not-allowed bg-cc-surface border-cc-border text-cc-muted'
                      : effectiveChannel === 'dual'
                        ? 'bg-emerald-50 dark:bg-emerald-950/50 border-[#2FB37E] text-white cursor-pointer'
                        : 'bg-cc-surface border-cc-border text-cc-muted hover:text-cc-text cursor-pointer'
                  }`}
                >
                  <input
                    type="radio"
                    name="export-subtitle-channel"
                    value="dual"
                    checked={effectiveChannel === 'dual'}
                    disabled={!hasOriginalCaptions || !hasTranslatedCaptions}
                    onChange={() => setSubtitleChannel('dual')}
                    className="accent-[#2FB37E]"
                  />
                  <div className="min-w-0">
                    <div className="font-medium truncate">
                      {lang === 'tr' ? 'Çift Dil (T1 + T2)' : 'Bilingual (T1 + T2)'}
                    </div>
                    <div className="text-[10px] text-cc-muted font-mono truncate">
                      {lang === 'tr' ? 'Alt alta iki satır' : 'Stacked 2-line cues'}
                    </div>
                  </div>
                </label>
              </div>
            </div>

            {/* Format selector + Export button */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
              <div className="flex items-center gap-1">
                {(
                  [
                    { id: 'srt', label: 'SRT (.srt)' },
                    { id: 'vtt', label: 'WebVTT (.vtt)' },
                    { id: 'txt', label: 'TXT (.txt)' },
                  ] as Array<{ id: SubtitleExportFormat; label: string }>
                ).map((fmt) => (
                  <button
                    key={fmt.id}
                    type="button"
                    onClick={() => setSubtitleFormat(fmt.id)}
                    className={`px-2.5 py-1.5 text-xs font-mono rounded border transition-colors ${
                      subtitleFormat === fmt.id
                        ? 'bg-cc-hover border-[#E5A93C] text-cc-text'
                        : 'bg-cc-surface border-cc-border text-cc-muted hover:text-cc-text'
                    }`}
                  >
                    {fmt.label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                disabled={!canExportSelectedSubtitle}
                onClick={handleTriggerSubtitleExport}
                className="flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold bg-[#E5A93C] hover:bg-[#F5C15C] disabled:opacity-40 text-[#09090B] rounded-md transition-colors whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                {lang === 'tr'
                  ? `${
                      effectiveChannel === 'translation'
                        ? `Çeviri (${trBadge})`
                        : effectiveChannel === 'dual'
                          ? 'Çift Dil'
                          : 'Transkript'
                    } .${subtitleFormat.toUpperCase()} İndir`
                  : `Export ${
                      effectiveChannel === 'translation'
                        ? `Translation (${trBadge})`
                        : effectiveChannel === 'dual'
                          ? 'Bilingual'
                          : 'Transcript'
                    } .${subtitleFormat.toUpperCase()}`}
              </button>
            </div>
          </div>

          {/* Audio-Only WAV, PNG Frame Grab & Project Bundle */}
          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              onClick={() => onExportAudioWav(useInOut && hasInOut, audioVersion)}
              className="flex items-center justify-center gap-1.5 py-2 px-2.5 text-xs font-medium bg-cc-subtle hover:bg-cc-hover border border-cc-border rounded-md text-cc-secondary transition-colors whitespace-nowrap"
            >
              <FileAudio className="w-3.5 h-3.5 text-[#2FB37E]" />
              {t(lang, 'exportAudioWav')}
            </button>
            <button
              type="button"
              onClick={onExportFramePng}
              className="flex items-center justify-center gap-1.5 py-2 px-2.5 text-xs font-medium bg-cc-subtle hover:bg-cc-hover border border-cc-border rounded-md text-cc-secondary transition-colors whitespace-nowrap"
            >
              <Camera className="w-3.5 h-3.5 text-cc-accent-ink" />
              {t(lang, 'exportFramePng')}
            </button>
            <button
              type="button"
              onClick={onExportProjectJson}
              className="flex items-center justify-center gap-1.5 py-2 px-2.5 text-xs font-medium bg-cc-subtle hover:bg-cc-hover border border-cc-border rounded-md text-cc-secondary transition-colors whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5 text-[#2FB37E]" />
              {t(lang, 'exportProject')}
            </button>
          </div>

          <PublishPackPanel lang={lang} project={project} />

          {/* Pro NLE Interchange (DaVinci Resolve / Final Cut Pro FCPXML & Adobe Premiere Pro XML) */}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={onExportFcpxml}
              className="flex items-center justify-center gap-1.5 py-2 px-2.5 text-xs font-medium bg-cc-surface hover:bg-cc-subtle border border-cc-border rounded-md text-cc-secondary transition-colors whitespace-nowrap"
            >
              <FileCode2 className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
              DaVinci / FCPX (.fcpxml)
            </button>
            <button
              type="button"
              onClick={onExportPremiereXml}
              className="flex items-center justify-center gap-1.5 py-2 px-2.5 text-xs font-medium bg-cc-surface hover:bg-cc-subtle border border-cc-border rounded-md text-cc-secondary transition-colors whitespace-nowrap"
            >
              <FileCode2 className="w-3.5 h-3.5 text-[#A78BFA]" />
              Premiere Pro (.xml)
            </button>
          </div>

          <label className="w-full flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-medium bg-cc-surface hover:bg-cc-subtle border border-dashed border-cc-strong rounded-md text-cc-muted hover:text-cc-text transition-colors cursor-pointer">
            <FolderOpen className="w-3.5 h-3.5" />
            {lang === 'tr' ? 'Kayıtlı Proje İçe Aktar (.clipcut.json)' : 'Import Project Bundle (.clipcut.json)'}
            <input
              type="file"
              accept=".json,.clipcut"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) {
                  onImportProjectJson(file);
                  e.target.value = '';
                }
              }}
            />
          </label>

          {/* Tauri / Native FFmpeg Sidecar Command */}
          <div className="pt-3 border-t border-cc-border space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-cc-secondary flex items-center gap-1.5">
                <FileCode2 className="w-3.5 h-3.5 text-cc-muted" />
                {t(lang, 'exportFfmpeg')}
              </span>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(ffmpegCmd);
                  setCopiedFfmpeg(true);
                  setTimeout(() => setCopiedFfmpeg(false), 1800);
                }}
                className="flex items-center gap-1 text-[11px] text-amber-600 dark:text-amber-400 hover:text-[#F5C15C]"
              >
                {copiedFfmpeg ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                {copiedFfmpeg ? t(lang, 'copied') : 'Copy'}
              </button>
            </div>
            <pre className="bg-cc-canvas border border-cc-border rounded p-2.5 text-[11px] font-mono text-cc-muted overflow-x-auto whitespace-pre-wrap break-all">
              {ffmpegCmd}
            </pre>
          </div>
        </div>
      </div>
    </div>
  );
};
