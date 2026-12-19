import { describe, expect, it } from 'vitest';
import {
  DEFAULT_COLOR_GRADE,
  DEFAULT_TRANSFORM,
  type CaptionWord,
  type MediaAsset,
  type TimelineClip,
} from '../../types/studio';
import { createEmptyProject } from '../../app/projectFactory';
import { applyAutoDuckMusic } from '../editorCommandsEngine';
import {
  VIRAL_SFX_PRESETS,
  buildSfxPlacementClips,
  buildSfxWavAssetPayload,
  collectKeywordPopTimes,
  collectVideoCutTimes,
  ensureSfxTrack,
  formatDownloadCount,
  synthesizeSfxPcm,
} from '../viralSfxEngine';
import {
  CURATED_VIRAL_ARCHIVE_SFX,
  isValidArchiveFileName,
  isValidArchiveIdentifier,
  sanitizeSfxSearchQuery,
} from '../../../server/viralSfxRoutes';

function makeClip(partial: Partial<TimelineClip> & Pick<TimelineClip, 'id' | 'trackId' | 'type' | 'startTime' | 'duration'>): TimelineClip {
  return {
    assetId: 'asset_1',
    name: partial.id,
    sourceOffset: 0,
    sourceDuration: partial.duration,
    color: { ...DEFAULT_COLOR_GRADE },
    speed: 1,
    speedRamp: 'constant',
    transform: { ...DEFAULT_TRANSFORM },
    transitionIn: 'none',
    transitionOut: 'none',
    fadeIn: 0,
    fadeOut: 0,
    volume: 1,
    audioFadeIn: 0,
    audioFadeOut: 0,
    ...partial,
  };
}

