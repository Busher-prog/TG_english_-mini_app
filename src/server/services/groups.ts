import type { Group } from '@/client/types';
import { checkGroupInput } from '@/domain/profile';
import { GROUP_NAME_MAX } from '@/domain/student-status';
import type { Sql } from '../db';
import { fail } from '../errors';
import { UUID } from './students';

interface GroupRow {
  id: string;
  name: string;
  created_at: Date;
  student_ids: string[];
}

const SELECT = `
  SELECT g.id, g.name, g.created_at,
         COALESCE((SELECT array_agg(m.student_id ORDER BY m.added_at, m.student_id) FROM learning.group_members m WHERE m.group_id = g.id), '{}') AS student_ids
    FROM learning.groups g
   WHERE g.teacher_id = $1`;

const toGroup = (r: GroupRow): Group => ({ id: r.id, name: r.name, studentIds: r.student_ids, createdAt: r.created_at.toISOString() });

export async function listGroups(sql: Sql, teacherId: string): Promise<Group[]> {
  const { rows } = await sql.query<GroupRow>(`${SELECT} ORDER BY lower(g.name), g.id`, [teacherId]);
  return rows.map(toGroup);
}

async function one(sql: Sql, teacherId: string, id: unknown): Promise<GroupRow> {
  if (typeof id !== 'string' || !UUID.test(id)) throw fail(404, 'NOT_FOUND', 'Group not found');
  const { rows } = await sql.query<GroupRow>(`${SELECT} AND g.id = $2`, [teacherId, id]);
  if (!rows[0]) throw fail(404, 'NOT_FOUND', 'Group not found');
  return rows[0];
}

/** Members must be this teacher's students; anything else reads as not found. */
async function checkMembers(sql: Sql, teacherId: string, ids: string[]): Promise<void> {
  if (ids.some((id) => !UUID.test(id))) throw fail(404, 'NOT_FOUND', 'Student not found');
  if (!ids.length) return;
  const { rows } = await sql.query<{ n: number }>('SELECT count(*)::int AS n FROM learning.students WHERE teacher_id = $1 AND id = ANY($2::uuid[])', [teacherId, ids]);
  if (rows[0]!.n !== ids.length) throw fail(404, 'NOT_FOUND', 'Student not found');
}

async function setMembers(sql: Sql, teacherId: string, groupId: string, ids: string[], now: Date): Promise<void> {
  await sql.query('DELETE FROM learning.group_members WHERE group_id = $1 AND NOT (student_id = ANY($2::uuid[]))', [groupId, ids]);
  // Keep the original order of people who stay; newcomers are appended in the given order.
  for (const [i, id] of ids.entries()) {
    await sql.query(
      `INSERT INTO learning.group_members(teacher_id, group_id, student_id, added_at) VALUES ($1, $2, $3, $4)
       ON CONFLICT (group_id, student_id) DO NOTHING`,
      [teacherId, groupId, id, new Date(now.getTime() + i)],
    );
  }
}

function duplicate(e: unknown): never {
  if ((e as { code?: string }).code === '23505') throw fail(409, 'DUPLICATE', 'A group with this name already exists');
  throw e;
}

export async function createGroup(sql: Sql, teacherId: string, body: unknown, now: Date): Promise<Group> {
  const g = checkGroupInput(body as never, GROUP_NAME_MAX);
  await checkMembers(sql, teacherId, g.studentIds);
  const { rows } = await sql
    .query<{ id: string }>('INSERT INTO learning.groups(teacher_id, name, created_at) VALUES ($1, $2, $3) RETURNING id', [teacherId, g.name, now])
    .catch(duplicate);
  await setMembers(sql, teacherId, rows[0]!.id, g.studentIds, now);
  return toGroup(await one(sql, teacherId, rows[0]!.id));
}

export async function updateGroup(sql: Sql, teacherId: string, id: unknown, body: unknown, now: Date): Promise<Group> {
  const current = await one(sql, teacherId, id);
  const g = checkGroupInput(body as never, GROUP_NAME_MAX);
  await checkMembers(sql, teacherId, g.studentIds);
  await sql.query('UPDATE learning.groups SET name = $3 WHERE teacher_id = $1 AND id = $2', [teacherId, current.id, g.name]).catch(duplicate);
  await setMembers(sql, teacherId, current.id, g.studentIds, now);
  return toGroup(await one(sql, teacherId, current.id));
}

export async function deleteGroup(sql: Sql, teacherId: string, id: unknown): Promise<{ ok: true }> {
  const current = await one(sql, teacherId, id);
  await sql.query('DELETE FROM learning.groups WHERE teacher_id = $1 AND id = $2', [teacherId, current.id]);
  return { ok: true };
}
