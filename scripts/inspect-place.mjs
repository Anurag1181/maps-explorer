import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import sharp from 'sharp';
import { apiKey } from '../lib/config.mjs';
import { PlacesClient } from '../lib/places-base.mjs';
import { starterPlaceId } from '../lib/starter-list.mjs';
import { readQr } from '../packages/qr/index.mjs';

const escape = value => String(value ?? '').replace(/[&<>"']/gu, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const https = value => { try { const url = new URL(value); return url.protocol === 'https:' ? url.href : ''; } catch { return ''; } };
const csvCell = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
export async function saveReport(out, report) {
  await writeFile(join(out, 'report.json'), JSON.stringify(report, null, 2));
  const columns = ['source', 'photo', 'downloaded', 'filename', 'width', 'height', 'bytes', 'qrSymbols', 'upiIds', 'status', 'tilesScanned', 'error'];
  await writeFile(join(out, 'report.csv'), [columns.join(','), ...[...report.photos.map(photo => ({ source: 'Places API', ...photo })), ...(report.additionalPhotos || []).map(photo => ({ source: 'Maps viewer', ...photo }))].map(photo => columns.map(key => csvCell(Array.isArray(photo[key]) ? photo[key].join('; ') : photo[key])).join(','))].join('\r\n'));
  await writeFile(join(out, 'index.html'), `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">${report.complete ? '' : '<meta http-equiv="refresh" content="10">'}<title>${escape(report.name)} — photo inspection</title>
<style>body{font:16px/1.5 system-ui;margin:32px auto;padding:0 20px;max-width:1300px;background:#f4f5f2;color:#172c26}h1{margin-bottom:8px}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:20px}article{background:white;padding:16px;border:1px solid #d3d8d2;border-radius:12px}img{width:100%;height:300px;object-fit:contain;background:#eee}a{color:#185f45}code{overflow-wrap:anywhere}.status{font-weight:600}small{color:#53645b}.contact{height:auto;max-height:1000px}p{margin:8px 0}</style>
<h1>${escape(report.name)} — downloaded photos</h1><p><a href="${escape(https(report.mapsUrl))}">Open shop on Google Maps</a> · ${report.photos.filter(photo => photo.downloaded).length}/${report.photos.length} downloaded · ${report.complete ? 'Inspection finished' : 'Inspection in progress; refresh for updates'}</p>
<p>${escape(report.scope)} Each successful scan checks the full photo and all nine overlapping sections with jsQR. A failure or timeout is shown explicitly. No Redis is used.</p><p><a href="report.json">JSON report</a> · <a href="report.csv">CSV report</a>${report.contactSheet ? ' · <a href="contact-sheet.jpg">Numbered contact sheet</a>' : ''}</p>
${report.contactSheet ? '<a href="contact-sheet.jpg"><img class="contact" src="contact-sheet.jpg" alt="Numbered overview of every downloaded photo"></a>' : ''}
${report.notes ? `<p><strong>Inspection note:</strong> ${escape(report.notes)}</p>` : ''}
<div class="grid">${report.photos.map(photo => `<article><h2>Photo ${photo.photo}</h2>${photo.description ? `<p>${escape(photo.description)}</p>` : ''}${photo.downloaded ? `<a href="${escape(photo.filename)}"><img src="${escape(photo.thumbnail)}" alt="Downloaded photo ${photo.photo}; click for full resolution"></a><p><a href="${escape(photo.filename)}">Open unmodified API download</a></p><small>${photo.width} × ${photo.height} pixels (API metadata: ${photo.sourceWidth ?? 'unknown'} × ${photo.sourceHeight ?? 'unknown'}) · ${(photo.bytes / 1000000).toFixed(2)} MB</small>` : '<p>Not downloaded.</p>'}<p class="status">${escape(photo.status)}</p>${photo.visualFinding ? `<p><strong>Visual check:</strong> ${escape(photo.visualFinding)}</p>` : ''}${(photo.details || []).map(detail => `<p><a href="${escape(detail.filename)}">${escape(detail.label)}</a></p>`).join('')}${photo.qrSymbols != null ? `<p>QR symbols decoded: ${photo.qrSymbols} · Overlapping sections completed: ${photo.tilesScanned}/9</p>` : ''}${photo.upiIds?.length ? `<p>UPI: <code>${photo.upiIds.map(escape).join(', ')}</code></p>` : ''}${photo.error ? `<p>${escape(photo.error)}</p>` : ''}<small>Photo: ${photo.authors.map(author => author.url ? `<a href="${escape(author.url)}">${escape(author.name)}</a>` : escape(author.name)).join(', ') || 'No author supplied'}</small></article>`).join('')}</div>${(report.additionalPhotos || []).map(photo => `<h2>${escape(photo.label)}</h2><article><a href="${escape(photo.filename)}"><img src="${escape(photo.thumbnail)}" alt="Additional full-frame Maps viewer photo"></a><p><a href="${escape(photo.filename)}">Open full-size Maps viewer download</a> · <a href="${escape(photo.detail)}">Open monitor QR detail</a></p><p>${photo.width} × ${photo.height} pixels · Photo: ${escape(photo.author)}</p><p>${escape(photo.note)}</p><p>${escape(photo.status)}</p>${photo.ids?.length ? `<p>UPI: <code>${photo.ids.map(escape).join(', ')}</code></p>` : ''}</article>`).join('')}</html>`);
}
async function contactSheet(out, report) {
  const downloaded = report.photos.filter(photo => photo.downloaded);
  if (!downloaded.length) return;
  const width = 400, height = 340, columns = 3;
  const inputs = [];
  for (const [index, photo] of downloaded.entries()) {
    const image = await sharp(await readFile(join(out, photo.thumbnail))).resize({ width, height: height - 40, fit: 'contain', background: '#ffffff' }).jpeg().toBuffer();
    inputs.push({ input: image, left: index % columns * width, top: Math.floor(index / columns) * height });
    const label = Buffer.from(`<svg width="400" height="40"><rect width="400" height="40" fill="#142e27"/><text x="16" y="27" fill="white" font-family="sans-serif" font-size="20">Photo ${photo.photo}</text></svg>`);
    inputs.push({ input: label, left: index % columns * width, top: Math.floor(index / columns) * height + height - 40 });
  }
  await sharp({ create: { width: columns * width, height: Math.ceil(downloaded.length / columns) * height, channels: 3, background: '#ffffff' } }).composite(inputs).jpeg({ quality: 90 }).toFile(join(out, 'contact-sheet.jpg'));
  report.contactSheet = true;
}
export async function inspectPlace({ id, out, client, reader = readQr, emit = console.log }) {
  if (!/^[A-Za-z0-9_-]{10,}$/u.test(id)) throw new Error('Invalid Google Place ID');
  const place = await client.request(`https://places.googleapis.com/v1/places/${id}`, { fields: 'id,displayName,googleMapsUri,photos' });
  // Use every returned photo, without an additional application-side slice.
  const photos = place.photos || [];
  await mkdir(out, { recursive: true });
  const report = { name: place.displayName?.text || id, placeId: id, mapsUrl: https(place.googleMapsUri) || `https://www.google.com/maps/search/?api=1&query=shop&query_place_id=${id}`, startedAt: new Date().toISOString(), complete: false,
    scope: `${photos.length} photos returned by Google Places API. Google limits this API to up to 10 photos; this is not a claim of complete Maps gallery coverage.`, photos: photos.map((photo, index) => ({ photo: index + 1, downloaded: false, status: 'Waiting for download', sourceWidth: photo.widthPx, sourceHeight: photo.heightPx,
      authors: (photo.authorAttributions || []).map(author => ({ name: String(author.displayName || ''), url: https(author.uri) })) })) };
  await saveReport(out, report);
  emit(JSON.stringify({ event: 'PHOTOS_AVAILABLE', count: photos.length, report: join(out, 'index.html') }));
  for (const [index, source] of photos.entries()) {
    const photo = report.photos[index];
    try {
      const bytes = await client.photo(source, id);
      const info = await sharp(bytes).metadata();
      const prefix = `photo-${String(index + 1).padStart(2, '0')}`;
      const extension = ({ jpeg: 'jpg', png: 'png', webp: 'webp', heif: 'heif', avif: 'avif' })[info.format] || 'image';
      photo.filename = `${prefix}.original.${extension}`; photo.thumbnail = `${prefix}.preview.jpg`;
      await writeFile(join(out, photo.filename), bytes);
      await sharp(bytes).rotate().resize({ width: 640, height: 480, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 88 }).toFile(join(out, photo.thumbnail));
      Object.assign(photo, { downloaded: true, width: info.width, height: info.height, bytes: bytes.length, status: 'Downloaded; waiting for jsQR' });
      emit(JSON.stringify({ event: 'DOWNLOADED', photo: photo.photo, filename: photo.filename, width: photo.width, height: photo.height, bytes: bytes.length }));
    } catch (error) { photo.status = 'Download failed'; photo.error = error.message; emit(JSON.stringify({ event: 'DOWNLOAD_FAILED', photo: photo.photo, error: photo.error })); }
    await saveReport(out, report);
  }
  await contactSheet(out, report); await saveReport(out, report);
  for (const photo of report.photos.filter(photo => photo.downloaded)) {
    emit(JSON.stringify({ event: 'SCAN_START', photo: photo.photo }));
    photo.status = 'jsQR scanning'; await saveReport(out, report);
    try {
      // Offline inspection permits longer scans than the hosted workflow's 80s limit.
      const result = await reader(await readFile(join(out, photo.filename)), 240000);
      Object.assign(photo, { status: result.ids.length ? 'UPI QR decoded' : result.qrStatus === 'possible_qr_unreadable' ? 'Possible QR, unreadable' : result.decodedSymbols ? 'QR decoded; no UPI address' : 'No QR decoded', upiIds: result.ids,
        qrSymbols: result.decodedSymbols, qrStatus: result.qrStatus, candidates: result.candidates || [], tilesScanned: result.scan?.tilesScanned, scan: result.scan, durationMs: result.durationMs, decoderWidth: result.width, decoderHeight: result.height });
      emit(JSON.stringify({ event: 'SCAN_RESULT', photo: photo.photo, status: photo.status, upiIds: photo.upiIds, qrSymbols: photo.qrSymbols, tilesScanned: photo.tilesScanned, durationMs: photo.durationMs }));
    } catch (error) { photo.status = 'Scan failed or timed out'; photo.error = error.message; emit(JSON.stringify({ event: 'SCAN_FAILED', photo: photo.photo, error: photo.error })); }
    await saveReport(out, report);
  }
  report.complete = true; report.finishedAt = new Date().toISOString();
  await saveReport(out, report);
  return report;
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const input = process.argv[2] || '';
    const id = starterPlaceId(input) || (/^[A-Za-z0-9_-]{10,}$/u.test(input) ? input : null);
    if (!id) throw new Error('Usage: node scripts/inspect-place.mjs "FULL_GOOGLE_MAPS_PLACE_LINK_OR_PLACE_ID" [OUTPUT_DIRECTORY]');
    const out = resolve(process.argv[3] || `test-results/place-inspection-${Date.now()}`);
    await inspectPlace({ id, out, client: new PlacesClient(await apiKey()) });
    console.log(JSON.stringify({ event: 'COMPLETE', report: join(out, 'index.html') }));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
