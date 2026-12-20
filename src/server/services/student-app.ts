import { randomBytes } from 'node:crypto';
import type { Day, Home, Session, Settings, Stats, Student } from '@/client/types';
import { addDays, isValidTime, localDate } from '@/domain/time';
import type { Sql } from '../db';
import { fail } from '../errors';
import { verifyInitData } from '../telegram/init-data';
import { getStudent, hashToken } from './students';

/**
 * The student's side of the server: Telegram sign-in, the bearer session and the parts of the Mini
 * App that exist on real data at stage T2. Words, lessons, practice and homework are filled by the
 * teacher from stage T3/T4; until then those lists are empty.
 */

export const SESSION_TTL_MS = 60 * 60_000;

export interface StudentPrincipal {
  id: string;
  teacherId: string;
  timezone: string;
  dailyLimit: number;
}

/** POST /auth/telegram: initData → opaque bearer (only its hash is stored). */
export async function login(sql: Sql, body: { initData?: unknown } | undefined, botToken: string, now: Date): Promise<Session> {
  if (!botToken) throw fail(503, 'BOT_NOT_CONFIGURED', 'The Telegram bot is not configured on this server');
  if (typeof body?.initData !== 'string') throw fail(400, 'BAD_JSON', 'initData is required');
  const checked = verifyInitData(body.initData, botToken, now);
  if (!checked.ok) {
    throw checked.reason === 'EXPIRED'
      ? fail(401, 'INIT_DATA_EXPIRED', 'Open the app again from Telegram')
      : fail(401, 'INIT_DATA_INVALID', 'Telegram sign-in could not be verified');
  }
  const { rows } = await sql.query<{ id: string; teacher_id: string; active: boolean; archived_at: Date | null }>(
    'SELECT id, teacher_id, active, archived_at FROM learning.students WHERE telegram_id = $1 FOR UPDATE',
    [checked.user.id],
  );
  const s = rows[0];
  if (!s) throw fail(403, 'NOT_LINKED', 'This Telegram account is not connected to a student profile');
  if (!s.active || s.archived_at) throw fail(403, 'PROFILE_INACTIVE', 'This profile is paused');

  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS);
  // Old sessions of this student are cleaned up on the way.
  await sql.query('DELETE FROM learning.sessions WHERE student_id = $1 AND expires_at <= $2', [s.id, now]);
  await sql.query('INSERT INTO learning.sessions(token_hash, student_id, expires_at) VALUES ($1, $2, $3)', [hashToken(token), s.id, expiresAt]);
  await sql.query('UPDATE learning.students SET last_seen_at = $2 WHERE id = $1', [s.id, now]);
  return { token, expiresAt: expiresAt.toISOString(), student: await getStudent(sql, s.teacher_id, s.id, now) };
}

/** Bearer → student. Paused, archived or unlinked profiles lose access at once. */
export async function authenticate(sql: Sql, authorization: string | null, now: Date): Promise<StudentPrincipal> {
  const token = /^Bearer ([A-Za-z0-9_-]{20,100})$/.exec(authorization ?? '')?.[1];
  if (!token) throw fail(401, 'UNAUTHORIZED', 'Sign in again');
  const { rows } = await sql.query<{ id: string; teacher_id: string; timezone: string; daily_limit: number }>(
    `SELECT s.id, s.teacher_id, s.timezone, s.daily_limit
       FROM learning.sessions x JOIN learning.students s ON s.id = x.student_id
      WHERE x.token_hash = $1 AND x.expires_at > $2 AND s.active AND s.archived_at IS NULL AND s.telegram_id IS NOT NULL`,
    [hashToken(token), now],
  );
  const s = rows[0];
  if (!s) throw fail(401, 'UNAUTHORIZED', 'Sign in again');
  return { id: s.id, teacherId: s.teacher_id, timezone: s.timezone, dailyLimit: s.daily_limit };
}

