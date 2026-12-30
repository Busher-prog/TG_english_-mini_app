/**
 * Stage T8a against a real PostgreSQL: plans and the active-student limit (archived never count,
 * nothing is deleted), paid features, AI credits (plan first, then bought packs; a failure gives the
 * credit back), one generation per lesson, the platform budget, rate limits, the kill switch, stuck
 * generations, plan requests and the owner’s figures. No AI provider is called here.
 */
import { execFileSync } from 'node:child_process';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { Profile } from '@/client/types';
import { createPool, tx, type Sql } from '@/server/db';
import * as credits from '@/server/services/ai-credits';
import { exportCsv } from '@/server/services/exports';
import * as owner from '@/server/services/owner';
import * as plans from '@/server/services/plans';
import * as students from '@/server/services/students';
import { ensureTeacher } from '@/server/services/teachers';

const DB_URL = process.env.TEST_DATABASE_URL;
const A = { id: '11111111-1111-4111-8111-111111111111', email: 'anna.teacher@example.com' };
const B = { id: '22222222-2222-4222-8222-222222222222', email: 'boris.teacher@example.com' };
const NOW = new Date('2027-03-10T10:00:00Z');
const later = (min: number) => new Date(NOW.getTime() + min * 60_000);
const profile = (firstName: string): Profile => ({ firstName, level: 'A2', native: 'uk', ui: 'uk', timezone: 'Europe/Kyiv', dailyLimit: 10, active: true });

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return 'ok';
  } catch (e) {
    return `${(e as { status?: number }).status} ${(e as { code?: string }).code}`;
  }
}

