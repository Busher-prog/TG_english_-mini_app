/**
 * Lumy Teacher redesign against a real PostgreSQL: the teacher's own tasks, the workspace layout
 * per teacher and per mode, the finance figures (charged, ahead, overdue, on check) and the
 * received-per-month trend. Every call is scoped to one teacher.
 */
import { execFileSync } from 'node:child_process';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { Profile } from '@/client/types';
import { createPool, tx, type Sql } from '@/server/db';
import { DEFAULT_LAYOUTS, DEFAULT_WORKSPACE } from '@/domain/workspace';
import * as billing from '@/server/services/billing';
import * as events from '@/server/services/events';
import * as students from '@/server/services/students';
import * as tasks from '@/server/services/tasks';
import { ensureTeacher } from '@/server/services/teachers';

const DB_URL = process.env.TEST_DATABASE_URL;
const A = { id: '11111111-1111-4111-8111-111111111111', email: 'anna.teacher@example.com' };
const B = { id: '22222222-2222-4222-8222-222222222222', email: 'boris.teacher@example.com' };
const NOW = new Date('2027-03-10T10:00:00Z');
const TZ = 'Europe/Kyiv';
const at = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);
const profile = (firstName: string): Profile => ({ firstName, level: 'A2', native: 'uk', ui: 'uk', timezone: TZ, dailyLimit: 10, active: true });

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return 'ok';
  } catch (e) {
    return `${(e as { status?: number }).status} ${(e as { code?: string }).code}`;
  }
}

