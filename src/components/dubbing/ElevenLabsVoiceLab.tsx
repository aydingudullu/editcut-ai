import React, { useEffect, useMemo, useState } from 'react';
import { Loader2, Mic2, Plus, Sparkles, Wand2 } from 'lucide-react';
import type { Language, MediaAsset, TimelineClip } from '../../types/studio';
import type { DubProviderCapabilities, DubProviderId } from '../../engine/dubbingCatalog';
import {
  audioExtensionFor,
  base64ToBlob,
  blobToBase64,
  changeTtsVoice,
  cloneTtsVoice,
  designTtsVoice,
  saveDesignedTtsVoice,
  type DesignPreview,
} from '../../engine/ttsStudioApi';

type LabTab = 'clone' | 'design' | 'changer';

interface Props {
  lang: Language;
  provider: DubProviderId;
  capabilities?: DubProviderCapabilities;
  /** Voice id the dubbing panel uses now (target for the voice changer). */
  currentVoiceId: string;
  selectedClip: TimelineClip | null;
  assets: MediaAsset[];
  /** Makes a new voice the selected one and reloads the voice list. */
  onVoiceCreated: (voice: { voiceId: string; name: string }) => void;
  /** Puts generated audio into the media library and returns once it is there. */
  onRegisterAudio?: (payload: { blob: Blob; title: string }) => Promise<unknown>;
  /** Puts generated audio on the timeline (and in the media library). */
  onAddToTimeline: (payload: { blob: Blob; title: string; spokenText: string }) => Promise<void>;
}

const MAX_SAMPLE_BYTES = 10 * 1024 * 1024;

const btn =
  'flex items-center justify-center gap-1.5 px-2 py-1.5 text-[11px] font-medium rounded border transition-colors disabled:opacity-40';
const input =
  'w-full bg-cc-surface border border-cc-border rounded px-2 py-1 text-[11px] text-cc-text placeholder:text-cc-muted focus:outline-none focus:border-[#E5A93C]';

/**
 * ElevenLabs voice tools: clone a voice from samples (with a consent check),
 * design a voice from a description, and convert a selected audio clip to
 * another voice. Results land in the media library and, on request, the
 * timeline.
 */
