import type { CaptionWord, SpeakerProfile } from '../types/studio';

export type SpeakerFilterValue = 'all' | 'grouped' | 'unassigned' | `speaker:${string}`;

export interface SpeakerPhraseLike {
  id: string;
  startTime: number;
  endTime: number;
  speakerId?: string;
  words: CaptionWord[];
}

export interface SpeakerTranscriptSection<T extends SpeakerPhraseLike = SpeakerPhraseLike> {
  key: string;
  speaker: SpeakerProfile | null;
  groups: T[];
  lineCount: number;
  wordCount: number;
  speakingDurationSec: number;
}

/**
 * Derives compact 1–2 character initials for a speaker avatar badge.
 * Examples: "Konuşmacı 1" -> "K1", "Ayşe Yılmaz" -> "AY", "Alex" -> "AL".
 */
export function getSpeakerInitials(name: string): string {
  const cleaned = name.trim();
  if (!cleaned) return '?';
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    const first = Array.from(parts[0])[0] ?? '';
    const second = Array.from(parts[parts.length - 1])[0] ?? '';
    return `${first}${second}`.toLocaleUpperCase('tr-TR');
  }
  return Array.from(parts[0]).slice(0, 2).join('').toLocaleUpperCase('tr-TR');
}

/**
 * Resolves the currently speaking speakerId at `currentTime` for speech-tracking highlights.
 * Prefers the exact active non-cut word, then falls back to the active phrase group span.
 */
export function resolveActiveSpeakerId(
  captions: CaptionWord[],
  currentTime: number,
  phraseGroups?: SpeakerPhraseLike[]
): string | null {
  if (!Number.isFinite(currentTime)) return null;

  for (const w of captions) {
    if (w.cut || !w.speakerId) continue;
    if (currentTime >= w.startTime - 0.05 && currentTime <= w.endTime + 0.12) {
      return w.speakerId;
    }
  }

  if (phraseGroups) {
    for (const g of phraseGroups) {
      if (!g.speakerId) continue;
      if (g.words.every((w) => w.cut)) continue;
      if (currentTime >= g.startTime - 0.05 && currentTime <= g.endTime + 0.12) {
        return g.speakerId;
      }
    }
  }

  return null;
}

/**
 * Sanitizes a speaker filter value against the current speaker list so deleted/reloaded
 * profiles fall back cleanly to 'all'.
 */
export function normalizeSpeakerFilter(
  filter: SpeakerFilterValue,
  speakers: SpeakerProfile[],
  hasUnassignedLines: boolean
): SpeakerFilterValue {
  if (filter === 'all' || filter === 'grouped') return filter;
  if (filter === 'unassigned') return hasUnassignedLines ? 'unassigned' : 'all';
  if (filter.startsWith('speaker:')) {
    const id = filter.slice('speaker:'.length);
    return speakers.some((s) => s.id === id) ? filter : 'all';
  }
  return 'all';
}

function buildSection<T extends SpeakerPhraseLike>(
  key: string,
  speaker: SpeakerProfile | null,
  groups: T[]
): SpeakerTranscriptSection<T> {
  let wordCount = 0;
  let speakingDurationSec = 0;
  for (const g of groups) {
    const activeWords = g.words.filter((w) => !w.cut);
    wordCount += activeWords.length;
    if (activeWords.length > 0) {
      speakingDurationSec += Math.max(0, g.endTime - g.startTime);
    }
  }
  return {
    key,
    speaker,
    groups,
    lineCount: groups.length,
    wordCount,
    speakingDurationSec,
  };
}

/**
 * Groups or filters transcript phrase blocks by individual speaker profiles.
 * - `'grouped'`: returns one section per speaker profile (in profile order), plus an
 *   `'unassigned'` section if any transcript lines have no matching speaker profile.
 * - `'speaker:<id>'`: returns only the selected speaker profile's section.
 * - `'unassigned'`: returns only lines without a matching speaker profile.
 */
export function groupTranscriptBySpeaker<T extends SpeakerPhraseLike>(
  groups: T[],
  speakers: SpeakerProfile[],
  filter: SpeakerFilterValue
): SpeakerTranscriptSection<T>[] {
  const speakerById = new Map(speakers.map((s) => [s.id, s]));
  const buckets = new Map<string, T[]>();
  const unassigned: T[] = [];

  for (const g of groups) {
    if (g.speakerId && speakerById.has(g.speakerId)) {
      const list = buckets.get(g.speakerId);
      if (list) list.push(g);
      else buckets.set(g.speakerId, [g]);
    } else {
      unassigned.push(g);
    }
  }

  if (filter.startsWith('speaker:')) {
    const id = filter.slice('speaker:'.length);
    const spk = speakerById.get(id) ?? null;
    if (!spk) return [];
    return [buildSection(spk.id, spk, buckets.get(spk.id) ?? [])];
  }

  if (filter === 'unassigned') {
    return unassigned.length > 0 ? [buildSection('unassigned', null, unassigned)] : [];
  }

  // 'grouped' (or fallback)
  const sections: SpeakerTranscriptSection<T>[] = [];
  for (const spk of speakers) {
    const list = buckets.get(spk.id) ?? [];
    if (list.length > 0) {
      sections.push(buildSection(spk.id, spk, list));
    }
  }
  if (unassigned.length > 0) {
    sections.push(buildSection('unassigned', null, unassigned));
  }
  return sections;
}