describe.skipIf(!DB_URL)('Plans, AI credits and the budget on PostgreSQL', () => {
  let pool: pg.Pool;
  const run = <T>(fn: (sql: Sql) => Promise<T>) => tx(fn, pool);
  const setPlan = (plan: string, who = A.id) => run((sql) => owner.setTeacherPlan(sql, who, { plan }, 'owner@example.com', NOW));
  const config = (body: unknown) => run((sql) => plans.saveConfig(sql, body, 'owner@example.com', NOW));
  const reserve = (key: string, extra: Partial<credits.ReserveInput> = {}, now = NOW) =>
    run((sql) => credits.reserve(sql, { teacherId: A.id, operation: 'lesson_pack', key, transcriptChars: 3000, ...extra }, now));
  const lesson = async () => (await pool.query<{ id: string }>("INSERT INTO learning.lessons(teacher_id, draft) VALUES ($1, '{}') RETURNING id", [A.id])).rows[0]!.id;
  const balance = () => run((sql) => plans.teacherPlan(sql, A.id, false, NOW));

  beforeAll(async () => {
    pool = createPool(DB_URL!, 3);
    await pool.query('DROP SCHEMA IF EXISTS learning CASCADE; DROP TABLE IF EXISTS public.lumi_migrations');
    execFileSync('node', ['scripts/migrate.mjs'], { env: { ...process.env, DATABASE_URL: DB_URL! }, stdio: 'pipe' });
  });
  afterAll(async () => pool?.end());
  beforeEach(async () => {
    await pool.query('TRUNCATE learning.teachers, learning.students, learning.platform_config CASCADE');
    await run(async (sql) => {
      await ensureTeacher(sql, A);
      await ensureTeacher(sql, B);
    });
  });

  it('the beta default is Pro; the owner can change it and assign plans one by one', async () => {
    expect((await balance()).plan).toBe('pro');
    await config({ defaultPlan: 'free' });
    expect((await balance()).plan).toBe('free');
    await setPlan('essential');
    const p = await balance();
    expect(p.plan).toBe('essential');
    expect(p.limits.activeStudents).toBe(10);
    expect(p.ai.limit).toBe(50);
    expect(p.next).toEqual({ students: 'pro', ai: 'pro' });
    // Expert is not offered yet: not listed, not suggested.
    expect(p.plans.map((x) => x.id)).toEqual(['free', 'essential', 'pro']);
  });

  it('free: 5 active students; paused counts, archived does not; restoring needs a place; nothing is deleted on a downgrade', async () => {
    await setPlan('free');
    const ids: string[] = [];
    for (const n of ['a', 'b', 'c', 'd', 'e']) ids.push((await run((sql) => students.createStudent(sql, A.id, profile(n), NOW))).id);
    await run((sql) => students.setStatus(sql, A.id, ids[0], { status: 'paused' }, NOW));
    expect(await code(run((sql) => students.createStudent(sql, A.id, profile('f'), NOW)))).toBe('402 PLAN_LIMIT');
    await run((sql) => students.setStatus(sql, A.id, ids[1], { status: 'archived' }, NOW));
    const sixth = await run((sql) => students.createStudent(sql, A.id, profile('f'), NOW));
    expect(await code(run((sql) => students.setStatus(sql, A.id, ids[1], { status: 'active' }, NOW)))).toBe('402 PLAN_LIMIT');
    // Teacher B has their own count.
    await run((sql) => students.createStudent(sql, B.id, profile('z'), NOW));

    // Pro → free with 8 students: all stay, none can be added.
    await setPlan('pro');
    for (const n of ['g', 'h']) await run((sql) => students.createStudent(sql, A.id, profile(n), NOW));
    await setPlan('free');
    expect((await run((sql) => students.listStudents(sql, A.id, NOW))).length).toBe(8);
    expect((await balance()).students).toEqual({ used: 7, limit: 5 });
    expect(await code(run((sql) => students.createStudent(sql, A.id, profile('i'), NOW)))).toBe('402 PLAN_LIMIT');
    expect(sixth.id).toBeTruthy();
  });

  it('paid features are checked on the server', async () => {
    await setPlan('free');
    expect(await code(run((sql) => plans.assertFeature(sql, A.id, 'exports')))).toBe('402 FEATURE_LOCKED');
    expect(await code(run((sql) => plans.assertFeature(sql, A.id, 'packages')))).toBe('402 FEATURE_LOCKED');
    await setPlan('essential');
    expect(await code(run((sql) => plans.assertFeature(sql, A.id, 'exports')))).toBe('ok');
    expect(await code(run((sql) => exportCsv(sql, A.id, 'students', NOW)))).toBe('ok');
    expect(await code(run((sql) => plans.assertFeature(sql, A.id, 'parentReports')))).toBe('402 FEATURE_LOCKED');
  });

  it('credits: the plan first, then bought ones; a failure gives the credit back to where it came from', async () => {
    await setPlan('free');
    for (let i = 0; i < 5; i++) {
      const r = await reserve(`k${i}`);
      await run((sql) => credits.startAttempt(sql, r.id, NOW));
      await run((sql) => credits.finishSucceeded(sql, r.id, { inputTokens: 4000, outputTokens: 2000, cards: 12 }, NOW));
    }
    expect((await balance()).ai).toMatchObject({ used: 5, limit: 5, purchased: 0, cards: 60, renewsOn: '2027-04-01' });
    expect(await code(reserve('k5'))).toBe('402 AI_LIMIT');

    await run((sql) => owner.grantCredits(sql, A.id, { lessons: 2, reason: 'AI Pack test' }, 'owner@example.com', NOW));
    const bought = await reserve('k6');
    expect((await balance()).ai.purchased).toBe(1);
    await run((sql) => credits.finishFailed(sql, bought.id, 'provider error', NOW));
    expect((await balance()).ai.purchased).toBe(2);

    // Next month the plan credits are back; bought ones stay.
    const april = new Date('2027-04-02T10:00:00Z');
    const r = await reserve('k7', {}, april);
    const p = await run((sql) => plans.teacherPlan(sql, A.id, false, april));
    expect(p.ai).toMatchObject({ used: 1, purchased: 2 });
    // A failed plan credit is free again.
    await run((sql) => credits.finishFailed(sql, r.id, 'invalid answer', april));
    expect((await run((sql) => plans.teacherPlan(sql, A.id, false, april))).ai.used).toBe(0);
  });

  it('the same request twice reserves once; one generation per lesson unless the teacher asks to regenerate', async () => {
    const l = await lesson();
    const first = await reserve('same', { lessonId: l });
    const again = await reserve('same', { lessonId: l });
    expect(again).toMatchObject({ id: first.id, repeated: true });
    expect(await code(reserve('other', { lessonId: l }))).toBe('409 AI_BUSY');
    await run((sql) => credits.finishSucceeded(sql, first.id, { inputTokens: 100, outputTokens: 100, cards: 3 }, NOW));
    expect(await code(reserve('third', { lessonId: l }))).toBe('409 ALREADY_GENERATED');
    expect(await code(reserve('fourth', { lessonId: l, regenerate: true }))).toBe('ok');
    expect((await balance()).ai.used).toBe(2);
  });

  it('the platform budget stops new requests before it can be passed, and counts the real cost', async () => {
    // Prices fixed here, not the defaults. Worst case of one request: 1500 + 1000 tokens in, 6000 out → about 1.2 cents.
    await config({ ai: { dailyBudgetEur: 0.03, monthlyBudgetEur: 1, inputEurPerMTok: 0.25, outputEurPerMTok: 2, maxOutputTokens: 6000 } });
    const a = await reserve('b1');
    const b = await reserve('b2');
    expect(await code(reserve('b3'))).toBe('503 AI_BUDGET');
    // Finished cheaper than the worst case: room again.
    await run((sql) => credits.finishSucceeded(sql, a.id, { inputTokens: 2000, outputTokens: 1000, cards: 5 }, NOW));
    await run((sql) => credits.finishFailed(sql, b.id, 'error', NOW));
    expect(await code(reserve('b3'))).toBe('ok');
    const o = await run((sql) => owner.overview(sql, NOW));
    expect(o.budget.dailyBudgetEur).toBe(0.03);
    expect(o.ai).toMatchObject({ total: 3, succeeded: 1, failed: 1, avgInputTokens: 2000 });
    // The monthly cap works the same way.
    await config({ ai: { dailyBudgetEur: 1, monthlyBudgetEur: 1 } });
    await pool.query("UPDATE learning.ai_operations SET actual_cost_eur = 0.995, created_at = '2027-03-01T00:00:00Z' WHERE id = $1", [a.id]);
    expect(await code(reserve('b4'))).toBe('503 AI_BUDGET');
  });

  it('rate limits, the kill switch, the text length and an archived student', async () => {
    await config({ ai: { teacherPerHour: 2 } });
    await reserve('r1');
    await reserve('r2');
    expect(await code(reserve('r3'))).toBe('429 RATE_LIMITED');
    expect(await code(reserve('r3', {}, later(61)))).toBe('ok');
    await config({ ai: { enabled: false } });
    expect(await code(reserve('r4', {}, later(200)))).toBe('503 AI_DISABLED');
    await config({ ai: { enabled: true } });
    expect(await code(reserve('r5', { transcriptChars: 60_001 }, later(200)))).toBe('413 TOO_LONG');
    const s = await run((sql) => students.createStudent(sql, A.id, profile('x'), NOW));
    await run((sql) => students.setStatus(sql, A.id, s.id, { status: 'archived' }, NOW));
    expect(await code(reserve('r6', { studentId: s.id }, later(200)))).toBe('409 STUDENT_ARCHIVED');
  });

  it('retries are limited and a stuck generation gives everything back', async () => {
    const r = await reserve('t1');
    await run((sql) => credits.startAttempt(sql, r.id, NOW));
    await run((sql) => credits.startAttempt(sql, r.id, NOW));
    expect(await run((sql) => credits.startAttempt(sql, r.id, NOW))).toBeNull();
    expect(await code(run((sql) => credits.startAttempt(sql, r.id, NOW)))).toBe('409 AI_DONE');
    expect((await balance()).ai.used).toBe(0);
    await reserve('t2');
    expect(await run((sql) => credits.expireStale(sql, later(5)))).toBe(0);
    expect(await run((sql) => credits.expireStale(sql, later(16)))).toBe(1);
    expect((await balance()).ai.used).toBe(0);
  });

  it('«хочу тариф»: one open request per plan; assigning the plan closes it; the config is validated', async () => {
    await setPlan('free');
    await run((sql) => plans.requestPlan(sql, A.id, { plan: 'essential', reason: 'students' }, NOW));
    await run((sql) => plans.requestPlan(sql, A.id, { plan: 'essential', reason: 'ai' }, NOW));
    expect(await code(run((sql) => plans.requestPlan(sql, A.id, { plan: 'free' }, NOW)))).toBe('409 SAME_PLAN');
    expect(await code(run((sql) => plans.requestPlan(sql, A.id, { plan: 'expert' }, NOW)))).toBe('422 VALIDATION');
    expect((await run((sql) => owner.listRequests(sql))).filter((r) => r.status === 'open')).toHaveLength(1);
    expect((await balance()).requested).toEqual(['essential']);
    await setPlan('essential');
    expect((await run((sql) => owner.listRequests(sql)))[0]!.status).toBe('done');
    const t = (await run((sql) => owner.listTeachers(sql, NOW))).find((x) => x.id === A.id)!;
    expect(t).toMatchObject({ plan: 'essential', assigned: true, requested: [] });

    expect(await code(config({ ai: { dailyBudgetEur: 50, monthlyBudgetEur: 20 } }))).toBe('422 VALIDATION');
    expect(await code(config({ plans: { free: { aiLessons: -1 } } }))).toBe('422 VALIDATION');
    expect(await code(config({ ai: { model: 'bad model!' } }))).toBe('422 VALIDATION');
    expect(owner.isOwner('X@Example.com')).toBe(false);
  });
});
