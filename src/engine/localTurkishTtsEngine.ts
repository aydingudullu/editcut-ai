/**
 * On-device Turkish TTS: free models that run in the browser, with no API key.
 *
 * - `ema-lightning-tr`, `antalia-mini-tr`, `ahenk-cep-tr`: small single-voice Turkish
 *   models on onnxruntime-web (see ./browserTts). Each downloads once on first use and
 *   is then cached. Speakers are told apart by pitch (semitones) and seed.
 * - `supertonic-onnx`: onnx-community/Supertonic-TTS-ONNX via @huggingface/transformers.
 */

import { isBrowserTtsModel, type BrowserTtsModelId } from './browserTts/models';
import { pitchShiftSemitones } from './dubNaturalness';

export type LocalTurkishTtsModelId = BrowserTtsModelId | 'supertonic-onnx';

export const LOCAL_TTS_MODEL_IDS: LocalTurkishTtsModelId[] = [
  'ema-lightning-tr',
  'antalia-mini-tr',
  'ahenk-cep-tr',
  'supertonic-onnx',
];

export function isLocalTtsModel(id: string | undefined): id is LocalTurkishTtsModelId {
  return LOCAL_TTS_MODEL_IDS.includes(id as LocalTurkishTtsModelId);
}

let supertonicPipePromise: Promise<unknown> | null = null;

function encodeMonoFloat32ToWav(samples: Float32Array, sampleRate: number): ArrayBuffer {
  const numSamples = samples.length;
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);

  const writeStr = (off: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, numSamples * 2, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }
  return buffer;
}

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

/** Keeps peaks under -1 dBFS after a pitch change. */
function limitPeak(samples: Float32Array): Float32Array {
  let peak = 0;
  for (let i = 0; i < samples.length; i++) peak = Math.max(peak, Math.abs(samples[i]));
  if (peak <= 0.9) return samples;
  const gain = 0.9 / peak;
  const out = new Float32Array(samples.length);
  for (let i = 0; i < samples.length; i++) out[i] = samples[i] * gain;
  return out;
}

export interface LocalTurkishTtsResult {
  audioBase64: string;
  mimeType: string;
  sampleRate: number;
  modelUsed: string;
  voiceName: string;
}

export async function synthesizeLocalTurkishTts(params: {
  text: string;
  model?: LocalTurkishTtsModelId;
  speed?: number;
  seed?: number;
  /** Pitch change in semitones (-3..3); the length stays the same. */
  pitchSemitones?: number;
  onProgress?: (label: string) => void;
}): Promise<LocalTurkishTtsResult> {
  const { text, model = 'ema-lightning-tr', speed = 1.0, seed = 42, pitchSemitones = 0, onProgress } = params;
  const cleaned = text.trim();
  if (!cleaned) {
    throw new Error('Seslendirilecek metin boş olamaz.');
  }

  // Model 2: Supertonic ONNX via @huggingface/transformers
  if (model === 'supertonic-onnx') {
    onProgress?.('Supertonic ONNX (Yerel TTS) modeli yükleniyor...');
    if (!supertonicPipePromise) {
      supertonicPipePromise = (async () => {
        const { pipeline } = await import('@huggingface/transformers');
        return await pipeline('text-to-speech', 'onnx-community/Supertonic-TTS-ONNX', {
          dtype: 'fp32',
        } as never);
      })().catch((err) => {
        supertonicPipePromise = null;
        throw err;
      });
    }
    const ttsPipe = (await supertonicPipePromise) as (
      input: string,
      opts?: Record<string, unknown>
    ) => Promise<{ audio: Float32Array; sampling_rate: number }>;
    onProgress?.('Supertonic ONNX ile ses üretiliyor...');
    const res = await ttsPipe(cleaned);
    const sr = res.sampling_rate || 24000;
    const wavBuf = encodeMonoFloat32ToWav(res.audio, sr);
    return {
      audioBase64: arrayBufferToBase64(wavBuf),
      mimeType: 'audio/wav',
      sampleRate: sr,
      modelUsed: 'onnx-community/Supertonic-TTS-ONNX',
      voiceName: 'Supertonic (Yerel ONNX)',
    };
  }

  const id: BrowserTtsModelId = isBrowserTtsModel(model) ? model : 'ema-lightning-tr';
  const { loadBrowserVoice } = await import('./browserTts');
  const voice = await loadBrowserVoice(id, onProgress);
  onProgress?.(`${voiceLabel(id)} ile ses üretiliyor...`);
  const raw = await voice.speak(cleaned, Math.max(0.75, Math.min(1.4, speed)), Math.max(0, Math.floor(seed)), onProgress);
  const shifted = pitchSemitones ? limitPeak(pitchShiftSemitones(raw, pitchSemitones, voice.sampleRate)) : raw;
  const wavBuf = encodeMonoFloat32ToWav(shifted, voice.sampleRate);
  return {
    audioBase64: arrayBufferToBase64(wavBuf),
    mimeType: 'audio/wav',
    sampleRate: voice.sampleRate,
    modelUsed: voice.modelUsed,
    voiceName: voiceLabel(id, pitchSemitones),
  };
}

function voiceLabel(id: BrowserTtsModelId, semitones = 0): string {
  const name = id === 'antalia-mini-tr' ? 'Antalia Mini' : id === 'ahenk-cep-tr' ? 'Ahenk Cep' : 'EMA Lightning';
  if (!semitones) return name;
  return `${name} (${semitones > 0 ? '+' : ''}${semitones} yarım ton)`;
}
