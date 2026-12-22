import { describe, expect, it } from 'vitest';
import type { CaptionWord, FaceIndex, SpeakerProfile } from '../../types/studio';
import {
  applySpeakerFaceLinks,
  buildFaceIndex,
  clusterFaceTracks,
  clusterFaceTracksInSlices,
  geometrySimilarity,
  landmarkGeometry,
  linkSpeakersToFaces,
  positionOf,
  RawTrackSample,
} from '../faceIdentity';

describe('clusterFaceTracks', () => {
  const A = [1, 0, 0, 0.2];
  const B = [0, 1, 0, 0.2];
  it('joins the same person across shots and keeps different people apart', () => {
    const tracks = [
      { trackId: 1, frames: [0, 1, 2], appearance: A },
      { trackId: 2, frames: [0, 1, 2], appearance: B },
      { trackId: 3, frames: [5, 6], appearance: [0.98, 0.05, 0, 0.2] },
      { trackId: 4, frames: [5, 6], appearance: [0.02, 0.97, 0, 0.22] },
    ];
    const p = clusterFaceTracks(tracks);
    expect(p[0]).toBe(p[2]);
    expect(p[1]).toBe(p[3]);
    expect(p[0]).not.toBe(p[1]);
  });

  it('never merges two faces seen in the same frame', () => {
    const tracks = [
      { trackId: 1, frames: [0, 1], appearance: A },
      { trackId: 2, frames: [1, 2], appearance: A },
    ];
    const p = clusterFaceTracks(tracks);
    expect(p[0]).not.toBe(p[1]);
  });

  it('keeps a merged person apart from anyone its parts were seen with', () => {
    const tracks = [
      { trackId: 1, frames: [0, 1], appearance: A },
      { trackId: 2, frames: [5, 6], appearance: A },
      { trackId: 3, frames: [6, 7], appearance: [0.99, 0.02, 0, 0.2] },
    ];
    const p = clusterFaceTracks(tracks);
    expect(p[0]).toBe(p[1]);
    expect(p[2]).not.toBe(p[0]);
  });

  it('groups in slices the same way, pausing in between', async () => {
    const tracks = Array.from({ length: 40 }, (_, i) => ({
      trackId: i,
      frames: [i * 3, i * 3 + 1],
      appearance: (i % 2 ? A : B).map((v, d) => v + ((i * 7 + d) % 5) * 0.01),
    }));
    let pauses = 0;
    const sliced = await clusterFaceTracksInSlices(tracks, async () => void pauses++);
    expect(sliced).toEqual(clusterFaceTracks(tracks));
    expect(new Set(sliced).size).toBe(2);
    expect(pauses).toBeGreaterThan(40);
  });
});

describe('geometry', () => {
  it('is scale independent and similar for the same layout', () => {
    const lms = Array.from({ length: 478 }, (_, i) => ({ x: ((i * 37) % 100) / 100, y: ((i * 53) % 100) / 100 }));
    const scaled = lms.map((p) => ({ x: 0.2 + p.x * 0.5, y: 0.1 + p.y * 0.5 }));
    const g1 = landmarkGeometry(lms, 16 / 9)!;
    const g2 = landmarkGeometry(scaled, 16 / 9)!;
    expect(g1.length).toBe(91);
    expect(geometrySimilarity(g1, g2)).toBeGreaterThan(0.99);
  });
});

const word = (id: string, start: number, end: number, speakerId: string): CaptionWord => ({
  id,
  text: id,
  startTime: start,
  endTime: end,
  censored: false,
  speakerId,
});

function twoPersonIndex(): FaceIndex {
  // Person on the left talks during 0-5s, the right one during 5-10s.
  const samples: RawTrackSample[] = [];
  for (let t = 0; t < 10; t += 0.3) {
    const leftTalks = t < 5;
    samples.push({ t, trackId: 1, x: 0.1, y: 0.2, w: 0.15, h: 0.25, mouth: leftTalks ? 0.6 : 0.1 });
    samples.push({ t, trackId: 2, x: 0.7, y: 0.2, w: 0.15, h: 0.25, mouth: leftTalks ? 0.1 : 0.55 });
  }
  return buildFaceIndex(samples, new Map([[1, 0], [2, 1]]), 0.3, 'appearance+geometry', 'tr');
}

describe('face index and voice links', () => {
  it('names people by screen time and finds their side', () => {
    const idx = twoPersonIndex();
    expect(idx.people.map((p) => p.label)).toEqual(['Kişi 1', 'Kişi 2']);
    expect(idx.people.map((p) => p.position).sort()).toEqual(['left', 'right']);
    expect(positionOf(0.5)).toBe('center');
  });

  it('matches each voice to the face whose mouth moves when it speaks', () => {
    const idx = twoPersonIndex();
    const captions: CaptionWord[] = [];
    for (let t = 0; t < 10; t += 0.5) captions.push(word(`w${t}`, t, t + 0.45, t < 5 ? 'spk_1' : 'spk_2'));
    const speakers: SpeakerProfile[] = [
      { id: 'spk_1', name: 'Konuşmacı 1', color: '#fff' },
      { id: 'spk_2', name: 'Konuşmacı 2', color: '#000' },
    ];
    const links = linkSpeakersToFaces(captions, speakers, idx);
    const left = idx.people.find((p) => p.position === 'left')!;
    const right = idx.people.find((p) => p.position === 'right')!;
    expect(links.find((l) => l.speakerId === 'spk_1')?.personId).toBe(left.id);
    expect(links.find((l) => l.speakerId === 'spk_2')?.personId).toBe(right.id);
    const applied = applySpeakerFaceLinks(speakers, idx, links);
    expect(applied.speakers[0].faceId).toBe(left.id);
    expect(applied.faceIndex.people.find((p) => p.id === right.id)?.speakerId).toBe('spk_2');
  });

  it('leaves voices unmatched when no mouth movement tells them apart', () => {
    const samples: RawTrackSample[] = [];
    for (let t = 0; t < 10; t += 0.3) samples.push({ t, trackId: 1, x: 0.4, y: 0.2, w: 0.2, h: 0.3, mouth: 0.3 });
    const idx = buildFaceIndex(samples, new Map([[1, 0]]), 0.3, 'per-shot', 'tr');
    const captions = [word('a', 0, 4, 'spk_1'), word('b', 5, 9, 'spk_2')];
    const speakers: SpeakerProfile[] = [
      { id: 'spk_1', name: 'A', color: '#fff' },
      { id: 'spk_2', name: 'B', color: '#000' },
    ];
    expect(linkSpeakersToFaces(captions, speakers, idx)).toEqual([]);
  });
});
