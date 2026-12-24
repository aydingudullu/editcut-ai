/**
 * Browser-side Silero VAD (v5 ONNX) neural speech activity detector for noisy
 * stadium / crowd / broadcast recordings, with deterministic probability
 * post-processing and zero-crash fallback to adaptive RMS VAD.
 */

export type VadMode = 'silero' | 'rms';
export type ActiveVadEngine = 'silero' | 'rms' | 'rms-fallback';

export interface SpeechSegment {
  startSec: number;
  endSec: number;
}

export interface VadPostProcessOptions {
  /** Frame step in seconds (Silero v5 @ 16 kHz uses 512 samples = 0.032 s). */
  frameSec?: number;
  /** Total audio duration in seconds. */
  durationSec: number;
  /** Probability threshold to enter speech state (default 0.45). */
  speechThreshold?: number;
  /** Lower hysteresis threshold to remain in speech state (default 0.30). */
  negThreshold?: number;
  /** Minimum continuous speech duration to keep (default 0.25 s). */
  minSpeechSec?: number;
  /** Minimum silence gap to split two speech regions (default 0.35 s). */
  minSilenceSec?: number;
  /** Padding added before and after each detected speech region (default 0.18 s). */
  padSec?: number;
  /** Max Whisper window length before splitting at lowest-probability valley (default 24 s). */
  maxSegmentSec?: number;
}

/**
 * Pure hysteresis + valley-splitting post-processor turning per-frame Silero
 * speech probabilities into Whisper-ready speech segments.
 */
export function buildSpeechSegmentsFromProbabilities(
  probs: ArrayLike<number>,
  opts: VadPostProcessOptions
): SpeechSegment[] {
  const frameSec = Math.max(0.005, opts.frameSec ?? 512 / 16000);
  const durationSec = Math.max(0, opts.durationSec);
  if (probs.length === 0 || durationSec <= 0) return [];

  const speechThreshold = opts.speechThreshold ?? 0.45;
  const negThreshold = Math.min(speechThreshold - 0.05, opts.negThreshold ?? 0.3);
  const minSpeechFrames = Math.max(1, Math.round((opts.minSpeechSec ?? 0.25) / frameSec));
  const minSilenceFrames = Math.max(1, Math.round((opts.minSilenceSec ?? 0.35) / frameSec));
  const padSec = Math.max(0, opts.padSec ?? 0.18);
  const maxSegmentSec = Math.max(4, opts.maxSegmentSec ?? 24);

  const raw: Array<{ startFrame: number; endFrame: number }> = [];
  let inSpeech = false;
  let speechStart = 0;
  let silenceRun = 0;

  for (let i = 0; i < probs.length; i++) {
    const p = Number.isFinite(probs[i]) ? probs[i] : 0;
    if (!inSpeech) {
      if (p >= speechThreshold) {
        inSpeech = true;
        speechStart = i;
        silenceRun = 0;
      }
    } else if (p < negThreshold) {
      silenceRun += 1;
      if (silenceRun >= minSilenceFrames) {
        const endFrame = i - silenceRun + 1;
        if (endFrame - speechStart >= minSpeechFrames) {
          raw.push({ startFrame: speechStart, endFrame });
        }
        inSpeech = false;
        silenceRun = 0;
      }
    } else {
      silenceRun = 0;
    }
  }

  if (inSpeech) {
    const endFrame = probs.length - silenceRun;
    if (endFrame - speechStart >= minSpeechFrames) {
      raw.push({ startFrame: speechStart, endFrame });
    }
  }

  if (raw.length === 0) return [];

  // Apply padding & merge overlapping/touching regions
  const merged: SpeechSegment[] = [];
  for (const r of raw) {
    const startSec = Math.max(0, r.startFrame * frameSec - padSec);
    const endSec = Math.min(durationSec, r.endFrame * frameSec + padSec);
    if (endSec - startSec < 0.12) continue;
    const prev = merged[merged.length - 1];
    if (prev && startSec <= prev.endSec + 0.15) {
      prev.endSec = Math.max(prev.endSec, endSec);
    } else {
      merged.push({ startSec, endSec });
    }
  }

  // Split any long continuous speech run (> maxSegmentSec) at its lowest-probability valley
  const finalSegs: SpeechSegment[] = [];
  for (const seg of merged) {
    let curStart = seg.startSec;
    while (seg.endSec - curStart > maxSegmentSec) {
      const targetEnd = curStart + maxSegmentSec;
      const searchStartFrame = Math.max(0, Math.floor((curStart + maxSegmentSec * 0.65) / frameSec));
      const searchEndFrame = Math.min(probs.length - 1, Math.floor(targetEnd / frameSec));
      let bestFrame = searchEndFrame;
      let bestProb = Infinity;
      for (let f = searchStartFrame; f <= searchEndFrame; f++) {
        const p = probs[f];
        if (p < bestProb) {
          bestProb = p;
          bestFrame = f;
        }
      }
      const splitSec = Math.max(curStart + 2, Math.min(seg.endSec - 0.5, bestFrame * frameSec));
      finalSegs.push({ startSec: curStart, endSec: splitSec });
      curStart = Math.max(curStart + 1, splitSec - 0.15);
    }
    if (seg.endSec - curStart >= 0.15) {
      finalSegs.push({ startSec: curStart, endSec: seg.endSec });
    }
  }

  return finalSegs;
}

