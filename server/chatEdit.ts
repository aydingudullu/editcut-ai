// Conversational, multi-turn "chat to edit" endpoint.
//
// Claude, OpenAI and Gemini use their native tool calling with one shared tool
// (`edit_timeline`) whose schema lists every NLE action. Ollama falls back to the
// existing JSON-mode planner. The browser keeps the conversation and applies the
// returned actions, so the server stays stateless.
import type { Express } from 'express';
import type { GoogleGenAI } from '@google/genai';
import { MAGIC_ACTION_CATALOG } from './actionCatalog';

export type ChatProviderId = 'gemini' | 'openai' | 'claude' | 'ollama';

export interface ChatTurn {
  role: 'user' | 'assistant';
  content: string;
  actions?: Array<Record<string, unknown>>;
}

export interface ChatEditDeps {
  allowedActionTypes: Set<string>;
  hasRealKey: (val?: string, placeholder?: string) => boolean;
  getGeminiClient: () => GoogleGenAI;
  runMultiProviderJson: (req: {
    provider: ChatProviderId;
    ollamaModel?: string;
    ollamaBaseUrl?: string;
    systemPrompt: string;
    userPrompt: string;
    allowJsonFallback?: boolean;
    fallbackJson?: Record<string, unknown>;
  }) => Promise<{ providerUsed: ChatProviderId; modelUsed: string; json: Record<string, unknown> }>;
}

export interface ChatEditResult {
  reply: string;
  actions: Array<Record<string, unknown>>;
  providerUsed: ChatProviderId;
  modelUsed: string;
}

const MAX_TURNS = 30;
const MAX_TURN_CHARS = 4000;
const TOOL_NAME = 'edit_timeline';

const TRANSITIONS = [
  'none', 'cross_dissolve', 'dip_black', 'dip_white', 'slide_left', 'slide_right',
  'wipe', 'zoom_in', 'whip_pan', 'blur_dissolve', 'glitch_cut',
];

// Flat parameter schema shared by every action type. Every field is optional:
// the action catalog in the system prompt says which fields each type reads.
function buildActionItemSchema(actionTypes: string[]): Record<string, unknown> {
  const num = (description?: string) => ({ type: 'number', ...(description ? { description } : {}) });
  const str = (description?: string) => ({ type: 'string', ...(description ? { description } : {}) });
  const bool = { type: 'boolean' };
  const strEnum = (values: string[]) => ({ type: 'string', enum: values });
  return {
    type: 'object',
    properties: {
      type: { type: 'string', enum: actionTypes, description: 'Action type from the catalog.' },
      clipId: str('Target clip id. Omit to use the selected clip (or the latest text/solid clip for layer updates).'),
      timeSec: num('Timeline position in seconds.'),
      durationSec: num('Layer duration in seconds.'),
      startTime: num(),
      trackId: str(),
      trimStartSec: num(),
      trimEndSec: num(),
      speed: num(),
      speedRamp: strEnum(['constant', 'ease_in_out', 'bullet_dip', 'flash_fast']),
      lut: strEnum(['none', 'kodachrome', 'teal_orange', 'matte_film', 'noir', 'rec709']),
      exposure: num(), contrast: num(), saturation: num(), temperature: num(), tint: num(), vignette: num(),
      effectId: str('Video effect id from the catalog.'),
      effectIntensity: num(),
      transitionIn: strEnum(TRANSITIONS),
      transitionOut: strEnum(TRANSITIONS),
      transitionDurationSec: num(),
      fadeInSec: num(), fadeOutSec: num(),
      edge: strEnum(['in', 'out', 'both']),
      volume: num(), muted: bool, targetLufs: num(),
      aspectRatio: strEnum(['16:9', '9:16', '4:5', '1:1', 'free']),
      fitMode: strEnum(['fill', 'fit']),
      preset: str('Caption animation preset.'),
      censorMode: strEnum(['stars', 'blur', 'bar', 'hidden', 'open']),
      targetWords: { type: 'array', items: { type: 'string' } },
      thresholdDb: num(),
      textContent: str('Text to show on a text layer.'),
      subtext: str('Smaller second line under the text.'),
      fontFamily: str(), fontSize: num(), fontWeight: num(),
      textColor: str('Hex color of the text.'),
      bgColor: str('Text background: hex, rgba() or "transparent".'),
      activeColor: str(),
      align: strEnum(['left', 'center', 'right']),
      position: strEnum(['top', 'center', 'bottom']),
      positionY: num(),
      offsetX: num(), offsetY: num(),
      opacity: num('0..1'),
      solidColor: str('Hex color of a solid layer.'),
      secondaryColor: str('Second gradient color of a solid layer.'),
      gradient: bool,
      label: str(),
      inPoint: num(), outPoint: num(),
      templateId: strEnum([
        'trailer', 'teaser', 'movie_summary', 'video_summary', 'match_highlights',
        'reels', 'music_montage', 'documentary', 'product_promo',
      ]),
      targetDurationSec: num(),
      pacing: strEnum(['fast', 'balanced', 'cinematic']),
      includeReplays: bool, includeTitleCards: bool,
      homeTeam: str(), awayTeam: str(),
      prompt: str('Creative direction for assemble actions.'),
      zoomMode: strEnum(['fit', 'in', 'out']),
      pxPerSec: num(),
      speakerCount: num('detect_speakers: number of speakers, 0 = automatic.'),
      transcriptionLang: strEnum(['auto', 'tr', 'en', 'de', 'fr', 'es', 'ar', 'ru', 'ja', 'ko', 'zh', 'pt', 'it']),
      targetLang: strEnum(['tr', 'en', 'de', 'fr', 'es', 'ar', 'ru', 'ja', 'ko', 'zh', 'pt', 'it']),
      showCaptions: bool,
      displayMode: strEnum(['original', 'translation', 'dual']),
      showSpeakerNames: bool,
    },
    required: ['type'],
  };
}

