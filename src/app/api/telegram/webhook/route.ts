import { after, NextResponse, type NextRequest } from 'next/server';
import { getPool, hasDatabase } from '@/server/db';
import { deliverDue } from '@/server/outbox';
import { getBot } from '@/server/telegram/api';
import { appUrl, webhookSecret } from '@/server/telegram/setup';
import { processWebhook, sendCalls } from '@/server/telegram/webhook';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Incoming Telegram updates (outside the public OpenAPI). */
export async function POST(request: NextRequest) {
  if (!hasDatabase()) return NextResponse.json({ ok: false }, { status: 503 });
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    raw = null;
  }
  const base = appUrl(request.nextUrl.origin);
  const outcome = await processWebhook(getPool(), request.headers.get('X-Telegram-Bot-Api-Secret-Token'), webhookSecret(), raw, new Date(), base);
  if (outcome.status !== 200) return NextResponse.json({ ok: false }, { status: outcome.status });
  const bot = getBot();
  // Reply in the chat first, then deliver what the update queued (for example the student's notification).
  await sendCalls(bot, outcome.calls);
  if (!outcome.duplicate) after(() => deliverDue(getPool(), bot, new Date(), base).catch((e) => console.error('outbox delivery failed', e instanceof Error ? e.message : e)));
  return NextResponse.json({ ok: true });
}
