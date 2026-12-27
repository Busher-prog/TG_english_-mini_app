import { randomBytes } from 'node:crypto';
import type {
  MonthlyReceived,
  Balance,
  BillingPlan,
  BillingRow,
  BillingSummary,
  Charge,
  ChargeInput,
  Claim,
  ClaimResolve,
  Currency,
  Invite,
  Package,
  PackageInput,
  Payer,
  PayerInput,
  PayerUpdate,
  Payment,
  PaymentInput,
  PlanInput,
  Remindable,
  StudentBilling,
} from '@/client/types';
import { isAdult } from '@/domain/recipients';
import { addDays, inQuietHours, isValidTimeZone, localDate, localTime, zonedInstant } from '@/domain/time';
import type { Sql } from '../db';
import { fail } from '../errors';
import { enqueue } from '../outbox';
import { botLocale } from '../telegram/texts';
import { nameOf } from './decks';
import { DEFAULT_RULES, formatMoney, loadRules, paymentText, type DueCharge } from './reminder-text';
import { getStudent, hashToken, UUID } from './students';

/**
 * Money (TEACHER_SPEC §8). Amounts are whole minor units; currencies are never added up. Charges
 * come from confirmed lessons, months and packages, never from time passing. A payment is confirmed
 * by the teacher by hand and spread over the payer's open charges in the same currency, oldest
 * first; what is left is advance and pays the next charges. Mistakes are voided with a reason and
 * entered again, so the history stays. Work on one payer's money runs under a lock on the payer row.
 */

export const CURRENCIES: readonly Currency[] = ['EUR', 'UAH', 'USD'];
const METHODS = ['transfer', 'card', 'cash', 'other'] as const;
const MAX_MINOR = 100_000_000;
const PAYER_LINK_TTL_MS = 7 * 86_400_000;
export const REQUEST_TTL_MS = 14 * 86_400_000;
export const PAYER_LINK_PREFIX = 'pay_';
/** Financial messages: 10:00 local by default, never 21:00–09:00. */

export const isCurrency = (v: unknown): v is Currency => CURRENCIES.includes(v as Currency);
export const isDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
const id404 = (v: unknown, what: string): string => {
  if (typeof v !== 'string' || !UUID.test(v)) throw fail(404, 'NOT_FOUND', `${what} not found`);
  return v;
};
function amount(v: unknown, allowZero = false): number {
  const n = Number(v);
  if (!Number.isSafeInteger(n) || n < (allowZero ? 0 : 1) || n > MAX_MINOR) throw fail(422, 'VALIDATION', 'Amount must be a whole number of cents');
  return n;
}
function text(v: unknown, max: number, what: string, required = false): string {
  if (v === undefined || v === null) {
    if (required) throw fail(422, 'VALIDATION', `${what} is required`);
    return '';
  }
  if (typeof v !== 'string') throw fail(422, 'VALIDATION', `${what} must be text`);
  const t = v.trim();
  if (required && !t) throw fail(422, 'VALIDATION', `${what} is required`);
  if (t.length > max) throw fail(422, 'VALIDATION', `${what} is too long`);
  return t;
}
const day = (d: Date | string) => (typeof d === 'string' ? d : d.toISOString().slice(0, 10));

// --- Payers ------------------------------------------------------------------------------------

export interface PayerRow {
  id: string;
  teacher_id: string;
  kind: 'parent' | 'student';
  name: string;
  student_id: string | null;
  telegram_id: string | null;
  student_telegram_id: string | null;
  locale: 'ru' | 'uk' | 'en';
  timezone: string;
  paused_at: Date | null;
  student_ids: string[];
  confirmed_at: Date | null;
  invite_expires_at: Date | null;
  /** kind = 'student': the paying student's birth date and zone, for the age rule. */
  student_birth: string | null;
  student_tz: string | null;
}

const PAYER = `
  SELECT p.id, p.teacher_id, p.kind, p.name, p.student_id, p.telegram_id, s.telegram_id AS student_telegram_id, p.locale, p.timezone, p.paused_at,
         p.confirmed_at, s.profile->>'birthDate' AS student_birth, s.timezone AS student_tz,
         (SELECT max(l.expires_at) FROM learning.payer_links l WHERE l.payer_id = p.id AND l.used_at IS NULL) AS invite_expires_at,
         COALESCE((SELECT array_agg(DISTINCT x.sid) FROM (
             SELECT b.student_id AS sid FROM learning.billing_plans b WHERE b.payer_id = p.id AND b.replaced_at IS NULL
             UNION SELECT r.id FROM learning.students r WHERE r.report_parent_id = p.id
             UNION SELECT p.student_id WHERE p.student_id IS NOT NULL) x WHERE x.sid IS NOT NULL), '{}') AS student_ids
    FROM learning.payers p LEFT JOIN learning.students s ON s.id = p.student_id`;

/** A student under 18 (by the birth date, on their own date) never gets money messages, even as their own payer. */
export const minorSelfPayer = (p: PayerRow, now = new Date()) => p.kind === 'student' && isAdult(p.student_birth, localDate(now, p.student_tz ?? p.timezone)) === false;

/**
 * The Telegram chat for financial messages: the parent's own once the teacher confirmed it, or the
 * paying student's (adults and unknown ages only).
 */
export const chatOf = (p: PayerRow, now = new Date()) =>
  p.kind === 'parent' ? (p.confirmed_at ? p.telegram_id : null) : minorSelfPayer(p, now) ? null : p.student_telegram_id;

function toPayer(r: PayerRow): Payer {
  return {
    id: r.id,
    kind: r.kind,
    name: r.name,
    ...(r.student_id ? { studentId: r.student_id } : {}),
    linked: chatOf(r) !== null,
    pending: r.kind === 'parent' && r.telegram_id !== null && r.confirmed_at === null,
    ...(r.invite_expires_at ? { inviteExpiresAt: r.invite_expires_at.toISOString() } : {}),
    paused: r.paused_at !== null,
    locale: r.locale,
    timezone: r.timezone,
    studentIds: r.student_ids,
  };
}

export async function payerRow(sql: Sql, teacherId: string, id: unknown, lock = false): Promise<PayerRow> {
  const pid = id404(id, 'Payer');
  if (lock) await sql.query('SELECT 1 FROM learning.payers WHERE id = $1 AND teacher_id = $2 FOR UPDATE', [pid, teacherId]);
  const { rows } = await sql.query<PayerRow>(`${PAYER} WHERE p.id = $1 AND p.teacher_id = $2`, [pid, teacherId]);
  if (!rows[0]) throw fail(404, 'NOT_FOUND', 'Payer not found');
  return rows[0];
}

export async function payerRows(sql: Sql, teacherId: string): Promise<PayerRow[]> {
  const { rows } = await sql.query<PayerRow>(`${PAYER} WHERE p.teacher_id = $1 ORDER BY p.kind, p.name, p.id`, [teacherId]);
  return rows;
}

export async function listPayers(sql: Sql, teacherId: string): Promise<Payer[]> {
  const { rows } = await sql.query<PayerRow>(`${PAYER} WHERE p.teacher_id = $1 ORDER BY p.kind, p.name, p.id`, [teacherId]);
  return rows.map(toPayer);
}

/** The student pays for themself: one payer row per student, made on first use. */
async function selfPayer(sql: Sql, teacherId: string, studentId: string, now: Date): Promise<string> {
  const s = await getStudent(sql, teacherId, studentId, now);
  const { rows } = await sql.query<{ id: string }>(
    `INSERT INTO learning.payers(teacher_id, kind, name, student_id, locale, timezone) VALUES ($1, 'student', $2, $3, $4, $5)
     ON CONFLICT (student_id) WHERE student_id IS NOT NULL DO UPDATE SET name = learning.payers.name RETURNING id`,
    [teacherId, nameOf(s.profile).slice(0, 120) || 'Student', s.id, botLocale(s.profile.ui), s.profile.timezone],
  );
  return rows[0]!.id;
}

export async function createPayer(sql: Sql, teacherId: string, body: Partial<PayerInput> | undefined, now: Date): Promise<Payer> {
  if (!body || (body.kind !== 'parent' && body.kind !== 'student')) throw fail(422, 'VALIDATION', 'kind is parent or student');
  if (body.kind === 'student') return toPayer(await payerRow(sql, teacherId, await selfPayer(sql, teacherId, id404(body.studentId, 'Student'), now)));
  const name = text(body.name, 120, 'Name', true);
  const timezone = body.timezone ?? 'Europe/Kyiv';
  if (!isValidTimeZone(timezone)) throw fail(422, 'VALIDATION', 'Unknown time zone');
  const locale = body.locale ?? 'ru';
  if (!['ru', 'uk', 'en'].includes(locale)) throw fail(422, 'VALIDATION', 'Unknown language');
  const { rows } = await sql.query<{ id: string }>(
    `INSERT INTO learning.payers(teacher_id, kind, name, locale, timezone) VALUES ($1, 'parent', $2, $3, $4) RETURNING id`,
    [teacherId, name, locale, timezone],
  );
  return toPayer(await payerRow(sql, teacherId, rows[0]!.id));
}

