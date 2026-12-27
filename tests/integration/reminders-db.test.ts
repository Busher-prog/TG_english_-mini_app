/**
 * Stage T7 against a real PostgreSQL: the automatic reminder scenario (-2, 0, +3 days), quiet
 * hours, one financial message a day, «Я оплатил» stopping the steps, a new due date starting a new
 * schedule, the question to the teacher after the last step, package notices, unknown delivery,
 * archived students; CSV import from Notion and exports.
 */
import { execFileSync } from 'node:child_process';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { Profile } from '@/client/types';
import { createPool, tx, type Sql } from '@/server/db';
import { deliverDue } from '@/server/outbox';
import * as billing from '@/server/services/billing';
import * as events from '@/server/services/events';
import { exportCsv } from '@/server/services/exports';
import * as imports from '@/server/services/imports';
import * as reminders from '@/server/services/reminders';
import * as students from '@/server/services/students';
import { ensureTeacher } from '@/server/services/teachers';

const DB_URL = process.env.TEST_DATABASE_URL;
const A = { id: '11111111-1111-4111-8111-111111111111', email: 'anna.teacher@example.com' };
const B = { id: '22222222-2222-4222-8222-222222222222', email: 'boris.teacher@example.com' };
const TZ = 'Europe/Kyiv';
/** 10:30 in Kyiv on that date (UTC+2 in March before the switch). */
const at = (date: string, hm = '08:30') => new Date(`${date}T${hm}:00Z`);
const D0 = '2027-03-10';
const profile = (firstName: string): Profile => ({ firstName, level: 'A2', native: 'uk', ui: 'uk', timezone: TZ, dailyLimit: 10, active: true });

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return 'ok';
  } catch (e) {
    return `${(e as { status?: number }).status} ${(e as { code?: string }).code}`;
  }
}

