import {
  DEFAULT_COLOR_GRADE,
  DEFAULT_TRANSFORM,
  type CaptionWord,
  type Language,
  type MediaAsset,
  type ProjectState,
  type TimelineClip,
  type TimelineTrack,
} from '../types/studio';
import { encodeStereoPcmToWavBlob } from './audioAnalysisEngine';

export type ViralSfxCategory = 'transition' | 'pop' | 'impact' | 'ui' | 'meme' | 'music';

export interface ViralSfxPreset {
  id: string;
  category: ViralSfxCategory;
  nameTr: string;
  nameEn: string;
  descTr: string;
  descEn: string;
  durationSec: number;
  /** Offset from start where the perceptual peak/hit occurs (aligned onto cut seams). */
  anchorSec: number;
  defaultVolume: number;
  accentHex: string;
  /** Real internet-sourced sound metadata (Archive.org live catalog & search). */
  source?: 'archive' | 'builtin';
  streamUrl?: string;
  downloads?: number;
  identifier?: string;
  fileName?: string;
  tags?: string[];
}

export const VIRAL_SFX_PRESETS: ViralSfxPreset[] = [
  {
    id: 'whoosh_clean',
    category: 'transition',
    nameTr: 'Temiz Whoosh',
    nameEn: 'Clean Whoosh',
    descTr: 'Klasik Reels & Shorts kesim geçişi',
    descEn: 'Classic smooth cut transition sweep',
    durationSec: 0.44,
    anchorSec: 0.2,
    defaultVolume: 0.72,
    accentHex: '#38BDF8',
  },
  {
    id: 'whoosh_fast',
    category: 'transition',
    nameTr: 'Hızlı Whip Swish',
    nameEn: 'Fast Whip Swish',
    descTr: 'Sıkı jump-cut ve hızlı sahne geçişi',
    descEn: 'Snappy whip pan for rapid jump cuts',
    durationSec: 0.24,
    anchorSec: 0.11,
    defaultVolume: 0.75,
    accentHex: '#06B6D4',
  },
  {
    id: 'pop_bubble',
    category: 'pop',
    nameTr: 'Kelime Pop',
    nameEn: 'Caption Pop',
    descTr: 'Altyazı vurgusu ve emoji çıkışı için',
    descEn: 'Crisp bubble pop for keywords & emojis',
    durationSec: 0.16,
    anchorSec: 0.025,
    defaultVolume: 0.68,
    accentHex: '#FACC15',
  },
  {
    id: 'ding_spark',
    category: 'pop',
    nameTr: 'Parlak Zil (Ding)',
    nameEn: 'Bright Ding',
    descTr: 'İpucu, rakam ve önemli anlar için',
    descEn: 'Clean bell ping for tips & stats',
    durationSec: 0.62,
    anchorSec: 0.02,
    defaultVolume: 0.62,
    accentHex: '#22C55E',
  },
  {
    id: 'riser_tension',
    category: 'impact',
    nameTr: 'Gerilim Riser',
    nameEn: 'Tension Riser',
    descTr: 'Büyük kesim veya kanca öncesi yükseliş',
    descEn: 'Ascending swell leading into a cut',
    durationSec: 1.08,
    anchorSec: 0.98,
    defaultVolume: 0.65,
    accentHex: '#A855F7',
  },
  {
    id: 'bass_drop',
    category: 'impact',
    nameTr: 'Sub Bas Vuruşu',
    nameEn: 'Sub Bass Hit',
    descTr: 'Açılış kancası ve başlık vurgusu',
    descEn: 'Deep 808 punch for hooks & slams',
    durationSec: 0.68,
    anchorSec: 0.03,
    defaultVolume: 0.78,
    accentHex: '#EF4444',
  },
  {
    id: 'glitch_hit',
    category: 'transition',
    nameTr: 'Dijital Glitch',
    nameEn: 'Digital Glitch',
    descTr: 'Modern teknoloji & hızlı ritim geçişi',
    descEn: 'Crisp digital micro-stutter hit',
    durationSec: 0.26,
    anchorSec: 0.05,
    defaultVolume: 0.65,
    accentHex: '#F472B6',
  },
  {
    id: 'shutter_snap',
    category: 'pop',
    nameTr: 'Kamera Deklanşör',
    nameEn: 'Camera Shutter',
    descTr: 'Dondurma kare ve ekran görüntüsü',
    descEn: 'Sharp mechanical click for freeze shots',
    durationSec: 0.18,
    anchorSec: 0.025,
    defaultVolume: 0.72,
    accentHex: '#FB923C',
  },
  {
    id: 'chime_reveal',
    category: 'impact',
    nameTr: 'Parlak Açılış',
    nameEn: 'Sparkle Reveal',
    descTr: 'Öncesi/sonrası ve madde geçişleri',
    descEn: 'Bright ascending triad for reveals',
    durationSec: 0.58,
    anchorSec: 0.06,
    defaultVolume: 0.6,
    accentHex: '#E5A93C',
  },
  {
    id: 'lofi_pulse_bed',
    category: 'music',
    nameTr: 'Lo-Fi Ritim (Müzik)',
    nameEn: 'Lo-Fi Pulse Bed',
    descTr: 'Konuşma altı sıcak 12 sn arka plan',
    descEn: 'Warm 12s background beat for voice',
    durationSec: 12.0,
    anchorSec: 0,
    defaultVolume: 0.45,
    accentHex: '#2FB37E',
  },
  {
    id: 'upbeat_tech_bed',
    category: 'music',
    nameTr: 'Enerjik Shorts (Müzik)',
    nameEn: 'Upbeat Shorts Bed',
    descTr: 'Hızlı tempolu 12 sn modern arka plan',
    descEn: 'Clean 12s driving pulse for Shorts',
    durationSec: 12.0,
    anchorSec: 0,
    defaultVolume: 0.42,
    accentHex: '#3B82F6',
  },
];

