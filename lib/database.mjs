import pg from 'pg';
import { schemaSQL } from './database-schema.mjs';
import { supabaseCA } from './supabase-ca.mjs';

const pools = new Map();
const traffic = { requests: 0, bytesSent: 0, bytesReceived: 0 };
export const databaseTraffic = () => ({ ...traffic, provider: 'postgresql', scope: 'estimated SQL/parameter/result bytes for this server process; excludes protocol/TLS overhead' });

export function databasePool() {
  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) throw new Error('Configure DATABASE_URL for Supabase storage');
  if (pools.has(connectionString)) return pools.get(connectionString);
  const url = new URL(connectionString);
  // Parse SSL separately: pg lets URL sslmode override explicit certificate checks.
  for (const key of ['sslmode', 'sslcert', 'sslkey', 'sslrootcert']) url.searchParams.delete(key);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  const pool = new pg.Pool({ connectionString: url.toString(), max: 1,
    connectionTimeoutMillis: 10000, idleTimeoutMillis: 10000, allowExitOnIdle: true,
    ssl: local ? false : { rejectUnauthorized: true, ...(process.env.DATABASE_SSL_CA ? { ca: process.env.DATABASE_SSL_CA.replaceAll('\\n', '\n') } : url.hostname.endsWith('.supabase.com') || url.hostname.endsWith('.supabase.co') ? { ca: supabaseCA } : {}) },
    application_name: 'maps-explorer', statement_timeout: 20000,
  });
  // A broken idle connection must not terminate a workflow process.
  pool.on('error', () => {});
  pools.set(connectionString, pool);
  return pool;
}

export async function query(client, text, values = []) {
  traffic.requests++;
  traffic.bytesSent += Buffer.byteLength(text) + Buffer.byteLength(JSON.stringify(values));
  // Unnamed statements are compatible with Supabase's transaction pooler.
  const result = await client.query(text, values);
  traffic.bytesReceived += Buffer.byteLength(JSON.stringify(result.rows));
  return result;
}

const initialized = new WeakMap();
async function schemaInstalled(client) {
  const table = await client.query("SELECT to_regclass('explorer.schema_migrations') AS name");
  if (!table.rows[0].name) return false;
  const version = await client.query('SELECT version FROM explorer.schema_migrations WHERE version = 1');
  return version.rowCount === 1;
}
export async function initializeDatabase() {
  const pool = databasePool();
  if (!initialized.has(pool)) {
    const promise = (async () => {
      const client = await pool.connect();
      try {
        // Avoid DDL locks on every cold start while other workers update rows.
        if (await schemaInstalled(client)) return;
        await client.query('BEGIN');
        await client.query("SELECT pg_advisory_xact_lock(189745103, 1)");
        if (!await schemaInstalled(client)) await client.query(schemaSQL);
        await client.query('COMMIT');
      } catch (error) { await client.query('ROLLBACK').catch(() => {}); throw error; }
      finally { client.release(); }
    })();
    initialized.set(pool, promise);
    promise.catch(() => initialized.delete(pool));
  }
  await initialized.get(pool);
  return pool;
}

export async function closeDatabases() {
  const all = [...pools.values()]; pools.clear();
  await Promise.all(all.map(pool => pool.end()));
}
