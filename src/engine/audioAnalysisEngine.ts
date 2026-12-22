import { CaptionStyle, CaptionWord, DubTrack, MediaAsset, TimelineClip, TimelineTrack } from '../types/studio';
import { trackBeats } from './beatTracker';
import { clipFadeGain } from './audioMixTools';
import { dubAwareVolume, dubSpeechWindows } from './dubMix';
import { voiceClarityParams } from './voiceClarity';

// Web Audio Beat Onset Detector for ClipCut "Cut to the Beat"
// Beat times are positions in the file. Empty when it has no clear beat.
export async function detectBeatsFromBlob(blob: Blob): Promise<{ bpm: number; beatTimes: number[] }> {
  const arr = await blob.arrayBuffer();
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new Ctx();
  const audioBuffer = await ctx.decodeAudioData(arr.slice(0));
  await ctx.close();

  const mono = new Float32Array(audioBuffer.getChannelData(0));
  if (audioBuffer.numberOfChannels > 1) {
    const other = audioBuffer.getChannelData(1);
    for (let i = 0; i < mono.length; i++) mono[i] = (mono[i] + other[i]) / 2;
  }
  return trackBeats(mono, audioBuffer.sampleRate);
}

// Offline Stereo PCM Audio + ClipCut Bleep Mixer (used by WebCodecs MP4 Export & Audio-Only WAV Export)
export async function mixTimelineAudioToStereoPcm(params: {
  startSec: number;
  endSec: number;
  sampleRate?: number;
  tracks: TimelineTrack[];
  clips: TimelineClip[];
  assets: Map<string, MediaAsset>;
  captions: CaptionWord[];
  captionStyle: CaptionStyle;
  targetLufs: -23 | -16 | -14;
  /** Lets clips a dub ducked come back up between the dubbed lines. */
  dubTrack?: DubTrack;
}): Promise<{ left: Float32Array; right: Float32Array; sampleRate: number }> {
  const {
    startSec,
    endSec,
    sampleRate = 48000,
    tracks,
    clips,
    assets,
    captions,
    captionStyle,
    targetLufs,
    dubTrack,
  } = params;
  const dubWindows = dubSpeechWindows(clips, dubTrack);

  const duration = Math.max(0.2, endSec - startSec);
  const totalSamples = Math.ceil(duration * sampleRate);
  const left = new Float32Array(totalSamples);
  const right = new Float32Array(totalSamples);

  const soloTracks = tracks.filter((tr) => tr.solo);
  const decodedCache = new Map<string, AudioBuffer>();

  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const decodeCtx = new Ctx({ sampleRate });

  try {
    for (const clip of clips) {
      if (clip.audioMuted || clip.type === 'image' || clip.type === 'text' || clip.type === 'solid') {
        continue;
      }
      const track = tracks.find((tr) => tr.id === clip.trackId);
      if (!track || track.muted || (soloTracks.length > 0 && !track.solo)) continue;
      if (clip.startTime + clip.duration <= startSec || clip.startTime >= endSec) continue;

      const asset = assets.get(clip.assetId);
      if (!asset?.file) continue;

      let buf = decodedCache.get(asset.id);
      if (!buf) {
        try {
          const ab = await asset.file.arrayBuffer();
          buf = await decodeCtx.decodeAudioData(ab.slice(0));
          decodedCache.set(asset.id, buf);
        } catch {
          continue;
        }
      }

      const srcL = buf.getChannelData(0);
      const srcR = buf.numberOfChannels > 1 ? buf.getChannelData(1) : srcL;
      const srcRate = buf.sampleRate;
      const ducked = clip.preDubVolume !== undefined;
      let baseGain = track.volume * clip.volume;
      const panL = Math.min(1, 1 - Math.max(0, track.pan));
      const panR = Math.min(1, 1 + Math.min(0, track.pan));

      const overlapStart = Math.max(startSec, clip.startTime);
      const overlapEnd = Math.min(endSec, clip.startTime + clip.duration);
      const outStartIdx = Math.floor((overlapStart - startSec) * sampleRate);
      const outEndIdx = Math.min(totalSamples, Math.floor((overlapEnd - startSec) * sampleRate));

      const clarity = voiceClarityParams(clip.speechEnhance, sampleRate);
      const fades = clip.audioFadeIn > 0 || clip.audioFadeOut > 0;
      let hpPrevInL = 0;
      let hpPrevOutL = 0;
      let hpPrevInR = 0;
      let hpPrevOutR = 0;
      let lpPresL = 0;
      let lpPresR = 0;

      for (let i = outStartIdx; i < outEndIdx; i++) {
        const timelineT = startSec + i / sampleRate;
        const localT = timelineT - clip.startTime;

        // Every 128 samples (under 3 ms) is smooth enough for a 0.3 s ramp.
        if (ducked && (i - outStartIdx) % 128 === 0) {
          baseGain = track.volume * dubAwareVolume(clip, timelineT, dubWindows);
        }
        let env = baseGain;
        if (fades) env *= clipFadeGain(clip, localT);

        const srcT = clip.reversed
          ? Math.max(0, clip.sourceOffset + (clip.duration - localT) * clip.speed)
          : clip.sourceOffset + localT * clip.speed;
        const srcIdx = Math.floor(srcT * srcRate);
        if (srcIdx >= 0 && srcIdx < srcL.length) {
          let sL = srcL[srcIdx];
          let sR = srcR[srcIdx];
          if (clarity) {
            const { lowCut, presenceSplit, presenceGain, drive } = clarity;
            const hpL = lowCut * (hpPrevOutL + sL - hpPrevInL);
            hpPrevInL = sL;
            hpPrevOutL = hpL;
            const hpR = lowCut * (hpPrevOutR + sR - hpPrevInR);
            hpPrevInR = sR;
            hpPrevOutR = hpR;

            lpPresL = presenceSplit * lpPresL + (1 - presenceSplit) * hpL;
            lpPresR = presenceSplit * lpPresR + (1 - presenceSplit) * hpR;
            const highL = hpL - lpPresL;
            const highR = hpR - lpPresR;

            sL = Math.tanh((hpL + highL * presenceGain) * drive) / drive;
            sR = Math.tanh((hpR + highR * presenceGain) * drive) / drive;
          }
          left[i] += sL * env * panL;
          right[i] += sR * env * panR;
        }
      }
    }
  } finally {
    await decodeCtx.close();
  }

  // Apply Harfiyen Bleep Audio Censoring directly into the mixed PCM
  if (captionStyle.bleepAudioEnabled) {
    const censoredWords = captions.filter((w) => w.censored);
    for (const w of censoredWords) {
      const bStart = Math.max(startSec, w.startTime);
      const bEnd = Math.min(endSec, w.endTime);
      if (bEnd <= bStart) continue;
      const idxStart = Math.floor((bStart - startSec) * sampleRate);
      const idxEnd = Math.min(totalSamples, Math.floor((bEnd - startSec) * sampleRate));
      const freq = captionStyle.bleepSoundType === 'soft' ? 440 : captionStyle.bleepFrequency;

      for (let i = idxStart; i < idxEnd; i++) {
        const tSec = (i - idxStart) / sampleRate;
        const fade = Math.min(1, (i - idxStart) / 240, (idxEnd - i) / 240);
        if (captionStyle.bleepSoundType === 'mute') {
          left[i] = 0;
          right[i] = 0;
        } else {
          const amp = captionStyle.bleepSoundType === 'soft' ? 0.16 : 0.24;
          const tone = Math.sin(2 * Math.PI * freq * tSec) * amp * fade;
          left[i] = tone;
          right[i] = tone;
        }
      }
    }
  }

  // Target LUFS / RMS loudness normalization pass with soft peak limiter
  let sumSq = 0;
  for (let i = 0; i < totalSamples; i += 4) {
    const mono = (left[i] + right[i]) * 0.5;
    sumSq += mono * mono;
  }
  const rms = Math.sqrt(sumSq / Math.max(1, totalSamples / 4));
  if (rms > 0.001) {
    const currentDb = 20 * Math.log10(rms);
    const gainDb = Math.max(-12, Math.min(12, targetLufs - currentDb));
    const gainLin = Math.pow(10, gainDb / 20);
    for (let i = 0; i < totalSamples; i++) {
      left[i] = Math.tanh(left[i] * gainLin);
      right[i] = Math.tanh(right[i] * gainLin);
    }
  }

  return { left, right, sampleRate };
}

export function encodeStereoPcmToWavBlob(
  left: Float32Array,
  right: Float32Array,
  sampleRate: number
): Blob {
  const numSamples = left.length;
  const dataSize = numSamples * 4; // 2 channels * 16-bit
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 2, true); // stereo
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 4, true);
  view.setUint16(32, 4, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const l = Math.max(-1, Math.min(1, left[i]));
    const r = Math.max(-1, Math.min(1, right[i]));
    view.setInt16(offset, l < 0 ? l * 0x8000 : l * 0x7fff, true);
    view.setInt16(offset + 2, r < 0 ? r * 0x8000 : r * 0x7fff, true);
    offset += 4;
  }

  return new Blob([buffer], { type: 'audio/wav' });
}