export function buildToolSchema(actionTypes: string[]): Record<string, unknown> {
  return {
    type: 'object',
    properties: {
      actions: {
        type: 'array',
        description: 'Ordered NLE actions to apply to the live timeline in one atomic step.',
        items: buildActionItemSchema(actionTypes),
      },
    },
    required: ['actions'],
  };
}

const TOOL_DESCRIPTION =
  'Apply one or more editing actions to the user\'s live video timeline (cut, trim, move, color, effects, transitions, audio, captions, text layers, solid layers, themed auto edits, undo/redo). Call it whenever the user asks for a change. Do not call it for pure questions.';

function buildSystemPrompt(language: 'tr' | 'en', timelineSummary: unknown): string {
  const langName = language === 'tr' ? 'Turkish' : 'English';
  return `You are ClipCut Studio's editing assistant inside a non-linear video editor. You talk with the user like a helpful, concise human editor and you edit their timeline by calling the "${TOOL_NAME}" tool.

Rules:
- Reply in ${langName}. Keep replies short (1-3 sentences), say what you changed or ask one clarifying question.
- When the user asks for a change, call "${TOOL_NAME}" with every action needed, in order. Prefer precise clip ids and times from the timeline state below.
- If a request is ambiguous (which clip, what text, which color), make a sensible choice and say so; ask only when a guess would likely be wrong.
- "Bunu", "onu", "son eklediğin" etc. refer to earlier turns: use the conversation history and the "[applied actions]" notes to resolve them.
- For text: use add_text_layer for new text and update_text_layer to change existing text (content, font, size, color, background, position). For colored backgrounds/overlays use add_solid_layer / update_solid_layer.
- The studio ALREADY has built-in speech-to-text ("transcribe_media") and subtitle translation ("translate_captions") engines that run directly on the user's loaded video/audio. NEVER ask the user to paste a transcript or subtitle text — call "transcribe_media" (and/or "translate_captions") directly!
- Football/sports match highlights ("maç özeti", "golleri kes") use assemble_match_highlights, never assemble_auto_edit. Film trailers, movie/series recaps, reels, montages, documentaries and promos use assemble_auto_edit with the matching templateId. Only assemble a full edit when the user asks for one; small requests (add text, change color) must not rebuild the timeline.
- Never invent clip ids. If the timeline is empty, explain what media the user should add first.
- Do not output JSON in your reply text; actions go only through the tool.

Action catalog (parameters each action type reads):
${MAGIC_ACTION_CATALOG}

Current timeline state (live, authoritative):
${JSON.stringify(timelineSummary ?? {}, null, 1).slice(0, 24000)}`;
}

function sanitizeHistory(raw: unknown): ChatTurn[] {
  if (!Array.isArray(raw)) return [];
  const turns: ChatTurn[] = [];
  for (const item of raw.slice(-MAX_TURNS)) {
    if (!item || typeof item !== 'object') continue;
    const role = (item as ChatTurn).role === 'assistant' ? 'assistant' : 'user';
    const content = String((item as ChatTurn).content ?? '').slice(0, MAX_TURN_CHARS);
    const actions = Array.isArray((item as ChatTurn).actions) ? (item as ChatTurn).actions : undefined;
    if (!content.trim() && !actions?.length) continue;
    turns.push({ role, content, actions });
  }
  // Providers require the conversation to start with a user turn.
  while (turns.length && turns[0].role !== 'user') turns.shift();
  return turns;
}

