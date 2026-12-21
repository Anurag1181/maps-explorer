import { randomUUID } from 'node:crypto';
import { starterPlaceId } from './starter.mjs';
import { updateState, log } from './store.mjs';
import { validateOptions } from './plan.mjs';

function mapsUrl(value) {
  let url;
  try { url = new URL(value); } catch { throw new Error('Paste a valid Google Maps HTTPS link'); }
  const host = url.hostname;
  const short = host === 'maps.app.goo.gl' || (host === 'goo.gl' && url.pathname.startsWith('/maps/'));
  const full = ['google.com', 'www.google.com', 'maps.google.com', 'google.co.in', 'www.google.co.in'].includes(host) && (url.pathname.startsWith('/maps') || host === 'maps.google.com');
  if (url.protocol !== 'https:' || url.username || url.password || url.port || !(short || full)) throw new Error('Use a Google Maps place link or maps.app.goo.gl share link');
  return { url, short };
}
export async function resolveMapsLink(value, client, fetchImpl = fetch) {
  if (typeof value !== 'string' || value.length > 8192) throw new Error('Paste a Google Maps link under 8 KB');
  let { url, short } = mapsUrl(value.trim());
  for (let i = 0; short && i < 5; i++) {
    const response = await fetchImpl(url.href, { redirect: 'manual', signal: AbortSignal.timeout(10000), cache: 'no-store' });
    await response.body?.cancel();
    const location = response.headers.get('location');
    if (![301, 302, 303, 307, 308].includes(response.status) || !location) throw new Error('Cannot expand this share link. Paste the full Google Maps place URL.');
    ({ url, short } = mapsUrl(new URL(location, url).href));
  }
  if (short) throw new Error('Too many redirects. Paste the full Google Maps place URL.');
  // Normalize the supported regional host before extracting the stable Place ID.
  const normalized = new URL(url); normalized.hostname = 'www.google.com';
  let id = starterPlaceId(normalized.href) || url.searchParams.get('q')?.match(/^place_id:([A-Za-z0-9_-]{10,})$/u)?.[1];
  if (!id) {
    // Common share URLs contain a shop name and precise place coordinates instead of a Place ID.
    const path = decodeURIComponent(url.pathname);
    const name = path.match(/\/maps\/place\/([^/]+)/u)?.[1]?.replaceAll('+', ' ');
    const coords = path.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/u);
    if (!name || !coords) throw new Error('Cannot identify a single shop from this link. Paste a full Google Maps place link with a Place ID or shop coordinates.');
    const latitude = Number(coords[1]), longitude = Number(coords[2]);
    if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) throw new Error('Invalid shop coordinates');
    const result = await client.request('https://places.googleapis.com/v1/places:searchText', {
      method: 'POST', fields: 'places.id,places.displayName,places.location',
      body: { textQuery: name, pageSize: 5, locationBias: { circle: { center: { latitude, longitude }, radius: 100 } } },
    });
    const clean = text => text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
    const matches = (result.places || []).filter(place => place.id && place.location &&
      clean(place.displayName?.text || '') === clean(name) &&
      Math.hypot((place.location.latitude - latitude) * 111320, (place.location.longitude - longitude) * 111320 * Math.cos(latitude * Math.PI / 180)) <= 100);
    if (matches.length !== 1) throw new Error('Could not uniquely match this shop. Use a Google Maps link containing query_place_id or !19s.');
    id = matches[0].id;
  }
  if (!/^[A-Za-z0-9_-]{10,}$/u.test(id)) throw new Error('Invalid Google Place ID');
  const place = await client.request(`https://places.googleapis.com/v1/places/${encodeURIComponent(id)}`, { fields: 'id,displayName,primaryTypeDisplayName,googleMapsUri' });
  if (place.id !== id) throw new Error('Google could not confirm the linked place');
  return { id, name: place.displayName?.text || 'Linked shop', category: place.primaryTypeDisplayName?.text || 'Shop',
    url: place.googleMapsUri || normalized.href, source: 'manual', tagId: 'manual', tag: 'Google Maps link' };
}
export async function queueMapsShop(shop) {
  return updateState(state => {
    if (state.positives[shop.id]) return { status: 'already_found', name: shop.name };
    if (state.job?.status === 'pausing') throw new Error('Wait for the current scan to pause, then add the link again');
    const running = ['starting', 'running'].includes(state.job?.status);
    if (running && state.job.attempted[shop.id]) throw new Error('This shop was already attempted in the current scan. Try again once the scan finishes.');
    delete state.seen[shop.id];
    if (!state.pending[shop.id]) state.stats.discovered++;
    state.pending[shop.id] = { ...shop, results: {} };
    let job;
    if (!running) {
      job = { id: randomUUID(), status: 'starting', startedAt: new Date().toISOString(), manualOnly: true,
        options: validateOptions({ tags: [], maxShops: 3000, requestBudget: 1000 }), requests: 0, shops: 0, attempted: {}, current: null };
      state.job = job;
    }
    log(state, 'MAPS_LINK_ADDED', 'Linked shop queued for photo QR analysis. Readable UPI IDs will be added to the merchant list.', { shop: shop.name });
    return { status: 'queued', name: shop.name, jobId: state.job.id, start: Boolean(job) };
  });
}
