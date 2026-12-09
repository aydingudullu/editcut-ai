import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CaptionWord, ProjectState, TimelineClip } from '../../types/studio';
import { DEFAULT_COLOR_GRADE, DEFAULT_TRANSFORM } from '../../types/studio';
import { createEmptyProject } from '../projectFactory';
import {
  AgentContext,
  buildTranscriptLines,
  diffTimeline,
  normalizeTr,
  toolFindMoments,
  toolGetTranscript,
  toolSearchTranscript,
  validateActions,
} from '../chatAgentTools';
import {
  runAgentStep,
  sanitizeAgentMessages,
  toClaudeMessages,
  toGeminiContents,
  toOpenAiMessages,
  type AgentMessage,
} from '../../../server/chatAgent';

let seq = 0;
const w = (text: string, start: number, end: number, speakerId?: string): CaptionWord => ({
  id: `w${seq++}`,
  text,
  startTime: start,
  endTime: end,
  censored: false,
  speakerId,
});

function clip(id: string, start: number, duration: number): TimelineClip {
  return {
    id,
    assetId: 'a1',
    trackId: 'V1',
    name: id,
    type: 'video',
    startTime: start,
    duration,
    sourceOffset: 0,
    sourceDuration: 60,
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
  } as TimelineClip;
}

function ctxWith(project: Partial<ProjectState>): AgentContext {
  return {
    project: { ...createEmptyProject('tr'), ...project },
    assets: [],
    scenes: [],
    selectedClipId: null,
    playhead: 0,
  };
}

const captions = [
  w('Merhaba', 0.5, 0.9),
  w('arkadaşlar.', 1.0, 1.6),
  w('Bugün', 4.0, 4.3),
  w('fiyatları', 4.4, 5.0),
  w('konuşacağız.', 5.1, 5.8),
  w('Kitabı', 9.0, 9.4, 'sp2'),
  w('aldım', 9.5, 9.9, 'sp2'),
];

describe('chat agent read tools', () => {
  it('normalizes Turkish text', () => {
    expect(normalizeTr('FİYATI, Işık!')).toBe('fiyati isik');
  });

  it('groups words into timed lines and pages the transcript', () => {
    const lines = buildTranscriptLines({ ...createEmptyProject('tr'), captions });
    expect(lines.map((l) => l.text)).toEqual(['Merhaba arkadaşlar.', 'Bugün fiyatları konuşacağız.', 'Kitabı aldım']);
    const page = toolGetTranscript(ctxWith({ captions }), { startSec: 3, endSec: 6 }) as { lines: string };
    expect(page.lines).toBe('[4.0-5.8] Bugün fiyatları konuşacağız.');
  });

  it('asks for transcription when there is no transcript', () => {
    expect(toolSearchTranscript(ctxWith({}), { query: 'x' })).toHaveProperty('error');
  });

  it('finds word stems and softened consonants', () => {
    const r = toolSearchTranscript(ctxWith({ captions }), { query: 'fiyat' }) as { matches: Array<{ start: number }> };
    expect(r.matches.map((m) => m.start)).toEqual([4]);
    const k = toolSearchTranscript(ctxWith({ captions }), { query: 'kitap' }) as { matchCount: number };
    expect(k.matchCount).toBe(1);
  });

  it('finds silences and speech ranges', () => {
    const s = toolFindMoments(ctxWith({ captions }), { kind: 'silence', minDurationSec: 1 }) as {
      ranges: Array<{ start: number; end: number }>;
    };
    expect(s.ranges).toEqual([
      { start: 1.6, end: 4, duration: 2.4 },
      { start: 5.8, end: 9, duration: 3.2 },
    ]);
    const sp = toolFindMoments(ctxWith({ captions }), { kind: 'speech', minDurationSec: 1 }) as { count: number };
    expect(sp.count).toBe(3);
  });

  it('rejects unknown clip ids and bad split times', () => {
    const project = { ...createEmptyProject('tr'), clips: [clip('c1', 0, 10)] };
    const { valid, errors } = validateActions(
      [
        { type: 'set_lut', clipId: 'nope', lut: 'noir' },
        { type: 'split_clip', clipId: 'c1', timeSec: 20 },
        { type: 'split_clip', clipId: 'c1', timeSec: 5 },
        { type: 'seek' },
      ],
      project
    );
    expect(valid).toHaveLength(1);
    expect(errors).toHaveLength(3);
    expect(errors[0]).toContain('c1');
  });

  it('reports added, removed and changed clips', () => {
    const before = { ...createEmptyProject('tr'), clips: [clip('c1', 0, 10), clip('c2', 10, 5)] };
    const after = { ...before, clips: [{ ...clip('c1', 0, 6) }, clip('c3', 6, 4)] };
    const d = diffTimeline(before, after);
    expect(d.added.map((c) => c.id)).toEqual(['c3']);
    expect(d.removed.map((c) => c.id)).toEqual(['c2']);
    expect(d.changed.map((c) => c.id)).toEqual(['c1']);
    expect(d.nothingChanged).toBe(false);
  });
});

