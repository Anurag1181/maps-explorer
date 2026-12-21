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
  const { makePreview } = await import('@explorer/qr');
  const image = await makePreview(buffer);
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
