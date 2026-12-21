/**
 * Memory & container risk advisor for long videos (e.g., 2-hour sports matches):
 *  1. Detects large non-MP4/non-WebM containers (MKV, MOV, AVI, TS, MTS) that
 *     require full-file AudioContext buffering during browser audio extraction.
 *  2. Estimates in-memory MP4/WebM export RAM usage when File System Access
 *     (`showSaveFilePicker` / StreamTarget) is unavailable (Safari, Firefox, or iframe).
 */

export type ExportResolutionId = '720p' | '1080p' | '4k';

export interface MediaImportAdvisory {
  severity: 'info' | 'warning';
  code: 'LARGE_NON_MP4_CONTAINER' | 'VERY_LARGE_FILE';
  titleTr: string;
  titleEn: string;
  detailTr: string;
  detailEn: string;
  sizeMb: number;
  extension: string;
}

export interface ExportRamAdvisory {
  willStreamToDisk: boolean;
  needsWarning: boolean;
  severity: 'none' | 'warning' | 'critical';
  estimatedMb: number;
  durationSec: number;
  reasonTr: string;
  reasonEn: string;
  recommendationTr: string;
  recommendationEn: string;
}

const STREAMABLE_CONTAINERS = new Set(['mp4', 'm4v', 'm4a', 'webm', 'mp3', 'wav', 'ogg']);
const HEAVY_NON_MP4_CONTAINERS = new Set(['mkv', 'mov', 'avi', 'ts', 'm2ts', 'mts', 'flv', 'wmv', 'mxf']);

/** Video + audio bitrate estimates in Mbps matching mp4ExportEngine targets. */
const EXPORT_MBPS_BY_RES: Record<ExportResolutionId, number> = {
  '720p': 5.2,
  '1080p': 10.5,
  '4k': 28.0,
};

export function extractFileExtension(filename: string): string {
  const clean = filename.trim().toLowerCase();
  const dot = clean.lastIndexOf('.');
  return dot >= 0 ? clean.slice(dot + 1) : '';
}

/**
 * Evaluates an imported media file for browser RAM risk during decode / audio extraction.
 */
export function assessMediaImportMemoryRisk(file: {
  name: string;
  size: number;
  type?: string;
}): MediaImportAdvisory | null {
  const sizeMb = Math.round(file.size / (1024 * 1024));
  const ext = extractFileExtension(file.name);
  const isHeavyContainer =
    HEAVY_NON_MP4_CONTAINERS.has(ext) ||
    (!STREAMABLE_CONTAINERS.has(ext) &&
      Boolean(file.type) &&
      !file.type!.includes('mp4') &&
      !file.type!.includes('webm'));

  // Large MKV / MOV / AVI / TS files (>= 350 MB) cannot be incrementally audio-streamed via MP4 demux
  // in every browser path and can spike RAM when AudioContext.decodeAudioData buffers the whole file.
  if (isHeavyContainer && sizeMb >= 350) {
    return {
      severity: 'warning',
      code: 'LARGE_NON_MP4_CONTAINER',
      sizeMb,
      extension: ext.toUpperCase() || 'MEDYA',
      titleTr: `Büyük ${ext.toUpperCase() || 'medya'} dosyası (${sizeMb} MB) — Yüksek RAM uyarısı`,
      titleEn: `Large ${ext.toUpperCase() || 'media'} file (${sizeMb} MB) — High RAM notice`,
      detailTr:
        'MP4 dışındaki büyük dosyalar tarayıcıda ses ayrıştırılırken tüm kapsayıcıyı RAM belleğine alabilir. Sorun yaşarsanız dosyayı FFmpeg ile hızlıca MP4 kapsayıcıya kopyalamanız (remux) veya GPU Sunucusu kullanmanız önerilir.',
      detailEn:
        'Large non-MP4 containers may buffer the entire file in browser RAM during audio extraction. If memory runs tight, remuxing to MP4 with FFmpeg or using the GPU Worker is recommended.',
    };
  }

  // Even for MP4, warn gently above 4 GB so users know browser decode/export headroom matters.
  if (sizeMb >= 4096) {
    return {
      severity: 'info',
      code: 'VERY_LARGE_FILE',
      sizeMb,
      extension: ext.toUpperCase() || 'MP4',
      titleTr: `Çok büyük video dosyası (${(sizeMb / 1024).toFixed(1)} GB)`,
      titleEn: `Very large video file (${(sizeMb / 1024).toFixed(1)} GB)`,
      detailTr:
        'Akışlı MP4 çözücü etkin. Dışa aktarım sırasında doğrudan disk yazma (StreamTarget) için Chromium/Edge masaüstü sekmesi önerilir.',
      detailEn:
        'Streaming MP4 demux is active. For exporting long timelines directly to disk, a standalone Chromium/Edge desktop tab is recommended.',
    };
  }

  return null;
}

