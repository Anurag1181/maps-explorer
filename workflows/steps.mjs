import { chooseTask, discover, beginShop, processPhoto, finishShop, markFailed } from '../lib/engine.mjs';
import { updateState } from '../lib/store.mjs';
import { loadStarter } from '../lib/starter.mjs';

async function guarded(id, action) {
  try { return { value: await action() }; }
  catch (error) {
    await markFailed(id, error.status ? `Google Places API HTTP ${error.status}. Check API access, billing and quotas.` : error.message);
    return { halt: true };
  }
}
export async function nextTask(id) { 'use step'; return guarded(id, async () => { await loadStarter(id); return chooseTask(id); }); }
export async function discoverTask(id, query) { 'use step'; return guarded(id, () => discover(id, query)); }
export async function shopTask(id, placeId) { 'use step'; return guarded(id, () => beginShop(id, placeId)); }
export async function photoTask(id, placeId, index) { 'use step'; return guarded(id, () => processPhoto(id, placeId, index)); }
export async function finishTask(id, placeId) { 'use step'; return guarded(id, () => finishShop(id, placeId)); }
export async function stopTask(id) {
  'use step';
  await updateState(state => { if (state.job?.id === id && state.job.status === 'pausing') state.job.status = 'paused'; });
}
