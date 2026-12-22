// Which voice each speaker gets when they have not been given one: a voice of the same
// gender where that is known, and a different voice for each speaker while there are enough.
import { EDGE_VOICE_PRESETS, ELEVENLABS_VOICE_PRESETS, OPENAI_VOICE_PRESETS } from './dubbingCatalog';

export type VoiceGender = 'male' | 'female';

const KNOWN: Record<string, VoiceGender> = {
  // Gemini voices used for automatic assignment
  Kore: 'female', Zephyr: 'female', Leda: 'female', Aoede: 'female',
  Charon: 'male', Puck: 'male', Fenrir: 'male', Orus: 'male',
  // Edge voices without a preset card
  'de-DE-KatjaNeural': 'female', 'fr-FR-DeniseNeural': 'female', 'ar-SA-HamedNeural': 'male',
};
for (const v of [...EDGE_VOICE_PRESETS, ...OPENAI_VOICE_PRESETS, ...ELEVENLABS_VOICE_PRESETS]) {
  if (/\(M\)$/.test(v.en)) KNOWN[v.id] = 'male';
  else if (/\(F\)$/.test(v.en)) KNOWN[v.id] = 'female';
}

/** Reads the gender words vendors use ("male", "Feminine", "F"). */
export function parseVoiceGender(value: string | undefined): VoiceGender | undefined {
  const v = value?.trim().toLowerCase() ?? '';
  if (/^(f|female|feminine|woman|kadın)$/.test(v)) return 'female';
  if (/^(m|male|masculine|man|erkek)$/.test(v)) return 'male';
  return undefined;
}

export function voiceGenderOf(voiceId: string, loaded?: Record<string, string | undefined>): VoiceGender | undefined {
  return KNOWN[voiceId] ?? parseVoiceGender(loaded?.[voiceId]);
}

/**
 * One voice per speaker from an ordered pool. An unused voice of the speaker's gender comes
 * first, then a used one of that gender, so a man is not read by a woman's voice just
 * because the men's voices ran out. Voices of unknown gender are tried before the wrong one.
 */
export function assignSpeakerVoices<T extends string>(
  pool: readonly T[],
  speakers: Array<{ id: string; gender?: VoiceGender }>,
  genderOf: (voice: T) => VoiceGender | undefined
): Map<string, T> {
  const uses = new Map<T, number>(pool.map((v) => [v, 0]));
  const out = new Map<string, T>();
  if (pool.length === 0) return out;
  for (const sp of speakers) {
    const rank = (v: T) => {
      const g = genderOf(v);
      return !sp.gender || g === sp.gender ? 0 : g === undefined ? 1 : 2;
    };
    const pick = [...pool].sort(
      (a, b) => rank(a) - rank(b) || uses.get(a)! - uses.get(b)! || pool.indexOf(a) - pool.indexOf(b)
    )[0];
    uses.set(pick, uses.get(pick)! + 1);
    out.set(sp.id, pick);
  }
  return out;
}

/** Below this median pitch a voice counts as male. */
const GENDER_SPLIT_HZ = 165;

/** Voice gender from the pitch of a speaker's phrases, or undefined with too little to go on. */
export function genderFromPitches(pitches: number[]): VoiceGender | undefined {
  const known = pitches.filter((p) => Number.isFinite(p) && p > 60).sort((a, b) => a - b);
  if (known.length === 0) return undefined;
  const mid = Math.floor(known.length / 2);
  const median = known.length % 2 ? known[mid] : (known[mid - 1] + known[mid]) / 2;
  return median < GENDER_SPLIT_HZ ? 'male' : 'female';
}
