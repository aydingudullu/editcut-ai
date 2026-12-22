// Conversational, multi-turn "chat to edit" endpoint.
//
// Claude, OpenAI and Gemini use their native tool calling with one shared tool
// (`edit_timeline`) whose schema lists every NLE action. Ollama falls back to the
// existing JSON-mode planner. The browser keeps the conversation and applies the
// returned actions, so the server stays stateless.
import type { Express } from 'express';
import type { GoogleGenAI } from '@google/genai';
import { chatActionTypes, MAGIC_ACTION_CATALOG } from './actionCatalog';
import { callClaude as callClaudeApi } from './claudeMessages';
import { asksForNewTranscript, isMatchHighlightRequest, isQuestion, parseAssemblyOptions } from '../src/engine/editIntent';
import { generateGeminiWithFallback } from './geminiRetry';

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
      position: strEnum(['top', 'center', 'bottom', 'bottom_left', 'bottom_right', 'bottom_center']),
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
      endTime: num('Range end time in seconds.'),
      ripple: bool,
      words: { type: 'array', items: { type: 'string' } },
      query: str('Transcript search phrase for cut_by_transcript.'),
      keep: bool,
      paddingSec: num(),
      trackingMode: strEnum(['active_speaker', 'single_person', 'group_center']),
      smoothingPreset: strEnum(['cinematic', 'balanced', 'snappy']),
      speakerDecisionMode: strEnum(['hybrid', 'diarization_priority', 'visual_lips']),
      scale: num('Transform scale (0.2..3.0 or 20..300%).'),
      x: num(), y: num(), rotation: num(),
      flipH: bool, flipV: bool, reset: bool,
      targetScale: num('Peak zoom scale for add_zoom_punch.'),
      zoomStyle: strEnum(['punch_in', 'ken_burns_in', 'ken_burns_out', 'pulse']),
      duckLevel: num('Music volume while speaking (0.05..0.85).'),
      enabled: bool,
      enhancePreset: strEnum(['studio', 'podcast', 'broadcast', 'off']),
      assetName: str(), assetId: str(), asBroll: bool,
      transition: strEnum(TRANSITIONS),
      intervalSec: num(), byScenes: bool,
      fromIndex: num(), toIndex: num(),
      maxChapters: num(),
      maxInserts: num('Most B-roll cutaways for auto_broll (1..12).'),
      name: str('Speaker name for add_lower_third.'),
      role: str('Speaker title/role for add_lower_third.'),
      accentColor: str(),
      includeCaptions: bool, startFaceTracking: bool,
      resolution: strEnum(['720p', '1080p', '4k']),
      format: strEnum(['mp4', 'webm']),
      originalAudioHandling: strEnum(['mute', 'duck', 'keep']),
      voiceGender: strEnum(['male', 'female']),
      candidateId: str('apply_viral_clip: id from viralCandidates.'),
      cutType: strEnum(['j_cut', 'l_cut']),
      overlapSec: num(),
      toleranceSec: num(),
      scriptText: str(),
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

function summarizePreconditions(timelineSummary: unknown): {
  hasMediaInfo: boolean;
  hasVisualMedia: boolean;
  hasAudioOrVideoMedia: boolean;
  hasAnyClips: boolean;
  existingCaptionsCount: number;
  mediaCount: number;
  clipsCount: number;
} {
  const s =
    timelineSummary && typeof timelineSummary === 'object'
      ? (timelineSummary as Record<string, unknown>)
      : {};
  const hasMediaAssetsArray = Array.isArray(s.mediaAssets);
  const hasMediaCountField = typeof s.mediaCount === 'number';
  const hasClipsArray = Array.isArray(s.clips);
  const hasClipCountField = typeof s.clipCount === 'number';
  const hasMediaInfo = hasMediaAssetsArray || hasMediaCountField || hasClipsArray || hasClipCountField;

  const mediaAssetsArr = hasMediaAssetsArray ? (s.mediaAssets as unknown[]) : [];
  const clipsArr = hasClipsArray ? (s.clips as unknown[]) : [];
  const mediaCount = hasMediaAssetsArray
    ? mediaAssetsArr.length
    : Number(s.mediaCount ?? 0);
  const clipsCount = hasClipCountField ? Number(s.clipCount) : clipsArr.length;

  const clipMatchesType = (c: unknown, types: string[]): boolean => {
    if (c && typeof c === 'object') {
      return types.includes(String((c as { type?: string }).type || ''));
    }
    if (typeof c === 'string') {
      // timelineBrief encodes clips as "${id} ${type} ${trackId} ..."
      const parts = c.split(/\s+/);
      return types.includes(parts[1] || '');
    }
    return false;
  };

  if (!hasMediaInfo) {
    return {
      hasMediaInfo: false,
      hasVisualMedia: true,
      hasAudioOrVideoMedia: true,
      hasAnyClips: true,
      existingCaptionsCount: Number(s.captionsCount ?? s.transcriptWords ?? 0),
      mediaCount: 0,
      clipsCount: 0,
    };
  }

  const hasVisualMedia = hasMediaAssetsArray
    ? mediaAssetsArr.some(
        (a) =>
          a &&
          typeof a === 'object' &&
          ((a as { type?: string }).type === 'video' || (a as { type?: string }).type === 'image')
      ) || clipsArr.some((c) => clipMatchesType(c, ['video', 'image']))
    : mediaCount > 0 || clipsArr.some((c) => clipMatchesType(c, ['video', 'image']));

  const hasAudioOrVideoMedia = hasMediaAssetsArray
    ? mediaAssetsArr.some(
        (a) =>
          a &&
          typeof a === 'object' &&
          ((a as { type?: string }).type === 'video' || (a as { type?: string }).type === 'audio')
      ) || clipsArr.some((c) => clipMatchesType(c, ['video', 'audio']))
    : mediaCount > 0 || clipsArr.some((c) => clipMatchesType(c, ['video', 'audio']));

  return {
    hasMediaInfo: true,
    hasVisualMedia,
    hasAudioOrVideoMedia,
    hasAnyClips: clipsCount > 0,
    existingCaptionsCount: Number(s.captionsCount ?? s.transcriptWords ?? 0),
    mediaCount,
    clipsCount,
  };
}

