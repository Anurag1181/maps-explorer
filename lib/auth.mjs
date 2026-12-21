import { createHmac, timingSafeEqual } from 'node:crypto';
const name = 'explorer_session';
const sign = value => createHmac('sha256', process.env.APP_PASSWORD || '').update(value).digest('hex');
const equal = (a, b) => { const x = Buffer.from(a || ''), y = Buffer.from(b || ''); return x.length === y.length && timingSafeEqual(x, y); };
export function passwordMatches(value) { return Boolean(process.env.APP_PASSWORD) && equal(value, process.env.APP_PASSWORD); }
export function sessionCookie() {
  const expires = String(Date.now() + 7 * 86400000);
  return `${name}=${expires}.${sign(expires)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=604800${process.env.VERCEL ? '; Secure' : ''}`;
}
export function authorized(request) {
  if (!process.env.APP_PASSWORD) {
    const host = request.headers.get('host') || new URL(request.url).host;
    return !process.env.VERCEL && ['localhost', '127.0.0.1', '[::1]'].includes(new URL(`http://${host}`).hostname);
  }
  const cookie = request.headers.get('cookie')?.split(';').map(item => item.trim()).find(item => item.startsWith(`${name}=`))?.slice(name.length + 1);
  const [expires, signature] = (cookie || '').split('.');
  return Number(expires) > Date.now() && equal(signature, sign(expires || ''));
}
export function sameOrigin(request) {
  const origin = request.headers.get('origin');
  if (!origin) return false;
  try {
    const parsed = new URL(origin);
    // Next's internal request URL can use localhost behind the incoming Host.
    const host = request.headers.get('host') || new URL(request.url).host;
    return ['http:', 'https:'].includes(parsed.protocol) && parsed.host === host.toLowerCase();
  } catch { return false; }
}
