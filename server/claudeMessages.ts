// One place that calls the Claude Messages API, so every feature treats a cut-off or
// refused answer the same way instead of reading half a tool call as a full one.

export interface ClaudeBlock {
  type: string;
  text?: string;
  id?: string;
  name?: string;
  input?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface ClaudeReply {
  content: ClaudeBlock[];
  text: string;
  model: string;
}

/** Thinking counts toward this limit, so it has to leave room for the answer after it. */
const MAX_TOKENS = 16000;
const EFFORTS = new Set(['low', 'medium', 'high', 'xhigh', 'max']);

export function claudeModel(): string {
  return process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5';
}

export async function callClaude(
  key: string,
  request: { system: unknown; messages: unknown[]; tools?: unknown[]; cache_control?: unknown }
): Promise<ClaudeReply> {
  const model = claudeModel();
  // Left out unless set: older models reject it, and the default differs per model.
  const effort = (process.env.ANTHROPIC_EFFORT || '').trim();
  const body = JSON.stringify({
    model,
    max_tokens: MAX_TOKENS,
    ...(EFFORTS.has(effort) ? { output_config: { effort } } : {}),
    ...(request.tools ? { tool_choice: { type: 'auto' } } : {}),
    ...request,
  });

  for (let attempt = 0; ; attempt++) {
    const resp = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      body,
    });
    const data = (await resp.json()) as {
      error?: { message?: string };
      stop_reason?: string;
      content?: ClaudeBlock[];
    };
    if (!resp.ok) throw new Error(data.error?.message || `Claude API error (${resp.status})`);
    if (data.stop_reason === 'schema_enforcement_failed' && attempt === 0) continue;
    if (data.stop_reason === 'schema_enforcement_failed' || data.stop_reason === 'max_tokens') {
      throw new Error('Claude yanıtı yarım kaldı, hiçbir işlem uygulanmadı. (Claude response was cut off; nothing was applied.)');
    }
    if (data.stop_reason === 'refusal') {
      throw new Error('Claude bu isteği güvenlik nedeniyle yanıtlamadı. (Claude declined this request.)');
    }
    const content = data.content ?? [];
    return {
      content,
      text: content.map((b) => (b.type === 'text' ? b.text ?? '' : '')).join('').trim(),
      model,
    };
  }
}
