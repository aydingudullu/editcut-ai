import React, { useMemo, useState } from 'react';
import {
  Clapperboard,
  CornerDownLeft,
  History,
  Loader2,
  Play,
  RotateCcw,
  Settings,
  Terminal,
  Undo2,
  Wand2,
  Zap,
} from 'lucide-react';
import {
  AiProviderId,
  AiProviderStatus,
  AspectRatio,
  Language,
  TimelineClip,
} from '../types/studio';

export interface PromptEditHistoryItem {
  id: string;
  prompt: string;
  mode: 'ai' | 'local';
  providerLabel: string;
  summary: string | null;
  error: string | null;
  timestamp: string;
}

interface PromptRecipe {
  id: string;
  category: 'edit' | 'color' | 'caption_audio' | 'social';
  titleTr: string;
  titleEn: string;
  promptTr: string;
  promptEn: string;
  metaTr: string;
  metaEn: string;
}

const PROMPT_RECIPES: PromptRecipe[] = [
  {
    id: 'reels_pack',
    category: 'social',
    titleTr: 'Reels / Shorts 9:16 Paketi',
    titleEn: 'Reels / Shorts 9:16 Pack',
    promptTr:
      'Dikey 9:16 doldur yap, kalın sarı kutu altyazı koy ve sesleri -14 LUFS dengele',
    promptEn:
      'Switch to 9:16 vertical fill, bold yellow box captions, and auto-balance audio to -14 LUFS',
    metaTr: '9:16 · Altyazı · -14 LUFS',
    metaEn: '9:16 · Captions · -14 LUFS',
  },
  {
    id: 'jump_cut_title',
    category: 'edit',
    titleTr: 'Sessizlikleri Kes & Başlık Ekle',
    titleEn: 'Jump Cut Silences & Title',
    promptTr:
      'Sessizlikleri at (jump cut) ve oynatma kafasına yeni başlık katmanı ekle',
    promptEn: 'Jump cut silences and add a title layer at the playhead',
    metaTr: 'Otomatik kesim · Metin',
    metaEn: 'Auto cut · Title layer',
  },
  {
    id: 'beat_cut_crossfade',
    category: 'edit',
    titleTr: 'Ritme Göre Dinamik Kurgu',
    titleEn: 'Dynamic Cut to Beat',
    promptTr:
      'Müziğin ritmine göre kes ve kliplere yumuşak çapraz geçiş (crossfade) ekle',
    promptEn: 'Cut to the beat of music and add smooth crossfade transitions',
    metaTr: 'Ritim · Geçiş',
    metaEn: 'Beat sync · Transition',
  },
  {
    id: 'cinematic_warm',
    category: 'color',
    titleTr: 'Sinematik Kodachrome Renk',
    titleEn: 'Cinematic Kodachrome Grade',
    promptTr:
      'Sıcak Kodachrome LUT uygula, kontrastı artır ve hafif vinyet ekle',
    promptEn: 'Apply warm Kodachrome LUT, boost contrast, and add subtle vignette',
    metaTr: 'LUT · Kontrast · Vinyet',
    metaEn: 'LUT · Contrast · Vignette',
  },
  {
    id: 'profanity_bleep',
    category: 'caption_audio',
    titleTr: 'Küfür Sansür & Bipleme',
    titleEn: 'Profanity Blur & Bleep',
    promptTr: 'Küfürlü kelimeleri buzlama ile sansürle ve sesli biple',
    promptEn: 'Bleep profanity words with blur censor mode',
    metaTr: 'Sansür · Bip sesi',
    metaEn: 'Blur · Bleep audio',
  },
  {
    id: 'speed_dip_black',
    category: 'edit',
    titleTr: 'Hızlı Aksiyon & Siyaha Geçiş',
    titleEn: 'Fast Action & Dip to Black',
    promptTr:
      'Seçili klibi 1.35x hızlandır ve siyaha düşüş geçişi ekle',
    promptEn: 'Speed up selected clip to 1.35x and add dip to black transition',
    metaTr: '1.35x hız · Dip to Black',
    metaEn: '1.35x speed · Dip to Black',
  },
  {
    id: 'podcast_clean',
    category: 'caption_audio',
    titleTr: 'Podcast / Röportaj Temizliği',
    titleEn: 'Podcast / Interview Polish',
    promptTr:
      'Sessizlikleri at, sesleri otomatik dengele ve okunaklı alt şerit altyazı uygula',
    promptEn:
      'Jump cut silences, auto-balance audio, and apply clean lower-third captions',
    metaTr: 'Jump cut · Ses · Altyazı',
    metaEn: 'Jump cut · Audio · Captions',
  },
  {
    id: 'teal_orange_cinema',
    category: 'color',
    titleTr: 'Sinematik Teal & Orange',
    titleEn: 'Cinematic Teal & Orange',
    promptTr:
      'Teal Orange sinematik LUT uygula, doygunluğu artır ve 16:9 çerçeve yap',
    promptEn: 'Apply Teal Orange cinematic LUT, increase saturation, and set 16:9 frame',
    metaTr: 'Teal-Orange · 16:9',
    metaEn: 'Teal-Orange · 16:9',
  },
];

