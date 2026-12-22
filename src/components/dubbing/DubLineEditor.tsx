import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronRight, Loader2, Play, RefreshCw } from 'lucide-react';
import {
  DUB_EMOTIONS,
  type DubEmotionId,
  type DubProviderId,
  type DubSegmentOverride,
  type DubTonePreset,
} from '../../engine/dubbingCatalog';
import { type DubLineReading, dubLineViews, isDubCut } from '../../engine/dubRevision';
import type { CaptionWord, DubTrack, Language, SpeakerProfile, TimelineClip } from '../../types/studio';

export interface ReadDubLineRequest {
  lineId: string;
  text: string;
  override?: DubSegmentOverride;
  attempt: number;
  fallbackRefAudio?: string;
  signal?: AbortSignal;
  onStatus?: (label: string) => void;
}

interface DubLineEditorProps {
  lang: Language;
  track: DubTrack;
  clips: TimelineClip[];
  captions: CaptionWord[];
  speakers: SpeakerProfile[];
  /** The dub file, to hear a line as it is now. */
  dubUrl?: string;
  disabled: boolean;
  fallbackRefAudio?: string;
  formatTime: (sec: number) => string;
  /** Voice choices, shared with the per-segment list above. */
  renderVoiceOptions: (selectedKey: string) => React.ReactNode;
  onSeek?: (sec: number) => void;
  onRead: (req: ReadDubLineRequest) => Promise<DubLineReading>;
  onApply: (readings: DubLineReading[], opts: { updateCaptions: boolean }) => Promise<void>;
}

const SELECT =
  'w-full bg-cc-surface border border-cc-strong rounded px-1 py-1 text-[10px] text-cc-secondary focus:outline-none focus:border-[#E5A93C]';
const BUTTON =
  'inline-flex items-center justify-center gap-1 px-2 py-1.5 text-[11px] font-medium rounded border transition-colors disabled:opacity-40';

function isAbort(err: unknown): boolean {
  return err instanceof DOMException && err.name === 'AbortError';
}

