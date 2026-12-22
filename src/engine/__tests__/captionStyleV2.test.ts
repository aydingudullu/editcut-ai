import { describe, expect, it } from 'vitest';
import {
  CAPTION_STYLE_SCHEMA,
  entryState,
  gradientPoints,
  parseCaptionStyle,
  sanitizeCaptionEffects,
  sanitizeCaptionLook,
  serializeCaptionStyle,
  springProgress,
} from '../captionStyleV2';
import {
  defaultCharsPerLine,
  emojiForWord,
  emphasisScore,
  pickEmphasisWords,
  semanticLineBreak,
  subtitleGroupingFor,
} from '../captionLayout';
import { exportToSRT } from '../harfiyenEngine';
import { HARFIYEN_CAPTION_THEMES } from '../trailerTemplateEngine';
import { captionCardsFor, renderStudioFrame, resolveCaptionSpeaker } from '../compositor';
import {
  DEFAULT_CAPTION_STYLE,
  DEFAULT_CROP_FRAME,
  type CaptionStyle,
  type CaptionWord,
  type SpeakerProfile,
} from '../../types/studio';
import { normalizeLoadedProject } from '../../app/projectFactory';

/** Words with speech-like timing: longer words take longer, punctuation adds a pause. */
function speak(text: string): CaptionWord[] {
  let t = 0;
  return text.split(' ').map((w, i) => {
    const d = 0.08 * w.length + 0.12;
    const pause = /[.!?]$/.test(w) ? 0.45 : /,$/.test(w) ? 0.2 : 0.04;
    const word: CaptionWord = { id: `w${i}`, text: w, startTime: t, endTime: t + d, censored: false };
    t += d + pause;
    return word;
  });
}

const cardText = (cards: CaptionWord[][]) => cards.map((c) => c.map((w) => w.text).join(' '));

describe('sanitizeCaptionEffects', () => {
  it('drops invalid layers and clamps numbers', () => {
    const fx = sanitizeCaptionEffects({
      fill: { type: 'gradient', angle: 999, stops: [{ offset: 2, color: '#fff' }, { offset: -1, color: 'red' }] },
      strokes: [
        { color: '#000', width: 100 },
        { color: 'javascript:alert(1)', width: 4 },
        { color: '#F00', width: 0 },
      ],
      shadows: [{ color: 'rgba(0,0,0,0.5)', blur: 500, offsetX: -99, offsetY: '3' }],
      wordBox: { mode: 'active', color: 'nope', opacity: 4 },
      active: { scale: 9, lift: 0 },
      inactiveOpacity: -1,
      entry: { type: 'explode' },
      emphasis: { enabled: true, maxPerLine: 10 },
      layout: { lineBreak: 'semantic', maxCharsPerLine: 3, maxLines: 9 },
      unknown: { a: 1 },
    });
    // A gradient needs two valid colors; "red" is not accepted, so the fill is dropped.
    expect(fx?.fill).toBeUndefined();
    expect(fx?.strokes).toEqual([{ color: '#000', width: 24 }]);
    expect(fx?.shadows).toEqual([{ color: 'rgba(0,0,0,0.5)', blur: 48, offsetX: -24, offsetY: 3 }]);
    expect(fx?.wordBox).toMatchObject({ mode: 'active', color: '#FACC15', opacity: 1 });
    expect(fx?.active).toMatchObject({ scale: 2 });
    expect(fx?.inactiveOpacity).toBe(0);
    expect(fx?.entry).toBeUndefined();
    expect(fx?.emphasis?.maxPerLine).toBe(3);
    expect(fx?.layout).toEqual({ lineBreak: 'semantic', maxCharsPerLine: 8, maxLines: 3 });
    expect(fx).not.toHaveProperty('unknown');
  });

  it('keeps a valid gradient sorted by offset', () => {
    const fx = sanitizeCaptionEffects({
      fill: {
        type: 'gradient',
        angle: 45,
        stops: [
          { offset: 1, color: '#60A5FA' },
          { offset: 0, color: '#F472B6' },
        ],
      },
    });
    expect(fx?.fill).toEqual({
      type: 'gradient',
      angle: 45,
      stops: [
        { offset: 0, color: '#F472B6' },
        { offset: 1, color: '#60A5FA' },
      ],
    });
  });

  it('returns undefined when nothing useful is left', () => {
    expect(sanitizeCaptionEffects(null)).toBeUndefined();
    expect(sanitizeCaptionEffects({ inactiveOpacity: 1, active: { scale: 1, lift: 0 } })).toBeUndefined();
    expect(sanitizeCaptionEffects({ layout: { lineBreak: 'words' } })).toBeUndefined();
  });
});