describe.skipIf(!DB_URL)('Reminders and import on PostgreSQL', () => {
  let pool: pg.Pool;
  const run = <T>(fn: (sql: Sql) => Promise<T>) => tx(fn, pool);
  const sent: { method: string; params: Record<string, unknown> }[] = [];
  let failNext: Error | null = null;
  const bot = {
    call: async (method: string, params: Record<string, unknown>) => {
      if (failNext) {
        const e = failNext;
        failNext = null;
        throw e;
      }
      sent.push({ method, params });
      return {} as never;
    },
  };
  const student = async (name: string) => (await run((sql) => students.createStudent(sql, A.id, profile(name), at(D0)))).id;
  const parent = async (name: string, tg: number) => {
    const p = await run((sql) => billing.createPayer(sql, A.id, { kind: 'parent', name, locale: 'ru', timezone: TZ }, at(D0)));
    await pool.query('UPDATE learning.payers SET telegram_id = $2, confirmed_at = now() WHERE id = $1', [p.id, tg]);
    return p.id;
  };
  const plan = (now: Date) => run((sql) => reminders.planPaymentReminders(sql, now));
  const deliver = (now: Date) => deliverDue(pool, bot, now, 'https://x.test');
  const queuedPay = async () => (await pool.query<{ request_id: string }>(`SELECT event->>'requestId' AS request_id FROM learning.outbox WHERE event->>'kind' = 'pay' ORDER BY run_at DESC, id DESC LIMIT 1`)).rows[0]?.request_id;
  const turnOn = (extra: Record<string, unknown> = {}) => run((sql) => reminders.putRules(sql, A.id, { enabled: true, ...extra }, at(D0)));

  beforeAll(async () => {
    pool = createPool(DB_URL!, 3);
    await pool.query('DROP SCHEMA IF EXISTS learning CASCADE; DROP TABLE IF EXISTS public.lumi_migrations');
    execFileSync('node', ['scripts/migrate.mjs'], { env: { ...process.env, DATABASE_URL: DB_URL! }, stdio: 'pipe' });
  });
  afterAll(async () => pool?.end());
  beforeEach(async () => {
    sent.length = 0;
    failNext = null;
    await pool.query('TRUNCATE learning.teachers, learning.students, learning.requests, learning.outbox CASCADE');
    await run(async (sql) => {
      await ensureTeacher(sql, A);
      await ensureTeacher(sql, B);
    });
    await pool.query('UPDATE learning.teachers SET telegram_id = 5001 WHERE id = $1', [A.id]);
  });

  it('scenario -2/0/+3: preview, once per step, quiet hours, partial payment, «Я оплатил», new due date, then the teacher decides', async () => {
    const olia = await student('Olia');
    const payer = await parent('Iryna', 8001);
    await run((sql) => billing.setPlan(sql, A.id, olia, { payerId: payer, kind: 'lesson', currency: 'EUR', priceMinor: 5000, dueDays: 2, missed: 'free', startsOn: '2027-03-01' }, at(D0)));
    await run((sql) => billing.createCharge(sql, A.id, { studentId: olia, kind: 'manual', currency: 'EUR', amountMinor: 5000, title: 'March', dueOn: '2027-03-12' }, at(D0)));

    // Off by default: nothing is queued; the preview shows what turning on would do.
    expect(await plan(at(D0))).toBe(0);
    const pv = await run((sql) => reminders.preview(sql, A.id, { enabled: true }, 14, at(D0)));
    expect(pv.items.map((i) => [i.date, i.step, i.final, i.amountMinor])).toEqual([
      ['2027-03-10', -2, false, 5000],
      ['2027-03-12', 0, false, 5000],
      ['2027-03-15', 3, true, 5000],
    ]);
    expect(pv.items[0]!.text).toContain('Olia: осталось внести 50 EUR');

    await turnOn();
    // Before the send time (09:30 in Kyiv) and in quiet hours nothing goes; at 10:30 one message.
    expect(await plan(at(D0, '07:30'))).toBe(0);
    expect(await plan(at(D0))).toBe(1);
    expect(await plan(at(D0, '09:00'))).toBe(0);
    await deliver(at(D0));
    expect(sent).toHaveLength(1);
    expect(sent[0]!.params.chat_id).toBe('8001');
    expect(String(sent[0]!.params.text)).toContain('50 EUR');

    // Due day: partial payment before sending — the message says what is left.
    expect(await plan(at('2027-03-11'))).toBe(0);
    expect(await plan(at('2027-03-12', '20:00'))).toBe(0); // 22:00 in Kyiv: quiet hours
    expect(await plan(at('2027-03-12'))).toBe(1);
    await run((sql) => billing.createPayment(sql, A.id, { studentId: olia, currency: 'EUR', amountMinor: 2000, paidOn: '2027-03-12', method: 'card' }, at('2027-03-12')));
    await deliver(at('2027-03-12', '08:31'));
    expect(String(sent[1]!.params.text)).toContain('30 EUR');

    // «Я оплатил»: the +3 step does not go out.
    const req = await queuedPay();
    expect(await run((sql) => billing.claimFromTelegram(sql, 8001, req!, at('2027-03-13', '10:00')))).toBe('created');
    expect(await plan(at('2027-03-15'))).toBe(0);
    // Rejected with a new due date: a new schedule (-2 on the 18th).
    const claim = (await pool.query<{ id: string }>('SELECT id FROM learning.payment_claims')).rows[0]!;
    await run((sql) => billing.resolveClaim(sql, A.id, claim.id, { decision: 'reject', reason: 'not found', dueOn: '2027-03-20' }, at('2027-03-15', '09:00')));
    await deliver(at('2027-03-15', '09:01'));
    const pv2 = await run((sql) => reminders.preview(sql, A.id, {}, 14, at('2027-03-16')));
    expect(pv2.items.map((i) => [i.date, i.step])).toEqual([
      ['2027-03-18', -2],
      ['2027-03-20', 0],
      ['2027-03-23', 3],
    ]);
    // The cron delivers right after planning: a queued message counts for that day.
    for (const d of ['2027-03-18', '2027-03-20', '2027-03-23']) {
      expect(await plan(at(d))).toBe(1);
      await deliver(at(d, '08:31'));
    }
    // After the last step: the teacher is asked, and the payments screen marks the row.
    await deliver(at('2027-03-23', '08:35'));
    const toTeacher = sent.filter((m) => m.params.chat_id === '5001');
    expect(toTeacher.some((m) => String(m.params.text).includes('последнее напоминание'))).toBe(true);
    const summary = await run(async (sql) => reminders.withReminders(sql, A.id, await billing.billingSummary(sql, A.id, {}, at('2027-03-23')), at('2027-03-23')));
    expect(summary.rows.find((r) => r.studentId === olia)).toMatchObject({ escalated: true });
    // No more steps afterwards.
    expect(await plan(at('2027-03-24'))).toBe(0);

    // The journal: sent, cancelled (claim), and the rejection message.
    const log = await run((sql) => reminders.reminderLog(sql, A.id, 50));
    expect(log.filter((l) => l.kind === 'auto').map((l) => l.state)).toEqual(['sent', 'sent', 'sent', 'sent', 'sent']);
    expect(log.some((l) => l.kind === 'rejection')).toBe(true);
    // Teacher B sees none of it.
    expect(await run((sql) => reminders.reminderLog(sql, B.id, 50))).toEqual([]);
  });

  it('one financial message a day: two currencies go on two days; manual first means the step waits; archived students stop', async () => {
    const ivan = await student('Ivan');
    const payer = await parent('Petro', 8002);
    await run((sql) => billing.setPlan(sql, A.id, ivan, { payerId: payer, kind: 'lesson', currency: 'EUR', priceMinor: 5000, dueDays: 2, missed: 'free', startsOn: '2027-03-01' }, at(D0)));
    await run((sql) => billing.createCharge(sql, A.id, { studentId: ivan, kind: 'manual', currency: 'EUR', amountMinor: 4000, dueOn: '2027-03-12' }, at(D0)));
    await run((sql) => billing.createCharge(sql, A.id, { studentId: ivan, kind: 'manual', currency: 'UAH', amountMinor: 90000, dueOn: '2027-03-12' }, at(D0)));
    await turnOn();
    const pv = await run((sql) => reminders.preview(sql, A.id, {}, 3, at(D0)));
    expect(pv.items.map((i) => [i.date, i.currency])).toEqual([
      ['2027-03-10', 'EUR'],
      ['2027-03-11', 'UAH'],
      ['2027-03-12', 'EUR'],
    ]);
    // A manual «Напомнить» earlier today takes the day.
    expect(await run((sql) => billing.remind(sql, A.id, payer, 'EUR', at(D0, '08:00')))).toMatchObject({ ok: true });
    expect(await plan(at(D0))).toBe(0);
    expect((await run((sql) => reminders.preview(sql, A.id, {}, 2, at(D0)))).items[0]).toMatchObject({ blocked: 'daily_limit' });
    await deliver(at(D0, '08:01'));
    expect(await plan(at(D0))).toBe(0);
    expect(await plan(at('2027-03-11'))).toBe(1);
    // Archived: no automatic reminders, the history stays.
    await run((sql) => students.setStatus(sql, A.id, ivan, { status: 'archived' }, at('2027-03-11', '09:00')));
    expect(await plan(at('2027-03-12'))).toBe(0);
    expect((await run((sql) => reminders.preview(sql, A.id, {}, 7, at('2027-03-12')))).items).toEqual([]);
    expect((await run((sql) => billing.studentBilling(sql, A.id, ivan, at('2027-03-12')))).charges).toHaveLength(2);
  });

  it('unknown delivery is not repeated; an excluded student or an unlinked payer gets nothing; the copy text is offered', async () => {
    const lena = await student('Lena');
    const payer = await parent('Oksana', 8003);
    await run((sql) => billing.setPlan(sql, A.id, lena, { payerId: payer, kind: 'lesson', currency: 'USD', priceMinor: 3000, dueDays: 2, missed: 'free', startsOn: '2027-03-01' }, at(D0)));
    await run((sql) => billing.createCharge(sql, A.id, { studentId: lena, kind: 'manual', currency: 'USD', amountMinor: 3000, dueOn: '2027-03-10' }, at(D0)));
    await turnOn();
    expect(await plan(at(D0))).toBe(1);
    failNext = new Error('socket hang up');
    await deliver(at(D0));
    await deliver(at(D0, '09:00'));
    expect(sent).toHaveLength(0);
    const log = await run((sql) => reminders.reminderLog(sql, A.id, 10));
    expect(log[0]).toMatchObject({ state: 'unknown', kind: 'auto', currency: 'USD', amountMinor: 3000 });

    // Excluded student: no steps; manual «Напомнить» still possible.
    await run((sql) => reminders.putRules(sql, A.id, { excludedStudentIds: [lena] }, at(D0)));
    expect((await run((sql) => reminders.preview(sql, A.id, {}, 7, at('2027-03-13')))).items).toEqual([]);
    expect(await code(run((sql) => reminders.putRules(sql, B.id, { excludedStudentIds: [lena] }, at(D0))))).toBe('404 NOT_FOUND');
    await run((sql) => reminders.putRules(sql, A.id, { excludedStudentIds: [] }, at(D0)));
    // Unlinked payer: the preview says so; nothing is queued.
    await pool.query('UPDATE learning.payers SET telegram_id = NULL WHERE id = $1', [payer]);
    const pv = await run((sql) => reminders.preview(sql, A.id, {}, 7, at('2027-03-13')));
    expect(pv.items[0]).toMatchObject({ blocked: 'not_linked', step: 3, final: true });
    expect(await plan(at('2027-03-13'))).toBe(0);
    // Validation: send time inside quiet hours, bad steps, too long template.
    expect(await code(run((sql) => reminders.putRules(sql, A.id, { sendAt: '22:00' }, at(D0))))).toBe('422 SEND_IN_QUIET');
    expect(await code(run((sql) => reminders.putRules(sql, A.id, { offsets: [] }, at(D0))))).toBe('422 VALIDATION');
    expect(await code(run((sql) => reminders.putRules(sql, A.id, { templates: { ru: 'x'.repeat(1001) } }, at(D0))))).toBe('422 VALIDATION');
  });

  it('own template and test send to the teacher; package notices at 1 and 0 unless the renewal is paid; a stale claim reminds the teacher', async () => {
    const maks = await student('Maks');
    const payer = await parent('Svitlana', 8004);
    await run((sql) => billing.setPlan(sql, A.id, maks, { payerId: payer, kind: 'package', currency: 'EUR', priceMinor: 16000, packageSize: 8, dueDays: 3, missed: 'free', startsOn: '2027-03-01' }, at(D0)));
    await run((sql) => billing.createPackage(sql, A.id, { studentId: maks, size: 8, priceMinor: 0, currency: 'EUR', opening: true, usedBefore: 6 }, at(D0)));
    await turnOn({ templates: { ru: 'Добрый день! За {{period}} осталось {{balance}} {{currency}} до {{dueDate}} ({{name}}).' } });
    const test = await run((sql) => reminders.testReminder(sql, A.id, {}, at(D0)));
    expect(test).toMatchObject({ ok: true });
    expect(test.text).toContain('60 EUR');
    expect(test.text).toContain('Оля');

    // A lesson: one left → notice.
    const lesson = (await run((sql) => events.createEvent(sql, A.id, { startsAt: at(D0, '06:00').toISOString(), durationMin: 60, studentIds: [maks] }, at(D0))))[0]!;
    await run((sql) => events.setAttendance(sql, A.id, lesson.id, { status: 'done', attendees: [] }, at(D0)));
    expect(await plan(at(D0))).toBe(1);
    await deliver(at(D0));
    const notice = sent.find((m) => m.params.chat_id === '8004')!;
    expect(String(notice.params.text)).toContain('осталось одно занятие');
    // Renewal offered (pending package charge) and paid: no notice at 0.
    await run((sql) => billing.createPackage(sql, A.id, { studentId: maks, size: 8, priceMinor: 16000, currency: 'EUR' }, at(D0)));
    await run((sql) => billing.createPayment(sql, A.id, { studentId: maks, currency: 'EUR', amountMinor: 16000, paidOn: D0, method: 'transfer' }, at(D0)));
    const l2 = (await run((sql) => events.createEvent(sql, A.id, { startsAt: at('2027-03-11', '06:00').toISOString(), durationMin: 60, studentIds: [maks] }, at('2027-03-11'))))[0]!;
    await run((sql) => events.setAttendance(sql, A.id, l2.id, { status: 'done', attendees: [] }, at('2027-03-11')));
    expect(await plan(at('2027-03-11'))).toBe(0);

    // A claim with no decision for 48 hours: one message to the teacher.
    await run((sql) => billing.createCharge(sql, A.id, { studentId: maks, kind: 'manual', currency: 'EUR', amountMinor: 1000, dueOn: '2027-03-20' }, at('2027-03-11')));
    await run((sql) => billing.remind(sql, A.id, payer, 'EUR', at('2027-03-12')));
    const req = await queuedPay();
    await run((sql) => billing.claimFromTelegram(sql, 8004, req!, at('2027-03-12')));
    const before = (await pool.query(`SELECT count(*)::int AS n FROM learning.outbox WHERE dedup LIKE 'claim-stale/%'`)).rows[0].n;
    await plan(at('2027-03-13'));
    expect((await pool.query(`SELECT count(*)::int AS n FROM learning.outbox WHERE dedup LIKE 'claim-stale/%'`)).rows[0].n).toBe(before);
    await plan(at('2027-03-14', '09:00'));
    await plan(at('2027-03-14', '10:00'));
    expect((await pool.query(`SELECT count(*)::int AS n FROM learning.outbox WHERE dedup LIKE 'claim-stale/%'`)).rows[0].n).toBe(1);
  });

  it('CSV import: preview, duplicates and problem rows, commit, repeat adds nothing and sends nothing; exports', async () => {
    const csv = [
      'Ученик;Группа;Валюта;Тариф;Цена;Оплачено занятий;Использовано;Долг;Срок оплаты;Плательщик',
      'Оля Коваль;Среда;EUR;за занятие;50;;;120;15.03.2027;Ирина',
      'Макс;;грн;пакет;4 000;8;5;;;',
      'Оля Коваль;Среда;EUR;за занятие;50;;;120;15.03.2027;Ирина',
      'Тарас;;PLN;за занятие;50;;;10;;',
      ';;;;;;;;;',
      'Іван;Среда;;;;;;;;',
    ].join('\n');
    const pv = await run((sql) => imports.previewImport(sql, A.id, { csv, filename: 'notion.csv' }, at(D0)));
    expect(pv.mapping).toMatchObject({ name: 0, group: 1, currency: 2, plan: 3, price: 4, paidLessons: 5, usedLessons: 6, debt: 7, dueOn: 8, payer: 9 });
    expect(pv.rows.map((r) => r.action)).toEqual(['new', 'new', 'duplicate', 'error', 'new']);
    expect(pv.rows[3]!.problems.join(' ')).toContain('PLN');
    // Nothing changed yet.
    expect((await pool.query('SELECT count(*)::int AS n FROM learning.students')).rows[0].n).toBe(0);
    expect(await code(run((sql) => imports.commitImport(sql, B.id, pv.id, {}, at(D0))))).toBe('404 NOT_FOUND');

    const report = await run((sql) => imports.commitImport(sql, A.id, pv.id, { timezone: TZ }, at(D0)));
    expect(report).toMatchObject({ created: 3, attached: 0, skipped: 1, errors: 1, charges: 1, packages: 1, plans: 2 });
    expect(await run((sql) => imports.commitImport(sql, A.id, pv.id, { timezone: TZ }, at(D0)))).toEqual(report);
    const list = await run((sql) => students.listStudents(sql, A.id, at(D0)));
    const olia = list.find((s) => s.profile.firstName === 'Оля')!;
    expect(olia.profile.lastName).toBe('Коваль');
    expect(olia.groupIds).toHaveLength(1);
    const ob = await run((sql) => billing.studentBilling(sql, A.id, olia.id, at(D0)));
    expect(ob.charges).toEqual([expect.objectContaining({ kind: 'opening', amountMinor: 12000, dueOn: '2027-03-15' })]);
    expect(ob.payer).toMatchObject({ kind: 'parent', name: 'Ирина', linked: false });
    const maks = list.find((s) => s.profile.firstName === 'Макс')!;
    const mb = await run((sql) => billing.studentBilling(sql, A.id, maks.id, at(D0)));
    expect(mb.plan).toMatchObject({ kind: 'package', currency: 'UAH', priceMinor: 400000, packageSize: 8 });
    expect(mb.packages[0]).toMatchObject({ state: 'active', remaining: 3, opening: true });
    // Opening debts are not this period's income.
    const sum = await run((sql) => billing.billingSummary(sql, A.id, { from: '2027-03-01', to: '2027-03-31' }, at(D0)));
    expect(sum.totals.find((t) => t.currency === 'EUR')).toMatchObject({ receivedMinor: 0, dueMinor: 12000 });
    expect((await pool.query('SELECT count(*)::int AS n FROM learning.outbox')).rows[0].n).toBe(0);

    // The same file again: every row is known.
    const again = await run((sql) => imports.previewImport(sql, A.id, { csv }, at(D0)));
    expect(again.rows.map((r) => r.action)).toEqual(['skip', 'skip', 'skip', 'error', 'skip']);
    const r2 = await run((sql) => imports.commitImport(sql, A.id, again.id, {}, at(D0)));
    expect(r2).toMatchObject({ created: 0, charges: 0, packages: 0 });
    expect((await pool.query('SELECT count(*)::int AS n FROM learning.students')).rows[0].n).toBe(3);
    expect((await pool.query(`SELECT count(*)::int AS n FROM learning.charges WHERE kind = 'opening'`)).rows[0].n).toBe(1);
    // Mapping chosen by hand, and a file without a name column.
    expect(await code(run((sql) => imports.previewImport(sql, A.id, { csv: 'a,b\n1,2' }, at(D0))))).toBe('422 NO_NAME_COLUMN');
    const manual = await run((sql) => imports.previewImport(sql, A.id, { csv: 'a,b\nNina,UAH', mapping: { name: 0, currency: 1 } }, at(D0)));
    expect(manual.rows[0]).toMatchObject({ action: 'new', values: { name: 'Nina', currency: 'UAH' } });

    // Exports.
    const st = await run((sql) => exportCsv(sql, A.id, 'students', at(D0)));
    expect(st.csv).toContain('Оля,Коваль,Среда');
    const pay = await run((sql) => exportCsv(sql, A.id, 'payments', at(D0)));
    expect(pay.csv).toContain('opening: Notion,EUR,120.00');
    const pr = await run((sql) => exportCsv(sql, A.id, 'progress', at(D0)));
    expect(pr.csv.split('\r\n')[0]).toContain('words');
    expect((await run((sql) => exportCsv(sql, B.id, 'students', at(D0)))).csv.trim().split('\r\n')).toHaveLength(1);
    expect(await code(run((sql) => exportCsv(sql, A.id, 'notes', at(D0))))).toBe('404 NOT_FOUND');
  });
});