// ---------------------------------------------------------------------------
// Lazy Silero VAD v5 ONNX Runner (via @huggingface/transformers)
// ---------------------------------------------------------------------------

interface SileroModelHandle {
  model: (inputs: Record<string, unknown>) => Promise<Record<string, { data: Float32Array }>>;
  Tensor: new (type: string, data: Float32Array | BigInt64Array, dims: number[]) => unknown;
}

let sileroLoaderPromise: Promise<SileroModelHandle> | null = null;
const SILERO_MODEL_ID = 'onnx-community/silero-vad';
const SILERO_WINDOW_SAMPLES = 512; // 32 ms @ 16 kHz

async function loadSileroVad(): Promise<SileroModelHandle> {
  if (!sileroLoaderPromise) {
    sileroLoaderPromise = (async () => {
      const tf = (await import('@huggingface/transformers')) as unknown as {
        AutoModel: {
          from_pretrained: (
            id: string,
            opts?: Record<string, unknown>
          ) => Promise<(inputs: Record<string, unknown>) => Promise<Record<string, { data: Float32Array }>>>;
        };
        Tensor: new (type: string, data: Float32Array | BigInt64Array, dims: number[]) => unknown;
      };
      const model = await tf.AutoModel.from_pretrained(SILERO_MODEL_ID, {
        dtype: 'fp32',
        device: 'wasm',
      });
      return { model, Tensor: tf.Tensor };
    })().catch((err) => {
      // Allow retry later if a transient network glitch caused load failure
      sileroLoaderPromise = null;
      throw err;
    });
  }
  return sileroLoaderPromise;
}

export interface SileroVadResult {
  segments: SpeechSegment[];
  engine: 'silero';
  speechRatio: number;
  frameCount: number;
}

function disposeTensor(t: unknown): void {
  if (t && typeof t === 'object' && 'dispose' in t && typeof (t as { dispose?: unknown }).dispose === 'function') {
    try {
      (t as { dispose: () => void }).dispose();
    } catch {
      // ignore already-disposed runtime buffers
    }
  }
}

/** Lets the page draw. Timers are held back to once a second or a minute in a hidden tab; messages are not. */
function yieldToPage(): Promise<void> {
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      resolve();
    };
    port2.postMessage(null);
  });
}

/**
 * Runs Silero VAD neural speech detection over 16 kHz mono PCM.
 * Runs intentionally on WASM because 512-sample sequential LSTM frames are faster
 * on CPU than dispatching 200k+ tiny WebGPU kernels. Every ONNX tensor is disposed
 * immediately and the hidden state buffer is reused in-place so 2-hour matches keep
 * flat RAM usage. Returns `null` if the model cannot load or fails so callers can
 * transparently fall back to fast RMS VAD.
 */
