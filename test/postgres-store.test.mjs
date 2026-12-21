import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { initializeDatabase, closeDatabases, databaseTraffic } from '../lib/database.mjs';
import { importPostgresWorkspace } from '../lib/postgres-store.mjs';
import { readState, updateState, emptyState, readDashboard, log, writePhotoRecord, readPhotoRecords } from '../lib/store.mjs';
import { publishPreview } from '../lib/preview.mjs';

const execute = promisify(execFile);
test('PostgreSQL: atomic migration, concurrent processes, rollback, deltas, retention and namespace isolation', {
  skip: !process.env.EXPLORER_TEST_DATABASE_URL && 'Set EXPLORER_TEST_DATABASE_URL to run database integration tests', timeout: 300000,
}, async t => {
  const old = { DATABASE_URL: process.env.DATABASE_URL, EXPLORER_NAMESPACE: process.env.EXPLORER_NAMESPACE };
  process.env.DATABASE_URL = process.env.EXPLORER_TEST_DATABASE_URL;
  const namespace = `integration-${randomUUID()}`;
  process.env.EXPLORER_NAMESPACE = namespace;
  const pool = await initializeDatabase();
  try {
    const seed = emptyState();
    seed.job = { id: 'fixture', status: 'running', attempted: {}, requests: 0, shops: 0 };
    await assert.rejects(importPostgresWorkspace(seed, [], emptyState), /Pause the old scan/);
    seed.job.status = 'paused';
    seed.galleryPhotos = { historical: { preserved: true } };
    seed.positives.ChIJPositive = { shop_name: 'Fixture shop', upi_ids: ['fixture@bank'], foundAt: new Date().toISOString() };
    for (let i = 0; i < 500; i++) seed.pending[`ChIJFixture${i}`] = { id: `ChIJFixture${i}`, name: 'Fixture shop', results: {}, url: `https://maps.google.com/${'long-shop-name-'.repeat(20)}` };
    await importPostgresWorkspace(seed, [], emptyState);
    await assert.rejects(importPostgresWorkspace(seed, [], emptyState), /already contains data/);
    assert.equal((await readState()).galleryPhotos.historical.preserved, true);
    const script = "import {updateState} from './lib/store.mjs'; import {closeDatabases} from './lib/database.mjs'; try { for(let i=0;i<5;i++) await updateState(s=>{s.stats.photos++}); } finally {await closeDatabases()}";
    const workers = await Promise.allSettled(Array.from({ length: 4 }, () => execute(process.execPath, ['--input-type=module', '-e', script], { env: process.env })));
    for (const worker of workers) if (worker.status === 'rejected') throw worker.reason;
    assert.equal((await readState()).stats.photos, 20, 'separate processes cannot lose concurrent increments');
    const before = databaseTraffic();
    for (let i = 0; i < 20; i++) await updateState(state => { state.stats.photos++; log(state, 'PROGRESS', `Photo ${i}`); });
    const after = databaseTraffic();
    const bytes = after.bytesSent + after.bytesReceived - before.bytesSent - before.bytesReceived;
    const baseline = Buffer.byteLength(JSON.stringify(seed)) * 40;
    assert(bytes < baseline * 0.15, 'progress writes must not transfer the complete queue');
    t.diagnostic(`20 progress updates / 500 queued shops: ${bytes} estimated bytes (${(100 * bytes / baseline).toFixed(1)}% of full-state baseline)`);
    const dashboard = await readDashboard();
    assert.equal(dashboard.state.stats.pending, 500);
    assert.equal(dashboard.state.positives[0].placeId, 'ChIJPositive');
    assert.deepEqual(await readDashboard(dashboard.revision), { unchanged: true, revision: dashboard.revision });
    await updateState(state => state.stats.photos);
    assert.deepEqual(await readDashboard(dashboard.revision), { unchanged: true, revision: dashboard.revision }, 'no-op writes do not increment revisions');
    await assert.rejects(updateState(state => { state.stats.photos = -1; throw new Error('rollback fixture'); }), /rollback fixture/);
    await assert.rejects(updateState(async state => { state.stats.photos = -2; }), /must be synchronous/);
    assert.equal((await readState()).stats.photos, 40);
    const cold = await import(`../lib/postgres-store.mjs?cold=${Date.now()}`);
    assert.equal(Object.keys((await cold.readPostgresState(emptyState)).pending).length, 500);
    await updateState(state => { delete state.pending.ChIJFixture0; state.seen.ChIJFixture0 = { status: 'no_upi' }; });
    assert.equal((await cold.readPostgresState(emptyState)).pending.ChIJFixture0, undefined, 'delta readers receive deletions');
    for (let i = 0; i < 129; i++) await updateState(state => { state.stats.requests++; });
    assert.equal((await cold.readPostgresState(emptyState)).stats.requests, 129, 'stale readers recover beyond retained tombstones');
    await writePhotoRecord({ placeId: 'ChIJAuditFixture', index: 1, digest: 'a'.repeat(64), status: 'no_qr_detected', width: 100, height: 200, format: 'jpeg' });
    assert.equal((await readPhotoRecords('ChIJAuditFixture'))[0].width, 100);
    assert(!JSON.stringify(await readState()).includes('ChIJAuditFixture'));
    await pool.query("UPDATE explorer.photo_records SET expires_at = now() - interval '1 second' WHERE namespace = $1", [namespace]);
    assert.deepEqual(await readPhotoRecords('ChIJAuditFixture'), []);
    assert.equal(await publishPreview(Buffer.from('not-an-image')), null, 'hosted images are never sent to PostgreSQL');
    const rows = await pool.query('SELECT count(*)::int AS count FROM explorer.records WHERE namespace=$1 AND value IS NULL', [namespace]);
    assert.equal(rows.rows[0].count, 0, 'expired deletion markers are cleaned');
    process.env.EXPLORER_NAMESPACE = `${namespace}-other`;
    assert.deepEqual(await readState(), emptyState());
    process.env.EXPLORER_NAMESPACE = namespace;
    assert.equal((await readState()).stats.photos, 40);
  } finally {
    await pool.query('DELETE FROM explorer.workspaces WHERE namespace = $1', [namespace]);
    for (const [key, value] of Object.entries(old)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    await closeDatabases();
  }
});
