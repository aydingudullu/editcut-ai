// Fixing single lines of a finished dub. A dub is one WAV on the timeline; the
// project also keeps where each line sits in it and which voice read it, so one
// line can be read again and put back without paying for the whole dub again.
//
// All line times are on the dub file's own clock. The dub clip may since have been
// moved or cut (silence removal), so timeline times go through the edit list.
import type { CaptionWord, DubTrack, DubTrackLine, SpeakerProfile, TimelineClip } from '../types/studio';
import {
  resolveDubSegmentConfig,
  resolvedToSynthesisOptions,
  type DubbingSegment,
  type DubSegmentOverride,
  type DubSynthesisOptions,
} from './dubbingCatalog';
import { fitSpeedup, timeStretchWsola } from './dubNaturalness';
import { joinCaptionTexts } from './captionText';
import { editListForAsset, isSingleStretch, sourceToTimeline, wordsTimelineToSource } from './editList';

export const DUB_SAMPLE_RATE = 24000;
const LINE_GAP_SEC = 0.05;

export interface DubPiece {
  segment: Pick<DubbingSegment, 'startTime' | 'endTime' | 'text' | 'speakerId'>;
  samples: Float32Array;
  /** How much this audio was already sped up; the limits apply to the total. */
  speedup?: number;
  /** Audio lifted from a finished dub already has its edge fades. */
  faded?: boolean;
}

export interface DubPlacement {
  start: number;
  end: number;
  speedup: number;
}

/**
 * Lays the lines on one track. Each starts at its own time, or right after the line
 * before it when that one runs long; a line that would run into the next is sped up
 * (pitch kept), see fitSpeedup.
 */
export function assembleDubTrack(
  pieces: DubPiece[],
  sampleRate = DUB_SAMPLE_RATE
): { samples: Float32Array; placements: DubPlacement[] } {
  const placed: Array<DubPlacement & { samples: Float32Array; faded: boolean }> = [];
  let cursor = 0;
  pieces.forEach((piece, i) => {
    const start = Math.max(piece.segment.startTime, cursor);
    let samples = piece.samples;
    let speedup = piece.speedup ?? 1;
    if (samples.length === 0) {
      placed.push({ start, end: start, speedup, samples, faded: true });
      return;
    }
    const next = pieces[i + 1]?.segment;
    if (next) {
      // Judged on the line at its natural speed, so audio lifted from a dub keeps to the same limits.
      const naturalSec = (samples.length / sampleRate) * speedup;
      const factor = fitSpeedup(naturalSec, next.startTime - start - LINE_GAP_SEC) / speedup;
      if (factor > 1.005) {
        samples = timeStretchWsola(samples, factor, sampleRate);
        speedup *= factor;
      }
    }
    const end = start + samples.length / sampleRate;
    placed.push({ start, end, speedup, samples, faded: Boolean(piece.faded) });
    cursor = end + LINE_GAP_SEC;
  });

  const lastTextEnd = pieces.length > 0 ? pieces[pieces.length - 1].segment.endTime + 0.35 : 0;
  const total = Math.max(sampleRate, Math.ceil(Math.max(lastTextEnd, cursor + 0.25) * sampleRate));
  const out = new Float32Array(total);
  const fade = Math.round(sampleRate * 0.012);
  for (const p of placed) {
    const at = Math.round(p.start * sampleRate);
    const len = p.samples.length;
    for (let j = 0; j < len && at + j < total; j++) {
      let gain = 1;
      if (!p.faded) {
        if (j < fade) gain = j / fade;
        else if (j > len - fade) gain = Math.max(0, (len - j) / fade);
      }
      out[at + j] = Math.max(-0.98, Math.min(0.98, out[at + j] + p.samples[j] * gain));
    }
  }
  return { samples: out, placements: placed.map(({ start, end, speedup }) => ({ start, end, speedup })) };
}

export interface DubLineRevision {
  samples: Float32Array;
  lines: DubTrackLine[];
  /** Other lines whose place moved because the new reading is longer or shorter. */
  movedLines: number;
}

