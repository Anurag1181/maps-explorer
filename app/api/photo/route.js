import { authorized } from '../../../lib/auth.mjs';
import { apiKey } from '../../../lib/config.mjs';
import { PlacesClient } from '../../../lib/places-base.mjs';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;
const headers = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' };
export async function GET(request) {
  if (!authorized(request)) return Response.json({ error: 'Sign in first' }, { status: 401, headers });
  const params = new URL(request.url).searchParams;
  const placeId = params.get('placeId') || '', index = params.get('photo') || '';
  if (!/^[a-z\d_-]{10,256}$/iu.test(placeId) || !/^(?:[1-9]|10)$/u.test(index)) return Response.json({ error: 'Use a valid Place ID and photo number from 1 to 10' }, { status: 400, headers });
  try {
    // Read-only access: no image bytes, database operations, or browser worker.
    // Fresh photo references are required because Google can change/expire them.
    const client = new PlacesClient(await apiKey());
    const photos = await client.photos(placeId), photo = photos[Number(index) - 1];
    if (!photo) return Response.json({ error: 'This photo is not in the current API selection. Refresh the shop photos.' }, { status: 404, headers });
    const location = await client.photoUri(photo, placeId);
    return new Response(null, { status: 302, headers: { ...headers, Location: location } });
  } catch {
    return Response.json({ error: 'Google could not return this API photo. Check API access, billing and quotas.' }, { status: 502, headers });
  }
}
