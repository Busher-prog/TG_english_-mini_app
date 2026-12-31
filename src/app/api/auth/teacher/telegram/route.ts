import { NextResponse, type NextRequest } from 'next/server';
import { isApiError } from '@/client/errors';
import { LOGIN_COOKIE, SESSION_COOKIE } from '@/server/auth';
import { hasDatabase, tx } from '@/server/db';
import { LOGIN_PREFIX, LOGIN_TTL_MS, pollLogin, SESSION_TTL_MS, startLogin } from '@/server/services/teacher-login';
import { botUsername } from '@/server/telegram/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * «Войти через Telegram» for teachers (outside the public OpenAPI, like the webhook).
 * POST starts a sign-in and returns the bot link; GET tells whether the bot confirmed it and, once
 * it did, sets the session cookie. The browser's token lives only in an httpOnly cookie.
 */
const secure = (r: NextRequest) => r.nextUrl.protocol === 'https:';
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

export async function POST(request: NextRequest) {
  const bot = botUsername();
  if (!hasDatabase() || !bot) return json({ code: 'AUTH_NOT_CONFIGURED', message: 'Telegram sign-in is not configured' }, 503);
  try {
    const { start, poll } = await tx((sql) => startLogin(sql, new Date()));
    const res = json({ url: `https://t.me/${bot}?start=${LOGIN_PREFIX}${start}`, expiresInSec: LOGIN_TTL_MS / 1000 });
    res.cookies.set(LOGIN_COOKIE, poll, { httpOnly: true, sameSite: 'lax', secure: secure(request), path: '/api/auth/teacher', maxAge: LOGIN_TTL_MS / 1000 });
    return res;
  } catch (e) {
    if (isApiError(e)) return json({ code: e.code, message: e.message }, e.status);
    // Usually the database: the page shows the code so the owner can tell what to fix.
    console.error('teacher telegram login failed', e instanceof Error ? e.message : e);
    return json({ code: 'INTERNAL', message: 'Something went wrong. Try again.' }, 500);
  }
}

export async function GET(request: NextRequest) {
  const poll = request.cookies.get(LOGIN_COOKIE)?.value;
  if (!hasDatabase() || !poll) return json({ status: 'expired' });
  const result = await tx((sql) => pollLogin(sql, poll, new Date()));
  if (result.status !== 'ok') return json({ status: result.status });
  const res = json({ status: 'ok' });
  res.cookies.set(SESSION_COOKIE, result.session, { httpOnly: true, sameSite: 'lax', secure: secure(request), path: '/', maxAge: SESSION_TTL_MS / 1000 });
  res.cookies.set(LOGIN_COOKIE, '', { path: '/api/auth/teacher', maxAge: 0 });
  return res;
}
