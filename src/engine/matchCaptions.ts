import { CaptionWord, MediaAsset } from '../types/studio';

// Pure helper split out of matchHighlightAnalyzer so the UI can use it without
// loading the full analyzer up front. matchHighlightAnalyzer re-exports it.
/**
 * Resolves the richest uncut match transcript across `project.captions` AND any subtitle assets in Media
 * (so previously sliced project.captions or uploaded .srt/.vtt files never lose full-match coverage!).
 */
export function resolveBestMatchCaptions(
  captions: CaptionWord[],
  assets?: MediaAsset[]
): CaptionWord[] {
  const candidates: CaptionWord[][] = [];
  const activeProj = captions.filter((w) => !w.cut && w.text.trim().length > 0);
  if (activeProj.length > 0) candidates.push(activeProj);

  for (const a of assets ?? []) {
    if (a.type === 'subtitle' && Array.isArray(a.subtitleWords) && a.subtitleWords.length > 0) {
      const activeSub = a.subtitleWords.filter((w) => !w.cut && w.text.trim().length > 0);
      if (activeSub.length > 0) candidates.push(activeSub);
    }
  }

  if (candidates.length === 0) return [];
  const scoreTranscript = (words: CaptionWord[]): number => {
    const sorted = [...words].sort((a, b) => a.startTime - b.startTime);
    const span = sorted.length > 1 ? sorted[sorted.length - 1].endTime - sorted[0].startTime : 0;
    return words.length * 10 + span;
  };

  candidates.sort((a, b) => scoreTranscript(b) - scoreTranscript(a));
  return candidates[0];
}
