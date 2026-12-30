import { ConfigError, PLANS, nextPlan, periodOf, readConfig, type Feature, type PlanId, type PlatformConfig } from '@/domain/plans';
import type { Sql } from '../db';
import { fail } from '../errors';

/** The platform config: the stored row on top of the defaults (a broken row falls back to defaults). */
export async function loadConfig(sql: Sql): Promise<PlatformConfig> {
  const { rows } = await sql.query<{ config: unknown }>('SELECT config FROM learning.platform_config WHERE id');
  if (!rows[0]) return readConfig({});
  try {
    return readConfig(rows[0].config);
  } catch (e) {
    console.error('platform config is invalid, defaults used', e instanceof Error ? e.message : e);
    return readConfig({});
  }
}

export async function saveConfig(sql: Sql, body: unknown, by: string, now: Date): Promise<PlatformConfig> {
  let config: PlatformConfig;
  try {
    config = readConfig(body, await loadConfig(sql));
  } catch (e) {
    if (e instanceof ConfigError) throw fail(422, 'VALIDATION', e.message);
    throw e;
  }
  await sql.query(
    `INSERT INTO learning.platform_config(id, config, updated_at, updated_by) VALUES (true, $1, $2, $3)
     ON CONFLICT (id) DO UPDATE SET config = EXCLUDED.config, updated_at = EXCLUDED.updated_at, updated_by = EXCLUDED.updated_by`,
    [config, now, by],
  );
  return config;
}

export async function planOf(sql: Sql, teacherId: string, config?: PlatformConfig): Promise<{ plan: PlanId; config: PlatformConfig }> {
  const c = config ?? (await loadConfig(sql));
  const { rows } = await sql.query<{ plan: PlanId }>('SELECT plan FROM learning.teacher_plans WHERE teacher_id = $1', [teacherId]);
  return { plan: rows[0]?.plan ?? c.defaultPlan, config: c };
}

/** Active and paused students: both count towards the plan (archived never do). */
export async function activeStudents(sql: Sql, teacherId: string): Promise<number> {
  const { rows } = await sql.query<{ n: number }>('SELECT count(*)::int AS n FROM learning.students WHERE teacher_id = $1 AND archived_at IS NULL', [teacherId]);
  return rows[0]!.n;
}

/**
 * Before a student becomes active (new, restored, imported): 402 PLAN_LIMIT when the plan is full.
 * Students already over the limit (after a downgrade) are never touched.
 */
export async function assertStudentRoom(sql: Sql, teacherId: string, adding = 1): Promise<void> {
  const { plan, config } = await planOf(sql, teacherId);
  const limit = config.plans[plan].activeStudents;
  if (limit === null) return;
  // Serialize per teacher so two tabs cannot both add the last free place.
  await sql.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`students:${teacherId}`]);
  const used = await activeStudents(sql, teacherId);
  if (used + adding > limit) throw fail(402, 'PLAN_LIMIT', `Your plan allows ${limit} active students. Archive a student or choose a bigger plan.`);
}

/** 402 FEATURE_LOCKED when the teacher’s plan does not include the feature. */
export async function assertFeature(sql: Sql, teacherId: string, feature: Feature): Promise<void> {
  const { plan, config } = await planOf(sql, teacherId);
  if (!config.plans[plan].features[feature]) throw fail(402, 'FEATURE_LOCKED', `This is not part of your plan (${feature}).`);
}

export async function hasFeature(sql: Sql, teacherId: string, feature: Feature): Promise<boolean> {
  const { plan, config } = await planOf(sql, teacherId);
  return config.plans[plan].features[feature];
}

export interface AiBalance {
  period: string;
  renewsOn: string;
  limit: number;
  used: number;
  purchased: number;
  cards: number;
}

/** Plan credits used this month (reserved and charged) and bought credits left. */
export async function aiBalance(sql: Sql, teacherId: string, limit: number, now: Date): Promise<AiBalance> {
  const { period, renewsOn } = periodOf(now);
  const { rows } = await sql.query<{ used: number; cards: number }>(
    `SELECT count(*) FILTER (WHERE credit_source = 'plan' AND credit_status IN ('reserved', 'charged'))::int AS used,
            COALESCE(sum(cards) FILTER (WHERE status = 'succeeded'), 0)::int AS cards
       FROM learning.ai_operations WHERE teacher_id = $1 AND period = $2`,
    [teacherId, period],
  );
  const bought = await sql.query<{ n: number }>(
    'SELECT COALESCE(sum(remaining), 0)::int AS n FROM learning.ai_credit_grants WHERE teacher_id = $1 AND remaining > 0 AND (expires_at IS NULL OR expires_at > $2)',
    [teacherId, now],
  );
  return { period, renewsOn, limit, used: rows[0]!.used, purchased: bought.rows[0]!.n, cards: rows[0]!.cards };
}

/** What the cabinet shows: plan, limits, use, the plans above and open «хочу» requests. */
export async function teacherPlan(sql: Sql, teacherId: string, owner: boolean, now: Date) {
  const { plan, config } = await planOf(sql, teacherId);
  const p = config.plans[plan];
  const students = await activeStudents(sql, teacherId);
  const balance = await aiBalance(sql, teacherId, p.aiLessons, now);
  const requests = await sql.query<{ plan: PlanId }>("SELECT plan FROM learning.plan_requests WHERE teacher_id = $1 AND status = 'open'", [teacherId]);
  return {
    plan,
    owner,
    limits: p,
    students: { used: students, limit: p.activeStudents },
    ai: { ...balance, available: config.ai.enabled },
    plans: PLANS.filter((id) => config.plans[id].offered || id === plan).map((id) => ({ id, ...config.plans[id] })),
    packs: config.packs,
    next: { students: nextPlan(config, plan, 'students'), ai: nextPlan(config, plan, 'ai') },
    requested: requests.rows.map((r) => r.plan),
  };
}

/** «Хочу этот тариф»: one open request per plan; the owner sees it in the admin page. */
export async function requestPlan(sql: Sql, teacherId: string, body: { plan?: unknown; reason?: unknown } | undefined, now: Date): Promise<{ ok: true }> {
  const plan = body?.plan as PlanId;
  const reason = (body?.reason ?? 'manual') as string;
  if (!PLANS.includes(plan)) throw fail(422, 'VALIDATION', 'plan is unknown');
  if (!['students', 'ai', 'feature', 'manual'].includes(reason)) throw fail(422, 'VALIDATION', 'reason is unknown');
  const current = await planOf(sql, teacherId);
  if (!current.config.plans[plan].offered) throw fail(422, 'VALIDATION', 'This plan is not offered');
  if (current.plan === plan) throw fail(409, 'SAME_PLAN', 'You already have this plan');
  await sql.query(
    `INSERT INTO learning.plan_requests(teacher_id, plan, reason, created_at) VALUES ($1, $2, $3, $4)
     ON CONFLICT (teacher_id, plan) WHERE status = 'open' DO NOTHING`,
    [teacherId, plan, reason, now],
  );
  return { ok: true };
}
