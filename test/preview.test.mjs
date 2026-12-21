import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import QRCode from 'qrcode';
import { publishPreview, deletePreview, previewImage } from '../lib/preview.mjs';
import { newJob, beginShop, processPhoto, pauseJob } from '../lib/engine.mjs';
import { updateState, readState } from '../lib/store.mjs';
import { GET } from '../app/api/preview/route.js';
import { sessionCookie } from '../lib/auth.mjs';

// Never let an exported production storage configuration affect a local fixture.
for (const key of ['DATABASE_URL', 'VERCEL', 'UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN']) delete process.env[key];

test('current preview is private, uncached and removed after completion or interruption', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'explorer-preview-'));
  process.env.EXPLORER_DATA_DIR = dir;
  const oldPassword = process.env.APP_PASSWORD;
  process.env.APP_PASSWORD = 'offline-preview-password';
  const image = await QRCode.toBuffer('upi://pay?pa=preview@bank', { width: 320 });
  let preview;
  try {
    await newJob({ tags: ['0'] });
    preview = await publishPreview(image, { authorAttributions: [{ displayName: 'Fixture Photographer', uri: 'https://www.google.com/maps/contrib/fixture' }] });
    await updateState(state => { state.job.current = { phase: 'analysis', photo: 1, preview }; });
    const url = `http://localhost:3100/api/preview?id=${preview.id}`;
    assert.equal((await GET(new Request(url))).status, 401);
    const request = () => new Request(url, { headers: { Cookie: sessionCookie().split(';')[0] } });
    const response = await GET(request());
    assert.equal(response.status, 200);
    assert.match(response.headers.get('cache-control'), /no-store/);
    assert.equal(response.headers.get('content-type'), 'image/jpeg');
    const jpeg = Buffer.from(await response.arrayBuffer());
    assert.equal(jpeg.readUInt16BE(0), 0xffd8);
    assert.equal(preview.authors[0].name, 'Fixture Photographer');
    assert.deepEqual(await readdir(dir), ['state.json'], 'no image files are written');
    assert(!(await readFile(join(dir, 'state.json'), 'utf8')).includes('"image":'));
    await deletePreview(preview.id);
    assert.equal((await GET(request())).status, 404);
    await updateState(state => { state.job.status = 'paused'; });
    const job = await newJob({ tags: ['0'] });
    await updateState(state => { state.pending.fixture = { id: 'fixture', name: 'Fixture', category: 'Kirana', url: 'https://maps.google.com/', tagId: '0', tag: 'paan shops', results: {} }; });
    const dependencies = { client: { photos: async () => [{}], photo: async () => image }, readQr: async () => {
      const state = await readState(); preview = state.job.current.preview;
      const visible = Boolean(await previewImage(preview.id));
      await pauseJob();
      return { ids: visible ? ['preview@bank'] : [], durationMs: 1 };
    } };
    await beginShop(job.id, 'fixture', dependencies);
    assert.equal(await processPhoto(job.id, 'fixture', 0, dependencies), false);
    assert.deepEqual((await readState()).positives.fixture.upi_ids, ['preview@bank'], 'preview was available during decoding');
    assert.equal((await readState()).job.current.preview, undefined);
    assert.equal(await previewImage(preview.id), null, 'preview is unavailable immediately after interruption');
  } finally {
    if (preview) await deletePreview(preview.id);
    delete process.env.EXPLORER_DATA_DIR;
    if (oldPassword === undefined) delete process.env.APP_PASSWORD; else process.env.APP_PASSWORD = oldPassword;
    await rm(dir, { recursive: true, force: true });
  }
});
