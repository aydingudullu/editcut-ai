import type { DubSynthesisOptions } from '../engine/dubbingCatalog';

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
  dubProvider?:
    | 'clipcut_local'
    | 'edge'
    | 'gemini'
    | 'voxcpm2'
    | 'openai'
    | 'elevenlabs'
    | 'fishaudio'
    | 'minimax'
    | 'cartesia'
    | 'qwen'
    | 'inworld'
    | 'speechify';
  dubVoiceId?: string;
  /** Display name of dubVoiceId (e.g. a cloned voice), so the card reads well before voices load. */
  dubVoiceName?: string;
  /** From the voice's pitch when speakers are detected; picks a matching voice when none is set. */
  voiceGender?: 'male' | 'female';
  dubEmotion?: string;
  dubTone?: 'deep' | 'normal' | 'bright';
  /** Browser voices only: pitch change in semitones (-3..3), length unchanged. */
  dubLocalPitch?: number;
  /** Browser voices only: the seed, which reads the same voice with another intonation. */
  dubLocalSeed?: number;
  cloneRefAudioBase64?: string;
  cloneRefAudioName?: string;
  /** Person on screen matched to this voice by lip movement (FaceIndex person id). */
  faceId?: string;
  /** 0..1 confidence of the voice-to-face match. */
  faceMatchConfidence?: number;
}

/** A recurring on-screen person found by the face scan, identified across shots. */
export interface FacePerson {
  id: string; // 'face_1', ...
  label: string; // 'Kişi 1'
  /** Typical horizontal place in frame. */
  position: 'left' | 'center' | 'right';
  /** Seconds visible on the timeline (sampled). */
  screenTimeSec: number;
  /** Small JPEG data URL of the clearest crop. */
  thumbnail?: string;
  /** Linked voice (SpeakerProfile id). */
  speakerId?: string;
}

/** One sampled frame of the face scan: who is visible, where, and how much the mouth moves. */
export interface FaceSample {
  t: number; // timeline seconds
  faces: Array<{ p: string; x: number; y: number; w: number; h: number; mouth: number }>;
}

