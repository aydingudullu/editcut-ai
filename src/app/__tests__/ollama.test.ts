import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_OLLAMA_MODEL,
  isVisionOllamaModel,
  parseOllamaTags,
  pickContextSize,
  requestOllamaChat,
  sameOllamaModel,
} from '../../engine/ollamaProtocol';
import { repairEditArgs, runAgentStep, toOllamaMessages, type AgentMessage, type ChatAgentDeps } from '../../../server/chatAgent';

const baseUrl = 'http://ollama.test';

/** A stand-in for Ollama. Returns the bodies sent to /api/chat. */
function stubOllama(opts: { capabilities?: string[]; loaded?: number; chat: unknown; status?: number }) {
  const sent: Array<Record<string, any>> = [];
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    if (url.endsWith('/api/show')) return json({ capabilities: opts.capabilities ?? [] });
    if (url.endsWith('/api/ps')) {
      return json({ models: opts.loaded ? [{ name: currentModel, context_length: opts.loaded }] : [] });
    }
    sent.push(JSON.parse(String(init?.body)));
    return json(opts.chat, opts.status);
  });
  return sent;
}
// Capabilities are remembered per model, so every test uses its own name.
let seq = 0;
let currentModel = '';
const newModel = () => (currentModel = `model-${seq++}:latest`);
const user = (content: string, images?: string[]) => [{ role: 'user' as const, content, images }];

afterEach(() => vi.unstubAllGlobals());

describe('Ollama models', () => {
  it('believes the capabilities Ollama reports over the model name', () => {
    expect(isVisionOllamaModel('my-tuned-model', '', ['completion', 'vision'])).toBe(true);
    expect(isVisionOllamaModel('gemma3:1b', 'gemma3', ['completion'])).toBe(false);
  });

  it('guesses from the name when an older Ollama reports nothing', () => {
    for (const name of ['qwen3-vl:4b', 'qwen3.5:4b', 'gemma4:e2b', 'gemma3:12b', 'ministral-3:3b', DEFAULT_OLLAMA_MODEL]) {
      expect(isVisionOllamaModel(name), name).toBe(true);
    }
    for (const name of ['gemma3:1b', 'gemma3n:e4b', 'qwen3:8b', 'llama3.1:8b']) {
      expect(isVisionOllamaModel(name), name).toBe(false);
    }
  });

  it('reads installed models and treats a missing tag as latest', () => {
    const [m] = parseOllamaTags({ models: [{ name: 'custom:latest', size: 2 * 1024 ** 3, capabilities: ['vision'] }] });
    expect(m).toMatchObject({ name: 'custom:latest', sizeLabel: '2.0 GB', supportsVision: true, installed: true });
    expect(sameOllamaModel('gemma4', 'gemma4:latest')).toBe(true);
    expect(sameOllamaModel('gemma4:e2b', 'gemma4:latest')).toBe(false);
  });
});

describe('Ollama requests', () => {
  it('keeps the loaded context size when it is large enough, so the model is not reloaded', async () => {
    expect(pickContextSize(5000)).toBe(8192);
    expect(pickContextSize(9000)).toBe(16384);
    expect(pickContextSize(9000, 8192)).toBe(16384);
    const sent = stubOllama({ loaded: 16384, chat: { message: { content: '{}' } } });
    await requestOllamaChat({ baseUrl, model: newModel(), messages: user('hi'), format: 'json' });
    expect(sent[0].options.num_ctx).toBe(16384);
  });

  it('turns thinking off only for models that think', async () => {
    let sent = stubOllama({ capabilities: ['completion', 'thinking'], chat: { message: { content: '{}' } } });
    await requestOllamaChat({ baseUrl, model: newModel(), messages: user('hi') });
    expect(sent[0].think).toBe(false);
    sent = stubOllama({ capabilities: ['completion'], chat: { message: { content: '{}' } } });
    await requestOllamaChat({ baseUrl, model: newModel(), messages: user('hi') });
    expect(sent[0]).not.toHaveProperty('think');
  });

  it('says why an answer is empty instead of returning nothing', async () => {
    stubOllama({ chat: { done_reason: 'length', message: { content: '', thinking: 'hmm' } } });
    await expect(requestOllamaChat({ baseUrl, model: newModel(), messages: user('hi') })).rejects.toThrow(/yanıt sınırını/);
  });

  it('suggests another model when this one cannot be loaded', async () => {
    stubOllama({ status: 500, chat: { error: "error loading model: unknown model architecture: 'mllama'" } });
    await expect(requestOllamaChat({ baseUrl, model: newModel(), messages: user('hi') })).rejects.toThrow(DEFAULT_OLLAMA_MODEL);
  });

  it('refuses image work on a text-only model, and drops the images when they are optional', async () => {
    const sent = stubOllama({ capabilities: ['completion'], chat: { message: { content: '{}' } } });
    const model = newModel();
    await expect(
      requestOllamaChat({ baseUrl, model, messages: user('read', ['aaaa']), imagesRequired: true })
    ).rejects.toThrow(/görsel okuyamıyor/);
    expect(sent).toHaveLength(0);
    await requestOllamaChat({ baseUrl, model, messages: user('plan', ['aaaa']) });
    expect(sent[0].messages[0]).not.toHaveProperty('images');
  });
});