export async function updatePayer(sql: Sql, teacherId: string, id: unknown, body: Partial<PayerUpdate> | undefined, now: Date): Promise<Payer> {
  const p = await payerRow(sql, teacherId, id, true);
  if (!body || typeof body !== 'object') throw fail(400, 'BAD_JSON', 'Body is required');
  const name = body.name === undefined ? p.name : text(body.name, 120, 'Name', true);
  const timezone = body.timezone ?? p.timezone;
  if (!isValidTimeZone(timezone)) throw fail(422, 'VALIDATION', 'Unknown time zone');
  const locale = body.locale ?? p.locale;
  if (!['ru', 'uk', 'en'].includes(locale)) throw fail(422, 'VALIDATION', 'Unknown language');
  const paused = body.paused === undefined ? p.paused_at : body.paused ? (p.paused_at ?? now) : null;
  await sql.query('UPDATE learning.payers SET name = $2, timezone = $3, locale = $4, paused_at = $5 WHERE id = $1', [p.id, name, timezone, locale, paused]);
  return toPayer(await payerRow(sql, teacherId, p.id));
}

/** One-time link for a parent's own Telegram. Only the hash is stored; a new link revokes the old. */
export async function invitePayer(sql: Sql, teacherId: string, id: unknown, bot: string, now: Date): Promise<Invite> {
  const p = await payerRow(sql, teacherId, id, true);
  if (p.kind !== 'parent') throw fail(409, 'NOT_PARENT', 'A paying student uses their own Lumi connection');
  if (p.telegram_id) throw fail(409, 'ALREADY_LINKED', 'This payer is already connected to Telegram');
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(now.getTime() + PAYER_LINK_TTL_MS);
  await sql.query('DELETE FROM learning.payer_links WHERE payer_id = $1 AND used_at IS NULL', [p.id]);
  await sql.query('INSERT INTO learning.payer_links(token_hash, payer_id, expires_at) VALUES ($1, $2, $3)', [hashToken(token), p.id, expiresAt]);
  return { url: `https://t.me/${bot}?start=${PAYER_LINK_PREFIX}${token}`, expiresAt: expiresAt.toISOString() };
}

/** The parent opened the link: the teacher confirms that it is the right person, or rejects the account. */
export async function confirmPayer(sql: Sql, teacherId: string, id: unknown, body: { decision?: unknown } | undefined, now: Date): Promise<Payer> {
  const p = await payerRow(sql, teacherId, id, true);
  if (body?.decision !== 'confirm' && body?.decision !== 'reject') throw fail(422, 'VALIDATION', 'decision is confirm or reject');
  if (p.kind !== 'parent' || !p.telegram_id || p.confirmed_at) throw fail(409, 'NOT_PENDING', 'Nothing to confirm');
  if (body.decision === 'confirm') {
    await sql.query('UPDATE learning.payers SET confirmed_at = $2 WHERE id = $1', [p.id, now]);
    await enqueue(sql, { payerId: p.id }, `parent_confirmed/${p.id}/${now.getTime()}`, { kind: 'parent_confirmed', payerId: p.id }, now);
  } else {
    await sql.query('UPDATE learning.payers SET telegram_id = NULL, confirmed_at = NULL WHERE id = $1', [p.id]);
  }
  return toPayer(await payerRow(sql, teacherId, p.id));
}

/** «Отключить»: the parent's Telegram is forgotten; nothing goes to them until a new link is opened and confirmed. */
export async function disconnectPayer(sql: Sql, teacherId: string, id: unknown): Promise<Payer> {
  const p = await payerRow(sql, teacherId, id, true);
  if (p.kind !== 'parent') throw fail(409, 'NOT_PARENT', 'A paying student uses their own Lumi connection');
  await sql.query('UPDATE learning.payers SET telegram_id = NULL, confirmed_at = NULL WHERE id = $1', [p.id]);
  await sql.query('DELETE FROM learning.payer_links WHERE payer_id = $1 AND used_at IS NULL', [p.id]);
  return toPayer(await payerRow(sql, teacherId, p.id));
}

// --- Tariffs -----------------------------------------------------------------------------------

interface PlanRow {
  id: string;
  student_id: string;
  payer_id: string;
  kind: BillingPlan['kind'];
  currency: Currency;
  price_minor: string;
  package_size: number | null;
  month_day: number | null;
  due_days: number;
  missed: BillingPlan['missed'];
  starts_on: string;
}
const PLAN = `SELECT id, student_id, payer_id, kind, currency, price_minor, package_size, month_day, due_days, missed, to_char(starts_on, 'YYYY-MM-DD') AS starts_on
                FROM learning.billing_plans`;

const toPlan = (r: PlanRow): BillingPlan => ({
  id: r.id,
  studentId: r.student_id,
  payerId: r.payer_id,
  kind: r.kind,
  currency: r.currency,
  priceMinor: Number(r.price_minor),
  ...(r.package_size ? { packageSize: r.package_size } : {}),
  ...(r.month_day ? { monthDay: r.month_day } : {}),
  dueDays: r.due_days,
  missed: r.missed,
  startsOn: r.starts_on,
});

async function currentPlan(sql: Sql, studentId: string): Promise<PlanRow | undefined> {
  const { rows } = await sql.query<PlanRow>(`${PLAN} WHERE student_id = $1 AND replaced_at IS NULL`, [studentId]);
  return rows[0];
}

