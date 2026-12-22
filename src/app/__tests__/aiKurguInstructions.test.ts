import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MagicAction } from '../../types/studio';
import { ALLOWED_MCP_ACTION_TYPES, MAGIC_ACTION_CATALOG, chatActionTypes } from '../../../server/actionCatalog';
import {
  attachTimelineOverview,
  buildAgentSystemPrompt,
  runAgentStep,
  toClaudeMessages,
  type AgentMessage,
} from '../../../server/chatAgent';
import { applyIntentGuard } from '../../../server/chatEdit';
import { buildMatchAnalystPrompt, buildStoryAnalystPrompt } from '../../engine/analysisPrompts';
import {
  asksForNewTranscript,
  detectThemeTemplate,
  isMatchHighlightRequest,
  parseAssemblyOptions,
} from '../../engine/editIntent';
import { parseLocalMagicPrompt } from '../../engine/harfiyenEngine';
import { ASYNC_ACTION_TYPES, splitActionBatches } from '../actionBatches';

const act = (type: string) => ({ type }) as unknown as MagicAction;
const local = (text: string) => parseLocalMagicPrompt(text, 'tr', 3).actions;
const types = (text: string) => local(text).map((a) => a.type);

describe('edit intent', () => {
  it.each(['Maç özeti hazırla', 'golleri 90 saniyede özetle', 'Create a match highlight video with all goals'])(
    'recognises a match cut: %s',
    (t) => expect(isMatchHighlightRequest(t)).toBe(true)
  );

  // Each of these used to rebuild the whole timeline as a match summary.
  it.each(['macera filmi özeti yap', 'Bana golge efekti yap', 'maç videosunun altyazısını oluştur', 'bu maçı kaça kaç bitti özetle'])(
    'is not a match cut: %s',
    (t) => expect(isMatchHighlightRequest(t)).toBe(false)
  );

  it('keeps a stated duration and leaves out what was not said', () => {
    expect(parseAssemblyOptions('2 dakikalık maç özeti').targetDurationSec).toBe(120);
    expect(parseAssemblyOptions('Create a 45-second trailer').targetDurationSec).toBe(45);
    expect(parseAssemblyOptions('maç özeti')).toEqual({});
  });

  it('tells a teaser from a trailer, and a new transcript from a restyle', () => {
    expect(detectThemeTemplate('gizemli teaser fragmanı hazırla')).toBe('teaser');
    expect(detectThemeTemplate('film fragmanı hazırla')).toBe('trailer');
    expect(asksForNewTranscript('dolgu kelimeleri temizle')).toBe(false);
  });
});

describe('local parser', () => {
  it.each([
    ['Müziğin ritmine göre kes ve kliplere yumuşak çapraz geçiş (crossfade) ekle', ['cut_to_beat', 'apply_transition_all']],
    ['Transkriptteki ııı, eee gibi dolgu kelimelerini temizle ve boşlukları kapat', ['remove_filler_words']],
    ['Transkript ve sahnelere göre otomatik YouTube bölüm (chapter) işaretçileri oluştur', ['generate_chapters']],
    ['Film fragmanı hazırla: atmosferik açılış ve final başlık kartıyla 45 saniyelik', ['assemble_auto_edit']],
    ['Bana golge efekti yap', []],
  ])('%s', (text, expected) => expect(types(text)).toEqual(expected));

  it('uses the look, range and card text the user named', () => {
    expect(local('Teal Orange sinematik LUT uygula')).toEqual([{ type: 'set_lut', lut: 'teal_orange' }]);
    expect(local('5. ile 11. saniye arası %118 punch-in ekle')).toEqual([
      { type: 'add_zoom_punch', zoomStyle: 'punch_in', startTime: 5, endTime: 11, targetScale: 1.18 },
    ]);
    expect(local('5 saniyelik "Ada — Kurucu" alt bandı (lower third) ekle')[0]).toMatchObject({
      type: 'add_lower_third',
      name: 'Ada',
      role: 'Kurucu',
      durationSec: 5,
    });
  });
});

describe('action order and catalog', () => {
  it('keeps the listed order and groups only neighbouring synchronous actions', () => {
    const list = ['set_lut', 'set_color', 'transcribe_media', 'cut_by_transcript', 'apply_qa_fixes'].map(act);
    expect(splitActionBatches(list).map((b) => b.map((a) => a.type))).toEqual([
      ['set_lut', 'set_color'],
      ['transcribe_media'],
      ['cut_by_transcript'],
      ['apply_qa_fixes'],
    ]);
  });

  it('describes every action the chat may use, and only allows known tool actions', () => {
    const missing = [...chatActionTypes(ALLOWED_MCP_ACTION_TYPES)].filter((t) => !MAGIC_ACTION_CATALOG.includes(t));
    expect(missing).toEqual([]);
    expect([...ASYNC_ACTION_TYPES].filter((t) => !ALLOWED_MCP_ACTION_TYPES.has(t))).toEqual([]);
  });
});