/** Puts a new reading of one line into the dub; every other line keeps its audio. */
export function replaceDubLine(args: {
  track: DubTrack;
  samples: Float32Array;
  lineId: string;
  piece: Float32Array;
  patch: Pick<DubTrackLine, 'text' | 'captionText' | 'voice' | 'take'>;
}): DubLineRevision {
  const { track, samples, lineId, piece, patch } = args;
  const sr = track.sampleRate;
  if (!track.lines.some((l) => l.id === lineId)) throw new Error('Dub line not found');
  const pieces: DubPiece[] = track.lines.map((l) =>
    l.id === lineId
      ? { segment: l, samples: piece }
      : {
          segment: l,
          samples: samples.subarray(
            Math.round(l.placedStart * sr),
            Math.round(l.placedStart * sr) + Math.round((l.placedEnd - l.placedStart) * sr)
          ),
          speedup: l.speedup,
          faded: true,
        }
  );
  const laid = assembleDubTrack(pieces, sr);
  let movedLines = 0;
  const lines = track.lines.map((l, i) => {
    const p = laid.placements[i];
    const next = { ...l, placedStart: p.start, placedEnd: p.end, speedup: p.speedup };
    if (l.id === lineId) return { ...next, ...patch };
    if (Math.abs(p.start - l.placedStart) > 0.05) movedLines += 1;
    return next;
  });
  return { samples: laid.samples, lines, movedLines };
}

/** Points the dub's clips at the corrected file. Only the piece that ran to the old end follows the new end. */
export function swapDubClips(
  clips: TimelineClip[],
  oldAssetId: string,
  next: { assetId: string; name: string; duration: number }
): TimelineClip[] {
  return clips.map((c) => {
    if (c.assetId !== oldAssetId) return c;
    const speed = Math.max(0.25, c.speed || 1);
    const ranToEnd = c.sourceOffset + c.duration * speed >= c.sourceDuration - 0.05;
    const room = Math.max(0.05, (next.duration - c.sourceOffset) / speed);
    return {
      ...c,
      assetId: next.assetId,
      name: next.name,
      sourceDuration: next.duration,
      duration: Number((ranToEnd ? room : Math.min(c.duration, room)).toFixed(3)),
    };
  });
}

/** Reads the mono 16-bit WAV this app writes for dubs, without resampling it. */
export function readMonoWav16(buffer: ArrayBuffer): { samples: Float32Array; sampleRate: number } | null {
  const view = new DataView(buffer);
  if (buffer.byteLength < 44 || view.getUint32(0) !== 0x52494646 || view.getUint32(8) !== 0x57415645) return null;
  let pos = 12;
  let sampleRate = 0;
  while (pos + 8 <= buffer.byteLength) {
    const id = view.getUint32(pos);
    const size = view.getUint32(pos + 4, true);
    const body = pos + 8;
    if (id === 0x666d7420) {
      if (view.getUint16(body, true) !== 1 || view.getUint16(body + 2, true) !== 1) return null;
      if (view.getUint16(body + 14, true) !== 16) return null;
      sampleRate = view.getUint32(body + 4, true);
    } else if (id === 0x64617461) {
      if (!sampleRate) return null;
      const n = Math.floor(Math.min(size, buffer.byteLength - body) / 2);
      const samples = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const v = view.getInt16(body + i * 2, true);
        samples[i] = v < 0 ? v / 0x8000 : v / 0x7fff;
      }
      return { samples, sampleRate };
    }
    pos = body + size + (size % 2);
  }
  return null;
}

/**
 * What the project remembers about a fresh dub. Voices repeat over many lines, so they
 * are stored once. Reference recordings stay out: they are large, and cloned speakers
 * already carry theirs in their profile.
 */