export interface VoiceClarityPresetSpec {
  id: 'off' | 'studio' | 'podcast' | 'broadcast';
  labelTr: string;
  labelEn: string;
  descTr: string;
  descEn: string;
  lufs: -14 | -16 | -23;
}

export const VOICE_CLARITY_PRESETS: VoiceClarityPresetSpec[] = [
  {
    id: 'studio',
    labelTr: 'Stüdyo Net',
    labelEn: 'Studio Crisp',
    descTr: 'Reels/Shorts için parlak ve temiz ses (-14 LUFS)',
    descEn: 'Bright punchy vocal clarity for Reels (-14 LUFS)',
    lufs: -14,
  },
  {
    id: 'podcast',
    labelTr: 'Podcast Sıcak',
    labelEn: 'Warm Podcast',
    descTr: 'Dolgun ve dengeli konuşma tonu (-16 LUFS)',
    descEn: 'Rich balanced speaking presence (-16 LUFS)',
    lufs: -16,
  },
  {
    id: 'broadcast',
    labelTr: 'Yayın Standardı',
    labelEn: 'Broadcast',
    descTr: 'Doğal dinamikli temiz yayın seviyesi (-23 LUFS)',
    descEn: 'Clean natural broadcast headroom (-23 LUFS)',
    lufs: -23,
  },
  {
    id: 'off',
    labelTr: 'Doğal (Kapalı)',
    labelEn: 'Original (Off)',
    descTr: 'İşlenmemiş orijinal klip sesi',
    descEn: 'Unprocessed original clip audio',
    lufs: -14,
  },
];

export interface SynthesizedSfx {
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
  durationSec: number;
  waveform: number[];
}

/** Deterministic fast PRNG so synthesized SFX are 100% reproducible across renders & tests. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function computeWaveformPeaks(left: Float32Array, right: Float32Array, buckets = 48): number[] {
  const len = left.length;
  if (len === 0) return new Array(buckets).fill(0);
  const step = Math.max(1, Math.floor(len / buckets));
  const peaks: number[] = [];
  let maxPeak = 0.001;
  for (let b = 0; b < buckets; b++) {
    const s = b * step;
    const e = Math.min(len, s + step);
    let pk = 0;
    for (let i = s; i < e; i++) {
      const v = Math.max(Math.abs(left[i]), Math.abs(right[i]));
      if (v > pk) pk = v;
    }
    peaks.push(pk);
    if (pk > maxPeak) maxPeak = pk;
  }
  return peaks.map((p) => Number((p / maxPeak).toFixed(3)));
}

/**
 * Procedurally synthesize stereo 44.1 kHz PCM for any built-in viral SFX or beat bed.
 * Runs synchronously in both browser and Node/Vitest with zero network fetches.
 */
