import { OllamaModelInfo } from '../types/studio';

export const RECOMMENDED_OLLAMA_MODELS: OllamaModelInfo[] = [
  { name: 'llama3.2-vision', sizeLabel: '7.9 GB', supportsVision: true, installed: false, family: 'llama' },
  { name: 'qwen2.5vl:7b', sizeLabel: '6.0 GB', supportsVision: true, installed: false, family: 'qwen2.5vl' },
  { name: 'gemma3:12b', sizeLabel: '8.1 GB', supportsVision: true, installed: false, family: 'gemma3' },
  { name: 'llava:13b', sizeLabel: '8.0 GB', supportsVision: true, installed: false, family: 'llava' },
  { name: 'mistral-small3.1', sizeLabel: '15 GB', supportsVision: true, installed: false, family: 'mistral' },
  { name: 'llama3.1:8b', sizeLabel: '4.9 GB', supportsVision: false, installed: false, family: 'llama' },
  { name: 'qwen2.5:14b', sizeLabel: '9.0 GB', supportsVision: false, installed: false, family: 'qwen2.5' },
];

export function normalizeOllamaBaseUrl(raw?: string): string {
  const cleaned = (raw || 'http://127.0.0.1:11434').trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(cleaned)) {
    return `http://${cleaned}`;
  }
  return cleaned;
}

export function isLocalOllamaUrl(url: string): boolean {
  try {
    const parsed = new URL(normalizeOllamaBaseUrl(url));
    return (
      parsed.hostname === 'localhost' ||
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname === '0.0.0.0' ||
      parsed.hostname === '[::1]' ||
      parsed.hostname === '::1'
    );
  } catch {
    return true;
  }
}

export function isVisionOllamaModel(name: string, family = ''): boolean {
  return /(vision|vl|llava|gemma3|bakllava|minicpm-v|moondream|pixtral|mistral-small3|granite3\.2-vision)/i.test(
    `${name} ${family}`
  );
}

function formatBytes(bytes?: number): string {
  if (!bytes || !Number.isFinite(bytes)) return '';
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1) return `${gb.toFixed(1)} GB`;
  return `${Math.max(1, Math.round(bytes / (1024 * 1024)))} MB`;
}

export function extractJsonObjectClient(rawText: string): Record<string, unknown> {
  const trimmed = rawText.trim();
  try {
    return JSON.parse(trimmed) as Record<string, unknown>;
  } catch {
    const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced && fenced[1]) {
      return JSON.parse(fenced[1].trim()) as Record<string, unknown>;
    }
    const firstBrace = trimmed.indexOf('{');
    const lastBrace = trimmed.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      return JSON.parse(trimmed.slice(firstBrace, lastBrace + 1)) as Record<string, unknown>;
    }
    throw new Error('Ollama yanıtı geçerli JSON içermiyor.');
  }
}

export interface OllamaDiscoveryResult {
  reachable: boolean;
  via: 'browser' | 'server' | 'offline';
  baseUrl: string;
  installedCount: number;
  models: OllamaModelInfo[];
}

function mergeWithRecommended(installed: OllamaModelInfo[]): OllamaModelInfo[] {
  const seen = new Set(installed.map((m) => m.name.toLowerCase()));
  return [
    ...installed,
    ...RECOMMENDED_OLLAMA_MODELS.filter((p) => !seen.has(p.name.toLowerCase())),
  ];
}