export function buildDubTrack(args: {
  assetId: string;
  source: DubTrack['source'];
  segments: DubbingSegment[];
  placements: DubPlacement[];
  options: DubSynthesisOptions[];
  /** What was read where it differs from the subtitle, and lines whose correction was kept. */
  readings?: Array<{ text: string; take: number } | undefined>;
}): DubTrack {
  const voices: DubTrack['voices'] = [];
  const keys = new Map<string, number>();
  const lines = args.segments.map((seg, i): DubTrackLine => {
    const voice = voiceIndex(voices, keys, args.options[i]);
    const p = args.placements[i];
    return {
      id: `dl_${i}`,
      text: args.readings?.[i]?.text ?? seg.text,
      captionText: seg.text,
      startTime: seg.startTime,
      endTime: seg.endTime,
      ...(seg.speakerId ? { speakerId: seg.speakerId } : {}),
      placedStart: p.start,
      placedEnd: p.end,
      speedup: p.speedup,
      voice,
      take: args.readings?.[i]?.take ?? 0,
    };
  });
  return { assetId: args.assetId, source: args.source, sampleRate: DUB_SAMPLE_RATE, voices, lines };
}

function voiceIndex(voices: DubTrack['voices'], keys: Map<string, number>, options: DubSynthesisOptions): number {
  const { refAudioBase64: _ref, ...kept } = options;
  const key = JSON.stringify(kept);
  let index = keys.get(key);
  if (index === undefined) {
    index = voices.length;
    voices.push(kept);
    keys.set(key, index);
  }
  return index;
}

/** The voice table with `options` in it, and its position. */
export function withDubVoice(
  voices: DubTrack['voices'],
  options: DubSynthesisOptions
): { voices: DubTrack['voices']; index: number } {
  const next = [...voices];
  const keys = new Map(next.map((v, i) => [JSON.stringify(v), i]));
  const index = voiceIndex(next, keys, options);
  return { voices: next, index };
}

/**
 * How to read a line again: the voice it was read with, plus what the user changed.
 * Each take uses another seed, otherwise seeded voices would return the same reading.
 */
export function dubLineOptions(args: {
  track: DubTrack;
  line: DubTrackLine;
  override?: DubSegmentOverride;
  speaker?: SpeakerProfile;
  fallbackRefAudio?: string;
  take: number;
}): DubSynthesisOptions {
  const { track, line, override, speaker, take } = args;
  const base: DubSynthesisOptions = {
    ...track.voices[line.voice],
    refAudioBase64: speaker?.cloneRefAudioBase64 || args.fallbackRefAudio,
  };
  const resolved = resolveDubSegmentConfig({
    segment: { index: 0, ...line },
    segmentOverride: override,
    autoMultiSpeaker: false,
    defaults: base,
    pools: { gemini: new Map(), edge: new Map(), openai: new Map(), eleven: new Map() },
  });
  return {
    ...resolvedToSynthesisOptions(base, resolved),
    localPitch: base.localPitch,
    localSeed:
      resolved.provider === 'clipcut_local'
        ? ((base.localSeed ?? 42) + (take - line.take) * 101) % 2 ** 31
        : base.localSeed,
  };
}

/** A new reading of one line, not on the timeline yet. */
export interface DubLineReading {
  lineId: string;
  /** The dub file it was made for; a newer dub makes the reading useless. */
  baseAssetId: string;
  text: string;
  options: DubSynthesisOptions;
  take: number;
  samples: Float32Array;
  wavBlob: Blob;
  /** How many other lines would move if it is applied. */
  movedLines: number;
}

export interface DubLineView {
  line: DubTrackLine;
  /** Where the line plays on the timeline, or null when that part was cut out. */
  timelineStart: number | null;
  timelineEnd: number | null;
  /** The subtitle text over this line now. */
  captionText: string;
  captionWordIds: string[];
  /** The subtitle was edited after this line was read. */
  stale: boolean;
}

export function joinCaptionText(words: Array<Pick<CaptionWord, 'text'>>): string {
  return joinCaptionTexts(words.map((w) => w.text)).replace(/\s+([.,!?;:])/g, '$1');
}

/** A line of the last dub the user corrected, to carry over when everything is dubbed again. */
export interface DubCorrection {
  captionText: string;
  startTime: number;
  text: string;
  take: number;
  /** The voice that read it, and the one the speaker's other lines had. */
  options: Omit<DubSynthesisOptions, 'refAudioBase64'>;
  usualOptions?: Omit<DubSynthesisOptions, 'refAudioBase64'>;
  samples: Float32Array;
  speedup: number;
}

