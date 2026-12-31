import { PLANS, periodOf, type PlanId } from '@/domain/plans';
import type { Sql } from '../db';
import { fail } from '../errors';
import { budgetState } from './ai-credits';
import { loadConfig } from './plans';

/**
 * The platform owner’s page (business model §15): plans and limits, the AI budget, teachers with their
 * plan and use, «хочу тариф» requests. Only real figures: revenue is not shown because no payment is
 * taken yet; «по назначенным тарифам» is the price of plans the owner assigned by hand.
 */

/** OWNER_EMAILS (comma separated) on the server decides who may open it. */
export function isOwner(email: string): boolean {
  const list = (process.env.OWNER_EMAILS ?? '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  return email !== '' && list.includes(email.toLowerCase());
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function overview(sql: Sql, now: Date) {
  const config = await loadConfig(sql);
  const budget = await budgetState(sql, config, now);
  const { period } = periodOf(now);
  const plans = await sql.query<{ plan: PlanId; teachers: number }>(
    `SELECT COALESCE(p.plan, $1) AS plan, count(*)::int AS teachers
       FROM learning.teachers t LEFT JOIN learning.teacher_plans p ON p.teacher_id = t.id
      GROUP BY 1`,
    [config.defaultPlan],
  );
  const ai = await sql.query<{ total: number; succeeded: number; failed: number; cost: string; avg_cost: string | null; avg_in: string | null; avg_out: string | null; cards: number }>(
    `SELECT count(*)::int AS total,
            count(*) FILTER (WHERE status = 'succeeded')::int AS succeeded,
            count(*) FILTER (WHERE status = 'failed')::int AS failed,
            COALESCE(sum(actual_cost_eur), 0) AS cost,
            avg(actual_cost_eur) FILTER (WHERE status = 'succeeded') AS avg_cost,
            avg(input_tokens) FILTER (WHERE status = 'succeeded') AS avg_in,
            avg(output_tokens) FILTER (WHERE status = 'succeeded') AS avg_out,
            COALESCE(sum(cards) FILTER (WHERE status = 'succeeded'), 0)::int AS cards
       FROM learning.ai_operations WHERE period = $1`,
    [period],
  );
  const product = await sql.query<{ teachers: number; students: number; parents: number; linked: number }>(
    `SELECT (SELECT count(*)::int FROM learning.teachers) AS teachers,
            (SELECT count(*)::int FROM learning.students WHERE archived_at IS NULL) AS students,
            (SELECT count(*)::int FROM learning.payers WHERE kind = 'parent' AND confirmed_at IS NOT NULL) AS parents,
            (SELECT count(*)::int FROM learning.students WHERE archived_at IS NULL AND telegram_id IS NOT NULL) AS linked`,
  );
  const a = ai.rows[0]!;
  const byPlan = Object.fromEntries(PLANS.map((id) => [id, 0])) as Record<PlanId, number>;
  for (const r of plans.rows) byPlan[r.plan] = r.teachers;
  const assignedMrrCents = PLANS.reduce((sum, id) => sum + byPlan[id] * config.plans[id].priceEurCents, 0);
  return {
    period,
    budget,
    ai: {
      total: a.total,
      succeeded: a.succeeded,
      failed: a.failed,
      costEur: Number(a.cost),
      ...(a.avg_cost !== null ? { avgCostEur: Number(a.avg_cost) } : {}),
      ...(a.avg_in !== null ? { avgInputTokens: Math.round(Number(a.avg_in)) } : {}),
      ...(a.avg_out !== null ? { avgOutputTokens: Math.round(Number(a.avg_out)) } : {}),
      cards: a.cards,
    },
    plans: byPlan,
    assignedMrrCents,
    product: product.rows[0]!,
  };
}

export async function listTeachers(sql: Sql, now: Date) {
  const config = await loadConfig(sql);
  const { period } = periodOf(now);
  const { rows } = await sql.query<{
    id: string;
    email: string | null;
    plan: PlanId | null;
    note: string | null;
    created_at: Date;
    students: number;
    ai_used: number;
    cost: string;
    purchased: number;
    requested: PlanId[];
  }>(
    `SELECT t.id, COALESCE(t.email, '@' || t.telegram_username, t.display_name) AS email, p.plan, p.note, t.created_at,
            (SELECT count(*)::int FROM learning.students s WHERE s.teacher_id = t.id AND s.archived_at IS NULL) AS students,
            (SELECT count(*)::int FROM learning.ai_operations o WHERE o.teacher_id = t.id AND o.period = $1 AND o.credit_source = 'plan' AND o.credit_status IN ('reserved', 'charged')) AS ai_used,
            (SELECT COALESCE(sum(actual_cost_eur), 0) FROM learning.ai_operations o WHERE o.teacher_id = t.id AND o.period = $1) AS cost,
            (SELECT COALESCE(sum(remaining), 0)::int FROM learning.ai_credit_grants g WHERE g.teacher_id = t.id AND g.remaining > 0 AND (g.expires_at IS NULL OR g.expires_at > $2)) AS purchased,
            ARRAY(SELECT r.plan FROM learning.plan_requests r WHERE r.teacher_id = t.id AND r.status = 'open') AS requested
       FROM learning.teachers t LEFT JOIN learning.teacher_plans p ON p.teacher_id = t.id
      ORDER BY t.created_at DESC LIMIT 500`,
    [period, now],
  );
  return rows.map((r) => {
    const plan = r.plan ?? config.defaultPlan;
    return {
      id: r.id,
      email: r.email ?? '',
      plan,
      assigned: r.plan !== null,
      ...(r.note ? { note: r.note } : {}),
      createdAt: r.created_at.toISOString(),
      students: r.students,
      studentLimit: config.plans[plan].activeStudents,
      aiUsed: r.ai_used,
      aiLimit: config.plans[plan].aiLessons,
      purchased: r.purchased,
      costEur: Number(r.cost),
      requested: r.requested,
    };
  });
}

async function teacherExists(sql: Sql, id: unknown): Promise<string> {
  if (typeof id !== 'string' || !UUID.test(id)) throw fail(404, 'NOT_FOUND', 'Teacher not found');
  const { rows } = await sql.query('SELECT 1 FROM learning.teachers WHERE id = $1', [id]);
  if (!rows[0]) throw fail(404, 'NOT_FOUND', 'Teacher not found');
  return id;
}

/** Assigns a plan by hand. Students and data are never removed; a teacher over the new limit just cannot add more. */
export async function setTeacherPlan(sql: Sql, id: unknown, body: { plan?: unknown; note?: unknown } | undefined, by: string, now: Date) {
  const teacherId = await teacherExists(sql, id);
  const plan = body?.plan as PlanId;
  if (!PLANS.includes(plan)) throw fail(422, 'VALIDATION', 'plan is unknown');
  const note = typeof body?.note === 'string' ? body.note.trim().slice(0, 300) : null;
  await sql.query(
    `INSERT INTO learning.teacher_plans(teacher_id, plan, note, updated_at, updated_by) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (teacher_id) DO UPDATE SET plan = EXCLUDED.plan, note = EXCLUDED.note, updated_at = EXCLUDED.updated_at, updated_by = EXCLUDED.updated_by`,
    [teacherId, plan, note || null, now, by],
  );
  // A request for this plan is fulfilled.
  await sql.query("UPDATE learning.plan_requests SET status = 'done', resolved_at = $3 WHERE teacher_id = $1 AND plan = $2 AND status = 'open'", [teacherId, plan, now]);
  return { ok: true as const };
}

/** Adds bought or gifted AI lessons (spent after the monthly ones). */
export async function grantCredits(sql: Sql, id: unknown, body: { lessons?: unknown; reason?: unknown } | undefined, by: string, now: Date) {
  const teacherId = await teacherExists(sql, id);
  const lessons = body?.lessons;
  if (typeof lessons !== 'number' || !Number.isInteger(lessons) || lessons < 1 || lessons > 10000) throw fail(422, 'VALIDATION', 'lessons must be 1–10000');
  const reason = typeof body?.reason === 'string' ? body.reason.trim() : '';
  if (!reason || reason.length > 200) throw fail(422, 'VALIDATION', 'reason is required (up to 200 characters)');
  await sql.query('INSERT INTO learning.ai_credit_grants(teacher_id, credits, remaining, reason, created_at, created_by) VALUES ($1, $2, $2, $3, $4, $5)', [
    teacherId,
    lessons,
    reason,
    now,
    by,
  ]);
  return { ok: true as const };
}

export async function listRequests(sql: Sql) {
  const { rows } = await sql.query<{ id: string; teacher_id: string; email: string | null; plan: PlanId; reason: string; status: string; created_at: Date }>(
    `SELECT r.id, r.teacher_id, COALESCE(t.email, '@' || t.telegram_username, t.display_name) AS email, r.plan, r.reason, r.status, r.created_at
       FROM learning.plan_requests r JOIN learning.teachers t ON t.id = r.teacher_id
      ORDER BY (r.status = 'open') DESC, r.created_at DESC LIMIT 200`,
  );
  return rows.map((r) => ({ id: r.id, teacherId: r.teacher_id, email: r.email ?? '', plan: r.plan, reason: r.reason, status: r.status, createdAt: r.created_at.toISOString() }));
}

export async function resolveRequest(sql: Sql, id: unknown, body: { status?: unknown } | undefined, now: Date) {
  if (typeof id !== 'string' || !UUID.test(id)) throw fail(404, 'NOT_FOUND', 'Request not found');
  const status = body?.status;
  if (status !== 'done' && status !== 'dismissed') throw fail(422, 'VALIDATION', 'status must be done or dismissed');
  const { rows } = await sql.query("UPDATE learning.plan_requests SET status = $2, resolved_at = $3 WHERE id = $1 AND status = 'open' RETURNING id", [id, status, now]);
  if (!rows[0]) throw fail(404, 'NOT_FOUND', 'Request not found');
  return { ok: true as const };
}
