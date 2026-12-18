import React, { useMemo, useState } from 'react';
import {
  Check,
  Clock,
  Film,
  Palette,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  Language,
  LutPresetId,
  TimelineClip,
  TransitionType,
  VideoEffectId,
} from '../types/studio';
import {
  EffectCategoryId,
  LUT_CATALOG,
  TRANSITIONS_CATALOG,
  TransitionCategoryId,
  VIDEO_EFFECTS_CATALOG,
  VideoEffectCatalogItem,
  TransitionCatalogItem,
  VisualFilterPresetId,
  getVideoEffectLabel,
} from '../engine/effectsCatalog';
import { InspectorTab } from './InspectorPanel';
import { PresetFilterSelector } from './PresetFilterSelector';
import filmNeonPortrait from '../assets/images/film_neon_portrait_1796723599315.jpg';
import filmGoldenFashion from '../assets/images/film_golden_fashion_1796723600827.jpg';
import filmStreetDancer from '../assets/images/film_street_dancer_1796723601427.jpg';
import filmStageMusician from '../assets/images/film_stage_musician_1796723602836.jpg';
import filmCoastalDrive from '../assets/images/film_coastal_drive_1796723602186.jpg';
import filmAlpineExplorer from '../assets/images/film_alpine_explorer_1796723602550.jpg';

interface EffectsTransitionsDrawerProps {
  mode: 'effects' | 'transitions';
  lang: Language;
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
}

interface FilmFrameSpec {
  src: string;
  objectPosition?: string;
  scale?: number;
}

/** Curated 35mm cinema & human portrait frames matched to each video effect's mood. */
const EFFECT_FILM_FRAMES: Record<Exclude<VideoEffectId, 'none'>, FilmFrameSpec> = {
  shake: { src: filmStreetDancer, objectPosition: '50% 30%', scale: 1.04 },
  flash_strobe: { src: filmStageMusician, objectPosition: '50% 25%' },
  zoom_pulse: { src: filmNeonPortrait, objectPosition: '62% 25%' },
  blur_focus: { src: filmGoldenFashion, objectPosition: '58% 28%' },
  motion_sway: { src: filmCoastalDrive, objectPosition: '55% 60%' },
  dreamy_glow: { src: filmAlpineExplorer, objectPosition: '36% 35%' },
  light_leak: { src: filmGoldenFashion, objectPosition: '46% 32%', scale: 1.06 },
  rgb_glitch: { src: filmNeonPortrait, objectPosition: '55% 22%', scale: 1.08 },
  chromatic_aberration: { src: filmStreetDancer, objectPosition: '48% 36%' },
  crt_scanlines: { src: filmStageMusician, objectPosition: '48% 20%', scale: 1.08 },
  vhs_retro: { src: filmCoastalDrive, objectPosition: '65% 58%', scale: 1.05 },
  cinema_bars: { src: filmAlpineExplorer, objectPosition: '42% 45%' },
  vignette_focus: { src: filmStageMusician, objectPosition: '50% 30%', scale: 1.12 },
  mirror_split: { src: filmNeonPortrait, objectPosition: '64% 30%' },
};

/** Curated Scene A -> Scene B human & cinema pairs so every transition clearly demonstrates the cut. */
const TRANSITION_FILM_PAIRS: Record<
  Exclude<TransitionType, 'none'>,
  { from: FilmFrameSpec; to: FilmFrameSpec }
> = {
  cross_dissolve: {
    from: { src: filmGoldenFashion, objectPosition: '58% 28%' },
    to: { src: filmNeonPortrait, objectPosition: '62% 24%' },
  },
  dip_white: {
    from: { src: filmStreetDancer, objectPosition: '50% 30%' },
    to: { src: filmGoldenFashion, objectPosition: '56% 25%' },
  },
  flash_burn: {
    from: { src: filmStageMusician, objectPosition: '50% 24%' },
    to: { src: filmAlpineExplorer, objectPosition: '38% 35%' },
  },
  whip_pan: {
    from: { src: filmCoastalDrive, objectPosition: '58% 58%' },
    to: { src: filmStreetDancer, objectPosition: '50% 30%' },
  },
  zoom_in: {
    from: { src: filmNeonPortrait, objectPosition: '62% 25%' },
    to: { src: filmStageMusician, objectPosition: '50% 22%' },
  },
  zoom_out: {
    from: { src: filmAlpineExplorer, objectPosition: '36% 36%' },
    to: { src: filmCoastalDrive, objectPosition: '55% 55%' },
  },
  spin_zoom: {
    from: { src: filmStreetDancer, objectPosition: '48% 32%' },
    to: { src: filmNeonPortrait, objectPosition: '60% 24%' },
  },
  shake_cut: {
    from: { src: filmStageMusician, objectPosition: '48% 25%' },
    to: { src: filmStreetDancer, objectPosition: '52% 28%' },
  },
  blur_dissolve: {
    from: { src: filmGoldenFashion, objectPosition: '55% 28%' },
    to: { src: filmAlpineExplorer, objectPosition: '36% 35%' },
  },
  dip_black: {
    from: { src: filmCoastalDrive, objectPosition: '60% 58%' },
    to: { src: filmStageMusician, objectPosition: '50% 25%' },
  },
  glitch_cut: {
    from: { src: filmNeonPortrait, objectPosition: '62% 26%' },
    to: { src: filmStreetDancer, objectPosition: '50% 30%' },
  },
  slide_left: {
    from: { src: filmAlpineExplorer, objectPosition: '36% 35%' },
    to: { src: filmGoldenFashion, objectPosition: '58% 28%' },
  },
  slide_right: {
    from: { src: filmGoldenFashion, objectPosition: '58% 28%' },
    to: { src: filmCoastalDrive, objectPosition: '55% 58%' },
  },
  split_reveal: {
    from: { src: filmStageMusician, objectPosition: '50% 25%' },
    to: { src: filmNeonPortrait, objectPosition: '62% 25%' },
  },
  wipe: {
    from: { src: filmStreetDancer, objectPosition: '50% 30%' },
    to: { src: filmAlpineExplorer, objectPosition: '36% 35%' },
  },
  wipe_vertical: {
    from: { src: filmCoastalDrive, objectPosition: '55% 58%' },
    to: { src: filmGoldenFashion, objectPosition: '58% 28%' },
  },
  iris_circle: {
    from: { src: filmNeonPortrait, objectPosition: '62% 25%' },
    to: { src: filmAlpineExplorer, objectPosition: '36% 36%' },
  },
};

