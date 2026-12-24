import React, { useState } from 'react';
import { subscribeMagicProgress } from '../app/magicProgressBus';
import {
  AudioWaveform,
  Bookmark,
  Check,
  Clapperboard,
  Eye,
  Film,
  Flame,
  LayoutTemplate,
  Loader2,
  Play,
  Scissors,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Star,
  Trophy,
  Wand2,
  X,
} from 'lucide-react';
import {
  AiProviderId,
  AiProviderStatus,
  AutoEditPlan,
  EditPacing,
  Language,
  MatchBroadcastOptions,
  MediaAsset,
  OllamaModelInfo,
  TrailerTemplateId,
  VerticalLayoutPreset,
  VideoSceneAnalysis,
  ViralClipCandidate,
  ViralMixMode,
} from '../types/studio';
import { TRAILER_TEMPLATES } from '../engine/trailerTemplateEngine';
import { OllamaModelPicker } from './OllamaModelPicker';
import { t } from '../i18n/translations';
import type { FeedbackSummary } from '../engine/viralFeedback';

export interface DirectorGenerateParams {
  templateId: TrailerTemplateId;
  prompt: string;
  targetDurationSec: number;
  pacing: EditPacing;
  includeTitleCards: boolean;
  matchOptions?: MatchBroadcastOptions;
}

interface TrailerStudioModalProps {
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
  sceneAnalyses: VideoSceneAnalysis[];
  isAnalyzingVideo: boolean;
  onAnalyzeVideo: (mode: 'general' | 'match_highlights') => void;
  onGenerateChaptersFromScenes?: () => Promise<void> | void;
  generatedPlan: AutoEditPlan | null;
  isGeneratingPlan: boolean;
  directorError: string | null;
  onGeneratePlan: (params: DirectorGenerateParams, useLocalOnly: boolean) => void;
  onApplyPlan: (plan: AutoEditPlan) => void;
  assets: MediaAsset[];
  viralCandidates: ViralClipCandidate[];
  isScanningViral: boolean;
  viralScanProgress: number;
  viralScanStage: string;
  viralError: string | null;
  viralRatingsCount: number;
  viralFeedback?: FeedbackSummary;
  onImportViralPerformance?: (file: File) => void;
  onExportViralFeedbackTemplate?: () => void;
  onClearViralFeedback?: () => void;
  onScanViralClips: (opts: {
    mixMode: ViralMixMode;
    minDurationSec: number;
    maxDurationSec: number;
    maxClips: number;
    defaultLayout: VerticalLayoutPreset;
    useAiScoring: boolean;
  }) => void;
  onRateViralClip: (clipId: string, rating: number) => void;
  onUpdateViralHook: (clipId: string, hookHeadline: string) => void;
  onApplyViralClip: (
    clip: ViralClipCandidate,
    opts: {
      layout: VerticalLayoutPreset;
      includeHookCard: boolean;
      showSafeZones: boolean;
      autoFaceTrack: boolean;
    }
  ) => void;
  onBuildViralReel: (
    selectedClips: ViralClipCandidate[],
    opts: {
      layout: VerticalLayoutPreset;
      includeHookCard: boolean;
      showSafeZones: boolean;
      autoFaceTrack: boolean;
      targetTotalSec: number;
      hookFirst: boolean;
    }
  ) => void;
  onPreviewSeek: (sec: number) => void;
}

const TEMPLATE_QUICK_PROMPTS: Record<TrailerTemplateId, { tr: string; en: string }> = {
  trailer: {
    tr: 'Gerilimi yavaşça yükselten, son bölümde hızlanan kesimler ve büyük final başlık kartıyla sinema fragmanı oluştur.',
    en: 'Build a theatrical 3-act movie trailer with atmospheric opening, rising stakes, rapid climax cuts, and dramatic end title.',
  },
  teaser: {
    tr: 'Karanlık noir atmosferli, gizemli siyah başlık kartları ve sürpriz son vuruşlu 15 saniyelik teaser kurgula.',
    en: 'Craft a moody noir 15-second teaser with cryptic black title cards and a sudden punchy stinger reveal.',
  },
  movie_summary: {
    tr: 'Filmin veya dizinin giriş, gelişme, kırılma ve final sahnelerini kronolojik sırayla birleştirerek 90 saniyelik akıcı hikaye özeti oluştur.',
    en: 'Assemble a 90-second chronological 4-act movie/series story summary covering setup, rising action, turning point, climax, and finale.',
  },
  video_summary: {
    tr: 'Uzun videonun en vurucu konuşma ve aksiyon anlarını kronolojik sırayla keserek 60 saniyelik net özet (recap) videosu çıkar.',
    en: 'Distill this long video into a crisp 60-second chronological recap focusing on the highest-impact dialogue and moments.',
  },
  match_highlights: {
    tr: 'Başlama düdüğü, tüm goller, penaltı/VAR, kırmızı kart ve kritik kurtarışları kronolojik kurgula; pozisyon tekrarlarını spiker konuşurken V2 L-Cut olarak yerleştir, skorboard ve devre/maç sonu anonslarını koru.',
    en: 'Assemble chronological broadcast match highlights with kick-off, all goals, penalties/VAR, red cards, big saves, V2 muted L-cut replays under live commentary, scorebug tracking, and HT/FT announcements.',
  },
  reels: {
    tr: 'İlk 1.2 saniyede kanca atan, dikey 9:16 tam dolu kadraj ve büyük sarı vurgulu viral Shorts / Reels kurgusu yap.',
    en: 'Create a high-retention 9:16 vertical Shorts/Reels cut with a 1.2s visual hook and bold kinetic yellow captions.',
  },
  music_montage: {
    tr: 'Müzik ritmine oturan hızlı kesimler, speed ramp hızlanmaları ve Teal & Orange sinematik tonlu klip montajı yap.',
    en: 'Cut a rhythmic beat-synced music montage with speed ramps and vivid Teal & Orange color grading.',
  },
  documentary: {
    tr: 'Sakin, hikaye odaklı, yumuşak çapraz geçişli ve -16 LUFS dengeli belgesel / röportaj kurgusu hazırla.',
    en: 'Assemble a calm, story-led documentary cut with smooth cross-dissolves and broadcast -16 LUFS loudness.',
  },
  product_promo: {
    tr: 'Temiz Rec.709 renkli, net özellik başlık kartlı ve güçlü final CTA ekranlı ürün lansmanı kurgusu oluştur.',
    en: 'Build a crisp Rec.709 commercial product launch cut with feature callout title cards and strong closing CTA.',
  },
};

const VERTICAL_LAYOUT_CHOICES: Array<{
  id: VerticalLayoutPreset;
  tr: string;
  en: string;
  descTr: string;
  descEn: string;
}> = [
  {
    id: 'auto_speaker',
    tr: 'Aktif Konuşmacı',
    en: 'Active Speaker',
    descTr: '9:16 tam dolu + yüz/konuşan kadraj takibi',
    descEn: 'Full 9:16 crop + active face/speaker follow',
  },
  {
    id: 'blurred_fill',
    tr: 'Bulanık Dolgu',
    en: 'Blurred Fill',
    descTr: 'Ortada tam 16:9 görüntü, arkada bulanık dolgu',
    descEn: 'Full 16:9 center over soft blurred backdrop',
  },
  {
    id: 'split_top_face',
    tr: 'Üst Yüz / Alt İçerik',
    en: 'Top Face / Content',
    descTr: 'Üstte yakın plan tepki, altta geniş sahne',
    descEn: 'Close-up reaction top, wide action bottom',
  },
  {
    id: 'split_bottom_face',
    tr: 'Üst İçerik / Alt Yüz',
    en: 'Content / Bottom Face',
    descTr: 'Üstte ana aksiyon/maç, altta yüz/tepki',
    descEn: 'Main action top, close-up face bottom',
  },
  {
    id: 'pip_circle',
    tr: 'Yuvarlak PiP',
    en: 'Circle PiP',
    descTr: 'Ana sahne + sağ altta yuvarlak tepki kamerası',
    descEn: 'Main frame + circular corner facecam PiP',
  },
];

