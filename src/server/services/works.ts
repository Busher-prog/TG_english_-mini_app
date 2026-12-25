import type { Assign, AssignInput, Assignment, AssignmentStatus, DeckAssignment, Payload, Review, Submission, Task, Work, WorkInput, WorkKind, WorkStudent, WorkUpdate } from '@/client/types';
import type { Sql } from '../db';
import { fail } from '../errors';
import { enqueue } from '../outbox';
import { assignDeck, deckPassed, nameOf, progress, recipients, revokeSending, sendDeck, sendingById, PASS_PERCENT } from './decks';
import { checkAttachments, mimesOf } from './files';
import { UUID } from './students';
import { checkPayload } from './threads';

/**
 * Assignments (TEACHER_SPEC §7). A work is what the teacher made: kind, text, materials, dates,
 * condition. Each student gets their own row in `assignments` with a status:
 * assigned → opened (viewed in the app) → in progress (practising a set) → submitted → returned →
 * accepted. Cards and tests are accepted automatically when the condition is met; written answers,
 * recordings and photos wait in the review queue. Overdue is computed separately.
 */

const KINDS: readonly WorkKind[] = ['cards', 'test', 'text', 'audio', 'file'];
const TITLE_MAX = 120;
const TEXT_MAX = 5000;
const COMMENT_MAX = 2000;
const PAGE_MAX = 100;
const DUE_REMINDER_MS = 24 * 3_600_000;

const isDeckKind = (k: WorkKind) => k === 'cards' || k === 'test';

function date(v: unknown, what: string): Date | null {
  if (v === undefined || v === null || v === '') return null;
  const d = new Date(String(v));
  if (Number.isNaN(d.getTime())) throw fail(422, 'VALIDATION', `${what} must be a date`);
  return d;
}

function text(v: unknown, max: number, what: string): string {
  if (v === undefined || v === null) return '';
  if (typeof v !== 'string') throw fail(422, 'VALIDATION', `${what} must be text`);
  const t = v.trim();
  if (t.length > max) throw fail(422, 'VALIDATION', `${what} is too long`);
  return t;
}

// --- Rows and DTOs -----------------------------------------------------------------------------

interface WorkRow {
  id: string;
  kind: WorkKind;
  title: string;
  instructions: string;
  file_ids: string[];
  deck_id: string | null;
  deck_title: string | null;
  deck_assignment_id: string | null;
  pass_percent: number | null;
  lesson_id: string | null;
  lesson_title: string | null;
  opens_at: Date | null;
  due_at: Date | null;
  group_ids: string[];
  template: boolean;
  created_at: Date;
  revoked_at: Date | null;
}

const WORK = `SELECT w.id, w.kind, w.title, w.instructions, w.file_ids, w.deck_id, d.title AS deck_title, w.deck_assignment_id, w.pass_percent,
                     w.lesson_id, COALESCE(l.published->>'title', l.draft->'content'->>'title') AS lesson_title,
                     w.opens_at, w.due_at, w.group_ids, w.template, w.created_at, w.revoked_at
                FROM learning.works w
                LEFT JOIN learning.decks d ON d.id = w.deck_id
                LEFT JOIN learning.lessons l ON l.id = w.lesson_id`;

interface AssignmentRow {
  id: string;
  student_id: string;
  profile: { firstName: string; lastName?: string };
  content: { title: string; description: string; fileIds: string[] };
  due_at: Date | null;
  opens_at: Date | null;
  state: Assignment['state'];
  assigned_at: Date;
  opened_at: Date | null;
  started_at: Date | null;
  work_id: string | null;
  kind: WorkKind | null;
  deck_assignment_id: string | null;
  pass_percent: number | null;
  lesson_id: string | null;
  lesson_visible: boolean;
  submissions: { id: string; attempt: number; payload: Payload; submitted_at: string; review: Review | null; reviewed_at: string | null }[];
}

const ASSIGNMENT = `
  SELECT a.id, a.student_id, s.profile, a.content, a.due_at, a.opens_at, a.state, a.assigned_at, a.opened_at, a.started_at,
         a.work_id, w.kind, w.deck_assignment_id, w.pass_percent, w.lesson_id,
         EXISTS (SELECT 1 FROM learning.recipients r JOIN learning.lessons l ON l.id = r.lesson_id
                  WHERE r.lesson_id = w.lesson_id AND r.student_id = a.student_id AND l.published IS NOT NULL) AS lesson_visible,
         COALESCE((SELECT json_agg(json_build_object('id', sb.id, 'attempt', sb.attempt, 'payload', sb.payload, 'submitted_at', sb.submitted_at,
                                                     'review', sb.review, 'reviewed_at', sb.reviewed_at) ORDER BY sb.attempt)
                     FROM learning.submissions sb WHERE sb.assignment_id = a.id), '[]') AS submissions
    FROM learning.assignments a
    JOIN learning.students s ON s.id = a.student_id
    LEFT JOIN learning.works w ON w.id = a.work_id`;

