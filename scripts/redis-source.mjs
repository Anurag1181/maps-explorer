import { stateFor } from '../lib/state-records.mjs';

// Used only by the explicit migration command. The application never imports it.
export async function readRedisWorkspace({ url, token, namespace, emptyState, request = fetch }) {
  const command = async args => {
    const response = await request(url, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(args), signal: AbortSignal.timeout(20000) });
    const data = await response.json();
    if (!response.ok || data.error) throw new Error('Cannot export Redis data: source unavailable or quota exhausted. Existing Redis data has not been changed.');
    return data.result;
  };
  const revision = await command(['GET', `${namespace}:v2:revision`]);
  let state, legacy;
  if (Number(revision) > 0) {
    const fields = await command(['HGETALL', `${namespace}:v2:records`]);
    const records = new Map();
    for (let index = 0; index < fields.length; index += 2) records.set(fields[index], fields[index + 1]);
    state = stateFor(records, emptyState);
  } else {
    legacy = await command(['GET', `${namespace}:state`]);
    if (!legacy) return null;
    state = JSON.parse(legacy);
    state.logs ||= [];
    state.logs.forEach((entry, index) => { entry.seq ??= index + 1; });
  }
  if (['starting', 'running', 'pausing'].includes(state.job?.status)) throw new Error('Pause the old scan and wait until it stops before migrating');
  const photos = [];
  let cursor = '0';
  const escaped = namespace.replace(/[\\*?\[\]]/gu, '\\$&');
  do {
    const page = await command(['SCAN', cursor, 'MATCH', `${escaped}:photos:*`, 'COUNT', '100']);
    cursor = String(page[0]);
    for (const key of page[1]) {
      const values = await command(['HVALS', key]);
      photos.push(...values.map(raw => JSON.parse(raw)));
    }
  } while (cursor !== '0');
  if (String(await command(['GET', `${namespace}:v2:revision`])) !== String(revision)
      || (legacy && await command(['GET', `${namespace}:state`]) !== legacy)) {
    throw new Error('Redis changed during export; stop the old deployment and retry. Nothing was imported.');
  }
  return { state, photos };
}
