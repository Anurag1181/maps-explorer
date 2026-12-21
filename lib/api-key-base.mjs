import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

// Read only this application's key. Never execute or print .env contents.
export async function loadApiKey({ path = resolve(process.cwd(), '.env'), env = process.env } = {}) {
  const exported = env.GOOGLE_MAPS_API_KEY?.trim();
  if (exported) return exported;
  let content;
  try { content = await readFile(path, 'utf8'); }
  catch (error) { if (error.code !== 'ENOENT') throw new Error('Cannot read the project .env file'); }
  for (const line of (content || '').replace(/^\uFEFF/u, '').split(/\r?\n/u)) {
    const match = line.match(/^\s*(?:export\s+)?GOOGLE_MAPS_API_KEY\s*=\s*(.*)$/u);
    if (!match) continue;
    const value = match[1].trim();
    let key;
    if (value.startsWith('"') || value.startsWith("'")) {
      const quote = value[0];
      const end = value.indexOf(quote, 1);
      if (end < 0 || !/^\s*(?:#.*)?$/u.test(value.slice(end + 1))) throw new Error('Invalid GOOGLE_MAPS_API_KEY quoting in .env');
      key = value.slice(1, end).trim();
    } else key = value.split('#', 1)[0].trim();
    if (key) return key;
  }
  throw new Error('Set GOOGLE_MAPS_API_KEY=your_key in the project .env file, or export GOOGLE_MAPS_API_KEY in your terminal');
}
