import React, { useMemo, useRef, useState } from 'react';
import {
  AlignLeft,
  AudioLines,
  ChevronDown,
  ChevronRight,
  Clock,
  Cpu,
  FileUp,
  Filter,
  FolderOpen,
  Languages,
  Loader2,
  Plus,
  RefreshCw,
  Scissors,
  Search,
  Trash2,
  User,
  Users,
  Wand2,
  X,
} from 'lucide-react';
import {
  AccuracyMode,
  CaptionWord,
  FaceIndex,
  Language,
  LocalModelId,
  SpeakerProfile,
  TargetLangCode,
  TranscriptionLangCode,
} from '../types/studio';
import { formatTimecode, formatWordTimestamp } from '../engine/harfiyenEngine';
import {
  formatWhisperEta,
  formatWhisperSpeedXrt,
  type WhisperTelemetry,
} from '../engine/whisperHardware';
import { wordsOfLine } from '../engine/captionRevision';
import {
  groupCaptionWordsIntoPhrases,
  HARFIYEN_MODEL_SPECS,
  SUPPORTED_LANGUAGES,
} from '../engine/localModelCatalog';
import {
  groupTranscriptBySpeaker,
  normalizeSpeakerFilter,
  resolveActiveSpeakerId,
  type SpeakerFilterValue,
} from '../engine/transcriptSpeakers';
import { SpeakerAvatar, SpeakerEqualizer } from './SpeakerAvatar';

interface MediaHarfiyenPanelProps {
  lang: Language;
  hasMedia: boolean;
  captions: CaptionWord[];
  translatedCaptions: CaptionWord[];
  speakers: SpeakerProfile[];
  currentTime: number;
  selectedModel: LocalModelId;
  onSelectModel: (modelId: LocalModelId) => void;
  vadMode?: 'silero' | 'rms';
  onChangeVadMode?: (mode: 'silero' | 'rms') => void;
  accuracyMode: AccuracyMode;
  transcriptionLang: TranscriptionLangCode;
  targetTranslationLang: TargetLangCode;
  onChangeTranscriptionLang: (code: TranscriptionLangCode) => void;
  transcriptionTargetLabel: string;
  transcriptionTargetDuration: number;
  hasInOutRange: boolean;
  isTranscribing: boolean;
  transcribeProgress: number;
  transcribeStage: string;
  transcribeTelemetry?: WhisperTelemetry | null;
  transcribeError: string | null;
  onOpenFilePicker: () => void;
  onImportSrtVtt: (file: File) => void;
  onAlignPastedText: (rawText: string) => void;
  onRunLocalModelTranscribe: () => void;
  onRunGeminiTranscribe: () => void;
  onCancelTranscribe?: () => void;
  /** A GPU worker that can transcribe is online. */
  gpuTranscribeAvailable?: boolean;
  /** That worker can also tell speakers apart. */
  gpuDiarizeAvailable?: boolean;
  onRunGpuTranscribe?: () => void;
  onSeek: (time: number) => void;
  onUpdateWord: (id: string, patch: Partial<CaptionWord>) => void;
  onTogglePhraseCut: (wordIds: string[], cut: boolean) => void;
  onCyclePhraseSpeaker: (wordIds: string[]) => void;
  onDeleteWord: (id: string) => void;
  onUpdateTranslatedWord: (id: string, patch: Partial<CaptionWord>) => void;
  onUpdateTranslatedSegment?: (startTime: number, endTime: number, newText: string) => void;
  onRetranslateSegment?: (segment: {
    startTime: number;
    endTime: number;
    sourceText: string;
    currentTranslation?: string;
  }) => Promise<void>;
  onAddWord: () => void;
  onOpenTextTools: () => void;
  onOpenTranscriptDubbing?: () => void;
  isDubbingTranscript?: boolean;
  isDiarizing?: boolean;
  onRunDiarization?: (speakerCount: number) => void;
  onRenameSpeaker?: (speakerId: string, name: string) => void;
  faceIndex?: FaceIndex;
  embedded?: boolean;
}

interface TranscriptPhraseGroup {
  id: string;
  startTime: number;
  endTime: number;
  speakerId?: string;
  words: CaptionWord[];
  translatedWords: CaptionWord[];
}

