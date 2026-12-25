import type { Context, Message, Payload, Thread } from '@/client/types';
import type { Sql } from '../db';
import { fail } from '../errors';
import { enqueue } from '../outbox';
import { checkAttachments, type Actor } from './files';
import { UUID } from './students';

/**
 * Questions between a student and their teacher. One thread per question; messages from the Mini
 * App, the cabinet and the teacher's Telegram land in the same thread.
 */

const CATEGORIES = ['vocabulary', 'grammar', 'homework', 'lesson', 'other'] as const;
const TEXT_MAX = 4000;
const PAGE_MAX = 100;

interface ThreadRow {
  id: string;
  student_id: string;
  category: string;
  context: Context | null;
  context_title: string | null;
  messages: { id: string; author: 'student' | 'teacher'; sent_at: string; payload: Payload }[];
}

const SELECT = `
  SELECT th.id, th.student_id, th.category, th.context,
         COALESCE((SELECT json_agg(json_build_object('id', m.id, 'author', m.author, 'sent_at', m.sent_at, 'payload', m.payload) ORDER BY m.sent_at, m.id)
                     FROM learning.messages m WHERE m.thread_id = th.id), '[]') AS messages,
         COALESCE((SELECT max(m.sent_at) FROM learning.messages m WHERE m.thread_id = th.id), th.created_at) AS last_at,
         CASE th.context->>'kind'
           WHEN 'word' THEN (SELECT w.content->>'en' FROM learning.words w WHERE w.id = (th.context->>'id')::uuid)
           WHEN 'lesson' THEN (SELECT COALESCE(l.published->>'title', l.draft->'content'->>'title') FROM learning.lessons l WHERE l.id = (th.context->>'id')::uuid)
           WHEN 'assignment' THEN (SELECT a.content->>'title' FROM learning.assignments a WHERE a.id = (th.context->>'id')::uuid)
         END AS context_title
    FROM learning.threads th`;

function toThread(r: ThreadRow): Thread {
  return {
    id: r.id,
    studentId: r.student_id,
    category: r.category,
    ...(r.context ? { context: { kind: r.context.kind, id: r.context.id } } : {}),
    ...(r.context_title ? { contextTitle: r.context_title } : {}),
    messages: r.messages.map((m) => ({ id: m.id, author: m.author, sentAt: new Date(m.sent_at).toISOString(), payload: m.payload })),
  };
}

function page(q: { offset?: number; limit?: number }) {
  return { limit: Math.min(Math.max(q.limit ?? 30, 1), PAGE_MAX), offset: Math.max(q.offset ?? 0, 0) };
}

/** Text, files or both. Files must be the author's own finished uploads (TECH_SPEC «Отображение моделей»). */
export async function checkPayload(sql: Sql, actor: Actor, payload: Payload | undefined): Promise<Payload> {
  if (!payload || typeof payload !== 'object' || !Array.isArray(payload.fileIds)) throw fail(400, 'BAD_JSON', 'payload.fileIds is required');
  if (payload.text !== undefined && typeof payload.text !== 'string') throw fail(422, 'VALIDATION', 'text must be a string');
  const text = payload.text?.trim() ?? '';
  if (text.length > TEXT_MAX) throw fail(422, 'VALIDATION', `Text is limited to ${TEXT_MAX} characters`);
  const fileIds = await checkAttachments(sql, actor, payload.fileIds);
  if (!text && !fileIds.length) throw fail(422, 'EMPTY', 'Add text or a file');
  return { ...(text ? { text } : {}), fileIds };
}

async function threadById(sql: Sql, id: string): Promise<Thread> {
  const { rows } = await sql.query<ThreadRow>(`${SELECT} WHERE th.id = $1`, [id]);
  return toThread(rows[0]!);
}

// --- Student side ------------------------------------------------------------------------------

export async function studentThreads(sql: Sql, studentId: string, q: { offset?: number; limit?: number }): Promise<Thread[]> {
  const { limit, offset } = page(q);
  const { rows } = await sql.query<ThreadRow>(`${SELECT} WHERE th.student_id = $1 ORDER BY last_at DESC, th.id DESC LIMIT $2 OFFSET $3`, [studentId, limit, offset]);
  return rows.map(toThread);
}

async function contextExists(sql: Sql, studentId: string, ctx: Context, now: Date): Promise<boolean> {
  if (!UUID.test(ctx.id)) return false;
  const query =
    ctx.kind === 'word'
      ? 'SELECT 1 FROM learning.words WHERE student_id = $1 AND id = $2'
      : ctx.kind === 'lesson'
        ? 'SELECT 1 FROM learning.recipients WHERE student_id = $1 AND lesson_id = $2'
        : ctx.kind === 'assignment'
          ? 'SELECT 1 FROM learning.assignments WHERE student_id = $1 AND id = $2 AND revoked_at IS NULL AND (opens_at IS NULL OR opens_at <= $3)'
          : null;
  if (!query) return false;
  return ((await sql.query(query, ctx.kind === 'assignment' ? [studentId, ctx.id, now] : [studentId, ctx.id])).rowCount ?? 0) > 0;
}

