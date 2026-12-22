import React, { useEffect, useRef } from 'react';
import { Language, TimelineClip } from '../types/studio';

interface AudioPeaksLayerProps {
  clip: TimelineClip;
  waveform: number[];
  pxPerSec: number;
  scrollLeftPx: number;
  viewportWidthPx: number;
  trackTopPx: number;
  trackHeightPx: number;
  dragKind: 'move' | 'trim-left' | 'trim-right';
  deltaSec?: number;
  isSnapped: boolean;
  lang: Language;
}

function formatPreciseMs(seconds: number): string {
  const clamped = Math.max(0, seconds);
  const mins = Math.floor(clamped / 60);
  const secs = Math.floor(clamped % 60);
  const ms = Math.round((clamped - Math.floor(clamped)) * 1000);
  if (ms === 1000) {
    return `${String(mins).padStart(2, '0')}:${String(secs + 1).padStart(2, '0')}.000`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
}

function samplePeakLinear(waveform: number[], frac: number): number {
  const len = waveform.length;
  if (len === 0) return 0.12;
  const clamped = Math.max(0, Math.min(1, frac));
  const idxFloat = clamped * (len - 1);
  const idx0 = Math.floor(idxFloat);
  const idx1 = Math.min(len - 1, idx0 + 1);
  const t = idxFloat - idx0;
  return waveform[idx0] * (1 - t) + waveform[idx1] * t;
}

/**
 * Real-time HiDPI Canvas AudioPeaks Overlay Layer.
 * Renders while dragging or trimming audio clips (A1/A2/etc.) to provide
 * live source-sliced waveform peaks, micro-tick precision rails, and full-height
 * millimeter-accurate start/end alignment hairlines across all timeline tracks.
 */
export const AudioPeaksLayer: React.FC<AudioPeaksLayerProps> = ({
  clip,
  waveform,
  pxPerSec,
  scrollLeftPx,
  viewportWidthPx,
  trackTopPx,
  trackHeightPx,
  dragKind,
  deltaSec,
  isSnapped,
  lang,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const clipStartSec = clip.startTime;
  const clipEndSec = clip.startTime + clip.duration;
  const clipLeftPx = clipStartSec * pxPerSec;
  const clipRightPx = Math.max(clipLeftPx + 28, clipEndSec * pxPerSec);

  // Clamp rendered canvas to visible horizontal viewport slice so long clips stay 60fps
  const visMinPx = Math.max(0, scrollLeftPx - 120);
  const visMaxPx = scrollLeftPx + Math.max(480, viewportWidthPx) + 120;
  const sliceLeftPx = Math.max(clipLeftPx, visMinPx);
  const sliceRightPx = Math.min(clipRightPx, visMaxPx);
  const sliceWidthPx = Math.max(2, Math.min(2400, Math.ceil(sliceRightPx - sliceLeftPx)));
  const laneInnerHeight = Math.max(24, trackHeightPx - 2);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || sliceWidthPx <= 0 || laneInnerHeight <= 0) return;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const targetW = Math.round(sliceWidthPx * dpr);
    const targetH = Math.round(laneInnerHeight * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, sliceWidthPx, laneInnerHeight);

    const w = sliceWidthPx;
    const h = laneInnerHeight;
    const midY = h * 0.5;
    const maxAmpPx = Math.max(6, h * 0.44);

    // 1. Translucent precision backdrop
    ctx.fillStyle = 'rgba(6, 18, 22, 0.86)';
    ctx.fillRect(0, 0, w, h);

    // 2. Reference dB rails (-6 dB & 0 dB centerline)
    ctx.strokeStyle = 'rgba(0, 202, 224, 0.16)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, Math.round(h * 0.25) + 0.5);
    ctx.lineTo(w, Math.round(h * 0.25) + 0.5);
    ctx.moveTo(0, Math.round(h * 0.75) + 0.5);
    ctx.lineTo(w, Math.round(h * 0.75) + 0.5);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(52, 211, 153, 0.35)';
    ctx.beginPath();
    ctx.moveTo(0, Math.round(midY) + 0.5);
    ctx.lineTo(w, Math.round(midY) + 0.5);
    ctx.stroke();

    // 3. Millimeter micro-tick time ruler along top & bottom edges (0.1s / 0.5s / 1.0s)
    const sliceStartSec = sliceLeftPx / Math.max(1, pxPerSec);
    const sliceEndSec = (sliceLeftPx + w) / Math.max(1, pxPerSec);
    const minorStep = pxPerSec >= 90 ? 0.1 : pxPerSec >= 40 ? 0.25 : 0.5;
    const firstTick = Math.ceil(sliceStartSec / minorStep) * minorStep;

    for (let tSec = firstTick; tSec <= sliceEndSec; tSec += minorStep) {
      const tx = Math.round(tSec * pxPerSec - sliceLeftPx) + 0.5;
      if (tx < 0 || tx > w) continue;
      const isMajor = Math.abs(tSec - Math.round(tSec)) < 0.002;
      const tickH = isMajor ? 6 : 3;
      ctx.strokeStyle = isMajor ? 'rgba(0, 202, 224, 0.65)' : 'rgba(148, 163, 184, 0.28)';
      ctx.beginPath();
      ctx.moveTo(tx, 0);
      ctx.lineTo(tx, tickH);
      ctx.moveTo(tx, h - tickH);
      ctx.lineTo(tx, h);
      ctx.stroke();
    }

    // 4. Real-time source-sliced mirrored AudioPeaks waveform bars + RMS contour
    const safeSpeed = Math.max(0.25, clip.speed || 1);
    const safeSourceDur = Math.max(
      0.1,
      clip.sourceDuration || clip.sourceOffset + clip.duration * safeSpeed
    );
    const gainScale = Math.min(1.65, Math.max(0.05, clip.volume ?? 1));
    const fadeInSec = clip.audioFadeIn || clip.fadeIn || 0;
    const fadeOutSec = clip.audioFadeOut || clip.fadeOut || 0;

    const barStep = pxPerSec >= 110 ? 2 : 3;
    const barWidth = barStep === 2 ? 1.5 : 2;
    const rmsPointsTop: Array<[number, number]> = [];
    const rmsPointsBot: Array<[number, number]> = [];

    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#00CAE0');
    grad.addColorStop(0.5, '#34D399');
    grad.addColorStop(1, '#00CAE0');

    for (let x = 0; x < w; x += barStep) {
      const tlSec = (sliceLeftPx + x + barWidth * 0.5) / Math.max(1, pxPerSec);
      const localSec = tlSec - clipStartSec;
      if (localSec < 0 || localSec > clip.duration) continue;

      const srcSec = clip.reversed
        ? Math.max(0, clip.sourceOffset + Math.max(0, clip.duration - localSec) * safeSpeed)
        : Math.max(0, clip.sourceOffset + localSec * safeSpeed);
      const srcFrac = srcSec / safeSourceDur;

      let env = 1;
      if (fadeInSec > 0.01 && localSec < fadeInSec) {
        const from = clip.audioFadeIn ? (clip.audioFadeInFrom ?? 0) : 0;
        env *= Math.max(0.05, from + (1 - from) * (localSec / fadeInSec));
      }
      if (fadeOutSec > 0.01 && clip.duration - localSec < fadeOutSec) {
        const to = clip.audioFadeOut ? (clip.audioFadeOutTo ?? 0) : 0;
        env *= Math.max(0.05, to + (1 - to) * ((clip.duration - localSec) / fadeOutSec));
      }

      const rawPeak = samplePeakLinear(waveform, srcFrac);
      const scaledPeak = Math.min(1, rawPeak * gainScale * env);
      const ampPx = Math.max(1.5, scaledPeak * maxAmpPx);
      const rmsPx = ampPx * 0.58;

      rmsPointsTop.push([x + barWidth * 0.5, midY - rmsPx]);
      rmsPointsBot.push([x + barWidth * 0.5, midY + rmsPx]);

      // Highlight high-energy vocal/beat attack transients in warm gold
      ctx.fillStyle = scaledPeak >= 0.78 ? '#FACC15' : grad;
      ctx.fillRect(x, midY - ampPx, barWidth, ampPx * 2);
    }

    // Inner translucent RMS ribbon for instant loudness envelope reading
    if (rmsPointsTop.length > 1) {
      ctx.fillStyle = 'rgba(0, 202, 224, 0.22)';
      ctx.beginPath();
      ctx.moveTo(rmsPointsTop[0][0], rmsPointsTop[0][1]);
      for (let i = 1; i < rmsPointsTop.length; i++) {
        ctx.lineTo(rmsPointsTop[i][0], rmsPointsTop[i][1]);
      }
      for (let i = rmsPointsBot.length - 1; i >= 0; i--) {
        ctx.lineTo(rmsPointsBot[i][0], rmsPointsBot[i][1]);
      }
      ctx.closePath();
      ctx.fill();
    }

    // 5. Crisp canvas edge borders for exact clip start/end inside visible slice
    if (sliceLeftPx <= clipLeftPx + 0.5) {
      ctx.fillStyle = dragKind === 'trim-left' || isSnapped ? '#FACC15' : '#00CAE0';
      ctx.fillRect(0, 0, 2, h);
    }
    if (sliceRightPx >= clipRightPx - 0.5) {
      ctx.fillStyle = dragKind === 'trim-right' || isSnapped ? '#FACC15' : '#00CAE0';
      ctx.fillRect(w - 2, 0, 2, h);
    }

    ctx.restore();
  }, [
    clip.audioFadeIn,
    clip.audioFadeOut,
    clip.audioFadeInFrom,
    clip.audioFadeOutTo,
    clip.duration,
    clip.fadeIn,
    clip.fadeOut,
    clip.reversed,
    clip.sourceDuration,
    clip.sourceOffset,
    clip.speed,
    clip.volume,
    clipLeftPx,
    clipRightPx,
    clipStartSec,
    dragKind,
    isSnapped,
    laneInnerHeight,
    pxPerSec,
    sliceLeftPx,
    sliceRightPx,
    sliceWidthPx,
    waveform,
  ]);

  const startColor = dragKind === 'trim-left' || isSnapped ? '#FACC15' : '#00CAE0';
  const endColor = dragKind === 'trim-right' || isSnapped ? '#FACC15' : '#34D399';
  const clipWidthPx = clipRightPx - clipLeftPx;
  const isNarrow = clipWidthPx < 175;
  const isNearLeft = clipLeftPx < 68;
  const hasDelta = typeof deltaSec === 'number' && Math.abs(deltaSec) >= 0.001;
  const deltaLabel = hasDelta
    ? `Δ ${deltaSec! >= 0 ? '+' : ''}${deltaSec!.toFixed(3)}s`
    : '';
  const trimTag =
    dragKind === 'trim-left' || dragKind === 'trim-right'
      ? ` (${lang === 'tr' ? 'Kırp' : 'Trim'})`
      : '';
  const badgeTopPx = Math.max(2, trackTopPx - 20);

  return (
    <div
      data-layer="audio-peaks"
      className="absolute inset-0 pointer-events-none z-40"
    >
      {/* Full-Height Millimeter Start Alignment Hairline Across All Tracks */}
      <div
        style={{ left: `${clipLeftPx}px`, backgroundColor: startColor }}
        className="absolute top-0 bottom-0 w-[1.5px] opacity-90 shadow-[0_0_8px_rgba(0,202,224,0.75)]"
      />

      {/* Full-Height Millimeter End Alignment Hairline Across All Tracks */}
      <div
        style={{ left: `${clipRightPx}px`, backgroundColor: endColor }}
        className="absolute top-0 bottom-0 w-[1.5px] opacity-90 shadow-[0_0_8px_rgba(52,211,153,0.75)]"
      />

      {/* Real-Time HiDPI Canvas Waveform Strip Aligned Directly Over Active Audio Lane */}
      <div
        style={{
          top: `${trackTopPx + 1}px`,
          left: `${sliceLeftPx}px`,
          width: `${sliceWidthPx}px`,
          height: `${laneInnerHeight}px`,
        }}
        className="absolute rounded overflow-hidden ring-[1.5px] ring-[#00CAE0] shadow-[0_0_16px_rgba(0,202,224,0.35)]"
      >
        <canvas
          ref={canvasRef}
          style={{ width: `${sliceWidthPx}px`, height: `${laneInnerHeight}px` }}
          className="block"
        />
        <span className="absolute top-0.5 left-1/2 -translate-x-1/2 px-1.5 py-px rounded bg-[#051316]/90 border border-[#00CAE0]/50 text-[#00CAE0] text-[8.5px] font-mono font-semibold tabular-nums whitespace-nowrap">
          AudioPeaks · {clip.trackId}
          {hasDelta ? ` · ${deltaLabel}` : ''}
        </span>
      </div>

      {/* Edge-Safe Millisecond Start (IN) / End (OUT) Readout Badges */}
      {isNarrow ? (
        <div
          style={{
            left: isNearLeft ? `${Math.max(4, clipLeftPx + 4)}px` : `${(clipLeftPx + clipRightPx) * 0.5}px`,
            top: `${badgeTopPx}px`,
          }}
          className={`absolute ${
            isNearLeft ? '' : '-translate-x-1/2'
          } px-1.5 py-0.5 rounded bg-[#051316] border border-[#00CAE0] text-[#E0F9FC] text-[9px] font-mono font-bold tabular-nums whitespace-nowrap shadow-lg`}
        >
          <span className="text-[#00CAE0]">IN {formatPreciseMs(clipStartSec)}</span>
          <span className="mx-1 text-[#64748B]">→</span>
          <span className="text-[#6EE7B7]">OUT {formatPreciseMs(clipEndSec)}</span>
          <span className="ml-1 text-[#94A3B8]">· {clip.duration.toFixed(3)}s{trimTag}</span>
        </div>
      ) : (
        <>
          {/* Millisecond Start (IN) Readout Badge */}
          <div
            style={{
              left: isNearLeft ? `${Math.max(4, clipLeftPx + 4)}px` : `${clipLeftPx}px`,
              top: `${badgeTopPx}px`,
            }}
            className={`absolute ${
              isNearLeft ? '' : '-translate-x-1/2'
            } px-1.5 py-0.5 rounded bg-[#051316] border border-[#00CAE0] text-[#00CAE0] text-[9px] font-mono font-bold tabular-nums whitespace-nowrap shadow-lg`}
          >
            IN {formatPreciseMs(clipStartSec)}
          </div>

          {/* Millisecond End (OUT) & Duration Readout Badge */}
          <div
            style={{
              left: `${clipRightPx}px`,
              top: `${badgeTopPx}px`,
            }}
            className="absolute -translate-x-1/2 px-1.5 py-0.5 rounded bg-[#051316] border border-[#34D399] text-[#6EE7B7] text-[9px] font-mono font-bold tabular-nums whitespace-nowrap shadow-lg"
          >
            OUT {formatPreciseMs(clipEndSec)} · {clip.duration.toFixed(3)}s{trimTag}
          </div>
        </>
      )}
    </div>
  );
};
