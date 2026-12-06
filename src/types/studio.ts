export type Language = 'tr' | 'en';

export type AspectRatio = '16:9' | '9:16' | '4:5' | '1:1' | 'free';

export type FitMode = 'fill' | 'fit';

export type TrackType = 'video' | 'audio' | 'caption' | 'translation';

export type CaptionDisplayMode = 'dual' | 'original' | 'translation';

export type SceneTextMode = 'subtitle' | 'kinetic' | 'none';

export type KineticStyleId = 'poster' | 'pulse' | 'mask' | 'board' | 'tunnel';

export type KineticPaletteId =
  | 'night_gold'
  | 'black_neon'
  | 'cream_ink'
  | 'coral_white'
  | 'cini_firuze';

export type SceneBgMode = 'video' | 'video_blur' | 'aura' | 'halo' | 'horizon' | 'ridges';

export type AuraPaletteId = 'cini' | 'sunset' | 'forest' | 'lavender' | 'night';

export type LogoCorner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

export interface LogoOverlayConfig {
  enabled: boolean;
  dataUrl: string;
  name?: string;
  position: LogoCorner;
  scale: number; // 0.05..0.32 of frame width
  opacity: number; // 0.1..1
}

export interface SpeakerProfile {
  id: string;
  name: string;
  color: string;
}

export type ClipKind = 'video' | 'audio' | 'image' | 'text' | 'solid';

export type LutPresetId =
  | 'none'
  | 'kodachrome'
  | 'teal_orange'
  | 'matte_film'
  | 'noir'
  | 'rec709'
  | 'custom';

export type SpeedRampPreset =
  | 'constant'
  | 'ease_in_out'
  | 'bullet_dip'
  | 'flash_fast';

export type TransitionType =
  | 'none'
  | 'cross_dissolve'
  | 'dip_black'
  | 'dip_white'
  | 'slide_left'
  | 'slide_right'
  | 'wipe'
  | 'wipe_vertical'
  | 'zoom_in'
  | 'zoom_out'
  | 'whip_pan'
  | 'blur_dissolve'
  | 'glitch_cut'
  | 'iris_circle';

export type FadeCurve = 'linear' | 'ease_in_out' | 'exponential' | 's_curve';

export type CensorMode = 'stars' | 'blur' | 'bar' | 'hidden' | 'open';

export type BleepSoundType = 'sine' | 'soft' | 'mute';

export type ThemeMode = 'dark' | 'light';

export type CaptionAnimation =
  | 'karaoke'
  | 'box'
  | 'underline'
  | 'typewriter'
  | 'pop'
  | 'fade';

export type CaptionTextTransform = 'none' | 'uppercase' | 'lowercase';

export type TrailerTemplateId =
  | 'trailer'
  | 'teaser'
  | 'match_highlights'
  | 'reels'
  | 'music_montage'
  | 'documentary'
  | 'product_promo';

export type EditPacing = 'slow' | 'balanced' | 'fast';

export type MatchEventType =
  | 'kickoff'
  | 'goal'
  | 'penalty'
  | 'var'
  | 'red_card'
  | 'yellow_card'
  | 'big_save'
  | 'woodwork'
  | 'chance'
  | 'halftime'
  | 'second_half'
  | 'fulltime';

export interface ReplayOverlaySpec {
  sourceOffsetRatio: number; // 0..0.85 source angle / replay timestamp
  startDelayRatio: number; // 0.45..0.68 inside live shot (plays over commentator tail without extending runtime)
  durationSec: number; // strictly clamped inside remaining shot duration
  speed: number; // 0.55..0.85 slow-mo replay speed
  label?: string; // e.g. "TEKRAR" or "REPLAY"
}

export interface MatchBroadcastOptions {
  homeTeam?: string;
  awayTeam?: string;
  enableReplayLcut: boolean;
  trackScoreboard: boolean;
  keepAnnouncements: boolean;
}

export interface MatchBroadcastInfo {
  homeTeam: string;
  awayTeam: string;
  halfTimeScore: string;
  finalScore: string;
  leagueLabel?: string;
}

export interface MatchScorebugEvent {
  timeSec: number;
  endTimeSec?: number;
  minute: string;
  homeScore: number;
  awayScore: number;
  eventType?: MatchEventType;
  eventLabel?: string;
  isReplay?: boolean;
}

export interface MatchScorebugConfig {
  enabled: boolean;
  homeTeam: string;
  awayTeam: string;
  leagueLabel?: string;
  events: MatchScorebugEvent[];
}