async function addMessage(sql: Sql, threadId: string, author: 'student' | 'teacher', payload: Payload, now: Date): Promise<Message> {
  const { rows } = await sql.query<{ id: string }>('INSERT INTO learning.messages(thread_id, author, payload, sent_at) VALUES ($1, $2, $3, $4) RETURNING id', [
    threadId,
    author,
    payload,
    now,
  ]);
  return { id: rows[0]!.id, author, sentAt: now.toISOString(), payload };
}

export async function createThread(
  sql: Sql,
  student: { id: string; teacherId: string },
  body: { category?: unknown; context?: Context; payload?: Payload } | undefined,
  now: Date,
): Promise<Thread> {
  if (!body || typeof body !== 'object') throw fail(400, 'BAD_JSON', 'Body is required');
  if (!CATEGORIES.includes(body.category as never)) throw fail(422, 'VALIDATION', 'Unknown category');
  if (body.context && !(await contextExists(sql, student.id, body.context, now))) throw fail(404, 'NOT_FOUND', 'Context not found');
  const payload = await checkPayload(sql, { role: 'student', studentId: student.id, teacherId: student.teacherId }, body.payload);
  const { rows } = await sql.query<{ id: string }>('INSERT INTO learning.threads(student_id, category, context, created_at) VALUES ($1, $2, $3, $4) RETURNING id', [
    student.id,
    body.category,
    body.context ? { kind: body.context.kind, id: body.context.id } : null,
    now,
  ]);
  const threadId = rows[0]!.id;
  const message = await addMessage(sql, threadId, 'student', payload, now);
  await enqueue(sql, { teacherId: student.teacherId }, `question/${message.id}`, { kind: 'question', threadId, messageId: message.id }, now);
  return threadById(sql, threadId);
}

export async function studentMessage(sql: Sql, student: { id: string; teacherId: string }, threadId: unknown, body: Payload | undefined, now: Date): Promise<Message> {
  if (typeof threadId !== 'string' || !UUID.test(threadId)) throw fail(404, 'NOT_FOUND', 'Question not found');
  const found = await sql.query('SELECT 1 FROM learning.threads WHERE id = $1 AND student_id = $2 FOR UPDATE', [threadId, student.id]);
  if (!found.rowCount) throw fail(404, 'NOT_FOUND', 'Question not found');
  const message = await addMessage(sql, threadId, 'student', await checkPayload(sql, { role: 'student', studentId: student.id, teacherId: student.teacherId }, body), now);
  await enqueue(sql, { teacherId: student.teacherId }, `question/${message.id}`, { kind: 'question', threadId, messageId: message.id }, now);
  return message;
}

// --- Teacher side ------------------------------------------------------------------------------

export async function teacherThreads(sql: Sql, teacherId: string, q: { offset?: number; limit?: number; studentId?: string }): Promise<Thread[]> {
  const { limit, offset } = page(q);
  if (q.studentId !== undefined && !UUID.test(q.studentId)) throw fail(404, 'NOT_FOUND', 'Student not found');
  const { rows } = await sql.query<ThreadRow>(
    `${SELECT} JOIN learning.students s ON s.id = th.student_id
      WHERE s.teacher_id = $1 AND ($2::uuid IS NULL OR s.id = $2)
      ORDER BY last_at DESC, th.id DESC LIMIT $3 OFFSET $4`,
    [teacherId, q.studentId ?? null, limit, offset],
  );
  return rows.map(toThread);
}

/** Thread of one of this teacher's students, locked; 404 for anything else. */
export async function teacherThread(sql: Sql, teacherId: string, threadId: unknown): Promise<{ id: string; studentId: string; firstName: string }> {
  if (typeof threadId !== 'string' || !UUID.test(threadId)) throw fail(404, 'NOT_FOUND', 'Question not found');
  const { rows } = await sql.query<{ id: string; student_id: string; first_name: string | null }>(
    `SELECT th.id, th.student_id, s.profile->>'firstName' AS first_name
       FROM learning.threads th JOIN learning.students s ON s.id = th.student_id
      WHERE th.id = $1 AND s.teacher_id = $2 FOR UPDATE OF th`,
    [threadId, teacherId],
  );
  if (!rows[0]) throw fail(404, 'NOT_FOUND', 'Question not found');
  return { id: rows[0].id, studentId: rows[0].student_id, firstName: rows[0].first_name ?? '' };
}

/** An answer from the cabinet or from the teacher's Telegram. The student gets a notification without the text. */
export async function teacherReply(sql: Sql, teacherId: string, threadId: unknown, body: Payload | undefined, now: Date): Promise<Message> {
  const thread = await teacherThread(sql, teacherId, threadId);
  const message = await addMessage(sql, thread.id, 'teacher', await checkPayload(sql, { role: 'teacher', teacherId }, body), now);
  await enqueue(sql, { studentId: thread.studentId }, `answer/${message.id}`, { kind: 'answer', threadId: thread.id }, now);
  return message;
}
