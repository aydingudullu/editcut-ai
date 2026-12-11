import 'dotenv/config';
import express from 'express';
import net from 'net';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';
import { MAGIC_ACTION_CATALOG } from './server/actionCatalog';
import { registerChatEditRoute } from './server/chatEdit';
import { registerChatAgentRoute } from './server/chatAgent';
import { generateGeminiWithFallback } from './server/geminiRetry';
import { createAuthService, resolveAuthConfig, resolveTrustProxy } from './server/auth';
import {
  buildEvaluatePrompt,
  buildProposePrompt,
  sanitizeEvaluationCandidates,
  sanitizeSentences,
} from './src/engine/viralTranscript';
import { registerGpuRoutes } from './server/gpuJobs';
import {
  createCrossSiteGuard,
  createForbiddenLogger,
  createHostHeaderGuard,
  createMcpAuthMiddleware,
  hasValidMcpToken,
  createRateLimiter,
  isLoopbackHost,
  isSafeOutboundHostResolved,
  isSafeOutboundOllamaHost,
  securityHeadersMiddleware,
  createCspMiddleware,
  resolveCspMode,
} from './server/securityMiddleware';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
// Listen on loopback unless HOST is set explicitly. Docker / Coolify / VPS deployments must set
// HOST=0.0.0.0 (and MCP_AUTH_TOKEN). Cloud Run (AI Studio deploys) is detected via K_SERVICE.
// The desktop (Tauri) sidecar sets HOST=127.0.0.1 itself.
const HOST = process.env.HOST?.trim() || (process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1');
const HOST_IS_LOOPBACK = isLoopbackHost(HOST);
const isProd = process.env.NODE_ENV === 'production';

type AiProviderId = 'gemini' | 'openai' | 'claude' | 'ollama';

function hasRealKey(val?: string, placeholder?: string): boolean {
  return Boolean(val && val.trim().length > 4 && val.trim() !== placeholder);
}

// Shared server-side Gemini client with mandatory User-Agent header
function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!hasRealKey(apiKey, 'MY_GEMINI_API_KEY')) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  return new GoogleGenAI({
    apiKey: apiKey!,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

// Dedicated module-scope v1beta Gemini client (required for v1beta-only audio endpoints: gemini-3.5-transcribe & gemini-3.8 TTS in SDK >= 3.0)
let cachedBetaAi: GoogleGenAI | null = null;
function getGeminiBetaClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!hasRealKey(apiKey, 'MY_GEMINI_API_KEY')) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  if (!cachedBetaAi) {
    cachedBetaAi = new GoogleGenAI({
      apiKey: apiKey!,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedBetaAi;
}

function getGeminiTtsClient(): GoogleGenAI {
  return getGeminiBetaClient();
}

function getProviderStatuses() {
  const ollamaUrl = (process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434').trim();
  return [
    {
      id: 'gemini' as AiProviderId,
      name: 'Google Gemini (Multimodal)',
      configured: hasRealKey(process.env.GEMINI_API_KEY, 'MY_GEMINI_API_KEY'),
      defaultModel: 'gemini-4-hydrogen',
      supportsVision: true,
      envVar: 'GEMINI_API_KEY',
    },
    {
      id: 'openai' as AiProviderId,
      name: 'OpenAI (GPT-4o / Vision)',
      configured: hasRealKey(process.env.OPENAI_API_KEY),
      defaultModel: process.env.OPENAI_MODEL || 'gpt-4o',
      supportsVision: true,
      envVar: 'OPENAI_API_KEY',
    },
    {
      id: 'claude' as AiProviderId,
      name: 'Anthropic Claude (Sonnet Vision)',
      configured: hasRealKey(process.env.ANTHROPIC_API_KEY),
      defaultModel: process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5',
      supportsVision: true,
      envVar: 'ANTHROPIC_API_KEY',
    },
    {
      id: 'ollama' as AiProviderId,
      name: 'Local Ollama (On-Device)',
      configured: Boolean(ollamaUrl),
      defaultModel: process.env.OLLAMA_MODEL || 'llama3.2-vision',
      supportsVision: true,
      envVar: 'OLLAMA_BASE_URL',
    },
  ];
}

function stripJsonCommentsAndFixSyntax(candidate: string): string {
  // Remove single-line // and multi-line /* */ comments outside JSON string literals,
  // normalize trailing commas before } or ], and replace bare NaN/Infinity/undefined values.
  let out = '';
  let inStr = false;
  let escaped = false;

  for (let i = 0; i < candidate.length; i++) {
    const ch = candidate[i];
    const next = candidate[i + 1];

    if (inStr) {
      if (escaped) {
        out += ch;
        escaped = false;
      } else if (ch === '\\') {
        out += ch;
        escaped = true;
      } else if (ch === '"') {
        out += ch;
        inStr = false;
      } else if (ch === '\n') {
        out += '\\n';
      } else if (ch === '\r') {
        out += '\\r';
      } else {
        out += ch;
      }
      continue;
    }

    if (ch === '"') {
      inStr = true;
      out += ch;
      continue;
    }

    if (ch === '/' && next === '/') {
      i += 2;
      while (i < candidate.length && candidate[i] !== '\n') i++;
      out += '\n';
      continue;
    }

    if (ch === '/' && next === '*') {
      i += 2;
      while (i < candidate.length - 1 && !(candidate[i] === '*' && candidate[i + 1] === '/')) {
        i++;
      }
      i++;
      continue;
    }

    out += ch;
  }

  return out
    .replace(/,\s*([}\]])/g, '$1')
    .replace(/:\s*(?:NaN|Infinity|-Infinity|undefined)\b/g, ': null')
    .trim();
}

function tryParseJsonCandidate(candidate: string): Record<string, unknown> | null {
  const sanitized = stripJsonCommentsAndFixSyntax(candidate);
  if (!sanitized) return null;
  try {
    const parsed: unknown = JSON.parse(sanitized);
    if (Array.isArray(parsed)) {
      return { events: parsed };
    }
    if (parsed && typeof parsed === 'object') {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

function extractBalancedJsonObjects(text: string): Record<string, unknown>[] {
  const results: Record<string, unknown>[] = [];
  let inStr = false;
  let escaped = false;
  let depth = 0;
  let start = -1;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inStr) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inStr = false;
      }
      continue;
    }
    if (ch === '"') {
      inStr = true;
      continue;
    }
    if (ch === '{') {
      if (depth === 0) start = i;
      depth++;
    } else if (ch === '}') {
      if (depth > 0) {
        depth--;
        if (depth === 0 && start >= 0) {
          const parsed = tryParseJsonCandidate(text.slice(start, i + 1));
          if (parsed) results.push(parsed);
          start = -1;
        }
      }
    }
  }
  return results;
}

function salvageTruncatedJson(text: string): Record<string, unknown> | null {
  const result: Record<string, unknown> = {};
  const strFields = ['homeTeam', 'awayTeam', 'finalScore', 'summary', 'title'];
  for (const field of strFields) {
    const m = text.match(new RegExp(`"${field}"\\s*:\\s*"([^"\\\\]*(?:\\\\.[^"\\\\]*)*)"`));
    if (m && m[1] !== undefined) {
      result[field] = m[1];
    }
  }

  const arrayKeys = ['events', 'readings', 'shots', 'actions', 'scenes'];
  let foundAnyArray = false;
  for (const key of arrayKeys) {
    const keyIdx = text.indexOf(`"${key}"`);
    if (keyIdx < 0) continue;
    const bracketIdx = text.indexOf('[', keyIdx);
    if (bracketIdx < 0) continue;

    const items: unknown[] = [];
    let depth = 0;
    let inStr = false;
    let escaped = false;
    let objStart = -1;

    for (let i = bracketIdx + 1; i < text.length; i++) {
      const ch = text[i];
      if (inStr) {
        if (escaped) {
          escaped = false;
        } else if (ch === '\\') {
          escaped = true;
        } else if (ch === '"') {
          inStr = false;
        }
        continue;
      }
      if (ch === '"') {
        inStr = true;
        continue;
      }
      if (ch === '{') {
        if (depth === 0) objStart = i;
        depth++;
      } else if (ch === '}') {
        depth--;
        if (depth === 0 && objStart >= 0) {
          const parsedItem = tryParseJsonCandidate(text.slice(objStart, i + 1));
          if (parsedItem) {
            items.push(parsedItem);
          }
          objStart = -1;
        }
      } else if (ch === ']' && depth === 0) {
        break;
      }
    }

    result[key] = items;
    foundAnyArray = true;
  }

  if (!foundAnyArray) {
    // Fallback: collect standalone event-like JSON objects even if outer wrapper was truncated
    const looseObjects = extractBalancedJsonObjects(text).filter(
      (obj) => typeof obj.eventType === 'string' || typeof obj.triggerTime === 'number'
    );
    if (looseObjects.length > 0) {
      result.events = looseObjects;
      foundAnyArray = true;
    }
  }

  return foundAnyArray || Object.keys(result).length > 0 ? result : null;
}

function tryExtractJsonObject(rawText: string): Record<string, unknown> | null {
  if (!rawText || typeof rawText !== 'string') return null;

  let cleaned = rawText
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/^\uFEFF/, '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .trim();

  // Handle unclosed <think> prefix if model stopped reasoning mid-tag before or around JSON
  if (/^<think>/i.test(cleaned)) {
    const firstJsonChar = cleaned.search(/[{\[]/);
    cleaned = firstJsonChar >= 0 ? cleaned.slice(firstJsonChar).trim() : '';
  }

  if (!cleaned) return null;

  const direct = tryParseJsonCandidate(cleaned);
  if (direct) return direct;

  // Check ALL markdown fenced code blocks (e.g. ```json ... ```, ```JSON ... ```, ``` ... ```)
  const fenceRegex = /```[a-zA-Z0-9_-]*\s*([\s\S]*?)```/g;
  const fencedCandidates: string[] = [];
  let fenceMatch: RegExpExecArray | null;
  while ((fenceMatch = fenceRegex.exec(cleaned)) !== null) {
    if (fenceMatch[1]?.trim()) {
      fencedCandidates.push(fenceMatch[1].trim());
    }
  }
  for (const block of fencedCandidates) {
    const parsedFence = tryParseJsonCandidate(block);
    if (parsedFence) return parsedFence;
  }

  // Strip unclosed opening/closing markdown code fences
  const unfenced = cleaned
    .replace(/```[a-zA-Z0-9_-]*\s*/g, '')
    .replace(/```/g, '')
    .trim();
  const parsedUnfenced = tryParseJsonCandidate(unfenced);
  if (parsedUnfenced) return parsedUnfenced;

  // Try balanced JSON object extraction (safe even if surrounding prose contains braces)
  const balancedObjects = extractBalancedJsonObjects(unfenced);
  if (balancedObjects.length > 0) {
    // Prefer an object containing expected structured payload keys
    const preferred = balancedObjects.find(
      (o) =>
        Array.isArray(o.events) ||
        Array.isArray(o.readings) ||
        Array.isArray(o.shots) ||
        Array.isArray(o.actions) ||
        Array.isArray(o.scenes)
    );
    if (preferred) return preferred;
    return balancedObjects[balancedObjects.length - 1];
  }

  const firstBrace = unfenced.indexOf('{');
  const lastBrace = unfenced.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    const sliced = tryParseJsonCandidate(unfenced.slice(firstBrace, lastBrace + 1));
    if (sliced) return sliced;
  }

  const firstBracket = unfenced.indexOf('[');
  const lastBracket = unfenced.lastIndexOf(']');
  if (firstBracket >= 0 && lastBracket > firstBracket) {
    const arrSliced = tryParseJsonCandidate(unfenced.slice(firstBracket, lastBracket + 1));
    if (arrSliced) return arrSliced;
  }

  // Salvage complete objects from truncated JSON responses instead of losing the whole transcript part
  const salvaged = salvageTruncatedJson(unfenced);
  if (salvaged) return salvaged;

  return null;
}

function extractJsonObject(rawText: string): Record<string, unknown> {
  const parsed = tryExtractJsonObject(rawText);
  if (parsed) return parsed;
  throw new Error('Model response did not contain valid JSON.');
}

function sanitizeOllamaBaseUrl(raw?: string): string {
  const fallback = (process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434').trim().replace(/\/+$/, '');
  if (!raw || typeof raw !== 'string' || !raw.trim()) return fallback;
  let candidate = raw.trim().replace(/\/+$/, '');
  const hadExplicitScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(candidate);
  if (!hadExplicitScheme) {
    // Support bare "192.168.1.50", "192.168.1.50:11434", "ollama.myhost.com:11434"
    candidate = `http://${candidate}`;
  }
  const allowPrivateLan =
    process.env.ALLOW_PRIVATE_OLLAMA_PROXY === 'true' || !isProd || HOST_IS_LOOPBACK;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return fallback;
    if (!isSafeOutboundOllamaHost(parsed.hostname, allowPrivateLan)) {
      return fallback;
    }
    // Default Ollama port 11434 when user enters a bare IP/host over HTTP without a port
    if (parsed.protocol === 'http:' && !parsed.port) {
      parsed.port = '11434';
    }
    // Strip credentials, query, hash, and path — only hit fixed Ollama API endpoints
    return parsed.origin;
  } catch {
    return fallback;
  }
}

/**
 * sanitizeOllamaBaseUrl + DNS check: a user-supplied host name must not resolve to the cloud
 * metadata service or (on a network-facing server) to a private LAN address.
 * The env-configured OLLAMA_BASE_URL is trusted and not re-checked.
 */
async function resolveOllamaBaseUrl(raw?: string): Promise<string> {
  const fallback = sanitizeOllamaBaseUrl(undefined);
  const baseUrl = sanitizeOllamaBaseUrl(raw);
  if (baseUrl === fallback) return baseUrl;
  const allowPrivateLan =
    process.env.ALLOW_PRIVATE_OLLAMA_PROXY === 'true' || !isProd || HOST_IS_LOOPBACK;
  const hostname = new URL(baseUrl).hostname;
  const safe = await isSafeOutboundHostResolved(hostname, { allowLoopback: true, allowPrivateLan });
  return safe ? baseUrl : fallback;
}

function probeTcpPort(host: string, port: number, timeoutMs = 2200): Promise<{ open: boolean; latencyMs: number; error?: string }> {
  return new Promise((resolve) => {
    const started = Date.now();
    let settled = false;
    const done = (open: boolean, error?: string) => {
      if (settled) return;
      settled = true;
      resolve({ open, latencyMs: Date.now() - started, error });
    };
    const socket = net.createConnection({ host, port });
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => {
      socket.destroy();
      done(true);
    });
    socket.once('timeout', () => {
      socket.destroy();
      done(false, `TCP port ${port} zaman aşımına uğradı (${timeoutMs}ms)`);
    });
    socket.once('error', (err: NodeJS.ErrnoException) => {
      socket.destroy();
      done(false, err.code || err.message || 'TCP bağlantı hatası');
    });
  });
}

function isVisionOllamaModelName(name: string, family = ''): boolean {
  return /(vision|vl\b|vl:|qwen2\.?5?-?vl|qwen3-?vl|llava|gemma-?3|llama-?4|bakllava|minicpm-v|moondream|pixtral|mistral-small3|granite3\.2-vision|internvl|molmo|phi4-?multimodal|kimi-vl|deepseek-vl)/i.test(
    `${name} ${family}`
  );
}

interface MultiProviderRequest {
  provider: AiProviderId;
  ollamaModel?: string;
  ollamaBaseUrl?: string;
  systemPrompt: string;
  userPrompt: string;
  imagesBase64?: Array<{ mimeType: string; data: string; label?: string }>;
  allowJsonFallback?: boolean;
  fallbackJson?: Record<string, unknown>;
}

async function runMultiProviderJson(
  req: MultiProviderRequest
): Promise<{
  providerUsed: AiProviderId;
  modelUsed: string;
  json: Record<string, unknown>;
  jsonFallbackUsed?: boolean;
}> {
  const {
    provider,
    ollamaModel,
    ollamaBaseUrl,
    systemPrompt,
    userPrompt,
    imagesBase64 = [],
    allowJsonFallback = false,
    fallbackJson = { events: [] },
  } = req;

  const parseProviderContent = (
    rawContent: string | undefined,
    providerLabel: string
  ): { json: Record<string, unknown>; jsonFallbackUsed?: boolean } => {
    const trimmed = (rawContent ?? '').trim();
    if (!trimmed) {
      if (allowJsonFallback) {
        console.warn(`[${providerLabel}] Empty model response; returning fallback JSON.`);
        return { json: { ...fallbackJson }, jsonFallbackUsed: true };
      }
      return { json: {} };
    }
    const parsed = tryExtractJsonObject(trimmed);
    if (parsed) {
      return { json: parsed };
    }
    if (allowJsonFallback) {
      console.warn(
        `[${providerLabel}] Non-JSON model response; returning fallback JSON. Preview:`,
        trimmed.slice(0, 180)
      );
      return { json: { ...fallbackJson }, jsonFallbackUsed: true };
    }
    throw new Error('Model response did not contain valid JSON.');
  };

  if (provider === 'openai') {
    const key = process.env.OPENAI_API_KEY;
    if (!hasRealKey(key)) {
      throw new Error('OPENAI_API_KEY is not configured in server environment secrets.');
    }
    const model = process.env.OPENAI_MODEL || 'gpt-4o';
    const userContent: Array<Record<string, unknown>> = [{ type: 'text', text: userPrompt }];
    for (const img of imagesBase64.slice(0, 8)) {
      if (img.label) userContent.push({ type: 'text', text: `Frame: ${img.label}` });
      userContent.push({
        type: 'image_url',
        image_url: { url: `data:${img.mimeType};base64,${img.data}`, detail: 'low' },
      });
    }
    const resp = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify({
        model,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userContent },
        ],
      }),
    });
    const data = (await resp.json()) as {
      error?: { message?: string };
      choices?: Array<{ message?: { content?: string } }>;
    };
    if (!resp.ok) {
      throw new Error(data.error?.message || `OpenAI API error (${resp.status})`);
    }
    const content = data.choices?.[0]?.message?.content;
    const parsed = parseProviderContent(content, 'openai');
    return { providerUsed: 'openai', modelUsed: model, ...parsed };
  }

  if (provider === 'claude') {
    const key = process.env.ANTHROPIC_API_KEY;
    if (!hasRealKey(key)) {
      throw new Error('ANTHROPIC_API_KEY is not configured in server environment secrets.');
    }
    const model = process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5';
    const contentBlocks: Array<Record<string, unknown>> = [];
    for (const img of imagesBase64.slice(0, 8)) {
      if (img.label) contentBlocks.push({ type: 'text', text: `Frame: ${img.label}` });
      contentBlocks.push({
        type: 'image',
        source: { type: 'base64', media_type: img.mimeType, data: img.data },
      });
    }
    contentBlocks.push({
      type: 'text',
      text: `${userPrompt}\n\nReturn ONLY a valid JSON object without markdown wrapping.`,
    });

    const resp = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': key!,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model,
        max_tokens: 4096,
        system: systemPrompt,
        messages: [{ role: 'user', content: contentBlocks }],
      }),
    });
    const data = (await resp.json()) as {
      error?: { message?: string };
      content?: Array<{ type?: string; text?: string }>;
    };
    if (!resp.ok) {
      throw new Error(data.error?.message || `Anthropic Claude API error (${resp.status})`);
    }
    const text = data.content?.find((c) => c.type === 'text')?.text;
    const parsed = parseProviderContent(text, 'claude');
    return { providerUsed: 'claude', modelUsed: model, ...parsed };
  }

  if (provider === 'ollama') {
    const baseUrl = await resolveOllamaBaseUrl(ollamaBaseUrl);
    const model = (ollamaModel || process.env.OLLAMA_MODEL || 'llama3.2-vision').trim();
    const supportsVision = isVisionOllamaModelName(model);

    // Fast pre-flight reachability check (strictly user-controlled: NEVER silently spend Gemini quota!)
    let ollamaReachableFromServer = true;
    const probeController = new AbortController();
    const probeTimer = setTimeout(() => probeController.abort(), 1800);
    try {
      const probe = await fetch(`${baseUrl}/api/version`, {
        redirect: 'error',
        headers: { 'ngrok-skip-browser-warning': 'true' },
        signal: probeController.signal,
      });
      if (!probe.ok) ollamaReachableFromServer = false;
    } catch {
      ollamaReachableFromServer = false;
    } finally {
      clearTimeout(probeTimer);
    }

    if (!ollamaReachableFromServer) {
      throw new Error(
        `Ollama (${baseUrl}) erişilemiyor. Yerel PC'nize bağlanmak için "cloudflared tunnel --url http://localhost:11434" tünel URL'si girin veya üst menüden tercihen Gemini seçin.`
      );
    }

    const sendOllamaChat = async (
      sysText: string,
      usrText: string,
      imgs: string[],
      options: Record<string, number>,
      signal: AbortSignal
    ) => {
      const msg: Record<string, unknown> = { role: 'user', content: usrText };
      if (imgs.length > 0) msg.images = imgs;
      return fetch(`${baseUrl}/api/chat`, {
        redirect: 'error',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'ngrok-skip-browser-warning': 'true',
        },
        signal,
        body: JSON.stringify({
          model,
          stream: false,
          format: 'json',
          options,
          messages: [
            { role: 'system', content: sysText },
            msg,
          ],
        }),
      });
    };

    const rawImages = supportsVision && imagesBase64.length > 0
      ? imagesBase64.slice(0, 6).map((img) => img.data)
      : [];
    const estTokens =
      Math.ceil((systemPrompt.length + userPrompt.length) / 3.2) + rawImages.length * 512 + 1200;
    const desiredCtx = Math.min(16384, Math.max(4096, Math.ceil(estTokens / 1024) * 1024));

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 150000);
    try {
      let resp = await sendOllamaChat(
        systemPrompt,
        userPrompt,
        rawImages,
        { num_predict: 2048, num_ctx: desiredCtx },
        controller.signal
      );

      if (!resp.ok && resp.status === 400) {
        const firstErr = await resp.text().catch(() => '');
        if (/context length|prompt is longer|num_ctx/i.test(firstErr)) {
          // Server/model enforces a tighter context window: retry with compact trimmed prompt
          const compactSys =
            systemPrompt.length > 3000
              ? `${systemPrompt.slice(0, 2200)}\n...\n${systemPrompt.slice(-700)}`
              : systemPrompt;
          const compactUsr =
            userPrompt.length > 2000
              ? `...${userPrompt.slice(-2000)}`
              : userPrompt;
          resp = await sendOllamaChat(
            compactSys,
            compactUsr,
            rawImages.slice(0, 2),
            { num_predict: 1024 },
            controller.signal
          );
        } else {
          clearTimeout(timer);
          throw new Error(
            `Ollama yanıt vermedi (${baseUrl}, HTTP ${resp.status}): ${firstErr.slice(0, 160)}`
          );
        }
      }

      clearTimeout(timer);
      if (!resp.ok) {
        const errBody = await resp.text().catch(() => '');
        if (resp.status === 404 || /not found/i.test(errBody)) {
          throw new Error(
            `Ollama'da "${model}" modeli bulunamadı. "ollama pull ${model}" ile indirin veya Yerel AI sekmesinden yüklü bir model seçin.`
          );
        }
        throw new Error(
          `Ollama yanıt vermedi (${baseUrl}, HTTP ${resp.status}): ${errBody.slice(0, 160)}`
        );
      }
      const data = (await resp.json()) as { message?: { content?: string } };
      const parsed = parseProviderContent(data.message?.content, 'ollama');
      return {
        providerUsed: 'ollama',
        modelUsed: model,
        ...parsed,
      };
    } catch (err) {
      clearTimeout(timer);
      const rawMsg = err instanceof Error ? err.message : String(err);
      if (/fetch failed|ECONNREFUSED|ENOTFOUND|AbortError/i.test(rawMsg)) {
        throw new Error(
          `Ollama (${baseUrl}) erişilemiyor. Yerel PC'nize bağlanmak için tünel URL'si girin veya üst menüden tercihen Gemini seçin.`
        );
      }
      throw err;
    }
  }

  // Explicitly selected: Google Gemini (gemini-4-hydrogen)
  const ai = getGeminiClient();
  const parts: Array<Record<string, unknown>> = [];
  for (const img of imagesBase64.slice(0, 8)) {
    if (img.label) parts.push({ text: `Keyframe (${img.label}):` });
    parts.push({
      inlineData: {
        mimeType: img.mimeType,
        data: img.data,
      },
    });
  }
  parts.push({ text: `${systemPrompt}\n\n${userPrompt}` });

  const { response, modelUsed } = await generateGeminiWithFallback(ai, {
    model: 'gemini-4-hydrogen',
    contents: { parts: parts as never },
    config: {
      responseMimeType: 'application/json',
    },
  });

  const parsed = parseProviderContent(response.text, 'gemini');
  return {
    providerUsed: 'gemini',
    modelUsed,
    ...parsed,
  };
}