export type ScoreboardCorner = 'bottom-left' | 'bottom-right' | 'top-left' | 'top-right';

export interface ScoreboardOcrReading {
  timeSec: number;
  visible: boolean;
  homeTeam: string;
  awayTeam: string;
  homeScore: number | null;
  awayScore: number | null;
  minute: string;
  eventType: 'none' | 'goal' | 'penalty' | 'var' | 'red_card';
  rawText: string;
  confidence: number;
}

export interface ScoreboardOcrConfig {
  enabled: boolean;
  corner: ScoreboardCorner;
  intervalSec: number;
  autoMarkHighlights: boolean;
}

export interface DirectorSceneCut {
  id: string;
  timeSec: number;
  endTimeSec?: number;
  label: string;
  source: 'scene_detect' | 'clip_cut' | 'edit_plan' | 'highlight';
  transition?: TransitionType;
  color: string;
  eventType?: MatchEventType;
  scoreLabel?: string;
}

export interface AutoEditShotSpec {
  actLabel: string;
  assetIndex: number;
  sourceOffsetRatio: number; // 0..0.8
  durationSec: number;
  speed: number;
  speedRamp: SpeedRampPreset;
  transitionIn: TransitionType;
  transitionOut: TransitionType;
  lut: LutPresetId;
  titleCard?: {
    headline: string;
    subtext?: string;
    fullScreenBlack?: boolean;
  };
  eventType?: MatchEventType;
  matchMinute?: string;
  scoreDisplay?: string;
  homeScore?: number;
  awayScore?: number;
  isAnnouncement?: boolean;
  replayOverlay?: ReplayOverlaySpec;
}

export interface AutoEditPlan {
  templateId: TrailerTemplateId;
  title: string;
  summary: string;
  aspectRatio: AspectRatio;
  targetLufs: -23 | -16 | -14;
  captionPresetId: string;
  shots: AutoEditShotSpec[];
  matchInfo?: MatchBroadcastInfo;
}

export type ToolMode = 'select' | 'blade';

export type LocalModelId = 'seda' | 'whisper_turbo' | 'mihu' | 'duyu' | 'gemini';

export type ComputeDeviceMode = 'auto' | 'webgpu' | 'wasm';

export type TargetLangCode =
  | 'tr'
  | 'en'
  | 'de'
  | 'fr'
  | 'es'
  | 'it'
  | 'pt'
  | 'ru'
  | 'ar'
  | 'ja'
  | 'ko'
  | 'zh'
  | 'nl'
  | 'az';

export type TranscriptionLangCode = 'auto' | TargetLangCode;

export type TranslationModelId = 'nllb_200' | 'm2m100' | 'ai_cloud';

export type AccuracyMode = 'fast' | 'balanced' | 'accurate';

export type ExportResolution = '720p' | '1080p' | '4k';

export type ExportFormat = 'mp4' | 'webm';

export type CameraTrackMode = 'off' | 'face' | 'active_speaker';

export type CameraTrackSmoothing = 'cinematic' | 'balanced' | 'snappy';

export interface CameraSmoothingParams {
  alpha: number; // 0.06..0.85 (lower = silkier gimbal, higher = snappier lock)
  deadzone: number; // 0.002..0.08 (normalized deadband to eliminate micro head jitter)
  maxPanSpeed: number; // 0.15..1.6 (max normalized pan speed per second)
  speakerHoldSec: number; // 0.25..2.5 (dwell time before switching speakers)
  verticalHeadroom: number; // 0.26..0.46 (9:16 portrait eye-line vertical anchor)
}

export const SMOOTHING_PRESET_PARAMS: Record<CameraTrackSmoothing, CameraSmoothingParams> = {
  cinematic: {
    alpha: 0.16,
    deadzone: 0.028,
    maxPanSpeed: 0.42,
    speakerHoldSec: 1.25,
    verticalHeadroom: 0.36,
  },
  balanced: {
    alpha: 0.32,
    deadzone: 0.015,
    maxPanSpeed: 0.78,
    speakerHoldSec: 0.85,
    verticalHeadroom: 0.36,
  },
  snappy: {
    alpha: 0.58,
    deadzone: 0.006,
    maxPanSpeed: 1.35,
    speakerHoldSec: 0.45,
    verticalHeadroom: 0.36,
  },
};

export interface DetectedFaceBox {
  id: number;
  x: number; // normalized 0..1 relative to source frame
  y: number;
  w: number;
  h: number;
  mouthX?: number; // normalized 0..1 MediaPipe mouth keypoint
  mouthY?: number;
  confidence: number;
  speechScore: number; // 0..1 mouth-motion + audio activity score
  isActiveSpeaker: boolean;
}

