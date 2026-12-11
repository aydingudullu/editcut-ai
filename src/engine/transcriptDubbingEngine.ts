import { SpeakerProfile } from '../types/studio';
import { orderEdgeVoicePool } from './projectDub';
import {
  isLocalTtsModel,
  LocalTurkishTtsModelId,
  synthesizeLocalTurkishTts,
} from './localTurkishTtsEngine';
import { BROWSER_TTS_MODELS } from './browserTts/models';
import {
  DUB_EMOTIONS,
  DubbingSegment,
  DubFullTranscriptParams,
  DubFullTranscriptResult,
  DubSynthesisOptions,
  DubTonePreset,
  EDGE_VOICE_PRESETS,
  ELEVENLABS_VOICE_PRESETS,
  groupCaptionWordsForDubbing,
  OPENAI_VOICE_PRESETS,
  resolveDubSegmentConfig,
  TtsVoiceName,
  buildCloudTtsFields,
  orderGenericVoicePool,
  providerDisplayName,
  resolvedToSynthesisOptions,
  type ResolvedSegmentDubConfig,
  localVoiceFor,
} from './dubbingCatalog';
import {
  type CharAlignment,
  cutTimesBySilence,
  cutTimesFromAlignment,
  groupSegmentsIntoUtterances,
  memberSpans,
  neighbourTexts,
  sliceAt,
  speakerSeed,
  timeStretchWsola,
} from './dubNaturalness';

export * from './dubbingCatalog';

/** Display name of a local model, for progress lines and the voice list. */
function localModelName(model: string): string {
  if (model === 'supertonic-onnx') return 'Supertonic';
  return BROWSER_TTS_MODELS.find((m) => m.id === model)?.name ?? 'EMA Lightning';
}

/** Most a dubbed line is sped up to fit before the next line starts. */
const MAX_FIT_SPEEDUP = 1.25;

/** Segments with the same key share one voice and can be sent as one utterance. */
function voiceKeyOf(r: ResolvedSegmentDubConfig): string {
  const ref = r.refAudioBase64 ? `${r.refAudioBase64.length}:${r.refAudioBase64.slice(-24)}` : '';
  return [
    r.provider,
    r.model,
    r.emotion,
    r.tone,
    r.customStyle ?? '',
    r.voiceName,
    r.edgeVoiceId,
    r.openaiVoiceId,
    r.elevenVoiceId ?? '',
    r.fishReferenceId ?? '',
    r.voiceId ?? '',
    r.localPitch ?? '',
    r.localSeed ?? '',
    ref,
  ].join('|');
}


const VOICE_POOL: TtsVoiceName[] = ['Kore', 'Charon', 'Puck', 'Fenrir', 'Zephyr', 'Leda', 'Orus', 'Aoede'];

export function isLocalEndpointUrl(rawUrl?: string): boolean {
  if (!rawUrl) return false;
  try {
    const u = new URL(rawUrl.trim());
    const h = u.hostname.toLowerCase();
    return h === 'localhost' || h === '127.0.0.1' || h === '::1';
  } catch {
    return false;
  }
}

export function buildStyleFromTone(tone: DubTonePreset, customStyle?: string): string {
  if (customStyle && customStyle.trim()) return customStyle.trim();
  if (tone === 'deep') {
    return 'Deep, rich, low-pitched studio dubbing voice with crisp diction';
  }
  if (tone === 'bright') {
    return 'Crisp, bright, energetic creator dubbing with natural pacing';
  }
  return 'Natural, balanced, clear studio dubbing narrator';
}

// groupCaptionWordsForDubbing is implemented in and re-exported from ./dubbingCatalog.ts

function base64ToArrayBuffer(b64: string): ArrayBuffer {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes.buffer;
}

function resampleLinear(input: Float32Array, fromRate: number, toRate: number): Float32Array {
  if (fromRate === toRate || input.length === 0) return input;
  const ratio = fromRate / toRate;
  const outLen = Math.max(1, Math.round(input.length / ratio));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const srcPos = i * ratio;
    const i0 = Math.floor(srcPos);
    const i1 = Math.min(input.length - 1, i0 + 1);
    const frac = srcPos - i0;
    out[i] = input[i0] * (1 - frac) + input[i1] * frac;
  }
  return out;
}

