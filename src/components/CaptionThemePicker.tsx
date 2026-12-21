import React, { useEffect, useRef, useState } from 'react';
import { DEFAULT_CAPTION_STYLE } from '../types/studio';
import type { CaptionStyle, CaptionWord, Language } from '../types/studio';
import { renderCaptionSample } from '../engine/compositor';
import { ensureFontsReady } from '../engine/fontLoader';
import { HARFIYEN_CAPTION_THEMES } from '../engine/trailerTemplateEngine';
import type { HarfiyenCaptionTheme } from '../engine/trailerTemplateEngine';

/** Samples are drawn on a 9:16 frame by the real caption renderer, then cropped to the card. */
const FRAME_W = 540;
const FRAME_H = 960;
const WORD_SEC = 0.42;
/** Moment shown at rest: the third word is being spoken. */
const REST_TIME = WORD_SEC * 2 + 0.3;

const sampleWords = (text: string): CaptionWord[] =>
  text.split(' ').map((word, i) => ({
    id: `sample_${i}`,
    text: word,
    startTime: i * WORD_SEC,
    endTime: (i + 1) * WORD_SEC - 0.05,
    censored: false,
  }));

const SAMPLES: Record<Language, CaptionWord[]> = {
  tr: sampleWords('Bunu kimse sana söylemez'),
  en: sampleWords('Nobody ever told you'),
};
const SAMPLE_DURATION = WORD_SEC * 4;

let frameCanvas: HTMLCanvasElement | null = null;

interface Crop {
  zoom: number;
}

function drawSample(
  canvas: HTMLCanvasElement,
  theme: HarfiyenCaptionTheme,
  words: CaptionWord[],
  time: number,
  crop: Crop | null
): Crop {
  frameCanvas ??= document.createElement('canvas');
  if (frameCanvas.width !== FRAME_W) {
    frameCanvas.width = FRAME_W;
    frameCanvas.height = FRAME_H;
  }
  const frame = frameCanvas.getContext('2d');
  const out = canvas.getContext('2d');
  if (!frame || !out) return { zoom: 1 };
  const style: CaptionStyle = {
    ...DEFAULT_CAPTION_STYLE,
    ...theme.patch,
    positionX: 50,
    positionY: 50,
    textAlign: 'center',
  };

  const paint = (t: number) => {
    frame.clearRect(0, 0, FRAME_W, FRAME_H);
    return renderCaptionSample(frame, FRAME_W, FRAME_H, t, words, style);
  };

  const cardW = canvas.width;
  const cardH = canvas.height;
  let zoom = crop?.zoom;
  if (zoom === undefined) {
    // Fit the largest caption card of the sample so nothing is cut off while playing.
    let w = 1;
    let h = 1;
    for (const word of words) {
      const box = paint(word.startTime + 0.3);
      if (!box) continue;
      w = Math.max(w, box.rightX - box.leftX);
      h = Math.max(h, box.bottomY - box.topY);
    }
    zoom = Math.min((cardW * 0.84) / w, (cardH * 0.66) / h);
  }
  paint(time);

  const srcW = cardW / zoom;
  const srcH = cardH / zoom;
  out.clearRect(0, 0, cardW, cardH);
  out.imageSmoothingQuality = 'high';
  out.drawImage(
    frameCanvas,
    (FRAME_W - srcW) / 2,
    (FRAME_H - srcH) / 2,
    srcW,
    srcH,
    0,
    0,
    cardW,
    cardH
  );
  return { zoom };
}

interface CaptionThemeCardProps {
  theme: HarfiyenCaptionTheme;
  lang: Language;
  active: boolean;
  onSelect: () => void;
  className?: string;
}

/** One theme, shown as it will look on the video. Plays the word highlight on hover or focus. */
export const CaptionThemeCard: React.FC<CaptionThemeCardProps> = ({
  theme,
  lang,
  active,
  onSelect,
  className = '',
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const cropRef = useRef<Crop | null>(null);
  const [playing, setPlaying] = useState(false);
  const words = SAMPLES[lang];

  useEffect(() => {
    let cancelled = false;
    cropRef.current = null;
    void ensureFontsReady([theme.patch.fontFamily ?? DEFAULT_CAPTION_STYLE.fontFamily]).then(() => {
      if (!cancelled && canvasRef.current) {
        cropRef.current = drawSample(canvasRef.current, theme, words, REST_TIME, null);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [theme, words]);

  useEffect(() => {
    if (!playing || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let raf = 0;
    const started = performance.now();
    const tick = (now: number) => {
      const t = ((now - started) / 1000) % (SAMPLE_DURATION + 0.1);
      if (canvasRef.current && cropRef.current) {
        drawSample(canvasRef.current, theme, words, Math.max(0, t), cropRef.current);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      if (canvasRef.current && cropRef.current) {
        drawSample(canvasRef.current, theme, words, REST_TIME, cropRef.current);
      }
    };
  }, [playing, theme, words]);

  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onSelect}
      onPointerEnter={() => setPlaying(true)}
      onPointerLeave={() => setPlaying(false)}
      onFocus={() => setPlaying(true)}
      onBlur={() => setPlaying(false)}
      className={`rounded-lg border overflow-hidden text-left transition-colors ${
        active ? 'border-cc-accent ring-1 ring-cc-accent' : 'border-cc-border hover:border-cc-strong'
      } ${className}`}
    >
      <canvas
        ref={canvasRef}
        width={300}
        height={160}
        aria-hidden="true"
        className="block w-full aspect-[15/8] bg-[linear-gradient(150deg,#8794a0,#5d6169_50%,#2d2e34)]"
      />
      <span
        className={`block px-2 py-1 text-[11px] truncate ${
          active ? 'bg-cc-subtle text-cc-text font-semibold' : 'bg-cc-surface text-cc-secondary'
        }`}
      >
        {lang === 'tr' ? theme.labelTr : theme.labelEn}
      </span>
    </button>
  );
};

const THEME_GROUPS = [
  {
    id: 'vertical',
    tr: 'Dikey video',
    en: 'Vertical video',
    themes: HARFIYEN_CAPTION_THEMES.filter((theme) => theme.group === 'vertical'),
  },
  {
    id: 'general',
    tr: 'Diğer temalar',
    en: 'Other themes',
    themes: HARFIYEN_CAPTION_THEMES.filter((theme) => theme.group !== 'vertical'),
  },
];

interface CaptionThemePickerProps {
  lang: Language;
  activeId?: string;
  onApply: (patch: Partial<CaptionStyle>) => void;
}

/** All caption themes, vertical ones first. */
export const CaptionThemePicker: React.FC<CaptionThemePickerProps> = ({ lang, activeId, onApply }) => (
  <div className="space-y-3">
    {THEME_GROUPS.map((group) => (
      <div key={group.id} className="space-y-1.5">
        <p className="text-[11px] font-medium text-cc-muted">{lang === 'tr' ? group.tr : group.en}</p>
        <div className="grid grid-cols-2 gap-2">
          {group.themes.map((theme) => (
            <CaptionThemeCard
              key={theme.id}
              theme={theme}
              lang={lang}
              active={activeId === theme.id}
              onSelect={() => onApply(theme.patch)}
            />
          ))}
        </div>
      </div>
    ))}
  </div>
);