/** The tariff from now on. Charges already made keep their amounts. */
export async function setPlan(sql: Sql, teacherId: string, studentId: unknown, body: Partial<PlanInput> | undefined, now: Date): Promise<BillingPlan> {
  const s = await getStudent(sql, teacherId, studentId, now);
  if (!body || typeof body !== 'object') throw fail(400, 'BAD_JSON', 'Body is required');
  if (!['lesson', 'package', 'month'].includes(body.kind as string)) throw fail(422, 'VALIDATION', 'Unknown tariff');
  if (!isCurrency(body.currency)) throw fail(422, 'VALIDATION', 'Currency is EUR, UAH or USD');
  const price = amount(body.priceMinor, true);
  const size = body.kind === 'package' ? Number(body.packageSize) : null;
  if (size !== null && (!Number.isInteger(size) || size < 1 || size > 200)) throw fail(422, 'VALIDATION', 'A package has 1–200 lessons');
  const monthDay = body.kind === 'month' ? Number(body.monthDay ?? 1) : null;
  if (monthDay !== null && (!Number.isInteger(monthDay) || monthDay < 1 || monthDay > 28)) throw fail(422, 'VALIDATION', 'Day of the month is 1–28');
  const dueDays = Number(body.dueDays ?? 3);
  if (!Number.isInteger(dueDays) || dueDays < 0 || dueDays > 60) throw fail(422, 'VALIDATION', 'Days to pay: 0–60');
  if (!['free', 'charge', 'ask'].includes(body.missed as string)) throw fail(422, 'VALIDATION', 'Unknown rule for missed lessons');
  if (!isDate(body.startsOn)) throw fail(422, 'VALIDATION', 'Start date is required');
  const payer = await payerRow(sql, teacherId, body.payerId);
  if (payer.kind === 'student' && payer.student_id !== s.id) throw fail(422, 'VALIDATION', 'A student can pay only for themself');
  await sql.query('SELECT 1 FROM learning.students WHERE id = $1 FOR UPDATE', [s.id]);
  await sql.query('UPDATE learning.billing_plans SET replaced_at = $2 WHERE student_id = $1 AND replaced_at IS NULL', [s.id, now]);
  const { rows } = await sql.query<{ id: string }>(
    `INSERT INTO learning.billing_plans(teacher_id, student_id, payer_id, kind, currency, price_minor, package_size, month_day, due_days, missed, starts_on)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
    [teacherId, s.id, payer.id, body.kind, body.currency, price, size, monthDay, dueDays, body.missed, body.startsOn],
  );
  const { rows: plan } = await sql.query<PlanRow>(`${PLAN} WHERE id = $1`, [rows[0]!.id]);
  return toPlan(plan[0]!);
}

/** Who pays for a student: the tariff's payer, or the student themself. */
async function payerFor(sql: Sql, teacherId: string, studentId: string, now: Date): Promise<string> {
  return (await currentPlan(sql, studentId))?.payer_id ?? selfPayer(sql, teacherId, studentId, now);
}

// --- Charges and allocation ----------------------------------------------------------------------

interface ChargeRow {
  id: string;
  student_id: string;
  payer_id: string;
  kind: Charge['kind'];
  currency: Currency;
  amount_minor: string;
  paid_minor: string;
  title: string;
  event_id: string | null;
  period: string | null;
  package_id: string | null;
  due_on: string;
  created_at: Date;
  created_by: string;
  voided_at: Date | null;
  void_reason: string | null;
}
const CHARGE = `
  SELECT c.id, c.student_id, c.payer_id, c.kind, c.currency, c.amount_minor, c.title, c.event_id, c.period, c.package_id,
         to_char(c.due_on, 'YYYY-MM-DD') AS due_on, c.created_at, c.created_by, c.voided_at, c.void_reason,
         COALESCE((SELECT sum(a.amount_minor) FROM learning.payment_allocations a WHERE a.charge_id = c.id), 0) AS paid_minor
    FROM learning.charges c`;

function toCharge(r: ChargeRow, today: string): Charge {
  const amountMinor = Number(r.amount_minor);
  const paidMinor = Number(r.paid_minor);
  const status = r.voided_at ? 'voided' : paidMinor >= amountMinor ? 'paid' : paidMinor > 0 ? 'partial' : 'open';
  return {
    id: r.id,
    studentId: r.student_id,
    payerId: r.payer_id,
    kind: r.kind,
    currency: r.currency,
    amountMinor,
    paidMinor,
    title: r.title,
    ...(r.event_id ? { eventId: r.event_id } : {}),
    ...(r.period ? { period: r.period } : {}),
    ...(r.package_id ? { packageId: r.package_id } : {}),
    dueOn: r.due_on,
    status,
    overdue: (status === 'open' || status === 'partial') && r.due_on < today,
    createdAt: r.created_at.toISOString(),
    createdBy: r.created_by,
    ...(r.voided_at ? { voidedAt: r.voided_at.toISOString() } : {}),
    ...(r.void_reason ? { voidReason: r.void_reason } : {}),
  };
}

async function insertCharge(
  sql: Sql,
  teacherId: string,
  c: { studentId: string; payerId: string; kind: Charge['kind']; currency: Currency; amount: number; title: string; dueOn: string; eventId?: string; period?: string; packageId?: string; by: string },
): Promise<string | null> {
  const { rows } = await sql.query<{ id: string }>(
    `INSERT INTO learning.charges(teacher_id, student_id, payer_id, kind, currency, amount_minor, title, due_on, event_id, period, package_id, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) ON CONFLICT DO NOTHING RETURNING id`,
    [teacherId, c.studentId, c.payerId, c.kind, c.currency, c.amount, c.title.slice(0, 200), c.dueOn, c.eventId ?? null, c.period ?? null, c.packageId ?? null, c.by],
  );
  return rows[0]?.id ?? null;
}

/** Advance of a payer in a currency: received, minus refunds, minus what pays charges. */
async function advanceOf(sql: Sql, payerId: string, currency: Currency): Promise<number> {
  const { rows } = await sql.query<{ n: string }>(
    `SELECT COALESCE((SELECT sum(CASE WHEN kind = 'refund' THEN -amount_minor ELSE amount_minor END) FROM learning.payments
                        WHERE payer_id = $1 AND currency = $2 AND voided_at IS NULL), 0)
          - COALESCE((SELECT sum(a.amount_minor) FROM learning.payment_allocations a JOIN learning.payments p ON p.id = a.payment_id
                        WHERE p.payer_id = $1 AND p.currency = $2 AND p.voided_at IS NULL), 0) AS n`,
    [payerId, currency],
  );
  return Number(rows[0]?.n ?? 0);
}

/**
 * Spends the payer's advance on open charges of the currency: `first` in that order, then by due
 * date. Runs under the payer's row lock. Packages whose charge is paid in full become active.
 */
async function allocate(sql: Sql, payerId: string, currency: Currency, now: Date, first: string[] = []): Promise<void> {
  await sql.query('SELECT 1 FROM learning.payers WHERE id = $1 FOR UPDATE', [payerId]);
  let pool = await advanceOf(sql, payerId, currency);
  if (pool > 0) {
    const { rows: payments } = await sql.query<{ id: string; left: string }>(
      `SELECT p.id, p.amount_minor - COALESCE((SELECT sum(a.amount_minor) FROM learning.payment_allocations a WHERE a.payment_id = p.id), 0) AS left
         FROM learning.payments p WHERE p.payer_id = $1 AND p.currency = $2 AND p.kind = 'payment' AND p.voided_at IS NULL
        ORDER BY p.paid_on, p.created_at, p.id`,
      [payerId, currency],
    );
    const sources = payments.map((p) => ({ id: p.id, left: Number(p.left) })).filter((p) => p.left > 0);
    const { rows: open } = await sql.query<{ id: string; need: string }>(
      `SELECT c.id, c.amount_minor - COALESCE((SELECT sum(a.amount_minor) FROM learning.payment_allocations a WHERE a.charge_id = c.id), 0) AS need
         FROM learning.charges c WHERE c.payer_id = $1 AND c.currency = $2 AND c.voided_at IS NULL
        ORDER BY array_position($3::uuid[], c.id) NULLS LAST, c.due_on, c.created_at, c.id`,
      [payerId, currency, first],
    );
    for (const c of open) {
      let need = Number(c.need);
      while (need > 0 && pool > 0) {
        const src = sources.find((s) => s.left > 0);
        if (!src) break;
        const take = Math.min(need, src.left, pool);
        await sql.query(
          `INSERT INTO learning.payment_allocations(payment_id, charge_id, amount_minor, created_at) VALUES ($1, $2, $3, $4)
           ON CONFLICT (payment_id, charge_id) DO UPDATE SET amount_minor = learning.payment_allocations.amount_minor + EXCLUDED.amount_minor`,
          [src.id, c.id, take, now],
        );
        src.left -= take;
        need -= take;
        pool -= take;
      }
      if (pool <= 0) break;
    }
  }
  await sql.query(
    `UPDATE learning.packages k SET state = 'active', activated_at = $2
      WHERE k.payer_id = $1 AND k.state = 'pending'
        AND EXISTS (SELECT 1 FROM learning.charges c WHERE c.package_id = k.id AND c.voided_at IS NULL
                     AND c.amount_minor <= COALESCE((SELECT sum(a.amount_minor) FROM learning.payment_allocations a WHERE a.charge_id = c.id), 0))`,
    [payerId, now],
  );
}

async function chargeRow(sql: Sql, teacherId: string, id: unknown): Promise<ChargeRow> {
  const cid = id404(id, 'Charge');
  const { rows } = await sql.query<ChargeRow>(`${CHARGE} WHERE c.id = $1 AND c.teacher_id = $2`, [cid, teacherId]);
  if (!rows[0]) throw fail(404, 'NOT_FOUND', 'Charge not found');
  return rows[0];
}

const todayFor = async (sql: Sql, studentId: string, now: Date) => {
  const { rows } = await sql.query<{ timezone: string }>('SELECT timezone FROM learning.students WHERE id = $1', [studentId]);
  return localDate(now, rows[0]?.timezone ?? 'UTC');
};

export async function createCharge(sql: Sql, teacherId: string, body: Partial<ChargeInput> | undefined, now: Date): Promise<Charge> {
  if (!body || typeof body !== 'object') throw fail(400, 'BAD_JSON', 'Body is required');
  const s = await getStudent(sql, teacherId, body.studentId, now);
  if (body.kind !== 'manual' && body.kind !== 'opening') throw fail(422, 'VALIDATION', 'kind is manual or opening');
  if (!isCurrency(body.currency)) throw fail(422, 'VALIDATION', 'Currency is EUR, UAH or USD');
  if (!isDate(body.dueOn)) throw fail(422, 'VALIDATION', 'Due date is required');
  const payerId = await payerFor(sql, teacherId, s.id, now);
  const id = (await insertCharge(sql, teacherId, {
    studentId: s.id,
    payerId,
    kind: body.kind,
    currency: body.currency,
    amount: amount(body.amountMinor),
    title: text(body.title, 200, 'Title'),
    dueOn: body.dueOn,
    by: teacherId,
  }))!;
  await allocate(sql, payerId, body.currency, now);
  return toCharge(await chargeRow(sql, teacherId, id), localDate(now, s.profile.timezone));
}

/** «Перенести срок». */
export async function moveCharge(sql: Sql, teacherId: string, id: unknown, body: { dueOn?: unknown } | undefined, now: Date): Promise<Charge> {
  const c = await chargeRow(sql, teacherId, id);
  if (c.voided_at) throw fail(409, 'VOIDED', 'The charge was cancelled');
  if (!isDate(body?.dueOn)) throw fail(422, 'VALIDATION', 'Due date is required');
  await sql.query(`UPDATE learning.charges SET due_on = $2, history = history || $3::jsonb WHERE id = $1`, [
    c.id,
    body.dueOn,
    JSON.stringify([{ at: now.toISOString(), dueOn: { from: c.due_on, to: body.dueOn } }]),
  ]);
  return toCharge(await chargeRow(sql, teacherId, c.id), await todayFor(sql, c.student_id, now));
}

async function voidChargeRow(sql: Sql, c: { id: string; payer_id: string; currency: Currency; package_id: string | null }, reason: string, now: Date): Promise<void> {
  await sql.query('SELECT 1 FROM learning.payers WHERE id = $1 FOR UPDATE', [c.payer_id]);
  await sql.query('UPDATE learning.charges SET voided_at = $2, void_reason = $3 WHERE id = $1', [c.id, now, reason.slice(0, 300)]);
  // Money that paid it is free again: it goes to other open charges or stays as advance.
  await sql.query('DELETE FROM learning.payment_allocations WHERE charge_id = $1', [c.id]);
  if (c.package_id) await sql.query(`UPDATE learning.packages SET state = 'closed' WHERE id = $1 AND state = 'pending'`, [c.package_id]);
  await allocate(sql, c.payer_id, c.currency, now);
}

export async function voidCharge(sql: Sql, teacherId: string, id: unknown, body: { reason?: unknown } | undefined, now: Date): Promise<Charge> {
  const c = await chargeRow(sql, teacherId, id);
  if (c.voided_at) throw fail(409, 'VOIDED', 'The charge was already cancelled');
  if (c.event_id) throw fail(409, 'FROM_ATTENDANCE', 'This charge comes from the calendar: correct the lesson’s attendance instead');
  await voidChargeRow(sql, c, text(body?.reason, 300, 'Reason', true), now);
  return toCharge(await chargeRow(sql, teacherId, c.id), await todayFor(sql, c.student_id, now));
}

// --- Payments ----------------------------------------------------------------------------------

interface PaymentRow {
  id: string;
  student_id: string;
  payer_id: string;
  kind: 'payment' | 'refund';
  currency: Currency;
  amount_minor: string;
  paid_on: string;
  method: Payment['method'];
  note: string;
  claim_id: string | null;
  created_at: Date;
  created_by: string;
  voided_at: Date | null;
  void_reason: string | null;
  allocations: { charge_id: string; amount_minor: string }[];
}
const PAYMENT = `
  SELECT p.id, p.student_id, p.payer_id, p.kind, p.currency, p.amount_minor, to_char(p.paid_on, 'YYYY-MM-DD') AS paid_on, p.method, p.note, p.claim_id,
         p.created_at, p.created_by, p.voided_at, p.void_reason,
         COALESCE((SELECT json_agg(json_build_object('charge_id', a.charge_id, 'amount_minor', a.amount_minor) ORDER BY a.created_at)
                     FROM learning.payment_allocations a WHERE a.payment_id = p.id), '[]') AS allocations
    FROM learning.payments p`;

const toPayment = (r: PaymentRow): Payment => ({
  id: r.id,
  studentId: r.student_id,
  payerId: r.payer_id,
  kind: r.kind,
  currency: r.currency,
  amountMinor: Number(r.amount_minor),
  paidOn: r.paid_on,
  method: r.method,
  note: r.note,
  ...(r.claim_id ? { claimId: r.claim_id } : {}),
  allocations: r.allocations.map((a) => ({ chargeId: a.charge_id, amountMinor: Number(a.amount_minor) })),
  createdAt: r.created_at.toISOString(),
  createdBy: r.created_by,
  ...(r.voided_at ? { voidedAt: r.voided_at.toISOString() } : {}),
  ...(r.void_reason ? { voidReason: r.void_reason } : {}),
});

async function paymentRow(sql: Sql, teacherId: string, id: string): Promise<PaymentRow> {
  const { rows } = await sql.query<PaymentRow>(`${PAYMENT} WHERE p.id = $1 AND p.teacher_id = $2`, [id, teacherId]);
  if (!rows[0]) throw fail(404, 'NOT_FOUND', 'Payment not found');
  return rows[0];
}

/** «Отметить оплату», «Частичная оплата», a refund of advance. Author and time are kept. */
export async function createPayment(sql: Sql, teacherId: string, body: Partial<PaymentInput> | undefined, now: Date, claimId?: string): Promise<Payment> {
  if (!body || typeof body !== 'object') throw fail(400, 'BAD_JSON', 'Body is required');
  const s = await getStudent(sql, teacherId, body.studentId, now);
  if (!isCurrency(body.currency)) throw fail(422, 'VALIDATION', 'Currency is EUR, UAH or USD');
  const kind = body.kind ?? 'payment';
  if (kind !== 'payment' && kind !== 'refund') throw fail(422, 'VALIDATION', 'kind is payment or refund');
  const sum = amount(body.amountMinor);
  if (!isDate(body.paidOn)) throw fail(422, 'VALIDATION', 'Payment date is required');
  if (body.paidOn > addDays(localDate(now, s.profile.timezone), 1)) throw fail(422, 'VALIDATION', 'The payment date is in the future');
  if (!METHODS.includes(body.method as (typeof METHODS)[number])) throw fail(422, 'VALIDATION', 'Unknown payment method');
  const note = text(body.note, 500, 'Note');
  const payerId = await payerFor(sql, teacherId, s.id, now);
  await sql.query('SELECT 1 FROM learning.payers WHERE id = $1 FOR UPDATE', [payerId]);
  const chargeIds = Array.isArray(body.chargeIds) ? body.chargeIds : [];
  if (chargeIds.length) {
    if (chargeIds.some((x) => typeof x !== 'string' || !UUID.test(x))) throw fail(404, 'NOT_FOUND', 'Charge not found');
    const { rows } = await sql.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM learning.charges WHERE id = ANY($1::uuid[]) AND teacher_id = $2 AND payer_id = $3 AND currency = $4 AND voided_at IS NULL`,
      [chargeIds, teacherId, payerId, body.currency],
    );
    if (rows[0]!.n !== new Set(chargeIds).size) throw fail(422, 'VALIDATION', 'Charges must belong to the same payer and currency');
  }
  if (kind === 'refund' && sum > (await advanceOf(sql, payerId, body.currency))) throw fail(422, 'NO_ADVANCE', 'A refund cannot be larger than the advance');
  const { rows } = await sql.query<{ id: string }>(
    `INSERT INTO learning.payments(teacher_id, payer_id, student_id, kind, currency, amount_minor, paid_on, method, note, claim_id, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
    [teacherId, payerId, s.id, kind, body.currency, sum, body.paidOn, body.method, note, claimId ?? null, teacherId],
  );
  if (kind === 'payment') await allocate(sql, payerId, body.currency, now, chargeIds);
  return toPayment(await paymentRow(sql, teacherId, rows[0]!.id));
}

/** Correction: the payment stops counting, what it paid is open again (or covered by other advance). */
export async function voidPayment(sql: Sql, teacherId: string, id: unknown, body: { reason?: unknown } | undefined, now: Date): Promise<Payment> {
  const p = await paymentRow(sql, teacherId, id404(id, 'Payment'));
  if (p.voided_at) throw fail(409, 'VOIDED', 'The payment was already cancelled');
  const reason = text(body?.reason, 300, 'Reason', true);
  await sql.query('SELECT 1 FROM learning.payers WHERE id = $1 FOR UPDATE', [p.payer_id]);
  if (p.kind === 'payment') {
    // Voiding a payment must not leave refunds larger than what was received.
    const left = (await advanceOf(sql, p.payer_id, p.currency)) + p.allocations.reduce((n, a) => n + Number(a.amount_minor), 0) - Number(p.amount_minor);
    if (left < 0) throw fail(409, 'REFUNDED', 'Cancel the refund first');
  }
  await sql.query('UPDATE learning.payments SET voided_at = $2, void_reason = $3 WHERE id = $1', [p.id, now, reason]);
  await sql.query('DELETE FROM learning.payment_allocations WHERE payment_id = $1', [p.id]);
  await allocate(sql, p.payer_id, p.currency, now);
  return toPayment(await paymentRow(sql, teacherId, p.id));
}

// --- Packages ----------------------------------------------------------------------------------

interface PackageRow {
  id: string;
  student_id: string;
  size: number;
  used: number;
  currency: Currency;
  price_minor: string;
  state: Package['state'];
  opening: boolean;
  expires_on: string | null;
  activated_at: Date | null;
  charge_id: string | null;
  created_at: Date;
}
const PACKAGE = `
  SELECT k.id, k.student_id, k.size, k.used_before + (SELECT count(*)::int FROM learning.package_entries e WHERE e.package_id = k.id AND e.reversed_at IS NULL) AS used,
         k.currency, k.price_minor, k.state, k.opening, to_char(k.expires_on, 'YYYY-MM-DD') AS expires_on, k.activated_at, k.created_at,
         (SELECT c.id FROM learning.charges c WHERE c.package_id = k.id AND c.voided_at IS NULL) AS charge_id
    FROM learning.packages k`;

const toPackage = (r: PackageRow): Package => ({
  id: r.id,
  studentId: r.student_id,
  size: r.size,
  used: r.used,
  remaining: Math.max(r.size - r.used, 0),
  currency: r.currency,
  priceMinor: Number(r.price_minor),
  state: r.state,
  opening: r.opening,
  ...(r.expires_on ? { expiresOn: r.expires_on } : {}),
  ...(r.activated_at ? { activatedAt: r.activated_at.toISOString() } : {}),
  ...(r.charge_id ? { chargeId: r.charge_id } : {}),
  createdAt: r.created_at.toISOString(),
});

/** «Добавить пакет»: active after its charge is paid; an opening package is active at once. */
export async function createPackage(sql: Sql, teacherId: string, body: Partial<PackageInput> | undefined, now: Date): Promise<Package> {
  if (!body || typeof body !== 'object') throw fail(400, 'BAD_JSON', 'Body is required');
  const s = await getStudent(sql, teacherId, body.studentId, now);
  const size = Number(body.size);
  if (!Number.isInteger(size) || size < 1 || size > 200) throw fail(422, 'VALIDATION', 'A package has 1–200 lessons');
  if (!isCurrency(body.currency)) throw fail(422, 'VALIDATION', 'Currency is EUR, UAH or USD');
  const price = amount(body.priceMinor, true);
  if (body.expiresOn !== undefined && !isDate(body.expiresOn)) throw fail(422, 'VALIDATION', 'Invalid expiry date');
  const opening = body.opening === true;
  const usedBefore = opening ? Number(body.usedBefore ?? 0) : 0;
  if (!Number.isInteger(usedBefore) || usedBefore < 0 || usedBefore > size) throw fail(422, 'VALIDATION', 'Used lessons: 0 to the package size');
  const payerId = await payerFor(sql, teacherId, s.id, now);
  const active = opening || price === 0;
  const { rows } = await sql.query<{ id: string }>(
    `INSERT INTO learning.packages(teacher_id, student_id, payer_id, size, used_before, currency, price_minor, state, opening, expires_on, activated_at, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id`,
    [teacherId, s.id, payerId, size, usedBefore, body.currency, price, active ? 'active' : 'pending', opening, body.expiresOn ?? null, active ? now : null, teacherId],
  );
  const id = rows[0]!.id;
  if (!active) {
    const plan = await currentPlan(sql, s.id);
    const today = localDate(now, s.profile.timezone);
    await insertCharge(sql, teacherId, {
      studentId: s.id,
      payerId,
      kind: 'package',
      currency: body.currency,
      amount: price,
      title: `${size}`,
      dueOn: addDays(today, plan?.due_days ?? 3),
      packageId: id,
      by: teacherId,
    });
    await allocate(sql, payerId, body.currency, now);
  }
  return packageById(sql, teacherId, id);
}

async function packageById(sql: Sql, teacherId: string, id: string): Promise<Package> {
  const { rows } = await sql.query<PackageRow>(`${PACKAGE} WHERE k.id = $1 AND k.teacher_id = $2`, [id, teacherId]);
  if (!rows[0]) throw fail(404, 'NOT_FOUND', 'Package not found');
  return toPackage(rows[0]);
}

export async function closePackage(sql: Sql, teacherId: string, id: unknown, now: Date): Promise<Package> {
  const k = await packageById(sql, teacherId, id404(id, 'Package'));
  if (k.state === 'closed') throw fail(409, 'CLOSED', 'The package is already closed');
  if (k.chargeId && k.state === 'pending') {
    const c = await chargeRow(sql, teacherId, k.chargeId);
    await voidChargeRow(sql, c, 'package closed', now);
  }
  await sql.query(`UPDATE learning.packages SET state = 'closed' WHERE id = $1`, [k.id]);
  return packageById(sql, teacherId, k.id);
}

// --- Attendance → money ---------------------------------------------------------------------------

export type AttendeeBilling = 'charge' | 'package' | 'free' | 'no_package' | 'decide';

/**
 * Applies the money side of one lesson's marks (TEACHER_SPEC §8). Idempotent: saving the same marks
 * again or moving the lesson changes nothing; a corrected mark first reverses what the old one did.
 * Nobody is charged twice for a lesson: the unique indexes hold even for different request keys.
 */
export async function billAttendance(
  sql: Sql,
  teacherId: string,
  event: { id: string; startsAt: Date; title: string; status: string },
  marks: { studentId: string; attendance: 'present' | 'absent' | 'excused' | null; charge?: boolean }[],
  now: Date,
): Promise<Map<string, AttendeeBilling>> {
  const out = new Map<string, AttendeeBilling>();
  for (const m of marks) {
    const plan = await currentPlan(sql, m.studentId);
    let want: 'lesson' | 'missed' | 'none' | 'decide' = 'none';
    if (m.attendance === 'present' && event.status === 'done') want = 'lesson';
    else if (m.attendance === 'absent' && (event.status === 'done' || event.status === 'missed') && plan) {
      want = plan.missed === 'free' ? 'none' : plan.missed === 'charge' ? 'missed' : m.charge === true ? 'missed' : m.charge === false ? 'none' : 'decide';
    }
    // A monthly fee covers the month's lessons.
    if (!plan || plan.kind === 'month') want = 'none';

    const { rows: charges } = await sql.query<{ id: string; kind: string; payer_id: string; currency: Currency; package_id: string | null }>(
      `SELECT id, kind, payer_id, currency, package_id FROM learning.charges WHERE event_id = $1 AND student_id = $2 AND voided_at IS NULL FOR UPDATE`,
      [event.id, m.studentId],
    );
    const { rows: entries } = await sql.query<{ id: string; kind: string }>(
      `SELECT id, kind FROM learning.package_entries WHERE event_id = $1 AND student_id = $2 AND reversed_at IS NULL FOR UPDATE`,
      [event.id, m.studentId],
    );
    const had = charges[0] ? { by: 'charge' as const, kind: charges[0].kind } : entries[0] ? { by: 'package' as const, kind: entries[0].kind } : null;
    if (had && had.kind === want) {
      out.set(m.studentId, had.by);
      continue;
    }
    // Reverse what the earlier mark did, with history.
    for (const c of charges) await voidChargeRow(sql, c, 'attendance corrected', now);
    if (entries[0]) await sql.query('UPDATE learning.package_entries SET reversed_at = $2 WHERE id = $1', [entries[0].id, now]);

    if (want === 'none' || want === 'decide' || !plan) {
      out.set(m.studentId, want === 'decide' ? 'decide' : 'free');
      continue;
    }
    if (plan.kind === 'lesson') {
      const { rows: tz } = await sql.query<{ timezone: string }>('SELECT timezone FROM learning.students WHERE id = $1', [m.studentId]);
      const lessonDay = localDate(event.startsAt, tz[0]?.timezone ?? 'UTC');
      await insertCharge(sql, teacherId, {
        studentId: m.studentId,
        payerId: plan.payer_id,
        kind: want,
        currency: plan.currency,
        amount: Number(plan.price_minor) || 1,
        title: `${lessonDay} ${event.title}`.trim(),
        dueOn: addDays(lessonDay, plan.due_days),
        eventId: event.id,
        by: teacherId,
      });
      await allocate(sql, plan.payer_id, plan.currency, now);
      out.set(m.studentId, 'charge');
      continue;
    }
    // Package: the active package that expires first; never below zero without the teacher.
    const { rows: pk } = await sql.query<{ id: string }>(
      `SELECT k.id FROM learning.packages k
        WHERE k.student_id = $1 AND k.state = 'active' AND (k.expires_on IS NULL OR k.expires_on >= $2::date)
          AND k.size > k.used_before + (SELECT count(*) FROM learning.package_entries e WHERE e.package_id = k.id AND e.reversed_at IS NULL)
        ORDER BY k.expires_on NULLS LAST, k.activated_at, k.created_at LIMIT 1 FOR UPDATE`,
      [m.studentId, day(event.startsAt)],
    );
    if (!pk[0]) {
      out.set(m.studentId, 'no_package');
      continue;
    }
    await sql.query(`INSERT INTO learning.package_entries(package_id, event_id, student_id, kind, created_at) VALUES ($1, $2, $3, $4, $5)`, [
      pk[0].id,
      event.id,
      m.studentId,
      want,
      now,
    ]);
    out.set(m.studentId, 'package');
  }
  return out;
}

// --- Monthly charges -----------------------------------------------------------------------------

/** Scheduler: one charge per month and student on the tariff's day, in the student's time zone. */
export async function monthlyCharges(sql: Sql, now: Date): Promise<number> {
  const { rows } = await sql.query<PlanRow & { teacher_id: string; timezone: string }>(
    `SELECT b.id, b.teacher_id, b.student_id, b.payer_id, b.kind, b.currency, b.price_minor, b.package_size, b.month_day, b.due_days, b.missed,
            to_char(b.starts_on, 'YYYY-MM-DD') AS starts_on, s.timezone
       FROM learning.billing_plans b JOIN learning.students s ON s.id = b.student_id
      WHERE b.kind = 'month' AND b.replaced_at IS NULL AND s.archived_at IS NULL AND b.price_minor > 0`,
  );
  let made = 0;
  for (const p of rows) {
    const today = localDate(now, p.timezone);
    const period = today.slice(0, 7);
    const chargeDay = `${period}-${String(p.month_day ?? 1).padStart(2, '0')}`;
    // From the start date on: a tariff that starts after this month's day charges from next month.
    if (today < chargeDay || chargeDay < p.starts_on) continue;
    const id = await insertCharge(sql, p.teacher_id, {
      studentId: p.student_id,
      payerId: p.payer_id,
      kind: 'month',
      currency: p.currency,
      amount: Number(p.price_minor),
      title: period,
      dueOn: addDays(chargeDay, p.due_days),
      period,
      by: 'schedule',
    });
    if (id) {
      made++;
      await allocate(sql, p.payer_id, p.currency, now);
    }
  }
  return made;
}

// --- Reading ---------------------------------------------------------------------------------------

function balances(charges: Charge[], advance: Map<Currency, number>): Balance[] {
  const out = new Map<Currency, Balance>();
  const get = (c: Currency) =>
    out.get(c) ?? (out.set(c, { currency: c, chargedMinor: 0, paidMinor: 0, dueMinor: 0, overdueMinor: 0, advanceMinor: advance.get(c) ?? 0 }), out.get(c)!);
  for (const c of charges) {
    if (c.status === 'voided') continue;
    const b = get(c.currency);
    b.chargedMinor += c.amountMinor;
    b.paidMinor += c.paidMinor;
    const due = c.amountMinor - c.paidMinor;
    if (due > 0) {
      b.dueMinor += due;
      if (c.overdue) b.overdueMinor += due;
      if (!b.nextDueOn || c.dueOn < b.nextDueOn) b.nextDueOn = c.dueOn;
    }
  }
  for (const [c, n] of advance) if (n > 0) get(c);
  return [...out.values()].sort((a, b) => CURRENCIES.indexOf(a.currency) - CURRENCIES.indexOf(b.currency));
}

interface ClaimRow {
  id: string;
  payer_id: string;
  payer_name: string;
  currency: Currency;
  amount_minor: string;
  charge_ids: string[];
  status: Claim['status'];
  reason: string | null;
  created_at: Date;
  resolved_at: Date | null;
  students: { id: string; profile: { firstName: string; lastName?: string } }[];
}
const CLAIM = `
  SELECT cl.id, cl.payer_id, p.name AS payer_name, cl.currency, cl.amount_minor, cl.charge_ids, cl.status, cl.reason, cl.created_at, cl.resolved_at,
         COALESCE((SELECT json_agg(DISTINCT jsonb_build_object('id', s.id, 'profile', s.profile))
                     FROM learning.charges c JOIN learning.students s ON s.id = c.student_id WHERE c.id = ANY(cl.charge_ids)), '[]') AS students
    FROM learning.payment_claims cl JOIN learning.payers p ON p.id = cl.payer_id`;
const toClaim = (r: ClaimRow): Claim => ({
  id: r.id,
  payerId: r.payer_id,
  payerName: r.payer_name,
  studentIds: r.students.map((s) => s.id),
  studentNames: r.students.map((s) => nameOf(s.profile)),
  currency: r.currency,
  amountMinor: Number(r.amount_minor),
  chargeIds: r.charge_ids,
  status: r.status,
  ...(r.reason ? { reason: r.reason } : {}),
  createdAt: r.created_at.toISOString(),
  ...(r.resolved_at ? { resolvedAt: r.resolved_at.toISOString() } : {}),
});

async function lastReminder(sql: Sql, payerId: string): Promise<Date | null> {
  const { rows } = await sql.query<{ at: Date | null }>(`SELECT max(sent_at) AS at FROM learning.outbox WHERE payer_id = $1 AND skipped IS NULL AND sent_at IS NOT NULL`, [payerId]);
  return rows[0]?.at ?? null;
}

export async function studentBilling(sql: Sql, teacherId: string, studentId: unknown, now: Date): Promise<StudentBilling> {
  const s = await getStudent(sql, teacherId, studentId, now);
  const today = localDate(now, s.profile.timezone);
  const plan = await currentPlan(sql, s.id);
  const { rows: selfRow } = await sql.query<{ id: string }>('SELECT id FROM learning.payers WHERE student_id = $1', [s.id]);
  const payerId = plan?.payer_id ?? selfRow[0]?.id;
  const payer = payerId ? toPayer(await payerRow(sql, teacherId, payerId)) : undefined;
  const { rows: charges } = await sql.query<ChargeRow>(`${CHARGE} WHERE c.student_id = $1 AND c.teacher_id = $2 ORDER BY c.due_on DESC, c.created_at DESC LIMIT 300`, [s.id, teacherId]);
  const { rows: payments } = await sql.query<PaymentRow>(`${PAYMENT} WHERE p.student_id = $1 AND p.teacher_id = $2 ORDER BY p.paid_on DESC, p.created_at DESC LIMIT 200`, [s.id, teacherId]);
  const { rows: packages } = await sql.query<PackageRow>(`${PACKAGE} WHERE k.student_id = $1 AND k.teacher_id = $2 ORDER BY k.created_at DESC LIMIT 50`, [s.id, teacherId]);
  const { rows: claims } = payerId
    ? await sql.query<ClaimRow>(`${CLAIM} WHERE cl.payer_id = $1 ORDER BY cl.created_at DESC LIMIT 50`, [payerId])
    : { rows: [] as ClaimRow[] };
  const list = charges.map((c) => toCharge(c, today));
  const advance = new Map<Currency, number>();
  if (payerId) for (const c of CURRENCIES) advance.set(c, await advanceOf(sql, payerId, c));
  const { rows: unbilled } = await sql.query<{ n: number }>(`SELECT count(*)::int AS n FROM learning.event_attendees WHERE student_id = $1 AND billing = 'no_package'`, [s.id]);
  const last = payerId ? await lastReminder(sql, payerId) : null;
  const bal = balances(list, advance);
  const firstDue = bal.find((b) => b.dueMinor > 0)?.currency;
  return {
    studentId: s.id,
    ...(plan ? { plan: toPlan(plan) } : {}),
    ...(payer ? { payer } : {}),
    balances: bal,
    charges: list,
    payments: payments.map(toPayment),
    packages: packages.map(toPackage),
    claims: claims.map(toClaim),
    unbilledLessons: unbilled[0]?.n ?? 0,
    ...(last ? { lastReminderAt: last.toISOString() } : {}),
    remind: payerId ? await remindable(sql, teacherId, payerId, firstDue ?? plan?.currency ?? 'EUR', now) : { ok: false, reason: 'no_payer' },
  };
}

export async function billingSummary(sql: Sql, teacherId: string, q: { from?: string; to?: string; currency?: string; groupId?: string }, now: Date): Promise<BillingSummary> {
  if (q.from !== undefined && !isDate(q.from)) throw fail(422, 'VALIDATION', 'from is a date');
  if (q.to !== undefined && !isDate(q.to)) throw fail(422, 'VALIDATION', 'to is a date');
  if (q.currency !== undefined && !isCurrency(q.currency)) throw fail(422, 'VALIDATION', 'Unknown currency');
  if (q.groupId !== undefined && !UUID.test(q.groupId)) throw fail(404, 'NOT_FOUND', 'Group not found');
  const today = localDate(now, 'UTC');
  const from = q.from ?? `${today.slice(0, 7)}-01`;
  const to = q.to ?? today;

  const { rows: students } = await sql.query<{ id: string; profile: { firstName: string; lastName?: string }; timezone: string }>(
    `SELECT s.id, s.profile, s.timezone FROM learning.students s
      WHERE s.teacher_id = $1 AND s.archived_at IS NULL
        AND ($2::uuid IS NULL OR EXISTS (SELECT 1 FROM learning.group_members m WHERE m.student_id = s.id AND m.group_id = $2))
      ORDER BY s.profile->>'firstName', s.id`,
    [teacherId, q.groupId ?? null],
  );
  const ids = students.map((s) => s.id);
  const { rows: charges } = await sql.query<ChargeRow>(`${CHARGE} WHERE c.teacher_id = $1 AND c.student_id = ANY($2::uuid[]) AND c.voided_at IS NULL`, [teacherId, ids]);
  const { rows: plans } = await sql.query<PlanRow>(`${PLAN} WHERE student_id = ANY($1::uuid[]) AND replaced_at IS NULL`, [ids]);
  const { rows: payers } = await sql.query<PayerRow>(`${PAYER} WHERE p.teacher_id = $1`, [teacherId]);
  const { rows: pkgs } = await sql.query<PackageRow>(`${PACKAGE} WHERE k.teacher_id = $1 AND k.state = 'active'`, [teacherId]);
  const { rows: unbilled } = await sql.query<{ student_id: string; n: number }>(
    `SELECT student_id, count(*)::int AS n FROM learning.event_attendees WHERE student_id = ANY($1::uuid[]) AND billing = 'no_package' GROUP BY student_id`,
    [ids],
  );
  const { rows: claimRows } = await sql.query<ClaimRow>(`${CLAIM} WHERE cl.teacher_id = $1 AND cl.status = 'pending' ORDER BY cl.created_at`, [teacherId]);
  const { rows: received } = await sql.query<{ currency: Currency; n: string }>(
    `SELECT currency, sum(CASE WHEN kind = 'refund' THEN -amount_minor ELSE amount_minor END) AS n FROM learning.payments
      WHERE teacher_id = $1 AND voided_at IS NULL AND paid_on BETWEEN $2 AND $3 AND student_id = ANY($4::uuid[]) GROUP BY currency`,
    [teacherId, from, to, ids],
  );
  const payerById = new Map(payers.map((p) => [p.id, p]));
  const planBy = new Map(plans.map((p) => [p.student_id, p]));
  const lastBy = new Map<string, Date | null>();
  for (const p of payers) lastBy.set(p.id, await lastReminder(sql, p.id));
  const claims = claimRows.map(toClaim);

  const rows: BillingRow[] = [];
  for (const s of students) {
    const plan = planBy.get(s.id);
    const payer = plan ? payerById.get(plan.payer_id) : payers.find((p) => p.student_id === s.id);
    const mine = charges.filter((c) => c.student_id === s.id).map((c) => toCharge(c, localDate(now, s.timezone)));
    const adv = new Map<Currency, number>();
    if (payer) for (const c of CURRENCIES) adv.set(c, await advanceOf(sql, payer.id, c));
    const bal = balances(mine, adv);
    const remaining = pkgs.filter((k) => k.student_id === s.id).reduce((n, k) => n + Math.max(k.size - k.used, 0), 0);
    const base = {
      studentId: s.id,
      name: nameOf(s.profile),
      ...(payer ? { payerId: payer.id, payerName: payer.name } : {}),
      payerLinked: payer ? chatOf(payer) !== null : false,
      ...(plan ? { plan: toPlan(plan) } : {}),
      ...(plan?.kind === 'package' || remaining ? { packageRemaining: remaining } : {}),
      unbilledLessons: unbilled.find((u) => u.student_id === s.id)?.n ?? 0,
      ...(payer && lastBy.get(payer.id) ? { lastReminderAt: lastBy.get(payer.id)!.toISOString() } : {}),
      claims: payer ? claims.filter((c) => c.payerId === payer.id).length : 0,
    };
    const shown = bal.filter((b) => !q.currency || b.currency === q.currency);
    if (!shown.length) {
      if (!q.currency || plan?.currency === q.currency) rows.push({ ...base, ...(plan ? { currency: plan.currency } : {}), chargedMinor: 0, paidMinor: 0, dueMinor: 0, overdueMinor: 0, advanceMinor: 0 });
      continue;
    }
    for (const b of shown) {
      rows.push({
        ...base,
        currency: b.currency,
        chargedMinor: b.chargedMinor,
        paidMinor: b.paidMinor,
        dueMinor: b.dueMinor,
        overdueMinor: b.overdueMinor,
        advanceMinor: b.advanceMinor,
        ...(b.nextDueOn ? { nextDueOn: b.nextDueOn } : {}),
      });
    }
  }
  // The five figures of «Финансы»: what was charged and received in the period, and what is open now.
  // Charges under a pending «Я оплатил» count only as «на сверке», never also as upcoming or overdue.
  const claimed = new Set(claims.flatMap((c) => c.chargeIds));
  const tzOf = new Map(students.map((s) => [s.id, s.timezone]));
  const open = charges.map((c) => toCharge(c, localDate(now, tzOf.get(c.student_id) ?? 'UTC'))).filter((c) => c.status === 'open' || c.status === 'partial');
  const createdIn = (c: ChargeRow) => {
    const d = localDate(c.created_at, tzOf.get(c.student_id) ?? 'UTC');
    return d >= from && d <= to;
  };
  const totals = CURRENCIES.filter((c) => !q.currency || c === q.currency)
    .map((c) => {
      const mine = open.filter((x) => x.currency === c && !claimed.has(x.id));
      return {
        currency: c,
        receivedMinor: Number(received.find((r) => r.currency === c)?.n ?? 0),
        dueMinor: rows.filter((r) => r.currency === c).reduce((n, r) => n + r.dueMinor, 0),
        overdueMinor: rows.filter((r) => r.currency === c).reduce((n, r) => n + r.overdueMinor, 0),
        claims: claims.filter((x) => x.currency === c).length,
        chargedMinor: charges.filter((x) => x.currency === c && !x.voided_at && createdIn(x)).reduce((n, x) => n + Number(x.amount_minor), 0),
        upcomingMinor: mine.filter((x) => !x.overdue).reduce((n, x) => n + x.amountMinor - x.paidMinor, 0),
        overdueOpenMinor: mine.filter((x) => x.overdue).reduce((n, x) => n + x.amountMinor - x.paidMinor, 0),
        claimsMinor: claims.filter((x) => x.currency === c).reduce((n, x) => n + x.amountMinor, 0),
      };
    })
    .filter((t) => t.receivedMinor || t.dueMinor || t.claims || t.chargedMinor || rows.some((r) => r.currency === t.currency));
  return { totals, rows, claims, asOf: today, from, to };
}

/** Payments received per calendar month (by payment date), per currency, for the last `months` months. */
export async function monthlyReceived(sql: Sql, teacherId: string, q: { months?: number }, now: Date): Promise<MonthlyReceived> {
  const months = q.months === undefined ? 12 : Math.trunc(q.months);
  if (!Number.isFinite(months) || months < 1 || months > 24) throw fail(422, 'VALIDATION', 'months is 1–24');
  const today = localDate(now, 'UTC');
  const [y, m] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))];
  const first = new Date(Date.UTC(y, m - months, 1)).toISOString().slice(0, 7);
  const { rows } = await sql.query<{ month: string; currency: Currency; n: string }>(
    `SELECT to_char(paid_on, 'YYYY-MM') AS month, currency, sum(CASE WHEN kind = 'refund' THEN -amount_minor ELSE amount_minor END) AS n
       FROM learning.payments WHERE teacher_id = $1 AND voided_at IS NULL AND paid_on >= $2::date AND paid_on <= $3::date
      GROUP BY 1, 2 ORDER BY 1, 2`,
    [teacherId, `${first}-01`, today],
  );
  return { from: first, to: today.slice(0, 7), months: rows.map((r) => ({ month: r.month, currency: r.currency, receivedMinor: Number(r.n) })) };
}

// --- «Напомнить» and «Я оплатил» ----------------------------------------------------------------

export interface SendWindow {
  sendAt: string;
  quietFrom: string;
  quietTo: string;
}

/** The time a financial message may go out: now, unless it is the payer's quiet hours; then the next send time. */
export function payerSendTime(now: Date, timezone: string, w: SendWindow = DEFAULT_RULES): Date {
  if (!inQuietHours(localTime(now, timezone), w.quietFrom, w.quietTo)) return now;
  const d = localDate(now, timezone);
  const today = zonedInstant(d, w.sendAt, timezone);
  return today > now ? today : zonedInstant(addDays(d, 1), w.sendAt, timezone);
}

/** Open charges of a payer in one currency. `auto` leaves out archived students and students without automatic reminders. */
export async function dueCharges(sql: Sql, payerId: string, currency: Currency, ids?: string[], auto = false): Promise<DueCharge[]> {
  const { rows } = await sql.query<DueCharge>(
    `SELECT c.id, c.student_id, to_char(c.due_on, 'YYYY-MM-DD') AS due_on, c.period, c.kind, s.profile,
            c.amount_minor - COALESCE((SELECT sum(a.amount_minor) FROM learning.payment_allocations a WHERE a.charge_id = c.id), 0) AS due
       FROM learning.charges c JOIN learning.students s ON s.id = c.student_id
      WHERE c.payer_id = $1 AND c.currency = $2 AND c.voided_at IS NULL AND ($3::uuid[] IS NULL OR c.id = ANY($3::uuid[]))
        AND (NOT $4 OR (s.archived_at IS NULL AND NOT EXISTS (SELECT 1 FROM learning.reminder_exclusions x WHERE x.student_id = c.student_id)))
      ORDER BY c.due_on, c.created_at`,
    [payerId, currency, ids ?? null, auto],
  );
  return rows.filter((r) => Number(r.due) > 0);
}

async function remindable(sql: Sql, teacherId: string, payerId: string, currency: Currency, now: Date): Promise<Remindable> {
  const p = await payerRow(sql, teacherId, payerId);
  const rules = await loadRules(sql, teacherId);
  const due = await dueCharges(sql, p.id, currency);
  const text = due.length ? paymentText(p.locale, due, currency, rules.templates[p.locale]) : undefined;
  const base = text ? { text } : {};
  if (!due.length) return { ok: false, reason: 'nothing_due' };
  if (minorSelfPayer(p, now)) return { ok: false, reason: 'minor_self_payer', ...base };
  if (!chatOf(p, now)) return { ok: false, reason: 'not_linked', ...base };
  if (p.paused_at) return { ok: false, reason: 'paused', ...base };
  if (await messagedToday(sql, p.id, p.timezone, now)) return { ok: false, reason: 'already_today', ...base };
  return { ok: true, ...base };
}

/** At most one financial message a day by the payer's own date: a queued one or one sent today. */
export async function messagedToday(sql: Sql, payerId: string, timezone: string, now: Date): Promise<boolean> {
  const today = localDate(now, timezone);
  const { rows } = await sql.query<{ at: Date; sent_at: Date | null }>(
    `SELECT run_at AS at, sent_at FROM learning.outbox
      WHERE payer_id = $1 AND event->>'kind' IN ('pay', 'claim_rejected') AND (skipped IS NULL OR skipped LIKE 'unknown%') AND (sent_at IS NULL OR sent_at > $2)
      ORDER BY run_at DESC LIMIT 5`,
    [payerId, new Date(now.getTime() - 2 * 86_400_000)],
  );
  return rows.some((r) => (!r.sent_at && localDate(r.at, timezone) <= today) || (r.sent_at && localDate(r.sent_at, timezone) === today));
}

/** «Напомнить»: one message with the amount due and «Я оплатил». Checked again right before sending. */
export async function remind(sql: Sql, teacherId: string, payerId: unknown, currency: string | undefined, now: Date): Promise<Remindable> {
  const p = await payerRow(sql, teacherId, payerId, true);
  const cur = currency ?? 'EUR';
  if (!isCurrency(cur)) throw fail(422, 'VALIDATION', 'Unknown currency');
  const check = await remindable(sql, teacherId, p.id, cur, now);
  if (!check.ok) return check;
  const due = await dueCharges(sql, p.id, cur);
  const total = due.reduce((n, c) => n + Number(c.due), 0);
  const { rows } = await sql.query<{ id: string }>(
    `INSERT INTO learning.payment_requests(teacher_id, payer_id, currency, charge_ids, amount_minor, created_at, expires_at) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
    [teacherId, p.id, cur, due.map((c) => c.id), total, now, new Date(now.getTime() + REQUEST_TTL_MS)],
  );
  await enqueue(sql, { payerId: p.id }, `pay/${rows[0]!.id}`, { kind: 'pay', requestId: rows[0]!.id }, payerSendTime(now, p.timezone, await loadRules(sql, teacherId)));
  return check;
}