export interface CameraTrackKeyframe {
  time: number; // timeline seconds
  focalX: number; // -1..1 manual/fallback focal
  focalY: number; // -1..1
  targetNormX?: number; // exact normalized source X (0..1) of tracked face center
  targetNormY?: number; // exact normalized source Y (0..1) of tracked face eyes/head
  zoom: number; // 1.0..2.2
  activeSpeakerId: number | null;
  faces: DetectedFaceBox[];
  isSceneCut?: boolean; // resets smoother across hard camera cuts
}

export interface CropFrame {
  fitMode: FitMode;
  focalX: number; // -1 to 1 (pan inside frame)
  focalY: number; // -1 to 1
  zoom: number; // 1.0 to 3.0
  freeWidthRatio: number; // used when aspectRatio === 'free' (0.4..1.0)
  freeHeightRatio: number; // used when aspectRatio === 'free' (0.4..1.0)
  trackingMode: CameraTrackMode;
  trackingSmoothing: CameraTrackSmoothing;
  smoothingParams?: CameraSmoothingParams;
  showTrackingOverlay: boolean;
  trackingEngineLabel?: string;
  focalTrack: CameraTrackKeyframe[];
  rawFocalTrack?: CameraTrackKeyframe[]; // unsmoothed raw detections for instant live slider re-smoothing
}

export interface CustomLut {
  id: string;
  name: string;
  size: number;
  data: number[]; // flattened RGB floats (0..1) of size^3 * 3
}

export interface ColorGrade {
  exposure: number; // -100 to 100
  contrast: number; // -100 to 100
  saturation: number; // -100 to 100
  temperature: number; // -100 to 100
  tint: number; // -100 to 100
  highlights: number; // -100 to 100
  shadows: number; // -100 to 100
  vignette: number; // 0 to 100
  lut: LutPresetId;
  customLutId?: string;
}

export interface TransformSettings {
  scale: number; // 0.2 to 3.0
  x: number; // -500 to 500
  y: number; // -500 to 500
  rotation: number; // -180 to 180
  opacity: number; // 0 to 1
}

export interface TextLayerConfig {
  content: string;
  subtext?: string;
  fontFamily: string;
  fontSize: number;
  fontWeight: number;
  color: string;
  bgColor: string;
  align: 'left' | 'center' | 'right';
}

export interface SolidLayerConfig {
  color: string;
  secondaryColor?: string;
  gradient: boolean;
}

export interface MediaAsset {
  id: string;
  name: string;
  type: 'video' | 'audio' | 'image';
  url: string;
  duration: number;
  width: number;
  height: number;
  sizeBytes: number;
  sourcePath?: string;
  waveform: number[];
  thumbnailUrl?: string;
  file?: File;
  syntheticKind?: 'istanbul_night' | 'studio_interview' | 'kinetic_broll' | 'voiceover_demo';
}

export interface TimelineTrack {
  id: string;
  name: string;
  type: TrackType;
  muted: boolean;
  hidden?: boolean;
  solo: boolean;
  locked: boolean;
  volume: number; // 0 to 2
  pan: number; // -1 to 1
}

export interface TimelineClip {
  id: string;
  assetId: string;
  trackId: string;
  name: string;
  type: ClipKind;
  startTime: number;
  duration: number;
  sourceOffset: number;
  sourceDuration: number;
  color: ColorGrade;
  speed: number; // 0.25 to 4.0
  speedRamp: SpeedRampPreset;
  reversed?: boolean;
  frozenAt?: number | null; // if set, holds this source timestamp as freeze frame
  audioMuted?: boolean; // set true after Detach Audio
  transform: TransformSettings;
  transitionIn: TransitionType;
  transitionOut: TransitionType;
  transitionDuration?: number; // 0.15..2.5s (default 0.55s)
  fadeIn: number;
  fadeOut: number;
  fadeCurve?: FadeCurve;
  volume: number;
  audioFadeIn: number;
  audioFadeOut: number;
  textConfig?: TextLayerConfig;
  solidConfig?: SolidLayerConfig;
}

export interface TimelineMarker {
  id: string;
  time: number; // start time (for highlights: eventTime - 5s)
  endTime?: number; // optional range end (for highlights: eventTime + 15s)
  triggerTime?: number; // exact moment of goal / penalty / red card
  label: string;
  color: string;
  kind?: 'manual' | 'highlight' | 'scene_cut';
  eventType?: MatchEventType;
  scoreSnapshot?: string;
  sourceBadge?: string; // e.g. 'OCR + Harfiyen', 'OCR', 'Harfiyen'
}

