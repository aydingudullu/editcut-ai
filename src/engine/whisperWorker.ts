/// <reference lib="webworker" />
// Dedicated ES module Web Worker for Whisper ONNX inference.
// Keeps UI & video playback responsive and enables multi-core WASM pools
// when SharedArrayBuffer (COOP/COEP) is unavailable.

export type WhisperWorkerInMsg =
  | {
      type: 'init';
      id: number;
      modelId: string;
      hfModelId: string;
      device: 'webgpu' | 'wasm';
      allowFallbackToWasm: boolean;
      hasShaderF16: boolean;
      isLargeTier: boolean;
      isTinyQuant: boolean;
      wasmThreads: number;
      dtype?: string | Record<string, string>;
    }
  | {
      type: 'transcribeSegment';
      id: number;
      segIdx: number;
      pcm: Float32Array;
      timestampMode: 'word' | 'chunk' | 'none';
      baseOptions: Record<string, unknown>;
    }
  | {
      type: 'transcribeBatch';
      id: number;
      items: Array<{ segIdx: number; pcm: Float32Array }>;
      timestampMode: 'word' | 'chunk' | 'none';
      baseOptions: Record<string, unknown>;
    }
  | {
      type: 'detectLanguage';
      id: number;
      samples: Float32Array[];
    }
  | { type: 'dispose' };

export type WhisperWorkerOutMsg =
  | { type: 'progress'; id: number; progress: number; statusText: string }
  | {
      type: 'ready';
      id: number;
      actualDevice: 'webgpu' | 'wasm';
      dtypeLabel: string;
      fallbackUsed: boolean;
      wasmThreads: number;
    }
  | {
      type: 'segmentResult';
      id: number;
      segIdx: number;
      text?: string;
      chunks?: Array<{ text: string; timestamp?: [number | null, number | null] }>;
      timestampMode: 'word' | 'chunk' | 'none';
    }
  | {
      type: 'batchResult';
      id: number;
      results: Array<{
        segIdx: number;
        text?: string;
        chunks?: Array<{ text: string; timestamp?: [number | null, number | null] }>;
        timestampMode: 'word' | 'chunk' | 'none';
      }>;
      effectiveBatchSize: number;
      batchBackoff: boolean;
    }
  | {
      type: 'languageResult';
      id: number;
      code: string | null;
      confidence: number;
    }
  | { type: 'error'; id: number; message: string };

interface WhisperModelLike {
  generation_config?: {
    is_multilingual?: boolean;
    decoder_start_token_id?: number;
    lang_to_id?: Record<string, number>;
  };
  generate: (options: Record<string, unknown>) => Promise<unknown>;
}

type AsrOutput = {
  text?: string;
  chunks?: Array<{ text: string; timestamp?: [number | null, number | null] }>;
};

type AsrPipeline = ((
  audio: Float32Array | Float32Array[],
  options?: Record<string, unknown>
) => Promise<AsrOutput | AsrOutput[]>) & {
  model?: WhisperModelLike;
  processor?: (audio: Float32Array) => Promise<{ input_features: unknown }>;
  dispose?: () => Promise<void> | void;
};

const ctx = self as unknown as DedicatedWorkerGlobalScope;
const post = (m: WhisperWorkerOutMsg) => ctx.postMessage(m);

let activePipeline: AsrPipeline | null = null;
let loadedKey = '';

function formatDtypeLabel(dtype: string | Record<string, string>): string {
  if (typeof dtype === 'string') return dtype;
  const enc = dtype.encoder_model ?? '?';
  const dec = dtype.decoder_model_merged ?? '?';
  return `enc:${enc} · dec:${dec}`;
}

