import { randomBytes } from 'node:crypto';
import { fail } from '../errors';
import type { Sql } from '../db';
import { loadConfig } from './plans';
import { hashToken } from './students';
import type { TeacherIdentity } from './teachers';

/**
 * Teacher sign-in and sign-up with Telegram (no e-mail). The browser starts a login and keeps a
 * poll token in an httpOnly cookie; the bot link carries the start token. The teacher confirms in
 * the bot, then the browser trades its poll token for a session. Tokens are stored as hashes only.
 */

export const LOGIN_PREFIX = 'tlg_';
export const LOGIN_LINK = /^tlg_[A-Za-z0-9_-]{43}$/;
export const LOGIN_TTL_MS = 10 * 60_000;
export const SESSION_TTL_MS = 30 * 24 * 3600_000;
/** Logins any visitor may start per minute across the platform: the endpoint needs no account. */
const STARTS_PER_MINUTE = 120;

const token = () => randomBytes(32).toString('base64url');

export async function startLogin(sql: Sql, now: Date): Promise<{ start: string; poll: string }> {
  const { rows } = await sql.query<{ n: number }>('SELECT count(*)::int AS n FROM learning.teacher_logins WHERE created_at > $1', [new Date(now.getTime() - 60_000)]);
  if (rows[0]!.n >= STARTS_PER_MINUTE) throw fail(429, 'RATE_LIMITED', 'Too many sign-in attempts. Try again in a minute.');
  const start = token();
  const poll = token();
  await sql.query('INSERT INTO learning.teacher_logins(start_hash, poll_hash, created_at, expires_at) VALUES ($1, $2, $3, $4)', [
    hashToken(start),
    hashToken(poll),
    now,
    new Date(now.getTime() + LOGIN_TTL_MS),
  ]);
  return { start, poll };
}

interface LoginRow {
  expires_at: Date;
  confirmed_at: Date | null;
  used_at: Date | null;
  teacher_id: string | null;
}

/** The login a bot link points to, if it can still be confirmed. */
export async function pendingLogin(sql: Sql, start: string, now: Date, lock = false): Promise<LoginRow | null> {
  const { rows } = await sql.query<LoginRow>(`SELECT expires_at, confirmed_at, used_at, teacher_id FROM learning.teacher_logins WHERE start_hash = $1${lock ? ' FOR UPDATE' : ''}`, [hashToken(start)]);
  const row = rows[0];
  return row && !row.confirmed_at && !row.used_at && row.expires_at > now ? row : null;
}

export async function signupOpen(sql: Sql): Promise<boolean> {
  return (await loadConfig(sql)).signupOpen;
}

export interface TgPerson {
  id: number;
  first_name?: string;
  last_name?: string;
  username?: string;
  language_code?: string;
}

/**
 * The bot's «Войти» button: the Telegram account's teacher, created on the first sign-in when
 * sign-up is open. Returns null when sign-up is closed for a new account.
 */
export async function confirmLogin(sql: Sql, start: string, from: TgPerson, locale: string, now: Date): Promise<{ teacherId: string; created: boolean } | 'invalid' | 'closed'> {
  if (!(await pendingLogin(sql, start, now, true))) return 'invalid';
  const username = from.username && /^\w{1,32}$/.test(from.username) ? from.username : null;
  const found = await sql.query<{ id: string }>('UPDATE learning.teachers SET telegram_username = coalesce($2, telegram_username) WHERE telegram_id = $1 RETURNING id', [from.id, username]);
  let teacherId = found.rows[0]?.id;
  let created = false;
  if (!teacherId) {
    if (!(await signupOpen(sql))) return 'closed';
    const name = [from.first_name, from.last_name].filter(Boolean).join(' ').trim().slice(0, 80) || username || 'Teacher';
    const inserted = await sql.query<{ id: string }>(
      `INSERT INTO learning.teachers(id, display_name, telegram_id, telegram_username, bot_locale, created_at)
       VALUES (gen_random_uuid(), $1, $2, $3, $4, $5) RETURNING id`,
      [name, from.id, username, locale, now],
    );
    teacherId = inserted.rows[0]!.id;
    created = true;
  }
  await sql.query('UPDATE learning.teacher_logins SET teacher_id = $2, confirmed_at = $3 WHERE start_hash = $1', [hashToken(start), teacherId, now]);
  return { teacherId, created };
}

/** The browser asks whether the login was confirmed; once it is, it gets a session (one time). */
export async function pollLogin(sql: Sql, poll: string, now: Date): Promise<{ status: 'pending' | 'expired' } | { status: 'ok'; session: string }> {
  const { rows } = await sql.query<LoginRow>('SELECT expires_at, confirmed_at, used_at, teacher_id FROM learning.teacher_logins WHERE poll_hash = $1 FOR UPDATE', [hashToken(poll)]);
  const row = rows[0];
  if (!row || row.used_at || row.expires_at <= now) return { status: 'expired' };
  if (!row.confirmed_at || !row.teacher_id) return { status: 'pending' };
  const session = token();
  await sql.query('UPDATE learning.teacher_logins SET used_at = $2 WHERE poll_hash = $1', [hashToken(poll), now]);
  await sql.query('INSERT INTO learning.teacher_sessions(token_hash, teacher_id, created_at, expires_at) VALUES ($1, $2, $3, $4)', [
    hashToken(session),
    row.teacher_id,
    now,
    new Date(now.getTime() + SESSION_TTL_MS),
  ]);
  return { status: 'ok', session };
}

/** The teacher of a session cookie. Telegram teachers have no e-mail: it is ''. */
export async function sessionTeacher(sql: Sql, session: string, now: Date): Promise<TeacherIdentity | null> {
  if (!/^[A-Za-z0-9_-]{43}$/.test(session)) return null;
  const { rows } = await sql.query<{ id: string; email: string | null }>(
    `SELECT t.id, t.email FROM learning.teacher_sessions s JOIN learning.teachers t ON t.id = s.teacher_id
      WHERE s.token_hash = $1 AND s.expires_at > $2`,
    [hashToken(session), now],
  );
  return rows[0] ? { id: rows[0].id, email: rows[0].email ?? '' } : null;
}

export async function endSession(sql: Sql, session: string): Promise<void> {
  await sql.query('DELETE FROM learning.teacher_sessions WHERE token_hash = $1', [hashToken(session)]);
}

/** Cron: forget finished and expired logins after a day, expired sessions at once. */
export async function tidyLogins(sql: Sql, now: Date): Promise<number> {
  const a = await sql.query('DELETE FROM learning.teacher_logins WHERE expires_at < $1', [new Date(now.getTime() - 24 * 3600_000)]);
  const b = await sql.query('DELETE FROM learning.teacher_sessions WHERE expires_at < $1', [now]);
  return (a.rowCount ?? 0) + (b.rowCount ?? 0);
}
