import { readState, updateState, log } from './store.mjs';
import { readStarterList } from './starter-list.mjs';
export { readStarterList, starterPlaceId } from './starter-list.mjs';
const completed = value => ['upi_found', 'no_upi'].includes(value?.status);

export async function loadStarter(id) {
  const current = await readState();
  if (current.job?.id !== id || current.job.starterLoaded || current.job.manualOnly || !['starting', 'running'].includes(current.job.status)) return;
  const starter = await readStarterList();
  await updateState(state => {
    if (state.job?.id !== id || state.job.starterLoaded || !['starting', 'running'].includes(state.job.status)) return;
    let added = 0;
    for (const shop of starter.rows) {
      if (completed(state.seen[shop.id])) continue;
      if (state.seen[shop.id]?.status === 'excluded') delete state.seen[shop.id];
      if (state.pending[shop.id]) { state.pending[shop.id].source = 'starter'; continue; }
      state.pending[shop.id] = { ...shop, results: {} };
      state.stats.discovered++; added++;
    }
    state.job.starterLoaded = true;
    log(state, 'STARTER_LOADED', `${added} starter shops queued first; ${starter.invalid} invalid links. Source CSV preserved; completed IDs skipped.`, {
      total: starter.rows.length, added, invalid: starter.invalid, duplicates: starter.duplicates,
    });
  });
}
export async function starterProgress(state) {
  try {
    const list = await readStarterList();
    return { available: true, total: list.rows.length, rows: list.totalRows, invalid: list.invalid,
      completed: list.rows.filter(shop => completed(state.seen[shop.id])).length,
      queued: list.rows.filter(shop => state.pending[shop.id]).length };
  } catch { return { available: false, total: 0, rows: 0, invalid: 0, completed: 0, queued: 0 }; }
}
