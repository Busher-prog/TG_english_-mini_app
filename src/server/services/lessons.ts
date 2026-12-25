import type { Block, Content, Draft, Editor, Lesson, Term } from '@/client/types';
import type { Sql } from '../db';
import { fail } from '../errors';
import { enqueue } from '../outbox';
import { checkTerm, ensureWord, keyOf } from './decks';
import { checkAttachments } from './files';
import { UUID } from './students';

/**
 * Lessons (TECH_SPEC «Публикация», TEACHER_SPEC §7). The teacher edits a draft; students see the
 * last published snapshot. Publishing writes the snapshot, the recipients, the lesson words (missing
 * words are created, existing ones keep their progress) and one notification per student, in one
 * transaction. Assignments of a lesson are made in the assignment builder and point to the lesson.
 */

const BLOCK_KINDS = ['summary', 'takeaways', 'grammar', 'mistakes', 'link'] as const;
const TITLE_MAX = 120;
const BLOCK_MAX = 5000;
const BLOCKS_MAX = 30;
const TERMS_MAX = 200;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const PAGE_MAX = 100;

interface LessonRow {
  id: string;
  draft: Draft;
  version: number;
  published_version: number | null;
  published: Content | null;
  published_at: Date | null;
  updated_at: Date;
}

const COLUMNS = 'id, draft, version, published_version, published, published_at, updated_at';

function toEditor(r: LessonRow): Editor {
  return {
    id: r.id,
    version: r.version,
    ...(r.published_version !== null ? { publishedVersion: r.published_version } : {}),
    draft: r.draft,
    ...(r.published_at ? { publishedAt: r.published_at.toISOString() } : {}),
    updatedAt: r.updated_at.toISOString(),
  };
}

const page = (q: { offset?: number; limit?: number }) => ({ limit: Math.min(Math.max(q.limit ?? 30, 1), PAGE_MAX), offset: Math.max(q.offset ?? 0, 0) });

/** Students of this teacher, without duplicates. A draft may have none yet; publishing needs one. */
async function checkStudents(sql: Sql, teacherId: string, ids: unknown): Promise<string[]> {
  if (!Array.isArray(ids)) throw fail(422, 'VALIDATION', 'studentIds must be an array');
  const unique = [...new Set(ids)];
  if (unique.length > 200) throw fail(422, 'VALIDATION', 'Too many students');
  if (unique.some((x) => typeof x !== 'string' || !UUID.test(x))) throw fail(404, 'NOT_FOUND', 'Student not found');
  if (!unique.length) return [];
  const { rows } = await sql.query<{ id: string }>('SELECT id FROM learning.students WHERE teacher_id = $1 AND id = ANY($2::uuid[])', [teacherId, unique]);
  if (rows.length !== unique.length) throw fail(404, 'NOT_FOUND', 'Student not found');
  return unique as string[];
}

