// Applies db/migrations/*.sql in name order, each once, under an advisory lock.
//
//   node scripts/migrate.mjs              uses MIGRATION_DATABASE_URL, POSTGRES_URL_NON_POOLING or DATABASE_URL
//   node scripts/migrate.mjs --on-vercel  same, but does nothing outside a Vercel build (local and CI builds skip it)
//
// Each file manages its own BEGIN/COMMIT. Applied names are kept in public.lumi_migrations.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import pg from 'pg';

const onVercel = process.argv.includes('--on-vercel');
if (onVercel && process.env.VERCEL !== '1') {
  console.log('migrate: not a Vercel build, skipped');
  process.exit(0);
}

const url = process.env.MIGRATION_DATABASE_URL || process.env.POSTGRES_URL_NON_POOLING || process.env.DATABASE_URL || process.env.POSTGRES_URL;
if (!url) {
  if (onVercel) {
    console.log('migrate: no database configured, skipped');
    process.exit(0);
  }
  console.error('migrate: set DATABASE_URL');
  process.exit(1);
}

const dir = path.join(process.cwd(), 'db', 'migrations');
const files = readdirSync(dir).filter((f) => /^\d+_.+\.sql$/.test(f)).sort();

const local = /@(localhost|127\.0\.0\.1)[:/]/.test(url);
const client = new pg.Client({
  // Drop ?sslmode=…&supa=… (Supabase): TLS is configured here, unknown keys break the database name.
  connectionString: url.split('?')[0],
  // Supabase requires TLS. Its certificate chain is not in Node's default store.
  ssl: local ? false : { rejectUnauthorized: false },
});

await client.connect();
try {
  await client.query('SELECT pg_advisory_lock(727001)');
  await client.query('CREATE TABLE IF NOT EXISTS public.lumi_migrations(name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
  await client.query('ALTER TABLE public.lumi_migrations ENABLE ROW LEVEL SECURITY');
  const done = new Set((await client.query('SELECT name FROM public.lumi_migrations')).rows.map((r) => r.name));
  for (const f of files) {
    if (done.has(f)) continue;
    console.log(`migrate: applying ${f}`);
    await client.query(readFileSync(path.join(dir, f), 'utf8'));
    await client.query('INSERT INTO public.lumi_migrations(name) VALUES ($1)', [f]);
  }
  console.log(`migrate: up to date (${files.length} files)`);
} finally {
  await client.query('SELECT pg_advisory_unlock(727001)').catch(() => {});
  await client.end();
}
