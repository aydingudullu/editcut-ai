// Agentic chat editing: one model step per request.
//
// The browser runs the loop: it sends the conversation (including earlier tool
// calls and their results), the model answers with text and/or tool calls, the
// browser executes them (read tools locally, edit_timeline on the live
// timeline), appends the results and calls this endpoint again until the model
// stops calling tools. The server stays stateless and only translates the
// provider-neutral message format into each provider's native tool calling.
import type { Express } from 'express';
import { MAGIC_ACTION_CATALOG } from './actionCatalog';
import {
  applyIntentGuard,
  buildToolSchema,
  ChatEditDeps,
  ChatProviderId,
  filterActions,
  runChatEdit,
} from './chatEdit';
import { generateGeminiWithFallback } from './geminiRetry';

export interface AgentToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

export type AgentMessage =
  | { role: 'user'; content: string }
  | { role: 'assistant'; content: string; toolCalls?: AgentToolCall[]; providerRaw?: unknown }
  | { role: 'tool'; toolCallId: string; name: string; content: string };

export interface AgentStepResult {
  reply: string;
  toolCalls: AgentToolCall[];
  /** Provider-native assistant content to send back verbatim on the next step (Gemini thought signatures). */
  providerRaw?: unknown;
  /** true: the client must not call another step (Ollama single-shot fallback). */
  final: boolean;
  providerUsed: ChatProviderId;
  modelUsed: string;
}

interface ToolDef {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export const READ_TOOL_NAMES = [
  'get_timeline',
  'get_media',
  'get_transcript',
  'search_transcript',
  'find_moments',
  'run_edit_qa',
];
const EDIT_TOOL = 'edit_timeline';
const MAX_MESSAGES = 80;
const MAX_TEXT = 6000;
const MAX_TOOL_RESULT = 14000;

export function buildAgentTools(allowedActionTypes: Set<string>): ToolDef[] {
  const empty = { type: 'object', properties: {}, required: [] };
  return [
    {
      name: 'get_timeline',
      description:
        'Read the full live timeline: tracks, every clip (id, type, track, start, duration, speed, color, effects, text/solid settings), markers, in/out, aspect ratio, playhead and selected clip. Call it before editing when you need exact ids or times.',
      parameters: empty,
    },
    {
      name: 'get_media',
      description:
        'List the media pool (id, name, type, duration) with any visual scene analysis (summary, mood, energy, tags, highlight time).',
      parameters: empty,
    },
    {
      name: 'get_transcript',
      description:
        'Read the transcript as timed lines "[start-end] (speaker) text", in timeline seconds. Use startSec/endSec to page through long videos. Returns an error if the media has not been transcribed yet.',
      parameters: {
        type: 'object',
        properties: {
          startSec: { type: 'number', description: 'Start of the window in seconds (default 0).' },
          endSec: { type: 'number', description: 'End of the window in seconds (default: end of transcript).' },
        },
        required: [],
      },
    },
    {
      name: 'search_transcript',
      description:
        'Find where something is said or shown. mode "keyword": exact words, ignoring case and Turkish accents, accepting stems ("fiyat" matches "fiyatı"). mode "meaning": on-device semantic index over transcript windows and scene descriptions, for requests described by meaning ("where they complain", "the exciting part", "talks about the price"). mode "auto" (default) runs both and merges. If the meaning index is not ready yet the result says so; then fall back to get_transcript.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Words, phrase, or a description of the moment.' },
          mode: { type: 'string', enum: ['auto', 'keyword', 'meaning'] },
          maxResults: { type: 'number', description: 'Default 20.' },
        },
        required: ['query'],
      },
    },
    {
      name: 'find_moments',
      description:
        'Find time ranges by kind: "silence" (pauses between spoken words), "speech" (continuous speech segments), "scene" (visual scene analyses, filter with query), "marker" (timeline markers and detected highlights such as goals), "beat" (music beat times), "speaker" (when one voice talks; give speaker as name, id, or a place like "left" to use the voice linked to that face), "face" (when a person is on screen; give person as id, label, "left"/"right"/"center", or omit for anyone; speakingOnly=true keeps moments where their mouth moves). get_timeline lists the known speakers and people under cast.',
      parameters: {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: ['silence', 'speech', 'scene', 'marker', 'beat', 'speaker', 'face'] },
          speaker: { type: 'string', description: 'For kind "speaker": speaker name or id (e.g. "Konuşmacı 1"), or a face place ("soldaki").' },
          person: { type: 'string', description: 'For kind "face": person id/label (e.g. "Kişi 1") or place ("left", "sağdaki").' },
          speakingOnly: { type: 'boolean', description: 'For kind "face": only moments where that person is talking.' },
          query: { type: 'string', description: 'Optional text filter (scene tags/summary, marker labels).' },
          minDurationSec: { type: 'number', description: 'Minimum length for silence/speech ranges (default 0.8).' },
          startSec: { type: 'number' },
          endSec: { type: 'number' },
        },
        required: ['kind'],
      },
    },
    {
      name: 'run_edit_qa',
      description:
        'Audit the live timeline across 6 production checks (silence_gap, loudness_peak, sfx_balance, caption_safezone, transition_budget, av_sync) and return the real structured QA report. Pass autoFix=true to automatically repair safe non-destructive issues and re-audit.',
      parameters: {
        type: 'object',
        properties: {
          autoFix: {
            type: 'boolean',
            description: 'If true, automatically fix failed/warned checks and return the updated report.',
          },
        },
        required: [],
      },
    },
    {
      name: EDIT_TOOL,
      description:
        'Apply editing actions to the live timeline in order (cut, trim, move, delete, color, effects, transitions, audio, captions, text and solid layers, transcription, translation, themed auto edits, undo/redo). The result tells you what changed and lists any action that failed, so you can fix it in the next call.',
      parameters: buildToolSchema(Array.from(allowedActionTypes)),
    },
  ];
}