export async function checkDraft(sql: Sql, teacherId: string, d: Partial<Draft> | undefined): Promise<Draft> {
  if (!d || typeof d !== 'object' || !d.content || typeof d.content !== 'object') throw fail(400, 'BAD_JSON', 'Body is required');
  const studentIds = await checkStudents(sql, teacherId, d.studentIds);
  const c = d.content;
  if (typeof c.title !== 'string' || c.title.trim().length > TITLE_MAX) throw fail(422, 'VALIDATION', 'Title is too long');
  if (typeof c.date !== 'string' || !DATE_RE.test(c.date) || Number.isNaN(Date.parse(c.date))) throw fail(422, 'VALIDATION', 'Date must be YYYY-MM-DD');
  if (!Array.isArray(c.blocks) || !Array.isArray(c.terms)) throw fail(422, 'VALIDATION', 'blocks and terms must be arrays');
  if (c.blocks.length > BLOCKS_MAX) throw fail(422, 'VALIDATION', `At most ${BLOCKS_MAX} sections`);
  if (c.homework !== undefined) throw fail(422, 'VALIDATION', 'Lesson assignments are made in the assignment builder (lessonId)');
  const blocks: Block[] = c.blocks.map((b) => {
    if (!b || !BLOCK_KINDS.includes(b.kind)) throw fail(422, 'VALIDATION', 'Unknown section');
    const text = typeof b.text === 'string' ? b.text.trim() : '';
    if (text.length > BLOCK_MAX) throw fail(422, 'VALIDATION', 'A section is too long');
    if (b.kind === 'link') {
      const url = typeof b.url === 'string' ? b.url.trim() : '';
      if (!/^https?:\/\/\S+$/.test(url) || url.length > 2000) throw fail(422, 'VALIDATION', 'A link needs an http(s) address');
      return { kind: b.kind, text: text || url, url };
    }
    return { kind: b.kind, text };
  });
  if (c.terms.length > TERMS_MAX) throw fail(422, 'VALIDATION', `At most ${TERMS_MAX} words`);
  const seen = new Set<string>();
  const terms: Term[] = c.terms.map((t, i) => {
    const clean = checkTerm(t, i + 1);
    const k = keyOf(clean);
    const key = `${k.normalized}\u0000${k.sense}`;
    if (seen.has(key)) throw fail(422, 'DUPLICATE_CARD', `“${clean.en}” is in the list twice`);
    seen.add(key);
    return clean;
  });
  const fileIds = await checkAttachments(sql, { role: 'teacher', teacherId }, c.fileIds ?? []);
  return { studentIds, content: { title: c.title.trim(), date: c.date, blocks, terms, fileIds } };
}

async function lessonRow(sql: Sql, teacherId: string, id: unknown, lock = false): Promise<LessonRow> {
  if (typeof id !== 'string' || !UUID.test(id)) throw fail(404, 'NOT_FOUND', 'Lesson not found');
  const { rows } = await sql.query<LessonRow>(`SELECT ${COLUMNS} FROM learning.lessons WHERE id = $1 AND teacher_id = $2 AND archived_at IS NULL${lock ? ' FOR UPDATE' : ''}`, [
    id,
    teacherId,
  ]);
  if (!rows[0]) throw fail(404, 'NOT_FOUND', 'Lesson not found');
  return rows[0];
}

async function recipientsOf(sql: Sql, lessonId: string): Promise<string[]> {
  const { rows } = await sql.query<{ student_id: string }>('SELECT student_id FROM learning.recipients WHERE lesson_id = $1', [lessonId]);
  return rows.map((r) => r.student_id);
}

/** v1: who gets a lesson is fixed once it is published (personal material goes into a separate lesson). */
async function keepRecipients(sql: Sql, row: LessonRow, ids: string[]): Promise<void> {
  if (row.published_version === null) return;
  const before = await recipientsOf(sql, row.id);
  const same = ids.length === before.length && ids.every((x) => before.includes(x));
  if (!same) throw fail(409, 'RECIPIENTS_LOCKED', 'Students of a published lesson cannot be changed. Create a separate lesson.');
}

export async function listLessons(sql: Sql, teacherId: string, q: { offset?: number; limit?: number; studentId?: string; q?: string; from?: string; to?: string }): Promise<Editor[]> {
  const { limit, offset } = page(q);
  if (q.studentId !== undefined && !UUID.test(q.studentId)) throw fail(404, 'NOT_FOUND', 'Student not found');
  const { rows } = await sql.query<LessonRow>(
    `SELECT ${COLUMNS} FROM learning.lessons l
      WHERE l.teacher_id = $1 AND l.archived_at IS NULL
        AND ($2::uuid IS NULL OR l.draft->'studentIds' ? $2::text OR EXISTS (SELECT 1 FROM learning.recipients r WHERE r.lesson_id = l.id AND r.student_id = $2))
        AND ($3::text IS NULL OR l.draft->'content'->>'title' ILIKE '%' || $3 || '%')
        AND ($4::text IS NULL OR l.draft->'content'->>'date' >= $4)
        AND ($5::text IS NULL OR l.draft->'content'->>'date' <= $5)
      ORDER BY l.draft->'content'->>'date' DESC, l.updated_at DESC, l.id DESC LIMIT $6 OFFSET $7`,
    [teacherId, q.studentId ?? null, q.q?.trim() || null, q.from || null, q.to || null, limit, offset],
  );
  return rows.map(toEditor);
}

