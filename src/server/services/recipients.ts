import type { Payer, Recipient, RecipientReason, StudentRecipients } from '@/client/types';
import { ageOn, isAdult } from '@/domain/recipients';
import { localDate } from '@/domain/time';
import type { Sql } from '../db';
import { fail } from '../errors';
import { createPayer, listPayers, minorSelfPayer, payerRow, payerRows, type PayerRow } from './billing';
import { nameOf } from './decks';
import { UUID } from './students';

/**
 * Who receives what (Lumy redesign §6). Two separate roles:
 *  - report recipient: progress reports. From 18 the student; before that one confirmed parent.
 *  - payer: money messages, from the current tariff. Changing the payer never gives access to progress.
 * Age is worked out on the day of sending, from the birth date in the profile.
 */

export interface StudentForRecipients {
  id: string;
  teacher_id: string;
  profile: { firstName: string; lastName?: string; birthDate?: string; ui?: string };
  timezone: string;
  telegram_id: string | null;
  active: boolean;
  archived_at: Date | null;
  report_mode: 'auto' | 'off';
  report_parent_id: string | null;
  payer_id: string | null;
}

export const STUDENT_FOR_RECIPIENTS = `
  SELECT s.id, s.teacher_id, s.profile, s.timezone, s.telegram_id, s.active, s.archived_at, s.report_mode, s.report_parent_id,
         (SELECT b.payer_id FROM learning.billing_plans b WHERE b.student_id = s.id AND b.replaced_at IS NULL) AS payer_id
    FROM learning.students s`;

export async function studentsForRecipients(sql: Sql, teacherId: string, ids?: string[]): Promise<StudentForRecipients[]> {
  const { rows } = await sql.query<StudentForRecipients>(
    `${STUDENT_FOR_RECIPIENTS} WHERE s.teacher_id = $1 AND ($2::uuid[] IS NULL OR s.id = ANY($2::uuid[])) ORDER BY s.profile->>'firstName', s.id`,
    [teacherId, ids ?? null],
  );
  return rows;
}

async function oneStudent(sql: Sql, teacherId: string, id: unknown, lock = false): Promise<StudentForRecipients> {
  if (typeof id !== 'string' || !UUID.test(id)) throw fail(404, 'NOT_FOUND', 'Student not found');
  if (lock) await sql.query('SELECT 1 FROM learning.students WHERE id = $1 AND teacher_id = $2 FOR UPDATE', [id, teacherId]);
  const [s] = await studentsForRecipients(sql, teacherId, [id]);
  if (!s) throw fail(404, 'NOT_FOUND', 'Student not found');
  return s;
}

export const today = (s: Pick<StudentForRecipients, 'timezone'>, now: Date) => localDate(now, s.timezone);

/** A parent can get messages: their own Telegram, confirmed by the teacher, not paused. */
export function parentProblem(p: PayerRow | undefined): RecipientReason | undefined {
  if (!p) return 'no_parent';
  if (!p.telegram_id) return 'parent_not_linked';
  if (!p.confirmed_at) return 'parent_pending';
  if (p.paused_at) return 'paused';
  return undefined;
}

export function reportRecipient(s: StudentForRecipients, parents: Map<string, PayerRow>, now: Date): Recipient {
  if (s.archived_at) return { ok: false, reason: 'archived' };
  if (s.report_mode === 'off') return { ok: false, reason: 'report_off' };
  const adult = isAdult(s.profile.birthDate, today(s, now));
  if (adult === null) return { ok: false, reason: 'unknown_age' };
  if (adult) {
    return s.telegram_id ? { ok: true, to: 'student', name: nameOf(s.profile) } : { ok: false, to: 'student', name: nameOf(s.profile), reason: 'student_not_linked' };
  }
  const p = s.report_parent_id ? parents.get(s.report_parent_id) : undefined;
  const problem = parentProblem(p);
  return { ok: !problem, to: 'parent', ...(p ? { name: p.name, payerId: p.id } : {}), ...(problem ? { reason: problem } : {}) };
}