function buildDtype(params: {
  dev: 'webgpu' | 'wasm';
  isLargeTier: boolean;
  isTinyQuant: boolean;
  allowFp16: boolean;
  explicit?: string | Record<string, string>;
}): string | Record<string, string> {
  if (params.explicit && params.dev === 'webgpu' && !params.isLargeTier) {
    // Allow explicit dtype on first attempt; fallbacks override cleanly.
    return params.explicit;
  }
  if (params.isLargeTier) {
    if (params.dev === 'webgpu') {
      return {
        encoder_model: params.allowFp16 ? 'fp16' : 'q8',
        decoder_model_merged: 'q4',
      };
    }
    return {
      encoder_model: 'q8',
      decoder_model_merged: 'q4',
    };
  }
  if (params.isTinyQuant) {
    return params.dev === 'webgpu' && params.allowFp16 ? 'fp16' : 'q8';
  }
  if (params.dev === 'webgpu') {
    return params.allowFp16 ? 'fp16' : 'q8';
  }
  return 'q8';
}

function extractLangCode(token: string): string | null {
  const m = token.match(/^<\|([a-z]{2,3})\|>$/i);
  return m ? m[1].toLowerCase() : null;
}

async function handleInit(msg: Extract<WhisperWorkerInMsg, { type: 'init' }>): Promise<void> {
  const key = `${msg.modelId}:${msg.device}:${msg.wasmThreads}`;
  if (activePipeline && loadedKey === key) {
    post({
      type: 'ready',
      id: msg.id,
      actualDevice: msg.device,
      dtypeLabel: msg.dtype ? formatDtypeLabel(msg.dtype) : 'q8',
      fallbackUsed: false,
      wasmThreads: msg.wasmThreads,
    });
    return;
  }

  const transformers = await import('@huggingface/transformers');
  transformers.env.allowLocalModels = false;
  transformers.env.useBrowserCache = true;

  // Configure WASM threading honestly (ONNX Runtime silently clamps to 1 when !crossOriginIsolated)
  const wasmCfg = transformers.env.backends?.onnx?.wasm as
    | { numThreads?: number; proxy?: boolean }
    | undefined;
  const effectiveThreads = globalThis.crossOriginIsolated ? Math.max(1, msg.wasmThreads) : 1;
  if (wasmCfg) {
    wasmCfg.numThreads = effectiveThreads;
    wasmCfg.proxy = false; // Already running inside a DedicatedWorker
  }

  const createPipe = async (
    dev: 'webgpu' | 'wasm',
    dtype: string | Record<string, string>
  ): Promise<AsrPipeline> => {
    return (await transformers.pipeline('automatic-speech-recognition', msg.hfModelId, {
      device: dev,
      dtype,
      progress_callback: (info: { status?: string; progress?: number; file?: string }) => {
        if (typeof info.progress === 'number') {
          post({
            type: 'progress',
            id: msg.id,
            progress: Math.max(5, Math.min(99, Math.round(info.progress))),
            statusText: info.file
              ? `${info.file} (${Math.round(info.progress)}%)`
              : `${Math.round(info.progress)}%`,
          });
        } else if (info.status) {
          post({ type: 'progress', id: msg.id, progress: 12, statusText: info.status });
        }
      },
    } as Record<string, unknown>)) as unknown as AsrPipeline;
  };

  let actualDevice: 'webgpu' | 'wasm' = msg.device;
  let fallbackUsed = false;
  let usedDtype = buildDtype({
    dev: msg.device,
    isLargeTier: msg.isLargeTier,
    isTinyQuant: msg.isTinyQuant,
    allowFp16: msg.device === 'webgpu' && msg.hasShaderF16,
    explicit: msg.dtype,
  });

  try {
    activePipeline = await createPipe(msg.device, usedDtype);
  } catch (err) {
    if (msg.device === 'webgpu' && msg.hasShaderF16) {
      try {
        console.warn('[whisper-worker] WebGPU fp16 init failed, retrying q8/q4:', err);
        usedDtype = buildDtype({
          dev: 'webgpu',
          isLargeTier: msg.isLargeTier,
          isTinyQuant: msg.isTinyQuant,
          allowFp16: false,
        });
        post({
          type: 'progress',
          id: msg.id,
          progress: 10,
          statusText: `WebGPU fp16 başarısız oldu, ${formatDtypeLabel(usedDtype)} deneniyor...`,
        });
        activePipeline = await createPipe('webgpu', usedDtype);
        fallbackUsed = true;
      } catch (err2) {
        if (!msg.allowFallbackToWasm) throw err2;
        console.warn('[whisper-worker] WebGPU init failed, falling back to WASM pool:', err2);
        actualDevice = 'wasm';
        fallbackUsed = true;
        usedDtype = buildDtype({
          dev: 'wasm',
          isLargeTier: msg.isLargeTier,
          isTinyQuant: msg.isTinyQuant,
          allowFp16: false,
        });
        post({
          type: 'progress',
          id: msg.id,
          progress: 10,
          statusText: 'WebGPU başlatılamadı, İşlemci (WASM) havuzuna geçiliyor...',
        });
        activePipeline = await createPipe('wasm', usedDtype);
      }
    } else if (msg.device === 'webgpu' && msg.allowFallbackToWasm) {
      console.warn('[whisper-worker] WebGPU init failed, falling back to WASM pool:', err);
      actualDevice = 'wasm';
      fallbackUsed = true;
      usedDtype = buildDtype({
        dev: 'wasm',
        isLargeTier: msg.isLargeTier,
        isTinyQuant: msg.isTinyQuant,
        allowFp16: false,
      });
      post({
        type: 'progress',
        id: msg.id,
        progress: 10,
        statusText: 'WebGPU başlatılamadı, İşlemci (WASM) havuzuna geçiliyor...',
      });
      activePipeline = await createPipe('wasm', usedDtype);
    } else {
      throw err;
    }
  }

  loadedKey = `${msg.modelId}:${actualDevice}:${effectiveThreads}`;
  post({
    type: 'ready',
    id: msg.id,
    actualDevice,
    dtypeLabel: formatDtypeLabel(usedDtype),
    fallbackUsed,
    wasmThreads: actualDevice === 'wasm' ? effectiveThreads : 1,
  });
}

