import { describe, expect, it } from 'vitest';
import { parseCubeLut } from '../cubeLutEngine';

function identityCube(size: number, title?: string): string {
  const lines: string[] = [];
  if (title) lines.push(`TITLE "${title}"`);
  lines.push('# comment line', `LUT_3D_SIZE ${size}`, 'DOMAIN_MIN 0 0 0', 'DOMAIN_MAX 1 1 1');
  for (let b = 0; b < size; b++)
    for (let g = 0; g < size; g++)
      for (let r = 0; r < size; r++)
        lines.push(`${r / (size - 1)} ${g / (size - 1)} ${b / (size - 1)}`);
  return lines.join('\r\n');
}

describe('parseCubeLut', () => {
  it('parses a 3D LUT with title, comments and CRLF line endings', () => {
    const lut = parseCubeLut(identityCube(2, 'My Look'), 'file.cube');
    expect(lut.name).toBe('My Look');
    expect(lut.size).toBe(2);
    expect(lut.data).toHaveLength(2 * 2 * 2 * 3);
    expect(lut.data.slice(0, 3)).toEqual([0, 0, 0]);
    expect(lut.data.slice(-3)).toEqual([1, 1, 1]);
    expect(lut.id).toMatch(/^lut_/);
  });

  it('falls back to the filename (without .cube) when there is no TITLE', () => {
    const lut = parseCubeLut(identityCube(2), 'Teal Orange.CUBE');
    expect(lut.name).toBe('Teal Orange');
  });

  it('clamps values into 0..1', () => {
    const src = ['LUT_3D_SIZE 2', ...Array(8).fill('-0.5 0.5 1.5')].join('\n');
    const lut = parseCubeLut(src, 'x.cube');
    expect(lut.data.slice(0, 3)).toEqual([0, 0.5, 1]);
  });

  it('expands a 1D LUT into a 17^3 3D LUT', () => {
    const src = ['LUT_1D_SIZE 2', '0 0 0', '1 1 1'].join('\n');
    const lut = parseCubeLut(src, 'curve.cube');
    expect(lut.size).toBe(17);
    expect(lut.data).toHaveLength(17 ** 3 * 3);
    expect(lut.data.slice(0, 3)).toEqual([0, 0, 0]);
    expect(lut.data.slice(-3)).toEqual([1, 1, 1]);
  });

  it('throws on an incomplete LUT', () => {
    expect(() => parseCubeLut('LUT_3D_SIZE 4\n0 0 0\n', 'bad.cube')).toThrow(/Invalid/);
    expect(() => parseCubeLut('', 'empty.cube')).toThrow();
  });
});