function formatMmSs(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

export const TrailerStudioModal: React.FC<TrailerStudioModalProps> = ({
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
  sceneAnalyses,
  isAnalyzingVideo,
  onAnalyzeVideo,
  onGenerateChaptersFromScenes,
  generatedPlan,
  isGeneratingPlan,
  directorError,
  onGeneratePlan,
  onApplyPlan,
  assets,
  viralCandidates,
  isScanningViral,
  viralScanProgress,
  viralScanStage,
  viralError,
  viralRatingsCount,
  viralFeedback,
  onImportViralPerformance,
  onExportViralFeedbackTemplate,
  onClearViralFeedback,
  onScanViralClips,
  onRateViralClip,
  onUpdateViralHook,
  onApplyViralClip,
  onBuildViralReel,
  onPreviewSeek,
}) => {
  const [studioTab, setStudioTab] = useState<'director' | 'viral'>('director');

  // Tab 1: AI Director state
  const [templateId, setTemplateId] = useState<TrailerTemplateId>('trailer');
  const [targetDurationSec, setTargetDurationSec] = useState<number>(30);
  const [pacing, setPacing] = useState<EditPacing>('balanced');
  const [includeTitleCards, setIncludeTitleCards] = useState<boolean>(true);
  const [prompt, setPrompt] = useState<string>('');
  const [homeTeam, setHomeTeam] = useState<string>('');
  const [awayTeam, setAwayTeam] = useState<string>('');
  const [enableReplayLcut, setEnableReplayLcut] = useState<boolean>(true);
  const [trackScoreboard, setTrackScoreboard] = useState<boolean>(true);
  const [keepAnnouncements, setKeepAnnouncements] = useState<boolean>(true);

  // Tab 2: Viral 9:16 Clipper state
  const [mixMode, setMixMode] = useState<ViralMixMode>('balanced');
  const [viralDurationPreset, setViralDurationPreset] = useState<'short' | 'medium' | 'long'>('medium');
  const [viralMaxClips, setViralMaxClips] = useState<number>(5);
  const [verticalLayout, setVerticalLayout] = useState<VerticalLayoutPreset>('auto_speaker');
  const [includeHookCard, setIncludeHookCard] = useState<boolean>(false);
  const [autoFaceTrack, setAutoFaceTrack] = useState<boolean>(true);
  const [showSafeZones, setShowSafeZones] = useState<boolean>(false);
  const [reelTargetSec, setReelTargetSec] = useState<number>(45);
  const [reelHookFirst, setReelHookFirst] = useState<boolean>(true);
  const [selectedViralIds, setSelectedViralIds] = useState<string[]>([]);

  const [planStage, setPlanStage] = useState<string>('');
  React.useEffect(() => {
    if (!isGeneratingPlan) return setPlanStage('');
    return subscribeMagicProgress(setPlanStage);
  }, [isGeneratingPlan]);

  React.useEffect(() => {
    if (viralCandidates.length > 0) {
      setSelectedViralIds(viralCandidates.slice(0, Math.min(4, viralCandidates.length)).map((c) => c.id));
    } else {
      setSelectedViralIds([]);
    }
  }, [viralCandidates]);

  const toggleViralSelected = (id: string) => {
    setSelectedViralIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const selectedViralClips = viralCandidates.filter((c) => selectedViralIds.includes(c.id));

  if (!isOpen) return null;

  const isMatchMode = templateId === 'match_highlights';
  const visualAssets = assets.filter((a) => a.type === 'video' || a.type === 'image');

  const handleSelectTemplate = (id: TrailerTemplateId) => {
    setTemplateId(id);
    const spec = TRAILER_TEMPLATES.find((item) => item.id === id);
    if (spec) {
      setTargetDurationSec(spec.defaultDurationSec);
      setPacing(spec.defaultPacing);
    }
  };

  const providersToShow: Array<{ id: AiProviderId; short: string; ready: boolean }> =
    aiProviders.length > 0
      ? aiProviders.map((p) => ({
          id: p.id,
          short:
            p.id === 'gemini'
              ? 'Gemini'
              : p.id === 'openai'
                ? 'OpenAI'
                : p.id === 'claude'
                  ? 'Claude'
                  : 'Ollama',
          ready: p.id === 'ollama' ? ollamaReachable : p.configured,
        }))
      : [
          { id: 'gemini', short: 'Gemini', ready: true },
          { id: 'openai', short: 'OpenAI', ready: false },
          { id: 'claude', short: 'Claude', ready: false },
          { id: 'ollama', short: 'Ollama', ready: ollamaReachable },
        ];

  const totalPlanDuration = generatedPlan && Array.isArray(generatedPlan.shots)
    ? generatedPlan.shots.reduce(
        (sum, s) => sum + (Number.isFinite(Number(s?.durationSec)) ? Number(s.durationSec) : 0),
        0
      )
    : 0;

  const durationChoices = isMatchMode
    ? [
        { sec: 60, label: '60s' },
        { sec: 150, label: '2.5dk' },
        { sec: 240, label: '4dk' },
        { sec: 480, label: '8dk' },
      ]
    : [
        { sec: 15, label: '15s' },
        { sec: 20, label: '20s' },
        { sec: 30, label: '30s' },
        { sec: 45, label: '45s' },
        { sec: 60, label: '60s' },
      ];

  const buildParams = (): DirectorGenerateParams => ({
    templateId,
    prompt:
      prompt.trim() ||
      (lang === 'tr' ? TEMPLATE_QUICK_PROMPTS[templateId].tr : TEMPLATE_QUICK_PROMPTS[templateId].en),
    targetDurationSec,
    pacing,
    includeTitleCards,
    matchOptions: isMatchMode
      ? {
          homeTeam: homeTeam.trim(),
          awayTeam: awayTeam.trim(),
          enableReplayLcut,
          trackScoreboard,
          keepAnnouncements,
        }
      : undefined,
  });

  const viralDurRange =
    viralDurationPreset === 'short'
      ? { min: 15, max: 40 }
      : viralDurationPreset === 'long'
        ? { min: 45, max: 80 }
        : { min: 25, max: 58 };

  const getScoreBadgeClass = (score: number) => {
    if (score >= 82) return 'bg-emerald-50 dark:bg-emerald-950/50 border-[#2FB37E] text-emerald-700 dark:text-emerald-300';
    if (score >= 65) return 'bg-amber-50 dark:bg-amber-950/50 border-[#E5A93C] text-[#FDE047]';
    return 'bg-cc-subtle border-[#3F3F46] text-cc-secondary';
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-[2px] flex items-center justify-center p-4">
      <div className="w-full max-w-4xl max-h-[92vh] bg-cc-surface border border-cc-border rounded-lg overflow-hidden shadow-2xl flex flex-col">
        {/* Header */}
        <div className="px-5 py-3 border-b border-cc-border flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 flex-wrap">
            <div className="flex items-center gap-2">
              <Clapperboard className="w-4 h-4 text-amber-600 dark:text-amber-400" />
              <h2 className="text-sm font-semibold text-cc-text">{t(lang, 'directorTitle')}</h2>
            </div>

            {/* 2-Tab Mode Switcher */}
            <div className="flex items-center bg-cc-subtle border border-cc-border rounded p-0.5">
              <button
                type="button"
                onClick={() => setStudioTab('director')}
                className={`flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                  studioTab === 'director'
                    ? 'bg-cc-hover text-cc-text'
                    : 'text-cc-muted hover:text-cc-text'
                }`}
              >
                <Film className="w-3 h-3 text-amber-600 dark:text-amber-400" />
                {lang === 'tr' ? 'Fragman & Kalıp Kurgu' : 'Trailer & Templates'}
              </button>
              <button
                type="button"
                onClick={() => setStudioTab('viral')}
                className={`flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                  studioTab === 'viral'
                    ? 'bg-cc-hover text-cc-text'
                    : 'text-cc-muted hover:text-cc-text'
                }`}
              >
                <Flame className="w-3 h-3 text-[#F97316]" />
                {lang === 'tr' ? 'Viral 9:16 Klip Çıkarıcı' : 'Viral 9:16 Clipper'}
                {viralCandidates.length > 0 && (
                  <span className="ml-0.5 text-[10px] font-mono text-amber-600 dark:text-amber-400">
                    ({viralCandidates.length})
                  </span>
                )}
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex items-center bg-cc-subtle border border-cc-border rounded p-0.5">
              {providersToShow.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => onSelectProvider(p.id)}
                  className={`px-2 py-0.5 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                    activeProvider === p.id
                      ? 'bg-cc-hover text-cc-text'
                      : 'text-cc-muted hover:text-cc-text'
                  }`}
                >
                  {p.short}
                  {!p.ready && (
                    <span className="ml-1 text-[9px] text-cc-muted">
                      {p.id === 'ollama' ? '·off' : '·env'}
                    </span>
                  )}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={onClose}
              className="p-1 text-cc-muted hover:text-cc-text rounded transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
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

          {studioTab === 'director' ? (
            <>
              {/* SECTION 1: MULTIMODAL VIDEO UNDERSTANDING */}
              <div className="bg-cc-surface border border-cc-border rounded-md p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="space-y-0.5">
                    <p className="text-xs font-semibold text-cc-text flex items-center gap-1.5">
                      <Eye className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                      {isMatchMode
                        ? lang === 'tr'
                          ? '1. Maç Görüntüsünü ve Skorboardu Analiz Et (Kare + Spiker)'
                          : '1. Analyze Match Footage & Scoreboard (Vision + Commentary)'
                        : lang === 'tr'
                          ? '1. Videoyu Anla (Görsel Kare Analizi + Ses Transkripti)'
                          : '1. Understand Footage (Keyframe Vision + Transcript)'}
                    </p>
                    <p className="text-[11px] text-cc-muted">
                      {isMatchMode
                        ? lang === 'tr'
                          ? 'Skorboard dakikası, gol/penaltı/VAR pozisyonları, tekrar açıları ve başlangıç/devre/bitiş anonslarını tespit eder.'
                          : 'Reads scoreboard clock/score, goals, penalties, VAR, replay angles, and kickoff/HT/FT announcements.'
                        : lang === 'tr'
                          ? 'AI ajanı kliplerden zaman damgalı kareler çıkarır, sahne ruh halini, enerjisini ve doruk anını analiz eder.'
                          : 'Samples timestamped keyframes and combines audio transcript to understand scene mood, energy, and peak moments.'}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {sceneAnalyses.length > 0 && onGenerateChaptersFromScenes && (
                      <button
                        type="button"
                        onClick={() => void onGenerateChaptersFromScenes()}
                        className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium bg-sky-50 dark:bg-sky-950/50 hover:bg-sky-100 dark:hover:bg-sky-950/70 border border-[#38BDF8]/50 text-sky-700 dark:text-sky-300 rounded-md transition-colors whitespace-nowrap"
                      >
                        <Bookmark className="w-3.5 h-3.5 text-[#38BDF8]" />
                        {lang === 'tr' ? 'Bölüm İşaretçileri' : 'Generate Chapters'}
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={isAnalyzingVideo}
                      onClick={() => onAnalyzeVideo(isMatchMode ? 'match_highlights' : 'general')}
                      className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-cc-hover hover:bg-cc-hover disabled:opacity-40 border border-cc-strong text-cc-text rounded-md transition-colors whitespace-nowrap"
                    >
                      {isAnalyzingVideo ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-600 dark:text-amber-400" />
                      ) : (
                        <Eye className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                      )}
                      {isAnalyzingVideo
                        ? lang === 'tr'
                          ? 'Kareler Analiz Ediliyor...'
                          : 'Analyzing Frames...'
                        : lang === 'tr'
                          ? 'Videoyu Analiz Et'
                          : 'Analyze Footage'}
                    </button>
                  </div>
                </div>

                {sceneAnalyses.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    {sceneAnalyses.map((sc) => (
                      <div
                        key={sc.assetId}
                        className="bg-cc-surface border border-cc-border rounded p-2.5 flex gap-2.5 items-start"
                      >
                        {sc.thumbnailDataUrl ? (
                          <img
                            src={sc.thumbnailDataUrl}
                            alt={sc.assetName}
                            referrerPolicy="no-referrer"
                            className="w-16 h-10 object-cover rounded border border-cc-border shrink-0"
                          />
                        ) : (
                          <div className="w-16 h-10 bg-cc-canvas rounded border border-cc-border flex items-center justify-center shrink-0">
                            <Film className="w-4 h-4 text-cc-muted" />
                          </div>
                        )}
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <p className="text-[11px] font-medium text-cc-text truncate">
                            {sc.assetName}
                          </p>
                          <p className="text-[10px] font-mono text-amber-600 dark:text-amber-400 tabular-nums">
                            {sc.mood} · {sc.energy} · @{formatMmSs(sc.highlightTimeSec)}
                          </p>
                          <p className="text-[10px] text-cc-muted line-clamp-2 leading-snug">
                            {sc.summary}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* SECTION 2: KURGU KALIPLARI (INCLUDING MATCH HIGHLIGHTS) */}
              <div className="space-y-3">
                <p className="text-xs font-semibold text-cc-text">
                  {lang === 'tr'
                    ? '2. Kurgu Kalıbı Seçin (Fragman, Teaser, Maç Özeti, Reels, Klip, Belgesel, Lansman)'
                    : '2. Choose Auto-Edit Template'}
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                  {TRAILER_TEMPLATES.map((tpl) => {
                    const active = templateId === tpl.id;
                    const isMatchCard = tpl.id === 'match_highlights';
                    return (
                      <button
                        key={tpl.id}
                        type="button"
                        onClick={() => handleSelectTemplate(tpl.id)}
                        className={`text-left p-3 rounded-md border transition-colors ${
                          active
                            ? isMatchCard
                              ? 'bg-emerald-50 dark:bg-emerald-950/50 border-[#2FB37E]'
                              : 'bg-cc-subtle border-[#E5A93C]'
                            : 'bg-cc-surface border-cc-border hover:border-cc-strong'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-cc-text flex items-center gap-1.5">
                            {isMatchCard && (
                              <Trophy className="w-3.5 h-3.5 text-[#2FB37E] shrink-0" />
                            )}
                            {lang === 'tr' ? tpl.nameTr : tpl.nameEn}
                          </span>
                          <span className="text-[10px] font-mono text-amber-600 dark:text-amber-400 shrink-0">
                            {tpl.defaultAspect}
                          </span>
                        </div>
                        <p className="mt-0.5 text-[10px] font-mono text-cc-muted">
                          {lang === 'tr' ? tpl.tagTr : tpl.tagEn}
                        </p>
                        <p className="mt-1.5 text-[11px] text-cc-muted leading-snug">
                          {lang === 'tr' ? tpl.descTr : tpl.descEn}
                        </p>
                      </button>
                    );
                  })}
                </div>

                {/* Match Highlights Broadcast Options Panel */}
                {isMatchMode && (
                  <div className="bg-emerald-50 dark:bg-emerald-950/50 border border-[#234836] rounded-md p-3.5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5">
                        <Trophy className="w-3.5 h-3.5" />
                        {lang === 'tr'
                          ? 'Yayın Standardı Maç Özeti Ayarları (beIN / UEFA)'
                          : 'Broadcast Match Highlights Options'}
                      </span>
                      <span className="text-[10px] font-mono text-cc-muted">
                        {lang === 'tr'
                          ? 'Standart: Sosyal 60s · Kısa 2.5dk · Standart 4dk · Geniş 8dk'
                          : 'Tiers: Social 60s · Short 2.5m · Standard 4m · Extended 8m'}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div className="grid grid-cols-2 gap-2">
                        <label className="space-y-1">
                          <span className="text-[10px] text-cc-muted">
                            {lang === 'tr' ? 'Ev Sahibi (Skorboard)' : 'Home Team'}
                          </span>
                          <input
                            value={homeTeam}
                            onChange={(e) => setHomeTeam(e.target.value.toUpperCase().slice(0, 5))}
                            placeholder={lang === 'tr' ? 'Skorboarddan' : 'From board'}
                            className="w-full bg-cc-canvas border border-cc-border rounded px-2 py-1 text-xs font-mono text-cc-text focus:outline-none focus:border-[#2FB37E]"
                          />
                        </label>
                        <label className="space-y-1">
                          <span className="text-[10px] text-cc-muted">
                            {lang === 'tr' ? 'Deplasman (Skorboard)' : 'Away Team'}
                          </span>
                          <input
                            value={awayTeam}
                            onChange={(e) => setAwayTeam(e.target.value.toUpperCase().slice(0, 5))}
                            placeholder={lang === 'tr' ? 'Skorboarddan' : 'From board'}
                            className="w-full bg-cc-canvas border border-cc-border rounded px-2 py-1 text-xs font-mono text-cc-text focus:outline-none focus:border-[#2FB37E]"
                          />
                        </label>
                      </div>

                      <div className="space-y-1.5 text-[11px] text-cc-secondary">
                        <label className="flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={enableReplayLcut}
                            onChange={(e) => setEnableReplayLcut(e.target.checked)}
                            className="accent-[#2FB37E]"
                          />
                          {lang === 'tr'
                            ? 'Tekrarları spiker konuşurken V2 L-Cut koy (süreyi uzatma)'
                            : 'Place slow-mo replays on V2 L-cut over commentary'}
                        </label>
                        <label className="flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={trackScoreboard}
                            onChange={(e) => setTrackScoreboard(e.target.checked)}
                            className="accent-[#2FB37E]"
                          />
                          {lang === 'tr'
                            ? 'Canlı Skorboard & Maç Dakikası Takibi'
                            : 'Live Scoreboard & Match Clock Overlay'}
                        </label>
                        <label className="flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={keepAnnouncements}
                            onChange={(e) => setKeepAnnouncements(e.target.checked)}
                            className="accent-[#2FB37E]"
                          />
                          {lang === 'tr'
                            ? 'Başlangıç, İlk Yarı ve Maç Sonu Anonslarını Koru'
                            : 'Preserve Kick-off, Half-Time & Full-Time Announcements'}
                        </label>
                      </div>
                    </div>
                  </div>
                )}

                {/* Duration, Pacing & Title Cards Options */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 bg-cc-surface border border-cc-border rounded-md p-3">
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-medium text-cc-secondary">
                      {lang === 'tr' ? 'Hedef Süre' : 'Target Duration'}
                    </p>
                    <div className={`grid gap-1 ${isMatchMode ? 'grid-cols-4' : 'grid-cols-5'}`}>
                      {durationChoices.map((d) => (
                        <button
                          key={d.sec}
                          type="button"
                          onClick={() => setTargetDurationSec(d.sec)}
                          className={`py-1 text-[11px] font-mono rounded border transition-colors ${
                            targetDurationSec === d.sec
                              ? 'bg-cc-hover border-[#E5A93C] text-cc-text'
                              : 'bg-cc-surface border-cc-border text-cc-muted hover:text-cc-text'
                          }`}
                        >
                          {d.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <p className="text-[11px] font-medium text-cc-secondary">
                      {lang === 'tr' ? 'Kurgu Temposu' : 'Edit Pacing'}
                    </p>
                    <div className="grid grid-cols-3 gap-1">
                      {(
                        [
                          { id: 'slow' as EditPacing, tr: 'Yavaş', en: 'Slow' },
                          { id: 'balanced' as EditPacing, tr: 'Dengeli', en: 'Balanced' },
                          { id: 'fast' as EditPacing, tr: 'Hızlı', en: 'Fast' },
                        ]
                      ).map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => setPacing(p.id)}
                          className={`py-1 text-[11px] font-medium rounded border transition-colors ${
                            pacing === p.id
                              ? 'bg-cc-hover border-[#E5A93C] text-cc-text'
                              : 'bg-cc-surface border-cc-border text-cc-muted hover:text-cc-text'
                          }`}
                        >
                          {lang === 'tr' ? p.tr : p.en}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex items-center">
                    <label className="flex items-center gap-2 text-xs text-cc-secondary cursor-pointer">
                      <input
                        type="checkbox"
                        checked={includeTitleCards}
                        onChange={(e) => setIncludeTitleCards(e.target.checked)}
                        className="accent-[#E5A93C]"
                      />
                      {lang === 'tr' ? 'Başlık / Skor Kartları (V2)' : 'Title / Score Cards (V2)'}
                    </label>
                  </div>
                </div>

                {/* Creative Brief Prompt */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-[11px] font-medium text-cc-secondary">
                      {lang === 'tr'
                        ? 'Yönetmen Notu / Otomatik Kurgu Promptu'
                        : 'Director Brief / Auto-Edit Prompt'}
                    </label>
                    <button
                      type="button"
                      onClick={() =>
                        setPrompt(
                          lang === 'tr'
                            ? TEMPLATE_QUICK_PROMPTS[templateId].tr
                            : TEMPLATE_QUICK_PROMPTS[templateId].en
                        )
                      }
                      className="text-[11px] text-amber-600 dark:text-amber-400 hover:text-[#F5C15C] transition-colors"
                    >
                      {lang === 'tr' ? 'Örnek Prompt Doldur' : 'Fill Sample Brief'}
                    </button>
                  </div>
                  <textarea
                    rows={2}
                    value={prompt}
                    onChange={(e) => setPrompt(e.target.value)}
                    placeholder={
                      isMatchMode
                        ? lang === 'tr'
                          ? 'Örn: Yalnızca transkript ve işaretçilerdeki gerçek gol ve kritik pozisyonları kronolojik kurgula...'
                          : 'e.g. Assemble only real goals and key chances grounded in the markers and commentary...'
                        : lang === 'tr'
                          ? 'Örn: Gece sahnesiyle gizemli açılış yap, röportajdan en çarpıcı anı öne çıkar, sonunda hızlı kesimlerle zirveye ulaş...'
                          : 'e.g. Open moody on the night footage, spotlight the key dialogue hook, escalate cuts to a grand finale...'
                    }
                    className="w-full bg-cc-canvas border border-cc-border focus:border-[#E5A93C] rounded-md p-2.5 text-xs text-cc-text placeholder:text-cc-muted focus:outline-none resize-none"
                  />
                </div>

                {/* Generate Buttons */}
                <div className="flex flex-wrap items-center justify-end gap-2">
                  {/* Without analysis a match summary could only invent goals and cards */}
                  {!isMatchMode && <button
                    type="button"
                    disabled={isGeneratingPlan}
                    onClick={() => onGeneratePlan(buildParams(), true)}
                    title={
                      lang === 'tr'
                        ? 'Hiçbir AI/Ollama çağrısı yapmadan kural tabanlı hızlı kurgu planı üretir'
                        : 'Builds a fast deterministic rule-based blueprint without calling any LLM'
                    }
                    className="px-3.5 py-2 text-xs font-medium bg-cc-subtle hover:bg-cc-hover disabled:opacity-40 border border-cc-border text-cc-secondary rounded-md transition-colors whitespace-nowrap"
                  >
                    {lang === 'tr' ? 'Kural Tabanlı Plan (AI’sız)' : 'Rule-Based Plan (No AI)'}
                  </button>}

                  <button
                    type="button"
                    disabled={isGeneratingPlan}
                    onClick={() => onGeneratePlan(buildParams(), false)}
                    className="flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-[#F4F4F5] hover:bg-white disabled:opacity-40 text-[#09090B] rounded-md transition-colors whitespace-nowrap"
                  >
                    {isGeneratingPlan ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Wand2 className="w-3.5 h-3.5" />
                    )}
                    {isGeneratingPlan
                      ? isMatchMode
                        ? lang === 'tr'
                          ? 'Maç analiz ediliyor...'
                          : 'Analysing the match...'
                        : lang === 'tr'
                        ? '6 Kare & Transkript İnceleniyor...'
                        : 'Inspecting Frames & Transcript...'
                      : activeProvider === 'ollama'
                        ? lang === 'tr'
                          ? `Sahne Planını Oluştur (Ollama · ${ollamaModel || 'Yerel'})`
                          : `Generate Blueprint (Ollama · ${ollamaModel || 'Local'})`
                        : lang === 'tr'
                          ? `Sahne Planını Oluştur (${activeProvider.toUpperCase()} AI)`
                          : `Generate Blueprint (${activeProvider.toUpperCase()} AI)`}
                  </button>
                </div>

                {isGeneratingPlan && planStage && (
                  <p className="text-right text-[11px] font-mono text-cc-muted">{planStage}</p>
                )}

                {directorError && (
                  <div className="text-xs text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/50 border border-[#5C242B] rounded px-3 py-2 leading-relaxed">
                    {directorError}
                  </div>
                )}
              </div>

              {/* SECTION 3: TWO-STEP SHOTLIST BLUEPRINT PREVIEW & ONE-CLICK APPLY */}
              {generatedPlan && (
                <div className="bg-cc-surface border border-[#E5A93C]/70 rounded-md p-4 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <Sparkles className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                        <h3 className="text-sm font-semibold text-cc-text">
                          {generatedPlan.title}
                        </h3>
                        <span className="text-[11px] font-mono tabular-nums text-amber-600 dark:text-amber-400">
                          {generatedPlan.shots.length} {lang === 'tr' ? 'sahne' : 'shots'} ·{' '}
                          {totalPlanDuration.toFixed(1)}s · {generatedPlan.aspectRatio} ·{' '}
                          {generatedPlan.targetLufs} LUFS
                        </span>
                      </div>

                      {/* Provenance & Grounding Evidence Row */}
                      {(generatedPlan.generatedBy || generatedPlan.evidenceSummary) && (
                        <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono">
                          {generatedPlan.generatedBy && (
                            <span
                              className={`px-1.5 py-0.5 rounded border ${
                                generatedPlan.isRuleBased
                                  ? 'bg-cc-subtle border-[#3F3F46] text-cc-muted'
                                  : 'bg-emerald-50 dark:bg-emerald-950/50 border-[#2FB37E]/60 text-emerald-700 dark:text-emerald-300'
                              }`}
                            >
                              {lang === 'tr' ? 'Kaynak: ' : 'Engine: '}
                              {generatedPlan.generatedBy}
                            </span>
                          )}
                          {generatedPlan.evidenceSummary && (
                            <span className="text-cc-muted">
                              {lang === 'tr'
                                ? `${generatedPlan.evidenceSummary.keyframes} kare · ${generatedPlan.evidenceSummary.markers} işaretçi · ${generatedPlan.evidenceSummary.transcriptLines} satır transkript`
                                : `${generatedPlan.evidenceSummary.keyframes} frames · ${generatedPlan.evidenceSummary.markers} markers · ${generatedPlan.evidenceSummary.transcriptLines} transcript lines`}
                            </span>
                          )}
                        </div>
                      )}

                      {generatedPlan.matchInfo && (
                        <div className="text-[11px] font-mono text-emerald-700 dark:text-emerald-300">
                          {generatedPlan.matchInfo.homeTeam} {generatedPlan.matchInfo.finalScore}{' '}
                          {generatedPlan.matchInfo.awayTeam} (İY:{' '}
                          {generatedPlan.matchInfo.halfTimeScore})
                        </div>
                      )}
                      <p className="text-xs text-cc-muted leading-relaxed">
                        {generatedPlan.summary}
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        onApplyPlan(generatedPlan);
                        onClose();
                      }}
                      className="flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-[#E5A93C] hover:bg-[#F5C15C] text-[#09090B] rounded-md transition-colors whitespace-nowrap shrink-0"
                    >
                      <Check className="w-3.5 h-3.5" />
                      {lang === 'tr'
                        ? 'Zaman Çizelgesine Uygula (Tek Tık)'
                        : 'Apply to Timeline (1 Click)'}
                    </button>
                  </div>

                  <div className="divide-y divide-cc-border border border-cc-border rounded bg-cc-surface max-h-56 overflow-y-auto">
                    {generatedPlan.shots.map((shot, idx) => {
                      const srcAsset =
                        visualAssets[shot.assetIndex] ?? visualAssets[0] ?? assets[0];
                      const srcTimeSec = srcAsset
                        ? Math.max(0, (shot.sourceOffsetRatio ?? 0) * (srcAsset.duration || 0))
                        : 0;
                      return (
                        <div
                          key={idx}
                          className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="text-[10px] font-mono text-cc-muted w-5 shrink-0 tabular-nums">
                              #{idx + 1}
                            </span>
                            <span className="text-[10px] font-mono text-cc-muted bg-cc-subtle px-1.5 py-0.5 rounded shrink-0 tabular-nums">
                              @{formatMmSs(srcTimeSec)}
                            </span>
                            {shot.matchMinute && (
                              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 shrink-0">
                                {shot.matchMinute}
                              </span>
                            )}
                            <span className="text-[11px] font-semibold text-amber-600 dark:text-amber-400 shrink-0">
                              {shot.actLabel}
                            </span>
                            {shot.scoreDisplay && (
                              <span className="text-[10px] font-mono text-cc-text bg-cc-hover px-1.5 py-0.5 rounded shrink-0">
                                {shot.scoreDisplay}
                              </span>
                            )}
                            {shot.replayOverlay && (
                              <span className="text-[10px] font-mono text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/50 px-1.5 py-0.5 rounded shrink-0">
                                V2 {shot.replayOverlay.label || 'TEKRAR'} L-CUT
                              </span>
                            )}
                            {shot.titleCard && !shot.replayOverlay && (
                              <span className="text-[11px] text-cc-text truncate">
                                “{shot.titleCard.headline}”
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-2 text-[10px] font-mono tabular-nums text-cc-muted shrink-0">
                            <span>{(Number.isFinite(Number(shot?.durationSec)) ? Number(shot.durationSec) : 0).toFixed(1)}s</span>
                            <span>·</span>
                            <span>{(Number.isFinite(Number(shot?.speed)) ? Number(shot.speed) : 1).toFixed(2)}×</span>
                            <span>·</span>
                            <span>{shot?.lut || 'none'}</span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </>
          ) : (
            /* ==================== TAB 2: VIRAL 9:16 CLIPPER ==================== */
            <div className="space-y-4">
              {/* Top Intro & Controls */}
              <div className="bg-cc-surface border border-cc-border rounded-md p-4 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-0.5">
                    <p className="text-xs font-semibold text-cc-text flex items-center gap-1.5">
                      <Flame className="w-3.5 h-3.5 text-[#F97316]" />
                      {lang === 'tr'
                        ? 'Otomatik Viral An Yakalama & 9:16 Dikey Klip Dönüşümü'
                        : 'Audio-First Viral Highlight Finder & 9:16 Vertical Converter'}
                    </p>
                    <p className="text-[11px] text-cc-muted">
                      {lang === 'tr'
                        ? 'Ses seviyesi sıçramaları (2 dk taban çizgisi), 2–4 kHz yükselen ses enerjisi, sessizlikten patlama kontrastı ve AI Viral Jüri ile TikTok/Reels/Shorts klipleri çıkarır.'
                        : 'Detects loudness spikes (2-min rolling baseline), 2-4 kHz raised-voice energy, quiet-to-loud spikes, and AI Viral Judge hook titles for TikTok/Reels/Shorts.'}
                    </p>
                  </div>
                  <div className="text-[10px] font-mono text-cc-muted bg-cc-surface border border-cc-border rounded px-2 py-1">
                    {viralRatingsCount >= 5
                      ? lang === 'tr'
                        ? `Yerel Öğrenme Aktif (${viralRatingsCount} oy)`
                        : `Preference Ranker Active (${viralRatingsCount} votes)`
                      : lang === 'tr'
                        ? `Tercih Öğrenimi: ${viralRatingsCount}/5 oy`
                        : `Preference Ranker: ${viralRatingsCount}/5 votes`}
                  </div>
                </div>

                {viralFeedback && onImportViralPerformance && (
                  <div className="rounded border border-cc-border bg-cc-surface px-3 py-2 space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-[11px] font-medium text-cc-secondary">
                        {lang === 'tr' ? 'Yayın sonrası performans öğrenimi' : 'Learning from published performance'}
                      </p>
                      <span className="text-[10px] font-mono text-cc-muted">
                        {viralFeedback.active
                          ? lang === 'tr'
                            ? `Aktif: ${viralFeedback.samples} sonuç (${viralFeedback.performanceSamples} izlenme verisi)`
                            : `Active: ${viralFeedback.samples} outcomes (${viralFeedback.performanceSamples} with views)`
                          : lang === 'tr'
                            ? `${viralFeedback.samples}/6 sonuç, ${viralFeedback.records} klip kayıtlı`
                            : `${viralFeedback.samples}/6 outcomes, ${viralFeedback.records} clips saved`}
                      </span>
                    </div>
                    <p className="text-[10px] text-cc-muted leading-snug">
                      {lang === 'tr'
                        ? 'Uyguladığın klipler burada hatırlanır. Şablonu indir, yayın sonrası izlenme ve izlenme oranını doldur, geri yükle. Transkript puanlayıcı ağırlıklarını senin kitlene göre ayarlar. Veriler yalnızca bu tarayıcıda kalır.'
                        : 'Clips you apply are remembered here. Download the template, fill in views and retention after publishing, and import it. The transcript scorer tunes its weights to your audience. Data stays in this browser.'}
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={onExportViralFeedbackTemplate}
                        disabled={viralFeedback.records === 0}
                        className="text-[10px] px-2 py-1 rounded border border-cc-border hover:bg-cc-hover disabled:opacity-40"
                      >
                        {lang === 'tr' ? 'Şablonu indir (CSV)' : 'Download template (CSV)'}
                      </button>
                      <label className="text-[10px] px-2 py-1 rounded border border-cc-border hover:bg-cc-hover cursor-pointer">
                        {lang === 'tr' ? 'Performans CSV yükle' : 'Import performance CSV'}
                        <input
                          type="file"
                          accept=".csv,text/csv,.tsv,.txt"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            e.target.value = '';
                            if (f) onImportViralPerformance(f);
                          }}
                        />
                      </label>
                      {viralFeedback.records > 0 && onClearViralFeedback && (
                        <button
                          type="button"
                          onClick={() => {
                            if (window.confirm(lang === 'tr' ? 'Klip performans geçmişi silinsin mi?' : 'Clear clip performance history?')) onClearViralFeedback();
                          }}
                          className="text-[10px] px-2 py-1 rounded border border-cc-border text-cc-muted hover:bg-cc-hover"
                        >
                          {lang === 'tr' ? 'Geçmişi sil' : 'Clear history'}
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {/* Mix Mode, Duration & Clip Count */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-medium text-cc-secondary">
                      {lang === 'tr' ? 'Sinyal Önceliği (Mix Modu)' : 'Signal Priority (Mix Mode)'}
                    </p>
                    <div className="grid grid-cols-3 gap-1">
                      {(
                        [
                          { id: 'balanced' as ViralMixMode, tr: 'Dengeli', en: 'Balanced' },
                          { id: 'action' as ViralMixMode, tr: 'Aksiyon', en: 'Action' },
                          { id: 'dialogue' as ViralMixMode, tr: 'Diyalog', en: 'Dialogue' },
                        ]
                      ).map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => setMixMode(m.id)}
                          className={`py-1.5 text-[11px] font-medium rounded border transition-colors ${
                            mixMode === m.id
                              ? 'bg-cc-hover border-[#E5A93C] text-cc-text'
                              : 'bg-cc-surface border-cc-border text-cc-muted hover:text-cc-text'
                          }`}
                        >
                          {lang === 'tr' ? m.tr : m.en}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <p className="text-[11px] font-medium text-cc-secondary">
                      {lang === 'tr' ? 'Klip Süre Aralığı' : 'Clip Duration Range'}
                    </p>
                    <div className="grid grid-cols-3 gap-1">
                      {(
                        [
                          { id: 'short' as const, label: '15–40s' },
                          { id: 'medium' as const, label: '25–58s' },
                          { id: 'long' as const, label: '45–80s' },
                        ]
                      ).map((d) => (
                        <button
                          key={d.id}
                          type="button"
                          onClick={() => setViralDurationPreset(d.id)}
                          className={`py-1.5 text-[11px] font-mono rounded border transition-colors ${
                            viralDurationPreset === d.id
                              ? 'bg-cc-hover border-[#E5A93C] text-cc-text'
                              : 'bg-cc-surface border-cc-border text-cc-muted hover:text-cc-text'
                          }`}
                        >
                          {d.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <p className="text-[11px] font-medium text-cc-secondary">
                      {lang === 'tr' ? 'Öneri Sayısı' : 'Max Clips'}
                    </p>
                    <div className="grid grid-cols-3 gap-1">
                      {[3, 5, 8].map((cnt) => (
                        <button
                          key={cnt}
                          type="button"
                          onClick={() => setViralMaxClips(cnt)}
                          className={`py-1.5 text-[11px] font-mono rounded border transition-colors ${
                            viralMaxClips === cnt
                              ? 'bg-cc-hover border-[#E5A93C] text-cc-text'
                              : 'bg-cc-surface border-cc-border text-cc-muted hover:text-cc-text'
                          }`}
                        >
                          {cnt} {lang === 'tr' ? 'klip' : 'clips'}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* 5 Vertical 9:16 Layouts */}
                <div className="space-y-1.5">
                  <p className="text-[11px] font-medium text-cc-secondary flex items-center gap-1.5">
                    <LayoutTemplate className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                    {lang === 'tr'
                      ? '9:16 Dikey Kadraj Düzeni (Dönüşüm Şablonu)'
                      : '9:16 Vertical Layout Preset'}
                  </p>
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
                    {VERTICAL_LAYOUT_CHOICES.map((lay) => {
                      const active = verticalLayout === lay.id;
                      return (
                        <button
                          key={lay.id}
                          type="button"
                          onClick={() => setVerticalLayout(lay.id)}
                          className={`text-left p-2 rounded border transition-colors ${
                            active
                              ? 'bg-cc-subtle border-[#E5A93C] text-cc-text'
                              : 'bg-cc-surface border-cc-border text-cc-muted hover:border-cc-strong'
                          }`}
                        >
                          <div className="text-[11px] font-semibold text-cc-text truncate">
                            {lang === 'tr' ? lay.tr : lay.en}
                          </div>
                          <div className="mt-0.5 text-[10px] text-cc-muted leading-snug line-clamp-2">
                            {lang === 'tr' ? lay.descTr : lay.descEn}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Conversion Toggles */}
                <div className="flex flex-wrap items-center gap-4 text-[11px] text-cc-secondary pt-1">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={includeHookCard}
                      onChange={(e) => setIncludeHookCard(e.target.checked)}
                      className="accent-[#E5A93C]"
                    />
                    {lang === 'tr'
                      ? 'Açılış Kanca Başlık Kartı (V2 · ilk 4.2s)'
                      : 'Opening Curiosity Hook Card (V2 · 4.2s)'}
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={autoFaceTrack}
                      onChange={(e) => setAutoFaceTrack(e.target.checked)}
                      className="accent-[#E5A93C]"
                    />
                    {lang === 'tr'
                      ? 'Aktif Konuşmacı Yüz Takibini Otomatik Başlat'
                      : 'Auto-run Active Speaker Face Tracking'}
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showSafeZones}
                      onChange={(e) => setShowSafeZones(e.target.checked)}
                      className="accent-[#E5A93C]"
                    />
                    <span className="flex items-center gap-1">
                      <ShieldCheck className="w-3.5 h-3.5 text-[#34D399]" />
                      {lang === 'tr'
                        ? 'Güvenli Çerçeve Rehberi (Yalnızca Önizleme)'
                        : 'Safe-Frame Guide (Preview Only)'}
                    </span>
                  </label>
                </div>

                {/* Scan Action Buttons */}
                <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    disabled={isScanningViral}
                    onClick={() =>
                      onScanViralClips({
                        mixMode,
                        minDurationSec: viralDurRange.min,
                        maxDurationSec: viralDurRange.max,
                        maxClips: viralMaxClips,
                        defaultLayout: verticalLayout,
                        useAiScoring: false,
                      })
                    }
                    className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-cc-subtle hover:bg-cc-hover disabled:opacity-40 border border-cc-border text-cc-secondary rounded-md transition-colors whitespace-nowrap"
                  >
                    <AudioWaveform className="w-3.5 h-3.5 text-[#38BDF8]" />
                    {lang === 'tr'
                      ? 'Hızlı Tara (AI’sız: transkript + ses)'
                      : 'Fast Scan (No AI: transcript + audio)'}
                  </button>

                  <button
                    type="button"
                    disabled={isScanningViral}
                    onClick={() =>
                      onScanViralClips({
                        mixMode,
                        minDurationSec: viralDurRange.min,
                        maxDurationSec: viralDurRange.max,
                        maxClips: viralMaxClips,
                        defaultLayout: verticalLayout,
                        useAiScoring: true,
                      })
                    }
                    className="flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-[#E5A93C] hover:bg-[#F5C15C] disabled:opacity-40 text-[#09090B] rounded-md transition-colors whitespace-nowrap"
                  >
                    {isScanningViral ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Flame className="w-3.5 h-3.5" />
                    )}
                    {isScanningViral
                      ? lang === 'tr'
                        ? 'Viral Anlar Taranıyor...'
                        : 'Scanning Viral Peaks...'
                      : lang === 'tr'
                        ? `Viral Anları Tara & Skorla (Transkript + ${activeProvider === 'ollama' ? ollamaModel || 'Ollama' : activeProvider.toUpperCase()})`
                        : `Scan & Score Viral Clips (Transcript + ${activeProvider.toUpperCase()})`}
                  </button>
                </div>

                {/* Live Scan Progress Bar */}
                {(isScanningViral || (viralScanProgress > 0 && viralScanProgress < 100)) && (
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px] font-mono text-cc-muted">
                      <span className="truncate">{viralScanStage}</span>
                      <span className="tabular-nums text-amber-600 dark:text-amber-400">{viralScanProgress}%</span>
                    </div>
                    <div className="h-1.5 bg-cc-canvas rounded overflow-hidden border border-cc-border">
                      <div
                        className="h-full bg-[#E5A93C] transition-all duration-200"
                        style={{ width: `${Math.max(4, Math.min(100, viralScanProgress))}%` }}
                      />
                    </div>
                  </div>
                )}

                {viralError && (
                  <div className="text-xs text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/50 border border-[#5C242B] rounded px-3 py-2 leading-relaxed">
                    {viralError}
                  </div>
                )}
              </div>

              {/* Ranked Viral Clip Candidates + Multi-Scene Viral Reel Builder */}
              {viralCandidates.length > 0 ? (
                <div className="space-y-3">
                  {/* Multi-Segment Viral Reel Builder Bar */}
                  <div className="bg-emerald-50 dark:bg-emerald-950/50 border border-[#2FB37E]/60 rounded-md p-3.5 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="space-y-0.5">
                        <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5">
                          <Sparkles className="w-3.5 h-3.5" />
                          {lang === 'tr'
                            ? `Çoklu Sahneden Viral 9:16 Reel Oluştur (${selectedViralClips.length} farklı an seçili)`
                            : `Compile Multi-Scene 9:16 Viral Reel (${selectedViralClips.length} moments selected)`}
                        </p>
                        <p className="text-[11px] text-cc-muted">
                          {lang === 'tr'
                            ? 'Videonun farklı dakikalarından seçtiğiniz en vurucu anları art arda kesip tek bir akıcı Reels/Shorts kurgusu üretir.'
                            : 'Stitches your selected peak moments from different timestamps across the video into one fast-paced Reels/Shorts montage.'}
                        </p>
                      </div>

                      <button
                        type="button"
                        disabled={selectedViralClips.length === 0}
                        onClick={() =>
                          onBuildViralReel(selectedViralClips, {
                            layout: verticalLayout,
                            includeHookCard,
                            showSafeZones,
                            autoFaceTrack,
                            targetTotalSec: reelTargetSec,
                            hookFirst: reelHookFirst,
                          })
                        }
                        className="flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-[#2FB37E] hover:bg-[#34D399] disabled:opacity-40 text-[#09090B] rounded-md transition-colors whitespace-nowrap"
                      >
                        <Scissors className="w-3.5 h-3.5" />
                        {lang === 'tr'
                          ? `${selectedViralClips.length} Sahneden Viral Reel Kur`
                          : `Build Viral Reel (${selectedViralClips.length} Cuts)`}
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#23382D] text-[11px]">
                      <div className="flex items-center gap-1.5">
                        <span className="text-cc-muted">
                          {lang === 'tr' ? 'Hedef Reel Süresi:' : 'Target Reel Length:'}
                        </span>
                        {[30, 45, 60].map((sec) => (
                          <button
                            key={sec}
                            type="button"
                            onClick={() => setReelTargetSec(sec)}
                            className={`px-2 py-0.5 font-mono rounded border ${
                              reelTargetSec === sec
                                ? 'bg-emerald-50 dark:bg-emerald-950/50 border-[#2FB37E] text-emerald-700 dark:text-emerald-300'
                                : 'bg-cc-surface border-cc-border text-cc-muted'
                            }`}
                          >
                            {sec}s
                          </button>
                        ))}
                      </div>

                      <label className="flex items-center gap-1.5 text-cc-secondary cursor-pointer">
                        <input
                          type="checkbox"
                          checked={reelHookFirst}
                          onChange={(e) => setReelHookFirst(e.target.checked)}
                          className="accent-[#2FB37E]"
                        />
                        {lang === 'tr'
                          ? 'En yüksek skorlu anı açılış kancası yap'
                          : 'Place top-scored moment as opening hook'}
                      </label>
                    </div>
                  </div>

                  <div className="flex items-center justify-between">
                    <p className="text-xs font-semibold text-cc-text flex items-center gap-1.5">
                      <Smartphone className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                      {lang === 'tr'
                        ? `Farklı Dakikalardan Yakalanan Anlar (${viralCandidates.length})`
                        : `Detected Moments Across Video (${viralCandidates.length})`}
                    </p>
                    <span className="text-[10px] text-cc-muted">
                      {lang === 'tr'
                        ? 'Kutucuklarla birleştirmek istediğiniz sahneleri seçin veya tek klip olarak kullanın'
                        : 'Check moments to stitch together, or apply any single scene'}
                    </span>
                  </div>

                  <div className="space-y-2.5">
                    {viralCandidates.map((clip, idx) => {
                      const isChecked = selectedViralIds.includes(clip.id);
                      return (
                      <div
                        key={clip.id}
                        className={`bg-cc-surface border rounded-md p-3.5 space-y-2.5 transition-colors ${
                          isChecked ? 'border-[#2FB37E]/70' : 'border-cc-border hover:border-cc-strong'
                        }`}
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="flex items-start gap-2.5 min-w-0 flex-1">
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={() => toggleViralSelected(clip.id)}
                              title={
                                lang === 'tr'
                                  ? 'Çoklu sahne Viral Reel kurgusuna dahil et'
                                  : 'Include in multi-scene Viral Reel'
                              }
                              className="mt-1.5 w-4 h-4 accent-[#2FB37E] cursor-pointer shrink-0"
                            />
                            <div
                              className={`px-2 py-1 rounded border text-center shrink-0 ${getScoreBadgeClass(
                                clip.viralScore
                              )}`}
                            >
                              <div className="text-sm font-bold font-mono tabular-nums leading-none">
                                {clip.viralScore}
                              </div>
                              <div className="text-[9px] uppercase tracking-wider opacity-80 mt-0.5">
                                {lang === 'tr' ? 'VİRAL' : 'VIRAL'}
                              </div>
                            </div>

                            <div className="min-w-0 flex-1 space-y-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-xs font-semibold text-cc-text">
                                  #{idx + 1} · {clip.title}
                                </span>
                                <span className="text-[10px] font-mono tabular-nums text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/50 px-1.5 py-0.5 rounded">
                                  {formatMmSs(Number(clip?.startTime) || 0)} – {formatMmSs(Number(clip?.endTime) || 0)} (
                                  {(Number.isFinite(Number(clip?.durationSec)) ? Number(clip.durationSec) : 0).toFixed(0)}s)
                                </span>
                                <span className="text-[10px] font-mono text-cc-muted bg-cc-surface border border-cc-border px-1.5 py-0.5 rounded">
                                  {clip.scoredBy}
                                </span>
                                {clip.visualHookTag && (
                                  <span className="text-[10px] font-mono text-violet-700 dark:text-violet-300 bg-violet-50 dark:bg-violet-950/40 border border-violet-300/60 dark:border-violet-700/60 px-1.5 py-0.5 rounded">
                                    {clip.visualHookTag}
                                    {typeof clip.visualHookScore === 'number' ? ` · ${clip.visualHookScore}` : ''}
                                  </span>
                                )}
                              </div>
                              <p className="text-[11px] text-cc-muted leading-snug">
                                {clip.reason}
                              </p>
                              {clip.rubric && (
                                <div className="flex flex-wrap gap-1">
                                  {(
                                    [
                                      ['hook', lang === 'tr' ? 'Açılış' : 'Hook'],
                                      ['standalone', lang === 'tr' ? 'Tek başına' : 'Standalone'],
                                      ['payoff', lang === 'tr' ? 'Final' : 'Payoff'],
                                      ['emotion', lang === 'tr' ? 'Duygu' : 'Emotion'],
                                      ['share', lang === 'tr' ? 'Paylaşım' : 'Share'],
                                    ] as const
                                  ).map(([key, label]) => (
                                    <span
                                      key={key}
                                      className="text-[10px] font-mono tabular-nums text-cc-muted bg-cc-subtle border border-cc-border px-1.5 py-0.5 rounded"
                                    >
                                      {label} {Math.round(clip.rubric![key])}/10
                                    </span>
                                  ))}
                                </div>
                              )}
                            </div>
                          </div>

                          {/* 1-5 Star Local Preference Rating */}
                          <div className="flex items-center gap-0.5 shrink-0">
                            {[1, 2, 3, 4, 5].map((star) => {
                              const filled = (clip.rating ?? 0) >= star;
                              return (
                                <button
                                  key={star}
                                  type="button"
                                  title={
                                    lang === 'tr'
                                      ? `${star} yıldız ver (yerel öğrenme)`
                                      : `Rate ${star} star(s)`
                                  }
                                  onClick={() => onRateViralClip(clip.id, star)}
                                  className="p-0.5 text-cc-muted hover:text-amber-600 dark:text-amber-400 transition-colors"
                                >
                                  <Star
                                    className={`w-3.5 h-3.5 ${
                                      filled ? 'fill-[#E5A93C] text-amber-600 dark:text-amber-400' : ''
                                    }`}
                                  />
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        {/* Acoustic Signal Meters */}
                        <div className="grid grid-cols-3 gap-2 bg-cc-surface border border-cc-border rounded p-2">
                          <div className="space-y-1">
                            <div className="flex justify-between text-[10px] font-mono text-cc-muted">
                              <span>{lang === 'tr' ? 'Ses Patlaması' : 'Loudness Peak'}</span>
                              <span className="text-[#F97316]">
                                +{(Number.isFinite(Number(clip?.peakDbDelta)) ? Number(clip.peakDbDelta) : 0).toFixed(1)} dB
                              </span>
                            </div>
                            <div className="h-1 bg-cc-subtle rounded overflow-hidden">
                              <div
                                className="h-full bg-[#F97316]"
                                style={{ width: `${clip.audioEnergyScore}%` }}
                              />
                            </div>
                          </div>

                          <div className="space-y-1">
                            <div className="flex justify-between text-[10px] font-mono text-cc-muted">
                              <span>{lang === 'tr' ? '2–4kHz Heyecan' : 'Raised Voice'}</span>
                              <span className="text-amber-600 dark:text-amber-400">{clip.raisedVoiceScore}%</span>
                            </div>
                            <div className="h-1 bg-cc-subtle rounded overflow-hidden">
                              <div
                                className="h-full bg-[#E5A93C]"
                                style={{ width: `${clip.raisedVoiceScore}%` }}
                              />
                            </div>
                          </div>

                          <div className="space-y-1">
                            <div className="flex justify-between text-[10px] font-mono text-cc-muted">
                              <span>{lang === 'tr' ? 'Diyalog & Kanca' : 'Dialogue Density'}</span>
                              <span className="text-[#38BDF8]">{clip.dialogueScore}%</span>
                            </div>
                            <div className="h-1 bg-cc-subtle rounded overflow-hidden">
                              <div
                                className="h-full bg-[#38BDF8]"
                                style={{ width: `${clip.dialogueScore}%` }}
                              />
                            </div>
                          </div>
                        </div>

                        {/* Editable Opening Hook Headline + Actions */}
                        <div className="flex flex-wrap items-center gap-2">
                          <div className="flex-1 min-w-[220px] flex items-center gap-1.5 bg-cc-canvas border border-cc-border rounded px-2 py-1">
                            <span className="text-[10px] font-mono text-amber-600 dark:text-amber-400 shrink-0">
                              {lang === 'tr' ? 'KANCA:' : 'HOOK:'}
                            </span>
                            <input
                              value={clip.hookHeadline}
                              onChange={(e) => onUpdateViralHook(clip.id, e.target.value)}
                              className="flex-1 bg-transparent text-xs text-cc-text focus:outline-none"
                              placeholder={
                                lang === 'tr'
                                  ? 'Açılış kanca başlığı...'
                                  : 'Opening hook headline...'
                              }
                            />
                          </div>

                          <button
                            type="button"
                            onClick={() => onPreviewSeek(clip.startTime)}
                            className="flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium bg-cc-subtle hover:bg-cc-hover border border-cc-border text-cc-secondary rounded transition-colors whitespace-nowrap"
                          >
                            <Play className="w-3 h-3 text-[#38BDF8]" />
                            {lang === 'tr' ? 'Önizle' : 'Preview'}
                          </button>

                          <button
                            type="button"
                            onClick={() =>
                              onApplyViralClip(clip, {
                                layout: verticalLayout,
                                includeHookCard,
                                showSafeZones,
                                autoFaceTrack,
                              })
                            }
                            className="flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold bg-cc-hover hover:bg-cc-hover border border-[#E5A93C]/60 text-cc-text rounded transition-colors whitespace-nowrap"
                          >
                            <Scissors className="w-3 h-3 text-amber-600 dark:text-amber-400" />
                            {lang === 'tr' ? 'Tek Klip (9:16)' : 'Single Clip'}
                          </button>
                        </div>

                        {clip.transcriptExcerpt && (
                          <p className="text-[10px] text-cc-muted italic line-clamp-2">
                            “{clip.transcriptExcerpt}”
                          </p>
                        )}
                      </div>
                      );
                    })}
                  </div>
                </div>
              ) : (
                !isScanningViral && (
                  <div className="bg-cc-surface border border-dashed border-cc-border rounded-md p-6 text-center space-y-1.5">
                    <Flame className="w-5 h-5 text-[#F97316] mx-auto opacity-80" />
                    <p className="text-xs font-medium text-cc-secondary">
                      {lang === 'tr'
                        ? 'Henüz viral klip taraması yapılmadı'
                        : 'No viral clip scan run yet'}
                    </p>
                    <p className="text-[11px] text-cc-muted max-w-md mx-auto">
                      {lang === 'tr'
                        ? 'Uzun maç, podcast veya röportaj videolarındaki en yüksek enerjili anları otomatik yakalayıp tek tıkla 9:16 TikTok/Reels/Shorts klibine dönüştürmek için yukarıdaki tarama butonunu kullanın.'
                        : 'Click Scan above to detect high-energy spikes from long match, podcast, or interview videos and convert them to 9:16 TikTok/Reels/Shorts in one click.'}
                    </p>
                  </div>
                )
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
