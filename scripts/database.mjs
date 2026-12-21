import nextEnv from '@next/env';
import { initializeDatabase, closeDatabases } from '../lib/database.mjs';
import { importPostgresWorkspace } from '../lib/postgres-store.mjs';
import { emptyState, readState } from '../lib/store.mjs';
import { readRedisWorkspace } from './redis-source.mjs';

nextEnv.loadEnvConfig(process.cwd());
try {
  const mode = process.argv[2] || 'check';
  await initializeDatabase();
  if (mode === 'migrate-redis') {
    const url = process.env.UPSTASH_REDIS_REST_URL, token = process.env.UPSTASH_REDIS_REST_TOKEN;
    if (!url || !token) throw new Error('Set the old UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN for this one-time export');
    const source = await readRedisWorkspace({ url, token, namespace: process.env.EXPLORER_NAMESPACE || 'maps-explorer-v1', emptyState });
    if (!source) console.log('No existing Redis workspace found. No data was imported.');
    else console.log('Imported into Supabase:', await importPostgresWorkspace(source.state, source.photos, emptyState));
  } else if (mode === 'check') {
    const state = await readState();
    console.log('Supabase connection and private schema verified.', { revision: state.storageRevision, positives: Object.keys(state.positives).length, pending: Object.keys(state.pending).length, job: state.job?.status || 'none' });
  } else throw new Error('Use check or migrate-redis');
} catch (error) {
  // No URLs, driver internals, or connection credentials in command output.
  const safe = /^(Pause the old|Destination workspace|Redis changed|Cannot export Redis|Set the old|Use check)/u.test(error.message);
  console.error(safe ? error.message : `Database command failed (${error.code || 'connection/configuration error'}). Check the server environment and database availability.`);
  process.exitCode = 1;
} finally { await closeDatabases(); }
