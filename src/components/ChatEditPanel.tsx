import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUp,
  BookOpen,
  Brain,
  Check,
  Square,
  Clapperboard,
  Play,
  Terminal,
  Loader2,
  Mic,
  MicOff,
  RotateCcw,
  Settings,
  Sparkles,
  SquarePen,
  Undo2,
} from 'lucide-react';
import { AiProviderId, Language, MagicAction, ProjectState } from '../types/studio';
import { stripHeavyDerivedFieldsForHistory } from '../engine/mediaVault';
import { PROMPT_RECIPES, PROMPT_RECIPE_CATEGORIES } from '../engine/promptRecipes';
import {
  AgentContext,
  buildTimelineBrief,
  describeToolCall,
  diffTimeline,
  mergeSearchResults,
  toolFindMoments,
  toolGetMedia,
  toolGetTimeline,
  toolGetTranscript,
  toolSearchTranscript,
  validateActions,
} from '../app/chatAgentTools';
import { getSemanticIndex, SemanticState } from '../engine/semanticIndexClient';

// ChatGPT/Claude-style conversational editor: the conversation is kept per
// project in localStorage, every turn is sent with its history, and the model's
// tool calls are applied to the live timeline.

export interface ChatEditMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  actions?: MagicAction[];
  appliedSummary?: string | null;
  error?: string;
  provider?: string;
  createdAt: number;
  /** Agent steps shown live under the reply. */
  steps?: ChatStep[];
  /** How many edit_timeline calls changed the timeline (Undo reverts them all). */
  editCount?: number;
  /** Compact duration & clip-count delta produced by this turn (e.g. "-12.4s · 4 → 2 klip"). */
  checkpointDiff?: string;
  /** Whether this turn has already been rolled back. */
  rolledBack?: boolean;
  pending?: boolean;
}

export interface ChatStep {
  label: string;
  status: 'running' | 'done' | 'warn';
  detail?: string;
}

interface AgentWireToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

type AgentWireMessage =
  | { role: 'user'; content: string }
  | { role: 'assistant'; content: string; toolCalls?: AgentWireToolCall[]; providerRaw?: unknown }
  | { role: 'tool'; toolCallId: string; name: string; content: string };

const MAX_AGENT_STEPS = 8;

function semanticLabel(s: SemanticState, tr: boolean): string {
  if (!s.enabled || s.status === 'off') return tr ? 'Kapalı' : 'Off';
  if (s.status === 'error') return tr ? 'Hata' : 'Error';
  if (s.total === 0) return tr ? 'Transkript yok' : 'No transcript';
  switch (s.status) {
    case 'downloading':
      return tr ? `Model %${s.progress}` : `Model ${s.progress}%`;
    case 'indexing':
      return `${s.indexed}/${s.total}`;
    case 'ready':
      return tr ? `Hazır (${s.total})` : `Ready (${s.total})`;
    default:
      return tr ? 'Başlıyor…' : 'Starting…';
  }
}

function summarizeResult(name: string, r: Record<string, unknown>, tr: boolean): string {
  if (typeof r.error === 'string') return r.error.slice(0, 140);
  if (name === 'search_transcript') return tr ? `${r.matchCount ?? 0} eşleşme` : `${r.matchCount ?? 0} matches`;
  if (name === 'find_moments') return `${r.count ?? 0}${typeof r.totalSec === 'number' ? ` · ${r.totalSec}s` : ''}`;
  if (name === 'get_transcript') return tr ? `${r.totalLines ?? 0} satır` : `${r.totalLines ?? 0} lines`;
  if (name === 'edit_timeline') {
    const ch = r.changes as { added?: unknown[]; removed?: unknown[]; changed?: unknown[] } | undefined;
    const errs = (r.errors as string[] | undefined)?.length ?? 0;
    const parts = [
      ch?.added?.length ? `+${ch.added.length}` : '',
      ch?.removed?.length ? `-${ch.removed.length}` : '',
      ch?.changed?.length ? `~${ch.changed.length}` : '',
      errs ? (tr ? `${errs} hata` : `${errs} error`) : '',
    ].filter(Boolean);
    return parts.join(' ') || (tr ? 'uygulandı' : 'applied');
  }
  return '';
}

interface ChatEditPanelProps {
  lang: Language;
  projectId: string;
  provider: AiProviderId;
  ollamaModel: string;
  ollamaBaseUrl: string;
  /** 'local' = rule-based engine only, 'hybrid' = AI with local fallback, 'gemini' = AI only */
  engineMode: 'hybrid' | 'local' | 'gemini';
  getAgentContext: () => AgentContext;
  onApplyActions: (actions: MagicAction[]) => Promise<string | null>;
  onRunLocal: (text: string) => Promise<{ summary: string; actions: MagicAction[] }>;
  /** A prompt typed somewhere else in the studio, to be sent as the next chat turn */
  inbox: { id: number; text: string; local?: boolean } | null;
  onUndo: () => void;
  onRestoreCheckpoint?: (snapshot: ProjectState) => void;
  onOpenAiSettings: () => void;
  onOpenTrailerStudio: () => void;
  onOpenMcpBridge: () => void;
}

