import { describe, expect, it } from 'vitest';
import { encodeStereoPcmToWavBlob } from '../audioAnalysisEngine';

describe('encodeStereoPcmToWavBlob', () => {
  it('writes a valid 16-bit stereo WAV header and clamped samples', async () => {
    const left = new Float32Array([0, 1, -1, 2]);
    const right = new Float32Array([0.5, -0.5, 0, -2]);
    const blob = encodeStereoPcmToWavBlob(left, right, 48000);
    expect(blob.type).toBe('audio/wav');
    expect(blob.size).toBe(44 + 4 * 4);

    const view = new DataView(await blob.arrayBuffer());
    const str = (o: number, n: number) =>
      String.fromCharCode(...Array.from({ length: n }, (_, i) => view.getUint8(o + i)));
    expect(str(0, 4)).toBe('RIFF');
    expect(str(8, 4)).toBe('WAVE');
    expect(str(36, 4)).toBe('data');
    expect(view.getUint16(22, true)).toBe(2);
    expect(view.getUint32(24, true)).toBe(48000);
    expect(view.getUint16(34, true)).toBe(16);
    expect(view.getUint32(40, true)).toBe(16);

    expect(view.getInt16(44 + 4, true)).toBe(0x7fff); // left[1] = 1
    expect(view.getInt16(44 + 8, true)).toBe(-0x8000); // left[2] = -1
    expect(view.getInt16(44 + 12, true)).toBe(0x7fff); // left[3] = 2 clamped
    expect(view.getInt16(44 + 14, true)).toBe(-0x8000); // right[3] = -2 clamped
  });
});
