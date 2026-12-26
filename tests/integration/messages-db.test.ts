/**
 * Lumy redesign, stage 2 against a real PostgreSQL: report recipient and payer by age (17, 18,
 * unknown), the parent link confirmed by the teacher, «Создать напоминание» (preview, one copy per
 * parent, skipped contacts, now / later / cancel / repeat), payment messages with per-child amounts,
 * templates, the monthly report (no data is not zero), automation switches and the meeting link.
 * No real Telegram: a fake bot records the calls.
 */
import { execFileSync } from 'node:child_process';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { Profile } from '@/client/types';
import { createPool, tx, type Sql } from '@/server/db';
import { deliverDue } from '@/server/outbox';
import * as automation from '@/server/services/automation';
import * as billing from '@/server/services/billing';
import * as events from '@/server/services/events';
import * as outreach from '@/server/services/outreach';
import * as recipients from '@/server/services/recipients';
import * as students from '@/server/services/students';
import { ensureTeacher } from '@/server/services/teachers';

const DB_URL = process.env.TEST_DATABASE_URL;
const A = { id: '11111111-1111-4111-8111-111111111111', email: 'anna.teacher@example.com' };
const B = { id: '22222222-2222-4222-8222-222222222222', email: 'boris.teacher@example.com' };
const TZ = 'Europe/Kyiv';
const at = (date: string, hm = '08:30') => new Date(`${date}T${hm}:00Z`);
const D0 = '2027-03-10';
const profile = (firstName: string, birthDate?: string): Profile => ({
  firstName,
  level: 'A2',
  native: 'uk',
  ui: 'uk',
  timezone: TZ,
  dailyLimit: 10,
  active: true,
  ...(birthDate ? { birthDate } : {}),
});

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return 'ok';
  } catch (e) {
    return `${(e as { status?: number }).status} ${(e as { code?: string }).code}`;
  }
}