function summarizeTimelineMetrics(project: ProjectState): { clipCount: number; durationSec: number } {
  let maxEnd = 0;
  for (const c of project.clips) {
    if (c.startTime + c.duration > maxEnd) maxEnd = c.startTime + c.duration;
  }
  return { clipCount: project.clips.length, durationSec: maxEnd };
}

function formatCheckpointDiff(before: ProjectState, after: ProjectState, tr: boolean): string | undefined {
  const b = summarizeTimelineMetrics(before);
  const a = summarizeTimelineMetrics(after);
  const durDelta = a.durationSec - b.durationSec;
  const parts: string[] = [];
  if (Math.abs(durDelta) >= 0.1) {
    const sign = durDelta > 0 ? '+' : '';
    parts.push(`${sign}${durDelta.toFixed(1)}s`);
  }
  if (a.clipCount !== b.clipCount) {
    parts.push(`${b.clipCount} → ${a.clipCount} ${tr ? 'klip' : 'clips'}`);
  }
  if (before.aspectRatio !== after.aspectRatio) {
    parts.push(`${before.aspectRatio} → ${after.aspectRatio}`);
  }
  return parts.length > 0 ? parts.join(' · ') : undefined;
}

// Inbox ids already sent, so a remount (project switch) never re-sends one.
const handledInbox = new Set<number>();

const STORAGE_PREFIX = 'clipcut_chat_v1_';
const MAX_STORED = 200;
const MAX_SENT_TURNS = 30;

const PROVIDER_LABEL: Record<AiProviderId, string> = {
  gemini: 'Gemini',
  openai: 'ChatGPT',
  claude: 'Claude',
  ollama: 'Ollama',
};

