import type { BillingSummary, Currency, ReminderBlock, ReminderItem, ReminderLogItem, ReminderPreview, ReminderRules, ReminderTest, ReminderTestResult } from '@/client/types';
import { addDays, inQuietHours, isValidTime, localDate, localTime, zonedInstant } from '@/domain/time';
import type { Sql } from '../db';
import { fail } from '../errors';
import { enqueue } from '../outbox';
import { botLocale, texts } from '../telegram/texts';
import { chatOf, dueCharges, isCurrency, messagedToday, minorSelfPayer, payerRow, payerRows, payerSendTime, REQUEST_TTL_MS, type PayerRow } from './billing';
import { DEFAULT_RULES, formatMoney, loadRules, packageText, paymentText, type DueCharge, type Locale, type Rules } from './reminder-text';
import { UUID } from './students';

/**
 * Automatic payment reminders (TEACHER_SPEC §8 «Автонапоминания»). Off until the teacher turns them
 * on after a preview. Each open charge has steps relative to its due date (default -2, 0, +3 days);
 * a step goes out once (reminder_marks), at the payer's send time, never in quiet hours, at most one
 * financial message a day per payer, grouping the payer's charges in one currency with children
 * named apart. After the last step the teacher is asked. A pending «Я оплатил», full payment, a new
 * due date, a pause, an archived student or an exclusion stop the steps; everything is checked again
 * right before sending. The journal is the outbox itself.
 */

/** Steps further back than this are not sent late: an old debt gets no burst of messages when reminders are turned on. */
const CATCH_UP_DAYS = 3;
const TEMPLATE_MAX = 1000;
const CLAIM_STALE_MS = 48 * 3_600_000;

// --- Rules ---------------------------------------------------------------------------------------

const toApi = (r: Rules): ReminderRules => ({
  enabled: r.enabled,
  offsets: r.offsets,
  sendAt: r.sendAt,
  quietFrom: r.quietFrom,
  quietTo: r.quietTo,
  packageNotices: r.packageNotices,
  templates: r.templates,
  excludedStudentIds: r.excluded,
});

export async function getRules(sql: Sql, teacherId: string): Promise<ReminderRules> {
  return toApi(await loadRules(sql, teacherId));
}

/** Validates rules from the cabinet; anything left out keeps the saved value. */
async function checkRules(sql: Sql, teacherId: string, body: Partial<ReminderRules> | undefined): Promise<Rules> {
  const base = await loadRules(sql, teacherId);
  const b = body ?? {};
  const bad = (m: string) => fail(422, 'VALIDATION', m);
  const offsets = b.offsets ?? base.offsets;
  if (!Array.isArray(offsets) || offsets.length < 1 || offsets.length > 5 || offsets.some((o) => !Number.isInteger(o) || o < -14 || o > 30)) throw bad('Steps are 1–5 whole days from -14 to 30');
  const sorted = [...new Set(offsets)].sort((x, y) => x - y);
  const time = (v: unknown, fallback: string, what: string) => {
    const t = v ?? fallback;
    if (typeof t !== 'string' || !isValidTime(t)) throw bad(`${what} is HH:MM`);
    return t;
  };
  const sendAt = time(b.sendAt, base.sendAt, 'Send time');
  const quietFrom = time(b.quietFrom, base.quietFrom, 'Quiet hours');
  const quietTo = time(b.quietTo, base.quietTo, 'Quiet hours');
  if (inQuietHours(sendAt, quietFrom, quietTo)) throw fail(422, 'SEND_IN_QUIET', 'The send time falls in the quiet hours');
  const templates: Rules['templates'] = {};
  const given = b.templates ?? base.templates;
  if (typeof given !== 'object' || given === null) throw bad('templates is an object');
  for (const l of ['ru', 'uk', 'en'] as const) {
    const t = given[l];
    if (t === undefined || t === null || (typeof t === 'string' && !t.trim())) continue;
    if (typeof t !== 'string' || t.length > TEMPLATE_MAX) throw bad(`A template is up to ${TEMPLATE_MAX} characters`);
    templates[l] = t.trim();
  }
  const excluded = b.excludedStudentIds ?? base.excluded;
  if (!Array.isArray(excluded) || excluded.length > 1000 || excluded.some((id) => typeof id !== 'string' || !UUID.test(id))) throw fail(404, 'NOT_FOUND', 'Student not found');
  const ids = [...new Set(excluded)];
  if (ids.length) {
    const { rows } = await sql.query<{ n: number }>('SELECT count(*)::int AS n FROM learning.students WHERE teacher_id = $1 AND id = ANY($2::uuid[])', [teacherId, ids]);
    if (rows[0]!.n !== ids.length) throw fail(404, 'NOT_FOUND', 'Student not found');
  }
  return {
    enabled: typeof b.enabled === 'boolean' ? b.enabled : base.enabled,
    offsets: sorted,
    sendAt,
    quietFrom,
    quietTo,
    packageNotices: typeof b.packageNotices === 'boolean' ? b.packageNotices : base.packageNotices,
    templates,
    excluded: ids,
  };
}

