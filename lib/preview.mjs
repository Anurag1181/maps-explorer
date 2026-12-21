import { randomUUID } from 'node:crypto';
import { hostedStorage, temporaryPreview, readState } from './store.mjs';

export const PREVIEW_SECONDS = 300;
const symbol = Symbol.for('maps-explorer.temporary-previews');
const memory = () => globalThis[symbol] ??= new Map();
export function photoAuthors(photo) {
  return (Array.isArray(photo.authorAttributions) ? photo.authorAttributions : []).map(author => {
    let url = '';
    try { const parsed = new URL(author.uri, 'https://www.google.com'); if (parsed.protocol === 'https:') url = parsed.href; } catch {}
    return { name: String(author.displayName || '').slice(0, 300), url };
  }).filter(author => author.name);
}
export async function publishPreview(buffer, photo = {}) {
  const authors = photoAuthors(photo);
  // Keep the app thumbnail builder independent of an externally cached QR package.
  const { default: sharp } = await import('sharp');
  const image = await sharp(buffer, { limitInputPixels: 60000000 }).rotate()
    .resize({ width: 900, height: 650, fit: 'inside', withoutEnlargement: true })
    .flatten({ background: '#ffffff' }).jpeg({ quality: 75 }).toBuffer();
  const id = randomUUID(), expiresAt = Date.now() + PREVIEW_SECONDS * 1000;
  const data = { image: image.toString('base64'), expiresAt };
  if (hostedStorage()) await temporaryPreview('set', id, data, PREVIEW_SECONDS);
  else {
    const timer = setTimeout(() => memory().delete(id), PREVIEW_SECONDS * 1000);
    timer.unref();
    memory().set(id, { ...data, timer });
  }
  return { id, expiresAt, authors };
}
export function previewFailure(error) {
  const message = String(error?.message || '');
  if (/makePreview is not a function/u.test(message)) return 'Restart the server to load the updated thumbnail builder.';
  if (/Hosted storage|fetch failed|Storage lease/iu.test(message)) return 'Temporary preview storage is unavailable. Check the Redis connection.';
  if (/unsupported image|Input buffer|pixel limit|corrupt/iu.test(message)) return 'This image could not be converted into a preview.';
  if (error?.code === 'ERR_MODULE_NOT_FOUND') return 'Thumbnail dependency missing. Run npm ci and restart the server.';
  return 'Unable to prepare the temporary thumbnail. QR analysis can still continue.';
}
export async function deletePreview(id) {
  if (!id) return;
  if (hostedStorage()) await temporaryPreview('delete', id);
  else { const data = memory().get(id); if (data) clearTimeout(data.timer); memory().delete(id); }
}
export async function previewImage(id) {
  if (!/^[a-f0-9-]{36}$/u.test(id)) return null;
  const state = await readState();
  const current = state.job?.current?.preview;
  if (!['running', 'starting', 'pausing'].includes(state.job?.status) || current?.id !== id || current.expiresAt <= Date.now()) return null;
  const data = hostedStorage() ? await temporaryPreview('get', id) : memory().get(id);
  if (!data || data.expiresAt <= Date.now()) { await deletePreview(id); return null; }
  return Buffer.from(data.image, 'base64');
}