describe('caption style files', () => {
  it('round-trips the look and leaves project behaviour out', () => {
    const style: CaptionStyle = {
      ...DEFAULT_CAPTION_STYLE,
      ...HARFIYEN_CAPTION_THEMES.find((t) => t.id === 'gradient_glow')!.patch,
      censorMode: 'bar',
      customProfanity: ['secret'],
    };
    const json = serializeCaptionStyle(style, 'My glow');
    const data = JSON.parse(json);
    expect(data.schema).toBe(CAPTION_STYLE_SCHEMA);
    expect(data.version).toBe(2);
    expect(data.style).not.toHaveProperty('censorMode');
    expect(data.style).not.toHaveProperty('customProfanity');

    const parsed = parseCaptionStyle(json);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.name).toBe('My glow');
    expect(parsed.patch.effects).toEqual(style.effects);
    expect(parsed.patch.fontFamily).toBe(style.fontFamily);
  });

  it('accepts a bare v1 style object and clears old effects', () => {
    const res = parseCaptionStyle(JSON.stringify({ fontWeight: 650, textColor: '#123456', animation: 'pop' }));
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.patch).toEqual({ fontWeight: 700, textColor: '#123456', animation: 'pop', effects: undefined });
    expect('effects' in res.patch).toBe(true);
  });

  it('rejects broken, foreign and newer files', () => {
    expect(parseCaptionStyle('{')).toEqual({ ok: false, error: 'invalid_json' });
    expect(parseCaptionStyle('[]')).toEqual({ ok: false, error: 'wrong_schema' });
    expect(parseCaptionStyle(JSON.stringify({ schema: 'other', style: {} }))).toEqual({
      ok: false,
      error: 'wrong_schema',
    });
    expect(
      parseCaptionStyle(JSON.stringify({ schema: CAPTION_STYLE_SCHEMA, version: 3, style: { italic: true } }))
    ).toEqual({ ok: false, error: 'newer_version' });
    expect(parseCaptionStyle(JSON.stringify({ hello: 'world' }))).toEqual({ ok: false, error: 'empty' });
  });

  it('refuses font names that could break the canvas font string', () => {
    expect(sanitizeCaptionLook({ fontFamily: 'Inter", serif; x' })).toEqual({});
    expect(sanitizeCaptionLook({ fontFamily: 'Bricolage Grotesque' })).toEqual({
      fontFamily: 'Bricolage Grotesque',
    });
  });

  it('clears invalid effects when a project is opened', () => {
    const project = normalizeLoadedProject({
      captionStyle: { ...DEFAULT_CAPTION_STYLE, effects: { strokes: 'oops', inactiveOpacity: 0.4 } },
    } as never, 'en');
    expect(project.captionStyle.effects).toEqual({ inactiveOpacity: 0.4 });
  });
});

