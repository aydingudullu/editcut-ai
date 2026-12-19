import React, { useState } from 'react';
import {
  AudioWaveform,
  Camera,
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  Download,
  Film,
  Flame,
  FolderOpen,
  MessageSquare,
  FolderPlus,
  Image as ImageIcon,
  Keyboard,
  Layers,
  Loader2,
  Mic,
  Music,
  Play,
  Plus,
  ScanEye,
  Scissors,
  Send,
  Settings,
  Sliders,
  Sparkles,
  Square,
  Subtitles,
  Trash2,
  Type,
  Upload,
  Volume2,
  Wand2,
} from 'lucide-react';
import {
  AiProviderId,
  AspectRatio,
  CaptionDisplayMode,
  CaptionStyle,
  Language,
  LeftRailTab,
  LutPresetId,
  MediaAsset,
  SpeakerProfile,
  TimelineClip,
  TransitionType,
  VideoEffectId,
  ViralClipCandidate,
} from '../types/studio';
import { HARFIYEN_CAPTION_THEMES } from '../engine/trailerTemplateEngine';
import { EffectsTransitionsDrawer } from './EffectsTransitionsDrawer';
import type { VisualFilterPresetId } from '../engine/effectsCatalog';
import { InspectorTab } from './InspectorPanel';

interface CapCutLeftWorkspaceProps {
  lang: Language;
  activeTab: LeftRailTab;
  drawerOpen: boolean;
  onSelectTab: (tab: LeftRailTab) => void;
  onToggleDrawer: () => void;
  onOpenShortcuts: () => void;
  // Media tab
  assets: MediaAsset[];
  mountedFolderName: string | null;
  onOpenFilePicker: () => void;
  onMountFolder: () => void;
  onAddAssetToTimeline: (asset: MediaAsset) => void;
  onDeleteAsset: (assetId: string) => void;
  onCaptureFrame: () => void;
  onDownloadAsset: (asset: MediaAsset) => void;
  onAddTextLayer: () => void;
  onAddSolidLayer: () => void;
  onOpenSrtPicker: () => void;
  // Transcript tab (Harfiyen panel embedded)
  transcriptNode: React.ReactNode;
  captionsCount: number;
  translatedCount: number;
  // Viral & AI tab
  viralCandidates: ViralClipCandidate[];
  isScanningViral: boolean;
  onOpenTrailerStudio: () => void;
  onOpenMagicAi: () => void;
  directorPanelOpen: boolean;
  onToggleDirectorPanel: () => void;
  onSeek: (sec: number) => void;
  // Audio tab
  speakers: SpeakerProfile[];
  onJumpCutSilences: () => void;
  onCutToBeat: () => void;
  onAutoBalanceAudio: () => void;
  onDetachAudio: () => void;
  audioPolishNode?: React.ReactNode;
  // Captions, Effects & Transitions tabs
  captionStyle: CaptionStyle;
  onUpdateCaptionStyle: (patch: Partial<CaptionStyle>) => void;
  selectedClip: TimelineClip | null;
  previewThumbUrl?: string;
  onApplyVideoEffect: (effectId: VideoEffectId, intensity?: number) => void;
  onUpdateEffectIntensity: (intensity: number) => void;
  onApplyLutPreset: (lut: LutPresetId) => void;
  onApplyVisualFilterPreset?: (
    presetId: VisualFilterPresetId,
    strength?: number,
    applyAllV1?: boolean
  ) => void;
  onApplyTransition: (
    tr: TransitionType,
    target: 'in' | 'out' | 'both',
    durationSec: number
  ) => void;
  onApplyTransitionToAllV1: (tr: TransitionType, durationSec: number) => void;
  onUpdateTransitionDuration: (durationSec: number) => void;
  onOpenInspectorTab: (tab: InspectorTab) => void;
  // Prompt Edit & Magic Prompt
  onRunMagicAiPrompt: (prompt: string) => void;
  chatNode?: React.ReactNode;
  chatBusy?: boolean;
}

