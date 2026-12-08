/**
 * Streaming MP4 / MOV Audio-Only Track Extractor (ISO/IEC 14496-12)
 *
 * Solves Chromium's 2 GiB Blob.arrayBuffer() NotReadableError & AudioContext.decodeAudioData() OOM
 * on 90-minute / multi-gigabyte MP4 match videos by:
 *   1. Walking top-level MP4 boxes via tiny 16-byte file.slice() calls (skipping multi-GB mdat video bytes).
 *   2. Reading ONLY the compact `moov` box to locate the `soun` (AAC `mp4a`) track sample table.
 *   3. Slicing ONLY the compressed AAC audio frames for the requested [startSec, durationSec] range
 *      in 3-minute ADTS chunks (~3 MB each), decoding & downsampling each chunk to 16 kHz mono Float32.
 */

interface Mp4BoxHeader {
  type: string;
  offset: number;
  size: number;
  headerSize: number;
}

interface AacAudioConfig {
  audioObjectType: number; // e.g. 2 = AAC-LC
  samplingFreqIndex: number; // 0..12
  sampleRate: number;
  channelConfig: number; // 1..7
}

interface ParsedAudioTrack {
  timescale: number;
  durationSec: number;
  aacConfig: AacAudioConfig;
  sampleSizes: Uint32Array;
  sampleOffsets: Float64Array; // 64-bit safe file byte offsets (exact up to 9 PB)
  sampleStartTimesSec: Float64Array;
}

const AAC_SAMPLE_RATES = [
  96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350,
];

function readFourCC(view: DataView, pos: number): string {
  return String.fromCharCode(
    view.getUint8(pos),
    view.getUint8(pos + 1),
    view.getUint8(pos + 2),
    view.getUint8(pos + 3)
  );
}

function readUint64AsNumber(view: DataView, pos: number): number {
  const hi = view.getUint32(pos, false);
  const lo = view.getUint32(pos + 4, false);
  return hi * 4294967296 + lo;
}

async function readFileSlice(blob: Blob, start: number, end: number): Promise<ArrayBuffer> {
  const safeStart = Math.max(0, Math.min(blob.size, start));
  const safeEnd = Math.max(safeStart, Math.min(blob.size, end));
  const slice = blob.slice(safeStart, safeEnd);
  try {
    return await slice.arrayBuffer();
  } catch {
    return await new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        if (reader.result instanceof ArrayBuffer) resolve(reader.result);
        else reject(new Error('FileReader slice failed'));
      };
      reader.onerror = () => reject(reader.error || new Error('FileReader slice error'));
      reader.readAsArrayBuffer(slice);
    });
  }
}

async function findTopLevelMoovBox(blob: Blob): Promise<Mp4BoxHeader | null> {
  let pos = 0;
  let guard = 0;
  while (pos + 8 <= blob.size && guard < 256) {
    guard++;
    const hdrBuf = await readFileSlice(blob, pos, Math.min(blob.size, pos + 16));
    if (hdrBuf.byteLength < 8) break;
    const view = new DataView(hdrBuf);
    const size32 = view.getUint32(0, false);
    const type = readFourCC(view, 4);
    let size = size32;
    let headerSize = 8;

    if (size32 === 1 && hdrBuf.byteLength >= 16) {
      size = readUint64AsNumber(view, 8);
      headerSize = 16;
    } else if (size32 === 0) {
      size = blob.size - pos;
    }

    if (size < headerSize || pos + size > blob.size + 16) {
      break;
    }

    if (type === 'moov') {
      return { type, offset: pos, size, headerSize };
    }
    pos += size;
  }
  return null;
}

