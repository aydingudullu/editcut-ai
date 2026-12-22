// Read tools and edit-result helpers for the chat editing agent.
// Everything here is pure (no React, no DOM) so it can be unit tested.
import type {
  CaptionWord,
  FacePerson,
  MagicAction,
  MediaAsset,
  ProjectState,
  TimelineClip,
  VideoSceneAnalysis,
  ViralClipCandidate,
} from '../types/studio';

export interface AgentContext {
  project: ProjectState;
  assets: MediaAsset[];
  scenes: VideoSceneAnalysis[];
  viralCandidates?: ViralClipCandidate[];
  selectedClipId: string | null;
  playhead: number;
}

export interface TranscriptLine {
  start: number;
  end: number;
  speaker?: string;
  text: string;
}

const r2 = (n: number) => Number((Number.isFinite(n) ? n : 0).toFixed(2));

/** Lowercase, drop Turkish/Latin accents and punctuation: "Fiyatı!" -> "fiyati". */
export function normalizeTr(text: string): string {
  return text
    .toLocaleLowerCase('tr-TR')
    .replace(/ı/g, 'i')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function spokenWords(captions: CaptionWord[]): CaptionWord[] {
  return captions
    .filter((w) => !w.cut && w.text.trim())
    .slice()
    .sort((a, b) => a.startTime - b.startTime);
}

/** Group words into readable lines: break on sentence end, speaker change, long pause or 16 words. */
export function buildTranscriptLines(project: ProjectState): TranscriptLine[] {
  const words = spokenWords(project.captions);
  const speakerName = new Map((project.speakers ?? []).map((s) => [s.id, s.name]));
  const lines: TranscriptLine[] = [];
  let cur: { words: CaptionWord[] } | null = null;
  const flush = () => {
    if (!cur || cur.words.length === 0) return;
    const first = cur.words[0];
    const last = cur.words[cur.words.length - 1];
    lines.push({
      start: r2(first.startTime),
      end: r2(last.endTime),
      speaker: first.speakerId ? speakerName.get(first.speakerId) ?? first.speakerId : undefined,
      text: cur.words.map((w) => w.text.trim()).join(' '),
    });
    cur = null;
  };
  for (const w of words) {
    if (cur) {
      const prev = cur.words[cur.words.length - 1];
      const pause = w.startTime - prev.endTime;
      if (pause > 0.9 || w.speakerId !== prev.speakerId || cur.words.length >= 16) flush();
    }
    if (!cur) cur = { words: [] };
    cur.words.push(w);
    if (/[.!?…]$/.test(w.text.trim())) flush();
  }
  flush();
  return lines;
}

function formatLine(l: TranscriptLine): string {
  return `[${l.start.toFixed(1)}-${l.end.toFixed(1)}]${l.speaker ? ` (${l.speaker})` : ''} ${l.text}`;
}

const NO_TRANSCRIPT = {
  error:
    'No transcript yet. Call edit_timeline with {"type":"transcribe_media"} first, then read the transcript again.',
};

export function toolGetTranscript(ctx: AgentContext, args: { startSec?: number; endSec?: number }, maxChars = 12000) {
  const lines = buildTranscriptLines(ctx.project);
  if (lines.length === 0) return NO_TRANSCRIPT;
  const from = typeof args.startSec === 'number' ? args.startSec : 0;
  const to = typeof args.endSec === 'number' ? args.endSec : Infinity;
  const picked = lines.filter((l) => l.end >= from && l.start <= to);
  const out: string[] = [];
  let used = 0;
  let nextStart: number | null = null;
  for (const l of picked) {
    const s = formatLine(l);
    if (used + s.length > maxChars) {
      nextStart = l.start;
      break;
    }
    out.push(s);
    used += s.length + 1;
  }
  return {
    totalLines: lines.length,
    transcriptEnd: lines[lines.length - 1].end,
    lines: out.join('\n'),
    ...(nextStart !== null ? { truncated: true, continueWith: { startSec: nextStart } } : {}),
  };
}

function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  const prev = new Array<number>(b.length + 1);
  const curr = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j];
  }
  return prev[b.length];
}

