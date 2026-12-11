/**
 * Reads the video sample table of an MP4 / MOV file (ISO/IEC 14496-12) so the
 * frames can be fed to a WebCodecs VideoDecoder one after another.
 *
 * Only the small boxes are read (`moov` and the box headers around it); the
 * frame bytes stay on disk until the decoder asks for them. Fragmented MP4,
 * encrypted tracks and codecs the browser cannot be configured for return
 * `null`, and the caller falls back to seeking a <video> element.
 *
 * Pure code, no DOM: it runs in a Worker and in node tests.
 */

export type ReadRange = (start: number, end: number) => Promise<Uint8Array>;

export interface VideoSample {
  /** Byte offset of the sample in the file. */
  offset: number;
  size: number;
  /** Presentation time in seconds on the same timeline a <video> element shows (edit list applied). */
  pts: number;
  /** Decode time in seconds (same shift as pts). */
  dts: number;
  duration: number;
  isKey: boolean;
}

export interface Mp4VideoIndex {
  /** WebCodecs codec string, e.g. "avc1.640028". */
  codec: string;
  /** Sample entry type, e.g. "avc1", "hvc1", "av01", "vp09". */
  entryType: string;
  /** Decoder configuration record (avcC / hvcC / av1C payload) when the codec has one. */
  description?: Uint8Array;
  codedWidth: number;
  codedHeight: number;
  /** Clockwise rotation from the track matrix: what a player applies on display. */
  rotation: 0 | 90 | 180 | 270;
  timescale: number;
  durationSec: number;
  /** Samples in decode order. */
  samples: VideoSample[];
  /** Indices into `samples` of the key frames, ascending. */
  keyIndices: number[];
}

interface BoxHeader {
  type: string;
  start: number;
  size: number;
  headerSize: number;
}

const SUPPORTED_ENTRIES = new Set(['avc1', 'avc3', 'hvc1', 'hev1', 'av01', 'vp09']);

function fourCC(b: Uint8Array, p: number): string {
  return String.fromCharCode(b[p], b[p + 1], b[p + 2], b[p + 3]);
}

function u16(b: Uint8Array, p: number): number {
  return (b[p] << 8) | b[p + 1];
}

function u32(b: Uint8Array, p: number): number {
  return ((b[p] << 24) >>> 0) + (b[p + 1] << 16) + (b[p + 2] << 8) + b[p + 3];
}

function i32(b: Uint8Array, p: number): number {
  return (b[p] << 24) | (b[p + 1] << 16) | (b[p + 2] << 8) | b[p + 3];
}

function u64(b: Uint8Array, p: number): number {
  return u32(b, p) * 4294967296 + u32(b, p + 4);
}

function i64(b: Uint8Array, p: number): number {
  const hi = i32(b, p);
  return hi * 4294967296 + u32(b, p + 4);
}

/** Children of a box held in memory, between `from` and `to`. */
function childBoxes(b: Uint8Array, from: number, to: number): BoxHeader[] {
  const out: BoxHeader[] = [];
  let p = from;
  while (p + 8 <= to) {
    let size = u32(b, p);
    const type = fourCC(b, p + 4);
    let headerSize = 8;
    if (size === 1) {
      if (p + 16 > to) break;
      size = u64(b, p + 8);
      headerSize = 16;
    } else if (size === 0) {
      size = to - p;
    }
    if (size < headerSize || p + size > to) break;
    out.push({ type, start: p, size, headerSize });
    p += size;
  }
  return out;
}

function findChild(b: Uint8Array, parent: BoxHeader, type: string, skip = 0): BoxHeader | undefined {
  return childBoxes(b, parent.start + parent.headerSize + skip, parent.start + parent.size).find((c) => c.type === type);
}

function findPath(b: Uint8Array, parent: BoxHeader, path: string[]): BoxHeader | undefined {
  let cur: BoxHeader | undefined = parent;
  for (const t of path) {
    if (!cur) return undefined;
    cur = findChild(b, cur, t);
  }
  return cur;
}

const hex2 = (n: number) => n.toString(16).padStart(2, '0');

function reverseBits32(n: number): number {
  let r = 0;
  for (let i = 0; i < 32; i++) {
    r = (r << 1) | ((n >>> i) & 1);
  }
  return r >>> 0;
}

/** WebCodecs codec string for an avcC payload. */
export function avcCodecString(entryType: string, avcC: Uint8Array): string {
  return `${entryType}.${hex2(avcC[1])}${hex2(avcC[2])}${hex2(avcC[3])}`;
}

