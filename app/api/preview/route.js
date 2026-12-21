import { authorized } from '../../../lib/auth.mjs';
import { previewImage } from '../../../lib/preview.mjs';

export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'private, no-store, max-age=0', 'CDN-Cache-Control': 'no-store', 'Vercel-CDN-Cache-Control': 'no-store', Pragma: 'no-cache', Expires: '0', 'X-Content-Type-Options': 'nosniff' };
export async function GET(request) {
  if (!authorized(request)) return new Response(null, { status: 401, headers });
  try {
    const image = await previewImage(new URL(request.url).searchParams.get('id') || '');
    if (!image) return new Response(null, { status: 404, headers });
    return new Response(image, { headers: { ...headers, 'Content-Type': 'image/jpeg' } });
  } catch { return new Response(null, { status: 503, headers }); }
}