/** Token match with light stemming and typo tolerance ("familla" -> "familia", "fiyat" -> "fiyati"). */
function tokenMatches(token: string, word: string): boolean {
  if (word === token) return true;
  if (token.length >= 3 && word.startsWith(token)) return true;
  // Turkish consonant softening at the end (kitap -> kitabı, renk -> rengi).
  const stem = token.length >= 5 ? token.slice(0, -1) : '';
  if (stem.length >= 4 && word.startsWith(stem)) return true;
  const maxDist = token.length >= 8 ? 2 : token.length >= 5 ? 1 : 0;
  if (maxDist > 0) {
    const slice = word.length > token.length + 2 ? word.slice(0, token.length + 1) : word;
    if (Math.abs(slice.length - token.length) <= maxDist && editDistance(token, slice) <= maxDist) {
      return true;
    }
  }
  return false;
}

export function toolSearchTranscript(ctx: AgentContext, args: { query?: string; maxResults?: number }) {
  const query = normalizeTr(String(args.query ?? ''));
  if (!query) return { error: 'query is required.' };
  const lines = buildTranscriptLines(ctx.project);
  if (lines.length === 0) return NO_TRANSCRIPT;
  const tokens = query.split(' ').filter(Boolean);
  const max = Math.max(1, Math.min(50, Number(args.maxResults) || 20));
  const scored = lines
    .map((l) => {
      const norm = normalizeTr(l.text);
      const words = norm.split(' ');
      const hits = tokens.filter((t) => words.some((w) => tokenMatches(t, w))).length;
      const phrase = tokens.length > 1 && norm.includes(query);
      const score = hits / tokens.length + (phrase ? 0.5 : 0);
      return { l, score };
    })
    .filter((x) => x.score >= (tokens.length > 2 ? 0.6 : 0.99))
    .sort((a, b) => b.score - a.score || a.l.start - b.l.start)
    .slice(0, max)
    .sort((a, b) => a.l.start - b.l.start);
  return {
    query: args.query,
    matchCount: scored.length,
    matches: scored.map(({ l, score }) => ({ start: l.start, end: l.end, speaker: l.speaker, text: l.text, score: r2(score) })),
  };
}

