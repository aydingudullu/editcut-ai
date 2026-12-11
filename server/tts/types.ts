/**
 * Provider-agnostic text-to-speech layer.
 *
 * Every cloud TTS vendor is wrapped in a small adapter that turns one unified
 * request into the vendor's own REST call. API keys only ever live in the
 * server's environment: adapters read them from `ctx.env` and nothing in this
 * module returns a key to the browser.
 */

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface TtsContext {
  fetch: FetchLike;
  env: Record<string, string | undefined>;
  signal?: AbortSignal;
}

export type TtsModelTier = 'quality' | 'balanced' | 'fast' | 'realtime' | 'expressive';

export interface TtsModelInfo {
  id: string;
  label: string;
  description?: string;
  tier?: TtsModelTier;
  /** Language codes the vendor documents for the model (empty = not documented). */
  languages?: string[];
  /** Model understands inline audio / emotion tags such as `[whispers]`. */
  supportsAudioTags?: boolean;
  maxChars?: number;
  recommended?: boolean;
  /** false when the model id could not be confirmed in the vendor's own docs. */
  verified?: boolean;
  source: 'registry' | 'live' | 'env';
}

export interface TtsVoiceInfo {
  id: string;
  name: string;
  language?: string;
  gender?: string;
  description?: string;
  category?: string;
  isCustom?: boolean;
  previewUrl?: string;
}

export interface TtsCapabilities {
  voiceList: boolean;
  voiceClone: boolean;
  voiceDesign: boolean;
  voiceChanger: boolean;
  emotion: boolean;
  voiceSettings: boolean;
  multiSpeaker: boolean;
}

export interface TtsVoiceSettings {
  stability?: number;
  similarityBoost?: number;
  style?: number;
  useSpeakerBoost?: boolean;
  /** ElevenLabs v4 professional clones only. */
  cloneStrength?: number;
}

export interface TtsSynthesisInput {
  text: string;
  secondText?: string;
  mode?: 'single' | 'dual';
  model?: string;
  voiceId?: string;
  secondVoiceId?: string;
  speakerOneName?: string;
  speakerTwoName?: string;
  /** ISO 639-1 code ("tr") or BCP-47 tag ("tr-TR"). */
  language?: string;
  emotion?: string;
  style?: string;
  tone?: 'deep' | 'normal' | 'bright';
  /** 1 = natural pace. Each adapter clamps it to the vendor's range. */
  speed?: number;
  voiceSettings?: TtsVoiceSettings;
}

export interface TtsAudioResult {
  audio: Buffer;
  mimeType: string;
  modelUsed: string;
  voiceUsed: string;
}

export interface TtsCloneFile {
  name: string;
  mimeType: string;
  data: Buffer;
}

export interface TtsCloneInput {
  name: string;
  description?: string;
  files: TtsCloneFile[];
  removeBackgroundNoise?: boolean;
  labels?: Record<string, string>;
}

export interface TtsDesignInput {
  description: string;
  model?: string;
  text?: string;
  autoGenerateText?: boolean;
  guidanceScale?: number;
  loudness?: number;
  seed?: number;
}

export interface TtsDesignPreview {
  generatedVoiceId: string;
  audioBase64: string;
  mimeType: string;
  durationSecs?: number;
  language?: string;
}

export interface TtsSaveDesignInput {
  generatedVoiceId: string;
  name: string;
  description: string;
}

export interface TtsVoiceChangeInput {
  voiceId: string;
  model?: string;
  audio: Buffer;
  mimeType: string;
  removeBackgroundNoise?: boolean;
  voiceSettings?: TtsVoiceSettings;
}

export interface TtsProviderAdapter {
  id: string;
  label: string;
  /** Env variable names the adapter reads its key from (first one is shown in errors). */
  envKeys: string[];
  capabilities: TtsCapabilities;
  defaultModel: string;
  defaultVoiceId?: string;
  isConfigured(env: TtsContext['env']): boolean;
  /** Live model list from the vendor, when the vendor publishes one. */
  listLiveModels?(ctx: TtsContext): Promise<TtsModelInfo[]>;
  listVoices?(
    ctx: TtsContext,
    opts: { search?: string; language?: string }
  ): Promise<TtsVoiceInfo[]>;
  synthesize(input: TtsSynthesisInput, ctx: TtsContext): Promise<TtsAudioResult>;
  cloneVoice?(input: TtsCloneInput, ctx: TtsContext): Promise<{ voiceId: string; name: string }>;
  designVoice?(input: TtsDesignInput, ctx: TtsContext): Promise<TtsDesignPreview[]>;
  saveDesignedVoice?(
    input: TtsSaveDesignInput,
    ctx: TtsContext
  ): Promise<{ voiceId: string; name: string }>;
  changeVoice?(input: TtsVoiceChangeInput, ctx: TtsContext): Promise<TtsAudioResult>;
}

/** An error whose message is safe to show the user. `status` is the HTTP code to answer with. */
export class TtsError extends Error {
  readonly status: number;
  readonly code: string;
  readonly provider?: string;

  constructor(message: string, opts: { status?: number; code?: string; provider?: string } = {}) {
    super(message);
    this.name = 'TtsError';
    this.status = opts.status ?? 500;
    this.code = opts.code ?? 'TTS_ERROR';
    this.provider = opts.provider;
  }
}