describe('spring and entry', () => {
  it('starts at 0, overshoots with bounce and settles at 1', () => {
    expect(springProgress(0, 0.3)).toBe(0);
    const samples = Array.from({ length: 60 }, (_, i) => springProgress(i * 0.01, 0.3, 0.5));
    expect(Math.max(...samples)).toBeGreaterThan(1.02);
    expect(springProgress(0.75, 0.3, 0.5)).toBe(1);
    const critical = Array.from({ length: 60 }, (_, i) => springProgress(i * 0.01, 0.3, 0));
    expect(Math.max(...critical)).toBeLessThanOrEqual(1);
  });

  it('staggers words in order', () => {
    const entry = { type: 'spring' as const, duration: 0.3, stagger: 0.1, bounce: 0.3 };
    const first = entryState(entry, 0.12, 0);
    const third = entryState(entry, 0.12, 2);
    expect(first.alpha).toBeGreaterThan(0);
    expect(third.alpha).toBe(0);
    expect(entryState(entry, 2, 2)).toEqual({ scale: 1, alpha: 1, offsetEm: 0 });
  });

  it('points a 90 degree gradient left to right', () => {
    expect(gradientPoints(90, 10, 0, 100, 20)).toEqual([10, 10, 110, 10]);
    const [, y0, , y1] = gradientPoints(180, 0, 0, 100, 20);
    expect(y0).toBeCloseTo(0);
    expect(y1).toBeCloseTo(20);
  });
});

describe('semantic line breaking', () => {
  it('ends cards at sentences and clauses and keeps Turkish postpositions attached', () => {
    const words = speak(
      'Bugün size en büyük hatamı anlatacağım. Üç yıl boyunca para kazanmak için yanlış şeylere odaklandım, ama sonra her şey değişti çünkü bir fikir buldum.'
    );
    const cards = cardText(semanticLineBreak(words, { maxCharsPerLine: 22, maxLines: 2 }, 'tr'));
    expect(cards[0]).toBe('Bugün size en büyük hatamı anlatacağım.');
    for (const c of cards) {
      expect(c.length).toBeLessThanOrEqual(44);
      expect(c.split(' ').length).toBeGreaterThan(1); // no orphan words
      expect(c).not.toMatch(/^(için|ile|gibi)\b/);
      expect(c).not.toMatch(/\b(bir|en|çok)$/);
    }
    expect(cards.join(' ')).toBe(words.map((w) => w.text).join(' '));
  });

  it('never runs a card across a long pause or a speaker change', () => {
    const words = speak('one two three four five six');
    words[3].startTime += 1.2;
    words[3].endTime += 1.2;
    words[4].startTime += 1.2;
    words[4].endTime += 1.2;
    words[5].startTime += 1.2;
    words[5].endTime += 1.2;
    words[5].speakerId = 'b';
    words[4].speakerId = 'a';
    const cards = cardText(semanticLineBreak(words, { maxCharsPerLine: 40, maxLines: 2 }));
    expect(cards).toEqual(['one two three', 'four five', 'six']);
  });

  it('respects the character budget except for a single long word', () => {
    const words = speak('supercalifragilisticexpialidocious is long and the rest of this sentence keeps going on and on');
    const cards = semanticLineBreak(words, { maxCharsPerLine: 12, maxLines: 1 });
    for (const card of cards) {
      const len = card.map((w) => w.text).join(' ').length;
      if (card.length > 1) expect(len).toBeLessThanOrEqual(12);
    }
  });

  it('picks row length from the canvas shape', () => {
    expect(defaultCharsPerLine(720, 1280)).toBe(22);
    expect(defaultCharsPerLine(1080, 1080)).toBe(30);
    expect(defaultCharsPerLine(1920, 1080)).toBe(42);
  });
});