export function toolFindMoments(
  ctx: AgentContext,
  args: {
    kind?: string;
    query?: string;
    minDurationSec?: number;
    startSec?: number;
    endSec?: number;
    speaker?: string;
    person?: string;
    speakingOnly?: boolean;
  }
) {
  const from = typeof args.startSec === 'number' ? args.startSec : 0;
  const to = typeof args.endSec === 'number' ? args.endSec : Infinity;
  const inRange = (s: number, e: number) => e >= from && s <= to;
  const minDur = typeof args.minDurationSec === 'number' ? Math.max(0.1, args.minDurationSec) : 0.8;
  const q = normalizeTr(String(args.query ?? ''));
  const qTokens = q ? q.split(' ') : [];
  const textHit = (text: string) => {
    if (!qTokens.length) return true;
    const words = normalizeTr(text).split(' ');
    return qTokens.some((t) => words.some((w) => tokenMatches(t, w)));
  };

  switch (args.kind) {
    case 'silence':
    case 'speech': {
      const words = spokenWords(ctx.project.captions);
      if (words.length === 0) return NO_TRANSCRIPT;
      const silences: Array<{ start: number; end: number; duration: number }> = [];
      const speech: Array<{ start: number; end: number; duration: number }> = [];
      let segStart = words[0].startTime;
      if (words[0].startTime >= minDur) silences.push({ start: 0, end: r2(words[0].startTime), duration: r2(words[0].startTime) });
      for (let i = 1; i < words.length; i++) {
        const gap = words[i].startTime - words[i - 1].endTime;
        if (gap >= minDur) {
          silences.push({ start: r2(words[i - 1].endTime), end: r2(words[i].startTime), duration: r2(gap) });
          speech.push({ start: r2(segStart), end: r2(words[i - 1].endTime), duration: r2(words[i - 1].endTime - segStart) });
          segStart = words[i].startTime;
        }
      }
      const lastEnd = words[words.length - 1].endTime;
      speech.push({ start: r2(segStart), end: r2(lastEnd), duration: r2(lastEnd - segStart) });
      const list = (args.kind === 'silence' ? silences : speech).filter((x) => inRange(x.start, x.end)).slice(0, 200);
      return { kind: args.kind, count: list.length, totalSec: r2(list.reduce((s, x) => s + x.duration, 0)), ranges: list };
    }
    case 'scene': {
      if (ctx.scenes.length === 0)
        return { kind: 'scene', count: 0, note: 'No visual scene analysis yet. The user can run AI Analiz on the media.' };
      const list = ctx.scenes
        .filter((s) => textHit(`${s.summary} ${s.mood} ${s.energy} ${s.tags.join(' ')}`))
        .map((s) => ({
          assetId: s.assetId,
          assetName: s.assetName,
          highlightTimeSec: r2(s.highlightTimeSec),
          summary: s.summary,
          mood: s.mood,
          energy: s.energy,
          tags: s.tags,
        }));
      return { kind: 'scene', count: list.length, scenes: list };
    }
    case 'marker': {
      const list = ctx.project.markers
        .filter((m) => inRange(m.time, m.endTime ?? m.time) && textHit(`${m.label} ${m.eventType ?? ''} ${m.kind ?? ''}`))
        .map((m) => ({
          label: m.label,
          start: r2(m.time),
          end: m.endTime !== undefined ? r2(m.endTime) : undefined,
          eventTime: m.triggerTime !== undefined ? r2(m.triggerTime) : undefined,
          kind: m.kind,
          eventType: m.eventType,
          score: m.scoreSnapshot,
        }))
        .slice(0, 200);
      return { kind: 'marker', count: list.length, markers: list };
    }
    case 'beat': {
      const beats = ctx.project.beatTimes.filter((t) => t >= from && t <= to);
      return {
        kind: 'beat',
        bpm: ctx.project.detectedBpm,
        count: beats.length,
        beats: beats.slice(0, 400).map(r2),
        ...(ctx.project.beatTimes.length === 0 ? { note: 'No beats detected yet (use edit_timeline cut_to_beat or analyse audio).' } : {}),
      };
    }
    case 'speaker':
      return findSpeakerMoments(ctx, args.speaker, from, to);
    case 'face':
      return findFaceMoments(ctx, args.person, !!args.speakingOnly, from, to, typeof args.minDurationSec === 'number' ? minDur : 0.5);
    default:
      return { error: 'kind must be one of silence, speech, scene, marker, beat, speaker, face.' };
  }
}

function clipDetail(c: TimelineClip) {
  return {
    id: c.id,
    name: c.name,
    type: c.type,
    trackId: c.trackId,
    assetId: c.assetId || undefined,
    start: r2(c.startTime),
    end: r2(c.startTime + c.duration),
    duration: r2(c.duration),
    sourceOffset: r2(c.sourceOffset),
    speed: c.speed !== 1 ? c.speed : undefined,
    volume: c.volume,
    lut: c.color.lut !== 'none' ? c.color.lut : undefined,
    videoEffect: c.videoEffect,
    transitionIn: c.transitionIn !== 'none' ? c.transitionIn : undefined,
    transitionOut: c.transitionOut !== 'none' ? c.transitionOut : undefined,
    text: c.textConfig
      ? {
          content: c.textConfig.content,
          subtext: c.textConfig.subtext,
          fontFamily: c.textConfig.fontFamily,
          fontSize: c.textConfig.fontSize,
          color: c.textConfig.color,
          bgColor: c.textConfig.bgColor,
          x: c.transform.x,
          y: c.transform.y,
        }
      : undefined,
    solid: c.solidConfig ? { ...c.solidConfig, opacity: c.transform.opacity } : undefined,
  };
}

