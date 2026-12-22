import { describe, expect, it } from 'vitest';
import { createEmptyProject } from '../../app/projectFactory';
import {
  DEFAULT_COLOR_GRADE,
  DEFAULT_TRANSFORM,
  MediaAsset,
  ProjectState,
  TimelineClip,
} from '../../types/studio';
import {
  applyAddLowerThird,
  applyAddMediaToTimeline,
  applyAddZoomPunch,
  applyAutoDuckMusic,
  applyCutByTranscript,
  applyCutRange,
  applyEnhanceSpeech,
  applyGenerateChapters,
  applyKeepRange,
  applyRemoveFillerWords,
  applyReorderClip,
  applySetAudioFade,
  applySetTransform,
  applySplitByInterval,
  applyTransitionAll,
  extractTopicFromShortVideoPrompt,
  snapRangeToSentenceBoundaries,
} from '../editorCommandsEngine';

function makeClip(overrides: Partial<TimelineClip> = {}): TimelineClip {
  return {
    id: overrides.id ?? 'c1',
    assetId: overrides.assetId ?? 'a1',
    trackId: overrides.trackId ?? 'V1',
    name: overrides.name ?? 'Main Video',
    type: overrides.type ?? 'video',
    startTime: overrides.startTime ?? 0,
    duration: overrides.duration ?? 60,
    sourceOffset: overrides.sourceOffset ?? 0,
    sourceDuration: overrides.sourceDuration ?? 60,
    color: { ...DEFAULT_COLOR_GRADE },
    speed: overrides.speed ?? 1,
    speedRamp: 'constant',
    transform: { ...DEFAULT_TRANSFORM },
    transitionIn: 'none',
    transitionOut: 'none',
    fadeIn: 0,
    fadeOut: 0,
    volume: overrides.volume ?? 1,
    audioFadeIn: 0,
    audioFadeOut: 0,
    ...overrides,
  };
}

function makeProject(partial: Partial<ProjectState> = {}): ProjectState {
  return {
    ...createEmptyProject('tr'),
    clips: [makeClip()],
    ...partial,
  };
}