// Earlier tool calls are replayed as a text note instead of tool_use/tool_result
// blocks: it works the same on every provider and costs fewer tokens.
function turnText(turn: ChatTurn): string {
  const text = turn.content.trim();
  if (turn.role !== 'assistant' || !turn.actions?.length) return text || '…';
  const note = `[applied actions] ${JSON.stringify(turn.actions).slice(0, 1500)}`;
  return text ? `${text}\n${note}` : note;
}

// Merge consecutive same-role turns (Claude and Gemini require alternation).
function alternate(turns: ChatTurn[]): Array<{ role: 'user' | 'assistant'; text: string }> {
  const out: Array<{ role: 'user' | 'assistant'; text: string }> = [];
  for (const t of turns) {
    const text = turnText(t);
    const last = out[out.length - 1];
    if (last && last.role === t.role) last.text += `\n\n${text}`;
    else out.push({ role: t.role, text });
  }
  return out;
}

export function filterActions(raw: unknown, allowed: Set<string>): Array<Record<string, unknown>> {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((a): a is Record<string, unknown> => Boolean(a) && typeof a === 'object' && typeof (a as { type?: unknown }).type === 'string')
    .map((a) => ({ ...a, type: String(a.type).trim() }))
    .filter((a) => allowed.has(a.type as string))
    .slice(0, 40);
}

async function callClaude(
  deps: ChatEditDeps,
  system: string,
  turns: ChatTurn[],
  toolSchema: Record<string, unknown>
): Promise<Omit<ChatEditResult, 'providerUsed'>> {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!deps.hasRealKey(key)) throw new Error('ANTHROPIC_API_KEY is not configured on the server.');
  const model = process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5';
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
      system,
      tools: [{ name: TOOL_NAME, description: TOOL_DESCRIPTION, input_schema: toolSchema }],
      tool_choice: { type: 'auto' },
      messages: alternate(turns).map((t) => ({ role: t.role, content: t.text })),
    }),
  });
  const data = (await resp.json()) as {
    error?: { message?: string };
    content?: Array<{ type: string; text?: string; name?: string; input?: { actions?: unknown } }>;
  };
  if (!resp.ok) throw new Error(data.error?.message || `Claude API error (${resp.status})`);
  let reply = '';
  const actions: unknown[] = [];
  for (const block of data.content ?? []) {
    if (block.type === 'text' && block.text) reply += block.text;
    if (block.type === 'tool_use' && block.name === TOOL_NAME && Array.isArray(block.input?.actions)) {
      actions.push(...block.input!.actions as unknown[]);
    }
  }
  return { reply: reply.trim(), actions: filterActions(actions, deps.allowedActionTypes), modelUsed: model };
}

async function callOpenAi(
  deps: ChatEditDeps,
  system: string,
  turns: ChatTurn[],
  toolSchema: Record<string, unknown>
): Promise<Omit<ChatEditResult, 'providerUsed'>> {
  const key = process.env.OPENAI_API_KEY;
  if (!deps.hasRealKey(key)) throw new Error('OPENAI_API_KEY is not configured on the server.');
  const model = process.env.OPENAI_MODEL || 'gpt-4o';
  const resp = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model,
      tools: [{ type: 'function', function: { name: TOOL_NAME, description: TOOL_DESCRIPTION, parameters: toolSchema } }],
      tool_choice: 'auto',
      messages: [
        { role: 'system', content: system },
        ...alternate(turns).map((t) => ({ role: t.role, content: t.text })),
      ],
    }),
  });
  const data = (await resp.json()) as {
    error?: { message?: string };
    choices?: Array<{
      message?: {
        content?: string | null;
        tool_calls?: Array<{ function?: { name?: string; arguments?: string } }>;
      };
    }>;
  };
  if (!resp.ok) throw new Error(data.error?.message || `OpenAI API error (${resp.status})`);
  const msg = data.choices?.[0]?.message;
  const actions: unknown[] = [];
  for (const call of msg?.tool_calls ?? []) {
    if (call.function?.name !== TOOL_NAME) continue;
    try {
      const args = JSON.parse(call.function.arguments || '{}') as { actions?: unknown };
      if (Array.isArray(args.actions)) actions.push(...args.actions);
    } catch {
      // Malformed tool arguments: ignore this call, keep the text reply.
    }
  }
  return { reply: (msg?.content ?? '').trim(), actions: filterActions(actions, deps.allowedActionTypes), modelUsed: model };
}

