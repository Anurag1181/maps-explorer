import { categories, queriesFor } from './plan.mjs';
import { readStarterList } from './starter-list.mjs';

export async function dashboardState(state) {
  let starter = { available: false, total: 0, rows: 0, invalid: 0, completed: 0, queued: 0 };
  try {
    const list = await readStarterList();
    starter = { available: true, total: list.rows.length, rows: list.totalRows, invalid: list.invalid,
      completed: list.rows.filter(shop => ['upi_found', 'no_upi'].includes(state.seen[shop.id]?.status)).length,
      queued: list.rows.filter(shop => state.pending[shop.id]).length };
  } catch {}
  return {
    updatedAt: state.updatedAt, starter,
    job: state.job ? { ...state.job, attempted: undefined } : null,
    categories: categories.map(({ id, name }) => ({ id, name,
      queriesDone: Object.keys(state.queries).filter(key => key.startsWith(`${id}:`)).length,
      queriesTotal: queriesFor([id]).length })),
    positives: Object.entries(state.positives).map(([placeId, row]) => ({ ...row, placeId })).sort((a, b) => b.foundAt.localeCompare(a.foundAt)),
    logs: state.logs.slice(-60),
    stats: { ...state.stats, pending: Object.keys(state.pending).length,
      processed: Object.values(state.seen).filter(row => row.status !== 'excluded').length,
      positives: Object.keys(state.positives).length, queriesDone: Object.keys(state.queries).length },
  };
}
