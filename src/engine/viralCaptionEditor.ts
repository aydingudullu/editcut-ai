import type { CaptionStyle, CaptionWord } from '../types/studio';
import { pickActiveCaptionCard, pickEmphasisWords } from './captionLayout';
import type { CaptionCaseLocale } from './captionLocale';
import { captionCardsFor } from './compositor';

export interface ViralHighlightSwatch {
  id: string;
  hex: string;
  labelTr: string;
  labelEn: string;
}

export const VIRAL_HIGHLIGHT_SWATCHES: ViralHighlightSwatch[] = [
  { id: 'yellow', hex: '#FACC15', labelTr: 'Altın Sarı', labelEn: 'Viral Yellow' },
  { id: 'green', hex: '#22C55E', labelTr: 'Neon Yeşil', labelEn: 'Pop Green' },
  { id: 'cyan', hex: '#38BDF8', labelTr: 'Elektrik Mavi', labelEn: 'Electric Sky' },
  { id: 'pink', hex: '#F472B6', labelTr: 'Canlı Pembe', labelEn: 'Hot Pink' },
  { id: 'orange', hex: '#FB923C', labelTr: 'Turuncu', labelEn: 'Punch Orange' },
  { id: 'red', hex: '#EF4444', labelTr: 'Kırmızı', labelEn: 'Alert Red' },
];

export const VIRAL_QUICK_EMOJIS: string[] = [
  '🔥',
  '⚡',
  '💰',
  '🚀',
  '💡',
  '🎯',
  '🤯',
  '❤️',
  '😂',
  '✅',
  '⚠️',
  '👀',
];

export interface ActiveCaptionCardResult {
  card: CaptionWord[];
  cardIndex: number;
  totalCards: number;
  activeWordId: string | null;
  autoEmphasizedIds: Set<string>;
}

/**
 * Resolve the exact caption card visible on the preview stage at `timeSec`.
 * Falls back to the nearest card if paused in a brief gap between lines.
 */
export function findActiveCaptionCardAtTime(
  captions: CaptionWord[],
  style: CaptionStyle,
  timeSec: number,
  width = 1080,
  height = 1920,
  locale?: CaptionCaseLocale
): ActiveCaptionCardResult | null {
  const activeCaptions = captions.filter((w) => !w.cut);
  if (activeCaptions.length === 0) return null;

  const { cards, emphasis } = captionCardsFor(activeCaptions, style, width, height, locale);
  if (cards.length === 0) return null;

  let card = pickActiveCaptionCard(cards, timeSec);
  if (!card) {
    // Pick nearest card by distance to [first.startTime, last.endTime]
    let bestDist = Infinity;
    for (const candidate of cards) {
      if (candidate.length === 0) continue;
      const start = candidate[0].startTime;
      const end = candidate[candidate.length - 1].endTime;
      const dist = timeSec < start ? start - timeSec : timeSec > end ? timeSec - end : 0;
      if (dist < bestDist) {
        bestDist = dist;
        card = candidate;
      }
    }
  }
  if (!card || card.length === 0) return null;

  const cardIndex = cards.indexOf(card);
  const spokenWord =
    card.find((w) => timeSec >= w.startTime && timeSec <= w.endTime + 0.04) ??
    card.reduce((nearest, w) => {
      const distW = Math.abs((w.startTime + w.endTime) / 2 - timeSec);
      const distN = Math.abs((nearest.startTime + nearest.endTime) / 2 - timeSec);
      return distW < distN ? w : nearest;
    }, card[0]);

  return {
    card,
    cardIndex: cardIndex >= 0 ? cardIndex : 0,
    totalCards: cards.length,
    activeWordId: spokenWord?.id ?? card[0].id,
    autoEmphasizedIds: emphasis,
  };
}

export type CaptionWordPatch = Partial<
  Pick<
    CaptionWord,
    'text' | 'startTime' | 'endTime' | 'emphasis' | 'highlightColor' | 'emoji' | 'censored' | 'cut'
  >
>;

/** Immutable word-level update with safe timing clamps (min 0.05s duration). */
export function updateCaptionWordInList(
  captions: CaptionWord[],
  wordId: string,
  patch: CaptionWordPatch
): CaptionWord[] {
  return captions.map((w) => {
    if (w.id !== wordId) return w;
    const nextStart = patch.startTime !== undefined ? Math.max(0, Number(patch.startTime.toFixed(3))) : w.startTime;
    const rawEnd = patch.endTime !== undefined ? Number(patch.endTime.toFixed(3)) : w.endTime;
    const nextEnd = Math.max(nextStart + 0.05, rawEnd);
    const merged: CaptionWord = {
      ...w,
      ...patch,
      startTime: nextStart,
      endTime: Number(nextEnd.toFixed(3)),
    };
    if ('highlightColor' in patch && !patch.highlightColor) {
      delete merged.highlightColor;
    }
    if ('emoji' in patch && !patch.emoji) {
      delete merged.emoji;
    }
    if ('emphasis' in patch && patch.emphasis === undefined) {
      delete merged.emphasis;
    }
    return merged;
  });
}

