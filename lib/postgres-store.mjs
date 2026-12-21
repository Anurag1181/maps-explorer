import { createHash } from 'node:crypto';
import { initializeDatabase, query } from './database.mjs';
import { recordsFor, stateFor, changedRecords, encodeDashboard, decodeDashboard } from './state-records.mjs';
import { dashboardState } from './dashboard-state.mjs';

const namespace = () => process.env.EXPLORER_NAMESPACE || 'maps-explorer-v1';
const cache = new Map();
const cacheKey = () => createHash('sha256').update(process.env.DATABASE_URL).update(namespace()).digest('hex');
function remember(snapshot) {
  const key = cacheKey();
  if ((cache.get(key)?.revision ?? -1) <= snapshot.revision) cache.set(key, snapshot);
  if (cache.size > 8) cache.delete(cache.keys().next().value);
}
async function snapshot(client, revision, emptyState) {
  const previous = cache.get(cacheKey());
  const delta = previous && previous.revision <= revision && previous.revision >= revision - 128;
  const records = delta ? new Map(previous.records) : new Map();
  if (!delta || previous.revision !== revision) {
    const { rows } = await query(client, delta
      ? 'SELECT field, value FROM explorer.records WHERE namespace = $1 AND revision > $2'
      : 'SELECT field, value FROM explorer.records WHERE namespace = $1 AND value IS NOT NULL',
    delta ? [namespace(), previous.revision] : [namespace()]);
    for (const row of rows) { if (row.value === null) records.delete(row.field); else records.set(row.field, row.value); }
  }
  return { revision, records, state: stateFor(records, emptyState) };
}
export async function readPostgresState(emptyState) {
  const pool = await initializeDatabase(), client = await pool.connect();
  let result;
  try {
    await query(client, 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const { rows } = await query(client, 'SELECT revision FROM explorer.workspaces WHERE namespace = $1', [namespace()]);
    result = await snapshot(client, Number(rows[0]?.revision || 0), emptyState);
    await query(client, 'COMMIT');
  } catch (error) { await client.query('ROLLBACK').catch(() => {}); throw error; }
  finally { client.release(); }
  remember(result);
  return result.state;
}
export async function readPostgresDashboard(since) {
  const pool = await initializeDatabase();
  const { rows } = await query(pool, 'SELECT revision, CASE WHEN revision::text = $2 THEN NULL ELSE dashboard END AS dashboard FROM explorer.workspaces WHERE namespace = $1', [namespace(), since]);
  const row = rows[0];
  if (!row || row.revision === '0') return null;
  if (String(row.revision) === since) return { unchanged: true, revision: since };
  if (!row.dashboard) return null;
  return { state: decodeDashboard(row.dashboard), revision: String(row.revision) };
}
export async function updatePostgresState(fn, emptyState, photoRecords = []) {
  const pool = await initializeDatabase(), client = await pool.connect();
  let committed, result;
  try {
    await query(client, 'BEGIN');
    await query(client, "SET LOCAL lock_timeout = '10s'");
    await query(client, 'INSERT INTO explorer.workspaces(namespace) VALUES ($1) ON CONFLICT DO NOTHING', [namespace()]);
    const { rows } = await query(client, 'SELECT revision FROM explorer.workspaces WHERE namespace = $1 FOR UPDATE', [namespace()]);
    const before = await snapshot(client, Number(rows[0].revision), emptyState);
    result = fn(before.state);
    if (result instanceof Promise) throw new Error('State mutations must be synchronous');
    let records = recordsFor(before.state);
    if (changedRecords(before.records, records).length || before.revision === 0) {
      before.state.updatedAt = new Date().toISOString();
      const revision = before.revision + 1;
      before.state.storageRevision = revision;
      records = recordsFor(before.state);
      const patch = changedRecords(before.records, records);
      await query(client, `INSERT INTO explorer.records(namespace, field, value, revision)
        SELECT $1, item->>0, item->>1, $2 FROM jsonb_array_elements($3::jsonb) item
        ON CONFLICT(namespace, field) DO UPDATE SET value = excluded.value, revision = excluded.revision`, [namespace(), revision, JSON.stringify(patch)]);
      await query(client, 'UPDATE explorer.workspaces SET revision = $2, dashboard = $3, updated_at = now() WHERE namespace = $1', [namespace(), revision, encodeDashboard(await dashboardState(before.state))]);
      // Retain deletion markers while any supported delta reader may need them.
      await query(client, 'DELETE FROM explorer.records WHERE namespace = $1 AND value IS NULL AND revision <= $2', [namespace(), revision - 128]);
      committed = { revision, records };
    }
    for (let offset = 0; offset < photoRecords.length; offset += 200) {
      await query(client, `INSERT INTO explorer.photo_records(namespace, place_id, record_key, value, expires_at)
        SELECT $1, item->>'placeId', COALESCE(item->>'digest', 'failed-' || (item->>'index')), item, now() + interval '90 days'
        FROM jsonb_array_elements($2::jsonb) item
        ON CONFLICT(namespace, place_id, record_key) DO UPDATE SET value = excluded.value, expires_at = excluded.expires_at`,
      [namespace(), JSON.stringify(photoRecords.slice(offset, offset + 200))]);
    }
    await query(client, 'COMMIT');
  } catch (error) { await client.query('ROLLBACK').catch(() => {}); throw error; }
  finally { client.release(); }
  if (committed) remember(committed);
  return result;
}
export async function importPostgresWorkspace(state, photos, emptyState) {
  if (['starting', 'running', 'pausing'].includes(state.job?.status)) throw new Error('Pause the old scan and wait until it stops before migrating');
  return updatePostgresState(target => {
    if (target.storageRevision) throw new Error('Destination workspace already contains data; migration will not overwrite it');
    Object.assign(target, state, { storageRevision: 0 });
    return { positives: Object.keys(state.positives || {}).length, pending: Object.keys(state.pending || {}).length, photos: photos.length };
  }, emptyState, photos);
}
export async function writePostgresPhoto(value) {
  const pool = await initializeDatabase(), client = await pool.connect();
  try {
    await query(client, 'BEGIN');
    await query(client, 'INSERT INTO explorer.workspaces(namespace) VALUES ($1) ON CONFLICT DO NOTHING', [namespace()]);
    await query(client, `INSERT INTO explorer.photo_records(namespace, place_id, record_key, value)
      VALUES ($1, $2, $3, $4::jsonb) ON CONFLICT(namespace, place_id, record_key)
      DO UPDATE SET value = excluded.value, recorded_at = now(), expires_at = now() + interval '90 days'`, [namespace(), value.placeId, value.digest || `failed-${value.index}`, JSON.stringify(value)]);
    await query(client, `DELETE FROM explorer.photo_records WHERE ctid IN
      (SELECT ctid FROM explorer.photo_records WHERE namespace = $1 AND expires_at < now() LIMIT 100)`, [namespace()]);
    await query(client, 'COMMIT');
  } catch (error) { await client.query('ROLLBACK').catch(() => {}); throw error; }
  finally { client.release(); }
}
export async function readPostgresPhotos(placeId) {
  const pool = await initializeDatabase();
  const { rows } = await query(pool, `SELECT value FROM explorer.photo_records
    WHERE namespace = $1 AND place_id = $2 AND expires_at > now() ORDER BY recorded_at DESC LIMIT 100`, [namespace(), placeId]);
  return rows.map(row => row.value);
}
