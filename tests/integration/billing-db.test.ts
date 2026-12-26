/**
 * Stage T6 against a real PostgreSQL: tariffs, charges from attendance, payments spread over
 * charges, advance, packages, «Напомнить» → «Я оплатил» → confirm, payer links, isolation.
 * Covers TEACHER_SPEC §10 scenarios 7 (package of 8), 8 (100 EUR, 40 paid) and parts of 9.
 */
import { execFileSync } from 'node:child_process';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { Profile } from '@/client/types';
import { createPool, tx, type Sql } from '@/server/db';
import { deliverDue } from '@/server/outbox';
import * as billing from '@/server/services/billing';
import * as events from '@/server/services/events';
import * as students from '@/server/services/students';
import { ensureTeacher } from '@/server/services/teachers';
import { handleUpdate } from '@/server/telegram/updates';

const DB_URL = process.env.TEST_DATABASE_URL;
const A = { id: '11111111-1111-4111-8111-111111111111', email: 'anna.teacher@example.com' };
const B = { id: '22222222-2222-4222-8222-222222222222', email: 'boris.teacher@example.com' };
// Wednesday 2027-03-10, 12:00 in Kyiv.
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

describe.skipIf(!DB_URL)('Billing on PostgreSQL', () => {
  let pool: pg.Pool;
  const run = <T>(fn: (sql: Sql) => Promise<T>) => tx(fn, pool);
  const student = async (name: string, teacher = A.id) => (await run((sql) => students.createStudent(sql, teacher, profile(name), NOW))).id;
  const sent: { method: string; params: Record<string, unknown> }[] = [];
  const bot = { call: async (method: string, params: Record<string, unknown>) => (sent.push({ method, params }), {}) as never };
  /** A past lesson for these students, marked with these marks. */
  const lesson = async (ids: string[], minutesAgo: number) =>
    (await run((sql) => events.createEvent(sql, A.id, { startsAt: at(-minutesAgo).toISOString(), durationMin: 60, studentIds: ids }, NOW)))[0]!;
  const mark = (eventId: string, status: 'done' | 'missed' | 'cancelled' | 'scheduled', attendees: { studentId: string; attendance: 'present' | 'absent' | 'excused'; charge?: boolean }[] = [], now = NOW) =>
    run((sql) => events.setAttendance(sql, A.id, eventId, { status, attendees }, now));
  const summary = (id: string, now = NOW) => run((sql) => billing.studentBilling(sql, A.id, id, now));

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

  it('package of 8: active after payment, 7 lessons leave 1, moves and repeats do not charge twice, a correction gives the lesson back', async () => {
    const maks = await student('Maks');
    const payer = await run((sql) => billing.createPayer(sql, A.id, { kind: 'student', studentId: maks, name: 'x' }, NOW));
    await run((sql) => billing.setPlan(sql, A.id, maks, { payerId: payer.id, kind: 'package', currency: 'EUR', priceMinor: 20000, packageSize: 8, dueDays: 3, missed: 'ask', startsOn: '2027-03-01' }, NOW));

    // A lesson before any package: nothing is taken, never below zero.
    const early = await lesson([maks], 60 * 24 * 3);
    expect((await mark(early.id, 'done')).attendees[0]!.billing).toBe('no_package');

    const pkg = await run((sql) => billing.createPackage(sql, A.id, { studentId: maks, size: 8, priceMinor: 20000, currency: 'EUR' }, NOW));
    expect(pkg).toMatchObject({ state: 'pending', remaining: 8 });
    // Paid in two parts: active only after the full amount.
    await run((sql) => billing.createPayment(sql, A.id, { studentId: maks, currency: 'EUR', amountMinor: 5000, paidOn: '2027-03-10', method: 'cash' }, NOW));
    expect((await summary(maks)).packages[0]!.state).toBe('pending');
    await run((sql) => billing.createPayment(sql, A.id, { studentId: maks, currency: 'EUR', amountMinor: 15000, paidOn: '2027-03-10', method: 'transfer' }, NOW));
    const s = await summary(maks);
    expect(s.packages[0]).toMatchObject({ state: 'active', remaining: 8 });
    expect(s.balances).toEqual([expect.objectContaining({ currency: 'EUR', dueMinor: 0, advanceMinor: 0 })]);

    const done: string[] = [];
    for (let i = 0; i < 7; i++) {
      const e = await lesson([maks], 60 * (30 - i));
      expect((await mark(e.id, 'done')).attendees[0]!.billing).toBe('package');
      done.push(e.id);
    }
    expect((await summary(maks)).packages[0]!.remaining).toBe(1);
    // Saving again, moving or confirming once more does not take another lesson.
    await mark(done[0]!, 'done');
    await run((sql) => events.setAttendance(sql, A.id, done[1]!, { status: 'done', attendees: [] }, at(5)));
    expect((await summary(maks)).packages[0]!.remaining).toBe(1);
    // The wrong lesson was marked: cancelling it gives the lesson back, with history.
    await mark(done[2]!, 'cancelled');
    expect((await summary(maks)).packages[0]!.remaining).toBe(2);
    const entries = await pool.query('SELECT count(*)::int AS n FROM learning.package_entries WHERE reversed_at IS NOT NULL');
    expect(entries.rows[0].n).toBe(1);

    // A missed lesson with the «ask» rule waits for the teacher; «charge» takes it from the package.
    const missed = await lesson([maks], 120);
    expect((await mark(missed.id, 'missed')).attendees[0]!.billing).toBe('decide');
    expect((await mark(missed.id, 'missed', [{ studentId: maks, attendance: 'absent', charge: true }])).attendees[0]!.billing).toBe('package');
    expect((await summary(maks)).packages[0]!.remaining).toBe(1);
    expect((await summary(maks)).unbilledLessons).toBe(1);
  });

  it('per lesson: 100 EUR, 40 paid → reminder shows 60, «Я оплатил» pauses it, confirming the rest leaves nothing due and nothing queued', async () => {
    const olia = await student('Olia');
    const parent = await run((sql) => billing.createPayer(sql, A.id, { kind: 'parent', name: 'Iryna', locale: 'uk', timezone: TZ }, NOW));
    await run((sql) => billing.setPlan(sql, A.id, olia, { payerId: parent.id, kind: 'lesson', currency: 'EUR', priceMinor: 5000, dueDays: 2, missed: 'free', startsOn: '2027-03-01' }, NOW));
    const l1 = await lesson([olia], 60 * 26);
    const l2 = await lesson([olia], 120);
    expect((await mark(l1.id, 'done')).attendees[0]!.billing).toBe('charge');
    await mark(l2.id, 'done');
    await mark(l2.id, 'done'); // repeated: still one charge
    let s = await summary(olia);
    expect(s.charges.filter((c) => c.status !== 'voided')).toHaveLength(2);
    expect(s.balances[0]).toMatchObject({ currency: 'EUR', chargedMinor: 10000, dueMinor: 10000 });

    await run((sql) => billing.createPayment(sql, A.id, { studentId: olia, currency: 'EUR', amountMinor: 4000, paidOn: '2027-03-10', method: 'card' }, NOW));
    s = await summary(olia);
    expect(s.balances[0]).toMatchObject({ paidMinor: 4000, dueMinor: 6000 });
    // Not linked yet: the text can be copied, nothing is sent.
    expect(s.remind).toMatchObject({ ok: false, reason: 'not_linked' });
    expect(s.remind.text).toContain('60 EUR');

    // The parent links their own Telegram; a student's account is refused.
    const invite = await run((sql) => billing.invitePayer(sql, A.id, parent.id, 'LumiBot', NOW));
    const token = new URL(invite.url).searchParams.get('start')!;
    const kidTg = 7001;
    await pool.query('UPDATE learning.students SET telegram_id = $2 WHERE id = $1', [olia, kidTg]);
    const refused = await run((sql) => handleUpdate(sql, { update_id: 1, message: { message_id: 1, from: { id: kidTg }, chat: { id: kidTg, type: 'private' }, text: `/start ${token}` } }, NOW, 'https://x.test'));
    expect(String(refused[0]!.params.text)).toContain('Telegram');
    expect(refused[0]!.params.reply_markup).toBeUndefined();
    const parentTg = 8001;
    const ask = await run((sql) => handleUpdate(sql, { update_id: 2, message: { message_id: 2, from: { id: parentTg }, chat: { id: parentTg, type: 'private' }, text: `/start ${token}` } }, NOW, 'https://x.test'));
    const cb = (ask[0]!.params.reply_markup as { inline_keyboard: { callback_data: string }[][] }).inline_keyboard[0]![0]!.callback_data;
    await run((sql) => handleUpdate(sql, { update_id: 3, callback_query: { id: 'q1', from: { id: parentTg }, data: cb, message: { message_id: 3, chat: { id: parentTg, type: 'private' } } } }, NOW, 'https://x.test'));
    // Nothing goes to the parent until the teacher confirms the account.
    expect((await summary(olia)).payer).toMatchObject({ linked: false });
    expect((await run((sql) => billing.listPayers(sql, A.id))).find((p) => p.id === parent.id)).toMatchObject({ pending: true, linked: false });
    expect(await run((sql) => billing.remind(sql, A.id, parent.id, 'EUR', NOW))).toMatchObject({ ok: false, reason: 'not_linked' });
    await run((sql) => billing.confirmPayer(sql, A.id, parent.id, { decision: 'confirm' }, NOW));
    expect((await summary(olia)).payer).toMatchObject({ linked: true });

    // «Напомнить»: queued once; a second the same day is refused.
    expect(await run((sql) => billing.remind(sql, A.id, parent.id, 'EUR', NOW))).toMatchObject({ ok: true });
    expect(await run((sql) => billing.remind(sql, A.id, parent.id, 'EUR', NOW))).toMatchObject({ ok: false, reason: 'already_today' });
    await deliverDue(pool, bot, NOW, 'https://x.test');
    expect(sent.some((m) => m.method === 'sendMessage' && String(m.params.text).includes('підтвердив'))).toBe(true);
    const msg = sent.find((m) => m.method === 'sendMessage' && String(m.params.text).includes('EUR'))!;
    expect(msg.params.chat_id).toBe(String(parentTg));
    expect(String(msg.params.text)).toContain('Olia: залишилося внести 60 EUR');
    const paid = (msg.params.reply_markup as { inline_keyboard: { callback_data: string }[][] }).inline_keyboard[0]![0]!.callback_data;
    // Nothing went to the child.
    expect(sent.some((m) => m.params.chat_id === String(kidTg) || m.params.chat_id === kidTg)).toBe(false);

    // «Я оплатил» twice: one claim; a stranger's press does nothing.
    const press = (from: number, id: string) =>
      run((sql) => handleUpdate(sql, { update_id: Math.random(), callback_query: { id, from: { id: from }, data: paid, message: { message_id: 9, chat: { id: from, type: 'private' } } } }, at(60), 'https://x.test'));
    await press(9999, 'q-stranger');
    await press(parentTg, 'q2');
    await press(parentTg, 'q3');
    const claims = await pool.query('SELECT id, amount_minor FROM learning.payment_claims');
    expect(claims.rows).toHaveLength(1);
    expect(Number(claims.rows[0].amount_minor)).toBe(6000);
    const claim = (await run((sql) => billing.billingSummary(sql, A.id, {}, at(60)))).claims[0]!;
    expect(claim).toMatchObject({ payerName: 'Iryna', amountMinor: 6000, studentNames: ['Olia'] });

    // Teacher B cannot see or resolve it.
    expect(await code(run((sql) => billing.resolveClaim(sql, B.id, claim.id, { decision: 'confirm' }, at(70))))).toBe('404 NOT_FOUND');
    expect(await code(run((sql) => billing.studentBilling(sql, B.id, olia, NOW)))).toBe('404 NOT_FOUND');

    const confirmed = await run((sql) => billing.resolveClaim(sql, A.id, claim.id, { decision: 'confirm' }, at(70)));
    expect(confirmed.status).toBe('confirmed');
    expect(await code(run((sql) => billing.resolveClaim(sql, A.id, claim.id, { decision: 'confirm' }, at(71))))).toBe('409 RESOLVED');
    s = await summary(olia, at(70));
    expect(s.balances[0]).toMatchObject({ dueMinor: 0, paidMinor: 10000 });
    expect(s.charges.every((c) => c.status === 'paid')).toBe(true);
    const queued = await pool.query(`SELECT count(*)::int AS n FROM learning.outbox WHERE payer_id = $1 AND sent_at IS NULL`, [parent.id]);
    expect(queued.rows[0].n).toBe(0);
    expect(s.remind).toMatchObject({ ok: false, reason: 'nothing_due' });
  });

  it('advance pays the next charges; a payment for chosen charges; voids, refunds and two currencies', async () => {
    const ivan = await student('Ivan');
    const self = await run((sql) => billing.createPayer(sql, A.id, { kind: 'student', studentId: ivan, name: 'x' }, NOW));
    await run((sql) => billing.setPlan(sql, A.id, ivan, { payerId: self.id, kind: 'lesson', currency: 'UAH', priceMinor: 50000, dueDays: 0, missed: 'charge', startsOn: '2027-03-01' }, NOW));
    // Overpaid: the rest is advance and pays the next lesson.
    await run((sql) => billing.createPayment(sql, A.id, { studentId: ivan, currency: 'UAH', amountMinor: 80000, paidOn: '2027-03-09', method: 'transfer' }, NOW));
    expect((await summary(ivan)).balances[0]).toMatchObject({ currency: 'UAH', advanceMinor: 80000, dueMinor: 0 });
    const l1 = await lesson([ivan], 300);
    await mark(l1.id, 'missed'); // missed with the «charge» rule
    let s = await summary(ivan);
    expect(s.charges[0]).toMatchObject({ kind: 'missed', status: 'paid' });
    expect(s.balances[0]).toMatchObject({ advanceMinor: 30000, dueMinor: 0 });
    const l2 = await lesson([ivan], 200);
    await mark(l2.id, 'done');
    s = await summary(ivan);
    expect(s.balances[0]).toMatchObject({ advanceMinor: 0, dueMinor: 20000, overdueMinor: 0 });
    // Correcting the missed lesson to excused frees its money for the other charge.
    await mark(l1.id, 'missed', [{ studentId: ivan, attendance: 'excused' }]);
    s = await summary(ivan);
    expect(s.balances[0]).toMatchObject({ dueMinor: 0, advanceMinor: 30000 });
    expect(s.charges.find((c) => c.kind === 'missed')!.status).toBe('voided');

    // A separate EUR debt never mixes with UAH.
    const eur = await run((sql) => billing.createCharge(sql, A.id, { studentId: ivan, kind: 'opening', currency: 'EUR', amountMinor: 3000, title: 'From Notion', dueOn: '2027-03-01' }, NOW));
    expect(eur).toMatchObject({ status: 'open', overdue: true });
    s = await summary(ivan);
    expect(s.balances.map((b) => [b.currency, b.dueMinor, b.advanceMinor])).toEqual([
      ['EUR', 3000, 0],
      ['UAH', 0, 30000],
    ]);
    expect(await code(run((sql) => billing.createPayment(sql, A.id, { studentId: ivan, currency: 'UAH', amountMinor: 100, paidOn: '2027-03-10', method: 'cash', chargeIds: [eur.id] }, NOW)))).toBe('422 VALIDATION');
    expect(await code(run((sql) => billing.voidCharge(sql, A.id, s.charges.find((c) => c.kind === 'lesson')!.id, { reason: 'x' }, NOW)))).toBe('409 FROM_ATTENDANCE');

    // Refund up to the advance only; voiding a payment that a refund relies on is refused.
    expect(await code(run((sql) => billing.createPayment(sql, A.id, { studentId: ivan, kind: 'refund', currency: 'UAH', amountMinor: 30001, paidOn: '2027-03-10', method: 'cash' }, NOW)))).toBe(
      '422 NO_ADVANCE',
    );
    await run((sql) => billing.createPayment(sql, A.id, { studentId: ivan, kind: 'refund', currency: 'UAH', amountMinor: 30000, paidOn: '2027-03-10', method: 'cash' }, NOW));
    const first = (await summary(ivan)).payments.find((p) => p.kind === 'payment')!;
    expect(await code(run((sql) => billing.voidPayment(sql, A.id, first.id, { reason: 'typo' }, NOW)))).toBe('409 REFUNDED');

    // Moving a due date keeps the history.
    const moved = await run((sql) => billing.moveCharge(sql, A.id, eur.id, { dueOn: '2027-04-01' }, NOW));
    expect(moved).toMatchObject({ dueOn: '2027-04-01', overdue: false });

    // Summary by currency.
    const all = await run((sql) => billing.billingSummary(sql, A.id, { from: '2027-03-01', to: '2027-03-31' }, NOW));
    expect(all.totals.map((t) => [t.currency, t.receivedMinor, t.dueMinor])).toEqual([
      ['EUR', 0, 3000],
      ['UAH', 50000, 0],
    ]);
  });

  it('monthly tariff: one charge per month on its day, whatever the scheduler repeats', async () => {
    const lena = await student('Lena');
    const self = await run((sql) => billing.createPayer(sql, A.id, { kind: 'student', studentId: lena, name: 'x' }, NOW));
    await run((sql) => billing.setPlan(sql, A.id, lena, { payerId: self.id, kind: 'month', currency: 'USD', priceMinor: 12000, monthDay: 5, dueDays: 7, missed: 'free', startsOn: '2027-03-01' }, NOW));
    expect(await run((sql) => billing.monthlyCharges(sql, NOW))).toBe(1);
    expect(await run((sql) => billing.monthlyCharges(sql, at(60)))).toBe(0);
    const s = await summary(lena);
    expect(s.charges).toEqual([expect.objectContaining({ kind: 'month', period: '2027-03', amountMinor: 12000, dueOn: '2027-03-12' })]);
    // Lessons are covered by the month.
    const l = await lesson([lena], 90);
    expect((await mark(l.id, 'done')).attendees[0]!.billing).toBe('free');
    // A new tariff applies to future charges; the March charge keeps its amount.
    await run((sql) => billing.setPlan(sql, A.id, lena, { payerId: self.id, kind: 'month', currency: 'USD', priceMinor: 15000, monthDay: 5, dueDays: 7, missed: 'free', startsOn: '2027-03-10' }, NOW));
    expect(await run((sql) => billing.monthlyCharges(sql, new Date('2027-04-05T08:00:00Z')))).toBe(1);
    expect((await summary(lena, new Date('2027-04-05T08:00:00Z'))).charges.map((c) => [c.period, c.amountMinor])).toEqual([
      ['2027-04', 15000],
      ['2027-03', 12000],
    ]);
  });
});