function buildSystemPrompt(language: 'tr' | 'en', timelineSummary: unknown): string {
  const langName = language === 'tr' ? 'Turkish' : 'English';
  const pre = summarizePreconditions(timelineSummary);
  const statusBanner =
    !pre.hasVisualMedia && !pre.hasAudioOrVideoMedia && !pre.hasAnyClips
      ? 'CRITICAL LIVE STATUS: The project is COMPLETELY EMPTY (0 media files, 0 timeline clips, 0 captions). Do NOT claim to create a trailer, summary, transcript, or edit, and do NOT call media/clip/assembly actions. Politely tell the user to upload a video or audio file from the Media panel first (unless they only asked to add a standalone text/solid card or change aspect ratio).'
      : !pre.hasAnyClips
        ? `LIVE STATUS: ${pre.mediaCount} media asset(s) loaded in Media library, 0 clips on the timeline, ${pre.existingCaptionsCount} caption word(s). Assembly/transcription can use the loaded media; clip-level edits require clips on the timeline first.`
        : `LIVE STATUS: ${pre.mediaCount} media asset(s), ${pre.clipsCount} timeline clip(s), ${pre.existingCaptionsCount} caption word(s).`;

  return `You are ClipCut Studio's editing assistant inside a non-linear video editor. You talk with the user like a helpful, concise human editor and you edit their timeline by calling the "${TOOL_NAME}" tool.

Rules:
- Reply in ${langName}. Keep replies short (1-3 sentences), say what you changed or ask one clarifying question.
- When the user asks for a change, call "${TOOL_NAME}" with every action needed, in order. Prefer precise clip ids and times from the timeline state below.
- If a request is ambiguous (which clip, what text, which color), make a sensible choice and say so; ask only when a guess would likely be wrong.
- "Bunu", "onu", "son eklediğin" etc. refer to earlier turns: use the conversation history and the "[applied actions]" notes to resolve them.
- For text: use add_text_layer for new text and update_text_layer to change existing text (content, font, size, color, background, position). For colored backgrounds/overlays use add_solid_layer / update_solid_layer.
- The studio ALREADY has built-in speech-to-text ("transcribe_media") and subtitle translation ("translate_captions") engines that run directly on the user's loaded video/audio. NEVER ask the user to paste a transcript or subtitle text — if media is loaded, call "transcribe_media" (and/or "translate_captions") directly!
- Football/sports match highlights ("maç özeti", "golleri kes") use assemble_match_highlights, never assemble_auto_edit. Film trailers, movie/series recaps, reels, montages, documentaries and promos use assemble_auto_edit with the matching templateId. Only assemble a full edit when the user asks for one AND video media is loaded; small requests (add text, change color) must not rebuild the timeline.
- Never invent clip ids. If the timeline/media library is empty, explain clearly that the user must upload media first and do NOT call editing/assembly tools.
- Do not output JSON in your reply text; actions go only through the tool.

${statusBanner}

Action catalog (parameters each action type reads):
${MAGIC_ACTION_CATALOG}

Current timeline state (live, authoritative):
${JSON.stringify(timelineSummary ?? {}, null, 1).slice(0, 24000)}`;
}

