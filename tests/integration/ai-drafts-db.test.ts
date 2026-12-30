/**
 * Stage T8b against a real PostgreSQL: an AI lesson from a transcript. One credit per lesson, the
 * result is a draft (nothing reaches the student), failures and cancels give the credit back, a
 * retryable failure is tried once more, the transcript is gone after processing and a failed one
 * after 24 hours, names and contacts never reach the provider. The provider is a local stand-in.
 */
import { execFileSync } from 'node:child_process';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { Profile } from '@/client/types';
import { createPool, tx, type Sql } from '@/server/db';
import { fakeAi, ProviderError, type PackRequest, type Provider } from '@/server/ai/provider';
import * as drafts from '@/server/services/ai-drafts';
import * as plans from '@/server/services/plans';
import * as students from '@/server/services/students';
import { ensureTeacher } from '@/server/services/teachers';

const DB_URL = process.env.TEST_DATABASE_URL;
const A = { id: '11111111-1111-4111-8111-111111111111', email: 'anna.teacher@example.com' };
const B = { id: '22222222-2222-4222-8222-222222222222', email: 'boris.teacher@example.com' };
const NOW = new Date('2027-03-10T10:00:00Z');
const later = (min: number) => new Date(NOW.getTime() + min * 60_000);
const profile = (firstName: string, lastName?: string): Profile => ({ firstName, ...(lastName ? { lastName } : {}), level: 'A2', native: 'uk', ui: 'uk', timezone: 'Europe/Kyiv', dailyLimit: 10, active: true });
const TEXT = 'Maksym, today we talked about looking after a dog. Look after means доглядати. Brave means сміливий. Call me at +380 67 123 45 67.';

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return 'ok';
  } catch (e) {
    return `${(e as { status?: number }).status} ${(e as { code?: string }).code}`;
  }
}

/** Records what the provider was asked and answers with a script of outcomes. */
function scripted(steps: ('ok' | 'retry' | 'fatal' | 'garbage')[]): Provider & { asked: PackRequest[] } {
  const real = fakeAi();
  const asked: PackRequest[] = [];
  return {
    name: 'fake',
    asked,
    async lessonPack(req) {
      asked.push(req);
      const step = steps.shift() ?? 'ok';
      if (step === 'retry') throw new ProviderError('provider 503', true);
      if (step === 'fatal') throw new ProviderError('provider 404 model_not_found', false, { inputTokens: 50, outputTokens: 0 });
      if (step === 'garbage') return { json: { cards: 'nope' }, inputTokens: 900, outputTokens: 10 };
      return real.lessonPack(req);
    },
  };
}

