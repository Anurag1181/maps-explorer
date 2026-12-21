import { createHash, randomUUID } from 'node:crypto';
import { readState, updateState, log, hostedStorage, writePhotoRecord } from './store.mjs';
import { queriesFor, eligiblePlace, validateOptions } from './plan.mjs';
import { clientFor, searchPage } from './client.mjs';
import { publishPreview, deletePreview, previewFailure } from './preview.mjs';

export function active(state, id) { return state.job?.id === id && ['running', 'starting'].includes(state.job.status); }
export async function newJob(options) {
  return updateState(state => {
    if (['running', 'starting', 'pausing'].includes(state.job?.status)) throw new Error('A scan is already active');
    const job = { id: randomUUID(), status: 'starting', startedAt: new Date().toISOString(), options: validateOptions(options), requests: 0, shops: 0, attempted: {}, current: null };
    state.job = job;
    log(state, 'RUN_START', 'Starting API discovery and in-memory QR analysis.', { tags: job.options.tags.length });
    return job;
  });
}
export async function pauseJob() {
  return updateState(state => {
    if (state.job && ['running', 'starting'].includes(state.job.status)) {
      state.job.status = 'pausing'; log(state, 'PAUSE', 'Pause requested; the current request/reader will finish first.');
    }
  });
}
export async function markFailed(id, message) {
  return updateState(state => {
    if (state.job?.id !== id) return;
    if (['budget_reached', 'paused', 'pausing'].includes(state.job.status)) { state.job.status = state.job.status === 'pausing' ? 'paused' : state.job.status; return; }
    state.job.status = 'error'; state.job.error = message;
    log(state, 'RUN_ERROR', message);
  });
}
export async function chooseTask(id) {
  return updateState(state => {
    if (state.job?.id !== id) return { kind: 'done' };
    const job = state.job;
    if (!active(state, id)) { if (job.status === 'pausing') job.status = 'paused'; return { kind: 'done' }; }
    job.status = 'running';
    if (job.shops >= job.options.maxShops) { job.status = 'shop_limit_reached'; job.current = null; log(state, 'RUN_DONE', 'Shop limit reached. Start another run to continue saved discovery.'); return { kind: 'done' }; }
    const pending = Object.values(state.pending).find(shop => shop.source === 'manual' && !job.attempted[shop.id]) ||
      (!job.manualOnly && Object.values(state.pending).find(shop => shop.source === 'starter' && !job.attempted[shop.id]) ||
      Object.values(state.pending).find(shop => job.options.tags.includes(shop.tagId) && !job.attempted[shop.id]));
    if (pending) return { kind: 'shop', id: pending.id };
    const query = queriesFor(job.manualOnly ? [] : job.options.tags).find(item => !state.queries[item.id]);
    if (query) return { kind: 'search', query };
    job.status = Object.values(state.pending).some(shop => shop.source === 'manual' || (!job.manualOnly && (shop.source === 'starter' || job.options.tags.includes(shop.tagId)))) ? 'completed_with_errors' : 'completed';
    job.current = null;
    log(state, 'RUN_DONE', 'All selected category queries have been attempted. Search coverage is API-limited.');
    return { kind: 'done' };
  });
}
export async function discover(id, query, dependencies = {}) {
  const client = dependencies.client || await clientFor(id);
  const search = dependencies.search || searchPage;
  let token; const tokens = new Set();
  for (let page = 0; page < 3; page++) {
    if (!active(await readState(), id)) return;
    await updateState(state => { if (active(state, id)) { state.job.current = { phase: 'discovery', tag: query.tag, query: query.text }; log(state, 'SEARCH', query.text, { page: page + 1 }); } });
    const result = await search(client, query, token);
    await updateState(state => {
      if (state.job?.id !== id) return;
      for (const place of result.places || []) {
        if (!place.id) continue;
        if (state.seen[place.id] || state.pending[place.id]) { state.stats.duplicates++; continue; }
        if (!eligiblePlace(place)) { state.seen[place.id] = { status: 'excluded' }; state.stats.excluded++; continue; }
        state.pending[place.id] = { id: place.id, name: place.displayName?.text || query.tag,
          category: place.primaryTypeDisplayName?.text || query.tag,
          url: place.googleMapsUri || `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place.displayName?.text || query.tag)}&query_place_id=${encodeURIComponent(place.id)}`,
          tagId: query.tagId, tag: query.tag, results: {} };
        state.stats.discovered++;
      }
      log(state, 'SEARCH_RESULTS', 'Search page collected; duplicates and out-of-area listings skipped.', { count: result.places?.length || 0, page: page + 1, tag: query.tag });
    });
    token = result.nextPageToken;
    if (!token) break;
    if (tokens.has(token)) throw new Error('Search pagination repeated a token; stopped to prevent repeated requests');
    tokens.add(token);
  }
  await updateState(state => { if (state.job?.id === id) state.queries[query.id] = { done: true, apiCapped: Boolean(token) }; });
}
export async function beginShop(id, placeId, dependencies = {}) {
  const state = await readState();
  if (!active(state, id)) return null;
  const shop = state.pending[placeId];
  if (!shop) return null;
  await updateState(state => { if (active(state, id)) { state.job.attempted[placeId] = true; state.job.current = { phase: 'photos', shop: shop.name, tag: shop.tag }; log(state, 'SHOP_START', 'Fetching API photo availability.', { shop: shop.name }); } });
  const client = dependencies.client || await clientFor(id);
  const photos = await client.photos(placeId);
  await updateState(state => { if (state.job?.id === id && state.pending[placeId]) { state.pending[placeId].photoCount = photos.length; log(state, 'PHOTOS_READY', 'API photos available; maximum 10.', { shop: shop.name, total: photos.length }); } });
  // Photo resource names never enter durable workflow output or application storage.
  return photos.length;
}
export async function processPhoto(id, placeId, index, dependencies = {}) {
  let state = await readState();
  if (!active(state, id)) return false;
  const shop = state.pending[placeId];
  if (!shop || shop.results[index]?.done) return true;
  const client = dependencies.client || await clientFor(id);
  const readQr = dependencies.readQr || (await import('@explorer/qr')).readQr;
  const fields = { shop: shop.name, photo: index + 1, total: shop.photoCount };
  let buffer, preview, provenance;
  const previewService = dependencies.preview || { publish: publishPreview, remove: deletePreview };
  const previewEnabled = Boolean(dependencies.preview) || !(hostedStorage() || process.env.VERCEL);
  try {
    await updateState(state => { if (active(state, id)) { state.job.current = { phase: 'analysis', stage: 'downloading', previewStatus: previewEnabled ? 'waiting' : 'disabled', ...fields, tag: shop.tag }; log(state, 'PHOTO_DOWNLOAD', 'Downloading photo into memory.', fields); } });
    const photos = await client.photos(placeId); // Fresh, non-cached photo references per step.
    if (!photos[index]) throw new Error('Photo selection changed; this shop remains retryable');
    buffer = await client.photo(photos[index], placeId);
    let dimensions = {};
    try { const { default: sharp } = await import('sharp'); const meta = await sharp(buffer, { limitInputPixels: 60000000 }).metadata(); dimensions = { width: meta.width, height: meta.height, format: meta.format }; } catch {}
    provenance = { source: 'places_api', ...dimensions, apiWidth: photos[index].widthPx, apiHeight: photos[index].heightPx, bytes: buffer.length, digest: createHash('sha256').update(buffer).digest('hex'), resolution: 'largest_api_version_up_to_4800' };
    await updateState(state => { if (state.pending[placeId] && active(state, id)) {
      state.pending[placeId].results[index] ??= {};
      state.pending[placeId].results[index].provenance = provenance;
    } });
    if (previewEnabled) try {
      await updateState(state => { if (active(state, id)) state.job.current.stage = 'preparing_preview'; });
      const published = await previewService.publish(buffer, photos[index]);
      preview = published ? { ...published, mapsUrl: shop.url } : null;
      await updateState(state => { if (active(state, id) && state.job.current?.photo === index + 1) {
        state.job.current.preview = preview; state.job.current.previewStatus = preview ? 'ready' : 'disabled';
      } });
    } catch (error) {
      const reason = previewFailure(error);
      await updateState(state => { if (state.job?.id === id) { state.job.current.previewStatus = 'unavailable'; state.job.current.previewError = reason; log(state, 'PREVIEW_UNAVAILABLE', reason, fields); } });
    }
    const engine = 'jsqr';
    state = await readState();
    if (!active(state, id)) return false;
    const result = state.pending[placeId]?.results[index] || {};
    if (!result.jsqr?.done || result.jsqr.skipped) {
      await updateState(state => { if (state.job?.id === id) { state.job.current.engine = engine; state.job.current.stage = 'analysing'; log(state, 'READER_START', 'Analysing photo.', { ...fields, engine }); } });
      try {
        const decoded = await readQr(buffer);
        await writePhotoRecord({ ...provenance, placeId, index: index + 1, status: decoded.qrStatus || (decoded.ids.length ? 'upi_decoded' : 'no_qr_detected'), ids: decoded.ids, qrSymbols: decoded.decodedSymbols || 0, candidateCount: decoded.candidates?.length || 0, decoderWidth: decoded.width, decoderHeight: decoded.height, scanComplete: decoded.scan?.complete ?? true });
        await updateState(state => {
          const current = state.pending[placeId];
          if (!current || state.job?.id !== id) return;
          current.results[index] ??= {};
          current.results[index][engine] = { done: true, ids: decoded.ids, qrStatus: decoded.qrStatus || (decoded.ids.length ? 'upi_decoded' : 'no_qr_detected'), ...(decoded.scan ? { scan: decoded.scan } : {}) };
          if (decoded.ids.length) {
            const positive = state.positives[placeId] ??= { shop_name: shop.name, shop_outlet_section: shop.category, google_maps_link: shop.url, upi_ids: [], foundAt: new Date().toISOString() };
            positive.upi_ids = [...new Set([...positive.upi_ids, ...decoded.ids])];
          }
          const coverage = decoded.scan ? ` Full photo and ${decoded.scan.tilesScanned}/${decoded.scan.tilesPlanned} overlapping sections checked.` : '';
          log(state, 'READER_RESULT', (decoded.ids.length ? 'UPI decoded.' : decoded.qrStatus === 'possible_qr_unreadable' ? 'Possible QR pattern found, but jsQR could not decode it.' : decoded.qrStatus === 'non_upi_qr_decoded' ? 'QR decoded without a UPI address.' : 'No QR decoded; this does not establish QR absence.') + coverage, { ...fields, engine, ids: decoded.ids, durationMs: decoded.durationMs, ...(decoded.scan ? { scan: decoded.scan } : {}) });
        });
      } catch {
        await writePhotoRecord({ ...provenance, placeId, index: index + 1, status: 'scan_failed', ids: [] }).catch(() => {});
        await updateState(state => { const current = state.pending[placeId]; if (current) { current.results[index] ??= {}; current.results[index][engine] = { done: false }; log(state, 'READER_ERROR', 'Reader or photo-record save failed; this shop remains retryable.', { ...fields, engine }); } });
      }
    }
    await updateState(state => {
      const current = state.pending[placeId]; if (!current) return;
      const result = current.results[index] || {};
      if (result.jsqr?.done && !result.jsqr.skipped) { result.done = true; state.stats.photos++; }
    });
    return active(await readState(), id);
  } catch (error) {
    if (error.status && [401, 403, 429].includes(error.status) || ['BUDGET', 'PAUSED'].includes(error.code)) throw error;
    await writePhotoRecord({ ...provenance, placeId, index: index + 1, status: buffer ? 'scan_failed' : 'download_failed', ids: [] }).catch(() => {});
    await updateState(state => { const current = state.pending[placeId]; if (current) { current.results[index] = { ...(current.results[index] || {}), done: false }; log(state, 'PHOTO_ERROR', error.message, fields); } });
    return true;
  } finally {
    buffer = undefined;
    try { await previewService.remove(preview?.id); } catch { /* Expiry removes a preview if hosted deletion is unavailable. */ }
    await updateState(state => {
      if (state.job?.id === id && state.job.current?.photo === index + 1 && state.job.current?.shop === shop.name) {
        delete state.job.current.preview;
        state.job.current.phase = 'photo_done';
        state.job.current.stage = 'finished';
        state.job.current.previewStatus = 'removed';
        delete state.job.current.engine;
      }
      log(state, 'PHOTO_DISCARDED', 'Analysis finished; temporary preview removed and image buffers released.', fields);
    });
  }
}
export async function finishShop(id, placeId) {
  await updateState(state => {
    if (state.job?.id !== id) return;
    const shop = state.pending[placeId]; if (!shop) return;
    const complete = Number.isInteger(shop.photoCount) && Array.from({ length: shop.photoCount }, (_, index) => shop.results[index]?.done).every(Boolean);
    if (complete) {
      state.seen[placeId] = { status: state.positives[placeId] ? 'upi_found' : 'no_upi', processedAt: new Date().toISOString(), coverage: 'places_api_up_to_10' };
      delete state.pending[placeId]; // Working metadata is removed; compact photo audit records are retained.
    }
    state.job.shops++;
    log(state, 'SHOP_DONE', complete ? 'All API photo slots processed.' : 'Some photo reads failed; retry on the next run.', { shop: shop.name, total: shop.photoCount, found: Boolean(state.positives[placeId]) });
  });
}