function trimEdgeSilence(samples: Float32Array, sampleRate: number): Float32Array {
  const threshold = 0.005;
  const padHead = Math.round(sampleRate * 0.035);
  const padTail = Math.round(sampleRate * 0.055);
  let start = 0;
  while (start < samples.length && Math.abs(samples[start]) < threshold) start++;
  let end = samples.length - 1;
  while (end > start && Math.abs(samples[end]) < threshold) end--;
  if (end <= start) return samples;
  const s = Math.max(0, start - padHead);
  const e = Math.min(samples.length, end + padTail);
  return samples.subarray(s, e);
}

function encodeMonoWavBlob(samples: Float32Array, sampleRate: number): Blob {
  const numSamples = samples.length;
  const dataBytes = numSamples * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataBytes, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    offset += 2;
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

export interface DubContinuity {
  previousText?: string;
  nextText?: string;
  previousRequestIds?: string[];
  seed?: number;
}

export interface DubSegmentAudio {
  arrayBuffer: ArrayBuffer;
  blob: Blob;
  mimeType: string;
  modelUsed: string;
  voiceName: string;
  requestId?: string;
  alignment?: CharAlignment;
}

function isCharAlignment(v: unknown): v is CharAlignment {
  const a = v as CharAlignment | undefined;
  return Boolean(
    a &&
      Array.isArray(a.characters) &&
      Array.isArray(a.startTimes) &&
      Array.isArray(a.endTimes) &&
      a.characters.length === a.startTimes.length &&
      a.characters.length === a.endTimes.length
  );
}

/**
 * Single-segment synthesis across Gemini, VoxCPM2 (direct localhost or server proxy),
 * ElevenLabs, and Fish Audio (FishAI).
 */
export async function synthesizeDubSegment(params: {
  text: string;
  secondText?: string;
  mode?: 'single' | 'dual';
  speakerOneName?: string;
  speakerTwoName?: string;
  options: DubSynthesisOptions;
  signal?: AbortSignal;
  onLocalStatus?: (label: string) => void;
  /** Surrounding text, earlier request ids and a seed; each server adapter uses what its vendor documents. */
  continuity?: DubContinuity;
  /** Ask for character timestamps where the vendor offers them (ElevenLabs). */
  wantAlignment?: boolean;
}): Promise<DubSegmentAudio> {
  const {
    text,
    secondText = '',
    mode = 'single',
    speakerOneName,
    speakerTwoName,
    options,
    signal,
    onLocalStatus,
    continuity,
    wantAlignment,
  } = params;

  // On-Device ClipCut Local Turkish ONNX Engine (EMA Lightning 48kHz / Supertonic ONNX)
  if (options.provider === 'clipcut_local') {
    const localInput =
      mode === 'dual' && secondText.trim() ? `${text.trim()} ${secondText.trim()}` : text.trim();
    const localModel: LocalTurkishTtsModelId = isLocalTtsModel(options.model) ? options.model : 'ema-lightning-tr';
    const res = await synthesizeLocalTurkishTts({
      text: localInput,
      model: localModel,
      speed: options.localSpeed ?? (options.tone === 'bright' ? 1.06 : options.tone === 'deep' ? 0.94 : 1.0),
      seed: options.localSeed ?? 42,
      pitchSemitones: options.localPitch ?? 0,
      onProgress: onLocalStatus,
    });
    const arrayBuffer = base64ToArrayBuffer(res.audioBase64);
    return {
      arrayBuffer,
      blob: new Blob([arrayBuffer], { type: res.mimeType }),
      mimeType: res.mimeType,
      modelUsed: res.modelUsed,
      voiceName: res.voiceName,
    };
  }

  const styleStr = buildStyleFromTone(options.tone, options.customStyle);

  // Direct browser-to-localhost path for VoxCPM2 running on user's own GPU PC!
  if (options.provider === 'voxcpm2' && isLocalEndpointUrl(options.voxcpm2BaseUrl)) {
    const emoSpec = DUB_EMOTIONS.find((e) => e.id === options.emotion) ?? DUB_EMOTIONS[0];
    const styleParts = [emoSpec.voxcpmPrompt, options.customStyle?.trim() || ''].filter(Boolean);
    const prefix = styleParts.length > 0 ? `(${styleParts.join(', ')}) ` : '';
    const voxInput =
      mode === 'dual' && secondText.trim()
        ? `${prefix}${text.trim()} ${secondText.trim()}`
        : `${prefix}${text.trim()}`;

    const base = options.voxcpm2BaseUrl!.trim().replace(/\/+$/, '');
    const payload: Record<string, unknown> = {
      model: options.model || 'openbmb/VoxCPM2',
      input: voxInput,
      voice: 'default',
      response_format: 'wav',
      stream: false,
    };
    if (options.refAudioBase64 && options.refAudioBase64.startsWith('data:audio/')) {
      payload.ref_audio = options.refAudioBase64;
      if (options.refText?.trim()) payload.ref_text = options.refText.trim();
    }

    let resp: Response;
    try {
      resp = await fetch(`${base}/v1/audio/speech`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal,
        body: JSON.stringify(payload),
      });
    } catch {
      throw new Error(
        `Yerel VoxCPM2 sunucusuna (${base}) bağlanılamadı. Bilgisayarınızda "vllm serve openbmb/VoxCPM2 --omni --port 8000" çalıştığından emin olun veya Cloudflare tünel adresi kullanın.`
      );
    }
    if (!resp.ok) {
      const errTxt = await resp.text().catch(() => '');
      throw new Error(`VoxCPM2 HTTP ${resp.status}: ${errTxt.slice(0, 220)}`);
    }
    const arrayBuffer = await resp.arrayBuffer();
    const mimeType = resp.headers.get('content-type')?.split(';')[0] || 'audio/wav';
    return {
      arrayBuffer,
      blob: new Blob([arrayBuffer], { type: mimeType }),
      mimeType,
      modelUsed: String(payload.model),
      voiceName: options.refAudioBase64 ? 'VoxCPM2 (Klon)' : 'VoxCPM2',
    };
  }

  // Resolve voiceName field cleanly for Edge & OpenAI vs Gemini
  const resolvedVoiceName =
    options.provider === 'edge'
      ? options.edgeVoiceId || options.model || 'tr-TR-AhmetNeural'
      : options.provider === 'openai'
        ? options.openaiVoiceId || 'coral'
        : options.voiceName;

  // Unified server proxy route for Edge Neural, OpenAI, Gemini, ElevenLabs, Fish Audio, and tunnel VoxCPM2
  let lastErr: Error | null = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    try {
      const resp = await fetch('/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal,
        body: JSON.stringify({
          provider: options.provider,
          model: options.model,
          text: text.trim(),
          secondText: mode === 'dual' ? secondText.trim() : '',
          mode,
          voiceName: resolvedVoiceName,
          secondVoiceName: options.secondVoiceName || 'Puck',
          style: styleStr,
          tone: options.tone,
          emotion: options.emotion,
          speakerOneName,
          speakerTwoName,
          voxcpm2BaseUrl: options.voxcpm2BaseUrl,
          refAudioBase64: options.refAudioBase64,
          refText: options.refText,
          ...buildCloudTtsFields(options),
          ...(continuity?.previousText ? { previousText: continuity.previousText } : {}),
          ...(continuity?.nextText ? { nextText: continuity.nextText } : {}),
          ...(continuity?.previousRequestIds?.length ? { previousRequestIds: continuity.previousRequestIds.slice(-3) } : {}),
          ...(typeof continuity?.seed === 'number' ? { seed: continuity.seed } : {}),
          ...(wantAlignment ? { wantAlignment: true } : {}),
        }),
      });
      const data = (await resp.json()) as {
        audioBase64?: string;
        mimeType?: string;
        modelUsed?: string;
        voiceName?: string;
        error?: string;
        requestId?: string;
        alignment?: CharAlignment;
      };
      if (!resp.ok || !data.audioBase64) {
        const msg = data.error || `Dublaj HTTP ${resp.status}`;
        if ((resp.status === 429 || resp.status >= 500) && attempt === 0) {
          lastErr = new Error(msg);
          await new Promise((r) => setTimeout(r, 900));
          continue;
        }
        throw new Error(msg);
      }
      const arrayBuffer = base64ToArrayBuffer(data.audioBase64);
      const mimeType = data.mimeType || 'audio/wav';
      return {
        arrayBuffer,
        blob: new Blob([arrayBuffer], { type: mimeType }),
        mimeType,
        modelUsed: data.modelUsed || options.model,
        voiceName: data.voiceName || options.voiceName,
        requestId: typeof data.requestId === 'string' ? data.requestId : undefined,
        alignment: isCharAlignment(data.alignment) ? data.alignment : undefined,
      };
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') throw err;
      lastErr = err instanceof Error ? err : new Error(String(err));
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 700));
      }
    }
  }
  throw lastErr || new Error('Dubbing request failed');
}

