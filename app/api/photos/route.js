import { authorized } from '../../../lib/auth.mjs';
import { readPhotoRecords } from '../../../lib/store.mjs';
export const dynamic = 'force-dynamic';
export async function GET(request) {
  if (!authorized(request)) return Response.json({ error: 'Sign in first' }, { status: 401 });
  const placeId = new URL(request.url).searchParams.get('placeId') || '';
  if (!/^[a-z\d_-]{10,256}$/iu.test(placeId)) return Response.json({ error: 'Invalid place ID' }, { status: 400 });
  try { return Response.json({ photos: await readPhotoRecords(placeId) }, { headers: { 'Cache-Control': 'private, no-store' } }); }
  catch { return Response.json({ error: 'Cannot read photo records' }, { status: 503 }); }
}