interface PromptEditDrawerProps {
  lang: Language;
  activeProvider: AiProviderId;
  aiProviders: AiProviderStatus[];
  onSelectProvider: (id: AiProviderId) => void;
  ollamaModel: string;
  ollamaReachable: boolean;
  onOpenOllamaSettings: () => void;
  aspectRatio: AspectRatio;
  clipCount: number;
  selectedClip: TimelineClip | null;
  canUndo: boolean;
  onUndo: () => void;
  isApplying: boolean;
  lastSummary: string | null;
  lastError: string | null;
  history: PromptEditHistoryItem[];
  onRunAiPrompt: (prompt: string) => void;
  onRunLocalPrompt: (prompt: string) => void;
  onOpenTrailerStudio: () => void;
  onOpenMagicModal: () => void;
}

export const PromptEditDrawer: React.FC<PromptEditDrawerProps> = ({
  lang,
  activeProvider,
  aiProviders,
  onSelectProvider,
  ollamaModel,
  ollamaReachable,
  onOpenOllamaSettings,
  aspectRatio,
  clipCount,
  selectedClip,
  canUndo,
  onUndo,
  isApplying,
  lastSummary,
  lastError,
  history,
  onRunAiPrompt,
  onRunLocalPrompt,
  onOpenTrailerStudio,
  onOpenMagicModal,
}) => {
  const [prompt, setPrompt] = useState('');
  const [recipeCategory, setRecipeCategory] = useState<
    'all' | 'edit' | 'color' | 'caption_audio' | 'social'
  >('all');

  const filteredRecipes = useMemo(
    () =>
      recipeCategory === 'all'
        ? PROMPT_RECIPES
        : PROMPT_RECIPES.filter((r) => r.category === recipeCategory),
    [recipeCategory]
  );

  const handleSubmitAi = () => {
    const cleaned = prompt.trim();
    if (!cleaned || isApplying) return;
    onRunAiPrompt(cleaned);
  };

  const handleSubmitLocal = () => {
    const cleaned = prompt.trim();
    if (!cleaned || isApplying) return;
    onRunLocalPrompt(cleaned);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      handleSubmitAi();
    }
  };

  const activeProviderLabel =
    activeProvider === 'ollama'
      ? `Ollama · ${ollamaModel.split(':')[0] || 'local'}`
      : activeProvider === 'openai'
        ? 'OpenAI'
        : activeProvider === 'claude'
          ? 'Claude'
          : 'Gemini';

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-cc-surface">
      {/* Drawer Header */}
      <div className="px-3.5 py-2.5 border-b border-cc-border flex items-center justify-between gap-2 shrink-0">
        <div className="min-w-0">
          <h2 className="text-[13px] font-semibold text-cc-text leading-tight truncate">
            {lang === 'tr' ? 'Prompt ile Kurgu' : 'Prompt Editing'}
          </h2>
          <p className="text-[10.5px] text-cc-muted font-mono tabular-nums truncate mt-0.5">
            {activeProviderLabel} · {clipCount} {lang === 'tr' ? 'klip' : 'clips'} · {aspectRatio}
          </p>
        </div>

        <button
          type="button"
          disabled={!canUndo}
          onClick={onUndo}
          title={lang === 'tr' ? 'Son kurguyu geri al (Ctrl+Z)' : 'Undo last edit (Ctrl+Z)'}
          className="flex items-center gap-1 px-2 py-1 rounded-md border border-cc-border bg-cc-subtle hover:bg-cc-hover disabled:opacity-35 text-[11px] font-medium text-cc-text transition-colors whitespace-nowrap shrink-0"
        >
          <Undo2 className="w-3 h-3" />
          {lang === 'tr' ? 'Geri Al' : 'Undo'}
        </button>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto p-3 space-y-4">
        {/* AI Provider Segmented Selector */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[11px] text-cc-muted">
            <span>{lang === 'tr' ? 'AI Kurgu Motoru' : 'AI Edit Engine'}</span>
            {activeProvider === 'ollama' && (
              <button
                type="button"
                onClick={onOpenOllamaSettings}
                className="flex items-center gap-1 text-[10.5px] font-mono text-cc-secondary hover:text-cc-text transition-colors"
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    ollamaReachable ? 'bg-[#2FB37E]' : 'bg-[#E5A93C]'
                  }`}
                />
                <span>{ollamaReachable ? '11434 OK' : lang === 'tr' ? 'Ayarlar' : 'Setup'}</span>
                <Settings className="w-2.5 h-2.5" />
              </button>
            )}
          </div>
          <div className="grid grid-cols-4 gap-1 p-1 rounded-lg bg-cc-subtle border border-cc-border">
            {(['gemini', 'openai', 'claude', 'ollama'] as AiProviderId[]).map((pid) => {
              const st = aiProviders.find((p) => p.id === pid);
              const label =
                pid === 'gemini'
                  ? 'Gemini'
                  : pid === 'openai'
                    ? 'OpenAI'
                    : pid === 'claude'
                      ? 'Claude'
                      : 'Ollama';
              const active = activeProvider === pid;
              return (
                <button
                  key={pid}
                  type="button"
                  onClick={() => onSelectProvider(pid)}
                  title={st?.defaultModel || label}
                  className={`py-1 px-1 text-[10.5px] font-medium rounded-md transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-cc-surface text-cc-text font-semibold shadow-xs'
                      : 'text-cc-muted hover:text-cc-text'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Main Prompt Composer (Focal Anchor) */}
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <label htmlFor="cc-sidebar-prompt-input" className="font-medium text-cc-text">
              {lang === 'tr' ? 'Ne kurgulamak istersiniz?' : 'Describe your edit'}
            </label>
            <span className="text-[10px] text-cc-muted truncate max-w-[130px]">
              {selectedClip
                ? `${lang === 'tr' ? 'Hedef:' : 'Target:'} ${selectedClip.name}`
                : lang === 'tr'
                  ? 'Tüm zaman çizelgesi'
                  : 'Full timeline'}
            </span>
          </div>

          <textarea
            id="cc-sidebar-prompt-input"
            rows={4}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={
              lang === 'tr'
                ? 'Örn: Dikey 9:16 yap, sessizlikleri kes, Kodachrome renk ver, kalın sarı altyazı ekle ve küfürleri biple...'
                : 'e.g. Switch to 9:16 vertical, jump cut silences, apply Kodachrome grade, bold yellow captions, bleep profanity...'
            }
            className="w-full bg-cc-canvas border border-cc-border focus:border-cc-accent rounded-lg p-2.5 text-xs text-cc-text placeholder:text-cc-muted focus:outline-none resize-none leading-relaxed"
          />

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={!prompt.trim() || isApplying}
              onClick={handleSubmitAi}
              className="flex-1 flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg bg-cc-cta hover:bg-cc-cta-hover disabled:opacity-40 text-cc-cta-text text-xs font-semibold transition-colors whitespace-nowrap"
            >
              {isApplying ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Wand2 className="w-3.5 h-3.5" />
              )}
              <span>
                {isApplying
                  ? lang === 'tr'
                    ? 'Kurgulanıyor...'
                    : 'Editing...'
                  : lang === 'tr'
                    ? 'AI ile Kurgula'
                    : 'Apply AI Edit'}
              </span>
            </button>

            <button
              type="button"
              disabled={!prompt.trim() || isApplying}
              onClick={handleSubmitLocal}
              title={
                lang === 'tr'
                  ? 'API beklemeden anında yerel kurgu motoruyla uygula'
                  : 'Apply instantly with offline local parser'
              }
              className="flex items-center justify-center gap-1 py-2 px-2.5 rounded-lg bg-cc-subtle hover:bg-cc-hover disabled:opacity-40 border border-cc-border text-[11px] font-medium text-cc-text transition-colors whitespace-nowrap shrink-0"
            >
              <Zap className="w-3 h-3 text-cc-accent-ink" />
              <span>{lang === 'tr' ? 'Hızlı' : 'Instant'}</span>
            </button>
          </div>

          <div className="flex items-center justify-between text-[10px] text-cc-muted">
            <span className="flex items-center gap-1">
              <CornerDownLeft className="w-2.5 h-2.5" />
              {lang === 'tr' ? 'Ctrl+Enter ile hemen uygula' : 'Ctrl+Enter to run'}
            </span>
            {prompt.trim().length > 0 && (
              <button
                type="button"
                onClick={() => setPrompt('')}
                className="hover:text-cc-text transition-colors"
              >
                {lang === 'tr' ? 'Temizle' : 'Clear'}
              </button>
            )}
          </div>

          {/* Live Execution Feedback */}
          {lastSummary && !lastError && (
            <div className="px-2.5 py-2 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-500/30 text-[11px] text-emerald-800 dark:text-emerald-200 leading-snug">
              {lastSummary}
            </div>
          )}
          {lastError && (
            <div className="px-2.5 py-2 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-500/35 text-[11px] text-rose-800 dark:text-rose-200 leading-snug">
              {lastError}
            </div>
          )}
        </div>

        {/* Categorized One-Click Prompt Recipes */}
        <div className="pt-3 border-t border-cc-border space-y-2.5">
          <div className="flex items-center justify-between">
            <h3 className="text-[11px] font-semibold text-cc-text">
              {lang === 'tr' ? 'Hazır Kurgu Komutları' : 'Quick Edit Prompts'}
            </h3>
            <span className="text-[10px] font-mono tabular-nums text-cc-muted">
              {filteredRecipes.length}
            </span>
          </div>

          {/* Filter Tabs */}
          <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
            {(
              [
                { id: 'all', tr: 'Tümü', en: 'All' },
                { id: 'edit', tr: 'Kurgu', en: 'Cut' },
                { id: 'color', tr: 'Renk', en: 'Color' },
                { id: 'caption_audio', tr: 'Altyazı & Ses', en: 'Sub & Audio' },
                { id: 'social', tr: 'Sosyal', en: 'Social' },
              ] as const
            ).map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setRecipeCategory(cat.id)}
                className={`px-2 py-1 rounded-md text-[10.5px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                  recipeCategory === cat.id
                    ? 'bg-cc-accent-soft text-cc-accent-ink font-semibold'
                    : 'bg-cc-subtle text-cc-muted hover:text-cc-text'
                }`}
              >
                {lang === 'tr' ? cat.tr : cat.en}
              </button>
            ))}
          </div>

          <div className="space-y-1.5">
            {filteredRecipes.map((recipe) => {
              const recipePrompt = lang === 'tr' ? recipe.promptTr : recipe.promptEn;
              return (
                <div
                  key={recipe.id}
                  className="group rounded-lg border border-cc-border bg-cc-canvas/50 hover:border-cc-strong transition-colors p-2.5 flex items-start justify-between gap-2"
                >
                  <button
                    type="button"
                    onClick={() => setPrompt(recipePrompt)}
                    className="flex-1 min-w-0 text-left space-y-0.5"
                    title={
                      lang === 'tr'
                        ? 'Komutu düzenlemek için kutuya aktar'
                        : 'Load into prompt box to edit'
                    }
                  >
                    <p className="text-[11.5px] font-semibold text-cc-text leading-snug">
                      {lang === 'tr' ? recipe.titleTr : recipe.titleEn}
                    </p>
                    <p className="text-[10.5px] text-cc-muted leading-snug line-clamp-2">
                      {recipePrompt}
                    </p>
                    <p className="text-[10px] text-cc-secondary pt-0.5">
                      {lang === 'tr' ? recipe.metaTr : recipe.metaEn}
                    </p>
                  </button>

                  <button
                    type="button"
                    disabled={isApplying}
                    onClick={() => {
                      setPrompt(recipePrompt);
                      onRunAiPrompt(recipePrompt);
                    }}
                    title={lang === 'tr' ? 'Tek tıkla uygula' : 'Run immediately'}
                    className="p-1.5 rounded-md border border-cc-border bg-cc-surface hover:bg-cc-accent hover:border-cc-accent hover:text-[#051316] disabled:opacity-40 text-cc-secondary transition-colors shrink-0 mt-0.5"
                  >
                    <Play className="w-3 h-3 fill-current" />
                  </button>
                </div>
              );
            })}
          </div>
        </div>

        {/* Prompt Execution History */}
        {history.length > 0 && (
          <div className="pt-3 border-t border-cc-border space-y-2">
            <div className="flex items-center justify-between text-[11px]">
              <span className="flex items-center gap-1.5 font-semibold text-cc-text">
                <History className="w-3 h-3 text-cc-muted" />
                {lang === 'tr' ? 'Son Kurgu Komutları' : 'Recent Prompt Edits'}
              </span>
              <span className="text-[10px] font-mono tabular-nums text-cc-muted">
                {history.length}
              </span>
            </div>

            <div className="space-y-1.5">
              {history.slice(0, 6).map((item) => (
                <div
                  key={item.id}
                  className="p-2 rounded-lg border border-cc-border bg-cc-subtle/50 space-y-1"
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-[11px] font-medium text-cc-text leading-snug line-clamp-2">
                      {item.prompt}
                    </p>
                    <button
                      type="button"
                      disabled={isApplying}
                      onClick={() => {
                        setPrompt(item.prompt);
                        if (item.mode === 'local') {
                          onRunLocalPrompt(item.prompt);
                        } else {
                          onRunAiPrompt(item.prompt);
                        }
                      }}
                      title={lang === 'tr' ? 'Tekrar uygula' : 'Re-run prompt'}
                      className="p-1 rounded hover:bg-cc-hover text-cc-muted hover:text-cc-text transition-colors shrink-0"
                    >
                      <RotateCcw className="w-3 h-3" />
                    </button>
                  </div>
                  <div className="flex items-center gap-1.5 text-[10px] text-cc-muted font-mono tabular-nums">
                    <span>{item.providerLabel}</span>
                    <span aria-hidden="true">·</span>
                    <span>{item.timestamp}</span>
                  </div>
                  {item.summary && (
                    <p className="text-[10.5px] text-cc-secondary leading-snug">{item.summary}</p>
                  )}
                  {item.error && (
                    <p className="text-[10.5px] text-rose-600 dark:text-rose-400 leading-snug">
                      {item.error}
                    </p>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Secondary AI Studio Links */}
        <div className="pt-3 border-t border-cc-border space-y-1.5">
          <button
            type="button"
            onClick={onOpenTrailerStudio}
            className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg border border-cc-border bg-cc-surface hover:bg-cc-subtle text-xs font-medium text-cc-text transition-colors"
          >
            <span className="flex items-center gap-1.5 truncate">
              <Clapperboard className="w-3.5 h-3.5 text-cc-accent-ink shrink-0" />
              <span className="truncate">
                {lang === 'tr' ? 'Yönetmen & Çoklu Sahne Fragman' : 'Director & Multi-Scene Studio'}
              </span>
            </span>
          </button>
          <button
            type="button"
            onClick={onOpenMagicModal}
            className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg border border-cc-border bg-cc-surface hover:bg-cc-subtle text-xs font-medium text-cc-secondary hover:text-cc-text transition-colors"
          >
            <span className="flex items-center gap-1.5 truncate">
              <Terminal className="w-3.5 h-3.5 text-cc-muted shrink-0" />
              <span className="truncate">
                {lang === 'tr' ? 'MCP & bashcut Otomasyon Köprüsü' : 'MCP & bashcut Bridge'}
              </span>
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};