export interface FaceIndex {
  people: FacePerson[];
  samples: FaceSample[];
  stepSec: number;
  scannedAt: number;
  /** How identities were matched across shots. */
  identityMethod: 'appearance+geometry' | 'geometry' | 'per-shot';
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
  | 'flash_burn'
  | 'slide_left'
  | 'slide_right'
  | 'wipe'
  | 'wipe_vertical'
  | 'split_reveal'
  | 'zoom_in'
  | 'zoom_out'
  | 'whip_pan'
  | 'spin_zoom'
  | 'shake_cut'
  | 'blur_dissolve'
  | 'glitch_cut'
  | 'iris_circle';

export type VideoEffectId =
  | 'none'
  | 'shake'
  | 'zoom_pulse'
  | 'blur_focus'
  | 'motion_sway'
  | 'flash_strobe'
  | 'dreamy_glow'
  | 'light_leak'
  | 'rgb_glitch'
  | 'chromatic_aberration'
  | 'crt_scanlines'
  | 'vhs_retro'
  | 'cinema_bars'
  | 'vignette_focus'
  | 'mirror_split';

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
  | 'movie_summary'
  | 'video_summary'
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
  | 'foul'
  | 'big_save'
  | 'woodwork'
  | 'chance'
  | 'highlight'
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

export type VerticalLayoutPreset =
  | 'auto_speaker'
  | 'split_2up'
  | 'blurred_fill'
  | 'wide_zoom_out'
  | 'split_top_face'
  | 'split_bottom_face'
  | 'pip_circle'
  | 'trio_grid';

export type KeyframeInterpolation = 'smooth' | 'linear' | 'hold';

export type ViralMixMode = 'balanced' | 'action' | 'dialogue';

export interface ViralClipCandidate {
  id: string;
  assetId: string;
  assetIndex: number;
  startTime: number;
  endTime: number;
  durationSec: number;
  title: string;
  hookHeadline: string;
  reason: string;
  viralScore: number; // 0..100
  audioEnergyScore: number; // 0..100
  raisedVoiceScore: number; // 0..100
  dialogueScore: number; // 0..100
  peakDbDelta: number;
  transcriptExcerpt: string;
  suggestedLayout: VerticalLayoutPreset;
  rating?: number; // 1..5 local preference calibration
  scoredBy: string;
  /** How the moment was found: transcript-first or audio peaks only. */
  selection?: 'transcript' | 'acoustic';
  /** Optional MobileCLIP-S2 visual hook score (0..100) from frame embedding analysis. */
  visualHookScore?: number;
  /** Top visual concept detected on the clip frame by MobileCLIP-S2. */
  visualHookTag?: string;
  /** Second-pass reviewer grades, 0..10 each, when a model reviewed the clip. */
  rubric?: ViralClipRubric;
  /** Local transcript features, 0..1 each, as the scorer saw them (feeds performance feedback). */
  features?: { hook: number; payoff: number; standalone: number; emotion: number; pace: number; energy: number };
  /** Complementary 2-line Hook overlay shown for the first 3.5s (does not duplicate spoken words). */
  hookLine1?: string;
  hookLine2?: string;
  /** Standalone coherence red flags detected in transcript excerpt (e.g., prior-context references). */
  redFlags?: string[];
}

export interface ViralClipRubric {
  hook: number;
  standalone: number;
  payoff: number;
  emotion: number;
  share: number;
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
  generatedBy?: string;
  isRuleBased?: boolean;
  evidenceSummary?: {
    keyframes: number;
    markers: number;
    transcriptLines: number;
    sceneAnalyses: number;
  };
}

export type ToolMode = 'select' | 'blade';

export type LocalModelId =
  | 'whisper_large_v3_turbo'
  | 'whisper_medium'
  | 'whisper_turbo'
  | 'seda'
  | 'mihu'
  | 'duyu'
  | 'gemini';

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

export type ProfanitySensitivity = 'low' | 'medium' | 'high';

export type ExportResolution = '720p' | '1080p' | '4k';

export type ExportFormat = 'mp4' | 'webm';

export type CameraTrackMode = 'off' | 'face' | 'active_speaker' | 'cursor' | 'auto_content';

export type SafeZonePlatform = 'all' | 'instagram' | 'tiktok' | 'shorts';

export type CameraTrackSmoothing = 'cinematic' | 'balanced' | 'snappy';

export type SpeakerDecisionMode = 'hybrid' | 'diarization_priority' | 'visual_lips';

export interface CameraSmoothingParams {
  alpha: number; // 0.06..0.75 (lower = silkier tripod/gimbal, higher = quicker follow)
  deadzone: number; // 0.005..0.12 (normalized hysteresis deadband + tripod-lock tolerance)
  maxPanSpeed: number; // 0.12..1.6 (max normalized pan speed per second)
  speakerHoldSec: number; // 0.5..5.0 (minimum lock time on current speaker before switching)
  verticalHeadroom: number; // 0.24..0.46 (9:16 portrait eye-line vertical anchor)
  cutDistanceThreshold?: number; // 0.08..0.45 (close <= threshold => smooth pan, far > threshold => crisp cut)
  switchConfirmSec?: number; // 0.25..2.5 (continuous talking required from new speaker before switching)
  speakerDecisionMode?: SpeakerDecisionMode; // 'hybrid' | 'diarization_priority' | 'visual_lips'
  ignoreHeadNodding?: boolean; // true = ignore nodding/head-moving listeners while active speaker keeps talking
  pathSolver?: CameraPathSolver; // 'rules' (default) or 'l1' optimal camera path (experimental)
}

/** How the camera path is smoothed: the rule-based follower or the L1-optimal solver. */
export type CameraPathSolver = 'rules' | 'l1';

export const SMOOTHING_PRESET_PARAMS: Record<CameraTrackSmoothing, CameraSmoothingParams> = {
  cinematic: {
    alpha: 0.12,
    deadzone: 0.055,
    maxPanSpeed: 0.28,
    speakerHoldSec: 2.4,
    verticalHeadroom: 0.35,
    cutDistanceThreshold: 0.28,
    switchConfirmSec: 1.0,
    speakerDecisionMode: 'hybrid',
    ignoreHeadNodding: true,
  },
  balanced: {
    alpha: 0.22,
    deadzone: 0.04,
    maxPanSpeed: 0.45,
    speakerHoldSec: 2.0,
    verticalHeadroom: 0.35,
    cutDistanceThreshold: 0.22,
    switchConfirmSec: 0.85,
    speakerDecisionMode: 'hybrid',
    ignoreHeadNodding: true,
  },
  snappy: {
    alpha: 0.38,
    deadzone: 0.022,
    maxPanSpeed: 0.85,
    speakerHoldSec: 1.3,
    verticalHeadroom: 0.35,
    cutDistanceThreshold: 0.16,
    switchConfirmSec: 0.5,
    speakerDecisionMode: 'hybrid',
    ignoreHeadNodding: true,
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

export type SmartFramingMode = 'single_center' | 'duo_fit' | 'wide_fit' | 'manual';

export interface ManualFramingOverride {
  id: string;
  startTime: number;
  endTime: number;
  targetNormX: number; // 0..1 normalized focal X inside source frame
  targetNormY: number; // 0..1 normalized focal Y inside source frame
  zoom: number; // 0.65..2.5 (< 1.0 = wide fit showing both speakers)
  framingMode: SmartFramingMode;
  label?: string;
}

export interface CameraTrackKeyframe {
  id?: string;
  time: number; // timeline seconds
  focalX: number; // -1..1 manual/fallback focal
  focalY: number; // -1..1
  targetNormX?: number; // exact normalized source X (0..1) of tracked face center or duo midpoint
  targetNormY?: number; // exact normalized source Y (0..1) of tracked face eyes/head
  zoom: number; // 0.55..2.8 (< 1.0 when smart duo-fit widens to keep 2 people in frame)
  activeSpeakerId: number | null;
  faces: DetectedFaceBox[];
  isSceneCut?: boolean; // resets smoother across hard camera cuts
  transitionType?: KeyframeInterpolation; // 'smooth' | 'linear' | 'hold'
  framingMode?: SmartFramingMode;
  duoSpanNorm?: number; // normalized horizontal span across 2 speakers (0..1) when framing duo
  verticalLayout?: VerticalLayoutPreset; // per-keyframe vertical framing mode override (e.g. auto split_2up)
  splitTopX?: number; // 0..1 normalized focal X for top pane (split_2up) or bottom-left (trio_grid)
  splitTopY?: number; // 0..1
  splitBottomX?: number; // 0..1 normalized focal X for bottom pane (split_2up) or bottom-right (trio_grid)
  splitBottomY?: number; // 0..1
  splitRatio?: number; // 0.30..0.70 split divider position (default 0.5)
  splitZoom?: number; // 1.0..2.4 zoom inside split panes (default 1.24)
  isUserEdited?: boolean; // true when editor manually added or adjusted this keyframe
  label?: string;
}

export type FaceTrackingScanSpeed = 'auto' | 'fast' | 'accurate';

export interface CropFrame {
  fitMode: FitMode;
  focalX: number; // -1 to 1 (manual pan offset — works BOTH without tracking and as fine-tune over tracking!)
  focalY: number; // -1 to 1
  zoom: number; // 0.55 to 3.0
  freeWidthRatio: number; // used when aspectRatio === 'free' (0.4..1.0)
  freeHeightRatio: number; // used when aspectRatio === 'free' (0.4..1.0)
  trackingMode: CameraTrackMode;
  trackingSmoothing: CameraTrackSmoothing;
  trackingScanSpeed?: FaceTrackingScanSpeed;
  smoothingParams?: CameraSmoothingParams;
  showTrackingOverlay: boolean;
  trackingEngineLabel?: string;
  focalTrack: CameraTrackKeyframe[];
  rawFocalTrack?: CameraTrackKeyframe[]; // unsmoothed raw detections for instant live slider re-smoothing
  manualOverrides?: ManualFramingOverride[]; // per-shot/time-range manual framing corrections
  verticalLayout?: VerticalLayoutPreset; // Mobile vertical reframing layouts (auto_speaker, split_2up, blurred_fill, wide_zoom_out, trio_grid, etc.)
  facecamCorner?: ScoreboardCorner; // Facecam source corner for split-screen / PiP layouts
  showSafeZones?: boolean; // TikTok / Reels / Shorts UI safe-zone preview guides
  autoSplitWideDuo?: boolean; // Auto-emit split_2up keyframes when 2 people are far apart horizontally
  splitTopX?: number; // Default 0.27
  splitTopY?: number; // Default 0.38
  splitBottomX?: number; // Default 0.73
  splitBottomY?: number; // Default 0.38
  splitRatio?: number; // Default 0.50
  splitZoom?: number; // Default 1.24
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

export type TransformKeyframeEasing = 'smooth' | 'linear' | 'ease_in' | 'ease_out';

export interface TransformKeyframe {
  id: string;
  /** Clip-local offset in seconds (0 .. clip.duration), so moving the clip preserves animation timing. */
  timeSec: number;
  scale: number; // 0.2 to 3.0
  x: number; // -500 to 500
  y: number; // -500 to 500
  rotation?: number; // -180 to 180
  opacity?: number; // 0 to 1
  easing?: TransformKeyframeEasing;
}

export interface TransformSettings {
  scale: number; // 0.2 to 3.0
  x: number; // -500 to 500
  y: number; // -500 to 500
  rotation: number; // -180 to 180
  opacity: number; // 0 to 1
  flipH?: boolean;
  flipV?: boolean;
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
  type: 'video' | 'audio' | 'image' | 'subtitle';
  origin?: 'uploaded' | 'generated';
  url: string;
  duration: number;
  width: number;
  height: number;
  sizeBytes: number;
  sourcePath?: string;
  waveform: number[];
  thumbnailUrl?: string;
  filmstrip?: Array<{ time: number; url: string }>;
  subtitleTrack?: 'T1' | 'T2';
  subtitleFormat?: 'srt' | 'vtt';
  subtitleLang?: string;
  subtitleWords?: CaptionWord[];
  subtitleSpeakers?: SpeakerProfile[];
  /** The same words timed against the media file they transcribe, so they
   *  can be laid back onto the timeline correctly after the video is cut. */
  subtitleSource?: { assetId: string; words: CaptionWord[] };
  file?: File;
  capturedAtSec?: number;
  capturedKind?: 'frame_capture';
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
  audioMuted?: boolean; // set true after Detach Audio or when linked A1 clip handles audio
  linkGroupId?: string; // shared ID linking Video (V1) and Audio (A1) clips to move/trim/split together until unlinked
  transform: TransformSettings;
  /** Optional clip-local scale/position animation keyframes interpolated in live preview & export. */
  transformKeyframes?: TransformKeyframe[];
  videoEffect?: VideoEffectId;
  videoEffectIntensity?: number; // 0.1..1.0 (default 0.7)
  transitionIn: TransitionType;
  transitionOut: TransitionType;
  transitionDuration?: number; // 0.15..2.5s (default 0.55s)
  fadeIn: number;
  fadeOut: number;
  fadeCurve?: FadeCurve;
  volume: number;
  audioFadeIn: number;
  audioFadeOut: number;
  /** Where the audio fade-in starts and the fade-out ends, as a share of the volume (default 0, silence). */
  audioFadeInFrom?: number;
  audioFadeOutTo?: number;
  /** Pieces that auto-duck cut from one music clip, so ducking again starts from the whole clip. */
  duckGroupId?: string;
  /** Volume before auto-duck turned this piece down. */
  preDuckVolume?: number;
  /** Volume before Voice Clarity raised it. */
  preEnhanceVolume?: number;
  speechEnhance?: 'off' | 'studio' | 'podcast' | 'broadcast';
  /** 'dub' marks generated dubbing audio, so export can leave it out or keep only it. */
  dubRole?: 'dub';
  /** Volume before a dub ducked or muted this clip; lets export restore the original mix. */
  preDubVolume?: number;
  /** Mute state before a dub muted this clip. */
  preDubMuted?: boolean;
  textConfig?: TextLayerConfig;
  solidConfig?: SolidLayerConfig;
  /** How a text or solid layer comes on screen. */
  layerAnimIn?: LayerAnimation;
  /** How a text or solid layer leaves the screen. */
  layerAnimOut?: LayerAnimation;
  /** Seconds each of the two takes (default 0.5). */
  layerAnimDuration?: number;
}

/** Entrance and exit animations of a text or solid layer, around its own place on screen. */
export type LayerAnimation =
  | 'none'
  | 'fade'
  | 'pop'
  | 'slide_up'
  | 'slide_down'
  | 'slide_left'
  | 'slide_right'
  | 'zoom'
  | 'blur'
  | 'typewriter';

export interface TimelineMarker {
  id: string;
  time: number; // start time (for highlights: eventTime - 5s)
  endTime?: number; // optional range end (for highlights: eventTime + 15s)
  triggerTime?: number; // exact moment of goal / penalty / red card
  label: string;
  color: string;
  kind?: 'manual' | 'highlight' | 'scene_cut' | 'chapter';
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
  /** Caption emphasis override: true forces, false suppresses the auto keyword pick. */
  emphasis?: boolean;
  /** Optional per-word viral highlight color override (e.g. #FACC15, #22C55E). */
  highlightColor?: string;
  /** Optional emoji drawn after this word. */
  emoji?: string;
  cut?: boolean; // Harfiyen text-based editing (skip during playback & export)
  speakerId?: string; // Harfiyen speaker diarization link
  /**
   * Where the word's times came from: 'asr' word timestamps from the model that wrote the text,
   * 'aligned' to a word-timestamp model heard on the same audio, 'interpolated' between aligned
   * neighbours, or 'estimated' from speech loudness only (no word timing model was available).
   */
  timing?: 'asr' | 'aligned' | 'interpolated' | 'estimated';
}

/** Caption style schema v2 layers (see engine/captionStyleV2.ts). */
export type CaptionFill =
  | { type: 'solid'; color: string }
  | { type: 'gradient'; angle: number; stops: Array<{ offset: number; color: string }> };

export interface CaptionStrokeLayer {
  color: string;
  width: number; // style px at a 54px caption
}

export interface CaptionShadowLayer {
  color: string;
  blur: number;
  offsetX: number;
  offsetY: number;
}

export type CaptionWordBoxMode = 'none' | 'active' | 'all';
export type CaptionEntryAnimation = 'none' | 'spring' | 'fade' | 'slide';

export interface CaptionEffectsV2 {
  /** Extra space between words, for outlines and boxes that would otherwise touch. */
  wordGap?: number;
  fill?: CaptionFill;
  /** Drawn outermost first, under the base stroke and fill. */
  strokes?: CaptionStrokeLayer[];
  /** Drawn in order under the text; offset 0 with blur reads as a glow. */
  shadows?: CaptionShadowLayer[];
  wordBox?: {
    mode: CaptionWordBoxMode;
    color: string;
    opacity: number;
    padding: number;
    radius: number;
    activeTextColor?: string;
  };
  active?: { color?: string; scale: number; lift: number };
  /** Opacity of words not spoken yet (1 = same as spoken). */
  inactiveOpacity?: number;
  entry?: { type: CaptionEntryAnimation; duration: number; stagger: number; bounce: number };
  emphasis?: {
    enabled: boolean;
    color?: string;
    scale: number;
    emoji: boolean;
    maxPerLine: number;
  };
  layout?: { lineBreak: 'semantic' | 'words'; maxCharsPerLine?: number; maxLines: number };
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
  positionX?: number; // 5..95 (default 50)
  positionY: number; // 5..95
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
  /** Schema v2 layers on top of the flat fields; undefined = classic look. */
  effects?: CaptionEffectsV2;
  /** Automatically keep captions off the speaker's face and platform UI chrome. Default on for 9:16 vertical videos. */
  faceSafePlacement?: boolean;
  /** Target platform UI safe-zone profile for vertical caption placement. */
  safeZonePlatform?: SafeZonePlatform;
}

export type ShortcutAction =
  | 'playPause'
  | 'split'
  | 'duplicateClip'
  | 'deleteClip'
  | 'rippleDelete'
  | 'selectTool'
  | 'bladeTool'
  | 'marker'
  | 'markIn'
  | 'markOut'
  | 'cropToggle'
  | 'compareGrade'
  | 'freezeFrame'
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
  profanitySensitivity: ProfanitySensitivity;
  transcriptionLang: TranscriptionLangCode;
  targetTranslationLang: TargetLangCode;
  translationModel: TranslationModelId;
  magicEngineMode: 'hybrid' | 'local' | 'gemini';
  previewQuality: 'full' | 'half';
  autosaveSeconds: number; // 0 = off, 30, 60
  shortcuts: ShortcutMap;
}

/** One line of a generated dub, on the dub file's own clock. */
export interface DubTrackLine {
  id: string;
  /** What the voice read. Can differ from the subtitle, e.g. a spelling that fixes pronunciation. */
  text: string;
  /** The subtitle text when the line was read, to notice later subtitle edits. */
  captionText: string;
  /** Where the line belongs, from the subtitle. */
  startTime: number;
  endTime: number;
  speakerId?: string;
  /** Where its audio sits in the file. */
  placedStart: number;
  placedEnd: number;
  speedup: number;
  /** Position in DubTrack.voices. */
  voice: number;
  /** Counts re-readings, so each one uses another seed. */
  take: number;
}

/** What is needed to read single lines of the dub on the timeline again. */
export interface DubTrack {
  assetId: string;
  source: 'original' | 'translation';
  sampleRate: number;
  voices: Array<Omit<DubSynthesisOptions, 'refAudioBase64'>>;
  lines: DubTrackLine[];
}

export interface ProjectState {
  id: string;
  name: string;
  aspectRatio: AspectRatio;
  cropFrame: CropFrame;
  fps: 24 | 25 | 30 | 60;
  targetLufs: -23 | -16 | -14;
  /** Loudness target before Voice Clarity changed it. */
  preEnhanceLufs?: -23 | -16 | -14;
  tracks: TimelineTrack[];
  clips: TimelineClip[];
  markers: TimelineMarker[];
  inOut: InOutRange;
  beatTimes: number[];
  detectedBpm: number | null;
  captions: CaptionWord[];
  translatedCaptions: CaptionWord[];
  speakers?: SpeakerProfile[];
  /** People found by the face scan (identity across shots, voice links). */
  faceIndex?: FaceIndex;
  dubTrack?: DubTrack;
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
  speakerCount?: number;
  subtext?: string;
  fontSize?: number;
  textColor?: string;
  bgColor?: string;
  align?: 'left' | 'center' | 'right';
  position?: 'top' | 'center' | 'bottom';
  offsetX?: number;
  offsetY?: number;
  opacity?: number;
  solidColor?: string;
  secondaryColor?: string;
  gradient?: boolean;
  label?: string;
  inPoint?: number;
  outPoint?: number;
  templateId?: TrailerTemplateId;
  targetDurationSec?: number;
  pacing?: 'fast' | 'balanced' | 'cinematic';
  includeReplays?: boolean;
  includeTitleCards?: boolean;
  homeTeam?: string;
  awayTeam?: string;
  prompt?: string;
  effectId?: VideoEffectId;
  effectIntensity?: number;
  startTime?: number;
  trackId?: string;
  edge?: 'in' | 'out' | 'both';
  transitionDurationSec?: number;
  zoomMode?: 'fit' | 'in' | 'out';
  pxPerSec?: number;
  muted?: boolean;
  durationSec?: number;
  transcriptionLang?: TranscriptionLangCode;
  targetLang?: TargetLangCode;
  originalAudioHandling?: 'mute' | 'duck' | 'keep';
  voiceGender?: 'male' | 'female';
  showCaptions?: boolean;
  displayMode?: CaptionDisplayMode;
  showSpeakerNames?: boolean;
  // Pro editor commands (range cutting, filler words, transcript cutting, transform, zoom punch, audio ducking/enhance, B-roll, batch ops, chapters, lower thirds, shorts macro, export)
  endTime?: number;
  ripple?: boolean;
  words?: string[];
  query?: string;
  keep?: boolean;
  paddingSec?: number;
  trackingMode?: CameraTrackMode;
  smoothingPreset?: CameraTrackSmoothing;
  speakerDecisionMode?: SpeakerDecisionMode;
  scale?: number;
  x?: number;
  y?: number;
  rotation?: number;
  flipH?: boolean;
  flipV?: boolean;
  reset?: boolean;
  targetScale?: number;
  zoomStyle?: 'punch_in' | 'ken_burns_in' | 'ken_burns_out' | 'pulse';
  duckLevel?: number;
  enabled?: boolean;
  enhancePreset?: 'studio' | 'podcast' | 'broadcast' | 'off';
  assetName?: string;
  assetId?: string;
  asBroll?: boolean;
  transition?: TransitionType;
  intervalSec?: number;
  byScenes?: boolean;
  fromIndex?: number;
  toIndex?: number;
  maxChapters?: number;
  maxInserts?: number;
  name?: string;
  role?: string;
  accentColor?: string;
  includeCaptions?: boolean;
  startFaceTracking?: boolean;
  resolution?: '720p' | '1080p' | '4k';
  format?: 'mp4' | 'webm';
  // Phase 2/3 pro commands (J/L-Cut, Beat-Snap, Best-Take, Auto-QA)
  /** apply_viral_clip: which scanned moment to use (default: highest score). */
  candidateId?: string;
  cutType?: 'j_cut' | 'l_cut';
  overlapSec?: number;
  clipIndex?: number;
  beatTimestamps?: number[];
  toleranceSec?: number;
  scriptText?: string;
  checkId?: string;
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
  trackingScanSpeed: 'auto',
  smoothingParams: { ...SMOOTHING_PRESET_PARAMS.balanced },
  showTrackingOverlay: true,
  focalTrack: [],
  rawFocalTrack: [],
  autoSplitWideDuo: false,
  splitTopX: 0.27,
  splitTopY: 0.38,
  splitBottomX: 0.73,
  splitBottomY: 0.38,
  splitRatio: 0.5,
  splitZoom: 1.24,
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
  positionX: 50,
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
  showSpeakerNames: false,
  sceneMode: 'subtitle',
  kineticStyle: 'poster',
  kineticPalette: 'night_gold',
  bgMode: 'video',
  auraPalette: 'cini',
  safeZonePlatform: 'all',
};

export const DEFAULT_SHORTCUTS: ShortcutMap = {
  playPause: 'Space',
  split: 's',
  duplicateClip: 'Ctrl+d',
  deleteClip: 'Delete',
  rippleDelete: 'Shift+Delete',
  selectTool: 'v',
  bladeTool: 'b',
  marker: 'm',
  markIn: 'i',
  markOut: 'o',
  cropToggle: 'c',
  compareGrade: '\\',
  freezeFrame: 'f',
  magicPanel: 'Ctrl+k',
  saveProject: 'Ctrl+s',
};

export type LeftRailTab =
  | 'media'
  | 'chat'
  | 'transcript'
  | 'viral'
  | 'audio'
  | 'captions'
  | 'effects'
  | 'transitions';

export const DEFAULT_STUDIO_SETTINGS: StudioSettings = {
  theme: 'light',
  aiProvider: 'gemini',
  ollamaModel: 'qwen3-vl:4b-instruct',
  ollamaBaseUrl: 'http://127.0.0.1:11434',
  selectedModel: 'seda',
  computeDevice: 'auto',
  accuracyMode: 'balanced',
  profanitySensitivity: 'medium',
  transcriptionLang: 'auto',
  targetTranslationLang: 'en',
  translationModel: 'nllb_200',
  magicEngineMode: 'hybrid',
  previewQuality: 'full',
  autosaveSeconds: 60,
  shortcuts: { ...DEFAULT_SHORTCUTS },
};
