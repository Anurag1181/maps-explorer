import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readStarterList, loadStarter, starterPlaceId, starterProgress } from '../lib/starter.mjs';
import { newJob, chooseTask, beginShop, finishShop } from '../lib/engine.mjs';
import { readState, updateState } from '../lib/store.mjs';

for (const key of ['DATABASE_URL', 'VERCEL', 'UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN']) delete process.env[key];

test('starter rows run before discovery, complete once, and never modify their CSV', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'explorer-starter-'));
  const path = join(dir, 'starter.csv');
  process.env.EXPLORER_DATA_DIR = join(dir, 'data');
  process.env.EXPLORER_STARTER_PATH = path;
  const csv = '\uFEFFshop_name,shop_outlet_section,google_maps_link,upi_ids\r\n"First, Shop",Kirana,https://www.google.com/maps/place/First/data=!19sChIJFirstFixture,old@bank\r\nSecond,Tea shop,https://www.google.com/maps/place/Second/data=!19sChIJSecondFixture,\r\nDuplicate,Kirana,https://www.google.com/maps/place/First/data=!19sChIJFirstFixture,\r\nInvalid,Shop,https://example.com/unrelated,\r\n';
  try {
    await writeFile(path, csv);
    const list = await readStarterList();
    assert.equal(list.totalRows, 4);
    assert.equal(list.rows.length, 2);
    assert.equal(list.invalid, 1);
    assert.equal(list.duplicates, 1);
    assert.equal(list.rows[0].name, 'First, Shop');
    assert(!JSON.stringify(list.rows).includes('old@bank'), 'old QR results are not treated as fresh API-decoded matches');
    const job = await newJob({ tags: ['49'], maxShops: 10 });
    await updateState(state => { state.seen.ChIJFirstFixture = { status: 'excluded' }; });
    await loadStarter(job.id);
    await loadStarter(job.id);
    assert.equal(Object.keys((await readState()).pending).length, 2);
    assert.equal((await readState()).stats.discovered, 2, 'repeat loading is idempotent');
    const first = await chooseTask(job.id);
    assert.deepEqual(first, { kind: 'shop', id: 'ChIJFirstFixture' });
    const client = { photos: async () => [] };
    await beginShop(job.id, first.id, { client });
    await finishShop(job.id, first.id);
    assert.equal((await readState()).pending[first.id], undefined, 'processed row is consumed from the queue');
    assert.equal((await readState()).seen[first.id].status, 'no_upi');
    assert.equal(await readFile(path, 'utf8'), csv, 'source is preserved byte for byte');
    await updateState(state => { state.job.status = 'paused'; });
    const next = await newJob({ tags: [], maxShops: 10 });
    await loadStarter(next.id);
    const progress = await starterProgress(await readState());
    assert.equal(progress.completed, 1);
    assert.equal(progress.queued, 1);
    assert.equal((await chooseTask(next.id)).id, 'ChIJSecondFixture');
    await beginShop(next.id, 'ChIJSecondFixture', { client });
    await finishShop(next.id, 'ChIJSecondFixture');
    assert.equal((await chooseTask(next.id)).kind, 'done', 'no categories selected means starter-only scanning');
    assert.equal(Object.keys((await readState()).pending).length, 0);
    assert.equal(await readFile(path, 'utf8'), csv);
  } finally {
    delete process.env.EXPLORER_DATA_DIR; delete process.env.EXPLORER_STARTER_PATH;
    await rm(dir, { recursive: true, force: true });
  }
});

test('starter Place IDs are extracted only from supported Google links', () => {
  assert.equal(starterPlaceId('https://www.google.com/maps/place/x/data=!1s0xabc:0xdef!19sChIJFixture1234'), 'ChIJFixture1234');
  assert.equal(starterPlaceId('https://www.google.com/maps/search/?query_place_id=ChIJFixture1234'), 'ChIJFixture1234');
  assert.equal(starterPlaceId('https://example.com/maps/?query_place_id=ChIJFixture1234'), null);
  assert.equal(starterPlaceId('https://www.google.com/maps/place/x/data=!1s0xabc:0xdef'), null);
});