function listChildBoxes(
  view: DataView,
  start: number,
  end: number
): Array<{ type: string; offset: number; size: number; dataStart: number; dataEnd: number }> {
  const boxes: Array<{ type: string; offset: number; size: number; dataStart: number; dataEnd: number }> = [];
  let pos = start;
  while (pos + 8 <= end) {
    const size32 = view.getUint32(pos, false);
    const type = readFourCC(view, pos + 4);
    let size = size32;
    let headerSize = 8;
    if (size32 === 1 && pos + 16 <= end) {
      size = readUint64AsNumber(view, pos + 8);
      headerSize = 16;
    } else if (size32 === 0) {
      size = end - pos;
    }
    if (size < headerSize) break;
    const boxEnd = Math.min(end, pos + size);
    boxes.push({
      type,
      offset: pos,
      size,
      dataStart: pos + headerSize,
      dataEnd: boxEnd,
    });
    pos = boxEnd;
  }
  return boxes;
}

function parseAacConfigFromEsds(
  view: DataView,
  start: number,
  end: number,
  fallbackRate: number,
  fallbackChannels: number
): AacAudioConfig {
  // Scan inside esds (FullBox: 4 bytes version/flags + descriptors) for DecoderSpecificInfo tag 0x05
  let pos = start + 4;
  while (pos + 4 < end) {
    const tag = view.getUint8(pos);
    if (tag === 0x05) {
      // Read expandable size (1..4 bytes with MSB continuation bit)
      let lenPos = pos + 1;
      let descLen = 0;
      for (let i = 0; i < 4 && lenPos < end; i++) {
        const b = view.getUint8(lenPos++);
        descLen = (descLen << 7) | (b & 0x7f);
        if ((b & 0x80) === 0) break;
      }
      if (descLen >= 2 && lenPos + 2 <= end) {
        const b0 = view.getUint8(lenPos);
        const b1 = view.getUint8(lenPos + 1);
        const audioObjectType = (b0 >> 3) & 0x1f;
        const samplingFreqIndex = ((b0 & 0x07) << 1) | ((b1 >> 7) & 0x01);
        const channelConfig = (b1 >> 3) & 0x0f;
        const sampleRate = AAC_SAMPLE_RATES[samplingFreqIndex] || fallbackRate || 48000;
        if (audioObjectType >= 1 && audioObjectType <= 4 && samplingFreqIndex < AAC_SAMPLE_RATES.length) {
          return {
            audioObjectType: audioObjectType === 5 ? 2 : audioObjectType, // SBR uses LC core in ADTS
            samplingFreqIndex,
            sampleRate,
            channelConfig: Math.max(1, Math.min(7, channelConfig || fallbackChannels || 2)),
          };
        }
      }
    }
    pos++;
  }

  let bestIdx = 3; // 48000 Hz default
  let bestDiff = Infinity;
  for (let i = 0; i < AAC_SAMPLE_RATES.length; i++) {
    const diff = Math.abs(AAC_SAMPLE_RATES[i] - (fallbackRate || 48000));
    if (diff < bestDiff) {
      bestDiff = diff;
      bestIdx = i;
    }
  }
  return {
    audioObjectType: 2,
    samplingFreqIndex: bestIdx,
    sampleRate: AAC_SAMPLE_RATES[bestIdx],
    channelConfig: Math.max(1, Math.min(7, fallbackChannels || 2)),
  };
}

