import {
  ColorGrade,
  DEFAULT_COLOR_GRADE,
  LutPresetId,
  TransitionType,
  VideoEffectId,
} from '../types/studio';

export type EffectCategoryId = 'all' | 'trend' | 'camera' | 'light' | 'glitch' | 'retro';
export type TransitionCategoryId = 'all' | 'trend' | 'camera' | 'light' | 'classic' | 'glitch';

export interface VideoEffectCatalogItem {
  id: VideoEffectId;
  category: Exclude<EffectCategoryId, 'all'>;
  popular?: boolean;
  labelTr: string;
  labelEn: string;
  descTr: string;
  descEn: string;
  accent: string;
  previewClass: string;
  defaultIntensity: number;
}

export interface TransitionCatalogItem {
  id: TransitionType;
  category: Exclude<TransitionCategoryId, 'all'>;
  popular?: boolean;
  labelTr: string;
  labelEn: string;
  descTr: string;
  descEn: string;
  recommendedDuration: number;
  previewClass: string;
  badgeCode: string;
}

export interface LutCatalogItem {
  id: LutPresetId;
  labelTr: string;
  labelEn: string;
  swatch: string;
}

export const VIDEO_EFFECTS_CATALOG: VideoEffectCatalogItem[] = [
  {
    id: 'shake',
    category: 'trend',
    popular: true,
    labelTr: 'Sallan',
    labelEn: 'Camera Shake',
    descTr: 'Bas vuruşu ve aksiyon anları için kinetik kamera sarsıntısı',
    descEn: 'Kinetic camera impact shake for beat drops and action cuts',
    accent: '#00CAE0',
    previewClass: 'cc-fx-shake',
    defaultIntensity: 0.72,
  },
  {
    id: 'flash_strobe',
    category: 'trend',
    popular: true,
    labelTr: 'Siyah Flaş',
    labelEn: 'Strobe Flash',
    descTr: 'Ritimli koyu-parlak flaş vurgusu (Reels & TikTok trend)',
    descEn: 'Rhythmic dark/bright beat-sync flash pulse',
    accent: '#F59E0B',
    previewClass: 'cc-fx-flash',
    defaultIntensity: 0.68,
  },
  {
    id: 'zoom_pulse',
    category: 'trend',
    popular: true,
    labelTr: 'Nabız Zoom',
    labelEn: 'Zoom Pulse',
    descTr: 'Ritme eşlik eden yumuşak yakınlaşma-uzaklaşma darbesi',
    descEn: 'Rhythmic punch-in heartbeat camera zoom',
    accent: '#06B6D4',
    previewClass: 'cc-fx-zoom-pulse',
    defaultIntensity: 0.65,
  },
  {
    id: 'blur_focus',
    category: 'camera',
    popular: true,
    labelTr: 'Bulanıklık',
    labelEn: 'Soft Blur',
    descTr: 'Açılış, kapanış ve metin arkası için sinematik odak bulanıklığı',
    descEn: 'Smooth cinematic lens defocus for intros and backdrops',
    accent: '#38BDF8',
    previewClass: 'cc-fx-blur',
    defaultIntensity: 0.55,
  },
  {
    id: 'motion_sway',
    category: 'camera',
    labelTr: 'Işık Sarkacı',
    labelEn: 'Pendulum Sway',
    descTr: 'Elde çekim hissi veren akıcı kamera salınımı',
    descEn: 'Smooth handheld floating pendulum camera motion',
    accent: '#10B981',
    previewClass: 'cc-fx-sway',
    defaultIntensity: 0.6,
  },
  {
    id: 'dreamy_glow',
    category: 'light',
    popular: true,
    labelTr: 'Işıltı',
    labelEn: 'Dreamy Glow',
    descTr: 'Parlak alanlara yumuşak Pro-Mist hale ve sıcaklık katar',
    descEn: 'Soft Pro-Mist highlight bloom and warm ethereal glow',
    accent: '#FBBF24',
    previewClass: 'cc-fx-glow',
    defaultIntensity: 0.65,
  },
  {
    id: 'light_leak',
    category: 'light',
    popular: true,
    labelTr: 'Işık Sızması',
    labelEn: 'Light Leak',
    descTr: 'Analog lens kenarından akan sıcak anamorfik ışık hüzmesi',
    descEn: 'Sweeping warm amber analog lens light flare',
    accent: '#FB923C',
    previewClass: 'cc-fx-leak',
    defaultIntensity: 0.7,
  },
  {
    id: 'rgb_glitch',
    category: 'glitch',
    popular: true,
    labelTr: 'RGB Hata',
    labelEn: 'RGB Glitch',
    descTr: 'Dijital ekran yırtılması ve renk kanalı kayması',
    descEn: 'Digital frame tearing with RGB channel jitter',
    accent: '#F43F5E',
    previewClass: 'cc-fx-glitch',
    defaultIntensity: 0.68,
  },
  {
    id: 'chromatic_aberration',
    category: 'glitch',
    labelTr: 'Renk Kusması',
    labelEn: 'Chromatic Split',
    descTr: 'Cam prizması gibi camgöbeği-macenta kenar ayrışması',
    descEn: 'Stylized cyan/magenta prism lens edge separation',
    accent: '#A855F7',
    previewClass: 'cc-fx-chroma',
    defaultIntensity: 0.7,
  },
  {
    id: 'crt_scanlines',
    category: 'glitch',
    labelTr: 'TV Tarama',
    labelEn: 'CRT Scanlines',
    descTr: 'Retro yayın monitörü yatay tarama çizgileri',
    descEn: 'Retro broadcast monitor scanlines and subtle flicker',
    accent: '#22C55E',
    previewClass: 'cc-fx-crt',
    defaultIntensity: 0.65,
  },
  {
    id: 'vhs_retro',
    category: 'retro',
    popular: true,
    labelTr: 'VHS Retro',
    labelEn: 'VHS 90s Tape',
    descTr: '90lar kaset dokusu, sıcak solma ve hafif takip titreşimi',
    descEn: 'Warm 90s analog tape fade with tracking wobble',
    accent: '#EAB308',
    previewClass: 'cc-fx-vhs',
    defaultIntensity: 0.72,
  },
  {
    id: 'cinema_bars',
    category: 'retro',
    popular: true,
    labelTr: 'Sinema Şeridi',
    labelEn: 'Cinema 2.39:1',
    descTr: 'Üst-alt siyah geniş ekran anamorfik film çerçevesi',
    descEn: 'Widescreen theatrical letterbox bars with subtle depth',
    accent: '#64748B',
    previewClass: 'cc-fx-bars',
    defaultIntensity: 0.75,
  },
  {
    id: 'vignette_focus',
    category: 'retro',
    labelTr: 'Dramatik Vinyet',
    labelEn: 'Deep Vignette',
    descTr: 'Kenarları koyulaştırıp dikkati merkezdeki konuya odaklar',
    descEn: 'Dark radial edge framing focusing attention on center',
    accent: '#475569',
    previewClass: 'cc-fx-vignette',
    defaultIntensity: 0.72,
  },
  {
    id: 'mirror_split',
    category: 'camera',
    labelTr: 'Ayna Yansıma',
    labelEn: 'Mirror Split',
    descTr: 'Yatay simetrik ikili yansıma efekti',
    descEn: 'Symmetrical split horizontal reflection effect',
    accent: '#14B8A6',
    previewClass: 'cc-fx-mirror',
    defaultIntensity: 1,
  },
];

