import { authorized, sameOrigin, passwordMatches, sessionCookie } from '../../../lib/auth.mjs';
export const dynamic = 'force-dynamic';
export async function GET(request) { return Response.json({ authorized: authorized(request), configured: Boolean(process.env.APP_PASSWORD) || authorized(request) }, { headers: { 'Cache-Control': 'no-store' } }); }
export async function POST(request) {
  if (!sameOrigin(request)) return Response.json({ error: 'Invalid request origin' }, { status: 403 });
  let body;
  try { body = await request.json(); } catch { return Response.json({ error: 'Invalid request' }, { status: 400 }); }
  if (typeof body.password !== 'string' || !passwordMatches(body.password)) return Response.json({ error: 'Incorrect password' }, { status: 401 });
  return Response.json({ ok: true }, { headers: { 'Set-Cookie': sessionCookie(), 'Cache-Control': 'no-store' } });
}
