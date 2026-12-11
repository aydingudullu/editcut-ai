// The free browser voices: ids, download sizes and notes. No imports, so the
// dubbing catalog and the UI can list them without loading any model code.

export type BrowserTtsModelId = 'ema-lightning-tr' | 'antalia-mini-tr' | 'ahenk-cep-tr';

export interface BrowserTtsModelInfo {
  id: BrowserTtsModelId;
  name: string;
  /** Download size on first use, in MB. */
  sizeMb: number;
  noteTr: string;
  noteEn: string;
  /** Short licence line shown under the model. */
  license: string;
}

export const BROWSER_TTS_MODELS: BrowserTtsModelInfo[] = [
  {
    id: 'ema-lightning-tr',
    name: 'EMA Lightning',
    sizeMb: 28,
    noteTr: 'Varsayılan ses, hızlı.',
    noteEn: 'Default voice, fast.',
    license: 'Apache-2.0',
  },
  {
    id: 'antalia-mini-tr',
    name: 'Antalia Mini',
    sizeMb: 23,
    noteTr: "Tek ses; EMA'dan biraz yavaş, Ahenk'ten hızlı.",
    noteEn: 'One voice; a little slower than EMA, faster than Ahenk.',
    license: 'Apache-2.0',
  },
  {
    id: 'ahenk-cep-tr',
    name: 'Ahenk Cep',
    sizeMb: 18,
    noteTr: 'Rakam, tarih ve kısaltmaları en iyi okur; biraz yavaş.',
    noteEn: 'Reads numbers, dates and abbreviations best; a little slow.',
    license: 'CC BY 4.0 (ağırlıklar) · Ahenk Cep, Özgür Güler',
  },
];

export function isBrowserTtsModel(id: string | undefined): id is BrowserTtsModelId {
  return BROWSER_TTS_MODELS.some((m) => m.id === id);
}

export function browserTtsModelInfo(id: BrowserTtsModelId): BrowserTtsModelInfo {
  return BROWSER_TTS_MODELS.find((m) => m.id === id)!;
}