async function handleDetectLanguage(
  msg: Extract<WhisperWorkerInMsg, { type: 'detectLanguage' }>
): Promise<void> {
  if (!activePipeline?.model || !activePipeline?.processor) {
    post({ type: 'languageResult', id: msg.id, code: null, confidence: 0 });
    return;
  }
  const genConfig = activePipeline.model.generation_config;
  if (genConfig?.is_multilingual === false) {
    post({ type: 'languageResult', id: msg.id, code: 'en', confidence: 1 });
    return;
  }
  const decoderStartId = genConfig?.decoder_start_token_id;
  const langToId = genConfig?.lang_to_id;
  if (typeof decoderStartId !== 'number' || !langToId) {
    post({ type: 'languageResult', id: msg.id, code: null, confidence: 0 });
    return;
  }

  const langEntries: Array<{ code: string; tokenId: number }> = [];
  const validIds = new Set<number>();
  const idToCode = new Map<number, string>();
  for (const [tok, id] of Object.entries(langToId)) {
    const code = extractLangCode(tok);
    if (code && typeof id === 'number') {
      langEntries.push({ code, tokenId: id });
      validIds.add(id);
      idToCode.set(id, code);
    }
  }
  if (langEntries.length === 0) {
    post({ type: 'languageResult', id: msg.id, code: null, confidence: 0 });
    return;
  }

  try {
    const transformers = await import('@huggingface/transformers');
    const aggregate: Record<string, number> = {};
    let scored = 0;

    for (const sample of msg.samples) {
      const processed = await activePipeline.processor(sample);
      const inputFeatures = processed?.input_features;
      if (!inputFeatures) continue;

      let captured: Record<string, number> | null = null;
      const procList = new transformers.LogitsProcessorList();
      class LangCapture extends transformers.LogitsProcessor {
        _call(_ids: bigint[][], logits: { data?: ArrayLike<number> & Record<number, number> }) {
          const data = logits?.data;
          if (data && data.length > 0) {
            let maxLogit = -Infinity;
            const entries: Array<{ code: string; logit: number }> = [];
            for (const e of langEntries) {
              if (e.tokenId >= 0 && e.tokenId < data.length) {
                const v = Number(data[e.tokenId]);
                if (Number.isFinite(v)) {
                  entries.push({ code: e.code, logit: v });
                  if (v > maxLogit) maxLogit = v;
                }
              }
            }
            if (entries.length > 0 && Number.isFinite(maxLogit)) {
              let sum = 0;
              const exps = entries.map((e) => {
                const ev = Math.exp(e.logit - maxLogit);
                sum += ev;
                return ev;
              });
              if (sum > 0) {
                captured = {};
                for (let i = 0; i < entries.length; i++) {
                  captured[entries[i].code] = exps[i] / sum;
                }
              }
            }
            for (let i = 0; i < data.length; i++) {
              if (!validIds.has(i)) data[i] = -Infinity;
            }
          }
          return logits;
        }
      }
      procList.push(new LangCapture());

      const seq = (await activePipeline.model.generate({
        inputs: inputFeatures,
        decoder_input_ids: [decoderStartId],
        max_new_tokens: 1,
        return_timestamps: false,
        logits_processor: procList,
      })) as { tolist?: () => Array<Array<number | bigint>> } | null;

      const winScores = captured as Record<string, number> | null;
      if (winScores) {
        for (const [c, p] of Object.entries(winScores)) {
          aggregate[c] = (aggregate[c] ?? 0) + p;
        }
        scored += 1;
      } else if (seq?.tolist) {
        const rows = seq.tolist();
        const code = idToCode.get(Number(rows?.[0]?.[1]));
        if (code) {
          aggregate[code] = (aggregate[code] ?? 0) + 1;
          scored += 1;
        }
      }
    }

    if (scored === 0) {
      post({ type: 'languageResult', id: msg.id, code: null, confidence: 0 });
      return;
    }
    let best = '';
    let bestSum = -1;
    for (const [c, s] of Object.entries(aggregate)) {
      if (s > bestSum) {
        bestSum = s;
        best = c;
      }
    }
    post({
      type: 'languageResult',
      id: msg.id,
      code: best || null,
      confidence: best ? Math.max(0, Math.min(1, bestSum / scored)) : 0,
    });
  } catch {
    post({ type: 'languageResult', id: msg.id, code: null, confidence: 0 });
  }
}

