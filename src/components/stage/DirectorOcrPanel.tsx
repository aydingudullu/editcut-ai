import React from 'react';
import {
  Bookmark,
  Check,
  Clapperboard,
  Copy,
  Download,
  ScanLine,
  Sparkles,
  Star,
  X,
} from 'lucide-react';
import {
  type DirectorSceneCut,
  type Language,
  type ProjectState,
  ScoreboardCorner,
  type ScoreboardOcrConfig,
  type ScoreboardOcrReading,
} from '../../types/studio';

export interface DirectorOcrPanelProps {
  directorOverlayEnabled: boolean;
  directorSceneCuts: DirectorSceneCut[];
  handleBuildHighlightReelFromMarkers: () => void;
  handleDetectDirectorScenes: () => Promise<void>;
  handleGenerateChaptersFromScenes?: () => Promise<void> | void;
  handleScanFullVideoScoreboardOcr: () => Promise<void>;
  handleSeek: (timeSec: number) => void;
  isScanningScenes: boolean;
  lang: Language;
  lastOcrReading: ScoreboardOcrReading | null;
  lastOcrSigRef: React.RefObject<Uint8Array<ArrayBufferLike> | null>;
  ocrConfig: ScoreboardOcrConfig;
  ocrError: string | null;
  ocrProgress: number;
  ocrScanning: boolean;
  ocrStage: string;
  project: ProjectState;
  sceneScanProgress: number;
  setDirectorOverlayEnabled: React.Dispatch<React.SetStateAction<boolean>>;
  setDirectorPanelOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setOcrConfig: React.Dispatch<React.SetStateAction<ScoreboardOcrConfig>>;
}