export function toolGetTimeline(ctx: AgentContext) {
  const p = ctx.project;
  const clips = [...p.clips].sort((a, b) => a.startTime - b.startTime);
  return {
    projectName: p.name,
    aspectRatio: p.aspectRatio,
    fps: p.fps,
    playhead: r2(ctx.playhead),
    selectedClipId: ctx.selectedClipId,
    duration: r2(clips.reduce((m, c) => Math.max(m, c.startTime + c.duration), 0)),
    inOut: p.inOut,
    tracks: p.tracks.map((t) => ({ id: t.id, name: t.name, type: t.type, muted: t.muted || undefined, locked: t.locked || undefined })),
    clips: clips.slice(0, 300).map(clipDetail),
    markers: p.markers.slice(0, 100).map((m) => ({ label: m.label, time: r2(m.time), kind: m.kind })),
    captions: { words: p.captions.length, translatedWords: p.translatedCaptions.length, show: p.captionStyle.showCaptions },
    cast: describeCast(p),
  };
}

export function toolGetMedia(ctx: AgentContext) {
  return {
    count: ctx.assets.length,
    assets: ctx.assets.map((a) => ({
      id: a.id,
      name: a.name,
      type: a.type,
      duration: r2(a.duration || 0),
      onTimeline: ctx.project.clips.some((c) => c.assetId === a.id),
      scene: ctx.scenes.find((s) => s.assetId === a.id)
        ? (({ summary, mood, energy, tags, highlightTimeSec }) => ({ summary, mood, energy, tags, highlightTimeSec }))(
            ctx.scenes.find((s) => s.assetId === a.id)!
          )
        : undefined,
    })),
  };
}

/** Compact overview sent with every agent step (the model calls get_timeline for detail). */
export function buildTimelineBrief(ctx: AgentContext) {
  const p = ctx.project;
  return {
    aspectRatio: p.aspectRatio,
    playhead: r2(ctx.playhead),
    selectedClipId: ctx.selectedClipId,
    duration: r2(p.clips.reduce((m, c) => Math.max(m, c.startTime + c.duration), 0)),
    clipCount: p.clips.length,
    clips: [...p.clips]
      .sort((a, b) => a.startTime - b.startTime)
      .slice(0, 60)
      .map((c) => `${c.id} ${c.type} ${c.trackId} ${r2(c.startTime)}-${r2(c.startTime + c.duration)} "${(c.textConfig?.content ?? c.name).slice(0, 40)}"`),
    mediaCount: ctx.assets.length,
    transcriptWords: p.captions.filter((w) => !w.cut).length,
    captionsCount: p.captions.length,
    markers: p.markers.length,
    sceneAnalyses: ctx.scenes.length,
    beats: p.beatTimes.length,
    ...(ctx.viralCandidates && ctx.viralCandidates.length > 0
      ? {
          viralCandidates: ctx.viralCandidates.slice(0, 12).map((v) => ({
            id: v.id,
            title: v.title,
            start: r2(v.startTime),
            end: r2(v.endTime),
            duration: r2(v.durationSec),
            score: v.viralScore,
            hook: v.hookHeadline,
          })),
        }
      : {}),
    ...((p.speakers?.length || p.faceIndex?.people.length) ? { cast: describeCast(p) } : {}),
  };
}

// ---------- edit_timeline validation and change report ----------

/** Without a clipId and a selection these would hit whichever clip happens to be first. */
const NEEDS_TARGET = new Set(['delete_clip', 'ripple_delete', 'move_clip', 'duplicate_clip']);
/** split_clip leaves at least this much on both sides of the cut. */
const SPLIT_MARGIN_SEC = 0.15;

