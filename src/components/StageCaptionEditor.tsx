import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  EyeOff,
  Link2,
  RotateCcw,
  Scissors,
  SlidersHorizontal,
  Smile,
  Sparkles,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import type { CaptionStyle, CaptionWord, Language } from '../types/studio';
import { HARFIYEN_CAPTION_THEMES, VIRAL_STAGE_PRESET_IDS } from '../engine/trailerTemplateEngine';
import { sanitizeCaptionEffects } from '../engine/captionStyleV2';
import { detectCaptionLocale } from '../engine/captionLocale';
import { captionCardsFor } from '../engine/compositor';
import {
  VIRAL_HIGHLIGHT_SWATCHES,
  VIRAL_QUICK_EMOJIS,
  findActiveCaptionCardAtTime,
  type CaptionWordPatch,
} from '../engine/viralCaptionEditor';

export interface StageCaptionEditorProps {
  lang: Language;
  captions: CaptionWord[];
  captionStyle: CaptionStyle;
  currentTime: number;
  canvasWidth: number;
  canvasHeight: number;
  onUpdateWord: (wordId: string, patch: CaptionWordPatch) => void;
  onSplitWord: (wordId: string) => string | null;
  onMergeWordWithNext: (wordId: string) => void;
  onDeleteWord: (wordId: string) => void;
  onUpdateCaptionStyle: (patch: Partial<CaptionStyle>) => void;
  onAutoHighlightKeywords: () => void;
  onSeek: (timeSec: number) => void;
  onOpenFullInspector: () => void;
  onClose: () => void;
}