export async function putRules(sql: Sql, teacherId: string, body: Partial<ReminderRules> | undefined, now: Date): Promise<ReminderRules> {
  const r = await checkRules(sql, teacherId, body);
  await sql.query(
    `INSERT INTO learning.reminder_rules(teacher_id, enabled, offsets, send_at, quiet_from, quiet_to, package_notices, templates, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     ON CONFLICT (teacher_id) DO UPDATE SET enabled = $2, offsets = $3, send_at = $4, quiet_from = $5, quiet_to = $6, package_notices = $7, templates = $8, updated_at = $9`,
    [teacherId, r.enabled, r.offsets, r.sendAt, r.quietFrom, r.quietTo, r.packageNotices, r.templates, now],
  );
  await sql.query('DELETE FROM learning.reminder_exclusions WHERE teacher_id = $1 AND NOT (student_id = ANY($2::uuid[]))', [teacherId, r.excluded]);
  for (const id of r.excluded) {
    await sql.query('INSERT INTO learning.reminder_exclusions(teacher_id, student_id, created_at) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [teacherId, id, now]);
  }
  return getRules(sql, teacherId);
}

// --- What is due --------------------------------------------------------------------------------

interface OpenCharge {
  id: string;
  student_id: string;
  name: string;
  payer_id: string;
  currency: Currency;
  due: number;
  due_on: string;
  period: string | null;
  kind: string;
}

interface PackageLeft {
  id: string;
  student_id: string;
  name: string;
  payer_id: string;
  currency: Currency;
  left: number;
}

interface State {
  payers: PayerRow[];
  charges: OpenCharge[];
  marks: Set<string>;
  claimed: Set<string>;
  packages: PackageLeft[];
}

/** Open charges of students that can get automatic reminders (not archived, not excluded). */
async function loadState(sql: Sql, teacherId: string): Promise<State> {
  const payers = await payerRows(sql, teacherId);
  const { rows: charges } = await sql.query<OpenCharge & { due: string }>(
    `SELECT * FROM (
       SELECT c.id, c.student_id, s.profile->>'firstName' AS name, c.payer_id, c.currency, to_char(c.due_on, 'YYYY-MM-DD') AS due_on, c.period, c.kind,
              c.amount_minor - COALESCE((SELECT sum(a.amount_minor) FROM learning.payment_allocations a WHERE a.charge_id = c.id), 0) AS due
         FROM learning.charges c JOIN learning.students s ON s.id = c.student_id
        WHERE c.teacher_id = $1 AND c.voided_at IS NULL AND s.archived_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM learning.reminder_exclusions x WHERE x.student_id = c.student_id)) q
      WHERE due > 0 ORDER BY due_on, id`,
    [teacherId],
  );
  const { rows: marks } = await sql.query<{ key: string }>('SELECT key FROM learning.reminder_marks WHERE teacher_id = $1', [teacherId]);
  const { rows: claims } = await sql.query<{ charge_ids: string[] }>(`SELECT charge_ids FROM learning.payment_claims WHERE teacher_id = $1 AND status = 'pending'`, [teacherId]);
  const { rows: packages } = await sql.query<PackageLeft>(
    `SELECT k.id, k.student_id, s.profile->>'firstName' AS name, k.payer_id, k.currency,
            (k.size - k.used_before - (SELECT count(*) FROM learning.package_entries e WHERE e.package_id = k.id AND e.reversed_at IS NULL))::int AS left
       FROM learning.packages k JOIN learning.students s ON s.id = k.student_id
      WHERE k.teacher_id = $1 AND k.state = 'active' AND s.archived_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM learning.reminder_exclusions x WHERE x.student_id = k.student_id)
      ORDER BY k.created_at, k.id`,
    [teacherId],
  );
  return {
    payers,
    charges: charges.map((c) => ({ ...c, due: Number(c.due) })),
    marks: new Set(marks.map((m) => m.key)),
    claimed: new Set(claims.flatMap((c) => c.charge_ids)),
    packages,
  };
}

const markKey = (c: OpenCharge, step: number) => `c:${c.id}:${c.due_on}:${step}`;

interface Step {
  charge: OpenCharge;
  step: number;
  final: boolean;
  key: string;
}

/** The step due on `date`: exactly on it, or (for today) the latest one of the last few days not sent yet. */
function stepFor(c: OpenCharge, offsets: number[], date: string, catchUp: boolean, marks: Set<string>): Step | null {
  const last = offsets[offsets.length - 1]!;
  for (const step of [...offsets].reverse()) {
    const on = addDays(c.due_on, step);
    if (on > date) continue;
    if (on < date && (!catchUp || on < addDays(date, -CATCH_UP_DAYS))) return null;
    const key = markKey(c, step);
    // The latest step that applies decides: once it went out, earlier ones are not sent late.
    return marks.has(key) ? null : { charge: c, step, final: step === last, key };
  }
  return null;
}

/** Packages with 1 or 0 lessons left whose renewal is not paid yet (no other active package with lessons). */
function packageNotices(s: State, payerId: string): PackageLeft[] {
  return s.packages.filter(
    (k) => k.payer_id === payerId && k.left <= 1 && k.left >= 0 && !s.marks.has(`p:${k.id}:${k.left}`) && !s.packages.some((o) => o.id !== k.id && o.student_id === k.student_id && o.left > 0),
  );
}

/** The renewal waiting for payment: open charges of pending packages of this student. */
function renewalCharges(s: State, studentId: string, payerId: string, currency: Currency): OpenCharge[] {
  return s.charges.filter((c) => c.kind === 'package' && c.student_id === studentId && c.payer_id === payerId && c.currency === currency && !s.claimed.has(c.id));
}

const asDue = (c: OpenCharge): DueCharge => ({ id: c.id, student_id: c.student_id, due: String(c.due), due_on: c.due_on, period: c.period, kind: c.kind, profile: { firstName: c.name } });

interface Message {
  payer: PayerRow;
  date: string;
  currency: Currency;
  kind: 'auto' | 'package';
  steps: Step[];
  charges: OpenCharge[];
  pkg?: PackageLeft;
  text: string;
}

/**
 * The payer's message for one local date, if any: the first currency (earliest due) with a step;
 * other currencies wait for the next day. Without a step, a package notice.
 */
function messageFor(s: State, rules: Rules, payer: PayerRow, date: string, catchUp: boolean, carried: Map<string, Step>): { message: Message | null; rest: Map<string, Step> } {
  const mine = s.charges.filter((c) => c.payer_id === payer.id && !s.claimed.has(c.id));
  const steps = new Map(carried);
  for (const c of mine) {
    const st = stepFor(c, rules.offsets, date, catchUp, s.marks);
    if (st) steps.set(c.id, st);
  }
  const live = [...steps.values()].filter((st) => mine.some((c) => c.id === st.charge.id));
  if (live.length) {
    const order = (st: Step) => `${st.charge.due_on}|${st.charge.currency}`;
    const currency = [...live].sort((x, y) => (order(x) < order(y) ? -1 : order(x) > order(y) ? 1 : 0))[0]!.charge.currency;
    const chosen = live.filter((st) => st.charge.currency === currency);
    const charges = mine.filter((c) => c.currency === currency);
    const rest = new Map(live.filter((st) => st.charge.currency !== currency).map((st) => [st.charge.id, st]));
    const text = paymentText(payer.locale, charges.map(asDue), currency, rules.templates[payer.locale]);
    return { message: { payer, date, currency, kind: 'auto', steps: chosen, charges, text }, rest };
  }
  if (rules.packageNotices && catchUp) {
    const k = packageNotices(s, payer.id)[0];
    if (k) {
      const renewal = renewalCharges(s, k.student_id, payer.id, k.currency);
      const sum = renewal.reduce((n, c) => n + c.due, 0);
      const text = packageText(payer.locale, k.name, k.left, sum ? { amountMinor: sum, currency: k.currency } : undefined);
      return { message: { payer, date, currency: k.currency, kind: 'package', steps: [], charges: renewal, pkg: k, text }, rest: new Map() };
    }
  }
  return { message: null, rest: new Map() };
}

const canSendNow = (rules: Rules, payer: PayerRow, now: Date) => {
  const t = localTime(now, payer.timezone);
  return t >= rules.sendAt && !inQuietHours(t, rules.quietFrom, rules.quietTo);
};

// --- Scheduler ----------------------------------------------------------------------------------

/** Cron: queue today's steps for every teacher with reminders on, and tell teachers about claims waiting 48 hours. */
export async function planPaymentReminders(sql: Sql, now: Date): Promise<number> {
  let queued = 0;
  const { rows: teachers } = await sql.query<{ teacher_id: string }>('SELECT teacher_id FROM learning.reminder_rules WHERE enabled');
  for (const { teacher_id: teacherId } of teachers) {
    const rules = await loadRules(sql, teacherId);
    const s = await loadState(sql, teacherId);
    for (const payer of s.payers) {
      if (!chatOf(payer, now) || payer.paused_at || !canSendNow(rules, payer, now)) continue;
      const date = localDate(now, payer.timezone);
      const { message } = messageFor(s, rules, payer, date, true, new Map());
      if (!message) continue;
      // One payer at a time: lock, then check the daily limit and the marks again.
      await sql.query('SELECT 1 FROM learning.payers WHERE id = $1 FOR UPDATE', [payer.id]);
      if (await messagedToday(sql, payer.id, payer.timezone, now)) continue;
      const keys = message.kind === 'auto' ? message.steps.map((st) => st.key) : [`p:${message.pkg!.id}:${message.pkg!.left}`];
      const taken = await sql.query('SELECT 1 FROM learning.reminder_marks WHERE key = ANY($1)', [keys]);
      if (taken.rowCount) continue;
      const total = message.charges.reduce((n, c) => n + c.due, 0);
      const step = message.kind === 'auto' ? Math.max(...message.steps.map((st) => st.step)) : message.pkg!.left;
      const { rows } = await sql.query<{ id: string }>(
        `INSERT INTO learning.payment_requests(teacher_id, payer_id, currency, charge_ids, amount_minor, created_at, expires_at, kind, step, package_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
        [teacherId, payer.id, message.currency, message.charges.map((c) => c.id), total, now, new Date(now.getTime() + REQUEST_TTL_MS), message.kind, step, message.pkg?.id ?? null],
      );
      const requestId = rows[0]!.id;
      if (message.kind === 'auto') {
        for (const st of message.steps) {
          await sql.query('INSERT INTO learning.reminder_marks(key, teacher_id, charge_id, final, request_id, created_at) VALUES ($1, $2, $3, $4, $5, $6)', [
            st.key,
            teacherId,
            st.charge.id,
            st.final,
            requestId,
            now,
          ]);
          s.marks.add(st.key);
        }
      } else {
        await sql.query('INSERT INTO learning.reminder_marks(key, teacher_id, request_id, created_at) VALUES ($1, $2, $3, $4)', [keys[0], teacherId, requestId, now]);
        s.marks.add(keys[0]!);
      }
      await enqueue(sql, { payerId: payer.id }, `pay/${requestId}`, { kind: 'pay', requestId }, payerSendTime(now, payer.timezone, rules));
      // After the last step the question goes to the teacher (only if it is still unpaid by then).
      if (message.steps.some((st) => st.final)) await enqueue(sql, { teacherId }, `overdue/${requestId}`, { kind: 'overdue', requestId }, new Date(now.getTime() + 60_000));
      queued++;
    }
  }
  // «Я оплатил» waiting 48 hours: remind only the teacher, once.
  const { rows: stale } = await sql.query<{ id: string; teacher_id: string }>(
    `UPDATE learning.payment_claims SET stale_notified_at = $1 WHERE status = 'pending' AND stale_notified_at IS NULL AND created_at <= $2 RETURNING id, teacher_id`,
    [now, new Date(now.getTime() - CLAIM_STALE_MS)],
  );
  for (const c of stale) await enqueue(sql, { teacherId: c.teacher_id }, `claim-stale/${c.id}`, { kind: 'claim', claimId: c.id, stale: true }, now);
  return queued + stale.length;
}

// --- Sending (called by the outbox right before sending) -----------------------------------------

export type Sending = { chatId: string; text: string; locale: Locale; timezone: string; button: boolean; window: Rules } | { skip: string };

/** What a reminder says at the moment it is sent: recipient, pause, claim, balance and rules are checked again. */
export async function requestForSending(sql: Sql, requestId: string, outboxId?: string, now = new Date()): Promise<Sending> {
  const { rows } = await sql.query<{ payer_id: string; teacher_id: string; currency: Currency; charge_ids: string[]; kind: 'manual' | 'auto' | 'package'; package_id: string | null; custom_text: string | null }>(
    'SELECT payer_id, teacher_id, currency, charge_ids, kind, package_id, custom_text FROM learning.payment_requests WHERE id = $1',
    [requestId],
  );
  const r = rows[0];
  if (!r) return { skip: 'request gone' };
  const p = await payerRow(sql, r.teacher_id, r.payer_id);
  if (minorSelfPayer(p, now)) return { skip: 'minor' };
  const chat = chatOf(p, now);
  if (!chat) return { skip: 'not linked' };
  if (p.paused_at) return { skip: 'paused' };
  const rules = await loadRules(sql, r.teacher_id);
  if (r.kind !== 'manual' && !rules.enabled) return { skip: 'reminders off' };
  // No second financial message the same day (a duplicate queued by a race, or a manual one sent first).
  const today = localDate(now, p.timezone);
  const { rows: others } = await sql.query<{ sent_at: Date }>(
    `SELECT sent_at FROM learning.outbox WHERE payer_id = $1 AND event->>'kind' IN ('pay', 'claim_rejected') AND sent_at IS NOT NULL
        AND (skipped IS NULL OR skipped LIKE 'unknown%') AND sent_at > $2 AND ($3::uuid IS NULL OR id <> $3)`,
    [p.id, new Date(now.getTime() - 2 * 86_400_000), outboxId ?? null],
  );
  if (others.some((o) => localDate(o.sent_at, p.timezone) === today)) return { skip: 'already today' };
  const base = { chatId: chat, locale: p.locale, timezone: p.timezone, window: rules };
  if (r.kind === 'package') {
    if (!rules.packageNotices) return { skip: 'package notices off' };
    const s = await loadState(sql, r.teacher_id);
    const k = s.packages.find((x) => x.id === r.package_id);
    if (!k || k.left > 1) return { skip: 'package changed' };
    if (s.packages.some((o) => o.id !== k.id && o.student_id === k.student_id && o.left > 0)) return { skip: 'renewal paid' };
    const renewal = await dueCharges(sql, p.id, r.currency, r.charge_ids, true);
    const sum = renewal.reduce((n, c) => n + Number(c.due), 0);
    return { ...base, text: packageText(p.locale, k.name, k.left, sum ? { amountMinor: sum, currency: r.currency } : undefined), button: sum > 0 };
  }
  const claim = await sql.query(`SELECT 1 FROM learning.payment_claims WHERE payer_id = $1 AND status = 'pending' AND charge_ids && $2::uuid[]`, [p.id, r.charge_ids]);
  if (claim.rowCount) return { skip: 'claim pending' };
  const due = await dueCharges(sql, p.id, r.currency, r.charge_ids, r.kind === 'auto');
  if (!due.length) return { skip: 'paid' };
  // A one-off text from the manual reminder form replaces the template for this request only.
  return { ...base, text: paymentText(p.locale, due, r.currency, r.custom_text ?? rules.templates[p.locale]), button: true };
}

/** To the teacher after the last step, if the request is still unpaid. */
export async function overdueForSending(sql: Sql, requestId: string): Promise<{ teacherId: string; payer: string; amount: string; students: string } | null> {
  const { rows } = await sql.query<{ payer_id: string; teacher_id: string; currency: Currency; charge_ids: string[] }>(
    'SELECT payer_id, teacher_id, currency, charge_ids FROM learning.payment_requests WHERE id = $1',
    [requestId],
  );
  const r = rows[0];
  if (!r) return null;
  const p = await payerRow(sql, r.teacher_id, r.payer_id);
  const due = await dueCharges(sql, p.id, r.currency, r.charge_ids);
  if (!due.length) return null;
  const names = [...new Set(due.map((d) => d.profile.firstName))].join(', ');
  return { teacherId: r.teacher_id, payer: p.name, amount: formatMoney(due.reduce((n, d) => n + Number(d.due), 0), r.currency), students: names };
}

// --- Preview, journal, test ------------------------------------------------------------------------

/** The next sends with these rules (saved or not), day by day, as the scheduler would make them. Writes nothing. */
export async function preview(sql: Sql, teacherId: string, body: Partial<ReminderRules> | undefined, days: number | undefined, now: Date): Promise<ReminderPreview> {
  const rules = await checkRules(sql, teacherId, body);
  return { items: (await simulate(sql, teacherId, rules, Math.min(Math.max(days ?? 14, 1), 60), now)).map((i) => {
    const { studentIds, ...item } = i;
    void studentIds;
    return item;
  }) };
}

type Simulated = ReminderItem & { studentIds: string[] };

async function simulate(sql: Sql, teacherId: string, rules: Rules, days: number, now: Date): Promise<Simulated[]> {
  const s = await loadState(sql, teacherId);
  const items: Simulated[] = [];
  for (const payer of s.payers) {
    const blocked: ReminderBlock | undefined = !chatOf(payer, now) ? 'not_linked' : payer.paused_at ? 'paused' : undefined;
    const today = localDate(now, payer.timezone);
    const sentToday = !blocked && (await messagedToday(sql, payer.id, payer.timezone, now));
    const marks = new Set(s.marks);
    const state = { ...s, marks };
    let carried = new Map<string, Step>();
    for (let d = 0; d < days; d++) {
      const date = addDays(today, d);
      const { message, rest } = messageFor(state, rules, payer, date, d === 0, carried);
      carried = rest;
      if (!message) continue;
      let sendAt = zonedInstant(date, rules.sendAt, payer.timezone);
      if (d === 0 && sendAt < now) sendAt = payerSendTime(now, payer.timezone, rules);
      if (d === 0 && sentToday) {
        // Today's message already went out: these steps move to tomorrow.
        items.push(toItem(message, sendAt, 'daily_limit'));
        for (const st of message.steps) carried.set(st.charge.id, st);
        continue;
      }
      items.push(toItem(message, sendAt, blocked));
      for (const st of message.steps) marks.add(st.key);
      if (message.pkg) marks.add(`p:${message.pkg.id}:${message.pkg.left}`);
    }
  }
  return items.sort((x, y) => (x.sendAt < y.sendAt ? -1 : x.sendAt > y.sendAt ? 1 : 0)).slice(0, 300);
}

function toItem(m: Message, sendAt: Date, blocked: ReminderBlock | undefined): Simulated {
  const students = [...new Set((m.pkg ? [m.pkg.name] : []).concat(m.charges.map((c) => c.name)))];
  return {
    date: m.date,
    sendAt: sendAt.toISOString(),
    payerId: m.payer.id,
    payerName: m.payer.name,
    students,
    currency: m.currency,
    amountMinor: m.charges.reduce((n, c) => n + c.due, 0),
    kind: m.kind,
    ...(m.kind === 'auto' ? { step: Math.max(...m.steps.map((st) => st.step)) } : {}),
    final: m.steps.some((st) => st.final),
    text: m.text,
    ...(blocked ? { blocked } : {}),
    studentIds: [...new Set((m.pkg ? [m.pkg.student_id] : []).concat(m.charges.map((c) => c.student_id)))],
  };
}

/** The payers' financial messages: planned, sent, cancelled (why), failed, unknown delivery. */
export async function reminderLog(sql: Sql, teacherId: string, limit: number | undefined): Promise<ReminderLogItem[]> {
  const { rows } = await sql.query<{
    id: string;
    run_at: Date;
    sent_at: Date | null;
    skipped: string | null;
    attempts: number;
    last_error: string | null;
    event: { kind: string };
    payer_id: string;
    payer_name: string;
    kind: 'manual' | 'auto' | 'package' | null;
    step: number | null;
    currency: Currency | null;
    amount_minor: string | null;
  }>(
    `SELECT o.id, o.run_at, o.sent_at, o.skipped, o.attempts, o.last_error, o.event, p.id AS payer_id, p.name AS payer_name, r.kind, r.step, r.currency, r.amount_minor
       FROM learning.outbox o JOIN learning.payers p ON p.id = o.payer_id
       LEFT JOIN learning.payment_requests r ON o.event->>'kind' = 'pay' AND r.id = (o.event->>'requestId')::uuid
      WHERE p.teacher_id = $1
      ORDER BY o.run_at DESC, o.id DESC LIMIT $2`,
    [teacherId, Math.min(Math.max(limit ?? 100, 1), 500)],
  );
  return rows.map((o) => {
    const state: ReminderLogItem['state'] = o.sent_at
      ? o.skipped === null
        ? 'sent'
        : o.skipped.startsWith('unknown')
          ? 'unknown'
          : 'cancelled'
      : o.attempts >= 5
        ? 'failed'
        : 'planned';
    const reason = o.skipped ?? (state === 'failed' || (state === 'planned' && o.attempts > 0) ? (o.last_error ?? undefined) : undefined);
    return {
      id: o.id,
      at: o.run_at.toISOString(),
      ...(o.sent_at && !o.skipped ? { sentAt: o.sent_at.toISOString() } : {}),
      state,
      ...(reason ? { reason } : {}),
      payerId: o.payer_id,
      payerName: o.payer_name,
      kind: o.event.kind === 'claim_rejected' ? 'rejection' : (o.kind ?? 'manual'),
      ...(o.step !== null ? { step: o.step } : {}),
      ...(o.currency ? { currency: o.currency } : {}),
      ...(o.amount_minor !== null ? { amountMinor: Number(o.amount_minor) } : {}),
    };
  });
}

/** «Проверить на себе»: the payer's message (or a sample) goes to the teacher's own Telegram. */
export async function testReminder(sql: Sql, teacherId: string, body: Partial<ReminderTest> | undefined, now: Date): Promise<ReminderTestResult> {
  const rules = await loadRules(sql, teacherId);
  const { rows } = await sql.query<{ telegram_id: string | null; bot_locale: string }>('SELECT telegram_id, bot_locale FROM learning.teachers WHERE id = $1', [teacherId]);
  const locale = botLocale(rows[0]?.bot_locale) as Locale;
  let text: string;
  if (body?.payerId) {
    const p = await payerRow(sql, teacherId, body.payerId);
    const currency = body.currency ?? 'EUR';
    if (!isCurrency(currency)) throw fail(422, 'VALIDATION', 'Unknown currency');
    const due = await dueCharges(sql, p.id, currency);
    if (!due.length) throw fail(422, 'NOTHING_DUE', 'Nothing is due for this payer in this currency');
    text = paymentText(p.locale, due, currency, rules.templates[p.locale]);
  } else {
    const sample: DueCharge = { id: 'sample', student_id: 'sample', due: '6000', due_on: addDays(localDate(now, 'Europe/Kyiv'), 2), period: null, kind: 'lesson', profile: { firstName: texts(locale).sampleName } };
    text = paymentText(locale, [sample], 'EUR', rules.templates[locale]);
  }
  if (!rows[0]?.telegram_id) return { ok: false, reason: 'teacher_not_linked', text };
  await enqueue(sql, { teacherId }, `test/${teacherId}/${now.getTime()}`, { kind: 'test', text }, now);
  return { ok: true, text };
}

/** For the payments screen: the next automatic reminder per row and rows where the scenario ended unpaid. */
export async function withReminders(sql: Sql, teacherId: string, summary: BillingSummary, now: Date): Promise<BillingSummary> {
  const { rows: esc } = await sql.query<{ student_id: string; currency: Currency }>(
    `SELECT DISTINCT c.student_id, c.currency FROM learning.reminder_marks m JOIN learning.charges c ON c.id = m.charge_id
      WHERE m.teacher_id = $1 AND m.final AND c.voided_at IS NULL
        AND c.amount_minor > COALESCE((SELECT sum(a.amount_minor) FROM learning.payment_allocations a WHERE a.charge_id = c.id), 0)`,
    [teacherId],
  );
  const escalated = new Set(esc.map((e) => `${e.student_id}:${e.currency}`));
  const rules = await loadRules(sql, teacherId);
  const items = rules.enabled ? (await simulate(sql, teacherId, rules, 31, now)).filter((i) => !i.blocked || i.blocked === 'daily_limit') : [];
  return {
    ...summary,
    rows: summary.rows.map((r) => {
      const next = items.find((i) => i.payerId === r.payerId && i.currency === r.currency && i.kind === 'auto' && i.studentIds.includes(r.studentId));
      return {
        ...r,
        ...(next ? { nextReminderOn: next.date } : {}),
        ...(escalated.has(`${r.studentId}:${r.currency}`) ? { escalated: true } : {}),
      };
    }),
  };
}

export { DEFAULT_RULES };