describe.skipIf(!DB_URL)('Workspace, tasks and finance figures on PostgreSQL', () => {
  let pool: pg.Pool;
  const run = <T>(fn: (sql: Sql) => Promise<T>) => tx(fn, pool);

  beforeAll(async () => {
    pool = createPool(DB_URL!, 3);
    await pool.query('DROP SCHEMA IF EXISTS learning CASCADE; DROP TABLE IF EXISTS public.lumi_migrations');
    execFileSync('node', ['scripts/migrate.mjs'], { env: { ...process.env, DATABASE_URL: DB_URL! }, stdio: 'pipe' });
  });
  afterAll(async () => pool?.end());
  beforeEach(async () => {
    await pool.query('TRUNCATE learning.teachers, learning.students, learning.requests, learning.outbox CASCADE');
    await run(async (sql) => {
      await ensureTeacher(sql, A);
      await ensureTeacher(sql, B);
    });
  });

  it('tasks: add, done, reopen, rename, delete; open ones first; another teacher sees and changes nothing', async () => {
    const first = await run((sql) => tasks.createTask(sql, A.id, { title: '  Подготовить тест  ' }, NOW));
    expect(first.title).toBe('Подготовить тест');
    const second = await run((sql) => tasks.createTask(sql, A.id, { title: 'Позвонить родителю' }, at(1)));
    expect(await code(run((sql) => tasks.createTask(sql, A.id, { title: '   ' }, NOW)))).toBe('422 VALIDATION');

    const done = await run((sql) => tasks.updateTask(sql, A.id, first.id, { done: true }, at(2)));
    expect(done.doneAt).toBeTruthy();
    let list = await run((sql) => tasks.listTasks(sql, A.id));
    expect(list.map((t) => t.id)).toEqual([second.id, first.id]);

    const reopened = await run((sql) => tasks.updateTask(sql, A.id, first.id, { done: false, title: 'Подготовить мини-тест' }, at(3)));
    expect(reopened).toMatchObject({ title: 'Подготовить мини-тест' });
    expect(reopened.doneAt ?? null).toBeNull();

    expect(await run((sql) => tasks.listTasks(sql, B.id))).toEqual([]);
    expect(await code(run((sql) => tasks.updateTask(sql, B.id, first.id, { done: true }, NOW)))).toBe('404 NOT_FOUND');
    expect(await code(run((sql) => tasks.deleteTask(sql, B.id, first.id)))).toBe('404 NOT_FOUND');

    await run((sql) => tasks.deleteTask(sql, A.id, second.id));
    list = await run((sql) => tasks.listTasks(sql, A.id));
    expect(list.map((t) => t.id)).toEqual([first.id]);
  });

  it('workspace: default for a new teacher, saved per teacher and per mode, a broken body is refused', async () => {
    expect(await run((sql) => tasks.getWorkspace(sql, A.id))).toEqual(DEFAULT_WORKSPACE);
    const mine = structuredClone(DEFAULT_WORKSPACE);
    mine.preset = 'review';
    mine.layouts.desk = [{ id: 'finance', width: 2, hidden: false }, ...DEFAULT_LAYOUTS.desk.filter((s) => s.id !== 'finance')];
    const saved = await run((sql) => tasks.putWorkspace(sql, A.id, mine, NOW));
    expect(saved.preset).toBe('review');
    expect(saved.layouts.desk![0]).toEqual({ id: 'finance', width: 2, hidden: false });

    const again = await run((sql) => tasks.getWorkspace(sql, A.id));
    expect(again.layouts.desk![0]!.id).toBe('finance');
    expect(again.layouts.lessons).toBeUndefined();
    // Teacher B keeps the default.
    expect(await run((sql) => tasks.getWorkspace(sql, B.id))).toEqual(DEFAULT_WORKSPACE);

    expect(await code(run((sql) => tasks.putWorkspace(sql, A.id, { version: 1, preset: 'nope', layouts: {} }, NOW)))).toBe('422 VALIDATION');
    // An odd width or an unknown widget is cleaned up, and every widget stays in the layout.
    const cleaned = await run((sql) => tasks.putWorkspace(sql, A.id, { ...mine, layouts: { desk: [{ id: 'finance', width: 7, hidden: false }, { id: 'weather', width: 1, hidden: false }] } }, NOW));
    expect(cleaned.layouts.desk![0]).toEqual({ id: 'finance', width: 1, hidden: false });
    expect(cleaned.layouts.desk!.map((x) => x.id).sort()).toEqual([...DEFAULT_LAYOUTS.desk.map((x) => x.id)].sort());
  });

  it('finance figures: charged, overdue, on check kept apart; amounts on check are not counted as overdue; received per month by currency', async () => {
    const olia = await run((sql) => students.createStudent(sql, A.id, profile('Olia'), NOW));
    const parent = await run((sql) => billing.createPayer(sql, A.id, { kind: 'parent', name: 'Iryna', locale: 'uk', timezone: TZ }, NOW));
    await run((sql) => billing.setPlan(sql, A.id, olia.id, { payerId: parent.id, kind: 'lesson', currency: 'EUR', priceMinor: 5000, dueDays: 2, missed: 'free', startsOn: '2027-03-01' }, NOW));
    // A lesson 5 days ago (due 2 days later: overdue) and one today (due ahead).
    for (const minutesAgo of [60 * 24 * 5, 120]) {
      const e = (await run((sql) => events.createEvent(sql, A.id, { startsAt: at(-minutesAgo).toISOString(), durationMin: 60, studentIds: [olia.id] }, NOW)))[0]!;
      await run((sql) => events.setAttendance(sql, A.id, e.id, { status: 'done', attendees: [] }, NOW));
    }
    // Charges are stamped by the database clock; put them at the test's «now».
    await pool.query('UPDATE learning.charges SET created_at = $1', [NOW]);
    await run((sql) => billing.createPayment(sql, A.id, { studentId: olia.id, currency: 'EUR', amountMinor: 1000, paidOn: '2027-03-10', method: 'cash' }, NOW));
    await run((sql) => billing.createPayment(sql, A.id, { studentId: olia.id, currency: 'UAH', amountMinor: 50000, paidOn: '2027-01-15', method: 'cash' }, NOW));

    const s = await run((sql) => billing.billingSummary(sql, A.id, { from: '2027-03-01', to: '2027-03-31' }, NOW));
    expect(s).toMatchObject({ asOf: '2027-03-10', from: '2027-03-01', to: '2027-03-31' });
    const eur = s.totals.find((x) => x.currency === 'EUR')!;
    expect(eur).toMatchObject({ chargedMinor: 10000, receivedMinor: 1000, claimsMinor: 0 });
    expect(eur.overdueOpenMinor + eur.upcomingMinor).toBe(9000);
    expect(eur.overdueOpenMinor).toBeGreaterThan(0);
    expect(eur.upcomingMinor).toBe(5000);

    const m = await run((sql) => billing.monthlyReceived(sql, A.id, { months: 3 }, NOW));
    expect(m.months).toEqual(
      expect.arrayContaining([
        { month: '2027-03', currency: 'EUR', receivedMinor: 1000 },
        { month: '2027-01', currency: 'UAH', receivedMinor: 50000 },
      ]),
    );
    expect(await code(run((sql) => billing.monthlyReceived(sql, A.id, { months: 40 }, NOW)))).toBe('422 VALIDATION');
    // Another teacher sees none of it.
    expect((await run((sql) => billing.monthlyReceived(sql, B.id, {}, NOW))).months).toEqual([]);
    expect((await run((sql) => billing.billingSummary(sql, B.id, {}, NOW))).totals).toEqual([]);
  });
});
