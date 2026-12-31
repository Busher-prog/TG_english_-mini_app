import { NextResponse, type NextRequest } from 'next/server';
import { getPool, hasDatabase, tx } from '@/server/db';
import { deliverDue, planReminders } from '@/server/outbox';
import { openDueSendings } from '@/server/services/decks';
import { extendSeries } from '@/server/services/events';
import { monthlyCharges } from '@/server/services/billing';
import { planPaymentReminders } from '@/server/services/reminders';
import { cleanupFiles } from '@/server/services/files';
import { planAutomation, planMonthlyReports } from '@/server/services/automation';
import { runScheduled } from '@/server/services/outreach';
import { expireStale } from '@/server/services/ai-credits';
import { runDrafts, tidyDrafts } from '@/server/services/ai-drafts';
import { tidyLogins } from '@/server/services/teacher-login';
import { getProvider } from '@/server/ai/provider';
import { getBot } from '@/server/telegram/api';
import { appUrl } from '@/server/telegram/setup';
import { secretMatches } from '@/server/telegram/webhook';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * Scheduler tick: plans practice reminders and sends due notifications. Call it every few minutes
 * with `Authorization: Bearer <CRON_SECRET>` (Supabase pg_cron, see TECH_SPEC; Vercel Cron sends the
 * same header).
 */
async function tick(request: NextRequest) {
  const secret = process.env.CRON_SECRET ?? '';
  if (!secret) return NextResponse.json({ ok: false, error: 'CRON_SECRET is not set' }, { status: 503 });
  const given = /^Bearer (.+)$/.exec(request.headers.get('Authorization') ?? '')?.[1] ?? null;
  if (!secretMatches(given, secret)) return NextResponse.json({ ok: false }, { status: 403 });
  if (!hasDatabase()) return NextResponse.json({ ok: false, error: 'no database' }, { status: 503 });
  const now = new Date();
  const planned = await tx((sql) => planReminders(sql, now));
  // Sets sent with a later opening date: copy the cards now, before their messages go out.
  const opened = await tx((sql) => openDueSendings(sql, now));
  const cleaned = await tx((sql) => cleanupFiles(sql, now));
  // Weekly lessons without an end date stay planned 26 weeks ahead.
  const plannedLessons = await tx((sql) => extendSeries(sql, now));
  // Monthly tariffs: one charge per month on the tariff's day.
  const charged = await tx((sql) => monthlyCharges(sql, now));
  // Automatic payment reminders: today's steps, after the charges above.
  const reminded = await tx((sql) => planPaymentReminders(sql, now));
  // Messages planned in «Создать напоминание», then the teacher's automatic notices and monthly reports.
  const scheduled = await tx((sql) => runScheduled(sql, now));
  const automated = await tx((sql) => planAutomation(sql, now));
  const reports = await tx((sql) => planMonthlyReports(sql, now));
  // AI generations that never finished give their credit and budget back.
  const aiExpired = await tx((sql) => expireStale(sql, now));
  const aiTidy = await tx((sql) => tidyDrafts(sql, now));
  const logins = await tx((sql) => tidyLogins(sql, now));
  // Drafts whose after-response run was lost (the server restarted) are picked up here.
  const aiRun = await runDrafts(getPool(), getProvider(), () => new Date(), 1);
  const base = appUrl(request.nextUrl.origin);
  const bot = getBot();
  const total = { sent: 0, skipped: 0, failed: 0, postponed: 0 };
  // Several small batches so one tick drains a backlog without running into the time limit.
  for (let i = 0; i < 8; i++) {
    const r = await deliverDue(getPool(), bot, new Date(), base);
    for (const k of Object.keys(total) as (keyof typeof total)[]) total[k] += r[k];
    if (r.sent + r.skipped + r.failed + r.postponed < 25) break;
  }
  return NextResponse.json({ ok: true, planned, opened, cleaned, lessons: plannedLessons, charged, reminded, scheduled, automated, reports, aiExpired, aiFailed: aiTidy.failed, aiPurged: aiTidy.purged, aiRun, logins, ...total, bot: Boolean(bot) }, { headers: { 'Cache-Control': 'no-store' } });
}

export const GET = tick;
export const POST = tick;