export function buildAgentSystemPrompt(language: 'tr' | 'en', timelineBrief: unknown): string {
  const langName = language === 'tr' ? 'Turkish' : 'English';
  return `You are ClipCut Studio's editing agent inside a non-linear video editor. You understand the user's goal, look at their media and timeline with read tools, then edit with "${EDIT_TOOL}" and check the result.

How to work:
- Reply in ${langName}. Talk like a concise human editor.
- Look before you edit: use get_timeline for exact clip ids and times; use search_transcript (mode "meaning" for described moments) / get_transcript / find_moments to locate content ("where they mention the price", "the silences", "the goals"). Never guess times that a tool can tell you.
- Then call ${EDIT_TOOL} with all actions needed. Read its result: if an action failed, fix it and call again. Do not repeat actions that already succeeded.
- After significant multi-step edits (cuts, jumps, audio changes, transitions, captions), call run_edit_qa to verify quality. If run_edit_qa reports warn/fail items that are fixable, either call run_edit_qa with autoFix=true or fix them with ${EDIT_TOOL}, then summarize clearly.
- When the task is done, stop calling tools and answer with 1-3 sentences: what you changed (with times), or the one question you need answered.
- Pure questions about the video ("what is said at 1:20?", "how long is it?") are answered from read tools without editing.
- If something needs a transcript and none exists, run ${EDIT_TOOL} with transcribe_media first; never ask the user to paste text.
- "Bunu", "onu", "son eklediğin", "ilk sahne", "2. klip" refer to earlier turns; remember the full conversation history, "[turn findings]" and "[applied actions]" notes, and any "viralCandidates" already listed in the timeline overview. Do NOT re-run scan_viral_clips or transcribe_media when results are already present unless the user explicitly asks to re-scan.
- Text: add_text_layer for new text, update_text_layer to change existing text. Colored backgrounds: add_solid_layer / update_solid_layer.
- People: "Konuşmacı 1", "soldaki kişi", "konuğun konuştuğu yerler" → find_moments kind "speaker" (voice) or "face" (on screen). If there are no speakers yet, run ${EDIT_TOOL} detect_speakers first; if there is no face scan, tell the user to run face tracking.
- Football match highlights ("maç özeti", "golleri kes") use assemble_match_highlights; trailers, recaps, reels, montages, documentaries and promos use assemble_auto_edit. Only rebuild the whole timeline when the user asks for a full edit.
- Topic-specific short videos ("Sagrada Familia ile ilgili kısa video", "fiyatlardan bahsettiği yerlerden klip yap"): ALWAYS search the transcript first (search_transcript / get_transcript). If no transcript exists yet, run transcribe_media first. Cut ONLY at complete sentence starts and ends (prefer cut_by_transcript with keep:true, or keep_range/cut_range aligned strictly to sentence boundaries — NEVER cut mid-word). If the topic is not mentioned in the video, tell the user honestly instead of making an unrelated cut.
- Never invent clip ids. If the timeline and media pool are empty, tell the user what to add first.
- Keep tool use efficient: at most a few read calls before editing.

${EDIT_TOOL} action catalog (parameters each action type reads):
${MAGIC_ACTION_CATALOG}

Timeline overview at the start of this step (use get_timeline for full detail):
${JSON.stringify(timelineBrief ?? {}).slice(0, 8000)}`;
}