type Progress = Awaited<ReturnType<typeof progress>>[number];

function statusOf(r: { state: Assignment['state']; opened_at: Date | null; started_at: Date | null }, deck?: { practiced: number; best: number | null }, passed = false): AssignmentStatus {
  if (r.state === 'checked' || passed) return 'accepted';
  if (r.state === 'returned') return 'returned';
  if (r.state === 'submitted') return 'submitted';
  if (r.started_at || (deck && (deck.practiced > 0 || deck.best !== null))) return 'in_progress';
  if (r.opened_at) return 'opened';
  return 'assigned';
}

async function deckProgress(sql: Sql, rows: { deck_assignment_id: string | null }[]): Promise<Map<string, Progress>> {
  const ids = [...new Set(rows.map((r) => r.deck_assignment_id).filter((x): x is string => Boolean(x)))];
  const list = await progress(sql, ids);
  return new Map(list.map((p) => [`${p.assignment_id}/${p.student_id}`, p]));
}

function toAssignment(r: AssignmentRow, deck: Map<string, Progress>, now: Date, forTeacher: boolean): Assignment {
  const kind = r.kind ?? 'text';
  const p = r.deck_assignment_id ? deck.get(`${r.deck_assignment_id}/${r.student_id}`) : undefined;
  const passed = r.deck_assignment_id ? deckPassed(kind === 'test' ? 'test' : 'practice', r.pass_percent ?? PASS_PERCENT, p) : false;
  const state = passed && r.state === 'todo' ? 'checked' : r.state;
  const task: Task = { title: r.content.title, description: r.content.description ?? '', fileIds: r.content.fileIds ?? [], ...(r.due_at ? { dueAt: r.due_at.toISOString() } : {}) };
  return {
    id: r.id,
    studentId: r.student_id,
    ...(r.lesson_id && (forTeacher || r.lesson_visible) ? { lessonId: r.lesson_id } : {}),
    task,
    state,
    overdue: (state === 'todo' || state === 'returned') && r.due_at !== null && r.due_at < now,
    submissions: r.submissions.map(
      (s): Submission => ({
        id: s.id,
        attempt: s.attempt,
        payload: s.payload,
        submittedAt: new Date(s.submitted_at).toISOString(),
        ...(s.review ? { review: s.review } : {}),
        ...(s.reviewed_at ? { reviewedAt: new Date(s.reviewed_at).toISOString() } : {}),
      }),
    ),
    kind,
    status: statusOf(r, p, passed),
    ...(r.work_id ? { workId: r.work_id } : {}),
    ...(r.deck_assignment_id ? { deckId: r.deck_assignment_id } : {}),
    ...(kind === 'test' ? { passPercent: r.pass_percent ?? PASS_PERCENT } : {}),
    ...(p ? { practiced: p.practiced, total: p.total, ...(p.best !== null ? { bestScore: p.best } : {}) } : {}),
    assignedAt: r.assigned_at.toISOString(),
    ...(r.opened_at ? { openedAt: r.opened_at.toISOString() } : {}),
  };
}