/** WebCodecs codec string for an hvcC payload (ISO/IEC 14496-15 Annex E). */
export function hevcCodecString(entryType: string, hvcC: Uint8Array): string {
  const space = (hvcC[1] >> 6) & 0x03;
  const tier = (hvcC[1] >> 5) & 0x01;
  const profileIdc = hvcC[1] & 0x1f;
  const compat = reverseBits32(u32(hvcC, 2));
  const constraints = Array.from(hvcC.subarray(6, 12));
  while (constraints.length > 0 && constraints[constraints.length - 1] === 0) constraints.pop();
  const level = hvcC[12];
  let s = `${entryType}.${['', 'A', 'B', 'C'][space]}${profileIdc}.${compat.toString(16).toUpperCase()}.${tier ? 'H' : 'L'}${level}`;
  for (const c of constraints) s += `.${c.toString(16).toUpperCase()}`;
  return s;
}

/** WebCodecs codec string for an av1C payload. */
export function av1CodecString(av1C: Uint8Array): string {
  const profile = (av1C[1] >> 5) & 0x07;
  const level = av1C[1] & 0x1f;
  const tier = (av1C[2] >> 7) & 0x01;
  const highBitdepth = (av1C[2] >> 6) & 0x01;
  const twelveBit = (av1C[2] >> 5) & 0x01;
  const bitDepth = highBitdepth ? (twelveBit ? 12 : 10) : 8;
  return `av01.${profile}.${String(level).padStart(2, '0')}${tier ? 'H' : 'M'}.${String(bitDepth).padStart(2, '0')}`;
}

/** WebCodecs codec string for a vpcC full-box payload (version/flags included). */
export function vp9CodecString(vpcC: Uint8Array): string {
  const profile = vpcC[4];
  const level = vpcC[5];
  const bitDepth = (vpcC[6] >> 4) & 0x0f;
  return `vp09.${String(profile).padStart(2, '0')}.${String(level).padStart(2, '0')}.${String(bitDepth || 8).padStart(2, '0')}`;
}

/** Clockwise display rotation from a tkhd matrix (a, b, c, d in 16.16). */
export function rotationFromMatrix(a: number, b: number, c: number, d: number): 0 | 90 | 180 | 270 {
  const deg = Math.round((Math.atan2(b, a) * 180) / Math.PI);
  const norm = ((deg % 360) + 360) % 360;
  void c;
  void d;
  if (norm === 90) return 90;
  if (norm === 180) return 180;
  if (norm === 270) return 270;
  return 0;
}

/** Walk the top-level boxes with small reads and return the `moov` bytes. */
async function readMoov(read: ReadRange, fileSize: number): Promise<{ bytes: Uint8Array; hasFragments: boolean } | null> {
  let p = 0;
  let moov: Uint8Array | null = null;
  let hasFragments = false;
  let guard = 0;
  while (p + 8 <= fileSize && guard++ < 10_000) {
    const head = await read(p, Math.min(fileSize, p + 16));
    if (head.length < 8) break;
    let size = u32(head, 0);
    const type = fourCC(head, 4);
    if (size === 1) {
      if (head.length < 16) break;
      size = u64(head, 8);
    } else if (size === 0) {
      size = fileSize - p;
    }
    if (size < 8) break;
    if (type === 'moov') {
      if (size > 256 * 1024 * 1024) return null;
      moov = await read(p, p + size);
    } else if (type === 'moof') {
      hasFragments = true;
    }
    if (moov && hasFragments) break;
    p += size;
  }
  return moov ? { bytes: moov, hasFragments } : null;
}

/**
 * Build the video sample index of an MP4 / MOV file. Returns null when the
 * file has no plain (non-fragmented, unencrypted) video track in a codec this
 * reader knows how to describe.
 */
export async function readMp4VideoIndex(read: ReadRange, fileSize: number): Promise<Mp4VideoIndex | null> {
  const found = await readMoov(read, fileSize);
  if (!found) return null;
  const b = found.bytes;
  const moov: BoxHeader = { type: 'moov', start: 0, size: b.length, headerSize: u32(b, 0) === 1 ? 16 : 8 };
  if (findChild(b, moov, 'mvex') || found.hasFragments) return null;

  let movieTimescale = 1000;
  const mvhd = findChild(b, moov, 'mvhd');
  if (mvhd) {
    const v = b[mvhd.start + mvhd.headerSize];
    movieTimescale = u32(b, mvhd.start + mvhd.headerSize + (v === 1 ? 20 : 12)) || 1000;
  }

  for (const trak of childBoxes(b, moov.start + moov.headerSize, moov.size).filter((c) => c.type === 'trak')) {
    const hdlr = findPath(b, trak, ['mdia', 'hdlr']);
    if (!hdlr || fourCC(b, hdlr.start + hdlr.headerSize + 8) !== 'vide') continue;
    const index = parseVideoTrak(b, trak, movieTimescale);
    if (index) return index;
  }
  return null;
}

