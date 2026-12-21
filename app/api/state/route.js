import { authorized } from '../../../lib/auth.mjs';
import { apiKey, storageConfigured } from '../../../lib/config.mjs';
import { readDashboard, emptyState, databaseTraffic } from '../../../lib/store.mjs';
import { dashboardState } from '../../../lib/dashboard-state.mjs';
export const dynamic = 'force-dynamic';
export async function GET(request) {
  if (!authorized(request)) return Response.json({ error: 'Sign in to view this workspace' }, { status: 401 });
  let keyReady = false;
  try { keyReady = Boolean(await apiKey()); } catch {}
  const storageReady = storageConfigured();
  const headers = { 'Cache-Control': 'private, no-store' };
  try {
    const since = new URL(request.url).searchParams.get('since') || '';
    const result = storageReady ? await readDashboard(since) : { state: await dashboardState(emptyState()), revision: 'setup' };
    headers['X-Explorer-Version'] = result.revision;
    if (result.unchanged) return new Response(null, { status: 204, headers });
    const { gallery, galleryReady, ...publicState } = result.state;
    return Response.json({ ...publicState, ready: keyReady && storageReady && result.state.starter.available,
      keyReady, storageReady, storageTraffic: databaseTraffic() }, { headers });
  } catch { return Response.json({ error: 'Cannot read workspace storage; check your storage settings or Supabase connection' }, { status: 503, headers }); }
}
