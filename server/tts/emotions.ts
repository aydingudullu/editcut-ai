/**
 * One emotion id from the studio ("excited", "whisper" …) mapped to each
 * vendor's own way of steering delivery.
 */
export interface EmotionDescriptor {
  /** Natural-language direction for prompt-steered models (Gemini, OpenAI). */
  styleText: string;
  voxcpmTag: string;
  /** Inline audio tag for ElevenLabs v3 / v4 (`[whispers]`), empty = none. */
  elevenTag: string;
  elevenStability: number;
  elevenStyle: number;
  fishTag: string;
  /** MiniMax `voice_setting.emotion` value, empty = let the model decide. */
  minimaxEmotion: string;
}

export const EMOTION_DESCRIPTORS: Record<string, EmotionDescriptor> = {
  neutral: {
    styleText: 'Clear, natural studio dubbing narrator',
    voxcpmTag: '',
    elevenTag: '',
    elevenStability: 0.52,
    elevenStyle: 0.12,
    fishTag: '',
    minimaxEmotion: '',
  },
  excited: {
    styleText: 'Energetic, excited, charismatic, enthusiastic delivery',
    voxcpmTag: 'energetic, excited, enthusiastic tone, slightly faster',
    elevenTag: '[excited]',
    elevenStability: 0.34,
    elevenStyle: 0.42,
    fishTag: '[excited]',
    minimaxEmotion: 'happy',
  },
  dramatic: {
    styleText: 'Deep, cinematic, dramatic movie trailer narrator with deliberate pauses',
    voxcpmTag: 'deep, dramatic, cinematic, intense authoritative narrator',
    elevenTag: '[dramatic]',
    elevenStability: 0.38,
    elevenStyle: 0.48,
    fishTag: '[dramatic]',
    minimaxEmotion: '',
  },
  serious: {
    styleText: 'Calm, serious, articulate broadcast news anchor',
    voxcpmTag: 'calm, serious, professional news anchor tone',
    elevenTag: '',
    elevenStability: 0.68,
    elevenStyle: 0.1,
    fishTag: '',
    minimaxEmotion: 'calm',
  },
  sad: {
    styleText: 'Soft, melancholic, emotional, empathetic delivery',
    voxcpmTag: 'soft, sad, emotional, gentle slow pace',
    elevenTag: '[sad]',
    elevenStability: 0.35,
    elevenStyle: 0.35,
    fishTag: '[sad]',
    minimaxEmotion: 'sad',
  },
  angry: {
    styleText: 'Intense, firm, angry, urgent forceful delivery',
    voxcpmTag: 'angry, intense, firm forceful tone',
    elevenTag: '[angry]',
    elevenStability: 0.3,
    elevenStyle: 0.55,
    fishTag: '[angry]',
    minimaxEmotion: 'angry',
  },
  whisper: {
    styleText: 'Low, mysterious, intimate suspenseful whisper',
    voxcpmTag: 'low, soft whisper, mysterious suspenseful tone',
    elevenTag: '[whispers]',
    elevenStability: 0.4,
    elevenStyle: 0.3,
    fishTag: '[whisper]',
    minimaxEmotion: 'whisper',
  },
  cheerful: {
    styleText: 'Warm, cheerful, smiling, friendly conversational storyteller',
    voxcpmTag: 'warm, cheerful, friendly smiling tone',
    elevenTag: '[happy]',
    elevenStability: 0.42,
    elevenStyle: 0.35,
    fishTag: '[happy]',
    minimaxEmotion: 'happy',
  },
};

export function getEmotion(id?: string): EmotionDescriptor {
  return EMOTION_DESCRIPTORS[id || 'neutral'] ?? EMOTION_DESCRIPTORS.neutral;
}

/** Combines the emotion's direction with the user's own style text. */
export function styleDirection(emotion?: string, style?: string): string {
  return [getEmotion(emotion).styleText, style?.trim() || ''].filter(Boolean).join('. ');
}

/** 1 = natural pace; "bright" reads a touch faster, "deep" a touch slower. */
export function toneSpeed(tone?: string, speed?: number): number {
  if (typeof speed === 'number' && Number.isFinite(speed)) return speed;
  return tone === 'bright' ? 1.04 : tone === 'deep' ? 0.96 : 1;
}
