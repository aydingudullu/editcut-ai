import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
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

// Dedicated module-scope v1beta Gemini TTS client (required for speechMetadata & speechConfig in SDK >= 3.0)
let cachedTtsAi: GoogleGenAI | null = null;
function getGeminiTtsClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!hasRealKey(apiKey, 'MY_GEMINI_API_KEY')) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  if (!cachedTtsAi) {
    cachedTtsAi = new GoogleGenAI({
      apiKey: apiKey!,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedTtsAi;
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
      defaultModel: process.env.ANTHROPIC_MODEL || 'claude-sonnet-4-20250514',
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

function extractJsonObject(rawText: string): Record<string, unknown> {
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
    throw new Error('Model response did not contain valid JSON.');
  }
}

function sanitizeOllamaBaseUrl(raw?: string): string {
  const fallback = (process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434').trim().replace(/\/+$/, '');
  if (!raw || typeof raw !== 'string' || !raw.trim()) return fallback;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return fallback;
    const host = parsed.hostname.toLowerCase();
    // Block cloud instance metadata endpoints for SSRF safety
    if (host === '169.254.169.254' || host === 'metadata.google.internal' || host.endsWith('.internal')) {
      return fallback;
    }
    return parsed.origin + parsed.pathname.replace(/\/+$/, '');
  } catch {
    return fallback;
  }
}

function isVisionOllamaModelName(name: string, family = ''): boolean {
  return /(vision|vl|llava|gemma3|bakllava|minicpm-v|moondream|pixtral|mistral-small3|granite3\.2-vision)/i.test(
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
}

async function runMultiProviderJson(
  req: MultiProviderRequest
): Promise<{
  providerUsed: AiProviderId;
  modelUsed: string;
  fallbackFrom?: AiProviderId;
  json: Record<string, unknown>;
}> {
  const { provider, ollamaModel, ollamaBaseUrl, systemPrompt, userPrompt, imagesBase64 = [] } = req;
  let fallbackFrom: AiProviderId | undefined;

  if (provider === 'openai') {
    const key = process.env.OPENAI_API_KEY;
    if (!hasRealKey(key)) {
      if (hasRealKey(process.env.GEMINI_API_KEY, 'MY_GEMINI_API_KEY')) {
        fallbackFrom = 'openai';
      } else {
        throw new Error('OPENAI_API_KEY is not configured in server environment secrets.');
      }
    } else {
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
      const content = data.choices?.[0]?.message?.content ?? '{}';
      return { providerUsed: 'openai', modelUsed: model, json: extractJsonObject(content) };
    }
  }

  if (provider === 'claude') {
    const key = process.env.ANTHROPIC_API_KEY;
    if (!hasRealKey(key)) {
      if (hasRealKey(process.env.GEMINI_API_KEY, 'MY_GEMINI_API_KEY')) {
        fallbackFrom = 'claude';
      } else {
        throw new Error('ANTHROPIC_API_KEY is not configured in server environment secrets.');
      }
    } else {
      const model = process.env.ANTHROPIC_MODEL || 'claude-sonnet-4-20250514';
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
      const text = data.content?.find((c) => c.type === 'text')?.text ?? '{}';
      return { providerUsed: 'claude', modelUsed: model, json: extractJsonObject(text) };
    }
  }

  if (provider === 'ollama') {
    const baseUrl = sanitizeOllamaBaseUrl(ollamaBaseUrl);
    const model = (ollamaModel || process.env.OLLAMA_MODEL || 'llama3.2-vision').trim();
    const supportsVision = isVisionOllamaModelName(model);
    const userMessage: Record<string, unknown> = {
      role: 'user',
      content: userPrompt,
    };
    if (supportsVision && imagesBase64.length > 0) {
      userMessage.images = imagesBase64.slice(0, 6).map((img) => img.data);
    }

    // Fast pre-flight reachability check so unreachable localhost Ollama in cloud containers falls back immediately
    let ollamaReachableFromServer = true;
    const probeController = new AbortController();
    const probeTimer = setTimeout(() => probeController.abort(), 1800);
    try {
      const probe = await fetch(`${baseUrl}/api/version`, { signal: probeController.signal });
      if (!probe.ok) ollamaReachableFromServer = false;
    } catch {
      ollamaReachableFromServer = false;
    } finally {
      clearTimeout(probeTimer);
    }

    if (!ollamaReachableFromServer) {
      if (hasRealKey(process.env.GEMINI_API_KEY, 'MY_GEMINI_API_KEY')) {
        fallbackFrom = 'ollama';
      } else {
        throw new Error(
          `Ollama (${baseUrl}) erişilemiyor. Bulut sunucudan yerel PC'ye bağlanmak için Ollama'yı OLLAMA_ORIGINS="*" ile başlatın veya tünel URL'si girin.`
        );
      }
    } else {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 90000);
      try {
        const resp = await fetch(`${baseUrl}/api/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            model,
            stream: false,
            format: 'json',
            messages: [
              { role: 'system', content: systemPrompt },
              userMessage,
            ],
          }),
        });
        clearTimeout(timer);
        if (!resp.ok) {
          const errBody = await resp.text().catch(() => '');
          if (hasRealKey(process.env.GEMINI_API_KEY, 'MY_GEMINI_API_KEY')) {
            fallbackFrom = 'ollama';
          } else if (resp.status === 404 || /not found/i.test(errBody)) {
            throw new Error(
              `Ollama'da "${model}" modeli bulunamadı. "ollama pull ${model}" ile indirin veya yüklü model seçin.`
            );
          } else {
            throw new Error(
              `Ollama yanıt vermedi (${baseUrl}, HTTP ${resp.status}): ${errBody.slice(0, 120)}`
            );
          }
        } else {
          const data = (await resp.json()) as { message?: { content?: string } };
          return {
            providerUsed: 'ollama',
            modelUsed: model,
            json: extractJsonObject(data.message?.content ?? '{}'),
          };
        }
      } catch (err) {
        clearTimeout(timer);
        if (hasRealKey(process.env.GEMINI_API_KEY, 'MY_GEMINI_API_KEY')) {
          fallbackFrom = 'ollama';
        } else {
          const rawMsg = err instanceof Error ? err.message : String(err);
          if (/fetch failed|ECONNREFUSED|ENOTFOUND|AbortError/i.test(rawMsg)) {
            throw new Error(
              `Ollama (${baseUrl}) erişilemiyor. Bulut sunucudan yerel PC'ye bağlanmak için Ollama'yı OLLAMA_ORIGINS="*" ile başlatın veya tünel URL'si girin.`
            );
          }
          throw err;
        }
      }
    }
  }

  // Default & Automatic Fallback: Google Gemini (gemini-4-hydrogen)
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

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: { parts: parts as never },
    config: {
      responseMimeType: 'application/json',
    },
  });

  return {
    providerUsed: 'gemini',
    modelUsed: 'gemini-4-hydrogen',
    fallbackFrom,
    json: extractJsonObject(response.text ?? '{}'),
  };
}

