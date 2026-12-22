import { BrandKitPanel } from './BrandKitPanel';
import type { BrandKit } from '../engine/brandKit';
import type { FaceScanTelemetry } from '../engine/faceTrackingEngine';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useAudioPeak } from '../app/playheadStore';
import {
  Activity,
  AudioLines,
  AudioWaveform,
  ChevronRight,
  ClipboardCopy,
  ClipboardPaste,
  Columns2,
  Crop,
  Download,
  FileAudio,
  FileImage,
  FileText,
  FileVideo,
  FolderOpen,
  Languages,
  Loader2,
  Mic,
  MicOff,
  Music,
  Palette,
  Play,
  Plus,
  RefreshCw,
  Replace,
  RotateCcw,
  ScanFace,
  Scissors,
  ShieldAlert,
  SlidersHorizontal,
  Snowflake,
  Sparkles,
  Square,
  Trash2,
  Type,
  Upload,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  AspectRatio,
  AuraPaletteId,
  BleepSoundType,
  CameraSmoothingParams,
  CameraTrackMode,
  CameraTrackSmoothing,
  CaptionAnimation,
  CaptionDisplayMode,
  CaptionStyle,
  CaptionWord,
  DubTrack,
  CensorMode,
  ColorGrade,
  CropFrame,
  CustomLut,
  DEFAULT_COLOR_GRADE,
  DEFAULT_CROP_FRAME,
  DEFAULT_TRANSFORM,
  FaceTrackingScanSpeed,
  FadeCurve,
  KineticPaletteId,
  KineticStyleId,
  Language,
  LogoCorner,
  LogoOverlayConfig,
  LutPresetId,
  MediaAsset,
  SceneBgMode,
  SceneTextMode,
  SMOOTHING_PRESET_PARAMS,
  SpeakerDecisionMode,
  SpeakerProfile,
  FaceIndex,
  AiProviderId,
  SafeZonePlatform,
  SpeedRampPreset,
  TargetLangCode,
  TimelineClip,
  TimelineTrack,
  TranscriptionLangCode,
  TransitionType,
  TranslationModelId,
} from '../types/studio';
import { t } from '../i18n/translations';
import { CaptionThemePicker } from './CaptionThemePicker';
import { VIRAL_HIGHLIGHT_SWATCHES } from '../engine/viralCaptionEditor';
import { VOICE_CLARITY_PRESETS } from '../engine/viralSfxEngine';
import {
  parseCaptionStyle,
  sanitizeCaptionEffects,
  serializeCaptionStyle,
} from '../engine/captionStyleV2';
import { PresetFilterSelector } from './PresetFilterSelector';
import { TransformKeyframeEditor } from './TransformKeyframeEditor';
import { CustomPresetsPanel } from './CustomPresetsPanel';
import { EditQaPanel } from './EditQaPanel';
import type { EditQaCheckId, EditQaReport } from '../engine/editQaEngine';
import type { CustomClipPreset } from '../engine/customPresets';
import {
  VisualFilterPresetId,
  buildColorGradeFromPreset,
} from '../engine/effectsCatalog';
import { saveBlobToDisk } from '../engine/storageBridge';
import { resolveActiveSpeakerId } from '../engine/transcriptSpeakers';
import { SpeakerAvatar, SpeakerEqualizer } from './SpeakerAvatar';
import {
  groupCaptionWordsIntoPhrases,
  HARFIYEN_TRANSLATION_MODELS,
  SUPPORTED_LANGUAGES,
} from '../engine/localModelCatalog';
import { formatTimecode } from '../engine/harfiyenEngine';
import { VerticalFramingKeyframePanel } from './VerticalFramingKeyframePanel';
import {
  DUB_EMOTIONS,
  DUB_PROVIDER_MODELS,
  DubbingProgress,
  DubEmotionId,
  DubProviderId,
  DubProviderStatusInfo,
  DubSegmentOverride,
  DubSynthesisOptions,
  DubTonePreset,
  EDGE_VOICE_PRESETS,
  ELEVENLABS_VOICE_PRESETS,
  groupCaptionWordsForDubbing,
  OPENAI_VOICE_PRESETS,
  OriginalAudioHandling,
  TtsVoiceName,
  CLOUD_VOICE_PROVIDERS,
  DubVoiceInfo,
  defaultModelFor,
  GEMINI_TTS_VOICES,
  isGeminiVoiceName,
  isGenericVoiceProvider,
  modelOptionsFor,
  providerDisplayName,
  findLoadedVoice,
  groupVoicesForPicker,
  resolveDubSegmentConfig,
  resolvedToSynthesisOptions,
  localVoiceFor,
} from '../engine/dubbingCatalog';
import { BROWSER_TTS_MODELS, isBrowserTtsModel } from '../engine/browserTts/models';
import { loadTranscriptDubbingEngine } from '../engine/lazyEngines';
import { cloneTtsVoice, listTtsVoices, mergeProviderStatus, refreshTtsCatalog } from '../engine/ttsStudioApi';
import { ElevenLabsVoiceLab } from './dubbing/ElevenLabsVoiceLab';
import { DubLineEditor, type ReadDubLineRequest } from './dubbing/DubLineEditor';
import { type DubLineReading, dubLineViews } from '../engine/dubRevision';
import { joinCaptionTexts } from '../engine/captionText';
import { edgeVoiceForLang, guessCaptionLang, voiceSpeaksLang } from '../engine/projectDub';
import { wordsOfLine } from '../engine/captionRevision';
import { DEFAULT_LAYER_ANIM_DURATION, LAYER_ANIMATIONS } from '../engine/layerAnimation';

export type InspectorTab =
  | 'appearance'
  | 'text'
  | 'transitions'
  | 'voiceover'
  | 'edit'
  | 'audio';

interface InspectorPanelProps {
  lang: Language;
  activeTab: InspectorTab;
  onTabChange: (tab: InspectorTab) => void;
  isOpen?: boolean;
  onToggleOpen?: (open: boolean) => void;
  // Aspect & Framing / Face Tracking
  aspectRatio: AspectRatio;
  onChangeAspectRatio: (ar: AspectRatio) => void;
  cropFrame: CropFrame;
  cropOverlayOpen: boolean;
  onToggleCropOverlay: () => void;
  onUpdateCropFrame: (patch: Partial<CropFrame>) => void;
  isScanningFaceTrack: boolean;
  faceTrackProgress: number;
  faceTrackStage: string;
  faceTrackTelemetry?: FaceScanTelemetry | null;
  onRunFaceTracking: (modeOverride?: Exclude<CameraTrackMode, 'off'>) => void;
  onCancelFaceTracking: () => void;
  onClearFaceTracking: () => void;
  // Captions & Dual Subtitle Style
  currentTime?: number;
  captions?: CaptionWord[];
  translatedCaptions?: CaptionWord[];
  captionsCount: number;
  translatedCaptionsCount: number;
  existingTranscriptText: string;
  existingTranslationText: string;
  onUpdateOriginalSegment?: (startTime: number, endTime: number, newText: string, recordHistory?: boolean) => void;
  onUpdateTranslatedSegment?: (startTime: number, endTime: number, newText: string, recordHistory?: boolean) => void;
  /** Listens to one subtitle line again in the recording; nothing changes until it is applied. */
  onRelistenSegment?: (startTime: number, endTime: number) => Promise<CaptionWord[]>;
  onApplyHeardSegment?: (startTime: number, endTime: number, heard: CaptionWord[]) => void;
  onRetranslateSegment?: (segment: {
    startTime: number;
    endTime: number;
    sourceText: string;
    currentTranslation?: string;
  }) => Promise<void>;
  captionStyle: CaptionStyle;
  onUpdateCaptionStyle: (patch: Partial<CaptionStyle>) => void;
  customFonts: string[];
  onUploadCustomFont: (file: File) => void;
  // Text Tools: Timing Sync, Jump Cut, Translation, Find/Replace, Profanity
  transcriptionLang: TranscriptionLangCode;
  targetTranslationLang: TargetLangCode;
  /** Language the current translation is in; the target setting may have changed since. */
  translationTextLang: TargetLangCode;
  onChangeTargetTranslationLang: (code: TargetLangCode) => void;
  translationModel: TranslationModelId;
  onChangeTranslationModel: (model: TranslationModelId) => void;
  isTranslating: boolean;
  translateProgress: number;
  translateStage: string;
  onTranslateCaptions: () => void;
  onClearTranslatedCaptions: () => void;
  onShiftCaptions: (deltaSec: number) => void;
  onJumpCutSilences: () => void;
  onRunLocalAudioSegment: () => void;
  onAutoScanProfanity: () => void;
  onFindReplaceCaptions: (find: string, replaceWith: string) => void;
  onAddWord: () => void;
  onClearCaptions: () => void;
  onAutoHighlightKeywords?: () => void;
  onClearManualHighlights?: () => void;
  onOpenStageCaptionEditor?: () => void;
  // Harfiyen Speakers, Number Rules, Retake Cleaner, SRT/VTT, Logo Overlay
  speakers: SpeakerProfile[];
  /** People found by the face scan, to show which face a voice belongs to. */
  faceIndex?: FaceIndex;
  isDiarizing: boolean;
  onRunDiarization: (speakerCount: number) => void;
  onRenameSpeaker: (speakerId: string, name: string) => void;
  onUpdateSpeaker?: (speakerId: string, patch: Partial<SpeakerProfile>) => void;
  onCloneSpeakerFromVideo?: (speakerId: string) => Promise<void> | void;
  onSeek?: (sec: number) => void;
  onApplyNumberRule: (mode: 'tdk' | 'digits') => void;
  onCleanFillersAndRetakes: () => void;
  onImportSrtVtt: (file: File) => void;
  logoOverlay?: LogoOverlayConfig;
  onUpdateLogoOverlay: (patch: Partial<LogoOverlayConfig>) => void;
  onUploadLogo: (file: File) => void;
  onClearLogo: () => void;
  onApplyBrandKit?: (kit: BrandKit) => void;
  // Dubbing & Microphone
  dubProviders?: DubProviderStatusInfo[];
  isRecordingMic: boolean;
  micRecordSeconds: number;
  micInputLevel: number;
  autoTranscribeAfterRecord: boolean;
  onToggleAutoTranscribeAfterRecord: () => void;
  onToggleMicRecord: () => void;
  isLiveDictating: boolean;
  onToggleLiveDictate: () => void;
  onAddVoiceoverToTimeline: (payload: {
    wavBlob: Blob;
    title: string;
    spokenText: string;
    syncCaptions: boolean;
    existingAssetId?: string;
  }) => Promise<void>;
  onRegisterGeneratedAudio?: (payload: {
    blob: Blob;
    title: string;
  }) => Promise<MediaAsset | null>;
  isDubbingTranscript?: boolean;
  dubbingProgress?: DubbingProgress | null;
  dubbingError?: string | null;
  dubbedPreviewUrl?: string | null;
  dubbedMeta?: string;
  onDubFullTranscript?: (
    opts: DubSynthesisOptions & {
      source: 'original' | 'translation';
      autoMultiSpeaker: boolean;
      originalAudioHandling: OriginalAudioHandling;
      segmentOverrides?: Record<number, DubSegmentOverride>;
      genericVoicePool?: string[];
      genericVoiceGenders?: Record<string, string | undefined>;
    }
  ) => void;
  onCancelFullTranscriptDub?: () => void;
  /** Line map of the dub on the timeline, for correcting single lines. */
  dubTrack?: DubTrack;
  clips?: TimelineClip[];
  onReadDubLine?: (req: ReadDubLineRequest) => Promise<DubLineReading>;
  onApplyDubReadings?: (readings: DubLineReading[], opts: { updateCaptions: boolean }) => Promise<void>;
  onOpenDubbing?: () => void;
  // Media Bin, Color/LUT, Transitions, Speed/Transform (Edit tab)
  assets: MediaAsset[];
  mountedFolderName: string | null;
  onImportFiles: (files: FileList | File[]) => void;
  onMountFolder: () => void;
  onAddAssetToTimeline: (asset: MediaAsset) => void;
  onAddTextLayer: () => void;
  onAddSolidLayer: () => void;
  onDeleteAsset: (assetId: string) => void;
  selectedClip: TimelineClip | null;
  copiedGrade: ColorGrade | null;
  customLuts: CustomLut[];
  splitCompare: boolean;
  onToggleSplitCompare: () => void;
  onImportCubeLut: (file: File) => void;
  onCopyGrade: () => void;
  onPasteGrade: () => void;
  onUpdateClip: (clipId: string, patch: Partial<TimelineClip>) => void;
  onApplyVisualFilterPreset?: (
    presetId: VisualFilterPresetId,
    strength?: number,
    applyAllV1?: boolean
  ) => void;
  onApplyCustomPresetToAllV1?: (preset: CustomClipPreset) => void;
  onApplyTransitionToAllV1: (
    transitionIn: TransitionType,
    transitionOut: TransitionType,
    durationSec: number,
    fadeCurve: FadeCurve
  ) => void;
  onToggleFreezeFrame: () => void;
  onDetachAudio: () => void;
  // Audio tab
  tracks: TimelineTrack[];
  onUpdateTrack: (trackId: string, patch: Partial<TimelineTrack>) => void;
  targetLufs: -23 | -16 | -14;
  onChangeTargetLufs: (lufs: -23 | -16 | -14) => void;
  audioLevel: number;
  detectedBpm: number | null;
  onCutToBeat: () => void;
  onAutoBalanceAudio: () => void;
  activeVoiceClarity?: 'off' | 'studio' | 'podcast' | 'broadcast';
  onApplyVoiceClarity?: (preset: 'off' | 'studio' | 'podcast' | 'broadcast') => void;
  onAutoDuckMusic?: (duckLevel: number) => void;
  onAutoWhooshCuts?: () => void;
  // Auto-QA & Reference Style Cloning
  editQaReport?: EditQaReport | null;
  onRunEditQa?: () => void;
  onFixEditQaIssue?: (checkId: EditQaCheckId) => void;
  onFixAllEditQa?: () => void;
  onApplyClonedRecipe?: (preset: CustomClipPreset) => void;
  aiProvider?: AiProviderId;
  ollamaModel?: string;
  ollamaBaseUrl?: string;
}

const LUT_OPTIONS: Array<{ id: LutPresetId; label: string }> = [
  { id: 'none', label: 'Neutral' },
  { id: 'kodachrome', label: 'Kodachrome' },
  { id: 'teal_orange', label: 'Teal & Orange' },
  { id: 'matte_film', label: 'Matte Film' },
  { id: 'noir', label: 'Noir B&W' },
  { id: 'rec709', label: 'Rec.709' },
];

const RAMP_OPTIONS: Array<{ id: SpeedRampPreset; labelTr: string; labelEn: string; path: string }> = [
  { id: 'constant', labelTr: 'Sabit', labelEn: 'Constant', path: 'M 4 20 L 56 20' },
  { id: 'ease_in_out', labelTr: 'Yumuşak Eğri', labelEn: 'Ease In/Out', path: 'M 4 26 C 22 26, 38 6, 56 6' },
  { id: 'bullet_dip', labelTr: 'Yavaşlama', labelEn: 'Bullet Dip', path: 'M 4 8 Q 30 30, 56 8' },
  { id: 'flash_fast', labelTr: 'Hızlı Atak', labelEn: 'Flash Fast', path: 'M 4 26 Q 16 6, 56 6' },
];

type TransitionCategory = 'all' | 'dissolve' | 'wipe' | 'dynamic';

const TRANSITION_OPTIONS: Array<{
  id: TransitionType;
  labelTr: string;
  labelEn: string;
  category: Exclude<TransitionCategory, 'all'>;
  accent: string;
}> = [
  { id: 'none', labelTr: 'Yok (Keskin)', labelEn: 'None (Cut)', category: 'dissolve', accent: '#71717A' },
  { id: 'cross_dissolve', labelTr: 'Çapraz Erime', labelEn: 'Cross Dissolve', category: 'dissolve', accent: '#E5A93C' },
  { id: 'dip_black', labelTr: 'Siyaha Düşüş', labelEn: 'Dip to Black', category: 'dissolve', accent: '#52525B' },
  { id: 'dip_white', labelTr: 'Beyaza Flaş', labelEn: 'Dip to White', category: 'dissolve', accent: '#F4F4F5' },
  { id: 'blur_dissolve', labelTr: 'Bulanık Erime', labelEn: 'Blur Dissolve', category: 'dissolve', accent: '#93C5FD' },
  { id: 'wipe', labelTr: 'Yatay Süpürme', labelEn: 'Horizontal Wipe', category: 'wipe', accent: '#38BDF8' },
  { id: 'wipe_vertical', labelTr: 'Dikey Süpürme', labelEn: 'Vertical Wipe', category: 'wipe', accent: '#38BDF8' },
  { id: 'slide_left', labelTr: 'Sola Kaydır', labelEn: 'Slide Left', category: 'wipe', accent: '#2FB37E' },
  { id: 'slide_right', labelTr: 'Sağa Kaydır', labelEn: 'Slide Right', category: 'wipe', accent: '#2FB37E' },
  { id: 'zoom_in', labelTr: 'Yakınlaşma', labelEn: 'Zoom In', category: 'dynamic', accent: '#C084FC' },
  { id: 'zoom_out', labelTr: 'Uzaklaşma', labelEn: 'Zoom Out', category: 'dynamic', accent: '#C084FC' },
  { id: 'whip_pan', labelTr: 'Hızlı Pan', labelEn: 'Whip Pan', category: 'dynamic', accent: '#F59E0B' },
  { id: 'glitch_cut', labelTr: 'Glitch Kesim', labelEn: 'Glitch Cut', category: 'dynamic', accent: '#FB7185' },
  { id: 'iris_circle', labelTr: 'İris Daire', labelEn: 'Iris Circle', category: 'dynamic', accent: '#34D399' },
  { id: 'flash_burn', labelTr: 'Film Yanığı', labelEn: 'Film Burn', category: 'dissolve', accent: '#F97316' },
  { id: 'spin_zoom', labelTr: 'Dönüşlü Zoom', labelEn: 'Spin Zoom', category: 'dynamic', accent: '#A855F7' },
  { id: 'shake_cut', labelTr: 'Sarsıntı Kesim', labelEn: 'Shake Cut', category: 'dynamic', accent: '#EC4899' },
  { id: 'split_reveal', labelTr: 'Bölünmüş Açılış', labelEn: 'Split Reveal', category: 'wipe', accent: '#06B6D4' },
];

function TransitionSwatch({ type }: { type: TransitionType }) {
  switch (type) {
    case 'cross_dissolve':
      return (
        <div className="w-7 h-5 rounded-sm overflow-hidden border border-[#2F2F3B] bg-gradient-to-r from-[#3B82F6]/80 via-[#E5A93C]/65 to-[#10B981]/80 shrink-0" />
      );
    case 'dip_black':
      return (
        <div className="w-7 h-5 rounded-sm overflow-hidden border border-[#2F2F3B] bg-gradient-to-r from-[#3B82F6]/70 via-[#050507] to-[#3B82F6]/70 shrink-0" />
      );
    case 'dip_white':
      return (
        <div className="w-7 h-5 rounded-sm overflow-hidden border border-[#2F2F3B] bg-gradient-to-r from-[#3B82F6]/65 via-white to-[#3B82F6]/65 shrink-0" />
      );
    case 'blur_dissolve':
      return (
        <div className="w-7 h-5 rounded-sm overflow-hidden border border-[#2F2F3B] bg-gradient-to-r from-[#6366F1]/75 via-[#93C5FD]/40 to-[#38BDF8]/75 shrink-0" />
      );
    case 'wipe':
      return (
        <div className="w-7 h-5 rounded-sm overflow-hidden border border-[#2F2F3B] flex shrink-0">
          <div className="w-1/2 h-full bg-[#38BDF8]/75 border-r border-white/80" />
          <div className="w-1/2 h-full bg-cc-subtle" />
        </div>
      );
    case 'wipe_vertical':
      return (
        <div className="w-7 h-5 rounded-sm overflow-hidden border border-[#2F2F3B] flex flex-col shrink-0">
          <div className="h-1/2 w-full bg-[#38BDF8]/75 border-b border-white/80" />
          <div className="h-1/2 w-full bg-cc-subtle" />
        </div>
      );
    case 'slide_left':
    case 'slide_right':
      return (
        <div className="w-7 h-5 rounded-sm overflow-hidden border border-[#2F2F3B] bg-emerald-50 dark:bg-emerald-950/50 flex items-center justify-center text-[10px] font-mono text-emerald-700 dark:text-emerald-300 shrink-0">
          {type === 'slide_left' ? '←' : '→'}
        </div>
      );
    case 'zoom_in':
    case 'zoom_out':
      return (
        <div className="w-7 h-5 rounded-sm overflow-hidden border border-[#2F2F3B] bg-violet-50 dark:bg-violet-950/50 flex items-center justify-center shrink-0">
          <div
            className={`rounded-xs border border-[#C084FC] ${
              type === 'zoom_in' ? 'w-4 h-3 bg-[#C084FC]/30' : 'w-2.5 h-2 bg-[#C084FC]/20'
            }`}
          />
        </div>
      );
    case 'whip_pan':
      return (
        <div className="w-7 h-5 rounded-sm overflow-hidden border border-[#2F2F3B] bg-amber-50 dark:bg-amber-950/50 flex flex-col justify-center gap-0.5 px-1 shrink-0">
          <div className="h-0.5 w-full bg-[#F59E0B] rounded-full" />
          <div className="h-0.5 w-3/4 bg-[#F59E0B]/60 rounded-full" />
        </div>
      );
    case 'glitch_cut':
      return (
        <div className="w-7 h-5 rounded-sm overflow-hidden border border-[#2F2F3B] bg-rose-50 dark:bg-rose-950/50 flex flex-col justify-center gap-0.5 px-0.5 shrink-0">
          <div className="h-0.5 w-4 bg-[#FB7185] ml-1" />
          <div className="h-0.5 w-5 bg-[#38BDF8]" />
          <div className="h-0.5 w-3 bg-[#FACC15] ml-2" />
        </div>
      );
    case 'iris_circle':
      return (
        <div className="w-7 h-5 rounded-sm overflow-hidden border border-[#2F2F3B] bg-emerald-50 dark:bg-emerald-950/50 flex items-center justify-center shrink-0">
          <div className="w-3 h-3 rounded-full border border-[#34D399] bg-[#34D399]/25" />
        </div>
      );
    case 'flash_burn':
      return (
        <div className="w-7 h-5 rounded-sm overflow-hidden border border-[#2F2F3B] bg-gradient-to-r from-[#EA580C]/80 via-[#FDE047] to-[#DC2626]/80 shrink-0" />
      );
    case 'spin_zoom':
      return (
        <div className="w-7 h-5 rounded-sm overflow-hidden border border-[#2F2F3B] bg-purple-50 dark:bg-purple-950/50 flex items-center justify-center text-[10px] font-bold text-purple-600 dark:text-purple-300 shrink-0">
          ↻
        </div>
      );
    case 'shake_cut':
      return (
        <div className="w-7 h-5 rounded-sm overflow-hidden border border-[#2F2F3B] bg-pink-50 dark:bg-pink-950/50 flex items-center justify-center text-[9px] font-mono font-bold text-pink-600 dark:text-pink-300 shrink-0">
          ⚡
        </div>
      );
    case 'split_reveal':
      return (
        <div className="w-7 h-5 rounded-sm overflow-hidden border border-[#2F2F3B] flex shrink-0">
          <div className="w-1/2 h-full bg-[#06B6D4]/75 border-r border-white" />
          <div className="w-1/2 h-full bg-[#06B6D4]/35" />
        </div>
      );
    default:
      return (
        <div className="w-7 h-5 rounded-sm overflow-hidden border border-[#2F2F3B] bg-cc-surface flex items-center justify-center text-[9px] font-mono text-cc-muted shrink-0">
          —
        </div>
      );
  }
}

const FADE_CURVE_OPTIONS: Array<{ id: FadeCurve; labelTr: string; labelEn: string; path: string }> = [
  { id: 'linear', labelTr: 'Doğrusal', labelEn: 'Linear', path: 'M 4 24 L 56 6' },
  { id: 'ease_in_out', labelTr: 'Yumuşak', labelEn: 'Ease', path: 'M 4 24 C 24 24, 36 6, 56 6' },
  { id: 'exponential', labelTr: 'Üstel', labelEn: 'Exp', path: 'M 4 24 Q 44 24, 56 6' },
  { id: 's_curve', labelTr: 'S-Eğrisi', labelEn: 'S-Curve', path: 'M 4 24 C 16 24, 24 6, 56 6' },
];

const BUILTIN_FONTS = [
  'Plus Jakarta Sans',
  'Outfit',
  'Bricolage Grotesque',
  'Montserrat',
  'Poppins',
  'Anton',
  'Literata',
  'JetBrains Mono',
];

const VOICES: Array<{ id: 'Kore' | 'Puck' | 'Charon' | 'Fenrir' | 'Zephyr'; tr: string; en: string }> = [
  { id: 'Kore', tr: 'Kore · Stüdyo Net', en: 'Kore · Studio Clear' },
  { id: 'Charon', tr: 'Charon · Derin', en: 'Charon · Deep' },
  { id: 'Puck', tr: 'Puck · Enerjik', en: 'Puck · Energetic' },
  { id: 'Fenrir', tr: 'Fenrir · Belgesel', en: 'Fenrir · Documentary' },
  { id: 'Zephyr', tr: 'Zephyr · Sıcak', en: 'Zephyr · Warm' },
];

const DUB_PROVIDER_TABS: Array<{ id: DubProviderId; labelTr: string; labelEn: string }> = [
  { id: 'edge', labelTr: 'Edge TR (Ücretsiz)', labelEn: 'Edge Neural (Free)' },
  { id: 'clipcut_local', labelTr: 'Türkçe Yerel (Ücretsiz)', labelEn: 'Turkish Local (Free)' },
  { id: 'gemini', labelTr: 'Gemini TTS', labelEn: 'Gemini TTS' },
  { id: 'voxcpm2', labelTr: 'VoxCPM2 (Klon)', labelEn: 'VoxCPM2 (Clone)' },
  { id: 'openai', labelTr: 'OpenAI TTS', labelEn: 'OpenAI TTS' },
  { id: 'elevenlabs', labelTr: 'ElevenLabs', labelEn: 'ElevenLabs' },
  { id: 'fishaudio', labelTr: 'Fish AI', labelEn: 'Fish AI' },
  { id: 'minimax', labelTr: 'MiniMax', labelEn: 'MiniMax' },
  { id: 'cartesia', labelTr: 'Cartesia', labelEn: 'Cartesia' },
  { id: 'qwen', labelTr: 'Qwen TTS', labelEn: 'Qwen TTS' },
  { id: 'inworld', labelTr: 'Inworld', labelEn: 'Inworld' },
  { id: 'speechify', labelTr: 'Speechify', labelEn: 'Speechify' },
];

const DUB_LANGUAGE_OPTIONS: Array<{ id: string; tr: string; en: string }> = [
  { id: '', tr: 'Dil: Otomatik', en: 'Language: Auto' },
  { id: 'tr', tr: 'Türkçe', en: 'Turkish' },
  { id: 'en', tr: 'İngilizce', en: 'English' },
  { id: 'de', tr: 'Almanca', en: 'German' },
  { id: 'fr', tr: 'Fransızca', en: 'French' },
  { id: 'es', tr: 'İspanyolca', en: 'Spanish' },
  { id: 'it', tr: 'İtalyanca', en: 'Italian' },
  { id: 'pt', tr: 'Portekizce', en: 'Portuguese' },
  { id: 'ar', tr: 'Arapça', en: 'Arabic' },
  { id: 'ru', tr: 'Rusça', en: 'Russian' },
  { id: 'ja', tr: 'Japonca', en: 'Japanese' },
  { id: 'ko', tr: 'Korece', en: 'Korean' },
  { id: 'zh', tr: 'Çince', en: 'Chinese' },
];

function SliderRow({
  label,
  value,
  min,
  max,
  step = 1,
  display,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  display?: string;
  onChange: (val: number) => void;
}) {
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-[11px]">
        <span className="text-cc-muted">{label}</span>
        <span className="font-mono tabular-nums text-cc-secondary">{display ?? value}</span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        className="studio-slider w-full"
      />
    </div>
  );
}

