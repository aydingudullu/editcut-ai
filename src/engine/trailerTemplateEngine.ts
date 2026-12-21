import {
  AspectRatio,
  AutoEditPlan,
  AutoEditShotSpec,
  CaptionStyle,
  DEFAULT_COLOR_GRADE,
  DEFAULT_TRANSFORM,
  EditPacing,
  Language,
  LutPresetId,
  MatchBroadcastOptions,
  MatchScorebugConfig,
  MatchScorebugEvent,
  MediaAsset,
  ProjectState,
  TimelineClip,
  TimelineMarker,
  TrailerTemplateId,
} from '../types/studio';
import { snapRangeToSentenceBoundaries } from './editorCommandsEngine';

/* ==================== HARFIYEN 8 OFFICIAL CAPTION STYLE THEMES ==================== */
export interface HarfiyenCaptionTheme {
  id: string;
  labelTr: string;
  labelEn: string;
  previewBg: string;
  previewText: string;
  previewAccent: string;
  patch: Partial<CaptionStyle>;
}

export const HARFIYEN_CAPTION_THEMES: HarfiyenCaptionTheme[] = [
  {
    id: 'classic',
    labelTr: 'Klasik',
    labelEn: 'Classic',
    previewBg: '#111114',
    previewText: '#F4F4F5',
    previewAccent: '#E5A93C',
    patch: {
      presetId: 'classic',
      fontFamily: 'Plus Jakarta Sans',
      fontWeight: 700,
      italic: false,
      fontSize: 54,
      letterSpacing: 0,
      textTransform: 'none',
      textAlign: 'center',
      textColor: '#F4F4F5',
      activeColor: '#E5A93C',
      bgEnabled: true,
      bgHex: '#09090B',
      bgOpacity: 0.72,
      bgRadius: 10,
      strokeWidth: 4,
      strokeColor: '#09090B',
      shadowEnabled: true,
      shadowBlur: 8,
      wordsPerLine: 4,
      animation: 'karaoke',
      effects: undefined,
    },
  },
  {
    id: 'viral_shorts',
    labelTr: 'Viral Shorts',
    labelEn: 'Viral Shorts',
    previewBg: '#18181B',
    previewText: '#FFFFFF',
    previewAccent: '#FACC15',
    patch: {
      presetId: 'viral_shorts',
      fontFamily: 'Montserrat',
      fontWeight: 900,
      italic: false,
      fontSize: 66,
      letterSpacing: 0.5,
      textTransform: 'uppercase',
      textAlign: 'center',
      textColor: '#FFFFFF',
      activeColor: '#FACC15',
      bgEnabled: false,
      bgHex: '#09090B',
      bgOpacity: 0,
      bgRadius: 8,
      strokeWidth: 7,
      strokeColor: '#09090B',
      shadowEnabled: true,
      shadowBlur: 14,
      wordsPerLine: 2,
      animation: 'box',
      effects: undefined,
    },
  },
  {
    id: 'neon_night',
    labelTr: 'Neon Gece',
    labelEn: 'Neon Night',
    previewBg: '#0B1020',
    previewText: '#E0F2FE',
    previewAccent: '#38BDF8',
    patch: {
      presetId: 'neon_night',
      fontFamily: 'Bricolage Grotesque',
      fontWeight: 800,
      italic: false,
      fontSize: 58,
      letterSpacing: 1,
      textTransform: 'none',
      textAlign: 'center',
      textColor: '#E0F2FE',
      activeColor: '#38BDF8',
      bgEnabled: true,
      bgHex: '#0B1020',
      bgOpacity: 0.62,
      bgRadius: 12,
      strokeWidth: 3,
      strokeColor: '#0369A1',
      shadowEnabled: true,
      shadowBlur: 18,
      wordsPerLine: 3,
      animation: 'pop',
      effects: undefined,
    },
  },
  {
    id: 'cinema',
    labelTr: 'Sinema',
    labelEn: 'Cinema',
    previewBg: '#141210',
    previewText: '#F5EFE6',
    previewAccent: '#F5D08A',
    patch: {
      presetId: 'cinema',
      fontFamily: 'Literata',
      fontWeight: 600,
      italic: true,
      fontSize: 48,
      letterSpacing: 0.5,
      textTransform: 'none',
      textAlign: 'center',
      textColor: '#F5EFE6',
      activeColor: '#F5D08A',
      bgEnabled: false,
      bgHex: '#000000',
      bgOpacity: 0,
      bgRadius: 4,
      strokeWidth: 3,
      strokeColor: '#09090B',
      shadowEnabled: true,
      shadowBlur: 16,
      wordsPerLine: 5,
      animation: 'fade',
      effects: undefined,
    },
  },
  {
    id: 'documentary',
    labelTr: 'Belgesel',
    labelEn: 'Documentary',
    previewBg: '#161A1D',
    previewText: '#F4F4F5',
    previewAccent: '#60A5FA',
    patch: {
      presetId: 'documentary',
      fontFamily: 'Outfit',
      fontWeight: 600,
      italic: false,
      fontSize: 46,
      letterSpacing: 0,
      textTransform: 'none',
      textAlign: 'center',
      textColor: '#F4F4F5',
      activeColor: '#60A5FA',
      bgEnabled: true,
      bgHex: '#09090B',
      bgOpacity: 0.8,
      bgRadius: 6,
      strokeWidth: 0,
      strokeColor: '#09090B',
      shadowEnabled: false,
      shadowBlur: 0,
      wordsPerLine: 6,
      animation: 'underline',
      effects: undefined,
    },
  },
  {
    id: 'minimal',
    labelTr: 'Minimal',
    labelEn: 'Minimal',
    previewBg: '#19191E',
    previewText: '#E4E4E7',
    previewAccent: '#FFFFFF',
    patch: {
      presetId: 'minimal',
      fontFamily: 'Plus Jakarta Sans',
      fontWeight: 500,
      italic: false,
      fontSize: 44,
      letterSpacing: 0.5,
      textTransform: 'lowercase',
      textAlign: 'center',
      textColor: '#D4D4D8',
      activeColor: '#FFFFFF',
      bgEnabled: false,
      bgHex: '#09090B',
      bgOpacity: 0,
      bgRadius: 8,
      strokeWidth: 2,
      strokeColor: '#09090B',
      shadowEnabled: true,
      shadowBlur: 12,
      wordsPerLine: 5,
      animation: 'fade',
      effects: undefined,
    },
  },
  {
    id: 'punch_caps',
    labelTr: 'Büyük Harf Punch',
    labelEn: 'Impact Caps',
    previewBg: '#1F1215',
    previewText: '#FFFFFF',
    previewAccent: '#F97316',
    patch: {
      presetId: 'punch_caps',
      fontFamily: 'Montserrat',
      fontWeight: 900,
      italic: false,
      fontSize: 70,
      letterSpacing: 1.5,
      textTransform: 'uppercase',
      textAlign: 'center',
      textColor: '#FFFFFF',
      activeColor: '#F97316',
      bgEnabled: false,
      bgHex: '#09090B',
      bgOpacity: 0,
      bgRadius: 6,
      strokeWidth: 8,
      strokeColor: '#09090B',
      shadowEnabled: true,
      shadowBlur: 16,
      wordsPerLine: 1,
      animation: 'pop',
      effects: undefined,
    },
  },
  {
    id: 'typewriter',
    labelTr: 'Daktilo',
    labelEn: 'Typewriter',
    previewBg: '#0D1412',
    previewText: '#D1FAE5',
    previewAccent: '#34D399',
    patch: {
      presetId: 'typewriter',
      fontFamily: 'JetBrains Mono',
      fontWeight: 700,
      italic: false,
      fontSize: 42,
      letterSpacing: 1,
      textTransform: 'none',
      textAlign: 'left',
      textColor: '#D1FAE5',
      activeColor: '#34D399',
      bgEnabled: true,
      bgHex: '#09090B',
      bgOpacity: 0.85,
      bgRadius: 4,
      strokeWidth: 0,
      strokeColor: '#09090B',
      shadowEnabled: false,
      shadowBlur: 0,
      wordsPerLine: 5,
      animation: 'typewriter',
      effects: undefined,
    },
  },
  {
    id: 'match_broadcast',
    labelTr: 'Maç Yayını / Skor',
    labelEn: 'Match Broadcast',
    previewBg: '#0C1613',
    previewText: '#F8FAFC',
    previewAccent: '#2FB37E',
    patch: {
      presetId: 'match_broadcast',
      fontFamily: 'Montserrat',
      fontWeight: 800,
      italic: false,
      fontSize: 46,
      letterSpacing: 0.5,
      textTransform: 'uppercase',
      textAlign: 'center',
      textColor: '#F8FAFC',
      activeColor: '#2FB37E',
      bgEnabled: true,
      bgHex: '#090D12',
      bgOpacity: 0.84,
      bgRadius: 6,
      strokeWidth: 2,
      strokeColor: '#050709',
      shadowEnabled: true,
      shadowBlur: 10,
      positionY: 86,
      wordsPerLine: 5,
      animation: 'karaoke',
      effects: undefined,
    },
  },

  // ---- Schema v2 theme pack: layered strokes, glow, word boxes, spring entry, keyword emphasis
  {
    id: 'bold_pop',
    labelTr: 'Kalın Patlama',
    labelEn: 'Bold Pop',
    previewBg: '#0A0A0A',
    previewText: '#FFFFFF',
    previewAccent: '#22C55E',
    patch: {
      presetId: 'bold_pop',
      fontFamily: 'Montserrat',
      fontWeight: 900,
      italic: false,
      fontSize: 64,
      letterSpacing: 0,
      textTransform: 'uppercase',
      textAlign: 'center',
      textColor: '#FFFFFF',
      activeColor: '#FACC15',
      bgEnabled: false,
      bgHex: '#000000',
      bgOpacity: 0,
      bgRadius: 0,
      strokeWidth: 0,
      strokeColor: '#000000',
      shadowEnabled: false,
      shadowBlur: 0,
      wordsPerLine: 3,
      animation: 'karaoke',
      effects: {
        strokes: [{ color: '#000000', width: 7 }],
        shadows: [{ color: 'rgba(0, 0, 0, 0.7)', blur: 0, offsetX: 0, offsetY: 6 }],
        active: { scale: 1.08, lift: 3 },
        entry: { type: 'spring', duration: 0.32, stagger: 0.05, bounce: 0.45 },
        emphasis: { enabled: true, color: '#22C55E', scale: 1.12, emoji: true, maxPerLine: 1 },
        layout: { lineBreak: 'semantic', maxCharsPerLine: 16, maxLines: 2 },
      },
    },
  },
  {
    id: 'gradient_glow',
    labelTr: 'Gradyan Işıltı',
    labelEn: 'Gradient Glow',
    previewBg: '#0B0B1A',
    previewText: '#C4B5FD',
    previewAccent: '#F472B6',
    patch: {
      presetId: 'gradient_glow',
      fontFamily: 'Bricolage Grotesque',
      fontWeight: 800,
      italic: false,
      fontSize: 58,
      letterSpacing: 0.5,
      textTransform: 'none',
      textAlign: 'center',
      textColor: '#E9D5FF',
      activeColor: '#FFFFFF',
      bgEnabled: false,
      bgHex: '#000000',
      bgOpacity: 0,
      bgRadius: 0,
      strokeWidth: 0,
      strokeColor: '#000000',
      shadowEnabled: false,
      shadowBlur: 0,
      wordsPerLine: 4,
      animation: 'karaoke',
      effects: {
        fill: {
          type: 'gradient',
          angle: 90,
          stops: [
            { offset: 0, color: '#F472B6' },
            { offset: 0.5, color: '#A78BFA' },
            { offset: 1, color: '#60A5FA' },
          ],
        },
        shadows: [
          { color: 'rgba(167, 139, 250, 0.85)', blur: 18, offsetX: 0, offsetY: 0 },
          { color: 'rgba(0, 0, 0, 0.55)', blur: 6, offsetX: 0, offsetY: 3 },
        ],
        active: { scale: 1.04, lift: 0 },
        inactiveOpacity: 0.5,
        entry: { type: 'fade', duration: 0.25, stagger: 0.04, bounce: 0 },
        layout: { lineBreak: 'semantic', maxLines: 2 },
      },
    },
  },
  {
    id: 'highlight_box',
    labelTr: 'Vurgu Kutusu',
    labelEn: 'Highlight Box',
    previewBg: '#111114',
    previewText: '#FFFFFF',
    previewAccent: '#7C3AED',
    patch: {
      presetId: 'highlight_box',
      fontFamily: 'Outfit',
      fontWeight: 800,
      italic: false,
      fontSize: 56,
      letterSpacing: 0,
      textTransform: 'none',
      textAlign: 'center',
      textColor: '#FFFFFF',
      activeColor: '#FFFFFF',
      bgEnabled: false,
      bgHex: '#000000',
      bgOpacity: 0,
      bgRadius: 0,
      strokeWidth: 3,
      strokeColor: '#000000',
      shadowEnabled: true,
      shadowBlur: 8,
      wordsPerLine: 4,
      animation: 'fade',
      effects: {
        wordBox: {
          mode: 'active',
          color: '#7C3AED',
          opacity: 1,
          padding: 9,
          radius: 10,
          activeTextColor: '#FFFFFF',
        },
        active: { scale: 1.06, lift: 0 },
        inactiveOpacity: 0.7,
        entry: { type: 'slide', duration: 0.3, stagger: 0.04, bounce: 0.2 },
        emphasis: { enabled: true, color: '#FDE047', scale: 1, emoji: false, maxPerLine: 1 },
        layout: { lineBreak: 'semantic', maxLines: 2 },
      },
    },
  },
  {
    id: 'soft_pill',
    labelTr: 'Hap Kutular',
    labelEn: 'Soft Pills',
    previewBg: '#1C1C20',
    previewText: '#F4F4F5',
    previewAccent: '#38BDF8',
    patch: {
      presetId: 'soft_pill',
      fontFamily: 'Plus Jakarta Sans',
      fontWeight: 700,
      italic: false,
      fontSize: 48,
      letterSpacing: 0,
      textTransform: 'none',
      textAlign: 'center',
      textColor: '#F4F4F5',
      activeColor: '#38BDF8',
      bgEnabled: false,
      bgHex: '#000000',
      bgOpacity: 0,
      bgRadius: 0,
      strokeWidth: 0,
      strokeColor: '#000000',
      shadowEnabled: false,
      shadowBlur: 0,
      wordsPerLine: 4,
      animation: 'karaoke',
      effects: {
        wordBox: { mode: 'all', color: '#0A0A0C', opacity: 0.72, padding: 7, radius: 14 },
        active: { scale: 1, lift: 0 },
        entry: { type: 'fade', duration: 0.2, stagger: 0.03, bounce: 0 },
        layout: { lineBreak: 'semantic', maxLines: 2 },
      },
    },
  },
  {
    id: 'double_outline',
    labelTr: 'Çift Kontur',
    labelEn: 'Double Outline',
    previewBg: '#0F0F12',
    previewText: '#FFFFFF',
    previewAccent: '#F43F5E',
    patch: {
      presetId: 'double_outline',
      fontFamily: 'Montserrat',
      fontWeight: 800,
      italic: false,
      fontSize: 60,
      letterSpacing: 0.5,
      textTransform: 'uppercase',
      textAlign: 'center',
      textColor: '#FFFFFF',
      activeColor: '#FDE047',
      bgEnabled: false,
      bgHex: '#000000',
      bgOpacity: 0,
      bgRadius: 0,
      strokeWidth: 4,
      strokeColor: '#000000',
      shadowEnabled: false,
      shadowBlur: 0,
      wordsPerLine: 3,
      animation: 'pop',
      effects: {
        strokes: [{ color: '#F43F5E', width: 10 }],
        shadows: [{ color: 'rgba(244, 63, 94, 0.55)', blur: 14, offsetX: 0, offsetY: 0 }],
        entry: { type: 'spring', duration: 0.36, stagger: 0.06, bounce: 0.5 },
        emphasis: { enabled: true, scale: 1.1, emoji: true, maxPerLine: 1 },
        layout: { lineBreak: 'semantic', maxCharsPerLine: 18, maxLines: 2 },
      },
    },
  },
  {
    id: 'hormozi_punch',
    labelTr: 'Hormozi Punch',
    labelEn: 'Hormozi Punch',
    previewBg: '#09090B',
    previewText: '#FFFFFF',
    previewAccent: '#22C55E',
    patch: {
      presetId: 'hormozi_punch',
      fontFamily: 'Montserrat',
      fontWeight: 900,
      italic: false,
      fontSize: 64,
      letterSpacing: 0.4,
      textTransform: 'uppercase',
      textAlign: 'center',
      textColor: '#FFFFFF',
      activeColor: '#22C55E',
      bgEnabled: false,
      bgHex: '#000000',
      bgOpacity: 0,
      bgRadius: 0,
      strokeWidth: 6,
      strokeColor: '#000000',
      shadowEnabled: true,
      shadowBlur: 10,
      wordsPerLine: 3,
      animation: 'pop',
      effects: {
        shadows: [{ color: 'rgba(0, 0, 0, 0.9)', blur: 0, offsetX: 0, offsetY: 5 }],
        active: { scale: 1.12, lift: 5, color: '#22C55E' },
        entry: { type: 'spring', duration: 0.28, stagger: 0.04, bounce: 0.45 },
        emphasis: { enabled: true, color: '#FACC15', scale: 1.16, emoji: true, maxPerLine: 1 },
        layout: { lineBreak: 'semantic', maxCharsPerLine: 18, maxLines: 2 },
      },
    },
  },
  {
    id: 'clean_creator',
    labelTr: 'Temiz Üretici',
    labelEn: 'Clean Creator',
    previewBg: '#121216',
    previewText: '#FAFAFA',
    previewAccent: '#38BDF8',
    patch: {
      presetId: 'clean_creator',
      fontFamily: 'Plus Jakarta Sans',
      fontWeight: 800,
      italic: false,
      fontSize: 54,
      letterSpacing: -0.2,
      textTransform: 'none',
      textAlign: 'center',
      textColor: '#FAFAFA',
      activeColor: '#38BDF8',
      bgEnabled: false,
      bgHex: '#000000',
      bgOpacity: 0,
      bgRadius: 0,
      strokeWidth: 2,
      strokeColor: '#09090B',
      shadowEnabled: true,
      shadowBlur: 12,
      wordsPerLine: 4,
      animation: 'karaoke',
      effects: {
        shadows: [{ color: 'rgba(0, 0, 0, 0.72)', blur: 10, offsetX: 0, offsetY: 3 }],
        active: { scale: 1.06, lift: 2, color: '#38BDF8' },
        inactiveOpacity: 0.78,
        entry: { type: 'fade', duration: 0.22, stagger: 0.03, bounce: 0 },
        emphasis: { enabled: true, color: '#FBBF24', scale: 1.1, emoji: false, maxPerLine: 1 },
        layout: { lineBreak: 'semantic', maxCharsPerLine: 22, maxLines: 2 },
      },
    },
  },
  {
    id: 'fire_reels',
    labelTr: 'Reels Alev',
    labelEn: 'Fire Reels',
    previewBg: '#180B0D',
    previewText: '#FFFFFF',
    previewAccent: '#EF4444',
    patch: {
      presetId: 'fire_reels',
      fontFamily: 'Outfit',
      fontWeight: 900,
      italic: false,
      fontSize: 58,
      letterSpacing: 0.3,
      textTransform: 'uppercase',
      textAlign: 'center',
      textColor: '#FFFFFF',
      activeColor: '#FFFFFF',
      bgEnabled: false,
      bgHex: '#000000',
      bgOpacity: 0,
      bgRadius: 0,
      strokeWidth: 4,
      strokeColor: '#09090B',
      shadowEnabled: true,
      shadowBlur: 8,
      wordsPerLine: 3,
      animation: 'fade',
      effects: {
        wordBox: {
          mode: 'active',
          color: '#EF4444',
          opacity: 1,
          padding: 9,
          radius: 10,
          activeTextColor: '#FFFFFF',
        },
        active: { scale: 1.08, lift: 2 },
        inactiveOpacity: 0.75,
        entry: { type: 'slide', duration: 0.26, stagger: 0.04, bounce: 0.2 },
        emphasis: { enabled: true, color: '#FDE047', scale: 1.1, emoji: true, maxPerLine: 1 },
        layout: { lineBreak: 'semantic', maxCharsPerLine: 18, maxLines: 2 },
      },
    },
  },
];

