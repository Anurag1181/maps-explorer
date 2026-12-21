import sharp from 'sharp';
import { readFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, parse } from 'node:path';
import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader';
import { extractUpiIds, overlappingTiles } from './jsqr.mjs';

// Load the exact installed package's binary locally; never download WASM from a CDN.
const require = createRequire(import.meta.url);
let packageRoot = dirname(require.resolve('zxing-wasm/reader'));
while (packageRoot !== parse(packageRoot).root) {
  const manifest = join(packageRoot, 'package.json');
  if (existsSync(manifest) && JSON.parse(readFileSync(manifest, 'utf8')).name === 'zxing-wasm') break;
  packageRoot = dirname(packageRoot);
}
const binary = readFileSync(join(packageRoot, 'dist', 'reader', 'zxing_reader.wasm'));
const ready = prepareZXingModule({
  overrides: { wasmBinary: binary.buffer.slice(binary.byteOffset, binary.byteOffset + binary.byteLength) },
  fireImmediately: true,
});

async function decodePass(pipeline, matches, seen, pass, tryHarder) {
  const png = await pipeline.png().toBuffer();
  const { width, height } = await sharp(png).metadata();
  const results = await readBarcodes(new Uint8Array(png), {
    formats: ['QRCode'], tryHarder, tryRotate: true, tryInvert: true,
    tryDownscale: true, maxNumberOfSymbols: 255, returnErrors: false,
  });
  for (const result of results) {
    if (result.isValid === false || !result.text || seen.has(result.text)) continue;
    seen.add(result.text);
    const upiIds = extractUpiIds(result.text);
    if (!upiIds.length) continue;
    matches.push({ upiIds, pass });
  }
}

export async function scanPhoto(buffer, { thorough = true, strategy } = {}) {
  await ready;
  const normalized = await sharp(buffer, { limitInputPixels: 60_000_000 }).rotate()
    .flatten({ background: '#ffffff' }).toColourspace('srgb')
    .resize({ width: 4096, height: 4096, fit: 'inside', withoutEnlargement: true }).png().toBuffer();
  const { width, height } = await sharp(normalized).metadata();
  const matches = [];
  const seen = new Set();
  const base = () => sharp(normalized).resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true });
  await decodePass(base(), matches, seen, 'full', false);
  const adaptive = strategy === 'adaptive';
  const result = () => ({ matches, decodedSymbols: seen.size, width, height });
  if (adaptive && matches.length) return result();
  if (thorough) {
    await decodePass(base().greyscale().normalise().sharpen(), matches, seen, 'contrast', true);
    if (adaptive && matches.length) return result();
    if (Math.max(width, height) > 1800) {
      await decodePass(sharp(normalized).resize({ width: 2800, height: 2800, fit: 'inside', withoutEnlargement: true }), matches, seen, 'high-resolution', true);
      if (adaptive && matches.length) return result();
    }
    if (adaptive) {
      // Four corner crops plus the centre; reserve the 9x2 exhaustive search
      // for the explicit full-comparison mode.
      const tiles = overlappingTiles(width, height);
      for (const index of [...new Set([0, 2, 4, 6, 8].filter(i => i < tiles.length))]) {
        const tile = tiles[index];
        await decodePass(sharp(normalized).extract(tile).resize({ width: 1200, height: 1200, fit: 'inside', withoutEnlargement: true }), matches, seen, `fast-tile-${index}`, false);
        if (matches.length) return result();
      }
      return result();
    }
    // Continue after a successful read: another, smaller UPI QR can share the photo.
    for (const [index, tile] of overlappingTiles(width, height).entries()) {
      // Cap enlargement at 2x: turning a tiny half-frame into 1400 pixels adds
      // no source detail and makes the exhaustive native reader much slower.
      const edge = Math.min(1400, Math.max(tile.width, tile.height) * 2);
      const tileImage = () => sharp(normalized).extract(tile).resize({ width: edge, height: edge, fit: 'inside' });
      await decodePass(tileImage(), matches, seen, `tile-${index + 1}`, true);
      await decodePass(tileImage().greyscale().normalise().sharpen(), matches, seen, `tile-${index + 1}-contrast`, true);
    }
  }
  return { matches, decodedSymbols: seen.size, width, height };
}
