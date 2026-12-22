// Zero-latency, sample-accurate Web Audio timeline playback engine.
// Eliminates HTMLAudioElement MP4 demuxing, buffer eviction towards the end of
// long videos, and AAC packet-flush crackle/digitalization on jump-cut seams.
import type { TimelineClip } from '../types/studio';
import { voiceClarityIir, voiceClarityParams, type VoiceClarityMode } from './voiceClarity';

export interface ActiveWebAudioClip {
  clip: TimelineClip;
  local: number;
  finalVol: number;
  playbackRate: number;
}

interface PlayingVoice {
  clipId: string;
  assetId: string;
  source: AudioBufferSourceNode;
  gain: GainNode;
  clarity: VoiceClarityMode;
  /** AudioContext.currentTime when this voice was started. */
  ctxStartTime: number;
  /** Source-buffer offset (seconds) at ctxStartTime. */
  bufferStartOffset: number;
  /** Rate at which buffer time advances per wall second. */
  rate: number;
  /** Whether the voice has already ended naturally. */
  ended: boolean;
}

const FADE_OUT_SEC = 0.012;
const MIN_SEAM_FADE_IN_SEC = 0.014;
const MAX_DRIFT_BEFORE_RESYNC_SEC = 0.06;
/** Clip and track volume can each go up to 200%. */
const MAX_VOICE_GAIN = 4;
/** A WaveShaper only reads -1..1, so louder sound is scaled down into it. */
const SHAPER_HEADROOM = 8;

function shaperCurve(fn: (x: number) => number): Float32Array<ArrayBuffer> {
  const n = 8193;
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i++) curve[i] = fn(((2 * i) / (n - 1) - 1) * SHAPER_HEADROOM);
  return curve;
}

/** Untouched up to 0.8, then bends towards full scale instead of clipping. */
export function softLimit(x: number): number {
  const knee = 0.8;
  const level = Math.abs(x);
  if (level <= knee) return x;
  return Math.sign(x) * (knee + (1 - knee) * Math.tanh((level - knee) / (1 - knee)));
}

function createShaper(ctx: BaseAudioContext, fn: (x: number) => number): { input: AudioNode; output: AudioNode } {
  const input = ctx.createGain();
  input.gain.value = 1 / SHAPER_HEADROOM;
  const shaper = ctx.createWaveShaper();
  shaper.curve = shaperCurve(fn);
  input.connect(shaper);
  return { input, output: shaper };
}

/** The Voice Clarity filter as live nodes, matching what the export writes. */
export function createVoiceClarityChain(
  ctx: BaseAudioContext,
  mode: VoiceClarityMode | undefined
): { input: AudioNode; output: AudioNode } | null {
  const params = voiceClarityParams(mode, ctx.sampleRate);
  if (!params) return null;
  const { feedforward, feedback } = voiceClarityIir(params);
  const filter = ctx.createIIRFilter(feedforward, feedback);
  const limit = createShaper(ctx, (x) => Math.tanh(x * params.drive) / params.drive);
  filter.connect(limit.input);
  return { input: filter, output: limit.output };
}

export function getAudioOutputLatencySec(ctx: AudioContext | null): number {
  if (!ctx || ctx.state !== 'running') return 0;
  const base = Number.isFinite(ctx.baseLatency) ? ctx.baseLatency : 0;
  const out = Number.isFinite(ctx.outputLatency) ? ctx.outputLatency : 0;
  return Math.max(0, Math.min(0.22, base + out));
}

/**
 * True when an audio clip can be played directly via AudioBufferSourceNode
 * without needing pitch-preserving time-stretching (normal 1x playback).
 */
export function canUseWebAudioForClip(clip: TimelineClip, playbackRate: number): boolean {
  if (clip.reversed || clip.frozenAt != null) return false;
  const effectiveRate = (clip.speed || 1) * playbackRate;
  return Math.abs(effectiveRate - 1) < 0.01;
}

export class WebAudioTimelinePlayer {
  private voices = new Map<string, PlayingVoice>();
  private master: { ctx: AudioContext; input: AudioNode } | null = null;

  /** All voices meet here, so their sum is limited gently instead of clipping. */
  private masterInput(ctx: AudioContext): AudioNode {
    if (this.master?.ctx !== ctx) {
      const limit = createShaper(ctx, softLimit);
      limit.output.connect(ctx.destination);
      this.master = { ctx, input: limit.input };
    }
    return this.master.input;
  }

