import 'server-only';
import { timingSafeEqual } from 'node:crypto';
import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';
import { getPool, hasDatabase } from './db';
import { fail } from './errors';
import { sessionTeacher } from './services/teacher-login';
import type { TeacherIdentity } from './services/teachers';

export function supabaseUrl(): string {
  return process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || '';
}

export function supabasePublicKey(): string {
  const e = process.env;
  return e.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || e.NEXT_PUBLIC_SUPABASE_ANON_KEY || e.SUPABASE_PUBLISHABLE_KEY || e.SUPABASE_ANON_KEY || '';
}

/** A teacher who signed in with Telegram (httpOnly, 30 days, the token is kept hashed). */
export const SESSION_COOKIE = 'lumi_teacher_session';
/** The browser's half of a Telegram sign-in in progress. */
export const LOGIN_COOKIE = 'lumi_tg_login';

/** Local end-to-end tests sign in with a cookie instead of Supabase. Never active on Vercel. */
export const TEST_AUTH_COOKIE = 'lumi_test_teacher';

function testIdentity(value: string | undefined): TeacherIdentity | null {
  const secret = process.env.LUMI_TEST_AUTH_SECRET;
  if (!secret || process.env.VERCEL === '1' || !value) return null;
  const [id, email, given] = value.split('|');
  if (!id || !email || !given || given.length !== secret.length) return null;
  return timingSafeEqual(Buffer.from(given), Buffer.from(secret)) ? { id, email } : null;
}

/**
 * The signed-in teacher, from the Supabase session cookie. The access token is verified by the
 * Supabase Auth server (getUser), never trusted from the request body.
 * TEACHER_EMAILS, when set, limits who may use the cabinet even if sign-ups are left open.
 * A Telegram session comes first; TEACHER_EMAILS does not apply to it (see signupOpen).
 */
export async function currentTeacher(): Promise<TeacherIdentity> {
  const store = await cookies();
  const test = testIdentity(store.get(TEST_AUTH_COOKIE)?.value);
  if (test) return test;
  const session = store.get(SESSION_COOKIE)?.value;
  if (session && hasDatabase()) {
    const teacher = await sessionTeacher(getPool(), session, new Date());
    if (teacher) return teacher;
  }

  const url = supabaseUrl();
  const key = supabasePublicKey();
  if (!url || !key) throw fail(503, 'AUTH_NOT_CONFIGURED', 'Teacher sign-in is not configured on this server');
  const supabase = createServerClient(url, key, {
    cookies: {
      getAll: () => store.getAll(),
      setAll: (list) => {
        for (const c of list) store.set(c.name, c.value, c.options);
      },
    },
  });
  const { data } = await supabase.auth.getUser();
  const user = data.user;
  if (!user?.email) throw fail(401, 'UNAUTHORIZED', 'Sign in to continue');
  const allowed = (process.env.TEACHER_EMAILS ?? '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  if (allowed.length && !allowed.includes(user.email.toLowerCase())) throw fail(403, 'FORBIDDEN', 'This account has no access to the teacher cabinet');
  return { id: user.id, email: user.email };
}
