import { randomBytes } from 'node:crypto';
import type { Invite, TelegramStatus } from '@/client/types';
import type { Sql } from '../db';
import { fail } from '../errors';
import { hashToken } from '../services/students';
import { botToken, botUsername, TelegramError, type Bot } from './api';
import { TEACHER_LINK_PREFIX } from './updates';

/** The teacher's Telegram connection and the bot's webhook, as shown in the cabinet settings. */

const LINK_TTL_MS = 30 * 60_000;

/**
 * Public address of the app for links and the webhook. APP_URL wins; on Vercel production the
 * project's production domain; otherwise the address the request came to.
 */
export function appUrl(origin: string): string {
  const configured = process.env.APP_URL?.replace(/\/+$/, '');
  if (configured) return configured;
  if (process.env.VERCEL_ENV === 'production' && process.env.VERCEL_PROJECT_PRODUCTION_URL) return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`;
  return origin.replace(/\/+$/, '');
}

/**
 * Only the production server may point the bot at itself: a preview deployment pressing the button
 * would take the bot away from production. Local runs are allowed for testing.
 */
export function canSetupWebhook(): boolean {
  return process.env.VERCEL !== '1' || process.env.VERCEL_ENV === 'production';
}

export function webhookSecret(): string {
  return process.env.TELEGRAM_WEBHOOK_SECRET ?? '';
}

export async function telegramStatus(sql: Sql, teacherId: string, bot: Bot | null, origin: string): Promise<TelegramStatus> {
  const { rows } = await sql.query<{ linked: boolean }>('SELECT telegram_id IS NOT NULL AS linked FROM learning.teachers WHERE id = $1', [teacherId]);
  const expected = `${appUrl(origin)}/api/telegram/webhook`;
  const status: TelegramStatus = {
    botUsername: botUsername(),
    tokenConfigured: botToken() !== '',
    secretConfigured: webhookSecret() !== '',
    cronConfigured: Boolean(process.env.CRON_SECRET),
    linked: rows[0]?.linked ?? false,
    canSetup: canSetupWebhook(),
    expectedUrl: expected,
  };
  if (!bot) return status;
  try {
    const info = await bot.call<{ url: string; pending_update_count: number; last_error_message?: string; last_error_date?: number }>('getWebhookInfo', {});
    status.webhook = {
      url: info.url,
      ok: info.url === expected,
      pendingUpdates: info.pending_update_count,
      ...(info.last_error_message ? { lastError: info.last_error_message } : {}),
      ...(info.last_error_date ? { lastErrorAt: new Date(info.last_error_date * 1000).toISOString() } : {}),
    };
  } catch (e) {
    status.webhookError = e instanceof TelegramError ? e.description : 'Telegram is not reachable';
  }
  return status;
}

export async function setupWebhook(sql: Sql, teacherId: string, bot: Bot | null, origin: string): Promise<TelegramStatus> {
  if (!bot) throw fail(503, 'BOT_NOT_CONFIGURED', 'TELEGRAM_BOT_TOKEN is not set on the server');
  if (!webhookSecret()) throw fail(503, 'WEBHOOK_SECRET_MISSING', 'TELEGRAM_WEBHOOK_SECRET is not set on the server');
  if (!canSetupWebhook()) throw fail(409, 'NOT_PRODUCTION', 'Connect the bot from the production address');
  const url = `${appUrl(origin)}/api/telegram/webhook`;
  if (!url.startsWith('https://')) throw fail(409, 'HTTPS_REQUIRED', 'Telegram needs an https address. Set APP_URL.');
  try {
    await bot.call('setWebhook', { url, secret_token: webhookSecret(), allowed_updates: ['message', 'callback_query'], max_connections: 10 });
  } catch (e) {
    throw fail(502, 'TELEGRAM_ERROR', e instanceof TelegramError ? e.description : 'Telegram is not reachable');
  }
  return telegramStatus(sql, teacherId, bot, origin);
}

/** One-time link that binds the teacher's own Telegram account (to get questions and answer them). */
export async function createTeacherLink(sql: Sql, teacherId: string, now: Date): Promise<Invite> {
  const bot = botUsername();
  if (!bot) throw fail(503, 'BOT_NOT_CONFIGURED', 'BOT_USERNAME is not set on the server');
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(now.getTime() + LINK_TTL_MS);
  await sql.query('DELETE FROM learning.teacher_links WHERE teacher_id = $1 AND used_at IS NULL', [teacherId]);
  await sql.query('INSERT INTO learning.teacher_links(token_hash, teacher_id, expires_at) VALUES ($1, $2, $3)', [hashToken(token), teacherId, expiresAt]);
  return { url: `https://t.me/${bot}?start=${TEACHER_LINK_PREFIX}${token}`, expiresAt: expiresAt.toISOString() };
}

export async function unlinkTeacher(sql: Sql, teacherId: string): Promise<{ ok: true }> {
  await sql.query('UPDATE learning.teachers SET telegram_id = NULL WHERE id = $1', [teacherId]);
  await sql.query('DELETE FROM learning.bot_replies WHERE teacher_id = $1', [teacherId]);
  return { ok: true };
}