const TIME_REQUIRED: Record<string, string> = { split_clip: 'timeSec', seek: 'timeSec' };

/** Reject actions that cannot work (unknown clip, missing time) with a message the model can act on. */
export function validateActions(actions: MagicAction[], project: ProjectState, selectedClipId?: string | null) {
  const ids = new Set(project.clips.map((c) => c.id));
  const valid: MagicAction[] = [];
  const errors: string[] = [];
  actions.forEach((a, i) => {
    if (a.clipId && !ids.has(a.clipId)) {
      const sample = project.clips.slice(0, 12).map((c) => c.id).join(', ');
      errors.push(`#${i + 1} ${a.type}: clipId "${a.clipId}" does not exist. Existing ids: ${sample || 'none'}.`);
      return;
    }
    const field = TIME_REQUIRED[a.type];
    if (field && typeof (a as unknown as Record<string, unknown>)[field] !== 'number') {
      errors.push(`#${i + 1} ${a.type}: "${field}" (seconds) is required.`);
      return;
    }
    if (NEEDS_TARGET.has(a.type) && !a.clipId && !(selectedClipId && ids.has(selectedClipId)) && project.clips.length > 1) {
      errors.push(`#${i + 1} ${a.type}: clipId is required, because no clip is selected.`);
      return;
    }
    // Earlier actions in the list may move clips, so only the first action can be checked against today's times.
    if (a.type === 'split_clip' && typeof a.timeSec === 'number' && (a.clipId || i === 0)) {
      const t = a.timeSec;
      const targets = a.clipId ? project.clips.filter((x) => x.id === a.clipId) : project.clips;
      if (!targets.some((c) => t > c.startTime + SPLIT_MARGIN_SEC && t < c.startTime + c.duration - SPLIT_MARGIN_SEC)) {
        const c = a.clipId ? targets[0] : undefined;
        errors.push(
          c
            ? `#${i + 1} split_clip: timeSec ${t} is outside clip ${c.id} (${r2(c.startTime)}-${r2(c.startTime + c.duration)}) or too close to its edge.`
            : `#${i + 1} split_clip: no clip can be split at ${t}s.`
        );
        return;
      }
    }
    valid.push(a);
  });
  return { valid, errors };
}

export function diffTimeline(before: ProjectState, after: ProjectState) {
  const prev = new Map(before.clips.map((c) => [c.id, c]));
  const next = new Map(after.clips.map((c) => [c.id, c]));
  const added = after.clips.filter((c) => !prev.has(c.id)).map(clipDetail);
  const removed = before.clips.filter((c) => !next.has(c.id)).map((c) => ({ id: c.id, name: c.name }));
  const changed = after.clips
    .filter((c) => prev.has(c.id) && JSON.stringify(prev.get(c.id)) !== JSON.stringify(c))
    .map(clipDetail);
  const other: string[] = [];
  if (before.aspectRatio !== after.aspectRatio) other.push(`aspectRatio ${before.aspectRatio} -> ${after.aspectRatio}`);
  if (before.markers.length !== after.markers.length) other.push(`markers ${before.markers.length} -> ${after.markers.length}`);
  else if (JSON.stringify(before.markers) !== JSON.stringify(after.markers)) other.push('markers edited');
  if (before.captions.length !== after.captions.length) other.push(`transcript words ${before.captions.length} -> ${after.captions.length}`);
  if (JSON.stringify(before.captionStyle) !== JSON.stringify(after.captionStyle)) other.push('caption style changed');
  else if (JSON.stringify(before.captions) !== JSON.stringify(after.captions)) other.push('transcript words edited (cut, censored or retimed)');
  if (JSON.stringify(before.cropFrame) !== JSON.stringify(after.cropFrame)) other.push('framing or camera tracking changed');
  if (before.targetLufs !== after.targetLufs) other.push(`target loudness ${before.targetLufs} -> ${after.targetLufs} LUFS`);
  if (JSON.stringify(before.inOut) !== JSON.stringify(after.inOut)) other.push('in/out points changed');
  if (before.translatedCaptions.length !== after.translatedCaptions.length)
    other.push(`translated words ${before.translatedCaptions.length} -> ${after.translatedCaptions.length}`);
  else if (JSON.stringify(before.translatedCaptions) !== JSON.stringify(after.translatedCaptions)) other.push('translation edited');
  if (JSON.stringify(before.speakers) !== JSON.stringify(after.speakers)) other.push('speakers changed');
  return {
    added: added.slice(0, 40),
    removed: removed.slice(0, 40),
    changed: changed.slice(0, 40),
    other,
    newDuration: r2(after.clips.reduce((m, c) => Math.max(m, c.startTime + c.duration), 0)),
    nothingChanged: added.length + removed.length + changed.length + other.length === 0,
  };
}