export function synthesizeSfxPcm(sfxId: string, sampleRate = 44100): SynthesizedSfx {
  const preset = VIRAL_SFX_PRESETS.find((p) => p.id === sfxId) ?? VIRAL_SFX_PRESETS[0];
  const durationSec = preset.durationSec;
  const totalSamples = Math.max(1, Math.round(durationSec * sampleRate));
  const left = new Float32Array(totalSamples);
  const right = new Float32Array(totalSamples);

  // Seed uniquely by preset ID
  let seed = 2166136261;
  for (let i = 0; i < preset.id.length; i++) {
    seed = Math.imul(seed ^ preset.id.charCodeAt(i), 16777619);
  }
  const rand = mulberry32(seed);

  if (preset.id === 'whoosh_clean' || preset.id === 'whoosh_fast') {
    const isFast = preset.id === 'whoosh_fast';
    let lpL = 0;
    let bpL = 0;
    let lpR = 0;
    let bpR = 0;
    const peakPos = preset.anchorSec / durationSec;
    for (let i = 0; i < totalSamples; i++) {
      const p = i / totalSamples;
      // Bell-shaped envelope peaking right at anchorSec
      const env =
        p < peakPos
          ? Math.pow(p / Math.max(0.01, peakPos), isFast ? 1.6 : 1.9)
          : Math.pow(Math.max(0, (1 - p) / Math.max(0.01, 1 - peakPos)), isFast ? 2.1 : 1.7);

      // Swept resonant bandpass center frequency (260Hz -> peak -> 380Hz)
      const peakFreq = isFast ? 4600 : 3200;
      const fc = 260 + (peakFreq - 260) * Math.sin(Math.PI * Math.pow(p, 0.85));
      const f = Math.min(0.45, (2 * Math.sin((Math.PI * fc) / sampleRate)));
      const q = isFast ? 0.58 : 0.48;

      const nL = rand() * 2 - 1;
      const nR = rand() * 2 - 1;
      const hpL = nL - lpL - q * bpL;
      bpL += f * hpL;
      lpL += f * bpL;

      const hpR = nR - lpR - q * bpR;
      bpR += f * hpR;
      lpR += f * bpR;

      // Subtle low body sweep + stereo pan motion left -> right
      const t = i / sampleRate;
      const body = Math.sin(2 * Math.PI * (95 + 140 * Math.sin(Math.PI * p)) * t) * 0.22;
      const pan = 0.5 + 0.34 * (p * 2 - 1);
      const gainL = Math.cos(pan * Math.PI * 0.5);
      const gainR = Math.sin(pan * Math.PI * 0.5);

      left[i] = (bpL * 0.88 + body) * env * gainL * 1.35;
      right[i] = (bpR * 0.88 + body) * env * gainR * 1.35;
    }
  } else if (preset.id === 'pop_bubble') {
    let phase = 0;
    for (let i = 0; i < totalSamples; i++) {
      const t = i / sampleRate;
      const p = i / totalSamples;
      const env = Math.min(1, t / 0.004) * Math.exp(-t * 26);
      const freq = 230 + 620 * Math.pow(p, 0.55);
      phase += (2 * Math.PI * freq) / sampleRate;
      const sig = Math.sin(phase) * 0.85 + Math.sin(phase * 2) * 0.22 * Math.exp(-t * 45);
      left[i] = sig * env;
      right[i] = sig * env;
    }
  } else if (preset.id === 'ding_spark') {
    const f0 = 1318.51; // E6
    for (let i = 0; i < totalSamples; i++) {
      const t = i / sampleRate;
      const attack = Math.min(1, t / 0.003);
      const h1 = Math.sin(2 * Math.PI * f0 * t) * Math.exp(-t * 5.2);
      const h2 = Math.sin(2 * Math.PI * f0 * 2.0 * t) * 0.42 * Math.exp(-t * 9.5);
      const h3 = Math.sin(2 * Math.PI * f0 * 3.01 * t) * 0.22 * Math.exp(-t * 15);
      const click = (rand() * 2 - 1) * 0.14 * Math.exp(-t * 180);
      const sig = (h1 + h2 + h3 + click) * attack * 0.65;
      left[i] = sig;
      right[i] = sig * (0.96 + 0.04 * Math.sin(2 * Math.PI * 6 * t));
    }
  } else if (preset.id === 'riser_tension') {
    let phase1 = 0;
    let phase2 = 0;
    let lp = 0;
    let bp = 0;
    for (let i = 0; i < totalSamples; i++) {
      const p = i / totalSamples;
      const fadeOut = p > 0.93 ? Math.max(0, (1 - p) / 0.07) : 1;
      const env = Math.pow(p, 1.8) * fadeOut;
      const freq = 110 * Math.pow(8, p); // 110Hz -> 880Hz
      phase1 += (2 * Math.PI * freq) / sampleRate;
      phase2 += (2 * Math.PI * freq * 1.498) / sampleRate;

      const fc = 300 + 5200 * Math.pow(p, 2.1);
      const f = Math.min(0.45, (2 * Math.sin((Math.PI * fc) / sampleRate)));
      const noise = rand() * 2 - 1;
      const hp = noise - lp - 0.35 * bp;
      bp += f * hp;
      lp += f * bp;

      const tone = (Math.sin(phase1) * 0.55 + Math.sin(phase2) * 0.3) * 0.55;
      const shimmer = 0.85 + 0.15 * Math.sin(2 * Math.PI * (4 + 14 * p) * (i / sampleRate));
      left[i] = (tone + bp * 0.68) * env * shimmer;
      right[i] = (tone * 0.95 + bp * 0.72) * env * (1.7 - shimmer);
    }
  } else if (preset.id === 'bass_drop') {
    let phase = 0;
    for (let i = 0; i < totalSamples; i++) {
      const t = i / sampleRate;
      const attack = Math.min(1, t / 0.005);
      const env = attack * Math.exp(-t * 4.4);
      const freq = 36 + 115 * Math.exp(-t * 14);
      phase += (2 * Math.PI * freq) / sampleRate;
      const sub = Math.tanh(Math.sin(phase) * 1.65);
      const punch = (rand() * 2 - 1) * 0.35 * Math.exp(-t * 95);
      const sig = (sub * 0.88 + punch) * env;
      left[i] = sig;
      right[i] = sig;
    }
  } else if (preset.id === 'glitch_hit') {
    let holdL = 0;
    let holdR = 0;
    let phase = 0;
    for (let i = 0; i < totalSamples; i++) {
      const t = i / sampleRate;
      const p = i / totalSamples;
      const gate = Math.sin(p * Math.PI * 7) > -0.25 ? 1 : 0.15;
      const env = Math.min(1, t / 0.002) * Math.exp(-t * 11) * gate;
      const stepN = 6 + Math.floor(p * 18);
      if (i % stepN === 0) {
        holdL = (rand() * 2 - 1) * 0.75;
        holdR = (rand() * 2 - 1) * 0.75;
      }
      const freq = 420 + ((Math.floor(p * 8) * 310) % 1400);
      phase += (2 * Math.PI * freq) / sampleRate;
      const sq = Math.sin(phase) >= 0 ? 0.38 : -0.38;
      left[i] = (holdL + sq) * env;
      right[i] = (holdR - sq * 0.85) * env;
    }
  } else if (preset.id === 'shutter_snap') {
    for (let i = 0; i < totalSamples; i++) {
      const t = i / sampleRate;
      const c1 = Math.exp(-t * 170) * (rand() * 2 - 1);
      const t2 = Math.max(0, t - 0.048);
      const c2 = t >= 0.048 ? Math.exp(-t2 * 140) * (rand() * 2 - 1) * 0.8 : 0;
      const ring = Math.sin(2 * Math.PI * 2450 * t) * 0.18 * Math.exp(-t * 48);
      const sig = (c1 + c2 + ring) * 0.85;
      left[i] = sig;
      right[i] = sig;
    }
  } else if (preset.id === 'chime_reveal') {
    const notes = [523.25, 659.25, 783.99, 1046.5]; // C5 E5 G5 C6
    for (let i = 0; i < totalSamples; i++) {
      const t = i / sampleRate;
      let sumL = 0;
      let sumR = 0;
      for (let n = 0; n < notes.length; n++) {
        const nt = t - n * 0.055;
        if (nt < 0) continue;
        const env = Math.min(1, nt / 0.005) * Math.exp(-nt * 6.2);
        const s =
          (Math.sin(2 * Math.PI * notes[n] * nt) * 0.75 +
            Math.sin(2 * Math.PI * notes[n] * 2 * nt) * 0.25) *
          env;
        const pan = 0.28 + (n / (notes.length - 1)) * 0.44;
        sumL += s * (1 - pan) * 0.65;
        sumR += s * pan * 0.65;
      }
      left[i] = sumL;
      right[i] = sumR;
    }
  } else if (preset.id === 'lofi_pulse_bed' || preset.id === 'upbeat_tech_bed') {
    const isUpbeat = preset.id === 'upbeat_tech_bed';
    const bpm = isUpbeat ? 120 : 88;
    const beatSec = 60 / bpm;
    // Warm progression chords (Hz)
    const chords = isUpbeat
      ? [
          [220.0, 261.63, 329.63, 392.0], // Am7
          [174.61, 220.0, 261.63, 329.63], // Fmaj7
          [261.63, 329.63, 392.0, 493.88], // Cmaj7
          [196.0, 246.94, 293.66, 392.0], // G6
        ]
      : [
          [196.0, 246.94, 293.66, 369.99], // Gmaj7
          [164.81, 196.0, 246.94, 293.66], // Em7
          [130.81, 164.81, 196.0, 246.94], // Cmaj7
          [146.83, 185.0, 220.0, 261.63], // D7
        ];

    for (let i = 0; i < totalSamples; i++) {
      const t = i / sampleRate;
      const edgeFade = Math.min(1, t / 0.15, (durationSec - t) / 0.35);
      const beatIdx = Math.floor(t / beatSec);
      const beatLocal = t - beatIdx * beatSec;
      const barIdx = Math.floor(beatIdx / 4) % chords.length;
      const chord = chords[barIdx];

      // Soft warm Rhodes/pad chord with gentle sidechain pump on every beat
      const pump = isUpbeat ? 0.55 + 0.45 * Math.min(1, beatLocal / 0.14) : 0.72 + 0.28 * Math.min(1, beatLocal / 0.18);
      let padL = 0;
      let padR = 0;
      for (let c = 0; c < chord.length; c++) {
        const detune = c % 2 === 0 ? 1.0015 : 0.9985;
        padL += Math.sin(2 * Math.PI * chord[c] * t) * 0.11;
        padR += Math.sin(2 * Math.PI * chord[c] * detune * t) * 0.11;
      }

      // Subtle kick on beats 0 & 2 (or every beat for upbeat)
      const hasKick = isUpbeat ? true : beatIdx % 2 === 0;
      let kick = 0;
      if (hasKick && beatLocal < 0.22) {
        const kFreq = 42 + 90 * Math.exp(-beatLocal * 28);
        kick = Math.sin(2 * Math.PI * kFreq * beatLocal) * Math.exp(-beatLocal * 16) * (isUpbeat ? 0.32 : 0.26);
      }

      // Soft hi-hat tick on eighth notes
      const eighthLocal = t % (beatSec / 2);
      const hat = eighthLocal < 0.03 ? (rand() * 2 - 1) * Math.exp(-eighthLocal * 140) * (isUpbeat ? 0.09 : 0.05) : 0;

      // Gentle bass root note
      const bass = Math.sin(2 * Math.PI * (chord[0] * 0.5) * t) * 0.16 * pump;

      left[i] = (padL * pump + bass + kick + hat) * edgeFade;
      right[i] = (padR * pump + bass + kick + hat * 0.85) * edgeFade;
    }
  }

  // Peak normalize safely to -1 dBFS (~0.88) with smooth 2ms anti-click edges
  let maxAbs = 0.0001;
  for (let i = 0; i < totalSamples; i++) {
    const a = Math.max(Math.abs(left[i]), Math.abs(right[i]));
    if (a > maxAbs) maxAbs = a;
  }
  const targetPeak = preset.category === 'music' ? 0.62 : 0.88;
  const norm = targetPeak / maxAbs;
  const fadeSamples = Math.min(Math.floor(totalSamples * 0.05), Math.round(sampleRate * 0.003));
  for (let i = 0; i < totalSamples; i++) {
    let f = norm;
    if (i < fadeSamples) f *= i / Math.max(1, fadeSamples);
    else if (i >= totalSamples - fadeSamples) f *= (totalSamples - 1 - i) / Math.max(1, fadeSamples);
    left[i] = Math.max(-1, Math.min(1, left[i] * f));
    right[i] = Math.max(-1, Math.min(1, right[i] * f));
  }

  const waveform = computeWaveformPeaks(left, right, 48);
  return { left, right, sampleRate, durationSec, waveform };
}