const convo: AgentMessage[] = [
  { role: 'user', content: 'Fiyat geçen yeri kes' },
  { role: 'assistant', content: 'Arıyorum.', toolCalls: [{ id: 't1', name: 'search_transcript', args: { query: 'fiyat' } }] },
  { role: 'tool', toolCallId: 't1', name: 'search_transcript', content: '{"matchCount":1}' },
];

describe('chat agent provider messages', () => {
  it('drops orphan tool results and leading assistant turns', () => {
    const m = sanitizeAgentMessages([
      { role: 'assistant', content: 'hi' },
      ...convo,
      { role: 'tool', toolCallId: 'zzz', name: 'get_timeline', content: '{}' },
    ]);
    expect(m.map((x) => x.role)).toEqual(['user', 'assistant', 'tool']);
  });

  it('builds Claude tool_use / tool_result blocks', () => {
    const m = toClaudeMessages(convo);
    expect(m.map((x) => x.role)).toEqual(['user', 'assistant', 'user']);
    expect(m[1].content).toEqual([
      { type: 'text', text: 'Arıyorum.' },
      { type: 'tool_use', id: 't1', name: 'search_transcript', input: { query: 'fiyat' } },
    ]);
    expect(m[2].content).toEqual([{ type: 'tool_result', tool_use_id: 't1', content: '{"matchCount":1}' }]);
  });

  it('builds OpenAI tool_calls and tool messages', () => {
    const m = toOpenAiMessages('sys', convo);
    expect(m[2]).toMatchObject({ role: 'assistant', tool_calls: [{ id: 't1', function: { name: 'search_transcript' } }] });
    expect(m[3]).toEqual({ role: 'tool', tool_call_id: 't1', content: '{"matchCount":1}' });
  });

  it('builds Gemini functionCall / functionResponse and replays raw parts', () => {
    const raw = { gemini: { parts: [{ functionCall: { id: 't1', name: 'search_transcript', args: {} }, thoughtSignature: 'sig' }] } };
    const c = toGeminiContents([convo[0], { ...(convo[1] as AgentMessage & { role: 'assistant' }), providerRaw: raw }, convo[2]]);
    expect(c.map((x) => x.role)).toEqual(['user', 'model', 'user']);
    expect(c[1].parts[0]).toHaveProperty('thoughtSignature', 'sig');
    expect(c[2].parts[0]).toEqual({ functionResponse: { id: 't1', name: 'search_transcript', response: { matchCount: 1 } } });
  });
});