  /**
   * Synchronize playing Web Audio voices with the current timeline time.
   * Returns the set of `assetId`s actively handled by Web Audio on this tick
   * (their fallback HTMLAudioElements should stay paused & muted).
   */
  sync(
    ctx: AudioContext | null,
    activeClips: ActiveWebAudioClip[],
    getBuffer: (assetId: string) => AudioBuffer | undefined
  ): Set<string> {
    const handledAssets = new Set<string>();
    if (!ctx || ctx.state === 'closed') {
      this.stopAll(ctx);
      return handledAssets;
    }

    const now = ctx.currentTime;
    const desiredClipIds = new Set<string>();

    for (const item of activeClips) {
      const { clip, local, finalVol, playbackRate } = item;
      if (!canUseWebAudioForClip(clip, playbackRate)) continue;
      const buffer = getBuffer(clip.assetId);
      if (!buffer) continue;

      handledAssets.add(clip.assetId);
      desiredClipIds.add(clip.id);

      const rate = (clip.speed || 1) * playbackRate;
      const targetOffset = clip.sourceOffset + local * (clip.speed || 1);
      if (targetOffset < 0 || targetOffset >= buffer.duration - 0.01) {
        this.stopVoice(clip.id, now);
        continue;
      }

      const existing = this.voices.get(clip.id);
      if (existing && !existing.ended) {
        const expectedBufPos = existing.bufferStartOffset + (now - existing.ctxStartTime) * existing.rate;
        const drift = Math.abs(expectedBufPos - targetOffset);
        if (drift <= MAX_DRIFT_BEFORE_RESYNC_SEC && existing.clarity === (clip.speechEnhance ?? 'off')) {
          existing.gain.gain.setTargetAtTime(Math.max(0, Math.min(MAX_VOICE_GAIN, finalVol)), now, 0.01);
          continue;
        }
        // User scrubbed or jumped inside the same clip -> cleanly restart at new offset
        this.stopVoice(clip.id, now);
      }

      const remainingClipSec = Math.max(0.02, clip.duration - local);
      const remainingBufSec = Math.max(0.02, buffer.duration - targetOffset);
      const playDur = Math.min(remainingClipSec * (clip.speed || 1), remainingBufSec);

      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.playbackRate.value = rate;

      const gain = ctx.createGain();
      const targetGain = Math.max(0, Math.min(MAX_VOICE_GAIN, finalVol));
      const fadeIn =
        local < 0.08 && clip.audioFadeInFrom === undefined
          ? Math.max(MIN_SEAM_FADE_IN_SEC, Math.min(0.06, clip.audioFadeIn || MIN_SEAM_FADE_IN_SEC))
          : MIN_SEAM_FADE_IN_SEC;

      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(Math.max(0.0001, targetGain), now + fadeIn);

      const chain = createVoiceClarityChain(ctx, clip.speechEnhance);
      if (chain) {
        source.connect(chain.input);
        chain.output.connect(gain);
      } else {
        source.connect(gain);
      }
      gain.connect(this.masterInput(ctx));

      const voice: PlayingVoice = {
        clipId: clip.id,
        assetId: clip.assetId,
        source,
        gain,
        clarity: clip.speechEnhance ?? 'off',
        ctxStartTime: now,
        bufferStartOffset: targetOffset,
        rate,
        ended: false,
      };
      source.onended = () => {
        voice.ended = true;
        if (this.voices.get(clip.id) === voice) {
          this.voices.delete(clip.id);
        }
        try {
          source.disconnect();
          gain.disconnect();
        } catch {
          // ignore
        }
      };

      this.voices.set(clip.id, voice);
      try {
        source.start(now, targetOffset, playDur + 0.02);
      } catch {
        voice.ended = true;
        this.voices.delete(clip.id);
      }
    }

    // Fade out and stop any voices whose clips are no longer active
    for (const [clipId] of [...this.voices.entries()]) {
      if (!desiredClipIds.has(clipId)) {
        this.stopVoice(clipId, now);
      }
    }

    return handledAssets;
  }

  private stopVoice(clipId: string, now: number): void {
    const voice = this.voices.get(clipId);
    if (!voice) return;
    this.voices.delete(clipId);
    if (voice.ended) return;
    voice.ended = true;
    try {
      voice.gain.gain.cancelScheduledValues(now);
      voice.gain.gain.setValueAtTime(Math.max(0.0001, voice.gain.gain.value), now);
      voice.gain.gain.linearRampToValueAtTime(0.0001, now + FADE_OUT_SEC);
      voice.source.stop(now + FADE_OUT_SEC + 0.005);
    } catch {
      try {
        voice.source.stop();
      } catch {
        // ignore
      }
    }
  }

  /**
   * Returns the exact source-buffer timestamp (seconds) currently reaching the
   * user's speakers for an actively playing clip (compensating for AudioContext
   * baseLatency + outputLatency). Returns null if the clip is not playing via Web Audio.
   */
  getAudibleSourceOffset(ctx: AudioContext | null, clipId: string): number | null {
    if (!ctx || ctx.state !== 'running') return null;
    const voice = this.voices.get(clipId);
    if (!voice || voice.ended) return null;
    const latency = getAudioOutputLatencySec(ctx);
    const elapsed = Math.max(0, ctx.currentTime - voice.ctxStartTime - latency);
    return voice.bufferStartOffset + elapsed * voice.rate;
  }

  stopAll(ctx: AudioContext | null): void {
    const now = ctx && ctx.state !== 'closed' ? ctx.currentTime : 0;
    for (const clipId of [...this.voices.keys()]) {
      this.stopVoice(clipId, now);
    }
  }
}
