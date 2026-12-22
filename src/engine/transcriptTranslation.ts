// Asking a model to translate a transcript. Used by the server and by the direct Ollama path,
// so both follow the same rules: every sentence says how long its translation may be, and a
// sentence the model skips is asked for again and then reported, never filled with its
// neighbour's text or the source text.

export interface TranslationItem {
  text: string;
  startTime: number;
  endTime: number;
  speakerId?: string;
  previousTranslation?: string;
}

/** Characters a voice comfortably reads in a second. */
const CHARS_PER_SEC: Record<string, number> = { ja: 7, zh: 5, ko: 7.5 };
const DEFAULT_CHARS_PER_SEC = 15;
/** Sentences in one translation request to the server: about three hours of speech. */
export const MAX_TRANSLATION_ITEMS = 3000;
const BATCH_ITEMS = 40;
const BATCH_CHARS = 6000;
const CONTEXT_ITEMS = 3;
const PARALLEL_BATCHES = 3;
/** Asked to shorten only when clearly over; a small overrun is absorbed by the voice's speed. */
const TOO_LONG = 1.2;

/** Longest translation that fits the time before the next line starts. */
export function translationBudgets(items: TranslationItem[], targetLang: string): number[] {
  const cps = CHARS_PER_SEC[targetLang] ?? DEFAULT_CHARS_PER_SEC;
  return items.map((it, i) => {
    const next = items[i + 1]?.startTime ?? it.endTime + 1;
    const until = Math.max(it.endTime, Math.min(next, it.endTime + 1));
    return Math.max(8, Math.round(Math.max(0.3, until - it.startTime) * cps));
  });
}

export const TRANSLATION_SYSTEM_PROMPT = `You are a professional translator for film subtitles and dubbing.
Translate every item into the target language so that it sounds like something a native speaker would say, not like a word-for-word translation.
- The items are consecutive sentences of one recording. Use the ones around an item, and the context, to get meaning, pronouns and tone right.
- Return exactly one translation for each index you are given. Never skip, merge, split or reorder items, and never move words to another item.
- The translation is read aloud in the time the original takes. Keep it within maxChars when you can do so without losing meaning; prefer a shorter natural wording to a literal one.
- Keep names, brands and numbers correct. Translate the same term the same way every time.
Return strictly valid JSON: {"translations":[{"index":0,"text":"..."}]}`;

type AskModel = (systemPrompt: string, userPrompt: string) => Promise<Record<string, unknown>>;

/** Translations by index. Entries without a valid requested index are ignored, never guessed by position. */
export function readTranslations(json: Record<string, unknown>, wanted: number[]): Map<number, string> {
  const allowed = new Set(wanted);
  const out = new Map<number, string>();
  const list = Array.isArray(json.translations) ? (json.translations as unknown[]) : [];
  for (const entry of list) {
    const e = entry as { index?: unknown; text?: unknown } | null;
    if (!e || typeof e.text !== 'string' || !e.text.trim()) continue;
    const index = typeof e.index === 'string' && e.index.trim() ? Number(e.index) : e.index;
    if (typeof index === 'number' && allowed.has(index) && !out.has(index)) out.set(index, e.text.trim());
  }
  return out;
}

function batchIndexes(items: TranslationItem[]): number[][] {
  const batches: number[][] = [];
  let cur: number[] = [];
  let chars = 0;
  items.forEach((it, i) => {
    if (cur.length > 0 && (cur.length >= BATCH_ITEMS || chars + it.text.length > BATCH_CHARS)) {
      batches.push(cur);
      cur = [];
      chars = 0;
    }
    cur.push(i);
    chars += it.text.length;
  });
  if (cur.length > 0) batches.push(cur);
  return batches;
}

/**
 * Translates every item. `texts[i]` is null when the model did not translate item i even
 * after a second request, so the caller can say so. Throws when nothing was translated.
 */