function clip(s: unknown, max: number): string {
  const str = typeof s === 'string' ? s : JSON.stringify(s ?? '');
  return str.length > max ? `${str.slice(0, max)}…[truncated]` : str;
}

export function sanitizeAgentMessages(raw: unknown): AgentMessage[] {
  if (!Array.isArray(raw)) return [];
  const out: AgentMessage[] = [];
  for (const m of raw.slice(-MAX_MESSAGES)) {
    if (!m || typeof m !== 'object') continue;
    const r = m as Record<string, unknown>;
    if (r.role === 'user') {
      const content = clip(r.content, MAX_TEXT);
      if (content.trim()) out.push({ role: 'user', content });
    } else if (r.role === 'assistant') {
      const toolCalls = Array.isArray(r.toolCalls)
        ? (r.toolCalls as Array<Record<string, unknown>>)
            .filter((c) => c && typeof c.name === 'string' && typeof c.id === 'string')
            .map((c) => ({
              id: String(c.id).slice(0, 80),
              name: String(c.name),
              args: c.args && typeof c.args === 'object' ? (c.args as Record<string, unknown>) : {},
            }))
        : undefined;
      const content = clip(r.content ?? '', MAX_TEXT);
      if (!content.trim() && !toolCalls?.length) continue;
      out.push({ role: 'assistant', content, toolCalls: toolCalls?.length ? toolCalls : undefined, providerRaw: r.providerRaw });
    } else if (r.role === 'tool' && typeof r.toolCallId === 'string' && typeof r.name === 'string') {
      out.push({ role: 'tool', toolCallId: r.toolCallId, name: r.name, content: clip(r.content, MAX_TOOL_RESULT) });
    }
  }
  // Must start with a user message.
  while (out.length && out[0].role !== 'user') out.shift();
  // Drop tool results whose call is not in the history (e.g. cut by the window).
  const known = new Set<string>();
  return out.filter((m) => {
    if (m.role === 'assistant') m.toolCalls?.forEach((c) => known.add(c.id));
    return m.role !== 'tool' || known.has(m.toolCallId);
  });
}

// ---------- Provider converters (exported for tests) ----------

export function toClaudeMessages(messages: AgentMessage[]): Array<{ role: 'user' | 'assistant'; content: unknown }> {
  type Block = Record<string, unknown>;
  const out: Array<{ role: 'user' | 'assistant'; content: Block[] }> = [];
  const push = (role: 'user' | 'assistant', blocks: Block[]) => {
    const last = out[out.length - 1];
    if (last && last.role === role) last.content.push(...blocks);
    else out.push({ role, content: blocks });
  };
  for (const m of messages) {
    if (m.role === 'user') push('user', [{ type: 'text', text: m.content }]);
    else if (m.role === 'tool') push('user', [{ type: 'tool_result', tool_use_id: m.toolCallId, content: m.content }]);
    else {
      const blocks: Block[] = [];
      if (m.content.trim()) blocks.push({ type: 'text', text: m.content });
      for (const c of m.toolCalls ?? []) blocks.push({ type: 'tool_use', id: c.id, name: c.name, input: c.args });
      push('assistant', blocks);
    }
  }
  // Within a user message, tool_result blocks must come before any text.
  for (const m of out) {
    if (m.role === 'user') m.content.sort((a, b) => Number(b.type === 'tool_result') - Number(a.type === 'tool_result'));
  }
  return out;
}

