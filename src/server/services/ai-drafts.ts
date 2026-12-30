import type pg from 'pg';
import { PackError, readPack, type LessonPack } from '@/domain/ai/lesson-pack';
import { scrubTranscript } from '@/domain/ai/transcript';
import { tx, type Sql } from '../db';
import { fail } from '../errors';
import { packPrompt } from '../ai/prompt';
import { ProviderError, type Provider } from '../ai/provider';
import { finishFailed, finishSucceeded, reserve, startAttempt } from './ai-credits';
import { loadConfig, planOf } from './plans';
import { UUID } from './students';

/**
 * Lumi AI Assistant (TEACHER_SPEC §6, business model §7). The teacher sends a lesson transcript; one
 * AI credit is reserved and the work runs after the response (queued → running → ready | failed).
 * The result is a draft: the teacher chooses what goes into the lesson and publishes it as usual, so
 * nothing reaches a student without the teacher. The transcript is deleted once processed; a failed
 * one is kept 24 hours at most for another try. Failures never cost a credit.
 */

export type DraftStatus = 'queued' | 'running' | 'ready' | 'failed' | 'cancelled';
/** Why a draft failed, for the cabinet (details stay in ai_operations.error). */
export type DraftError = 'provider' | 'invalid' | 'retry_limit' | 'timeout' | 'cancelled';

export interface AiDraft {
  id: string;
  lessonId: string;
  studentId: string;
  status: DraftStatus;
  error?: DraftError;
  result?: LessonPack;
  createdAt: string;
  updatedAt: string;
  appliedAt?: string;
  /** A failed draft still holds its transcript: «Попробовать снова» needs no new text. */
  canRetry?: boolean;
}

interface Row {
  id: string;
  lesson_id: string;
  student_id: string;
  operation_id: string;
  status: DraftStatus;
  error: DraftError | null;
  result: LessonPack | null;
  created_at: Date;
  updated_at: Date;
  applied_at: Date | null;
  can_retry: boolean;
}

const COLUMNS = "id, lesson_id, student_id, operation_id, status, error, result, created_at, updated_at, applied_at, (status = 'failed' AND transcript IS NOT NULL) AS can_retry";
const INSTRUCTION_MAX = 500;
/** Words the model is told the student already has (newest first). */
const KNOWN_MAX = 300;
const FAILED_KEEP_HOURS = 24;

function toDraft(r: Row): AiDraft {
  return {
    id: r.id,
    lessonId: r.lesson_id,
    studentId: r.student_id,
    status: r.status,
    ...(r.error ? { error: r.error } : {}),
    ...(r.result ? { result: r.result } : {}),
    createdAt: r.created_at.toISOString(),
    updatedAt: r.updated_at.toISOString(),
    ...(r.applied_at ? { appliedAt: r.applied_at.toISOString() } : {}),
    ...(r.can_retry ? { canRetry: true } : {}),
  };
}

async function row(sql: Sql, teacherId: string, id: unknown, lock = false): Promise<Row> {
  if (typeof id !== 'string' || !UUID.test(id)) throw fail(404, 'NOT_FOUND', 'Draft not found');
  const { rows } = await sql.query<Row>(`SELECT ${COLUMNS} FROM learning.ai_drafts WHERE id = $1 AND teacher_id = $2${lock ? ' FOR UPDATE' : ''}`, [id, teacherId]);
  if (!rows[0]) throw fail(404, 'NOT_FOUND', 'Draft not found');
  return rows[0];
}

export interface CreateInput {
  lessonId?: unknown;
  studentId?: unknown;
  transcript?: unknown;
  instruction?: unknown;
  regenerate?: unknown;
}

/**
 * Starts one «AI-урок» for a lesson: checks the lesson, the student and the text, removes contacts
 * and the student's names, reserves a credit (all limits and the budget are checked there) and
 * queues the work. The same Idempotency-Key returns the same draft and costs nothing more.
 */
