import { OllamaModelInfo } from '../types/studio';
import { invokeTauriCommand, listenTauriEvent } from './storageBridge';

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
  const withScheme = /^https?:\/\//i.test(cleaned) ? cleaned : `http://${cleaned}`;
  try {
    const parsed = new URL(withScheme);
    if (parsed.protocol === 'http:' && !parsed.port) {
      parsed.port = '11434';
    }
    return parsed.origin + parsed.pathname.replace(/\/+$/, '');
  } catch {
    return withScheme;
  }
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

/** True when the target is an HTTP remote IP/host that an HTTPS browser would block via Mixed Content. */
export function shouldPreferServerProxyForOllama(url: string): boolean {
  if (typeof window === 'undefined') return true;
  const normalized = normalizeOllamaBaseUrl(url);
  if (isLocalOllamaUrl(normalized)) return false;
  try {
    const parsed = new URL(normalized);
    return window.location.protocol === 'https:' && parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export interface OllamaPortProbeResult {
  tcpOpen: boolean;
  ollamaRunning: boolean;
  host: string;
  port: number;
  checkedEndpoint: string;
  latencyMs: number;
  version: string | null;
  installedCount: number;
  models: OllamaModelInfo[];
  error: string | null;
}

/**
 * Probes an Ollama host/IP + port (e.g. "192.168.1.50:11434" or "45.80.12.34")
 * via the backend TCP socket & Ollama API probe, with browser-direct fallback for HTTPS tunnels.
 */
export async function probeOllamaServerPort(rawBaseUrl?: string): Promise<OllamaPortProbeResult> {
  const baseUrl = normalizeOllamaBaseUrl(rawBaseUrl);
  let host = '127.0.0.1';
  let port = 11434;
  try {
    const parsed = new URL(baseUrl);
    host = parsed.hostname;
    port = Number(parsed.port || (parsed.protocol === 'https:' ? 443 : 80));
  } catch {
    // keep defaults
  }

  try {
    const resp = await fetch(`/api/ollama/probe?baseUrl=${encodeURIComponent(baseUrl)}`);
    if (resp.ok) {
      const data = (await resp.json()) as OllamaPortProbeResult;
      if (data.ollamaRunning) {
        return {
          ...data,
          models: mergeWithRecommended(Array.isArray(data.models) ? data.models : []),
        };
      }
      // If server couldn't reach a local PC or external HTTPS tunnel, try browser-direct before returning offline
      if (isLocalOllamaUrl(baseUrl) || baseUrl.startsWith('https://')) {
        const direct = await discoverOllamaModels(baseUrl);
        if (direct.reachable) {
          return {
            tcpOpen: true,
            ollamaRunning: true,
            host,
            port,
            checkedEndpoint: direct.baseUrl,
            latencyMs: data.latencyMs || 0,
            version: null,
            installedCount: direct.installedCount,
            models: direct.models,
            error: null,
          };
        }
      }
      return data;
    }
  } catch {
    // Fall through to browser-direct
  }

  const fallback = await discoverOllamaModels(baseUrl);
  return {
    tcpOpen: fallback.reachable,
    ollamaRunning: fallback.reachable,
    host,
    port,
    checkedEndpoint: fallback.baseUrl,
    latencyMs: 0,
    version: null,
    installedCount: fallback.installedCount,
    models: fallback.models,
    error: fallback.reachable ? null : `${host}:${port} adresine ulaşılamadı.`,
  };
}

export function isVisionOllamaModel(name: string, family = ''): boolean {
  return /(vision|vl\b|vl:|qwen2\.?5?-?vl|qwen3-?vl|llava|gemma-?3|llama-?4|bakllava|minicpm-v|moondream|pixtral|mistral-small3|granite3\.2-vision|internvl|molmo|phi4-?multimodal|kimi-vl|deepseek-vl)/i.test(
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
  let cleaned = (rawText || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/^\uFEFF/, '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .trim();

  if (/^<think>/i.test(cleaned)) {
    const firstJsonChar = cleaned.search(/[{\[]/);
    cleaned = firstJsonChar >= 0 ? cleaned.slice(firstJsonChar).trim() : '';
  }

  const tryParse = (candidate: string): Record<string, unknown> | null => {
    const sanitized = candidate
      .trim()
      .replace(/,\s*([}\]])/g, '$1')
      .replace(/:\s*(?:NaN|Infinity|-Infinity|undefined)\b/g, ': null');
    if (!sanitized) return null;
    try {
      const parsed: unknown = JSON.parse(sanitized);
      if (Array.isArray(parsed)) return { events: parsed };
      if (parsed && typeof parsed === 'object') return parsed as Record<string, unknown>;
      return null;
    } catch {
      return null;
    }
  };

  if (!cleaned) return { events: [] };

  const direct = tryParse(cleaned);
  if (direct) return direct;

  // Try all fenced markdown code blocks
  const fenceRegex = /```[a-zA-Z0-9_-]*\s*([\s\S]*?)```/g;
  let fenceMatch: RegExpExecArray | null;
  while ((fenceMatch = fenceRegex.exec(cleaned)) !== null) {
    if (fenceMatch[1]?.trim()) {
      const parsedFence = tryParse(fenceMatch[1]);
      if (parsedFence) return parsedFence;
    }
  }

  const unfenced = cleaned
    .replace(/```[a-zA-Z0-9_-]*\s*/g, '')
    .replace(/```/g, '')
    .trim();
  const parsedUnfenced = tryParse(unfenced);
  if (parsedUnfenced) return parsedUnfenced;

  const firstBrace = unfenced.indexOf('{');
  const lastBrace = unfenced.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    const sliced = tryParse(unfenced.slice(firstBrace, lastBrace + 1));
    if (sliced) return sliced;
  }

  // Salvage complete objects inside "events" or "readings" arrays if Ollama truncated
  const salvaged: Record<string, unknown> = {};
  for (const key of ['events', 'readings', 'shots', 'actions']) {
    const keyIdx = unfenced.indexOf(`"${key}"`);
    if (keyIdx < 0) continue;
    const bracketIdx = unfenced.indexOf('[', keyIdx);
    if (bracketIdx < 0) continue;
    const items: unknown[] = [];
    let depth = 0;
    let inStr = false;
    let escaped = false;
    let objStart = -1;
    for (let i = bracketIdx + 1; i < unfenced.length; i++) {
      const ch = unfenced[i];
      if (inStr) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') inStr = false;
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
          const parsedObj = tryParse(unfenced.slice(objStart, i + 1));
          if (parsedObj) items.push(parsedObj);
          objStart = -1;
        }
      } else if (ch === ']' && depth === 0) {
        break;
      }
    }
    salvaged[key] = items;
  }
  if (Object.keys(salvaged).length > 0) return salvaged;

  throw new Error('Ollama yanıtı geçerli JSON içermiyor.');
}

export interface OllamaDiscoveryResult {
  reachable: boolean;
  via: 'browser' | 'server' | 'offline';
  baseUrl: string;
  installedCount: number;
  models: OllamaModelInfo[];
}

export type OllamaDiagnosisCode =
  | 'CONNECTED'
  | 'CORS_BLOCKED'
  | 'IFRAME_PNA_BLOCKED'
  | 'TUNNEL_UNREACHABLE'
  | 'OFFLINE';

export interface OllamaDiagnosticStep {
  id: string;
  labelTr: string;
  labelEn: string;
  target: string;
  status: 'pass' | 'fail' | 'warn';
  latencyMs: number;
  detailTr: string;
  detailEn: string;
}

export interface OllamaDiagnosticReport {
  timestamp: string;
  pageOrigin: string;
  isHttps: boolean;
  isInIframe: boolean;
  normalizedUrl: string;
  isLocalUrl: boolean;
  diagnosisCode: OllamaDiagnosisCode;
  summaryTr: string;
  summaryEn: string;
  nextStepTr: string;
  nextStepEn: string;
  steps: OllamaDiagnosticStep[];
}

export type OllamaLiveStatus = 'ready' | 'cors_missing' | 'offline';

export interface OllamaHealthStatus {
  port11434Open: boolean;
  ollamaRunning: boolean;
  originsWildcardActive: boolean;
  corsHeader?: string | null;
  envOllamaOrigins?: string | null;
  httpStatus?: number | null;
  installedModelsCount: number;
  latencyMs: number;
  checkedEndpoint: string;
  source: 'tauri' | 'browser' | 'server' | 'offline';
  status: OllamaLiveStatus;
  message: string;
  checkedAt?: number;
}

export async function subscribeTauriOllamaHealth(
  onUpdate: (status: OllamaHealthStatus) => void
): Promise<() => void> {
  const cached = await invokeTauriCommand<OllamaHealthStatus>('get_ollama_health_status');
  if (cached) {
    onUpdate({ ...cached, checkedAt: Date.now() });
  }
  const unlisten = await listenTauriEvent<OllamaHealthStatus>('ollama-health-update', (payload) => {
    onUpdate({ ...payload, checkedAt: Date.now() });
  });
  return () => {
    if (unlisten) unlisten();
  };
}

/**
 * Live Ollama port 11434 & OLLAMA_ORIGINS="*" verifier.
 * 1) In Tauri desktop: invokes Rust background tester `check_ollama_connection` (raw TCP + CORS header probe).
 * 2) In browser: performs direct CORS + differential no-cors probe to detect port 11434 vs missing OLLAMA_ORIGINS="*".
 * 3) Falls back to Express `/api/ollama/health` endpoint when browser probe cannot reach server-local Ollama.
 */
export async function checkOllamaHealth(rawBaseUrl?: string): Promise<OllamaHealthStatus> {
  const baseUrl = normalizeOllamaBaseUrl(rawBaseUrl);
  const local = isLocalOllamaUrl(baseUrl);
  const isNgrok = /ngrok/i.test(baseUrl);

  // 1. Native Tauri background backend probe (preferred when running in Tauri desktop)
  const tauriRes = await invokeTauriCommand<OllamaHealthStatus>('check_ollama_connection', {
    baseUrl,
  });
  if (tauriRes) {
    return { ...tauriRes, checkedAt: Date.now() };
  }

  // 1.5 Remote HTTP server IP from an HTTPS browser -> probe via backend server proxy first
  if (shouldPreferServerProxyForOllama(baseUrl)) {
    try {
      const resp = await fetch(`/api/ollama/health?baseUrl=${encodeURIComponent(baseUrl)}`);
      if (resp.ok) {
        const data = (await resp.json()) as OllamaHealthStatus;
        if (data && typeof data.status === 'string') {
          return { ...data, checkedAt: Date.now() };
        }
      }
    } catch {
      // fall through
    }
  }

  // 2. Browser-direct CORS + no-cors differential probe
  const candidates = local ? buildLocalCandidates(baseUrl) : [baseUrl];
  let browserCorsBlocked = false;
  let browserStatus: number | null = null;
  let browserLatency = 0;
  let matchedEndpoint = baseUrl;

  for (const candidate of candidates) {
    const t0 = performance.now();
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => ctrl.abort(), local ? 1800 : 4500);
    try {
      const resp = await fetch(`${candidate}/api/tags`, {
        mode: 'cors',
        ...(isNgrok ? { headers: { 'ngrok-skip-browser-warning': 'true' } } : {}),
        signal: ctrl.signal,
      });
      window.clearTimeout(timer);
      const latencyMs = Math.round(performance.now() - t0);
      if (resp.ok) {
        const data = (await resp.json().catch(() => ({}))) as { models?: unknown[] };
        const count = Array.isArray(data.models) ? data.models.length : 0;
        const allowOrigin = resp.headers.get('access-control-allow-origin');
        return {
          port11434Open: true,
          ollamaRunning: true,
          originsWildcardActive: true,
          corsHeader: allowOrigin || '*',
          envOllamaOrigins: null,
          httpStatus: resp.status,
          installedModelsCount: count,
          latencyMs,
          checkedEndpoint: candidate,
          source: 'browser',
          status: 'ready',
          message: `Ollama 11434 portunda aktif · OLLAMA_ORIGINS="*" doğrulandı · ${count} model yüklü.`,
          checkedAt: Date.now(),
        };
      }
      if (resp.status === 403) {
        browserCorsBlocked = true;
        browserStatus = 403;
        browserLatency = latencyMs;
        matchedEndpoint = candidate;
        break;
      }
    } catch {
      window.clearTimeout(timer);
    }
  }

  if (browserCorsBlocked) {
    return {
      port11434Open: true,
      ollamaRunning: true,
      originsWildcardActive: false,
      corsHeader: null,
      envOllamaOrigins: null,
      httpStatus: browserStatus,
      installedModelsCount: 0,
      latencyMs: browserLatency,
      checkedEndpoint: matchedEndpoint,
      source: 'browser',
      status: 'cors_missing',
      message: 'Ollama 11434 portunda çalışıyor ancak OLLAMA_ORIGINS="*" aktif değil (HTTP 403).',
      checkedAt: Date.now(),
    };
  }

  // Differential no-cors reachability check to distinguish "running without OLLAMA_ORIGINS" vs "offline"
  {
    const probeTarget = candidates[0];
    const t0 = performance.now();
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => ctrl.abort(), local ? 1500 : 3500);
    try {
      await fetch(`${probeTarget}/api/tags`, {
        mode: 'no-cors',
        signal: ctrl.signal,
      });
      window.clearTimeout(timer);
      return {
        port11434Open: true,
        ollamaRunning: true,
        originsWildcardActive: false,
        corsHeader: null,
        envOllamaOrigins: null,
        httpStatus: null,
        installedModelsCount: 0,
        latencyMs: Math.round(performance.now() - t0),
        checkedEndpoint: probeTarget,
        source: 'browser',
        status: 'cors_missing',
        message: 'Port 11434 açık ancak OLLAMA_ORIGINS="*" başlığı eksik — Ollama’yı yeniden başlatın.',
        checkedAt: Date.now(),
      };
    } catch {
      window.clearTimeout(timer);
    }
  }

  // 3. Server-side /api/ollama/health mirror check
  try {
    const resp = await fetch(`/api/ollama/health?baseUrl=${encodeURIComponent(baseUrl)}`);
    if (resp.ok) {
      const data = (await resp.json()) as OllamaHealthStatus;
      if (data && typeof data.status === 'string') {
        return { ...data, checkedAt: Date.now() };
      }
    }
  } catch {
    // Offline
  }

  return {
    port11434Open: false,
    ollamaRunning: false,
    originsWildcardActive: false,
    corsHeader: null,
    envOllamaOrigins: null,
    httpStatus: null,
    installedModelsCount: 0,
    latencyMs: 0,
    checkedEndpoint: baseUrl,
    source: 'offline',
    status: 'offline',
    message: 'Ollama 11434 portunda erişilemiyor.',
    checkedAt: Date.now(),
  };
}

