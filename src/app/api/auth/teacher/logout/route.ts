import { NextResponse, type NextRequest } from 'next/server';
import { SESSION_COOKIE } from '@/server/auth';
import { hasDatabase, tx } from '@/server/db';
import { endSession } from '@/server/services/teacher-login';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Ends a Telegram session: the row is deleted, so the cookie is useless even if it was copied. */
export async function POST(request: NextRequest) {
  const session = request.cookies.get(SESSION_COOKIE)?.value;
  if (session && hasDatabase()) await tx((sql) => endSession(sql, session));
  const res = NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
  res.cookies.set(SESSION_COOKIE, '', { path: '/', maxAge: 0 });
  return res;
}