export interface InOutRange {
  inPoint: number | null;
  outPoint: number | null;
}

export interface CaptionWord {
  id: string;
  text: string;
  startTime: number;
  endTime: number;
  censored: boolean;
  cut?: boolean; // Harfiyen text-based editing (skip during playback & export)
  speakerId?: string; // Harfiyen speaker diarization link
}

export interface CaptionStyle {
  presetId?: string;
  fontFamily: string;
  fontWeight: number;
  italic: boolean;
  fontSize: number;
  letterSpacing: number; // px (-2..12)
  textTransform: CaptionTextTransform;
  textAlign: 'left' | 'center' | 'right';
  textColor: string;
  activeColor: string;
  bgColor: string;
  bgEnabled: boolean;
  bgHex: string;
  bgOpacity: number; // 0..1
  bgRadius: number; // 0..24
  strokeWidth: number; // 0..12
  strokeColor: string;
  shadowEnabled: boolean;
  shadowBlur: number; // 0..24
  positionY: number; // 10..90
  wordsPerLine: number; // 1..8
  animation: CaptionAnimation;
  censorMode: CensorMode;
  autoPunctuate: boolean;
  bleepAudioEnabled: boolean;
  bleepSoundType: BleepSoundType;
  bleepFrequency: number;
  customProfanity: string[];
  displayMode?: CaptionDisplayMode;
  translationColor?: string;
  showCaptions?: boolean;
  showSpeakerNames?: boolean;
  sceneMode?: SceneTextMode;
  kineticStyle?: KineticStyleId;
  kineticPalette?: KineticPaletteId;
  bgMode?: SceneBgMode;
  auraPalette?: AuraPaletteId;
}

export type ShortcutAction =
  | 'playPause'
  | 'selectTool'
  | 'bladeTool'
  | 'split'
  | 'rippleDelete'
  | 'marker'
  | 'markIn'
  | 'markOut'
  | 'cropToggle'
  | 'compareGrade'
  | 'freezeFrame'
  | 'duplicateClip'
  | 'magicPanel'
  | 'saveProject';

export type ShortcutMap = Record<ShortcutAction, string>;

export type AiProviderId = 'gemini' | 'openai' | 'claude' | 'ollama';

export interface AiProviderStatus {
  id: AiProviderId;
  name: string;
  configured: boolean;
  defaultModel: string;
  supportsVision: boolean;
  envVar: string;
}

export interface OllamaModelInfo {
  name: string;
  sizeLabel: string;
  supportsVision: boolean;
  installed: boolean;
  family?: string;
}

export interface VideoSceneAnalysis {
  assetId: string;
  assetName: string;
  summary: string;
  mood: string;
  energy: 'low' | 'medium' | 'high';
  highlightTimeSec: number;
  tags: string[];
  thumbnailDataUrl?: string;
}

export interface StudioSettings {
  theme: ThemeMode;
  aiProvider: AiProviderId;
  ollamaModel: string;
  ollamaBaseUrl: string;
  selectedModel: LocalModelId;
  computeDevice: ComputeDeviceMode;
  accuracyMode: AccuracyMode;
  transcriptionLang: TranscriptionLangCode;
  targetTranslationLang: TargetLangCode;
  translationModel: TranslationModelId;
  magicEngineMode: 'hybrid' | 'local' | 'gemini';
  previewQuality: 'full' | 'half';
  autosaveSeconds: number; // 0 = off, 30, 60
  shortcuts: ShortcutMap;
}

export interface ProjectState {
  id: string;
  name: string;
  aspectRatio: AspectRatio;
  cropFrame: CropFrame;
  fps: 30 | 60;
  targetLufs: -23 | -16 | -14;
  tracks: TimelineTrack[];
  clips: TimelineClip[];
  markers: TimelineMarker[];
  inOut: InOutRange;
  beatTimes: number[];
  detectedBpm: number | null;
  captions: CaptionWord[];
  translatedCaptions: CaptionWord[];
  speakers?: SpeakerProfile[];
  logoOverlay?: LogoOverlayConfig;
  captionStyle: CaptionStyle;
  customFonts: string[];
  customLuts: CustomLut[];
  matchScorebug?: MatchScorebugConfig;
  directorSceneCuts?: DirectorSceneCut[];
  updatedAt: number;
}

