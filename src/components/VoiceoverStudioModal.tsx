import React, { useEffect, useRef, useState } from 'react';
import {
  AudioLines,
  Download,
  FileText,
  Loader2,
  Play,
  Plus,
  Square,
  Users,
  Volume2,
  X,
} from 'lucide-react';
import { Language } from '../types/studio';

interface VoiceoverStudioModalProps {
  lang: Language;
  isOpen: boolean;
  onClose: () => void;
  existingTranscript: string;
  onAddVoiceoverToTimeline: (payload: {
    wavBlob: Blob;
    title: string;
    spokenText: string;
    syncCaptions: boolean;
  }) => Promise<void>;
}

interface VoiceOption {
  id: 'Kore' | 'Puck' | 'Charon' | 'Fenrir' | 'Zephyr';
  tr: string;
  en: string;
}

const VOICES: VoiceOption[] = [
  { id: 'Kore', tr: 'Kore · Net Stüdyo', en: 'Kore · Studio Clear' },
  { id: 'Charon', tr: 'Charon · Derin Fragman', en: 'Charon · Deep Trailer' },
  { id: 'Puck', tr: 'Puck · Enerjik Reels', en: 'Puck · Energetic Reels' },
  { id: 'Fenrir', tr: 'Fenrir · Güçlü Belgesel', en: 'Fenrir · Documentary' },
  { id: 'Zephyr', tr: 'Zephyr · Sıcak Anlatım', en: 'Zephyr · Warm Narrator' },
];

const STYLE_PRESETS = [
  {
    id: 'trailer',
    tr: 'Sinematik Fragman',
    en: 'Cinematic Trailer',
    prompt: 'Deep, dramatic, cinematic movie trailer narrator with deliberate pauses',
  },
  {
    id: 'reels',
    tr: 'Enerjik Shorts / Reels',
    en: 'Energetic Shorts / Reels',
    prompt: 'Fast-paced, charismatic, engaging social media creator voice',
  },
  {
    id: 'doc',
    tr: 'Sıcak Belgesel',
    en: 'Warm Documentary',
    prompt: 'Calm, intimate, trustworthy documentary storyteller',
  },
  {
    id: 'news',
    tr: 'Profesyonel Sunucu',
    en: 'Studio Presenter',
    prompt: 'Crisp, clear, articulate broadcast studio presenter',
  },
  {
    id: 'suspense',
    tr: 'Gerilim / Teaser',
    en: 'Suspense Teaser',
    prompt: 'Low, mysterious, suspenseful whisper-like teaser narration',
  },
];