export const InspectorPanel: React.FC<InspectorPanelProps> = ({
  lang,
  activeTab,
  onTabChange,
  isOpen = true,
  onToggleOpen,
  aspectRatio,
  onChangeAspectRatio,
  cropFrame,
  cropOverlayOpen,
  onToggleCropOverlay,
  onUpdateCropFrame,
  isScanningFaceTrack,
  faceTrackProgress,
  faceTrackStage,
  faceTrackTelemetry,
  onRunFaceTracking,
  onCancelFaceTracking,
  onClearFaceTracking,
  currentTime = 0,
  captions = [],
  translatedCaptions = [],
  captionsCount,
  translatedCaptionsCount,
  existingTranscriptText,
  existingTranslationText,
  onUpdateOriginalSegment,
  onUpdateTranslatedSegment,
  onRetranslateSegment,
  onRelistenSegment,
  onApplyHeardSegment,
  captionStyle,
  onUpdateCaptionStyle,
  customFonts,
  onUploadCustomFont,
  transcriptionLang,
  targetTranslationLang,
  translationTextLang,
  onChangeTargetTranslationLang,
  translationModel,
  onChangeTranslationModel,
  isTranslating,
  translateProgress,
  translateStage,
  onTranslateCaptions,
  onClearTranslatedCaptions,
  onShiftCaptions,
  onJumpCutSilences,
  onRunLocalAudioSegment,
  onAutoScanProfanity,
  onFindReplaceCaptions,
  onAddWord,
  onClearCaptions,
  onAutoHighlightKeywords,
  onClearManualHighlights,
  onOpenStageCaptionEditor,
  speakers,
  faceIndex,
  isDiarizing,
  onRunDiarization,
  onRenameSpeaker,
  onUpdateSpeaker,
  onCloneSpeakerFromVideo,
  onSeek,
  onApplyNumberRule,
  onCleanFillersAndRetakes,
  onImportSrtVtt,
  logoOverlay,
  onUpdateLogoOverlay,
  onUploadLogo,
  onClearLogo,
  onApplyBrandKit,
  dubProviders = [],
  isRecordingMic,
  micRecordSeconds,
  micInputLevel,
  autoTranscribeAfterRecord,
  onToggleAutoTranscribeAfterRecord,
  onToggleMicRecord,
  isLiveDictating,
  onToggleLiveDictate,
  onAddVoiceoverToTimeline,
  onRegisterGeneratedAudio,
  isDubbingTranscript = false,
  dubbingProgress = null,
  dubbingError = null,
  dubbedPreviewUrl = null,
  dubbedMeta = '',
  onDubFullTranscript,
  onCancelFullTranscriptDub,
  dubTrack,
  clips,
  onReadDubLine,
  onApplyDubReadings,
  onOpenDubbing,
  assets,
  mountedFolderName,
  onImportFiles,
  onMountFolder,
  onAddAssetToTimeline,
  onAddTextLayer,
  onAddSolidLayer,
  onDeleteAsset,
  selectedClip,
  copiedGrade,
  customLuts,
  splitCompare,
  onToggleSplitCompare,
  onImportCubeLut,
  onCopyGrade,
  onPasteGrade,
  onUpdateClip,
  onApplyVisualFilterPreset,
  onApplyCustomPresetToAllV1,
  onApplyTransitionToAllV1,
  onToggleFreezeFrame,
  onDetachAudio,
  tracks,
  onUpdateTrack,
  targetLufs,
  onChangeTargetLufs,
  audioLevel,
  detectedBpm,
  onCutToBeat,
  onAutoBalanceAudio,
  activeVoiceClarity = 'off',
  onApplyVoiceClarity,
  onAutoDuckMusic,
  onAutoWhooshCuts,
  editQaReport,
  onRunEditQa,
  onFixEditQaIssue,
  onFixAllEditQa,
  onApplyClonedRecipe,
  aiProvider,
  ollamaModel,
  ollamaBaseUrl,
}) => {
  const fontInputRef = useRef<HTMLInputElement>(null);
  const styleFileInputRef = useRef<HTMLInputElement>(null);
  const [styleFileError, setStyleFileError] = useState<string | null>(null);
  const lutInputRef = useRef<HTMLInputElement>(null);
  const mediaInputRef = useRef<HTMLInputElement>(null);
  const logoInputRef = useRef<HTMLInputElement>(null);
  const srtInputRef = useRef<HTMLInputElement>(null);

  const [newBleepWord, setNewBleepWord] = useState('');
  const [findTerm, setFindTerm] = useState('');
  const [replaceTerm, setReplaceTerm] = useState('');
  const [diarizeCount, setDiarizeCount] = useState<number>(0);
  const [trSegmentFilter, setTrSegmentFilter] = useState('');
  const [selectedSegIdx, setSelectedSegIdx] = useState<number | null>(null);
  const [srcSegmentDrafts, setSrcSegmentDrafts] = useState<Record<string, string>>({});
  const [trSegmentDrafts, setTrSegmentDrafts] = useState<Record<string, string>>({});
  const [retranslatingSegKey, setRetranslatingSegKey] = useState<string | null>(null);
  const segDebounceRef = useRef<Record<string, number>>({});
  // Typing in a line saves often; only the first save after focus becomes an undo step.
  const segHistoryOpenRef = useRef(false);
  const [listeningSegKey, setListeningSegKey] = useState<string | null>(null);
  const [heardSegment, setHeardSegment] = useState<{ key: string; words: CaptionWord[] } | null>(null);
  const [relistenError, setRelistenError] = useState<{ key: string; message: string } | null>(null);
  const [editSubSection, setEditSubSection] = useState<'color' | 'speed' | 'media'>('color');
  const [fineColorOpen, setFineColorOpen] = useState(false);
  // A text or solid layer's own settings (content, colours, animation) live
  // under this part of Edit, so open it when one is picked.
  const pickedLayerId =
    selectedClip && (selectedClip.type === 'text' || selectedClip.type === 'solid') ? selectedClip.id : null;
  useEffect(() => {
    if (pickedLayerId) setEditSubSection('speed');
  }, [pickedLayerId]);
  const [transitionTarget, setTransitionTarget] = useState<'in' | 'out' | 'both'>('in');
  const [transitionCategory, setTransitionCategory] = useState<TransitionCategory>('all');

  const refAudioInputRef = useRef<HTMLInputElement>(null);

  // Inline Multi-Provider Dubbing Studio state
  const [dubProvider, setDubProvider] = useState<DubProviderId>('edge');
  const [dubModel, setDubModel] = useState<string>(DUB_PROVIDER_MODELS.edge[0].id);
  const [dubEmotion, setDubEmotion] = useState<DubEmotionId>('neutral');
  /** Browser voices: base pitch (semitones) and seed for speakers who have not picked their own. */
  const [localPitch, setLocalPitch] = useState(0);
  const [localSeed, setLocalSeed] = useState(42);
  const [dubCustomStyle, setDubCustomStyle] = useState('');
  const [voMode, setVoMode] = useState<'single' | 'dual'>('single');
  const [voTone, setVoTone] = useState<DubTonePreset>('normal');
  const [voVoice, setVoVoice] = useState<TtsVoiceName>('Kore');
  const [voSecondVoice, setVoSecondVoice] = useState<TtsVoiceName>('Puck');
  // The Edge voice follows the language being dubbed; a pick is remembered for its language.
  const [edgeVoicePicks, setEdgeVoicePicks] = useState<Partial<Record<TargetLangCode, string>>>({});
  const [lastEdgeVoice, setLastEdgeVoice] = useState<string>(EDGE_VOICE_PRESETS[0].id);
  const [openaiVoiceId, setOpenaiVoiceId] = useState<string>(OPENAI_VOICE_PRESETS[0].id);
  const [cloningSpeakerId, setCloningSpeakerId] = useState<string | null>(null);
  // VoxCPM2 local/tunnel + zero-shot voice cloning
  const [voxcpm2BaseUrl, setVoxcpm2BaseUrl] = useState<string>(() => {
    try {
      return localStorage.getItem('clipcut_voxcpm2_url') || 'http://127.0.0.1:8000';
    } catch {
      return 'http://127.0.0.1:8000';
    }
  });
  const [refAudioBase64, setRefAudioBase64] = useState<string>('');
  const [refAudioName, setRefAudioName] = useState<string>('');
  // ElevenLabs
  const [elevenVoiceId, setElevenVoiceId] = useState<string>(ELEVENLABS_VOICE_PRESETS[0].id);
  const [elevenCustomId, setElevenCustomId] = useState<string>('');
  const [elevenStability, setElevenStability] = useState<number>(0.45);
  const [elevenStyle, setElevenStyle] = useState<number>(0.25);
  const [elevenSimilarity, setElevenSimilarity] = useState<number>(0.78);
  const [elevenSpeakerBoost, setElevenSpeakerBoost] = useState<boolean>(true);
  const [elevenCloneStrength, setElevenCloneStrength] = useState<number>(0.8);
  // Fish Audio
  const [fishReferenceId, setFishReferenceId] = useState<string>('');
  // Cloud catalog (live model lists) and voice lists from the server; keys stay there.
  const [refreshedCatalog, setRefreshedCatalog] = useState<DubProviderStatusInfo[] | null>(null);
  const [catalogRefreshing, setCatalogRefreshing] = useState(false);
  const [cloudVoices, setCloudVoices] = useState<Partial<Record<DubProviderId, DubVoiceInfo[]>>>({});
  const [voiceListLoading, setVoiceListLoading] = useState<Partial<Record<DubProviderId, boolean>>>({});
  const cloudVoicesLoading = Boolean(voiceListLoading[dubProvider]);
  const voiceListAttemptedRef = useRef<Set<DubProviderId>>(new Set());
  const [previewingSpeakerId, setPreviewingSpeakerId] = useState<string | null>(null);
  // Cloning a speaker's reference sample into the ElevenLabs account.
  const [cloudCloneSpeakerId, setCloudCloneSpeakerId] = useState<string | null>(null);
  const [cloudCloneConsent, setCloudCloneConsent] = useState(false);
  const [cloudCloningBusy, setCloudCloningBusy] = useState(false);
  const [cloudCloneError, setCloudCloneError] = useState<string | null>(null);
  const [speakerPreviewError, setSpeakerPreviewError] = useState<string | null>(null);
  const speakerPreviewRef = useRef<{ audio: HTMLAudioElement; url: string } | null>(null);
  const [cloudVoiceError, setCloudVoiceError] = useState<string | null>(null);
  const [cloudVoiceId, setCloudVoiceId] = useState<string>('');
  const [dubLanguage, setDubLanguage] = useState<string>('');
  const [dubSpeed, setDubSpeed] = useState<number>(1);
  const providerStatuses = useMemo(
    () => mergeProviderStatus(dubProviders, refreshedCatalog),
    [dubProviders, refreshedCatalog]
  );
  const activeProviderStatus = providerStatuses.find((p) => p.id === dubProvider);

  const [voText, setVoText] = useState('');
  const [voSecondText, setVoSecondText] = useState('');
  const [voSyncCaptions, setVoSyncCaptions] = useState(true);
  const [voGenerating, setVoGenerating] = useState(false);
  const [voError, setVoError] = useState<string | null>(null);
  const [voBlob, setVoBlob] = useState<Blob | null>(null);
  const [voUrl, setVoUrl] = useState<string | null>(null);
  const [voAssetId, setVoAssetId] = useState<string | null>(null);
  const [voBrowserSpeaking, setVoBrowserSpeaking] = useState(false);

  // Full-Transcript Time-Aligned Dubbing controls
  const [dubSource, setDubSource] = useState<'original' | 'translation'>('original');
  const dubTextLang = useMemo<TargetLangCode | null>(() => {
    if (dubSource === 'translation') return translationTextLang;
    return transcriptionLang !== 'auto' ? transcriptionLang : guessCaptionLang(captions ?? []);
  }, [dubSource, translationTextLang, transcriptionLang, captions]);
  const edgeVoiceId = edgeVoiceForLang(dubTextLang, edgeVoicePicks, lastEdgeVoice);
  const handlePickEdgeVoice = (id: string) => {
    setLastEdgeVoice(id);
    if (dubTextLang) setEdgeVoicePicks((prev) => ({ ...prev, [dubTextLang]: id }));
  };
  const [dubOriginalAudio, setDubOriginalAudio] = useState<OriginalAudioHandling>('mute');
  const [dubAutoMultiSpeaker, setDubAutoMultiSpeaker] = useState(true);
  const [dubSegmentOverrides, setDubSegmentOverrides] = useState<Record<number, DubSegmentOverride>>({});
  const [dubSegmentsExpanded, setDubSegmentsExpanded] = useState(false);

  const dubSegments = useMemo(
    () =>
      groupCaptionWordsForDubbing(
        dubSource === 'translation' ? (translatedCaptions ?? []) : (captions ?? [])
      ),
    [dubSource, captions, translatedCaptions]
  );

  const dubTrackCaptions = dubTrack?.source === 'translation' ? translatedCaptions : captions;
  const staleDubLines = useMemo(
    () =>
      dubTrack && clips ? dubLineViews(dubTrack, clips, dubTrackCaptions).filter((v) => v.stale).length : 0,
    [dubTrack, clips, dubTrackCaptions]
  );

  const dubOverrideCount = useMemo(
    () =>
      Object.values(dubSegmentOverrides).filter(
        (o) => Boolean(o.provider || o.voiceId || o.emotion || o.tone || o.customStyle)
      ).length,
    [dubSegmentOverrides]
  );

  const patchDubSegmentOverride = (segIndex: number, patch: Partial<DubSegmentOverride>) => {
    setDubSegmentOverrides((prev) => {
      const merged: DubSegmentOverride = { ...(prev[segIndex] ?? {}), ...patch };
      if (!merged.provider && !merged.voiceId && !merged.emotion && !merged.tone && !merged.customStyle) {
        const next = { ...prev };
        delete next[segIndex];
        return next;
      }
      return { ...prev, [segIndex]: merged };
    });
  };

  const getSegmentVoiceKey = (ov?: DubSegmentOverride): string => {
    if (!ov?.provider && !ov?.voiceId) return 'default';
    return `${ov.provider ?? dubProvider}:${ov.voiceId ?? ''}`;
  };

  const handleAssignSegmentVoice = (segIndex: number, compositeVal: string) => {
    if (compositeVal === 'default') {
      patchDubSegmentOverride(segIndex, { provider: undefined, voiceId: undefined });
      return;
    }
    const idx = compositeVal.indexOf(':');
    if (idx < 0) return;
    const prov = compositeVal.slice(0, idx) as DubProviderId;
    const vid = compositeVal.slice(idx + 1);
    patchDubSegmentOverride(segIndex, { provider: prov, voiceId: vid || undefined });
  };

  useEffect(() => {
    return () => {
      if (voUrl) URL.revokeObjectURL(voUrl);
    };
  }, [voUrl]);

  const handleSelectDubProvider = (next: DubProviderId) => {
    setDubProvider(next);
    const status = providerStatuses.find((p) => p.id === next);
    const model = defaultModelFor(next, status);
    if (model) setDubModel(model);
    if (isGenericVoiceProvider(next)) {
      setCloudVoiceId(status?.defaultVoiceId ?? '');
    }
    setCloudVoiceError(null);
    if (next !== 'gemini') {
      setVoMode('single');
    }
    setVoError(null);
  };

  const handleUploadInlineRefAudio = (file: File | null) => {
    if (!file) return;
    if (file.size > 8 * 1024 * 1024) {
      setVoError(
        lang === 'tr'
          ? 'Referans ses en fazla 8 MB olmalıdır (5-15 sn temiz kayıt önerilir).'
          : 'Reference audio must be under 8 MB (5-15s clean clip recommended).'
      );
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setRefAudioBase64(reader.result);
        setRefAudioName(file.name);
        setVoError(null);
      }
    };
    reader.readAsDataURL(file);
  };

  const buildCurrentDubOptions = (): DubSynthesisOptions => ({
    provider: dubProvider,
    model: dubModel,
    voiceName: voVoice,
    secondVoiceName: voSecondVoice,
    edgeVoiceId,
    openaiVoiceId,
    tone: voTone,
    emotion: dubEmotion,
    customStyle: dubCustomStyle.trim() || undefined,
    voxcpm2BaseUrl: voxcpm2BaseUrl.trim() || undefined,
    refAudioBase64: refAudioBase64 || undefined,
    elevenVoiceId: elevenCustomId.trim() || elevenVoiceId,
    stability: elevenStability,
    similarityBoost: elevenSimilarity,
    styleExaggeration: elevenStyle,
    useSpeakerBoost: elevenSpeakerBoost,
    cloneStrength: /^eleven_v[4-9]/.test(dubModel) ? elevenCloneStrength : undefined,
    fishReferenceId: fishReferenceId.trim() || undefined,
    voiceId: isGenericVoiceProvider(dubProvider) ? cloudVoiceId.trim() || undefined : undefined,
    language: dubLanguage || undefined,
    speed: dubSpeed,
    localPitch,
    localSeed,
  });

  const handleRefreshCatalog = async () => {
    setCatalogRefreshing(true);
    setCloudVoiceError(null);
    try {
      setRefreshedCatalog(await refreshTtsCatalog());
    } catch (err) {
      setCloudVoiceError(err instanceof Error ? err.message : 'Model listesi alınamadı.');
    } finally {
      setCatalogRefreshing(false);
    }
  };

  /**
   * Loads a provider's account voices (premade, cloned, designed, library).
   * Lists are not filtered by language: the language only affects synthesis.
   * A silent load (automatic) keeps its error out of the panel.
   */
  const handleLoadCloudVoices = async (
    provider: DubProviderId = dubProvider,
    refresh = false,
    silent = false
  ) => {
    voiceListAttemptedRef.current.add(provider);
    setVoiceListLoading((prev) => ({ ...prev, [provider]: true }));
    if (!silent) setCloudVoiceError(null);
    try {
      const voices = await listTtsVoices(provider, { refresh });
      setCloudVoices((prev) => ({ ...prev, [provider]: voices }));
      if (voices.length === 0 && !silent) {
        setCloudVoiceError(lang === 'tr' ? 'Bu hesapta ses bulunamadı.' : 'No voices found in this account.');
      }
    } catch (err) {
      if (!silent) setCloudVoiceError(err instanceof Error ? err.message : 'Sesler alınamadı.');
    } finally {
      setVoiceListLoading((prev) => ({ ...prev, [provider]: false }));
    }
  };

  /** Providers whose account voices can be listed with the key on the server. */
  const listableVoiceProviders = useMemo(
    () =>
      providerStatuses
        .filter(
          (p) =>
            p.configured &&
            p.id !== 'gemini' &&
            CLOUD_VOICE_PROVIDERS.includes(p.id) &&
            p.capabilities?.voiceList !== false
        )
        .map((p) => p.id),
    [providerStatuses]
  );

  // Load each configured provider's voices once, so speakers can pick any
  // ElevenLabs voice or clone without pressing a button first.
  useEffect(() => {
    for (const provider of listableVoiceProviders) {
      if (voiceListAttemptedRef.current.has(provider)) continue;
      void handleLoadCloudVoices(provider, false, true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listableVoiceProviders]);

  const handleReloadAllVoiceLists = () => {
    for (const provider of listableVoiceProviders) void handleLoadCloudVoices(provider, true, true);
  };

  const voicePickerGroups = useMemo(() => groupVoicesForPicker(cloudVoices, lang), [cloudVoices, lang]);
  const anyVoiceListLoading = Object.values(voiceListLoading).some(Boolean);

  const stopSpeakerPreview = () => {
    const cur = speakerPreviewRef.current;
    if (cur) {
      cur.audio.pause();
      if (cur.url.startsWith('blob:')) URL.revokeObjectURL(cur.url);
    }
    speakerPreviewRef.current = null;
    setPreviewingSpeakerId(null);
  };

  useEffect(() => () => stopSpeakerPreview(), []);

  const elevenCloneReady = Boolean(
    providerStatuses.find((p) => p.id === 'elevenlabs' && p.configured && p.capabilities?.voiceClone !== false)
  );

  /** Clones the speaker's reference sample into ElevenLabs and assigns the new voice to them. */
  const handleCloneSpeakerToEleven = async (spk: SpeakerProfile) => {
    if (!onUpdateSpeaker || !spk.cloneRefAudioBase64 || !cloudCloneConsent) return;
    setCloudCloningBusy(true);
    setCloudCloneError(null);
    try {
      const dataUrl = spk.cloneRefAudioBase64;
      const mimeType = /^data:([^;,]+)/.exec(dataUrl)?.[1] || 'audio/wav';
      const dataBase64 = dataUrl.includes(',') ? dataUrl.slice(dataUrl.indexOf(',') + 1) : dataUrl;
      const name = `${spk.name} · ClipCut`.slice(0, 60);
      const voice = await cloneTtsVoice({
        provider: 'elevenlabs',
        name,
        description: lang === 'tr' ? 'ClipCut konuşmacı klonu' : 'ClipCut speaker clone',
        files: [{ name: spk.cloneRefAudioName || `${spk.id}.wav`, mimeType, dataBase64 }],
        removeBackgroundNoise: true,
        consent: true,
      });
      onUpdateSpeaker(spk.id, { dubProvider: 'elevenlabs', dubVoiceId: voice.voiceId, dubVoiceName: voice.name });
      setCloudVoices((prev) => ({
        ...prev,
        elevenlabs: [
          { id: voice.voiceId, name: voice.name, isCustom: true, category: 'cloned' },
          ...(prev.elevenlabs ?? []).filter((v) => v.id !== voice.voiceId),
        ],
      }));
      setCloudCloneSpeakerId(null);
      setCloudCloneConsent(false);
    } catch (err) {
      setCloudCloneError(err instanceof Error ? err.message : lang === 'tr' ? 'Ses klonlanamadı.' : 'Clone failed.');
    } finally {
      setCloudCloningBusy(false);
    }
  };

  /** Speaks a line of this speaker's own text in the voice assigned to them. */
  const handlePreviewSpeakerVoice = async (spk: SpeakerProfile) => {
    const wasThis = previewingSpeakerId === spk.id;
    stopSpeakerPreview();
    if (wasThis) return;
    setSpeakerPreviewError(null);
    setPreviewingSpeakerId(spk.id);
    try {
      const own = dubSegments.find((seg) => seg.speakerId === spk.id)?.text?.trim();
      const text =
        (own && own.slice(0, 120)) ||
        (lang === 'tr' ? `Merhaba, ben ${spk.name}. Bu ses bana atandı.` : `Hi, I'm ${spk.name}. This voice is mine.`);
      const defaults = buildCurrentDubOptions();
      const resolved = resolveDubSegmentConfig({
        segment: { index: 0, startTime: 0, endTime: 2, text, speakerId: spk.id },
        speaker: spk,
        autoMultiSpeaker: false,
        defaults,
        pools: { gemini: new Map(), edge: new Map(), openai: new Map(), eleven: new Map() },
      });
      const spIdx = Math.max(0, speakers.findIndex((s) => s.id === spk.id));
      const local = localVoiceFor({
        speakerPitch: resolved.localPitch,
        speakerSeed: resolved.localSeed,
        basePitch: localPitch,
        baseSeed: localSeed,
        speakerIndex: spIdx,
        speakerCount: speakers.length,
      });
      const result = await (await loadTranscriptDubbingEngine()).synthesizeDubSegment({
        text,
        mode: 'single',
        options: { ...resolvedToSynthesisOptions(defaults, resolved), localPitch: local.pitch, localSeed: local.seed },
      });
      const url = URL.createObjectURL(result.blob);
      const audio = new Audio(url);
      speakerPreviewRef.current = { audio, url };
      audio.onended = () => {
        if (speakerPreviewRef.current?.audio === audio) stopSpeakerPreview();
      };
      await audio.play();
    } catch (err) {
      stopSpeakerPreview();
      setSpeakerPreviewError(
        err instanceof Error ? err.message : lang === 'tr' ? 'Ses önizlenemedi.' : 'Preview failed.'
      );
    }
  };

  /** The voice id the selected cloud provider will use, whichever field holds it. */
  const currentCloudVoiceId =
    dubProvider === 'elevenlabs'
      ? elevenCustomId.trim() || elevenVoiceId
      : dubProvider === 'fishaudio'
        ? fishReferenceId.trim()
        : dubProvider === 'gemini'
          ? voVoice
          : cloudVoiceId;

  const setCurrentCloudVoiceId = (id: string) => {
    if (dubProvider === 'elevenlabs') {
      setElevenCustomId('');
      setElevenVoiceId(id);
    } else if (dubProvider === 'fishaudio') {
      setFishReferenceId(id);
    } else if (dubProvider === 'gemini') {
      if (isGeminiVoiceName(id)) setVoVoice(id);
    } else {
      setCloudVoiceId(id);
    }
  };


  /** Voices loaded from provider accounts (clones first), for the speaker and segment selects. */
  const renderLoadedVoiceGroups = (compact: boolean) =>
    voicePickerGroups.map((g) => (
      <optgroup key={`lv_${g.key}`} label={g.label}>
        {g.voices.map((v) => (
          <option key={`${g.provider}:${v.id}`} value={`${g.provider}:${v.id}`}>
            {compact
              ? v.name
              : `${providerDisplayName(g.provider)} · ${v.isCustom ? '★ ' : ''}${v.name}${v.gender ? ` · ${v.gender}` : ''}${v.language ? ` · ${v.language}` : ''}`}
          </option>
        ))}
      </optgroup>
    ));

  /** Keeps a select showing a saved voice that no list above contains (e.g. an ID typed earlier). */
  const renderUnlistedVoiceOption = (key: string, savedName?: string) => {
    if (key === 'auto' || key === 'default' || key === 'voxcpm2:clone') return null;
    const idx = key.indexOf(':');
    if (idx < 0) return null;
    const prov = key.slice(0, idx) as DubProviderId;
    const vid = key.slice(idx + 1);
    const listed =
      (prov === 'edge' && EDGE_VOICE_PRESETS.some((v) => v.id === vid)) ||
      (prov === 'clipcut_local' && (isBrowserTtsModel(vid) || vid === 'supertonic-onnx')) ||
      (prov === 'gemini' && VOICES.some((v) => v.id === vid)) ||
      (prov === 'openai' && OPENAI_VOICE_PRESETS.some((v) => v.id === vid)) ||
      (prov === 'elevenlabs' && ELEVENLABS_VOICE_PRESETS.some((v) => v.id === vid)) ||
      (cloudVoices[prov] ?? []).some((v) => v.id === vid);
    if (listed) return null;
    return (
      <option value={key}>
        {providerDisplayName(prov)} · {savedName || vid || (lang === 'tr' ? 'varsayılan' : 'default')}
      </option>
    );
  };

  /** Voice choices for a single dub line. */
  const renderLineVoiceOptions = (selectedKey: string) => (
    <>
      <optgroup label="Edge TR">
        {EDGE_VOICE_PRESETS.slice(0, 4).map((v) => (
          <option key={`edge:${v.id}`} value={`edge:${v.id}`}>
            {v.tr.split(' · ')[0]}
          </option>
        ))}
      </optgroup>
      <optgroup label="Gemini">
        {VOICES.map((v) => (
          <option key={`gemini:${v.id}`} value={`gemini:${v.id}`}>
            {v.id}
          </option>
        ))}
      </optgroup>
      <optgroup label="OpenAI">
        {OPENAI_VOICE_PRESETS.slice(0, 5).map((v) => (
          <option key={`openai:${v.id}`} value={`openai:${v.id}`}>
            {v.id}
          </option>
        ))}
      </optgroup>
      <optgroup label="ElevenLabs">
        {ELEVENLABS_VOICE_PRESETS.slice(0, 5).map((v) => (
          <option key={`elevenlabs:${v.id}`} value={`elevenlabs:${v.id}`}>
            {v.tr.split(' · ')[0]}
          </option>
        ))}
      </optgroup>
      {renderLoadedVoiceGroups(true)}
      {renderUnlistedVoiceOption(selectedKey)}
    </>
  );

  const getSpeakerVoiceKey = (spk: SpeakerProfile): string => {
    if (spk.dubProvider === 'voxcpm2' && spk.cloneRefAudioBase64) return 'voxcpm2:clone';
    if (!spk.dubProvider && !spk.dubVoiceId) return 'auto';
    const prov = spk.dubProvider || 'edge';
    const vid = spk.dubVoiceId || 'tr-TR-AhmetNeural';
    return `${prov}:${vid}`;
  };

  const wrongLangSpeakers = dubTextLang
    ? speakers.filter((s) => !voiceSpeaksLang(s.dubProvider ?? 'edge', s.dubVoiceId, dubTextLang))
    : [];
  const localVoiceWrongLang = Boolean(dubTextLang && dubProvider === 'clipcut_local' && !voiceSpeaksLang(dubProvider, dubModel, dubTextLang));
  const dubLangSpec = SUPPORTED_LANGUAGES.find((l) => l.code === dubTextLang);
  const dubLangLabel = (lang === 'tr' ? dubLangSpec?.labelTr : dubLangSpec?.labelEn) ?? dubTextLang ?? '';

  const handleAssignSpeakerVoice = (speakerId: string, compositeVal: string) => {
    if (!onUpdateSpeaker) return;
    if (compositeVal === 'auto') {
      onUpdateSpeaker(speakerId, { dubProvider: undefined, dubVoiceId: undefined, dubVoiceName: undefined });
      return;
    }
    const idx = compositeVal.indexOf(':');
    if (idx < 0) return;
    const prov = compositeVal.slice(0, idx) as SpeakerProfile['dubProvider'];
    const vid = compositeVal.slice(idx + 1);
    const loaded = findLoadedVoice(cloudVoices, prov, vid);
    onUpdateSpeaker(speakerId, {
      dubProvider: prov,
      dubVoiceId: vid === 'clone' ? undefined : vid,
      dubVoiceName: loaded?.name,
    });
  };

  const handleUploadSpeakerRefWav = (speakerId: string, file: File | null) => {
    if (!file || !onUpdateSpeaker) return;
    if (file.size > 8 * 1024 * 1024) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        onUpdateSpeaker(speakerId, {
          dubProvider: 'voxcpm2',
          cloneRefAudioBase64: reader.result,
          cloneRefAudioName: file.name,
        });
      }
    };
    reader.readAsDataURL(file);
  };

  const activeSpeakerId = useMemo(
    () => resolveActiveSpeakerId(captions, currentTime),
    [captions, currentTime]
  );

  const renderSpeakerVoiceCard = (spk: SpeakerProfile) => {
    const isCloning = cloningSpeakerId === spk.id;
    const isSpeaking = activeSpeakerId === spk.id;
    const person = spk.faceId ? faceIndex?.people.find((p) => p.id === spk.faceId) : undefined;
    return (
      <div
        key={spk.id}
        data-active-speaker={isSpeaking ? 'true' : undefined}
        className={`bg-cc-surface border rounded p-2 space-y-1.5 transition-all duration-150 ${
          isSpeaking ? 'cc-speaker-tag-active' : 'border-cc-border'
        }`}
        style={
          isSpeaking
            ? ({
                borderColor: spk.color,
                backgroundColor: `${spk.color}14`,
                '--speaker-glow': spk.color,
              } as React.CSSProperties)
            : undefined
        }
      >
        <div className="flex items-center gap-1.5">
          <SpeakerAvatar
            name={spk.name}
            color={spk.color}
            thumbnail={person?.thumbnail}
            active={isSpeaking}
            size="sm"
          />
          <input
            value={spk.name}
            onChange={(e) => onRenameSpeaker(spk.id, e.target.value)}
            className="flex-1 min-w-0 bg-cc-canvas border border-cc-strong rounded px-1.5 py-0.5 text-[11px] font-medium text-cc-text focus:outline-none focus:border-[#E5A93C]"
          />
          {isSpeaking && <SpeakerEqualizer color={spk.color} />}
          {(() => {
            if (!person) return null;
            const where =
              lang === 'tr'
                ? person.position === 'left' ? 'solda' : person.position === 'right' ? 'sağda' : 'ortada'
                : person.position;
            return (
              <span
                data-testid="speaker-face-link"
                title={
                  lang === 'tr'
                    ? `Dudak hareketiyle eşleşti (güven %${Math.round((spk.faceMatchConfidence ?? 0) * 100)})`
                    : `Matched by lip movement (confidence ${Math.round((spk.faceMatchConfidence ?? 0) * 100)}%)`
                }
                className="flex items-center gap-1 text-[9px] px-1 py-0.5 rounded border border-cc-border text-cc-secondary shrink-0"
              >
                {person.thumbnail && <img src={person.thumbnail} alt="" className="w-4 h-4 rounded-sm object-cover" />}
                {person.label} · {where}
              </span>
            );
          })()}
          {spk.cloneRefAudioBase64 && (
            <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/50 border border-[#2FB37E]/50 text-emerald-700 dark:text-emerald-300 shrink-0">
              {lang === 'tr' ? 'Klon' : 'Clone'}
            </span>
          )}
        </div>

        {onUpdateSpeaker && (
          <div className="space-y-1">
            <div className="flex items-center gap-1">
            <select
              value={getSpeakerVoiceKey(spk)}
              onChange={(e) => handleAssignSpeakerVoice(spk.id, e.target.value)}
              aria-label={lang === 'tr' ? `${spk.name} için ses` : `Voice for ${spk.name}`}
              className="flex-1 min-w-0 bg-cc-canvas border border-[#282830] rounded px-1.5 py-1 text-[10px] text-cc-secondary focus:outline-none focus:border-[#E5A93C]"
            >
              <option value="auto">
                {lang === 'tr' ? 'Ses: Otomatik (Seçili Motor)' : 'Voice: Auto (Selected Engine)'}
                {spk.voiceGender
                  ? lang === 'tr'
                    ? ` · ${spk.voiceGender === 'male' ? 'Erkek' : 'Kadın'} sesi`
                    : ` · ${spk.voiceGender} voice`
                  : ''}
              </option>
              {spk.cloneRefAudioBase64 && (
                <option value="voxcpm2:clone">
                  ★ VoxCPM2 · {spk.cloneRefAudioName || (lang === 'tr' ? 'Klonlanmış Ses' : 'Cloned Voice')}
                </option>
              )}
              <optgroup label={lang === 'tr' ? 'Edge TR / Neural (Ücretsiz)' : 'Edge Neural (Free)'}>
                {EDGE_VOICE_PRESETS.map((v) => (
                  <option key={`edge:${v.id}`} value={`edge:${v.id}`}>
                    Edge · {lang === 'tr' ? v.tr : v.en}
                  </option>
                ))}
              </optgroup>
              <optgroup label={lang === 'tr' ? 'Türkçe Yerel (tarayıcıda, ücretsiz)' : 'Turkish Local (in the browser, free)'}>
                {BROWSER_TTS_MODELS.map((m) => (
                  <option key={`clipcut_local:${m.id}`} value={`clipcut_local:${m.id}`}>
                    {m.name} · {m.sizeMb} MB
                  </option>
                ))}
                <option value="clipcut_local:supertonic-onnx">
                  Supertonic ONNX · Multilingual
                </option>
              </optgroup>
              <optgroup label="Gemini TTS">
                {VOICES.map((v) => (
                  <option key={`gemini:${v.id}`} value={`gemini:${v.id}`}>
                    Gemini · {lang === 'tr' ? v.tr : v.en}
                  </option>
                ))}
              </optgroup>
              <optgroup label="OpenAI TTS">
                {OPENAI_VOICE_PRESETS.slice(0, 6).map((v) => (
                  <option key={`openai:${v.id}`} value={`openai:${v.id}`}>
                    OpenAI · {lang === 'tr' ? v.tr : v.en}
                  </option>
                ))}
              </optgroup>
              <optgroup label="ElevenLabs">
                {ELEVENLABS_VOICE_PRESETS.map((v) => (
                  <option key={`elevenlabs:${v.id}`} value={`elevenlabs:${v.id}`}>
                    ElevenLabs · {lang === 'tr' ? v.tr : v.en}
                  </option>
                ))}
              </optgroup>
              {renderLoadedVoiceGroups(false)}
              {renderUnlistedVoiceOption(getSpeakerVoiceKey(spk), spk.dubVoiceName)}
            </select>
            <button
              type="button"
              data-testid="speaker-voice-preview"
              onClick={() => handlePreviewSpeakerVoice(spk)}
              title={
                lang === 'tr'
                  ? 'Bu konuşmacının kendi cümlesini atanan sesle dinle (bulut sağlayıcıda birkaç karakter kredi harcar)'
                  : "Hear this speaker's own line in the assigned voice (uses a few characters of cloud credit)"
              }
              className={`shrink-0 px-1.5 py-1 text-[10px] rounded border ${
                previewingSpeakerId === spk.id
                  ? 'border-[#E5A93C] text-amber-600 dark:text-amber-400'
                  : 'border-cc-strong text-cc-secondary hover:text-cc-text'
              }`}
            >
              {previewingSpeakerId === spk.id ? '■' : '▶'}
            </button>
            </div>
            {(spk.dubProvider ?? dubProvider) === 'clipcut_local' && (
              <div className="grid grid-cols-2 gap-1" data-testid="speaker-local-voice">
                <label className="flex items-center gap-1 text-[10px] text-cc-muted">
                  {lang === 'tr' ? 'Yarım ton' : 'Semitones'}
                  <select
                    value={spk.dubLocalPitch === undefined ? 'auto' : String(spk.dubLocalPitch)}
                    onChange={(e) =>
                      onUpdateSpeaker(spk.id, {
                        dubLocalPitch: e.target.value === 'auto' ? undefined : Number(e.target.value),
                      })
                    }
                    title={
                      lang === 'tr'
                        ? 'Sesi kalınlaştırır (-) ya da inceltir (+); satırların süresi değişmez'
                        : 'Lowers (-) or raises (+) the voice; line lengths stay the same'
                    }
                    className="flex-1 min-w-0 bg-cc-canvas border border-[#282830] rounded px-1 py-0.5 text-[10px] text-cc-secondary focus:outline-none focus:border-[#E5A93C]"
                  >
                    <option value="auto">{lang === 'tr' ? 'Otomatik' : 'Auto'}</option>
                    {[-3, -2.5, -2, -1.5, -1, -0.5, 0, 0.5, 1, 1.5, 2, 2.5, 3].map((n) => (
                      <option key={n} value={String(n)}>
                        {n > 0 ? `+${n}` : n}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="flex items-center gap-1 text-[10px] text-cc-muted">
                  Seed
                  <input
                    type="number"
                    min={0}
                    step={1}
                    value={spk.dubLocalSeed ?? ''}
                    placeholder={lang === 'tr' ? 'oto' : 'auto'}
                    onChange={(e) =>
                      onUpdateSpeaker(spk.id, {
                        dubLocalSeed: e.target.value === '' ? undefined : Math.max(0, Math.floor(Number(e.target.value) || 0)),
                      })
                    }
                    title={
                      lang === 'tr'
                        ? 'Aynı sesi farklı bir vurguyla okutur'
                        : 'Reads the same voice with a different intonation'
                    }
                    className="w-full min-w-0 bg-cc-canvas border border-[#282830] rounded px-1 py-0.5 text-[10px] text-cc-secondary focus:outline-none focus:border-[#E5A93C]"
                  />
                </label>
              </div>
            )}
            <div className="grid grid-cols-2 gap-1">
              <select
                value={spk.dubEmotion ?? ''}
                onChange={(e) =>
                  onUpdateSpeaker(spk.id, {
                    dubEmotion: (e.target.value || undefined) as SpeakerProfile['dubEmotion'],
                  })
                }
                title={lang === 'tr' ? 'Konuşmacı varsayılan duygu/tonu' : 'Default speaker emotion/tone'}
                className="w-full bg-cc-canvas border border-[#282830] rounded px-1.5 py-0.5 text-[10px] text-cc-secondary focus:outline-none focus:border-[#E5A93C]"
              >
                <option value="">
                  {lang === 'tr' ? 'Ton: Genel' : 'Tone: Global'}
                </option>
                {DUB_EMOTIONS.map((em) => (
                  <option key={em.id} value={em.id}>
                    {lang === 'tr' ? em.tr : em.en}
                  </option>
                ))}
              </select>
              <select
                value={spk.dubTone ?? ''}
                onChange={(e) =>
                  onUpdateSpeaker(spk.id, {
                    dubTone: (e.target.value || undefined) as SpeakerProfile['dubTone'],
                  })
                }
                title={lang === 'tr' ? 'Konuşmacı ses perdesi' : 'Default speaker pitch'}
                className="w-full bg-cc-canvas border border-[#282830] rounded px-1.5 py-0.5 text-[10px] text-cc-secondary focus:outline-none focus:border-[#E5A93C]"
              >
                <option value="">
                  {lang === 'tr' ? 'Perde: Genel' : 'Pitch: Global'}
                </option>
                <option value="deep">{lang === 'tr' ? 'Pes (Derin)' : 'Deep'}</option>
                <option value="normal">{lang === 'tr' ? 'Normal' : 'Normal'}</option>
                <option value="bright">{lang === 'tr' ? 'Parlak (Tiz)' : 'Bright'}</option>
              </select>
            </div>
          </div>
        )}

        <div className="flex items-center gap-1">
          {onCloneSpeakerFromVideo && (
            <button
              type="button"
              disabled={isCloning}
              onClick={async () => {
                setCloningSpeakerId(spk.id);
                try {
                  await onCloneSpeakerFromVideo(spk.id);
                } finally {
                  setCloningSpeakerId(null);
                }
              }}
              className="flex-1 flex items-center justify-center gap-1 py-1 px-1.5 text-[10px] font-medium bg-amber-50 dark:bg-amber-950/50 hover:bg-amber-50 dark:bg-amber-950/50 border border-[#E5A93C]/40 text-[#FDE68A] rounded transition-colors disabled:opacity-50"
            >
              {isCloning ? (
                <Loader2 className="w-2.5 h-2.5 animate-spin" />
              ) : (
                <AudioWaveform className="w-2.5 h-2.5" />
              )}
              {lang === 'tr' ? 'Videodan Klonla' : 'Clone From Video'}
            </button>
          )}
          {onUpdateSpeaker && (
            <label className="inline-flex items-center gap-1 py-1 px-1.5 text-[10px] font-medium bg-cc-subtle hover:bg-cc-hover border border-cc-strong text-cc-secondary rounded cursor-pointer shrink-0">
              <Upload className="w-2.5 h-2.5 text-cc-accent-ink" />
              <span>WAV</span>
              <input
                type="file"
                accept="audio/*"
                className="hidden"
                onChange={(e) => {
                  handleUploadSpeakerRefWav(spk.id, e.target.files?.[0] ?? null);
                  e.target.value = '';
                }}
              />
            </label>
          )}
          {spk.cloneRefAudioBase64 && onUpdateSpeaker && (
            <button
              type="button"
              onClick={() =>
                onUpdateSpeaker(spk.id, {
                  cloneRefAudioBase64: undefined,
                  cloneRefAudioName: undefined,
                  dubProvider: undefined,
                })
              }
              title={lang === 'tr' ? 'Klonu Kaldır' : 'Clear Clone'}
              className="p-1 bg-rose-50 dark:bg-rose-950/50 border border-[#5C242B] text-rose-700 dark:text-rose-300 rounded shrink-0"
            >
              <X className="w-2.5 h-2.5" />
            </button>
          )}
        </div>

        {spk.cloneRefAudioBase64 && onUpdateSpeaker && elevenCloneReady && (
          cloudCloneSpeakerId === spk.id ? (
            <div className="space-y-1 rounded border border-[#E5A93C]/40 p-1.5">
              <label className="flex items-start gap-1.5 text-[10px] text-cc-secondary leading-snug">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={cloudCloneConsent}
                  onChange={(e) => setCloudCloneConsent(e.target.checked)}
                />
                <span>
                  {lang === 'tr'
                    ? `${spk.name} sesinin sahibi benim ya da sahibinden bu sesi klonlamak için açık izin aldım.`
                    : `I own ${spk.name}'s voice or have the owner's explicit permission to clone it.`}
                </span>
              </label>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={!cloudCloneConsent || cloudCloningBusy}
                  onClick={() => handleCloneSpeakerToEleven(spk)}
                  className="flex-1 py-1 px-1.5 text-[10px] font-medium rounded bg-[#E5A93C] text-[#09090B] disabled:opacity-40"
                >
                  {cloudCloningBusy
                    ? lang === 'tr'
                      ? 'Klonlanıyor…'
                      : 'Cloning…'
                    : lang === 'tr'
                      ? 'ElevenLabs klonu oluştur ve ata'
                      : 'Create ElevenLabs clone and assign'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCloudCloneSpeakerId(null);
                    setCloudCloneConsent(false);
                    setCloudCloneError(null);
                  }}
                  className="py-1 px-1.5 text-[10px] rounded border border-cc-strong text-cc-secondary"
                >
                  {lang === 'tr' ? 'Vazgeç' : 'Cancel'}
                </button>
              </div>
              {cloudCloneError && (
                <p className="text-[10px] text-red-600 dark:text-red-300">{cloudCloneError}</p>
              )}
            </div>
          ) : (
            <button
              type="button"
              onClick={() => {
                setCloudCloneSpeakerId(spk.id);
                setCloudCloneConsent(false);
                setCloudCloneError(null);
              }}
              title={
                lang === 'tr'
                  ? 'Bu konuşmacının ses örneğini ElevenLabs hesabına klon olarak ekler; klon listesinde görünür'
                  : "Adds this speaker's sample to your ElevenLabs account as a clone"
              }
              className="w-full py-1 px-1.5 text-[10px] font-medium rounded border border-[#E5A93C]/40 text-amber-600 dark:text-amber-400 hover:bg-amber-500/10"
            >
              {lang === 'tr' ? 'Bu sesi ElevenLabs\'te klonla' : 'Clone this voice in ElevenLabs'}
            </button>
          )
        )}
      </div>
    );
  };

  const tabs: Array<{
    id: InspectorTab;
    label: string;
    fullTitle: string;
    icon: React.ReactNode;
  }> = [
    {
      id: 'appearance',
      label: lang === 'tr' ? 'Temel' : 'Basic',
      fullTitle: lang === 'tr' ? 'Temel & Akıllı Kadraj' : 'Basic & Smart Framing',
      icon: <SlidersHorizontal className="w-[17px] h-[17px]" />,
    },
    {
      id: 'text',
      label: lang === 'tr' ? 'Metin' : 'Text',
      fullTitle: lang === 'tr' ? 'Metin & Canlı Altyazı' : 'Text & Live Subtitles',
      icon: <Type className="w-[17px] h-[17px]" />,
    },
    {
      id: 'voiceover',
      label: lang === 'tr' ? 'Dublaj' : 'Dubbing',
      fullTitle: lang === 'tr' ? 'AI Dublaj & Ses Klonlama' : 'AI Dubbing & Cloning',
      icon: <Mic className="w-[17px] h-[17px]" />,
    },
    {
      id: 'transitions',
      label: lang === 'tr' ? 'Geçiş' : 'Fade',
      fullTitle: lang === 'tr' ? 'Geçişler & Solmalar' : 'Transitions & Fades',
      icon: <Sparkles className="w-[17px] h-[17px]" />,
    },
    {
      id: 'edit',
      label: lang === 'tr' ? 'Kurgu' : 'Edit',
      fullTitle: lang === 'tr' ? 'Hız, Renk & LUT' : 'Speed, Color & LUT',
      icon: <Palette className="w-[17px] h-[17px]" />,
    },
    {
      id: 'audio',
      label: lang === 'tr' ? 'Ses' : 'Audio',
      fullTitle: lang === 'tr' ? 'Ses & Kanal Mikseri' : 'Audio & Track Mixer',
      icon: <Volume2 className="w-[17px] h-[17px]" />,
    },
  ];
  const activeTabMeta = tabs.find((tb) => tb.id === activeTab) ?? tabs[0];

  const updateColor = (patch: Partial<ColorGrade>) => {
    if (!selectedClip) return;
    onUpdateClip(selectedClip.id, { color: { ...selectedClip.color, ...patch } });
  };

  const allFonts = [...BUILTIN_FONTS, ...customFonts];

  const handleBrowserSpeak = () => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    if (voBrowserSpeaking) {
      window.speechSynthesis.cancel();
      setVoBrowserSpeaking(false);
      return;
    }
    const content = voText.trim() || existingTranscriptText.trim();
    if (!content) return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(content);
    utter.lang = lang === 'tr' ? 'tr-TR' : 'en-US';
    utter.pitch = voTone === 'deep' ? 0.82 : voTone === 'bright' ? 1.18 : 1.0;
    utter.onend = () => setVoBrowserSpeaking(false);
    utter.onerror = () => setVoBrowserSpeaking(false);
    setVoBrowserSpeaking(true);
    window.speechSynthesis.speak(utter);
  };

  const handleGenerateInlineVoiceover = async () => {
    const content = voText.trim() || existingTranscriptText.trim();
    if (!content) {
      setVoError(
        lang === 'tr'
          ? 'Önce dublaj yapılacak bir metin yazın veya transkriptten alın.'
          : 'Write dubbing script text or load from transcript first.'
      );
      return;
    }
    setVoGenerating(true);
    setVoError(null);
    try {
      const result = await (await loadTranscriptDubbingEngine()).synthesizeDubSegment({
        text: content,
        secondText: dubProvider === 'gemini' && voMode === 'dual' ? voSecondText.trim() : '',
        mode: dubProvider === 'gemini' ? voMode : 'single',
        speakerOneName: lang === 'tr' ? 'Sunucu' : 'Host',
        speakerTwoName: lang === 'tr' ? 'Konuk' : 'Guest',
        options: buildCurrentDubOptions(),
      });
      if (voUrl) URL.revokeObjectURL(voUrl);
      setVoBlob(result.blob);
      setVoUrl(URL.createObjectURL(result.blob));
      const ext = result.blob.type.includes('mpeg') ? 'mp3' : 'wav';
      const generatedTitle = `ClipCut_Dublaj_${dubProvider}_${new Date().toTimeString().slice(0, 5).replace(':', '')}.${ext}`;
      if (onRegisterGeneratedAudio) {
        const regAsset = await onRegisterGeneratedAudio({
          blob: result.blob,
          title: generatedTitle,
        });
        setVoAssetId(regAsset?.id ?? null);
      } else {
        setVoAssetId(null);
      }
    } catch (err: unknown) {
      setVoError(
        err instanceof Error
          ? err.message
          : lang === 'tr'
            ? 'Dublaj üretilemedi.'
            : 'Dubbing generation failed.'
      );
    } finally {
      setVoGenerating(false);
    }
  };

  const handleInsertVoiceover = async () => {
    if (!voBlob) return;
    const spoken =
      dubProvider === 'gemini' && voMode === 'dual' && voSecondText.trim()
        ? `${(voText || existingTranscriptText).trim()} ${voSecondText.trim()}`
        : (voText || existingTranscriptText).trim();
    const ext = voBlob.type.includes('mpeg') ? 'mp3' : 'wav';
    await onAddVoiceoverToTimeline({
      wavBlob: voBlob,
      title: `ClipCut_Dublaj_${dubProvider}_${new Date().toTimeString().slice(0, 5).replace(':', '')}.${ext}`,
      spokenText: spoken,
      syncCaptions: voSyncCaptions,
      existingAssetId: voAssetId ?? undefined,
    });
  };

  const displayMode: CaptionDisplayMode = captionStyle.displayMode ?? 'dual';

  return (
    <div className="flex shrink-0 min-h-0 select-none z-20">
      {/* Collapsible Inspector Drawer (328px, hidden by default until right rail icon clicked) */}
      {isOpen && (
        <aside className="w-[328px] shrink-0 bg-cc-surface border-l border-cc-border flex flex-col min-h-0">
          {/* Clean CapCut Drawer Header */}
          <div className="px-3.5 py-2.5 border-b border-cc-border flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-cc-accent-ink shrink-0">{activeTabMeta.icon}</span>
              <h2 className="text-[13px] font-semibold tracking-tight text-cc-text truncate">
                {activeTabMeta.fullTitle}
              </h2>
            </div>
            {onToggleOpen && (
              <button
                type="button"
                onClick={() => onToggleOpen(false)}
                title={lang === 'tr' ? 'Denetçiyi daralt' : 'Collapse inspector'}
                className="p-1 rounded-md text-cc-muted hover:text-cc-text hover:bg-cc-subtle transition-colors shrink-0"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            )}
          </div>

          {/* Inspector Scroll Body */}
          <div className="flex-1 overflow-y-auto p-3.5 space-y-4">
        {/* ==================== TAB 1: GÖRÜNÜM (KADRAJ, FİLTRELER, YÜZ TAKİBİ, ALTYAZI STİLİ) ==================== */}
        {activeTab === 'appearance' && (
          <div className="space-y-4">
            {/* Instant Preset Filter Selector (Always visible on default Appearance tab) */}
            {onApplyVisualFilterPreset && (
              <div className="bg-cc-surface border border-cc-border rounded-md p-3">
                <PresetFilterSelector
                  lang={lang}
                  compact
                  currentColor={
                    selectedClip && selectedClip.type !== 'audio'
                      ? selectedClip.color
                      : undefined
                  }
                  previewThumbUrl={
                    (selectedClip
                      ? assets.find((a) => a.id === selectedClip.assetId)?.thumbnailUrl
                      : undefined) ||
                    assets.find(
                      (a) => a.thumbnailUrl && (a.type === 'video' || a.type === 'image')
                    )?.thumbnailUrl
                  }
                  onSelectPreset={(presetId, strength, applyAllV1) =>
                    onApplyVisualFilterPreset(presetId, strength, applyAllV1)
                  }
                  onReset={() => onApplyVisualFilterPreset('natural', 1, false)}
                />
              </div>
            )}

            {/* Kadraj & Dikey Kırpma + MediaPipe BlazeFace Face/Speaker Tracking */}
            <div className="space-y-2.5 bg-cc-surface border border-cc-border rounded-md p-3">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-cc-text">
                  {t(lang, 'cropAndFraming')}
                </span>
                <button
                  type="button"
                  onClick={() => onUpdateCropFrame({ ...DEFAULT_CROP_FRAME })}
                  className="text-[10px] text-cc-muted hover:text-cc-text"
                >
                  {t(lang, 'reset')}
                </button>
              </div>

              <div className="grid grid-cols-5 gap-1">
                {(['16:9', '9:16', '4:5', '1:1', 'free'] as AspectRatio[]).map((ar) => (
                  <button
                    key={ar}
                    type="button"
                    onClick={() => onChangeAspectRatio(ar)}
                    className={`py-1 text-[10px] font-mono rounded border transition-colors ${
                      aspectRatio === ar
                        ? 'bg-cc-hover border-[#E5A93C] text-cc-text font-semibold'
                        : 'bg-cc-surface border-cc-border text-cc-muted hover:text-cc-text'
                    }`}
                  >
                    {ar === 'free' ? (lang === 'tr' ? 'Srb' : 'Free') : ar}
                  </button>
                ))}
              </div>

              <VerticalFramingKeyframePanel
                lang={lang}
                aspectRatio={aspectRatio}
                cropFrame={cropFrame}
                currentTime={currentTime}
                onUpdateCropFrame={onUpdateCropFrame}
                onSeek={onSeek}
              />

              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => onUpdateCropFrame({ fitMode: 'fill' })}
                  className={`py-1.5 text-[11px] font-medium rounded border transition-colors ${
                    cropFrame.fitMode === 'fill'
                      ? 'bg-cc-hover border-[#E5A93C] text-cc-text'
                      : 'bg-cc-surface border-cc-border text-cc-muted hover:text-cc-text'
                  }`}
                >
                  {t(lang, 'fitModeFill')}
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateCropFrame({ fitMode: 'fit' })}
                  className={`py-1.5 text-[11px] font-medium rounded border transition-colors ${
                    cropFrame.fitMode === 'fit'
                      ? 'bg-cc-hover border-[#E5A93C] text-cc-text'
                      : 'bg-cc-surface border-cc-border text-cc-muted hover:text-cc-text'
                  }`}
                >
                  {t(lang, 'fitModeFit')}
                </button>
              </div>

              <button
                type="button"
                onClick={onToggleCropOverlay}
                className={`w-full flex items-center justify-center gap-1.5 py-1.5 text-[11px] font-medium rounded border transition-colors ${
                  cropOverlayOpen
                    ? 'bg-[#E5A93C] border-[#E5A93C] text-[#09090B] font-semibold'
                    : 'bg-cc-subtle border-cc-border text-cc-secondary hover:bg-cc-hover'
                }`}
              >
                <Crop className="w-3.5 h-3.5" />
                {t(lang, 'toggleCropOverlay')}
              </button>

              <SliderRow
                label={lang === 'tr' ? 'Kadraj Odak X' : 'Crop Focal X'}
                value={cropFrame.focalX}
                min={-1}
                max={1}
                step={0.02}
                display={`${Math.round(cropFrame.focalX * 100)}%`}
                onChange={(v) => onUpdateCropFrame({ focalX: v })}
              />
              <SliderRow
                label={lang === 'tr' ? 'Kadraj Odak Y' : 'Crop Focal Y'}
                value={cropFrame.focalY}
                min={-1}
                max={1}
                step={0.02}
                display={`${Math.round(cropFrame.focalY * 100)}%`}
                onChange={(v) => onUpdateCropFrame({ focalY: v })}
              />
              <SliderRow
                label={lang === 'tr' ? 'Kadraj Yakınlaşma' : 'Crop Zoom'}
                value={cropFrame.zoom}
                min={0.6}
                max={2.5}
                step={0.02}
                display={`${cropFrame.zoom.toFixed(2)}×`}
                onChange={(v) => onUpdateCropFrame({ zoom: v })}
              />

              {/* Real MediaPipe BlazeFace Neural Face & Speaker Tracking */}
              <div className="pt-2.5 mt-2 border-t border-cc-border space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <ScanFace className="w-3.5 h-3.5 text-[#2FB37E]" />
                    <span className="text-[11px] font-semibold text-cc-text">
                      {lang === 'tr' ? 'Yüz & Konuşan Kamera Takibi' : 'Face & Speaker Camera Track'}
                    </span>
                  </div>
                  {cropFrame.focalTrack.length > 0 && (
                    <button
                      type="button"
                      onClick={onClearFaceTracking}
                      className="text-[10px] text-cc-muted hover:text-rose-700 dark:text-rose-300"
                    >
                      {lang === 'tr' ? 'Sıfırla' : 'Clear'}
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-3 gap-1">
                  {(
                    [
                      { id: 'off' as CameraTrackMode, tr: 'Kapalı', en: 'Off' },
                      { id: 'auto_content' as CameraTrackMode, tr: 'Otomatik', en: 'Auto' },
                      { id: 'active_speaker' as CameraTrackMode, tr: 'Konuşan', en: 'Speaker' },
                      { id: 'face' as CameraTrackMode, tr: 'Yüz', en: 'Face' },
                      { id: 'cursor' as CameraTrackMode, tr: 'Ekran/İmleç', en: 'Screen/Cursor' },
                    ]
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => onUpdateCropFrame({ trackingMode: m.id })}
                      className={`py-1 text-[10px] font-medium rounded border transition-colors ${
                        cropFrame.trackingMode === m.id
                          ? 'bg-emerald-50 dark:bg-emerald-950/50 border-[#2FB37E] text-emerald-700 dark:text-emerald-300'
                          : 'bg-cc-surface border-cc-border text-cc-muted hover:text-cc-text'
                      }`}
                    >
                      {lang === 'tr' ? m.tr : m.en}
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-3 gap-1">
                  {(
                    [
                      { id: 'cinematic' as CameraTrackSmoothing, tr: 'Sinematik', en: 'Cinematic' },
                      { id: 'balanced' as CameraTrackSmoothing, tr: 'Dengeli', en: 'Balanced' },
                      { id: 'snappy' as CameraTrackSmoothing, tr: 'Hızlı', en: 'Snappy' },
                    ]
                  ).map((sm) => (
                    <button
                      key={sm.id}
                      type="button"
                      onClick={() =>
                        onUpdateCropFrame({
                          trackingSmoothing: sm.id,
                          smoothingParams: { ...SMOOTHING_PRESET_PARAMS[sm.id] },
                        })
                      }
                      className={`py-1 text-[10px] font-medium rounded border transition-colors ${
                        cropFrame.trackingSmoothing === sm.id
                          ? 'bg-cc-hover border-[#E5A93C] text-cc-text'
                          : 'bg-cc-surface border-cc-border text-cc-muted hover:text-cc-text'
                      }`}
                    >
                      {lang === 'tr' ? sm.tr : sm.en}
                    </button>
                  ))}
                </div>

                {/* Scan Speed Mode (Auto / Fast / Accurate) */}
                {(() => {
                  const activeSpeed: FaceTrackingScanSpeed =
                    cropFrame.trackingScanSpeed ?? 'auto';
                  const speedHint =
                    activeSpeed === 'fast'
                      ? lang === 'tr'
                        ? '6 FPS — Tek kişi ve hızlı tarama için en yüksek hız.'
                        : '6 FPS — Fastest scan for single-speaker videos.'
                      : activeSpeed === 'accurate'
                      ? lang === 'tr'
                        ? '10 FPS — Çoklu konuşmacı ve sık dudak/ses senkronu.'
                        : '10 FPS — Dense lip-sync and multi-speaker detection.'
                      : lang === 'tr'
                      ? 'Akıllı — Yüz takibinde 6 FPS, konuşan takibinde 10 FPS.'
                      : 'Smart — 6 FPS for face track, 10 FPS for speaker sync.';
                  return (
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[10px] text-cc-muted">
                        <span className="font-medium">
                          {lang === 'tr' ? 'Tarama Hızı' : 'Scan Speed'}
                        </span>
                        <span className="text-[9px] text-cc-muted/80">
                          {activeSpeed === 'fast'
                            ? '6 FPS'
                            : activeSpeed === 'accurate'
                            ? '10 FPS'
                            : lang === 'tr'
                            ? 'Otomatik'
                            : 'Adaptive'}
                        </span>
                      </div>
                      <div className="grid grid-cols-3 gap-1">
                        {(
                          [
                            { id: 'auto' as FaceTrackingScanSpeed, tr: 'Otomatik', en: 'Auto' },
                            { id: 'fast' as FaceTrackingScanSpeed, tr: 'Hızlı', en: 'Fast' },
                            { id: 'accurate' as FaceTrackingScanSpeed, tr: 'Hassas', en: 'Accurate' },
                          ]
                        ).map((sp) => (
                          <button
                            key={sp.id}
                            type="button"
                            onClick={() => onUpdateCropFrame({ trackingScanSpeed: sp.id })}
                            className={`py-1 text-[10px] font-medium rounded border transition-colors ${
                              activeSpeed === sp.id
                                ? 'bg-emerald-50 dark:bg-emerald-950/50 border-[#2FB37E] text-emerald-700 dark:text-emerald-300'
                                : 'bg-cc-surface border-cc-border text-cc-muted hover:text-cc-text'
                            }`}
                          >
                            {lang === 'tr' ? sp.tr : sp.en}
                          </button>
                        ))}
                      </div>
                      <p className="text-[9px] text-cc-muted leading-snug">{speedHint}</p>
                    </div>
                  );
                })()}

                {/* User-Configurable Camera Smoothing Parameters (Live Re-Smooth) */}
                {(() => {
                  const basePreset =
                    SMOOTHING_PRESET_PARAMS[cropFrame.trackingSmoothing] ??
                    SMOOTHING_PRESET_PARAMS.balanced;
                  const sp: CameraSmoothingParams = {
                    ...basePreset,
                    ...(cropFrame.smoothingParams ?? {}),
                  };
                  const patchSmoothing = (patch: Partial<CameraSmoothingParams>) =>
                    onUpdateCropFrame({
                      smoothingParams: { ...sp, ...patch },
                    });

                  return (
                    <div className="space-y-1.5 bg-cc-surface border border-cc-border rounded p-2">
                      <div className="flex items-center justify-between text-[10px] text-cc-muted">
                        <span className="font-semibold">
                          {lang === 'tr'
                            ? 'Kamera Yumuşatma Parametreleri'
                            : 'Camera Smoothing Parameters'}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateCropFrame({
                              smoothingParams: { ...basePreset },
                            })
                          }
                          className="text-[9px] text-cc-muted hover:text-cc-text"
                        >
                          {lang === 'tr' ? 'Varsayılan' : 'Reset'}
                        </button>
                      </div>
                      <SliderRow
                        label={lang === 'tr' ? 'Yumuşatma (Alpha)' : 'Smoothing (Alpha)'}
                        value={sp.alpha}
                        min={0.05}
                        max={0.75}
                        step={0.02}
                        display={`${Math.round(sp.alpha * 100)}%`}
                        onChange={(v) => patchSmoothing({ alpha: v })}
                      />
                      <SliderRow
                        label={lang === 'tr' ? 'Tripod Kilidi / Ölü Bölge' : 'Tripod Lock / Deadband'}
                        value={sp.deadzone}
                        min={0.005}
                        max={0.12}
                        step={0.005}
                        display={`${(sp.deadzone * 100).toFixed(1)}%`}
                        onChange={(v) => patchSmoothing({ deadzone: v })}
                      />
                      <SliderRow
                        label={lang === 'tr' ? 'Maks. Pan Hızı' : 'Max Pan Speed'}
                        value={sp.maxPanSpeed}
                        min={0.12}
                        max={1.6}
                        step={0.04}
                        display={`${sp.maxPanSpeed.toFixed(2)}×`}
                        onChange={(v) => patchSmoothing({ maxPanSpeed: v })}
                      />
                      {/* Speaker Transition Decision Controls */}
                      <div className="pt-1.5 mt-1.5 border-t border-cc-border/70 space-y-1.5">
                        <div className="flex items-center justify-between gap-1 text-[10px] text-cc-muted">
                          <span className="font-semibold text-cc-text">
                            {lang === 'tr' ? 'Geçiş Karar Noktası' : 'Speaker Switch Trigger'}
                          </span>
                          <span className="text-[9px] font-mono text-emerald-600 dark:text-emerald-400">
                            {speakers.length > 0
                              ? lang === 'tr'
                                ? `${speakers.length} konuşmacı`
                                : `${speakers.length} speakers`
                              : lang === 'tr'
                                ? 'Transkript yok'
                                : 'No diarization'}
                          </span>
                        </div>
                        <div className="grid grid-cols-3 gap-1">
                          {(
                            [
                              {
                                id: 'hybrid' as SpeakerDecisionMode,
                                tr: 'Ses + Dudak',
                                en: 'Voice + Lips',
                              },
                              {
                                id: 'diarization_priority' as SpeakerDecisionMode,
                                tr: 'Konuşan Ayrımı',
                                en: 'Diarization',
                              },
                              {
                                id: 'visual_lips' as SpeakerDecisionMode,
                                tr: 'Sadece Dudak',
                                en: 'Lips Only',
                              },
                            ] as const
                          ).map((m) => {
                            const activeMode =
                              sp.speakerDecisionMode ?? basePreset.speakerDecisionMode ?? 'hybrid';
                            const active = activeMode === m.id;
                            return (
                              <button
                                key={m.id}
                                type="button"
                                onClick={() => patchSmoothing({ speakerDecisionMode: m.id })}
                                className={`px-1.5 py-1 text-[9.5px] font-medium rounded border transition-colors truncate ${
                                  active
                                    ? 'bg-emerald-500/15 border-[#2FB37E] text-emerald-700 dark:text-emerald-300'
                                    : 'bg-cc-subtle border-cc-border text-cc-muted hover:text-cc-text'
                                }`}
                              >
                                {lang === 'tr' ? m.tr : m.en}
                              </button>
                            );
                          })}
                        </div>
                        {(sp.speakerDecisionMode ?? 'hybrid') === 'diarization_priority' &&
                          speakers.length === 0 && (
                            <p className="text-[9.5px] text-amber-600 dark:text-amber-400 leading-tight">
                              {lang === 'tr'
                                ? 'Konuşan ayrımı için önce Transkript oluşturun; yoksa dudak analizine düşer.'
                                : 'Generate a Transcript with speaker diarization first; falls back to lips otherwise.'}
                            </p>
                          )}

                        <SliderRow
                          label={
                            lang === 'tr'
                              ? 'Konuşmacıda Kalma Süresi'
                              : 'Minimum Speaker Hold'
                          }
                          value={sp.speakerHoldSec}
                          min={0.5}
                          max={5.0}
                          step={0.1}
                          display={`${sp.speakerHoldSec.toFixed(1)}s`}
                          onChange={(v) => patchSmoothing({ speakerHoldSec: v })}
                        />
                        <SliderRow
                          label={
                            lang === 'tr'
                              ? 'Yeni Konuşmacıya Geçiş Bekleme'
                              : 'New Speaker Confirm Wait'
                          }
                          value={sp.switchConfirmSec ?? basePreset.switchConfirmSec ?? 0.85}
                          min={0.25}
                          max={2.5}
                          step={0.05}
                          display={`${(sp.switchConfirmSec ?? basePreset.switchConfirmSec ?? 0.85).toFixed(2)}s`}
                          onChange={(v) => patchSmoothing({ switchConfirmSec: v })}
                        />
                        <label className="flex items-start gap-2 pt-0.5 cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={sp.ignoreHeadNodding ?? basePreset.ignoreHeadNodding ?? true}
                            onChange={(e) =>
                              patchSmoothing({ ignoreHeadNodding: e.target.checked })
                            }
                            className="mt-0.5 accent-[#2FB37E] rounded"
                          />
                          <span className="text-[10px] text-cc-secondary leading-snug">
                            <span className="font-medium text-cc-text block">
                              {lang === 'tr'
                                ? 'Kafa Sallama / Mimik Yoksay'
                                : 'Ignore Head Nodding & Reactions'}
                            </span>
                            <span className="text-[9.5px] text-cc-muted">
                              {lang === 'tr'
                                ? 'Mevcut konuşmacı devam ederken kafa sallayan veya başını oynatan dinleyiciye kamera dönmez.'
                                : 'Keeps camera locked while active speaker continues; ignores nodding or head-moving listeners.'}
                            </span>
                          </span>
                        </label>
                        <label className="flex items-start gap-2 pt-0.5 cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={(sp.pathSolver ?? basePreset.pathSolver ?? 'rules') === 'l1'}
                            onChange={(e) =>
                              patchSmoothing({ pathSolver: e.target.checked ? 'l1' : 'rules' })
                            }
                            className="mt-0.5 accent-[#2FB37E] rounded"
                          />
                          <span className="text-[10px] text-cc-secondary leading-snug">
                            <span className="font-medium text-cc-text block">
                              {lang === 'tr'
                                ? 'Optimal Kamera Yolu (deneysel)'
                                : 'Optimal Camera Path (experimental)'}
                            </span>
                            <span className="text-[9.5px] text-cc-muted">
                              {lang === 'tr'
                                ? 'Kamera ya tam sabit durur, ya sabit hızla kayar, ya da yumuşakça hızlanıp yavaşlar. Tarama gerekmez, açıp kapatarak karşılaştırabilirsiniz.'
                                : 'The camera either holds still, pans at constant speed, or eases in and out. No rescan needed: toggle to compare.'}
                            </span>
                          </span>
                        </label>
                      </div>

                      <SliderRow
                        label={lang === 'tr' ? 'Yakınsa Pan / Uzaksa Cut' : 'Close Pan / Far Cut'}
                        value={sp.cutDistanceThreshold ?? basePreset.cutDistanceThreshold ?? 0.22}
                        min={0.08}
                        max={0.45}
                        step={0.02}
                        display={`${Math.round((sp.cutDistanceThreshold ?? basePreset.cutDistanceThreshold ?? 0.22) * 100)}%`}
                        onChange={(v) => patchSmoothing({ cutDistanceThreshold: v })}
                      />
                      <p className="text-[9.5px] text-cc-muted leading-tight">
                        {lang === 'tr'
                          ? 'Yüz geçişi bu mesafenin altındaysa akıcı Pan, üstündeyse keskin Cut yapılır. Karar ayarları sonrası yeniden tarama uygulayın.'
                          : 'Close shifts smoothly Pan; far shifts snap with a Cut. Re-run scan after changing speaker decision rules.'}
                      </p>
                      <SliderRow
                        label={lang === 'tr' ? '9:16 Göz Hizası' : '9:16 Headroom'}
                        value={sp.verticalHeadroom}
                        min={0.24}
                        max={0.46}
                        step={0.01}
                        display={`${Math.round(sp.verticalHeadroom * 100)}%`}
                        onChange={(v) => patchSmoothing({ verticalHeadroom: v })}
                      />
                    </div>
                  );
                })()}

                <button
                  type="button"
                  disabled={isScanningFaceTrack}
                  onClick={() =>
                    onRunFaceTracking(
                      cropFrame.trackingMode === 'off' ? 'active_speaker' : cropFrame.trackingMode
                    )
                  }
                  className="w-full flex items-center justify-center gap-1.5 py-1.5 text-[11px] font-semibold rounded border border-[#2FB37E]/60 bg-emerald-50 dark:bg-emerald-950/50 hover:bg-emerald-50 dark:bg-emerald-950/50 disabled:opacity-50 text-emerald-700 dark:text-emerald-300 transition-colors"
                >
                  {isScanningFaceTrack ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <ScanFace className="w-3.5 h-3.5" />
                  )}
                  {isScanningFaceTrack
                    ? `${Math.round(faceTrackProgress * 100)}% · ${lang === 'tr' ? 'Taranıyor...' : 'Scanning...'}`
                    : lang === 'tr'
                      ? 'Yüz & Konuşanı Tara (BlazeFace)'
                      : 'Scan Face & Speaker (BlazeFace)'}
                </button>

                {isScanningFaceTrack && (
                  <div className="space-y-1.5">
                    <div className="h-1.5 bg-cc-canvas rounded overflow-hidden">
                      <div
                        className="h-full bg-[#2FB37E] transition-all duration-150"
                        style={{ width: `${Math.max(5, Math.round(faceTrackProgress * 100))}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-[10px] font-mono text-cc-muted truncate">{faceTrackStage}</p>
                      <button
                        type="button"
                        onClick={onCancelFaceTracking}
                        className="shrink-0 flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-medium rounded border border-cc-border text-cc-secondary hover:text-cc-text hover:bg-cc-subtle transition-colors"
                      >
                        <X className="w-3 h-3" />
                        {lang === 'tr' ? 'İptal' : 'Cancel'}
                      </button>
                    </div>
                    {faceTrackTelemetry && (
                      <div className="grid grid-cols-2 gap-x-2 gap-y-1 bg-cc-canvas/70 border border-cc-border rounded px-2 py-1.5 text-[10px] font-mono tabular-nums">
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-cc-muted">{lang === 'tr' ? 'Mod' : 'Mode'}</span>
                          <span className="text-cc-text truncate">
                            {faceTrackTelemetry.decoderMode === 'gpu'
                              ? 'GPU'
                              : faceTrackTelemetry.decoderMode === 'cpu'
                                ? 'CPU'
                                : faceTrackTelemetry.decoderMode === 'unknown'
                                  ? 'Oto'
                                  : 'Seek'}
                            {' / '}
                            {faceTrackTelemetry.mlDelegate}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-cc-muted">{lang === 'tr' ? 'Hız' : 'FPS'}</span>
                          <span className="text-[#2FB37E]">
                            {faceTrackTelemetry.fps > 0
                              ? `${faceTrackTelemetry.fps.toFixed(1)} fps`
                              : '…'}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-cc-muted">{lang === 'tr' ? 'Kare' : 'Frame'}</span>
                          <span className="text-cc-text">
                            {faceTrackTelemetry.currentFrame}/{faceTrackTelemetry.totalFrames}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-cc-muted">{lang === 'tr' ? 'Kalan' : 'ETA'}</span>
                          <span className="text-cc-text">
                            {faceTrackTelemetry.etaSec != null && Number.isFinite(faceTrackTelemetry.etaSec)
                              ? `${Math.floor(faceTrackTelemetry.etaSec / 60)}:${String(Math.floor(faceTrackTelemetry.etaSec % 60)).padStart(2, '0')}`
                              : '…'}
                          </span>
                        </div>
                        <div className="col-span-2 flex items-center justify-between border-t border-cc-border/60 pt-1 text-[9px] text-cc-muted">
                          <span>{lang === 'tr' ? 'Kaynak çözücü' : 'Demuxer'}</span>
                          <span className="text-cc-secondary">
                            {faceTrackTelemetry.demuxer === 'mp4-index'
                              ? 'MP4 Index'
                              : faceTrackTelemetry.demuxer === 'mediabunny'
                                ? 'Mediabunny'
                                : 'Video Seek'}
                          </span>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {cropFrame.focalTrack.length > 0 && !isScanningFaceTrack && (
                  <div className="space-y-1 bg-cc-surface border border-cc-border rounded px-2 py-1.5 text-[10px]">
                    <div className="flex items-center justify-between text-cc-muted">
                      <span className="font-mono text-[#2FB37E]">
                        {cropFrame.focalTrack.length} {lang === 'tr' ? 'kamera noktası' : 'pts'}
                      </span>
                      <label className="flex items-center gap-1.5 cursor-pointer text-cc-secondary">
                        <input
                          type="checkbox"
                          checked={cropFrame.showTrackingOverlay}
                          onChange={(e) =>
                            onUpdateCropFrame({ showTrackingOverlay: e.target.checked })
                          }
                          className="accent-[#2FB37E]"
                        />
                        {lang === 'tr' ? 'Yüz kutusu' : 'Face box'}
                      </label>
                    </div>
                    {cropFrame.trackingEngineLabel && (
                      <p className="font-mono text-cc-muted truncate">
                        {cropFrame.trackingEngineLabel}
                      </p>
                    )}
                  </div>
                )}

                {/* Saved Manual Scene Framing Overrides */}
                {(cropFrame.manualOverrides?.length ?? 0) > 0 && (
                  <div className="space-y-1 bg-cc-surface border border-[#E5A93C]/40 rounded p-2">
                    <div className="flex items-center justify-between text-[10px]">
                      <span className="font-semibold text-[#FDE68A]">
                        {lang === 'tr'
                          ? `Manuel Sahne Kilitleri (${cropFrame.manualOverrides!.length})`
                          : `Manual Scene Locks (${cropFrame.manualOverrides!.length})`}
                      </span>
                      <button
                        type="button"
                        onClick={() => onUpdateCropFrame({ manualOverrides: [] })}
                        className="text-[9px] text-cc-muted hover:text-rose-700 dark:text-rose-300"
                      >
                        {lang === 'tr' ? 'Tümünü Sil' : 'Clear All'}
                      </button>
                    </div>
                    <div className="space-y-1 max-h-28 overflow-y-auto">
                      {cropFrame.manualOverrides!.map((ov) => (
                        <div
                          key={ov.id}
                          className="flex items-center justify-between gap-1 text-[10px] bg-cc-subtle border border-[#272730] rounded px-1.5 py-1"
                        >
                          <button
                            type="button"
                            onClick={() => onSeek?.(ov.startTime + 0.05)}
                            className="flex-1 text-left font-mono text-cc-secondary hover:text-amber-600 dark:text-amber-400 truncate"
                          >
                            {formatTimecode(ov.startTime)}–{formatTimecode(ov.endTime)} ·{' '}
                            {ov.zoom.toFixed(2)}×
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              onUpdateCropFrame({
                                manualOverrides: (cropFrame.manualOverrides ?? []).filter(
                                  (m) => m.id !== ov.id
                                ),
                              })
                            }
                            className="text-cc-muted hover:text-rose-700 dark:text-rose-300 p-0.5"
                          >
                            <Trash2 className="w-2.5 h-2.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {onRunEditQa && (
              <EditQaPanel
                lang={lang}
                report={editQaReport ?? null}
                onRunAudit={onRunEditQa}
                onFixIssue={onFixEditQaIssue}
                onFixAll={onFixAllEditQa}
                defaultExpanded={Boolean(editQaReport)}
              />
            )}

            {/* Dual Subtitle Display Mode (Original + Translation simultaneously on video) */}
            <div className="space-y-2 bg-cc-surface border border-cc-border rounded-md p-3">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-cc-text flex items-center gap-1.5">
                  <Languages className="w-3.5 h-3.5 text-cc-accent-ink" />
                  {lang === 'tr' ? 'Ekranda Altyazı Görünümü' : 'On-Screen Subtitle Mode'}
                </span>
                <input
                  type="color"
                  title={lang === 'tr' ? 'Çeviri satırı rengi' : 'Translation line color'}
                  value={captionStyle.translationColor || '#93C5FD'}
                  onChange={(e) => onUpdateCaptionStyle({ translationColor: e.target.value })}
                  className="w-7 h-5 rounded bg-cc-surface border border-cc-strong cursor-pointer"
                />
              </div>
              <div className="grid grid-cols-3 gap-1">
                {(
                  [
                    { id: 'dual' as CaptionDisplayMode, tr: 'İkili (T1+T2)', en: 'Dual (T1+T2)' },
                    { id: 'original' as CaptionDisplayMode, tr: 'Orijinal', en: 'Original' },
                    { id: 'translation' as CaptionDisplayMode, tr: 'Çeviri', en: 'Translation' },
                  ]
                ).map((mode) => (
                  <button
                    key={mode.id}
                    type="button"
                    onClick={() => onUpdateCaptionStyle({ displayMode: mode.id })}
                    className={`py-1.5 px-1 text-[10px] font-medium rounded border transition-colors ${
                      displayMode === mode.id
                        ? 'bg-cc-hover border-[#60A5FA] text-cc-text font-semibold'
                        : 'bg-cc-surface border-cc-border text-cc-muted hover:text-cc-text'
                    }`}
                  >
                    {lang === 'tr' ? mode.tr : mode.en}
                  </button>
                ))}
              </div>

              <div className="flex items-center justify-between gap-2 pt-1 text-[11px] text-cc-secondary">
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={captionStyle.showCaptions !== false}
                    onChange={(e) => onUpdateCaptionStyle({ showCaptions: e.target.checked })}
                    className="accent-[#3B82F6]"
                  />
                  {lang === 'tr' ? 'Altyazıyı Göster' : 'Show Captions'}
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={captionStyle.showSpeakerNames === true}
                    onChange={(e) => onUpdateCaptionStyle({ showSpeakerNames: e.target.checked })}
                    className="accent-[#E5A93C]"
                  />
                  {lang === 'tr' ? 'Konuşmacı Etiketi' : 'Speaker Label'}
                </label>
              </div>
            </div>

            {/* Harfiyen Scene Mode: Subtitles / Kinetic Typography (5x5) & Procedural Auras (4x5) */}
            <div className="space-y-2.5 bg-cc-surface border border-cc-border rounded-md p-3">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-cc-text flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                  {lang === 'tr' ? 'Sahne, Kinetik & Auralar' : 'Scene, Kinetic & Auras'}
                </span>
              </div>

              <div className="grid grid-cols-3 gap-1">
                {(
                  [
                    { id: 'subtitles' as SceneTextMode, tr: 'Altyazı', en: 'Subtitles' },
                    { id: 'kinetic' as SceneTextMode, tr: 'Kinetik', en: 'Kinetic' },
                    { id: 'none' as SceneTextMode, tr: 'Metin Yok', en: 'No Text' },
                  ]
                ).map((sm) => (
                  <button
                    key={sm.id}
                    type="button"
                    onClick={() => onUpdateCaptionStyle({ sceneMode: sm.id })}
                    className={`py-1.5 px-1 text-[10px] font-medium rounded border transition-colors ${
                      (captionStyle.sceneMode ?? 'subtitles') === sm.id
                        ? 'bg-cc-hover border-[#E5A93C] text-cc-text font-semibold'
                        : 'bg-cc-surface border-cc-border text-cc-muted hover:text-cc-text'
                    }`}
                  >
                    {lang === 'tr' ? sm.tr : sm.en}
                  </button>
                ))}
              </div>

              {(captionStyle.sceneMode ?? 'subtitles') === 'kinetic' && (
                <div className="space-y-2 pt-1 border-t border-cc-border">
                  <p className="text-[10px] text-cc-muted">
                    {lang === 'tr' ? 'Kinetik Tipografi Stili' : 'Kinetic Style'}
                  </p>
                  <div className="grid grid-cols-5 gap-1">
                    {(
                      [
                        { id: 'poster' as KineticStyleId, tr: 'Poster', en: 'Poster' },
                        { id: 'pulse' as KineticStyleId, tr: 'Darbe', en: 'Pulse' },
                        { id: 'mask' as KineticStyleId, tr: 'Maske', en: 'Mask' },
                        { id: 'board' as KineticStyleId, tr: 'Pano', en: 'Board' },
                        { id: 'tunnel' as KineticStyleId, tr: 'Tünel', en: 'Tunnel' },
                      ]
                    ).map((ks) => (
                      <button
                        key={ks.id}
                        type="button"
                        onClick={() => onUpdateCaptionStyle({ kineticStyle: ks.id })}
                        className={`py-1 text-[10px] font-medium rounded border transition-colors ${
                          (captionStyle.kineticStyle ?? 'poster') === ks.id
                            ? 'bg-cc-hover border-[#E5A93C] text-cc-text'
                            : 'bg-cc-surface border-cc-border text-cc-muted'
                        }`}
                      >
                        {lang === 'tr' ? ks.tr : ks.en}
                      </button>
                    ))}
                  </div>
                  <div className="grid grid-cols-5 gap-1">
                    {(
                      [
                        { id: 'obsidian' as KineticPaletteId, label: 'Obs', color: '#E5A93C' },
                        { id: 'crimson' as KineticPaletteId, label: 'Al', color: '#EF4444' },
                        { id: 'cobalt' as KineticPaletteId, label: 'Kob', color: '#38BDF8' },
                        { id: 'emerald' as KineticPaletteId, label: 'Züm', color: '#34D399' },
                        { id: 'paper' as KineticPaletteId, label: 'Kağıt', color: '#F5F0E6' },
                      ]
                    ).map((kp) => (
                      <button
                        key={kp.id}
                        type="button"
                        onClick={() => onUpdateCaptionStyle({ kineticPalette: kp.id })}
                        className={`py-1 px-1 flex items-center justify-center gap-1 text-[10px] rounded border transition-colors ${
                          (captionStyle.kineticPalette ?? 'obsidian') === kp.id
                            ? 'bg-cc-hover border-[#E5A93C] text-cc-text'
                            : 'bg-cc-surface border-cc-border text-cc-muted'
                        }`}
                      >
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ backgroundColor: kp.color }}
                        />
                        {kp.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="space-y-1.5 pt-1 border-t border-cc-border">
                <p className="text-[10px] text-cc-muted">
                  {lang === 'tr' ? 'Arka Plan / Ses Tepkili Aura' : 'Background / Audio Aura'}
                </p>
                <div className="grid grid-cols-3 gap-1">
                  {(
                    [
                      { id: 'video' as SceneBgMode, tr: 'Video', en: 'Video' },
                      { id: 'video_blur' as SceneBgMode, tr: 'Bulanık', en: 'Blur' },
                      { id: 'aura' as SceneBgMode, tr: 'Aura', en: 'Aura' },
                      { id: 'halo' as SceneBgMode, tr: 'Halo', en: 'Halo' },
                      { id: 'horizon' as SceneBgMode, tr: 'Ufuk', en: 'Horizon' },
                      { id: 'ridges' as SceneBgMode, tr: 'Sırtlar', en: 'Ridges' },
                    ]
                  ).map((bg) => (
                    <button
                      key={bg.id}
                      type="button"
                      onClick={() => onUpdateCaptionStyle({ bgMode: bg.id })}
                      className={`py-1 text-[10px] font-medium rounded border transition-colors ${
                        (captionStyle.bgMode ?? 'video') === bg.id
                          ? 'bg-cc-hover border-[#60A5FA] text-cc-text'
                          : 'bg-cc-surface border-cc-border text-cc-muted'
                      }`}
                    >
                      {lang === 'tr' ? bg.tr : bg.en}
                    </button>
                  ))}
                </div>

                {['aura', 'halo', 'horizon', 'ridges'].includes(captionStyle.bgMode ?? 'video') && (
                  <div className="grid grid-cols-5 gap-1 pt-1">
                    {(
                      [
                        { id: 'gece' as AuraPaletteId, label: 'Gece', color: '#3B82F6' },
                        { id: 'amber' as AuraPaletteId, label: 'Amber', color: '#E5A93C' },
                        { id: 'zumrut' as AuraPaletteId, label: 'Züm', color: '#10B981' },
                        { id: 'gul' as AuraPaletteId, label: 'Gül', color: '#F43F5E' },
                        { id: 'buz' as AuraPaletteId, label: 'Buz', color: '#06B6D4' },
                      ]
                    ).map((ap) => (
                      <button
                        key={ap.id}
                        type="button"
                        onClick={() => onUpdateCaptionStyle({ auraPalette: ap.id })}
                        className={`py-1 px-1 flex items-center justify-center gap-1 text-[10px] rounded border transition-colors ${
                          (captionStyle.auraPalette ?? 'gece') === ap.id
                            ? 'bg-cc-hover border-[#60A5FA] text-cc-text'
                            : 'bg-cc-surface border-cc-border text-cc-muted'
                        }`}
                      >
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ backgroundColor: ap.color }}
                        />
                        {ap.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Harfiyen Altyazı Temaları */}
            <div className="space-y-2">
              <p className="text-[11px] font-medium text-cc-secondary flex items-center gap-1.5">
                <SlidersHorizontal className="w-3 h-3 text-amber-600 dark:text-amber-400" />
                {lang === 'tr' ? 'Altyazı Temaları' : 'Caption Themes'}
              </p>
              <CaptionThemePicker
                lang={lang}
                activeId={captionStyle.presetId}
                onApply={onUpdateCaptionStyle}
              />

              {/* Caption style v2: layout, emphasis, style files */}
              <div className="space-y-1.5 pt-1">
                {(
                  [
                    {
                      id: 'semantic',
                      on: captionStyle.effects?.layout?.lineBreak === 'semantic',
                      tr: 'Cümleye göre satır böl',
                      en: 'Break lines by phrase',
                      toggle: (on: boolean) =>
                        onUpdateCaptionStyle({
                          effects: sanitizeCaptionEffects({
                            ...captionStyle.effects,
                            layout: on ? { lineBreak: 'semantic', maxLines: 2 } : undefined,
                          }),
                        }),
                    },
                    {
                      id: 'emphasis',
                      on: !!captionStyle.effects?.emphasis?.enabled,
                      tr: 'Anahtar kelimeyi vurgula',
                      en: 'Highlight keywords',
                      toggle: (on: boolean) =>
                        onUpdateCaptionStyle({
                          effects: sanitizeCaptionEffects({
                            ...captionStyle.effects,
                            emphasis: on
                              ? { enabled: true, scale: 1.1, emoji: false, maxPerLine: 1 }
                              : undefined,
                          }),
                        }),
                    },
                    {
                      id: 'emoji',
                      on: !!captionStyle.effects?.emphasis?.emoji,
                      tr: 'Vurguya emoji ekle',
                      en: 'Add emoji to keywords',
                      toggle: (on: boolean) =>
                        onUpdateCaptionStyle({
                          effects: sanitizeCaptionEffects({
                            ...captionStyle.effects,
                            emphasis: {
                              ...(captionStyle.effects?.emphasis ?? { scale: 1.1, maxPerLine: 1 }),
                              enabled: on || !!captionStyle.effects?.emphasis?.enabled,
                              emoji: on,
                            },
                          }),
                        }),
                    },
                  ] as const
                ).map((opt) => (
                  <label
                    key={opt.id}
                    className="flex items-center justify-between gap-2 text-[11px] text-cc-secondary cursor-pointer"
                  >
                    <span>{lang === 'tr' ? opt.tr : opt.en}</span>
                    <input
                      type="checkbox"
                      checked={opt.on}
                      onChange={(e) => opt.toggle(e.target.checked)}
                      className="accent-[#E5A93C]"
                    />
                  </label>
                ))}

                {/* Viral Keyword Highlight Color & Quick Actions */}
                <div className="pt-1.5 mt-1 border-t border-cc-border/70 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] text-cc-muted">
                      {lang === 'tr' ? 'Vurgu Rengi' : 'Keyword Color'}
                    </span>
                    <div className="flex items-center gap-1">
                      {VIRAL_HIGHLIGHT_SWATCHES.map((sw) => {
                        const isPicked =
                          captionStyle.effects?.emphasis?.color?.toLowerCase() === sw.hex.toLowerCase();
                        return (
                          <button
                            key={sw.id}
                            type="button"
                            title={lang === 'tr' ? sw.labelTr : sw.labelEn}
                            onClick={() =>
                              onUpdateCaptionStyle({
                                effects: sanitizeCaptionEffects({
                                  ...captionStyle.effects,
                                  emphasis: {
                                    ...(captionStyle.effects?.emphasis ?? { scale: 1.12, emoji: false, maxPerLine: 1 }),
                                    enabled: true,
                                    color: sw.hex,
                                  },
                                }),
                              })
                            }
                            className={`w-4 h-4 rounded-full transition-transform hover:scale-110 ${
                              isPicked ? 'ring-2 ring-offset-1 ring-offset-cc-surface ring-white' : ''
                            }`}
                            style={{ backgroundColor: sw.hex }}
                          />
                        );
                      })}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-1.5">
                    {onAutoHighlightKeywords && (
                      <button
                        type="button"
                        disabled={captionsCount === 0}
                        onClick={onAutoHighlightKeywords}
                        className="flex items-center justify-center gap-1 px-2 py-1 rounded border border-[#E5A93C]/50 bg-[#E5A93C]/10 text-[10px] font-medium text-[#E5A93C] hover:bg-[#E5A93C]/18 disabled:opacity-40 transition-colors"
                      >
                        <Sparkles className="w-3 h-3" />
                        {lang === 'tr' ? 'Oto Vurgula' : 'Auto Highlight'}
                      </button>
                    )}
                    {onOpenStageCaptionEditor ? (
                      <button
                        type="button"
                        disabled={captionsCount === 0}
                        onClick={onOpenStageCaptionEditor}
                        className="flex items-center justify-center gap-1 px-2 py-1 rounded border border-cc-border bg-cc-surface text-[10px] font-medium text-cc-secondary hover:text-cc-text hover:border-[#3A3A46] disabled:opacity-40 transition-colors"
                      >
                        {lang === 'tr' ? 'Sahnede Düzenle' : 'Edit on Video'}
                      </button>
                    ) : null}
                  </div>

                  {onClearManualHighlights && captionsCount > 0 && (
                    <button
                      type="button"
                      onClick={onClearManualHighlights}
                      className="w-full text-[10px] text-cc-muted hover:text-cc-text text-right transition-colors"
                    >
                      {lang === 'tr' ? 'Kelime vurgularını temizle' : 'Reset word highlights'}
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-1.5 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      const json = serializeCaptionStyle(captionStyle, captionStyle.presetId);
                      void saveBlobToDisk(
                        new Blob([json], { type: 'application/json' }),
                        `${captionStyle.presetId || 'caption-style'}.clipcut-style.json`,
                        'application/json'
                      );
                    }}
                    className="flex items-center justify-center gap-1 px-2 py-1 rounded border border-cc-border bg-cc-surface text-[10px] text-cc-secondary hover:border-[#3A3A46]"
                  >
                    <Download className="w-3 h-3" />
                    {lang === 'tr' ? 'Stili kaydet' : 'Save style'}
                  </button>
                  <button
                    type="button"
                    onClick={() => styleFileInputRef.current?.click()}
                    className="flex items-center justify-center gap-1 px-2 py-1 rounded border border-cc-border bg-cc-surface text-[10px] text-cc-secondary hover:border-[#3A3A46]"
                  >
                    <Upload className="w-3 h-3" />
                    {lang === 'tr' ? 'Stil yükle' : 'Load style'}
                  </button>
                  <input
                    ref={styleFileInputRef}
                    type="file"
                    accept=".json,application/json"
                    className="hidden"
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      e.target.value = '';
                      if (!f) return;
                      if (f.size > 256 * 1024) {
                        setStyleFileError(lang === 'tr' ? 'Dosya çok büyük.' : 'File is too large.');
                        return;
                      }
                      const res = parseCaptionStyle(await f.text());
                      if (res.ok) {
                        setStyleFileError(null);
                        onUpdateCaptionStyle(res.patch);
                      } else {
                        setStyleFileError(
                          res.error === 'newer_version'
                            ? lang === 'tr'
                              ? 'Bu stil daha yeni bir sürümle kaydedilmiş.'
                              : 'This style was saved by a newer version.'
                            : lang === 'tr'
                              ? 'Bu dosya bir altyazı stili değil.'
                              : 'This file is not a caption style.'
                        );
                      }
                    }}
                  />
                </div>
                {styleFileError && (
                  <p className="text-[10px] text-red-500">{styleFileError}</p>
                )}
              </div>
            </div>

            {/* Typography, Animation, Colors, Stroke & Box */}
            <div className="space-y-3 pt-2 border-t border-cc-border">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium text-cc-secondary">
                  {t(lang, 'fontFamily')}
                </span>
                <button
                  type="button"
                  onClick={() => fontInputRef.current?.click()}
                  className="flex items-center gap-1 text-[11px] text-amber-600 dark:text-amber-400 hover:text-[#F5C15C]"
                >
                  <Upload className="w-3 h-3" />
                  {t(lang, 'uploadFont')}
                </button>
                <input
                  ref={fontInputRef}
                  type="file"
                  accept=".ttf,.otf,.woff,.woff2"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) {
                      onUploadCustomFont(f);
                      e.target.value = '';
                    }
                  }}
                />
              </div>
              <select
                value={captionStyle.fontFamily}
                onChange={(e) => onUpdateCaptionStyle({ fontFamily: e.target.value })}
                className="w-full bg-cc-surface border border-cc-border rounded px-2.5 py-1.5 text-xs text-cc-text focus:outline-none focus:border-[#3B82F6]"
              >
                {allFonts.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </select>

              <div className="grid grid-cols-2 gap-2">
                <div className="grid grid-cols-3 gap-0.5 bg-cc-surface border border-cc-border rounded p-0.5">
                  {(
                    [
                      { id: 'none', label: 'Aa' },
                      { id: 'uppercase', label: 'AA' },
                      { id: 'lowercase', label: 'aa' },
                    ] as const
                  ).map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => onUpdateCaptionStyle({ textTransform: c.id })}
                      className={`py-1 text-[10px] font-mono rounded ${
                        captionStyle.textTransform === c.id
                          ? 'bg-cc-hover text-cc-text font-semibold'
                          : 'text-cc-muted'
                      }`}
                    >
                      {c.label}
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-3 gap-0.5 bg-cc-surface border border-cc-border rounded p-0.5">
                  {(
                    [
                      { id: 'left', tr: 'Sol', en: 'L' },
                      { id: 'center', tr: 'Ort', en: 'C' },
                      { id: 'right', tr: 'Sağ', en: 'R' },
                    ] as const
                  ).map((al) => (
                    <button
                      key={al.id}
                      type="button"
                      onClick={() => onUpdateCaptionStyle({ textAlign: al.id })}
                      className={`py-1 text-[10px] rounded ${
                        captionStyle.textAlign === al.id
                          ? 'bg-cc-hover text-cc-text font-semibold'
                          : 'text-cc-muted'
                      }`}
                    >
                      {lang === 'tr' ? al.tr : al.en}
                    </button>
                  ))}
                </div>
              </div>

              <SliderRow
                label={t(lang, 'fontSize')}
                value={captionStyle.fontSize}
                min={26}
                max={160}
                display={`${captionStyle.fontSize}px`}
                onChange={(v) => onUpdateCaptionStyle({ fontSize: v })}
              />
              <SliderRow
                label={t(lang, 'fontWeight')}
                value={captionStyle.fontWeight}
                min={400}
                max={900}
                step={50}
                onChange={(v) => onUpdateCaptionStyle({ fontWeight: v })}
              />
              <div className="space-y-2 p-2 rounded-lg bg-cc-subtle/50 border border-cc-border">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-cc-secondary">
                    {lang === 'tr' ? 'Altyazı Konumu' : 'Caption Position'}
                  </span>
                  <button
                    type="button"
                    onClick={() => onUpdateCaptionStyle({ positionX: 50, positionY: 80 })}
                    className="text-[10px] font-medium text-cc-accent-ink hover:underline"
                  >
                    {lang === 'tr' ? 'Ortala' : 'Center'}
                  </button>
                </div>
                <div className="grid grid-cols-3 gap-1">
                  {(
                    [
                      { id: 'top', tr: 'Üst', en: 'Top', y: 16 },
                      { id: 'mid', tr: 'Orta', en: 'Middle', y: 50 },
                      { id: 'bot', tr: 'Alt', en: 'Bottom', y: 82 },
                    ] as const
                  ).map((pos) => {
                    const active = Math.abs(captionStyle.positionY - pos.y) <= 4;
                    return (
                      <button
                        key={pos.id}
                        type="button"
                        onClick={() => onUpdateCaptionStyle({ positionY: pos.y })}
                        className={`py-1 text-[10px] font-medium rounded border transition-colors ${
                          active
                            ? 'bg-cc-hover border-[#E5A93C] text-cc-text'
                            : 'bg-cc-surface border-cc-border text-cc-muted hover:text-cc-text'
                        }`}
                      >
                        {lang === 'tr' ? pos.tr : pos.en}
                      </button>
                    );
                  })}
                </div>
                <SliderRow
                  label={t(lang, 'verticalPos')}
                  value={Math.round(captionStyle.positionY)}
                  min={5}
                  max={95}
                  display={`${Math.round(captionStyle.positionY)}%`}
                  onChange={(v) => onUpdateCaptionStyle({ positionY: v })}
                />
                <SliderRow
                  label={t(lang, 'horizontalPos')}
                  value={Math.round(captionStyle.positionX ?? 50)}
                  min={5}
                  max={95}
                  display={`${Math.round(captionStyle.positionX ?? 50)}%`}
                  onChange={(v) => onUpdateCaptionStyle({ positionX: v })}
                />
              </div>
              <SliderRow
                label={t(lang, 'wordsPerLine')}
                value={captionStyle.wordsPerLine}
                min={1}
                max={8}
                onChange={(v) => onUpdateCaptionStyle({ wordsPerLine: v })}
              />

              {/* Face-Safe & Platform UI Safe-Zone Caption Placement */}
              {(() => {
                const isVertical = aspectRatio === '9:16' || aspectRatio === '4:5';
                const faceSafeActive =
                  captionStyle.faceSafePlacement !== undefined
                    ? captionStyle.faceSafePlacement
                    : isVertical;
                const activePlatform: SafeZonePlatform = captionStyle.safeZonePlatform ?? 'all';
                return (
                  <div className="space-y-1.5 pt-2 border-t border-cc-border">
                    <label className="flex items-start justify-between gap-2 cursor-pointer">
                      <div className="space-y-0.5 min-w-0">
                        <span className="text-[11px] font-medium text-cc-text block">
                          {lang === 'tr'
                            ? 'Yüzden ve UI Butonlarından Kaçın'
                            : 'Face-Safe & UI-Safe Placement'}
                        </span>
                        <span className="text-[10px] text-cc-muted block leading-snug">
                          {lang === 'tr'
                            ? isVertical
                              ? '9:16 dikey videolarda varsayılan açık — yüzün ve platform butonlarının üstüne binmez.'
                              : 'Altyazıyı yüzün altına/üstüne ve güvenli alana otomatik yerleştirir.'
                            : isVertical
                              ? 'Default on for 9:16 vertical — avoids faces and Reels/TikTok/Shorts buttons.'
                              : 'Auto-places captions clear of faces and platform overlays.'}
                        </span>
                      </div>
                      <input
                        type="checkbox"
                        checked={faceSafeActive}
                        onChange={(e) =>
                          onUpdateCaptionStyle({ faceSafePlacement: e.target.checked })
                        }
                        className="accent-cc-accent mt-0.5 shrink-0"
                      />
                    </label>
                    {faceSafeActive && (
                      <div className="grid grid-cols-4 gap-1">
                        {(
                          [
                            { id: 'all' as SafeZonePlatform, tr: 'Tümü', en: 'All' },
                            { id: 'instagram' as SafeZonePlatform, tr: 'Reels', en: 'Reels' },
                            { id: 'tiktok' as SafeZonePlatform, tr: 'TikTok', en: 'TikTok' },
                            { id: 'shorts' as SafeZonePlatform, tr: 'Shorts', en: 'Shorts' },
                          ]
                        ).map((p) => (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => onUpdateCaptionStyle({ safeZonePlatform: p.id })}
                            className={`py-1 text-[10px] font-medium rounded border transition-colors ${
                              activePlatform === p.id
                                ? 'bg-cc-hover border-[#E5A93C] text-cc-text'
                                : 'bg-cc-surface border-cc-border text-cc-muted hover:text-cc-text'
                            }`}
                          >
                            {lang === 'tr' ? p.tr : p.en}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })()}

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-cc-secondary">
                    {lang === 'tr' ? 'Kinetik Altyazı Animasyonu' : 'Kinetic Caption Animation'}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateCaptionStyle({
                        showCaptions: true,
                        animation: 'pop',
                        fontWeight: 900,
                        wordsPerLine: 3,
                        textColor: '#FFFFFF',
                        activeColor: '#FACC15',
                        strokeColor: '#000000',
                        strokeWidth: 4,
                        bgEnabled: false,
                      })
                    }
                    className="px-2 py-0.5 text-[10px] font-semibold rounded border border-cc-accent-border bg-cc-accent-soft text-cc-accent-ink hover:opacity-90 transition-opacity"
                  >
                    {lang === 'tr' ? 'CapCut Dinamik' : 'CapCut Dynamic'}
                  </button>
                </div>
                <div className="grid grid-cols-3 gap-1">
                  {(
                    [
                      { id: 'karaoke', label: 'Karaoke' },
                      { id: 'box', label: 'Box' },
                      { id: 'pop', label: 'Pop' },
                      { id: 'underline', label: 'Line' },
                      { id: 'typewriter', label: 'Type' },
                      { id: 'fade', label: 'Fade' },
                    ] as Array<{ id: CaptionAnimation; label: string }>
                  ).map((anim) => (
                    <button
                      key={anim.id}
                      type="button"
                      onClick={() => onUpdateCaptionStyle({ animation: anim.id })}
                      className={`py-1.5 text-[10px] font-medium rounded border transition-colors ${
                        captionStyle.animation === anim.id
                          ? 'bg-cc-hover border-[#E5A93C] text-cc-text'
                          : 'bg-cc-surface border-cc-border text-cc-muted'
                      }`}
                    >
                      {anim.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <label className="space-y-1 text-[10px] text-cc-muted">
                  <span className="block truncate">{t(lang, 'textColor')}</span>
                  <input
                    type="color"
                    value={captionStyle.textColor}
                    onChange={(e) => onUpdateCaptionStyle({ textColor: e.target.value })}
                    className="w-full h-7 rounded bg-cc-surface border border-cc-border cursor-pointer"
                  />
                </label>
                <label className="space-y-1 text-[10px] text-cc-muted">
                  <span className="block truncate">{t(lang, 'activeColor')}</span>
                  <input
                    type="color"
                    value={captionStyle.activeColor}
                    onChange={(e) => onUpdateCaptionStyle({ activeColor: e.target.value })}
                    className="w-full h-7 rounded bg-cc-surface border border-cc-border cursor-pointer"
                  />
                </label>
                <label className="space-y-1 text-[10px] text-cc-muted">
                  <span className="block truncate">{lang === 'tr' ? 'Kenarlık' : 'Stroke'}</span>
                  <input
                    type="color"
                    value={captionStyle.strokeColor}
                    onChange={(e) => onUpdateCaptionStyle({ strokeColor: e.target.value })}
                    className="w-full h-7 rounded bg-cc-surface border border-cc-border cursor-pointer"
                  />
                </label>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] text-cc-muted">
                  {lang === 'tr' ? 'Hızlı Aktif Vurgu' : 'Quick Active Highlight'}
                </span>
                <div className="flex items-center gap-1.5">
                  {[
                    { hex: '#FACC15', label: 'Neon Sarı' },
                    { hex: '#00E5D4', label: 'Turkuaz' },
                    { hex: '#4ADE80', label: 'Elektrik Yeşil' },
                    { hex: '#F43F5E', label: 'Canlı Pembe' },
                    { hex: '#FB923C', label: 'Turuncu' },
                    { hex: '#FFFFFF', label: 'Beyaz' },
                  ].map((sw) => (
                    <button
                      key={sw.hex}
                      type="button"
                      title={sw.label}
                      onClick={() => onUpdateCaptionStyle({ activeColor: sw.hex })}
                      style={{ backgroundColor: sw.hex }}
                      className={`w-4 h-4 rounded-full border transition-transform hover:scale-110 ${
                        captionStyle.activeColor.toLowerCase() === sw.hex.toLowerCase()
                          ? 'border-cc-text ring-1 ring-cc-accent scale-110'
                          : 'border-cc-border'
                      }`}
                    />
                  ))}
                </div>
              </div>

              <SliderRow
                label={t(lang, 'captionStroke')}
                value={captionStyle.strokeWidth}
                min={0}
                max={12}
                step={0.5}
                display={`${captionStyle.strokeWidth}px`}
                onChange={(v) => onUpdateCaptionStyle({ strokeWidth: v })}
              />

              <label className="flex items-center justify-between text-xs text-cc-secondary cursor-pointer">
                <span>{t(lang, 'captionBgBox')}</span>
                <input
                  type="checkbox"
                  checked={captionStyle.bgEnabled}
                  onChange={(e) =>
                    onUpdateCaptionStyle({
                      bgEnabled: e.target.checked,
                      bgOpacity:
                        e.target.checked && captionStyle.bgOpacity === 0 ? 0.72 : captionStyle.bgOpacity,
                    })
                  }
                  className="accent-[#E5A93C]"
                />
              </label>

              {captionStyle.bgEnabled && (
                <div className="space-y-2 pl-1">
                  <SliderRow
                    label={t(lang, 'captionBgOpacity')}
                    value={captionStyle.bgOpacity}
                    min={0}
                    max={1}
                    step={0.05}
                    display={`${Math.round(captionStyle.bgOpacity * 100)}%`}
                    onChange={(v) => onUpdateCaptionStyle({ bgOpacity: v })}
                  />
                  <SliderRow
                    label={t(lang, 'captionBgRadius')}
                    value={captionStyle.bgRadius}
                    min={0}
                    max={24}
                    step={1}
                    display={`${captionStyle.bgRadius}px`}
                    onChange={(v) => onUpdateCaptionStyle({ bgRadius: v })}
                  />
                </div>
              )}

              <label className="flex items-center justify-between text-xs text-cc-secondary cursor-pointer">
                <span>{t(lang, 'captionShadow')}</span>
                <input
                  type="checkbox"
                  checked={captionStyle.shadowEnabled}
                  onChange={(e) => onUpdateCaptionStyle({ shadowEnabled: e.target.checked })}
                  className="accent-[#E5A93C]"
                />
              </label>
            </div>

            {onApplyBrandKit && (
              <BrandKitPanel
                lang={lang}
                captionStyle={captionStyle}
                logoOverlay={logoOverlay}
                customFonts={customFonts}
                onApplyBrandKit={onApplyBrandKit}
              />
            )}

            {/* Harfiyen Logo / Watermark Overlay */}
            <div className="bg-cc-surface border border-cc-border rounded-md p-3 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-cc-text flex items-center gap-1.5">
                  <FileImage className="w-3.5 h-3.5 text-[#2FB37E]" />
                  {lang === 'tr' ? 'Logo Yerleşimi' : 'Logo Overlay'}
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => logoInputRef.current?.click()}
                    className="text-[10px] font-medium text-cc-accent-ink hover:underline flex items-center gap-1"
                  >
                    <Upload className="w-3 h-3" />
                    {lang === 'tr' ? 'Logo Yükle' : 'Upload'}
                  </button>
                  {logoOverlay?.dataUrl && (
                    <button
                      type="button"
                      onClick={onClearLogo}
                      className="text-[10px] text-cc-muted hover:text-rose-700 dark:text-rose-300"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  )}
                </div>
                <input
                  ref={logoInputRef}
                  type="file"
                  accept="image/png,image/svg+xml,image/webp,image/jpeg"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) {
                      onUploadLogo(f);
                      e.target.value = '';
                    }
                  }}
                />
              </div>

              {logoOverlay?.dataUrl ? (
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <img
                        src={logoOverlay.dataUrl}
                        alt="logo"
                        className="w-7 h-7 object-contain rounded bg-cc-surface border border-cc-border p-0.5 shrink-0"
                      />
                      <span className="text-[11px] text-cc-secondary truncate">
                        {logoOverlay.name || (lang === 'tr' ? 'Logo' : 'Logo')}
                      </span>
                    </div>
                    <input
                      type="checkbox"
                      checked={logoOverlay.enabled}
                      onChange={(e) => onUpdateLogoOverlay({ enabled: e.target.checked })}
                      className="accent-[#2FB37E]"
                    />
                  </div>
                  <div className="grid grid-cols-4 gap-1">
                    {(
                      [
                        { id: 'top-left' as LogoCorner, tr: 'Üst Sol', en: 'TL' },
                        { id: 'top-right' as LogoCorner, tr: 'Üst Sağ', en: 'TR' },
                        { id: 'bottom-left' as LogoCorner, tr: 'Alt Sol', en: 'BL' },
                        { id: 'bottom-right' as LogoCorner, tr: 'Alt Sağ', en: 'BR' },
                      ]
                    ).map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => onUpdateLogoOverlay({ position: c.id })}
                        className={`py-1 text-[10px] rounded border transition-colors ${
                          logoOverlay.position === c.id
                            ? 'bg-cc-hover border-[#2FB37E] text-cc-text'
                            : 'bg-cc-surface border-cc-border text-cc-muted'
                        }`}
                      >
                        {lang === 'tr' ? c.tr : c.en}
                      </button>
                    ))}
                  </div>
                  <SliderRow
                    label={lang === 'tr' ? 'Logo Boyutu' : 'Logo Size'}
                    value={Math.round(logoOverlay.scale * 100)}
                    min={6}
                    max={35}
                    display={`${Math.round(logoOverlay.scale * 100)}%`}
                    onChange={(v) => onUpdateLogoOverlay({ scale: v / 100 })}
                  />
                  <SliderRow
                    label={lang === 'tr' ? 'Opaklık' : 'Opacity'}
                    value={Math.round(logoOverlay.opacity * 100)}
                    min={15}
                    max={100}
                    display={`${Math.round(logoOverlay.opacity * 100)}%`}
                    onChange={(v) => onUpdateLogoOverlay({ opacity: v / 100 })}
                  />
                </div>
              ) : (
                <p className="text-[10px] text-cc-muted">
                  {lang === 'tr'
                    ? 'PNG, SVG veya WebP logo yükleyip videonun köşesine sabitleyin.'
                    : 'Upload PNG, SVG or WebP logo to pin to any corner.'}
                </p>
              )}
            </div>
          </div>
        )}

        {/* ==================== TAB 2: METİN (ZAMANLAMA, ÇEVİRİ, JUMP CUT, SANSÜR) ==================== */}
        {activeTab === 'text' && (
          <div className="space-y-4">
            {/* Harfiyen Subtitle Translation (Simultaneous T2 Channel) */}
            <div className="bg-cc-surface border border-cc-border rounded-md p-3 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-cc-text flex items-center gap-1.5">
                  <Languages className="w-3.5 h-3.5 text-cc-accent-ink" />
                  {lang === 'tr' ? 'Çeviri (Eşzamanlı T2 Kanalı)' : 'Translation (Simultaneous T2)'}
                </span>
                <span className="text-[10px] font-mono text-cc-muted">
                  {(transcriptionLang === 'auto' ? 'OTO' : transcriptionLang.toUpperCase())} →{' '}
                  {targetTranslationLang.toUpperCase()}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <span className="text-[10px] text-cc-muted">
                    {lang === 'tr' ? 'Hedef Dil' : 'Target Lang'}
                  </span>
                  <select
                    value={targetTranslationLang}
                    onChange={(e) =>
                      onChangeTargetTranslationLang(e.target.value as TargetLangCode)
                    }
                    className="w-full bg-cc-surface border border-cc-strong rounded px-2 py-1.5 text-[11px] text-cc-text focus:outline-none focus:border-[#3B82F6]"
                  >
                    {SUPPORTED_LANGUAGES.map((l) => (
                      <option key={l.code} value={l.code}>
                        {lang === 'tr' ? l.labelTr : l.labelEn}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <span className="text-[10px] text-cc-muted">
                    {lang === 'tr' ? 'Çeviri Motoru' : 'Engine'}
                  </span>
                  <select
                    value={translationModel}
                    onChange={(e) =>
                      onChangeTranslationModel(e.target.value as TranslationModelId)
                    }
                    className="w-full bg-cc-surface border border-cc-strong rounded px-2 py-1.5 text-[11px] text-cc-text focus:outline-none focus:border-[#3B82F6]"
                  >
                    {HARFIYEN_TRANSLATION_MODELS.map((tm) => (
                      <option key={tm.id} value={tm.id}>
                        {tm.id === 'nllb_200'
                          ? 'NLLB-200 (Yerel)'
                          : tm.id === 'm2m100'
                            ? 'M2M100 (Yerel)'
                            : 'AI Sunucu'}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={isTranslating || captionsCount === 0}
                  onClick={onTranslateCaptions}
                  className="clipcut-primary-btn flex-1 flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-semibold bg-[#2563EB] hover:bg-[#3B82F6] disabled:opacity-45 text-white rounded-md transition-colors whitespace-nowrap"
                >
                  <Languages className="w-3.5 h-3.5 shrink-0" />
                  {isTranslating
                    ? `${translateProgress}% · ${translateStage || '...'}`
                    : lang === 'tr'
                      ? 'Hedef Dile Çevir'
                      : 'Translate Subtitles'}
                </button>
                {translatedCaptionsCount > 0 && (
                  <button
                    type="button"
                    onClick={onClearTranslatedCaptions}
                    title={lang === 'tr' ? 'Çeviriyi Temizle' : 'Clear Translation'}
                    className="p-2 bg-cc-subtle hover:bg-cc-hover border border-cc-strong text-cc-muted hover:text-rose-700 dark:text-rose-300 rounded-md"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {isTranslating && (
                <div className="h-1.5 bg-cc-canvas rounded-full overflow-hidden">
                  <div
                    className="h-full bg-[#60A5FA] transition-all duration-150"
                    style={{ width: `${Math.max(8, translateProgress)}%` }}
                  />
                </div>
              )}

              <p className="text-[10px] text-cc-muted leading-snug">
                {lang === 'tr'
                  ? 'Çeviri orijinal transkripti silmez; T1 (Transkript) ve T2 (Çeviri) zaman çizelgesinde ve videoda eşzamanlı görünür.'
                  : 'Translation preserves the original transcript; T1 and T2 appear simultaneously on timeline and video.'}
              </p>

              {/* Selected Segment Live Editor (T1 Transcript + T2 Translation) & Segment List with AI Refresh */}
              {captions.length > 0 && (onUpdateOriginalSegment || onUpdateTranslatedSegment) && (() => {
                const phraseSegments = groupCaptionWordsIntoPhrases(captions.filter((w) => !w.cut));
                if (phraseSegments.length === 0) return null;

                const allSegments = phraseSegments.map((seg, idx) => {
                  const matchedTrWords = wordsOfLine(
                    translatedCaptions,
                    seg.startTime,
                    seg.endTime,
                    phraseSegments
                  );
                  const trText = joinCaptionTexts(matchedTrWords.map((w) => w.text));
                  return {
                    key: `${idx}_${seg.startTime.toFixed(2)}_${seg.endTime.toFixed(2)}`,
                    index: idx,
                    startTime: seg.startTime,
                    endTime: seg.endTime,
                    sourceText: seg.text,
                    trText,
                  };
                });

                // Resolve selected segment: manual click or whichever segment is under the playhead
                const playheadIdx = allSegments.findIndex(
                  (s) => currentTime >= s.startTime - 0.15 && currentTime <= s.endTime + 0.15
                );
                const activeIdx =
                  selectedSegIdx !== null && selectedSegIdx >= 0 && selectedSegIdx < allSegments.length
                    ? selectedSegIdx
                    : playheadIdx >= 0
                      ? playheadIdx
                      : 0;
                const activeSeg = allSegments[activeIdx];

                const scheduleAutoCommit = (
                  timerKey: string,
                  fn: () => void,
                  delayMs = 260
                ) => {
                  const existing = segDebounceRef.current[timerKey];
                  if (existing) window.clearTimeout(existing);
                  segDebounceRef.current[timerKey] = window.setTimeout(() => {
                    delete segDebounceRef.current[timerKey];
                    fn();
                  }, delayMs);
                };

                const cancelAutoCommit = (timerKey: string) => {
                  window.clearTimeout(segDebounceRef.current[timerKey]);
                  delete segDebounceRef.current[timerKey];
                };

                const takeHistoryStep = () => {
                  const first = segHistoryOpenRef.current;
                  segHistoryOpenRef.current = false;
                  return first;
                };

                const beginLineEdit = () => {
                  // Stay on this line while the video plays on.
                  setSelectedSegIdx(activeIdx);
                  segHistoryOpenRef.current = true;
                };

                const listenAgain = async (seg: (typeof allSegments)[number]) => {
                  if (!onRelistenSegment) return;
                  setSelectedSegIdx(seg.index);
                  setHeardSegment(null);
                  setRelistenError(null);
                  setListeningSegKey(seg.key);
                  try {
                    setHeardSegment({ key: seg.key, words: await onRelistenSegment(seg.startTime, seg.endTime) });
                  } catch (err) {
                    setRelistenError({ key: seg.key, message: err instanceof Error ? err.message : String(err) });
                  } finally {
                    setListeningSegKey(null);
                  }
                };

                const triggerAiRefresh = async (seg: (typeof allSegments)[number]) => {
                  if (!onRetranslateSegment) return;
                  setRetranslatingSegKey(seg.key);
                  setTrSegmentDrafts((prev) => {
                    const copy = { ...prev };
                    delete copy[seg.key];
                    return copy;
                  });
                  try {
                    await onRetranslateSegment({
                      startTime: seg.startTime,
                      endTime: seg.endTime,
                      sourceText: srcSegmentDrafts[seg.key] ?? seg.sourceText,
                      currentTranslation: seg.trText,
                    });
                  } finally {
                    setRetranslatingSegKey(null);
                  }
                };

                const query = trSegmentFilter.trim().toLocaleLowerCase('tr-TR');
                const matchedSegments = allSegments.filter(
                  (s) =>
                    !query ||
                    s.sourceText.toLocaleLowerCase('tr-TR').includes(query) ||
                    s.trText.toLocaleLowerCase('tr-TR').includes(query)
                );

                const activeSrcVal =
                  srcSegmentDrafts[activeSeg.key] !== undefined
                    ? srcSegmentDrafts[activeSeg.key]
                    : activeSeg.sourceText;
                const activeTrVal =
                  trSegmentDrafts[activeSeg.key] !== undefined
                    ? trSegmentDrafts[activeSeg.key]
                    : activeSeg.trText;
                const activeRefreshing = retranslatingSegKey === activeSeg.key;

                return (
                  <div className="pt-2.5 border-t border-cc-border space-y-2.5">
                    {/* Selected Segment Direct Auto-Sync Editor */}
                    <div className="bg-cc-surface border border-[#3B82F6]/45 rounded-md p-2.5 space-y-2">
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="text-[10.5px] font-semibold text-cc-text">
                          {lang === 'tr'
                            ? `Seçili Segment (#${activeIdx + 1}/${allSegments.length})`
                            : `Selected Segment (#${activeIdx + 1}/${allSegments.length})`}
                        </span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={activeIdx <= 0}
                            onClick={() => {
                              const prevIdx = Math.max(0, activeIdx - 1);
                              setSelectedSegIdx(prevIdx);
                              onSeek?.(allSegments[prevIdx].startTime);
                            }}
                            className="px-1.5 py-0.5 text-[10px] bg-cc-subtle hover:bg-cc-hover disabled:opacity-35 text-cc-secondary rounded"
                          >
                            ‹
                          </button>
                          <button
                            type="button"
                            onClick={() => onSeek?.(activeSeg.startTime)}
                            className="text-[9.5px] font-mono text-amber-600 dark:text-amber-400 tabular-nums px-1"
                          >
                            {formatTimecode(activeSeg.startTime)}–{formatTimecode(activeSeg.endTime)}
                          </button>
                          <button
                            type="button"
                            disabled={activeIdx >= allSegments.length - 1}
                            onClick={() => {
                              const nextIdx = Math.min(allSegments.length - 1, activeIdx + 1);
                              setSelectedSegIdx(nextIdx);
                              onSeek?.(allSegments[nextIdx].startTime);
                            }}
                            className="px-1.5 py-0.5 text-[10px] bg-cc-subtle hover:bg-cc-hover disabled:opacity-35 text-cc-secondary rounded"
                          >
                            ›
                          </button>
                        </div>
                      </div>

                      {/* T1 Transcript Live Textarea */}
                      {onUpdateOriginalSegment && (
                        <div className="space-y-0.5">
                          <div className="flex items-center justify-between gap-1">
                            <span className="text-[9.5px] font-mono text-cc-muted">
                              {lang === 'tr'
                                ? `T1 · Transkript (${transcriptionLang === 'auto' ? 'OTO' : transcriptionLang.toUpperCase()})`
                                : `T1 · Transcript (${transcriptionLang.toUpperCase()})`}
                            </span>
                            {onRelistenSegment && (
                              <button
                                type="button"
                                disabled={listeningSegKey !== null}
                                onClick={() => void listenAgain(activeSeg)}
                                title={
                                  lang === 'tr'
                                    ? 'Bu satırı kayıttan yeniden dinle ve yazıya dök'
                                    : 'Listen to this line in the recording again and transcribe it'
                                }
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[9.5px] text-cc-secondary hover:text-cc-text hover:bg-cc-hover border border-cc-strong rounded transition-colors disabled:opacity-50"
                              >
                                <RefreshCw
                                  className={`w-2.5 h-2.5 ${listeningSegKey === activeSeg.key ? 'animate-spin' : ''}`}
                                />
                                {listeningSegKey === activeSeg.key
                                  ? lang === 'tr'
                                    ? 'Dinleniyor...'
                                    : 'Listening...'
                                  : lang === 'tr'
                                    ? 'Yeniden dinle'
                                    : 'Listen again'}
                              </button>
                            )}
                          </div>
                          <textarea
                            rows={2}
                            value={activeSrcVal}
                            onChange={(e) => {
                              const next = e.target.value;
                              setSrcSegmentDrafts((prev) => ({ ...prev, [activeSeg.key]: next }));
                              // Clearing the box to retype must not delete the line; that waits for blur.
                              if (!next.trim()) {
                                cancelAutoCommit(`src_${activeSeg.key}`);
                                return;
                              }
                              scheduleAutoCommit(`src_${activeSeg.key}`, () => {
                                onUpdateOriginalSegment(
                                  activeSeg.startTime,
                                  activeSeg.endTime,
                                  next,
                                  takeHistoryStep()
                                );
                              });
                            }}
                            onFocus={beginLineEdit}
                            onBlur={() => {
                              cancelAutoCommit(`src_${activeSeg.key}`);
                              const val = srcSegmentDrafts[activeSeg.key];
                              if (val !== undefined) {
                                setSrcSegmentDrafts((prev) => {
                                  const c = { ...prev };
                                  delete c[activeSeg.key];
                                  return c;
                                });
                                onUpdateOriginalSegment(activeSeg.startTime, activeSeg.endTime, val, takeHistoryStep());
                              }
                            }}
                            className="w-full resize-none bg-cc-canvas border border-[#2A2A34] focus:border-[#E5A93C] rounded px-2 py-1 text-[11px] text-cc-text focus:outline-none leading-snug"
                          />
                        </div>
                      )}

                      {heardSegment?.key === activeSeg.key && (
                        <div className="space-y-1.5 border-l-2 border-cc-accent pl-2" data-testid="heard-segment">
                          <p className="text-[10px] text-cc-muted">
                            {lang === 'tr' ? 'Kayıtta duyulan' : 'Heard in the recording'}
                          </p>
                          <p className="text-[11px] text-cc-text leading-snug">
                            {joinCaptionTexts(heardSegment.words.map((w) => w.text))}
                          </p>
                          <div className="flex gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                cancelAutoCommit(`src_${activeSeg.key}`);
                                setSrcSegmentDrafts((prev) => {
                                  const c = { ...prev };
                                  delete c[activeSeg.key];
                                  return c;
                                });
                                onApplyHeardSegment?.(activeSeg.startTime, activeSeg.endTime, heardSegment.words);
                                setHeardSegment(null);
                              }}
                              className="px-2 py-1 text-[10.5px] font-medium rounded bg-cc-text text-cc-surface hover:opacity-90"
                            >
                              {lang === 'tr' ? 'Altyazıya uygula' : 'Apply to subtitle'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setHeardSegment(null)}
                              className="px-2 py-1 text-[10.5px] rounded text-cc-secondary hover:bg-cc-hover"
                            >
                              {lang === 'tr' ? 'Vazgeç' : 'Discard'}
                            </button>
                          </div>
                        </div>
                      )}
                      {relistenError?.key === activeSeg.key && (
                        <p role="alert" className="text-[10.5px] text-rose-700 dark:text-rose-300 leading-snug">
                          {relistenError.message}
                        </p>
                      )}

                      {/* T2 Translation Live Textarea + AI Refresh Icon */}
                      {onUpdateTranslatedSegment && (
                        <div className="space-y-0.5">
                          <div className="flex items-center justify-between gap-1">
                            <span className="text-[9.5px] font-mono text-sky-700 dark:text-sky-300">
                              {lang === 'tr'
                                ? `T2 · Çeviri (${targetTranslationLang.toUpperCase()})`
                                : `T2 · Translation (${targetTranslationLang.toUpperCase()})`}
                            </span>
                            {onRetranslateSegment && (
                              <button
                                type="button"
                                disabled={activeRefreshing}
                                onClick={() => void triggerAiRefresh(activeSeg)}
                                title={
                                  lang === 'tr'
                                    ? 'AI (Gemini / Ollama) ile bu segmenti yeniden çevir'
                                    : 'Re-translate this segment with AI (Gemini / Ollama)'
                                }
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[9.5px] text-cc-accent-ink hover:text-cc-text bg-sky-50 dark:bg-sky-950/50 hover:bg-sky-50 dark:bg-sky-950/50 border border-[#2C4570] rounded transition-colors disabled:opacity-50"
                              >
                                <RefreshCw
                                  className={`w-2.5 h-2.5 ${activeRefreshing ? 'animate-spin' : ''}`}
                                />
                                {lang === 'tr' ? 'Yeniden Çevir' : 'Re-translate'}
                              </button>
                            )}
                          </div>
                          <textarea
                            rows={2}
                            value={activeTrVal}
                            onChange={(e) => {
                              const next = e.target.value;
                              setTrSegmentDrafts((prev) => ({ ...prev, [activeSeg.key]: next }));
                              if (!next.trim()) {
                                cancelAutoCommit(`tr_${activeSeg.key}`);
                                return;
                              }
                              scheduleAutoCommit(`tr_${activeSeg.key}`, () => {
                                onUpdateTranslatedSegment(
                                  activeSeg.startTime,
                                  activeSeg.endTime,
                                  next,
                                  takeHistoryStep()
                                );
                              });
                            }}
                            onFocus={beginLineEdit}
                            onBlur={() => {
                              cancelAutoCommit(`tr_${activeSeg.key}`);
                              const val = trSegmentDrafts[activeSeg.key];
                              if (val !== undefined) {
                                setTrSegmentDrafts((prev) => {
                                  const c = { ...prev };
                                  delete c[activeSeg.key];
                                  return c;
                                });
                                onUpdateTranslatedSegment(
                                  activeSeg.startTime,
                                  activeSeg.endTime,
                                  val,
                                  takeHistoryStep()
                                );
                              }
                            }}
                            placeholder={
                              lang === 'tr'
                                ? 'Çeviri yazın (otomatik kaydedilir) veya ↻ ile AI çevirsin...'
                                : 'Type translation (auto-saves) or click ↻ for AI...'
                            }
                            className="w-full resize-none bg-cc-canvas border border-[#2A2A34] focus:border-[#3B82F6] rounded px-2 py-1 text-[11px] text-sky-700 dark:text-sky-300 placeholder:text-[#52525B] focus:outline-none leading-snug"
                          />
                        </div>
                      )}
                    </div>

                    {staleDubLines > 0 && onOpenDubbing && (
                      <div className="flex items-center justify-between gap-2 text-[10.5px] text-cc-secondary">
                        <span className="leading-snug">
                          {lang === 'tr'
                            ? `Dublaj ${staleDubLines} satırda eski metni okuyor.`
                            : `The dub still reads the old text in ${staleDubLines} line(s).`}
                        </span>
                        <button
                          type="button"
                          onClick={onOpenDubbing}
                          className="shrink-0 text-cc-accent-ink hover:underline"
                        >
                          {lang === 'tr' ? 'Dublajı düzelt' : 'Correct the dub'}
                        </button>
                      </div>
                    )}

                    {/* All Segments Quick List with Per-Segment AI Refresh */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10px] font-semibold text-cc-muted">
                          {lang === 'tr'
                            ? `Tüm Segmentler (${allSegments.length})`
                            : `All Segments (${allSegments.length})`}
                        </span>
                        <span className="text-[9.5px] text-cc-muted">
                          {lang === 'tr' ? 'Seç · ↻ AI Çevir' : 'Select · ↻ AI'}
                        </span>
                      </div>

                      {allSegments.length > 5 && (
                        <input
                          type="text"
                          value={trSegmentFilter}
                          onChange={(e) => setTrSegmentFilter(e.target.value)}
                          placeholder={
                            lang === 'tr' ? 'Segmentlerde ara...' : 'Filter segments...'
                          }
                          className="w-full bg-cc-surface border border-cc-border focus:border-[#3B82F6] rounded px-2 py-1 text-[10.5px] text-cc-text placeholder:text-cc-muted focus:outline-none"
                        />
                      )}

                      <div className="space-y-1 max-h-56 overflow-y-auto pr-0.5">
                        {matchedSegments.map((seg) => {
                          const isSelected = seg.index === activeIdx;
                          const isRefreshing = retranslatingSegKey === seg.key;
                          return (
                            <div
                              key={seg.key}
                              onClick={() => {
                                setSelectedSegIdx(seg.index);
                                onSeek?.(seg.startTime);
                              }}
                              className={`rounded p-1.5 border cursor-pointer transition-colors space-y-0.5 ${
                                isSelected
                                  ? 'bg-sky-50 dark:bg-sky-950/50 border-[#3B82F6]'
                                  : 'bg-cc-surface border-cc-border hover:border-cc-strong'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-1">
                                <span className="text-[9px] font-mono text-cc-muted tabular-nums">
                                  #{seg.index + 1} · {formatTimecode(seg.startTime)}–
                                  {formatTimecode(seg.endTime)}
                                </span>
                                {onRetranslateSegment && (
                                  <button
                                    type="button"
                                    disabled={isRefreshing}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setSelectedSegIdx(seg.index);
                                      void triggerAiRefresh(seg);
                                    }}
                                    title={
                                      lang === 'tr'
                                        ? 'AI (Gemini / Ollama) ile yeniden çevir'
                                        : 'AI re-translate segment'
                                    }
                                    className="p-0.5 text-cc-accent-ink hover:text-cc-text hover:bg-sky-50 dark:bg-sky-950/50 rounded transition-colors disabled:opacity-50"
                                  >
                                    <RefreshCw
                                      className={`w-3 h-3 ${isRefreshing ? 'animate-spin' : ''}`}
                                    />
                                  </button>
                                )}
                              </div>
                              <p className="text-[10px] text-cc-muted truncate">
                                {srcSegmentDrafts[seg.key] ?? seg.sourceText}
                              </p>
                              {(trSegmentDrafts[seg.key] ?? seg.trText) && (
                                <p className="text-[10.5px] text-sky-700 dark:text-sky-300 truncate">
                                  {trSegmentDrafts[seg.key] ?? seg.trText}
                                </p>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                );
              })()}
            </div>

            {/* Timing & Audio Sync Fine Offset + Jump Cut Silences */}
            <div className="bg-cc-surface border border-cc-border rounded-md p-3 space-y-2.5">
              <p className="text-[11px] font-semibold text-cc-text">
                {lang === 'tr' ? 'Zamanlama & Ses Senkronu' : 'Timing & Audio Sync'}
              </p>

              <div className="grid grid-cols-4 gap-1">
                {[-0.5, -0.1, 0.1, 0.5].map((delta) => (
                  <button
                    key={delta}
                    type="button"
                    disabled={captionsCount === 0}
                    onClick={() => onShiftCaptions(delta)}
                    className="py-1.5 text-[11px] font-mono bg-cc-surface hover:bg-cc-hover disabled:opacity-40 border border-cc-border text-cc-secondary rounded transition-colors"
                  >
                    {delta > 0 ? `+${delta}s` : `${delta}s`}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={onJumpCutSilences}
                  title={
                    lang === 'tr'
                      ? 'Konuşma olmayan bölümleri videodan keser ve kalan parçaları timeline\'da arka arkaya dizer'
                      : 'Cuts silent parts out of the video and closes the gaps on the timeline'
                  }
                  className="flex min-w-0 items-center justify-center gap-1.5 py-1.5 px-2 text-[11px] font-medium leading-tight text-center bg-cc-subtle hover:bg-cc-hover border border-cc-border text-amber-600 dark:text-amber-400 rounded transition-colors"
                >
                  <Scissors className="w-3 h-3 shrink-0" />
                  <span className="min-w-0 break-words">{t(lang, 'jumpCutSilences')}</span>
                </button>
                <button
                  type="button"
                  onClick={onRunLocalAudioSegment}
                  title={
                    lang === 'tr'
                      ? 'Ses dalga formundaki yüksek sesli bölümleri zaman çizelgesinde düzenlenebilir blok olarak işaretler'
                      : 'Marks loud audio intervals as editable blocks on the timeline'
                  }
                  className="flex min-w-0 items-center justify-center gap-1.5 py-1.5 px-2 text-[11px] font-medium leading-tight text-center bg-cc-subtle hover:bg-cc-hover border border-cc-border text-cc-secondary rounded transition-colors"
                >
                  <AudioWaveform className="w-3 h-3 shrink-0" />
                  <span className="min-w-0 break-words">
                    {lang === 'tr' ? 'Ses Aralıklarını İşaretle' : 'Mark Speech Spans'}
                  </span>
                </button>
              </div>

              <div className="flex items-center justify-between pt-1">
                <label className="flex items-center gap-1.5 text-[11px] text-cc-secondary cursor-pointer">
                  <input
                    type="checkbox"
                    checked={captionStyle.autoPunctuate}
                    onChange={(e) => onUpdateCaptionStyle({ autoPunctuate: e.target.checked })}
                    className="accent-[#E5A93C]"
                  />
                  {t(lang, 'autoPunctuate')}
                </label>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={onAddWord}
                    className="text-[11px] text-cc-accent-ink hover:underline"
                  >
                    + {t(lang, 'addWord')}
                  </button>
                  {captionsCount > 0 && (
                    <button
                      type="button"
                      onClick={onClearCaptions}
                      className="text-[11px] text-cc-muted hover:text-[#E5484D]"
                    >
                      {t(lang, 'clearCaptions')}
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Harfiyen Speaker Diarization */}
            <div className="bg-cc-surface border border-cc-border rounded-md p-3 space-y-2.5">
              <div className="flex items-center justify-between gap-1.5">
                <span className="text-[11px] font-semibold text-cc-text flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                  {lang === 'tr'
                    ? `Konuşmacıları Ayır${speakers.length > 0 ? ` (${speakers.length})` : ''}`
                    : `Speaker Diarization${speakers.length > 0 ? ` (${speakers.length})` : ''}`}
                </span>
                <select
                  value={diarizeCount}
                  onChange={(e) => setDiarizeCount(parseInt(e.target.value, 10))}
                  title={lang === 'tr' ? 'Konuşmacı sayısı' : 'Speaker count'}
                  className="bg-cc-surface border border-cc-strong rounded px-1.5 py-0.5 text-[10px] text-cc-text"
                >
                  <option value={0}>{lang === 'tr' ? 'Otomatik' : 'Auto'}</option>
                  <option value={1}>{lang === 'tr' ? '1 kişi' : '1 speaker'}</option>
                  <option value={2}>{lang === 'tr' ? '2 kişi' : '2 speakers'}</option>
                  <option value={3}>{lang === 'tr' ? '3 kişi' : '3 speakers'}</option>
                  <option value={4}>{lang === 'tr' ? '4 kişi' : '4 speakers'}</option>
                  <option value={5}>{lang === 'tr' ? '5 kişi' : '5 speakers'}</option>
                  <option value={6}>{lang === 'tr' ? '6 kişi' : '6 speakers'}</option>
                </select>
              </div>
              <button
                type="button"
                disabled={isDiarizing || captionsCount === 0}
                onClick={() => onRunDiarization(diarizeCount)}
                className="w-full flex items-center justify-center gap-1.5 py-1.5 px-2.5 text-xs font-medium bg-cc-subtle hover:bg-cc-hover disabled:opacity-40 border border-cc-strong text-cc-text rounded transition-colors"
              >
                {isDiarizing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Users className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />}
                {isDiarizing
                  ? lang === 'tr'
                    ? 'Ses tınısı analiz ediliyor...'
                    : 'Analyzing speaker timbre...'
                  : lang === 'tr'
                    ? 'Konuşmacıları Ayır'
                    : 'Separate Speakers'}
              </button>

              {speakers.length > 0 && (
                <div className="space-y-1.5 pt-1">
                  {speakers.map((spk) => renderSpeakerVoiceCard(spk))}
                </div>
              )}
            </div>

            {/* Smart Retake & Filler Cleaner + Turkish Number Rules + SRT/VTT Import */}
            <div className="bg-cc-surface border border-cc-border rounded-md p-3 space-y-2">
              <p className="text-[11px] font-semibold text-cc-text flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-[#2FB37E]" />
                {lang === 'tr' ? 'Akıllı Temizlik, Sayılar & SRT' : 'Smart Clean, Numbers & SRT'}
              </p>

              <button
                type="button"
                disabled={captionsCount === 0}
                onClick={onCleanFillersAndRetakes}
                className="w-full flex items-center justify-center gap-1.5 py-1.5 px-2.5 text-[11px] font-medium bg-emerald-50 dark:bg-emerald-950/50 hover:bg-emerald-50 dark:bg-emerald-950/50 disabled:opacity-40 border border-[#2B5948] text-emerald-700 dark:text-emerald-300 rounded transition-colors"
              >
                <Scissors className="w-3 h-3 shrink-0" />
                {lang === 'tr' ? 'Tekrar Çekim & Dolgu Temizle (ııı/eee)' : 'Clean Fillers & Repeated Takes'}
              </button>

              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  disabled={captionsCount === 0}
                  onClick={() => onApplyNumberRule('tdk')}
                  className="py-1.5 px-2 text-[10px] font-medium bg-cc-surface hover:bg-cc-subtle disabled:opacity-40 border border-cc-border text-cc-secondary rounded transition-colors"
                >
                  {lang === 'tr' ? 'TDK (1–9 Yazı / 10+)' : 'Style (1–9 Words)'}
                </button>
                <button
                  type="button"
                  disabled={captionsCount === 0}
                  onClick={() => onApplyNumberRule('digits')}
                  className="py-1.5 px-2 text-[10px] font-medium bg-cc-surface hover:bg-cc-subtle disabled:opacity-40 border border-cc-border text-cc-secondary rounded transition-colors"
                >
                  {lang === 'tr' ? 'Hepsi Rakam (1, 2, 3)' : 'All Digits (1, 2, 3)'}
                </button>
              </div>

              <button
                type="button"
                onClick={() => srtInputRef.current?.click()}
                className="w-full flex items-center justify-center gap-1.5 py-1.5 px-2 text-[11px] font-medium bg-cc-subtle hover:bg-cc-hover border border-cc-border text-cc-secondary rounded transition-colors"
              >
                <Upload className="w-3 h-3 text-cc-accent-ink" />
                {lang === 'tr' ? 'SRT / VTT Altyazı İçe Aktar' : 'Import SRT / VTT Subtitles'}
              </button>
              <input
                ref={srtInputRef}
                type="file"
                accept=".srt,.vtt,text/plain"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) {
                    onImportSrtVtt(f);
                    e.target.value = '';
                  }
                }}
              />
            </div>

            {/* Find & Replace */}
            <div className="bg-cc-surface border border-cc-border rounded-md p-3 space-y-2">
              <p className="text-[11px] font-semibold text-cc-text flex items-center gap-1.5">
                <Replace className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                {lang === 'tr' ? 'Bul & Değiştir' : 'Find & Replace'}
              </p>
              <div className="grid grid-cols-2 gap-1.5">
                <input
                  value={findTerm}
                  onChange={(e) => setFindTerm(e.target.value)}
                  placeholder={lang === 'tr' ? 'Bul' : 'Find'}
                  className="w-full bg-cc-surface border border-cc-strong rounded px-2 py-1.5 text-xs text-cc-text focus:outline-none focus:border-[#3B82F6]"
                />
                <input
                  value={replaceTerm}
                  onChange={(e) => setReplaceTerm(e.target.value)}
                  placeholder={lang === 'tr' ? 'Değiştir' : 'Replace'}
                  className="w-full bg-cc-surface border border-cc-strong rounded px-2 py-1.5 text-xs text-cc-text focus:outline-none focus:border-[#3B82F6]"
                />
              </div>
              <button
                type="button"
                disabled={!findTerm.trim() || captionsCount === 0}
                onClick={() => {
                  onFindReplaceCaptions(findTerm.trim(), replaceTerm);
                  setFindTerm('');
                  setReplaceTerm('');
                }}
                className="w-full py-1.5 text-xs font-medium bg-cc-subtle hover:bg-cc-hover disabled:opacity-40 border border-cc-strong text-cc-text rounded transition-colors"
              >
                {lang === 'tr' ? 'Tümünü Değiştir' : 'Replace All'}
              </button>
            </div>

            {/* Harfiyen Bleep & Censorship */}
            <div className="bg-cc-surface border border-cc-border rounded-md p-3 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-cc-text flex items-center gap-1.5">
                  <ShieldAlert className="w-3.5 h-3.5 text-[#E5484D]" />
                  {lang === 'tr' ? 'Sansür & Bip Ayarları' : 'Bleep & Censorship'}
                </span>
                <button
                  type="button"
                  onClick={onAutoScanProfanity}
                  className="text-[11px] font-medium text-amber-600 dark:text-amber-400 hover:underline"
                >
                  {t(lang, 'autoBleepScan')}
                </button>
              </div>

              <div className="grid grid-cols-1 gap-1">
                {(
                  [
                    { id: 'stars', label: t(lang, 'censorStars') },
                    { id: 'blur', label: t(lang, 'censorBlur') },
                    { id: 'bar', label: t(lang, 'censorBar') },
                    { id: 'hidden', label: t(lang, 'censorHidden') },
                    { id: 'open', label: t(lang, 'censorOpen') },
                  ] as Array<{ id: CensorMode; label: string }>
                ).map((mode) => (
                  <button
                    key={mode.id}
                    type="button"
                    onClick={() => onUpdateCaptionStyle({ censorMode: mode.id })}
                    className={`py-1.5 px-2.5 text-xs rounded border text-left transition-colors ${
                      captionStyle.censorMode === mode.id
                        ? 'bg-rose-50 dark:bg-rose-950/50 border-[#E5484D] text-white'
                        : 'bg-cc-surface border-cc-border text-cc-muted hover:text-cc-text'
                    }`}
                  >
                    {mode.label}
                  </button>
                ))}
              </div>

              <label className="flex items-center justify-between text-xs text-cc-secondary cursor-pointer pt-1">
                <span>{t(lang, 'bleepSound')}</span>
                <input
                  type="checkbox"
                  checked={captionStyle.bleepAudioEnabled}
                  onChange={(e) => onUpdateCaptionStyle({ bleepAudioEnabled: e.target.checked })}
                  className="accent-[#E5484D]"
                />
              </label>

              {captionStyle.bleepAudioEnabled && (
                <>
                  <div className="grid grid-cols-3 gap-1">
                    {(
                      [
                        { id: 'sine', tr: '1 kHz Bip', en: '1 kHz Sine' },
                        { id: 'soft', tr: 'Yumuşak', en: 'Soft' },
                        { id: 'mute', tr: 'Sessiz', en: 'Mute' },
                      ] as Array<{ id: BleepSoundType; tr: string; en: string }>
                    ).map((bt) => (
                      <button
                        key={bt.id}
                        type="button"
                        onClick={() => onUpdateCaptionStyle({ bleepSoundType: bt.id })}
                        className={`py-1 text-[10px] font-medium rounded border transition-colors ${
                          captionStyle.bleepSoundType === bt.id
                            ? 'bg-rose-50 dark:bg-rose-950/50 border-[#E5484D] text-white'
                            : 'bg-cc-surface border-cc-border text-cc-muted'
                        }`}
                      >
                        {lang === 'tr' ? bt.tr : bt.en}
                      </button>
                    ))}
                  </div>
                  {captionStyle.bleepSoundType === 'sine' && (
                    <SliderRow
                      label="Frekans / Pitch"
                      value={captionStyle.bleepFrequency}
                      min={600}
                      max={1600}
                      step={50}
                      display={`${captionStyle.bleepFrequency} Hz`}
                      onChange={(v) => onUpdateCaptionStyle({ bleepFrequency: v })}
                    />
                  )}
                </>
              )}

              {/* Custom Profanity Dictionary */}
              <div className="pt-2 border-t border-cc-border space-y-2">
                <p className="text-[11px] font-medium text-cc-secondary">
                  {lang === 'tr' ? 'Özel Bip Sözlüğü' : 'Custom Bleep Words'}
                </p>
                <div className="flex items-center gap-1.5">
                  <input
                    value={newBleepWord}
                    onChange={(e) => setNewBleepWord(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && newBleepWord.trim()) {
                        const tok = newBleepWord.trim().toLocaleLowerCase('tr-TR');
                        if (!captionStyle.customProfanity.includes(tok)) {
                          onUpdateCaptionStyle({
                            customProfanity: [...captionStyle.customProfanity, tok],
                          });
                        }
                        setNewBleepWord('');
                      }
                    }}
                    placeholder={lang === 'tr' ? 'Kelime ekle...' : 'Add word...'}
                    className="flex-1 bg-cc-surface border border-cc-strong rounded px-2 py-1 text-xs text-cc-text focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (!newBleepWord.trim()) return;
                      const tok = newBleepWord.trim().toLocaleLowerCase('tr-TR');
                      if (!captionStyle.customProfanity.includes(tok)) {
                        onUpdateCaptionStyle({
                          customProfanity: [...captionStyle.customProfanity, tok],
                        });
                      }
                      setNewBleepWord('');
                    }}
                    className="p-1.5 bg-cc-hover hover:bg-cc-hover text-cc-text rounded"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
                {captionStyle.customProfanity.length > 0 && (
                  <div className="flex flex-wrap gap-1 text-[11px]">
                    {captionStyle.customProfanity.map((w) => (
                      <button
                        key={w}
                        type="button"
                        onClick={() =>
                          onUpdateCaptionStyle({
                            customProfanity: captionStyle.customProfanity.filter((item) => item !== w),
                          })
                        }
                        className="flex items-center gap-1 px-2 py-0.5 bg-rose-50 dark:bg-rose-950/50 border border-[#5C242B] text-rose-700 dark:text-rose-300 rounded"
                      >
                        <span>{w}</span>
                        <X className="w-2.5 h-2.5" />
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* ==================== TAB 3: DUBLAJ / DUBBING (MULTI-PROVIDER AI DUBBING + EMOTION + MIC) ==================== */}
        {activeTab === 'voiceover' && (
          <div className="space-y-3.5">
            {/* MULTI-PROVIDER ENGINE, MODEL & EMOTION TRANSFER CARD */}
            <div className="bg-cc-surface border border-cc-border rounded-md p-3 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-cc-text">
                  {lang === 'tr' ? 'DUBLAJ MOTORU & DUYGU' : 'DUBBING ENGINE & EMOTION'}
                </span>
                <span className="text-[10px] font-mono text-amber-600 dark:text-amber-400 uppercase">
                  {dubProvider}
                </span>
              </div>

              {/* Provider selector: Edge TR | Türkçe Yerel (EMA) | Gemini | VoxCPM2 | OpenAI | ElevenLabs | Fish AI */}
              <div className="grid grid-cols-2 gap-1">
                {DUB_PROVIDER_TABS.map((p) => {
                  const status = providerStatuses.find((s) => s.id === p.id);
                  const active = dubProvider === p.id;
                  const ready =
                    p.id === 'clipcut_local' || p.id === 'edge' || p.id === 'voxcpm2'
                      ? true
                      : status
                        ? status.configured
                        : p.id === 'gemini';
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => handleSelectDubProvider(p.id)}
                      className={`flex items-center justify-between px-2 py-1.5 text-[10.5px] font-medium rounded border transition-colors ${
                        active
                          ? 'bg-cc-hover border-[#E5A93C] text-cc-text'
                          : 'bg-cc-surface border-cc-border text-cc-muted hover:text-cc-text'
                      }`}
                    >
                      <span className="truncate">{lang === 'tr' ? p.labelTr : p.labelEn}</span>
                      <span
                        className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                          ready ? 'bg-[#34D399]' : 'bg-[#F59E0B]/70'
                        }`}
                      />
                    </button>
                  );
                })}
              </div>

              {/* Model selector: server catalog (live list + registry + TTS_EXTRA_MODELS). Edge has voices only, chosen below. */}
              {dubProvider !== 'edge' && (
                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] text-cc-muted">Model</span>
                    {CLOUD_VOICE_PROVIDERS.includes(dubProvider) && (
                      <button
                        type="button"
                        onClick={handleRefreshCatalog}
                        disabled={catalogRefreshing}
                        title={
                          lang === 'tr'
                            ? 'Sağlayıcının güncel model listesini sunucudan yeniden çeker'
                            : "Fetch the provider's current model list again"
                        }
                        className="text-[10px] text-cc-accent-ink hover:underline disabled:opacity-50"
                      >
                        {catalogRefreshing
                          ? lang === 'tr'
                            ? 'Yenileniyor…'
                            : 'Refreshing…'
                          : lang === 'tr'
                            ? 'Modelleri yenile'
                            : 'Refresh models'}
                      </button>
                    )}
                  </div>
                  <select
                    value={dubModel}
                    onChange={(e) => setDubModel(e.target.value)}
                    className="w-full bg-cc-surface border border-cc-strong rounded px-2 py-1.5 text-[11px] text-cc-text focus:outline-none focus:border-[#E5A93C]"
                  >
                    {modelOptionsFor(dubProvider, activeProviderStatus, lang).map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                        {m.recommended ? (lang === 'tr' ? ' ★ önerilen' : ' ★ recommended') : ''}
                        {m.supportsAudioTags ? (lang === 'tr' ? ' · duygu etiketi' : ' · audio tags') : ''}
                        {m.verified === false ? (lang === 'tr' ? ' · doğrulanmadı' : ' · unverified') : ''}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Emotion Transfer Chips */}
              <div className="space-y-1">
                <span className="text-[10px] text-cc-muted">
                  {lang === 'tr' ? 'Duygu Aktarımı' : 'Emotion Transfer'}
                </span>
                <div className="grid grid-cols-4 gap-1">
                  {DUB_EMOTIONS.map((emo) => {
                    const active = dubEmotion === emo.id;
                    return (
                      <button
                        key={emo.id}
                        type="button"
                        onClick={() => setDubEmotion(emo.id)}
                        className={`py-1 px-1 text-[10px] font-medium rounded border truncate transition-colors ${
                          active
                            ? 'bg-amber-50 dark:bg-amber-950/50 border-[#E5A93C] text-[#FDE68A]'
                            : 'bg-cc-surface border-cc-border text-cc-muted hover:text-cc-text'
                        }`}
                        title={lang === 'tr' ? emo.tr : emo.en}
                      >
                        {(lang === 'tr' ? emo.tr : emo.en).split(' / ')[0]}
                      </button>
                    );
                  })}
                </div>
                <input
                  type="text"
                  value={dubCustomStyle}
                  onChange={(e) => setDubCustomStyle(e.target.value)}
                  placeholder={
                    lang === 'tr'
                      ? 'Özel duygu / üslup notu (örn. maç spikeri, nefes nefese)...'
                      : 'Custom emotion/delivery note (e.g. sports caster, breathless)...'
                  }
                  className="w-full bg-cc-surface border border-cc-border focus:border-[#E5A93C] rounded px-2 py-1 text-[11px] text-cc-text placeholder:text-cc-muted focus:outline-none"
                />
              </div>

              {/* Cloud voice, language and speed (voices listed by the server) */}
              {CLOUD_VOICE_PROVIDERS.includes(dubProvider) && (
                <div className="space-y-1.5 pt-1 border-t border-cc-border">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] text-cc-muted truncate">
                      {lang === 'tr' ? 'Ses' : 'Voice'} · {providerDisplayName(dubProvider)}
                    </span>
                    {activeProviderStatus?.capabilities?.voiceList !== false && (
                      <button
                        type="button"
                        onClick={() => handleLoadCloudVoices(dubProvider, Boolean(cloudVoices[dubProvider]))}
                        disabled={cloudVoicesLoading || activeProviderStatus?.configured === false}
                        className="shrink-0 text-[10px] text-cc-accent-ink hover:underline disabled:opacity-50"
                      >
                        {cloudVoicesLoading
                          ? lang === 'tr'
                            ? 'Yükleniyor…'
                            : 'Loading…'
                          : cloudVoices[dubProvider]
                            ? lang === 'tr'
                              ? 'Sesleri yenile'
                              : 'Reload voices'
                            : lang === 'tr'
                              ? 'Hesaptaki sesleri yükle'
                              : 'Load account voices'}
                      </button>
                    )}
                  </div>
                  <select
                    value={currentCloudVoiceId}
                    onChange={(e) => setCurrentCloudVoiceId(e.target.value)}
                    className="w-full bg-cc-surface border border-cc-strong rounded px-2 py-1.5 text-[11px] text-cc-text focus:outline-none focus:border-[#E5A93C]"
                  >
                    {(isGenericVoiceProvider(dubProvider) || dubProvider === 'fishaudio') && (
                      <option value="">
                        {lang === 'tr' ? 'Sağlayıcının varsayılan sesi' : 'Provider default voice'}
                      </option>
                    )}
                    {dubProvider === 'elevenlabs' && (
                      <optgroup label={lang === 'tr' ? 'Hazır sesler' : 'Preset voices'}>
                        {ELEVENLABS_VOICE_PRESETS.map((v) => (
                          <option key={`p_${v.id}`} value={v.id}>
                            {lang === 'tr' ? v.tr : v.en}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    {dubProvider === 'gemini' && (
                      <optgroup label="Gemini">
                        {GEMINI_TTS_VOICES.map((v) => (
                          <option key={`g_${v}`} value={v}>
                            {v}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    {dubProvider !== 'gemini' && (cloudVoices[dubProvider] ?? []).length > 0 && (
                      <optgroup label={lang === 'tr' ? 'Hesaptaki sesler' : 'Account voices'}>
                        {(cloudVoices[dubProvider] ?? []).map((v) => (
                          <option key={`v_${v.id}`} value={v.id}>
                            {v.isCustom ? '★ ' : ''}
                            {v.name}
                            {v.gender ? ` · ${v.gender}` : ''}
                            {v.language ? ` · ${v.language}` : ''}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    {currentCloudVoiceId &&
                      dubProvider !== 'gemini' &&
                      !(cloudVoices[dubProvider] ?? []).some((v) => v.id === currentCloudVoiceId) &&
                      !ELEVENLABS_VOICE_PRESETS.some((v) => v.id === currentCloudVoiceId) && (
                        <option value={currentCloudVoiceId}>{currentCloudVoiceId}</option>
                      )}
                  </select>
                  {dubProvider !== 'gemini' && (
                    <input
                      type="text"
                      value={
                        dubProvider === 'elevenlabs'
                          ? elevenCustomId
                          : dubProvider === 'fishaudio'
                            ? fishReferenceId
                            : cloudVoiceId
                      }
                      onChange={(e) => {
                        if (dubProvider === 'elevenlabs') setElevenCustomId(e.target.value);
                        else if (dubProvider === 'fishaudio') setFishReferenceId(e.target.value);
                        else setCloudVoiceId(e.target.value);
                      }}
                      placeholder={
                        lang === 'tr' ? 'Ya da ses ID yapıştırın (opsiyonel)' : 'Or paste a voice ID (optional)'
                      }
                      className="w-full bg-cc-surface border border-cc-border rounded px-2 py-1 text-[11px] font-mono text-cc-text placeholder:text-cc-muted focus:outline-none"
                    />
                  )}
                  <div className="grid grid-cols-2 gap-2 items-end">
                    <select
                      value={dubLanguage}
                      onChange={(e) => setDubLanguage(e.target.value)}
                      title={
                        lang === 'tr'
                          ? 'Metnin dili; telaffuzu iyileştirir'
                          : 'Language of the text; improves pronunciation'
                      }
                      className="w-full min-w-0 bg-cc-surface border border-cc-border rounded px-1.5 py-1 text-[10.5px] text-cc-secondary focus:outline-none focus:border-[#E5A93C]"
                    >
                      {DUB_LANGUAGE_OPTIONS.map((o) => (
                        <option key={o.id || 'auto'} value={o.id}>
                          {lang === 'tr' ? o.tr : o.en}
                        </option>
                      ))}
                    </select>
                    <SliderRow
                      label={lang === 'tr' ? 'Hız' : 'Speed'}
                      value={dubSpeed}
                      min={0.7}
                      max={1.3}
                      step={0.05}
                      display={`${dubSpeed.toFixed(2)}x`}
                      onChange={setDubSpeed}
                    />
                  </div>
                  {activeProviderStatus && !activeProviderStatus.configured && (
                    <p className="text-[10px] text-[#FDE68A] bg-[#E5A93C]/10 border border-[#E5A93C]/30 rounded px-2 py-1">
                      {lang === 'tr'
                        ? `Sunucuda ${activeProviderStatus.envKey || 'API anahtarı'} tanımlı değil. Anahtar tarayıcıya gelmez; sunucunun ortam değişkenine eklenir.`
                        : `Set ${activeProviderStatus.envKey || 'the API key'} on the server. Keys never reach the browser.`}
                    </p>
                  )}
                  {cloudVoiceError && (
                    <p className="text-[10px] text-red-600 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-400/40 rounded px-2 py-1">
                      {cloudVoiceError}
                    </p>
                  )}
                </div>
              )}

              {/* Provider-specific settings */}
              {dubProvider === 'clipcut_local' && (
                <div className="space-y-1.5 pt-1 border-t border-cc-border" data-testid="local-tts-settings">
                  <p className="text-[10px] text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 border border-[#2FB37E]/35 rounded px-2 py-1.5 leading-snug">
                    {lang === 'tr'
                      ? 'Bu modeller ücretsizdir ve tamamen tarayıcınızda çalışır; API anahtarı gerekmez. Model ilk kullanımda bir kez indirilir, sonra çevrimdışı da çalışır. Üçü de tek seslidir: konuşmacılar yarım ton ve seed ile ayrılır.'
                      : 'These models are free and run entirely in your browser; no API key. A model downloads once on first use and then works offline. All three have one voice: speakers are told apart by semitones and seed.'}
                  </p>
                  <ul className="space-y-0.5">
                    {BROWSER_TTS_MODELS.map((m) => (
                      <li key={m.id} className="text-[10px] text-cc-secondary leading-snug">
                        <span className="font-medium text-cc-text">{m.name}</span> · {m.sizeMb} MB ·{' '}
                        {lang === 'tr' ? m.noteTr : m.noteEn}
                      </li>
                    ))}
                  </ul>
                  <div className="grid grid-cols-2 gap-1.5">
                    <label className="text-[10px] text-cc-muted space-y-0.5">
                      <span>
                        {lang === 'tr' ? 'Yarım ton' : 'Semitones'}: {localPitch > 0 ? `+${localPitch}` : localPitch}
                      </span>
                      <input
                        type="range"
                        min={-3}
                        max={3}
                        step={0.5}
                        value={localPitch}
                        onChange={(e) => setLocalPitch(Number(e.target.value))}
                        className="w-full accent-[#E5A93C]"
                      />
                    </label>
                    <label className="text-[10px] text-cc-muted space-y-0.5">
                      <span>Seed</span>
                      <input
                        type="number"
                        min={0}
                        step={1}
                        value={localSeed}
                        onChange={(e) => setLocalSeed(Math.max(0, Math.floor(Number(e.target.value) || 0)))}
                        className="w-full bg-cc-surface border border-cc-strong rounded px-1.5 py-0.5 text-[11px] text-cc-text focus:outline-none focus:border-[#E5A93C]"
                      />
                    </label>
                  </div>
                  <p className="text-[9px] text-cc-muted leading-snug">
                    {lang === 'tr'
                      ? 'Yarım ton sesi kalınlaştırır ya da inceltir, satırların süresi değişmez. Seed aynı sesi farklı bir vurguyla okutur. Konuşmacı kartında kendi değerini seçmeyen konuşmacılar bunlardan otomatik ayrılır. Ahenk Cep ağırlıkları CC BY 4.0 (Özgür Güler).'
                      : 'Semitones lower or raise the voice without changing line lengths. Seed reads the same voice with a different intonation. Speakers without their own values on their card are spread out from these automatically. Ahenk Cep weights are CC BY 4.0 (Özgür Güler).'}
                  </p>
                </div>
              )}

              {dubProvider === 'edge' && (
                <div className="space-y-1.5 pt-1 border-t border-cc-border">
                  <span className="text-[10px] text-cc-muted">
                    {lang === 'tr' ? 'Nöral Ses (dublaj diline göre seçilir)' : 'Neural Voice (follows the dub language)'}
                  </span>
                  <select
                    value={edgeVoiceId}
                    onChange={(e) => handlePickEdgeVoice(e.target.value)}
                    className="w-full bg-cc-surface border border-cc-strong rounded px-2 py-1.5 text-[11px] text-cc-text focus:outline-none focus:border-[#E5A93C]"
                  >
                    {EDGE_VOICE_PRESETS.map((v) => (
                      <option key={v.id} value={v.id}>
                        {lang === 'tr' ? v.tr : v.en}
                      </option>
                    ))}
                  </select>
                  <p className="text-[10px] text-cc-muted leading-snug">
                    {lang === 'tr'
                      ? 'API anahtarı olmadan yüksek kaliteli Türkçe (Ahmet / Emel) ve çok dilli nöral dublaj üretir.'
                      : 'Free neural Turkish (Ahmet / Emel) and multilingual dubbing with zero API key setup.'}
                  </p>
                </div>
              )}

              {dubProvider === 'openai' && (
                <div className="space-y-1.5 pt-1 border-t border-cc-border">
                  <span className="text-[10px] text-cc-muted">
                    {lang === 'tr' ? 'OpenAI Ses Karakteri' : 'OpenAI Voice'}
                  </span>
                  <select
                    value={openaiVoiceId}
                    onChange={(e) => setOpenaiVoiceId(e.target.value)}
                    className="w-full bg-cc-surface border border-cc-strong rounded px-2 py-1.5 text-[11px] text-cc-text focus:outline-none focus:border-[#E5A93C]"
                  >
                    {OPENAI_VOICE_PRESETS.map((v) => (
                      <option key={v.id} value={v.id}>
                        {lang === 'tr' ? v.tr : v.en}
                      </option>
                    ))}
                  </select>
                  {!providerStatuses.find((p) => p.id === 'openai')?.configured && (
                    <p className="text-[10px] text-[#FDE68A] bg-[#E5A93C]/10 border border-[#E5A93C]/30 rounded px-2 py-1">
                      {lang === 'tr'
                        ? 'Sunucuda OPENAI_API_KEY tanımlı değil (Settings > Secrets).'
                        : 'Set OPENAI_API_KEY in server Settings > Secrets.'}
                    </p>
                  )}
                </div>
              )}

              {dubProvider === 'gemini' && (
                <div className="space-y-2 pt-1 border-t border-cc-border">
                  <div className="grid grid-cols-3 gap-1">
                    {(
                      [
                        { id: 'deep' as const, tr: 'Kalın', en: 'Deep' },
                        { id: 'normal' as const, tr: 'Normal', en: 'Normal' },
                        { id: 'bright' as const, tr: 'İnce', en: 'Bright' },
                      ]
                    ).map((tn) => (
                      <button
                        key={tn.id}
                        type="button"
                        onClick={() => setVoTone(tn.id)}
                        className={`py-1 text-[10px] font-medium rounded border transition-colors ${
                          voTone === tn.id
                            ? 'bg-cc-hover border-[#3B82F6] text-cc-text'
                            : 'bg-cc-surface border-cc-border text-cc-muted'
                        }`}
                      >
                        {lang === 'tr' ? tn.tr : tn.en}
                      </button>
                    ))}
                  </div>
                  <select
                    value={voVoice}
                    onChange={(e) => setVoVoice(e.target.value as TtsVoiceName)}
                    className="w-full bg-cc-surface border border-cc-strong rounded px-2 py-1.5 text-[11px] text-cc-text focus:outline-none focus:border-[#3B82F6]"
                  >
                    {VOICES.map((v) => (
                      <option key={v.id} value={v.id}>
                        {lang === 'tr' ? v.tr : v.en}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {dubProvider === 'voxcpm2' && (
                <div className="space-y-2 pt-1 border-t border-cc-border">
                  <div className="space-y-1">
                    <span className="text-[10px] text-cc-muted">
                      {lang === 'tr'
                        ? 'VoxCPM2 Sunucu Adresi (vLLM-Omni / Tünel)'
                        : 'VoxCPM2 Endpoint (vLLM-Omni / Tunnel)'}
                    </span>
                    <input
                      type="text"
                      value={voxcpm2BaseUrl}
                      onChange={(e) => {
                        setVoxcpm2BaseUrl(e.target.value);
                        try {
                          localStorage.setItem('clipcut_voxcpm2_url', e.target.value);
                        } catch {
                          // ignore
                        }
                      }}
                      placeholder="http://127.0.0.1:8000"
                      className="w-full bg-cc-surface border border-cc-strong rounded px-2 py-1 text-[11px] font-mono text-cc-text focus:outline-none focus:border-[#E5A93C]"
                    />
                  </div>
                  <div className="flex items-center gap-1.5">
                    <input
                      ref={refAudioInputRef}
                      type="file"
                      accept="audio/*"
                      className="hidden"
                      onChange={(e) => handleUploadInlineRefAudio(e.target.files?.[0] ?? null)}
                    />
                    <button
                      type="button"
                      onClick={() => refAudioInputRef.current?.click()}
                      className="flex-1 flex items-center justify-center gap-1 py-1.5 px-2 text-[10px] font-medium bg-cc-subtle hover:bg-cc-subtle border border-cc-strong text-cc-secondary rounded truncate"
                    >
                      <Upload className="w-3 h-3 text-amber-600 dark:text-amber-400 shrink-0" />
                      <span className="truncate">
                        {refAudioName
                          ? refAudioName
                          : lang === 'tr'
                            ? 'Ses Klonlama Referansı (Opsiyonel)'
                            : 'Voice Clone Ref Audio (Optional)'}
                      </span>
                    </button>
                    {refAudioBase64 && (
                      <button
                        type="button"
                        onClick={() => {
                          setRefAudioBase64('');
                          setRefAudioName('');
                        }}
                        className="p-1.5 bg-rose-50 dark:bg-rose-950/50 border border-[#5C242B] text-rose-700 dark:text-rose-300 rounded"
                        title={lang === 'tr' ? 'Referansı Kaldır' : 'Remove Reference'}
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                  <p className="text-[10px] text-cc-muted leading-snug">
                    {lang === 'tr'
                      ? 'VoxCPM2 duygu komutlarını "(duygu) metin" şeklinde doğal işler. Başlatma: vllm serve openbmb/VoxCPM2 --omni --port 8000'
                      : 'VoxCPM2 natively renders emotion via "(emotion) text" + zero-shot ref_audio cloning.'}
                  </p>
                </div>
              )}

              {dubProvider === 'elevenlabs' && (
                <div className="space-y-2 pt-1 border-t border-cc-border">
                  <div className="grid grid-cols-2 gap-2">
                    <SliderRow
                      label={lang === 'tr' ? 'Kararlılık' : 'Stability'}
                      value={elevenStability}
                      min={0}
                      max={1}
                      step={0.05}
                      display={elevenStability.toFixed(2)}
                      onChange={setElevenStability}
                    />
                    <SliderRow
                      label={lang === 'tr' ? 'Benzerlik' : 'Similarity'}
                      value={elevenSimilarity}
                      min={0}
                      max={1}
                      step={0.05}
                      display={elevenSimilarity.toFixed(2)}
                      onChange={setElevenSimilarity}
                    />
                    <SliderRow
                      label={lang === 'tr' ? 'Duygu Vurgusu' : 'Style'}
                      value={elevenStyle}
                      min={0}
                      max={1}
                      step={0.05}
                      display={elevenStyle.toFixed(2)}
                      onChange={setElevenStyle}
                    />
                    {/^eleven_v[4-9]/.test(dubModel) && (
                      <SliderRow
                        label={lang === 'tr' ? 'Klon Gücü' : 'Clone Strength'}
                        value={elevenCloneStrength}
                        min={0}
                        max={1}
                        step={0.05}
                        display={elevenCloneStrength.toFixed(2)}
                        onChange={setElevenCloneStrength}
                      />
                    )}
                  </div>
                  <label className="flex items-center gap-1.5 text-[10.5px] text-cc-secondary">
                    <input
                      type="checkbox"
                      checked={elevenSpeakerBoost}
                      onChange={(e) => setElevenSpeakerBoost(e.target.checked)}
                    />
                    {lang === 'tr' ? 'Konuşmacı güçlendirme (sese daha yakın)' : 'Speaker boost (closer to the voice)'}
                  </label>
                  <p className="text-[10px] text-cc-muted leading-snug">
                    {lang === 'tr'
                      ? 'v3 ve v4 modellerinde seçili duygu [excited], [whispers] gibi ses etiketi olarak gönderilir.'
                      : 'On v3 and v4 the selected emotion is sent as an audio tag such as [excited].'}
                  </p>
                  {activeProviderStatus?.configured && (
                    <ElevenLabsVoiceLab
                      lang={lang}
                      provider="elevenlabs"
                      capabilities={activeProviderStatus.capabilities}
                      currentVoiceId={currentCloudVoiceId}
                      selectedClip={selectedClip}
                      assets={assets}
                      onVoiceCreated={(voice) => {
                        setElevenCustomId('');
                        setElevenVoiceId(voice.voiceId);
                        setCloudVoices((prev) => ({
                          ...prev,
                          elevenlabs: [
                            { id: voice.voiceId, name: voice.name, isCustom: true },
                            ...(prev.elevenlabs ?? []).filter((v) => v.id !== voice.voiceId),
                          ],
                        }));
                      }}
                      onRegisterAudio={onRegisterGeneratedAudio}
                      onAddToTimeline={({ blob, title, spokenText }) =>
                        onAddVoiceoverToTimeline?.({ wavBlob: blob, title, spokenText, syncCaptions: false })
                      }
                    />
                  )}
                </div>
              )}

              {dubProvider === 'fishaudio' && (
                <p className="text-[10px] text-cc-muted leading-snug">
                  {lang === 'tr'
                    ? 'Seçili duygu [excited], [whisper], [sad] gibi Fish Audio etiketlerine otomatik dönüştürülür.'
                    : 'Selected emotion maps to native Fish Audio tags like [excited], [whisper], [sad].'}
                </p>
              )}
            </div>

            {/* FULL-TRANSCRIPT TIME-ALIGNED DUBBING CARD */}
            {onDubFullTranscript && (
              <div className="bg-cc-surface border border-[#E5A93C]/50 rounded-md p-3 space-y-2.5">
                <div className="space-y-0.5">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-amber-600 dark:text-amber-400">
                    {lang === 'tr' ? 'TÜM TRANSKRİPTİ DUBLAJLA' : 'DUB FULL TRANSCRIPT'}
                  </p>
                  <p className="text-[11px] text-cc-muted leading-snug">
                    {lang === 'tr'
                      ? 'Her cümleyi zaman koduna kilitleyerek seçili motor ve duyguyla tüm transkripti/çeviriyi A1 kanalına dublajlar.'
                      : 'Dubs every sentence locked to its video timestamp onto Track A1 using the selected engine & emotion.'}
                  </p>
                </div>

                {/* Source selector: Original Transcript vs Translation */}
                <div className="grid grid-cols-2 gap-1 bg-cc-surface border border-cc-border rounded p-0.5">
                  <button
                    type="button"
                    onClick={() => setDubSource('original')}
                    className={`py-1 px-1.5 text-[11px] font-medium rounded transition-colors ${
                      dubSource === 'original' ? 'bg-cc-hover text-cc-text' : 'text-cc-muted'
                    }`}
                  >
                    {lang === 'tr'
                      ? `Transkript (${captionsCount})`
                      : `Transcript (${captionsCount})`}
                  </button>
                  <button
                    type="button"
                    disabled={translatedCaptionsCount === 0}
                    onClick={() => setDubSource('translation')}
                    className={`py-1 px-1.5 text-[11px] font-medium rounded transition-colors disabled:opacity-40 ${
                      dubSource === 'translation' ? 'bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300' : 'text-cc-muted'
                    }`}
                  >
                    {lang === 'tr'
                      ? `Çeviri (${translatedCaptionsCount})`
                      : `Translation (${translatedCaptionsCount})`}
                  </button>
                </div>

                {(wrongLangSpeakers.length > 0 || localVoiceWrongLang) && (
                  <div className="rounded border border-[#E5A93C]/50 bg-amber-50 dark:bg-amber-950/30 p-2 space-y-1.5">
                    {localVoiceWrongLang && (
                      <p className="text-[10.5px] text-cc-text leading-snug">
                        {lang === 'tr'
                          ? `Seçili yerel ses yalnızca Türkçe okur. ${dubLangLabel} dublaj için Edge gibi başka bir motor seçin.`
                          : `The selected local voice only reads Turkish. Choose another engine, such as Edge, for a dub in ${dubLangLabel}.`}
                      </p>
                    )}
                    {wrongLangSpeakers.length > 0 && (
                      <>
                        <p className="text-[10.5px] text-cc-text leading-snug">
                          {lang === 'tr'
                            ? `Şu konuşmacılara atanan ses başka bir dilin sesi (dublaj dili: ${dubLangLabel}): ${wrongLangSpeakers.map((s) => s.name).join(', ')}.`
                            : `These speakers have a voice of another language (dub language: ${dubLangLabel}): ${wrongLangSpeakers.map((s) => s.name).join(', ')}.`}
                        </p>
                        <button
                          type="button"
                          onClick={() => wrongLangSpeakers.forEach((s) => handleAssignSpeakerVoice(s.id, 'auto'))}
                          className="px-2 py-1 text-[10.5px] font-medium rounded border bg-cc-surface border-cc-strong text-cc-secondary hover:bg-cc-hover"
                        >
                          {lang === 'tr' ? 'Bu sesleri Otomatik yap' : 'Set these voices to Auto'}
                        </button>
                      </>
                    )}
                  </div>
                )}

                {/* Original video audio handling: Mute | Duck 15% | Keep */}
                <div className="space-y-1">
                  <span className="text-[10px] text-cc-muted">
                    {lang === 'tr' ? 'Orijinal Video Sesi' : 'Original Video Audio'}
                  </span>
                  <div className="grid grid-cols-3 gap-1">
                    {(
                      [
                        { id: 'mute' as const, tr: 'Sustur', en: 'Mute' },
                        { id: 'duck' as const, tr: 'Kıs (%15)', en: 'Duck 15%' },
                        { id: 'keep' as const, tr: 'Koru', en: 'Keep' },
                      ]
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setDubOriginalAudio(opt.id)}
                        className={`py-1 text-[10px] font-medium rounded border transition-colors ${
                          dubOriginalAudio === opt.id
                            ? 'bg-cc-hover border-[#E5A93C] text-cc-text'
                            : 'bg-cc-surface border-cc-border text-cc-muted'
                        }`}
                      >
                        {lang === 'tr' ? opt.tr : opt.en}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Per-speaker voice assignment, tone & video voice cloning directly inside Dubbing tab */}
                <div className="space-y-1.5 pt-1 border-t border-cc-border">
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="text-[10px] font-semibold text-cc-secondary flex items-center gap-1">
                      <Users className="w-3 h-3 text-amber-600 dark:text-amber-400" />
                      {lang === 'tr'
                        ? `Konuşmacı Ses & Ton (${speakers.length})`
                        : `Speaker Voices & Tone (${speakers.length})`}
                    </span>
                    <div className="flex items-center gap-1 shrink-0">
                      <select
                        value={diarizeCount}
                        onChange={(e) => setDiarizeCount(parseInt(e.target.value, 10))}
                        title={lang === 'tr' ? 'Konuşmacı sayısı' : 'Speaker count'}
                        className="bg-cc-canvas border border-cc-strong rounded px-1 py-0.5 text-[9.5px] text-cc-text"
                      >
                        <option value={0}>{lang === 'tr' ? 'Oto' : 'Auto'}</option>
                        <option value={1}>1</option>
                        <option value={2}>2</option>
                        <option value={3}>3</option>
                        <option value={4}>4</option>
                        <option value={5}>5</option>
                        <option value={6}>6</option>
                      </select>
                      <button
                        type="button"
                        disabled={isDiarizing || captionsCount === 0}
                        onClick={() => onRunDiarization(diarizeCount)}
                        className="px-1.5 py-0.5 text-[10px] font-medium rounded bg-amber-500/15 border border-amber-500/40 text-amber-600 dark:text-amber-400 hover:bg-amber-500/25 disabled:opacity-40"
                      >
                        {isDiarizing
                          ? lang === 'tr'
                            ? 'Ayrılıyor...'
                            : 'Detecting...'
                          : lang === 'tr'
                            ? 'Ayır'
                            : 'Detect'}
                      </button>
                    </div>
                  </div>
                  {speakers.length === 0 && (
                    <p className="text-[10px] text-cc-muted leading-snug">
                      {lang === 'tr'
                        ? 'Sesleri konuşmacılara ayırmak için kişi sayısını seçip "Ayır" butonuna basın; ardından her konuşmacıya ayrı ses ve ton atayabilirsiniz.'
                        : 'Choose speaker count and click Detect to separate voices and assign a custom voice & tone per speaker.'}
                    </p>
                  )}
                  {speakers.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2 text-[10px] text-cc-muted">
                        <span className="min-w-0 truncate">
                          {listableVoiceProviders.length === 0
                            ? lang === 'tr'
                              ? 'Hesap sesleri için sunucuya bir ses sağlayıcı anahtarı ekleyin.'
                              : 'Add a voice provider key on the server to list account voices.'
                            : lang === 'tr'
                              ? `Hesap sesleri: ${voicePickerGroups.reduce((n, g) => n + g.voices.length, 0)} (klonlar dahil)`
                              : `Account voices: ${voicePickerGroups.reduce((n, g) => n + g.voices.length, 0)} (clones included)`}
                        </span>
                        {listableVoiceProviders.length > 0 && (
                          <button
                            type="button"
                            onClick={handleReloadAllVoiceLists}
                            disabled={anyVoiceListLoading}
                            className="shrink-0 text-cc-accent-ink hover:underline disabled:opacity-50"
                          >
                            {anyVoiceListLoading
                              ? lang === 'tr'
                                ? 'Yükleniyor…'
                                : 'Loading…'
                              : lang === 'tr'
                                ? 'Ses listelerini yenile'
                                : 'Reload voice lists'}
                          </button>
                        )}
                      </div>
                      {speakers.map((spk) => renderSpeakerVoiceCard(spk))}
                      {speakerPreviewError && (
                        <p className="text-[10px] text-red-600 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-400/40 rounded px-2 py-1">
                          {speakerPreviewError}
                        </p>
                      )}
                    </div>
                  )}
                  {speakers.length > 1 && (
                    <label className="flex items-center gap-1.5 text-[10.5px] text-cc-secondary cursor-pointer pt-0.5">
                      <input
                        type="checkbox"
                        checked={dubAutoMultiSpeaker}
                        onChange={(e) => setDubAutoMultiSpeaker(e.target.checked)}
                        className="accent-[#E5A93C]"
                      />
                      {lang === 'tr'
                        ? `${speakers.length} konuşmacıya otomatik ayrı ses uygula`
                        : `Auto-assign distinct voices to ${speakers.length} speakers`}
                    </label>
                  )}
                </div>

                {/* Per-Segment Voice & Tone Assignment */}
                {dubSegments.length > 0 && (
                  <div className="space-y-1.5 pt-1 border-t border-cc-border">
                    <div className="flex items-center justify-between gap-1.5">
                      <button
                        type="button"
                        onClick={() => setDubSegmentsExpanded((v) => !v)}
                        className="flex items-center gap-1 text-[10px] font-semibold text-cc-secondary hover:text-cc-text transition-colors"
                      >
                        <ChevronRight
                          className={`w-3 h-3 text-cc-muted transition-transform ${
                            dubSegmentsExpanded ? 'rotate-90' : ''
                          }`}
                        />
                        {lang === 'tr'
                          ? `Segment Bazlı Ses & Ton (${dubSegments.length})`
                          : `Per-Segment Voice & Tone (${dubSegments.length})`}
                        {dubOverrideCount > 0 && (
                          <span className="ml-1 px-1 py-0.2 rounded bg-amber-500/20 text-amber-600 dark:text-amber-400 font-mono text-[9px]">
                            {dubOverrideCount}
                          </span>
                        )}
                      </button>
                      {dubOverrideCount > 0 && (
                        <button
                          type="button"
                          onClick={() => setDubSegmentOverrides({})}
                          className="text-[9.5px] text-cc-muted hover:text-rose-500"
                        >
                          {lang === 'tr' ? 'Sıfırla' : 'Reset'}
                        </button>
                      )}
                    </div>

                    {dubSegmentsExpanded && (
                      <div className="max-h-64 overflow-y-auto space-y-1.5 pr-0.5">
                        {dubSegments.map((seg) => {
                          const ov = dubSegmentOverrides[seg.index];
                          const spk = seg.speakerId
                            ? speakers.find((s) => s.id === seg.speakerId)
                            : undefined;
                          const hasCustom = Boolean(
                            ov?.provider || ov?.voiceId || ov?.emotion || ov?.tone
                          );
                          return (
                            <div
                              key={seg.index}
                              className={`rounded border p-1.5 space-y-1 ${
                                hasCustom
                                  ? 'bg-amber-50/40 dark:bg-amber-950/20 border-[#E5A93C]/50'
                                  : 'bg-cc-canvas border-cc-border'
                              }`}
                            >
                              <div className="flex items-center gap-1.5 min-w-0">
                                <button
                                  type="button"
                                  onClick={() => onSeek?.(seg.startTime)}
                                  className="text-[9.5px] font-mono tabular-nums text-cc-muted hover:text-cc-accent-ink shrink-0"
                                >
                                  #{seg.index + 1} · {formatTimecode(seg.startTime, 30)}
                                </button>
                                {spk && (
                                  <span
                                    className="inline-flex items-center gap-1 text-[9.5px] font-medium truncate shrink-0"
                                    style={{ color: spk.color }}
                                  >
                                    <span
                                      className="w-1.5 h-1.5 rounded-full"
                                      style={{ backgroundColor: spk.color }}
                                    />
                                    {spk.name}
                                  </span>
                                )}
                              </div>
                              <p className="text-[10.5px] text-cc-text leading-snug line-clamp-2">
                                {seg.text}
                              </p>
                              <div className="grid grid-cols-3 gap-1">
                                <select
                                  value={getSegmentVoiceKey(ov)}
                                  onChange={(e) => handleAssignSegmentVoice(seg.index, e.target.value)}
                                  title={lang === 'tr' ? 'Bu segment için özel ses' : 'Custom voice for segment'}
                                  className="w-full bg-cc-surface border border-cc-strong rounded px-1 py-0.5 text-[9.5px] text-cc-secondary focus:outline-none focus:border-[#E5A93C]"
                                >
                                  <option value="default">
                                    {lang === 'tr' ? 'Ses: Vars.' : 'Voice: Def.'}
                                  </option>
                                  {renderLineVoiceOptions(getSegmentVoiceKey(ov))}
                                </select>

                                <select
                                  value={ov?.emotion ?? ''}
                                  onChange={(e) =>
                                    patchDubSegmentOverride(seg.index, {
                                      emotion: (e.target.value || undefined) as DubEmotionId | undefined,
                                    })
                                  }
                                  title={lang === 'tr' ? 'Bu segment için duygu/ton' : 'Segment emotion/tone'}
                                  className="w-full bg-cc-surface border border-cc-strong rounded px-1 py-0.5 text-[9.5px] text-cc-secondary focus:outline-none focus:border-[#E5A93C]"
                                >
                                  <option value="">
                                    {lang === 'tr' ? 'Ton: Vars.' : 'Tone: Def.'}
                                  </option>
                                  {DUB_EMOTIONS.map((em) => (
                                    <option key={em.id} value={em.id}>
                                      {lang === 'tr' ? em.tr : em.en}
                                    </option>
                                  ))}
                                </select>

                                <select
                                  value={ov?.tone ?? ''}
                                  onChange={(e) =>
                                    patchDubSegmentOverride(seg.index, {
                                      tone: (e.target.value || undefined) as DubTonePreset | undefined,
                                    })
                                  }
                                  title={lang === 'tr' ? 'Bu segment için ses perdesi' : 'Segment pitch'}
                                  className="w-full bg-cc-surface border border-cc-strong rounded px-1 py-0.5 text-[9.5px] text-cc-secondary focus:outline-none focus:border-[#E5A93C]"
                                >
                                  <option value="">
                                    {lang === 'tr' ? 'Perde: Oto' : 'Pitch: Auto'}
                                  </option>
                                  <option value="deep">{lang === 'tr' ? 'Pes' : 'Deep'}</option>
                                  <option value="normal">{lang === 'tr' ? 'Normal' : 'Normal'}</option>
                                  <option value="bright">{lang === 'tr' ? 'Parlak' : 'Bright'}</option>
                                </select>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={
                      isDubbingTranscript ||
                      (dubSource === 'original' ? captionsCount === 0 : translatedCaptionsCount === 0)
                    }
                    onClick={() =>
                      onDubFullTranscript({
                        ...buildCurrentDubOptions(),
                        genericVoicePool: isGenericVoiceProvider(dubProvider)
                          ? (cloudVoices[dubProvider] ?? []).slice(0, 40).map((v) => v.id)
                          : undefined,
                        genericVoiceGenders: Object.fromEntries(
                          (cloudVoices[dubProvider] ?? []).map((v) => [v.id, v.gender])
                        ),
                        source: dubSource,
                        autoMultiSpeaker: dubAutoMultiSpeaker,
                        originalAudioHandling: dubOriginalAudio,
                        segmentOverrides: dubOverrideCount > 0 ? dubSegmentOverrides : undefined,
                      })
                    }
                    className="flex-1 flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-semibold bg-[#E5A93C] hover:bg-[#F5C15C] disabled:opacity-40 text-[#09090B] rounded-md transition-colors"
                  >
                    {isDubbingTranscript ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <AudioLines className="w-3.5 h-3.5" />
                    )}
                    {isDubbingTranscript
                      ? lang === 'tr'
                        ? 'Dublaj Üretiliyor...'
                        : 'Dubbing Transcript...'
                      : lang === 'tr'
                        ? `Tümünü Dublajla (${dubProvider})`
                        : `Dub All Lines (${dubProvider})`}
                  </button>
                  {isDubbingTranscript && onCancelFullTranscriptDub && (
                    <button
                      type="button"
                      onClick={onCancelFullTranscriptDub}
                      className="px-2.5 py-2 text-[11px] font-medium bg-rose-50 dark:bg-rose-950/50 hover:bg-rose-50 dark:bg-rose-950/50 border border-[#5C242B] text-rose-700 dark:text-rose-300 rounded-md"
                    >
                      {lang === 'tr' ? 'İptal' : 'Cancel'}
                    </button>
                  )}
                </div>

                {isDubbingTranscript && dubbingProgress && (
                  <div className="space-y-1 bg-cc-surface border border-cc-border rounded p-2">
                    <div className="flex items-center justify-between text-[10px] text-cc-secondary">
                      <span className="truncate">{dubbingProgress.stage}</span>
                      <span className="font-mono tabular-nums text-amber-600 dark:text-amber-400 shrink-0 ml-1">
                        {Math.round(
                          (dubbingProgress.completed / Math.max(1, dubbingProgress.total)) * 100
                        )}
                        %
                      </span>
                    </div>
                    <div className="h-1 bg-cc-subtle rounded overflow-hidden">
                      <div
                        className="h-full bg-[#E5A93C] transition-all duration-200"
                        style={{
                          width: `${Math.max(
                            6,
                            Math.round(
                              (dubbingProgress.completed / Math.max(1, dubbingProgress.total)) * 100
                            )
                          )}%`,
                        }}
                      />
                    </div>
                    {dubbingProgress.currentText && (
                      <p className="text-[10px] text-cc-muted truncate">
                        “{dubbingProgress.currentText}”
                      </p>
                    )}
                  </div>
                )}

                {dubbingError && (
                  <p className="text-[11px] text-rose-700 dark:text-rose-300 bg-[#E5484D]/10 border border-[#E5484D]/35 rounded px-2 py-1.5">
                    {dubbingError}
                  </p>
                )}

                {dubbedPreviewUrl && !isDubbingTranscript && (
                  <div className="bg-cc-surface border border-[#2FB37E]/40 rounded p-2 space-y-1.5">
                    <div className="flex items-center justify-between gap-1 text-[10px]">
                      <span className="text-emerald-700 dark:text-emerald-300 font-medium truncate">
                        {dubbedMeta || (lang === 'tr' ? 'A1 Dublaj Hazır' : 'A1 Dub Ready')}
                      </span>
                      <a
                        href={dubbedPreviewUrl}
                        download={`ClipCut_Dublaj_${dubProvider}.wav`}
                        className="inline-flex items-center gap-0.5 px-1.5 py-0.5 bg-cc-subtle border border-cc-strong text-cc-secondary rounded shrink-0"
                      >
                        <Download className="w-2.5 h-2.5" />
                        WAV
                      </a>
                    </div>
                    <audio src={dubbedPreviewUrl} controls className="w-full h-7" />
                  </div>
                )}

                {dubTrack && clips && onReadDubLine && onApplyDubReadings && (
                  <DubLineEditor
                    lang={lang}
                    track={dubTrack}
                    clips={clips}
                    captions={dubTrackCaptions}
                    speakers={speakers}
                    dubUrl={assets.find((a) => a.id === dubTrack.assetId)?.url}
                    disabled={isDubbingTranscript}
                    fallbackRefAudio={refAudioBase64 || undefined}
                    formatTime={(sec) => formatTimecode(sec, 30)}
                    renderVoiceOptions={renderLineVoiceOptions}
                    onSeek={onSeek}
                    onRead={onReadDubLine}
                    onApply={onApplyDubReadings}
                  />
                )}
              </div>
            )}

            {/* CUSTOM SCRIPT DUBBING CARD */}
            <div className="bg-cc-surface border border-cc-border rounded-md p-3 space-y-2.5">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-cc-muted">
                {lang === 'tr' ? 'SERBEST METİN DUBLAJI' : 'CUSTOM SCRIPT DUBBING'}
              </p>

              {/* Single vs Dual Speaker (Gemini) */}
              {dubProvider === 'gemini' && (
                <div className="space-y-2">
                  <div className="grid grid-cols-2 gap-1 bg-cc-surface border border-cc-border rounded p-0.5">
                    <button
                      type="button"
                      onClick={() => setVoMode('single')}
                      className={`flex items-center justify-center gap-1 py-1 text-[11px] font-medium rounded transition-colors ${
                        voMode === 'single' ? 'bg-cc-hover text-cc-text' : 'text-cc-muted'
                      }`}
                    >
                      <Volume2 className="w-3 h-3" />
                      {lang === 'tr' ? 'Tek Konuşmacı' : 'Single'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setVoMode('dual')}
                      className={`flex items-center justify-center gap-1 py-1 text-[11px] font-medium rounded transition-colors ${
                        voMode === 'dual' ? 'bg-cc-hover text-cc-text' : 'text-cc-muted'
                      }`}
                    >
                      <Users className="w-3 h-3" />
                      {lang === 'tr' ? 'Çift (Podcast)' : 'Dual'}
                    </button>
                  </div>
                  {voMode === 'dual' && (
                    <select
                      value={voSecondVoice}
                      onChange={(e) => setVoSecondVoice(e.target.value as TtsVoiceName)}
                      className="w-full bg-cc-surface border border-cc-strong rounded px-2 py-1.5 text-[11px] text-cc-text focus:outline-none focus:border-[#3B82F6]"
                    >
                      {VOICES.map((v) => (
                        <option key={v.id} value={v.id}>
                          {lang === 'tr' ? `2. Ses · ${v.tr}` : `Voice 2 · ${v.en}`}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              )}

              {/* Quick Fill from Transcript or Translation */}
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={!existingTranscriptText.trim()}
                  onClick={() => {
                    setVoText(existingTranscriptText.trim());
                    setDubSource('original');
                  }}
                  className="flex-1 flex items-center justify-center gap-1 py-1 px-2 text-[10px] font-medium bg-cc-subtle hover:bg-cc-hover disabled:opacity-40 border border-cc-border text-cc-secondary rounded"
                >
                  <FileText className="w-3 h-3 text-amber-600 dark:text-amber-400" />
                  {lang === 'tr' ? 'Transkripti Al' : 'Use Transcript'}
                </button>
                <button
                  type="button"
                  disabled={!existingTranslationText.trim()}
                  onClick={() => {
                    setVoText(existingTranslationText.trim());
                    setDubSource('translation');
                  }}
                  className="flex-1 flex items-center justify-center gap-1 py-1 px-2 text-[10px] font-medium bg-cc-subtle hover:bg-cc-hover disabled:opacity-40 border border-cc-border text-sky-700 dark:text-sky-300 rounded"
                >
                  <Languages className="w-3 h-3 text-cc-accent-ink" />
                  {lang === 'tr' ? 'Çeviriyi Al' : 'Use Translation'}
                </button>
              </div>

              <textarea
                rows={3}
                value={voText}
                onChange={(e) => setVoText(e.target.value)}
                placeholder={
                  lang === 'tr'
                    ? 'Dublaj metnini yazın veya yukarıdan transkripti alın...'
                    : 'Type dubbing script or load from transcript above...'
                }
                className="w-full bg-cc-surface border border-cc-strong focus:border-[#3B82F6] rounded p-2.5 text-xs text-cc-text placeholder:text-cc-muted focus:outline-none resize-none"
              />

              {dubProvider === 'gemini' && voMode === 'dual' && (
                <textarea
                  rows={2}
                  value={voSecondText}
                  onChange={(e) => setVoSecondText(e.target.value)}
                  placeholder={lang === 'tr' ? '2. konuşmacı yanıtı...' : 'Speaker 2 response...'}
                  className="w-full bg-cc-surface border border-cc-strong focus:border-[#3B82F6] rounded p-2 text-xs text-cc-text placeholder:text-cc-muted focus:outline-none resize-none"
                />
              )}

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleBrowserSpeak}
                  className="flex items-center justify-center gap-1 px-2.5 py-2 text-[11px] font-medium bg-cc-subtle hover:bg-cc-hover border border-cc-border text-cc-secondary rounded-md"
                >
                  {voBrowserSpeaking ? (
                    <Square className="w-3 h-3 fill-current text-[#E5484D]" />
                  ) : (
                    <Play className="w-3 h-3 fill-current" />
                  )}
                  {lang === 'tr' ? 'Dinle' : 'Preview'}
                </button>
                <button
                  type="button"
                  disabled={voGenerating}
                  onClick={() => void handleGenerateInlineVoiceover()}
                  className="clipcut-primary-btn flex-1 flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-semibold bg-[#2563EB] hover:bg-[#3B82F6] disabled:opacity-45 text-white rounded-md transition-colors"
                >
                  {voGenerating ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <AudioLines className="w-3.5 h-3.5" />
                  )}
                  {voGenerating
                    ? lang === 'tr'
                      ? 'Üretiliyor...'
                      : 'Generating...'
                    : lang === 'tr'
                      ? 'Dublaj Üret'
                      : 'Generate Dub'}
                </button>
              </div>

              {voError && (
                <p className="text-[11px] text-rose-700 dark:text-rose-300 bg-[#E5484D]/10 border border-[#E5484D]/35 rounded px-2 py-1.5">
                  {voError}
                </p>
              )}

              {voUrl && voBlob && (
                <div className="bg-cc-surface border border-[#3B82F6]/50 rounded p-2.5 space-y-2">
                  <audio src={voUrl} controls className="w-full h-8" />
                  <label className="flex items-center gap-1.5 text-[11px] text-cc-secondary cursor-pointer">
                    <input
                      type="checkbox"
                      checked={voSyncCaptions}
                      onChange={(e) => setVoSyncCaptions(e.target.checked)}
                      className="accent-[#3B82F6]"
                    />
                    {lang === 'tr' ? 'Altyazıyı otomatik senkronla' : 'Auto-sync captions'}
                  </label>
                  <div className="flex items-center gap-1.5">
                    <a
                      href={voUrl}
                      download={`ClipCut_Dublaj_${dubProvider}.${voBlob.type.includes('mpeg') ? 'mp3' : 'wav'}`}
                      className="flex items-center justify-center gap-1 px-2.5 py-1.5 text-[11px] bg-cc-subtle border border-cc-strong text-cc-secondary rounded"
                    >
                      <Download className="w-3 h-3" />
                      {voBlob.type.includes('mpeg') ? 'MP3' : 'WAV'}
                    </a>
                    <button
                      type="button"
                      onClick={() => void handleInsertVoiceover()}
                      className="flex-1 flex items-center justify-center gap-1 py-1.5 text-[11px] font-semibold bg-[#E5A93C] hover:bg-[#F5C15C] text-[#09090B] rounded"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      {lang === 'tr' ? 'A1 Kanalına Ekle' : 'Add to Track A1'}
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Microphone Recording & Live Dictation */}
            <div className="bg-cc-surface border border-cc-border rounded-md p-3 space-y-2.5">
              <p className="text-[11px] font-semibold text-cc-text">
                {lang === 'tr' ? 'Mikrofon Kaydı & Canlı Dikte' : 'Microphone & Live Dictation'}
              </p>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={onToggleMicRecord}
                  className={`flex items-center justify-center gap-1.5 py-2 px-2 text-xs font-medium rounded border transition-colors ${
                    isRecordingMic
                      ? 'bg-[#E5484D] border-[#E5484D] text-white'
                      : 'bg-cc-subtle hover:bg-cc-hover border-cc-strong text-cc-text'
                  }`}
                >
                  {isRecordingMic ? (
                    <>
                      <Square className="w-3 h-3 fill-current" />
                      {`${micRecordSeconds.toFixed(1)}s`}
                    </>
                  ) : (
                    <>
                      <Mic className="w-3.5 h-3.5 text-[#E5484D]" />
                      {lang === 'tr' ? 'Mikrofon Kayıt' : 'Mic Record'}
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={onToggleLiveDictate}
                  className={`flex items-center justify-center gap-1.5 py-2 px-2 text-xs font-medium rounded border transition-colors ${
                    isLiveDictating
                      ? 'bg-[#E5484D]/20 border-[#E5484D] text-rose-700 dark:text-rose-300'
                      : 'bg-cc-subtle hover:bg-cc-hover border-cc-strong text-cc-text'
                  }`}
                >
                  {isLiveDictating ? (
                    <MicOff className="w-3.5 h-3.5" />
                  ) : (
                    <Mic className="w-3.5 h-3.5 text-cc-accent-ink" />
                  )}
                  {isLiveDictating ? t(lang, 'stopDictate') : t(lang, 'liveDictateLocal')}
                </button>
              </div>

              {isRecordingMic && (
                <div className="space-y-1">
                  <div className="h-1.5 bg-cc-canvas rounded-full overflow-hidden">
                    <div
                      className="h-full bg-[#E5484D] transition-all duration-75"
                      style={{
                        width: `${Math.min(100, Math.max(6, Math.round(micInputLevel * 100)))}%`,
                      }}
                    />
                  </div>
                  <p className="text-[10px] font-mono text-rose-700 dark:text-rose-300">
                    {lang === 'tr' ? 'REC · A1 kanalına kaydediliyor...' : 'REC · Recording to A1...'}
                  </p>
                </div>
              )}

              <label className="flex items-center gap-1.5 text-[11px] text-cc-muted cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoTranscribeAfterRecord}
                  onChange={onToggleAutoTranscribeAfterRecord}
                  className="accent-[#E5A93C]"
                />
                {lang === 'tr'
                  ? 'Kayıt bitince otomatik yazıya dök'
                  : 'Auto-transcribe when recording stops'}
              </label>
            </div>
          </div>
        )}

        {/* ==================== TAB 3: GEÇİŞLER (DEDICATED TRANSITIONS TAB — START / END / BOTH) ==================== */}
        {activeTab === 'transitions' &&
          (() => {
            const getLabel = (trId: TransitionType) => {
              const found = TRANSITION_OPTIONS.find((o) => o.id === trId);
              if (!found) return trId;
              return lang === 'tr' ? found.labelTr : found.labelEn;
            };
            const filteredTransitions =
              transitionCategory === 'all'
                ? TRANSITION_OPTIONS
                : TRANSITION_OPTIONS.filter(
                    (o) => o.id === 'none' || o.category === transitionCategory
                  );

            if (!selectedClip || selectedClip.type === 'audio') {
              return (
                <div className="bg-cc-surface border border-cc-border rounded-md p-5 text-center space-y-2">
                  <Sparkles className="w-5 h-5 text-amber-600 dark:text-amber-400 mx-auto opacity-80" />
                  <p className="text-xs font-medium text-cc-secondary">
                    {lang === 'tr' ? 'Video Geçişleri' : 'Video Transitions'}
                  </p>
                  <p className="text-[11px] text-cc-muted leading-relaxed">
                    {lang === 'tr'
                      ? 'Giriş veya çıkış geçişi uygulamak için zaman çizelgesinden bir video, görsel, metin veya solid klibi seçin.'
                      : 'Select a video, image, text, or solid clip on the timeline to apply Start (In) and End (Out) transitions.'}
                  </p>
                </div>
              );
            }

            const applyTransitionChoice = (trId: TransitionType) => {
              if (transitionTarget === 'in') {
                onUpdateClip(selectedClip.id, { transitionIn: trId });
              } else if (transitionTarget === 'out') {
                onUpdateClip(selectedClip.id, { transitionOut: trId });
              } else {
                onUpdateClip(selectedClip.id, { transitionIn: trId, transitionOut: trId });
              }
            };

            return (
              <div className="space-y-4">
                {/* Active Selected Clip & Current Start / End Transition Summary */}
                <div className="bg-cc-surface border border-cc-border rounded-md p-3 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-[11px] font-semibold text-cc-text truncate">
                        {selectedClip.name}
                      </p>
                      <p className="text-[10px] font-mono text-cc-muted">
                        {selectedClip.trackId} · {selectedClip.duration.toFixed(1)}s
                      </p>
                    </div>
                    {(selectedClip.transitionIn !== 'none' ||
                      selectedClip.transitionOut !== 'none') && (
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateClip(selectedClip.id, {
                            transitionIn: 'none',
                            transitionOut: 'none',
                            fadeIn: 0,
                            fadeOut: 0,
                          })
                        }
                        className="flex items-center gap-1 px-2 py-1 text-[10px] text-cc-muted hover:text-cc-text bg-cc-subtle border border-cc-strong rounded transition-colors shrink-0"
                      >
                        <RotateCcw className="w-2.5 h-2.5" />
                        {t(lang, 'reset')}
                      </button>
                    )}
                  </div>

                  {/* Visual Clip Endpoints Diagram (Start In <-> End Out) */}
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => setTransitionTarget('in')}
                      className={`p-2 rounded border text-left transition-colors ${
                        transitionTarget === 'in'
                          ? 'bg-amber-50 dark:bg-amber-950/50 border-[#E5A93C] text-white'
                          : 'bg-cc-surface border-cc-border text-cc-muted hover:border-[#3A3A46]'
                      }`}
                    >
                      <div className="flex items-center justify-between text-[9px] font-mono uppercase tracking-wider">
                        <span className="text-amber-600 dark:text-amber-400">
                          {lang === 'tr' ? 'BAŞLANGIÇ (IN)' : 'START (IN)'}
                        </span>
                        {selectedClip.transitionIn !== 'none' && (
                          <span
                            role="button"
                            tabIndex={0}
                            onClick={(e) => {
                              e.stopPropagation();
                              onUpdateClip(selectedClip.id, { transitionIn: 'none' });
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.stopPropagation();
                                onUpdateClip(selectedClip.id, { transitionIn: 'none' });
                              }
                            }}
                            className="text-cc-muted hover:text-rose-700 dark:text-rose-300 px-0.5"
                          >
                            ×
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] font-medium truncate mt-0.5 text-cc-text">
                        {getLabel(selectedClip.transitionIn)}
                      </p>
                    </button>

                    <button
                      type="button"
                      onClick={() => setTransitionTarget('out')}
                      className={`p-2 rounded border text-left transition-colors ${
                        transitionTarget === 'out'
                          ? 'bg-sky-50 dark:bg-sky-950/50 border-[#38BDF8] text-white'
                          : 'bg-cc-surface border-cc-border text-cc-muted hover:border-[#3A3A46]'
                      }`}
                    >
                      <div className="flex items-center justify-between text-[9px] font-mono uppercase tracking-wider">
                        <span className="text-[#38BDF8]">
                          {lang === 'tr' ? 'BİTİŞ (OUT)' : 'END (OUT)'}
                        </span>
                        {selectedClip.transitionOut !== 'none' && (
                          <span
                            role="button"
                            tabIndex={0}
                            onClick={(e) => {
                              e.stopPropagation();
                              onUpdateClip(selectedClip.id, { transitionOut: 'none' });
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.stopPropagation();
                                onUpdateClip(selectedClip.id, { transitionOut: 'none' });
                              }
                            }}
                            className="text-cc-muted hover:text-rose-700 dark:text-rose-300 px-0.5"
                          >
                            ×
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] font-medium truncate mt-0.5 text-cc-text">
                        {getLabel(selectedClip.transitionOut)}
                      </p>
                    </button>
                  </div>

                  {/* Target Application Mode: Start / End / Both Ends */}
                  <div className="grid grid-cols-3 gap-1 bg-cc-surface border border-cc-border rounded p-0.5">
                    {(
                      [
                        { id: 'in' as const, tr: 'Başlangıç', en: 'Start (In)' },
                        { id: 'out' as const, tr: 'Bitiş', en: 'End (Out)' },
                        { id: 'both' as const, tr: 'Her İki Uç', en: 'Both Ends' },
                      ]
                    ).map((mode) => (
                      <button
                        key={mode.id}
                        type="button"
                        onClick={() => setTransitionTarget(mode.id)}
                        className={`py-1 text-[10px] font-medium rounded transition-colors ${
                          transitionTarget === mode.id
                            ? mode.id === 'out'
                              ? 'bg-[#38BDF8] text-[#09090B] font-semibold'
                              : 'bg-[#E5A93C] text-[#09090B] font-semibold'
                            : 'text-cc-muted hover:text-cc-text'
                        }`}
                      >
                        {lang === 'tr' ? mode.tr : mode.en}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Categorized Visual Transition Picker */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[11px] font-semibold text-cc-secondary">
                      {lang === 'tr' ? 'Geçiş Kütüphanesi' : 'Transition Library'}
                    </span>
                    <div className="flex items-center gap-0.5 bg-cc-surface border border-cc-border rounded p-0.5">
                      {(
                        [
                          { id: 'all' as TransitionCategory, tr: 'Tümü', en: 'All' },
                          { id: 'dissolve' as TransitionCategory, tr: 'Erime', en: 'Dissolve' },
                          { id: 'wipe' as TransitionCategory, tr: 'Süpürme', en: 'Wipe' },
                          { id: 'dynamic' as TransitionCategory, tr: 'Dinamik', en: 'Dynamic' },
                        ]
                      ).map((cat) => (
                        <button
                          key={cat.id}
                          type="button"
                          onClick={() => setTransitionCategory(cat.id)}
                          className={`px-1.5 py-0.5 text-[9px] font-medium rounded transition-colors ${
                            transitionCategory === cat.id
                              ? 'bg-cc-hover text-cc-text'
                              : 'text-cc-muted hover:text-cc-text'
                          }`}
                        >
                          {lang === 'tr' ? cat.tr : cat.en}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-1.5">
                    {filteredTransitions.map((tr) => {
                      const activeIn = selectedClip.transitionIn === tr.id;
                      const activeOut = selectedClip.transitionOut === tr.id;
                      const isActiveForTarget =
                        transitionTarget === 'in'
                          ? activeIn
                          : transitionTarget === 'out'
                            ? activeOut
                            : activeIn && activeOut;

                      return (
                        <button
                          key={tr.id}
                          type="button"
                          onClick={() => applyTransitionChoice(tr.id)}
                          className={`p-2 rounded-md border text-left transition-colors flex items-center gap-2 relative ${
                            isActiveForTarget
                              ? transitionTarget === 'out'
                                ? 'bg-sky-50 dark:bg-sky-950/50 border-[#38BDF8] text-white'
                                : 'bg-amber-50 dark:bg-amber-950/50 border-[#E5A93C] text-white'
                              : 'bg-cc-surface border-cc-border text-cc-secondary hover:border-[#3A3A46]'
                          }`}
                        >
                          <TransitionSwatch type={tr.id} />
                          <div className="min-w-0 flex-1">
                            <p className="text-[11px] font-medium truncate">
                              {lang === 'tr' ? tr.labelTr : tr.labelEn}
                            </p>
                            {tr.id !== 'none' && (activeIn || activeOut) && (
                              <div className="flex items-center gap-1 mt-0.5">
                                {activeIn && (
                                  <span className="text-[8px] font-mono font-bold px-1 rounded bg-[#E5A93C] text-[#09090B]">
                                    IN
                                  </span>
                                )}
                                {activeOut && (
                                  <span className="text-[8px] font-mono font-bold px-1 rounded bg-[#38BDF8] text-[#09090B]">
                                    OUT
                                  </span>
                                )}
                              </div>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Transition Duration & Fade Curve */}
                <div className="bg-cc-surface border border-cc-border rounded-md p-3 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold text-cc-text flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                      {lang === 'tr' ? 'Geçiş Süresi & Eğri' : 'Transition Timing & Curve'}
                    </span>
                    <span className="text-[10px] font-mono text-amber-600 dark:text-amber-400">
                      {(selectedClip.transitionDuration ?? 0.55).toFixed(2)}s
                    </span>
                  </div>

                  <SliderRow
                    label={lang === 'tr' ? 'Geçiş Süresi' : 'Transition Duration'}
                    value={selectedClip.transitionDuration ?? 0.55}
                    min={0.15}
                    max={2.5}
                    step={0.05}
                    display={`${(selectedClip.transitionDuration ?? 0.55).toFixed(2)}s`}
                    onChange={(v) => onUpdateClip(selectedClip.id, { transitionDuration: v })}
                  />

                  <div className="space-y-1.5">
                    <span className="text-[10px] text-cc-muted">
                      {lang === 'tr' ? 'Geçiş Eğrisi (Fade Curve)' : 'Transition Fade Curve'}
                    </span>
                    <div className="grid grid-cols-4 gap-1">
                      {FADE_CURVE_OPTIONS.map((fc) => {
                        const active = (selectedClip.fadeCurve ?? 'ease_in_out') === fc.id;
                        return (
                          <button
                            key={fc.id}
                            type="button"
                            onClick={() => onUpdateClip(selectedClip.id, { fadeCurve: fc.id })}
                            className={`p-1.5 rounded border text-center transition-colors ${
                              active
                                ? 'bg-cc-hover border-[#E5A93C] text-cc-text'
                                : 'bg-cc-surface border-cc-border text-cc-muted'
                            }`}
                          >
                            <svg viewBox="0 0 60 28" className="w-full h-5 mb-0.5">
                              <path
                                d={fc.path}
                                fill="none"
                                stroke={active ? '#E5A93C' : '#71717A'}
                                strokeWidth="2.2"
                                strokeLinecap="round"
                              />
                            </svg>
                            <span className="text-[9px] block truncate">
                              {lang === 'tr' ? fc.labelTr : fc.labelEn}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* Opacity Fades + Batch Apply to All V1 */}
                <div className="space-y-3 pt-2 border-t border-cc-border">
                  <SliderRow
                    label={t(lang, 'videoFadeIn')}
                    value={selectedClip.fadeIn}
                    min={0}
                    max={2.5}
                    step={0.1}
                    display={`${selectedClip.fadeIn.toFixed(1)}s`}
                    onChange={(v) => onUpdateClip(selectedClip.id, { fadeIn: v })}
                  />
                  <SliderRow
                    label={t(lang, 'videoFadeOut')}
                    value={selectedClip.fadeOut}
                    min={0}
                    max={2.5}
                    step={0.1}
                    display={`${selectedClip.fadeOut.toFixed(1)}s`}
                    onChange={(v) => onUpdateClip(selectedClip.id, { fadeOut: v })}
                  />

                  <button
                    type="button"
                    onClick={() =>
                      onApplyTransitionToAllV1(
                        selectedClip.transitionIn,
                        selectedClip.transitionOut,
                        selectedClip.transitionDuration ?? 0.55,
                        selectedClip.fadeCurve ?? 'ease_in_out'
                      )
                    }
                    className="w-full py-2 px-3 text-xs font-medium bg-cc-subtle hover:bg-cc-hover border border-cc-strong text-amber-600 dark:text-amber-400 rounded-md transition-colors"
                  >
                    {lang === 'tr'
                      ? 'Bu Geçişi Tüm V1 Kliplerine Uygula'
                      : 'Apply Transition to All V1 Clips'}
                  </button>
                </div>
              </div>
            );
          })()}

        {/* ==================== TAB 4: KURGU (RENK/LUT, HIZ, MEDYA) ==================== */}
        {activeTab === 'edit' && (
          <div className="space-y-4">
            {/* Compact Sub-Pill Selector for ClipCut NLE Tools */}
            <div className="grid grid-cols-3 gap-1 bg-cc-surface border border-cc-border rounded p-0.5">
              {(
                [
                  { id: 'color' as const, tr: 'Renk', en: 'Color' },
                  { id: 'speed' as const, tr: 'Hız', en: 'Speed' },
                  { id: 'media' as const, tr: `Medya (${assets.length})`, en: `Media (${assets.length})` },
                ]
              ).map((sub) => (
                <button
                  key={sub.id}
                  type="button"
                  onClick={() => setEditSubSection(sub.id)}
                  className={`py-1 text-[10px] font-medium rounded transition-colors truncate ${
                    editSubSection === sub.id
                      ? 'bg-cc-hover text-cc-text font-semibold'
                      : 'text-cc-muted hover:text-cc-text'
                  }`}
                >
                  {lang === 'tr' ? sub.tr : sub.en}
                </button>
              ))}
            </div>

            {/* SUB 2: COLOR GRADING & .CUBE LUT */}
            {editSubSection === 'color' && (
              <>
                {!selectedClip || selectedClip.type === 'audio' ? (
                  <p className="text-xs text-cc-muted leading-relaxed py-8 text-center">
                    {t(lang, 'noClipSelected')}
                  </p>
                ) : (
                  <div className="space-y-4">
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={onCopyGrade}
                        className="flex items-center justify-center gap-1 py-1.5 px-2 text-[11px] font-medium bg-cc-subtle hover:bg-cc-hover border border-cc-border rounded text-cc-secondary"
                      >
                        <ClipboardCopy className="w-3 h-3" />
                        {t(lang, 'copyGrade')}
                      </button>
                      <button
                        type="button"
                        disabled={!copiedGrade}
                        onClick={onPasteGrade}
                        className="flex items-center justify-center gap-1 py-1.5 px-2 text-[11px] font-medium bg-cc-subtle hover:bg-cc-hover disabled:opacity-40 border border-cc-border rounded text-cc-secondary"
                      >
                        <ClipboardPaste className="w-3 h-3" />
                        {t(lang, 'pasteGrade')}
                      </button>
                      <button
                        type="button"
                        onClick={onToggleSplitCompare}
                        className={`flex items-center justify-center gap-1 py-1.5 px-2 text-[11px] font-medium rounded border ${
                          splitCompare
                            ? 'bg-cc-hover border-[#E5A93C] text-amber-600 dark:text-amber-400'
                            : 'bg-cc-subtle border-cc-border text-cc-secondary'
                        }`}
                      >
                        <Columns2 className="w-3 h-3" />
                        {t(lang, 'beforeAfter')}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateClip(selectedClip.id, { color: { ...DEFAULT_COLOR_GRADE } })
                        }
                        className="flex items-center justify-center gap-1 py-1.5 px-2 text-[11px] font-medium bg-cc-subtle hover:bg-cc-hover border border-cc-border rounded text-cc-muted"
                      >
                        <RotateCcw className="w-3 h-3" />
                        {t(lang, 'reset')}
                      </button>
                    </div>

                    <div className="pt-2 border-t border-cc-border">
                      <PresetFilterSelector
                        lang={lang}
                        compact
                        currentColor={selectedClip.color}
                        previewThumbUrl={
                          assets.find((a) => a.id === selectedClip.assetId)?.thumbnailUrl
                        }
                        onSelectPreset={(presetId, strength = 1, applyAllV1 = false) => {
                          if (onApplyVisualFilterPreset) {
                            onApplyVisualFilterPreset(presetId, strength, applyAllV1);
                          } else {
                            onUpdateClip(selectedClip.id, {
                              color: buildColorGradeFromPreset(presetId, strength),
                            });
                          }
                        }}
                        onReset={() =>
                          onUpdateClip(selectedClip.id, { color: { ...DEFAULT_COLOR_GRADE } })
                        }
                      />
                    </div>

                    <CustomPresetsPanel
                      lang={lang}
                      selectedClip={selectedClip}
                      onApplyToSelected={onUpdateClip}
                      onApplyToAllV1={onApplyCustomPresetToAllV1}
                      onApplyClonedRecipe={onApplyClonedRecipe}
                      aiProvider={aiProvider}
                      ollamaModel={ollamaModel}
                      ollamaBaseUrl={ollamaBaseUrl}
                    />

                    <div className="pt-2 border-t border-cc-border space-y-2">
                      <button
                        type="button"
                        onClick={() => setFineColorOpen((v) => !v)}
                        className="w-full flex items-center justify-between py-1 text-[11px] font-medium text-cc-secondary hover:text-cc-text transition-colors"
                      >
                        <span className="flex items-center gap-1.5">
                          <SlidersHorizontal className="w-3 h-3 text-cc-accent-ink" />
                          {lang === 'tr' ? 'İnce Renk & LUT Ayarları' : 'Fine Color & LUT Controls'}
                        </span>
                        <ChevronRight
                          className={`w-3.5 h-3.5 text-cc-muted transition-transform ${
                            fineColorOpen ? 'rotate-90' : ''
                          }`}
                        />
                      </button>

                      {fineColorOpen && (
                        <div className="space-y-3 pt-1">
                          <div className="space-y-2">
                            <div className="flex items-center justify-between">
                              <p className="text-[11px] font-medium text-cc-secondary">{t(lang, 'lutPreset')}</p>
                              <button
                                type="button"
                                onClick={() => lutInputRef.current?.click()}
                                className="flex items-center gap-1 text-[11px] text-amber-600 dark:text-amber-400"
                              >
                                <Upload className="w-3 h-3" />
                                {t(lang, 'importCubeLut')}
                              </button>
                              <input
                                ref={lutInputRef}
                                type="file"
                                accept=".cube"
                                className="hidden"
                                onChange={(e) => {
                                  const f = e.target.files?.[0];
                                  if (f) {
                                    onImportCubeLut(f);
                                    e.target.value = '';
                                  }
                                }}
                              />
                            </div>
                            <div className="grid grid-cols-2 gap-1.5">
                              {LUT_OPTIONS.map((lut) => (
                                <button
                                  key={lut.id}
                                  type="button"
                                  onClick={() => updateColor({ lut: lut.id, customLutId: undefined })}
                                  className={`cc-hover-lift py-1.5 px-2 text-[11px] font-medium rounded border text-left truncate ${
                                    selectedClip.color.lut === lut.id
                                      ? 'bg-cc-hover border-[#E5A93C] text-cc-text'
                                      : 'bg-cc-surface border-cc-border text-cc-muted hover:border-cc-strong hover:text-cc-text'
                                  }`}
                                >
                                  {lut.label}
                                </button>
                              ))}
                              {customLuts.map((clut) => (
                                <button
                                  key={clut.id}
                                  type="button"
                                  onClick={() => updateColor({ lut: 'custom', customLutId: clut.id })}
                                  className={`cc-hover-lift py-1.5 px-2 text-[11px] font-medium rounded border text-left truncate ${
                                    selectedClip.color.lut === 'custom' &&
                                    selectedClip.color.customLutId === clut.id
                                      ? 'bg-cc-hover border-[#E5A93C] text-cc-text'
                                      : 'bg-cc-surface border-cc-border text-cc-muted hover:border-cc-strong hover:text-cc-text'
                                  }`}
                                >
                                  .cube · {clut.name}
                                </button>
                              ))}
                            </div>
                          </div>

                          <div className="space-y-2.5 pt-2 border-t border-cc-border">
                            <SliderRow
                              label={t(lang, 'exposure')}
                              value={selectedClip.color.exposure}
                              min={-100}
                              max={100}
                              onChange={(v) => updateColor({ exposure: v })}
                            />
                            <SliderRow
                              label={t(lang, 'contrast')}
                              value={selectedClip.color.contrast}
                              min={-100}
                              max={100}
                              onChange={(v) => updateColor({ contrast: v })}
                            />
                            <SliderRow
                              label={t(lang, 'saturation')}
                              value={selectedClip.color.saturation}
                              min={-100}
                              max={100}
                              onChange={(v) => updateColor({ saturation: v })}
                            />
                            <SliderRow
                              label={t(lang, 'temperature')}
                              value={selectedClip.color.temperature}
                              min={-100}
                              max={100}
                              onChange={(v) => updateColor({ temperature: v })}
                            />
                            <SliderRow
                              label={t(lang, 'tint')}
                              value={selectedClip.color.tint}
                              min={-100}
                              max={100}
                              onChange={(v) => updateColor({ tint: v })}
                            />
                            <SliderRow
                              label={t(lang, 'highlights')}
                              value={selectedClip.color.highlights}
                              min={-100}
                              max={100}
                              onChange={(v) => updateColor({ highlights: v })}
                            />
                            <SliderRow
                              label={t(lang, 'shadows')}
                              value={selectedClip.color.shadows}
                              min={-100}
                              max={100}
                              onChange={(v) => updateColor({ shadows: v })}
                            />
                            <SliderRow
                              label={t(lang, 'vignette')}
                              value={selectedClip.color.vignette}
                              min={0}
                              max={100}
                              display={`${selectedClip.color.vignette}%`}
                              onChange={(v) => updateColor({ vignette: v })}
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </>
            )}

            {/* SUB 3: SPEED, REVERSE, FREEZE, TEXT/SOLID & TRANSFORM */}
            {editSubSection === 'speed' && (
              <>
                {!selectedClip ? (
                  <p className="text-xs text-cc-muted leading-relaxed py-8 text-center">
                    {t(lang, 'noClipSelected')}
                  </p>
                ) : (
                  <div className="space-y-4">
                    {selectedClip.type === 'text' && selectedClip.textConfig && (
                      <div className="space-y-2 bg-cc-surface border border-cc-border rounded-md p-3">
                        <p className="text-[11px] font-semibold text-cc-accent-ink">
                          {lang === 'tr' ? 'Metin Katmanı' : 'Title Layer'}
                        </p>
                        <input
                          value={selectedClip.textConfig.content}
                          onChange={(e) =>
                            onUpdateClip(selectedClip.id, {
                              textConfig: { ...selectedClip.textConfig!, content: e.target.value },
                            })
                          }
                          className="w-full bg-cc-surface border border-cc-strong rounded px-2.5 py-1.5 text-xs text-cc-text"
                        />
                        <input
                          value={selectedClip.textConfig.subtext ?? ''}
                          placeholder={lang === 'tr' ? 'Alt başlık' : 'Subtitle'}
                          onChange={(e) =>
                            onUpdateClip(selectedClip.id, {
                              textConfig: { ...selectedClip.textConfig!, subtext: e.target.value },
                            })
                          }
                          className="w-full bg-cc-surface border border-cc-strong rounded px-2.5 py-1.5 text-xs text-cc-secondary"
                        />
                      </div>
                    )}

                    {selectedClip.type === 'solid' && selectedClip.solidConfig && (
                      <div className="space-y-2 bg-cc-surface border border-cc-border rounded-md p-3">
                        <p className="text-[11px] font-semibold text-amber-600 dark:text-amber-400">
                          {lang === 'tr' ? 'Düz Renk Katmanı' : 'Solid Layer'}
                        </p>
                        <div className="grid grid-cols-2 gap-2">
                          <input
                            type="color"
                            value={selectedClip.solidConfig.color}
                            onChange={(e) =>
                              onUpdateClip(selectedClip.id, {
                                solidConfig: { ...selectedClip.solidConfig!, color: e.target.value },
                              })
                            }
                            className="w-full h-7 rounded bg-cc-surface border border-cc-strong"
                          />
                          <input
                            type="color"
                            value={selectedClip.solidConfig.secondaryColor ?? '#09090B'}
                            onChange={(e) =>
                              onUpdateClip(selectedClip.id, {
                                solidConfig: {
                                  ...selectedClip.solidConfig!,
                                  secondaryColor: e.target.value,
                                },
                              })
                            }
                            className="w-full h-7 rounded bg-cc-surface border border-cc-strong"
                          />
                        </div>
                      </div>
                    )}

                    {(selectedClip.type === 'text' || selectedClip.type === 'solid') && (
                      <div className="space-y-2.5 bg-cc-surface border border-cc-border rounded-md p-3">
                        <p className="text-[11px] font-semibold text-cc-accent-ink">
                          {lang === 'tr' ? 'Giriş ve çıkış animasyonu' : 'Entrance and exit animation'}
                        </p>
                        {(['in', 'out'] as const).map((side) => {
                          const current =
                            (side === 'in' ? selectedClip.layerAnimIn : selectedClip.layerAnimOut) ?? 'none';
                          return (
                            <div key={side} className="space-y-1">
                              <p className="text-[10px] uppercase tracking-wide text-cc-muted">
                                {side === 'in' ? (lang === 'tr' ? 'Giriş' : 'In') : lang === 'tr' ? 'Çıkış' : 'Out'}
                              </p>
                              <div className="grid grid-cols-5 gap-1">
                                {LAYER_ANIMATIONS.filter(
                                  (a) => a.id !== 'typewriter' || selectedClip.type === 'text'
                                ).map((a) => (
                                  <button
                                    key={a.id}
                                    type="button"
                                    onClick={() =>
                                      onUpdateClip(
                                        selectedClip.id,
                                        side === 'in' ? { layerAnimIn: a.id } : { layerAnimOut: a.id }
                                      )
                                    }
                                    className={`py-1 px-0.5 text-[10px] leading-tight rounded border ${
                                      current === a.id
                                        ? 'bg-cc-accent-soft border-cc-accent text-cc-accent-ink'
                                        : 'bg-cc-surface border-cc-border text-cc-secondary hover:border-cc-strong'
                                    }`}
                                  >
                                    {lang === 'tr' ? a.tr : a.en}
                                  </button>
                                ))}
                              </div>
                            </div>
                          );
                        })}
                        <SliderRow
                          label={lang === 'tr' ? 'Animasyon süresi' : 'Animation length'}
                          value={selectedClip.layerAnimDuration ?? DEFAULT_LAYER_ANIM_DURATION}
                          min={0.1}
                          max={2}
                          step={0.05}
                          display={`${(selectedClip.layerAnimDuration ?? DEFAULT_LAYER_ANIM_DURATION).toFixed(2)} s`}
                          onChange={(v) => onUpdateClip(selectedClip.id, { layerAnimDuration: v })}
                        />
                        <p className="text-[10px] text-cc-muted leading-relaxed">
                          {lang === 'tr'
                            ? 'Katmanı oynatıcıda tıklayıp sürükleyerek taşıyabilir, köşedeki noktadan boyutlandırabilirsiniz.'
                            : 'Click and drag the layer on the player to move it, or pull the corner dot to resize it.'}
                        </p>
                      </div>
                    )}

                    <SliderRow
                      label={t(lang, 'playbackSpeed')}
                      value={selectedClip.speed}
                      min={0.25}
                      max={4}
                      step={0.05}
                      display={`${selectedClip.speed.toFixed(2)}×`}
                      onChange={(v) => onUpdateClip(selectedClip.id, { speed: v })}
                    />

                    <div className="grid grid-cols-4 gap-1">
                      {[0.5, 1, 1.5, 2].map((spd) => (
                        <button
                          key={spd}
                          type="button"
                          onClick={() => onUpdateClip(selectedClip.id, { speed: spd })}
                          className={`py-1 text-[11px] font-mono rounded border ${
                            Math.abs(selectedClip.speed - spd) < 0.01
                              ? 'bg-cc-hover border-[#E5A93C] text-cc-text'
                              : 'bg-cc-surface border-cc-border text-cc-muted'
                          }`}
                        >
                          {spd}×
                        </button>
                      ))}
                    </div>

                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateClip(selectedClip.id, { reversed: !selectedClip.reversed })
                        }
                        className={`py-1.5 px-2 text-[11px] font-medium rounded border ${
                          selectedClip.reversed
                            ? 'bg-cc-hover border-[#E5A93C] text-amber-600 dark:text-amber-400'
                            : 'bg-cc-surface border-cc-border text-cc-secondary'
                        }`}
                      >
                        {t(lang, 'reverseClip')}
                      </button>
                      <button
                        type="button"
                        onClick={onToggleFreezeFrame}
                        className={`flex items-center justify-center gap-1 py-1.5 px-2 text-[11px] font-medium rounded border ${
                          selectedClip.frozenAt != null
                            ? 'bg-sky-50 dark:bg-sky-950/50 border-[#60A5FA] text-sky-700 dark:text-sky-300'
                            : 'bg-cc-surface border-cc-border text-cc-secondary'
                        }`}
                      >
                        <Snowflake className="w-3 h-3" />
                        {selectedClip.frozenAt != null
                          ? t(lang, 'unfreezeFrame')
                          : t(lang, 'freezeFrame')}
                      </button>
                    </div>

                    <div className="grid grid-cols-2 gap-1.5">
                      {RAMP_OPTIONS.map((ramp) => (
                        <button
                          key={ramp.id}
                          type="button"
                          onClick={() => onUpdateClip(selectedClip.id, { speedRamp: ramp.id })}
                          className={`p-2 rounded border text-left ${
                            selectedClip.speedRamp === ramp.id
                              ? 'bg-cc-hover border-[#E5A93C] text-cc-text'
                              : 'bg-cc-surface border-cc-border text-cc-muted'
                          }`}
                        >
                          <svg viewBox="0 0 60 32" className="w-full h-5 mb-1">
                            <path
                              d={ramp.path}
                              fill="none"
                              stroke={selectedClip.speedRamp === ramp.id ? '#E5A93C' : '#71717A'}
                              strokeWidth="2"
                              strokeLinecap="round"
                            />
                          </svg>
                          <span className="text-[10px] block truncate">
                            {lang === 'tr' ? ramp.labelTr : ramp.labelEn}
                          </span>
                        </button>
                      ))}
                    </div>

                    {selectedClip.type !== 'audio' && (
                      <div className="space-y-2.5 pt-2 border-t border-cc-border">
                        <div className="flex items-center justify-between">
                          <span className="text-[11px] font-medium text-cc-secondary">
                            {lang === 'tr' ? 'Dönüşüm' : 'Transform'}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              onUpdateClip(selectedClip.id, { transform: { ...DEFAULT_TRANSFORM } })
                            }
                            className="text-[10px] text-cc-muted hover:text-cc-text"
                          >
                            {t(lang, 'reset')}
                          </button>
                        </div>
                        <SliderRow
                          label={t(lang, 'scale')}
                          value={selectedClip.transform.scale}
                          min={0.2}
                          max={2.5}
                          step={0.02}
                          display={`${Math.round(selectedClip.transform.scale * 100)}%`}
                          onChange={(v) =>
                            onUpdateClip(selectedClip.id, {
                              transform: { ...selectedClip.transform, scale: v },
                            })
                          }
                        />
                        <SliderRow
                          label={t(lang, 'posX')}
                          value={selectedClip.transform.x}
                          min={-400}
                          max={400}
                          display={`${selectedClip.transform.x}px`}
                          onChange={(v) =>
                            onUpdateClip(selectedClip.id, {
                              transform: { ...selectedClip.transform, x: v },
                            })
                          }
                        />
                        <SliderRow
                          label={t(lang, 'posY')}
                          value={selectedClip.transform.y}
                          min={-400}
                          max={400}
                          display={`${selectedClip.transform.y}px`}
                          onChange={(v) =>
                            onUpdateClip(selectedClip.id, {
                              transform: { ...selectedClip.transform, y: v },
                            })
                          }
                        />
                        <SliderRow
                          label={t(lang, 'rotation')}
                          value={selectedClip.transform.rotation}
                          min={-180}
                          max={180}
                          display={`${selectedClip.transform.rotation}°`}
                          onChange={(v) =>
                            onUpdateClip(selectedClip.id, {
                              transform: { ...selectedClip.transform, rotation: v },
                            })
                          }
                        />
                        <SliderRow
                          label={t(lang, 'opacity')}
                          value={selectedClip.transform.opacity}
                          min={0}
                          max={1}
                          step={0.02}
                          display={`${Math.round(selectedClip.transform.opacity * 100)}%`}
                          onChange={(v) =>
                            onUpdateClip(selectedClip.id, {
                              transform: { ...selectedClip.transform, opacity: v },
                            })
                          }
                        />
                        <TransformKeyframeEditor
                          lang={lang}
                          clip={selectedClip}
                          currentTime={currentTime ?? selectedClip.startTime}
                          onSeek={(sec) => onSeek?.(sec)}
                          onUpdateClip={onUpdateClip}
                        />
                      </div>
                    )}
                  </div>
                )}
              </>
            )}

            {/* SUB 4: MEDIA BIN & LAYERS (Moved from Left Sidebar so Left stays 100% Harfiyen Transcript!) */}
            {editSubSection === 'media' && (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => mediaInputRef.current?.click()}
                    className="flex items-center justify-center gap-1.5 py-1.5 px-2 text-xs font-medium bg-cc-subtle hover:bg-cc-hover text-cc-text border border-cc-border rounded-md"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    {t(lang, 'importFiles')}
                  </button>
                  <button
                    type="button"
                    onClick={onMountFolder}
                    className="flex items-center justify-center gap-1.5 py-1.5 px-2 text-xs font-medium bg-cc-subtle hover:bg-cc-hover text-cc-text border border-cc-border rounded-md"
                  >
                    <FolderOpen className="w-3.5 h-3.5" />
                    {t(lang, 'localFolder')}
                  </button>
                  <button
                    type="button"
                    onClick={onAddTextLayer}
                    className="flex items-center justify-center gap-1.5 py-1.5 px-2 text-xs font-medium bg-cc-subtle hover:bg-cc-hover text-cc-secondary border border-cc-border rounded-md"
                  >
                    <Type className="w-3.5 h-3.5 text-cc-accent-ink" />
                    {t(lang, 'addTextLayer')}
                  </button>
                  <button
                    type="button"
                    onClick={onAddSolidLayer}
                    className="flex items-center justify-center gap-1.5 py-1.5 px-2 text-xs font-medium bg-cc-subtle hover:bg-cc-hover text-cc-secondary border border-cc-border rounded-md"
                  >
                    <Palette className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                    {t(lang, 'addSolidLayer')}
                  </button>
                  <input
                    ref={mediaInputRef}
                    type="file"
                    multiple
                    accept="video/*,audio/*,image/*,.mkv,.mxf,.mov,.webm"
                    className="hidden"
                    onChange={(e) => {
                      if (e.target.files && e.target.files.length > 0) {
                        onImportFiles(e.target.files);
                        e.target.value = '';
                      }
                    }}
                  />
                </div>

                {mountedFolderName && (
                  <p className="text-[11px] text-cc-muted truncate">
                    {lang === 'tr' ? 'Klasör:' : 'Folder:'}{' '}
                    <span className="text-cc-text">{mountedFolderName}</span>
                  </p>
                )}

                {assets.length === 0 ? (
                  <div className="py-8 px-3 text-center border border-dashed border-cc-border rounded-md text-[11px] text-cc-muted">
                    {t(lang, 'emptyMediaDesc')}
                  </div>
                ) : (
                  <div className="space-y-2">
                    {assets.map((asset) => (
                      <div
                        key={asset.id}
                        draggable
                        onDragStart={(e) => {
                          e.dataTransfer.setData('application/x-clipcut-asset', asset.id);
                          e.dataTransfer.setData('text/plain', `clipcut-asset:${asset.id}`);
                          e.dataTransfer.effectAllowed = 'copy';
                        }}
                        className="bg-cc-surface border border-cc-border rounded-md p-2 space-y-1.5 cursor-grab active:cursor-grabbing hover:border-cc-accent transition-colors"
                      >
                        <div className="flex items-center gap-2">
                          <div className="w-12 h-8 shrink-0 rounded bg-cc-canvas border border-cc-border overflow-hidden flex items-center justify-center">
                            {asset.thumbnailUrl ? (
                              <img
                                src={asset.thumbnailUrl}
                                alt={asset.name}
                                className="w-full h-full object-cover"
                              />
                            ) : asset.type === 'audio' ? (
                              <FileAudio className="w-4 h-4 text-[#2FB37E]" />
                            ) : asset.type === 'subtitle' ? (
                              <FileText className="w-4 h-4 text-cc-accent-ink" />
                            ) : asset.type === 'image' ? (
                              <FileImage className="w-4 h-4 text-[#3B82F6]" />
                            ) : (
                              <FileVideo className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                            )}
                          </div>
                          <div className="flex-1 min-w-0">
                            <p className="text-xs font-medium text-cc-text truncate">
                              {asset.name}
                            </p>
                            <p className="text-[10px] font-mono text-cc-muted">
                              {asset.type === 'subtitle'
                                ? `${asset.subtitleTrack || 'T1'} · ${(asset.subtitleWords?.length ?? 0)} ${lang === 'tr' ? 'kelime' : 'words'}`
                                : formatTimecode(asset.duration, 30)}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 pt-1 border-t border-cc-border">
                          <button
                            type="button"
                            onClick={() => onAddAssetToTimeline(asset)}
                            className="flex-1 flex items-center justify-center gap-1 py-1 text-[11px] text-cc-secondary hover:text-cc-text hover:bg-cc-hover rounded"
                          >
                            <Plus className="w-3 h-3" />
                            {t(lang, 'addToTimeline')}
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteAsset(asset.id)}
                            className="p-1 text-cc-muted hover:text-[#E5484D] rounded"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* ==================== TAB 5: SES (VU METER, BEAT CUT, AUTO BALANCE, MIXER) ==================== */}
        {activeTab === 'audio' && (
          <div className="space-y-4">
            <MasterAudioMeter fallbackLevel={audioLevel} />

            <div className="space-y-1.5 pt-2 border-t border-cc-border">
              <button
                type="button"
                onClick={onCutToBeat}
                className="w-full flex items-center justify-between py-2 px-3 text-xs font-medium bg-cc-subtle hover:bg-cc-hover border border-cc-border rounded text-amber-600 dark:text-amber-400"
              >
                <span className="flex items-center gap-1.5">
                  <Music className="w-3.5 h-3.5" />
                  {t(lang, 'cutToBeat')}
                </span>
                {detectedBpm && (
                  <span className="font-mono text-[10px] text-cc-muted">{detectedBpm} BPM</span>
                )}
              </button>

              <button
                type="button"
                onClick={onAutoBalanceAudio}
                className="w-full flex items-center justify-center gap-1.5 py-1.5 px-3 text-xs font-medium bg-cc-subtle hover:bg-cc-hover border border-cc-border rounded text-cc-secondary"
              >
                <Activity className="w-3.5 h-3.5 text-[#2FB37E]" />
                {t(lang, 'autoBalanceAudio')}
              </button>

              {(onAutoDuckMusic || onAutoWhooshCuts) && (
                <div className="grid grid-cols-2 gap-1.5">
                  {onAutoDuckMusic && (
                    <button
                      type="button"
                      onClick={() => onAutoDuckMusic(0.22)}
                      className="flex items-center justify-center gap-1 py-1.5 px-2 text-[11px] font-medium bg-[#2FB37E]/12 hover:bg-[#2FB37E]/20 border border-[#2FB37E]/40 rounded text-[#2FB37E] whitespace-nowrap"
                    >
                      <Music className="w-3 h-3" />
                      {lang === 'tr' ? 'Müziği Kıs' : 'Auto-Duck'}
                    </button>
                  )}
                  {onAutoWhooshCuts && (
                    <button
                      type="button"
                      onClick={onAutoWhooshCuts}
                      className="flex items-center justify-center gap-1 py-1.5 px-2 text-[11px] font-medium bg-cc-subtle hover:bg-cc-hover border border-cc-border rounded text-cc-text whitespace-nowrap"
                    >
                      <Sparkles className="w-3 h-3 text-[#38BDF8]" />
                      {lang === 'tr' ? 'Kesime Whoosh' : 'Cut Whoosh'}
                    </button>
                  )}
                </div>
              )}

              {onApplyVoiceClarity && (
                <div className="pt-2 space-y-1.5">
                  <p className="text-[11px] font-medium text-cc-secondary">
                    {lang === 'tr' ? 'Ses Netliği (Voice Clarity)' : 'Voice Clarity'}
                  </p>
                  <div className="grid grid-cols-2 gap-1">
                    {VOICE_CLARITY_PRESETS.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => onApplyVoiceClarity(preset.id)}
                        className={`py-1 px-2 text-[10px] font-medium rounded border transition-colors truncate ${
                          activeVoiceClarity === preset.id
                            ? 'bg-[#E5A93C]/15 border-[#E5A93C] text-cc-text'
                            : 'bg-cc-surface border-cc-border text-cc-muted hover:text-cc-text'
                        }`}
                      >
                        {lang === 'tr' ? preset.labelTr : preset.labelEn}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {selectedClip?.type === 'video' && (
                <button
                  type="button"
                  onClick={onDetachAudio}
                  className="w-full flex items-center justify-center gap-1.5 py-1.5 px-3 text-xs font-medium bg-cc-subtle hover:bg-cc-hover border border-cc-border rounded text-cc-secondary"
                >
                  <Scissors className="w-3.5 h-3.5 text-cc-accent-ink" />
                  {t(lang, 'detachAudio')}
                </button>
              )}
            </div>

            {selectedClip && (
              <div className="space-y-3 pt-3 border-t border-cc-border">
                <p className="text-[11px] font-medium text-cc-secondary truncate">
                  {selectedClip.name}
                </p>
                <SliderRow
                  label={t(lang, 'clipVolume')}
                  value={selectedClip.volume}
                  min={0}
                  max={2}
                  step={0.05}
                  display={`${Math.round(selectedClip.volume * 100)}%`}
                  onChange={(v) => onUpdateClip(selectedClip.id, { volume: v })}
                />
                <SliderRow
                  label={t(lang, 'audioFadeIn')}
                  value={selectedClip.audioFadeIn}
                  min={0}
                  max={3}
                  step={0.1}
                  display={`${selectedClip.audioFadeIn.toFixed(1)}s`}
                  onChange={(v) => onUpdateClip(selectedClip.id, { audioFadeIn: v })}
                />
                <SliderRow
                  label={t(lang, 'audioFadeOut')}
                  value={selectedClip.audioFadeOut}
                  min={0}
                  max={3}
                  step={0.1}
                  display={`${selectedClip.audioFadeOut.toFixed(1)}s`}
                  onChange={(v) => onUpdateClip(selectedClip.id, { audioFadeOut: v })}
                />
              </div>
            )}

            <div className="space-y-2 pt-3 border-t border-cc-border">
              <p className="text-[11px] font-medium text-cc-secondary">{t(lang, 'loudnessTarget')}</p>
              <div className="grid grid-cols-3 gap-1.5">
                {([-14, -16, -23] as const).map((lufs) => (
                  <button
                    key={lufs}
                    type="button"
                    onClick={() => onChangeTargetLufs(lufs)}
                    className={`py-1.5 px-2 text-[11px] font-mono rounded border ${
                      targetLufs === lufs
                        ? 'bg-cc-hover border-[#E5A93C] text-cc-text'
                        : 'bg-cc-surface border-cc-border text-cc-muted'
                    }`}
                  >
                    {lufs} LUFS
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2.5 pt-3 border-t border-cc-border">
              <p className="text-[11px] font-medium text-cc-secondary">{t(lang, 'trackMixer')}</p>
              {tracks
                .filter((tr) => tr.type !== 'caption' && tr.type !== 'translation')
                .map((tr) => (
                  <div
                    key={tr.id}
                    className="bg-cc-surface border border-cc-border rounded p-2.5 space-y-2"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-cc-secondary">
                        {tr.id} · {tr.name}
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => onUpdateTrack(tr.id, { muted: !tr.muted })}
                          className={`p-1 rounded text-[10px] ${
                            tr.muted
                              ? 'bg-[#E5484D] text-white'
                              : 'text-cc-muted bg-cc-hover'
                          }`}
                        >
                          {tr.muted ? <VolumeX className="w-3 h-3" /> : <Volume2 className="w-3 h-3" />}
                        </button>
                        <button
                          type="button"
                          onClick={() => onUpdateTrack(tr.id, { solo: !tr.solo })}
                          className={`px-1.5 py-0.5 rounded text-[10px] font-mono ${
                            tr.solo
                              ? 'bg-[#E5A93C] text-[#09090B] font-semibold'
                              : 'text-cc-muted bg-cc-hover'
                          }`}
                        >
                          S
                        </button>
                      </div>
                    </div>
                    <SliderRow
                      label="Gain"
                      value={tr.volume}
                      min={0}
                      max={1.5}
                      step={0.05}
                      display={`${Math.round(tr.volume * 100)}%`}
                      onChange={(v) => onUpdateTrack(tr.id, { volume: v })}
                    />
                  </div>
                ))}
            </div>
          </div>
        )}
          </div>
        </aside>
      )}

      {/* Persistent CapCut Right Icon Rail (56px) */}
      <nav
        aria-label={lang === 'tr' ? 'Denetçi kenar çubuğu' : 'Inspector sidebar'}
        className="w-[56px] shrink-0 bg-cc-surface border-l border-cc-border flex flex-col items-center py-2.5 px-1.5 gap-1"
      >
        {tabs.map((tab) => {
          const isActive = isOpen && activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                if (isOpen && activeTab === tab.id && onToggleOpen) {
                  onToggleOpen(false);
                } else {
                  onTabChange(tab.id);
                  onToggleOpen?.(true);
                }
              }}
              title={tab.fullTitle}
              className={`w-full py-2 px-1 rounded-lg flex flex-col items-center justify-center gap-1 transition-colors ${
                isActive
                  ? 'bg-cc-accent-soft text-cc-accent-ink font-semibold'
                  : 'text-cc-secondary hover:bg-cc-subtle hover:text-cc-text'
              }`}
            >
              {tab.icon}
              <span className="text-[10px] leading-tight whitespace-nowrap truncate max-w-full">
                {tab.label}
              </span>
            </button>
          );
        })}
      </nav>
    </div>
  );
};

const MasterAudioMeter: React.FC<{ fallbackLevel: number }> = ({ fallbackLevel }) => {
  const livePeak = useAudioPeak();
  const level = livePeak > 0 ? livePeak : fallbackLevel;
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-[11px]">
        <span className="text-cc-secondary font-medium">Master Output</span>
        <span className="font-mono tabular-nums text-cc-muted">
          {level > 0.01 ? `${(20 * Math.log10(level)).toFixed(1)} dB` : '-∞ dB'}
        </span>
      </div>
      <div className="space-y-1 bg-cc-canvas p-2 rounded border border-cc-border">
        {[0, 1].map((ch) => {
          const pct = Math.min(100, Math.round(level * (ch === 0 ? 100 : 94)));
          return (
            <div key={ch} className="h-1.5 w-full bg-cc-subtle rounded-sm overflow-hidden">
              <div
                className="h-full transition-all duration-75"
                style={{
                  width: `${pct}%`,
                  background: pct > 88 ? '#E5484D' : pct > 68 ? '#E5A93C' : '#2FB37E',
                }}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
};
