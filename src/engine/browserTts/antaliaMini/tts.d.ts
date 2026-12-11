// Types for the vendored Antalia Mini engine (tts.js, Apache-2.0).
export const SAMPLE_RATE: number;
export const PRECISIONS: Record<string, { text: string; cond: string; flow: string; vocoder: string }>;

export interface AntaliaManifest {
  files: Record<string, { bytes: number; sha256: string }>;
  defaults?: { steps?: number; cfg?: number; speed?: number; temperature?: number };
  [key: string]: unknown;
}

export class Engine {
  static create(
    ort: unknown,
    buffers: Record<'text' | 'cond' | 'flow' | 'vocoder', ArrayBuffer | Uint8Array>,
    manifest: AntaliaManifest,
    providers?: string[]
  ): Promise<Engine>;
  defaults: { steps: number; cfg: number; speed: number; temperature: number };
}

export function speak(
  engine: Engine,
  modelText: string,
  options?: { seed?: number; steps?: number; cfg?: number; speed?: number; temperature?: number }
): AsyncGenerator<{ audio: Float32Array; index: number; count: number }>;