/** Real cinema film stills paired with live CSS color grading approximations for Color LUT cards. */
const LUT_FILM_PREVIEWS: Record<LutPresetId, { frame: FilmFrameSpec; cssFilter: string }> = {
  none: {
    frame: { src: filmGoldenFashion, objectPosition: '58% 28%' },
    cssFilter: 'none',
  },
  teal_orange: {
    frame: { src: filmNeonPortrait, objectPosition: '62% 24%' },
    cssFilter: 'contrast(1.16) saturate(1.28) hue-rotate(-8deg)',
  },
  kodachrome: {
    frame: { src: filmAlpineExplorer, objectPosition: '36% 36%' },
    cssFilter: 'sepia(0.24) contrast(1.18) saturate(1.32)',
  },
  matte_film: {
    frame: { src: filmCoastalDrive, objectPosition: '58% 58%' },
    cssFilter: 'contrast(0.88) brightness(1.06) saturate(0.82)',
  },
  noir: {
    frame: { src: filmStageMusician, objectPosition: '50% 25%' },
    cssFilter: 'grayscale(1) contrast(1.32) brightness(0.95)',
  },
  rec709: {
    frame: { src: filmStreetDancer, objectPosition: '50% 30%' },
    cssFilter: 'contrast(1.12) saturate(1.15) brightness(1.03)',
  },
  custom: {
    frame: { src: filmGoldenFashion, objectPosition: '58% 28%' },
    cssFilter: 'contrast(1.1) saturate(1.2)',
  },
};

const FilmStillImage: React.FC<{
  frame: FilmFrameSpec;
  overrideSrc?: string;
  filter?: string;
}> = ({ frame, overrideSrc, filter }) => (
  <img
    src={overrideSrc || frame.src}
    alt=""
    draggable={false}
    referrerPolicy="no-referrer"
    style={{
      objectPosition: overrideSrc ? '50% 50%' : frame.objectPosition ?? '50% 50%',
      transform: !overrideSrc && frame.scale ? `scale(${frame.scale})` : undefined,
      filter,
    }}
    className="w-full h-full object-cover pointer-events-none select-none"
  />
);

const EffectVisualPreview: React.FC<{
  item: VideoEffectCatalogItem;
  clipThumbOverride?: string;
}> = ({ item, clipThumbOverride }) => {
  const frame =
    item.id !== 'none'
      ? EFFECT_FILM_FRAMES[item.id]
      : { src: filmGoldenFashion, objectPosition: '58% 28%' };

  const isStaticOverlay =
    item.id === 'chromatic_aberration' ||
    item.id === 'crt_scanlines' ||
    item.id === 'vhs_retro' ||
    item.id === 'cinema_bars' ||
    item.id === 'vignette_focus' ||
    item.id === 'mirror_split' ||
    item.id === 'light_leak';

  return (
    <div className="relative w-full aspect-video bg-[#0B0D12] overflow-hidden">
      <div
        className={`w-full h-full ${isStaticOverlay ? '' : item.previewClass}`}
        style={
          item.id === 'vhs_retro'
            ? { filter: 'sepia(0.28) contrast(1.08) saturate(0.86)' }
            : undefined
        }
      >
        <FilmStillImage frame={frame} overrideSrc={clipThumbOverride} />
      </div>

      {/* Specialized visual overlays so users immediately recognize each effect */}
      {item.id === 'light_leak' && (
        <div
          className="cc-fx-leak-sweep absolute inset-0 pointer-events-none mix-blend-screen"
          style={{
            background:
              'radial-gradient(circle at 45% 35%, rgba(255,168,76,0.85), rgba(244,63,94,0.45) 45%, transparent 72%)',
          }}
        />
      )}

      {item.id === 'dreamy_glow' && (
        <div
          className="absolute inset-0 pointer-events-none mix-blend-screen"
          style={{
            background:
              'radial-gradient(circle at 50% 45%, rgba(255,245,215,0.42), transparent 70%)',
          }}
        />
      )}

      {item.id === 'chromatic_aberration' && (
        <>
          <div
            className="absolute inset-0 pointer-events-none opacity-42 mix-blend-screen"
            style={{
              transform: 'translateX(-3px)',
              filter: 'hue-rotate(155deg) saturate(2.4)',
            }}
          >
            <FilmStillImage frame={frame} overrideSrc={clipThumbOverride} />
          </div>
          <div
            className="absolute inset-0 pointer-events-none opacity-42 mix-blend-screen"
            style={{
              transform: 'translateX(3px)',
              filter: 'hue-rotate(-145deg) saturate(2.4)',
            }}
          >
            <FilmStillImage frame={frame} overrideSrc={clipThumbOverride} />
          </div>
        </>
      )}

      {(item.id === 'crt_scanlines' || item.id === 'vhs_retro') && (
        <div
          className="absolute inset-0 pointer-events-none"
          style={{
            backgroundImage:
              'repeating-linear-gradient(0deg, rgba(0,0,0,0.34) 0px, rgba(0,0,0,0.34) 1px, transparent 1px, transparent 3px)',
          }}
        />
      )}

      {item.id === 'vhs_retro' && (
        <span className="absolute top-1 left-1.5 text-[8px] font-mono font-bold text-white/90 tracking-wider drop-shadow pointer-events-none">
          REC ● 94
        </span>
      )}

      {item.id === 'cinema_bars' && (
        <>
          <div className="absolute top-0 left-0 right-0 h-[15%] bg-black pointer-events-none" />
          <div className="absolute bottom-0 left-0 right-0 h-[15%] bg-black pointer-events-none" />
        </>
      )}

      {item.id === 'vignette_focus' && (
        <div
          className="absolute inset-0 pointer-events-none"
          style={{
            background:
              'radial-gradient(circle at 50% 50%, transparent 26%, rgba(0,0,0,0.84) 100%)',
          }}
        />
      )}

      {item.id === 'mirror_split' && (
        <div
          className="absolute top-0 bottom-0 right-0 w-1/2 overflow-hidden border-l border-white/40 pointer-events-none"
          style={{ transform: 'scaleX(-1)' }}
        >
          <div className="w-[200%] h-full">
            <FilmStillImage frame={frame} overrideSrc={clipThumbOverride} />
          </div>
        </div>
      )}

      {/* Subtle 35mm cinema frame inner edge */}
      <div className="absolute inset-0 ring-1 ring-inset ring-white/10 pointer-events-none" />
    </div>
  );
};