function toWork(w: WorkRow, rows: AssignmentRow[], deck: Map<string, Progress>, now: Date): Work {
  const students = rows.map((r): WorkStudent => {
    const a = toAssignment(r, deck, now, true);
    const last = a.submissions.at(-1);
    return {
      studentId: r.student_id,
      name: nameOf(r.profile),
      assignmentId: r.id,
      status: a.status!,
      overdue: a.overdue,
      ...(a.openedAt ? { openedAt: a.openedAt } : {}),
      ...(last ? { submittedAt: last.submittedAt } : {}),
      attempts: a.submissions.length,
      ...(a.total !== undefined ? { practiced: a.practiced!, total: a.total } : {}),
      ...(a.bestScore !== undefined ? { bestScore: a.bestScore } : {}),
    };
  });
  return {
    id: w.id,
    kind: w.kind,
    title: w.title,
    instructions: w.instructions,
    fileIds: w.file_ids,
    ...(w.deck_id ? { deckId: w.deck_id } : {}),
    ...(w.deck_title ? { deckTitle: w.deck_title } : {}),
    ...(w.deck_assignment_id ? { deckAssignmentId: w.deck_assignment_id } : {}),
    ...(w.kind === 'test' ? { passPercent: w.pass_percent ?? PASS_PERCENT } : {}),
    ...(w.lesson_id ? { lessonId: w.lesson_id } : {}),
    ...(w.lesson_title ? { lessonTitle: w.lesson_title } : {}),
    ...(w.opens_at ? { opensAt: w.opens_at.toISOString() } : {}),
    ...(w.due_at ? { dueAt: w.due_at.toISOString() } : {}),
    groupIds: w.group_ids,
    template: w.template,
    createdAt: w.created_at.toISOString(),
    ...(w.revoked_at ? { revokedAt: w.revoked_at.toISOString() } : {}),
    students: students.sort((a, b) => a.name.localeCompare(b.name)),
    toReview: students.filter((s) => s.status === 'submitted').length,
  };
}

async function worksWithRows(sql: Sql, works: WorkRow[], now: Date): Promise<Work[]> {
  if (!works.length) return [];
  const { rows } = await sql.query<AssignmentRow>(`${ASSIGNMENT} WHERE a.work_id = ANY($1::uuid[]) AND a.revoked_at IS NULL ORDER BY a.assigned_at, a.id`, [works.map((w) => w.id)]);
  const deck = await deckProgress(sql, rows);
  return works.map((w) =>
    toWork(
      w,
      rows.filter((r) => r.work_id === w.id),
      deck,
      now,
    ),
  );
}

async function workRow(sql: Sql, teacherId: string, id: unknown, lock = false): Promise<WorkRow> {
  if (typeof id !== 'string' || !UUID.test(id)) throw fail(404, 'NOT_FOUND', 'Assignment not found');
  if (lock) await sql.query('SELECT 1 FROM learning.works WHERE id = $1 AND teacher_id = $2 FOR UPDATE', [id, teacherId]);
  const { rows } = await sql.query<WorkRow>(`${WORK} WHERE w.id = $1 AND w.teacher_id = $2`, [id, teacherId]);
  if (!rows[0]) throw fail(404, 'NOT_FOUND', 'Assignment not found');
  return rows[0];
}

// --- Teacher: works ---------------------------------------------------------------------------

interface CheckedWork {
  kind: WorkKind;
  title: string;
  instructions: string;
  fileIds: string[];
  deckId: string | null;
  passPercent: number | null;
  lessonId: string | null;
  opensAt: Date | null;
  dueAt: Date | null;
}

async function checkWork(sql: Sql, teacherId: string, body: Partial<WorkInput> | undefined, now: Date, template: boolean): Promise<CheckedWork> {
  if (!body || typeof body !== 'object') throw fail(400, 'BAD_JSON', 'Body is required');
  if (!KINDS.includes(body.kind as WorkKind)) throw fail(422, 'VALIDATION', 'Unknown kind of assignment');
  const kind = body.kind as WorkKind;
  const title = text(body.title, TITLE_MAX, 'Title');
  if (!title) throw fail(422, 'VALIDATION', 'Title is required');
  const instructions = text(body.instructions, TEXT_MAX, 'Instructions');
  if (!isDeckKind(kind) && !instructions) throw fail(422, 'VALIDATION', 'Describe what to do');
  const fileIds = await checkAttachments(sql, { role: 'teacher', teacherId }, body.fileIds ?? []);
  let deckId: string | null = null;
  if (isDeckKind(kind)) {
    if (typeof body.deckId !== 'string' || !UUID.test(body.deckId)) throw fail(422, 'VALIDATION', 'Choose a set of cards');
    const found = await sql.query('SELECT 1 FROM learning.decks WHERE id = $1 AND teacher_id = $2 AND archived_at IS NULL', [body.deckId, teacherId]);
    if (!found.rowCount) throw fail(404, 'NOT_FOUND', 'Set not found');
    deckId = body.deckId;
  }
  let passPercent: number | null = null;
  if (kind === 'test') {
    passPercent = body.passPercent === undefined ? PASS_PERCENT : Number(body.passPercent);
    if (!Number.isInteger(passPercent) || passPercent < 1 || passPercent > 100) throw fail(422, 'VALIDATION', 'The pass threshold is 1–100%');
  }
  let lessonId: string | null = null;
  if (body.lessonId !== undefined) {
    if (typeof body.lessonId !== 'string' || !UUID.test(body.lessonId)) throw fail(404, 'NOT_FOUND', 'Lesson not found');
    const found = await sql.query('SELECT 1 FROM learning.lessons WHERE id = $1 AND teacher_id = $2 AND archived_at IS NULL', [body.lessonId, teacherId]);
    if (!found.rowCount) throw fail(404, 'NOT_FOUND', 'Lesson not found');
    lessonId = body.lessonId;
  }
  const opensAt = template ? null : date(body.opensAt, 'Opening date');
  const dueAt = template ? null : date(body.dueAt, 'Due date');
  if (dueAt && dueAt.getTime() < now.getTime() - 60_000) throw fail(422, 'VALIDATION', 'The due date is in the past');
  if (dueAt && opensAt && dueAt <= opensAt) throw fail(422, 'VALIDATION', 'The due date must be after the opening date');
  return { kind, title, instructions, fileIds, deckId, passPercent, lessonId, opensAt: opensAt && opensAt > now ? opensAt : null, dueAt };
}