// Compact action catalog for local Ollama models with tighter context windows (4K–8K tokens).
const COMPACT_OLLAMA_ACTION_CATALOG = `Actions ("type" + fields):
- assemble_match_highlights: {targetDurationSec?, pacing?, includeReplays?, includeTitleCards?, homeTeam?, awayTeam?, prompt?} (football/sports match highlights)
- assemble_auto_edit: {templateId: "trailer"|"teaser"|"movie_summary"|"video_summary"|"reels"|"music_montage"|"documentary"|"product_promo"|"match_highlights", targetDurationSec?, pacing?, includeTitleCards?, prompt?}
- transcribe_media: {transcriptionLang?: "auto"|"tr"|"en"|"de"|"fr"|"es"|"ar"|"ru"|"ja"|"ko"|"zh"|"pt"|"it", showCaptions?} (built-in STT on loaded media; NEVER ask user to paste text)
- translate_captions: {targetLang?, displayMode?: "original"|"translation"|"dual"} (if captionsCount=0, pair with transcribe_media first)
- dub_project: {targetLang?, originalAudioHandling?: "mute"|"duck"|"keep", voiceGender?: "male"|"female"} (time-aligned voice dub of the whole transcript into targetLang on A1; translates/transcribes itself when needed)
- toggle_captions: {showCaptions?, displayMode?, showSpeakerNames?}
- detect_speakers: {speakerCount?}
- scan_viral_clips: {} (only lists moments) | apply_viral_clip: {candidateId?} (make the 9:16 clip; replaces the timeline)
- apply_jl_cut: {cutType: "j_cut"|"l_cut", overlapSec?} | snap_cuts_to_beats: {toleranceSec?} | select_best_takes: {scriptText?}
- set_caption_style: {preset?: "karaoke"|"box"|"underline"|"typewriter"|"pop"|"fade", fontFamily?, fontWeight?, activeColor?, censorMode?, positionY?}
- bleep_words: {targetWords?, censorMode?}
- set_lut: {clipId?, lut: "none"|"kodachrome"|"teal_orange"|"matte_film"|"noir"|"rec709"}
- set_color: {clipId?, exposure?, contrast?, saturation?, temperature?, tint?, vignette?}
- set_video_effect: {clipId?, effectId, effectIntensity?} | clear_effect: {clipId?}
- set_speed: {clipId?, speed?, speedRamp?} | split_clip: {clipId?, timeSec} | trim_clip: {clipId?, durationSec? (target final length e.g. 59), trimStartSec?, trimEndSec?}
- move_clip: {clipId?, startTime, trackId?} | delete_clip: {clipId?} | duplicate_clip: {clipId?} | ripple_delete: {clipId?} | close_gaps: {}
- add_transition: {clipId?, transitionIn?, transitionOut?, transitionDurationSec?, fadeInSec?, fadeOutSec?} | clear_transitions: {clipId?, edge?}
- set_audio: {clipId?, volume?, muted?, targetLufs?} | remove_silences: {thresholdDb?} | jump_cut_silences: {} | cut_to_beat: {} | auto_balance_audio: {}
- set_aspect_ratio: {aspectRatio: "16:9"|"9:16"|"4:5"|"1:1"|"free"} | set_crop_fit: {fitMode: "fill"|"fit"}
- reverse_clip | freeze_frame | detach_audio: {clipId?}
- add_text_layer / update_text_layer: {clipId?, textContent?, subtext?, timeSec?, durationSec?, fontFamily?, fontSize?, fontWeight?, textColor?, bgColor?, align?, position?, offsetX?, offsetY?, opacity?}
- add_solid_layer / update_solid_layer: {clipId?, solidColor?, secondaryColor?, gradient?, opacity?, timeSec?, durationSec?}
- cut_range: {startTime, endTime, ripple?} | keep_range: {startTime, endTime} | remove_filler_words: {words?, ripple?} | cut_by_transcript: {query, keep?, paddingSec?}
- run_face_tracking: {trackingMode?, smoothingPreset?, speakerDecisionMode?} | set_transform: {clipId?, scale?, x?, y?, rotation?, flipH?, flipV?, opacity?, reset?} | add_zoom_punch: {startTime?, endTime?, durationSec?, targetScale?, zoomStyle?}
- auto_duck_music: {duckLevel?, trackId?} | set_audio_fade: {clipId?, fadeInSec?, fadeOutSec?} | enhance_speech: {clipId?, enhancePreset?: "studio"|"podcast"|"broadcast"|"off"}
- add_media_to_timeline: {assetName?, assetId?, trackId?, startTime?, durationSec?, asBroll?} | apply_transition_all: {transition?, durationSec?, trackId?} | split_by_interval: {intervalSec?, byScenes?} | reorder_clip: {clipId?, fromIndex?, toIndex, trackId?}
- generate_chapters: {maxChapters?} | auto_broll: {maxInserts?, durationSec?} | add_lower_third: {name, role?, timeSec?, durationSec?, accentColor?, position?} | convert_to_shorts: {includeCaptions?, startFaceTracking?} | open_export: {resolution?, format?}
- add_marker: {label?, timeSec?} | set_in_out: {inPoint?, outPoint?} | seek: {timeSec} | zoom_timeline: {zoomMode, pxPerSec?} | undo: {} | redo: {}`;

function buildOllamaSystemPrompt(language: 'tr' | 'en', timelineSummary: unknown): string {
  const langName = language === 'tr' ? 'Turkish' : 'English';
  const pre = summarizePreconditions(timelineSummary);
  const statusBanner =
    !pre.hasVisualMedia && !pre.hasAudioOrVideoMedia && !pre.hasAnyClips
      ? 'STATUS: Project is EMPTY (0 media, 0 clips, 0 captions). Do NOT call media/clip/assembly tools; ask the user to upload a video/audio first.'
      : !pre.hasAnyClips
        ? `STATUS: ${pre.mediaCount} media loaded, 0 timeline clips, ${pre.existingCaptionsCount} captions.`
        : `STATUS: ${pre.mediaCount} media, ${pre.clipsCount} clips, ${pre.existingCaptionsCount} captions.`;

  const compactState = JSON.stringify(timelineSummary ?? {}).slice(0, 2600);
  return `You are ClipCut Studio's video editing assistant. Reply in ${langName} (1-2 short sentences) and return ONLY valid JSON: {"reply":"...","actions":[{"type":"..."}]}.
Rules:
- Use built-in transcribe_media / translate_captions when asked for transcript/subtitles on loaded media. Never ask the user to paste a transcript.
- Use assemble_match_highlights for sports/football highlights; assemble_auto_edit for trailers/summaries/reels.
- Never invent clip ids. Empty actions [] for pure questions or when required media is missing.
${statusBanner}
${COMPACT_OLLAMA_ACTION_CATALOG}
State: ${compactState}`;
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
  const answer = await callClaudeApi(key!, {
    system,
    tools: [{ name: TOOL_NAME, description: TOOL_DESCRIPTION, input_schema: toolSchema }],
    messages: alternate(turns).map((t) => ({ role: t.role, content: t.text })),
  });
  const actions: unknown[] = [];
  for (const block of answer.content) {
    if (block.type === 'tool_use' && block.name === TOOL_NAME && Array.isArray(block.input?.actions)) {
      actions.push(...(block.input.actions as unknown[]));
    }
  }
  return { reply: answer.text, actions: filterActions(actions, deps.allowedActionTypes), modelUsed: answer.model };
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
  toolSchema: Record<string, unknown>,
  language: 'tr' | 'en' = 'tr'
): Promise<Omit<ChatEditResult, 'providerUsed'>> {
  const ai = deps.getGeminiClient();
  const model = process.env.GEMINI_MODEL || 'gemini-4-hydrogen';
  const { response, modelUsed } = await generateGeminiWithFallback(
    ai,
    {
      model,
      contents: alternate(turns).map((t) => ({
        role: t.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: t.text }],
      })),
      config: {
        systemInstruction: system,
        tools: [{ functionDeclarations: [{ name: TOOL_NAME, description: TOOL_DESCRIPTION, parametersJsonSchema: toolSchema }] }],
      },
    },
    { language }
  );
  const actions: unknown[] = [];
  for (const call of response.functionCalls ?? []) {
    const args = call.args as { actions?: unknown } | undefined;
    if (call.name === TOOL_NAME && Array.isArray(args?.actions)) actions.push(...args!.actions);
  }
  let reply = '';
  for (const part of response.candidates?.[0]?.content?.parts ?? []) {
    if (typeof part.text === 'string' && !part.thought) reply += part.text;
  }
  return { reply: reply.trim(), actions: filterActions(actions, deps.allowedActionTypes), modelUsed };
}