async function callGemini(
  deps: ChatEditDeps,
  system: string,
  turns: ChatTurn[],
  toolSchema: Record<string, unknown>
): Promise<Omit<ChatEditResult, 'providerUsed'>> {
  const ai = deps.getGeminiClient();
  const model = process.env.GEMINI_MODEL || 'gemini-4-hydrogen';
  const response = await ai.models.generateContent({
    model,
    contents: alternate(turns).map((t) => ({
      role: t.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: t.text }],
    })),
    config: {
      systemInstruction: system,
      tools: [{ functionDeclarations: [{ name: TOOL_NAME, description: TOOL_DESCRIPTION, parametersJsonSchema: toolSchema }] }],
    },
  });
  const actions: unknown[] = [];
  for (const call of response.functionCalls ?? []) {
    const args = call.args as { actions?: unknown } | undefined;
    if (call.name === TOOL_NAME && Array.isArray(args?.actions)) actions.push(...args!.actions);
  }
  let reply = '';
  for (const part of response.candidates?.[0]?.content?.parts ?? []) {
    if (typeof part.text === 'string' && !part.thought) reply += part.text;
  }
  return { reply: reply.trim(), actions: filterActions(actions, deps.allowedActionTypes), modelUsed: model };
}

async function callOllama(
  deps: ChatEditDeps,
  system: string,
  turns: ChatTurn[],
  language: 'tr' | 'en',
  ollamaModel?: string,
  ollamaBaseUrl?: string
): Promise<Omit<ChatEditResult, 'providerUsed'>> {
  const transcript = alternate(turns)
    .map((t) => `${t.role === 'user' ? 'USER' : 'ASSISTANT'}: ${t.text}`)
    .join('\n\n');
  const result = await deps.runMultiProviderJson({
    provider: 'ollama',
    ollamaModel,
    ollamaBaseUrl,
    systemPrompt: system,
    userPrompt: `Conversation so far:\n${transcript}\n\nAnswer the last USER message. Return ONLY JSON: {"reply": "short ${language === 'tr' ? 'Turkish' : 'English'} reply", "actions": [ {"type": "..."} ]}. Use an empty actions array for pure questions.`,
    allowJsonFallback: true,
    fallbackJson: { reply: '', actions: [] },
  });
  return {
    reply: String(result.json.reply ?? result.json.summary ?? '').trim(),
    actions: filterActions(result.json.actions, deps.allowedActionTypes),
    modelUsed: result.modelUsed,
  };
}