describe.skipIf(!DB_URL)('Lumi AI drafts on PostgreSQL', () => {
  let pool: pg.Pool;
  let studentId: string;
  let lessonId: string;
  const run = <T>(fn: (sql: Sql) => Promise<T>) => tx(fn, pool);
  const create = (key: string, extra: Record<string, unknown> = {}, teacher = A.id, now = NOW) =>
    run((sql) => drafts.createDraft(sql, teacher, { lessonId, studentId, transcript: TEXT, ...extra }, key, true, now));
  const work = (p: Provider, at = NOW) => drafts.runDrafts(pool, p, () => at);
  const used = async () => (await run((sql) => plans.teacherPlan(sql, A.id, false, NOW))).ai.used;
  const op = async (draftId: string) =>
    (await pool.query('SELECT o.status, o.credit_status, o.attempts, o.input_tokens, o.cards FROM learning.ai_operations o JOIN learning.ai_drafts d ON d.operation_id = o.id WHERE d.id = $1', [draftId])).rows[0];
  const transcriptOf = async (draftId: string) => (await pool.query('SELECT transcript FROM learning.ai_drafts WHERE id = $1', [draftId])).rows[0].transcript as string | null;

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
    studentId = (await run((sql) => students.createStudent(sql, A.id, profile('Maksym', 'Koval'), NOW))).id;
    await pool.query(`INSERT INTO learning.words(student_id, normalized, content, source) VALUES ($1, 'brave', '{"en":"brave","translation":"сміливий","examples":[]}', 'teacher')`, [studentId]);
    lessonId = (await pool.query<{ id: string }>("INSERT INTO learning.lessons(teacher_id, draft) VALUES ($1, '{}') RETURNING id", [A.id])).rows[0]!.id;
  });

  it('one lesson = one credit: queued → ready, cards sorted, the transcript gone, nothing sent to the student', async () => {
    const d = await create('k1');
    expect(d).toMatchObject({ status: 'queued', lessonId, studentId });
    expect(await used()).toBe(1);
    // The same request again (same key) returns the same draft and costs nothing.
    expect((await create('k1')).id).toBe(d.id);
    expect(await used()).toBe(1);

    const p = scripted(['ok']);
    expect(await work(p)).toBe(1);
    const ready = await run((sql) => drafts.getDraft(sql, A.id, d.id));
    expect(ready.status).toBe('ready');
    expect(ready.result!.cards.map((c) => [c.en, c.status])).toEqual([
      ['Look after', 'new'],
      ['Brave', 'exists'],
    ]);
    expect(await op(d.id)).toMatchObject({ status: 'succeeded', credit_status: 'charged', attempts: 1, cards: 2 });
    expect(await transcriptOf(d.id)).toBeNull();
    // The provider never saw the name or the phone number.
    expect(p.asked[0]!.input).not.toMatch(/Maksym|Koval|380/);
    expect(p.asked[0]!.input).toContain('Student, today we talked');
    expect(p.asked[0]!.input).toContain('[phone]');
    // Nothing reached the student: no words added, no notification.
    expect((await pool.query('SELECT count(*)::int AS n FROM learning.words WHERE student_id = $1', [studentId])).rows[0].n).toBe(1);
    expect((await pool.query('SELECT count(*)::int AS n FROM learning.outbox')).rows[0].n).toBe(0);

    // A second generation of the same lesson needs an explicit «yes» and one more credit.
    expect(await code(create('k2'))).toBe('409 ALREADY_GENERATED');
    await create('k3', { regenerate: true }, A.id, later(1));
    expect(await used()).toBe(2);
    expect((await run((sql) => drafts.listDrafts(sql, A.id, lessonId))).map((x) => x.status)).toEqual(['queued', 'ready']);
    expect((await run((sql) => drafts.markApplied(sql, A.id, d.id, NOW))).appliedAt).toBe(NOW.toISOString());
  });

  it('a retryable failure is tried once more; a final failure gives the credit back and allows «try again»', async () => {
    const d = await create('k1');
    await work(scripted(['retry', 'ok']));
    expect((await run((sql) => drafts.getDraft(sql, A.id, d.id))).status).toBe('ready');
    expect(await op(d.id)).toMatchObject({ status: 'succeeded', attempts: 2 });

    const l2 = (await pool.query<{ id: string }>("INSERT INTO learning.lessons(teacher_id, draft) VALUES ($1, '{}') RETURNING id", [A.id])).rows[0]!.id;
    const f = await run((sql) => drafts.createDraft(sql, A.id, { lessonId: l2, studentId, transcript: TEXT }, 'k2', true, NOW));
    await work(scripted(['fatal']));
    const failed = await run((sql) => drafts.getDraft(sql, A.id, f.id));
    expect(failed).toMatchObject({ status: 'failed', error: 'provider', canRetry: true });
    expect(await op(f.id)).toMatchObject({ status: 'failed', credit_status: 'refunded', input_tokens: 50 });
    expect(await used()).toBe(1);

    // «Попробовать снова» reuses the kept text for a new credit; the old draft lets it go.
    const again = await run((sql) => drafts.retryDraft(sql, A.id, f.id, 'k3', true, NOW));
    expect(again).toMatchObject({ status: 'queued', lessonId: l2 });
    expect(await transcriptOf(f.id)).toBeNull();
    expect(await code(run((sql) => drafts.retryDraft(sql, A.id, f.id, 'k4', true, NOW)))).toBe('409 NO_TRANSCRIPT');
    // An answer of the wrong shape twice: «invalid», refunded, billed tokens kept for the budget.
    await work(scripted(['garbage', 'garbage']));
    expect(await run((sql) => drafts.getDraft(sql, A.id, again.id))).toMatchObject({ status: 'failed', error: 'invalid' });
    expect(await op(again.id)).toMatchObject({ status: 'failed', credit_status: 'refunded', attempts: 2, input_tokens: 900 });
  });

  it('cancel before start, stuck drafts, 24-hour purge, and the checks before any credit is taken', async () => {
    const d = await create('k1');
    expect(await run((sql) => drafts.cancelDraft(sql, A.id, d.id, NOW))).toMatchObject({ status: 'cancelled' });
    expect(await used()).toBe(0);
    expect(await transcriptOf(d.id)).toBeNull();
    expect(await work(scripted([]))).toBe(0);

    // A draft whose operation was given up as stuck fails too; its text is purged a day later.
    const s = await create('k2', { regenerate: true });
    await pool.query("UPDATE learning.ai_operations SET status = 'failed', credit_status = 'refunded' WHERE id = (SELECT operation_id FROM learning.ai_drafts WHERE id = $1)", [s.id]);
    expect(await run((sql) => drafts.tidyDrafts(sql, NOW))).toEqual({ failed: 1, purged: 0 });
    expect(await transcriptOf(s.id)).not.toBeNull();
    expect(await run((sql) => drafts.tidyDrafts(sql, later(25 * 60)))).toEqual({ failed: 0, purged: 1 });
    expect(await transcriptOf(s.id)).toBeNull();

    // Another teacher sees nothing; a short text, a foreign lesson or student and no setup are refused for free.
    expect(await code(run((sql) => drafts.getDraft(sql, B.id, d.id)))).toBe('404 NOT_FOUND');
    expect(await code(create('k3', { transcript: 'hi' }))).toBe('422 VALIDATION');
    expect(await code(create('k4', {}, B.id))).toBe('404 NOT_FOUND');
    expect(await code(run((sql) => drafts.createDraft(sql, A.id, { lessonId, studentId, transcript: TEXT }, 'k5', false, NOW)))).toBe('503 AI_DISABLED');
    expect(await used()).toBe(0);
  });
});