describe('analysis prompts', () => {
  it('has its own guide for each template', () => {
    const ids = ['trailer', 'teaser', 'movie_summary', 'video_summary', 'documentary', 'promo'] as const;
    const prompts = ids.map((id) => buildStoryAnalystPrompt(id, 'tr'));
    expect(new Set(prompts).size).toBe(ids.length);
    expect(buildMatchAnalystPrompt('tr', true)).not.toBe('');
  });
});

describe('intent guard', () => {
  const allowed = ALLOWED_MCP_ACTION_TYPES;
  const brief = { clipCount: 1, mediaCount: 1, captionsCount: 50 };
  const guard = (text: string) => {
    const out = { reply: '', actions: [] as Array<Record<string, unknown>> };
    applyIntentGuard({ allowedActionTypes: allowed }, out, text, brief, 'tr');
    return out.actions;
  };
  it('keeps the requested length and does not edit on a question', () => {
    expect(guard('golleri 90 saniyede özetle')[0]).toMatchObject({ type: 'assemble_match_highlights', targetDurationSec: 90 });
    expect(guard('bu maçı kaça kaç bitti özetle')).toEqual([]);
  });
});

describe('Claude agent loop', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });
  const thinking = { type: 'thinking', thinking: '', signature: 'sig' };
  const use = { type: 'tool_use', id: 'toolu_1', name: 'get_timeline', input: {} };
  const deps = {
    allowedActionTypes: ALLOWED_MCP_ACTION_TYPES,
    hasRealKey: (k?: string) => Boolean(k),
  } as unknown as Parameters<typeof runAgentStep>[0];
  const step = (messages: AgentMessage[], timelineBrief: unknown) =>
    runAgentStep(deps, { provider: 'claude', language: 'tr', messages, timelineBrief } as Parameters<typeof runAgentStep>[1]);
  const answer = (body: unknown) => {
    vi.stubEnv('ANTHROPIC_API_KEY', 'test-key');
    const f = vi.fn(async (_url: string, _init: { body: string }) => ({ ok: true, status: 200, json: async () => body }));
    vi.stubGlobal('fetch', f);
    return f;
  };

  it('puts the live timeline in the last user message, not in the system prompt', () => {
    const msgs: AgentMessage[] = [
      { role: 'user', content: 'eski' },
      { role: 'assistant', content: 'tamam' },
      { role: 'user', content: 'kes' },
    ];
    const out = attachTimelineOverview(msgs, { clipCount: 7 });
    expect(out[0].content).toBe('eski');
    expect(out[2].content).toContain('"clipCount":7');
    expect(msgs[2].content).toBe('kes');
    expect(buildAgentSystemPrompt('tr')).toBe(buildAgentSystemPrompt('tr'));
  });

  it('replays thinking unchanged, unless the tool calls no longer match', () => {
    const turn = (id: string): AgentMessage[] => [
      { role: 'user', content: 'x' },
      { role: 'assistant', content: '', toolCalls: [{ id, name: 'get_timeline', args: {} }], providerRaw: { claude: { content: [thinking, use] } } },
      { role: 'tool', toolCallId: id, name: 'get_timeline', content: '{}' },
    ];
    expect(toClaudeMessages(turn('toolu_1'))[1].content).toEqual([thinking, use]);
    expect(JSON.stringify(toClaudeMessages(turn('toolu_2'))[1])).not.toContain('thinking');
  });

  it('sends the earlier messages of a turn byte for byte on the next step', async () => {
    const f = answer({ stop_reason: 'tool_use', content: [thinking, use] });
    const messages: AgentMessage[] = [{ role: 'user', content: 'klipleri listele' }];
    const first = await step(messages, { clipCount: 1 });
    await step(
      [
        ...messages,
        { role: 'assistant', content: first.reply, toolCalls: first.toolCalls, providerRaw: first.providerRaw },
        { role: 'tool', toolCallId: 'toolu_1', name: 'get_timeline', content: '{}' },
      ],
      { clipCount: 1 }
    );
    const [a, b] = f.mock.calls.map((c) => JSON.parse(c[1].body));
    expect(b.system).toEqual(a.system);
    expect(b.tools).toEqual(a.tools);
    expect(b.messages[0]).toEqual(a.messages[0]);
    expect(b.messages[1].content).toEqual([thinking, use]);
  });

  it.each([
    ['max_tokens', /cut off/],
    ['refusal', /declined/],
  ])('runs nothing from an answer that ended with %s', async (stop_reason, message) => {
    answer({ stop_reason, content: [{ type: 'tool_use', id: 't', name: 'edit_timeline', input: { actions: [{ type: 'delete_clip' }] } }] });
    await expect(step([{ role: 'user', content: 'klipleri listele' }], {})).rejects.toThrow(message);
  });
});