export function toOpenAiMessages(system: string, messages: AgentMessage[]): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [{ role: 'system', content: system }];
  for (const m of messages) {
    if (m.role === 'user') out.push({ role: 'user', content: m.content });
    else if (m.role === 'tool') out.push({ role: 'tool', tool_call_id: m.toolCallId, content: m.content });
    else
      out.push({
        role: 'assistant',
        content: m.content || null,
        ...(m.toolCalls?.length
          ? {
              tool_calls: m.toolCalls.map((c) => ({
                id: c.id,
                type: 'function',
                function: { name: c.name, arguments: JSON.stringify(c.args) },
              })),
            }
          : {}),
      });
  }
  return out;
}

export function toGeminiContents(messages: AgentMessage[]): Array<{ role: 'user' | 'model'; parts: unknown[] }> {
  const out: Array<{ role: 'user' | 'model'; parts: unknown[] }> = [];
  const push = (role: 'user' | 'model', parts: unknown[]) => {
    const last = out[out.length - 1];
    if (last && last.role === role) last.parts.push(...parts);
    else out.push({ role, parts: [...parts] });
  };
  for (const m of messages) {
    if (m.role === 'user') push('user', [{ text: m.content }]);
    else if (m.role === 'tool') {
      let response: Record<string, unknown>;
      try {
        const parsed = JSON.parse(m.content);
        response = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : { result: parsed };
      } catch {
        response = { result: m.content };
      }
      push('user', [{ functionResponse: { id: m.toolCallId, name: m.name, response } }]);
    } else {
      const raw = m.providerRaw as { gemini?: { parts?: unknown[] } } | undefined;
      if (raw?.gemini?.parts?.length) push('model', raw.gemini.parts);
      else {
        const parts: unknown[] = [];
        if (m.content.trim()) parts.push({ text: m.content });
        for (const c of m.toolCalls ?? []) parts.push({ functionCall: { id: c.id, name: c.name, args: c.args } });
        push('model', parts);
      }
    }
  }
  return out;
}

let callSeq = 0;
function newCallId(prefix: string): string {
  callSeq = (callSeq + 1) % 1e6;
  return `${prefix}_${Date.now().toString(36)}_${callSeq}`;
}

function normalizeCalls(calls: AgentToolCall[], allowed: Set<string>): AgentToolCall[] {
  const toolNames = new Set([...READ_TOOL_NAMES, EDIT_TOOL]);
  return calls
    .filter((c) => toolNames.has(c.name))
    .map((c) =>
      c.name === EDIT_TOOL ? { ...c, args: { actions: filterActions((c.args as { actions?: unknown }).actions, allowed) } } : c
    )
    .slice(0, 8);
}

async function stepClaude(deps: ChatEditDeps, system: string, messages: AgentMessage[], tools: ToolDef[]) {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!deps.hasRealKey(key)) throw new Error('ANTHROPIC_API_KEY is not configured on the server.');
  const model = process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5';
  const resp = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': key!, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({
      model,
      max_tokens: 4096,
      system: [{ type: 'text', text: system }],
      tools: tools.map((t, i) => ({
        name: t.name,
        description: t.description,
        input_schema: t.parameters,
        // Cache the (large, stable) tool definitions across loop steps.
        ...(i === tools.length - 1 ? { cache_control: { type: 'ephemeral' } } : {}),
      })),
      tool_choice: { type: 'auto' },
      messages: toClaudeMessages(messages),
    }),
  });
  const data = (await resp.json()) as {
    error?: { message?: string };
    content?: Array<{ type: string; text?: string; id?: string; name?: string; input?: Record<string, unknown> }>;
  };
  if (!resp.ok) throw new Error(data.error?.message || `Claude API error (${resp.status})`);
  let reply = '';
  const calls: AgentToolCall[] = [];
  for (const b of data.content ?? []) {
    if (b.type === 'text' && b.text) reply += b.text;
    if (b.type === 'tool_use' && b.name) calls.push({ id: b.id || newCallId('toolu'), name: b.name, args: b.input ?? {} });
  }
  return { reply: reply.trim(), calls, modelUsed: model, providerRaw: undefined as unknown };
}