describe('runAgentStep', () => {
  afterEach(() => vi.unstubAllGlobals());
  const deps = {
    allowedActionTypes: new Set(['split_clip', 'transcribe_media', 'translate_captions']),
    hasRealKey: (v?: string) => Boolean(v && v.length > 4),
    getGeminiClient: () => {
      throw new Error('not used');
    },
    runMultiProviderJson: async () => {
      throw new Error('not used');
    },
  };

  it('returns Claude tool calls and filters unknown actions', async () => {
    process.env.ANTHROPIC_API_KEY = 'sk-test-key';
    let body: { tools: Array<{ name: string }>; messages: unknown[] } | null = null;
    vi.stubGlobal('fetch', async (_url: string, init: { body: string }) => {
      body = JSON.parse(init.body);
      return {
        ok: true,
        json: async () => ({
          content: [
            { type: 'text', text: 'Kesiyorum.' },
            { type: 'tool_use', id: 'tu1', name: 'edit_timeline', input: { actions: [{ type: 'split_clip', timeSec: 4 }, { type: 'rm_rf' }] } },
            { type: 'tool_use', id: 'tu2', name: 'not_a_tool', input: {} },
          ],
        }),
      };
    });
    const r = await runAgentStep(deps, { provider: 'claude', language: 'tr', messages: convo });
    expect(body!.tools.map((t) => t.name)).toContain('search_transcript');
    expect(r.final).toBe(false);
    expect(r.toolCalls).toEqual([{ id: 'tu1', name: 'edit_timeline', args: { actions: [{ type: 'split_clip', timeSec: 4 }] } }]);
  });

  it('applies the intent guard when the model only talks on the first step', async () => {
    process.env.OPENAI_API_KEY = 'sk-test-key';
    vi.stubGlobal('fetch', async () => ({
      ok: true,
      json: async () => ({ choices: [{ message: { content: 'Lütfen transkripti paylaşın.' } }] }),
    }));
    const r = await runAgentStep(deps, {
      provider: 'openai',
      language: 'tr',
      messages: [{ role: 'user', content: 'Türkçe altyazı oluştur' }],
      timelineBrief: { captionsCount: 0 },
    });
    expect(r.final).toBe(true);
    expect((r.toolCalls[0].args.actions as Array<{ type: string }>)[0].type).toBe('transcribe_media');
  });
});

describe('find_moments speaker and face', () => {
  const speakers = [
    { id: 'spk_1', name: 'Konuşmacı 1', color: '#fff', faceId: 'face_1', faceMatchConfidence: 0.8 },
    { id: 'spk_2', name: 'Konuşmacı 2', color: '#000' },
  ];
  const faceIndex = {
    people: [
      { id: 'face_1', label: 'Kişi 1', position: 'left' as const, screenTimeSec: 6, speakerId: 'spk_1' },
      { id: 'face_2', label: 'Kişi 2', position: 'right' as const, screenTimeSec: 3 },
    ],
    samples: [0, 0.5, 1, 1.5, 2, 6, 6.5, 7].map((t) => ({
      t,
      faces: [
        { p: 'face_1', x: 0.1, y: 0.2, w: 0.2, h: 0.3, mouth: t < 3 ? 0.6 : 0.1 },
        ...(t > 5 ? [{ p: 'face_2', x: 0.7, y: 0.2, w: 0.2, h: 0.3, mouth: 0.5 }] : []),
      ],
    })),
    stepSec: 0.5,
    scannedAt: 0,
    identityMethod: 'appearance+geometry' as const,
  };
  const caps = [
    w('Selam', 0, 0.5, 'spk_1'),
    w('nasılsın', 0.6, 1.2, 'spk_1'),
    w('İyiyim', 2, 2.5, 'spk_2'),
    w('teşekkürler', 5, 5.6, 'spk_1'),
  ];
  const ctx = () => ctxWith({ captions: caps, speakers, faceIndex });

  it('finds a speaker by name and by the face place', () => {
    const r = toolFindMoments(ctx(), { kind: 'speaker', speaker: 'konusmaci 1' }) as any;
    expect(r.speakerId).toBe('spk_1');
    expect(r.ranges.map((x: any) => [x.start, x.end])).toEqual([[0, 1.2], [5, 5.6]]);
    expect(r.face).toContain('left');
    const byPlace = toolFindMoments(ctx(), { kind: 'speaker', speaker: 'soldaki' }) as any;
    expect(byPlace.speakerId).toBe('spk_1');
  });

  it('finds when a person is on screen, and when they talk', () => {
    const all = toolFindMoments(ctx(), { kind: 'face', person: 'sağdaki' }) as any;
    expect(all.count).toBe(1);
    expect(all.ranges[0].start).toBeCloseTo(5.75);
    const talking = toolFindMoments(ctx(), { kind: 'face', person: 'Kişi 1', speakingOnly: true }) as any;
    expect(talking.ranges).toEqual([{ start: 0, end: 2.25, duration: 2.25 }]);
  });

  it('explains what is missing', () => {
    const none = toolFindMoments(ctxWith({ captions: caps }), { kind: 'face' }) as any;
    expect(none.note).toMatch(/face scan/);
    const noSpk = toolFindMoments(ctxWith({ captions: caps }), { kind: 'speaker', speaker: 'x' }) as any;
    expect(noSpk.note).toMatch(/detect_speakers/);
  });
});
