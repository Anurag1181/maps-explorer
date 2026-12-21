import { readFile, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parse } from 'csv-parse/sync';

let cached;
export function starterPlaceId(link) {
  try {
    const url = new URL(link);
    if (url.protocol !== 'https:' || !['www.google.com', 'maps.google.com', 'google.com'].includes(url.hostname) || !url.pathname.startsWith('/maps')) return null;
    const path = decodeURIComponent(url.pathname);
    const id = url.searchParams.get('query_place_id') || url.searchParams.get('place_id') ||
      path.match(/!19s([^!]+)/u)?.[1] || path.match(/!1s((?!0x)[A-Za-z0-9_-]{10,})/u)?.[1];
    return id && /^[A-Za-z0-9_-]{10,}$/u.test(id) ? id : null;
  } catch { return null; }
}
export async function readStarterList() {
  const path = resolve(process.env.EXPLORER_STARTER_PATH || 'starter/shops.csv');
  let info;
  try { info = await stat(path); } catch { throw new Error('Starter list is missing: include starter/shops.csv in the deployment'); }
  if (info.size > 2 * 1024 * 1024) throw new Error('Starter CSV exceeds the 2 MB size limit');
  if (cached?.path === path && cached.mtime === info.mtimeMs && cached.size === info.size) return cached.data;
  let records;
  try { records = parse(await readFile(path, 'utf8'), { bom: true, skip_empty_lines: true }); }
  catch { throw new Error('Starter CSV could not be parsed; check its CSV formatting'); }
  const columns = records.shift() || [];
  if (!['shop_name', 'shop_outlet_section', 'google_maps_link'].every(name => columns.includes(name)) || new Set(columns).size !== columns.length) throw new Error('Starter CSV requires unique shop_name, shop_outlet_section and google_maps_link columns');
  const shops = new Map(); let invalid = 0, duplicates = 0;
  for (const cells of records) {
    const row = Object.fromEntries(columns.map((column, index) => [column, cells[index]]));
    const id = starterPlaceId(row.google_maps_link);
    if (!id) { invalid++; continue; }
    if (shops.has(id)) { duplicates++; continue; }
    shops.set(id, { id, name: row.shop_name || 'Starter shop', category: row.shop_outlet_section || 'Shop',
      url: row.google_maps_link, tagId: 'starter', tag: 'Starter list', source: 'starter' });
  }
  const data = { rows: [...shops.values()], totalRows: records.length, invalid, duplicates };
  cached = { path, mtime: info.mtimeMs, size: info.size, data };
  return data;
}