const TransitionVisualPreview: React.FC<{
  item: TransitionCatalogItem;
  clipThumbOverride?: string;
}> = ({ item, clipThumbOverride }) => {
  const pair =
    item.id !== 'none'
      ? TRANSITION_FILM_PAIRS[item.id]
      : {
          from: { src: filmGoldenFashion, objectPosition: '58% 28%' },
          to: { src: filmNeonPortrait, objectPosition: '62% 24%' },
        };

  const isFlashWhite = item.id === 'dip_white';
  const isFlashBurn = item.id === 'flash_burn';
  const isDipBlack = item.id === 'dip_black';
  const isShakeCut = item.id === 'shake_cut';
  const isGlitchCut = item.id === 'glitch_cut';

  const sceneBAnimClass =
    isFlashWhite || isFlashBurn || isDipBlack
      ? 'cc-tr-dissolve'
      : isShakeCut
        ? 'cc-fx-shake cc-tr-dissolve'
        : isGlitchCut
          ? 'cc-fx-glitch cc-tr-dissolve'
          : item.previewClass;

  return (
    <div className="relative w-full aspect-video bg-[#0B0D12] overflow-hidden">
      {/* Outgoing Cinema Scene A */}
      <div className="absolute inset-0">
        <FilmStillImage frame={pair.from} overrideSrc={clipThumbOverride} />
      </div>

      {/* Incoming Cinema Scene B animated using the transition's real motion */}
      <div className={`absolute inset-0 ${sceneBAnimClass}`}>
        <FilmStillImage frame={pair.to} />
      </div>

      {/* Flash / Dip Peak Overlays */}
      {isFlashWhite && (
        <div className="cc-tr-flash-overlay absolute inset-0 bg-white pointer-events-none" />
      )}
      {isDipBlack && (
        <div className="cc-tr-flash-overlay absolute inset-0 bg-black pointer-events-none" />
      )}
      {isFlashBurn && (
        <div
          className="cc-tr-flash-overlay absolute inset-0 pointer-events-none mix-blend-screen"
          style={{
            background:
              'radial-gradient(circle at 50% 50%, #FFF7ED 0%, #FB923C 55%, #EA580C 100%)',
          }}
        />
      )}

      {/* Subtle corner speed badge + 35mm cinema frame rim */}
      <span className="absolute bottom-1 left-1 px-1 py-px rounded bg-black/70 text-white text-[8px] font-mono tabular-nums pointer-events-none">
        {item.recommendedDuration.toFixed(2)}s
      </span>
      <div className="absolute inset-0 ring-1 ring-inset ring-white/10 pointer-events-none" />
    </div>
  );
};