async function runSingleItem(
  pcm: Float32Array,
  timestampMode: 'word' | 'chunk' | 'none',
  baseOptions: Record<string, unknown>
): Promise<{ output: AsrOutput; mode: 'word' | 'chunk' | 'none' }> {
  if (!activePipeline) {
    throw new Error('Whisper worker pipeline is not initialized.');
  }
  let mode: 'word' | 'chunk' | 'none' = timestampMode;
  let raw: AsrOutput | AsrOutput[];

  if (mode === 'word') {
    try {
      raw = await activePipeline(pcm, { ...baseOptions, return_timestamps: 'word' });
    } catch (err) {
      const text = err instanceof Error ? err.message : String(err);
      if (/cross attention|output_attentions|timestamp/i.test(text)) {
        mode = 'chunk';
        try {
          raw = await activePipeline(pcm, { ...baseOptions, return_timestamps: true });
        } catch {
          mode = 'none';
          raw = await activePipeline(pcm, { ...baseOptions, return_timestamps: false });
        }
      } else {
        throw err;
      }
    }
  } else if (mode === 'chunk') {
    try {
      raw = await activePipeline(pcm, { ...baseOptions, return_timestamps: true });
    } catch {
      mode = 'none';
      raw = await activePipeline(pcm, { ...baseOptions, return_timestamps: false });
    }
  } else {
    raw = await activePipeline(pcm, { ...baseOptions, return_timestamps: false });
  }

  const output = Array.isArray(raw) ? (raw[0] ?? {}) : raw;
  return { output, mode };
}

async function handleTranscribeSegment(
  msg: Extract<WhisperWorkerInMsg, { type: 'transcribeSegment' }>
): Promise<void> {
  const { output, mode } = await runSingleItem(msg.pcm, msg.timestampMode, msg.baseOptions);
  post({
    type: 'segmentResult',
    id: msg.id,
    segIdx: msg.segIdx,
    text: output.text,
    chunks: output.chunks,
    timestampMode: mode,
  });
}

