import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Command, Search, X } from 'lucide-react';
import type { Language } from '../types/studio';

export type CommandCategory = 'editing' | 'ai' | 'workspace' | 'project';

export interface PaletteCommand {
  id: string;
  title: string;
  subtitle?: string;
  category: CommandCategory;
  shortcut?: string;
  keywords?: string[];
  disabled?: boolean;
  onSelect: () => void;
}

export function filterPaletteCommands(
  commands: PaletteCommand[],
  query: string
): PaletteCommand[] {
  const q = query.trim().toLowerCase();
  if (!q) return commands;
  const tokens = q.split(/\s+/).filter(Boolean);
  return commands.filter((cmd) => {
    const haystack = [
      cmd.title,
      cmd.subtitle ?? '',
      ...(cmd.keywords ?? []),
      cmd.shortcut ?? '',
    ]
      .join(' ')
      .toLowerCase();
    return tokens.every((tok) => haystack.includes(tok));
  });
}

const CATEGORY_LABELS: Record<CommandCategory, { tr: string; en: string }> = {
  editing: { tr: 'Kurgu & Zaman Çizelgesi', en: 'Editing & Timeline' },
  ai: { tr: 'Yapay Zeka & Altyazı', en: 'AI & Captions' },
  workspace: { tr: 'Çalışma Alanı & Görünüm', en: 'Workspace & View' },
  project: { tr: 'Proje & Dışa Aktarım', en: 'Project & Export' },
};

export interface CommandPaletteModalProps {
  isOpen: boolean;
  lang: Language;
  commands: PaletteCommand[];
  onClose: () => void;
}

export function CommandPaletteModal({
  isOpen,
  lang,
  commands,
  onClose,
}: CommandPaletteModalProps) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const filtered = useMemo(() => filterPaletteCommands(commands, query), [commands, query]);

  useEffect(() => {
    if (!isOpen) return;
    setQuery('');
    setActiveIndex(0);
    const id = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(id);
  }, [isOpen]);

  useEffect(() => {
    if (activeIndex >= filtered.length) {
      setActiveIndex(Math.max(0, filtered.length - 1));
    }
  }, [activeIndex, filtered.length]);

  if (!isOpen) return null;

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (filtered.length > 0) setActiveIndex((i) => (i + 1) % filtered.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (filtered.length > 0) setActiveIndex((i) => (i - 1 + filtered.length) % filtered.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const chosen = filtered[activeIndex];
      if (chosen && !chosen.disabled) {
        onClose();
        chosen.onSelect();
      }
    }
  };

  // Group filtered commands while keeping flat navigation index aligned
  const grouped: Array<{ category: CommandCategory; items: Array<{ cmd: PaletteCommand; flatIdx: number }> }> = [];
  const catOrder: CommandCategory[] = ['editing', 'ai', 'workspace', 'project'];
  for (const cat of catOrder) {
    const items: Array<{ cmd: PaletteCommand; flatIdx: number }> = [];
    filtered.forEach((cmd, idx) => {
      if (cmd.category === cat) items.push({ cmd, flatIdx: idx });
    });
    if (items.length > 0) grouped.push({ category: cat, items });
  }

  return (
    <div
      className="fixed inset-0 z-[90] bg-black/55 backdrop-blur-[2px] flex items-start justify-center pt-[12vh] px-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={lang === 'tr' ? 'Komut Paleti' : 'Command Palette'}
        onKeyDown={handleKeyDown}
        className="w-full max-w-xl bg-cc-surface border border-cc-strong rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[68vh]"
      >
        {/* Search Input */}
        <div className="flex items-center gap-2.5 px-3.5 py-3 border-b border-cc-border">
          <Search className="w-4 h-4 text-cc-muted shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            placeholder={
              lang === 'tr'
                ? 'Komut ara... (ör. kes, sessizlik, 9:16, dışa aktar, renk)'
                : 'Search commands... (e.g. split, silence, 9:16, export, color)'
            }
            className="flex-1 bg-transparent text-sm text-cc-text placeholder:text-cc-muted focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-cc-muted hover:text-cc-text rounded-md hover:bg-cc-subtle"
            title="Esc"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Command List */}
        <div className="flex-1 overflow-y-auto p-2 space-y-2.5">
          {filtered.length === 0 ? (
            <div className="py-10 text-center text-xs text-cc-muted">
              {lang === 'tr' ? 'Eşleşen komut bulunamadı.' : 'No matching commands found.'}
            </div>
          ) : (
            grouped.map((group) => (
              <div key={group.category} className="space-y-0.5">
                <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-cc-muted">
                  {CATEGORY_LABELS[group.category][lang]}
                </div>
                {group.items.map(({ cmd, flatIdx }) => {
                  const isActive = flatIdx === activeIndex;
                  return (
                    <button
                      key={cmd.id}
                      type="button"
                      disabled={cmd.disabled}
                      onMouseEnter={() => setActiveIndex(flatIdx)}
                      onClick={() => {
                        if (cmd.disabled) return;
                        onClose();
                        cmd.onSelect();
                      }}
                      className={`w-full flex items-center justify-between gap-3 px-2.5 py-2 rounded-lg text-left transition-colors disabled:opacity-40 ${
                        isActive
                          ? 'bg-cc-accent-soft text-cc-text'
                          : 'text-cc-secondary hover:bg-cc-subtle hover:text-cc-text'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-cc-text truncate">
                          {cmd.title}
                        </div>
                        {cmd.subtitle && (
                          <div className="text-[11px] text-cc-muted truncate">
                            {cmd.subtitle}
                          </div>
                        )}
                      </div>
                      {cmd.shortcut && (
                        <kbd className="shrink-0 font-mono tabular-nums text-[10.5px] text-cc-muted px-1.5 py-0.5 rounded bg-cc-subtle border border-cc-border">
                          {cmd.shortcut}
                        </kbd>
                      )}
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>

        {/* Minimal Footer Legend */}
        <div className="px-3.5 py-2 border-t border-cc-border bg-cc-subtle/50 flex items-center justify-between text-[10.5px] text-cc-muted">
          <span className="inline-flex items-center gap-1.5">
            <Command className="w-3 h-3" />
            {lang === 'tr' ? '↑↓ gezin · Enter çalıştır · Esc kapat' : '↑↓ navigate · Enter run · Esc close'}
          </span>
          <span className="font-mono tabular-nums">
            {filtered.length} {lang === 'tr' ? 'komut' : 'commands'}
          </span>
        </div>
      </div>
    </div>
  );
}