/** Synthesize and wrap a built-in SFX preset into a playable/exportable WAV Blob + waveform. */
export function buildSfxWavAssetPayload(
  sfxId: string,
  lang: Language
): { preset: ViralSfxPreset; blob: Blob; title: string; durationSec: number; waveform: number[] } {
  const preset = VIRAL_SFX_PRESETS.find((p) => p.id === sfxId) ?? VIRAL_SFX_PRESETS[0];
  const synth = synthesizeSfxPcm(preset.id);
  const blob = encodeStereoPcmToWavBlob(synth.left, synth.right, synth.sampleRate);
  const label = lang === 'tr' ? preset.nameTr : preset.nameEn;
  const title = `${label}.wav`;
  return {
    preset,
    blob,
    title,
    durationSec: synth.durationSec,
    waveform: synth.waveform,
  };
}

/**
 * Find clean video cut seam timestamps on V1 (excluding t ≈ 0) spaced at least `minSpacingSec` apart.
 */
export function collectVideoCutTimes(clips: TimelineClip[], minSpacingSec = 0.75): number[] {
  const v1 = clips
    .filter((c) => c.trackId === 'V1' && (c.type === 'video' || c.type === 'image'))
    .sort((a, b) => a.startTime - b.startTime);

  const candidates: number[] = [];
  for (let i = 1; i < v1.length; i++) {
    const seam = Number(v1[i].startTime.toFixed(3));
    if (seam >= 0.15) candidates.push(seam);
  }

  const result: number[] = [];
  for (const t of candidates) {
    if (result.length === 0 || t - result[result.length - 1] >= minSpacingSec) {
      result.push(t);
    }
  }
  return result;
}