export function DirectorOcrPanel({
  directorOverlayEnabled,
  directorSceneCuts,
  handleBuildHighlightReelFromMarkers,
  handleDetectDirectorScenes,
  handleGenerateChaptersFromScenes,
  handleScanFullVideoScoreboardOcr,
  handleSeek,
  isScanningScenes,
  lang,
  lastOcrReading,
  lastOcrSigRef,
  ocrConfig,
  ocrError,
  ocrProgress,
  ocrScanning,
  ocrStage,
  project,
  sceneScanProgress,
  setDirectorOverlayEnabled,
  setDirectorPanelOpen,
  setOcrConfig,
}: DirectorOcrPanelProps) {
  const [diagStatus, setDiagStatus] = React.useState<'idle' | 'copied' | 'downloaded' | 'empty'>('idle');
  const readDiagJson = () => {
    const snap =
      typeof window !== 'undefined'
        ? (window as unknown as { __matchDiag?: unknown }).__matchDiag
        : undefined;
    if (!snap) {
      setDiagStatus('empty');
      setTimeout(() => setDiagStatus('idle'), 2000);
      return null;
    }
    return JSON.stringify(snap, null, 2);
  };
  const handleDownloadDiag = () => {
    const json = readDiagJson();
    if (!json) return;
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `match-diag-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setDiagStatus('downloaded');
    setTimeout(() => setDiagStatus('idle'), 2000);
  };
  const handleCopyDiag = async () => {
    const json = readDiagJson();
    if (!json) return;
    try {
      await navigator.clipboard.writeText(json);
      setDiagStatus('copied');
      setTimeout(() => setDiagStatus('idle'), 2000);
    } catch {
      handleDownloadDiag();
    }
  };

  return (
    <div
      onMouseDown={(e) => e.stopPropagation()}
      className="absolute bottom-3 right-3 w-[320px] bg-cc-surface backdrop-blur-md border border-cc-strong rounded-xl shadow-2xl p-3 z-40 space-y-2.5 text-xs"
    >
      <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-cc-border">
        <div className="flex items-center gap-1.5 font-semibold text-cc-text">
          <Clapperboard className="w-3.5 h-3.5 text-[#38BDF8]" />
          <span>
            {lang === 'tr' ? 'Yönetmen & Skorboard OCR' : 'Director & Scoreboard OCR'}
          </span>
        </div>
        <button
          type="button"
          onClick={() => setDirectorPanelOpen(false)}
          className="p-0.5 text-cc-muted hover:text-cc-text rounded"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Director Overlay Toggle + Scene Cut Detector */}
      <div className="flex items-center justify-between gap-2 bg-cc-subtle border border-cc-border rounded-lg px-2.5 py-2">
        <div>
          <p className="text-[11px] font-semibold text-cc-text">
            {lang === 'tr' ? 'Yönetmen Görünümü (HUD)' : 'Director Overlay HUD'}
          </p>
          <p className="text-[10px] text-cc-muted">
            {lang === 'tr'
              ? 'Sahneler, yüz noktaları & dikey timeline çizgileri'
              : 'Scenes, face points & vertical timeline lines'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setDirectorOverlayEnabled((v) => !v)}
          className={`px-2.5 py-1 rounded text-[10px] font-semibold border transition-colors ${
            directorOverlayEnabled
              ? 'bg-sky-50 dark:bg-sky-950/50 border-[#38BDF8] text-sky-700 dark:text-sky-300'
              : 'bg-cc-surface border-cc-strong text-cc-muted'
          }`}
        >
          {directorOverlayEnabled ? (lang === 'tr' ? 'AÇIK' : 'ON') : lang === 'tr' ? 'KAPALI' : 'OFF'}
        </button>
      </div>

      <button
        type="button"
        disabled={isScanningScenes}
        onClick={() => void handleDetectDirectorScenes()}
        className="w-full py-1.5 px-2.5 rounded-lg bg-cc-subtle hover:bg-cc-hover border border-cc-strong text-cc-secondary text-[11px] font-medium flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50"
      >
        <Clapperboard className="w-3.5 h-3.5 text-[#A78BFA]" />
        {isScanningScenes
          ? `${lang === 'tr' ? 'Sahneler taranıyor' : 'Detecting scenes'} ${sceneScanProgress}%`
          : lang === 'tr'
            ? `Sahne Geçişlerini Tespit Et (${directorSceneCuts.filter((c) => c.source !== 'highlight').length})`
            : `Detect Scene Cuts (${directorSceneCuts.filter((c) => c.source !== 'highlight').length})`}
      </button>

      {handleGenerateChaptersFromScenes && (
        <button
          type="button"
          disabled={isScanningScenes}
          onClick={() => void handleGenerateChaptersFromScenes()}
          className="w-full py-1.5 px-2.5 rounded-lg bg-sky-50 dark:bg-sky-950/40 hover:bg-sky-100 dark:hover:bg-sky-950/70 border border-[#38BDF8]/50 text-sky-700 dark:text-sky-300 text-[11px] font-medium flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50"
        >
          <Bookmark className="w-3.5 h-3.5 text-[#38BDF8]" />
          {lang === 'tr'
            ? 'Sahne Analizinden Bölüm İşaretçileri Oluştur'
            : 'Generate Chapter Markers from Scenes'}
        </button>
      )}

      {/* Match Highlight Analyzer (HarfiyenEngine + Periodic Scoreboard OCR) */}
      <div className="pt-1.5 border-t border-cc-border space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <ScanLine className="w-3.5 h-3.5 text-[#F59E0B]" />
            <span className="text-[11px] font-semibold text-cc-text">
              {lang === 'tr' ? 'Maç Özeti Analizörü (OCR + ClipCut)' : 'Match Highlight Analyzer (OCR + ClipCut)'}
            </span>
          </div>
          <button
            type="button"
            onClick={() =>
              setOcrConfig((prev) => ({ ...prev, enabled: !prev.enabled }))
            }
            className={`px-2 py-0.5 rounded text-[10px] font-semibold border transition-colors ${
              ocrConfig.enabled
                ? 'bg-amber-50 dark:bg-amber-950/50 border-[#F59E0B] text-amber-700 dark:text-amber-300'
                : 'bg-cc-surface border-cc-strong text-cc-muted'
            }`}
          >
            {ocrConfig.enabled
              ? lang === 'tr'
                ? 'CANLI AÇIK'
                : 'LIVE ON'
              : lang === 'tr'
                ? 'CANLI KAPALI'
                : 'LIVE OFF'}
          </button>
        </div>
        <p className="text-[10px] text-cc-muted leading-snug">
          {lang === 'tr'
            ? 'Sol üst skorboard OCR (hassas gol doğrulama) + AI spiker transkripti ile tüm golleri, penaltıları, direkleri, kurtarışları ve kritik pozisyonları tespit eder.'
            : 'Reads the top-left scoreboard (with fine goal pinpointing) + AI commentary transcript to detect every goal, penalty, woodwork, big save & key chance.'}
        </p>

        {/* Corner ROI Selector (Top-Left first & default for football broadcasts) */}
        <div className="grid grid-cols-4 gap-1">
          {(
            [
              { id: 'top-left' as ScoreboardCorner, tr: 'Sol Üst', en: 'Top L' },
              { id: 'top-right' as ScoreboardCorner, tr: 'Sağ Üst', en: 'Top R' },
              { id: 'bottom-left' as ScoreboardCorner, tr: 'Sol Alt', en: 'Bot L' },
              { id: 'bottom-right' as ScoreboardCorner, tr: 'Sağ Alt', en: 'Bot R' },
            ]
          ).map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => {
                lastOcrSigRef.current = null;
                setOcrConfig((prev) => ({ ...prev, corner: c.id }));
              }}
              className={`py-1 text-[10px] rounded border transition-colors ${
                ocrConfig.corner === c.id
                  ? 'bg-amber-50 dark:bg-amber-950/50 border-[#F59E0B] text-amber-700 dark:text-amber-300 font-semibold'
                  : 'bg-cc-subtle border-cc-border text-cc-muted hover:text-cc-text'
              }`}
            >
              {lang === 'tr' ? c.tr : c.en}
            </button>
          ))}
        </div>

        {/* Interval Selector */}
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10px] text-cc-muted">
            {lang === 'tr' ? 'Okuma Aralığı:' : 'Scan Interval:'}
          </span>
          <div className="flex items-center gap-1">
            {[2, 3, 5, 10].map((sec) => (
              <button
                key={sec}
                type="button"
                onClick={() => setOcrConfig((prev) => ({ ...prev, intervalSec: sec }))}
                className={`px-2 py-0.5 text-[10px] font-mono rounded border ${
                  ocrConfig.intervalSec === sec
                    ? 'bg-cc-hover border-[#F59E0B] text-amber-700 dark:text-amber-300'
                    : 'bg-cc-subtle border-cc-border text-cc-muted'
                }`}
              >
                {sec}s
              </button>
            ))}
          </div>
        </div>

        {/* Full Match Highlight Analyzer CTA */}
        <button
          type="button"
          disabled={ocrScanning}
          onClick={() => void handleScanFullVideoScoreboardOcr()}
          className="w-full py-1.5 px-2.5 rounded-lg bg-[#E5A93C] hover:bg-[#F0B84D] text-[#09090B] font-semibold text-[11px] flex items-center justify-center gap-1.5 transition-colors disabled:opacity-60"
        >
          <Star className="w-3.5 h-3.5 fill-current" />
          {ocrScanning
            ? `${ocrProgress > 0 ? `${ocrProgress}% · ` : ''}${ocrStage || (lang === 'tr' ? 'Analiz ediliyor...' : 'Analyzing...')}`
            : lang === 'tr'
              ? 'Maç Özetini Analiz Et (Gol · Penaltı · Kırmızı)'
              : 'Analyze Match (Goal · Penalty · Red Card)'}
        </button>

        {lastOcrReading?.visible && (
          <div className="px-2 py-1.5 rounded bg-cc-subtle border border-[#262632] flex items-center justify-between text-[10px] font-mono">
            <span className="text-cc-muted">
              {lang === 'tr' ? 'Son Skorboard:' : 'Last Scoreboard:'}
            </span>
            <span className="text-[#10B981] font-bold">
              {lastOcrReading.homeTeam || 'H'} {lastOcrReading.homeScore ?? '-'} -{' '}
              {lastOcrReading.awayScore ?? '-'} {lastOcrReading.awayTeam || 'A'}
              {lastOcrReading.minute ? ` · ${lastOcrReading.minute}` : ''}
            </span>
          </div>
        )}

        {ocrError && (
          <p className="text-[10px] text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/50 border border-[#5B2026] rounded px-2 py-1">
            {ocrError}
          </p>
        )}

        {/* Quick Highlight Jump Chips + 1-Click Highlight Reel Builder */}
        {project.markers.some((m) => m.kind === 'highlight' || Boolean(m.eventType)) && (
          <div className="space-y-1.5 pt-1">
            <p className="text-[10px] font-semibold text-cc-muted">
              {lang === 'tr'
                ? 'Özete girecek pozisyonlar:'
                : 'Plays in the summary:'}
            </p>
            <div className="flex flex-wrap gap-1 max-h-24 overflow-y-auto">
              {project.markers
                .filter((m) => m.kind === 'highlight' || Boolean(m.eventType))
                .map((mk) => (
                  <button
                    key={mk.id}
                    type="button"
                    onClick={() => handleSeek(mk.time)}
                    style={{ borderColor: mk.color || '#10B981' }}
                    className="px-1.5 py-0.5 rounded bg-cc-subtle border text-[10px] font-mono text-cc-secondary hover:bg-cc-hover flex items-center gap-1"
                  >
                    <span
                      style={{ backgroundColor: mk.color || '#10B981' }}
                      className="w-1.5 h-1.5 rounded-full shrink-0"
                    />
                    <span>{mk.label}</span>
                    <span className="text-cc-muted">
                      {mk.endTime && mk.endTime > mk.time
                        ? `(${mk.time.toFixed(0)}s→${mk.endTime.toFixed(0)}s)`
                        : `(${mk.time.toFixed(1)}s)`}
                    </span>
                  </button>
                ))}
            </div>
            <button
              type="button"
              onClick={handleBuildHighlightReelFromMarkers}
              className="w-full py-1.5 px-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 hover:bg-emerald-50 dark:bg-emerald-950/50 border border-[#10B981]/60 text-emerald-700 dark:text-emerald-300 font-semibold text-[11px] flex items-center justify-center gap-1.5 transition-colors"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {lang === 'tr'
                ? 'Özet Kurgusunu Oluştur (Highlight Reel)'
                : 'Build Highlight Reel on Timeline'}
            </button>
          </div>
        )}

        {import.meta.env.DEV && (
          <div className="flex items-center gap-1.5 pt-1 border-t border-cc-border">
            <button
              type="button"
              onClick={() => void handleCopyDiag()}
              className="flex-1 py-1 px-2 rounded bg-cc-subtle hover:bg-cc-hover border border-cc-strong text-[10px] font-mono text-cc-secondary flex items-center justify-center gap-1 transition-colors"
            >
              {diagStatus === 'copied' ? (
                <Check className="w-3 h-3 text-[#10B981]" />
              ) : (
                <Copy className="w-3 h-3" />
              )}
              {diagStatus === 'copied'
                ? lang === 'tr'
                  ? 'Kopyalandı'
                  : 'Copied'
                : diagStatus === 'empty'
                  ? lang === 'tr'
                    ? 'Önce analiz et'
                    : 'Run analysis first'
                  : lang === 'tr'
                    ? 'DEV: Tanı Kopyala'
                    : 'DEV: Copy Diag'}
            </button>
            <button
              type="button"
              title={lang === 'tr' ? 'Tanı JSON indir' : 'Download diagnostic JSON'}
              onClick={handleDownloadDiag}
              className="py-1 px-2 rounded bg-cc-subtle hover:bg-cc-hover border border-cc-strong text-[10px] font-mono text-cc-secondary flex items-center justify-center gap-1 transition-colors"
            >
              <Download className="w-3 h-3" />
              {diagStatus === 'downloaded' ? '✓' : 'JSON'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