/** The payer's Telegram account pressed «Я оплатил». A repeated press makes no second claim. */
export async function claimFromTelegram(sql: Sql, telegramId: number, requestId: string, now: Date): Promise<'created' | 'again' | 'invalid' | 'paid'> {
  if (!UUID.test(requestId)) return 'invalid';
  const { rows } = await sql.query<{ id: string; teacher_id: string; payer_id: string; currency: Currency; charge_ids: string[]; expires_at: Date }>(
    'SELECT id, teacher_id, payer_id, currency, charge_ids, expires_at FROM learning.payment_requests WHERE id = $1 FOR UPDATE',
    [requestId],
  );
  const r = rows[0];
  if (!r) return 'invalid';
  const p = await payerRow(sql, r.teacher_id, r.payer_id);
  if (chatOf(p) !== String(telegramId)) return 'invalid';
  const existing = await sql.query('SELECT 1 FROM learning.payment_claims WHERE request_id = $1', [r.id]);
  if (existing.rowCount) return 'again';
  if (r.expires_at <= now) return 'invalid';
  const due = await dueCharges(sql, p.id, r.currency, r.charge_ids);
  if (!due.length) return 'paid';
  const total = due.reduce((n, c) => n + Number(c.due), 0);
  const { rows: made } = await sql.query<{ id: string }>(
    `INSERT INTO learning.payment_claims(teacher_id, payer_id, request_id, currency, amount_minor, charge_ids, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (request_id) DO NOTHING RETURNING id`,
    [r.teacher_id, p.id, r.id, r.currency, total, due.map((c) => c.id), now],
  );
  if (!made[0]) return 'again';
  await enqueue(sql, { teacherId: r.teacher_id }, `claim/${made[0].id}`, { kind: 'claim', claimId: made[0].id }, now);
  return 'created';
}

