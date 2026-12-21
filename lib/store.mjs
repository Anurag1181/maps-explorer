import { mkdir, readFile, writeFile, rename, open, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';

const namespace = () => process.env.EXPLORER_NAMESPACE || 'maps-explorer-v1';
const localDir = () => resolve(process.env.EXPLORER_DATA_DIR || 'data');
export function emptyState() { return { version: 1, job: null, queries: {}, pending: {}, seen: {}, positives: {}, logs: [], stats: { requests: 0, discovered: 0, excluded: 0, duplicates: 0, photos: 0 } }; }
const remote = () => Boolean(process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN);
export function hostedStorage() { return remote(); }
export async function temporaryPreview(action, id, value, seconds = 300) {
  if (!/^[a-f0-9-]{36}$/u.test(id)) throw new Error('Invalid preview ID');
  const key = `${namespace()}:preview:${id}`;
  if (action === 'set') return redis(['SET', key, JSON.stringify(value), 'EX', String(seconds)]);
  if (action === 'get') { const data = await redis(['GET', key]); return data ? JSON.parse(data) : null; }
  if (action === 'delete') return redis(['DEL', key]);
  throw new Error('Invalid preview operation');
}
async function redis(command) {
  const response = await fetch(process.env.UPSTASH_REDIS_REST_URL, { method: 'POST', headers: { Authorization: `Bearer ${process.env.UPSTASH_REDIS_REST_TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify(command), signal: AbortSignal.timeout(10000), cache: 'no-store' });
  if (!response.ok) throw new Error('Hosted storage is unavailable');
  const data = await response.json();
  if (data.error) throw new Error('Hosted storage command failed');
  return data.result;
}
function assertLocal() { if (process.env.VERCEL) throw new Error('Configure Upstash Redis before starting a Vercel scan; local files are not persistent there'); }
export async function readState() {
  if (remote()) { const value = await redis(['GET', `${namespace()}:state`]); return value ? JSON.parse(value) : emptyState(); }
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
    const state = await readState();
    const result = fn(state);
    if (result instanceof Promise) throw new Error('State mutations must be synchronous');
    state.updatedAt = new Date().toISOString();
    if (remote()) {
      const written = await redis(['EVAL', "if redis.call('get',KEYS[1]) == ARGV[1] then redis.call('set',KEYS[2],ARGV[2]); return 1 else return 0 end", '2', `${namespace()}:lock`, `${namespace()}:state`, token, JSON.stringify(state)]);
      if (written !== 1) throw new Error('Storage lease expired before saving; retry safely');
    }
    else { const path = join(localDir(), 'state.json'); const temp = `${path}.${token}.tmp`; await writeFile(temp, JSON.stringify(state), { mode: 0o600 }); await rename(temp, path); }
    return result;
  } finally { await release(); }
}
export function log(state, event, message, fields = {}) {
  state.logs.push({ id: randomUUID(), time: new Date().toISOString(), event, message, ...fields });
  if (state.logs.length > 300) state.logs.splice(0, state.logs.length - 300);
}
export function csv(state) {
  const columns = ['shop_name', 'shop_outlet_section', 'google_maps_link', 'upi_ids'];
  const cell = value => { let text = String(value || ''); if (/^[\s]*[=+@-]/u.test(text)) text = `'${text}`; return `"${text.replaceAll('"', '""')}"`; };
  return '\uFEFF' + [columns.join(','), ...Object.values(state.positives).map(row => columns.map(column => cell(column === 'upi_ids' ? row.upi_ids.join('; ') : row[column])).join(','))].join('\r\n') + '\r\n';
}