export const TRANSITIONS_CATALOG: TransitionCatalogItem[] = [
  {
    id: 'cross_dissolve',
    category: 'trend',
    popular: true,
    labelTr: 'Soldurma',
    labelEn: 'Cross Dissolve',
    descTr: 'İki sahneyi pürüzsüz opaklık geçişiyle birbirine eritir',
    descEn: 'Smooth opacity blend melting one clip into the next',
    recommendedDuration: 0.45,
    previewClass: 'cc-tr-dissolve',
    badgeCode: 'DIS',
  },
  {
    id: 'dip_white',
    category: 'trend',
    popular: true,
    labelTr: 'Beyaz Flaş',
    labelEn: 'Camera Flash',
    descTr: 'Beat-sync kesimler için hızlı beyaz kamera flaşı (0.25s)',
    descEn: 'Snappy bright white flash punctuation on the beat',
    recommendedDuration: 0.25,
    previewClass: 'cc-tr-white',
    badgeCode: 'FLS',
  },
  {
    id: 'flash_burn',
    category: 'trend',
    popular: true,
    labelTr: 'Parlama',
    labelEn: 'Film Burn',
    descTr: 'Sıcak turuncu-beyaz sinematik film yanığı ışık geçişi',
    descEn: 'Warm amber-white cinematic exposure flare across the cut',
    recommendedDuration: 0.35,
    previewClass: 'cc-tr-burn',
    badgeCode: 'BRN',
  },
  {
    id: 'whip_pan',
    category: 'trend',
    popular: true,
    labelTr: 'Kırbaç Pan',
    labelEn: 'Whip Pan',
    descTr: 'Hareket bulanıklığı ile hızlı kamera savurma geçişi',
    descEn: 'High-speed directional camera whip with motion blur',
    recommendedDuration: 0.3,
    previewClass: 'cc-tr-whip',
    badgeCode: 'WHP',
  },
  {
    id: 'zoom_in',
    category: 'camera',
    popular: true,
    labelTr: 'Yakınlaş',
    labelEn: 'Zoom In',
    descTr: 'İleri doğru hızlı lens punch-in zoom geçişi',
    descEn: 'Dynamic punch-in zoom momentum between scenes',
    recommendedDuration: 0.3,
    previewClass: 'cc-tr-zoom-in',
    badgeCode: 'ZM+',
  },
  {
    id: 'zoom_out',
    category: 'camera',
    labelTr: 'Uzaklaş',
    labelEn: 'Zoom Out',
    descTr: 'Geriye açılan geniş açı zoom-out geçişi',
    descEn: 'Pull-back wide zoom transition revealing next shot',
    recommendedDuration: 0.35,
    previewClass: 'cc-tr-zoom-out',
    badgeCode: 'ZM-',
  },
  {
    id: 'spin_zoom',
    category: 'camera',
    popular: true,
    labelTr: 'Çevirme',
    labelEn: 'Spin Cut',
    descTr: 'Dönerek yakınlaşan enerjik Reels kamera dönüşü',
    descEn: 'Rotational camera swirl with energetic zoom punch',
    recommendedDuration: 0.32,
    previewClass: 'cc-tr-spin',
    badgeCode: 'SPN',
  },
  {
    id: 'shake_cut',
    category: 'camera',
    popular: true,
    labelTr: 'Çarpıntı',
    labelEn: 'Shake Cut',
    descTr: 'Kesim noktasında yüksek enerjili darbe sarsıntısı',
    descEn: 'Impact camera jolt right at the scene cut',
    recommendedDuration: 0.28,
    previewClass: 'cc-tr-shake',
    badgeCode: 'SHK',
  },
  {
    id: 'blur_dissolve',
    category: 'light',
    popular: true,
    labelTr: 'Bulanık Geçiş',
    labelEn: 'Blur Fade',
    descTr: 'Optik odak kaybıyla yumuşak sahne erimesi',
    descEn: 'Soft optical defocus blur melt between clips',
    recommendedDuration: 0.45,
    previewClass: 'cc-tr-blur',
    badgeCode: 'BLR',
  },
  {
    id: 'dip_black',
    category: 'light',
    labelTr: 'Siyaha Karar',
    labelEn: 'Dip to Black',
    descTr: 'Bölüm sonları ve dramatik geçişler için kararma',
    descEn: 'Cinematic fade through pure black for chapter breaks',
    recommendedDuration: 0.55,
    previewClass: 'cc-tr-black',
    badgeCode: 'BLK',
  },
  {
    id: 'glitch_cut',
    category: 'glitch',
    popular: true,
    labelTr: 'Glitch Kesim',
    labelEn: 'Glitch Cut',
    descTr: 'Dijital RGB kayması ve parazitli sert kesim',
    descEn: 'Edgy digital RGB slicing distortion across the cut',
    recommendedDuration: 0.28,
    previewClass: 'cc-tr-glitch',
    badgeCode: 'GLT',
  },
  {
    id: 'slide_left',
    category: 'classic',
    labelTr: 'Sola Kaydır',
    labelEn: 'Slide Left',
    descTr: 'Yeni sahne sağdan sola akıcı şekilde kayarak girer',
    descEn: 'Next clip slides briskly in from right to left',
    recommendedDuration: 0.35,
    previewClass: 'cc-tr-slide-l',
    badgeCode: 'SL←',
  },
  {
    id: 'slide_right',
    category: 'classic',
    labelTr: 'Sağa Kaydır',
    labelEn: 'Slide Right',
    descTr: 'Yeni sahne soldan sağa kayarak yerleşir',
    descEn: 'Next clip slides briskly in from left to right',
    recommendedDuration: 0.35,
    previewClass: 'cc-tr-slide-r',
    badgeCode: 'SL→',
  },
  {
    id: 'split_reveal',
    category: 'classic',
    popular: true,
    labelTr: 'Bölünmüş',
    labelEn: 'Split Reveal',
    descTr: 'Merkezden iki yana perde gibi açılan sahne geçişi',
    descEn: 'Center-outward split curtain reveal into next clip',
    recommendedDuration: 0.4,
    previewClass: 'cc-tr-split',
    badgeCode: 'SPL',
  },
  {
    id: 'wipe',
    category: 'classic',
    labelTr: 'Yatay Silme',
    labelEn: 'Horizontal Wipe',
    descTr: 'Soldan sağa temiz çizgisel sahne açılışı',
    descEn: 'Clean linear left-to-right wipe reveal',
    recommendedDuration: 0.4,
    previewClass: 'cc-tr-wipe',
    badgeCode: 'WIP',
  },
  {
    id: 'wipe_vertical',
    category: 'classic',
    labelTr: 'Dikey Silme',
    labelEn: 'Vertical Wipe',
    descTr: 'Yukarıdan aşağıya temiz perde silme geçişi',
    descEn: 'Clean top-to-bottom linear wipe reveal',
    recommendedDuration: 0.4,
    previewClass: 'cc-tr-wipe-v',
    badgeCode: 'W↕',
  },
  {
    id: 'iris_circle',
    category: 'classic',
    labelTr: 'Çember',
    labelEn: 'Iris Circle',
    descTr: 'Merkezden büyüyen klasik sinema dairesel açılışı',
    descEn: 'Classic expanding circular iris reveal from center',
    recommendedDuration: 0.45,
    previewClass: 'cc-tr-iris',
    badgeCode: 'IRS',
  },
];

