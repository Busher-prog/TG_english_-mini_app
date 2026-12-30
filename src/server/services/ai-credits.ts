import { costEur, periodOf, worstCaseEur, type PlatformConfig } from '@/domain/plans';
import type { Sql } from '../db';
import { fail } from '../errors';
import { aiBalance, loadConfig, planOf } from './plans';

/**
 * The AI guard (business model §10–§12). Before any request to the AI provider a credit is reserved
 * here, in the same transaction that checks the plan, the platform budget and the rate limits.
 * A failed generation gives the credit back; a finished one is charged with its real token cost.
 */

export type AiOperation = 'lesson_pack';

export interface Reservation {
  id: string;
  status: 'reserved' | 'running' | 'succeeded' | 'failed' | 'cancelled';
  model: string;
  /** Limits the caller must pass to the provider. */
  maxTranscriptChars: number;
  maxOutputTokens: number;
  cardsPerLesson: number;
  attempts: number;
  maxAttempts: number;
  /** An earlier call with the same key: nothing new was reserved. */
  repeated: boolean;
}

interface OpRow {
  id: string;
  status: Reservation['status'];
  model: string;
  attempts: number;
}

/** A generation stuck longer than this is treated as failed: its credit and budget come back. */
export const STALE_MINUTES = 15;

const dayStart = (now: Date) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
const monthStart = (now: Date) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));

/** Money already spent or held by running generations since `from` (the real cost once known). */
export async function spentSince(sql: Sql, from: Date): Promise<number> {
  const { rows } = await sql.query<{ eur: string }>(
    `SELECT COALESCE(sum(CASE WHEN status IN ('reserved', 'running') THEN estimated_cost_eur
                              ELSE COALESCE(actual_cost_eur, CASE WHEN status = 'succeeded' THEN estimated_cost_eur ELSE 0 END) END), 0) AS eur
       FROM learning.ai_operations WHERE created_at >= $1`,
    [from],
  );
  return Number(rows[0]!.eur);
}

export async function budgetState(sql: Sql, config: PlatformConfig, now: Date) {
  const today = await spentSince(sql, dayStart(now));
  const month = await spentSince(sql, monthStart(now));
  return { today, month, dailyBudgetEur: config.ai.dailyBudgetEur, monthlyBudgetEur: config.ai.monthlyBudgetEur };
}

function toReservation(r: OpRow, config: PlatformConfig, cardsPerLesson: number, repeated: boolean): Reservation {
  return {
    id: r.id,
    status: r.status,
    model: r.model,
    maxTranscriptChars: config.ai.maxTranscriptChars,
    maxOutputTokens: config.ai.maxOutputTokens,
    cardsPerLesson,
    attempts: r.attempts,
    maxAttempts: config.ai.maxAttempts,
    repeated,
  };
}

export interface ReserveInput {
  teacherId: string;
  studentId?: string | null;
  lessonId?: string | null;
  operation: AiOperation;
  /** The Idempotency-Key of the request: a repeat returns the same reservation. */
  key: string;
  /** Length of the text that will be sent: the budget holds its worst case. */
  transcriptChars: number;
  /** A second generation for a lesson that already has one: costs one more credit. */
  regenerate?: boolean;
}

/**
 * Reserves one AI credit, or explains why not:
 * 503 AI_DISABLED, 413 TOO_LONG, 409 AI_BUSY / ALREADY_GENERATED / STUDENT_ARCHIVED,
 * 429 RATE_LIMITED, 503 AI_BUDGET, 402 AI_LIMIT.
 */