function formatShortDuration(sec: number, lang: Language): string {
  const s = Math.max(0, Math.round(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  if (lang === 'tr') {
    if (m === 0) return `${rem} sn`;
    return rem === 0 ? `${m} dk` : `${m} dk ${rem} sn`;
  }
  if (m === 0) return `${rem}s`;
  return rem === 0 ? `${m}m` : `${m}m ${rem}s`;
}

export const MediaHarfiyenPanel: React.FC<MediaHarfiyenPanelProps> = ({
  lang,
  hasMedia,
  captions,
  translatedCaptions,
  speakers,
  currentTime,
  selectedModel,
  onSelectModel,
  vadMode = 'silero',
  onChangeVadMode,
  accuracyMode,
  transcriptionLang,
  targetTranslationLang,
  onChangeTranscriptionLang,
  transcriptionTargetLabel,
  transcriptionTargetDuration,
  hasInOutRange,
  isTranscribing,
  transcribeProgress,
  transcribeStage,
  transcribeTelemetry = null,
  transcribeError,
  onOpenFilePicker,
  onImportSrtVtt,
  onAlignPastedText,
  onRunLocalModelTranscribe,
  onRunGeminiTranscribe,
  onCancelTranscribe,
  gpuTranscribeAvailable = false,
  gpuDiarizeAvailable = false,
  onRunGpuTranscribe,
  onSeek,
  onUpdateWord,
  onTogglePhraseCut,
  onCyclePhraseSpeaker,
  onDeleteWord,
  onUpdateTranslatedWord,
  onUpdateTranslatedSegment,
  onRetranslateSegment,
  onAddWord,
  onOpenTextTools,
  onOpenTranscriptDubbing,
  isDubbingTranscript = false,
  isDiarizing = false,
  onRunDiarization,
  onRenameSpeaker,
  faceIndex,
  embedded = false,
}) => {
  const srtInputRef = useRef<HTMLInputElement>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [textEditMode, setTextEditMode] = useState(false);
  const [alignOpen, setAlignOpen] = useState(false);
  const [alignDraft, setAlignDraft] = useState('');
  const [editingWordId, setEditingWordId] = useState<string | null>(null);
  const [editingTimingId, setEditingTimingId] = useState<string | null>(null);
  const [editingTrId, setEditingTrId] = useState<string | null>(null);
  const [editingTrGroupId, setEditingTrGroupId] = useState<string | null>(null);
  const [editingTrGroupDraft, setEditingTrGroupDraft] = useState('');
  const [retranslatingGroupId, setRetranslatingGroupId] = useState<string | null>(null);
  const [diarizeCount, setDiarizeCount] = useState<number>(0);
  const [editingSpeakerId, setEditingSpeakerId] = useState<string | null>(null);
  const [speakerFilter, setSpeakerFilter] = useState<SpeakerFilterValue>('all');
  const [collapsedSpeakerSections, setCollapsedSpeakerSections] = useState<Record<string, boolean>>({});

  const sourceBadge =
    transcriptionLang === 'auto' ? (lang === 'tr' ? 'OTO' : 'AUTO') : transcriptionLang.toUpperCase();
  const activeModelSpec = HARFIYEN_MODEL_SPECS.find((m) => m.id === selectedModel);
  const censoredCount = captions.filter((w) => w.censored).length;
  const cutCount = captions.filter((w) => w.cut).length;

  const speakerMap = useMemo(
    () => new Map(speakers.map((s) => [s.id, s])),
    [speakers]
  );

  const speakerWordCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const w of captions) {
      if (!w.cut && w.speakerId) {
        counts.set(w.speakerId, (counts.get(w.speakerId) ?? 0) + 1);
      }
    }
    return counts;
  }, [captions]);

  const normQuery = searchQuery.trim().toLocaleLowerCase('tr-TR');

  // Group captions into readable Harfiyen phrase blocks with speaker boundaries & simultaneous translation
  const phraseGroups = useMemo<TranscriptPhraseGroup[]>(() => {
    if (captions.length === 0) return [];
    const sorted = [...captions].sort((a, b) => a.startTime - b.startTime);
    const filtered = normQuery
      ? sorted.filter((w) => w.text.toLocaleLowerCase('tr-TR').includes(normQuery))
      : sorted;

    const lines = groupCaptionWordsIntoPhrases(captions);
    const groups: TranscriptPhraseGroup[] = [];
    let current: CaptionWord[] = [];

    const flush = () => {
      if (current.length === 0) return;
      const gStart = current[0].startTime;
      const gEnd = current[current.length - 1].endTime;
      const matchedTr = wordsOfLine(translatedCaptions, gStart, gEnd, lines);
      groups.push({
        id: current[0].id,
        startTime: gStart,
        endTime: gEnd,
        speakerId: current[0].speakerId,
        words: current,
        translatedWords: matchedTr,
      });
      current = [];
    };

    for (let i = 0; i < filtered.length; i++) {
      const w = filtered[i];
      const prev = current[current.length - 1];
      const gap = prev ? w.startTime - prev.endTime : 0;
      const prevEndedSentence = prev ? /[.!?]$/.test(prev.text.trim()) : false;
      const speakerChanged = prev && w.speakerId && prev.speakerId && w.speakerId !== prev.speakerId;

      if (
        current.length > 0 &&
        (gap > 0.65 || prevEndedSentence || speakerChanged || current.length >= 6)
      ) {
        flush();
      }
      current.push(w);
    }
    flush();
    return groups;
  }, [captions, translatedCaptions, normQuery]);

  const activeSpeakerId = useMemo(
    () => resolveActiveSpeakerId(captions, currentTime, phraseGroups),
    [captions, currentTime, phraseGroups]
  );

  const { speakerLineCounts, unassignedLineCount } = useMemo(() => {
    const counts = new Map<string, number>();
    let unassigned = 0;
    for (const g of phraseGroups) {
      if (g.speakerId && speakerMap.has(g.speakerId)) {
        counts.set(g.speakerId, (counts.get(g.speakerId) ?? 0) + 1);
      } else {
        unassigned += 1;
      }
    }
    return { speakerLineCounts: counts, unassignedLineCount: unassigned };
  }, [phraseGroups, speakerMap]);

  const effectiveSpeakerFilter = useMemo(
    () => normalizeSpeakerFilter(speakerFilter, speakers, unassignedLineCount > 0),
    [speakerFilter, speakers, unassignedLineCount]
  );

  const speakerSections = useMemo(
    () =>
      effectiveSpeakerFilter === 'all'
        ? []
        : groupTranscriptBySpeaker(phraseGroups, speakers, effectiveSpeakerFilter),
    [phraseGroups, speakers, effectiveSpeakerFilter]
  );

  const handlePrimaryTranscribe = () => {
    if (selectedModel === 'gemini') {
      onRunGeminiTranscribe();
    } else {
      onRunLocalModelTranscribe();
    }
  };

  return (
    <aside
      className={
        embedded
          ? 'w-full flex-1 bg-cc-surface flex flex-col min-h-0 select-none'
          : 'w-[312px] shrink-0 bg-cc-surface border-r border-cc-border flex flex-col min-h-0 select-none'
      }
    >
      {/* Hidden SRT / VTT Importer (UTF-8 + Windows-1254) */}
      <input
        ref={srtInputRef}
        type="file"
        accept=".srt,.vtt"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) {
            onImportSrtVtt(f);
            e.target.value = '';
          }
        }}
      />

      {/* Pure Harfiyen Top Header: "Transkript [TR]" */}
      <div className="px-3.5 py-2.5 border-b border-cc-border flex items-center justify-between gap-1.5 shrink-0">
        <div className="flex items-center gap-1.5 min-w-0">
          <h2 className="text-[13px] font-semibold tracking-tight text-cc-text truncate">
            {lang === 'tr' ? 'Transkript' : 'Transcript'}
          </h2>
          <span className="text-[10px] font-mono text-cc-muted shrink-0">{sourceBadge}</span>
          {translatedCaptions.length > 0 && (
            <span className="text-[10px] font-mono text-cc-accent-ink shrink-0">
              → {targetTranslationLang.toUpperCase()}
            </span>
          )}
        </div>

        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            onClick={() => srtInputRef.current?.click()}
            title={lang === 'tr' ? 'SRT / VTT Altyazı Aç' : 'Open SRT / VTT'}
            className="p-1 text-cc-muted hover:text-cc-text hover:bg-cc-subtle rounded transition-colors"
          >
            <FileUp className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => setAlignOpen((v) => !v)}
            title={lang === 'tr' ? 'Metni Sese Hizala' : 'Align Script to Audio'}
            className={`p-1 rounded transition-colors ${
              alignOpen
                ? 'bg-cc-hover text-cc-accent-ink'
                : 'text-cc-muted hover:text-cc-text hover:bg-cc-subtle'
            }`}
          >
            <AlignLeft className="w-3.5 h-3.5" />
          </button>

          {captions.length > 0 && (
            <>
              {onOpenTranscriptDubbing && (
                <button
                  type="button"
                  onClick={onOpenTranscriptDubbing}
                  title={
                    lang === 'tr'
                      ? 'Tüm Transkripti Dublajla (Zaman Hizalı AI Dublaj)'
                      : 'Dub Full Transcript (Time-Aligned AI Dubbing)'
                  }
                  className={`p-1 rounded transition-colors ${
                    isDubbingTranscript
                      ? 'bg-[#2563EB] text-white animate-pulse'
                      : 'text-amber-600 dark:text-amber-400 hover:text-cc-text hover:bg-cc-subtle'
                  }`}
                >
                  <AudioLines className="w-3.5 h-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={() => setTextEditMode((v) => !v)}
                title={
                  lang === 'tr'
                    ? 'Metinden Kurgu Modu (tıklanan kelimeler videodan kesilir)'
                    : 'Text-Based Edit Mode (click words to cut from video)'
                }
                className={`p-1 rounded transition-colors ${
                  textEditMode
                    ? 'bg-[#E5A93C] text-[#09090B]'
                    : 'text-cc-muted hover:text-cc-text hover:bg-cc-subtle'
                }`}
              >
                <Scissors className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setSearchOpen((v) => !v);
                  if (searchOpen) setSearchQuery('');
                }}
                title={lang === 'tr' ? 'Transkriptte ara' : 'Search transcript'}
                className={`p-1 rounded transition-colors ${
                  searchOpen
                    ? 'bg-cc-hover text-amber-600 dark:text-amber-400'
                    : 'text-cc-muted hover:text-cc-text hover:bg-cc-subtle'
                }`}
              >
                <Search className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={onAddWord}
                title={lang === 'tr' ? 'Oynatma kafasına kelime ekle' : 'Add word at playhead'}
                className="p-1 text-cc-muted hover:text-cc-text hover:bg-cc-subtle rounded transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={isTranscribing}
                onClick={handlePrimaryTranscribe}
                title={lang === 'tr' ? 'Yeniden yazıya dök' : 'Re-transcribe'}
                className="p-1 text-cc-muted hover:text-cc-text hover:bg-cc-subtle disabled:opacity-40 rounded transition-colors"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${isTranscribing ? 'animate-spin text-cc-accent-ink' : ''}`}
                />
              </button>
            </>
          )}
        </div>
      </div>

      {/* Harfiyen Inline "Metni Sese Hizala" Drawer */}
      {alignOpen && (
        <div className="p-3 border-b border-cc-border bg-cc-surface space-y-2 shrink-0">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold text-cc-text">
              {lang === 'tr' ? 'Metni Sese Hizala' : 'Align Script to Audio'}
            </span>
            <button
              type="button"
              onClick={() => setAlignOpen(false)}
              className="text-cc-muted hover:text-cc-text"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <p className="text-[10px] text-cc-muted leading-snug">
            {lang === 'tr'
              ? 'Şarkı sözü, konuşma metni veya şiiri yapıştır. [Nakarat] başlıkları atlanır; kelimeler döküm zamanlarına hizalanır.'
              : 'Paste lyrics or speech script. [Chorus] tags are skipped; words align to transcript timestamps.'}
          </p>
          <textarea
            rows={4}
            value={alignDraft}
            onChange={(e) => setAlignDraft(e.target.value)}
            placeholder={lang === 'tr' ? 'Doğru metni buraya yapıştırın...' : 'Paste exact script here...'}
            className="w-full bg-cc-surface border border-cc-strong focus:border-[#3B82F6] rounded p-2 text-xs text-cc-text placeholder:text-cc-muted focus:outline-none resize-none"
          />
          <button
            type="button"
            disabled={!alignDraft.trim()}
            onClick={() => {
              onAlignPastedText(alignDraft);
              setAlignDraft('');
              setAlignOpen(false);
            }}
            className="clipcut-primary-btn w-full py-1.5 text-xs font-semibold bg-[#2563EB] hover:bg-[#3B82F6] disabled:opacity-45 text-white rounded transition-colors"
          >
            {lang === 'tr' ? 'Zamanlara Hizala' : 'Align to Timestamps'}
          </button>
        </div>
      )}

      {/* Optional inline search bar when populated */}
      {searchOpen && captions.length > 0 && (
        <div className="px-3 py-2 border-b border-cc-border flex items-center gap-1.5 shrink-0">
          <Search className="w-3.5 h-3.5 text-cc-muted shrink-0" />
          <input
            autoFocus
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={lang === 'tr' ? 'Kelime ara...' : 'Filter words...'}
            className="flex-1 min-w-0 bg-cc-surface border border-cc-strong focus:border-[#3B82F6] rounded px-2 py-1 text-xs text-cc-text placeholder:text-cc-muted focus:outline-none"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="p-1 text-cc-muted hover:text-cc-text"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>
      )}

      {/* EMPTY / READY STATE — Harfiyen Faithful Clean Flow */}
      {captions.length === 0 ? (
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          <p className="text-[12px] text-cc-muted leading-relaxed">
            {lang === 'tr'
              ? 'Yazıya dökmeden önce istersen kadrajı ayarla ve kullanacağın bölümü seç: zaman çizelgesindeki I ve O tuşlarıyla aralığı işaretle. Yalnızca seçili bölüm dökülür.'
              : 'Before transcribing, adjust framing or mark an In/Out range (I / O keys on the timeline). Only the selected section is transcribed.'}
          </p>

          {/* Active File / Range Summary */}
          <div className="text-[11px] text-cc-muted space-y-1">
            {hasMedia && transcriptionTargetLabel ? (
              <>
                <p className="font-medium text-cc-secondary truncate" title={transcriptionTargetLabel}>
                  {transcriptionTargetLabel}
                </p>
                <p className="font-mono tabular-nums">
                  {hasInOutRange
                    ? lang === 'tr'
                      ? `Seçili bölüm, ${formatShortDuration(transcriptionTargetDuration, lang)}`
                      : `Selected range, ${formatShortDuration(transcriptionTargetDuration, lang)}`
                    : lang === 'tr'
                      ? `Dosyanın tamamı, ${formatShortDuration(transcriptionTargetDuration, lang)}`
                      : `Full file, ${formatShortDuration(transcriptionTargetDuration, lang)}`}
                </p>
              </>
            ) : (
              <div className="p-3 rounded-md border border-dashed border-cc-strong bg-cc-surface space-y-2">
                <p className="text-[11px] text-cc-muted">
                  {lang === 'tr'
                    ? 'Henüz video veya ses dosyası yüklenmedi.'
                    : 'No video or audio file loaded yet.'}
                </p>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={onOpenFilePicker}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium bg-cc-subtle hover:bg-cc-hover border border-cc-strong text-cc-text rounded transition-colors"
                  >
                    <FolderOpen className="w-3.5 h-3.5 text-cc-accent-ink" />
                    {lang === 'tr' ? 'Dosya aç' : 'Open file'}
                  </button>
                  <button
                    type="button"
                    onClick={() => srtInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium bg-cc-subtle hover:bg-cc-hover border border-cc-strong text-cc-secondary rounded transition-colors"
                  >
                    <FileUp className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                    SRT/VTT
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* ClipCut Source Language Selector ("Videodaki dil") */}
          <div className="flex items-center justify-between gap-2.5">
            <label
              htmlFor="clipcut-video-lang"
              className="text-xs text-cc-muted whitespace-nowrap shrink-0"
            >
              {lang === 'tr' ? 'Videodaki dil' : 'Video language'}
            </label>
            <select
              id="clipcut-video-lang"
              value={transcriptionLang}
              onChange={(e) => onChangeTranscriptionLang(e.target.value as TranscriptionLangCode)}
              className="flex-1 min-w-0 bg-cc-surface border border-cc-strong focus:border-[#3B82F6] rounded-md px-2.5 py-1.5 text-xs text-cc-text focus:outline-none"
            >
              <option value="auto">
                {lang === 'tr' ? 'Otomatik Algıla' : 'Auto Detect'}
              </option>
              {SUPPORTED_LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>
                  {lang === 'tr' ? l.labelTr : l.labelEn}
                </option>
              ))}
            </select>
          </div>

          {/* Whisper / ASR Model Selector */}
          <div className="flex items-center justify-between gap-2.5">
            <label
              htmlFor="clipcut-whisper-model"
              className="text-xs text-cc-muted whitespace-nowrap shrink-0"
            >
              {lang === 'tr' ? 'Whisper modeli' : 'Whisper model'}
            </label>
            <select
              id="clipcut-whisper-model"
              value={selectedModel}
              onChange={(e) => onSelectModel(e.target.value as LocalModelId)}
              className="flex-1 min-w-0 bg-cc-surface border border-cc-strong focus:border-[#E5A93C] rounded-md px-2.5 py-1.5 text-xs text-cc-text focus:outline-none"
            >
              {HARFIYEN_MODEL_SPECS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name} ({m.sizeLabel})
                </option>
              ))}
            </select>
          </div>

          {selectedModel !== 'gemini' && onChangeVadMode && (
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="text-cc-muted truncate">
                {lang === 'tr' ? 'Konuşma filtresi' : 'Speech filter'}
              </span>
              <div className="flex items-center bg-cc-subtle border border-cc-border rounded p-0.5 shrink-0">
                {(
                  [
                    {
                      id: 'silero' as const,
                      labelTr: 'Silero VAD',
                      labelEn: 'Silero VAD',
                      titleTr: 'Stadyum ve kalabalık gürültüsünü eleyen yapay zeka konuşma filtresi (otomatik RMS geri dönüşlü)',
                      titleEn: 'Neural speech filter that rejects stadium/crowd noise (with automatic RMS fallback)',
                    },
                    {
                      id: 'rms' as const,
                      labelTr: 'Hızlı RMS',
                      labelEn: 'Fast RMS',
                      titleTr: 'İndirme gerektirmeyen hızlı enerji tabanlı konuşma filtresi',
                      titleEn: 'Zero-download fast energy-based speech filter',
                    },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={isTranscribing}
                    onClick={() => onChangeVadMode(opt.id)}
                    title={lang === 'tr' ? opt.titleTr : opt.titleEn}
                    className={`px-2 py-0.5 text-[10px] font-medium rounded transition-colors whitespace-nowrap disabled:opacity-50 ${
                      vadMode === opt.id
                        ? 'bg-cc-hover text-cc-text'
                        : 'text-cc-muted hover:text-cc-text'
                    }`}
                  >
                    {lang === 'tr' ? opt.labelTr : opt.labelEn}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Primary ClipCut Action Button ("Yazıya dök") */}
          <div className="space-y-2 pt-0.5 min-w-0 max-w-full">
            <button
              type="button"
              disabled={isTranscribing || !hasMedia}
              onClick={handlePrimaryTranscribe}
              title={
                isTranscribing
                  ? `${Math.min(100, Math.max(0, Math.round(transcribeProgress)))}% · ${transcribeStage}`
                  : undefined
              }
              className="clipcut-primary-btn w-full max-w-full overflow-hidden flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold bg-[#2563EB] hover:bg-[#3B82F6] disabled:opacity-45 text-white rounded-md transition-colors shadow-sm"
            >
              {selectedModel === 'gemini' ? (
                <Wand2 className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <Cpu className="w-3.5 h-3.5 shrink-0" />
              )}
              <span className="truncate min-w-0">
                {isTranscribing
                  ? `${Math.min(100, Math.max(0, Math.round(transcribeProgress)))}% · ${transcribeStage || (lang === 'tr' ? 'İşleniyor...' : 'Processing...')}`
                  : lang === 'tr'
                    ? 'Yazıya dök'
                    : 'Transcribe'}
              </span>
            </button>

            <div className="flex items-center justify-between text-[10px] text-cc-muted min-w-0">
              <span className="font-mono truncate min-w-0">
                {activeModelSpec?.name ?? selectedModel} · {accuracyMode}
              </span>
              {selectedModel !== 'gemini' && hasMedia && (
                <button
                  type="button"
                  disabled={isTranscribing}
                  onClick={onRunGeminiTranscribe}
                  className="text-cc-accent-ink hover:underline whitespace-nowrap shrink-0 ml-2"
                >
                  {lang === 'tr' ? 'Gemini AI ile' : 'Use Gemini AI'}
                </button>
              )}
            </div>
            {gpuTranscribeAvailable && hasMedia && onRunGpuTranscribe && (
              <button
                type="button"
                disabled={isTranscribing}
                onClick={onRunGpuTranscribe}
                title={
                  lang === 'tr'
                    ? 'Sesi GPU sunucusuna gönderir: WhisperX kelime zamanları' + (gpuDiarizeAvailable ? ' ve konuşmacı ayrımı' : '')
                    : 'Sends the audio to the GPU server: WhisperX word timings' + (gpuDiarizeAvailable ? ' and speakers' : '')
                }
                className="w-full text-[11px] text-cc-accent-ink hover:underline text-left disabled:opacity-50"
              >
                {lang === 'tr'
                  ? `GPU sunucusunda deşifre et${gpuDiarizeAvailable ? ' (+ konuşmacılar)' : ''}`
                  : `Transcribe on the GPU server${gpuDiarizeAvailable ? ' (+ speakers)' : ''}`}
              </button>
            )}
          </div>

          {isTranscribing && (
            <div className="space-y-1.5 min-w-0 max-w-full overflow-hidden">
              <div className="flex items-center gap-2">
                <div className="flex-1 h-1.5 bg-cc-subtle rounded-full overflow-hidden">
                  <div
                    className="h-full bg-[#3B82F6] transition-all duration-150"
                    style={{ width: `${Math.min(100, Math.max(4, transcribeProgress))}%` }}
                  />
                </div>
                {onCancelTranscribe && (
                  <button
                    type="button"
                    onClick={onCancelTranscribe}
                    className="shrink-0 px-2 py-0.5 text-[10px] font-medium rounded border border-[#E5484D]/45 text-rose-700 dark:text-rose-300 bg-[#E5484D]/10 hover:bg-[#E5484D]/20 transition-colors"
                  >
                    {lang === 'tr' ? 'Durdur' : 'Stop'}
                  </button>
                )}
              </div>
              <p className="text-[11px] text-cc-muted leading-snug break-words line-clamp-2">
                {transcribeStage}
              </p>
              {transcribeTelemetry && (
                <div className="rounded-md border border-cc-border bg-cc-subtle/60 px-2.5 py-2 space-y-1 text-[10px] font-mono text-cc-muted">
                  <div className="flex items-center justify-between gap-2 min-w-0">
                    <span className="truncate font-semibold text-cc-text">
                      {transcribeTelemetry.hardwareTierLabel}
                    </span>
                    <span className="shrink-0 text-cc-accent-ink">
                      {transcribeTelemetry.dtypeLabel}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 tabular-nums">
                    <span className="truncate">
                      {transcribeTelemetry.device === 'webgpu'
                        ? `WebGPU${transcribeTelemetry.gpuLabel ? ` (${transcribeTelemetry.gpuLabel})` : ''} · batch:${transcribeTelemetry.batchSize}${transcribeTelemetry.batchAutoTuned ? ' tuned' : transcribeTelemetry.batchBackoff ? ' auto' : ''}`
                        : `WASM${transcribeTelemetry.fallbackUsed ? ' (fallback)' : ''} · ${transcribeTelemetry.activeWorkers}/${transcribeTelemetry.workerCount}w · ${transcribeTelemetry.cpuCores}c${transcribeTelemetry.wasmThreadsPerWorker > 1 ? ` ×${transcribeTelemetry.wasmThreadsPerWorker}T` : ''}`}
                      {transcribeTelemetry.resumedSegments && transcribeTelemetry.resumedSegments > 0
                        ? ` · +${transcribeTelemetry.resumedSegments} ${lang === 'tr' ? 'kayıt' : 'resumed'}`
                        : ''}
                    </span>
                    <span>
                      {transcribeTelemetry.segmentsDone}/{transcribeTelemetry.segmentsTotal} ·{' '}
                      {formatWhisperSpeedXrt(transcribeTelemetry.speedXrt)} ·{' '}
                      {lang === 'tr' ? 'Kalan' : 'ETA'}{' '}
                      {formatWhisperEta(transcribeTelemetry.etaSec, lang)}
                    </span>
                  </div>
                </div>
              )}
            </div>
          )}

          {transcribeError && (
            <p className="text-[11px] text-rose-700 dark:text-rose-300 bg-[#E5484D]/10 border border-[#E5484D]/35 rounded-md px-2.5 py-2 leading-snug">
              {transcribeError}
            </p>
          )}
        </div>
      ) : (
        /* POPULATED TRANSCRIPT VIEW — Text-Edit Mode, Speakers, Precision Timing + Simultaneous Translation */
        <div className="flex-1 flex flex-col min-h-0">
          {/* Compact Status Bar */}
          <div className="px-3.5 py-2 border-b border-cc-border flex items-center justify-between gap-2 text-[11px] text-cc-muted shrink-0">
            <div className="flex items-center gap-1.5 font-mono tabular-nums truncate">
              <span className="text-cc-secondary font-medium">
                {captions.length} {lang === 'tr' ? 'kelime' : 'words'}
              </span>
              {cutCount > 0 && (
                <>
                  <span>·</span>
                  <span className="text-amber-600 dark:text-amber-400">{cutCount} {lang === 'tr' ? 'kesik' : 'cut'}</span>
                </>
              )}
              {censoredCount > 0 && (
                <>
                  <span>·</span>
                  <span className="text-rose-700 dark:text-rose-300">{censoredCount} BIP</span>
                </>
              )}
            </div>
            <button
              type="button"
              onClick={onOpenTextTools}
              className="flex items-center gap-1 text-[11px] font-medium text-cc-accent-ink hover:underline whitespace-nowrap shrink-0"
            >
              <Languages className="w-3 h-3" />
              {lang === 'tr' ? 'Metin →' : 'Text →'}
            </button>
          </div>

          {/* Visible Speaker Diarization & Speaker Count Bar */}
          {onRunDiarization && (
            <div className="px-3 py-2 border-b border-cc-border bg-cc-canvas/40 space-y-1.5 shrink-0">
              <div className="flex items-center justify-between gap-1.5">
                <div className="flex items-center gap-1.5 min-w-0">
                  <Users className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                  <span className="text-[11px] font-medium text-cc-secondary truncate">
                    {speakers.length > 0
                      ? lang === 'tr'
                        ? `${speakers.length} konuşmacı tespit edildi`
                        : `${speakers.length} speaker${speakers.length > 1 ? 's' : ''} detected`
                      : lang === 'tr'
                        ? 'Konuşmacı ayrımı'
                        : 'Speaker separation'}
                  </span>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <select
                    value={diarizeCount}
                    onChange={(e) => setDiarizeCount(parseInt(e.target.value, 10))}
                    title={lang === 'tr' ? 'Konuşmacı sayısı' : 'Number of speakers'}
                    className="bg-cc-surface border border-cc-strong rounded px-1.5 py-0.5 text-[10px] text-cc-text focus:outline-none focus:border-[#E5A93C]"
                  >
                    <option value={0}>{lang === 'tr' ? 'Oto' : 'Auto'}</option>
                    <option value={1}>1</option>
                    <option value={2}>2</option>
                    <option value={3}>3</option>
                    <option value={4}>4</option>
                    <option value={5}>5</option>
                    <option value={6}>6</option>
                  </select>
                  <button
                    type="button"
                    disabled={isDiarizing}
                    onClick={() => onRunDiarization(diarizeCount)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-600 dark:text-amber-400 rounded transition-colors disabled:opacity-45 whitespace-nowrap"
                  >
                    {isDiarizing && <Loader2 className="w-2.5 h-2.5 animate-spin" />}
                    {isDiarizing
                      ? lang === 'tr'
                        ? 'Ayrılıyor...'
                        : 'Separating...'
                      : lang === 'tr'
                        ? 'Konuşmacıları Ayır'
                        : 'Separate'}
                  </button>
                </div>
              </div>

              {speakers.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {speakers.map((spk) => {
                    const wc = speakerWordCounts.get(spk.id) ?? 0;
                    const activeTotal = Math.max(1, captions.length - cutCount);
                    const pct = Math.round((wc / activeTotal) * 100);
                    const person = spk.faceId
                      ? faceIndex?.people.find((p) => p.id === spk.faceId)
                      : undefined;
                    const isEditingName = editingSpeakerId === spk.id && Boolean(onRenameSpeaker);
                    const isSpeaking = activeSpeakerId === spk.id;
                    const isFilteredToThis = effectiveSpeakerFilter === `speaker:${spk.id}`;
                    return (
                      <div
                        key={spk.id}
                        data-active-speaker={isSpeaking ? 'true' : undefined}
                        className={`inline-flex items-center gap-1.5 pl-1 pr-1.5 py-0.5 rounded-md bg-cc-surface border text-[10px] max-w-full transition-all duration-150 ${
                          isSpeaking
                            ? 'cc-speaker-tag-active shadow-xs'
                            : isFilteredToThis
                              ? 'border-cc-accent'
                              : 'border-cc-border'
                        }`}
                        style={
                          isSpeaking
                            ? ({
                                borderColor: spk.color,
                                backgroundColor: `${spk.color}18`,
                                '--speaker-glow': spk.color,
                              } as React.CSSProperties)
                            : undefined
                        }
                      >
                        <button
                          type="button"
                          onClick={() =>
                            setSpeakerFilter((prev) =>
                              prev === `speaker:${spk.id}` ? 'all' : `speaker:${spk.id}`
                            )
                          }
                          title={
                            isFilteredToThis
                              ? lang === 'tr'
                                ? 'Tüm konuşmacıları göster'
                                : 'Show all speakers'
                              : lang === 'tr'
                                ? `${spk.name} satırlarını filtrele`
                                : `Filter lines by ${spk.name}`
                          }
                          className="inline-flex items-center justify-center rounded-full focus:outline-none cursor-pointer"
                        >
                          <SpeakerAvatar
                            name={spk.name}
                            color={spk.color}
                            thumbnail={person?.thumbnail}
                            active={isSpeaking}
                            size="xs"
                          />
                        </button>
                        {isEditingName ? (
                          <input
                            autoFocus
                            value={spk.name}
                            onChange={(e) => onRenameSpeaker?.(spk.id, e.target.value)}
                            onBlur={() => setEditingSpeakerId(null)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === 'Escape') {
                                setEditingSpeakerId(null);
                              }
                            }}
                            className="w-20 bg-cc-canvas border border-[#E5A93C] rounded px-1 text-[10px] text-cc-text focus:outline-none"
                          />
                        ) : (
                          <button
                            type="button"
                            onClick={() => onRenameSpeaker && setEditingSpeakerId(spk.id)}
                            title={
                              lang === 'tr'
                                ? 'Yeniden adlandırmak için tıklayın'
                                : 'Click to rename speaker'
                            }
                            className={`truncate hover:underline ${
                              isSpeaking ? 'font-semibold text-cc-text' : 'font-medium text-cc-text'
                            }`}
                          >
                            {spk.name}
                          </button>
                        )}
                        {isSpeaking && <SpeakerEqualizer color={spk.color} />}
                        <span className="font-mono tabular-nums text-[9px] text-cc-muted shrink-0">
                          {pct}%
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Speaker Profile Filter & Grouping Dropdown */}
          <div className="px-3 py-1.5 border-b border-cc-border bg-cc-surface/80 flex items-center gap-1.5 shrink-0">
            <Filter className="w-3 h-3 text-cc-muted shrink-0" />
            <select
              aria-label={
                lang === 'tr'
                  ? 'Konuşmacı profiline göre filtrele veya grupla'
                  : 'Filter or group transcript by speaker profile'
              }
              value={effectiveSpeakerFilter}
              onChange={(e) => setSpeakerFilter(e.target.value as SpeakerFilterValue)}
              className="flex-1 min-w-0 bg-cc-canvas border border-cc-border hover:border-cc-strong focus:border-[#3B82F6] rounded px-2 py-1 text-[11px] text-cc-text focus:outline-none transition-colors"
            >
              <option value="all">
                {lang === 'tr'
                  ? `Tüm konuşmacılar (${phraseGroups.length} satır)`
                  : `All speakers (${phraseGroups.length} lines)`}
              </option>
              <option value="grouped">
                {lang === 'tr'
                  ? 'Konuşmacı profillerine göre grupla'
                  : 'Group by speaker profile'}
              </option>
              {(speakers.length > 0 || unassignedLineCount > 0) && (
                <optgroup
                  label={lang === 'tr' ? 'Konuşmacı Profilleri' : 'Speaker Profiles'}
                >
                  {speakers.map((spk) => {
                    const count = speakerLineCounts.get(spk.id) ?? 0;
                    return (
                      <option key={spk.id} value={`speaker:${spk.id}`}>
                        {spk.name} ({count})
                      </option>
                    );
                  })}
                  {unassignedLineCount > 0 && (
                    <option value="unassigned">
                      {lang === 'tr'
                        ? `Atanmamış (${unassignedLineCount})`
                        : `Unassigned (${unassignedLineCount})`}
                    </option>
                  )}
                </optgroup>
              )}
            </select>
            {effectiveSpeakerFilter !== 'all' && (
              <button
                type="button"
                onClick={() => setSpeakerFilter('all')}
                title={lang === 'tr' ? 'Filtreyi temizle' : 'Clear speaker filter'}
                className="p-1 text-cc-muted hover:text-cc-text hover:bg-cc-subtle rounded transition-colors shrink-0"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>

          {textEditMode && (
            <div className="px-3.5 py-1.5 bg-amber-50 dark:bg-amber-950/50 border-b border-[#8A6724]/50 text-[10px] text-amber-700 dark:text-amber-300 flex items-center justify-between shrink-0">
              <span>
                {lang === 'tr'
                  ? 'Kurgu modu açık: kelimeye tıkla → videodan kes / geri al'
                  : 'Edit mode on: click any word to cut / restore from video'}
              </span>
              <button
                type="button"
                onClick={() => setTextEditMode(false)}
                className="font-semibold underline ml-2"
              >
                {lang === 'tr' ? 'Bitir' : 'Done'}
              </button>
            </div>
          )}

          {isTranscribing && (
            <div className="px-3.5 py-2 border-b border-cc-border space-y-1 shrink-0 min-w-0 max-w-full overflow-hidden">
              <div className="flex items-center gap-2">
                <div className="flex-1 h-1.5 bg-cc-subtle rounded-full overflow-hidden">
                  <div
                    className="h-full bg-[#3B82F6] transition-all duration-150"
                    style={{ width: `${Math.min(100, Math.max(4, transcribeProgress))}%` }}
                  />
                </div>
                {onCancelTranscribe && (
                  <button
                    type="button"
                    onClick={onCancelTranscribe}
                    className="shrink-0 px-2 py-0.5 text-[10px] font-medium rounded border border-[#E5484D]/45 text-rose-700 dark:text-rose-300 bg-[#E5484D]/10 hover:bg-[#E5484D]/20 transition-colors"
                  >
                    {lang === 'tr' ? 'Durdur' : 'Stop'}
                  </button>
                )}
              </div>
              <p className="text-[10px] text-cc-muted truncate">{transcribeStage}</p>
              {transcribeTelemetry && (
                <div className="flex flex-wrap items-center justify-between gap-x-2 text-[10px] font-mono text-cc-muted tabular-nums">
                  <span className="truncate">
                    {transcribeTelemetry.hardwareTierLabel} ·{' '}
                    {transcribeTelemetry.device === 'webgpu'
                      ? `WebGPU b${transcribeTelemetry.batchSize}${transcribeTelemetry.batchAutoTuned ? '✓' : transcribeTelemetry.batchBackoff ? '*' : ''}`
                      : `WASM${transcribeTelemetry.fallbackUsed ? ' (fb)' : ''} ${transcribeTelemetry.activeWorkers}/${transcribeTelemetry.workerCount}w`} ·{' '}
                    {transcribeTelemetry.dtypeLabel}
                  </span>
                  <span className="shrink-0">
                    {transcribeTelemetry.segmentsDone}/{transcribeTelemetry.segmentsTotal} ·{' '}
                    {formatWhisperSpeedXrt(transcribeTelemetry.speedXrt)} ·{' '}
                    {formatWhisperEta(transcribeTelemetry.etaSec, lang)}
                  </span>
                </div>
              )}
            </div>
          )}

          {transcribeError && (
            <div className="px-3 py-2 border-b border-cc-border shrink-0">
              <p className="text-[11px] text-rose-700 dark:text-rose-300 bg-[#E5484D]/10 border border-[#E5484D]/35 rounded px-2 py-1.5 leading-snug">
                {transcribeError}
              </p>
            </div>
          )}

          {/* Phrase Blocks with Speaker Assignment, Phrase Scissors, Word Timing + Simultaneous Translation */}
          <div className="flex-1 overflow-y-auto p-2.5 space-y-2">
            {(() => {
              const renderPhraseCard = (group: TranscriptPhraseGroup) => {
                const isGroupActive =
                  currentTime >= group.startTime - 0.05 && currentTime <= group.endTime + 0.1;
                const spk = group.speakerId ? speakerMap.get(group.speakerId) : undefined;
                const person = spk?.faceId
                  ? faceIndex?.people.find((p) => p.id === spk.faceId)
                  : undefined;
                const allCut = group.words.every((w) => w.cut);
                const groupWordIds = group.words.map((w) => w.id);
                const isSpeakerHighlighted = Boolean(
                  spk && isGroupActive && !allCut && activeSpeakerId === spk.id
                );

                return (
                  <div
                    key={group.id}
                    className={`rounded-md border p-2.5 space-y-2 transition-colors ${
                      allCut
                        ? 'bg-cc-surface border-cc-border opacity-65'
                        : isGroupActive
                          ? 'bg-indigo-50 dark:bg-indigo-950/50 border-[#3B82F6]/70'
                          : 'bg-cc-surface border-cc-border hover:border-cc-strong'
                    }`}
                  >
                    {/* Group Start Timecode + Animated Speaker Tag + Phrase Scissors */}
                    <div className="flex items-center justify-between gap-1.5">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <button
                          type="button"
                          onClick={() => onSeek(group.startTime)}
                          className="text-[10px] font-mono tabular-nums text-cc-muted hover:text-cc-accent-ink transition-colors shrink-0"
                        >
                          {formatTimecode(group.startTime, 30)}
                        </button>
                        {spk && (
                          <button
                            type="button"
                            onClick={() => onCyclePhraseSpeaker(groupWordIds)}
                            title={
                              lang === 'tr'
                                ? 'Konuşmacıyı değiştirmek için tıklayın'
                                : 'Click to reassign speaker'
                            }
                            data-active-speaker={isSpeakerHighlighted ? 'true' : undefined}
                            style={
                              isSpeakerHighlighted
                                ? ({
                                    color: spk.color,
                                    backgroundColor: `${spk.color}1C`,
                                    borderColor: spk.color,
                                    '--speaker-glow': spk.color,
                                  } as React.CSSProperties)
                                : { color: spk.color }
                            }
                            className={`inline-flex items-center gap-1.5 text-[10px] font-semibold truncate rounded-md transition-all duration-150 ${
                              isSpeakerHighlighted
                                ? 'cc-speaker-tag-active pl-1 pr-1.5 py-0.5 border'
                                : 'hover:underline'
                            }`}
                          >
                            <SpeakerAvatar
                              name={spk.name}
                              color={spk.color}
                              thumbnail={person?.thumbnail}
                              active={isSpeakerHighlighted}
                              size="xs"
                            />
                            <span className="truncate">{spk.name}</span>
                            {isSpeakerHighlighted && <SpeakerEqualizer color={spk.color} />}
                          </button>
                        )}
                      </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => onTogglePhraseCut(groupWordIds, !allCut)}
                        title={
                          allCut
                            ? lang === 'tr'
                              ? 'Satırı videoya geri ekle'
                              : 'Restore phrase to video'
                            : lang === 'tr'
                              ? 'Bütün satırı videodan kes'
                              : 'Cut entire phrase from video'
                        }
                        className={`p-0.5 rounded transition-colors ${
                          allCut
                            ? 'text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/50'
                            : 'text-cc-muted hover:text-amber-600 dark:text-amber-400'
                        }`}
                      >
                        <Scissors className="w-3 h-3" />
                      </button>
                    </div>
                  </div>

                  {/* Interactive Words */}
                  <div className="space-y-1">
                    {group.words.map((word) => {
                      const isActive =
                        !word.cut &&
                        currentTime >= word.startTime &&
                        currentTime <= word.endTime + 0.05;
                      const isEditing = editingWordId === word.id;
                      const isTimingOpen = editingTimingId === word.id;

                      return (
                        <div key={word.id} className="space-y-1">
                          <div
                            className={`flex items-center gap-2 px-1.5 py-1 rounded text-xs transition-colors ${
                              word.cut
                                ? 'bg-cc-surface opacity-60'
                                : isActive
                                  ? 'bg-[#2563EB]/20 text-cc-text'
                                  : word.censored
                                    ? 'bg-rose-50 dark:bg-rose-950/50'
                                    : 'hover:bg-cc-subtle'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => onSeek(word.startTime)}
                              title={`${word.startTime.toFixed(2)}s`}
                              className="text-[10px] font-mono tabular-nums whitespace-nowrap text-cc-muted hover:text-cc-accent-ink transition-colors text-left shrink-0 min-w-[44px]"
                            >
                              {formatWordTimestamp(word.startTime)}
                            </button>

                            {isEditing ? (
                              <input
                                autoFocus
                                value={word.text}
                                onChange={(e) => onUpdateWord(word.id, { text: e.target.value })}
                                onBlur={() => setEditingWordId(null)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' || e.key === 'Escape') {
                                    setEditingWordId(null);
                                  }
                                }}
                                className="flex-1 min-w-0 bg-cc-surface border border-[#3B82F6] rounded px-1.5 py-0.5 text-xs text-cc-text focus:outline-none"
                              />
                            ) : (
                              <button
                                type="button"
                                onClick={(e) => {
                                  if (textEditMode || e.altKey) {
                                    onUpdateWord(word.id, { cut: !word.cut });
                                  } else {
                                    onSeek(word.startTime);
                                  }
                                }}
                                onDoubleClick={() => setEditingWordId(word.id)}
                                title={
                                  textEditMode
                                    ? lang === 'tr'
                                      ? 'Videodan kesmek / geri almak için tıkla'
                                      : 'Click to cut / restore from video'
                                    : lang === 'tr'
                                      ? 'Atlamak için tıkla · Alt+tıkla kes · Çift tıkla düzenle'
                                      : 'Click to seek · Alt+click to cut · Double-click to edit'
                                }
                                className={`flex-1 min-w-0 text-left truncate ${
                                  word.cut
                                    ? 'text-cc-muted line-through'
                                    : word.censored
                                      ? 'text-rose-700 dark:text-rose-300 underline decoration-wavy decoration-[#E5A93C]'
                                      : isActive
                                        ? 'text-cc-text font-semibold'
                                        : 'text-cc-secondary'
                                }`}
                              >
                                {word.text}
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() =>
                                setEditingTimingId((prev) => (prev === word.id ? null : word.id))
                              }
                              title={lang === 'tr' ? 'Zamanlamayı düzenle' : 'Edit start/end timing'}
                              className={`p-0.5 rounded transition-colors shrink-0 ${
                                isTimingOpen
                                  ? 'text-cc-accent-ink bg-cc-hover'
                                  : 'text-cc-muted hover:text-cc-secondary'
                              }`}
                            >
                              <Clock className="w-3 h-3" />
                            </button>

                            <button
                              type="button"
                              onClick={() => onUpdateWord(word.id, { censored: !word.censored })}
                              title={lang === 'tr' ? 'Kelimeyi Biple / Sansürle' : 'Toggle Bleep'}
                              className={`px-1 py-0.5 text-[9px] font-mono rounded transition-colors shrink-0 ${
                                word.censored
                                  ? 'bg-[#E5484D] text-white'
                                  : 'text-cc-muted hover:text-cc-text'
                              }`}
                            >
                              BIP
                            </button>

                            <button
                              type="button"
                              onClick={() => onDeleteWord(word.id)}
                              className="p-0.5 text-cc-muted hover:text-[#E5484D] transition-colors shrink-0"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>

                          {/* Inline Harfiyen Precision Timing Editor with ±0.1s & "Şu an" */}
                          {isTimingOpen && (
                            <div className="mx-1.5 px-2 py-2 bg-cc-surface border border-cc-strong rounded space-y-1.5 text-[10px]">
                              <div className="grid grid-cols-2 gap-2">
                                <div className="space-y-1">
                                  <div className="flex items-center justify-between text-cc-muted">
                                    <span>{lang === 'tr' ? 'Başlangıç' : 'Start'}</span>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const val = Number(currentTime.toFixed(2));
                                        onUpdateWord(word.id, {
                                          startTime: val,
                                          endTime: Number(Math.max(val + 0.08, word.endTime).toFixed(2)),
                                        });
                                      }}
                                      className="text-cc-accent-ink hover:underline"
                                    >
                                      {lang === 'tr' ? 'Şu an' : 'Now'}
                                    </button>
                                  </div>
                                  <div className="flex items-center gap-0.5">
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        const step = e.shiftKey ? 0.5 : 0.1;
                                        const val = Math.max(0, Number((word.startTime - step).toFixed(2)));
                                        onUpdateWord(word.id, { startTime: val });
                                      }}
                                      className="px-1 py-0.5 bg-cc-subtle border border-cc-strong rounded text-cc-secondary"
                                    >
                                      −
                                    </button>
                                    <input
                                      type="number"
                                      step={0.05}
                                      min={0}
                                      value={word.startTime}
                                      onChange={(e) => {
                                        const val = Math.max(0, parseFloat(e.target.value) || 0);
                                        onUpdateWord(word.id, {
                                          startTime: Number(val.toFixed(2)),
                                          endTime: Number(Math.max(val + 0.08, word.endTime).toFixed(2)),
                                        });
                                      }}
                                      className="w-full min-w-0 bg-cc-surface border border-cc-strong rounded px-1 py-0.5 font-mono text-cc-text text-center focus:outline-none focus:border-[#3B82F6]"
                                    />
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        const step = e.shiftKey ? 0.5 : 0.1;
                                        const val = Number((word.startTime + step).toFixed(2));
                                        onUpdateWord(word.id, {
                                          startTime: val,
                                          endTime: Number(Math.max(val + 0.08, word.endTime).toFixed(2)),
                                        });
                                      }}
                                      className="px-1 py-0.5 bg-cc-subtle border border-cc-strong rounded text-cc-secondary"
                                    >
                                      +
                                    </button>
                                  </div>
                                </div>

                                <div className="space-y-1">
                                  <div className="flex items-center justify-between text-cc-muted">
                                    <span>{lang === 'tr' ? 'Bitiş' : 'End'}</span>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const val = Math.max(
                                          word.startTime + 0.08,
                                          Number(currentTime.toFixed(2))
                                        );
                                        onUpdateWord(word.id, { endTime: val });
                                      }}
                                      className="text-cc-accent-ink hover:underline"
                                    >
                                      {lang === 'tr' ? 'Şu an' : 'Now'}
                                    </button>
                                  </div>
                                  <div className="flex items-center gap-0.5">
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        const step = e.shiftKey ? 0.5 : 0.1;
                                        const val = Math.max(
                                          word.startTime + 0.08,
                                          Number((word.endTime - step).toFixed(2))
                                        );
                                        onUpdateWord(word.id, { endTime: val });
                                      }}
                                      className="px-1 py-0.5 bg-cc-subtle border border-cc-strong rounded text-cc-secondary"
                                    >
                                      −
                                    </button>
                                    <input
                                      type="number"
                                      step={0.05}
                                      min={word.startTime + 0.08}
                                      value={word.endTime}
                                      onChange={(e) => {
                                        const val = Math.max(
                                          word.startTime + 0.08,
                                          parseFloat(e.target.value) || word.startTime + 0.1
                                        );
                                        onUpdateWord(word.id, { endTime: Number(val.toFixed(2)) });
                                      }}
                                      className="w-full min-w-0 bg-cc-surface border border-cc-strong rounded px-1 py-0.5 font-mono text-cc-text text-center focus:outline-none focus:border-[#3B82F6]"
                                    />
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        const step = e.shiftKey ? 0.5 : 0.1;
                                        const val = Number((word.endTime + step).toFixed(2));
                                        onUpdateWord(word.id, { endTime: val });
                                      }}
                                      className="px-1 py-0.5 bg-cc-subtle border border-cc-strong rounded text-cc-secondary"
                                    >
                                      +
                                    </button>
                                  </div>
                                </div>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {/* Simultaneous Synchronized Translation Line (T2) — Full-Segment Edit + AI Refresh */}
                  {(group.translatedWords.length > 0 || translatedCaptions.length > 0) && (() => {
                    const trFullText = group.translatedWords.map((tw) => tw.text).join(' ').trim();
                    const srcFullText = group.words
                      .filter((w) => !w.cut)
                      .map((w) => w.text)
                      .join(' ')
                      .trim();
                    const isGroupEditing = editingTrGroupId === group.id;
                    const isRefreshing = retranslatingGroupId === group.id;

                    return (
                      <div className="pt-1.5 border-t border-cc-border space-y-1">
                        <div className="flex items-center justify-between gap-1 text-[10px] font-mono text-cc-accent-ink">
                          <div className="flex items-center gap-1">
                            <Languages className="w-3 h-3 shrink-0" />
                            <span>{targetTranslationLang.toUpperCase()}</span>
                          </div>
                          <div className="flex items-center gap-1">
                            {onUpdateTranslatedSegment && !isGroupEditing && (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingTrGroupId(group.id);
                                  setEditingTrGroupDraft(trFullText);
                                }}
                                className="text-[9.5px] font-sans text-sky-700 dark:text-sky-300/80 hover:text-cc-text px-1 py-0.5 rounded hover:bg-sky-50 dark:bg-sky-950/50"
                              >
                                {lang === 'tr' ? 'Düzenle' : 'Edit'}
                              </button>
                            )}
                            {onRetranslateSegment && srcFullText && (
                              <button
                                type="button"
                                disabled={isRefreshing}
                                onClick={async () => {
                                  setRetranslatingGroupId(group.id);
                                  setEditingTrGroupId(null);
                                  try {
                                    await onRetranslateSegment({
                                      startTime: group.startTime,
                                      endTime: group.endTime,
                                      sourceText: srcFullText,
                                      currentTranslation: trFullText,
                                    });
                                  } finally {
                                    setRetranslatingGroupId(null);
                                  }
                                }}
                                title={
                                  lang === 'tr'
                                    ? 'AI ile bu segmenti yeniden çevir'
                                    : 'AI re-translate this segment'
                                }
                                className="p-0.5 text-cc-accent-ink hover:text-cc-text hover:bg-sky-50 dark:bg-sky-950/50 rounded transition-colors disabled:opacity-50"
                              >
                                <RefreshCw
                                  className={`w-3 h-3 ${isRefreshing ? 'animate-spin' : ''}`}
                                />
                              </button>
                            )}
                          </div>
                        </div>

                        {isGroupEditing && onUpdateTranslatedSegment ? (
                          <div className="space-y-1">
                            <textarea
                              autoFocus
                              rows={2}
                              value={editingTrGroupDraft}
                              onChange={(e) => setEditingTrGroupDraft(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' && !e.shiftKey) {
                                  e.preventDefault();
                                  onUpdateTranslatedSegment(
                                    group.startTime,
                                    group.endTime,
                                    editingTrGroupDraft
                                  );
                                  setEditingTrGroupId(null);
                                } else if (e.key === 'Escape') {
                                  setEditingTrGroupId(null);
                                }
                              }}
                              className="w-full resize-none bg-cc-surface border border-[#3B82F6] rounded px-2 py-1 text-[11px] text-sky-700 dark:text-sky-300 focus:outline-none leading-snug"
                            />
                            <div className="flex items-center justify-end gap-1">
                              <button
                                type="button"
                                onClick={() => setEditingTrGroupId(null)}
                                className="px-1.5 py-0.5 text-[10px] text-cc-muted hover:text-cc-text rounded"
                              >
                                {lang === 'tr' ? 'İptal' : 'Cancel'}
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  onUpdateTranslatedSegment(
                                    group.startTime,
                                    group.endTime,
                                    editingTrGroupDraft
                                  );
                                  setEditingTrGroupId(null);
                                }}
                                className="px-2 py-0.5 text-[10px] font-medium bg-[#2563EB] hover:bg-[#3B82F6] text-white rounded"
                              >
                                {lang === 'tr' ? 'Kaydet' : 'Save'}
                              </button>
                            </div>
                          </div>
                        ) : group.translatedWords.length > 0 ? (
                          <div className="flex flex-wrap gap-1">
                            {group.translatedWords.map((tw) => {
                              const isTrEditing = editingTrId === tw.id;
                              return isTrEditing ? (
                                <input
                                  key={tw.id}
                                  autoFocus
                                  value={tw.text}
                                  onChange={(e) =>
                                    onUpdateTranslatedWord(tw.id, { text: e.target.value })
                                  }
                                  onBlur={() => setEditingTrId(null)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter' || e.key === 'Escape')
                                      setEditingTrId(null);
                                  }}
                                  className="w-24 bg-cc-surface border border-[#3B82F6] rounded px-1.5 py-0.5 text-[11px] text-sky-700 dark:text-sky-300 focus:outline-none"
                                />
                              ) : (
                                <button
                                  key={tw.id}
                                  type="button"
                                  onClick={() => onSeek(tw.startTime)}
                                  onDoubleClick={() => {
                                    if (onUpdateTranslatedSegment) {
                                      setEditingTrGroupId(group.id);
                                      setEditingTrGroupDraft(trFullText);
                                    } else {
                                      setEditingTrId(tw.id);
                                    }
                                  }}
                                  title={
                                    lang === 'tr'
                                      ? 'Çeviri segmentini düzenlemek için çift tıkla'
                                      : 'Double-click to edit translation segment'
                                  }
                                  className="text-[11px] text-sky-700 dark:text-sky-300 hover:text-cc-text hover:bg-sky-50 dark:bg-sky-950/50 px-1 py-0.5 rounded transition-colors text-left"
                                >
                                  {tw.text}
                                </button>
                              );
                            })}
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              if (onUpdateTranslatedSegment) {
                                setEditingTrGroupId(group.id);
                                setEditingTrGroupDraft('');
                              }
                            }}
                            className="text-[10.5px] text-[#52525B] hover:text-sky-700 dark:text-sky-300 italic text-left"
                          >
                            {lang === 'tr'
                              ? 'Çeviri eklemek için tıklayın veya ↻ ile AI çevirsin...'
                              : 'Click to add translation or use ↻ for AI...'}
                          </button>
                        )}
                      </div>
                    );
                  })()}
                </div>
              );
              };

              if (effectiveSpeakerFilter === 'all') {
                return phraseGroups.map((group) => renderPhraseCard(group));
              }

              if (speakerSections.length === 0) {
                return (
                  <div className="p-4 text-center text-xs text-cc-muted border border-dashed border-cc-border rounded-md">
                    {lang === 'tr'
                      ? 'Seçili konuşmacı için eşleşen satır bulunamadı.'
                      : 'No matching transcript lines for the selected speaker.'}
                  </div>
                );
              }

              return speakerSections.map((section) => {
                const spk = section.speaker;
                const person = spk?.faceId
                  ? faceIndex?.people.find((p) => p.id === spk.faceId)
                  : undefined;
                const isSpeaking = Boolean(spk && activeSpeakerId === spk.id);
                const isCollapsed = Boolean(collapsedSpeakerSections[section.key]);
                const sectionTitle = spk
                  ? spk.name
                  : lang === 'tr'
                    ? 'Konuşmacı atanmamış'
                    : 'Unassigned speaker';

                return (
                  <section
                    key={section.key}
                    data-active-speaker={isSpeaking ? 'true' : undefined}
                    className={`rounded-lg border bg-cc-canvas/40 overflow-hidden transition-all duration-150 ${
                      isSpeaking && spk ? 'cc-speaker-section-active' : 'border-cc-border'
                    }`}
                    style={
                      isSpeaking && spk
                        ? ({
                            borderColor: spk.color,
                            '--speaker-glow': spk.color,
                          } as React.CSSProperties)
                        : undefined
                    }
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setCollapsedSpeakerSections((prev) => ({
                          ...prev,
                          [section.key]: !prev[section.key],
                        }))
                      }
                      aria-expanded={!isCollapsed}
                      className="w-full px-2.5 py-2 flex items-center justify-between gap-2 text-left transition-colors hover:bg-cc-subtle/70"
                      style={
                        isSpeaking && spk
                          ? { backgroundColor: `${spk.color}16` }
                          : undefined
                      }
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        {isCollapsed ? (
                          <ChevronRight className="w-3.5 h-3.5 text-cc-muted shrink-0" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5 text-cc-muted shrink-0" />
                        )}
                        {spk ? (
                          <SpeakerAvatar
                            name={spk.name}
                            color={spk.color}
                            thumbnail={person?.thumbnail}
                            active={isSpeaking}
                            size="sm"
                          />
                        ) : (
                          <span className="w-5 h-5 rounded-full bg-cc-subtle border border-cc-border inline-flex items-center justify-center shrink-0">
                            <User className="w-3 h-3 text-cc-muted" />
                          </span>
                        )}
                        <span
                          className="text-xs font-semibold text-cc-text truncate"
                          style={isSpeaking && spk ? { color: spk.color } : undefined}
                        >
                          {sectionTitle}
                        </span>
                        {isSpeaking && spk && <SpeakerEqualizer color={spk.color} />}
                      </div>
                      <span className="text-[10px] font-mono tabular-nums text-cc-muted shrink-0">
                        {section.lineCount}{' '}
                        {lang === 'tr' ? 'satır' : section.lineCount === 1 ? 'line' : 'lines'}
                        {section.speakingDurationSec > 0
                          ? ` · ${formatShortDuration(section.speakingDurationSec, lang)}`
                          : ''}
                      </span>
                    </button>

                    {!isCollapsed && (
                      <div className="p-2 pt-1.5 space-y-2 border-t border-cc-border/70">
                        {section.groups.length > 0 ? (
                          section.groups.map((group) => renderPhraseCard(group))
                        ) : (
                          <p className="px-2 py-2 text-[11px] text-cc-muted">
                            {lang === 'tr'
                              ? 'Bu konuşmacı için eşleşen satır yok.'
                              : 'No matching lines for this speaker.'}
                          </p>
                        )}
                      </div>
                    )}
                  </section>
                );
              });
            })()}
          </div>
        </div>
      )}
    </aside>
  );
};
