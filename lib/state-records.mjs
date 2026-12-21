import { gzipSync, gunzipSync } from 'node:zlib';

// Retired worker record groups are retained only to preserve existing stored history.
const maps = ['queries', 'pending', 'seen', 'positives', 'galleryJobs', 'galleryPhotos'];
export function recordsFor(state) {
  const records = new Map();
  for (const [key, value] of Object.entries(state)) {
    if (maps.includes(key) || key === 'logs') continue;
    if (key === 'job' && value) {
      records.set('scalar:job', JSON.stringify({ ...value, attempted: undefined }));
      for (const [id, attempted] of Object.entries(value.attempted || {})) records.set(`attempted:${id}`, JSON.stringify(attempted));
    } else records.set(`scalar:${key}`, JSON.stringify(value));
  }
  for (const name of maps) for (const [id, value] of Object.entries(state[name] || {})) records.set(`${name}:${id}`, JSON.stringify(value));
  for (const [index, entry] of state.logs.entries()) records.set(`logs:${entry.id}`, JSON.stringify({ ...entry, seq: entry.seq ?? index + 1 }));
  return records;
}
export function stateFor(records, emptyState) {
  const state = emptyState(), attempted = {};
  for (const [field, raw] of records) {
    const separator = field.indexOf(':'), group = field.slice(0, separator), key = field.slice(separator + 1);
    const value = JSON.parse(raw);
    if (group === 'scalar') state[key] = value;
    else if (group === 'logs') state.logs.push(value);
    else if (group === 'attempted') attempted[key] = value;
    else if (maps.includes(group)) { state[group] ??= {}; state[group][key] = value; }
  }
  if (state.job) state.job.attempted = attempted;
  state.logs.sort((a, b) => a.seq - b.seq);
  state.logSequence = Math.max(state.logSequence || 0, ...state.logs.map(entry => entry.seq));
  return state;
}
export function changedRecords(before, after) {
  const patch = [];
  for (const [key, value] of after) if (before.get(key) !== value) patch.push([key, value]);
  for (const key of before.keys()) if (!after.has(key)) patch.push([key, null]);
  return patch;
}
export const encodeDashboard = state => gzipSync(JSON.stringify(state)).toString('base64');
export const decodeDashboard = value => JSON.parse(gunzipSync(Buffer.from(value, 'base64')).toString());