describe('Ollama in the chat agent', () => {
  const brief = { mediaCount: 1, clipCount: 2, clips: ['c1 video V1 0-5 "A"', 'c2 video V1 5-10 "B"'] };
  const deps = (over: Partial<ChatAgentDeps>): ChatAgentDeps => ({
    allowedActionTypes: new Set(['delete_clip', 'set_lut']),
    hasRealKey: () => false,
    getGeminiClient: () => {
      throw new Error('not used');
    },
    runMultiProviderJson: async () => {
      throw new Error('not used');
    },
    callOllama: async () => {
      throw new Error('not used');
    },
    ollamaCanCallTools: async () => true,
    ...over,
  });
  const step = (d: ChatAgentDeps, messages: AgentMessage[]) =>
    runAgentStep(d, { provider: 'ollama', language: 'tr', messages, timelineBrief: brief });

  it('lets a model that calls tools continue after seeing the result', async () => {
    const callOllama = vi.fn(async () => ({
      content: '',
      thinking: '',
      toolCalls: [{ name: 'edit_timeline', args: { actions: '[{"type":"delete_clip","clipId":"c2"}]' } }],
      modelUsed: 'm',
    }));
    const out = await step(deps({ callOllama }), [{ role: 'user', content: 'ikinci klibi sil' }]);
    expect(out.final).toBe(false);
    expect(out.toolCalls[0].args).toEqual({ actions: [{ type: 'delete_clip', clipId: 'c2' }] });
    const sent = (callOllama.mock.calls[0] as unknown as [{ messages: Array<{ content: string }>; tools: unknown[] }])[0];
    expect(sent.messages.at(-1)?.content).toContain('2. c2 video V1');
    expect(sent.tools.length).toBeGreaterThan(1);
  });

  it('accepts an action called as if it were a tool', async () => {
    const callOllama = async () => ({
      content: '',
      thinking: '',
      toolCalls: [{ name: 'set_lut', args: { clipId: 'c1', lut: 'noir' } }],
      modelUsed: 'm',
    });
    const out = await step(deps({ callOllama }), [{ role: 'user', content: 'ilk klibi siyah beyaz yap' }]);
    expect(out.toolCalls[0]).toMatchObject({
      name: 'edit_timeline',
      args: { actions: [{ type: 'set_lut', clipId: 'c1', lut: 'noir' }] },
    });
  });

  it('offers the action as a tool when Ollama rejects the call to it', async () => {
    const offered: string[][] = [];
    const callOllama: ChatAgentDeps['callOllama'] = async ({ tools }) => {
      offered.push((tools as Array<{ function: { name: string } }>).map((t) => t.function.name));
      if (offered.length === 1) throw new Error("Ollama yanıt vermedi (HTTP 500): tool 'delete_clip' not found");
      return { content: '', thinking: '', toolCalls: [{ name: 'delete_clip', args: { clipId: 'c2' } }], modelUsed: 'm' };
    };
    const out = await step(deps({ callOllama }), [{ role: 'user', content: 'ikinci klibi sil' }]);
    expect(offered[0]).not.toContain('delete_clip');
    expect(offered[1]).toContain('delete_clip');
    expect(out.toolCalls[0].args).toEqual({ actions: [{ type: 'delete_clip', clipId: 'c2' }] });
  });

  it('plans once for a model without tools and keeps an unknown clip id, so the app can reject it', async () => {
    const out = await step(
      deps({
        ollamaCanCallTools: async () => false,
        runMultiProviderJson: async () => ({
          providerUsed: 'ollama',
          modelUsed: 'm',
          json: { reply: 'Sildim.', actions: [{ type: 'delete_clip', clipId: 'made_up' }] },
        }),
      }),
      [{ role: 'user', content: 'bunu sil' }]
    );
    expect(out.final).toBe(true);
    expect(out.toolCalls[0].args).toEqual({ actions: [{ type: 'delete_clip', clipId: 'made_up' }] });
  });

  it('shortens earlier turns but only appends within the current one', () => {
    const history: AgentMessage[] = Array.from({ length: 10 }, (_, i) => ({
      role: i % 2 ? ('assistant' as const) : ('user' as const),
      content: `${i} ${'x'.repeat(3000)}`,
    }));
    const turn: AgentMessage[] = [...history, { role: 'user', content: 'şimdi' }];
    const first = toOllamaMessages('sys', turn);
    expect(first).toHaveLength(1 + 6 + 1);
    expect(first[1].content.length).toBeLessThan(1300);
    const next = toOllamaMessages('sys', [
      ...turn,
      { role: 'assistant', content: '', toolCalls: [{ id: 'a', name: 'get_media', args: {} }] },
      { role: 'tool', toolCallId: 'a', name: 'get_media', content: '{}' },
    ]);
    expect(next.slice(0, first.length)).toEqual(first);
    expect(next.at(-1)).toEqual({ role: 'tool', tool_name: 'get_media', content: '{}' });
  });

  it('repairs a single bare action', () => {
    expect(repairEditArgs({ type: 'set_lut', lut: 'noir' })).toEqual({ actions: [{ type: 'set_lut', lut: 'noir' }] });
    expect(repairEditArgs({ actions: { type: 'set_lut' } })).toEqual({ actions: [{ type: 'set_lut' }] });
  });
});