export const EffectsTransitionsDrawer: React.FC<EffectsTransitionsDrawerProps> = ({
  mode,
  lang,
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
}) => {
  const [effectSubTab, setEffectSubTab] = useState<'video' | 'color'>('video');
  const [effectCategory, setEffectCategory] = useState<EffectCategoryId>('all');
  const [transitionCategory, setTransitionCategory] = useState<TransitionCategoryId>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [transitionTarget, setTransitionTarget] = useState<'in' | 'out' | 'both'>('in');
  const [transitionDuration, setTransitionDuration] = useState<number>(0.35);
  const [showTransitionTip, setShowTransitionTip] = useState(true);
  const [useClipThumb, setUseClipThumb] = useState(false);

  const activeClipOverride = useClipThumb && previewThumbUrl ? previewThumbUrl : undefined;

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const filteredEffects = useMemo(() => {
    return VIDEO_EFFECTS_CATALOG.filter((item) => {
      if (effectCategory === 'trend' && !item.popular && item.category !== 'trend') return false;
      if (effectCategory !== 'all' && effectCategory !== 'trend' && item.category !== effectCategory) {
        return false;
      }
      if (!normalizedQuery) return true;
      return (
        item.labelTr.toLowerCase().includes(normalizedQuery) ||
        item.labelEn.toLowerCase().includes(normalizedQuery) ||
        item.descTr.toLowerCase().includes(normalizedQuery) ||
        item.descEn.toLowerCase().includes(normalizedQuery)
      );
    });
  }, [effectCategory, normalizedQuery]);

  const filteredTransitions = useMemo(() => {
    return TRANSITIONS_CATALOG.filter((item) => {
      if (transitionCategory === 'trend' && !item.popular && item.category !== 'trend') return false;
      if (
        transitionCategory !== 'all' &&
        transitionCategory !== 'trend' &&
        item.category !== transitionCategory
      ) {
        return false;
      }
      if (!normalizedQuery) return true;
      return (
        item.labelTr.toLowerCase().includes(normalizedQuery) ||
        item.labelEn.toLowerCase().includes(normalizedQuery) ||
        item.descTr.toLowerCase().includes(normalizedQuery) ||
        item.descEn.toLowerCase().includes(normalizedQuery)
      );
    });
  }, [normalizedQuery, transitionCategory]);

  const activeEffectId: VideoEffectId = selectedClip?.videoEffect ?? 'none';
  const activeEffectIntensity = selectedClip?.videoEffectIntensity ?? 0.7;

  const getTransitionLabel = (trId: TransitionType) => {
    if (trId === 'none') return lang === 'tr' ? 'Yok' : 'None';
    const found = TRANSITIONS_CATALOG.find((tr) => tr.id === trId);
    return found ? (lang === 'tr' ? found.labelTr : found.labelEn) : trId;
  };

  const hasSelectedClipTransition =
    selectedClip != null &&
    selectedClip.type !== 'audio' &&
    (selectedClip.transitionIn !== 'none' || selectedClip.transitionOut !== 'none');

  const activeClipTransitionDuration: number =
    typeof selectedClip?.transitionDuration === 'number' && selectedClip.transitionDuration > 0
      ? selectedClip.transitionDuration
      : transitionDuration;

  if (mode === 'effects') {
    return (
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
        {/* CapCut-Style Clean Top Segmented Header */}
        <div className="px-3.5 pt-2.5 pb-0 border-b border-cc-border flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-3.5 text-[12px]">
            <button
              type="button"
              onClick={() => setEffectSubTab('video')}
              className={`pb-2 border-b-2 transition-colors whitespace-nowrap ${
                effectSubTab === 'video'
                  ? 'border-cc-accent text-cc-text font-semibold'
                  : 'border-transparent text-cc-muted hover:text-cc-text'
              }`}
            >
              {lang === 'tr' ? 'Video Efektleri' : 'Video Effects'}
            </button>
            <button
              type="button"
              onClick={() => setEffectSubTab('color')}
              className={`pb-2 border-b-2 transition-colors whitespace-nowrap ${
                effectSubTab === 'color'
                  ? 'border-cc-accent text-cc-text font-semibold'
                  : 'border-transparent text-cc-muted hover:text-cc-text'
              }`}
            >
              {lang === 'tr' ? 'Renk & LUT' : 'Color & LUT'}
            </button>
          </div>
          <button
            type="button"
            onClick={() => onOpenInspectorTab('edit')}
            className="pb-2 text-[11px] font-medium text-cc-accent-ink hover:underline whitespace-nowrap shrink-0"
          >
            {lang === 'tr' ? 'Detay' : 'Details'}
          </button>
        </div>

        {effectSubTab === 'video' ? (
          <div className="flex-1 overflow-y-auto p-3 space-y-3">
            {/* Search Input + Optional Clip Thumbnail Preview Toggle */}
            <div className="flex items-center gap-1.5">
              <div className="relative flex-1 min-w-0">
                <Search className="w-3.5 h-3.5 text-cc-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={lang === 'tr' ? 'Efekt ara (sallan, glitch, vhs...)' : 'Search effects (shake, glitch, vhs...)'}
                  className="w-full pl-8 pr-2.5 py-1.5 rounded-lg bg-cc-subtle border border-cc-border focus:border-cc-accent focus:outline-none text-[11px] text-cc-text placeholder:text-cc-muted"
                />
              </div>
              {previewThumbUrl && (
                <button
                  type="button"
                  onClick={() => setUseClipThumb((v) => !v)}
                  title={
                    useClipThumb
                      ? lang === 'tr'
                        ? 'Örnek film karelerine dön'
                        : 'Switch back to cinema film stills'
                      : lang === 'tr'
                        ? 'Kendi klibimle önizle'
                        : 'Preview with my clip'
                  }
                  className={`p-1.5 rounded-lg border transition-colors shrink-0 ${
                    useClipThumb
                      ? 'border-cc-accent bg-cc-accent-soft text-cc-accent-ink'
                      : 'border-cc-border bg-cc-subtle text-cc-muted hover:text-cc-text'
                  }`}
                >
                  <Film className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* Category Filter Buttons */}
            <div className="flex items-center gap-1 overflow-x-auto no-scrollbar pb-0.5">
              {(
                [
                  { id: 'all', labelTr: 'Tümü', labelEn: 'All' },
                  { id: 'trend', labelTr: 'Trend', labelEn: 'Trend' },
                  { id: 'camera', labelTr: 'Kamera', labelEn: 'Camera' },
                  { id: 'light', labelTr: 'Işık', labelEn: 'Light' },
                  { id: 'glitch', labelTr: 'Glitch', labelEn: 'Glitch' },
                  { id: 'retro', labelTr: 'Retro', labelEn: 'Retro' },
                ] as { id: EffectCategoryId; labelTr: string; labelEn: string }[]
              ).map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setEffectCategory(cat.id)}
                  className={`px-2 py-1 rounded-md text-[10px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                    effectCategory === cat.id
                      ? 'bg-cc-accent-soft text-cc-accent-ink font-semibold'
                      : 'bg-cc-subtle text-cc-muted hover:text-cc-text'
                  }`}
                >
                  {lang === 'tr' ? cat.labelTr : cat.labelEn}
                </button>
              ))}
            </div>

            {/* Active Effect Intensity Slider & Reset Bar */}
            {selectedClip && activeEffectId !== 'none' && (
              <div className="p-2.5 rounded-xl bg-cc-subtle border border-cc-border space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <Sparkles className="w-3.5 h-3.5 text-cc-accent-ink shrink-0" />
                    <span className="text-[11px] font-semibold text-cc-text truncate">
                      {getVideoEffectLabel(activeEffectId, lang)}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => onApplyVideoEffect('none')}
                    className="flex items-center gap-1 text-[10px] font-medium text-cc-danger hover:underline whitespace-nowrap shrink-0"
                  >
                    <RotateCcw className="w-3 h-3" />
                    {lang === 'tr' ? 'Kaldır' : 'Remove'}
                  </button>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-[10px] text-cc-muted whitespace-nowrap">
                    {lang === 'tr' ? 'Yoğunluk' : 'Intensity'}
                  </span>
                  <input
                    type="range"
                    min={0.15}
                    max={1}
                    step={0.05}
                    value={activeEffectIntensity}
                    onChange={(e) => onUpdateEffectIntensity(parseFloat(e.target.value))}
                    className="studio-slider flex-1"
                  />
                  <span className="text-[10px] font-mono tabular-nums text-cc-text w-8 text-right">
                    {Math.round(activeEffectIntensity * 100)}%
                  </span>
                </div>
              </div>
            )}

            {/* Visual Effects Grid */}
            {filteredEffects.length === 0 ? (
              <p className="py-8 text-center text-[11px] text-cc-muted">
                {lang === 'tr' ? 'Aramayla eşleşen efekt bulunamadı.' : 'No matching effects found.'}
              </p>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                {filteredEffects.map((item) => {
                  const isActive = activeEffectId === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      draggable
                      onDragStart={(e) => {
                        e.dataTransfer.setData('application/x-clipcut-effect', item.id);
                        e.dataTransfer.setData('text/plain', `clipcut-effect:${item.id}`);
                        e.dataTransfer.effectAllowed = 'copy';
                      }}
                      onClick={() =>
                        onApplyVideoEffect(
                          isActive ? 'none' : item.id,
                          item.defaultIntensity
                        )
                      }
                      title={`${lang === 'tr' ? item.descTr : item.descEn} — ${
                        lang === 'tr' ? 'Tıkla veya klibe sürükle' : 'Click or drag onto clip'
                      }`}
                      className={`group cc-hover-lift rounded-lg border overflow-hidden text-left cursor-grab active:cursor-grabbing ${
                        isActive
                          ? 'border-cc-accent ring-1 ring-cc-accent bg-cc-accent-soft/20'
                          : 'border-cc-border bg-cc-surface hover:border-cc-strong'
                      }`}
                    >
                      <div className="relative">
                        <EffectVisualPreview item={item} clipThumbOverride={activeClipOverride} />
                        {isActive && (
                          <span className="absolute top-1 right-1 w-4 h-4 rounded-full bg-cc-accent text-[#051316] flex items-center justify-center shadow">
                            <Check className="w-2.5 h-2.5 stroke-[3]" />
                          </span>
                        )}
                      </div>
                      <div className="px-2 py-1.5 space-y-0.5">
                        <p className="text-[11px] font-semibold text-cc-text truncate">
                          {lang === 'tr' ? item.labelTr : item.labelEn}
                        </p>
                        <p className="text-[9.5px] leading-snug text-cc-muted line-clamp-1">
                          {lang === 'tr' ? item.descTr : item.descEn}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto p-3 space-y-4">
            {onApplyVisualFilterPreset && (
              <PresetFilterSelector
                lang={lang}
                currentColor={selectedClip?.color}
                previewThumbUrl={activeClipOverride ?? previewThumbUrl}
                onSelectPreset={onApplyVisualFilterPreset}
                onReset={() => onApplyVisualFilterPreset('natural', 1, false)}
              />
            )}

            <div className="space-y-2.5 pt-2 border-t border-cc-border">
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-cc-muted">
                <Palette className="w-3.5 h-3.5" />
                <span>{lang === 'tr' ? 'Sinematik Renk Profilleri (LUT)' : 'Cinematic Color Profiles (LUT)'}</span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {LUT_CATALOG.map((lut) => {
                  const active = selectedClip?.color.lut === lut.id;
                  const lutPreview = LUT_FILM_PREVIEWS[lut.id];
                  return (
                    <button
                      key={lut.id}
                      type="button"
                      onClick={() => onApplyLutPreset(lut.id)}
                      className={`cc-hover-lift rounded-lg border overflow-hidden text-left ${
                        active
                          ? 'border-cc-accent ring-1 ring-cc-accent'
                          : 'border-cc-border hover:border-cc-strong'
                      }`}
                    >
                      <div className="relative w-full aspect-video bg-[#0B0D12] overflow-hidden">
                        <FilmStillImage
                          frame={lutPreview.frame}
                          overrideSrc={activeClipOverride}
                          filter={lutPreview.cssFilter}
                        />
                        <span
                          style={{ background: lut.swatch }}
                          className="absolute bottom-1 right-1 w-3.5 h-3.5 rounded-full border border-white/80 shadow-xs"
                        />
                        <div className="absolute inset-0 ring-1 ring-inset ring-white/10 pointer-events-none" />
                      </div>
                      <div className="px-2 py-1.5 bg-cc-surface flex items-center justify-between gap-1">
                        <p className="text-[11px] font-medium text-cc-text truncate">
                          {lang === 'tr' ? lut.labelTr : lut.labelEn}
                        </p>
                        {active && <Check className="w-3 h-3 text-cc-accent-ink shrink-0" />}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
            <button
              type="button"
              onClick={() => onOpenInspectorTab('edit')}
              className="w-full py-2 px-3 rounded-lg border border-cc-border bg-cc-subtle hover:bg-cc-hover text-[11px] font-medium text-cc-text transition-colors"
            >
              {lang === 'tr' ? 'Gelişmiş Renk & .CUBE LUT Aç' : 'Open Advanced Color & .CUBE LUT'}
            </button>
          </div>
        )}
      </div>
    );
  }

  // MODE: TRANSITIONS (Dedicated CapCut-Style Transitions Sidebar with Active Timing Controls)
  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
      <div className="px-3.5 py-2.5 border-b border-cc-border flex items-center justify-between gap-2 shrink-0">
        <h2 className="text-[13px] font-semibold text-cc-text">
          {lang === 'tr' ? 'Geçişler' : 'Transitions'}
        </h2>
        <button
          type="button"
          onClick={() => onOpenInspectorTab('transitions')}
          className="text-[11px] font-medium text-cc-accent-ink hover:underline whitespace-nowrap shrink-0"
        >
          {lang === 'tr' ? 'Eğri & Detay' : 'Curves'}
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {/* Prominent Active Clip Transition Timing & 1-Click Removal Card */}
        {hasSelectedClipTransition && selectedClip && (
          <div className="p-2.5 rounded-xl border border-cc-accent/50 bg-cc-accent-soft/25 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1 text-[11px] font-semibold text-cc-text">
                <Clock className="w-3.5 h-3.5 text-cc-accent-ink" />
                {lang === 'tr' ? 'Aktif Geçiş & Zamanlama' : 'Active Transition & Timing'}
              </span>
              <button
                type="button"
                onClick={() => onApplyTransition('none', 'both', transitionDuration)}
                className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-cc-surface hover:bg-[#E5484D] hover:text-white border border-cc-border text-[10px] font-medium text-cc-danger transition-colors whitespace-nowrap"
              >
                <Trash2 className="w-2.5 h-2.5" />
                {lang === 'tr' ? 'Kaldır' : 'Remove'}
              </button>
            </div>

            {/* Individual IN / OUT Removal Chips */}
            <div className="grid grid-cols-2 gap-1.5">
              <div className="px-2 py-1 rounded-lg bg-cc-surface border border-cc-border flex items-center justify-between gap-1 min-w-0">
                <div className="min-w-0">
                  <span className="block text-[8.5px] font-mono uppercase text-cc-muted">
                    {lang === 'tr' ? 'Giriş (IN)' : 'Start (IN)'}
                  </span>
                  <span className="block text-[10.5px] font-semibold text-cc-text truncate">
                    {getTransitionLabel(selectedClip.transitionIn)}
                  </span>
                </div>
                {selectedClip.transitionIn !== 'none' && (
                  <button
                    type="button"
                    onClick={() => onApplyTransition('none', 'in', activeClipTransitionDuration)}
                    title={lang === 'tr' ? 'Giriş geçişini kaldır' : 'Remove In transition'}
                    className="p-0.5 rounded text-cc-muted hover:text-white hover:bg-[#E5484D] transition-colors shrink-0"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>

              <div className="px-2 py-1 rounded-lg bg-cc-surface border border-cc-border flex items-center justify-between gap-1 min-w-0">
                <div className="min-w-0">
                  <span className="block text-[8.5px] font-mono uppercase text-cc-muted">
                    {lang === 'tr' ? 'Çıkış (OUT)' : 'End (OUT)'}
                  </span>
                  <span className="block text-[10.5px] font-semibold text-cc-text truncate">
                    {getTransitionLabel(selectedClip.transitionOut)}
                  </span>
                </div>
                {selectedClip.transitionOut !== 'none' && (
                  <button
                    type="button"
                    onClick={() => onApplyTransition('none', 'out', activeClipTransitionDuration)}
                    title={lang === 'tr' ? 'Çıkış geçişini kaldır' : 'Remove Out transition'}
                    className="p-0.5 rounded text-cc-muted hover:text-white hover:bg-[#E5484D] transition-colors shrink-0"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
            </div>

            {/* Live Duration Slider (0.15s - 2.50s) */}
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[10px]">
                <span className="text-cc-secondary font-medium">
                  {lang === 'tr' ? 'Geçiş Süresi (Zamanlama)' : 'Transition Duration'}
                </span>
                <span className="font-mono font-semibold tabular-nums text-cc-accent-ink">
                  {activeClipTransitionDuration.toFixed(2)}s
                </span>
              </div>
              <input
                type="range"
                min={0.15}
                max={Math.min(2.5, Math.max(0.5, selectedClip.duration / 2))}
                step={0.05}
                value={activeClipTransitionDuration}
                onChange={(e) => {
                  const sec = parseFloat(e.target.value);
                  setTransitionDuration(sec);
                  onUpdateTransitionDuration(sec);
                }}
                className="studio-slider w-full"
              />
            </div>
          </div>
        )}

        {/* CapCut-Inspired Visual Drag-and-Drop Guide Banner */}
        {showTransitionTip && !hasSelectedClipTransition && (
          <div className="rounded-xl border border-cc-border bg-cc-subtle p-2.5 space-y-2 relative">
            <button
              type="button"
              onClick={() => setShowTransitionTip(false)}
              title={lang === 'tr' ? 'Gizle' : 'Dismiss'}
              className="absolute top-1.5 right-1.5 p-0.5 rounded text-cc-muted hover:text-cc-text hover:bg-cc-hover transition-colors"
            >
              <X className="w-3 h-3" />
            </button>
            <div className="h-11 rounded-lg bg-[#0B0D12] border border-cc-border px-1.5 flex items-center justify-center gap-1 overflow-hidden relative">
              <div className="flex-1 h-8 rounded-sm overflow-hidden border border-white/15">
                <FilmStillImage
                  frame={{ src: filmGoldenFashion, objectPosition: '58% 28%' }}
                />
              </div>
              <div className="w-7 h-7 rounded-md bg-cc-accent text-[#051316] flex items-center justify-center shadow-md shrink-0 z-10 -mx-2 ring-2 ring-[#0B0D12]">
                <svg viewBox="0 0 16 16" className="w-3.5 h-3.5 fill-current" aria-hidden="true">
                  <path d="M2 3.5 L8 8 L2 12.5 Z M14 3.5 L8 8 L14 12.5 Z" />
                </svg>
              </div>
              <div className="flex-1 h-8 rounded-sm overflow-hidden border border-white/15">
                <FilmStillImage
                  frame={{ src: filmNeonPortrait, objectPosition: '62% 24%' }}
                />
              </div>
            </div>
            <p className="text-[10.5px] leading-snug text-cc-secondary">
              {lang === 'tr'
                ? 'Geçişi klibe tıklayarak uygulayın veya zaman çizelgesindeki klibin üzerine sürükleyin. Kaldırmak için klip rozetindeki × ikonuna tıklayın.'
                : 'Click to apply or drag onto any clip. Click × on the timeline clip badge anytime to remove.'}
            </p>
          </div>
        )}

        {/* Search Input + Optional Clip Preview Toggle */}
        <div className="flex items-center gap-1.5">
          <div className="relative flex-1 min-w-0">
            <Search className="w-3.5 h-3.5 text-cc-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={lang === 'tr' ? 'Geçiş ara (flaş, pan, zoom...)' : 'Search transitions (flash, whip, zoom...)'}
              className="w-full pl-8 pr-2.5 py-1.5 rounded-lg bg-cc-subtle border border-cc-border focus:border-cc-accent focus:outline-none text-[11px] text-cc-text placeholder:text-cc-muted"
            />
          </div>
          {previewThumbUrl && (
            <button
              type="button"
              onClick={() => setUseClipThumb((v) => !v)}
              title={
                useClipThumb
                  ? lang === 'tr'
                    ? 'Örnek film karelerine dön'
                    : 'Switch back to cinema film stills'
                  : lang === 'tr'
                    ? 'Kendi klibimle önizle'
                    : 'Preview with my clip'
              }
              className={`p-1.5 rounded-lg border transition-colors shrink-0 ${
                useClipThumb
                  ? 'border-cc-accent bg-cc-accent-soft text-cc-accent-ink'
                  : 'border-cc-border bg-cc-subtle text-cc-muted hover:text-cc-text'
              }`}
            >
              <Film className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Target Edge (In / Out / Both) & Pro Duration Presets */}
        <div className="space-y-1.5">
          <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-cc-subtle border border-cc-border">
            {(
              [
                { id: 'in', labelTr: 'Giriş', labelEn: 'In' },
                { id: 'out', labelTr: 'Çıkış', labelEn: 'Out' },
                { id: 'both', labelTr: 'İkisi', labelEn: 'Both' },
              ] as const
            ).map((edge) => (
              <button
                key={edge.id}
                type="button"
                onClick={() => setTransitionTarget(edge.id)}
                className={`py-1 rounded-md text-[10.5px] font-semibold transition-colors ${
                  transitionTarget === edge.id
                    ? 'bg-cc-surface text-cc-text shadow-xs'
                    : 'text-cc-muted hover:text-cc-text'
                }`}
              >
                {lang === 'tr' ? edge.labelTr : edge.labelEn}
              </button>
            ))}
          </div>

          <div className="flex items-center justify-between gap-1 text-[10px]">
            <span className="text-cc-muted whitespace-nowrap">
              {lang === 'tr' ? 'Süre:' : 'Speed:'}
            </span>
            <div className="flex items-center gap-1">
              {[0.25, 0.35, 0.55, 0.85, 1.2].map((sec) => (
                <button
                  key={sec}
                  type="button"
                  onClick={() => {
                    setTransitionDuration(sec);
                    if (hasSelectedClipTransition) onUpdateTransitionDuration(sec);
                  }}
                  className={`px-1.5 py-0.5 rounded font-mono tabular-nums transition-colors ${
                    Math.abs(activeClipTransitionDuration - sec) < 0.03
                      ? 'bg-cc-accent-soft text-cc-accent-ink font-semibold'
                      : 'bg-cc-subtle text-cc-muted hover:text-cc-text'
                  }`}
                >
                  {sec}s
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Category Filter Buttons */}
        <div className="flex items-center gap-1 overflow-x-auto no-scrollbar pb-0.5">
          {(
            [
              { id: 'all', labelTr: 'Tümü', labelEn: 'All' },
              { id: 'trend', labelTr: 'Trend', labelEn: 'Trend' },
              { id: 'camera', labelTr: 'Kamera', labelEn: 'Camera' },
              { id: 'light', labelTr: 'Işık', labelEn: 'Light' },
              { id: 'classic', labelTr: 'Klasik', labelEn: 'Classic' },
              { id: 'glitch', labelTr: 'Glitch', labelEn: 'Glitch' },
            ] as { id: TransitionCategoryId; labelTr: string; labelEn: string }[]
          ).map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => setTransitionCategory(cat.id)}
              className={`px-2 py-1 rounded-md text-[10px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                transitionCategory === cat.id
                  ? 'bg-cc-accent-soft text-cc-accent-ink font-semibold'
                  : 'bg-cc-subtle text-cc-muted hover:text-cc-text'
              }`}
            >
              {lang === 'tr' ? cat.labelTr : cat.labelEn}
            </button>
          ))}
        </div>

        {/* Visual Animated A -> B Transitions Grid */}
        {filteredTransitions.length === 0 ? (
          <p className="py-8 text-center text-[11px] text-cc-muted">
            {lang === 'tr' ? 'Aramayla eşleşen geçiş bulunamadı.' : 'No matching transitions found.'}
          </p>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            {filteredTransitions.map((item) => {
              const isActive =
                selectedClip != null &&
                ((transitionTarget === 'in' && selectedClip.transitionIn === item.id) ||
                  (transitionTarget === 'out' && selectedClip.transitionOut === item.id) ||
                  (transitionTarget === 'both' &&
                    selectedClip.transitionIn === item.id &&
                    selectedClip.transitionOut === item.id));
              return (
                <button
                  key={item.id}
                  type="button"
                  draggable
                  onDragStart={(e) => {
                    const payload = JSON.stringify({
                      transition: item.id,
                      target: transitionTarget,
                      duration: transitionDuration,
                    });
                    e.dataTransfer.setData('application/x-clipcut-transition', payload);
                    e.dataTransfer.setData('text/plain', `clipcut-transition:${item.id}`);
                    e.dataTransfer.effectAllowed = 'copy';
                  }}
                  onClick={() =>
                    onApplyTransition(
                      isActive ? 'none' : item.id,
                      transitionTarget,
                      transitionDuration
                    )
                  }
                  title={`${lang === 'tr' ? item.descTr : item.descEn} — ${
                    lang === 'tr' ? 'Tıkla veya klibe sürükle' : 'Click or drag onto clip'
                  }`}
                  className={`group cc-hover-lift rounded-lg border overflow-hidden text-left cursor-grab active:cursor-grabbing ${
                    isActive
                      ? 'border-cc-accent ring-1 ring-cc-accent bg-cc-accent-soft/20'
                      : 'border-cc-border bg-cc-surface hover:border-cc-strong'
                  }`}
                >
                  <div className="relative">
                    <TransitionVisualPreview item={item} clipThumbOverride={activeClipOverride} />
                    {isActive && (
                      <span className="absolute top-1 right-1 w-4 h-4 rounded-full bg-cc-accent text-[#051316] flex items-center justify-center shadow">
                        <Check className="w-2.5 h-2.5 stroke-[3]" />
                      </span>
                    )}
                  </div>
                  <div className="px-2 py-1.5 space-y-0.5">
                    <p className="text-[11px] font-semibold text-cc-text truncate">
                      {lang === 'tr' ? item.labelTr : item.labelEn}
                    </p>
                    <p className="text-[9.5px] leading-snug text-cc-muted line-clamp-1">
                      {lang === 'tr' ? item.descTr : item.descEn}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        )}

        {/* Quick Batch & Clear Footer */}
        <div className="pt-2 border-t border-cc-border space-y-1.5">
          <button
            type="button"
            onClick={() => onApplyTransitionToAllV1('cross_dissolve', transitionDuration)}
            className="w-full py-1.5 px-2.5 rounded-lg bg-cc-accent/15 hover:bg-cc-accent/25 border border-cc-accent/45 text-[10.5px] font-semibold text-cc-accent-ink transition-colors whitespace-nowrap"
          >
            {lang === 'tr' ? 'Tüm V1 Video Kliplerine Çapraz Erime' : 'Cross Dissolve → All V1 Video Clips'}
          </button>
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => {
                const activeTr =
                  selectedClip && selectedClip.transitionIn !== 'none'
                    ? selectedClip.transitionIn
                    : 'cross_dissolve';
                onApplyTransitionToAllV1(activeTr, transitionDuration);
              }}
              className="py-1.5 px-2 rounded-lg bg-cc-subtle hover:bg-cc-hover border border-cc-border text-[10.5px] font-medium text-cc-text transition-colors whitespace-nowrap"
            >
              {lang === 'tr' ? 'Seçiliyi Tüm V1’e' : 'Apply Selected to V1'}
            </button>
            <button
              type="button"
              onClick={() => onApplyTransition('none', 'both', transitionDuration)}
              className="py-1.5 px-2 rounded-lg bg-cc-subtle hover:bg-cc-hover border border-cc-border text-[10.5px] font-medium text-cc-muted hover:text-cc-danger transition-colors whitespace-nowrap"
            >
              {lang === 'tr' ? 'Geçişi Kaldır' : 'Clear Transition'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
