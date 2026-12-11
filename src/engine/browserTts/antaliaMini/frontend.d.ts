// Types for the vendored Antalia Mini text frontend (frontend.js, Apache-2.0).
export interface AntaliaFrontend {
  modelText(text: string): string;
  warmup(): void;
}
export function createFrontend(data: unknown): AntaliaFrontend;
export function decodeAsset(bytes: ArrayBuffer | Uint8Array): Promise<unknown>;