function parseAacTrackFromMoov(moovBuf: ArrayBuffer): ParsedAudioTrack | null {
  const view = new DataView(moovBuf);
  const topBoxes = listChildBoxes(view, 0, moovBuf.byteLength);

  for (const trak of topBoxes) {
    if (trak.type !== 'trak') continue;
    const trakChildren = listChildBoxes(view, trak.dataStart, trak.dataEnd);
    const mdia = trakChildren.find((b) => b.type === 'mdia');
    if (!mdia) continue;

    const mdiaChildren = listChildBoxes(view, mdia.dataStart, mdia.dataEnd);
    const hdlr = mdiaChildren.find((b) => b.type === 'hdlr');
    if (!hdlr || hdlr.dataStart + 12 > hdlr.dataEnd) continue;
    const handlerType = readFourCC(view, hdlr.dataStart + 8);
    if (handlerType !== 'soun') continue;

    // Parse mdhd timescale & duration
    let timescale = 48000;
    let mdhdDur = 0;
    const mdhd = mdiaChildren.find((b) => b.type === 'mdhd');
    if (mdhd && mdhd.dataStart + 24 <= mdhd.dataEnd) {
      const version = view.getUint8(mdhd.dataStart);
      if (version === 1 && mdhd.dataStart + 32 <= mdhd.dataEnd) {
        timescale = view.getUint32(mdhd.dataStart + 20, false) || 48000;
        mdhdDur = readUint64AsNumber(view, mdhd.dataStart + 24);
      } else {
        timescale = view.getUint32(mdhd.dataStart + 12, false) || 48000;
        mdhdDur = view.getUint32(mdhd.dataStart + 16, false);
      }
    }

    const minf = mdiaChildren.find((b) => b.type === 'minf');
    if (!minf) continue;
    const stbl = listChildBoxes(view, minf.dataStart, minf.dataEnd).find((b) => b.type === 'stbl');
    if (!stbl) continue;
    const stblChildren = listChildBoxes(view, stbl.dataStart, stbl.dataEnd);

    // 1. stsd -> mp4a -> esds
    const stsd = stblChildren.find((b) => b.type === 'stsd');
    if (!stsd || stsd.dataStart + 16 > stsd.dataEnd) continue;
    const entries = listChildBoxes(view, stsd.dataStart + 8, stsd.dataEnd);
    const mp4a = entries.find((e) => e.type === 'mp4a');
    if (!mp4a || mp4a.dataStart + 28 > mp4a.dataEnd) continue;

    const channelCount = view.getUint16(mp4a.dataStart + 16, false) || 2;
    const sampleRateFixed = view.getUint32(mp4a.dataStart + 24, false) >>> 16;
    // AudioSampleEntry header is 28 bytes (or 44/64 bytes for QuickTime v1/v2)
    let childScanStart = mp4a.dataStart + 28;
    const qtVersion = view.getUint16(mp4a.dataStart + 8, false);
    if (qtVersion === 1) childScanStart += 16;
    else if (qtVersion === 2) childScanStart += 36;

    const mp4aChildren = listChildBoxes(view, childScanStart, mp4a.dataEnd);
    let esds = mp4aChildren.find((b) => b.type === 'esds');
    if (!esds) {
      const wave = mp4aChildren.find((b) => b.type === 'wave');
      if (wave) {
        esds = listChildBoxes(view, wave.dataStart, wave.dataEnd).find((b) => b.type === 'esds');
      }
    }
    const aacConfig = esds
      ? parseAacConfigFromEsds(view, esds.dataStart, esds.dataEnd, sampleRateFixed || timescale, channelCount)
      : parseAacConfigFromEsds(view, 0, 0, sampleRateFixed || timescale, channelCount);

    // 2. stsz (sample sizes)
    const stsz = stblChildren.find((b) => b.type === 'stsz');
    if (!stsz || stsz.dataStart + 12 > stsz.dataEnd) continue;
    const uniformSize = view.getUint32(stsz.dataStart + 4, false);
    const sampleCount = view.getUint32(stsz.dataStart + 8, false);
    if (sampleCount === 0 || sampleCount > 5_000_000) continue;

    const sampleSizes = new Uint32Array(sampleCount);
    if (uniformSize > 0) {
      sampleSizes.fill(uniformSize);
    } else {
      let p = stsz.dataStart + 12;
      for (let i = 0; i < sampleCount && p + 4 <= stsz.dataEnd; i++, p += 4) {
        sampleSizes[i] = view.getUint32(p, false);
      }
    }

    // 3. stco / co64 (chunk file offsets)
    const stco = stblChildren.find((b) => b.type === 'stco');
    const co64 = stblChildren.find((b) => b.type === 'co64');
    if (!stco && !co64) continue;

    let chunkOffsets: Float64Array;
    if (co64 && co64.dataStart + 8 <= co64.dataEnd) {
      const count = view.getUint32(co64.dataStart + 4, false);
      chunkOffsets = new Float64Array(count);
      let p = co64.dataStart + 8;
      for (let i = 0; i < count && p + 8 <= co64.dataEnd; i++, p += 8) {
        chunkOffsets[i] = readUint64AsNumber(view, p);
      }
    } else if (stco && stco.dataStart + 8 <= stco.dataEnd) {
      const count = view.getUint32(stco.dataStart + 4, false);
      chunkOffsets = new Float64Array(count);
      let p = stco.dataStart + 8;
      for (let i = 0; i < count && p + 4 <= stco.dataEnd; i++, p += 4) {
        chunkOffsets[i] = view.getUint32(p, false);
      }
    } else {
      continue;
    }

    // 4. stsc (sample-to-chunk mapping)
    const stsc = stblChildren.find((b) => b.type === 'stsc');
    if (!stsc || stsc.dataStart + 8 > stsc.dataEnd) continue;
    const stscCount = view.getUint32(stsc.dataStart + 4, false);
    const stscEntries: Array<{ firstChunk: number; samplesPerChunk: number }> = [];
    let sp = stsc.dataStart + 8;
    for (let i = 0; i < stscCount && sp + 12 <= stsc.dataEnd; i++, sp += 12) {
      stscEntries.push({
        firstChunk: view.getUint32(sp, false),
        samplesPerChunk: view.getUint32(sp + 4, false),
      });
    }
    if (stscEntries.length === 0) continue;

    // Expand sample byte offsets
    const sampleOffsets = new Float64Array(sampleCount);
    let sampleIdx = 0;
    for (let eIdx = 0; eIdx < stscEntries.length && sampleIdx < sampleCount; eIdx++) {
      const entry = stscEntries[eIdx];
      const nextFirstChunk =
        eIdx + 1 < stscEntries.length ? stscEntries[eIdx + 1].firstChunk : chunkOffsets.length + 1;
      const startChunk = Math.max(1, entry.firstChunk);
      const endChunk = Math.min(chunkOffsets.length + 1, nextFirstChunk);
      for (let chunkNum = startChunk; chunkNum < endChunk && sampleIdx < sampleCount; chunkNum++) {
        let bytePos = chunkOffsets[chunkNum - 1];
        for (let k = 0; k < entry.samplesPerChunk && sampleIdx < sampleCount; k++) {
          sampleOffsets[sampleIdx] = bytePos;
          bytePos += sampleSizes[sampleIdx];
          sampleIdx++;
        }
      }
    }

    // 5. stts (sample timestamps)
    const stts = stblChildren.find((b) => b.type === 'stts');
    const sampleStartTimesSec = new Float64Array(sampleCount);
    let totalTicks = 0;
    if (stts && stts.dataStart + 8 <= stts.dataEnd) {
      const sttsCount = view.getUint32(stts.dataStart + 4, false);
      let tp = stts.dataStart + 8;
      let si = 0;
      for (let i = 0; i < sttsCount && tp + 8 <= stts.dataEnd && si < sampleCount; i++, tp += 8) {
        const cnt = view.getUint32(tp, false);
        const delta = view.getUint32(tp + 4, false);
        for (let k = 0; k < cnt && si < sampleCount; k++) {
          sampleStartTimesSec[si++] = totalTicks / timescale;
          totalTicks += delta;
        }
      }
    } else {
      // Standard 1024 samples per AAC frame fallback
      const frameSec = 1024 / aacConfig.sampleRate;
      for (let i = 0; i < sampleCount; i++) {
        sampleStartTimesSec[i] = i * frameSec;
      }
      totalTicks = Math.round(sampleCount * frameSec * timescale);
    }

    const durationSec = Math.max(
      totalTicks / timescale,
      mdhdDur > 0 ? mdhdDur / timescale : 0
    );

    return {
      timescale,
      durationSec,
      aacConfig,
      sampleSizes,
      sampleOffsets,
      sampleStartTimesSec,
    };
  }

  return null;
}

