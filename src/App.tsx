import React, { Suspense, startTransition, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AccountMenu } from './auth/AccountMenu';
import { ASYNC_ACTION_TYPES, splitActionBatches } from './app/actionBatches';
import { buildViralScorePrompt } from './engine/analysisPrompts';
import { asksForNewTranscript, isMatchHighlightRequest } from './engine/editIntent';
import {
  AlertTriangle,
  AudioWaveform,
  ChevronDown,
  Columns2,
  Command,
  Cpu,
  Crop,
  Download,
  FolderOpen,
  Link2,
  MoreHorizontal,
  MousePointer2,
  Redo2,
  RotateCcw,
  Scissors,
  Server,
  Sparkles,
  Undo2,
  Upload,
  X,
} from 'lucide-react';
import {
  AiProviderId,
  AiProviderStatus,
  AspectRatio,
  AutoEditPlan,
  CameraTrackMode,
  CaptionDisplayMode,
  CaptionStyle,
  CaptionWord,
  ColorGrade,
  ComputeDeviceMode,
  CropFrame,
  CustomLut,
  DEFAULT_COLOR_GRADE,
  DEFAULT_STUDIO_SETTINGS,
  DEFAULT_TRANSFORM,
  DubTrack,
  ExportFormat,
  ExportResolution,
  FadeCurve,
  Language,
  LeftRailTab,
  LocalModelId,
  LogoOverlayConfig,
  LutPresetId,
  MagicAction,
  ManualFramingOverride,
  MediaAsset,
  OllamaModelInfo,
  ProjectState,
  ScoreboardOcrConfig,
  ScoreboardOcrReading,
  ShortcutAction,
  SpeakerProfile,
  FaceIndex,
  StudioSettings,
  TargetLangCode,
  TimelineClip,
  TimelineMarker,
  TimelineTrack,
  ToolMode,
  TranscriptionLangCode,
  TransitionType,
  TranslationModelId,
  VerticalLayoutPreset,
  VideoEffectId,
  VideoSceneAnalysis,
  ViralClipCandidate,
  ViralMixMode,
  SMOOTHING_PRESET_PARAMS,
} from './types/studio';
import {
  VISUAL_FILTER_PRESETS,
  VisualFilterPresetId,
  buildColorGradeFromPreset,
  getVideoEffectLabel,
  matchVisualFilterPreset,
} from './engine/effectsCatalog';
import {
  buildClipPatchFromCustomPreset,
  type CustomClipPreset,
} from './engine/customPresets';
import {
  alignTextToCaptions,
  applyTurkishNumberRules,
  diarizeCaptionsFromAudio,
  encodePcm16kToWavBase64,
  exportDualSubtitles,
  exportToPlainText,
  exportToSRT,
  exportToVTT,
  extractSpeakerReferenceSampleWav,
  extractWaveformPeaks,
  formatTimecode,
  isProfaneWord,
  parseLocalMagicPrompt,
  parseSrtOrVttBuffer,
} from './engine/harfiyenEngine';
import { subtitleGroupingFor } from './engine/captionLayout';
import { detectCaptionLocale } from './engine/captionLocale';
import { sanitizeCaptionEffects } from './engine/captionStyleV2';
import {
  applySmartKeywordHighlights,
  clearManualWordHighlights,
  deleteCaptionWordInList,
  mergeCaptionWordWithNextInList,
  splitCaptionWordInList,
  updateCaptionWordInList,
  type CaptionWordPatch,
} from './engine/viralCaptionEditor';
import { StageCaptionEditor } from './components/StageCaptionEditor';
import { ViralAudioPolishPanel } from './components/ViralAudioPolishPanel';
import {
  VIRAL_SFX_PRESETS,
  buildSfxPlacementClips,
  buildSfxWavAssetPayload,
  collectKeywordPopTimes,
  collectVideoCutTimes,
  type ViralSfxPreset,
} from './engine/viralSfxEngine';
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
  CAPTION_LAYER_ID,
  computeSpeedRampTime,
  layerOffsetScale,
  getCanvasResolution,
  renderStudioFrame,
  type LayerBox,
} from './engine/compositor';
import {
  canvasContentRect,
  captionPositionFromCanvas,
  hitTestLayerBoxes,
  snapLayerMove,
} from './engine/stageLayers';
import {
  groupCaptionWordsIntoPhrases,
  HARFIYEN_MODEL_SPECS,
  inheritSpeakers,
  SUPPORTED_LANGUAGES,
} from './engine/localModelCatalog';
import { joinCaptionTexts, tokenizeCaptionText } from './engine/captionText';
import { groupCaptionWordsIntoSentences, spreadTranslationOverSentences } from './engine/translationSentences';
import { MAX_TRANSLATION_ITEMS, translateItems } from './engine/transcriptTranslation';
import type { WhisperTelemetry } from './engine/whisperHardware';
import {
  loadLocalModelEngine,
  loadMatchHighlightAnalyzer,
  loadStoryEditAnalyzer,
  loadTranscriptDubbingEngine,
} from './engine/lazyEngines';
import { parseCubeLut } from './engine/cubeLutEngine';
import {
  acousticEnergyIn,
  applyViralClipToProject,
  buildMultiSegmentViralReelProject,
  computeAcousticProfile,
  detectAudioViralCandidates,
  getCalibratedWeights,
  saveViralClipRating,
} from './engine/viralClipEngine';
import { applyBrollSuggestions, brollSources, buildBrollWindows, suggestBroll } from './engine/brollEngine';
import {
  buildEvaluatePrompt,
  buildProposePrompt,
  evaluationContext,
  selectTranscriptFirst,
  toViralClipCandidate,
  type ViralModelCaller,
} from './engine/viralTranscript';
import {
  applyBrandKit,
  arrayBufferToDataUrl,
  fontMimeFor,
  listBrandKits,
  registerBrandFonts,
  rememberFontData,
  sessionFontData,
  type BrandKit,
} from './engine/brandKit';
import {
  clearFeedback,
  feedbackTemplateCsv,
  fitFeedbackWeights,
  importPerformanceCsv,
  loadFeedback,
  recordClip,
  summarizeFeedback,
  type FeedbackSummary,
} from './engine/viralFeedback';
import {
  detectBeatsFromBlob,
  encodeStereoPcmToWavBlob,
  mixTimelineAudioToStereoPcm,
} from './engine/audioAnalysisEngine';
import {
  exportVideoWithWebCodecsMp4,
  getExportPixelDimensions,
  selectSupportedWebmMimeType,
  type ExportTelemetry,
} from './engine/mp4ExportEngine';
import { collectProjectFontFamilies, ensureFontsReady } from './engine/fontLoader';
import {
  buildLocalSceneAnalyses,
  extractKeyframesForAssets,
} from './engine/videoVisionEngine';
import {
  applyAutoEditPlanToProject,
  buildLocalAutoEditPlan,
  remapCaptionsToCutRanges,
} from './engine/trailerTemplateEngine';
import {
  clipSourceTime,
  deleteCameraKeyframeAt,
  evaluateCropFocalAtTime,
  resmoothFocalTrack,
  scanVideoForFaceAndSpeakerTracking,
  thinFocalTrackToEditableKeyframes,
  upsertCameraKeyframe,
  type FaceScanTelemetry,
} from './engine/faceTrackingEngine';
import { applySpeakerFaceLinks, linkSpeakersToFaces } from './engine/faceIdentity';
import { moveFramingWithClips } from './engine/tracking/framingRetime';
import {
  buildUnifiedDirectorCuts,
  computeRoiDelta,
  cropScoreboardRoiFromVideo,
  detectHighlightsFromOcrReadings,
  detectVisualSceneCuts,
  requestScoreboardOcrBatch,
} from './engine/directorOcrEngine';
import { resolveBestMatchCaptions } from './engine/matchCaptions';
import {
  callOllamaDirectJson,
  discoverOllamaModels,
  RECOMMENDED_OLLAMA_MODELS,
} from './engine/ollamaClient';
import { sameOllamaModel } from './engine/ollamaProtocol';
import { MediaHarfiyenPanel } from './components/MediaHarfiyenPanel';
import { CapCutLeftWorkspace } from './components/CapCutLeftWorkspace';
import { ChatEditPanel } from './components/ChatEditPanel';
import { buildTranscriptLines, toolSearchTranscript, type AgentContext } from './app/chatAgentTools';
import type { AgentCursorState } from './types/agentCursor';
import { getSemanticIndex } from './engine/semanticIndexClient';
import { emitMagicProgress } from './app/magicProgressBus';
import { InspectorPanel, InspectorTab } from './components/InspectorPanel';
import { TimelinePanel } from './components/TimelinePanel';
import type { SettingsTab } from './components/SettingsModal';
import {
  applyAddLowerThird,
  applyAddMediaToTimeline,
  applyAddZoomPunch,
  applyAutoDuckMusic,
  autoDuckMessage,
  applyBeatSnapCuts,
  applyCutByTranscript,
  applyCutRange,
  applyEnhanceSpeech,
  applyGenerateChapters,
  applyJLCut,
  applyKeepRange,
  applyRemoveFillerWords,
  applyReorderClip,
  applySetAudioFade,
  applySetTransform,
  applySplitByInterval,
  applyTransitionAll,
} from './engine/editorCommandsEngine';
import {
  runEditQaAudit,
  applyEditQaFix,
  applyAllEditQaFixes,
  type EditQaCheckId,
  type EditQaReport,
} from './engine/editQaEngine';
import { selectBestTakes } from './engine/bestTakeSelector';
import { applyStyleRecipeToProject } from './engine/styleCloneEngine';
import type { DirectorGenerateParams } from './components/TrailerStudioModal';
import {
  ExportModal,
  MagicModal,
  prefetchModalChunks,
  SettingsModal,
  TrailerStudioModal,
} from './components/lazyModals';
import { useOpenedOnce } from './hooks/useOpenedOnce';
import { AspectRatioMenu } from './components/stage/AspectRatioMenu';
import { StageActionBar } from './components/stage/StageActionBar';
import { TransportBar } from './components/stage/TransportBar';
import { DirectorOcrPanel } from './components/stage/DirectorOcrPanel';
import { OverflowMenu } from './components/header/OverflowMenu';
import { ComputeDeviceMenu } from './components/header/ComputeDeviceMenu';
import { AsrModelMenu } from './components/header/AsrModelMenu';
import { AiProviderMenu } from './components/header/AiProviderMenu';
import { ProjectsMenu } from './components/header/ProjectsMenu';
import { buildAutoDubOptions, guessCaptionLang, planProjectDub } from './engine/projectDub';
import {
  joinedAudioToTimeline,
  mergeHeardWords,
  replaceLine,
  rewriteLineWords,
  speechPiecesForLine,
  wordsOfLine,
} from './engine/captionRevision';
import {
  buildDubTrack,
  dubLineOptions,
  dubLineViews,
  type DubLineReading,
  joinCaptionText,
  readMonoWav16,
  dubCorrections,
  replaceDubLine,
  swapDubClips,
  withDubVoice,
} from './engine/dubRevision';
import type {
  DubbingProgress,
  DubProviderStatusInfo,
  DubSegmentOverride,
  DubSynthesisOptions,
  OriginalAudioHandling,
} from './engine/transcriptDubbingEngine';
import { clearDynamicFilmstripCache, extractVideoFilmstrip } from './engine/filmstripEngine';
import { t } from './i18n/translations';

import { createEmptyProject, normalizeLoadedProject } from './app/projectFactory';
import { formatKeyEventCombo } from './app/keyboard';
import { playheadStore } from './app/playheadStore';
import { applyJumpCut, clipsToSlice } from './engine/jumpCut';
import {
  closeTimelineGapsPreservingSync,
  insertTrackInOrder,
  resolveClipBatchPlacement,
  resolveNonOverlappingTrack,
  type ClipPlacementMove,
} from './engine/timelineLayout';
import { decodeAssetEnvelope, timelineEnergyEnvelope, type AssetEnvelope } from './engine/speechEnergy';
import {
  clipEditList,
  editListForAsset,
  isSingleStretch,
  sourceSpan,
  subtitleWordsOnTimeline,
  wordsSourceToTimeline,
  wordsTimelineToSource,
  type EditSegment,
} from './engine/editList';
import {
  computeSeamAudioGain,
  computeVideoSyncCorrection,
  computeWebmVideoSyncAction,
  findUpcomingJumpCutClip,
  linkedAudioPosition,
  needsPlaybackSeek,
  seekVideoAndWait,
  shouldSwapStandbyOnSeam,
  smoothVideoClock,
  videoClipsByAssetAt,
  videoFrameReady,
} from './engine/playbackSync';
import { MediaTrash, purgeTrashedMedia } from './app/mediaTrash';
import { SeamFrameCache } from './engine/clipSeams';
import {
  applyBalance,
  balanceGroups,
  beatsOnTimeline,
  clipFadeGain,
  cutV1OnBeats,
  detachClipAudio,
  measureLufs,
  pickBeatSource,
  placeAddedMedia,
  splitClipAt,
} from './engine/audioMixTools';
import {
  WebAudioTimelinePlayer,
  getAudioOutputLatencySec,
  type ActiveWebAudioClip,
} from './engine/webAudioPlayback';
import {
  DUB_CLIP_NAME_PREFIX,
  applyExportAudioVersion,
  applyOriginalAudioHandling,
  dubAwareVolume,
  dubSpeechWindows,
  exportAudioVersionSuffix,
  isDubClip,
  withOfflineDubsRestored,
  restorePreDubAudio,
  type ExportAudioVersion,
  type TimeWindow,
} from './engine/dubMix';
import {
  encodePcm16kForGpuUpload,
  fetchGpuStatus,
  gpuCan,
  gpuTranscriptToCaptions,
  submitGpuJob,
  uploadGpuMedia,
  waitForGpuJob,
  type GpuStatus,
  type GpuTranscriptResult,
} from './engine/gpuWorkerClient';
import { assessMediaImportMemoryRisk } from './engine/mediaMemoryAdvisor';
import { useMcpBridge, type McpItem } from './hooks/useMcpBridge';
import { agentToolStatus, runAgentTool } from './app/agentToolRunner';
import { useCloudProjects } from './hooks/useCloudProjects';
import { useAiQuota } from './hooks/useAiQuota';
import type { SpeechRecognitionLike } from './app/speechRecognition';
import { StudioErrorBoundary } from './components/StudioErrorBoundary';
import { CommandPaletteModal, PaletteCommand } from './components/CommandPaletteModal';
import {
  AutosaveRecord,
  clearAutosaveSnapshot,
  loadAutosaveSnapshot,
  loadMediaFromVault,
  matchFilesToMissingAssets,
  restoreHeavyDerivedFields,
  saveAutosaveSnapshot,
  saveMediaToVault,
  stripHeavyDerivedFieldsForHistory,
} from './engine/mediaVault';

function formatMmSs(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

// Helpers for AI-driven text / solid layer actions
/** How often the playback loop pushes the playhead into React state while playing (non-blocking transition). */
const PLAYBACK_UI_SYNC_MS = 450;
/** Longest the preview keeps showing the last frame while a video seeks. */
const MAX_HOLD_FRAME_MS = 250;
/** How far ahead of the playhead the pictures for coming transitions are read. */
const SEAM_FRAME_LOOKAHEAD_SEC = 6;

const LAYER_POSITION_Y: Record<'top' | 'center' | 'bottom', number> = { top: -200, center: 0, bottom: 200 };

/** Loudness of the audio a silence cut will slice, laid out on the timeline. */
async function jumpCutEnergyEnvelope(project: ProjectState, assets: Map<string, MediaAsset>) {
  try {
    const toSlice = clipsToSlice(project);
    // The dub follows the captions; prefer measuring cut points on the original voice,
    // falling back to any unmuted sliced speech clip when only a dub/voiceover is audible.
    const nonDub = project.clips.filter((c) => toSlice.has(c.id) && !c.audioMuted && !isDubClip(c));
    const sliced = nonDub.length > 0 ? nonDub : project.clips.filter((c) => toSlice.has(c.id) && !c.audioMuted);
    const envelopes = new Map<string, AssetEnvelope>();
    for (const assetId of new Set(sliced.map((c) => c.assetId))) {
      const asset = assets.get(assetId);
      const env = asset ? await decodeAssetEnvelope(asset) : null;
      if (env) envelopes.set(assetId, env);
    }
    return timelineEnergyEnvelope(sliced, envelopes);
  } catch {
    return null;
  }
}

/**
 * Lays words that speech-to-text timed on the transcribed audio onto the
 * timeline, and gives the same words on the file's own clock so a subtitle
 * can be laid again after a later cut. When the file plays in cut pieces the
 * audio was read from `sourceOffset` at speed 1 and the words go through the
 * edit list; otherwise they are already on the timeline.
 */
function placeTranscriptWords(
  words: CaptionWord[],
  target: { editList: EditSegment[] | null; sourceOffset: number; speed: number },
  timelineStart: number
): { timeline: CaptionWord[]; source: CaptionWord[] } {
  const r3 = (n: number) => Number(n.toFixed(3));
  if (target.editList && target.editList.length > 0) {
    const source = words.map((w) => ({
      ...w,
      startTime: r3(w.startTime + target.sourceOffset),
      endTime: r3(w.endTime + target.sourceOffset),
    }));
    return { timeline: wordsSourceToTimeline(source, target.editList), source };
  }
  const speed = Math.max(0.25, target.speed || 1);
  const source = words.map((w) => ({
    ...w,
    startTime: r3(target.sourceOffset + (w.startTime - timelineStart) * speed),
    endTime: r3(target.sourceOffset + (w.endTime - timelineStart) * speed),
  }));
  return { timeline: words, source };
}

/** Caption words on the clock of the file `assetId`, when that file is on the timeline. */
function captionsOnFileClock(captions: CaptionWord[], clips: TimelineClip[], assetId: string | undefined): CaptionWord[] {
  if (!assetId) return captions;
  const segs = editListForAsset(clips, assetId);
  return segs.length > 0 ? wordsTimelineToSource(captions, segs) : captions;
}

/** Matches diarized voices to on-screen people by lip movement and writes the links both ways. */
/** How a face scan ended. Anything but `ok` left the project as it was. */
type FaceTrackingOutcome = { ok: true } | { ok: false; message: string };

function linkVoicesAndFaces(captions: CaptionWord[], speakers: SpeakerProfile[], faceIndex: FaceIndex) {
  const links = linkSpeakersToFaces(captions, speakers, faceIndex);
  const applied = applySpeakerFaceLinks(speakers, faceIndex, links);
  return { ...applied, links: links.length };
}

function clampNum(v: unknown, min: number, max: number): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : undefined;
}

function safeColor(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined;
  const c = v.trim();
  if (/^#[0-9a-f]{3,8}$/i.test(c) || /^rgba?\([\d\s.,%]+\)$/i.test(c) || c === 'transparent') return c;
  return undefined;
}

// Pick an overlay video track that is free in [start, start+dur); add a new top track if none is.
function allocOverlayTrack(next: ProjectState, start: number, dur: number): string {
  const end = start + dur;
  const overlays = next.tracks.filter((tr) => tr.type === 'video' && tr.id !== 'V1' && !tr.locked).reverse();
  for (const tr of overlays) {
    const busy = next.clips.some(
      (c) => c.trackId === tr.id && c.startTime < end - 0.001 && c.startTime + c.duration > start + 0.001
    );
    if (!busy) return tr.id;
  }
  const videoCount = next.tracks.filter((tr) => tr.type === 'video').length;
  let num = videoCount + 1;
  while (next.tracks.some((tr) => tr.id === `V${num}`)) num += 1;
  const track: TimelineTrack = {
    id: `V${num}`,
    name: `Video ${num}`,
    type: 'video',
    muted: false,
    solo: false,
    locked: false,
    volume: 1,
    pan: 0,
  };
  next.tracks = [track, ...next.tracks];
  return track.id;
}

let layerIdSeq = 0;
function newLayerId(kind: 'txt' | 'sol'): string {
  layerIdSeq += 1;
  return `clip_${kind}_m_${Date.now()}_${layerIdSeq}`;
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
  /** Assets whose file is already in the media vault (or being written there). */
  const vaultedAssetIdsRef = useRef(new Set<string>());
  const [mountedFolderName, setMountedFolderName] = useState<string | null>(null);
  const [leftRailTab, setLeftRailTab] = useState<LeftRailTab>('media');
  const [leftDrawerOpen, setLeftDrawerOpen] = useState<boolean>(true);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('appearance');
  const [rightDrawerOpen, setRightDrawerOpen] = useState<boolean>(false);
  const [selectedClipId, setSelectedClipId] = useState<string | null>(null);
  const [selectedClipIds, setSelectedClipIds] = useState<string[]>([]);
  const [copiedGrade, setCopiedGrade] = useState<ColorGrade | null>(null);
  const [stagePreviewFilterId, setStagePreviewFilterId] =
    useState<VisualFilterPresetId>('natural');
  const [stagePreviewFilterStrength, setStagePreviewFilterStrength] = useState<number>(1);

  const [currentTime, setCurrentTime] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [masterVolume, setMasterVolume] = useState<number>(() => {
    try {
      const saved =
        localStorage.getItem('clipcut_master_vol') ?? localStorage.getItem('editroom_master_vol');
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
  const [exportOpen, setExportOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [activeWorkspace, setActiveWorkspace] = useState<'edit' | 'captions' | 'framing' | 'ai'>('edit');
  const [recoverySnapshot, setRecoverySnapshot] = useState<AutosaveRecord | null>(null);
  const relinkInputRef = useRef<HTMLInputElement | null>(null);
  const exportAbortRef = useRef<AbortController | null>(null);
  // Lazily-loaded modals mount on first open and then stay mounted (same state behaviour as before).
  const magicOpenMounted = useOpenedOnce(magicOpen);
  const trailerOpenMounted = useOpenedOnce(trailerOpen);
  const exportOpenMounted = useOpenedOnce(exportOpen);
  const settingsOpenMounted = useOpenedOnce(settingsOpen);
  useEffect(() => {
    prefetchModalChunks();
  }, []);
  const [settingsInitialTab, setSettingsInitialTab] = useState<SettingsTab>('models');

  // Full-Transcript Time-Aligned AI Dubbing States
  const [isDubbingTranscript, setIsDubbingTranscript] = useState(false);
  const [dubbingProgress, setDubbingProgress] = useState<DubbingProgress | null>(null);
  const [dubbingError, setDubbingError] = useState<string | null>(null);
  const [dubbedPreviewUrl, setDubbedPreviewUrl] = useState<string | null>(null);
  const [dubbedMeta, setDubbedMeta] = useState<string>('');
  const dubAbortRef = useRef<AbortController | null>(null);

  // Multi-Provider AI, Dubbing TTS Providers, Ollama Live Discovery & Multimodal Video Director States
  const [aiProviders, setAiProviders] = useState<AiProviderStatus[]>([]);
  const [dubProviders, setDubProviders] = useState<DubProviderStatusInfo[]>([]);
  const [ollamaModels, setOllamaModels] = useState<OllamaModelInfo[]>(RECOMMENDED_OLLAMA_MODELS);
  const [ollamaReachable, setOllamaReachable] = useState(false);
  const [ollamaVia, setOllamaVia] = useState<'browser' | 'server' | 'offline'>('offline');
  const [isLoadingOllamaModels, setIsLoadingOllamaModels] = useState(false);
  const [sceneAnalyses, setSceneAnalyses] = useState<VideoSceneAnalysis[]>([]);
  const [isAnalyzingVideo, setIsAnalyzingVideo] = useState(false);
  const [isGeneratingPlan, setIsGeneratingPlan] = useState(false);
  const [generatedPlan, setGeneratedPlan] = useState<AutoEditPlan | null>(null);
  const [directorError, setDirectorError] = useState<string | null>(null);

  // NeonClipping-Inspired Viral 9:16 Clipper States (persisted per project so found scenes survive menu switches & reloads)
  const [viralCandidates, setViralCandidates] = useState<ViralClipCandidate[]>(() => {
    try {
      const raw = localStorage.getItem(`clipcut_viral_v1_${project.id}`);
      const parsed = raw ? (JSON.parse(raw) as ViralClipCandidate[]) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });
  const viralCandidatesRef = useRef<ViralClipCandidate[]>(viralCandidates);
  viralCandidatesRef.current = viralCandidates;
  const viralHydratedProjectIdRef = useRef<string>(project.id);
  const [isScanningViral, setIsScanningViral] = useState(false);
  const isScanningViralRef = useRef(false);
  const [editQaReport, setEditQaReport] = useState<EditQaReport | null>(null);
  const [viralScanProgress, setViralScanProgress] = useState(0);
  const [viralScanStage, setViralScanStage] = useState('');
  const [viralError, setViralError] = useState<string | null>(null);
  const [viralFeedbackSummary, setViralFeedbackSummary] = useState(() => summarizeFeedback());
  const [viralRatingsCount, setViralRatingsCount] = useState<number>(
    () => getCalibratedWeights('balanced').ratingsCount
  );
  const [chatBusy, setChatBusy] = useState(false);

  useEffect(() => {
    if (viralHydratedProjectIdRef.current !== project.id) {
      viralHydratedProjectIdRef.current = project.id;
      try {
        const raw = localStorage.getItem(`clipcut_viral_v1_${project.id}`);
        const parsed = raw ? (JSON.parse(raw) as ViralClipCandidate[]) : [];
        setViralCandidates(Array.isArray(parsed) ? parsed : []);
      } catch {
        setViralCandidates([]);
      }
      return;
    }
    try {
      if (viralCandidates.length === 0) {
        localStorage.removeItem(`clipcut_viral_v1_${project.id}`);
      } else {
        localStorage.setItem(`clipcut_viral_v1_${project.id}`, JSON.stringify(viralCandidates));
      }
    } catch {
      // ignore storage quota errors
    }
  }, [project.id, viralCandidates]);

  // Harfiyen Vertical Face / Active Speaker Camera Tracking States
  const [isScanningFaceTrack, setIsScanningFaceTrack] = useState(false);
  const [faceTrackProgress, setFaceTrackProgress] = useState(0);
  const faceTrackAbortRef = useRef<AbortController | null>(null);
  const [faceTrackStage, setFaceTrackStage] = useState('');
  const [faceTrackTelemetry, setFaceTrackTelemetry] = useState<FaceScanTelemetry | null>(null);
  const [agentCursor, setAgentCursor] = useState<AgentCursorState | null>(null);
  const agentCursorTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [whisperVadMode, setWhisperVadMode] = useState<'silero' | 'rms'>('silero');
  const cloudProjectsApi = useCloudProjects();
  const aiQuotaApi = useAiQuota();

  // Director Overlay & Periodic Match Scoreboard OCR Highlight Trigger States
  const [directorOverlayEnabled, setDirectorOverlayEnabled] = useState(false);
  const [seekRevision, setSeekRevision] = useState(0);
  const [timelineZoomCmd, setTimelineZoomCmd] = useState<{
    mode: 'fit' | 'in' | 'out';
    pxPerSec?: number;
    rev: number;
  } | null>(null);
  const [directorPanelOpen, setDirectorPanelOpen] = useState(false);
  const [ocrConfig, setOcrConfig] = useState<ScoreboardOcrConfig>({
    enabled: false,
    corner: 'top-left',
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
  const [transcribeTelemetry, setTranscribeTelemetry] = useState<WhisperTelemetry | null>(null);
  const transcribeAbortRef = useRef<AbortController | null>(null);
  const handleCancelTranscribe = useCallback(() => {
    transcribeAbortRef.current?.abort();
  }, []);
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
  const [aiMenuOpen, setAiMenuOpen] = useState(false);
  const [overflowMenuOpen, setOverflowMenuOpen] = useState(false);
  const [stageRatioMenuOpen, setStageRatioMenuOpen] = useState(false);
  const [aiMenuVisionOnly, setAiMenuVisionOnly] = useState(false);
  const computeMenuRef = useRef<HTMLDivElement>(null);
  const projectsMenuRef = useRef<HTMLDivElement>(null);
  const modelMenuRef = useRef<HTMLDivElement>(null);
  const aiMenuRef = useRef<HTMLDivElement>(null);
  const overflowMenuRef = useRef<HTMLDivElement>(null);
  const stageRatioMenuRef = useRef<HTMLDivElement>(null);
  const headerFileInputRef = useRef<HTMLInputElement>(null);
  const clipcutImportRef = useRef<HTMLInputElement>(null);
  const srtStageInputRef = useRef<HTMLInputElement>(null);

  const [isMagicApplying, setIsMagicApplying] = useState(false);
  const [magicSummary, setMagicSummary] = useState<string | null>(null);
  const [magicError, setMagicError] = useState<string | null>(null);

  const [isRendering, setIsRendering] = useState(false);
  const [renderProgress, setRenderProgress] = useState(0);
  const [renderStage, setRenderStage] = useState('');
  const [exportTelemetry, setExportTelemetry] = useState<ExportTelemetry | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportSuccess, setExportSuccess] = useState<string | null>(null);

  const [savedProjects, setSavedProjects] = useState<ProjectState[]>([]);
  const [toast, setToast] = useState<string | null>(null);
  const [stageViewport, setStageViewport] = useState({ width: 0, height: 0 });

  // Refs for real-time compositor, canvas overlays, & Web Audio engine
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const canvasCtxRef = useRef<{ canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null>(null);
  const videoSinkRef = useRef<HTMLDivElement>(null);
  const stageWrapperRef = useRef<HTMLDivElement>(null);
  const stageBoxRef = useRef<HTMLDivElement>(null);
  // Where text and solid layers sit on the frame, as the last paint drew them.
  const layerBoxesRef = useRef<{ boxes: LayerBox[]; width: number; height: number; key: string }>({
    boxes: [],
    width: 0,
    height: 0,
    key: '',
  });
  const [stageLayers, setStageLayers] = useState<{ boxes: LayerBox[]; width: number; height: number }>({
    boxes: [],
    width: 0,
    height: 0,
  });
  const layerDragRef = useRef<{
    target: 'clip' | 'caption';
    mode: 'move' | 'scale';
    clipId: string;
    box: LayerBox;
    startX: number;
    startY: number;
    initX: number;
    initY: number;
    initScale: number;
    initFontSize: number;
    /** Canvas pixels per screen pixel. */
    ratio: number;
    moved: boolean;
  } | null>(null);
  const [layerDragGuides, setLayerDragGuides] = useState<null | { v: boolean; h: boolean }>(null);
  const [captionSelectedOnStage, setCaptionSelectedOnStage] = useState(false);
  const [stageCaptionEditorOpen, setStageCaptionEditorOpen] = useState(false);
  const [hoveredStageBoxId, setHoveredStageBoxId] = useState<string | null>(null);
  const stageLayerOverlayRef = useRef<HTMLDivElement>(null);
  const mediaElementsRef = useRef<Map<string, HTMLVideoElement | HTMLImageElement>>(new Map());
  const audioElementsRef = useRef<Map<string, HTMLAudioElement>>(new Map());
  const decodedAudioBuffersRef = useRef<Map<string, AudioBuffer>>(new Map());
  const webAudioPlayerRef = useRef<WebAudioTimelinePlayer | null>(null);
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
  const isPlayingRef = useRef(false);
  useEffect(() => {
    isPlayingRef.current = isPlaying;
    if (isPlaying) setStageCaptionEditorOpen(false);
  }, [isPlaying]);
  // While paused, React state is the source of truth for the playhead (seeks,
  // project loads); keep the store in step so needle and timecodes agree. While
  // playing, the playback loop writes the store first and state lags behind.
  useEffect(() => {
    if (!isPlaying) playheadStore.setTime(currentTime);
  }, [currentTime, isPlaying]);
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

  // Drag states for interactive Crop Box, Focus Point Pin & Split Compare bar
  const [overlayDrag, setOverlayDrag] = useState<
    | null
    | { kind: 'split' }
    | {
        kind: 'crop-pan';
        startX: number;
        startY: number;
        initFocalX: number;
        initFocalY: number;
        activeOverrideId?: string;
        initNormX?: number;
        initNormY?: number;
      }
    | {
        kind: 'crop-scale';
        startX: number;
        startY: number;
        initZoom: number;
        initFreeW: number;
        initFreeH: number;
        activeOverrideId?: string;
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

  // Sync Light (default) / Dark theme attribute on <html>
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', settings.theme || 'light');
  }, [settings.theme]);

  const openInspectorTab = useCallback((tab: InspectorTab) => {
    setInspectorTab(tab);
    setRightDrawerOpen(true);
  }, []);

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
    if (
      !computeMenuOpen &&
      !projectsMenuOpen &&
      !modelMenuOpen &&
      !aiMenuOpen &&
      !overflowMenuOpen &&
      !stageRatioMenuOpen
    ) {
      return;
    }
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
      if (aiMenuRef.current && !aiMenuRef.current.contains(target)) {
        setAiMenuOpen(false);
      }
      if (overflowMenuRef.current && !overflowMenuRef.current.contains(target)) {
        setOverflowMenuOpen(false);
      }
      if (stageRatioMenuRef.current && !stageRatioMenuRef.current.contains(target)) {
        setStageRatioMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onDocDown);
    return () => window.removeEventListener('mousedown', onDocDown);
  }, [
    computeMenuOpen,
    projectsMenuOpen,
    modelMenuOpen,
    aiMenuOpen,
    overflowMenuOpen,
    stageRatioMenuOpen,
  ]);

  const handleChangeMasterVolume = useCallback((vol: number) => {
    const clamped = Math.max(0, Math.min(1, Number(vol.toFixed(2))));
    setMasterVolume(clamped);
    try {
      localStorage.setItem('clipcut_master_vol', String(clamped));
    } catch {
      // ignore storage quota errors
    }
  }, []);

  const handleChangeComputeDevice = useCallback(
    (mode: ComputeDeviceMode) => {
      handleUpdateSettings({ computeDevice: mode });
      void loadLocalModelEngine().then((engine) => engine.clearLoadedPipelines());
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

  // Fetch multi-provider AI & Dubbing TTS readiness from server proxy
  const refreshAiProviders = useCallback(() => {
    fetch('/api/ai/providers')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data && Array.isArray(data.providers)) {
          setAiProviders(data.providers as AiProviderStatus[]);
        }
      })
      .catch(() => {});
    fetch('/api/tts-providers')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data && Array.isArray(data.providers)) {
          setDubProviders(data.providers as DubProviderStatusInfo[]);
        }
      })
      .catch(() => {});
  }, []);

  const ollamaFetchInFlightRef = useRef(false);
  const ollamaCheckedUrlRef = useRef<{ url: string; reachable: boolean } | null>(null);

  const refreshOllamaModels = useCallback(
    async (force = false) => {
      const targetUrl = (settingsRef.current.ollamaBaseUrl || 'http://127.0.0.1:11434').trim();
      if (ollamaFetchInFlightRef.current) return;
      // Do not retry automatically if this URL was already checked and is unreachable
      if (
        !force &&
        ollamaCheckedUrlRef.current &&
        ollamaCheckedUrlRef.current.url === targetUrl &&
        !ollamaCheckedUrlRef.current.reachable
      ) {
        return;
      }

      ollamaFetchInFlightRef.current = true;
      setIsLoadingOllamaModels(true);
      try {
        const res = await discoverOllamaModels(targetUrl);
        ollamaCheckedUrlRef.current = { url: targetUrl, reachable: res.reachable };
        setOllamaModels(res.models);
        setOllamaReachable(res.reachable);
        setOllamaVia(res.via);
        // If Ollama is connected and has installed models, auto-select an installed model if current selection isn't installed
        if (res.reachable && res.installedCount > 0) {
          const installed = res.models.filter((m) => m.installed);
          const cur = (settingsRef.current.ollamaModel || '').trim().toLowerCase();
          const hasCurrent = installed.some((m) => sameOllamaModel(m.name, cur));
          if (!hasCurrent && installed[0]) {
            const preferred = installed.find((m) => m.supportsVision) ?? installed[0];
            handleUpdateSettings({ ollamaModel: preferred.name });
          }
        }
      } finally {
        ollamaFetchInFlightRef.current = false;
        setIsLoadingOllamaModels(false);
      }
    },
    [handleUpdateSettings]
  );

  const handleManualRefreshOllama = useCallback(() => {
    void refreshOllamaModels(true);
  }, [refreshOllamaModels]);

  useEffect(() => {
    refreshAiProviders();
    void refreshOllamaModels(false);
  }, [refreshAiProviders, refreshOllamaModels]);

  const mediaTrashRef = useRef(new MediaTrash());

  const commitProject = useCallback(
    (updater: (prev: ProjectState) => ProjectState, recordHistory = true) => {
      setProject((prev) => {
        const next = updater(prev);
        if (recordHistory) {
          const lightPrev = stripHeavyDerivedFieldsForHistory(prev);
          setHistoryPast((p) => [...p.slice(-39), lightPrev]);
          setHistoryFuture([]);
        }
        const updated = { ...next, updatedAt: Date.now() };
        projectRef.current = updated;
        return updated;
      });
    },
    []
  );

  const handleUndo = useCallback(() => {
    setHistoryPast((past) => {
      if (past.length === 0) return past;
      const liveDonor = projectRef.current;
      const previous = restoreHeavyDerivedFields(past[past.length - 1], liveDonor);
      setHistoryFuture((f) => [stripHeavyDerivedFieldsForHistory(liveDonor), ...f.slice(0, 39)]);
      projectRef.current = previous;
      setProject(previous);
      return past.slice(0, -1);
    });
  }, []);

  const handleRedo = useCallback(() => {
    setHistoryFuture((future) => {
      if (future.length === 0) return future;
      const liveDonor = projectRef.current;
      const next = restoreHeavyDerivedFields(future[0], liveDonor);
      setHistoryPast((p) => [...p.slice(-39), stripHeavyDerivedFieldsForHistory(liveDonor)]);
      projectRef.current = next;
      setProject(next);
      return future.slice(1);
    });
  }, []);

  const handleRestoreAiCheckpoint = useCallback(
    (checkpoint: ProjectState) => {
      commitProject((liveDonor) => restoreHeavyDerivedFields(checkpoint, liveDonor), true);
      showToast(lang === 'tr' ? 'AI adımı tek tıkla geri alındı.' : 'AI edit rolled back.');
    },
    [commitProject, lang, showToast]
  );

  const handleEmergencyBackupJson = useCallback(() => {
    try {
      const snap = stripHeavyDerivedFieldsForHistory(projectRef.current);
      const blob = new Blob([JSON.stringify(snap, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${(snap.name || 'clipcut_backup').replace(/\s+/g, '_')}_backup.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
    } catch {
      // ignore backup download errors
    }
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
        if (overlayDrag.activeOverrideId && overlayDrag.initNormX != null && overlayDrag.initNormY != null) {
          // Dragging moves video right -> focal target moves left inside source frame
          const nextNormX = Math.max(0.05, Math.min(0.95, Number((overlayDrag.initNormX - dx * 0.35).toFixed(3))));
          const nextNormY = Math.max(0.08, Math.min(0.92, Number((overlayDrag.initNormY - dy * 0.35).toFixed(3))));
          commitProject(
            (prev) => ({
              ...prev,
              cropFrame: {
                ...prev.cropFrame,
                manualOverrides: (prev.cropFrame.manualOverrides || []).map((ov) =>
                  ov.id === overlayDrag.activeOverrideId
                    ? { ...ov, targetNormX: nextNormX, targetNormY: nextNormY, framingMode: 'manual' }
                    : ov
                ),
              },
            }),
            false
          );
        } else {
          const nextX = Math.max(-1, Math.min(1, Number((overlayDrag.initFocalX + dx).toFixed(2))));
          const nextY = Math.max(-1, Math.min(1, Number((overlayDrag.initFocalY + dy).toFixed(2))));
          commitProject(
            (prev) => ({ ...prev, cropFrame: { ...prev.cropFrame, focalX: nextX, focalY: nextY } }),
            false
          );
        }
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
          const nextZoom = Math.max(0.6, Math.min(2.8, Number((overlayDrag.initZoom + delta).toFixed(2))));
          if (overlayDrag.activeOverrideId) {
            commitProject(
              (prev) => ({
                ...prev,
                cropFrame: {
                  ...prev.cropFrame,
                  manualOverrides: (prev.cropFrame.manualOverrides || []).map((ov) =>
                    ov.id === overlayDrag.activeOverrideId ? { ...ov, zoom: nextZoom } : ov
                  ),
                },
              }),
              false
            );
          } else {
            commitProject(
              (prev) => ({ ...prev, cropFrame: { ...prev.cropFrame, zoom: nextZoom } }),
              false
            );
          }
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

  // Autosave Timer (configured in Settings -> Performance & Disk) + Crash-Recovery Snapshot
  useEffect(() => {
    const intervalSec = Math.max(20, settings.autosaveSeconds || 30);
    const id = setInterval(() => {
      // Saving serializes the whole project on the main thread; doing it mid
      // playback caused a hitch every autosave. Playback does not change the
      // project, so the next tick after pausing saves instead.
      if (isPlayingRef.current) return;
      const proj = projectRef.current;
      const hasContent = proj.clips.length > 0 || proj.captions.length > 0;
      if (hasContent) {
        void saveAutosaveSnapshot(proj, assets);
      }
      if (settings.autosaveSeconds && settings.autosaveSeconds > 0 && hasContent) {
        saveLocalProject(proj)
          .then(() => listLocalProjects().then(setSavedProjects))
          .catch(() => {});
      }
    }, intervalSec * 1000);
    return () => clearInterval(id);
  }, [assets, settings.autosaveSeconds]);

  // Close & Clear Active Project (Returns to a clean empty Harfiyen studio)
  const handleCloseAndClearProject = useCallback(
    (customToast?: string) => {
      setIsPlaying(false);
      setPlaybackRate(1);
      mediaElementsRef.current.forEach((el) => {
        if (el instanceof HTMLVideoElement) {
          el.pause();
          el.src = '';
          el.remove();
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
      mediaTrashRef.current.empty();
      mediaElementsRef.current.clear();
      audioElementsRef.current.clear();
      decodedAudioBuffersRef.current.clear();
      webAudioPlayerRef.current?.stopAll(audioCtxRef.current);
      setAssets([]);
      setMountedFolderName(null);
      setSelectedClipId(null);
      setSceneAnalyses([]);
      setGeneratedPlan(null);
      setViralCandidates([]);
      setTranscribeError(null);
      setCropOverlayOpen(false);
      setSplitCompare(false);
      setHistoryPast([]);
      setHistoryFuture([]);
      setProject(createEmptyProject(lang));
      currentTimeRef.current = 0;
      playheadStore.reset();
      setCurrentTime(0);
      setForceRenderTick((v) => v + 1);
      void clearAutosaveSnapshot();
      showToast(
        customToast ??
          (lang === 'tr'
            ? 'Proje kapatıldı ve çalışma alanı temizlendi.'
            : 'Project closed and workspace cleared.')
      );
    },
    [assets, lang, showToast]
  );

  // Clean Boot (ZERO mock data — load saved local projects list & check crash-recovery snapshot)
  useEffect(() => {
    void purgeTrashedMedia();
    listLocalProjects()
      .then((rows) => setSavedProjects(rows.map((r) => normalizeLoadedProject(r, 'tr'))))
      .catch(() => {});
    loadAutosaveSnapshot()
      .then((snap) => {
        if (snap && (snap.project.clips.length > 0 || snap.project.captions.length > 0)) {
          setRecoverySnapshot(snap);
        }
      })
      .catch(() => {});
  }, []);

  // Rebind a File to an existing assetId (used by both persistent mediaVault hydration & manual relink)
  const bindFileToExistingAssetId = useCallback(
    async (assetId: string, file: File, fallbackMeta?: Partial<MediaAsset>): Promise<MediaAsset | null> => {
      const url = URL.createObjectURL(file);
      const isVideo =
        fallbackMeta?.type === 'video' ||
        file.type.startsWith('video/') ||
        /\.(mp4|mov|webm|mkv|mxf)$/i.test(file.name);
      const isAudio =
        fallbackMeta?.type === 'audio' ||
        file.type.startsWith('audio/') ||
        /\.(mp3|wav|m4a|ogg|flac)$/i.test(file.name);

      if (isVideo) {
        const video = document.createElement('video');
        video.src = url;
        video.preload = 'auto';
        video.muted = false;
        video.playsInline = true;
        video.disablePictureInPicture = true;
        video.className = 'w-px h-px block';
        videoSinkRef.current?.appendChild(video);
        await new Promise<void>((resolve) => {
          video.onloadedmetadata = () => resolve();
          video.onerror = () => resolve();
        });
        mediaElementsRef.current.set(assetId, video);
        const { peaks, audioBuffer } = await extractWaveformPeaks(file, 64);
        if (audioBuffer) {
          decodedAudioBuffersRef.current.set(assetId, audioBuffer);
          (await loadLocalModelEngine()).cacheDecodedAudioBuffer16k(assetId, audioBuffer, url);
        }
        if (peaks.some((p) => p > 0.004)) {
          const linkedAudio = new Audio(url);
          linkedAudio.preload = 'auto';
          audioElementsRef.current.set(assetId, linkedAudio);
        }
        return {
          id: assetId,
          name: file.name,
          type: 'video',
          origin: 'uploaded',
          url,
          duration: Number.isFinite(video.duration) && video.duration > 0 ? video.duration : fallbackMeta?.duration || 8,
          width: video.videoWidth || fallbackMeta?.width || 1920,
          height: video.videoHeight || fallbackMeta?.height || 1080,
          sizeBytes: file.size,
          waveform: peaks.length ? peaks : fallbackMeta?.waveform || [],
          thumbnailUrl: fallbackMeta?.thumbnailUrl,
          file,
        };
      }

      if (isAudio) {
        const audio = new Audio(url);
        audio.preload = 'auto';
        audioElementsRef.current.set(assetId, audio);
        const { peaks, duration, audioBuffer } = await extractWaveformPeaks(file, 96);
        if (audioBuffer) {
          decodedAudioBuffersRef.current.set(assetId, audioBuffer);
          (await loadLocalModelEngine()).cacheDecodedAudioBuffer16k(assetId, audioBuffer, url);
        }
        return {
          id: assetId,
          name: file.name,
          type: 'audio',
          origin: 'uploaded',
          url,
          duration: duration > 0 ? duration : fallbackMeta?.duration || 10,
          width: 0,
          height: 0,
          sizeBytes: file.size,
          waveform: peaks.length ? peaks : fallbackMeta?.waveform || [],
          file,
        };
      }

      if (file.type.startsWith('image/') || fallbackMeta?.type === 'image') {
        const img = new Image();
        img.src = url;
        await new Promise<void>((resolve) => {
          img.onload = () => resolve();
          img.onerror = () => resolve();
        });
        mediaElementsRef.current.set(assetId, img);
        return {
          id: assetId,
          name: file.name,
          type: 'image',
          origin: 'uploaded',
          url,
          duration: fallbackMeta?.duration || 5,
          width: img.naturalWidth || fallbackMeta?.width || 1920,
          height: img.naturalHeight || fallbackMeta?.height || 1080,
          sizeBytes: file.size,
          waveform: [],
          thumbnailUrl: url,
          file,
        };
      }

      URL.revokeObjectURL(url);
      return null;
    },
    []
  );

  // Hydrate missing timeline media from OPFS/IndexedDB media vault automatically when a project is loaded
  const hydrateProjectMediaFromVault = useCallback(
    async (targetProject: ProjectState, manifest?: AutosaveRecord['assetManifest']) => {
      const neededIds = Array.from(
        new Set(
          targetProject.clips
            .filter((c) => c.type === 'video' || c.type === 'audio' || c.type === 'image')
            .map((c) => c.assetId)
            .filter((id) => !mediaElementsRef.current.has(id) && !audioElementsRef.current.has(id))
        )
      );
      if (neededIds.length === 0) return 0;

      const manifestById = new Map((manifest ?? []).map((m) => [m.id, m]));
      const hydrated: MediaAsset[] = [];
      for (const id of neededIds) {
        const file = await loadMediaFromVault(id);
        if (!file) continue;
        const meta = manifestById.get(id);
        const bound = await bindFileToExistingAssetId(id, file, meta);
        if (bound) hydrated.push(bound);
      }

      if (hydrated.length > 0) {
        // Already in the vault: no need to write them back.
        for (const h of hydrated) vaultedAssetIdsRef.current.add(h.id);
        setAssets((prev) => {
          const byId = new Map(prev.map((a) => [a.id, a]));
          for (const h of hydrated) byId.set(h.id, h);
          return Array.from(byId.values());
        });
        setForceRenderTick((v) => v + 1);
      }
      return hydrated.length;
    },
    [bindFileToExistingAssetId]
  );

  // Every media file the project can use is kept in the vault, the generated
  // ones too (dubs, voice-overs, music, microphone takes), so a reload or a
  // restored project finds them instead of asking for the file again.
  useEffect(() => {
    for (const a of assets) {
      if (!a.file || a.type === 'subtitle' || vaultedAssetIdsRef.current.has(a.id)) continue;
      vaultedAssetIdsRef.current.add(a.id);
      void saveMediaToVault(a.id, a.file, { name: a.name, mimeType: a.file.type || undefined }).then((ok) => {
        if (!ok) vaultedAssetIdsRef.current.delete(a.id);
      });
    }
  }, [assets]);

  // Automatically hydrate media vault assets whenever a saved/imported project is opened
  useEffect(() => {
    if (project.clips.length > 0) {
      void hydrateProjectMediaFromVault(projectRef.current);
    }
  }, [project.id, hydrateProjectMediaFromVault]);

  // Detect any media clips on the timeline whose backing media file is offline
  const missingMediaAssets = useMemo(() => {
    const missingMap = new Map<string, { id: string; name: string; sizeBytes?: number; type: MediaAsset['type'] }>();
    for (const clip of project.clips) {
      if (clip.type !== 'video' && clip.type !== 'audio' && clip.type !== 'image') continue;
      const hasEl =
        mediaElementsRef.current.has(clip.assetId) || audioElementsRef.current.has(clip.assetId);
      if (hasEl) continue;
      if (!missingMap.has(clip.assetId)) {
        const existing = assetsMap.get(clip.assetId);
        missingMap.set(clip.assetId, {
          id: clip.assetId,
          name: existing?.name || clip.name,
          sizeBytes: existing?.sizeBytes,
          type: clip.type,
        });
      }
    }
    return Array.from(missingMap.values());
  }, [assetsMap, project.clips, forceRenderTick]);

  // Manual Relink handler for offline media clips
  const handleRelinkFiles = useCallback(
    async (fileList: FileList | File[]) => {
      const files = Array.from(fileList);
      if (files.length === 0 || missingMediaAssets.length === 0) return;

      const matches = matchFilesToMissingAssets(missingMediaAssets, files);
      const relinked: MediaAsset[] = [];

      for (const [assetId, file] of matches.entries()) {
        const meta = missingMediaAssets.find((m) => m.id === assetId);
        const bound = await bindFileToExistingAssetId(assetId, file, meta);
        if (bound) {
          relinked.push(bound);
          vaultedAssetIdsRef.current.add(assetId);
          void saveMediaToVault(assetId, file, { name: file.name, mimeType: file.type });
        }
      }

      if (relinked.length > 0) {
        setAssets((prev) => {
          const byId = new Map(prev.map((a) => [a.id, a]));
          for (const item of relinked) byId.set(item.id, item);
          return Array.from(byId.values());
        });
        setForceRenderTick((v) => v + 1);
        showToast(
          lang === 'tr'
            ? `${relinked.length} kayıp medya yeniden bağlandı ve kasaya kaydedildi.`
            : `Relinked ${relinked.length} missing media file(s) and saved to vault.`
        );
      } else {
        showToast(
          lang === 'tr'
            ? 'Seçilen dosyalar kayıp medya adlarıyla eşleşmedi.'
            : 'Selected files did not match the missing media filenames.'
        );
      }
    },
    [bindFileToExistingAssetId, lang, missingMediaAssets, showToast]
  );

  const handleRestoreRecoverySnapshot = useCallback(async () => {
    if (!recoverySnapshot) return;
    const normalized = normalizeLoadedProject(recoverySnapshot.project, lang);
    commitProject(() => normalized, false);
    setRecoverySnapshot(null);
    const hydratedCount = await hydrateProjectMediaFromVault(normalized, recoverySnapshot.assetManifest);
    showToast(
      lang === 'tr'
        ? hydratedCount > 0
          ? `Proje ve ${hydratedCount} medya dosyası kurtarıldı.`
          : 'Kurtarma kaydı yüklendi. Eksik medya varsa üstten bağlayabilirsiniz.'
        : hydratedCount > 0
          ? `Recovered project and ${hydratedCount} media file(s).`
          : 'Recovered project snapshot. Relink any offline media from the banner.'
    );
  }, [commitProject, hydrateProjectMediaFromVault, lang, recoverySnapshot, showToast]);

  // Import Local Files (Video, Audio, Image)
  const handleImportFiles = useCallback(
    async (fileList: FileList | File[]) => {
      const files = Array.from(fileList);
      const added: MediaAsset[] = [];

      for (const file of files) {
        const importAdvisory = assessMediaImportMemoryRisk(file);
        if (importAdvisory) {
          showToast(
            lang === 'tr'
              ? `${importAdvisory.titleTr}: ${importAdvisory.detailTr}`
              : `${importAdvisory.titleEn}: ${importAdvisory.detailEn}`
          );
        }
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
          video.disablePictureInPicture = true;
          video.className = 'w-px h-px block';
          videoSinkRef.current?.appendChild(video);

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
          const { peaks, audioBuffer: importedVideoAudio } = await extractWaveformPeaks(file, 64);
          if (importedVideoAudio) {
            decodedAudioBuffersRef.current.set(id, importedVideoAudio);
            (await loadLocalModelEngine()).cacheDecodedAudioBuffer16k(id, importedVideoAudio, url);
          }
          if (peaks.some((p) => p > 0.004)) {
            const linkedAudio = new Audio(url);
            linkedAudio.preload = 'auto';
            audioElementsRef.current.set(id, linkedAudio);
          }

          added.push({
            id,
            name: file.name,
            type: 'video',
            origin: 'uploaded',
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
          const { peaks, duration, audioBuffer: importedAudioBuf } = await extractWaveformPeaks(file, 96);
          if (importedAudioBuf) {
            decodedAudioBuffersRef.current.set(id, importedAudioBuf);
            (await loadLocalModelEngine()).cacheDecodedAudioBuffer16k(id, importedAudioBuf, url);
          }
          added.push({
            id,
            name: file.name,
            type: 'audio',
            origin: 'uploaded',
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
            origin: 'uploaded',
            url,
            duration: 5,
            width: img.naturalWidth || 1920,
            height: img.naturalHeight || 1080,
            sizeBytes: file.size,
            waveform: [],
            thumbnailUrl: url,
            file,
          });
        } else if (/\.(srt|vtt)$/i.test(file.name)) {
          try {
            const buf = await file.arrayBuffer();
            const parsed = parseSrtOrVttBuffer(buf, projectRef.current.captionStyle.customProfanity);
            if (parsed.words.length > 0) {
              const lastEnd = parsed.words.reduce((max, w) => Math.max(max, w.endTime), 0);
              const subFmt: 'srt' | 'vtt' = /\.vtt$/i.test(file.name) ? 'vtt' : 'srt';
              added.push({
                id,
                name: file.name,
                type: 'subtitle',
                origin: 'uploaded',
                url,
                duration: Math.max(1, Number(lastEnd.toFixed(2))),
                width: 0,
                height: 0,
                sizeBytes: file.size,
                waveform: [],
                subtitleTrack: 'T1',
                subtitleFormat: subFmt,
                subtitleLang: settings.transcriptionLang,
                subtitleWords: parsed.words,
                subtitleSpeakers: parsed.speakers,
                file,
              });
              commitProject((prev) => ({
                ...prev,
                captions: parsed.words,
                speakers: parsed.speakers.length > 0 ? parsed.speakers : (prev.speakers ?? []),
                captionStyle: { ...prev.captionStyle, showCaptions: true },
              }));
            } else {
              URL.revokeObjectURL(url);
            }
          } catch {
            URL.revokeObjectURL(url);
          }
        }
      }

      if (added.length > 0) {
        // The vault effect stores the new files in the background for reload recovery.
        setAssets((prev) => [...added, ...prev]);

        // Extract multi-frame timeline filmstrip thumbnails in background (isolated video probe)
        for (const a of added) {
          if (a.type === 'video' && a.url && a.duration > 0) {
            void extractVideoFilmstrip({
              url: a.url,
              duration: a.duration,
              onBatch: (frames) => {
                setAssets((prev) =>
                  prev.map((item) =>
                    item.id === a.id
                      ? {
                          ...item,
                          filmstrip: frames,
                          thumbnailUrl: item.thumbnailUrl || frames[0]?.url,
                        }
                      : item
                  )
                );
              },
            });
          }
        }

        const mediaAdded = added.filter(
          (a): a is MediaAsset & { type: 'video' | 'audio' | 'image' } => a.type !== 'subtitle'
        );

        // Auto-place imported media on an empty timeline at 00:00:00 (transfer Video -> V1 and embedded Audio -> A1 as linked layers)
        if (projectRef.current.clips.length === 0 && mediaAdded.length > 0) {
          const placedClips: TimelineClip[] = [];
          let vCursor = 0;
          let aCursor = 0;
          for (const a of mediaAdded) {
            const hasEmbeddedAudio =
              a.type === 'video' && a.waveform.some((p) => p > 0.004);
            const linkGroupId = hasEmbeddedAudio
              ? `lnk_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
              : undefined;
            const trId = a.type === 'audio' ? 'A1' : 'V1';
            const st = a.type === 'audio' ? aCursor : vCursor;
            placedClips.push({
              id: `clip_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              assetId: a.id,
              trackId: trId,
              linkGroupId,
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
                linkGroupId,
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
          const firstBase = mediaAdded[0].name.replace(/\.[^.]+$/, '');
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
              ? `"${mediaAdded[0].name}" video ve ses katmanlarıyla zaman çizelgesine aktarıldı.`
              : `Opened "${mediaAdded[0].name}" with video & audio layers on timeline.`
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
    [commitProject, lang, settings.transcriptionLang, showToast]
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

  const registerSubtitleAsset = useCallback(
    (params: {
      name: string;
      track: 'T1' | 'T2';
      origin: 'uploaded' | 'generated';
      langCode?: string;
      words: CaptionWord[];
      speakers?: SpeakerProfile[];
      format?: 'srt' | 'vtt';
      existingFile?: File;
      /** The words on the clock of the media file they transcribe. */
      source?: { assetId: string; words: CaptionWord[] };
    }) => {
      if (params.words.length === 0) return;
      const lastEnd = params.words.reduce((max, w) => Math.max(max, w.endTime), 0);
      const subFormat: 'srt' | 'vtt' =
        params.format ?? (params.existingFile && /\.vtt$/i.test(params.existingFile.name) ? 'vtt' : 'srt');
      const hasExt = /\.(srt|vtt)$/i.test(params.name);
      const fileName = hasExt ? params.name : `${params.name}.${subFormat}`;

      let file: File;
      if (params.existingFile) {
        file = params.existingFile;
      } else {
        const capStyle = projectRef.current.captionStyle;
        const exportSpeakers =
          capStyle.showSpeakerNames === true
            ? (params.speakers ?? projectRef.current.speakers ?? [])
            : [];
        const serialized =
          subFormat === 'vtt'
            ? exportToVTT(
                params.words,
                subtitleGroupingFor(capStyle),
                capStyle.censorMode,
                exportSpeakers
              )
            : exportToSRT(
                params.words,
                subtitleGroupingFor(capStyle),
                capStyle.censorMode,
                exportSpeakers
              );
        const mime = subFormat === 'vtt' ? 'text/vtt;charset=utf-8' : 'application/x-subrip;charset=utf-8';
        file = new File([serialized], fileName, { type: mime });
      }
      const url = URL.createObjectURL(file);

      const subAsset: MediaAsset = {
        id: `asset_sub_${params.track.toLowerCase()}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name: fileName,
        type: 'subtitle',
        origin: params.origin,
        url,
        duration: Math.max(1, Number(lastEnd.toFixed(2))),
        width: 0,
        height: 0,
        sizeBytes: file.size,
        waveform: [],
        subtitleTrack: params.track,
        subtitleFormat: subFormat,
        subtitleLang: params.langCode,
        subtitleWords: params.words,
        subtitleSpeakers: params.speakers,
        ...(params.source && params.source.words.length > 0 ? { subtitleSource: params.source } : {}),
        file,
      };
      setAssets((prev) => [subAsset, ...prev]);
    },
    []
  );

  const handleRegisterGeneratedAudio = useCallback(
    async (payload: { blob: Blob; title: string }): Promise<MediaAsset | null> => {
      const mimeType = payload.blob.type || 'audio/wav';
      const file = new File([payload.blob], payload.title, { type: mimeType });
      const url = URL.createObjectURL(payload.blob);
      const audio = new Audio(url);
      audio.preload = 'auto';

      const assetId = `asset_ai_aud_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      audioElementsRef.current.set(assetId, audio);
      const { peaks, duration } = await extractWaveformPeaks(file, 96);
      const finalDuration = Math.max(0.5, duration || 3);

      const newAsset: MediaAsset = {
        id: assetId,
        name: payload.title,
        type: 'audio',
        origin: 'generated',
        url,
        duration: finalDuration,
        width: 0,
        height: 0,
        sizeBytes: file.size,
        waveform: peaks,
        file,
      };
      setAssets((prev) => [newAsset, ...prev]);
      showToast(
        lang === 'tr'
          ? `"${payload.title}" Medya havuzuna eklendi — zaman çizelgesine sürükleyebilirsiniz.`
          : `"${payload.title}" saved to Media — drag onto timeline anytime.`
      );
      return newAsset;
    },
    [lang, showToast]
  );

  const handleAddAssetToTimeline = useCallback(
    (asset: MediaAsset) => {
      if (asset.type === 'subtitle') {
        const words = subtitleWordsOnTimeline(asset, projectRef.current.clips);
        if (words.length === 0) {
          showToast(
            lang === 'tr'
              ? 'Bu altyazı materyalinde kelime verisi bulunamadı.'
              : 'No subtitle words found in this asset.'
          );
          return;
        }
        const track = asset.subtitleTrack ?? 'T1';
        commitProject((prev) => ({
          ...prev,
          captions: track === 'T1' ? words : prev.captions,
          translatedCaptions: track === 'T2' ? words : prev.translatedCaptions,
          speakers:
            track === 'T1' && asset.subtitleSpeakers && asset.subtitleSpeakers.length > 0
              ? asset.subtitleSpeakers
              : (prev.speakers ?? []),
          captionStyle: {
            ...prev.captionStyle,
            showCaptions: true,
            displayMode:
              track === 'T2' && prev.captionStyle.displayMode === 'original'
                ? 'dual'
                : prev.captionStyle.displayMode,
          },
        }));
        showToast(
          lang === 'tr'
            ? `"${asset.name}" ${track} altyazı kanalına eklendi (${words.length} kelime).`
            : `Added "${asset.name}" to ${track} subtitle lane (${words.length} words).`
        );
        return;
      }

      const clipKind: 'video' | 'audio' | 'image' = asset.type;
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

        const { trackId: targetTrackId, startTime: endOfTrack } = placeAddedMedia(
          { tracks: prev.tracks, clips: baseClips },
          { id: asset.id, type: clipKind }
        );
        const hasEmbeddedAudio =
          clipKind === 'video' && asset.waveform.some((p) => p > 0.004);
        const linkGroupId = hasEmbeddedAudio
          ? `lnk_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
          : undefined;
        const newClip: TimelineClip = {
          id: `clip_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          assetId: asset.id,
          trackId: targetTrackId,
          linkGroupId,
          name: asset.name,
          type: clipKind,
          startTime: endOfTrack,
          duration: asset.duration,
          sourceOffset: 0,
          sourceDuration: asset.duration,
          color:
            clipKind !== 'audio' && stagePreviewFilterId !== 'natural'
              ? buildColorGradeFromPreset(stagePreviewFilterId, stagePreviewFilterStrength)
              : { ...DEFAULT_COLOR_GRADE },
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
            linkGroupId,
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

  // ClipCut Text & Solid Color Layer Generators
  const handleAddTextLayer = useCallback(
    (customText?: string, atTimeSec?: number) => {
      commitProject((prev) => {
        const overlayTrack =
          prev.tracks.find((tr) => tr.type === 'video' && tr.id !== 'V1') ??
          prev.tracks.find((tr) => tr.type === 'video');
        const trackId = overlayTrack?.id ?? 'V2';
        const startPos = Number((atTimeSec ?? currentTimeRef.current).toFixed(2));
        const newClip: TimelineClip = {
          id: `clip_txt_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
          assetId: '',
          trackId,
          name: customText || (lang === 'tr' ? 'Başlık Katmanı' : 'Title Layer'),
          type: 'text',
          startTime: startPos,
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
    (customColor?: string, atTimeSec?: number) => {
      commitProject((prev) => {
        const overlayTrack =
          prev.tracks.find((tr) => tr.type === 'video' && tr.id !== 'V1') ??
          prev.tracks.find((tr) => tr.type === 'video');
        const trackId = overlayTrack?.id ?? 'V2';
        const startPos = Number((atTimeSec ?? currentTimeRef.current).toFixed(2));
        const newClip: TimelineClip = {
          id: `clip_sol_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
          assetId: '',
          trackId,
          name: lang === 'tr' ? 'Düz Renk Katmanı' : 'Solid Color Layer',
          type: 'solid',
          startTime: startPos,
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

  const handleDropAssetOnTimeline = useCallback(
    (assetId: string, dropTimeSec: number, targetTrackId?: string) => {
      const asset = assets.find((a) => a.id === assetId);
      if (!asset) return;
      const safeDropTime = Math.max(0, Number(dropTimeSec.toFixed(2)));

      if (asset.type === 'subtitle') {
        const rawWords = subtitleWordsOnTimeline(asset, projectRef.current.clips);
        if (rawWords.length === 0) {
          showToast(
            lang === 'tr'
              ? 'Bu altyazı materyalinde kelime verisi bulunamadı.'
              : 'No subtitle words found in this asset.'
          );
          return;
        }
        const targetTrackObj = projectRef.current.tracks.find((tr) => tr.id === targetTrackId);
        const track: 'T1' | 'T2' =
          targetTrackObj?.type === 'translation'
            ? 'T2'
            : targetTrackObj?.type === 'caption'
              ? 'T1'
              : (asset.subtitleTrack ?? 'T1');

        const firstStart = rawWords[0]?.startTime ?? 0;
        // A subtitle tied to its video lands on that video wherever it is dropped.
        const shouldShift = safeDropTime > 0.35 && !asset.subtitleSource;
        const delta = shouldShift ? safeDropTime - firstStart : 0;
        const placedWords: CaptionWord[] = rawWords.map((w, idx) => ({
          ...w,
          id: `w_drop_${Date.now()}_${idx}`,
          startTime: Math.max(0, Number((w.startTime + delta).toFixed(2))),
          endTime: Math.max(0.08, Number((w.endTime + delta).toFixed(2))),
        }));

        commitProject((prev) => ({
          ...prev,
          captions: track === 'T1' ? placedWords : prev.captions,
          translatedCaptions: track === 'T2' ? placedWords : prev.translatedCaptions,
          speakers:
            track === 'T1' && asset.subtitleSpeakers && asset.subtitleSpeakers.length > 0
              ? asset.subtitleSpeakers
              : (prev.speakers ?? []),
          captionStyle: {
            ...prev.captionStyle,
            showCaptions: true,
            displayMode:
              track === 'T2' && prev.captionStyle.displayMode === 'original'
                ? 'dual'
                : prev.captionStyle.displayMode,
          },
        }));
        showToast(
          lang === 'tr'
            ? `"${asset.name}" ${track} kanalına ${shouldShift ? `${safeDropTime.toFixed(1)}s konumundan ` : ''}bırakıldı (${placedWords.length} kelime).`
            : `Dropped "${asset.name}" onto ${track}${shouldShift ? ` at ${safeDropTime.toFixed(1)}s` : ''} (${placedWords.length} words).`
        );
        return;
      }

      const clipKind: 'video' | 'audio' | 'image' = asset.type;
      const desiredTrackType = clipKind === 'audio' ? 'audio' : 'video';
      const hoveredTrack = projectRef.current.tracks.find(
        (tr) => tr.id === targetTrackId && tr.type === desiredTrackType && !tr.locked
      );
      const desiredTrackId = hoveredTrack?.id ?? (desiredTrackType === 'audio' ? 'A1' : 'V1');
      let finalTrackId = desiredTrackId;

      commitProject((prev) => {
        const isUserAsset = !asset.id.startsWith('asset_demo_');
        const hasOnlyDemoClips =
          prev.clips.length > 0 &&
          prev.clips.every((c) => !c.assetId || c.assetId.startsWith('asset_demo_'));
        const baseClips = isUserAsset && hasOnlyDemoClips ? [] : prev.clips;
        let nextTracks = prev.tracks;

        const mainPlacement = resolveNonOverlappingTrack({
          tracks: nextTracks,
          clips: baseClips,
          desiredTrackId,
          clipType: clipKind,
          startTime: safeDropTime,
          duration: asset.duration,
          allowCreateTrack: true,
        });
        if (mainPlacement.createdTrack) {
          nextTracks = insertTrackInOrder(nextTracks, mainPlacement.createdTrack);
        }
        finalTrackId = mainPlacement.trackId;

        const hasEmbeddedAudio =
          clipKind === 'video' && asset.waveform.some((p) => p > 0.004);
        const linkGroupId = hasEmbeddedAudio
          ? `lnk_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
          : undefined;

        const newClip: TimelineClip = {
          id: `clip_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          assetId: asset.id,
          trackId: finalTrackId,
          linkGroupId,
          name: asset.name,
          type: clipKind,
          startTime: safeDropTime,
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
          const audioPlacement = resolveNonOverlappingTrack({
            tracks: nextTracks,
            clips: [...baseClips, newClip],
            desiredTrackId: 'A1',
            clipType: 'audio',
            startTime: safeDropTime,
            duration: asset.duration,
            allowCreateTrack: true,
          });
          if (audioPlacement.createdTrack) {
            nextTracks = insertTrackInOrder(nextTracks, audioPlacement.createdTrack);
          }
          appendedClips.push({
            id: `clip_aud_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            assetId: asset.id,
            trackId: audioPlacement.trackId,
            linkGroupId,
            name: `${asset.name} (${lang === 'tr' ? 'Ses' : 'Audio'})`,
            type: 'audio',
            startTime: safeDropTime,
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
          tracks: nextTracks,
          clips: [...baseClips, ...appendedClips],
        };
      });

      showToast(
        lang === 'tr'
          ? `"${asset.name}" ${finalTrackId} katmanına (${safeDropTime.toFixed(1)}s) bırakıldı.`
          : `Dropped "${asset.name}" onto ${finalTrackId} at ${safeDropTime.toFixed(1)}s.`
      );
    },
    [assets, commitProject, lang, showToast]
  );

  // Undo brings the timeline clips back; their media comes back with them.
  useLayoutEffect(() => {
    const back = mediaTrashRef.current.takeNeeded(project);
    if (back.length === 0) return;
    for (const entry of back) {
      if (entry.mediaEl) mediaElementsRef.current.set(entry.asset.id, entry.mediaEl);
      if (entry.audioEl) audioElementsRef.current.set(entry.asset.id, entry.audioEl);
    }
    setAssets((prev) => {
      const next = [...prev];
      for (const { asset, index } of back) {
        if (!next.some((a) => a.id === asset.id)) next.splice(Math.min(index, next.length), 0, asset);
      }
      return next;
    });
    setForceRenderTick((v) => v + 1);
  }, [project]);

  const handleDeleteAsset = useCallback(
    (assetId: string) => {
      const target = assets.find((a) => a.id === assetId);
      if (target) {
        mediaTrashRef.current.put({
          asset: target,
          index: assets.indexOf(target),
          mediaEl: mediaElementsRef.current.get(assetId),
          audioEl: audioElementsRef.current.get(assetId),
          deletedFrom: project.updatedAt,
        });
      }
      setAssets((prev) => prev.filter((a) => a.id !== assetId));
      const existingEl = mediaElementsRef.current.get(assetId);
      if (existingEl instanceof HTMLVideoElement) {
        existingEl.pause();
        existingEl.remove();
      }
      mediaElementsRef.current.delete(assetId);
      const existingAud = audioElementsRef.current.get(assetId);
      if (existingAud) {
        existingAud.pause();
      }
      audioElementsRef.current.delete(assetId);
      decodedAudioBuffersRef.current.delete(assetId);
      clearDynamicFilmstripCache(assetId);
      if (target?.type === 'subtitle') {
        const track = target.subtitleTrack ?? 'T1';
        commitProject((prev) => ({
          ...prev,
          captions: track === 'T1' ? [] : prev.captions,
          translatedCaptions: track === 'T2' ? [] : prev.translatedCaptions,
        }));
        showToast(
          lang === 'tr'
            ? `"${target.name}" medya havuzundan ve ${track} kanalından silindi. Geri almak için Ctrl+Z.`
            : `Deleted "${target.name}" from Media and ${track} lane. Ctrl+Z to undo.`
        );
      } else {
        commitProject((prev) => ({
          ...prev,
          clips: prev.clips.filter((c) => c.assetId !== assetId),
        }));
        if (target) {
          showToast(
            lang === 'tr'
              ? `"${target.name}" medya havuzundan ve zaman çizelgesinden silindi. Geri almak için Ctrl+Z.`
              : `Deleted "${target.name}" from Media and timeline. Ctrl+Z to undo.`
          );
        }
      }
    },
    [assets, commitProject, lang, project.updatedAt, showToast]
  );

  // Split clip cleanly into two clips (also splits linked A/V partner together if linked)
  const handleSplitClipAtTime = useCallback(
    (clipId: string, timeSec: number) => {
      commitProject((prev) => {
        const split = splitClipAt(prev.clips, clipId, timeSec);
        if (!split) return prev;
        setSelectedClipId(split.rightId);
        return { ...prev, clips: split.clips };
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

  // Standard Delete OR Ripple Delete (respects linked A/V clip groups)
  const handleDeleteSelectedClip = useCallback(
    (ripple = false) => {
      if (!selectedClipId) return;
      commitProject((prev) => {
        const target = prev.clips.find((c) => c.id === selectedClipId);
        if (!target) return prev;
        const deletedList = target.linkGroupId
          ? prev.clips.filter((c) => c.linkGroupId === target.linkGroupId)
          : [target];
        const deletedIds = new Set(deletedList.map((c) => c.id));
        const remaining = prev.clips.filter((c) => !deletedIds.has(c.id));
        if (!ripple) {
          return { ...prev, clips: remaining };
        }
        const shifted = remaining.map((c) => {
          const matchedDel = deletedList.find(
            (d) => d.trackId === c.trackId && c.startTime >= d.startTime + d.duration - 0.02
          );
          if (matchedDel) {
            return {
              ...c,
              startTime: Math.max(0, Number((c.startTime - matchedDel.duration).toFixed(3))),
            };
          }
          return c;
        });
        return { ...prev, clips: shifted, cropFrame: moveFramingWithClips(prev.cropFrame, prev.clips, shifted) };
      });
      setSelectedClipId(null);
      setSelectedClipIds([]);
      if (ripple) {
        showToast(lang === 'tr' ? 'Klip boşluksuz silindi (Ripple).' : 'Clip ripple-deleted.');
      }
    },
    [commitProject, lang, selectedClipId, showToast]
  );

  // Keep multi-selection pruned to existing clips
  useEffect(() => {
    setSelectedClipIds((prev) => {
      if (prev.length === 0) return prev;
      const existingIds = new Set(project.clips.map((c) => c.id));
      const filtered = prev.filter((id) => existingIds.has(id));
      return filtered.length === prev.length ? prev : filtered;
    });
  }, [project.clips]);

  const handleSelectSingleClip = useCallback((id: string | null) => {
    setSelectedClipId(id);
    setSelectedClipIds(id ? [id] : []);
  }, []);

  const handleSetSelectedClipIds = useCallback((ids: string[]) => {
    const unique = Array.from(new Set(ids));
    setSelectedClipIds(unique);
    setSelectedClipId(unique.length > 0 ? unique[unique.length - 1] : null);
  }, []);

  const handleBatchDeleteCaptionWords = useCallback(
    (captionIds: string[], translatedIds: string[]) => {
      if (captionIds.length === 0 && translatedIds.length === 0) return;
      const capSet = new Set(captionIds);
      const trSet = new Set(translatedIds);
      commitProject((prev) => ({
        ...prev,
        captions:
          capSet.size > 0
            ? prev.captions.filter((w) => !capSet.has(w.id))
            : prev.captions,
        translatedCaptions:
          trSet.size > 0
            ? prev.translatedCaptions.filter((w) => !trSet.has(w.id))
            : prev.translatedCaptions,
      }));
      const total = capSet.size + trSet.size;
      showToast(
        lang === 'tr'
          ? `${total} altyazı segmenti silindi.`
          : `Deleted ${total} subtitle segment(s).`
      );
    },
    [commitProject, lang, showToast]
  );

  const handleBatchToggleCaptionCensor = useCallback(
    (captionIds: string[]) => {
      if (captionIds.length === 0) return;
      const capSet = new Set(captionIds);
      commitProject((prev) => {
        const targets = prev.captions.filter((w) => capSet.has(w.id));
        const allCensored = targets.length > 0 && targets.every((w) => w.censored);
        return {
          ...prev,
          captions: prev.captions.map((w) =>
            capSet.has(w.id) ? { ...w, censored: !allCensored } : w
          ),
        };
      });
      showToast(
        lang === 'tr'
          ? `${captionIds.length} altyazı kelimesinin sansür durumu güncellendi.`
          : `Updated censor state for ${captionIds.length} subtitle word(s).`
      );
    },
    [commitProject, lang, showToast]
  );

  const handleToggleSelectClip = useCallback(
    (id: string) => {
      setSelectedClipIds((prev) => {
        const base = prev.length > 0 ? prev : selectedClipId ? [selectedClipId] : [];
        const exists = base.includes(id);
        const next = exists ? base.filter((x) => x !== id) : [...base, id];
        setSelectedClipId(next.length > 0 ? next[next.length - 1] : null);
        return next;
      });
    },
    [selectedClipId]
  );

  const handleBatchDeleteClips = useCallback(
    (ids: string[], ripple = true) => {
      if (ids.length === 0) return;
      const requested = new Set(ids);
      commitProject((prev) => {
        const deletedList: TimelineClip[] = [];
        const deletedIds = new Set<string>();
        for (const c of prev.clips) {
          if (requested.has(c.id)) {
            const members = c.linkGroupId
              ? prev.clips.filter((m) => m.linkGroupId === c.linkGroupId)
              : [c];
            for (const m of members) {
              if (!deletedIds.has(m.id)) {
                deletedIds.add(m.id);
                deletedList.push(m);
              }
            }
          }
        }
        if (deletedList.length === 0) return prev;
        const remaining = prev.clips.filter((c) => !deletedIds.has(c.id));
        if (!ripple) {
          return { ...prev, clips: remaining };
        }
        const shifted = remaining.map((c) => {
          const shiftSum = deletedList
            .filter((d) => d.trackId === c.trackId && c.startTime >= d.startTime + d.duration - 0.02)
            .reduce((acc, d) => acc + d.duration, 0);
          if (shiftSum > 0) {
            return {
              ...c,
              startTime: Math.max(0, Number((c.startTime - shiftSum).toFixed(3))),
            };
          }
          return c;
        });
        return { ...prev, clips: shifted, cropFrame: moveFramingWithClips(prev.cropFrame, prev.clips, shifted) };
      });
      setSelectedClipId(null);
      setSelectedClipIds([]);
      showToast(
        lang === 'tr'
          ? `${ids.length} klip toplu silindi${ripple ? ' (Ripple)' : ''}.`
          : `Batch deleted ${ids.length} clips${ripple ? ' (Ripple)' : ''}.`
      );
    },
    [commitProject, lang, showToast]
  );

  const handleBatchSetTransition = useCallback(
    (ids: string[], transition: TransitionType, durationSec: number) => {
      if (ids.length === 0) return;
      const targetSet = new Set(ids);
      commitProject((prev) => ({
        ...prev,
        clips: prev.clips.map((c) =>
          targetSet.has(c.id) && c.type !== 'audio'
            ? {
                ...c,
                transitionIn: transition,
                transitionOut: transition,
                transitionDuration: durationSec,
              }
            : c
        ),
      }));
      showToast(
        lang === 'tr'
          ? `${ids.length} klibe geçiş uygulandı.`
          : `Transition applied to ${ids.length} clips.`
      );
    },
    [commitProject, lang, showToast]
  );

  const handleBatchSetSpeed = useCallback(
    (ids: string[], speed: number) => {
      if (ids.length === 0) return;
      const safeSpeed = Math.max(0.25, Math.min(4, speed));
      const targetSet = new Set(ids);
      commitProject((prev) => ({
        ...prev,
        clips: prev.clips.map((c) => {
          if (!targetSet.has(c.id) || (c.type !== 'video' && c.type !== 'audio')) return c;
          const oldSpeed = Math.max(0.1, c.speed || 1);
          const sourceSpan = c.duration * oldSpeed;
          const nextDuration = Math.max(0.25, Number((sourceSpan / safeSpeed).toFixed(3)));
          return {
            ...c,
            speed: safeSpeed,
            duration: nextDuration,
          };
        }),
      }));
      showToast(
        lang === 'tr'
          ? `${ids.length} klibin hızı ${safeSpeed}x yapıldı.`
          : `Set speed of ${ids.length} clips to ${safeSpeed}x.`
      );
    },
    [commitProject, lang, showToast]
  );

  const handleBatchToggleMute = useCallback(
    (ids: string[]) => {
      if (ids.length === 0) return;
      const targetSet = new Set(ids);
      commitProject((prev) => {
        const targets = prev.clips.filter((c) => targetSet.has(c.id));
        const allMuted = targets.length > 0 && targets.every((c) => c.audioMuted);
        return {
          ...prev,
          clips: prev.clips.map((c) =>
            targetSet.has(c.id) ? { ...c, audioMuted: !allMuted } : c
          ),
        };
      });
      showToast(
        lang === 'tr'
          ? `${ids.length} klibin ses durumu güncellendi.`
          : `Updated mute state for ${ids.length} clips.`
      );
    },
    [commitProject, lang, showToast]
  );

  const handleApplyCustomPresetToAllV1 = useCallback(
    (preset: CustomClipPreset) => {
      commitProject((prev) => {
        const v1TrackId =
          prev.tracks.find((tr) => tr.type === 'video' && tr.id === 'V1')?.id ??
          prev.tracks.find((tr) => tr.type === 'video')?.id ??
          'V1';
        return {
          ...prev,
          clips: prev.clips.map((c) =>
            c.trackId === v1TrackId && c.type !== 'audio'
              ? { ...c, ...buildClipPatchFromCustomPreset(preset, c.duration) }
              : c
          ),
        };
      });
      showToast(
        lang === 'tr'
          ? `"${preset.name}" önayarı tüm V1 kliplerine uygulandı.`
          : `Applied "${preset.name}" preset to all V1 clips.`
      );
    },
    [commitProject, lang, showToast]
  );

  const handleApplyClonedRecipe = useCallback(
    (preset: CustomClipPreset) => {
      commitProject((prev) => applyStyleRecipeToProject(prev, preset), true);
      setTimeout(() => {
        setEditQaReport(runEditQaAudit(projectRef.current, lang));
      }, 40);
      showToast(
        lang === 'tr'
          ? `"${preset.name}" referans stili projeye uygulandı.`
          : `Applied "${preset.name}" cloned style to project.`
      );
    },
    [commitProject, lang, showToast]
  );

  const handleRunEditQa = useCallback(() => {
    const report = runEditQaAudit(projectRef.current, lang);
    setEditQaReport(report);
    const issues = report.warnCount + report.failCount;
    showToast(
      issues === 0
        ? lang === 'tr'
          ? `Kurgu denetimi temiz: ${report.passedCount}/${report.items.length} kontrol geçti.`
          : `Edit QA clean: ${report.passedCount}/${report.items.length} checks passed.`
        : lang === 'tr'
          ? `Kurgu denetimi tamamlandı: ${report.failCount} sorun, ${report.warnCount} uyarı bulundu.`
          : `Edit QA complete: ${report.failCount} fail, ${report.warnCount} warn.`
    );
    return report;
  }, [lang, showToast]);

  const handleFixEditQaIssue = useCallback(
    (checkId: EditQaCheckId) => {
      let nextProj: ProjectState | null = null;
      commitProject((prev) => {
        nextProj = applyEditQaFix(prev, checkId);
        return nextProj;
      }, true);
      setTimeout(() => {
        setEditQaReport(runEditQaAudit(nextProj ?? projectRef.current, lang));
      }, 20);
      showToast(lang === 'tr' ? 'Kurgu bulgusu düzeltildi.' : 'Edit QA issue fixed.');
    },
    [commitProject, lang, showToast]
  );

  const handleFixAllEditQa = useCallback(() => {
    let fixedCount = 0;
    let nextReport: EditQaReport | null = null;
    commitProject((prev) => {
      const res = applyAllEditQaFixes(prev, lang);
      fixedCount = res.fixedIds.length;
      nextReport = res.report;
      return res.project;
    }, true);
    setTimeout(() => {
      setEditQaReport(nextReport ?? runEditQaAudit(projectRef.current, lang));
    }, 20);
    showToast(
      lang === 'tr'
        ? `${fixedCount} kurgu bulgusu tek tıkla düzeltildi.`
        : `Fixed ${fixedCount} edit QA issue(s) in one click.`
    );
  }, [commitProject, lang, showToast]);

  const handleChangeAspectRatio = useCallback(
    (ar: AspectRatio) => {
      commitProject((prev) => {
        const rawSource =
          prev.cropFrame.rawFocalTrack && prev.cropFrame.rawFocalTrack.length > 0
            ? prev.cropFrame.rawFocalTrack
            : prev.cropFrame.focalTrack;
        const updatedTrack =
          rawSource.length > 0
            ? thinFocalTrackToEditableKeyframes(
                resmoothFocalTrack(
                  rawSource,
                  prev.cropFrame.trackingSmoothing,
                  prev.cropFrame.smoothingParams,
                  ar
                )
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
    },
    [commitProject]
  );

  // Close Gaps on V1 while keeping linked audio and V2/overlay clips locked in sync
  const handleCloseGaps = useCallback(() => {
    commitProject((prev) => {
      const nextClips = closeTimelineGapsPreservingSync(prev.tracks, prev.clips);
      return {
        ...prev,
        clips: nextClips,
        cropFrame: moveFramingWithClips(prev.cropFrame, prev.clips, nextClips),
      };
    });
    showToast(lang === 'tr' ? 'Boşluklar kapatıldı (üst katmanlar senkron korundu).' : 'Closed gaps while keeping overlays in sync.');
  }, [commitProject, lang, showToast]);

  // Duplicate Selected Clip (and linked A/V partner if linked) right after itself
  const handleDuplicateSelectedClip = useCallback(() => {
    if (!selectedClipId) return;
    commitProject((prev) => {
      const clip = prev.clips.find((c) => c.id === selectedClipId);
      if (!clip) return prev;
      const members = clip.linkGroupId
        ? prev.clips.filter((c) => c.linkGroupId === clip.linkGroupId)
        : [clip];
      const dupLinkGroupId =
        members.length > 1
          ? `lnk_dup_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
          : undefined;
      let primaryCopyId = '';
      const copies: TimelineClip[] = members.map((m) => {
        const id = `clip_dup_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        if (m.id === clip.id) primaryCopyId = id;
        return {
          ...m,
          id,
          linkGroupId: dupLinkGroupId,
          color: { ...m.color },
          transform: { ...m.transform },
          startTime: Number((m.startTime + m.duration).toFixed(3)),
        };
      });
      if (primaryCopyId) setSelectedClipId(primaryCopyId);
      return { ...prev, clips: [...prev.clips, ...copies] };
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
    const { outcome } = detachClipAudio(projectRef.current, selectedClipId);
    if (outcome === 'detached') {
      const target = projectRef.current.clips.find((c) => c.id === selectedClipId);
      const asset = target ? assetsMap.get(target.assetId) : undefined;
      if (asset?.url && !audioElementsRef.current.has(asset.id)) {
        const aud = new Audio(asset.url);
        aud.preload = 'auto';
        audioElementsRef.current.set(asset.id, aud);
      }
    }
    if (outcome === 'detached' || outcome === 'unlinked') {
      commitProject((prev) => detachClipAudio(prev, selectedClipId).project);
    }
    const messages = {
      detached: ['Ses kendi kanalına ayrıldı.', 'Audio detached to its own track.'],
      unlinked: [
        'Bu videonun sesi zaten ayrı bir klipteydi; aralarındaki bağ çözüldü.',
        'This video already had its sound on a separate clip; they are now unlinked.',
      ],
      already_separate: ['Bu klibin sesi zaten ayrı.', "This clip's sound is already separate."],
      no_video: ['Önce zaman çizelgesinde bir video klibi seçin.', 'Select a video clip on the timeline first.'],
    } as const;
    showToast(messages[outcome][lang === 'tr' ? 0 : 1]);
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

  // ClipCut Beat Detection & "Cut to the Beat"
  const handleCutToBeat = useCallback(async () => {
    const tr = lang === 'tr';
    const source = pickBeatSource(projectRef.current.clips, selectedClipId, (id) => Boolean(assetsMap.get(id)?.file));
    const asset = source ? assetsMap.get(source.assetId) : undefined;
    if (!source || !asset?.file) {
      showToast(tr ? 'Ritim analizi için zaman çizelgesine müzik ekleyin.' : 'Add music to the timeline for beat detection.');
      return;
    }

    try {
      const { bpm, beatTimes: sourceBeats } = await detectBeatsFromBlob(asset.file);
      const beatTimes = beatsOnTimeline(sourceBeats, source.clips);
      if (beatTimes.length === 0) {
        showToast(
          tr
            ? `"${asset.name}" içinde belirgin bir ritim bulunamadı, kesim yapılmadı.`
            : `No clear beat found in "${asset.name}"; nothing was cut.`
        );
        return;
      }
      const { cuts } = cutV1OnBeats(projectRef.current.clips, beatTimes);
      commitProject((prev) => ({
        ...prev,
        beatTimes,
        detectedBpm: bpm,
        clips: cutV1OnBeats(prev.clips, beatTimes).clips,
      }));
      if (cuts === 0) {
        showToast(
          tr
            ? `Ritim bulundu (${bpm} BPM) ama V1'de vuruşlara denk gelen kesilecek klip yok.`
            : `Found ${bpm} BPM, but no V1 clip lies under the beats.`
        );
        return;
      }
      const from = source.isVideoSound
        ? tr
          ? 'Müzik klibi olmadığı için videonun kendi sesi kullanıldı'
          : "No music clip, so the video's own sound was used"
        : `"${asset.name}"`;
      showToast(
        tr
          ? `${from}: ${bpm} BPM, V1 ritme göre ${cuts} yerden kesildi.`
          : `${from}: ${bpm} BPM, V1 cut in ${cuts} place(s).`
      );
    } catch {
      showToast(tr ? 'Ritim analizi başarısız oldu.' : 'Beat detection failed.');
    }
  }, [assetsMap, commitProject, lang, selectedClipId, showToast]);

  // Auto balance: speech at the project's loudness target, music well below it, effects untouched
  const handleAutoBalanceAudio = useCallback(async () => {
    const tr = lang === 'tr';
    const targetLufs = projectRef.current.targetLufs;
    const measured: Array<ReturnType<typeof balanceGroups>[number] & { lufs: number }> = [];

    for (const group of balanceGroups(projectRef.current.clips)) {
      const file = assetsMap.get(group.assetId)?.file;
      const buffer =
        decodedAudioBuffersRef.current.get(group.assetId) ??
        (file ? (await extractWaveformPeaks(file, 8).catch(() => null))?.audioBuffer : null);
      if (!buffer) continue;
      const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
      const lufs = measureLufs(channels, buffer.sampleRate, group.ranges);
      if (lufs !== null) measured.push({ ...group, lufs });
    }

    if (measured.length === 0) {
      showToast(tr ? 'Dengelenecek ses klibi bulunamadı.' : 'No audio clips found to balance.');
      return;
    }

    commitProject((prev) => ({ ...prev, clips: applyBalance(prev.clips, measured, targetLufs) }));
    const count = (role: 'speech' | 'music') =>
      measured.filter((g) => g.role === role).reduce((n, g) => n + g.clipIds.length, 0);
    const speech = count('speech');
    const music = count('music');
    showToast(
      speech > 0 && music > 0
        ? tr
          ? `Konuşma ${targetLufs} LUFS'a ayarlandı (${speech} klip), müzik altında tutuldu (${music} klip). Efektlere dokunulmadı.`
          : `Speech set to ${targetLufs} LUFS (${speech} clips), music kept below it (${music} clips). Effects untouched.`
        : tr
          ? `${speech + music} klip ${targetLufs} LUFS hedefine ayarlandı.`
          : `Set ${speech + music} clip(s) to ${targetLufs} LUFS.`
    );
  }, [assetsMap, commitProject, lang, showToast]);

  // ClipCut True Jump Cut Silences (removes gaps > ~0.6s from video, speech audio & captions together)
  const handleJumpCutSilences = useCallback(async (): Promise<string> => {
    const current = projectRef.current;
    if (current.captions.filter((w) => !w.cut).length < 2) {
      const msg =
        lang === 'tr'
          ? 'Sessizlikleri kesmek için önce deşifre oluşturun veya altyazı ekleyin; kesimler konuşulan kelimelerin zamanına göre yapılır.'
          : 'Generate captions first: silences are cut at the gaps between spoken words.';
      showToast(msg);
      return msg;
    }
    // Where the voice really starts and stops, from the audio of the clips
    // being cut; without it the cut follows the word timings and padding only.
    showToast(lang === 'tr' ? 'Konuşma sesi inceleniyor...' : 'Analyzing the speech audio...');
    const energy = await jumpCutEnergyEnvelope(current, assetsMap);
    const result = applyJumpCut(current, { energy, speechAware: true });
    if (!result || result.slicedClipCount === 0) {
      const msg =
        lang === 'tr'
          ? 'Kesilecek video veya ses klibi bulunamadı (kilitli kanallar atlanır).'
          : 'No video or speech audio clip to cut (locked tracks are skipped).';
      showToast(msg);
      return msg;
    }
    if (result.removedSeconds < 0.25) {
      const msg =
        lang === 'tr'
          ? 'Atılacak belirgin sessizlik (0,6 sn üzeri) bulunmadı.'
          : 'No significant silence gaps (>0.6s) detected.';
      showToast(msg);
      return msg;
    }
    commitProject((prev) =>
      prev === current ? result.project : (applyJumpCut(prev, { energy, speechAware: true })?.project ?? prev)
    );
    const rescuedNote =
      result.cutWarnings && result.cutWarnings.length > 0
        ? lang === 'tr'
          ? ` (${result.cutWarnings.length} kesim ucu korunarak yumuşatıldı)`
          : ` (${result.cutWarnings.length} cut edge(s) padded for speech safety)`
        : '';
    const okMsg =
      lang === 'tr'
        ? `Sessizlikler kesildi: ${result.removedSeconds.toFixed(1)} sn çıkarıldı, ${result.keptRanges.length} konuşma parçası timeline'da arka arkaya dizildi${rescuedNote}.`
        : `Silences cut: removed ${result.removedSeconds.toFixed(1)}s, ${result.keptRanges.length} speech pieces closed up on the timeline${rescuedNote}.`;
    showToast(okMsg);
    return okMsg;
  }, [assetsMap, commitProject, lang, showToast]);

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

  const handleUpdateClipsBatch = useCallback(
    (
      patches: Array<{ clipId: string; patch: Partial<TimelineClip> }>,
      recordHistory = true
    ) => {
      if (patches.length === 0) return;
      const patchMap = new Map(patches.map((p) => [p.clipId, p.patch]));
      commitProject(
        (prev) => ({
          ...prev,
          clips: prev.clips.map((c) => {
            const patch = patchMap.get(c.id);
            return patch ? { ...c, ...patch } : c;
          }),
        }),
        recordHistory
      );
    },
    [commitProject]
  );

  const handlePlaceClips = useCallback(
    (moves: ClipPlacementMove[], allowCreateTrack = false, recordHistory = false) => {
      if (moves.length === 0) return;
      commitProject((prev) => {
        const resolved = resolveClipBatchPlacement(
          prev.tracks,
          prev.clips,
          moves,
          allowCreateTrack
        );
        return {
          ...prev,
          tracks: resolved.tracks,
          clips: resolved.clips,
        };
      }, recordHistory);
    },
    [commitProject]
  );

  const handleToggleLinkClip = useCallback(
    (clipId: string) => {
      const target = projectRef.current.clips.find((c) => c.id === clipId);
      if (!target) return;

      if (target.linkGroupId) {
        const groupId = target.linkGroupId;
        commitProject((prev) => ({
          ...prev,
          clips: prev.clips.map((c) =>
            c.linkGroupId === groupId ? { ...c, linkGroupId: undefined } : c
          ),
        }));
        showToast(
          lang === 'tr'
            ? 'Ses & görüntü kilidi çözüldü — artık bağımsız hareket ettirebilirsiniz.'
            : 'Audio & video unlinked — you can now move them independently.'
        );
        return;
      }

      // Find a complementary video/audio clip with the same assetId (prefer closest in time)
      const wantType = target.type === 'audio' ? 'video' : 'audio';
      const candidates = projectRef.current.clips
        .filter(
          (c) =>
            c.id !== target.id &&
            c.type === wantType &&
            c.assetId &&
            c.assetId === target.assetId
        )
        .sort(
          (a, b) =>
            Math.abs(a.startTime - target.startTime) - Math.abs(b.startTime - target.startTime)
        );

      const partner = candidates[0];
      if (!partner) {
        showToast(
          lang === 'tr'
            ? 'Bu kliple eşleşen ses/görüntü katmanı bulunamadı.'
            : 'No matching audio/video layer found to link.'
        );
        return;
      }

      const newGroupId = `lnk_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      commitProject((prev) => ({
        ...prev,
        clips: prev.clips.map((c) =>
          c.id === target.id || c.id === partner.id ? { ...c, linkGroupId: newGroupId } : c
        ),
      }));
      showToast(
        lang === 'tr'
          ? 'Ses ve görüntü tekrar bağlandı (birlikte hareket eder).'
          : 'Audio and video linked together.'
      );
    },
    [commitProject, lang, showToast]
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
      const currentV1 = projectRef.current.clips.filter((c) => c.trackId === 'V1');
      const v1VideoClips = currentV1.filter((c) => c.type === 'video');
      const targetClips = v1VideoClips.length > 0 ? v1VideoClips : currentV1;
      if (targetClips.length === 0) {
        showToast(
          lang === 'tr'
            ? 'V1 kanalında geçiş uygulanacak video klibi bulunamadı.'
            : 'No video clips found on track V1.'
        );
        return;
      }
      const targetIds = new Set(targetClips.map((c) => c.id));
      commitProject((prev) => ({
        ...prev,
        clips: prev.clips.map((c) =>
          targetIds.has(c.id)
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
          ? `Geçiş V1 kanalındaki ${targetIds.size} video klibe uygulandı.`
          : `Transition applied to ${targetIds.size} video clip(s) on track V1.`
      );
    },
    [commitProject, lang, showToast]
  );

  const handleApplyCrossDissolveAllV1 = useCallback(() => {
    handleApplyTransitionToAllV1('cross_dissolve', 'cross_dissolve', 0.45, 'ease_in_out');
  }, [handleApplyTransitionToAllV1]);

  const handleApplyVisualFilterPreset = useCallback(
    (presetId: VisualFilterPresetId, strength = 1, applyAllV1 = false) => {
      setStagePreviewFilterId(presetId);
      setStagePreviewFilterStrength(presetId === 'natural' ? 1 : strength);
      const nextGrade = buildColorGradeFromPreset(presetId, strength);
      const presetMeta = VISUAL_FILTER_PRESETS.find((p) => p.id === presetId);
      const presetLabel = presetMeta
        ? lang === 'tr'
          ? presetMeta.labelTr
          : presetMeta.labelEn
        : presetId;

      if (applyAllV1) {
        const v1Visuals = projectRef.current.clips.filter(
          (c) => c.trackId === 'V1' && c.type !== 'audio'
        );
        if (v1Visuals.length === 0) {
          showToast(
            lang === 'tr'
              ? `"${presetLabel}" önizleme filtresi hazır (eklenecek kliplere uygulanacak).`
              : `"${presetLabel}" preview filter active (will apply to new clips).`
          );
          return;
        }
        const targetIds = new Set(v1Visuals.map((c) => c.id));
        commitProject((prev) => ({
          ...prev,
          clips: prev.clips.map((c) =>
            targetIds.has(c.id) ? { ...c, color: { ...nextGrade } } : c
          ),
        }));
        showToast(
          lang === 'tr'
            ? `"${presetLabel}" filtresi V1 kanalındaki ${targetIds.size} klibe uygulandı.`
            : `Applied "${presetLabel}" filter to ${targetIds.size} clip(s) on track V1.`
        );
        return;
      }

      const proj = projectRef.current;
      const now = currentTimeRef.current;
      const playheadVisual =
        proj.clips.find(
          (c) => c.type !== 'audio' && now >= c.startTime && now < c.startTime + c.duration
        ) ?? null;
      const targetClip =
        (selectedClip && selectedClip.type !== 'audio' ? selectedClip : null) ??
        playheadVisual ??
        proj.clips.find((c) => c.type !== 'audio') ??
        null;

      if (!targetClip) {
        showToast(
          presetId === 'natural'
            ? lang === 'tr'
              ? 'Önizleme filtresi sıfırlandı (Doğal).'
              : 'Preview filter reset to Natural.'
            : lang === 'tr'
              ? `Önizleme filtresi etkin: ${presetLabel}`
              : `Preview filter active: ${presetLabel}`
        );
        return;
      }

      if (targetClip.id !== selectedClipId) setSelectedClipId(targetClip.id);
      handleUpdateClip(targetClip.id, { color: { ...nextGrade } }, true);
      setForceRenderTick((v) => v + 1);
      showToast(
        presetId === 'natural'
          ? lang === 'tr'
            ? 'Görsel filtre sıfırlandı (Doğal).'
            : 'Visual filter reset to Natural.'
          : lang === 'tr'
            ? `Filtre uygulandı: ${presetLabel}`
            : `Filter applied: ${presetLabel}`
      );
    },
    [commitProject, handleUpdateClip, lang, selectedClip, selectedClipId, showToast]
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
    playheadStore.setTime(clamped);
    setCurrentTime(clamped);
    setSeekRevision((n) => n + 1);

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

  // Last pictures of clips that a transition holds under the next one
  const repaintForSeamFrameRef = useRef<() => void>(() => {});
  const [seamFrames] = useState(
    () => new SeamFrameCache(1280, 24, () => repaintForSeamFrameRef.current())
  );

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
      let ctx: CanvasRenderingContext2D | null;
      if (canvasCtxRef.current?.canvas === canvas) {
        ctx = canvasCtxRef.current.ctx;
      } else {
        ctx = canvas.getContext('2d', { alpha: false });
        if (ctx) canvasCtxRef.current = { canvas, ctx };
      }
      if (!ctx) return;
      void seamFrames.prepare(proj.clips, assetsMap, tNow, tNow + SEAM_FRAME_LOOKAHEAD_SEC);
      const layerBoxes: LayerBox[] = [];
      renderStudioFrame({
        layerBoxes,
        seamFrames,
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
        aspectRatio: proj.aspectRatio,
        cropFrame: proj.cropFrame,
        customLuts: customLutsMap,
        matchScorebug: proj.matchScorebug,
        logoOverlay: proj.logoOverlay,
        audioEnergy,
        showFaceTrackingOverlay:
          cropOverlayOpenRef.current && proj.cropFrame.showTrackingOverlay,
        directorOverlay: directorOverlayStateRef.current,
        showSafeMargins,
        previewOnlyGuides: true,
        splitCompare: splitCompareRef.current,
        splitCompareX: splitCompareXRef.current,
      });
      // The player's pick-and-drag layer follows what was drawn; React only
      // hears about it when a layer appears, moves or goes.
      const key = `${res.width}x${res.height}|${layerBoxes
        .map((b) => `${b.clipId}:${Math.round(b.cx)}:${Math.round(b.cy)}:${Math.round(b.w)}:${Math.round(b.h)}:${b.rotation}`)
        .join('|')}`;
      if (key !== layerBoxesRef.current.key) {
        layerBoxesRef.current = { boxes: layerBoxes, width: res.width, height: res.height, key };
        setStageLayers({ boxes: layerBoxes, width: res.width, height: res.height });
      }
    },
    [assetsMap, customLutsMap, seamFrames, showSafeMargins]
  );
  repaintForSeamFrameRef.current = () => {
    if (!isPlayingRef.current) paintCurrentCanvasFrame(currentTimeRef.current, 0.15);
  };

  // Text, solid, and caption layers: click on the player to select, drag to move,
  // pull the corner to resize. Centre guides show only while dragging.
  const handleStageLayerPointerDown = useCallback(
    (e: React.PointerEvent<HTMLElement>, scaleClipId?: string) => {
      const canvas = canvasRef.current;
      const { boxes, width, height } = layerBoxesRef.current;
      if (!canvas || width === 0) return;
      const view = canvasContentRect(canvas.getBoundingClientRect(), width, height);
      const ratio = width / Math.max(1, view.width);
      const x = (e.clientX - view.left) * ratio;
      const y = (e.clientY - view.top) * ratio;
      const box = scaleClipId ? boxes.find((b) => b.clipId === scaleClipId) : hitTestLayerBoxes(boxes, x, y);
      if (!box) {
        setCaptionSelectedOnStage(false);
        setStageCaptionEditorOpen(false);
        return;
      }
      if (box.kind === 'caption' || box.clipId === CAPTION_LAYER_ID) {
        const cs = projectRef.current.captionStyle;
        e.stopPropagation();
        e.preventDefault();
        stageLayerOverlayRef.current?.setPointerCapture?.(e.pointerId);
        setCaptionSelectedOnStage(true);
        setInspectorTab('text');
        layerDragRef.current = {
          target: 'caption',
          mode: scaleClipId ? 'scale' : 'move',
          clipId: CAPTION_LAYER_ID,
          box,
          startX: e.clientX,
          startY: e.clientY,
          initX: cs.positionX ?? 50,
          initY: cs.positionY ?? 80,
          initScale: 1,
          initFontSize: cs.fontSize ?? 54,
          ratio,
          moved: false,
        };
        return;
      }
      const clip = projectRef.current.clips.find((c) => c.id === box.clipId);
      if (!clip) return;
      e.stopPropagation();
      e.preventDefault();
      stageLayerOverlayRef.current?.setPointerCapture?.(e.pointerId);
      setCaptionSelectedOnStage(false);
      setStageCaptionEditorOpen(false);
      setSelectedClipId(clip.id);
      // Its text, colours and animations are under Edit.
      setInspectorTab('edit');
      layerDragRef.current = {
        target: 'clip',
        mode: scaleClipId ? 'scale' : 'move',
        clipId: clip.id,
        box,
        startX: e.clientX,
        startY: e.clientY,
        initX: clip.transform.x,
        initY: clip.transform.y,
        initScale: clip.transform.scale || 1,
        initFontSize: 54,
        ratio,
        moved: false,
      };
    },
    []
  );

  const handleStageLayerPointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const drag = layerDragRef.current;
      if (!drag) return;
      const rawDx = (e.clientX - drag.startX) * drag.ratio;
      const rawDy = (e.clientY - drag.startY) * drag.ratio;
      if (!drag.moved && Math.hypot(rawDx, rawDy) < 2 * drag.ratio) return;
      const { width, height } = layerBoxesRef.current;
      // One undo step for the whole drag: history is recorded on the first move only.
      const first = !drag.moved;
      drag.moved = true;

      if (drag.target === 'caption') {
        if (drag.mode === 'move') {
          const snapped = snapLayerMove(drag.box, rawDx, rawDy, width, height);
          const nextPos = captionPositionFromCanvas(
            drag.box.cx + snapped.dx,
            drag.box.cy + snapped.dy,
            width,
            height
          );
          setLayerDragGuides({ v: snapped.guideV, h: snapped.guideH });
          commitProject(
            (prev) => ({
              ...prev,
              captionStyle: {
                ...prev.captionStyle,
                positionX: nextPos.positionX,
                positionY: nextPos.positionY,
              },
            }),
            first
          );
        } else {
          const startDist = Math.hypot(drag.box.w / 2, drag.box.h / 2);
          const nowDist = Math.hypot(
            Math.max(12, drag.box.w / 2 + rawDx),
            Math.max(12, drag.box.h / 2 + rawDy)
          );
          const nextFontSize = Math.round(
            Math.max(24, Math.min(110, drag.initFontSize * (nowDist / Math.max(1, startDist))))
          );
          setLayerDragGuides({ v: false, h: false });
          commitProject(
            (prev) => ({
              ...prev,
              captionStyle: {
                ...prev.captionStyle,
                fontSize: nextFontSize,
              },
            }),
            first
          );
        }
        return;
      }

      let patch: Partial<TimelineClip['transform']>;
      if (drag.mode === 'move') {
        const snapped = snapLayerMove(drag.box, rawDx, rawDy, width, height);
        const k = layerOffsetScale(projectRef.current.aspectRatio, projectRef.current.cropFrame, width);
        patch = { x: Math.round(drag.initX + snapped.dx / k), y: Math.round(drag.initY + snapped.dy / k) };
        setLayerDragGuides({ v: snapped.guideV, h: snapped.guideH });
      } else {
        const startDist = Math.hypot(drag.box.w / 2, drag.box.h / 2);
        const nowDist = Math.hypot(drag.box.w / 2 + rawDx, drag.box.h / 2 + rawDy);
        const next = Math.max(0.1, Math.min(6, drag.initScale * (nowDist / Math.max(1, startDist))));
        patch = { scale: Number(next.toFixed(3)) };
        setLayerDragGuides({ v: false, h: false });
      }
      commitProject(
        (prev) => ({
          ...prev,
          clips: prev.clips.map((c) => (c.id === drag.clipId ? { ...c, transform: { ...c.transform, ...patch } } : c)),
        }),
        first
      );
    },
    [commitProject]
  );

  const handleStageLayerPointerUp = useCallback((e: React.PointerEvent<HTMLElement>) => {
    const drag = layerDragRef.current;
    if (!drag) return;
    stageLayerOverlayRef.current?.releasePointerCapture?.(e.pointerId);
    layerDragRef.current = null;
    setLayerDragGuides(null);
    // Clean click (no drag) on the caption opens the inline on-stage caption editor
    if (drag.target === 'caption' && drag.mode === 'move' && !drag.moved && projectRef.current.captions.length > 0) {
      setIsPlaying(false);
      setStageCaptionEditorOpen(true);
    }
  }, []);

  const handleStageUpdateCaptionWord = useCallback(
    (wordId: string, patch: CaptionWordPatch) => {
      commitProject((prev) => ({
        ...prev,
        captions: updateCaptionWordInList(prev.captions, wordId, patch),
      }));
    },
    [commitProject]
  );

  const handleStageSplitCaptionWord = useCallback(
    (wordId: string): string | null => {
      let createdId: string | null = null;
      commitProject((prev) => {
        const res = splitCaptionWordInList(prev.captions, wordId);
        createdId = res.secondWordId;
        return { ...prev, captions: res.captions };
      });
      return createdId;
    },
    [commitProject]
  );

  const handleStageMergeCaptionWordWithNext = useCallback(
    (wordId: string) => {
      commitProject((prev) => {
        const res = mergeCaptionWordWithNextInList(prev.captions, wordId);
        return res.merged ? { ...prev, captions: res.captions } : prev;
      });
    },
    [commitProject]
  );

  const handleStageDeleteCaptionWord = useCallback(
    (wordId: string) => {
      commitProject((prev) => ({
        ...prev,
        captions: deleteCaptionWordInList(prev.captions, wordId),
      }));
    },
    [commitProject]
  );

  const handleAutoHighlightKeywords = useCallback(() => {
    const prevProj = projectRef.current;
    const { width, height } = getCanvasResolution(prevProj.aspectRatio, prevProj.cropFrame);
    const locale = detectCaptionLocale(prevProj.captions);
    const { captions: nextCaptions, highlightedCount } = applySmartKeywordHighlights(
      prevProj.captions,
      prevProj.captionStyle,
      width,
      height,
      locale,
      Math.max(1, prevProj.captionStyle.effects?.emphasis?.maxPerLine ?? 1)
    );
    commitProject((prev) => ({
      ...prev,
      captions: nextCaptions,
      captionStyle: {
        ...prev.captionStyle,
        effects: sanitizeCaptionEffects({
          ...prev.captionStyle.effects,
          emphasis: {
            ...(prev.captionStyle.effects?.emphasis ?? { scale: 1.14, emoji: false, maxPerLine: 1 }),
            enabled: true,
            color: prev.captionStyle.effects?.emphasis?.color ?? '#FACC15',
          },
        }),
      },
    }));
    showToast(
      lang === 'tr'
        ? `${highlightedCount} anahtar kelime vurgulandı.`
        : `Highlighted ${highlightedCount} viral keyword(s).`
    );
  }, [commitProject, lang, showToast]);

  const handleClearManualHighlights = useCallback(() => {
    commitProject((prev) => ({
      ...prev,
      captions: clearManualWordHighlights(prev.captions),
    }));
    showToast(
      lang === 'tr' ? 'Kelime vurguları temizlendi.' : 'Cleared manual word highlights.'
    );
  }, [commitProject, lang, showToast]);

  const sfxAssetCacheRef = useRef<Map<string, MediaAsset>>(new Map());

  const ensureViralSfxAsset = useCallback(
    async (preset: ViralSfxPreset): Promise<MediaAsset> => {
      const assetId = `asset_sfx_${preset.id}`;
      const cached = sfxAssetCacheRef.current.get(preset.id);
      if (cached && audioElementsRef.current.has(cached.id)) {
        return cached;
      }
      const existing = assets.find((a) => a.id === assetId);
      if (existing) {
        if (!audioElementsRef.current.has(existing.id) && existing.url) {
          const aud = new Audio(existing.url);
          aud.preload = 'auto';
          audioElementsRef.current.set(existing.id, aud);
        }
        sfxAssetCacheRef.current.set(preset.id, existing);
        return existing;
      }

      // Real internet-sourced SFX streamed through our verified server cache proxy
      if (preset.streamUrl) {
        try {
          const resp = await fetch(preset.streamUrl, { credentials: 'same-origin' });
          if (resp.ok) {
            const blob = await resp.blob();
            const ext = preset.fileName?.split('.').pop()?.toLowerCase() || 'mp3';
            const label = lang === 'tr' ? preset.nameTr : preset.nameEn;
            const fileName = `${label}.${ext}`;
            const file = new File([blob], fileName, { type: blob.type || 'audio/mpeg' });
            const url = URL.createObjectURL(blob);
            const aud = new Audio(url);
            aud.preload = 'auto';
            audioElementsRef.current.set(assetId, aud);

            const extracted = await extractWaveformPeaks(file, 48).catch(() => ({
              peaks: new Array(48).fill(0.5),
              duration: preset.durationSec,
              audioBuffer: null,
            }));
            if (extracted.audioBuffer) {
              decodedAudioBuffersRef.current.set(assetId, extracted.audioBuffer);
            }
            const finalDuration = Math.max(0.15, extracted.duration || preset.durationSec || 1);

            const asset: MediaAsset = {
              id: assetId,
              name: fileName,
              type: 'audio',
              origin: 'generated',
              url,
              duration: finalDuration,
              width: 0,
              height: 0,
              sizeBytes: file.size,
              waveform: extracted.peaks,
              file,
            };
            sfxAssetCacheRef.current.set(preset.id, asset);
            setAssets((prev) => (prev.some((a) => a.id === assetId) ? prev : [asset, ...prev]));
            return asset;
          }
        } catch {
          // Fall back gracefully to offline procedural WAV if network stream is unavailable
        }
      }

      const built = buildSfxWavAssetPayload(preset.id, lang);
      const file = new File([built.blob], built.title, { type: 'audio/wav' });
      const url = URL.createObjectURL(built.blob);
      const aud = new Audio(url);
      aud.preload = 'auto';
      audioElementsRef.current.set(assetId, aud);

      const asset: MediaAsset = {
        id: assetId,
        name: built.title,
        type: 'audio',
        origin: 'generated',
        url,
        duration: built.durationSec,
        width: 0,
        height: 0,
        sizeBytes: file.size,
        waveform: built.waveform,
        file,
      };
      sfxAssetCacheRef.current.set(preset.id, asset);
      setAssets((prev) => (prev.some((a) => a.id === assetId) ? prev : [asset, ...prev]));
      return asset;
    },
    [assets, lang]
  );

  const handlePlaceSfxAtPlayhead = useCallback(
    async (sfxOrId: ViralSfxPreset | string) => {
      const preset =
        typeof sfxOrId === 'string'
          ? VIRAL_SFX_PRESETS.find((p) => p.id === sfxOrId) ?? VIRAL_SFX_PRESETS[0]
          : sfxOrId;
      const asset = await ensureViralSfxAsset(preset);
      const tNow = currentTimeRef.current;
      let placedClipId: string | null = null;
      commitProject((prev) => {
        const res = buildSfxPlacementClips({
          project: prev,
          asset,
          sfx: preset,
          times: [tNow],
          lang,
          allowNearDuplicate: true,
        });
        placedClipId = res.newClips[0]?.id ?? null;
        return {
          ...prev,
          tracks: res.tracks,
          clips: [...prev.clips, ...res.newClips],
        };
      });
      if (placedClipId) setSelectedClipId(placedClipId);
      const label = lang === 'tr' ? preset.nameTr : preset.nameEn;
      showToast(
        preset.category === 'music'
          ? lang === 'tr'
            ? `"${label}" A2 Müzik kanalına eklendi.`
            : `Added "${label}" to A2 Music track.`
          : lang === 'tr'
            ? `"${label}" imleç konumuna eklendi.`
            : `Placed "${label}" at playhead.`
      );
    },
    [commitProject, ensureViralSfxAsset, lang, showToast]
  );

  const handleAutoPlaceSfxOnCuts = useCallback(
    async (sfxOrId: ViralSfxPreset | string) => {
      const preset =
        typeof sfxOrId === 'string'
          ? VIRAL_SFX_PRESETS.find((p) => p.id === sfxOrId) ?? VIRAL_SFX_PRESETS[0]
          : sfxOrId;
      const asset = await ensureViralSfxAsset(preset);
      const cutTimes = collectVideoCutTimes(projectRef.current.clips);
      if (cutTimes.length === 0) {
        await handlePlaceSfxAtPlayhead(preset);
        return;
      }
      let addedCount = 0;
      commitProject((prev) => {
        const res = buildSfxPlacementClips({
          project: prev,
          asset,
          sfx: preset,
          times: cutTimes,
          lang,
        });
        addedCount = res.newClips.length;
        if (addedCount === 0) return prev;
        return {
          ...prev,
          tracks: res.tracks,
          clips: [...prev.clips, ...res.newClips],
        };
      });
      const label = lang === 'tr' ? preset.nameTr : preset.nameEn;
      showToast(
        addedCount > 0
          ? lang === 'tr'
            ? `${addedCount} kesim noktasına "${label}" eklendi.`
            : `Added "${label}" across ${addedCount} cut seam(s).`
          : lang === 'tr'
            ? 'Kesim noktalarında zaten SFX bulunuyor.'
            : 'All cut seams already have SFX placed.'
      );
    },
    [commitProject, ensureViralSfxAsset, handlePlaceSfxAtPlayhead, lang, showToast]
  );

  const handleAutoPlaceSfxOnKeywords = useCallback(
    async (sfxOrId: ViralSfxPreset | string) => {
      const prevProj = projectRef.current;
      if (prevProj.captions.length === 0) {
        showToast(
          lang === 'tr'
            ? 'Önce altyazı oluşturun, ardından vurgulu kelimelere otomatik pop ekleyebilirsiniz.'
            : 'Generate captions first to place pop SFX on viral keywords.'
        );
        return;
      }
      const preset =
        typeof sfxOrId === 'string'
          ? VIRAL_SFX_PRESETS.find((p) => p.id === sfxOrId) ?? VIRAL_SFX_PRESETS[2]
          : sfxOrId;
      const asset = await ensureViralSfxAsset(preset);
      let keywordTimes = collectKeywordPopTimes(prevProj.captions);
      let boostedCaptions = prevProj.captions;
      if (keywordTimes.length === 0) {
        const { width, height } = getCanvasResolution(prevProj.aspectRatio, prevProj.cropFrame);
        const locale = detectCaptionLocale(prevProj.captions);
        const auto = applySmartKeywordHighlights(prevProj.captions, prevProj.captionStyle, width, height, locale, 1);
        boostedCaptions = auto.captions;
        keywordTimes = collectKeywordPopTimes(boostedCaptions);
      }
      if (keywordTimes.length === 0) {
        showToast(
          lang === 'tr'
            ? 'Vurgulanacak uygun anahtar kelime bulunamadı.'
            : 'No keywords found to accent with pop SFX.'
        );
        return;
      }
      let addedCount = 0;
      commitProject((prev) => {
        const res = buildSfxPlacementClips({
          project: prev,
          asset,
          sfx: preset,
          times: keywordTimes,
          lang,
        });
        addedCount = res.newClips.length;
        return {
          ...prev,
          captions: boostedCaptions,
          tracks: res.tracks,
          clips: [...prev.clips, ...res.newClips],
        };
      });
      const label = lang === 'tr' ? preset.nameTr : preset.nameEn;
      showToast(
        addedCount > 0
          ? lang === 'tr'
            ? `${addedCount} anahtar kelimeye "${label}" eklendi.`
            : `Placed "${label}" on ${addedCount} highlighted keyword(s).`
          : lang === 'tr'
            ? 'Vurgulu kelimelerde zaten SFX bulunuyor.'
            : 'Highlighted keywords already have pop SFX.'
      );
    },
    [commitProject, ensureViralSfxAsset, lang, showToast]
  );

  const handleClearSfxTrack = useCallback(() => {
    commitProject((prev) => ({
      ...prev,
      clips: prev.clips.filter((c) => c.trackId !== 'A3'),
    }));
    showToast(lang === 'tr' ? 'SFX kanalındaki tüm efektler temizlendi.' : 'Cleared all SFX track clips.');
  }, [commitProject, lang, showToast]);

  const handleAutoDuckMusic = useCallback(
    (duckLevel = 0.22) => {
      const result = applyAutoDuckMusic(projectRef.current, { duckLevel });
      if (result.duckedCount > 0) {
        commitProject((prev) => applyAutoDuckMusic(prev, { duckLevel }).project);
      }
      showToast(autoDuckMessage(result, lang));
    },
    [commitProject, lang, showToast]
  );

  const handleApplyVoiceClarity = useCallback(
    (preset: 'off' | 'studio' | 'podcast' | 'broadcast') => {
      const voiceIds = new Set(
        projectRef.current.clips
          .filter((c) => (c.type === 'video' && c.trackId === 'V1') || (c.type === 'audio' && c.trackId === 'A1'))
          .map((c) => c.id)
      );
      if (voiceIds.size === 0) {
        showToast(
          lang === 'tr'
            ? 'Ses netliği uygulamak için önce zaman çizelgesine video veya ses ekleyin.'
            : 'Add a video or voice clip to the timeline first.'
        );
        return;
      }
      commitProject((prev) => applyEnhanceSpeech(prev, voiceIds, { enabled: preset !== 'off', preset }));
      showToast(
        preset === 'off'
          ? lang === 'tr'
            ? 'Ses netliği filtresi kapatıldı.'
            : 'Voice clarity preset turned off.'
          : lang === 'tr'
            ? `Ses netliği uygulandı: ${preset === 'studio' ? 'Stüdyo Net' : preset === 'podcast' ? 'Podcast Sıcak' : 'Yayın'}.`
            : `Applied ${preset} voice clarity preset.`
      );
    },
    [commitProject, lang, showToast]
  );

  const audioPolishStats = useMemo(() => {
    const cutCount = collectVideoCutTimes(project.clips).length;
    const keywordCount = collectKeywordPopTimes(project.captions).length;
    const musicClipCount = project.clips.filter(
      (c) => c.type === 'audio' && c.trackId !== 'A3' && (c.trackId !== 'A1' || !c.linkGroupId)
    ).length;
    const sfxClipCount = project.clips.filter((c) => c.trackId === 'A3').length;
    const voiceClip = project.clips.find(
      (c) => (c.type === 'audio' && c.trackId === 'A1') || (c.type === 'video' && c.trackId === 'V1')
    );
    const activeVoiceClarity: 'off' | 'studio' | 'podcast' | 'broadcast' =
      voiceClip?.speechEnhance ?? 'off';
    return { cutCount, keywordCount, musicClipCount, sfxClipCount, activeVoiceClarity };
  }, [project.clips, project.captions]);

  // Real-time Master Playback + Animated Aura Loop (NEVER depends on currentTime or project!)
  const bgModeIsAnimated = ['aura', 'halo', 'horizon', 'ridges'].includes(
    project.captionStyle.bgMode ?? 'video'
  );

  useEffect(() => {
    const shouldLoop = isPlaying || bgModeIsAnimated;
    if (!shouldLoop) return;

    let rafId = 0;
    let lastTs = performance.now();
    let lastAudioCtxTime: number | null = null;
    let lastUiSyncTs = 0;
    let lastActiveV1ClipId: string | null = null;
    const playPending = new WeakSet<HTMLMediaElement>();
    // Which clip last drove each asset's element: a change is a cut seam and
    // must be seeked (or swapped from a warm standby) exactly once per seam.
    const lastVideoClipByAsset = new Map<string, string>();
    const lastAudioClipByAsset = new Map<string, string>();
    // Post-swap / post-seek grace timestamp so newly promoted video decoders
    // warming up .play() never drag or stall the master timeline clock.
    const clipSwapTsByAsset = new Map<string, number>();
    const lastVideoSeekTsByAsset = new Map<string, number>();
    const VIDEO_SWAP_CLOCK_GRACE_MS = 240;
    // Ping-pong standby decoders pre-seeked immediately ahead of upcoming jump-cut seams
    // so cut boundaries swap with zero keyframe stall even near the end of long videos.
    type StandbyVideoSlot = { el: HTMLVideoElement; clipId: string | null; src: string };
    type StandbyAudioSlot = { el: HTMLAudioElement; clipId: string | null; src: string };
    const standbyVideoByAsset = new Map<string, StandbyVideoSlot>();
    const standbyAudioByAsset = new Map<string, StandbyAudioSlot>();
    const wasSeekingSet = new WeakSet<HTMLMediaElement>();
    const seamRampStartMs = new WeakMap<HTMLMediaElement, number>();
    const lazyAudioDecoding = new Set<string>();
    const SEAM_AUDIO_RAMP_MS = 35;
    let lastPaintTs = 0;

    if (!webAudioPlayerRef.current) {
      webAudioPlayerRef.current = new WebAudioTimelinePlayer();
    }
    const webAudioPlayer = webAudioPlayerRef.current;

    // Ensure AudioContext is initialized & running whenever playback starts
    if (isPlaying) {
      ensureBleepAudio();
    }

    // Lightweight per-reference caches so 60Hz ticks don't scan full captions/tracks arrays every frame
    let cachedCaptionsRef: CaptionWord[] | null = null;
    let cachedHasCutWords = false;
    let cachedHasCensoredWords = false;
    let cachedTracksRef: TimelineTrack[] | null = null;
    let cachedTrackById = new Map<string, TimelineTrack>();
    let dubWindows: TimeWindow[] = [];
    let dubWindowsFor: { clips?: TimelineClip[]; track?: DubTrack } = {};
    let cachedHasSoloTrack = false;
    const activeVideoByAsset = new Map<
      string,
      { clip: TimelineClip; local: number; finalVol: number }
    >();
    const activeAudioByAsset = new Map<
      string,
      { clip: TimelineClip; local: number; finalVol: number }
    >();
    const activeWebAudioClips: ActiveWebAudioClip[] = [];

    const tick = (now: number) => {
      const wallDt = Math.min(0.08, Math.max(0, (now - lastTs) / 1000));
      lastTs = now;

      // When Web Audio is running during forward playback, drive the master timeline clock
      // directly from AudioContext.currentTime so heavy canvas/face-tracking frames (>80ms)
      // NEVER clamp dt and cause progressive drift between audio, captions, and video!
      let dt = wallDt;
      const actx = audioCtxRef.current;
      if (isPlaying && playbackRate > 0 && actx && actx.state === 'running') {
        const audioNow = actx.currentTime;
        if (lastAudioCtxTime != null) {
          dt = Math.min(0.5, Math.max(0, audioNow - lastAudioCtxTime));
        }
        lastAudioCtxTime = audioNow;
      } else {
        lastAudioCtxTime = null;
      }

      const proj = projectRef.current;
      if (proj.captions !== cachedCaptionsRef) {
        cachedCaptionsRef = proj.captions;
        cachedHasCutWords = proj.captions.some((w) => w.cut);
        cachedHasCensoredWords = proj.captions.some((w) => !w.cut && w.censored);
      }
      if (proj.tracks !== cachedTracksRef) {
        cachedTracksRef = proj.tracks;
        cachedTrackById = new Map(proj.tracks.map((tr) => [tr.id, tr]));
        cachedHasSoloTrack = proj.tracks.some((tr) => tr.solo);
      }

      if (isPlaying) {
        // Master clock runs continuously locked to AudioContext.currentTime (or wall clock)
        // without freezing on seam seeks, eliminating jump-cut pause-stutter & clock split.
        let nextTime = currentTimeRef.current + dt * playbackRate;

        // Smooth phase-locked video clock: only active when Web Audio is NOT running for
        // the current clip; yields during the 240ms post-cut warm-up grace window.
        if (playbackRate > 0) {
          const curClip = proj.clips.find(
            (c) =>
              c.trackId === 'V1' &&
              c.type === 'video' &&
              c.speedRamp === 'constant' &&
              !c.reversed &&
              c.frozenAt == null &&
              currentTimeRef.current >= c.startTime &&
              currentTimeRef.current < c.startTime + c.duration
          );
          const swapTs = curClip ? (clipSwapTsByAsset.get(curClip.assetId) ?? 0) : 0;
          const pastSwapGrace = now - swapTs >= VIDEO_SWAP_CLOCK_GRACE_MS;
          if (curClip && curClip.id === lastActiveV1ClipId && pastSwapGrace) {
            const vidEl = mediaElementsRef.current.get(curClip.assetId);
            const hasWebAudioClock =
              actx?.state === 'running' && decodedAudioBuffersRef.current.has(curClip.assetId);
            if (
              !hasWebAudioClock &&
              vidEl instanceof HTMLVideoElement &&
              !vidEl.paused &&
              !vidEl.seeking &&
              vidEl.readyState >= 2
            ) {
              const videoTimelinePos =
                curClip.startTime + (vidEl.currentTime - curClip.sourceOffset) / Math.max(0.1, curClip.speed);
              if (
                videoTimelinePos >= curClip.startTime - 0.05 &&
                videoTimelinePos <= curClip.startTime + curClip.duration + 0.08 &&
                Math.abs(videoTimelinePos - nextTime) < 0.65
              ) {
                nextTime = smoothVideoClock(currentTimeRef.current, nextTime, videoTimelinePos);
              }
            }
          }
          lastActiveV1ClipId = curClip?.id ?? null;
        } else {
          lastActiveV1ClipId = null;
        }

        // Harfiyen Text-Based Editing: seamlessly skip cut word intervals during forward playback
        if (playbackRate > 0 && cachedHasCutWords) {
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
        playheadStore.setTime(nextTime);

        // Root React re-renders are throttled and wrapped in startTransition so React yields
        // between frames instead of stalling the 60fps video compositor and decoder loop.
        if (reachedBoundary) {
          setCurrentTime(nextTime);
          setIsPlaying(false);
        } else if (now - lastUiSyncTs >= PLAYBACK_UI_SYNC_MS) {
          lastUiSyncTs = now;
          const syncedTime = nextTime;
          startTransition(() => setCurrentTime(syncedTime));
        }
      }

      const tNow = currentTimeRef.current;

      // Harfiyen Censored Word Check
      const isCensoredNow =
        isPlaying &&
        cachedHasCensoredWords &&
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
      activeVideoByAsset.clear();
      activeAudioByAsset.clear();
      activeWebAudioClips.length = 0;

      if (isPlaying) {
        // A dub whose file went offline must not leave the original muted.
        const mixClips = withOfflineDubsRestored(proj.clips, (id) => audioElementsRef.current.has(id));
        if (dubWindowsFor.clips !== mixClips || dubWindowsFor.track !== proj.dubTrack) {
          dubWindowsFor = { clips: mixClips, track: proj.dubTrack };
          dubWindows = dubSpeechWindows(mixClips, proj.dubTrack);
        }
        const activeAudioAssetIds = new Set<string>();
        for (const clip of mixClips) {
          const local = tNow - clip.startTime;
          if (local < 0 || local >= clip.duration) continue;

          const track = cachedTrackById.get(clip.trackId);
          if (track?.hidden && track.type === 'video') continue;
          const trackMuted = !track || track.muted || (cachedHasSoloTrack && !track.solo);

          const envVol = (track?.volume ?? 1) * dubAwareVolume(clip, tNow, dubWindows) * masterVolumeRef.current * clipFadeGain(clip, local);
          const finalVol =
            isCensoredNow || trackMuted || clip.audioMuted
              ? 0
              : Math.max(0, envVol);

          if (
            clip.type === 'video' &&
            mediaElementsRef.current.get(clip.assetId) instanceof HTMLVideoElement
          ) {
            activeVideoByAsset.set(clip.assetId, { clip, local, finalVol });
          }
          if (clip.type === 'audio' && !audioElementsRef.current.has(clip.assetId)) {
            // The sound of a video plays from its own audio element; make it
            // when a restored or relinked video came back without one.
            const src = mediaElementsRef.current.has(clip.assetId) ? assetsMap.get(clip.assetId)?.url : undefined;
            if (src) {
              const linked = new Audio(src);
              linked.preload = 'auto';
              audioElementsRef.current.set(clip.assetId, linked);
            }
          }
          if (clip.type === 'audio') {
            activeAudioAssetIds.add(clip.assetId);
            if (audioElementsRef.current.has(clip.assetId)) {
              activeAudioByAsset.set(clip.assetId, { clip, local, finalVol });
            }
            if (playbackRate > 0) {
              activeWebAudioClips.push({ clip, local, finalVol, playbackRate });
            }
          }
        }
        // Also let Web Audio drive unmuted V1 video clips that do not have a separate A1 clip
        if (playbackRate > 0) {
          activeVideoByAsset.forEach(({ clip, local, finalVol }, assetId) => {
            if (!activeAudioAssetIds.has(assetId) && finalVol > 0) {
              activeWebAudioClips.push({ clip, local, finalVol, playbackRate });
            }
          });
        }
      }

      // Lazy background decode for any active <=220MB asset missing from decodedAudioBuffersRef
      if (isPlaying && playbackRate > 0) {
        for (const item of activeWebAudioClips) {
          const aid = item.clip.assetId;
          if (!decodedAudioBuffersRef.current.has(aid) && !lazyAudioDecoding.has(aid)) {
            const asset = assetsMap.get(aid);
            if (asset?.file && asset.file.size <= 220 * 1024 * 1024) {
              lazyAudioDecoding.add(aid);
              void extractWaveformPeaks(asset.file, 8)
                .then(({ audioBuffer }) => {
                  if (audioBuffer) decodedAudioBuffersRef.current.set(aid, audioBuffer);
                })
                .catch(() => {});
            }
          }
        }
      }

      // Sample-accurate 0ms-seek Web Audio playback for all decoded 1x clips
      // (eliminates MP4 <audio> demuxers, buffer eviction near video end, and cut crackle!)
      const webAudioHandledAssets =
        isPlaying && playbackRate > 0 && audioCtxRef.current && audioCtxRef.current.state === 'running'
          ? webAudioPlayer.sync(
              audioCtxRef.current,
              activeWebAudioClips,
              (id) => decodedAudioBuffersRef.current.get(id)
            )
          : (() => {
              webAudioPlayer.stopAll(audioCtxRef.current);
              return new Set<string>();
            })();

      // Sync every HTMLVideoElement once per assetId (snapshot entries so standby swaps are safe)
      const sinkEl = videoSinkRef.current;
      for (const [assetId, rawEl] of [...mediaElementsRef.current.entries()]) {
        if (!(rawEl instanceof HTMLVideoElement)) continue;
        let el: HTMLVideoElement = rawEl;
        const active = activeVideoByAsset.get(assetId);
        if (isPlaying && active) {
          const { clip, local, finalVol } = active;
          const videoAudioHandledByWebAudio = webAudioHandledAssets.has(assetId);
          const effectiveTargetVol = videoAudioHandledByWebAudio ? 0 : finalVol;
          const desiredRate = Math.max(0.25, Math.min(4, clip.speed * Math.abs(playbackRate)));

          if (playbackRate > 0 && !clip.reversed && clip.frozenAt == null) {
            const rawTarget =
              clip.sourceOffset +
              computeSpeedRampTime(local, clip.duration, clip.speed, clip.speedRamp);
            const maxDur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : rawTarget;
            let syncTargetSrc = Math.max(0, Math.min(maxDur - 0.02, rawTarget));

            // Lock muted <video> directly to the exact speaker-audible audio timestamp
            // (Web Audio output-latency-compensated voice OR fallback A1 <audio> element)
            // so jump-cut .play() startup latency never leaves lips trailing behind voice!
            const linkedAudio = activeAudioByAsset.get(assetId);
            const isAudioLockedVideo = effectiveTargetVol <= 0.001;
            const linkedAudioAligned =
              Boolean(linkedAudio) &&
              Math.abs(
                linkedAudio!.clip.sourceOffset +
                  linkedAudio!.local * (linkedAudio!.clip.speed || 1) -
                  rawTarget
              ) < 0.05;

            if (videoAudioHandledByWebAudio && actx && actx.state === 'running') {
              const audibleSrc = linkedAudioAligned
                ? webAudioPlayer.getAudibleSourceOffset(actx, linkedAudio!.clip.id)
                : webAudioPlayer.getAudibleSourceOffset(actx, clip.id);
              if (audibleSrc != null) {
                syncTargetSrc = Math.max(0, Math.min(maxDur - 0.02, audibleSrc));
              } else {
                const outLat = getAudioOutputLatencySec(actx);
                syncTargetSrc = Math.max(
                  clip.sourceOffset,
                  Math.min(maxDur - 0.02, rawTarget - outLat * (clip.speed || 1))
                );
              }
            } else if (isAudioLockedVideo && linkedAudioAligned) {
              const audioPos = linkedAudioPosition(
                audioElementsRef.current.get(assetId),
                lastAudioClipByAsset.get(assetId),
                linkedAudio!.clip.id
              );
              if (audioPos != null) {
                syncTargetSrc = Math.max(0, Math.min(maxDur - 0.02, audioPos));
              }
            }

            const prevVideoClip = lastVideoClipByAsset.get(assetId);
            const clipChanged = prevVideoClip !== undefined && prevVideoClip !== clip.id;

            // Zero-stutter ping-pong swap: promote standby video if ready OR already
            // mid-seek toward this exact clip (never discard in-progress decode work!).
            if (clipChanged) {
              const standby = standbyVideoByAsset.get(assetId);
              const swapDecision = standby
                ? shouldSwapStandbyOnSeam({
                    standbyClipId: standby.clipId,
                    targetClipId: clip.id,
                    standbySrcTime: standby.el.currentTime,
                    targetSrc: syncTargetSrc,
                    seeking: standby.el.seeking,
                    readyState: standby.el.readyState,
                  })
                : 'none';
              if (standby && swapDecision !== 'none') {
                el.muted = true;
                el.volume = 0;
                if (!el.paused) el.pause();
                standbyVideoByAsset.set(assetId, { el, clipId: null, src: standby.src });
                el = standby.el;
                mediaElementsRef.current.set(assetId, el);
                seamRampStartMs.set(el, now);
                clipSwapTsByAsset.set(assetId, now);
                lastVideoSeekTsByAsset.set(assetId, now);
                lastVideoClipByAsset.set(assetId, clip.id);
              }
            }

            // Keep active <video> attached in the compositor-active DOM sink so Chromium
            // never applies background/off-DOM video frame-rate throttling!
            if (sinkEl && !el.isConnected) {
              el.className = 'w-px h-px block';
              sinkEl.appendChild(el);
            }
            if ('preservesPitch' in el) el.preservesPitch = true;

            const effectiveClipChanged =
              lastVideoClipByAsset.get(assetId) !== undefined &&
              lastVideoClipByAsset.get(assetId) !== clip.id;

            const syncFix = computeVideoSyncCorrection({
              currentSrc: el.currentTime,
              targetSrc: syncTargetSrc,
              baseRate: desiredRate,
              clipChanged: effectiveClipChanged,
              paused: el.paused,
              seeking: el.seeking,
              audioLocked: isAudioLockedVideo,
              recentSeek: now - (lastVideoSeekTsByAsset.get(assetId) ?? 0) < 700,
            });
            if (Math.abs(el.playbackRate - syncFix.playbackRate) > 0.005) {
              el.playbackRate = syncFix.playbackRate;
            }

            if (syncFix.shouldSeek) {
              // Mute BEFORE seeking to prevent AAC/MP4 decoder-flush crackle
              el.muted = true;
              el.volume = 0;
              el.currentTime = syncTargetSrc;
              wasSeekingSet.add(el);
              clipSwapTsByAsset.set(assetId, now);
              lastVideoSeekTsByAsset.set(assetId, now);
              // Record clip ID immediately so we NEVER re-trigger a seek loop when this seek settles!
              lastVideoClipByAsset.set(assetId, clip.id);
            } else if (lastVideoClipByAsset.get(assetId) !== clip.id) {
              lastVideoClipByAsset.set(assetId, clip.id);
            }

            if (el.seeking) {
              wasSeekingSet.add(el);
            } else if (wasSeekingSet.has(el)) {
              wasSeekingSet.delete(el);
              seamRampStartMs.set(el, now);
            }

            const seamGain = computeSeamAudioGain({
              seeking: el.seeking,
              nowMs: now,
              settleStartMs: seamRampStartMs.get(el) ?? null,
              rampMs: SEAM_AUDIO_RAMP_MS,
            });
            const effectiveVol = Math.max(0, Math.min(1, effectiveTargetVol * seamGain));
            const shouldMute = el.seeking || effectiveVol <= 0.001;
            if (el.muted !== shouldMute) el.muted = shouldMute;
            if (!shouldMute && Math.abs(el.volume - effectiveVol) > 0.004) el.volume = effectiveVol;

            if (el.paused && !el.ended && !playPending.has(el)) {
              playPending.add(el);
              el.play()
                .catch(() => {})
                .finally(() => {
                  playPending.delete(el);
                });
            }

            // Immediate full-clip lookahead pre-seek: start warming the standby <video>
            // for the next jump-cut piece as soon as the current clip begins playing!
            const upcomingJump = findUpcomingJumpCutClip(proj.clips, clip, tNow, Infinity);
            if (upcomingJump) {
              const srcUrl = el.currentSrc || el.src;
              if (srcUrl) {
                let slot = standbyVideoByAsset.get(assetId);
                if (!slot || slot.src !== srcUrl) {
                  if (slot) {
                    slot.el.pause();
                    slot.el.removeAttribute('src');
                    slot.el.load();
                    slot.el.remove();
                  }
                  const standbyEl = document.createElement('video');
                  standbyEl.src = srcUrl;
                  standbyEl.preload = 'auto';
                  standbyEl.muted = true;
                  standbyEl.volume = 0;
                  standbyEl.playsInline = true;
                  if (sinkEl) {
                    standbyEl.className = 'w-px h-px block';
                    sinkEl.appendChild(standbyEl);
                  }
                  slot = { el: standbyEl, clipId: null, src: srcUrl };
                  standbyVideoByAsset.set(assetId, slot);
                }
                if (
                  slot.clipId !== upcomingJump.id &&
                  slot.el.readyState >= 1 &&
                  !playPending.has(slot.el)
                ) {
                  if (!slot.el.paused) slot.el.pause();
                  slot.el.muted = true;
                  slot.el.volume = 0;
                  slot.el.playbackRate = Math.max(
                    0.25,
                    Math.min(4, (upcomingJump.speed || 1) * Math.abs(playbackRate))
                  );
                  if ('preservesPitch' in slot.el) slot.el.preservesPitch = true;
                  const maxD = Number.isFinite(slot.el.duration) && slot.el.duration > 0 ? slot.el.duration : upcomingJump.sourceOffset + 1;
                  slot.el.currentTime = Math.max(0, Math.min(maxD - 0.02, upcomingJump.sourceOffset));
                  slot.clipId = upcomingJump.id;
                }
              }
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
            const shouldMute = effectiveTargetVol <= 0.001;
            if (el.muted !== shouldMute) el.muted = shouldMute;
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
      }

      // Sync fallback HTMLAudioElements ONLY for assets NOT already driven by Web Audio
      for (const [assetId, rawAud] of [...audioElementsRef.current.entries()]) {
        let aud: HTMLAudioElement = rawAud;
        const active = activeAudioByAsset.get(assetId);
        if (webAudioHandledAssets.has(assetId)) {
          // Handled with 0ms latency by WebAudioTimelinePlayer -> keep MP4 <audio> completely idle!
          if (!aud.paused) aud.pause();
          if (!aud.muted) aud.muted = true;
          if (active) {
            const asset = assetsMap.get(assetId);
            if (asset && asset.waveform.length > 0 && active.finalVol > 0) {
              const wfIdx = Math.min(
                asset.waveform.length - 1,
                Math.floor((active.local / Math.max(0.01, active.clip.duration)) * asset.waveform.length)
              );
              activePeak = Math.max(activePeak, asset.waveform[wfIdx] * active.finalVol);
            }
          }
          continue;
        }
        if (isPlaying && active && playbackRate > 0 && !active.clip.reversed) {
          const { clip, local, finalVol } = active;
          const desiredRate = Math.max(0.25, Math.min(4, clip.speed * Math.abs(playbackRate)));

          const rawTarget = clip.sourceOffset + local * clip.speed;
          const maxDur = Number.isFinite(aud.duration) && aud.duration > 0 ? aud.duration : rawTarget;
          const targetSrc = Math.max(0, Math.min(maxDur - 0.02, rawTarget));
          const prevAudioClip = lastAudioClipByAsset.get(assetId);
          const clipChanged = prevAudioClip !== undefined && prevAudioClip !== clip.id;

          // Zero-crackle ping-pong swap for fallback HTMLAudioElement (files >220MB or non-1x speed)
          if (clipChanged) {
            const standby = standbyAudioByAsset.get(assetId);
            const swapDecision = standby
              ? shouldSwapStandbyOnSeam({
                  standbyClipId: standby.clipId,
                  targetClipId: clip.id,
                  standbySrcTime: standby.el.currentTime,
                  targetSrc,
                  seeking: standby.el.seeking,
                  readyState: standby.el.readyState,
                })
              : 'none';
            if (standby && swapDecision !== 'none') {
              aud.muted = true;
              aud.volume = 0;
              if (!aud.paused) aud.pause();
              standbyAudioByAsset.set(assetId, { el: aud, clipId: null, src: standby.src });
              aud = standby.el;
              audioElementsRef.current.set(assetId, aud);
              seamRampStartMs.set(aud, now);
              lastAudioClipByAsset.set(assetId, clip.id);
            }
          }

          if (Math.abs(aud.playbackRate - desiredRate) > 0.005) aud.playbackRate = desiredRate;
          if ('preservesPitch' in aud) aud.preservesPitch = true;

          const effectiveClipChanged =
            lastAudioClipByAsset.get(assetId) !== undefined &&
            lastAudioClipByAsset.get(assetId) !== clip.id;

          if (
            needsPlaybackSeek({
              currentSrc: aud.currentTime,
              targetSrc,
              clipChanged: effectiveClipChanged,
              paused: aud.paused,
              seeking: aud.seeking,
            })
          ) {
            // Mute BEFORE seeking to eliminate MP4/AAC packet-flush crackle & digitalization
            aud.muted = true;
            aud.volume = 0;
            aud.currentTime = targetSrc;
            wasSeekingSet.add(aud);
            // Record clip ID immediately so we never enter a multi-seek stutter loop!
            lastAudioClipByAsset.set(assetId, clip.id);
          } else if (lastAudioClipByAsset.get(assetId) !== clip.id) {
            lastAudioClipByAsset.set(assetId, clip.id);
          }

          if (aud.seeking) {
            wasSeekingSet.add(aud);
          } else if (wasSeekingSet.has(aud)) {
            wasSeekingSet.delete(aud);
            seamRampStartMs.set(aud, now);
          }

          const seamGain = computeSeamAudioGain({
            seeking: aud.seeking,
            nowMs: now,
            settleStartMs: seamRampStartMs.get(aud) ?? null,
            rampMs: SEAM_AUDIO_RAMP_MS,
          });
          const effectiveVol = Math.max(0, Math.min(1, finalVol * seamGain));
          const shouldMute = aud.seeking || effectiveVol <= 0.001;
          if (aud.muted !== shouldMute) aud.muted = shouldMute;
          if (!shouldMute && Math.abs(aud.volume - effectiveVol) > 0.004) aud.volume = effectiveVol;

          if (aud.paused && !aud.ended && !playPending.has(aud)) {
            playPending.add(aud);
            aud.play()
              .catch(() => {})
              .finally(() => {
                playPending.delete(aud);
              });
          }

          // Full-clip lookahead pre-seek for fallback HTMLAudioElement
          const upcomingJump = findUpcomingJumpCutClip(proj.clips, clip, tNow, Infinity);
          if (upcomingJump) {
            const srcUrl = aud.currentSrc || aud.src;
            if (srcUrl) {
              let slot = standbyAudioByAsset.get(assetId);
              if (!slot || slot.src !== srcUrl) {
                if (slot) {
                  slot.el.pause();
                  slot.el.removeAttribute('src');
                  slot.el.load();
                }
                const standbyAud = new Audio(srcUrl);
                standbyAud.preload = 'auto';
                standbyAud.muted = true;
                standbyAud.volume = 0;
                slot = { el: standbyAud, clipId: null, src: srcUrl };
                standbyAudioByAsset.set(assetId, slot);
              }
              if (
                slot.clipId !== upcomingJump.id &&
                slot.el.readyState >= 1 &&
                !playPending.has(slot.el)
              ) {
                if (!slot.el.paused) slot.el.pause();
                slot.el.muted = true;
                slot.el.volume = 0;
                slot.el.playbackRate = Math.max(
                  0.25,
                  Math.min(4, (upcomingJump.speed || 1) * Math.abs(playbackRate))
                );
                if ('preservesPitch' in slot.el) slot.el.preservesPitch = true;
                const maxD = Number.isFinite(slot.el.duration) && slot.el.duration > 0 ? slot.el.duration : upcomingJump.sourceOffset + 1;
                slot.el.currentTime = Math.max(0, Math.min(maxD - 0.02, upcomingJump.sourceOffset));
                slot.clipId = upcomingJump.id;
              }
            }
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
          if (!aud.paused) aud.pause();
          if (!aud.muted) aud.muted = true;
        }
      }

      playheadStore.setAudioPeak(activePeak);

      // While a playing video is seeking (a cut seam) it has no frame to draw
      // and the canvas would flash black; hold the last painted frame instead,
      // but never for long.
      let videoWaiting = false;
      if (isPlaying && activeVideoByAsset.size > 0) {
        for (const id of activeVideoByAsset.keys()) {
          const el = mediaElementsRef.current.get(id);
          if (el instanceof HTMLVideoElement && !videoFrameReady(el)) {
            videoWaiting = true;
            break;
          }
        }
      }
      if (!videoWaiting || now - lastPaintTs > MAX_HOLD_FRAME_MS) {
        lastPaintTs = now;
        paintCurrentCanvasFrame(tNow, isPlaying ? activePeak : 0.15);
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafId);
      webAudioPlayer.stopAll(audioCtxRef.current);
      standbyVideoByAsset.forEach((slot) => {
        slot.el.pause();
        slot.el.muted = true;
        slot.el.removeAttribute('src');
        slot.el.load();
        slot.el.remove();
      });
      standbyVideoByAsset.clear();
      standbyAudioByAsset.forEach((slot) => {
        slot.el.pause();
        slot.el.muted = true;
        slot.el.removeAttribute('src');
        slot.el.load();
      });
      standbyAudioByAsset.clear();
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

    // Paint now unless a video on screen is still seeking: then its 'seeked'
    // paints, so a scrub does not flash an empty frame (with a fallback in
    // case the element never reports).
    const activeVideosReady = () =>
      [...videoClipsByAssetAt(projectRef.current.clips, currentTimeRef.current).keys()].every((id) => {
        const el = mediaElementsRef.current.get(id);
        return !(el instanceof HTMLVideoElement) || videoFrameReady(el);
      });
    let rafId = requestAnimationFrame(() => {
      if (activeVideosReady()) paintCurrentCanvasFrame(currentTimeRef.current, 0.15);
    });
    const fallbackTimer = setTimeout(() => {
      paintCurrentCanvasFrame(currentTimeRef.current, 0.15);
    }, MAX_HOLD_FRAME_MS);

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
      clearTimeout(fallbackTimer);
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
        // A new match analysis replaces the markers of the one before it
        const isNewAnalysis = newMarkers.some((m) => m.id.startsWith('mk_mha_'));
        const mergedMarkers = prev.markers.filter((m) => !isNewAnalysis || !m.id.startsWith('mk_mha_'));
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
      if (lastOcrSigRef.current && delta < 0.004) return;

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

  // 1-Click Match Highlight Analyzer (HarfiyenEngine + Scoreboard OCR -> Highlight Markers for Goals, Penalties & Red Cards)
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
        ? 'Maç Özeti Analizörü (ClipCut + OCR) başlatılıyor...'
        : 'Starting Match Highlight Analyzer (ClipCut + OCR)...'
    );
    setOcrError(null);
    try {
      const bestCaps = resolveBestMatchCaptions(proj.captions, assets);
      const analyzer = await loadMatchHighlightAnalyzer();
      const previewEl = mediaElementsRef.current.get(asset.id);
      const res = await analyzer.runMatchHighlightAnalyzer({
        videoClip,
        asset,
        sourceVideo: previewEl instanceof HTMLVideoElement ? previewEl : null,
        captions: bestCaps,
        totalDuration,
        corner: ocrConfig.corner,
        intervalSec: ocrConfig.intervalSec,
        lang,
        provider: settingsRef.current.aiProvider,
        ollamaModel: settingsRef.current.ollamaModel,
        ollamaBaseUrl: settingsRef.current.ollamaBaseUrl,
        transcriptionConfig: {
          selectedModel: settingsRef.current.selectedModel,
          transcriptionLang: settingsRef.current.transcriptionLang,
          computeDevice: settingsRef.current.computeDevice,
          accuracyMode: settingsRef.current.accuracyMode,
          hasWebGpu: gpuAvailable || capabilities.hasWebGPU,
        },
        onProgress: (p, stage) => {
          setOcrProgress(p);
          setOcrStage(stage);
        },
      });

      if (res.autoGeneratedCaptions && res.autoGeneratedCaptions.length > 0) {
        if (proj.captions.length === 0) commitProject((prev) => ({ ...prev, captions: res.autoGeneratedCaptions! }));
        registerSubtitleAsset({
          name: lang === 'tr' ? 'Maç Spiker Deşifresi (Otomatik)' : 'Match Commentary (Auto)',
          track: 'T1',
          origin: 'generated',
          langCode: lang,
          words: res.autoGeneratedCaptions,
        });
      }

      const lastVisible = [...res.readings].reverse().find((r) => r.visible) ?? null;
      if (lastVisible) {
        setLastOcrReading(lastVisible);
      }
      if (res.ocrStatus === 'error' && res.ocrError) {
        setOcrError(res.ocrError);
      }

      // The same cut plan AI Kurgu uses, so the reel button and the chat give one summary
      const cutMarkers = analyzer.buildMatchCutMarkers({ analysis: res, videoClip, captions: bestCaps, lang });
      const notes = analyzer.matchAnalysisNotes(res, lang);
      const added = commitOcrHighlights(
        cutMarkers,
        res.scorebugEvents,
        res.homeTeam,
        res.awayTeam
      );

      const goalCount = res.highlights.filter((h) => h.eventType === 'goal').length;
      if (added > 0) {
        showToast(
          lang === 'tr'
            ? `Maç Özeti Analizörü: ${goalCount} gol dahil ${added} gerçek pozisyon (Sol Üst OCR + AI Transkript) işaretlendi.${notes}`
            : `Match Highlight Analyzer: marked ${added} real highlight(s) including ${goalCount} goal(s) (Top-Left OCR + AI Transcript).${notes}`
        );
      } else if (cutMarkers.length > 0) {
        showToast(
          lang === 'tr'
            ? `${cutMarkers.length} maç özeti işaretçisi zaten timeline’da mevcut.`
            : `${cutMarkers.length} match highlight marker(s) already on timeline.`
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
            ? 'Skor değişimi veya spiker olayı bulunamadı — köşeyi değiştirin veya önce ClipCut transkript çalıştırın.'
            : 'No score change or commentary event found — switch corner or run ClipCut transcription first.'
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
    assets,
    assetsMap,
    commitOcrHighlights,
    commitProject,
    lang,
    ocrConfig.corner,
    ocrConfig.intervalSec,
    registerSubtitleAsset,
    selectedClip,
    showToast,
    totalDuration,
  ]);

  // 1-Click Highlight Reel Builder from Highlight Markers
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

    // Backup full uncut transcript before slicing it onto the highlight reel timeline
    const fullUncutCaptions = proj.captions;
    const alreadyBackedUp = assets.some(
      (a) =>
        a.type === 'subtitle' &&
        Array.isArray(a.subtitleWords) &&
        a.subtitleWords.length >= fullUncutCaptions.length
    );
    if (fullUncutCaptions.length > 0 && !alreadyBackedUp) {
      registerSubtitleAsset({
        name:
          lang === 'tr'
            ? 'Tam Maç Transkripti (Yedek)'
            : 'Full Match Transcript (Backup)',
        track: 'T1',
        origin: 'generated',
        langCode: lang,
        words: fullUncutCaptions,
      });
    }

    const reelClips: TimelineClip[] = [];
    const reelMarkers: TimelineMarker[] = [];
    const cutRanges: Array<{
      srcStart: number;
      srcEnd: number;
      destStart: number;
      speed: number;
    }> = [];
    const clipSpeed = Math.max(0.25, srcVideoClip.speed || 1);
    const clipEndLimit = srcVideoClip.startTime + srcVideoClip.duration;
    let cursor = 0;
    let prevSegEnd = srcVideoClip.startTime;

    for (let i = 0; i < hlMarkers.length; i++) {
      const mk = hlMarkers[i];
      const rawStart = Math.max(srcVideoClip.startTime, mk.time);
      const segStart = Math.max(prevSegEnd, rawStart);
      const rawEnd =
        mk.endTime && mk.endTime > rawStart + 1 ? mk.endTime : rawStart + 20;
      const segEnd = Math.min(clipEndLimit, rawEnd);
      if (segEnd - segStart < 1.0) continue;

      const dur = Math.max(1.0, Number((segEnd - segStart).toFixed(2)));
      const srcOffset = Math.max(
        0,
        srcVideoClip.sourceOffset + (segStart - srcVideoClip.startTime) * clipSpeed
      );
      const vidId = `clip_hl_v_${Date.now()}_${i}`;
      const hlLinkGroupId = hasEmbeddedAudio
        ? `lnk_hl_${Date.now()}_${i}`
        : undefined;
      cutRanges.push({
        srcStart: segStart,
        srcEnd: segEnd,
        destStart: cursor,
        speed: clipSpeed,
      });
      reelMarkers.push({
        ...mk,
        time: Number(cursor.toFixed(2)),
        endTime: Number((cursor + dur).toFixed(2)),
        triggerTime:
          typeof mk.triggerTime === 'number'
            ? Number((cursor + Math.max(0, Math.min(dur, mk.triggerTime - segStart))).toFixed(2))
            : undefined,
      });
      // Broadcast match highlights use hard cut editing (no fade-to-black / cross-dissolve)
      reelClips.push({
        ...srcVideoClip,
        id: vidId,
        trackId: 'V1',
        linkGroupId: hlLinkGroupId,
        name: `${mk.label}`,
        startTime: Number(cursor.toFixed(2)),
        duration: dur,
        sourceOffset: Number(srcOffset.toFixed(2)),
        audioMuted: hasEmbeddedAudio,
        transitionIn: 'none',
        transitionOut: 'none',
        transitionDuration: 0,
        fadeIn: 0,
        fadeOut: 0,
      });
      if (hasEmbeddedAudio) {
        reelClips.push({
          ...srcVideoClip,
          id: `clip_hl_a_${Date.now()}_${i}`,
          trackId: 'A1',
          linkGroupId: hlLinkGroupId,
          type: 'audio',
          name: `${mk.label} (${lang === 'tr' ? 'Ses' : 'Audio'})`,
          startTime: Number(cursor.toFixed(2)),
          duration: dur,
          sourceOffset: Number(srcOffset.toFixed(2)),
          audioMuted: false,
          volume: 1,
          audioFadeIn: 0.04,
          audioFadeOut: 0.04,
          transitionIn: 'none',
          transitionOut: 'none',
          transitionDuration: 0,
          fadeIn: 0,
          fadeOut: 0,
        });
      }
      cursor += dur;
      prevSegEnd = segEnd;
    }

    if (reelClips.length === 0) {
      showToast(
        lang === 'tr'
          ? 'Seçili highlight aralıkları video süresi içinde değil.'
          : 'Selected highlight ranges fall outside the video duration.'
      );
      return;
    }

    commitProject((prev) => {
      const nextCaptions = remapCaptionsToCutRanges(prev.captions, cutRanges);
      const nextTranslatedCaptions = prev.translatedCaptions?.length
        ? remapCaptionsToCutRanges(prev.translatedCaptions, cutRanges)
        : prev.translatedCaptions;
      const nextScorebug = prev.matchScorebug
        ? {
            ...prev.matchScorebug,
            events: prev.matchScorebug.events
              .map((ev) => {
                const match = cutRanges.find(
                  (r) => ev.timeSec >= r.srcStart - 1 && ev.timeSec <= r.srcEnd + 1
                );
                if (!match) return null;
                const mappedStart = Number(
                  (match.destStart + Math.max(0, ev.timeSec - match.srcStart)).toFixed(2)
                );
                const mappedEnd = Number(
                  (
                    match.destStart +
                    Math.min(match.srcEnd - match.srcStart, (ev.endTimeSec ?? ev.timeSec + 6) - match.srcStart)
                  ).toFixed(2)
                );
                return {
                  ...ev,
                  timeSec: mappedStart,
                  endTimeSec: Math.max(mappedStart + 1, mappedEnd),
                };
              })
              .filter((ev): ev is NonNullable<typeof ev> => ev !== null),
          }
        : undefined;
      return {
        ...prev,
        clips: reelClips,
        captions: nextCaptions,
        translatedCaptions: nextTranslatedCaptions,
        markers: reelMarkers,
        inOut: { inPoint: 0, outPoint: Number(cursor.toFixed(2)) },
        matchScorebug: nextScorebug,
      };
    });
    currentTimeRef.current = 0;
    setCurrentTime(0);
    setTimelineZoomCmd({ mode: 'fit', rev: Date.now() });
    setForceRenderTick((v) => v + 1);
    showToast(
      lang === 'tr'
        ? `${reelMarkers.length} pozisyondan (${cursor.toFixed(0)}sn) düz cut Maç Özeti oluşturuldu.`
        : `Built ${cursor.toFixed(0)}s hard-cut Match Highlight Reel from ${reelMarkers.length} highlight(s).`
    );
  }, [assets, assetsMap, commitProject, lang, registerSubtitleAsset, showToast]);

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

  // 1-Click Chapter Marker Generation from Scene Detection Analyses (auto-detects visual scenes if needed)
  const handleGenerateChaptersFromScenes = useCallback(async () => {
    const proj = projectRef.current;
    if (proj.clips.length === 0) {
      showToast(
        lang === 'tr'
          ? 'Bölüm işaretçisi oluşturmak için zaman çizelgesine bir video ekleyin.'
          : 'Add a video clip to the timeline to generate chapter markers.'
      );
      return;
    }

    let detectedCuts = (proj.directorSceneCuts ?? []).filter(
      (c) => c.source === 'scene_detect' || c.source === 'edit_plan'
    );

    if (sceneAnalyses.length === 0 && detectedCuts.length === 0) {
      const v1Videos = proj.clips
        .filter((c) => c.trackId === 'V1' && c.type === 'video')
        .sort((a, b) => a.startTime - b.startTime);
      const scanTarget =
        v1Videos[0] ?? proj.clips.find((c) => assetsMap.get(c.assetId)?.type === 'video');
      const asset = scanTarget ? assetsMap.get(scanTarget.assetId) : undefined;
      if (scanTarget && asset?.url) {
        setIsScanningScenes(true);
        setSceneScanProgress(5);
        try {
          const cuts = await detectVisualSceneCuts({
            videoUrl: asset.url,
            clipStartTime: scanTarget.startTime,
            sourceOffset: scanTarget.sourceOffset,
            clipDuration: scanTarget.duration,
            clipSpeed: scanTarget.speed,
            lang,
            onProgress: (p) => setSceneScanProgress(p),
          });
          detectedCuts = cuts;
          if (cuts.length > 0) {
            setDirectorOverlayEnabled(true);
          }
        } catch {
          // Fall back gracefully to clip/transcript chaptering if video frame decode fails
        } finally {
          setIsScanningScenes(false);
          setSceneScanProgress(0);
        }
      }
    }

    const latestProj = projectRef.current;
    const baseWithCuts: ProjectState =
      detectedCuts.length > 0
        ? { ...latestProj, directorSceneCuts: detectedCuts }
        : latestProj;
    const computed = applyGenerateChapters(baseWithCuts, sceneAnalyses, {
      maxChapters: 8,
      lang,
      sceneCuts: detectedCuts.length > 0 ? detectedCuts : baseWithCuts.directorSceneCuts,
      preferScenes: true,
    });

    commitProject((prev) => {
      const withCuts: ProjectState =
        detectedCuts.length > 0
          ? { ...prev, directorSceneCuts: detectedCuts }
          : prev;
      return applyGenerateChapters(withCuts, sceneAnalyses, {
        maxChapters: 8,
        lang,
        sceneCuts: detectedCuts.length > 0 ? detectedCuts : withCuts.directorSceneCuts,
        preferScenes: true,
      }).project;
    });

    if (computed.chapterCount > 0) {
      const sourceText =
        computed.source === 'scene_detection'
          ? lang === 'tr'
            ? 'sahne tespiti analizlerinden'
            : 'from scene detection analyses'
          : computed.source === 'transcript'
            ? lang === 'tr'
              ? 'transkriptten'
              : 'from transcript'
            : lang === 'tr'
              ? 'klip sınırlarından'
              : 'from clip boundaries';
      showToast(
        lang === 'tr'
          ? `${computed.chapterCount} bölüm (chapter) işaretçisi ${sourceText} oluşturuldu.`
          : `Generated ${computed.chapterCount} chapter marker(s) ${sourceText}.`
      );
    } else {
      showToast(
        lang === 'tr'
          ? 'Bölüm işaretçisi oluşturmak için en az 3 saniyelik içerik gerekiyor.'
          : 'Need at least 3 seconds of timeline content to generate chapters.'
      );
    }
  }, [assetsMap, commitProject, lang, sceneAnalyses, showToast]);

  // Execute real multi-clip Highlight / Match Summary / Auto-Edit Cut Assembly directly onto the timeline
  const handleExecuteMagicAutoCut = useCallback(
    async (act: MagicAction): Promise<string | null> => {
      const visualAssets = assets.filter((a) => a.type === 'video' || a.type === 'image');
      if (visualAssets.length === 0) {
        const msg =
          lang === 'tr'
            ? 'Kurgu kesimi yapabilmek için önce Medya panelinden bir video yükleyin.'
            : 'Upload a video in the Media panel first to assemble highlight cuts.';
        setMagicError(msg);
        showToast(msg);
        throw new Error(msg);
      }

      setIsMagicApplying(true);
      setMagicError(null);
      try {
        const curProj = projectRef.current;
        const isMatchByPrompt = isMatchHighlightRequest(act.prompt || '');
        if (
          act.type === 'assemble_match_highlights' ||
          act.templateId === 'match_highlights' ||
          isMatchByPrompt
        ) {
          const initialMatchStage =
            lang === 'tr'
              ? 'Sol üst skorboard OCR ve AI transkript ile tüm goller ve pozisyonlar analiz ediliyor...'
              : 'Analyzing top-left scoreboard OCR & AI transcript for all goals and key plays...';
          setMagicSummary(initialMatchStage);
          emitMagicProgress(initialMatchStage);
          const result = await (await loadMatchHighlightAnalyzer()).buildDataDrivenMatchHighlightPlan({
            assets,
            mediaElements: mediaElementsRef.current,
            v1Clips: curProj.clips.filter((c) => c.trackId === 'V1'),
            captions: curProj.captions,
            markers: curProj.markers,
            lang,
            provider: settingsRef.current.aiProvider,
            ollamaModel: settingsRef.current.ollamaModel,
            ollamaBaseUrl: settingsRef.current.ollamaBaseUrl,
            transcriptionConfig: {
              selectedModel: settingsRef.current.selectedModel,
              transcriptionLang: settingsRef.current.transcriptionLang,
              computeDevice: settingsRef.current.computeDevice,
              accuracyMode: settingsRef.current.accuracyMode,
              hasWebGpu: gpuAvailable || capabilities.hasWebGPU,
            },
            corner: ocrConfig.corner,
            intervalSec: ocrConfig.intervalSec,
            targetDurationSec: act.targetDurationSec,
            pacing: act.pacing ?? 'balanced',
            includeReplays: act.includeReplays !== false,
            includeTitleCards: act.includeTitleCards !== false,
            homeTeam: act.homeTeam,
            awayTeam: act.awayTeam,
            onProgress: (pct, stage) => {
              const label = `${pct}% · ${stage}`;
              setMagicSummary(label);
              emitMagicProgress(label);
            },
          });

          // Ensure linked A1 audio playback element exists for every video asset used in the cut plan
          for (const a of visualAssets) {
            if (a.type === 'video' && !audioElementsRef.current.has(a.id)) {
              const linkedAudio = new Audio(a.url);
              linkedAudio.preload = 'auto';
              audioElementsRef.current.set(a.id, linkedAudio);
            }
          }

          if (result.analyzerResult) {
            const lastVisible =
              [...result.analyzerResult.readings].reverse().find((r) => r.visible) ?? null;
            if (lastVisible) setLastOcrReading(lastVisible);
          }

          // Preserve full uncut transcript in Media assets before slicing captions onto the cut timeline
          const fullUncutCaptions =
            result.analyzerResult?.autoGeneratedCaptions &&
            result.analyzerResult.autoGeneratedCaptions.length > 0
              ? result.analyzerResult.autoGeneratedCaptions
              : resolveBestMatchCaptions(curProj.captions, assets);
          const alreadyBackedUp = assets.some(
            (a) =>
              a.type === 'subtitle' &&
              Array.isArray(a.subtitleWords) &&
              a.subtitleWords.length >= fullUncutCaptions.length
          );
          if (fullUncutCaptions.length > 0 && !alreadyBackedUp) {
            registerSubtitleAsset({
              name:
                lang === 'tr'
                  ? 'Tam Maç Transkripti (Yedek)'
                  : 'Full Match Transcript (Backup)',
              track: 'T1',
              origin: 'generated',
              langCode: lang,
              words: fullUncutCaptions,
            });
          }

          commitProject(
            (prev) =>
              applyAutoEditPlanToProject(
                fullUncutCaptions.length > prev.captions.length
                  ? { ...prev, captions: fullUncutCaptions }
                  : prev,
                result.plan,
                assets,
                lang
              ),
            true
          );
          handleSeek(0);
          setTimelineZoomCmd({ mode: 'fit', rev: Date.now() });
          const summaryMsg = result.plan.summary;
          setMagicSummary(summaryMsg);
          showToast(summaryMsg);
          return summaryMsg;
        } else {
          const tplId = act.templateId ?? 'video_summary';
          const primaryDur = Math.max(8, visualAssets[0]?.duration || 30);
          const defaultTarget =
            tplId === 'movie_summary'
              ? Math.min(180, Math.max(45, Math.round(primaryDur * 0.2)))
              : tplId === 'video_summary'
                ? Math.min(120, Math.max(30, Math.round(primaryDur * 0.25)))
                : tplId === 'teaser'
                  ? Math.min(30, Math.max(12, Math.round(primaryDur * 0.2)))
                  : Math.min(60, Math.max(20, Math.round(primaryDur * 0.35)));
          const targetDur = Math.max(
            10,
            Math.min(primaryDur * 0.92, act.targetDurationSec ?? defaultTarget)
          );
          const resolvedPacing =
            act.pacing === 'cinematic' ? 'slow' : (act.pacing ?? 'balanced');
          const bestCaptions = resolveBestMatchCaptions(curProj.captions, assets);
          const plan = await (await loadStoryEditAnalyzer()).buildDataDrivenStoryEditPlan({
            templateId: tplId,
            prompt: act.prompt || '',
            targetDurationSec: targetDur,
            pacing: resolvedPacing,
            includeTitleCards: act.includeTitleCards !== false,
            assets,
            captions: bestCaptions,
            markers: curProj.markers,
            lang,
            provider: settingsRef.current.aiProvider,
            ollamaModel: settingsRef.current.ollamaModel,
            ollamaBaseUrl: settingsRef.current.ollamaBaseUrl,
            onProgress: (pct, stage) => {
              setMagicSummary(`${pct}% · ${stage}`);
            },
          });

          // Ensure linked A1 audio playback element exists for every video asset used in the story cut plan
          for (const a of visualAssets) {
            if (a.type === 'video' && !audioElementsRef.current.has(a.id)) {
              const linkedAudio = new Audio(a.url);
              linkedAudio.preload = 'auto';
              audioElementsRef.current.set(a.id, linkedAudio);
            }
          }

          commitProject(
            (prev) =>
              applyAutoEditPlanToProject(
                bestCaptions.length > prev.captions.length
                  ? { ...prev, captions: bestCaptions }
                  : prev,
                plan,
                assets,
                lang
              ),
            true
          );
          handleSeek(0);
          setTimelineZoomCmd({ mode: 'fit', rev: Date.now() });
          setMagicSummary(plan.summary);
          showToast(plan.summary);
          return plan.summary;
        }
      } catch (err: unknown) {
        const errMsg =
          err instanceof Error
            ? err.message
            : lang === 'tr'
              ? 'Otomatik kurgu kesimi başarısız oldu.'
              : 'Automatic highlight cut edit failed.';
        setMagicError(errMsg);
        showToast(errMsg);
        // The caller has to know that nothing was built.
        throw new Error(errMsg);
      } finally {
        setIsMagicApplying(false);
      }
    },
    [assets, capabilities.hasWebGPU, commitProject, gpuAvailable, handleSeek, lang, ocrConfig.corner, ocrConfig.intervalSec, registerSubtitleAsset, showToast]
  );

  // Late-bound refs to built-in studio tool handlers (transcription, translation, diarization, viral scan)
  // so applyMagicActions (and MCP/AI Kurgu chat) can await them cleanly without declaration-order issues.
  const studioToolRefs = useRef<{
    transcribe?: (opts?: {
      language?: TranscriptionLangCode;
      showCaptions?: boolean;
    }) => Promise<string | null>;
    translate?: (opts?: {
      targetLang?: TargetLangCode;
      displayMode?: CaptionDisplayMode;
    }) => Promise<string | null>;
    diarize?: (speakerCount: number) => Promise<string | null>;
    scanViral?: (signal?: AbortSignal) => Promise<ViralClipCandidate[]>;
    applyViralClip?: (clip: ViralClipCandidate) => void;
    runFaceTracking?: (mode?: Exclude<CameraTrackMode, 'off'>) => Promise<FaceTrackingOutcome>;
    openExport?: () => void;
    dubProject?: (opts: {
      targetLang?: TargetLangCode;
      originalAudioHandling?: OriginalAudioHandling;
      voiceGender?: 'male' | 'female';
    }) => Promise<string | null>;
  }>({});

  // Apply Structured Magic Actions (used by Gemini AI, Local Parser, AND MCP Bridge)
  // B-roll from the user's own media: speech windows matched to other footage, placed on V2.
  const handleAutoBroll = useCallback(
    async (params: { maxInserts?: number; durationSec?: number } = {}): Promise<string> => {
      const live = projectRef.current;
      const words = live.captions.length > 0 ? live.captions : live.translatedCaptions;
      const tr = lang === 'tr';
      if (words.length === 0) {
        const msg = tr ? 'B-roll için önce videonun deşifresi gerekiyor.' : 'B-roll needs a transcript first.';
        showToast(msg);
        return msg;
      }
      const sources = brollSources(live, assets, sceneAnalyses);
      if (sources.length === 0) {
        const msg = tr
            ? 'B-roll için kütüphanede ana videodan başka video veya görsel yok.'
            : 'No other videos or images in the Media library to cut away to.';
        showToast(msg);
        return msg;
      }
      const windows = buildBrollWindows(words);
      // Meaning match against scene analyses, when the on-device index is ready.
      const semantic = new Map<string, number>();
      const index = getSemanticIndex();
      if (index.isReady() && sceneAnalyses.length > 0) {
        const deadline = Date.now() + 8000;
        for (let i = 0; i < Math.min(windows.length, 40) && Date.now() < deadline; i++) {
          try {
            const hits = await index.searchScenes(windows[i].text, 4);
            for (const h of hits) {
              const src = sources.find((x) => x.name === h.assetName);
              // e5 cosine scores sit in a narrow band; map 0.76..0.88 onto 0..1.
              if (src) semantic.set(`${i}|${src.assetId}`, Math.max(0, Math.min(1, (h.score - 0.76) / 0.12)));
            }
          } catch {
            break;
          }
        }
      }
      const suggestions = suggestBroll(
        windows,
        sources,
        {
          maxInserts: Math.max(1, Math.min(12, Math.round(params.maxInserts ?? 6))),
          durationSec: Math.max(1.5, Math.min(8, params.durationSec ?? 3.5)),
        },
        semantic.size ? (wi, assetId) => semantic.get(`${wi}|${assetId}`) : undefined
      );
      if (suggestions.length === 0) {
        const msg = tr
            ? 'Konuşmayla eşleşen B-roll bulunamadı. Dosya adlarını anlamlı yapmak veya Sahne Analizi çalıştırmak eşleşmeyi artırır.'
            : 'No footage matched the speech. Descriptive file names or a scene analysis improve matching.';
        showToast(msg);
        return msg;
      }
      // Count from the live project: the state updater itself may run later.
      const placedCount = applyBrollSuggestions(projectRef.current, assets, suggestions).placed.length;
      commitProject((prev) => applyBrollSuggestions(prev, assets, suggestions).project, true);
      const msg =
        placedCount === 0
          ? tr
            ? 'Önerilen yerlerin hepsinde V2 dolu olduğu için yeni B-roll eklenmedi.'
            : 'Every suggested spot already has a clip on V2, so nothing was added.'
          : tr
            ? `${placedCount} B-roll ara çekimi V2'ye eklendi (Ctrl+Z ile geri alınabilir).`
            : `Placed ${placedCount} B-roll cutaways on V2 (Ctrl+Z to undo).`;
      showToast(msg);
      return msg;
    },
    [assets, commitProject, lang, sceneAnalyses, showToast]
  );

  // Runs one batch: either neighbouring synchronous actions or a single studio tool.
  const applyActionBatch = useCallback(
    async (actions: MagicAction[], signal?: AbortSignal): Promise<string | null> => {
      if (actions.length === 0) return null;

      const asyncActions = actions.filter((a) => ASYNC_ACTION_TYPES.has(a.type));
      const syncActions = actions.filter((a) => !ASYNC_ACTION_TYPES.has(a.type));
      const syncSummaries = new Set<string>();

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
            // A clip that is gone must not turn into an edit of some other clip.
            if (clipId) return next.clips.some((c) => c.id === clipId) ? [clipId] : [];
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
            } else if (act.type === 'set_video_effect' && act.effectId) {
              const ids = new Set(resolveTargetClipIds(act.clipId));
              const intensity =
                typeof act.effectIntensity === 'number' && Number.isFinite(act.effectIntensity)
                  ? Math.max(0.1, Math.min(1, act.effectIntensity))
                  : 0.75;
              next.clips = next.clips.map((c) =>
                ids.has(c.id)
                  ? { ...c, videoEffect: act.effectId, videoEffectIntensity: intensity }
                  : c
              );
            } else if (act.type === 'clear_effect') {
              const ids = new Set(resolveTargetClipIds(act.clipId));
              next.clips = next.clips.map((c) =>
                ids.has(c.id) ? { ...c, videoEffect: 'none' } : c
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
              const transDur =
                typeof act.transitionDurationSec === 'number' &&
                Number.isFinite(act.transitionDurationSec)
                  ? Math.max(0.15, Math.min(2.5, act.transitionDurationSec))
                  : undefined;
              next.clips = next.clips.map((c) =>
                ids.has(c.id)
                  ? {
                      ...c,
                      transitionIn: act.transitionIn ?? c.transitionIn,
                      transitionOut: act.transitionOut ?? c.transitionOut,
                      transitionDuration: transDur ?? c.transitionDuration,
                      fadeIn: act.fadeInSec ?? c.fadeIn,
                      fadeOut: act.fadeOutSec ?? c.fadeOut,
                    }
                  : c
              );
            } else if (act.type === 'clear_transitions') {
              const ids = new Set(resolveTargetClipIds(act.clipId));
              const edge = act.edge ?? 'both';
              next.clips = next.clips.map((c) => {
                if (!ids.has(c.id)) return c;
                return {
                  ...c,
                  transitionIn: edge === 'in' || edge === 'both' ? 'none' : c.transitionIn,
                  transitionOut: edge === 'out' || edge === 'both' ? 'none' : c.transitionOut,
                };
              });
            } else if (act.type === 'set_audio') {
              if (act.targetLufs) next.targetLufs = act.targetLufs;
              if (typeof act.volume === 'number' || typeof act.muted === 'boolean') {
                const ids = new Set(resolveTargetClipIds(act.clipId));
                next.clips = next.clips.map((c) =>
                  ids.has(c.id)
                    ? {
                        ...c,
                        volume:
                          typeof act.volume === 'number'
                            ? Math.max(0, Math.min(2, act.volume))
                            : c.volume,
                        audioMuted: typeof act.muted === 'boolean' ? act.muted : c.audioMuted,
                      }
                    : c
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
            } else if (act.type === 'toggle_captions') {
              next.captionStyle = {
                ...next.captionStyle,
                showCaptions:
                  typeof act.showCaptions === 'boolean'
                    ? act.showCaptions
                    : next.captionStyle.showCaptions,
                displayMode:
                  (act.displayMode as string) === 'translated'
                    ? 'translation'
                    : (act.displayMode ?? next.captionStyle.displayMode),
                showSpeakerNames:
                  typeof act.showSpeakerNames === 'boolean'
                    ? act.showSpeakerNames
                    : next.captionStyle.showSpeakerNames,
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
                    : isProfaneWord(
                        w.text,
                        next.captionStyle.customProfanity,
                        settingsRef.current.profanitySensitivity
                      );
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
            } else if (act.type === 'trim_clip') {
              const rawAct = act as unknown as Record<string, unknown>;
              const toPosNum = (v: unknown): number | undefined => {
                if (v === undefined || v === null || v === '') return undefined;
                const n = Number(v);
                return Number.isFinite(n) && n > 0 ? n : undefined;
              };
              const targetDur = toPosNum(
                act.durationSec ?? act.targetDurationSec ?? rawAct.endTime ?? act.outPoint
              );
              const trimStart = toPosNum(act.trimStartSec);
              const trimEnd = toPosNum(act.trimEndSec);

              if (targetDur !== undefined && !act.clipId) {
                // Whole-video / timeline target duration trim (e.g. "videoyu 59 saniye yap")
                const safeTargetEnd = Math.max(0.3, Number(targetDur.toFixed(3)));
                const trimmedClips: TimelineClip[] = [];
                for (const c of next.clips) {
                  let startTime = c.startTime;
                  let sourceOffset = c.sourceOffset;
                  let duration = c.duration;
                  if (trimStart !== undefined && startTime < 0.05) {
                    const cut = Math.min(Math.max(0, duration - 0.3), trimStart);
                    sourceOffset = Number((sourceOffset + cut * c.speed).toFixed(3));
                    duration = Number(Math.max(0.3, duration - cut).toFixed(3));
                  }
                  if (startTime >= safeTargetEnd - 0.05) {
                    continue;
                  }
                  if (startTime + duration > safeTargetEnd) {
                    duration = Number(Math.max(0.3, safeTargetEnd - startTime).toFixed(3));
                  } else if (
                    startTime < 0.05 &&
                    next.clips.filter((x) => x.trackId === c.trackId).length === 1 &&
                    duration < safeTargetEnd &&
                    c.sourceDuration > 0
                  ) {
                    const maxAvail = Math.max(
                      duration,
                      (c.sourceDuration - sourceOffset) / Math.max(0.1, c.speed)
                    );
                    duration = Number(Math.min(safeTargetEnd, maxAvail).toFixed(3));
                  }
                  trimmedClips.push({ ...c, startTime, sourceOffset, duration });
                }
                if (trimmedClips.length > 0) {
                  next.clips = trimmedClips;
                }
                // Trim captions & in/out markers past the new end so totalDuration reflects the trimmed length
                if (next.captions.length > 0) {
                  next.captions = next.captions
                    .filter((w) => w.startTime < safeTargetEnd)
                    .map((w) =>
                      w.endTime > safeTargetEnd ? { ...w, endTime: safeTargetEnd } : w
                    );
                }
                if (next.translatedCaptions.length > 0) {
                  next.translatedCaptions = next.translatedCaptions
                    .filter((w) => w.startTime < safeTargetEnd)
                    .map((w) =>
                      w.endTime > safeTargetEnd ? { ...w, endTime: safeTargetEnd } : w
                    );
                }
                if (next.inOut.outPoint != null && next.inOut.outPoint > safeTargetEnd) {
                  next.inOut = { ...next.inOut, outPoint: safeTargetEnd };
                }
              } else {
                const id = resolveTargetClipIds(act.clipId)[0];
                const primaryClip = next.clips.find((c) => c.id === id);
                const linkedGroup = primaryClip?.linkGroupId;
                const affectedIds = new Set<string>(
                  primaryClip
                    ? next.clips
                        .filter(
                          (c) =>
                            c.id === primaryClip.id ||
                            (linkedGroup !== undefined && c.linkGroupId === linkedGroup)
                        )
                        .map((c) => c.id)
                    : []
                );
                next.clips = next.clips.map((c) => {
                  if (!affectedIds.has(c.id)) return c;
                  let startTime = c.startTime;
                  let sourceOffset = c.sourceOffset;
                  let duration = c.duration;
                  if (trimStart !== undefined) {
                    const cut = Math.min(Math.max(0, duration - 0.3), trimStart);
                    startTime = Number((startTime + cut).toFixed(3));
                    sourceOffset = Number((sourceOffset + cut * c.speed).toFixed(3));
                    duration = Number(Math.max(0.3, duration - cut).toFixed(3));
                  }
                  if (targetDur !== undefined) {
                    const maxAvail =
                      c.sourceDuration > 0
                        ? Math.max(duration, (c.sourceDuration - sourceOffset) / Math.max(0.1, c.speed))
                        : targetDur;
                    duration = Number(Math.max(0.3, Math.min(maxAvail, targetDur)).toFixed(3));
                  } else if (trimEnd !== undefined) {
                    const cut = Math.min(Math.max(0, duration - 0.3), trimEnd);
                    duration = Number(Math.max(0.3, duration - cut).toFixed(3));
                  }
                  return { ...c, startTime, sourceOffset, duration };
                });
                const maxClipEnd = next.clips.reduce(
                  (m, c) => Math.max(m, c.startTime + c.duration),
                  0
                );
                if (maxClipEnd > 0 && (targetDur !== undefined || trimEnd !== undefined)) {
                  next.captions = next.captions
                    .filter((w) => w.startTime < maxClipEnd)
                    .map((w) => (w.endTime > maxClipEnd ? { ...w, endTime: maxClipEnd } : w));
                  next.translatedCaptions = next.translatedCaptions
                    .filter((w) => w.startTime < maxClipEnd)
                    .map((w) => (w.endTime > maxClipEnd ? { ...w, endTime: maxClipEnd } : w));
                }
              }
            } else if (act.type === 'move_clip' && typeof act.startTime === 'number') {
              const id = resolveTargetClipIds(act.clipId)[0];
              const targetTrackValid =
                act.trackId && next.tracks.some((t) => t.id === act.trackId) ? act.trackId : undefined;
              next.clips = next.clips.map((c) =>
                c.id === id
                  ? {
                      ...c,
                      startTime: Math.max(0, Number(act.startTime!.toFixed(3))),
                      trackId: targetTrackValid ?? c.trackId,
                    }
                  : c
              );
            } else if (act.type === 'delete_clip') {
              const id = resolveTargetClipIds(act.clipId)[0];
              if (id) {
                next.clips = next.clips.filter((c) => c.id !== id);
              }
            } else if (act.type === 'duplicate_clip') {
              const id = resolveTargetClipIds(act.clipId)[0];
              const target = next.clips.find((c) => c.id === id);
              if (target) {
                next.clips.push({
                  ...target,
                  id: `clip_dup_m_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
                  startTime: Number((target.startTime + target.duration).toFixed(3)),
                  linkGroupId: undefined,
                });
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
              next = detachClipAudio(next, id).project;
            } else if (act.type === 'add_text_layer' || act.type === 'update_text_layer') {
              const isUpdate = act.type === 'update_text_layer';
              const target = isUpdate
                ? act.clipId
                  ? next.clips.find((c) => c.id === act.clipId && c.type === 'text')
                  : next.clips.find((c) => c.id === selectedClipId && c.type === 'text') ||
                  [...next.clips].reverse().find((c) => c.type === 'text')
                : undefined;
              if (isUpdate && !target) continue;
              const baseCfg = target?.textConfig ?? {
                content: lang === 'tr' ? 'YENİ BAŞLIK' : 'NEW TITLE',
                fontFamily: 'Plus Jakarta Sans',
                fontSize: 64,
                fontWeight: 800,
                color: '#F4F4F5',
                bgColor: 'rgba(9, 9, 11, 0.72)',
                align: 'center' as const,
              };
              const textConfig = {
                ...baseCfg,
                content: act.textContent?.trim() ? act.textContent : baseCfg.content,
                subtext: act.subtext !== undefined ? act.subtext || undefined : baseCfg.subtext,
                fontFamily: act.fontFamily?.trim() ? act.fontFamily : baseCfg.fontFamily,
                fontSize: clampNum(act.fontSize, 12, 220) ?? baseCfg.fontSize,
                fontWeight: clampNum(act.fontWeight, 300, 900) ?? baseCfg.fontWeight,
                color: safeColor(act.textColor) ?? baseCfg.color,
                bgColor: safeColor(act.bgColor) ?? baseCfg.bgColor,
                align: act.align === 'left' || act.align === 'right' || act.align === 'center' ? act.align : baseCfg.align,
              };
              const baseTransform = target?.transform ?? { ...DEFAULT_TRANSFORM };
              const transform = {
                ...baseTransform,
                y:
                  clampNum(act.offsetY, -500, 500) ??
                  (act.position ? LAYER_POSITION_Y[act.position] : baseTransform.y),
                x: clampNum(act.offsetX, -500, 500) ?? baseTransform.x,
                opacity: clampNum(act.opacity, 0, 1) ?? baseTransform.opacity,
              };
              const startTime = clampNum(act.timeSec, 0, 36000);
              const duration = clampNum(act.durationSec, 0.5, 60);
              if (target) {
                next.clips = next.clips.map((c) =>
                  c.id === target.id
                    ? {
                        ...c,
                        name: textConfig.content.slice(0, 40),
                        textConfig,
                        transform,
                        startTime: startTime !== undefined ? Number(startTime.toFixed(2)) : c.startTime,
                        duration: duration ?? c.duration,
                      }
                    : c
                );
              } else {
                const layerStart = Number((startTime ?? currentTimeRef.current).toFixed(2));
                const layerDur = duration ?? 3.5;
                next.clips.push({
                  id: newLayerId('txt'),
                  assetId: '',
                  trackId: allocOverlayTrack(next, layerStart, layerDur),
                  name: textConfig.content.slice(0, 40),
                  type: 'text',
                  startTime: layerStart,
                  duration: layerDur,
                  sourceOffset: 0,
                  sourceDuration: 30,
                  color: { ...DEFAULT_COLOR_GRADE },
                  speed: 1,
                  speedRamp: 'constant',
                  transform,
                  transitionIn: 'cross_dissolve',
                  transitionOut: 'cross_dissolve',
                  fadeIn: 0.2,
                  fadeOut: 0.2,
                  volume: 0,
                  audioFadeIn: 0,
                  audioFadeOut: 0,
                  textConfig,
                });
              }
            } else if (act.type === 'add_solid_layer' || act.type === 'update_solid_layer') {
              const isUpdate = act.type === 'update_solid_layer';
              const target = isUpdate
                ? act.clipId
                  ? next.clips.find((c) => c.id === act.clipId && c.type === 'solid')
                  : next.clips.find((c) => c.id === selectedClipId && c.type === 'solid') ||
                  [...next.clips].reverse().find((c) => c.type === 'solid')
                : undefined;
              if (isUpdate && !target) continue;
              const baseCfg = target?.solidConfig ?? { color: '#141B2D', secondaryColor: '#09090B', gradient: false };
              const solidConfig = {
                color: safeColor(act.solidColor) ?? baseCfg.color,
                secondaryColor: safeColor(act.secondaryColor) ?? baseCfg.secondaryColor,
                gradient: typeof act.gradient === 'boolean' ? act.gradient : baseCfg.gradient,
              };
              const baseTransform = target?.transform ?? { ...DEFAULT_TRANSFORM, opacity: 0.85 };
              const transform = { ...baseTransform, opacity: clampNum(act.opacity, 0, 1) ?? baseTransform.opacity };
              const startTime = clampNum(act.timeSec, 0, 36000);
              const duration = clampNum(act.durationSec, 0.5, 60);
              if (target) {
                next.clips = next.clips.map((c) =>
                  c.id === target.id
                    ? {
                        ...c,
                        solidConfig,
                        transform,
                        startTime: startTime !== undefined ? Number(startTime.toFixed(2)) : c.startTime,
                        duration: duration ?? c.duration,
                      }
                    : c
                );
              } else {
                const layerStart = Number((startTime ?? currentTimeRef.current).toFixed(2));
                const layerDur = duration ?? 3.5;
                next.clips.push({
                  id: newLayerId('sol'),
                  assetId: '',
                  trackId: allocOverlayTrack(next, layerStart, layerDur),
                  name: 'Solid',
                  type: 'solid',
                  startTime: layerStart,
                  duration: layerDur,
                  sourceOffset: 0,
                  sourceDuration: 30,
                  color: { ...DEFAULT_COLOR_GRADE },
                  speed: 1,
                  speedRamp: 'constant',
                  transform,
                  transitionIn: 'cross_dissolve',
                  transitionOut: 'cross_dissolve',
                  fadeIn: 0.2,
                  fadeOut: 0.2,
                  volume: 0,
                  audioFadeIn: 0,
                  audioFadeOut: 0,
                  solidConfig,
                });
              }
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
                const before = next.clips;
                next.clips = next.clips
                  .filter((c) => c.id !== id)
                  .map((c) =>
                    c.trackId === target.trackId && c.startTime >= target.startTime + target.duration - 0.02
                      ? { ...c, startTime: Math.max(0, c.startTime - target.duration) }
                      : c
                  );
                next.cropFrame = moveFramingWithClips(next.cropFrame, before, next.clips);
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
              next.cropFrame = moveFramingWithClips(next.cropFrame, next.clips, compacted);
              next.clips = compacted;
            } else if (act.type === 'seek' && typeof act.timeSec === 'number') {
              handleSeek(act.timeSec);
            } else if (act.type === 'cut_range') {
              const s = Number(act.startTime ?? act.inPoint ?? 0);
              const e = Number(act.endTime ?? act.outPoint ?? 0);
              if (Number.isFinite(s) && Number.isFinite(e) && e > s + 0.05) {
                next = applyCutRange(next, { startTime: s, endTime: e, ripple: act.ripple !== false });
              }
            } else if (act.type === 'keep_range') {
              const s = Number(act.startTime ?? act.inPoint ?? 0);
              const e = Number(act.endTime ?? act.outPoint ?? 0);
              if (Number.isFinite(s) && Number.isFinite(e) && e > s + 0.1) {
                next = applyKeepRange(next, { startTime: s, endTime: e });
              }
            } else if (act.type === 'remove_filler_words') {
              const res = applyRemoveFillerWords(next, {
                words: Array.isArray(act.words) ? act.words : undefined,
                ripple: act.ripple !== false,
              });
              next = res.project;
              syncSummaries.add(
                res.removedCount > 0
                  ? lang === 'tr'
                    ? `${res.removedCount} dolgu kelimesi (${res.savedSec.toFixed(1)}s) temizlendi`
                    : `Removed ${res.removedCount} filler word(s) (${res.savedSec.toFixed(1)}s)`
                  : lang === 'tr'
                    ? 'Transkriptte dolgu kelimesi bulunamadı'
                    : 'No filler words detected in transcript'
              );
            } else if (act.type === 'cut_by_transcript' && typeof act.query === 'string') {
              const res = applyCutByTranscript(next, {
                query: act.query,
                keep: Boolean(act.keep),
                paddingSec: act.paddingSec,
              });
              next = res.project;
              syncSummaries.add(
                res.matchCount > 0
                  ? lang === 'tr'
                    ? `"${act.query}" eşleşen ${res.matchCount} bölüm ${act.keep ? 'bırakıldı' : 'kesildi'}`
                    : `${act.keep ? 'Kept' : 'Cut'} ${res.matchCount} segment(s) matching "${act.query}"`
                  : lang === 'tr'
                    ? `Transkriptte "${act.query}" bulunamadı`
                    : `No transcript match for "${act.query}"`
              );
            } else if (act.type === 'set_transform') {
              const ids = new Set(resolveTargetClipIds(act.clipId));
              next = applySetTransform(next, ids, {
                scale: act.scale,
                x: act.x ?? act.offsetX,
                y: act.y ?? act.offsetY,
                rotation: act.rotation,
                opacity: act.opacity,
                flipH: act.flipH,
                flipV: act.flipV,
                reset: act.reset,
              });
            } else if (act.type === 'add_zoom_punch') {
              next = applyAddZoomPunch(next, {
                startTime: act.startTime ?? act.timeSec ?? next.clips.find((c) => c.id === act.clipId)?.startTime,
                endTime: act.endTime,
                durationSec: act.durationSec,
                targetScale: act.targetScale ?? act.scale,
                zoomStyle: act.zoomStyle,
                playheadSec: currentTimeRef.current,
              });
            } else if (act.type === 'auto_duck_music') {
              const res = applyAutoDuckMusic(next, {
                duckLevel: act.duckLevel,
                trackId: act.trackId,
              });
              next = res.project;
              syncSummaries.add(autoDuckMessage(res, lang));
            } else if (act.type === 'set_audio_fade') {
              const ids = new Set(resolveTargetClipIds(act.clipId));
              next = applySetAudioFade(next, ids, {
                fadeInSec: act.fadeInSec,
                fadeOutSec: act.fadeOutSec,
              });
            } else if (act.type === 'enhance_speech') {
              const ids = new Set(resolveTargetClipIds(act.clipId));
              next = applyEnhanceSpeech(next, ids, {
                enabled: act.enabled,
                preset: act.enhancePreset,
              });
            } else if (act.type === 'add_media_to_timeline') {
              const res = applyAddMediaToTimeline(next, assets, {
                assetId: act.assetId,
                assetName: act.assetName,
                trackId: act.trackId,
                startTime: act.startTime ?? act.timeSec,
                durationSec: act.durationSec,
                asBroll: act.asBroll,
                playheadSec: currentTimeRef.current,
              });
              next = res.project;
              if (res.addedAssetName) {
                syncSummaries.add(
                  lang === 'tr'
                    ? `"${res.addedAssetName}" zaman çizelgesine eklendi`
                    : `Added "${res.addedAssetName}" to timeline`
                );
              }
            } else if (act.type === 'apply_transition_all') {
              const targetTrack = act.trackId || 'V1';
              const hasVideoOnTrack = next.clips.some(
                (c) => c.trackId === targetTrack && c.type === 'video'
              );
              const res = applyTransitionAll(next, {
                transition: act.transition ?? act.transitionIn ?? 'cross_dissolve',
                durationSec: act.durationSec ?? act.transitionDurationSec ?? 0.45,
                trackId: targetTrack,
                videoOnly: hasVideoOnTrack,
                includeOuterEdges: true,
              });
              next = res.project;
              if (res.updatedCount > 0) {
                syncSummaries.add(
                  lang === 'tr'
                    ? `${targetTrack} kanalındaki ${res.updatedCount} video klibe geçiş uygulandı`
                    : `Applied transition to ${res.updatedCount} video clip(s) on ${targetTrack}`
                );
              }
            } else if (act.type === 'split_by_interval') {
              const res = applySplitByInterval(next, sceneAnalyses, {
                intervalSec: act.intervalSec ?? act.durationSec,
                byScenes: act.byScenes,
              });
              next = res.project;
              if (res.cutCount > 0) {
                syncSummaries.add(
                  lang === 'tr'
                    ? `Video ${res.cutCount} noktadan bölündü`
                    : `Split video at ${res.cutCount} point(s)`
                );
              }
            } else if (act.type === 'reorder_clip' && typeof act.toIndex === 'number') {
              const res = applyReorderClip(next, {
                clipId: act.clipId,
                fromIndex: act.fromIndex,
                toIndex: act.toIndex,
                trackId: act.trackId,
              });
              next = res.project;
            } else if (act.type === 'generate_chapters') {
              const res = applyGenerateChapters(next, sceneAnalyses, {
                maxChapters: act.maxChapters,
                lang,
                sceneCuts: next.directorSceneCuts,
                preferScenes: true,
              });
              next = res.project;
              if (res.chapterCount > 0) {
                syncSummaries.add(
                  lang === 'tr'
                    ? `${res.chapterCount} bölüm (chapter) işaretçisi oluşturuldu`
                    : `Created ${res.chapterCount} chapter marker(s)`
                );
              }
            } else if (act.type === 'add_lower_third') {
              const posRaw = act.position as string | undefined;
              const l3Pos =
                posRaw === 'bottom_right' || posRaw === 'bottom_center'
                  ? posRaw
                  : 'bottom_left';
              next = applyAddLowerThird(next, {
                name: act.name ?? act.textContent,
                role: act.role ?? act.subtext,
                timeSec: act.timeSec ?? act.startTime,
                durationSec: act.durationSec,
                accentColor: act.accentColor ?? act.bgColor,
                position: l3Pos,
                playheadSec: currentTimeRef.current,
              });
            }
          }

          return next;
        });
        await new Promise((resolve) => setTimeout(resolve, 25));
      }

      const asyncSummaries: string[] = [...syncSummaries];
      for (const act of asyncActions) {
        if (act.type === 'cut_to_beat') await handleCutToBeat();
        else if (act.type === 'auto_balance_audio') await handleAutoBalanceAudio();
        else if (act.type === 'jump_cut_silences' || act.type === 'remove_silences') {
          const resMsg = await handleJumpCutSilences();
          if (resMsg) asyncSummaries.push(resMsg);
        }
        else if (act.type === 'transcribe_media') {
          // Always auto-detect the video's spoken language unless the user explicitly specified one
          const resMsg = await studioToolRefs.current.transcribe?.({
            language: act.transcriptionLang ?? 'auto',
            showCaptions: act.showCaptions,
          });
          if (resMsg) asyncSummaries.push(resMsg);
          // Allow React state commit to flush before any chained translate_captions / detect_speakers action.
          await new Promise((resolve) => setTimeout(resolve, 80));
        } else if (act.type === 'translate_captions') {
          const resMsg = await studioToolRefs.current.translate?.({
            targetLang: act.targetLang,
            displayMode: act.displayMode,
          });
          if (resMsg) asyncSummaries.push(resMsg);
        } else if (act.type === 'dub_project') {
          const resMsg = await studioToolRefs.current.dubProject?.({
            targetLang: act.targetLang,
            originalAudioHandling: act.originalAudioHandling,
            voiceGender: act.voiceGender,
          });
          if (resMsg) asyncSummaries.push(resMsg);
        } else if (act.type === 'detect_speakers') {
          // 0 = detect the number of speakers automatically.
          const count = typeof act.speakerCount === 'number' ? Math.max(0, Math.min(6, Math.round(act.speakerCount))) : 0;
          const resMsg = await studioToolRefs.current.diarize?.(count);
          asyncSummaries.push(
            resMsg || (lang === 'tr' ? 'Konuşmacı ayrımı yapılamadı.' : 'Speaker diarization did not run.')
          );
        } else if (act.type === 'scan_viral_clips') {
          if (signal?.aborted) throw new DOMException('aborted', 'AbortError');
          const found = (await studioToolRefs.current.scanViral?.(signal)) ?? viralCandidatesRef.current;
          if (signal?.aborted) throw new DOMException('aborted', 'AbortError');
          if (found.length > 0) {
            const fmtTime = (sec: number) => {
              const s = Math.max(0, Math.round(sec));
              return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
            };
            const list = found
              .slice(0, 6)
              .map(
                (c, i) =>
                  `${i + 1}) "${c.title}" (${fmtTime(c.startTime)}–${fmtTime(c.endTime)}, ${Math.round(c.durationSec)}s, ${lang === 'tr' ? 'skor' : 'score'} ${c.viralScore})`
              )
              .join('\n');
            asyncSummaries.push(
              lang === 'tr'
                ? `${found.length} viral sahne bulundu:\n${list}\n\nBulunan sahneler Viral AI sekmesinde de saklandı.`
                : `Found ${found.length} viral scene(s):\n${list}\n\nSaved in the Viral AI tab as well.`
            );
          } else {
            asyncSummaries.push(
              lang === 'tr'
                ? 'Viral klip taraması tamamlandı ancak uygun viral sahne bulunamadı.'
                : 'Viral clip scan completed, but no suitable viral scenes were found.'
            );
          }
        } else if (act.type === 'apply_viral_clip') {
          const found = [...viralCandidatesRef.current].sort((a, c) => c.viralScore - a.viralScore);
          const pick = act.candidateId ? found.find((c) => c.id === act.candidateId) : found[0];
          if (!pick || !(assets.some((a) => a.id === pick.assetId) || assets[pick.assetIndex])) {
            throw new Error(
              lang === 'tr'
                ? 'Uygulanacak viral sahne bulunamadı. Önce viral klip taraması yapılmalı.'
                : 'No matching viral moment. Run scan_viral_clips first and use one of its ids.'
            );
          }
          studioToolRefs.current.applyViralClip?.(pick);
          await new Promise((resolve) => setTimeout(resolve, 60));
          asyncSummaries.push(
            lang === 'tr'
              ? `"${pick.title}" 9:16 dikey klibe dönüştürüldü (${Math.round(pick.durationSec)} sn).`
              : `Turned "${pick.title}" into a 9:16 clip (${Math.round(pick.durationSec)}s).`
          );
        } else if (act.type === 'run_face_tracking') {
          const mode: Exclude<CameraTrackMode, 'off'> =
            act.trackingMode && act.trackingMode !== 'off' ? act.trackingMode : 'active_speaker';
          if (act.smoothingPreset || act.speakerDecisionMode) {
            commitProject((prev) => {
              const nextSmooth = act.smoothingPreset ?? prev.cropFrame.trackingSmoothing;
              return {
                ...prev,
                cropFrame: {
                  ...prev.cropFrame,
                  trackingMode: mode,
                  trackingSmoothing: nextSmooth,
                  smoothingParams: {
                    ...SMOOTHING_PRESET_PARAMS[nextSmooth],
                    ...(prev.cropFrame.smoothingParams ?? {}),
                    ...(act.speakerDecisionMode ? { speakerDecisionMode: act.speakerDecisionMode } : {}),
                  },
                },
              };
            });
            await new Promise((resolve) => setTimeout(resolve, 40));
          }
          const tracked = await studioToolRefs.current.runFaceTracking?.(mode);
          if (tracked && !tracked.ok) throw new Error(tracked.message);
          asyncSummaries.push(
            lang === 'tr' ? 'Aktif konuşmacı yüz takibi tamamlandı.' : 'Active-speaker face tracking completed.'
          );
        } else if (act.type === 'convert_to_shorts') {
          commitProject((prev) => ({
            ...prev,
            aspectRatio: '9:16',
            cropFrame: {
              ...prev.cropFrame,
              fitMode: 'fill',
              trackingMode: 'active_speaker',
            },
            captionStyle: {
              ...prev.captionStyle,
              showCaptions: act.includeCaptions !== false,
              animation: 'pop',
            },
          }));
          await new Promise((resolve) => setTimeout(resolve, 60));
          if (act.includeCaptions !== false && projectRef.current.captions.length === 0) {
            await studioToolRefs.current.transcribe?.({ language: 'auto', showCaptions: true });
            await new Promise((resolve) => setTimeout(resolve, 60));
          }
          const tracked =
            act.startFaceTracking !== false
              ? await studioToolRefs.current.runFaceTracking?.('active_speaker')
              : undefined;
          if (tracked && !tracked.ok) {
            asyncSummaries.push(
              lang === 'tr'
                ? `Video 9:16 formatına dönüştürüldü ama yüz takibi yapılamadı: ${tracked.message}`
                : `Converted to 9:16, but face tracking did not run: ${tracked.message}`
            );
          } else {
            asyncSummaries.push(
              lang === 'tr'
                ? 'Video 9:16 Shorts/Reels formatına dönüştürüldü (dikey kadraj + yüz takibi + altyazı).'
                : 'Converted to 9:16 Shorts/Reels (vertical framing + face tracking + captions).'
            );
          }
        } else if (act.type === 'auto_broll') {
          asyncSummaries.push(await handleAutoBroll({ maxInserts: act.maxInserts, durationSec: act.durationSec }));
        } else if (act.type === 'open_export') {
          studioToolRefs.current.openExport?.();
          asyncSummaries.push(
            lang === 'tr' ? 'Dışa aktarma penceresi açıldı.' : 'Opened Export dialog.'
          );
        } else if (act.type === 'zoom_timeline') {
          setTimelineZoomCmd({
            mode: act.zoomMode || 'fit',
            pxPerSec: act.pxPerSec,
            rev: Date.now() + Math.floor(Math.random() * 1000),
          });
        } else if (act.type === 'undo') {
          handleUndo();
        } else if (act.type === 'redo') {
          handleRedo();
        } else if (act.type === 'assemble_match_highlights' || act.type === 'assemble_auto_edit') {
          const resMsg = await handleExecuteMagicAutoCut(act);
          if (resMsg) asyncSummaries.push(resMsg);
        } else if (act.type === 'apply_jl_cut') {
          const mode = act.cutType === 'l_cut' ? 'l_cut' : 'j_cut';
          const cutParams = { mode, overlapSec: act.overlapSec, seamIndex: act.clipIndex } as const;
          // Count from the live project: the state updater itself may run later.
          const seams = applyJLCut(projectRef.current, cutParams).appliedSeams;
          commitProject((prev) => applyJLCut(prev, cutParams).project, true);
          asyncSummaries.push(
            lang === 'tr'
              ? `${mode === 'j_cut' ? 'J-Cut' : 'L-Cut'} ${seams} kesim birleşimine uygulandı.`
              : `Applied ${mode === 'j_cut' ? 'J-Cut' : 'L-Cut'} to ${seams} seam(s).`
          );
        } else if (act.type === 'snap_cuts_to_beats') {
          const beats = Array.isArray(act.beatTimestamps) && act.beatTimestamps.length > 0
            ? act.beatTimestamps
            : (() => {
                const bpm = projectRef.current.detectedBpm || 120;
                const step = 60 / bpm;
                const total = Math.max(
                  10,
                  projectRef.current.clips.reduce((m, c) => Math.max(m, c.startTime + c.duration), 0)
                );
                const out: number[] = [];
                for (let t = 0; t <= total; t += step) out.push(Number(t.toFixed(3)));
                return out;
              })();
          const snapParams = { beatTimesSec: beats, maxSnapWindowSec: act.toleranceSec };
          const snapped = applyBeatSnapCuts(projectRef.current, snapParams).snappedCuts;
          commitProject((prev) => applyBeatSnapCuts(prev, snapParams).project, true);
          asyncSummaries.push(
            lang === 'tr'
              ? `${snapped} kesim noktası müzik vuruşuna hizalandı.`
              : `Snapped ${snapped} cut seam(s) to music beats.`
          );
        } else if (act.type === 'select_best_takes') {
          const pickTakes = (p: ProjectState) =>
            selectBestTakes(p.captions, { scriptText: act.scriptText, focalTrack: p.cropFrame.focalTrack });
          const cutWords = pickTakes(projectRef.current).cutWordCount;
          commitProject((prev) => ({ ...prev, captions: pickTakes(prev).updatedWords }), true);
          asyncSummaries.push(
            lang === 'tr'
              ? `En iyi çekim seçildi (${cutWords} tekrar kelimesi ayıklandı).`
              : `Selected best takes (${cutWords} repeated words trimmed).`
          );
        } else if (act.type === 'run_edit_qa') {
          const rep = handleRunEditQa();
          asyncSummaries.push(
            lang === 'tr'
              ? `Kurgu denetimi: ${rep.passedCount}/${rep.items.length} geçti, ${rep.warnCount} uyarı, ${rep.failCount} sorun.`
              : `Edit QA: ${rep.passedCount}/${rep.items.length} passed, ${rep.warnCount} warn, ${rep.failCount} fail.`
          );
        } else if (act.type === 'apply_qa_fixes') {
          if (act.checkId) {
            handleFixEditQaIssue(act.checkId as EditQaCheckId);
          } else {
            handleFixAllEditQa();
          }
          asyncSummaries.push(
            lang === 'tr' ? 'Kurgu denetimi düzeltmeleri uygulandı.' : 'Applied edit QA fixes.'
          );
        }
      }
      return asyncSummaries.length > 0 ? asyncSummaries.join(' · ') : null;
    },
    [
      assets,
      commitProject,
      handleAutoBalanceAudio,
      handleAutoBroll,
      handleCutToBeat,
      handleExecuteMagicAutoCut,
      handleFixAllEditQa,
      handleFixEditQaIssue,
      handleJumpCutSilences,
      handleRedo,
      handleRunEditQa,
      handleSeek,
      handleUndo,
      lang,
      sceneAnalyses,
      selectedClipId,
    ]
  );

  const applyMagicActions = useCallback(
    async (
      actions: MagicAction[],
      signal?: AbortSignal,
      onSkipped?: (types: string[], reason: string) => void
    ): Promise<string | null> => {
      if (actions.length === 0) return null;
      const summaries: string[] = [];
      let done = 0;
      for (const batch of splitActionBatches(actions)) {
        if (signal?.aborted) throw new DOMException('aborted', 'AbortError');
        try {
          const summary = await applyActionBatch(batch, signal);
          if (summary) summaries.push(summary);
          done += batch.length;
          // Let React commit before the next batch reads the project.
          await new Promise((resolve) => setTimeout(resolve, 25));
        } catch (err: unknown) {
          if ((err as { name?: string })?.name === 'AbortError' || done === 0) throw err;
          const reason = err instanceof Error ? err.message : String(err);
          const skippedTypes = actions.slice(done).map((a) => a.type);
          const skipped = skippedTypes.join(', ');
          onSkipped?.(skippedTypes, reason);
          summaries.push(
            lang === 'tr'
              ? `Uygulanamadı (${skipped}): ${reason}`
              : `Not applied (${skipped}): ${reason}`
          );
          break;
        }
      }
      // Run Auto-QA automatically after mutating AI edit batches
      const isReadOnlyQaOnly = actions.every(
        (a) => a.type === 'run_edit_qa' || a.type === 'zoom_timeline' || a.type === 'open_export'
      );
      if (actions.length > 0 && !isReadOnlyQaOnly) {
        setTimeout(() => {
          setEditQaReport(runEditQaAudit(projectRef.current, lang));
        }, 80);
      }
      return summaries.length > 0 ? summaries.join(' · ') : null;
    },
    [applyActionBatch, lang]
  );

  const showExternalAgentCursor = useCallback((cursor: AgentCursorState | null) => {
    if (agentCursorTimerRef.current) {
      clearTimeout(agentCursorTimerRef.current);
      agentCursorTimerRef.current = null;
    }
    setAgentCursor(cursor);
    if (cursor?.visible) {
      agentCursorTimerRef.current = setTimeout(() => {
        setAgentCursor(null);
      }, 3500);
    }
  }, []);

  // Assigned further down, once the tools it needs exist.
  const executeMcpItemRef = useRef<(item: McpItem) => Promise<void>>(async () => {});

  // Per-user isolated MCP live bridge (SSE + snapshot sync + personal MCP tokens)
  const {
    mcpConnected,
    mcpRoomId,
    mcpTokens,
    latestCreatedToken,
    isLoadingTokens: isLoadingMcpTokens,
    tokenError: mcpTokenError,
    refreshMcpTokens,
    createMcpToken,
    revokeMcpToken,
  } = useMcpBridge({
    projectRef,
    currentTimeRef,
    isPlayingRef,
    totalDuration,
    assets,
    executeMcpItemRef,
    showExternalAgentCursor,
    agentCursorTimerRef,
  });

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
    /** Set when the file plays in several cut pieces: the target then covers
     *  the whole stretch of the file (from time 0, at speed 1) and the words
     *  are laid onto the timeline through this list. */
    editList: EditSegment[] | null;
  } => {
    const applyInOutRange = (clip: TimelineClip, asset: MediaAsset) => {
      const inPt = project.inOut.inPoint;
      const outPt = project.inOut.outPoint;
      let segs = editListForAsset(project.clips, asset.id);
      if (!isSingleStretch(segs)) {
        if (inPt != null && outPt != null && outPt > inPt + 0.25) {
          const inRange = clipEditList(segs, inPt, outPt);
          if (inRange.length > 0) segs = inRange;
        }
        const span = sourceSpan(segs)!;
        return {
          file: asset.file!,
          asset,
          startTime: 0,
          sourceOffset: Number(span.start.toFixed(3)),
          duration: Number(Math.max(0.3, span.end - span.start).toFixed(3)),
          speed: 1,
          label: asset.name,
          inTimeline: true,
          editList: segs,
        };
      }
      const clipSpeed = Math.max(0.25, clip.speed || 1);
      let tStart = clip.startTime;
      let tEnd = clip.startTime + clip.duration;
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
        editList: null,
      };
    };

    // A fresh dub stays selected, but speech work means the recording under it.
    const recordingUnderDub =
      selectedClip && isDubClip(selectedClip)
        ? project.clips.find((c) => c.type === 'video' && Boolean(assetsMap.get(c.assetId)?.file))
        : undefined;
    if (recordingUnderDub) {
      return applyInOutRange(recordingUnderDub, assetsMap.get(recordingUnderDub.assetId)!);
    }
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
        editList: null,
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
      editList: null,
    };
  }, [assets, assetsMap, project.clips, project.inOut.inPoint, project.inOut.outPoint, selectedClip, totalDuration]);

  // If user transcribes an uploaded video that isn't placed on timeline yet, place it cleanly at 0.0s so captions & audio stay 100% locked
  const ensureTargetPlacedOnTimeline = useCallback(
    (target: { asset: MediaAsset | null; inTimeline: boolean }): number | null => {
      const asset = target.asset;
      if (target.inTimeline || !asset || asset.type === 'subtitle') return null;
      const clipKind: 'video' | 'audio' | 'image' = asset.type;
      const targetTrackId = clipKind === 'audio' ? 'A1' : 'V1';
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
          type: clipKind,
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
    async (
      modeOverride?: Exclude<CameraTrackMode, 'off'>,
      openCropOverlay = true
    ): Promise<FaceTrackingOutcome> => {
      const stopWith = (message: string): FaceTrackingOutcome => {
        showToast(message);
        return { ok: false, message };
      };
      if (faceTrackAbortRef.current) {
        return stopWith(
          lang === 'tr'
            ? 'Yüz takibi zaten çalışıyor. Bitmesini bekle ya da iptal et.'
            : 'Face tracking is already running. Wait for it to finish or cancel it.'
        );
      }
      const abort = new AbortController();
      faceTrackAbortRef.current = abort;
      const mode: Exclude<CameraTrackMode, 'off'> =
        modeOverride ??
        (projectRef.current.cropFrame.trackingMode === 'off'
          ? 'active_speaker'
          : projectRef.current.cropFrame.trackingMode);

      // The scan reads a hidden copy of the media, so playback can continue.
      setIsScanningFaceTrack(true);
      setFaceTrackProgress(0.05);
      setFaceTrackTelemetry(null);
      setFaceTrackStage(
        lang === 'tr' ? 'MediaPipe BlazeFace modeli hazırlanıyor...' : 'Loading MediaPipe BlazeFace...'
      );

      try {
        // Decoded audio already in memory gives the talking-face score a fine loudness curve.
        const lme = await loadLocalModelEngine().catch(() => null);
        const result = await scanVideoForFaceAndSpeakerTracking({
          audioForAsset: lme
            ? (id) => lme.peekCachedAudio16k([id, assetsMap.get(id)?.url])
            : undefined,
          clips: projectRef.current.clips,
          assets: assetsMap,
          mediaElements: mediaElementsRef.current,
          captions: projectRef.current.captions,
          speakers: projectRef.current.speakers ?? [],
          trackingMode: mode,
          scanSpeed: projectRef.current.cropFrame.trackingScanSpeed ?? 'auto',
          smoothing: projectRef.current.cropFrame.trackingSmoothing,
          smoothingParams: projectRef.current.cropFrame.smoothingParams,
          aspectRatio: projectRef.current.aspectRatio,
          preferGpu: settingsRef.current.computeDevice !== 'wasm',
          autoSplitWideDuo: Boolean(projectRef.current.cropFrame.autoSplitWideDuo),
          lang,
          isPreviewPlaying: () => isPlayingRef.current,
          signal: abort.signal,
          onProgress: (pct, stage, telemetry) => {
            setFaceTrackProgress(pct);
            setFaceTrackStage(stage);
            if (telemetry) setFaceTrackTelemetry(telemetry);
          },
        });

        // Cursor tracking follows the screen, so only an empty face scan has nothing to save.
        if (result.keyframes.length === 0 || (result.detectedFaceFrames === 0 && result.tracksFaces)) {
          return stopWith(
            lang === 'tr'
              ? 'Videoda yüz bulunamadı. Mevcut kadraj değiştirilmedi.'
              : 'No faces found in the video. The current framing was left as it was.'
          );
        }

        let linkedCount = 0;
        commitProject((prev) => ({
          ...prev,
          ...(() => {
            const linked = linkVoicesAndFaces(prev.captions, prev.speakers ?? [], result.faceIndex);
            linkedCount = linked.links;
            return { speakers: linked.speakers.length ? linked.speakers : prev.speakers, faceIndex: linked.faceIndex };
          })(),
          cropFrame: {
            ...prev.cropFrame,
            fitMode: 'fill',
            focalX: 0,
            focalY: 0,
            zoom: 1,
            verticalLayout: 'auto_speaker',
            trackingMode: mode,
            showTrackingOverlay: openCropOverlay,
            focalTrack: result.keyframes,
            rawFocalTrack: result.rawKeyframes,
            trackingEngineLabel: result.engineLabel,
          },
        }));
        if (openCropOverlay) {
          setCropOverlayOpen(true);
        }

        const splitNoteTr =
          result.autoSplitFrames > 0 ? ` · ${result.autoSplitFrames} ikili Split keyframe` : '';
        const splitNoteEn =
          result.autoSplitFrames > 0 ? ` · ${result.autoSplitFrames} auto 2-Up Split keyframes` : '';
        const peopleTr = ` · ${result.faceIndex.people.length} kişi${linkedCount ? `, ${linkedCount} ses eşleşti` : ''}`;
        const peopleEn = ` · ${result.faceIndex.people.length} people${linkedCount ? `, ${linkedCount} voices matched` : ''}`;
        const fpsTr = result.scanFps ? ` · saniyede ${Math.round(result.scanFps)} kare${result.sequentialDecode ? '' : ' (yavaş yol)'} · ${result.scanSeconds} sn` : '';
        const fpsEn = result.scanFps ? ` · ${Math.round(result.scanFps)} frames/s${result.sequentialDecode ? '' : ' (slow path)'} · ${result.scanSeconds} s` : '';
        showToast(
          lang === 'tr'
            ? `${result.engineLabel}: ${result.keyframes.length} düzenlenebilir keyframe (${result.detectedFaceFrames}/${result.totalSampledFrames} karede yüz${splitNoteTr}${peopleTr}${fpsTr}).`
            : `${result.engineLabel}: ${result.keyframes.length} editable keyframes (faces in ${result.detectedFaceFrames}/${result.totalSampledFrames} frames${splitNoteEn}${peopleEn}${fpsEn}).`
        );
        return { ok: true };
      } catch (err: unknown) {
        if (abort.signal.aborted) {
          return stopWith(
            lang === 'tr' ? 'Yüz takibi iptal edildi.' : 'Face tracking cancelled.'
          );
        }
        return stopWith(
          err instanceof Error
            ? err.message
            : lang === 'tr'
              ? 'Yüz takibi taraması başarısız oldu.'
              : 'Face tracking scan failed.'
        );
      } finally {
        faceTrackAbortRef.current = null;
        setIsScanningFaceTrack(false);
        setFaceTrackProgress(0);
        setFaceTrackStage('');
        setFaceTrackTelemetry(null);
      }
    },
    [assetsMap, commitProject, lang, showToast]
  );

  const handleCancelFaceTracking = useCallback(() => faceTrackAbortRef.current?.abort(), []);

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
    async (
      overrideTarget?: {
        file: File;
        startTime: number;
        duration: number;
        sourceOffset?: number;
        speed?: number;
      },
      languageOverride?: TranscriptionLangCode
    ) => {
      const effectiveGeminiLang = languageOverride ?? settings.transcriptionLang;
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
              editList: null,
            }
          : resolveTranscriptionTarget();

        const autoPlacedStart = ensureTargetPlacedOnTimeline(resolved);
        const timelineStart = autoPlacedStart ?? resolved.startTime;
        const clipSpeed = Math.max(0.25, resolved.speed || 1);

        const newWords: CaptionWord[] = [];
        let prevEnd = timelineStart;
        let estimatedChunks = 0;

        if (resolved.file) {
          const { pcm: pcm16k } = await (await loadLocalModelEngine()).resampleTo16kMonoFloat32(resolved.file, {
            startSec: resolved.sourceOffset,
            durationSec: resolved.duration * clipSpeed,
            cacheKey: resolved.asset?.id,
            fallbackUrl: resolved.asset?.url,
          });

          if (pcm16k.length > 0) {
            const SR = 16000;
            const CHUNK_SEC = 110;
            const chunkSamples = CHUNK_SEC * SR;
            const totalChunks = Math.max(1, Math.ceil(pcm16k.length / chunkSamples));

            for (let cIdx = 0; cIdx < totalChunks; cIdx++) {
              const startSample = cIdx * chunkSamples;
              const endSample = Math.min(pcm16k.length, startSample + chunkSamples);
              const slicePcm = pcm16k.subarray(startSample, endSample);
              if (slicePcm.length < SR * 0.25) continue;

              const chunkOffsetSec = startSample / SR;
              const encoded = encodePcm16kToWavBase64(slicePcm, CHUNK_SEC + 5);
              const pctBase = 15 + Math.round((cIdx / totalChunks) * 78);
              setTranscribeProgress(pctBase);
              setTranscribeStage(
                totalChunks > 1
                  ? lang === 'tr'
                    ? `Gemini AI tam maç sesini çözümlüyor (Parça ${cIdx + 1}/${totalChunks})...`
                    : `Gemini AI transcribing full audio (Part ${cIdx + 1}/${totalChunks})...`
                  : lang === 'tr'
                    ? 'Gemini AI ses pencerelerine kelimeleri kilitliyor...'
                    : 'Gemini AI locking words to speech windows...'
              );

              const resp = await fetch('/api/transcribe', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  audioBase64: encoded.base64,
                  mimeType: 'audio/wav',
                  durationSec: encoded.encodedDurationSec,
                  language: effectiveGeminiLang,
                  autoPunctuate: project.captionStyle.autoPunctuate,
                  detectProfanity: true,
                }),
              });

              const data = await resp.json();
              if (!resp.ok) {
                if (totalChunks > 1 && resp.status === 400) {
                  // Silent chunk (e.g. halftime break) — skip gracefully without aborting the match!
                  continue;
                }
                throw new Error(data.error || 'Transcription failed');
              }

              const rawWords = ((data.words as Array<{ text: string; censored?: boolean }>) || []).filter(
                (w) => typeof w?.text === 'string' && w.text.trim().length > 0
              );
              if (rawWords.length === 0) continue;

              // Gemini gives the text; the times come from the audio itself.
              setTranscribeStage(
                lang === 'tr'
                  ? 'Kelime zamanları ses üzerinden ölçülüyor...'
                  : 'Measuring word timings from the audio...'
              );
              const timing = await (await loadLocalModelEngine()).timeTranscriptAgainstAudio({
                tokens: rawWords.map((w) => w.text.trim()),
                pcm: slicePcm,
                language: settings.transcriptionLang,
                hasWebGpu: gpuAvailable || capabilities.hasWebGPU,
                computeDevice: settings.computeDevice,
              });
              if (timing.source === 'estimated') {
                estimatedChunks += 1;
                console.warn('[transcribe] word timing fell back to estimates:', timing.error);
              }

              timing.words.forEach((w, idx) => {
                const mappedStart = timelineStart + (chunkOffsetSec + Math.max(0, w.start)) / clipSpeed;
                const mappedEnd = timelineStart + (chunkOffsetSec + Math.max(w.end, w.start + 0.04)) / clipSpeed;
                const start = Number(Math.max(prevEnd, mappedStart).toFixed(2));
                const end = Number(Math.max(start + 0.04, mappedEnd).toFixed(2));
                prevEnd = end;
                const source = rawWords[idx];
                newWords.push({
                  id: `w_gem_${Date.now()}_${cIdx}_${idx}`,
                  text: w.text,
                  startTime: start,
                  endTime: end,
                  timing: w.timing,
                  censored:
                    Boolean(source?.censored) ||
                    isProfaneWord(
                      w.text,
                      project.captionStyle.customProfanity,
                      settings.profanitySensitivity
                    ),
                });
              });
            }
          }
        } else {
          throw new Error(
            lang === 'tr'
              ? 'Deşifre etmek için önce ses içeren bir video/ses dosyası ekleyin veya Mikrofon Kaydı yapın.'
              : 'Import a video/audio file with speech or record microphone audio first.'
          );
        }

        setTranscribeProgress(100);
        const placed = placeTranscriptWords(newWords, resolved, timelineStart);
        if (placed.timeline.length > 0) {
          const placedWords = placed.timeline;
          commitProject((prev) => ({ ...prev, captions: placedWords }));
          const stamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
          registerSubtitleAsset({
            name:
              lang === 'tr'
                ? `Deşifre T1 (${settings.transcriptionLang.toUpperCase()}) · ${stamp}`
                : `Transcript T1 (${settings.transcriptionLang.toUpperCase()}) · ${stamp}`,
            track: 'T1',
            origin: 'generated',
            langCode: settings.transcriptionLang,
            words: placedWords,
            source: resolved.asset ? { assetId: resolved.asset.id, words: placed.source } : undefined,
          });
          showToast(
            estimatedChunks > 0
              ? lang === 'tr'
                ? `${placedWords.length} kelime eklendi. Kelime zamanlama modeli yüklenemediği için zamanlar ses seviyesine göre tahmin edildi; internet bağlantısını kontrol edip tekrar deneyebilirsiniz.`
                : `${placedWords.length} words added. The word timing model could not load, so times were estimated from loudness; check your connection and try again.`
              : lang === 'tr'
                ? `ClipCut + Gemini ${placedWords.length} kelimeyi sesten ölçülen zamanlarla işledi ve Medya alanına ekledi.`
                : `ClipCut + Gemini added ${placedWords.length} words with timings measured from the audio, saved to Media.`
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
      registerSubtitleAsset,
      resolveTranscriptionTarget,
      settings.transcriptionLang,
      settings.computeDevice,
      settings.profanitySensitivity,
      gpuAvailable,
      capabilities.hasWebGPU,
      showToast,
    ]
  );

  // Faz 2: transcription on the GPU worker (faster-whisper / WhisperX + pyannote speakers).
  const [gpuStatus, setGpuStatus] = useState<GpuStatus | null>(null);
  useEffect(() => {
    let alive = true;
    const ctrl = new AbortController();
    const check = () => {
      if (document.visibilityState === 'hidden') return;
      void fetchGpuStatus(ctrl.signal).then((s) => {
        if (alive) setGpuStatus(s);
      });
    };
    check();
    const timer = window.setInterval(check, 30_000);
    return () => {
      alive = false;
      ctrl.abort();
      window.clearInterval(timer);
    };
  }, []);

  const handleRunGpuTranscribe = useCallback(async () => {
    setIsTranscribing(true);
    setTranscribeProgress(5);
    setTranscribeError(null);
    const say = (tr: string, en: string) => setTranscribeStage(lang === 'tr' ? tr : en);
    try {
      const resolved = resolveTranscriptionTarget();
      if (!resolved.file) {
        throw new Error(
          lang === 'tr'
            ? 'GPU deşifresi için önce ses içeren bir video veya ses dosyası ekleyin.'
            : 'Import a video or audio file with speech first.'
        );
      }
      const autoPlacedStart = ensureTargetPlacedOnTimeline(resolved);
      const timelineStart = autoPlacedStart ?? resolved.startTime;
      const clipSpeed = Math.max(0.25, resolved.speed || 1);
      say('Ses hazırlanıyor...', 'Preparing audio...');
      const { pcm } = await (await loadLocalModelEngine()).resampleTo16kMonoFloat32(resolved.file, {
        startSec: resolved.sourceOffset,
        durationSec: resolved.duration * clipSpeed,
        cacheKey: resolved.asset?.id,
        fallbackUrl: resolved.asset?.url,
      });
      if (pcm.length < 16000 * 0.5) throw new Error(lang === 'tr' ? 'Dosyada ses bulunamadı.' : 'No audio found.');
      setTranscribeProgress(9);
      say('Ses Opus olarak sıkıştırılıyor...', 'Compressing audio to Opus...');
      const encodedAudio = await encodePcm16kForGpuUpload(pcm, 16000);
      setTranscribeProgress(11);
      const sizeMb = (encodedAudio.encodedBytes / (1024 * 1024)).toFixed(1);
      say(
        encodedAudio.codec === 'opus'
          ? `Opus ses (${sizeMb} MB, ${encodedAudio.compressionRatio}x küçük) GPU sunucusuna yükleniyor...`
          : `WAV ses (${sizeMb} MB) GPU sunucusuna yükleniyor...`,
        encodedAudio.codec === 'opus'
          ? `Uploading Opus audio (${sizeMb} MB, ${encodedAudio.compressionRatio}x smaller) to GPU server...`
          : `Uploading WAV audio (${sizeMb} MB) to GPU server...`
      );
      const mediaId = await uploadGpuMedia(encodedAudio.blob);
      const diarize = gpuCan(gpuStatus, 'diarize');
      const job = await submitGpuJob('transcribe', mediaId, {
        language: settings.transcriptionLang,
        model: 'large-v3',
        diarize,
      });
      const { result } = await waitForGpuJob<GpuTranscriptResult>(job.id, {
        onProgress: (j) => {
          setTranscribeProgress(15 + Math.round(j.progress * 80));
          if (j.status === 'queued') say('GPU sırasında bekliyor...', 'Waiting in the GPU queue...');
          else say(`GPU: ${j.stage ?? 'çalışıyor'}`, `GPU: ${j.stage ?? 'working'}`);
        },
      });
      const gpuCaptions = gpuTranscriptToCaptions(result, {
        timelineStart,
        clipSpeed,
        lang,
        existingSpeakers: projectRef.current.speakers,
        isCensored: (t) =>
          isProfaneWord(t, project.captionStyle.customProfanity, settings.profanitySensitivity),
      });
      const { speakers } = gpuCaptions;
      const placed = placeTranscriptWords(gpuCaptions.words, resolved, timelineStart);
      const words = placed.timeline;
      if (words.length === 0) {
        throw new Error(lang === 'tr' ? 'GPU deşifresi konuşma bulamadı.' : 'The GPU transcript found no speech.');
      }
      setTranscribeProgress(100);
      commitProject((prev) => ({
        ...prev,
        captions: words,
        speakers: speakers.length > 0 ? speakers : (prev.speakers ?? []),
      }));
      const stamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      registerSubtitleAsset({
        name:
          lang === 'tr'
            ? `Deşifre GPU (${result.language.toUpperCase()}) · ${stamp}`
            : `Transcript GPU (${result.language.toUpperCase()}) · ${stamp}`,
        track: 'T1',
        origin: 'generated',
        langCode: settings.transcriptionLang,
        words,
        speakers,
        source: resolved.asset ? { assetId: resolved.asset.id, words: placed.source } : undefined,
      });
      const warn = result.warnings?.length ? ` ${result.warnings.join(' ')}` : '';
      showToast(
        lang === 'tr'
          ? `GPU sunucusu ${words.length} kelime${speakers.length ? `, ${speakers.length} konuşmacı` : ''} çıkardı.${warn}`
          : `The GPU server found ${words.length} words${speakers.length ? ` and ${speakers.length} speakers` : ''}.${warn}`
      );
    } catch (err: unknown) {
      setTranscribeError(err instanceof Error ? err.message : 'GPU transcription error');
    } finally {
      setIsTranscribing(false);
      setTranscribeProgress(0);
      setTranscribeStage('');
    }
  }, [
    commitProject,
    ensureTargetPlacedOnTimeline,
    gpuStatus,
    lang,
    project.captionStyle.customProfanity,
    registerSubtitleAsset,
    resolveTranscriptionTarget,
    settings.profanitySensitivity,
    settings.transcriptionLang,
    showToast,
  ]);

  // Harfiyen Local WebGPU / WASM ONNX Model Transcription (VAD-Synchronized per Speech Segment)
  const handleRunLocalModelTranscribe = useCallback(
    async (
      overrideTarget?: {
        file: File;
        startTime: number;
        duration: number;
        sourceOffset?: number;
        speed?: number;
      },
      options?: {
        language?: TranscriptionLangCode;
        showCaptions?: boolean;
      }
    ): Promise<string | null> => {
      const effectiveLang = options?.language ?? settings.transcriptionLang;
      if (options?.language && options.language !== settings.transcriptionLang) {
        handleUpdateSettings({ transcriptionLang: options.language });
      }

      if (settings.selectedModel === 'gemini') {
        await handleRunGeminiTranscribe(overrideTarget, effectiveLang);
        if (options?.showCaptions) {
          commitProject((prev) => ({
            ...prev,
            captionStyle: { ...prev.captionStyle, showCaptions: true },
          }));
        }
        return lang === 'tr'
          ? 'Bulut transkript ve altyazı çıkarma tamamlandı.'
          : 'Cloud transcription and subtitles completed.';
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
            editList: null,
          }
        : resolveTranscriptionTarget();

      if (!resolved.file) {
        const msg =
          lang === 'tr'
            ? 'Yerel model deşifresi için medya havuzunda veya zaman çizelgesinde sesli bir video/ses dosyası bulunmalı.'
            : 'Add an audio or video file with audio to transcribe with the local ONNX model.';
        setTranscribeError(msg);
        showToast(msg);
        return msg;
      }

      const autoPlacedStart = ensureTargetPlacedOnTimeline(resolved);
      const timelineStart = autoPlacedStart ?? resolved.startTime;
      const clipSpeed = Math.max(0.25, resolved.speed || 1);

      const abortController = new AbortController();
      transcribeAbortRef.current = abortController;

      setIsTranscribing(true);
      setTranscribeError(null);
      setTranscribeProgress(5);
      setTranscribeStage(
        lang === 'tr'
          ? `Yerel model (${settings.selectedModel} · ${effectiveLang.toUpperCase()}) ses senkronuyla hazırlanıyor...`
          : `Loading local model (${settings.selectedModel} · ${effectiveLang.toUpperCase()})...`
      );

      try {
        let detectedSpokenCode: string | null = null;
        const rawWords = await (await loadLocalModelEngine()).transcribeWithLocalOnnxModel({
          modelId: settings.selectedModel,
          audioBlob: resolved.file,
          cacheKey: resolved.asset?.id,
          fallbackUrl: resolved.asset?.url,
          hasWebGpu: gpuAvailable || capabilities.hasWebGPU,
          computeDevice: settings.computeDevice,
          language: effectiveLang,
          accuracyMode: settings.accuracyMode,
          autoPunctuate: project.captionStyle.autoPunctuate,
          customProfanity: project.captionStyle.customProfanity,
          profanitySensitivity: settings.profanitySensitivity,
          timeOffsetSec: timelineStart,
          sourceOffsetSec: resolved.sourceOffset,
          clipDurationSec: resolved.duration * clipSpeed,
          speed: clipSpeed,
          uiLang: lang,
          signal: abortController.signal,
          vadMode: whisperVadMode,
          onProgress: (pct, statusText) => {
            setTranscribeProgress(pct);
            setTranscribeStage(statusText);
          },
          onTelemetry: (telemetry) => {
            setTranscribeTelemetry(telemetry);
          },
          onPartialWords: (partialRaw) => {
            if (abortController.signal.aborted || partialRaw.length === 0) return;
            const partialPlaced = placeTranscriptWords(partialRaw, resolved, timelineStart);
            if (partialPlaced.timeline.length > 0) {
              setProject((prev) => ({
                ...prev,
                captions: partialPlaced.timeline,
                captionStyle: {
                  ...prev.captionStyle,
                  showCaptions: options?.showCaptions ?? true,
                },
              }));
            }
          },
          onLanguageDetected: (code) => {
            detectedSpokenCode = code;
          },
        });
        const placed = placeTranscriptWords(rawWords, resolved, timelineStart);
        const words = placed.timeline;
        const wasCancelled = abortController.signal.aborted;

        if (words.length > 0) {
          const finalLangBadge = (detectedSpokenCode ?? effectiveLang).toUpperCase();
          commitProject((prev) => ({
            ...prev,
            captions: words,
            captionStyle: {
              ...prev.captionStyle,
              showCaptions: options?.showCaptions ?? true,
            },
          }));
          const stamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
          registerSubtitleAsset({
            name:
              lang === 'tr'
                ? `Altyazı T1 (${finalLangBadge}) · ${stamp}`
                : `Subtitle T1 (${finalLangBadge}) · ${stamp}`,
            track: 'T1',
            origin: 'generated',
            langCode: (detectedSpokenCode ?? effectiveLang) as TranscriptionLangCode,
            words,
            source: resolved.asset ? { assetId: resolved.asset.id, words: placed.source } : undefined,
          });
          if (wasCancelled) {
            const cancelMsg =
              lang === 'tr'
                ? `Deşifre durduruldu — ${words.length} kelime korundu; tekrar başlattığınızda kaldığı yerden devam eder.`
                : `Transcription stopped — kept ${words.length} words; restart anytime to resume from checkpoint.`;
            showToast(cancelMsg);
            return cancelMsg;
          }
          const langNoteTr = detectedSpokenCode ? ` (tespit edilen dil: ${finalLangBadge})` : '';
          const langNoteEn = detectedSpokenCode ? ` (detected language: ${finalLangBadge})` : '';
          const okMsg =
            lang === 'tr'
              ? `Yerel model (${settings.selectedModel})${langNoteTr} ${words.length} kelimeyi çözümledi ve T1 altyazı olarak ekledi.`
              : `Local model (${settings.selectedModel})${langNoteEn} synced ${words.length} words and added T1 subtitles.`;
          showToast(okMsg);
          return okMsg;
        } else if (wasCancelled) {
          const stopMsg = lang === 'tr' ? 'Deşifre iptal edildi.' : 'Transcription cancelled.';
          showToast(stopMsg);
          return stopMsg;
        } else {
          const emptyMsg =
            lang === 'tr'
              ? 'Ses içinde konuşma algılanmadı. Farklı bir model veya Gemini AI deneyebilirsiniz.'
              : 'No speech detected in audio. Try another model or Gemini AI.';
          setTranscribeError(emptyMsg);
          return emptyMsg;
        }
      } catch (err: unknown) {
        if (abortController.signal.aborted) {
          const stopMsg = lang === 'tr' ? 'Deşifre iptal edildi.' : 'Transcription cancelled.';
          showToast(stopMsg);
          return stopMsg;
        }
        const errMsg =
          err instanceof Error
            ? err.message
            : lang === 'tr'
              ? 'Yerel model çalıştırılırken hata oluştu.'
              : 'Local ONNX model execution failed.';
        setTranscribeError(errMsg);
        return errMsg;
      } finally {
        if (transcribeAbortRef.current === abortController) {
          transcribeAbortRef.current = null;
        }
        setIsTranscribing(false);
        setTranscribeProgress(0);
        setTranscribeStage('');
        setTranscribeTelemetry(null);
      }
    },
    [
      capabilities.hasWebGPU,
      commitProject,
      ensureTargetPlacedOnTimeline,
      gpuAvailable,
      handleRunGeminiTranscribe,
      handleUpdateSettings,
      lang,
      project.captionStyle.autoPunctuate,
      project.captionStyle.customProfanity,
      registerSubtitleAsset,
      resolveTranscriptionTarget,
      settings.accuracyMode,
      settings.computeDevice,
      settings.profanitySensitivity,
      settings.selectedModel,
      settings.transcriptionLang,
      showToast,
      whisperVadMode,
    ]
  );

  // Harfiyen Subtitle Translation (Local ONNX NLLB-200 / M2M100 OR Multi-Provider AI + Direct Ollama)
  const handleTranslateCaptions = useCallback(
    async (options?: {
      targetLang?: TargetLangCode;
      displayMode?: CaptionDisplayMode;
    }): Promise<string | null> => {
      const currentCaptions = projectRef.current.captions;
      if (!currentCaptions.some((w) => !w.cut)) {
        const msg =
          lang === 'tr'
            ? 'Çeviri yapmak için önce videoyu yazıya dökün veya altyazı ekleyin.'
            : 'Transcribe audio or add captions before translating.';
        setTranscribeError(msg);
        showToast(msg);
        return msg;
      }

      const effectiveTargetLang = options?.targetLang ?? settings.targetTranslationLang;
      if (options?.targetLang && options.targetLang !== settings.targetTranslationLang) {
        handleUpdateSettings({ targetTranslationLang: options.targetLang });
      }

      setIsTranslating(true);
      setTranscribeError(null);
      setTranslateProgress(8);
      setTranslateStage(
        lang === 'tr' ? 'Altyazı segmentleri hazırlanıyor...' : 'Preparing subtitle segments...'
      );

      try {
        let translatedWords: CaptionWord[] = [];
        let untranslated: Array<{ startTime: number }> = [];

        if (settings.translationModel === 'ai_cloud') {
          const sentences = groupCaptionWordsIntoSentences(currentCaptions);
          if (sentences.length > MAX_TRANSLATION_ITEMS) {
            throw new Error(
              lang === 'tr'
                ? `Tek seferde en fazla ${MAX_TRANSLATION_ITEMS} cümle çevrilebilir. Videoyu bölerek çevirin.`
                : `At most ${MAX_TRANSLATION_ITEMS} sentences can be translated at once. Split the video.`
            );
          }
          setTranslateProgress(35);
          setTranslateStage(
            lang === 'tr'
              ? `AI Çeviri (${settings.aiProvider}): ${sentences.length} cümle çevriliyor...`
              : `AI Translate (${settings.aiProvider}): ${sentences.length} sentences...`
          );

          let texts: Array<string | null | undefined> | null = null;

          if (settings.aiProvider === 'ollama') {
            try {
              const direct = await translateItems({
                items: sentences,
                sourceName: SUPPORTED_LANGUAGES.find((l) => l.code === settings.transcriptionLang)?.labelEn ?? settings.transcriptionLang,
                targetName: SUPPORTED_LANGUAGES.find((l) => l.code === effectiveTargetLang)?.labelEn ?? effectiveTargetLang,
                targetLang: effectiveTargetLang,
                ask: async (systemPrompt, userPrompt) =>
                  (
                    await callOllamaDirectJson({
                      baseUrl: settings.ollamaBaseUrl,
                      model: settings.ollamaModel,
                      systemPrompt,
                      userPrompt,
                    })
                  ).json,
              });
              texts = direct.texts;
            } catch {
              // Fall through to server proxy
            }
          }

          if (!texts) {
            const resp = await fetch('/api/translate-transcript', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                provider: settings.aiProvider,
                ollamaModel: settings.ollamaModel,
                ollamaBaseUrl: settings.ollamaBaseUrl,
                sourceLang: settings.transcriptionLang,
                targetLang: effectiveTargetLang,
                segments: sentences.map(({ text, startTime, endTime, speakerId }) => ({
                  text,
                  startTime,
                  endTime,
                  speakerId,
                })),
              }),
            });
            const data = await resp.json();
            if (!resp.ok) {
              throw new Error(data.error || 'AI translation failed');
            }
            // The server answers one text per sentence, in order; speaker and timing stay ours.
            texts = (Array.isArray(data.segments) ? (data.segments as Array<{ text?: string }>) : []).map((t) => t.text);
          }

          const translated = texts;
          untranslated = sentences.filter((_, i) => !translated[i]?.trim());
          setTranslateProgress(90);
          translatedWords = spreadTranslationOverSentences(
            sentences,
            sentences.map((_, i) => translated[i] ?? ''),
            projectRef.current.captionStyle.customProfanity
          );
        } else {
          translatedWords = await (await loadLocalModelEngine()).translateCaptionsWithLocalOnnx({
            modelId: settings.translationModel,
            words: currentCaptions,
            sourceLang: settings.transcriptionLang,
            targetLang: effectiveTargetLang,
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
              showCaptions: true,
              displayMode:
                ((options?.displayMode as string) === 'translated'
                  ? 'translation'
                  : options?.displayMode) ??
                (prev.captionStyle.displayMode === 'original' ? 'dual' : prev.captionStyle.displayMode),
            },
          }));
          const stamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
          registerSubtitleAsset({
            name:
              lang === 'tr'
                ? `Çeviri T2 (${effectiveTargetLang.toUpperCase()}) · ${stamp}`
                : `Translation T2 (${effectiveTargetLang.toUpperCase()}) · ${stamp}`,
            track: 'T2',
            origin: 'generated',
            langCode: effectiveTargetLang,
            words: translatedWords,
          });
          const okMsg =
            lang === 'tr'
              ? `Çeviri T2 kanalına ve Medya alanına eklendi (${effectiveTargetLang.toUpperCase()} · ${translatedWords.length} kelime).`
              : `Translation added to T2 lane & Media (${effectiveTargetLang.toUpperCase()} · ${translatedWords.length} words).`;
          if (untranslated.length > 0) {
            const at = untranslated.slice(0, 5).map((u) => formatMmSs(u.startTime)).join(', ');
            const more = untranslated.length > 5 ? '…' : '';
            const warning =
              lang === 'tr'
                ? `${untranslated.length} cümle çevrilemedi ve boş bırakıldı (${at}${more}). Metin sekmesinde bu satırları yeniden çevirin.`
                : `${untranslated.length} sentence(s) could not be translated and were left empty (${at}${more}). Translate those lines again in the Text tab.`;
            setTranscribeError(warning);
            showToast(warning);
            return `${okMsg} ${warning}`;
          }
          showToast(okMsg);
          return okMsg;
        }
        return null;
      } catch (err: unknown) {
        const errMsg =
          err instanceof Error
            ? err.message
            : lang === 'tr'
              ? 'Çeviri sırasında hata oluştu.'
              : 'Translation failed.';
        setTranscribeError(errMsg);
        return errMsg;
      } finally {
        setIsTranslating(false);
        setTranslateProgress(0);
        setTranslateStage('');
      }
    },
    [
      capabilities.hasWebGPU,
      commitProject,
      gpuAvailable,
      handleUpdateSettings,
      lang,
      registerSubtitleAsset,
      settings.aiProvider,
      settings.computeDevice,
      settings.ollamaBaseUrl,
      settings.ollamaModel,
      settings.targetTranslationLang,
      settings.transcriptionLang,
      settings.translationModel,
      showToast,
    ]
  );

  // Correct the text of one subtitle line. Words that did not change keep their timing and look.
  const handleUpdateOriginalSegment = useCallback(
    (startTime: number, endTime: number, newText: string, recordHistory = true) => {
      const { captions } = projectRef.current;
      const current = wordsOfLine(captions, startTime, endTime, groupCaptionWordsIntoPhrases(captions));
      if (joinCaptionTexts(current.map((w) => w.text)) === newText.trim().replace(/\s+/g, ' ')) return;
      commitProject((prev) => {
        const old = wordsOfLine(prev.captions, startTime, endTime, groupCaptionWordsIntoPhrases(prev.captions));
        const next = rewriteLineWords(old, newText, { startTime, endTime }, prev.captionStyle.customProfanity);
        return { ...prev, captions: replaceLine(prev.captions, old, next) };
      }, recordHistory);
    },
    [commitProject]
  );

  // Correct the text of one translated line.
  const handleUpdateTranslatedSegment = useCallback(
    (startTime: number, endTime: number, newText: string, recordHistory = true) => {
      const { captions, translatedCaptions } = projectRef.current;
      const current = wordsOfLine(translatedCaptions, startTime, endTime, groupCaptionWordsIntoPhrases(captions));
      if (joinCaptionTexts(current.map((w) => w.text)) === newText.trim().replace(/\s+/g, ' ')) return;
      commitProject((prev) => {
        const old = wordsOfLine(
          prev.translatedCaptions,
          startTime,
          endTime,
          groupCaptionWordsIntoPhrases(prev.captions)
        );
        const next = rewriteLineWords(old, newText, { startTime, endTime }, prev.captionStyle.customProfanity);
        return {
          ...prev,
          translatedCaptions: replaceLine(prev.translatedCaptions, old, next),
          captionStyle:
            next.length > 0 && prev.captionStyle.displayMode === 'original'
              ? { ...prev.captionStyle, displayMode: 'dual' }
              : prev.captionStyle,
        };
      }, recordHistory);
    },
    [commitProject]
  );

  // Listen to one subtitle line again in the recording. Returns what was heard; nothing changes yet.
  const handleRelistenSegment = useCallback(
    async (startTime: number, endTime: number): Promise<CaptionWord[]> => {
      const { captions, clips, captionStyle } = projectRef.current;
      // Give the model a little air, but never the neighbouring words.
      const others = captions.filter((w) => !w.cut);
      const prevEnd = Math.max(0, ...others.filter((w) => w.endTime <= startTime + 0.01).map((w) => w.endTime));
      const nextStart = Math.min(
        Number.POSITIVE_INFINITY,
        ...others.filter((w) => w.startTime >= endTime - 0.01).map((w) => w.startTime)
      );
      const from = Math.max(0, startTime - Math.min(0.25, Math.max(0, startTime - prevEnd) / 2));
      const to = endTime + Math.min(0.25, Math.max(0, nextStart - endTime) / 2);

      const speech = speechPiecesForLine(clips, from, to, {
        preferredAssetId: assets.find((a) => a.subtitleTrack === 'T1' && a.subtitleSource)?.subtitleSource?.assetId,
        hasFile: (id) => Boolean(assetsMap.get(id)?.file),
      });
      if (!speech) {
        throw new Error(
          lang === 'tr'
            ? 'Bu satırın altında dinlenecek özgün bir ses kaydı yok.'
            : 'There is no original recording under this line to listen to.'
        );
      }
      const asset = assetsMap.get(speech.assetId)!;
      const engine = await loadLocalModelEngine();
      const parts: Float32Array[] = [];
      for (const piece of speech.pieces) {
        const { pcm } = await engine.resampleTo16kMonoFloat32(asset.file!, {
          startSec: piece.sourceStart,
          durationSec: piece.sourceEnd - piece.sourceStart,
          cacheKey: asset.id,
          fallbackUrl: asset.url,
        });
        parts.push(pcm);
      }
      const pcm = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
      parts.reduce((at, p) => {
        pcm.set(p, at);
        return at + p.length;
      }, 0);

      // Seconds of speech are too little to detect a language from; the transcript knows it.
      const spokenLang: TranscriptionLangCode =
        settings.transcriptionLang !== 'auto'
          ? settings.transcriptionLang
          : (guessCaptionLang(captions) ?? 'auto');
      const hasWebGpu = gpuAvailable || capabilities.hasWebGPU;
      let heard: CaptionWord[];
      if (settings.selectedModel === 'gemini') {
        const encoded = encodePcm16kToWavBase64(pcm, 120);
        const resp = await fetch('/api/transcribe', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            audioBase64: encoded.base64,
            mimeType: 'audio/wav',
            durationSec: encoded.encodedDurationSec,
            language: spokenLang,
            autoPunctuate: captionStyle.autoPunctuate,
            detectProfanity: true,
          }),
        });
        const data = (await resp.json().catch(() => ({}))) as {
          words?: Array<{ text?: string; censored?: boolean }>;
          error?: string;
        };
        if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);
        const raw = (data.words ?? []).filter((w) => typeof w.text === 'string' && w.text.trim());
        const timing = await engine.timeTranscriptAgainstAudio({
          tokens: raw.map((w) => w.text!.trim()),
          pcm,
          language: spokenLang,
          hasWebGpu,
          computeDevice: settings.computeDevice,
        });
        heard = timing.words.map((w, i) => ({
          id: `w_re_${Date.now()}_${i}`,
          text: w.text,
          startTime: w.start,
          endTime: w.end,
          timing: w.timing,
          censored:
            Boolean(raw[i]?.censored) ||
            isProfaneWord(w.text, captionStyle.customProfanity, settings.profanitySensitivity),
        }));
      } else {
        heard = await engine.transcribePcmWithLocalOnnxModel({
          modelId: settings.selectedModel,
          pcm,
          hasWebGpu,
          computeDevice: settings.computeDevice,
          language: spokenLang,
          accuracyMode: 'accurate',
          autoPunctuate: captionStyle.autoPunctuate,
          customProfanity: captionStyle.customProfanity,
          profanitySensitivity: settings.profanitySensitivity,
          timeOffsetSec: 0,
          uiLang: lang,
          vadMode: whisperVadMode,
          enableCheckpoint: false,
        });
      }
      if (heard.length === 0) {
        throw new Error(
          lang === 'tr' ? 'Bu aralıkta konuşma duyulmadı.' : 'No speech was heard in this range.'
        );
      }
      return heard.map((w) => {
        const start = joinedAudioToTimeline(w.startTime, speech.pieces);
        const end = joinedAudioToTimeline(w.endTime, speech.pieces);
        return {
          ...w,
          startTime: Number(start.toFixed(3)),
          endTime: Number(Math.max(end, start + 0.04).toFixed(3)),
        };
      });
    },
    [
      assets,
      assetsMap,
      capabilities.hasWebGPU,
      gpuAvailable,
      lang,
      settings.computeDevice,
      settings.profanitySensitivity,
      settings.selectedModel,
      settings.transcriptionLang,
      whisperVadMode,
    ]
  );

  const handleApplyHeardSegment = useCallback(
    (startTime: number, endTime: number, heard: CaptionWord[]) => {
      commitProject((prev) => {
        const old = wordsOfLine(prev.captions, startTime, endTime, groupCaptionWordsIntoPhrases(prev.captions));
        return { ...prev, captions: replaceLine(prev.captions, old, mergeHeardWords(old, heard)) };
      });
      showToast(lang === 'tr' ? 'Altyazı satırı düzeltildi (Ctrl+Z ile geri alınır).' : 'Subtitle line corrected (Ctrl+Z to undo).');
    },
    [commitProject, lang, showToast]
  );

  // AI-powered single-segment re-translation (triggered by the refresh icon on any segment)
  const handleRetranslateSegment = useCallback(
    async (segment: {
      startTime: number;
      endTime: number;
      sourceText: string;
      currentTranslation?: string;
    }) => {
      const src = segment.sourceText.trim();
      if (!src) return;
      const targetLang = settings.targetTranslationLang;
      const sourceLang = settings.transcriptionLang;

      let translatedText = '';
      try {
        // 1. Direct browser -> Ollama when Ollama is active
        if (settings.aiProvider === 'ollama') {
          try {
            const directRes = await callOllamaDirectJson({
              baseUrl: settings.ollamaBaseUrl,
              model: settings.ollamaModel,
              systemPrompt:
                'You are a professional subtitle translator. Produce a natural, concise, well-timed subtitle translation. Return strictly valid JSON: {"text":"..."}.',
              userPrompt: `Translate this single subtitle segment from ${sourceLang} to ${targetLang}.${
                segment.currentTranslation
                  ? ` Previous draft (improve or offer a cleaner natural phrasing): "${segment.currentTranslation}".`
                  : ''
              }\nOriginal: "${src}"`,
            });
            if (typeof directRes.json.text === 'string' && directRes.json.text.trim()) {
              translatedText = directRes.json.text.trim();
            }
          } catch {
            // Fall through to server / local engine
          }
        }

        // 2. Server AI endpoint (/api/translate-transcript)
        if (!translatedText) {
          try {
            const resp = await fetch('/api/translate-transcript', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                provider: settings.aiProvider,
                ollamaModel: settings.ollamaModel,
                ollamaBaseUrl: settings.ollamaBaseUrl,
                sourceLang,
                targetLang,
                segments: [
                  {
                    startTime: segment.startTime,
                    endTime: segment.endTime,
                    text: src,
                    previousTranslation: segment.currentTranslation || undefined,
                  },
                ],
              }),
            });
            const data = (await resp.json().catch(() => ({}))) as {
              segments?: Array<{ text?: string }>;
            };
            if (resp.ok && Array.isArray(data.segments) && data.segments[0]?.text?.trim()) {
              translatedText = data.segments[0].text.trim();
            }
          } catch {
            // Fall through to local ONNX if available
          }
        }

        // 3. Local ONNX fallback (NLLB-200 / M2M100) if server AI wasn't configured
        if (!translatedText && settings.translationModel !== 'ai_cloud') {
          const sliceWords = projectRef.current.captions.filter((w) => {
            if (w.cut) return false;
            const mid = (w.startTime + w.endTime) * 0.5;
            return mid >= segment.startTime - 0.12 && mid <= segment.endTime + 0.12;
          });
          if (sliceWords.length > 0) {
            const localRes = await (await loadLocalModelEngine()).translateCaptionsWithLocalOnnx({
              modelId: settings.translationModel,
              words: sliceWords,
              sourceLang,
              targetLang,
              hasWebGpu: gpuAvailable || capabilities.hasWebGPU,
              computeDevice: settings.computeDevice,
              customProfanity: projectRef.current.captionStyle.customProfanity,
            });
            translatedText = joinCaptionTexts(localRes.map((w) => w.text));
          }
        }

        if (!translatedText) {
          throw new Error(
            lang === 'tr'
              ? 'Segment yeniden çevrilemedi — AI sağlayıcısını kontrol edin.'
              : 'Could not re-translate segment — check AI provider settings.'
          );
        }

        handleUpdateTranslatedSegment(segment.startTime, segment.endTime, translatedText);
        showToast(
          lang === 'tr'
            ? `Segment yeniden çevrildi (${targetLang.toUpperCase()}).`
            : `Segment re-translated (${targetLang.toUpperCase()}).`
        );
      } catch (err) {
        showToast(
          err instanceof Error
            ? err.message
            : lang === 'tr'
              ? 'Segment çevirisi başarısız oldu.'
              : 'Segment translation failed.'
        );
      }
    },
    [
      capabilities.hasWebGPU,
      gpuAvailable,
      handleUpdateTranslatedSegment,
      lang,
      settings.aiProvider,
      settings.computeDevice,
      settings.ollamaBaseUrl,
      settings.ollamaModel,
      settings.targetTranslationLang,
      settings.transcriptionLang,
      settings.translationModel,
      showToast,
    ]
  );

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
        const fileName = `ClipCut_Mikrofon_${stamp}.${ext}`;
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
          origin: 'generated',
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

  // ClipCut Studio Voiceover / TTS Insert to Track A1 + Optional Word-Synced Captions & Original Audio Ducking
  const handleAddVoiceoverToTimeline = useCallback(
    async (payload: {
      wavBlob: Blob;
      title: string;
      spokenText: string;
      syncCaptions: boolean;
      startTimeOverride?: number;
      originalAudioHandling?: OriginalAudioHandling;
      replacePreviousDub?: boolean;
      existingAssetId?: string;
      /** Line map of a full dub, so single lines can be read again later. */
      dubTrackFor?: (assetId: string) => DubTrack;
    }) => {
      const existingAsset = payload.existingAssetId
        ? assets.find((a) => a.id === payload.existingAssetId)
        : undefined;

      let assetId: string;
      let finalDuration: number;
      if (existingAsset) {
        assetId = existingAsset.id;
        finalDuration = Math.max(0.8, existingAsset.duration || 4);
      } else {
        const mimeType = payload.wavBlob.type || 'audio/wav';
        const file = new File([payload.wavBlob], payload.title, { type: mimeType });
        const url = URL.createObjectURL(payload.wavBlob);
        const audio = new Audio(url);
        audio.preload = 'auto';

        assetId = `asset_tts_${Date.now()}`;
        audioElementsRef.current.set(assetId, audio);
        const { peaks, duration } = await extractWaveformPeaks(file, 96);
        finalDuration = Math.max(0.8, duration || 4);

        const newAsset: MediaAsset = {
          id: assetId,
          name: payload.title,
          type: 'audio',
          origin: 'generated',
          url,
          duration: finalDuration,
          width: 0,
          height: 0,
          sizeBytes: file.size,
          waveform: peaks,
          file,
        };
        setAssets((prev) => [newAsset, ...prev]);
      }

      const insertStart =
        typeof payload.startTimeOverride === 'number'
          ? Math.max(0, Number(payload.startTimeOverride.toFixed(2)))
          : Number(currentTimeRef.current.toFixed(2));

      let syncedWordsForAsset: CaptionWord[] = [];
      if (payload.syncCaptions && payload.spokenText.trim()) {
        const tokens = tokenizeCaptionText(payload.spokenText);
        const totalChars = tokens.reduce((sum, tok) => sum + Math.max(2, tok.length), 0);
        let cursor = insertStart;
        syncedWordsForAsset = tokens.map((tok, idx) => {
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
            censored: isProfaneWord(tok, projectRef.current.captionStyle.customProfanity),
          };
        });
      }

      const clipId = `clip_tts_${Date.now()}`;
      commitProject((prev) => {
        // A replaced dub first gives the original audio back its earlier level,
        // so the new handling starts from the real mix and nothing is lost.
        let baseClips = payload.replacePreviousDub
          ? restorePreDubAudio(prev.clips.filter((c) => !isDubClip(c)))
          : prev.clips;
        baseClips = applyOriginalAudioHandling(
          baseClips,
          payload.originalAudioHandling,
          assets.find((a) => a.subtitleTrack === 'T1' && a.subtitleSource)?.subtitleSource?.assetId
        );
        const isDub =
          payload.originalAudioHandling !== undefined || payload.title.startsWith(DUB_CLIP_NAME_PREFIX);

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
          ...(isDub ? { dubRole: 'dub' as const } : {}),
        };

        const nextCaptions =
          syncedWordsForAsset.length > 0
            ? [...prev.captions, ...syncedWordsForAsset].sort((a, b) => a.startTime - b.startTime)
            : prev.captions;

        return {
          ...prev,
          clips: [...baseClips, nextClip],
          captions: nextCaptions,
          ...(payload.dubTrackFor ? { dubTrack: payload.dubTrackFor(assetId) } : {}),
        };
      });

      if (syncedWordsForAsset.length > 0) {
        registerSubtitleAsset({
          name: `${payload.title.replace(/\.[^.]+$/, '')} · T1`,
          track: 'T1',
          origin: 'generated',
          langCode: settings.transcriptionLang,
          words: syncedWordsForAsset,
        });
      }

      setSelectedClipId(clipId);
      showToast(
        lang === 'tr'
          ? `Dublaj A1 kanalına ve Medya alanına eklendi (${finalDuration.toFixed(1)}s).`
          : `Dubbing added to track A1 & Media (${finalDuration.toFixed(1)}s).`
      );
    },
    [assets, commitProject, lang, registerSubtitleAsset, settings.transcriptionLang, showToast]
  );

  const handleCancelFullTranscriptDub = useCallback(() => {
    dubAbortRef.current?.abort();
    dubAbortRef.current = null;
    setIsDubbingTranscript(false);
    setDubbingProgress(null);
  }, []);

  const loadDubSamples = useCallback(
    async (track: DubTrack): Promise<Float32Array> => {
      const file = assetsMap.get(track.assetId)?.file;
      const wav = file ? readMonoWav16(await file.arrayBuffer()) : null;
      if (!wav || wav.sampleRate !== track.sampleRate) {
        throw new Error(
          lang === 'tr'
            ? 'Dublaj dosyası bulunamadı. Tümünü yeniden dublajlayın.'
            : 'The dub file is missing. Dub the transcript again.'
        );
      }
      return wav.samples;
    },
    [assetsMap, lang]
  );

  const handleDubFullTranscript = useCallback(
    async (
      opts: DubSynthesisOptions & {
        source: 'original' | 'translation';
        autoMultiSpeaker: boolean;
        originalAudioHandling: OriginalAudioHandling;
        segmentOverrides?: Record<number, DubSegmentOverride>;
        genericVoicePool?: string[];
        genericVoiceGenders?: Record<string, string | undefined>;
      }
    ): Promise<string | null> => {
      const words =
        opts.source === 'translation'
          ? inheritSpeakers(projectRef.current.translatedCaptions ?? [], projectRef.current.captions)
          : projectRef.current.captions;

      if (!words || words.filter((w) => !w.cut && w.text.trim()).length === 0) {
        setDubbingError(
          lang === 'tr'
            ? opts.source === 'translation'
              ? 'Dublajlanacak çeviri altyazısı bulunamadı. Önce Metin sekmesinden çeviri üretin.'
              : 'Dublajlanacak transkript bulunamadı. Önce videoyu yazıya dökün.'
            : opts.source === 'translation'
              ? 'No translated captions found. Translate captions first.'
              : 'No transcript found. Transcribe the video first.'
        );
        return lang === 'tr' ? 'Dublajlanacak metin bulunamadı.' : 'Nothing to dub.';
      }

      dubAbortRef.current?.abort();
      const controller = new AbortController();
      dubAbortRef.current = controller;

      setIsDubbingTranscript(true);
      setDubbingError(null);
      setDubbingProgress({
        completed: 0,
        total: 1,
        stage: lang === 'tr' ? 'Transkript cümleleri hazırlanıyor...' : 'Preparing transcript lines...',
      });

      try {
        const lastDub = projectRef.current.dubTrack;
        // A dub whose file is gone has no audio to carry over; the new dub does not need it.
        const corrections =
          lastDub?.source === opts.source && lastDub.lines.some((l) => l.take > 0)
            ? await loadDubSamples(lastDub).then((samples) => dubCorrections(lastDub, samples), () => [])
            : [];
        const result = await (await loadTranscriptDubbingEngine()).synthesizeTimeAlignedTranscriptDub({
          ...opts,
          corrections,
          words,
          speakers: projectRef.current.speakers ?? [],
          lang,
          signal: controller.signal,
          onProgress: (p) => setDubbingProgress(p),
        });

        setDubbedPreviewUrl((prevUrl) => {
          if (prevUrl) URL.revokeObjectURL(prevUrl);
          return URL.createObjectURL(result.wavBlob);
        });
        setDubbedMeta(
          lang === 'tr'
            ? `${result.segmentsCount} cümle · ${result.durationSec.toFixed(1)}s · ${result.modelUsed}`
            : `${result.segmentsCount} lines · ${result.durationSec.toFixed(1)}s · ${result.modelUsed}`
        );

        const suffix = opts.source === 'translation' ? 'Ceviri' : 'Transkript';
        const title = `ClipCut_Dublaj_${opts.provider}_${suffix}_${new Date()
          .toTimeString()
          .slice(0, 5)
          .replace(':', '')}.wav`;

        await handleAddVoiceoverToTimeline({
          wavBlob: result.wavBlob,
          title,
          spokenText: result.spokenText,
          syncCaptions: false,
          startTimeOverride: 0,
          originalAudioHandling: opts.originalAudioHandling,
          replacePreviousDub: true,
          dubTrackFor: (assetId) =>
            buildDubTrack({
              assetId,
              source: opts.source,
              segments: result.segments,
              placements: result.placements,
              options: result.options,
              readings: result.readings,
            }),
        });

        const okMsg =
          lang === 'tr'
            ? `Tüm transkript zaman hizalı dublajlandı (${result.segmentsCount} cümle · ${result.modelUsed}) ve A1 kanalına eklendi.`
            : `Full transcript dubbed (${result.segmentsCount} lines · ${result.modelUsed}) and synced to Track A1.`;
        const notes: string[] = [];
        const keptCount = result.readings.filter(Boolean).length;
        const places = (lines: number[]) =>
          `${lines.slice(0, 5).map((i) => formatMmSs(result.segments[i].startTime)).join(', ')}${lines.length > 5 ? '…' : ''}`;
        if (keptCount > 0) {
          notes.push(lang === 'tr' ? `${keptCount} satır düzeltmeniz korundu.` : `${keptCount} corrected line(s) kept.`);
        }
        if (result.rushedLines.length > 0) {
          notes.push(
            lang === 'tr'
              ? `${result.rushedLines.length} cümle süresine sığmadığı için hızlı okundu (${places(result.rushedLines)}). Metnini kısaltıp satırı yeniden okutabilirsiniz.`
              : `${result.rushedLines.length} line(s) did not fit and are read fast (${places(result.rushedLines)}). Shorten the text and read those lines again.`
          );
        }
        if (result.failedLines.length > 0) {
          const failed =
            lang === 'tr'
              ? `${result.failedLines.length} cümle üretilemedi, bu yerler sessiz (${places(result.failedLines)}): ${result.failureReason}`
              : `${result.failedLines.length} line(s) could not be made and are silent (${places(result.failedLines)}): ${result.failureReason}`;
          setDubbingError(failed);
          notes.push(failed);
        }
        const msg = [okMsg, ...notes].join(' ');
        showToast(msg);
        return msg;
      } catch (err: unknown) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          const msg = lang === 'tr' ? 'Transkript dublajı iptal edildi.' : 'Transcript dubbing cancelled.';
          showToast(msg);
          return msg;
        }
        const errMsg =
          err instanceof Error
            ? err.message
            : lang === 'tr'
              ? 'Tüm transkript dublajlanırken hata oluştu.'
              : 'Failed to dub full transcript.';
        setDubbingError(errMsg);
        return errMsg;
      } finally {
        dubAbortRef.current = null;
        setIsDubbingTranscript(false);
        setDubbingProgress(null);
      }
    },
    [handleAddVoiceoverToTimeline, lang, loadDubSamples, showToast]
  );

  // Read one dub line again. The result can be heard first; the timeline is unchanged until it is applied.
  const handleReadDubLine = useCallback(
    async (req: {
      lineId: string;
      text: string;
      override?: DubSegmentOverride;
      attempt: number;
      fallbackRefAudio?: string;
      signal?: AbortSignal;
      onStatus?: (label: string) => void;
    }): Promise<DubLineReading> => {
      const track = projectRef.current.dubTrack;
      const index = track ? track.lines.findIndex((l) => l.id === req.lineId) : -1;
      if (!track || index < 0) {
        throw new Error(lang === 'tr' ? 'Bu dublaj satırı artık yok.' : 'This dub line no longer exists.');
      }
      const line = track.lines[index];
      const take = line.take + req.attempt;
      const options = dubLineOptions({
        track,
        line,
        override: req.override,
        speaker: projectRef.current.speakers?.find((sp) => sp.id === line.speakerId),
        fallbackRefAudio: req.fallbackRefAudio,
        take,
      });
      const samples = await loadDubSamples(track);
      const sameSpeaker = (l: DubTrack['lines'][number]) => l.speakerId === line.speakerId;
      const read = await (await loadTranscriptDubbingEngine()).synthesizeDubLine({
        text: req.text.trim(),
        options,
        speakerId: line.speakerId,
        take,
        previousText: track.lines.slice(0, index).reverse().find(sameSpeaker)?.text,
        nextText: track.lines.slice(index + 1).find(sameSpeaker)?.text,
        signal: req.signal,
        onLocalStatus: req.onStatus,
      });
      const { movedLines } = replaceDubLine({
        track,
        samples,
        lineId: line.id,
        piece: read.samples,
        patch: { text: req.text.trim(), captionText: line.captionText, voice: line.voice, take },
      });
      return {
        lineId: line.id,
        baseAssetId: track.assetId,
        text: req.text.trim(),
        options,
        take,
        samples: read.samples,
        wavBlob: read.wavBlob,
        movedLines,
      };
    },
    [lang, loadDubSamples]
  );

  // Put new readings into the dub on the timeline, as one undo step.
  const handleApplyDubReadings = useCallback(
    async (readings: DubLineReading[], opts: { updateCaptions: boolean }): Promise<void> => {
      const base = projectRef.current.dubTrack;
      const outdated = () =>
        new Error(
          lang === 'tr'
            ? 'Dublaj bu arada değişti. Satırı yeniden okutun.'
            : 'The dub changed in the meantime. Read the line again.'
        );
      if (!base || readings.length === 0 || readings.some((r) => r.baseAssetId !== base.assetId)) throw outdated();

      const captionKey = base.source === 'translation' ? 'translatedCaptions' : 'captions';
      const views = new Map(
        dubLineViews(base, projectRef.current.clips, projectRef.current[captionKey]).map((v) => [v.line.id, v])
      );
      let samples = await loadDubSamples(base);
      let track: DubTrack = base;
      for (const r of readings) {
        const view = views.get(r.lineId);
        const { voices, index } = withDubVoice(track.voices, r.options);
        const revised = replaceDubLine({
          track,
          samples,
          lineId: r.lineId,
          piece: r.samples,
          patch: {
            text: r.text,
            captionText: opts.updateCaptions ? joinCaptionText([{ text: r.text }]) : (view?.captionText ?? r.text),
            voice: index,
            take: r.take,
          },
        });
        samples = revised.samples;
        track = { ...track, voices, lines: revised.lines };
      }

      const wavBlob = (await loadTranscriptDubbingEngine()).encodeMonoWavBlob(samples, track.sampleRate);
      const oldName = assetsMap.get(base.assetId)?.name ?? `${DUB_CLIP_NAME_PREFIX}Transkript.wav`;
      const revision = Number(/_v(\d+)\.wav$/.exec(oldName)?.[1] ?? 1) + 1;
      const name = `${oldName.replace(/(_v\d+)?\.wav$/, '')}_v${revision}.wav`;
      const file = new File([wavBlob], name, { type: 'audio/wav' });
      const url = URL.createObjectURL(wavBlob);
      const { peaks } = await extractWaveformPeaks(file, 96);
      const duration = samples.length / track.sampleRate;
      if (projectRef.current.dubTrack?.assetId !== base.assetId) {
        URL.revokeObjectURL(url);
        throw outdated();
      }

      const assetId = `asset_tts_${Date.now()}`;
      const audio = new Audio(url);
      audio.preload = 'auto';
      audioElementsRef.current.set(assetId, audio);
      setAssets((prev) => [
        {
          id: assetId,
          name,
          type: 'audio',
          origin: 'generated',
          url,
          duration,
          width: 0,
          height: 0,
          sizeBytes: file.size,
          waveform: peaks,
          file,
        },
        ...prev,
      ]);
      commitProject((prev) => {
        let captions = prev[captionKey];
        if (opts.updateCaptions) {
          for (const r of readings) {
            const view = views.get(r.lineId);
            if (!view || view.captionText === joinCaptionText([{ text: r.text }])) continue;
            const ids = new Set(view.captionWordIds);
            const old = captions.filter((w) => ids.has(w.id));
            if (old.length === 0) continue;
            const line = {
              startTime: Math.min(...old.map((w) => w.startTime)),
              endTime: Math.max(...old.map((w) => w.endTime)),
            };
            captions = replaceLine(
              captions,
              old,
              rewriteLineWords(old, r.text, line, prev.captionStyle.customProfanity)
            );
          }
        }
        return {
          ...prev,
          clips: swapDubClips(prev.clips, base.assetId, { assetId, name, duration }),
          [captionKey]: captions,
          dubTrack: { ...track, assetId },
        };
      });
      setDubbedPreviewUrl((prevUrl) => {
        if (prevUrl) URL.revokeObjectURL(prevUrl);
        return URL.createObjectURL(wavBlob);
      });
      showToast(
        lang === 'tr'
          ? `${readings.length} satır düzeltildi ve dublaja uygulandı (Ctrl+Z ile geri alınır).`
          : `${readings.length} line(s) corrected in the dub (Ctrl+Z to undo).`
      );
    },
    [assetsMap, commitProject, lang, loadDubSamples, showToast]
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

        // Path A: Direct Browser -> Local PC Ollama or HTTPS Tunnel (bypasses cloud egress firewall!)
        if (settings.aiProvider === 'ollama') {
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
              imagesRequired: true,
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
          setGeneratedPlan({
            ...plan,
            generatedBy: lang === 'tr' ? 'Kural Tabanlı Şablon (AI’sız)' : 'Rule-Based Blueprint (No AI)',
            isRuleBased: true,
            evidenceSummary: {
              keyframes: 0,
              markers: (projectRef.current.markers ?? []).length,
              transcriptLines: 0,
              sceneAnalyses: sceneAnalyses.length,
            },
          });
          return;
        }

        // For Match Highlights in AI Director modal, ALWAYS use our full 4-stage Top-Left Scoreboard OCR + Full Transcript Analyzer!
        if (params.templateId === 'match_highlights') {
          const curProj = projectRef.current;
          const result = await (await loadMatchHighlightAnalyzer()).buildDataDrivenMatchHighlightPlan({
            assets,
            mediaElements: mediaElementsRef.current,
            v1Clips: curProj.clips.filter((c) => c.trackId === 'V1'),
            captions: curProj.captions,
            markers: curProj.markers,
            lang,
            provider: settings.aiProvider,
            ollamaModel: settings.ollamaModel,
            ollamaBaseUrl: settings.ollamaBaseUrl,
            transcriptionConfig: {
              selectedModel: settings.selectedModel,
              transcriptionLang: settings.transcriptionLang,
              computeDevice: settings.computeDevice,
              accuracyMode: settings.accuracyMode,
              hasWebGpu: gpuAvailable || capabilities.hasWebGPU,
            },
            corner: ocrConfig.corner,
            intervalSec: ocrConfig.intervalSec,
            targetDurationSec: params.targetDurationSec,
            pacing: params.pacing === 'slow' ? 'cinematic' : params.pacing,
            includeReplays: params.matchOptions?.enableReplayLcut !== false,
            includeTitleCards: params.includeTitleCards,
            homeTeam: params.matchOptions?.homeTeam,
            awayTeam: params.matchOptions?.awayTeam,
            onProgress: (pct, stage) => emitMagicProgress(`${pct}% · ${stage}`),
          });

          if (result.analyzerResult) {
            const lastVisible =
              [...result.analyzerResult.readings].reverse().find((r) => r.visible) ?? null;
            if (lastVisible) setLastOcrReading(lastVisible);
            if (
              result.analyzerResult.autoGeneratedCaptions &&
              result.analyzerResult.autoGeneratedCaptions.length > 0
            ) {
              registerSubtitleAsset({
                name: lang === 'tr' ? 'Tam Maç Transkripti (Otomatik)' : 'Full Match Transcript (Auto)',
                track: 'T1',
                origin: 'generated',
                langCode: lang,
                words: result.analyzerResult.autoGeneratedCaptions,
              });
            }
          }

          setGeneratedPlan({
            ...result.plan,
            generatedBy: `${settings.aiProvider} · OCR + Transkript`,
            isRuleBased: false,
            evidenceSummary: {
              keyframes: result.analyzerResult?.readings.length ?? 0,
              markers: result.cutCount,
              transcriptLines: result.transcriptHits,
              sceneAnalyses: result.ocrGoalHits,
            },
          });
          showToast(result.plan.summary);
          return;
        }

        // Sample up to 6 real timestamped keyframes across visual assets
        const framesPerClip =
          visualAssets.length === 1 ? 6 : Math.max(2, Math.floor(6 / visualAssets.length));
        const extracted = await extractKeyframesForAssets(
          assets,
          mediaElementsRef.current,
          framesPerClip
        );

        // Flatten up to 6 timestamped frames with explicit asset index + timestamp + ratio labels
        const labeledFrames: Array<{ label: string; data: string }> = [];
        for (const item of extracted) {
          const assetIndex = visualAssets.findIndex((a) => a.id === item.assetId);
          const idxSafe = assetIndex >= 0 ? assetIndex : 0;
          const dur = Math.max(0.5, item.duration || 1);
          for (let fi = 0; fi < item.framesBase64.length; fi++) {
            if (labeledFrames.length >= 6) break;
            const ts = item.frameTimestampsSec[fi] ?? 0;
            const ratio = Math.max(0, Math.min(0.95, ts / dur));
            labeledFrames.push({
              label: `Asset #${idxSafe} (${item.assetName}) @ ${formatMmSs(ts)} (ratio=${ratio.toFixed(2)})`,
              data: item.framesBase64[fi],
            });
          }
          if (labeledFrames.length >= 6) break;
        }

        // Build timestamped transcript lines from active captions
        const activeWords = projectRef.current.captions.filter((w) => !w.cut && w.text.trim());
        const transcriptLines: string[] = [];
        for (let i = 0; i < activeWords.length; i += 14) {
          const chunk = activeWords.slice(i, i + 14);
          if (chunk.length === 0) continue;
          transcriptLines.push(
            `[${formatMmSs(chunk[0].startTime)}] ${chunk.map((w) => w.text).join(' ')}`
          );
        }
        const timestampedTranscript = transcriptLines.join('\n').slice(0, 4000);
        const timelineMarkers = (projectRef.current.markers ?? []).map((mk) => ({
          time: Number(mk.time.toFixed(2)),
          label: mk.label,
          kind: mk.kind,
        }));

        let producedPlan: AutoEditPlan | null = null;
        let providerLabel: string = settings.aiProvider;
        let directOllamaError: string | null = null;

        // Path A: Direct Browser -> Local PC Ollama or HTTPS Tunnel (bypasses cloud egress firewall!)
        if (settings.aiProvider === 'ollama') {
          try {
            const frameIndexText = labeledFrames
              .map((f, idx) => `Frame ${idx + 1}: ${f.label}`)
              .join('\n');
            const directRes = await callOllamaDirectJson({
              baseUrl: settings.ollamaBaseUrl,
              model: settings.ollamaModel,
              systemPrompt:
                'You are a Hollywood trailer & teaser NLE director. Ground every shot strictly in the attached timestamped frames, timeline markers, and transcript. Return strictly valid JSON with "templateId","title","summary","aspectRatio","targetLufs","captionPresetId","shots". Each shot object MUST include: "actLabel" (string), "assetIndex" (integer >=0), "sourceOffsetRatio" (number 0..0.95), "durationSec" (number >0.5), "speed" (number e.g. 1.0), "speedRamp" ("none"|"hero_slowmo"|"whip_fast"|"flash_beat"|"speed_build"), "transitionIn" ("none"|"dissolve"|"fade_black"|"dip_white"|"zoom_in"|"whip_left"|"glitch"), "transitionOut" (same), "lut" (string e.g. "none"|"teal_orange"|"cinematic_warm"|"noir_bw").',
              userPrompt: `Create an Auto-Edit Shotlist in ${lang === 'tr' ? 'Turkish' : 'English'} for template "${params.templateId}", targetDurationSec=${params.targetDurationSec}, pacing="${params.pacing}", includeTitleCards=${params.includeTitleCards}.
Brief: "${params.prompt}".
Assets: ${JSON.stringify(
                visualAssets.map((a, index) => ({ index, name: a.name, duration: Number(a.duration.toFixed(1)) }))
              )}.
MatchOptions: ${JSON.stringify(params.matchOptions ?? null)}.
Timeline Markers (${timelineMarkers.length}): ${JSON.stringify(timelineMarkers.slice(0, 30))}.
Attached Timestamped Keyframes (${labeledFrames.length}):
${frameIndexText || '(none)'}
Timestamped Transcript:
${timestampedTranscript || '(no transcript yet)'}
Produce 6-12 shots with accurate sourceOffsetRatio (0..0.95) aligned to the real footage.`,
              imagesBase64: labeledFrames.map((f) => f.data).filter(Boolean),
            });
            const candidate = directRes.json as unknown as AutoEditPlan;
            if (candidate && Array.isArray(candidate.shots) && candidate.shots.length > 0) {
              producedPlan = candidate;
              providerLabel = `Ollama · ${directRes.modelUsed}`;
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
              markers: timelineMarkers,
              transcript: timestampedTranscript,
              framesBase64: labeledFrames,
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

        const rawShots = Array.isArray(producedPlan.shots) ? producedPlan.shots : [];
        const fallbackShotDur = Number(
          Math.max(1.2, params.targetDurationSec / Math.max(1, rawShots.length)).toFixed(1)
        );
        const normalizedShots = rawShots.map((rawShot, idx) => {
          const s = rawShot as unknown as Record<string, unknown>;
          const parsedDur = Number(s.durationSec ?? s.duration ?? fallbackShotDur);
          const durationSec =
            Number.isFinite(parsedDur) && parsedDur > 0.2 ? parsedDur : fallbackShotDur;
          const parsedSpeed = Number(s.speed ?? 1);
          const speed =
            Number.isFinite(parsedSpeed) && parsedSpeed > 0.05 && parsedSpeed <= 8
              ? parsedSpeed
              : 1;
          const parsedAssetIdx = Number(s.assetIndex ?? 0);
          const assetIndex =
            Number.isFinite(parsedAssetIdx) && parsedAssetIdx >= 0
              ? Math.min(visualAssets.length - 1, Math.floor(parsedAssetIdx))
              : 0;
          const parsedRatio = Number(s.sourceOffsetRatio ?? s.offsetRatio ?? idx / Math.max(1, rawShots.length));
          const sourceOffsetRatio = Number.isFinite(parsedRatio)
            ? Math.max(0, Math.min(0.95, parsedRatio))
            : 0;
          return {
            ...rawShot,
            actLabel:
              typeof rawShot.actLabel === 'string' && rawShot.actLabel.trim()
                ? rawShot.actLabel.trim()
                : `Scene ${idx + 1}`,
            assetIndex,
            sourceOffsetRatio,
            durationSec,
            speed,
            speedRamp: rawShot.speedRamp ?? 'none',
            transitionIn: rawShot.transitionIn ?? 'none',
            transitionOut: rawShot.transitionOut ?? 'none',
            lut: rawShot.lut ?? 'none',
          };
        });

        setGeneratedPlan({
          ...producedPlan,
          templateId: producedPlan.templateId || params.templateId,
          title:
            typeof producedPlan.title === 'string' && producedPlan.title.trim()
              ? producedPlan.title
              : lang === 'tr'
                ? 'AI Kurgu Planı'
                : 'AI Edit Blueprint',
          summary: typeof producedPlan.summary === 'string' ? producedPlan.summary : '',
          aspectRatio: producedPlan.aspectRatio || projectRef.current.aspectRatio || '16:9',
          targetLufs: producedPlan.targetLufs === -23 || producedPlan.targetLufs === -16 || producedPlan.targetLufs === -14 ? producedPlan.targetLufs : -14,
          captionPresetId: producedPlan.captionPresetId || 'bold_pop',
          shots: normalizedShots,
          generatedBy: providerLabel,
          isRuleBased: false,
          evidenceSummary: {
            keyframes: labeledFrames.length,
            markers: timelineMarkers.length,
            transcriptLines: transcriptLines.length,
            sceneAnalyses: sceneAnalyses.length,
          },
        });
        showToast(
          lang === 'tr'
            ? `Gerçek AI sahne planı (${providerLabel}) hazır — önizleyip tek tıkla uygulayabilirsiniz.`
            : `Real AI shotlist (${providerLabel}) ready — preview and apply in 1 click.`
        );
      } catch (err: unknown) {
        // NEVER silently substitute a mock/rule-based plan when the user asked for AI!
        setGeneratedPlan(null);
        const msg = err instanceof Error ? err.message : String(err);
        setDirectorError(
          params.templateId === 'match_highlights'
            ? msg
            : lang === 'tr'
            ? `AI sahne planı alınamadı (${msg}). Ollama/API bağlantınızı kontrol edip tekrar deneyin veya isterseniz "Kural Tabanlı Plan (AI'sız)" düğmesini kullanın.`
            : `AI blueprint failed (${msg}). Check your Ollama/API connection and retry, or click "Rule-Based Plan (No AI)" explicitly.`
        );
      } finally {
        setIsGeneratingPlan(false);
      }
    },
    [
      assets,
      lang,
      ocrConfig.corner,
      ocrConfig.intervalSec,
      registerSubtitleAsset,
      sceneAnalyses,
      settings.aiProvider,
      settings.ollamaBaseUrl,
      settings.ollamaModel,
      showToast,
    ]
  );

  const handleApplyAutoEditPlan = useCallback(
    (plan: AutoEditPlan) => {
      const curProj = projectRef.current;
      // Ensure linked A1 audio playback elements exist for every video asset
      for (const a of assets) {
        if (a.type === 'video' && !audioElementsRef.current.has(a.id)) {
          const linkedAudio = new Audio(a.url);
          linkedAudio.preload = 'auto';
          audioElementsRef.current.set(a.id, linkedAudio);
        }
      }
      // Preserve uncut full-match transcript before applying match highlight cuts
      const fullCaps =
        plan.templateId === 'match_highlights'
          ? resolveBestMatchCaptions(curProj.captions, assets)
          : curProj.captions;
      if (
        plan.templateId === 'match_highlights' &&
        fullCaps.length > 0 &&
        !assets.some(
          (a) => a.type === 'subtitle' && (a.subtitleWords?.length ?? 0) >= fullCaps.length
        )
      ) {
        registerSubtitleAsset({
          name: lang === 'tr' ? 'Tam Maç Transkripti (Yedek)' : 'Full Match Transcript (Backup)',
          track: 'T1',
          origin: 'generated',
          langCode: lang,
          words: fullCaps,
        });
      }
      commitProject(
        (prev) =>
          applyAutoEditPlanToProject(
            plan.templateId === 'match_highlights' && fullCaps.length > prev.captions.length
              ? { ...prev, captions: fullCaps }
              : prev,
            plan,
            assets,
            lang
          ),
        true
      );
      handleSeek(0);
      showToast(
        lang === 'tr'
          ? `"${plan.title}" kurgusu zaman çizelgesine uygulandı (Ctrl+Z ile geri alınabilir).`
          : `Applied "${plan.title}" to timeline (Ctrl+Z to undo).`
      );
    },
    [assets, commitProject, handleSeek, lang, registerSubtitleAsset, showToast]
  );

  // NeonClipping-Inspired Viral 9:16 Audio Peak + AI Viral Judge Scanner
  const handleScanViralClips = useCallback(
    async (opts: {
      mixMode: ViralMixMode;
      minDurationSec: number;
      maxDurationSec: number;
      maxClips: number;
      defaultLayout: VerticalLayoutPreset;
      useAiScoring: boolean;
      signal?: AbortSignal;
    }): Promise<ViralClipCandidate[]> => {
      if (isScanningViralRef.current) {
        return viralCandidatesRef.current;
      }
      if (opts.signal?.aborted) {
        throw new DOMException('aborted', 'AbortError');
      }
      isScanningViralRef.current = true;
      setIsScanningViral(true);
      setViralError(null);
      setViralScanProgress(6);
      setViralScanStage(
        lang === 'tr'
          ? 'Kaynak medya hazırlanıyor...'
          : 'Preparing source media...'
      );
      try {
        const primaryAssetIdx = assets.findIndex(
          (a) => (a.type === 'video' || a.type === 'audio') && !!a.file
        );
        if (primaryAssetIdx < 0) {
          throw new Error(
            lang === 'tr'
              ? 'Viral klip taraması için medyada sesi olan bir video veya ses dosyası olmalı.'
              : 'At least 1 video or audio asset with a source file is required.'
          );
        }
        const primaryAsset = assets[primaryAssetIdx];

        // Transcript first: choose whole-sentence moments from what is said, with audio
        // energy as one signal, and (when AI is on) a proposal pass plus a stricter review pass.
        const transcriptWords = projectRef.current.captions.filter(
          (w) => !w.cut && w.text.trim().length > 0
        );
        if (transcriptWords.length >= 30) {
          let energyAt: ((start: number, end: number) => number) | undefined;
          try {
            const profile = await computeAcousticProfile(primaryAsset, lang, (pct, stage) => {
              setViralScanProgress(Math.round(pct * 0.35));
              setViralScanStage(stage);
            });
            energyAt = (start, end) => acousticEnergyIn(profile, start, end);
          } catch {
            energyAt = undefined; // the transcript still decides; audio is only one signal
          }

          const providerLabel =
            settings.aiProvider === 'ollama'
              ? `Ollama · ${settings.ollamaModel || 'model'}`
              : settings.aiProvider.toUpperCase();
          let modelUsedLabel = providerLabel;
          const callServer = async (stage: 'propose' | 'evaluate', payload: Record<string, unknown>) => {
            const resp = await fetch('/api/viral-transcript', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              signal: opts.signal,
              body: JSON.stringify({
                stage,
                provider: settings.aiProvider,
                ollamaModel: settings.ollamaModel,
                ollamaBaseUrl: settings.ollamaBaseUrl,
                language: lang,
                mixMode: opts.mixMode,
                minSec: opts.minDurationSec,
                maxSec: opts.maxDurationSec,
                ...payload,
              }),
            });
            const data = await resp.json().catch(() => ({}));
            if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);
            if (data.providerUsed) {
              modelUsedLabel = `${String(data.providerUsed).toUpperCase()}${data.modelUsed ? ` · ${data.modelUsed}` : ''}`;
            }
            return data.json;
          };
          const callOllama = async (prompts: { systemPrompt: string; userPrompt: string }) => {
            const res = await callOllamaDirectJson({
              baseUrl: settings.ollamaBaseUrl,
              model: settings.ollamaModel,
              ...prompts,
            });
            modelUsedLabel = `Ollama · ${res.modelUsed}`;
            return res.json;
          };
          const model: ViralModelCaller | undefined = opts.useAiScoring
            ? {
                propose: async (req) => {
                  if (settings.aiProvider === 'ollama') {
                    try {
                      return await callOllama(buildProposePrompt(req));
                    } catch {
                      // fall through to the server proxy
                    }
                  }
                  return callServer('propose', {
                    sentences: req.sentences,
                    maxMoments: req.maxMoments,
                  });
                },
                evaluate: async (req) => {
                  if (settings.aiProvider === 'ollama') {
                    try {
                      return await callOllama(buildEvaluatePrompt(req));
                    } catch {
                      // fall through to the server proxy
                    }
                  }
                  return callServer('evaluate', {
                    sentences: evaluationContext(req.sentences, req.candidates),
                    candidates: req.candidates.map((c) => ({
                      id: c.id,
                      from: c.from,
                      to: c.to,
                      start: c.start,
                      end: c.end,
                    })),
                  });
                },
              }
            : undefined;

          const result = await selectTranscriptFirst({
            words: transcriptWords,
            limits: { minSec: opts.minDurationSec, maxSec: opts.maxDurationSec },
            mixMode: opts.mixMode,
            maxClips: opts.maxClips,
            language: lang === 'tr' ? 'tr' : 'en',
            energyAt,
            model,
            weights: (() => {
              const fitted = fitFeedbackWeights(loadFeedback(), opts.mixMode);
              return fitted.strength > 0 ? { local: fitted.local, rubric: fitted.rubric } : undefined;
            })(),
            onProgress: (fraction, stage) => {
              setViralScanProgress(35 + Math.round(fraction * 62));
              setViralScanStage(
                stage === 'local'
                  ? lang === 'tr'
                    ? 'Transkript cümlelere bölünüp anlar puanlanıyor...'
                    : 'Splitting the transcript into sentences and scoring moments...'
                  : stage === 'propose'
                    ? lang === 'tr'
                      ? `${providerLabel} transkriptten an öneriyor (1. aşama)...`
                      : `${providerLabel} is proposing moments from the transcript (pass 1)...`
                    : lang === 'tr'
                      ? `${providerLabel} adayları ayrıca değerlendiriyor (2. aşama)...`
                      : `${providerLabel} is reviewing the candidates (pass 2)...`
              );
            },
          });

          if (result.clips.length > 0) {
            const aiWorked = !!model && result.evaluatedCount > 0;
            const scoredBy = aiWorked
              ? lang === 'tr'
                ? `Transkript + ${modelUsedLabel} (2 aşama)`
                : `Transcript + ${modelUsedLabel} (2 passes)`
              : lang === 'tr'
                ? 'Transkript analizi'
                : 'Transcript analysis';
            const totalDur = Math.max(primaryAsset.duration || 0, result.sentences.at(-1)?.end ?? 0);
            const clips = result.clips
              .map((c, rank) =>
                toViralClipCandidate(c, result.sentences, {
                  assetId: primaryAsset.id,
                  assetIndex: primaryAssetIdx,
                  totalDur,
                  rank,
                  lang: lang === 'tr' ? 'tr' : 'en',
                  layout: opts.defaultLayout,
                  scoredBy,
                })
              )
              .sort((a, b) => b.viralScore - a.viralScore);
            if (opts.signal?.aborted) throw new DOMException('aborted', 'AbortError');
            setViralCandidates(clips);
            let finalClips = clips;
            if (primaryAsset.url && clips.length > 0) {
              try {
                const { enrichViralCandidatesWithVisualScore } = await import('./engine/mobileClipEngine');
                finalClips = await enrichViralCandidatesWithVisualScore({
                  candidates: clips,
                  videoUrl: primaryAsset.url,
                  lang,
                  signal: opts.signal,
                  onProgress: (done, total, stage) => {
                    setViralScanProgress(total > 0 ? Math.min(99, 90 + Math.round((done / total) * 9)) : 92);
                    setViralScanStage(stage);
                  },
                });
                if (opts.signal?.aborted) throw new DOMException('aborted', 'AbortError');
                setViralCandidates(finalClips);
              } catch (visErr) {
                if ((visErr as { name?: string })?.name === 'AbortError' || opts.signal?.aborted) throw visErr;
                console.warn('[viral] MobileCLIP visual scoring skipped:', visErr);
              }
            }
            setViralScanProgress(100);
            setViralScanStage(
              lang === 'tr'
                ? `${finalClips.length} an transkript ve görsel analizle seçildi.`
                : `${finalClips.length} moments chosen via transcript & visual analysis.`
            );
            if (model && !aiWorked) {
              setViralError(
                lang === 'tr'
                  ? `AI değerlendirmesi alınamadı (${result.errors[0] || 'yanıt yok'}). Sonuçlar yalnızca transkript ve ses analizine dayanıyor.`
                  : `AI review failed (${result.errors[0] || 'no answer'}). Results use transcript and audio analysis only.`
              );
            }
            showToast(
              lang === 'tr'
                ? `${finalClips.length} viral an bulundu (${scoredBy}).`
                : `${finalClips.length} viral moments found (${scoredBy}).`
            );
            return finalClips;
          }
        }

        if (opts.signal?.aborted) throw new DOMException('aborted', 'AbortError');
        const candidates = await detectAudioViralCandidates({
          asset: primaryAsset,
          assetIndex: primaryAssetIdx,
          captions: projectRef.current.captions,
          mixMode: opts.mixMode,
          minDurationSec: opts.minDurationSec,
          maxDurationSec: opts.maxDurationSec,
          maxClips: opts.maxClips,
          defaultLayout: opts.defaultLayout,
          lang,
          onProgress: (pct, stage) => {
            setViralScanProgress(opts.useAiScoring ? Math.round(pct * 0.7) : pct);
            setViralScanStage(stage);
          },
        });

        if (opts.signal?.aborted) throw new DOMException('aborted', 'AbortError');
        setViralCandidates(candidates);
        let visuallyScoredCandidates = candidates;
        if (primaryAsset.url && candidates.length > 0) {
          try {
            const { enrichViralCandidatesWithVisualScore } = await import('./engine/mobileClipEngine');
            visuallyScoredCandidates = await enrichViralCandidatesWithVisualScore({
              candidates,
              videoUrl: primaryAsset.url,
              lang,
              signal: opts.signal,
              onProgress: (done, total, stage) => {
                const base = opts.useAiScoring ? 70 : 88;
                const span = opts.useAiScoring ? 5 : 11;
                setViralScanProgress(total > 0 ? Math.min(99, base + Math.round((done / total) * span)) : base);
                setViralScanStage(stage);
              },
            });
            if (opts.signal?.aborted) throw new DOMException('aborted', 'AbortError');
            setViralCandidates(visuallyScoredCandidates);
          } catch (visErr) {
            if ((visErr as { name?: string })?.name === 'AbortError' || opts.signal?.aborted) throw visErr;
            console.warn('[viral] MobileCLIP visual scoring skipped:', visErr);
          }
        }

        if (!opts.useAiScoring || visuallyScoredCandidates.length === 0) {
          setViralScanProgress(100);
          setViralScanStage(
            lang === 'tr'
              ? `${visuallyScoredCandidates.length} yüksek enerjili viral aday bulundu.`
              : `Found ${visuallyScoredCandidates.length} high-energy viral candidates.`
          );
          showToast(
            lang === 'tr'
              ? `${visuallyScoredCandidates.length} viral klip adayı akustik ve görsel analizle bulundu.`
              : `Detected ${visuallyScoredCandidates.length} viral clip candidates acoustically & visually.`
          );
          return visuallyScoredCandidates;
        }

        // Phase 2: AI Viral Judge & Opening Hook Generator
        setViralScanProgress(76);
        setViralScanStage(
          lang === 'tr'
            ? `AI Viral Jüri (${settings.aiProvider === 'ollama' ? settings.ollamaModel || 'Ollama' : settings.aiProvider.toUpperCase()}) kanca ve skor üretiyor...`
            : `AI Viral Judge scoring clips & crafting hooks...`
        );

        const compactCandidates = visuallyScoredCandidates.map((c) => ({
          id: c.id,
          startTime: c.startTime,
          endTime: c.endTime,
          durationSec: c.durationSec,
          audioEnergyScore: c.audioEnergyScore,
          raisedVoiceScore: c.raisedVoiceScore,
          peakDbDelta: c.peakDbDelta,
          transcriptExcerpt: c.transcriptExcerpt.slice(0, 600),
        }));

        let scoredClips: Array<{
          id: string;
          viralScore?: number;
          startTime?: number;
          endTime?: number;
          title?: string;
          hookHeadline?: string;
          reason?: string;
          suggestedLayout?: VerticalLayoutPreset;
        }> = [];
        let scoredProviderLabel = settings.aiProvider.toUpperCase();
        let aiScoreError: string | null = null;

        // Direct browser -> Ollama (works for both localhost and HTTPS tunnels)
        if (settings.aiProvider === 'ollama') {
          try {
            const directRes = await callOllamaDirectJson({
              baseUrl: settings.ollamaBaseUrl,
              model: settings.ollamaModel,
              systemPrompt: buildViralScorePrompt(lang),
              userPrompt: `Language: ${lang === 'tr' ? 'Turkish' : 'English'}. MixMode: ${opts.mixMode}. Video: "${primaryAsset.name}" (${primaryAsset.duration.toFixed(1)}s). Score these ${compactCandidates.length} candidates:\n${JSON.stringify(compactCandidates)}\nReturn ONLY JSON: {"clips":[{"id":"...","viralScore":0-100,"startTime":12.0,"endTime":44.5,"title":"<3-7 words>","hookHeadline":"<2-5 words, max 32 chars>","reason":"<one sentence>","suggestedLayout":"auto_speaker"}]}`,
            });
            const rawClips = (directRes.json as { clips?: unknown[] })?.clips;
            if (Array.isArray(rawClips) && rawClips.length > 0) {
              scoredClips = rawClips as typeof scoredClips;
              scoredProviderLabel = `Ollama · ${directRes.modelUsed}`;
            }
          } catch (directErr) {
            aiScoreError = directErr instanceof Error ? directErr.message : String(directErr);
          }
        }

        // Server proxy (/api/viral-score) for Gemini / OpenAI / Claude / Tunnel Ollama
        if (scoredClips.length === 0) {
          if (opts.signal?.aborted) throw new DOMException('aborted', 'AbortError');
          try {
            const resp = await fetch('/api/viral-score', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              signal: opts.signal,
              body: JSON.stringify({
                provider: settings.aiProvider,
                ollamaModel: settings.ollamaModel,
                ollamaBaseUrl: settings.ollamaBaseUrl,
                language: lang,
                mixMode: opts.mixMode,
                videoName: primaryAsset.name,
                videoDuration: primaryAsset.duration,
                candidates: compactCandidates,
              }),
            });
            const data = await resp.json();
            if (!resp.ok || !Array.isArray(data.clips) || data.clips.length === 0) {
              throw new Error(data.error || aiScoreError || 'AI viral scoring failed');
            }
            scoredClips = data.clips;
            scoredProviderLabel = data.providerUsed || settings.aiProvider.toUpperCase();
          } catch (proxyErr) {
            aiScoreError = proxyErr instanceof Error ? proxyErr.message : String(proxyErr);
          }
        }

        if (scoredClips.length > 0) {
          const validLayouts: VerticalLayoutPreset[] = [
            'auto_speaker',
            'split_2up',
            'blurred_fill',
            'wide_zoom_out',
            'split_top_face',
            'split_bottom_face',
            'pip_circle',
            'trio_grid',
          ];
          const byId = new Map(scoredClips.map((c) => [c.id, c]));
          const maxAssetDur = Math.max(5, primaryAsset.duration || 60);
          const merged = visuallyScoredCandidates
            .map((cand) => {
              const ai = byId.get(cand.id);
              if (!ai) return cand;
              const nextLayout =
                ai.suggestedLayout && validLayouts.includes(ai.suggestedLayout)
                  ? ai.suggestedLayout
                  : cand.suggestedLayout;
              // Safely apply AI narrative startTime/endTime refinements within ±10s
              let refinedStart = cand.startTime;
              let refinedEnd = cand.endTime;
              if (
                typeof ai.startTime === 'number' &&
                Number.isFinite(ai.startTime) &&
                Math.abs(ai.startTime - cand.startTime) <= 10
              ) {
                refinedStart = Number(Math.max(0, Math.min(maxAssetDur - 4, ai.startTime)).toFixed(2));
              }
              if (
                typeof ai.endTime === 'number' &&
                Number.isFinite(ai.endTime) &&
                Math.abs(ai.endTime - cand.endTime) <= 10 &&
                ai.endTime > refinedStart + 4
              ) {
                refinedEnd = Number(Math.min(maxAssetDur, ai.endTime).toFixed(2));
              }
              return {
                ...cand,
                startTime: refinedStart,
                endTime: refinedEnd,
                durationSec: Number(Math.max(2, refinedEnd - refinedStart).toFixed(1)),
                viralScore:
                  typeof ai.viralScore === 'number'
                    ? Math.max(1, Math.min(100, Math.round(ai.viralScore)))
                    : cand.viralScore,
                title: ai.title && ai.title.trim() ? ai.title.trim() : cand.title,
                hookHeadline:
                  ai.hookHeadline && ai.hookHeadline.trim()
                    ? ai.hookHeadline.trim().toLocaleUpperCase(lang).slice(0, 34)
                    : cand.hookHeadline,
                reason: ai.reason && ai.reason.trim() ? ai.reason.trim() : cand.reason,
                suggestedLayout: nextLayout,
                scoredBy: cand.visualHookTag ? `${scoredProviderLabel} · MobileCLIP-S2` : scoredProviderLabel,
              };
            })
            .sort((a, b) => b.viralScore - a.viralScore);
          if (opts.signal?.aborted) throw new DOMException('aborted', 'AbortError');
          setViralCandidates(merged);
          setViralScanProgress(100);
          setViralScanStage(
            lang === 'tr'
              ? `${merged.length} viral klip ${scoredProviderLabel} ile puanlandı.`
              : `Scored ${merged.length} viral clips via ${scoredProviderLabel}.`
          );
          showToast(
            lang === 'tr'
              ? `${merged.length} viral klip (${scoredProviderLabel}) hazır.`
              : `${merged.length} viral clips scored via ${scoredProviderLabel}.`
          );
          return merged;
        } else {
          // Keep genuine acoustic candidates clearly labeled; surface real AI error honestly
          setViralScanProgress(100);
          setViralScanStage(
            lang === 'tr'
              ? 'Akustik adaylar hazır (AI puanlama alınamadı).'
              : 'Acoustic candidates ready (AI scoring unavailable).'
          );
          setViralError(
            lang === 'tr'
              ? `AI Viral Jüri yanıt vermedi (${aiScoreError || 'bağlantı hatası'}). Aşağıdaki sonuçlar yalnızca gerçek Akustik Sinyal Analizi skorlarını gösterir.`
              : `AI Viral Judge failed (${aiScoreError || 'connection error'}). Showing genuine Acoustic Signal Analysis scores below.`
          );
          return visuallyScoredCandidates;
        }
      } catch (err: unknown) {
        if ((err as { name?: string })?.name === 'AbortError' || opts.signal?.aborted) {
          setViralScanStage(lang === 'tr' ? 'Tarama durduruldu.' : 'Scan cancelled.');
          throw err;
        }
        const msg = err instanceof Error ? err.message : String(err);
        setViralError(msg);
        return viralCandidatesRef.current;
      } finally {
        isScanningViralRef.current = false;
        setIsScanningViral(false);
      }
    },
    [
      assets,
      lang,
      settings.aiProvider,
      settings.ollamaBaseUrl,
      settings.ollamaModel,
      showToast,
    ]
  );

  const handleImportViralPerformance = useCallback(
    async (file: File) => {
      try {
        if (file.size > 5 * 1024 * 1024) throw new Error(lang === 'tr' ? 'Dosya 5 MB sınırını aşıyor.' : 'File is over 5 MB.');
        const result = importPerformanceCsv(await file.text());
        setViralFeedbackSummary(summarizeFeedback());
        if (result.missingColumns) {
          showToast(
            lang === 'tr'
              ? 'CSV okunamadı: "clip id" veya "başlık" sütunu ve "izlenme" ya da "izlenme oranı" sütunu gerekli.'
              : 'Could not read the CSV: it needs a "clip id" or "title" column and a "views" or "retention" column.'
          );
          return;
        }
        showToast(
          lang === 'tr'
            ? `${result.matched}/${result.rowsRead} satır kliplerle eşleşti${result.unmatched.length ? `, ${result.unmatched.length} satır eşleşmedi` : ''}.`
            : `${result.matched}/${result.rowsRead} rows matched clips${result.unmatched.length ? `, ${result.unmatched.length} did not match` : ''}.`
        );
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err));
      }
    },
    [lang, showToast]
  );

  const handleExportViralFeedbackTemplate = useCallback(() => {
    const csv = feedbackTemplateCsv(loadFeedback(), lang === 'tr' ? 'tr' : 'en');
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'clipcut_klip_performansi.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }, [lang]);

  const handleClearViralFeedback = useCallback(() => {
    clearFeedback();
    setViralFeedbackSummary(summarizeFeedback());
    showToast(lang === 'tr' ? 'Klip performans geçmişi silindi.' : 'Clip performance history cleared.');
  }, [lang, showToast]);

  const handleRateViralClip = useCallback(
    (clipId: string, rating: number) => {
      const target = viralCandidates.find((c) => c.id === clipId);
      if (!target) return;
      const weights = saveViralClipRating(target, rating);
      recordClip(target, { rating });
      setViralFeedbackSummary(summarizeFeedback());
      setViralRatingsCount(weights.ratingsCount);
      setViralCandidates((prev) =>
        prev.map((c) => (c.id === clipId ? { ...c, rating } : c))
      );
      showToast(
        lang === 'tr'
          ? weights.ratingsCount >= 5
            ? `Puan kaydedildi (${weights.ratingsCount} oy) — yerel viral tercih sıralayıcı aktif!`
            : `Puan kaydedildi (${weights.ratingsCount}/5 oy — 5 oyda yerel öğrenme başlar).`
          : weights.ratingsCount >= 5
            ? `Rated (${weights.ratingsCount} votes) — local preference ranker calibrated!`
            : `Rated (${weights.ratingsCount}/5 votes to calibrate ranker).`
      );
    },
    [lang, showToast, viralCandidates]
  );

  const handleUpdateViralHook = useCallback((clipId: string, hookHeadline: string) => {
    setViralCandidates((prev) =>
      prev.map((c) => (c.id === clipId ? { ...c, hookHeadline } : c))
    );
  }, []);

  const handleApplyViralClip = useCallback(
    (
      clip: ViralClipCandidate,
      opts: {
        layout: VerticalLayoutPreset;
        includeHookCard: boolean;
        showSafeZones: boolean;
        autoFaceTrack: boolean;
      }
    ) => {
      const asset = assets.find((a) => a.id === clip.assetId) ?? assets[clip.assetIndex];
      if (!asset) return;
      recordClip(clip);
      setViralFeedbackSummary(summarizeFeedback());
      commitProject(
        (prev) =>
          applyViralClipToProject(prev, clip, asset, {
            layout: opts.layout,
            includeHookCard: opts.includeHookCard,
            showSafeZones: opts.showSafeZones,
            lang,
          }),
        true
      );
      handleSeek(0);
      setTrailerOpen(false);
      showToast(
        lang === 'tr'
          ? `"${clip.title}" 9:16 dikey viral klibe dönüştürüldü (Ctrl+Z ile geri alınabilir).`
          : `Converted "${clip.title}" into 9:16 vertical viral clip (Ctrl+Z to undo).`
      );
      setTimeout(() => {
        setEditQaReport(runEditQaAudit(projectRef.current, lang));
      }, 90);
      if (opts.autoFaceTrack && opts.layout !== 'blurred_fill') {
        setTimeout(() => {
          void handleRunFaceTracking('active_speaker', false);
        }, 120);
      }
    },
    [assets, commitProject, handleRunFaceTracking, handleSeek, lang, showToast]
  );

  const handleBuildViralReel = useCallback(
    (
      selectedClips: ViralClipCandidate[],
      opts: {
        layout: VerticalLayoutPreset;
        includeHookCard: boolean;
        showSafeZones: boolean;
        autoFaceTrack: boolean;
        targetTotalSec: number;
        hookFirst: boolean;
      }
    ) => {
      if (selectedClips.length === 0) return;
      for (const c of selectedClips) recordClip(c);
      setViralFeedbackSummary(summarizeFeedback());
      const first = selectedClips[0];
      const asset = assets.find((a) => a.id === first.assetId) ?? assets[first.assetIndex];
      if (!asset) return;
      commitProject(
        (prev) =>
          buildMultiSegmentViralReelProject(prev, selectedClips, asset, {
            layout: opts.layout,
            includeHookCard: opts.includeHookCard,
            showSafeZones: opts.showSafeZones,
            targetTotalSec: opts.targetTotalSec,
            hookFirst: opts.hookFirst,
            lang,
          }),
        true
      );
      handleSeek(0);
      setTrailerOpen(false);
      showToast(
        lang === 'tr'
          ? `${selectedClips.length} farklı andan oluşan 9:16 Viral Reel zaman çizelgesine kurgulandı (Ctrl+Z ile geri alınabilir).`
          : `Built 9:16 Viral Reel from ${selectedClips.length} distinct moments (Ctrl+Z to undo).`
      );
      setTimeout(() => {
        setEditQaReport(runEditQaAudit(projectRef.current, lang));
      }, 90);
      if (opts.autoFaceTrack && opts.layout !== 'blurred_fill') {
        setTimeout(() => {
          void handleRunFaceTracking('active_speaker', false);
        }, 140);
      }
    },
    [assets, commitProject, handleRunFaceTracking, handleSeek, lang, showToast]
  );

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
          captionStyle: { ...prev.captionStyle, showCaptions: true },
        }));
        registerSubtitleAsset({
          name: file.name,
          track: 'T1',
          origin: 'uploaded',
          langCode: settings.transcriptionLang,
          words: parsed.words,
          speakers: parsed.speakers,
          format: /\.vtt$/i.test(file.name) ? 'vtt' : 'srt',
          existingFile: file,
        });
        showToast(
          lang === 'tr'
            ? `"${file.name}" içe aktarıldı ve Medya alanına eklendi (${parsed.words.length} kelime).`
            : `Imported "${file.name}" to timeline & Media (${parsed.words.length} words).`
        );
      } catch {
        showToast(lang === 'tr' ? 'Altyazı dosyası okunamadı.' : 'Failed to parse subtitle file.');
      }
    },
    [commitProject, lang, registerSubtitleAsset, settings.transcriptionLang, showToast]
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
      const stamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      registerSubtitleAsset({
        name: lang === 'tr' ? `Hizalı Metin T1 · ${stamp}` : `Aligned Script T1 · ${stamp}`,
        track: 'T1',
        origin: 'generated',
        langCode: settings.transcriptionLang,
        words: aligned,
      });
      showToast(
        lang === 'tr'
          ? `${aligned.length} kelime ses zamanlamasına hizalandı ve Medya alanına eklendi.`
          : `Aligned ${aligned.length} words and saved to Media.`
      );
    },
    [commitProject, lang, registerSubtitleAsset, settings.transcriptionLang, showToast, totalDuration]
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
    async (speakerCount: number): Promise<string | null> => {
      const target = resolveTranscriptionTarget();
      if (!target.file || projectRef.current.captions.length === 0) {
        const msg =
          lang === 'tr'
            ? 'Konuşmacı ayrımı için sesli medya ve transkript gerekli.'
            : 'Audio media and transcript required for speaker diarization.';
        showToast(msg);
        return msg;
      }
      setIsDiarizing(true);
      try {
        // The voices are read from the file, so the words go on the file's clock.
        const fileCaptions = captionsOnFileClock(projectRef.current.captions, projectRef.current.clips, target.asset?.id);
        const res = await diarizeCaptionsFromAudio(
          fileCaptions,
          target.file,
          speakerCount,
          lang,
          {
            cacheKey: target.asset?.id,
            fallbackUrl: target.asset?.url,
          }
        );
        let linkedCount = 0;
        const speakerOf = new Map(res.words.map((w) => [w.id, w.speakerId]));
        commitProject((prev) => {
          // Speakers go back onto the timeline words; their times stay as they are.
          const captions = prev.captions.map((w) =>
            speakerOf.has(w.id) ? { ...w, speakerId: speakerOf.get(w.id) } : w
          );
          if (!prev.faceIndex) return { ...prev, captions, speakers: res.speakers };
          const linked = linkVoicesAndFaces(captions, res.speakers, prev.faceIndex);
          linkedCount = linked.links;
          return { ...prev, captions, speakers: linked.speakers, faceIndex: linked.faceIndex };
        });
        const conf = typeof res.confidence === 'number' ? Math.round(res.confidence * 100) : null;
        const lowConf = conf !== null && conf < 25 && res.speakers.length > 1;
        const how =
          res.method === 'voiceprint'
            ? lang === 'tr' ? 'ses parmak izi modeli' : 'voice-print model'
            : lang === 'tr' ? 'basit ses özellikleri (model yüklenemedi)' : 'basic acoustic features (model unavailable)';
        const msg =
          lang === 'tr'
            ? `${res.speakers.length} konuşmacı ayrıştırıldı (${how}${conf !== null ? `, ayrışma güveni %${conf}` : ''}).${linkedCount ? ` ${linkedCount} ses ekrandaki yüzle eşleşti.` : ''}${lowConf ? ' Güven düşük: konuşmacı sayısını elle vermeyi deneyin.' : ''}`
            : `Separated ${res.speakers.length} speaker(s) (${how}${conf !== null ? `, separation confidence ${conf}%` : ''}).${linkedCount ? ` ${linkedCount} voice(s) matched to faces.` : ''}${lowConf ? ' Low confidence: try giving the speaker count.' : ''}`;
        showToast(msg);
        return msg;
      } catch (err) {
        const msg =
          (lang === 'tr' ? 'Konuşmacı ayrımı başarısız oldu' : 'Speaker diarization failed') +
          (err instanceof Error && err.message ? `: ${err.message}` : '.');
        showToast(msg);
        return msg;
      } finally {
        setIsDiarizing(false);
      }
    },
    [commitProject, lang, resolveTranscriptionTarget, showToast]
  );

  // Keep late-bound studio tool refs synced for applyMagicActions / AI Kurgu / MCP execution
  studioToolRefs.current = {
    transcribe: (opts) => handleRunLocalModelTranscribe(undefined, opts),
    translate: (opts) => handleTranslateCaptions(opts),
    diarize: handleDiarizeSpeakers,
    scanViral: (signal?: AbortSignal) =>
      handleScanViralClips({
        mixMode: 'balanced',
        minDurationSec: 15,
        maxDurationSec: 60,
        maxClips: 6,
        defaultLayout: 'auto_speaker',
        useAiScoring: true,
        signal,
      }),
    applyViralClip: (clip) =>
      handleApplyViralClip(clip, {
        layout: clip.suggestedLayout || 'auto_speaker',
        includeHookCard: false,
        showSafeZones: true,
        autoFaceTrack: true,
      }),
    runFaceTracking: (mode) => handleRunFaceTracking(mode ?? 'active_speaker', false),
    openExport: () => setExportOpen(true),
    dubProject: async (opts) => {
      const hasLiveWords = (ws?: CaptionWord[]) => !!ws && ws.some((w) => !w.cut && w.text.trim());
      // 1) Transcribe first when the project has media but no transcript yet.
      if (!hasLiveWords(projectRef.current.captions)) {
        const hasAv = assets.some((a) => a.type === 'video' || a.type === 'audio');
        if (!hasAv) {
          return lang === 'tr'
            ? 'Dublaj için önce bir video ya da ses yükleyin.'
            : 'Load a video or audio file before dubbing.';
        }
        await handleRunLocalModelTranscribe(undefined, { language: 'auto', showCaptions: true });
        await new Promise((resolve) => setTimeout(resolve, 80));
      }
      const plan = planProjectDub({
        targetLang: opts.targetLang,
        captions: projectRef.current.captions,
        translatedCaptions: projectRef.current.translatedCaptions,
        transcriptionLang: settings.transcriptionLang,
        translationLang: settings.targetTranslationLang,
        originalAudioHandling: opts.originalAudioHandling,
      });
      if (plan.kind === 'error') {
        return lang === 'tr'
          ? 'Dublaj için transkript çıkarılamadı.'
          : 'Could not get a transcript to dub.';
      }
      // 2) Translate when the target language has no translation yet.
      if (plan.translateFirst && plan.targetLang) {
        const before = projectRef.current.translatedCaptions;
        const transMsg = await handleTranslateCaptions({ targetLang: plan.targetLang, displayMode: 'translation' });
        await new Promise((resolve) => setTimeout(resolve, 80));
        const after = projectRef.current.translatedCaptions;
        if (after === before || !hasLiveWords(after)) {
          return transMsg || (lang === 'tr' ? 'Çeviri üretilemediği için dublaj başlamadı.' : 'Translation failed, so the dub did not start.');
        }
      }
      // 3) Time-aligned dub on A1 with free Edge Neural voices.
      const voiceLang: TargetLangCode = plan.voiceLang ?? (lang === 'tr' ? 'tr' : 'en');
      return handleDubFullTranscript({
        ...buildAutoDubOptions(voiceLang, opts.voiceGender),
        source: plan.source,
        autoMultiSpeaker: (projectRef.current.speakers?.length ?? 0) > 1,
        originalAudioHandling: plan.originalAudioHandling,
      });
    },
  };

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

  const handleUpdateSpeaker = useCallback(
    (speakerId: string, patch: Partial<SpeakerProfile>) => {
      commitProject((prev) => ({
        ...prev,
        speakers: (prev.speakers ?? []).map((s) => (s.id === speakerId ? { ...s, ...patch } : s)),
      }));
    },
    [commitProject]
  );

  const handleCloneSpeakerFromVideo = useCallback(
    async (speakerId: string) => {
      const target = resolveTranscriptionTarget();
      if (!target.file || projectRef.current.captions.length === 0) {
        showToast(
          lang === 'tr'
            ? 'Ses klonlama örneği çıkarmak için videolu/sesli medya ve konuşmacı ayrımı gerekli.'
            : 'Audio/video media and diarized captions are required to extract a voice clone sample.'
        );
        return;
      }
      try {
        const sample = await extractSpeakerReferenceSampleWav(
          target.file,
          captionsOnFileClock(projectRef.current.captions, projectRef.current.clips, target.asset?.id),
          speakerId,
          {
            cacheKey: target.asset?.id,
            fallbackUrl: target.asset?.url,
          }
        );
        if (!sample) {
          showToast(
            lang === 'tr'
              ? 'Bu konuşmacı için yeterli temiz ses kesiti bulunamadı.'
              : 'Could not find enough clean audio for this speaker.'
          );
          return;
        }
        const spkName =
          projectRef.current.speakers?.find((s) => s.id === speakerId)?.name ?? speakerId;
        commitProject((prev) => ({
          ...prev,
          speakers: (prev.speakers ?? []).map((s) =>
            s.id === speakerId
              ? {
                  ...s,
                  dubProvider: 'voxcpm2',
                  cloneRefAudioBase64: sample.dataUrl,
                  cloneRefAudioName: `${spkName}_${sample.durationSec.toFixed(1)}s.wav`,
                }
              : s
          ),
        }));
        showToast(
          lang === 'tr'
            ? `${spkName} için ${sample.durationSec.toFixed(1)}s klon referansı çıkarıldı ("${sample.sampleText.slice(0, 42)}...")`
            : `Extracted ${sample.durationSec.toFixed(1)}s clone sample for ${spkName}`
        );
      } catch {
        showToast(
          lang === 'tr'
            ? 'Konuşmacı ses örneği çıkarılamadı.'
            : 'Failed to extract speaker reference audio.'
        );
      }
    },
    [commitProject, lang, resolveTranscriptionTarget, showToast]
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

  const handleExportClipCutFile = useCallback(async () => {
    await saveBlobToDisk(
      new Blob([JSON.stringify(projectRef.current, null, 2)], { type: 'application/json' }),
      `${projectRef.current.name.replace(/\s+/g, '_')}.clipcut`,
      'application/json'
    );
    showToast(lang === 'tr' ? '.clipcut proje dosyası kaydedildi.' : 'Saved .clipcut project file.');
  }, [lang, showToast]);

  const handleImportClipCutFile = useCallback(
    async (file: File) => {
      try {
        const text = await file.text();
        const parsed = JSON.parse(text) as Partial<ProjectState>;
        if (parsed && (Array.isArray(parsed.tracks) || Array.isArray(parsed.captions))) {
          const normalized = normalizeLoadedProject(parsed, lang);
          commitProject(() => normalized);
          if (normalized.captions.length > 0) {
            registerSubtitleAsset({
              name: `${file.name.replace(/\.[^.]+$/, '')} · T1`,
              track: 'T1',
              origin: 'uploaded',
              langCode: settings.transcriptionLang,
              words: normalized.captions,
              speakers: normalized.speakers,
            });
          }
          if (normalized.translatedCaptions.length > 0) {
            registerSubtitleAsset({
              name: `${file.name.replace(/\.[^.]+$/, '')} · T2`,
              track: 'T2',
              origin: 'uploaded',
              langCode: settings.targetTranslationLang,
              words: normalized.translatedCaptions,
            });
          }
          showToast(lang === 'tr' ? `Proje açıldı: ${file.name}` : `Opened project: ${file.name}`);
        } else {
          showToast(lang === 'tr' ? 'Geçersiz .clipcut proje dosyası.' : 'Invalid .clipcut project file.');
        }
      } catch {
        showToast(lang === 'tr' ? 'Proje dosyası okunamadı.' : 'Failed to read project file.');
      }
    },
    [commitProject, lang, registerSubtitleAsset, settings.targetTranslationLang, settings.transcriptionLang, showToast]
  );

  // Instant local (rule-based) edit engine used by the chat in "local" mode or as hybrid fallback
  const runLocalChatEdit = useCallback(
    async (text: string, signal?: AbortSignal): Promise<{ summary: string; actions: MagicAction[] }> => {
      const res = parseLocalMagicPrompt(text.trim(), lang, currentTimeRef.current);
      const proj = projectRef.current;
      const hasVisual =
        assets.some((a) => a.type === 'video' || a.type === 'image') ||
        proj.clips.some((c) => c.type === 'video' || c.type === 'image');
      const hasAv =
        assets.some((a) => a.type === 'video' || a.type === 'audio') ||
        proj.clips.some((c) => c.type === 'video' || c.type === 'audio');
      const hasClips = proj.clips.length > 0;
      const hasCaptions = proj.captions.length > 0;

      // Special grounded flow for topic-based transcript cuts (e.g. "sagrada familla ile ilgili kısa video istiyorum"):
      // 1) Auto-transcribe first if media exists without captions.
      // 2) Match via typo-tolerant fuzzy transcript search AND semantic meaning index if ready.
      // 3) Cut strictly at complete sentence boundaries (never mid-word).
      // 4) If topic isn't found, report honestly instead of generating an unrelated cut.
      const topicCutAct = res.actions.find(
        (a) => a.type === 'cut_by_transcript' && typeof a.query === 'string' && a.query.trim().length > 0
      );
      if (topicCutAct && topicCutAct.query) {
        if (!hasClips) {
          return {
            summary:
              lang === 'tr'
                ? 'Zaman çizelgesinde düzenlenecek video klibi yok. Önce Medya panelinden videoyu zaman çizelgesine ekleyin.'
                : 'No clip on the timeline yet. Add a video to the timeline first.',
            actions: [],
          };
        }

        let liveProj = projectRef.current;
        if (liveProj.captions.length === 0) {
          if (!hasAv) {
            return {
              summary:
                lang === 'tr'
                  ? 'Konuya göre kesim yapabilmek için önce bir video/ses dosyası yükleyin.'
                  : 'Upload a video or audio file first to cut by topic.',
              actions: [],
            };
          }
          // Automatically generate transcript first so topic search is grounded in real words!
          await studioToolRefs.current.transcribe?.({ language: 'auto', showCaptions: true });
          await new Promise((resolve) => setTimeout(resolve, 150));
          liveProj = projectRef.current;
          if (liveProj.captions.length === 0) {
            return {
              summary:
                lang === 'tr'
                  ? `Videodan transkript çıkarılamadığı için "${topicCutAct.query}" konusuyla ilgili bölümler bulunamadı. Önce Altyazı panelinden transkript oluşturup tekrar deneyin.`
                  : `Could not extract a transcript, so "${topicCutAct.query}" could not be located. Generate a transcript first and try again.`,
              actions: [],
            };
          }
        }

        const query = topicCutAct.query;
        let testRes = applyCutByTranscript(liveProj, {
          query,
          keep: Boolean(topicCutAct.keep),
          paddingSec: topicCutAct.paddingSec ?? 0.2,
        });

        let usedSemantic = false;
        let semanticRanges: Array<{ start: number; end: number }> = [];
        if (testRes.matchCount === 0) {
          try {
            const sem = await getSemanticIndex().search(query, 8);
            const transcriptHits = sem.hits.filter((h) => h.kind === 'transcript' && h.score >= 0.76);
            if (transcriptHits.length > 0) {
              semanticRanges = transcriptHits.map((h) => ({ start: h.start, end: h.end }));
              testRes = applyCutByTranscript(liveProj, {
                query: '',
                keep: Boolean(topicCutAct.keep),
                paddingSec: topicCutAct.paddingSec ?? 0.2,
                extraRanges: semanticRanges,
              });
              usedSemantic = testRes.matchCount > 0;
            }
          } catch {
            // Semantic worker unavailable; rely on keyword/fuzzy result
          }
        }

        if (testRes.matchCount === 0) {
          return {
            summary:
              lang === 'tr'
                ? `Videonun transkriptinde "${query}" ile eşleşen bir bölüm bulunamadı. Konuyla ilgisiz rastgele bir kurgu yapmamak için zaman çizelgesini değiştirmedim; yazımı kontrol edebilir veya transkriptte geçen bir ifadeyi yazabilirsin.`
                : `No spoken section matching "${query}" was found in the transcript. I left the timeline unchanged instead of making an unrelated cut — check the spelling or try a phrase mentioned in the video.`,
            actions: [],
          };
        }

        commitProject(
          (prev) =>
            applyCutByTranscript(prev, {
              query: usedSemantic ? '' : query,
              keep: Boolean(topicCutAct.keep),
              paddingSec: topicCutAct.paddingSec ?? 0.2,
              extraRanges: usedSemantic ? semanticRanges : undefined,
            }).project,
          true
        );

        // Apply any secondary companion action (e.g. 9:16 vertical framing)
        const extraActs = res.actions.filter((a) => a.type !== 'cut_by_transcript');
        if (extraActs.length > 0) {
          await applyMagicActions(extraActs);
        }
        handleSeek(0);
        setTimelineZoomCmd({ mode: 'fit', rev: Date.now() });

        const keptDur = testRes.matchedRanges.reduce((acc, r) => acc + Math.max(0, r.end - r.start), 0);
        return {
          summary:
            lang === 'tr'
              ? `"${query}" konusunda ${testRes.matchCount} tam cümle bulundu${usedSemantic ? ' (anlam indeksi ile)' : ''} ve kelimeler bölünmeden ${keptDur.toFixed(1)} saniyelik kısa video oluşturuldu.`
              : `Found ${testRes.matchCount} complete sentence(s) about "${query}"${usedSemantic ? ' (via meaning index)' : ''} and assembled a clean ${keptDur.toFixed(1)}s short video.`,
          actions: res.actions,
        };
      }

      const visualReq = new Set(['assemble_auto_edit', 'assemble_match_highlights']);
      const avReq = new Set(['transcribe_media', 'scan_viral_clips', 'cut_to_beat', 'auto_balance_audio', 'jump_cut_silences', 'remove_silences']);
      const clipReq = new Set([
        'split_clip', 'delete_clip', 'trim_clip', 'move_clip', 'set_speed',
        'set_color', 'set_lut', 'add_transition', 'set_video_effect',
        'clear_effect', 'set_audio', 'update_text_layer', 'update_solid_layer',
        'cut_by_transcript', 'remove_filler_words', 'cut_range', 'keep_range',
      ]);

      let blocked: 'media' | 'clips' | 'captions' | null = null;
      const executable = res.actions.filter((act) => {
        // "9:16 yap, altyazı koy" with a transcript already there styles it instead of redoing it.
        if (act.type === 'transcribe_media' && hasCaptions && res.actions.length > 1 && !asksForNewTranscript(text)) return false;
        if (visualReq.has(act.type) && !hasVisual) { blocked = 'media'; return false; }
        if (avReq.has(act.type) && !hasAv) { blocked = 'media'; return false; }
        if (clipReq.has(act.type) && !hasClips) { blocked = 'clips'; return false; }
        if ((act.type === 'translate_captions' || act.type === 'detect_speakers' || act.type === 'dub_project') && !hasCaptions && !hasAv) {
          blocked = 'captions'; return false;
        }
        if ((act.type === 'bleep_words' || act.type === 'remove_filler_words' || act.type === 'cut_by_transcript') && !hasCaptions) {
          blocked = 'captions'; return false;
        }
        return true;
      });

      if (res.actions.length > 0 && executable.length === 0 && blocked) {
        const msg =
          blocked === 'media'
            ? lang === 'tr'
              ? 'Zaman çizelgesinde veya Medya kitaplığında henüz video/ses yok. Önce Medya panelinden bir video yükleyin, ardından bu komutu tekrar çalıştıralım.'
              : 'No video or audio is loaded yet. Upload a video in the Media panel first, then run this command again.'
            : blocked === 'clips'
              ? lang === 'tr'
                ? 'Zaman çizelgesinde düzenlenecek klip yok. Önce Medya panelindeki videoyu zaman çizelgesine ekleyin.'
                : 'There are no clips on the timeline to edit yet. Add a video to the timeline first.'
              : lang === 'tr'
                ? 'Bu işlem için önce bir video yükleyip transkript/altyazı oluşturmanız gerekiyor.'
                : 'Upload a video and generate captions first to use this action.';
        return { summary: msg, actions: [] };
      }

      const asyncSummary = executable.length > 0 ? await applyMagicActions(executable, signal) : null;
      return { summary: asyncSummary || res.summary, actions: executable };
    },
    [applyMagicActions, assets, commitProject, handleSeek, lang]
  );

  // Every AI prompt entry point (media box, Magic modal) lands in the one chat conversation
  const [chatInbox, setChatInbox] = useState<{ id: number; text: string; local?: boolean } | null>(null);
  const sendToChat = useCallback((text: string, local = false) => {
    const clean = text.trim();
    if (!clean) return;
    setChatInbox({ id: Date.now(), text: clean, local });
    setLeftRailTab('chat');
    setLeftDrawerOpen(true);
  }, []);

  // Fonts a project lists but this session never loaded: restore them from saved brand kits.
  useEffect(() => {
    const missing = project.customFonts.filter((f) => !sessionFontData().has(f));
    if (missing.length === 0) return;
    let cancelled = false;
    listBrandKits()
      .then(async (kits) => {
        for (const k of kits) {
          if (cancelled) return;
          const fonts = k.fonts.filter((f) => missing.includes(f.family) && !sessionFontData().has(f.family));
          if (fonts.length) await registerBrandFonts({ ...k, fonts });
        }
      })
      .catch(() => {
        // no kit storage: nothing to restore
      });
    return () => {
      cancelled = true;
    };
  }, [project.customFonts]);

  const handleApplyBrandKit = useCallback(
    async (kit: BrandKit) => {
      const failed = await registerBrandFonts(kit);
      commitProject((prev) => applyBrandKit(prev, kit), true);
      showToast(
        failed.length
          ? lang === 'tr'
            ? `"${kit.name}" uygulandı, ama şu fontlar yüklenemedi: ${failed.join(', ')}.`
            : `Applied "${kit.name}", but these fonts failed to load: ${failed.join(', ')}.`
          : lang === 'tr'
            ? `"${kit.name}" marka kiti uygulandı (Ctrl+Z ile geri alınabilir).`
            : `Applied brand kit "${kit.name}" (Ctrl+Z to undo).`
      );
    },
    [commitProject, lang, showToast]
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
        rememberFontData(fontName, arrayBufferToDataUrl(buf, fontMimeFor(file.name)));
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

  // Cancel in-flight video export
  const handleCancelExport = useCallback(() => {
    exportAbortRef.current?.abort();
  }, []);

  // Real Video Export: WebCodecs H.264/AAC MP4 (with optional streaming-to-disk & AbortSignal) OR WebM fallback
  const handleExportVideo = useCallback(
    async (
      format: ExportFormat,
      resolution: ExportResolution,
      useInOut: boolean,
      audioVersion: ExportAudioVersion = 'timeline',
      /** Started by an agent: nobody clicked, so the browser would refuse a save dialog. */
      unattended = false
    ): Promise<{ filename: string; sizeBytes?: number; durationSec: number; format: ExportFormat } | { error: string }> => {
      setIsPlaying(false);
      setExportError(null);
      setExportSuccess(null);
      setExportTelemetry(null);
      setIsRendering(true);
      setRenderProgress(0.02);
      setRenderStage(lang === 'tr' ? 'Dışa aktarım başlatılıyor...' : 'Starting export...');

      const controller = new AbortController();
      exportAbortRef.current = controller;

      const { startSec, endSec } = getExportRange(useInOut);
      // Original or dub-only versions change the audio mix, never the picture.
      const exportProject = applyExportAudioVersion(
        {
          ...projectRef.current,
          clips: withOfflineDubsRestored(projectRef.current.clips, (id) => Boolean(assetsMap.get(id)?.file)),
        },
        audioVersion
      );
      const safeName = `${exportProject.name.replace(/\s+/g, '_')}${exportAudioVersionSuffix(audioVersion)}`;
      const filename = `${safeName}_${exportProject.aspectRatio.replace(':', 'x')}_${resolution}.mp4`;
      const exportCustomLutMap = new Map(exportProject.customLuts.map((l) => [l.id, l]));

      const checkAborted = () => {
        if (controller.signal.aborted) {
          throw new DOMException('Export cancelled by user.', 'AbortError');
        }
      };

      try {
        if (format === 'mp4') {
          if (!capabilities.hasWebCodecs) {
            throw new Error(
              lang === 'tr'
                ? 'Bu tarayıcıda WebCodecs MP4 kodlayıcı bulunmuyor. WebM formatını kullanabilirsiniz.'
                : 'WebCodecs MP4 encoder is not available in this browser. Please export as WebM.'
            );
          }

          let writableStream: FileSystemWritableFileStream | null = null;
          const pickerWindow = window as unknown as {
            showSaveFilePicker?: (opts?: {
              suggestedName?: string;
              types?: Array<{ description: string; accept: Record<string, string[]> }>;
            }) => Promise<{ createWritable: () => Promise<FileSystemWritableFileStream> }>;
          };
          // Stream directly to disk on top-level Chromium/Desktop for 4K or long timelines (>45s)
          // Never invoke showSaveFilePicker inside an iframe where it is blocked or stalls.
          if (
            !unattended &&
            window.self === window.top &&
            typeof pickerWindow.showSaveFilePicker === 'function' &&
            (resolution === '4k' || endSec - startSec > 45)
          ) {
            try {
              const handle = await pickerWindow.showSaveFilePicker({
                suggestedName: filename,
                types: [{ description: 'MP4 Video', accept: { 'video/mp4': ['.mp4'] } }],
              });
              writableStream = await handle.createWritable();
            } catch (pickerErr) {
              if ((pickerErr as { name?: string })?.name === 'AbortError') {
                const msg = lang === 'tr' ? 'Dışa aktarım iptal edildi.' : 'Export cancelled.';
                showToast(msg);
                return { error: msg };
              }
              // Fall back to in-memory Blob download when File Picker fails
              writableStream = null;
            }
          }

          const mp4Blob = await exportVideoWithWebCodecsMp4({
            project: exportProject,
            assets: assetsMap,
            mediaElements: mediaElementsRef.current,
            startSec,
            endSec,
            resolution,
            signal: controller.signal,
            writableStream,
            onProgress: (pct, stage, telemetry) => {
              setRenderProgress(pct);
              setRenderStage(stage);
              if (telemetry) setExportTelemetry(telemetry);
            },
          });
          if (mp4Blob) {
            await saveBlobToDisk(mp4Blob, filename, 'video/mp4', !unattended);
          }
          const okMsg =
            lang === 'tr'
              ? `MP4 video (${resolution}) başarıyla kaydedildi.`
              : `MP4 video (${resolution}) exported successfully.`;
          setExportSuccess(okMsg);
          showToast(okMsg);
          return { filename, sizeBytes: mp4Blob?.size, durationSec: endSec - startSec, format };
        }

        // WebM Canvas + Web Audio MediaRecorder export
        if (typeof MediaRecorder === 'undefined') {
          throw new Error(
            lang === 'tr'
              ? 'Bu tarayıcı video kodlamayı desteklemiyor. FFmpeg komutunu kullanabilirsiniz.'
              : 'Video encoding not available in this browser.'
          );
        }

        const dims = getExportPixelDimensions(
          exportProject.aspectRatio,
          resolution,
          exportProject.cropFrame
        );
        const exportCanvas = document.createElement('canvas');
        exportCanvas.width = dims.width;
        exportCanvas.height = dims.height;
        const eCtx = exportCanvas.getContext('2d');
        if (!eCtx) {
          throw new Error(
            lang === 'tr' ? 'Canvas 2D bağlamı oluşturulamadı.' : 'Canvas 2D context unavailable.'
          );
        }

        await ensureFontsReady(collectProjectFontFamilies(exportProject));
        checkAborted();

        setRenderStage(lang === 'tr' ? 'Ses ve bip kanalları hazırlanıyor...' : 'Mixing audio & bleeps...');
        const { left, right, sampleRate } = await mixTimelineAudioToStereoPcm({
          startSec,
          endSec,
          sampleRate: 48000,
          tracks: exportProject.tracks,
          clips: exportProject.clips,
          assets: assetsMap,
          captions: exportProject.captions,
          captionStyle: exportProject.captionStyle,
          targetLufs: exportProject.targetLufs,
          dubTrack: exportProject.dubTrack,
        });
        checkAborted();

        const Ctx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        const actx = new Ctx({ sampleRate });
        const audioBuf = actx.createBuffer(2, Math.max(1, left.length), sampleRate);
        if (left.length > 0) {
          audioBuf.copyToChannel(new Float32Array(left), 0);
          audioBuf.copyToChannel(new Float32Array(right), 1);
        }
        const srcNode = actx.createBufferSource();
        srcNode.buffer = audioBuf;
        const destNode = actx.createMediaStreamDestination();
        srcNode.connect(destNode);

        // Snapshot and mute all <video> elements so they decode smoothly without
        // competing with the mixed Web Audio track, then restore them in finally.
        const savedVideoStates = new Map<
          HTMLVideoElement,
          { muted: boolean; playbackRate: number; currentTime: number }
        >();
        for (const el of mediaElementsRef.current.values()) {
          if (el instanceof HTMLVideoElement && !savedVideoStates.has(el)) {
            savedVideoStates.set(el, {
              muted: el.muted,
              playbackRate: el.playbackRate,
              currentTime: el.currentTime,
            });
            el.pause();
            el.muted = true;
          }
        }

        const exportSeamFrames = new SeamFrameCache(Math.max(dims.width, dims.height), 12);
        let videoStream: MediaStream | null = null;
        let recorder: MediaRecorder | null = null;
        let srcStarted = false;

        try {
          setRenderStage(lang === 'tr' ? 'İlk kare hazırlanıyor...' : 'Preparing initial frame...');
          const initialClips = videoClipsByAssetAt(exportProject.clips, startSec);
          const lastClipByAsset = new Map<string, string>();
          for (const [assetId, clip] of initialClips) {
            lastClipByAsset.set(assetId, clip.id);
            const vid = mediaElementsRef.current.get(assetId);
            if (vid instanceof HTMLVideoElement) {
              const targetSrc = clipSourceTime(clip, startSec);
              await seekVideoAndWait(vid, targetSrc);
            }
          }
          await exportSeamFrames.prepare(
            exportProject.clips,
            assetsMap,
            startSec,
            Math.min(endSec, startSec + SEAM_FRAME_LOOKAHEAD_SEC)
          );
          checkAborted();

          // Paint frame 0 before starting MediaRecorder so the opening frame is crisp
          renderStudioFrame({
            seamFrames: exportSeamFrames,
            ctx: eCtx,
            width: dims.width,
            height: dims.height,
            currentTime: startSec,
            tracks: exportProject.tracks,
            clips: exportProject.clips,
            assets: assetsMap,
            mediaElements: mediaElementsRef.current,
            captions: exportProject.captions,
            translatedCaptions: exportProject.translatedCaptions,
            speakers: exportProject.speakers,
            captionStyle: exportProject.captionStyle,
            aspectRatio: exportProject.aspectRatio,
            cropFrame: exportProject.cropFrame,
            customLuts: exportCustomLutMap,
            matchScorebug: exportProject.matchScorebug,
            logoOverlay: exportProject.logoOverlay,
            showFaceTrackingOverlay: false,
            showSafeMargins: false,
            splitCompare: false,
            splitCompareX: 0.5,
          });

          if (actx.state === 'suspended') {
            await actx.resume();
          }

          videoStream = exportCanvas.captureStream(exportProject.fps);
          const combinedStream = new MediaStream([
            ...videoStream.getVideoTracks(),
            ...destNode.stream.getAudioTracks(),
          ]);

          const mimeType = selectSupportedWebmMimeType();
          recorder = new MediaRecorder(combinedStream, {
            mimeType,
            videoBitsPerSecond:
              resolution === '4k' ? 14_000_000 : resolution === '1080p' ? 8_000_000 : 4_500_000,
          });

          const chunks: BlobPart[] = [];
          recorder.ondataavailable = (ev) => {
            if (ev.data.size > 0) chunks.push(ev.data);
          };

          const donePromise = new Promise<Blob>((resolve, reject) => {
            if (!recorder) {
              reject(new Error('MediaRecorder unavailable'));
              return;
            }
            recorder.onstop = () => resolve(new Blob(chunks, { type: mimeType }));
            recorder.onerror = (ev) => {
              const recErr = (ev as Event & { error?: Error }).error;
              reject(
                recErr instanceof Error
                  ? recErr
                  : new Error(lang === 'tr' ? 'WebM kayıt hatası oluştu.' : 'WebM recording failed.')
              );
            };
          });

          // Kick off active forward <video> elements muted right as recording starts
          for (const [assetId, clip] of initialClips) {
            const vid = mediaElementsRef.current.get(assetId);
            if (vid instanceof HTMLVideoElement && clip.frozenAt == null && !clip.reversed) {
              vid.playbackRate = Math.max(0.25, Math.min(4, clip.speed || 1));
              vid.play().catch(() => {
                // Retry inside rAF loop if browser defers start
              });
            }
          }

          recorder.start(100);
          const audioStartClock = actx.currentTime;
          srcNode.start();
          srcStarted = true;
          setRenderStage(lang === 'tr' ? 'WebM kareleri işleniyor...' : 'Encoding WebM frames...');

          const dur = Math.max(0.5, endSec - startSec);
          const webmTotalFrames = Math.max(1, Math.ceil(dur * exportProject.fps));
          const startWall = performance.now();
          let lastTelemetryEmitMs = 0;
          let abortedDuringLoop = false;

          await new Promise<void>((resolve) => {
            const step = () => {
              if (controller.signal.aborted) {
                abortedDuringLoop = true;
                resolve();
                return;
              }

              const wallElapsed = (performance.now() - startWall) / 1000;
              const audioElapsed = actx.currentTime - audioStartClock;
              const elapsed =
                actx.state === 'running' && audioElapsed > 0 ? audioElapsed : wallElapsed;
              const tPos = Math.min(endSec, startSec + elapsed);

              const activeClips = videoClipsByAssetAt(exportProject.clips, tPos);
              for (const [assetId, clip] of activeClips) {
                const vid = mediaElementsRef.current.get(assetId);
                if (!(vid instanceof HTMLVideoElement)) continue;

                const prevClipId = lastClipByAsset.get(assetId);
                const clipChanged = prevClipId !== clip.id;
                lastClipByAsset.set(assetId, clip.id);

                const targetSrc = clipSourceTime(clip, tPos);
                const maxSrc =
                  Number.isFinite(vid.duration) && vid.duration > 0 ? vid.duration : targetSrc;
                const clampedTarget = Math.max(0, Math.min(maxSrc, targetSrc));

                const action = computeWebmVideoSyncAction({
                  currentSrc: vid.currentTime,
                  targetSrc: clampedTarget,
                  speed: clip.speed,
                  frozen: clip.frozenAt != null,
                  reversed: Boolean(clip.reversed),
                  clipChanged,
                  paused: vid.paused,
                  seeking: vid.seeking,
                });

                if (action.mode === 'pause') {
                  if (!vid.paused) vid.pause();
                  if (action.shouldSeek) vid.currentTime = clampedTarget;
                } else {
                  if (action.shouldSeek) {
                    vid.currentTime = clampedTarget;
                  }
                  if (Math.abs(vid.playbackRate - action.playbackRate) > 0.02) {
                    vid.playbackRate = action.playbackRate;
                  }
                  if (vid.paused) {
                    vid.play().catch(() => {
                      // Browser may defer while seeking; next tick retries
                    });
                  }
                }
              }

              // Pause video elements whose assets are not visible at tPos
              for (const [assetId, el] of mediaElementsRef.current.entries()) {
                if (el instanceof HTMLVideoElement && !activeClips.has(assetId)) {
                  if (!el.paused) el.pause();
                  lastClipByAsset.delete(assetId);
                }
              }

              // Recording runs in real time, so the next transitions are read ahead.
              void exportSeamFrames.prepare(
                exportProject.clips,
                assetsMap,
                tPos,
                tPos + SEAM_FRAME_LOOKAHEAD_SEC
              );
              renderStudioFrame({
                seamFrames: exportSeamFrames,
                ctx: eCtx,
                width: dims.width,
                height: dims.height,
                currentTime: tPos,
                tracks: exportProject.tracks,
                clips: exportProject.clips,
                assets: assetsMap,
                mediaElements: mediaElementsRef.current,
                captions: exportProject.captions,
                translatedCaptions: exportProject.translatedCaptions,
                speakers: exportProject.speakers,
                captionStyle: exportProject.captionStyle,
                aspectRatio: exportProject.aspectRatio,
                cropFrame: exportProject.cropFrame,
                customLuts: exportCustomLutMap,
                matchScorebug: exportProject.matchScorebug,
                logoOverlay: exportProject.logoOverlay,
                showFaceTrackingOverlay: false,
                showSafeMargins: false,
                splitCompare: false,
                splitCompareX: 0.5,
              });
              setRenderProgress(Math.min(0.98, elapsed / dur));
              const nowMs = performance.now();
              if (nowMs - lastTelemetryEmitMs >= 150 || elapsed >= dur) {
                lastTelemetryEmitMs = nowMs;
                const estDone = Math.min(
                  webmTotalFrames,
                  Math.max(1, Math.round(elapsed * exportProject.fps))
                );
                const wallSec = Math.max(0.05, (nowMs - startWall) / 1000);
                const curFps = estDone / wallSec;
                const etaSec = curFps > 0.01 ? Math.max(0, webmTotalFrames - estDone) / curFps : null;
                setExportTelemetry({
                  engine: 'legacy_video_seek',
                  decoderMode: 'unknown',
                  encoderMode: 'unknown',
                  currentFrame: estDone,
                  totalFrames: webmTotalFrames,
                  fps: curFps,
                  etaSec,
                  fallbackReason:
                    lang === 'tr' ? 'WebM tarayıcı gerçek zamanlı kayıt modu' : 'WebM real-time browser recorder',
                });
              }

              if (elapsed >= dur) {
                resolve();
                return;
              }
              requestAnimationFrame(step);
            };
            requestAnimationFrame(step);
          });

          if (recorder.state !== 'inactive') {
            recorder.stop();
          }
          if (srcStarted) {
            try {
              srcNode.stop();
            } catch {
              // ignore already stopped
            }
            srcStarted = false;
          }

          if (abortedDuringLoop) {
            await donePromise.catch(() => null);
            throw new DOMException('Export cancelled by user.', 'AbortError');
          }

          const webmBlob = await donePromise;
          setRenderProgress(1);
          const webmName = `${safeName}_${exportProject.aspectRatio.replace(':', 'x')}_${resolution}.webm`;
          await saveBlobToDisk(webmBlob, webmName, 'video/webm', !unattended);
          const okMsg =
            lang === 'tr'
              ? `WebM video (${resolution}) başarıyla kaydedildi.`
              : `WebM video (${resolution}) exported successfully.`;
          setExportSuccess(okMsg);
          showToast(okMsg);
          return { filename: webmName, sizeBytes: webmBlob.size, durationSec: endSec - startSec, format };
        } finally {
          if (recorder && recorder.state !== 'inactive') {
            try {
              recorder.stop();
            } catch {
              // ignore cleanup error
            }
          }
          if (srcStarted) {
            try {
              srcNode.stop();
            } catch {
              // ignore cleanup error
            }
          }
          if (videoStream) {
            for (const track of videoStream.getTracks()) track.stop();
          }
          for (const track of destNode.stream.getTracks()) track.stop();
          if (actx.state !== 'closed') {
            await actx.close().catch(() => {});
          }
          exportSeamFrames.dispose();
          for (const [vid, saved] of savedVideoStates.entries()) {
            vid.pause();
            vid.muted = saved.muted;
            vid.playbackRate = saved.playbackRate;
            try {
              if (Math.abs(vid.currentTime - saved.currentTime) > 0.05) {
                vid.currentTime = saved.currentTime;
              }
            } catch {
              // ignore seek restore errors
            }
          }
        }
      } catch (err: unknown) {
        if ((err as { name?: string })?.name === 'AbortError') {
          const cancelled = lang === 'tr' ? 'Dışa aktarım iptal edildi.' : 'Video export cancelled.';
          showToast(cancelled);
          return { error: cancelled };
        } else {
          const errMsg =
            err instanceof Error
              ? err.message
              : lang === 'tr'
                ? 'Dışa aktarım sırasında hata oluştu.'
                : 'Video export failed.';
          setExportError(errMsg);
          showToast(errMsg);
          return { error: errMsg };
        }
      } finally {
        exportAbortRef.current = null;
        setIsRendering(false);
        setRenderProgress(0);
        setRenderStage('');
        setExportTelemetry(null);
      }
    },
    [
      assetsMap,
      capabilities.hasWebCodecs,
      getExportRange,
      lang,
      showToast,
    ]
  );

  // Audio-Only Stereo WAV Export (includes LUFS leveling + Harfiyen Bleeps)
  const handleExportAudioWav = useCallback(
    async (useInOut: boolean, audioVersion: ExportAudioVersion = 'timeline') => {
      setIsRendering(true);
      setRenderProgress(0.35);
      setRenderStage(lang === 'tr' ? 'Stereo WAV miksleniyor...' : 'Mixing stereo WAV...');
      try {
        const { startSec, endSec } = getExportRange(useInOut);
        const exportProject = applyExportAudioVersion(
          {
            ...projectRef.current,
            clips: withOfflineDubsRestored(projectRef.current.clips, (id) => Boolean(assetsMap.get(id)?.file)),
          },
          audioVersion
        );
        const { left, right, sampleRate } = await mixTimelineAudioToStereoPcm({
          startSec,
          endSec,
          sampleRate: 48000,
          tracks: exportProject.tracks,
          clips: exportProject.clips,
          assets: assetsMap,
          captions: project.captions,
          captionStyle: project.captionStyle,
          targetLufs: project.targetLufs,
          dubTrack: exportProject.dubTrack,
        });
        setRenderProgress(0.85);
        const wavBlob = encodeStereoPcmToWavBlob(left, right, sampleRate);
        await saveBlobToDisk(
          wavBlob,
          `${project.name.replace(/\s+/g, '_')}${exportAudioVersionSuffix(audioVersion)}_audio.wav`,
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

  // Full-Resolution PNG Frame Grab Core at Playhead
  const handleExportFramePngCore = useCallback(async () => {
    const dims = getExportPixelDimensions(project.aspectRatio, '1080p', project.cropFrame);
    const off = document.createElement('canvas');
    off.width = dims.width;
    off.height = dims.height;
    const ctx = off.getContext('2d');
    if (!ctx) return null;
    await seamFrames.prepare(project.clips, assetsMap, currentTimeRef.current, currentTimeRef.current);
    renderStudioFrame({
      seamFrames,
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
      aspectRatio: project.aspectRatio,
      cropFrame: project.cropFrame,
      customLuts: customLutsMap,
      matchScorebug: project.matchScorebug,
      logoOverlay: project.logoOverlay,
      showFaceTrackingOverlay: false,
      showSafeMargins: false,
    });
    const blob = await new Promise<Blob | null>((resolve) => off.toBlob(resolve, 'image/png'));
    if (!blob) return null;

    const capturedAt = Number(currentTimeRef.current.toFixed(2));
    const tcLabel = formatTimecode(capturedAt, project.fps).replace(/:/g, '-');
    const frameFileName = `${project.name.replace(/\s+/g, '_')}_kare_${tcLabel}.png`;
    const frameUrl = URL.createObjectURL(blob);
    const frameFile = new File([blob], frameFileName, { type: 'image/png' });
    const frameAssetId = `asset_frame_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const frameImg = new Image();
    frameImg.src = frameUrl;
    await new Promise<void>((resolve) => {
      frameImg.onload = () => resolve();
      frameImg.onerror = () => resolve();
    });
    mediaElementsRef.current.set(frameAssetId, frameImg);
    const frameAsset: MediaAsset = {
      id: frameAssetId,
      name: frameFileName,
      type: 'image',
      origin: 'generated',
      capturedKind: 'frame_capture',
      capturedAtSec: capturedAt,
      url: frameUrl,
      duration: 5,
      width: dims.width,
      height: dims.height,
      sizeBytes: blob.size,
      waveform: [],
      thumbnailUrl: frameUrl,
      file: frameFile,
    };
    setAssets((prev) => [frameAsset, ...prev]);
    return { blob, frameFileName, capturedAt };
  }, [
    assetsMap,
    customLutsMap,
    project.aspectRatio,
    project.captions,
    project.captionStyle,
    project.clips,
    project.cropFrame,
    project.fps,
    project.logoOverlay,
    project.matchScorebug,
    project.name,
    project.speakers,
    project.tracks,
    project.translatedCaptions,
  ]);

  const handleCaptureFrameToLibrary = useCallback(async () => {
    const captured = await handleExportFramePngCore();
    if (!captured) return;
    setLeftRailTab('media');
    setLeftDrawerOpen(true);
    showToast(
      lang === 'tr'
        ? `Kare yakalandı (${formatTimecode(captured.capturedAt, project.fps)}) · Görüntü Kütüphanesine eklendi.`
        : `Frame captured (${formatTimecode(captured.capturedAt, project.fps)}) · Added to Image Library.`
    );
  }, [handleExportFramePngCore, lang, project.fps, showToast]);

  const handleExportFramePng = useCallback(async () => {
    const captured = await handleExportFramePngCore();
    if (!captured) return;
    await saveBlobToDisk(captured.blob, captured.frameFileName, 'image/png');
    showToast(
      lang === 'tr'
        ? 'Kare PNG olarak indirildi ve Görüntü Kütüphanesine eklendi.'
        : 'Frame exported as PNG and added to Image Library.'
    );
  }, [handleExportFramePngCore, lang, showToast]);

  const handleDownloadAsset = useCallback(
    async (asset: MediaAsset) => {
      try {
        const blob: Blob = asset.file
          ? asset.file
          : await fetch(asset.url).then((r) => r.blob());
        await saveBlobToDisk(blob, asset.name, blob.type || 'application/octet-stream');
        showToast(
          lang === 'tr' ? `${asset.name} indirildi.` : `Downloaded ${asset.name}.`
        );
      } catch {
        showToast(
          lang === 'tr' ? 'Dosya indirilemedi.' : 'Failed to download file.'
        );
      }
    },
    [lang, showToast]
  );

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
      const mod = e.metaKey || e.ctrlKey;
      const lower = e.key.toLowerCase();

      // Cmd/Ctrl+K opens the Command Palette globally (even when typing)
      if (mod && lower === 'k') {
        e.preventDefault();
        setCommandPaletteOpen((v) => !v);
        return;
      }

      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')
      ) {
        return;
      }

      // Built-in Undo / Redo & J/K/L Shuttle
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
      let matched = (Object.keys(map) as ShortcutAction[]).find(
        (action) => map[action]?.toLowerCase() === combo
      );
      // Treat Backspace as an alias when deleteClip is bound to Delete and Backspace isn't rebound elsewhere
      if (!matched && combo === 'backspace' && map.deleteClip?.toLowerCase() === 'delete') {
        matched = 'deleteClip';
      }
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
        case 'deleteClip':
          handleDeleteSelectedClip(false);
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


  // Live, compact timeline snapshot sent with every chat-edit turn
  // Keep the on-device meaning index in step with the transcript and scene analyses
  // (the client debounces and does the embedding in a background worker).
  useEffect(() => {
    getSemanticIndex().sync(buildTranscriptLines(project), sceneAnalyses);
  }, [project.captions, project.speakers, sceneAnalyses]);

  // Live data the chat agent's read tools work on
  const agentContextRef = useRef<() => AgentContext>(() => {
    throw new Error('Studio is not ready.');
  });
  const getChatAgentContext = useCallback(
    (): AgentContext => ({
      project: projectRef.current,
      assets,
      scenes: sceneAnalyses,
      viralCandidates: viralCandidatesRef.current,
      selectedClipId,
      playhead: currentTimeRef.current,
    }),
    [assets, sceneAnalyses, selectedClipId]
  );

  agentContextRef.current = getChatAgentContext;

  // Finished frames for an agent that wants to see the picture (MCP view_frames).
  const renderFramesForAgent = async (rawTimes: unknown): Promise<Record<string, unknown>> => {
    const live = projectRef.current;
    const end = live.clips.reduce((m, c) => Math.max(m, c.startTime + c.duration), 0);
    const times = (Array.isArray(rawTimes) ? rawTimes : [])
      .filter((t): t is number => typeof t === 'number' && Number.isFinite(t))
      .slice(0, 4);
    if (times.length === 0) return { error: 'times must list 1-4 positions in seconds.' };
    if (end <= 0) return { error: 'The timeline is empty.' };
    const outside = times.filter((t) => t < 0 || t > end);
    if (outside.length) return { error: `Outside the timeline (0-${end.toFixed(2)}s): ${outside.join(', ')}.` };

    setIsPlaying(false);
    await new Promise((resolve) => setTimeout(resolve, 60));
    await ensureFontsReady(collectProjectFontFamilies(live));
    // Draw at the default export size and shrink after, so the frame matches the finished video.
    const full = getExportPixelDimensions(live.aspectRatio, '1080p', live.cropFrame);
    const shrink = Math.min(1, 960 / Math.max(full.width, full.height));
    const stage = document.createElement('canvas');
    stage.width = full.width;
    stage.height = full.height;
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(full.width * shrink);
    canvas.height = Math.round(full.height * shrink);
    const ctx = stage.getContext('2d');
    const out = canvas.getContext('2d');
    if (!ctx || !out) return { error: 'Canvas 2D context unavailable.' };

    const frames: Array<{ timeSec: number; jpegBase64: string }> = [];
    const notReady: number[] = [];
    try {
      for (const raw of times) {
        // The very end of the last clip has no picture.
        const t = Math.min(raw, Math.max(0, end - 0.04));
        for (const [assetId, clip] of videoClipsByAssetAt(live.clips, t)) {
          const vid = mediaElementsRef.current.get(assetId);
          if (!(vid instanceof HTMLVideoElement)) continue;
          if (!(await seekVideoAndWait(vid, clipSourceTime(clip, t)))) notReady.push(raw);
        }
        await seamFrames.prepare(live.clips, assetsMap, t, t);
        renderStudioFrame({
          seamFrames,
          ctx,
          width: stage.width,
          height: stage.height,
          currentTime: t,
          tracks: live.tracks,
          clips: live.clips,
          assets: assetsMap,
          mediaElements: mediaElementsRef.current,
          captions: live.captions,
          translatedCaptions: live.translatedCaptions,
          speakers: live.speakers,
          captionStyle: live.captionStyle,
          aspectRatio: live.aspectRatio,
          cropFrame: live.cropFrame,
          customLuts: customLutsMap,
          matchScorebug: live.matchScorebug,
          logoOverlay: live.logoOverlay,
          showFaceTrackingOverlay: false,
          showSafeMargins: false,
        });
        out.drawImage(stage, 0, 0, canvas.width, canvas.height);
        frames.push({ timeSec: raw, jpegBase64: canvas.toDataURL('image/jpeg', 0.8).split(',')[1] });
      }
    } finally {
      // The preview shares these video elements: put them back at the playhead.
      handleSeek(currentTimeRef.current);
    }
    return {
      times,
      width: canvas.width,
      height: canvas.height,
      frames,
      ...(notReady.length
        ? { note: `The video had not finished loading at ${notReady.join(', ')}s; those frames may show an older picture.` }
        : {}),
    };
  };

  const exportForAgent = async (args: Record<string, unknown>): Promise<Record<string, unknown>> => {
    if (projectRef.current.clips.length === 0) return { error: 'The timeline is empty.' };
    if (exportAbortRef.current) return { error: 'Another export is already running.' };
    const format: ExportFormat =
      args.format === 'webm' || args.format === 'mp4' ? args.format : capabilities.hasWebCodecs ? 'mp4' : 'webm';
    if (format === 'webm' && document.hidden) {
      return { error: 'WebM is recorded in real time and stops in a background tab. Ask the user to bring the studio tab to the front.' };
    }
    const resolution: ExportResolution =
      args.resolution === '720p' || args.resolution === '4k' ? args.resolution : '1080p';
    // The dialog shows progress and lets the user cancel.
    setExportOpen(true);
    return { ...(await handleExportVideo(format, resolution, args.useInOut === true, 'timeline', true)) };
  };

  executeMcpItemRef.current = async (item) => {
    let result: Record<string, unknown>;
    try {
      if (item.tool === 'view_frames') result = await renderFramesForAgent(item.args?.times);
      else if (item.tool === 'export_video') result = await exportForAgent(item.args ?? {});
      else
        result = await runAgentTool(
          // Plain REST commands carry one action.
          item.tool ? { name: item.tool, args: item.args } : { name: 'edit_timeline', args: { actions: [item.action] } },
          { getContext: () => agentContextRef.current(), applyActions: applyMagicActions, lang }
        );
    } catch (err) {
      result = { error: err instanceof Error ? err.message : String(err) };
    }
    const status = agentToolStatus(result);
    const { appliedActions, ...report } = result;
    const problem = report.error ?? (report.errors as string[] | undefined)?.[0];
    const summary = typeof report.summary === 'string' ? report.summary : '';
    if (Array.isArray(appliedActions) && (status === 'applied' || status === 'partial')) {
      showToast(
        summary ||
          (lang === 'tr'
            ? `MCP Ajanı ${appliedActions.length} zaman çizelgesi komutu uyguladı.`
            : `MCP Agent applied ${appliedActions.length} timeline action(s).`)
      );
    }
    if (!item.id) return;
    const body = JSON.stringify({ ids: [item.id], status, detail: problem ?? summary, result: report });
    // The agent waits for this answer, so one dropped request must not lose it.
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const res = await fetch('/api/mcp/timeline/ack', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body,
        });
        if (res.ok) return;
      } catch {
        // offline for a moment: try again
      }
      await new Promise((resolve) => setTimeout(resolve, 800 * (attempt + 1)));
    }
  };

  // Workspace Presets: switch panel layout in 1 click without losing project state
  const applyWorkspacePreset = useCallback(
    (preset: 'edit' | 'captions' | 'framing' | 'ai') => {
      setActiveWorkspace(preset);
      if (preset === 'edit') {
        setLeftRailTab('media');
        setLeftDrawerOpen(true);
        setRightDrawerOpen(false);
        setCropOverlayOpen(false);
      } else if (preset === 'captions') {
        setLeftRailTab('captions');
        setLeftDrawerOpen(true);
        setInspectorTab('text');
        setRightDrawerOpen(true);
        setCropOverlayOpen(false);
      } else if (preset === 'framing') {
        setLeftRailTab('effects');
        setLeftDrawerOpen(false);
        setInspectorTab('appearance');
        setRightDrawerOpen(true);
        setCropOverlayOpen(true);
      } else if (preset === 'ai') {
        setLeftRailTab('chat');
        setLeftDrawerOpen(true);
        setRightDrawerOpen(false);
        setCropOverlayOpen(false);
      }
    },
    []
  );

  // Command Palette actions (Cmd/Ctrl+K)
  const paletteCommands = useMemo<PaletteCommand[]>(() => {
    const tr = lang === 'tr';
    return [
      {
        id: 'split_playhead',
        title: tr ? 'Oynatma Kafasında Kes (Split)' : 'Split Clip at Playhead',
        subtitle: tr ? 'Aktif klibi mevcut zaman noktasından böl' : 'Cut clip at current time',
        category: 'editing',
        shortcut: 'C',
        keywords: ['split', 'kes', 'böl', 'jilet', 'blade'],
        onSelect: () => handleSplitAtPlayhead(),
      },
      {
        id: 'close_gaps',
        title: tr ? 'Boşlukları Kapat (Ripple Close Gaps)' : 'Close Timeline Gaps',
        subtitle: tr ? 'Klipler arasındaki tüm boşlukları sıkıştır' : 'Tighten gaps between clips',
        category: 'editing',
        keywords: ['gap', 'boşluk', 'ripple', 'kapat'],
        onSelect: () => handleCloseGaps(),
      },
      {
        id: 'jump_cut_silences',
        title: tr ? 'Sessizlikleri Otomatik Kes (Jump Cut)' : 'Jump Cut Silences',
        subtitle: tr ? 'Konuşma boşluklarını tek tıkla temizle' : 'Automatically cut silent pauses',
        category: 'editing',
        keywords: ['silence', 'sessizlik', 'jump', 'nefes'],
        onSelect: () => handleJumpCutSilences(),
      },
      {
        id: 'cut_to_beat',
        title: tr ? 'Ritme Göre Kes (Cut to Beat)' : 'Cut to Beat',
        subtitle: tr ? 'Müzik vuruşlarını algılayıp kesim noktası oluştur' : 'Detect beats and align cuts',
        category: 'editing',
        keywords: ['beat', 'ritim', 'müzik', 'tempo'],
        onSelect: () => void handleCutToBeat(),
      },
      {
        id: 'auto_balance_audio',
        title: tr ? 'Sesleri Otomatik Dengele (LUFS)' : 'Auto-Balance Audio (LUFS)',
        subtitle: tr ? 'Tüm ses kanallarını hedef LUFS seviyesine normalize et' : 'Normalize tracks to target LUFS',
        category: 'editing',
        keywords: ['audio', 'ses', 'lufs', 'dengele', 'normalize'],
        onSelect: () => void handleAutoBalanceAudio(),
      },
      {
        id: 'generate_chapters_from_scenes',
        title: tr ? 'Sahne Analizinden Bölüm İşaretçileri Oluştur' : 'Generate Chapter Markers from Scenes',
        subtitle: tr
          ? 'Sahne tespit analizlerine göre zaman çizelgesine bölüm işaretçileri ekle'
          : 'Create timeline chapter markers from scene detection analyses',
        category: 'editing',
        keywords: ['chapter', 'bölüm', 'marker', 'işaretçi', 'scene', 'sahne'],
        onSelect: () => void handleGenerateChaptersFromScenes(),
      },
      {
        id: 'cross_dissolve_all_v1',
        title: tr ? 'Tüm V1 Video Kliplerine Çapraz Erime Uygula' : 'Apply Cross Dissolve to All V1 Video Clips',
        subtitle: tr
          ? 'V1 kanalındaki tüm video kliplere yumuşak çapraz erime geçişi ekle'
          : 'Add a smooth cross dissolve transition to every video clip on track V1',
        category: 'editing',
        keywords: ['cross', 'dissolve', 'çapraz', 'erime', 'transition', 'geçiş', 'v1'],
        onSelect: () => handleApplyCrossDissolveAllV1(),
      },
      {
        id: 'undo',
        title: tr ? 'Geri Al (Undo)' : 'Undo',
        category: 'editing',
        shortcut: '⌘Z',
        disabled: historyPast.length === 0,
        keywords: ['undo', 'geri'],
        onSelect: () => handleUndo(),
      },
      {
        id: 'redo',
        title: tr ? 'Yinele (Redo)' : 'Redo',
        category: 'editing',
        shortcut: '⌘⇧Z',
        disabled: historyFuture.length === 0,
        keywords: ['redo', 'ileri', 'yinele'],
        onSelect: () => handleRedo(),
      },
      {
        id: 'ai_transcribe_local',
        title: tr ? 'Yerel Model ile Transkript Oluştur' : 'Transcribe Locally (On-Device)',
        subtitle: tr ? 'Konuşmaları kelime bazlı zaman kodlarıyla yazıya dök' : 'Generate word-level captions locally',
        category: 'ai',
        keywords: ['transkript', 'altyazı', 'whisper', 'konuşma', 'seda'],
        onSelect: () => void handleRunLocalModelTranscribe(),
      },
      {
        id: 'ai_chat',
        title: tr ? 'AI Kurgu Sohbetini Aç' : 'Open AI Edit Chat',
        category: 'ai',
        keywords: ['ai', 'sohbet', 'chat', 'komut', 'sihirli'],
        onSelect: () => applyWorkspacePreset('ai'),
      },
      {
        id: 'trailer_studio',
        title: tr ? 'Yönetmen & Fragman Stüdyosu' : 'Director & Trailer Studio',
        category: 'ai',
        keywords: ['trailer', 'fragman', 'viral', 'yönetmen', 'shorts'],
        onSelect: () => setTrailerOpen(true),
      },
      {
        id: 'ratio_9_16',
        title: tr ? 'Tuval Oranı: 9:16 Dikey (Shorts / Reels)' : 'Canvas Ratio: 9:16 Vertical',
        category: 'workspace',
        keywords: ['9:16', 'dikey', 'vertical', 'shorts', 'reels', 'tiktok'],
        onSelect: () => commitProject((prev) => ({ ...prev, aspectRatio: '9:16' })),
      },
      {
        id: 'ratio_16_9',
        title: tr ? 'Tuval Oranı: 16:9 Yatay (YouTube)' : 'Canvas Ratio: 16:9 Landscape',
        category: 'workspace',
        keywords: ['16:9', 'yatay', 'youtube', 'landscape'],
        onSelect: () => commitProject((prev) => ({ ...prev, aspectRatio: '16:9' })),
      },
      {
        id: 'ws_edit',
        title: tr ? 'Çalışma Alanı: Kurgu (Medya + Zaman Çizelgesi)' : 'Workspace: Edit',
        category: 'workspace',
        keywords: ['workspace', 'çalışma', 'kurgu', 'edit'],
        onSelect: () => applyWorkspacePreset('edit'),
      },
      {
        id: 'ws_captions',
        title: tr ? 'Çalışma Alanı: Altyazı & Ses' : 'Workspace: Captions & Audio',
        category: 'workspace',
        keywords: ['workspace', 'altyazı', 'captions', 'dublaj'],
        onSelect: () => applyWorkspacePreset('captions'),
      },
      {
        id: 'ws_framing',
        title: tr ? 'Çalışma Alanı: Kadraj & Renk' : 'Workspace: Framing & Color',
        category: 'workspace',
        keywords: ['workspace', 'kadraj', 'yüz', 'renk', 'lut', 'crop'],
        onSelect: () => applyWorkspacePreset('framing'),
      },
      {
        id: 'toggle_split_compare',
        title: tr ? 'Öncesi / Sonrası Renk Karşılaştırma' : 'Toggle Before / After Color Compare',
        category: 'workspace',
        keywords: ['compare', 'karşılaştır', 'renk', 'grade'],
        onSelect: () => setSplitCompare((v) => !v),
      },
      {
        id: 'import_media',
        title: tr ? 'Medya Dosyası Ekle (Video / Ses / Görsel)' : 'Import Media Files',
        category: 'project',
        keywords: ['import', 'ekle', 'dosya', 'video', 'yükle'],
        onSelect: () => headerFileInputRef.current?.click(),
      },
      ...(missingMediaAssets.length > 0
        ? [
            {
              id: 'relink_missing',
              title: tr
                ? `Kayıp Medyaları Bağla (${missingMediaAssets.length})`
                : `Relink Missing Media (${missingMediaAssets.length})`,
              category: 'project' as const,
              keywords: ['relink', 'kayıp', 'offline', 'bağla'],
              onSelect: () => relinkInputRef.current?.click(),
            },
          ]
        : []),
      {
        id: 'save_project',
        title: tr ? 'Projeyi Yerel Depolamaya Kaydet' : 'Save Project Locally',
        category: 'project',
        shortcut: '⌘S',
        keywords: ['save', 'kaydet', 'proje'],
        onSelect: () => void handleSaveProjectLocal(),
      },
      {
        id: 'open_export',
        title: tr ? 'Videoyu Dışa Aktar (MP4 / WebM / SRT)' : 'Export Video (MP4 / WebM / SRT)',
        category: 'project',
        keywords: ['export', 'dışa aktar', 'mp4', 'render', 'srt'],
        onSelect: () => setExportOpen(true),
      },
      {
        id: 'open_settings',
        title: tr ? 'Stüdyo Ayarları & Kısayollar' : 'Studio Settings & Shortcuts',
        category: 'project',
        keywords: ['settings', 'ayarlar', 'ollama', 'model', 'kısayol'],
        onSelect: () => setSettingsOpen(true),
      },
    ];
  }, [
    applyWorkspacePreset,
    commitProject,
    handleApplyCrossDissolveAllV1,
    handleAutoBalanceAudio,
    handleCloseGaps,
    handleCutToBeat,
    handleGenerateChaptersFromScenes,
    handleJumpCutSilences,
    handleRedo,
    handleRunLocalModelTranscribe,
    handleSaveProjectLocal,
    handleSplitAtPlayhead,
    handleUndo,
    historyFuture.length,
    historyPast.length,
    lang,
    missingMediaAssets.length,
  ]);

  return (
    <div className="h-screen w-screen bg-cc-canvas text-cc-text flex flex-col overflow-hidden">
      {/* Hidden Global File Inputs */}
      <input
        ref={relinkInputRef}
        type="file"
        multiple
        accept="video/*,audio/*,image/*"
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) {
            void handleRelinkFiles(e.target.files);
            e.target.value = '';
          }
        }}
      />
      <input
        ref={headerFileInputRef}
        type="file"
        multiple
        accept="video/*,audio/*,image/*,.srt,.vtt"
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) {
            void handleImportFiles(e.target.files);
            e.target.value = '';
          }
        }}
      />
      <input
        ref={clipcutImportRef}
        type="file"
        accept=".clipcut,.json"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) {
            void handleImportClipCutFile(f);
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

      {/* CapCut Web-Inspired Clean 3-Zone Studio Header (48px) */}
      <header className="relative h-12 px-3 bg-cc-surface border-b border-cc-border flex items-center justify-between gap-3 shrink-0 select-none z-[45]">
        {/* Zone 1 (Left): CapCut-style Minimal Brand Mark + Project Menu + Editable Title */}
        <div className="flex items-center gap-2 min-w-0 shrink-0">
          <div className="flex items-center gap-2 pr-1 shrink-0">
            <div className="w-7 h-7 rounded-lg bg-cc-cta text-cc-cta-text flex items-center justify-center shadow-xs">
              <Scissors className="w-3.5 h-3.5 stroke-[2.4]" />
            </div>
            <span className="text-[13px] font-bold tracking-tight text-cc-text whitespace-nowrap hidden sm:inline-flex items-center gap-1">
              <span>
                Clip<span className="text-cc-accent-ink">Cut</span>
              </span>
              <span className="text-[10px] font-semibold uppercase tracking-wider text-cc-accent-ink/90">
                AI
              </span>
            </span>
          </div>

          {/* Projeler Dropdown */}
          <div ref={projectsMenuRef} className="relative">
            <button
              type="button"
              onClick={() => setProjectsMenuOpen((v) => !v)}
              className={`flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                projectsMenuOpen
                  ? 'bg-cc-accent-soft text-cc-accent-ink'
                  : 'hover:bg-cc-subtle text-cc-text'
              }`}
            >
              <FolderOpen className="w-3.5 h-3.5 text-cc-accent-ink" />
              <span className="hidden md:inline">{lang === 'tr' ? 'Proje' : 'Project'}</span>
              <ChevronDown className="w-3 h-3 text-cc-muted" />
            </button>

            {projectsMenuOpen && (
              <ProjectsMenu
                commitProject={commitProject}
                handleCloseAndClearProject={handleCloseAndClearProject}
                handleExportClipCutFile={handleExportClipCutFile}
                handleMountFolder={handleMountFolder}
                handleSaveProjectLocal={handleSaveProjectLocal}
                handleUpdateSettings={handleUpdateSettings}
                clipcutImportRef={clipcutImportRef}
                lang={lang}
                projectRef={projectRef}
                savedProjects={savedProjects}
                setLang={setLang}
                setMagicOpen={setMagicOpen}
                setProjectsMenuOpen={setProjectsMenuOpen}
                setSavedProjects={setSavedProjects}
                settings={settings}
                showToast={showToast}
                cloudProjects={cloudProjectsApi.cloudProjects}
                isLoadingCloud={cloudProjectsApi.isLoadingCloud}
                isSyncingCloud={cloudProjectsApi.isSyncingCloud}
                cloudError={cloudProjectsApi.cloudError}
                onRefreshCloudProjects={cloudProjectsApi.refreshCloudProjects}
                onSyncProjectToCloud={async () => {
                  const saved = await cloudProjectsApi.saveProjectToCloud(
                    projectRef.current,
                    totalDuration
                  );
                  if (saved) {
                    showToast(
                      lang === 'tr'
                        ? `Sunucuya senkronize edildi: ${saved.name} (v${saved.version})`
                        : `Synced to server: ${saved.name} (v${saved.version})`
                    );
                  }
                }}
                onLoadCloudProject={async (projectId: string) => {
                  const loaded = await cloudProjectsApi.loadProjectFromCloud(projectId);
                  if (loaded) {
                    const normalized = normalizeLoadedProject(loaded, lang);
                    commitProject(() => normalized);
                    showToast(
                      lang === 'tr'
                        ? `Sunucudan açıldı: ${normalized.name}`
                        : `Opened from server: ${normalized.name}`
                    );
                  }
                }}
                onDeleteCloudProject={async (projectId: string) => {
                  const ok = await cloudProjectsApi.deleteProjectFromCloud(projectId);
                  if (ok) {
                    showToast(
                      lang === 'tr'
                        ? 'Sunucu projesi silindi.'
                        : 'Synced project deleted.'
                    );
                  }
                }}
              />
            )}
          </div>
          {/* Editable Project Title + 1-Click Close */}
          <div className="flex items-center gap-1 pl-1 border-l border-cc-border">
            <input
              type="text"
              value={project.name}
              onChange={(e) =>
                commitProject((prev) => ({ ...prev, name: e.target.value }), false)
              }
              className="bg-transparent text-xs font-medium text-cc-text hover:bg-cc-subtle focus:bg-cc-subtle px-2 py-1 rounded-md border border-transparent focus:border-cc-strong focus:outline-none w-[120px] sm:w-[168px] truncate"
            />
            {hasWorkspaceContent && (
              <button
                type="button"
                onClick={() => handleCloseAndClearProject()}
                title={lang === 'tr' ? 'Projeyi kapat ve temizle' : 'Close & clear project'}
                className="p-1 text-cc-muted hover:text-cc-danger hover:bg-cc-danger-soft rounded-md transition-colors shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Zone 2 (Center): CapCut Quick Tool Switcher + Undo / Redo */}
        <div className="hidden md:flex items-center gap-1.5 shrink-0">
          <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-cc-subtle border border-cc-border">
            <button
              type="button"
              onClick={() => setToolMode('select')}
              title={t(lang, 'toolSelect')}
              className={`p-1.5 rounded-md transition-colors ${
                toolMode === 'select'
                  ? 'bg-cc-surface text-cc-text shadow-xs'
                  : 'text-cc-muted hover:text-cc-text'
              }`}
            >
              <MousePointer2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setToolMode('blade')}
              title={t(lang, 'toolBlade')}
              className={`p-1.5 rounded-md transition-colors ${
                toolMode === 'blade'
                  ? 'bg-cc-surface text-cc-accent-ink shadow-xs'
                  : 'text-cc-muted hover:text-cc-text'
              }`}
            >
              <Scissors className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="h-4 w-px bg-cc-border mx-0.5" />

          <button
            type="button"
            onClick={handleUndo}
            disabled={historyPast.length === 0}
            title={`${t(lang, 'undo')} (Ctrl+Z)`}
            className="p-1.5 rounded-md text-cc-secondary hover:text-cc-text hover:bg-cc-subtle disabled:opacity-35 transition-colors"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={handleRedo}
            disabled={historyFuture.length === 0}
            title={`${t(lang, 'redo')} (Ctrl+Y)`}
            className="p-1.5 rounded-md text-cc-secondary hover:text-cc-text hover:bg-cc-subtle disabled:opacity-35 transition-colors"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>

          <div className="h-4 w-px bg-cc-border mx-0.5 hidden xl:block" />

          {/* Pro Workspace Presets */}
          <div className="hidden xl:flex items-center gap-0.5 p-0.5 rounded-lg bg-cc-subtle border border-cc-border">
            {(
              [
                { id: 'edit', tr: 'Kurgu', en: 'Edit' },
                { id: 'captions', tr: 'Altyazı', en: 'Captions' },
                { id: 'framing', tr: 'Kadraj', en: 'Framing' },
                { id: 'ai', tr: 'AI', en: 'AI' },
              ] as const
            ).map((ws) => (
              <button
                key={ws.id}
                type="button"
                onClick={() => applyWorkspacePreset(ws.id)}
                className={`px-2 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  activeWorkspace === ws.id
                    ? 'bg-cc-surface text-cc-text shadow-xs'
                    : 'text-cc-muted hover:text-cc-text'
                }`}
              >
                {lang === 'tr' ? ws.tr : ws.en}
              </button>
            ))}
          </div>

          {/* Cmd/Ctrl+K Command Palette Trigger */}
          <button
            type="button"
            onClick={() => setCommandPaletteOpen(true)}
            title={lang === 'tr' ? 'Komut Paleti (Ctrl+K / ⌘K)' : 'Command Palette (Ctrl+K / ⌘K)'}
            className="hidden lg:inline-flex items-center gap-1 px-2 py-1 rounded-md border border-cc-border bg-cc-subtle hover:bg-cc-hover text-[11px] font-mono tabular-nums text-cc-muted hover:text-cc-text transition-colors whitespace-nowrap shrink-0"
          >
            <Command className="w-3 h-3" />
            <span>K</span>
          </button>
        </div>

        {/* Zone 3 (Right): AI Provider + ASR + Compute + Export CTA + CapCut Overflow Menu (•••) */}
        <div className="flex items-center gap-1.5 shrink-0">
          <AccountMenu lang={lang} />

          {/* Quick AI Provider & Ollama Vision Model Switcher (Gemini ↔ Ollama) */}
          <div ref={aiMenuRef} className="relative">
            <button
              type="button"
              onClick={() => {
                setAiMenuOpen((v) => {
                  const next = !v;
                  if (next) void refreshOllamaModels(false);
                  return next;
                });
              }}
              title={
                lang === 'tr'
                  ? 'Hızlı AI Sağlayıcı ve Ollama Vision Model Seçici (Gemini ↔ Ollama)'
                  : 'Quick AI Provider & Ollama Vision Model Switcher (Gemini ↔ Ollama)'
              }
              className={`flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border rounded-md transition-colors whitespace-nowrap ${
                aiMenuOpen
                  ? 'bg-cc-hover border-[#2FB37E] text-cc-text'
                  : settings.aiProvider === 'ollama'
                    ? 'bg-emerald-50 dark:bg-emerald-950/50 hover:bg-emerald-50 dark:bg-emerald-950/50 border-[#2FB37E]/60 text-emerald-700 dark:text-emerald-300'
                    : 'bg-cc-subtle hover:bg-cc-hover border-cc-border text-cc-secondary'
              }`}
            >
              {settings.aiProvider === 'ollama' ? (
                <Server className="w-3.5 h-3.5 text-[#2FB37E]" />
              ) : (
                <Sparkles className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
              )}
              <span className="max-w-[110px] truncate">
                {settings.aiProvider === 'ollama'
                  ? settings.ollamaModel.split(':')[0]
                  : settings.aiProvider === 'gemini'
                    ? 'Gemini'
                    : settings.aiProvider.toUpperCase()}
              </span>
              <span
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                  settings.aiProvider === 'ollama'
                    ? ollamaReachable
                      ? 'bg-[#2FB37E]'
                      : 'bg-[#F59E0B]'
                    : 'bg-[#60A5FA]'
                }`}
              />
              <ChevronDown className="w-3 h-3 text-cc-muted" />
            </button>

            {aiMenuOpen && (
              <AiProviderMenu
                aiMenuVisionOnly={aiMenuVisionOnly}
                handleManualRefreshOllama={handleManualRefreshOllama}
                handleUpdateSettings={handleUpdateSettings}
                isLoadingOllamaModels={isLoadingOllamaModels}
                lang={lang}
                ollamaModels={ollamaModels}
                ollamaReachable={ollamaReachable}
                refreshOllamaModels={refreshOllamaModels}
                setAiMenuOpen={setAiMenuOpen}
                setAiMenuVisionOnly={setAiMenuVisionOnly}
                setSettingsInitialTab={setSettingsInitialTab}
                setSettingsOpen={setSettingsOpen}
                settings={settings}
                showToast={showToast}
              />
            )}
          </div>

          {/* Harfiyen Live ASR Model Switcher ("Seda ▾") */}
          <div ref={modelMenuRef} className="relative">
            <button
              type="button"
              onClick={() => setModelMenuOpen((v) => !v)}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border rounded-md transition-colors whitespace-nowrap ${
                modelMenuOpen
                  ? 'bg-cc-hover border-[#E5A93C] text-cc-text'
                  : 'bg-cc-subtle hover:bg-cc-hover border-cc-border text-cc-secondary'
              }`}
            >
              <AudioWaveform className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
              <span>{activeAsrSpec.name}</span>
              <ChevronDown className="w-3 h-3 text-cc-muted" />
            </button>

            {modelMenuOpen && (
              <AsrModelMenu
                handleUpdateSettings={handleUpdateSettings}
                lang={lang}
                setModelMenuOpen={setModelMenuOpen}
                settings={settings}
                showToast={showToast}
              />
            )}
          </div>

          {/* Harfiyen Hardware Compute Device Dropdown ("Ekran kartı ▾") */}
          <div ref={computeMenuRef} className="relative">
            <button
              type="button"
              onClick={() => setComputeMenuOpen((v) => !v)}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border rounded-md transition-colors whitespace-nowrap ${
                computeMenuOpen
                  ? 'bg-cc-hover border-[#60A5FA] text-cc-text'
                  : 'bg-cc-subtle hover:bg-cc-hover border-cc-border text-cc-secondary'
              }`}
            >
              <Cpu
                className={`w-3.5 h-3.5 ${
                  settings.computeDevice === 'wasm' ? 'text-[#2FB37E]' : 'text-cc-accent-ink'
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
              <ChevronDown className="w-3 h-3 text-cc-muted" />
            </button>

            {computeMenuOpen && (
              <ComputeDeviceMenu
                gpuAdapterLabel={gpuAdapterLabel}
                gpuAvailable={gpuAvailable}
                handleChangeComputeDevice={handleChangeComputeDevice}
                lang={lang}
                settings={settings}
              />
            )}
          </div>

          {/* Primary CapCut High-Contrast Export CTA */}
          <button
            type="button"
            onClick={() => setExportOpen(true)}
            className="flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold bg-cc-cta hover:bg-cc-cta-hover text-cc-cta-text rounded-lg transition-colors whitespace-nowrap shadow-xs"
          >
            <Download className="w-3.5 h-3.5" />
            {t(lang, 'exportBtn')}
          </button>

          {/* CapCut Web-Style Overflow Preferences Menu (•••) */}
          <div ref={overflowMenuRef} className="relative">
            <button
              type="button"
              onClick={() => setOverflowMenuOpen((v) => !v)}
              title={lang === 'tr' ? 'Menü, Tema ve Dil' : 'Menu, Theme & Language'}
              className={`p-1.5 rounded-lg border transition-colors ${
                overflowMenuOpen
                  ? 'bg-cc-accent-soft border-cc-accent text-cc-accent-ink'
                  : 'bg-cc-surface hover:bg-cc-subtle border-cc-border text-cc-secondary hover:text-cc-text'
              }`}
            >
              <MoreHorizontal className="w-4 h-4" />
            </button>

            {overflowMenuOpen && (
              <OverflowMenu
                handleUpdateSettings={handleUpdateSettings}
                lang={lang}
                leftDrawerOpen={leftDrawerOpen}
                rightDrawerOpen={rightDrawerOpen}
                setLang={setLang}
                setLeftDrawerOpen={setLeftDrawerOpen}
                setOverflowMenuOpen={setOverflowMenuOpen}
                setRightDrawerOpen={setRightDrawerOpen}
                setSettingsInitialTab={setSettingsInitialTab}
                setSettingsOpen={setSettingsOpen}
                setTrailerOpen={setTrailerOpen}
                settings={settings}
              />
            )}
          </div>
        </div>
      </header>

      {/* Non-blocking Crash-Recovery or Offline-Media Relink Strip */}
      {recoverySnapshot && !hasWorkspaceContent && (
        <div className="px-3.5 py-1.5 bg-cc-subtle border-b border-cc-border flex items-center justify-between gap-3 text-xs shrink-0">
          <div className="flex items-center gap-2 min-w-0 text-cc-secondary">
            <RotateCcw className="w-3.5 h-3.5 text-cc-accent-ink shrink-0" />
            <span className="truncate">
              {lang === 'tr'
                ? `Otomatik kurtarma kaydı bulundu: "${recoverySnapshot.project.name}" (${new Date(recoverySnapshot.savedAt).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })})`
                : `Autosave recovery snapshot found: "${recoverySnapshot.project.name}"`}
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void handleRestoreRecoverySnapshot()}
              className="px-2.5 py-1 text-[11px] font-semibold bg-cc-cta hover:bg-cc-cta-hover text-cc-cta-text rounded-md transition-colors whitespace-nowrap"
            >
              {lang === 'tr' ? 'Geri Yükle' : 'Recover'}
            </button>
            <button
              type="button"
              onClick={() => {
                setRecoverySnapshot(null);
                void clearAutosaveSnapshot();
              }}
              className="px-2 py-1 text-[11px] text-cc-muted hover:text-cc-text rounded-md transition-colors whitespace-nowrap"
            >
              {lang === 'tr' ? 'Yoksay' : 'Dismiss'}
            </button>
          </div>
        </div>
      )}

      {missingMediaAssets.length > 0 && (
        <div className="px-3.5 py-1.5 bg-amber-500/10 border-b border-amber-500/30 flex items-center justify-between gap-3 text-xs shrink-0">
          <div className="flex items-center gap-2 min-w-0 text-cc-text">
            <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0" />
            <span className="truncate">
              {lang === 'tr'
                ? `${missingMediaAssets.length} medya dosyası çevrimdışı (${missingMediaAssets.slice(0, 2).map((m) => m.name).join(', ')}${missingMediaAssets.length > 2 ? '…' : ''})`
                : `${missingMediaAssets.length} offline media file(s) (${missingMediaAssets.slice(0, 2).map((m) => m.name).join(', ')}${missingMediaAssets.length > 2 ? '…' : ''})`}
            </span>
          </div>
          <button
            type="button"
            onClick={() => relinkInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold bg-amber-500 hover:bg-amber-600 text-zinc-950 rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            <Link2 className="w-3 h-3" />
            {lang === 'tr' ? 'Kayıp Medyaları Bağla' : 'Relink Media'}
          </button>
        </div>
      )}

      {/* Main 3-Pane CapCut Studio Workspace (Left Icon Rail + Drawer | Center Stage | Collapsible Inspector + Right Icon Rail) */}
      <main className="flex-1 min-h-0 flex overflow-hidden">
        <StudioErrorBoundary
          zoneLabel={lang === 'tr' ? 'Sol Medya ve AI Paneli' : 'Left Workspace'}
          compact
          onExportEmergencyBackup={handleEmergencyBackupJson}
        >
        <CapCutLeftWorkspace
          lang={lang}
          activeTab={leftRailTab}
          drawerOpen={leftDrawerOpen}
          onSelectTab={(tab) => {
            if (leftDrawerOpen && leftRailTab === tab) {
              setLeftDrawerOpen(false);
            } else {
              setLeftRailTab(tab);
              setLeftDrawerOpen(true);
            }
          }}
          onToggleDrawer={() => setLeftDrawerOpen((v) => !v)}
          onOpenShortcuts={() => {
            setSettingsInitialTab('shortcuts');
            setSettingsOpen(true);
          }}
          assets={assets}
          mountedFolderName={mountedFolderName}
          onOpenFilePicker={() => headerFileInputRef.current?.click()}
          onMountFolder={() => void handleMountFolder()}
          onAddAssetToTimeline={handleAddAssetToTimeline}
          onDeleteAsset={handleDeleteAsset}
          onCaptureFrame={() => void handleCaptureFrameToLibrary()}
          onDownloadAsset={(asset) => void handleDownloadAsset(asset)}
          onAddTextLayer={() => handleAddTextLayer()}
          onAddSolidLayer={() => handleAddSolidLayer()}
          onOpenSrtPicker={() => srtStageInputRef.current?.click()}
          captionsCount={project.captions.filter((w) => !w.cut && w.text.trim()).length}
          translatedCount={project.translatedCaptions.filter((w) => w.text.trim()).length}
          viralCandidates={viralCandidates}
          isScanningViral={isScanningViral}
          onOpenTrailerStudio={() => setTrailerOpen(true)}
          onOpenMagicAi={() => setMagicOpen(true)}
          onRunMagicAiPrompt={(prompt) => sendToChat(prompt)}
          chatBusy={chatBusy}
          chatNode={
            <ChatEditPanel
              key={project.id}
              lang={lang}
              projectId={project.id}
              provider={settings.aiProvider}
              ollamaModel={settings.ollamaModel}
              ollamaBaseUrl={settings.ollamaBaseUrl}
              engineMode={settings.magicEngineMode}
              getAgentContext={getChatAgentContext}
              onApplyActions={applyMagicActions}
              onRunLocal={runLocalChatEdit}
              inbox={chatInbox}
              onOpenTrailerStudio={() => setTrailerOpen(true)}
              onOpenMcpBridge={() => setMagicOpen(true)}
              onUndo={handleUndo}
              onRestoreCheckpoint={handleRestoreAiCheckpoint}
              onBusyChange={setChatBusy}
              onAgentCursorChange={setAgentCursor}
              viralCandidates={viralCandidates}
              onPreviewViralClip={(clip) => {
                handleSeek(clip.startTime);
                setIsPlaying(true);
              }}
              onApplyViralClip={(clip) =>
                handleApplyViralClip(clip, {
                  layout: clip.suggestedLayout || 'auto_speaker',
                  includeHookCard: false,
                  showSafeZones: true,
                  autoFaceTrack: true,
                })
              }
              onBuildViralReel={(clips) =>
                handleBuildViralReel(clips, {
                  layout: 'auto_speaker',
                  includeHookCard: false,
                  showSafeZones: true,
                  autoFaceTrack: true,
                  targetTotalSec: Math.min(
                    60,
                    Math.max(20, Math.round(clips.reduce((s, c) => s + c.durationSec, 0)))
                  ),
                  hookFirst: true,
                })
              }
              onOpenAiSettings={() => {
                setSettingsInitialTab('local_ai');
                setSettingsOpen(true);
              }}
              editQaReport={editQaReport}
              onRunEditQa={() => void handleRunEditQa()}
              onFixEditQaIssue={handleFixEditQaIssue}
              onFixAllEditQa={handleFixAllEditQa}
            />
          }
          directorPanelOpen={directorPanelOpen}
          onToggleDirectorPanel={() => setDirectorPanelOpen((v) => !v)}
          onSeek={handleSeek}
          speakers={project.speakers ?? []}
          onJumpCutSilences={handleJumpCutSilences}
          onCutToBeat={() => void handleCutToBeat()}
          onAutoBalanceAudio={() => void handleAutoBalanceAudio()}
          onDetachAudio={handleDetachAudio}
          audioPolishNode={
            <ViralAudioPolishPanel
              lang={lang}
              cutCount={audioPolishStats.cutCount}
              keywordCount={audioPolishStats.keywordCount}
              musicClipCount={audioPolishStats.musicClipCount}
              sfxClipCount={audioPolishStats.sfxClipCount}
              activeVoiceClarity={audioPolishStats.activeVoiceClarity}
              onPlaceSfxAtPlayhead={handlePlaceSfxAtPlayhead}
              onAutoPlaceSfxOnCuts={handleAutoPlaceSfxOnCuts}
              onAutoPlaceSfxOnKeywords={handleAutoPlaceSfxOnKeywords}
              onClearSfxTrack={handleClearSfxTrack}
              onAutoDuckMusic={handleAutoDuckMusic}
              onApplyVoiceClarity={handleApplyVoiceClarity}
            />
          }
          captionStyle={project.captionStyle}
          onUpdateCaptionStyle={(patch) =>
            commitProject((prev) => ({
              ...prev,
              captionStyle: { ...prev.captionStyle, ...patch },
            }))
          }
          selectedClip={selectedClip}
          previewThumbUrl={
            (selectedClip ? assetsMap.get(selectedClip.assetId)?.thumbnailUrl : undefined) ||
            assets.find((a) => a.thumbnailUrl && (a.type === 'video' || a.type === 'image'))
              ?.thumbnailUrl
          }
          onApplyVideoEffect={(effectId: VideoEffectId, intensity = 0.75) => {
            const targetClip =
              selectedClip && selectedClip.type !== 'audio'
                ? selectedClip
                : project.clips.find((c) => c.type !== 'audio') ?? null;
            if (!targetClip) {
              showToast(
                lang === 'tr'
                  ? 'Efekt uygulamak için önce zaman çizelgesine bir video veya görsel ekleyin.'
                  : 'Add a video or image clip to the timeline first.'
              );
              return;
            }
            if (targetClip.id !== selectedClipId) setSelectedClipId(targetClip.id);
            handleUpdateClip(
              targetClip.id,
              {
                videoEffect: effectId,
                videoEffectIntensity:
                  effectId === 'none'
                    ? targetClip.videoEffectIntensity ?? 0.75
                    : targetClip.videoEffect === effectId
                      ? targetClip.videoEffectIntensity ?? intensity
                      : intensity,
              },
              true
            );
            showToast(
              effectId === 'none'
                ? lang === 'tr'
                  ? 'Video efekti kaldırıldı.'
                  : 'Video effect removed.'
                : lang === 'tr'
                  ? `Efekt uygulandı: ${getVideoEffectLabel(effectId, lang)}`
                  : `Effect applied: ${getVideoEffectLabel(effectId, lang)}`
            );
          }}
          onUpdateEffectIntensity={(intensity: number) => {
            if (!selectedClip || selectedClip.type === 'audio') return;
            handleUpdateClip(selectedClip.id, { videoEffectIntensity: intensity }, false);
          }}
          onApplyLutPreset={(lut: LutPresetId) => {
            const targetClip =
              selectedClip && selectedClip.type !== 'audio'
                ? selectedClip
                : project.clips.find((c) => c.type !== 'audio') ?? null;
            if (!targetClip) {
              showToast(
                lang === 'tr'
                  ? 'LUT uygulamak için önce zaman çizelgesine bir video veya görsel ekleyin.'
                  : 'Add a video or image clip to the timeline to apply a LUT.'
              );
              return;
            }
            if (targetClip.id !== selectedClipId) setSelectedClipId(targetClip.id);
            handleUpdateClip(targetClip.id, { color: { ...targetClip.color, lut } }, true);
          }}
          onApplyVisualFilterPreset={handleApplyVisualFilterPreset}
          onApplyTransition={(transition, target, durationSec) => {
            const targetClip =
              selectedClip && selectedClip.type !== 'audio'
                ? selectedClip
                : project.clips.find((c) => c.type !== 'audio') ?? null;
            if (!targetClip) {
              showToast(
                lang === 'tr'
                  ? 'Geçiş uygulamak için önce zaman çizelgesine bir video veya görsel ekleyin.'
                  : 'Add a video or image clip to the timeline first.'
              );
              return;
            }
            if (targetClip.id !== selectedClipId) setSelectedClipId(targetClip.id);
            const patch: Partial<TimelineClip> = { transitionDuration: durationSec };
            if (target === 'in') patch.transitionIn = transition;
            else if (target === 'out') patch.transitionOut = transition;
            else {
              patch.transitionIn = transition;
              patch.transitionOut = transition;
            }
            handleUpdateClip(targetClip.id, patch, true);
            showToast(
              transition === 'none'
                ? lang === 'tr'
                  ? 'Geçiş kaldırıldı.'
                  : 'Transition removed.'
                : lang === 'tr'
                  ? `Geçiş eklendi (${durationSec.toFixed(2)}s)`
                  : `Transition applied (${durationSec.toFixed(2)}s)`
            );
          }}
          onApplyTransitionToAllV1={(transition, durationSec) => {
            handleApplyTransitionToAllV1(transition, transition, durationSec, 'ease_in_out');
          }}
          onUpdateTransitionDuration={(durationSec) => {
            if (!selectedClip || selectedClip.type === 'audio') return;
            handleUpdateClip(selectedClip.id, { transitionDuration: durationSec }, false);
          }}
          onOpenInspectorTab={openInspectorTab}
          transcriptNode={
            <MediaHarfiyenPanel
              embedded
              lang={lang}
              hasMedia={assets.length > 0 || project.clips.length > 0}
              captions={project.captions}
              translatedCaptions={project.translatedCaptions}
              speakers={project.speakers ?? []}
              faceIndex={project.faceIndex}
              isDiarizing={isDiarizing}
              onRunDiarization={(count) => void handleDiarizeSpeakers(count)}
              onRenameSpeaker={handleRenameSpeaker}
              currentTime={currentTime}
              selectedModel={settings.selectedModel}
              onSelectModel={(modelId: LocalModelId) => {
                handleUpdateSettings({ selectedModel: modelId });
                const spec = HARFIYEN_MODEL_SPECS.find((m) => m.id === modelId);
                if (spec) {
                  showToast(
                    lang === 'tr' ? `Model seçildi: ${spec.name}` : `Selected model: ${spec.name}`
                  );
                }
              }}
              vadMode={whisperVadMode}
              onChangeVadMode={(mode) => setWhisperVadMode(mode)}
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
              transcribeTelemetry={transcribeTelemetry}
              transcribeError={transcribeError}
              onOpenFilePicker={() => headerFileInputRef.current?.click()}
              onImportSrtVtt={(file) => void handleImportSrtVtt(file)}
              onAlignPastedText={handleAlignPastedText}
              onRunLocalModelTranscribe={() => void handleRunLocalModelTranscribe()}
              onRunGeminiTranscribe={() => void handleRunGeminiTranscribe()}
              onCancelTranscribe={handleCancelTranscribe}
              gpuTranscribeAvailable={gpuCan(gpuStatus, 'transcribe')}
              gpuDiarizeAvailable={gpuCan(gpuStatus, 'diarize')}
              onRunGpuTranscribe={() => void handleRunGpuTranscribe()}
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
              onUpdateTranslatedSegment={handleUpdateTranslatedSegment}
              onRetranslateSegment={handleRetranslateSegment}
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
              onOpenTextTools={() => openInspectorTab('text')}
              onOpenTranscriptDubbing={() => openInspectorTab('voiceover')}
              isDubbingTranscript={isDubbingTranscript}
            />
          }
        />
        </StudioErrorBoundary>

        {/* Center: Clean CapCut Canvas Video Stage + Floating Oran & AI Action Bar */}
        <section className="flex-1 min-w-0 bg-cc-canvas flex flex-col overflow-hidden">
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
              const projectFile = files.find((f) => /\.(clipcut|json)$/i.test(f.name));
              const mediaFiles = files.filter((f) => !/\.(srt|vtt|clipcut|json)$/i.test(f.name));
              if (projectFile) void handleImportClipCutFile(projectFile);
              if (srtFile) void handleImportSrtVtt(srtFile);
              if (mediaFiles.length > 0) void handleImportFiles(mediaFiles);
            }}
            className={`flex-1 min-h-0 px-6 pt-12 pb-4 flex items-center justify-center overflow-hidden relative transition-colors ${
              isStageDragging ? 'bg-cc-accent-soft' : ''
            }`}
          >
            {/* Floating Top-Left "Oran" (Aspect Ratio) Button — CapCut Web signature */}
            <div ref={stageRatioMenuRef} className="absolute top-3 left-4 z-30">
              <button
                type="button"
                onClick={() => setStageRatioMenuOpen((v) => !v)}
                className={`cc-hover-lift flex flex-col items-center justify-center w-11 h-11 rounded-xl border bg-cc-surface shadow-xs ${
                  stageRatioMenuOpen
                    ? 'border-cc-accent text-cc-accent-ink'
                    : 'border-cc-border hover:border-cc-strong text-cc-secondary hover:text-cc-text'
                }`}
                title={lang === 'tr' ? 'Tuval Oranı' : 'Canvas Aspect Ratio'}
              >
                <Crop className="w-3.5 h-3.5" />
                <span className="text-[9px] font-semibold mt-0.5 leading-none">
                  {project.aspectRatio === 'free'
                    ? lang === 'tr'
                      ? 'Oran'
                      : 'Ratio'
                    : project.aspectRatio}
                </span>
              </button>

              {stageRatioMenuOpen && (
                <AspectRatioMenu
                  commitProject={commitProject}
                  lang={lang}
                  project={project}
                  setStageRatioMenuOpen={setStageRatioMenuOpen}
                />
              )}
            </div>

            {/* Floating Top-Center Contextual Action Bar — CapCut Web "Yapay zekâ ile düzenleyin" */}
            {(() => {
              const stageVisualClip =
                (selectedClip && selectedClip.type !== 'audio' ? selectedClip : null) ??
                project.clips.find(
                  (c) =>
                    c.type !== 'audio' &&
                    currentTime >= c.startTime &&
                    currentTime < c.startTime + c.duration
                ) ??
                project.clips.find((c) => c.type !== 'audio') ??
                null;
              const stageThumbUrl =
                (stageVisualClip
                  ? assetsMap.get(stageVisualClip.assetId)?.thumbnailUrl
                  : undefined) ||
                assets.find((a) => a.thumbnailUrl && (a.type === 'video' || a.type === 'image'))
                  ?.thumbnailUrl;
              const effectiveStageColor =
                stageVisualClip?.color ??
                buildColorGradeFromPreset(stagePreviewFilterId, stagePreviewFilterStrength);
              return (
                <StageActionBar
                  assets={assets}
                  activeClipColor={effectiveStageColor}
                  activeClipThumbUrl={stageThumbUrl}
                  hasVisualClip={Boolean(stageVisualClip)}
                  onApplyVisualFilterPreset={handleApplyVisualFilterPreset}
                  cropOverlayOpen={cropOverlayOpen}
                  directorOverlayEnabled={directorOverlayEnabled}
                  directorPanelOpen={directorPanelOpen}
                  handleCaptureFrameToLibrary={handleCaptureFrameToLibrary}
                  lang={lang}
                  setCropOverlayOpen={setCropOverlayOpen}
                  setDirectorPanelOpen={setDirectorPanelOpen}
                  setMagicOpen={setMagicOpen}
                  setSplitCompare={setSplitCompare}
                  splitCompare={splitCompare}
                />
              );
            })()}

            {(() => {
              const stageVisualForBadge =
                (selectedClip && selectedClip.type !== 'audio' ? selectedClip : null) ??
                project.clips.find(
                  (c) =>
                    c.type !== 'audio' &&
                    currentTime >= c.startTime &&
                    currentTime < c.startTime + c.duration
                ) ??
                project.clips.find((c) => c.type !== 'audio') ??
                null;
              const activeBadgePresetId = stageVisualForBadge
                ? matchVisualFilterPreset(stageVisualForBadge.color)
                : stagePreviewFilterId;
              const activeStagePreset =
                activeBadgePresetId && activeBadgePresetId !== 'natural'
                  ? VISUAL_FILTER_PRESETS.find((p) => p.id === activeBadgePresetId) ?? null
                  : null;
              const previewCssFilter =
                !stageVisualForBadge && activeStagePreset && activeStagePreset.cssFilter !== 'none'
                  ? activeStagePreset.cssFilter
                  : undefined;
              return (
            <div
              ref={stageBoxRef}
              style={{
                ...stageAspectStyle,
                filter: previewCssFilter,
              }}
              className={`studio-video-stage bg-cc-stage rounded-sm overflow-visible flex items-center justify-center relative select-none shrink-0 ${
                !cropOverlayOpen && layerDragGuides === null ? 'cc-stage-hover' : 'transition-shadow'
              } ${
                project.clips.length > 0 ? 'shadow-md' : 'border border-cc-border shadow-xs'
              }`}
            >
              <canvas ref={canvasRef} className="w-full h-full object-contain block rounded-sm" />

              {/* Subtle live preset tint wash on empty stage so instant filter selection is immediately visible */}
              {!stageVisualForBadge && activeStagePreset && (
                <div
                  aria-hidden="true"
                  style={{ background: activeStagePreset.swatch }}
                  className="pointer-events-none absolute inset-0 rounded-sm opacity-[0.14] mix-blend-color z-20 transition-opacity duration-200"
                />
              )}

              {/* Active Preset Filter Badge on Stage Preview with 1-click reset */}
              {activeStagePreset && (
                <div className="absolute top-2 right-2 z-30 flex items-center gap-1.5 px-2 py-1 rounded-md bg-black/75 backdrop-blur-sm border border-white/15 text-[10px] font-medium text-white shadow-md">
                  <span
                    aria-hidden="true"
                    style={{ background: activeStagePreset.swatch }}
                    className="w-2.5 h-2.5 rounded-full border border-white/75 shrink-0"
                  />
                  <span className="whitespace-nowrap">
                    {lang === 'tr' ? activeStagePreset.labelTr : activeStagePreset.labelEn}
                  </span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleApplyVisualFilterPreset('natural', 1, false);
                    }}
                    title={lang === 'tr' ? 'Filtreyi sıfırla' : 'Reset filter'}
                    className="ml-0.5 p-0.5 rounded hover:bg-white/20 text-white/80 hover:text-white transition-colors"
                  >
                    <X className="w-2.5 h-2.5" />
                  </button>
                </div>
              )}

              {/* Text, solid, and caption layers: pick, drag and resize on the player itself */}
              {!cropOverlayOpen && stageLayers.boxes.length > 0 && (() => {
                const { boxes, width: cw, height: ch } = stageLayers;
                const pct = (v: number, of: number) => `${(v / of) * 100}%`;
                const selectedBox = captionSelectedOnStage
                  ? boxes.find((b) => b.clipId === CAPTION_LAYER_ID)
                  : boxes.find((b) => b.clipId === selectedClipId);
                const hoveredCaptionBox =
                  !isPlaying &&
                  hoveredStageBoxId === CAPTION_LAYER_ID &&
                  selectedBox?.clipId !== CAPTION_LAYER_ID
                    ? boxes.find((b) => b.clipId === CAPTION_LAYER_ID)
                    : undefined;
                const dragging = layerDragGuides !== null;
                const isCaptionSelected = selectedBox?.clipId === CAPTION_LAYER_ID;
                return (
                  <div
                    ref={stageLayerOverlayRef}
                    className="absolute inset-0 z-10"
                    style={{ cursor: dragging ? 'grabbing' : undefined }}
                    onPointerDown={(e) => handleStageLayerPointerDown(e)}
                    onPointerMove={(e) => {
                      if (layerDragRef.current) {
                        handleStageLayerPointerMove(e);
                        return;
                      }
                      // Show a move cursor over a layer or caption that can be dragged.
                      const canvas = canvasRef.current;
                      if (!canvas) return;
                      const view = canvasContentRect(canvas.getBoundingClientRect(), cw, ch);
                      const r = cw / Math.max(1, view.width);
                      const over = hitTestLayerBoxes(boxes, (e.clientX - view.left) * r, (e.clientY - view.top) * r);
                      e.currentTarget.style.cursor = over ? 'move' : '';
                      const nextHover = over ? over.clipId : null;
                      if (nextHover !== hoveredStageBoxId) {
                        setHoveredStageBoxId(nextHover);
                      }
                    }}
                    onPointerLeave={() => {
                      if (hoveredStageBoxId !== null) setHoveredStageBoxId(null);
                    }}
                    onPointerUp={handleStageLayerPointerUp}
                    onPointerCancel={handleStageLayerPointerUp}
                  >
                    {dragging && layerDragGuides.v && (
                      <div className="pointer-events-none absolute top-0 bottom-0 left-1/2 w-px -translate-x-1/2 bg-[#00CAE0]" />
                    )}
                    {dragging && layerDragGuides.h && (
                      <div className="pointer-events-none absolute left-0 right-0 top-1/2 h-px -translate-y-1/2 bg-[#00CAE0]" />
                    )}
                    {hoveredCaptionBox && !dragging && (
                      <div
                        className="pointer-events-none absolute rounded-sm border border-dashed border-white/60 transition-opacity"
                        style={{
                          left: pct(hoveredCaptionBox.cx - hoveredCaptionBox.w / 2, cw),
                          top: pct(hoveredCaptionBox.cy - hoveredCaptionBox.h / 2, ch),
                          width: pct(hoveredCaptionBox.w, cw),
                          height: pct(hoveredCaptionBox.h, ch),
                        }}
                      >
                        <span className="absolute -top-5 left-0 px-1.5 py-0.5 rounded bg-black/75 text-[10px] font-medium text-white whitespace-nowrap">
                          {lang === 'tr' ? 'Altyazı · düzenlemek için tıkla' : 'Caption · click to edit'}
                        </span>
                      </div>
                    )}
                    {selectedBox && (!isPlaying || dragging) && (
                      <div
                        className={`pointer-events-none absolute rounded-sm ${
                          dragging
                            ? 'border-[1.5px] border-[#00CAE0]'
                            : isCaptionSelected
                              ? 'border border-dashed border-[#00CAE0]'
                              : 'border border-dashed border-white/70'
                        }`}
                        style={{
                          left: pct(selectedBox.cx - selectedBox.w / 2, cw),
                          top: pct(selectedBox.cy - selectedBox.h / 2, ch),
                          width: pct(selectedBox.w, cw),
                          height: pct(selectedBox.h, ch),
                          transform: selectedBox.rotation ? `rotate(${selectedBox.rotation}deg)` : undefined,
                        }}
                      >
                        {isCaptionSelected && (
                          <div className="absolute -top-6 left-0 flex items-center gap-1">
                            <span className="px-1.5 py-0.5 rounded bg-black/80 border border-[#00CAE0]/50 text-[10px] font-mono tabular-nums text-white whitespace-nowrap">
                              {dragging
                                ? `X ${Math.round(project.captionStyle.positionX ?? 50)}% · Y ${Math.round(project.captionStyle.positionY)}%`
                                : lang === 'tr'
                                  ? 'Altyazı · sürükle'
                                  : 'Caption · drag'}
                            </span>
                            {!dragging && project.captions.length > 0 && (
                              <button
                                type="button"
                                onPointerDown={(e) => e.stopPropagation()}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setIsPlaying(false);
                                  setStageCaptionEditorOpen((open) => !open);
                                }}
                                className="pointer-events-auto px-1.5 py-0.5 rounded bg-[#E5A93C] text-[#09090B] text-[10px] font-semibold hover:brightness-105 transition-colors whitespace-nowrap"
                              >
                                {stageCaptionEditorOpen
                                  ? lang === 'tr'
                                    ? 'Kapat'
                                    : 'Done'
                                  : lang === 'tr'
                                    ? 'Düzenle'
                                    : 'Edit'}
                              </button>
                            )}
                          </div>
                        )}
                        <span
                          className="pointer-events-auto absolute -right-1.5 -bottom-1.5 w-3 h-3 rounded-full bg-white border-[1.5px] border-[#00CAE0] cursor-nwse-resize"
                          title={
                            isCaptionSelected
                              ? lang === 'tr'
                                ? 'Altyazı boyutunu değiştirmek için sürükleyin'
                                : 'Drag to resize caption font'
                              : lang === 'tr'
                                ? 'Boyutlandırmak için sürükleyin'
                                : 'Drag to resize'
                          }
                          onPointerDown={(e) => handleStageLayerPointerDown(e, selectedBox.clipId)}
                        />
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* Direct On-Stage Viral Caption & Word-Level Editor */}
              {stageCaptionEditorOpen && !cropOverlayOpen && !isPlaying && project.captions.length > 0 && (
                <StageCaptionEditor
                  lang={lang}
                  captions={project.captions}
                  captionStyle={project.captionStyle}
                  currentTime={currentTime}
                  canvasWidth={stageLayers.width || 1080}
                  canvasHeight={stageLayers.height || 1920}
                  onUpdateWord={handleStageUpdateCaptionWord}
                  onSplitWord={handleStageSplitCaptionWord}
                  onMergeWordWithNext={handleStageMergeCaptionWordWithNext}
                  onDeleteWord={handleStageDeleteCaptionWord}
                  onUpdateCaptionStyle={(patch) =>
                    commitProject((prev) => ({
                      ...prev,
                      captionStyle: { ...prev.captionStyle, ...patch },
                    }))
                  }
                  onAutoHighlightKeywords={handleAutoHighlightKeywords}
                  onSeek={handleSeek}
                  onOpenFullInspector={() => {
                    setInspectorTab('text');
                    setStageCaptionEditorOpen(false);
                  }}
                  onClose={() => setStageCaptionEditorOpen(false)}
                />
              )}

              {/* Clean CapCut Empty Stage Dropzone (Adapts cleanly to Light & Dark themes) */}
              {project.clips.length === 0 && project.captions.length === 0 && !bgModeIsAnimated && (
                <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center bg-cc-surface/96 rounded-sm z-10">
                  <div className="max-w-sm space-y-3">
                    <div className="w-12 h-12 mx-auto rounded-2xl bg-cc-subtle border border-cc-border flex items-center justify-center">
                      <Upload className="w-5 h-5 text-cc-accent-ink" />
                    </div>
                    <div className="space-y-1">
                      <p className="text-sm font-semibold text-cc-text">
                        {lang === 'tr'
                          ? 'Video veya ses dosyasını buraya sürükleyin'
                          : 'Drop a video or audio file here'}
                      </p>
                      <p className="text-xs text-cc-muted">
                        {lang === 'tr'
                          ? 'MP4, MOV, WebM, MP3, WAV veya mevcut SRT/VTT altyazı açabilirsiniz.'
                          : 'Supports MP4, MOV, WebM, MP3, WAV, or existing SRT/VTT subtitles.'}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => headerFileInputRef.current?.click()}
                        className="cc-hover-lift px-4 py-2 text-xs font-semibold bg-cc-cta hover:bg-cc-cta-hover text-cc-cta-text rounded-lg"
                      >
                        {lang === 'tr' ? 'Dosya seç' : 'Choose file'}
                      </button>
                      <button
                        type="button"
                        onClick={() => srtStageInputRef.current?.click()}
                        className="cc-hover-lift px-3 py-2 text-xs font-medium bg-cc-subtle hover:bg-cc-hover border border-cc-border text-cc-text rounded-lg"
                      >
                        {lang === 'tr' ? 'SRT / VTT aç' : 'Open SRT / VTT'}
                      </button>
                      <button
                        type="button"
                        onClick={() => openInspectorTab('voiceover')}
                        className="cc-hover-lift px-3 py-2 text-xs font-medium bg-cc-subtle hover:bg-cc-hover border border-cc-border text-cc-text rounded-lg"
                      >
                        {lang === 'tr' ? 'Dublaj' : 'Dubbing'}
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
                  <div className="w-6 h-6 rounded-full bg-cc-surface border border-[#E5A93C] text-amber-600 dark:text-amber-400 flex items-center justify-center shadow-lg">
                    <Columns2 className="w-3 h-3" />
                  </div>
                </div>
              )}

              {/* Interactive Smart & Manual Kadraj / Reframe Overlay */}
              {cropOverlayOpen && (() => {
                const evalCropNow = evaluateCropFocalAtTime(project.cropFrame, currentTime);
                const activeOv = (project.cropFrame.manualOverrides || []).find(
                  (ov) => currentTime >= ov.startTime && currentTime <= ov.endTime
                );
                const pinNormX =
                  evalCropNow.targetNormX != null
                    ? evalCropNow.targetNormX
                    : Math.max(0.06, Math.min(0.94, 0.5 - project.cropFrame.focalX * 0.42));
                const pinNormY =
                  evalCropNow.targetNormY != null
                    ? evalCropNow.targetNormY
                    : Math.max(0.08, Math.min(0.92, 0.38 - project.cropFrame.focalY * 0.36));

                const saveSceneOverride = (
                  mode: ManualFramingOverride['framingMode'],
                  overridePatch?: Partial<ManualFramingOverride>
                ) => {
                  const activeV1 = project.clips.find(
                    (c) =>
                      c.trackId === 'V1' &&
                      currentTime >= c.startTime &&
                      currentTime <= c.startTime + c.duration
                  );
                  const segStart = activeV1
                    ? Number(activeV1.startTime.toFixed(2))
                    : Math.max(0, Number((currentTime - 1.5).toFixed(2)));
                  const segEnd = activeV1
                    ? Number((activeV1.startTime + activeV1.duration).toFixed(2))
                    : Number((currentTime + 4.5).toFixed(2));
                  const nextOv: ManualFramingOverride = {
                    id: activeOv?.id ?? `ov_${Date.now()}`,
                    startTime: segStart,
                    endTime: segEnd,
                    targetNormX: overridePatch?.targetNormX ?? Number(pinNormX.toFixed(3)),
                    targetNormY: overridePatch?.targetNormY ?? Number(pinNormY.toFixed(3)),
                    zoom: overridePatch?.zoom ?? Number(evalCropNow.zoom.toFixed(2)),
                    framingMode: mode,
                    label:
                      overridePatch?.label ??
                      (mode === 'duo_fit'
                        ? lang === 'tr'
                          ? '2 Kişi Sığdır'
                          : 'Duo Fit'
                        : mode === 'single_center'
                          ? lang === 'tr'
                            ? 'Tek Kişi Ortala'
                            : 'Single Center'
                          : lang === 'tr'
                            ? 'Manuel Kadraj'
                            : 'Manual Frame'),
                  };
                  commitProject(
                    (prev) => {
                      const prevOvs = (prev.cropFrame.manualOverrides || []).filter(
                        (o) => o.id !== nextOv.id && !(o.startTime === segStart && o.endTime === segEnd)
                      );
                      return {
                        ...prev,
                        cropFrame: {
                          ...prev.cropFrame,
                          focalX: 0,
                          focalY: 0,
                          zoom: 1,
                          manualOverrides: [...prevOvs, nextOv].sort((a, b) => a.startTime - b.startTime),
                        },
                      };
                    },
                    true
                  );
                  showToast(
                    lang === 'tr'
                      ? `Sahne kadrajı kaydedildi (${formatTimecode(segStart)} – ${formatTimecode(segEnd)}).`
                      : `Scene framing saved (${formatTimecode(segStart)} – ${formatTimecode(segEnd)}).`
                  );
                };

                const framingBadgeText =
                  evalCropNow.isManualOverride
                    ? lang === 'tr'
                      ? 'Sahne Kilidi (Manuel)'
                      : 'Scene Override'
                    : evalCropNow.framingMode === 'duo_fit'
                      ? lang === 'tr'
                        ? 'Akıllı: 2 Kişi Sığdırıldı'
                        : 'Smart: 2-Person Fit'
                      : evalCropNow.framingMode === 'single_center' &&
                          project.cropFrame.trackingMode !== 'off'
                        ? lang === 'tr'
                          ? 'Akıllı: Tek Kişi Ortalandı'
                          : 'Smart: Single Centered'
                        : lang === 'tr'
                          ? 'Manuel Kadraj'
                          : 'Manual Framing';

                return (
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
                          activeOverrideId: activeOv?.id,
                          initNormX: activeOv?.targetNormX,
                          initNormY: activeOv?.targetNormY,
                        });
                      }}
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        const box = stageBoxRef.current;
                        if (!box) return;
                        const rect = box.getBoundingClientRect();
                        if (rect.width <= 0 || rect.height <= 0) return;
                        // Click-to-focus: move focal point toward the clicked point on stage
                        const clickRelX = (e.clientX - rect.left) / rect.width;
                        const clickRelY = (e.clientY - rect.top) / rect.height;
                        const shiftX = (0.5 - clickRelX) * 0.75;
                        const shiftY = (0.4 - clickRelY) * 0.65;
                        if (activeOv) {
                          const nx = Math.max(0.05, Math.min(0.95, Number((activeOv.targetNormX - shiftX * 0.5).toFixed(3))));
                          const ny = Math.max(0.08, Math.min(0.92, Number((activeOv.targetNormY - shiftY * 0.5).toFixed(3))));
                          saveSceneOverride('manual', { targetNormX: nx, targetNormY: ny });
                        } else {
                          const nextFX = Math.max(-1, Math.min(1, Number((project.cropFrame.focalX + shiftX).toFixed(2))));
                          const nextFY = Math.max(-1, Math.min(1, Number((project.cropFrame.focalY + shiftY).toFixed(2))));
                          commitProject((prev) => ({
                            ...prev,
                            cropFrame: { ...prev.cropFrame, focalX: nextFX, focalY: nextFY },
                          }));
                        }
                      }}
                      onWheel={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        const delta = e.deltaY < 0 ? 0.06 : -0.06;
                        const baseZ = activeOv ? activeOv.zoom : project.cropFrame.zoom;
                        const nextZ = Math.max(0.6, Math.min(2.8, Number((baseZ + delta).toFixed(2))));
                        if (activeOv) {
                          commitProject(
                            (prev) => ({
                              ...prev,
                              cropFrame: {
                                ...prev.cropFrame,
                                manualOverrides: (prev.cropFrame.manualOverrides || []).map((ov) =>
                                  ov.id === activeOv.id ? { ...ov, zoom: nextZ } : ov
                                ),
                              },
                            }),
                            false
                          );
                        } else {
                          commitProject(
                            (prev) => ({
                              ...prev,
                              cropFrame: { ...prev.cropFrame, zoom: nextZ },
                            }),
                            false
                          );
                        }
                      }}
                      title={
                        lang === 'tr'
                          ? 'Görüntüyü taşımak için sürükleyin · Odaklamak için çift tıklayın · Yakınlaştırmak için fare tekerleği'
                          : 'Drag to pan · Double-click to refocus · Scroll to zoom'
                      }
                      className="pointer-events-auto absolute inset-2 border-2 border-[#E5A93C] cursor-move"
                    >
                      <div className="absolute inset-x-0 top-1/3 border-t border-[#E5A93C]/35" />
                      <div className="absolute inset-x-0 top-2/3 border-t border-[#E5A93C]/35" />
                      <div className="absolute inset-y-0 left-1/3 border-l border-[#E5A93C]/35" />
                      <div className="absolute inset-y-0 left-2/3 border-l border-[#E5A93C]/35" />

                      {/* Visual Focus Point Crosshair Indicator */}
                      <div
                        style={{
                          left: `${Math.max(8, Math.min(92, pinNormX * 100))}%`,
                          top: `${Math.max(10, Math.min(90, pinNormY * 100))}%`,
                        }}
                        className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 flex items-center justify-center"
                      >
                        <div className="w-7 h-7 rounded-full border-2 border-[#E5A93C] bg-[#E5A93C]/15 flex items-center justify-center shadow">
                          <div className="w-1.5 h-1.5 rounded-full bg-[#E5A93C]" />
                        </div>
                      </div>

                      <div
                        onMouseDown={(e) => {
                          e.stopPropagation();
                          setOverlayDrag({
                            kind: 'crop-scale',
                            startX: e.clientX,
                            startY: e.clientY,
                            initZoom: activeOv ? activeOv.zoom : project.cropFrame.zoom,
                            initFreeW: project.cropFrame.freeWidthRatio,
                            initFreeH: project.cropFrame.freeHeightRatio,
                            activeOverrideId: activeOv?.id,
                          });
                        }}
                        title={
                          lang === 'tr'
                            ? 'Yakınlaştırmak / boyutlandırmak için sürükleyin'
                            : 'Drag to zoom / resize'
                        }
                        className="absolute -bottom-1.5 -right-1.5 w-4 h-4 bg-[#E5A93C] border border-[#09090B] rounded-xs cursor-nwse-resize"
                      />
                    </div>

                    {/* Top Crop Toolbar */}
                    <div className="pointer-events-auto absolute top-3 right-3 left-3 flex flex-wrap items-center justify-between gap-1.5">
                      <div className="bg-cc-surface border border-cc-strong rounded px-2 py-1 text-[10px] font-medium text-amber-600 dark:text-amber-400">
                        {framingBadgeText} · {Math.round(evalCropNow.zoom * 100)}%
                      </div>

                      <div className="flex flex-wrap items-center gap-1 bg-cc-surface border border-cc-strong rounded px-2 py-1 text-[10px]">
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
                                ? 'bg-cc-hover text-amber-600 dark:text-amber-400 font-semibold'
                                : 'text-cc-muted hover:text-cc-text'
                            }`}
                          >
                            {ar}
                          </button>
                        ))}
                        <span className="text-[#3A3A44]">|</span>
                        {[
                          { label: lang === 'tr' ? 'Sol' : 'L', x: 0.65 },
                          { label: lang === 'tr' ? 'Ort' : 'C', x: 0 },
                          { label: lang === 'tr' ? 'Sağ' : 'R', x: -0.65 },
                        ].map((fp) => (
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
                              Math.abs(project.cropFrame.focalX - fp.x) < 0.1
                                ? 'bg-cc-hover text-cc-text'
                                : 'text-cc-muted hover:text-cc-text'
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
                              cropFrame: {
                                ...prev.cropFrame,
                                zoom: Math.max(0.6, Number((prev.cropFrame.zoom - 0.1).toFixed(2))),
                              },
                            }))
                          }
                          className="px-1 py-0.5 rounded text-cc-muted hover:text-cc-text font-mono"
                          title={lang === 'tr' ? 'Uzaklaştır (Geniş kadraj)' : 'Zoom out'}
                        >
                          −
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            commitProject((prev) => ({
                              ...prev,
                              cropFrame: {
                                ...prev.cropFrame,
                                zoom: Math.min(2.8, Number((prev.cropFrame.zoom + 0.1).toFixed(2))),
                              },
                            }))
                          }
                          className="px-1 py-0.5 rounded text-cc-muted hover:text-cc-text font-mono"
                          title={lang === 'tr' ? 'Yakınlaştır' : 'Zoom in'}
                        >
                          +
                        </button>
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
                              : 'text-cc-muted hover:text-cc-text'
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
                              : 'text-cc-muted hover:text-cc-text'
                          }`}
                        >
                          {t(lang, 'fitModeFit')}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            commitProject((prev) => ({
                              ...prev,
                              cropFrame: {
                                ...prev.cropFrame,
                                focalX: 0,
                                focalY: 0,
                                zoom: 1,
                                fitMode: 'fill',
                              },
                            }))
                          }
                          className="p-0.5 text-cc-muted hover:text-cc-text"
                          title={lang === 'tr' ? 'Kaydırmayı Sıfırla' : 'Reset Pan & Zoom'}
                        >
                          <RotateCcw className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setCropOverlayOpen(false)}
                          className="px-1.5 py-0.5 rounded bg-cc-hover text-cc-text"
                        >
                          OK
                        </button>
                      </div>
                    </div>

                    {/* Bottom Manual Correction & Smart Single/Duo Framing Action Bar */}
                    <div className="pointer-events-auto absolute bottom-3 left-1/2 -translate-x-1/2 flex flex-wrap items-center justify-center gap-1.5 bg-cc-surface border border-cc-strong rounded-md px-2.5 py-1.5 text-[10px] shadow-xl max-w-[94%]">
                      <button
                        type="button"
                        onClick={() =>
                          saveSceneOverride('single_center', {
                            targetNormX: pinNormX,
                            targetNormY: Math.min(0.42, pinNormY),
                            zoom: 1.0,
                          })
                        }
                        className="px-2 py-1 rounded bg-cc-subtle hover:bg-cc-hover border border-cc-strong text-cc-text whitespace-nowrap"
                      >
                        {lang === 'tr' ? 'Tek Kişi Ortala' : 'Center Single'}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          saveSceneOverride('duo_fit', {
                            targetNormX: 0.5,
                            targetNormY: 0.38,
                            zoom: 0.72,
                          })
                        }
                        className="px-2 py-1 rounded bg-cc-subtle hover:bg-cc-hover border border-cc-strong text-sky-700 dark:text-sky-300 whitespace-nowrap"
                      >
                        {lang === 'tr' ? '2 Kişi Sığdır' : 'Fit 2 People'}
                      </button>
                      <button
                        type="button"
                        onClick={() => saveSceneOverride('manual')}
                        className="px-2 py-1 rounded bg-[#E5A93C] hover:bg-[#F5BA4D] text-[#09090B] font-semibold whitespace-nowrap"
                      >
                        {lang === 'tr' ? 'Bu Sahneye Kilitle' : 'Lock This Scene'}
                      </button>
                      {activeOv && (
                        <button
                          type="button"
                          onClick={() => {
                            commitProject(
                              (prev) => ({
                                ...prev,
                                cropFrame: {
                                  ...prev.cropFrame,
                                  manualOverrides: (prev.cropFrame.manualOverrides || []).filter(
                                    (o) => o.id !== activeOv.id
                                  ),
                                },
                              }),
                              true
                            );
                            showToast(
                              lang === 'tr'
                                ? 'Sahne kadraj kilidi kaldırıldı (AI takip devrede).'
                                : 'Scene framing lock removed.'
                            );
                          }}
                          className="px-2 py-1 rounded bg-rose-50 dark:bg-rose-950/50 hover:bg-rose-50 dark:bg-rose-950/50 border border-[#5B212A] text-rose-700 dark:text-rose-300 whitespace-nowrap"
                        >
                          {lang === 'tr' ? 'Kilidi Kaldır' : 'Remove Lock'}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })()}
            </div>
              );
            })()}

            {/* Floating Director Overlay & Scoreboard OCR Control Panel */}
            {directorPanelOpen && (
              <DirectorOcrPanel
                directorOverlayEnabled={directorOverlayEnabled}
                directorSceneCuts={directorSceneCuts}
                handleBuildHighlightReelFromMarkers={handleBuildHighlightReelFromMarkers}
                handleDetectDirectorScenes={handleDetectDirectorScenes}
                handleGenerateChaptersFromScenes={handleGenerateChaptersFromScenes}
                handleScanFullVideoScoreboardOcr={handleScanFullVideoScoreboardOcr}
                handleSeek={handleSeek}
                isScanningScenes={isScanningScenes}
                lang={lang}
                lastOcrReading={lastOcrReading}
                lastOcrSigRef={lastOcrSigRef}
                ocrConfig={ocrConfig}
                ocrError={ocrError}
                ocrProgress={ocrProgress}
                ocrScanning={ocrScanning}
                ocrStage={ocrStage}
                project={project}
                sceneScanProgress={sceneScanProgress}
                setDirectorOverlayEnabled={setDirectorOverlayEnabled}
                setDirectorPanelOpen={setDirectorPanelOpen}
                setOcrConfig={setOcrConfig}
              />
            )}

            {toast && (
              <div className="absolute bottom-4 left-1/2 -translate-x-1/2 px-3.5 py-1.5 bg-cc-subtle border border-cc-strong rounded-md text-xs text-cc-text shadow-lg pointer-events-none z-30">
                {toast}
              </div>
            )}
          </div>

          {/* Precision Transport Bar with Compact Hover-Upward Option Popovers */}
          <TransportBar
            commitProject={commitProject}
            cropOverlayOpen={cropOverlayOpen}
            currentTime={currentTime}
            currentTimeRef={currentTimeRef}
            directorOverlayEnabled={directorOverlayEnabled}
            directorPanelOpen={directorPanelOpen}
            handleChangeMasterVolume={handleChangeMasterVolume}
            handleExportFramePng={handleExportFramePng}
            handleSeek={handleSeek}
            isPlaying={isPlaying}
            lang={lang}
            masterVolume={masterVolume}
            ocrConfig={ocrConfig}
            playbackRate={playbackRate}
            project={project}
            setCropOverlayOpen={setCropOverlayOpen}
            setDirectorPanelOpen={setDirectorPanelOpen}
            setShowSafeMargins={setShowSafeMargins}
            setSplitCompare={setSplitCompare}
            showSafeMargins={showSafeMargins}
            splitCompare={splitCompare}
            togglePlayback={togglePlayback}
            totalDuration={totalDuration}
          />
        </section>

        {/* Right: CapCut Collapsible Inspector Drawer + Persistent Right Icon Rail */}
        <StudioErrorBoundary
          zoneLabel={lang === 'tr' ? 'Sağ Özellik Denetçisi' : 'Inspector Panel'}
          compact
          onExportEmergencyBackup={handleEmergencyBackupJson}
        >
        <InspectorPanel
          lang={lang}
          activeTab={inspectorTab}
          onTabChange={setInspectorTab}
          isOpen={rightDrawerOpen}
          onToggleOpen={setRightDrawerOpen}
          aspectRatio={project.aspectRatio}
          onChangeAspectRatio={handleChangeAspectRatio}
          cropFrame={project.cropFrame}
          cropOverlayOpen={cropOverlayOpen}
          onToggleCropOverlay={() => setCropOverlayOpen((v) => !v)}
          onUpdateCropFrame={(patch: Partial<CropFrame>) =>
            commitProject((prev) => {
              const nextCrop: CropFrame = { ...prev.cropFrame, ...patch };
              const smoothingChanged =
                patch.trackingSmoothing !== undefined || patch.smoothingParams !== undefined;
              if (smoothingChanged && patch.focalTrack === undefined) {
                const rawSource =
                  nextCrop.rawFocalTrack && nextCrop.rawFocalTrack.length > 0
                    ? nextCrop.rawFocalTrack
                    : nextCrop.focalTrack;
                if (rawSource.length > 0) {
                  const userEditedKfs = prev.cropFrame.focalTrack.filter((k) => k.isUserEdited);
                  const resmoothed = thinFocalTrackToEditableKeyframes(
                    resmoothFocalTrack(
                      rawSource,
                      nextCrop.trackingSmoothing,
                      nextCrop.smoothingParams,
                      prev.aspectRatio
                    )
                  );
                  if (userEditedKfs.length > 0) {
                    const merged = [...resmoothed];
                    for (const uk of userEditedKfs) {
                      const idx = merged.findIndex((m) => Math.abs(m.time - uk.time) <= 0.18);
                      if (idx >= 0) merged[idx] = uk;
                      else merged.push(uk);
                    }
                    merged.sort((a, b) => a.time - b.time);
                    nextCrop.focalTrack = merged;
                  } else {
                    nextCrop.focalTrack = resmoothed;
                  }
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
          faceTrackTelemetry={faceTrackTelemetry}
          onRunFaceTracking={(modeOverride) => void handleRunFaceTracking(modeOverride)}
          onCancelFaceTracking={handleCancelFaceTracking}
          onClearFaceTracking={handleClearFaceTracking}
          currentTime={currentTime}
          captions={project.captions}
          translatedCaptions={project.translatedCaptions}
          captionsCount={project.captions.length}
          translatedCaptionsCount={project.translatedCaptions.length}
          existingTranscriptText={joinCaptionTexts(project.captions.filter((w) => !w.cut).map((w) => w.text))}
          existingTranslationText={joinCaptionTexts(project.translatedCaptions.map((w) => w.text))}
          onUpdateOriginalSegment={handleUpdateOriginalSegment}
          onUpdateTranslatedSegment={handleUpdateTranslatedSegment}
          onRetranslateSegment={handleRetranslateSegment}
          onRelistenSegment={handleRelistenSegment}
          onApplyHeardSegment={handleApplyHeardSegment}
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
          translationTextLang={
            SUPPORTED_LANGUAGES.find((l) => l.code === assets.find((a) => a.subtitleTrack === 'T2')?.subtitleLang)?.code ??
            settings.targetTranslationLang
          }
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
                const bad = isProfaneWord(
                  w.text,
                  prev.captionStyle.customProfanity,
                  settings.profanitySensitivity
                );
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
          onAutoHighlightKeywords={handleAutoHighlightKeywords}
          onClearManualHighlights={handleClearManualHighlights}
          onOpenStageCaptionEditor={() => {
            setIsPlaying(false);
            setCaptionSelectedOnStage(true);
            setStageCaptionEditorOpen(true);
          }}
          onClearCaptions={() => commitProject((prev) => ({ ...prev, captions: [] }))}
          speakers={project.speakers ?? []}
          faceIndex={project.faceIndex}
          isDiarizing={isDiarizing}
          onRunDiarization={(count) => void handleDiarizeSpeakers(count)}
          onRenameSpeaker={handleRenameSpeaker}
          onUpdateSpeaker={handleUpdateSpeaker}
          onCloneSpeakerFromVideo={handleCloneSpeakerFromVideo}
          onSeek={handleSeek}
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
          onApplyBrandKit={(kit) => void handleApplyBrandKit(kit)}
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
          onRegisterGeneratedAudio={handleRegisterGeneratedAudio}
          dubProviders={dubProviders}
          isDubbingTranscript={isDubbingTranscript}
          dubbingProgress={dubbingProgress}
          dubbingError={dubbingError}
          dubbedPreviewUrl={dubbedPreviewUrl}
          dubbedMeta={dubbedMeta}
          onDubFullTranscript={(opts) => void handleDubFullTranscript(opts)}
          onCancelFullTranscriptDub={handleCancelFullTranscriptDub}
          dubTrack={project.dubTrack}
          clips={project.clips}
          onReadDubLine={handleReadDubLine}
          onApplyDubReadings={handleApplyDubReadings}
          onOpenDubbing={() => openInspectorTab('voiceover')}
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
          onApplyVisualFilterPreset={handleApplyVisualFilterPreset}
          onApplyCustomPresetToAllV1={handleApplyCustomPresetToAllV1}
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
          activeVoiceClarity={audioPolishStats.activeVoiceClarity}
          onApplyVoiceClarity={handleApplyVoiceClarity}
          onAutoDuckMusic={handleAutoDuckMusic}
          onAutoWhooshCuts={() =>
            void handleAutoPlaceSfxOnCuts({
              id: 'fast_whoosh_real',
              category: 'transition',
              nameTr: 'Hızlı Sinematik Whoosh',
              nameEn: 'Fast Cinematic Whoosh',
              descTr: 'Reels & Shorts kesim geçişi',
              descEn: 'Pro fast cut transition whoosh',
              durationSec: 2.93,
              anchorSec: 0.28,
              defaultVolume: 0.75,
              accentHex: '#38BDF8',
              source: 'archive',
              identifier: 'fast-whoosh-sound-effect-created-by-homemadesfx',
              fileName: 'Fast Whoosh Sound Effect  Created by @homemadesfx.mp3',
              streamUrl:
                '/api/sfx/stream?identifier=fast-whoosh-sound-effect-created-by-homemadesfx&file=Fast%20Whoosh%20Sound%20Effect%20%20Created%20by%20%40homemadesfx.mp3',
            })
          }
          editQaReport={editQaReport}
          onRunEditQa={() => void handleRunEditQa()}
          onFixEditQaIssue={handleFixEditQaIssue}
          onFixAllEditQa={handleFixAllEditQa}
          onApplyClonedRecipe={handleApplyClonedRecipe}
          aiProvider={settings.aiProvider}
          ollamaModel={settings.ollamaModel}
          ollamaBaseUrl={settings.ollamaBaseUrl}
        />
        </StudioErrorBoundary>
      </main>

      {/* Bottom: ClipCut AI Multi-Track NLE Timeline */}
      <StudioErrorBoundary
        zoneLabel={lang === 'tr' ? 'Zaman Çizelgesi' : 'Timeline'}
        compact
        onExportEmergencyBackup={handleEmergencyBackupJson}
      >
      <TimelinePanel
        lang={lang}
        agentCursor={agentCursor}
        zoomCommand={timelineZoomCmd}
        onApplyVisualFilterPresetToClip={(clipId, presetId) => {
          setSelectedClipId(clipId);
          handleUpdateClip(clipId, { color: buildColorGradeFromPreset(presetId, 1) }, true);
          const presetMeta = VISUAL_FILTER_PRESETS.find((p) => p.id === presetId);
          const label = presetMeta
            ? lang === 'tr'
              ? presetMeta.labelTr
              : presetMeta.labelEn
            : presetId;
          showToast(
            lang === 'tr' ? `Filtre uygulandı: ${label}` : `Filter applied: ${label}`
          );
        }}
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
        selectedClipIds={selectedClipIds}
        toolMode={toolMode}
        snapEnabled={snapEnabled}
        canUndo={historyPast.length > 0}
        canRedo={historyFuture.length > 0}
        onSelectClip={handleSelectSingleClip}
        onSetSelectedClipIds={handleSetSelectedClipIds}
        onToggleSelectClip={handleToggleSelectClip}
        onClearMultiSelect={() => setSelectedClipIds([])}
        onBatchDeleteClips={handleBatchDeleteClips}
        onBatchSetTransition={handleBatchSetTransition}
        onBatchSetSpeed={handleBatchSetSpeed}
        onBatchToggleMute={handleBatchToggleMute}
        onBatchDeleteCaptionWords={handleBatchDeleteCaptionWords}
        onBatchToggleCaptionCensor={handleBatchToggleCaptionCensor}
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
        onGenerateChaptersFromScenes={() => void handleGenerateChaptersFromScenes()}
        onApplyCrossDissolveAllV1={handleApplyCrossDissolveAllV1}
        onDeleteMarker={handleDeleteMarker}
        onSetInPoint={handleSetInPoint}
        onSetOutPoint={handleSetOutPoint}
        onClearInOut={handleClearInOut}
        onAddTrack={handleAddTrack}
        onDropAssetAtTimeline={handleDropAssetOnTimeline}
        onDropEffectOnClip={(clipId, effectId) => {
          handleUpdateClip(
            clipId,
            {
              videoEffect: effectId,
              videoEffectIntensity: 0.78,
            },
            true
          );
          showToast(
            lang === 'tr'
              ? `Efekt klibe bırakıldı: ${getVideoEffectLabel(effectId, lang)}`
              : `Effect dropped on clip: ${getVideoEffectLabel(effectId, lang)}`
          );
        }}
        onDropTransitionOnClip={(clipId, transition, target, durationSec) => {
          const patch: Partial<TimelineClip> = { transitionDuration: durationSec };
          if (target === 'in') patch.transitionIn = transition;
          else if (target === 'out') patch.transitionOut = transition;
          else {
            patch.transitionIn = transition;
            patch.transitionOut = transition;
          }
          handleUpdateClip(clipId, patch, true);
          showToast(
            lang === 'tr'
              ? `Geçiş klibe eklendi (${target === 'in' ? 'Giriş' : target === 'out' ? 'Çıkış' : 'Çift'}, ${durationSec.toFixed(2)}s)`
              : `Transition dropped (${target.toUpperCase()}, ${durationSec.toFixed(2)}s)`
          );
        }}
        onOpenTransitionPanelForClip={(clipId) => {
          setSelectedClipId(clipId);
          setLeftRailTab('transitions');
          setLeftDrawerOpen(true);
        }}
        onOpenEffectPanelForClip={(clipId) => {
          setSelectedClipId(clipId);
          setLeftRailTab('effects');
          setLeftDrawerOpen(true);
        }}
        onClearClipTransition={(clipId, edge) => {
          const patch: Partial<TimelineClip> =
            edge === 'in'
              ? { transitionIn: 'none' }
              : edge === 'out'
                ? { transitionOut: 'none' }
                : { transitionIn: 'none', transitionOut: 'none' };
          handleUpdateClip(clipId, patch, true);
          showToast(
            lang === 'tr'
              ? edge === 'in'
                ? 'Giriş geçişi kaldırıldı.'
                : edge === 'out'
                  ? 'Çıkış geçişi kaldırıldı.'
                  : 'Klibin geçişleri kaldırıldı.'
              : edge === 'in'
                ? 'In transition removed.'
                : edge === 'out'
                  ? 'Out transition removed.'
                  : 'Clip transitions cleared.'
          );
        }}
        onClearClipEffect={(clipId) => {
          handleUpdateClip(clipId, { videoEffect: 'none' }, true);
          showToast(lang === 'tr' ? 'Video efekti kaldırıldı.' : 'Video effect removed.');
        }}
        onUpdateClip={handleUpdateClip}
        onUpdateClipsBatch={handleUpdateClipsBatch}
        onPlaceClips={handlePlaceClips}
        onToggleLinkClip={handleToggleLinkClip}
        onAddTextLayerAtTime={(timeSec) => handleAddTextLayer(undefined, timeSec)}
        onAddSolidLayerAtTime={(timeSec) => handleAddSolidLayer(undefined, timeSec)}
        onAddMarkerAtTime={(timeSec) => handleAddMarkerAtPlayhead(undefined, timeSec)}
        onToggleCaptionCut={(wordId) =>
          commitProject((prev) => ({
            ...prev,
            captions: prev.captions.map((w) =>
              w.id === wordId ? { ...w, cut: !w.cut } : w
            ),
          }))
        }
        onToggleCaptionCensor={(wordId) =>
          commitProject((prev) => ({
            ...prev,
            captions: prev.captions.map((w) =>
              w.id === wordId ? { ...w, censored: !w.censored } : w
            ),
          }))
        }
        onOpenClipInspector={(clipId) => {
          setSelectedClipId(clipId);
          setInspectorTab('edit');
        }}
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
        onCancelFaceTrack={handleCancelFaceTracking}
        onQuickFaceTrack={() => {
          setInspectorTab('appearance');
          void handleRunFaceTracking('active_speaker');
        }}
        isRecordingMic={isRecordingMic}
        micRecordSeconds={micRecordSeconds}
        onToggleMicRecord={() => void handleToggleMicRecord()}
        isPlaying={isPlaying}
        seekRevision={seekRevision}
        directorOverlayEnabled={directorOverlayEnabled}
        directorSceneCuts={directorSceneCuts}
        onToggleDirectorOverlay={() => setDirectorOverlayEnabled((v) => !v)}
        ocrEnabled={ocrConfig.enabled}
        ocrScanning={ocrScanning}
        onQuickScoreboardOcr={() => setDirectorPanelOpen((v) => !v)}
        onAddFocalKeyframeAtTime={(timeSec) => {
          commitProject((prev) => {
            const evaluated = evaluateCropFocalAtTime(prev.cropFrame, timeSec);
            const nextTrack = upsertCameraKeyframe(prev.cropFrame.focalTrack || [], {
              id: `kf_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              time: timeSec,
              focalX: evaluated.focalX,
              focalY: evaluated.focalY,
              targetNormX: evaluated.targetNormX ?? undefined,
              targetNormY: evaluated.targetNormY ?? undefined,
              zoom: evaluated.zoom,
              activeSpeakerId: null,
              transitionType: 'smooth',
              isSceneCut: false,
              isUserEdited: true,
              faces: [],
            });
            return {
              ...prev,
              cropFrame: {
                ...prev.cropFrame,
                focalTrack: nextTrack,
              },
            };
          });
          showToast(
            lang === 'tr'
              ? `Kadraj keyframe eklendi (${timeSec.toFixed(2)}s)`
              : `Framing keyframe added (${timeSec.toFixed(2)}s)`
          );
        }}
        onMoveFocalKeyframe={(index, nextTimeSec) => {
          commitProject((prev) => {
            const currentTrack = prev.cropFrame.focalTrack || [];
            if (index < 0 || index >= currentTrack.length) return prev;
            const moved = currentTrack.map((kf, idx) =>
              idx === index
                ? { ...kf, time: Number(Math.max(0, nextTimeSec).toFixed(3)), isUserEdited: true }
                : kf
            );
            moved.sort((a, b) => a.time - b.time);
            return {
              ...prev,
              cropFrame: {
                ...prev.cropFrame,
                focalTrack: moved,
              },
            };
          });
        }}
        onDeleteFocalKeyframe={(index) => {
          commitProject((prev) => {
            const currentTrack = prev.cropFrame.focalTrack || [];
            const nextTrack = deleteCameraKeyframeAt(currentTrack, index);
            return {
              ...prev,
              cropFrame: {
                ...prev.cropFrame,
                focalTrack: nextTrack,
              },
            };
          });
          showToast(lang === 'tr' ? 'Kadraj keyframe silindi.' : 'Framing keyframe deleted.');
        }}
      />
      </StudioErrorBoundary>

      <CommandPaletteModal
        isOpen={commandPaletteOpen}
        lang={lang}
        commands={paletteCommands}
        onClose={() => setCommandPaletteOpen(false)}
      />

      {/* Studio Modals */}
      {magicOpenMounted && (
        <Suspense fallback={null}>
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
          onRefreshOllamaModels={handleManualRefreshOllama}
          isApplying={isMagicApplying}
          lastSummary={magicSummary}
          lastError={magicError}
          onRunGemini={(prompt: string) => {
            setMagicOpen(false);
            sendToChat(prompt);
            setTimeout(() => void aiQuotaApi.refreshQuota(), 2500);
          }}
          onRunLocal={(prompt: string) => {
            setMagicOpen(false);
            sendToChat(prompt, true);
          }}
          mcpConnected={mcpConnected}
          mcpRoomId={mcpRoomId}
          mcpTokens={mcpTokens}
          latestCreatedToken={latestCreatedToken}
          isLoadingMcpTokens={isLoadingMcpTokens}
          mcpTokenError={mcpTokenError}
          onRefreshMcpTokens={refreshMcpTokens}
          onCreateMcpToken={createMcpToken}
          onRevokeMcpToken={revokeMcpToken}
          aiQuota={aiQuotaApi.quota}
        />
        </Suspense>
      )}

      {trailerOpenMounted && (
        <Suspense fallback={null}>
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
          onRefreshOllamaModels={handleManualRefreshOllama}
          sceneAnalyses={sceneAnalyses}
          isAnalyzingVideo={isAnalyzingVideo}
          onAnalyzeVideo={(mode) => void handleAnalyzeVideo(mode)}
          onGenerateChaptersFromScenes={handleGenerateChaptersFromScenes}
          generatedPlan={generatedPlan}
          isGeneratingPlan={isGeneratingPlan}
          directorError={directorError}
          onGeneratePlan={(params, useLocalOnly) =>
            void handleGenerateAutoEditPlan(params, useLocalOnly)
          }
          onApplyPlan={handleApplyAutoEditPlan}
          assets={assets}
          viralCandidates={viralCandidates}
          isScanningViral={isScanningViral}
          viralScanProgress={viralScanProgress}
          viralScanStage={viralScanStage}
          viralError={viralError}
          viralRatingsCount={viralRatingsCount}
          viralFeedback={viralFeedbackSummary}
          onImportViralPerformance={(file) => void handleImportViralPerformance(file)}
          onExportViralFeedbackTemplate={handleExportViralFeedbackTemplate}
          onClearViralFeedback={handleClearViralFeedback}
          onScanViralClips={(opts) => void handleScanViralClips(opts)}
          onRateViralClip={handleRateViralClip}
          onUpdateViralHook={handleUpdateViralHook}
          onApplyViralClip={handleApplyViralClip}
          onBuildViralReel={handleBuildViralReel}
          onPreviewSeek={(sec) => {
            handleSeek(sec);
            setTrailerOpen(false);
          }}
        />
        </Suspense>
      )}

      {exportOpenMounted && (
        <Suspense fallback={null}>
        <ExportModal
          lang={lang}
          isOpen={exportOpen}
          onClose={() => {
            setExportOpen(false);
            setExportError(null);
            setExportSuccess(null);
          }}
          project={project}
          capabilities={capabilities}
          isRendering={isRendering}
          renderProgress={renderProgress}
          renderStage={renderStage}
          exportTelemetry={exportTelemetry}
          exportError={exportError}
          exportSuccess={exportSuccess}
          onClearExportStatus={() => {
            setExportError(null);
            setExportSuccess(null);
          }}
          sourceLangCode={settings.transcriptionLang}
          translationLangCode={settings.targetTranslationLang}
          onExportVideo={(...choice) => void handleExportVideo(...choice)}
          onCancelExport={handleCancelExport}
          onChangeAspectRatio={handleChangeAspectRatio}
          onExportAudioWav={handleExportAudioWav}
          onExportFramePng={handleExportFramePng}
          onExportSrt={async (channel) => {
            const baseName = project.name.replace(/\s+/g, '_');
            const trTag = settings.targetTranslationLang || 'ceviri';
            const exportSpeakers =
              project.captionStyle.showSpeakerNames === true ? project.speakers : [];
            const srt =
              channel === 'dual'
                ? exportDualSubtitles(
                    project.captions,
                    project.translatedCaptions,
                    'srt',
                    project.captionStyle.wordsPerLine,
                    project.captionStyle.censorMode,
                    exportSpeakers
                  )
                : exportToSRT(
                    channel === 'translation' ? project.translatedCaptions : project.captions,
                    subtitleGroupingFor(project.captionStyle),
                    project.captionStyle.censorMode,
                    exportSpeakers
                  );
            const suffix =
              channel === 'translation' ? `_${trTag}` : channel === 'dual' ? `_dual_${trTag}` : '';
            await saveBlobToDisk(
              new Blob([srt], { type: 'text/plain;charset=utf-8' }),
              `${baseName}${suffix}.srt`,
              'text/plain'
            );
            showToast(
              channel === 'translation'
                ? lang === 'tr'
                  ? `Çeviri SRT (${trTag.toUpperCase()}) dışa aktarıldı.`
                  : `Translation SRT (${trTag.toUpperCase()}) exported.`
                : channel === 'dual'
                  ? lang === 'tr'
                    ? 'Çift dil SRT dışa aktarıldı.'
                    : 'Bilingual SRT exported.'
                  : lang === 'tr'
                    ? 'Transkript SRT dışa aktarıldı.'
                    : 'Transcript SRT exported.'
            );
          }}
          onExportVtt={async (channel) => {
            const baseName = project.name.replace(/\s+/g, '_');
            const trTag = settings.targetTranslationLang || 'ceviri';
            const exportSpeakers =
              project.captionStyle.showSpeakerNames === true ? project.speakers : [];
            const vtt =
              channel === 'dual'
                ? exportDualSubtitles(
                    project.captions,
                    project.translatedCaptions,
                    'vtt',
                    project.captionStyle.wordsPerLine,
                    project.captionStyle.censorMode,
                    exportSpeakers
                  )
                : exportToVTT(
                    channel === 'translation' ? project.translatedCaptions : project.captions,
                    subtitleGroupingFor(project.captionStyle),
                    project.captionStyle.censorMode,
                    exportSpeakers
                  );
            const suffix =
              channel === 'translation' ? `_${trTag}` : channel === 'dual' ? `_dual_${trTag}` : '';
            await saveBlobToDisk(
              new Blob([vtt], { type: 'text/vtt;charset=utf-8' }),
              `${baseName}${suffix}.vtt`,
              'text/vtt'
            );
            showToast(
              channel === 'translation'
                ? lang === 'tr'
                  ? `Çeviri WebVTT (${trTag.toUpperCase()}) dışa aktarıldı.`
                  : `Translation WebVTT (${trTag.toUpperCase()}) exported.`
                : channel === 'dual'
                  ? lang === 'tr'
                    ? 'Çift dil WebVTT dışa aktarıldı.'
                    : 'Bilingual WebVTT exported.'
                  : lang === 'tr'
                    ? 'Transkript WebVTT dışa aktarıldı.'
                    : 'Transcript WebVTT exported.'
            );
          }}
          onExportTxt={async (channel) => {
            const baseName = project.name.replace(/\s+/g, '_');
            const trTag = settings.targetTranslationLang || 'ceviri';
            const exportSpeakers =
              project.captionStyle.showSpeakerNames === true ? project.speakers : [];
            const txt =
              channel === 'dual'
                ? exportDualSubtitles(
                    project.captions,
                    project.translatedCaptions,
                    'txt',
                    project.captionStyle.wordsPerLine,
                    project.captionStyle.censorMode,
                    exportSpeakers
                  )
                : exportToPlainText(
                    channel === 'translation' ? project.translatedCaptions : project.captions,
                    project.captionStyle.censorMode,
                    exportSpeakers
                  );
            const suffix =
              channel === 'translation' ? `_${trTag}` : channel === 'dual' ? `_dual_${trTag}` : '';
            await saveBlobToDisk(
              new Blob([txt], { type: 'text/plain;charset=utf-8' }),
              `${baseName}${suffix}.txt`,
              'text/plain'
            );
            showToast(
              channel === 'translation'
                ? lang === 'tr'
                  ? `Çeviri TXT (${trTag.toUpperCase()}) dışa aktarıldı.`
                  : `Translation TXT (${trTag.toUpperCase()}) exported.`
                : channel === 'dual'
                  ? lang === 'tr'
                    ? 'Çift dil TXT dışa aktarıldı.'
                    : 'Bilingual TXT exported.'
                  : lang === 'tr'
                    ? 'Transkript TXT dışa aktarıldı.'
                    : 'Transcript TXT exported.'
            );
          }}
          onExportFcpxml={() => void handleExportFcpxml()}
          onExportPremiereXml={() => void handleExportPremiereXml()}
          onExportProjectJson={async () => {
            await saveBlobToDisk(
              new Blob([JSON.stringify(project, null, 2)], { type: 'application/json' }),
              `${project.name.replace(/\s+/g, '_')}.clipcut.json`,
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
        </Suspense>
      )}

      {settingsOpenMounted && (
        <Suspense fallback={null}>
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
          onRefreshOllamaModels={handleManualRefreshOllama}
          savedProjects={savedProjects}
          onLoadProject={(proj) => {
            const normalized = normalizeLoadedProject(proj, lang);
            commitProject(() => normalized);
            void hydrateProjectMediaFromVault(normalized);
            showToast(lang === 'tr' ? `Proje açıldı: ${proj.name}` : `Loaded: ${proj.name}`);
          }}
          onDeleteSavedProject={async (id) => {
            await deleteLocalProject(id);
            const list = await listLocalProjects();
            setSavedProjects(list.map((r) => normalizeLoadedProject(r, lang)));
          }}
        />
        </Suspense>
      )}

      {/* Compositor-active hidden DOM sink for HTMLVideoElement decoders (prevents Chromium off-DOM frame throttling) */}
      <div
        ref={videoSinkRef}
        aria-hidden="true"
        className="fixed left-0 top-0 w-px h-px opacity-[0.001] pointer-events-none overflow-hidden -z-10"
      />
    </div>
  );
}