async function runBatchWithBackoff(
  items: Array<{ segIdx: number; pcm: Float32Array }>,
  timestampMode: 'word' | 'chunk' | 'none',
  baseOptions: Record<string, unknown>
): Promise<{
  results: Array<{
    segIdx: number;
    text?: string;
    chunks?: Array<{ text: string; timestamp?: [number | null, number | null] }>;
    timestampMode: 'word' | 'chunk' | 'none';
  }>;
  effectiveBatchSize: number;
  batchBackoff: boolean;
}> {
  if (!activePipeline) {
    throw new Error('Whisper worker pipeline is not initialized.');
  }
  if (items.length <= 1) {
    if (items.length === 0) return { results: [], effectiveBatchSize: 1, batchBackoff: false };
    const { output, mode } = await runSingleItem(items[0].pcm, timestampMode, baseOptions);
    return {
      results: [
        {
          segIdx: items[0].segIdx,
          text: output.text,
          chunks: output.chunks,
          timestampMode: mode,
        },
      ],
      effectiveBatchSize: 1,
      batchBackoff: false,
    };
  }

  const returnTs =
    timestampMode === 'word' ? 'word' : timestampMode === 'chunk' ? true : false;

  try {
    const raw = await activePipeline(
      items.map((it) => it.pcm),
      { ...baseOptions, batch_size: items.length, return_timestamps: returnTs }
    );
    if (Array.isArray(raw) && raw.length === items.length) {
      return {
        results: items.map((it, idx) => ({
          segIdx: it.segIdx,
          text: raw[idx]?.text,
          chunks: raw[idx]?.chunks,
          timestampMode,
        })),
        effectiveBatchSize: items.length,
        batchBackoff: false,
      };
    }
  } catch (batchErr) {
    console.warn(
      `[whisper-worker] Batch size ${items.length} failed (ts=${timestampMode}); backing off:`,
      batchErr
    );
    // Fall through to half-size backoff below (handles OOM, driver quirks, or non-batchable timestamp exports).
  }

  // Split batch in half recursively down to 1 so GPU stays utilized safely when possible.
  const mid = Math.ceil(items.length / 2);
  const left = await runBatchWithBackoff(items.slice(0, mid), timestampMode, baseOptions);
  const right = await runBatchWithBackoff(items.slice(mid), timestampMode, baseOptions);
  return {
    results: [...left.results, ...right.results],
    effectiveBatchSize: Math.min(left.effectiveBatchSize, right.effectiveBatchSize),
    batchBackoff: true,
  };
}

async function handleTranscribeBatch(
  msg: Extract<WhisperWorkerInMsg, { type: 'transcribeBatch' }>
): Promise<void> {
  const res = await runBatchWithBackoff(msg.items, msg.timestampMode, msg.baseOptions);
  post({
    type: 'batchResult',
    id: msg.id,
    results: res.results,
    effectiveBatchSize: res.effectiveBatchSize,
    batchBackoff: res.batchBackoff,
  });
}

ctx.onmessage = (event: MessageEvent<WhisperWorkerInMsg>) => {
  const msg = event.data;
  if (msg.type === 'dispose') {
    const p = activePipeline;
    activePipeline = null;
    loadedKey = '';
    if (p?.dispose) {
      Promise.resolve(p.dispose()).catch(() => undefined);
    }
    return;
  }

  const run = async () => {
    if (msg.type === 'init') {
      await handleInit(msg);
    } else if (msg.type === 'detectLanguage') {
      await handleDetectLanguage(msg);
    } else if (msg.type === 'transcribeSegment') {
      await handleTranscribeSegment(msg);
    } else if (msg.type === 'transcribeBatch') {
      await handleTranscribeBatch(msg);
    }
  };

  run().catch((err: unknown) => {
    post({
      type: 'error',
      id: msg.id,
      message: err instanceof Error ? err.message : String(err),
    });
  });
};