/**
 * Checks whether the current browser context can stream MP4 directly to disk
 * via File System Access API (`showSaveFilePicker`).
 */
export function supportsDirectDiskExport(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const isTopLevel = window.self === window.top;
    const pickerWin = window as unknown as { showSaveFilePicker?: unknown };
    return isTopLevel && typeof pickerWin.showSaveFilePicker === 'function';
  } catch {
    return false;
  }
}

/**
 * Estimates output RAM consumption when exporting without direct disk streaming.
 * Returns a warning when the browser must hold the entire rendered video in memory
 * and the estimated footprint exceeds safe tab memory thresholds.
 */
export function assessExportRamRisk(params: {
  durationSec: number;
  resolution: ExportResolutionId;
  format: 'mp4' | 'webm';
  canStreamToDisk: boolean;
  deviceMemoryGb?: number;
}): ExportRamAdvisory {
  const durationSec = Math.max(0, Number.isFinite(params.durationSec) ? params.durationSec : 0);
  const mbps = EXPORT_MBPS_BY_RES[params.resolution] ?? EXPORT_MBPS_BY_RES['1080p'];
  // Encoded bytes/sec = mbps / 8 MB/s; muxer + Blob handoff holds ~1.25x in RAM
  const estimatedMb = Math.max(1, Math.round(((mbps / 8) * durationSec) * 1.25));
  const willStreamToDisk =
    params.format === 'mp4' &&
    params.canStreamToDisk &&
    (params.resolution === '4k' || durationSec > 45);

  if (willStreamToDisk) {
    return {
      willStreamToDisk: true,
      needsWarning: false,
      severity: 'none',
      estimatedMb,
      durationSec,
      reasonTr: 'Doğrudan diske akış (StreamTarget) destekleniyor.',
      reasonEn: 'Direct-to-disk streaming (StreamTarget) is supported.',
      recommendationTr: '',
      recommendationEn: '',
    };
  }

  const deviceRamGb = params.deviceMemoryGb ?? 8;
  const warningThresholdMb = deviceRamGb <= 4 ? 150 : 250;
  const criticalThresholdMb = deviceRamGb <= 4 ? 450 : 750;

  if (estimatedMb < warningThresholdMb) {
    return {
      willStreamToDisk: false,
      needsWarning: false,
      severity: 'none',
      estimatedMb,
      durationSec,
      reasonTr: '',
      reasonEn: '',
      recommendationTr: '',
      recommendationEn: '',
    };
  }

  const severity: 'warning' | 'critical' =
    estimatedMb >= criticalThresholdMb ? 'critical' : 'warning';

  const mins = Math.round(durationSec / 60);
  return {
    willStreamToDisk: false,
    needsWarning: true,
    severity,
    estimatedMb,
    durationSec,
    reasonTr:
      params.format === 'webm'
        ? `WebM dışa aktarımı diske akış yapmaz; ~${mins} dk (${params.resolution}) video için tarayıcı belleğinde yaklaşık ${estimatedMb} MB RAM tutulacaktır.`
        : `Bu tarayıcı/pencere doğrudan disk akışını (showSaveFilePicker) desteklemediği için ~${mins} dk (${params.resolution}) MP4 çıktısı geçici olarak RAM belleğinde (~${estimatedMb} MB) tutulacaktır.`,
    reasonEn:
      params.format === 'webm'
        ? `WebM export buffers in memory; ~${mins} min (${params.resolution}) will require roughly ${estimatedMb} MB of browser RAM.`
        : `Direct-to-disk streaming (showSaveFilePicker) is unavailable in this browser/frame, so this ~${mins} min (${params.resolution}) MP4 will buffer roughly ${estimatedMb} MB in RAM.`,
    recommendationTr:
      severity === 'critical'
        ? 'Sekme çökmesini önlemek için Giriş/Çıkış aralığı ile parçalara bölün, Chrome/Edge tam sekmesinde açın veya aşağıdaki FFmpeg komutunu kullanın.'
        : 'Uzun maç/yayın çıktıları için Chrome/Edge masaüstü sekmesi, Giriş/Çıkış aralığı veya FFmpeg komutu önerilir.',
    recommendationEn:
      severity === 'critical'
        ? 'To avoid tab OOM crashes, export in smaller In/Out sections, open in a top-level Chrome/Edge tab, or use the FFmpeg command below.'
        : 'For long broadcasts, using a top-level Chrome/Edge tab, In/Out range, or FFmpeg command is recommended.',
  };
}