export async function reserve(sql: Sql, input: ReserveInput, now: Date): Promise<Reservation> {
  const { plan, config } = await planOf(sql, input.teacherId);
  const p = config.plans[plan];
  // One reservation at a time for the whole platform: the budget check cannot be raced.
  await sql.query("SELECT pg_advisory_xact_lock(hashtext('lumi:ai:reserve'))");

  const same = await sql.query<OpRow>('SELECT id, status, model, attempts FROM learning.ai_operations WHERE teacher_id = $1 AND idempotency_key = $2', [input.teacherId, input.key]);
  if (same.rows[0]) return toReservation(same.rows[0], config, p.cardsPerLesson, true);

  if (!config.ai.enabled) throw fail(503, 'AI_DISABLED', 'Lumi AI is switched off for now. Your materials can still be made by hand.');
  if (input.transcriptChars > config.ai.maxTranscriptChars) throw fail(413, 'TOO_LONG', `The text is too long: at most ${config.ai.maxTranscriptChars} characters.`);

  if (input.studentId) {
    const s = await sql.query<{ archived_at: Date | null }>('SELECT archived_at FROM learning.students WHERE teacher_id = $1 AND id = $2', [input.teacherId, input.studentId]);
    if (!s.rows[0]) throw fail(404, 'NOT_FOUND', 'Student not found');
    if (s.rows[0].archived_at) throw fail(409, 'STUDENT_ARCHIVED', 'Restore the student before using Lumi AI for them.');
  }
  if (input.lessonId) {
    const l = await sql.query<{ status: string }>(
      `SELECT status FROM learning.ai_operations
        WHERE teacher_id = $1 AND lesson_id = $2 AND operation = $3 AND status IN ('reserved', 'running', 'succeeded')
        ORDER BY created_at DESC LIMIT 1`,
      [input.teacherId, input.lessonId, input.operation],
    );
    if (l.rows[0]?.status === 'reserved' || l.rows[0]?.status === 'running') throw fail(409, 'AI_BUSY', 'This lesson is being processed already.');
    if (l.rows[0]?.status === 'succeeded' && !input.regenerate) throw fail(409, 'ALREADY_GENERATED', 'This lesson already has AI materials. Generating again costs one more AI lesson.');
  }

  const hour = await sql.query<{ n: number }>("SELECT count(*)::int AS n FROM learning.ai_operations WHERE teacher_id = $1 AND created_at > $2::timestamptz - interval '1 hour'", [input.teacherId, now]);
  if (hour.rows[0]!.n >= config.ai.teacherPerHour) throw fail(429, 'RATE_LIMITED', 'Too many AI requests in the last hour. Try again later.');
  const minute = await sql.query<{ n: number }>("SELECT count(*)::int AS n FROM learning.ai_operations WHERE created_at > $1::timestamptz - interval '1 minute'", [now]);
  if (minute.rows[0]!.n >= config.ai.systemPerMinute) throw fail(429, 'RATE_LIMITED', 'Lumi AI is busy. Try again in a minute.');

  const estimate = worstCaseEur(config.ai, input.transcriptChars);
  const budget = await budgetState(sql, config, now);
  if (budget.today + estimate > config.ai.dailyBudgetEur || budget.month + estimate > config.ai.monthlyBudgetEur)
    throw fail(503, 'AI_BUDGET', 'Lumi AI has reached its limit for now. Try again later; nothing was charged.');

  const { period } = periodOf(now);
  const balance = await aiBalance(sql, input.teacherId, p.aiLessons, now);
  let source: 'plan' | 'purchased' = 'plan';
  let grantId: string | null = null;
  if (balance.used >= balance.limit) {
    const g = await sql.query<{ id: string }>(
      `UPDATE learning.ai_credit_grants SET remaining = remaining - 1
        WHERE id = (SELECT id FROM learning.ai_credit_grants
                     WHERE teacher_id = $1 AND remaining > 0 AND (expires_at IS NULL OR expires_at > $2)
                     ORDER BY expires_at NULLS LAST, created_at LIMIT 1 FOR UPDATE)
        RETURNING id`,
      [input.teacherId, now],
    );
    if (!g.rows[0]) throw fail(402, 'AI_LIMIT', `All ${balance.limit} AI lessons of this month are used. They come back on ${balance.renewsOn}.`);
    source = 'purchased';
    grantId = g.rows[0].id;
  }
  const { rows } = await sql.query<OpRow>(
    `INSERT INTO learning.ai_operations(teacher_id, student_id, lesson_id, operation, model, status, credit_status, credit_source, grant_id, period, estimated_cost_eur, idempotency_key, created_at)
     VALUES ($1, $2, $3, $4, $5, 'reserved', 'reserved', $6, $7, $8, $9, $10, $11)
     RETURNING id, status, model, attempts`,
    [input.teacherId, input.studentId ?? null, input.lessonId ?? null, input.operation, config.ai.model, source, grantId, period, estimate, input.key, now],
  );
  return toReservation(rows[0]!, config, p.cardsPerLesson, false);
}

