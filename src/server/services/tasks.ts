import type { TeacherTask } from '@/client/types';
import { DEFAULT_WORKSPACE, checkWorkspace, type Workspace } from '@/domain/workspace';
import type { Sql } from '../db';
import { fail } from '../errors';
import { UUID } from './students';

/** «Мои задачи»: the teacher's own to-do list. Done items stay until deleted; at most 200 kept. */
const TITLE_MAX = 300;
const LIMIT = 200;

interface Row {
  id: string;
  title: string;
  done_at: Date | null;
  created_at: Date;
}
const toTask = (r: Row): TeacherTask => ({ id: r.id, title: r.title, done: r.done_at !== null, ...(r.done_at ? { doneAt: r.done_at.toISOString() } : {}), createdAt: r.created_at.toISOString() });

function title(v: unknown): string {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!s || s.length > TITLE_MAX) throw fail(422, 'VALIDATION', `A task needs 1–${TITLE_MAX} characters`);
  return s;
}

export async function listTasks(sql: Sql, teacherId: string): Promise<TeacherTask[]> {
  // Open first (oldest on top), then done (latest first).
  const { rows } = await sql.query<Row>(
    `SELECT id, title, done_at, created_at FROM learning.teacher_tasks WHERE teacher_id = $1
      ORDER BY done_at IS NOT NULL, CASE WHEN done_at IS NULL THEN created_at END, done_at DESC, id LIMIT ${LIMIT}`,
    [teacherId],
  );
  return rows.map(toTask);
}

export async function createTask(sql: Sql, teacherId: string, body: unknown, now: Date): Promise<TeacherTask> {
  const b = (body ?? {}) as { title?: unknown };
  const { rows: n } = await sql.query<{ n: number }>('SELECT count(*)::int AS n FROM learning.teacher_tasks WHERE teacher_id = $1', [teacherId]);
  if (n[0]!.n >= LIMIT) throw fail(422, 'TOO_MANY', `At most ${LIMIT} tasks: delete done ones`);
  const { rows } = await sql.query<Row>(
    'INSERT INTO learning.teacher_tasks(teacher_id, title, created_at, updated_at) VALUES ($1, $2, $3, $3) RETURNING id, title, done_at, created_at',
    [teacherId, title(b.title), now],
  );
  return toTask(rows[0]!);
}

export async function updateTask(sql: Sql, teacherId: string, id: unknown, body: unknown, now: Date): Promise<TeacherTask> {
  if (typeof id !== 'string' || !UUID.test(id)) throw fail(404, 'NOT_FOUND', 'Task not found');
  const b = (body ?? {}) as { title?: unknown; done?: unknown };
  if (b.done !== undefined && typeof b.done !== 'boolean') throw fail(422, 'VALIDATION', 'done is true or false');
  const { rows } = await sql.query<Row>(
    `UPDATE learning.teacher_tasks SET title = COALESCE($3, title),
            done_at = CASE WHEN $4::boolean IS NULL THEN done_at WHEN $4 THEN COALESCE(done_at, $5) ELSE NULL END, updated_at = $5
      WHERE teacher_id = $1 AND id = $2 RETURNING id, title, done_at, created_at`,
    [teacherId, id, b.title === undefined ? null : title(b.title), b.done ?? null, now],
  );
  if (!rows[0]) throw fail(404, 'NOT_FOUND', 'Task not found');
  return toTask(rows[0]);
}

export async function deleteTask(sql: Sql, teacherId: string, id: unknown): Promise<void> {
  if (typeof id !== 'string' || !UUID.test(id)) throw fail(404, 'NOT_FOUND', 'Task not found');
  const { rowCount } = await sql.query('DELETE FROM learning.teacher_tasks WHERE teacher_id = $1 AND id = $2', [teacherId, id]);
  if (!rowCount) throw fail(404, 'NOT_FOUND', 'Task not found');
}

// --- Workspace layout ---------------------------------------------------------------------------

export async function getWorkspace(sql: Sql, teacherId: string): Promise<Workspace> {
  const { rows } = await sql.query<{ layout: unknown }>('SELECT layout FROM learning.teacher_workspace WHERE teacher_id = $1', [teacherId]);
  if (!rows[0]) return DEFAULT_WORKSPACE;
  try {
    return checkWorkspace(rows[0].layout);
  } catch {
    // A layout from an older schema: start again from the defaults rather than fail the page.
    return DEFAULT_WORKSPACE;
  }
}

export async function putWorkspace(sql: Sql, teacherId: string, body: unknown, now: Date): Promise<Workspace> {
  let w: Workspace;
  try {
    w = checkWorkspace(body);
  } catch (e) {
    throw fail(422, 'VALIDATION', (e as Error).message);
  }
  await sql.query(
    `INSERT INTO learning.teacher_workspace(teacher_id, layout, updated_at) VALUES ($1, $2, $3)
     ON CONFLICT (teacher_id) DO UPDATE SET layout = EXCLUDED.layout, updated_at = EXCLUDED.updated_at`,
    [teacherId, JSON.stringify(w), now],
  );
  return w;
}