// Dual-path discovery:
// 1. If user points to localhost/127.0.0.1, probe user's local PC Ollama directly from the browser
//    (works on Chrome/Edge/Tauri even when web app is served from HTTPS Cloud Run, as long as OLLAMA_ORIGINS=*).
// 2. Also probe server-side /api/ollama/models (works when running locally or using a public tunnel URL).
export async function discoverOllamaModels(rawBaseUrl?: string): Promise<OllamaDiscoveryResult> {
  const baseUrl = normalizeOllamaBaseUrl(rawBaseUrl);

  const parseTagsPayload = (data: {
    models?: Array<{
      name?: string;
      size?: number;
      details?: { parameter_size?: string; family?: string };
    }>;
  }): OllamaModelInfo[] =>
    (Array.isArray(data.models) ? data.models : [])
      .filter((m) => typeof m.name === 'string' && m.name.trim().length > 0)
      .map((m) => {
        const name = m.name!.trim();
        const family = m.details?.family || '';
        return {
          name,
          sizeLabel: m.details?.parameter_size || formatBytes(m.size) || 'Local',
          supportsVision: isVisionOllamaModel(name, family),
          installed: true,
          family,
        };
      });

  // Path A: Browser-direct probe (reaches user's local PC Ollama at localhost/127.0.0.1:11434)
  if (isLocalOllamaUrl(baseUrl)) {
    const candidates = [baseUrl];
    if (baseUrl.includes('127.0.0.1')) {
      candidates.push(baseUrl.replace('127.0.0.1', 'localhost'));
    } else if (baseUrl.includes('localhost')) {
      candidates.push(baseUrl.replace('localhost', '127.0.0.1'));
    }

    for (const candidateUrl of candidates) {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 2000);
      try {
        const resp = await fetch(`${candidateUrl}/api/tags`, { signal: controller.signal });
        window.clearTimeout(timer);
        if (resp.ok) {
          const data = await resp.json();
          const installed = parseTagsPayload(data);
          return {
            reachable: true,
            via: 'browser',
            baseUrl: candidateUrl,
            installedCount: installed.length,
            models: mergeWithRecommended(installed),
          };
        }
      } catch {
        window.clearTimeout(timer);
      }
    }
  }

  // Path B: Server proxy probe (reaches local dev server Ollama or remote tunnel URL without browser CORS issues)
  try {
    const resp = await fetch(`/api/ollama/models?baseUrl=${encodeURIComponent(baseUrl)}`);
    if (resp.ok) {
      const data = (await resp.json()) as {
        reachable?: boolean;
        installedCount?: number;
        models?: OllamaModelInfo[];
      };
      if (data.reachable) {
        return {
          reachable: true,
          via: 'server',
          baseUrl,
          installedCount: data.installedCount || 0,
          models: Array.isArray(data.models) && data.models.length > 0 ? data.models : RECOMMENDED_OLLAMA_MODELS,
        };
      }
    }
  } catch {
    // Offline
  }

  return {
    reachable: false,
    via: 'offline',
    baseUrl,
    installedCount: 0,
    models: RECOMMENDED_OLLAMA_MODELS,
  };
}

export interface DirectOllamaJsonRequest {
  baseUrl: string;
  model: string;
  systemPrompt: string;
  userPrompt: string;
  imagesBase64?: string[];
}

export async function callOllamaDirectJson(
  req: DirectOllamaJsonRequest
): Promise<{ modelUsed: string; json: Record<string, unknown> }> {
  const baseUrl = normalizeOllamaBaseUrl(req.baseUrl);
  const model = (req.model || 'llama3.2-vision').trim();
  const canUseVision = isVisionOllamaModel(model);
  const cleanImages = canUseVision
    ? (req.imagesBase64 || [])
        .map((img) => img.replace(/^data:image\/\w+;base64,/, ''))
        .filter((s) => s.length > 20)
        .slice(0, 6)
    : [];

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 90000);

  try {
    const userMsg: Record<string, unknown> = {
      role: 'user',
      content: req.userPrompt,
    };
    if (cleanImages.length > 0) {
      userMsg.images = cleanImages;
    }

    const resp = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        model,
        stream: false,
        format: 'json',
        messages: [
          { role: 'system', content: req.systemPrompt },
          userMsg,
        ],
      }),
    });
    window.clearTimeout(timer);

    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      if (resp.status === 404 || /not found/i.test(errText)) {
        throw new Error(`Ollama'da "${model}" modeli yüklü değil. Terminalde "ollama pull ${model}" çalıştırın veya listeden yüklü bir model seçin.`);
      }
      throw new Error(`Ollama HTTP ${resp.status}: ${errText.slice(0, 140) || 'İstek reddedildi'}`);
    }

    const data = (await resp.json()) as { message?: { content?: string } };
    const json = extractJsonObjectClient(data.message?.content ?? '{}');
    return { modelUsed: model, json };
  } catch (err) {
    window.clearTimeout(timer);
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error(`Ollama (${model}) 90 saniye içinde yanıt vermedi.`);
    }
    throw err;
  }
}