/** Lines of the dub on the timeline: correct the text, read one line again, hear it, apply it. */
export const DubLineEditor: React.FC<DubLineEditorProps> = ({
  lang,
  track,
  clips,
  captions,
  speakers,
  dubUrl,
  disabled,
  fallbackRefAudio,
  formatTime,
  renderVoiceOptions,
  onSeek,
  onRead,
  onApply,
}) => {
  const tr = lang === 'tr';
  const [expanded, setExpanded] = useState(true);
  const [openId, setOpenId] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [override, setOverride] = useState<DubSegmentOverride>({});
  const [updateCaption, setUpdateCaption] = useState(true);
  const [reading, setReading] = useState<DubLineReading | null>(null);
  const [readingUrl, setReadingUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const attemptRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const lineAudioRef = useRef<HTMLAudioElement | null>(null);

  const views = useMemo(() => dubLineViews(track, clips, captions), [track, clips, captions]);
  const cut = useMemo(() => isDubCut(track, clips), [track, clips]);
  const staleViews = views.filter((v) => v.stale);
  const locked = disabled || busy !== null;

  useEffect(() => {
    return () => {
      if (readingUrl) URL.revokeObjectURL(readingUrl);
    };
  }, [readingUrl]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      lineAudioRef.current?.pause();
    };
  }, []);

  // A reading belongs to the dub it was made for.
  useEffect(() => {
    setReading(null);
    setReadingUrl(null);
    attemptRef.current = 0;
  }, [track.assetId]);

  if (views.length === 0) return null;

  const dropReading = () => {
    setReading(null);
    setReadingUrl(null);
  };

  const openLine = (id: string) => {
    if (busy) return;
    dropReading();
    setError(null);
    setOverride({});
    attemptRef.current = 0;
    if (openId === id) {
      setOpenId(null);
      return;
    }
    const view = views.find((v) => v.line.id === id);
    if (!view) return;
    setOpenId(id);
    setDraft(view.stale ? view.captionText : view.line.text);
    setUpdateCaption(view.stale || view.line.text === view.line.captionText);
    if (view.timelineStart !== null) onSeek?.(view.timelineStart);
  };

  const playCurrent = (start: number, end: number) => {
    if (!dubUrl) return;
    lineAudioRef.current?.pause();
    const audio = new Audio(dubUrl);
    lineAudioRef.current = audio;
    audio.currentTime = start;
    audio.ontimeupdate = () => {
      if (audio.currentTime >= end) audio.pause();
    };
    void audio.play().catch(() => {});
  };

  const readAgain = async (lineId: string) => {
    const controller = new AbortController();
    abortRef.current = controller;
    dropReading();
    setError(null);
    setBusy(tr ? 'Satır yeniden okunuyor...' : 'Reading the line again...');
    try {
      attemptRef.current += 1;
      const result = await onRead({
        lineId,
        text: draft,
        override,
        attempt: attemptRef.current,
        fallbackRefAudio,
        signal: controller.signal,
        onStatus: setBusy,
      });
      if (controller.signal.aborted) return;
      setReading(result);
      setReadingUrl(URL.createObjectURL(result.wavBlob));
    } catch (err) {
      if (!isAbort(err)) setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const applyReading = async () => {
    if (!reading) return;
    setBusy(tr ? 'Dublaja uygulanıyor...' : 'Applying to the dub...');
    setError(null);
    try {
      await onApply([reading], { updateCaptions: updateCaption });
      setOpenId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  /** Reads every line whose subtitle changed. Lines already read are applied even if a later one fails. */
  const updateChangedLines = async () => {
    const controller = new AbortController();
    abortRef.current = controller;
    setOpenId(null);
    dropReading();
    setError(null);
    const done: DubLineReading[] = [];
    try {
      for (const view of staleViews) {
        setBusy(
          tr
            ? `Değişen satırlar okunuyor (${done.length + 1}/${staleViews.length})...`
            : `Reading changed lines (${done.length + 1}/${staleViews.length})...`
        );
        done.push(
          await onRead({
            lineId: view.line.id,
            text: view.captionText,
            attempt: 1,
            fallbackRefAudio,
            signal: controller.signal,
          })
        );
      }
    } catch (err) {
      if (!isAbort(err)) setError(err instanceof Error ? err.message : String(err));
    }
    try {
      if (done.length > 0) await onApply(done, { updateCaptions: false });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const cancelButton = (
    <button
      type="button"
      onClick={() => abortRef.current?.abort()}
      className={`${BUTTON} bg-cc-surface border-cc-strong text-cc-secondary hover:bg-cc-hover`}
    >
      {tr ? 'İptal' : 'Cancel'}
    </button>
  );

  return (
    <div className="space-y-2 pt-2 border-t border-cc-border" data-testid="dub-line-editor">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        className="flex items-center gap-1 text-[11px] font-semibold text-cc-text"
      >
        <ChevronRight className={`w-3 h-3 text-cc-muted transition-transform ${expanded ? 'rotate-90' : ''}`} />
        {tr ? `Dublaj satırlarını düzelt (${views.length})` : `Correct dub lines (${views.length})`}
      </button>

      {staleViews.length > 0 && (
        <div className="space-y-1.5 rounded border border-[#E5A93C]/50 bg-amber-50 dark:bg-amber-950/30 p-2">
          <p className="text-[10.5px] text-cc-text leading-snug">
            {tr
              ? `${staleViews.length} satırın altyazısı değişti, ses hâlâ eski metni okuyor.`
              : `The subtitle of ${staleViews.length} line(s) changed; the voice still reads the old text.`}
          </p>
          <button
            type="button"
            disabled={locked}
            onClick={() => void updateChangedLines()}
            className={`${BUTTON} w-full bg-[#E5A93C] hover:bg-[#F5C15C] border-transparent text-[#09090B]`}
          >
            <RefreshCw className="w-3 h-3" />
            {tr ? `Değişen ${staleViews.length} satırı yeniden okut` : `Read ${staleViews.length} changed line(s) again`}
          </button>
        </div>
      )}

      {busy && (
        <div className="flex items-center justify-between gap-2 text-[10.5px] text-cc-secondary" role="status">
          <span className="flex items-center gap-1.5 min-w-0">
            <Loader2 className="w-3 h-3 animate-spin shrink-0" />
            <span className="truncate">{busy}</span>
          </span>
          {cancelButton}
        </div>
      )}

      {error && (
        <p
          role="alert"
          className="text-[10.5px] text-rose-700 dark:text-rose-300 bg-[#E5484D]/10 border border-[#E5484D]/35 rounded px-2 py-1.5"
        >
          {error}
        </p>
      )}

      {expanded && (
        <div className="max-h-96 overflow-y-auto divide-y divide-cc-border border-y border-cc-border">
          {views.map((view, i) => {
            const { line } = view;
            const speaker = speakers.find((s) => s.id === line.speakerId);
            const open = openId === line.id;
            const silent = line.placedEnd - line.placedStart < 0.01;
            const voice = track.voices[line.voice];
            const voiceKey = override.provider ? `${override.provider}:${override.voiceId ?? ''}` : 'default';
            const unchanged = draft.trim() === line.text && Object.values(override).every((v) => !v);
            return (
              <div key={line.id} className="py-1.5">
                <div className="flex items-start gap-1.5">
                  <button
                    type="button"
                    disabled={!dubUrl || silent}
                    onClick={() => playCurrent(line.placedStart, line.placedEnd)}
                    aria-label={tr ? `${i + 1}. satırı dinle` : `Listen to line ${i + 1}`}
                    className="mt-0.5 p-1 rounded text-cc-secondary hover:text-cc-text hover:bg-cc-hover disabled:opacity-40"
                  >
                    <Play className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => openLine(line.id)}
                    aria-expanded={open}
                    className="flex-1 min-w-0 text-left rounded px-1 py-0.5 hover:bg-cc-hover"
                  >
                    <span className="flex items-center gap-1.5 text-[10px] text-cc-muted">
                      <span className="font-mono tabular-nums">
                        {view.timelineStart !== null
                          ? formatTime(view.timelineStart)
                          : tr
                            ? 'kesilmiş'
                            : 'cut out'}
                      </span>
                      {speaker && (
                        <span className="truncate" style={{ color: speaker.color }}>
                          {speaker.name}
                        </span>
                      )}
                      {silent && (
                        <span className="text-rose-700 dark:text-rose-300">{tr ? 'ses üretilemedi' : 'no voice'}</span>
                      )}
                      {view.stale && (
                        <span className="text-amber-700 dark:text-amber-400">
                          {tr ? 'altyazı değişti' : 'subtitle changed'}
                        </span>
                      )}
                    </span>
                    <span dir="auto" className="block text-[11px] text-cc-text leading-snug break-words">{line.text}</span>
                  </button>
                </div>

                {open && (
                  <div className="mt-1.5 ml-6 space-y-1.5">
                    <label className="block space-y-0.5">
                      <span className="text-[10px] text-cc-muted">{tr ? 'Okunacak metin' : 'Text to read'}</span>
                      <textarea
                        rows={3}
                        dir="auto"
                        value={draft}
                        disabled={locked}
                        onChange={(e) => {
                          setDraft(e.target.value);
                          dropReading();
                        }}
                        className="w-full resize-none bg-cc-canvas border border-cc-strong focus:border-[#E5A93C] rounded px-2 py-1 text-[11px] text-cc-text focus:outline-none leading-snug"
                      />
                    </label>
                    <div className="grid grid-cols-3 gap-1">
                      <select
                        value={voiceKey}
                        disabled={locked}
                        aria-label={tr ? 'Ses' : 'Voice'}
                        onChange={(e) => {
                          const at = e.target.value.indexOf(':');
                          dropReading();
                          setOverride((prev) => ({
                            ...prev,
                            provider: at < 0 ? undefined : (e.target.value.slice(0, at) as DubProviderId),
                            voiceId: at < 0 ? undefined : e.target.value.slice(at + 1) || undefined,
                          }));
                        }}
                        className={SELECT}
                      >
                        <option value="default">{tr ? 'Aynı ses' : 'Same voice'}</option>
                        {renderVoiceOptions(voiceKey)}
                      </select>
                      <select
                        value={override.emotion ?? ''}
                        disabled={locked}
                        aria-label={tr ? 'Duygu' : 'Emotion'}
                        onChange={(e) => {
                          dropReading();
                          setOverride((prev) => ({
                            ...prev,
                            emotion: (e.target.value || undefined) as DubEmotionId | undefined,
                          }));
                        }}
                        className={SELECT}
                      >
                        <option value="">{tr ? 'Aynı duygu' : 'Same emotion'}</option>
                        {DUB_EMOTIONS.map((em) => (
                          <option key={em.id} value={em.id}>
                            {tr ? em.tr : em.en}
                          </option>
                        ))}
                      </select>
                      <select
                        value={override.tone ?? ''}
                        disabled={locked}
                        aria-label={tr ? 'Perde' : 'Pitch'}
                        onChange={(e) => {
                          dropReading();
                          setOverride((prev) => ({
                            ...prev,
                            tone: (e.target.value || undefined) as DubTonePreset | undefined,
                          }));
                        }}
                        className={SELECT}
                      >
                        <option value="">{tr ? 'Aynı perde' : 'Same pitch'}</option>
                        <option value="deep">{tr ? 'Pes' : 'Deep'}</option>
                        <option value="normal">Normal</option>
                        <option value="bright">{tr ? 'Parlak' : 'Bright'}</option>
                      </select>
                    </div>
                    <label className="flex items-start gap-1.5 text-[10.5px] text-cc-secondary leading-snug">
                      <input
                        type="checkbox"
                        checked={updateCaption}
                        disabled={locked}
                        onChange={(e) => setUpdateCaption(e.target.checked)}
                        className="mt-0.5 accent-[#E5A93C]"
                      />
                      {tr
                        ? 'Altyazıyı da bu metne çevir. Yalnızca telaffuz için farklı yazdıysanız kapatın.'
                        : 'Change the subtitle to this text too. Turn off if you only respelled it for pronunciation.'}
                    </label>
                    {unchanged && voice?.provider === 'edge' && (
                      <p className="text-[10px] text-cc-muted leading-snug">
                        {tr
                          ? 'Edge sesleri aynı metni genelde aynı okur. Farklı bir okuma için metni, duyguyu ya da sesi değiştirin.'
                          : 'Edge voices usually read the same text the same way. Change the text, emotion or voice for a different reading.'}
                      </p>
                    )}

                    {reading && readingUrl ? (
                      <div className="space-y-1.5">
                        <audio src={readingUrl} controls autoPlay className="w-full h-8" />
                        {reading.movedLines > 0 && (
                          <p className="text-[10px] text-cc-secondary leading-snug">
                            {tr
                              ? `Uygulanırsa ${reading.movedLines} satırın yeri biraz kayar.`
                              : `Applying it shifts ${reading.movedLines} other line(s) slightly.`}
                            {cut &&
                              (tr
                                ? ' Dublaj parçalara kesilmiş olduğundan kayan kısımların ucu duyulmayabilir.'
                                : ' The dub is cut into pieces, so the ends of shifted lines may be lost.')}
                          </p>
                        )}
                        <div className="flex gap-1">
                          <button
                            type="button"
                            disabled={locked}
                            onClick={() => void applyReading()}
                            className={`${BUTTON} flex-1 bg-[#E5A93C] hover:bg-[#F5C15C] border-transparent text-[#09090B]`}
                          >
                            <Check className="w-3 h-3" />
                            {tr ? 'Dublaja uygula' : 'Apply to dub'}
                          </button>
                          <button
                            type="button"
                            disabled={locked || !draft.trim()}
                            onClick={() => void readAgain(line.id)}
                            className={`${BUTTON} bg-cc-surface border-cc-strong text-cc-secondary hover:bg-cc-hover`}
                          >
                            <RefreshCw className="w-3 h-3" />
                            {tr ? 'Tekrar oku' : 'Read again'}
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={locked || !draft.trim()}
                        onClick={() => void readAgain(line.id)}
                        className={`${BUTTON} w-full bg-cc-surface border-[#E5A93C] text-cc-text hover:bg-cc-hover`}
                      >
                        <RefreshCw className="w-3 h-3" />
                        {tr ? 'Yeniden okut' : 'Read again'}
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
