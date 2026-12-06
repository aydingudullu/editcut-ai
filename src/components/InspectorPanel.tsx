import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  AudioLines,
  AudioWaveform,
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
  CensorMode,
  ColorGrade,
  CropFrame,
  CustomLut,
  DEFAULT_COLOR_GRADE,
  DEFAULT_CROP_FRAME,
  DEFAULT_TRANSFORM,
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
  SpeakerProfile,
  SpeedRampPreset,
  TargetLangCode,
  TimelineClip,
  TimelineTrack,
  TranscriptionLangCode,
  TransitionType,
  TranslationModelId,
} from '../types/studio';
import { t } from '../i18n/translations';
import { HARFIYEN_CAPTION_THEMES } from '../engine/trailerTemplateEngine';
import { HARFIYEN_TRANSLATION_MODELS, SUPPORTED_LANGUAGES } from '../engine/localModelEngine';
import { formatTimecode } from '../engine/harfiyenEngine';

export type InspectorTab = 'appearance' | 'text' | 'voiceover' | 'edit' | 'audio';

interface InspectorPanelProps {
  lang: Language;
  activeTab: InspectorTab;
  onTabChange: (tab: InspectorTab) => void;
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
  onRunFaceTracking: (modeOverride?: Exclude<CameraTrackMode, 'off'>) => void;
  onClearFaceTracking: () => void;
  // Captions & Dual Subtitle Style
  captionsCount: number;
  translatedCaptionsCount: number;
  existingTranscriptText: string;
  existingTranslationText: string;
  captionStyle: CaptionStyle;
  onUpdateCaptionStyle: (patch: Partial<CaptionStyle>) => void;
  customFonts: string[];
  onUploadCustomFont: (file: File) => void;
  // Text Tools: Timing Sync, Jump Cut, Translation, Find/Replace, Profanity
  transcriptionLang: TranscriptionLangCode;
  targetTranslationLang: TargetLangCode;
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
  // Harfiyen Speakers, Number Rules, Retake Cleaner, SRT/VTT, Logo Overlay
  speakers: SpeakerProfile[];
  isDiarizing: boolean;
  onRunDiarization: (speakerCount: number) => void;
  onRenameSpeaker: (speakerId: string, name: string) => void;
  onApplyNumberRule: (mode: 'tdk' | 'digits') => void;
  onCleanFillersAndRetakes: () => void;
  onImportSrtVtt: (file: File) => void;
  logoOverlay?: LogoOverlayConfig;
  onUpdateLogoOverlay: (patch: Partial<LogoOverlayConfig>) => void;
  onUploadLogo: (file: File) => void;
  onClearLogo: () => void;
  // Voiceover & Microphone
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
  }) => Promise<void>;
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

const TRANSITION_OPTIONS: Array<{ id: TransitionType; labelTr: string; labelEn: string }> = [
  { id: 'none', labelTr: 'Yok', labelEn: 'None' },
  { id: 'cross_dissolve', labelTr: 'Çapraz Erime', labelEn: 'Cross Dissolve' },
  { id: 'dip_black', labelTr: 'Siyaha Düşüş', labelEn: 'Dip to Black' },
  { id: 'dip_white', labelTr: 'Beyaza Flaş', labelEn: 'Dip to White' },
  { id: 'slide_left', labelTr: 'Sola Kaydır', labelEn: 'Slide Left' },
  { id: 'slide_right', labelTr: 'Sağa Kaydır', labelEn: 'Slide Right' },
  { id: 'wipe', labelTr: 'Yatay Süpürme', labelEn: 'Horizontal Wipe' },
  { id: 'wipe_vertical', labelTr: 'Dikey Süpürme', labelEn: 'Vertical Wipe' },
  { id: 'zoom_in', labelTr: 'Yakınlaşma', labelEn: 'Zoom In' },
  { id: 'zoom_out', labelTr: 'Uzaklaşma', labelEn: 'Zoom Out' },
  { id: 'whip_pan', labelTr: 'Hızlı Pan', labelEn: 'Whip Pan' },
  { id: 'blur_dissolve', labelTr: 'Bulanık Erime', labelEn: 'Blur Dissolve' },
  { id: 'glitch_cut', labelTr: 'Glitch Kesim', labelEn: 'Glitch Cut' },
  { id: 'iris_circle', labelTr: 'İris Daire', labelEn: 'Iris Circle' },
];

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