export const LUT_CATALOG: LutCatalogItem[] = [
  { id: 'none', labelTr: 'Doğal', labelEn: 'Natural', swatch: 'linear-gradient(135deg,#94a3b8,#e2e8f0)' },
  { id: 'teal_orange', labelTr: 'Sinematik', labelEn: 'Teal & Orange', swatch: 'linear-gradient(135deg,#0d9488,#f97316)' },
  { id: 'kodachrome', labelTr: 'Kodachrome', labelEn: 'Kodachrome', swatch: 'linear-gradient(135deg,#d97706,#991b1b)' },
  { id: 'matte_film', labelTr: 'Mat Film', labelEn: 'Matte Film', swatch: 'linear-gradient(135deg,#475569,#94a3b8)' },
  { id: 'noir', labelTr: 'Siyah Beyaz', labelEn: 'Noir B&W', swatch: 'linear-gradient(135deg,#111827,#6b7280)' },
  { id: 'rec709', labelTr: 'Rec.709', labelEn: 'Rec.709', swatch: 'linear-gradient(135deg,#2563eb,#38bdf8)' },
];

export type VisualFilterCategoryId = 'all' | 'cinema' | 'warm' | 'cool' | 'vivid' | 'mono';

export type VisualFilterPresetId =
  | 'natural'
  | 'vivid_pop'
  | 'golden_hour'
  | 'cinematic_teal'
  | 'nordic_cool'
  | 'matte_vintage'
  | 'moody_drama'
  | 'noir_bw'
  | 'broadcast_clean'
  | 'sunset_glow';