function base64ToWavBlob(b64: string, mimeType = 'audio/wav'): Blob {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

export const VoiceoverStudioModal: React.FC<VoiceoverStudioModalProps> = ({
  lang,
  isOpen,
  onClose,
  existingTranscript,
  onAddVoiceoverToTimeline,
}) => {
  const [mode, setMode] = useState<'single' | 'dual'>('single');
  const [text, setText] = useState('');
  const [secondText, setSecondText] = useState('');
  const [voiceName, setVoiceName] = useState<VoiceOption['id']>('Kore');
  const [secondVoiceName, setSecondVoiceName] = useState<VoiceOption['id']>('Puck');
  const [stylePrompt, setStylePrompt] = useState(STYLE_PRESETS[0].prompt);
  const [syncCaptions, setSyncCaptions] = useState(true);

  const [isGenerating, setIsGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [generatedBlob, setGeneratedBlob] = useState<Blob | null>(null);
  const [generatedUrl, setGeneratedUrl] = useState<string | null>(null);
  const [generatedMeta, setGeneratedMeta] = useState<string>('');
  const [isBrowserSpeaking, setIsBrowserSpeaking] = useState(false);
  const audioRef = useRef<HTMLAudioElement>(null);

  useEffect(() => {
    if (isOpen && !text.trim()) {
      setText(
        existingTranscript.trim() ||
          (lang === 'tr'
            ? 'Bu kış, sessizliğin ardındaki gerçek ortaya çıkıyor. Editroom ve Harfiyen ile her sahne kontrolünüzde.'
            : 'This winter, the truth behind the silence comes to light. Every frame under your control.')
      );
    }
  }, [isOpen, existingTranscript, lang, text]);

  useEffect(() => {
    return () => {
      if (generatedUrl) URL.revokeObjectURL(generatedUrl);
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, [generatedUrl]);

  if (!isOpen) return null;

  const handleBrowserPreview = () => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      setError(
        lang === 'tr'
          ? 'Tarayıcı ses sentezi desteklenmiyor.'
          : 'Browser SpeechSynthesis not supported.'
      );
      return;
    }
    if (isBrowserSpeaking) {
      window.speechSynthesis.cancel();
      setIsBrowserSpeaking(false);
      return;
    }
    const fullText = mode === 'dual' && secondText.trim() ? `${text}. ${secondText}` : text;
    if (!fullText.trim()) return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(fullText);
    utter.lang = lang === 'tr' ? 'tr-TR' : 'en-US';
    utter.onend = () => setIsBrowserSpeaking(false);
    utter.onerror = () => setIsBrowserSpeaking(false);
    setIsBrowserSpeaking(true);
    window.speechSynthesis.speak(utter);
  };

  const handleGenerateTts = async () => {
    if (!text.trim()) return;
    setIsGenerating(true);
    setError(null);
    try {
      const resp = await fetch('/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: text.trim(),
          secondText: mode === 'dual' ? secondText.trim() : '',
          mode,
          voiceName,
          secondVoiceName,
          style: stylePrompt,
          speakerOneName: lang === 'tr' ? 'Sunucu' : 'Host',
          speakerTwoName: lang === 'tr' ? 'Konuk' : 'Guest',
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || 'TTS failed');
      }
      const blob = base64ToWavBlob(data.audioBase64 as string, data.mimeType || 'audio/wav');
      if (generatedUrl) URL.revokeObjectURL(generatedUrl);
      const url = URL.createObjectURL(blob);
      setGeneratedBlob(blob);
      setGeneratedUrl(url);
      setGeneratedMeta(`${data.modelUsed} · ${data.voiceName}`);
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : lang === 'tr'
            ? 'Seslendirme üretilirken hata oluştu.'
            : 'Voiceover generation failed.'
      );
    } finally {
      setIsGenerating(false);
    }
  };

  const handleAddToTimeline = async () => {
    if (!generatedBlob) return;
    const spoken =
      mode === 'dual' && secondText.trim()
        ? `${text.trim()} ${secondText.trim()}`
        : text.trim();
    const title = `Harfiyen_TTS_${voiceName}_${new Date().toTimeString().slice(0, 5).replace(':', '')}.wav`;
    await onAddVoiceoverToTimeline({
      wavBlob: generatedBlob,
      title,
      spokenText: spoken,
      syncCaptions,
    });
    onClose();
  };

  const handleDownloadWav = () => {
    if (!generatedUrl) return;
    const a = document.createElement('a');
    a.href = generatedUrl;
    a.download = `Harfiyen_Seslendirme_${voiceName}.wav`;
    a.click();
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-[2px] flex items-center justify-center p-4">
      <div className="w-full max-w-2xl max-h-[88vh] bg-[#111114] border border-[#27272E] rounded-lg overflow-hidden shadow-2xl flex flex-col">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[#242429] flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2">
            <AudioLines className="w-4 h-4 text-[#E5A93C]" />
            <h2 className="text-sm font-semibold text-[#F4F4F5]">
              {lang === 'tr'
                ? 'Harfiyen Seslendirme Stüdyosu (AI TTS & Dublaj)'
                : 'Harfiyen Voiceover Studio (AI TTS & Dubbing)'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-[#8E8E98] hover:text-white rounded transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* Mode Switcher: Single Narrator vs Dual-Speaker Podcast */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center bg-[#18181C] border border-[#242429] rounded-md p-0.5">
              <button
                type="button"
                onClick={() => setMode('single')}
                className={`flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded transition-colors ${
                  mode === 'single'
                    ? 'bg-[#2A2A34] text-white'
                    : 'text-[#8E8E98] hover:text-white'
                }`}
              >
                <Volume2 className="w-3.5 h-3.5" />
                {lang === 'tr' ? 'Tek Konuşmacı' : 'Single Narrator'}
              </button>
              <button
                type="button"
                onClick={() => setMode('dual')}
                className={`flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded transition-colors ${
                  mode === 'dual'
                    ? 'bg-[#2A2A34] text-white'
                    : 'text-[#8E8E98] hover:text-white'
                }`}
              >
                <Users className="w-3.5 h-3.5" />
                {lang === 'tr' ? 'Çift Konuşmacı (Podcast)' : 'Dual Speaker (Podcast)'}
              </button>
            </div>

            {existingTranscript.trim().length > 0 && (
              <button
                type="button"
                onClick={() => setText(existingTranscript.trim())}
                className="flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium bg-[#18181C] hover:bg-[#22222A] border border-[#27272E] text-[#E5A93C] rounded transition-colors"
              >
                <FileText className="w-3 h-3" />
                {lang === 'tr' ? 'Altyazı Metnini Al' : 'Load Transcript'}
              </button>
            )}
          </div>

          {/* Voice Persona Selector */}
          <div className="space-y-2">
            <p className="text-[11px] font-medium text-[#D4D4D8]">
              {mode === 'dual'
                ? lang === 'tr'
                  ? '1. Konuşmacı Sesi'
                  : 'Speaker 1 Voice'
                : lang === 'tr'
                  ? 'Ses Karakteri'
                  : 'Voice Persona'}
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
              {VOICES.map((v) => (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => setVoiceName(v.id)}
                  className={`py-1.5 px-2.5 text-left text-[11px] font-medium rounded border transition-colors truncate ${
                    voiceName === v.id
                      ? 'bg-[#22222A] border-[#E5A93C] text-white'
                      : 'bg-[#16161A] border-[#242429] text-[#A1A1AA] hover:text-white'
                  }`}
                >
                  {lang === 'tr' ? v.tr : v.en}
                </button>
              ))}
            </div>
          </div>

          {mode === 'dual' && (
            <div className="space-y-2">
              <p className="text-[11px] font-medium text-[#D4D4D8]">
                {lang === 'tr' ? '2. Konuşmacı Sesi' : 'Speaker 2 Voice'}
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                {VOICES.map((v) => (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => setSecondVoiceName(v.id)}
                    className={`py-1.5 px-2.5 text-left text-[11px] font-medium rounded border transition-colors truncate ${
                      secondVoiceName === v.id
                        ? 'bg-[#22222A] border-[#60A5FA] text-white'
                        : 'bg-[#16161A] border-[#242429] text-[#A1A1AA] hover:text-white'
                    }`}
                  >
                    {lang === 'tr' ? v.tr : v.en}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Tone & Speaking Direction Presets */}
          <div className="space-y-2">
            <p className="text-[11px] font-medium text-[#D4D4D8]">
              {lang === 'tr' ? 'Tonlama ve Anlatım Stili' : 'Delivery Style & Tone'}
            </p>
            <div className="flex flex-wrap gap-1.5">
              {STYLE_PRESETS.map((sp) => (
                <button
                  key={sp.id}
                  type="button"
                  onClick={() => setStylePrompt(sp.prompt)}
                  className={`px-2.5 py-1 text-[11px] rounded border transition-colors ${
                    stylePrompt === sp.prompt
                      ? 'bg-[#22222A] border-[#E5A93C] text-white'
                      : 'bg-[#16161A] border-[#242429] text-[#8E8E98] hover:text-white'
                  }`}
                >
                  {lang === 'tr' ? sp.tr : sp.en}
                </button>
              ))}
            </div>
            <input
              type="text"
              value={stylePrompt}
              onChange={(e) => setStylePrompt(e.target.value)}
              placeholder={
                lang === 'tr'
                  ? 'Özel yönetmen tonlama notu...'
                  : 'Custom voice direction...'
              }
              className="w-full bg-[#09090B] border border-[#242429] focus:border-[#E5A93C] rounded px-3 py-1.5 text-xs text-[#F4F4F5] focus:outline-none"
            />
          </div>

          {/* Script Inputs */}
          <div className="space-y-2">
            <label className="text-[11px] font-medium text-[#D4D4D8] block">
              {mode === 'dual'
                ? lang === 'tr'
                  ? '1. Konuşmacı Metni'
                  : 'Speaker 1 Script'
                : lang === 'tr'
                  ? 'Seslendirme Metni'
                  : 'Voiceover Script'}
            </label>
            <textarea
              rows={3}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={
                lang === 'tr'
                  ? 'Seslendirilecek metni buraya yazın...'
                  : 'Enter script to narrate...'
              }
              className="w-full bg-[#09090B] border border-[#27272E] focus:border-[#E5A93C] rounded-md p-3 text-sm text-[#F4F4F5] placeholder:text-[#5A5A64] focus:outline-none resize-none"
            />

            {mode === 'dual' && (
              <>
                <label className="text-[11px] font-medium text-[#D4D4D8] block">
                  {lang === 'tr' ? '2. Konuşmacı Yanıtı' : 'Speaker 2 Response'}
                </label>
                <textarea
                  rows={2}
                  value={secondText}
                  onChange={(e) => setSecondText(e.target.value)}
                  placeholder={
                    lang === 'tr'
                      ? 'Örn: Kesinlikle, yerel yapay zeka modelleri kurguyu çok hızlandırıyor!'
                      : 'e.g. Absolutely, local AI models make editing dramatically faster!'
                  }
                  className="w-full bg-[#09090B] border border-[#27272E] focus:border-[#60A5FA] rounded-md p-3 text-sm text-[#F4F4F5] placeholder:text-[#5A5A64] focus:outline-none resize-none"
                />
              </>
            )}
          </div>

          {/* Action Row */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <button
              type="button"
              onClick={handleBrowserPreview}
              className="flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-[#18181C] hover:bg-[#22222A] border border-[#27272E] text-[#D4D4D8] rounded-md transition-colors whitespace-nowrap"
            >
              {isBrowserSpeaking ? (
                <Square className="w-3 h-3 fill-current text-[#E5484D]" />
              ) : (
                <Play className="w-3 h-3 fill-current" />
              )}
              {isBrowserSpeaking
                ? lang === 'tr'
                  ? 'Ön Dinlemeyi Durdur'
                  : 'Stop Preview'
                : lang === 'tr'
                  ? 'Tarayıcı Ön Dinleme (Çevrimdışı)'
                  : 'Offline Browser Preview'}
            </button>

            <button
              type="button"
              disabled={!text.trim() || isGenerating}
              onClick={() => void handleGenerateTts()}
              className="flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-[#F4F4F5] hover:bg-white disabled:opacity-40 text-[#09090B] rounded-md transition-colors whitespace-nowrap"
            >
              {isGenerating ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <AudioLines className="w-3.5 h-3.5" />
              )}
              {isGenerating
                ? lang === 'tr'
                  ? 'Stüdyo Sesi Üretiliyor...'
                  : 'Generating Studio Audio...'
                : lang === 'tr'
                  ? 'Stüdyo Seslendirme Üret (WAV)'
                  : 'Generate Studio Voiceover (WAV)'}
            </button>
          </div>

          {error && (
            <div className="text-xs text-[#FCA5A5] bg-[#241316] border border-[#5C242B] rounded px-3 py-2">
              {error}
            </div>
          )}

          {/* Generated Audio Preview & Add to Timeline */}
          {generatedUrl && generatedBlob && (
            <div className="bg-[#16161A] border border-[#E5A93C]/60 rounded-md p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-[#F4F4F5]">
                  {lang === 'tr' ? 'Hazır Stüdyo Seslendirme (24kHz WAV)' : 'Ready Studio Voiceover (24kHz WAV)'}
                </span>
                <span className="text-[11px] font-mono text-[#E5A93C]">{generatedMeta}</span>
              </div>

              <audio ref={audioRef} src={generatedUrl} controls className="w-full h-9" />

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <label className="flex items-center gap-1.5 text-xs text-[#D4D4D8] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={syncCaptions}
                    onChange={(e) => setSyncCaptions(e.target.checked)}
                    className="accent-[#E5A93C]"
                  />
                  {lang === 'tr'
                    ? 'Kelime bazlı Harfiyen altyazısını otomatik ekle'
                    : 'Auto-sync word-by-word Harfiyen captions'}
                </label>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleDownloadWav}
                    className="flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-[#1F1F26] hover:bg-[#2A2A34] border border-[#2F2F38] text-[#D4D4D8] rounded transition-colors"
                  >
                    <Download className="w-3.5 h-3.5" />
                    WAV
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleAddToTimeline()}
                    className="flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold bg-[#E5A93C] hover:bg-[#F5C15C] text-[#09090B] rounded transition-colors whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    {lang === 'tr' ? 'A1 Kanalına Ekle' : 'Add to Track A1'}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