// MCP / External Agent Bridge state (ring-buffered history + live snapshot + action queue)
interface McpQueuedAction {
  id: string;
  createdAt: number;
  source: string;
  action: Record<string, unknown>;
}

interface McpCommandRecord {
  id: string;
  createdAt: number;
  updatedAt: number;
  source: string;
  actionType: string;
  status: 'queued' | 'dispatched' | 'applied' | 'error';
  detail?: string;
}

const ALLOWED_MCP_ACTION_TYPES = new Set([
  'assemble_match_highlights',
  'assemble_auto_edit',
  'set_lut',
  'set_color',
  'set_speed',
  'split_clip',
  'trim_clip',
  'move_clip',
  'delete_clip',
  'duplicate_clip',
  'add_transition',
  'clear_transitions',
  'set_video_effect',
  'clear_effect',
  'set_audio',
  'set_aspect_ratio',
  'set_crop_fit',
  'transcribe_media',
  'translate_captions',
  'dub_project',
  'toggle_captions',
  'detect_speakers',
  'scan_viral_clips',
  'set_caption_style',
  'bleep_words',
  'remove_silences',
  'jump_cut_silences',
  'cut_to_beat',
  'auto_balance_audio',
  'reverse_clip',
  'freeze_frame',
  'detach_audio',
  'add_text_layer',
  'add_solid_layer',
  'update_text_layer',
  'update_solid_layer',
  'add_marker',
  'set_in_out',
  'ripple_delete',
  'close_gaps',
  'seek',
  'zoom_timeline',
  'undo',
  'redo',
  // Pro editor commands (range cutting, filler words, transcript cutting, framing/motion, audio automation, batch/B-roll, packaging/export)
  'cut_range',
  'keep_range',
  'remove_filler_words',
  'cut_by_transcript',
  'run_face_tracking',
  'set_transform',
  'add_zoom_punch',
  'auto_duck_music',
  'set_audio_fade',
  'enhance_speech',
  'add_media_to_timeline',
  'apply_transition_all',
  'split_by_interval',
  'reorder_clip',
  'generate_chapters',
  'auto_broll',
  'add_lower_third',
  'convert_to_shorts',
  'open_export',
]);

const ALLOWED_THEME_TEMPLATE_IDS = new Set([
  'trailer',
  'teaser',
  'movie_summary',
  'video_summary',
  'match_highlights',
  'reels',
  'music_montage',
  'documentary',
  'product_promo',
]);

const MCP_THEME_CATALOG = [
  { id: 'trailer', name: 'Cinema Movie Trailer (Film Fragmanı)', defaultDurationSec: 35, aspectRatio: '16:9' },
  { id: 'teaser', name: 'Atmospheric Teaser (Gizemli Tanıtım)', defaultDurationSec: 18, aspectRatio: '16:9' },
  { id: 'movie_summary', name: 'Movie / Series Story Summary (Film / Dizi Özeti)', defaultDurationSec: 90, aspectRatio: '16:9' },
  { id: 'video_summary', name: 'Smart Video Summary (Akıllı Video Özeti)', defaultDurationSec: 60, aspectRatio: '16:9' },
  { id: 'match_highlights', name: 'Match Highlights Broadcast (Maç Özeti)', defaultDurationSec: 150, aspectRatio: '16:9' },
  { id: 'reels', name: 'Viral Reels / Shorts (9:16)', defaultDurationSec: 20, aspectRatio: '9:16' },
  { id: 'music_montage', name: 'Music Beat Montage (Müzik Klibi)', defaultDurationSec: 30, aspectRatio: '16:9' },
  { id: 'documentary', name: 'Documentary Story (Belgesel)', defaultDurationSec: 45, aspectRatio: '16:9' },
  { id: 'product_promo', name: 'Product Launch Promo (Ürün Tanıtımı)', defaultDurationSec: 20, aspectRatio: '16:9' },
];

const MCP_TOOL_DEFINITIONS = [
  {
    name: 'get_timeline_state',
    description:
      'Read the live studio timeline snapshot including project name, total duration, playhead position, aspect ratio, tracks, all clips (with id, name, trackId, startTime, duration, speed, volume, lut, videoEffect, transitions), markers, media assets, and caption count.',
    inputSchema: { type: 'object', properties: {}, required: [] },
  },
  {
    name: 'execute_prompt',
    description:
      'Execute any natural-language editing instruction (Turkish or English) against the live timeline using the studio AI planner and immediately queue the resulting NLE actions onto the editor.',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string', description: 'Full natural-language editing instruction' },
        language: { type: 'string', enum: ['tr', 'en'], default: 'tr' },
        provider: { type: 'string', enum: ['gemini', 'openai', 'claude', 'ollama'] },
      },
      required: ['prompt'],
    },
  },
  {
    name: 'assemble_theme_edit',
    description:
      'Assemble a complete multi-clip themed cut edit on the timeline (Film Trailer, Movie/Series Summary, Smart Video Summary, Match Highlights, Teaser, Reels, Music Montage, Documentary, Product Promo).',
    inputSchema: {
      type: 'object',
      properties: {
        templateId: {
          type: 'string',
          enum: [
            'trailer',
            'teaser',
            'movie_summary',
            'video_summary',
            'match_highlights',
            'reels',
            'music_montage',
            'documentary',
            'product_promo',
          ],
        },
        targetDurationSec: { type: 'number', description: 'Desired output length in seconds (10..600)' },
        pacing: { type: 'string', enum: ['fast', 'balanced', 'cinematic'] },
        includeTitleCards: { type: 'boolean' },
        includeReplays: { type: 'boolean', description: 'Include V2 slow-mo L-cut replays for match highlights' },
        prompt: { type: 'string', description: 'Optional creative direction or title hint' },
        homeTeam: { type: 'string' },
        awayTeam: { type: 'string' },
      },
      required: ['templateId'],
    },
  },
  {
    name: 'apply_edit_actions',
    description:
      'Batch-queue one or more structured NLE actions atomically (transcribe_media, translate_captions, toggle_captions, detect_speakers, scan_viral_clips, split_clip, trim_clip, move_clip, delete_clip, ripple_delete, duplicate_clip, add_transition, clear_transitions, set_video_effect, clear_effect, set_lut, set_color, set_speed, set_audio, set_aspect_ratio, set_crop_fit, set_caption_style, bleep_words, jump_cut_silences, cut_to_beat, auto_balance_audio, reverse_clip, freeze_frame, detach_audio, add_text_layer, add_solid_layer, update_text_layer, update_solid_layer, add_marker, set_in_out, close_gaps, seek, zoom_timeline, undo, redo).',
    inputSchema: {
      type: 'object',
      properties: {
        actions: {
          type: 'array',
          items: { type: 'object', properties: { type: { type: 'string' } }, required: ['type'] },
        },
      },
      required: ['actions'],
    },
  },
  {
    name: 'split_clip',
    description: 'Split a clip on the timeline at a specific timestamp in seconds.',
    inputSchema: {
      type: 'object',
      properties: {
        clipId: { type: 'string', description: 'Optional clip ID; defaults to selected or active clip' },
        timeSec: { type: 'number', description: 'Timestamp in seconds to cut at' },
      },
      required: ['timeSec'],
    },
  },
  {
    name: 'trim_clip',
    description: 'Trim the start and/or end of a clip by seconds.',
    inputSchema: {
      type: 'object',
      properties: {
        clipId: { type: 'string' },
        trimStartSec: { type: 'number' },
        trimEndSec: { type: 'number' },
      },
    },
  },
  {
    name: 'move_clip',
    description: 'Move a clip to a new timeline start time and/or target track (e.g., V1, V2, A1).',
    inputSchema: {
      type: 'object',
      properties: {
        clipId: { type: 'string' },
        startTime: { type: 'number' },
        trackId: { type: 'string' },
      },
      required: ['startTime'],
    },
  },
  {
    name: 'delete_clip',
    description: 'Delete a clip (optionally ripple-deleting to close the resulting gap).',
    inputSchema: {
      type: 'object',
      properties: {
        clipId: { type: 'string' },
        ripple: { type: 'boolean', default: true },
      },
    },
  },
  {
    name: 'add_transition',
    description: 'Apply a video transition directly on a clip cut seam (cross_dissolve, dip_black, dip_white, slide_left, slide_right, wipe, zoom_in, whip_pan, blur_dissolve, glitch_cut).',
    inputSchema: {
      type: 'object',
      properties: {
        clipId: { type: 'string' },
        transitionIn: { type: 'string' },
        transitionOut: { type: 'string' },
        transitionDurationSec: { type: 'number' },
      },
    },
  },
  {
    name: 'set_video_effect',
    description: 'Apply or remove a visual overlay effect on the FX overlay lane (vhs_retro, rgb_glitch, cinema_bars, dreamy_glow, light_leak, vignette_focus, shake, zoom_pulse, blur_focus, motion_sway, flash_strobe, chromatic_aberration, crt_scanlines, mirror_split, none).',
    inputSchema: {
      type: 'object',
      properties: {
        clipId: { type: 'string' },
        effectId: { type: 'string' },
        effectIntensity: { type: 'number', description: '0.1 to 1.0' },
      },
      required: ['effectId'],
    },
  },
  {
    name: 'set_color_grade',
    description: 'Apply a color LUT and/or fine color grading controls to a clip or all clips.',
    inputSchema: {
      type: 'object',
      properties: {
        clipId: { type: 'string' },
        lut: { type: 'string', enum: ['none', 'kodachrome', 'teal_orange', 'matte_film', 'noir', 'rec709'] },
        exposure: { type: 'number' },
        contrast: { type: 'number' },
        saturation: { type: 'number' },
        temperature: { type: 'number' },
        tint: { type: 'number' },
        vignette: { type: 'number' },
      },
    },
  },
  {
    name: 'set_speed',
    description: 'Change clip playback speed (0.25x..4.0x) and optional speed ramp curve.',
    inputSchema: {
      type: 'object',
      properties: {
        clipId: { type: 'string' },
        speed: { type: 'number' },
        speedRamp: { type: 'string', enum: ['constant', 'ease_in_out', 'bullet_dip', 'flash_fast'] },
      },
      required: ['speed'],
    },
  },
  {
    name: 'add_text_or_marker',
    description: 'Add a text title overlay on the timeline or place a labeled timeline marker.',
    inputSchema: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: ['text', 'marker'] },
        text: { type: 'string' },
        timeSec: { type: 'number' },
      },
      required: ['kind', 'text'],
    },
  },
  {
    name: 'set_aspect_and_framing',
    description: 'Change canvas aspect ratio (16:9, 9:16, 4:5, 1:1, free) and crop fit mode (fill/fit).',
    inputSchema: {
      type: 'object',
      properties: {
        aspectRatio: { type: 'string', enum: ['16:9', '9:16', '4:5', '1:1', 'free'] },
        fitMode: { type: 'string', enum: ['fill', 'fit'] },
      },
    },
  },
  {
    name: 'transcribe_media',
    description:
      'Run the studio built-in speech-to-text engine (configured local Whisper/Seda ONNX model) on the loaded video/audio clip to generate word-synced transcript and T1 subtitles automatically.',
    inputSchema: {
      type: 'object',
      properties: {
        transcriptionLang: {
          type: 'string',
          enum: ['auto', 'tr', 'en', 'de', 'fr', 'es', 'ar', 'ru', 'ja', 'ko', 'zh', 'pt', 'it'],
          default: 'auto',
        },
        showCaptions: { type: 'boolean', default: true },
      },
    },
  },
  {
    name: 'translate_captions',
    description:
      'Translate the active T1 transcript/subtitles into a target language on Track T2 (original / translated / dual display).',
    inputSchema: {
      type: 'object',
      properties: {
        targetLang: {
          type: 'string',
          enum: ['tr', 'en', 'de', 'fr', 'es', 'ar', 'ru', 'ja', 'ko', 'zh', 'pt', 'it'],
        },
        displayMode: { type: 'string', enum: ['original', 'translation', 'dual'] },
      },
    },
  },
  {
    name: 'toggle_captions',
    description: 'Show or hide subtitles on video preview and configure original/translated/dual mode.',
    inputSchema: {
      type: 'object',
      properties: {
        showCaptions: { type: 'boolean' },
        displayMode: { type: 'string', enum: ['original', 'translation', 'dual'] },
        showSpeakerNames: { type: 'boolean' },
      },
    },
  },
  {
    name: 'detect_speakers',
    description: 'Run acoustic speaker diarization on the transcript to identify and label speakers.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'scan_viral_clips',
    description: 'Scan the loaded video and transcript for high-engagement 9:16 viral short clip candidates.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'navigate_timeline',
    description: 'Seek playhead, zoom/fit timeline view, set In/Out range, close gaps, or undo/redo.',
    inputSchema: {
      type: 'object',
      properties: {
        seekSec: { type: 'number' },
        zoomMode: { type: 'string', enum: ['fit', 'in', 'out'] },
        pxPerSec: { type: 'number' },
        inPoint: { type: 'number' },
        outPoint: { type: 'number' },
        closeGaps: { type: 'boolean' },
        historyStep: { type: 'string', enum: ['undo', 'redo'] },
      },
    },
  },
];

let latestTimelineSnapshot: Record<string, unknown> = {
  projectName: 'Yeni Proje',
  duration: 0,
  playhead: 0,
  aspectRatio: '16:9',
  clips: [],
  tracks: [],
  markers: [],
  assets: [],
  captionsCount: 0,
  updatedAt: Date.now(),
};
const mcpActionQueue: McpQueuedAction[] = [];
const mcpCommandHistory: McpCommandRecord[] = [];

function recordMcpHistory(entry: McpCommandRecord) {
  mcpCommandHistory.unshift(entry);
  if (mcpCommandHistory.length > 60) {
    mcpCommandHistory.length = 60;
  }
}