describe('editorCommandsEngine pro commands', () => {
  it('cut_range splits spanning clip, deletes interior, and ripples trailing content', () => {
    const proj = makeProject({
      clips: [makeClip({ id: 'v1', startTime: 0, duration: 60 })],
      captions: [
        { id: 'w1', text: 'Başlangıç', startTime: 2, endTime: 4, censored: false },
        { id: 'w2', text: 'Silinecek', startTime: 18, endTime: 22, censored: false },
        { id: 'w3', text: 'Sonrası', startTime: 45, endTime: 47, censored: false },
      ],
    });
    const out = applyCutRange(proj, { startTime: 15, endTime: 35, ripple: true });
    expect(out.clips).toHaveLength(2);
    expect(out.clips[0].startTime).toBe(0);
    expect(out.clips[0].duration).toBe(15);
    expect(out.clips[1].startTime).toBe(15);
    expect(out.clips[1].duration).toBe(25);
    expect(out.clips[1].sourceOffset).toBe(35);
    expect(out.captions.map((w) => w.text)).toEqual(['Başlangıç', 'Sonrası']);
    expect(out.captions[1].startTime).toBe(25);
  });

  it('keep_range keeps only [10, 30] and shifts timeline to start at 0s', () => {
    const proj = makeProject({
      clips: [makeClip({ id: 'v1', startTime: 0, duration: 60 })],
      captions: [
        { id: 'w1', text: 'Önce', startTime: 2, endTime: 4, censored: false },
        { id: 'w2', text: 'İçeride', startTime: 15, endTime: 18, censored: false },
        { id: 'w3', text: 'Sonra', startTime: 40, endTime: 42, censored: false },
      ],
    });
    const out = applyKeepRange(proj, { startTime: 10, endTime: 30 });
    expect(out.clips).toHaveLength(1);
    expect(out.clips[0].startTime).toBe(0);
    expect(out.clips[0].duration).toBe(20);
    expect(out.clips[0].sourceOffset).toBe(10);
    expect(out.captions).toHaveLength(1);
    expect(out.captions[0].startTime).toBe(5);
  });

  it('remove_filler_words strips Turkish and English fillers and ripple-cuts timeline', () => {
    const proj = makeProject({
      clips: [makeClip({ id: 'v1', startTime: 0, duration: 30 })],
      captions: [
        { id: 'w1', text: 'Merhaba', startTime: 1, endTime: 1.5, censored: false },
        { id: 'w2', text: 'ııı', startTime: 2.0, endTime: 2.6, censored: false },
        { id: 'w3', text: 'arkadaşlar', startTime: 3.0, endTime: 3.8, censored: false },
        { id: 'w4', text: 'yani', startTime: 5.0, endTime: 5.5, censored: false },
        { id: 'w5', text: 'başlayalım', startTime: 6.0, endTime: 6.8, censored: false },
      ],
    });
    const res = applyRemoveFillerWords(proj);
    expect(res.removedCount).toBe(2);
    expect(res.savedSec).toBeGreaterThan(1.0);
    expect(res.project.captions.map((w) => w.text)).toEqual(['Merhaba', 'arkadaşlar', 'başlayalım']);
    const totalDur = res.project.clips.reduce((sum, c) => sum + c.duration, 0);
    expect(totalDur).toBeLessThan(29);
  });

  it('cut_by_transcript cuts matching sentence and shifts subsequent clips', () => {
    const proj = makeProject({
      clips: [makeClip({ id: 'v1', startTime: 0, duration: 30 })],
      captions: [
        { id: 'w1', text: 'Merhaba', startTime: 0.5, endTime: 1.2, censored: false },
        { id: 'w2', text: 'arkadaşlar.', startTime: 1.3, endTime: 2.0, censored: false },
        { id: 'w3', text: 'Fiyatları', startTime: 6.0, endTime: 6.8, censored: false },
        { id: 'w4', text: 'konuşalım.', startTime: 6.9, endTime: 7.8, censored: false },
        { id: 'w5', text: 'Hoşça', startTime: 12.0, endTime: 12.5, censored: false },
        { id: 'w6', text: 'kalın.', startTime: 12.6, endTime: 13.2, censored: false },
      ],
    });
    const res = applyCutByTranscript(proj, { query: 'fiyat', keep: false });
    expect(res.matchCount).toBe(1);
    expect(res.project.captions.map((w) => w.text)).toEqual(['Merhaba', 'arkadaşlar.', 'Hoşça', 'kalın.']);
  });

  it('set_transform supports percentage scales, rotation, flips, and reset', () => {
    const proj = makeProject();
    const transformed = applySetTransform(proj, new Set(['c1']), {
      scale: 125,
      rotation: 90,
      flipH: true,
    });
    expect(transformed.clips[0].transform.scale).toBe(1.25);
    expect(transformed.clips[0].transform.rotation).toBe(90);
    expect(transformed.clips[0].transform.flipH).toBe(true);

    const reset = applySetTransform(transformed, new Set(['c1']), { reset: true });
    expect(reset.clips[0].transform.scale).toBe(1);
    expect(reset.clips[0].transform.rotation).toBe(0);
    expect(reset.clips[0].transform.flipH).toBe(false);
  });

  it('add_zoom_punch inserts smooth punch-in camera keyframes', () => {
    const proj = makeProject();
    const out = applyAddZoomPunch(proj, {
      startTime: 5,
      endTime: 11,
      targetScale: 120,
      zoomStyle: 'punch_in',
    });
    expect(out.cropFrame.focalTrack.length).toBeGreaterThanOrEqual(3);
    expect(Math.max(...out.cropFrame.focalTrack.map((k) => k.zoom))).toBeCloseTo(1.2, 2);
  });

  it('auto_duck_music splits A2 music clip and lowers volume during speech windows', () => {
    const proj = makeProject({
      clips: [
        makeClip({ id: 'v1', trackId: 'V1', startTime: 0, duration: 20 }),
        makeClip({ id: 'm1', assetId: 'music', trackId: 'A2', type: 'audio', startTime: 0, duration: 20, volume: 0.9 }),
      ],
      captions: [
        { id: 'w1', text: 'Konuşma', startTime: 5, endTime: 10, censored: false },
      ],
    });
    const res = applyAutoDuckMusic(proj, { duckLevel: 0.2 });
    expect(res.duckedCount).toBe(1);
    const a2 = res.project.clips.filter((c) => c.trackId === 'A2').sort((a, b) => a.startTime - b.startTime);
    expect(a2.length).toBe(3);
    expect(a2[0].volume).toBeCloseTo(0.9, 2);
    expect(a2[1].volume).toBeCloseTo(0.18, 2);
    expect(a2[2].volume).toBeCloseTo(0.9, 2);
  });

  it('set_audio_fade and enhance_speech sync linked video+audio clips', () => {
    const proj = makeProject({
      clips: [
        makeClip({ id: 'v1', trackId: 'V1', linkGroupId: 'lg1' }),
        makeClip({ id: 'a1', trackId: 'A1', type: 'audio', linkGroupId: 'lg1' }),
      ],
    });
    const faded = applySetAudioFade(proj, new Set(['v1']), { fadeInSec: 1.5, fadeOutSec: 2.0 });
    expect(faded.clips[1].audioFadeIn).toBe(1.5);
    expect(faded.clips[1].audioFadeOut).toBe(2.0);

    const enhanced = applyEnhanceSpeech(faded, new Set(['v1']), { preset: 'podcast' });
    expect(enhanced.targetLufs).toBe(-16);
    expect(enhanced.clips[0].speechEnhance).toBe('podcast');
    expect(enhanced.clips[1].speechEnhance).toBe('podcast');
  });

  it('add_media_to_timeline drops matched B-roll asset onto V2', () => {
    const proj = makeProject();
    const assets: MediaAsset[] = [
      {
        id: 'a2',
        name: 'Istanbul_Drone_Shot.mp4',
        type: 'video',
        url: 'blob:drone',
        duration: 12,
        width: 1920,
        height: 1080,
        sizeBytes: 1000,
        waveform: [],
      },
    ];
    const res = applyAddMediaToTimeline(proj, assets, {
      assetName: 'drone',
      startTime: 10,
      asBroll: true,
    });
    expect(res.addedAssetName).toBe('Istanbul_Drone_Shot.mp4');
    const broll = res.project.clips.find((c) => c.trackId === 'V2');
    expect(broll).toBeDefined();
    expect(broll?.startTime).toBe(10);
    expect(broll?.audioMuted).toBe(true);
  });

  it('apply_transition_all, split_by_interval, and reorder_clip manage multi-clip timelines', () => {
    const proj = makeProject({
      clips: [makeClip({ id: 'v1', startTime: 0, duration: 45 })],
    });
    const splitRes = applySplitByInterval(proj, [], { intervalSec: 15 });
    expect(splitRes.cutCount).toBe(2);
    expect(splitRes.project.clips.filter((c) => c.trackId === 'V1')).toHaveLength(3);

    const transRes = applyTransitionAll(splitRes.project, { transition: 'cross_dissolve', durationSec: 0.4 });
    expect(transRes.updatedCount).toBe(3);
    expect(transRes.project.clips[1].transitionIn).toBe('cross_dissolve');
    expect(transRes.project.clips[1].transitionDuration).toBe(0.4);

    const secondId = transRes.project.clips[1].id;
    const reordered = applyReorderClip(transRes.project, { fromIndex: 2, toIndex: 1 });
    expect(reordered.moved).toBe(true);
    const v1Sorted = reordered.project.clips
      .filter((c) => c.trackId === 'V1')
      .sort((a, b) => a.startTime - b.startTime);
    expect(v1Sorted[0].id).toBe(secondId);
    expect(v1Sorted[0].startTime).toBe(0);
  });

  it('generate_chapters and add_lower_third add chapter markers and broadcast overlay', () => {
    const proj = makeProject({
      captions: [
        { id: 'w1', text: 'Giriş', startTime: 0, endTime: 1, censored: false },
        { id: 'w2', text: 'konumuz', startTime: 1.1, endTime: 2, censored: false },
        { id: 'w3', text: 'kamera', startTime: 2.1, endTime: 3, censored: false },
        { id: 'w4', text: 'Şimdi', startTime: 25, endTime: 26, censored: false },
        { id: 'w5', text: 'renk', startTime: 26.1, endTime: 27, censored: false },
        { id: 'w6', text: 'ayarı', startTime: 27.1, endTime: 28, censored: false },
      ],
    });
    const chRes = applyGenerateChapters(proj, [], { maxChapters: 4, lang: 'tr' });
    expect(chRes.chapterCount).toBeGreaterThanOrEqual(2);
    expect(chRes.project.markers.every((m) => m.kind === 'chapter')).toBe(true);

    const withL3 = applyAddLowerThird(chRes.project, {
      name: 'Ahmet Yılmaz',
      role: 'Kurucu',
      timeSec: 3,
      durationSec: 5,
    });
    const l3 = withL3.clips.find((c) => c.type === 'text');
    expect(l3?.textConfig?.content).toBe('Ahmet Yılmaz');
    expect(l3?.textConfig?.subtext).toBe('Kurucu');
    expect(l3?.startTime).toBe(3);
    // Left alignment already puts it at the margin; an extra offset pushed it off screen.
    expect(l3?.textConfig?.align).toBe('left');
    expect(l3?.transform.x).toBe(0);
  });

  it('extractTopicFromShortVideoPrompt extracts Turkish & English topic short video queries', () => {
    const tr = extractTopicFromShortVideoPrompt('sagrada familla ile ilgili kısa video istiyorum');
    expect(tr?.topic).toBe('sagrada familla');

    const en = extractTopicFromShortVideoPrompt('make a 30s short video about Sagrada Familia');
    expect(en?.topic).toBe('Sagrada Familia');
    expect(en?.targetDurationSec).toBe(30);

    expect(extractTopicFromShortVideoPrompt('videoyu 59 saniye yap')).toBeNull();
  });

  it('applyCutByTranscript matches typos ("sagrada familla" -> "Sagrada Familia") and never cuts mid-word', () => {
    const proj = makeProject({
      captions: [
        { id: 'w1', text: 'Bugün', startTime: 0.2, endTime: 0.6, censored: false },
        { id: 'w2', text: 'Barselona', startTime: 0.65, endTime: 1.3, censored: false },
        { id: 'w3', text: 'turundayız.', startTime: 1.35, endTime: 2.0, censored: false },
        // Sentence 2 (target topic!)
        { id: 'w4', text: 'Şimdi', startTime: 2.8, endTime: 3.2, censored: false },
        { id: 'w5', text: 'Sagrada', startTime: 3.25, endTime: 3.85, censored: false },
        { id: 'w6', text: 'Familia', startTime: 3.9, endTime: 4.5, censored: false },
        { id: 'w7', text: 'bazilikasını', startTime: 4.55, endTime: 5.4, censored: false },
        { id: 'w8', text: 'geziyoruz.', startTime: 5.45, endTime: 6.1, censored: false },
        // Sentence 3 (unrelated, close after)
        { id: 'w9', text: 'Sonra', startTime: 6.3, endTime: 6.8, censored: false },
        { id: 'w10', text: 'sahile', startTime: 6.85, endTime: 7.4, censored: false },
        { id: 'w11', text: 'gideceğiz.', startTime: 7.45, endTime: 8.2, censored: false },
      ],
    });

    const res = applyCutByTranscript(proj, {
      query: 'sagrada familla',
      keep: true,
      paddingSec: 0.5, // intentionally large padding to verify clamping inside silence gap!
    });

    expect(res.matchCount).toBe(1);
    expect(res.matchedRanges).toHaveLength(1);
    // Must stay strictly after "turundayız." (2.0s) and strictly before "Sonra" (6.3s) — NEVER mid-word!
    expect(res.matchedRanges[0].start).toBeGreaterThan(2.0);
    expect(res.matchedRanges[0].start).toBeLessThanOrEqual(2.8);
    expect(res.matchedRanges[0].end).toBeGreaterThanOrEqual(6.1);
    expect(res.matchedRanges[0].end).toBeLessThan(6.3);
    expect(res.project.captions.map((w) => w.text)).toEqual([
      'Şimdi',
      'Sagrada',
      'Familia',
      'bazilikasını',
      'geziyoruz.',
    ]);
  });

  it('snapRangeToSentenceBoundaries snaps mid-word cut points to clean sentence boundaries', () => {
    const captions = [
      { id: 'w1', text: 'İlk', startTime: 0.5, endTime: 1.0, censored: false },
      { id: 'w2', text: 'cümle.', startTime: 1.05, endTime: 1.8, censored: false },
      { id: 'w3', text: 'İkinci', startTime: 2.5, endTime: 3.1, censored: false },
      { id: 'w4', text: 'cümle', startTime: 3.15, endTime: 3.8, censored: false },
      { id: 'w5', text: 'bitti.', startTime: 3.85, endTime: 4.5, censored: false },
      { id: 'w6', text: 'Üçüncü', startTime: 5.3, endTime: 5.9, censored: false },
      { id: 'w7', text: 'başladı.', startTime: 5.95, endTime: 6.6, censored: false },
    ];
    // Raw cut lands right inside "İkinci" (2.8s) and inside "Üçüncü" (5.6s)
    const snapped = snapRangeToSentenceBoundaries(2.8, 4.9, captions, 1.5);
    expect(snapped.start).toBeGreaterThan(1.8);
    expect(snapped.start).toBeLessThanOrEqual(2.5);
    expect(snapped.end).toBeGreaterThanOrEqual(4.5);
    expect(snapped.end).toBeLessThan(5.3);
  });

  it('generates chapter markers from scene detection analyses and visual scene cuts while preserving manual markers', () => {
    const proj = makeProject({
      clips: [
        makeClip({ id: 'v1', assetId: 'asset_a', trackId: 'V1', startTime: 0, duration: 20 }),
        makeClip({ id: 'v2', assetId: 'asset_b', trackId: 'V1', startTime: 20, duration: 25 }),
      ],
      markers: [
        { id: 'mk_manual', time: 5, label: 'Keep Me', color: '#E5A93C', kind: 'manual' },
        { id: 'mk_old_chap', time: 2, label: 'Old Chapter', color: '#38BDF8', kind: 'chapter' },
      ],
      directorSceneCuts: [
        { id: 'sc_1', timeSec: 12.5, label: 'Scene Cut 2', source: 'scene_detect', color: '#A78BFA' },
        { id: 'sc_2', timeSec: 31.0, label: 'Scene Cut 3', source: 'scene_detect', color: '#A78BFA' },
      ],
      captions: [
        { id: 'w1', text: 'Welcome', startTime: 0.2, endTime: 0.8, censored: false },
        { id: 'w2', text: 'everyone', startTime: 0.9, endTime: 1.5, censored: false },
        { id: 'w3', text: 'Now', startTime: 12.6, endTime: 13.0, censored: false },
        { id: 'w4', text: 'lighting', startTime: 13.1, endTime: 13.7, censored: false },
        { id: 'w5', text: 'setup', startTime: 13.8, endTime: 14.3, censored: false },
        { id: 'w6', text: 'Final', startTime: 31.1, endTime: 31.6, censored: false },
        { id: 'w7', text: 'results', startTime: 31.7, endTime: 32.3, censored: false },
      ],
    });

    const scenes = [
      {
        assetId: 'asset_a',
        assetName: 'clip_a.mp4',
        summary: 'Studio intro shot',
        mood: 'calm',
        energy: 'medium' as const,
        highlightTimeSec: 1.0,
        tags: ['intro'],
      },
      {
        assetId: 'asset_b',
        assetName: 'clip_b.mp4',
        summary: 'Outdoor drone reveal',
        mood: 'epic',
        energy: 'high' as const,
        highlightTimeSec: 4.0,
        tags: ['drone'],
      },
    ];

    const res = applyGenerateChapters(proj, scenes, { maxChapters: 6, lang: 'en', preferScenes: true });
    expect(res.source).toBe('scene_detection');
    expect(res.chapterCount).toBe(4);
    // Manual marker preserved, old chapter replaced
    expect(res.project.markers.some((m) => m.id === 'mk_manual')).toBe(true);
    expect(res.project.markers.some((m) => m.id === 'mk_old_chap')).toBe(false);

    const chapters = res.project.markers.filter((m) => m.kind === 'chapter');
    expect(chapters.map((c) => c.time)).toEqual([0, 12.5, 20, 31]);
    expect(chapters[0].label).toContain('Studio intro shot');
    expect(chapters[1].label).toContain('Now lighting setup');
    expect(chapters[2].label).toContain('Outdoor drone reveal');
  });

  it('applies cross_dissolve to all video clips on track V1 without touching overlays or audio', () => {
    const proj = makeProject({
      clips: [
        makeClip({ id: 'v1_a', trackId: 'V1', type: 'video', startTime: 0, duration: 10 }),
        makeClip({ id: 'v1_b', trackId: 'V1', type: 'video', startTime: 10, duration: 10 }),
        makeClip({ id: 'v1_img', trackId: 'V1', type: 'image', startTime: 20, duration: 5 }),
        makeClip({ id: 'v2_ov', trackId: 'V2', type: 'video', startTime: 2, duration: 4 }),
        makeClip({ id: 'a1_aud', trackId: 'A1', type: 'audio', startTime: 0, duration: 20 }),
      ],
    });

    const res = applyTransitionAll(proj, {
      transition: 'cross_dissolve',
      durationSec: 0.45,
      trackId: 'V1',
      videoOnly: true,
      includeOuterEdges: true,
    });

    expect(res.updatedCount).toBe(2);
    const v1a = res.project.clips.find((c) => c.id === 'v1_a')!;
    const v1b = res.project.clips.find((c) => c.id === 'v1_b')!;
    const v1img = res.project.clips.find((c) => c.id === 'v1_img')!;
    const v2ov = res.project.clips.find((c) => c.id === 'v2_ov')!;
    const a1aud = res.project.clips.find((c) => c.id === 'a1_aud')!;

    expect(v1a.transitionIn).toBe('cross_dissolve');
    expect(v1a.transitionOut).toBe('cross_dissolve');
    expect(v1b.transitionIn).toBe('cross_dissolve');
    expect(v1b.transitionOut).toBe('cross_dissolve');
    expect(v1a.transitionDuration).toBe(0.45);
    expect(v1img.transitionIn).toBe('none');
    expect(v2ov.transitionIn).toBe('none');
    expect(a1aud.transitionIn).toBe('none');
  });
});
