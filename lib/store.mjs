import { mkdir, readFile, writeFile, appendFile, rename, open, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { dashboardState } from './dashboard-state.mjs';
import { READ_RECORDS, WRITE_RECORDS, READ_DASHBOARD, recordsFor, stateFor, changedRecords, encodeDashboard, decodeDashboard } from './redis-state.mjs';

const namespace = () => process.env.EXPLORER_NAMESPACE || 'maps-explorer-v1';
const localDir = () => resolve(process.env.EXPLORER_DATA_DIR || 'data');
export function emptyState() { return { version: 1, storageRevision: 0, logSequence: 0, job: null, queries: {}, pending: {}, seen: {}, positives: {}, logs: [], stats: { requests: 0, discovered: 0, excluded: 0, duplicates: 0, photos: 0 } }; }
const remote = () => Boolean(process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN);
export function hostedStorage() { return remote(); }
const cache = new Map();
const traffic = { requests: 0, bytesSent: 0, bytesReceived: 0 };
export const redisTraffic = () => ({ ...traffic, scope: 'this server process since startup; excludes HTTP/TLS overhead' });
function keys() {
  const base = namespace();
  return { lock: `${base}:lock`, records: `${base}:v2:records`, revision: `${base}:v2:revision`, journal: `${base}:v2:journal`, dashboard: `${base}:v2:dashboard`, legacy: `${base}:state` };
}
const cacheKey = () => `${process.env.UPSTASH_REDIS_REST_URL}|${namespace()}`;
function remember(revision, records) {
  const key = cacheKey();
  if ((cache.get(key)?.revision || 0) <= revision) cache.set(key, { revision, records });
  if (cache.size > 8) cache.delete(cache.keys().next().value);
}
async function redis(command) {
  const body = JSON.stringify(command);
  traffic.requests++; traffic.bytesSent += Buffer.byteLength(body);
  const response = await fetch(process.env.UPSTASH_REDIS_REST_URL, { method: 'POST', headers: { Authorization: `Bearer ${process.env.UPSTASH_REDIS_REST_TOKEN}`, 'Content-Type': 'application/json' }, body, signal: AbortSignal.timeout(10000), cache: 'no-store' });
  const raw = await response.text(); traffic.bytesReceived += Buffer.byteLength(raw);
  let data;
  try { data = JSON.parse(raw); } catch { throw new Error('Hosted storage is unavailable'); }
  if (!response.ok || data.error) {
    if (/bandwidth|quota|limit exceeded/iu.test(String(data.error))) throw new Error('Redis quota reached. Pause scanning and check your Upstash usage.');
    throw new Error('Hosted storage is unavailable');
  }
  return data.result;
}
async function readRemote() {
  const k = keys(), previous = cache.get(cacheKey());
  const [mode, revisionText, values] = await redis(['EVAL', READ_RECORDS, '4', k.records, k.revision, k.journal, k.legacy, String(previous?.revision || 0)]);
  const revision = Number(revisionText);
  if (mode === 'legacy') {
    const state = values ? JSON.parse(values) : emptyState();
    // Normalize legacy log ordering once without changing the original backup key.
    state.logs.forEach((entry, index) => { entry.seq ??= index + 1; });
    state.logSequence = Math.max(state.logSequence || 0, ...state.logs.map(entry => entry.seq));
    return { state, records: recordsFor(state), revision: 0 };
  }
  const records = mode === 'snapshot' ? new Map() : new Map(previous.records);
  for (let index = 0; index < values.length; index += 2) {
    if (values[index + 1] == null || values[index + 1] === false) records.delete(values[index]);
    else records.set(values[index], values[index + 1]);
  }
  remember(revision, records);
  return { state: stateFor(records, emptyState), records, revision };
}
export async function readDashboard(since = '') {
  if (remote()) {
    const k = keys();
    const [revision, value] = await redis(['EVAL', READ_DASHBOARD, '2', k.revision, k.dashboard, since]);
    if (revision !== '0' && revision === since && !value) return { unchanged: true, revision };
    if (value) {
      const state = decodeDashboard(value);
      // Older summaries did not include Place IDs needed by full-photo links.
      // Rebuild once for this reader; subsequent revision polls remain compact.
      if (state.positives?.some(row => !row.placeId)) {
        const snapshot = await readRemote();
        return { state: await dashboardState(snapshot.state), revision: String(snapshot.revision) };
      }
      return { state, revision };
    }
  }
  const state = await readState();
  const revision = remote() ? 'legacy' : String(state.storageRevision || state.updatedAt || 'empty');
  if (revision === since && revision !== 'legacy') return { unchanged: true, revision };
  return { state: await dashboardState(state), revision };
}
function assertLocal() { if (process.env.VERCEL) throw new Error('Configure Upstash Redis before starting a Vercel scan; local files are not persistent there'); }
export async function readState() {
  if (remote()) return (await readRemote()).state;
  assertLocal();
  try { return JSON.parse(await readFile(join(localDir(), 'state.json'), 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return emptyState(); throw error; }
}
export async function updateState(fn) {
  const token = randomUUID(); let release;
  if (remote()) {
    for (let attempt = 0; attempt < 100; attempt++) {
      if (await redis(['SET', `${namespace()}:lock`, token, 'NX', 'PX', '30000'])) {
        release = () => redis(['EVAL', "if redis.call('get',KEYS[1]) == ARGV[1] then return redis.call('del',KEYS[1]) else return 0 end", '1', `${namespace()}:lock`, token]); break;
      }
      await wait(100);
    }
  } else {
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
    const snapshot = remote() ? await readRemote() : null;
    const state = snapshot ? snapshot.state : await readState();
    if (snapshot?.revision === 0 && ['starting', 'running', 'pausing'].includes(state.job?.status)) {
      throw new Error('Pause the legacy scan in its previous deployment and wait until it is paused before migrating storage.');
    }
    const result = fn(state);
    if (result instanceof Promise) throw new Error('State mutations must be synchronous');
    if (snapshot?.revision && changedRecords(snapshot.records, recordsFor(state)).length === 0) return result;
    state.updatedAt = new Date().toISOString();
    state.storageRevision = (state.storageRevision || 0) + 1;
    if (remote()) {
      const records = recordsFor(state), k = keys();
      const patch = changedRecords(snapshot.revision ? snapshot.records : new Map(), records);
      const written = await redis(['EVAL', WRITE_RECORDS, '5', k.lock, k.records, k.revision, k.journal, k.dashboard,
        token, String(snapshot.revision), JSON.stringify(patch), encodeDashboard(await dashboardState(state))]);
      if (!written) throw new Error('Storage lease expired before saving; retry safely');
      remember(written, records);
    }
    else { const path = join(localDir(), 'state.json'); const temp = `${path}.${token}.tmp`; await writeFile(temp, JSON.stringify(state), { mode: 0o600 }); await rename(temp, path); }
    return result;
  } finally { await release(); }
}
// Photo audit records are kept outside operational snapshots, so cold workers
// never download historical photo metadata just to increment progress.
export async function writePhotoRecord(record) {
  if (!/^[a-z\d_-]{1,256}$/iu.test(record.placeId || '')) throw new Error('Invalid photo record place ID');
  const value = { ...record, source: 'places_api', recordedAt: new Date().toISOString() };
  const field = record.digest || `failed-${record.index}`;
  if (remote()) {
    await redis(['EVAL', "redis.call('HSET',KEYS[1],ARGV[1],ARGV[2]); redis.call('EXPIRE',KEYS[1],7776000); return 1", '1', `${namespace()}:photos:${record.placeId}`, field, JSON.stringify(value)]);
  } else {
    assertLocal(); const dir = join(localDir(), 'photo-records'); await mkdir(dir, { recursive: true });
    await appendFile(join(dir, `${record.placeId}.jsonl`), JSON.stringify(value) + '\n', { mode: 0o600 });
  }
}
export async function readPhotoRecords(placeId) {
  if (!/^[a-z\d_-]{1,256}$/iu.test(placeId || '')) throw new Error('Invalid photo record place ID');
  let rows;
  if (remote()) rows = (await redis(['HVALS', `${namespace()}:photos:${placeId}`])).map(value => JSON.parse(value));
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
