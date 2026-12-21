import { start } from 'workflow/api';
import { explore } from '../../../workflows/explore.mjs';
import { authorized, sameOrigin } from '../../../lib/auth.mjs';
import { apiKey, storageConfigured } from '../../../lib/config.mjs';
import { PlacesClient } from '../../../lib/places-base.mjs';
import { resolveMapsLink, queueMapsShop } from '../../../lib/maps-import.mjs';
import { updateState } from '../../../lib/store.mjs';
import { markFailed } from '../../../lib/engine.mjs';
export const runtime = 'nodejs';
export const maxDuration = 60;
export async function POST(request) {
  if (!authorized(request)) return Response.json({ error: 'Sign in first' }, { status: 401 });
  if (!sameOrigin(request)) return Response.json({ error: 'Invalid request origin' }, { status: 403 });
  let queued;
  try {
    if (!storageConfigured()) throw new Error('Configure Supabase DATABASE_URL first');
    const body = await request.json();
    const client = new PlacesClient(await apiKey(), { onRequest: async () => { await updateState(state => { state.stats.requests++; }); } });
    const shop = await resolveMapsLink(body.url, client);
    queued = await queueMapsShop(shop);
    if (queued.start) {
      const run = await start(explore, [queued.jobId]);
      await updateState(state => { if (state.job?.id === queued.jobId) state.job.runId = run.runId; });
    }
    return Response.json({ status: queued.status, name: queued.name });
  } catch (error) {
    if (queued?.start) await markFailed(queued.jobId, 'Could not start link scan. Resume the scan to retry.');
    return Response.json({ error: queued?.start ? 'Could not start link scan. Resume the scan to retry.' : error.message }, { status: 400 });
  }
}
