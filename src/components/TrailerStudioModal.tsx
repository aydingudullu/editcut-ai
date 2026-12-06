import React, { useState } from 'react';
import {
  Check,
  Clapperboard,
  Eye,
  Film,
  Loader2,
  Sparkles,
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
  OllamaModelInfo,
  TrailerTemplateId,
  VideoSceneAnalysis,
} from '../types/studio';
import { TRAILER_TEMPLATES } from '../engine/trailerTemplateEngine';
import { OllamaModelPicker } from './OllamaModelPicker';
import { t } from '../i18n/translations';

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
  generatedPlan: AutoEditPlan | null;
  isGeneratingPlan: boolean;
  directorError: string | null;
  onGeneratePlan: (params: DirectorGenerateParams, useLocalOnly: boolean) => void;
  onApplyPlan: (plan: AutoEditPlan) => void;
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
  generatedPlan,
  isGeneratingPlan,
  directorError,
  onGeneratePlan,
  onApplyPlan,
}) => {
  const [templateId, setTemplateId] = useState<TrailerTemplateId>('trailer');
  const [targetDurationSec, setTargetDurationSec] = useState<number>(30);
  const [pacing, setPacing] = useState<EditPacing>('balanced');
  const [includeTitleCards, setIncludeTitleCards] = useState<boolean>(true);
  const [prompt, setPrompt] = useState<string>('');
  const [homeTeam, setHomeTeam] = useState<string>('EV');
  const [awayTeam, setAwayTeam] = useState<string>('DEP');
  const [enableReplayLcut, setEnableReplayLcut] = useState<boolean>(true);
  const [trackScoreboard, setTrackScoreboard] = useState<boolean>(true);
  const [keepAnnouncements, setKeepAnnouncements] = useState<boolean>(true);

  if (!isOpen) return null;

  const isMatchMode = templateId === 'match_highlights';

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

  const totalPlanDuration = generatedPlan
    ? generatedPlan.shots.reduce((sum, s) => sum + s.durationSec, 0)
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
          homeTeam: homeTeam.trim() || 'EV',
          awayTeam: awayTeam.trim() || 'DEP',
          enableReplayLcut,
          trackScoreboard,
          keepAnnouncements,
        }
      : undefined,
  });

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-[2px] flex items-center justify-center p-4">
      <div className="w-full max-w-4xl max-h-[92vh] bg-[#111114] border border-[#27272E] rounded-lg overflow-hidden shadow-2xl flex flex-col">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[#242429] flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2">
            <Clapperboard className="w-4 h-4 text-[#E5A93C]" />
            <h2 className="text-sm font-semibold text-[#F4F4F5]">{t(lang, 'directorTitle')}</h2>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex items-center bg-[#18181C] border border-[#242429] rounded p-0.5">
              {providersToShow.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => onSelectProvider(p.id)}
                  className={`px-2 py-0.5 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                    activeProvider === p.id
                      ? 'bg-[#2A2A34] text-white'
                      : 'text-[#8E8E98] hover:text-white'
                  }`}
                >
                  {p.short}
                  {!p.ready && (
                    <span className="ml-1 text-[9px] text-[#71717A]">
                      {p.id === 'ollama' ? '·off' : '·env'}
                    </span>
                  )}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={onClose}
              className="p-1 text-[#8E8E98] hover:text-white rounded transition-colors"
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

          {/* SECTION 1: MULTIMODAL VIDEO UNDERSTANDING */}
          <div className="bg-[#16161A] border border-[#242429] rounded-md p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-0.5">
                <p className="text-xs font-semibold text-[#F4F4F5] flex items-center gap-1.5">
                  <Eye className="w-3.5 h-3.5 text-[#E5A93C]" />
                  {isMatchMode
                    ? lang === 'tr'
                      ? '1. Maç Görüntüsünü ve Skorboardu Analiz Et (Kare + Spiker)'
                      : '1. Analyze Match Footage & Scoreboard (Vision + Commentary)'
                    : lang === 'tr'
                      ? '1. Videoyu Anla (Görsel Kare Analizi + Ses Transkripti)'
                      : '1. Understand Footage (Keyframe Vision + Transcript)'}
                </p>
                <p className="text-[11px] text-[#8E8E98]">
                  {isMatchMode
                    ? lang === 'tr'
                      ? 'Skorboard dakikası, gol/penaltı/VAR pozisyonları, tekrar açıları ve başlangıç/devre/bitiş anonslarını tespit eder.'
                      : 'Reads scoreboard clock/score, goals, penalties, VAR, replay angles, and kickoff/HT/FT announcements.'
                    : lang === 'tr'
                      ? 'AI ajanı kliplerden görsel kareler çıkarır, sahne ruh halini, enerjisini ve doruk anını analiz eder.'
                      : 'Samples video keyframes and combines audio transcript to understand scene mood, energy, and peak moments.'}
                </p>
              </div>
              <button
                type="button"
                disabled={isAnalyzingVideo}
                onClick={() => onAnalyzeVideo(isMatchMode ? 'match_highlights' : 'general')}
                className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#22222A] hover:bg-[#2E2E38] disabled:opacity-40 border border-[#343440] text-[#F4F4F5] rounded-md transition-colors whitespace-nowrap"
              >
                {isAnalyzingVideo ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#E5A93C]" />
                ) : (
                  <Eye className="w-3.5 h-3.5 text-[#E5A93C]" />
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

            {sceneAnalyses.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {sceneAnalyses.map((sc) => (
                  <div
                    key={sc.assetId}
                    className="bg-[#111114] border border-[#242429] rounded p-2.5 flex gap-2.5 items-start"
                  >
                    {sc.thumbnailDataUrl ? (
                      <img
                        src={sc.thumbnailDataUrl}
                        alt={sc.assetName}
                        referrerPolicy="no-referrer"
                        className="w-16 h-10 object-cover rounded border border-[#27272E] shrink-0"
                      />
                    ) : (
                      <div className="w-16 h-10 bg-[#09090B] rounded border border-[#27272E] flex items-center justify-center shrink-0">
                        <Film className="w-4 h-4 text-[#5A5A64]" />
                      </div>
                    )}
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <p className="text-[11px] font-medium text-[#F4F4F5] truncate">
                        {sc.assetName}
                      </p>
                      <p className="text-[10px] font-mono text-[#E5A93C] tabular-nums">
                        {sc.mood} · {sc.energy} · @{sc.highlightTimeSec.toFixed(1)}s
                      </p>
                      <p className="text-[10px] text-[#8E8E98] line-clamp-2 leading-snug">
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
            <p className="text-xs font-semibold text-[#F4F4F5]">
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
                          ? 'bg-[#12201A] border-[#2FB37E]'
                          : 'bg-[#1D1D25] border-[#E5A93C]'
                        : 'bg-[#16161A] border-[#242429] hover:border-[#343440]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[#F4F4F5] flex items-center gap-1.5">
                        {isMatchCard && <Trophy className="w-3.5 h-3.5 text-[#2FB37E] shrink-0" />}
                        {lang === 'tr' ? tpl.nameTr : tpl.nameEn}
                      </span>
                      <span className="text-[10px] font-mono text-[#E5A93C] shrink-0">
                        {tpl.defaultAspect}
                      </span>
                    </div>
                    <p className="mt-0.5 text-[10px] font-mono text-[#A1A1AA]">
                      {lang === 'tr' ? tpl.tagTr : tpl.tagEn}
                    </p>
                    <p className="mt-1.5 text-[11px] text-[#8E8E98] leading-snug">
                      {lang === 'tr' ? tpl.descTr : tpl.descEn}
                    </p>
                  </button>
                );
              })}
            </div>

            {/* Match Highlights Broadcast Options Panel */}
            {isMatchMode && (
              <div className="bg-[#111B16] border border-[#234836] rounded-md p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#6EE7B7] flex items-center gap-1.5">
                    <Trophy className="w-3.5 h-3.5" />
                    {lang === 'tr'
                      ? 'Yayın Standardı Maç Özeti Ayarları (beIN / UEFA)'
                      : 'Broadcast Match Highlights Options'}
                  </span>
                  <span className="text-[10px] font-mono text-[#8E8E98]">
                    {lang === 'tr'
                      ? 'Standart: Sosyal 60s · Kısa 2.5dk · Standart 4dk · Geniş 8dk'
                      : 'Tiers: Social 60s · Short 2.5m · Standard 4m · Extended 8m'}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div className="grid grid-cols-2 gap-2">
                    <label className="space-y-1">
                      <span className="text-[10px] text-[#A1A1AA]">
                        {lang === 'tr' ? 'Ev Sahibi (Skorboard)' : 'Home Team'}
                      </span>
                      <input
                        value={homeTeam}
                        onChange={(e) => setHomeTeam(e.target.value.toUpperCase().slice(0, 5))}
                        placeholder="GS"
                        className="w-full bg-[#09090B] border border-[#27272E] rounded px-2 py-1 text-xs font-mono text-white focus:outline-none focus:border-[#2FB37E]"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[10px] text-[#A1A1AA]">
                        {lang === 'tr' ? 'Deplasman (Skorboard)' : 'Away Team'}
                      </span>
                      <input
                        value={awayTeam}
                        onChange={(e) => setAwayTeam(e.target.value.toUpperCase().slice(0, 5))}
                        placeholder="FB"
                        className="w-full bg-[#09090B] border border-[#27272E] rounded px-2 py-1 text-xs font-mono text-white focus:outline-none focus:border-[#2FB37E]"
                      />
                    </label>
                  </div>

                  <div className="space-y-1.5 text-[11px] text-[#D4D4D8]">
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
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 bg-[#16161A] border border-[#242429] rounded-md p-3">
              <div className="space-y-1.5">
                <p className="text-[11px] font-medium text-[#D4D4D8]">
                  {lang === 'tr' ? 'Hedef Süre' : 'Target Duration'}
                </p>
                <div
                  className={`grid gap-1 ${isMatchMode ? 'grid-cols-4' : 'grid-cols-5'}`}
                >
                  {durationChoices.map((d) => (
                    <button
                      key={d.sec}
                      type="button"
                      onClick={() => setTargetDurationSec(d.sec)}
                      className={`py-1 text-[11px] font-mono rounded border transition-colors ${
                        targetDurationSec === d.sec
                          ? 'bg-[#22222A] border-[#E5A93C] text-white'
                          : 'bg-[#111114] border-[#242429] text-[#8E8E98] hover:text-white'
                      }`}
                    >
                      {d.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <p className="text-[11px] font-medium text-[#D4D4D8]">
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
                          ? 'bg-[#22222A] border-[#E5A93C] text-white'
                          : 'bg-[#111114] border-[#242429] text-[#8E8E98] hover:text-white'
                      }`}
                    >
                      {lang === 'tr' ? p.tr : p.en}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center">
                <label className="flex items-center gap-2 text-xs text-[#D4D4D8] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeTitleCards}
                    onChange={(e) => setIncludeTitleCards(e.target.checked)}
                    className="accent-[#E5A93C]"
                  />
                  {lang === 'tr'
                    ? 'Başlık / Skor Kartları (V2)'
                    : 'Title / Score Cards (V2)'}
                </label>
              </div>
            </div>

            {/* Creative Brief Prompt */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="text-[11px] font-medium text-[#D4D4D8]">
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
                  className="text-[11px] text-[#E5A93C] hover:text-[#F5C15C] transition-colors"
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
                      ? 'Örn: İlk gol 23. dk, penaltı 39. dk, galibiyet golü 86. dk; tekrarları spiker konuşurken V2 L-Cut olarak bindir...'
                      : 'e.g. Highlight 23m opener, 39m penalty, 86m winner with slow-mo V2 L-cut replays over commentary...'
                    : lang === 'tr'
                      ? 'Örn: Gece sahnesiyle gizemli açılış yap, röportajdan en çarpıcı anı öne çıkar, sonunda hızlı kesimlerle zirveye ulaş...'
                      : 'e.g. Open moody on the night footage, spotlight the key dialogue hook, escalate cuts to a grand finale...'
                }
                className="w-full bg-[#09090B] border border-[#27272E] focus:border-[#E5A93C] rounded-md p-2.5 text-xs text-[#F4F4F5] placeholder:text-[#5A5A64] focus:outline-none resize-none"
              />
            </div>

            {/* Generate Buttons */}
            <div className="flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                disabled={isGeneratingPlan}
                onClick={() => onGeneratePlan(buildParams(), true)}
                className="px-3.5 py-2 text-xs font-medium bg-[#18181C] hover:bg-[#22222A] disabled:opacity-40 border border-[#2A2A32] text-[#D4D4D8] rounded-md transition-colors whitespace-nowrap"
              >
                {lang === 'tr' ? 'Yerel Yönetmen (Çevrimdışı)' : 'Local Director (Offline)'}
              </button>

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
                  ? lang === 'tr'
                    ? 'Sahne Planı Üretiliyor...'
                    : 'Generating Shotlist...'
                  : lang === 'tr'
                    ? 'Sahne Planını Oluştur (AI)'
                    : 'Generate Shotlist Blueprint (AI)'}
              </button>
            </div>

            {directorError && (
              <div className="text-xs text-[#FCA5A5] bg-[#241316] border border-[#5C242B] rounded px-3 py-2 leading-relaxed">
                {directorError}
              </div>
            )}
          </div>

          {/* SECTION 3: TWO-STEP SHOTLIST BLUEPRINT PREVIEW & ONE-CLICK APPLY */}
          {generatedPlan && (
            <div className="bg-[#16161A] border border-[#E5A93C]/70 rounded-md p-4 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <Sparkles className="w-4 h-4 text-[#E5A93C]" />
                    <h3 className="text-sm font-semibold text-[#F4F4F5]">{generatedPlan.title}</h3>
                    <span className="text-[11px] font-mono tabular-nums text-[#E5A93C]">
                      {generatedPlan.shots.length} {lang === 'tr' ? 'sahne' : 'shots'} ·{' '}
                      {totalPlanDuration.toFixed(1)}s · {generatedPlan.aspectRatio} ·{' '}
                      {generatedPlan.targetLufs} LUFS
                    </span>
                  </div>
                  {generatedPlan.matchInfo && (
                    <div className="text-[11px] font-mono text-[#6EE7B7]">
                      {generatedPlan.matchInfo.homeTeam} {generatedPlan.matchInfo.finalScore}{' '}
                      {generatedPlan.matchInfo.awayTeam} (İY: {generatedPlan.matchInfo.halfTimeScore})
                    </div>
                  )}
                  <p className="text-xs text-[#A1A1AA] leading-relaxed">{generatedPlan.summary}</p>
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

              <div className="divide-y divide-[#222228] border border-[#242429] rounded bg-[#111114] max-h-56 overflow-y-auto">
                {generatedPlan.shots.map((shot, idx) => (
                  <div
                    key={idx}
                    className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-[10px] font-mono text-[#71717A] w-5 shrink-0 tabular-nums">
                        #{idx + 1}
                      </span>
                      {shot.matchMinute && (
                        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#172821] text-[#6EE7B7] shrink-0">
                          {shot.matchMinute}
                        </span>
                      )}
                      <span className="text-[11px] font-semibold text-[#E5A93C] shrink-0">
                        {shot.actLabel}
                      </span>
                      {shot.scoreDisplay && (
                        <span className="text-[10px] font-mono text-[#F4F4F5] bg-[#22222A] px-1.5 py-0.5 rounded shrink-0">
                          {shot.scoreDisplay}
                        </span>
                      )}
                      {shot.replayOverlay && (
                        <span className="text-[10px] font-mono text-[#E5A93C] bg-[#261E11] px-1.5 py-0.5 rounded shrink-0">
                          V2 {shot.replayOverlay.label || 'TEKRAR'} L-CUT
                        </span>
                      )}
                      {shot.titleCard && !shot.replayOverlay && (
                        <span className="text-[11px] text-[#F4F4F5] truncate">
                          “{shot.titleCard.headline}”
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2 text-[10px] font-mono tabular-nums text-[#A1A1AA] shrink-0">
                      <span>{shot.durationSec.toFixed(1)}s</span>
                      <span>·</span>
                      <span>{shot.speed.toFixed(2)}×</span>
                      <span>·</span>
                      <span>{shot.lut}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
