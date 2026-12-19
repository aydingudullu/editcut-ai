// Zero-latency, sample-accurate Web Audio timeline playback engine.
// Eliminates HTMLAudioElement MP4 demuxing, buffer eviction towards the end of
// long videos, and AAC packet-flush crackle/digitalization on jump-cut seams.
import type { TimelineClip } from '../types/studio';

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
        if (drift <= MAX_DRIFT_BEFORE_RESYNC_SEC) {
          existing.gain.gain.setTargetAtTime(Math.max(0, Math.min(1, finalVol)), now, 0.01);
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
      const targetGain = Math.max(0, Math.min(1, finalVol));
      const fadeIn =
        local < 0.08
          ? Math.max(MIN_SEAM_FADE_IN_SEC, Math.min(0.06, clip.audioFadeIn || MIN_SEAM_FADE_IN_SEC))
          : MIN_SEAM_FADE_IN_SEC;

      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(Math.max(0.0001, targetGain), now + fadeIn);

      source.connect(gain);
      gain.connect(ctx.destination);

      const voice: PlayingVoice = {
        clipId: clip.id,
        assetId: clip.assetId,
        source,
        gain,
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