async function stepOpenAi(deps: ChatEditDeps, system: string, messages: AgentMessage[], tools: ToolDef[]) {
  const key = process.env.OPENAI_API_KEY;
  if (!deps.hasRealKey(key)) throw new Error('OPENAI_API_KEY is not configured on the server.');
  const model = process.env.OPENAI_MODEL || 'gpt-4o';
  const resp = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model,
      tools: tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } })),
      tool_choice: 'auto',
      messages: toOpenAiMessages(system, messages),
    }),
  });
  const data = (await resp.json()) as {
    error?: { message?: string };
    choices?: Array<{
      message?: { content?: string | null; tool_calls?: Array<{ id?: string; function?: { name?: string; arguments?: string } }> };
    }>;
  };
  if (!resp.ok) throw new Error(data.error?.message || `OpenAI API error (${resp.status})`);
  const msg = data.choices?.[0]?.message;
  const calls: AgentToolCall[] = [];
  for (const c of msg?.tool_calls ?? []) {
    if (!c.function?.name) continue;
    let args: Record<string, unknown> = {};
    try {
      args = JSON.parse(c.function.arguments || '{}');
    } catch {
      args = { __parseError: 'Tool arguments were not valid JSON.' };
    }
    calls.push({ id: c.id || newCallId('call'), name: c.function.name, args });
  }
  return { reply: (msg?.content ?? '').trim(), calls, modelUsed: model, providerRaw: undefined as unknown };
}

async function stepGemini(
  deps: ChatEditDeps,
  system: string,
  messages: AgentMessage[],
  tools: ToolDef[],
  language: 'tr' | 'en'
) {
  const ai = deps.getGeminiClient();
  const model = process.env.GEMINI_MODEL || 'gemini-4-hydrogen';
  const { response, modelUsed } = await generateGeminiWithFallback(
    ai,
    {
      model,
      contents: toGeminiContents(messages) as never,
      config: {
        systemInstruction: system,
        tools: [
          {
            functionDeclarations: tools.map((t) => ({
              name: t.name,
              description: t.description,
              parametersJsonSchema: t.parameters,
            })),
          },
        ],
      },
    },
    { language }
  );
  const content = response.candidates?.[0]?.content;
  const parts = (content?.parts ?? []) as Array<Record<string, unknown>>;
  let reply = '';
  const calls: AgentToolCall[] = [];
  // Give every function call an id and keep the raw parts (they carry thought
  // signatures that Gemini expects back unchanged on the next step).
  const rawParts = parts.map((p) => {
    if (typeof p.text === 'string' && !p.thought) reply += p.text;
    const fc = p.functionCall as { id?: string; name?: string; args?: Record<string, unknown> } | undefined;
    if (fc?.name) {
      const id = fc.id || newCallId('fc');
      calls.push({ id, name: fc.name, args: fc.args ?? {} });
      return { ...p, functionCall: { ...fc, id } };
    }
    return p;
  });
  return { reply: reply.trim(), calls, modelUsed, providerRaw: { gemini: { parts: rawParts } } as unknown };
}

// Ollama has no reliable tool calling here: one JSON-mode planning shot whose
// actions become a single edit_timeline call, and the loop ends after it.
async function stepOllama(
  deps: ChatEditDeps,
  language: 'tr' | 'en',
  messages: AgentMessage[],
  timelineBrief: unknown,
  ollamaModel?: string,
  ollamaBaseUrl?: string
) {
  const turns = messages
    .filter((m): m is Extract<AgentMessage, { role: 'user' | 'assistant' }> => m.role !== 'tool')
    .map((m) => ({ role: m.role, content: m.content }));
  const r = await runChatEdit(deps, { provider: 'ollama', language, messages: turns, timelineSummary: timelineBrief, ollamaModel, ollamaBaseUrl });
  const calls = r.actions.length ? [{ id: newCallId('ollama'), name: EDIT_TOOL, args: { actions: r.actions } }] : [];
  return { reply: r.reply, calls, modelUsed: r.modelUsed, providerRaw: undefined as unknown };
}

