import { gzipSync, gunzipSync } from 'node:zlib';

// A bounded change journal lets warm processes fetch changed fields only.
// Cold processes and processes behind by >128 revisions fetch one snapshot.
export const READ_RECORDS = `-- explorer:read-records
local revision = tonumber(redis.call('GET', KEYS[2]) or '0')
if revision == 0 then return {'legacy', '0', redis.call('GET', KEYS[4]) or ''} end
local base = tonumber(ARGV[1]) or 0
if base == revision then return {'unchanged', tostring(revision), {}} end
local history = redis.call('LRANGE', KEYS[3], 0, 127)
if base > 0 and base < revision and base >= revision - #history then
  local fields = {}
  for _, raw in ipairs(history) do
    local entry = cjson.decode(raw)
    if entry.revision > base then
      for _, field in ipairs(entry.fields) do fields[field] = true end
    end
  end
  local result = {}
  for field, _ in pairs(fields) do
    table.insert(result, field)
    table.insert(result, redis.call('HGET', KEYS[1], field) or false)
  end
  return {'delta', tostring(revision), result}
end
return {'snapshot', tostring(revision), redis.call('HGETALL', KEYS[1])}`;

export const WRITE_RECORDS = `-- explorer:write-records
if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
local revision = tonumber(redis.call('GET', KEYS[3]) or '0')
if revision ~= tonumber(ARGV[2]) then return 0 end
local patch = cjson.decode(ARGV[3])
local fields = {}
for _, item in ipairs(patch) do
  table.insert(fields, item[1])
  if item[2] == cjson.null then redis.call('HDEL', KEYS[2], item[1])
  else redis.call('HSET', KEYS[2], item[1], item[2]) end
end
revision = revision + 1
redis.call('SET', KEYS[3], tostring(revision))
redis.call('LPUSH', KEYS[4], cjson.encode({revision=revision, fields=fields}))
redis.call('LTRIM', KEYS[4], 0, 127)
redis.call('SET', KEYS[5], ARGV[4])
return revision`;

export const READ_DASHBOARD = `-- explorer:read-dashboard
local revision = redis.call('GET', KEYS[1]) or '0'
if revision ~= '0' and revision == ARGV[1] then return {revision, false} end
return {revision, redis.call('GET', KEYS[2]) or false}`;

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
