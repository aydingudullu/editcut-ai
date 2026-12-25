// One place that calls the OpenAI Responses API, so every feature treats a cut-off or
// refused answer the same way instead of reading half a tool call as a full one.

export interface OpenAiItem {
  type: string;
  [key: string]: unknown;
}

export interface OpenAiToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

export interface OpenAiReply {
  /** Items to send back unchanged on the next step: reasoning, messages (with their phase) and tool calls. */
  output: OpenAiItem[];
  text: string;
  toolCalls: OpenAiToolCall[];
  model: string;
}

export const DEFAULT_OPENAI_MODEL = 'gpt-6.2-sol';

export function openAiModel(): string {
  return process.env.OPENAI_MODEL || DEFAULT_OPENAI_MODEL;
}

export function toOpenAiTool(name: string, description: string, parameters: Record<string, unknown>) {
  // Left out, strict mode is attempted and every optional action parameter becomes required.
  return { type: 'function', name, description, parameters, strict: false };
}

interface MessagePart {
  type: string;
  text?: string;
}

function parseArgs(raw: unknown): Record<string, unknown> {
  try {
    return JSON.parse((raw as string) || '{}');
  } catch {
    return { __parseError: 'Tool arguments were not valid JSON.' };
  }
}

export async function callOpenAi(
  key: string,
  request: { system: string; input: unknown[]; tools?: unknown[]; json?: boolean }
): Promise<OpenAiReply> {
  const model = openAiModel();
  const resp = await fetch('https://api.openai.com/v1/responses', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model,
      // Nothing is kept at OpenAI: the reasoning comes back encrypted and the caller replays it.
      store: false,
      // In the input rather than `instructions`: JSON mode only looks for the word "JSON" there.
      input: [{ role: 'developer', content: request.system }, ...request.input],
      ...(request.tools ? { tools: request.tools, tool_choice: 'auto' } : {}),
      ...(request.json ? { text: { format: { type: 'json_object' } } } : {}),
    }),
  });
  const data = (await resp.json()) as {
    error?: { message?: string } | null;
    status?: string;
    incomplete_details?: { reason?: string } | null;
    output?: OpenAiItem[];
  };
  if (!resp.ok || data.error) throw new Error(data.error?.message || `OpenAI API error (${resp.status})`);

  const output = data.output ?? [];
  const messages = output.filter((item) => item.type === 'message');
  const partsOf = (item: OpenAiItem) => (item.content ?? []) as MessagePart[];
  if (
    data.incomplete_details?.reason === 'content_filter' ||
    messages.some((m) => partsOf(m).some((p) => p.type === 'refusal'))
  ) {
    throw new Error('OpenAI bu isteği güvenlik nedeniyle yanıtlamadı. (OpenAI declined this request.)');
  }
  if (data.status !== 'completed') {
    throw new Error('OpenAI yanıtı yarım kaldı, hiçbir işlem uygulanmadı. (OpenAI response was cut off; nothing was applied.)');
  }

  // Progress notes ("commentary") can come before the answer in the same response.
  const final = messages.filter((m) => m.phase === 'final_answer');
  const text = (final.length ? final : messages)
    .map((m) => partsOf(m).map((p) => (p.type === 'output_text' ? p.text ?? '' : '')).join(''))
    .join('\n\n')
    .trim();
  const toolCalls = output
    .filter((item) => item.type === 'function_call')
    .map((item) => ({ id: String(item.call_id), name: String(item.name), args: parseArgs(item.arguments) }));
  return { output, text, toolCalls, model };
}