async function callOllama(
  deps: ChatEditDeps,
  system: string,
  turns: ChatTurn[],
  language: 'tr' | 'en',
  timelineSummary: unknown,
  ollamaModel?: string,
  ollamaBaseUrl?: string
): Promise<Omit<ChatEditResult, 'providerUsed'>> {
  // Keep recent turns compact so local Ollama models with 4K context never overflow
  const recent = alternate(turns).slice(-6);
  let transcript = recent
    .map((t) => `${t.role === 'user' ? 'USER' : 'ASSISTANT'}: ${t.text.slice(0, 650)}`)
    .join('\n\n');
  if (transcript.length > 2600) {
    transcript = transcript.slice(-2600);
  }
  const result = await deps.runMultiProviderJson({
    provider: 'ollama',
    ollamaModel,
    ollamaBaseUrl,
    systemPrompt: system,
    userPrompt: `Conversation:\n${transcript}\n\nAnswer the last USER message. Return ONLY JSON: {"reply": "short ${language === 'tr' ? 'Turkish' : 'English'} reply", "actions": [ {"type": "..."} ]}. Use [] for pure questions.`,
    allowJsonFallback: true,
    fallbackJson: { reply: '', actions: [] },
  });
  const rawActions = filterActions(result.json.actions, deps.allowedActionTypes);
  // Single-shot Ollama has no retry turn: drop hallucinated clipIds that don't exist in the timeline
  const knownClipIds = new Set<string>();
  if (timelineSummary && typeof timelineSummary === 'object') {
    const rawClips = (timelineSummary as { clips?: unknown }).clips;
    if (Array.isArray(rawClips)) {
      for (const item of rawClips) {
        if (typeof item === 'string') {
          const firstTok = item.trim().split(/\s+/)[0];
          if (firstTok) knownClipIds.add(firstTok);
        } else if (item && typeof item === 'object' && typeof (item as { id?: unknown }).id === 'string') {
          knownClipIds.add((item as { id: string }).id);
        }
      }
    }
  }
  const cleanedActions = rawActions.map((act) => {
    if (typeof act.clipId === 'string' && knownClipIds.size > 0 && !knownClipIds.has(act.clipId)) {
      const rest = { ...act };
      delete rest.clipId;
      return rest;
    }
    return act;
  });
  return {
    reply: String(result.json.reply ?? result.json.summary ?? '').trim(),
    actions: cleanedActions,
    modelUsed: result.modelUsed,
  };
}


// Deterministic intent & precondition guard:
// 1) Ensures built-in studio tools (transcription, subtitle translation, speakers, viral scan,
//    match highlights) fire when media exists even if a model forgets the tool call.
// 2) Blocks impossible media/clip/caption actions when the project or timeline is empty so
//    the assistant never pretends to create a trailer or edit when no video is loaded.
const DUB_LANG_STEMS: Array<[string, RegExp]> = [
  ['tr', /(türkçe|turkce|turkish)/],
  ['en', /(ingilizce|english)/],
  ['de', /(almanca|german)/],
  ['fr', /(fransızca|fransizca|french)/],
  ['es', /(ispanyolca|spanish)/],
  ['ar', /(arapça|arapca|arabic)/],
  ['ru', /(rusça|rusca|russian)/],
  ['ja', /(japonca|japanese)/],
  ['ko', /(korece|korean)/],
  ['zh', /(çince|cince|chinese)/],
  ['pt', /(portekizce|portuguese)/],
  ['it', /(italyanca|italian)/],
];

/**
 * Target language of a dub request. Prefers the direction-marked language
 * ("İngilizceye", "Almancaya", "into German", "İngilizce dublaj") so that
 * "Türkçe videoyu İngilizceye dublajla" picks English, not Turkish.
 */
export function detectDubTargetLang(text: string): string | undefined {
  const norm = text.toLocaleLowerCase('tr');
  for (const [code, re] of DUB_LANG_STEMS) {
    const src = re.source.slice(1, -1);
    if (new RegExp(`(${src})(ye|ya|e|a)\\b`).test(norm)) return code;
    if (new RegExp(`(into|to|in)\\s+(${src})`).test(norm)) return code;
    if (new RegExp(`(${src})\\s+(dublaj|dub|seslendirme)`).test(norm)) return code;
  }
  const hits = DUB_LANG_STEMS.filter(([, re]) => re.test(norm));
  return hits.length === 1 ? hits[0][0] : undefined;
}

