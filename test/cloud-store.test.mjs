import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readState, updateState, emptyState, readDashboard, redisTraffic, log, writePhotoRecord, readPhotoRecords } from '../lib/store.mjs';
import { publishPreview, previewImage } from '../lib/preview.mjs';
import { READ_RECORDS, WRITE_RECORDS, encodeDashboard } from '../lib/redis-state.mjs';
import { startRedis } from './helpers/redis-server.mjs';

const binary = process.env.EXPLORER_TEST_REDIS_SERVER || '/usr/bin/redis-server';
test('real Redis: safe migration, delta transfers, concurrent writes, cold reads, and disabled cloud images', { skip: !existsSync(binary) && 'Set EXPLORER_TEST_REDIS_SERVER to run Redis integration tests' }, async t => {
  const server = await startRedis(binary);
  const originalFetch = globalThis.fetch;
  const names = ['VERCEL', 'UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN', 'EXPLORER_NAMESPACE'];
  const originalEnv = Object.fromEntries(names.map(key => [key, process.env[key]]));
  const commands = [], modes = [];
  const base = 'bandwidth-fixture';
  let loseLease = false;
  process.env.VERCEL = '1'; process.env.UPSTASH_REDIS_REST_URL = 'https://redis.fixture';
  process.env.UPSTASH_REDIS_REST_TOKEN = 'offline-token'; process.env.EXPLORER_NAMESPACE = base;
  globalThis.fetch = async (url, options) => {
    assert.equal(url, 'https://redis.fixture', 'integration tests never access cloud services');
    const command = JSON.parse(options.body); commands.push(command);
    if (loseLease && command[0] === 'EVAL' && command[1] === WRITE_RECORDS) { loseLease = false; await server.command('DEL', `${base}:lock`); }
    const result = await server.command(...command);
    if (command[1] === READ_RECORDS) modes.push(result[0]);
    return new Response(JSON.stringify({ result }));
  };
  try {
    const legacy = emptyState();
    legacy.job = { id: 'fixture', status: 'running', attempted: {}, options: { tags: [], maxShops: 1000, requestBudget: 10000 }, requests: 0, shops: 0 };
    for (let i = 0; i < 500; i++) legacy.pending[`ChIJFixture${i}`] = { id: `ChIJFixture${i}`, name: `Fixture shop ${i}`, category: 'Kirana', tagId: 'starter', source: 'starter', results: {}, url: `https://www.google.com/maps/place/${'long-shop-name-'.repeat(20)}?query_place_id=ChIJFixture${i}` };
    await server.command('SET', `${base}:state`, JSON.stringify(legacy));
    await assert.rejects(updateState(state => { state.stats.photos++; }), /Pause the legacy scan/, 'mixed deployments must not fork an active scan');
    legacy.job.status = 'paused';
    const backup = JSON.stringify(legacy);
    await server.command('SET', `${base}:state`, backup);
    assert.equal(Object.keys((await readState()).pending).length, 500);
    await updateState(state => { state.stats.photos++; log(state, 'MIGRATED', 'Migration fixture'); });
    assert.equal(await server.command('GET', `${base}:state`), backup, 'legacy backup is preserved byte-for-byte');
    assert.equal((await readState()).stats.photos, 1);
    await Promise.all(Array.from({ length: 5 }, () => updateState(state => { state.stats.photos++; })));
    assert.equal((await readState()).stats.photos, 6, 'concurrent increments are serialized');
    assert.equal(await server.command('GET', `${base}:lock`), null);

    const before = redisTraffic();
    const sample = 30;
    for (let i = 0; i < sample; i++) await updateState(state => {
      state.job.current = { shop: 'Fixture shop 0', phase: 'analysis', photo: i + 1, total: sample };
      state.stats.photos++; log(state, 'PROGRESS', `Processed photo ${i + 1}`);
    });
    const after = redisTraffic();
    const actual = after.bytesSent + after.bytesReceived - before.bytesSent - before.bytesReceived;
    const oldEstimate = Buffer.byteLength(backup) * 2 * sample;
    assert(actual < oldEstimate * 0.15, 'warm progress updates must use <15% of legacy full-state transfers');
    t.diagnostic(`30 updates / 500 pending shops: ${actual} bytes vs ${oldEstimate} legacy snapshot bytes (${(actual / oldEstimate * 100).toFixed(1)}%). HTTP/TLS overhead excluded.`);
    assert(commands.filter(command => command[1] === WRITE_RECORDS).slice(-sample).every(command => !command[command.length - 2].includes('long-shop-name-')), 'updates do not resend untouched pending shops');

    const dashboard = await readDashboard();
    assert(!('pending' in dashboard.state), 'dashboard does not fetch the queue');
    assert.equal(dashboard.state.stats.pending, 500);
    assert.deepEqual(await readDashboard(dashboard.revision), { unchanged: true, revision: dashboard.revision });
    assert.equal(await updateState(state => state.stats.photos), 36);
    assert.deepEqual(await readDashboard(dashboard.revision), { unchanged: true, revision: dashboard.revision }, 'read-only mutations do not write another revision');
    await writePhotoRecord({ placeId: 'ChIJAuditFixture', index: 1, digest: 'a'.repeat(64), status: 'no_qr_detected', width: 100, height: 200, format: 'jpeg' });
    assert.equal((await readPhotoRecords('ChIJAuditFixture'))[0].width, 100);
    assert((await server.command('TTL', `${base}:photos:ChIJAuditFixture`)) > 0);
    assert(!JSON.stringify(await readState()).includes('ChIJAuditFixture'), 'historical photo audits stay out of operational snapshots');
    await updateState(state => { state.positives.ChIJLegacyPositive = { shop_name: 'Legacy positive', shop_outlet_section: 'Shop', google_maps_link: 'https://maps.google.com/', upi_ids: ['fixture@bank'], foundAt: new Date().toISOString() }; });
    const oldSummary = (await readDashboard()).state;
    delete oldSummary.positives[0].placeId;
    await server.command('SET', `${base}:v2:dashboard`, encodeDashboard(oldSummary));
    assert.equal((await readDashboard()).state.positives[0].placeId, 'ChIJLegacyPositive', 'old summaries acquire Place IDs for full-size photo links');
    const beforePreview = redisTraffic().requests;
    assert.equal(await publishPreview(Buffer.from('not-an-image')), null, 'disabled before image decoding');
    assert.equal(await previewImage('00000000-0000-4000-8000-000000000000'), null);
    assert.equal(redisTraffic().requests, beforePreview, 'cloud images never contact Redis');

    const cold = await import(`../lib/store.mjs?cold=${Date.now()}`);
    assert.equal(Object.keys((await cold.readState()).pending).length, 500);
    assert.equal(modes.at(-1), 'snapshot');
    await updateState(state => { delete state.pending.ChIJFixture0; state.seen.ChIJFixture0 = { status: 'no_upi' }; });
    assert.equal((await cold.readState()).pending.ChIJFixture0, undefined);
    assert.equal(modes.at(-1), 'delta', 'a second process fetches only changed records');
    for (let i = 0; i < 130; i++) await updateState(state => { state.stats.requests++; });
    assert.equal((await cold.readState()).stats.requests, 130);
    assert.equal(modes.at(-1), 'snapshot', 'processes beyond journal retention recover from a full snapshot');
    assert.equal(await server.command('LLEN', `${base}:v2:journal`), 128);

    const requests = (await readState()).stats.requests;
    loseLease = true;
    await assert.rejects(updateState(state => { state.stats.requests++; }), /lease expired/);
    assert.equal((await readState()).stats.requests, requests, 'expired lock owners cannot commit');
  } finally {
    globalThis.fetch = originalFetch;
    for (const key of names) { if (originalEnv[key] === undefined) delete process.env[key]; else process.env[key] = originalEnv[key]; }
    await server.close();
  }
});