// MCP / External Agent Bridge state
interface McpQueuedAction {
  id: string;
  createdAt: number;
  source: string;
  action: Record<string, unknown>;
}

let latestTimelineSnapshot: Record<string, unknown> = {
  projectName: 'Yeni Proje',
  duration: 0,
  playhead: 0,
  aspectRatio: '16:9',
  clips: [],
  captionsCount: 0,
  updatedAt: Date.now(),
};
const mcpActionQueue: McpQueuedAction[] = [];

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '30mb' }));

  // Health & Multi-Provider Status Endpoint
  app.get('/api/health', (_req, res) => {
    const providers = getProviderStatuses();
    res.json({
      ok: true,
      geminiReady: providers.find((p) => p.id === 'gemini')?.configured ?? false,
      providers,
      mcpEndpoint: '/api/mcp/timeline',
    });
  });

  app.get('/api/ai/providers', (_req, res) => {
    res.json({ providers: getProviderStatuses() });
  });

  // Live Local Ollama Model Discovery (queries ${OLLAMA_BASE_URL}/api/tags + curated vision presets)
  app.get('/api/ollama/models', async (req, res) => {
    const queryBaseUrl = typeof req.query.baseUrl === 'string' ? req.query.baseUrl : undefined;
    const baseUrl = sanitizeOllamaBaseUrl(queryBaseUrl);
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
      const resp = await fetch(`${baseUrl}/api/tags`, { signal: controller.signal });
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
    } catch {
      clearTimeout(timer);
      res.json({
        reachable: false,
        baseUrl,
        installedCount: 0,
        models: recommendedPresets,
      });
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

  // Harfiyen Hybrid Speech-to-Text + VAD-Locked Word Alignment + Auto-Punctuation + Profanity Flagging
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
      let rawTranscript = (transcriptText ?? '').trim();

      if (audioBase64 && audioBase64.length > 0) {
        const langHint = SERVER_LANG_LABELS[language] || SERVER_LANG_LABELS.auto;

        const transcribeResp = await ai.models.generateContent({
          model: 'gemini-3.5-transcribe',
          contents: {
            parts: [
              {
                inlineData: {
                  mimeType,
                  data: audioBase64,
                },
              },
              {
                text: `Transcribe this audio verbatim in ${langHint}. Preserve every spoken word clearly.`,
              },
            ],
          },
        });
        rawTranscript = (transcribeResp.text ?? '').trim();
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

      const safeDuration = Math.max(0.5, Number(durationSec) || 10);
      const validSegments = Array.isArray(speechSegments)
        ? speechSegments
            .filter(
              (s) =>
                typeof s.startSec === 'number' &&
                typeof s.endSec === 'number' &&
                s.endSec > s.startSec
            )
            .slice(0, 60)
        : [];

      const vadGuidance =
        validSegments.length > 0
          ? `\nMEASURED ACOUSTIC VOICE-ACTIVITY WINDOWS (STRICTLY place ALL spoken words ONLY inside these real speech intervals — NEVER place words during silent gaps outside them!):\n${JSON.stringify(
              validSegments.map((s) => ({
                start: Number(s.startSec.toFixed(2)),
                end: Number(s.endSec.toFixed(2)),
              }))
            )}\nDistribute the spoken words across these exact measured intervals in chronological order, matching total speech duration proportionally.`
          : '';

      const structureResp = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `You are the Harfiyen precision caption alignment engine.
Input transcript: "${rawTranscript}"
Exact encoded audio duration in seconds: ${safeDuration.toFixed(2)}
Target language: ${SERVER_LANG_LABELS[language] || language}
Auto-punctuation enabled: ${autoPunctuate}
Profanity / sensitive word detection enabled: ${detectProfanity}${vadGuidance}

Task:
1. Split the transcript into individual spoken words in order.
2. ${autoPunctuate ? 'Apply natural, accurate punctuation and capitalization in the spoken language.' : 'Keep words unpunctuated.'}
3. Estimate accurate sequential startTime and endTime (in seconds, within [0, ${safeDuration.toFixed(2)}], strictly non-overlapping, locked inside the measured acoustic voice-activity windows above).
4. ${detectProfanity ? 'Set censored=true for profanity, slurs, or swear words. Otherwise false.' : 'Set censored=false for all words.'}
5. Return strictly valid JSON matching the schema.`,
        config: {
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
                    startTime: { type: Type.NUMBER },
                    endTime: { type: Type.NUMBER },
                    censored: { type: Type.BOOLEAN },
                  },
                  required: ['text', 'startTime', 'endTime', 'censored'],
                },
              },
            },
            required: ['fullText', 'detectedLanguage', 'words'],
          },
        },
      });

      const parsed = JSON.parse((structureResp.text ?? '{}').trim());
      res.json({
        engine: 'gemini',
        fullText: parsed.fullText ?? rawTranscript,
        detectedLanguage: parsed.detectedLanguage ?? language,
        words: Array.isArray(parsed.words) ? parsed.words : [],
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Transcription failed';
      console.error('[/api/transcribe] Error:', message);
      res.status(500).json({ error: message });
    }
  });

  // Harfiyen Transcript / Subtitle Translation (Multi-Provider AI: Gemini, OpenAI, Claude, Ollama)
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
        segments?: Array<{ text: string; startTime: number; endTime: number }>;
      };

      if (!Array.isArray(segments) || segments.length === 0) {
        res.status(400).json({ error: 'Çevrilecek altyazı segmenti bulunamadı.' });
        return;
      }

      const srcLabel = SERVER_LANG_LABELS[sourceLang] || sourceLang;
      const tgtLabel = SERVER_LANG_LABELS[targetLang] || targetLang;

      const systemPrompt = `You are a professional film subtitle translator for Harfiyen Studio.
Translate every subtitle segment accurately, naturally, and concisely while strictly preserving the exact array length and index order.`;

      const userPrompt = `Source language: ${srcLabel}
Target language: ${tgtLabel}

Input subtitle segments (keep the exact same count of ${segments.length} items):
${JSON.stringify(
  segments.map((s, idx) => ({ index: idx, text: s.text })),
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
        transcript?: string;
        framesBase64?: Array<{ label: string; data: string }>;
      };

      const isMatchHighlights = templateId === 'match_highlights';

      const systemPrompt = isMatchHighlights
        ? `You are a premier live sports broadcast highlights editor (UEFA / Premier League / beIN SPORTS broadcast standard) controlling Editroom PC × Harfiyen.