/** Short human label for a step, shown live in the chat. */
export function describeToolCall(name: string, args: Record<string, unknown>, tr: boolean): string {
  switch (name) {
    case 'get_timeline':
      return tr ? 'Timeline okunuyor' : 'Reading timeline';
    case 'get_media':
      return tr ? 'Medya havuzu okunuyor' : 'Reading media pool';
    case 'get_transcript':
      return tr ? 'Transkript okunuyor' : 'Reading transcript';
    case 'search_transcript':
      return tr ? `Transkriptte aranıyor: "${String(args.query ?? '')}"` : `Searching transcript: "${String(args.query ?? '')}"`;
    case 'find_moments': {
      const labels: Record<string, [string, string]> = {
        silence: ['Sessizlikler bulunuyor', 'Finding silences'],
        speech: ['Konuşma bölümleri bulunuyor', 'Finding speech'],
        scene: ['Sahneler taranıyor', 'Scanning scenes'],
        marker: ['İşaretler taranıyor', 'Scanning markers'],
        beat: ['Vuruşlar okunuyor', 'Reading beats'],
        speaker: [`Konuşmacının bölümleri bulunuyor${args.speaker ? `: ${String(args.speaker)}` : ''}`, 'Finding speaker turns'],
        face: [`Yüzün göründüğü anlar bulunuyor${args.person ? `: ${String(args.person)}` : ''}`, 'Finding on-screen moments'],
      };
      const l = labels[String(args.kind)] ?? ['Anlar aranıyor', 'Finding moments'];
      return tr ? l[0] : l[1];
    }
    case 'run_edit_qa':
      return args.autoFix
        ? tr
          ? 'Auto-QA çalıştırılıyor ve sorunlar düzeltiliyor'
          : 'Running Auto-QA and applying fixes'
        : tr
          ? 'Auto-QA kalite denetimi yapılıyor'
          : 'Running Auto-QA quality audit';
    case 'edit_timeline': {
      const acts = Array.isArray(args.actions) ? (args.actions as Array<{ type?: string }>) : [];
      const types = [...new Set(acts.map((a) => a.type))].slice(0, 4).join(', ');
      return tr ? `Kurgu uygulanıyor: ${types || '—'}` : `Editing: ${types || '—'}`;
    }
    default:
      return name;
  }
}

// ---------- keyword + meaning search merge ----------

export interface MeaningSearchResult {
  hits: Array<{ kind: 'transcript' | 'scene'; start: number; end: number; text: string; assetName?: string; score: number }>;
  indexed: number;
  total: number;
  status: string;
  error?: string;
}