export async function runAgentStep(
  deps: ChatEditDeps,
  params: {
    provider: ChatProviderId;
    language: 'tr' | 'en';
    messages: unknown;
    timelineBrief?: unknown;
    ollamaModel?: string;
    ollamaBaseUrl?: string;
  }
): Promise<AgentStepResult> {
  const messages = sanitizeAgentMessages(params.messages);
  const last = messages[messages.length - 1];
  if (!last || last.role === 'assistant') {
    throw new Error(params.language === 'tr' ? 'Son mesaj kullanıcıdan ya da bir araçtan gelmeli.' : 'The last message must be a user message or a tool result.');
  }
  const tools = buildAgentTools(deps.allowedActionTypes);
  const system = buildAgentSystemPrompt(params.language, params.timelineBrief);

  let step: { reply: string; calls: AgentToolCall[]; modelUsed: string; providerRaw: unknown };
  if (params.provider === 'ollama') {
    step = await stepOllama(deps, params.language, messages, params.timelineBrief, params.ollamaModel, params.ollamaBaseUrl);
    return { reply: step.reply, toolCalls: step.calls, final: true, providerUsed: 'ollama', modelUsed: step.modelUsed };
  }
  if (params.provider === 'claude') step = await stepClaude(deps, system, messages, tools);
  else if (params.provider === 'openai') step = await stepOpenAi(deps, system, messages, tools);
  else step = await stepGemini(deps, system, messages, tools, params.language);

  let toolCalls = normalizeCalls(step.calls, deps.allowedActionTypes);

  // First step of a turn: apply the shared intent & empty-timeline precondition guard.
  if (last.role === 'user' && toolCalls.length === 0) {
    const out = { reply: step.reply, actions: [] as Array<Record<string, unknown>> };
    applyIntentGuard(deps, out, last.content, params.timelineBrief, params.language);
    if (out.actions.length) {
      toolCalls = [{ id: newCallId('guard'), name: EDIT_TOOL, args: { actions: out.actions } }];
      return { reply: out.reply, toolCalls, final: true, providerUsed: params.provider, modelUsed: step.modelUsed };
    }
    if (out.reply !== step.reply) {
      return { reply: out.reply, toolCalls: [], final: true, providerUsed: params.provider, modelUsed: step.modelUsed };
    }
  } else if (last.role === 'user' && toolCalls.length > 0 && toolCalls.every((c) => c.name === EDIT_TOOL)) {
    const allActions = toolCalls.flatMap((c) =>
      Array.isArray(c.args.actions) ? (c.args.actions as Array<Record<string, unknown>>) : []
    );
    const out = { reply: step.reply, actions: allActions };
    applyIntentGuard(deps, out, last.content, params.timelineBrief, params.language);
    if (allActions.length > 0 && out.actions.length === 0) {
      return { reply: out.reply, toolCalls: [], final: true, providerUsed: params.provider, modelUsed: step.modelUsed };
    }
    if (out.actions.length > 0) {
      toolCalls = [{ ...toolCalls[0], args: { actions: out.actions } }];
    }
  }

  return {
    reply: step.reply,
    toolCalls,
    providerRaw: step.providerRaw,
    final: false,
    providerUsed: params.provider,
    modelUsed: step.modelUsed,
  };
}

export function registerChatAgentRoute(app: Express, deps: ChatEditDeps): void {
  app.post('/api/chat-agent', async (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const language = body.language === 'en' ? 'en' : 'tr';
    const providers: ChatProviderId[] = ['gemini', 'openai', 'claude', 'ollama'];
    const provider = providers.includes(body.provider as ChatProviderId) ? (body.provider as ChatProviderId) : 'gemini';
    try {
      const result = await runAgentStep(deps, {
        provider,
        language,
        messages: body.messages,
        timelineBrief: body.timelineBrief,
        ollamaModel: typeof body.ollamaModel === 'string' ? body.ollamaModel : undefined,
        ollamaBaseUrl: typeof body.ollamaBaseUrl === 'string' ? body.ollamaBaseUrl : undefined,
      });
      res.json(result);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Chat agent step failed';
      console.error('[/api/chat-agent] Error:', message);
      res.status(500).json({ error: message });
    }
  });
}