export async function detectSpeechSegmentsWithSileroVad(
  pcm: Float32Array,
  sampleRate = 16000,
  opts: {
    maxSegmentSec?: number;
    speechThreshold?: number;
    signal?: AbortSignal;
    onProgress?: (pct: number) => void;
  } = {}
): Promise<SileroVadResult | null> {
  if (sampleRate !== 16000 || pcm.length < SILERO_WINDOW_SAMPLES) {
    return null;
  }
  if (opts.signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  let handle: SileroModelHandle;
  try {
    handle = await loadSileroVad();
  } catch (err) {
    console.warn('[silero-vad] Model load unavailable, falling back to RMS VAD:', err);
    return null;
  }

  const totalFrames = Math.floor(pcm.length / SILERO_WINDOW_SAMPLES);
  if (totalFrames === 0) return null;

  const probs = new Float32Array(totalFrames);
  const srTensor = new handle.Tensor('int64', BigInt64Array.from([BigInt(16000)]), []);
  const stateData = new Float32Array(2 * 1 * 128);
  const frameBuf = new Float32Array(SILERO_WINDOW_SAMPLES);
  let lastYieldAt = typeof performance !== 'undefined' ? performance.now() : Date.now();

  try {
    for (let i = 0; i < totalFrames; i++) {
      if (opts.signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      const offset = i * SILERO_WINDOW_SAMPLES;
      frameBuf.set(pcm.subarray(offset, offset + SILERO_WINDOW_SAMPLES));
      const inputTensor = new handle.Tensor('float32', frameBuf, [1, SILERO_WINDOW_SAMPLES]);
      const stateTensor = new handle.Tensor('float32', stateData, [2, 1, 128]);
      let out: Record<string, { data: Float32Array }> | null = null;
      try {
        out = await handle.model({
          input: inputTensor,
          sr: srTensor,
          state: stateTensor,
        });
        const probTensor = out.output ?? out.prob ?? Object.values(out)[0];
        const nextState = out.stateN ?? out.hn;
        probs[i] = probTensor?.data?.[0] ?? 0;
        if (nextState?.data && nextState.data.length === stateData.length) {
          stateData.set(nextState.data);
        }
      } finally {
        disposeTensor(inputTensor);
        disposeTensor(stateTensor);
        if (out) {
          for (const key of Object.keys(out)) {
            disposeTensor(out[key]);
          }
        }
      }

      // Yield ~every 35ms so the UI stays fluid without 500+ unnecessary macrotask stalls
      if (i > 0 && (i & 255) === 0) {
        const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
        if (now - lastYieldAt >= 35) {
          lastYieldAt = now;
          opts.onProgress?.(Math.min(99, Math.round((i / totalFrames) * 100)));
          await yieldToPage();
        }
      }
    }
  } catch (err) {
    if ((err as { name?: string })?.name === 'AbortError') throw err;
    console.warn('[silero-vad] Inference failed, falling back to RMS VAD:', err);
    return null;
  } finally {
    disposeTensor(srTensor);
  }

  opts.onProgress?.(100);
  const durationSec = pcm.length / sampleRate;
  const segments = buildSpeechSegmentsFromProbabilities(probs, {
    frameSec: SILERO_WINDOW_SAMPLES / sampleRate,
    durationSec,
    maxSegmentSec: opts.maxSegmentSec ?? 24,
    speechThreshold: opts.speechThreshold ?? 0.45,
  });

  const speechSec = segments.reduce((sum, s) => sum + (s.endSec - s.startSec), 0);
  return {
    segments,
    engine: 'silero',
    speechRatio: durationSec > 0 ? Math.min(1, speechSec / durationSec) : 0,
    frameCount: totalFrames,
  };
}