// Deterministic intent guard: ensures built-in studio tools (transcription, subtitle
// translation, speakers, viral scan, match highlights) fire even when a model forgets
// the tool call and asks the user for text instead. Mutates `out`.
export function applyIntentGuard(
  deps: Pick<ChatEditDeps, 'allowedActionTypes'>,
  out: { reply: string; actions: Array<Record<string, unknown>> },
  lastUserText: string,
  timelineSummary: unknown,
  language: 'tr' | 'en'
): void {
  const params = { timelineSummary, language };
  // Deterministic intent guard: ensures built-in studio tools (especially transcription,
  // subtitle generation, translation, and match highlights) ALWAYS fire even when a local
  // Ollama model forgets to emit the tool call and asks the user for text instead.
  const norm = lastUserText.toLocaleLowerCase('tr-TR').replace(/\u0307/g, '');
  const summaryObj =
    params.timelineSummary && typeof params.timelineSummary === 'object'
      ? (params.timelineSummary as Record<string, unknown>)
      : {};
  const existingCaptionsCount = Number(summaryObj.captionsCount ?? 0);

  const detectRequestedLang = (text: string): string | undefined => {
    if (/(türkçe|turkce|\btr\b|turkish)/.test(text)) return 'tr';
    if (/(ingilizce|\ben\b|english)/.test(text)) return 'en';
    if (/(almanca|\bde\b|german)/.test(text)) return 'de';
    if (/(fransızca|fransizca|\bfr\b|french)/.test(text)) return 'fr';
    if (/(ispanyolca|\bes\b|spanish)/.test(text)) return 'es';
    if (/(arapça|arapca|\bar\b|arabic)/.test(text)) return 'ar';
    if (/(rusça|rusca|\bru\b|russian)/.test(text)) return 'ru';
    if (/(japonca|\bja\b|japanese)/.test(text)) return 'ja';
    if (/(korece|\bko\b|korean)/.test(text)) return 'ko';
    if (/(çince|cince|\bzh\b|chinese)/.test(text)) return 'zh';
    if (/(portekizce|\bpt\b|portuguese)/.test(text)) return 'pt';
    if (/(italyanca|\bit\b|italian)/.test(text)) return 'it';
    return undefined;
  };

  const wantsTranscribe =
    /(transkript|transkip|deşifre|desifre|yazıya dök|yaziya dok|sesi metne|transcribe|speech to text)/.test(norm) ||
    (/(altyazı|altyazi|alyazı|alyazi|subtitle|caption)/.test(norm) &&
      /(oluştur|olustur|çıkar|cikar|üret|uret|hazırla|hazirla|ekle|yap|create|generate|extract|auto)/.test(norm) &&
      !/(stil|style|renk|color|font|yazı tipi|büyüt|küçült|konum|position|gizle|kapat|hide)/.test(norm));

  const wantsTranslate =
    /(çevir|cevir|tercüme|tercume|translate|çift altyazı|cift altyazi|dual subtitle)/.test(norm) &&
    /(altyazı|altyazi|alyazı|alyazi|transkript|transkip|subtitle|caption|türkçe|turkce|ingilizce|almanca|fransızca|ispanyolca|arapça|rusça|\btr\b|\ben\b|\bde\b|english|turkish)/.test(norm);

  const wantsSpeakers =
    /(konuşmacı|konusmaci|speaker).*(ayır|ayir|bul|tespit|diariz)/.test(norm);

  const wantsViral =
    /(viral|shorts|reels).*(tara|bul|çıkar|cikar|scan|find|analiz)/.test(norm);

  const wantsMatchHighlights =
    /(maç|mac|futbol|football|soccer|derbi|gol|penaltı|penalty)/.test(norm) &&
    /(özet|ozet|highlight|summary|kurgu|kes|hazırla|hazirla|çıkar|cikar|oluştur|olustur|yap)/.test(norm);

  const rescued: Array<Record<string, unknown>> = [];
  const requestedLang = detectRequestedLang(norm);

  if (wantsTranscribe && !out.actions.some((a) => a.type === 'transcribe_media')) {
    rescued.push({
      type: 'transcribe_media',
      transcriptionLang: requestedLang ?? 'auto',
      showCaptions: true,
    });
  }
  if (wantsTranslate && !out.actions.some((a) => a.type === 'translate_captions')) {
    if (existingCaptionsCount === 0 && !wantsTranscribe && !out.actions.some((a) => a.type === 'transcribe_media')) {
      rescued.push({ type: 'transcribe_media', transcriptionLang: 'auto', showCaptions: true });
    }
    rescued.push({
      type: 'translate_captions',
      targetLang: requestedLang ?? (params.language === 'tr' ? 'tr' : 'en'),
      displayMode: /(çift|cift|dual)/.test(norm) ? 'dual' : 'translation',
    });
  }
  if (wantsSpeakers && !out.actions.some((a) => a.type === 'detect_speakers')) {
    rescued.push({ type: 'detect_speakers' });
  }
  if (wantsViral && !out.actions.some((a) => a.type === 'scan_viral_clips')) {
    rescued.push({ type: 'scan_viral_clips' });
  }
  if (wantsMatchHighlights) {
    let hasMatch = false;
    out.actions = out.actions.map((a) => {
      if (a.type === 'assemble_match_highlights' || a.type === 'assemble_auto_edit') {
        hasMatch = true;
        return {
          ...a,
          type: 'assemble_match_highlights',
          templateId: 'match_highlights',
          prompt: typeof a.prompt === 'string' && a.prompt.trim() ? a.prompt : lastUserText,
        };
      }
      return a;
    });
    if (!hasMatch) {
      rescued.push({
        type: 'assemble_match_highlights',
        templateId: 'match_highlights',
        includeReplays: true,
        includeTitleCards: true,
        prompt: lastUserText,
      });
    }
  }

  if (rescued.length > 0) {
    const validRescued = filterActions(rescued, deps.allowedActionTypes);
    if (validRescued.length > 0) {
      out.actions = [...validRescued, ...out.actions];
      const looksLikeRefusal =
        !out.reply ||
        /(paylaş|paylas|yükle|yukle|gönder|gonder|verin|yapamıyorum|yapamiyorum|cannot|unable|please provide|share the text|paste)/i.test(
          out.reply
        );
      if (looksLikeRefusal) {
        const hasTr = validRescued.some((a) => a.type === 'transcribe_media');
        const hasTrans = validRescued.some((a) => a.type === 'translate_captions');
        const hasMatch = validRescued.some((a) => a.type === 'assemble_match_highlights');
        if (hasTr && hasTrans) {
          out.reply =
            params.language === 'tr'
              ? 'Yerleşik konuşma tanıma ve altyazı çeviri motorunu başlattım.'
              : 'Started built-in speech-to-text transcription and subtitle translation.';
        } else if (hasTr) {
          out.reply =
            params.language === 'tr'
              ? `Yüklü medya için${requestedLang ? ` ${requestedLang.toUpperCase()}` : ''} transkript ve altyazı çıkarma işlemini başlattım.`
              : `Started${requestedLang ? ` ${requestedLang.toUpperCase()}` : ''} transcription and subtitle generation on the loaded media.`;
        } else if (hasTrans) {
          out.reply =
            params.language === 'tr'
              ? `Altyazıları ${(requestedLang ?? 'tr').toUpperCase()} diline çevirme işlemini başlattım.`
              : `Started translating subtitles to ${(requestedLang ?? 'en').toUpperCase()}.`;
        } else if (hasMatch) {
          out.reply =
            params.language === 'tr'
              ? 'Skorboard OCR ve transkript tabanlı maç özeti analizini başlattım.'
              : 'Started scoreboard OCR and transcript-driven match highlight assembly.';
        } else {
          out.reply =
            params.language === 'tr' ? 'İlgili stüdyo aracını başlattım.' : 'Started the requested studio tool.';
        }
      }
    }
  }

}

