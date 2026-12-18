import { describe, expect, it } from 'vitest';
import type { CaptionWord, SpeakerProfile } from '../../types/studio';
import {
  getSpeakerInitials,
  groupTranscriptBySpeaker,
  normalizeSpeakerFilter,
  resolveActiveSpeakerId,
  type SpeakerPhraseLike,
} from '../transcriptSpeakers';

const speakers: SpeakerProfile[] = [
  { id: 'spk_1', name: 'Ayşe Yılmaz', color: '#E5A93C' },
  { id: 'spk_2', name: 'Konuşmacı 2', color: '#60A5FA' },
];

function makeWord(
  id: string,
  text: string,
  startTime: number,
  endTime: number,
  speakerId?: string,
  cut = false
): CaptionWord {
  return { id, text, startTime, endTime, speakerId, cut, censored: false };
}

describe('transcriptSpeakers', () => {
  it('derives clean 1-2 character speaker initials', () => {
    expect(getSpeakerInitials('Ayşe Yılmaz')).toBe('AY');
    expect(getSpeakerInitials('Konuşmacı 1')).toBe('K1');
    expect(getSpeakerInitials('Alex')).toBe('AL');
    expect(getSpeakerInitials('')).toBe('?');
  });

  it('resolves active speaker from current word and falls back to active phrase span', () => {
    const w1 = makeWord('w1', 'Merhaba', 1.0, 1.5, 'spk_1');
    const w2 = makeWord('w2', 'dünya', 1.8, 2.2, 'spk_1');
    const w3 = makeWord('w3', 'Selam', 3.0, 3.6, 'spk_2');
    const wCut = makeWord('w4', 'kesik', 4.0, 4.5, 'spk_2', true);
    const captions = [w1, w2, w3, wCut];
    const groups: SpeakerPhraseLike[] = [
      { id: 'g1', startTime: 1.0, endTime: 2.2, speakerId: 'spk_1', words: [w1, w2] },
      { id: 'g2', startTime: 3.0, endTime: 3.6, speakerId: 'spk_2', words: [w3] },
    ];

    expect(resolveActiveSpeakerId(captions, 1.2, groups)).toBe('spk_1');
    // Between words inside spk_1's phrase span
    expect(resolveActiveSpeakerId(captions, 1.65, groups)).toBe('spk_1');
    expect(resolveActiveSpeakerId(captions, 3.2, groups)).toBe('spk_2');
    // Cut words do not highlight as active
    expect(resolveActiveSpeakerId(captions, 4.2, groups)).toBeNull();
    // Silence outside any phrase
    expect(resolveActiveSpeakerId(captions, 8.0, groups)).toBeNull();
  });

  it('groups transcript lines by speaker profile and keeps unassigned lines separate', () => {
    const g1: SpeakerPhraseLike = {
      id: 'g1',
      startTime: 0,
      endTime: 2,
      speakerId: 'spk_1',
      words: [makeWord('w1', 'Bir', 0, 1, 'spk_1'), makeWord('w2', 'iki', 1, 2, 'spk_1')],
    };
    const g2: SpeakerPhraseLike = {
      id: 'g2',
      startTime: 2.5,
      endTime: 4,
      speakerId: 'spk_2',
      words: [makeWord('w3', 'Üç', 2.5, 4, 'spk_2')],
    };
    const g3: SpeakerPhraseLike = {
      id: 'g3',
      startTime: 4.5,
      endTime: 6,
      speakerId: 'spk_1',
      words: [makeWord('w4', 'Dört', 4.5, 6, 'spk_1')],
    };
    const g4: SpeakerPhraseLike = {
      id: 'g4',
      startTime: 7,
      endTime: 8,
      words: [makeWord('w5', 'Bilinmeyen', 7, 8)],
    };

    const grouped = groupTranscriptBySpeaker([g1, g2, g3, g4], speakers, 'grouped');
    expect(grouped.map((s) => s.key)).toEqual(['spk_1', 'spk_2', 'unassigned']);
    expect(grouped[0].lineCount).toBe(2);
    expect(grouped[0].wordCount).toBe(3);
    expect(grouped[0].speakingDurationSec).toBeCloseTo(3.5, 2);
    expect(grouped[1].lineCount).toBe(1);
    expect(grouped[2].speaker).toBeNull();
    expect(grouped[2].lineCount).toBe(1);

    const onlySpk2 = groupTranscriptBySpeaker([g1, g2, g3, g4], speakers, 'speaker:spk_2');
    expect(onlySpk2).toHaveLength(1);
    expect(onlySpk2[0].speaker?.id).toBe('spk_2');
    expect(onlySpk2[0].groups.map((g) => g.id)).toEqual(['g2']);

    const onlyUnassigned = groupTranscriptBySpeaker([g1, g2, g3, g4], speakers, 'unassigned');
    expect(onlyUnassigned).toHaveLength(1);
    expect(onlyUnassigned[0].key).toBe('unassigned');
  });

  it('normalizes stale speaker filter values cleanly back to all', () => {
    expect(normalizeSpeakerFilter('speaker:spk_99', speakers, false)).toBe('all');
    expect(normalizeSpeakerFilter('speaker:spk_1', speakers, false)).toBe('speaker:spk_1');
    expect(normalizeSpeakerFilter('unassigned', speakers, false)).toBe('all');
    expect(normalizeSpeakerFilter('unassigned', speakers, true)).toBe('unassigned');
    expect(normalizeSpeakerFilter('grouped', speakers, false)).toBe('grouped');
  });
});