function enqueueValidatedMcpAction(
  action: Record<string, unknown>,
  source = 'mcp-agent'
): McpQueuedAction | null {
  const rawType = typeof action?.type === 'string' ? action.type.trim() : '';
  if (!ALLOWED_MCP_ACTION_TYPES.has(rawType)) {
    return null;
  }
  const safeSource = String(source || 'mcp-agent').slice(0, 48);
  const item: McpQueuedAction = {
    id: `mcp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    createdAt: Date.now(),
    source: safeSource,
    action: { ...action, type: rawType },
  };
  mcpActionQueue.push(item);
  if (mcpActionQueue.length > 100) {
    mcpActionQueue.splice(0, mcpActionQueue.length - 100);
  }
  recordMcpHistory({
    id: item.id,
    createdAt: item.createdAt,
    updatedAt: item.createdAt,
    source: safeSource,
    actionType: rawType,
    status: 'queued',
  });
  return item;
}

async function planMagicEditActions(params: {
  prompt: string;
  language: 'tr' | 'en';
  provider: AiProviderId;
  ollamaModel?: string;
  ollamaBaseUrl?: string;
  timelineSummary?: Record<string, unknown>;
  sceneAnalyses?: Array<Record<string, unknown>>;
}): Promise<{
  engine: AiProviderId;
  modelUsed: string;
  summary: string;
  actions: Array<Record<string, unknown>>;
}> {
  const {
    prompt,
    language,
    provider,
    ollamaModel,
    ollamaBaseUrl,
    timelineSummary,
    sceneAnalyses = [],
  } = params;

  const systemPrompt = `You are ClipCut Magic, an expert full-control non-linear video editor (NLE) and AI director agent.
Translate any natural-language editing request into a precise JSON object containing "summary" and an executable "actions" array that fully accomplishes the user's goal in one turn.`;

  const userPrompt = `User instruction (${language === 'tr' ? 'Turkish' : 'English'}): "${prompt}"

Current timeline state JSON:
${JSON.stringify(timelineSummary ?? {}, null, 2)}

Video Scene Understanding (if available):
${JSON.stringify(sceneAnalyses ?? [], null, 2)}

Supported action types and their parameters:
${MAGIC_ACTION_CATALOG}

Return strictly valid JSON:
{
  "summary": "Concise 1-2 sentence explanation in ${language === 'tr' ? 'Turkish' : 'English'}",
  "actions": [ { "type": "..." } ]
}`;

  const result = await runMultiProviderJson({
    provider,
    ollamaModel,
    ollamaBaseUrl,
    systemPrompt,
    userPrompt,
    allowJsonFallback: true,
    fallbackJson: { summary: '', actions: [] },
  });

  let rawActions = Array.isArray(result.json.actions)
    ? (result.json.actions as Array<Record<string, unknown>>).filter(
        (a) => a && typeof a === 'object' && typeof a.type === 'string' && ALLOWED_MCP_ACTION_TYPES.has(a.type)
      )
    : [];

  // Deterministic intent guard so explicit Match Highlights ("maç özeti") or specific themes
  // are never misrouted into Cinema Trailer ("trailer") by an LLM omitting or guessing templateId.
  const normPrompt = prompt.toLocaleLowerCase('tr-TR').replace(/\u0307/g, '');
  const isExplicitMatchPrompt =
    /(maç|mac|futbol|football|soccer|derbi|gol|penaltı|penalty)/.test(normPrompt) &&
    /(özet|ozet|highlight|summary|kurgu|kes|hazırla|hazirla|çıkar|cikar|oluştur|olustur|yap|edit|clip)/.test(
      normPrompt
    );
  const explicitThemeTemplate =
    !isExplicitMatchPrompt &&
    /(özet|ozet|recap|summary|fragman|trailer|teaser|montaj|montage|belgesel|documentary|tanıtım|tanitim|promo)/.test(
      normPrompt
    )
      ? normPrompt.includes('fragman') || normPrompt.includes('trailer')
        ? 'trailer'
        : normPrompt.includes('teaser')
          ? 'teaser'
          : normPrompt.includes('film') ||
              normPrompt.includes('dizi') ||
              normPrompt.includes('movie') ||
              normPrompt.includes('series') ||
              normPrompt.includes('sinema')
            ? 'movie_summary'
            : normPrompt.includes('belgesel') || normPrompt.includes('documentary')
              ? 'documentary'
              : normPrompt.includes('montaj') || normPrompt.includes('montage')
                ? 'music_montage'
                : normPrompt.includes('ürün') || normPrompt.includes('urun') || normPrompt.includes('promo')
                  ? 'product_promo'
                  : 'video_summary'
      : null;

  if (isExplicitMatchPrompt) {
    let matched = false;
    rawActions = rawActions.map((a) => {
      if (a.type === 'assemble_match_highlights' || a.type === 'assemble_auto_edit') {
        matched = true;
        return {
          ...a,
          type: 'assemble_match_highlights',
          templateId: 'match_highlights',
          prompt: typeof a.prompt === 'string' && a.prompt.trim() ? a.prompt : prompt,
        };
      }
      return a;
    });
    if (!matched) {
      rawActions.unshift({
        type: 'assemble_match_highlights',
        templateId: 'match_highlights',
        includeReplays: true,
        includeTitleCards: true,
        prompt,
      });
    }
  } else if (explicitThemeTemplate) {
    let matched = false;
    rawActions = rawActions.map((a) => {
      if (a.type === 'assemble_auto_edit') {
        matched = true;
        return {
          ...a,
          templateId: explicitThemeTemplate,
          prompt: typeof a.prompt === 'string' && a.prompt.trim() ? a.prompt : prompt,
        };
      }
      return a;
    });
    if (!matched) {
      rawActions.unshift({
        type: 'assemble_auto_edit',
        templateId: explicitThemeTemplate,
        includeTitleCards: true,
        prompt,
      });
    }
  }

  return {
    engine: result.providerUsed,
    modelUsed: result.modelUsed,
    summary: String(result.json.summary ?? ''),
    actions: rawActions,
  };
}

async function startServer() {
  const app = express();
  // Reject requests whose Host header is not a loopback name while bound to loopback (DNS rebinding).
  app.use(createHostHeaderGuard(HOST));
  app.use(securityHeadersMiddleware);
  // Vite's dev server injects inline scripts, so the CSP only applies to the built app.
  if (isProd) app.use(createCspMiddleware(resolveCspMode(process.env.CSP_MODE)));
  // Browsers mark requests from other sites (or other localhost ports); refuse them on the API.
  const trustProxy = resolveTrustProxy(process.env);
  if (trustProxy !== undefined) app.set('trust proxy', trustProxy);
  app.use('/api', createForbiddenLogger());
  app.use('/api', createCrossSiteGuard(process.env.ALLOWED_ORIGINS, { trustForwardedHost: trustProxy !== undefined }));

  // Scoped payload limits: large JSON payloads are accepted only on media/frame endpoints;
  // all other API routes enforce a tight 2 MB cap.
  const largeMediaJson = express.json({ limit: '30mb' });
  const visionJson = express.json({ limit: '15mb' });
  const defaultJson = express.json({ limit: '2mb' });
  const largeMediaPaths = new Set([
    '/api/transcribe',
    '/api/video-understand',
    '/api/ai/scoreboard-ocr',
  ]);
  app.use((req, res, next) => {
    // The GPU queue streams media and parses its own (larger) JSON bodies.
    if (req.path.startsWith('/gpu-worker/') || req.path.startsWith('/api/gpu/')) {
      next();
      return;
    }
    if (largeMediaPaths.has(req.path)) {
      largeMediaJson(req, res, next);
      return;
    }
    if (req.path === '/api/ollama/chat') {
      visionJson(req, res, next);
      return;
    }
    defaultJson(req, res, next);
  });

  // ---- Local user accounts (login / sign-up) ----
  const authConfig = resolveAuthConfig(process.env, { hostIsLoopback: HOST_IS_LOOPBACK });
  for (const warning of authConfig.warnings) console.warn(`[auth] ${warning}`);
  const auth = createAuthService(authConfig);
  app.use('/api/auth', auth.router);
  // External agents drive the studio through these routes; they keep their own
  // MCP_AUTH_TOKEN check (createMcpAuthMiddleware below) instead of a login session.
  const mcpAgentRoutes = new Set([
    '/mcp',
    '/mcp/timeline/command',
    '/mcp/timeline/batch',
    '/mcp/prompt',
  ]);
  // Read-only MCP routes an agent may also read with a valid MCP_AUTH_TOKEN.
  const mcpTokenReadable = new Set(['/mcp/tools', '/mcp/history']);
  const requireLogin = auth.requireAuth({
    allowMcpToken: (req) =>
      req.method === 'GET' && mcpTokenReadable.has(req.path) && hasValidMcpToken(req),
  });
  app.use('/api', (req, res, next) => {
    if (req.path === '/health' || req.path === '/auth' || req.path.startsWith('/auth/')) {
      next();
      return;
    }
    if (req.method === 'POST' && mcpAgentRoutes.has(req.path)) {
      next();
      return;
    }
    requireLogin(req, res, next);
  });

  // Sliding-window rate limits for AI & automation endpoints
  const aiRateLimit = createRateLimiter({ windowMs: 60_000, max: 60, keyPrefix: 'ai' });
  const mcpRateLimit = createRateLimiter({ windowMs: 60_000, max: 120, keyPrefix: 'mcp' });
  const mcpAuth = createMcpAuthMiddleware(undefined, { requireToken: !HOST_IS_LOOPBACK });

  app.use(
    [
      '/api/chat-agent',
      '/api/chat-edit',
      '/api/magic-edit',
      '/api/transcribe',
      '/api/translate-transcript',
      '/api/video-understand',
      '/api/auto-edit-template',
      '/api/viral-score',
      '/api/viral-transcript',
      '/api/tts',
      '/api/ai',
      '/api/ollama',
    ],
    aiRateLimit
  );
  app.use('/api/mcp', mcpRateLimit);
  app.use(
    ['/api/mcp/timeline/command', '/api/mcp/timeline/batch', '/api/mcp/prompt'],
    mcpAuth
  );
  app.post('/api/mcp', mcpAuth);

  // GPU worker queue (Faz 2): clients use /api/gpu, Python workers pull from /gpu-worker.
  app.use('/api/gpu', createRateLimiter({ windowMs: 60_000, max: 300, keyPrefix: 'gpu' }));
  try {
    registerGpuRoutes(app, {
      dataDir: process.env.DATA_DIR?.trim() || path.join(process.cwd(), 'data'),
      workerToken: process.env.GPU_WORKER_TOKEN,
      maxMediaBytes: (Number(process.env.GPU_MEDIA_MAX_MB) || 4096) * 1024 * 1024,
    });
    if (!process.env.GPU_WORKER_TOKEN?.trim()) {
      console.log('[gpu] GPU_WORKER_TOKEN is not set; the GPU worker queue stays closed to workers.');
    }
  } catch (err) {
    // A read-only data folder must not stop the studio itself.
    console.warn(`[gpu] GPU queue is off: ${err instanceof Error ? err.message : String(err)}`);
    app.get('/api/gpu/status', (_req, res) => {
      res.json({ configured: false, online: false, capabilities: [], workers: [] });
    });
  }

  // Health & Multi-Provider Status Endpoint
  app.get('/api/health', (_req, res) => {
    const providers = getProviderStatuses();
    res.json({
      ok: true,
      geminiReady: providers.find((p) => p.id === 'gemini')?.configured ?? false,
      providers,
      mcpEndpoint: '/api/mcp',
      mcpTimelineEndpoint: '/api/mcp/timeline',
      mcpToolsEndpoint: '/api/mcp/tools',
    });
  });

  app.get('/api/ai/providers', (_req, res) => {
    res.json({ providers: getProviderStatuses() });
  });

  // Live Local Ollama Model Discovery (queries ${OLLAMA_BASE_URL}/api/tags + curated vision presets)
  app.get('/api/ollama/models', async (req, res) => {
    const queryBaseUrl = typeof req.query.baseUrl === 'string' ? req.query.baseUrl : undefined;
    const baseUrl = await resolveOllamaBaseUrl(queryBaseUrl);
    const recommendedPresets = [
      { name: 'llama3.2-vision', sizeLabel: '7.9 GB', supportsVision: true, installed: false, family: 'llama' },
      { name: 'qwen2.5vl:7b', sizeLabel: '6.0 GB', supportsVision: true, installed: false, family: 'qwen2.5vl' },
      { name: 'gemma3:12b', sizeLabel: '8.1 GB', supportsVision: true, installed: false, family: 'gemma3' },
      { name: 'llava:13b', sizeLabel: '8.0 GB', supportsVision: true, installed: false, family: 'llava' },
      { name: 'mistral-small3.1', sizeLabel: '15 GB', supportsVision: true, installed: false, family: 'mistral' },
      { name: 'llama3.1:8b', sizeLabel: '4.9 GB', supportsVision: false, installed: false, family: 'llama' },
      { name: 'qwen2.5:14b', sizeLabel: '9.0 GB', supportsVision: false, installed: false, family: 'qwen2.5' },
    ];

    const isVisionModelName = isVisionOllamaModelName;

    const formatBytes = (bytes?: number) => {
      if (!bytes || !Number.isFinite(bytes)) return '';
      const gb = bytes / (1024 * 1024 * 1024);
      if (gb >= 1) return `${gb.toFixed(1)} GB`;
      return `${Math.max(1, Math.round(bytes / (1024 * 1024)))} MB`;
    };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2500);

    try {
      const resp = await fetch(`${baseUrl}/api/tags`, {
        redirect: 'error',
        headers: { 'ngrok-skip-browser-warning': 'true' },
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status}`);
      }
      const data = (await resp.json()) as {
        models?: Array<{
          name?: string;
          size?: number;
          details?: { parameter_size?: string; family?: string };
        }>;
      };
      const installedModels = (Array.isArray(data.models) ? data.models : [])
        .filter((m) => typeof m.name === 'string' && m.name.trim().length > 0)
        .map((m) => {
          const name = m.name!.trim();
          const family = m.details?.family || '';
          return {
            name,
            sizeLabel: m.details?.parameter_size || formatBytes(m.size) || 'Local',
            supportsVision: isVisionModelName(name, family),
            installed: true,
            family,
          };
        });

      const seen = new Set(installedModels.map((m) => m.name.toLowerCase()));
      const merged = [
        ...installedModels,
        ...recommendedPresets.filter((p) => !seen.has(p.name.toLowerCase())),
      ];

      res.json({
        reachable: true,
        baseUrl,
        installedCount: installedModels.length,
        models: merged,
      });
    } catch (err) {
      clearTimeout(timer);
      const causeObj = (err as { cause?: { message?: string; cause?: { message?: string } } })?.cause;
      const causeMsg = causeObj?.cause?.message || causeObj?.message || '';
      const baseMsg = err instanceof Error ? err.message : String(err);
      const errMsg = causeMsg ? `${baseMsg} (${causeMsg})` : baseMsg;
      res.json({
        reachable: false,
        baseUrl,
        installedCount: 0,
        models: recommendedPresets,
        error: errMsg,
      });
    }
  });

  // Live Ollama Health & OLLAMA_ORIGINS="*" Verifier (server-side mirror of Tauri Rust probe)
  app.get('/api/ollama/health', async (req, res) => {
    const queryBaseUrl = typeof req.query.baseUrl === 'string' ? req.query.baseUrl : undefined;
    const baseUrl = await resolveOllamaBaseUrl(queryBaseUrl);
    const started = Date.now();
    const probeOrigin = 'https://probe.clipcut.local';
    const envOllamaOrigins = process.env.OLLAMA_ORIGINS ?? null;

    const ctrl1 = new AbortController();
    const timer1 = setTimeout(() => ctrl1.abort(), 2200);
    let httpStatus: number | null = null;
    let ollamaRunning = false;
    let installedModelsCount = 0;

    try {
      const resp = await fetch(`${baseUrl}/api/tags`, {
        redirect: 'error',
        headers: { 'ngrok-skip-browser-warning': 'true' },
        signal: ctrl1.signal,
      });
      clearTimeout(timer1);
      httpStatus = resp.status;
      if (resp.ok) {
        ollamaRunning = true;
        const data = (await resp.json().catch(() => ({}))) as { models?: unknown[] };
        installedModelsCount = Array.isArray(data.models) ? data.models.length : 0;
      }
    } catch (err) {
      clearTimeout(timer1);
      const errMsg = err instanceof Error ? err.message : String(err);
      res.json({
        port11434Open: false,
        ollamaRunning: false,
        originsWildcardActive: false,
        corsHeader: null,
        envOllamaOrigins,
        httpStatus: null,
        installedModelsCount: 0,
        latencyMs: Date.now() - started,
        checkedEndpoint: baseUrl,
        source: 'server',
        status: 'offline',
        message: `Port 11434 yanıt vermiyor (${errMsg})`,
      });
      return;
    }

    let corsHeader: string | null = null;
    let originsWildcardActive = false;

    const ctrl2 = new AbortController();
    const timer2 = setTimeout(() => ctrl2.abort(), 2200);
    try {
      let corsResp = await fetch(`${baseUrl}/api/tags`, {
        redirect: 'error',
        method: 'OPTIONS',
        headers: {
          Origin: probeOrigin,
          'Access-Control-Request-Method': 'GET',
          'ngrok-skip-browser-warning': 'true',
        },
        signal: ctrl2.signal,
      });
      if (
        corsResp.status === 404 ||
        corsResp.status === 405 ||
        !corsResp.headers.get('access-control-allow-origin')
      ) {
        corsResp = await fetch(`${baseUrl}/api/tags`, {
          redirect: 'error',
          method: 'GET',
          headers: {
            Origin: probeOrigin,
            'ngrok-skip-browser-warning': 'true',
          },
          signal: ctrl2.signal,
        });
      }
      clearTimeout(timer2);
      corsHeader = corsResp.headers.get('access-control-allow-origin');
      const allowedStatus = corsResp.status >= 200 && corsResp.status < 300;
      const trimmed = (corsHeader || '').trim();
      originsWildcardActive =
        allowedStatus && (trimmed === '*' || trimmed.toLowerCase() === probeOrigin);
    } catch {
      clearTimeout(timer2);
    }

    // When the backend server itself reaches Ollama (e.g. remote VPS/LAN IP or same-host server),
    // all AI calls can route cleanly through the server proxy even without browser CORS headers.
    const status = !ollamaRunning ? 'offline' : 'ready';
    const parsedCheck = new URL(baseUrl);
    const portLabel = parsedCheck.port || (parsedCheck.protocol === 'https:' ? '443' : '80');
    const message = !ollamaRunning
      ? `Port ${portLabel} açık ancak HTTP ${httpStatus ?? 0} döndürdü.`
      : originsWildcardActive
        ? `Ollama (${parsedCheck.hostname}:${portLabel}) aktif · CORS doğrulandı · ${installedModelsCount} model yüklü.`
        : `Ollama (${parsedCheck.hostname}:${portLabel}) sunucu bağlantısıyla aktif · ${installedModelsCount} model yüklü.`;

    res.json({
      port11434Open: true,
      ollamaRunning,
      originsWildcardActive,
      corsHeader,
      envOllamaOrigins,
      httpStatus,
      installedModelsCount,
      latencyMs: Date.now() - started,
      checkedEndpoint: baseUrl,
      source: 'server',
      status,
      message,
    });
  });

  // Active TCP Port + Ollama API Probe for local & remote server IPs (e.g. 192.168.1.50:11434 or VPS IP)
  app.get('/api/ollama/probe', async (req, res) => {
    const queryBaseUrl = typeof req.query.baseUrl === 'string' ? req.query.baseUrl : undefined;
    const baseUrl = await resolveOllamaBaseUrl(queryBaseUrl);
    const parsed = new URL(baseUrl);
    const host = parsed.hostname.replace(/^\[|\]$/g, '');
    const port = Number(parsed.port || (parsed.protocol === 'https:' ? 443 : 80));
    const started = Date.now();

    const tcp = await probeTcpPort(host, port, 2400);
    if (!tcp.open) {
      res.json({
        tcpOpen: false,
        ollamaRunning: false,
        host,
        port,
        checkedEndpoint: baseUrl,
        latencyMs: tcp.latencyMs,
        version: null,
        installedCount: 0,
        models: [],
        error: tcp.error || `${host}:${port} portu kapalı veya ulaşılamıyor.`,
      });
      return;
    }

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 3500);
    try {
      const [tagsResp, verResp] = await Promise.all([
        fetch(`${baseUrl}/api/tags`, {
          redirect: 'error',
          headers: { 'ngrok-skip-browser-warning': 'true' },
          signal: ctrl.signal,
        }),
        fetch(`${baseUrl}/api/version`, {
          redirect: 'error',
          headers: { 'ngrok-skip-browser-warning': 'true' },
          signal: ctrl.signal,
        }).catch(() => null),
      ]);
      clearTimeout(timer);

      let version: string | null = null;
      if (verResp && verResp.ok) {
        const vData = (await verResp.json().catch(() => ({}))) as { version?: string };
        if (typeof vData.version === 'string') version = vData.version;
      }

      if (!tagsResp.ok) {
        res.json({
          tcpOpen: true,
          ollamaRunning: false,
          host,
          port,
          checkedEndpoint: baseUrl,
          latencyMs: Date.now() - started,
          version,
          installedCount: 0,
          models: [],
          error: `Port ${port} açık ancak Ollama API HTTP ${tagsResp.status} döndürdü.`,
        });
        return;
      }

      const data = (await tagsResp.json().catch(() => ({}))) as {
        models?: Array<{
          name?: string;
          size?: number;
          details?: { parameter_size?: string; family?: string };
        }>;
      };
      const installed = (Array.isArray(data.models) ? data.models : [])
        .filter((m) => typeof m.name === 'string' && m.name.trim().length > 0)
        .map((m) => {
          const name = m.name!.trim();
          const family = m.details?.family || '';
          const sizeBytes = m.size;
          const sizeLabel =
            m.details?.parameter_size ||
            (sizeBytes && Number.isFinite(sizeBytes)
              ? sizeBytes >= 1024 * 1024 * 1024
                ? `${(sizeBytes / (1024 * 1024 * 1024)).toFixed(1)} GB`
                : `${Math.max(1, Math.round(sizeBytes / (1024 * 1024)))} MB`
              : 'Local');
          return {
            name,
            sizeLabel,
            supportsVision: isVisionOllamaModelName(name, family),
            installed: true,
            family,
          };
        });

      res.json({
        tcpOpen: true,
        ollamaRunning: true,
        host,
        port,
        checkedEndpoint: baseUrl,
        latencyMs: Date.now() - started,
        version,
        installedCount: installed.length,
        models: installed,
        error: null,
      });
    } catch (err) {
      clearTimeout(timer);
      const msg = err instanceof Error ? err.message : String(err);
      res.json({
        tcpOpen: true,
        ollamaRunning: false,
        host,
        port,
        checkedEndpoint: baseUrl,
        latencyMs: Date.now() - started,
        version: null,
        installedCount: 0,
        models: [],
        error: `Port ${port} açık ancak Ollama yanıt vermedi (${msg}).`,
      });
    }
  });

  // Server-side Ollama JSON Chat Proxy (enables remote HTTP server IP:port Ollama from HTTPS browsers)
  app.post('/api/ollama/chat', async (req, res) => {
    try {
      const {
        baseUrl: rawBaseUrl,
        model: rawModel,
        systemPrompt = '',
        userPrompt = '',
        imagesBase64 = [],
      } = req.body as {
        baseUrl?: string;
        model?: string;
        systemPrompt?: string;
        userPrompt?: string;
        imagesBase64?: string[];
      };

      const baseUrl = await resolveOllamaBaseUrl(rawBaseUrl);
      const model = (rawModel || 'llama3.2-vision').trim();
      if (!userPrompt || typeof userPrompt !== 'string') {
        res.status(400).json({ error: 'userPrompt zorunludur.' });
        return;
      }

      const canUseVision = isVisionOllamaModelName(model);
      const cleanImages = canUseVision && Array.isArray(imagesBase64)
        ? imagesBase64
            .filter((img): img is string => typeof img === 'string')
            .map((img) => img.replace(/^data:image\/\w+;base64,/, ''))
            .filter((s) => s.length > 20)
            .slice(0, 6)
        : [];

      const sysStr = String(systemPrompt || '');
      const usrStr = String(userPrompt || '');
      const estTokens =
        Math.ceil((sysStr.length + usrStr.length) / 3.2) + cleanImages.length * 512 + 1200;
      const desiredCtx = Math.min(16384, Math.max(4096, Math.ceil(estTokens / 1024) * 1024));

      const postProxyChat = (
        sText: string,
        uText: string,
        imgs: string[],
        options: Record<string, number>,
        signal: AbortSignal
      ) => {
        const msg: Record<string, unknown> = { role: 'user', content: uText };
        if (imgs.length > 0) msg.images = imgs;
        return fetch(`${baseUrl}/api/chat`, {
          method: 'POST',
          redirect: 'error',
          headers: {
            'Content-Type': 'application/json',
            'ngrok-skip-browser-warning': 'true',
          },
          signal,
          body: JSON.stringify({
            model,
            stream: false,
            format: 'json',
            options,
            messages: [
              { role: 'system', content: sText },
              msg,
            ],
          }),
        });
      };

      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 90000);
      try {
        let resp = await postProxyChat(
          sysStr,
          usrStr,
          cleanImages,
          { num_predict: 2048, num_ctx: desiredCtx },
          ctrl.signal
        );

        if (!resp.ok && resp.status === 400) {
          const firstErr = await resp.text().catch(() => '');
          if (/context length|prompt is longer|num_ctx/i.test(firstErr)) {
            const compactSys =
              sysStr.length > 3000 ? `${sysStr.slice(0, 2200)}\n...\n${sysStr.slice(-700)}` : sysStr;
            const compactUsr = usrStr.length > 2000 ? `...${usrStr.slice(-2000)}` : usrStr;
            resp = await postProxyChat(
              compactSys,
              compactUsr,
              cleanImages.slice(0, 2),
              { num_predict: 1024 },
              ctrl.signal
            );
          } else {
            clearTimeout(timer);
            res.status(resp.status).json({
              error: `Ollama HTTP ${resp.status}: ${firstErr.slice(0, 160)}`,
            });
            return;
          }
        }
        clearTimeout(timer);

        if (!resp.ok) {
          const errText = await resp.text().catch(() => '');
          res.status(resp.status).json({
            error:
              resp.status === 404 || /not found/i.test(errText)
                ? `Ollama'da "${model}" modeli yüklü değil (ollama pull ${model}).`
                : `Ollama HTTP ${resp.status}: ${errText.slice(0, 160)}`,
          });
          return;
        }

        const data = (await resp.json()) as { message?: { content?: string } };
        res.json({
          modelUsed: model,
          content: data.message?.content ?? '{}',
          via: 'server',
        });
      } finally {
        clearTimeout(timer);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(502).json({ error: `Ollama sunucu proxy hatası: ${msg}` });
    }
  });

  const SERVER_LANG_LABELS: Record<string, string> = {
    auto: 'the spoken language (auto-detect)',
    tr: 'Turkish (Türkçe)',
    en: 'English',
    de: 'German (Deutsch)',
    fr: 'French (Français)',
    es: 'Spanish (Español)',
    it: 'Italian (Italiano)',
    pt: 'Portuguese (Português)',
    ru: 'Russian (Русский)',
    ar: 'Arabic (العربية)',
    ja: 'Japanese (日本語)',
    ko: 'Korean (한국어)',
    zh: 'Chinese (中文)',
    nl: 'Dutch (Nederlands)',
    az: 'Azerbaijani (Azərbaycan)',
  };

  // ClipCut Hybrid Speech-to-Text + VAD-Locked Word Alignment + Auto-Punctuation + Profanity Flagging
  app.post('/api/transcribe', async (req, res) => {
    try {
      const {
        audioBase64,
        mimeType = 'audio/wav',
        transcriptText,
        durationSec = 10,
        speechSegments = [],
        language = 'auto',
        autoPunctuate = true,
        detectProfanity = true,
      } = req.body as {
        audioBase64?: string;
        mimeType?: string;
        transcriptText?: string;
        durationSec?: number;
        speechSegments?: Array<{ startSec: number; endSec: number }>;
        language?: string;
        autoPunctuate?: boolean;
        detectProfanity?: boolean;
      };

      const ai = getGeminiClient();
      const betaAi = getGeminiBetaClient();
      let rawTranscript = (transcriptText ?? '').trim();

      if (audioBase64 && audioBase64.length > 0) {
        const langHint = SERVER_LANG_LABELS[language] || SERVER_LANG_LABELS.auto;
        const audioParts = [
          {
            inlineData: {
              mimeType,
              data: audioBase64,
            },
          },
          {
            text: `Transcribe this audio verbatim in ${langHint}. Preserve every spoken word clearly. Output only the spoken transcript text without timestamps or commentary.`,
          },
        ];

        try {
          const transcribeResp = await betaAi.models.generateContent({
            model: 'gemini-3.5-transcribe',
            contents: { parts: audioParts },
          });
          rawTranscript = (transcribeResp.text ?? '').trim();
        } catch (transcribeErr: unknown) {
          const errMsg =
            transcribeErr instanceof Error ? transcribeErr.message : String(transcribeErr);
          const isModelNotFound =
            errMsg.includes('404') ||
            errMsg.includes('NOT_FOUND') ||
            errMsg.includes('is not found') ||
            errMsg.includes('not supported for generateContent');
          if (isModelNotFound) {
            res.status(422).json({
              error:
                language === 'tr'
                  ? 'Seçili bulut transkript modeli (gemini-3.5-transcribe) bu API anahtarında desteklenmiyor. Beklenmedik faturalandırma olmaması için otomatik model değişimi yapılmadı; lütfen Ayarlar > Transkripsiyon bölümünden yerel Whisper (Seda / Whisper Turbo / Medium) modelini seçin.'
                  : 'Selected cloud transcription model (gemini-3.5-transcribe) is unavailable for this API key. Automatic model switching was skipped to avoid unexpected billing — please select a local Whisper model in Settings.',
            });
            return;
          }
          throw transcribeErr;
        }
      }

      if (!rawTranscript) {
        res.status(400).json({
          error:
            language === 'tr'
              ? 'Ses içinde çözümlenecek konuşma bulunamadı.'
              : 'No speech detected in the provided audio.',
        });
        return;
      }

      // Word timing is measured on the client from the audio (a word-timestamp Whisper model),
      // never estimated by a language model. Here Gemini only splits, punctuates and flags words.
      const { response: structureResp } = await generateGeminiWithFallback(ai, {
        model: 'gemini-4-hydrogen',
        contents: `You are the ClipCut caption text engine.
Input transcript: "${rawTranscript}"
Target language: ${SERVER_LANG_LABELS[language] || language}
Auto-punctuation enabled: ${autoPunctuate}
Profanity / sensitive word detection enabled: ${detectProfanity}

Task:
1. Split the transcript into individual spoken words in order. Do not add, drop or reorder words.
2. ${autoPunctuate ? 'Apply natural, accurate punctuation and capitalization in the spoken language, attached to the words.' : 'Keep words unpunctuated.'}
3. ${detectProfanity ? 'Set censored=true for profanity, slurs, or swear words. Otherwise false.' : 'Set censored=false for all words.'}
4. Return strictly valid JSON matching the schema. Do not return any timing.`,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              fullText: { type: Type.STRING },
              detectedLanguage: { type: Type.STRING },
              words: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    text: { type: Type.STRING },
                    censored: { type: Type.BOOLEAN },
                  },
                  required: ['text', 'censored'],
                },
              },
            },
            required: ['fullText', 'detectedLanguage', 'words'],
          },
        },
      });

      const parsed = JSON.parse((structureResp.text ?? '{}').trim());
      const words = (Array.isArray(parsed.words) ? parsed.words : [])
        .filter((w: unknown): w is { text: string; censored?: boolean } =>
          Boolean(w && typeof (w as { text?: unknown }).text === 'string' && (w as { text: string }).text.trim())
        )
        .map((w: { text: string; censored?: boolean }) => ({ text: w.text.trim(), censored: Boolean(w.censored) }));
      res.json({
        engine: 'gemini',
        timing: 'none',
        fullText: parsed.fullText ?? rawTranscript,
        detectedLanguage: parsed.detectedLanguage ?? language,
        words,
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Transcription failed';
      console.error('[/api/transcribe] Error:', message);
      res.status(500).json({ error: message });
    }
  });

  // ClipCut Transcript / Subtitle Translation (Multi-Provider AI: Gemini, OpenAI, Claude, Ollama)
  app.post('/api/translate-transcript', async (req, res) => {
    try {
      const {
        provider = 'gemini',
        ollamaModel,
        ollamaBaseUrl,
        sourceLang = 'auto',
        targetLang = 'en',
        segments = [],
      } = req.body as {
        provider?: AiProviderId;
        ollamaModel?: string;
        ollamaBaseUrl?: string;
        sourceLang?: string;
        targetLang?: string;
        segments?: Array<{
          text: string;
          startTime: number;
          endTime: number;
          previousTranslation?: string;
        }>;
      };

      if (!Array.isArray(segments) || segments.length === 0) {
        res.status(400).json({ error: 'Çevrilecek altyazı segmenti bulunamadı.' });
        return;
      }

      const srcLabel = SERVER_LANG_LABELS[sourceLang] || sourceLang;
      const tgtLabel = SERVER_LANG_LABELS[targetLang] || targetLang;

      const hasRefreshHint = segments.some((s) => Boolean(s.previousTranslation?.trim()));
      const systemPrompt = `You are a professional film subtitle translator for ClipCut Studio.
Translate every subtitle segment accurately, naturally, and concisely while strictly preserving the exact array length and index order.${
        hasRefreshHint
          ? ' When previousTranslation is provided, produce a fresh, more natural and fluent subtitle phrasing.'
          : ''
      }`;

      const userPrompt = `Source language: ${srcLabel}
Target language: ${tgtLabel}

Input subtitle segments (keep the exact same count of ${segments.length} items):
${JSON.stringify(
  segments.map((s, idx) => ({
    index: idx,
    text: s.text,
    ...(s.previousTranslation ? { previousTranslation: s.previousTranslation } : {}),
  })),
  null,
  2
)}

Return strictly valid JSON with this exact shape:
{
  "detectedSourceLang": "${sourceLang}",
  "translations": [
    { "index": 0, "text": "translated text for segment 0" }
  ]
}`;

      const result = await runMultiProviderJson({
        provider,
        ollamaModel,
        ollamaBaseUrl,
        systemPrompt,
        userPrompt,
      });

      const rawList = Array.isArray(result.json.translations)
        ? (result.json.translations as Array<{ index?: number; text?: string }>)
        : [];

      const translatedSegments = segments.map((seg, idx) => {
        const match =
          rawList.find((item) => item.index === idx) ?? rawList[idx];
        return {
          text: (match?.text ?? seg.text).trim() || seg.text,
          startTime: seg.startTime,
          endTime: seg.endTime,
        };
      });

      res.json({
        providerUsed: result.providerUsed,
        modelUsed: result.modelUsed,
        segments: translatedSegments,
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Transcript translation failed';
      console.error('[/api/translate-transcript] Error:', message);
      res.status(500).json({ error: message });
    }
  });

  // Multimodal Video Understanding (Keyframes + Transcript -> Scene Breakdown + Optional Scoreboard OCR)
  app.post('/api/video-understand', async (req, res) => {
    try {
      const {
        provider = 'gemini',
        ollamaModel,
        ollamaBaseUrl,
        language = 'tr',
        mode = 'general',
        transcript = '',
        clips = [],
      } = req.body as {
        provider?: AiProviderId;
        ollamaModel?: string;
        ollamaBaseUrl?: string;
        language?: 'tr' | 'en';
        mode?: 'general' | 'match_highlights';
        transcript?: string;
        clips?: Array<{
          assetId: string;
          assetName: string;
          duration: number;
          framesBase64: string[];
        }>;
      };

      if (!Array.isArray(clips) || clips.length === 0) {
        res.status(400).json({
          error:
            language === 'tr'
              ? 'Analiz edilecek video klibi bulunamadı.'
              : 'No video clips provided for analysis.',
        });
        return;
      }

      const images: Array<{ mimeType: string; data: string; label?: string }> = [];
      clips.slice(0, 6).forEach((clip) => {
        (clip.framesBase64 || []).slice(0, 2).forEach((b64, idx) => {
          const clean = b64.replace(/^data:image\/\w+;base64,/, '');
          if (clean.length > 20) {
            images.push({
              mimeType: 'image/jpeg',
              data: clean,
              label: `${clip.assetName} (${clip.assetId}) sample #${idx + 1}`,
            });
          }
        });
      });

      const isMatchMode = mode === 'match_highlights';
      const systemPrompt = isMatchMode
        ? `You are a sports broadcast director and football match analyst. Read on-screen scoreboard graphics (team abbreviations, live score, match minute/clock) from keyframes and combine with commentator transcript to spot kick-off, goals, penalties, VAR checks, red cards, big saves, woodwork, slow-motion replay angles, half-time, and full-time announcements.`
        : `You are a cinema editor and multimodal video analyst. Analyze the provided video keyframes and audio transcript to understand every clip's visual content, mood, energy level, and most dramatic highlight moment.`;

      const userPrompt = `Language for summaries: ${language === 'tr' ? 'Turkish' : 'English'}.
Clips metadata:
${JSON.stringify(
  clips.map((c) => ({ assetId: c.assetId, assetName: c.assetName, duration: c.duration })),
  null,
  2
)}

Spoken transcript across timeline:
"${transcript.slice(0, 1800)}"

Return a strict JSON object with this exact shape:
{
  "overallStory": "1-2 sentence summary of the whole footage${isMatchMode ? ' including teams, scoreline, and match flow if visible' : ''}",
  "scenes": [
    {
      "assetId": "matching assetId",
      "assetName": "matching assetName",
      "summary": "concise visual + narrative description${isMatchMode ? ' (note visible scoreboard minute/score, critical play type, replay angle, or commentator kickoff/HT/FT announcement)' : ''}",
      "mood": "e.g. Dramatic, Energetic, Atmospheric, Intimate",
      "energy": "low" | "medium" | "high",
      "highlightTimeSec": 1.2,
      "tags": [${isMatchMode ? '"goal", "scoreboard_2-1", "replay", "67_min"' : '"night", "closeup", "city"'}]
    }
  ]
}`;

      const result = await runMultiProviderJson({
        provider,
        ollamaModel,
        ollamaBaseUrl,
        systemPrompt,
        userPrompt,
        imagesBase64: images,
      });

      res.json({
        providerUsed: result.providerUsed,
        modelUsed: result.modelUsed,
        overallStory: result.json.overallStory ?? '',
        scenes: Array.isArray(result.json.scenes) ? result.json.scenes : [],
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Video understanding failed';
      console.error('[/api/video-understand] Error:', message);
      res.status(500).json({ error: message });
    }
  });

  // Auto-Edit Trailer / Teaser / Match Highlights / Multi-Template AI Director
  app.post('/api/auto-edit-template', async (req, res) => {
    try {
      const {
        provider = 'gemini',
        ollamaModel,
        ollamaBaseUrl,
        templateId = 'trailer',
        prompt = '',
        targetDurationSec = 30,
        pacing = 'balanced',
        includeTitleCards = true,
        language = 'tr',
        matchOptions,
        assetsSummary = [],
        sceneAnalyses = [],
        markers = [],
        transcript = '',
        framesBase64 = [],
      } = req.body as {
        provider?: AiProviderId;
        ollamaModel?: string;
        ollamaBaseUrl?: string;
        templateId?: string;
        prompt?: string;
        targetDurationSec?: number;
        pacing?: 'slow' | 'balanced' | 'fast';
        includeTitleCards?: boolean;
        language?: 'tr' | 'en';
        matchOptions?: {
          homeTeam?: string;
          awayTeam?: string;
          enableReplayLcut?: boolean;
          trackScoreboard?: boolean;
          keepAnnouncements?: boolean;
        };
        assetsSummary?: Array<{ index: number; name: string; duration: number; type: string }>;
        sceneAnalyses?: Array<Record<string, unknown>>;
        markers?: Array<{
          time: number;
          endTime?: number;
          triggerTime?: number;
          label: string;
          eventType?: string;
          scoreSnapshot?: string;
        }>;
        transcript?: string;
        framesBase64?: Array<{ label: string; data: string }>;
      };

      const isMatchHighlights = templateId === 'match_highlights';

      const systemPrompt = isMatchHighlights
        ? `You are a premier live sports broadcast highlights editor controlling ClipCut Studio.
CRITICAL ANTI-HALLUCINATION RULE: Never invent fake goals, fake match minutes, or fake team names. Ground EVERY shot's sourceOffsetRatio, eventType, matchMinute, scoreDisplay, and actLabel strictly in the provided keyframes, timeline highlight markers, scene analyses, and timestamped transcript. If a score or minute is not visible/mentioned, leave it empty or use the actual video timestamp (mm:ss).`
        : `You are an award-winning Trailer Director & NLE Editor controlling ClipCut Studio.
CRITICAL ANTI-HALLUCINATION RULE: Ground every shot's sourceOffsetRatio, actLabel, and titleCard strictly in the provided keyframes, timeline markers, scene analyses, and timestamped transcript.`;

      const matchBroadcastBlock = isMatchHighlights
        ? `
BROADCAST MATCH HIGHLIGHTS RULES:
1. Target runtime: ~${targetDurationSec}s. Order shots chronologically by sourceOffsetRatio (0.0 to 0.95).
2. Prioritize timestamps from the Detected Highlight / OCR Markers and Timestamped Transcript below!
3. Replay L-Cut Rule (enableReplayLcut=${matchOptions?.enableReplayLcut !== false}): Only attach "replayOverlay" on genuine key plays (goal, penalty, var, red_card, big_save) using a nearby offset ratio.
4. Scoreboard Tracking (trackScoreboard=${matchOptions?.trackScoreboard !== false}): Use user hints Home="${matchOptions?.homeTeam || ''}", Away="${matchOptions?.awayTeam || ''}" or team names actually visible in the keyframes/transcript. NEVER copy placeholder values.`
        : '';

      const frameIndexList = framesBase64
        .slice(0, 6)
        .map((f, idx) => `Image #${idx + 1}: ${f.label}`)
        .join('\n');

      const userPrompt = `Create a real, evidence-grounded Auto-Edit Shotlist Blueprint in ${language === 'tr' ? 'Turkish' : 'English'}.

Selected Template: "${templateId}"
${matchBroadcastBlock}

User Creative Brief: "${prompt || (isMatchHighlights ? 'Assemble chronological highlights from the real moments visible in the footage, markers, and transcript.' : 'Create a compelling cut strictly grounded in the provided footage and transcript.')}"
Target Duration: ~${targetDurationSec} seconds | Pacing: ${pacing} | Title Cards on V2: ${includeTitleCards}

Available Visual Assets (use assetIndex 0..${Math.max(0, assetsSummary.length - 1)}):
${JSON.stringify(assetsSummary, null, 2)}

Attached Timestamped Keyframes (${framesBase64.slice(0, 6).length} images):
${frameIndexList || 'None'}

Detected Timeline Highlight & Scoreboard OCR Markers (${markers.length}):
${markers.length > 0 ? JSON.stringify(markers.slice(0, 30), null, 2) : 'None yet'}

Multimodal Scene Understanding (${sceneAnalyses.length}):
${sceneAnalyses.length > 0 ? JSON.stringify(sceneAnalyses.slice(0, 20), null, 2) : 'None yet'}

Timestamped Audio Transcript:
${transcript ? transcript.slice(0, 2800) : '(No transcript generated yet — rely on keyframes and markers)'}

Return strictly valid JSON matching this schema (replace angle-bracket placeholders with REAL values from the evidence above):
{
  "templateId": "${templateId}",
  "title": "<short descriptive title based on actual footage>",
  "summary": "<2 sentence rationale referencing real observed moments in ${language === 'tr' ? 'Turkish' : 'English'}>",
  "aspectRatio": "16:9" | "9:16" | "4:5" | "1:1",
  "targetLufs": -14 | -16 | -23,
  "captionPresetId": "classic" | "match_broadcast" | "viral_shorts" | "neon_night" | "cinema" | "documentary" | "minimal" | "punch_caps" | "typewriter",${
    isMatchHighlights
      ? `
  "matchInfo": { "homeTeam": "<team_from_footage_or_hint>", "awayTeam": "<team_from_footage_or_hint>", "halfTimeScore": "<only_if_observed>", "finalScore": "<only_if_observed>", "leagueLabel": "<label>" },`
      : ''
  }
  "shots": [
    {
      "actLabel": "<short real description of this moment>",
      "assetIndex": 0,
      "sourceOffsetRatio": 0.12,
      "durationSec": ${isMatchHighlights ? 7.5 : 2.8},
      "speed": 1.0,
      "speedRamp": "constant" | "ease_in_out" | "bullet_dip" | "flash_fast",
      "transitionIn": "none" | "cross_dissolve" | "dip_black" | "slide_left" | "wipe",
      "transitionOut": "none" | "cross_dissolve" | "dip_black" | "slide_left" | "wipe",
      "lut": "none" | "kodachrome" | "teal_orange" | "matte_film" | "noir" | "rec709"${
        isMatchHighlights
          ? `,
      "eventType": "kickoff" | "goal" | "penalty" | "var" | "red_card" | "big_save" | "woodwork" | "chance" | "halftime" | "second_half" | "fulltime",
      "matchMinute": "<observed_minute_or_mm:ss>",
      "scoreDisplay": "<observed_score_or_empty>",
      "isAnnouncement": false`
          : ''
      }
    }
  ]
}
Produce between 6 and 12 shots whose total duration approximates ${targetDurationSec}s. Only include "titleCard" if includeTitleCards is true.`;

      const images = framesBase64
        .slice(0, 6)
        .filter((f) => f.data && f.data.length > 32)
        .map((f) => ({
          mimeType: 'image/jpeg',
          data: f.data.replace(/^data:image\/\w+;base64,/, ''),
          label: f.label,
        }));

      const result = await runMultiProviderJson({
        provider,
        ollamaModel,
        ollamaBaseUrl,
        systemPrompt,
        userPrompt,
        imagesBase64: images,
      });

      res.json({
        providerUsed: result.providerUsed,
        modelUsed: result.modelUsed,
        plan: result.json,
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Auto-edit template generation failed';
      console.error('[/api/auto-edit-template] Error:', message);
      res.status(500).json({ error: message });
    }
  });

  // NeonClipping-style Viral Clip AI Judge & Opening Hook Generator (Ollama / Gemini / OpenAI / Claude)
  app.post('/api/viral-score', async (req, res) => {
    try {
      const {
        provider = 'gemini',
        ollamaModel,
        ollamaBaseUrl,
        language = 'tr',
        mixMode = 'balanced',
        candidates = [],
      } = req.body as {
        provider?: AiProviderId;
        ollamaModel?: string;
        ollamaBaseUrl?: string;
        language?: 'tr' | 'en';
        mixMode?: 'balanced' | 'action' | 'dialogue';
        candidates?: Array<{
          id: string;
          startTime: number;
          endTime: number;
          durationSec: number;
          audioEnergyScore: number;
          raisedVoiceScore: number;
          dialogueScore: number;
          peakDbDelta: number;
          transcriptExcerpt: string;
        }>;
      };

      if (!Array.isArray(candidates) || candidates.length === 0) {
        res.status(400).json({ error: 'No viral clip candidates provided.' });
        return;
      }

      const mixDirective =
        mixMode === 'action'
          ? 'Prioritize explosive audio energy, sudden crowd/voice spikes, and high-adrenaline payoff moments.'
          : mixMode === 'dialogue'
            ? 'Prioritize sharp storytelling, humor, controversy, curiosity hooks, and memorable quotes.'
            : 'Balance vocal/audio excitement with compelling hooks, clear payoff, and high social retention.';

      const systemPrompt = `You are a viral short-form editor (TikTok, Instagram Reels, YouTube Shorts) controlling ClipCut Studio.
Score candidate video moments (0-100) honestly based ONLY on their acoustic metrics and real transcript excerpts.
CRITICAL NARRATIVE COMPLETENESS RULE: Ensure every clip is a self-contained, meaningful story or complete joke (setup + punchline/payoff). You may optionally refine startTime and endTime within ±10 seconds of the candidate window so sentences and punchlines NEVER get cut in half. Never invent quotes not present in the excerpt. Return strictly valid JSON.`;

      const userPrompt = `Language: ${language === 'tr' ? 'Turkish' : 'English'}.
Curation Mode: "${mixMode}" — ${mixDirective}

Candidate Moments (detected from real 16kHz audio peaks & transcript):
${JSON.stringify(candidates.slice(0, 8), null, 2)}

For EACH candidate id, return strictly valid JSON:
{
  "clips": [
    {
      "id": "<exact candidate id>",
      "viralScore": 0-100,
      "startTime": 12.0,
      "endTime": 44.5,
      "title": "<punchy 3-7 word clip title in ${language === 'tr' ? 'Turkish' : 'English'}>",
      "hookHeadline": "<bold 2-5 word curiosity opening banner, max 32 chars, ALL CAPS>",
      "reason": "<1 crisp sentence explaining why this moment retains viewers>",
      "suggestedLayout": "auto_speaker" | "blurred_fill" | "split_top_face" | "split_bottom_face" | "pip_circle"
    }
  ]
}`;

      const result = await runMultiProviderJson({
        provider,
        ollamaModel,
        ollamaBaseUrl,
        systemPrompt,
        userPrompt,
      });

      res.json({
        providerUsed: result.providerUsed,
        modelUsed: result.modelUsed,
        clips: Array.isArray(result.json.clips) ? result.json.clips : [],
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Viral clip AI scoring failed';
      console.error('[/api/viral-score] Error:', message);
      res.status(500).json({ error: message });
    }
  });

  // Transcript-first viral selection: pass 1 proposes sentence ranges, pass 2 reviews them.
  // Prompts are built here from structured data, so this is not a general model proxy.
  app.post('/api/viral-transcript', async (req, res) => {
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const provider = (['gemini', 'openai', 'claude', 'ollama'] as const).includes(
        body.provider as AiProviderId
      )
        ? (body.provider as AiProviderId)
        : 'gemini';
      const language = body.language === 'en' ? 'en' : 'tr';
      const mixMode = (['balanced', 'action', 'dialogue'] as const).includes(
        body.mixMode as 'balanced' | 'action' | 'dialogue'
      )
        ? (body.mixMode as 'balanced' | 'action' | 'dialogue')
        : 'balanced';
      const minSec = Number(body.minSec);
      const maxSec = Number(body.maxSec);
      if (!Number.isFinite(minSec) || !Number.isFinite(maxSec) || minSec < 1 || maxSec < minSec || maxSec > 600) {
        res.status(400).json({ error: 'Invalid clip length limits.' });
        return;
      }
      const limits = { minSec, maxSec };
      const sentences = sanitizeSentences(body.sentences);
      if (!sentences) {
        res.status(400).json({ error: 'Invalid transcript sentences.' });
        return;
      }

      let prompts: { systemPrompt: string; userPrompt: string };
      if (body.stage === 'propose') {
        const maxMoments = Math.max(1, Math.min(12, Math.round(Number(body.maxMoments) || 4)));
        prompts = buildProposePrompt({ sentences, limits, maxMoments, language, mixMode });
      } else if (body.stage === 'evaluate') {
        const candidates = sanitizeEvaluationCandidates(body.candidates);
        if (!candidates) {
          res.status(400).json({ error: 'Invalid clip candidates.' });
          return;
        }
        prompts = buildEvaluatePrompt({ sentences, candidates, limits, language, mixMode });
      } else {
        res.status(400).json({ error: 'Unknown stage.' });
        return;
      }

      const result = await runMultiProviderJson({
        provider,
        ollamaModel: typeof body.ollamaModel === 'string' ? body.ollamaModel : undefined,
        ollamaBaseUrl: typeof body.ollamaBaseUrl === 'string' ? body.ollamaBaseUrl : undefined,
        ...prompts,
      });
      res.json({ providerUsed: result.providerUsed, modelUsed: result.modelUsed, json: result.json });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Viral transcript selection failed';
      console.error('[/api/viral-transcript] Error:', message);
      res.status(500).json({ error: message });
    }
  });

  // Helper: Safe remote URL check for user-supplied VoxCPM2 tunnel URLs (blocks metadata & private SSRF targets)
  async function validatePublicHttpUrl(rawUrl: string): Promise<URL> {
    let parsed: URL;
    try {
      parsed = new URL(rawUrl.trim());
    } catch {
      throw new Error('Geçersiz sunucu adresi (http:// veya https:// ile başlamalı).');
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('Yalnızca http veya https protokolü desteklenir.');
    }
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === '0.0.0.0' ||
      host === '169.254.169.254' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
      host.endsWith('.local') ||
      host.endsWith('.internal')
    ) {
      throw new Error(
        'Yerel (localhost/127.0.0.1) VoxCPM2 sunucusu doğrudan tarayıcıdan bağlanır; sunucu proxy yalnızca genel HTTPS tünel (trycloudflare.com vb.) adreslerine izin verir.'
      );
    }
    // The string checks above miss names that *resolve* to internal addresses
    // (e.g. a DNS record pointing at 127.0.0.1 or 169.254.169.254), so check the resolved IPs too.
    const resolvedSafe = await isSafeOutboundHostResolved(parsed.hostname, {
      allowLoopback: false,
      allowPrivateLan: false,
    });
    if (!resolvedSafe) {
      throw new Error(
        'Bu adres yerel ağa veya iç bir adrese çözülüyor ya da çözülemiyor; sunucu proxy yalnızca genel adreslere izin verir.'
      );
    }
    return parsed;
  }

  // Multi-Provider Dubbing / TTS Readiness Endpoint (never returns secrets)
  app.get('/api/tts-providers', (_req, res) => {
    const geminiReady = Boolean(
      process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY'
    );
    const openaiReady = hasRealKey(process.env.OPENAI_API_KEY);
    const elevenLabsReady = Boolean(process.env.ELEVENLABS_API_KEY?.trim());
    const fishAudioReady = Boolean(process.env.FISH_AUDIO_API_KEY?.trim());
    const voxCpmEnvUrl = (process.env.VOXCPM2_BASE_URL || '').trim();

    res.json({
      providers: [
        {
          id: 'clipcut_local',
          label: 'Türkçe Yerel ONNX (EMA 48kHz)',
          configured: true,
          supportsEmotion: false,
          isLocal: true,
          models: ['ema-lightning-tr', 'supertonic-onnx'],
        },
        {
          id: 'edge',
          label: 'Edge Neural TTS (TR/EN Ücretsiz)',
          configured: true,
          supportsEmotion: true,
          models: [
            'tr-TR-AhmetNeural',
            'tr-TR-EmelNeural',
            'en-US-AndrewMultilingualNeural',
            'en-US-AvaMultilingualNeural',
          ],
        },
        {
          id: 'gemini',
          label: 'Gemini TTS',
          configured: geminiReady,
          supportsEmotion: true,
          models: ['gemini-3.8-flash-lite-tts', 'gemini-3.8-flash-tts'],
        },
        {
          id: 'voxcpm2',
          label: 'VoxCPM2 (OpenBMB Klonlama)',
          configured: Boolean(voxCpmEnvUrl),
          supportsEmotion: true,
          supportsVoiceClone: true,
          defaultBaseUrl: voxCpmEnvUrl || 'http://127.0.0.1:8000',
          models: ['openbmb/VoxCPM2'],
        },
        {
          id: 'openai',
          label: 'OpenAI TTS',
          configured: openaiReady,
          supportsEmotion: true,
          models: ['gpt-4o-mini-tts', 'tts-1-hd', 'tts-1'],
        },
        {
          id: 'elevenlabs',
          label: 'ElevenLabs',
          configured: elevenLabsReady,
          supportsEmotion: true,
          models: ['eleven_v3', 'eleven_multilingual_v2', 'eleven_flash_v2_5'],
        },
        {
          id: 'fishaudio',
          label: 'Fish Audio (FishAI)',
          configured: fishAudioReady,
          supportsEmotion: true,
          models: ['s3-pro', 's3-pro-free', 'drama-3', 's2.1-pro'],
        },
      ],
    });
  });

  // ClipCut Studio Multi-Provider Dubbing / Text-to-Speech (Edge Neural TR, OpenAI, Gemini 3.8 TTS, VoxCPM2, ElevenLabs, Fish Audio)
  app.post('/api/tts', async (req, res) => {
    try {
      const {
        provider = 'gemini',
        model,
        text,
        mode = 'single',
        voiceName = 'Kore',
        secondVoiceName = 'Puck',
        style = 'Clear, natural studio dubbing narrator',
        tone = 'normal',
        emotion = 'neutral',
        speakerOneName = 'Sunucu',
        speakerTwoName = 'Konuk',
        secondText = '',
        // VoxCPM2 options
        voxcpm2BaseUrl,
        refAudioBase64,
        refText,
        // ElevenLabs options
        elevenVoiceId,
        stability,
        similarityBoost,
        styleExaggeration,
        // Fish Audio options
        fishReferenceId,
      } = req.body as {
        provider?: 'edge' | 'openai' | 'gemini' | 'voxcpm2' | 'elevenlabs' | 'fishaudio';
        model?: string;
        text?: string;
        mode?: 'single' | 'dual';
        voiceName?: string;
        secondVoiceName?: string;
        style?: string;
        tone?: 'deep' | 'normal' | 'bright';
        emotion?: string;
        speakerOneName?: string;
        speakerTwoName?: string;
        secondText?: string;
        voxcpm2BaseUrl?: string;
        refAudioBase64?: string;
        refText?: string;
        elevenVoiceId?: string;
        stability?: number;
        similarityBoost?: number;
        styleExaggeration?: number;
        fishReferenceId?: string;
      };

      const cleaned = (text || '').trim();
      if (!cleaned) {
        res.status(400).json({ error: 'Dublaj metni boş olamaz.' });
        return;
      }
      if (cleaned.length > 5000) {
        res.status(400).json({ error: 'Tek seferde en fazla 5000 karakter dublajlanabilir.' });
        return;
      }
      if (refAudioBase64 && refAudioBase64.length > 12_000_000) {
        res.status(400).json({ error: 'Referans ses dosyası çok büyük (en fazla ~8 MB).' });
        return;
      }

      // Map unified emotion id to native provider syntax
      const emotionDescriptors: Record<
        string,
        {
          geminiStyle: string;
          voxcpmTag: string;
          elevenV3Tag: string;
          elevenStability: number;
          elevenStyle: number;
          fishTag: string;
        }
      > = {
        neutral: {
          geminiStyle: 'Clear, natural studio dubbing narrator',
          voxcpmTag: '',
          elevenV3Tag: '',
          elevenStability: 0.52,
          elevenStyle: 0.12,
          fishTag: '',
        },
        excited: {
          geminiStyle: 'Energetic, excited, charismatic, enthusiastic delivery',
          voxcpmTag: 'energetic, excited, enthusiastic tone, slightly faster',
          elevenV3Tag: '[excited]',
          elevenStability: 0.34,
          elevenStyle: 0.42,
          fishTag: '[excited]',
        },
        dramatic: {
          geminiStyle: 'Deep, cinematic, dramatic movie trailer narrator with deliberate pauses',
          voxcpmTag: 'deep, dramatic, cinematic, intense authoritative narrator',
          elevenV3Tag: '[dramatic]',
          elevenStability: 0.38,
          elevenStyle: 0.48,
          fishTag: '[dramatic]',
        },
        serious: {
          geminiStyle: 'Calm, serious, articulate broadcast news anchor',
          voxcpmTag: 'calm, serious, professional news anchor tone',
          elevenV3Tag: '',
          elevenStability: 0.68,
          elevenStyle: 0.1,
          fishTag: '',
        },
        sad: {
          geminiStyle: 'Soft, melancholic, emotional, empathetic delivery',
          voxcpmTag: 'soft, sad, emotional, gentle slow pace',
          elevenV3Tag: '[sighs]',
          elevenStability: 0.35,
          elevenStyle: 0.35,
          fishTag: '[sad]',
        },
        angry: {
          geminiStyle: 'Intense, firm, angry, urgent forceful delivery',
          voxcpmTag: 'angry, intense, firm forceful tone',
          elevenV3Tag: '[angry]',
          elevenStability: 0.3,
          elevenStyle: 0.55,
          fishTag: '[angry]',
        },
        whisper: {
          geminiStyle: 'Low, mysterious, intimate suspenseful whisper',
          voxcpmTag: 'low, soft whisper, mysterious suspenseful tone',
          elevenV3Tag: '[whispers]',
          elevenStability: 0.4,
          elevenStyle: 0.3,
          fishTag: '[whisper]',
        },
        cheerful: {
          geminiStyle: 'Warm, cheerful, smiling, friendly conversational storyteller',
          voxcpmTag: 'warm, cheerful, friendly smiling tone',
          elevenV3Tag: '[laughs warmly]',
          elevenStability: 0.42,
          elevenStyle: 0.35,
          fishTag: '[happy]',
        },
      };

      const emo = emotionDescriptors[emotion || 'neutral'] ?? emotionDescriptors.neutral;

      // ---------- PROVIDER 0: EDGE NEURAL TTS (Free Instant Native Turkish & Multilingual Neural Voices) ----------
      if (provider === 'edge') {
        const allowedEdgeVoices = new Set([
          'tr-TR-AhmetNeural',
          'tr-TR-EmelNeural',
          'en-US-AndrewMultilingualNeural',
          'en-US-AvaMultilingualNeural',
          'de-DE-ConradNeural',
          'de-DE-KatjaNeural',
          'fr-FR-HenriNeural',
          'fr-FR-DeniseNeural',
          'es-ES-AlvaroNeural',
          'ar-SA-HamedNeural',
        ]);
        const chosenVoice =
          voiceName && allowedEdgeVoices.has(voiceName)
            ? voiceName
            : model && allowedEdgeVoices.has(model)
              ? model
              : 'tr-TR-AhmetNeural';

        const edgeProsodyMap: Record<string, { ratePct: number; pitchHz: number }> = {
          neutral: { ratePct: 0, pitchHz: 0 },
          excited: { ratePct: 12, pitchHz: 10 },
          dramatic: { ratePct: -8, pitchHz: -12 },
          serious: { ratePct: -4, pitchHz: -6 },
          sad: { ratePct: -12, pitchHz: -10 },
          angry: { ratePct: 8, pitchHz: -4 },
          whisper: { ratePct: -10, pitchHz: -8 },
          cheerful: { ratePct: 6, pitchHz: 8 },
        };
        const baseProsody = edgeProsodyMap[emotion || 'neutral'] ?? edgeProsodyMap.neutral;
        const toneRateDelta = tone === 'bright' ? 4 : tone === 'deep' ? -4 : 0;
        const tonePitchDelta = tone === 'bright' ? 8 : tone === 'deep' ? -9 : 0;
        const finalRate = Math.max(-25, Math.min(25, baseProsody.ratePct + toneRateDelta));
        const finalPitch = Math.max(-24, Math.min(24, baseProsody.pitchHz + tonePitchDelta));
        const prosody = {
          rate: `${finalRate >= 0 ? '+' : ''}${finalRate}%`,
          pitch: `${finalPitch >= 0 ? '+' : ''}${finalPitch}Hz`,
        };

        const escapeXml = (str: string) =>
          str
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&apos;');

        const edgeInputRaw =
          mode === 'dual' && secondText.trim() ? `${cleaned}. ${secondText.trim()}` : cleaned;
        const safeText = escapeXml(edgeInputRaw);

        const tts = new MsEdgeTTS({ connectionTimeoutMs: 12000, synthesisTimeoutMs: 35000 });
        try {
          await tts.setMetadata(chosenVoice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
          const { audioStream } = tts.toStream(safeText, {
            rate: prosody.rate,
            pitch: prosody.pitch,
          });
          const chunks: Buffer[] = [];
          await new Promise<void>((resolve, reject) => {
            audioStream.on('data', (chunk: Buffer) => {
              chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
            });
            audioStream.on('end', () => resolve());
            audioStream.on('error', (err: Error) => reject(err));
          });
          const mergedBuf = Buffer.concat(chunks);
          if (mergedBuf.length < 64) {
            throw new Error('Edge Neural TTS boş ses döndürdü.');
          }
          res.json({
            audioBase64: mergedBuf.toString('base64'),
            mimeType: 'audio/mpeg',
            providerUsed: 'edge',
            modelUsed: chosenVoice,
            voiceName: chosenVoice,
          });
          return;
        } finally {
          try {
            tts.close();
          } catch {
            // ignore close cleanup errors
          }
        }
      }

      // ---------- PROVIDER 0.5: OPENAI TTS (gpt-4o-mini-tts / tts-1-hd / tts-1) ----------
      if (provider === 'openai') {
        const apiKey = (process.env.OPENAI_API_KEY || '').trim();
        if (!hasRealKey(apiKey)) {
          res.status(400).json({
            error:
              'OPENAI_API_KEY tanımlı değil. Settings > Secrets bölümünden OPENAI_API_KEY ekledikten sonra OpenAI TTS dublajı kullanabilirsiniz.',
          });
          return;
        }

        const allowedOpenAiModels = new Set(['gpt-4o-mini-tts', 'tts-1-hd', 'tts-1']);
        const allowedOpenAiVoices = new Set([
          'coral',
          'alloy',
          'ash',
          'echo',
          'fable',
          'nova',
          'onyx',
          'sage',
          'shimmer',
        ]);
        const oaiModel = model && allowedOpenAiModels.has(model) ? model : 'gpt-4o-mini-tts';
        const oaiVoice = voiceName && allowedOpenAiVoices.has(voiceName) ? voiceName : 'coral';
        const oaiInput =
          mode === 'dual' && secondText.trim() ? `${cleaned}\n${secondText.trim()}` : cleaned;

        const payload: Record<string, unknown> = {
          model: oaiModel,
          input: oaiInput,
          voice: oaiVoice,
          response_format: 'mp3',
        };
        if (oaiModel === 'gpt-4o-mini-tts') {
          const instr = [emo.geminiStyle, style && style.trim() ? style.trim() : '']
            .filter(Boolean)
            .join('. ');
          if (instr) payload.instructions = instr;
        }

        const oaiResp = await fetch('https://api.openai.com/v1/audio/speech', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(90000),
        });
        if (!oaiResp.ok) {
          const errText = await oaiResp.text().catch(() => '');
          throw new Error(`OpenAI TTS HTTP ${oaiResp.status}: ${errText.slice(0, 260)}`);
        }
        const arrBuf = await oaiResp.arrayBuffer();
        res.json({
          audioBase64: Buffer.from(arrBuf).toString('base64'),
          mimeType: 'audio/mpeg',
          providerUsed: 'openai',
          modelUsed: oaiModel,
          voiceName: oaiVoice,
        });
        return;
      }

      // ---------- PROVIDER 1: VOXCPM2 (OpenBMB via vLLM-Omni /v1/audio/speech) ----------
      if (provider === 'voxcpm2') {
        const envBase = (process.env.VOXCPM2_BASE_URL || '').trim();
        let targetBase: string;
        if (voxcpm2BaseUrl && voxcpm2BaseUrl.trim()) {
          const parsed = await validatePublicHttpUrl(voxcpm2BaseUrl);
          targetBase = parsed.toString().replace(/\/+$/, '');
        } else if (envBase) {
          targetBase = envBase.replace(/\/+$/, '');
        } else {
          res.status(400).json({
            error:
              'VoxCPM2 sunucu adresi belirtilmedi. Yerel GPU bilgisayarınızda "vllm serve openbmb/VoxCPM2 --omni --port 8000" çalıştırıp tünel adresini (veya localhost:8000) girin.',
          });
          return;
        }

        const styleParts = [emo.voxcpmTag, style && style.trim() ? style.trim() : ''].filter(Boolean);
        const promptPrefix = styleParts.length > 0 ? `(${styleParts.join(', ')}) ` : '';
        const voxInput =
          mode === 'dual' && secondText.trim()
            ? `${promptPrefix}${cleaned} ${secondText.trim()}`
            : `${promptPrefix}${cleaned}`;

        const voxPayload: Record<string, unknown> = {
          model: (model || 'openbmb/VoxCPM2').trim(),
          input: voxInput,
          voice: voiceName || 'default',
          response_format: 'wav',
          stream: false,
        };
        if (refAudioBase64 && refAudioBase64.startsWith('data:audio/')) {
          voxPayload.ref_audio = refAudioBase64;
          if (refText && refText.trim()) voxPayload.ref_text = refText.trim();
        }

        const voxResp = await fetch(`${targetBase}/v1/audio/speech`, {
          redirect: 'error',
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(voxPayload),
          signal: AbortSignal.timeout(120000),
        });
        if (!voxResp.ok) {
          const errText = await voxResp.text().catch(() => '');
          throw new Error(`VoxCPM2 HTTP ${voxResp.status}: ${errText.slice(0, 260)}`);
        }
        const arrBuf = await voxResp.arrayBuffer();
        const mimeType = voxResp.headers.get('content-type')?.split(';')[0] || 'audio/wav';
        res.json({
          audioBase64: Buffer.from(arrBuf).toString('base64'),
          mimeType,
          providerUsed: 'voxcpm2',
          modelUsed: String(voxPayload.model),
          voiceName: refAudioBase64 ? 'VoxCPM2 (Klonlanmış Ses)' : 'VoxCPM2',
        });
        return;
      }

      // ---------- PROVIDER 2: ELEVENLABS (v1 /text-to-speech/{voice_id}) ----------
      if (provider === 'elevenlabs') {
        const apiKey = (process.env.ELEVENLABS_API_KEY || '').trim();
        if (!apiKey) {
          res.status(400).json({
            error:
              'ELEVENLABS_API_KEY tanımlı değil. Settings > Secrets bölümünden ELEVENLABS_API_KEY ekledikten sonra ElevenLabs dublajı kullanabilirsiniz.',
          });
          return;
        }

        const allowedElevenModels = new Set([
          'eleven_v3',
          'eleven_multilingual_v2',
          'eleven_flash_v2_5',
          'eleven_turbo_v2_5',
        ]);
        const elevenModel =
          model && allowedElevenModels.has(model) ? model : 'eleven_multilingual_v2';
        const voiceIdClean = (elevenVoiceId || voiceName || '21m00Tcm4TlvDq8ikWAM').trim();
        if (!/^[a-zA-Z0-9_-]{8,64}$/.test(voiceIdClean)) {
          res.status(400).json({ error: 'Geçersiz ElevenLabs Voice ID.' });
          return;
        }

        const clamp01 = (v: unknown, fallback: number) =>
          typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : fallback;

        const elevenTextRaw =
          mode === 'dual' && secondText.trim() ? `${cleaned}\n${secondText.trim()}` : cleaned;
        const elevenText =
          elevenModel === 'eleven_v3' && emo.elevenV3Tag
            ? `${emo.elevenV3Tag} ${elevenTextRaw}`
            : elevenTextRaw;

        const elResp = await fetch(
          `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceIdClean)}?output_format=mp3_44100_128`,
          {
            method: 'POST',
            headers: {
              'xi-api-key': apiKey,
              'Content-Type': 'application/json',
              Accept: 'audio/mpeg',
            },
            body: JSON.stringify({
              text: elevenText,
              model_id: elevenModel,
              voice_settings: {
                stability: clamp01(stability, emo.elevenStability),
                similarity_boost: clamp01(similarityBoost, 0.78),
                style: clamp01(styleExaggeration, emo.elevenStyle),
                use_speaker_boost: true,
              },
            }),
            signal: AbortSignal.timeout(90000),
          }
        );

        if (!elResp.ok) {
          const errText = await elResp.text().catch(() => '');
          throw new Error(`ElevenLabs HTTP ${elResp.status}: ${errText.slice(0, 260)}`);
        }
        const arrBuf = await elResp.arrayBuffer();
        res.json({
          audioBase64: Buffer.from(arrBuf).toString('base64'),
          mimeType: 'audio/mpeg',
          providerUsed: 'elevenlabs',
          modelUsed: elevenModel,
          voiceName: voiceIdClean,
        });
        return;
      }

      // ---------- PROVIDER 3: FISH AUDIO / FISHAI (POST https://api.fish.audio/v1/tts) ----------
      if (provider === 'fishaudio') {
        const apiKey = (process.env.FISH_AUDIO_API_KEY || '').trim();
        if (!apiKey) {
          res.status(400).json({
            error:
              'FISH_AUDIO_API_KEY tanımlı değil. Settings > Secrets bölümünden FISH_AUDIO_API_KEY ekledikten sonra Fish Audio (FishAI) dublajı kullanabilirsiniz.',
          });
          return;
        }

        const allowedFishModels = new Set(['s3-pro', 's3-pro-free', 'drama-3', 's2.1-pro', 's2-pro']);
        const fishModel = model && allowedFishModels.has(model) ? model : 's3-pro';

        const fishTextRaw =
          mode === 'dual' && secondText.trim()
            ? `${cleaned}\n${secondText.trim()}`
            : cleaned;
        const fishText = emo.fishTag ? `${emo.fishTag} ${fishTextRaw}` : fishTextRaw;

        const fishBody: Record<string, unknown> = {
          text: fishText,
          format: 'mp3',
        };
        const refIdClean = (fishReferenceId || '').trim();
        if (refIdClean) {
          if (!/^[a-zA-Z0-9_-]{6,80}$/.test(refIdClean)) {
            res.status(400).json({ error: 'Geçersiz Fish Audio Reference ID.' });
            return;
          }
          fishBody.reference_id = refIdClean;
        }

        const fishResp = await fetch('https://api.fish.audio/v1/tts', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
            model: fishModel,
          },
          body: JSON.stringify(fishBody),
          signal: AbortSignal.timeout(90000),
        });

        if (!fishResp.ok) {
          const errText = await fishResp.text().catch(() => '');
          throw new Error(`Fish Audio HTTP ${fishResp.status}: ${errText.slice(0, 260)}`);
        }
        const arrBuf = await fishResp.arrayBuffer();
        res.json({
          audioBase64: Buffer.from(arrBuf).toString('base64'),
          mimeType: 'audio/mpeg',
          providerUsed: 'fishaudio',
          modelUsed: `fish/${fishModel}`,
          voiceName: refIdClean || fishModel,
        });
        return;
      }

      // ---------- PROVIDER 4 (DEFAULT): GEMINI 3.8 TTS ----------
      const allowedVoices = new Set(['Puck', 'Charon', 'Kore', 'Fenrir', 'Zephyr']);
      const primaryVoice = allowedVoices.has(voiceName) ? voiceName : 'Kore';
      const secondaryVoice = allowedVoices.has(secondVoiceName) ? secondVoiceName : 'Puck';
      const geminiStyleCombined = [emo.geminiStyle, style && style.trim() ? style.trim() : '']
        .filter(Boolean)
        .join('. ');

      const ttsClient = getGeminiTtsClient();

      if (mode === 'dual' && secondText.trim()) {
        const sp1 = speakerOneName.trim() || 'Speaker1';
        const sp2 = speakerTwoName.trim() || 'Speaker2';
        const response = await ttsClient.models.generateContent({
          model: 'gemini-3.8-flash-tts',
          contents: [
            {
              role: 'user',
              parts: [
                {
                  text: `${sp1}: ${cleaned}`,
                  speechMetadata: {
                    speaker: sp1,
                    style: geminiStyleCombined || 'Engaging studio host',
                  },
                },
                {
                  text: `${sp2}: ${secondText.trim()}`,
                  speechMetadata: {
                    speaker: sp2,
                    style: geminiStyleCombined || 'Articulate co-host',
                  },
                },
              ],
            },
          ],
          config: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              multiSpeakerVoiceConfig: {
                speakerVoiceConfigs: [
                  {
                    speaker: sp1,
                    voiceConfig: { prebuiltVoiceConfig: { voiceName: primaryVoice } },
                  },
                  {
                    speaker: sp2,
                    voiceConfig: { prebuiltVoiceConfig: { voiceName: secondaryVoice } },
                  },
                ],
              },
            },
          },
        });

        const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
        if (!base64Audio) {
          throw new Error('TTS model returned no audio data.');
        }

        res.json({
          audioBase64: base64Audio,
          mimeType: 'audio/wav',
          providerUsed: 'gemini',
          modelUsed: 'gemini-3.8-flash-tts',
          voiceName: `${primaryVoice} + ${secondaryVoice}`,
        });
        return;
      }

      const geminiModel =
        model === 'gemini-3.8-flash-tts' ? 'gemini-3.8-flash-tts' : 'gemini-3.8-flash-lite-tts';

      const response = await ttsClient.models.generateContent({
        model: geminiModel,
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: cleaned,
                speechMetadata: {
                  style: geminiStyleCombined || 'Clear, professional studio dubbing narrator',
                },
              },
            ],
          },
        ],
        config: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: primaryVoice },
            },
          },
        },
      });

      const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
      if (!base64Audio) {
        throw new Error('TTS model returned no audio data.');
      }

      res.json({
        audioBase64: base64Audio,
        mimeType: 'audio/wav',
        providerUsed: 'gemini',
        modelUsed: geminiModel,
        voiceName: primaryVoice,
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Dubbing TTS generation failed';
      console.error('[/api/tts] Error:', message);
      res.status(500).json({ error: message });
    }
  });

  // ClipCut "Magic" Natural-Language Timeline Editing Agent (Multi-Provider: Gemini, OpenAI, Claude, Ollama)
  // Conversational multi-turn chat editing (native tool calling for Claude / OpenAI / Gemini)
  registerChatEditRoute(app, {
    allowedActionTypes: ALLOWED_MCP_ACTION_TYPES,
    hasRealKey,
    getGeminiClient,
    runMultiProviderJson,
  });
  registerChatAgentRoute(app, {
    allowedActionTypes: ALLOWED_MCP_ACTION_TYPES,
    hasRealKey,
    getGeminiClient,
    runMultiProviderJson,
  });

  app.post('/api/magic-edit', async (req, res) => {
    try {
      const {
        prompt,
        language = 'tr',
        provider = 'gemini',
        ollamaModel,
        ollamaBaseUrl,
        timelineSummary,
        sceneAnalyses = [],
      } = req.body as {
        prompt?: string;
        language?: 'tr' | 'en';
        provider?: AiProviderId;
        ollamaModel?: string;
        ollamaBaseUrl?: string;
        timelineSummary?: Record<string, unknown>;
        sceneAnalyses?: Array<Record<string, unknown>>;
      };

      if (!prompt || !prompt.trim()) {
        res.status(400).json({
          error:
            language === 'tr' ? 'Lütfen bir kurgu komutu girin.' : 'Please enter an edit instruction.',
        });
        return;
      }

      const validProviders: AiProviderId[] = ['gemini', 'openai', 'claude', 'ollama'];
      const safeProvider: AiProviderId = validProviders.includes(provider) ? provider : 'gemini';

      const planned = await planMagicEditActions({
        prompt: prompt.trim().slice(0, 2000),
        language: language === 'en' ? 'en' : 'tr',
        provider: safeProvider,
        ollamaModel,
        ollamaBaseUrl,
        timelineSummary,
        sceneAnalyses,
      });

      res.json(planned);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Magic edit request failed';
      console.error('[/api/magic-edit] Error:', message);
      res.status(500).json({ error: message });
    }
  });

  // Periodic Match Scoreboard OCR Route (Goal / Penalty / VAR / Score Change Detection)
  app.post('/api/ai/scoreboard-ocr', async (req, res) => {
    try {
      const {
        frames = [],
        corner = 'top-left',
        language = 'tr',
        provider = 'gemini',
        ollamaModel,
        ollamaBaseUrl,
      } = (req.body ?? {}) as {
        frames?: Array<{ timeSec?: number; mimeType?: string; data?: string }>;
        corner?: string;
        language?: string;
        provider?: AiProviderId;
        ollamaModel?: string;
        ollamaBaseUrl?: string;
      };

      if (!Array.isArray(frames) || frames.length === 0) {
        res.status(400).json({ error: 'At least one cropped scoreboard frame is required.' });
        return;
      }

      const validProviders: AiProviderId[] = ['gemini', 'openai', 'claude', 'ollama'];
      const safeProvider: AiProviderId = validProviders.includes(provider) ? provider : 'gemini';
      const allowedMimes = new Set(['image/jpeg', 'image/png', 'image/webp']);
      const sanitizedFrames = frames
        .slice(0, 24)
        .filter(
          (f) =>
            typeof f?.timeSec === 'number' &&
            Number.isFinite(f.timeSec) &&
            f.timeSec >= 0 &&
            typeof f?.data === 'string' &&
            f.data.length > 32 &&
            f.data.length <= 750_000 &&
            typeof f?.mimeType === 'string' &&
            allowedMimes.has(f.mimeType)
        )
        .map((f) => ({
          timeSec: Number(f.timeSec!.toFixed(2)),
          mimeType: f.mimeType!,
          data: f.data!,
        }));

      if (sanitizedFrames.length === 0) {
        res.status(400).json({ error: 'No valid scoreboard image frames supplied.' });
        return;
      }

      const safeCorner = ['top-left', 'top-right', 'bottom-left', 'bottom-right'].includes(corner)
        ? corner
        : 'top-left';
      const systemPrompt = `You are a precision sports broadcast OCR engine specializing in football/soccer match scorebugs cropped from the ${safeCorner} corner of video frames (beIN Sports, Süper Lig, UEFA Champions League, Premier League, TRT Spor, Exxen, A Spor, LaLiga, etc.).
For EACH provided frame (in exact 0-based order), carefully inspect the top/corner overlay graphic and read:
1. visible (boolean): true ONLY if an actual broadcast match scoreboard / scorebug / event graphic is visibly present. During replays, close-ups, intros, or commercials where no scoreboard is shown, set visible: false, homeScore: -1, awayScore: -1, eventType: "none".
2. homeTeam & awayTeam: 2–5 char team codes/abbreviations (e.g. "GS", "FB", "BJK", "TS", "GSA", "FNB", "RMA", "BAR", "MCI", "LIV", "TUR", "ESP") exactly as shown left-to-right (or top-to-bottom).
3. homeScore & awayScore: exact integer goals (0..15) sitting directly next to the two team codes (e.g. "GS 2 - 1 FB" -> homeScore: 2, awayScore: 1).
   CRITICAL: NEVER confuse the match clock/timer (e.g. "12:34", "45+2", "78:05") with the team scores! Scores are small single-digit (or rarely 10-15) integers right next to the team names/badges, separated by a dash, bar, or color box. If the score digits are occluded, blurry, or missing, return -1.
4. minute: match clock string (e.g. "14:22", "34'", "45+2'", "88:10") if visible, otherwise "".
5. eventType:
   - "goal" if a GOAL / GOL banner, flashing goal animation, or scorer overlay is visible in the scoreboard area
   - "penalty" if PENALTY / PENALTI / PEN banner is visible
   - "var" if VAR / VAR CHECK / VAR İNCELEMESİ banner is visible
   - "red_card" if RED CARD / KIRMIZI KART banner OR a small red-card rectangle icon appears next to a team code
   - otherwise "none".
6. rawText: verbatim text read from the scoreboard bar (e.g. "GS 1-0 FB 34:12").
7. confidence: 0.0..1.0 honest reading certainty.
Respond strictly with valid JSON matching the requested schema.`;

      const frameIndexText = sanitizedFrames
        .map((f, idx) => `Frame #${idx} at t=${f.timeSec}s`)
        .join('\n');

      if (safeProvider === 'gemini') {
        const ai = getGeminiClient();
        const parts: Array<
          { text: string } | { inlineData: { mimeType: string; data: string } }
        > = [
          {
            text: `Perform precision scoreboard OCR on these ${sanitizedFrames.length} ${safeCorner} cropped frames (${language === 'tr' ? 'Turkish / International football broadcast' : 'Football broadcast'}):\n${frameIndexText}`,
          },
        ];
        for (let i = 0; i < sanitizedFrames.length; i++) {
          const f = sanitizedFrames[i];
          parts.push({ text: `--- Frame #${i} (t=${f.timeSec}s) ---` });
          parts.push({ inlineData: { mimeType: f.mimeType, data: f.data } });
        }

        const { response, modelUsed: ocrModelUsed } = await generateGeminiWithFallback(ai, {
          model: 'gemini-4-hydrogen',
          contents: { parts },
          config: {
            systemInstruction: systemPrompt,
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                readings: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      frameIndex: { type: Type.INTEGER },
                      timeSec: { type: Type.NUMBER },
                      visible: { type: Type.BOOLEAN },
                      homeTeam: { type: Type.STRING },
                      awayTeam: { type: Type.STRING },
                      homeScore: { type: Type.INTEGER },
                      awayScore: { type: Type.INTEGER },
                      minute: { type: Type.STRING },
                      eventType: { type: Type.STRING },
                      rawText: { type: Type.STRING },
                      confidence: { type: Type.NUMBER },
                    },
                  },
                },
              },
            },
          },
        });

        const parsed = extractJsonObject(response.text ?? '{"readings":[]}');
        const rawList = Array.isArray(parsed.readings) ? parsed.readings : [];
        const normalized = rawList.map((item: unknown, idx: number) => {
          const r = (item ?? {}) as Record<string, unknown>;
          const fi =
            typeof r.frameIndex === 'number' && sanitizedFrames[r.frameIndex]
              ? r.frameIndex
              : Math.min(idx, sanitizedFrames.length - 1);
          const hs =
            typeof r.homeScore === 'number' && r.homeScore >= 0 && r.homeScore <= 20
              ? Math.round(r.homeScore)
              : null;
          const as =
            typeof r.awayScore === 'number' && r.awayScore >= 0 && r.awayScore <= 20
              ? Math.round(r.awayScore)
              : null;
          const ev = String(r.eventType ?? 'none').toLowerCase();
          const safeEv = ['goal', 'penalty', 'var', 'red_card'].includes(ev) ? ev : 'none';
          return {
            timeSec: sanitizedFrames[fi]?.timeSec ?? Number(r.timeSec ?? 0),
            visible: Boolean(r.visible),
            homeTeam: String(r.homeTeam ?? '').trim().slice(0, 14),
            awayTeam: String(r.awayTeam ?? '').trim().slice(0, 14),
            homeScore: hs,
            awayScore: as,
            minute: String(r.minute ?? '').trim().slice(0, 12),
            eventType: safeEv,
            rawText: String(r.rawText ?? '').trim().slice(0, 96),
            confidence: Math.max(0, Math.min(1, Number(r.confidence ?? 0.78))),
          };
        });

        res.json({
          engine: 'gemini',
          modelUsed: ocrModelUsed,
          readings: normalized,
        });
        return;
      }

      // OpenAI / Claude / Ollama vision fallback via runMultiProviderJson
      const result = await runMultiProviderJson({
        provider: safeProvider,
        ollamaModel,
        ollamaBaseUrl,
        systemPrompt,
        userPrompt: `Read the ${safeCorner} scoreboard in each of the ${sanitizedFrames.length} frames below and return JSON { "readings": [ { "frameIndex": 0, "timeSec": 0, "visible": true, "homeTeam": "GS", "awayTeam": "FB", "homeScore": 1, "awayScore": 0, "minute": "34'", "eventType": "none"|"goal"|"penalty"|"var"|"red_card", "rawText": "GS 1-0 FB 34'", "confidence": 0.9 } ] }.\n${frameIndexText}`,
        imagesBase64: sanitizedFrames.map((f, idx) => ({
          mimeType: f.mimeType,
          data: f.data,
          label: `Frame #${idx} at t=${f.timeSec}s`,
        })),
      });

      const rawList = Array.isArray(result.json.readings) ? result.json.readings : [];
      const normalized = rawList.map((item: unknown, idx: number) => {
        const r = (item ?? {}) as Record<string, unknown>;
        const fi =
          typeof r.frameIndex === 'number' && sanitizedFrames[r.frameIndex]
            ? r.frameIndex
            : Math.min(idx, sanitizedFrames.length - 1);
        const hs =
          typeof r.homeScore === 'number' && r.homeScore >= 0 && r.homeScore <= 20
            ? Math.round(r.homeScore)
            : null;
        const as =
          typeof r.awayScore === 'number' && r.awayScore >= 0 && r.awayScore <= 20
            ? Math.round(r.awayScore)
            : null;
        const ev = String(r.eventType ?? 'none').toLowerCase();
        const safeEv = ['goal', 'penalty', 'var', 'red_card'].includes(ev) ? ev : 'none';
        return {
          timeSec: sanitizedFrames[fi]?.timeSec ?? Number(r.timeSec ?? 0),
          visible: Boolean(r.visible),
          homeTeam: String(r.homeTeam ?? '').trim().slice(0, 14),
          awayTeam: String(r.awayTeam ?? '').trim().slice(0, 14),
          homeScore: hs,
          awayScore: as,
          minute: String(r.minute ?? '').trim().slice(0, 12),
          eventType: safeEv,
          rawText: String(r.rawText ?? '').trim().slice(0, 96),
          confidence: Math.max(0, Math.min(1, Number(r.confidence ?? 0.78))),
        };
      });

      res.json({
        engine: result.providerUsed,
        modelUsed: result.modelUsed,
        readings: normalized,
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Scoreboard OCR request failed';
      console.error('[/api/ai/scoreboard-ocr] Error:', message);
      res.status(500).json({ error: message });
    }
  });

  // Semantic Football Commentary Transcript & Multi-Signal Match Event Analyzer (Anchor + Margins + Ground-Truth Score Quota)
  app.post('/api/ai/analyze-match-transcript', async (req, res) => {
    try {
      const {
        segments = [],
        totalDuration = 0,
        partIndex = 1,
        totalParts = 1,
        ocrGoals = [],
        matchRecon,
        audioPeaks = [],
        homeTeam = '',
        awayTeam = '',
        language = 'tr',
        provider = 'gemini',
        ollamaModel,
        ollamaBaseUrl,
      } = (req.body ?? {}) as {
        segments?: Array<{ startTime: number; endTime: number; text: string }>;
        totalDuration?: number;
        partIndex?: number;
        totalParts?: number;
        ocrGoals?: Array<{ timeSec: number; scoreSnapshot?: string; minute?: string; label?: string }>;
        matchRecon?: {
          startScore?: string | null;
          halfTimeScore?: string | null;
          finalScore?: string | null;
          matchStartSec?: number;
          halfTimeSec?: number | null;
          matchEndSec?: number;
          expectedTotalGoals?: number;
          expectedFirstHalfGoals?: number | null;
          expectedSecondHalfGoals?: number | null;
          scoreBrackets?: Array<{
            prevTimeSec: number;
            currTimeSec: number;
            prevScore: string;
            newScore: string;
            goalsAdded: number;
            minute?: string;
          }>;
        };
        audioPeaks?: Array<{ timeSec: number; intensity: number }>;
        homeTeam?: string;
        awayTeam?: string;
        language?: 'tr' | 'en';
        provider?: AiProviderId;
        ollamaModel?: string;
        ollamaBaseUrl?: string;
      };

      const validSegments = Array.isArray(segments)
        ? segments.filter(
            (s) =>
              typeof s?.startTime === 'number' &&
              typeof s?.endTime === 'number' &&
              typeof s?.text === 'string' &&
              s.text.trim().length > 0
          )
        : [];

      if (validSegments.length === 0) {
        res.status(400).json({ error: 'No timestamped transcript segments provided.' });
        return;
      }

      const validProviders: AiProviderId[] = ['gemini', 'openai', 'claude', 'ollama'];
      const safeProvider: AiProviderId = validProviders.includes(provider) ? provider : 'gemini';

      const formatSec = (sec: number): string => {
        const s = Math.max(0, Math.floor(sec));
        const m = Math.floor(s / 60);
        const r = s % 60;
        return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
      };

      const transcriptBlock = validSegments
        .map(
          (seg) =>
            `[${seg.startTime.toFixed(1)}s - ${seg.endTime.toFixed(1)}s | ${formatSec(seg.startTime)}] ${seg.text.trim()}`
        )
        .join('\n');

      const ocrBlock =
        Array.isArray(ocrGoals) && ocrGoals.length > 0
          ? JSON.stringify(ocrGoals.slice(0, 20))
          : 'None';
      const peaksBlock =
        Array.isArray(audioPeaks) && audioPeaks.length > 0
          ? JSON.stringify(audioPeaks.slice(0, 25))
          : 'None';

      const reconBlock = matchRecon
        ? `SCOREBOARD RECONNAISSANCE GROUND TRUTH (90-min football match: 1st Half 0-45', 2nd Half 45'-90'+):
- Start Score: ${matchRecon.startScore ?? 'unknown'} (match starts ~${(matchRecon.matchStartSec ?? 0).toFixed(1)}s)
- Half-Time (45') Score: ${matchRecon.halfTimeScore ?? 'unknown'}${matchRecon.halfTimeSec != null ? ` (around ${matchRecon.halfTimeSec.toFixed(1)}s)` : ''}
- Final (90'+) Score: ${matchRecon.finalScore ?? 'unknown'} (match ends ~${(matchRecon.matchEndSec ?? totalDuration).toFixed(1)}s)
- MATHEMATICAL GOAL QUOTA: Expected TOTAL goals in this video = ${matchRecon.expectedTotalGoals ?? 'unknown'}${
            matchRecon.expectedFirstHalfGoals != null && matchRecon.expectedSecondHalfGoals != null
              ? ` (${matchRecon.expectedFirstHalfGoals} in 1st Half, ${matchRecon.expectedSecondHalfGoals} in 2nd Half)`
              : ''
          }
- Wide Scoreboard Change Brackets (each bracket PROVES goal(s) occurred inside [prevTimeSec .. currTimeSec]!):
${
  Array.isArray(matchRecon.scoreBrackets) && matchRecon.scoreBrackets.length > 0
    ? matchRecon.scoreBrackets
        .map(
          (b, idx) =>
            `  Bracket #${idx + 1}: [${b.prevTimeSec.toFixed(1)}s .. ${b.currTimeSec.toFixed(1)}s] score changed ${b.prevScore} -> ${b.newScore} (+${b.goalsAdded} goal${b.goalsAdded > 1 ? 's' : ''}${b.minute ? `, clock ~${b.minute}` : ''})`
        )
        .join('\n')
    : '  None detected yet'
}`
        : 'No scoreboard recon supplied.';

      const systemPrompt = `You are a creative, ultra-sharp football (soccer) broadcast highlights director specializing in Turkish (beIN Sports / TRT Spor / Exxen) and English commentary.
Your mission: Scan EVERY SINGLE LINE of the commentary transcript chronologically and extract ALL goals AND ALL exciting/important match positions with their EXACT ANCHOR TIMESTAMP (triggerTime) and intelligent broadcast cut MARGINS (preMarginSec before anchor for attack build-up, postMarginSec after anchor for finish/celebration/reaction).

CRITICAL FOOTBALL INTELLIGENCE RULES:
1. EXTRACT REAL PLAYS — NEVER RETURN ONLY KICKOFF/FULLTIME!
   - A real match highlight reel consists of GOALS, PENALTIES, RED CARDS, VAR REVIEWS, WOODWORK HITS, BIG SAVES, and DANGEROUS CHANCES / SHOTS / FREE KICKS / HEADERS in strict chronological order!
   - NEVER return only "kickoff" and "fulltime" or stop after 1–2 events! Inspect the ENTIRE transcript chunk from first line to last line and extract EVERY genuine exciting play (typically 4–14 plays per 15-minute chunk of live football!).
2. USE SCOREBOARD GROUND TRUTH TO GUARANTEE ZERO MISSED GOALS!
   - A football match is 90 minutes (45' first half + 45' second half).
   - If the Scoreboard Reconnaissance shows e.g. Start 0-0 -> HT 1-0 -> Final 2-1, then there MUST be EXACTLY 3 GOALS (1 in 1st half, 2 in 2nd half), and each Wide Scoreboard Change Bracket tells you the exact [prevTimeSec .. currTimeSec] window where each goal happened!
   - Actively search inside EVERY score-change bracket for the commentator's goal anchor — even if ASR mangled "Gooool!" into "Gool / Go / Oool / top ağlarda / filelerle buluştu / skoru yaptı / öne geçti / beraberliği yakaladı / farkı ikiye çıkardı / penaltıyı gole çevirdi / vurdu ve gol / kendi kalesine / scores / it's in"!
   - Conversely, if the scoreboard shows 0 goals in a half/bracket and the commentator yells "gol kaçtı / ofsayt / iptal / direkten döndü / kaleci çıkardı", NEVER falsely label it "goal" — label it "chance", "big_save", "woodwork", or "var"!
3. FIND EXACT ANCHOR TIME + SMART BROADCAST MARGINS FOR EVERY KEY POSITION:
   - "goal" (priority 10): anchorTime = exact second of the shot/goal call. Margins: preMarginSec 7–10s (pass/assist build-up), postMarginSec 12–16s (net ripple + celebration).
   - "penalty" (priority 9): anchorTime = penalty whistle or kick. Margins: preMarginSec 5–7s, postMarginSec 10–13s.
   - "red_card" (priority 9): anchorTime = foul or red card shown. Margins: preMarginSec 5–7s, postMarginSec 8–11s.
   - "var" (priority 8): anchorTime = VAR check / decision / disallowed goal. Margins: preMarginSec 4–6s, postMarginSec 7–10s.
   - "woodwork" (priority 8): anchorTime = ball hitting crossbar/post ("direkten döndü / çatal / üst direk"). Margins: preMarginSec 5–6s, postMarginSec 6–8s.
   - "big_save" (priority 7–8): anchorTime = goalkeeper save ("kaleci çıkardı / son anda / kornere çeldi / kurtardı / parmaklarının ucuyla"). Margins: preMarginSec 4–6s, postMarginSec 5–7s.
   - "chance" (priority 6–7): anchorTime = dangerous shot / karşı karşıya / kafa vuruşu / frikik / serbest vuruş / mutlak pozisyon / ceza sahası içi tehlike / az farkla aut. Margins: preMarginSec 4–6s, postMarginSec 5–7s.
4. ZERO HALLUCINATION & ZERO EQUAL-INTERVAL GUESSING:
   - Ground EVERY triggerTime strictly in the exact [startTime - endTime] timestamps printed in the transcript below within [0, ${Math.max(10, totalDuration).toFixed(1)}].
   - Ignore pre-match studio talk, halftime commercials, and post-match chatter outside the match boundaries.
   - Deduplicate: one goal celebrated for 20s of commentary = ONE clean goal event (not 3 duplicates).
   - Do NOT emit "kickoff", "halftime", or "fulltime" in the events array; emit ONLY real match action events ("goal", "penalty", "red_card", "var", "woodwork", "big_save", "chance").
5. Return strictly valid JSON.`;

      const partStartSec = validSegments[0]?.startTime ?? 0;
      const partEndSec = validSegments[validSegments.length - 1]?.endTime ?? totalDuration;
      const safePartIdx = Math.max(1, Number(partIndex) || 1);
      const safeTotalParts = Math.max(safePartIdx, Number(totalParts) || 1);

      const userPrompt = `Match metadata:
Total video duration: ${totalDuration.toFixed(1)}s
Current transcript part: Part ${safePartIdx}/${safeTotalParts} (covering ${formatSec(partStartSec)} .. ${formatSec(partEndSec)} / ${partStartSec.toFixed(1)}s .. ${partEndSec.toFixed(1)}s)
Known teams: Home="${homeTeam}", Away="${awayTeam}"
${reconBlock}
Additional OCR score events in this part: ${ocrBlock}
Top real audio crowd/commentator spikes in this part: ${peaksBlock}
Output label language: ${language === 'tr' ? 'Turkish' : 'English'}

TIMESTAMPED COMMENTARY TRANSCRIPT — PART ${safePartIdx}/${safeTotalParts} (${validSegments.length} lines):
${transcriptBlock}

Return strictly valid JSON:
{
  "homeTeam": "<team name/code if known or empty>",
  "awayTeam": "<team name/code if known or empty>",
  "finalScore": "<e.g. 2-1 if known, else empty>",
  "events": [
    {
      "eventType": "goal" | "penalty" | "red_card" | "var" | "woodwork" | "big_save" | "chance",
      "triggerTime": 124.5,
      "preMarginSec": 8.0,
      "postMarginSec": 14.0,
      "startTime": 116.5,
      "endTime": 138.5,
      "title": "<short vivid Turkish/English broadcast label, e.g. GOL! Icardi (1-0) or Direkten Döndü!>",
      "scoreSnapshot": "<e.g. 1-0 if known, else empty>",
      "minute": "<e.g. 34' if mentioned, else empty>",
      "priority": 10,
      "confidence": 0.95,
      "quote": "<short verbatim transcript phrase proving this anchor>"
    }
  ]
}`;

      const normalizeEvents = (rawEvents: unknown[]) => {
        const allowed = new Set([
          'goal',
          'penalty',
          'red_card',
          'var',
          'woodwork',
          'big_save',
          'chance',
          'kickoff',
          'halftime',
          'fulltime',
        ]);
        const maxDur = Math.max(1, Number(totalDuration) || 36000);
        return rawEvents
          .map((item) => {
            const ev = (item ?? {}) as Record<string, unknown>;
            const rawType = String(ev.eventType ?? 'chance').toLowerCase();
            const eventType = allowed.has(rawType) ? rawType : 'chance';
            const triggerTime = Math.max(0, Math.min(maxDur, Number(ev.triggerTime ?? 0)));
            const defaultPre =
              eventType === 'goal' ? 8.0 : eventType === 'penalty' ? 6.0 : eventType === 'red_card' ? 6.0 : 5.0;
            const defaultPost =
              eventType === 'goal' ? 14.0 : eventType === 'penalty' ? 11.5 : eventType === 'red_card' ? 9.5 : 6.5;
            const preMargin =
              typeof ev.preMarginSec === 'number' && Number.isFinite(ev.preMarginSec)
                ? Math.max(3.0, Math.min(14.0, ev.preMarginSec))
                : defaultPre;
            const postMargin =
              typeof ev.postMarginSec === 'number' && Number.isFinite(ev.postMarginSec)
                ? Math.max(3.5, Math.min(18.0, ev.postMarginSec))
                : defaultPost;
            const rawStart =
              typeof ev.startTime === 'number' && Number.isFinite(ev.startTime)
                ? Math.min(ev.startTime, triggerTime - Math.min(3.5, preMargin))
                : triggerTime - preMargin;
            const rawEnd =
              typeof ev.endTime === 'number' && Number.isFinite(ev.endTime)
                ? Math.max(ev.endTime, triggerTime + Math.min(4.0, postMargin))
                : triggerTime + postMargin;
            const startTime = Math.max(0, Math.min(triggerTime, rawStart));
            const endTime = Math.min(
              maxDur,
              Math.max(startTime + 3.0, Math.max(triggerTime + 2.0, rawEnd))
            );
            return {
              eventType,
              triggerTime: Number(triggerTime.toFixed(2)),
              preMarginSec: Number((triggerTime - startTime).toFixed(2)),
              postMarginSec: Number((endTime - triggerTime).toFixed(2)),
              startTime: Number(startTime.toFixed(2)),
              endTime: Number(endTime.toFixed(2)),
              title: String(ev.title ?? '').trim().slice(0, 72) || eventType.toUpperCase(),
              scoreSnapshot: String(ev.scoreSnapshot ?? '').trim().slice(0, 12),
              minute: String(ev.minute ?? '').trim().slice(0, 12),
              priority: Math.max(
                1,
                Math.min(10, Math.round(Number(ev.priority ?? (eventType === 'goal' ? 10 : 7))))
              ),
              confidence: Math.max(0.1, Math.min(1, Number(ev.confidence ?? 0.85))),
              quote: String(ev.quote ?? '').trim().slice(0, 120),
            };
          })
          .filter((e) => Number.isFinite(e.triggerTime) && e.endTime > e.startTime)
          .sort((a, b) => a.triggerTime - b.triggerTime);
      };

      if (safeProvider === 'gemini') {
        const ai = getGeminiClient();
        const { response, modelUsed: matchModelUsed } = await generateGeminiWithFallback(ai, {
          model: 'gemini-4-hydrogen',
          contents: userPrompt,
          config: {
            systemInstruction: systemPrompt,
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            maxOutputTokens: 8192,
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                homeTeam: { type: Type.STRING },
                awayTeam: { type: Type.STRING },
                finalScore: { type: Type.STRING },
                events: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      eventType: { type: Type.STRING },
                      triggerTime: { type: Type.NUMBER },
                      preMarginSec: { type: Type.NUMBER },
                      postMarginSec: { type: Type.NUMBER },
                      startTime: { type: Type.NUMBER },
                      endTime: { type: Type.NUMBER },
                      title: { type: Type.STRING },
                      scoreSnapshot: { type: Type.STRING },
                      minute: { type: Type.STRING },
                      priority: { type: Type.INTEGER },
                      confidence: { type: Type.NUMBER },
                      quote: { type: Type.STRING },
                    },
                    required: ['eventType', 'triggerTime', 'startTime', 'endTime', 'title', 'priority'],
                  },
                },
              },
              required: ['events'],
            },
          },
        });
        const rawText = (response.text ?? '').trim();
        const parsed = tryExtractJsonObject(rawText);
        if (!parsed) {
          console.warn(
            `[/api/ai/analyze-match-transcript] Non-JSON Gemini response on part ${safePartIdx}/${safeTotalParts}; returning empty fallback JSON. Preview:`,
            rawText.slice(0, 180)
          );
          res.json({
            engine: 'gemini',
            modelUsed: matchModelUsed,
            homeTeam: String(homeTeam ?? '').trim().slice(0, 14),
            awayTeam: String(awayTeam ?? '').trim().slice(0, 14),
            finalScore: '',
            events: [],
            fallback: true,
          });
          return;
        }
        const events = normalizeEvents(Array.isArray(parsed.events) ? parsed.events : []);
        res.json({
          engine: 'gemini',
          modelUsed: matchModelUsed,
          homeTeam: String(parsed.homeTeam ?? homeTeam ?? '').trim().slice(0, 14),
          awayTeam: String(parsed.awayTeam ?? awayTeam ?? '').trim().slice(0, 14),
          finalScore: String(parsed.finalScore ?? '').trim().slice(0, 12),
          events,
        });
        return;
      }

      const result = await runMultiProviderJson({
        provider: safeProvider,
        ollamaModel,
        ollamaBaseUrl,
        systemPrompt,
        userPrompt,
        allowJsonFallback: true,
        fallbackJson: {
          homeTeam: String(homeTeam ?? '').trim().slice(0, 14),
          awayTeam: String(awayTeam ?? '').trim().slice(0, 14),
          finalScore: '',
          events: [],
        },
      });
      const events = normalizeEvents(Array.isArray(result.json.events) ? result.json.events : []);
      res.json({
        engine: result.providerUsed,
        modelUsed: result.modelUsed,
        homeTeam: String(result.json.homeTeam ?? homeTeam ?? '').trim().slice(0, 14),
        awayTeam: String(result.json.awayTeam ?? awayTeam ?? '').trim().slice(0, 14),
        finalScore: String(result.json.finalScore ?? '').trim().slice(0, 12),
        events,
        ...(result.jsonFallbackUsed ? { fallback: true } : {}),
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Match transcript analysis failed';
      if (err instanceof SyntaxError || /valid JSON|Unexpected token|Unexpected end of JSON/i.test(message)) {
        console.warn('[/api/ai/analyze-match-transcript] JSON parse fallback triggered:', message);
        const body = (req.body ?? {}) as { homeTeam?: string; awayTeam?: string; provider?: AiProviderId };
        res.json({
          engine: body.provider || 'gemini',
          modelUsed: '',
          homeTeam: String(body.homeTeam ?? '').trim().slice(0, 14),
          awayTeam: String(body.awayTeam ?? '').trim().slice(0, 14),
          finalScore: '',
          events: [],
          fallback: true,
          warning: message,
        });
        return;
      }
      console.error('[/api/ai/analyze-match-transcript] Error:', message);
      res.status(500).json({ error: message });
    }
  });

  // Semantic Story / Film Trailer / Movie Summary / Video Recap Transcript Beat Analyzer
  app.post('/api/ai/analyze-story-transcript', async (req, res) => {
    try {
      const {
        templateId = 'movie_summary',
        segments = [],
        totalDuration = 0,
        targetDurationSec = 60,
        partIndex = 1,
        totalParts = 1,
        audioPeaks = [],
        prompt = '',
        language = 'tr',
        provider = 'gemini',
        ollamaModel,
        ollamaBaseUrl,
      } = (req.body ?? {}) as {
        templateId?: string;
        segments?: Array<{ startTime: number; endTime: number; text: string }>;
        totalDuration?: number;
        targetDurationSec?: number;
        partIndex?: number;
        totalParts?: number;
        audioPeaks?: Array<{ timeSec: number; intensity: number }>;
        prompt?: string;
        language?: 'tr' | 'en';
        provider?: AiProviderId;
        ollamaModel?: string;
        ollamaBaseUrl?: string;
      };

      const validSegments = Array.isArray(segments)
        ? segments
            .slice(0, 220)
            .filter(
              (s) =>
                typeof s?.startTime === 'number' &&
                Number.isFinite(s.startTime) &&
                typeof s?.endTime === 'number' &&
                Number.isFinite(s.endTime) &&
                typeof s?.text === 'string' &&
                s.text.trim().length > 0
            )
        : [];

      if (validSegments.length === 0) {
        res.status(400).json({ error: 'No timestamped transcript segments provided.' });
        return;
      }

      const safeTemplate = ALLOWED_THEME_TEMPLATE_IDS.has(templateId) ? templateId : 'movie_summary';
      const validProviders: AiProviderId[] = ['gemini', 'openai', 'claude', 'ollama'];
      const safeProvider: AiProviderId = validProviders.includes(provider) ? provider : 'gemini';
      const maxDur = Math.max(10, Number(totalDuration) || 36000);

      const transcriptBlock = validSegments
        .map((s) => `[${s.startTime.toFixed(1)}s - ${s.endTime.toFixed(1)}s] ${s.text.trim().slice(0, 220)}`)
        .join('\n');

      const systemPrompt = `You are an award-winning cinema trailer editor and narrative story-summary director.
Scan the timestamped transcript chunk and extract the strongest narrative beats for a "${safeTemplate}" cut:
- For "trailer" or "teaser": pick gripping opening hook lines, suspenseful dialogue without spoiling the ending, dramatic turning points, and high-energy climax moments.
- For "movie_summary", "video_summary", or "documentary": pick complete chronological story beats (setup, key revelations, turning points, climax, resolution) with clean sentence-complete startTime..endTime margins so dialogue is NEVER cut mid-sentence.
Return strictly valid JSON.`;

      const userPrompt = `Template: ${safeTemplate}
Target reel duration: ${Number(targetDurationSec) || 60}s | Total video duration: ${maxDur.toFixed(1)}s | Part ${Math.max(1, Number(partIndex) || 1)}/${Math.max(1, Number(totalParts) || 1)}
Creative direction: "${String(prompt || '').slice(0, 300)}"
Audio energy peaks in this part: ${JSON.stringify(Array.isArray(audioPeaks) ? audioPeaks.slice(0, 16) : [])}
Output label language: ${language === 'tr' ? 'Turkish' : 'English'}

TRANSCRIPT:
${transcriptBlock}

Return strictly valid JSON:
{
  "beats": [
    {
      "beatType": "hook" | "setup" | "dialogue" | "turning_point" | "action" | "climax" | "resolution",
      "triggerTime": 45.2,
      "startTime": 41.0,
      "endTime": 53.5,
      "title": "<short vivid scene label>",
      "intensity": 0.88,
      "quote": "<short verbatim line>"
    }
  ]
}`;

      const normalizeBeats = (rawList: unknown[]) => {
        const allowed = new Set([
          'hook',
          'setup',
          'dialogue',
          'turning_point',
          'action',
          'climax',
          'resolution',
        ]);
        return rawList
          .slice(0, 30)
          .map((item) => {
            const b = (item ?? {}) as Record<string, unknown>;
            const rawBt = String(b.beatType ?? 'dialogue').toLowerCase();
            const beatType = allowed.has(rawBt) ? rawBt : 'dialogue';
            const triggerTime = Math.max(0, Math.min(maxDur, Number(b.triggerTime ?? b.startTime ?? 0)));
            const startTime = Math.max(
              0,
              Math.min(triggerTime, Number(b.startTime ?? Math.max(0, triggerTime - 3.5)))
            );
            const endTime = Math.min(
              maxDur,
              Math.max(startTime + 2.5, Number(b.endTime ?? triggerTime + 6.0))
            );
            return {
              beatType,
              triggerTime: Number(triggerTime.toFixed(2)),
              startTime: Number(startTime.toFixed(2)),
              endTime: Number(endTime.toFixed(2)),
              title: String(b.title ?? beatType).trim().slice(0, 68) || beatType,
              intensity: Math.max(0.2, Math.min(1, Number(b.intensity ?? 0.78))),
              quote: String(b.quote ?? '').trim().slice(0, 110),
            };
          })
          .filter((b) => Number.isFinite(b.triggerTime) && b.endTime > b.startTime)
          .sort((a, b) => a.startTime - b.startTime);
      };

      const result = await runMultiProviderJson({
        provider: safeProvider,
        ollamaModel,
        ollamaBaseUrl,
        systemPrompt,
        userPrompt,
        allowJsonFallback: true,
        fallbackJson: { beats: [] },
      });

      const rawBeats = Array.isArray(result.json.beats)
        ? result.json.beats
        : Array.isArray(result.json.events)
          ? result.json.events
          : [];

      res.json({
        engine: result.providerUsed,
        modelUsed: result.modelUsed,
        beats: normalizeBeats(rawBeats),
        ...(result.jsonFallbackUsed ? { fallback: true } : {}),
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Story transcript analysis failed';
      if (err instanceof SyntaxError || /valid JSON|Unexpected token|Unexpected end of JSON/i.test(message)) {
        res.json({ engine: 'fallback', modelUsed: '', beats: [], fallback: true, warning: message });
        return;
      }
      console.error('[/api/ai/analyze-story-transcript] Error:', message);
      res.status(500).json({ error: message });
    }
  });

  // ============================================================================
  // ClipCut Pro MCP Server (JSON-RPC 2.0 + REST Agent Helpers)
  // Designed so any AI / LLM / MCP client can inspect, plan, and drive the full NLE
  // ============================================================================

  app.get('/api/mcp/tools', (_req, res) => {
    res.json({
      server: {
        name: 'clipcut-ai-mcp',
        version: '2.0.0',
        protocolVersion: '2024-11-05',
      },
      endpoints: {
        jsonRpc: '/api/mcp',
        prompt: '/api/mcp/prompt',
        timeline: '/api/mcp/timeline',
        command: '/api/mcp/timeline/command',
        batch: '/api/mcp/timeline/batch',
        ack: '/api/mcp/timeline/ack',
        history: '/api/mcp/history',
      },
      themes: MCP_THEME_CATALOG,
      allowedActionTypes: Array.from(ALLOWED_MCP_ACTION_TYPES),
      tools: MCP_TOOL_DEFINITIONS,
    });
  });

  app.get('/api/mcp/history', (_req, res) => {
    res.json({
      queuedCount: mcpActionQueue.length,
      history: mcpCommandHistory.slice(0, 30),
    });
  });

  app.get('/api/mcp/timeline', (_req, res) => {
    const pendingActions = mcpActionQueue.splice(0, mcpActionQueue.length);
    for (const item of pendingActions) {
      const rec = mcpCommandHistory.find((h) => h.id === item.id);
      if (rec) {
        rec.status = 'dispatched';
        rec.updatedAt = Date.now();
      }
    }
    res.json({
      snapshot: latestTimelineSnapshot,
      pendingActions,
    });
  });

  app.post('/api/mcp/timeline/sync', (req, res) => {
    if (req.body && typeof req.body === 'object') {
      latestTimelineSnapshot = {
        ...req.body,
        updatedAt: Date.now(),
      };
    }
    res.json({ ok: true });
  });

  app.post('/api/mcp/timeline/ack', (req, res) => {
    const { ids = [], status = 'applied', detail = '' } = (req.body ?? {}) as {
      ids?: string[];
      status?: 'applied' | 'error';
      detail?: string;
    };
    const safeStatus = status === 'error' ? 'error' : 'applied';
    const safeDetail = String(detail || '').slice(0, 200);
    if (Array.isArray(ids)) {
      for (const id of ids.slice(0, 50)) {
        const rec = mcpCommandHistory.find((h) => h.id === id);
        if (rec) {
          rec.status = safeStatus;
          rec.detail = safeDetail || undefined;
          rec.updatedAt = Date.now();
        }
      }
    }
    res.json({ ok: true });
  });

  app.post('/api/mcp/timeline/command', (req, res) => {
    const { source = 'mcp-agent', action } = (req.body ?? {}) as {
      source?: string;
      action?: Record<string, unknown>;
    };
    if (!action || typeof action.type !== 'string') {
      res.status(400).json({ error: 'Invalid MCP action payload: missing action.type' });
      return;
    }
    const item = enqueueValidatedMcpAction(action, source);
    if (!item) {
      res.status(400).json({
        error: `Unsupported MCP action type "${action.type}".`,
        allowedActionTypes: Array.from(ALLOWED_MCP_ACTION_TYPES),
      });
      return;
    }
    res.json({ ok: true, queued: item });
  });

  app.post('/api/mcp/timeline/batch', (req, res) => {
    const { source = 'mcp-agent', actions = [] } = (req.body ?? {}) as {
      source?: string;
      actions?: Array<Record<string, unknown>>;
    };
    if (!Array.isArray(actions) || actions.length === 0) {
      res.status(400).json({ error: 'Provide a non-empty actions array.' });
      return;
    }
    const queued: McpQueuedAction[] = [];
    const rejected: string[] = [];
    for (const act of actions.slice(0, 40)) {
      const item = enqueueValidatedMcpAction(act, source);
      if (item) queued.push(item);
      else rejected.push(String(act?.type ?? 'unknown'));
    }
    res.json({ ok: true, queuedCount: queued.length, queued, rejected });
  });

  // High-level Natural Language MCP Prompt Executor (AI plans actions against live snapshot & auto-queues them)
  app.post('/api/mcp/prompt', async (req, res) => {
    try {
      const {
        prompt,
        language = 'tr',
        provider = 'gemini',
        ollamaModel,
        ollamaBaseUrl,
        source = 'mcp-prompt',
        autoQueue = true,
      } = (req.body ?? {}) as {
        prompt?: string;
        language?: 'tr' | 'en';
        provider?: AiProviderId;
        ollamaModel?: string;
        ollamaBaseUrl?: string;
        source?: string;
        autoQueue?: boolean;
      };

      if (!prompt || typeof prompt !== 'string' || !prompt.trim()) {
        res.status(400).json({ error: 'prompt is required.' });
        return;
      }

      const validProviders: AiProviderId[] = ['gemini', 'openai', 'claude', 'ollama'];
      const safeProvider: AiProviderId = validProviders.includes(provider) ? provider : 'gemini';

      const planned = await planMagicEditActions({
        prompt: prompt.trim().slice(0, 2000),
        language: language === 'en' ? 'en' : 'tr',
        provider: safeProvider,
        ollamaModel,
        ollamaBaseUrl,
        timelineSummary: latestTimelineSnapshot,
      });

      const queued: McpQueuedAction[] = [];
      if (autoQueue) {
        for (const act of planned.actions.slice(0, 40)) {
          const item = enqueueValidatedMcpAction(act, source);
          if (item) queued.push(item);
        }
      }

      res.json({
        ok: true,
        engine: planned.engine,
        modelUsed: planned.modelUsed,
        summary: planned.summary,
        actions: planned.actions,
        queuedCount: queued.length,
        commandIds: queued.map((q) => q.id),
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'MCP prompt execution failed';
      console.error('[/api/mcp/prompt] Error:', message);
      res.status(500).json({ error: message });
    }
  });

  // Standard JSON-RPC 2.0 MCP Server Endpoint (initialize, tools/list, tools/call, resources/list, resources/read)
  app.post('/api/mcp', async (req, res) => {
    const rpc = (req.body ?? {}) as {
      jsonrpc?: string;
      id?: string | number | null;
      method?: string;
      params?: Record<string, unknown>;
    };
    const rpcId = rpc.id ?? null;
    const method = typeof rpc.method === 'string' ? rpc.method : '';

    const okRpc = (result: unknown) => {
      res.json({ jsonrpc: '2.0', id: rpcId, result });
    };
    const errRpc = (code: number, message: string) => {
      res.json({ jsonrpc: '2.0', id: rpcId, error: { code, message } });
    };

    try {
      if (method === 'initialize') {
        okRpc({
          protocolVersion: '2024-11-05',
          capabilities: { tools: {}, resources: {} },
          serverInfo: { name: 'clipcut-ai-mcp', version: '2.0.0' },
        });
        return;
      }

      if (method === 'tools/list') {
        okRpc({ tools: MCP_TOOL_DEFINITIONS });
        return;
      }

      if (method === 'resources/list') {
        okRpc({
          resources: [
            {
              uri: 'clipcut://timeline/snapshot',
              name: 'Live Timeline Snapshot',
              mimeType: 'application/json',
            },
            {
              uri: 'clipcut://themes/catalog',
              name: 'Ready-to-Use Video Themes Catalog',
              mimeType: 'application/json',
            },
            {
              uri: 'clipcut://commands/history',
              name: 'Recent MCP Command Execution History',
              mimeType: 'application/json',
            },
          ],
        });
        return;
      }

      if (method === 'resources/read') {
        const uri = String(rpc.params?.uri ?? '');
        const payload =
          uri === 'clipcut://themes/catalog'
            ? MCP_THEME_CATALOG
            : uri === 'clipcut://commands/history'
              ? mcpCommandHistory.slice(0, 30)
              : latestTimelineSnapshot;
        okRpc({
          contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(payload, null, 2) }],
        });
        return;
      }

      if (method === 'tools/call') {
        const toolName = String(rpc.params?.name ?? '');
        const args = ((rpc.params?.arguments ?? {}) as Record<string, unknown>) || {};
        const wrapToolResult = (data: unknown, isError = false) =>
          okRpc({
            isError,
            content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
          });

        if (toolName === 'get_timeline_state') {
          wrapToolResult({
            snapshot: latestTimelineSnapshot,
            queuedCount: mcpActionQueue.length,
            recentCommands: mcpCommandHistory.slice(0, 10),
          });
          return;
        }

        if (toolName === 'execute_prompt') {
          const prompt = String(args.prompt ?? '').trim();
          if (!prompt) {
            wrapToolResult({ error: 'prompt is required' }, true);
            return;
          }
          const validProviders: AiProviderId[] = ['gemini', 'openai', 'claude', 'ollama'];
          const safeProvider: AiProviderId = validProviders.includes(args.provider as AiProviderId)
            ? (args.provider as AiProviderId)
            : 'gemini';
          const planned = await planMagicEditActions({
            prompt: prompt.slice(0, 2000),
            language: args.language === 'en' ? 'en' : 'tr',
            provider: safeProvider,
            timelineSummary: latestTimelineSnapshot,
          });
          const queued: McpQueuedAction[] = [];
          for (const act of planned.actions.slice(0, 40)) {
            const item = enqueueValidatedMcpAction(act, 'mcp-rpc-prompt');
            if (item) queued.push(item);
          }
          wrapToolResult({
            ok: true,
            summary: planned.summary,
            queuedCount: queued.length,
            actions: planned.actions,
            commandIds: queued.map((q) => q.id),
          });
          return;
        }

        const queueMany = (list: Array<Record<string, unknown>>, label: string) => {
          const queued: McpQueuedAction[] = [];
          for (const act of list.slice(0, 40)) {
            const item = enqueueValidatedMcpAction(act, `mcp-tool:${label}`);
            if (item) queued.push(item);
          }
          wrapToolResult({
            ok: queued.length > 0,
            queuedCount: queued.length,
            commandIds: queued.map((q) => q.id),
            actions: queued.map((q) => q.action),
          });
        };

        if (toolName === 'assemble_theme_edit') {
          const tpl = String(args.templateId ?? 'video_summary');
          const safeTpl = ALLOWED_THEME_TEMPLATE_IDS.has(tpl) ? tpl : 'video_summary';
          queueMany(
            [
              {
                type: safeTpl === 'match_highlights' ? 'assemble_match_highlights' : 'assemble_auto_edit',
                templateId: safeTpl,
                targetDurationSec:
                  typeof args.targetDurationSec === 'number' && Number.isFinite(args.targetDurationSec)
                    ? Math.max(10, Math.min(600, args.targetDurationSec))
                    : undefined,
                pacing: ['fast', 'balanced', 'cinematic'].includes(String(args.pacing))
                  ? args.pacing
                  : 'balanced',
                includeTitleCards: args.includeTitleCards !== false,
                includeReplays: args.includeReplays !== false,
                prompt: typeof args.prompt === 'string' ? args.prompt.slice(0, 400) : '',
                homeTeam: typeof args.homeTeam === 'string' ? args.homeTeam.slice(0, 24) : undefined,
                awayTeam: typeof args.awayTeam === 'string' ? args.awayTeam.slice(0, 24) : undefined,
              },
            ],
            toolName
          );
          return;
        }

        if (toolName === 'apply_edit_actions') {
          const list = Array.isArray(args.actions) ? (args.actions as Array<Record<string, unknown>>) : [];
          queueMany(list, toolName);
          return;
        }

        if (toolName === 'split_clip') {
          queueMany([{ type: 'split_clip', clipId: args.clipId, timeSec: Number(args.timeSec ?? 0) }], toolName);
          return;
        }

        if (toolName === 'trim_clip') {
          queueMany(
            [
              {
                type: 'trim_clip',
                clipId: args.clipId,
                trimStartSec: args.trimStartSec,
                trimEndSec: args.trimEndSec,
              },
            ],
            toolName
          );
          return;
        }

        if (toolName === 'move_clip') {
          queueMany(
            [
              {
                type: 'move_clip',
                clipId: args.clipId,
                startTime: Math.max(0, Number(args.startTime ?? 0)),
                trackId: typeof args.trackId === 'string' ? args.trackId : undefined,
              },
            ],
            toolName
          );
          return;
        }

        if (toolName === 'delete_clip') {
          queueMany(
            [{ type: args.ripple === false ? 'delete_clip' : 'ripple_delete', clipId: args.clipId }],
            toolName
          );
          return;
        }

        if (toolName === 'add_transition') {
          queueMany(
            [
              {
                type: 'add_transition',
                clipId: args.clipId,
                transitionIn: args.transitionIn,
                transitionOut: args.transitionOut,
                transitionDurationSec: args.transitionDurationSec,
              },
            ],
            toolName
          );
          return;
        }

        if (toolName === 'set_video_effect') {
          const eff = String(args.effectId ?? 'none');
          queueMany(
            [
              eff === 'none'
                ? { type: 'clear_effect', clipId: args.clipId }
                : {
                    type: 'set_video_effect',
                    clipId: args.clipId,
                    effectId: eff,
                    effectIntensity:
                      typeof args.effectIntensity === 'number'
                        ? Math.max(0.1, Math.min(1, args.effectIntensity))
                        : 0.75,
                  },
            ],
            toolName
          );
          return;
        }

        if (toolName === 'set_color_grade') {
          const acts: Array<Record<string, unknown>> = [];
          if (typeof args.lut === 'string') {
            acts.push({ type: 'set_lut', clipId: args.clipId, lut: args.lut });
          }
          if (
            args.exposure !== undefined ||
            args.contrast !== undefined ||
            args.saturation !== undefined ||
            args.temperature !== undefined ||
            args.tint !== undefined ||
            args.vignette !== undefined
          ) {
            acts.push({
              type: 'set_color',
              clipId: args.clipId,
              exposure: args.exposure,
              contrast: args.contrast,
              saturation: args.saturation,
              temperature: args.temperature,
              tint: args.tint,
              vignette: args.vignette,
            });
          }
          queueMany(acts, toolName);
          return;
        }

        if (toolName === 'set_speed') {
          queueMany(
            [
              {
                type: 'set_speed',
                clipId: args.clipId,
                speed: Math.max(0.25, Math.min(4, Number(args.speed ?? 1))),
                speedRamp: args.speedRamp,
              },
            ],
            toolName
          );
          return;
        }

        if (toolName === 'add_text_or_marker') {
          const isText = args.kind === 'text';
          queueMany(
            [
              isText
                ? { type: 'add_text_layer', textContent: String(args.text ?? '').slice(0, 140), timeSec: args.timeSec }
                : { type: 'add_marker', label: String(args.text ?? '').slice(0, 64), timeSec: args.timeSec },
            ],
            toolName
          );
          return;
        }

        if (toolName === 'set_aspect_and_framing') {
          const acts: Array<Record<string, unknown>> = [];
          if (typeof args.aspectRatio === 'string') {
            acts.push({ type: 'set_aspect_ratio', aspectRatio: args.aspectRatio });
          }
          if (typeof args.fitMode === 'string') {
            acts.push({ type: 'set_crop_fit', fitMode: args.fitMode });
          }
          queueMany(acts, toolName);
          return;
        }

        if (toolName === 'transcribe_media') {
          queueMany(
            [
              {
                type: 'transcribe_media',
                transcriptionLang: typeof args.transcriptionLang === 'string' ? args.transcriptionLang : 'auto',
                showCaptions: args.showCaptions !== false,
              },
            ],
            toolName
          );
          return;
        }

        if (toolName === 'translate_captions') {
          queueMany(
            [
              {
                type: 'translate_captions',
                targetLang: typeof args.targetLang === 'string' ? args.targetLang : 'tr',
                displayMode: typeof args.displayMode === 'string' ? args.displayMode : 'dual',
              },
            ],
            toolName
          );
          return;
        }

        if (toolName === 'toggle_captions') {
          queueMany(
            [
              {
                type: 'toggle_captions',
                showCaptions: typeof args.showCaptions === 'boolean' ? args.showCaptions : undefined,
                displayMode: typeof args.displayMode === 'string' ? args.displayMode : undefined,
                showSpeakerNames: typeof args.showSpeakerNames === 'boolean' ? args.showSpeakerNames : undefined,
              },
            ],
            toolName
          );
          return;
        }

        if (toolName === 'detect_speakers') {
          queueMany([{ type: 'detect_speakers' }], toolName);
          return;
        }

        if (toolName === 'scan_viral_clips') {
          queueMany([{ type: 'scan_viral_clips' }], toolName);
          return;
        }

        if (toolName === 'navigate_timeline') {
          const acts: Array<Record<string, unknown>> = [];
          if (typeof args.seekSec === 'number') acts.push({ type: 'seek', timeSec: Math.max(0, args.seekSec) });
          if (typeof args.zoomMode === 'string' || typeof args.pxPerSec === 'number') {
            acts.push({ type: 'zoom_timeline', zoomMode: args.zoomMode || 'fit', pxPerSec: args.pxPerSec });
          }
          if (typeof args.inPoint === 'number' || typeof args.outPoint === 'number') {
            acts.push({ type: 'set_in_out', inPoint: args.inPoint, outPoint: args.outPoint });
          }
          if (args.closeGaps) acts.push({ type: 'close_gaps' });
          if (args.historyStep === 'undo') acts.push({ type: 'undo' });
          if (args.historyStep === 'redo') acts.push({ type: 'redo' });
          queueMany(acts, toolName);
          return;
        }

        errRpc(-32601, `Unknown MCP tool: ${toolName}`);
        return;
      }

      errRpc(-32601, `Unsupported MCP method: ${method}`);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'MCP execution error';
      console.error('[/api/mcp] Error:', msg);
      errRpc(-32603, msg);
    }
  });

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    // SPA fallback. Express 4 (path-to-regexp 0.1) does not understand the
    // Express 5 '/{*splat}' syntax, so match with a regex and leave /api alone.
    app.get(/^(?!\/api(?:\/|$)).*/, (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, HOST, () => {
    const shownHost = HOST_IS_LOOPBACK ? 'localhost' : HOST;
    console.log(`ClipCut studio server listening on http://${shownHost}:${PORT}`);
    if (!authConfig.enabled) {
      console.warn('[auth] Login is turned off (AUTH_DISABLED=true); only use this on your own computer.');
    } else {
      console.log(`[auth] User database: ${authConfig.dbPath}`);
      if (auth.registrationState().firstUser) {
        console.warn(
          '[auth] No account exists yet. The first person to sign up becomes admin.' +
            (authConfig.setupToken
              ? ' Signing up needs AUTH_SETUP_TOKEN.'
              : HOST_IS_LOOPBACK
                ? ''
                : ' Set AUTH_SETUP_TOKEN so only you can create that first account.')
        );
      }
    }
    if (!HOST_IS_LOOPBACK) {
      console.warn(
        `[security] Server is reachable from the network (HOST=${HOST}). Serve it over HTTPS (reverse proxy with TLS)` +
          ' so login cookies are not sent in clear text.' +
          (process.env.MCP_AUTH_TOKEN?.trim()
            ? ''
            : ' MCP command endpoints stay disabled until MCP_AUTH_TOKEN is set.')
      );
    }
  });
}

// Set by the desktop app: its sidecar pipe closes when the app exits.
if (process.env.EXIT_ON_STDIN_CLOSE === '1') {
  process.stdin.on('end', () => process.exit(0));
  process.stdin.on('error', () => process.exit(0));
  process.stdin.resume();
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