function writeAdtsHeader(
  out: Uint8Array,
  pos: number,
  frameByteLength: number,
  cfg: AacAudioConfig
): void {
  const fullLen = frameByteLength + 7;
  const profile = Math.max(0, Math.min(3, cfg.audioObjectType - 1)); // ADTS profile = AOT - 1
  const freqIdx = cfg.samplingFreqIndex & 0x0f;
  const chan = cfg.channelConfig & 0x07;

  out[pos] = 0xff;
  out[pos + 1] = 0xf1; // MPEG-4, Layer 0, no CRC
  out[pos + 2] = (profile << 6) | (freqIdx << 2) | ((chan >> 2) & 0x01);
  out[pos + 3] = ((chan & 0x03) << 6) | ((fullLen >> 11) & 0x03);
  out[pos + 4] = (fullLen >> 3) & 0xff;
  out[pos + 5] = ((fullLen & 0x07) << 5) | 0x1f;
  out[pos + 6] = 0xfc;
}

function downsampleAudioBufferTo16kMono(audioBuf: AudioBuffer): Float32Array {
  const srcRate = audioBuf.sampleRate;
  const numChannels = audioBuf.numberOfChannels;
  const srcLen = audioBuf.length;
  const targetRate = 16000;
  const ratio = srcRate / targetRate;
  const outLen = Math.max(1, Math.round(srcLen / ratio));
  const out = new Float32Array(outLen);

  const channels: Float32Array[] = [];
  for (let ch = 0; ch < numChannels; ch++) {
    channels.push(audioBuf.getChannelData(ch));
  }
  const scale = 1 / Math.max(1, numChannels);

  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const nextIdx = Math.min(srcLen - 1, idx + 1);
    const frac = pos - idx;
    let sum = 0;
    for (let ch = 0; ch < numChannels; ch++) {
      const c = channels[ch];
      sum += (c[idx] + (c[nextIdx] - c[idx]) * frac) * scale;
    }
    out[i] = sum;
  }
  return out;
}

