import { timingSafeEqual } from 'node:crypto';
import type pg from 'pg';
import { tx } from '../db';
import type { Bot } from './api';
import { handleUpdate, type BotCall, type Update } from './updates';

export type WebhookOutcome = { status: 200 | 400 | 403 | 503; calls: BotCall[]; duplicate?: boolean };

export function secretMatches(given: string | null, expected: string): boolean {
  if (!expected || !given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * TECH_SPEC: wrong secret → 403; update_id is recorded together with the business event in one
 * transaction, a duplicate gets 200 without changes; a failure before commit → 503 so Telegram retries.
 */
export async function processWebhook(pool: pg.Pool, secretHeader: string | null, expectedSecret: string, raw: unknown, now: Date, appUrl: string): Promise<WebhookOutcome> {
  if (!expectedSecret) return { status: 503, calls: [] };
  if (!secretMatches(secretHeader, expectedSecret)) return { status: 403, calls: [] };
  const update = raw as Update;
  if (!update || typeof update !== 'object' || !Number.isSafeInteger(update.update_id)) return { status: 400, calls: [] };
  try {
    return await tx(async (sql) => {
      const fresh = await sql.query('INSERT INTO learning.telegram_updates(update_id, received_at) VALUES ($1, $2) ON CONFLICT DO NOTHING', [update.update_id, now]);
      if (!fresh.rowCount) return { status: 200 as const, calls: [], duplicate: true };
      return { status: 200 as const, calls: await handleUpdate(sql, update, now, appUrl) };
    }, pool);
  } catch (e) {
    console.error('telegram update failed', update.update_id, e instanceof Error ? e.message : e);
    return { status: 503, calls: [] };
  }
}

/** Replies to the chat after commit. A failed reply is logged: the business change already stands. */
export async function sendCalls(bot: Bot | null, calls: BotCall[]): Promise<void> {
  if (!bot) return;
  for (const c of calls) {
    try {
      await bot.call(c.method, c.params);
    } catch (e) {
      console.error('telegram call failed', c.method, e instanceof Error ? e.message : e);
    }
  }
}
