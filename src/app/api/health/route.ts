import { databaseUrl, getPool } from '@/server/db';
import { supabasePublicKey, supabaseUrl } from '@/server/auth';

export const dynamic = 'force-dynamic';

const NAMES = [
  'DATABASE_URL',
  'POSTGRES_URL',
  'POSTGRES_URL_NON_POOLING',
  'NEXT_PUBLIC_SUPABASE_URL',
  'SUPABASE_URL',
  'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY',
  'NEXT_PUBLIC_SUPABASE_ANON_KEY',
  'SUPABASE_ANON_KEY',
  'SUPABASE_PUBLISHABLE_KEY',
  'TELEGRAM_BOT_TOKEN',
  'TELEGRAM_WEBHOOK_SECRET',
  'BOT_USERNAME',
  'APP_URL',
  'CRON_SECRET',
  'TEACHER_EMAILS',
  'SUPABASE_SERVICE_ROLE_KEY',
  'STORAGE_BUCKET',
] as const;

/**
 * Setup check for the owner: which settings this deployment sees (names only, never values),
 * whether the database answers and which migrations are applied.
 */
export async function GET() {
  const env = Object.fromEntries(NAMES.map((n) => [n, Boolean(process.env[n])]));
  let database: { ok: boolean; migrations?: string[]; error?: string } = { ok: false, error: 'not configured' };
  if (databaseUrl()) {
    try {
      const r = await getPool().query<{ name: string }>('SELECT name FROM public.lumi_migrations ORDER BY name');
      database = { ok: true, migrations: r.rows.map((x) => x.name) };
    } catch (e) {
      const code = (e as { code?: string }).code;
      database = { ok: false, error: code === '42P01' ? 'migrations not applied' : `connection failed${code ? ` (${code})` : ''}` };
    }
  }
  return Response.json(
    {
      auth: Boolean(supabaseUrl() && supabasePublicKey()),
      database,
      // Where uploads go: Supabase Storage with the service key, otherwise the database (4 MB per file).
      storage: (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL) && process.env.SUPABASE_SERVICE_ROLE_KEY ? 'supabase' : 'database',
      env,
      vercelEnv: process.env.VERCEL_ENV ?? null,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