export async function translateItems(args: {
  items: TranslationItem[];
  /** Names shown to the model, e.g. "Turkish". */
  sourceName: string;
  targetName: string;
  /** Language code, for the length limits. */
  targetLang: string;
  ask: AskModel;
}): Promise<{ texts: Array<string | null>; missing: number[] }> {
  const { items, sourceName, targetName, targetLang, ask } = args;
  const budgets = translationBudgets(items, targetLang);
  const texts: Array<string | null> = items.map(() => null);
  let lastError: unknown;

  const describe = (i: number) => ({
    index: i,
    text: items[i].text,
    maxChars: budgets[i],
    ...(items[i].speakerId ? { speaker: items[i].speakerId } : {}),
    ...(items[i].previousTranslation ? { previousTranslation: items[i].previousTranslation } : {}),
  });

  const request = async (indexes: number[]) => {
    const first = indexes[0];
    const last = indexes[indexes.length - 1];
    const before = items.slice(Math.max(0, first - CONTEXT_ITEMS), first).map((it) => it.text);
    const after = items.slice(last + 1, last + 1 + CONTEXT_ITEMS).map((it) => it.text);
    const refresh = indexes.some((i) => items[i].previousTranslation);
    const json = await ask(
      TRANSLATION_SYSTEM_PROMPT,
      `Source language: ${sourceName}\nTarget language: ${targetName}\n${
        refresh ? 'Where previousTranslation is given, write a fresh, more natural wording.\n' : ''
      }${before.length > 0 ? `Context before (do not translate): ${JSON.stringify(before)}\n` : ''}${
        after.length > 0 ? `Context after (do not translate): ${JSON.stringify(after)}\n` : ''
      }\nTranslate these ${indexes.length} items:\n${JSON.stringify(indexes.map(describe))}`
    );
    for (const [i, text] of readTranslations(json, indexes)) texts[i] = text;
  };

  const shorten = async (indexes: number[]) => {
    const json = await ask(
      TRANSLATION_SYSTEM_PROMPT,
      `Target language: ${targetName}\nThese translations are too long to be read aloud in the time they have. Rewrite each one in ${targetName} within maxChars characters. Keep the meaning, drop filler and repetition, and keep it natural.\n${JSON.stringify(
        indexes.map((i) => ({ index: i, original: items[i].text, translation: texts[i], maxChars: budgets[i] }))
      )}`
    );
    for (const [i, text] of readTranslations(json, indexes)) {
      if (text.length < (texts[i]?.length ?? 0)) texts[i] = text;
    }
  };

  const attempt = async (indexes: number[]) => {
    try {
      await request(indexes);
      return true;
    } catch (err) {
      lastError = err;
      return false;
    }
  };

  const runBatch = async (indexes: number[]) => {
    const answered = await attempt(indexes);
    const missing = indexes.filter((i) => texts[i] === null);
    if (missing.length > 0) {
      // A failed answer is often one that was cut off, so the second try is in two halves.
      const half = Math.ceil(missing.length / 2);
      const again = answered || missing.length < 4 ? [missing] : [missing.slice(0, half), missing.slice(half)];
      for (const part of again) await attempt(part);
    }
    const long = indexes.filter((i) => (texts[i]?.length ?? 0) > budgets[i] * TOO_LONG);
    if (long.length > 0) {
      // Shortening is a bonus: the longer translation is still right if it fails.
      await shorten(long).catch(() => undefined);
    }
  };

  const queue = batchIndexes(items);
  await Promise.all(
    Array.from({ length: Math.min(PARALLEL_BATCHES, queue.length) }, async () => {
      for (let batch = queue.shift(); batch; batch = queue.shift()) {
        await runBatch(batch);
        // Nothing came back at all (no key, no quota): more requests would fail the same way.
        if (texts.every((t) => t === null)) return;
      }
    })
  );

  const missing = texts.flatMap((t, i) => (t === null ? [i] : []));
  if (items.length > 0 && missing.length === items.length) {
    throw lastError instanceof Error ? lastError : new Error('The model returned no translation.');
  }
  return { texts, missing };
}