function mergeWithRecommended(installed: OllamaModelInfo[]): OllamaModelInfo[] {
  const seen = new Set(installed.map((m) => m.name.toLowerCase()));
  return [
    ...installed,
    ...RECOMMENDED_OLLAMA_MODELS.filter((p) => !seen.has(p.name.toLowerCase())),
  ];
}

function buildLocalCandidates(baseUrl: string): string[] {
  const list: string[] = [];
  if (baseUrl.includes('127.0.0.1')) {
    // Prefer localhost first because Chrome/Edge treats localhost as a potentially trustworthy origin
    list.push(baseUrl.replace('127.0.0.1', 'localhost'));
    list.push(baseUrl);
  } else if (baseUrl.includes('localhost')) {
    list.push(baseUrl);
    list.push(baseUrl.replace('localhost', '127.0.0.1'));
  } else {
    list.push(baseUrl);
  }
  return list;
}

// Dual-path discovery:
// 1. Always try Browser-direct probe FIRST — works for BOTH localhost/127.0.0.1 AND remote HTTPS tunnels
//    (e.g. https://*.trycloudflare.com, https://*.ngrok-free.app) directly from the user's browser,
//    bypassing cloud container egress proxy blocks!
// 2. Fall back to server-side /api/ollama/models if browser-direct fails.
export async function discoverOllamaModels(rawBaseUrl?: string): Promise<OllamaDiscoveryResult> {
  const baseUrl = normalizeOllamaBaseUrl(rawBaseUrl);
  const local = isLocalOllamaUrl(baseUrl);
  const isNgrok = /ngrok/i.test(baseUrl);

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

  // Path 0: When targeting a remote HTTP server IP from an HTTPS page, query the backend proxy first
  if (shouldPreferServerProxyForOllama(baseUrl)) {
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
            models:
              Array.isArray(data.models) && data.models.length > 0
                ? data.models
                : RECOMMENDED_OLLAMA_MODELS,
          };
        }
      }
    } catch {
      // Fall through to browser-direct
    }
  }

  // Path A: Browser-direct probe (reaches user's local PC Ollama OR their HTTPS tunnel directly)
  const candidates = local ? buildLocalCandidates(baseUrl) : [baseUrl];
  for (const candidateUrl of candidates) {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), local ? 2200 : 6000);
    try {
      const resp = await fetch(`${candidateUrl}/api/tags`, {
        mode: 'cors',
        ...(isNgrok ? { headers: { 'ngrok-skip-browser-warning': 'true' } } : {}),
        signal: controller.signal,
      });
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

  // Path B: Server proxy probe (fallback when browser CORS is blocked or running locally)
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
          models:
            Array.isArray(data.models) && data.models.length > 0
              ? data.models
              : RECOMMENDED_OLLAMA_MODELS,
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

// Live step-by-step diagnostic probe that differentiates:
// - Ollama reachable directly via browser (local PC OR HTTPS tunnel) & CORS valid
// - Ollama / tunnel reachable, but OLLAMA_ORIGINS="*" missing or Host header rejected (403)
// - Blocked by Chrome/Edge Private Network Access / Mixed Content inside HTTPS iframe
// - Cloud container egress proxy blocking external tunnel URL (harmless if browser-direct passes!)
export async function diagnoseOllamaConnection(
  rawBaseUrl?: string
): Promise<OllamaDiagnosticReport> {
  const normalizedUrl = normalizeOllamaBaseUrl(rawBaseUrl);
  const local = isLocalOllamaUrl(normalizedUrl);
  const isNgrok = /ngrok/i.test(normalizedUrl);
  const pageOrigin = typeof window !== 'undefined' ? window.location.origin : '';
  const isHttps = typeof window !== 'undefined' && window.location.protocol === 'https:';
  let isInIframe = false;
  try {
    isInIframe = typeof window !== 'undefined' && window.self !== window.top;
  } catch {
    isInIframe = true;
  }

  const steps: OllamaDiagnosticStep[] = [];
  let browserCorsPassed = false;
  let browserNoCorsPassed = false;
  let browserGot403 = false;
  let serverProxyPassed = false;

  // Step 1: Browser-direct CORS fetch (runs for BOTH localhost AND remote HTTPS tunnels!)
  const candidates = local ? buildLocalCandidates(normalizedUrl) : [normalizedUrl];
  for (const candidate of candidates) {
    const t0 = performance.now();
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => ctrl.abort(), local ? 2500 : 6500);
    try {
      const resp = await fetch(`${candidate}/api/tags`, {
        mode: 'cors',
        ...(isNgrok ? { headers: { 'ngrok-skip-browser-warning': 'true' } } : {}),
        signal: ctrl.signal,
      });
      window.clearTimeout(timer);
      const latencyMs = Math.round(performance.now() - t0);
      if (resp.ok) {
        const data = (await resp.json().catch(() => ({}))) as { models?: unknown[] };
        const count = Array.isArray(data.models) ? data.models.length : 0;
        browserCorsPassed = true;
        steps.push({
          id: `cors_${candidate}`,
          labelTr: local ? 'Tarayıcı Doğrudan Erişim (CORS)' : 'Tarayıcı → Tünel Erişimi (CORS)',
          labelEn: local ? 'Browser Direct Fetch (CORS)' : 'Browser → Tunnel Fetch (CORS)',
          target: `${candidate}/api/tags`,
          status: 'pass',
          latencyMs,
          detailTr: `HTTP ${resp.status} OK · ${count} model doğrudan tarayıcıdan okundu`,
          detailEn: `HTTP ${resp.status} OK · ${count} model(s) loaded directly from browser`,
        });
        break;
      } else {
        if (resp.status === 403) browserGot403 = true;
        steps.push({
          id: `cors_${candidate}`,
          labelTr: local ? 'Tarayıcı Doğrudan Erişim (CORS)' : 'Tarayıcı → Tünel Erişimi (CORS)',
          labelEn: local ? 'Browser Direct Fetch (CORS)' : 'Browser → Tunnel Fetch (CORS)',
          target: `${candidate}/api/tags`,
          status: 'fail',
          latencyMs,
          detailTr:
            resp.status === 403
              ? 'HTTP 403 — Ollama Host/Origin başlığını reddetti! Tüneli --http-host-header="localhost:11434" ve OLLAMA_ORIGINS="*" ile başlatın.'
              : `HTTP ${resp.status} — Ollama yanıt verdi ancak isteği reddetti (OLLAMA_ORIGINS kontrol edin)`,
          detailEn:
            resp.status === 403
              ? 'HTTP 403 — Ollama rejected Host/Origin header! Run cloudflared with --http-host-header="localhost:11434" and OLLAMA_ORIGINS="*".'
              : `HTTP ${resp.status} — Ollama responded but rejected request (check OLLAMA_ORIGINS)`,
        });
      }
    } catch (err) {
      window.clearTimeout(timer);
      const latencyMs = Math.round(performance.now() - t0);
      const isAbort = err instanceof DOMException && err.name === 'AbortError';
      const rawErr = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
      steps.push({
        id: `cors_${candidate}`,
        labelTr: local ? 'Tarayıcı Doğrudan Erişim (CORS)' : 'Tarayıcı → Tünel Erişimi (CORS)',
        labelEn: local ? 'Browser Direct Fetch (CORS)' : 'Browser → Tunnel Fetch (CORS)',
        target: `${candidate}/api/tags`,
        status: 'fail',
        latencyMs,
        detailTr: isAbort
          ? local
            ? 'Zaman aşımı (2.5sn) — port 11434 yanıt vermedi'
            : 'Zaman aşımı (6.5sn) — tünel adresi yanıt vermedi'
          : local
            ? `${rawErr} (CORS, Mixed Content veya Iframe/PNA engeli)`
            : `${rawErr} (Tünelde OLLAMA_ORIGINS="*" eksik olabilir veya tünel kapalı)`,
        detailEn: isAbort
          ? local
            ? 'Timeout (2.5s) — port 11434 did not respond'
            : 'Timeout (6.5s) — tunnel URL did not respond'
          : local
            ? `${rawErr} (CORS, Mixed Content, or Iframe/PNA block)`
            : `${rawErr} (Missing OLLAMA_ORIGINS="*" or tunnel is closed)`,
      });
    }
  }

  // Step 2: Differential no-cors probe (works for BOTH local PC AND HTTPS tunnels!)
  // Proves whether the tunnel/Ollama is actually online while CORS headers are missing!
  if (!browserCorsPassed && !browserGot403) {
    const probeTarget = candidates[0];
    const t0 = performance.now();
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => ctrl.abort(), local ? 2500 : 6000);
    try {
      await fetch(`${probeTarget}/api/tags`, {
        mode: 'no-cors',
        signal: ctrl.signal,
      });
      window.clearTimeout(timer);
      browserNoCorsPassed = true;
      steps.push({
        id: 'nocors_probe',
        labelTr: local ? 'Port 11434 Erişim Testi (no-cors)' : 'Tünel Erişim Testi (no-cors)',
        labelEn: local ? 'Port 11434 Reachability (no-cors)' : 'Tunnel Reachability (no-cors)',
        target: `${probeTarget}/api/tags`,
        status: 'warn',
        latencyMs: Math.round(performance.now() - t0),
        detailTr: local
          ? 'Port 11434 AÇIK ve yanıt veriyor, fakat CORS (OLLAMA_ORIGINS) başlığı eksik! setx sonrası Ollama yeniden başlatılmamış.'
          : 'Tünel AÇIK ve Ollama yanıt veriyor, fakat CORS (OLLAMA_ORIGINS="*") başlığı eksik! Ollama’yı OLLAMA_ORIGINS="*" ile yeniden başlatın.',
        detailEn: local
          ? 'Port 11434 IS REACHABLE, but CORS header (OLLAMA_ORIGINS) is missing! Restart Ollama completely after setx.'
          : 'Tunnel IS REACHABLE and responding, but CORS header (OLLAMA_ORIGINS="*") is missing! Restart Ollama with OLLAMA_ORIGINS="*".',
      });
    } catch (err) {
      window.clearTimeout(timer);
      const rawErr = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
      steps.push({
        id: 'nocors_probe',
        labelTr: local ? 'Port 11434 Erişim Testi (no-cors)' : 'Tünel Erişim Testi (no-cors)',
        labelEn: local ? 'Port 11434 Reachability (no-cors)' : 'Tunnel Reachability (no-cors)',
        target: `${probeTarget}/api/tags`,
        status: 'fail',
        latencyMs: Math.round(performance.now() - t0),
        detailTr: local
          ? isInIframe
            ? `Engellendi (${rawErr}) — Chrome/Edge, HTTPS iframe içinden yerel localhost/127.0.0.1 isteklerini engelliyor veya Ollama kapalı.`
            : `Ulaşılamadı (${rawErr}) — Ollama kapalı veya tarayıcı HTTPS → HTTP isteğini engelliyor.`
          : `Tünele tarayıcıdan ulaşılamadı (${rawErr}) — cloudflared penceresi kapanmış veya yeni URL üretmiş olabilir.`,
        detailEn: local
          ? isInIframe
            ? `Blocked (${rawErr}) — Chrome/Edge blocks localhost/127.0.0.1 requests from inside an HTTPS iframe, or Ollama is stopped.`
            : `Unreachable (${rawErr}) — Ollama is stopped or browser blocked HTTPS → HTTP request.`
          : `Browser could not reach tunnel (${rawErr}) — cloudflared may have exited or rotated its URL.`,
      });
    }
  }

  // Step 3: Server proxy probe (informational when browser-direct already succeeded!)
  {
    const t0 = performance.now();
    try {
      const resp = await fetch(`/api/ollama/models?baseUrl=${encodeURIComponent(normalizedUrl)}`);
      const latencyMs = Math.round(performance.now() - t0);
      const data = (await resp.json().catch(() => ({}))) as {
        reachable?: boolean;
        installedCount?: number;
        error?: string;
      };
      if (resp.ok && data.reachable) {
        serverProxyPassed = true;
        steps.push({
          id: 'server_proxy',
          labelTr: 'Sunucu Proxy Erişimi',
          labelEn: 'Server Proxy Check',
          target: `/api/ollama/models?baseUrl=${normalizedUrl}`,
          status: 'pass',
          latencyMs,
          detailTr: `Sunucudan bağlandı · ${data.installedCount ?? 0} model bulundu`,
          detailEn: `Connected via server · ${data.installedCount ?? 0} model(s) found`,
        });
      } else {
        const isEgressBlocked = /502|proxy|tunneling/i.test(data.error || '');
        steps.push({
          id: 'server_proxy',
          labelTr: 'Sunucu Proxy Erişimi',
          labelEn: 'Server Proxy Check',
          target: `/api/ollama/models?baseUrl=${normalizedUrl}`,
          status: local || browserCorsPassed || isEgressBlocked ? 'warn' : 'fail',
          latencyMs,
          detailTr: browserCorsPassed
            ? 'Bulut sunucu proxy atlandı — tarayıcınız doğrudan bağlı olduğu için tüm AI işlemleri sorunsuz çalışır.'
            : local
              ? `Bulut sunucu yerel PC'deki 127.0.0.1 adresine doğrudan erişemez (${data.error || 'ECONNREFUSED'}) — bu normaldir.`
              : isEgressBlocked
                ? `Bulut sunucu dış tüneli (trycloudflare) güvenlik duvarı nedeniyle engelledi (${data.error}). ClipCut artık tarayıcıdan doğrudan bağlanır — yukarıdaki Tarayıcı → Tünel adımına bakın.`
                : `Sunucu tünel adresine erişemedi: ${data.error || `HTTP ${resp.status}`}`,
          detailEn: browserCorsPassed
            ? 'Server proxy skipped — browser is connected directly, so all AI features work smoothly.'
            : local
              ? `Cloud server cannot directly reach your local PC's 127.0.0.1 (${data.error || 'ECONNREFUSED'}) — expected.`
              : isEgressBlocked
                ? `Cloud container firewall blocked outbound tunnel (${data.error}). ClipCut connects directly from your browser instead — check the Browser → Tunnel step above.`
                : `Server could not reach tunnel URL: ${data.error || `HTTP ${resp.status}`}`,
        });
      }
    } catch (err) {
      steps.push({
        id: 'server_proxy',
        labelTr: 'Sunucu Proxy Erişimi',
        labelEn: 'Server Proxy Check',
        target: '/api/ollama/models',
        status: browserCorsPassed ? 'warn' : 'fail',
        latencyMs: Math.round(performance.now() - t0),
        detailTr: err instanceof Error ? err.message : String(err),
        detailEn: err instanceof Error ? err.message : String(err),
      });
    }
  }

  let diagnosisCode: OllamaDiagnosisCode = 'OFFLINE';
  let summaryTr = '';
  let summaryEn = '';
  let nextStepTr = '';
  let nextStepEn = '';

  if (browserCorsPassed || serverProxyPassed) {
    diagnosisCode = 'CONNECTED';
    summaryTr = browserCorsPassed
      ? local
        ? 'Ollama yerel PC üzerinden doğrudan bağlı ve CORS doğrulandı.'
        : 'Ollama tarayıcı üzerinden HTTPS tüneli ile doğrudan bağlı!'
      : 'Ollama sunucu/tünel üzerinden başarıyla bağlı.';
    summaryEn = browserCorsPassed
      ? local
        ? 'Ollama is connected directly on your local PC with valid CORS.'
        : 'Ollama is connected directly from your browser via HTTPS tunnel!'
      : 'Ollama is connected via server/tunnel.';
    nextStepTr = 'Yukarıdaki "Bağlan & Modelleri Yükle" ile listeyi yenileyip model seçebilirsiniz.';
    nextStepEn = 'Click "Connect & Load Models" above to refresh and select a model.';
  } else if (browserGot403) {
    diagnosisCode = 'CORS_BLOCKED';
    summaryTr =
      'TEŞHİS: Tünel açık ancak Ollama 403 Forbidden döndürdü (Host/Origin başlığı reddedildi).';
    summaryEn =
      'DIAGNOSIS: Tunnel is live, but Ollama returned 403 Forbidden (Host/Origin rejected).';
    nextStepTr =
      '1) Ollama’yı OLLAMA_ORIGINS="*" ile yeniden başlatın. 2) Tüneli şu komutla açın: cloudflared tunnel --url http://localhost:11434 --http-host-header="localhost:11434"';
    nextStepEn =
      '1) Restart Ollama with OLLAMA_ORIGINS="*". 2) Start tunnel with: cloudflared tunnel --url http://localhost:11434 --http-host-header="localhost:11434"';
  } else if (browserNoCorsPassed) {
    diagnosisCode = 'CORS_BLOCKED';
    summaryTr = local
      ? 'TEŞHİS: Ollama çalışıyor ancak OLLAMA_ORIGINS="*" aktif değil (setx sonrası yeniden başlatılmamış).'
      : 'TEŞHİS: Tünel AÇIK ve Ollama yanıt veriyor, ancak tarayıcı erişimi için OLLAMA_ORIGINS="*" eksik!';
    summaryEn = local
      ? 'DIAGNOSIS: Ollama is running, but OLLAMA_ORIGINS="*" is not active yet (Ollama was not restarted after setx).'
      : 'DIAGNOSIS: Tunnel IS LIVE and Ollama responds, but OLLAMA_ORIGINS="*" is missing for direct browser access!';
    nextStepTr =
      'Windows sağ alt sistem tepsisinden Ollama simgesine sağ tıklayıp "Quit Ollama" deyin, ardından aşağıdaki 2 numaralı PowerShell komutuyla Ollama’yı yeniden başlatıp tekrar test edin.';
    nextStepEn =
      'Right-click the Ollama tray icon and click "Quit Ollama", then run PowerShell command #2 below and re-test.';
  } else if (local && isHttps && isInIframe) {
    diagnosisCode = 'IFRAME_PNA_BLOCKED';
    summaryTr =
      'TEŞHİS: Uygulama HTTPS iframe içinde çalışıyor — Chrome/Edge iframe içinden http://localhost:11434 bağlantısını güvenlik (Private Network Access) nedeniyle engeller.';
    summaryEn =
      'DIAGNOSIS: App is inside an HTTPS iframe — Chrome/Edge blocks http://localhost:11434 from cross-origin iframes (Private Network Access).';
    nextStepTr =
      '1) Ollama’yı OLLAMA_ORIGINS="*" ile başlatın. 2) PC terminalinde "cloudflared tunnel --url http://localhost:11434 --http-host-header=localhost:11434" çalıştırıp oluşan https://...trycloudflare.com adresini yukarı yapıştırın.';
    nextStepEn =
      '1) Restart Ollama with OLLAMA_ORIGINS="*". 2) Run "cloudflared tunnel --url http://localhost:11434 --http-host-header=localhost:11434" on your PC and paste the https://...trycloudflare.com URL above.';
  } else if (!local) {
    diagnosisCode = 'TUNNEL_UNREACHABLE';
    summaryTr = `TEŞHİS: Tarayıcı tünel adresine (${normalizedUrl}) ulaşamadı.`;
    summaryEn = `DIAGNOSIS: Browser could not reach tunnel URL (${normalizedUrl}).`;
    nextStepTr =
      '1) Yeni sekmede bu adresi açıp "Ollama is running" yazısını doğrulayın. 2) cloudflared penceresi kapandıysa yeniden başlatıp yeni oluşan adresi yapıştırın ve Ollama’da OLLAMA_ORIGINS="*" aktif olsun.';
    nextStepEn =
      '1) Open the URL in a new tab to verify "Ollama is running". 2) If cloudflared restarted, paste the newly generated URL and ensure OLLAMA_ORIGINS="*" is set.';
  } else {
    diagnosisCode = 'OFFLINE';
    summaryTr =
      'TEŞHİS: Yerel Ollama (11434) yanıt vermiyor veya tarayıcı HTTPS → HTTP yerel ağ isteğini engelliyor.';
    summaryEn =
      'DIAGNOSIS: Local Ollama (port 11434) is not responding, or browser blocked HTTPS → HTTP local network access.';
    nextStepTr =
      '1) Tarayıcıda http://127.0.0.1:11434 adresini açıp "Ollama is running" yazısını doğrulayın. 2) HTTPS tüneli (cloudflared) ile bağlanın.';
    nextStepEn =
      '1) Open http://127.0.0.1:11434 in a tab to confirm "Ollama is running". 2) Use a cloudflared HTTPS tunnel for reliable access.';
  }

  return {
    timestamp: new Date().toLocaleTimeString(),
    pageOrigin,
    isHttps,
    isInIframe,
    normalizedUrl,
    isLocalUrl: local,
    diagnosisCode,
    summaryTr,
    summaryEn,
    nextStepTr,
    nextStepEn,
    steps,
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

  const callViaServerProxy = async (): Promise<{ modelUsed: string; json: Record<string, unknown> }> => {
    const proxyResp = await fetch('/api/ollama/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        baseUrl,
        model,
        systemPrompt: req.systemPrompt,
        userPrompt: req.userPrompt,
        imagesBase64: cleanImages,
      }),
    });
    const proxyData = (await proxyResp.json().catch(() => ({}))) as {
      modelUsed?: string;
      content?: string;
      error?: string;
    };
    if (!proxyResp.ok) {
      throw new Error(proxyData.error || `Ollama sunucu proxy HTTP ${proxyResp.status}`);
    }
    const json = extractJsonObjectClient(proxyData.content ?? '{}');
    return { modelUsed: proxyData.modelUsed || model, json };
  };

  // Remote HTTP server IP from HTTPS page: route directly through backend server proxy
  if (shouldPreferServerProxyForOllama(baseUrl)) {
    return await callViaServerProxy();
  }

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 90000);

  try {
    const estTokens =
      Math.ceil((req.systemPrompt.length + req.userPrompt.length) / 3.2) +
      cleanImages.length * 512 +
      1200;
    const desiredCtx = Math.min(16384, Math.max(4096, Math.ceil(estTokens / 1024) * 1024));

    const postDirect = (
      sText: string,
      uText: string,
      imgs: string[],
      options: Record<string, number>
    ) => {
      const msg: Record<string, unknown> = { role: 'user', content: uText };
      if (imgs.length > 0) msg.images = imgs;
      return fetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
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

    let resp = await postDirect(req.systemPrompt, req.userPrompt, cleanImages, {
      num_predict: 2048,
      num_ctx: desiredCtx,
    });

    if (!resp.ok && resp.status === 400) {
      const firstErr = await resp.text().catch(() => '');
      if (/context length|prompt is longer|num_ctx/i.test(firstErr)) {
        const compactSys =
          req.systemPrompt.length > 3000
            ? `${req.systemPrompt.slice(0, 2200)}\n...\n${req.systemPrompt.slice(-700)}`
            : req.systemPrompt;
        const compactUsr =
          req.userPrompt.length > 2000 ? `...${req.userPrompt.slice(-2000)}` : req.userPrompt;
        resp = await postDirect(compactSys, compactUsr, cleanImages.slice(0, 2), {
          num_predict: 1024,
        });
      } else {
        window.clearTimeout(timer);
        throw new Error(`Ollama HTTP ${resp.status}: ${firstErr.slice(0, 140) || 'İstek reddedildi'}`);
      }
    }
    window.clearTimeout(timer);

    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      if (resp.status === 404 || /not found/i.test(errText)) {
        throw new Error(
          `Ollama'da "${model}" modeli yüklü değil. Terminalde "ollama pull ${model}" çalıştırın veya listeden yüklü bir model seçin.`
        );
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
    // If browser fetch was blocked by CORS / Mixed Content on a remote server IP, fall back to server proxy
    try {
      return await callViaServerProxy();
    } catch {
      throw err;
    }
  }
}
