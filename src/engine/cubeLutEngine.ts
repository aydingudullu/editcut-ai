import { CustomLut } from '../types/studio';

// Parse standard Adobe / DaVinci Resolve .cube 3D or 1D LUT files
export function parseCubeLut(content: string, filename: string): CustomLut {
  const lines = content.split(/\r?\n/);
  let size3d = 0;
  let size1d = 0;
  let title = filename.replace(/\.cube$/i, '');
  const values: number[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    if (line.startsWith('TITLE')) {
      const m = line.match(/TITLE\s+"?([^"]+)"?/);
      if (m) title = m[1].trim();
      continue;
    }
    if (line.startsWith('LUT_3D_SIZE')) {
      size3d = parseInt(line.split(/\s+/)[1], 10) || 0;
      continue;
    }
    if (line.startsWith('LUT_1D_SIZE')) {
      size1d = parseInt(line.split(/\s+/)[1], 10) || 0;
      continue;
    }
    if (line.startsWith('DOMAIN_MIN') || line.startsWith('DOMAIN_MAX')) continue;

    const parts = line.split(/\s+/);
    if (parts.length >= 3) {
      const r = parseFloat(parts[0]);
      const g = parseFloat(parts[1]);
      const b = parseFloat(parts[2]);
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
        values.push(
          Math.max(0, Math.min(1, r)),
          Math.max(0, Math.min(1, g)),
          Math.max(0, Math.min(1, b))
        );
      }
    }
  }

  // Convert 1D LUT into a compact 17^3 3D LUT so renderer uses one unified fast path
  if (size3d === 0 && size1d > 1 && values.length >= size1d * 3) {
    const n = 17;
    const cubeData: number[] = [];
    for (let bi = 0; bi < n; bi++) {
      const bIdx = Math.min(size1d - 1, Math.round((bi / (n - 1)) * (size1d - 1)));
      for (let gi = 0; gi < n; gi++) {
        const gIdx = Math.min(size1d - 1, Math.round((gi / (n - 1)) * (size1d - 1)));
        for (let ri = 0; ri < n; ri++) {
          const rIdx = Math.min(size1d - 1, Math.round((ri / (n - 1)) * (size1d - 1)));
          cubeData.push(values[rIdx * 3], values[gIdx * 3 + 1], values[bIdx * 3 + 2]);
        }
      }
    }
    return {
      id: `lut_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: title,
      size: n,
      data: cubeData,
    };
  }

  if (size3d < 2 || values.length < size3d * size3d * size3d * 3) {
    throw new Error('Invalid or incomplete .cube LUT file.');
  }

  return {
    id: `lut_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name: title,
    size: size3d,
    data: values.slice(0, size3d * size3d * size3d * 3),
  };
}

// Fast trilinear 3D LUT pass applied directly onto Canvas ImageData
export function applyCubeLutToContext(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  lut: CustomLut,
  clipRegion?: { x: number; y: number; w: number; h: number }
): void {
  const rx = Math.max(0, Math.floor(clipRegion?.x ?? 0));
  const ry = Math.max(0, Math.floor(clipRegion?.y ?? 0));
  const rw = Math.min(width - rx, Math.floor(clipRegion?.w ?? width));
  const rh = Math.min(height - ry, Math.floor(clipRegion?.h ?? height));
  if (rw <= 0 || rh <= 0) return;

  const img = ctx.getImageData(rx, ry, rw, rh);
  const px = img.data;
  const size = lut.size;
  const maxIdx = size - 1;
  const data = lut.data;
  const scale = maxIdx / 255;

  for (let i = 0; i < px.length; i += 4) {
    const rF = px[i] * scale;
    const gF = px[i + 1] * scale;
    const bF = px[i + 2] * scale;

    const r0 = rF | 0;
    const g0 = gF | 0;
    const b0 = bF | 0;
    const r1 = r0 < maxIdx ? r0 + 1 : maxIdx;
    const g1 = g0 < maxIdx ? g0 + 1 : maxIdx;
    const b1 = b0 < maxIdx ? b0 + 1 : maxIdx;

    const dr = rF - r0;
    const dg = gF - g0;
    const db = bF - b0;

    // Nearest + linear blend along R & G for crisp 60fps Canvas speed
    const idx000 = (b0 * size * size + g0 * size + r0) * 3;
    const idx100 = (b0 * size * size + g0 * size + r1) * 3;
    const idx010 = (b0 * size * size + g1 * size + r0) * 3;
    const idx001 = (b1 * size * size + g0 * size + r0) * 3;

    const rOut =
      data[idx000] +
      (data[idx100] - data[idx000]) * dr +
      (data[idx010] - data[idx000]) * dg +
      (data[idx001] - data[idx000]) * db;
    const gOut =
      data[idx000 + 1] +
      (data[idx100 + 1] - data[idx000 + 1]) * dr +
      (data[idx010 + 1] - data[idx000 + 1]) * dg +
      (data[idx001 + 1] - data[idx000 + 1]) * db;
    const bOut =
      data[idx000 + 2] +
      (data[idx100 + 2] - data[idx000 + 2]) * dr +
      (data[idx010 + 2] - data[idx000 + 2]) * dg +
      (data[idx001 + 2] - data[idx000 + 2]) * db;

    px[i] = Math.max(0, Math.min(255, (rOut * 255) | 0));
    px[i + 1] = Math.max(0, Math.min(255, (gOut * 255) | 0));
    px[i + 2] = Math.max(0, Math.min(255, (bOut * 255) | 0));
  }

  ctx.putImageData(img, rx, ry);
}
