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
} from './dubNaturalness';
import {
  assembleDubTrack,
  correctionVoiceStands,
  DUB_SAMPLE_RATE,
  matchCorrections,
  type DubPiece,
} from './dubRevision';
import { MAX_FIT_SPEEDUP } from './dubNaturalness';
import { assignSpeakerVoices, voiceGenderOf } from './speakerVoices';

export * from './dubbingCatalog';

/** Display name of a local model, for progress lines and the voice list. */
function localModelName(model: string): string {
  if (model === 'supertonic-onnx') return 'Supertonic';
  return BROWSER_TTS_MODELS.find((m) => m.id === model)?.name ?? 'EMA Lightning';
}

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

export function encodeMonoWavBlob(samples: Float32Array, sampleRate: number): Blob {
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
    view.setInt16(offset, Math.round(clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff), true);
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

/** A refused speech request; `status` tells a bad request from a busy service. */
export class DubRequestError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message);
  }
}

/**
 * Speech made by a dub that did not finish, so the next try does not pay for it again.
 * Emptied when a dub completes: dubbing the same text once more should give a new reading.
 */
const unfinishedSpeech = new Map<string, DubSegmentAudio>();
const UNFINISHED_SPEECH_MAX_BYTES = 150 * 1024 * 1024;

function rememberSpeech(key: string, audio: DubSegmentAudio): void {
  unfinishedSpeech.set(key, audio);
  let bytes = 0;
  for (const a of unfinishedSpeech.values()) bytes += a.arrayBuffer.byteLength;
  for (const [k, a] of unfinishedSpeech) {
    if (bytes <= UNFINISHED_SPEECH_MAX_BYTES || k === key) break;
    unfinishedSpeech.delete(k);
    bytes -= a.arrayBuffer.byteLength;
  }
}

