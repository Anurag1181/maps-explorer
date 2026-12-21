import sharp from 'sharp';

// Resample existing pixels only. No generated content or QR-module guessing.
export async function rectify(buffer, corners, edge = 600) {
  const { data, info } = await sharp(buffer).removeAlpha().toColourspace('srgb').raw().toBuffer({ resolveWithObject: true });
  const a = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = [[0, 0], [edge, 0], [edge, edge], [0, edge]][i], { x: u, y: v } = corners[i];
    a.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u], [0, 0, 0, x, y, 1, -v * x, -v * y, v]);
  }
  for (let i = 0; i < 8; i++) {
    let pivot = i;
    for (let j = i + 1; j < 8; j++) if (Math.abs(a[j][i]) > Math.abs(a[pivot][i])) pivot = j;
    [a[i], a[pivot]] = [a[pivot], a[i]];
    if (Math.abs(a[i][i]) < 1e-9) throw new Error('Degenerate perspective region');
    const scale = a[i][i]; for (let j = i; j < 9; j++) a[i][j] /= scale;
    for (let row = 0; row < 8; row++) if (row !== i) { const factor = a[row][i]; for (let j = i; j < 9; j++) a[row][j] -= factor * a[i][j]; }
  }
  const h = a.map(row => row[8]), pad = 40, size = edge + 2 * pad, rgba = Buffer.alloc(size * size * 4, 255);
  for (let y = 0; y < edge; y++) for (let x = 0; x < edge; x++) {
    const den = h[6] * x + h[7] * y + 1, sx = (h[0] * x + h[1] * y + h[2]) / den, sy = (h[3] * x + h[4] * y + h[5]) / den;
    const left = Math.floor(sx), top = Math.floor(sy), dx = sx - left, dy = sy - top;
    if (left < 0 || top < 0 || left + 1 >= info.width || top + 1 >= info.height) continue;
    for (let c = 0; c < 3; c++) {
      const at = (xx, yy) => data[(yy * info.width + xx) * info.channels + (info.channels < 3 ? 0 : c)];
      rgba[((y + pad) * size + x + pad) * 4 + c] = (1 - dx) * (1 - dy) * at(left, top) + dx * (1 - dy) * at(left + 1, top) + (1 - dx) * dy * at(left, top + 1) + dx * dy * at(left + 1, top + 1);
    }
  }
  return sharp(rgba, { raw: { width: size, height: size, channels: 4 } }).png().toBuffer();
}