describe('keyword emphasis', () => {
  it('picks numbers and strong words, not filler', () => {
    const words = speak('You need 100 videos before anything works, and most people quit at 10.');
    const cards = semanticLineBreak(words, { maxCharsPerLine: 22, maxLines: 2 });
    const picked = [...pickEmphasisWords(cards, 1)].map((id) => words.find((w) => w.id === id)!.text);
    expect(picked).toContain('100');
    expect(picked).toContain('10.');
    expect(picked).not.toContain('and');
  });

  it('honours manual overrides', () => {
    const words = speak('This is a huge secret trick');
    words[3].emphasis = false; // "huge"
    words[1].emphasis = true; // "is"
    const picked = pickEmphasisWords([words], 1);
    expect(picked.has('w1')).toBe(true);
    expect(picked.has('w3')).toBe(false);
    expect(picked.size).toBe(1);
  });

  it('scores stopwords as zero and maps emoji by stem', () => {
    const words = speak('ve para kazanmak');
    expect(emphasisScore(words, 0, 'tr')).toBe(0);
    expect(emojiForWord('Paranızı', 'tr')).toBe('💰');
    expect(emojiForWord('Evet')).toBeUndefined();
    expect(emojiForWord('AŞK!', 'tr')).toBe('❤️');
  });
});

describe('subtitle export follows the caption layout', () => {
  it('uses semantic cards for SRT when the style does', () => {
    const words = speak('First sentence here. And then a second one, with a clause.');
    const grouping = subtitleGroupingFor({
      wordsPerLine: 2,
      effects: { layout: { lineBreak: 'semantic', maxLines: 2 } },
    });
    expect(grouping).toEqual({ maxCharsPerLine: 42, maxLines: 2 });
    const srt = exportToSRT(words, grouping, 'stars');
    expect(srt).toContain('First sentence here.');
    expect(subtitleGroupingFor({ wordsPerLine: 3 })).toBe(3);
  });
});

/** Canvas 2D stand-in that records text draws. */
function fakeCtx() {
  const texts: Array<{ text: string; fill: unknown; alpha: number; x: number; y: number }> = [];
  const gradients: number[] = [];
  let shadowOnly = 0;
  const state: Record<string, unknown> = { globalAlpha: 1, shadowOffsetX: 0 };
  const stack: Record<string, unknown>[] = [];
  const target: Record<string, unknown> = {
    save: () => stack.push({ ...state }),
    restore: () => Object.assign(state, stack.pop() ?? {}),
    measureText: (t: string) => ({ width: [...t].length * 20 }),
    fillText: (t: string, x: number, y = 0) => {
      if (x < -1000 && Math.abs(state.shadowOffsetX as number) > 1000) shadowOnly++;
      else texts.push({ text: t, fill: state.fillStyle, alpha: state.globalAlpha as number, x, y });
    },
    createLinearGradient: () => {
      gradients.push(1);
      return { addColorStop: () => undefined };
    },
    getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
  };
  const ctx = new Proxy(target, {
    get(t, k: string) {
      if (k in t) return t[k];
      if (k in state) return state[k];
      return () => undefined;
    },
    set(_t, k: string, v) {
      state[k] = v;
      return true;
    },
  });
  return {
    ctx: ctx as unknown as CanvasRenderingContext2D,
    texts,
    gradients,
    shadowOnly: () => shadowOnly,
  };
}

function render(
  style: CaptionStyle,
  words: CaptionWord[],
  t: number,
  extra?: { speakers?: SpeakerProfile[]; translatedCaptions?: CaptionWord[] }
) {
  const f = fakeCtx();
  renderStudioFrame({
    ctx: f.ctx,
    width: 720,
    height: 1280,
    currentTime: t,
    tracks: [],
    clips: [],
    assets: new Map(),
    mediaElements: new Map(),
    captions: words,
    translatedCaptions: extra?.translatedCaptions,
    speakers: extra?.speakers,
    captionStyle: style,
    aspectRatio: '9:16',
    cropFrame: DEFAULT_CROP_FRAME,
    showSafeMargins: false,
  });
  return f;
}

