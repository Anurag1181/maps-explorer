import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import QRCode from 'qrcode';
import { inspectPlace } from '../scripts/inspect-place.mjs';

test('inspection saves exact downloads and reports every photo, including download and reader failures', async () => {
  const out = await mkdtemp(join(tmpdir(), 'place-inspection-'));
  const bytes = await QRCode.toBuffer('upi://pay?pa=fixture@bank', { width: 120 });
  const photos = Array.from({ length: 4 }, (_, i) => ({ name: `photo${i}` }));
  let scans = 0;
  try {
    const report = await inspectPlace({ id: 'ChIJFixture1234', out, emit: () => {},
      client: { request: async () => ({ displayName: { text: '<script>fixture</script>' }, photos }), photo: async photo => { if (photo === photos[1]) throw new Error('fixture download error'); return bytes; } },
      reader: async () => { if (++scans === 3) throw new Error('fixture reader timeout'); return { ids: scans === 1 ? ['fixture@bank'] : [], decodedSymbols: 1, scan: { complete: true, tilesScanned: 9 }, durationMs: 1 }; } });
    assert.equal(report.photos.length, 4);
    assert.equal(report.photos.filter(photo => photo.downloaded).length, 3);
    assert.equal(scans, 3);
    assert.equal(report.photos[0].status, 'UPI QR decoded');
    assert.equal(report.photos[1].status, 'Download failed');
    assert.equal(report.photos[2].status, 'QR decoded; no UPI address');
    assert.equal(report.photos[3].status, 'Scan failed or timed out');
    assert.deepEqual(await readFile(join(out, report.photos[0].filename)), bytes);
    assert.equal(JSON.parse(await readFile(join(out, 'report.json'), 'utf8')).complete, true);
    assert((await readFile(join(out, 'index.html'), 'utf8')).includes('&lt;script&gt;fixture&lt;/script&gt;'));
    assert((await readFile(join(out, 'contact-sheet.jpg'))).length > 0);
  } finally { await rm(out, { recursive: true, force: true }); }
});