export interface VisualFilterPreset {
  id: VisualFilterPresetId;
  category: Exclude<VisualFilterCategoryId, 'all'>;
  labelTr: string;
  labelEn: string;
  descTr: string;
  descEn: string;
  swatch: string;
  cssFilter: string;
  grade: ColorGrade;
}

export const VISUAL_FILTER_PRESETS: VisualFilterPreset[] = [
  {
    id: 'natural',
    category: 'vivid',
    labelTr: 'Doğal',
    labelEn: 'Natural',
    descTr: 'Ham kamera dengesi (sıfırla)',
    descEn: 'Original ungraded balance',
    swatch: 'linear-gradient(135deg,#64748b,#cbd5e1)',
    cssFilter: 'none',
    grade: { ...DEFAULT_COLOR_GRADE },
  },
  {
    id: 'vivid_pop',
    category: 'vivid',
    labelTr: 'Canlı Parlak',
    labelEn: 'Vivid Pop',
    descTr: 'Yüksek renk canlılığı ve net parlaklık',
    descEn: 'Punchy saturation with crisp clarity',
    swatch: 'linear-gradient(135deg,#06b6d4,#f59e0b)',
    cssFilter: 'brightness(1.06) contrast(1.16) saturate(1.34)',
    grade: {
      exposure: 6,
      contrast: 14,
      saturation: 26,
      temperature: 4,
      tint: 0,
      highlights: 8,
      shadows: 4,
      vignette: 6,
      lut: 'rec709',
    },
  },
  {
    id: 'cinematic_teal',
    category: 'cinema',
    labelTr: 'Sinematik Teal',
    labelEn: 'Cinema Teal',
    descTr: 'Film kontrastı ve teal-turuncu derinlik',
    descEn: 'Filmic contrast with teal-amber depth',
    swatch: 'linear-gradient(135deg,#0f766e,#ea580c)',
    cssFilter: 'contrast(1.18) saturate(1.15) hue-rotate(-6deg)',
    grade: {
      exposure: 0,
      contrast: 18,
      saturation: 10,
      temperature: -6,
      tint: 2,
      highlights: -4,
      shadows: -6,
      vignette: 18,
      lut: 'teal_orange',
    },
  },
  {
    id: 'golden_hour',
    category: 'warm',
    labelTr: 'Altın Saat',
    labelEn: 'Golden Hour',
    descTr: 'Sıcak güneş ışığı ve yumuşak kehribar ton',
    descEn: 'Warm sunlight tones and amber glow',
    swatch: 'linear-gradient(135deg,#d97706,#fbbf24)',
    cssFilter: 'brightness(1.05) contrast(1.08) saturate(1.2) sepia(0.24)',
    grade: {
      exposure: 5,
      contrast: 8,
      saturation: 14,
      temperature: 28,
      tint: 6,
      highlights: 6,
      shadows: 4,
      vignette: 12,
      lut: 'kodachrome',
    },
  },
  {
    id: 'nordic_cool',
    category: 'cool',
    labelTr: 'Serin Berrak',
    labelEn: 'Cool Crisp',
    descTr: 'Temiz mavi-gümüş tonlar ve net kontrast',
    descEn: 'Clean slate-blue highlights and crisp midtones',
    swatch: 'linear-gradient(135deg,#0284c7,#93c5fd)',
    cssFilter: 'brightness(1.04) contrast(1.1) saturate(0.92) hue-rotate(8deg)',
    grade: {
      exposure: 4,
      contrast: 10,
      saturation: -8,
      temperature: -24,
      tint: -6,
      highlights: 6,
      shadows: 0,
      vignette: 8,
      lut: 'rec709',
    },
  },
  {
    id: 'matte_vintage',
    category: 'cinema',
    labelTr: 'Mat Film',
    labelEn: 'Matte Film',
    descTr: 'Yumuşak gölgeler ve analog soluk doku',
    descEn: 'Lifted shadows with soft analog fade',
    swatch: 'linear-gradient(135deg,#475569,#a8a29e)',
    cssFilter: 'contrast(0.92) brightness(1.03) saturate(0.82) sepia(0.14)',
    grade: {
      exposure: -2,
      contrast: -10,
      saturation: -16,
      temperature: 10,
      tint: 4,
      highlights: -8,
      shadows: 14,
      vignette: 16,
      lut: 'matte_film',
    },
  },
  {
    id: 'moody_drama',
    category: 'cinema',
    labelTr: 'Dramatik',
    labelEn: 'Moody Drama',
    descTr: 'Koyu gölgeler, güçlü vinyet ve derin ton',
    descEn: 'Deep shadows, rich contrast, and bold vignette',
    swatch: 'linear-gradient(135deg,#1e293b,#0f766e)',
    cssFilter: 'brightness(0.9) contrast(1.28) saturate(0.88)',
    grade: {
      exposure: -10,
      contrast: 28,
      saturation: -14,
      temperature: -8,
      tint: 0,
      highlights: -10,
      shadows: -14,
      vignette: 30,
      lut: 'teal_orange',
    },
  },
  {
    id: 'sunset_glow',
    category: 'warm',
    labelTr: 'Gün Batımı',
    labelEn: 'Sunset Glow',
    descTr: 'Zengin mercan sıcaklığı ve sinema parıltısı',
    descEn: 'Rich coral warmth and vibrant sunset highlights',
    swatch: 'linear-gradient(135deg,#e11d48,#f97316)',
    cssFilter: 'brightness(1.06) contrast(1.12) saturate(1.26) sepia(0.28) hue-rotate(-10deg)',
    grade: {
      exposure: 6,
      contrast: 12,
      saturation: 20,
      temperature: 34,
      tint: 14,
      highlights: 10,
      shadows: 2,
      vignette: 16,
      lut: 'kodachrome',
    },
  },
  {
    id: 'broadcast_clean',
    category: 'cool',
    labelTr: 'Yayın Pro',
    labelEn: 'Broadcast Pro',
    descTr: 'Dengeli Rec.709 stüdyo ve spor yayını netliği',
    descEn: 'Balanced Rec.709 studio clarity and true skin tones',
    swatch: 'linear-gradient(135deg,#2563eb,#38bdf8)',
    cssFilter: 'brightness(1.04) contrast(1.1) saturate(1.08)',
    grade: {
      exposure: 4,
      contrast: 10,
      saturation: 8,
      temperature: -2,
      tint: 0,
      highlights: 4,
      shadows: 4,
      vignette: 4,
      lut: 'rec709',
    },
  },
  {
    id: 'noir_bw',
    category: 'mono',
    labelTr: 'Noir S&B',
    labelEn: 'Noir B&W',
    descTr: 'Yüksek kontrastlı klasik siyah-beyaz sinema',
    descEn: 'High-contrast monochrome cinema aesthetic',
    swatch: 'linear-gradient(135deg,#0f172a,#64748b)',
    cssFilter: 'grayscale(1) contrast(1.32) brightness(1.02)',
    grade: {
      exposure: 2,
      contrast: 26,
      saturation: -100,
      temperature: 0,
      tint: 0,
      highlights: 6,
      shadows: -10,
      vignette: 22,
      lut: 'noir',
    },
  },
];