/** Combine keyword matches with meaning-index hits, dropping meaning hits that repeat a keyword match. */
export function mergeSearchResults(
  keyword: ReturnType<typeof toolSearchTranscript> | null,
  meaning: MeaningSearchResult,
  query: string
) {
  const kwMatches =
    keyword && 'matches' in keyword
      ? keyword.matches.map((m) => ({ ...m, source: 'keyword' as const }))
      : [];
  const meaningMatches = meaning.hits
    .filter((h) => !kwMatches.some((k) => h.kind === 'transcript' && h.start < k.end && k.start < h.end))
    .map((h) => ({
      source: 'meaning' as const,
      kind: h.kind,
      start: h.start,
      end: h.end,
      text: h.text,
      ...(h.assetName ? { assetName: h.assetName } : {}),
      score: h.score,
    }));
  let note: string | undefined;
  if (meaning.status === 'off') note = 'Meaning index is turned off by the user; only keyword matching was used.';
  else if (meaning.status === 'error') note = `Meaning index unavailable (${meaning.error ?? 'error'}); only keyword matching was used.`;
  else if (meaning.total === 0) note = 'Nothing to index yet (no transcript or scene analysis).';
  else if (meaning.indexed < meaning.total)
    note = `Meaning index is still building (${meaning.indexed}/${meaning.total} windows, ${meaning.status}); results may be incomplete. Use get_transcript if nothing fits.`;
  return {
    query,
    matchCount: kwMatches.length + meaningMatches.length,
    matches: [...kwMatches, ...meaningMatches],
    ...(note ? { note } : {}),
    ...(keyword && 'error' in keyword && meaningMatches.length === 0 ? { error: keyword.error } : {}),
  };
}


// ---------- speakers and on-screen people ----------

function personLabel(p: FacePerson): string {
  const where = p.position === 'left' ? 'left' : p.position === 'right' ? 'right' : 'centre';
  return `${p.label} (${where})`;
}

/** Speakers and people, with their links, for the brief and the tools. */
export function describeCast(project: ProjectState) {
  const people = project.faceIndex?.people ?? [];
  const speakers = (project.speakers ?? []).map((s) => {
    const person = s.faceId ? people.find((p) => p.id === s.faceId) : undefined;
    return { id: s.id, name: s.name, ...(person ? { face: personLabel(person), faceMatch: s.faceMatchConfidence } : {}) };
  });
  return {
    speakers,
    people: people.map((p) => ({
      id: p.id,
      label: p.label,
      position: p.position,
      screenTimeSec: p.screenTimeSec,
      ...(p.speakerId ? { voice: (project.speakers ?? []).find((s) => s.id === p.speakerId)?.name ?? p.speakerId } : {}),
    })),
  };
}

function matchSpeaker(project: ProjectState, q: string | undefined) {
  const list = project.speakers ?? [];
  if (!q) return null;
  const n = normalizeTr(q);
  const people = project.faceIndex?.people ?? [];
  return (
    list.find((s) => s.id === q) ??
    list.find((s) => normalizeTr(s.name) === n) ??
    list.find((s) => normalizeTr(s.name).includes(n)) ??
    // "the person on the left" -> the voice linked to that face
    (() => {
      const person = matchPerson(people, q);
      return person?.speakerId ? list.find((s) => s.id === person.speakerId) ?? null : null;
    })() ??
    null
  );
}

function matchPerson(people: FacePerson[], q: string | undefined): FacePerson | null {
  if (!q) return null;
  const n = normalizeTr(q);
  const pos: FacePerson['position'] | null = /\b(sol|left)/.test(n) ? 'left' : /\b(sag|right)/.test(n) ? 'right' : /\b(orta|center|centre|middle)/.test(n) ? 'center' : null;
  return (
    people.find((p) => p.id === q) ??
    people.find((p) => normalizeTr(p.label) === n) ??
    (pos ? people.filter((p) => p.position === pos).sort((a, b) => b.screenTimeSec - a.screenTimeSec)[0] : undefined) ??
    null
  );
}