/** «Подтвердить перевод» (a payment is entered) or reject with a reason that goes to the payer. */
export async function resolveClaim(sql: Sql, teacherId: string, id: unknown, body: Partial<ClaimResolve> | undefined, now: Date): Promise<Claim> {
  const cid = id404(id, 'Claim');
  const { rows } = await sql.query<{ id: string; payer_id: string; currency: Currency; amount_minor: string; charge_ids: string[]; status: string }>(
    'SELECT id, payer_id, currency, amount_minor, charge_ids, status FROM learning.payment_claims WHERE id = $1 AND teacher_id = $2 FOR UPDATE',
    [cid, teacherId],
  );
  const c = rows[0];
  if (!c) throw fail(404, 'NOT_FOUND', 'Claim not found');
  if (c.status !== 'pending') throw fail(409, 'RESOLVED', 'This claim was already resolved');
  if (body?.decision === 'reject') {
    const reason = text(body.reason, 300, 'Reason', true);
    if (body.dueOn !== undefined) {
      // «следующий срок согласуй в интерфейсе»: the open charges of the claim get the agreed date.
      const open = await dueCharges(sql, c.payer_id, c.currency, c.charge_ids);
      for (const ch of open) await moveCharge(sql, teacherId, ch.id, { dueOn: body.dueOn }, now);
    }
    await sql.query(`UPDATE learning.payment_claims SET status = 'rejected', reason = $2, resolved_at = $3, resolved_by = $4 WHERE id = $1`, [c.id, reason, now, teacherId]);
    await enqueue(sql, { payerId: c.payer_id }, `claim-rejected/${c.id}`, { kind: 'claim_rejected', claimId: c.id }, now);
  } else if (body?.decision === 'confirm') {
    const { rows: ch } = await sql.query<{ student_id: string; timezone: string }>(
      `SELECT c.student_id, s.timezone FROM learning.charges c JOIN learning.students s ON s.id = c.student_id WHERE c.id = ANY($1::uuid[]) ORDER BY c.due_on LIMIT 1`,
      [c.charge_ids],
    );
    if (!ch[0]) throw fail(409, 'NO_CHARGES', 'The charges of this claim are gone');
    await createPayment(
      sql,
      teacherId,
      {
        studentId: ch[0].student_id,
        currency: c.currency,
        amountMinor: body.amountMinor ?? Number(c.amount_minor),
        paidOn: body.paidOn ?? localDate(now, ch[0].timezone),
        method: body.method ?? 'transfer',
        chargeIds: c.charge_ids,
      },
      now,
      c.id,
    );
    await sql.query(`UPDATE learning.payment_claims SET status = 'confirmed', resolved_at = $2, resolved_by = $3 WHERE id = $1`, [c.id, now, teacherId]);
  } else throw fail(422, 'VALIDATION', 'decision is confirm or reject');
  const { rows: out } = await sql.query<ClaimRow>(`${CLAIM} WHERE cl.id = $1`, [c.id]);
  return toClaim(out[0]!);
}

