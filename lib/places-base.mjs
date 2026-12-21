export class PlacesApiError extends Error {
  constructor(status) { super(`Google Places API HTTP ${status}`); this.status = status; }
}

export class PlacesClient {
  constructor(key, { fetchImpl = fetch, signal, onRequest = () => {} } = {}) {
    this.key = key; this.fetch = fetchImpl; this.signal = signal; this.onRequest = onRequest;
  }
  async request(url, { method = 'GET', body, fields, image = false } = {}) {
    const controller = new AbortController();
    const abort = () => controller.abort();
    if (this.signal?.aborted) abort();
    this.signal?.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(abort, 20000);
    try {
      await this.onRequest(image ? 'photo_download' : 'places_api');
      const response = await this.fetch(url, {
        method, redirect: 'error', signal: controller.signal, cache: 'no-store',
        headers: image ? {} : { 'X-Goog-Api-Key': this.key, ...(fields ? { 'X-Goog-FieldMask': fields } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      if (!response.ok) { await response.body?.cancel(); throw new PlacesApiError(response.status); }
      if (!image) return await response.json();
      if (!response.headers.get('content-type')?.startsWith('image/')) throw new Error('Photo response is not an image');
      if (Number(response.headers.get('content-length')) > 35000000) { await response.body.cancel(); throw new Error('Image exceeds 35 MB'); }
      const chunks = []; let size = 0;
      for await (const chunk of response.body) {
        size += chunk.length;
        if (size > 35000000) { controller.abort(); throw new Error('Image exceeds 35 MB'); }
        chunks.push(chunk);
      }
      return Buffer.concat(chunks);
    } catch (error) {
      if (error instanceof PlacesApiError || ['PAUSED', 'BUDGET'].includes(error.code)) throw error;
      // Do not print fetch errors containing request URLs or credentials.
      throw new Error(this.signal?.aborted ? 'Scan interrupted' : controller.signal.aborted ? 'Request timed out after 20 seconds' : 'Google request failed or returned invalid data');
    } finally { clearTimeout(timer); this.signal?.removeEventListener('abort', abort); }
  }
  async photos(id) {
    if (!/^[A-Za-z0-9_-]+$/u.test(id)) throw new Error('Invalid place ID');
    const place = await this.request(`https://places.googleapis.com/v1/places/${id}`, { fields: 'id,photos' });
    return (place.photos || []).slice(0, 10);
  }
  async photoUri(photo, placeId) {
    if (!photo.name?.startsWith(`places/${placeId}/photos/`) || !/^places\/[A-Za-z0-9_-]+\/photos\/[A-Za-z0-9_-]+$/u.test(photo.name)) throw new Error('Invalid photo resource');
    const media = await this.request(`https://places.googleapis.com/v1/${photo.name}/media?maxWidthPx=4800&maxHeightPx=4800&skipHttpRedirect=true`);
    const uri = new URL(media.photoUri);
    if (uri.protocol !== 'https:' || uri.username || uri.password || uri.port || !/(^|\.)(googleusercontent\.com|ggpht\.com)$/u.test(uri.hostname)) throw new Error('Unexpected photo download host');
    return uri.href;
  }
  async photo(photo, placeId) {
    // Download without API credentials; callers receive the unchanged image response.
    return this.request(await this.photoUri(photo, placeId), { image: true });
  }
}