describe.skipIf(!DB_URL)('Messages, recipients and reports on PostgreSQL', () => {
  let pool: pg.Pool;
  const run = <T>(fn: (sql: Sql) => Promise<T>) => tx(fn, pool);
  const sent: { method: string; params: Record<string, unknown> }[] = [];
  const bot = {
    call: async (method: string, params: Record<string, unknown>) => {
      sent.push({ method, params });
      return {} as never;
    },
  };
  const student = async (name: string, birth?: string, tg?: number) => {
    const id = (await run((sql) => students.createStudent(sql, A.id, profile(name, birth), at(D0)))).id;
    if (tg) await pool.query('UPDATE learning.students SET telegram_id = $2 WHERE id = $1', [id, tg]);
    return id;
  };
  const parent = async (name: string, tg?: number) => {
    const p = await run((sql) => billing.createPayer(sql, A.id, { kind: 'parent', name, locale: 'ru', timezone: TZ }, at(D0)));
    if (tg) await pool.query('UPDATE learning.payers SET telegram_id = $2, confirmed_at = now() WHERE id = $1', [p.id, tg]);
    return p.id;
  };
  const deliver = (now: Date) => deliverDue(pool, bot, now, 'https://x.test');
  const general = (extra: Record<string, unknown>) => ({ kind: 'general', timezone: TZ, when: 'now', body: 'Завтра урок переносится', ...extra });

  beforeAll(async () => {
    pool = createPool(DB_URL!, 3);
    await pool.query('DROP SCHEMA IF EXISTS learning CASCADE; DROP TABLE IF EXISTS public.lumi_migrations');
    execFileSync('node', ['scripts/migrate.mjs'], { env: { ...process.env, DATABASE_URL: DB_URL! }, stdio: 'pipe' });
  });
  afterAll(async () => pool?.end());
  beforeEach(async () => {
    sent.length = 0;
    await pool.query('TRUNCATE learning.teachers, learning.students, learning.requests, learning.outbox CASCADE');
    await run(async (sql) => {
      await ensureTeacher(sql, A);
      await ensureTeacher(sql, B);
    });
  });

  it('age decides: 17 → a confirmed parent, 18 → the student, unknown → the reason; a minor never gets money messages', async () => {
    const minor = await student('Ira', '2009-06-01', 701);
    const adult = await student('Max', '2009-03-10', 702);
    const unknown = await student('Lev', undefined, 703);
    const get = (id: string) => run((sql) => recipients.getRecipients(sql, A.id, id, at(D0)));

    expect(await get(minor)).toMatchObject({ adult: 'no', age: 17, report: { ok: false, reason: 'no_parent' }, payer: { ok: false, reason: 'no_payer' } });
    expect(await get(adult)).toMatchObject({ adult: 'yes', age: 18, report: { ok: true, to: 'student' } });
    expect(await get(unknown)).toMatchObject({ adult: 'unknown', report: { ok: false, reason: 'unknown_age' } });
    // The day before the 18th birthday the student is still a minor.
    expect(await run((sql) => recipients.getRecipients(sql, A.id, adult, at('2027-03-09')))).toMatchObject({ adult: 'no' });

    // The minor pays for themself: refused at the form and again at sending.
    const self = await run((sql) => billing.createPayer(sql, A.id, { kind: 'student', studentId: minor }, at(D0)));
    await run((sql) => billing.setPlan(sql, A.id, minor, { payerId: self.id, kind: 'lesson', currency: 'EUR', priceMinor: 5000, dueDays: 2, missed: 'free', startsOn: '2027-03-01' }, at(D0)));
    await run((sql) => billing.createCharge(sql, A.id, { studentId: minor, kind: 'manual', currency: 'EUR', amountMinor: 5000, dueOn: '2027-03-12' }, at(D0)));
    expect(await get(minor)).toMatchObject({ payer: { ok: false, reason: 'minor_self_payer' } });
    expect(await run((sql) => billing.remind(sql, A.id, self.id, 'EUR', at(D0)))).toMatchObject({ ok: false, reason: 'minor_self_payer' });
    // Unknown age as own payer: allowed as before, with the reason shown as a warning.
    const lev = await run((sql) => billing.createPayer(sql, A.id, { kind: 'student', studentId: unknown }, at(D0)));
    await run((sql) => billing.setPlan(sql, A.id, unknown, { payerId: lev.id, kind: 'lesson', currency: 'EUR', priceMinor: 5000, dueDays: 2, missed: 'free', startsOn: '2027-03-01' }, at(D0)));
    expect(await get(unknown)).toMatchObject({ payer: { ok: true, reason: 'unknown_age' } });
    // Another teacher sees nothing.
    expect(await code(run((sql) => recipients.getRecipients(sql, B.id, minor, at(D0))))).toBe('404 NOT_FOUND');
  });

  it('parent link: waiting → teacher confirms; payer and report recipient are separate; disconnect stops messages', async () => {
    const ira = await student('Ira', '2010-01-01', 701);
    const mom = await run((sql) => recipients.addParent(sql, A.id, ira, { name: 'Олена' }, at(D0)));
    expect(mom).toMatchObject({ kind: 'parent', linked: false, pending: false, studentIds: [ira] });
    const invite = await run((sql) => billing.invitePayer(sql, A.id, mom.id, 'LumiBot', at(D0)));
    const token = invite.url.split('start=')[1]!.slice(billing.PAYER_LINK_PREFIX.length);
    expect((await run((sql) => billing.listPayers(sql, A.id)))[0]).toMatchObject({ inviteExpiresAt: invite.expiresAt });
    await run((sql) => billing.bindPayer(sql, token, 9001, at(D0)));
    expect((await run((sql) => billing.listPayers(sql, A.id))).find((p) => p.id === mom.id)).toMatchObject({ pending: true, linked: false });
    expect(await run((sql) => recipients.getRecipients(sql, A.id, ira, at(D0)))).toMatchObject({ report: { ok: false, reason: 'parent_pending' } });
    // The teacher is told; nothing goes to the parent yet.
    const teacherNotice = await pool.query(`SELECT 1 FROM learning.outbox WHERE teacher_id = $1 AND event->>'kind' = 'parent_linked'`, [A.id]);
    expect(teacherNotice.rowCount).toBe(1);
    expect(await code(run((sql) => billing.confirmPayer(sql, B.id, mom.id, { decision: 'confirm' }, at(D0))))).toBe('404 NOT_FOUND');
    await run((sql) => billing.confirmPayer(sql, A.id, mom.id, { decision: 'confirm' }, at(D0)));
    expect(await run((sql) => recipients.getRecipients(sql, A.id, ira, at(D0)))).toMatchObject({ report: { ok: true, to: 'parent', payerId: mom.id } });

    // Dad pays; mom gets the reports. Changing the payer does not move the reports.
    const dad = await parent('Петро', 9002);
    await run((sql) => billing.setPlan(sql, A.id, ira, { payerId: dad, kind: 'lesson', currency: 'EUR', priceMinor: 5000, dueDays: 2, missed: 'free', startsOn: '2027-03-01' }, at(D0)));
    const r = await run((sql) => recipients.getRecipients(sql, A.id, ira, at(D0)));
    expect(r).toMatchObject({ report: { payerId: mom.id }, payer: { ok: true, to: 'parent', payerId: dad } });

    await run((sql) => billing.disconnectPayer(sql, A.id, mom.id));
    expect(await run((sql) => recipients.getRecipients(sql, A.id, ira, at(D0)))).toMatchObject({ report: { ok: false, reason: 'parent_not_linked' } });
    // A rejected account is forgotten too.
    const again = await run((sql) => billing.invitePayer(sql, A.id, mom.id, 'LumiBot', at(D0)));
    await run((sql) => billing.bindPayer(sql, again.url.split('start=pay_')[1]!, 9003, at(D0)));
    await run((sql) => billing.confirmPayer(sql, A.id, mom.id, { decision: 'reject' }, at(D0)));
    expect((await run((sql) => billing.listPayers(sql, A.id))).find((p) => p.id === mom.id)).toMatchObject({ pending: false, linked: false });
    await run((sql) => recipients.setRecipients(sql, A.id, ira, { reportMode: 'off' }, at(D0)));
    expect(await run((sql) => recipients.getRecipients(sql, A.id, ira, at(D0)))).toMatchObject({ reportMode: 'off', report: { ok: false, reason: 'report_off' } });
  });

  it('«Создать напоминание»: preview with skips, text in the app chat for students, one copy per parent, log', async () => {
    const ira = await student('Ira', '2012-01-01', 701);
    const ola = await student('Ola', '2014-01-01', 702);
    const lev = await student('Lev', '2011-01-01');
    const mom = await parent('Олена', 9001);
    for (const id of [ira, ola]) await run((sql) => recipients.setRecipients(sql, A.id, id, { reportParentId: mom }, at(D0)));

    const p = await run((sql) => outreach.preview(sql, A.id, general({ audience: 'all' }), at(D0)));
    expect(p).toMatchObject({ count: 2, skipped: 1 });
    expect(p.recipients.find((r) => r.key === `student:${lev}`)).toMatchObject({ ok: false, name: 'Lev', reason: 'student_not_linked' });

    const parents = await run((sql) => outreach.preview(sql, A.id, general({ audience: 'parents', body: 'Добрий день! Звіт про {{name}}' }), at(D0)));
    expect(parents.recipients.filter((r) => r.ok)).toEqual([expect.objectContaining({ kind: 'parent', name: 'Олена', studentNames: ['Ira', 'Ola'], text: 'Добрий день! Звіт про Ira, Ola' })]);
    expect(parents.recipients.find((r) => !r.ok)).toMatchObject({ name: 'Lev', reason: 'no_parent' });

    // Unknown variables are refused; a variable without a value skips the recipient.
    expect(await code(run((sql) => outreach.preview(sql, A.id, general({ audience: 'all', body: 'Hi {{nickname}}' }), at(D0))))).toBe('422 UNKNOWN_VARIABLE');
    const missing = await run((sql) => outreach.preview(sql, A.id, general({ audience: 'students', studentIds: [ira], body: 'Урок {{nextLesson}}' }), at(D0)));
    expect(missing.recipients[0]).toMatchObject({ ok: false, reason: 'missing_value' });

    await run((sql) => outreach.createScheduled(sql, A.id, general({ audience: 'all', body: 'Завтра урок переносится' }), at(D0)));
    await run((sql) => outreach.createScheduled(sql, A.id, general({ audience: 'parents', body: 'Звіт про {{name}}' }), at(D0)));
    await deliver(at(D0));
    const toIra = sent.find((m) => m.params.chat_id === '701')!;
    // The child's Telegram only says there is a message; the text is in the app.
    expect(toIra.params.text).not.toContain('переносится');
    expect(toIra.params.text).toContain('повідомлення');
    const thread = await pool.query<{ text: string }>(`SELECT m.payload->>'text' AS text FROM learning.messages m JOIN learning.threads t ON t.id = m.thread_id WHERE t.student_id = $1`, [ira]);
    expect(thread.rows[0]!.text).toBe('Завтра урок переносится');
    const toMom = sent.filter((m) => m.params.chat_id === '9001');
    expect(toMom).toHaveLength(1);
    expect(toMom[0]!.params.text).toBe('Звіт про Ira, Ola');

    const log = await run((sql) => outreach.messageLog(sql, A.id, undefined));
    expect(log.filter((l) => l.status === 'sent')).toHaveLength(3);
    expect(log.filter((l) => l.status === 'skipped').map((l) => [l.recipient, l.error]).sort()).toEqual([
      ['Lev', 'no_parent'],
      ['Lev', 'student_not_linked'],
    ]);
    expect(await run((sql) => outreach.messageLog(sql, B.id, undefined))).toEqual([]);
    // The second message to Ira within 24 hours is flagged in the preview.
    const again = await run((sql) => outreach.preview(sql, A.id, general({ audience: 'students', studentIds: [ira] }), at(D0, '10:00')));
    expect(again.recipients[0]!.recentAt).toBeTruthy();
  });

  it('later, repeat and cancel: monthly keeps the day, the last day in short months; cancelled sends nothing', async () => {
    await student('Ira', '2010-01-01', 701);
    expect(outreach.nextDay('2027-01-31', 'monthly', 31)).toBe('2027-02-28');
    expect(outreach.nextDay('2027-02-28', 'monthly', 31)).toBe('2027-03-31');
    expect(outreach.nextDay('2027-03-10', 'weekly', null)).toBe('2027-03-17');
    expect(await code(run((sql) => outreach.createScheduled(sql, A.id, general({ audience: 'all', when: 'later', date: '2027-03-09', localTime: '10:00' }), at(D0))))).toBe('422 IN_PAST');

    const daily = await run((sql) => outreach.createScheduled(sql, A.id, general({ audience: 'all', when: 'later', date: '2027-03-11', localTime: '12:00', repeat: 'daily' }), at(D0)));
    expect(daily).toMatchObject({ status: 'active', nextAt: '2027-03-11T10:00:00.000Z' });
    const once = await run((sql) => outreach.createScheduled(sql, A.id, general({ audience: 'all', when: 'later', date: '2027-03-11', localTime: '12:00' }), at(D0)));
    await run((sql) => outreach.cancelScheduled(sql, A.id, once.id, at(D0)));
    expect(await code(run((sql) => outreach.updateScheduled(sql, A.id, once.id, general({ audience: 'all' }), at(D0))))).toBe('409 NOT_ACTIVE');

    expect(await run((sql) => outreach.runScheduled(sql, at('2027-03-11', '09:59')))).toBe(0);
    expect(await run((sql) => outreach.runScheduled(sql, at('2027-03-11', '10:01')))).toBe(1);
    const [after] = await run((sql) => outreach.listScheduled(sql, A.id));
    expect(after).toMatchObject({ id: daily.id, runs: 1, nextAt: '2027-03-12T10:00:00.000Z', status: 'active' });
    await deliver(at('2027-03-11', '10:02'));
    expect(sent.filter((m) => m.params.chat_id === '701')).toHaveLength(1);
    // Edited text applies to the next run; the template, if any, stays as it was.
    const edited = await run((sql) => outreach.updateScheduled(sql, A.id, daily.id, general({ audience: 'all', when: 'later', date: '2027-03-12', localTime: '12:00', repeat: 'daily', body: 'Новий текст' }), at('2027-03-11', '11:00')));
    expect(edited.body).toBe('Новий текст');
  });

  it('payment message: payer rules, one copy per payer with each child’s amount, custom text', async () => {
    const ira = await student('Ira', '2012-01-01', 701);
    const ola = await student('Ola', '2014-01-01', 702);
    const dad = await parent('Петро', 9002);
    for (const id of [ira, ola]) {
      await run((sql) => billing.setPlan(sql, A.id, id, { payerId: dad, kind: 'lesson', currency: 'EUR', priceMinor: 5000, dueDays: 2, missed: 'free', startsOn: '2027-03-01' }, at(D0)));
    }
    await run((sql) => billing.createCharge(sql, A.id, { studentId: ira, kind: 'manual', currency: 'EUR', amountMinor: 5000, dueOn: '2027-03-12' }, at(D0)));
    await run((sql) => billing.createCharge(sql, A.id, { studentId: ola, kind: 'manual', currency: 'EUR', amountMinor: 3000, dueOn: '2027-03-12' }, at(D0)));
    const body = { kind: 'payment', audience: 'all', timezone: TZ, when: 'now', body: 'Нагадую: {{balance}} {{currency}} до {{dueDate}}' };
    const p = await run((sql) => outreach.preview(sql, A.id, body, at(D0)));
    expect(p.count).toBe(1);
    expect(p.recipients[0]).toMatchObject({ kind: 'payer', name: 'Петро', studentNames: ['Ira', 'Ola'] });
    expect(p.recipients[0]!.text).toContain('80 EUR');
    expect(p.recipients[0]!.text).toContain('Ira: ');
    expect(p.recipients[0]!.text).toContain('Ola: ');
    await run((sql) => outreach.createScheduled(sql, A.id, body, at(D0)));
    await deliver(at(D0));
    const msg = sent.find((m) => m.params.chat_id === '9002')!;
    expect(msg.params.text).toContain('Нагадую');
    expect(sent.some((m) => m.params.chat_id === '701' || m.params.chat_id === '702')).toBe(false);
    // The same day: one financial message per payer.
    expect((await run((sql) => outreach.preview(sql, A.id, body, at(D0, '10:00')))).recipients[0]).toMatchObject({ ok: false, reason: 'already_today' });
  });

  it('templates: real variables only; editing a template leaves planned copies alone', async () => {
    expect(await code(run((sql) => outreach.createTemplate(sql, A.id, { name: 'Оплата', kind: 'payment', locale: 'ru', body: 'Привет {{nextLesson}}' }, at(D0))))).toBe('422 UNKNOWN_VARIABLE');
    const t = await run((sql) => outreach.createTemplate(sql, A.id, { name: 'Урок', kind: 'general', locale: 'ru', body: 'Урок {{nextLesson}}' }, at(D0)));
    await student('Ira', '2010-01-01', 701);
    const m = await run((sql) => outreach.createScheduled(sql, A.id, general({ audience: 'all', when: 'later', date: '2027-03-11', localTime: '12:00', templateId: t.id, body: 'Урок {{nextLesson}}, не забудь' }), at(D0)));
    await run((sql) => outreach.updateTemplate(sql, A.id, t.id, { name: 'Урок', kind: 'general', locale: 'ru', body: 'Другой текст' }, at(D0)));
    expect((await run((sql) => outreach.listScheduled(sql, A.id))).find((x) => x.id === m.id)!.body).toBe('Урок {{nextLesson}}, не забудь');
    expect(await run((sql) => outreach.listTemplates(sql, B.id))).toEqual([]);
    expect(await code(run((sql) => outreach.deleteTemplate(sql, B.id, t.id)))).toBe('404 NOT_FOUND');
  });

  it('monthly report: no data is left out, the comment goes along, private notes never do; recipient checked by age', async () => {
    const max = await student('Max', '2005-01-01', 702);
    const lev = await student('Lev', '2005-01-01');
    await run((sql) => students.putNotes(sql, A.id, max, { text: 'ПРИВАТНА НОТАТКА' }, at(D0)));
    await pool.query(`INSERT INTO learning.words(student_id, normalized, content, source, created_at) VALUES ($1, 'cat', '{}', 'teacher', $2)`, [max, at('2027-02-10')]);
    const lesson = (await run((sql) => events.createEvent(sql, A.id, { startsAt: '2027-02-15T10:00:00Z', durationMin: 60, studentIds: [max] }, at('2027-02-01'))))[0]!;
    await run((sql) => events.setAttendance(sql, A.id, lesson.id, { status: 'done' } as never, at('2027-02-16')));

    const linked = await run((sql) => automation.monthMetrics(sql, { id: max, timezone: TZ, telegram_id: '702' }, '2027-02', at('2027-03-01', '09:00')));
    expect(linked).toMatchObject({ month: '2027-02', lessonsHeld: 1, lessonsAttended: 1, wordsNew: 1, wordsLearned: 0, practiceDays: 0, bestStreak: 0 });
    expect(linked.homeworkAssigned).toBeUndefined();
    const notUsing = await run((sql) => automation.monthMetrics(sql, { id: lev, timezone: TZ, telegram_id: null }, '2027-02', at('2027-03-01', '09:00')));
    expect(notUsing).toEqual({ month: '2027-02' });

    await run((sql) => automation.saveReportComment(sql, A.id, max, { comment: 'Гарний місяць' }, at('2027-02-20')));
    // Off by default: nothing is planned.
    expect(await run((sql) => automation.planMonthlyReports(sql, at('2027-03-01', '09:00')))).toBe(0);
    await run((sql) => automation.saveAutomation(sql, A.id, { monthlyReport: { enabled: true, time: '10:00' } }, at(D0)));
    expect(await run((sql) => automation.planMonthlyReports(sql, at('2027-03-01', '07:00')))).toBe(0);
    expect(await run((sql) => automation.planMonthlyReports(sql, at('2027-03-01', '09:00')))).toBe(1);
    expect(await run((sql) => automation.planMonthlyReports(sql, at('2027-03-01', '09:30')))).toBe(0);
    await deliver(at('2027-03-01', '09:01'));
    const report = sent.find((m) => m.params.chat_id === '702')!;
    expect(report.params.text).toContain('Max');
    expect(report.params.text).toContain('Гарний місяць');
    expect(report.params.text).not.toContain('ПРИВАТНА');
    expect(report.params.text).not.toContain('Завдання');
    const r = await run((sql) => automation.getReport(sql, A.id, lev, at('2027-03-02')));
    expect(r).toMatchObject({ month: '2027-03', last: { month: '2027-02', status: 'skipped', reason: 'student_not_linked' } });
    expect((await run((sql) => automation.getReport(sql, A.id, max, at('2027-03-02')))).last).toMatchObject({ status: 'sent' });
  });

  it('automation: defaults keep old notices; switching off stops them; meeting link is https only', async () => {
    const s = await run((sql) => automation.automationStatus(sql, A.id, at(D0)));
    expect(s.settings).toMatchObject({ homeworkNew: { enabled: true }, homeworkDue: { enabled: true }, lessonReminder: { enabled: false }, monthlyReport: { enabled: false } });
    expect(s.items.find((i) => i.key === 'lessonReminder')).toMatchObject({ enabled: false, pause: 'off' });
    expect(await code(run((sql) => automation.saveAutomation(sql, A.id, { lessonReminder: { minutesBefore: 7 } }, at(D0))))).toBe('422 VALIDATION');

    const ira = await student('Ira', '2010-01-01', 701);
    await run((sql) => automation.saveAutomation(sql, A.id, { lessonReminder: { enabled: true, minutesBefore: 60 } }, at(D0)));
    expect(await code(run((sql) => events.createEvent(sql, A.id, { startsAt: '2027-03-10T10:00:00Z', durationMin: 60, studentIds: [ira], meetingUrl: 'javascript:alert(1)' }, at(D0))))).toBe('422 VALIDATION');
    const [e] = await run((sql) => events.createEvent(sql, A.id, { startsAt: '2027-03-10T10:00:00Z', durationMin: 60, studentIds: [ira], meetingUrl: 'https://meet.example.com/abc' }, at(D0)));
    expect(e!.meetingUrl).toBe('https://meet.example.com/abc');
    expect(await run((sql) => automation.planAutomation(sql, at(D0, '08:30')))).toBe(0);
    expect(await run((sql) => automation.planAutomation(sql, at(D0, '09:05')))).toBe(1);
    expect(await run((sql) => automation.planAutomation(sql, at(D0, '09:10')))).toBe(1); // same dedup: no second row
    await deliver(at(D0, '09:06'));
    const m = sent.filter((x) => x.params.chat_id === '701');
    expect(m).toHaveLength(1);
    expect(JSON.stringify(m[0]!.params.reply_markup)).toContain('https://meet.example.com/abc');
    const moved = await run((sql) => events.updateEvent(sql, A.id, e!.id, { startsAt: e!.startsAt, durationMin: 60, meetingUrl: '' }, at(D0)));
    expect(moved.meetingUrl).toBeUndefined();
  });
});