export async function createDraft(sql: Sql, teacherId: string, body: CreateInput | undefined, key: string, configured: boolean, now: Date): Promise<AiDraft> {
  const b = body ?? {};
  if (typeof b.lessonId !== 'string' || !UUID.test(b.lessonId)) throw fail(404, 'NOT_FOUND', 'Lesson not found');
  if (typeof b.studentId !== 'string' || !UUID.test(b.studentId)) throw fail(422, 'VALIDATION', 'Choose the student of this lesson');
  const lesson = await sql.query('SELECT 1 FROM learning.lessons WHERE id = $1 AND teacher_id = $2 AND archived_at IS NULL', [b.lessonId, teacherId]);
  if (!lesson.rows[0]) throw fail(404, 'NOT_FOUND', 'Lesson not found');
  const student = await sql.query<{ first: string | null; last: string | null }>(
    "SELECT profile->>'firstName' AS first, profile->>'lastName' AS last FROM learning.students WHERE id = $1 AND teacher_id = $2",
    [b.studentId, teacherId],
  );
  if (!student.rows[0]) throw fail(404, 'NOT_FOUND', 'Student not found');
  const raw = typeof b.transcript === 'string' ? b.transcript.trim() : '';
  if (raw.length < 20) throw fail(422, 'VALIDATION', 'Paste the lesson transcript or notes first');
  const instruction = typeof b.instruction === 'string' ? b.instruction.trim() : '';
  if (instruction.length > INSTRUCTION_MAX) throw fail(422, 'VALIDATION', `The wish for the AI is too long: at most ${INSTRUCTION_MAX} characters`);
  if (!configured) throw fail(503, 'AI_DISABLED', 'Lumi AI is not set up on this server yet. Your materials can still be made by hand.');

  const s = student.rows[0];
  const { text } = scrubTranscript(raw, [s.first ?? '', s.last ?? ''].filter(Boolean));
  const r = await reserve(sql, { teacherId, studentId: b.studentId, lessonId: b.lessonId, operation: 'lesson_pack', key, transcriptChars: text.length + instruction.length, regenerate: b.regenerate === true }, now);
  if (r.repeated) {
    const { rows } = await sql.query<Row>(`SELECT ${COLUMNS} FROM learning.ai_drafts WHERE operation_id = $1`, [r.id]);
    if (rows[0]) return toDraft(rows[0]);
  }
  const { rows } = await sql.query<Row>(
    `INSERT INTO learning.ai_drafts(teacher_id, lesson_id, student_id, operation_id, transcript, instruction, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $7) RETURNING ${COLUMNS}`,
    [teacherId, b.lessonId, b.studentId, r.id, text, instruction || null, now],
  );
  return toDraft(rows[0]!);
}

/** The latest drafts of a lesson, newest first. */
export async function listDrafts(sql: Sql, teacherId: string, lessonId: unknown): Promise<AiDraft[]> {
  if (typeof lessonId !== 'string' || !UUID.test(lessonId)) throw fail(422, 'VALIDATION', 'lessonId is required');
  const { rows } = await sql.query<Row>(`SELECT ${COLUMNS} FROM learning.ai_drafts WHERE teacher_id = $1 AND lesson_id = $2 ORDER BY created_at DESC LIMIT 5`, [teacherId, lessonId]);
  return rows.map(toDraft);
}

export async function getDraft(sql: Sql, teacherId: string, id: unknown): Promise<AiDraft> {
  return toDraft(await row(sql, teacherId, id));
}

/** Only a draft that has not started can be cancelled; its credit comes back. */
export async function cancelDraft(sql: Sql, teacherId: string, id: unknown, now: Date): Promise<AiDraft> {
  const r = await row(sql, teacherId, id, true);
  if (r.status === 'cancelled') return toDraft(r);
  if (r.status !== 'queued') throw fail(409, 'AI_STARTED', 'The AI has already started on this lesson');
  await finishFailed(sql, r.operation_id, 'cancelled by the teacher', now);
  const { rows } = await sql.query<Row>(
    `UPDATE learning.ai_drafts SET status = 'cancelled', error = 'cancelled', transcript = NULL, updated_at = $2 WHERE id = $1 RETURNING ${COLUMNS}`,
    [r.id, now],
  );
  return toDraft(rows[0]!);
}

/**
 * Another try after a failure, with the transcript kept for it (24 hours at most): a new credit is
 * reserved, the failed one was given back. The old draft loses its copy of the text.
 */
