import { mkdir, readFile, writeFile, appendFile, rename, open, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { dashboardState } from './dashboard-state.mjs';
import { readPostgresState, updatePostgresState, readPostgresDashboard, writePostgresPhoto, readPostgresPhotos } from './postgres-store.mjs';
export { databaseTraffic } from './database.mjs';

const localDir = () => resolve(process.env.EXPLORER_DATA_DIR || 'data');
export function emptyState() { return { version: 1, storageRevision: 0, logSequence: 0, job: null, queries: {}, pending: {}, seen: {}, positives: {}, logs: [], stats: { requests: 0, discovered: 0, excluded: 0, duplicates: 0, photos: 0 } }; }
const remote = () => Boolean(process.env.DATABASE_URL?.trim());
export function hostedStorage() { return remote(); }
export async function readDashboard(since = '') {
  if (remote()) {
    const result = await readPostgresDashboard(since);
    if (result) return result;
  }
  const state = await readState();
  const revision = String(state.storageRevision || state.updatedAt || 'empty');
  if (revision === since) return { unchanged: true, revision };
  return { state: await dashboardState(state), revision };
}
function assertLocal() { if (process.env.VERCEL) throw new Error('Configure Supabase DATABASE_URL before starting a Vercel scan; local files are not persistent there'); }
export async function readState() {
  if (remote()) return readPostgresState(emptyState);
  assertLocal();
  try { return JSON.parse(await readFile(join(localDir(), 'state.json'), 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return emptyState(); throw error; }
}
export async function updateState(fn) {
  if (remote()) return updatePostgresState(fn, emptyState);
  const token = randomUUID(); let release;
  {
    assertLocal(); await mkdir(localDir(), { recursive: true });
    const lock = join(localDir(), 'state.lock');
    for (let attempt = 0; attempt < 100; attempt++) {
      try {
        const handle = await open(lock, 'wx'); await handle.writeFile(JSON.stringify({ pid: process.pid, token }));
        release = async () => { await handle.close(); await unlink(lock); }; break;
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
        try { const owner = JSON.parse(await readFile(lock, 'utf8')); try { process.kill(owner.pid, 0); } catch (e) { if (e.code === 'ESRCH') await unlink(lock); } } catch {}
        await wait(100);
      }
    }
  }
  if (!release) throw new Error('State is busy; retry shortly');
  try {
    const state = await readState();
    const result = fn(state);
    if (result instanceof Promise) throw new Error('State mutations must be synchronous');
    state.updatedAt = new Date().toISOString();
    state.storageRevision = (state.storageRevision || 0) + 1;
    const path = join(localDir(), 'state.json'); const temp = `${path}.${token}.tmp`;
    await writeFile(temp, JSON.stringify(state), { mode: 0o600 }); await rename(temp, path);
    return result;
  } finally { await release(); }
}
// Photo audit records are kept outside operational snapshots, so cold workers
// never download historical photo metadata just to increment progress.
export async function writePhotoRecord(record) {
  if (!/^[a-z\d_-]{1,256}$/iu.test(record.placeId || '')) throw new Error('Invalid photo record place ID');
  const value = { ...record, source: 'places_api', recordedAt: new Date().toISOString() };
  if (remote()) {
    await writePostgresPhoto(value);
  } else {
    assertLocal(); const dir = join(localDir(), 'photo-records'); await mkdir(dir, { recursive: true });
    await appendFile(join(dir, `${record.placeId}.jsonl`), JSON.stringify(value) + '\n', { mode: 0o600 });
  }
}
export async function readPhotoRecords(placeId) {
  if (!/^[a-z\d_-]{1,256}$/iu.test(placeId || '')) throw new Error('Invalid photo record place ID');
  let rows;
  if (remote()) rows = await readPostgresPhotos(placeId);
  else {
    assertLocal(); let content;
    try { content = await readFile(join(localDir(), 'photo-records', `${placeId}.jsonl`), 'utf8'); }
    catch (error) { if (error.code === 'ENOENT') return []; throw error; }
    const latest = new Map();
    for (const line of content.split('\n').filter(Boolean)) { const row = JSON.parse(line); latest.set(row.digest || `failed-${row.index}`, row); }
    rows = [...latest.values()];
  }
  return rows.sort((a, b) => b.recordedAt.localeCompare(a.recordedAt)).slice(0, 100);
}
export function log(state, event, message, fields = {}) {
  state.logSequence = Math.max(state.logSequence || 0, state.logs.length) + 1;
  state.logs.push({ seq: state.logSequence, id: randomUUID(), time: new Date().toISOString(), event, message, ...fields });
  if (state.logs.length > 300) state.logs.splice(0, state.logs.length - 300);
}
export function csv(state) {
  const columns = ['shop_name', 'shop_outlet_section', 'google_maps_link', 'upi_ids'];
  const cell = value => { let text = String(value || ''); if (/^[\s]*[=+@-]/u.test(text)) text = `'${text}`; return `"${text.replaceAll('"', '""')}"`; };
  return '\uFEFF' + [columns.join(','), ...Object.values(state.positives).map(row => columns.map(column => cell(column === 'upi_ids' ? row.upi_ids.join('; ') : row[column])).join(','))].join('\r\n') + '\r\n';
}
