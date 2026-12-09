import React from 'react';
import { AspectRatio, type Language, type ProjectState } from '../../types/studio';
import { Check } from 'lucide-react';

export interface AspectRatioMenuProps {
  commitProject: (updater: (prev: ProjectState) => ProjectState, recordHistory?: boolean) => void;
  lang: Language;
  project: ProjectState;
  setStageRatioMenuOpen: React.Dispatch<React.SetStateAction<boolean>>;
}

export function AspectRatioMenu({
  commitProject,
  lang,
  project,
  setStageRatioMenuOpen,
}: AspectRatioMenuProps) {
  return (
    <div className="absolute left-0 top-full mt-1.5 w-44 bg-cc-surface border border-cc-border rounded-xl shadow-xl p-1.5 space-y-0.5 z-50">
      {(
        [
          { id: '16:9' as AspectRatio, labelTr: '16:9 Yatay', labelEn: '16:9 Landscape' },
          { id: '9:16' as AspectRatio, labelTr: '9:16 Dikey', labelEn: '9:16 Vertical' },
          { id: '4:5' as AspectRatio, labelTr: '4:5 Sosyal', labelEn: '4:5 Portrait' },
          { id: '1:1' as AspectRatio, labelTr: '1:1 Kare', labelEn: '1:1 Square' },
          { id: 'free' as AspectRatio, labelTr: 'Serbest', labelEn: 'Free' },
        ]
      ).map((opt) => (
        <button
          key={opt.id}
          type="button"
          onClick={() => {
            commitProject((prev) => ({
              ...prev,
              aspectRatio: opt.id,
              cropFrame: {
                ...prev.cropFrame,
                fitMode:
                  opt.id === '9:16' || opt.id === '4:5' || opt.id === '1:1'
                    ? 'fill'
                    : prev.cropFrame.fitMode,
              },
            }));
            setStageRatioMenuOpen(false);
          }}
          className={`w-full flex items-center justify-between px-2.5 py-1.5 text-xs rounded-lg transition-colors ${
            project.aspectRatio === opt.id
              ? 'bg-cc-accent-soft text-cc-accent-ink font-semibold'
              : 'text-cc-text hover:bg-cc-subtle'
          }`}
        >
          <span>{lang === 'tr' ? opt.labelTr : opt.labelEn}</span>
          {project.aspectRatio === opt.id && <Check className="w-3.5 h-3.5" />}
        </button>
      ))}
    </div>
  );
}