/**
 * Build a ColorGrade from a preset ID with optional strength scaling (0..1).
 * Strength = 1 applies the full preset; lower values blend linearly toward DEFAULT_COLOR_GRADE.
 */
export function buildColorGradeFromPreset(
  presetId: VisualFilterPresetId,
  strength = 1
): ColorGrade {
  const preset = VISUAL_FILTER_PRESETS.find((p) => p.id === presetId) ?? VISUAL_FILTER_PRESETS[0];
  const s = Math.max(0, Math.min(1, Number.isFinite(strength) ? strength : 1));
  if (preset.id === 'natural' || s <= 0.01) {
    return { ...DEFAULT_COLOR_GRADE };
  }
  const g = preset.grade;
  const lerp = (target: number) => Math.round(target * s);
  return {
    exposure: lerp(g.exposure),
    contrast: lerp(g.contrast),
    saturation: lerp(g.saturation),
    temperature: lerp(g.temperature),
    tint: lerp(g.tint),
    highlights: lerp(g.highlights),
    shadows: lerp(g.shadows),
    vignette: Math.max(0, lerp(g.vignette)),
    lut: s >= 0.35 ? g.lut : 'none',
    customLutId: undefined,
  };
}

/**
 * Identify whether a clip's current ColorGrade matches one of the built-in visual filter presets.
 */
