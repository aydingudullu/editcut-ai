import {
  DEFAULT_CAPTION_STYLE,
  DEFAULT_CROP_FRAME,
  DubTrack,
  Language,
  ProjectState,
  SMOOTHING_PRESET_PARAMS,
  TimelineTrack,
} from '../types/studio';
import { sanitizeCaptionEffects } from '../engine/captionStyleV2';

export const INITIAL_TRACKS: TimelineTrack[] = [
  { id: 'V2', name: 'Overlay', type: 'video', muted: false, solo: false, locked: false, hidden: false, volume: 1, pan: 0 },
  { id: 'V1', name: 'Video', type: 'video', muted: false, solo: false, locked: false, hidden: false, volume: 1, pan: 0 },
  { id: 'A1', name: 'Ses 1', type: 'audio', muted: false, solo: false, locked: false, hidden: false, volume: 1, pan: 0 },
  { id: 'A2', name: 'Müzik', type: 'audio', muted: false, solo: false, locked: false, hidden: false, volume: 0.75, pan: 0 },
  { id: 'T1', name: 'Transkript', type: 'caption', muted: false, solo: false, locked: false, hidden: false, volume: 1, pan: 0 },
  { id: 'T2', name: 'Çeviri', type: 'translation', muted: false, solo: false, locked: false, hidden: false, volume: 1, pan: 0 },
];

export function createEmptyProject(lang: Language): ProjectState {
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

function isDubTrack(v: unknown): v is DubTrack {
  const t = v as DubTrack | undefined;
  return Boolean(
    t &&
      typeof t.assetId === 'string' &&
      typeof t.sampleRate === 'number' &&
      Array.isArray(t.voices) &&
      Array.isArray(t.lines) &&
      t.lines.every((l) => typeof l?.text === 'string' && Boolean(t.voices[l.voice]))
  );
}

export function normalizeLoadedProject(raw: Partial<ProjectState>, lang: Language): ProjectState {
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
      effects: sanitizeCaptionEffects(raw.captionStyle?.effects),
    },
    tracks: loadedTracks,
    clips: Array.isArray(raw.clips) ? raw.clips : [],
    captions: Array.isArray(raw.captions) ? raw.captions : [],
    translatedCaptions: Array.isArray(raw.translatedCaptions) ? raw.translatedCaptions : [],
    speakers: Array.isArray(raw.speakers)
      ? raw.speakers.map((sp) => {
          const provider = (sp as { dubProvider?: string }).dubProvider;
          if (provider === 'harfiyen_local') return { ...sp, dubProvider: 'clipcut_local' };
          // OpenAI closed its speech models on 2027-01-06: back to "auto", so the panel's voice is used.
          if (provider === 'openai') {
            return { ...sp, dubProvider: undefined, dubVoiceId: undefined, dubVoiceName: undefined };
          }
          return sp;
        })
      : [],
    logoOverlay: raw.logoOverlay,
    dubTrack: isDubTrack(raw.dubTrack) ? raw.dubTrack : undefined,
    matchScorebug: raw.matchScorebug,
    directorSceneCuts: Array.isArray(raw.directorSceneCuts) ? raw.directorSceneCuts : [],
  };
}
