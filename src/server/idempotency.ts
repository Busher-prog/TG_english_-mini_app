import { createHash } from 'node:crypto';
import type { Sql } from './db';
import { fail } from './errors';

const TTL_MS = 24 * 3_600_000;

/**
 * TECH_SPEC: a repeated write with the same Idempotency-Key within 24 hours returns the first
 * response without a new write; the same key with a different request is a conflict.
 * Runs inside the caller's transaction, serialized per actor and key.
 */
export async function idempotent<T>(
  sql: Sql,
  actor: string,
  key: string,
  request: { method: string; path: string; body: unknown },
  now: Date,
  run: () => Promise<T>,
  cache = true,
): Promise<T> {
  const fingerprint = createHash('sha256').update(`${request.method} ${request.path} ${canonical(request.body)}`).digest('hex');
  await sql.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`${actor}:${key}`]);
  const { rows } = await sql.query<{ fingerprint: string; result: T; expires_at: Date }>(
    'SELECT fingerprint, result, expires_at FROM learning.requests WHERE actor = $1 AND key = $2',
    [actor, key],
  );
  const hit = rows[0];
  if (hit && hit.expires_at > now) {
    if (hit.fingerprint !== fingerprint) throw fail(409, 'KEY_REUSED', 'This Idempotency-Key was used for a different request');
    return hit.result;
  }
  const result = await run();
  if (cache) {
    await sql.query(
      `INSERT INTO learning.requests(actor, key, fingerprint, result, expires_at) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (actor, key) DO UPDATE SET fingerprint = EXCLUDED.fingerprint, result = EXCLUDED.result, expires_at = EXCLUDED.expires_at`,
      [actor, key, fingerprint, JSON.stringify(result ?? null), new Date(now.getTime() + TTL_MS)],
    );
  }
  return result;
}

function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.keys(v)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v ?? null);
}