/**
 * Find timestamps of highlighted/emphasized/emoji viral keywords for 1-click pop/ding SFX placement.
 */
export function collectKeywordPopTimes(captions: CaptionWord[], minSpacingSec = 0.65): number[] {
  const highlighted = captions
    .filter((w) => !w.cut && (w.emphasis === true || Boolean(w.highlightColor) || Boolean(w.emoji)))
    .sort((a, b) => a.startTime - b.startTime);

  const result: number[] = [];
  for (const w of highlighted) {
    const t = Number(w.startTime.toFixed(3));
    if (result.length === 0 || t - result[result.length - 1] >= minSpacingSec) {
      result.push(t);
    }
  }
  return result;
}

/** Ensure a dedicated A3 SFX track exists right after A2 without mutating existing tracks. */
export function ensureSfxTrack(tracks: TimelineTrack[], lang: Language): { tracks: TimelineTrack[]; trackId: string } {
  const existing = tracks.find((tr) => tr.id === 'A3' && tr.type === 'audio');
  if (existing) return { tracks, trackId: existing.id };

  const sfxTrack: TimelineTrack = {
    id: 'A3',
    name: lang === 'tr' ? 'SFX Efekt' : 'SFX',
    type: 'audio',
    muted: false,
    hidden: false,
    solo: false,
    locked: false,
    volume: 0.9,
    pan: 0,
  };

  const a2Idx = tracks.findIndex((tr) => tr.id === 'A2');
  const a1Idx = tracks.findIndex((tr) => tr.id === 'A1');
  const insertAt = a2Idx >= 0 ? a2Idx + 1 : a1Idx >= 0 ? a1Idx + 1 : tracks.length;
  const nextTracks = [...tracks.slice(0, insertAt), sfxTrack, ...tracks.slice(insertAt)];
  return { tracks: nextTracks, trackId: sfxTrack.id };
}