/** Curated top viral presets surfaced in the fast on-stage 1-click preset strip. */
export const VIRAL_STAGE_PRESET_IDS: string[] = [
  'hormozi_punch',
  'viral_shorts',
  'bold_pop',
  'fire_reels',
  'highlight_box',
  'clean_creator',
  'gradient_glow',
  'double_outline',
  'classic',
];

/* ==================== AUTO-EDIT & TRAILER TEMPLATES ==================== */
export interface TrailerTemplateSpec {
  id: TrailerTemplateId;
  nameTr: string;
  nameEn: string;
  tagTr: string;
  tagEn: string;
  descTr: string;
  descEn: string;
  defaultAspect: AspectRatio;
  defaultDurationSec: number;
  defaultPacing: EditPacing;
  defaultLut: LutPresetId;
  defaultLufs: -23 | -16 | -14;
  captionPresetId: string;
}

export const TRAILER_TEMPLATES: TrailerTemplateSpec[] = [
  {
    id: 'trailer',
    nameTr: 'Sinema Fragmanı (Trailer)',
    nameEn: 'Cinema Trailer',
    tagTr: '3 Perde · Yükselen Tempo',
    tagEn: '3-Act · Escalating Cuts',
    descTr: 'Yavaş atmosferik açılış, orta gerilim inşası, hızlanan montaj kesimleri, siyaha düşüş flaşları ve final başlık kartı.',
    descEn: 'Cold open hook, dramatic setup, escalating rapid-fire montage with dip-to-black impact cuts, and grand end title card.',
    defaultAspect: '16:9',
    defaultDurationSec: 30,
    defaultPacing: 'balanced',
    defaultLut: 'teal_orange',
    defaultLufs: -14,
    captionPresetId: 'cinema',
  },
  {
    id: 'teaser',
    nameTr: 'Teaser (Gizemli Tanıtım)',
    nameEn: 'Atmospheric Teaser',
    tagTr: 'Kısa · Gerilim & Sürpriz',
    tagEn: 'Short · Suspense Reveal',
    descTr: 'Karanlık Noir / Matte tonlama, gizemli siyah başlık kartları, nefes kesen duraklamalar ve ani final vuruşu.',
    descEn: 'Moody Noir/Matte grade, cryptic black-screen title cards, deliberate pacing, and sudden stinger reveal.',
    defaultAspect: '16:9',
    defaultDurationSec: 15,
    defaultPacing: 'slow',
    defaultLut: 'noir',
    defaultLufs: -16,
    captionPresetId: 'minimal',
  },
  {
    id: 'movie_summary',
    nameTr: 'Film / Dizi Özeti (Hikaye Kurgusu)',
    nameEn: 'Movie / Series Summary',
    tagTr: '4 Perde · Kronolojik Anlatı · 1.5–4dk',
    tagEn: '4-Act · Story Recap · 1.5–4m',
    descTr: 'Uzun film veya dizi bölümlerinden giriş, gelişme, kırılma/çatışma ve final sahnelerini diyalog ve aksiyon zirvelerinden otomatik seçerek akıcı özet kurgular.',
    descEn: 'Distills full movies or episodes into a 4-act chronological narrative recap (Setup, Rising Action, Climax, Resolution) from dialogue & energy peaks.',
    defaultAspect: '16:9',
    defaultDurationSec: 90,
    defaultPacing: 'balanced',
    defaultLut: 'matte_film',
    defaultLufs: -16,
    captionPresetId: 'cinema',
  },
  {
    id: 'video_summary',
    nameTr: 'Akıllı Video Özeti (Recap)',
    nameEn: 'Smart Video Summary (Recap)',
    tagTr: 'Önemli Anlar · Temiz Kesim · 45–120sn',
    tagEn: 'Key Moments · Crisp Recap · 45–120s',
    descTr: 'Uzun YouTube, vlog, konferans veya etkinlik videolarından en önemli konuşma ve vurucu anları kronolojik sırayla derleyerek hızlı özet video çıkarır.',
    descEn: 'Condenses long YouTube, vlog, lecture, or event recordings into a crisp chronological highlight recap built from key dialogue and energy peaks.',
    defaultAspect: '16:9',
    defaultDurationSec: 60,
    defaultPacing: 'balanced',
    defaultLut: 'rec709',
    defaultLufs: -14,
    captionPresetId: 'classic',
  },
  {
    id: 'match_highlights',
    nameTr: 'Maç Özeti (Yayın Standardı)',
    nameEn: 'Match Highlights (Broadcast)',
    tagTr: 'Skorboard · L-Cut Tekrar · 2.5–8dk',
    tagEn: 'Scorebug · L-Cut Replays · 2.5–8m',
    descTr: 'beIN / UEFA özet standardı: başlama düdüğü, gol/penaltı/VAR/kırmızı kart, spiker konuşurken V2 L-Cut ağır çekim tekrarlar, canlı skorboard ve devre/maç sonu anonsları.',
    descEn: 'UEFA/Premier League broadcast standard: kickoff, goals/penalties/VAR/cards, V2 muted slow-mo L-cut replays over commentary, live scorebug, and HT/FT announcements.',
    defaultAspect: '16:9',
    defaultDurationSec: 150,
    defaultPacing: 'balanced',
    defaultLut: 'rec709',
    defaultLufs: -14,
    captionPresetId: 'match_broadcast',
  },
  {
    id: 'reels',
    nameTr: 'Viral Reels / Shorts (9:16)',
    nameEn: 'Viral Reels / Shorts',
    tagTr: 'Dikey 9:16 · 1.2s Kanca',
    tagEn: 'Vertical 9:16 · Fast Hook',
    descTr: 'İlk 1.2 saniyede dikkat çeken dikey doldurma (Fill) kesimi, yüksek enerjili geçişler ve büyük sarı kutu altyazı.',
    descEn: 'Instant 1.2s hook in 9:16 vertical fill, snappy pacing, and bold high-retention kinetic box captions.',
    defaultAspect: '9:16',
    defaultDurationSec: 15,
    defaultPacing: 'fast',
    defaultLut: 'kodachrome',
    defaultLufs: -14,
    captionPresetId: 'viral_shorts',
  },
  {
    id: 'music_montage',
    nameTr: 'Müzik Klibi / Ritim Montajı',
    nameEn: 'Music Beat Montage',
    tagTr: 'Speed Ramp · Ritmik Kesim',
    tagEn: 'Speed Ramp · Beat Cuts',
    descTr: 'Ritim vuruşlarına oturan hızlı kesimler, Bullet Dip & Flash Fast hız eğrileri ve sinematik Teal & Orange renk.',
    descEn: 'Rhythmic beat-aligned cuts with Bullet Dip & Flash Fast speed ramps and vivid Teal & Orange grading.',
    defaultAspect: '16:9',
    defaultDurationSec: 30,
    defaultPacing: 'fast',
    defaultLut: 'teal_orange',
    defaultLufs: -14,
    captionPresetId: 'neon_night',
  },
  {
    id: 'documentary',
    nameTr: 'Belgesel / Röportaj',
    nameEn: 'Documentary Story',
    tagTr: 'Dengeli · -16 LUFS Anlatı',
    tagEn: 'Measured · -16 LUFS Story',
    descTr: 'Yumuşak çapraz erimeler, Matte Film tonlaması, hikaye odaklı sahne akışı ve okunaklı belgesel altyazı teması.',
    descEn: 'Measured cross-dissolves, Matte Film grade, story-led rhythm, and clean broadcast documentary captions.',
    defaultAspect: '16:9',
    defaultDurationSec: 45,
    defaultPacing: 'slow',
    defaultLut: 'matte_film',
    defaultLufs: -16,
    captionPresetId: 'documentary',
  },
  {
    id: 'product_promo',
    nameTr: 'Ürün / Lansman Tanıtımı',
    nameEn: 'Product Launch Promo',
    tagTr: 'Net Rec.709 · CTA Final',
    tagEn: 'Crisp Rec.709 · CTA End',
    descTr: 'Keskin Rec.709 renk profili, dinamik kaydırma geçişleri, özellik vurgu başlıkları ve güçlü kapanış çağrısı.',
    descEn: 'Crisp Rec.709 color clarity, dynamic slide transitions, feature callout cards, and clean finale CTA.',
    defaultAspect: '16:9',
    defaultDurationSec: 20,
    defaultPacing: 'balanced',
    defaultLut: 'rec709',
    defaultLufs: -14,
    captionPresetId: 'classic',
  },
];

