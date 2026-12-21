import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyState, log } from '../lib/store.mjs';
import { recordsFor, stateFor, changedRecords, encodeDashboard, decodeDashboard } from '../lib/state-records.mjs';

test('record round trips preserve maps, attempted IDs and log order across pruning', () => {
  const state = emptyState();
  state.job = { id: 'fixture', attempted: { first: true } };
  state.pending.first = { id: 'first', results: {} };
  for (let i = 0; i < 305; i++) log(state, 'FIXTURE', String(i));
  const records = recordsFor(state);
  const roundTrip = stateFor(new Map([...records].reverse()), emptyState);
  assert.deepEqual(roundTrip, state);
  delete roundTrip.pending.first;
  roundTrip.job.attempted.second = true;
  const patch = changedRecords(records, recordsFor(roundTrip));
  assert.deepEqual(patch, [['attempted:second', 'true'], ['pending:first', null]]);
  assert.deepEqual(decodeDashboard(encodeDashboard({ example: '✓', values: [1, 2] })), { example: '✓', values: [1, 2] });
});

test('retired worker history survives state updates without appearing in dashboard data', async () => {
  const { dashboardState } = await import('../lib/dashboard-state.mjs');
  const state = emptyState();
  state.galleryJobs = { oldTask: { status: 'queued', name: 'Retired task' } };
  state.galleryPhotos = { oldPhoto: { digest: 'historical-digest' } };
  const before = recordsFor(state), restored = stateFor(before, emptyState);
  assert.deepEqual(restored.galleryJobs, state.galleryJobs);
  assert.deepEqual(restored.galleryPhotos, state.galleryPhotos);
  restored.stats.photos++;
  assert(changedRecords(before, recordsFor(restored)).every(([key]) => !key.startsWith('gallery')));
  const dashboard = await dashboardState(restored);
  assert(!('gallery' in dashboard));
  assert(!JSON.stringify(dashboard).includes('historical-digest'));
});