export async function createLesson(sql: Sql, teacherId: string, body: Partial<Draft> | undefined, now: Date): Promise<Editor> {
  const draft = await checkDraft(sql, teacherId, body);
  const { rows } = await sql.query<LessonRow>(
    `INSERT INTO learning.lessons(teacher_id, draft, created_at, updated_at) VALUES ($1, $2, $3, $3) RETURNING ${COLUMNS}`,
    [teacherId, draft, now],
  );
  return toEditor(rows[0]!);
}

export async function getLesson(sql: Sql, teacherId: string, id: unknown): Promise<Editor> {
  return toEditor(await lessonRow(sql, teacherId, id));
}

/** PUT with X-Version: an older version means someone saved in between (409 STALE_DRAFT). */
export async function updateLesson(sql: Sql, teacherId: string, id: unknown, version: number | undefined, body: Partial<Draft> | undefined, now: Date): Promise<Editor> {
  const row = await lessonRow(sql, teacherId, id, true);
  if (version === undefined || !Number.isInteger(version)) throw fail(400, 'BAD_REQUEST', 'X-Version header is required');
  if (version !== row.version) throw fail(409, 'STALE_DRAFT', 'The lesson was changed elsewhere. Reload it.');
  const draft = await checkDraft(sql, teacherId, body);
  await keepRecipients(sql, row, draft.studentIds);
  const { rows } = await sql.query<LessonRow>(`UPDATE learning.lessons SET draft = $2, version = version + 1, updated_at = $3 WHERE id = $1 RETURNING ${COLUMNS}`, [
    row.id,
    draft,
    now,
  ]);
  return toEditor(rows[0]!);
}

