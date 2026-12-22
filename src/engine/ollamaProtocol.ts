// How the app talks to Ollama. Shared by the server and the direct browser path, so a model
// gets the same context size, image check and error text whichever way the request goes.
import type { OllamaModelInfo } from '../types/studio';

/** Reads several images per request, calls tools, and loads on current Ollama versions. */
export const DEFAULT_OLLAMA_MODEL = 'qwen3-vl:4b-instruct';

/** The plain qwen3-vl tags think even when told not to, which is slow; the instruct ones answer directly. */
export const RECOMMENDED_OLLAMA_MODELS: OllamaModelInfo[] = [
  { name: 'qwen3-vl:4b-instruct', sizeLabel: '3.3 GB', supportsVision: true, installed: false, family: 'qwen3vl' },
  { name: 'qwen3-vl:8b-instruct', sizeLabel: '6.1 GB', supportsVision: true, installed: false, family: 'qwen3vl' },
  { name: 'ministral-3:3b', sizeLabel: '3.0 GB', supportsVision: true, installed: false, family: 'mistral3' },
  { name: 'qwen3.5:4b', sizeLabel: '3.4 GB', supportsVision: true, installed: false, family: 'qwen35' },
];

const VISION_NAME =
  /(vision|vl\b|vl:|qwen2\.?5?-?vl|qwen3-?vl|qwen3\.[5-9]|llava|gemma-?[34]|llama-?4|bakllava|minicpm-v|moondream|pixtral|ministral-3|mistral-small3|internvl|molmo|phi4-?multimodal|kimi-vl|deepseek-(vl|ocr)|glm-ocr)/i;
/** Text-only sizes of families that otherwise read images. */
const TEXT_ONLY_NAME = /gemma-?3n|gemma-?3:(1b|270m)/i;

/** What Ollama reports about the model decides; the name is only a guess for older versions that report nothing. */
export function isVisionOllamaModel(name: string, family = '', capabilities?: string[]): boolean {
  if (capabilities?.length) return capabilities.includes('vision');
  return !TEXT_ONLY_NAME.test(name) && VISION_NAME.test(`${name} ${family}`);
}

interface OllamaTag {
  name?: string;
  size?: number;
  capabilities?: string[];
  details?: { parameter_size?: string; family?: string };
}

function formatBytes(bytes?: number): string {
  if (!bytes || !Number.isFinite(bytes)) return '';
  const gb = bytes / 1024 ** 3;
  return gb >= 1 ? `${gb.toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1024 ** 2))} MB`;
}

/** The installed models in an /api/tags answer. */
export function parseOllamaTags(data: { models?: OllamaTag[] } | null | undefined): OllamaModelInfo[] {
  return (Array.isArray(data?.models) ? data.models : [])
    .filter((m) => typeof m.name === 'string' && m.name.trim().length > 0)
    .map((m) => {
      const name = m.name!.trim();
      const family = m.details?.family || '';
      return {
        name,
        sizeLabel: m.details?.parameter_size || formatBytes(m.size) || 'Local',
        supportsVision: isVisionOllamaModel(name, family, m.capabilities),
        installed: true,
        family,
      };
    });
}

/** "gemma4" and "gemma4:latest" are the same model. */
export function sameOllamaModel(a: string, b: string): boolean {
  const full = (n: string) => {
    const name = n.trim().toLowerCase();
    return name.includes(':') ? name : `${name}:latest`;
  };
  return full(a) === full(b);
}

export function mergeWithRecommended(installed: OllamaModelInfo[]): OllamaModelInfo[] {
  return [
    ...installed,
    ...RECOMMENDED_OLLAMA_MODELS.filter((p) => !installed.some((m) => sameOllamaModel(m.name, p.name))),
  ];
}

export interface OllamaChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  images?: string[];
  thinking?: string;
  tool_calls?: Array<{ function: { name: string; arguments: Record<string, unknown> } }>;
  tool_name?: string;
}

export interface OllamaChatRequest {
  baseUrl: string;
  model: string;
  messages: OllamaChatMessage[];
  /** 'json' or a JSON schema. Leave out for plain text and tool calls. */
  format?: 'json' | Record<string, unknown>;
  tools?: unknown[];
  /** The request makes no sense without its images: fail instead of dropping them for a text-only model. */
  imagesRequired?: boolean;
  signal?: AbortSignal;
  /** Extra fetch options, such as headers or redirect. */
  init?: RequestInit;
}

export interface OllamaChatResult {
  content: string;
  thinking: string;
  toolCalls: Array<{ name: string; args: Record<string, unknown> }>;
}

export class OllamaRequestError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message);
    this.name = 'OllamaRequestError';
  }
}

/** Room for the answer. A model that thinks spends this on its thinking too. */
const ANSWER_TOKENS = 4096;
/** Few sizes on purpose: Ollama reloads the model whenever the requested context changes. */
const CONTEXT_SIZES = [8192, 16384, 32768];
const TOKENS_PER_IMAGE = 1024;
const MAX_IMAGES = 6;

const capabilityCache = new Map<string, string[]>();