export function matchVisualFilterPreset(color: ColorGrade | undefined): VisualFilterPresetId | null {
  if (!color) return 'natural';
  if (color.customLutId) return null;
  for (const preset of VISUAL_FILTER_PRESETS) {
    const g = preset.grade;
    if (
      color.lut === g.lut &&
      Math.abs(color.exposure - g.exposure) <= 2 &&
      Math.abs(color.contrast - g.contrast) <= 2 &&
      Math.abs(color.saturation - g.saturation) <= 2 &&
      Math.abs(color.temperature - g.temperature) <= 2 &&
      Math.abs(color.tint - g.tint) <= 2 &&
      Math.abs(color.highlights - g.highlights) <= 2 &&
      Math.abs(color.shadows - g.shadows) <= 2 &&
      Math.abs(color.vignette - g.vignette) <= 2
    ) {
      return preset.id;
    }
  }
  return null;
}

export function getVideoEffectLabel(id: VideoEffectId | undefined, lang: 'tr' | 'en'): string {
  if (!id || id === 'none') return '';
  const found = VIDEO_EFFECTS_CATALOG.find((e) => e.id === id);
  if (!found) return id;
  return lang === 'tr' ? found.labelTr : found.labelEn;
}

export function getTransitionLabel(id: TransitionType | undefined, lang: 'tr' | 'en'): string {
  if (!id || id === 'none') return '';
  const found = TRANSITIONS_CATALOG.find((tr) => tr.id === id);
  if (!found) return id;
  return lang === 'tr' ? found.labelTr : found.labelEn;
}
