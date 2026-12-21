import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { GET } from '../app/api/state/route.js';
import { updateState, log } from '../lib/store.mjs';

test('dashboard returns compact state and no body for unchanged revisions', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dashboard-fixture-'));
  const names = ['DATABASE_URL', 'VERCEL', 'UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN', 'APP_PASSWORD', 'EXPLORER_DATA_DIR', 'GOOGLE_MAPS_API_KEY'];
  const original = Object.fromEntries(names.map(key => [key, process.env[key]]));
  for (const key of names) delete process.env[key];
  process.env.EXPLORER_DATA_DIR = dir; process.env.GOOGLE_MAPS_API_KEY = 'offline-only';
  const request = suffix => new Request(`http://localhost:3100/api/state${suffix}`);
  try {
    await updateState(state => {
      state.pending.fixture = { id: 'fixture', name: 'Private queue metadata', results: {} };
      for (let i = 0; i < 70; i++) log(state, 'FIXTURE', String(i));
    });
    const first = await GET(request(''));
    assert.equal(first.status, 200);
    const value = await first.json(), revision = first.headers.get('X-Explorer-Version');
    assert.equal(value.stats.pending, 1);
    assert.equal(value.logs.length, 60);
    assert(!('pending' in value));
    assert(!JSON.stringify(value).includes('Private queue metadata'));
    const unchanged = await GET(request(`?since=${revision}`));
    assert.equal(unchanged.status, 204);
    assert.equal(await unchanged.text(), '');
    await updateState(state => { state.stats.photos++; });
    const changed = await GET(request(`?since=${revision}`));
    assert.equal(changed.status, 200);
    assert.notEqual(changed.headers.get('X-Explorer-Version'), revision);
    assert.equal((await changed.json()).stats.photos, 1);
  } finally {
    for (const key of names) { if (original[key] === undefined) delete process.env[key]; else process.env[key] = original[key]; }
    await rm(dir, { recursive: true, force: true });
  }
});
