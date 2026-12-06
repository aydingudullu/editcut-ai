import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AudioWaveform,
  Camera,
  Check,
  ChevronDown,
  Clapperboard,
  Columns2,
  Cpu,
  Crop,
  Download,
  FilePlus2,
  FileUp,
  FolderOpen,
  FolderPlus,
  Frame,
  Moon,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Save,
  ScanLine,
  Settings,
  SkipBack,
  SkipForward,
  Sparkles,
  Star,
  StepBack,
  StepForward,
  Subtitles,
  Sun,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  AiProviderId,
  AiProviderStatus,
  AspectRatio,
  AutoEditPlan,
  CameraTrackMode,
  CaptionStyle,
  CaptionWord,
  ColorGrade,
  ComputeDeviceMode,
  CropFrame,
  CustomLut,
  DEFAULT_CAPTION_STYLE,
  DEFAULT_COLOR_GRADE,
  DEFAULT_CROP_FRAME,
  DEFAULT_STUDIO_SETTINGS,
  DEFAULT_TRANSFORM,
  ExportFormat,
  ExportResolution,
  FadeCurve,
  Language,
  LocalModelId,
  LogoOverlayConfig,
  MagicAction,
  MediaAsset,
  OllamaModelInfo,
  ProjectState,
  ScoreboardCorner,
  ScoreboardOcrConfig,
  ScoreboardOcrReading,
  ShortcutAction,
  SMOOTHING_PRESET_PARAMS,
  StudioSettings,
  TargetLangCode,
  TimelineClip,
  TimelineMarker,
  TimelineTrack,
  ToolMode,
  TranscriptionLangCode,
  TransitionType,
  TranslationModelId,
  VideoSceneAnalysis,
} from './types/studio';
import {
  alignTextToCaptions,
  applyTurkishNumberRules,
  diarizeCaptionsFromAudio,
  encodePcm16kToWavBase64,
  exportToPlainText,
  exportToSRT,
  exportToVTT,
  extractWaveformPeaks,
  formatTimecode,
  isProfaneWord,
  parseLocalMagicPrompt,
  parseSrtOrVttBuffer,
} from './engine/harfiyenEngine';
import {
  detectRepeatedTakesAndFillers,
  exportProjectToFcpxml,
  exportProjectToPremiereXml,
} from './engine/nleExportEngine';
import {
  deleteLocalProject,
  detectRuntimeCapabilities,
  detectWebGpuAdapterInfo,
  listLocalProjects,
  loadStudioSettings,
  pickLocalDirectoryFiles,
  saveBlobToDisk,
  saveLocalProject,
  saveStudioSettings,
} from './engine/storageBridge';
import {
  computeSpeedRampTime,
  getCanvasResolution,
  renderStudioFrame,
} from './engine/compositor';
import {
  clearLoadedPipelines,
  detectSpeechSegmentsFromPcm,
  groupCaptionWordsIntoPhrases,
  HARFIYEN_MODEL_SPECS,
  redistributeTranslatedPhrasesToWords,
  resampleTo16kMonoFloat32,
  transcribeWithLocalOnnxModel,
  translateCaptionsWithLocalOnnx,
} from './engine/localModelEngine';
import { parseCubeLut } from './engine/cubeLutEngine';
import {
  computeAssetRmsDb,
  detectBeatsFromBlob,
  encodeStereoPcmToWavBlob,
  mixTimelineAudioToStereoPcm,
} from './engine/audioAnalysisEngine';
import {
  exportVideoWithWebCodecsMp4,
  getExportPixelDimensions,
} from './engine/mp4ExportEngine';
import {
  buildLocalSceneAnalyses,
  extractKeyframesForAssets,
} from './engine/videoVisionEngine';
import {
  applyAutoEditPlanToProject,
  buildLocalAutoEditPlan,
} from './engine/trailerTemplateEngine';
import {
  resmoothFocalTrack,
  scanVideoForFaceAndSpeakerTracking,
} from './engine/faceTrackingEngine';
import {
  buildUnifiedDirectorCuts,
  computeRoiDelta,
  cropScoreboardRoiFromVideo,
  detectHighlightsFromOcrReadings,
  detectVisualSceneCuts,
  requestScoreboardOcrBatch,
} from './engine/directorOcrEngine';
import { runMatchHighlightAnalyzer } from './engine/matchHighlightAnalyzer';
import {
  callOllamaDirectJson,
  discoverOllamaModels,
  isLocalOllamaUrl,
  RECOMMENDED_OLLAMA_MODELS,
} from './engine/ollamaClient';
import { MediaHarfiyenPanel } from './components/MediaHarfiyenPanel';
import { InspectorPanel, InspectorTab } from './components/InspectorPanel';
import { TimelinePanel } from './components/TimelinePanel';
import { ExportModal, MagicModal } from './components/StudioModals';
import { SettingsModal, SettingsTab } from './components/SettingsModal';
import { DirectorGenerateParams, TrailerStudioModal } from './components/TrailerStudioModal';
import { VoiceoverStudioModal } from './components/VoiceoverStudioModal';
import { t } from './i18n/translations';

const INITIAL_TRACKS: TimelineTrack[] = [
  { id: 'V2', name: 'Overlay', type: 'video', muted: false, solo: false, locked: false, hidden: false, volume: 1, pan: 0 },
  { id: 'V1', name: 'Video', type: 'video', muted: false, solo: false, locked: false, hidden: false, volume: 1, pan: 0 },
  { id: 'A1', name: 'Ses 1', type: 'audio', muted: false, solo: false, locked: false, hidden: false, volume: 1, pan: 0 },
  { id: 'A2', name: 'Müzik', type: 'audio', muted: false, solo: false, locked: false, hidden: false, volume: 0.75, pan: 0 },
  { id: 'T1', name: 'Transkript', type: 'caption', muted: false, solo: false, locked: false, hidden: false, volume: 1, pan: 0 },
  { id: 'T2', name: 'Çeviri', type: 'translation', muted: false, solo: false, locked: false, hidden: false, volume: 1, pan: 0 },
];

function createEmptyProject(lang: Language): ProjectState {
  return {
    id: `proj_${Date.now()}`,
    name: lang === 'tr' ? 'Adsız Proje' : 'Untitled Project',
    aspectRatio: '16:9',
    cropFrame: { ...DEFAULT_CROP_FRAME },
    fps: 30,
    targetLufs: -14,
    tracks: INITIAL_TRACKS.map((tr) => ({ ...tr })),
    clips: [],
    markers: [],
    inOut: { inPoint: null, outPoint: null },
    beatTimes: [],
    detectedBpm: null,
    captions: [],
    translatedCaptions: [],
    speakers: [],
    captionStyle: { ...DEFAULT_CAPTION_STYLE },
    logoOverlay: undefined,
    customFonts: [],
    customLuts: [],
    directorSceneCuts: [],
    updatedAt: Date.now(),
  };
}

function normalizeLoadedProject(raw: Partial<ProjectState>, lang: Language): ProjectState {
  const base = createEmptyProject(lang);
  const loadedTracks: TimelineTrack[] =
    Array.isArray(raw.tracks) && raw.tracks.length > 0
      ? raw.tracks.map((tr) =>
          tr.id === 'C1' && tr.type === 'caption'
            ? { ...tr, id: 'T1', name: 'Transkript' }
            : { ...tr }
        )
      : base.tracks;
  if (!loadedTracks.some((tr) => tr.type === 'translation')) {
    loadedTracks.push({
      id: 'T2',
      name: lang === 'tr' ? 'Çeviri' : 'Translation',
      type: 'translation',
      muted: false,
      solo: false,
      locked: false,
      hidden: false,
      volume: 1,
      pan: 0,
    });
  }
  return {
    ...base,
    ...raw,
    cropFrame: {
      ...DEFAULT_CROP_FRAME,
      ...(raw.cropFrame ?? {}),
      smoothingParams: {
        ...SMOOTHING_PRESET_PARAMS[raw.cropFrame?.trackingSmoothing ?? 'balanced'],
        ...(raw.cropFrame?.smoothingParams ?? {}),
      },
      focalTrack: Array.isArray(raw.cropFrame?.focalTrack) ? raw.cropFrame!.focalTrack : [],
      rawFocalTrack: Array.isArray(raw.cropFrame?.rawFocalTrack)
        ? raw.cropFrame!.rawFocalTrack
        : undefined,
    },
    inOut: { inPoint: raw.inOut?.inPoint ?? null, outPoint: raw.inOut?.outPoint ?? null },
    markers: Array.isArray(raw.markers) ? raw.markers : [],
    beatTimes: Array.isArray(raw.beatTimes) ? raw.beatTimes : [],
    detectedBpm: typeof raw.detectedBpm === 'number' ? raw.detectedBpm : null,
    customFonts: Array.isArray(raw.customFonts) ? raw.customFonts : [],
    customLuts: Array.isArray(raw.customLuts) ? raw.customLuts : [],
    captionStyle: {
      ...DEFAULT_CAPTION_STYLE,
      ...(raw.captionStyle ?? {}),
      customProfanity: Array.isArray(raw.captionStyle?.customProfanity)
        ? raw.captionStyle!.customProfanity
        : [],
    },
    tracks: loadedTracks,
    clips: Array.isArray(raw.clips) ? raw.clips : [],
    captions: Array.isArray(raw.captions) ? raw.captions : [],
    translatedCaptions: Array.isArray(raw.translatedCaptions) ? raw.translatedCaptions : [],
    speakers: Array.isArray(raw.speakers) ? raw.speakers : [],
    logoOverlay: raw.logoOverlay,
    matchScorebug: raw.matchScorebug,
    directorSceneCuts: Array.isArray(raw.directorSceneCuts) ? raw.directorSceneCuts : [],
  };
}

function formatKeyEventCombo(e: KeyboardEvent): string {
  const parts: string[] = [];
  if (e.ctrlKey || e.metaKey) parts.push('Ctrl');
  if (e.shiftKey) parts.push('Shift');
  if (e.altKey) parts.push('Alt');
  const k = e.key === ' ' ? 'Space' : e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if (!['Control', 'Meta', 'Shift', 'Alt'].includes(k)) {
    parts.push(k);
  }
  return parts.join('+');
}

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