/**
 * Extract 16kHz mono Float32 PCM directly from any size MP4/MOV file (even 90-min / 5+ GB!)
 * by reading ONLY the AAC audio frames in small file.slice() batches and decoding 3-minute ADTS chunks.
 * Returns null if the file is not an AAC MP4/MOV container (caller then uses standard decoder).
 */
export async function extractMp4AudioTrackTo16kPcm(
  fileOrBlob: Blob,
  sliceRange?: { startSec?: number; durationSec?: number }
): Promise<{ pcm: Float32Array; duration: number; fullDuration: number } | null> {
  if (fileOrBlob.size < 64) return null;

  const moovBox = await findTopLevelMoovBox(fileOrBlob);
  if (!moovBox || moovBox.size > 160 * 1024 * 1024) {
    return null;
  }

  const moovPayload = await readFileSlice(
    fileOrBlob,
    moovBox.offset + moovBox.headerSize,
    moovBox.offset + moovBox.size
  );
  const track = parseAacTrackFromMoov(moovPayload);
  if (!track || track.sampleSizes.length === 0) {
    return null;
  }

  const fullDuration = Math.max(0.1, track.durationSec);
  const reqStart = Math.max(0, Math.min(fullDuration, sliceRange?.startSec ?? 0));
  const available = Math.max(0.05, fullDuration - reqStart);
  const reqDur =
    sliceRange?.durationSec != null && sliceRange.durationSec > 0
      ? Math.min(available, sliceRange.durationSec)
      : available;
  const reqEnd = Math.min(fullDuration, reqStart + reqDur);

  // Locate start and end sample indices via binary search
  const times = track.sampleStartTimesSec;
  const totalSamples = track.sampleSizes.length;
  let startIdx = 0;
  let lo = 0;
  let hi = totalSamples - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (times[mid] < reqStart) lo = mid + 1;
    else {
      startIdx = mid;
      hi = mid - 1;
    }
  }
  startIdx = Math.max(0, startIdx - 2); // small preroll for AAC priming

  let endIdx = totalSamples - 1;
  lo = startIdx;
  hi = totalSamples - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (times[mid] <= reqEnd + 0.1) {
      endIdx = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  if (endIdx < startIdx) return null;

  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const decodeCtx = new AudioCtx();
  const decodedChunks: Float32Array[] = [];
  let totalOutSamples = 0;

  // Decode in 180-second (3-minute) ADTS chunks so peak RAM stays tiny (<70 MB even for 90-min videos!)
  const CHUNK_SEC = 180;
  try {
    let cur = startIdx;
    while (cur <= endIdx) {
      const chunkStartSec = times[cur];
      let chunkEnd = cur;
      let totalAdtsBytes = 0;
      while (chunkEnd <= endIdx && times[chunkEnd] - chunkStartSec < CHUNK_SEC) {
        const sz = track.sampleSizes[chunkEnd];
        if (sz > 0 && sz < 65536) {
          totalAdtsBytes += 7 + sz;
        }
        chunkEnd++;
      }
      if (chunkEnd === cur) chunkEnd = cur + 1;
      const lastSampleInChunk = chunkEnd - 1;

      if (totalAdtsBytes > 0) {
        // Coalesce nearby samples into <= 4 MB disk reads so we don't issue 50,000 tiny slice calls
        const adtsOut = new Uint8Array(totalAdtsBytes);
        let adtsPos = 0;
        let readIdx = cur;

        while (readIdx <= lastSampleInChunk) {
          const batchStartByte = track.sampleOffsets[readIdx];
          let batchEndIdx = readIdx;
          let batchEndByte = batchStartByte + track.sampleSizes[readIdx];

          while (batchEndIdx + 1 <= lastSampleInChunk) {
            const nextOff = track.sampleOffsets[batchEndIdx + 1];
            const nextEnd = nextOff + track.sampleSizes[batchEndIdx + 1];
            // Keep reading in one slice as long as gap <= 256 KB and total batch <= 4 MB
            if (
              nextOff >= batchStartByte &&
              nextOff - batchEndByte <= 262144 &&
              nextEnd - batchStartByte <= 4 * 1024 * 1024
            ) {
              batchEndIdx++;
              batchEndByte = Math.max(batchEndByte, nextEnd);
            } else {
              break;
            }
          }

          const rawBuf = await readFileSlice(fileOrBlob, batchStartByte, batchEndByte);
          const rawBytes = new Uint8Array(rawBuf);

          for (let s = readIdx; s <= batchEndIdx; s++) {
            const sz = track.sampleSizes[s];
            if (sz === 0 || sz >= 65536) continue;
            const relOff = track.sampleOffsets[s] - batchStartByte;
            if (relOff < 0 || relOff + sz > rawBytes.length) continue;
            writeAdtsHeader(adtsOut, adtsPos, sz, track.aacConfig);
            adtsPos += 7;
            adtsOut.set(rawBytes.subarray(relOff, relOff + sz), adtsPos);
            adtsPos += sz;
          }

          readIdx = batchEndIdx + 1;
        }

        const validAdts = adtsPos < adtsOut.length ? adtsOut.slice(0, adtsPos) : adtsOut;
        if (validAdts.byteLength > 16) {
          const audioBuf = await decodeCtx.decodeAudioData(validAdts.buffer.slice(0));
          const pcm16k = downsampleAudioBufferTo16kMono(audioBuf);
          decodedChunks.push(pcm16k);
          totalOutSamples += pcm16k.length;
        }
      }

      cur = chunkEnd;
    }
  } finally {
    await decodeCtx.close().catch(() => {});
  }

  if (totalOutSamples === 0) return null;

  const merged = new Float32Array(totalOutSamples);
  let writeOff = 0;
  for (const ch of decodedChunks) {
    merged.set(ch, writeOff);
    writeOff += ch.length;
  }

  return {
    pcm: merged,
    duration: merged.length / 16000,
    fullDuration,
  };
}