export async function publishLesson(sql: Sql, teacherId: string, id: unknown, body: { version?: unknown } | undefined, now: Date): Promise<Editor> {
  const row = await lessonRow(sql, teacherId, id, true);
  if (!Number.isInteger(body?.version)) throw fail(422, 'VALIDATION', 'version is required');
  if (body!.version !== row.version) throw fail(409, 'STALE_DRAFT', 'Refresh the lesson before publishing');
  if (row.published_version === row.version) return toEditor(row);

  const draft = await checkDraft(sql, teacherId, row.draft);
  const c = draft.content;
  if (!c.title) throw fail(422, 'VALIDATION', 'Add a title before publishing');
  if (!draft.studentIds.length) throw fail(422, 'NO_RECIPIENTS', 'Choose at least one student');
  await keepRecipients(sql, row, draft.studentIds);
  const { rows: students } = await sql.query<{ id: string; native: string; archived: boolean }>(
    `SELECT id, profile->>'native' AS native, archived_at IS NOT NULL AS archived FROM learning.students WHERE teacher_id = $1 AND id = ANY($2::uuid[])`,
    [teacherId, draft.studentIds],
  );
  if (students.some((s) => s.archived) && row.published_version === null) throw fail(422, 'VALIDATION', 'Archived students cannot get a new lesson');
  if (new Set(students.map((s) => s.native)).size > 1) throw fail(422, 'MIXED_LANGUAGES', 'A shared lesson needs students with the same translation language');

  for (const s of students) {
    await sql.query('INSERT INTO learning.recipients(teacher_id, lesson_id, student_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [teacherId, row.id, s.id]);
    // Words: insert the missing ones, keep progress of existing ones, rebuild only the lesson links.
    const ids: string[] = [];
    for (const t of c.terms) ids.push((await ensureWord(sql, s.id, t, now)).id);
    await sql.query('DELETE FROM learning.lesson_words WHERE lesson_id = $1 AND student_id = $2 AND NOT (word_id = ANY($3::uuid[]))', [row.id, s.id, ids]);
    await sql.query(
      `INSERT INTO learning.lesson_words(lesson_id, student_id, word_id) SELECT $1, $2, x FROM unnest($3::uuid[]) AS x ON CONFLICT DO NOTHING`,
      [row.id, s.id, ids],
    );
    // One message per student and lesson; corrections after the first publication arrive silently.
    if (!s.archived) await enqueue(sql, { studentId: s.id }, `lesson/${row.id}/${s.id}`, { kind: 'lesson', lessonId: row.id }, now);
  }
  const { rows } = await sql.query<LessonRow>(
    `UPDATE learning.lessons SET published = $2, published_version = version, published_at = COALESCE(published_at, $3), updated_at = $3
      WHERE id = $1 RETURNING ${COLUMNS}`,
    [row.id, c, now],
  );
  return toEditor(rows[0]!);
}

// --- The student's view -------------------------------------------------------------------

interface StudentLessonRow {
  id: string;
  published_version: number;
  published: Content;
  word_ids: string[];
  assignment_ids: string[];
}

function toLesson(r: StudentLessonRow): Lesson {
  return {
    id: r.id,
    version: r.published_version,
    content: r.published,
    wordIds: r.word_ids,
    ...(r.assignment_ids[0] ? { assignmentId: r.assignment_ids[0] } : {}),
    assignmentIds: r.assignment_ids,
  };
}

const STUDENT_LESSON = `
  SELECT l.id, l.published_version, l.published,
         COALESCE((SELECT array_agg(lw.word_id) FROM learning.lesson_words lw WHERE lw.lesson_id = l.id AND lw.student_id = r.student_id), '{}') AS word_ids,
         COALESCE((SELECT array_agg(a.id ORDER BY a.assigned_at, a.id) FROM learning.assignments a JOIN learning.works w ON w.id = a.work_id
                    WHERE w.lesson_id = l.id AND a.student_id = r.student_id AND a.revoked_at IS NULL AND (a.opens_at IS NULL OR a.opens_at <= $2)), '{}') AS assignment_ids
    FROM learning.recipients r JOIN learning.lessons l ON l.id = r.lesson_id
   WHERE r.student_id = $1 AND l.published IS NOT NULL AND l.archived_at IS NULL`;

export async function studentLessons(sql: Sql, studentId: string, q: { offset?: number; limit?: number; q?: string; from?: string; to?: string }, now: Date): Promise<Lesson[]> {
  const { limit, offset } = page(q);
  const { rows } = await sql.query<StudentLessonRow>(
    `${STUDENT_LESSON}
       AND ($3::text IS NULL OR l.published->>'title' ILIKE '%' || $3 || '%')
       AND ($4::text IS NULL OR l.published->>'date' >= $4)
       AND ($5::text IS NULL OR l.published->>'date' <= $5)
     ORDER BY l.published->>'date' DESC, l.id DESC LIMIT $6 OFFSET $7`,
    [studentId, now, q.q?.trim() || null, q.from || null, q.to || null, limit, offset],
  );
  return rows.map(toLesson);
}

export async function studentLesson(sql: Sql, studentId: string, id: unknown, now: Date): Promise<Lesson> {
  if (typeof id !== 'string' || !UUID.test(id)) throw fail(404, 'NOT_FOUND', 'Lesson not found');
  const { rows } = await sql.query<StudentLessonRow>(`${STUDENT_LESSON} AND l.id = $3`, [studentId, now, id]);
  if (!rows[0]) throw fail(404, 'NOT_FOUND', 'Lesson not found');
  return toLesson(rows[0]);
}

/** The newest published lesson for Home. */
export async function latestLesson(sql: Sql, studentId: string, now: Date): Promise<Lesson | undefined> {
  return (await studentLessons(sql, studentId, { limit: 1 }, now))[0];
}