/** Empty when the model is missing or the Ollama version does not report capabilities. */
export async function fetchOllamaCapabilities(
  baseUrl: string,
  model: string,
  init: RequestInit = {}
): Promise<string[]> {
  const key = `${baseUrl}|${model}`;
  const cached = capabilityCache.get(key);
  if (cached) return cached;
  try {
    const resp = await fetch(`${baseUrl}/api/show`, { ...init, method: 'POST', body: JSON.stringify({ model }) });
    if (!resp.ok) return [];
    const data = (await resp.json()) as { capabilities?: string[] };
    const caps = Array.isArray(data.capabilities) ? data.capabilities : [];
    if (caps.length) capabilityCache.set(key, caps);
    return caps;
  } catch {
    return [];
  }
}

/** The context the model is loaded with now, or 0. Asking for the same size again avoids a reload. */
async function loadedContext(baseUrl: string, model: string, init: RequestInit): Promise<number> {
  try {
    const resp = await fetch(`${baseUrl}/api/ps`, init);
    if (!resp.ok) return 0;
    const data = (await resp.json()) as { models?: Array<{ name?: string; context_length?: number }> };
    return data.models?.find((m) => m.name && sameOllamaModel(m.name, model))?.context_length ?? 0;
  } catch {
    return 0;
  }
}

export function pickContextSize(neededTokens: number, loaded = 0): number {
  if (loaded >= neededTokens) return loaded;
  return CONTEXT_SIZES.find((size) => size >= neededTokens) ?? CONTEXT_SIZES[CONTEXT_SIZES.length - 1];
}

function describeFailure(status: number, body: string, model: string): string {
  let detail = body;
  try {
    detail = String((JSON.parse(body) as { error?: unknown }).error ?? body);
  } catch {
    // Not JSON: show it as it came.
  }
  if (/unknown model architecture|no longer compatible|unable to load model/i.test(detail)) {
    return `"${model}" modeli kurulu Ollama sürümünde açılmıyor. Yerel AI sekmesinden başka bir model seçin (öneri: ollama pull ${DEFAULT_OLLAMA_MODEL}).`;
  }
  if (status === 404) {
    return `Ollama'da "${model}" modeli yüklü değil. "ollama pull ${model}" ile indirin veya Yerel AI sekmesinden yüklü bir model seçin.`;
  }
  return `Ollama yanıt vermedi (HTTP ${status}): ${detail.slice(0, 200) || 'istek reddedildi'}`;
}

export async function requestOllamaChat(req: OllamaChatRequest): Promise<OllamaChatResult> {
  const { baseUrl, model, format, tools, signal, init = {} } = req;
  const headers = { 'Content-Type': 'application/json', ...(init.headers as Record<string, string> | undefined) };
  const lookup: RequestInit = { ...init, signal };
  const [capabilities, loaded] = await Promise.all([
    fetchOllamaCapabilities(baseUrl, model, lookup),
    loadedContext(baseUrl, model, lookup),
  ]);

  const canSee = isVisionOllamaModel(model, '', capabilities);
  const hasImages = req.messages.some((m) => m.images?.length);
  if (hasImages && !canSee && req.imagesRequired) {
    throw new OllamaRequestError(
      `"${model}" görsel okuyamıyor. Bu işlem için görsel destekli bir model seçin (öneri: ${DEFAULT_OLLAMA_MODEL}).`,
      400
    );
  }
  const messages = req.messages.map(({ images, ...m }) =>
    images?.length && canSee ? { ...m, images: images.slice(0, MAX_IMAGES) } : m
  );
  const imageCount = messages.reduce((n, m) => n + ('images' in m ? (m.images as string[]).length : 0), 0);
  const textLength = messages.reduce(
    (n, m) => n + m.content.length + (m.tool_calls ? JSON.stringify(m.tool_calls).length : 0),
    tools ? JSON.stringify(tools).length : 0
  );
  const needed = Math.ceil(textLength / 3) + imageCount * TOKENS_PER_IMAGE + ANSWER_TOKENS;

  const resp = await fetch(`${baseUrl}/api/chat`, {
    ...init,
    method: 'POST',
    headers,
    signal,
    body: JSON.stringify({
      model,
      stream: false,
      messages,
      ...(format ? { format } : {}),
      ...(tools?.length ? { tools } : {}),
      // Left on, a local model can use up the whole answer on thinking and return nothing.
      ...(capabilities.includes('thinking') ? { think: false } : {}),
      options: { num_predict: ANSWER_TOKENS, num_ctx: pickContextSize(needed, loaded) },
    }),
  });
  if (!resp.ok) {
    throw new OllamaRequestError(describeFailure(resp.status, await resp.text().catch(() => ''), model), resp.status);
  }
  const data = (await resp.json()) as {
    done_reason?: string;
    message?: {
      content?: string;
      thinking?: string;
      tool_calls?: Array<{ function?: { name?: string; arguments?: Record<string, unknown> } }>;
    };
  };
  const content = (data.message?.content ?? '').trim();
  const toolCalls = (data.message?.tool_calls ?? [])
    .filter((c) => c.function?.name)
    .map((c) => ({ name: c.function!.name!, args: c.function!.arguments ?? {} }));
  if (!content && !toolCalls.length) {
    throw new OllamaRequestError(
      data.done_reason === 'length'
        ? `"${model}" yanıt sınırını doldurdu ve sonuç üretemedi. İsteği kısaltın veya başka bir model seçin.`
        : `"${model}" boş yanıt verdi. Tekrar deneyin veya başka bir model seçin.`,
      502
    );
  }
  return { content, thinking: data.message?.thinking ?? '', toolCalls };
}