/** Failures in a row after which the service itself is the problem, not a line. */
const MAX_FAILURES_IN_A_ROW = 3;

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
        throw new DubRequestError(msg, resp.status);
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
      // The same request would be refused again.
      if (err instanceof DubRequestError && err.status >= 400 && err.status < 500) throw err;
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
  const primaryEdge = params.edgeVoiceId || EDGE_VOICE_PRESETS[0].id;
  // Voices of another language are left out: they read this one with a heavy accent.
  const orderedEdgePool: string[] = orderEdgeVoicePool(primaryEdge).filter(
    (id) => id === primaryEdge || id.slice(0, 2) === primaryEdge.slice(0, 2) || /Multilingual/.test(id)
  );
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
  distinctIds.forEach((id, idx) => speakerIndexMap.set(id, idx));

  // A speaker with a voice of their own does not use one up.
  const withoutVoice = distinctIds
    .filter((id) => !speakerById.get(id)?.dubVoiceId)
    .map((id) => ({ id, gender: speakerById.get(id)?.voiceGender }));
  const genderOf = (voiceId: string) => voiceGenderOf(voiceId, params.genericVoiceGenders);
  const pools = {
    gemini: assignSpeakerVoices(orderedPool, withoutVoice, genderOf),
    edge: assignSpeakerVoices(orderedEdgePool, withoutVoice, genderOf),
    openai: assignSpeakerVoices(orderedOpenAiPool, withoutVoice, genderOf),
    eleven: assignSpeakerVoices(orderedElevenPool, withoutVoice, genderOf),
    generic: assignSpeakerVoices(orderedGenericPool, withoutVoice, genderOf),
  };

  const TARGET_SR = DUB_SAMPLE_RATE;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const decodeCtx = new AudioCtx();

  const decoded: DubPiece[] = [];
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
      pools,
    })
  );
  // Lines the user corrected in the last dub: the corrected audio stays when the voice is
  // still the same, otherwise the corrected text is read with the new voice.
  const corrections = matchCorrections(segments, params.corrections ?? []);
  const keptAudio = corrections.map((c, i) =>
    c && c.samples.length > 0 && correctionVoiceStands(c, resolvedToSynthesisOptions(params, resolvedList[i]))
      ? c
      : undefined
  );
  const spokenSegments = segments.map((seg, i) => ({ ...seg, text: corrections[i]?.text ?? seg.text }));
  const utterances = groupSegmentsIntoUtterances(
    spokenSegments,
    resolvedList.map((r, i) => (keptAudio[i] ? `kept:${i}` : voiceKeyOf(r)))
  );
  const piecesBySegment: Float32Array[] = new Array(segments.length);
  const optionsBySegment: DubSynthesisOptions[] = new Array(segments.length);
  // Vendor request ids per voice, for ElevenLabs request stitching (last three only).
  const requestIdsByKey = new Map<string, string[]>();
  const failedLines: number[] = [];
  let failuresInARow = 0;
  let failure: Error | undefined;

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
      const kept = keptAudio[utt.members[0]];
      if (kept) {
        piecesBySegment[utt.members[0]] = kept.samples;
        optionsBySegment[utt.members[0]] = kept.options;
        continue;
      }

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
      const localVoice = localVoiceFor({
        speakerPitch: resolved.localPitch,
        speakerSeed: resolved.localSeed,
        basePitch: params.localPitch,
        baseSeed: params.localSeed,
        speakerIndex: spIdx,
        speakerCount: firstSeg.speakerId ? speakerIndexMap.size : 1,
      });
      const uttOptions: DubSynthesisOptions = {
        ...resolvedToSynthesisOptions(params, resolved),
        localPitch: localVoice.pitch,
        localSeed: localVoice.seed,
        localSpeed: Math.max(0.82, Math.min(1.22, baseLocalSpeed + toneSpeedOffset)),
      };
      for (const m of utt.members) optionsBySegment[m] = uttOptions;
      const { refAudioBase64: ref, ...keyOptions } = uttOptions;
      const speechKey = JSON.stringify([
        utt.text,
        keyOptions,
        ref ? `${ref.length}:${ref.slice(-64)}` : '',
        neighbours.previousText,
        neighbours.nextText,
        utt.speakerId,
      ]);
      let res: DubSegmentAudio;
      let audioBuf: AudioBuffer;
      try {
        res =
          unfinishedSpeech.get(speechKey) ??
          (await synthesizeDubSegment({
            text: utt.text,
            mode: 'single',
            options: uttOptions,
            continuity: {
              ...neighbours,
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
          }));
        audioBuf = await decodeCtx.decodeAudioData(res.arrayBuffer.slice(0));
        rememberSpeech(speechKey, res);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') throw err;
        failure = err instanceof Error ? err : new Error(String(err));
        failedLines.push(...utt.members);
        failuresInARow += 1;
        if (failuresInARow >= MAX_FAILURES_IN_A_ROW) break;
        continue;
      }
      failuresInARow = 0;
      if (res.requestId) requestIdsByKey.set(utt.key, [...earlierIds, res.requestId].slice(-3));

      modelUsed = res.modelUsed;
      const ch0 = audioBuf.getChannelData(0);
      const resampled = resampleLinear(ch0, audioBuf.sampleRate, TARGET_SR);

      if (lines === 1) {
        piecesBySegment[utt.members[0]] = trimEdgeSilence(resampled, TARGET_SR);
        continue;
      }
      // Split the utterance back into its sentences so each starts at its own time.
      const spans = memberSpans(utt.members.map((m) => spokenSegments[m].text));
      const cuts =
        (res.alignment ? cutTimesFromAlignment(res.alignment, utt.text, spans) : null) ??
        cutTimesBySilence(resampled, TARGET_SR, spans);
      const pieces = sliceAt(resampled, TARGET_SR, cuts);
      utt.members.forEach((m, k) => {
        piecesBySegment[m] = trimEdgeSilence(pieces[k] ?? new Float32Array(0), TARGET_SR);
      });
    }

    // One bad line should not cost the whole dub, but a dub that is mostly holes is no dub.
    const readyLines = piecesBySegment.filter(Boolean).length;
    if (
      failure &&
      (readyLines === 0 ||
        failuresInARow >= MAX_FAILURES_IN_A_ROW ||
        failedLines.length > Math.max(1, segments.length / 4))
    ) {
      throw new Error(
        readyLines === 0
          ? failure.message
          : lang === 'tr'
            ? `${failure.message} (${segments.length} cümlenin ${readyLines} tanesi hazır ve saklandı. Yeniden denediğinizde kalan yerden devam eder.)`
            : `${failure.message} (${readyLines} of ${segments.length} lines are ready and kept. Try again to continue from there.)`
      );
    }

    segments.forEach((segment, i) => {
      const kept = keptAudio[i];
      decoded.push({
        segment,
        samples: piecesBySegment[i] ?? new Float32Array(0),
        ...(kept ? { speedup: kept.speedup, faded: true } : {}),
      });
    });

    onProgress?.({
      completed: utterances.length,
      total: utterances.length,
      stage:
        lang === 'tr'
          ? 'Zaman hizalı 24kHz WAV dublaj kanalı birleştiriliyor...'
          : 'Assembling time-aligned 24kHz WAV dub track...',
    });

    const { samples: master, placements } = assembleDubTrack(decoded, TARGET_SR);

    const wavBlob = encodeMonoWavBlob(master, TARGET_SR);
    const spokenText = segments.map((s) => s.text).join(' ');

    if (failedLines.length === 0) unfinishedSpeech.clear();

    return {
      wavBlob,
      durationSec: master.length / TARGET_SR,
      segmentsCount: segments.length,
      spokenText,
      modelUsed,
      voiceSummary: Array.from(usedVoices).join(' + '),
      segments,
      placements,
      options: optionsBySegment,
      readings: corrections.map((c, i) => c && { text: c.text, take: keptAudio[i] || c.text !== c.captionText ? c.take : 0 }),
      failedLines,
      failureReason: failure?.message,
      rushedLines: placements.flatMap((p, i) =>
        p.end > p.start && (p.speedup > MAX_FIT_SPEEDUP + 0.01 || p.start - segments[i].startTime > 1) ? [i] : []
      ),
    };
  } finally {
    await decodeCtx.close().catch(() => {});
  }
}

/** One line read again, trimmed and at the dub's sample rate. */
export async function synthesizeDubLine(params: {
  text: string;
  options: DubSynthesisOptions;
  speakerId?: string;
  take: number;
  previousText?: string;
  nextText?: string;
  signal?: AbortSignal;
  onLocalStatus?: (label: string) => void;
}): Promise<{ samples: Float32Array; wavBlob: Blob }> {
  const res = await synthesizeDubSegment({
    text: params.text,
    options: params.options,
    continuity: {
      previousText: params.previousText,
      nextText: params.nextText,
      seed: (speakerSeed(params.speakerId) + params.take) >>> 0,
    },
    signal: params.signal,
    onLocalStatus: params.onLocalStatus,
  });
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx();
  try {
    const audio = await ctx.decodeAudioData(res.arrayBuffer.slice(0));
    const samples = trimEdgeSilence(
      resampleLinear(audio.getChannelData(0), audio.sampleRate, DUB_SAMPLE_RATE),
      DUB_SAMPLE_RATE
    ).slice();
    return { samples, wavBlob: encodeMonoWavBlob(samples, DUB_SAMPLE_RATE) };
  } finally {
    await ctx.close().catch(() => {});
  }
}
