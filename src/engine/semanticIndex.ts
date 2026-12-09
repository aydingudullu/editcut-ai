// Pure parts of the on-device meaning index: what gets indexed and how it is ranked.
// Embedding itself runs in semanticWorker.ts; this file has no DOM or model code.

export interface SemanticDoc {
  /** Stable content hash: the vector cache key. */
  key: string;
  kind: 'transcript' | 'scene';
  start: number;
  end: number;
  text: string;
  assetName?: string;
}

export interface SemanticHit extends Omit<SemanticDoc, 'key'> {
  score: number;
}

export interface IndexLine {
  start: number;
  end: number;
  speaker?: string;
  text: string;
}

export interface IndexScene {
  assetId: string;
  assetName: string;
  summary: string;
  mood: string;
  energy: string;
  tags: string[];
  highlightTimeSec: number;
}

/** FNV-1a 32-bit, hex. Enough to key a few thousand short texts. */
export function hashText(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/**
 * Overlapping transcript windows (~3 lines / 45 words, one line of overlap) so a
 * topic that spans a sentence boundary still lands in one window.
 */
export function buildSemanticDocs(lines: IndexLine[], scenes: IndexScene[] = []): SemanticDoc[] {
  const docs: SemanticDoc[] = [];
  let i = 0;
  while (i < lines.length) {
    let j = i;
    let words = 0;
    while (j < lines.length && j - i < 3 && words < 45) {
      words += lines[j].text.split(/\s+/).length;
      j++;
    }
    const slice = lines.slice(i, j);
    const text = slice.map((l) => (l.speaker ? `${l.speaker}: ${l.text}` : l.text)).join(' ');
    docs.push({
      key: hashText(`t|${text}`),
      kind: 'transcript',
      start: slice[0].start,
      end: slice[slice.length - 1].end,
      text,
    });
    if (j >= lines.length) break;
    i = Math.max(i + 1, j - 1);
  }
  for (const s of scenes) {
    const text = `${s.summary}. ${s.mood}, ${s.energy} energy. ${s.tags.join(', ')}`.trim();
    docs.push({
      key: hashText(`s|${s.assetId}|${text}`),
      kind: 'scene',
      start: s.highlightTimeSec,
      end: s.highlightTimeSec,
      text,
      assetName: s.assetName,
    });
  }
  return docs;
}

function dot(a: Float32Array, b: Float32Array): number {
  let s = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) s += a[i] * b[i];
  return s;
}

/** Rank documents by cosine similarity (vectors are L2-normalized by the worker). */
export function rankDocs(
  query: Float32Array,
  docs: SemanticDoc[],
  vectors: Map<string, Float32Array>,
  opts: { k?: number; minScore?: number } = {}
): SemanticHit[] {
  const k = opts.k ?? 12;
  const minScore = opts.minScore ?? 0;
  const scored: SemanticHit[] = [];
  for (const d of docs) {
    const v = vectors.get(d.key);
    if (!v) continue;
    const score = dot(query, v);
    if (score < minScore) continue;
    const { key: _key, ...rest } = d;
    scored.push({ ...rest, score: Number(score.toFixed(3)) });
  }
  scored.sort((a, b) => b.score - a.score);
  // Overlapping windows often both match: keep the better one.
  const picked: SemanticHit[] = [];
  for (const h of scored) {
    if (picked.length >= k) break;
    const overlaps = picked.some((p) => p.kind === h.kind && h.start < p.end && p.start < h.end);
    if (!overlaps) picked.push(h);
  }
  return picked;
}