describe('caption renderer with v2 themes', () => {
  const words = speak('You need 100 videos before anything works, and most people quit at 10.');

  it('draws every theme without throwing', () => {
    for (const theme of HARFIYEN_CAPTION_THEMES) {
      const style = { ...DEFAULT_CAPTION_STYLE, ...theme.patch };
      const f = render(style, words, words[2].startTime + 0.05);
      expect(f.texts.length, theme.id).toBeGreaterThan(0);
    }
  });

  it('adds an emoji after an emphasized keyword and paints glow as shadow only', () => {
    const bold = { ...DEFAULT_CAPTION_STYLE, ...HARFIYEN_CAPTION_THEMES.find((t) => t.id === 'bold_pop')!.patch };
    const moneyWords = speak('This trick made me so much money last year.');
    const f = render(bold, moneyWords, moneyWords[6].startTime + 0.3);
    expect(f.texts.map((x) => x.text)).toContain('💰');
    expect(f.shadowOnly()).toBeGreaterThan(0);
  });

  it('uses a gradient fill and dims words not spoken yet', () => {
    const glow = {
      ...DEFAULT_CAPTION_STYLE,
      ...HARFIYEN_CAPTION_THEMES.find((t) => t.id === 'gradient_glow')!.patch,
      letterSpacing: 0, // draw whole words so the fake context sees them
    };
    const f = render(glow, words, words[0].startTime + 0.5);
    expect(f.gradients.length).toBeGreaterThan(0);
    const upcoming = f.texts.find((x) => x.text === 'videos');
    expect(upcoming?.alpha).toBeCloseTo(0.5, 1);
  });

  it('offers vertical themes that wrap in one or two short rows and survive a style file round trip', () => {
    const vertical = HARFIYEN_CAPTION_THEMES.filter((t) => t.group === 'vertical');
    expect(vertical.length).toBeGreaterThanOrEqual(6);
    expect(new Set(HARFIYEN_CAPTION_THEMES.map((t) => t.id)).size).toBe(HARFIYEN_CAPTION_THEMES.length);
    for (const theme of vertical) {
      const style = { ...DEFAULT_CAPTION_STYLE, ...theme.patch };
      expect(theme.patch.presetId).toBe(theme.id);
      const parsed = parseCaptionStyle(serializeCaptionStyle(style));
      expect(parsed.ok && parsed.patch.effects, theme.id).toEqual(theme.patch.effects);
      const { cards } = captionCardsFor([...words], style, 1080, 1920, undefined);
      for (const card of cards) {
        expect(card.map((w) => w.text).join(' ').length, theme.id).toBeLessThanOrEqual(36);
      }
    }
  });

  it('widens the space between words with wordGap', () => {
    const base = { ...DEFAULT_CAPTION_STYLE, effects: { inactiveOpacity: 0.9 } };
    const wide = { ...DEFAULT_CAPTION_STYLE, effects: { inactiveOpacity: 0.9, wordGap: 20 } };
    const gap = (style: CaptionStyle) => {
      const f = render(style, words, words[0].startTime + 0.05);
      return f.texts.find((x) => x.text === 'need')!.x - f.texts.find((x) => x.text === 'You')!.x;
    };
    expect(gap(wide)).toBeGreaterThan(gap(base));
  });

  it('caches cards per caption array and layout', () => {
    const style = { ...DEFAULT_CAPTION_STYLE, effects: { layout: { lineBreak: 'semantic' as const, maxLines: 2 } } };
    const a = captionCardsFor(words, style, 720, 1280, undefined);
    const b = captionCardsFor(words, style, 720, 1280, undefined);
    expect(b.cards).toBe(a.cards);
    const c = captionCardsFor(words, { ...style, wordsPerLine: 2, effects: undefined }, 720, 1280, undefined);
    expect(c.cards).not.toBe(a.cards);
  });

  it('keeps the classic look unchanged when there are no effects', () => {
    const f = render(DEFAULT_CAPTION_STYLE, words, words[1].startTime + 0.05);
    expect(f.texts.find((x) => x.text === 'need')?.fill).toBe(DEFAULT_CAPTION_STYLE.activeColor);
    expect(f.texts.find((x) => x.text === 'You')?.fill).toBe(DEFAULT_CAPTION_STYLE.textColor);
    expect(f.gradients.length).toBe(0);
  });

  it('hides speaker name badges by default and draws them above active caption segments when enabled', () => {
    const speakers: SpeakerProfile[] = [{ id: 'spk_1', name: 'Ayşe Yılmaz', color: '#E5A93C' }];
    const tagged = speak('Merhaba dünya bugün harika').map((w) => ({ ...w, speakerId: 'spk_1' }));
    expect(DEFAULT_CAPTION_STYLE.showSpeakerNames).toBe(false);

    const hiddenByDefault = render(DEFAULT_CAPTION_STYLE, tagged, tagged[1].startTime + 0.05, { speakers });
    expect(hiddenByDefault.texts.find((x) => x.text === 'Ayşe Yılmaz')).toBeUndefined();

    const hiddenWhenUnset = render(
      { ...DEFAULT_CAPTION_STYLE, showSpeakerNames: undefined },
      tagged,
      tagged[1].startTime + 0.05,
      { speakers }
    );
    expect(hiddenWhenUnset.texts.find((x) => x.text === 'Ayşe Yılmaz')).toBeUndefined();

    const f = render(
      { ...DEFAULT_CAPTION_STYLE, showSpeakerNames: true },
      tagged,
      tagged[1].startTime + 0.05,
      { speakers }
    );
    const badge = f.texts.find((x) => x.text === 'Ayşe Yılmaz');
    const captionWord = f.texts.find((x) => x.text === 'Merhaba');
    expect(badge).toBeDefined();
    expect(captionWord).toBeDefined();
    expect(badge!.y).toBeLessThan(captionWord!.y);
    // Directly above the caption segment, not pinned to the top edge of the frame
    expect(captionWord!.y - badge!.y).toBeLessThan(180);
  });

  it('places the speaker badge directly above kinetic captions and hides it when showSpeakerNames is false', () => {
    const speakers: SpeakerProfile[] = [
      { id: 'spk_1', name: 'Host', color: '#00CAE0' },
      { id: 'spk_2', name: 'Guest', color: '#F472B6' },
    ];
    const tagged = speak('Welcome back everyone').map((w) => ({ ...w, speakerId: 'spk_2' }));
    const kineticStyle: CaptionStyle = {
      ...DEFAULT_CAPTION_STYLE,
      sceneMode: 'kinetic',
      kineticStyle: 'poster',
      showSpeakerNames: true,
    };
    const f = render(kineticStyle, tagged, tagged[0].startTime + 0.05, { speakers });
    const badge = f.texts.find((x) => x.text === 'Guest');
    const captionWord = f.texts.find((x) => x.text === 'WELCOME');
    expect(badge).toBeDefined();
    expect(captionWord).toBeDefined();
    expect(badge!.y).toBeLessThan(captionWord!.y);

    const hidden = render({ ...DEFAULT_CAPTION_STYLE, showSpeakerNames: false }, tagged, tagged[0].startTime + 0.05, {
      speakers,
    });
    expect(hidden.texts.find((x) => x.text === 'Guest')).toBeUndefined();
  });

  it('resolves speaker badges for translated captions via original speaker assignment when enabled', () => {
    const speakers: SpeakerProfile[] = [{ id: 'spk_1', name: 'Deniz', color: '#60A5FA' }];
    const orig = speak('Merhaba dünya').map((w) => ({ ...w, speakerId: 'spk_1' }));
    const trans = speak('Hello world'); // no speakerId directly on translated words
    expect(resolveCaptionSpeaker(trans, trans[0].startTime + 0.05, speakers, orig)?.name).toBe('Deniz');

    const f = render(
      { ...DEFAULT_CAPTION_STYLE, displayMode: 'translation', showSpeakerNames: true },
      orig,
      trans[0].startTime + 0.05,
      { speakers, translatedCaptions: trans }
    );
    const badge = f.texts.find((x) => x.text === 'Deniz');
    const captionWord = f.texts.find((x) => x.text === 'Hello');
    expect(badge).toBeDefined();
    expect(captionWord).toBeDefined();
    expect(badge!.y).toBeLessThan(captionWord!.y);
  });
});
