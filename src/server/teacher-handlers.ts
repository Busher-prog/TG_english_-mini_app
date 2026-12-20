import type { OperationId } from '@/client/generated/routes';
import type { Sql } from './db';
import * as groups from './services/groups';
import * as students from './services/students';

export interface TeacherContext {
  sql: Sql;
  teacherId: string;
  now: Date;
  path: Record<string, string>;
  query: Record<string, string>;
  body: unknown;
  botUsername: string;
}

type Handler = (c: TeacherContext) => Promise<unknown>;

const num = (v: string | undefined) => (v === undefined || v === '' ? undefined : Number(v));

/**
 * Teacher operations served from PostgreSQL. Operations not listed here answer 501 until their
 * stage (TEACHER_PLAN.md §4): the cabinet shows them as "coming soon".
 */
export const teacherHandlers: Partial<Record<OperationId, Handler>> = {
  get_teacher_students: (c) => students.listStudents(c.sql, c.teacherId, c.now, { offset: num(c.query.offset), limit: num(c.query.limit) }),
  post_teacher_students: (c) => students.createStudent(c.sql, c.teacherId, c.body as never, c.now),
  get_teacher_students_id: (c) => students.getStudent(c.sql, c.teacherId, c.path.id, c.now),
  put_teacher_students_id: (c) => students.updateStudent(c.sql, c.teacherId, c.path.id, c.body as never, c.now),
  put_teacher_students_id_status: (c) => students.setStatus(c.sql, c.teacherId, c.path.id, c.body as never, c.now),
  post_teacher_students_id_erase: (c) => students.eraseStudent(c.sql, c.teacherId, c.path.id, c.body as never, c.now),
  post_teacher_students_id_invite: (c) => students.inviteStudent(c.sql, c.teacherId, c.path.id, c.botUsername, c.now),
  get_teacher_students_id_notes: (c) => students.getNotes(c.sql, c.teacherId, c.path.id, c.now),
  put_teacher_students_id_notes: (c) => students.putNotes(c.sql, c.teacherId, c.path.id, c.body as never, c.now),
  get_teacher_groups: (c) => groups.listGroups(c.sql, c.teacherId),
  post_teacher_groups: (c) => groups.createGroup(c.sql, c.teacherId, c.body, c.now),
  put_teacher_groups_id: (c) => groups.updateGroup(c.sql, c.teacherId, c.path.id, c.body, c.now),
  delete_teacher_groups_id: (c) => groups.deleteGroup(c.sql, c.teacherId, c.path.id),
};

/** Writes whose response must not be replayed from the idempotency cache. */
export const UNCACHED: ReadonlySet<OperationId> = new Set(['post_teacher_students_id_invite']);