/**
 * Create non-overlapping TimelineClips placing an SFX asset at one or more timestamps,
 * aligning `sfx.anchorSec` directly onto each cut/target timestamp!
 */
export function buildSfxPlacementClips(params: {
  project: ProjectState;
  asset: MediaAsset;
  sfx: ViralSfxPreset;
  times: number[];
  lang: Language;
  trackId?: string;
  volume?: number;
  allowNearDuplicate?: boolean;
  idFactory?: (index: number) => string;
}): { tracks: TimelineTrack[]; newClips: TimelineClip[]; trackId: string } {
  const { project, asset, sfx, times, lang, allowNearDuplicate = false } = params;
  const isMusic = sfx.category === 'music';
  let tracks = project.tracks;
  let trackId = params.trackId;
  if (!trackId) {
    if (isMusic) {
      trackId = tracks.find((tr) => tr.id === 'A2')?.id ?? 'A2';
    } else {
      const ensured = ensureSfxTrack(tracks, lang);
      tracks = ensured.tracks;
      trackId = ensured.trackId;
    }
  }

  const existingOnTrack = project.clips.filter((c) => c.trackId === trackId);
  const clipVolume = params.volume ?? sfx.defaultVolume;
  const label = lang === 'tr' ? sfx.nameTr : sfx.nameEn;
  const newClips: TimelineClip[] = [];

  times.forEach((targetT, idx) => {
    const startTime = Number(Math.max(0, targetT - sfx.anchorSec).toFixed(3));
    if (!allowNearDuplicate) {
      const clash =
        existingOnTrack.some((c) => Math.abs(c.startTime - startTime) < 0.35) ||
        newClips.some((c) => Math.abs(c.startTime - startTime) < 0.35);
      if (clash) return;
    }
    const id = params.idFactory
      ? params.idFactory(idx)
      : `clip_sfx_${sfx.id}_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 5)}`;

    newClips.push({
      id,
      assetId: asset.id,
      trackId,
      name: label,
      type: 'audio',
      startTime,
      duration: Number(Math.max(0.12, asset.duration || sfx.durationSec).toFixed(3)),
      sourceOffset: 0,
      sourceDuration: Number(Math.max(0.12, asset.duration || sfx.durationSec).toFixed(3)),
      color: { ...DEFAULT_COLOR_GRADE },
      speed: 1,
      speedRamp: 'constant',
      transform: { ...DEFAULT_TRANSFORM },
      transitionIn: 'none',
      transitionOut: 'none',
      fadeIn: 0,
      fadeOut: 0,
      volume: clipVolume,
      audioFadeIn: isMusic ? 0.35 : 0.01,
      audioFadeOut: isMusic ? 0.5 : 0.02,
    });
  });

  return { tracks, newClips, trackId };
}