export async function claimForSending(sql: Sql, claimId: string): Promise<ClaimRow & { teacher_id: string; payer_chat: string | null; payer_locale: string; payer_tz: string; paused: boolean } | null> {
  const { rows } = await sql.query<ClaimRow & { teacher_id: string }>(`${CLAIM.replace('SELECT cl.id,', 'SELECT cl.teacher_id, cl.id,')} WHERE cl.id = $1`, [claimId]);
  const r = rows[0];
  if (!r) return null;
  const p = await payerRow(sql, r.teacher_id, r.payer_id);
  return { ...r, payer_chat: chatOf(p), payer_locale: p.locale, payer_tz: p.timezone, paused: p.paused_at !== null };
}

// --- Payer link from Telegram --------------------------------------------------------------------

export async function payerLink(sql: Sql, token: string, lock: boolean) {
  const { rows } = await sql.query<{ payer_id: string; expires_at: Date; used_at: Date | null; telegram_id: string | null; locale: string; kind: string }>(
    `SELECT l.payer_id, l.expires_at, l.used_at, p.telegram_id, p.locale, p.kind FROM learning.payer_links l JOIN learning.payers p ON p.id = l.payer_id
      WHERE l.token_hash = $1${lock ? ' FOR UPDATE OF l, p' : ''}`,
    [hashToken(token)],
  );
  return rows[0];
}

/** The parent pressed «Подключить»: the account waits for the teacher's confirmation, who is told about it. */
export async function bindPayer(sql: Sql, token: string, telegramId: number, now: Date): Promise<void> {
  const link = (await payerLink(sql, token, true))!;
  const { rows } = await sql.query<{ teacher_id: string }>('UPDATE learning.payers SET telegram_id = $2, confirmed_at = NULL WHERE id = $1 RETURNING teacher_id', [link.payer_id, telegramId]);
  await enqueue(sql, { teacherId: rows[0]!.teacher_id }, `parent_linked/${link.payer_id}/${now.getTime()}`, { kind: 'parent_linked', payerId: link.payer_id }, now);
  await sql.query('UPDATE learning.payer_links SET used_at = $2 WHERE token_hash = $1', [hashToken(token), now]);
  await sql.query('DELETE FROM learning.payer_links WHERE payer_id = $1 AND used_at IS NULL', [link.payer_id]);
}

export { day as isoDay };
export { formatMoney };
