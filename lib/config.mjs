import { resolve } from 'node:path';
import { loadApiKey } from './api-key-base.mjs';

export async function apiKey() {
  for (const path of [resolve(process.cwd(), '.env.local'), resolve(process.cwd(), '.env'), resolve(process.cwd(), '../google-maps-shop-scraper/.env')]) {
    try { return await loadApiKey({ path }); } catch (error) { if (!error.message.startsWith('Set GOOGLE_MAPS_API_KEY=')) throw error; }
  }
  throw new Error('Set GOOGLE_MAPS_API_KEY in project environment variables');
}
export function storageConfigured() { return !process.env.VERCEL || Boolean(process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN); }
