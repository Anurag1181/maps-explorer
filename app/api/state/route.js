import { authorized } from '../../../lib/auth.mjs';
import { apiKey, storageConfigured } from '../../../lib/config.mjs';
import { readState, emptyState } from '../../../lib/store.mjs';
import { categories, queriesFor } from '../../../lib/plan.mjs';
export const dynamic = 'force-dynamic';
export async function GET(request) {
  if (!authorized(request)) return Response.json({ error: 'Sign in to view this workspace' }, { status: 401 });
  let keyReady = false;
  try { keyReady = Boolean(await apiKey()); } catch {}
  const storageReady = storageConfigured();
  try {
    const state = storageReady ? await readState() : emptyState();
    return Response.json({ ready: keyReady && storageReady, keyReady, storageReady,
      job: state.job ? { ...state.job, attempted: undefined } : null,
      categories: categories.map(({ id, name }) => ({ id, name, queriesDone: Object.keys(state.queries).filter(key => key.startsWith(`${id}:`)).length, queriesTotal: queriesFor([id]).length })),
      positives: Object.values(state.positives).sort((a, b) => b.foundAt.localeCompare(a.foundAt)),
      logs: state.logs, stats: { ...state.stats, pending: Object.keys(state.pending).length, processed: Object.values(state.seen).filter(row => row.status !== 'excluded').length,
        positives: Object.keys(state.positives).length, queriesDone: Object.keys(state.queries).length },
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch { return Response.json({ error: 'Cannot read workspace storage; check your storage settings' }, { status: 503 }); }
}
