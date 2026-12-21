import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolveMapsLink, queueMapsShop } from '../lib/maps-import.mjs';
import { readState, updateState } from '../lib/store.mjs';
import { chooseTask, beginShop, processPhoto, finishShop } from '../lib/engine.mjs';
import { loadStarter } from '../lib/starter.mjs';

const id = 'ChIJImportFixture';
const link = `https://www.google.com/maps/search/?api=1&query=Fixture&query_place_id=${id}`;
const client = { request: async () => ({ id, displayName: { text: 'Fixture shop' }, googleMapsUri: link }) };

test('direct and short Maps links resolve without fetching untrusted hosts', async () => {
  assert.equal((await resolveMapsLink(link, client)).id, id);
  const hosts = [];
  const shop = await resolveMapsLink('https://maps.app.goo.gl/fixture', client, async url => {
    hosts.push(new URL(url).hostname); return new Response(null, { status: 302, headers: { location: link } });
  });
  assert.equal(shop.name, 'Fixture shop');
  assert.deepEqual(hosts, ['maps.app.goo.gl']);
  for (const url of ['http://google.com/maps', 'https://google.com.evil.test/maps', 'https://user:pass@google.com/maps', 'https://127.0.0.1/maps', 'https://google.com:444/maps', 'https://example.com']) {
    await assert.rejects(resolveMapsLink(url, client));
  }
  await assert.rejects(resolveMapsLink('https://maps.app.goo.gl/fixture', client, async () => new Response(null, { status: 302, headers: { location: 'https://127.0.0.1/private' } })), /Google Maps/);
  await assert.rejects(resolveMapsLink('https://google.com/maps', client), /single shop/);
});

test('coordinate links require one exact name match within 100m', async () => {
  const url = 'https://www.google.com/maps/place/Fixture+shop/data=!1s0xabc:0xdef!3d12.912!4d77.64';
  const candidate = { id, displayName: { text: 'Fixture shop' }, location: { latitude: 12.912, longitude: 77.64 } };
  let candidates = [candidate];
  const searchClient = { request: async url => url.endsWith('places:searchText') ? { places: candidates } : client.request() };
  assert.equal((await resolveMapsLink(url, searchClient)).id, id);
  candidates = [candidate, candidate];
  await assert.rejects(resolveMapsLink(url, searchClient), /uniquely/);
  candidates = [{ ...candidate, location: { latitude: 13, longitude: 78 } }];
  await assert.rejects(resolveMapsLink(url, searchClient), /uniquely/);
});

test('manual link scan skips CSV discovery, decodes into results, and deduplicates imports', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'maps-import-'));
  for (const key of ['DATABASE_URL', 'VERCEL', 'UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN']) delete process.env[key];
  process.env.EXPLORER_DATA_DIR = dir;
  process.env.EXPLORER_STARTER_PATH = join(dir, 'nonexistent.csv');
  try {
    const shop = await resolveMapsLink(link, client);
    const queued = await queueMapsShop(shop);
    assert.equal(queued.start, true);
    await loadStarter(queued.jobId); // A link-only scan does not need the CSV.
    await updateState(state => { state.pending.ChIJStarterFixture = { id: 'ChIJStarterFixture', source: 'starter', results: {} }; });
    assert.equal((await chooseTask(queued.jobId)).id, id);
    const photoClient = { photos: async () => [{ name: 'photo' }], photo: async () => Buffer.from('fixture') };
    await beginShop(queued.jobId, id, { client: photoClient });
    await processPhoto(queued.jobId, id, 0, { client: photoClient, readQr: async () => ({ ids: ['fixture@bank'], durationMs: 1 }), preview: { publish: async () => null, remove: async () => {} } });
    await finishShop(queued.jobId, id);
    assert.deepEqual((await readState()).positives[id].upi_ids, ['fixture@bank']);
    assert.equal((await queueMapsShop(shop)).status, 'already_found');
    assert.equal((await chooseTask(queued.jobId)).kind, 'done');
    assert((await readState()).pending.ChIJStarterFixture, 'starter queue preserved for a normal scan');
  } finally {
    delete process.env.EXPLORER_DATA_DIR; delete process.env.EXPLORER_STARTER_PATH;
    await rm(dir, { recursive: true, force: true });
  }
});