export default function App() {
  const [lang, setLang] = useState<Language>('tr');
  const [settings, setSettings] = useState<StudioSettings>(() =>
    loadStudioSettings(DEFAULT_STUDIO_SETTINGS)
  );
  const [project, setProject] = useState<ProjectState>(() => createEmptyProject('tr'));
  const [historyPast, setHistoryPast] = useState<ProjectState[]>([]);
  const [historyFuture, setHistoryFuture] = useState<ProjectState[]>([]);

  const [assets, setAssets] = useState<MediaAsset[]>([]);
  const [mountedFolderName, setMountedFolderName] = useState<string | null>(null);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('appearance');
  const [selectedClipId, setSelectedClipId] = useState<string | null>(null);
  const [copiedGrade, setCopiedGrade] = useState<ColorGrade | null>(null);

  const [currentTime, setCurrentTime] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [masterVolume, setMasterVolume] = useState<number>(() => {
    try {
      const saved = localStorage.getItem('editroom_master_vol');
      const v = saved != null ? parseFloat(saved) : 1;
      return Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 1;
    } catch {
      return 1;
    }
  });
  const masterVolumeRef = useRef(masterVolume);
  masterVolumeRef.current = masterVolume;
  const [toolMode, setToolMode] = useState<ToolMode>('select');
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [showSafeMargins, setShowSafeMargins] = useState(false);
  const [splitCompare, setSplitCompare] = useState(false);
  const [splitCompareX, setSplitCompareX] = useState(0.5);
  const [cropOverlayOpen, setCropOverlayOpen] = useState(false);
  const [audioLevel, setAudioLevel] = useState(0);
  const [isDiarizing, setIsDiarizing] = useState(false);
  const [isStageDragging, setIsStageDragging] = useState(false);
  const [forceRenderTick, setForceRenderTick] = useState(0);

  // Modals & Async States
  const [magicOpen, setMagicOpen] = useState(false);
  const [trailerOpen, setTrailerOpen] = useState(false);
  const [voiceoverOpen, setVoiceoverOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<SettingsTab>('models');

  // Multi-Provider AI, Ollama Live Discovery & Multimodal Video Director States
  const [aiProviders, setAiProviders] = useState<AiProviderStatus[]>([]);
  const [ollamaModels, setOllamaModels] = useState<OllamaModelInfo[]>(RECOMMENDED_OLLAMA_MODELS);
  const [ollamaReachable, setOllamaReachable] = useState(false);
  const [ollamaVia, setOllamaVia] = useState<'browser' | 'server' | 'offline'>('offline');
  const [isLoadingOllamaModels, setIsLoadingOllamaModels] = useState(false);
  const [sceneAnalyses, setSceneAnalyses] = useState<VideoSceneAnalysis[]>([]);
  const [isAnalyzingVideo, setIsAnalyzingVideo] = useState(false);
  const [isGeneratingPlan, setIsGeneratingPlan] = useState(false);
  const [generatedPlan, setGeneratedPlan] = useState<AutoEditPlan | null>(null);
  const [directorError, setDirectorError] = useState<string | null>(null);

  // Harfiyen Vertical Face / Active Speaker Camera Tracking States
  const [isScanningFaceTrack, setIsScanningFaceTrack] = useState(false);
  const [faceTrackProgress, setFaceTrackProgress] = useState(0);
  const [faceTrackStage, setFaceTrackStage] = useState('');

  // Director Overlay & Periodic Match Scoreboard OCR Highlight Trigger States
  const [directorOverlayEnabled, setDirectorOverlayEnabled] = useState(false);
  const [directorPanelOpen, setDirectorPanelOpen] = useState(false);
  const [ocrConfig, setOcrConfig] = useState<ScoreboardOcrConfig>({
    enabled: false,
    corner: 'bottom-left',
    intervalSec: 3,
    autoMarkHighlights: true,
  });
  const [ocrScanning, setOcrScanning] = useState(false);
  const [ocrProgress, setOcrProgress] = useState(0);
  const [ocrStage, setOcrStage] = useState('');
  const [lastOcrReading, setLastOcrReading] = useState<ScoreboardOcrReading | null>(null);
  const [ocrError, setOcrError] = useState<string | null>(null);
  const [isScanningScenes, setIsScanningScenes] = useState(false);
  const [sceneScanProgress, setSceneScanProgress] = useState(0);
  const lastOcrSigRef = useRef<Uint8Array | null>(null);
  const lastOcrReadingRef = useRef<ScoreboardOcrReading | null>(null);
  lastOcrReadingRef.current = lastOcrReading;
  const ocrBusyRef = useRef(false);

  // Harfiyen Real Microphone Recorder States
  const [isRecordingMic, setIsRecordingMic] = useState(false);
  const [micRecordSeconds, setMicRecordSeconds] = useState(0);
  const [micInputLevel, setMicInputLevel] = useState(0);
  const [autoTranscribeAfterRecord, setAutoTranscribeAfterRecord] = useState(true);

  const [isTranscribing, setIsTranscribing] = useState(false);
  const [transcribeProgress, setTranscribeProgress] = useState(0);
  const [transcribeStage, setTranscribeStage] = useState('');
  const [isTranslating, setIsTranslating] = useState(false);
  const [translateProgress, setTranslateProgress] = useState(0);
  const [translateStage, setTranslateStage] = useState('');
  const [isLiveDictating, setIsLiveDictating] = useState(false);
  const [transcribeError, setTranscribeError] = useState<string | null>(null);

  // Header Dropdowns & Hidden File Inputs
  const [gpuAvailable, setGpuAvailable] = useState(false);
  const [gpuAdapterLabel, setGpuAdapterLabel] = useState('WASM (CPU)');
  const [computeMenuOpen, setComputeMenuOpen] = useState(false);
  const [projectsMenuOpen, setProjectsMenuOpen] = useState(false);
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const computeMenuRef = useRef<HTMLDivElement>(null);
  const projectsMenuRef = useRef<HTMLDivElement>(null);
  const modelMenuRef = useRef<HTMLDivElement>(null);
  const headerFileInputRef = useRef<HTMLInputElement>(null);
  const harfiyenImportRef = useRef<HTMLInputElement>(null);
  const srtStageInputRef = useRef<HTMLInputElement>(null);

  const [isMagicApplying, setIsMagicApplying] = useState(false);
  const [magicSummary, setMagicSummary] = useState<string | null>(null);
  const [magicError, setMagicError] = useState<string | null>(null);

  const [isRendering, setIsRendering] = useState(false);
  const [renderProgress, setRenderProgress] = useState(0);
  const [renderStage, setRenderStage] = useState('');

  const [savedProjects, setSavedProjects] = useState<ProjectState[]>([]);
  const [toast, setToast] = useState<string | null>(null);
  const [stageViewport, setStageViewport] = useState({ width: 0, height: 0 });

  // Refs for real-time compositor, canvas overlays, & Web Audio engine
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageWrapperRef = useRef<HTMLDivElement>(null);
  const stageBoxRef = useRef<HTMLDivElement>(null);
  const mediaElementsRef = useRef<Map<string, HTMLVideoElement | HTMLImageElement>>(new Map());
  const audioElementsRef = useRef<Map<string, HTMLAudioElement>>(new Map());
  const audioCtxRef = useRef<AudioContext | null>(null);
  const bleepOscRef = useRef<OscillatorNode | null>(null);
  const bleepGainRef = useRef<GainNode | null>(null);
  const speechRecRef = useRef<SpeechRecognitionLike | null>(null);
  const micRecorderRef = useRef<MediaRecorder | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const micAudioCtxRef = useRef<AudioContext | null>(null);
  const micIntervalRef = useRef<number | null>(null);
  const micChunksRef = useRef<BlobPart[]>([]);
  const micStartPlayheadRef = useRef(0);
  const currentTimeRef = useRef(0);
  const projectRef = useRef(project);
  projectRef.current = project;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const splitCompareRef = useRef(splitCompare);
  splitCompareRef.current = splitCompare;
  const splitCompareXRef = useRef(splitCompareX);
  splitCompareXRef.current = splitCompareX;
  const cropOverlayOpenRef = useRef(cropOverlayOpen);
  cropOverlayOpenRef.current = cropOverlayOpen;

  // Drag states for interactive Crop Box & Split Compare bar
  const [overlayDrag, setOverlayDrag] = useState<
    | null
    | { kind: 'split' }
    | { kind: 'crop-pan'; startX: number; startY: number; initFocalX: number; initFocalY: number }
    | {
        kind: 'crop-scale';
        startX: number;
        startY: number;
        initZoom: number;
        initFreeW: number;
        initFreeH: number;
      }
  >(null);

  const capabilities = useMemo(() => detectRuntimeCapabilities(), []);

  const assetsMap = useMemo(() => {
    const map = new Map<string, MediaAsset>();
    for (const a of assets) map.set(a.id, a);
    return map;
  }, [assets]);

  const customLutsMap = useMemo(() => {
    const map = new Map<string, CustomLut>();
    for (const l of project.customLuts) map.set(l.id, l);
    return map;
  }, [project.customLuts]);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 2800);
  }, []);

  const handleUpdateSettings = useCallback((patch: Partial<StudioSettings>) => {
    setSettings((prev) => {
      const next: StudioSettings = {
        ...prev,
        ...patch,
        shortcuts: patch.shortcuts ? { ...prev.shortcuts, ...patch.shortcuts } : prev.shortcuts,
      };
      saveStudioSettings(next);
      return next;
    });
  }, []);

  // Sync Dark / Light theme attribute on <html>
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', settings.theme || 'dark');
  }, [settings.theme]);

  // Detect real WebGPU adapter vendor/architecture (e.g. nvidia ampere, apple, intel)
  useEffect(() => {
    setGpuAvailable(capabilities.hasWebGPU);
    if (capabilities.hasWebGPU) {
      setGpuAdapterLabel('WebGPU');
    }
    detectWebGpuAdapterInfo()
      .then((info) => {
        setGpuAvailable(info.available);
        setGpuAdapterLabel(info.label);
      })
      .catch(() => {});
  }, [capabilities.hasWebGPU]);

  // Close Header Dropdowns when clicking outside
  useEffect(() => {
    if (!computeMenuOpen && !projectsMenuOpen && !modelMenuOpen) return;
    const onDocDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (computeMenuRef.current && !computeMenuRef.current.contains(target)) {
        setComputeMenuOpen(false);
      }
      if (projectsMenuRef.current && !projectsMenuRef.current.contains(target)) {
        setProjectsMenuOpen(false);
      }
      if (modelMenuRef.current && !modelMenuRef.current.contains(target)) {
        setModelMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onDocDown);
    return () => window.removeEventListener('mousedown', onDocDown);
  }, [computeMenuOpen, projectsMenuOpen, modelMenuOpen]);

  const handleChangeMasterVolume = useCallback((vol: number) => {
    const clamped = Math.max(0, Math.min(1, Number(vol.toFixed(2))));
    setMasterVolume(clamped);
    try {
      localStorage.setItem('editroom_master_vol', String(clamped));
    } catch {
      // ignore storage quota errors
    }
  }, []);

  const handleChangeComputeDevice = useCallback(
    (mode: ComputeDeviceMode) => {
      handleUpdateSettings({ computeDevice: mode });
      clearLoadedPipelines();
      setComputeMenuOpen(false);
      const label =
        mode === 'webgpu'
          ? lang === 'tr'
            ? 'Ekran kartı (WebGPU)'
            : 'GPU (WebGPU)'
          : mode === 'wasm'
            ? lang === 'tr'
              ? 'İşlemci (WASM)'
              : 'CPU (WASM)'
            : lang === 'tr'
              ? 'Otomatik (GPU → CPU)'
              : 'Auto (GPU → CPU)';
      showToast(
        lang === 'tr'
          ? `Model çalışma birimi: ${label}`
          : `Model compute device: ${label}`
      );
    },
    [handleUpdateSettings, lang, showToast]
  );

  // Observe center video stage wrapper so 16:9 / 9:16 / 4:5 / 1:1 / free never clip
  useEffect(() => {
    const el = stageWrapperRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const cr = entries[0]?.contentRect;
      if (cr) {
        setStageViewport({ width: cr.width, height: cr.height });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Fetch multi-provider AI readiness from server proxy
  const refreshAiProviders = useCallback(() => {
    fetch('/api/ai/providers')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data && Array.isArray(data.providers)) {
          setAiProviders(data.providers as AiProviderStatus[]);
        }
      })
      .catch(() => {});
  }, []);

  const refreshOllamaModels = useCallback(async () => {
    setIsLoadingOllamaModels(true);
    try {
      const res = await discoverOllamaModels(settingsRef.current.ollamaBaseUrl);
      setOllamaModels(res.models);
      setOllamaReachable(res.reachable);
      setOllamaVia(res.via);
      // If Ollama is connected and has installed models, auto-select an installed model if current selection isn't installed
      if (res.reachable && res.installedCount > 0) {
        const installed = res.models.filter((m) => m.installed);
        const cur = (settingsRef.current.ollamaModel || '').trim().toLowerCase();
        const hasCurrent = installed.some((m) => m.name.toLowerCase() === cur);
        if (!hasCurrent && installed[0]) {
          const preferred = installed.find((m) => m.supportsVision) ?? installed[0];
          handleUpdateSettings({ ollamaModel: preferred.name });
        }
      }
    } finally {
      setIsLoadingOllamaModels(false);
    }
  }, [handleUpdateSettings]);

  useEffect(() => {
    refreshAiProviders();
    void refreshOllamaModels();
  }, [refreshAiProviders, refreshOllamaModels]);

  const commitProject = useCallback(
    (updater: (prev: ProjectState) => ProjectState, recordHistory = true) => {
      setProject((prev) => {
        const next = updater(prev);
        if (recordHistory) {
          setHistoryPast((p) => [...p.slice(-39), prev]);
          setHistoryFuture([]);
        }
        return { ...next, updatedAt: Date.now() };
      });
    },
    []
  );

  const handleUndo = useCallback(() => {
    setHistoryPast((past) => {
      if (past.length === 0) return past;
      const previous = past[past.length - 1];
      setHistoryFuture((f) => [projectRef.current, ...f.slice(0, 39)]);
      setProject(previous);
      return past.slice(0, -1);
    });
  }, []);

  const handleRedo = useCallback(() => {
    setHistoryFuture((future) => {
      if (future.length === 0) return future;
      const next = future[0];
      setHistoryPast((p) => [...p.slice(-39), projectRef.current]);
      setProject(next);
      return future.slice(1);
    });
  }, []);

  const totalDuration = useMemo(() => {
    let maxEnd = 0;
    for (const c of project.clips) {
      if (c.startTime + c.duration > maxEnd) maxEnd = c.startTime + c.duration;
    }
    for (const w of project.captions) {
      if (w.endTime > maxEnd) maxEnd = w.endTime;
    }
    return Math.max(14, maxEnd);
  }, [project.clips, project.captions]);

  const selectedClip = useMemo(
    () => project.clips.find((c) => c.id === selectedClipId) ?? null,
    [project.clips, selectedClipId]
  );

  const directorSceneCuts = useMemo(
    () => buildUnifiedDirectorCuts(project, generatedPlan, lang),
    [project, generatedPlan, lang]
  );

  const directorOverlayStateRef = useRef({
    enabled: directorOverlayEnabled,
    lang,
    sceneCuts: directorSceneCuts,
    totalDuration,
    ocrEnabled: ocrConfig.enabled,
    ocrScanning,
    ocrCorner: ocrConfig.corner,
    lastOcrReading,
    planTitle: generatedPlan?.title,
  });
  directorOverlayStateRef.current = {
    enabled: directorOverlayEnabled,
    lang,
    sceneCuts: directorSceneCuts,
    totalDuration,
    ocrEnabled: ocrConfig.enabled,
    ocrScanning,
    ocrCorner: ocrConfig.corner,
    lastOcrReading,
    planTitle: generatedPlan?.title,
  };

  // Interactive Overlay Pointer Drag Effect (Crop Box Pan/Scale + Split-Compare Bar)
  useEffect(() => {
    if (!overlayDrag) return;
    const onMove = (e: MouseEvent) => {
      const box = stageBoxRef.current;
      if (!box) return;
      const rect = box.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      if (overlayDrag.kind === 'split') {
        const pct = Math.max(0.05, Math.min(0.95, (e.clientX - rect.left) / rect.width));
        setSplitCompareX(pct);
      } else if (overlayDrag.kind === 'crop-pan') {
        const dx = ((e.clientX - overlayDrag.startX) / rect.width) * 2;
        const dy = ((e.clientY - overlayDrag.startY) / rect.height) * 2;
        const nextX = Math.max(-1, Math.min(1, Number((overlayDrag.initFocalX + dx).toFixed(2))));
        const nextY = Math.max(-1, Math.min(1, Number((overlayDrag.initFocalY + dy).toFixed(2))));
        commitProject(
          (prev) => ({ ...prev, cropFrame: { ...prev.cropFrame, focalX: nextX, focalY: nextY } }),
          false
        );
      } else if (overlayDrag.kind === 'crop-scale') {
        const dx = (e.clientX - overlayDrag.startX) / rect.width;
        const dy = (e.clientY - overlayDrag.startY) / rect.height;
        if (projectRef.current.aspectRatio === 'free') {
          const nextW = Math.max(0.4, Math.min(1, Number((overlayDrag.initFreeW + dx).toFixed(2))));
          const nextH = Math.max(0.4, Math.min(1, Number((overlayDrag.initFreeH + dy).toFixed(2))));
          commitProject(
            (prev) => ({
              ...prev,
              cropFrame: { ...prev.cropFrame, freeWidthRatio: nextW, freeHeightRatio: nextH },
            }),
            false
          );
        } else {
          const delta = (dx + dy) * 1.4;
          const nextZoom = Math.max(1, Math.min(3, Number((overlayDrag.initZoom + delta).toFixed(2))));
          commitProject(
            (prev) => ({ ...prev, cropFrame: { ...prev.cropFrame, zoom: nextZoom } }),
            false
          );
        }
      }
    };
    const onUp = () => setOverlayDrag(null);
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [overlayDrag, commitProject]);

  // Autosave Timer (configured in Settings -> Performance & Disk)
  useEffect(() => {
    if (!settings.autosaveSeconds || settings.autosaveSeconds <= 0) return;
    const id = setInterval(() => {
      saveLocalProject(projectRef.current)
        .then(() => listLocalProjects().then(setSavedProjects))
        .catch(() => {});
    }, settings.autosaveSeconds * 1000);
    return () => clearInterval(id);
  }, [settings.autosaveSeconds]);

  // Close & Clear Active Project (Returns to a clean empty Harfiyen studio)
  const handleCloseAndClearProject = useCallback(
    (customToast?: string) => {
      setIsPlaying(false);
      setPlaybackRate(1);
      mediaElementsRef.current.forEach((el) => {
        if (el instanceof HTMLVideoElement) {
          el.pause();
          el.src = '';
        }
      });
      audioElementsRef.current.forEach((aud) => {
        aud.pause();
        aud.src = '';
      });
      assets.forEach((a) => {
        if (a.url && a.url.startsWith('blob:')) {
          try {
            URL.revokeObjectURL(a.url);
          } catch {
            // ignore
          }
        }
      });
      mediaElementsRef.current.clear();
      audioElementsRef.current.clear();
      setAssets([]);
      setMountedFolderName(null);
      setSelectedClipId(null);
      setSceneAnalyses([]);
      setGeneratedPlan(null);
      setTranscribeError(null);
      setCropOverlayOpen(false);
      setSplitCompare(false);
      setHistoryPast([]);
      setHistoryFuture([]);
      setProject(createEmptyProject(lang));
      currentTimeRef.current = 0;
      setCurrentTime(0);
      setForceRenderTick((v) => v + 1);
      showToast(
        customToast ??
          (lang === 'tr'
            ? 'Proje kapatıldı ve çalışma alanı temizlendi.'
            : 'Project closed and workspace cleared.')
      );
    },
    [assets, lang, showToast]
  );

  // Clean Boot (ZERO mock data — only load saved local projects list)
  useEffect(() => {
    listLocalProjects()
      .then((rows) => setSavedProjects(rows.map((r) => normalizeLoadedProject(r, 'tr'))))
      .catch(() => {});
  }, []);

  // Import Local Files (Video, Audio, Image)
  const handleImportFiles = useCallback(
    async (fileList: FileList | File[]) => {
      const files = Array.from(fileList);
      const added: MediaAsset[] = [];

      for (const file of files) {
        const url = URL.createObjectURL(file);
        const id = `asset_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        const isVideo =
          file.type.startsWith('video/') || /\.(mp4|mov|webm|mkv|mxf)$/i.test(file.name);
        const isAudio =
          file.type.startsWith('audio/') || /\.(mp3|wav|m4a|ogg|flac)$/i.test(file.name);

        if (isVideo) {
          const video = document.createElement('video');
          video.src = url;
          video.preload = 'auto';
          video.muted = false;
          video.playsInline = true;

          await new Promise<void>((resolve) => {
            video.onloadedmetadata = () => resolve();
            video.onerror = () => resolve();
          });

          let thumbnailUrl: string | undefined;
          try {
            video.currentTime = Math.min(0.4, (video.duration || 1) / 3);
            await new Promise<void>((resolve) => {
              video.onseeked = () => resolve();
              setTimeout(resolve, 600);
            });
            const thumbCanvas = document.createElement('canvas');
            thumbCanvas.width = 160;
            thumbCanvas.height = 90;
            const tCtx = thumbCanvas.getContext('2d');
            if (tCtx && video.videoWidth > 0) {
              tCtx.drawImage(video, 0, 0, 160, 90);
              thumbnailUrl = thumbCanvas.toDataURL('image/jpeg', 0.7);
            }
            video.currentTime = 0;
          } catch {
            // Skip thumbnail if codec blocks drawImage
          }

          mediaElementsRef.current.set(id, video);
          const { peaks } = await extractWaveformPeaks(file, 64);
          if (peaks.some((p) => p > 0.004)) {
            const linkedAudio = new Audio(url);
            linkedAudio.preload = 'auto';
            audioElementsRef.current.set(id, linkedAudio);
          }

          added.push({
            id,
            name: file.name,
            type: 'video',
            url,
            duration: Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 8,
            width: video.videoWidth || 1920,
            height: video.videoHeight || 1080,
            sizeBytes: file.size,
            waveform: peaks,
            thumbnailUrl,
            file,
          });
        } else if (isAudio) {
          const audio = new Audio(url);
          audio.preload = 'auto';
          audioElementsRef.current.set(id, audio);
          const { peaks, duration } = await extractWaveformPeaks(file, 96);
          added.push({
            id,
            name: file.name,
            type: 'audio',
            url,
            duration: duration > 0 ? duration : 10,
            width: 0,
            height: 0,
            sizeBytes: file.size,
            waveform: peaks,
            file,
          });
        } else if (file.type.startsWith('image/')) {
          const img = new Image();
          img.src = url;
          await new Promise<void>((resolve) => {
            img.onload = () => resolve();
            img.onerror = () => resolve();
          });
          mediaElementsRef.current.set(id, img);
          added.push({
            id,
            name: file.name,
            type: 'image',
            url,
            duration: 5,
            width: img.naturalWidth || 1920,
            height: img.naturalHeight || 1080,
            sizeBytes: file.size,
            waveform: [],
            thumbnailUrl: url,
            file,
          });
        }
      }

      if (added.length > 0) {
        setAssets((prev) => [...added, ...prev]);

        // Auto-place imported media on an empty timeline at 00:00:00 (transfer Video -> V1 and embedded Audio -> A1 as linked layers)
        if (projectRef.current.clips.length === 0) {
          const placedClips: TimelineClip[] = [];
          let vCursor = 0;
          let aCursor = 0;
          for (const a of added) {
            const hasEmbeddedAudio =
              a.type === 'video' && a.waveform.some((p) => p > 0.004);
            const trId = a.type === 'audio' ? 'A1' : 'V1';
            const st = a.type === 'audio' ? aCursor : vCursor;
            placedClips.push({
              id: `clip_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              assetId: a.id,
              trackId: trId,
              name: a.name,
              type: a.type,
              startTime: Number(st.toFixed(3)),
              duration: a.duration,
              sourceOffset: 0,
              sourceDuration: a.duration,
              color: { ...DEFAULT_COLOR_GRADE },
              speed: 1,
              speedRamp: 'constant',
              transform: { ...DEFAULT_TRANSFORM },
              transitionIn: 'none',
              transitionOut: 'none',
              fadeIn: 0,
              fadeOut: 0,
              volume: 1,
              audioMuted: hasEmbeddedAudio,
              audioFadeIn: 0,
              audioFadeOut: 0,
            });
            if (hasEmbeddedAudio) {
              if (!audioElementsRef.current.has(a.id)) {
                const linkedAudio = new Audio(a.url);
                linkedAudio.preload = 'auto';
                audioElementsRef.current.set(a.id, linkedAudio);
              }
              placedClips.push({
                id: `clip_aud_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                assetId: a.id,
                trackId: 'A1',
                name: `${a.name} (${lang === 'tr' ? 'Ses' : 'Audio'})`,
                type: 'audio',
                startTime: Number(st.toFixed(3)),
                duration: a.duration,
                sourceOffset: 0,
                sourceDuration: a.duration,
                color: { ...DEFAULT_COLOR_GRADE },
                speed: 1,
                speedRamp: 'constant',
                transform: { ...DEFAULT_TRANSFORM },
                transitionIn: 'none',
                transitionOut: 'none',
                fadeIn: 0,
                fadeOut: 0,
                volume: 1,
                audioMuted: false,
                audioFadeIn: 0,
                audioFadeOut: 0,
              });
              aCursor = Math.max(aCursor, st + a.duration);
            }
            if (a.type === 'audio') aCursor += a.duration;
            else vCursor += a.duration;
          }
          const firstBase = added[0].name.replace(/\.[^.]+$/, '');
          commitProject((prev) => ({
            ...prev,
            name:
              prev.name === 'Adsız Proje' || prev.name === 'Untitled Project'
                ? firstBase
                : prev.name,
            clips: placedClips,
          }));
          if (placedClips[0]) setSelectedClipId(placedClips[0].id);
          currentTimeRef.current = 0;
          setCurrentTime(0);
          setForceRenderTick((v) => v + 1);
          showToast(
            lang === 'tr'
              ? `"${added[0].name}" video ve ses katmanlarıyla zaman çizelgesine aktarıldı.`
              : `Opened "${added[0].name}" with video & audio layers on timeline.`
          );
        } else {
          showToast(
            lang === 'tr'
              ? `${added.length} yerel dosya medya havuzuna eklendi.`
              : `Imported ${added.length} local file(s) to media bin.`
          );
        }
      }
    },
    [commitProject, lang, showToast]
  );

  const handleMountFolder = useCallback(async () => {
    const picked = await pickLocalDirectoryFiles();
    if (!picked) {
      showToast(
        lang === 'tr'
          ? 'Klasör seçimi iptal edildi veya tarayıcı izin vermedi — Dosya Ekle butonunu kullanabilirsiniz.'
          : 'Folder mount cancelled or unavailable in iframe — use Import Files or drag & drop.'
      );
      return;
    }
    setMountedFolderName(picked.folderName);
    if (picked.files.length > 0) {
      await handleImportFiles(picked.files);
    }
  }, [handleImportFiles, lang, showToast]);

  const handleAddAssetToTimeline = useCallback(
    (asset: MediaAsset) => {
      const targetTrackId = asset.type === 'audio' ? 'A1' : 'V1';
      let replacedDemo = false;
      commitProject((prev) => {
        const isUserAsset = !asset.id.startsWith('asset_demo_');
        const hasOnlyDemoClips =
          prev.clips.length > 0 &&
          prev.clips.every((c) => !c.assetId || c.assetId.startsWith('asset_demo_'));

        const baseClips = isUserAsset && hasOnlyDemoClips ? [] : prev.clips;
        if (isUserAsset && hasOnlyDemoClips) {
          replacedDemo = true;
        }

        const trackClips = baseClips.filter((c) => c.trackId === targetTrackId);
        const endOfTrack = trackClips.reduce(
          (max, c) => Math.max(max, c.startTime + c.duration),
          0
        );
        const hasEmbeddedAudio =
          asset.type === 'video' && asset.waveform.some((p) => p > 0.004);
        const newClip: TimelineClip = {
          id: `clip_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          assetId: asset.id,
          trackId: targetTrackId,
          name: asset.name,
          type: asset.type,
          startTime: endOfTrack,
          duration: asset.duration,
          sourceOffset: 0,
          sourceDuration: asset.duration,
          color: { ...DEFAULT_COLOR_GRADE },
          speed: 1,
          speedRamp: 'constant',
          transform: { ...DEFAULT_TRANSFORM },
          transitionIn: 'none',
          transitionOut: 'none',
          fadeIn: 0,
          fadeOut: 0,
          volume: 1,
          audioMuted: hasEmbeddedAudio,
          audioFadeIn: 0,
          audioFadeOut: 0,
        };
        const appendedClips: TimelineClip[] = [newClip];
        if (hasEmbeddedAudio) {
          if (!audioElementsRef.current.has(asset.id)) {
            const linkedAudio = new Audio(asset.url);
            linkedAudio.preload = 'auto';
            audioElementsRef.current.set(asset.id, linkedAudio);
          }
          appendedClips.push({
            id: `clip_aud_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            assetId: asset.id,
            trackId: 'A1',
            name: `${asset.name} (${lang === 'tr' ? 'Ses' : 'Audio'})`,
            type: 'audio',
            startTime: endOfTrack,
            duration: asset.duration,
            sourceOffset: 0,
            sourceDuration: asset.duration,
            color: { ...DEFAULT_COLOR_GRADE },
            speed: 1,
            speedRamp: 'constant',
            transform: { ...DEFAULT_TRANSFORM },
            transitionIn: 'none',
            transitionOut: 'none',
            fadeIn: 0,
            fadeOut: 0,
            volume: 1,
            audioMuted: false,
            audioFadeIn: 0,
            audioFadeOut: 0,
          });
        }
        setSelectedClipId(newClip.id);
        return {
          ...prev,
          clips: [...baseClips, ...appendedClips],
          captions: replacedDemo ? [] : prev.captions,
        };
      });
      if (replacedDemo) {
        currentTimeRef.current = 0;
        setCurrentTime(0);
        showToast(
          lang === 'tr'
            ? `"${asset.name}" 00:00:00 noktasına yerleştirildi (demo klipler temizlendi, Ctrl+Z ile geri alınabilir).`
            : `Placed "${asset.name}" at 00:00:00 (demo clips cleared, Ctrl+Z to undo).`
        );
      }
    },
    [commitProject, lang, showToast]
  );

  // Editroom Text & Solid Color Layer Generators
  const handleAddTextLayer = useCallback(
    (customText?: string) => {
      commitProject((prev) => {
        const overlayTrack =
          prev.tracks.find((tr) => tr.type === 'video' && tr.id !== 'V1') ??
          prev.tracks.find((tr) => tr.type === 'video');
        const trackId = overlayTrack?.id ?? 'V2';
        const newClip: TimelineClip = {
          id: `clip_txt_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
          assetId: '',
          trackId,
          name: customText || (lang === 'tr' ? 'Başlık Katmanı' : 'Title Layer'),
          type: 'text',
          startTime: Number(currentTimeRef.current.toFixed(2)),
          duration: 3.5,
          sourceOffset: 0,
          sourceDuration: 30,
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
            content: customText || (lang === 'tr' ? 'YENİ BAŞLIK' : 'NEW TITLE'),
            subtext: lang === 'tr' ? 'Alt başlık metni' : 'Subtitle caption',
            fontFamily: 'Plus Jakarta Sans',
            fontSize: 64,
            fontWeight: 800,
            color: '#F4F4F5',
            bgColor: 'rgba(9, 9, 11, 0.72)',
            align: 'center',
          },
        };
        setSelectedClipId(newClip.id);
        return { ...prev, clips: [...prev.clips, newClip] };
      });
      setInspectorTab('edit');
      showToast(lang === 'tr' ? 'Metin katmanı eklendi.' : 'Text layer added.');
    },
    [commitProject, lang, showToast]
  );

  const handleAddSolidLayer = useCallback(
    (customColor?: string) => {
      commitProject((prev) => {
        const overlayTrack =
          prev.tracks.find((tr) => tr.type === 'video' && tr.id !== 'V1') ??
          prev.tracks.find((tr) => tr.type === 'video');
        const trackId = overlayTrack?.id ?? 'V2';
        const newClip: TimelineClip = {
          id: `clip_sol_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
          assetId: '',
          trackId,
          name: lang === 'tr' ? 'Düz Renk Katmanı' : 'Solid Color Layer',
          type: 'solid',
          startTime: Number(currentTimeRef.current.toFixed(2)),
          duration: 3.5,
          sourceOffset: 0,
          sourceDuration: 30,
          color: { ...DEFAULT_COLOR_GRADE },
          speed: 1,
          speedRamp: 'constant',
          transform: { ...DEFAULT_TRANSFORM, opacity: 0.85 },
          transitionIn: 'cross_dissolve',
          transitionOut: 'cross_dissolve',
          fadeIn: 0.25,
          fadeOut: 0.25,
          volume: 0,
          audioFadeIn: 0,
          audioFadeOut: 0,
          solidConfig: {
            color: customColor || '#141B2D',
            secondaryColor: '#09090B',
            gradient: true,
          },
        };
        setSelectedClipId(newClip.id);
        return { ...prev, clips: [...prev.clips, newClip] };
      });
      setInspectorTab('edit');
      showToast(lang === 'tr' ? 'Düz renk katmanı eklendi.' : 'Solid layer added.');
    },
    [commitProject, lang, showToast]
  );

  const handleAddTrack = useCallback(
    (type: 'video' | 'audio') => {
      commitProject((prev) => {
        const prefix = type === 'video' ? 'V' : 'A';
        const existing = prev.tracks.filter((tr) => tr.type === type);
        const nextNum = existing.length + 1;
        const newTrack: TimelineTrack = {
          id: `${prefix}${nextNum}`,
          name: type === 'video' ? `Video ${nextNum}` : `Audio ${nextNum}`,
          type,
          muted: false,
          solo: false,
          locked: false,
          volume: 1,
          pan: 0,
        };
        const nextTracks = [...prev.tracks];
        if (type === 'video') {
          nextTracks.unshift(newTrack);
        } else {
          const capIdx = nextTracks.findIndex((tr) => tr.type === 'caption');
          if (capIdx >= 0) nextTracks.splice(capIdx, 0, newTrack);
          else nextTracks.push(newTrack);
        }
        return { ...prev, tracks: nextTracks };
      });
    },
    [commitProject]
  );

  const handleDeleteAsset = useCallback(
    (assetId: string) => {
      setAssets((prev) => prev.filter((a) => a.id !== assetId));
      commitProject((prev) => ({
        ...prev,
        clips: prev.clips.filter((c) => c.assetId !== assetId),
      }));
    },
    [commitProject]
  );

  // Split clip cleanly into two clips
  const handleSplitClipAtTime = useCallback(
    (clipId: string, timeSec: number) => {
      commitProject((prev) => {
        const idx = prev.clips.findIndex((c) => c.id === clipId);
        if (idx === -1) return prev;
        const clip = prev.clips[idx];
        const rel = timeSec - clip.startTime;
        if (rel <= 0.12 || rel >= clip.duration - 0.12) return prev;

        const leftClip: TimelineClip = {
          ...clip,
          duration: Number(rel.toFixed(3)),
          transitionOut: 'none',
          fadeOut: 0,
        };
        const rightClip: TimelineClip = {
          ...clip,
          id: `clip_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          startTime: Number(timeSec.toFixed(3)),
          duration: Number((clip.duration - rel).toFixed(3)),
          sourceOffset: Number((clip.sourceOffset + rel * clip.speed).toFixed(3)),
          transitionIn: 'none',
          fadeIn: 0,
        };
        const nextClips = [...prev.clips];
        nextClips.splice(idx, 1, leftClip, rightClip);
        setSelectedClipId(rightClip.id);
        return { ...prev, clips: nextClips };
      });
    },
    [commitProject]
  );

  const handleSplitAtPlayhead = useCallback(() => {
    const tNow = currentTimeRef.current;
    const target =
      projectRef.current.clips.find(
        (c) =>
          c.id === selectedClipId && tNow > c.startTime + 0.12 && tNow < c.startTime + c.duration - 0.12
      ) ??
      projectRef.current.clips.find(
        (c) => tNow > c.startTime + 0.12 && tNow < c.startTime + c.duration - 0.12
      );
    if (target) {
      handleSplitClipAtTime(target.id, tNow);
    }
  }, [handleSplitClipAtTime, selectedClipId]);

  // Standard Delete OR Ripple Delete (shifts downstream clips on the same track left)
  const handleDeleteSelectedClip = useCallback(
    (ripple = false) => {
      if (!selectedClipId) return;
      commitProject((prev) => {
        const target = prev.clips.find((c) => c.id === selectedClipId);
        if (!target) return prev;
        const remaining = prev.clips.filter((c) => c.id !== selectedClipId);
        if (!ripple) {
          return { ...prev, clips: remaining };
        }
        const shifted = remaining.map((c) => {
          if (c.trackId === target.trackId && c.startTime >= target.startTime + target.duration - 0.02) {
            return { ...c, startTime: Math.max(0, Number((c.startTime - target.duration).toFixed(3))) };
          }
          return c;
        });
        return { ...prev, clips: shifted };
      });
      setSelectedClipId(null);
      if (ripple) {
        showToast(lang === 'tr' ? 'Klip boşluksuz silindi (Ripple).' : 'Clip ripple-deleted.');
      }
    },
    [commitProject, lang, selectedClipId, showToast]
  );

  // Close Gaps across every track
  const handleCloseGaps = useCallback(() => {
    commitProject((prev) => {
      const nextClips: TimelineClip[] = [];
      for (const track of prev.tracks) {
        const tClips = prev.clips
          .filter((c) => c.trackId === track.id)
          .sort((a, b) => a.startTime - b.startTime);
        let cursor = 0;
        for (const c of tClips) {
          nextClips.push({ ...c, startTime: Number(cursor.toFixed(3)) });
          cursor += c.duration;
        }
      }
      return { ...prev, clips: nextClips };
    });
    showToast(lang === 'tr' ? 'Tüm kanallardaki boşluklar kapatıldı.' : 'Closed gaps across all tracks.');
  }, [commitProject, lang, showToast]);

  // Duplicate Selected Clip right after itself
  const handleDuplicateSelectedClip = useCallback(() => {
    if (!selectedClipId) return;
    commitProject((prev) => {
      const clip = prev.clips.find((c) => c.id === selectedClipId);
      if (!clip) return prev;
      const copy: TimelineClip = {
        ...clip,
        id: `clip_dup_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
        color: { ...clip.color },
        transform: { ...clip.transform },
        startTime: Number((clip.startTime + clip.duration).toFixed(3)),
      };
      setSelectedClipId(copy.id);
      return { ...prev, clips: [...prev.clips, copy] };
    });
    showToast(lang === 'tr' ? 'Klip çoğaltıldı.' : 'Clip duplicated.');
  }, [commitProject, lang, selectedClipId, showToast]);

  // Freeze Frame Toggle at Playhead
  const handleToggleFreezeFrame = useCallback(() => {
    const tNow = currentTimeRef.current;
    const target =
      projectRef.current.clips.find((c) => c.id === selectedClipId && c.type === 'video') ??
      projectRef.current.clips.find(
        (c) => c.type === 'video' && tNow >= c.startTime && tNow <= c.startTime + c.duration
      );
    if (!target) return;
    commitProject((prev) => ({
      ...prev,
      clips: prev.clips.map((c) => {
        if (c.id !== target.id) return c;
        if (c.frozenAt != null) {
          return { ...c, frozenAt: null };
        }
        const local = Math.max(0, Math.min(c.duration, tNow - c.startTime));
        const freezeSrc = Number((c.sourceOffset + local * c.speed).toFixed(3));
        return { ...c, frozenAt: freezeSrc };
      }),
    }));
    showToast(
      target.frozenAt != null
        ? lang === 'tr'
          ? 'Kare dondurma kaldırıldı.'
          : 'Freeze frame cleared.'
        : lang === 'tr'
          ? 'Klip mevcut karede donduruldu.'
          : 'Freeze frame applied at playhead.'
    );
  }, [commitProject, lang, selectedClipId, showToast]);

  // Detach Audio from Selected Video Clip
  const handleDetachAudio = useCallback(() => {
    const target = projectRef.current.clips.find((c) => c.id === selectedClipId && c.type === 'video');
    if (!target) return;
    const asset = assetsMap.get(target.assetId);
    if (asset?.url && !audioElementsRef.current.has(asset.id)) {
      const aud = new Audio(asset.url);
      aud.preload = 'auto';
      audioElementsRef.current.set(asset.id, aud);
    }
    commitProject((prev) => {
      const audioTrack =
        prev.tracks.find((tr) => tr.type === 'audio' && tr.id === 'A2') ??
        prev.tracks.find((tr) => tr.type === 'audio');
      const detached: TimelineClip = {
        ...target,
        id: `clip_aud_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
        trackId: audioTrack?.id ?? 'A1',
        name: `${target.name} (Audio)`,
        type: 'audio',
        audioMuted: false,
        volume: target.volume || 1,
      };
      return {
        ...prev,
        clips: [
          ...prev.clips.map((c) => (c.id === target.id ? { ...c, audioMuted: true } : c)),
          detached,
        ],
      };
    });
    showToast(lang === 'tr' ? 'Ses kanala ayrıldı.' : 'Audio detached to audio track.');
  }, [assetsMap, commitProject, lang, selectedClipId, showToast]);

  // Import custom .cube 3D/1D LUT file
  const handleImportCubeLut = useCallback(
    async (file: File) => {
      try {
        const text = await file.text();
        const lut = parseCubeLut(text, file.name);
        commitProject((prev) => {
          const targetId =
            selectedClipId ?? prev.clips.find((c) => c.type === 'video' || c.type === 'image')?.id;
          return {
            ...prev,
            customLuts: [...prev.customLuts, lut],
            clips: prev.clips.map((c) =>
              c.id === targetId
                ? { ...c, color: { ...c.color, lut: 'custom', customLutId: lut.id } }
                : c
            ),
          };
        });
        showToast(
          lang === 'tr'
            ? `.cube LUT yüklendi ve uygulandı: ${lut.name}`
            : `Loaded & applied .cube LUT: ${lut.name}`
        );
      } catch (err: unknown) {
        showToast(
          err instanceof Error
            ? err.message
            : lang === 'tr'
              ? '.cube dosyası okunamadı.'
              : 'Failed to parse .cube file.'
        );
      }
    },
    [commitProject, lang, selectedClipId, showToast]
  );

  // Editroom Beat Detection & "Cut to the Beat"
  const handleCutToBeat = useCallback(async () => {
    const audioClip =
      projectRef.current.clips.find((c) => c.type === 'audio' && assetsMap.get(c.assetId)?.file) ??
      projectRef.current.clips.find((c) => assetsMap.get(c.assetId)?.file);
    const audioAsset = audioClip ? assetsMap.get(audioClip.assetId) : null;

    if (!audioClip || !audioAsset?.file) {
      showToast(
        lang === 'tr'
          ? 'Ritim analizi için ses içeren bir klip ekleyin.'
          : 'Add a clip with audio for beat detection.'
      );
      return;
    }

    try {
      const { bpm, beatTimes } = await detectBeatsFromBlob(audioAsset.file, audioClip.startTime);
      // Pick every 2nd strong beat (>= 0.8s apart) to avoid micro-cuts
      const majorBeats: number[] = [];
      let lastCut = -1;
      for (const b of beatTimes) {
        if (b - lastCut >= 0.9) {
          majorBeats.push(b);
          lastCut = b;
        }
      }

      commitProject((prev) => {
        let clips = [...prev.clips];
        for (const cutTime of majorBeats) {
          const idx = clips.findIndex(
            (c) =>
              c.trackId === 'V1' &&
              cutTime > c.startTime + 0.25 &&
              cutTime < c.startTime + c.duration - 0.25
          );
          if (idx !== -1) {
            const c = clips[idx];
            const rel = cutTime - c.startTime;
            const left: TimelineClip = { ...c, duration: Number(rel.toFixed(3)) };
            const right: TimelineClip = {
              ...c,
              id: `clip_beat_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
              startTime: Number(cutTime.toFixed(3)),
              duration: Number((c.duration - rel).toFixed(3)),
              sourceOffset: Number((c.sourceOffset + rel * c.speed).toFixed(3)),
            };
            clips.splice(idx, 1, left, right);
          }
        }
        return { ...prev, beatTimes, detectedBpm: bpm, clips };
      });
      showToast(
        lang === 'tr'
          ? `Ritim tespit edildi (${bpm} BPM) — V1 klipleri ritme göre kesildi.`
          : `Detected ${bpm} BPM — cut V1 clips to musical beats.`
      );
    } catch {
      showToast(lang === 'tr' ? 'Ritim analizi başarısız oldu.' : 'Beat detection failed.');
    }
  }, [assetsMap, commitProject, lang, showToast]);

  // Editroom Auto-Level Balancing across all audio/video clips
  const handleAutoBalanceAudio = useCallback(async () => {
    const targetDb = projectRef.current.targetLufs;
    const gainMap = new Map<string, number>();

    for (const clip of projectRef.current.clips) {
      if (clip.type !== 'audio' && clip.type !== 'video') continue;
      const asset = assetsMap.get(clip.assetId);
      if (!asset?.file) continue;
      const rmsDb = await computeAssetRmsDb(asset.file);
      const diffDb = Math.max(-10, Math.min(10, targetDb - rmsDb));
      const nextVol = Math.max(0.25, Math.min(2, Number(Math.pow(10, diffDb / 20).toFixed(2))));
      gainMap.set(clip.id, nextVol);
    }

    if (gainMap.size === 0) {
      showToast(lang === 'tr' ? 'Dengelenecek ses klibi bulunamadı.' : 'No audio clips found to balance.');
      return;
    }

    commitProject((prev) => ({
      ...prev,
      clips: prev.clips.map((c) => (gainMap.has(c.id) ? { ...c, volume: gainMap.get(c.id)! } : c)),
    }));
    showToast(
      lang === 'tr'
        ? `${gainMap.size} klibin ses seviyesi ${targetDb} LUFS hedefine dengelendi.`
        : `Balanced ${gainMap.size} clip(s) to ${targetDb} LUFS.`
    );
  }, [assetsMap, commitProject, lang, showToast]);

  // Harfiyen & Editroom True Jump Cut Silences (removes gaps > 0.45s from clips & captions together)
  const handleJumpCutSilences = useCallback(() => {
    const words = [...projectRef.current.captions].sort((a, b) => a.startTime - b.startTime);
    if (words.length < 2) {
      showToast(
        lang === 'tr'
          ? 'Jump Cut için önce deşifre oluşturun veya altyazı ekleyin.'
          : 'Generate captions first to jump-cut silence gaps.'
      );
      return;
    }

    // Build speech keep-intervals merging words closer than 0.45s
    const keepRanges: Array<{ start: number; end: number }> = [];
    for (const w of words) {
      const s = Math.max(0, w.startTime - 0.08);
      const e = w.endTime + 0.08;
      if (keepRanges.length === 0 || s - keepRanges[keepRanges.length - 1].end > 0.42) {
        keepRanges.push({ start: s, end: e });
      } else {
        keepRanges[keepRanges.length - 1].end = Math.max(keepRanges[keepRanges.length - 1].end, e);
      }
    }

    // Build compacted timeline mapping
    const mappedRanges: Array<{ origStart: number; origEnd: number; newStart: number }> = [];
    let cursor = 0;
    for (const r of keepRanges) {
      mappedRanges.push({ origStart: r.start, origEnd: r.end, newStart: cursor });
      cursor += r.end - r.start;
    }

    const removedTotal = Math.max(0, totalDuration - cursor);
    if (removedTotal < 0.25) {
      showToast(
        lang === 'tr'
          ? 'Atılacak belirgin sessizlik aralığı (>0.45s) bulunmadı.'
          : 'No significant silence gaps (>0.45s) detected.'
      );
      return;
    }

    commitProject((prev) => {
      const nextClips: TimelineClip[] = [];
      for (const clip of prev.clips) {
        const clipEnd = clip.startTime + clip.duration;
        for (const r of mappedRanges) {
          const ovStart = Math.max(clip.startTime, r.origStart);
          const ovEnd = Math.min(clipEnd, r.origEnd);
          if (ovEnd - ovStart > 0.08) {
            const deltaFromClipStart = ovStart - clip.startTime;
            const newStart = r.newStart + (ovStart - r.origStart);
            nextClips.push({
              ...clip,
              id: `clip_jc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              startTime: Number(newStart.toFixed(3)),
              duration: Number((ovEnd - ovStart).toFixed(3)),
              sourceOffset: Number((clip.sourceOffset + deltaFromClipStart * clip.speed).toFixed(3)),
            });
          }
        }
      }

      const nextCaptions = prev.captions.map((w) => {
        const r = mappedRanges.find((m) => w.startTime >= m.origStart - 0.1 && w.startTime <= m.origEnd + 0.1);
        if (!r) return w;
        const shift = r.newStart - r.origStart;
        return {
          ...w,
          startTime: Number(Math.max(0, w.startTime + shift).toFixed(2)),
          endTime: Number(Math.max(0.1, w.endTime + shift).toFixed(2)),
        };
      });

      return { ...prev, clips: nextClips, captions: nextCaptions };
    });

    showToast(
      lang === 'tr'
        ? `Jump Cut uygulandı — ${removedTotal.toFixed(1)}s sessizlik kesildi.`
        : `Jump Cut applied — removed ${removedTotal.toFixed(1)}s of silence.`
    );
  }, [commitProject, lang, showToast, totalDuration]);

  // Harfiyen Transcript Find & Replace
  const handleFindReplaceCaptions = useCallback(
    (find: string, replaceWith: string) => {
      const needle = find.trim();
      if (!needle) return;
      let replacedCount = 0;
      const re = new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
      commitProject((prev) => ({
        ...prev,
        captions: prev.captions.map((w) => {
          if (re.test(w.text)) {
            replacedCount++;
            return { ...w, text: w.text.replace(re, replaceWith) };
          }
          return w;
        }),
      }));
      showToast(
        lang === 'tr'
          ? `${replacedCount} kelime değiştirildi.`
          : `Replaced ${replacedCount} word(s).`
      );
    },
    [commitProject, lang, showToast]
  );

  // Timeline Markers & In/Out Points
  const handleAddMarkerAtPlayhead = useCallback(
    (label?: string, timeSec?: number) => {
      const tPos = Number((timeSec ?? currentTimeRef.current).toFixed(2));
      const newMarker: TimelineMarker = {
        id: `mk_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
        time: tPos,
        label: label || `M${projectRef.current.markers.length + 1}`,
        color: '#E5A93C',
      };
      commitProject((prev) => ({ ...prev, markers: [...prev.markers, newMarker] }));
      showToast(lang === 'tr' ? `İşaretçi eklendi (${formatTimecode(tPos, projectRef.current.fps)})` : `Marker added (${formatTimecode(tPos, projectRef.current.fps)})`);
    },
    [commitProject, lang, showToast]
  );

  const handleDeleteMarker = useCallback(
    (id: string) => {
      commitProject((prev) => ({
        ...prev,
        markers: prev.markers.filter((m) => m.id !== id),
      }));
    },
    [commitProject]
  );

  const handleSetInPoint = useCallback(() => {
    const tPos = Number(currentTimeRef.current.toFixed(2));
    commitProject((prev) => ({
      ...prev,
      inOut: {
        inPoint: tPos,
        outPoint: prev.inOut.outPoint != null && prev.inOut.outPoint <= tPos ? null : prev.inOut.outPoint,
      },
    }));
    showToast(`IN: ${formatTimecode(tPos, projectRef.current.fps)}`);
  }, [commitProject, showToast]);

  const handleSetOutPoint = useCallback(() => {
    const tPos = Number(currentTimeRef.current.toFixed(2));
    commitProject((prev) => ({
      ...prev,
      inOut: {
        inPoint: prev.inOut.inPoint != null && prev.inOut.inPoint >= tPos ? 0 : prev.inOut.inPoint,
        outPoint: tPos,
      },
    }));
    showToast(`OUT: ${formatTimecode(tPos, projectRef.current.fps)}`);
  }, [commitProject, showToast]);

  const handleClearInOut = useCallback(() => {
    commitProject((prev) => ({ ...prev, inOut: { inPoint: null, outPoint: null } }));
  }, [commitProject]);

  const handleUpdateClip = useCallback(
    (clipId: string, patch: Partial<TimelineClip>, recordHistory = true) => {
      commitProject(
        (prev) => ({
          ...prev,
          clips: prev.clips.map((c) => (c.id === clipId ? { ...c, ...patch } : c)),
        }),
        recordHistory
      );
    },
    [commitProject]
  );

  const handleUpdateTrack = useCallback(
    (trackId: string, patch: Partial<TimelineTrack>) => {
      commitProject((prev) => ({
        ...prev,
        tracks: prev.tracks.map((tr) => (tr.id === trackId ? { ...tr, ...patch } : tr)),
      }));
    },
    [commitProject]
  );

  const handleToggleTrackLock = useCallback(
    (trackId: string) => {
      commitProject((prev) => ({
        ...prev,
        tracks: prev.tracks.map((tr) =>
          tr.id === trackId ? { ...tr, locked: !tr.locked } : tr
        ),
      }));
    },
    [commitProject]
  );

  const handleApplyTransitionToAllV1 = useCallback(
    (
      transitionIn: TransitionType,
      transitionOut: TransitionType,
      durationSec: number,
      fadeCurve: FadeCurve
    ) => {
      commitProject((prev) => ({
        ...prev,
        clips: prev.clips.map((c) =>
          c.trackId === 'V1'
            ? {
                ...c,
                transitionIn,
                transitionOut,
                transitionDuration: durationSec,
                fadeCurve,
              }
            : c
        ),
      }));
      showToast(
        lang === 'tr'
          ? 'Geçiş tüm V1 kliplerine uygulandı.'
          : 'Transition applied to all V1 clips.'
      );
    },
    [commitProject, lang, showToast]
  );

  // Web Audio Bleep Synthesizer (supports 1kHz Sine, 440Hz Soft, and Mute)
  const ensureBleepAudio = useCallback(() => {
    if (!audioCtxRef.current) {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new Ctx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = projectRef.current.captionStyle.bleepFrequency;
      gain.gain.value = 0;
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      audioCtxRef.current = ctx;
      bleepOscRef.current = osc;
      bleepGainRef.current = gain;
    }
    if (audioCtxRef.current.state === 'suspended') {
      audioCtxRef.current.resume().catch(() => {});
    }
  }, []);

  // Seek helper syncing HTMLMediaElements cleanly (respecting reversed & frozenAt)
  const handleSeek = useCallback((timeSec: number) => {
    const clamped = Math.max(0, timeSec);
    currentTimeRef.current = clamped;
    setCurrentTime(clamped);

    const proj = projectRef.current;
    for (const clip of proj.clips) {
      const local = clamped - clip.startTime;
      const isInside = local >= 0 && local <= clip.duration;
      const vid = mediaElementsRef.current.get(clip.assetId);
      const aud = audioElementsRef.current.get(clip.assetId);

      if (clip.type === 'video' && vid instanceof HTMLVideoElement && isInside) {
        const effLocal =
          clip.frozenAt != null
            ? clip.frozenAt
            : clip.reversed
              ? Math.max(0, clip.duration - local)
              : local;
        const mapped =
          clip.frozenAt != null
            ? clip.frozenAt
            : clip.sourceOffset + computeSpeedRampTime(effLocal, clip.duration, clip.speed, clip.speedRamp);
        if (Math.abs(vid.currentTime - mapped) > 0.08) {
          vid.currentTime = Math.min(vid.duration || mapped, mapped);
        }
      }
      if (clip.type === 'audio' && aud && isInside) {
        const mapped = clip.reversed
          ? Math.max(0, clip.sourceOffset + (clip.duration - local) * clip.speed)
          : clip.sourceOffset + local * clip.speed;
        if (Math.abs(aud.currentTime - mapped) > 0.12) {
          aud.currentTime = Math.min(aud.duration || mapped, mapped);
        }
      }
    }
  }, []);

  const togglePlayback = useCallback(() => {
    ensureBleepAudio();
    const nextPlaying = !isPlaying;
    if (nextPlaying) {
      let startAt = currentTimeRef.current;
      if (startAt >= totalDuration - 0.05) {
        startAt = 0;
        handleSeek(0);
      }
      // Synchronously unlock HTMLMediaElement playback inside the user gesture
      const proj = projectRef.current;
      const activeVideoIds = new Set<string>();
      const activeAudioIds = new Set<string>();
      for (const clip of proj.clips) {
        const local = startAt - clip.startTime;
        if (local < 0 || local >= clip.duration) continue;
        if (clip.reversed || clip.frozenAt != null) continue;
        if (clip.type === 'video') {
          const vid = mediaElementsRef.current.get(clip.assetId);
          if (vid instanceof HTMLVideoElement && !activeVideoIds.has(clip.assetId)) {
            activeVideoIds.add(clip.assetId);
            const targetSrc =
              clip.sourceOffset +
              computeSpeedRampTime(local, clip.duration, clip.speed, clip.speedRamp);
            const maxDur = Number.isFinite(vid.duration) && vid.duration > 0 ? vid.duration : targetSrc;
            const clampedSrc = Math.max(0, Math.min(maxDur - 0.02, targetSrc));
            if (!vid.seeking && Math.abs(vid.currentTime - clampedSrc) > 0.15) {
              vid.currentTime = clampedSrc;
            }
            vid.play().catch(() => {});
          }
        }
        if (clip.type === 'audio') {
          const aud = audioElementsRef.current.get(clip.assetId);
          if (aud && !activeAudioIds.has(clip.assetId)) {
            activeAudioIds.add(clip.assetId);
            const targetSrc = clip.sourceOffset + local * clip.speed;
            const maxDur = Number.isFinite(aud.duration) && aud.duration > 0 ? aud.duration : targetSrc;
            const clampedSrc = Math.max(0, Math.min(maxDur - 0.02, targetSrc));
            if (!aud.seeking && Math.abs(aud.currentTime - clampedSrc) > 0.15) {
              aud.currentTime = clampedSrc;
            }
            aud.play().catch(() => {});
          }
        }
      }
      setIsPlaying(true);
    } else {
      mediaElementsRef.current.forEach((el) => {
        if (el instanceof HTMLVideoElement && !el.paused) el.pause();
      });
      audioElementsRef.current.forEach((aud) => {
        if (!aud.paused) aud.pause();
      });
      setIsPlaying(false);
      setCurrentTime(currentTimeRef.current);
      setAudioLevel(0);
    }
  }, [ensureBleepAudio, handleSeek, isPlaying, totalDuration]);

  // Shared helper to paint the current studio frame to the main canvas
  const paintCurrentCanvasFrame = useCallback(
    (tNow: number, audioEnergy: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const proj = projectRef.current;
      const res = getCanvasResolution(
        proj.aspectRatio,
        proj.cropFrame,
        settingsRef.current.previewQuality
      );
      if (canvas.width !== res.width || canvas.height !== res.height) {
        canvas.width = res.width;
        canvas.height = res.height;
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      renderStudioFrame({
        ctx,
        width: res.width,
        height: res.height,
        currentTime: tNow,
        tracks: proj.tracks,
        clips: proj.clips,
        assets: assetsMap,
        mediaElements: mediaElementsRef.current,
        captions: proj.captions,
        translatedCaptions: proj.translatedCaptions,
        speakers: proj.speakers,
        captionStyle: proj.captionStyle,
        cropFrame: proj.cropFrame,
        customLuts: customLutsMap,
        matchScorebug: proj.matchScorebug,
        logoOverlay: proj.logoOverlay,
        audioEnergy,
        showFaceTrackingOverlay:
          cropOverlayOpenRef.current && proj.cropFrame.showTrackingOverlay,
        directorOverlay: directorOverlayStateRef.current,
        showSafeMargins,
        splitCompare: splitCompareRef.current,
        splitCompareX: splitCompareXRef.current,
      });
    },
    [assetsMap, customLutsMap, showSafeMargins]
  );

  // Real-time Master Playback + Animated Aura Loop (NEVER depends on currentTime or project!)
  const bgModeIsAnimated = ['aura', 'halo', 'horizon', 'ridges'].includes(
    project.captionStyle.bgMode ?? 'video'
  );

  useEffect(() => {
    const shouldLoop = isPlaying || bgModeIsAnimated;
    if (!shouldLoop) return;

    let rafId = 0;
    let lastTs = performance.now();
    let lastUiSyncTs = 0;
    const playPending = new WeakSet<HTMLMediaElement>();

    const tick = (now: number) => {
      const dt = Math.min(0.1, Math.max(0, (now - lastTs) / 1000));
      lastTs = now;

      const proj = projectRef.current;
      let shouldSyncUi = false;

      if (isPlaying) {
        let nextTime = currentTimeRef.current + dt * playbackRate;

        // Harfiyen Text-Based Editing: seamlessly skip cut word intervals during forward playback
        if (playbackRate > 0 && proj.captions.some((w) => w.cut)) {
          const hitCut = proj.captions.find(
            (w) => w.cut && nextTime >= w.startTime && nextTime < w.endTime - 0.02
          );
          if (hitCut) {
            let skipTo = hitCut.endTime + 0.01;
            let guard = 0;
            while (guard < 60) {
              const chained = proj.captions.find(
                (w) => w.cut && skipTo >= w.startTime - 0.08 && skipTo < w.endTime - 0.01
              );
              if (!chained) break;
              skipTo = chained.endTime + 0.01;
              guard++;
            }
            nextTime = skipTo;
          }
        }

        let reachedBoundary = false;
        if (nextTime >= totalDuration) {
          nextTime = totalDuration;
          reachedBoundary = true;
        } else if (nextTime < 0) {
          nextTime = 0;
          reachedBoundary = true;
        }
        currentTimeRef.current = nextTime;

        if (reachedBoundary) {
          shouldSyncUi = true;
          setCurrentTime(nextTime);
          setIsPlaying(false);
        } else if (now - lastUiSyncTs >= 33) {
          lastUiSyncTs = now;
          shouldSyncUi = true;
          setCurrentTime(nextTime);
        }
      }

      const tNow = currentTimeRef.current;

      // Harfiyen Censored Word Check
      const isCensoredNow =
        isPlaying &&
        proj.captionStyle.bleepAudioEnabled &&
        proj.captions.some((w) => !w.cut && w.censored && tNow >= w.startTime && tNow <= w.endTime);

      // Update Web Audio Bleep Oscillator (sine / soft / mute)
      if (bleepGainRef.current && bleepOscRef.current && audioCtxRef.current) {
        const bleepType = proj.captionStyle.bleepSoundType;
        const targetFreq = bleepType === 'soft' ? 440 : proj.captionStyle.bleepFrequency;
        const targetGain =
          !isCensoredNow || bleepType === 'mute'
            ? 0
            : (bleepType === 'soft' ? 0.12 : 0.18) * masterVolumeRef.current;

        bleepOscRef.current.frequency.setTargetAtTime(
          targetFreq,
          audioCtxRef.current.currentTime,
          0.015
        );
        bleepGainRef.current.gain.setTargetAtTime(
          targetGain,
          audioCtxRef.current.currentTime,
          0.012
        );
      }

      // Aggregate active clips per assetId FIRST so split/reused assets don't pause themselves!
      let activePeak = isCensoredNow && proj.captionStyle.bleepSoundType !== 'mute' ? 0.72 : 0;
      const soloTracks = proj.tracks.filter((tr) => tr.solo);
      const activeVideoByAsset = new Map<
        string,
        { clip: TimelineClip; local: number; finalVol: number }
      >();
      const activeAudioByAsset = new Map<
        string,
        { clip: TimelineClip; local: number; finalVol: number }
      >();

      if (isPlaying) {
        for (const clip of proj.clips) {
          const local = tNow - clip.startTime;
          if (local < 0 || local >= clip.duration) continue;

          const track = proj.tracks.find((tr) => tr.id === clip.trackId);
          if (track?.hidden && track.type === 'video') continue;
          const trackMuted = !track || track.muted || (soloTracks.length > 0 && !track.solo);
          const remaining = clip.duration - local;

          let envVol = (track?.volume ?? 1) * clip.volume * masterVolumeRef.current;
          if (clip.audioFadeIn > 0 && local < clip.audioFadeIn) {
            envVol *= Math.max(0, local / clip.audioFadeIn);
          }
          if (clip.audioFadeOut > 0 && remaining < clip.audioFadeOut) {
            envVol *= Math.max(0, remaining / clip.audioFadeOut);
          }
          const finalVol =
            isCensoredNow || trackMuted || clip.audioMuted
              ? 0
              : Math.max(0, Math.min(1, envVol));

          if (
            clip.type === 'video' &&
            mediaElementsRef.current.get(clip.assetId) instanceof HTMLVideoElement
          ) {
            activeVideoByAsset.set(clip.assetId, { clip, local, finalVol });
          }
          if (clip.type === 'audio' && audioElementsRef.current.has(clip.assetId)) {
            activeAudioByAsset.set(clip.assetId, { clip, local, finalVol });
          }
        }
      }

      // Sync every HTMLVideoElement once per assetId
      mediaElementsRef.current.forEach((el, assetId) => {
        if (!(el instanceof HTMLVideoElement)) return;
        const active = activeVideoByAsset.get(assetId);
        if (isPlaying && active) {
          const { clip, local, finalVol } = active;
          if (Math.abs(el.volume - finalVol) > 0.005) el.volume = finalVol;
          const desiredRate = Math.max(0.25, Math.min(4, clip.speed * Math.abs(playbackRate)));
          if (Math.abs(el.playbackRate - desiredRate) > 0.005) el.playbackRate = desiredRate;

          if (playbackRate > 0 && !clip.reversed && clip.frozenAt == null) {
            const rawTarget =
              clip.sourceOffset +
              computeSpeedRampTime(local, clip.duration, clip.speed, clip.speedRamp);
            const maxDur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : rawTarget;
            const targetSrc = Math.max(0, Math.min(maxDur - 0.02, rawTarget));

            if (!el.seeking && Math.abs(el.currentTime - targetSrc) > 0.35) {
              el.currentTime = targetSrc;
            }
            if (el.paused && !el.ended && !playPending.has(el)) {
              playPending.add(el);
              el.play()
                .catch(() => {})
                .finally(() => {
                  playPending.delete(el);
                });
            }
            const asset = assetsMap.get(assetId);
            if (asset && asset.waveform.length > 0 && finalVol > 0) {
              const wfIdx = Math.min(
                asset.waveform.length - 1,
                Math.floor((local / Math.max(0.01, clip.duration)) * asset.waveform.length)
              );
              activePeak = Math.max(activePeak, asset.waveform[wfIdx] * finalVol);
            }
          } else {
            if (!el.paused) el.pause();
            const rawTarget =
              clip.frozenAt != null
                ? clip.frozenAt
                : Math.max(0, clip.sourceOffset + (clip.duration - local) * clip.speed);
            const maxDur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : rawTarget;
            const targetSrc = Math.max(0, Math.min(maxDur - 0.02, rawTarget));
            if (!el.seeking && Math.abs(el.currentTime - targetSrc) > 0.08) {
              el.currentTime = targetSrc;
            }
          }
        } else if (!el.paused) {
          el.pause();
        }
      });

      // Sync every HTMLAudioElement once per assetId
      audioElementsRef.current.forEach((aud, assetId) => {
        const active = activeAudioByAsset.get(assetId);
        if (isPlaying && active && playbackRate > 0 && !active.clip.reversed) {
          const { clip, local, finalVol } = active;
          if (Math.abs(aud.volume - finalVol) > 0.005) aud.volume = finalVol;
          const desiredRate = Math.max(0.25, Math.min(4, clip.speed * Math.abs(playbackRate)));
          if (Math.abs(aud.playbackRate - desiredRate) > 0.005) aud.playbackRate = desiredRate;

          const rawTarget = clip.sourceOffset + local * clip.speed;
          const maxDur = Number.isFinite(aud.duration) && aud.duration > 0 ? aud.duration : rawTarget;
          const targetSrc = Math.max(0, Math.min(maxDur - 0.02, rawTarget));
          if (!aud.seeking && Math.abs(aud.currentTime - targetSrc) > 0.35) {
            aud.currentTime = targetSrc;
          }
          if (aud.paused && !aud.ended && !playPending.has(aud)) {
            playPending.add(aud);
            aud.play()
              .catch(() => {})
              .finally(() => {
                playPending.delete(aud);
              });
          }
          const asset = assetsMap.get(assetId);
          if (asset && asset.waveform.length > 0 && finalVol > 0) {
            const wfIdx = Math.min(
              asset.waveform.length - 1,
              Math.floor((local / Math.max(0.01, clip.duration)) * asset.waveform.length)
            );
            activePeak = Math.max(activePeak, asset.waveform[wfIdx] * finalVol);
          }
        } else if (!aud.paused) {
          aud.pause();
        }
      });

      if (shouldSyncUi) {
        setAudioLevel(activePeak);
      }

      paintCurrentCanvasFrame(tNow, isPlaying ? activePeak : 0.15);

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafId);
    };
  }, [isPlaying, bgModeIsAnimated, playbackRate, totalDuration, assetsMap, paintCurrentCanvasFrame]);

  // Demand-Driven Paused Compositor (0% GPU/CPU idle cost when paused, repaints instantly on edits/seeks)
  useEffect(() => {
    if (isPlaying || bgModeIsAnimated) return;

    // Ensure all media elements and bleep gain are cleanly paused/muted when stopped
    mediaElementsRef.current.forEach((el) => {
      if (el instanceof HTMLVideoElement && !el.paused) el.pause();
    });
    audioElementsRef.current.forEach((aud) => {
      if (!aud.paused) aud.pause();
    });
    if (bleepGainRef.current && audioCtxRef.current) {
      bleepGainRef.current.gain.setTargetAtTime(0, audioCtxRef.current.currentTime, 0.012);
    }

    let rafId = requestAnimationFrame(() => {
      paintCurrentCanvasFrame(currentTimeRef.current, 0.15);
    });

    const onVideoFrameReady = () => {
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        paintCurrentCanvasFrame(currentTimeRef.current, 0.15);
      });
    };

    const vids: HTMLVideoElement[] = [];
    mediaElementsRef.current.forEach((el) => {
      if (el instanceof HTMLVideoElement) {
        el.addEventListener('seeked', onVideoFrameReady);
        el.addEventListener('loadeddata', onVideoFrameReady);
        vids.push(el);
      }
    });

    return () => {
      cancelAnimationFrame(rafId);
      vids.forEach((v) => {
        v.removeEventListener('seeked', onVideoFrameReady);
        v.removeEventListener('loadeddata', onVideoFrameReady);
      });
    };
  }, [
    isPlaying,
    bgModeIsAnimated,
    project,
    currentTime,
    paintCurrentCanvasFrame,
    splitCompare,
    splitCompareX,
    cropOverlayOpen,
    directorOverlayEnabled,
    directorSceneCuts,
    ocrConfig,
    ocrScanning,
    lastOcrReading,
    settings.previewQuality,
    masterVolume,
    forceRenderTick,
  ]);

  // Helper: Merge newly detected OCR highlights into project.markers & project.matchScorebug without duplicates
  const commitOcrHighlights = useCallback(
    (
      newMarkers: TimelineMarker[],
      scorebugEvents: Array<{
        timeSec: number;
        minute: string;
        homeScore: number;
        awayScore: number;
        eventType?: TimelineMarker['eventType'];
        eventLabel?: string;
      }>,
      homeTeam: string,
      awayTeam: string
    ) => {
      if (newMarkers.length === 0 && scorebugEvents.length === 0) return 0;
      let addedCount = 0;
      commitProject((prev) => {
        const mergedMarkers = [...prev.markers];
        for (const mk of newMarkers) {
          const dup = mergedMarkers.some(
            (existing) =>
              Math.abs(existing.time - mk.time) < 4.0 &&
              (existing.eventType === mk.eventType || existing.scoreSnapshot === mk.scoreSnapshot)
          );
          if (!dup) {
            mergedMarkers.push(mk);
            addedCount++;
          }
        }
        const existingBugEvents = prev.matchScorebug?.events ?? [];
        const mergedBugEvents = [...existingBugEvents];
        for (const ev of scorebugEvents) {
          if (!mergedBugEvents.some((e) => Math.abs(e.timeSec - ev.timeSec) < 3.0)) {
            mergedBugEvents.push(ev);
          }
        }
        return {
          ...prev,
          markers: mergedMarkers.sort((a, b) => a.time - b.time),
          matchScorebug:
            mergedBugEvents.length > 0
              ? {
                  enabled: prev.matchScorebug?.enabled ?? false,
                  homeTeam: homeTeam || prev.matchScorebug?.homeTeam || 'HOME',
                  awayTeam: awayTeam || prev.matchScorebug?.awayTeam || 'AWAY',
                  leagueLabel: prev.matchScorebug?.leagueLabel,
                  events: mergedBugEvents.sort((a, b) => a.timeSec - b.timeSec),
                }
              : prev.matchScorebug,
        };
      });
      return addedCount;
    },
    [commitProject]
  );

  // Live Periodic Scoreboard OCR Trigger while Playing
  useEffect(() => {
    if (!ocrConfig.enabled || !isPlaying) return;
    const ms = Math.max(1500, ocrConfig.intervalSec * 1000);

    const runLiveTick = async () => {
      if (ocrBusyRef.current) return;
      const tNow = currentTimeRef.current;
      const proj = projectRef.current;
      const activeClip = proj.clips.find(
        (c) =>
          tNow >= c.startTime &&
          tNow < c.startTime + c.duration &&
          mediaElementsRef.current.get(c.assetId) instanceof HTMLVideoElement
      );
      if (!activeClip) return;
      const vid = mediaElementsRef.current.get(activeClip.assetId);
      if (!(vid instanceof HTMLVideoElement)) return;

      const cropped = cropScoreboardRoiFromVideo(vid, ocrConfig.corner);
      if (!cropped) return;

      const delta = computeRoiDelta(lastOcrSigRef.current, cropped.lumaSignature);
      if (lastOcrSigRef.current && delta < 0.015) return;

      ocrBusyRef.current = true;
      setOcrScanning(true);
      setOcrError(null);
      try {
        const res = await requestScoreboardOcrBatch({
          frames: [{ timeSec: Number(tNow.toFixed(2)), mimeType: cropped.mimeType, data: cropped.data }],
          corner: ocrConfig.corner,
          language: lang,
          provider: settingsRef.current.aiProvider,
          ollamaModel: settingsRef.current.ollamaModel,
          ollamaBaseUrl: settingsRef.current.ollamaBaseUrl,
        });
        lastOcrSigRef.current = cropped.lumaSignature;
        const reading = res.readings[0] ?? null;
        if (reading) {
          const detected = detectHighlightsFromOcrReadings(
            [reading],
            lastOcrReadingRef.current,
            lang
          );
          if (reading.visible) {
            setLastOcrReading(reading);
          }
          if (ocrConfig.autoMarkHighlights && detected.markers.length > 0) {
            const rangedMarkers: TimelineMarker[] = detected.markers.map((mk) => {
              const trig = mk.triggerTime ?? mk.time;
              return {
                ...mk,
                time: Number(Math.max(0, trig - 5).toFixed(2)),
                endTime: Number(Math.min(Math.max(totalDuration, trig + 15), trig + 15).toFixed(2)),
                triggerTime: Number(trig.toFixed(2)),
                sourceBadge: 'OCR',
              };
            });
            const added = commitOcrHighlights(
              rangedMarkers,
              detected.scorebugEvents,
              detected.homeTeam,
              detected.awayTeam
            );
            if (added > 0) {
              showToast(
                lang === 'tr'
                  ? `★ Highlight yakalandı (-5sn/+15sn): ${rangedMarkers[0].label}`
                  : `★ Highlight captured (-5s/+15s): ${rangedMarkers[0].label}`
              );
            }
          }
        }
      } catch (err) {
        setOcrError(err instanceof Error ? err.message : 'OCR error');
      } finally {
        ocrBusyRef.current = false;
        setOcrScanning(false);
      }
    };

    const timer = window.setInterval(() => {
      void runLiveTick();
    }, ms);
    // Run an immediate baseline check shortly after playback starts
    const initialTimer = window.setTimeout(() => {
      void runLiveTick();
    }, 600);

    return () => {
      window.clearInterval(timer);
      window.clearTimeout(initialTimer);
    };
  }, [ocrConfig, isPlaying, lang, commitOcrHighlights, showToast]);

  // 1-Click Match Highlight Analyzer (HarfiyenEngine + Scoreboard OCR -> -5s / +15s Highlight Markers for Goals, Penalties & Red Cards)
  const handleScanFullVideoScoreboardOcr = useCallback(async () => {
    const proj = projectRef.current;
    const videoClip =
      (selectedClip && assetsMap.get(selectedClip.assetId)?.type === 'video' ? selectedClip : null) ??
      proj.clips.find((c) => c.type === 'video' && assetsMap.get(c.assetId)?.type === 'video');
    if (!videoClip) {
      showToast(
        lang === 'tr'
          ? 'Maç özeti analizi için timeline’da video klibi olmalı.'
          : 'Add a video clip to the timeline to run Match Highlight Analyzer.'
      );
      return;
    }
    const asset = assetsMap.get(videoClip.assetId);
    if (!asset) return;

    setOcrScanning(true);
    setOcrProgress(8);
    setOcrStage(
      lang === 'tr'
        ? 'Maç Özeti Analizörü (Harfiyen + OCR) başlatılıyor...'
        : 'Starting Match Highlight Analyzer (Harfiyen + OCR)...'
    );
    setOcrError(null);
    try {
      const res = await runMatchHighlightAnalyzer({
        videoClip,
        asset,
        captions: proj.captions,
        totalDuration,
        corner: ocrConfig.corner,
        intervalSec: ocrConfig.intervalSec,
        lang,
        provider: settingsRef.current.aiProvider,
        ollamaModel: settingsRef.current.ollamaModel,
        ollamaBaseUrl: settingsRef.current.ollamaBaseUrl,
        preRollSec: 5,
        postRollSec: 15,
        onProgress: (p, stage) => {
          setOcrProgress(p);
          setOcrStage(stage);
        },
      });

      const lastVisible = [...res.readings].reverse().find((r) => r.visible) ?? null;
      if (lastVisible) {
        setLastOcrReading(lastVisible);
      }
      if (res.ocrStatus === 'error' && res.ocrError) {
        setOcrError(res.ocrError);
      }

      const added = commitOcrHighlights(
        res.markers,
        res.scorebugEvents,
        res.homeTeam,
        res.awayTeam
      );
      setDirectorOverlayEnabled(true);

      if (added > 0) {
        showToast(
          lang === 'tr'
            ? `Maç Özeti Analizörü: ${added} gol/penaltı/kırmızı kart anı (-5sn/+15sn) işaretlendi.`
            : `Match Highlight Analyzer: marked ${added} goal/penalty/red card highlight(s) (-5s/+15s).`
        );
      } else if (res.markers.length > 0) {
        showToast(
          lang === 'tr'
            ? `${res.markers.length} maç özeti işaretçisi zaten timeline’da mevcut.`
            : `${res.markers.length} match highlight marker(s) already on timeline.`
        );
      } else if (lastVisible) {
        showToast(
          lang === 'tr'
            ? `Skorboard okundu (${res.homeTeam} ${lastVisible.homeScore ?? '-'}-${lastVisible.awayScore ?? '-'} ${res.awayTeam}), gol/penaltı/kırmızı kart tespit edilmedi.`
            : `Scoreboard read (${res.homeTeam} ${lastVisible.homeScore ?? '-'}-${lastVisible.awayScore ?? '-'} ${res.awayTeam}); no goal/penalty/red card detected.`
        );
      } else {
        showToast(
          lang === 'tr'
            ? 'Skor değişimi veya spiker olayı bulunamadı — köşeyi değiştirin veya önce Harfiyen transkript çalıştırın.'
            : 'No score change or commentary event found — switch corner or run Harfiyen transcription first.'
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Match analyzer failed';
      setOcrError(msg);
      showToast(lang === 'tr' ? `Maç analizi hatası: ${msg}` : `Match analyzer error: ${msg}`);
    } finally {
      setOcrScanning(false);
      setOcrProgress(0);
      setOcrStage('');
    }
  }, [
    assetsMap,
    commitOcrHighlights,
    lang,
    ocrConfig.corner,
    ocrConfig.intervalSec,
    selectedClip,
    showToast,
    totalDuration,
  ]);

  // 1-Click Highlight Reel Builder from -5s / +15s Highlight Markers
  const handleBuildHighlightReelFromMarkers = useCallback(() => {
    const proj = projectRef.current;
    const hlMarkers = proj.markers
      .filter((m) => m.kind === 'highlight' || Boolean(m.eventType))
      .sort((a, b) => a.time - b.time);
    const srcVideoClip = proj.clips.find(
      (c) => c.type === 'video' && assetsMap.get(c.assetId)?.type === 'video'
    );
    if (hlMarkers.length === 0 || !srcVideoClip) {
      showToast(
        lang === 'tr'
          ? 'Özet kurgu için önce en az bir Highlight işaretçisi oluşturun.'
          : 'Generate at least one Highlight marker before building a highlight reel.'
      );
      return;
    }
    const asset = assetsMap.get(srcVideoClip.assetId);
    if (!asset) return;

    const hasEmbeddedAudio = asset.waveform.some((p) => p > 0.004);
    if (hasEmbeddedAudio && !audioElementsRef.current.has(asset.id)) {
      const linkedAudio = new Audio(asset.url);
      linkedAudio.preload = 'auto';
      audioElementsRef.current.set(asset.id, linkedAudio);
    }

    const reelClips: TimelineClip[] = [];
    let cursor = 0;
    for (let i = 0; i < hlMarkers.length; i++) {
      const mk = hlMarkers[i];
      const segStart = Math.max(0, mk.time);
      const segEnd = Math.min(
        srcVideoClip.startTime + srcVideoClip.duration,
        mk.endTime && mk.endTime > segStart + 1 ? mk.endTime : segStart + 20
      );
      const dur = Math.max(1.5, Number((segEnd - segStart).toFixed(2)));
      const srcOffset = Math.max(
        0,
        srcVideoClip.sourceOffset + (segStart - srcVideoClip.startTime) * srcVideoClip.speed
      );
      const vidId = `clip_hl_v_${Date.now()}_${i}`;
      reelClips.push({
        ...srcVideoClip,
        id: vidId,
        trackId: 'V1',
        name: `${mk.label}`,
        startTime: Number(cursor.toFixed(2)),
        duration: dur,
        sourceOffset: Number(srcOffset.toFixed(2)),
        audioMuted: hasEmbeddedAudio,
        transitionIn: i === 0 ? 'dip_black' : 'cross_dissolve',
        transitionOut: i === hlMarkers.length - 1 ? 'dip_black' : 'cross_dissolve',
        transitionDuration: 0.45,
      });
      if (hasEmbeddedAudio) {
        reelClips.push({
          ...srcVideoClip,
          id: `clip_hl_a_${Date.now()}_${i}`,
          trackId: 'A1',
          type: 'audio',
          name: `${mk.label} (${lang === 'tr' ? 'Ses' : 'Audio'})`,
          startTime: Number(cursor.toFixed(2)),
          duration: dur,
          sourceOffset: Number(srcOffset.toFixed(2)),
          audioMuted: false,
          volume: 1,
          audioFadeIn: 0.2,
          audioFadeOut: 0.25,
          transitionIn: 'none',
          transitionOut: 'none',
        });
      }
      cursor += dur;
    }

    commitProject((prev) => ({
      ...prev,
      clips: reelClips,
    }));
    currentTimeRef.current = 0;
    setCurrentTime(0);
    setForceRenderTick((v) => v + 1);
    showToast(
      lang === 'tr'
        ? `${hlMarkers.length} pozisyondan (${cursor.toFixed(0)}sn) Maç Özeti kurgusu oluşturuldu.`
        : `Built ${cursor.toFixed(0)}s Match Highlight Reel from ${hlMarkers.length} highlight(s).`
    );
  }, [assetsMap, commitProject, lang, showToast]);

  // 1-Click Local Visual Scene-Cut Detector for Director Overlay + Timeline Vertical Lines
  const handleDetectDirectorScenes = useCallback(async () => {
    const proj = projectRef.current;
    const videoClip =
      (selectedClip && assetsMap.get(selectedClip.assetId)?.type === 'video' ? selectedClip : null) ??
      proj.clips.find((c) => assetsMap.get(c.assetId)?.type === 'video');
    if (!videoClip) {
      showToast(
        lang === 'tr'
          ? 'Sahne tespiti için timeline’da video klibi olmalı.'
          : 'Add a video clip to the timeline to detect scenes.'
      );
      return;
    }
    const asset = assetsMap.get(videoClip.assetId);
    if (!asset) return;

    setIsScanningScenes(true);
    setSceneScanProgress(5);
    try {
      const cuts = await detectVisualSceneCuts({
        videoUrl: asset.url,
        clipStartTime: videoClip.startTime,
        sourceOffset: videoClip.sourceOffset,
        clipDuration: videoClip.duration,
        clipSpeed: videoClip.speed,
        lang,
        onProgress: (p) => setSceneScanProgress(p),
      });
      commitProject((prev) => ({
        ...prev,
        directorSceneCuts: cuts,
      }));
      setDirectorOverlayEnabled(true);
      showToast(
        cuts.length > 0
          ? lang === 'tr'
            ? `${cuts.length} sahne geçiş noktası timeline’da dikey çizgilerle işaretlendi.`
            : `Marked ${cuts.length} scene transition line(s) on timeline.`
          : lang === 'tr'
            ? 'Belirgin kamera kesimi bulunamadı; mevcut klip geçişleri Yönetmen Görünümünde gösteriliyor.'
            : 'No sharp camera cuts found; clip boundaries shown in Director Overlay.'
      );
    } finally {
      setIsScanningScenes(false);
      setSceneScanProgress(0);
    }
  }, [assetsMap, commitProject, lang, selectedClip, showToast]);

  // Apply Structured Magic Actions (used by Gemini AI, Local Parser, AND MCP Bridge)
  const applyMagicActions = useCallback(
    (actions: MagicAction[]) => {
      if (actions.length === 0) return;

      // Async / Side-effect actions handled outside synchronous state commit
      const asyncActions = actions.filter((a) =>
        ['cut_to_beat', 'auto_balance_audio', 'jump_cut_silences'].includes(a.type)
      );
      const syncActions = actions.filter(
        (a) => !['cut_to_beat', 'auto_balance_audio', 'jump_cut_silences'].includes(a.type)
      );

      if (syncActions.length > 0) {
        commitProject((prev) => {
          let next: ProjectState = {
            ...prev,
            cropFrame: { ...prev.cropFrame },
            inOut: { ...prev.inOut },
            markers: [...prev.markers],
            clips: prev.clips.map((c) => ({
              ...c,
              color: { ...c.color },
              transform: { ...c.transform },
            })),
            captions: prev.captions.map((w) => ({ ...w })),
            captionStyle: { ...prev.captionStyle },
          };

          const resolveTargetClipIds = (clipId?: string): string[] => {
            if (clipId && next.clips.some((c) => c.id === clipId)) return [clipId];
            if (selectedClipId && next.clips.some((c) => c.id === selectedClipId)) {
              return [selectedClipId];
            }
            return next.clips.filter((c) => c.type !== 'audio').map((c) => c.id);
          };

          for (const act of syncActions) {
            if (act.type === 'set_lut' && act.lut) {
              const ids = new Set(resolveTargetClipIds(act.clipId));
              next.clips = next.clips.map((c) =>
                ids.has(c.id) ? { ...c, color: { ...c.color, lut: act.lut! } } : c
              );
            } else if (act.type === 'set_color') {
              const ids = new Set(resolveTargetClipIds(act.clipId));
              next.clips = next.clips.map((c) =>
                ids.has(c.id)
                  ? {
                      ...c,
                      color: {
                        ...c.color,
                        exposure: act.exposure ?? c.color.exposure,
                        contrast: act.contrast ?? c.color.contrast,
                        saturation: act.saturation ?? c.color.saturation,
                        temperature: act.temperature ?? c.color.temperature,
                        tint: act.tint ?? c.color.tint,
                        vignette: act.vignette ?? c.color.vignette,
                      },
                    }
                  : c
              );
            } else if (act.type === 'set_speed') {
              const ids = new Set(resolveTargetClipIds(act.clipId));
              next.clips = next.clips.map((c) =>
                ids.has(c.id)
                  ? {
                      ...c,
                      speed: act.speed ?? c.speed,
                      speedRamp: act.speedRamp ?? c.speedRamp,
                    }
                  : c
              );
            } else if (act.type === 'add_transition') {
              const ids = new Set(resolveTargetClipIds(act.clipId));
              next.clips = next.clips.map((c) =>
                ids.has(c.id)
                  ? {
                      ...c,
                      transitionIn: act.transitionIn ?? c.transitionIn,
                      transitionOut: act.transitionOut ?? c.transitionOut,
                      fadeIn: act.fadeInSec ?? c.fadeIn,
                      fadeOut: act.fadeOutSec ?? c.fadeOut,
                    }
                  : c
              );
            } else if (act.type === 'set_audio') {
              if (act.targetLufs) next.targetLufs = act.targetLufs;
              if (typeof act.volume === 'number') {
                const ids = new Set(resolveTargetClipIds(act.clipId));
                next.clips = next.clips.map((c) =>
                  ids.has(c.id) ? { ...c, volume: act.volume! } : c
                );
              }
            } else if (act.type === 'set_aspect_ratio' && act.aspectRatio) {
              next.aspectRatio = act.aspectRatio;
            } else if (act.type === 'set_crop_fit' && act.fitMode) {
              next.cropFrame.fitMode = act.fitMode;
            } else if (act.type === 'set_caption_style') {
              next.captionStyle = {
                ...next.captionStyle,
                animation: act.preset ?? next.captionStyle.animation,
                fontFamily: act.fontFamily ?? next.captionStyle.fontFamily,
                fontWeight: act.fontWeight ?? next.captionStyle.fontWeight,
                activeColor: act.activeColor ?? next.captionStyle.activeColor,
                censorMode: act.censorMode ?? next.captionStyle.censorMode,
                positionY: act.positionY ?? next.captionStyle.positionY,
              };
            } else if (act.type === 'bleep_words') {
              if (act.censorMode) {
                next.captionStyle.censorMode = act.censorMode;
              }
              const explicitTargets = new Set(
                (act.targetWords ?? []).map((w) => w.toLocaleLowerCase('tr-TR'))
              );
              next.captions = next.captions.map((w) => {
                const match =
                  explicitTargets.size > 0
                    ? explicitTargets.has(w.text.toLocaleLowerCase('tr-TR').replace(/[.,!?]/g, ''))
                    : isProfaneWord(w.text, next.captionStyle.customProfanity);
                return match ? { ...w, censored: true } : w;
              });
            } else if (act.type === 'split_clip' && typeof act.timeSec === 'number') {
              const target = next.clips.find(
                (c) =>
                  (!act.clipId || c.id === act.clipId) &&
                  act.timeSec! > c.startTime + 0.15 &&
                  act.timeSec! < c.startTime + c.duration - 0.15
              );
              if (target) {
                const rel = act.timeSec - target.startTime;
                const idx = next.clips.findIndex((c) => c.id === target.id);
                const left: TimelineClip = { ...target, duration: rel };
                const right: TimelineClip = {
                  ...target,
                  id: `clip_magic_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
                  startTime: act.timeSec,
                  duration: target.duration - rel,
                  sourceOffset: target.sourceOffset + rel * target.speed,
                };
                next.clips.splice(idx, 1, left, right);
              }
            } else if (act.type === 'reverse_clip') {
              const ids = new Set(resolveTargetClipIds(act.clipId));
              next.clips = next.clips.map((c) =>
                ids.has(c.id) ? { ...c, reversed: !c.reversed } : c
              );
            } else if (act.type === 'freeze_frame') {
              const ids = new Set(resolveTargetClipIds(act.clipId));
              next.clips = next.clips.map((c) => {
                if (!ids.has(c.id) || c.type !== 'video') return c;
                const local = Math.max(0, Math.min(c.duration, currentTimeRef.current - c.startTime));
                return { ...c, frozenAt: c.frozenAt != null ? null : c.sourceOffset + local * c.speed };
              });
            } else if (act.type === 'detach_audio') {
              const id = resolveTargetClipIds(act.clipId)[0];
              const target = next.clips.find((c) => c.id === id && c.type === 'video');
              if (target) {
                next.clips = [
                  ...next.clips.map((c) => (c.id === target.id ? { ...c, audioMuted: true } : c)),
                  {
                    ...target,
                    id: `clip_aud_m_${Date.now()}`,
                    trackId: 'A2',
                    name: `${target.name} (Audio)`,
                    type: 'audio',
                    audioMuted: false,
                  },
                ];
              }
            } else if (act.type === 'add_text_layer') {
              next.clips.push({
                id: `clip_txt_m_${Date.now()}`,
                assetId: '',
                trackId: 'V2',
                name: act.textContent || 'Başlık',
                type: 'text',
                startTime: Number(currentTimeRef.current.toFixed(2)),
                duration: 3.5,
                sourceOffset: 0,
                sourceDuration: 30,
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
                  content: act.textContent || (lang === 'tr' ? 'YENİ BAŞLIK' : 'NEW TITLE'),
                  fontFamily: 'Plus Jakarta Sans',
                  fontSize: 64,
                  fontWeight: 800,
                  color: '#F4F4F5',
                  bgColor: 'rgba(9, 9, 11, 0.72)',
                  align: 'center',
                },
              });
            } else if (act.type === 'add_solid_layer') {
              next.clips.push({
                id: `clip_sol_m_${Date.now()}`,
                assetId: '',
                trackId: 'V2',
                name: 'Solid',
                type: 'solid',
                startTime: Number(currentTimeRef.current.toFixed(2)),
                duration: 3.5,
                sourceOffset: 0,
                sourceDuration: 30,
                color: { ...DEFAULT_COLOR_GRADE },
                speed: 1,
                speedRamp: 'constant',
                transform: { ...DEFAULT_TRANSFORM, opacity: 0.85 },
                transitionIn: 'cross_dissolve',
                transitionOut: 'cross_dissolve',
                fadeIn: 0.2,
                fadeOut: 0.2,
                volume: 0,
                audioFadeIn: 0,
                audioFadeOut: 0,
                solidConfig: {
                  color: act.solidColor || '#141B2D',
                  secondaryColor: '#09090B',
                  gradient: true,
                },
              });
            } else if (act.type === 'add_marker') {
              next.markers.push({
                id: `mk_m_${Date.now()}`,
                time: Number((act.timeSec ?? currentTimeRef.current).toFixed(2)),
                label: act.label || `M${next.markers.length + 1}`,
                color: '#E5A93C',
              });
            } else if (act.type === 'set_in_out') {
              next.inOut = {
                inPoint: act.inPoint ?? next.inOut.inPoint,
                outPoint: act.outPoint ?? next.inOut.outPoint,
              };
            } else if (act.type === 'ripple_delete') {
              const id = resolveTargetClipIds(act.clipId)[0];
              const target = next.clips.find((c) => c.id === id);
              if (target) {
                next.clips = next.clips
                  .filter((c) => c.id !== id)
                  .map((c) =>
                    c.trackId === target.trackId && c.startTime >= target.startTime + target.duration - 0.02
                      ? { ...c, startTime: Math.max(0, c.startTime - target.duration) }
                      : c
                  );
              }
            } else if (act.type === 'close_gaps') {
              const compacted: TimelineClip[] = [];
              for (const tr of next.tracks) {
                let cursor = 0;
                for (const c of next.clips
                  .filter((x) => x.trackId === tr.id)
                  .sort((a, b) => a.startTime - b.startTime)) {
                  compacted.push({ ...c, startTime: Number(cursor.toFixed(3)) });
                  cursor += c.duration;
                }
              }
              next.clips = compacted;
            } else if (act.type === 'remove_silences') {
              let cursor = 0;
              next.captions = next.captions.map((w) => {
                const dur = Math.max(0.25, w.endTime - w.startTime);
                const updated = { ...w, startTime: cursor, endTime: cursor + dur };
                cursor += dur + 0.06;
                return updated;
              });
            } else if (act.type === 'seek' && typeof act.timeSec === 'number') {
              handleSeek(act.timeSec);
            }
          }

          return next;
        });
      }

      for (const act of asyncActions) {
        if (act.type === 'cut_to_beat') void handleCutToBeat();
        else if (act.type === 'auto_balance_audio') void handleAutoBalanceAudio();
        else if (act.type === 'jump_cut_silences') handleJumpCutSilences();
      }
    },
    [
      commitProject,
      handleAutoBalanceAudio,
      handleCutToBeat,
      handleJumpCutSilences,
      handleSeek,
      lang,
      selectedClipId,
    ]
  );

  // Sync & Poll Editroom MCP Bridge every 3.5s
  useEffect(() => {
    const timer = setInterval(async () => {
      try {
        const proj = projectRef.current;
        await fetch('/api/mcp/timeline/sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            projectName: proj.name,
            aspectRatio: proj.aspectRatio,
            fitMode: proj.cropFrame.fitMode,
            playhead: Number(currentTimeRef.current.toFixed(2)),
            duration: Number(totalDuration.toFixed(2)),
            bpm: proj.detectedBpm,
            markersCount: proj.markers.length,
            clips: proj.clips.map((c) => ({
              id: c.id,
              name: c.name,
              trackId: c.trackId,
              startTime: c.startTime,
              duration: c.duration,
              lut: c.color.lut,
              speed: c.speed,
            })),
            captionsCount: proj.captions.length,
          }),
        });

        const res = await fetch('/api/mcp/timeline');
        if (res.ok) {
          const data = (await res.json()) as {
            pendingActions?: Array<{ source: string; action: MagicAction }>;
          };
          if (data.pendingActions && data.pendingActions.length > 0) {
            applyMagicActions(data.pendingActions.map((item) => item.action));
            showToast(
              lang === 'tr'
                ? `MCP Ajanı ${data.pendingActions.length} zaman çizelgesi komutu uyguladı.`
                : `MCP Agent applied ${data.pendingActions.length} timeline action(s).`
            );
          }
        }
      } catch {
        // Silent ignore when server restarts
      }
    }, 3500);
    return () => clearInterval(timer);
  }, [applyMagicActions, lang, showToast, totalDuration]);

  // Exact Timeline-Synced Transcription Target Resolver
  // Respects clip startTime, sourceOffset, playback speed, and active In/Out trim range!
  const resolveTranscriptionTarget = useCallback((): {
    file: File | null;
    asset: MediaAsset | null;
    startTime: number;
    sourceOffset: number;
    duration: number;
    speed: number;
    label: string;
    inTimeline: boolean;
  } => {
    const applyInOutRange = (clip: TimelineClip, asset: MediaAsset) => {
      const clipSpeed = Math.max(0.25, clip.speed || 1);
      let tStart = clip.startTime;
      let tEnd = clip.startTime + clip.duration;
      const inPt = project.inOut.inPoint;
      const outPt = project.inOut.outPoint;
      if (inPt != null && outPt != null && outPt > inPt + 0.25) {
        const clampedStart = Math.max(tStart, inPt);
        const clampedEnd = Math.min(tEnd, outPt);
        if (clampedEnd > clampedStart + 0.25) {
          tStart = clampedStart;
          tEnd = clampedEnd;
        }
      }
      const deltaFromClipStart = Math.max(0, tStart - clip.startTime);
      return {
        file: asset.file!,
        asset,
        startTime: Number(tStart.toFixed(3)),
        sourceOffset: Number((clip.sourceOffset + deltaFromClipStart * clipSpeed).toFixed(3)),
        duration: Number(Math.max(0.3, tEnd - tStart).toFixed(3)),
        speed: clipSpeed,
        label: asset.name,
        inTimeline: true,
      };
    };

    if (selectedClip) {
      const selAsset = assetsMap.get(selectedClip.assetId);
      if (selAsset?.file) {
        return applyInOutRange(selectedClip, selAsset);
      }
    }
    const uploadedClip = project.clips.find((c) => {
      const a = assetsMap.get(c.assetId);
      return a?.file && !a.id.startsWith('asset_demo_');
    });
    if (uploadedClip) {
      return applyInOutRange(uploadedClip, assetsMap.get(uploadedClip.assetId)!);
    }
    const uploadedBinAsset = assets.find((a) => a.file && !a.id.startsWith('asset_demo_'));
    if (uploadedBinAsset?.file) {
      return {
        file: uploadedBinAsset.file,
        asset: uploadedBinAsset,
        startTime: 0,
        sourceOffset: 0,
        duration: uploadedBinAsset.duration,
        speed: 1,
        label: uploadedBinAsset.name,
        inTimeline: false,
      };
    }
    const fallbackClip = project.clips.find((c) => assetsMap.get(c.assetId)?.file);
    if (fallbackClip) {
      return applyInOutRange(fallbackClip, assetsMap.get(fallbackClip.assetId)!);
    }
    return {
      file: null,
      asset: null,
      startTime: 0,
      sourceOffset: 0,
      duration: totalDuration,
      speed: 1,
      label: '',
      inTimeline: false,
    };
  }, [assets, assetsMap, project.clips, project.inOut.inPoint, project.inOut.outPoint, selectedClip, totalDuration]);

  // If user transcribes an uploaded video that isn't placed on timeline yet, place it cleanly at 0.0s so captions & audio stay 100% locked
  const ensureTargetPlacedOnTimeline = useCallback(
    (target: { asset: MediaAsset | null; inTimeline: boolean }): number | null => {
      if (target.inTimeline || !target.asset) return null;
      const asset = target.asset;
      const targetTrackId = asset.type === 'audio' ? 'A1' : 'V1';
      let placedStart = 0;
      commitProject((prev) => {
        const hasOnlyDemoClips =
          prev.clips.length > 0 &&
          prev.clips.every((c) => !c.assetId || c.assetId.startsWith('asset_demo_'));
        const baseClips = hasOnlyDemoClips ? [] : prev.clips;
        const trackClips = baseClips.filter((c) => c.trackId === targetTrackId);
        placedStart = trackClips.reduce((max, c) => Math.max(max, c.startTime + c.duration), 0);
        const newClip: TimelineClip = {
          id: `clip_auto_tr_${Date.now()}`,
          assetId: asset.id,
          trackId: targetTrackId,
          name: asset.name,
          type: asset.type,
          startTime: placedStart,
          duration: asset.duration,
          sourceOffset: 0,
          sourceDuration: asset.duration,
          color: { ...DEFAULT_COLOR_GRADE },
          speed: 1,
          speedRamp: 'constant',
          transform: { ...DEFAULT_TRANSFORM },
          transitionIn: 'none',
          transitionOut: 'none',
          fadeIn: 0,
          fadeOut: 0,
          volume: 1,
          audioFadeIn: 0,
          audioFadeOut: 0,
        };
        setSelectedClipId(newClip.id);
        return { ...prev, clips: [...baseClips, newClip] };
      });
      return placedStart;
    },
    [commitProject]
  );

  // Quick manual audio-caption sync fine adjustment (-0.5s / -0.1s / +0.1s / +0.5s) — shifts BOTH T1 & T2
  const handleShiftCaptions = useCallback(
    (deltaSec: number) => {
      const shiftWord = (w: CaptionWord): CaptionWord => {
        const nextStart = Math.max(0, Number((w.startTime + deltaSec).toFixed(2)));
        const nextEnd = Math.max(nextStart + 0.08, Number((w.endTime + deltaSec).toFixed(2)));
        return { ...w, startTime: nextStart, endTime: nextEnd };
      };
      commitProject((prev) => ({
        ...prev,
        captions: prev.captions.map(shiftWord),
        translatedCaptions: prev.translatedCaptions.map(shiftWord),
      }));
      showToast(
        lang === 'tr'
          ? `Altyazı senkronu ${deltaSec > 0 ? '+' : ''}${deltaSec.toFixed(2)}s kaydırıldı.`
          : `Shifted caption sync by ${deltaSec > 0 ? '+' : ''}${deltaSec.toFixed(2)}s.`
      );
    },
    [commitProject, lang, showToast]
  );

  // Harfiyen Vertical Face Detection, Active Speaker Detection & Smooth Camera Tracking
  const handleRunFaceTracking = useCallback(
    async (modeOverride?: Exclude<CameraTrackMode, 'off'>) => {
      const mode: Exclude<CameraTrackMode, 'off'> =
        modeOverride ??
        (projectRef.current.cropFrame.trackingMode === 'off'
          ? 'active_speaker'
          : projectRef.current.cropFrame.trackingMode);

      setIsPlaying(false);
      setIsScanningFaceTrack(true);
      setFaceTrackProgress(0.05);
      setFaceTrackStage(
        lang === 'tr' ? 'MediaPipe BlazeFace modeli hazırlanıyor...' : 'Loading MediaPipe BlazeFace...'
      );

      try {
        const result = await scanVideoForFaceAndSpeakerTracking({
          clips: projectRef.current.clips,
          assets: assetsMap,
          mediaElements: mediaElementsRef.current,
          captions: projectRef.current.captions,
          trackingMode: mode,
          smoothing: projectRef.current.cropFrame.trackingSmoothing,
          smoothingParams: projectRef.current.cropFrame.smoothingParams,
          aspectRatio: projectRef.current.aspectRatio,
          preferGpu: settingsRef.current.computeDevice !== 'wasm',
          onProgress: (pct, stage) => {
            setFaceTrackProgress(pct);
            setFaceTrackStage(stage);
          },
        });

        commitProject((prev) => ({
          ...prev,
          cropFrame: {
            ...prev.cropFrame,
            fitMode: 'fill',
            trackingMode: mode,
            showTrackingOverlay: true,
            focalTrack: result.keyframes,
            rawFocalTrack: result.rawKeyframes,
            trackingEngineLabel: result.engineLabel,
          },
        }));
        setCropOverlayOpen(true);

        showToast(
          lang === 'tr'
            ? `${result.engineLabel}: ${result.keyframes.length} kamera noktası (${result.detectedFaceFrames}/${result.totalSampledFrames} karede yüz).`
            : `${result.engineLabel}: ${result.keyframes.length} pts (faces in ${result.detectedFaceFrames}/${result.totalSampledFrames} frames).`
        );
      } catch (err: unknown) {
        showToast(
          err instanceof Error
            ? err.message
            : lang === 'tr'
              ? 'Yüz takibi taraması başarısız oldu.'
              : 'Face tracking scan failed.'
        );
      } finally {
        setIsScanningFaceTrack(false);
        setFaceTrackProgress(0);
        setFaceTrackStage('');
      }
    },
    [assetsMap, commitProject, lang, showToast]
  );

  const handleClearFaceTracking = useCallback(() => {
    commitProject((prev) => ({
      ...prev,
      cropFrame: {
        ...prev.cropFrame,
        trackingMode: 'off',
        focalTrack: [],
        rawFocalTrack: [],
        focalX: 0,
        focalY: 0,
        zoom: 1,
      },
    }));
    showToast(lang === 'tr' ? 'Kamera yüz takibi sıfırlandı.' : 'Camera face tracking cleared.');
  }, [commitProject, lang, showToast]);

  // Harfiyen Hybrid Speech-to-Text: Gemini AI Server Route (VAD-Locked Exact Clip Audio Slicing)
  const handleRunGeminiTranscribe = useCallback(
    async (overrideTarget?: {
      file: File;
      startTime: number;
      duration: number;
      sourceOffset?: number;
      speed?: number;
    }) => {
      setIsTranscribing(true);
      setTranscribeProgress(15);
      setTranscribeStage(lang === 'tr' ? 'Ses aralığı ve konuşma pencereleri ölçülüyor...' : 'Measuring speech intervals...');
      setTranscribeError(null);
      try {
        const resolved = overrideTarget
          ? {
              file: overrideTarget.file,
              asset: null,
              startTime: overrideTarget.startTime,
              sourceOffset: overrideTarget.sourceOffset ?? 0,
              duration: overrideTarget.duration,
              speed: overrideTarget.speed ?? 1,
              label: overrideTarget.file.name,
              inTimeline: true,
            }
          : resolveTranscriptionTarget();

        const autoPlacedStart = ensureTargetPlacedOnTimeline(resolved);
        const timelineStart = autoPlacedStart ?? resolved.startTime;
        const clipSpeed = Math.max(0.25, resolved.speed || 1);

        let audioBase64: string | undefined;
        let durationSec = resolved.duration * clipSpeed || totalDuration;
        let speechSegments: Array<{ startSec: number; endSec: number }> = [];
        let transcriptText: string | undefined;

        if (resolved.file) {
          const { pcm: pcm16k } = await resampleTo16kMonoFloat32(resolved.file, {
            startSec: resolved.sourceOffset,
            durationSec: resolved.duration * clipSpeed,
          });
          if (pcm16k.length > 0) {
            const encoded = encodePcm16kToWavBase64(pcm16k, 120);
            audioBase64 = encoded.base64;
            durationSec = encoded.encodedDurationSec;
            const encodedPcmLen = Math.min(pcm16k.length, Math.floor(encoded.encodedDurationSec * 16000));
            speechSegments = detectSpeechSegmentsFromPcm(
              pcm16k.subarray(0, encodedPcmLen),
              16000,
              22
            ).map((s) => ({ startSec: s.startSec, endSec: s.endSec }));
          }
        }

        if (!audioBase64 && project.captions.length > 0) {
          transcriptText = project.captions.map((w) => w.text).join(' ');
        }

        if (!audioBase64 && !transcriptText) {
          throw new Error(
            lang === 'tr'
              ? 'Deşifre etmek için önce ses içeren bir video/ses dosyası ekleyin veya Mikrofon Kaydı yapın.'
              : 'Import a video/audio file with speech or record microphone audio first.'
          );
        }

        setTranscribeProgress(55);
        setTranscribeStage(
          lang === 'tr' ? 'Gemini AI ses pencerelerine kelimeleri kilitliyor...' : 'Gemini AI locking words to speech windows...'
        );

        const resp = await fetch('/api/transcribe', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            audioBase64,
            mimeType: 'audio/wav',
            transcriptText,
            durationSec,
            speechSegments,
            language: settings.transcriptionLang,
            autoPunctuate: project.captionStyle.autoPunctuate,
            detectProfanity: true,
          }),
        });

        const data = await resp.json();
        if (!resp.ok) {
          throw new Error(data.error || 'Transcription failed');
        }

        const rawWords = (
          data.words as Array<{ text: string; startTime: number; endTime: number; censored: boolean }>
        ) || [];

        const newWords: CaptionWord[] = [];
        let prevEnd = timelineStart;
        rawWords.forEach((w, idx) => {
          const mappedStart = timelineStart + Math.max(0, Number(w.startTime) || 0) / clipSpeed;
          const mappedEnd = timelineStart + Math.max(Number(w.endTime) || 0, (Number(w.startTime) || 0) + 0.08) / clipSpeed;
          const start = Number(Math.max(prevEnd, mappedStart).toFixed(2));
          const end = Number(Math.max(start + 0.08, mappedEnd).toFixed(2));
          prevEnd = end;
          newWords.push({
            id: `w_gem_${Date.now()}_${idx}`,
            text: w.text,
            startTime: start,
            endTime: end,
            censored:
              Boolean(w.censored) ||
              isProfaneWord(w.text, project.captionStyle.customProfanity),
          });
        });

        setTranscribeProgress(100);
        if (newWords.length > 0) {
          commitProject((prev) => ({ ...prev, captions: newWords }));
          showToast(
            lang === 'tr'
              ? `Harfiyen + Gemini ${newWords.length} kelimeyi sesle senkron işledi.`
              : `Harfiyen + Gemini synced ${newWords.length} words to audio.`
          );
        }
      } catch (err: unknown) {
        setTranscribeError(err instanceof Error ? err.message : 'Transcription error');
      } finally {
        setIsTranscribing(false);
        setTranscribeProgress(0);
        setTranscribeStage('');
      }
    },
    [
      commitProject,
      ensureTargetPlacedOnTimeline,
      lang,
      project.captions,
      project.captionStyle.autoPunctuate,
      project.captionStyle.customProfanity,
      resolveTranscriptionTarget,
      settings.transcriptionLang,
      showToast,
      totalDuration,
    ]
  );

  // Harfiyen Local WebGPU / WASM ONNX Model Transcription (VAD-Synchronized per Speech Segment)
  const handleRunLocalModelTranscribe = useCallback(
    async (overrideTarget?: {
      file: File;
      startTime: number;
      duration: number;
      sourceOffset?: number;
      speed?: number;
    }) => {
      if (settings.selectedModel === 'gemini') {
        await handleRunGeminiTranscribe(overrideTarget);
        return;
      }

      const resolved = overrideTarget
        ? {
            file: overrideTarget.file,
            asset: null,
            startTime: overrideTarget.startTime,
            sourceOffset: overrideTarget.sourceOffset ?? 0,
            duration: overrideTarget.duration,
            speed: overrideTarget.speed ?? 1,
            label: overrideTarget.file.name,
            inTimeline: true,
          }
        : resolveTranscriptionTarget();

      if (!resolved.file) {
        setTranscribeError(
          lang === 'tr'
            ? 'Yerel model deşifresi için medya havuzunda veya zaman çizelgesinde sesli bir video/ses dosyası bulunmalı.'
            : 'Add an audio or video file with audio to transcribe with the local ONNX model.'
        );
        return;
      }

      const autoPlacedStart = ensureTargetPlacedOnTimeline(resolved);
      const timelineStart = autoPlacedStart ?? resolved.startTime;
      const clipSpeed = Math.max(0.25, resolved.speed || 1);

      setIsTranscribing(true);
      setTranscribeError(null);
      setTranscribeProgress(5);
      setTranscribeStage(
        lang === 'tr'
          ? `Yerel model (${settings.selectedModel}) ses senkronuyla hazırlanıyor...`
          : `Loading local model (${settings.selectedModel})...`
      );

      try {
        const words = await transcribeWithLocalOnnxModel({
          modelId: settings.selectedModel,
          audioBlob: resolved.file,
          hasWebGpu: gpuAvailable || capabilities.hasWebGPU,
          computeDevice: settings.computeDevice,
          language: settings.transcriptionLang,
          accuracyMode: settings.accuracyMode,
          autoPunctuate: project.captionStyle.autoPunctuate,
          customProfanity: project.captionStyle.customProfanity,
          timeOffsetSec: timelineStart,
          sourceOffsetSec: resolved.sourceOffset,
          clipDurationSec: resolved.duration * clipSpeed,
          speed: clipSpeed,
          onProgress: (pct, statusText) => {
            setTranscribeProgress(pct);
            setTranscribeStage(statusText);
          },
        });

        if (words.length > 0) {
          commitProject((prev) => ({ ...prev, captions: words }));
          showToast(
            lang === 'tr'
              ? `Yerel model (${settings.selectedModel}) ${words.length} kelimeyi sesle senkron çözümledi.`
              : `Local model (${settings.selectedModel}) synced ${words.length} words on-device.`
          );
        } else {
          setTranscribeError(
            lang === 'tr'
              ? 'Ses içinde konuşma algılanmadı. Farklı bir model veya Gemini AI deneyebilirsiniz.'
              : 'No speech detected in audio. Try another model or Gemini AI.'
          );
        }
      } catch (err: unknown) {
        setTranscribeError(
          err instanceof Error
            ? err.message
            : lang === 'tr'
              ? 'Yerel model çalıştırılırken hata oluştu.'
              : 'Local ONNX model execution failed.'
        );
      } finally {
        setIsTranscribing(false);
        setTranscribeProgress(0);
        setTranscribeStage('');
      }
    },
    [
      capabilities.hasWebGPU,
      commitProject,
      ensureTargetPlacedOnTimeline,
      gpuAvailable,
      handleRunGeminiTranscribe,
      lang,
      project.captionStyle.autoPunctuate,
      project.captionStyle.customProfanity,
      resolveTranscriptionTarget,
      settings.accuracyMode,
      settings.computeDevice,
      settings.selectedModel,
      settings.transcriptionLang,
      showToast,
    ]
  );

  // Harfiyen Subtitle Translation (Local ONNX NLLB-200 / M2M100 OR Multi-Provider AI + Direct Ollama)
  const handleTranslateCaptions = useCallback(async () => {
    const currentCaptions = projectRef.current.captions;
    if (currentCaptions.length === 0) {
      setTranscribeError(
        lang === 'tr'
          ? 'Çeviri yapmak için önce videoyu yazıya dökün veya altyazı ekleyin.'
          : 'Transcribe audio or add captions before translating.'
      );
      return;
    }

    setIsTranslating(true);
    setTranscribeError(null);
    setTranslateProgress(8);
    setTranslateStage(
      lang === 'tr' ? 'Altyazı segmentleri hazırlanıyor...' : 'Preparing subtitle segments...'
    );

    try {
      let translatedWords: CaptionWord[] = [];

      if (settings.translationModel === 'ai_cloud') {
        const phrases = groupCaptionWordsIntoPhrases(currentCaptions);
        setTranslateProgress(35);
        setTranslateStage(
          lang === 'tr'
            ? `AI Çeviri (${settings.aiProvider}) çalışıyor...`
            : `AI Translate (${settings.aiProvider}) running...`
        );

        let translatedSegments = phrases;
        let doneViaDirectOllama = false;

        if (settings.aiProvider === 'ollama' && isLocalOllamaUrl(settings.ollamaBaseUrl)) {
          try {
            const directRes = await callOllamaDirectJson({
              baseUrl: settings.ollamaBaseUrl,
              model: settings.ollamaModel,
              systemPrompt: 'You are a professional subtitle translator. Preserve array indices and return valid JSON.',
              userPrompt: `Translate these subtitle segments from ${settings.transcriptionLang} to ${settings.targetTranslationLang}. Return JSON {"translations":[{"index":0,"text":"..."}]}.\n${JSON.stringify(phrases.map((s, idx) => ({ index: idx, text: s.text })))}`,
            });
            const rawList = Array.isArray(directRes.json.translations)
              ? (directRes.json.translations as Array<{ index?: number; text?: string }>)
              : [];
            translatedSegments = phrases.map((seg, idx) => {
              const m = rawList.find((it) => it.index === idx) ?? rawList[idx];
              return { ...seg, text: (m?.text ?? seg.text).trim() || seg.text };
            });
            doneViaDirectOllama = true;
          } catch {
            // Fall through to server proxy
          }
        }

        if (!doneViaDirectOllama) {
          const resp = await fetch('/api/translate-transcript', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              provider: settings.aiProvider,
              ollamaModel: settings.ollamaModel,
              ollamaBaseUrl: settings.ollamaBaseUrl,
              sourceLang: settings.transcriptionLang,
              targetLang: settings.targetTranslationLang,
              segments: phrases,
            }),
          });
          const data = await resp.json();
          if (!resp.ok) {
            throw new Error(data.error || 'AI translation failed');
          }
          translatedSegments = Array.isArray(data.segments) ? data.segments : phrases;
        }

        setTranslateProgress(90);
        translatedWords = redistributeTranslatedPhrasesToWords(
          translatedSegments,
          projectRef.current.captionStyle.customProfanity
        );
      } else {
        translatedWords = await translateCaptionsWithLocalOnnx({
          modelId: settings.translationModel,
          words: currentCaptions,
          sourceLang: settings.transcriptionLang,
          targetLang: settings.targetTranslationLang,
          hasWebGpu: gpuAvailable || capabilities.hasWebGPU,
          computeDevice: settings.computeDevice,
          customProfanity: projectRef.current.captionStyle.customProfanity,
          onProgress: (pct, stage) => {
            setTranslateProgress(pct);
            setTranslateStage(stage);
          },
        });
      }

      if (translatedWords.length > 0) {
        commitProject((prev) => ({
          ...prev,
          translatedCaptions: translatedWords,
          captionStyle: {
            ...prev.captionStyle,
            displayMode:
              prev.captionStyle.displayMode === 'original' ? 'dual' : prev.captionStyle.displayMode,
          },
        }));
        showToast(
          lang === 'tr'
            ? `Çeviri T2 kanalına eklendi (${settings.targetTranslationLang.toUpperCase()} · ${translatedWords.length} kelime).`
            : `Translation added to T2 lane (${settings.targetTranslationLang.toUpperCase()} · ${translatedWords.length} words).`
        );
      }
    } catch (err: unknown) {
      setTranscribeError(
        err instanceof Error
          ? err.message
          : lang === 'tr'
            ? 'Çeviri sırasında hata oluştu.'
            : 'Translation failed.'
      );
    } finally {
      setIsTranslating(false);
      setTranslateProgress(0);
      setTranslateStage('');
    }
  }, [
    capabilities.hasWebGPU,
    commitProject,
    gpuAvailable,
    lang,
    settings.aiProvider,
    settings.computeDevice,
    settings.ollamaBaseUrl,
    settings.ollamaModel,
    settings.targetTranslationLang,
    settings.transcriptionLang,
    settings.translationModel,
    showToast,
  ]);

  // Harfiyen Real Microphone Audio Recorder (Captures WAV/WebM directly to A1 + Live VU + Optional Auto-Transcribe)
  const handleToggleMicRecord = useCallback(async () => {
    if (isRecordingMic) {
      if (micIntervalRef.current != null) {
        window.clearInterval(micIntervalRef.current);
        micIntervalRef.current = null;
      }
      if (micRecorderRef.current && micRecorderRef.current.state !== 'inactive') {
        micRecorderRef.current.stop();
      }
      if (micStreamRef.current) {
        micStreamRef.current.getTracks().forEach((tr) => tr.stop());
        micStreamRef.current = null;
      }
      if (micAudioCtxRef.current) {
        micAudioCtxRef.current.close().catch(() => {});
        micAudioCtxRef.current = null;
      }
      setIsRecordingMic(false);
      setMicInputLevel(0);
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setTranscribeError(
        lang === 'tr'
          ? 'Bu tarayıcı mikrofon ses kaydını desteklemiyor.'
          : 'Microphone audio recording is not supported in this browser.'
      );
      return;
    }

    try {
      setTranscribeError(null);
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      micStreamRef.current = stream;
      micChunksRef.current = [];
      micStartPlayheadRef.current = Number(currentTimeRef.current.toFixed(2));

      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm')
          ? 'audio/webm'
          : '';
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);
      micRecorderRef.current = recorder;

      // Live Web Audio RMS meter
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const actx = new Ctx();
      micAudioCtxRef.current = actx;
      const src = actx.createMediaStreamSource(stream);
      const analyser = actx.createAnalyser();
      analyser.fftSize = 256;
      src.connect(analyser);
      const dataArr = new Uint8Array(analyser.frequencyBinCount);

      const startedAt = performance.now();
      setMicRecordSeconds(0);
      micIntervalRef.current = window.setInterval(() => {
        setMicRecordSeconds((performance.now() - startedAt) / 1000);
        analyser.getByteTimeDomainData(dataArr);
        let sumSq = 0;
        for (let i = 0; i < dataArr.length; i++) {
          const v = (dataArr[i] - 128) / 128;
          sumSq += v * v;
        }
        const rms = Math.sqrt(sumSq / dataArr.length);
        setMicInputLevel(Math.min(1, rms * 4.5));
      }, 65);

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) micChunksRef.current.push(ev.data);
      };

      recorder.onstop = async () => {
        const blobType = recorder.mimeType || 'audio/webm';
        const blob = new Blob(micChunksRef.current, { type: blobType });
        if (blob.size < 200) return;

        const stamp = new Date().toTimeString().slice(0, 8).replace(/:/g, '');
        const ext = blobType.includes('mp4') ? 'm4a' : 'webm';
        const fileName = `Harfiyen_Mikrofon_${stamp}.${ext}`;
        const file = new File([blob], fileName, { type: blobType });
        const url = URL.createObjectURL(blob);
        const audio = new Audio(url);
        audio.preload = 'auto';

        const assetId = `asset_mic_${Date.now()}`;
        audioElementsRef.current.set(assetId, audio);
        const { peaks, duration } = await extractWaveformPeaks(file, 96);
        const finalDuration = Math.max(0.5, duration || micRecordSeconds || 2);
        const insertStart = micStartPlayheadRef.current;

        const newAsset: MediaAsset = {
          id: assetId,
          name: fileName,
          type: 'audio',
          url,
          duration: finalDuration,
          width: 0,
          height: 0,
          sizeBytes: file.size,
          waveform: peaks,
          file,
        };

        setAssets((prev) => [newAsset, ...prev]);

        const clipId = `clip_mic_${Date.now()}`;
        commitProject((prev) => ({
          ...prev,
          clips: [
            ...prev.clips,
            {
              id: clipId,
              assetId,
              trackId: 'A1',
              name: fileName,
              type: 'audio',
              startTime: insertStart,
              duration: Number(finalDuration.toFixed(3)),
              sourceOffset: 0,
              sourceDuration: finalDuration,
              color: { ...DEFAULT_COLOR_GRADE },
              speed: 1,
              speedRamp: 'constant',
              transform: { ...DEFAULT_TRANSFORM },
              transitionIn: 'none',
              transitionOut: 'none',
              fadeIn: 0,
              fadeOut: 0,
              volume: 1,
              audioFadeIn: 0.05,
              audioFadeOut: 0.1,
            },
          ],
        }));
        setSelectedClipId(clipId);
        showToast(
          lang === 'tr'
            ? `Mikrofon kaydı A1 kanalına eklendi (${finalDuration.toFixed(1)}s).`
            : `Microphone recording added to track A1 (${finalDuration.toFixed(1)}s).`
        );

        if (autoTranscribeAfterRecord) {
          void handleRunLocalModelTranscribe({
            file,
            startTime: insertStart,
            duration: finalDuration,
          });
        }
      };

      recorder.start(200);
      setIsRecordingMic(true);
      showToast(
        lang === 'tr'
          ? 'Mikrofon kaydı başladı — durdurduğunuzda A1 kanalına eklenecek.'
          : 'Microphone recording started — will be placed on track A1 when stopped.'
      );
    } catch (err: unknown) {
      setTranscribeError(
        err instanceof Error
          ? err.message
          : lang === 'tr'
            ? 'Mikrofon erişimi reddedildi.'
            : 'Microphone permission denied.'
      );
    }
  }, [
    autoTranscribeAfterRecord,
    commitProject,
    handleRunLocalModelTranscribe,
    isRecordingMic,
    lang,
    micRecordSeconds,
    showToast,
  ]);

  // Harfiyen Studio Voiceover / TTS Insert to Track A1 + Optional Word-Synced Captions
  const handleAddVoiceoverToTimeline = useCallback(
    async (payload: {
      wavBlob: Blob;
      title: string;
      spokenText: string;
      syncCaptions: boolean;
    }) => {
      const file = new File([payload.wavBlob], payload.title, { type: 'audio/wav' });
      const url = URL.createObjectURL(payload.wavBlob);
      const audio = new Audio(url);
      audio.preload = 'auto';

      const assetId = `asset_tts_${Date.now()}`;
      audioElementsRef.current.set(assetId, audio);
      const { peaks, duration } = await extractWaveformPeaks(file, 96);
      const finalDuration = Math.max(0.8, duration || 4);
      const insertStart = Number(currentTimeRef.current.toFixed(2));

      const newAsset: MediaAsset = {
        id: assetId,
        name: payload.title,
        type: 'audio',
        url,
        duration: finalDuration,
        width: 0,
        height: 0,
        sizeBytes: file.size,
        waveform: peaks,
        file,
      };
      setAssets((prev) => [newAsset, ...prev]);

      const clipId = `clip_tts_${Date.now()}`;
      commitProject((prev) => {
        const nextClip: TimelineClip = {
          id: clipId,
          assetId,
          trackId: 'A1',
          name: payload.title,
          type: 'audio',
          startTime: insertStart,
          duration: Number(finalDuration.toFixed(3)),
          sourceOffset: 0,
          sourceDuration: finalDuration,
          color: { ...DEFAULT_COLOR_GRADE },
          speed: 1,
          speedRamp: 'constant',
          transform: { ...DEFAULT_TRANSFORM },
          transitionIn: 'none',
          transitionOut: 'none',
          fadeIn: 0,
          fadeOut: 0,
          volume: 1,
          audioFadeIn: 0.05,
          audioFadeOut: 0.1,
        };

        let nextCaptions = prev.captions;
        if (payload.syncCaptions && payload.spokenText.trim()) {
          const tokens = payload.spokenText.trim().split(/\s+/).filter(Boolean);
          const totalChars = tokens.reduce((sum, tok) => sum + Math.max(2, tok.length), 0);
          let cursor = insertStart;
          const synced: CaptionWord[] = tokens.map((tok, idx) => {
            const weight = Math.max(2, tok.length) / Math.max(1, totalChars);
            const dur = Math.max(0.16, finalDuration * weight);
            const wStart = cursor;
            const wEnd = cursor + dur * 0.94;
            cursor += dur;
            return {
              id: `w_tts_${Date.now()}_${idx}`,
              text: tok,
              startTime: Number(wStart.toFixed(2)),
              endTime: Number(Math.max(wEnd, wStart + 0.14).toFixed(2)),
              censored: isProfaneWord(tok, prev.captionStyle.customProfanity),
            };
          });
          nextCaptions = [...prev.captions, ...synced].sort((a, b) => a.startTime - b.startTime);
        }

        return {
          ...prev,
          clips: [...prev.clips, nextClip],
          captions: nextCaptions,
        };
      });

      setSelectedClipId(clipId);
      showToast(
        lang === 'tr'
          ? `Seslendirme A1 kanalına eklendi (${finalDuration.toFixed(1)}s).`
          : `Voiceover added to track A1 (${finalDuration.toFixed(1)}s).`
      );
    },
    [commitProject, lang, showToast]
  );

  // Multimodal Video Understanding (Keyframe Sampler + Audio Transcript -> Gemini / OpenAI / Claude / Dual-Path Ollama)
  const handleAnalyzeVideo = useCallback(
    async (mode: 'general' | 'match_highlights' = 'general') => {
      setIsAnalyzingVideo(true);
      setDirectorError(null);
      try {
        const extracted = await extractKeyframesForAssets(assets, mediaElementsRef.current, 2);
        if (extracted.length === 0) {
          setDirectorError(
            lang === 'tr'
              ? 'Analiz edilecek video veya görsel bulunamadı.'
              : 'No video or image assets available to analyze.'
          );
          return;
        }

        const transcript = projectRef.current.captions.map((w) => w.text).join(' ');
        let rawScenes: Array<Partial<VideoSceneAnalysis>> = [];
        let providerLabel: string = settings.aiProvider;

        // Path A: Direct Browser -> Local PC Ollama (works when web app is on Cloud Run and user has Ollama running locally!)
        if (settings.aiProvider === 'ollama' && isLocalOllamaUrl(settings.ollamaBaseUrl)) {
          try {
            const directRes = await callOllamaDirectJson({
              baseUrl: settings.ollamaBaseUrl,
              model: settings.ollamaModel,
              systemPrompt:
                mode === 'match_highlights'
                  ? 'You are a football broadcast director. Read visible scoreboard score/minutes, key plays (goals, penalties, VAR, cards, saves), replay angles, and kickoff/HT/FT announcements. Return valid JSON.'
                  : 'You are a cinema video analyst. Analyze keyframes and transcript. Return valid JSON.',
              userPrompt: `Language: ${lang === 'tr' ? 'Turkish' : 'English'}. Clips: ${JSON.stringify(
                extracted.map((e) => ({ assetId: e.assetId, assetName: e.assetName, duration: e.duration }))
              )}. Transcript: "${transcript.slice(0, 1400)}". Return JSON {"scenes":[{"assetId":"...","assetName":"...","summary":"...","mood":"...","energy":"medium","highlightTimeSec":1.2,"tags":["..."]}]}`,
              imagesBase64: extracted.flatMap((e) => e.framesBase64.slice(0, 1)).slice(0, 4),
            });
            if (Array.isArray(directRes.json.scenes) && directRes.json.scenes.length > 0) {
              rawScenes = directRes.json.scenes as Array<Partial<VideoSceneAnalysis>>;
              providerLabel = `ollama (${directRes.modelUsed})`;
            }
          } catch {
            // Fall through to server proxy
          }
        }

        if (rawScenes.length === 0) {
          const resp = await fetch('/api/video-understand', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              provider: settings.aiProvider,
              ollamaModel: settings.ollamaModel,
              ollamaBaseUrl: settings.ollamaBaseUrl,
              mode,
              language: lang,
              transcript,
              clips: extracted.map((e) => ({
                assetId: e.assetId,
                assetName: e.assetName,
                duration: e.duration,
                framesBase64: e.framesBase64,
              })),
            }),
          });
          const data = await resp.json();
          if (!resp.ok || !Array.isArray(data.scenes) || data.scenes.length === 0) {
            throw new Error(data.error || 'Vision analysis unavailable');
          }
          rawScenes = data.scenes as Array<Partial<VideoSceneAnalysis>>;
          providerLabel = data.providerUsed || settings.aiProvider;
        }

        const thumbMap = new Map(extracted.map((e) => [e.assetId, e.thumbnailDataUrl]));
        const mapped: VideoSceneAnalysis[] = rawScenes.map((sc, idx) => {
          const fallback = extracted[idx] ?? extracted[0];
          const aid = sc.assetId || fallback.assetId;
          return {
            assetId: aid,
            assetName: sc.assetName || fallback.assetName,
            summary: sc.summary || fallback.assetName,
            mood: sc.mood || 'Cinematic',
            energy: sc.energy === 'low' || sc.energy === 'high' ? sc.energy : 'medium',
            highlightTimeSec: typeof sc.highlightTimeSec === 'number' ? sc.highlightTimeSec : 1,
            tags: Array.isArray(sc.tags) ? sc.tags : [],
            thumbnailDataUrl: thumbMap.get(aid) ?? fallback.thumbnailDataUrl,
          };
        });
        setSceneAnalyses(mapped);
        showToast(
          lang === 'tr'
            ? `${mapped.length} klip ${providerLabel} ile görsel olarak analiz edildi.`
            : `Analyzed ${mapped.length} clip(s) visually via ${providerLabel}.`
        );
      } catch (err: unknown) {
        const extracted = await extractKeyframesForAssets(assets, mediaElementsRef.current, 1);
        const localScenes = buildLocalSceneAnalyses(extracted, assets, lang);
        setSceneAnalyses(localScenes);
        setDirectorError(
          err instanceof Error
            ? err.message
            : lang === 'tr'
              ? 'Çevrimdışı yerel sahne analizi uygulandı.'
              : 'Completed offline local scene analysis.'
        );
      } finally {
        setIsAnalyzingVideo(false);
      }
    },
    [assets, lang, settings.aiProvider, settings.ollamaBaseUrl, settings.ollamaModel, showToast]
  );

  // AI Director Two-Step Shotlist Blueprint Generator (Trailer, Teaser, Match Highlights, Reels, Music, Doc, Product)
  const handleGenerateAutoEditPlan = useCallback(
    async (params: DirectorGenerateParams, useLocalOnly: boolean) => {
      setIsGeneratingPlan(true);
      setDirectorError(null);
      try {
        const visualAssets = assets.filter((a) => a.type === 'video' || a.type === 'image');
        if (visualAssets.length === 0) {
          throw new Error(
            lang === 'tr'
              ? 'Kurgu planı için medya havuzunda en az 1 video veya görsel olmalı.'
              : 'At least 1 video or image asset is required to generate an edit blueprint.'
          );
        }

        if (useLocalOnly) {
          const plan = buildLocalAutoEditPlan({
            templateId: params.templateId,
            prompt: params.prompt,
            targetDurationSec: params.targetDurationSec,
            pacing: params.pacing,
            includeTitleCards: params.includeTitleCards,
            matchOptions: params.matchOptions,
            assets,
            lang,
          });
          setGeneratedPlan(plan);
          return;
        }

        const extracted = await extractKeyframesForAssets(assets, mediaElementsRef.current, 1);
        const transcript = projectRef.current.captions.map((w) => w.text).join(' ');

        let producedPlan: AutoEditPlan | null = null;
        let providerLabel: string = settings.aiProvider;
        let directOllamaError: string | null = null;

        // Path A: When Ollama points to localhost/127.0.0.1, connect directly from the browser to user's local PC Ollama!
        if (settings.aiProvider === 'ollama' && isLocalOllamaUrl(settings.ollamaBaseUrl)) {
          try {
            const isMatch = params.templateId === 'match_highlights';
            const directRes = await callOllamaDirectJson({
              baseUrl: settings.ollamaBaseUrl,
              model: settings.ollamaModel,
              systemPrompt: isMatch
                ? 'You are a live football broadcast highlights director. Return strictly valid JSON with "templateId","title","summary","aspectRatio","targetLufs","captionPresetId","matchInfo","shots" (each shot having actLabel, assetIndex, sourceOffsetRatio, durationSec, speed, speedRamp, transitionIn, transitionOut, lut, eventType, matchMinute, homeScore, awayScore, scoreDisplay, replayOverlay).'
                : 'You are a Hollywood trailer & teaser NLE director. Return strictly valid JSON with "templateId","title","summary","aspectRatio","targetLufs","captionPresetId","shots".',
              userPrompt: `Create an Auto-Edit Shotlist in ${lang === 'tr' ? 'Turkish' : 'English'} for template "${params.templateId}", targetDurationSec=${params.targetDurationSec}, pacing="${params.pacing}", includeTitleCards=${params.includeTitleCards}. Brief: "${params.prompt}". Assets: ${JSON.stringify(
                visualAssets.map((a, index) => ({ index, name: a.name, duration: a.duration }))
              )}. MatchOptions: ${JSON.stringify(params.matchOptions ?? null)}. Transcript: "${transcript.slice(0, 1200)}". Produce 6-12 shots.`,
              imagesBase64: extracted.map((e) => e.framesBase64[0] || '').filter(Boolean),
            });
            const candidate = directRes.json as unknown as AutoEditPlan;
            if (candidate && Array.isArray(candidate.shots) && candidate.shots.length > 0) {
              producedPlan = candidate;
              providerLabel = `ollama (${directRes.modelUsed})`;
            }
          } catch (directErr) {
            directOllamaError = directErr instanceof Error ? directErr.message : String(directErr);
          }
        }

        // Path B: Server proxy (Gemini / OpenAI / Claude / Tunnel Ollama / Local Dev Server Ollama)
        if (!producedPlan) {
          const resp = await fetch('/api/auto-edit-template', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              provider: settings.aiProvider,
              ollamaModel: settings.ollamaModel,
              ollamaBaseUrl: settings.ollamaBaseUrl,
              templateId: params.templateId,
              prompt: params.prompt,
              targetDurationSec: params.targetDurationSec,
              pacing: params.pacing,
              includeTitleCards: params.includeTitleCards,
              matchOptions: params.matchOptions,
              language: lang,
              assetsSummary: visualAssets.map((a, index) => ({
                index,
                name: a.name,
                duration: a.duration,
                type: a.type,
              })),
              sceneAnalyses,
              transcript,
              framesBase64: extracted.map((e) => ({
                label: e.assetName,
                data: e.framesBase64[0] || '',
              })),
            }),
          });

          const data = await resp.json();
          if (!resp.ok || !data.plan || !Array.isArray(data.plan.shots) || data.plan.shots.length === 0) {
            throw new Error(
              directOllamaError && /modeli yüklü değil|bulunamadı/i.test(directOllamaError)
                ? directOllamaError
                : data.error || directOllamaError || 'AI Director failed'
            );
          }
          producedPlan = data.plan as AutoEditPlan;
          providerLabel = data.providerUsed || settings.aiProvider;
        }

        setGeneratedPlan(producedPlan);
        showToast(
          lang === 'tr'
            ? `Sahne planı (${providerLabel}) hazır — önizleyip tek tıkla uygulayabilirsiniz.`
            : `Shotlist blueprint (${providerLabel}) ready — preview and apply in 1 click.`
        );
      } catch (err: unknown) {
        const localPlan = buildLocalAutoEditPlan({
          templateId: params.templateId,
          prompt: params.prompt,
          targetDurationSec: params.targetDurationSec,
          pacing: params.pacing,
          includeTitleCards: params.includeTitleCards,
          matchOptions: params.matchOptions,
          assets,
          lang,
        });
        setGeneratedPlan(localPlan);
        setDirectorError(
          lang === 'tr'
            ? `AI sağlayıcı yanıt vermedi (${err instanceof Error ? err.message : 'hata'}); yerel yönetmen planı oluşturuldu.`
            : `AI provider unavailable (${err instanceof Error ? err.message : 'error'}); built offline director blueprint.`
        );
      } finally {
        setIsGeneratingPlan(false);
      }
    },
    [
      assets,
      lang,
      sceneAnalyses,
      settings.aiProvider,
      settings.ollamaBaseUrl,
      settings.ollamaModel,
      showToast,
    ]
  );

  const handleApplyAutoEditPlan = useCallback(
    (plan: AutoEditPlan) => {
      commitProject((prev) => applyAutoEditPlanToProject(prev, plan, assets, lang), true);
      handleSeek(0);
      showToast(
        lang === 'tr'
          ? `"${plan.title}" kurgusu zaman çizelgesine uygulandı (Ctrl+Z ile geri alınabilir).`
          : `Applied "${plan.title}" to timeline (Ctrl+Z to undo).`
      );
    },
    [assets, commitProject, handleSeek, lang, showToast]
  );
      // (old body removed — replaced above with unified handleRunLocalModelTranscribe + mic/voiceover/director)

  // Harfiyen Local Live Microphone Dictation via Browser Web Speech API
  const handleToggleLiveDictate = useCallback(() => {
    if (isLiveDictating) {
      speechRecRef.current?.stop();
      setIsLiveDictating(false);
      return;
    }
    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!SpeechRec) {
      setTranscribeError(
        lang === 'tr'
          ? 'Bu tarayıcı Web Speech API canlı diktesini desteklemiyor. Yerel ONNX veya Gemini AI kullanabilirsiniz.'
          : 'Web Speech API is not supported in this browser. Use Local ONNX or Gemini AI instead.'
      );
      return;
    }

    setTranscribeError(null);
    const rec = new SpeechRec();
    rec.lang = lang === 'tr' ? 'tr-TR' : 'en-US';
    rec.continuous = true;
    rec.interimResults = false;

    rec.onresult = (event) => {
      for (let i = event.resultIndex; i < event.results.length; i++) {
        if (event.results[i].isFinal) {
          const phrase = event.results[i][0].transcript.trim();
          if (!phrase) continue;
          const tokens = phrase.split(/\s+/);
          commitProject((prev) => {
            const lastEnd =
              prev.captions.length > 0
                ? prev.captions[prev.captions.length - 1].endTime + 0.15
                : currentTimeRef.current;
            let cursor = lastEnd;
            const appended: CaptionWord[] = tokens.map((tok, idx) => {
              const dur = Math.max(0.28, Math.min(0.85, tok.length * 0.065));
              const punctuated =
                prev.captionStyle.autoPunctuate && idx === tokens.length - 1 && !/[.!?]$/.test(tok)
                  ? `${tok}.`
                  : tok;
              const word: CaptionWord = {
                id: `w_mic_${Date.now()}_${idx}`,
                text:
                  idx === 0 && prev.captionStyle.autoPunctuate
                    ? punctuated.charAt(0).toLocaleUpperCase(lang === 'tr' ? 'tr-TR' : 'en-US') +
                      punctuated.slice(1)
                    : punctuated,
                startTime: Number(cursor.toFixed(2)),
                endTime: Number((cursor + dur).toFixed(2)),
                censored: isProfaneWord(tok, prev.captionStyle.customProfanity),
              };
              cursor += dur + 0.05;
              return word;
            });
            return { ...prev, captions: [...prev.captions, ...appended] };
          });
        }
      }
    };

    rec.onerror = (ev) => {
      setTranscribeError(
        lang === 'tr' ? `Mikrofon dikte hatası: ${ev.error}` : `Live dictation error: ${ev.error}`
      );
      setIsLiveDictating(false);
    };

    rec.onend = () => {
      setIsLiveDictating(false);
    };

    speechRecRef.current = rec;
    rec.start();
    setIsLiveDictating(true);
    showToast(
      lang === 'tr'
        ? 'Yerel canlı dikte dinliyor — konuştuğunuz kelimeler zaman çizelgesine eklenecek.'
        : 'Local live dictation active — spoken words will appear on the caption track.'
    );
  }, [commitProject, isLiveDictating, lang, showToast]);

  // Local Offline Audio Waveform Energy Segmenter
  const handleRunLocalAudioSegment = useCallback(() => {
    const audioClip = project.clips.find((c) => {
      const a = assetsMap.get(c.assetId);
      return a && a.waveform.length > 0;
    });
    if (!audioClip) {
      setTranscribeError(
        lang === 'tr'
          ? 'Yerel ses analizi için zaman çizelgesinde ses dalga formuna sahip bir klip bulunmalı.'
          : 'Add a clip with audio to the timeline for local waveform segmentation.'
      );
      return;
    }
    const asset = assetsMap.get(audioClip.assetId)!;
    const step = audioClip.duration / asset.waveform.length;
    const detected: CaptionWord[] = [];
    let inSpeech = false;
    let segStart = 0;

    asset.waveform.forEach((pk, idx) => {
      const time = audioClip.startTime + idx * step;
      if (pk > 0.24 && !inSpeech) {
        inSpeech = true;
        segStart = time;
      } else if ((pk <= 0.24 || idx === asset.waveform.length - 1) && inSpeech) {
        inSpeech = false;
        const segEnd = time + step;
        if (segEnd - segStart >= 0.25) {
          detected.push({
            id: `w_seg_${Date.now()}_${detected.length}`,
            text: lang === 'tr' ? `Konuşma ${detected.length + 1}` : `Speech ${detected.length + 1}`,
            startTime: Number(segStart.toFixed(2)),
            endTime: Number(segEnd.toFixed(2)),
            censored: false,
          });
        }
      }
    });

    if (detected.length > 0) {
      commitProject((prev) => ({ ...prev, captions: detected }));
      showToast(
        lang === 'tr'
          ? `${detected.length} ses aralığı işaretlendi (her bloğu × ile veya T1 çöp kutusuyla silebilirsiniz).`
          : `Marked ${detected.length} speech span(s) (delete any block with × or clear T1).`
      );
    }
  }, [assetsMap, commitProject, lang, project.clips, showToast]);

  // Harfiyen SRT / VTT Subtitle Import (UTF-8 + Windows-1254 Turkish fallback)
  const handleImportSrtVtt = useCallback(
    async (file: File) => {
      try {
        const buf = await file.arrayBuffer();
        const parsed = parseSrtOrVttBuffer(buf, projectRef.current.captionStyle.customProfanity);
        if (parsed.words.length === 0) {
          showToast(
            lang === 'tr'
              ? 'SRT/VTT dosyasında geçerli altyazı bulunamadı.'
              : 'No valid cues found in SRT/VTT file.'
          );
          return;
        }
        commitProject((prev) => ({
          ...prev,
          captions: parsed.words,
          speakers: parsed.speakers.length > 0 ? parsed.speakers : (prev.speakers ?? []),
        }));
        showToast(
          lang === 'tr'
            ? `"${file.name}" içe aktarıldı (${parsed.words.length} kelime).`
            : `Imported "${file.name}" (${parsed.words.length} words).`
        );
      } catch {
        showToast(lang === 'tr' ? 'Altyazı dosyası okunamadı.' : 'Failed to parse subtitle file.');
      }
    },
    [commitProject, lang, showToast]
  );

  // Harfiyen Text-to-Audio Script Alignment
  const handleAlignPastedText = useCallback(
    (rawText: string) => {
      const aligned = alignTextToCaptions(
        rawText,
        projectRef.current.captions,
        totalDuration,
        projectRef.current.captionStyle.customProfanity
      );
      if (aligned.length === 0) {
        showToast(
          lang === 'tr' ? 'Hizalanacak geçerli metin bulunamadı.' : 'No valid text to align.'
        );
        return;
      }
      commitProject((prev) => ({ ...prev, captions: aligned }));
      showToast(
        lang === 'tr'
          ? `${aligned.length} kelime ses zamanlamasına hizalandı.`
          : `Aligned ${aligned.length} words to audio timing.`
      );
    },
    [commitProject, lang, showToast, totalDuration]
  );

  // Harfiyen Turkish Number Rules (TDK 1–9 words / 10+ digits OR All Digits)
  const handleApplyNumberRule = useCallback(
    (mode: 'tdk' | 'digits') => {
      commitProject((prev) => ({
        ...prev,
        captions: applyTurkishNumberRules(prev.captions, mode),
      }));
      showToast(
        mode === 'tdk'
          ? lang === 'tr'
            ? 'TDK sayı kuralı uygulandı (1–9 yazıyla, 10+ rakam).'
            : 'Applied TDK number style (1–9 words, 10+ digits).'
          : lang === 'tr'
            ? 'Tüm sayılar rakama çevrildi.'
            : 'Converted all numbers to digits.'
      );
    },
    [commitProject, lang, showToast]
  );

  // MakeMyClip Smart Repeated-Take & Filler Cleaner
  const handleCleanFillersAndRetakes = useCallback(() => {
    const res = detectRepeatedTakesAndFillers(projectRef.current.captions, lang);
    if (res.fillerCount === 0 && res.retakeWordCount === 0) {
      showToast(
        lang === 'tr'
          ? 'Temizlenecek dolgu kelimesi veya tekrar çekim bulunamadı.'
          : 'No fillers or repeated takes detected.'
      );
      return;
    }
    commitProject((prev) => ({
      ...prev,
      captions: res.updated,
    }));
    showToast(
      lang === 'tr'
        ? `${res.fillerCount} dolgu ve ${res.retakeWordCount} tekrar çekim kelimesi kesildi (Ctrl+Z ile geri alınabilir).`
        : `Cut ${res.fillerCount} filler(s) and ${res.retakeWordCount} repeated-take word(s) (Ctrl+Z to undo).`
    );
  }, [commitProject, lang, showToast]);

  // Harfiyen Browser Acoustic Speaker Diarization
  const handleDiarizeSpeakers = useCallback(
    async (speakerCount: number) => {
      const target = resolveTranscriptionTarget();
      if (!target.file || projectRef.current.captions.length === 0) {
        showToast(
          lang === 'tr'
            ? 'Konuşmacı ayrımı için sesli medya ve transkript gerekli.'
            : 'Audio media and transcript required for speaker diarization.'
        );
        return;
      }
      setIsDiarizing(true);
      try {
        const res = await diarizeCaptionsFromAudio(
          projectRef.current.captions,
          target.file,
          speakerCount,
          lang
        );
        commitProject((prev) => ({
          ...prev,
          captions: res.words,
          speakers: res.speakers,
        }));
        showToast(
          lang === 'tr'
            ? `${res.speakers.length} konuşmacı ayrıştırıldı.`
            : `Separated ${res.speakers.length} speaker(s).`
        );
      } catch {
        showToast(lang === 'tr' ? 'Konuşmacı ayrımı başarısız oldu.' : 'Speaker diarization failed.');
      } finally {
        setIsDiarizing(false);
      }
    },
    [commitProject, lang, resolveTranscriptionTarget, showToast]
  );

  const handleRenameSpeaker = useCallback(
    (speakerId: string, name: string) => {
      commitProject(
        (prev) => ({
          ...prev,
          speakers: (prev.speakers ?? []).map((s) => (s.id === speakerId ? { ...s, name } : s)),
        }),
        false
      );
    },
    [commitProject]
  );

  const handleCyclePhraseSpeaker = useCallback(
    (wordIds: string[]) => {
      const idSet = new Set(wordIds);
      commitProject((prev) => {
        const existingSpeakers = prev.speakers ?? [];
        const list =
          existingSpeakers.length > 0
            ? existingSpeakers
            : [
                { id: 'spk_1', name: lang === 'tr' ? 'Konuşmacı 1' : 'Speaker 1', color: '#E5A93C' },
                { id: 'spk_2', name: lang === 'tr' ? 'Konuşmacı 2' : 'Speaker 2', color: '#60A5FA' },
              ];
        const firstWord = prev.captions.find((w) => idSet.has(w.id));
        const curIdx = list.findIndex((s) => s.id === firstWord?.speakerId);
        const nextSpeaker = list[(curIdx + 1) % list.length];
        return {
          ...prev,
          speakers: list,
          captions: prev.captions.map((w) =>
            idSet.has(w.id) ? { ...w, speakerId: nextSpeaker.id } : w
          ),
        };
      });
    },
    [commitProject, lang]
  );

  const handleTogglePhraseCut = useCallback(
    (wordIds: string[], cut: boolean) => {
      const idSet = new Set(wordIds);
      commitProject((prev) => ({
        ...prev,
        captions: prev.captions.map((w) => (idSet.has(w.id) ? { ...w, cut } : w)),
      }));
    },
    [commitProject]
  );

  const handleUploadLogo = useCallback(
    (file: File) => {
      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = String(reader.result || '');
        if (!dataUrl) return;
        const nextLogo: LogoOverlayConfig = {
          dataUrl,
          name: file.name,
          position: projectRef.current.logoOverlay?.position ?? 'top-right',
          scale: projectRef.current.logoOverlay?.scale ?? 0.14,
          opacity: projectRef.current.logoOverlay?.opacity ?? 0.9,
          enabled: true,
        };
        commitProject((prev) => ({ ...prev, logoOverlay: nextLogo }));
        showToast(lang === 'tr' ? `Logo yüklendi: ${file.name}` : `Logo uploaded: ${file.name}`);
      };
      reader.readAsDataURL(file);
    },
    [commitProject, lang, showToast]
  );

  const handleExportFcpxml = useCallback(async () => {
    const xml = exportProjectToFcpxml(projectRef.current, assetsMap);
    await saveBlobToDisk(
      new Blob([xml], { type: 'application/xml;charset=utf-8' }),
      `${projectRef.current.name.replace(/\s+/g, '_')}.fcpxml`,
      'application/xml'
    );
    showToast(
      lang === 'tr'
        ? 'DaVinci Resolve / Final Cut Pro (.fcpxml) dışa aktarıldı.'
        : 'Exported DaVinci Resolve / Final Cut Pro (.fcpxml).'
    );
  }, [assetsMap, lang, showToast]);

  const handleExportPremiereXml = useCallback(async () => {
    const xml = exportProjectToPremiereXml(projectRef.current, assetsMap);
    await saveBlobToDisk(
      new Blob([xml], { type: 'application/xml;charset=utf-8' }),
      `${projectRef.current.name.replace(/\s+/g, '_')}_premiere.xml`,
      'application/xml'
    );
    showToast(
      lang === 'tr'
        ? 'Adobe Premiere Pro (.xml) dışa aktarıldı.'
        : 'Exported Adobe Premiere Pro (.xml).'
    );
  }, [assetsMap, lang, showToast]);

  const handleExportHarfiyenFile = useCallback(async () => {
    await saveBlobToDisk(
      new Blob([JSON.stringify(projectRef.current, null, 2)], { type: 'application/json' }),
      `${projectRef.current.name.replace(/\s+/g, '_')}.harfiyen`,
      'application/json'
    );
    showToast(lang === 'tr' ? '.harfiyen proje dosyası kaydedildi.' : 'Saved .harfiyen project file.');
  }, [lang, showToast]);

  const handleImportHarfiyenFile = useCallback(
    async (file: File) => {
      try {
        const text = await file.text();
        const parsed = JSON.parse(text) as Partial<ProjectState>;
        if (parsed && (Array.isArray(parsed.tracks) || Array.isArray(parsed.captions))) {
          commitProject(() => normalizeLoadedProject(parsed, lang));
          showToast(lang === 'tr' ? `Proje açıldı: ${file.name}` : `Opened project: ${file.name}`);
        } else {
          showToast(lang === 'tr' ? 'Geçersiz .harfiyen dosyası.' : 'Invalid .harfiyen file.');
        }
      } catch {
        showToast(lang === 'tr' ? 'Proje dosyası okunamadı.' : 'Failed to read project file.');
      }
    },
    [commitProject, lang, showToast]
  );

  // Magic AI Runner (Server Gemini + Local Fallback)
  const handleRunMagicGemini = useCallback(
    async (prompt: string) => {
      if (settings.magicEngineMode === 'local') {
        const res = parseLocalMagicPrompt(prompt, lang, currentTimeRef.current);
        applyMagicActions(res.actions);
        setMagicSummary(res.summary);
        setMagicError(null);
        return;
      }

      setIsMagicApplying(true);
      setMagicError(null);
      setMagicSummary(null);
      try {
        let actions: MagicAction[] | null = null;
        let summaryText = '';

        if (settings.aiProvider === 'ollama' && isLocalOllamaUrl(settings.ollamaBaseUrl)) {
          try {
            const directRes = await callOllamaDirectJson({
              baseUrl: settings.ollamaBaseUrl,
              model: settings.ollamaModel,
              systemPrompt: 'You are Editroom Magic NLE Agent. Translate user command into JSON {"summary":"...","actions":[{"type":"..."}]}.',
              userPrompt: `Command (${lang}): "${prompt}". Timeline: ${JSON.stringify({
                aspectRatio: project.aspectRatio,
                playhead: currentTimeRef.current,
                selectedClipId,
                clipCount: project.clips.length,
              })}`,
            });
            if (Array.isArray(directRes.json.actions)) {
              actions = directRes.json.actions as MagicAction[];
              summaryText = String(directRes.json.summary || '');
            }
          } catch {
            // Fall through to server proxy
          }
        }

        if (!actions) {
          const resp = await fetch('/api/magic-edit', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              prompt,
              language: lang,
              provider: settings.aiProvider,
              ollamaModel: settings.ollamaModel,
              ollamaBaseUrl: settings.ollamaBaseUrl,
              sceneAnalyses,
              timelineSummary: {
                aspectRatio: project.aspectRatio,
                fitMode: project.cropFrame.fitMode,
                playhead: currentTimeRef.current,
                selectedClipId,
                clips: project.clips.map((c) => ({
                  id: c.id,
                  name: c.name,
                  type: c.type,
                  startTime: c.startTime,
                  duration: c.duration,
                  lut: c.color.lut,
                  speed: c.speed,
                })),
                captionsSample: project.captions.slice(0, 25).map((w) => w.text),
              },
            }),
          });
          const data = await resp.json();
          if (!resp.ok) throw new Error(data.error || 'Magic edit failed');
          actions = (data.actions ?? []) as MagicAction[];
          summaryText = data.summary || '';
        }

        applyMagicActions(actions);
        setMagicSummary(summaryText || (lang === 'tr' ? 'Kurgu uygulandı.' : 'Edits applied.'));
      } catch (err: unknown) {
        if (settings.magicEngineMode === 'hybrid') {
          const fallback = parseLocalMagicPrompt(prompt, lang, currentTimeRef.current);
          if (fallback.actions.length > 0) {
            applyMagicActions(fallback.actions);
            setMagicSummary(fallback.summary);
            return;
          }
        }
        setMagicError(err instanceof Error ? err.message : 'Magic error');
      } finally {
        setIsMagicApplying(false);
      }
    },
    [
      applyMagicActions,
      lang,
      project.aspectRatio,
      project.captions,
      project.clips,
      project.cropFrame.fitMode,
      sceneAnalyses,
      selectedClipId,
      settings.aiProvider,
      settings.magicEngineMode,
      settings.ollamaBaseUrl,
      settings.ollamaModel,
    ]
  );

  const handleRunMagicLocal = useCallback(
    (prompt: string) => {
      setMagicError(null);
      const res = parseLocalMagicPrompt(prompt, lang, currentTimeRef.current);
      if (res.actions.length > 0) {
        applyMagicActions(res.actions);
      }
      setMagicSummary(res.summary);
    },
    [applyMagicActions, lang]
  );

  // Custom Font Uploader (.ttf / .otf / .woff2)
  const handleUploadCustomFont = useCallback(
    async (file: File) => {
      try {
        const fontName = file.name.replace(/\.(ttf|otf|woff2?)$/i, '').replace(/[_-]+/g, ' ');
        const buf = await file.arrayBuffer();
        const face = new FontFace(fontName, buf);
        await face.load();
        document.fonts.add(face);
        commitProject((prev) => ({
          ...prev,
          customFonts: prev.customFonts.includes(fontName)
            ? prev.customFonts
            : [...prev.customFonts, fontName],
          captionStyle: { ...prev.captionStyle, fontFamily: fontName },
        }));
        showToast(lang === 'tr' ? `Özel font yüklendi: ${fontName}` : `Loaded custom font: ${fontName}`);
      } catch {
        showToast(lang === 'tr' ? 'Font dosyası yüklenemedi.' : 'Failed to load font file.');
      }
    },
    [commitProject, lang, showToast]
  );

  // Export Range Helper
  const getExportRange = useCallback(
    (useInOut: boolean) => {
      if (!useInOut) return { startSec: 0, endSec: totalDuration };
      const s = projectRef.current.inOut.inPoint ?? 0;
      const e = projectRef.current.inOut.outPoint ?? totalDuration;
      return e > s + 0.1 ? { startSec: s, endSec: e } : { startSec: 0, endSec: totalDuration };
    },
    [totalDuration]
  );

  // Real Video Export: WebCodecs H.264/AAC MP4 (Default, Full 9:16 Vertical 1080×1920) OR Canvas MediaRecorder WebM
  const handleExportVideo = useCallback(
    async (format: ExportFormat, resolution: ExportResolution, useInOut: boolean) => {
      setIsPlaying(false);
      setIsRendering(true);
      setRenderProgress(0.02);
      setRenderStage(lang === 'tr' ? 'Dışa aktarım başlatılıyor...' : 'Starting export...');

      const { startSec, endSec } = getExportRange(useInOut);
      const safeName = project.name.replace(/\s+/g, '_');

      try {
        if (format === 'mp4' && capabilities.hasWebCodecs) {
          const mp4Blob = await exportVideoWithWebCodecsMp4({
            project: projectRef.current,
            assets: assetsMap,
            mediaElements: mediaElementsRef.current,
            startSec,
            endSec,
            resolution,
            onProgress: (pct, stage) => {
              setRenderProgress(pct);
              setRenderStage(stage);
            },
          });
          await saveBlobToDisk(mp4Blob, `${safeName}_${project.aspectRatio.replace(':', 'x')}_${resolution}.mp4`, 'video/mp4');
          showToast(
            lang === 'tr'
              ? `MP4 video (${resolution}) başarıyla kaydedildi.`
              : `MP4 video (${resolution}) exported successfully.`
          );
          return;
        }

        // Fallback / Explicit WebM Canvas + Web Audio MediaRecorder export
        const canvas = canvasRef.current;
        if (!canvas || typeof MediaRecorder === 'undefined') {
          throw new Error(
            lang === 'tr'
              ? 'Bu tarayıcı video kodlamayı desteklemiyor. FFmpeg komutunu kullanabilirsiniz.'
              : 'Video encoding not available in this browser.'
          );
        }

        const dims = getExportPixelDimensions(project.aspectRatio, resolution, project.cropFrame);
        const exportCanvas = document.createElement('canvas');
        exportCanvas.width = dims.width;
        exportCanvas.height = dims.height;
        const eCtx = exportCanvas.getContext('2d')!;

        setRenderStage(lang === 'tr' ? 'Ses ve bip kanalları hazırlanıyor...' : 'Mixing audio & bleeps...');
        const { left, right, sampleRate } = await mixTimelineAudioToStereoPcm({
          startSec,
          endSec,
          sampleRate: 48000,
          tracks: project.tracks,
          clips: project.clips,
          assets: assetsMap,
          captions: project.captions,
          captionStyle: project.captionStyle,
          targetLufs: project.targetLufs,
        });

        const Ctx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        const actx = new Ctx({ sampleRate });
        const audioBuf = actx.createBuffer(2, left.length, sampleRate);
        audioBuf.copyToChannel(new Float32Array(left), 0);
        audioBuf.copyToChannel(new Float32Array(right), 1);
        const srcNode = actx.createBufferSource();
        srcNode.buffer = audioBuf;
        const destNode = actx.createMediaStreamDestination();
        srcNode.connect(destNode);

        const videoStream = exportCanvas.captureStream(project.fps);
        const combinedStream = new MediaStream([
          ...videoStream.getVideoTracks(),
          ...destNode.stream.getAudioTracks(),
        ]);

        const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9,opus')
          ? 'video/webm;codecs=vp9,opus'
          : 'video/webm';
        const recorder = new MediaRecorder(combinedStream, {
          mimeType,
          videoBitsPerSecond: resolution === '4k' ? 14_000_000 : resolution === '1080p' ? 8_000_000 : 4_500_000,
        });

        const chunks: BlobPart[] = [];
        recorder.ondataavailable = (ev) => {
          if (ev.data.size > 0) chunks.push(ev.data);
        };

        const donePromise = new Promise<Blob>((resolve) => {
          recorder.onstop = () => resolve(new Blob(chunks, { type: mimeType }));
        });

        recorder.start(100);
        srcNode.start();
        setRenderStage(lang === 'tr' ? 'WebM kareleri işleniyor...' : 'Encoding WebM frames...');

        const dur = Math.max(0.5, endSec - startSec);
        const startWall = performance.now();
        await new Promise<void>((resolve) => {
          const step = () => {
            const elapsed = (performance.now() - startWall) / 1000;
            const tPos = Math.min(endSec, startSec + elapsed);
            renderStudioFrame({
              ctx: eCtx,
              width: dims.width,
              height: dims.height,
              currentTime: tPos,
              tracks: projectRef.current.tracks,
              clips: projectRef.current.clips,
              assets: assetsMap,
              mediaElements: mediaElementsRef.current,
              captions: projectRef.current.captions,
              translatedCaptions: projectRef.current.translatedCaptions,
              speakers: projectRef.current.speakers,
              captionStyle: projectRef.current.captionStyle,
              cropFrame: projectRef.current.cropFrame,
              customLuts: customLutsMap,
              matchScorebug: projectRef.current.matchScorebug,
              logoOverlay: projectRef.current.logoOverlay,
              showFaceTrackingOverlay: false,
              showSafeMargins: false,
            });
            setRenderProgress(Math.min(0.98, elapsed / dur));
            if (elapsed >= dur) {
              resolve();
              return;
            }
            requestAnimationFrame(step);
          };
          requestAnimationFrame(step);
        });

        recorder.stop();
        srcNode.stop();
        await actx.close();

        const webmBlob = await donePromise;
        setRenderProgress(1);
        await saveBlobToDisk(webmBlob, `${safeName}_${project.aspectRatio.replace(':', 'x')}_${resolution}.webm`, 'video/webm');
        showToast(lang === 'tr' ? 'WebM video kaydedildi.' : 'WebM video exported.');
      } catch (err: unknown) {
        showToast(
          err instanceof Error
            ? err.message
            : lang === 'tr'
              ? 'Dışa aktarım sırasında hata oluştu.'
              : 'Video export failed.'
        );
      } finally {
        setIsRendering(false);
        setRenderProgress(0);
        setRenderStage('');
      }
    },
    [
      assetsMap,
      capabilities.hasWebCodecs,
      customLutsMap,
      getExportRange,
      lang,
      project.aspectRatio,
      project.captions,
      project.captionStyle,
      project.clips,
      project.cropFrame,
      project.fps,
      project.name,
      project.targetLufs,
      project.tracks,
      showToast,
    ]
  );

  // Audio-Only Stereo WAV Export (includes LUFS leveling + Harfiyen Bleeps)
  const handleExportAudioWav = useCallback(
    async (useInOut: boolean) => {
      setIsRendering(true);
      setRenderProgress(0.35);
      setRenderStage(lang === 'tr' ? 'Stereo WAV miksleniyor...' : 'Mixing stereo WAV...');
      try {
        const { startSec, endSec } = getExportRange(useInOut);
        const { left, right, sampleRate } = await mixTimelineAudioToStereoPcm({
          startSec,
          endSec,
          sampleRate: 48000,
          tracks: project.tracks,
          clips: project.clips,
          assets: assetsMap,
          captions: project.captions,
          captionStyle: project.captionStyle,
          targetLufs: project.targetLufs,
        });
        setRenderProgress(0.85);
        const wavBlob = encodeStereoPcmToWavBlob(left, right, sampleRate);
        await saveBlobToDisk(
          wavBlob,
          `${project.name.replace(/\s+/g, '_')}_audio.wav`,
          'audio/wav'
        );
        showToast(lang === 'tr' ? 'Stereo WAV ses dışa aktarıldı.' : 'Stereo WAV audio exported.');
      } catch {
        showToast(lang === 'tr' ? 'WAV dışa aktarılamadı.' : 'WAV export failed.');
      } finally {
        setIsRendering(false);
        setRenderProgress(0);
        setRenderStage('');
      }
    },
    [
      assetsMap,
      getExportRange,
      lang,
      project.captions,
      project.captionStyle,
      project.clips,
      project.name,
      project.targetLufs,
      project.tracks,
      showToast,
    ]
  );

  // Full-Resolution PNG Frame Grab at Playhead
  const handleExportFramePng = useCallback(async () => {
    const dims = getExportPixelDimensions(project.aspectRatio, '1080p', project.cropFrame);
    const off = document.createElement('canvas');
    off.width = dims.width;
    off.height = dims.height;
    const ctx = off.getContext('2d');
    if (!ctx) return;
    renderStudioFrame({
      ctx,
      width: dims.width,
      height: dims.height,
      currentTime: currentTimeRef.current,
      tracks: project.tracks,
      clips: project.clips,
      assets: assetsMap,
      mediaElements: mediaElementsRef.current,
      captions: project.captions,
      translatedCaptions: project.translatedCaptions,
      speakers: project.speakers,
      captionStyle: project.captionStyle,
      cropFrame: project.cropFrame,
      customLuts: customLutsMap,
      matchScorebug: project.matchScorebug,
      logoOverlay: project.logoOverlay,
      showFaceTrackingOverlay: false,
      showSafeMargins: false,
    });
    const blob = await new Promise<Blob | null>((resolve) => off.toBlob(resolve, 'image/png'));
    if (blob) {
      await saveBlobToDisk(
        blob,
        `${project.name.replace(/\s+/g, '_')}_frame_${currentTimeRef.current.toFixed(2)}s.png`,
        'image/png'
      );
      showToast(lang === 'tr' ? 'Kare PNG olarak indirildi.' : 'Frame grabbed as PNG.');
    }
  }, [
    assetsMap,
    customLutsMap,
    lang,
    project.aspectRatio,
    project.captions,
    project.captionStyle,
    project.clips,
    project.cropFrame,
    project.name,
    project.tracks,
    showToast,
  ]);

  // Save Project Locally (IndexedDB + Tauri Native Rust FS)
  const handleSaveProjectLocal = useCallback(async () => {
    try {
      await saveLocalProject(projectRef.current);
      const list = await listLocalProjects();
      setSavedProjects(list.map((r) => normalizeLoadedProject(r, lang)));
      showToast(
        lang === 'tr'
          ? 'Proje yerel depolamaya kaydedildi.'
          : 'Project saved to local storage.'
      );
    } catch {
      showToast(lang === 'tr' ? 'Kaydetme başarısız oldu.' : 'Save failed.');
    }
  }, [lang, showToast]);

  // Dynamic Pro NLE Keyboard Shortcuts (reads directly from Settings -> Shortcuts!)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')
      ) {
        return;
      }

      // Built-in Undo / Redo & J/K/L Shuttle
      const mod = e.metaKey || e.ctrlKey;
      const lower = e.key.toLowerCase();
      if (mod && lower === 'z' && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
        return;
      }
      if ((mod && lower === 'z' && e.shiftKey) || (mod && lower === 'y')) {
        e.preventDefault();
        handleRedo();
        return;
      }
      if (!mod && !e.shiftKey && !e.altKey) {
        if (lower === 'j') {
          setPlaybackRate(-2);
          setIsPlaying(true);
          return;
        }
        if (lower === 'k') {
          setIsPlaying(false);
          setPlaybackRate(1);
          return;
        }
        if (lower === 'l') {
          setPlaybackRate((r) => (r >= 2 ? 4 : r >= 1 ? 2 : 1));
          setIsPlaying(true);
          return;
        }
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          handleSeek(currentTimeRef.current - 1 / projectRef.current.fps);
          return;
        }
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          handleSeek(currentTimeRef.current + 1 / projectRef.current.fps);
          return;
        }
        if (e.key === 'Delete' || e.key === 'Backspace') {
          e.preventDefault();
          handleDeleteSelectedClip(false);
          return;
        }
      }
      if (!mod && !e.altKey && (e.key === '[' || e.key === ']' || e.key === '{' || e.key === '}')) {
        if (projectRef.current.captions.length > 0) {
          e.preventDefault();
          const step = e.shiftKey ? 0.5 : 0.1;
          handleShiftCaptions(e.key === '[' || e.key === '{' ? -step : step);
          return;
        }
      }

      // Match against customizable Shortcuts map
      const combo = formatKeyEventCombo(e).toLowerCase();
      const map = settingsRef.current.shortcuts;
      const matched = (Object.keys(map) as ShortcutAction[]).find(
        (action) => map[action].toLowerCase() === combo
      );
      if (!matched) return;

      e.preventDefault();
      switch (matched) {
        case 'playPause':
          togglePlayback();
          break;
        case 'selectTool':
          setToolMode('select');
          break;
        case 'bladeTool':
          setToolMode('blade');
          break;
        case 'split':
          handleSplitAtPlayhead();
          break;
        case 'rippleDelete':
          handleDeleteSelectedClip(true);
          break;
        case 'marker':
          handleAddMarkerAtPlayhead();
          break;
        case 'markIn':
          handleSetInPoint();
          break;
        case 'markOut':
          handleSetOutPoint();
          break;
        case 'cropToggle':
          setCropOverlayOpen((v) => !v);
          break;
        case 'compareGrade':
          setSplitCompare((v) => !v);
          break;
        case 'freezeFrame':
          handleToggleFreezeFrame();
          break;
        case 'duplicateClip':
          handleDuplicateSelectedClip();
          break;
        case 'magicPanel':
          setMagicOpen((v) => !v);
          break;
        case 'saveProject':
          void handleSaveProjectLocal();
          break;
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    handleAddMarkerAtPlayhead,
    handleDeleteSelectedClip,
    handleDuplicateSelectedClip,
    handleRedo,
    handleSaveProjectLocal,
    handleSeek,
    handleSetInPoint,
    handleSetOutPoint,
    handleShiftCaptions,
    handleSplitAtPlayhead,
    handleToggleFreezeFrame,
    handleUndo,
    togglePlayback,
  ]);

  const stageAspectStyle = useMemo<React.CSSProperties>(() => {
    const res = getCanvasResolution(project.aspectRatio, project.cropFrame, 'full');
    const ratio = res.width / Math.max(1, res.height);
    if (stageViewport.width > 40 && stageViewport.height > 40) {
      const availW = Math.max(160, stageViewport.width - 32);
      const availH = Math.max(120, stageViewport.height - 32);
      let boxW = availW;
      let boxH = boxW / ratio;
      if (boxH > availH) {
        boxH = availH;
        boxW = boxH * ratio;
      }
      return {
        width: `${Math.floor(boxW)}px`,
        height: `${Math.floor(boxH)}px`,
      };
    }
    return {
      aspectRatio: `${res.width} / ${res.height}`,
      maxHeight: '100%',
      maxWidth: '100%',
    };
  }, [project.aspectRatio, project.cropFrame, stageViewport.height, stageViewport.width]);

  const activeAsrSpec =
    HARFIYEN_MODEL_SPECS.find((m) => m.id === settings.selectedModel) ?? HARFIYEN_MODEL_SPECS[1];
  const hasWorkspaceContent =
    project.clips.length > 0 ||
    assets.length > 0 ||
    project.captions.length > 0 ||
    project.translatedCaptions.length > 0;
  const resolvedTranscriptionTarget = resolveTranscriptionTarget();

  return (
    <div className="h-screen w-screen bg-[#09090B] text-[#F4F4F5] flex flex-col overflow-hidden">
      {/* Hidden Global File Inputs */}
      <input
        ref={headerFileInputRef}
        type="file"
        multiple
        accept="video/*,audio/*,image/*"
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) {
            void handleImportFiles(e.target.files);
            e.target.value = '';
          }
        }}
      />
      <input
        ref={harfiyenImportRef}
        type="file"
        accept=".harfiyen,.json"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) {
            void handleImportHarfiyenFile(f);
            e.target.value = '';
          }
        }}
      />
      <input
        ref={srtStageInputRef}
        type="file"
        accept=".srt,.vtt,text/plain"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) {
            void handleImportSrtVtt(f);
            e.target.value = '';
          }
        }}
      />

      {/* Harfiyen-Faithful 3-Zone Studio Header */}
      <header className="h-12 px-3.5 bg-[#111114] border-b border-[#242429] flex items-center justify-between gap-3 shrink-0 select-none">
        {/* Zone 1 (Left): Brand Mark + Dosya Aç + Projeler Dropdown */}
        <div className="flex items-center gap-2 shrink-0">
          <div className="flex items-center gap-2 shrink-0">
            <div className="w-6 h-6 rounded bg-[#1A1A20] border border-[#2E2E38] flex items-center justify-center">
              <span className="w-2.5 h-2.5 rounded-[2px] bg-[#E5A93C]" />
            </div>
            <span className="text-[13px] font-semibold tracking-tight text-[#F4F4F5] whitespace-nowrap">
              Editroom <span className="text-[#71717A] font-normal">×</span> Harfiyen
            </span>
          </div>

          <button
            type="button"
            onClick={() => headerFileInputRef.current?.click()}
            className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium bg-[#18181C] hover:bg-[#22222A] text-[#F4F4F5] border border-[#2A2A32] rounded-md transition-colors whitespace-nowrap"
          >
            <FolderOpen className="w-3.5 h-3.5 text-[#E5A93C]" />
            {lang === 'tr' ? 'Dosya aç' : 'Open file'}
          </button>

          {/* Projeler Dropdown (New, Close/Clear, Save, .harfiyen, Delete Saved, Theme, Lang) */}
          <div ref={projectsMenuRef} className="relative">
            <button
              type="button"
              onClick={() => setProjectsMenuOpen((v) => !v)}
              className={`flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border rounded-md transition-colors whitespace-nowrap ${
                projectsMenuOpen
                  ? 'bg-[#22222C] border-[#60A5FA] text-white'
                  : 'bg-[#18181C] hover:bg-[#22222A] border-[#2A2A32] text-[#E4E4E7]'
              }`}
            >
              <span>{lang === 'tr' ? 'Projeler' : 'Projects'}</span>
              <ChevronDown className="w-3 h-3 text-[#8E8E98]" />
            </button>

            {projectsMenuOpen && (
              <div className="absolute left-0 top-full mt-1.5 w-72 bg-[#16161B] border border-[#2D2D36] rounded-lg shadow-2xl p-2 z-50 space-y-1">
                <button
                  type="button"
                  onClick={() => {
                    setProjectsMenuOpen(false);
                    handleCloseAndClearProject(
                      lang === 'tr' ? 'Yeni boş proje oluşturuldu.' : 'Created new empty project.'
                    );
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 text-xs text-[#E4E4E7] hover:bg-[#22222C] rounded transition-colors"
                >
                  <FilePlus2 className="w-3.5 h-3.5 text-[#2FB37E]" />
                  {lang === 'tr' ? 'Yeni Boş Proje' : 'New Empty Project'}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setProjectsMenuOpen(false);
                    handleCloseAndClearProject();
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 text-xs text-[#FCA5A5] hover:bg-[#2B181B] rounded transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5 text-[#E5484D]" />
                  {lang === 'tr' ? 'Projeyi Kapat / Temizle' : 'Close & Clear Project'}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setProjectsMenuOpen(false);
                    void handleSaveProjectLocal();
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 text-xs text-[#E4E4E7] hover:bg-[#22222C] rounded transition-colors"
                >
                  <Save className="w-3.5 h-3.5 text-[#60A5FA]" />
                  {lang === 'tr' ? 'Projeyi Kaydet (Ctrl+S)' : 'Save Project (Ctrl+S)'}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setProjectsMenuOpen(false);
                    void handleMountFolder();
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 text-xs text-[#E4E4E7] hover:bg-[#22222C] rounded transition-colors"
                >
                  <FolderPlus className="w-3.5 h-3.5 text-[#E5A93C]" />
                  {lang === 'tr' ? 'Yerel Klasör Bağla' : 'Mount Local Folder'}
                </button>

                <div className="grid grid-cols-2 gap-1 pt-1 border-t border-[#26262F]">
                  <button
                    type="button"
                    onClick={() => {
                      setProjectsMenuOpen(false);
                      void handleExportHarfiyenFile();
                    }}
                    className="flex items-center justify-center gap-1 py-1.5 px-2 text-[11px] bg-[#111114] hover:bg-[#22222C] border border-[#26262F] text-[#D4D4D8] rounded"
                  >
                    <Download className="w-3 h-3 text-[#2FB37E]" />
                    .harfiyen {lang === 'tr' ? 'Kaydet' : 'Save'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setProjectsMenuOpen(false);
                      harfiyenImportRef.current?.click();
                    }}
                    className="flex items-center justify-center gap-1 py-1.5 px-2 text-[11px] bg-[#111114] hover:bg-[#22222C] border border-[#26262F] text-[#D4D4D8] rounded"
                  >
                    <FileUp className="w-3 h-3 text-[#60A5FA]" />
                    .harfiyen {lang === 'tr' ? 'Aç' : 'Open'}
                  </button>
                </div>

                <div className="pt-1 border-t border-[#26262F] flex items-center justify-between gap-1 px-1">
                  <button
                    type="button"
                    onClick={() => {
                      setProjectsMenuOpen(false);
                      setMagicOpen(true);
                    }}
                    className="flex items-center gap-1 px-2 py-1 text-[11px] text-[#E5A93C] hover:bg-[#22222C] rounded"
                  >
                    <Sparkles className="w-3 h-3" />
                    {t(lang, 'magicBtn')}
                  </button>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() =>
                        handleUpdateSettings({ theme: settings.theme === 'dark' ? 'light' : 'dark' })
                      }
                      title={settings.theme === 'dark' ? t(lang, 'themeLight') : t(lang, 'themeDark')}
                      className="p-1.5 bg-[#111114] hover:bg-[#22222A] text-[#D4D4D8] border border-[#26262F] rounded"
                    >
                      {settings.theme === 'dark' ? (
                        <Sun className="w-3.5 h-3.5 text-[#E5A93C]" />
                      ) : (
                        <Moon className="w-3.5 h-3.5 text-[#60A5FA]" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => setLang((l) => (l === 'tr' ? 'en' : 'tr'))}
                      className="px-2 py-1 text-[11px] font-mono bg-[#111114] hover:bg-[#22222A] text-[#D4D4D8] border border-[#26262F] rounded"
                    >
                      {lang.toUpperCase()}
                    </button>
                  </div>
                </div>

                {/* Saved Local Projects with Direct Open & Delete */}
                {savedProjects.length > 0 && (
                  <div className="pt-1.5 border-t border-[#26262F] space-y-1 max-h-44 overflow-y-auto">
                    <p className="px-2 text-[10px] font-semibold uppercase tracking-wider text-[#8E8E98]">
                      {lang === 'tr' ? 'Kayıtlı Projeler' : 'Saved Projects'}
                    </p>
                    {savedProjects.map((sp) => (
                      <div
                        key={sp.id}
                        className="flex items-center justify-between gap-1 px-2 py-1 rounded hover:bg-[#22222C] group"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            commitProject(() => normalizeLoadedProject(sp, lang));
                            setProjectsMenuOpen(false);
                            showToast(
                              lang === 'tr' ? `Proje açıldı: ${sp.name}` : `Opened: ${sp.name}`
                            );
                          }}
                          className="flex-1 text-left text-xs text-[#D4D4D8] truncate hover:text-white"
                        >
                          {sp.name}
                        </button>
                        <button
                          type="button"
                          onClick={async (e) => {
                            e.stopPropagation();
                            await deleteLocalProject(sp.id);
                            const list = await listLocalProjects();
                            setSavedProjects(list.map((r) => normalizeLoadedProject(r, lang)));
                            if (projectRef.current.id === sp.id) {
                              handleCloseAndClearProject(
                                lang === 'tr' ? 'Kayıtlı proje silindi.' : 'Saved project deleted.'
                              );
                            } else {
                              showToast(
                                lang === 'tr' ? `Silindi: ${sp.name}` : `Deleted: ${sp.name}`
                              );
                            }
                          }}
                          title={lang === 'tr' ? 'Kayıtlı projeyi sil' : 'Delete saved project'}
                          className="p-1 text-[#71717A] hover:text-[#E5484D] rounded"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Zone 2 (Center): Editable Project Title + 1-Click Close/Clear Button */}
        <div className="flex items-center justify-center gap-1.5 min-w-0 flex-1 max-w-md">
          <input
            type="text"
            value={project.name}
            onChange={(e) =>
              commitProject((prev) => ({ ...prev, name: e.target.value }), false)
            }
            className="bg-transparent text-xs font-medium text-center text-[#D4D4D8] hover:text-white focus:text-white focus:bg-[#18181C] px-2.5 py-1 rounded border border-transparent focus:border-[#2E2E38] focus:outline-none min-w-[110px] max-w-[230px] truncate"
          />
          {hasWorkspaceContent && (
            <button
              type="button"
              onClick={() => handleCloseAndClearProject()}
              title={lang === 'tr' ? 'Projeyi kapat ve temizle' : 'Close & clear project'}
              className="flex items-center gap-1 px-2 py-1 text-[11px] font-medium bg-[#18181C] hover:bg-[#2B181B] text-[#A1A1AA] hover:text-[#FCA5A5] border border-[#26262F] rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <X className="w-3 h-3" />
              <span className="hidden md:inline">{lang === 'tr' ? 'Kapat' : 'Close'}</span>
            </button>
          )}
        </div>

        {/* Zone 3 (Right): AI Kurgu + ASR Model (Seda ▾) + GPU/CPU + Ayarlar + Dışa Aktar */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setTrailerOpen(true)}
            className="hidden lg:flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium bg-[#18181C] hover:bg-[#22222A] text-[#F4F4F5] border border-[#2A2A32] rounded-md transition-colors whitespace-nowrap"
          >
            <Clapperboard className="w-3.5 h-3.5 text-[#E5A93C]" />
            {t(lang, 'directorBtn')}
          </button>

          {/* Harfiyen Live ASR Model Switcher ("Seda ▾") */}
          <div ref={modelMenuRef} className="relative">
            <button
              type="button"
              onClick={() => setModelMenuOpen((v) => !v)}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border rounded-md transition-colors whitespace-nowrap ${
                modelMenuOpen
                  ? 'bg-[#22222C] border-[#E5A93C] text-white'
                  : 'bg-[#18181C] hover:bg-[#22222A] border-[#2A2A32] text-[#E4E4E7]'
              }`}
            >
              <AudioWaveform className="w-3.5 h-3.5 text-[#E5A93C]" />
              <span>{activeAsrSpec.name}</span>
              <ChevronDown className="w-3 h-3 text-[#8E8E98]" />
            </button>

            {modelMenuOpen && (
              <div className="absolute right-0 top-full mt-1.5 w-64 bg-[#16161B] border border-[#2D2D36] rounded-lg shadow-2xl p-2 z-50 space-y-1">
                <p className="px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[#8E8E98]">
                  {lang === 'tr' ? 'YAZIYA DÖKME MODELİ' : 'TRANSCRIPTION MODEL'}
                </p>
                {HARFIYEN_MODEL_SPECS.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      handleUpdateSettings({ selectedModel: m.id as LocalModelId });
                      setModelMenuOpen(false);
                      showToast(
                        lang === 'tr'
                          ? `Model seçildi: ${m.name}`
                          : `Selected model: ${m.name}`
                      );
                    }}
                    className={`w-full text-left px-2.5 py-1.5 rounded-md flex items-center justify-between gap-2 transition-colors ${
                      settings.selectedModel === m.id
                        ? 'bg-[#22222C] text-white'
                        : 'hover:bg-[#1E1E26] text-[#D4D4D8]'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-medium truncate">{m.name}</p>
                      <p className="text-[10px] text-[#8E8E98] truncate">{m.sizeLabel}</p>
                    </div>
                    {settings.selectedModel === m.id && (
                      <Check className="w-3.5 h-3.5 text-[#E5A93C] shrink-0" />
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Harfiyen Hardware Compute Device Dropdown ("Ekran kartı ▾") */}
          <div ref={computeMenuRef} className="relative">
            <button
              type="button"
              onClick={() => setComputeMenuOpen((v) => !v)}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border rounded-md transition-colors whitespace-nowrap ${
                computeMenuOpen
                  ? 'bg-[#22222C] border-[#60A5FA] text-white'
                  : 'bg-[#18181C] hover:bg-[#22222A] border-[#2A2A32] text-[#E4E4E7]'
              }`}
            >
              <Cpu
                className={`w-3.5 h-3.5 ${
                  settings.computeDevice === 'wasm' ? 'text-[#2FB37E]' : 'text-[#60A5FA]'
                }`}
              />
              <span className="hidden sm:inline">
                {settings.computeDevice === 'wasm'
                  ? lang === 'tr'
                    ? 'İşlemci'
                    : 'CPU'
                  : settings.computeDevice === 'webgpu' || gpuAvailable
                    ? lang === 'tr'
                      ? 'Ekran kartı'
                      : 'GPU'
                    : lang === 'tr'
                      ? 'Otomatik'
                      : 'Auto'}
              </span>
              <ChevronDown className="w-3 h-3 text-[#8E8E98]" />
            </button>

            {computeMenuOpen && (
              <div className="absolute right-0 top-full mt-1.5 w-72 bg-[#16161B] border border-[#2D2D36] rounded-lg shadow-2xl p-2 z-50">
                <p className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-[#8E8E98]">
                  {lang === 'tr' ? 'MODEL NEREDE ÇALIŞSIN' : 'COMPUTE DEVICE'}
                </p>

                <div className="space-y-1 mt-1">
                  <button
                    type="button"
                    onClick={() => handleChangeComputeDevice('auto')}
                    className={`w-full text-left px-2.5 py-2 rounded-md flex items-start gap-2.5 transition-colors ${
                      settings.computeDevice === 'auto'
                        ? 'bg-[#22222C] text-white'
                        : 'hover:bg-[#1E1E26] text-[#D4D4D8]'
                    }`}
                  >
                    <span className="w-3.5 h-4 flex items-center justify-center shrink-0 mt-0.5">
                      {settings.computeDevice === 'auto' && (
                        <Check className="w-3.5 h-3.5 text-[#E5A93C]" />
                      )}
                    </span>
                    <div className="min-w-0">
                      <p className="text-xs font-medium flex items-center gap-1.5">
                        <RefreshCw className="w-3 h-3 text-[#D4D4D8]" />
                        {lang === 'tr' ? 'Otomatik' : 'Automatic'}
                      </p>
                      <p className="text-[11px] text-[#8E8E98] leading-snug mt-0.5">
                        {lang === 'tr'
                          ? 'Ekran kartı varsa onu kullanır, sorun çıkarsa işlemciye geçer.'
                          : 'Uses GPU when available, falls back to CPU if needed.'}
                      </p>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleChangeComputeDevice('webgpu')}
                    className={`w-full text-left px-2.5 py-2 rounded-md flex items-start gap-2.5 transition-colors ${
                      settings.computeDevice === 'webgpu'
                        ? 'bg-[#22222C] text-white'
                        : 'hover:bg-[#1E1E26] text-[#D4D4D8]'
                    }`}
                  >
                    <span className="w-3.5 h-4 flex items-center justify-center shrink-0 mt-0.5">
                      {settings.computeDevice === 'webgpu' && (
                        <Check className="w-3.5 h-3.5 text-[#60A5FA]" />
                      )}
                    </span>
                    <div className="min-w-0">
                      <p className="text-xs font-medium flex items-center gap-1.5">
                        <Cpu className="w-3 h-3 text-[#60A5FA]" />
                        {lang === 'tr' ? 'Ekran kartı (WebGPU)' : 'GPU (WebGPU)'}
                      </p>
                      <p className="text-[11px] text-[#8E8E98] leading-snug mt-0.5">
                        {lang === 'tr'
                          ? gpuAvailable
                            ? 'En hızlısı.'
                            : 'Bu tarayıcıda WebGPU algılanmadı (WASM yedeği kullanılır).'
                          : gpuAvailable
                            ? 'Fastest hardware acceleration.'
                            : 'WebGPU not detected in this browser.'}
                      </p>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleChangeComputeDevice('wasm')}
                    className={`w-full text-left px-2.5 py-2 rounded-md flex items-start gap-2.5 transition-colors ${
                      settings.computeDevice === 'wasm'
                        ? 'bg-[#22222C] text-white'
                        : 'hover:bg-[#1E1E26] text-[#D4D4D8]'
                    }`}
                  >
                    <span className="w-3.5 h-4 flex items-center justify-center shrink-0 mt-0.5">
                      {settings.computeDevice === 'wasm' && (
                        <Check className="w-3.5 h-3.5 text-[#2FB37E]" />
                      )}
                    </span>
                    <div className="min-w-0">
                      <p className="text-xs font-medium flex items-center gap-1.5">
                        <Cpu className="w-3 h-3 text-[#2FB37E]" />
                        {lang === 'tr' ? 'İşlemci (WASM)' : 'CPU (WASM)'}
                      </p>
                      <p className="text-[11px] text-[#8E8E98] leading-snug mt-0.5">
                        {lang === 'tr'
                          ? 'Daha yavaş, ama her cihazda çalışır.'
                          : 'Slower, but compatible with every device.'}
                      </p>
                    </div>
                  </button>
                </div>

                <div className="mt-2 pt-2 border-t border-[#26262F] px-2 flex items-center justify-between text-[11px] text-[#8E8E98]">
                  <span className="truncate font-mono">
                    {lang === 'tr' ? 'Şu an:' : 'Active:'}{' '}
                    <span className="text-[#D4D4D8]">
                      {settings.computeDevice === 'wasm' ? 'WASM (CPU)' : gpuAdapterLabel}
                    </span>
                  </span>
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => {
              setSettingsInitialTab('models');
              setSettingsOpen(true);
            }}
            title={t(lang, 'settingsBtn')}
            className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium bg-[#18181C] hover:bg-[#22222A] text-[#D4D4D8] hover:text-white border border-[#242429] rounded-md transition-colors whitespace-nowrap"
          >
            <Settings className="w-3.5 h-3.5 text-[#8E8E98]" />
            <span className="hidden xl:inline">{t(lang, 'settingsBtn')}</span>
          </button>

          <button
            type="button"
            onClick={() => setExportOpen(true)}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-[#F4F4F5] hover:bg-white text-[#09090B] rounded-md transition-colors whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            {t(lang, 'exportBtn')}
          </button>
        </div>
      </header>

      {/* Main 3-Pane Studio Workspace */}
      <main className="flex-1 min-h-0 flex overflow-hidden">
        {/* Left: Pure Harfiyen Transcript Panel (Simultaneous Original + Translation + Text-Based Editing + Align) */}
        <MediaHarfiyenPanel
          lang={lang}
          hasMedia={assets.length > 0 || project.clips.length > 0}
          captions={project.captions}
          translatedCaptions={project.translatedCaptions}
          speakers={project.speakers ?? []}
          currentTime={currentTime}
          selectedModel={settings.selectedModel}
          accuracyMode={settings.accuracyMode}
          transcriptionLang={settings.transcriptionLang}
          targetTranslationLang={settings.targetTranslationLang}
          onChangeTranscriptionLang={(code: TranscriptionLangCode) =>
            handleUpdateSettings({ transcriptionLang: code })
          }
          transcriptionTargetLabel={resolvedTranscriptionTarget.label}
          transcriptionTargetDuration={resolvedTranscriptionTarget.duration}
          hasInOutRange={
            project.inOut.inPoint != null &&
            project.inOut.outPoint != null &&
            project.inOut.outPoint > project.inOut.inPoint + 0.25
          }
          isTranscribing={isTranscribing}
          transcribeProgress={transcribeProgress}
          transcribeStage={transcribeStage}
          transcribeError={transcribeError}
          onOpenFilePicker={() => headerFileInputRef.current?.click()}
          onImportSrtVtt={(file) => void handleImportSrtVtt(file)}
          onAlignPastedText={handleAlignPastedText}
          onRunLocalModelTranscribe={() => void handleRunLocalModelTranscribe()}
          onRunGeminiTranscribe={() => void handleRunGeminiTranscribe()}
          onSeek={handleSeek}
          onUpdateWord={(id, patch) =>
            commitProject((prev) => ({
              ...prev,
              captions: prev.captions.map((w) => (w.id === id ? { ...w, ...patch } : w)),
            }))
          }
          onTogglePhraseCut={handleTogglePhraseCut}
          onCyclePhraseSpeaker={handleCyclePhraseSpeaker}
          onDeleteWord={(id) =>
            commitProject((prev) => ({
              ...prev,
              captions: prev.captions.filter((w) => w.id !== id),
            }))
          }
          onUpdateTranslatedWord={(id, patch) =>
            commitProject((prev) => ({
              ...prev,
              translatedCaptions: prev.translatedCaptions.map((w) =>
                w.id === id ? { ...w, ...patch } : w
              ),
            }))
          }
          onAddWord={() => {
            const start = Number(currentTimeRef.current.toFixed(2));
            const newWord: CaptionWord = {
              id: `w_man_${Date.now()}`,
              text: lang === 'tr' ? 'Kelime' : 'Word',
              startTime: start,
              endTime: Number((start + 0.6).toFixed(2)),
              censored: false,
            };
            commitProject((prev) => ({
              ...prev,
              captions: [...prev.captions, newWord].sort((a, b) => a.startTime - b.startTime),
            }));
          }}
          onOpenTextTools={() => setInspectorTab('text')}
        />

        {/* Center: Live Canvas Video Stage + Empty Harfiyen Dropzone + Precision Transport */}
        <section className="flex-1 min-w-0 bg-[#09090B] flex flex-col overflow-hidden">
          <div
            ref={stageWrapperRef}
            onDragOver={(e) => {
              e.preventDefault();
              setIsStageDragging(true);
            }}
            onDragLeave={() => setIsStageDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsStageDragging(false);
              const files = Array.from(e.dataTransfer.files);
              if (files.length === 0) return;
              const srtFile = files.find((f) => /\.(srt|vtt)$/i.test(f.name));
              const harfFile = files.find((f) => /\.(harfiyen|json)$/i.test(f.name));
              const mediaFiles = files.filter((f) => !/\.(srt|vtt|harfiyen|json)$/i.test(f.name));
              if (harfFile) void handleImportHarfiyenFile(harfFile);
              if (srtFile) void handleImportSrtVtt(srtFile);
              if (mediaFiles.length > 0) void handleImportFiles(mediaFiles);
            }}
            className={`flex-1 min-h-0 p-4 flex items-center justify-center overflow-hidden relative transition-colors ${
              isStageDragging ? 'bg-[#101827]' : ''
            }`}
          >
            <div
              ref={stageBoxRef}
              style={stageAspectStyle}
              className="studio-video-stage bg-[#050507] border border-[#242429] rounded overflow-hidden flex items-center justify-center relative select-none shrink-0"
            >
              <canvas ref={canvasRef} className="w-full h-full object-contain block" />

              {/* Clean Harfiyen Empty Stage Dropzone (Zero Mock Data) */}
              {project.clips.length === 0 && project.captions.length === 0 && !bgModeIsAnimated && (
                <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center bg-[#09090B]/92 z-10">
                  <div className="max-w-sm space-y-3">
                    <div className="w-11 h-11 mx-auto rounded-lg bg-[#16161C] border border-[#2B2B36] flex items-center justify-center">
                      <Upload className="w-5 h-5 text-[#E5A93C]" />
                    </div>
                    <div className="space-y-1">
                      <p className="text-sm font-semibold text-[#F4F4F5]">
                        {lang === 'tr'
                          ? 'Video veya ses dosyasını buraya sürükleyin'
                          : 'Drop a video or audio file here'}
                      </p>
                      <p className="text-xs text-[#8E8E98]">
                        {lang === 'tr'
                          ? 'MP4, MOV, WebM, MP3, WAV veya mevcut SRT/VTT altyazı açabilirsiniz.'
                          : 'Supports MP4, MOV, WebM, MP3, WAV, or existing SRT/VTT subtitles.'}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => headerFileInputRef.current?.click()}
                        className="harfiyen-primary-btn px-3.5 py-2 text-xs font-semibold bg-[#2563EB] hover:bg-[#3B82F6] text-white rounded-md transition-colors"
                      >
                        {lang === 'tr' ? 'Dosya seç' : 'Choose file'}
                      </button>
                      <button
                        type="button"
                        onClick={() => srtStageInputRef.current?.click()}
                        className="px-3 py-2 text-xs font-medium bg-[#18181E] hover:bg-[#22222C] border border-[#2C2C38] text-[#D4D4D8] rounded-md transition-colors"
                      >
                        {lang === 'tr' ? 'SRT / VTT aç' : 'Open SRT / VTT'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setInspectorTab('voiceover')}
                        className="px-3 py-2 text-xs font-medium bg-[#18181E] hover:bg-[#22222C] border border-[#2C2C38] text-[#D4D4D8] rounded-md transition-colors"
                      >
                        {lang === 'tr' ? 'Seslendirme' : 'Voiceover'}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Interactive Before / After Split-Compare Draggable Handle */}
              {splitCompare && (
                <div
                  onMouseDown={(e) => {
                    e.stopPropagation();
                    setOverlayDrag({ kind: 'split' });
                  }}
                  style={{ left: `${splitCompareX * 100}%` }}
                  className="absolute top-0 bottom-0 -translate-x-1/2 w-5 cursor-ew-resize z-20 flex items-center justify-center"
                >
                  <div className="w-6 h-6 rounded-full bg-[#111114] border border-[#E5A93C] text-[#E5A93C] flex items-center justify-center shadow-lg">
                    <Columns2 className="w-3 h-3" />
                  </div>
                </div>
              )}

              {/* Interactive Harfiyen / Editroom Vertical & Free Crop Reframe Overlay */}
              {cropOverlayOpen && (
                <div className="absolute inset-0 z-20 pointer-events-none">
                  <div
                    onMouseDown={(e) => {
                      e.stopPropagation();
                      setOverlayDrag({
                        kind: 'crop-pan',
                        startX: e.clientX,
                        startY: e.clientY,
                        initFocalX: project.cropFrame.focalX,
                        initFocalY: project.cropFrame.focalY,
                      });
                    }}
                    className="pointer-events-auto absolute inset-2 border-2 border-[#E5A93C] cursor-move"
                  >
                    <div className="absolute inset-x-0 top-1/3 border-t border-[#E5A93C]/35" />
                    <div className="absolute inset-x-0 top-2/3 border-t border-[#E5A93C]/35" />
                    <div className="absolute inset-y-0 left-1/3 border-l border-[#E5A93C]/35" />
                    <div className="absolute inset-y-0 left-2/3 border-l border-[#E5A93C]/35" />

                    <div
                      onMouseDown={(e) => {
                        e.stopPropagation();
                        setOverlayDrag({
                          kind: 'crop-scale',
                          startX: e.clientX,
                          startY: e.clientY,
                          initZoom: project.cropFrame.zoom,
                          initFreeW: project.cropFrame.freeWidthRatio,
                          initFreeH: project.cropFrame.freeHeightRatio,
                        });
                      }}
                      title={lang === 'tr' ? 'Yakınlaştırmak / boyutlandırmak için sürükleyin' : 'Drag to zoom / resize'}
                      className="absolute -bottom-1.5 -right-1.5 w-4 h-4 bg-[#E5A93C] border border-[#09090B] rounded-xs cursor-nwse-resize"
                    />
                  </div>

                  <div className="pointer-events-auto absolute top-3 right-3 flex flex-wrap items-center gap-1 bg-[#111114]/92 border border-[#2E2E38] rounded px-2 py-1 text-[10px]">
                    {(['9:16', '4:5', '1:1', '16:9'] as AspectRatio[]).map((ar) => (
                      <button
                        key={ar}
                        type="button"
                        onClick={() =>
                          commitProject((prev) => ({
                            ...prev,
                            aspectRatio: ar,
                            cropFrame: {
                              ...prev.cropFrame,
                              fitMode: ar === '9:16' ? 'fill' : prev.cropFrame.fitMode,
                            },
                          }))
                        }
                        className={`px-1.5 py-0.5 font-mono rounded ${
                          project.aspectRatio === ar
                            ? 'bg-[#2A2A34] text-[#E5A93C] font-semibold'
                            : 'text-[#A1A1AA] hover:text-white'
                        }`}
                      >
                        {ar}
                      </button>
                    ))}
                    <span className="text-[#3A3A44]">|</span>
                    {(
                      [
                        { label: lang === 'tr' ? 'Sol' : 'L', x: -0.5 },
                        { label: lang === 'tr' ? 'Ort' : 'C', x: 0 },
                        { label: lang === 'tr' ? 'Sağ' : 'R', x: 0.5 },
                      ]
                    ).map((fp) => (
                      <button
                        key={fp.label}
                        type="button"
                        onClick={() =>
                          commitProject((prev) => ({
                            ...prev,
                            cropFrame: { ...prev.cropFrame, focalX: fp.x },
                          }))
                        }
                        className={`px-1 py-0.5 rounded ${
                          Math.abs(project.cropFrame.focalX - fp.x) < 0.08
                            ? 'bg-[#2A2A34] text-white'
                            : 'text-[#A1A1AA] hover:text-white'
                        }`}
                      >
                        {fp.label}
                      </button>
                    ))}
                    <span className="text-[#3A3A44]">|</span>
                    <button
                      type="button"
                      onClick={() =>
                        commitProject((prev) => ({
                          ...prev,
                          cropFrame: { ...prev.cropFrame, fitMode: 'fill' },
                        }))
                      }
                      className={`px-1.5 py-0.5 rounded ${
                        project.cropFrame.fitMode === 'fill'
                          ? 'bg-[#E5A93C] text-[#09090B] font-semibold'
                          : 'text-[#A1A1AA] hover:text-white'
                      }`}
                    >
                      {t(lang, 'fitModeFill')}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        commitProject((prev) => ({
                          ...prev,
                          cropFrame: { ...prev.cropFrame, fitMode: 'fit' },
                        }))
                      }
                      className={`px-1.5 py-0.5 rounded ${
                        project.cropFrame.fitMode === 'fit'
                          ? 'bg-[#E5A93C] text-[#09090B] font-semibold'
                          : 'text-[#A1A1AA] hover:text-white'
                      }`}
                    >
                      {t(lang, 'fitModeFit')}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        commitProject((prev) => ({
                          ...prev,
                          cropFrame: { ...DEFAULT_CROP_FRAME },
                        }))
                      }
                      className="p-0.5 text-[#A1A1AA] hover:text-white"
                      title="Reset"
                    >
                      <RotateCcw className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setCropOverlayOpen(false)}
                      className="px-1.5 py-0.5 rounded bg-[#27272E] text-white"
                    >
                      OK
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Floating Director Overlay & Scoreboard OCR Control Panel */}
            {directorPanelOpen && (
              <div
                onMouseDown={(e) => e.stopPropagation()}
                className="absolute bottom-3 right-3 w-[320px] bg-[#131318]/95 backdrop-blur-md border border-[#2D2D38] rounded-xl shadow-2xl p-3 z-40 space-y-2.5 text-xs"
              >
                <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-[#24242D]">
                  <div className="flex items-center gap-1.5 font-semibold text-[#F4F4F5]">
                    <Clapperboard className="w-3.5 h-3.5 text-[#38BDF8]" />
                    <span>
                      {lang === 'tr' ? 'Yönetmen & Skorboard OCR' : 'Director & Scoreboard OCR'}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setDirectorPanelOpen(false)}
                    className="p-0.5 text-[#8E8E98] hover:text-white rounded"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>

                {/* Director Overlay Toggle + Scene Cut Detector */}
                <div className="flex items-center justify-between gap-2 bg-[#1A1A22] border border-[#262630] rounded-lg px-2.5 py-2">
                  <div>
                    <p className="text-[11px] font-semibold text-[#F4F4F5]">
                      {lang === 'tr' ? 'Yönetmen Görünümü (HUD)' : 'Director Overlay HUD'}
                    </p>
                    <p className="text-[10px] text-[#8E8E98]">
                      {lang === 'tr'
                        ? 'Sahneler, yüz noktaları & dikey timeline çizgileri'
                        : 'Scenes, face points & vertical timeline lines'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setDirectorOverlayEnabled((v) => !v)}
                    className={`px-2.5 py-1 rounded text-[10px] font-semibold border transition-colors ${
                      directorOverlayEnabled
                        ? 'bg-[#0F273B] border-[#38BDF8] text-[#7DD3FC]'
                        : 'bg-[#121216] border-[#2C2C35] text-[#8E8E98]'
                    }`}
                  >
                    {directorOverlayEnabled ? (lang === 'tr' ? 'AÇIK' : 'ON') : lang === 'tr' ? 'KAPALI' : 'OFF'}
                  </button>
                </div>

                <button
                  type="button"
                  disabled={isScanningScenes}
                  onClick={() => void handleDetectDirectorScenes()}
                  className="w-full py-1.5 px-2.5 rounded-lg bg-[#1A1A22] hover:bg-[#22222C] border border-[#2C2C36] text-[#E4E4E7] text-[11px] font-medium flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50"
                >
                  <Clapperboard className="w-3.5 h-3.5 text-[#A78BFA]" />
                  {isScanningScenes
                    ? `${lang === 'tr' ? 'Sahneler taranıyor' : 'Detecting scenes'} ${sceneScanProgress}%`
                    : lang === 'tr'
                      ? `Sahne Geçişlerini Tespit Et (${directorSceneCuts.filter((c) => c.source !== 'highlight').length})`
                      : `Detect Scene Cuts (${directorSceneCuts.filter((c) => c.source !== 'highlight').length})`}
                </button>

                {/* Match Highlight Analyzer (HarfiyenEngine + Periodic Scoreboard OCR) */}
                <div className="pt-1.5 border-t border-[#24242D] space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <ScanLine className="w-3.5 h-3.5 text-[#F59E0B]" />
                      <span className="text-[11px] font-semibold text-[#F4F4F5]">
                        {lang === 'tr' ? 'Maç Özeti Analizörü (OCR + Harfiyen)' : 'Match Highlight Analyzer (OCR + Harfiyen)'}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setOcrConfig((prev) => ({ ...prev, enabled: !prev.enabled }))
                      }
                      className={`px-2 py-0.5 rounded text-[10px] font-semibold border transition-colors ${
                        ocrConfig.enabled
                          ? 'bg-[#261E0F] border-[#F59E0B] text-[#FCD34D]'
                          : 'bg-[#121216] border-[#2C2C35] text-[#8E8E98]'
                      }`}
                    >
                      {ocrConfig.enabled
                        ? lang === 'tr'
                          ? 'CANLI AÇIK'
                          : 'LIVE ON'
                        : lang === 'tr'
                          ? 'CANLI KAPALI'
                          : 'LIVE OFF'}
                    </button>
                  </div>
                  <p className="text-[10px] text-[#8E8E98] leading-snug">
                    {lang === 'tr'
                      ? 'Gol, penaltı ve kırmızı kart anlarını OCR + Harfiyen ile tespit edip -5sn / +15sn Highlight aralığı oluşturur.'
                      : 'Detects goals, penalties & red cards via OCR + Harfiyen and builds -5s / +15s Highlight ranges.'}
                  </p>

                  {/* Corner ROI Selector */}
                  <div className="grid grid-cols-4 gap-1">
                    {(
                      [
                        { id: 'bottom-left' as ScoreboardCorner, tr: 'Alt Sol', en: 'Bot L' },
                        { id: 'bottom-right' as ScoreboardCorner, tr: 'Alt Sağ', en: 'Bot R' },
                        { id: 'top-left' as ScoreboardCorner, tr: 'Üst Sol', en: 'Top L' },
                        { id: 'top-right' as ScoreboardCorner, tr: 'Üst Sağ', en: 'Top R' },
                      ]
                    ).map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => {
                          lastOcrSigRef.current = null;
                          setOcrConfig((prev) => ({ ...prev, corner: c.id }));
                        }}
                        className={`py-1 text-[10px] rounded border transition-colors ${
                          ocrConfig.corner === c.id
                            ? 'bg-[#261E0F] border-[#F59E0B] text-[#FCD34D] font-semibold'
                            : 'bg-[#18181E] border-[#262630] text-[#8E8E98] hover:text-white'
                        }`}
                      >
                        {lang === 'tr' ? c.tr : c.en}
                      </button>
                    ))}
                  </div>

                  {/* Interval Selector */}
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] text-[#8E8E98]">
                      {lang === 'tr' ? 'Okuma Aralığı:' : 'Scan Interval:'}
                    </span>
                    <div className="flex items-center gap-1">
                      {[2, 3, 5, 10].map((sec) => (
                        <button
                          key={sec}
                          type="button"
                          onClick={() => setOcrConfig((prev) => ({ ...prev, intervalSec: sec }))}
                          className={`px-2 py-0.5 text-[10px] font-mono rounded border ${
                            ocrConfig.intervalSec === sec
                              ? 'bg-[#22222C] border-[#F59E0B] text-[#FCD34D]'
                              : 'bg-[#18181E] border-[#262630] text-[#8E8E98]'
                          }`}
                        >
                          {sec}s
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Full Match Highlight Analyzer CTA */}
                  <button
                    type="button"
                    disabled={ocrScanning}
                    onClick={() => void handleScanFullVideoScoreboardOcr()}
                    className="w-full py-1.5 px-2.5 rounded-lg bg-[#E5A93C] hover:bg-[#F0B84D] text-[#09090B] font-semibold text-[11px] flex items-center justify-center gap-1.5 transition-colors disabled:opacity-60"
                  >
                    <Star className="w-3.5 h-3.5 fill-current" />
                    {ocrScanning
                      ? `${ocrProgress > 0 ? `${ocrProgress}% · ` : ''}${ocrStage || (lang === 'tr' ? 'Analiz ediliyor...' : 'Analyzing...')}`
                      : lang === 'tr'
                        ? 'Maç Özetini Analiz Et (Gol · Penaltı · Kırmızı)'
                        : 'Analyze Match (Goal · Penalty · Red Card)'}
                  </button>

                  {lastOcrReading?.visible && (
                    <div className="px-2 py-1.5 rounded bg-[#181820] border border-[#262632] flex items-center justify-between text-[10px] font-mono">
                      <span className="text-[#A1A1AA]">
                        {lang === 'tr' ? 'Son Skorboard:' : 'Last Scoreboard:'}
                      </span>
                      <span className="text-[#10B981] font-bold">
                        {lastOcrReading.homeTeam || 'H'} {lastOcrReading.homeScore ?? '-'} -{' '}
                        {lastOcrReading.awayScore ?? '-'} {lastOcrReading.awayTeam || 'A'}
                        {lastOcrReading.minute ? ` · ${lastOcrReading.minute}` : ''}
                      </span>
                    </div>
                  )}

                  {ocrError && (
                    <p className="text-[10px] text-[#FCA5A5] bg-[#2A1416] border border-[#5B2026] rounded px-2 py-1">
                      {ocrError}
                    </p>
                  )}

                  {/* Quick Highlight Jump Chips + 1-Click Highlight Reel Builder */}
                  {project.markers.some((m) => m.kind === 'highlight' || Boolean(m.eventType)) && (
                    <div className="space-y-1.5 pt-1">
                      <p className="text-[10px] font-semibold text-[#8E8E98]">
                        {lang === 'tr'
                          ? 'Yakalanan Highlight Aralıkları (-5sn / +15sn):'
                          : 'Captured Highlight Ranges (-5s / +15s):'}
                      </p>
                      <div className="flex flex-wrap gap-1 max-h-24 overflow-y-auto">
                        {project.markers
                          .filter((m) => m.kind === 'highlight' || Boolean(m.eventType))
                          .map((mk) => (
                            <button
                              key={mk.id}
                              type="button"
                              onClick={() => handleSeek(mk.time)}
                              style={{ borderColor: mk.color || '#10B981' }}
                              className="px-1.5 py-0.5 rounded bg-[#181820] border text-[10px] font-mono text-[#E4E4E7] hover:bg-[#24242E] flex items-center gap-1"
                            >
                              <span
                                style={{ backgroundColor: mk.color || '#10B981' }}
                                className="w-1.5 h-1.5 rounded-full shrink-0"
                              />
                              <span>{mk.label}</span>
                              <span className="text-[#8E8E98]">
                                {mk.endTime && mk.endTime > mk.time
                                  ? `(${mk.time.toFixed(0)}s→${mk.endTime.toFixed(0)}s)`
                                  : `(${mk.time.toFixed(1)}s)`}
                              </span>
                            </button>
                          ))}
                      </div>
                      <button
                        type="button"
                        onClick={handleBuildHighlightReelFromMarkers}
                        className="w-full py-1.5 px-2.5 rounded-lg bg-[#13261F] hover:bg-[#19352A] border border-[#10B981]/60 text-[#6EE7B7] font-semibold text-[11px] flex items-center justify-center gap-1.5 transition-colors"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        {lang === 'tr'
                          ? 'Özet Kurgusunu Oluştur (Highlight Reel)'
                          : 'Build Highlight Reel on Timeline'}
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )}

            {toast && (
              <div className="absolute bottom-4 left-1/2 -translate-x-1/2 px-3.5 py-1.5 bg-[#18181E] border border-[#32323D] rounded-md text-xs text-[#F4F4F5] shadow-lg pointer-events-none z-30">
                {toast}
              </div>
            )}
          </div>

          {/* Precision Transport Bar with Editroom CC Toggle & Master Playback Volume */}
          <div className="h-11 px-3.5 border-t border-[#242429] bg-[#111114] flex items-center justify-between gap-2.5 shrink-0 select-none overflow-x-auto no-scrollbar">
            {/* Left: Timecode + FPS + Master Volume */}
            <div className="flex items-center gap-2 shrink-0">
              <span className="font-mono text-xs font-medium tabular-nums text-[#F4F4F5]">
                {formatTimecode(currentTime, project.fps)}
              </span>
              <button
                type="button"
                onClick={() =>
                  commitProject((prev) => ({ ...prev, fps: prev.fps === 30 ? 60 : 30 }))
                }
                className="text-[11px] font-mono tabular-nums text-[#8E8E98] hover:text-white px-1.5 py-0.5 rounded bg-[#18181C] border border-[#242429]"
              >
                {project.fps} fps
              </button>

              {/* Master Playback Volume Slider */}
              <div className="flex items-center gap-1 pl-1">
                <button
                  type="button"
                  onClick={() => handleChangeMasterVolume(masterVolume > 0 ? 0 : 1)}
                  title={lang === 'tr' ? 'Ana ses seviyesi' : 'Master volume'}
                  className="p-1 text-[#A1A1AA] hover:text-white rounded"
                >
                  {masterVolume === 0 ? (
                    <VolumeX className="w-3.5 h-3.5 text-[#E5484D]" />
                  ) : (
                    <Volume2 className="w-3.5 h-3.5" />
                  )}
                </button>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={masterVolume}
                  onChange={(e) => handleChangeMasterVolume(parseFloat(e.target.value))}
                  className="studio-slider w-14 h-1"
                />
              </div>
            </div>

            {/* Center: Transport Playback Controls */}
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => handleSeek(0)}
                className="p-1.5 text-[#A1A1AA] hover:text-white rounded hover:bg-[#1E1E24] transition-colors"
              >
                <SkipBack className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => handleSeek(currentTimeRef.current - 1 / project.fps)}
                className="p-1.5 text-[#A1A1AA] hover:text-white rounded hover:bg-[#1E1E24] transition-colors"
              >
                <StepBack className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={togglePlayback}
                className="mx-1 w-8 h-8 flex items-center justify-center rounded-md bg-[#F4F4F5] hover:bg-white text-[#09090B] transition-colors"
              >
                {isPlaying ? (
                  <Pause className="w-4 h-4 fill-current" />
                ) : (
                  <Play className="w-4 h-4 fill-current ml-0.5" />
                )}
              </button>
              <button
                type="button"
                onClick={() => handleSeek(currentTimeRef.current + 1 / project.fps)}
                className="p-1.5 text-[#A1A1AA] hover:text-white rounded hover:bg-[#1E1E24] transition-colors"
              >
                <StepForward className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => handleSeek(totalDuration)}
                className="p-1.5 text-[#A1A1AA] hover:text-white rounded hover:bg-[#1E1E24] transition-colors"
              >
                <SkipForward className="w-3.5 h-3.5" />
              </button>
              {playbackRate !== 1 && (
                <span className="ml-1 text-[11px] font-mono tabular-nums text-[#E5A93C]">
                  {playbackRate}×
                </span>
              )}
            </div>

            {/* Right: CC Toggle + Aspect Ratios + Crop + Before/After + Safe Margins + PNG Frame Grab */}
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() =>
                  commitProject((prev) => ({
                    ...prev,
                    captionStyle: {
                      ...prev.captionStyle,
                      showCaptions: prev.captionStyle.showCaptions === false ? true : false,
                    },
                  }))
                }
                title={lang === 'tr' ? 'Ekranda altyazıları göster / gizle (CC)' : 'Toggle captions (CC)'}
                className={`flex items-center gap-1 px-1.5 py-1 text-[10px] font-mono font-bold rounded border transition-colors ${
                  project.captionStyle.showCaptions !== false
                    ? 'bg-[#22222A] border-[#60A5FA] text-[#60A5FA]'
                    : 'bg-[#18181C] border-[#242429] text-[#71717A] hover:text-white'
                }`}
              >
                <Subtitles className="w-3 h-3" />
                CC
              </button>

              {/* Director Overlay + Scoreboard OCR Panel Trigger in Transport Bar */}
              <button
                type="button"
                onClick={() => setDirectorPanelOpen((v) => !v)}
                title={
                  lang === 'tr'
                    ? 'Yönetmen Görünümü & Skorboard OCR Ayarları'
                    : 'Director Overlay & Scoreboard OCR Settings'
                }
                className={`flex items-center gap-1 px-1.5 py-1 text-[10px] font-mono font-bold rounded border transition-colors ${
                  directorOverlayEnabled || ocrConfig.enabled || directorPanelOpen
                    ? 'bg-[#0F2133] border-[#38BDF8] text-[#7DD3FC]'
                    : 'bg-[#18181C] border-[#242429] text-[#8E8E98] hover:text-white'
                }`}
              >
                <Clapperboard className="w-3 h-3" />
                {lang === 'tr' ? 'HUD' : 'DIR'}
              </button>

              <div className="flex items-center bg-[#18181C] border border-[#242429] rounded p-0.5">
                {(['16:9', '9:16', '4:5', '1:1', 'free'] as AspectRatio[]).map((ar) => (
                  <button
                    key={ar}
                    type="button"
                    onClick={() => commitProject((prev) => ({ ...prev, aspectRatio: ar }))}
                    className={`px-1.5 py-0.5 text-[10px] font-mono rounded transition-colors ${
                      project.aspectRatio === ar
                        ? 'bg-[#2A2A34] text-white'
                        : 'text-[#8E8E98] hover:text-white'
                    }`}
                  >
                    {ar === 'free' ? (lang === 'tr' ? 'Serbest' : 'Free') : ar}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => setCropOverlayOpen((v) => !v)}
                title={t(lang, 'toggleCropOverlay')}
                className={`p-1.5 rounded border transition-colors ${
                  cropOverlayOpen
                    ? 'bg-[#22222A] border-[#E5A93C] text-[#E5A93C]'
                    : 'bg-[#18181C] border-[#242429] text-[#8E8E98] hover:text-white'
                }`}
              >
                <Crop className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                onClick={() => setSplitCompare((v) => !v)}
                title={`${t(lang, 'beforeAfter')} (\\)`}
                className={`p-1.5 rounded border transition-colors ${
                  splitCompare
                    ? 'bg-[#22222A] border-[#E5A93C] text-[#E5A93C]'
                    : 'bg-[#18181C] border-[#242429] text-[#8E8E98] hover:text-white'
                }`}
              >
                <Columns2 className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                onClick={() => setShowSafeMargins((v) => !v)}
                title={t(lang, 'safeMargins')}
                className={`p-1.5 rounded border transition-colors ${
                  showSafeMargins
                    ? 'bg-[#22222A] border-[#E5A93C] text-[#E5A93C]'
                    : 'bg-[#18181C] border-[#242429] text-[#8E8E98] hover:text-white'
                }`}
              >
                <Frame className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                onClick={handleExportFramePng}
                title={t(lang, 'exportFramePng')}
                className="p-1.5 rounded border bg-[#18181C] border-[#242429] text-[#8E8E98] hover:text-white transition-colors"
              >
                <Camera className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </section>

        {/* Right: Harfiyen & Editroom 5-Tab Inspector (Görünüm | Metin | Seslendirme | Kurgu | Ses) */}
        <InspectorPanel
          lang={lang}
          activeTab={inspectorTab}
          onTabChange={setInspectorTab}
          aspectRatio={project.aspectRatio}
          onChangeAspectRatio={(ar) => {
            commitProject((prev) => {
              const rawSource =
                prev.cropFrame.rawFocalTrack && prev.cropFrame.rawFocalTrack.length > 0
                  ? prev.cropFrame.rawFocalTrack
                  : prev.cropFrame.focalTrack;
              const updatedTrack =
                rawSource.length > 0
                  ? resmoothFocalTrack(
                      rawSource,
                      prev.cropFrame.trackingSmoothing,
                      prev.cropFrame.smoothingParams,
                      ar
                    )
                  : prev.cropFrame.focalTrack;
              return {
                ...prev,
                aspectRatio: ar,
                cropFrame: {
                  ...prev.cropFrame,
                  fitMode:
                    ar === '9:16' || ar === '4:5' || ar === '1:1' ? 'fill' : prev.cropFrame.fitMode,
                  focalTrack: updatedTrack,
                },
              };
            });
          }}
          cropFrame={project.cropFrame}
          cropOverlayOpen={cropOverlayOpen}
          onToggleCropOverlay={() => setCropOverlayOpen((v) => !v)}
          onUpdateCropFrame={(patch: Partial<CropFrame>) =>
            commitProject((prev) => {
              const nextCrop: CropFrame = { ...prev.cropFrame, ...patch };
              const smoothingChanged =
                patch.trackingSmoothing !== undefined || patch.smoothingParams !== undefined;
              if (smoothingChanged) {
                const rawSource =
                  nextCrop.rawFocalTrack && nextCrop.rawFocalTrack.length > 0
                    ? nextCrop.rawFocalTrack
                    : nextCrop.focalTrack;
                if (rawSource.length > 0) {
                  nextCrop.focalTrack = resmoothFocalTrack(
                    rawSource,
                    nextCrop.trackingSmoothing,
                    nextCrop.smoothingParams,
                    prev.aspectRatio
                  );
                }
              }
              return {
                ...prev,
                cropFrame: nextCrop,
              };
            })
          }
          isScanningFaceTrack={isScanningFaceTrack}
          faceTrackProgress={faceTrackProgress}
          faceTrackStage={faceTrackStage}
          onRunFaceTracking={(modeOverride) => void handleRunFaceTracking(modeOverride)}
          onClearFaceTracking={handleClearFaceTracking}
          captionsCount={project.captions.length}
          translatedCaptionsCount={project.translatedCaptions.length}
          existingTranscriptText={project.captions
            .filter((w) => !w.cut)
            .map((w) => w.text)
            .join(' ')}
          existingTranslationText={project.translatedCaptions.map((w) => w.text).join(' ')}
          captionStyle={project.captionStyle}
          onUpdateCaptionStyle={(patch: Partial<CaptionStyle>) =>
            commitProject((prev) => ({
              ...prev,
              captionStyle: { ...prev.captionStyle, ...patch },
            }))
          }
          customFonts={project.customFonts}
          onUploadCustomFont={handleUploadCustomFont}
          transcriptionLang={settings.transcriptionLang}
          targetTranslationLang={settings.targetTranslationLang}
          onChangeTargetTranslationLang={(code: TargetLangCode) =>
            handleUpdateSettings({ targetTranslationLang: code })
          }
          translationModel={settings.translationModel}
          onChangeTranslationModel={(model: TranslationModelId) =>
            handleUpdateSettings({ translationModel: model })
          }
          isTranslating={isTranslating}
          translateProgress={translateProgress}
          translateStage={translateStage}
          onTranslateCaptions={() => void handleTranslateCaptions()}
          onClearTranslatedCaptions={() =>
            commitProject((prev) => ({ ...prev, translatedCaptions: [] }))
          }
          onShiftCaptions={handleShiftCaptions}
          onJumpCutSilences={handleJumpCutSilences}
          onRunLocalAudioSegment={handleRunLocalAudioSegment}
          onAutoScanProfanity={() => {
            let count = 0;
            commitProject((prev) => ({
              ...prev,
              captions: prev.captions.map((w) => {
                const bad = isProfaneWord(w.text, prev.captionStyle.customProfanity);
                if (bad) count++;
                return bad ? { ...w, censored: true } : w;
              }),
            }));
            showToast(
              lang === 'tr'
                ? `${count} kelime otomatik bip listesine alındı.`
                : `Flagged ${count} word(s) for automatic bleeping.`
            );
          }}
          onFindReplaceCaptions={handleFindReplaceCaptions}
          onAddWord={() => {
            const start = Number(currentTimeRef.current.toFixed(2));
            const newWord: CaptionWord = {
              id: `w_man_${Date.now()}`,
              text: lang === 'tr' ? 'Kelime' : 'Word',
              startTime: start,
              endTime: Number((start + 0.6).toFixed(2)),
              censored: false,
            };
            commitProject((prev) => ({
              ...prev,
              captions: [...prev.captions, newWord].sort((a, b) => a.startTime - b.startTime),
            }));
          }}
          onClearCaptions={() => commitProject((prev) => ({ ...prev, captions: [] }))}
          speakers={project.speakers ?? []}
          isDiarizing={isDiarizing}
          onRunDiarization={(count) => void handleDiarizeSpeakers(count)}
          onRenameSpeaker={handleRenameSpeaker}
          onApplyNumberRule={handleApplyNumberRule}
          onCleanFillersAndRetakes={handleCleanFillersAndRetakes}
          onImportSrtVtt={(file) => void handleImportSrtVtt(file)}
          logoOverlay={project.logoOverlay}
          onUpdateLogoOverlay={(patch) =>
            commitProject((prev) => ({
              ...prev,
              logoOverlay: prev.logoOverlay ? { ...prev.logoOverlay, ...patch } : prev.logoOverlay,
            }))
          }
          onUploadLogo={handleUploadLogo}
          onClearLogo={() => commitProject((prev) => ({ ...prev, logoOverlay: undefined }))}
          isRecordingMic={isRecordingMic}
          micRecordSeconds={micRecordSeconds}
          micInputLevel={micInputLevel}
          autoTranscribeAfterRecord={autoTranscribeAfterRecord}
          onToggleAutoTranscribeAfterRecord={() => setAutoTranscribeAfterRecord((v) => !v)}
          onToggleMicRecord={() => void handleToggleMicRecord()}
          isLiveDictating={isLiveDictating}
          onToggleLiveDictate={handleToggleLiveDictate}
          onAddVoiceoverToTimeline={handleAddVoiceoverToTimeline}
          assets={assets}
          mountedFolderName={mountedFolderName}
          onImportFiles={handleImportFiles}
          onMountFolder={handleMountFolder}
          onAddAssetToTimeline={handleAddAssetToTimeline}
          onAddTextLayer={() => handleAddTextLayer()}
          onAddSolidLayer={() => handleAddSolidLayer()}
          onDeleteAsset={handleDeleteAsset}
          selectedClip={selectedClip}
          copiedGrade={copiedGrade}
          customLuts={project.customLuts}
          splitCompare={splitCompare}
          onToggleSplitCompare={() => setSplitCompare((v) => !v)}
          onImportCubeLut={handleImportCubeLut}
          onCopyGrade={() => {
            if (!selectedClip) return;
            setCopiedGrade({ ...selectedClip.color });
            showToast(lang === 'tr' ? 'Renk ayarı kopyalandı.' : 'Color grade copied.');
          }}
          onPasteGrade={() => {
            if (!selectedClip || !copiedGrade) return;
            handleUpdateClip(selectedClip.id, { color: { ...copiedGrade } });
            showToast(lang === 'tr' ? 'Renk ayarı yapıştırıldı.' : 'Color grade pasted.');
          }}
          onUpdateClip={(id, patch) => handleUpdateClip(id, patch, true)}
          onApplyTransitionToAllV1={handleApplyTransitionToAllV1}
          onToggleFreezeFrame={handleToggleFreezeFrame}
          onDetachAudio={handleDetachAudio}
          tracks={project.tracks}
          onUpdateTrack={handleUpdateTrack}
          targetLufs={project.targetLufs}
          onChangeTargetLufs={(lufs) =>
            commitProject((prev) => ({ ...prev, targetLufs: lufs }))
          }
          audioLevel={audioLevel}
          detectedBpm={project.detectedBpm}
          onCutToBeat={handleCutToBeat}
          onAutoBalanceAudio={handleAutoBalanceAudio}
        />
      </main>

      {/* Bottom: Editroom Advanced Multi-Track NLE Timeline */}
      <TimelinePanel
        lang={lang}
        tracks={project.tracks}
        clips={project.clips}
        assets={assetsMap}
        markers={project.markers}
        inOut={project.inOut}
        beatTimes={project.beatTimes}
        captions={project.captions}
        translatedCaptions={project.translatedCaptions}
        speakers={project.speakers ?? []}
        translationLangBadge={settings.targetTranslationLang.toUpperCase()}
        currentTime={currentTime}
        totalDuration={totalDuration}
        selectedClipId={selectedClipId}
        toolMode={toolMode}
        snapEnabled={snapEnabled}
        canUndo={historyPast.length > 0}
        canRedo={historyFuture.length > 0}
        onSelectClip={setSelectedClipId}
        onSetToolMode={setToolMode}
        onToggleSnap={() => setSnapEnabled((s) => !s)}
        onUndo={handleUndo}
        onRedo={handleRedo}
        onSeek={handleSeek}
        onSplitAtPlayhead={handleSplitAtPlayhead}
        onSplitClipAtTime={handleSplitClipAtTime}
        onDeleteSelectedClip={handleDeleteSelectedClip}
        onCloseGaps={handleCloseGaps}
        onDuplicateSelectedClip={handleDuplicateSelectedClip}
        onToggleFreezeFrame={handleToggleFreezeFrame}
        onAddMarkerAtPlayhead={() => handleAddMarkerAtPlayhead()}
        onDeleteMarker={handleDeleteMarker}
        onSetInPoint={handleSetInPoint}
        onSetOutPoint={handleSetOutPoint}
        onClearInOut={handleClearInOut}
        onAddTrack={handleAddTrack}
        onUpdateClip={handleUpdateClip}
        onUpdateTrack={handleUpdateTrack}
        onToggleTrackMute={(trackId) =>
          commitProject((prev) => ({
            ...prev,
            tracks: prev.tracks.map((tr) =>
              tr.id === trackId ? { ...tr, muted: !tr.muted } : tr
            ),
          }))
        }
        onToggleTrackLock={handleToggleTrackLock}
        onDeleteCaptionWord={(wordId) =>
          commitProject((prev) => ({
            ...prev,
            captions: prev.captions.filter((w) => w.id !== wordId),
          }))
        }
        onDeleteTranslatedWord={(wordId) =>
          commitProject((prev) => ({
            ...prev,
            translatedCaptions: prev.translatedCaptions.filter((w) => w.id !== wordId),
          }))
        }
        onClearCaptions={() => {
          commitProject((prev) => ({ ...prev, captions: [] }));
          showToast(lang === 'tr' ? 'Transkript kanalı temizlendi.' : 'Transcript lane cleared.');
        }}
        onClearTranslatedCaptions={() => {
          commitProject((prev) => ({ ...prev, translatedCaptions: [] }));
          showToast(lang === 'tr' ? 'Çeviri kanalı temizlendi.' : 'Translation lane cleared.');
        }}
        aspectRatio={project.aspectRatio}
        cropFrame={project.cropFrame}
        cropOverlayOpen={cropOverlayOpen}
        onChangeAspectRatio={(ar) => {
          commitProject((prev) => ({
            ...prev,
            aspectRatio: ar,
            cropFrame: {
              ...prev.cropFrame,
              fitMode: ar === '9:16' || ar === '4:5' || ar === '1:1' ? 'fill' : prev.cropFrame.fitMode,
            },
          }));
          if (ar === '9:16') {
            setCropOverlayOpen(true);
            showToast(
              lang === 'tr'
                ? '9:16 Dikey Crop açıldı — kadrajı sürükleyerek odaklayabilirsiniz.'
                : '9:16 Vertical Crop enabled — drag the frame to re-center.'
            );
          }
        }}
        onToggleCropOverlay={() => setCropOverlayOpen((v) => !v)}
        onToggleCropFitMode={() =>
          commitProject((prev) => ({
            ...prev,
            cropFrame: {
              ...prev.cropFrame,
              fitMode: prev.cropFrame.fitMode === 'fill' ? 'fit' : 'fill',
            },
          }))
        }
        isScanningFaceTrack={isScanningFaceTrack}
        faceTrackProgress={faceTrackProgress}
        onQuickFaceTrack={() => {
          setInspectorTab('appearance');
          void handleRunFaceTracking('active_speaker');
        }}
        isRecordingMic={isRecordingMic}
        micRecordSeconds={micRecordSeconds}
        onToggleMicRecord={() => void handleToggleMicRecord()}
        directorOverlayEnabled={directorOverlayEnabled}
        directorSceneCuts={directorSceneCuts}
        onToggleDirectorOverlay={() => setDirectorOverlayEnabled((v) => !v)}
        ocrEnabled={ocrConfig.enabled}
        ocrScanning={ocrScanning}
        onQuickScoreboardOcr={() => setDirectorPanelOpen((v) => !v)}
      />

      {/* Studio Modals */}
      <MagicModal
        lang={lang}
        isOpen={magicOpen}
        onClose={() => setMagicOpen(false)}
        activeProvider={settings.aiProvider}
        aiProviders={aiProviders}
        onSelectProvider={(id: AiProviderId) => handleUpdateSettings({ aiProvider: id })}
        ollamaModel={settings.ollamaModel}
        onSelectOllamaModel={(model) => handleUpdateSettings({ ollamaModel: model })}
        ollamaBaseUrl={settings.ollamaBaseUrl}
        onChangeOllamaBaseUrl={(url) => handleUpdateSettings({ ollamaBaseUrl: url })}
        ollamaModels={ollamaModels}
        ollamaReachable={ollamaReachable}
        ollamaVia={ollamaVia}
        isLoadingOllamaModels={isLoadingOllamaModels}
        onRefreshOllamaModels={() => void refreshOllamaModels()}
        isApplying={isMagicApplying}
        lastSummary={magicSummary}
        lastError={magicError}
        onRunGemini={handleRunMagicGemini}
        onRunLocal={handleRunMagicLocal}
      />

      <TrailerStudioModal
        lang={lang}
        isOpen={trailerOpen}
        onClose={() => setTrailerOpen(false)}
        activeProvider={settings.aiProvider}
        aiProviders={aiProviders}
        onSelectProvider={(id: AiProviderId) => handleUpdateSettings({ aiProvider: id })}
        ollamaModel={settings.ollamaModel}
        onSelectOllamaModel={(model) => handleUpdateSettings({ ollamaModel: model })}
        ollamaBaseUrl={settings.ollamaBaseUrl}
        onChangeOllamaBaseUrl={(url) => handleUpdateSettings({ ollamaBaseUrl: url })}
        ollamaModels={ollamaModels}
        ollamaReachable={ollamaReachable}
        ollamaVia={ollamaVia}
        isLoadingOllamaModels={isLoadingOllamaModels}
        onRefreshOllamaModels={() => void refreshOllamaModels()}
        sceneAnalyses={sceneAnalyses}
        isAnalyzingVideo={isAnalyzingVideo}
        onAnalyzeVideo={(mode) => void handleAnalyzeVideo(mode)}
        generatedPlan={generatedPlan}
        isGeneratingPlan={isGeneratingPlan}
        directorError={directorError}
        onGeneratePlan={(params, useLocalOnly) =>
          void handleGenerateAutoEditPlan(params, useLocalOnly)
        }
        onApplyPlan={handleApplyAutoEditPlan}
      />

      <VoiceoverStudioModal
        lang={lang}
        isOpen={voiceoverOpen}
        onClose={() => setVoiceoverOpen(false)}
        existingTranscript={project.captions
          .filter((w) => !w.cut)
          .map((w) => w.text)
          .join(' ')}
        onAddVoiceoverToTimeline={handleAddVoiceoverToTimeline}
      />

      <ExportModal
        lang={lang}
        isOpen={exportOpen}
        onClose={() => setExportOpen(false)}
        project={project}
        capabilities={capabilities}
        isRendering={isRendering}
        renderProgress={renderProgress}
        renderStage={renderStage}
        onExportVideo={handleExportVideo}
        onExportAudioWav={handleExportAudioWav}
        onExportFramePng={handleExportFramePng}
        onExportSrt={async () => {
          const srt = exportToSRT(
            project.captions,
            project.captionStyle.wordsPerLine,
            project.captionStyle.censorMode,
            project.speakers
          );
          await saveBlobToDisk(
            new Blob([srt], { type: 'text/plain;charset=utf-8' }),
            `${project.name.replace(/\s+/g, '_')}.srt`,
            'text/plain'
          );
          showToast('SRT dışa aktarıldı.');
        }}
        onExportVtt={async () => {
          const vtt = exportToVTT(
            project.captions,
            project.captionStyle.wordsPerLine,
            project.captionStyle.censorMode,
            project.speakers
          );
          await saveBlobToDisk(
            new Blob([vtt], { type: 'text/vtt;charset=utf-8' }),
            `${project.name.replace(/\s+/g, '_')}.vtt`,
            'text/vtt'
          );
          showToast('WebVTT dışa aktarıldı.');
        }}
        onExportTxt={async () => {
          const txt = exportToPlainText(
            project.captions,
            project.captionStyle.censorMode,
            project.speakers
          );
          await saveBlobToDisk(
            new Blob([txt], { type: 'text/plain;charset=utf-8' }),
            `${project.name.replace(/\s+/g, '_')}.txt`,
            'text/plain'
          );
          showToast('TXT transkript dışa aktarıldı.');
        }}
        onExportFcpxml={() => void handleExportFcpxml()}
        onExportPremiereXml={() => void handleExportPremiereXml()}
        onExportProjectJson={async () => {
          await saveBlobToDisk(
            new Blob([JSON.stringify(project, null, 2)], { type: 'application/json' }),
            `${project.name.replace(/\s+/g, '_')}.editroom.json`,
            'application/json'
          );
          showToast(lang === 'tr' ? 'Proje paketi indirildi.' : 'Project bundle exported.');
        }}
        onImportProjectJson={async (file) => {
          try {
            const text = await file.text();
            const parsed = JSON.parse(text) as Partial<ProjectState>;
            if (parsed && Array.isArray(parsed.tracks)) {
              commitProject(() => normalizeLoadedProject(parsed, lang));
              showToast(lang === 'tr' ? 'Proje yüklendi.' : 'Project imported.');
              setExportOpen(false);
            }
          } catch {
            showToast(lang === 'tr' ? 'Geçersiz proje dosyası.' : 'Invalid project JSON file.');
          }
        }}
      />

      <SettingsModal
        lang={lang}
        isOpen={settingsOpen}
        initialTab={settingsInitialTab}
        onClose={() => setSettingsOpen(false)}
        settings={settings}
        onUpdateSettings={handleUpdateSettings}
        onChangeComputeDevice={handleChangeComputeDevice}
        gpuAdapterLabel={settings.computeDevice === 'wasm' ? 'WASM (CPU)' : gpuAdapterLabel}
        gpuAvailable={gpuAvailable}
        capabilities={capabilities}
        aiProviders={aiProviders}
        onRefreshProviders={refreshAiProviders}
        ollamaModels={ollamaModels}
        ollamaReachable={ollamaReachable}
        ollamaVia={ollamaVia}
        isLoadingOllamaModels={isLoadingOllamaModels}
        onRefreshOllamaModels={() => void refreshOllamaModels()}
        savedProjects={savedProjects}
        onLoadProject={(proj) => {
          commitProject(() => normalizeLoadedProject(proj, lang));
          showToast(lang === 'tr' ? `Proje açıldı: ${proj.name}` : `Loaded: ${proj.name}`);
        }}
        onDeleteSavedProject={async (id) => {
          await deleteLocalProject(id);
          const list = await listLocalProjects();
          setSavedProjects(list.map((r) => normalizeLoadedProject(r, lang)));
        }}
      />
    </div>
  );
}