// Deterministic Offline / Local AI Director Plan Generator (works even with zero API keys!)
export function buildLocalAutoEditPlan(params: {
  templateId: TrailerTemplateId;
  prompt: string;
  targetDurationSec: number;
  pacing: EditPacing;
  includeTitleCards: boolean;
  assets: MediaAsset[];
  lang: Language;
  matchOptions?: MatchBroadcastOptions;
}): AutoEditPlan {
  const { templateId, prompt, targetDurationSec, pacing, includeTitleCards, assets, lang, matchOptions } = params;
  const tpl = TRAILER_TEMPLATES.find((x) => x.id === templateId) ?? TRAILER_TEMPLATES[0];
  const visualAssets = assets.filter((a) => a.type === 'video' || a.type === 'image');
  const assetCount = Math.max(1, visualAssets.length);

  const pacingMult = pacing === 'fast' ? 0.72 : pacing === 'slow' ? 1.3 : 1.0;
  const shots: AutoEditShotSpec[] = [];

  // Extract a short title hint from user prompt if provided
  const cleanTitle =
    prompt.trim().length > 3
      ? prompt
          .trim()
          .split(/[.,!?\n]/)[0]
          .slice(0, 28)
          .toLocaleUpperCase(lang === 'tr' ? 'tr-TR' : 'en-US')
      : lang === 'tr'
        ? 'YENİ YAPIM'
        : 'NEW PRODUCTION';

  if (templateId === 'trailer') {
    // Classic 3-Act Hollywood Trailer Escalation Curve
    const pattern: Array<{
      act: string;
      relDur: number;
      speed: number;
      ramp: AutoEditShotSpec['speedRamp'];
      tIn: AutoEditShotSpec['transitionIn'];
      tOut: AutoEditShotSpec['transitionOut'];
      lut: LutPresetId;
      title?: { headline: string; subtext?: string; fullScreenBlack?: boolean };
    }> = [
      {
        act: lang === 'tr' ? 'PERDE I: AÇILIŞ' : 'ACT I: COLD OPEN',
        relDur: 0.16,
        speed: 0.9,
        ramp: 'ease_in_out',
        tIn: 'dip_black',
        tOut: 'cross_dissolve',
        lut: 'matte_film',
        title: includeTitleCards
          ? {
              headline: lang === 'tr' ? 'HER ŞEY BİR ANLA BAŞLAR' : 'IT BEGINS IN SILENCE',
              subtext: lang === 'tr' ? 'ÖZEL GÖSTERİM' : 'OFFICIAL TRAILER',
            }
          : undefined,
      },
      {
        act: lang === 'tr' ? 'PERDE I: DÜNYA' : 'ACT I: THE WORLD',
        relDur: 0.14,
        speed: 1.0,
        ramp: 'constant',
        tIn: 'cross_dissolve',
        tOut: 'dip_black',
        lut: 'teal_orange',
      },
      {
        act: lang === 'tr' ? 'PERDE II: ÇATIŞMA' : 'ACT II: STAKES RISE',
        relDur: 0.13,
        speed: 1.1,
        ramp: 'ease_in_out',
        tIn: 'dip_black',
        tOut: 'none',
        lut: 'teal_orange',
        title: includeTitleCards
          ? {
              headline: lang === 'tr' ? 'GERİ DÖNÜŞ YOK' : 'NO TURNING BACK',
              fullScreenBlack: true,
            }
          : undefined,
      },
      {
        act: lang === 'tr' ? 'PERDE II: HIZLANMA' : 'ACT II: ESCALATION',
        relDur: 0.1,
        speed: 1.25,
        ramp: 'flash_fast',
        tIn: 'none',
        tOut: 'dip_black',
        lut: 'kodachrome',
      },
      {
        act: lang === 'tr' ? 'PERDE III: MONTAJ 1' : 'ACT III: RAPID CUT 1',
        relDur: 0.08,
        speed: 1.4,
        ramp: 'flash_fast',
        tIn: 'dip_black',
        tOut: 'dip_black',
        lut: 'teal_orange',
      },
      {
        act: lang === 'tr' ? 'PERDE III: MONTAJ 2' : 'ACT III: RAPID CUT 2',
        relDur: 0.07,
        speed: 1.5,
        ramp: 'bullet_dip',
        tIn: 'dip_black',
        tOut: 'dip_black',
        lut: 'teal_orange',
      },
      {
        act: lang === 'tr' ? 'PERDE III: ZİRVE' : 'ACT III: CLIMAX',
        relDur: 0.09,
        speed: 0.85,
        ramp: 'bullet_dip',
        tIn: 'dip_black',
        tOut: 'dip_black',
        lut: 'kodachrome',
        title: includeTitleCards
          ? {
              headline: lang === 'tr' ? 'ZAMAN TÜKENİYOR' : 'TIME IS RUNNING OUT',
            }
          : undefined,
      },
      {
        act: lang === 'tr' ? 'FİNAL: BAŞLIK KARTI' : 'FINALE: TITLE CARD',
        relDur: 0.14,
        speed: 0.9,
        ramp: 'ease_in_out',
        tIn: 'dip_black',
        tOut: 'dip_black',
        lut: 'noir',
        title: includeTitleCards
          ? {
              headline: cleanTitle,
              subtext: lang === 'tr' ? 'YAKINDA SİNEMALARDA' : 'COMING SOON',
              fullScreenBlack: true,
            }
          : undefined,
      },
    ];

    pattern.forEach((p, idx) => {
      shots.push({
        actLabel: p.act,
        assetIndex: idx % assetCount,
        sourceOffsetRatio: Number(((idx * 0.17) % 0.55).toFixed(2)),
        durationSec: Math.max(0.7, Number((targetDurationSec * p.relDur * pacingMult).toFixed(2))),
        speed: p.speed,
        speedRamp: p.ramp,
        transitionIn: p.tIn,
        transitionOut: p.tOut,
        lut: p.lut,
        titleCard: p.title,
      });
    });
  } else if (templateId === 'teaser') {
    const teaserSteps = [
      {
        act: lang === 'tr' ? 'GİZEMLİ AÇILIŞ' : 'CRYPTIC OPEN',
        relDur: 0.28,
        speed: 0.75,
        ramp: 'ease_in_out' as const,
        lut: 'noir' as LutPresetId,
        title: includeTitleCards
          ? { headline: lang === 'tr' ? 'BAZI SIRLAR...' : 'SOME SECRETS...', fullScreenBlack: true }
          : undefined,
      },
      {
        act: lang === 'tr' ? 'İPUCU KARE' : 'GLIMPSE',
        relDur: 0.18,
        speed: 1.0,
        ramp: 'bullet_dip' as const,
        lut: 'matte_film' as LutPresetId,
      },
      {
        act: lang === 'tr' ? 'ANİ FLAŞ KESİM' : 'FLASH STINGER',
        relDur: 0.14,
        speed: 1.6,
        ramp: 'flash_fast' as const,
        lut: 'noir' as LutPresetId,
      },
      {
        act: lang === 'tr' ? 'GERİLİM ZİRVESİ' : 'SUSPENSE PEAK',
        relDur: 0.16,
        speed: 0.8,
        ramp: 'ease_in_out' as const,
        lut: 'teal_orange' as LutPresetId,
      },
      {
        act: lang === 'tr' ? 'TEASER FİNALİ' : 'TEASER REVEAL',
        relDur: 0.24,
        speed: 1.0,
        ramp: 'constant' as const,
        lut: 'noir' as LutPresetId,
        title: includeTitleCards
          ? {
              headline: cleanTitle,
              subtext: lang === 'tr' ? 'TEASER · YAKINDA' : 'TEASER · SOON',
              fullScreenBlack: true,
            }
          : undefined,
      },
    ];
    teaserSteps.forEach((s, idx) => {
      shots.push({
        actLabel: s.act,
        assetIndex: idx % assetCount,
        sourceOffsetRatio: Number(((idx * 0.21) % 0.5).toFixed(2)),
        durationSec: Math.max(0.8, Number((targetDurationSec * s.relDur * pacingMult).toFixed(2))),
        speed: s.speed,
        speedRamp: s.ramp,
        transitionIn: 'dip_black',
        transitionOut: 'dip_black',
        lut: s.lut,
        titleCard: s.title,
      });
    });
  } else if (templateId === 'match_highlights') {
    const homeTeam = (matchOptions?.homeTeam || (lang === 'tr' ? 'EV' : 'HOM')).trim().slice(0, 5).toUpperCase();
    const awayTeam = (matchOptions?.awayTeam || (lang === 'tr' ? 'DEP' : 'AWY')).trim().slice(0, 5).toUpperCase();
    const enableReplays = matchOptions?.enableReplayLcut !== false;
    const keepAnnouncements = matchOptions?.keepAnnouncements !== false;

    const broadcastEvents: Array<{
      eventType: NonNullable<AutoEditShotSpec['eventType']>;
      actTr: string;
      actEn: string;
      minute: string;
      home: number;
      away: number;
      weight: number;
      offset: number;
      announcement?: boolean;
      hasReplay?: boolean;
      titleTr?: string;
      titleEn?: string;
    }> = [
      ...(keepAnnouncements
        ? [
            {
              eventType: 'kickoff' as const,
              actTr: 'BAŞLAMA DÜDÜĞÜ · ANONS',
              actEn: 'KICK-OFF ANNOUNCEMENT',
              minute: "00'",
              home: 0,
              away: 0,
              weight: 0.08,
              offset: 0.02,
              announcement: true,
              titleTr: `${homeTeam} vs ${awayTeam}`,
              titleEn: `${homeTeam} vs ${awayTeam}`,
            },
          ]
        : []),
      {
        eventType: 'chance',
        actTr: "KRİTİK ATAK · 14'",
        actEn: "EARLY CHANCE · 14'",
        minute: "14'",
        home: 0,
        away: 0,
        weight: 0.11,
        offset: 0.14,
      },
      {
        eventType: 'goal',
        actTr: "GOL! · 23'",
        actEn: "GOAL! · 23'",
        minute: "23'",
        home: 1,
        away: 0,
        weight: 0.14,
        offset: 0.25,
        hasReplay: true,
        titleTr: `GOL! ${homeTeam} 1 - 0 ${awayTeam}`,
        titleEn: `GOAL! ${homeTeam} 1 - 0 ${awayTeam}`,
      },
      {
        eventType: 'penalty',
        actTr: "PENALTI / VAR · 39'",
        actEn: "PENALTY / VAR · 39'",
        minute: "39'",
        home: 1,
        away: 1,
        weight: 0.13,
        offset: 0.38,
        hasReplay: true,
        titleTr: `PENALTI GOLÜ · 1 - 1`,
        titleEn: `PENALTY SCORED · 1 - 1`,
      },
      ...(keepAnnouncements
        ? [
            {
              eventType: 'halftime' as const,
              actTr: "İLK YARI SONU ANONSU · 45+2'",
              actEn: "HALF-TIME WHISTLE · 45+2'",
              minute: "45+2' HT",
              home: 1,
              away: 1,
              weight: 0.07,
              offset: 0.48,
              announcement: true,
              titleTr: `İLK YARI: ${homeTeam} 1 - 1 ${awayTeam}`,
              titleEn: `HALF-TIME: ${homeTeam} 1 - 1 ${awayTeam}`,
            },
            {
              eventType: 'second_half' as const,
              actTr: "İKİNCİ YARI BAŞLANGICI · 46'",
              actEn: "2ND HALF KICK-OFF · 46'",
              minute: "46'",
              home: 1,
              away: 1,
              weight: 0.06,
              offset: 0.54,
              announcement: true,
            },
          ]
        : []),
      {
        eventType: 'big_save',
        actTr: "KRİTİK KURTARIŞ / DİREK · 63'",
        actEn: "BIG SAVE / WOODWORK · 63'",
        minute: "63'",
        home: 1,
        away: 1,
        weight: 0.12,
        offset: 0.65,
        hasReplay: true,
      },
      {
        eventType: 'red_card',
        actTr: "KIRMIZI KART · 74'",
        actEn: "RED CARD · 74'",
        minute: "74'",
        home: 1,
        away: 1,
        weight: 0.09,
        offset: 0.74,
        hasReplay: true,
      },
      {
        eventType: 'goal',
        actTr: "GALİBİYET GOLÜ! · 86'",
        actEn: "LATE WINNER! · 86'",
        minute: "86'",
        home: 2,
        away: 1,
        weight: 0.13,
        offset: 0.83,
        hasReplay: true,
        titleTr: `GOL! ${homeTeam} 2 - 1 ${awayTeam}`,
        titleEn: `GOAL! ${homeTeam} 2 - 1 ${awayTeam}`,
      },
      ...(keepAnnouncements
        ? [
            {
              eventType: 'fulltime' as const,
              actTr: "MAÇ SONU DÜDÜĞÜ & KAPANIŞ · 90+4'",
              actEn: "FULL-TIME WHISTLE & SIGN-OFF · 90+4'",
              minute: "90+4' FT",
              home: 2,
              away: 1,
              weight: 0.07,
              offset: 0.91,
              announcement: true,
              titleTr: `MAÇ SONUCU: ${homeTeam} 2 - 1 ${awayTeam}`,
              titleEn: `FULL-TIME: ${homeTeam} 2 - 1 ${awayTeam}`,
            },
          ]
        : []),
    ];

    const totalWeight = broadcastEvents.reduce((acc, e) => acc + e.weight, 0) || 1;
    broadcastEvents.forEach((ev, idx) => {
      const dur = Math.max(2.6, Number(((targetDurationSec * (ev.weight / totalWeight)) * pacingMult).toFixed(2)));
      const replayDur = Number(Math.max(1.2, Math.min(dur * 0.4, 4.2)).toFixed(2));
      shots.push({
        actLabel: lang === 'tr' ? ev.actTr : ev.actEn,
        assetIndex: idx % assetCount,
        sourceOffsetRatio: Number(Math.min(0.82, ev.offset).toFixed(2)),
        durationSec: dur,
        speed: 1.0,
        speedRamp: 'constant',
        transitionIn: 'none',
        transitionOut: 'none',
        lut: 'rec709',
        eventType: ev.eventType,
        matchMinute: ev.minute,
        homeScore: ev.home,
        awayScore: ev.away,
        scoreDisplay: `${ev.home} - ${ev.away}`,
        isAnnouncement: Boolean(ev.announcement),
        replayOverlay:
          enableReplays && ev.hasReplay
            ? {
                sourceOffsetRatio: Number(Math.min(0.84, ev.offset + 0.04).toFixed(2)),
                startDelayRatio: 0.56,
                durationSec: replayDur,
                speed: 0.7,
                label: lang === 'tr' ? 'TEKRAR' : 'REPLAY',
              }
            : undefined,
        titleCard:
          includeTitleCards && ev.titleTr
            ? {
                headline: lang === 'tr' ? ev.titleTr : ev.titleEn || ev.titleTr,
                subtext: `${ev.minute} · ${lang === 'tr' ? 'MAÇ ÖZETİ' : 'MATCH HIGHLIGHTS'}`,
                fullScreenBlack: ev.eventType === 'fulltime',
              }
            : undefined,
      });
    });

    return {
      templateId,
      title: `${homeTeam} 2 - 1 ${awayTeam} · ${lang === 'tr' ? 'Maç Özeti' : 'Match Highlights'}`,
      summary:
        lang === 'tr'
          ? `${homeTeam} - ${awayTeam} yayın standardı maç özeti oluşturuldu (${shots.length} kritik an, V2 L-Cut spiker üstü tekrarlar ve canlı skorboard takibi).`
          : `Built ${homeTeam} vs ${awayTeam} broadcast match highlights (${shots.length} key moments, V2 commentary L-cut replays, and live scorebug).`,
      aspectRatio: '16:9',
      targetLufs: -14,
      captionPresetId: 'match_broadcast',
      matchInfo: {
        homeTeam,
        awayTeam,
        halfTimeScore: '1 - 1',
        finalScore: '2 - 1',
        leagueLabel: lang === 'tr' ? 'MAÇ ÖZETİ' : 'HIGHLIGHTS',
      },
      shots,
    };
  } else if (templateId === 'movie_summary' || templateId === 'video_summary') {
    const isMovie = templateId === 'movie_summary';
    const chapterSpecs = isMovie
      ? [
          { actTr: 'PERDE 1 · DÜNYA & AÇILIŞ', actEn: 'ACT 1 · OPENING & WORLD', offset: 0.05, weight: 0.13, card: true },
          { actTr: 'PERDE 1 · TETİKLEYİCİ OLAY', actEn: 'ACT 1 · INCITING INCIDENT', offset: 0.17, weight: 0.12, card: false },
          { actTr: 'PERDE 2 · GELİŞME & YOLCULUK', actEn: 'ACT 2 · RISING ACTION', offset: 0.32, weight: 0.14, card: false },
          { actTr: 'PERDE 2 · ORTA KIRILMA', actEn: 'ACT 2 · MIDPOINT TURN', offset: 0.48, weight: 0.15, card: true },
          { actTr: 'PERDE 3 · KRİZ & YÜZLEŞME', actEn: 'ACT 3 · CRISIS & CONFRONTATION', offset: 0.65, weight: 0.16, card: false },
          { actTr: 'PERDE 3 · ZİRVE (CLIMAX)', actEn: 'ACT 3 · CLIMAX', offset: 0.8, weight: 0.17, card: false },
          { actTr: 'PERDE 4 · FİNAL & ÇÖZÜM', actEn: 'ACT 4 · FINALE & RESOLUTION', offset: 0.91, weight: 0.13, card: true },
        ]
      : [
          { actTr: 'GİRİŞ & KONU ÖZETİ', actEn: 'INTRO & OVERVIEW', offset: 0.04, weight: 0.14, card: true },
          { actTr: 'ÖNEMLİ NOKTA 1', actEn: 'KEY HIGHLIGHT 1', offset: 0.2, weight: 0.17, card: false },
          { actTr: 'ÖNEMLİ NOKTA 2', actEn: 'KEY HIGHLIGHT 2', offset: 0.4, weight: 0.18, card: false },
          { actTr: 'ÖNEMLİ NOKTA 3', actEn: 'KEY HIGHLIGHT 3', offset: 0.6, weight: 0.18, card: false },
          { actTr: 'KRİTİK BÖLÜM', actEn: 'CORE TAKEAWAY', offset: 0.78, weight: 0.18, card: false },
          { actTr: 'ÖZET & KAPANIŞ', actEn: 'WRAP-UP & OUTRO', offset: 0.91, weight: 0.15, card: true },
        ];

    const totalW = chapterSpecs.reduce((s, c) => s + c.weight, 0) || 1;
    chapterSpecs.forEach((ch, idx) => {
      const dur = Math.max(3.5, Number(((targetDurationSec * (ch.weight / totalW)) * pacingMult).toFixed(2)));
      shots.push({
        actLabel: lang === 'tr' ? ch.actTr : ch.actEn,
        assetIndex: idx % assetCount,
        sourceOffsetRatio: ch.offset,
        durationSec: dur,
        speed: 1.0,
        speedRamp: 'constant',
        transitionIn: idx === 0 ? 'dip_black' : 'cross_dissolve',
        transitionOut: idx === chapterSpecs.length - 1 ? 'dip_black' : 'none',
        lut: tpl.defaultLut,
        titleCard:
          includeTitleCards && ch.card
            ? {
                headline:
                  idx === 0
                    ? cleanTitle
                    : idx === chapterSpecs.length - 1
                      ? lang === 'tr'
                        ? isMovie
                          ? 'FİNAL'
                          : 'ÖZET SONU'
                        : isMovie
                          ? 'FINALE'
                          : 'RECAP COMPLETE'
                      : lang === 'tr'
                        ? 'KIRILMA NOKTASI'
                        : 'TURNING POINT',
                subtext:
                  idx === 0
                    ? lang === 'tr'
                      ? isMovie
                        ? 'FİLM / DİZİ ÖZETİ'
                        : 'AKILLI VİDEO ÖZETİ'
                      : isMovie
                        ? 'MOVIE SUMMARY'
                        : 'VIDEO RECAP'
                    : undefined,
                fullScreenBlack: idx === chapterSpecs.length - 1 && isMovie,
              }
            : undefined,
      });
    });
  } else {
    // Reels, Music Montage, Documentary, Product Promo
    const shotCount = templateId === 'reels' || templateId === 'music_montage' ? 7 : 6;
    const baseDur = (targetDurationSec / shotCount) * pacingMult;
    for (let i = 0; i < shotCount; i++) {
      const isHook = i === 0;
      const isEnd = i === shotCount - 1;
      const dur = isHook && templateId === 'reels' ? 1.3 : Math.max(0.9, Number(baseDur.toFixed(2)));
      shots.push({
        actLabel: isHook
          ? lang === 'tr'
            ? 'KANCA / AÇILIŞ'
            : 'HOOK / INTRO'
          : isEnd
            ? lang === 'tr'
              ? 'KAPANIŞ / CTA'
              : 'FINALE / CTA'
            : `${lang === 'tr' ? 'SAHNE' : 'BEAT'} ${i + 1}`,
        assetIndex: i % assetCount,
        sourceOffsetRatio: Number(((i * 0.18) % 0.5).toFixed(2)),
        durationSec: dur,
        speed: templateId === 'music_montage' ? (i % 2 === 0 ? 1.25 : 0.9) : 1.0,
        speedRamp:
          templateId === 'music_montage'
            ? i % 2 === 0
              ? 'flash_fast'
              : 'bullet_dip'
            : templateId === 'documentary'
              ? 'constant'
              : 'ease_in_out',
        transitionIn:
          templateId === 'documentary'
            ? 'cross_dissolve'
            : templateId === 'product_promo'
              ? 'slide_left'
              : isHook
                ? 'dip_black'
                : 'none',
        transitionOut: isEnd ? 'dip_black' : templateId === 'documentary' ? 'cross_dissolve' : 'none',
        lut: tpl.defaultLut,
        titleCard:
          includeTitleCards && (isHook || isEnd)
            ? {
                headline: isHook
                  ? templateId === 'reels'
                    ? lang === 'tr'
                      ? 'BUNU GÖRMELİSİN'
                      : 'WATCH THIS'
                    : cleanTitle
                  : lang === 'tr'
                    ? 'DAHA FAZLASI İÇİN TAKİPTE KAL'
                    : 'DISCOVER MORE',
                subtext: isEnd ? cleanTitle : undefined,
                fullScreenBlack: isEnd && templateId === 'product_promo',
              }
            : undefined,
      });
    }
  }

  return {
    templateId,
    title: cleanTitle,
    summary:
      lang === 'tr'
        ? `${tpl.nameTr} kalıbı ile ${shots.length} çekimlik kurgu planı oluşturuldu (${tpl.defaultAspect}, ${tpl.defaultLut} renk profili).`
        : `Built a ${shots.length}-shot ${tpl.nameEn} edit blueprint (${tpl.defaultAspect}, ${tpl.defaultLut} LUT).`,
    aspectRatio: tpl.defaultAspect,
    targetLufs: tpl.defaultLufs,
    captionPresetId: tpl.captionPresetId,
    shots,
  };
}