/**
 * Split a caption word into two sequential words.
 * If the text contains whitespace (e.g. an edited multi-word token), splits on whitespace;
 * otherwise splits cleanly near the midpoint so the creator can edit each half independently.
 */
export function splitCaptionWordInList(
  captions: CaptionWord[],
  wordId: string,
  idFactory: () => string = () => `cw_split_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
): { captions: CaptionWord[]; secondWordId: string | null } {
  const idx = captions.findIndex((w) => w.id === wordId);
  if (idx < 0) return { captions, secondWordId: null };

  const target = captions[idx];
  const trimmed = target.text.trim();
  let firstText: string;
  let secondText: string;

  const whitespaceParts = trimmed.split(/\s+/).filter(Boolean);
  if (whitespaceParts.length >= 2) {
    const splitAt = Math.ceil(whitespaceParts.length / 2);
    firstText = whitespaceParts.slice(0, splitAt).join(' ');
    secondText = whitespaceParts.slice(splitAt).join(' ');
  } else if (trimmed.length >= 2) {
    const mid = Math.ceil(trimmed.length / 2);
    firstText = trimmed.slice(0, mid);
    secondText = trimmed.slice(mid);
  } else {
    firstText = trimmed || '…';
    secondText = trimmed || '…';
  }

  const totalDur = Math.max(0.1, target.endTime - target.startTime);
  const ratio = Math.max(0.25, Math.min(0.75, firstText.length / Math.max(1, firstText.length + secondText.length)));
  const splitTime = Number((target.startTime + totalDur * ratio).toFixed(3));
  const endTime = Number(Math.max(splitTime + 0.05, target.endTime).toFixed(3));

  const firstWord: CaptionWord = {
    ...target,
    text: firstText,
    endTime: splitTime,
  };
  const secondId = idFactory();
  const secondWord: CaptionWord = {
    ...target,
    id: secondId,
    text: secondText,
    startTime: splitTime,
    endTime,
    emoji: undefined,
  };

  const next = [...captions.slice(0, idx), firstWord, secondWord, ...captions.slice(idx + 1)];
  return { captions: next, secondWordId: secondId };
}

/** Merge a caption word with the immediately following non-cut word. */
export function mergeCaptionWordWithNextInList(
  captions: CaptionWord[],
  wordId: string
): { captions: CaptionWord[]; merged: boolean } {
  const idx = captions.findIndex((w) => w.id === wordId);
  if (idx < 0) return { captions, merged: false };

  let nextIdx = -1;
  for (let i = idx + 1; i < captions.length; i++) {
    if (!captions[i].cut) {
      nextIdx = i;
      break;
    }
  }
  if (nextIdx < 0) return { captions, merged: false };

  const curr = captions[idx];
  const nextWord = captions[nextIdx];
  const mergedWord: CaptionWord = {
    ...curr,
    text: `${curr.text.trim()} ${nextWord.text.trim()}`.trim(),
    endTime: Number(Math.max(curr.endTime, nextWord.endTime).toFixed(3)),
    emphasis: curr.emphasis ?? nextWord.emphasis,
    highlightColor: curr.highlightColor ?? nextWord.highlightColor,
    emoji: curr.emoji ?? nextWord.emoji,
  };

  const nextList = captions
    .map((w, i) => (i === idx ? mergedWord : w))
    .filter((_, i) => i !== nextIdx);

  return { captions: nextList, merged: true };
}

/** Delete a single caption word cleanly by id. */
export function deleteCaptionWordInList(captions: CaptionWord[], wordId: string): CaptionWord[] {
  return captions.filter((w) => w.id !== wordId);
}

/**
 * One-click smart viral keyword booster: picks the strongest keyword in each card
 * and marks it with `emphasis: true` (respecting any explicit `emphasis: false` overrides).
 */
export function applySmartKeywordHighlights(
  captions: CaptionWord[],
  style: CaptionStyle,
  width = 1080,
  height = 1920,
  locale?: CaptionCaseLocale,
  maxPerLine = 1
): { captions: CaptionWord[]; highlightedCount: number } {
  const active = captions.filter((w) => !w.cut);
  if (active.length === 0) return { captions, highlightedCount: 0 };

  const { cards } = captionCardsFor(active, style, width, height, locale);
  const picked = pickEmphasisWords(cards, Math.max(1, maxPerLine), locale);

  let highlightedCount = 0;
  const next = captions.map((w) => {
    if (w.cut || w.emphasis === false) return w;
    if (picked.has(w.id)) {
      highlightedCount++;
      return { ...w, emphasis: true };
    }
    return w;
  });

  return { captions: next, highlightedCount };
}

/** Clear all per-word manual emphasis, highlightColor, and emoji overrides. */
export function clearManualWordHighlights(captions: CaptionWord[]): CaptionWord[] {
  return captions.map((w) => {
    if (w.emphasis === undefined && w.highlightColor === undefined && w.emoji === undefined) {
      return w;
    }
    const clean: CaptionWord = { ...w };
    delete clean.emphasis;
    delete clean.highlightColor;
    delete clean.emoji;
    return clean;
  });
}