/**
 * Synthesize an entire timestamped transcript (original or translation) into one
 * single time-aligned 24kHz WAV dubbing track ready for Track A1.
 */
export async function synthesizeTimeAlignedTranscriptDub(
  params: DubFullTranscriptParams
): Promise<DubFullTranscriptResult> {
  const {
    words,
    speakers,
    voiceName,
    autoMultiSpeaker,
    lang,
    signal,
    onProgress,
  } = params;

  const segments = groupCaptionWordsForDubbing(words);
  if (segments.length === 0) {
    throw new Error(
      lang === 'tr'
        ? 'Dublajlanacak aktif transkript cümlesi bulunamadı.'
        : 'No active transcript sentences found to dub.'
    );
  }

  // Build deterministic voice maps across ALL providers when multi-speaker dubbing is enabled
  const speakerVoiceMap = new Map<string, TtsVoiceName>();
  const speakerElevenMap = new Map<string, string>();
  const speakerEdgeMap = new Map<string, string>();
  const speakerOpenAiMap = new Map<string, string>();
  const speakerGenericMap = new Map<string, string>();
  const speakerIndexMap = new Map<string, number>();
  const orderedGenericPool = orderGenericVoicePool(params.voiceId, params.genericVoicePool);

  const orderedPool: TtsVoiceName[] = [
    voiceName,
    ...VOICE_POOL.filter((v) => v !== voiceName),
  ];
  const orderedElevenPool: string[] = [
    params.elevenVoiceId || ELEVENLABS_VOICE_PRESETS[0].id,
    ...ELEVENLABS_VOICE_PRESETS.map((v) => v.id).filter(
      (id) => id !== (params.elevenVoiceId || ELEVENLABS_VOICE_PRESETS[0].id)
    ),
  ];
  const orderedEdgePool: string[] = orderEdgeVoicePool(params.edgeVoiceId || EDGE_VOICE_PRESETS[0].id);
  const orderedOpenAiPool: string[] = [
    params.openaiVoiceId || OPENAI_VOICE_PRESETS[0].id,
    ...OPENAI_VOICE_PRESETS.map((v) => v.id).filter(
      (id) => id !== (params.openaiVoiceId || OPENAI_VOICE_PRESETS[0].id)
    ),
  ];

  const speakerById = new Map<string, SpeakerProfile>();
  for (const sp of speakers) {
    if (sp.id) speakerById.set(sp.id, sp);
  }

  const distinctIds: string[] = [];
  for (const sp of speakers) {
    if (sp.id && !distinctIds.includes(sp.id)) distinctIds.push(sp.id);
  }
  for (const seg of segments) {
    if (seg.speakerId && !distinctIds.includes(seg.speakerId)) {
      distinctIds.push(seg.speakerId);
    }
  }
  distinctIds.forEach((id, idx) => {
    speakerIndexMap.set(id, idx);
    speakerVoiceMap.set(id, orderedPool[idx % orderedPool.length]);
    speakerElevenMap.set(id, orderedElevenPool[idx % orderedElevenPool.length]);
    speakerEdgeMap.set(id, orderedEdgePool[idx % orderedEdgePool.length]);
    speakerOpenAiMap.set(id, orderedOpenAiPool[idx % orderedOpenAiPool.length]);
    if (orderedGenericPool.length > 0) {
      speakerGenericMap.set(id, orderedGenericPool[idx % orderedGenericPool.length]);
    }
  });

  const TARGET_SR = 24000;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const decodeCtx = new AudioCtx();

  interface DecodedSegment {
    segment: DubbingSegment;
    samples: Float32Array;
  }

  const decoded: DecodedSegment[] = [];
  let modelUsed = params.model || 'edge';
  const usedVoices = new Set<string>();

  // Resolve every segment's voice first, so a speaker's continuing speech can be sent as one
  // utterance (more context per request gives more natural prosody with every vendor).
  const resolvedList = segments.map((seg) =>
    resolveDubSegmentConfig({
      segment: seg,
      segmentOverride: params.segmentOverrides?.[seg.index],
      speaker: seg.speakerId ? speakerById.get(seg.speakerId) : undefined,
      autoMultiSpeaker,
      defaults: params,
      pools: {
        gemini: speakerVoiceMap,
        edge: speakerEdgeMap,
        openai: speakerOpenAiMap,
        eleven: speakerElevenMap,
        generic: speakerGenericMap,
      },
    })
  );
  const utterances = groupSegmentsIntoUtterances(segments, resolvedList.map(voiceKeyOf));
  const piecesBySegment: Float32Array[] = new Array(segments.length);
  // Vendor request ids per voice, for ElevenLabs request stitching (last three only).
  const requestIdsByKey = new Map<string, string[]>();

  try {
    for (let ui = 0; ui < utterances.length; ui++) {
      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      const utt = utterances[ui];
      const firstSeg = segments[utt.members[0]];
      const spProfile = firstSeg.speakerId ? speakerById.get(firstSeg.speakerId) : undefined;
      const spIdx = firstSeg.speakerId ? (speakerIndexMap.get(firstSeg.speakerId) ?? 0) : 0;
      const resolved = resolvedList[utt.members[0]];

      const {
        provider: segProvider,
        tone: segTone,
        voiceName: segVoice,
        edgeVoiceId: segEdgeVoice,
        openaiVoiceId: segOpenAiVoice,
        elevenVoiceId: segElevenVoice,
        voiceId: segVoiceId,
        refAudioBase64: segRefAudio,
      } = resolved;

      const labelVoice =
        spProfile?.name
          ? `${spProfile.name}${spProfile.dubVoiceName ? ` · ${spProfile.dubVoiceName}` : ''}${spProfile.cloneRefAudioBase64 ? ' (Klon)' : ''}`
          : segProvider === 'clipcut_local'
            ? localModelName(resolved.model)
            : segProvider === 'edge'
              ? EDGE_VOICE_PRESETS.find((v) => v.id === segEdgeVoice)?.tr.split(' · ')[0] || segEdgeVoice.split('-')[2]?.replace('Neural', '') || 'Edge'
              : segProvider === 'openai'
                ? `OpenAI ${segOpenAiVoice}`
                : segProvider === 'gemini'
                  ? segVoice
                  : segProvider === 'voxcpm2'
                    ? segRefAudio
                      ? 'VoxCPM2 (Klon)'
                      : 'VoxCPM2'
                    : segProvider === 'elevenlabs'
                      ? ELEVENLABS_VOICE_PRESETS.find((v) => v.id === segElevenVoice)?.tr.split(' · ')[0] ||
                        'ElevenLabs'
                      : segProvider === 'fishaudio'
                        ? 'Fish Audio'
                        : `${providerDisplayName(segProvider)}${segVoiceId ? ` · ${segVoiceId}` : ''}`;
      usedVoices.add(labelVoice);

      const toneSpeedOffset = segTone === 'bright' ? 0.05 : segTone === 'deep' ? -0.05 : 0;
      const baseLocalSpeed = spIdx % 2 === 1 ? 1.03 : 0.98;
      const lines = utt.members.length;

      onProgress?.({
        completed: ui,
        total: utterances.length,
        currentText: utt.text,
        stage:
          lang === 'tr'
            ? `Konuşma ${ui + 1} / ${utterances.length}${lines > 1 ? ` (${lines} cümle)` : ''} dublajlanıyor (${labelVoice})...`
            : `Dubbing utterance ${ui + 1} / ${utterances.length}${lines > 1 ? ` (${lines} lines)` : ''} (${labelVoice})...`,
      });

      const neighbours = neighbourTexts(utterances, ui);
      const earlierIds = requestIdsByKey.get(utt.key) ?? [];
      const res = await synthesizeDubSegment({
        text: utt.text,
        mode: 'single',
        options: {
          ...resolvedToSynthesisOptions(params, resolved),
          ...(() => {
            const v = localVoiceFor({
              speakerPitch: resolved.localPitch,
              speakerSeed: resolved.localSeed,
              basePitch: params.localPitch,
              baseSeed: params.localSeed,
              speakerIndex: spIdx,
              speakerCount: firstSeg.speakerId ? speakerIndexMap.size : 1,
            });
            return { localPitch: v.pitch, localSeed: v.seed };
          })(),
          localSpeed: Math.max(0.82, Math.min(1.22, baseLocalSpeed + toneSpeedOffset)),
        },
        continuity: {
          previousText: neighbours.previousText,
          nextText: neighbours.nextText,
          previousRequestIds: earlierIds.length > 0 ? earlierIds.slice(-3) : undefined,
          seed: speakerSeed(utt.speakerId),
        },
        wantAlignment: segProvider === 'elevenlabs' && lines > 1,
        signal,
        onLocalStatus: (lbl) =>
          onProgress?.({
            completed: ui,
            total: utterances.length,
            currentText: utt.text,
            stage: lbl,
          }),
      });
      if (res.requestId) requestIdsByKey.set(utt.key, [...earlierIds, res.requestId].slice(-3));

      modelUsed = res.modelUsed;
      const audioBuf = await decodeCtx.decodeAudioData(res.arrayBuffer.slice(0));
      const ch0 = audioBuf.getChannelData(0);
      const resampled = resampleLinear(ch0, audioBuf.sampleRate, TARGET_SR);

      if (lines === 1) {
        piecesBySegment[utt.members[0]] = trimEdgeSilence(resampled, TARGET_SR);
        continue;
      }
      // Split the utterance back into its sentences so each starts at its own time.
      const spans = memberSpans(utt.members.map((m) => segments[m].text));
      const cuts =
        (res.alignment ? cutTimesFromAlignment(res.alignment, utt.text, spans) : null) ??
        cutTimesBySilence(resampled, TARGET_SR, spans);
      const pieces = sliceAt(resampled, TARGET_SR, cuts);
      utt.members.forEach((m, k) => {
        piecesBySegment[m] = trimEdgeSilence(pieces[k] ?? new Float32Array(0), TARGET_SR);
      });
    }

    segments.forEach((segment, i) => {
      decoded.push({ segment, samples: piecesBySegment[i] ?? new Float32Array(0) });
    });

    onProgress?.({
      completed: utterances.length,
      total: utterances.length,
      stage:
        lang === 'tr'
          ? 'Zaman hizalı 24kHz WAV dublaj kanalı birleştiriliyor...'
          : 'Assembling time-aligned 24kHz WAV dub track...',
    });

    interface Placement {
      startSample: number;
      samples: Float32Array;
    }

    const placements: Placement[] = [];
    let cursorSec = 0;

    for (let i = 0; i < decoded.length; i++) {
      const item = decoded[i];
      if (item.samples.length === 0) continue;
      const nextSeg = decoded[i + 1]?.segment;
      const startSec = Math.max(item.segment.startTime, cursorSec);
      let clipSamples = item.samples;
      let clipDurSec = clipSamples.length / TARGET_SR;

      if (nextSeg) {
        const availableSec = Math.max(0.45, nextSeg.startTime - startSec - 0.05);
        if (clipDurSec > availableSec && availableSec > 0.45) {
          // Speed up without changing pitch, at most 25% so speech stays natural.
          const appliedFactor = Math.min(MAX_FIT_SPEEDUP, clipDurSec / availableSec);
          clipSamples = timeStretchWsola(clipSamples, appliedFactor, TARGET_SR);
          clipDurSec = clipSamples.length / TARGET_SR;
        }
      }

      const startSample = Math.round(startSec * TARGET_SR);
      placements.push({ startSample, samples: clipSamples });
      cursorSec = startSec + clipDurSec + 0.05;
    }

    const lastTranscriptEnd = segments[segments.length - 1].endTime + 0.35;
    const totalDurationSec = Math.max(lastTranscriptEnd, cursorSec + 0.25);
    const totalSamples = Math.max(TARGET_SR, Math.ceil(totalDurationSec * TARGET_SR));
    const master = new Float32Array(totalSamples);

    const fadeSamples = Math.round(TARGET_SR * 0.012);

    for (const p of placements) {
      const len = p.samples.length;
      for (let j = 0; j < len; j++) {
        const idx = p.startSample + j;
        if (idx >= totalSamples) break;
        let gain = 1;
        if (j < fadeSamples) gain = j / fadeSamples;
        else if (j > len - fadeSamples) gain = Math.max(0, (len - j) / fadeSamples);
        const mixed = master[idx] + p.samples[j] * gain;
        master[idx] = Math.max(-0.98, Math.min(0.98, mixed));
      }
    }

    const wavBlob = encodeMonoWavBlob(master, TARGET_SR);
    const spokenText = segments.map((s) => s.text).join(' ');

    return {
      wavBlob,
      durationSec: totalSamples / TARGET_SR,
      segmentsCount: segments.length,
      spokenText,
      modelUsed,
      voiceSummary: Array.from(usedVoices).join(' + '),
    };
  } finally {
    await decodeCtx.close().catch(() => {});
  }
}
