import { describe, expect, it } from 'vitest';
import {
  LIKELY_CUT_DELTA,
  SEARCH_EVERY_FRAMES,
  searchCouldHelp,
  shouldRunFaceSearch,
  shouldRunLandscapeTiles,
  type FaceSearchInput,
} from '../tracking/faceSearchSchedule';

const base: FaceSearchInput = {
  trackingMode: 'active_speaker',
  landmarkerFaces: 1,
  landmarkerAvailable: true,
  clipChanged: false,
  frameDelta: 0.02,
  framesSinceSearch: 0,
  lastSearchAdded: 0,
};

/** Drive the schedule over a run of frames the way the scan loop does. */
function simulate(frames: Array<Partial<FaceSearchInput> & { searchFinds?: number }>) {
  let framesSinceSearch = Number.POSITIVE_INFINITY;
  let lastSearchAdded = 0;
  const ran: boolean[] = [];
  for (const f of frames) {
    const input = { ...base, ...f, framesSinceSearch, lastSearchAdded };
    const run = shouldRunFaceSearch(input);
    if (searchCouldHelp(input) && !run) framesSinceSearch++;
    if (!searchCouldHelp(input)) lastSearchAdded = 0;
    if (run) {
      framesSinceSearch = 0;
      lastSearchAdded = f.searchFinds ?? 0;
    }
    ran.push(run);
  }
  return ran;
}

describe('extra face search schedule', () => {
  it('keeps the old rule for when a search can help at all', () => {
    expect(searchCouldHelp({ ...base, landmarkerFaces: 2 })).toBe(false);
    expect(searchCouldHelp({ ...base, trackingMode: 'largest_face', landmarkerFaces: 1 })).toBe(false);
    expect(searchCouldHelp({ ...base, landmarkerFaces: 0 })).toBe(true);
    expect(searchCouldHelp({ ...base, landmarkerAvailable: false, landmarkerFaces: 0 })).toBe(true);
  });

  it('always searches when FaceLandmarker found nobody', () => {
    expect(shouldRunFaceSearch({ ...base, landmarkerFaces: 0, framesSinceSearch: 0 })).toBe(true);
  });

  it('searches on a new clip and on a likely cut', () => {
    expect(shouldRunFaceSearch({ ...base, clipChanged: true })).toBe(true);
    expect(shouldRunFaceSearch({ ...base, frameDelta: LIKELY_CUT_DELTA + 0.01 })).toBe(true);
  });

  it('keeps searching every frame while the search is finding a face FaceLandmarker misses', () => {
    const ran = simulate([{ searchFinds: 1 }, { searchFinds: 1 }, { searchFinds: 1 }, { searchFinds: 0 }, {}, {}]);
    expect(ran).toEqual([true, true, true, true, false, false]);
  });

  it(`otherwise searches once every ${SEARCH_EVERY_FRAMES} frames`, () => {
    const ran = simulate(Array.from({ length: 15 }, () => ({})));
    expect(ran.filter(Boolean).length).toBe(3);
    expect(ran[0]).toBe(true);
    expect(ran[SEARCH_EVERY_FRAMES]).toBe(true);
  });

  it('finds a face walking in within a third of a second at 15 frames a second', () => {
    // A second person appears at frame 7; the search sees them from then on.
    let seen = -1;
    let framesSinceSearch = Number.POSITIVE_INFINITY;
    let lastSearchAdded = 0;
    for (let i = 0; i < 30 && seen < 0; i++) {
      const input = { ...base, framesSinceSearch, lastSearchAdded };
      if (shouldRunFaceSearch(input)) {
        framesSinceSearch = 0;
        lastSearchAdded = i >= 7 ? 1 : 0;
        if (i >= 7) seen = i;
      } else framesSinceSearch++;
    }
    expect(seen - 7).toBeLessThan(SEARCH_EVERY_FRAMES);
    expect((seen - 7) / 15).toBeLessThan(1 / 3);
  });

  it('cuts model runs for a six-minute one-person video by more than half', () => {
    const frames = 6 * 60 * 15;
    const ran = simulate(Array.from({ length: frames }, () => ({})));
    // One FaceLandmarker run per frame, plus three BlazeFace runs (frame + two tiles) per search.
    const before = frames * (1 + 3);
    const after = frames + ran.filter(Boolean).length * 3;
    expect(after / before).toBeLessThan(0.45);
  });

  it('respects custom adaptive searchEveryFrames while still triggering immediately on cuts', () => {
    const ran = simulate(
      Array.from({ length: 24 }, (_, idx) => ({
        searchEveryFrames: 12,
        frameDelta: idx === 5 ? LIKELY_CUT_DELTA + 0.05 : 0.02,
      }))
    );
    // Frame 0 (initial), Frame 5 (cut), Frame 17 (5 + 12)
    expect(ran[0]).toBe(true);
    expect(ran[5]).toBe(true);
    expect(ran[10]).toBe(false);
    expect(ran[17]).toBe(true);
    expect(ran.filter(Boolean).length).toBe(3);
  });
});

describe('adaptive landscape dual-tile schedule', () => {
  const tileBase = {
    trackingMode: 'active_speaker' as const,
    rawFacesCount: 1,
    clipChanged: false,
    frameDelta: 0.02,
    scanW: 640,
    scanH: 360,
    tileSkipCounter: 0,
  };

  it('skips side tiles on portrait frames', () => {
    expect(shouldRunLandscapeTiles({ ...tileBase, scanW: 360, scanH: 640 })).toBe(false);
    expect(shouldRunLandscapeTiles({ ...tileBase, scanW: 360, scanH: 640, rawFacesCount: 0 })).toBe(false);
  });

  it('always runs side tiles when no face is found on landscape frames', () => {
    expect(shouldRunLandscapeTiles({ ...tileBase, rawFacesCount: 0, tileSkipCounter: 1 })).toBe(true);
    expect(shouldRunLandscapeTiles({ ...tileBase, trackingMode: 'largest_face', rawFacesCount: 0, tileSkipCounter: 3 })).toBe(true);
  });

  it('skips side tiles for non-active_speaker modes or when >=2 faces are already found', () => {
    expect(shouldRunLandscapeTiles({ ...tileBase, trackingMode: 'largest_face' })).toBe(false);
    expect(shouldRunLandscapeTiles({ ...tileBase, rawFacesCount: 2 })).toBe(false);
  });

  it('always runs side tiles on clip seams or moderate motion/cuts', () => {
    expect(shouldRunLandscapeTiles({ ...tileBase, clipChanged: true, tileSkipCounter: 1 })).toBe(true);
    expect(shouldRunLandscapeTiles({ ...tileBase, frameDelta: 0.15, tileSkipCounter: 1 })).toBe(true);
  });

  it('alternates side-tile runs on calm single-speaker landscape shots', () => {
    const seq = [0, 1, 2, 3, 4, 5].map((tileSkipCounter) =>
      shouldRunLandscapeTiles({ ...tileBase, tileSkipCounter })
    );
    expect(seq).toEqual([true, false, true, false, true, false]);
  });
});
