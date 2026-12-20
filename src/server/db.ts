import 'server-only';
import pg from 'pg';

/** What services need from a connection: one parameterized query at a time, inside a transaction. */
export interface Sql {
  query<R extends pg.QueryResultRow = pg.QueryResultRow>(text: string, params?: unknown[]): Promise<pg.QueryResult<R>>;
}

/** Runtime connection: the Supabase transaction pooler from the Vercel integration, or DATABASE_URL. */
export function databaseUrl(): string {
  return process.env.DATABASE_URL || process.env.POSTGRES_URL || '';
}

export function hasDatabase(): boolean {
  return databaseUrl() !== '';
}

/**
 * Drop the query string: Supabase adds `?sslmode=require&supa=base-pooler.x`, and node-postgres would
 * either override our TLS settings (sslmode) or fail on the unknown keys. TLS is set below instead.
 */
export function cleanConnectionString(url: string): string {
  const q = url.indexOf('?');
  return q === -1 ? url : url.slice(0, q);
}

export function createPool(url: string, max = 3): pg.Pool {
  const local = /@(localhost|127\.0\.0\.1)[:/]/.test(url);
  return new pg.Pool({
    connectionString: cleanConnectionString(url),
    // Supabase requires TLS; its certificate chain is not in Node's default store.
    ssl: local ? false : { rejectUnauthorized: false },
    max,
    idleTimeoutMillis: 10_000,
  });
}

let pool: pg.Pool | null = null;

export function getPool(): pg.Pool {
  pool ??= createPool(databaseUrl());
  return pool;
}

/** Runs fn in one transaction; rolls back on any error. */
export async function tx<T>(fn: (sql: Sql) => Promise<T>, from: pg.Pool = getPool()): Promise<T> {
  const client = await from.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}
