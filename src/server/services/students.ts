import { createHash, randomBytes } from 'node:crypto';
import { assertStudentRoom } from './plans';
import type { Invite, Note, Profile, Settings, Student } from '@/client/types';
import { checkProfile, defaultSettingsFor } from '@/domain/profile';
import { STATUS_CHANGES, studentStatus, type StatusChange } from '@/domain/student-status';
import type { Sql } from '../db';
import { fail } from '../errors';

/**
 * Students of one teacher. Every query is scoped by teacher_id: an id from another teacher reads
 * as 404, never as 403, so ids cannot be probed.
 */

const INVITE_TTL_MS = 24 * 3_600_000;
const NOTES_MAX = 5000;

interface StudentRow {
  id: string;
  profile: Omit<Profile, 'timezone' | 'dailyLimit' | 'active'>;
  timezone: string;
  daily_limit: number;
  active: boolean;
  settings: Partial<Settings>;
  telegram_id: string | null;
  consent_at: Date | null;
  archived_at: Date | null;
  created_at: Date;
  group_ids: string[];
  invite_expires_at: Date | null;
  linked_at: Date | null;
}

const SELECT = `
  SELECT s.id, s.profile, s.timezone, s.daily_limit, s.active, s.settings, s.telegram_id, s.consent_at,
         s.archived_at, s.created_at, s.linked_at,
         COALESCE((SELECT array_agg(m.group_id ORDER BY m.group_id) FROM learning.group_members m WHERE m.student_id = s.id), '{}') AS group_ids,
         (SELECT max(i.expires_at) FROM learning.invitations i
           WHERE i.student_id = s.id AND i.used_at IS NULL AND i.expires_at > $2) AS invite_expires_at
    FROM learning.students s
   WHERE s.teacher_id = $1`;

export function toStudent(r: StudentRow, now: Date): Student {
  const linked = r.telegram_id !== null;
  const invite = r.invite_expires_at?.toISOString();
  const profile: Profile = { ...r.profile, timezone: r.timezone, dailyLimit: r.daily_limit, active: r.active };
  return {
    id: r.id,
    profile,
    settings: { ...defaultSettingsFor(profile), ...r.settings, ui: profile.ui },
    linked,
    ...(r.consent_at ? { consentAt: r.consent_at.toISOString() } : {}),
    status: studentStatus({ archived: r.archived_at !== null, active: r.active, linked, inviteExpiresAt: invite, now }),
    groupIds: r.group_ids,
    ...(invite && !linked ? { inviteExpiresAt: invite } : {}),
    ...(linked && r.linked_at ? { linkedAt: r.linked_at.toISOString() } : {}),
    createdAt: r.created_at.toISOString(),
  };
}

/** students.profile keeps the Profile without the columns that have their own place (TECH_SPEC). */
function stored(p: Profile) {
  const { timezone, dailyLimit, active, ...profile } = p;
  return { profile, timezone, dailyLimit, active };
}

async function one(sql: Sql, teacherId: string, id: unknown, now: Date, lock = false): Promise<StudentRow> {
  if (typeof id !== 'string' || !UUID.test(id)) throw fail(404, 'NOT_FOUND', 'Student not found');
  const { rows } = await sql.query<StudentRow>(`${SELECT} AND s.id = $3${lock ? ' FOR UPDATE OF s' : ''}`, [teacherId, now, id]);
  if (!rows[0]) throw fail(404, 'NOT_FOUND', 'Student not found');
  return rows[0];
}

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function listStudents(sql: Sql, teacherId: string, now: Date, page: { offset?: number; limit?: number } = {}): Promise<Student[]> {
  const limit = Math.min(Math.max(page.limit ?? 30, 1), 100);
  const offset = Math.max(page.offset ?? 0, 0);
  const { rows } = await sql.query<StudentRow>(`${SELECT} ORDER BY s.created_at DESC, s.id DESC LIMIT $3 OFFSET $4`, [teacherId, now, limit, offset]);
  return rows.map((r) => toStudent(r, now));
}

export async function getStudent(sql: Sql, teacherId: string, id: unknown, now: Date): Promise<Student> {
  return toStudent(await one(sql, teacherId, id, now), now);
}