export interface CutRangeMapItem {
  srcStart: number;
  srcEnd: number;
  destStart: number;
  speed: number;
}

/**
 * Remaps transcript captions onto cut timeline ranges, keeping ONLY words that
 * overlap at least one cut segment and shifting their timestamps accordingly.
 */
export function remapCaptionsToCutRanges(
  captions: ProjectState['captions'],
  cutRanges: CutRangeMapItem[]
): ProjectState['captions'] {
  if (captions.length === 0 || cutRanges.length === 0) return [];
  const remapped: ProjectState['captions'] = [];
  for (const r of cutRanges) {
    const safeSpeed = Math.max(0.25, r.speed || 1);
    for (const w of captions) {
      if (w.cut) continue;
      if (w.endTime > r.srcStart && w.startTime < r.srcEnd) {
        const newStart = Number(
          (r.destStart + Math.max(0, w.startTime - r.srcStart) / safeSpeed).toFixed(2)
        );
        const newEnd = Number(
          (
            r.destStart +
            Math.min(r.srcEnd - r.srcStart, Math.max(0.08, w.endTime - r.srcStart)) / safeSpeed
          ).toFixed(2)
        );
        if (newEnd > newStart + 0.02) {
          remapped.push({
            ...w,
            id: `${w.id}_cut_${Math.round(newStart * 100)}`,
            startTime: newStart,
            endTime: newEnd,
          });
        }
      }
    }
  }
  return remapped.sort((a, b) => a.startTime - b.startTime);
}