export async function runChatEdit(
  deps: ChatEditDeps,
  params: {
    provider: ChatProviderId;
    language: 'tr' | 'en';
    messages: unknown;
    timelineSummary?: unknown;
    ollamaModel?: string;
    ollamaBaseUrl?: string;
  }
): Promise<ChatEditResult> {
  const turns = sanitizeHistory(params.messages);
  if (!turns.length || turns[turns.length - 1].role !== 'user') {
    throw new Error(params.language === 'tr' ? 'Son mesaj kullanıcıdan gelmeli.' : 'The last message must come from the user.');
  }
  const system = buildSystemPrompt(params.language, params.timelineSummary);
  const toolSchema = buildToolSchema(Array.from(deps.allowedActionTypes));

  let out: Omit<ChatEditResult, 'providerUsed'>;
  if (params.provider === 'claude') out = await callClaude(deps, system, turns, toolSchema);
  else if (params.provider === 'openai') out = await callOpenAi(deps, system, turns, toolSchema);
  else if (params.provider === 'ollama')
    out = await callOllama(deps, system, turns, params.language, params.ollamaModel, params.ollamaBaseUrl);
  else out = await callGemini(deps, system, turns, toolSchema);

  applyIntentGuard(deps, out, turns[turns.length - 1]?.content ?? '', params.timelineSummary, params.language);

  if (!out.reply) {
    out.reply = out.actions.length
      ? params.language === 'tr' ? 'Değişiklikleri uyguladım.' : 'Applied the changes.'
      : params.language === 'tr' ? 'Bunu anlayamadım, biraz daha açar mısın?' : 'I did not get that, could you rephrase?';
  }
  return { ...out, providerUsed: params.provider };
}

export function registerChatEditRoute(app: Express, deps: ChatEditDeps): void {
  app.post('/api/chat-edit', async (req, res) => {
    const body = (req.body ?? {}) as {
      provider?: ChatProviderId;
      language?: 'tr' | 'en';
      messages?: unknown;
      timelineSummary?: unknown;
      ollamaModel?: string;
      ollamaBaseUrl?: string;
    };
    const language = body.language === 'en' ? 'en' : 'tr';
    const providers: ChatProviderId[] = ['gemini', 'openai', 'claude', 'ollama'];
    const provider = providers.includes(body.provider as ChatProviderId) ? (body.provider as ChatProviderId) : 'gemini';
    try {
      const result = await runChatEdit(deps, {
        provider,
        language,
        messages: body.messages,
        timelineSummary: body.timelineSummary,
        ollamaModel: body.ollamaModel,
        ollamaBaseUrl: body.ollamaBaseUrl,
      });
      res.json(result);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Chat edit failed';
      console.error('[/api/chat-edit] Error:', message);
      res.status(500).json({ error: message });
    }
  });
}