export async function revokeSessions(sql: Sql, studentId: string): Promise<void> {
  await sql.query('DELETE FROM learning.sessions WHERE student_id = $1', [studentId]);
}

export function me(sql: Sql, p: StudentPrincipal, now: Date): Promise<Student> {
  return getStudent(sql, p.teacherId, p.id, now);
}

export async function putSettings(sql: Sql, p: StudentPrincipal, body: Partial<Settings> | undefined): Promise<Settings> {
  if (!body || typeof body !== 'object') throw fail(400, 'BAD_JSON', 'Body is required');
  const s = body as Settings;
  if (![s.localTime, s.quietStart, s.quietEnd].every((t) => typeof t === 'string' && isValidTime(t))) throw fail(422, 'VALIDATION', 'Times must be HH:mm');
  if (!['uk', 'ru', 'en'].includes(s.ui) || !['auto', 'light', 'dark'].includes(s.theme)) throw fail(422, 'VALIDATION', 'Invalid ui or theme');
  if (![s.reminder, s.autoplay, s.hideExample].every((b) => typeof b === 'boolean')) throw fail(422, 'VALIDATION', 'Invalid flags');
  const settings: Settings = {
    reminder: s.reminder,
    localTime: s.localTime,
    quietStart: s.quietStart,
    quietEnd: s.quietEnd,
    ui: s.ui,
    theme: s.theme,
    autoplay: s.autoplay,
    hideExample: s.hideExample,
  };
  // profile.ui follows the app language (TECH_SPEC: синхронизируй ui с profile.ui).
  await sql.query(`UPDATE learning.students SET settings = $2, profile = profile || jsonb_build_object('ui', $3::text) WHERE id = $1`, [p.id, settings, settings.ui]);
  return settings;
}

/** Statistics over the stored words. Practice history arrives with stage T3; until then counts are zero. */
export async function stats(sql: Sql, p: StudentPrincipal, days: number, now: Date): Promise<Stats> {
  if (!Number.isInteger(days) || days < 1 || days > 365) throw fail(422, 'VALIDATION', 'days must be 1–365');
  const today = localDate(now, p.timezone);
  const from = addDays(today, -(days - 1));
  const { rows } = await sql.query<{ total: number; learned: number }>(
    'SELECT count(*)::int AS total, count(*) FILTER (WHERE stage >= 6)::int AS learned FROM learning.words WHERE student_id = $1',
    [p.id],
  );
  const added = await sql.query<{ day: string; n: number }>(
    `SELECT to_char(created_at AT TIME ZONE $2, 'YYYY-MM-DD') AS day, count(*)::int AS n
       FROM learning.words WHERE student_id = $1 GROUP BY 1`,
    [p.id, p.timezone],
  );
  const addedBy = new Map(added.rows.map((r) => [r.day, r.n]));
  const list: Day[] = [];
  for (let d = from; d <= today; d = addDays(d, 1)) list.push({ date: d, reviewed: 0, added: addedBy.get(d) ?? 0, seconds: 0, qualified: false });
  const r = rows[0] ?? { total: 0, learned: 0 };
  return { total: r.total, learned: r.learned, difficult: 0, streak: 0, bestStreak: 0, sessions: 0, correct: 0, tested: 0, homeworkDone: 0, days: list };
}

export async function home(sql: Sql, p: StudentPrincipal, now: Date): Promise<Home> {
  const { rows } = await sql.query<{ due: number; fresh: number }>(
    `SELECT count(*) FILTER (WHERE stage > 0 AND due_at <= $2)::int AS due, count(*) FILTER (WHERE stage = 0)::int AS fresh
       FROM learning.words WHERE student_id = $1`,
    [p.id, now],
  );
  const due = rows[0]?.due ?? 0;
  const fresh = Math.min(rows[0]?.fresh ?? 0, p.dailyLimit);
  return { student: await me(sql, p, now), stats: await stats(sql, p, 30, now), due, new: fresh, completedToday: 0, target: due + fresh };
}