/** One reminder 24 hours before the due date, if that moment is still ahead and after the opening. */
async function planDue(sql: Sql, assignmentId: string, studentId: string, dueAt: Date | null, opensAt: Date | null, now: Date): Promise<void> {
  const at = dueAt ? new Date(dueAt.getTime() - DUE_REMINDER_MS) : null;
  if (!at || at <= now || (opensAt && at <= opensAt)) {
    await sql.query(`DELETE FROM learning.outbox WHERE dedup = $1 AND sent_at IS NULL`, [`due/${assignmentId}`]);
    return;
  }
  await sql.query(
    `INSERT INTO learning.outbox(student_id, dedup, event, run_at) VALUES ($1, $2, $3, $4)
     ON CONFLICT (dedup) DO UPDATE SET run_at = EXCLUDED.run_at, attempts = 0 WHERE learning.outbox.sent_at IS NULL`,
    [studentId, `due/${assignmentId}`, { kind: 'due', assignmentId }, at],
  );
}

export async function createWork(sql: Sql, teacherId: string, body: Partial<WorkInput> | undefined, now: Date): Promise<Work> {
  const template = body?.template === true;
  const w = await checkWork(sql, teacherId, body, now, template);
  let deckAssignmentId: string | null = null;
  let studentIds: string[] = [];
  let groupIds: string[] = [];
  if (!template) {
    if (w.deckId) {
      const mode = w.kind === 'test' ? 'test' : 'practice';
      const sent = await sendDeck(sql, teacherId, w.deckId, { studentIds: body!.studentIds, groupIds: body!.groupIds, mode, ...(w.dueAt ? { dueAt: w.dueAt.toISOString() } : {}) }, now, {
        opensAt: w.opensAt,
        ...(w.passPercent ? { passPercent: w.passPercent } : {}),
      });
      deckAssignmentId = sent.assignmentId;
      studentIds = sent.studentIds;
      groupIds = Array.isArray(body!.groupIds) ? [...new Set(body!.groupIds)] : [];
    } else {
      const r = await recipients(sql, teacherId, body, now);
      if (!r.students.length) throw fail(422, 'NO_RECIPIENTS', 'Choose at least one student or a group with students');
      studentIds = r.students.map((s) => s.id);
      groupIds = r.groupIds;
    }
  }
  const { rows } = await sql.query<{ id: string }>(
    `INSERT INTO learning.works(teacher_id, kind, title, instructions, file_ids, deck_id, deck_assignment_id, pass_percent, lesson_id, opens_at, due_at, group_ids, template, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $14) RETURNING id`,
    [teacherId, w.kind, w.title, w.instructions, w.fileIds, w.deckId, deckAssignmentId, w.passPercent, w.lessonId, w.opensAt, w.dueAt, groupIds, template, now],
  );
  const workId = rows[0]!.id;
  const content = { title: w.title, description: w.instructions, fileIds: w.fileIds };
  for (const studentId of studentIds) {
    const { rows: a } = await sql.query<{ id: string }>(
      `INSERT INTO learning.assignments(student_id, content, due_at, opens_at, assigned_at, work_id) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [studentId, content, w.dueAt, w.opensAt, now, workId],
    );
    const assignmentId = a[0]!.id;
    // A set already brings its own message with a link to it.
    if (!w.deckId) await enqueue(sql, { studentId }, `work/${assignmentId}`, { kind: 'work', assignmentId }, w.opensAt ?? now);
    await planDue(sql, assignmentId, studentId, w.dueAt, w.opensAt, now);
  }
  return getWork(sql, teacherId, workId, now);
}

export async function listWorks(sql: Sql, teacherId: string, q: { q?: string; view?: string }, now: Date): Promise<Work[]> {
  const view = q.view ?? 'active';
  if (!['active', 'templates', 'archived'].includes(view)) throw fail(422, 'VALIDATION', 'Unknown view');
  const { rows } = await sql.query<WorkRow>(
    `${WORK} WHERE w.teacher_id = $1
       AND ${view === 'templates' ? 'w.template AND w.revoked_at IS NULL' : view === 'archived' ? 'w.revoked_at IS NOT NULL' : 'NOT w.template AND w.revoked_at IS NULL'}
       AND ($2::text IS NULL OR w.title ILIKE '%' || $2 || '%')
     ORDER BY w.created_at DESC, w.id DESC LIMIT 200`,
    [teacherId, q.q?.trim() || null],
  );
  return worksWithRows(sql, rows, now);
}

export async function getWork(sql: Sql, teacherId: string, id: unknown, now: Date): Promise<Work> {
  return (await worksWithRows(sql, [await workRow(sql, teacherId, id)], now))[0]!;
}

/** Text, materials and the due date; kind, set and recipients stay. Every student's copy follows. */
export async function updateWork(sql: Sql, teacherId: string, id: unknown, body: Partial<WorkUpdate> | undefined, now: Date): Promise<Work> {
  const w = await workRow(sql, teacherId, id, true);
  if (w.revoked_at) throw fail(409, 'WORK_REVOKED', 'This assignment was withdrawn');
  if (!body || typeof body !== 'object') throw fail(400, 'BAD_JSON', 'Body is required');
  const title = text(body.title, TITLE_MAX, 'Title');
  if (!title) throw fail(422, 'VALIDATION', 'Title is required');
  const instructions = text(body.instructions, TEXT_MAX, 'Instructions');
  if (!isDeckKind(w.kind) && !instructions) throw fail(422, 'VALIDATION', 'Describe what to do');
  const fileIds = await checkAttachments(sql, { role: 'teacher', teacherId }, body.fileIds ?? []);
  const dueAt = w.template ? null : date(body.dueAt, 'Due date');
  if (dueAt && w.due_at?.getTime() !== dueAt.getTime() && dueAt.getTime() < now.getTime() - 60_000) throw fail(422, 'VALIDATION', 'The due date is in the past');
  if (dueAt && w.opens_at && dueAt <= w.opens_at) throw fail(422, 'VALIDATION', 'The due date must be after the opening date');
  await sql.query('UPDATE learning.works SET title = $2, instructions = $3, file_ids = $4, due_at = $5, updated_at = $6 WHERE id = $1', [w.id, title, instructions, fileIds, dueAt, now]);
  const { rows } = await sql.query<{ id: string; student_id: string; opens_at: Date | null }>(
    `UPDATE learning.assignments SET content = $2, due_at = $3 WHERE work_id = $1 AND revoked_at IS NULL RETURNING id, student_id, opens_at`,
    [w.id, { title, description: instructions, fileIds }, dueAt],
  );
  for (const r of rows) await planDue(sql, r.id, r.student_id, dueAt, r.opens_at, now);
  if (w.deck_assignment_id) await sql.query('UPDATE learning.deck_assignments SET due_at = $2 WHERE id = $1', [w.deck_assignment_id, dueAt]);
  return getWork(sql, teacherId, w.id, now);
}

/** Withdraws an assignment (or deletes a template). Rows with submitted attempts stay as history. */
export async function revokeWork(sql: Sql, teacherId: string, id: unknown, now: Date): Promise<{ ok: true }> {
  const w = await workRow(sql, teacherId, id, true);
  if (w.revoked_at) return { ok: true };
  await sql.query('UPDATE learning.works SET revoked_at = $2 WHERE id = $1', [w.id, now]);
  await sql.query(
    `UPDATE learning.assignments a SET revoked_at = $2 WHERE a.work_id = $1 AND a.revoked_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM learning.submissions sb WHERE sb.assignment_id = a.id)`,
    [w.id, now],
  );
  if (w.deck_assignment_id) await revokeSending(sql, teacherId, w.deck_assignment_id, now);
  return { ok: true };
}

/**
 * Sending a set from the card library. Practice and test sendings are assignments too, so they
 * show up in «Задания» with statuses; a dictionary sending only adds words.
 */
export async function assignDeckFromLibrary(sql: Sql, teacherId: string, deckId: unknown, body: Partial<AssignInput> | undefined, now: Date): Promise<DeckAssignment> {
  if (!body || typeof body !== 'object' || body.mode === 'dictionary' || (body.mode !== 'practice' && body.mode !== 'test')) {
    return assignDeck(sql, teacherId, deckId, body, now);
  }
  if (typeof deckId !== 'string' || !UUID.test(deckId)) throw fail(404, 'NOT_FOUND', 'Set not found');
  const { rows } = await sql.query<{ title: string }>('SELECT title FROM learning.decks WHERE id = $1 AND teacher_id = $2 AND archived_at IS NULL', [deckId, teacherId]);
  if (!rows[0]) throw fail(404, 'NOT_FOUND', 'Set not found');
  const work = await createWork(
    sql,
    teacherId,
    {
      kind: body.mode === 'test' ? 'test' : 'cards',
      title: rows[0].title,
      fileIds: [],
      deckId,
      studentIds: body.studentIds ?? [],
      groupIds: body.groupIds ?? [],
      ...(body.dueAt ? { dueAt: body.dueAt } : {}),
    },
    now,
  );
  return sendingById(sql, teacherId, work.deckAssignmentId!);
}

// --- Teacher: per-student rows and review ----------------------------------------------------

export async function teacherAssignments(
  sql: Sql,
  teacherId: string,
  q: { offset?: number; limit?: number; studentId?: string; workId?: string; lessonId?: string; state?: string },
  now: Date,
): Promise<Assignment[]> {
  const limit = Math.min(Math.max(q.limit ?? 30, 1), PAGE_MAX);
  const offset = Math.max(q.offset ?? 0, 0);
  for (const [k, v] of [
    ['Student', q.studentId],
    ['Assignment', q.workId],
    ['Lesson', q.lessonId],
  ] as const) {
    if (v !== undefined && !UUID.test(v)) throw fail(404, 'NOT_FOUND', `${k} not found`);
  }
  if (q.state !== undefined && !['todo', 'submitted', 'returned', 'checked'].includes(q.state)) throw fail(422, 'VALIDATION', 'Unknown state');
  const { rows } = await sql.query<AssignmentRow>(
    `${ASSIGNMENT}
      WHERE s.teacher_id = $1 AND a.revoked_at IS NULL
        AND ($2::uuid IS NULL OR a.student_id = $2) AND ($3::uuid IS NULL OR a.work_id = $3)
        AND ($4::uuid IS NULL OR w.lesson_id = $4) AND ($5::text IS NULL OR a.state = $5)
      ORDER BY ${q.state === 'submitted' ? 'a.state_changed_at ASC, a.id' : 'a.assigned_at DESC, a.id DESC'} LIMIT $6 OFFSET $7`,
    [teacherId, q.studentId ?? null, q.workId ?? null, q.lessonId ?? null, q.state ?? null, limit, offset],
  );
  const deck = await deckProgress(sql, rows);
  return rows.map((r) => toAssignment(r, deck, now, true));
}

/** The old single-step form (studentIds + task): a written assignment. */
export async function assignTask(sql: Sql, teacherId: string, body: Partial<Assign> | undefined, now: Date): Promise<Assignment[]> {
  if (!body || typeof body !== 'object' || !body.task) throw fail(400, 'BAD_JSON', 'Body is required');
  const work = await createWork(
    sql,
    teacherId,
    { kind: 'text', title: body.task.title, instructions: body.task.description, fileIds: body.task.fileIds ?? [], studentIds: body.studentIds ?? [], groupIds: [], ...(body.task.dueAt ? { dueAt: body.task.dueAt } : {}) },
    now,
  );
  return teacherAssignments(sql, teacherId, { workId: work.id, limit: 100 }, now);
}

export async function review(sql: Sql, teacherId: string, submissionId: unknown, body: Partial<Review> | undefined, now: Date): Promise<Submission> {
  if (typeof submissionId !== 'string' || !UUID.test(submissionId)) throw fail(404, 'NOT_FOUND', 'Submission not found');
  const { rows } = await sql.query<{ assignment_id: string; student_id: string; attempt: number; state: string; last: number }>(
    `SELECT sb.assignment_id, a.student_id, sb.attempt, a.state,
            (SELECT max(x.attempt) FROM learning.submissions x WHERE x.assignment_id = a.id) AS last
       FROM learning.submissions sb JOIN learning.assignments a ON a.id = sb.assignment_id JOIN learning.students s ON s.id = a.student_id
      WHERE sb.id = $1 AND s.teacher_id = $2 FOR UPDATE OF a`,
    [submissionId, teacherId],
  );
  const r = rows[0];
  if (!r) throw fail(404, 'NOT_FOUND', 'Submission not found');
  if (r.attempt !== r.last || r.state !== 'submitted') throw fail(409, 'NOT_REVIEWABLE', 'Only the latest submitted attempt can be reviewed');
  if (!body || (body.decision !== 'checked' && body.decision !== 'returned')) throw fail(422, 'VALIDATION', 'decision must be checked or returned');
  const comment = text(body.comment, COMMENT_MAX, 'Comment');
  const grade = text(body.grade, 20, 'Grade');
  if (body.decision === 'returned' && !comment) throw fail(422, 'VALIDATION', 'Explain what to fix when returning the work');
  const result: Review = { decision: body.decision, ...(comment ? { comment } : {}), ...(grade ? { grade } : {}) };
  const { rows: saved } = await sql.query<{ id: string; attempt: number; payload: Payload; submitted_at: Date }>(
    'UPDATE learning.submissions SET review = $2, reviewed_at = $3 WHERE id = $1 RETURNING id, attempt, payload, submitted_at',
    [submissionId, result, now],
  );
  await sql.query('UPDATE learning.assignments SET state = $2, state_changed_at = $3 WHERE id = $1', [r.assignment_id, body.decision, now]);
  await enqueue(sql, { studentId: r.student_id }, `review/${submissionId}`, { kind: 'review', assignmentId: r.assignment_id, decision: body.decision }, now);
  const s = saved[0]!;
  return { id: s.id, attempt: s.attempt, payload: s.payload, submittedAt: s.submitted_at.toISOString(), review: result, reviewedAt: now.toISOString() };
}

// --- The student's side -----------------------------------------------------------------------

const VISIBLE = 'a.revoked_at IS NULL AND (a.opens_at IS NULL OR a.opens_at <= $2)';

export async function studentAssignments(sql: Sql, studentId: string, q: { offset?: number; limit?: number }, now: Date): Promise<Assignment[]> {
  const limit = Math.min(Math.max(q.limit ?? 30, 1), PAGE_MAX);
  const offset = Math.max(q.offset ?? 0, 0);
  const { rows } = await sql.query<AssignmentRow>(`${ASSIGNMENT} WHERE a.student_id = $1 AND ${VISIBLE} ORDER BY a.assigned_at DESC, a.id DESC LIMIT $3 OFFSET $4`, [
    studentId,
    now,
    limit,
    offset,
  ]);
  const deck = await deckProgress(sql, rows);
  return rows.map((r) => toAssignment(r, deck, now, false));
}

export async function studentAssignment(sql: Sql, studentId: string, id: unknown, now: Date): Promise<Assignment> {
  if (typeof id !== 'string' || !UUID.test(id)) throw fail(404, 'NOT_FOUND', 'Assignment not found');
  const { rows } = await sql.query<AssignmentRow>(`${ASSIGNMENT} WHERE a.student_id = $1 AND ${VISIBLE} AND a.id = $3`, [studentId, now, id]);
  if (!rows[0]) throw fail(404, 'NOT_FOUND', 'Assignment not found');
  return toAssignment(rows[0], await deckProgress(sql, rows), now, false);
}

/** The student opened the assignment in the app (a delivered message is not a view). */
export async function openAssignment(sql: Sql, studentId: string, id: unknown, now: Date): Promise<{ ok: true }> {
  if (typeof id !== 'string' || !UUID.test(id)) throw fail(404, 'NOT_FOUND', 'Assignment not found');
  const { rowCount } = await sql.query(`UPDATE learning.assignments a SET opened_at = COALESCE(a.opened_at, $3) WHERE a.student_id = $1 AND ${VISIBLE} AND a.id = $4`, [
    studentId,
    now,
    now,
    id,
  ]);
  if (!rowCount) throw fail(404, 'NOT_FOUND', 'Assignment not found');
  return { ok: true };
}

export async function submit(sql: Sql, student: { id: string; teacherId: string }, id: unknown, body: Payload | undefined, now: Date): Promise<Submission> {
  if (typeof id !== 'string' || !UUID.test(id)) throw fail(404, 'NOT_FOUND', 'Assignment not found');
  const { rows } = await sql.query<{ id: string; state: string; kind: WorkKind | null }>(
    `SELECT a.id, a.state, w.kind FROM learning.assignments a LEFT JOIN learning.works w ON w.id = a.work_id
      WHERE a.student_id = $1 AND ${VISIBLE} AND a.id = $3 FOR UPDATE OF a`,
    [student.id, now, id],
  );
  const a = rows[0];
  if (!a) throw fail(404, 'NOT_FOUND', 'Assignment not found');
  if (a.kind === 'cards' || a.kind === 'test') throw fail(409, 'AUTO_CHECKED', 'This assignment is checked automatically: practise the set');
  if (a.state !== 'todo' && a.state !== 'returned') throw fail(409, 'ALREADY_SUBMITTED', 'This work is already submitted');
  const payload = await checkPayload(sql, { role: 'student', studentId: student.id, teacherId: student.teacherId }, body);
  const mimes = await mimesOf(sql, payload.fileIds);
  if (a.kind === 'audio' && !mimes.some((m) => m.startsWith('audio/'))) throw fail(422, 'AUDIO_REQUIRED', 'Record or attach audio');
  if (a.kind === 'file' && !mimes.some((m) => m.startsWith('image/') || m === 'application/pdf')) throw fail(422, 'FILE_REQUIRED', 'Attach a photo or a PDF');
  const { rows: saved } = await sql.query<{ id: string; attempt: number }>(
    `INSERT INTO learning.submissions(assignment_id, attempt, payload, submitted_at)
     VALUES ($1, COALESCE((SELECT max(attempt) FROM learning.submissions WHERE assignment_id = $1), 0) + 1, $2, $3) RETURNING id, attempt`,
    [a.id, payload, now],
  );
  await sql.query(`UPDATE learning.assignments SET state = 'submitted', state_changed_at = $2, started_at = COALESCE(started_at, $2) WHERE id = $1`, [a.id, now]);
  const s = saved[0]!;
  await enqueue(sql, { teacherId: student.teacherId }, `submission/${s.id}`, { kind: 'submission', assignmentId: a.id, submissionId: s.id }, now);
  return { id: s.id, attempt: s.attempt, payload, submittedAt: now.toISOString() };
}

/**
 * After a practice answer: sets the start of set assignments that contain this word and accepts
 * them once the condition is met (every card answered, or a full test at the threshold).
 */
export async function autoCheck(sql: Sql, studentId: string, wordIds: string[], now: Date): Promise<void> {
  if (!wordIds.length) return;
  const { rows } = await sql.query<{ id: string; kind: WorkKind; deck_assignment_id: string; pass_percent: number | null }>(
    `SELECT DISTINCT a.id, w.kind, w.deck_assignment_id, w.pass_percent
       FROM learning.deck_words dw
       JOIN learning.works w ON w.deck_assignment_id = dw.assignment_id
       JOIN learning.assignments a ON a.work_id = w.id AND a.student_id = dw.student_id
      WHERE dw.student_id = $1 AND dw.word_id = ANY($2::uuid[]) AND a.state = 'todo' AND a.revoked_at IS NULL`,
    [studentId, wordIds],
  );
  for (const r of rows) {
    const p = (await progress(sql, [r.deck_assignment_id], studentId))[0];
    const passed = deckPassed(r.kind === 'test' ? 'test' : 'practice', r.pass_percent ?? PASS_PERCENT, p);
    await sql.query(
      `UPDATE learning.assignments SET started_at = COALESCE(started_at, $2), opened_at = COALESCE(opened_at, $2),
              state = CASE WHEN $3 THEN 'checked' ELSE state END, state_changed_at = CASE WHEN $3 THEN $2 ELSE state_changed_at END
        WHERE id = $1`,
      [r.id, now, passed],
    );
  }
}

/** The nearest unfinished assignment for Home. */
export async function upcoming(sql: Sql, studentId: string, now: Date): Promise<Assignment | undefined> {
  const list = await studentAssignments(sql, studentId, { limit: 100 }, now);
  return list
    .filter((a) => a.state === 'todo' || a.state === 'returned')
    .sort((a, b) => (a.task.dueAt ?? '9999').localeCompare(b.task.dueAt ?? '9999') || a.id.localeCompare(b.id))[0];
}
