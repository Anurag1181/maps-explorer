import test from 'node:test';
import assert from 'node:assert/strict';
import { readRedisWorkspace } from '../scripts/redis-source.mjs';
import { recordsFor } from '../lib/state-records.mjs';
import { emptyState } from '../lib/store.mjs';

test('Redis exporter is read-only, includes photo audits, and refuses concurrent source changes', async () => {
  const state = emptyState(); state.job = { status: 'paused' }; state.pending.fixture = { name: 'Fixture' };
  let change = false, revisionReads = 0;
  const commands = [];
  const request = async (_, options) => {
    const args = JSON.parse(options.body); commands.push(args[0]);
    let result;
    if (args[0] === 'GET') result = change && ++revisionReads > 1 ? '3' : '2';
    else if (args[0] === 'HGETALL') result = [...recordsFor(state)].flat();
    else if (args[0] === 'SCAN') result = ['0', ['fixture:photos:shop']];
    else if (args[0] === 'HVALS') result = [JSON.stringify({ placeId: 'shop', index: 1 })];
    else throw new Error('Unexpected mutating command');
    return Response.json({ result });
  };
  const options = { url: 'https://redis.fixture', token: 'fixture', namespace: 'fixture', emptyState, request };
  const exported = await readRedisWorkspace(options);
  assert.equal(exported.state.pending.fixture.name, 'Fixture');
  assert.equal(exported.photos.length, 1);
  assert(commands.every(command => ['GET', 'HGETALL', 'SCAN', 'HVALS'].includes(command)));
  state.job.status = 'running';
  await assert.rejects(readRedisWorkspace(options), /Pause the old scan/);
  state.job.status = 'paused'; change = true;
  await assert.rejects(readRedisWorkspace(options), /Redis changed during export/);
  await assert.rejects(readRedisWorkspace({ ...options, request: async () => Response.json({ error: 'bandwidth limit' }) }), /quota exhausted/);
});
