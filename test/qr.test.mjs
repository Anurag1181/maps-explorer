import test from 'node:test';
import assert from 'node:assert/strict';
import QRCode from 'qrcode';
import { readQr } from '../packages/qr/index.mjs';

test('both real QR engines decode a synthetic payment QR and return only IDs and metrics', async () => {
  const image = await QRCode.toBuffer('upi://pay?pa=fixture@bank&pn=Test%20Shop', { width: 320 });
  for (const engine of ['zxing', 'jsqr']) {
    const result = await readQr(image, engine);
    assert.deepEqual(result.ids, ['fixture@bank']);
    assert.equal(result.decodedSymbols, 1);
    assert(!('crop' in result));
    assert(!('payload' in result));
  }
});