function formatDuration(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

export const CapCutLeftWorkspace: React.FC<CapCutLeftWorkspaceProps> = ({
  lang,
  activeTab,
  drawerOpen,
  onSelectTab,
  onToggleDrawer,
  onOpenShortcuts,
  assets,
  mountedFolderName,
  onOpenFilePicker,
  onMountFolder,
  onAddAssetToTimeline,
  onDeleteAsset,
  onCaptureFrame,
  onDownloadAsset,
  onAddTextLayer,
  onAddSolidLayer,
  onOpenSrtPicker,
  transcriptNode,
  captionsCount,
  translatedCount,
  viralCandidates,
  isScanningViral,
  onOpenTrailerStudio,
  onOpenMagicAi,
  directorPanelOpen,
  onToggleDirectorPanel,
  onSeek,
  speakers,
  onJumpCutSilences,
  onCutToBeat,
  onAutoBalanceAudio,
  onDetachAudio,
  audioPolishNode,
  captionStyle,
  onUpdateCaptionStyle,
  selectedClip,
  previewThumbUrl,
  onApplyVideoEffect,
  onUpdateEffectIntensity,
  onApplyLutPreset,
  onApplyVisualFilterPreset,
  onApplyTransition,
  onApplyTransitionToAllV1,
  onUpdateTransitionDuration,
  onOpenInspectorTab,
  onRunMagicAiPrompt,
  chatNode,
  chatBusy = false,
}) => {
  const railItems: { id: LeftRailTab; label: string; icon: React.ReactNode; hasBadge?: boolean }[] = [
    { id: 'media', label: lang === 'tr' ? 'Medya' : 'Media', icon: <FolderOpen className="w-[18px] h-[18px]" /> },
    { id: 'chat', label: lang === 'tr' ? 'AI Kurgu' : 'AI Edit', icon: <MessageSquare className="w-[18px] h-[18px]" /> },
    {
      id: 'transcript',
      label: lang === 'tr' ? 'Deşifre' : 'Script',
      icon: <Layers className="w-[18px] h-[18px]" />,
      hasBadge: captionsCount > 0,
    },
    {
      id: 'viral',
      label: lang === 'tr' ? 'Viral AI' : 'Viral AI',
      icon: <Flame className="w-[18px] h-[18px]" />,
      hasBadge: viralCandidates.length > 0,
    },
    { id: 'audio', label: lang === 'tr' ? 'Ses' : 'Audio', icon: <Music className="w-[18px] h-[18px]" /> },
    { id: 'captions', label: lang === 'tr' ? 'Altyazı' : 'Captions', icon: <Subtitles className="w-[18px] h-[18px]" /> },
    { id: 'effects', label: lang === 'tr' ? 'Efektler' : 'Effects', icon: <Sparkles className="w-[18px] h-[18px]" /> },
    {
      id: 'transitions',
      label: lang === 'tr' ? 'Geçişler' : 'Transitions',
      icon: (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="w-[18px] h-[18px]"
          aria-hidden="true"
        >
          <path d="M4 6.5 11.5 12 4 17.5V6.5Z" />
          <path d="M20 6.5 12.5 12 20 17.5V6.5Z" />
        </svg>
      ),
    },
  ];

  const [mediaOriginFilter, setMediaOriginFilter] = useState<'all' | 'uploaded' | 'generated'>('all');
  const [mediaTypeFilter, setMediaTypeFilter] = useState<'all' | MediaAsset['type']>('all');
  const [mediaMagicPrompt, setMediaMagicPrompt] = useState('');

  const handleSubmitMediaMagicPrompt = (e?: React.FormEvent) => {
    e?.preventDefault();
    const cleaned = mediaMagicPrompt.trim();
    if (!cleaned) return;
    onRunMagicAiPrompt(cleaned);
    setMediaMagicPrompt('');
  };

  const audioAssets = assets.filter((a) => a.type === 'audio');
  const displayMode: CaptionDisplayMode = captionStyle.displayMode ?? 'dual';

  const filteredMediaAssets = assets.filter((asset) => {
    const origin = asset.origin ?? 'uploaded';
    if (mediaOriginFilter !== 'all' && origin !== mediaOriginFilter) return false;
    if (mediaTypeFilter !== 'all' && asset.type !== mediaTypeFilter) return false;
    return true;
  });
  const generatedCount = assets.filter((a) => a.origin === 'generated').length;
  const uploadedCount = assets.length - generatedCount;
  const capturedFrameAssets = assets.filter((a) => a.capturedKind === 'frame_capture');

  return (
    <div className="flex shrink-0 min-h-0 relative select-none z-20">
      {/* Slim Vertical Left Icon Rail (64px) */}
      <nav
        aria-label={lang === 'tr' ? 'Ana araç çubuğu' : 'Primary sidebar navigation'}
        className="w-[64px] shrink-0 bg-cc-surface border-r border-cc-border flex flex-col items-center py-2 justify-between"
      >
        <div className="flex flex-col items-center gap-1 w-full px-1.5">
          {railItems.map((item) => {
            const isActive = drawerOpen && activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                className={`w-full py-2 px-1 rounded-lg flex flex-col items-center justify-center gap-1 transition-colors relative ${
                  isActive
                    ? 'bg-cc-accent-soft text-cc-accent-ink font-semibold'
                    : 'text-cc-secondary hover:bg-cc-subtle hover:text-cc-text'
                }`}
              >
                {item.id === 'chat' && chatBusy && (
                  <span
                    className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-cc-accent animate-pulse"
                    title={lang === 'tr' ? 'AI Kurgu çalışıyor' : 'AI Edit running'}
                  />
                )}
                {item.id === 'viral' && viralCandidates.length > 0 && (
                  <span className="absolute top-1 right-1 min-w-[14px] h-[14px] px-0.5 rounded-full bg-cc-accent text-cc-accent-fg text-[9px] font-mono font-bold leading-[14px] text-center">
                    {viralCandidates.length}
                  </span>
                )}
                {item.icon}
                <span className="text-[10px] leading-tight whitespace-nowrap truncate max-w-full">
                  {item.label}
                </span>
              </button>
            );
          })}
        </div>

        {/* Bottom Utility: Keyboard Shortcuts */}
        <div className="flex flex-col items-center gap-1 w-full px-1.5 pt-2 border-t border-cc-border">
          <button
            type="button"
            onClick={onOpenShortcuts}
            title={lang === 'tr' ? 'Klavye Kısayolları' : 'Keyboard Shortcuts'}
            className="w-full py-2 rounded-lg flex flex-col items-center justify-center gap-1 text-cc-muted hover:text-cc-text hover:bg-cc-subtle transition-colors"
          >
            <Keyboard className="w-4 h-4" />
            <span className="text-[9px] whitespace-nowrap">
              {lang === 'tr' ? 'Tuşlar' : 'Keys'}
            </span>
          </button>
        </div>
      </nav>

      {/* Collapsible Left Drawer (296px) — kept mounted so AI Kurgu & Transcript preserve live state across menu switches */}
      <aside
        aria-hidden={!drawerOpen}
        className={
          drawerOpen
            ? 'w-[296px] shrink-0 bg-cc-surface border-r border-cc-border flex flex-col min-h-0 overflow-hidden'
            : 'hidden'
        }
      >
        {/* TAB: PROMPT EDIT (Dedicated AI Prompt Video Editing Studio — Always Mounted) */}
        {chatNode && (
          <div
            className={
              activeTab === 'chat'
                ? 'flex-1 min-h-0 flex flex-col overflow-hidden'
                : 'hidden'
            }
          >
            {chatNode}
          </div>
        )}

        {/* TAB: TRANSCRIPT (Full Embedded Harfiyen Panel — Always Mounted) */}
        <div
          className={
            activeTab === 'transcript'
              ? 'flex-1 min-h-0 flex flex-col overflow-hidden'
              : 'hidden'
          }
        >
          {transcriptNode}
        </div>

          {/* TAB: MEDIA POOL */}
          {activeTab === 'media' && (
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
              <div className="px-3.5 py-2.5 border-b border-cc-border flex items-center justify-between">
                <h2 className="text-[13px] font-semibold text-cc-text">
                  {lang === 'tr' ? 'Medya' : 'Media'}
                </h2>
                <span className="text-[11px] font-mono tabular-nums text-cc-muted">
                  {assets.length} {lang === 'tr' ? 'öğe' : 'items'}
                </span>
              </div>

              <div className="flex-1 overflow-y-auto p-3 space-y-3.5">
                {/* CapCut-style Clean Upload Card */}
                <button
                  type="button"
                  onClick={onOpenFilePicker}
                  className="cc-hover-lift w-full py-5 px-3 rounded-xl border border-dashed border-cc-strong bg-cc-subtle hover:border-cc-accent hover:bg-cc-accent-soft/40 flex flex-col items-center justify-center gap-1.5 text-center"
                >
                  <Upload className="w-5 h-5 text-cc-text" />
                  <span className="text-xs font-semibold text-cc-text">
                    {lang === 'tr' ? 'Yükle' : 'Upload Media'}
                  </span>
                  <span className="text-[10px] text-cc-muted">
                    {lang === 'tr' ? 'MP4, MOV, MP3, WAV, SRT/VTT' : 'MP4, MOV, MP3, WAV, SRT/VTT'}
                  </span>
                </button>

                {/* Secondary Import Row */}
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={onMountFolder}
                    className="cc-hover-lift flex items-center justify-center gap-1.5 py-2 px-2 rounded-lg bg-cc-subtle hover:bg-cc-hover border border-cc-border text-[11px] font-medium text-cc-text whitespace-nowrap"
                  >
                    <FolderPlus className="w-3.5 h-3.5 text-cc-accent-ink" />
                    <span className="truncate">
                      {mountedFolderName || (lang === 'tr' ? 'Klasör Bağla' : 'Mount Folder')}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={onOpenSrtPicker}
                    className="cc-hover-lift flex items-center justify-center gap-1.5 py-2 px-2 rounded-lg bg-cc-subtle hover:bg-cc-hover border border-cc-border text-[11px] font-medium text-cc-text whitespace-nowrap"
                  >
                    <Subtitles className="w-3.5 h-3.5 text-cc-accent-ink" />
                    {lang === 'tr' ? 'SRT / VTT Aç' : 'Open SRT/VTT'}
                  </button>
                </div>

                {/* Quick Elements (Text / Solid) */}
                <div className="space-y-1.5">
                  <p className="text-[11px] font-medium text-cc-muted">
                    {lang === 'tr' ? 'Hızlı Katmanlar' : 'Quick Layers'}
                  </p>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={onAddTextLayer}
                      className="cc-hover-lift flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg bg-cc-surface hover:bg-cc-subtle border border-cc-border text-[11px] font-medium text-cc-text"
                    >
                      <Type className="w-3.5 h-3.5 text-cc-accent-ink" />
                      {lang === 'tr' ? '+ Metin' : '+ Text'}
                    </button>
                    <button
                      type="button"
                      onClick={onAddSolidLayer}
                      className="cc-hover-lift flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg bg-cc-surface hover:bg-cc-subtle border border-cc-border text-[11px] font-medium text-cc-text"
                    >
                      <Square className="w-3.5 h-3.5 text-cc-muted" />
                      {lang === 'tr' ? '+ Düz Renk' : '+ Solid'}
                    </button>
                  </div>
                </div>

                {/* Magic Prompt Input & Past Command History (Direct in Media Sidebar) */}
                <div className="p-2.5 rounded-xl border border-cc-border bg-cc-subtle/70 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <Wand2 className="w-3.5 h-3.5 text-cc-accent-ink shrink-0" />
                      <span className="text-[11px] font-semibold text-cc-text truncate">
                        {lang === 'tr' ? 'AI Kurgu\'ya yaz' : 'Ask AI Edit'}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => onSelectTab('chat')}
                      title={lang === 'tr' ? 'Sohbeti aç' : 'Open chat'}
                      className="flex items-center gap-1 text-[10px] text-cc-muted hover:text-cc-text transition-colors whitespace-nowrap shrink-0"
                    >
                      <MessageSquare className="w-3 h-3" />
                      <span>{lang === 'tr' ? 'Sohbeti aç' : 'Open chat'}</span>
                    </button>
                  </div>

                  <form onSubmit={handleSubmitMediaMagicPrompt} className="space-y-1.5">
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={mediaMagicPrompt}
                        onChange={(e) => setMediaMagicPrompt(e.target.value)}
                        placeholder={
                          lang === 'tr'
                            ? 'Örn: Daha hızlı yap, sinematik geçiş ekle...'
                            : 'e.g. Make it faster, add cinematic transition...'
                        }
                        className="flex-1 min-w-0 bg-cc-canvas border border-cc-border focus:border-cc-accent rounded-lg px-2.5 py-1.5 text-[11px] text-cc-text placeholder:text-cc-muted focus:outline-none"
                      />
                      <button
                        type="submit"
                        disabled={!mediaMagicPrompt.trim()}
                        title={lang === 'tr' ? 'Komutu AI ile çalıştır' : 'Run Magic Prompt'}
                        className="flex items-center justify-center w-8 h-8 rounded-lg bg-cc-cta hover:bg-cc-cta-hover disabled:opacity-40 text-cc-cta-text transition-colors shrink-0"
                      >
                        <Send className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </form>

                </div>

                {/* Automatic Image Library (Görüntü Kütüphanesi) populated by 'Kare Yakala' */}
                <div className="p-2.5 rounded-xl border border-cc-border bg-cc-subtle/70 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <Camera className="w-3.5 h-3.5 text-cc-accent-ink shrink-0" />
                      <span className="text-[11px] font-semibold text-cc-text truncate">
                        {lang === 'tr' ? 'Görüntü Kütüphanesi' : 'Image Library'}
                      </span>
                      <span className="text-[10px] font-mono tabular-nums text-cc-muted">
                        ({capturedFrameAssets.length})
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={onCaptureFrame}
                      className="flex items-center gap-1 px-2 py-1 rounded-md bg-cc-accent text-[#051316] text-[10px] font-semibold hover:brightness-95 transition-all whitespace-nowrap shrink-0"
                    >
                      <Camera className="w-3 h-3" />
                      {lang === 'tr' ? 'Kare Yakala' : 'Capture'}
                    </button>
                  </div>

                  {capturedFrameAssets.length === 0 ? (
                    <p className="text-[10px] leading-snug text-cc-muted">
                      {lang === 'tr'
                        ? 'Videodaki önemli anları "Kare Yakala" ile burada toplayıp doğrudan zaman çizelgesine sürükleyin.'
                        : 'Capture key video moments with "Capture Frame" to collect and drag them onto the timeline.'}
                    </p>
                  ) : (
                    <div className="grid grid-cols-2 gap-1.5">
                      {capturedFrameAssets.map((frame) => (
                        <div
                          key={frame.id}
                          draggable
                          onDragStart={(e) => {
                            e.dataTransfer.setData('application/x-clipcut-asset', frame.id);
                            e.dataTransfer.setData('text/plain', `clipcut-asset:${frame.id}`);
                            e.dataTransfer.effectAllowed = 'copy';
                          }}
                          title={
                            lang === 'tr'
                              ? 'Zaman çizelgesine sürükleyin veya + ile ekleyin'
                              : 'Drag onto timeline or click + to insert'
                          }
                          className="group cc-hover-lift relative rounded-lg overflow-hidden border border-cc-border bg-cc-surface hover:border-cc-accent cursor-grab active:cursor-grabbing"
                        >
                          <div className="aspect-video bg-[#0B0D12] relative overflow-hidden">
                            {frame.thumbnailUrl && (
                              <img
                                src={frame.thumbnailUrl}
                                alt={frame.name}
                                draggable={false}
                                className="w-full h-full object-cover pointer-events-none"
                              />
                            )}
                            {frame.capturedAtSec != null && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onSeek(frame.capturedAtSec!);
                                }}
                                title={
                                  lang === 'tr'
                                    ? 'Bu ana git'
                                    : 'Jump playhead to this moment'
                                }
                                className="absolute bottom-1 left-1 px-1 py-0.5 rounded bg-black/75 hover:bg-cc-accent hover:text-[#051316] text-white text-[9px] font-mono tabular-nums transition-colors"
                              >
                                {formatDuration(frame.capturedAtSec)}
                              </button>
                            )}
                            <div className="absolute top-1 right-1 flex items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onDownloadAsset(frame);
                                }}
                                title={lang === 'tr' ? 'PNG indir' : 'Download PNG'}
                                className="w-5 h-5 rounded bg-black/75 hover:bg-cc-accent hover:text-[#051316] text-white flex items-center justify-center transition-colors"
                              >
                                <Download className="w-2.5 h-2.5" />
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onDeleteAsset(frame.id);
                                }}
                                title={lang === 'tr' ? 'Sil' : 'Delete'}
                                className="w-5 h-5 rounded bg-black/75 hover:bg-[#E5484D] text-white flex items-center justify-center transition-colors"
                              >
                                <Trash2 className="w-2.5 h-2.5" />
                              </button>
                            </div>
                            <button
                              type="button"
                              onClick={() => onAddAssetToTimeline(frame)}
                              title={
                                lang === 'tr'
                                  ? 'Zaman çizelgesine ekle'
                                  : 'Add to timeline'
                              }
                              className="absolute bottom-1 right-1 w-5 h-5 rounded-full bg-cc-accent text-[#051316] flex items-center justify-center shadow hover:scale-105 transition-transform"
                            >
                              <Plus className="w-3 h-3 stroke-[2.5]" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* CapCut-Style Media Library: Yüklemeler | Oluşturuldu + Type Filter */}
                <div className="space-y-2.5 pt-2 border-t border-cc-border">
                  <div className="flex items-center gap-3 border-b border-cc-border pb-1.5 text-[11px] font-medium">
                    {(
                      [
                        { id: 'all', label: lang === 'tr' ? `Tümü (${assets.length})` : `All (${assets.length})` },
                        {
                          id: 'uploaded',
                          label: lang === 'tr' ? `Yüklenen (${uploadedCount})` : `Uploads (${uploadedCount})`,
                        },
                        {
                          id: 'generated',
                          label:
                            lang === 'tr'
                              ? `Oluşturulan (${generatedCount})`
                              : `Generated (${generatedCount})`,
                        },
                      ] as const
                    ).map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setMediaOriginFilter(tab.id)}
                        className={`pb-1 -mb-[7px] border-b-2 transition-colors whitespace-nowrap ${
                          mediaOriginFilter === tab.id
                            ? 'border-cc-accent text-cc-text font-semibold'
                            : 'border-transparent text-cc-muted hover:text-cc-text'
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>

                  {/* Compact Material Kind Filter */}
                  {assets.length > 0 && (
                    <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
                      {(
                        [
                          { id: 'all', label: lang === 'tr' ? 'Hepsi' : 'All' },
                          { id: 'video', label: 'Video' },
                          { id: 'audio', label: lang === 'tr' ? 'Ses' : 'Audio' },
                          { id: 'image', label: lang === 'tr' ? 'Görsel' : 'Image' },
                          { id: 'subtitle', label: lang === 'tr' ? 'Altyazı' : 'Sub' },
                        ] as const
                      ).map((kf) => (
                        <button
                          key={kf.id}
                          type="button"
                          onClick={() => setMediaTypeFilter(kf.id)}
                          className={`px-2 py-0.5 rounded-md text-[10px] font-medium transition-colors whitespace-nowrap ${
                            mediaTypeFilter === kf.id
                              ? 'bg-cc-accent-soft text-cc-accent-ink font-semibold'
                              : 'bg-cc-subtle text-cc-muted hover:text-cc-text'
                          }`}
                        >
                          {kf.label}
                        </button>
                      ))}
                    </div>
                  )}

                  {filteredMediaAssets.length === 0 ? (
                    <div className="py-6 text-center space-y-1">
                      <p className="text-xs text-cc-secondary">
                        {assets.length === 0
                          ? lang === 'tr'
                            ? 'Henüz materyal yok'
                            : 'No materials yet'
                          : lang === 'tr'
                            ? 'Bu filtrede materyal bulunamadı'
                            : 'No materials match this filter'}
                      </p>
                      <p className="text-[11px] text-cc-muted">
                        {lang === 'tr'
                          ? 'Yüklediğiniz video, ses, resim, altyazı ve AI çıktıları burada listelenir.'
                          : 'Uploaded videos, audio, images, subtitles, and AI outputs appear here.'}
                      </p>
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 gap-2">
                      {filteredMediaAssets.map((asset) => {
                        const subtitlePreview =
                          asset.type === 'subtitle' && asset.subtitleWords?.length
                            ? asset.subtitleWords
                                .slice(0, 7)
                                .map((w) => w.text)
                                .join(' ')
                            : '';
                        const extMatch = asset.name.match(/\.([a-z0-9]{2,5})$/i);
                        const formatBadge =
                          asset.type === 'subtitle'
                            ? (asset.subtitleFormat || extMatch?.[1] || 'srt').toUpperCase()
                            : (extMatch?.[1] || (asset.type === 'audio' ? 'wav' : asset.type === 'image' ? 'png' : 'mp4')).toUpperCase();
                        return (
                          <div
                            key={asset.id}
                            draggable
                            onDragStart={(e) => {
                              e.dataTransfer.setData('application/x-clipcut-asset', asset.id);
                              e.dataTransfer.setData('text/plain', `clipcut-asset:${asset.id}`);
                              e.dataTransfer.effectAllowed = 'copy';
                            }}
                            title={
                              lang === 'tr'
                                ? `${asset.name} — Zaman çizelgesine sürükleyin veya + tıklayın`
                                : `${asset.name} — Drag onto timeline or click +`
                            }
                            className="group cc-hover-lift relative rounded-lg overflow-hidden border border-cc-border bg-cc-subtle hover:border-cc-accent cursor-grab active:cursor-grabbing"
                          >
                            <div className="aspect-video bg-cc-stage relative flex items-center justify-center overflow-hidden">
                              {asset.type === 'subtitle' ? (
                                <div className="w-full h-full p-2 bg-cc-surface flex flex-col justify-between text-left border-b border-cc-border">
                                  <div className="flex items-center justify-between gap-1">
                                    <span className="text-[9px] font-mono font-bold text-cc-accent-ink">
                                      {asset.subtitleTrack || 'T1'} · {formatBadge}
                                      {asset.subtitleLang ? ` · ${asset.subtitleLang.toUpperCase()}` : ''}
                                    </span>
                                    <Subtitles className="w-3 h-3 text-cc-muted shrink-0" />
                                  </div>
                                  <p className="text-[10px] leading-snug text-cc-text line-clamp-2">
                                    {subtitlePreview || (lang === 'tr' ? 'Altyazı parçası' : 'Subtitle track')}
                                  </p>
                                </div>
                              ) : asset.thumbnailUrl ? (
                                <img
                                  src={asset.thumbnailUrl}
                                  alt={asset.name}
                                  draggable={false}
                                  className="w-full h-full object-cover pointer-events-none"
                                />
                              ) : asset.type === 'audio' ? (
                                <div className="flex flex-col items-center justify-center gap-1">
                                  <AudioWaveform className="w-6 h-6 text-cc-accent" />
                                  <span className="text-[9px] font-mono font-semibold text-cc-muted">
                                    {formatBadge}
                                  </span>
                                </div>
                              ) : asset.type === 'image' ? (
                                <ImageIcon className="w-6 h-6 text-cc-muted" />
                              ) : (
                                <Film className="w-6 h-6 text-cc-muted" />
                              )}

                              {/* Duration / Word Count Overlay */}
                              <span className="absolute bottom-1 left-1 px-1 py-0.5 rounded bg-black/75 text-white text-[9px] font-mono tabular-nums">
                                {asset.type === 'subtitle'
                                  ? `${asset.subtitleWords?.length ?? 0} ${lang === 'tr' ? 'klm' : 'w'}`
                                  : formatDuration(asset.duration)}
                              </span>

                              {/* Delete Material Button (Top Right) */}
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onDeleteAsset(asset.id);
                                }}
                                title={
                                  lang === 'tr'
                                    ? 'Medyadan ve zaman çizelgesinden sil'
                                    : 'Delete from media & timeline'
                                }
                                className="absolute top-1 right-1 w-5 h-5 rounded bg-black/70 hover:bg-[#E5484D] text-white flex items-center justify-center opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>

                              {/* Add to Timeline Button (Bottom Right) */}
                              <button
                                type="button"
                                onClick={() => onAddAssetToTimeline(asset)}
                                title={
                                  asset.type === 'subtitle'
                                    ? lang === 'tr'
                                      ? 'Altyazıyı zaman çizelgesine ekle'
                                      : 'Apply subtitle to timeline'
                                    : lang === 'tr'
                                      ? 'Zaman çizelgesine ekle'
                                      : 'Add to timeline'
                                }
                                className="absolute bottom-1 right-1 w-6 h-6 rounded-full bg-cc-accent text-[#051316] flex items-center justify-center shadow opacity-95 group-hover:opacity-100 hover:scale-105 transition-transform"
                              >
                                <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
                              </button>
                            </div>
                            <div className="px-2 py-1.5 flex items-center justify-between gap-1">
                              <p
                                className="text-[10px] font-medium text-cc-text truncate"
                                title={asset.name}
                              >
                                {asset.name}
                              </p>
                              {asset.origin === 'generated' && (
                                <span className="text-[9px] font-mono text-cc-accent-ink shrink-0">
                                  AI
                                </span>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* TAB: VIRAL & AI STUDIO HUB */}
          {activeTab === 'viral' && (
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
              <div className="px-3.5 py-2.5 border-b border-cc-border flex items-center justify-between">
                <h2 className="text-[13px] font-semibold text-cc-text">
                  {lang === 'tr' ? 'Viral & Yapay Zekâ' : 'Viral & AI Studio'}
                </h2>
                <span className="text-[10px] font-mono tabular-nums text-cc-muted">
                  {viralCandidates.length} {lang === 'tr' ? 'klip' : 'clips'}
                </span>
              </div>

              <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
                {/* 1. Viral 9:16 Clipper & Multi-Scene Reel */}
                <div className="p-3 rounded-xl border border-cc-border bg-cc-subtle space-y-2">
                  <div className="flex items-center gap-2">
                    <Flame className="w-4 h-4 text-cc-accent-ink shrink-0" />
                    <span className="text-xs font-semibold text-cc-text">
                      {lang === 'tr' ? 'Viral Klip & 9:16 Reel' : 'Viral Clip & 9:16 Reel'}
                    </span>
                  </div>
                  <p className="text-[11px] text-cc-secondary leading-relaxed">
                    {lang === 'tr'
                      ? 'Anlamlı sahne kesimleri, kanca tespiti ve çoklu zaman aralığından viral reel kurgusu.'
                      : 'Meaningful scene cuts, hook scoring, and multi-segment vertical reel editing.'}
                  </p>
                  <button
                    type="button"
                    onClick={onOpenTrailerStudio}
                    className="w-full py-2 px-3 rounded-lg bg-cc-cta hover:bg-cc-cta-hover text-cc-cta-text text-xs font-semibold transition-colors flex items-center justify-center gap-1.5"
                  >
                    <Clapperboard className="w-3.5 h-3.5" />
                    {isScanningViral
                      ? lang === 'tr'
                        ? 'Taranıyor...'
                        : 'Scanning...'
                      : lang === 'tr'
                        ? 'Viral & Yönetmen Stüdyosunu Aç'
                        : 'Open Viral & Director Studio'}
                  </button>
                </div>

                {/* 2. Magic AI Natural Language Edit */}
                <button
                  type="button"
                  onClick={onOpenMagicAi}
                  className="w-full p-3 rounded-xl border border-cc-border bg-cc-surface hover:bg-cc-subtle transition-colors text-left space-y-1"
                >
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-1.5 text-xs font-semibold text-cc-text">
                      <Wand2 className="w-3.5 h-3.5 text-cc-accent-ink" />
                      {lang === 'tr' ? 'Magic AI Komut Kurgusu' : 'Magic AI Prompt Edit'}
                    </span>
                    <span className="text-[10px] font-mono text-cc-muted">Ctrl+K</span>
                  </div>
                  <p className="text-[11px] text-cc-secondary">
                    {lang === 'tr'
                      ? 'Doğal dille renk, kadraj, kesme ve sansür uygulayın.'
                      : 'Apply color, framing, cuts, and bleeps with natural language.'}
                  </p>
                </button>

                {/* 3. Director HUD & Scoreboard OCR */}
                <button
                  type="button"
                  onClick={onToggleDirectorPanel}
                  className={`w-full p-3 rounded-xl border transition-colors text-left space-y-1 ${
                    directorPanelOpen
                      ? 'border-cc-accent bg-cc-accent-soft'
                      : 'border-cc-border bg-cc-surface hover:bg-cc-subtle'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-1.5 text-xs font-semibold text-cc-text">
                      <ScanEye className="w-3.5 h-3.5 text-cc-accent-ink" />
                      {lang === 'tr' ? 'Yönetmen HUD & Skorboard OCR' : 'Director HUD & Scoreboard OCR'}
                    </span>
                    <span className="text-[10px] font-mono text-cc-accent-ink">
                      {directorPanelOpen ? (lang === 'tr' ? 'Açık' : 'On') : (lang === 'tr' ? 'Aç' : 'Open')}
                    </span>
                  </div>
                  <p className="text-[11px] text-cc-secondary">
                    {lang === 'tr'
                      ? 'Sahne kesim tespiti ve maç skorboard okuma paneli.'
                      : 'Scene cut detection and broadcast scoreboard OCR controls.'}
                  </p>
                </button>

                {/* Scanned Viral Candidates Quick Jump List */}
                {viralCandidates.length > 0 && (
                  <div className="pt-2 border-t border-cc-border space-y-1.5">
                    <p className="text-[11px] font-medium text-cc-muted">
                      {lang === 'tr' ? 'Bulunan Viral Adaylar' : 'Detected Viral Candidates'}
                    </p>
                    {viralCandidates.slice(0, 6).map((cand) => (
                      <button
                        key={cand.id}
                        type="button"
                        onClick={() => onSeek(cand.startTime)}
                        className="w-full p-2 rounded-lg border border-cc-border bg-cc-surface hover:border-cc-accent text-left transition-colors space-y-0.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-semibold text-cc-text truncate">
                            {cand.title}
                          </span>
                          <span className="text-[10px] font-mono tabular-nums text-cc-accent-ink shrink-0">
                            {cand.viralScore}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 text-[10px] font-mono tabular-nums text-cc-muted">
                          <Play className="w-2.5 h-2.5" />
                          <span>
                            {formatDuration(cand.startTime)} – {formatDuration(cand.endTime)}
                          </span>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB: AUDIO & DUBBING SHORTCUTS */}
          {activeTab === 'audio' && (
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
              <div className="px-3.5 py-2.5 border-b border-cc-border flex items-center justify-between">
                <h2 className="text-[13px] font-semibold text-cc-text">
                  {lang === 'tr' ? 'Ses & Dublaj' : 'Audio & Dubbing'}
                </h2>
                <span className="text-[10px] font-mono tabular-nums text-cc-muted">
                  {speakers.length} {lang === 'tr' ? 'konuşmacı' : 'speakers'}
                </span>
              </div>

              <div className="flex-1 overflow-y-auto p-3 space-y-3">
                {/* Dubbing / TTS Quick Entry */}
                <div className="p-3 rounded-xl border border-cc-border bg-cc-subtle space-y-2">
                  <div className="flex items-center gap-2">
                    <Mic className="w-4 h-4 text-cc-accent-ink" />
                    <span className="text-xs font-semibold text-cc-text">
                      {lang === 'tr' ? 'AI Seslendirme & Ses Klonlama' : 'AI Dubbing & Voice Cloning'}
                    </span>
                  </div>
                  <p className="text-[11px] text-cc-secondary leading-relaxed">
                    {lang === 'tr'
                      ? 'ClipCut yerel Türkçe TTS, Edge, Gemini, VoxCPM2 klonlama ve konuşmacı bazlı dublaj.'
                      : 'ClipCut local Turkish TTS, Edge, Gemini, VoxCPM2 voice cloning and speaker-level dubbing.'}
                  </p>
                  <button
                    type="button"
                    onClick={() => onOpenInspectorTab('voiceover')}
                    className="w-full py-2 px-3 rounded-lg bg-cc-cta hover:bg-cc-cta-hover text-cc-cta-text text-xs font-semibold transition-colors"
                  >
                    {lang === 'tr' ? 'Dublaj Panelini Aç' : 'Open Dubbing Panel'}
                  </button>
                </div>

                {audioPolishNode && (
                  <div className="pb-3 border-b border-cc-border">{audioPolishNode}</div>
                )}

                {/* Quick Audio Editing Actions */}
                <div className="space-y-1.5">
                  <p className="text-[11px] font-medium text-cc-muted">
                    {lang === 'tr' ? 'Hızlı Ses İşlemleri' : 'Quick Audio Actions'}
                  </p>
                  <div className="grid grid-cols-1 gap-1.5">
                    <button
                      type="button"
                      onClick={onJumpCutSilences}
                      className="flex items-center gap-2 px-2.5 py-2 rounded-lg border border-cc-border bg-cc-surface hover:bg-cc-subtle text-xs text-cc-text transition-colors"
                    >
                      <Scissors className="w-3.5 h-3.5 text-cc-accent-ink" />
                      {lang === 'tr' ? 'Sessizlikleri Kes (Jump Cut)' : 'Cut Silences (Jump Cut)'}
                    </button>
                    <button
                      type="button"
                      onClick={onCutToBeat}
                      className="flex items-center gap-2 px-2.5 py-2 rounded-lg border border-cc-border bg-cc-surface hover:bg-cc-subtle text-xs text-cc-text transition-colors"
                    >
                      <AudioWaveform className="w-3.5 h-3.5 text-cc-accent-ink" />
                      {lang === 'tr' ? 'Ritme Göre Kes' : 'Cut to Beat'}
                    </button>
                    <button
                      type="button"
                      onClick={onAutoBalanceAudio}
                      className="flex items-center gap-2 px-2.5 py-2 rounded-lg border border-cc-border bg-cc-surface hover:bg-cc-subtle text-xs text-cc-text transition-colors"
                    >
                      <Volume2 className="w-3.5 h-3.5 text-cc-accent-ink" />
                      {lang === 'tr' ? 'Sesleri Otomatik Dengele' : 'Auto Balance Audio'}
                    </button>
                    <button
                      type="button"
                      onClick={onDetachAudio}
                      className="flex items-center gap-2 px-2.5 py-2 rounded-lg border border-cc-border bg-cc-surface hover:bg-cc-subtle text-xs text-cc-text transition-colors"
                    >
                      <Sliders className="w-3.5 h-3.5 text-cc-muted" />
                      {lang === 'tr' ? 'Sesi Klipten Ayır' : 'Detach Audio from Clip'}
                    </button>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => onOpenInspectorTab('audio')}
                  className="w-full py-2 px-3 rounded-lg border border-cc-border bg-cc-subtle hover:bg-cc-hover text-xs font-medium text-cc-text transition-colors"
                >
                  {lang === 'tr' ? 'Kanal Mikseri & LUFS Ayarları' : 'Track Mixer & LUFS Settings'}
                </button>

                {/* Imported Audio Assets */}
                {audioAssets.length > 0 && (
                  <div className="pt-2 border-t border-cc-border space-y-1.5">
                    <p className="text-[11px] font-medium text-cc-muted">
                      {lang === 'tr' ? 'Ses Dosyaları' : 'Audio Files'}
                    </p>
                    {audioAssets.map((a) => (
                      <div
                        key={a.id}
                        draggable
                        onDragStart={(e) => {
                          e.dataTransfer.setData('application/x-clipcut-asset', a.id);
                          e.dataTransfer.setData('text/plain', `clipcut-asset:${a.id}`);
                          e.dataTransfer.effectAllowed = 'copy';
                        }}
                        title={
                          lang === 'tr'
                            ? `${a.name} — Zaman çizelgesine sürükleyin`
                            : `${a.name} — Drag onto timeline`
                        }
                        className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border border-cc-border bg-cc-surface hover:border-cc-accent transition-colors cursor-grab active:cursor-grabbing"
                      >
                        <span className="text-[11px] text-cc-text truncate">{a.name}</span>
                        <button
                          type="button"
                          onClick={() => onAddAssetToTimeline(a)}
                          className="p-1 rounded bg-cc-accent-soft text-cc-accent-ink hover:bg-cc-accent hover:text-[#051316] transition-colors shrink-0"
                        >
                          <Plus className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB: CAPTIONS & SUBTITLE PRESETS */}
          {activeTab === 'captions' && (
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
              <div className="px-3.5 py-2.5 border-b border-cc-border flex items-center justify-between">
                <h2 className="text-[13px] font-semibold text-cc-text">
                  {lang === 'tr' ? 'Altyazı Stilleri' : 'Caption Styles'}
                </h2>
                <span className="text-[10px] font-mono tabular-nums text-cc-muted">
                  T1: {captionsCount} · T2: {translatedCount}
                </span>
              </div>

              <div className="flex-1 overflow-y-auto p-3 space-y-3.5">
                {/* Subtitle Channel Mode */}
                <div className="space-y-1.5">
                  <p className="text-[11px] font-medium text-cc-muted">
                    {lang === 'tr' ? 'Görüntüleme Kanalı' : 'Subtitle Display'}
                  </p>
                  <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-cc-subtle border border-cc-border">
                    {(
                      [
                        { id: 'original', label: 'T1' },
                        { id: 'dual', label: 'T1 + T2' },
                        { id: 'translation', label: 'T2' },
                      ] as { id: CaptionDisplayMode; label: string }[]
                    ).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => onUpdateCaptionStyle({ displayMode: m.id })}
                        className={`py-1.5 text-[11px] font-semibold rounded-md transition-colors ${
                          displayMode === m.id
                            ? 'bg-cc-surface text-cc-text shadow-xs'
                            : 'text-cc-muted hover:text-cc-text'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Subtitle Position (X / Y + Quick Presets + Direct Stage Drag Hint) */}
                <div className="p-2.5 rounded-lg bg-cc-subtle/70 border border-cc-border space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[11px] font-semibold text-cc-text">
                      {lang === 'tr' ? 'Altyazı Konumu' : 'Caption Position'}
                    </p>
                    <button
                      type="button"
                      onClick={() => onUpdateCaptionStyle({ positionX: 50, positionY: 80 })}
                      className="text-[10px] font-medium text-cc-accent-ink hover:underline"
                    >
                      {lang === 'tr' ? 'Sıfırla' : 'Reset'}
                    </button>
                  </div>

                  <div className="grid grid-cols-3 gap-1">
                    {(
                      [
                        { id: 'top', tr: 'Üst', en: 'Top', y: 16 },
                        { id: 'middle', tr: 'Orta', en: 'Middle', y: 50 },
                        { id: 'bottom', tr: 'Alt', en: 'Bottom', y: 82 },
                      ] as const
                    ).map((preset) => {
                      const active = Math.abs(captionStyle.positionY - preset.y) <= 4;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => onUpdateCaptionStyle({ positionY: preset.y })}
                          className={`py-1 text-[10px] font-semibold rounded border transition-colors ${
                            active
                              ? 'bg-cc-surface border-cc-accent text-cc-text'
                              : 'bg-cc-surface/60 border-cc-border text-cc-muted hover:text-cc-text'
                          }`}
                        >
                          {lang === 'tr' ? preset.tr : preset.en}
                        </button>
                      );
                    })}
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[10px] text-cc-muted">
                      <span>{lang === 'tr' ? 'Dikey Konum (Y)' : 'Vertical (Y)'}</span>
                      <span className="font-mono tabular-nums text-cc-text">
                        {Math.round(captionStyle.positionY)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={5}
                      max={95}
                      step={1}
                      value={Math.round(captionStyle.positionY)}
                      onChange={(e) =>
                        onUpdateCaptionStyle({ positionY: Number(e.target.value) })
                      }
                      className="w-full accent-[#E5A93C] cursor-pointer"
                    />
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[10px] text-cc-muted">
                      <span>{lang === 'tr' ? 'Yatay Konum (X)' : 'Horizontal (X)'}</span>
                      <span className="font-mono tabular-nums text-cc-text">
                        {Math.round(captionStyle.positionX ?? 50)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={5}
                      max={95}
                      step={1}
                      value={Math.round(captionStyle.positionX ?? 50)}
                      onChange={(e) =>
                        onUpdateCaptionStyle({ positionX: Number(e.target.value) })
                      }
                      className="w-full accent-[#E5A93C] cursor-pointer"
                    />
                  </div>

                  <p className="text-[10px] text-cc-muted leading-snug">
                    {lang === 'tr'
                      ? 'İpucu: Önizleme ekranında altyazıyı doğrudan tutup sürükleyebilirsiniz.'
                      : 'Tip: You can also drag captions directly on the video preview.'}
                  </p>
                </div>

                {/* Preset Theme Cards */}
                <div className="space-y-1.5">
                  <p className="text-[11px] font-medium text-cc-muted">
                    {lang === 'tr' ? 'Hazır Kinetik Temalar' : 'Kinetic Themes'}
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    {HARFIYEN_CAPTION_THEMES.map((theme) => {
                      const active = captionStyle.presetId === theme.id;
                      return (
                        <button
                          key={theme.id}
                          type="button"
                          onClick={() => onUpdateCaptionStyle(theme.patch)}
                          className={`cc-hover-lift rounded-lg border overflow-hidden text-left ${
                            active
                              ? 'border-cc-accent ring-1 ring-cc-accent'
                              : 'border-cc-border hover:border-cc-strong'
                          }`}
                        >
                          <div
                            style={{ backgroundColor: theme.previewBg }}
                            className="h-12 px-2 flex items-center justify-center"
                          >
                            <span
                              style={{ color: theme.previewText }}
                              className="text-xs font-extrabold tracking-tight"
                            >
                              Clip<span style={{ color: theme.previewAccent }}>Cut</span>
                            </span>
                          </div>
                          <div className="px-2 py-1.5 bg-cc-surface">
                            <p className="text-[10px] font-medium text-cc-text truncate">
                              {lang === 'tr' ? theme.labelTr : theme.labelEn}
                            </p>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Direct Jump to Live Segment & Translation Editor */}
                <button
                  type="button"
                  onClick={() => onOpenInspectorTab('text')}
                  className="w-full py-2 px-3 rounded-lg bg-cc-cta hover:bg-cc-cta-hover text-cc-cta-text text-xs font-semibold transition-colors"
                >
                  {lang === 'tr'
                    ? 'Canlı Çeviri & Metin Editörünü Aç'
                    : 'Open Live Translation & Text Editor'}
                </button>
              </div>
            </div>
          )}

          {/* TAB: EFFECTS & COLOR LUTS (Visual Animated Preview Cards) */}
          {activeTab === 'effects' && (
            <EffectsTransitionsDrawer
              mode="effects"
              lang={lang}
              selectedClip={selectedClip}
              previewThumbUrl={previewThumbUrl}
              onApplyVideoEffect={onApplyVideoEffect}
              onUpdateEffectIntensity={onUpdateEffectIntensity}
              onApplyLutPreset={onApplyLutPreset}
              onApplyVisualFilterPreset={onApplyVisualFilterPreset}
              onApplyTransition={onApplyTransition}
              onApplyTransitionToAllV1={onApplyTransitionToAllV1}
              onUpdateTransitionDuration={onUpdateTransitionDuration}
              onOpenInspectorTab={onOpenInspectorTab}
            />
          )}

          {/* TAB: TRANSITIONS (Visual Animated Scene-A -> Scene-B Preview Cards + Drag & Drop) */}
          {activeTab === 'transitions' && (
            <EffectsTransitionsDrawer
              mode="transitions"
              lang={lang}
              selectedClip={selectedClip}
              previewThumbUrl={previewThumbUrl}
              onApplyVideoEffect={onApplyVideoEffect}
              onUpdateEffectIntensity={onUpdateEffectIntensity}
              onApplyLutPreset={onApplyLutPreset}
              onApplyVisualFilterPreset={onApplyVisualFilterPreset}
              onApplyTransition={onApplyTransition}
              onApplyTransitionToAllV1={onApplyTransitionToAllV1}
              onUpdateTransitionDuration={onUpdateTransitionDuration}
              onOpenInspectorTab={onOpenInspectorTab}
            />
          )}
        </aside>

      {/* CapCut-Style Edge Collapse Handle (< / >) */}
      <button
        type="button"
        onClick={onToggleDrawer}
        title={
          drawerOpen
            ? lang === 'tr'
              ? 'Sol paneli daralt'
              : 'Collapse left panel'
            : lang === 'tr'
              ? 'Sol paneli aç'
              : 'Expand left panel'
        }
        className="absolute -right-3.5 top-1/2 -translate-y-1/2 w-3.5 h-10 rounded-r-md bg-cc-surface border border-l-0 border-cc-border hover:border-cc-accent text-cc-muted hover:text-cc-text flex items-center justify-center shadow-xs transition-colors z-30"
      >
        {drawerOpen ? <ChevronLeft className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
      </button>
    </div>
  );
};
