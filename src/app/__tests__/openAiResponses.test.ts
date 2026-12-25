import { afterEach, describe, expect, it, vi } from 'vitest';
import { runAgentStep, type AgentMessage } from '../../../server/chatAgent';
import { ALLOWED_MCP_ACTION_TYPES } from '../../../server/actionCatalog';
import { callOpenAi } from '../../../server/openAiResponses';
import { normalizeLoadedProject } from '../projectFactory';

const reasoning = { type: 'reasoning', id: 'rs_1', summary: [], encrypted_content: 'enc' };
const note = {
  type: 'message', id: 'msg_1', role: 'assistant', status: 'completed', phase: 'commentary',
  content: [{ type: 'output_text', text: 'Bakıyorum.', annotations: [] }],
};
const call = { type: 'function_call', id: 'fc_1', call_id: 'call_1', name: 'get_timeline', arguments: '{}', status: 'completed' };

function answer(body: unknown, ok = true, status = 200) {
  vi.stubEnv('OPENAI_API_KEY', 'test-key');
  vi.stubEnv('OPENAI_MODEL', '');
  const f = vi.fn(async (_url: string, _init: { body: string }) => ({ ok, status, json: async () => body }));
  vi.stubGlobal('fetch', f);
  return f;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('OpenAI agent loop', () => {
  const deps = {
    allowedActionTypes: ALLOWED_MCP_ACTION_TYPES,
    hasRealKey: (k?: string) => Boolean(k),
  } as unknown as Parameters<typeof runAgentStep>[0];
  const step = (messages: AgentMessage[]) =>
    runAgentStep(deps, { provider: 'openai', language: 'tr', messages, timelineBrief: { clipCount: 1 } });

  it('replays the whole earlier answer, reasoning included, before the tool result', async () => {
    const f = answer({ status: 'completed', output: [reasoning, note, call] });
    const messages: AgentMessage[] = [{ role: 'user', content: 'klipleri listele' }];
    const first = await step(messages);
    expect(first).toMatchObject({ reply: 'Bakıyorum.', modelUsed: 'gpt-6.2-sol', toolCalls: [{ id: 'call_1', name: 'get_timeline' }] });
    await step([
      ...messages,
      { role: 'assistant', content: first.reply, toolCalls: first.toolCalls, providerRaw: first.providerRaw },
      { role: 'tool', toolCallId: 'call_1', name: 'get_timeline', content: '{"clips":[]}' },
    ]);
    expect(f.mock.calls[0][0]).toBe('https://api.openai.com/v1/responses');
    const [a, b] = f.mock.calls.map((c) => JSON.parse(c[1].body));
    expect(a.store).toBe(false);
    expect(a.tools.every((t: { type: string; strict: boolean }) => t.type === 'function' && t.strict === false)).toBe(true);
    expect(b.tools).toEqual(a.tools);
    expect(b.input).toEqual([
      ...a.input,
      reasoning, note, call,
      { type: 'function_call_output', call_id: 'call_1', output: '{"clips":[]}' },
    ]);
  });

  it.each([
    ['a cut-off answer', { status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' }, output: [call] }, /cut off/],
    ['a refusal', { status: 'completed', output: [{ type: 'message', content: [{ type: 'refusal', refusal: 'no' }] }] }, /declined/],
    ['a failed response', { status: 'failed', error: { message: 'server had an error' }, output: [] }, /server had an error/],
  ])('runs nothing from %s', async (_name, body, message) => {
    answer(body);
    await expect(step([{ role: 'user', content: 'klipleri listele' }])).rejects.toThrow(message);
  });
});

describe('callOpenAi', () => {
  it('asks for JSON and reads only the final answer', async () => {
    const f = answer({
      status: 'completed',
      output: [reasoning, note, { ...note, id: 'msg_2', phase: 'final_answer', content: [{ type: 'output_text', text: '{"a":1}' }] }],
    });
    const r = await callOpenAi('k', { system: 'Return JSON', input: [{ role: 'user', content: 'x' }], json: true });
    expect(r.text).toBe('{"a":1}');
    const body = JSON.parse(f.mock.calls[0][1].body);
    expect(body.text).toEqual({ format: { type: 'json_object' } });
    expect(body.input[0]).toEqual({ role: 'developer', content: 'Return JSON' });
    expect(body).not.toHaveProperty('tools');
  });
});

it('returns speakers saved with a closed OpenAI voice to the automatic voice', () => {
  const load = (speaker: Record<string, unknown>) =>
    normalizeLoadedProject({ speakers: [{ id: 's', name: 'A', color: '#fff', ...speaker }] } as never, 'tr').speakers![0];
  const closed = load({ dubProvider: 'openai', dubVoiceId: 'coral', dubVoiceName: 'Coral', dubEmotion: 'serious' });
  expect([closed.dubProvider, closed.dubVoiceId, closed.dubVoiceName, closed.dubEmotion]).toEqual([undefined, undefined, undefined, 'serious']);
  expect(load({ dubProvider: 'edge', dubVoiceId: 'tr-TR-EmelNeural' }).dubVoiceId).toBe('tr-TR-EmelNeural');
});