export async function createStudent(sql: Sql, teacherId: string, body: Profile | undefined, now: Date): Promise<Student> {
  const p = stored(checkProfile(body));
  await assertStudentRoom(sql, teacherId);
  const { rows } = await sql.query<{ id: string }>(
    `INSERT INTO learning.students(teacher_id, profile, timezone, daily_limit, active, settings, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
    [teacherId, p.profile, p.timezone, p.dailyLimit, p.active, { ui: p.profile.ui }, now],
  );
  return getStudent(sql, teacherId, rows[0]!.id, now);
}

export async function updateStudent(sql: Sql, teacherId: string, id: unknown, body: Profile | undefined, now: Date): Promise<Student> {
  const row = await one(sql, teacherId, id, now, true);
  const p = stored(checkProfile(body));
  // An archived profile stays inactive until it is restored with PUT …/status.
  const active = row.archived_at ? false : p.active;
  await sql.query(
    `UPDATE learning.students
        SET profile = $3, timezone = $4, daily_limit = $5, active = $6,
            settings = settings || jsonb_build_object('ui', $7::text),
            status_changed_at = CASE WHEN active <> $6 THEN $8 ELSE status_changed_at END
      WHERE teacher_id = $1 AND id = $2`,
    [teacherId, row.id, p.profile, p.timezone, p.dailyLimit, active, p.profile.ui, now],
  );
  // Pausing closes the Mini App at once (TECH_SPEC: блокировка ученика отзывает сессии).
  if (!active) await sql.query('DELETE FROM learning.sessions WHERE student_id = $1', [row.id]);
  return getStudent(sql, teacherId, row.id, now);
}

export async function setStatus(sql: Sql, teacherId: string, id: unknown, body: { status?: unknown } | undefined, now: Date): Promise<Student> {
  const next = body?.status as StatusChange;
  if (!STATUS_CHANGES.includes(next)) throw fail(422, 'VALIDATION', 'status must be active, paused or archived');
  const row = await one(sql, teacherId, id, now, true);
  // Restoring an archived student takes a place in the plan again.
  if (row.archived_at && next !== 'archived') await assertStudentRoom(sql, teacherId);
  await sql.query(
    `UPDATE learning.students
        SET active = $3, archived_at = CASE WHEN $4 THEN COALESCE(archived_at, $5) ELSE NULL END, status_changed_at = $5
      WHERE teacher_id = $1 AND id = $2`,
    [teacherId, row.id, next === 'active', next === 'archived', now],
  );
  if (next !== 'active') await sql.query('DELETE FROM learning.sessions WHERE student_id = $1', [row.id]);
  // Archiving closes the door: an open invite stops working.
  if (next === 'archived') await sql.query('DELETE FROM learning.invitations WHERE student_id = $1 AND used_at IS NULL', [row.id]);
  return getStudent(sql, teacherId, row.id, now);
}

/** Deletes the student and everything personal (cascade). Typing the id confirms the intent. */
export async function eraseStudent(sql: Sql, teacherId: string, id: unknown, body: { confirmId?: unknown } | undefined, now: Date): Promise<{ ok: true }> {
  const row = await one(sql, teacherId, id, now, true);
  if (body?.confirmId !== row.id) throw fail(422, 'CONFIRM_MISMATCH', 'confirmId must match the student id');
  await sql.query('DELETE FROM learning.students WHERE teacher_id = $1 AND id = $2', [teacherId, row.id]);
  return { ok: true };
}

export function hashToken(token: string): Buffer {
  return createHash('sha256').update(token).digest();
}

/** One-time Telegram link. Only the SHA-256 of the token is stored; a new link revokes the old one. */
export async function inviteStudent(sql: Sql, teacherId: string, id: unknown, bot: string, now: Date): Promise<Invite> {
  const row = await one(sql, teacherId, id, now, true);
  if (row.archived_at) throw fail(409, 'ARCHIVED', 'Restore the profile from the archive first');
  if (row.telegram_id !== null) throw fail(409, 'ALREADY_LINKED', 'This student is already connected to Telegram');
  if (!row.active) throw fail(409, 'INACTIVE', 'Activate the profile first');
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(now.getTime() + INVITE_TTL_MS);
  await sql.query('DELETE FROM learning.invitations WHERE student_id = $1 AND used_at IS NULL', [row.id]);
  await sql.query('INSERT INTO learning.invitations(token_hash, student_id, expires_at) VALUES ($1, $2, $3)', [hashToken(token), row.id, expiresAt]);
  return { url: `https://t.me/${bot}?start=${token}`, expiresAt: expiresAt.toISOString() };
}

export async function getNotes(sql: Sql, teacherId: string, id: unknown, now: Date): Promise<Note> {
  const row = await one(sql, teacherId, id, now);
  const { rows } = await sql.query<{ body: string }>('SELECT body FROM learning.notes WHERE student_id = $1', [row.id]);
  return { text: rows[0]?.body ?? '' };
}

export async function putNotes(sql: Sql, teacherId: string, id: unknown, body: { text?: unknown } | undefined, now: Date): Promise<Note> {
  const row = await one(sql, teacherId, id, now, true);
  if (typeof body?.text !== 'string') throw fail(422, 'VALIDATION', 'text is required');
  if (body.text.length > NOTES_MAX) throw fail(422, 'VALIDATION', `Notes are limited to ${NOTES_MAX} characters`);
  await sql.query(
    'INSERT INTO learning.notes(student_id, body) VALUES ($1, $2) ON CONFLICT (student_id) DO UPDATE SET body = EXCLUDED.body',
    [row.id, body.text],
  );
  return { text: body.text };
}