function loadMessages(projectId: string): ChatEditMessage[] {
  try {
    const raw = localStorage.getItem(STORAGE_PREFIX + projectId);
    const parsed = raw ? (JSON.parse(raw) as ChatEditMessage[]) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveMessages(projectId: string, messages: ChatEditMessage[]) {
  try {
    if (messages.length === 0) localStorage.removeItem(STORAGE_PREFIX + projectId);
    else localStorage.setItem(STORAGE_PREFIX + projectId, JSON.stringify(messages.slice(-MAX_STORED)));
  } catch {
    // Storage full or blocked: the chat still works for this session.
  }
}

function newId(): string {
  return `m_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

interface SpeechRec {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  start: () => void;
  stop: () => void;
  onresult: ((ev: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
}

function getSpeechRecognition(): (new () => SpeechRec) | null {
  const w = window as unknown as { SpeechRecognition?: new () => SpeechRec; webkitSpeechRecognition?: new () => SpeechRec };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export const ChatEditPanel: React.FC<ChatEditPanelProps> = ({
  lang,
  projectId,
  provider,
  ollamaModel,
  ollamaBaseUrl,
  engineMode,
  getAgentContext,
  onApplyActions,
  onRunLocal,
  inbox,
  onUndo,
  onRestoreCheckpoint,
  onOpenAiSettings,
  onOpenTrailerStudio,
  onOpenMcpBridge,
}) => {
  const tr = lang === 'tr';
  const [messages, setMessages] = useState<ChatEditMessage[]>(() => loadMessages(projectId));
  const checkpointsRef = useRef<Map<string, ProjectState>>(new Map());
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [showRecipes, setShowRecipes] = useState(false);
  const [showSemanticMenu, setShowSemanticMenu] = useState(false);
  const [transcribingFromMenu, setTranscribingFromMenu] = useState(false);
  const semanticMenuRef = useRef<HTMLDivElement>(null);
  const semanticPopoverRef = useRef<HTMLDivElement>(null);
  const [semantic, setSemantic] = useState<SemanticState>(() => getSemanticIndex().state);
  useEffect(() => getSemanticIndex().subscribe(setSemantic), []);
  useEffect(() => {
    if (!showSemanticMenu) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      const inTrigger = semanticMenuRef.current?.contains(target) ?? false;
      const inPopover = semanticPopoverRef.current?.contains(target) ?? false;
      if (!inTrigger && !inPopover) {
        setShowSemanticMenu(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [showSemanticMenu]);
  const [recipeCategory, setRecipeCategory] = useState<(typeof PROMPT_RECIPE_CATEGORIES)[number]['id']>('all');
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const recRef = useRef<SpeechRec | null>(null);
  const messagesRef = useRef(messages);
  messagesRef.current = messages;

  const speechSupported = useMemo(() => getSpeechRecognition() !== null, []);

  // The parent remounts this panel with key={projectId}, so each project keeps its own chat.
  useEffect(() => {
    saveMessages(projectId, messages);
  }, [projectId, messages]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, busy]);

  useEffect(
    () => () => {
      abortRef.current?.abort();
      recRef.current?.stop();
    },
    []
  );

  // Auto-grow the input like chat apps do.
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [input]);

  // Runs one tool call from the model: read tools locally, edit_timeline on the live timeline.
  const executeTool = useCallback(
    async (call: AgentWireToolCall): Promise<Record<string, unknown>> => {
      const ctx = getAgentContext();
      const args = call.args ?? {};
      try {
        switch (call.name) {
          case 'get_timeline':
            return toolGetTimeline(ctx);
          case 'get_media':
            return toolGetMedia(ctx);
          case 'get_transcript':
            return toolGetTranscript(ctx, args);
          case 'search_transcript': {
            const mode = args.mode === 'keyword' || args.mode === 'meaning' ? args.mode : 'auto';
            const keyword = mode === 'meaning' ? null : toolSearchTranscript(ctx, args);
            if (mode === 'keyword') return keyword!;
            const query = String(args.query ?? '');
            const meaning = await getSemanticIndex().search(query);
            return mergeSearchResults(keyword, meaning, query);
          }
          case 'find_moments':
            return toolFindMoments(ctx, args);
          case 'edit_timeline': {
            const actions = Array.isArray(args.actions) ? (args.actions as MagicAction[]) : [];
            if (actions.length === 0) return { error: 'actions array is empty or invalid.' };
            const { valid, errors } = validateActions(actions, ctx.project);
            if (valid.length === 0) return { appliedCount: 0, errors };
            const before = ctx.project;
            let summary: string | null = null;
            try {
              summary = await onApplyActions(valid);
            } catch (e) {
              return { appliedCount: 0, errors: [...errors, e instanceof Error ? e.message : String(e)] };
            }
            // Let React commit the new project before reading it back.
            await new Promise((r) => setTimeout(r, 60));
            const after = getAgentContext().project;
            return {
              appliedCount: valid.length,
              appliedActions: valid,
              summary,
              ...(errors.length ? { errors } : {}),
              changes: diffTimeline(before, after),
            };
          }
          default:
            return { error: `Unknown tool ${call.name}.` };
        }
      } catch (e) {
        return { error: e instanceof Error ? e.message : String(e) };
      }
    },
    [getAgentContext, onApplyActions]
  );

  const send = useCallback(
    async (text: string, baseHistory?: ChatEditMessage[], forceLocal = false) => {
      const content = text.trim();
      if (!content || busy) return;
      setShowRecipes(false);
      const history = baseHistory ?? messagesRef.current;
      const userMsg: ChatEditMessage = { id: newId(), role: 'user', content, createdAt: Date.now() };
      const convo = [...history, userMsg];
      setMessages(convo);
      setInput('');
      setBusy(true);

      const turnBeforeProject = stripHeavyDerivedFieldsForHistory(getAgentContext().project);

      const localLabel = tr ? 'Yerel motor' : 'Local engine';
      const runLocal = async (note?: string) => {
        const res = await onRunLocal(content);
        const understood = res.actions.length > 0;
        const customSummary = (res.summary || '').trim();
        const body = understood
          ? customSummary
          : customSummary ||
            (tr
              ? 'Yerel motor bu komutu anlayamadı. AI sağlayıcısını açarsan daha serbest komutlar verebilirsin.'
              : 'The local engine did not understand this. Turn on an AI provider for free-form commands.');
        const localMsgId = newId();
        let checkpointDiff: string | undefined;
        if (understood) {
          checkpointsRef.current.set(localMsgId, turnBeforeProject);
          await new Promise((r) => setTimeout(r, 40));
          checkpointDiff = formatCheckpointDiff(turnBeforeProject, getAgentContext().project, tr);
        }
        setMessages((prev) => [
          ...prev,
          {
            id: localMsgId,
            role: 'assistant',
            content: (note ? `${note}\n\n` : '') + body,
            actions: understood ? res.actions : undefined,
            editCount: understood ? 1 : 0,
            checkpointDiff,
            provider: localLabel,
            createdAt: Date.now(),
          },
        ]);
      };

      if (forceLocal || engineMode === 'local') {
        try {
          await runLocal();
        } finally {
          setBusy(false);
        }
        return;
      }

      const controller = new AbortController();
      abortRef.current = controller;
      const assistantId = newId();
      const patch = (fields: Partial<ChatEditMessage>) =>
        setMessages((prev) => prev.map((m) => (m.id === assistantId ? { ...m, ...fields } : m)));
      setMessages((prev) => [
        ...prev,
        { id: assistantId, role: 'assistant', content: '', pending: true, steps: [], provider: PROVIDER_LABEL[provider], createdAt: Date.now() },
      ]);

      // Earlier turns go as plain text (with an "[applied actions]" note); this turn's
      // tool calls and results are sent in full on every step of the loop.
      const agentMessages: AgentWireMessage[] = history
        .filter((m) => !m.error && !m.pending)
        .slice(-MAX_SENT_TURNS)
        .map((m) =>
          m.role === 'user'
            ? { role: 'user' as const, content: m.content }
            : {
                role: 'assistant' as const,
                content:
                  (m.content || '') +
                  (m.actions?.length ? `\n[applied actions] ${JSON.stringify(m.actions).slice(0, 1500)}` : ''),
              }
        );
      agentMessages.push({ role: 'user', content });

      const steps: ChatStep[] = [];
      const appliedActions: MagicAction[] = [];
      let editCount = 0;
      let finalReply = '';
      try {
        for (let stepNo = 0; stepNo < MAX_AGENT_STEPS; stepNo++) {
          const ctx = getAgentContext();
          const resp = await fetch('/api/chat-agent', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: controller.signal,
            body: JSON.stringify({
              provider,
              language: lang,
              ollamaModel,
              ollamaBaseUrl,
              timelineBrief: buildTimelineBrief(ctx),
              messages: agentMessages,
            }),
          });
          const data = (await resp.json()) as {
            reply?: string;
            toolCalls?: AgentWireToolCall[];
            providerRaw?: unknown;
            final?: boolean;
            error?: string;
          };
          if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);
          const calls = Array.isArray(data.toolCalls) ? data.toolCalls : [];
          const reply = (data.reply || '').trim();
          agentMessages.push({ role: 'assistant', content: reply, toolCalls: calls.length ? calls : undefined, providerRaw: data.providerRaw });
          if (calls.length === 0) {
            finalReply = reply;
            break;
          }
          if (reply) finalReply = reply;

          for (const call of calls) {
            if (controller.signal.aborted) throw new DOMException('aborted', 'AbortError');
            const label = describeToolCall(call.name, call.args, tr);
            steps.push({ label, status: 'running' });
            patch({ steps: [...steps] });
            const result = await executeTool(call);
            if (call.name === 'edit_timeline' && result.appliedCount) {
              editCount += 1;
              appliedActions.push(...(result.appliedActions as MagicAction[]));
            }
            steps[steps.length - 1] = {
              label,
              status: result.error || (result.errors as string[] | undefined)?.length ? 'warn' : 'done',
              detail: summarizeResult(call.name, result, tr),
            };
            patch({ steps: [...steps], actions: appliedActions.length ? [...appliedActions] : undefined, editCount });
            const { appliedActions: _omit, ...forModel } = result;
            agentMessages.push({
              role: 'tool',
              toolCallId: call.id,
              name: call.name,
              content: JSON.stringify(forModel).slice(0, 14000),
            });
          }
          if (data.final) break;
          if (stepNo === MAX_AGENT_STEPS - 1 && !finalReply) {
            finalReply = tr
              ? 'Adım sınırına ulaştım. Yaptıklarım yukarıda, devam etmemi istersen söyle.'
              : 'I hit the step limit. What I did is listed above; tell me to continue if needed.';
          }
        }
        let checkpointDiff: string | undefined;
        if (editCount > 0 || appliedActions.length > 0) {
          checkpointsRef.current.set(assistantId, turnBeforeProject);
          checkpointDiff = formatCheckpointDiff(turnBeforeProject, getAgentContext().project, tr);
        }
        patch({
          pending: false,
          checkpointDiff,
          content:
            finalReply ||
            (editCount ? (tr ? 'Değişiklikleri uyguladım.' : 'Applied the changes.') : tr ? 'Tamam.' : 'Done.'),
        });
      } catch (err: unknown) {
        if ((err as { name?: string })?.name === 'AbortError') {
          patch({ pending: false, content: finalReply || (tr ? 'Durduruldu.' : 'Stopped.') });
          return;
        }
        const errText = err instanceof Error ? err.message : String(err);
        if (engineMode === 'hybrid' && steps.length === 0) {
          setMessages((prev) => prev.filter((m) => m.id !== assistantId));
          await runLocal(
            tr
              ? `AI servisine şu an ulaşılamadı (${errText}). Yerel motorla devam ediyorum:`
              : `AI service unavailable (${errText}). Continuing with local engine:`
          );
          return;
        }
        patch({ pending: false, error: errText });
      } finally {
        setBusy(false);
        abortRef.current = null;
      }
    },
    [busy, engineMode, executeTool, getAgentContext, lang, ollamaBaseUrl, ollamaModel, onRunLocal, provider, tr]
  );

  useEffect(() => {
    if (!inbox || busy || handledInbox.has(inbox.id)) return;
    handledInbox.add(inbox.id);
    void send(inbox.text, undefined, inbox.local);
  }, [inbox, busy, send]);

  const recipes = useMemo(
    () => (recipeCategory === 'all' ? PROMPT_RECIPES : PROMPT_RECIPES.filter((r) => r.category === recipeCategory)),
    [recipeCategory]
  );

  // Atomic 1-click rollback using pre-turn checkpoint when available; falls back to sequential Undo.
  const undoTurn = useCallback(
    async (m: ChatEditMessage) => {
      const checkpoint = checkpointsRef.current.get(m.id);
      if (checkpoint && onRestoreCheckpoint) {
        onRestoreCheckpoint(checkpoint);
        checkpointsRef.current.delete(m.id);
      } else {
        const n = Math.max(1, m.editCount ?? 1);
        for (let i = 0; i < n; i++) {
          onUndo();
          await new Promise((r) => setTimeout(r, 30));
        }
      }
      setMessages((prev) =>
        prev.map((x) =>
          x.id === m.id ? { ...x, actions: undefined, editCount: 0, rolledBack: true } : x
        )
      );
    },
    [onRestoreCheckpoint, onUndo]
  );

  const retryLast = useCallback(() => {
    const list = messagesRef.current;
    let idx = list.length - 1;
    while (idx >= 0 && list[idx].role !== 'user') idx--;
    if (idx < 0) return;
    void send(list[idx].content, list.slice(0, idx));
  }, [send]);

  const newChat = useCallback(() => {
    abortRef.current?.abort();
    setMessages([]);
    setInput('');
  }, []);

  const toggleMic = useCallback(() => {
    if (listening) {
      recRef.current?.stop();
      return;
    }
    const Rec = getSpeechRecognition();
    if (!Rec) return;
    const rec = new Rec();
    rec.lang = tr ? 'tr-TR' : 'en-US';
    rec.interimResults = true;
    rec.continuous = false;
    let finalText = '';
    rec.onresult = (ev) => {
      let interim = '';
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const r = ev.results[i];
        if (r.isFinal) finalText += r[0].transcript;
        else interim += r[0].transcript;
      }
      setInput((finalText + interim).trim());
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => {
      setListening(false);
      recRef.current = null;
      // Speaking is a full turn: send what was heard.
      if (finalText.trim()) void send(finalText);
    };
    recRef.current = rec;
    setListening(true);
    rec.start();
  }, [listening, send, tr]);

  const suggestions = tr
    ? [
        'Videoyu 9:16 dikey yap ve sessizlikleri kes',
        'Başa büyük sarı "YAZ KAMPI 2026" başlığı ekle',
        'İlk 3 saniyeye siyah solid koy, üstüne beyaz yazı yaz',
        'Tüm kliplere sinematik renk ver ve geçişleri yumuşat',
      ]
    : [
        'Make it 9:16 vertical and cut the silences',
        'Add a big yellow "SUMMER CAMP 2026" title at the start',
        'Put a black solid on the first 3 seconds with white text on it',
        'Give all clips a cinematic grade and smooth transitions',
      ];

  return (
    <div className="flex-1 min-h-0 flex flex-col" data-testid="chat-edit-panel">
      <div className="relative z-30 flex items-center justify-between gap-2 px-3 py-2 border-b border-cc-border">
        <div className="flex items-center gap-1.5 min-w-0">
          <Sparkles className="w-3.5 h-3.5 text-cc-accent-ink shrink-0" />
          <span className="text-[12px] font-semibold text-cc-text truncate">
            {tr ? 'AI Kurgu' : 'AI Edit'}
          </span>
          <button
            type="button"
            onClick={onOpenAiSettings}
            className="flex items-center gap-1 text-[10px] text-cc-muted hover:text-cc-text px-1.5 py-0.5 rounded-md border border-cc-border"
            title={tr ? 'Yapay zekâ sağlayıcısını değiştir' : 'Change AI provider'}
          >
            {engineMode === 'local' ? (tr ? 'Yerel motor' : 'Local engine') : PROVIDER_LABEL[provider]}
            <Settings className="w-3 h-3" />
          </button>
        </div>
        <div className="flex items-center gap-2">
        <div className="relative group" ref={semanticMenuRef}>
          <button
            type="button"
            data-testid="semantic-status"
            onClick={() => setShowSemanticMenu((v) => !v)}
            aria-label={semanticLabel(semantic, tr)}
            className={`relative flex items-center justify-center gap-1 h-6 ${
              semantic.status === 'downloading' || semantic.status === 'indexing' ? 'px-1.5' : 'w-6'
            } rounded-md border transition-colors ${
              semantic.status === 'ready'
                ? 'text-cc-success border-cc-success/45 bg-cc-success/10 hover:bg-cc-success/20'
                : semantic.status === 'downloading' || semantic.status === 'indexing'
                  ? 'text-cc-accent-ink border-cc-accent/45 bg-cc-accent/10'
                  : 'text-cc-danger border-cc-danger/45 bg-cc-danger/10 hover:bg-cc-danger/20'
            }`}
            title={
              semantic.total === 0 && semantic.enabled
                ? tr
                  ? 'Transkript yok'
                  : 'No transcript'
                : semanticLabel(semantic, tr)
            }
          >
            {semantic.status === 'downloading' || semantic.status === 'indexing' ? (
              <>
                <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                <span className="text-[9.5px] font-mono leading-none">
                  {semantic.status === 'downloading' ? `${semantic.progress}%` : `${semantic.indexed}/${semantic.total}`}
                </span>
              </>
            ) : (
              <Brain className="w-3.5 h-3.5 shrink-0" />
            )}
          </button>
          {!showSemanticMenu && (
            <div className="pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity duration-150 absolute left-1/2 -translate-x-1/2 top-full mt-1 px-2 py-1 rounded-md border border-cc-border bg-cc-surface shadow-lg text-[10.5px] font-medium whitespace-nowrap text-cc-text z-50">
              {semantic.total === 0 && semantic.enabled
                ? tr
                  ? 'Transkript yok'
                  : 'No transcript'
                : semantic.status === 'ready'
                  ? tr
                    ? `Anlam indeksi hazır (${semantic.total})`
                    : `Meaning index ready (${semantic.total})`
                  : semanticLabel(semantic, tr)}
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={onOpenTrailerStudio}
          className="text-cc-muted hover:text-cc-text"
          title={tr ? 'Yönetmen & Çoklu Sahne Fragman Stüdyosu' : 'Director & Multi-Scene Studio'}
        >
          <Clapperboard className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={onOpenMcpBridge}
          className="text-cc-muted hover:text-cc-text"
          title={tr ? 'MCP & bashcut otomasyon köprüsü' : 'MCP & bashcut bridge'}
        >
          <Terminal className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={newChat}
          disabled={messages.length === 0 && !busy}
          className="flex items-center gap-1 text-[11px] text-cc-muted hover:text-cc-text disabled:opacity-40"
          title={tr ? 'Yeni sohbet' : 'New chat'}
        >
          <SquarePen className="w-3.5 h-3.5" />
          {tr ? 'Yeni' : 'New'}
        </button>
        </div>
        {showSemanticMenu && (
          <div
            ref={semanticPopoverRef}
            className="absolute left-2 right-2 top-full mt-1.5 rounded-xl border border-cc-border bg-cc-surface shadow-xl p-3 z-50 space-y-2.5 text-[11.5px] max-h-[calc(100vh-140px)] overflow-y-auto"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-semibold text-cc-text">
                <Brain className="w-3.5 h-3.5 text-cc-accent-ink" />
                <span>{tr ? 'Anlam İndeksi' : 'Meaning Index'}</span>
              </div>
              <span
                className={`text-[10px] font-medium px-1.5 py-0.5 rounded-md border ${
                  semantic.status === 'ready'
                    ? 'text-cc-success border-cc-success/40 bg-cc-success/10'
                    : semantic.status === 'error'
                      ? 'text-cc-danger border-cc-danger/40 bg-cc-danger/10'
                      : 'text-cc-muted border-cc-border bg-cc-subtle'
                }`}
              >
                {semanticLabel(semantic, tr)}
              </span>
            </div>

            <p className="text-[11px] text-cc-muted leading-relaxed">
              {tr
                ? 'Videonun transkriptini ve sahnelerini cihazında indeksler; "Sagrada Familia ile ilgili yerlerden kısa video yap" gibi konuya dayalı kesimleri mümkün kılar.'
                : 'Indexes your transcript and scenes on-device so you can cut clips by topic or meaning (e.g. "make a short video about Sagrada Familia").'}
            </p>

            {(semantic.status === 'downloading' || semantic.status === 'indexing') && (
              <div className="space-y-1">
                <div className="flex justify-between text-[10.5px] text-cc-muted">
                  <span>
                    {semantic.status === 'downloading'
                      ? tr
                        ? 'Model indiriliyor (~120 MB, tek sefer)'
                        : 'Downloading model (~120 MB, once)'
                      : tr
                        ? 'Transkript indeksleniyor…'
                        : 'Indexing transcript…'}
                  </span>
                  <span className="font-mono">
                    {semantic.status === 'downloading'
                      ? `${semantic.progress}%`
                      : `${semantic.indexed}/${semantic.total}`}
                  </span>
                </div>
                <div className="h-1.5 w-full rounded-full bg-cc-subtle overflow-hidden">
                  <div
                    className="h-full bg-cc-accent transition-all duration-300"
                    style={{
                      width: `${
                        semantic.status === 'downloading'
                          ? Math.max(4, Math.min(100, semantic.progress))
                          : semantic.total > 0
                            ? Math.max(6, Math.round((semantic.indexed / semantic.total) * 100))
                            : 10
                      }%`,
                    }}
                  />
                </div>
              </div>
            )}

            {semantic.total === 0 && semantic.enabled && (
              <div className="rounded-lg border border-cc-border bg-cc-subtle/70 p-2 text-[11px] text-cc-muted">
                {tr
                  ? 'İndeksleme otomatik başlar ama önce videonun konuşmaları yazıya dökülmeli (Transkript).'
                  : 'Indexing starts automatically once your video has a transcript.'}
              </div>
            )}

            {semantic.error && (
              <div className="rounded-lg border border-cc-danger/40 bg-cc-danger/10 p-2 text-[10.5px] text-cc-danger break-words">
                {semantic.error}
              </div>
            )}

            <div className="flex flex-col gap-1.5 pt-0.5">
              {semantic.total === 0 ? (
                <button
                  type="button"
                  disabled={transcribingFromMenu || busy}
                  onClick={async () => {
                    const ctx = getAgentContext();
                    const hasMedia =
                      ctx.assets.some((a) => a.type === 'video' || a.type === 'audio') ||
                      ctx.project.clips.some((c) => c.type === 'video' || c.type === 'audio');
                    if (!hasMedia) return;
                    setTranscribingFromMenu(true);
                    setShowSemanticMenu(false);
                    try {
                      await onApplyActions([
                        { type: 'transcribe_media', transcriptionLang: 'auto', showCaptions: true },
                      ]);
                      setTimeout(() => getSemanticIndex().reindexNow(), 300);
                    } finally {
                      setTranscribingFromMenu(false);
                    }
                  }}
                  className="w-full py-1.5 px-2.5 rounded-lg bg-cc-accent text-cc-accent-fg font-medium text-[11px] hover:opacity-90 disabled:opacity-40"
                >
                  {tr ? '1. Transkript Oluştur & İndeksle' : '1. Transcribe & Index Video'}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    getSemanticIndex().reindexNow(semantic.status === 'error');
                  }}
                  className="w-full py-1.5 px-2.5 rounded-lg bg-cc-accent text-cc-accent-fg font-medium text-[11px] hover:opacity-90"
                >
                  {semantic.status === 'ready'
                    ? tr
                      ? 'Yeniden İndeksle'
                      : 'Re-index Now'
                    : tr
                      ? 'Şimdi İndeksle'
                      : 'Index Now'}
                </button>
              )}

              <button
                type="button"
                onClick={() => getSemanticIndex().setEnabled(!semantic.enabled)}
                className="w-full py-1.5 px-2.5 rounded-lg border border-cc-border text-cc-muted hover:text-cc-text hover:bg-cc-hover text-[11px]"
              >
                {semantic.enabled
                  ? tr
                    ? 'Anlam İndeksini Kapat'
                    : 'Turn Off Meaning Index'
                  : tr
                    ? 'Anlam İndeksini Aç'
                    : 'Turn On Meaning Index'}
              </button>
            </div>
          </div>
        )}
      </div>

      <div ref={scrollRef} className="flex-1 min-h-0 overflow-y-auto px-3 py-3 space-y-3">
        {messages.length === 0 && (
          <div className="space-y-2">
            <p className="text-[11.5px] text-cc-muted leading-relaxed">
              {tr
                ? 'Ne yapmak istediğini yaz ya da mikrofona söyle. Kesme, renk, geçiş, yazı, solid, altyazı ve otomatik kurguları sohbet ederek yapabilirsin. Önceki mesajları hatırlarım.'
                : 'Type or say what you want. Cuts, color, transitions, text, solids, captions and auto edits all work through chat, and I remember earlier messages.'}
            </p>
            <button
              type="button"
              onClick={() => setShowRecipes(true)}
              className="flex items-center gap-1 text-[11px] text-cc-accent-ink hover:underline"
            >
              <BookOpen className="w-3.5 h-3.5" />
              {tr ? `Hazır kurgu tarifleri (${PROMPT_RECIPES.length})` : `Ready-made recipes (${PROMPT_RECIPES.length})`}
            </button>
            {suggestions.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => void send(s)}
                className="block w-full text-left text-[11.5px] text-cc-text bg-cc-subtle hover:bg-cc-hover border border-cc-border rounded-lg px-2.5 py-2"
              >
                {s}
              </button>
            ))}
          </div>
        )}

        {messages.map((m) =>
          m.role === 'user' ? (
            <div key={m.id} className="group flex justify-end items-center gap-1">
              <button
                type="button"
                disabled={busy}
                onClick={() => void send(m.content)}
                className="opacity-0 group-hover:opacity-100 text-cc-muted hover:text-cc-text disabled:opacity-0"
                title={tr ? 'Bu komutu tekrar gönder' : 'Send this again'}
              >
                <RotateCcw className="w-3 h-3" />
              </button>
              <div className="max-w-[88%] bg-cc-accent-soft text-cc-text text-[12px] leading-relaxed rounded-2xl rounded-br-md px-3 py-2 whitespace-pre-wrap break-words">
                {m.content}
              </div>
            </div>
          ) : (
            <div key={m.id} className="flex flex-col items-start gap-1">
              {m.steps && m.steps.length > 0 && (
                <ol className="w-full max-w-[92%] space-y-0.5 border-l-2 border-cc-border pl-2" data-testid="agent-steps">
                  {m.steps.map((st, i) => (
                    <li key={`${m.id}_s${i}`} className="flex items-center gap-1.5 text-[10.5px] text-cc-muted">
                      {st.status === 'running' ? (
                        <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                      ) : st.status === 'warn' ? (
                        <AlertTriangle className="w-3 h-3 text-cc-warning shrink-0" />
                      ) : (
                        <Check className="w-3 h-3 text-cc-success shrink-0" />
                      )}
                      <span className="truncate">{st.label}</span>
                      {st.detail && <span className="text-cc-muted/80 truncate">· {st.detail}</span>}
                    </li>
                  ))}
                </ol>
              )}
              {m.error ? (
                <div className="max-w-[92%] flex items-start gap-1.5 text-[11.5px] text-cc-danger bg-cc-danger-soft rounded-xl px-3 py-2">
                  <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                  <span className="break-words">{m.error}</span>
                </div>
              ) : m.content || m.appliedSummary ? (
                <div className="max-w-[92%] space-y-1">
                  {m.content && (
                    <div className="text-[12px] text-cc-text leading-relaxed whitespace-pre-wrap break-words">
                      {m.content}
                    </div>
                  )}
                  {m.appliedSummary && m.appliedSummary.trim() !== (m.content || '').trim() && (
                    <div className="text-[11px] text-cc-muted leading-snug bg-cc-subtle border border-cc-border rounded-lg px-2.5 py-1.5 whitespace-pre-wrap break-words">
                      {m.appliedSummary}
                    </div>
                  )}
                </div>
              ) : null}
              {m.pending && (
                <div className="flex items-center gap-1.5 text-[11px] text-cc-muted">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  {tr ? 'Düşünüyor…' : 'Thinking…'}
                </div>
              )}
              {m.actions && m.actions.length > 0 && (
                <div className="flex flex-wrap items-center gap-1">
                  {m.actions.slice(0, 8).map((a, i) => (
                    <span
                      key={`${m.id}_${i}`}
                      className="text-[9.5px] font-mono text-cc-accent-ink bg-cc-subtle border border-cc-border rounded px-1.5 py-0.5"
                    >
                      {a.type}
                    </span>
                  ))}
                  {m.actions.length > 8 && (
                    <span className="text-[9.5px] text-cc-muted">+{m.actions.length - 8}</span>
                  )}
                </div>
              )}
              <div className="flex flex-wrap items-center gap-2 text-[10px] text-cc-muted">
                {m.provider && <span>{m.provider}</span>}
                {m.checkpointDiff && !m.rolledBack && (
                  <span className="font-mono tabular-nums text-cc-secondary">
                    · {m.checkpointDiff}
                  </span>
                )}
                {m.rolledBack && (
                  <span className="text-cc-muted">
                    · {tr ? 'Geri alındı' : 'Rolled back'}
                  </span>
                )}
                {m.actions &&
                  m.actions.length > 0 &&
                  !m.pending &&
                  (checkpointsRef.current.has(m.id) || m.id === messages[messages.length - 1]?.id) && (
                    <button
                      type="button"
                      onClick={() => void undoTurn(m)}
                      className="flex items-center gap-0.5 text-cc-accent-ink hover:underline"
                    >
                      <Undo2 className="w-3 h-3" />
                      {tr ? 'Bu AI adımını geri al' : 'Undo AI edit'}
                    </button>
                  )}
                {m.error && m.id === messages[messages.length - 1]?.id && (
                  <button type="button" onClick={retryLast} className="flex items-center gap-0.5 hover:text-cc-text">
                    <RotateCcw className="w-3 h-3" />
                    {tr ? 'Tekrar dene' : 'Retry'}
                  </button>
                )}
              </div>
            </div>
          )
        )}

        {busy && !messages[messages.length - 1]?.pending && (
          <div className="flex items-center gap-1.5 text-[11px] text-cc-muted">
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
            {tr ? 'Düşünüyor ve kurguluyor…' : 'Thinking and editing…'}
          </div>
        )}
      </div>

      {showRecipes && (
        <div className="border-t border-cc-border max-h-[45%] min-h-0 flex flex-col">
          <div className="flex items-center gap-1 overflow-x-auto px-2 pt-2 pb-1">
            {PROMPT_RECIPE_CATEGORIES.map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setRecipeCategory(cat.id)}
                className={`text-[10.5px] px-2 py-0.5 rounded-md whitespace-nowrap ${
                  recipeCategory === cat.id
                    ? 'bg-cc-accent-soft text-cc-accent-ink font-semibold'
                    : 'bg-cc-subtle text-cc-muted hover:text-cc-text'
                }`}
              >
                {tr ? cat.tr : cat.en}
              </button>
            ))}
          </div>
          <div className="overflow-y-auto px-2 pb-2 space-y-1">
            {recipes.map((r) => {
              const text = tr ? r.promptTr : r.promptEn;
              return (
                <div key={r.id} className="flex items-stretch gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      setInput(text);
                      setShowRecipes(false);
                      inputRef.current?.focus();
                    }}
                    className="flex-1 min-w-0 text-left bg-cc-subtle hover:bg-cc-hover border border-cc-border rounded-lg px-2 py-1.5"
                    title={tr ? 'Düzenlemek için kutuya aktar' : 'Load into the box to edit'}
                  >
                    <p className="text-[11px] font-semibold text-cc-text truncate">{tr ? r.titleTr : r.titleEn}</p>
                    <p className="text-[10px] text-cc-muted line-clamp-2">{text}</p>
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void send(text)}
                    className="px-2 rounded-lg border border-cc-border text-cc-accent-ink hover:bg-cc-hover disabled:opacity-40"
                    title={tr ? 'Hemen uygula' : 'Run now'}
                  >
                    <Play className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <form
        className="border-t border-cc-border p-2"
        onSubmit={(e) => {
          e.preventDefault();
          void send(input);
        }}
      >
        <div className="flex items-end gap-1.5 bg-cc-canvas border border-cc-border focus-within:border-cc-accent rounded-xl px-2 py-1.5">
          <textarea
            ref={inputRef}
            rows={1}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void send(input);
              }
            }}
            placeholder={
              listening
                ? tr ? 'Dinliyorum…' : 'Listening…'
                : tr ? 'Mesaj yaz… (Enter gönderir, Shift+Enter yeni satır)' : 'Message… (Enter to send, Shift+Enter for newline)'
            }
            className="flex-1 bg-transparent text-[12px] text-cc-text placeholder:text-cc-muted focus:outline-none resize-none leading-relaxed py-1 max-h-40"
          />
          <button
            type="button"
            onClick={() => setShowRecipes((v) => !v)}
            className={`p-1.5 rounded-lg ${showRecipes ? 'text-cc-accent-ink' : 'text-cc-muted hover:text-cc-text'}`}
            title={tr ? 'Hazır kurgu tarifleri' : 'Ready-made recipes'}
          >
            <BookOpen className="w-4 h-4" />
          </button>
          {speechSupported && (
            <button
              type="button"
              onClick={toggleMic}
              disabled={busy}
              className={`p-1.5 rounded-lg ${listening ? 'bg-cc-danger text-white animate-pulse' : 'text-cc-muted hover:text-cc-text'} disabled:opacity-40`}
              title={tr ? 'Sesle komut ver' : 'Speak a command'}
            >
              {listening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
            </button>
          )}
          {busy ? (
            <button
              type="button"
              onClick={() => abortRef.current?.abort()}
              className="p-1.5 rounded-lg bg-cc-cta hover:bg-cc-cta-hover text-cc-cta-text"
              title={tr ? 'Durdur' : 'Stop'}
            >
              <Square className="w-4 h-4" />
            </button>
          ) : (
            <button
              type="submit"
              disabled={!input.trim()}
              className="p-1.5 rounded-lg bg-cc-cta hover:bg-cc-cta-hover text-cc-cta-text disabled:opacity-40"
              title={tr ? 'Gönder' : 'Send'}
            >
              <ArrowUp className="w-4 h-4" />
            </button>
          )}
        </div>
      </form>
    </div>
  );
};