function base64ToWavBlob(b64: string, mimeType = 'audio/wav'): Blob {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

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
        <span className="text-[#A1A1AA]">{label}</span>
        <span className="font-mono tabular-nums text-[#E4E4E7]">{display ?? value}</span>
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
  aspectRatio,
  onChangeAspectRatio,
  cropFrame,
  cropOverlayOpen,
  onToggleCropOverlay,
  onUpdateCropFrame,
  isScanningFaceTrack,
  faceTrackProgress,
  faceTrackStage,
  onRunFaceTracking,
  onClearFaceTracking,
  captionsCount,
  translatedCaptionsCount,
  existingTranscriptText,
  existingTranslationText,
  captionStyle,
  onUpdateCaptionStyle,
  customFonts,
  onUploadCustomFont,
  transcriptionLang,
  targetTranslationLang,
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
  speakers,
  isDiarizing,
  onRunDiarization,
  onRenameSpeaker,
  onApplyNumberRule,
  onCleanFillersAndRetakes,
  onImportSrtVtt,
  logoOverlay,
  onUpdateLogoOverlay,
  onUploadLogo,
  onClearLogo,
  isRecordingMic,
  micRecordSeconds,
  micInputLevel,
  autoTranscribeAfterRecord,
  onToggleAutoTranscribeAfterRecord,
  onToggleMicRecord,
  isLiveDictating,
  onToggleLiveDictate,
  onAddVoiceoverToTimeline,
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
}) => {
  const fontInputRef = useRef<HTMLInputElement>(null);
  const lutInputRef = useRef<HTMLInputElement>(null);
  const mediaInputRef = useRef<HTMLInputElement>(null);
  const logoInputRef = useRef<HTMLInputElement>(null);
  const srtInputRef = useRef<HTMLInputElement>(null);

  const [newBleepWord, setNewBleepWord] = useState('');
  const [findTerm, setFindTerm] = useState('');
  const [replaceTerm, setReplaceTerm] = useState('');
  const [diarizeCount, setDiarizeCount] = useState<number>(0);
  const [editSubSection, setEditSubSection] = useState<'transitions' | 'color' | 'speed' | 'media'>('transitions');

  // Inline Harfiyen Voiceover Studio state
  const [voMode, setVoMode] = useState<'single' | 'dual'>('single');
  const [voTone, setVoTone] = useState<'deep' | 'normal' | 'bright'>('normal');
  const [voVoice, setVoVoice] = useState<'Kore' | 'Puck' | 'Charon' | 'Fenrir' | 'Zephyr'>('Kore');
  const [voSecondVoice, setVoSecondVoice] = useState<'Kore' | 'Puck' | 'Charon' | 'Fenrir' | 'Zephyr'>('Puck');
  const [voText, setVoText] = useState('');
  const [voSecondText, setVoSecondText] = useState('');
  const [voSyncCaptions, setVoSyncCaptions] = useState(true);
  const [voGenerating, setVoGenerating] = useState(false);
  const [voError, setVoError] = useState<string | null>(null);
  const [voBlob, setVoBlob] = useState<Blob | null>(null);
  const [voUrl, setVoUrl] = useState<string | null>(null);
  const [voBrowserSpeaking, setVoBrowserSpeaking] = useState(false);

  useEffect(() => {
    return () => {
      if (voUrl) URL.revokeObjectURL(voUrl);
    };
  }, [voUrl]);

  const tabs: Array<{ id: InspectorTab; label: string }> = [
    { id: 'appearance', label: lang === 'tr' ? 'Görünüm' : 'Look' },
    { id: 'text', label: lang === 'tr' ? 'Metin' : 'Text' },
    { id: 'voiceover', label: lang === 'tr' ? 'Seslendirme' : 'Voiceover' },
    { id: 'edit', label: lang === 'tr' ? 'Kurgu' : 'Edit' },
    { id: 'audio', label: lang === 'tr' ? 'Ses' : 'Audio' },
  ];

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
          ? 'Önce seslendirilecek bir metin yazın veya transkriptten alın.'
          : 'Write script text or load from transcript first.'
      );
      return;
    }
    setVoGenerating(true);
    setVoError(null);
    try {
      const style =
        voTone === 'deep'
          ? 'Deep, rich, low-pitched broadcast voiceover'
          : voTone === 'bright'
            ? 'Crisp, bright, energetic creator narration'
            : 'Natural, balanced, studio-clear narrator';
      const resp = await fetch('/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: content,
          secondText: voMode === 'dual' ? voSecondText.trim() : '',
          mode: voMode,
          voiceName: voVoice,
          secondVoiceName: voSecondVoice,
          style,
          speakerOneName: lang === 'tr' ? 'Sunucu' : 'Host',
          speakerTwoName: lang === 'tr' ? 'Konuk' : 'Guest',
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'TTS failed');
      const blob = base64ToWavBlob(data.audioBase64 as string, data.mimeType || 'audio/wav');
      if (voUrl) URL.revokeObjectURL(voUrl);
      setVoBlob(blob);
      setVoUrl(URL.createObjectURL(blob));
    } catch (err: unknown) {
      setVoError(
        err instanceof Error
          ? err.message
          : lang === 'tr'
            ? 'Seslendirme üretilemedi.'
            : 'Voiceover generation failed.'
      );
    } finally {
      setVoGenerating(false);
    }
  };

  const handleInsertVoiceover = async () => {
    if (!voBlob) return;
    const spoken =
      voMode === 'dual' && voSecondText.trim()
        ? `${(voText || existingTranscriptText).trim()} ${voSecondText.trim()}`
        : (voText || existingTranscriptText).trim();
    await onAddVoiceoverToTimeline({
      wavBlob: voBlob,
      title: `Harfiyen_Ses_${voVoice}_${new Date().toTimeString().slice(0, 5).replace(':', '')}.wav`,
      spokenText: spoken,
      syncCaptions: voSyncCaptions,
    });
  };

  const displayMode: CaptionDisplayMode = captionStyle.displayMode ?? 'dual';

  return (
    <aside className="w-[336px] shrink-0 bg-[#111114] border-l border-[#242429] flex flex-col min-h-0 select-none">
      {/* Harfiyen-Style Top Tab Bar */}
      <div className="p-2 border-b border-[#242429] flex items-center gap-0.5 overflow-x-auto no-scrollbar shrink-0">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => onTabChange(tab.id)}
            className={`flex-1 py-1.5 px-1.5 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
              activeTab === tab.id
                ? 'bg-[#222228] text-[#F4F4F5]'
                : 'text-[#8E8E98] hover:text-[#F4F4F5]'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Inspector Scroll Body */}
      <div className="flex-1 overflow-y-auto p-3.5 space-y-4">
        {/* ==================== TAB 1: GÖRÜNÜM (KADRAJ, YÜZ TAKİBİ, ALTYAZI STİLİ) ==================== */}
        {activeTab === 'appearance' && (
          <div className="space-y-4">
            {/* Kadraj & Dikey Kırpma + MediaPipe BlazeFace Face/Speaker Tracking */}
            <div className="space-y-2.5 bg-[#16161A] border border-[#242429] rounded-md p-3">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-[#F4F4F5]">
                  {t(lang, 'cropAndFraming')}
                </span>
                <button
                  type="button"
                  onClick={() => onUpdateCropFrame({ ...DEFAULT_CROP_FRAME })}
                  className="text-[10px] text-[#8E8E98] hover:text-white"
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
                        ? 'bg-[#22222A] border-[#E5A93C] text-white font-semibold'
                        : 'bg-[#111114] border-[#242429] text-[#8E8E98] hover:text-white'
                    }`}
                  >
                    {ar === 'free' ? (lang === 'tr' ? 'Srb' : 'Free') : ar}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => onUpdateCropFrame({ fitMode: 'fill' })}
                  className={`py-1.5 text-[11px] font-medium rounded border transition-colors ${
                    cropFrame.fitMode === 'fill'
                      ? 'bg-[#22222A] border-[#E5A93C] text-white'
                      : 'bg-[#111114] border-[#242429] text-[#8E8E98] hover:text-white'
                  }`}
                >
                  {t(lang, 'fitModeFill')}
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateCropFrame({ fitMode: 'fit' })}
                  className={`py-1.5 text-[11px] font-medium rounded border transition-colors ${
                    cropFrame.fitMode === 'fit'
                      ? 'bg-[#22222A] border-[#E5A93C] text-white'
                      : 'bg-[#111114] border-[#242429] text-[#8E8E98] hover:text-white'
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
                    : 'bg-[#1B1B21] border-[#2A2A32] text-[#E4E4E7] hover:bg-[#24242C]'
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
                min={1}
                max={2.5}
                step={0.02}
                display={`${cropFrame.zoom.toFixed(2)}×`}
                onChange={(v) => onUpdateCropFrame({ zoom: v })}
              />

              {/* Real MediaPipe BlazeFace Neural Face & Speaker Tracking */}
              <div className="pt-2.5 mt-2 border-t border-[#242429] space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <ScanFace className="w-3.5 h-3.5 text-[#2FB37E]" />
                    <span className="text-[11px] font-semibold text-[#F4F4F5]">
                      {lang === 'tr' ? 'Yüz & Konuşan Kamera Takibi' : 'Face & Speaker Camera Track'}
                    </span>
                  </div>
                  {cropFrame.focalTrack.length > 0 && (
                    <button
                      type="button"
                      onClick={onClearFaceTracking}
                      className="text-[10px] text-[#8E8E98] hover:text-[#FCA5A5]"
                    >
                      {lang === 'tr' ? 'Sıfırla' : 'Clear'}
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-3 gap-1">
                  {(
                    [
                      { id: 'off' as CameraTrackMode, tr: 'Kapalı', en: 'Off' },
                      { id: 'face' as CameraTrackMode, tr: 'Yüz Tespiti', en: 'Face Track' },
                      { id: 'active_speaker' as CameraTrackMode, tr: 'Konuşan', en: 'Speaker' },
                    ]
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => onUpdateCropFrame({ trackingMode: m.id })}
                      className={`py-1 text-[10px] font-medium rounded border transition-colors ${
                        cropFrame.trackingMode === m.id
                          ? 'bg-[#172821] border-[#2FB37E] text-[#6EE7B7]'
                          : 'bg-[#111114] border-[#242429] text-[#8E8E98] hover:text-white'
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
                          ? 'bg-[#22222A] border-[#E5A93C] text-white'
                          : 'bg-[#111114] border-[#242429] text-[#8E8E98] hover:text-white'
                      }`}
                    >
                      {lang === 'tr' ? sm.tr : sm.en}
                    </button>
                  ))}
                </div>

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
                    <div className="space-y-1.5 bg-[#111114] border border-[#242429] rounded p-2">
                      <div className="flex items-center justify-between text-[10px] text-[#A1A1AA]">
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
                          className="text-[9px] text-[#8E8E98] hover:text-white"
                        >
                          {lang === 'tr' ? 'Varsayılan' : 'Reset'}
                        </button>
                      </div>
                      <SliderRow
                        label={lang === 'tr' ? 'Yumuşatma (Alpha)' : 'Smoothing (Alpha)'}
                        value={sp.alpha}
                        min={0.06}
                        max={0.85}
                        step={0.02}
                        display={`${Math.round(sp.alpha * 100)}%`}
                        onChange={(v) => patchSmoothing({ alpha: v })}
                      />
                      <SliderRow
                        label={lang === 'tr' ? 'Ölü Bölge (Deadzone)' : 'Deadzone'}
                        value={sp.deadzone}
                        min={0.002}
                        max={0.08}
                        step={0.002}
                        display={`${(sp.deadzone * 100).toFixed(1)}%`}
                        onChange={(v) => patchSmoothing({ deadzone: v })}
                      />
                      <SliderRow
                        label={lang === 'tr' ? 'Maks. Pan Hızı' : 'Max Pan Speed'}
                        value={sp.maxPanSpeed}
                        min={0.2}
                        max={1.6}
                        step={0.05}
                        display={`${sp.maxPanSpeed.toFixed(2)}×`}
                        onChange={(v) => patchSmoothing({ maxPanSpeed: v })}
                      />
                      <SliderRow
                        label={lang === 'tr' ? 'Konuşan Bekleme' : 'Speaker Hold'}
                        value={sp.speakerHoldSec}
                        min={0.3}
                        max={2.5}
                        step={0.1}
                        display={`${sp.speakerHoldSec.toFixed(1)}s`}
                        onChange={(v) => patchSmoothing({ speakerHoldSec: v })}
                      />
                      <SliderRow
                        label={lang === 'tr' ? '9:16 Göz Hizası' : '9:16 Headroom'}
                        value={sp.verticalHeadroom}
                        min={0.26}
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
                  className="w-full flex items-center justify-center gap-1.5 py-1.5 text-[11px] font-semibold rounded border border-[#2FB37E]/60 bg-[#13261F] hover:bg-[#19352A] disabled:opacity-50 text-[#6EE7B7] transition-colors"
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
                  <div className="space-y-1">
                    <div className="h-1.5 bg-[#09090B] rounded overflow-hidden">
                      <div
                        className="h-full bg-[#2FB37E] transition-all duration-150"
                        style={{ width: `${Math.max(5, Math.round(faceTrackProgress * 100))}%` }}
                      />
                    </div>
                    <p className="text-[10px] font-mono text-[#8E8E98] truncate">{faceTrackStage}</p>
                  </div>
                )}

                {cropFrame.focalTrack.length > 0 && !isScanningFaceTrack && (
                  <div className="space-y-1 bg-[#111114] border border-[#242429] rounded px-2 py-1.5 text-[10px]">
                    <div className="flex items-center justify-between text-[#A1A1AA]">
                      <span className="font-mono text-[#2FB37E]">
                        {cropFrame.focalTrack.length} {lang === 'tr' ? 'kamera noktası' : 'pts'}
                      </span>
                      <label className="flex items-center gap-1.5 cursor-pointer text-[#D4D4D8]">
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
                      <p className="font-mono text-[#71717A] truncate">
                        {cropFrame.trackingEngineLabel}
                      </p>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Dual Subtitle Display Mode (Original + Translation simultaneously on video) */}
            <div className="space-y-2 bg-[#16161A] border border-[#242429] rounded-md p-3">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-[#F4F4F5] flex items-center gap-1.5">
                  <Languages className="w-3.5 h-3.5 text-[#60A5FA]" />
                  {lang === 'tr' ? 'Ekranda Altyazı Görünümü' : 'On-Screen Subtitle Mode'}
                </span>
                <input
                  type="color"
                  title={lang === 'tr' ? 'Çeviri satırı rengi' : 'Translation line color'}
                  value={captionStyle.translationColor || '#93C5FD'}
                  onChange={(e) => onUpdateCaptionStyle({ translationColor: e.target.value })}
                  className="w-7 h-5 rounded bg-[#111114] border border-[#2C2C35] cursor-pointer"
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
                        ? 'bg-[#22222A] border-[#60A5FA] text-white font-semibold'
                        : 'bg-[#111114] border-[#242429] text-[#8E8E98] hover:text-white'
                    }`}
                  >
                    {lang === 'tr' ? mode.tr : mode.en}
                  </button>
                ))}
              </div>

              <div className="flex items-center justify-between gap-2 pt-1 text-[11px] text-[#D4D4D8]">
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
                    checked={captionStyle.showSpeakerNames !== false}
                    onChange={(e) => onUpdateCaptionStyle({ showSpeakerNames: e.target.checked })}
                    className="accent-[#E5A93C]"
                  />
                  {lang === 'tr' ? 'Konuşanın Adı' : 'Speaker Badge'}
                </label>
              </div>
            </div>

            {/* Harfiyen Scene Mode: Subtitles / Kinetic Typography (5x5) & Procedural Auras (4x5) */}
            <div className="space-y-2.5 bg-[#16161A] border border-[#242429] rounded-md p-3">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-[#F4F4F5] flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-[#E5A93C]" />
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
                        ? 'bg-[#22222A] border-[#E5A93C] text-white font-semibold'
                        : 'bg-[#111114] border-[#242429] text-[#8E8E98] hover:text-white'
                    }`}
                  >
                    {lang === 'tr' ? sm.tr : sm.en}
                  </button>
                ))}
              </div>

              {(captionStyle.sceneMode ?? 'subtitles') === 'kinetic' && (
                <div className="space-y-2 pt-1 border-t border-[#242429]">
                  <p className="text-[10px] text-[#8E8E98]">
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
                            ? 'bg-[#22222A] border-[#E5A93C] text-white'
                            : 'bg-[#111114] border-[#242429] text-[#8E8E98]'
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
                            ? 'bg-[#22222A] border-[#E5A93C] text-white'
                            : 'bg-[#111114] border-[#242429] text-[#8E8E98]'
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

              <div className="space-y-1.5 pt-1 border-t border-[#242429]">
                <p className="text-[10px] text-[#8E8E98]">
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
                          ? 'bg-[#22222A] border-[#60A5FA] text-white'
                          : 'bg-[#111114] border-[#242429] text-[#8E8E98]'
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
                            ? 'bg-[#22222A] border-[#60A5FA] text-white'
                            : 'bg-[#111114] border-[#242429] text-[#8E8E98]'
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
              <p className="text-[11px] font-medium text-[#D4D4D8] flex items-center gap-1.5">
                <SlidersHorizontal className="w-3 h-3 text-[#E5A93C]" />
                {lang === 'tr' ? 'Altyazı Temaları' : 'Caption Themes'}
              </p>
              <div className="grid grid-cols-2 gap-1.5">
                {HARFIYEN_CAPTION_THEMES.map((theme) => {
                  const isActive = captionStyle.presetId === theme.id;
                  return (
                    <button
                      key={theme.id}
                      type="button"
                      onClick={() => onUpdateCaptionStyle(theme.patch)}
                      className={`p-2 rounded border text-left transition-colors space-y-1 ${
                        isActive
                          ? 'bg-[#1D1D24] border-[#E5A93C]'
                          : 'bg-[#16161A] border-[#242429] hover:border-[#3A3A46]'
                      }`}
                    >
                      <div
                        style={{ backgroundColor: theme.previewBg }}
                        className="h-6 rounded px-1.5 flex items-center justify-center gap-1 text-[10px] font-bold tracking-tight overflow-hidden"
                      >
                        <span style={{ color: theme.previewText }}>Harf</span>
                        <span style={{ color: theme.previewAccent }}>iyen</span>
                      </div>
                      <p className="text-[10px] font-medium text-[#D4D4D8] truncate">
                        {lang === 'tr' ? theme.labelTr : theme.labelEn}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Typography, Animation, Colors, Stroke & Box */}
            <div className="space-y-3 pt-2 border-t border-[#242429]">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium text-[#D4D4D8]">
                  {t(lang, 'fontFamily')}
                </span>
                <button
                  type="button"
                  onClick={() => fontInputRef.current?.click()}
                  className="flex items-center gap-1 text-[11px] text-[#E5A93C] hover:text-[#F5C15C]"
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
                className="w-full bg-[#16161A] border border-[#27272E] rounded px-2.5 py-1.5 text-xs text-[#F4F4F5] focus:outline-none focus:border-[#3B82F6]"
              >
                {allFonts.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </select>

              <div className="grid grid-cols-2 gap-2">
                <div className="grid grid-cols-3 gap-0.5 bg-[#16161A] border border-[#242429] rounded p-0.5">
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
                          ? 'bg-[#2A2A34] text-white font-semibold'
                          : 'text-[#8E8E98]'
                      }`}
                    >
                      {c.label}
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-3 gap-0.5 bg-[#16161A] border border-[#242429] rounded p-0.5">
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
                          ? 'bg-[#2A2A34] text-white font-semibold'
                          : 'text-[#8E8E98]'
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
                max={96}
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
              <SliderRow
                label={t(lang, 'verticalPos')}
                value={captionStyle.positionY}
                min={14}
                max={90}
                display={`${captionStyle.positionY}%`}
                onChange={(v) => onUpdateCaptionStyle({ positionY: v })}
              />
              <SliderRow
                label={t(lang, 'wordsPerLine')}
                value={captionStyle.wordsPerLine}
                min={1}
                max={8}
                onChange={(v) => onUpdateCaptionStyle({ wordsPerLine: v })}
              />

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
                        ? 'bg-[#22222A] border-[#E5A93C] text-white'
                        : 'bg-[#16161A] border-[#242429] text-[#8E8E98]'
                    }`}
                  >
                    {anim.label}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-3 gap-2">
                <label className="space-y-1 text-[10px] text-[#A1A1AA]">
                  <span className="block truncate">{t(lang, 'textColor')}</span>
                  <input
                    type="color"
                    value={captionStyle.textColor}
                    onChange={(e) => onUpdateCaptionStyle({ textColor: e.target.value })}
                    className="w-full h-7 rounded bg-[#16161A] border border-[#27272E] cursor-pointer"
                  />
                </label>
                <label className="space-y-1 text-[10px] text-[#A1A1AA]">
                  <span className="block truncate">{t(lang, 'activeColor')}</span>
                  <input
                    type="color"
                    value={captionStyle.activeColor}
                    onChange={(e) => onUpdateCaptionStyle({ activeColor: e.target.value })}
                    className="w-full h-7 rounded bg-[#16161A] border border-[#27272E] cursor-pointer"
                  />
                </label>
                <label className="space-y-1 text-[10px] text-[#A1A1AA]">
                  <span className="block truncate">{lang === 'tr' ? 'Kenarlık' : 'Stroke'}</span>
                  <input
                    type="color"
                    value={captionStyle.strokeColor}
                    onChange={(e) => onUpdateCaptionStyle({ strokeColor: e.target.value })}
                    className="w-full h-7 rounded bg-[#16161A] border border-[#27272E] cursor-pointer"
                  />
                </label>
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

              <label className="flex items-center justify-between text-xs text-[#D4D4D8] cursor-pointer">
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

              <label className="flex items-center justify-between text-xs text-[#D4D4D8] cursor-pointer">
                <span>{t(lang, 'captionShadow')}</span>
                <input
                  type="checkbox"
                  checked={captionStyle.shadowEnabled}
                  onChange={(e) => onUpdateCaptionStyle({ shadowEnabled: e.target.checked })}
                  className="accent-[#E5A93C]"
                />
              </label>
            </div>

            {/* Harfiyen Logo / Watermark Overlay */}
            <div className="bg-[#16161A] border border-[#242429] rounded-md p-3 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-[#F4F4F5] flex items-center gap-1.5">
                  <FileImage className="w-3.5 h-3.5 text-[#2FB37E]" />
                  {lang === 'tr' ? 'Logo Yerleşimi' : 'Logo Overlay'}
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => logoInputRef.current?.click()}
                    className="text-[10px] font-medium text-[#60A5FA] hover:underline flex items-center gap-1"
                  >
                    <Upload className="w-3 h-3" />
                    {lang === 'tr' ? 'Logo Yükle' : 'Upload'}
                  </button>
                  {logoOverlay?.dataUrl && (
                    <button
                      type="button"
                      onClick={onClearLogo}
                      className="text-[10px] text-[#8E8E98] hover:text-[#FCA5A5]"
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
                        className="w-7 h-7 object-contain rounded bg-[#0E0E12] border border-[#2A2A32] p-0.5 shrink-0"
                      />
                      <span className="text-[11px] text-[#D4D4D8] truncate">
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
                            ? 'bg-[#22222A] border-[#2FB37E] text-white'
                            : 'bg-[#111114] border-[#242429] text-[#8E8E98]'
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
                <p className="text-[10px] text-[#8E8E98]">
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
            <div className="bg-[#16161A] border border-[#242429] rounded-md p-3 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-[#F4F4F5] flex items-center gap-1.5">
                  <Languages className="w-3.5 h-3.5 text-[#60A5FA]" />
                  {lang === 'tr' ? 'Çeviri (Eşzamanlı T2 Kanalı)' : 'Translation (Simultaneous T2)'}
                </span>
                <span className="text-[10px] font-mono text-[#8E8E98]">
                  {(transcriptionLang === 'auto' ? 'OTO' : transcriptionLang.toUpperCase())} →{' '}
                  {targetTranslationLang.toUpperCase()}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <span className="text-[10px] text-[#8E8E98]">
                    {lang === 'tr' ? 'Hedef Dil' : 'Target Lang'}
                  </span>
                  <select
                    value={targetTranslationLang}
                    onChange={(e) =>
                      onChangeTargetTranslationLang(e.target.value as TargetLangCode)
                    }
                    className="w-full bg-[#0E0E12] border border-[#2C2C35] rounded px-2 py-1.5 text-[11px] text-[#F4F4F5] focus:outline-none focus:border-[#3B82F6]"
                  >
                    {SUPPORTED_LANGUAGES.map((l) => (
                      <option key={l.code} value={l.code}>
                        {lang === 'tr' ? l.labelTr : l.labelEn}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <span className="text-[10px] text-[#8E8E98]">
                    {lang === 'tr' ? 'Çeviri Motoru' : 'Engine'}
                  </span>
                  <select
                    value={translationModel}
                    onChange={(e) =>
                      onChangeTranslationModel(e.target.value as TranslationModelId)
                    }
                    className="w-full bg-[#0E0E12] border border-[#2C2C35] rounded px-2 py-1.5 text-[11px] text-[#F4F4F5] focus:outline-none focus:border-[#3B82F6]"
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
                  className="harfiyen-primary-btn flex-1 flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-semibold bg-[#2563EB] hover:bg-[#3B82F6] disabled:opacity-45 text-white rounded-md transition-colors whitespace-nowrap"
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
                    className="p-2 bg-[#1F1F26] hover:bg-[#2A2A34] border border-[#2F2F38] text-[#A1A1AA] hover:text-[#FCA5A5] rounded-md"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {isTranslating && (
                <div className="h-1.5 bg-[#09090B] rounded-full overflow-hidden">
                  <div
                    className="h-full bg-[#60A5FA] transition-all duration-150"
                    style={{ width: `${Math.max(8, translateProgress)}%` }}
                  />
                </div>
              )}

              <p className="text-[10px] text-[#8E8E98] leading-snug">
                {lang === 'tr'
                  ? 'Çeviri orijinal transkripti silmez; T1 (Transkript) ve T2 (Çeviri) zaman çizelgesinde ve videoda eşzamanlı görünür.'
                  : 'Translation preserves the original transcript; T1 and T2 appear simultaneously on timeline and video.'}
              </p>
            </div>

            {/* Timing & Audio Sync Fine Offset + Jump Cut Silences */}
            <div className="bg-[#16161A] border border-[#242429] rounded-md p-3 space-y-2.5">
              <p className="text-[11px] font-semibold text-[#F4F4F5]">
                {lang === 'tr' ? 'Zamanlama & Ses Senkronu' : 'Timing & Audio Sync'}
              </p>

              <div className="grid grid-cols-4 gap-1">
                {[-0.5, -0.1, 0.1, 0.5].map((delta) => (
                  <button
                    key={delta}
                    type="button"
                    disabled={captionsCount === 0}
                    onClick={() => onShiftCaptions(delta)}
                    className="py-1.5 text-[11px] font-mono bg-[#111114] hover:bg-[#22222A] disabled:opacity-40 border border-[#27272E] text-[#E4E4E7] rounded transition-colors"
                  >
                    {delta > 0 ? `+${delta}s` : `${delta}s`}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={onJumpCutSilences}
                  className="flex items-center justify-center gap-1.5 py-1.5 px-2 text-[11px] font-medium bg-[#18181C] hover:bg-[#222228] border border-[#27272E] text-[#E5A93C] rounded transition-colors whitespace-nowrap"
                >
                  <Scissors className="w-3 h-3 shrink-0" />
                  {t(lang, 'jumpCutSilences')}
                </button>
                <button
                  type="button"
                  onClick={onRunLocalAudioSegment}
                  title={
                    lang === 'tr'
                      ? 'Ses dalga formundaki yüksek sesli bölümleri zaman çizelgesinde düzenlenebilir blok olarak işaretler'
                      : 'Marks loud audio intervals as editable blocks on the timeline'
                  }
                  className="flex items-center justify-center gap-1.5 py-1.5 px-2 text-[11px] font-medium bg-[#18181C] hover:bg-[#222228] border border-[#27272E] text-[#D4D4D8] rounded transition-colors whitespace-nowrap"
                >
                  <AudioWaveform className="w-3 h-3 shrink-0" />
                  {lang === 'tr' ? 'Ses Aralıklarını İşaretle' : 'Mark Speech Spans'}
                </button>
              </div>

              <div className="flex items-center justify-between pt-1">
                <label className="flex items-center gap-1.5 text-[11px] text-[#D4D4D8] cursor-pointer">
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
                    className="text-[11px] text-[#60A5FA] hover:underline"
                  >
                    + {t(lang, 'addWord')}
                  </button>
                  {captionsCount > 0 && (
                    <button
                      type="button"
                      onClick={onClearCaptions}
                      className="text-[11px] text-[#8E8E98] hover:text-[#E5484D]"
                    >
                      {t(lang, 'clearCaptions')}
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Harfiyen Speaker Diarization */}
            <div className="bg-[#16161A] border border-[#242429] rounded-md p-3 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-[#F4F4F5] flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5 text-[#E5A93C]" />
                  {lang === 'tr' ? 'Konuşmacıları Ayır' : 'Speaker Diarization'}
                </span>
                <select
                  value={diarizeCount}
                  onChange={(e) => setDiarizeCount(parseInt(e.target.value, 10))}
                  className="bg-[#0E0E12] border border-[#2C2C35] rounded px-1.5 py-0.5 text-[10px] text-[#F4F4F5]"
                >
                  <option value={0}>{lang === 'tr' ? 'Otomatik' : 'Auto'}</option>
                  <option value={2}>2</option>
                  <option value={3}>3</option>
                  <option value={4}>4</option>
                </select>
              </div>
              <button
                type="button"
                disabled={isDiarizing || captionsCount === 0}
                onClick={() => onRunDiarization(diarizeCount)}
                className="w-full flex items-center justify-center gap-1.5 py-1.5 px-2.5 text-xs font-medium bg-[#1F1F26] hover:bg-[#2A2A34] disabled:opacity-40 border border-[#2F2F38] text-[#F4F4F5] rounded transition-colors"
              >
                {isDiarizing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Users className="w-3.5 h-3.5 text-[#E5A93C]" />}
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
                  {speakers.map((spk) => (
                    <div key={spk.id} className="flex items-center gap-1.5">
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: spk.color }}
                      />
                      <input
                        value={spk.name}
                        onChange={(e) => onRenameSpeaker(spk.id, e.target.value)}
                        className="flex-1 bg-[#0E0E12] border border-[#2C2C35] rounded px-2 py-1 text-[11px] text-[#F4F4F5] focus:outline-none focus:border-[#E5A93C]"
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Smart Retake & Filler Cleaner + Turkish Number Rules + SRT/VTT Import */}
            <div className="bg-[#16161A] border border-[#242429] rounded-md p-3 space-y-2">
              <p className="text-[11px] font-semibold text-[#F4F4F5] flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-[#2FB37E]" />
                {lang === 'tr' ? 'Akıllı Temizlik, Sayılar & SRT' : 'Smart Clean, Numbers & SRT'}
              </p>

              <button
                type="button"
                disabled={captionsCount === 0}
                onClick={onCleanFillersAndRetakes}
                className="w-full flex items-center justify-center gap-1.5 py-1.5 px-2.5 text-[11px] font-medium bg-[#182420] hover:bg-[#1F302A] disabled:opacity-40 border border-[#2B5948] text-[#6EE7B7] rounded transition-colors"
              >
                <Scissors className="w-3 h-3 shrink-0" />
                {lang === 'tr' ? 'Tekrar Çekim & Dolgu Temizle (ııı/eee)' : 'Clean Fillers & Repeated Takes'}
              </button>

              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  disabled={captionsCount === 0}
                  onClick={() => onApplyNumberRule('tdk')}
                  className="py-1.5 px-2 text-[10px] font-medium bg-[#111114] hover:bg-[#1F1F26] disabled:opacity-40 border border-[#27272E] text-[#D4D4D8] rounded transition-colors"
                >
                  {lang === 'tr' ? 'TDK (1–9 Yazı / 10+)' : 'Style (1–9 Words)'}
                </button>
                <button
                  type="button"
                  disabled={captionsCount === 0}
                  onClick={() => onApplyNumberRule('digits')}
                  className="py-1.5 px-2 text-[10px] font-medium bg-[#111114] hover:bg-[#1F1F26] disabled:opacity-40 border border-[#27272E] text-[#D4D4D8] rounded transition-colors"
                >
                  {lang === 'tr' ? 'Hepsi Rakam (1, 2, 3)' : 'All Digits (1, 2, 3)'}
                </button>
              </div>

              <button
                type="button"
                onClick={() => srtInputRef.current?.click()}
                className="w-full flex items-center justify-center gap-1.5 py-1.5 px-2 text-[11px] font-medium bg-[#18181C] hover:bg-[#222228] border border-[#27272E] text-[#D4D4D8] rounded transition-colors"
              >
                <Upload className="w-3 h-3 text-[#60A5FA]" />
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
            <div className="bg-[#16161A] border border-[#242429] rounded-md p-3 space-y-2">
              <p className="text-[11px] font-semibold text-[#F4F4F5] flex items-center gap-1.5">
                <Replace className="w-3.5 h-3.5 text-[#E5A93C]" />
                {lang === 'tr' ? 'Bul & Değiştir' : 'Find & Replace'}
              </p>
              <div className="grid grid-cols-2 gap-1.5">
                <input
                  value={findTerm}
                  onChange={(e) => setFindTerm(e.target.value)}
                  placeholder={lang === 'tr' ? 'Bul' : 'Find'}
                  className="w-full bg-[#0E0E12] border border-[#2C2C35] rounded px-2 py-1.5 text-xs text-[#F4F4F5] focus:outline-none focus:border-[#3B82F6]"
                />
                <input
                  value={replaceTerm}
                  onChange={(e) => setReplaceTerm(e.target.value)}
                  placeholder={lang === 'tr' ? 'Değiştir' : 'Replace'}
                  className="w-full bg-[#0E0E12] border border-[#2C2C35] rounded px-2 py-1.5 text-xs text-[#F4F4F5] focus:outline-none focus:border-[#3B82F6]"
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
                className="w-full py-1.5 text-xs font-medium bg-[#1F1F26] hover:bg-[#2A2A34] disabled:opacity-40 border border-[#2F2F38] text-[#F4F4F5] rounded transition-colors"
              >
                {lang === 'tr' ? 'Tümünü Değiştir' : 'Replace All'}
              </button>
            </div>

            {/* Harfiyen Bleep & Censorship */}
            <div className="bg-[#16161A] border border-[#242429] rounded-md p-3 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-[#F4F4F5] flex items-center gap-1.5">
                  <ShieldAlert className="w-3.5 h-3.5 text-[#E5484D]" />
                  {lang === 'tr' ? 'Sansür & Bip Ayarları' : 'Bleep & Censorship'}
                </span>
                <button
                  type="button"
                  onClick={onAutoScanProfanity}
                  className="text-[11px] font-medium text-[#E5A93C] hover:underline"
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
                        ? 'bg-[#26181A] border-[#E5484D] text-white'
                        : 'bg-[#111114] border-[#242429] text-[#8E8E98] hover:text-white'
                    }`}
                  >
                    {mode.label}
                  </button>
                ))}
              </div>

              <label className="flex items-center justify-between text-xs text-[#D4D4D8] cursor-pointer pt-1">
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
                            ? 'bg-[#26181A] border-[#E5484D] text-white'
                            : 'bg-[#111114] border-[#242429] text-[#8E8E98]'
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
              <div className="pt-2 border-t border-[#242429] space-y-2">
                <p className="text-[11px] font-medium text-[#D4D4D8]">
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
                    className="flex-1 bg-[#0E0E12] border border-[#2C2C35] rounded px-2 py-1 text-xs text-[#F4F4F5] focus:outline-none"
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
                    className="p-1.5 bg-[#222228] hover:bg-[#2E2E38] text-white rounded"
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
                        className="flex items-center gap-1 px-2 py-0.5 bg-[#231417] border border-[#5C242B] text-[#FCA5A5] rounded"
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

        {/* ==================== TAB 3: SESLENDİRME (HARFİYEN INLINE VOICEOVER + MIC) ==================== */}
        {activeTab === 'voiceover' && (
          <div className="space-y-4">
            <div className="bg-[#16161A] border border-[#242429] rounded-md p-3 space-y-3">
              <div className="space-y-1">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-[#A1A1AA]">
                  {lang === 'tr' ? 'SESLENDİRME' : 'VOICEOVER'}
                </p>
                <p className="text-[11px] text-[#8E8E98] leading-relaxed">
                  {lang === 'tr'
                    ? 'Transkript veya çeviri metnini stüdyo sesiyle yeniden okuyun; üretilen 24kHz WAV kaydı doğrudan A1 kanalına yerleşir.'
                    : 'Re-voice your transcript or translation with studio AI narration and drop 24kHz WAV straight onto A1.'}
                </p>
              </div>

              {/* Single vs Dual Speaker */}
              <div className="grid grid-cols-2 gap-1 bg-[#111114] border border-[#242429] rounded p-0.5">
                <button
                  type="button"
                  onClick={() => setVoMode('single')}
                  className={`flex items-center justify-center gap-1 py-1 text-[11px] font-medium rounded transition-colors ${
                    voMode === 'single' ? 'bg-[#2A2A34] text-white' : 'text-[#8E8E98]'
                  }`}
                >
                  <Volume2 className="w-3 h-3" />
                  {lang === 'tr' ? 'Tek Konuşmacı' : 'Single'}
                </button>
                <button
                  type="button"
                  onClick={() => setVoMode('dual')}
                  className={`flex items-center justify-center gap-1 py-1 text-[11px] font-medium rounded transition-colors ${
                    voMode === 'dual' ? 'bg-[#2A2A34] text-white' : 'text-[#8E8E98]'
                  }`}
                >
                  <Users className="w-3 h-3" />
                  {lang === 'tr' ? 'Çift (Podcast)' : 'Dual'}
                </button>
              </div>

              {/* Harfiyen Tone Selector: Kalın | Normal | İnce */}
              <div className="space-y-1">
                <span className="text-[11px] text-[#A1A1AA]">
                  {lang === 'tr' ? 'Ton' : 'Tone'}
                </span>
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
                      className={`py-1.5 text-[11px] font-medium rounded border transition-colors ${
                        voTone === tn.id
                          ? 'bg-[#22222A] border-[#3B82F6] text-white'
                          : 'bg-[#111114] border-[#242429] text-[#8E8E98]'
                      }`}
                    >
                      {lang === 'tr' ? tn.tr : tn.en}
                    </button>
                  ))}
                </div>
              </div>

              {/* Voice Character Select */}
              <div className="space-y-1">
                <span className="text-[11px] text-[#A1A1AA]">
                  {lang === 'tr' ? 'Ses Karakteri' : 'Voice'}
                </span>
                <select
                  value={voVoice}
                  onChange={(e) => setVoVoice(e.target.value as typeof voVoice)}
                  className="w-full bg-[#0E0E12] border border-[#2C2C35] rounded px-2.5 py-1.5 text-xs text-[#F4F4F5] focus:outline-none focus:border-[#3B82F6]"
                >
                  {VOICES.map((v) => (
                    <option key={v.id} value={v.id}>
                      {lang === 'tr' ? v.tr : v.en}
                    </option>
                  ))}
                </select>
              </div>

              {voMode === 'dual' && (
                <div className="space-y-1">
                  <span className="text-[11px] text-[#A1A1AA]">
                    {lang === 'tr' ? '2. Konuşmacı Sesi' : 'Speaker 2 Voice'}
                  </span>
                  <select
                    value={voSecondVoice}
                    onChange={(e) => setVoSecondVoice(e.target.value as typeof voSecondVoice)}
                    className="w-full bg-[#0E0E12] border border-[#2C2C35] rounded px-2.5 py-1.5 text-xs text-[#F4F4F5] focus:outline-none focus:border-[#3B82F6]"
                  >
                    {VOICES.map((v) => (
                      <option key={v.id} value={v.id}>
                        {lang === 'tr' ? v.tr : v.en}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Quick Fill from Transcript or Translation */}
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={!existingTranscriptText.trim()}
                  onClick={() => setVoText(existingTranscriptText.trim())}
                  className="flex-1 flex items-center justify-center gap-1 py-1 px-2 text-[10px] font-medium bg-[#18181C] hover:bg-[#22222A] disabled:opacity-40 border border-[#27272E] text-[#D4D4D8] rounded"
                >
                  <FileText className="w-3 h-3 text-[#E5A93C]" />
                  {lang === 'tr' ? 'Transkripti Al' : 'Use Transcript'}
                </button>
                <button
                  type="button"
                  disabled={!existingTranslationText.trim()}
                  onClick={() => setVoText(existingTranslationText.trim())}
                  className="flex-1 flex items-center justify-center gap-1 py-1 px-2 text-[10px] font-medium bg-[#18181C] hover:bg-[#22222A] disabled:opacity-40 border border-[#27272E] text-[#93C5FD] rounded"
                >
                  <Languages className="w-3 h-3 text-[#60A5FA]" />
                  {lang === 'tr' ? 'Çeviriyi Al' : 'Use Translation'}
                </button>
              </div>

              <textarea
                rows={3}
                value={voText}
                onChange={(e) => setVoText(e.target.value)}
                placeholder={
                  lang === 'tr'
                    ? 'Seslendirilecek metni yazın veya yukarıdan transkripti alın...'
                    : 'Type voiceover script or load from transcript above...'
                }
                className="w-full bg-[#0E0E12] border border-[#2C2C35] focus:border-[#3B82F6] rounded p-2.5 text-xs text-[#F4F4F5] placeholder:text-[#5A5A64] focus:outline-none resize-none"
              />

              {voMode === 'dual' && (
                <textarea
                  rows={2}
                  value={voSecondText}
                  onChange={(e) => setVoSecondText(e.target.value)}
                  placeholder={lang === 'tr' ? '2. konuşmacı yanıtı...' : 'Speaker 2 response...'}
                  className="w-full bg-[#0E0E12] border border-[#2C2C35] focus:border-[#3B82F6] rounded p-2 text-xs text-[#F4F4F5] placeholder:text-[#5A5A64] focus:outline-none resize-none"
                />
              )}

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleBrowserSpeak}
                  className="flex items-center justify-center gap-1 px-2.5 py-2 text-[11px] font-medium bg-[#18181C] hover:bg-[#22222A] border border-[#27272E] text-[#D4D4D8] rounded-md"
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
                  className="harfiyen-primary-btn flex-1 flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-semibold bg-[#2563EB] hover:bg-[#3B82F6] disabled:opacity-45 text-white rounded-md transition-colors"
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
                      ? 'Seslendir (WAV)'
                      : 'Voiceover (WAV)'}
                </button>
              </div>

              {voError && (
                <p className="text-[11px] text-[#FCA5A5] bg-[#E5484D]/10 border border-[#E5484D]/35 rounded px-2 py-1.5">
                  {voError}
                </p>
              )}

              {voUrl && voBlob && (
                <div className="bg-[#111114] border border-[#3B82F6]/50 rounded p-2.5 space-y-2">
                  <audio src={voUrl} controls className="w-full h-8" />
                  <label className="flex items-center gap-1.5 text-[11px] text-[#D4D4D8] cursor-pointer">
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
                      download={`Harfiyen_${voVoice}.wav`}
                      className="flex items-center justify-center gap-1 px-2.5 py-1.5 text-[11px] bg-[#1F1F26] border border-[#2F2F38] text-[#D4D4D8] rounded"
                    >
                      <Download className="w-3 h-3" />
                      WAV
                    </a>
                    <button
                      type="button"
                      onClick={() => void handleInsertVoiceover()}
                      className="flex-1 flex items-center justify-center gap-1 py-1.5 text-[11px] font-semibold bg-[#E5A93C] hover:bg-[#F5C15C] text-[#09090B] rounded"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      {lang === 'tr' ? "A1 Kanalına Ekle" : 'Add to Track A1'}
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Microphone Recording & Live Dictation */}
            <div className="bg-[#16161A] border border-[#242429] rounded-md p-3 space-y-2.5">
              <p className="text-[11px] font-semibold text-[#F4F4F5]">
                {lang === 'tr' ? 'Mikrofon Kaydı & Canlı Dikte' : 'Microphone & Live Dictation'}
              </p>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={onToggleMicRecord}
                  className={`flex items-center justify-center gap-1.5 py-2 px-2 text-xs font-medium rounded border transition-colors ${
                    isRecordingMic
                      ? 'bg-[#E5484D] border-[#E5484D] text-white'
                      : 'bg-[#1F1F26] hover:bg-[#2A2A34] border-[#2F2F38] text-[#F4F4F5]'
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
                      ? 'bg-[#E5484D]/20 border-[#E5484D] text-[#FCA5A5]'
                      : 'bg-[#1F1F26] hover:bg-[#2A2A34] border-[#2F2F38] text-[#F4F4F5]'
                  }`}
                >
                  {isLiveDictating ? (
                    <MicOff className="w-3.5 h-3.5" />
                  ) : (
                    <Mic className="w-3.5 h-3.5 text-[#60A5FA]" />
                  )}
                  {isLiveDictating ? t(lang, 'stopDictate') : t(lang, 'liveDictateLocal')}
                </button>
              </div>

              {isRecordingMic && (
                <div className="space-y-1">
                  <div className="h-1.5 bg-[#09090B] rounded-full overflow-hidden">
                    <div
                      className="h-full bg-[#E5484D] transition-all duration-75"
                      style={{
                        width: `${Math.min(100, Math.max(6, Math.round(micInputLevel * 100)))}%`,
                      }}
                    />
                  </div>
                  <p className="text-[10px] font-mono text-[#FCA5A5]">
                    {lang === 'tr' ? 'REC · A1 kanalına kaydediliyor...' : 'REC · Recording to A1...'}
                  </p>
                </div>
              )}

              <label className="flex items-center gap-1.5 text-[11px] text-[#A1A1AA] cursor-pointer">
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

        {/* ==================== TAB 4: KURGU (14 GEÇİŞ + FADE EĞRİLERİ, RENK/LUT, HIZ, MEDYA) ==================== */}
        {activeTab === 'edit' && (
          <div className="space-y-4">
            {/* Compact Sub-Pill Selector for Editroom NLE Tools */}
            <div className="grid grid-cols-4 gap-1 bg-[#16161A] border border-[#242429] rounded p-0.5">
              {(
                [
                  { id: 'transitions' as const, tr: 'Geçişler', en: 'FX' },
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
                      ? 'bg-[#2A2A34] text-white font-semibold'
                      : 'text-[#8E8E98] hover:text-white'
                  }`}
                >
                  {lang === 'tr' ? sub.tr : sub.en}
                </button>
              ))}
            </div>

            {/* SUB 1: EDITROOM 14 ADVANCED TRANSITIONS + CUSTOM FADE CURVES + BATCH APPLY */}
            {editSubSection === 'transitions' && (
              <>
                {!selectedClip || selectedClip.type === 'audio' ? (
                  <p className="text-xs text-[#8E8E98] leading-relaxed py-8 text-center">
                    {t(lang, 'noClipSelected')}
                  </p>
                ) : (
                  <div className="space-y-4">
                    {/* Transition Duration & Fade Curve */}
                    <div className="bg-[#16161A] border border-[#242429] rounded-md p-3 space-y-3">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-semibold text-[#F4F4F5] flex items-center gap-1.5">
                          <Sparkles className="w-3.5 h-3.5 text-[#E5A93C]" />
                          {lang === 'tr' ? 'Geçiş Süresi & Eğri' : 'Transition Timing & Curve'}
                        </span>
                        <span className="text-[10px] font-mono text-[#E5A93C]">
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
                        <span className="text-[10px] text-[#A1A1AA]">
                          {lang === 'tr' ? 'Editroom Fade Eğrisi' : 'Editroom Fade Curve'}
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
                                    ? 'bg-[#22222A] border-[#E5A93C] text-white'
                                    : 'bg-[#111114] border-[#242429] text-[#8E8E98]'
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

                    {/* Transition In (14 presets) */}
                    <div className="space-y-2">
                      <label className="text-[11px] font-medium text-[#D4D4D8] block">
                        {t(lang, 'transitionIn')} (14)
                      </label>
                      <div className="grid grid-cols-2 gap-1">
                        {TRANSITION_OPTIONS.map((tr) => (
                          <button
                            key={tr.id}
                            type="button"
                            onClick={() => onUpdateClip(selectedClip.id, { transitionIn: tr.id })}
                            className={`py-1.5 px-2 text-[11px] rounded border text-left truncate transition-colors ${
                              selectedClip.transitionIn === tr.id
                                ? 'bg-[#22222A] border-[#E5A93C] text-white font-medium'
                                : 'bg-[#16161A] border-[#242429] text-[#8E8E98] hover:text-white'
                            }`}
                          >
                            {lang === 'tr' ? tr.labelTr : tr.labelEn}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Transition Out (14 presets) */}
                    <div className="space-y-2 pt-2 border-t border-[#242429]">
                      <label className="text-[11px] font-medium text-[#D4D4D8] block">
                        {t(lang, 'transitionOut')} (14)
                      </label>
                      <div className="grid grid-cols-2 gap-1">
                        {TRANSITION_OPTIONS.map((tr) => (
                          <button
                            key={tr.id}
                            type="button"
                            onClick={() => onUpdateClip(selectedClip.id, { transitionOut: tr.id })}
                            className={`py-1.5 px-2 text-[11px] rounded border text-left truncate transition-colors ${
                              selectedClip.transitionOut === tr.id
                                ? 'bg-[#22222A] border-[#38BDF8] text-white font-medium'
                                : 'bg-[#16161A] border-[#242429] text-[#8E8E98] hover:text-white'
                            }`}
                          >
                            {lang === 'tr' ? tr.labelTr : tr.labelEn}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Opacity Fades + Batch Apply to All V1 */}
                    <div className="space-y-3 pt-2 border-t border-[#242429]">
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
                        className="w-full py-2 px-3 text-xs font-medium bg-[#1F1F26] hover:bg-[#2A2A34] border border-[#2F2F38] text-[#E5A93C] rounded-md transition-colors"
                      >
                        {lang === 'tr'
                          ? 'Bu Geçişi Tüm V1 Kliplerine Uygula'
                          : 'Apply Transition to All V1 Clips'}
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}

            {/* SUB 2: COLOR GRADING & .CUBE LUT */}
            {editSubSection === 'color' && (
              <>
                {!selectedClip || selectedClip.type === 'audio' ? (
                  <p className="text-xs text-[#8E8E98] leading-relaxed py-8 text-center">
                    {t(lang, 'noClipSelected')}
                  </p>
                ) : (
                  <div className="space-y-4">
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={onCopyGrade}
                        className="flex items-center justify-center gap-1 py-1.5 px-2 text-[11px] font-medium bg-[#18181C] hover:bg-[#222228] border border-[#27272E] rounded text-[#D4D4D8]"
                      >
                        <ClipboardCopy className="w-3 h-3" />
                        {t(lang, 'copyGrade')}
                      </button>
                      <button
                        type="button"
                        disabled={!copiedGrade}
                        onClick={onPasteGrade}
                        className="flex items-center justify-center gap-1 py-1.5 px-2 text-[11px] font-medium bg-[#18181C] hover:bg-[#222228] disabled:opacity-40 border border-[#27272E] rounded text-[#D4D4D8]"
                      >
                        <ClipboardPaste className="w-3 h-3" />
                        {t(lang, 'pasteGrade')}
                      </button>
                      <button
                        type="button"
                        onClick={onToggleSplitCompare}
                        className={`flex items-center justify-center gap-1 py-1.5 px-2 text-[11px] font-medium rounded border ${
                          splitCompare
                            ? 'bg-[#22222A] border-[#E5A93C] text-[#E5A93C]'
                            : 'bg-[#18181C] border-[#27272E] text-[#D4D4D8]'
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
                        className="flex items-center justify-center gap-1 py-1.5 px-2 text-[11px] font-medium bg-[#18181C] hover:bg-[#222228] border border-[#27272E] rounded text-[#8E8E98]"
                      >
                        <RotateCcw className="w-3 h-3" />
                        {t(lang, 'reset')}
                      </button>
                    </div>

                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <p className="text-[11px] font-medium text-[#D4D4D8]">{t(lang, 'lutPreset')}</p>
                        <button
                          type="button"
                          onClick={() => lutInputRef.current?.click()}
                          className="flex items-center gap-1 text-[11px] text-[#E5A93C]"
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
                            className={`py-1.5 px-2 text-[11px] font-medium rounded border text-left truncate ${
                              selectedClip.color.lut === lut.id
                                ? 'bg-[#22222A] border-[#E5A93C] text-[#F4F4F5]'
                                : 'bg-[#16161A] border-[#242429] text-[#8E8E98]'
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
                            className={`py-1.5 px-2 text-[11px] font-medium rounded border text-left truncate ${
                              selectedClip.color.lut === 'custom' &&
                              selectedClip.color.customLutId === clut.id
                                ? 'bg-[#22222A] border-[#E5A93C] text-[#F4F4F5]'
                                : 'bg-[#16161A] border-[#242429] text-[#A1A1AA]'
                            }`}
                          >
                            .cube · {clut.name}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-3 pt-2 border-t border-[#242429]">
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
              </>
            )}

            {/* SUB 3: SPEED, REVERSE, FREEZE, TEXT/SOLID & TRANSFORM */}
            {editSubSection === 'speed' && (
              <>
                {!selectedClip ? (
                  <p className="text-xs text-[#8E8E98] leading-relaxed py-8 text-center">
                    {t(lang, 'noClipSelected')}
                  </p>
                ) : (
                  <div className="space-y-4">
                    {selectedClip.type === 'text' && selectedClip.textConfig && (
                      <div className="space-y-2 bg-[#16161A] border border-[#242429] rounded-md p-3">
                        <p className="text-[11px] font-semibold text-[#60A5FA]">
                          {lang === 'tr' ? 'Metin Katmanı' : 'Title Layer'}
                        </p>
                        <input
                          value={selectedClip.textConfig.content}
                          onChange={(e) =>
                            onUpdateClip(selectedClip.id, {
                              textConfig: { ...selectedClip.textConfig!, content: e.target.value },
                            })
                          }
                          className="w-full bg-[#0E0E12] border border-[#2C2C35] rounded px-2.5 py-1.5 text-xs text-[#F4F4F5]"
                        />
                        <input
                          value={selectedClip.textConfig.subtext ?? ''}
                          placeholder={lang === 'tr' ? 'Alt başlık' : 'Subtitle'}
                          onChange={(e) =>
                            onUpdateClip(selectedClip.id, {
                              textConfig: { ...selectedClip.textConfig!, subtext: e.target.value },
                            })
                          }
                          className="w-full bg-[#0E0E12] border border-[#2C2C35] rounded px-2.5 py-1.5 text-xs text-[#D4D4D8]"
                        />
                      </div>
                    )}

                    {selectedClip.type === 'solid' && selectedClip.solidConfig && (
                      <div className="space-y-2 bg-[#16161A] border border-[#242429] rounded-md p-3">
                        <p className="text-[11px] font-semibold text-[#E5A93C]">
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
                            className="w-full h-7 rounded bg-[#0E0E12] border border-[#2C2C35]"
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
                            className="w-full h-7 rounded bg-[#0E0E12] border border-[#2C2C35]"
                          />
                        </div>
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
                              ? 'bg-[#22222A] border-[#E5A93C] text-white'
                              : 'bg-[#16161A] border-[#242429] text-[#8E8E98]'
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
                            ? 'bg-[#22222A] border-[#E5A93C] text-[#E5A93C]'
                            : 'bg-[#16161A] border-[#242429] text-[#D4D4D8]'
                        }`}
                      >
                        {t(lang, 'reverseClip')}
                      </button>
                      <button
                        type="button"
                        onClick={onToggleFreezeFrame}
                        className={`flex items-center justify-center gap-1 py-1.5 px-2 text-[11px] font-medium rounded border ${
                          selectedClip.frozenAt != null
                            ? 'bg-[#162536] border-[#60A5FA] text-[#93C5FD]'
                            : 'bg-[#16161A] border-[#242429] text-[#D4D4D8]'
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
                              ? 'bg-[#22222A] border-[#E5A93C] text-[#F4F4F5]'
                              : 'bg-[#16161A] border-[#242429] text-[#8E8E98]'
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
                      <div className="space-y-2.5 pt-2 border-t border-[#242429]">
                        <div className="flex items-center justify-between">
                          <span className="text-[11px] font-medium text-[#D4D4D8]">
                            {lang === 'tr' ? 'Dönüşüm' : 'Transform'}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              onUpdateClip(selectedClip.id, { transform: { ...DEFAULT_TRANSFORM } })
                            }
                            className="text-[10px] text-[#8E8E98] hover:text-white"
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
                    className="flex items-center justify-center gap-1.5 py-1.5 px-2 text-xs font-medium bg-[#1B1B21] hover:bg-[#25252D] text-[#F4F4F5] border border-[#2A2A32] rounded-md"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    {t(lang, 'importFiles')}
                  </button>
                  <button
                    type="button"
                    onClick={onMountFolder}
                    className="flex items-center justify-center gap-1.5 py-1.5 px-2 text-xs font-medium bg-[#1B1B21] hover:bg-[#25252D] text-[#F4F4F5] border border-[#2A2A32] rounded-md"
                  >
                    <FolderOpen className="w-3.5 h-3.5" />
                    {t(lang, 'localFolder')}
                  </button>
                  <button
                    type="button"
                    onClick={onAddTextLayer}
                    className="flex items-center justify-center gap-1.5 py-1.5 px-2 text-xs font-medium bg-[#18181C] hover:bg-[#222228] text-[#D4D4D8] border border-[#27272E] rounded-md"
                  >
                    <Type className="w-3.5 h-3.5 text-[#60A5FA]" />
                    {t(lang, 'addTextLayer')}
                  </button>
                  <button
                    type="button"
                    onClick={onAddSolidLayer}
                    className="flex items-center justify-center gap-1.5 py-1.5 px-2 text-xs font-medium bg-[#18181C] hover:bg-[#222228] text-[#D4D4D8] border border-[#27272E] rounded-md"
                  >
                    <Palette className="w-3.5 h-3.5 text-[#E5A93C]" />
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
                  <p className="text-[11px] text-[#8E8E98] truncate">
                    {lang === 'tr' ? 'Klasör:' : 'Folder:'}{' '}
                    <span className="text-[#F4F4F5]">{mountedFolderName}</span>
                  </p>
                )}

                {assets.length === 0 ? (
                  <div className="py-8 px-3 text-center border border-dashed border-[#27272E] rounded-md text-[11px] text-[#8E8E98]">
                    {t(lang, 'emptyMediaDesc')}
                  </div>
                ) : (
                  <div className="space-y-2">
                    {assets.map((asset) => (
                      <div
                        key={asset.id}
                        className="bg-[#16161A] border border-[#242429] rounded-md p-2 space-y-1.5"
                      >
                        <div className="flex items-center gap-2">
                          <div className="w-12 h-8 shrink-0 rounded bg-[#09090B] border border-[#242429] overflow-hidden flex items-center justify-center">
                            {asset.thumbnailUrl ? (
                              <img
                                src={asset.thumbnailUrl}
                                alt={asset.name}
                                className="w-full h-full object-cover"
                              />
                            ) : asset.type === 'audio' ? (
                              <FileAudio className="w-4 h-4 text-[#2FB37E]" />
                            ) : asset.type === 'image' ? (
                              <FileImage className="w-4 h-4 text-[#3B82F6]" />
                            ) : (
                              <FileVideo className="w-4 h-4 text-[#E5A93C]" />
                            )}
                          </div>
                          <div className="flex-1 min-w-0">
                            <p className="text-xs font-medium text-[#F4F4F5] truncate">
                              {asset.name}
                            </p>
                            <p className="text-[10px] font-mono text-[#8E8E98]">
                              {formatTimecode(asset.duration, 30)}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 pt-1 border-t border-[#222228]">
                          <button
                            type="button"
                            onClick={() => onAddAssetToTimeline(asset)}
                            className="flex-1 flex items-center justify-center gap-1 py-1 text-[11px] text-[#D4D4D8] hover:text-white hover:bg-[#26262E] rounded"
                          >
                            <Plus className="w-3 h-3" />
                            {t(lang, 'addToTimeline')}
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteAsset(asset.id)}
                            className="p-1 text-[#71717A] hover:text-[#E5484D] rounded"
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
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[#D4D4D8] font-medium">Master Output</span>
                <span className="font-mono tabular-nums text-[#8E8E98]">
                  {audioLevel > 0.01 ? `${(20 * Math.log10(audioLevel)).toFixed(1)} dB` : '-∞ dB'}
                </span>
              </div>
              <div className="space-y-1 bg-[#0B0B0E] p-2 rounded border border-[#242429]">
                {[0, 1].map((ch) => {
                  const pct = Math.min(100, Math.round(audioLevel * (ch === 0 ? 100 : 94)));
                  return (
                    <div key={ch} className="h-1.5 w-full bg-[#1C1C22] rounded-sm overflow-hidden">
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

            <div className="space-y-1.5 pt-2 border-t border-[#242429]">
              <button
                type="button"
                onClick={onCutToBeat}
                className="w-full flex items-center justify-between py-2 px-3 text-xs font-medium bg-[#18181C] hover:bg-[#222228] border border-[#27272E] rounded text-[#E5A93C]"
              >
                <span className="flex items-center gap-1.5">
                  <Music className="w-3.5 h-3.5" />
                  {t(lang, 'cutToBeat')}
                </span>
                {detectedBpm && (
                  <span className="font-mono text-[10px] text-[#A1A1AA]">{detectedBpm} BPM</span>
                )}
              </button>

              <button
                type="button"
                onClick={onAutoBalanceAudio}
                className="w-full flex items-center justify-center gap-1.5 py-1.5 px-3 text-xs font-medium bg-[#18181C] hover:bg-[#222228] border border-[#27272E] rounded text-[#D4D4D8]"
              >
                <Activity className="w-3.5 h-3.5 text-[#2FB37E]" />
                {t(lang, 'autoBalanceAudio')}
              </button>

              {selectedClip?.type === 'video' && (
                <button
                  type="button"
                  onClick={onDetachAudio}
                  className="w-full flex items-center justify-center gap-1.5 py-1.5 px-3 text-xs font-medium bg-[#18181C] hover:bg-[#222228] border border-[#27272E] rounded text-[#D4D4D8]"
                >
                  <Scissors className="w-3.5 h-3.5 text-[#60A5FA]" />
                  {t(lang, 'detachAudio')}
                </button>
              )}
            </div>

            {selectedClip && (
              <div className="space-y-3 pt-3 border-t border-[#242429]">
                <p className="text-[11px] font-medium text-[#D4D4D8] truncate">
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

            <div className="space-y-2 pt-3 border-t border-[#242429]">
              <p className="text-[11px] font-medium text-[#D4D4D8]">{t(lang, 'loudnessTarget')}</p>
              <div className="grid grid-cols-3 gap-1.5">
                {([-14, -16, -23] as const).map((lufs) => (
                  <button
                    key={lufs}
                    type="button"
                    onClick={() => onChangeTargetLufs(lufs)}
                    className={`py-1.5 px-2 text-[11px] font-mono rounded border ${
                      targetLufs === lufs
                        ? 'bg-[#22222A] border-[#E5A93C] text-white'
                        : 'bg-[#16161A] border-[#242429] text-[#8E8E98]'
                    }`}
                  >
                    {lufs} LUFS
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2.5 pt-3 border-t border-[#242429]">
              <p className="text-[11px] font-medium text-[#D4D4D8]">{t(lang, 'trackMixer')}</p>
              {tracks
                .filter((tr) => tr.type !== 'caption' && tr.type !== 'translation')
                .map((tr) => (
                  <div
                    key={tr.id}
                    className="bg-[#16161A] border border-[#242429] rounded p-2.5 space-y-2"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-[#E4E4E7]">
                        {tr.id} · {tr.name}
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => onUpdateTrack(tr.id, { muted: !tr.muted })}
                          className={`p-1 rounded text-[10px] ${
                            tr.muted
                              ? 'bg-[#E5484D] text-white'
                              : 'text-[#8E8E98] bg-[#222228]'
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
                              : 'text-[#8E8E98] bg-[#222228]'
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
  );
};