/** The corrected lines of a dub with their audio. */
export function dubCorrections(track: DubTrack, samples: Float32Array): DubCorrection[] {
  const sr = track.sampleRate;
  return track.lines
    .filter((l) => l.take > 0)
    .map((l) => {
      const usual = track.lines.find((o) => o.take === 0 && o.speakerId === l.speakerId);
      return {
        captionText: l.captionText,
        startTime: l.startTime,
        text: l.text,
        take: l.take,
        options: track.voices[l.voice],
        usualOptions: usual ? track.voices[usual.voice] : undefined,
        samples: samples.slice(Math.round(l.placedStart * sr), Math.round(l.placedEnd * sr)),
        speedup: l.speedup,
      };
    });
}

/** The correction for each segment: same subtitle text, the closest one in time, used once. */
export function matchCorrections(
  segments: Array<Pick<DubbingSegment, 'text' | 'startTime'>>,
  corrections: DubCorrection[]
): Array<DubCorrection | undefined> {
  const out: Array<DubCorrection | undefined> = segments.map(() => undefined);
  const pairs = segments.flatMap((s, i) =>
    corrections
      .filter((c) => c.captionText === s.text)
      .map((c) => ({ i, c, distance: Math.abs(c.startTime - s.startTime) }))
  );
  const used = new Set<DubCorrection>();
  for (const { i, c } of pairs.sort((a, b) => a.distance - b.distance)) {
    if (out[i] || used.has(c)) continue;
    out[i] = c;
    used.add(c);
  }
  return out;
}

/**
 * True when the corrected audio still fits the new dub: the user has not chosen another
 * voice since. Otherwise only the corrected text is kept and read with the new voice.
 */
export function correctionVoiceStands(
  c: DubCorrection,
  next: DubSynthesisOptions
): boolean {
  const key = (o: Omit<DubSynthesisOptions, 'refAudioBase64'>) => {
    // Which voice a service reads with is in its own field; the other fields are leftovers.
    const voice =
      o.provider === 'edge' ? o.edgeVoiceId
      : o.provider === 'openai' ? o.openaiVoiceId
      : o.provider === 'elevenlabs' ? o.elevenVoiceId
      : o.provider === 'fishaudio' ? o.fishReferenceId
      : o.provider === 'gemini' ? o.voiceName
      : o.provider === 'clipcut_local' ? `${o.localPitch ?? 0}`
      : o.voiceId;
    return JSON.stringify([
      o.provider, o.model, voice, o.emotion, o.tone, o.customStyle ?? '', o.language ?? '', o.speed ?? 1,
    ]);
  };
  const wanted = key(next);
  return key(c.options) === wanted || (c.usualOptions !== undefined && key(c.usualOptions) === wanted);
}

/** The dub's lines next to the subtitle as it is now. Empty when the dub is not on the timeline. */
export function dubLineViews(track: DubTrack, clips: TimelineClip[], captions: CaptionWord[]): DubLineView[] {
  const segs = editListForAsset(clips, track.assetId);
  if (segs.length === 0) return [];
  const words = wordsTimelineToSource(
    captions.filter((w) => !w.cut && w.text.trim()),
    segs
  ).sort((a, b) => a.startTime - b.startTime);
  const byLine: CaptionWord[][] = track.lines.map(() => []);
  let at = 0;
  for (const w of words) {
    const mid = (w.startTime + w.endTime) / 2;
    while (at + 1 < track.lines.length && track.lines[at + 1].startTime <= mid) at += 1;
    byLine[at]?.push(w);
  }
  return track.lines.map((line, i) => {
    const captionText = joinCaptionText(byLine[i]);
    const start = sourceToTimeline(line.placedStart, segs);
    const end = sourceToTimeline(line.placedEnd, segs);
    return {
      line,
      timelineStart: start,
      timelineEnd: end,
      captionText,
      captionWordIds: byLine[i].map((w) => w.id),
      stale: start !== null && captionText.length > 0 && captionText !== line.captionText,
    };
  });
}

/** True when silence removal or the user has cut the dub into pieces. */
export function isDubCut(track: DubTrack, clips: TimelineClip[]): boolean {
  return !isSingleStretch(editListForAsset(clips, track.assetId));
}