/** Money messages: the tariff's payer. A child under 18 never gets them, not even as their own payer. */
export function payerRecipient(s: StudentForRecipients, payers: Map<string, PayerRow>, now: Date): Recipient {
  const p = s.payer_id ? payers.get(s.payer_id) : undefined;
  if (!p) return { ok: false, reason: 'no_payer' };
  const base = { name: p.name, payerId: p.id };
  if (p.kind === 'student') {
    if (minorSelfPayer(p, now)) return { ok: false, to: 'student', ...base, reason: 'minor_self_payer' };
    if (!p.student_telegram_id) return { ok: false, to: 'student', ...base, reason: 'student_not_linked' };
    if (p.paused_at) return { ok: false, to: 'student', ...base, reason: 'paused' };
    // Unknown age: allowed as before, with a warning to add the birth date.
    return { ok: true, to: 'student', ...base, ...(s.profile.birthDate ? {} : { reason: 'unknown_age' as const }) };
  }
  const problem = parentProblem(p);
  return { ok: !problem, to: 'parent', ...base, ...(problem ? { reason: problem } : {}) };
}

export async function payerMap(sql: Sql, teacherId: string): Promise<Map<string, PayerRow>> {
  return new Map((await payerRows(sql, teacherId)).map((p) => [p.id, p]));
}

function toRecipients(s: StudentForRecipients, payers: Map<string, PayerRow>, now: Date): StudentRecipients {
  const day = today(s, now);
  const adult = isAdult(s.profile.birthDate, day);
  return {
    ...(s.profile.birthDate ? { birthDate: s.profile.birthDate, age: ageOn(s.profile.birthDate, day) } : {}),
    adult: adult === null ? 'unknown' : adult ? 'yes' : 'no',
    reportMode: s.report_mode,
    ...(s.report_parent_id ? { reportParentId: s.report_parent_id } : {}),
    report: reportRecipient(s, payers, now),
    payer: payerRecipient(s, payers, now),
  };
}

export async function getRecipients(sql: Sql, teacherId: string, id: unknown, now: Date): Promise<StudentRecipients> {
  const s = await oneStudent(sql, teacherId, id);
  return toRecipients(s, await payerMap(sql, teacherId), now);
}

export async function setRecipients(sql: Sql, teacherId: string, id: unknown, body: { reportMode?: unknown; reportParentId?: unknown } | undefined, now: Date): Promise<StudentRecipients> {
  const s = await oneStudent(sql, teacherId, id, true);
  if (!body || typeof body !== 'object') throw fail(400, 'BAD_JSON', 'Body is required');
  const mode = body.reportMode ?? s.report_mode;
  if (mode !== 'auto' && mode !== 'off') throw fail(422, 'VALIDATION', 'reportMode is auto or off');
  let parent = s.report_parent_id;
  if (body.reportParentId !== undefined) {
    if (body.reportParentId === '' || body.reportParentId === null) parent = null;
    else {
      const p = await payerRow(sql, teacherId, body.reportParentId);
      if (p.kind !== 'parent') throw fail(422, 'VALIDATION', 'Reports go to a parent');
      parent = p.id;
    }
  }
  await sql.query('UPDATE learning.students SET report_mode = $2, report_parent_id = $3 WHERE id = $1', [s.id, mode, parent]);
  return getRecipients(sql, teacherId, s.id, now);
}

/** «Подключить родителя»: a parent (new, or one the teacher already has) becomes the report recipient. */
export async function addParent(
  sql: Sql,
  teacherId: string,
  id: unknown,
  body: { name?: unknown; locale?: unknown; timezone?: unknown; payerId?: unknown } | undefined,
  now: Date,
): Promise<Payer> {
  const s = await oneStudent(sql, teacherId, id, true);
  let payerId: string;
  if (body?.payerId !== undefined) {
    const p = await payerRow(sql, teacherId, body.payerId);
    if (p.kind !== 'parent') throw fail(422, 'VALIDATION', 'Choose a parent');
    payerId = p.id;
  } else {
    const created = await createPayer(
      sql,
      teacherId,
      {
        kind: 'parent',
        name: typeof body?.name === 'string' ? body.name : undefined,
        locale: (body?.locale as Payer['locale'] | undefined) ?? ((['ru', 'uk', 'en'] as const).find((l) => l === s.profile.ui) ?? 'ru'),
        timezone: typeof body?.timezone === 'string' ? body.timezone : s.timezone,
      },
      now,
    );
    payerId = created.id;
  }
  await sql.query('UPDATE learning.students SET report_parent_id = $2 WHERE id = $1', [s.id, payerId]);
  const all = await listPayers(sql, teacherId);
  return all.find((p) => p.id === payerId)!;
}
