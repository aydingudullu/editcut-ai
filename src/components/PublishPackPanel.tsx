import React, { useEffect, useMemo, useState } from 'react';
import { Check, ClipboardCopy, Download, Megaphone } from 'lucide-react';
import type { ProjectState } from '../types/studio';
import { buildPublishPack, publishPackText } from '../engine/publishPack';
import { saveBlobToDisk } from '../engine/storageBridge';

type Platform = 'youtube' | 'shorts' | 'tiktok' | 'instagram';

interface Props {
  lang: string;
  project: ProjectState;
}

export const PublishPackPanel: React.FC<Props> = ({ lang, project }) => {
  const tr = lang === 'tr';
  const [open, setOpen] = useState(false);
  const [platform, setPlatform] = useState<Platform>(project.aspectRatio === '9:16' ? 'shorts' : 'youtube');
  const [copied, setCopied] = useState<string | null>(null);

  const totalSec = useMemo(
    () => project.clips.reduce((m, c) => Math.max(m, c.startTime + c.duration), 0),
    [project.clips]
  );
  const pack = useMemo(
    () =>
      open
        ? buildPublishPack({
            projectName: project.name,
            captions: project.captions,
            markers: project.markers,
            totalSec,
            lang: tr ? 'tr' : 'en',
          })
        : null,
    [open, project.name, project.captions, project.markers, totalSec, tr]
  );

  // Editable copies of the drafted fields; reset when the draft changes.
  const [fields, setFields] = useState<{ title: string; body: string }>({ title: '', body: '' });
  useEffect(() => {
    if (!pack) return;
    const f =
      platform === 'youtube'
        ? { title: pack.youtube.title, body: pack.youtube.description }
        : platform === 'shorts'
          ? { title: pack.shorts.title, body: pack.shorts.description }
          : platform === 'tiktok'
            ? { title: '', body: pack.tiktok.caption }
            : { title: '', body: pack.instagram.caption };
    setFields(f);
  }, [pack, platform]);

  const copy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
      setTimeout(() => setCopied(null), 1500);
    } catch {
      setCopied(null);
    }
  };

  const tabs: { id: Platform; label: string }[] = [
    { id: 'youtube', label: 'YouTube' },
    { id: 'shorts', label: 'Shorts' },
    { id: 'tiktok', label: 'TikTok' },
    { id: 'instagram', label: 'Reels' },
  ];
  const limit = platform === 'youtube' || platform === 'shorts' ? 5000 : 2200;

  return (
    <div className="border border-cc-border rounded-md p-3 space-y-2">
      <button type="button" onClick={() => setOpen((v) => !v)} className="w-full flex items-center justify-between text-left">
        <span className="text-[12px] font-semibold text-cc-text flex items-center gap-1.5">
          <Megaphone className="w-3.5 h-3.5 text-[#E5A93C]" />
          {tr ? 'Yayın paketi: başlık, açıklama, etiketler' : 'Publish pack: title, description, hashtags'}
        </span>
        <span className="text-[10px] text-cc-muted">{open ? (tr ? 'Gizle' : 'Hide') : tr ? 'Hazırla' : 'Draft'}</span>
      </button>
      {open && pack && (
        <div className="space-y-2">
          <p className="text-[10px] text-cc-muted leading-snug">
            {tr
              ? 'Deşifre ve bölüm işaretlerinden taslak. Düzenleyip kopyala; ClipCut hiçbir yere paylaşım yapmaz.'
              : 'Drafted from the transcript and chapter markers. Edit and copy; ClipCut does not post anywhere.'}
          </p>
          <div className="flex gap-1">
            {tabs.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setPlatform(t.id)}
                className={`px-2 py-0.5 rounded text-[10px] border ${platform === t.id ? 'border-cc-accent text-cc-accent-ink bg-cc-accent-soft' : 'border-cc-border text-cc-secondary'}`}
              >
                {t.label}
              </button>
            ))}
          </div>
          {(platform === 'youtube' || platform === 'shorts') && (
            <div className="flex gap-1.5 items-start">
              <input
                value={fields.title}
                maxLength={100}
                onChange={(e) => setFields((f) => ({ ...f, title: e.target.value }))}
                className="flex-1 min-w-0 bg-cc-canvas border border-cc-border rounded px-2 py-1 text-[11px] text-cc-text"
                aria-label={tr ? 'Başlık' : 'Title'}
              />
              <button type="button" onClick={() => void copy('title', fields.title)} className="p-1 rounded border border-cc-border text-cc-secondary" title={tr ? 'Kopyala' : 'Copy'}>
                {copied === 'title' ? <Check className="w-3 h-3" /> : <ClipboardCopy className="w-3 h-3" />}
              </button>
            </div>
          )}
          <div className="flex gap-1.5 items-start">
            <textarea
              value={fields.body}
              maxLength={limit}
              rows={7}
              onChange={(e) => setFields((f) => ({ ...f, body: e.target.value }))}
              className="flex-1 min-w-0 bg-cc-canvas border border-cc-border rounded px-2 py-1 text-[11px] text-cc-text font-mono leading-snug"
              aria-label={tr ? 'Açıklama' : 'Description'}
            />
            <button type="button" onClick={() => void copy('body', fields.body)} className="p-1 rounded border border-cc-border text-cc-secondary" title={tr ? 'Kopyala' : 'Copy'}>
              {copied === 'body' ? <Check className="w-3 h-3" /> : <ClipboardCopy className="w-3 h-3" />}
            </button>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-[10px] text-cc-muted">
              {fields.body.length}/{limit}
              {pack.chapters.length > 0 && ` · ${pack.chapters.length} ${tr ? 'bölüm' : 'chapters'}`}
            </span>
            <button
              type="button"
              onClick={() =>
                void saveBlobToDisk(
                  new Blob([publishPackText(pack, tr ? 'tr' : 'en')], { type: 'text/plain;charset=utf-8' }),
                  `${(project.name || 'clipcut').replace(/[^\p{L}\p{N}]+/gu, '_')}_yayin.txt`,
                  'text/plain'
                )
              }
              className="flex items-center gap-1 px-2 py-1 rounded border border-cc-border text-[10px] text-cc-secondary"
            >
              <Download className="w-3 h-3" />
              {tr ? 'Tüm platformlar (.txt)' : 'All platforms (.txt)'}
            </button>
          </div>
          {pack.warnings.map((w) => (
            <p key={w} className="text-[10px] text-amber-500">
              {w}
            </p>
          ))}
        </div>
      )}
    </div>
  );
};
