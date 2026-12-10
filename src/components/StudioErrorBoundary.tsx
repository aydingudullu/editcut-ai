import React from 'react';
import { AlertTriangle, Download, RefreshCw } from 'lucide-react';

export interface StudioErrorBoundaryProps {
  children: React.ReactNode;
  zoneLabel?: string;
  compact?: boolean;
  onExportEmergencyBackup?: () => void;
}

interface StudioErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
  showDetails: boolean;
}

export class StudioErrorBoundary extends React.Component<
  StudioErrorBoundaryProps,
  StudioErrorBoundaryState
> {
  constructor(props: StudioErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      error: null,
      showDetails: false,
    };
  }

  static getDerivedStateFromError(error: Error): Partial<StudioErrorBoundaryState> {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error(`[StudioErrorBoundary:${this.props.zoneLabel ?? 'Root'}]`, error, info.componentStack);
  }

  private handleReset = () => {
    this.setState({ hasError: false, error: null, showDetails: false });
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const { zoneLabel, compact, onExportEmergencyBackup } = this.props;
    const { error, showDetails } = this.state;

    return (
      <div
        role="alert"
        className={`flex flex-col items-center justify-center bg-cc-surface text-cc-text border border-cc-border ${
          compact ? 'p-4 rounded-lg min-h-[120px]' : 'p-6 min-h-[240px] w-full h-full'
        }`}
      >
        <div className="max-w-md w-full space-y-3 text-center">
          <div className="w-10 h-10 mx-auto rounded-lg bg-cc-danger-soft text-cc-danger flex items-center justify-center">
            <AlertTriangle className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <h2 className="text-sm font-semibold text-cc-text">
              {zoneLabel ? `${zoneLabel} geçici bir hatayla karşılaştı` : 'Stüdyo geçici bir hatayla karşılaştı'}
            </h2>
            <p className="text-xs text-cc-muted leading-relaxed">
              Diğer paneller ve projeniz korundu. Bu bölümü yeniden başlatabilir veya proje yedeğini indirebilirsiniz.
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            <button
              type="button"
              onClick={this.handleReset}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-cc-cta hover:bg-cc-cta-hover text-cc-cta-text rounded-md transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Yeniden Dene
            </button>
            {onExportEmergencyBackup && (
              <button
                type="button"
                onClick={onExportEmergencyBackup}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-cc-subtle hover:bg-cc-hover border border-cc-border text-cc-text rounded-md transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                Proje Yedeği (.json)
              </button>
            )}
          </div>

          {error && (
            <div className="pt-1">
              <button
                type="button"
                onClick={() => this.setState((s) => ({ ...s, showDetails: !s.showDetails }))}
                className="text-[11px] text-cc-muted hover:text-cc-text underline underline-offset-2"
              >
                {showDetails ? 'Teknik detayı gizle' : 'Teknik detayı göster'}
              </button>
              {showDetails && (
                <pre className="mt-2 p-2.5 text-left text-[10.5px] font-mono bg-cc-subtle border border-cc-border rounded-md overflow-x-auto max-h-36 text-cc-secondary whitespace-pre-wrap break-words">
                  {error.message || String(error)}
                </pre>
              )}
            </div>
          )}
        </div>
      </div>
    );
  }
}