/**
 * Marks a new attempt before calling the provider. Past the retry limit the operation fails (the
 * credit comes back) and null is returned: the caller must not call the provider. It does not throw,
 * so the refund is committed with the transaction.
 */
export async function startAttempt(sql: Sql, id: string, now: Date): Promise<{ attempt: number } | null> {
  const config = await loadConfig(sql);
  const { rows } = await sql.query<{ attempts: number; status: string }>('SELECT attempts, status FROM learning.ai_operations WHERE id = $1 FOR UPDATE', [id]);
  const r = rows[0];
  if (!r) throw fail(404, 'NOT_FOUND', 'AI operation not found');
  if (r.status !== 'reserved' && r.status !== 'running') throw fail(409, 'AI_DONE', 'This AI operation has finished');
  if (r.attempts >= config.ai.maxAttempts) {
    await finishFailed(sql, id, 'retry limit reached', now);
    return null;
  }
  await sql.query("UPDATE learning.ai_operations SET status = 'running', attempts = attempts + 1 WHERE id = $1", [id]);
  return { attempt: r.attempts + 1 };
}

/** The provider answered and the result passed validation: charge the credit, record the real cost. */
export async function finishSucceeded(sql: Sql, id: string, usage: { inputTokens: number; outputTokens: number; cards: number }, now: Date): Promise<void> {
  const config = await loadConfig(sql);
  const cost = costEur(config.ai, usage.inputTokens, usage.outputTokens);
  await sql.query(
    `UPDATE learning.ai_operations
        SET status = 'succeeded', credit_status = 'charged', input_tokens = $2, output_tokens = $3, cards = $4,
            actual_cost_eur = $5, completed_at = $6, error = NULL
      WHERE id = $1 AND status IN ('reserved', 'running')`,
    [id, usage.inputTokens, usage.outputTokens, usage.cards, cost, now],
  );
}

/**
 * The generation failed: the credit comes back (bought credits are returned to their pack). Tokens
 * the provider still billed are kept as the real cost so the budget stays honest.
 */
export async function finishFailed(sql: Sql, id: string, error: string, now: Date, usage?: { inputTokens: number; outputTokens: number }): Promise<void> {
  const config = await loadConfig(sql);
  const cost = usage ? costEur(config.ai, usage.inputTokens, usage.outputTokens) : 0;
  const { rows } = await sql.query<{ grant_id: string | null; credit_source: string }>(
    `UPDATE learning.ai_operations
        SET status = 'failed', credit_status = 'refunded', error = left($2, 300), completed_at = $3, actual_cost_eur = $4,
            input_tokens = $5, output_tokens = $6
      WHERE id = $1 AND status IN ('reserved', 'running')
      RETURNING grant_id, credit_source`,
    [id, error, now, cost, usage?.inputTokens ?? null, usage?.outputTokens ?? null],
  );
  const r = rows[0];
  if (r?.credit_source === 'purchased' && r.grant_id) await sql.query('UPDATE learning.ai_credit_grants SET remaining = LEAST(credits, remaining + 1) WHERE id = $1', [r.grant_id]);
}

/** Cron: generations that never finished (the server stopped mid-way) fail and give the credit back. */
export async function expireStale(sql: Sql, now: Date): Promise<number> {
  const { rows } = await sql.query<{ id: string }>(
    `SELECT id FROM learning.ai_operations WHERE status IN ('reserved', 'running') AND created_at < $1::timestamptz - make_interval(mins => $2::int)`,
    [now, STALE_MINUTES],
  );
  for (const r of rows) await finishFailed(sql, r.id, 'timed out', now);
  return rows.length;
}