describe('viralSfxEngine', () => {
  it('synthesizes clean bounded stereo PCM and valid WAV blobs for every built-in preset', () => {
    for (const preset of VIRAL_SFX_PRESETS) {
      const pcm = synthesizeSfxPcm(preset.id, 16000);
      expect(pcm.left.length, preset.id).toBeGreaterThan(100);
      expect(pcm.right.length, preset.id).toBe(pcm.left.length);
      expect(pcm.waveform.length, preset.id).toBe(48);

      let peak = 0;
      let invalidSamples = 0;
      for (let i = 0; i < pcm.left.length; i++) {
        const l = pcm.left[i];
        const r = pcm.right[i];
        if (!Number.isFinite(l) || !Number.isFinite(r) || Math.abs(l) > 1 || Math.abs(r) > 1) {
          invalidSamples++;
        }
        peak = Math.max(peak, Math.abs(l), Math.abs(r));
      }
      expect(invalidSamples, preset.id).toBe(0);
      expect(peak, preset.id).toBeGreaterThan(0.25);
    }

    const built = buildSfxWavAssetPayload('whoosh_clean', 'en');
    expect(built.blob.type).toBe('audio/wav');
    expect(built.blob.size).toBeGreaterThan(1000);
    expect(built.title).toContain('Clean Whoosh');
  });

  it('collects V1 cut seams with minimum spacing and keyword pop timestamps skipping cut words', () => {
    const clips: TimelineClip[] = [
      makeClip({ id: 'v1_a', trackId: 'V1', type: 'video', startTime: 0, duration: 2.0 }),
      makeClip({ id: 'v1_b', trackId: 'V1', type: 'video', startTime: 2.0, duration: 0.4 }),
      makeClip({ id: 'v1_c', trackId: 'V1', type: 'video', startTime: 2.4, duration: 2.0 }), // too close to 2.0 (< 0.75)
      makeClip({ id: 'v1_d', trackId: 'V1', type: 'video', startTime: 4.4, duration: 1.5 }),
      makeClip({ id: 'a2_m', trackId: 'A2', type: 'audio', startTime: 0, duration: 6.0 }),
    ];
    expect(collectVideoCutTimes(clips, 0.75)).toEqual([2.0, 4.4]);

    const captions: CaptionWord[] = [
      { id: 'w1', text: 'Watch', startTime: 0.2, endTime: 0.5, censored: false },
      { id: 'w2', text: '100x', startTime: 0.8, endTime: 1.1, censored: false, emphasis: true },
      { id: 'w3', text: 'ignored', startTime: 1.8, endTime: 2.1, censored: false, emphasis: true, cut: true },
      { id: 'w4', text: 'profit', startTime: 2.5, endTime: 2.9, censored: false, highlightColor: '#22C55E' },
      { id: 'w5', text: 'fire', startTime: 3.4, endTime: 3.7, censored: false, emoji: '🔥' },
    ];
    expect(collectKeywordPopTimes(captions, 0.65)).toEqual([0.8, 2.5, 3.4]);
  });

  it('ensures A3 SFX track after A2 and aligns SFX anchorSec directly onto cut seams', () => {
    const project = createEmptyProject('en');
    const ensured = ensureSfxTrack(project.tracks, 'en');
    expect(ensured.trackId).toBe('A3');
    expect(ensured.tracks.findIndex((t) => t.id === 'A3')).toBe(
      ensured.tracks.findIndex((t) => t.id === 'A2') + 1
    );

    const whoosh = VIRAL_SFX_PRESETS.find((p) => p.id === 'whoosh_clean')!;
    const sfxAsset: MediaAsset = {
      id: 'asset_sfx_whoosh_clean',
      name: 'Clean Whoosh.wav',
      type: 'audio',
      url: 'blob:test',
      duration: whoosh.durationSec,
      width: 0,
      height: 0,
      sizeBytes: 1024,
      waveform: [0.2, 0.9, 0.3],
    };

    const placed = buildSfxPlacementClips({
      project,
      asset: sfxAsset,
      sfx: whoosh,
      times: [2.0, 4.4],
      lang: 'en',
      idFactory: (i) => `sfx_${i}`,
    });

    expect(placed.trackId).toBe('A3');
    expect(placed.newClips).toHaveLength(2);
    expect(placed.newClips[0].startTime).toBeCloseTo(2.0 - whoosh.anchorSec, 3);
    expect(placed.newClips[1].startTime).toBeCloseTo(4.4 - whoosh.anchorSec, 3);

    // Music bed routes to A2 instead of A3
    const musicPreset = VIRAL_SFX_PRESETS.find((p) => p.id === 'lofi_pulse_bed')!;
    const placedMusic = buildSfxPlacementClips({
      project,
      asset: { ...sfxAsset, id: 'asset_sfx_lofi', duration: 12 },
      sfx: musicPreset,
      times: [0],
      lang: 'en',
    });
    expect(placedMusic.trackId).toBe('A2');
  });

  it('keeps A3 SFX clips at full punch when Auto-Duck Music ducks A2 under speech', () => {
    const project = createEmptyProject('en');
    const ensured = ensureSfxTrack(project.tracks, 'en');
    project.tracks = ensured.tracks;
    project.captions = [
      { id: 'c1', text: 'Speaking', startTime: 1.0, endTime: 3.0, censored: false },
    ];
    project.clips = [
      makeClip({ id: 'music_1', trackId: 'A2', type: 'audio', startTime: 0, duration: 5.0, volume: 0.8 }),
      makeClip({ id: 'sfx_1', trackId: 'A3', type: 'audio', startTime: 1.8, duration: 0.44, volume: 0.75 }),
    ];

    const { project: ducked, duckedCount } = applyAutoDuckMusic(project, { duckLevel: 0.2 });
    expect(duckedCount).toBeGreaterThan(0);
    const sfxClip = ducked.clips.find((c) => c.id === 'sfx_1');
    expect(sfxClip?.volume).toBe(0.75);
    const duckedMusicPiece = ducked.clips.find((c) => c.trackId === 'A2' && c.volume <= 0.21);
    expect(duckedMusicPiece).toBeDefined();
  });

  it('validates all curated internet viral SFX identifiers/filenames and blocks unsafe inputs', () => {
    expect(CURATED_VIRAL_ARCHIVE_SFX.length).toBeGreaterThanOrEqual(18);
    for (const item of CURATED_VIRAL_ARCHIVE_SFX) {
      expect(isValidArchiveIdentifier(item.identifier), item.id).toBe(true);
      expect(isValidArchiveFileName(item.fileName), item.id).toBe(true);
      expect(item.baselineDownloads, item.id).toBeGreaterThan(0);
    }

    expect(isValidArchiveIdentifier('../etc/passwd')).toBe(false);
    expect(isValidArchiveIdentifier('foo/bar')).toBe(false);
    expect(isValidArchiveFileName('../secret.mp3')).toBe(false);
    expect(isValidArchiveFileName('payload.html')).toBe(false);
    expect(isValidArchiveFileName('valid sound (1).mp3')).toBe(true);

    expect(sanitizeSfxSearchQuery('vine "boom" OR (title:hack)*')).toBe('vine boom OR title hack');
    expect(formatDownloadCount(1410565)).toBe('1.4M');
    expect(formatDownloadCount(17404)).toBe('17K');
    expect(formatDownloadCount(1522)).toBe('1.5K');
    expect(formatDownloadCount(852)).toBe('852');
  });
});