You craft tight, high-impact chronological football match highlight packages with scoreboard OCR tracking, mandatory commentary announcements (kick-off, half-time, 2nd half, full-time), and commentary L-cut replay cutaways on V2 so replays NEVER bloat total highlight runtime.`
        : `You are an award-winning Hollywood Trailer Director & NLE Editor controlling Editroom PC × Harfiyen.
You build multi-act, rhythmically escalating shotlists from the user's available video assets, visual scene analysis, and transcript.`;

      const matchBroadcastBlock = isMatchHighlights
        ? `
BROADCAST MATCH HIGHLIGHTS STANDARDS (STRICTLY FOLLOW):
1. Broadcast Duration Tiers: Social 60s, Short Recap 150s (2.5m), Standard Broadcast 240s (4m), Extended 480s (8m). Target here: ~${targetDurationSec}s.
2. Mandatory Chronological Event Hierarchy (NEVER miss opening/HT/FT announcements!):
   - Kick-off / First Whistle ("kickoff", isAnnouncement: true, matchMinute: "00'")
   - 1st Half Critical Plays: Goals ("goal"), Penalties ("penalty"), VAR reviews ("var"), Red Cards ("red_card"), Big Saves ("big_save"), Woodwork ("woodwork"), Clear Chances ("chance")
   - Half-Time Whistle & Score Announcement ("halftime", isAnnouncement: true, matchMinute: "45+2' HT")
   - 2nd Half Kick-off ("second_half", isAnnouncement: true, matchMinute: "46'")
   - 2nd Half Escalating Critical Plays (goals, penalties, cards, late drama)
   - Full-Time Whistle & Final Scoreboard Sign-off ("fulltime", isAnnouncement: true, matchMinute: "90+4' FT")
3. Replay Capture & Commentary L-Cut Rule (DO NOT EXTEND RUNTIME):
   - Enable Replay L-Cuts: ${matchOptions?.enableReplayLcut !== false}
   - For critical plays (goal, penalty, var, red_card, big_save, woodwork), attach a "replayOverlay" object:
     { "sourceOffsetRatio": 0.42, "startDelayRatio": 0.56, "durationSec": 2.4, "speed": 0.7, "label": "${language === 'tr' ? 'TEKRAR' : 'REPLAY'}" }
   - This places the slow-motion replay angle on V2 (muted) directly over the tail of the live play while the commentator keeps speaking uninterrupted — ZERO extra seconds added to total duration!
4. Scoreboard & Match Clock OCR Tracking:
   - Track Scoreboard: ${matchOptions?.trackScoreboard !== false}
   - Keep Kickoff / HT / FT Announcements: ${matchOptions?.keepAnnouncements !== false}
   - Read team abbreviations, score progression, and match minutes from keyframes & transcript (or use user hints: Home="${matchOptions?.homeTeam || 'AUTO'}", Away="${matchOptions?.awayTeam || 'AUTO'}").
   - Return top-level "matchInfo": { "homeTeam": "GS", "awayTeam": "FB", "halfTimeScore": "1 - 0", "finalScore": "2 - 1", "leagueLabel": "MAÇ ÖZETİ" } and per-shot "eventType", "matchMinute", "homeScore", "awayScore", "scoreDisplay", "isAnnouncement".`
        : '';

      const userPrompt = `Create a complete Auto-Edit Shotlist Blueprint in ${language === 'tr' ? 'Turkish' : 'English'}.

Selected Template: "${templateId}"
- trailer: 3-Act Movie Trailer (Act I Hook -> Act II World/Stakes -> Act III Escalating Rapid Montage -> Climax Impact -> Final Title Card).
- teaser: Cryptic, atmospheric short Teaser with slower suspense holds, dip_black fades, noir/matte grading, and punchy end reveal.
- match_highlights: Broadcast Football Match Highlights (Kick-off -> 1st Half critical plays + V2 L-Cut replays over commentator -> HT announcement -> 2nd Half drama -> FT whistle & scoreboard).
- reels: Vertical 9:16 Viral Shorts/TikTok edit with 1.2s visual hook, energetic cuts, bold viral_shorts captions.
- music_montage: Fast rhythmic beat montage with flash_fast & bullet_dip speed ramps, teal_orange LUT.
- documentary: Calm story-driven edit with matte_film grade, -16 LUFS target, thoughtful holds, documentary captions.
- product_promo: High-clarity rec709 commercial launch edit with crisp callout title cards and CTA finale.
${matchBroadcastBlock}

User Creative Brief / Prompt: "${prompt || (isMatchHighlights ? 'Create a broadcast-standard match highlight recap with all critical plays, L-cut replays under commentary, scoreboard tracking, and opening/HT/FT announcements.' : 'Create a compelling cinematic cut from this footage.')}"
Target Duration: ~${targetDurationSec} seconds
Pacing: ${pacing}
Include Title / Broadcast Lower-Third Cards on V2: ${includeTitleCards}

Available Visual Assets (use assetIndex 0..${Math.max(0, assetsSummary.length - 1)}):
${JSON.stringify(assetsSummary, null, 2)}

Multimodal Scene Understanding (if analyzed):
${JSON.stringify(sceneAnalyses, null, 2)}

Audio Transcript Excerpt:
"${transcript.slice(0, 1600)}"

Return strictly valid JSON matching this schema:
{
  "templateId": "${templateId}",
  "title": "Short title",
  "summary": "2 sentence director rationale in ${language === 'tr' ? 'Turkish' : 'English'}",
  "aspectRatio": "16:9" | "9:16" | "4:5" | "1:1",
  "targetLufs": -14 | -16 | -23,
  "captionPresetId": "classic" | "match_broadcast" | "viral_shorts" | "neon_night" | "cinema" | "documentary" | "minimal" | "punch_caps" | "typewriter",${
    isMatchHighlights
      ? `
  "matchInfo": { "homeTeam": "EV", "awayTeam": "DEP", "halfTimeScore": "1 - 0", "finalScore": "2 - 1", "leagueLabel": "MAÇ ÖZETİ" },`
      : ''
  }
  "shots": [
    {
      "actLabel": "${isMatchHighlights ? 'GOL · 23\'' : 'ACT I: AÇILIŞ'}",
      "assetIndex": 0,
      "sourceOffsetRatio": 0.1,
      "durationSec": ${isMatchHighlights ? 8.5 : 2.4},
      "speed": 1.0,
      "speedRamp": "constant" | "ease_in_out" | "bullet_dip" | "flash_fast",
      "transitionIn": "none" | "cross_dissolve" | "dip_black" | "slide_left" | "wipe",
      "transitionOut": "none" | "cross_dissolve" | "dip_black" | "slide_left" | "wipe",
      "lut": "none" | "kodachrome" | "teal_orange" | "matte_film" | "noir" | "rec709",${
        isMatchHighlights
          ? `
      "eventType": "kickoff" | "goal" | "penalty" | "var" | "red_card" | "big_save" | "woodwork" | "chance" | "halftime" | "second_half" | "fulltime",
      "matchMinute": "23'",
      "homeScore": 1,
      "awayScore": 0,
      "scoreDisplay": "1 - 0",
      "isAnnouncement": false,
      "replayOverlay": { "sourceOffsetRatio": 0.45, "startDelayRatio": 0.56, "durationSec": 2.6, "speed": 0.7, "label": "TEKRAR" },`
          : ''
      }
      "titleCard": { "headline": "${isMatchHighlights ? 'GOL! 23\'' : 'BU KIŞ...'}", "subtext": "${isMatchHighlights ? 'EV 1 - 0 DEP' : 'GERÇEK ORTAYA ÇIKIYOR'}", "fullScreenBlack": false }
    }
  ]
}
Produce between ${isMatchHighlights ? '8 and 14' : '6 and 14'} shots whose total duration closely approximates ${targetDurationSec} seconds. Only include "titleCard" on key dramatic beats if includeTitleCards is true.`;

      const images = framesBase64.slice(0, 6).map((f) => ({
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

  // Harfiyen Studio Voiceover / Text-to-Speech (Gemini 3.8 TTS: single-speaker & dual-speaker WAV)
  app.post('/api/tts', async (req, res) => {
    try {
      const {
        text,
        mode = 'single',
        voiceName = 'Kore',
        secondVoiceName = 'Puck',
        style = 'Clear, natural studio narrator',
        speakerOneName = 'Sunucu',
        speakerTwoName = 'Konuk',
        secondText = '',
      } = req.body as {
        text?: string;
        mode?: 'single' | 'dual';
        voiceName?: string;
        secondVoiceName?: string;
        style?: string;
        speakerOneName?: string;
        speakerTwoName?: string;
        secondText?: string;
      };

      const cleaned = (text || '').trim();
      if (!cleaned) {
        res.status(400).json({ error: 'Seslendirme metni boş olamaz.' });
        return;
      }

      const allowedVoices = new Set(['Puck', 'Charon', 'Kore', 'Fenrir', 'Zephyr']);
      const primaryVoice = allowedVoices.has(voiceName) ? voiceName : 'Kore';
      const secondaryVoice = allowedVoices.has(secondVoiceName) ? secondVoiceName : 'Puck';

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
                    style: style || 'Engaging studio host',
                  },
                },
                {
                  text: `${sp2}: ${secondText.trim()}`,
                  speechMetadata: {
                    speaker: sp2,
                    style: style || 'Articulate co-host',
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
          modelUsed: 'gemini-3.8-flash-tts',
          voiceName: `${primaryVoice} + ${secondaryVoice}`,
        });
        return;
      }

      const response = await ttsClient.models.generateContent({
        model: 'gemini-3.8-flash-lite-tts',
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: cleaned,
                speechMetadata: {
                  style: style || 'Clear, professional studio voiceover',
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
        modelUsed: 'gemini-3.8-flash-lite-tts',
        voiceName: primaryVoice,
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'TTS generation failed';
      console.error('[/api/tts] Error:', message);
      res.status(500).json({ error: message });
    }
  });

  // Editroom "Magic" Natural-Language Timeline Editing Agent (Multi-Provider: Gemini, OpenAI, Claude, Ollama)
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

      const systemPrompt = `You are Editroom Magic, an intelligent non-linear video editor (NLE) and Harfiyen captioning controller.
Translate natural-language requests into a precise JSON object containing "summary" and an executable "actions" array.`;

      const userPrompt = `User instruction (${language === 'tr' ? 'Turkish' : 'English'}): "${prompt}"

Current timeline state JSON:
${JSON.stringify(timelineSummary ?? {}, null, 2)}

Video Scene Understanding (if available):
${JSON.stringify(sceneAnalyses ?? [], null, 2)}

Supported action types and their parameters:
- "set_lut": { clipId?: string, lut: "none" | "kodachrome" | "teal_orange" | "matte_film" | "noir" | "rec709" }
- "set_color": { clipId?: string, exposure?: number (-100..100), contrast?: number (-100..100), saturation?: number (-100..100), temperature?: number (-100..100), tint?: number (-100..100), vignette?: number (0..100) }
- "set_speed": { clipId?: string, speed?: number (0.25..4.0), speedRamp?: "constant" | "ease_in_out" | "bullet_dip" | "flash_fast" }
- "split_clip": { clipId?: string, timeSec: number }
- "trim_clip": { clipId?: string, trimStartSec?: number, trimEndSec?: number }
- "add_transition": { clipId?: string, transitionIn?: "none" | "cross_dissolve" | "dip_black" | "slide_left" | "wipe", transitionOut?: "none" | "cross_dissolve" | "dip_black" | "slide_left" | "wipe", fadeInSec?: number, fadeOutSec?: number }
- "set_audio": { clipId?: string, volume?: number (0..2), targetLufs?: number (-23 | -16 | -14) }
- "set_aspect_ratio": { aspectRatio: "16:9" | "9:16" | "4:5" | "1:1" | "free" }
- "set_crop_fit": { fitMode: "fill" | "fit" }
- "set_caption_style": { preset?: "karaoke" | "box" | "underline" | "typewriter" | "pop" | "fade", fontFamily?: string, fontWeight?: number (400..900), activeColor?: string (hex), censorMode?: "stars" | "blur" | "bar" | "hidden" | "open", positionY?: number (10..90) }
- "bleep_words": { targetWords?: string[], censorMode?: "stars" | "blur" | "bar" | "hidden" | "open" }
- "remove_silences": { thresholdDb?: number }
- "jump_cut_silences": {}
- "cut_to_beat": {}
- "auto_balance_audio": {}
- "reverse_clip": { clipId?: string }
- "freeze_frame": { clipId?: string }
- "detach_audio": { clipId?: string }
- "add_text_layer": { textContent?: string }
- "add_solid_layer": { solidColor?: string }
- "add_marker": { label?: string, timeSec?: number }
- "set_in_out": { inPoint?: number, outPoint?: number }
- "ripple_delete": { clipId?: string }
- "close_gaps": {}
- "seek": { timeSec: number }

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
      });

      res.json({
        engine: result.providerUsed,
        modelUsed: result.modelUsed,
        summary: String(result.json.summary ?? ''),
        actions: Array.isArray(result.json.actions) ? result.json.actions : [],
      });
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
        corner = 'bottom-left',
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
            f.data.length <= 450_000 &&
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

      const safeCorner = ['bottom-left', 'bottom-right', 'top-left', 'top-right'].includes(corner)
        ? corner
        : 'bottom-left';
      const systemPrompt = `You are a precision sports broadcast OCR engine specializing in football/soccer match scorebugs cropped from the ${safeCorner} corner of video frames.
For EACH provided frame (in exact order), carefully read any visible broadcast scoreboard, scorebug, goal graphic, penalty banner, VAR review banner, or red card graphic.
Rules:
- If no scoreboard/score graphic is visible in a frame, set visible: false, homeScore: -1, awayScore: -1, eventType: "none".
- Extract 2–5 char team codes (e.g. "GS", "FB", "BJK", "TS", "RMA", "BAR", "MCI", "LIV") if readable.
- Extract integer homeScore and awayScore (use -1 if unreadable).
- Extract match clock/minute string (e.g. "34'", "45+2'", "78:12") if readable, otherwise "".
- Set eventType to "goal" if a GOAL/GOL banner or celebration graphic is visible, "penalty" if PENALTY/PENALTI/PEN banner is visible, "var" if VAR check is visible, "red_card" if RED CARD/KIRMIZI is visible, otherwise "none".
- Respond strictly with valid JSON matching the requested schema.`;

      const frameIndexText = sanitizedFrames
        .map((f, idx) => `Frame #${idx} at t=${f.timeSec}s`)
        .join('\n');

      if (safeProvider === 'gemini') {
        const ai = getGeminiClient();
        const parts: Array<
          { text: string } | { inlineData: { mimeType: string; data: string } }
        > = [
          {
            text: `Perform OCR on these ${sanitizedFrames.length} cropped scoreboard frames (${language === 'tr' ? 'Turkish/International broadcast' : 'Broadcast'}):\n${frameIndexText}`,
          },
        ];
        for (let i = 0; i < sanitizedFrames.length; i++) {
          const f = sanitizedFrames[i];
          parts.push({ text: `--- Frame #${i} (t=${f.timeSec}s) ---` });
          parts.push({ inlineData: { mimeType: f.mimeType, data: f.data } });
        }

        const response = await ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: { parts },
          config: {
            systemInstruction: systemPrompt,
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
          const hs = typeof r.homeScore === 'number' && r.homeScore >= 0 ? Math.round(r.homeScore) : null;
          const as = typeof r.awayScore === 'number' && r.awayScore >= 0 ? Math.round(r.awayScore) : null;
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
            rawText: String(r.rawText ?? '').trim().slice(0, 80),
            confidence: Math.max(0, Math.min(1, Number(r.confidence ?? 0.75))),
          };
        });

        res.json({
          engine: 'gemini',
          modelUsed: 'gemini-4-hydrogen',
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
        userPrompt: `Read the scoreboard in each of the ${sanitizedFrames.length} frames below and return JSON { "readings": [ { "frameIndex": 0, "timeSec": 0, "visible": true, "homeTeam": "GS", "awayTeam": "FB", "homeScore": 1, "awayScore": 0, "minute": "34'", "eventType": "none"|"goal"|"penalty"|"var"|"red_card", "rawText": "GS 1-0 FB 34'", "confidence": 0.9 } ] }.\n${frameIndexText}`,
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
        const hs = typeof r.homeScore === 'number' && r.homeScore >= 0 ? Math.round(r.homeScore) : null;
        const as = typeof r.awayScore === 'number' && r.awayScore >= 0 ? Math.round(r.awayScore) : null;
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
          rawText: String(r.rawText ?? '').trim().slice(0, 80),
          confidence: Math.max(0, Math.min(1, Number(r.confidence ?? 0.75))),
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

  // Editroom MCP / External Agent Bridge Routes
  app.get('/api/mcp/timeline', (_req, res) => {
    const pendingActions = mcpActionQueue.splice(0, mcpActionQueue.length);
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

  app.post('/api/mcp/timeline/command', (req, res) => {
    const { source = 'mcp-agent', action } = req.body as {
      source?: string;
      action?: Record<string, unknown>;
    };
    if (!action || typeof action.type !== 'string') {
      res.status(400).json({ error: 'Invalid MCP action payload: missing action.type' });
      return;
    }
    const item: McpQueuedAction = {
      id: `mcp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      createdAt: Date.now(),
      source,
      action,
    };
    mcpActionQueue.push(item);
    res.json({ ok: true, queued: item });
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
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Editroom PC × Harfiyen studio server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
