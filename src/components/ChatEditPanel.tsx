import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUp,
  BookOpen,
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
import { AiProviderId, Language, MagicAction } from '../types/studio';
import { PROMPT_RECIPES, PROMPT_RECIPE_CATEGORIES } from '../engine/promptRecipes';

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
}

interface ChatEditPanelProps {
  lang: Language;
  projectId: string;
  provider: AiProviderId;
  ollamaModel: string;
  ollamaBaseUrl: string;
  /** 'local' = rule-based engine only, 'hybrid' = AI with local fallback, 'gemini' = AI only */
  engineMode: 'hybrid' | 'local' | 'gemini';
  getTimelineSummary: () => Record<string, unknown>;
  onApplyActions: (actions: MagicAction[]) => Promise<string | null>;
  onRunLocal: (text: string) => Promise<{ summary: string; actions: MagicAction[] }>;
  /** A prompt typed somewhere else in the studio, to be sent as the next chat turn */
  inbox: { id: number; text: string; local?: boolean } | null;
  onUndo: () => void;
  onOpenAiSettings: () => void;
  onOpenTrailerStudio: () => void;
  onOpenMcpBridge: () => void;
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
  getTimelineSummary,
  onApplyActions,
  onRunLocal,
  inbox,
  onUndo,
  onOpenAiSettings,
  onOpenTrailerStudio,
  onOpenMcpBridge,
}) => {
  const tr = lang === 'tr';
  const [messages, setMessages] = useState<ChatEditMessage[]>(() => loadMessages(projectId));
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [showRecipes, setShowRecipes] = useState(false);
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

      const localLabel = tr ? 'Yerel motor' : 'Local engine';
      const runLocal = async (note?: string) => {
        const res = await onRunLocal(content);
        const understood = res.actions.length > 0;
        setMessages((prev) => [
          ...prev,
          {
            id: newId(),
            role: 'assistant',
            content:
              (note ? `${note}\n\n` : '') +
              (understood
                ? res.summary
                : tr
                  ? 'Yerel motor bu komutu anlayamadı. AI sağlayıcısını açarsan daha serbest komutlar verebilirsin.'
                  : 'The local engine did not understand this. Turn on an AI provider for free-form commands.'),
            actions: understood ? res.actions : undefined,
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
      try {
        const resp = await fetch('/api/chat-edit', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            provider,
            language: lang,
            ollamaModel,
            ollamaBaseUrl,
            timelineSummary: getTimelineSummary(),
            messages: convo
              .filter((m) => !m.error)
              .slice(-MAX_SENT_TURNS)
              .map((m) => ({ role: m.role, content: m.content, actions: m.actions })),
          }),
        });
        const data = (await resp.json()) as { reply?: string; actions?: MagicAction[]; error?: string };
        if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);
        const actions = Array.isArray(data.actions) ? data.actions : [];
        let appliedSummary: string | null = null;
        if (actions.length > 0) appliedSummary = await onApplyActions(actions);
        setMessages((prev) => [
          ...prev,
          {
            id: newId(),
            role: 'assistant',
            content: data.reply || '',
            actions: actions.length ? actions : undefined,
            appliedSummary,
            provider: PROVIDER_LABEL[provider],
            createdAt: Date.now(),
          },
        ]);
      } catch (err: unknown) {
        if ((err as { name?: string })?.name === 'AbortError') return;
        const errText = err instanceof Error ? err.message : String(err);
        if (engineMode === 'hybrid') {
          await runLocal(
            tr ? `AI'a ulaşılamadı (${errText}), yerel motorla yaptım.` : `AI unavailable (${errText}); used the local engine.`
          );
          return;
        }
        setMessages((prev) => [
          ...prev,
          {
            id: newId(),
            role: 'assistant',
            content: '',
            error: errText,
            provider: PROVIDER_LABEL[provider],
            createdAt: Date.now(),
          },
        ]);
      } finally {
        setBusy(false);
        abortRef.current = null;
      }
    },
    [busy, engineMode, getTimelineSummary, lang, ollamaBaseUrl, ollamaModel, onApplyActions, onRunLocal, provider, tr]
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
      <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-cc-border">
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
              {m.error ? (
                <div className="max-w-[92%] flex items-start gap-1.5 text-[11.5px] text-cc-danger bg-cc-danger-soft rounded-xl px-3 py-2">
                  <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                  <span className="break-words">{m.error}</span>
                </div>
              ) : (
                <div className="max-w-[92%] text-[12px] text-cc-text leading-relaxed whitespace-pre-wrap break-words">
                  {m.content}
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
              <div className="flex items-center gap-2 text-[10px] text-cc-muted">
                {m.provider && <span>{m.provider}</span>}
                {m.actions && m.actions.length > 0 && m.id === messages[messages.length - 1]?.id && (
                  <button type="button" onClick={onUndo} className="flex items-center gap-0.5 hover:text-cc-text">
                    <Undo2 className="w-3 h-3" />
                    {tr ? 'Geri al' : 'Undo'}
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

        {busy && (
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
          <button
            type="submit"
            disabled={!input.trim() || busy}
            className="p-1.5 rounded-lg bg-cc-cta hover:bg-cc-cta-hover text-cc-cta-text disabled:opacity-40"
            title={tr ? 'Gönder' : 'Send'}
          >
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <ArrowUp className="w-4 h-4" />}
          </button>
        </div>
      </form>
    </div>
  );
};