/** Format raw download count cleanly (e.g. 1410565 -> "1.4M", 17404 -> "17.4K"). */
export function formatDownloadCount(downloads?: number): string {
  if (!downloads || !Number.isFinite(downloads) || downloads <= 0) return '';
  if (downloads >= 1_000_000) return `${(downloads / 1_000_000).toFixed(1)}M`;
  if (downloads >= 10_000) return `${Math.round(downloads / 1_000)}K`;
  if (downloads >= 1_000) return `${(downloads / 1_000).toFixed(1)}K`;
  return String(Math.round(downloads));
}

export async function fetchTrendingViralSfx(
  sort: 'trending' | 'downloads' = 'trending'
): Promise<ViralSfxPreset[]> {
  const resp = await fetch(`/api/sfx/trending?sort=${encodeURIComponent(sort)}`, {
    credentials: 'same-origin',
  });
  if (!resp.ok) throw new Error(`Trending SFX request failed (${resp.status})`);
  const data = (await resp.json()) as { ok?: boolean; items?: ViralSfxPreset[] };
  if (!data.ok || !Array.isArray(data.items)) return [];
  return data.items;
}

export async function searchInternetViralSfx(
  query: string,
  limit = 14
): Promise<ViralSfxPreset[]> {
  const resp = await fetch(
    `/api/sfx/search?q=${encodeURIComponent(query)}&limit=${encodeURIComponent(String(limit))}`,
    { credentials: 'same-origin' }
  );
  if (!resp.ok) throw new Error(`SFX search failed (${resp.status})`);
  const data = (await resp.json()) as { ok?: boolean; items?: ViralSfxPreset[] };
  if (!data.ok || !Array.isArray(data.items)) return [];
  return data.items;
}