export async function retryDraft(sql: Sql, teacherId: string, id: unknown, key: string, configured: boolean, now: Date): Promise<AiDraft> {
  const r = await row(sql, teacherId, id, true);
  const same = await sql.query<Row>(
    `SELECT ${COLUMNS} FROM learning.ai_drafts WHERE operation_id = (SELECT id FROM learning.ai_operations WHERE teacher_id = $1 AND idempotency_key = $2)`,
    [teacherId, key],
  );
  if (same.rows[0]) return toDraft(same.rows[0]);
  const { rows: kept } = await sql.query<{ transcript: string | null; instruction: string | null }>('SELECT transcript, instruction FROM learning.ai_drafts WHERE id = $1', [r.id]);
  if (r.status !== 'failed' || !kept[0]?.transcript) throw fail(409, 'NO_TRANSCRIPT', 'Paste the transcript again to try once more');
  if (!configured) throw fail(503, 'AI_DISABLED', 'Lumi AI is not set up on this server yet. Your materials can still be made by hand.');
  const text = kept[0].transcript;
  const instruction = kept[0].instruction ?? '';
  const op = await reserve(sql, { teacherId, studentId: r.student_id, lessonId: r.lesson_id, operation: 'lesson_pack', key, transcriptChars: text.length + instruction.length, regenerate: true }, now);
  const { rows } = await sql.query<Row>(
    `INSERT INTO learning.ai_drafts(teacher_id, lesson_id, student_id, operation_id, transcript, instruction, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $7) RETURNING ${COLUMNS}`,
    [teacherId, r.lesson_id, r.student_id, op.id, text, instruction || null, now],
  );
  await sql.query('UPDATE learning.ai_drafts SET transcript = NULL WHERE id = $1', [r.id]);
  return toDraft(rows[0]!);
}

/** The teacher put (part of) the draft into the lesson. */
export async function markApplied(sql: Sql, teacherId: string, id: unknown, now: Date): Promise<AiDraft> {
  const r = await row(sql, teacherId, id, true);
  if (r.status !== 'ready') throw fail(409, 'NOT_READY', 'The draft is not ready');
  const { rows } = await sql.query<Row>(`UPDATE learning.ai_drafts SET applied_at = COALESCE(applied_at, $2), updated_at = $2 WHERE id = $1 RETURNING ${COLUMNS}`, [r.id, now]);
  return toDraft(rows[0]!);
}

interface Job {
  id: string;
  teacherId: string;
  operationId: string;
  attempt: number;
  maxAttempts: number;
  transcript: string;
  known: string[];
  model: string;
  maxOutputTokens: number;
  maxCards: number;
  prompt: { instructions: string; input: string };
}

/** Takes the oldest queued draft and marks it running; null when there is nothing to do. */
async function claim(sql: Sql, now: Date): Promise<Job | null | 'skipped'> {
  const { rows } = await sql.query<{ id: string; teacher_id: string; student_id: string; operation_id: string; transcript: string | null; instruction: string | null }>(
    `SELECT id, teacher_id, student_id, operation_id, transcript, instruction FROM learning.ai_drafts
      WHERE status = 'queued' ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED`,
  );
  const d = rows[0];
  if (!d) return null;
  const started = d.transcript ? await startAttempt(sql, d.operation_id, now) : null;
  if (!started) {
    if (d.transcript === null) await finishFailed(sql, d.operation_id, 'no transcript', now);
    await sql.query("UPDATE learning.ai_drafts SET status = 'failed', error = 'retry_limit', updated_at = $2 WHERE id = $1", [d.id, now]);
    return 'skipped';
  }
  await sql.query("UPDATE learning.ai_drafts SET status = 'running', updated_at = $2 WHERE id = $1", [d.id, now]);
  const config = await loadConfig(sql);
  const { plan } = await planOf(sql, d.teacher_id);
  const op = await sql.query<{ model: string }>('SELECT model FROM learning.ai_operations WHERE id = $1', [d.operation_id]);
  const s = await sql.query<{ level: string; native: string; ui: string }>(
    "SELECT profile->>'level' AS level, profile->>'native' AS native, COALESCE(settings->>'ui', profile->>'ui') AS ui FROM learning.students WHERE id = $1",
    [d.student_id],
  );
  const known = await sql.query<{ normalized: string }>('SELECT normalized FROM learning.words WHERE student_id = $1 ORDER BY created_at DESC LIMIT $2', [d.student_id, KNOWN_MAX]);
  const st = s.rows[0] ?? { level: 'A2', native: 'uk', ui: 'uk' };
  const maxCards = config.plans[plan].cardsPerLesson;
  const words = known.rows.map((k) => k.normalized);
  return {
    id: d.id,
    teacherId: d.teacher_id,
    operationId: d.operation_id,
    attempt: started.attempt,
    maxAttempts: config.ai.maxAttempts,
    transcript: d.transcript!,
    known: words,
    model: op.rows[0]!.model,
    maxOutputTokens: config.ai.maxOutputTokens,
    maxCards,
    prompt: packPrompt({ level: st.level, native: st.native, ui: st.ui, known: words, instruction: d.instruction ?? '', transcript: d.transcript!, maxCards }),
  };
}

