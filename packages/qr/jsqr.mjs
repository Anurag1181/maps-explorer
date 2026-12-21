import sharp from 'sharp';
import jsQR from 'jsqr';

// Parse decoded QR contents only. Never open a payment link or send a payment.
export function extractUpiIds(payload) {
  try {
    const url = new URL(payload.trim());
    const upi = url.protocol.toLowerCase() === 'upi:' ||
      (url.protocol === 'intent:' && /(?:#Intent;|;)scheme=upi;/iu.test(url.hash));
    if (!upi || !['pay', 'mandate'].includes(url.hostname.toLowerCase())) return [];
    return [...new Set([...url.searchParams.entries()]
      .filter(([key, value]) => key.toLowerCase() === 'pa' && /^[a-z\d._-]{2,256}@[a-z\d.-]{2,64}$/iu.test(value))
      .map(([, value]) => value))];
  } catch { return []; }
}

export function overlappingTiles(width, height) {
  // Half-frame tiles, with 50% overlap: a QR crossing a tile edge is covered elsewhere.
  const tileWidth = Math.ceil(width / 2);
  const tileHeight = Math.ceil(height / 2);
  return [...new Set([0, Math.floor((width - tileWidth) / 2), width - tileWidth])].flatMap(left =>
    [...new Set([0, Math.floor((height - tileHeight) / 2), height - tileHeight])].map(top =>
      ({ left, top, width: tileWidth, height: tileHeight })));
}

async function decodePass(pipeline, found, seen, label) {
  const { data: raw, info } = await pipeline.toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  // Sharp can still emit two channels after greyscale(). jsQR requires RGBA.
  let data = raw;
  if (info.channels !== 4) {
    data = Buffer.alloc(info.width * info.height * 4, 255);
    for (let i = 0, pixel = 0; i < raw.length; i += info.channels, pixel += 4) {
      data[pixel] = raw[i];
      data[pixel + 1] = info.channels < 3 ? raw[i] : raw[i + 1];
      data[pixel + 2] = info.channels < 3 ? raw[i] : raw[i + 2];
      if (info.channels === 2) data[pixel + 3] = raw[i + 1];
    }
  }
  const pixels = new Uint8ClampedArray(data);
  // Mask each decoded symbol so a second QR in the same photo can also be read.
  for (let i = 0; i < 12; i++) {
    const code = jsQR(pixels, info.width, info.height, { inversionAttempts: 'attemptBoth' });
    if (!code) break;
    const points = ['topLeftCorner', 'topRightCorner', 'bottomLeftCorner', 'bottomRightCorner'].map(key => code.location[key]);
    const padding = 12;
    const left = Math.max(0, Math.floor(Math.min(...points.map(p => p.x))) - padding);
    const top = Math.max(0, Math.floor(Math.min(...points.map(p => p.y))) - padding);
    const right = Math.min(info.width, Math.ceil(Math.max(...points.map(p => p.x))) + padding);
    const bottom = Math.min(info.height, Math.ceil(Math.max(...points.map(p => p.y))) + padding);
    if (!seen.has(code.data)) {
      seen.add(code.data);
      const ids = extractUpiIds(code.data);
      if (ids.length) {
        found.push({ upiIds: ids, pass: label });
      }
    }
    for (let y = top; y < bottom; y++) pixels.fill(255, (y * info.width + left) * 4, (y * info.width + right) * 4);
  }
}

export async function scanPhoto(buffer, { thorough = true } = {}) {
  // Re-encode to a bounded, correctly oriented RGB image before the decode passes.
  const normalized = await sharp(buffer, { limitInputPixels: 60_000_000 }).rotate()
    .flatten({ background: '#ffffff' }).toColourspace('srgb')
    .resize({ width: 4096, height: 4096, fit: 'inside', withoutEnlargement: true }).png().toBuffer();
  const { width, height } = await sharp(normalized).metadata();
  const found = [];
  const seen = new Set();
  const tiles = thorough ? overlappingTiles(width, height) : [];
  const passes = [];
  let tilesScanned = 0;
  const runPass = async (pipeline, label) => {
    await decodePass(pipeline, found, seen, label);
    passes.push(label);
  };
  const base = () => sharp(normalized).resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true });
  await runPass(base(), 'full');
  if (thorough) {
    await runPass(base().greyscale().normalise().sharpen(), 'contrast');
    if (Math.max(width, height) > 1800) {
      await runPass(sharp(normalized).resize({ width: 2800, height: 2800, fit: 'inside', withoutEnlargement: true }), 'high-resolution');
    }
    for (const [index, tile] of tiles.entries()) {
      // Preserve source pixels: shrinking a half-frame crop can erase a small QR.
      const crop = () => sharp(normalized).extract(tile);
      await runPass(crop(), `tile-${index + 1}`);
      await runPass(crop().greyscale().normalise().sharpen(), `tile-${index + 1}-contrast`);
      tilesScanned++;
    }
  }
  return { matches: found, decodedSymbols: seen.size, width, height,
    scan: { complete: true, tilesPlanned: tiles.length, tilesScanned, passes } };
}