// Convert any approved AutoEditPlan (AI or Local) into real live ProjectState tracks, clips, title cards & Act markers
export function applyAutoEditPlanToProject(
  prev: ProjectState,
  plan: AutoEditPlan,
  assets: MediaAsset[],
  lang: Language
): ProjectState {
  const visualAssets = assets.filter((a) => a.type === 'video' || a.type === 'image');
  const nextClips: TimelineClip[] = [];
  const nextMarkers: TimelineMarker[] = [];

  let cursor = 0;
  const scorebugEvents: MatchScorebugEvent[] = [];
  const isMatchHighlights = plan.templateId === 'match_highlights';

  const cutVideoAssetIds = new Set<string>();
  const cutRanges: Array<{
    assetId: string;
    srcStart: number;
    srcEnd: number;
    destStart: number;
    speed: number;
  }> = [];

  // Detect which video assets had linked audio clips or audible waveform so we generate synced A1 cut clips
  const linkedAudioAssetIds = new Set(
    prev.clips.filter((c) => c.type === 'audio' && c.assetId).map((c) => c.assetId)
  );

  plan.shots.forEach((shot, idx) => {
    const dur = Math.max(0.5, Number(shot.durationSec) || 2.0);
    const asset = visualAssets.length > 0 ? visualAssets[Math.abs(shot.assetIndex) % visualAssets.length] : null;

    const markerColor = isMatchHighlights
      ? shot.eventType === 'goal' || shot.eventType === 'kickoff'
        ? '#2FB37E'
        : shot.eventType === 'penalty' || shot.eventType === 'red_card' || shot.eventType === 'var'
          ? '#E5484D'
          : shot.eventType === 'halftime' || shot.eventType === 'second_half' || shot.eventType === 'fulltime'
            ? '#3B82F6'
            : '#E5A93C'
      : idx === 0
        ? '#2FB37E'
        : idx === plan.shots.length - 1
          ? '#E5484D'
          : '#E5A93C';

    nextMarkers.push({
      id: `mk_act_${Date.now()}_${idx}`,
      time: Number(cursor.toFixed(2)),
      endTime: Number((cursor + dur).toFixed(2)),
      label: shot.matchMinute ? `${shot.matchMinute} ${shot.actLabel}` : shot.actLabel || `Shot ${idx + 1}`,
      color: markerColor,
      kind: isMatchHighlights ? 'highlight' : 'manual',
      eventType: shot.eventType,
      scoreSnapshot: shot.scoreDisplay,
    });

    if (isMatchHighlights) {
      let hScore = typeof shot.homeScore === 'number' ? shot.homeScore : 0;
      let aScore = typeof shot.awayScore === 'number' ? shot.awayScore : 0;
      if (shot.scoreDisplay && typeof shot.homeScore !== 'number') {
        const m = shot.scoreDisplay.match(/(\d+)\s*[-:]\s*(\d+)/);
        if (m) {
          hScore = Number(m[1]);
          aScore = Number(m[2]);
        }
      }
      scorebugEvents.push({
        timeSec: Number(cursor.toFixed(2)),
        endTimeSec: Number((cursor + dur).toFixed(2)),
        minute: shot.matchMinute || `${Math.min(90, idx * 10)}'`,
        homeScore: hScore,
        awayScore: aScore,
        eventType: shot.eventType,
        eventLabel: shot.actLabel,
        isReplay: false,
      });
    }

    let shotDur = dur;

    if (shot.titleCard?.fullScreenBlack) {
      nextClips.push({
        id: `clip_auto_blk_${Date.now()}_${idx}`,
        assetId: '',
        trackId: 'V1',
        name: shot.actLabel || 'Black Card',
        type: 'solid',
        startTime: Number(cursor.toFixed(3)),
        duration: shotDur,
        sourceOffset: 0,
        sourceDuration: shotDur,
        color: { ...DEFAULT_COLOR_GRADE },
        speed: 1,
        speedRamp: 'constant',
        transform: { ...DEFAULT_TRANSFORM },
        transitionIn: 'dip_black',
        transitionOut: 'dip_black',
        fadeIn: 0.15,
        fadeOut: 0.15,
        volume: 0,
        audioFadeIn: 0,
        audioFadeOut: 0,
        solidConfig: { color: '#050507', secondaryColor: '#111116', gradient: true },
      });
    } else if (asset && asset.type !== 'subtitle') {
      const safeSrcDur = Math.max(1, asset.duration || 5);
      const clipSpeed = Math.max(0.25, Math.min(4, Number(shot.speed) || 1));
      let srcOff = Number(
        Math.min(Math.max(0, safeSrcDur - 0.8), Math.max(0, shot.sourceOffsetRatio) * safeSrcDur).toFixed(2)
      );
      // Snap video cut boundaries to clean spoken sentence/word gaps when transcript exists so cuts NEVER chop mid-word
      if (asset.type === 'video' && !isMatchHighlights && prev.captions.length > 0) {
        const rawEnd = Math.min(safeSrcDur, srcOff + shotDur * clipSpeed);
        const snapped = snapRangeToSentenceBoundaries(srcOff, rawEnd, prev.captions, 2.0);
        const snappedSrcLen = Math.max(0.6, Math.min(safeSrcDur - snapped.start, snapped.end - snapped.start));
        srcOff = Number(Math.max(0, Math.min(safeSrcDur - 0.6, snapped.start)).toFixed(2));
        shotDur = Number(Math.max(0.6, snappedSrcLen / clipSpeed).toFixed(2));
        const lastMarker = nextMarkers[nextMarkers.length - 1];
        if (lastMarker) lastMarker.endTime = Number((cursor + shotDur).toFixed(2));
      }
      const shouldSpawnLinkedAudio =
        asset.type === 'video' &&
        (linkedAudioAssetIds.has(asset.id) || (asset.waveform && asset.waveform.some((p) => p > 0.004)));
      const linkGroupId = shouldSpawnLinkedAudio ? `lnk_auto_${Date.now()}_${idx}` : undefined;

      if (asset.type === 'video') {
        cutVideoAssetIds.add(asset.id);
        cutRanges.push({
          assetId: asset.id,
          srcStart: srcOff,
          srcEnd: srcOff + shotDur * clipSpeed,
          destStart: cursor,
          speed: clipSpeed,
        });
      }

      nextClips.push({
        id: `clip_auto_v1_${Date.now()}_${idx}`,
        assetId: asset.id,
        trackId: 'V1',
        linkGroupId,
        name: `${shot.actLabel} · ${asset.name}`,
        type: asset.type,
        startTime: Number(cursor.toFixed(3)),
        duration: shotDur,
        sourceOffset: srcOff,
        sourceDuration: safeSrcDur,
        audioMuted: shouldSpawnLinkedAudio,
        color: {
          ...DEFAULT_COLOR_GRADE,
          lut: shot.lut || (isMatchHighlights ? 'rec709' : 'teal_orange'),
          contrast: plan.templateId === 'trailer' || plan.templateId === 'teaser' ? 14 : 6,
          vignette: plan.templateId === 'trailer' || plan.templateId === 'teaser' ? 28 : 8,
        },
        speed: clipSpeed,
        speedRamp: shot.speedRamp || 'constant',
        transform: { ...DEFAULT_TRANSFORM },
        transitionIn: shot.transitionIn || 'none',
        transitionOut: shot.transitionOut || 'none',
        fadeIn: shot.transitionIn === 'dip_black' ? 0.18 : 0,
        fadeOut: shot.transitionOut === 'dip_black' ? 0.18 : 0,
        volume: shouldSpawnLinkedAudio ? 0 : 1,
        audioFadeIn: 0.08,
        audioFadeOut: 0.08,
      });

      if (shouldSpawnLinkedAudio) {
        nextClips.push({
          id: `clip_auto_a1_${Date.now()}_${idx}`,
          assetId: asset.id,
          trackId: 'A1',
          linkGroupId,
          name: `${shot.actLabel} (${lang === 'tr' ? 'Ses' : 'Audio'})`,
          type: 'audio',
          startTime: Number(cursor.toFixed(3)),
          duration: shotDur,
          sourceOffset: srcOff,
          sourceDuration: safeSrcDur,
          audioMuted: false,
          color: { ...DEFAULT_COLOR_GRADE },
          speed: clipSpeed,
          speedRamp: shot.speedRamp || 'constant',
          transform: { ...DEFAULT_TRANSFORM },
          transitionIn: 'none',
          transitionOut: 'none',
          fadeIn: 0,
          fadeOut: 0,
          volume: 1,
          audioFadeIn: 0.12,
          audioFadeOut: 0.16,
        });
      }

      // Match Highlights Commentary L-Cut Replay Cutaway on V2:
      // Plays slow-motion muted replay over the commentator's voice on V1/A1 WITHOUT adding extra runtime!
      if (isMatchHighlights && shot.replayOverlay) {
        const delayRatio = Math.max(0.35, Math.min(0.75, shot.replayOverlay.startDelayRatio ?? 0.56));
        const replayStart = Number((cursor + dur * delayRatio).toFixed(3));
        const maxRemain = Math.max(0.6, cursor + dur - replayStart);
        const replayDur = Number(Math.min(maxRemain, Math.max(0.8, shot.replayOverlay.durationSec || 2.2)).toFixed(3));
        const replaySrcOff = Number(
          Math.min(
            Math.max(0, safeSrcDur - 0.8),
            Math.max(0, shot.replayOverlay.sourceOffsetRatio ?? shot.sourceOffsetRatio) * safeSrcDur
          ).toFixed(2)
        );
        const replayLabel = shot.replayOverlay.label || (lang === 'tr' ? 'TEKRAR' : 'REPLAY');

        nextClips.push({
          id: `clip_auto_replay_${Date.now()}_${idx}`,
          assetId: asset.id,
          trackId: 'V2',
          name: `${replayLabel} · ${shot.matchMinute || ''} ${shot.actLabel}`,
          type: asset.type,
          startTime: replayStart,
          duration: replayDur,
          sourceOffset: replaySrcOff,
          sourceDuration: safeSrcDur,
          color: {
            ...DEFAULT_COLOR_GRADE,
            lut: 'rec709',
            contrast: 10,
            saturation: 8,
          },
          speed: Math.max(0.5, Math.min(0.88, Number(shot.replayOverlay.speed) || 0.7)),
          speedRamp: 'constant',
          audioMuted: true,
          transform: { ...DEFAULT_TRANSFORM },
          transitionIn: 'none',
          transitionOut: 'none',
          fadeIn: 0,
          fadeOut: 0,
          volume: 0,
          audioFadeIn: 0,
          audioFadeOut: 0,
        });

        nextMarkers.push({
          id: `mk_rep_${Date.now()}_${idx}`,
          time: Number(replayStart.toFixed(2)),
          label: `${replayLabel} (L-Cut)`,
          color: '#E5A93C',
        });

        const latestEv = scorebugEvents[scorebugEvents.length - 1];
        if (latestEv) {
          scorebugEvents.push({
            timeSec: Number(replayStart.toFixed(2)),
            endTimeSec: Number((replayStart + replayDur).toFixed(2)),
            minute: latestEv.minute,
            homeScore: latestEv.homeScore,
            awayScore: latestEv.awayScore,
            eventType: latestEv.eventType,
            eventLabel: `${replayLabel} · ${latestEv.minute}`,
            isReplay: true,
          });
        }
      }
    }

    if (shot.titleCard?.headline && !(isMatchHighlights && shot.replayOverlay)) {
      nextClips.push({
        id: `clip_auto_txt_${Date.now()}_${idx}`,
        assetId: '',
        trackId: 'V2',
        name: shot.titleCard.headline,
        type: 'text',
        startTime: Number(cursor.toFixed(3)),
        duration: shotDur,
        sourceOffset: 0,
        sourceDuration: shotDur,
        color: { ...DEFAULT_COLOR_GRADE },
        speed: 1,
        speedRamp: 'constant',
        transform: { ...DEFAULT_TRANSFORM },
        transitionIn: 'cross_dissolve',
        transitionOut: 'cross_dissolve',
        fadeIn: 0.2,
        fadeOut: 0.2,
        volume: 0,
        audioFadeIn: 0,
        audioFadeOut: 0,
        textConfig: {
          content: shot.titleCard.headline,
          subtext: shot.titleCard.subtext,
          fontFamily: plan.templateId === 'trailer' || plan.templateId === 'teaser' ? 'Literata' : 'Montserrat',
          fontSize: shot.titleCard.fullScreenBlack ? 72 : 58,
          fontWeight: 800,
          color: '#F4F4F5',
          bgColor: shot.titleCard.fullScreenBlack ? 'transparent' : 'rgba(9, 9, 11, 0.65)',
          align: 'center',
        },
      });
    }

    cursor += shotDur;
  });

  // Preserve ONLY independent background music / voiceover audio clips (NOT uncut linked audio of the cut video!)
  const existingMusicClips = prev.clips.filter(
    (c) => c.type === 'audio' && !cutVideoAssetIds.has(c.assetId)
  );
  for (const aud of existingMusicClips) {
    if (aud.startTime < cursor) {
      nextClips.push({
        ...aud,
        duration: Number(Math.min(aud.duration, Math.max(0.5, cursor - aud.startTime)).toFixed(3)),
        audioFadeIn: Math.max(aud.audioFadeIn, 0.3),
        audioFadeOut: Math.max(aud.audioFadeOut, 0.9),
      });
    }
  }

  // Remap existing transcript captions into the new cut timeline positions so ONLY kept segments appear!
  const nextCaptions =
    cutRanges.length > 0 ? remapCaptionsToCutRanges(prev.captions, cutRanges) : prev.captions;
  const nextTranslatedCaptions =
    cutRanges.length > 0 && prev.translatedCaptions?.length
      ? remapCaptionsToCutRanges(prev.translatedCaptions, cutRanges)
      : prev.translatedCaptions;

  const matchedCaptionTheme = HARFIYEN_CAPTION_THEMES.find((th) => th.id === plan.captionPresetId);
  const nextCaptionStyle: CaptionStyle = matchedCaptionTheme
    ? { ...prev.captionStyle, ...matchedCaptionTheme.patch }
    : prev.captionStyle;

  const nextScorebug: MatchScorebugConfig | undefined =
    isMatchHighlights && scorebugEvents.length > 0
      ? {
          enabled: true,
          homeTeam: plan.matchInfo?.homeTeam || (lang === 'tr' ? 'EV' : 'HOM'),
          awayTeam: plan.matchInfo?.awayTeam || (lang === 'tr' ? 'DEP' : 'AWY'),
          leagueLabel: plan.matchInfo?.leagueLabel || (lang === 'tr' ? 'MAÇ ÖZETİ' : 'HIGHLIGHTS'),
          events: scorebugEvents,
        }
      : undefined;

  return {
    ...prev,
    name: plan.title || prev.name || (lang === 'tr' ? 'AI Fragman Kurgusu' : 'AI Trailer Cut'),
    aspectRatio: plan.aspectRatio || prev.aspectRatio,
    cropFrame: {
      ...prev.cropFrame,
      fitMode: plan.aspectRatio === '9:16' ? 'fill' : prev.cropFrame.fitMode,
    },
    targetLufs: plan.targetLufs || prev.targetLufs,
    clips: nextClips,
    captions: nextCaptions,
    translatedCaptions: nextTranslatedCaptions,
    markers: nextMarkers,
    inOut: { inPoint: 0, outPoint: Number(cursor.toFixed(2)) },
    captionStyle: nextCaptionStyle,
    matchScorebug: nextScorebug,
  };
}