/** Saves what the provider answered (or why it failed) and settles the credit. */
async function settle(sql: Sql, job: Job, outcome: { pack: LessonPack; inputTokens: number; outputTokens: number } | { error: ProviderError | PackError; usage?: { inputTokens: number; outputTokens: number } }, now: Date) {
  if ('pack' in outcome) {
    await sql.query("UPDATE learning.ai_drafts SET status = 'ready', result = $2, transcript = NULL, error = NULL, updated_at = $3 WHERE id = $1 AND status = 'running'", [
      job.id,
      outcome.pack,
      now,
    ]);
    await finishSucceeded(sql, job.operationId, { inputTokens: outcome.inputTokens, outputTokens: outcome.outputTokens, cards: outcome.pack.cards.length }, now);
    return;
  }
  const e = outcome.error;
  const retry = (e instanceof PackError || e.retryable) && job.attempt < job.maxAttempts;
  if (retry) {
    await sql.query("UPDATE learning.ai_drafts SET status = 'queued', updated_at = $2 WHERE id = $1 AND status = 'running'", [job.id, now]);
    return;
  }
  await sql.query("UPDATE learning.ai_drafts SET status = 'failed', error = $2, updated_at = $3 WHERE id = $1 AND status = 'running'", [job.id, e instanceof PackError ? 'invalid' : 'provider', now]);
  await finishFailed(sql, job.operationId, e.message, now, outcome.usage);
}

/**
 * Works through queued drafts (called right after a draft is created and by the scheduler). The
 * provider is called outside any transaction; the credit is settled in a new one.
 */
export async function runDrafts(pool: pg.Pool, provider: Provider | null, clock: () => Date = () => new Date(), max = 4): Promise<number> {
  if (!provider) return 0;
  let done = 0;
  for (let i = 0; i < max; i++) {
    const job = await tx((sql) => claim(sql, clock()), pool);
    if (job === null) break;
    if (job === 'skipped') continue;
    let outcome: Parameters<typeof settle>[2];
    try {
      const answer = await provider.lessonPack({ model: job.model, maxOutputTokens: job.maxOutputTokens, ...job.prompt });
      try {
        outcome = { pack: readPack(answer.json, { transcript: job.transcript, known: job.known, maxCards: job.maxCards }), inputTokens: answer.inputTokens, outputTokens: answer.outputTokens };
      } catch (e) {
        if (!(e instanceof PackError)) throw e;
        outcome = { error: e, usage: { inputTokens: answer.inputTokens, outputTokens: answer.outputTokens } };
      }
    } catch (e) {
      const err = e instanceof ProviderError ? e : new ProviderError(e instanceof Error ? e.message : 'unknown', false);
      outcome = { error: err, ...(err.usage ? { usage: err.usage } : {}) };
    }
    await tx((sql) => settle(sql, job, outcome, clock()), pool);
    done++;
  }
  return done;
}

/**
 * Scheduler: drafts whose generation the credit guard gave up on (stuck past STALE_MINUTES) fail too,
 * and transcripts of failed or cancelled drafts go after 24 hours.
 */
export async function tidyDrafts(sql: Sql, now: Date): Promise<{ failed: number; purged: number }> {
  const failed = await sql.query(
    `UPDATE learning.ai_drafts d SET status = 'failed', error = 'timeout', updated_at = $1
       FROM learning.ai_operations o
      WHERE o.id = d.operation_id AND d.status IN ('queued', 'running') AND o.status IN ('failed', 'cancelled')`,
    [now],
  );
  const purged = await sql.query(
    `UPDATE learning.ai_drafts SET transcript = NULL
      WHERE transcript IS NOT NULL AND status IN ('failed', 'cancelled') AND updated_at < $1::timestamptz - make_interval(hours => $2::int)`,
    [now, FAILED_KEEP_HOURS],
  );
  return { failed: failed.rowCount ?? 0, purged: purged.rowCount ?? 0 };
}
