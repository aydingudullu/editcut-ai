import React, { useCallback, useEffect, useState } from 'react';
import { Download, Palette, Save, Trash2, Upload } from 'lucide-react';
import type { CaptionStyle, LogoOverlayConfig } from '../types/studio';
import {
  MAX_BRAND_FILE_BYTES,
  brandKitFileName,
  buildBrandKit,
  deleteBrandKit,
  listBrandKits,
  parseBrandKit,
  saveBrandKit,
  serializeBrandKit,
  sessionFontData,
  type BrandKit,
} from '../engine/brandKit';
import { saveBlobToDisk } from '../engine/storageBridge';

interface BrandKitPanelProps {
  lang: string;
  captionStyle: CaptionStyle;
  logoOverlay?: LogoOverlayConfig;
  customFonts: string[];
  onApplyBrandKit: (kit: BrandKit) => void;
}

export const BrandKitPanel: React.FC<BrandKitPanelProps> = ({
  lang,
  captionStyle,
  logoOverlay,
  customFonts,
  onApplyBrandKit,
}) => {
  const tr = lang === 'tr';
  const [kits, setKits] = useState<BrandKit[]>([]);
  const [name, setName] = useState('');
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const [available, setAvailable] = useState(true);
  const fileRef = React.useRef<HTMLInputElement>(null);

  const refresh = useCallback(async () => {
    try {
      setKits(await listBrandKits());
      setAvailable(true);
    } catch {
      setAvailable(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const save = async (existing?: BrandKit) => {
    const kitName = existing?.name ?? name.trim();
    if (!kitName) {
      setMessage({ text: tr ? 'Kite bir ad ver.' : 'Give the kit a name.', error: true });
      return;
    }
    const { kit, missingFonts } = buildBrandKit({ captionStyle, logoOverlay, customFonts }, kitName, sessionFontData(), existing);
    try {
      await saveBrandKit(kit);
      setName('');
      await refresh();
      setMessage({
        text: missingFonts.length
          ? tr
            ? `"${kit.name}" kaydedildi. Bu oturumda yüklenmediği için şu fontlar kite eklenemedi: ${missingFonts.join(', ')}. Fontu yeniden yükleyip kiti güncelleyebilirsin.`
            : `Saved "${kit.name}". These fonts were not uploaded in this session, so they are not in the kit: ${missingFonts.join(', ')}. Upload them again and update the kit.`
          : tr
            ? `"${kit.name}" kaydedildi.`
            : `Saved "${kit.name}".`,
        error: missingFonts.length > 0,
      });
    } catch (err) {
      setMessage({ text: err instanceof Error ? err.message : String(err), error: true });
    }
  };

  const importFile = async (file: File) => {
    if (file.size > MAX_BRAND_FILE_BYTES) {
      setMessage({ text: tr ? 'Dosya çok büyük.' : 'File is too large.', error: true });
      return;
    }
    const res = parseBrandKit(await file.text());
    if (!res.ok) {
      setMessage({
        text:
          res.error === 'newer_version'
            ? tr
              ? 'Bu kit daha yeni bir sürümle kaydedilmiş.'
              : 'This kit was saved by a newer version.'
            : tr
              ? 'Bu dosya bir ClipCut marka kiti değil.'
              : 'This file is not a ClipCut brand kit.',
        error: true,
      });
      return;
    }
    try {
      await saveBrandKit(res.kit);
      await refresh();
      setMessage({
        text: res.dropped.length
          ? tr
            ? `"${res.kit.name}" eklendi; güvenli olmayan veya çok büyük ${res.dropped.length} parça atlandı.`
            : `Added "${res.kit.name}"; skipped ${res.dropped.length} unsafe or oversized part(s).`
          : tr
            ? `"${res.kit.name}" eklendi.`
            : `Added "${res.kit.name}".`,
        error: res.dropped.length > 0,
      });
    } catch (err) {
      setMessage({ text: err instanceof Error ? err.message : String(err), error: true });
    }
  };

  const btn =
    'flex items-center justify-center gap-1 px-2 py-1 rounded border border-cc-border bg-cc-surface text-[10px] text-cc-secondary hover:border-[#3A3A46] disabled:opacity-40';

  return (
    <div className="bg-cc-surface border border-cc-border rounded-md p-3 space-y-2.5">
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-semibold text-cc-text flex items-center gap-1.5">
          <Palette className="w-3.5 h-3.5 text-[#E5A93C]" />
          {tr ? 'Marka Kiti' : 'Brand Kit'}
        </span>
        <button type="button" onClick={() => fileRef.current?.click()} className="text-[10px] font-medium text-cc-accent-ink hover:underline flex items-center gap-1">
          <Upload className="w-3 h-3" />
          {tr ? 'Kit yükle' : 'Import'}
        </button>
        <input
          ref={fileRef}
          type="file"
          accept=".json,application/json"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) void importFile(f);
          }}
        />
      </div>
      <p className="text-[10px] text-cc-muted leading-snug">
        {tr
          ? 'Altyazı görünümü, logo ve fontları tek bir adla kaydet; her projede tek tıkla uygula ya da dosya olarak paylaş.'
          : 'Save the caption look, logo and fonts under one name, apply them to any project in one click, or share them as a file.'}
      </p>
      {!available ? (
        <p className="text-[10px] text-red-500">{tr ? 'Bu tarayıcıda kit deposu kullanılamıyor.' : 'Kit storage is not available in this browser.'}</p>
      ) : (
        <>
          <div className="flex gap-1.5">
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={60}
              placeholder={tr ? 'Kit adı (ör. Kanal ana stil)' : 'Kit name (e.g. Channel main look)'}
              className="flex-1 min-w-0 bg-cc-canvas border border-cc-border rounded px-2 py-1 text-[11px] text-cc-text"
            />
            <button type="button" onClick={() => void save()} className={btn}>
              <Save className="w-3 h-3" />
              {tr ? 'Kaydet' : 'Save'}
            </button>
          </div>
          {kits.length > 0 && (
            <ul className="space-y-1">
              {kits.map((k) => (
                <li key={k.id} className="flex items-center gap-1.5 text-[11px]">
                  {k.logo ? (
                    <img src={k.logo.dataUrl} alt="" className="w-5 h-5 object-contain rounded bg-cc-canvas" />
                  ) : (
                    <span className="w-5 h-5 rounded" style={{ background: k.caption.activeColor || k.caption.textColor || '#444' }} />
                  )}
                  <span className="flex-1 min-w-0 truncate text-cc-secondary" title={k.name}>
                    {k.name}
                    <span className="text-cc-muted">
                      {' '}
                      · {[k.caption.fontFamily, k.logo ? (tr ? 'logo' : 'logo') : null, k.fonts.length ? `${k.fonts.length} font` : null].filter(Boolean).join(' · ')}
                    </span>
                  </span>
                  <button type="button" onClick={() => onApplyBrandKit(k)} className={btn} title={tr ? 'Bu projeye uygula' : 'Apply to this project'}>
                    {tr ? 'Uygula' : 'Apply'}
                  </button>
                  <button type="button" onClick={() => void save(k)} className={btn} title={tr ? 'Mevcut görünümle güncelle' : 'Update with the current look'}>
                    <Save className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void saveBlobToDisk(new Blob([serializeBrandKit(k)], { type: 'application/json' }), brandKitFileName(k), 'application/json')}
                    className={btn}
                    title={tr ? 'Dosya olarak indir' : 'Download as a file'}
                  >
                    <Download className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      if (!window.confirm(tr ? `"${k.name}" silinsin mi?` : `Delete "${k.name}"?`)) return;
                      await deleteBrandKit(k.id);
                      await refresh();
                    }}
                    className={btn}
                    title={tr ? 'Sil' : 'Delete'}
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {message && <p className={`text-[10px] ${message.error ? 'text-amber-500' : 'text-cc-muted'}`}>{message.text}</p>}
    </div>
  );
};