export function applyIntentGuard(
  deps: Pick<ChatEditDeps, 'allowedActionTypes'>,
  out: { reply: string; actions: Array<Record<string, unknown>> },
  lastUserText: string,
  timelineSummary: unknown,
  language: 'tr' | 'en'
): void {
  const params = { timelineSummary, language };
  const norm = lastUserText.toLocaleLowerCase('tr-TR').replace(/\u0307/g, '');
  const pre = summarizePreconditions(params.timelineSummary);
  const { hasVisualMedia, hasAudioOrVideoMedia, hasAnyClips, existingCaptionsCount } = pre;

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

  const wantsDub = /(dublaj|dublajla|dublajı|dublaji|\bdubla\b|\bdub\b|dubbing|dubbed)/.test(norm);

  const wantsViral =
    /(viral|shorts|reels).*(tara|bul|çıkar|cikar|scan|find|analiz)/.test(norm);

  const wantsMatchHighlights = isMatchHighlightRequest(norm);
  const assemblyOptions = parseAssemblyOptions(norm);

  const rescued: Array<Record<string, unknown>> = [];
  const requestedLang = detectRequestedLang(norm);

  // An existing transcript is only replaced when the user asks for a new one.
  const needsTranscript = wantsTranscribe && (existingCaptionsCount === 0 || asksForNewTranscript(norm));
  if (needsTranscript && hasAudioOrVideoMedia && !out.actions.some((a) => a.type === 'transcribe_media')) {
    rescued.push({
      type: 'transcribe_media',
      transcriptionLang: requestedLang ?? 'auto',
      showCaptions: true,
    });
  }
  if (
    wantsTranslate &&
    !wantsDub &&
    (existingCaptionsCount > 0 || hasAudioOrVideoMedia) &&
    !out.actions.some((a) => a.type === 'translate_captions')
  ) {
    if (existingCaptionsCount === 0 && !wantsTranscribe && !out.actions.some((a) => a.type === 'transcribe_media')) {
      rescued.push({ type: 'transcribe_media', transcriptionLang: 'auto', showCaptions: true });
    }
    rescued.push({
      type: 'translate_captions',
      targetLang: requestedLang ?? (params.language === 'tr' ? 'tr' : 'en'),
      displayMode: /(çift|cift|dual)/.test(norm) ? 'dual' : 'translation',
    });
  }
  if (wantsDub && (existingCaptionsCount > 0 || hasAudioOrVideoMedia) && !out.actions.some((a) => a.type === 'dub_project')) {
    const dubTarget = detectDubTargetLang(norm);
    rescued.push({
      type: 'dub_project',
      ...(dubTarget ? { targetLang: dubTarget } : {}),
      originalAudioHandling: /(sustur|kapat|sessiz|\bmute\b)/.test(norm)
        ? 'mute'
        : /(orijinal|original|asıl|asil).{0,20}(aynen|olduğu gibi|oldugu gibi|keep|as is)/.test(norm)
          ? 'keep'
          : 'duck',
      ...(/(kadın|kadin|female|bayan)/.test(norm) ? { voiceGender: 'female' } : {}),
    });
  }
  if (wantsSpeakers && (existingCaptionsCount > 0 || hasAudioOrVideoMedia) && !out.actions.some((a) => a.type === 'detect_speakers')) {
    rescued.push({ type: 'detect_speakers' });
  }
  if (wantsViral && hasAudioOrVideoMedia && !out.actions.some((a) => a.type === 'scan_viral_clips')) {
    rescued.push({ type: 'scan_viral_clips' });
  }
  if (wantsMatchHighlights && hasVisualMedia) {
    let hasMatch = false;
    out.actions = out.actions.map((a) => {
      if (a.type === 'assemble_match_highlights' || a.type === 'assemble_auto_edit') {
        hasMatch = true;
        return {
          ...assemblyOptions,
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
        ...assemblyOptions,
        prompt: lastUserText,
      });
    }
  }

  // Normalize/rescue explicit target-duration video trim requests (e.g. "videoyu 59 saniye yap", "trim video to 59s")
  const parseTargetDurationSec = (text: string): number | undefined => {
    const isAssemblyPrompt =
      /(fragman|trailer|teaser|özet|ozet|highlight|montaj|reels|belgesel|promo|kurgula)/.test(text);
    if (isAssemblyPrompt) return undefined;
    const isCutAmount =
      /(sondan|baştan|bastan|başından|basindan|sonundan|ilk\s+\d+\s*(sn|saniye|dk|dakika)\w*\s*(kes|sil|çıkar|cikar|at)|son\s+\d+\s*(sn|saniye|dk|dakika)\w*\s*(kes|sil|çıkar|cikar|at)|cut\s+\d+|remove\s+\d+|trim\s+\d+\s*s?\s*(off|from))/.test(
        text
      );
    if (isCutAmount) return undefined;
    const mentionsTargetTrim =
      /(videoyu|video|klibi|klip|süresini|suresini|süreyi|sureyi|timeline|clip)/.test(text) &&
      /(yap|kırp|kirp|kısalt|kisalt|düşür|dusur|indir|kes|bırak|birak|olsun|trim|make|shorten|set|to\s+\d)/.test(
        text
      );
    if (!mentionsTargetTrim) return undefined;
    const minSec = text.match(/(\d+(?:[.,]\d+)?)\s*(?:dakika|dk|min|minute)s?\s*(\d+(?:[.,]\d+)?)?\s*(?:saniye|sn|sec|second|s)?/);
    if (minSec) {
      const m = parseFloat(minSec[1].replace(',', '.'));
      const s = minSec[2] ? parseFloat(minSec[2].replace(',', '.')) : 0;
      const total = m * 60 + s;
      return Number.isFinite(total) && total >= 0.5 ? Number(total.toFixed(2)) : undefined;
    }
    const secOnly = text.match(/(\d+(?:[.,]\d+)?)\s*(?:saniye(?:ye|lik|de)?|sn\b|seconds?|secs?|\bs\b)/);
    if (secOnly) {
      const s = parseFloat(secOnly[1].replace(',', '.'));
      return Number.isFinite(s) && s >= 0.5 ? Number(s.toFixed(2)) : undefined;
    }
    return undefined;
  };

  const requestedTrimDurationSec = parseTargetDurationSec(norm);
  if (requestedTrimDurationSec !== undefined && hasAnyClips) {
    let normalizedExistingTrim = false;
    out.actions = out.actions.map((a) => {
      if (a.type !== 'trim_clip') return a;
      normalizedExistingTrim = true;
      const nextAct: Record<string, unknown> = { ...a };
      const curDur = Number(nextAct.durationSec ?? nextAct.targetDurationSec ?? nextAct.endTime);
      if (!Number.isFinite(curDur) || curDur <= 0) {
        nextAct.durationSec = requestedTrimDurationSec;
      } else {
        nextAct.durationSec = curDur;
      }
      // If model mistakenly put target duration into trimEndSec (meaning "end at 59s" instead of "cut 59s"), clear trimEndSec
      if (
        nextAct.trimEndSec !== undefined &&
        Math.abs(Number(nextAct.trimEndSec) - requestedTrimDurationSec) < 0.05
      ) {
        delete nextAct.trimEndSec;
      }
      return nextAct;
    });
    if (
      !normalizedExistingTrim &&
      !out.actions.some((a) => a.type === 'assemble_auto_edit' || a.type === 'assemble_match_highlights')
    ) {
      rescued.push({ type: 'trim_clip', durationSec: requestedTrimDurationSec });
    }
  }

  // Pro editor deterministic intent rescues (range cut/keep, filler words, face tracking, auto-ducking, chapters, shorts macro, export)
  const parseTimeToken = (tok: string): number | undefined => {
    const clean = tok.trim().replace(',', '.');
    const mmss = clean.match(/^(\d{1,2}):(\d{1,2})(?:\.(\d+))?$/);
    if (mmss) {
      return Number(mmss[1]) * 60 + Number(mmss[2]) + (mmss[3] ? Number(`0.${mmss[3]}`) : 0);
    }
    const minOnly = clean.match(/^(\d+(?:\.\d+)?)\s*(?:dk|dakika|min)$/);
    if (minOnly) return Number(minOnly[1]) * 60;
    const secOnly = clean.match(/^(\d+(?:\.\d+)?)\s*(?:sn|saniye|sec|s)?$/);
    if (secOnly) return Number(secOnly[1]);
    return undefined;
  };

  const rangeMatch = norm.match(
    /(\d{1,2}:\d{2}|\d+(?:[.,]\d+)?\s*(?:sn|saniye|dk|dakika|sec|s)?)\s*(?:ile|-|–|to)\s*(\d{1,2}:\d{2}|\d+(?:[.,]\d+)?\s*(?:sn|saniye|dk|dakika|sec|s)?)\s*(?:aras[ıi]n[ıi]|aras[ıi]|between)?/
  );
  if (rangeMatch && hasAnyClips) {
    const rStart = parseTimeToken(rangeMatch[1]);
    const rEnd = parseTimeToken(rangeMatch[2]);
    if (rStart !== undefined && rEnd !== undefined && rEnd > rStart + 0.1) {
      const wantsKeepOnly = /(sadece|yaln[ıi]zca|sırf|only|keep)/.test(norm) && /(b[ıi]rak|tut|kals[ıi]n|keep)/.test(norm);
      const wantsRangeCut = /(kes|sil|[çc][ıi]kar|at|kald[ıi]r|cut|remove|delete)/.test(norm);
      if (wantsKeepOnly && !out.actions.some((a) => a.type === 'keep_range')) {
        rescued.push({ type: 'keep_range', startTime: rStart, endTime: rEnd });
      } else if (wantsRangeCut && !wantsKeepOnly && !out.actions.some((a) => a.type === 'cut_range')) {
        rescued.push({ type: 'cut_range', startTime: rStart, endTime: rEnd, ripple: true });
      }
    }
  }

  const wantsFillerRemoval =
    /(dolgu kelime|filler word|duraksama kelime|kekeleme|ııı|eee\s+temizle|sey\s+yani)/.test(norm) &&
    /(temizle|sil|kes|[çc][ıi]kar|kald[ıi]r|remove|clean|cut)/.test(norm);
  if (wantsFillerRemoval && existingCaptionsCount > 0 && !out.actions.some((a) => a.type === 'remove_filler_words')) {
    rescued.push({ type: 'remove_filler_words', ripple: true });
  }

  const wantsShortsMacro =
    /(shorts|reels|tiktok)/.test(norm) &&
    /(haz[ıi]rla|[çc]evir|d[öo]n[üu][şs]t[üu]r|yap|format|convert)/.test(norm) &&
    !wantsViral;
  if (wantsShortsMacro && hasAnyClips && !out.actions.some((a) => a.type === 'convert_to_shorts')) {
    rescued.push({ type: 'convert_to_shorts', includeCaptions: true, startFaceTracking: true });
  }

  const wantsFaceTrack =
    /(y[üu]z takib|face track|konu[şs]an[ıi] takip|aktif konu[şs]mac[ıi] takip|ak[ıi]ll[ıi] kadraj)/.test(norm) &&
    /(ba[şs]lat|a[çc]|yap|tara|[çc]al[ıi][şs]t[ıi]r|run|start|track)/.test(norm);
  if (wantsFaceTrack && hasAnyClips && !wantsShortsMacro && !out.actions.some((a) => a.type === 'run_face_tracking' || a.type === 'convert_to_shorts')) {
    rescued.push({ type: 'run_face_tracking', trackingMode: 'active_speaker' });
  }

  const wantsAutoDuck =
    /(auto.?duck|ducking|konu[şs]ma varken.*m[üu]zi|konu[şs]urken.*m[üu]zi|arka plan m[üu]zi.*otomatik)/.test(norm);
  if (wantsAutoDuck && hasAnyClips && !out.actions.some((a) => a.type === 'auto_duck_music')) {
    rescued.push({ type: 'auto_duck_music', duckLevel: 0.22 });
  }

  const wantsChapters =
    /(b[öo]l[üu]m|chapter).*(olu[şs]tur|ekle|[çc][ıi]kar|haz[ıi]rla|generate|create|add|mark)/.test(norm) ||
    /(olu[şs]tur|ekle|[çc][ıi]kar|haz[ıi]rla|generate|create|add|build|make).*(b[öo]l[üu]m|chapter)/.test(norm);
  if (wantsChapters && hasAnyClips && !out.actions.some((a) => a.type === 'generate_chapters')) {
    rescued.push({ type: 'generate_chapters' });
  }

  const wantsTransitionAll =
    /(cross.?dissolve|[çc]apraz erime|dip.?black|dip.?white|ge[çc]i[şs]|transition)/.test(norm) &&
    /(t[üu]m|hepsi|b[üu]t[üu]n|all|every)/.test(norm) &&
    /(v1|video|klip|clip|cut|kesim)/.test(norm);
  if (wantsTransitionAll && hasAnyClips && !out.actions.some((a) => a.type === 'apply_transition_all')) {
    const pickedTr =
      /dip.?black|siyaha/.test(norm)
        ? 'dip_black'
        : /dip.?white|beyaza/.test(norm)
          ? 'dip_white'
          : /whip.?pan/.test(norm)
            ? 'whip_pan'
            : /blur.?dissolve/.test(norm)
              ? 'blur_dissolve'
              : /zoom.?in/.test(norm)
                ? 'zoom_in'
                : /glitch/.test(norm)
                  ? 'glitch_cut'
                  : /slide.?left/.test(norm)
                    ? 'slide_left'
                    : /slide.?right/.test(norm)
                      ? 'slide_right'
                      : /wipe/.test(norm)
                        ? 'wipe'
                        : 'cross_dissolve';
    rescued.push({
      type: 'apply_transition_all',
      transition: pickedTr,
      durationSec: 0.45,
      trackId: 'V1',
    });
  }

  const wantsBroll = /\bb[- ]?roll\b|ara [çc]ekim|cutaway/.test(norm) && /(ekle|koy|yerle[şs]tir|[öo]ner|add|insert|place|suggest|bul|find)/.test(norm);
  if (wantsBroll && hasAnyClips && !out.actions.some((a) => a.type === 'auto_broll' || a.type === 'add_media_to_timeline')) {
    rescued.push({ type: 'auto_broll' });
  }

  const wantsExport =
    /(d[ıi][şs]a aktar|export|render|mp4 olarak kaydet|videoyu indir)/.test(norm) &&
    /(a[çc]|ba[şs]lat|yap|haz[ıi]rla|indir|kaydet|open|export|render)/.test(norm);
  if (wantsExport && hasAnyClips && !out.actions.some((a) => a.type === 'open_export')) {
    const res = /4k|2160/.test(norm) ? '4k' : /720/.test(norm) ? '720p' : '1080p';
    rescued.push({ type: 'open_export', resolution: res, format: /webm/.test(norm) ? 'webm' : 'mp4' });
  }

  // A question gets an answer, not an edit the user did not ask for.
  if (rescued.length > 0 && !isQuestion(norm)) {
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
        const dubAct = validRescued.find((a) => a.type === 'dub_project');
        if (dubAct) {
          const tl = typeof dubAct.targetLang === 'string' ? dubAct.targetLang.toUpperCase() : '';
          out.reply =
            params.language === 'tr'
              ? `${tl ? `${tl} ` : ''}dublajı başlattım; gerekirse önce transkript ve çeviri hazırlanacak.`
              : `Started the ${tl ? `${tl} ` : ''}dub; transcription and translation run first if needed.`;
        } else if (hasTr && hasTrans) {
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

  // Precondition enforcement: strip actions that cannot possibly run on an empty project/timeline
  const VISUAL_MEDIA_REQUIRED = new Set(['assemble_auto_edit', 'assemble_match_highlights']);
  const AUDIO_VIDEO_REQUIRED = new Set([
    'transcribe_media',
    'scan_viral_clips',
    'apply_viral_clip',
    'cut_to_beat',
    'auto_balance_audio',
    'jump_cut_silences',
    'remove_silences',
    'add_media_to_timeline',
  ]);
  const CLIPS_REQUIRED = new Set([
    'split_clip',
    'delete_clip',
    'trim_clip',
    'move_clip',
    'set_speed',
    'set_color',
    'set_lut',
    'add_transition',
    'set_video_effect',
    'clear_effect',
    'set_audio',
    'update_text_layer',
    'update_solid_layer',
    'cut_range',
    'keep_range',
    'run_face_tracking',
    'set_transform',
    'add_zoom_punch',
    'auto_duck_music',
    'set_audio_fade',
    'enhance_speech',
    'apply_transition_all',
    'split_by_interval',
    'reorder_clip',
    'generate_chapters',
    'auto_broll',
    'convert_to_shorts',
    'open_export',
  ]);
  const CAPTIONS_OR_MEDIA_REQUIRED = new Set(['translate_captions', 'detect_speakers', 'dub_project']);
  const CAPTIONS_REQUIRED = new Set(['bleep_words', 'remove_filler_words', 'cut_by_transcript']);

  const blockedReasons: Array<'no_visual_media' | 'no_audio_video' | 'no_clips' | 'no_captions'> = [];
  const executableActions: Array<Record<string, unknown>> = [];
  // Actions run in order, so an earlier one can supply what a later one needs.
  let clipsReady = hasAnyClips;
  let captionsReady = existingCaptionsCount > 0;
  for (const act of out.actions) {
    const t = String(act.type || '');
    if (VISUAL_MEDIA_REQUIRED.has(t) && !hasVisualMedia) {
      blockedReasons.push('no_visual_media');
      continue;
    }
    if (AUDIO_VIDEO_REQUIRED.has(t) && !hasAudioOrVideoMedia) {
      blockedReasons.push('no_audio_video');
      continue;
    }
    if (CLIPS_REQUIRED.has(t) && !clipsReady) {
      blockedReasons.push('no_clips');
      continue;
    }
    if (CAPTIONS_OR_MEDIA_REQUIRED.has(t) && existingCaptionsCount === 0 && !hasAudioOrVideoMedia) {
      blockedReasons.push('no_captions');
      continue;
    }
    if (CAPTIONS_REQUIRED.has(t) && !captionsReady) {
      blockedReasons.push('no_captions');
      continue;
    }
    executableActions.push(act);
    if (/^(assemble_|add_media_to_timeline|add_text_layer|add_solid_layer|apply_viral_clip)/.test(t)) clipsReady = true;
    if (t === 'transcribe_media' || t === 'dub_project') captionsReady = true;
  }

  const wantsEmptyBlockedAssembly =
    !hasVisualMedia &&
    !hasAudioOrVideoMedia &&
    !hasAnyClips &&
    (/(fragman|trailer|teaser|özet|ozet|highlight|kurgu|kurgula|montaj|reels|shorts|belgesel|klip)/.test(norm) ||
      wantsTranscribe ||
      wantsTranslate ||
      wantsSpeakers ||
      wantsViral ||
      wantsMatchHighlights);

  if (blockedReasons.length > 0 && executableActions.length === 0) {
    out.actions = [];
    const primary = blockedReasons[0];
    if (primary === 'no_visual_media' || primary === 'no_audio_video') {
      out.reply =
        params.language === 'tr'
          ? 'Zaman çizelgesinde veya Medya kitaplığında henüz video/ses dosyası yok. Önce sol üstteki Medya panelinden bir video yükleyin, ardından bu kurguyu hemen oluşturalım.'
          : 'There is no video or audio in the timeline or Media library yet. Upload a video in the Media panel first, then I can build this edit right away.';
    } else if (primary === 'no_clips') {
      out.reply =
        params.language === 'tr'
          ? hasVisualMedia || hasAudioOrVideoMedia
            ? 'Zaman çizelgesinde henüz düzenlenecek klip yok. Önce Medya panelindeki videoyu zaman çizelgesine ekleyin, ardından düzenlemeyi uygulayalım.'
            : 'Zaman çizelgesinde ve Medya kitaplığında henüz klip yok. Önce Medya panelinden bir video yükleyip zaman çizelgesine ekleyin.'
          : hasVisualMedia || hasAudioOrVideoMedia
            ? 'There are no clips on the timeline yet. Add a video from the Media library onto the timeline first, then run this edit.'
            : 'There are no clips in the timeline or Media library yet. Upload a video and add it to the timeline first.';
    } else {
      out.reply =
        params.language === 'tr'
          ? 'Bu işlem için önce bir video/ses yükleyip transkript (altyazı) oluşturmanız gerekiyor.'
          : 'This action requires captions first — upload a video/audio file and generate a transcript first.';
    }
  } else if (blockedReasons.length > 0) {
    out.actions = executableActions;
  } else if (
    wantsEmptyBlockedAssembly &&
    executableActions.length === 0 &&
    !/(medya|yükle|yukle|video ekle|boş|bos|upload|add a video|empty)/i.test(out.reply)
  ) {
    out.reply =
      params.language === 'tr'
        ? 'Zaman çizelgesinde veya Medya kitaplığında henüz video/ses dosyası yok. Önce sol taraftaki Medya panelinden bir video yükleyin, ardından bu isteği çalıştıralım.'
        : 'There is no video or audio loaded yet. Upload a video in the Media panel first, then run this request.';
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
  const system =
    params.provider === 'ollama'
      ? buildOllamaSystemPrompt(params.language, params.timelineSummary)
      : buildSystemPrompt(params.language, params.timelineSummary);
  const toolSchema = buildToolSchema(Array.from(chatActionTypes(deps.allowedActionTypes)));

  let out: Omit<ChatEditResult, 'providerUsed'>;
  if (params.provider === 'claude') out = await callClaude(deps, system, turns, toolSchema);
  else if (params.provider === 'openai') out = await callOpenAi(deps, system, turns, toolSchema);
  else if (params.provider === 'ollama')
    out = await callOllama(
      deps,
      system,
      turns,
      params.language,
      params.timelineSummary,
      params.ollamaModel,
      params.ollamaBaseUrl
    );
  else out = await callGemini(deps, system, turns, toolSchema, params.language);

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
