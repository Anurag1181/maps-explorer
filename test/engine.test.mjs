import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { newJob, discover, beginShop, processPhoto, finishShop, chooseTask, pauseJob } from '../lib/engine.mjs';
import { readState, updateState } from '../lib/store.mjs';
import { clientFor } from '../lib/client.mjs';

for (const key of ['DATABASE_URL', 'VERCEL', 'UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN']) delete process.env[key];

test('paginated discovery deduplicates; tenth-photo UPI appears live; negative metadata is discarded; results survive restarts', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'explorer-engine-'));
  process.env.EXPLORER_DATA_DIR = dir;
  try {
    const job = await newJob({ tags: ['0'], maxShops: 10, requestBudget: 100 });
    const place = id => ({ id, displayName: { text: `${id} shop` }, primaryTypeDisplayName: { text: 'Kirana store' }, formattedAddress: 'HSR Layout Bengaluru 560102', addressComponents: [{ types: ['postal_code'], longText: '560102' }] });
    let pages = 0;
    const query = (await chooseTask(job.id)).query;
    await discover(job.id, query, { client: {}, search: async (client, query, token) => {
      pages++;
      return token ? { places: [place('positive'), place('negative')] } : { places: [place('positive'), { ...place('outside'), formattedAddress: 'Different locality' }], nextPageToken: 'second' };
    } });
    assert.equal(pages, 2);
    assert.equal(Object.keys((await readState()).pending).length, 2);
    const resources = Array.from({ length: 10 }, (_, i) => ({ name: `private-photo-reference-${i}` }));
    let downloads = 0, jsqr = 0;
    let removedPreviews = 0;
    const dependencies = { preview: { publish: async () => ({ id: 'offline-preview', expiresAt: Date.now() + 10000, authors: [] }), remove: async id => { if (id) removedPreviews++; } }, client: {
      photos: async id => id === 'negative' ? [] : resources,
      photo: async photo => { downloads++; return Buffer.from(String(resources.indexOf(photo))); },
    }, readQr: async buffer => {
      jsqr++;
      return { ids: buffer.toString() === '9' ? ['tenthphoto@bank'] : [], durationMs: 1 };
    } };
    assert.equal(await beginShop(job.id, 'positive', dependencies), 10);
    for (let i = 0; i < 10; i++) await processPhoto(job.id, 'positive', i, dependencies);
    assert.deepEqual((await readState()).positives.positive.upi_ids, ['tenthphoto@bank'], 'visible before the shop finishes');
    assert.equal(downloads, 10);
    assert.equal(jsqr, 10, 'jsQR scans every photo');
    assert.equal(removedPreviews, 10, 'each preview is removed after its photo finishes');
    assert.equal((await readState()).job.current.preview, undefined);
    await processPhoto(job.id, 'positive', 9, dependencies);
    assert.equal(downloads, 10, 'replayed completed photo is not downloaded again');
    await finishShop(job.id, 'positive');
    await beginShop(job.id, 'negative', dependencies);
    await finishShop(job.id, 'negative');
    const state = await readState();
    assert.equal(Object.keys(state.pending).length, 0);
    assert.equal(state.seen.negative.status, 'no_upi');
    assert(!('name' in state.seen.negative));
    assert(!('results' in state.seen.negative));
    assert.equal(Object.keys(state.positives).length, 1);
    assert.equal(state.stats.photos, 10);
    assert(state.logs.filter(entry => entry.event === 'READER_START').every(entry => entry.engine === 'jsqr'), 'all photo analysis uses jsQR');
    assert.equal(state.stats.duplicates, 1);
    assert(!(await readFile(join(dir, 'state.json'), 'utf8')).includes('private-photo-reference'));
    assert.deepEqual((await readdir(dir)).filter(name => name !== 'photo-records'), ['state.json'], 'only state and photo metadata are stored; no image or crop files');
    await pauseJob();
    assert.equal((await chooseTask(job.id)).kind, 'done');
    assert.equal((await readState()).job.status, 'paused');
    const second = await newJob({ tags: ['0'], maxShops: 10, requestBudget: 100 });
    await discover(second.id, query, { client: {}, search: async () => ({ places: [place('positive'), place('negative')] }) });
    assert.equal(Object.keys((await readState()).pending).length, 0, 'completed negative and positive shops are not queued again');
  } finally { delete process.env.EXPLORER_DATA_DIR; await rm(dir, { recursive: true, force: true }); }
});

test('request budget stops API calls before another request is sent', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'explorer-budget-'));
  process.env.EXPLORER_DATA_DIR = dir;
  process.env.GOOGLE_MAPS_API_KEY = 'offline-fixture-only';
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async (url, options) => { assert.equal(options.cache, 'no-store'); calls++; return new Response(JSON.stringify({ photos: [] }), { headers: { 'Content-Type': 'application/json' } }); };
  try {
    const job = await newJob({ tags: ['0'], requestBudget: 1 });
    const client = await clientFor(job.id);
    await client.photos('ChIJfixture');
    await assert.rejects(client.photos('ChIJfixture'), /limit reached/);
    assert.equal(calls, 1);
    assert.equal((await readState()).job.status, 'budget_reached');
    assert(!(await readFile(join(dir, 'state.json'), 'utf8')).includes('offline-fixture-only'));
  } finally { globalThis.fetch = originalFetch; delete process.env.EXPLORER_DATA_DIR; delete process.env.GOOGLE_MAPS_API_KEY; await rm(dir, { recursive: true, force: true }); }
});

test('a UPI match in the first photo does not stop remaining API photo downloads', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'explorer-all-api-'));
  process.env.EXPLORER_DATA_DIR = dir;
  try {
    const job = await newJob({ tags: [], maxShops: 1, requestBudget: 30 });
    const placeId = 'ChIJAllPhotosFixture';
    await updateState(state => { state.pending[placeId] = { id: placeId, name: 'All photos fixture', category: 'Shop', url: 'https://www.google.com/maps/', tagId: 'starter', results: {} }; });
    const photos = [{ name: 'first' }, { name: 'second' }, { name: 'third' }];
    let downloaded = 0, reads = 0;
    const dependencies = { client: { photos: async () => photos, photo: async () => Buffer.from(`fixture-${++downloaded}`) },
      preview: { publish: async () => null, remove: async () => {} },
      readQr: async () => ({ ids: ++reads === 1 ? ['firstphoto@bank'] : [], durationMs: 1 }) };
    await beginShop(job.id, placeId, dependencies);
    await processPhoto(job.id, placeId, 0, dependencies);
    assert.deepEqual((await readState()).positives[placeId].upi_ids, ['firstphoto@bank']);
    await processPhoto(job.id, placeId, 1, dependencies);
    await processPhoto(job.id, placeId, 2, dependencies);
    await finishShop(job.id, placeId);
    assert.equal(downloaded, 3); assert.equal(reads, 3);
    assert.equal((await readState()).stats.photos, 3);
    assert(!('galleryJobs' in await readState()), 'no external gallery tasks are created');
  } finally { delete process.env.EXPLORER_DATA_DIR; await rm(dir, { recursive: true, force: true }); }
});
