import React, { useState } from 'react';
import { CheckCircle2, AlertTriangle, XCircle, Wrench, RefreshCw, ChevronDown, ChevronUp, ShieldCheck } from 'lucide-react';
import type { Language } from '../types/studio';
import type { EditQaCheckId, EditQaReport, EditQaSeverity } from '../engine/editQaEngine';

interface EditQaPanelProps {
  lang: Language;
  report: EditQaReport | null;
  onRunAudit: () => void;
  onFixIssue?: (checkId: EditQaCheckId) => void;
  onFixAll?: () => void;
  compact?: boolean;
  defaultExpanded?: boolean;
}

const SEVERITY_STYLE: Record<
  EditQaSeverity,
  { color: string; labelTr: string; labelEn: string }
> = {
  pass: { color: '#16A34A', labelTr: 'GEÇTİ', labelEn: 'PASS' },
  warn: { color: '#D97706', labelTr: 'UYARI', labelEn: 'WARN' },
  fail: { color: '#DC2626', labelTr: 'SORUN', labelEn: 'FAIL' },
};

export const EditQaPanel: React.FC<EditQaPanelProps> = ({
  lang,
  report,
  onRunAudit,
  onFixIssue,
  onFixAll,
  compact = false,
  defaultExpanded = true,
}) => {
  const tr = lang === 'tr';
  const [expanded, setExpanded] = useState(defaultExpanded);

  const issueCount = report ? report.warnCount + report.failCount : 0;
  const fixableCount = report
    ? report.items.filter((i) => i.severity !== 'pass' && i.fixable).length
    : 0;
  const overallStyle = report ? SEVERITY_STYLE[report.overall] : null;

  return (
    <div
      className={`border border-cc-border bg-cc-surface rounded-md ${compact ? 'p-2' : 'p-2.5'} space-y-2`}
      data-testid="edit-qa-panel"
    >
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="flex items-center gap-1.5 min-w-0 text-left"
        >
          <ShieldCheck className="w-3.5 h-3.5 text-cc-accent-ink shrink-0" />
          <span className="text-[11px] font-semibold text-cc-text truncate">
            {tr ? 'Otomatik Kurgu Denetimi' : 'Auto Edit QA'}
          </span>
          {report && overallStyle && (
            <span
              className="text-[10px] font-mono tabular-nums font-semibold shrink-0"
              style={{ color: overallStyle.color }}
            >
              {report.passedCount}/{report.items.length}
            </span>
          )}
          {expanded ? (
            <ChevronUp className="w-3 h-3 text-cc-muted shrink-0" />
          ) : (
            <ChevronDown className="w-3 h-3 text-cc-muted shrink-0" />
          )}
        </button>

        <div className="flex items-center gap-1 shrink-0">
          {report && fixableCount > 0 && onFixAll && (
            <button
              type="button"
              onClick={onFixAll}
              className="px-2 py-0.5 rounded border border-cc-border bg-cc-cta hover:bg-cc-cta-hover text-cc-cta-text text-[10px] font-semibold flex items-center gap-1 transition-colors"
              title={tr ? 'Düzeltilebilir tüm bulguları tek tıkla gider' : 'Fix all fixable issues in one click'}
            >
              <Wrench className="w-2.5 h-2.5" />
              {tr ? `Tümünü Düzelt (${fixableCount})` : `Fix All (${fixableCount})`}
            </button>
          )}
          <button
            type="button"
            onClick={onRunAudit}
            className="px-2 py-0.5 rounded border border-cc-border bg-cc-subtle hover:bg-cc-hover text-cc-text text-[10px] font-medium flex items-center gap-1 transition-colors"
            title={tr ? 'Kurguyu yeniden denetle' : 'Re-run edit audit'}
          >
            <RefreshCw className="w-2.5 h-2.5" />
            {report ? (tr ? 'Denetle' : 'Re-check') : tr ? 'Kurguyu Denetle' : 'Run QA'}
          </button>
        </div>
      </div>

      {!report && (
        <p className="text-[10.5px] text-cc-muted leading-snug">
          {tr
            ? 'Sessizlik boşluğu, ses yüksekliği, SFX dengesi, altyazı güvenli alanı, geçiş yoğunluğu ve A/V senkronunu tek tıkla denetler.'
            : 'Checks silence gaps, loudness peaks, SFX balance, caption safe-zones, transition budget, and A/V sync.'}
        </p>
      )}

      {report && expanded && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[10px] font-mono tabular-nums text-cc-muted border-b border-cc-border pb-1">
            <span>
              {issueCount === 0
                ? tr
                  ? 'Tüm 6 kontrol temiz'
                  : 'All 6 checks clean'
                : tr
                  ? `${report.passedCount} geçti · ${report.warnCount} uyarı · ${report.failCount} sorun`
                  : `${report.passedCount} pass · ${report.warnCount} warn · ${report.failCount} fail`}
            </span>
            <span>{report.passedCount}/{report.items.length}</span>
          </div>

          <div className="divide-y divide-cc-border/60">
            {report.items.map((check) => {
              const st = SEVERITY_STYLE[check.severity];
              const Icon =
                check.severity === 'pass'
                  ? CheckCircle2
                  : check.severity === 'warn'
                    ? AlertTriangle
                    : XCircle;
              return (
                <div
                  key={check.id}
                  className="py-1.5 flex items-start justify-between gap-2 text-[10.5px]"
                >
                  <div className="flex items-start gap-1.5 min-w-0">
                    <Icon
                      className="w-3.5 h-3.5 shrink-0 mt-0.5"
                      style={{ color: st.color }}
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-medium text-cc-text truncate">
                          {check.title}
                        </span>
                        <span
                          className="text-[9px] font-mono font-semibold shrink-0"
                          style={{ color: st.color }}
                        >
                          {tr ? st.labelTr : st.labelEn}
                        </span>
                        <span className="text-[9.5px] font-mono tabular-nums text-cc-muted shrink-0">
                          {check.metric}
                        </span>
                      </div>
                      <p className="text-[10px] text-cc-muted leading-snug">
                        {check.detail}
                      </p>
                    </div>
                  </div>

                  {check.fixable && check.severity !== 'pass' && onFixIssue && (
                    <button
                      type="button"
                      onClick={() => onFixIssue(check.id)}
                      className="px-1.5 py-0.5 rounded border border-cc-border bg-cc-subtle hover:bg-cc-hover text-cc-text text-[10px] font-medium shrink-0 transition-colors"
                    >
                      {check.fixLabel || (tr ? 'Düzelt' : 'Fix')}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
