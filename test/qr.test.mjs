import test from 'node:test';
import assert from 'node:assert/strict';
import QRCode from 'qrcode';
import { readQr } from '../packages/qr/index.mjs';

test('jsQR decodes a synthetic payment QR and returns only IDs and metrics', async () => {
  const image = await QRCode.toBuffer('upi://pay?pa=fixture@bank&pn=Test%20Shop', { width: 320 });
  const result = await readQr(image);
  assert.deepEqual(result.ids, ['fixture@bank']);
  assert.equal(result.decodedSymbols, 1);
  assert.equal(result.scan.tilesScanned, 9);
  assert.equal(result.scan.tilesPlanned, 9);
  assert.equal(result.scan.complete, true);
  for (let tile = 1; tile <= 9; tile++) {
    assert(result.scan.passes.includes(`tile-${tile}`), 'all sections run even after the full image yields a QR');
    assert(result.scan.passes.includes(`tile-${tile}-contrast`));
  }
  assert(!('crop' in result));
  assert(!('payload' in result));
});

test('jsQR recovers a small off-centre QR that full-image downscaling loses', async () => {
  const { default: sharp } = await import('sharp');
  const { scanPhoto } = await import('../packages/qr/jsqr.mjs');
  const qr = await QRCode.toBuffer('upi://pay?pa=smallfixture@bank&pn=Small%20Shop', { scale: 2, margin: 4 });
  const image = await sharp({ create: { width: 4096, height: 3072, channels: 3, background: '#b3a48e' } })
    .composite([{ input: qr, left: 2960, top: 1260 }]).png().toBuffer();
  const full = await scanPhoto(image, { thorough: false });
  assert.equal(full.matches.length, 0, 'fixture must require a higher-detail pass');
  const result = await readQr(image);
  assert.deepEqual(result.ids, ['smallfixture@bank'], 'jsQR must preserve tiny QR details');
});


test('overlapping sections cover every pixel, including odd sizes and quadrant seams', async () => {
  const { overlappingTiles } = await import('../packages/qr/jsqr.mjs');
  for (const [width, height] of [[13, 9], [12, 8], [1, 9], [9, 1], [1, 1]]) {
    const tiles = overlappingTiles(width, height);
    for (const tile of tiles) {
      assert(tile.left >= 0 && tile.top >= 0);
      assert(tile.left + tile.width <= width && tile.top + tile.height <= height);
    }
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        assert(tiles.some(tile => x >= tile.left && x < tile.left + tile.width && y >= tile.top && y < tile.top + tile.height), `uncovered pixel ${x},${y}`);
      }
    }
    if (width > 1 && height > 1) {
      assert(tiles.some(tile => tile.left < width / 2 && tile.left + tile.width > width / 2 && tile.top < height / 2 && tile.top + tile.height > height / 2), 'an overlapping section spans the quadrant intersection');
    }
  }
});

test('a QR spanning the four quadrant boundaries is decoded and deduplicated', async () => {
  const { default: sharp } = await import('sharp');
  const qr = await QRCode.toBuffer('upi://pay?pa=boundaryfixture@bank', { width: 240 });
  const image = await sharp({ create: { width: 1200, height: 900, channels: 3, background: '#c0bfb0' } })
    .composite([{ input: qr, left: 480, top: 330 }]).png().toBuffer();
  const result = await readQr(image);
  assert.deepEqual(result.ids, ['boundaryfixture@bank']);
  assert.equal(result.scan.tilesScanned, 9);
  assert.equal(result.scan.passes.length, 20, 'two full-image passes and two passes per section');
});

test('finder evidence is labelled possible and unreadable rather than QR absent', async () => {
  const { default: sharp } = await import('sharp');
  const { scanPhoto } = await import('../packages/qr/jsqr.mjs');
  const qr = await QRCode.toBuffer('upi://pay?pa=damagedfixture@bank', { width: 320 });
  const blank = await sharp({ create: { width: 155, height: 130, channels: 3, background: '#fff' } }).png().toBuffer();
  const damaged = await sharp(qr).composite([{ input: blank, left: 105, top: 105 }]).png().toBuffer();
  const result = await scanPhoto(damaged, { thorough: true });
  assert.equal(result.matches.length, 0);
  assert.equal(result.qrStatus, 'possible_qr_unreadable');
  assert(result.candidates.length > 0);
  assert(result.candidates.every(region => region.confidence === 'heuristic'));
});

test('QR workers can be interrupted without waiting for the reader timeout', async () => {
  const controller = new AbortController(); controller.abort();
  await assert.rejects(readQr(Buffer.from('fixture'), 80000, { signal: controller.signal }), /interrupted/);
});
