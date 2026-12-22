// The Voice Clarity filter, in one place so the player and the export sound the
// same: a gentle low cut, a little more presence and a soft limit.
import type { TimelineClip } from '../types/studio';

export type VoiceClarityMode = NonNullable<TimelineClip['speechEnhance']>;

export interface VoiceClarityParams {
  /** One-pole coefficient of the ~90 Hz low cut that removes rumble. */
  lowCut: number;
  /** One-pole coefficient of the split above which presence is added (~2.6 kHz). */
  presenceSplit: number;
  presenceGain: number;
  drive: number;
}

export function voiceClarityParams(
  mode: VoiceClarityMode | undefined,
  sampleRate: number
): VoiceClarityParams | null {
  if (!mode || mode === 'off') return null;
  return {
    lowCut: Math.exp((-2 * Math.PI * 90) / sampleRate),
    presenceSplit: Math.exp((-2 * Math.PI * 2600) / sampleRate),
    presenceGain: mode === 'studio' ? 0.34 : mode === 'podcast' ? 0.24 : 0.16,
    drive: mode === 'podcast' ? 1.28 : mode === 'studio' ? 1.2 : 1.08,
  };
}

/** The low cut and the presence boost as one filter, for an IIRFilterNode. */
export function voiceClarityIir(p: VoiceClarityParams): { feedforward: number[]; feedback: number[] } {
  const { lowCut: a, presenceSplit: b, presenceGain: g } = p;
  const b0 = 1 + g - g * (1 - b);
  const b1 = -(1 + g) * b;
  return {
    feedforward: [a * b0, a * (b1 - b0), -a * b1],
    feedback: [1, -(a + b), a * b],
  };
}