function findSpeakerMoments(ctx: AgentContext, speakerQ: string | undefined, from: number, to: number) {
  const p = ctx.project;
  const speakers = p.speakers ?? [];
  if (speakers.length === 0)
    return { kind: 'speaker', count: 0, note: 'No speakers yet. Run edit_timeline detect_speakers first (needs a transcript).' };
  const spk = matchSpeaker(p, speakerQ);
  if (!spk) return { kind: 'speaker', error: `Unknown speaker "${speakerQ ?? ''}".`, ...describeCast(p) };
  const words = spokenWords(p.captions).filter((w) => w.speakerId === spk.id);
  const ranges: Array<{ start: number; end: number; duration: number; text: string }> = [];
  let cur: { start: number; end: number; words: string[] } | null = null;
  for (const w of words) {
    if (cur && w.startTime - cur.end <= 1.0) {
      cur.end = w.endTime;
      cur.words.push(w.text);
    } else {
      if (cur) ranges.push({ start: r2(cur.start), end: r2(cur.end), duration: r2(cur.end - cur.start), text: cur.words.join(' ').slice(0, 160) });
      cur = { start: w.startTime, end: w.endTime, words: [w.text] };
    }
  }
  if (cur) ranges.push({ start: r2(cur.start), end: r2(cur.end), duration: r2(cur.end - cur.start), text: cur.words.join(' ').slice(0, 160) });
  const list = ranges.filter((r) => r.end >= from && r.start <= to).slice(0, 200);
  const person = spk.faceId ? p.faceIndex?.people.find((x) => x.id === spk.faceId) : undefined;
  return {
    kind: 'speaker',
    speaker: spk.name,
    speakerId: spk.id,
    ...(person ? { face: personLabel(person) } : {}),
    count: list.length,
    totalSec: r2(list.reduce((s, x) => s + x.duration, 0)),
    ranges: list,
  };
}

function findFaceMoments(ctx: AgentContext, personQ: string | undefined, speakingOnly: boolean, from: number, to: number, minDur: number) {
  const idx = ctx.project.faceIndex;
  if (!idx || idx.people.length === 0)
    return { kind: 'face', count: 0, note: 'No face scan yet. Run edit_timeline run_face_tracking first (it also turns on camera tracking).' };
  const anyone = !personQ || /^(any|herkes|biri|anyone|someone)$/i.test(personQ.trim());
  const person = anyone ? null : matchPerson(idx.people, personQ);
  if (!anyone && !person) return { kind: 'face', error: `Unknown person "${personQ}".`, ...describeCast(ctx.project) };
  const step = idx.stepSec || 0.3;
  const hit = (s: (typeof idx.samples)[number]) =>
    s.faces.some((f) => (anyone || f.p === person!.id) && (!speakingOnly || f.mouth >= 0.3));
  const ranges: Array<{ start: number; end: number; duration: number }> = [];
  let start = -1;
  let last = -1;
  for (const s of idx.samples) {
    if (s.t < from - step || s.t > to + step) continue;
    if (hit(s)) {
      if (start < 0 || s.t - last > step * 2.5) {
        if (start >= 0) ranges.push({ start: r2(start), end: r2(last + step / 2), duration: r2(last + step / 2 - start) });
        start = Math.max(0, s.t - step / 2);
      }
      last = s.t;
    }
  }
  if (start >= 0) ranges.push({ start: r2(start), end: r2(last + step / 2), duration: r2(last + step / 2 - start) });
  const list = ranges.filter((r) => r.duration >= minDur).slice(0, 200);
  return {
    kind: 'face',
    person: person ? personLabel(person) : 'anyone',
    ...(person?.speakerId ? { voice: (ctx.project.speakers ?? []).find((s) => s.id === person.speakerId)?.name } : {}),
    speakingOnly,
    count: list.length,
    totalSec: r2(list.reduce((s, x) => s + x.duration, 0)),
    ranges: list,
    note: `Sampled every ${r2(step)}s; edges are approximate.`,
  };
}