export interface MagicAction {
  type: string;
  clipId?: string;
  lut?: LutPresetId;
  exposure?: number;
  contrast?: number;
  saturation?: number;
  temperature?: number;
  tint?: number;
  vignette?: number;
  speed?: number;
  speedRamp?: SpeedRampPreset;
  timeSec?: number;
  trimStartSec?: number;
  trimEndSec?: number;
  transitionIn?: TransitionType;
  transitionOut?: TransitionType;
  fadeInSec?: number;
  fadeOutSec?: number;
  volume?: number;
  targetLufs?: -23 | -16 | -14;
  aspectRatio?: AspectRatio;
  fitMode?: FitMode;
  preset?: CaptionAnimation;
  fontFamily?: string;
  fontWeight?: number;
  activeColor?: string;
  censorMode?: CensorMode;
  positionY?: number;
  targetWords?: string[];
  thresholdDb?: number;
  textContent?: string;
  solidColor?: string;
  label?: string;
  inPoint?: number;
  outPoint?: number;
}

export interface RuntimeCapabilities {
  isTauri: boolean;
  hasWebGPU: boolean;
  hasWebCodecs: boolean;
  hasFileSystemAccess: boolean;
  hasWebSpeech: boolean;
  hasMediaRecorder: boolean;
  platform: string;
  memoryGb?: number;
  cpuCores: number;
}

export const DEFAULT_CROP_FRAME: CropFrame = {
  fitMode: 'fill',
  focalX: 0,
  focalY: 0,
  zoom: 1,
  freeWidthRatio: 0.72,
  freeHeightRatio: 0.9,
  trackingMode: 'off',
  trackingSmoothing: 'balanced',
  smoothingParams: { ...SMOOTHING_PRESET_PARAMS.balanced },
  showTrackingOverlay: true,
  focalTrack: [],
  rawFocalTrack: [],
};

export const DEFAULT_COLOR_GRADE: ColorGrade = {
  exposure: 0,
  contrast: 0,
  saturation: 0,
  temperature: 0,
  tint: 0,
  highlights: 0,
  shadows: 0,
  vignette: 0,
  lut: 'none',
};

export const DEFAULT_TRANSFORM: TransformSettings = {
  scale: 1,
  x: 0,
  y: 0,
  rotation: 0,
  opacity: 1,
};

export const DEFAULT_CAPTION_STYLE: CaptionStyle = {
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
  bgColor: 'rgba(9, 9, 11, 0.72)',
  bgEnabled: true,
  bgHex: '#09090B',
  bgOpacity: 0.72,
  bgRadius: 10,
  strokeWidth: 4,
  strokeColor: '#09090B',
  shadowEnabled: true,
  shadowBlur: 10,
  positionY: 80,
  wordsPerLine: 4,
  animation: 'karaoke',
  censorMode: 'blur',
  autoPunctuate: true,
  bleepAudioEnabled: true,
  bleepSoundType: 'sine',
  bleepFrequency: 1000,
  customProfanity: [],
  displayMode: 'dual',
  translationColor: '#93C5FD',
  showCaptions: true,
  showSpeakerNames: true,
  sceneMode: 'subtitle',
  kineticStyle: 'poster',
  kineticPalette: 'night_gold',
  bgMode: 'video',
  auraPalette: 'cini',
};

export const DEFAULT_SHORTCUTS: ShortcutMap = {
  playPause: 'Space',
  selectTool: 'v',
  bladeTool: 'b',
  split: 's',
  rippleDelete: 'Shift+Delete',
  marker: 'm',
  markIn: 'i',
  markOut: 'o',
  cropToggle: 'c',
  compareGrade: '\\',
  freezeFrame: 'f',
  duplicateClip: 'Ctrl+d',
  magicPanel: 'Ctrl+k',
  saveProject: 'Ctrl+s',
};

export const DEFAULT_STUDIO_SETTINGS: StudioSettings = {
  theme: 'dark',
  aiProvider: 'gemini',
  ollamaModel: 'llama3.2-vision',
  ollamaBaseUrl: 'http://127.0.0.1:11434',
  selectedModel: 'seda',
  computeDevice: 'auto',
  accuracyMode: 'balanced',
  transcriptionLang: 'auto',
  targetTranslationLang: 'en',
  translationModel: 'nllb_200',
  magicEngineMode: 'hybrid',
  previewQuality: 'full',
  autosaveSeconds: 60,
  shortcuts: { ...DEFAULT_SHORTCUTS },
};
