import test from 'node:test';
import assert from 'node:assert/strict';
import { GET } from '../app/api/photo/route.js';
import { sessionCookie } from '../lib/auth.mjs';

test('full photo access requests maximum API dimensions, validates hosts, and redirects without proxying bytes or Redis', async () => {
  const names = ['GOOGLE_MAPS_API_KEY', 'APP_PASSWORD', 'VERCEL', 'UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN'];
  const original = Object.fromEntries(names.map(key => [key, process.env[key]])), originalFetch = globalThis.fetch;
  process.env.GOOGLE_MAPS_API_KEY = 'offline-photo-key'; process.env.APP_PASSWORD = 'offline-password'; process.env.VERCEL = '1';
  process.env.UPSTASH_REDIS_REST_URL = 'https://must-not-access-redis.fixture'; process.env.UPSTASH_REDIS_REST_TOKEN = 'offline-token';
  const id = 'ChIJPhotoFixture', requests = [];
  let uri = 'https://lh3.googleusercontent.com/p/fixture=w4800-h4800-k-no', photoAvailable = true;
  globalThis.fetch = async (input, options) => {
    const url = new URL(input); requests.push(url);
    assert.equal(url.hostname, 'places.googleapis.com', 'photo requests never proxy image bytes or access Redis');
    assert.equal(options.headers['X-Goog-Api-Key'], 'offline-photo-key');
    if (url.pathname.endsWith('/media')) {
      assert.equal(url.searchParams.get('maxWidthPx'), '4800');
      assert.equal(url.searchParams.get('maxHeightPx'), '4800');
      return Response.json({ photoUri: uri });
    }
    return Response.json({ id, photos: photoAvailable ? [{ name: `places/${id}/photos/fixture` }] : [] });
  };
  const request = (query = `placeId=${id}&photo=1`, authenticated = true) => new Request(`https://fixture.example/api/photo?${query}`, { headers: authenticated ? { Cookie: sessionCookie().split(';')[0] } : {} });
  try {
    assert.equal((await GET(request(undefined, false))).status, 401);
    assert.equal((await GET(request(`placeId=${id}&photo=11`))).status, 400);
    assert.equal(requests.length, 0);
    const response = await GET(request());
    assert.equal(response.status, 302);
    assert.equal(response.headers.get('Location'), uri);
    assert.match(response.headers.get('Cache-Control'), /no-store/);
    assert.equal(await response.text(), '');
    assert.equal(requests.length, 2);
    assert(!response.headers.get('Location').includes('offline-photo-key'));
    uri = 'https://evil.fixture/image.jpg';
    assert.equal((await GET(request())).status, 502);
    photoAvailable = false;
    assert.equal((await GET(request())).status, 404);
  } finally {
    globalThis.fetch = originalFetch;
    for (const key of names) { if (original[key] === undefined) delete process.env[key]; else process.env[key] = original[key]; }
  }
});