export const StageCaptionEditor: React.FC<StageCaptionEditorProps> = ({
  lang,
  captions,
  captionStyle,
  currentTime,
  canvasWidth,
  canvasHeight,
  onUpdateWord,
  onSplitWord,
  onMergeWordWithNext,
  onDeleteWord,
  onUpdateCaptionStyle,
  onAutoHighlightKeywords,
  onSeek,
  onOpenFullInspector,
  onClose,
}) => {
  const locale = useMemo(() => detectCaptionLocale(captions), [captions]);
  const activeCardInfo = useMemo(
    () => findActiveCaptionCardAtTime(captions, captionStyle, currentTime, canvasWidth, canvasHeight, locale),
    [captions, captionStyle, currentTime, canvasWidth, canvasHeight, locale]
  );

  const allCards = useMemo(() => {
    const active = captions.filter((w) => !w.cut);
    if (active.length === 0) return [];
    return captionCardsFor(active, captionStyle, canvasWidth, canvasHeight, locale).cards;
  }, [captions, captionStyle, canvasWidth, canvasHeight, locale]);

  const [selectedWordId, setSelectedWordId] = useState<string | null>(null);
  const [emojiTrayOpen, setEmojiTrayOpen] = useState(false);
  const [fineTuneOpen, setFineTuneOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const card = activeCardInfo?.card ?? [];

  // Keep selectedWordId valid whenever the active card changes (e.g. playhead stepped to next line)
  useEffect(() => {
    if (card.length === 0) {
      setSelectedWordId(null);
      return;
    }
    if (!selectedWordId || !card.some((w) => w.id === selectedWordId)) {
      setSelectedWordId(activeCardInfo?.activeWordId ?? card[0].id);
    }
  }, [card, activeCardInfo?.activeWordId, selectedWordId]);

  // Close cleanly on Escape
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const selectedWord = useMemo(
    () => card.find((w) => w.id === selectedWordId) ?? card[0] ?? null,
    [card, selectedWordId]
  );

  const stageThemes = useMemo(() => {
    const byId = new Map(HARFIYEN_CAPTION_THEMES.map((t) => [t.id, t]));
    return VIRAL_STAGE_PRESET_IDS.map((id) => byId.get(id)).filter(
      (t): t is NonNullable<typeof t> => Boolean(t)
    );
  }, []);

  // Dock away from the caption itself so the creator always sees live preview updates unobstructed
  const dockTop = (captionStyle.positionY ?? 80) >= 56;

  const stepCard = (delta: -1 | 1) => {
    if (!activeCardInfo || allCards.length <= 1) return;
    const nextIndex = Math.max(0, Math.min(allCards.length - 1, activeCardInfo.cardIndex + delta));
    const targetCard = allCards[nextIndex];
    if (targetCard && targetCard[0]) {
      onSeek(targetCard[0].startTime + 0.02);
      setSelectedWordId(targetCard[0].id);
    }
  };

  const selectWord = (word: CaptionWord, focusInput = false) => {
    setSelectedWordId(word.id);
    if (currentTime < word.startTime || currentTime > word.endTime) {
      onSeek(word.startTime + Math.min(0.04, Math.max(0.01, (word.endTime - word.startTime) * 0.25)));
    }
    if (focusInput) {
      requestAnimationFrame(() => {
        inputRef.current?.focus();
        inputRef.current?.select();
      });
    }
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && selectedWord) {
      e.preventDefault();
      const idx = card.findIndex((w) => w.id === selectedWord.id);
      if (idx >= 0) {
        const nextIdx = e.shiftKey ? idx - 1 : idx + 1;
        if (nextIdx >= 0 && nextIdx < card.length) {
          selectWord(card[nextIdx], true);
        } else if (!e.shiftKey && activeCardInfo && activeCardInfo.cardIndex + 1 < allCards.length) {
          stepCard(1);
        }
      }
    }
  };

  const isSelectedAutoEmphasized =
    selectedWord !== null && Boolean(activeCardInfo?.autoEmphasizedIds.has(selectedWord.id));
  const isSelectedHighlighted =
    selectedWord !== null &&
    (selectedWord.emphasis === true ||
      Boolean(selectedWord.highlightColor) ||
      (selectedWord.emphasis !== false && isSelectedAutoEmphasized));

  const toggleWordEmphasis = () => {
    if (!selectedWord) return;
    if (isSelectedHighlighted) {
      // Suppress both manual and auto emphasis cleanly
      onUpdateWord(selectedWord.id, {
        emphasis: isSelectedAutoEmphasized ? false : undefined,
        highlightColor: undefined,
      });
    } else {
      onUpdateWord(selectedWord.id, { emphasis: true });
    }
  };

  const toggleWordColor = (hex: string) => {
    if (!selectedWord) return;
    if (selectedWord.highlightColor?.toLowerCase() === hex.toLowerCase()) {
      onUpdateWord(selectedWord.id, { highlightColor: undefined });
    } else {
      onUpdateWord(selectedWord.id, { highlightColor: hex, emphasis: true });
    }
  };

  const hasNextWordInProject = useMemo(() => {
    if (!selectedWord) return false;
    const idx = captions.findIndex((w) => w.id === selectedWord.id);
    if (idx < 0) return false;
    return captions.slice(idx + 1).some((w) => !w.cut);
  }, [captions, selectedWord]);

  const semanticOn = captionStyle.effects?.layout?.lineBreak === 'semantic';
  const autoEmojiOn = Boolean(captionStyle.effects?.emphasis?.emoji);

  return (
    <div
      role="dialog"
      aria-label={lang === 'tr' ? 'Sahne Üzerinde Altyazı Düzenleyici' : 'On-Stage Caption Editor'}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      className={`absolute left-1/2 -translate-x-1/2 z-40 w-[min(436px,calc(100%-16px))] rounded-xl border border-cc-border bg-cc-elevated/96 backdrop-blur-md shadow-2xl text-cc-text transition-opacity ${
        dockTop ? 'top-2.5' : 'bottom-2.5'
      }`}
    >
      {/* Header Bar */}
      <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-cc-border">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-[11px] font-semibold tracking-tight text-cc-text whitespace-nowrap">
            {lang === 'tr' ? 'Altyazı Düzenle' : 'Edit Caption'}
          </span>
          {activeCardInfo && (
            <div className="flex items-center gap-0.5 text-[10px] font-mono tabular-nums text-cc-muted">
              <button
                type="button"
                onClick={() => stepCard(-1)}
                disabled={activeCardInfo.cardIndex <= 0}
                title={lang === 'tr' ? 'Önceki satır' : 'Previous line'}
                className="p-0.5 rounded hover:bg-cc-subtle disabled:opacity-30 transition-colors"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <span className="px-1">
                {activeCardInfo.cardIndex + 1} / {activeCardInfo.totalCards}
              </span>
              <button
                type="button"
                onClick={() => stepCard(1)}
                disabled={activeCardInfo.cardIndex >= activeCardInfo.totalCards - 1}
                title={lang === 'tr' ? 'Sonraki satır' : 'Next line'}
                className="p-0.5 rounded hover:bg-cc-subtle disabled:opacity-30 transition-colors"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={onOpenFullInspector}
            className="px-2 py-1 rounded text-[10px] font-medium text-cc-secondary hover:text-cc-text hover:bg-cc-subtle transition-colors whitespace-nowrap"
          >
            {lang === 'tr' ? 'Tüm Stil Ayarları' : 'Full Inspector'}
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label={lang === 'tr' ? 'Kapat' : 'Close'}
            className="p-1 rounded text-cc-muted hover:text-cc-text hover:bg-cc-subtle transition-colors"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Body */}
      <div className="p-3 space-y-2.5">
        {/* Fast One-Click Viral Preset Strip */}
        <div className="space-y-1">
          <div className="flex items-center justify-between text-[10px] text-cc-muted">
            <span>{lang === 'tr' ? 'Tek Tık Viral Stil' : 'One-Click Viral Style'}</span>
            <button
              type="button"
              onClick={onAutoHighlightKeywords}
              className="inline-flex items-center gap-1 text-[10px] font-medium text-[#E5A93C] hover:underline whitespace-nowrap"
            >
              <Sparkles className="w-3 h-3" />
              {lang === 'tr' ? 'Anahtar Kelimeleri Vurgula' : 'Auto-Highlight Keywords'}
            </button>
          </div>
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-thin">
            {stageThemes.map((theme) => {
              const isActive = captionStyle.presetId === theme.id;
              return (
                <button
                  key={theme.id}
                  type="button"
                  onClick={() => onUpdateCaptionStyle(theme.patch)}
                  className={`shrink-0 flex flex-col items-start gap-1 p-1.5 rounded-lg border text-left transition-colors ${
                    isActive
                      ? 'border-[#E5A93C] bg-cc-subtle'
                      : 'border-cc-border bg-cc-surface hover:border-cc-secondary/50'
                  }`}
                >
                  <div
                    style={{ backgroundColor: theme.previewBg }}
                    className="w-[74px] h-5 rounded px-1.5 flex items-center justify-center gap-0.5 text-[9px] font-extrabold tracking-tight overflow-hidden"
                  >
                    <span style={{ color: theme.previewText }}>VIRAL</span>
                    <span style={{ color: theme.previewAccent }}>POP</span>
                  </div>
                  <span className="text-[10px] font-medium text-cc-secondary whitespace-nowrap max-w-[74px] truncate">
                    {lang === 'tr' ? theme.labelTr : theme.labelEn}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Interactive Word Selector for Current On-Screen Line */}
        {card.length > 0 ? (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-1.5 p-2 rounded-lg bg-cc-surface border border-cc-border">
              {card.map((word) => {
                const isSel = selectedWord?.id === word.id;
                const isAuto = Boolean(activeCardInfo?.autoEmphasizedIds.has(word.id));
                const isEmph =
                  word.emphasis === true ||
                  Boolean(word.highlightColor) ||
                  (word.emphasis !== false && isAuto);
                const accentHex = word.highlightColor ?? captionStyle.effects?.emphasis?.color ?? captionStyle.activeColor;
                return (
                  <button
                    key={word.id}
                    type="button"
                    onClick={() => selectWord(word, true)}
                    className={`relative px-2 py-1 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                      isSel
                        ? 'bg-[#00CAE0]/18 text-cc-text ring-1 ring-[#00CAE0]'
                        : 'bg-cc-elevated text-cc-secondary hover:text-cc-text hover:bg-cc-subtle'
                    } ${word.censored ? 'line-through opacity-70' : ''}`}
                  >
                    <span>{word.text}</span>
                    {word.emoji && <span className="ml-1">{word.emoji}</span>}
                    {isEmph && (
                      <span
                        aria-hidden="true"
                        className="block h-[2px] w-full rounded-full mt-0.5"
                        style={{ backgroundColor: accentHex }}
                      />
                    )}
                  </button>
                );
              })}
            </div>

            {/* Selected Word Inline Controls */}
            {selectedWord && (
              <div className="space-y-2">
                <div className="flex items-center gap-1.5">
                  <input
                    ref={inputRef}
                    type="text"
                    value={selectedWord.text}
                    onChange={(e) => onUpdateWord(selectedWord.id, { text: e.target.value })}
                    onKeyDown={handleInputKeyDown}
                    placeholder={lang === 'tr' ? 'Kelime metni…' : 'Word text…'}
                    className="flex-1 min-w-0 h-8 px-2.5 rounded-lg bg-cc-surface border border-cc-border text-xs font-medium text-cc-text focus:outline-none focus:border-[#00CAE0]"
                  />

                  <button
                    type="button"
                    onClick={toggleWordEmphasis}
                    title={lang === 'tr' ? 'Anahtar kelime vurgusunu aç/kapat' : 'Toggle keyword highlight'}
                    className={`h-8 px-2 rounded-lg border text-[11px] font-medium inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 ${
                      isSelectedHighlighted
                        ? 'border-[#E5A93C] bg-[#E5A93C]/15 text-[#E5A93C]'
                        : 'border-cc-border bg-cc-surface text-cc-secondary hover:text-cc-text'
                    }`}
                  >
                    <Star className={`w-3.5 h-3.5 ${isSelectedHighlighted ? 'fill-current' : ''}`} />
                    {lang === 'tr' ? 'Vurgu' : 'Pop'}
                  </button>

                  <button
                    type="button"
                    onClick={() => setEmojiTrayOpen((v) => !v)}
                    title={lang === 'tr' ? 'Emoji ekle' : 'Add emoji'}
                    className={`h-8 px-2 rounded-lg border text-xs inline-flex items-center justify-center transition-colors shrink-0 ${
                      selectedWord.emoji || emojiTrayOpen
                        ? 'border-[#00CAE0] bg-[#00CAE0]/12 text-cc-text'
                        : 'border-cc-border bg-cc-surface text-cc-secondary hover:text-cc-text'
                    }`}
                  >
                    {selectedWord.emoji ? selectedWord.emoji : <Smile className="w-3.5 h-3.5" />}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      const secondId = onSplitWord(selectedWord.id);
                      if (secondId) setSelectedWordId(secondId);
                    }}
                    title={lang === 'tr' ? 'Kelimeyi ikiye böl' : 'Split word'}
                    className="h-8 w-8 rounded-lg border border-cc-border bg-cc-surface text-cc-secondary hover:text-cc-text inline-flex items-center justify-center transition-colors shrink-0"
                  >
                    <Scissors className="w-3.5 h-3.5" />
                  </button>

                  <button
                    type="button"
                    disabled={!hasNextWordInProject}
                    onClick={() => onMergeWordWithNext(selectedWord.id)}
                    title={lang === 'tr' ? 'Sonraki kelimeyle birleştir' : 'Merge with next word'}
                    className="h-8 w-8 rounded-lg border border-cc-border bg-cc-surface text-cc-secondary hover:text-cc-text disabled:opacity-35 inline-flex items-center justify-center transition-colors shrink-0"
                  >
                    <Link2 className="w-3.5 h-3.5" />
                  </button>

                  <button
                    type="button"
                    onClick={() => onUpdateWord(selectedWord.id, { censored: !selectedWord.censored })}
                    title={lang === 'tr' ? 'Sansürle / Biple' : 'Censor / Bleep'}
                    className={`h-8 w-8 rounded-lg border inline-flex items-center justify-center transition-colors shrink-0 ${
                      selectedWord.censored
                        ? 'border-rose-500/60 bg-rose-500/15 text-rose-400'
                        : 'border-cc-border bg-cc-surface text-cc-secondary hover:text-cc-text'
                    }`}
                  >
                    <EyeOff className="w-3.5 h-3.5" />
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      const idx = card.findIndex((w) => w.id === selectedWord.id);
                      const fallback = card[idx + 1] ?? card[idx - 1] ?? null;
                      onDeleteWord(selectedWord.id);
                      setSelectedWordId(fallback?.id ?? null);
                    }}
                    title={lang === 'tr' ? 'Kelimeyi sil' : 'Delete word'}
                    className="h-8 w-8 rounded-lg border border-cc-border bg-cc-surface text-cc-secondary hover:text-rose-400 hover:border-rose-500/50 inline-flex items-center justify-center transition-colors shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>

                {/* Per-Word Highlight Color Swatches */}
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[10px] text-cc-muted whitespace-nowrap">
                      {lang === 'tr' ? 'Kelime Rengi' : 'Word Color'}
                    </span>
                    <button
                      type="button"
                      onClick={() => onUpdateWord(selectedWord.id, { highlightColor: undefined })}
                      title={lang === 'tr' ? 'Tema rengi' : 'Theme default'}
                      className={`w-5 h-5 rounded-full border inline-flex items-center justify-center transition-transform hover:scale-110 ${
                        !selectedWord.highlightColor
                          ? 'border-cc-text bg-cc-subtle'
                          : 'border-cc-border bg-cc-surface'
                      }`}
                    >
                      <RotateCcw className="w-2.5 h-2.5 text-cc-muted" />
                    </button>
                    {VIRAL_HIGHLIGHT_SWATCHES.map((swatch) => {
                      const active = selectedWord.highlightColor?.toLowerCase() === swatch.hex.toLowerCase();
                      return (
                        <button
                          key={swatch.id}
                          type="button"
                          onClick={() => toggleWordColor(swatch.hex)}
                          title={lang === 'tr' ? swatch.labelTr : swatch.labelEn}
                          className={`w-5 h-5 rounded-full transition-transform hover:scale-110 ${
                            active ? 'ring-2 ring-offset-1 ring-offset-cc-elevated ring-white scale-110' : ''
                          }`}
                          style={{ backgroundColor: swatch.hex }}
                        />
                      );
                    })}
                  </div>

                  <button
                    type="button"
                    onClick={() => setFineTuneOpen((v) => !v)}
                    className="inline-flex items-center gap-1 text-[10px] font-medium text-cc-secondary hover:text-cc-text whitespace-nowrap"
                  >
                    <SlidersHorizontal className="w-3 h-3" />
                    {lang === 'tr' ? 'İnce Ayar' : 'Fine Tune'}
                    {fineTuneOpen ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                  </button>
                </div>

                {/* Optional Quick Emoji Picker Tray */}
                {emojiTrayOpen && (
                  <div className="flex flex-wrap items-center gap-1 p-1.5 rounded-lg bg-cc-surface border border-cc-border">
                    {VIRAL_QUICK_EMOJIS.map((em) => {
                      const active = selectedWord.emoji === em;
                      return (
                        <button
                          key={em}
                          type="button"
                          onClick={() => {
                            onUpdateWord(selectedWord.id, { emoji: active ? undefined : em });
                            setEmojiTrayOpen(false);
                          }}
                          className={`w-7 h-7 rounded-md text-sm inline-flex items-center justify-center transition-colors ${
                            active ? 'bg-[#00CAE0]/20 ring-1 ring-[#00CAE0]' : 'hover:bg-cc-subtle'
                          }`}
                        >
                          {em}
                        </button>
                      );
                    })}
                    {selectedWord.emoji && (
                      <button
                        type="button"
                        onClick={() => {
                          onUpdateWord(selectedWord.id, { emoji: undefined });
                          setEmojiTrayOpen(false);
                        }}
                        className="ml-auto px-2 h-7 rounded-md text-[10px] font-medium text-cc-muted hover:text-cc-text hover:bg-cc-subtle"
                      >
                        {lang === 'tr' ? 'Kaldır' : 'Clear'}
                      </button>
                    )}
                  </div>
                )}

                {/* Optional Collapsible Fine-Tune Drawer */}
                {fineTuneOpen && (
                  <div className="pt-2 border-t border-cc-border space-y-2">
                    {/* Word Timing Nudges */}
                    <div className="grid grid-cols-2 gap-2">
                      <div className="flex items-center justify-between gap-1 px-2 py-1 rounded bg-cc-surface border border-cc-border">
                        <span className="text-[10px] text-cc-muted">
                          {lang === 'tr' ? 'Başlangıç' : 'Start'}
                        </span>
                        <div className="flex items-center gap-1 font-mono tabular-nums text-[10px]">
                          <button
                            type="button"
                            onClick={() =>
                              onUpdateWord(selectedWord.id, {
                                startTime: Math.max(0, selectedWord.startTime - 0.05),
                              })
                            }
                            className="px-1 rounded hover:bg-cc-subtle text-cc-secondary"
                          >
                            −
                          </button>
                          <span className="text-cc-text">{selectedWord.startTime.toFixed(2)}s</span>
                          <button
                            type="button"
                            onClick={() =>
                              onUpdateWord(selectedWord.id, {
                                startTime: Math.min(selectedWord.endTime - 0.05, selectedWord.startTime + 0.05),
                              })
                            }
                            className="px-1 rounded hover:bg-cc-subtle text-cc-secondary"
                          >
                            +
                          </button>
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-1 px-2 py-1 rounded bg-cc-surface border border-cc-border">
                        <span className="text-[10px] text-cc-muted">
                          {lang === 'tr' ? 'Bitiş' : 'End'}
                        </span>
                        <div className="flex items-center gap-1 font-mono tabular-nums text-[10px]">
                          <button
                            type="button"
                            onClick={() =>
                              onUpdateWord(selectedWord.id, {
                                endTime: Math.max(selectedWord.startTime + 0.05, selectedWord.endTime - 0.05),
                              })
                            }
                            className="px-1 rounded hover:bg-cc-subtle text-cc-secondary"
                          >
                            −
                          </button>
                          <span className="text-cc-text">{selectedWord.endTime.toFixed(2)}s</span>
                          <button
                            type="button"
                            onClick={() =>
                              onUpdateWord(selectedWord.id, {
                                endTime: selectedWord.endTime + 0.05,
                              })
                            }
                            className="px-1 rounded hover:bg-cc-subtle text-cc-secondary"
                          >
                            +
                          </button>
                        </div>
                      </div>
                    </div>

                    {/* Quick Font Size + Words/Line + Toggles */}
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[10px]">
                      <div className="flex items-center gap-1">
                        <span className="text-cc-muted">{lang === 'tr' ? 'Boyut' : 'Size'}</span>
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateCaptionStyle({ fontSize: Math.max(24, (captionStyle.fontSize || 54) - 4) })
                          }
                          className="px-1.5 py-0.5 rounded border border-cc-border bg-cc-surface hover:bg-cc-subtle font-medium"
                        >
                          A−
                        </button>
                        <span className="font-mono tabular-nums w-6 text-center text-cc-secondary">
                          {captionStyle.fontSize}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateCaptionStyle({ fontSize: Math.min(110, (captionStyle.fontSize || 54) + 4) })
                          }
                          className="px-1.5 py-0.5 rounded border border-cc-border bg-cc-surface hover:bg-cc-subtle font-medium"
                        >
                          A+
                        </button>
                      </div>

                      <div className="flex items-center gap-1">
                        <span className="text-cc-muted">{lang === 'tr' ? 'Satır' : 'Words'}</span>
                        {[1, 2, 3, 4].map((count) => (
                          <button
                            key={count}
                            type="button"
                            onClick={() =>
                              onUpdateCaptionStyle({
                                wordsPerLine: count,
                                effects: sanitizeCaptionEffects({
                                  ...captionStyle.effects,
                                  layout: undefined,
                                }),
                              })
                            }
                            className={`w-5 h-5 rounded text-[10px] font-mono tabular-nums border transition-colors ${
                              !semanticOn && captionStyle.wordsPerLine === count
                                ? 'border-[#E5A93C] bg-[#E5A93C]/15 text-[#E5A93C]'
                                : 'border-cc-border bg-cc-surface text-cc-secondary hover:text-cc-text'
                            }`}
                          >
                            {count}
                          </button>
                        ))}
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateCaptionStyle({
                              effects: sanitizeCaptionEffects({
                                ...captionStyle.effects,
                                layout: semanticOn ? undefined : { lineBreak: 'semantic', maxLines: 2 },
                              }),
                            })
                          }
                          className={`px-2 py-0.5 rounded border transition-colors whitespace-nowrap ${
                            semanticOn
                              ? 'border-[#00CAE0] bg-[#00CAE0]/15 text-cc-text'
                              : 'border-cc-border bg-cc-surface text-cc-secondary hover:text-cc-text'
                          }`}
                        >
                          {lang === 'tr' ? 'Akıllı Satır' : 'Smart Wrap'}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateCaptionStyle({
                              effects: sanitizeCaptionEffects({
                                ...captionStyle.effects,
                                emphasis: {
                                  ...(captionStyle.effects?.emphasis ?? { scale: 1.12, maxPerLine: 1 }),
                                  enabled: true,
                                  emoji: !autoEmojiOn,
                                },
                              }),
                            })
                          }
                          className={`px-2 py-0.5 rounded border transition-colors whitespace-nowrap ${
                            autoEmojiOn
                              ? 'border-[#E5A93C] bg-[#E5A93C]/15 text-[#E5A93C]'
                              : 'border-cc-border bg-cc-surface text-cc-secondary hover:text-cc-text'
                          }`}
                        >
                          {lang === 'tr' ? 'Oto Emoji' : 'Auto Emoji'}
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        ) : (
          <p className="text-[11px] text-cc-muted py-2 text-center">
            {lang === 'tr'
              ? 'Bu anda düzenlenecek altyazı kelimesi bulunamadı.'
              : 'No caption words available at this moment.'}
          </p>
        )}
      </div>
    </div>
  );
};
