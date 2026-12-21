import { authorized } from '../../../lib/auth.mjs';
import { readState, csv } from '../../../lib/store.mjs';
export const dynamic = 'force-dynamic';
export async function GET(request) {
  if (!authorized(request)) return Response.json({ error: 'Sign in first' }, { status: 401 });
  return new Response(csv(await readState()), { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="upi-shops.csv"', 'Cache-Control': 'no-store' } });
}