export const ElevenLabsVoiceLab: React.FC<Props> = ({
  lang,
  provider,
  capabilities,
  currentVoiceId,
  selectedClip,
  assets,
  onVoiceCreated,
  onRegisterAudio,
  onAddToTimeline,
}) => {
  const tr = lang === 'tr';
  const tabs = useMemo(
    () =>
      [
        capabilities?.voiceClone !== false && { id: 'clone' as const, label: tr ? 'Ses Klonla' : 'Clone' },
        capabilities?.voiceDesign !== false && { id: 'design' as const, label: tr ? 'Ses Tasarla' : 'Design' },
        capabilities?.voiceChanger !== false && { id: 'changer' as const, label: tr ? 'Ses Dönüştür' : 'Change' },
      ].filter(Boolean) as Array<{ id: LabTab; label: string }>,
    [capabilities, tr]
  );
  const [tab, setTab] = useState<LabTab>('clone');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Clone
  const [cloneName, setCloneName] = useState('');
  const [cloneFiles, setCloneFiles] = useState<File[]>([]);
  const [cloneDenoise, setCloneDenoise] = useState(true);
  const [cloneConsent, setCloneConsent] = useState(false);

  // Design
  const [designDesc, setDesignDesc] = useState('');
  const [designText, setDesignText] = useState('');
  const [designName, setDesignName] = useState('');
  const [previews, setPreviews] = useState<Array<DesignPreview & { url: string }>>([]);
  const [pickedPreview, setPickedPreview] = useState<string | null>(null);

  // Changer
  const [changerResult, setChangerResult] = useState<{ blob: Blob; url: string; title: string } | null>(null);

  useEffect(() => {
    return () => {
      previews.forEach((p) => URL.revokeObjectURL(p.url));
    };
  }, [previews]);
  useEffect(() => {
    return () => {
      if (changerResult) URL.revokeObjectURL(changerResult.url);
    };
  }, [changerResult]);

  const activeTab = tabs.some((t) => t.id === tab) ? tab : tabs[0]?.id;
  if (!activeTab) return null;

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : tr ? 'İşlem başarısız.' : 'Request failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleClone = () =>
    run(async () => {
      if (!cloneConsent) throw new Error(tr ? 'Önce izin kutusunu işaretleyin.' : 'Tick the consent box first.');
      if (!cloneName.trim()) throw new Error(tr ? 'Klon için bir ad girin.' : 'Name the voice.');
      if (cloneFiles.length === 0) throw new Error(tr ? 'En az bir ses örneği seçin.' : 'Add at least one sample.');
      const files = await Promise.all(
        cloneFiles.map(async (f) => ({
          name: f.name,
          mimeType: f.type || 'audio/mpeg',
          dataBase64: await blobToBase64(f),
        }))
      );
      const voice = await cloneTtsVoice({
        provider,
        name: cloneName.trim(),
        files,
        removeBackgroundNoise: cloneDenoise,
        consent: true,
      });
      onVoiceCreated(voice);
      setNotice(
        tr
          ? `"${voice.name}" sesi oluşturuldu ve dublaj sesi olarak seçildi.`
          : `"${voice.name}" was created and selected for dubbing.`
      );
      setCloneFiles([]);
      setCloneConsent(false);
    });

  const handleDesign = () =>
    run(async () => {
      const result = await designTtsVoice({
        provider,
        description: designDesc.trim(),
        text: designText.trim() || undefined,
      });
      previews.forEach((p) => URL.revokeObjectURL(p.url));
      const withUrls = result.map((p) => ({
        ...p,
        url: URL.createObjectURL(base64ToBlob(p.audioBase64, p.mimeType || 'audio/mpeg')),
      }));
      setPreviews(withUrls);
      setPickedPreview(withUrls[0]?.generatedVoiceId ?? null);
      if (withUrls.length === 0) setNotice(tr ? 'Önizleme gelmedi, tarifi değiştirip yeniden deneyin.' : 'No previews came back.');
    });

  const handleSaveDesign = () =>
    run(async () => {
      if (!pickedPreview) throw new Error(tr ? 'Bir önizleme seçin.' : 'Pick a preview.');
      const voice = await saveDesignedTtsVoice({
        provider,
        generatedVoiceId: pickedPreview,
        name: designName.trim() || (tr ? 'ClipCut tasarım sesi' : 'ClipCut designed voice'),
        description: designDesc.trim(),
      });
      onVoiceCreated(voice);
      setNotice(tr ? `"${voice.name}" kaydedildi ve seçildi.` : `"${voice.name}" saved and selected.`);
    });

  const selectedAsset = selectedClip ? assets.find((a) => a.id === selectedClip.assetId) : undefined;
  const changerSourceOk =
    !!selectedClip && !!selectedAsset && (selectedClip.type === 'audio' || selectedClip.type === 'video');

  const handleChange = () =>
    run(async () => {
      if (!selectedClip || !selectedAsset) {
        throw new Error(tr ? 'Timeline\'da bir ses ya da video klibi seçin.' : 'Select an audio or video clip.');
      }
      if (!currentVoiceId) throw new Error(tr ? 'Hedef sesi seçin.' : 'Pick a target voice.');
      const source = selectedAsset.file ?? (await (await fetch(selectedAsset.url)).blob());
      if (source.size > 20 * 1024 * 1024) {
        throw new Error(tr ? 'Dönüştürülecek dosya en fazla 20 MB olabilir.' : 'The file must be under 20 MB.');
      }
      const result = await changeTtsVoice({
        provider,
        voiceId: currentVoiceId,
        audioBase64: await blobToBase64(source),
        mimeType: source.type || undefined,
        removeBackgroundNoise: true,
      });
      const base = (selectedAsset.name || 'ses').replace(/\.[a-z0-9]+$/i, '');
      const title = `${base}_ses_donusumu.${audioExtensionFor(result.mimeType)}`;
      if (changerResult) URL.revokeObjectURL(changerResult.url);
      setChangerResult({ blob: result.blob, url: URL.createObjectURL(result.blob), title });
      if (onRegisterAudio) await onRegisterAudio({ blob: result.blob, title });
      setNotice(tr ? 'Dönüştürülen ses medya alanına eklendi.' : 'Converted audio added to the media library.');
    });

  return (
    <div className="space-y-2 pt-2 border-t border-cc-border">
      <div className="flex items-center gap-1.5 text-[11px] font-semibold text-cc-text">
        <Sparkles className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
        {tr ? 'Ses Laboratuvarı' : 'Voice Lab'}
      </div>
      <div className="grid grid-cols-3 gap-1">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`${btn} ${
              activeTab === t.id
                ? 'bg-cc-hover border-[#E5A93C] text-cc-text'
                : 'bg-cc-surface border-cc-border text-cc-muted hover:text-cc-text'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {activeTab === 'clone' && (
        <div className="space-y-1.5">
          <input
            type="text"
            value={cloneName}
            onChange={(e) => setCloneName(e.target.value)}
            maxLength={60}
            placeholder={tr ? 'Sesin adı (örn. Aydın sunucu)' : 'Voice name'}
            className={input}
          />
          <label className="block text-[10.5px] text-cc-muted">
            {tr
              ? '1–5 temiz ses örneği (toplam 1–2 dakika konuşma önerilir, dosya başı en fazla 10 MB)'
              : '1–5 clean samples (1–2 minutes of speech in total, up to 10 MB each)'}
            <input
              type="file"
              accept="audio/*,video/mp4"
              multiple
              onChange={(e) => {
                const picked = Array.from(e.target.files ?? []).slice(0, 5);
                const tooBig = picked.find((f) => f.size > MAX_SAMPLE_BYTES);
                if (tooBig) {
                  setError(tr ? `${tooBig.name} 10 MB'tan büyük.` : `${tooBig.name} is over 10 MB.`);
                  return;
                }
                setError(null);
                setCloneFiles(picked);
              }}
              className="mt-1 block w-full text-[10.5px] text-cc-secondary file:mr-2 file:rounded file:border-0 file:bg-cc-subtle file:px-2 file:py-1 file:text-[10.5px] file:text-cc-text"
            />
          </label>
          {cloneFiles.length > 0 && (
            <p className="text-[10px] text-cc-muted truncate">{cloneFiles.map((f) => f.name).join(', ')}</p>
          )}
          <label className="flex items-center gap-1.5 text-[10.5px] text-cc-secondary">
            <input type="checkbox" checked={cloneDenoise} onChange={(e) => setCloneDenoise(e.target.checked)} />
            {tr ? 'Arka plan gürültüsünü temizle' : 'Remove background noise'}
          </label>
          <label className="flex items-start gap-1.5 text-[10.5px] text-cc-text bg-amber-50 dark:bg-amber-950/40 border border-[#E5A93C]/40 rounded px-2 py-1.5 leading-snug">
            <input
              type="checkbox"
              checked={cloneConsent}
              onChange={(e) => setCloneConsent(e.target.checked)}
              className="mt-0.5"
            />
            <span>
              {tr
                ? 'Bu ses bana ait ya da sahibinden klonlamak için açık izin aldım. İzinsiz ses klonlamak yasal sorun doğurabilir.'
                : 'This is my own voice, or I have the owner\'s explicit permission to clone it.'}
            </span>
          </label>
          <button
            type="button"
            disabled={busy || !cloneConsent || !cloneName.trim() || cloneFiles.length === 0}
            onClick={handleClone}
            className={`${btn} w-full bg-[#E5A93C] border-[#E5A93C] text-[#1A1206] hover:bg-[#F0B64A]`}
          >
            {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Mic2 className="w-3 h-3" />}
            {tr ? 'Sesi Klonla' : 'Clone Voice'}
          </button>
        </div>
      )}

      {activeTab === 'design' && (
        <div className="space-y-1.5">
          <textarea
            value={designDesc}
            onChange={(e) => setDesignDesc(e.target.value)}
            rows={3}
            maxLength={1000}
            placeholder={
              tr
                ? 'Sesi tarif edin: yaş, cinsiyet, ton, aksan, tempo (en az 20 karakter). Örn. "Otuzlarında, sıcak ve güven veren, hafif boğuk sesli Türk erkek belgesel anlatıcısı"'
                : 'Describe the voice: age, gender, tone, accent, pace (20+ characters).'
            }
            className={`${input} resize-none`}
          />
          <input
            type="text"
            value={designText}
            onChange={(e) => setDesignText(e.target.value)}
            maxLength={1000}
            placeholder={
              tr
                ? 'Önizleme metni (en az 100 karakter; boşsa otomatik metin kullanılır)'
                : 'Preview text (100+ characters; blank uses generated text)'
            }
            className={input}
          />
          <button
            type="button"
            disabled={busy || designDesc.trim().length < 20}
            onClick={handleDesign}
            className={`${btn} w-full bg-cc-subtle border-cc-border text-cc-text hover:bg-cc-hover`}
          >
            {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Wand2 className="w-3 h-3" />}
            {tr ? 'Önizlemeleri Oluştur' : 'Generate Previews'}
          </button>
          {previews.length > 0 && (
            <div className="space-y-1">
              {previews.map((p, i) => (
                <label key={p.generatedVoiceId} className="flex items-center gap-1.5 text-[10.5px] text-cc-secondary">
                  <input
                    type="radio"
                    name="eleven-design-preview"
                    checked={pickedPreview === p.generatedVoiceId}
                    onChange={() => setPickedPreview(p.generatedVoiceId)}
                  />
                  <span className="shrink-0">{tr ? `Seçenek ${i + 1}` : `Option ${i + 1}`}</span>
                  <audio src={p.url} controls className="h-6 min-w-0 flex-1" />
                </label>
              ))}
              <input
                type="text"
                value={designName}
                onChange={(e) => setDesignName(e.target.value)}
                maxLength={60}
                placeholder={tr ? 'Kaydedilecek ad' : 'Name to save as'}
                className={input}
              />
              <button
                type="button"
                disabled={busy || !pickedPreview}
                onClick={handleSaveDesign}
                className={`${btn} w-full bg-[#E5A93C] border-[#E5A93C] text-[#1A1206] hover:bg-[#F0B64A]`}
              >
                <Plus className="w-3 h-3" />
                {tr ? 'Sesi Kaydet ve Seç' : 'Save & Select'}
              </button>
            </div>
          )}
        </div>
      )}

      {activeTab === 'changer' && (
        <div className="space-y-1.5">
          <p className="text-[10.5px] text-cc-muted leading-snug">
            {changerSourceOk
              ? tr
                ? `Seçili klip "${selectedAsset!.name}" şu an seçili ElevenLabs sesine dönüştürülür; konuşmanın ritmi ve duygusu korunur.`
                : `"${selectedAsset!.name}" is converted to the selected ElevenLabs voice, keeping timing and emotion.`
              : tr
                ? 'Timeline\'da bir ses ya da video klibi seçin; konuşma seçili ElevenLabs sesine dönüştürülür.'
                : 'Select an audio or video clip on the timeline to convert its speech to the selected voice.'}
          </p>
          <button
            type="button"
            disabled={busy || !changerSourceOk || !currentVoiceId}
            onClick={handleChange}
            className={`${btn} w-full bg-cc-subtle border-cc-border text-cc-text hover:bg-cc-hover`}
          >
            {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Wand2 className="w-3 h-3" />}
            {tr ? 'Sesi Dönüştür' : 'Convert Voice'}
          </button>
          {changerResult && (
            <div className="space-y-1">
              <audio src={changerResult.url} controls className="w-full h-7" />
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  run(() =>
                    onAddToTimeline({ blob: changerResult.blob, title: changerResult.title, spokenText: '' })
                  )
                }
                className={`${btn} w-full bg-[#E5A93C] border-[#E5A93C] text-[#1A1206] hover:bg-[#F0B64A]`}
              >
                <Plus className="w-3 h-3" />
                {tr ? 'Timeline\'a Ekle' : 'Add to Timeline'}
              </button>
            </div>
          )}
        </div>
      )}

      {notice && (
        <p className="text-[10.5px] text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 border border-[#2FB37E]/35 rounded px-2 py-1">
          {notice}
        </p>
      )}
      {error && (
        <p className="text-[10.5px] text-red-600 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-400/40 rounded px-2 py-1">
          {error}
        </p>
      )}
    </div>
  );
};
