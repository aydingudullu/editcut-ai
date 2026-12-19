// When to run the extra face search (BlazeFace on the whole frame and on two
// side tiles, each find refined with FaceLandmarker on a close crop).
//
// FaceLandmarker runs on every scanned frame. Before this schedule, every frame
// where it found fewer than two faces (in active-speaker mode: nearly every
// frame of a one-person video) also ran three BlazeFace passes, so a frame cost
// four model runs where one found everything there was to find.
//
// Now the extra search runs when it can matter:
// - FaceLandmarker found nobody, or is not available (the search is then the
//   main detector, as before);
// - a likely cut or a new clip (a new shot can bring new people);
// - the last search found a face FaceLandmarker missed (keep searching every
//   frame while that face is on screen, so it keeps its lip data);
// - otherwise every SEARCH_EVERY_FRAMES frames, so a face walking in is found
//   within a fraction of a second, well inside the camera path's smoothing.

/** At the 15 frames/s dense scan: three searches a second. */
export const SEARCH_EVERY_FRAMES = 5;

/** Same pixel-change level the scan already treats as a cut. */
export const LIKELY_CUT_DELTA = 0.28;

export interface FaceSearchInput {
  trackingMode: 'active_speaker' | string;
  /** Faces FaceLandmarker found on the full frame (0 when it is unavailable). */
  landmarkerFaces: number;
  landmarkerAvailable: boolean;
  clipChanged: boolean;
  /** Pixel change from the previous scanned frame (0..1). */
  frameDelta: number;
  /** Frames since the last search ran. */
  framesSinceSearch: number;
  /** Faces the last search added beyond FaceLandmarker's. */
  lastSearchAdded: number;
  /** Optional adaptive cadence override (defaults to SEARCH_EVERY_FRAMES = 5). */
  searchEveryFrames?: number;
}

/** Whether the search could add anything on this frame at all (the old rule). */
export function searchCouldHelp(i: FaceSearchInput): boolean {
  if (!i.landmarkerAvailable || i.landmarkerFaces === 0) return true;
  return i.trackingMode === 'active_speaker' && i.landmarkerFaces < 2;
}

export function shouldRunFaceSearch(i: FaceSearchInput): boolean {
  if (!searchCouldHelp(i)) return false;
  if (!i.landmarkerAvailable || i.landmarkerFaces === 0) return true;
  if (i.clipChanged || i.frameDelta > LIKELY_CUT_DELTA) return true;
  if (i.lastSearchAdded > 0) return true;
  const interval = Math.max(1, i.searchEveryFrames ?? SEARCH_EVERY_FRAMES);
  return i.framesSinceSearch >= interval - 1;
}

/**
 * Decides whether to run the heavy dual-tile (2x 360px) BlazeFace side scan on
 * landscape videos. Always runs when no face is found, on clip seams, or on
 * likely cuts; skips half the redundant side-tile passes during calm static
 * single-speaker shots to cut BlazeFace cost without missing newcomers.
 */
export function shouldRunLandscapeTiles(params: {
  trackingMode: 'active_speaker' | string;
  rawFacesCount: number;
  clipChanged: boolean;
  frameDelta: number;
  scanW: number;
  scanH: number;
  tileSkipCounter: number;
}): boolean {
  if (params.scanW < params.scanH) return false;
  if (params.rawFacesCount === 0) return true;
  if (params.trackingMode !== 'active_speaker') return false;
  if (params.rawFacesCount >= 2) return false;
  if (params.clipChanged || params.frameDelta > 0.12) return true;
  return params.tileSkipCounter % 2 === 0;
}