function parseVideoTrak(b: Uint8Array, trak: BoxHeader, movieTimescale: number): Mp4VideoIndex | null {
  const mdhd = findPath(b, trak, ['mdia', 'mdhd']);
  const stbl = findPath(b, trak, ['mdia', 'minf', 'stbl']);
  if (!mdhd || !stbl) return null;
  const mdhdV = b[mdhd.start + mdhd.headerSize];
  const mdBody = mdhd.start + mdhd.headerSize + 4;
  const timescale = u32(b, mdBody + (mdhdV === 1 ? 16 : 8)) || 1;
  const mediaDuration = mdhdV === 1 ? u64(b, mdBody + 20) : u32(b, mdBody + 12);

  // Display rotation from the track header matrix.
  let rotation: 0 | 90 | 180 | 270 = 0;
  const tkhd = findChild(b, trak, 'tkhd');
  if (tkhd) {
    const v = b[tkhd.start + tkhd.headerSize];
    const m = tkhd.start + tkhd.headerSize + 4 + (v === 1 ? 32 : 20) + 8 + 2 + 2 + 2 + 2;
    rotation = rotationFromMatrix(i32(b, m) / 65536, i32(b, m + 4) / 65536, i32(b, m + 12) / 65536, i32(b, m + 16) / 65536);
  }

  // Sample entry: codec and decoder configuration.
  const stsd = findChild(b, stbl, 'stsd');
  if (!stsd) return null;
  const entries = childBoxes(b, stsd.start + stsd.headerSize + 8, stsd.start + stsd.size);
  const entry = entries[0];
  if (!entry || !SUPPORTED_ENTRIES.has(entry.type)) return null;
  const entryBody = entry.start + entry.headerSize;
  const codedWidth = u16(b, entryBody + 24);
  const codedHeight = u16(b, entryBody + 26);
  const configBoxes = childBoxes(b, entryBody + 78, entry.start + entry.size);
  const payloadOf = (type: string) => {
    const box = configBoxes.find((c) => c.type === type);
    return box ? b.slice(box.start + box.headerSize, box.start + box.size) : undefined;
  };
  let codec: string;
  let description: Uint8Array | undefined;
  if (entry.type === 'avc1' || entry.type === 'avc3') {
    description = payloadOf('avcC');
    if (!description || description.length < 4) return null;
    codec = avcCodecString(entry.type, description);
  } else if (entry.type === 'hvc1' || entry.type === 'hev1') {
    description = payloadOf('hvcC');
    if (!description || description.length < 13) return null;
    codec = hevcCodecString(entry.type, description);
  } else if (entry.type === 'av01') {
    description = payloadOf('av1C');
    if (!description || description.length < 4) return null;
    codec = av1CodecString(description);
  } else {
    const vpcC = payloadOf('vpcC');
    if (!vpcC || vpcC.length < 8) return null;
    codec = vp9CodecString(vpcC);
  }

  // Sample table.
  const stts = findChild(b, stbl, 'stts');
  const stsz = findChild(b, stbl, 'stsz');
  const stsc = findChild(b, stbl, 'stsc');
  const stco = findChild(b, stbl, 'stco');
  const co64 = findChild(b, stbl, 'co64');
  const ctts = findChild(b, stbl, 'ctts');
  const stss = findChild(b, stbl, 'stss');
  if (!stts || !stsz || !stsc || (!stco && !co64)) return null;

  const body = (box: BoxHeader) => box.start + box.headerSize + 4; // after version/flags

  const sizeBody = body(stsz);
  const fixedSize = u32(b, sizeBody);
  const sampleCount = u32(b, sizeBody + 4);
  if (sampleCount === 0) return null;
  const sizes = new Array<number>(sampleCount);
  for (let i = 0; i < sampleCount; i++) sizes[i] = fixedSize || u32(b, sizeBody + 8 + i * 4);

  // Decode times.
  const dts = new Array<number>(sampleCount);
  const durations = new Array<number>(sampleCount);
  {
    const p0 = body(stts);
    const n = u32(b, p0);
    let s = 0;
    let t = 0;
    for (let e = 0; e < n && s < sampleCount; e++) {
      const count = u32(b, p0 + 4 + e * 8);
      const delta = u32(b, p0 + 8 + e * 8);
      for (let k = 0; k < count && s < sampleCount; k++, s++) {
        dts[s] = t;
        durations[s] = delta;
        t += delta;
      }
    }
    for (; s < sampleCount; s++) {
      dts[s] = t;
      durations[s] = 0;
    }
  }

  // Composition offsets (B-frames). Version 1 allows negative offsets.
  const cts = dts.slice();
  if (ctts) {
    const v = b[ctts.start + ctts.headerSize];
    const p0 = body(ctts);
    const n = u32(b, p0);
    let s = 0;
    for (let e = 0; e < n && s < sampleCount; e++) {
      const count = u32(b, p0 + 4 + e * 8);
      const off = v === 1 ? i32(b, p0 + 8 + e * 8) : u32(b, p0 + 8 + e * 8);
      for (let k = 0; k < count && s < sampleCount; k++, s++) cts[s] = dts[s] + off;
    }
  }

  // Sync samples.
  const isKey = new Array<boolean>(sampleCount).fill(!stss);
  if (stss) {
    const p0 = body(stss);
    const n = u32(b, p0);
    for (let e = 0; e < n; e++) {
      const idx = u32(b, p0 + 4 + e * 4) - 1;
      if (idx >= 0 && idx < sampleCount) isKey[idx] = true;
    }
  }

  // Byte offsets: chunks from stco/co64, samples per chunk from stsc.
  const chunkOffsets: number[] = [];
  if (co64) {
    const p0 = body(co64);
    const n = u32(b, p0);
    for (let e = 0; e < n; e++) chunkOffsets.push(u64(b, p0 + 4 + e * 8));
  } else if (stco) {
    const p0 = body(stco);
    const n = u32(b, p0);
    for (let e = 0; e < n; e++) chunkOffsets.push(u32(b, p0 + 4 + e * 4));
  }
  const offsets = new Array<number>(sampleCount);
  {
    const p0 = body(stsc);
    const n = u32(b, p0);
    const runs: Array<{ firstChunk: number; perChunk: number }> = [];
    for (let e = 0; e < n; e++) {
      runs.push({ firstChunk: u32(b, p0 + 4 + e * 12) - 1, perChunk: u32(b, p0 + 8 + e * 12) });
    }
    let s = 0;
    for (let r = 0; r < runs.length && s < sampleCount; r++) {
      const lastChunk = r + 1 < runs.length ? runs[r + 1].firstChunk - 1 : chunkOffsets.length - 1;
      for (let c = runs[r].firstChunk; c <= lastChunk && s < sampleCount; c++) {
        let off = chunkOffsets[c];
        for (let k = 0; k < runs[r].perChunk && s < sampleCount; k++, s++) {
          offsets[s] = off;
          off += sizes[s];
        }
      }
    }
    if (s < sampleCount) return null;
  }

  // Edit list: where media time 0 sits on the presentation timeline.
  let mediaStart = 0;
  let emptyDelaySec = 0;
  const elst = findPath(b, trak, ['edts', 'elst']);
  if (elst) {
    const v = b[elst.start + elst.headerSize];
    const p0 = body(elst);
    const n = u32(b, p0);
    const step = v === 1 ? 20 : 12;
    for (let e = 0; e < n; e++) {
      const q = p0 + 4 + e * step;
      const segDur = v === 1 ? u64(b, q) : u32(b, q);
      const mediaTime = v === 1 ? i64(b, q + 8) : i32(b, q + 4);
      if (mediaTime === -1) {
        emptyDelaySec += segDur / movieTimescale;
        continue;
      }
      mediaStart = mediaTime;
      break;
    }
  }

  const samples: VideoSample[] = new Array(sampleCount);
  const keyIndices: number[] = [];
  for (let i = 0; i < sampleCount; i++) {
    samples[i] = {
      offset: offsets[i],
      size: sizes[i],
      pts: (cts[i] - mediaStart) / timescale + emptyDelaySec,
      dts: (dts[i] - mediaStart) / timescale + emptyDelaySec,
      duration: durations[i] / timescale,
      isKey: isKey[i],
    };
    if (isKey[i]) keyIndices.push(i);
  }
  if (keyIndices.length === 0) return null;

  return {
    codec,
    entryType: entry.type,
    description: entry.type === 'vp09' ? undefined : description,
    codedWidth,
    codedHeight,
    rotation,
    timescale,
    durationSec: mediaDuration / timescale,
    samples,
    keyIndices,
  };
}

/**
 * Index of the key frame to start decoding from so that the frame shown at
 * `timeSec` comes out of the decoder. With B-frames a key frame's pts can be
 * later than frames decoded after it, so this looks at presentation times.
 */
export function keyIndexForTime(index: Mp4VideoIndex, timeSec: number): number {
  const keys = index.keyIndices;
  let lo = 0;
  let hi = keys.length - 1;
  let best = keys[0];
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (index.samples[keys[mid]].pts <= timeSec + 1e-6) {
      best = keys[mid];
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return best;
}

/** Byte range reader over an in-memory buffer (tests, small files). */
export function bufferReader(buf: Uint8Array): ReadRange {
  return async (start, end) => buf.subarray(Math.max(0, start), Math.min(buf.length, end));
}

/** Byte range reader over a Blob or File. */
export function blobReader(blob: Blob): ReadRange {
  return async (start, end) => new Uint8Array(await blob.slice(Math.max(0, start), Math.min(blob.size, end)).arrayBuffer());
}
