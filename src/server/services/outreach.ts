import type { MessageLogItem, MessagePreview, MessageRecipient, MessageTemplate, ScheduledMessage } from '@/client/types';
import { render, unknownMarkers, type TemplateKind } from '@/domain/template';
import { addDays, isValidTime, isValidTimeZone, localDate, localTime, zonedInstant } from '@/domain/time';
import type { Sql } from '../db';
import { fail } from '../errors';
import { enqueue, MAX_ATTEMPTS } from '../outbox';
import { chatOf, CURRENCIES, dueCharges, messagedToday, minorSelfPayer, payerSendTime, REQUEST_TTL_MS, type PayerRow } from './billing';
import { nameOf } from './decks';
import { parentProblem, payerMap, studentsForRecipients, type StudentForRecipients } from './recipients';
import { loadRules, paymentText, type DueCharge } from './reminder-text';
import { UUID } from './students';

/**
 * «Создать напоминание» (Lumy redesign §7): one form for a message now or later, once or repeating.
 *  - To students the text goes into the in-app chat; Telegram only says that there is a message
 *    (no lesson or private text in a child's Telegram).
 *  - To parents the text goes to their confirmed private chat, one copy per parent.
 *  - Payment messages follow the payer rules: one financial message a day, never to a child.
 * Every recipient, sent or skipped, gets a row in the log (outbox).
 */

type Kind = 'general' | 'payment';
type Audience = 'students' | 'parents' | 'group' | 'all';
type Repeat = 'none' | 'daily' | 'weekly' | 'monthly';

export interface MessageSpec {
  kind: Kind;
  audience: Audience;
  studentIds: string[];
  groupId: string | null;
  body: string;
  templateId: string | null;
  timezone: string;
  localTime: string;
  repeat: Repeat;
  monthDay: number | null;
  /** null: now. */
  firstAt: Date | null;
}

interface Target extends MessageRecipient {
  studentId?: string;
  payerId?: string;
  currency?: (typeof CURRENCIES)[number];
  due?: DueCharge[];
  payerTz?: string;
}

const BODY_MAX = 1000;
const HM = /^([01]\d|2[0-3]):[0-5]\d$/;

// --- Templates ---------------------------------------------------------------------------------

interface TemplateRow {
  id: string;
  name: string;
  kind: TemplateKind;
  locale: 'ru' | 'uk' | 'en';
  body: string;
  updated_at: Date;
}
const toTemplate = (r: TemplateRow): MessageTemplate => ({ id: r.id, name: r.name, kind: r.kind, locale: r.locale, body: r.body, updatedAt: r.updated_at.toISOString() });

function checkBody(v: unknown, kind: Kind): string {
  const t = typeof v === 'string' ? v.trim() : '';
  if (!t) throw fail(422, 'VALIDATION', 'Text is required');
  if (t.length > BODY_MAX) throw fail(422, 'VALIDATION', `Text is up to ${BODY_MAX} characters`);
  const unknown = unknownMarkers(t, kind);
  if (unknown.length) throw fail(422, 'UNKNOWN_VARIABLE', `Unknown variables: ${unknown.map((x) => `{{${x}}}`).join(', ')}`);
  return t;
}

function checkTemplate(body: Record<string, unknown> | undefined) {
  if (!body || typeof body !== 'object') throw fail(400, 'BAD_JSON', 'Body is required');
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (!name || name.length > 80) throw fail(422, 'VALIDATION', 'Name is required (up to 80 characters)');
  if (body.kind !== 'general' && body.kind !== 'payment') throw fail(422, 'VALIDATION', 'kind is general or payment');
  if (!['ru', 'uk', 'en'].includes(body.locale as string)) throw fail(422, 'VALIDATION', 'Unknown language');
  return { name, kind: body.kind as Kind, locale: body.locale as TemplateRow['locale'], body: checkBody(body.body, body.kind as Kind) };
}

export async function listTemplates(sql: Sql, teacherId: string): Promise<MessageTemplate[]> {
  const { rows } = await sql.query<TemplateRow>('SELECT id, name, kind, locale, body, updated_at FROM learning.message_templates WHERE teacher_id = $1 ORDER BY kind, name, id', [teacherId]);
  return rows.map(toTemplate);
}

export async function createTemplate(sql: Sql, teacherId: string, body: Record<string, unknown> | undefined, now: Date): Promise<MessageTemplate> {
  const t = checkTemplate(body);
  const { rows: count } = await sql.query<{ n: number }>('SELECT count(*)::int AS n FROM learning.message_templates WHERE teacher_id = $1', [teacherId]);
  if ((count[0]?.n ?? 0) >= 100) throw fail(409, 'LIMIT', 'Up to 100 templates');
  const { rows } = await sql.query<TemplateRow>(
    `INSERT INTO learning.message_templates(teacher_id, name, kind, locale, body, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $6)
     RETURNING id, name, kind, locale, body, updated_at`,
    [teacherId, t.name, t.kind, t.locale, t.body, now],
  );
  return toTemplate(rows[0]!);
}

export async function updateTemplate(sql: Sql, teacherId: string, id: unknown, body: Record<string, unknown> | undefined, now: Date): Promise<MessageTemplate> {
  if (typeof id !== 'string' || !UUID.test(id)) throw fail(404, 'NOT_FOUND', 'Template not found');
  const t = checkTemplate(body);
  const { rows } = await sql.query<TemplateRow>(
    `UPDATE learning.message_templates SET name = $3, kind = $4, locale = $5, body = $6, updated_at = $7 WHERE id = $1 AND teacher_id = $2
     RETURNING id, name, kind, locale, body, updated_at`,
    [id, teacherId, t.name, t.kind, t.locale, t.body, now],
  );
  if (!rows[0]) throw fail(404, 'NOT_FOUND', 'Template not found');
  return toTemplate(rows[0]);
}

export async function deleteTemplate(sql: Sql, teacherId: string, id: unknown): Promise<{ ok: true }> {
  if (typeof id !== 'string' || !UUID.test(id)) throw fail(404, 'NOT_FOUND', 'Template not found');
  const r = await sql.query('DELETE FROM learning.message_templates WHERE id = $1 AND teacher_id = $2', [id, teacherId]);
  if (!r.rowCount) throw fail(404, 'NOT_FOUND', 'Template not found');
  return { ok: true };
}

// --- The form ----------------------------------------------------------------------------------

const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/** The next local day of a repeating message after `day`. Monthly keeps its day, the last day in short months. */
export function nextDay(day: string, repeat: Repeat, monthDay: number | null): string {
  if (repeat === 'daily') return addDays(day, 1);
  if (repeat === 'weekly') return addDays(day, 7);
  const [y, m] = day.split('-').map(Number) as [number, number];
  const ny = m === 12 ? y + 1 : y;
  const nm = m === 12 ? 1 : m + 1;
  const d = Math.min(monthDay ?? Number(day.slice(8, 10)), lastDay(ny, nm));
  return `${ny}-${String(nm).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export async function checkSpec(sql: Sql, teacherId: string, body: Record<string, unknown> | undefined, now: Date): Promise<MessageSpec> {
  if (!body || typeof body !== 'object') throw fail(400, 'BAD_JSON', 'Body is required');
  const kind = body.kind;
  if (kind !== 'general' && kind !== 'payment') throw fail(422, 'VALIDATION', 'kind is general or payment');
  const audience = body.audience;
  if (!['students', 'parents', 'group', 'all'].includes(audience as string)) throw fail(422, 'VALIDATION', 'Unknown audience');
  const studentIds = Array.isArray(body.studentIds) ? [...new Set(body.studentIds)] : [];
  if (studentIds.length > 500 || studentIds.some((x) => typeof x !== 'string' || !UUID.test(x))) throw fail(422, 'VALIDATION', 'Invalid student id');
  const groupId = typeof body.groupId === 'string' && body.groupId ? body.groupId : null;
  if (groupId && !UUID.test(groupId)) throw fail(404, 'NOT_FOUND', 'Group not found');
  if (audience === 'students' && !studentIds.length) throw fail(422, 'NO_RECIPIENTS', 'Choose at least one student');
  if (audience === 'group' && !groupId) throw fail(422, 'NO_RECIPIENTS', 'Choose a group');
  if (groupId) {
    const g = await sql.query('SELECT 1 FROM learning.groups WHERE id = $1 AND teacher_id = $2', [groupId, teacherId]);
    if (!g.rowCount) throw fail(404, 'NOT_FOUND', 'Group not found');
  }
  if (studentIds.length) {
    const { rows } = await sql.query<{ n: number }>('SELECT count(*)::int AS n FROM learning.students WHERE teacher_id = $1 AND id = ANY($2::uuid[])', [teacherId, studentIds]);
    if (rows[0]!.n !== studentIds.length) throw fail(404, 'NOT_FOUND', 'Student not found');
  }
  let templateId: string | null = null;
  if (typeof body.templateId === 'string' && body.templateId) {
    const t = UUID.test(body.templateId) ? await sql.query('SELECT 1 FROM learning.message_templates WHERE id = $1 AND teacher_id = $2', [body.templateId, teacherId]) : null;
    if (!t?.rowCount) throw fail(404, 'NOT_FOUND', 'Template not found');
    templateId = body.templateId;
  }
  const text = checkBody(body.body, kind);
  const timezone = typeof body.timezone === 'string' ? body.timezone : '';
  if (!isValidTimeZone(timezone)) throw fail(422, 'VALIDATION', 'Unknown time zone');
  const when = body.when;
  if (when !== 'now' && when !== 'later') throw fail(422, 'VALIDATION', 'when is now or later');
  const repeat = (body.repeat ?? 'none') as Repeat;
  if (!['none', 'daily', 'weekly', 'monthly'].includes(repeat)) throw fail(422, 'VALIDATION', 'Unknown repeat');
  if (when === 'now') {
    if (repeat !== 'none') throw fail(422, 'VALIDATION', 'A repeating message starts at a set time');
    return { kind, audience: audience as Audience, studentIds: studentIds as string[], groupId, body: text, templateId, timezone, localTime: localTime(now, timezone), repeat, monthDay: null, firstAt: null };
  }
  const date = body.date;
  const time = body.localTime;
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw fail(422, 'VALIDATION', 'Choose the day');
  if (typeof time !== 'string' || !HM.test(time) || !isValidTime(time)) throw fail(422, 'VALIDATION', 'Choose the time');
  const firstAt = zonedInstant(date, time, timezone);
  if (firstAt.getTime() <= now.getTime()) throw fail(422, 'IN_PAST', 'The time has already passed');
  if (firstAt.getTime() > now.getTime() + 366 * 86_400_000) throw fail(422, 'VALIDATION', 'Up to a year ahead');
  return {
    kind,
    audience: audience as Audience,
    studentIds: studentIds as string[],
    groupId,
    body: text,
    templateId,
    timezone,
    localTime: time,
    repeat,
    monthDay: repeat === 'monthly' ? Number(date.slice(8, 10)) : null,
    firstAt,
  };
}

/** The students a message is about, without archived ones. */
async function students(sql: Sql, teacherId: string, spec: Pick<MessageSpec, 'audience' | 'studentIds' | 'groupId'>): Promise<StudentForRecipients[]> {
  const all = (await studentsForRecipients(sql, teacherId)).filter((s) => !s.archived_at);
  if (spec.audience === 'all' || (spec.audience === 'parents' && !spec.studentIds.length && !spec.groupId)) return all;
  const ids = new Set(spec.studentIds);
  if (spec.groupId) {
    const { rows } = await sql.query<{ student_id: string }>('SELECT student_id FROM learning.group_members WHERE group_id = $1', [spec.groupId]);
    for (const r of rows) ids.add(r.student_id);
  }
  return all.filter((s) => ids.has(s.id));
}

async function teacherName(sql: Sql, teacherId: string): Promise<string> {
  const { rows } = await sql.query<{ display_name: string }>('SELECT display_name FROM learning.teachers WHERE id = $1', [teacherId]);
  return rows[0]?.display_name ?? '';
}

/** The next planned lesson of any of these students. */
async function nextLesson(sql: Sql, studentIds: string[], now: Date): Promise<{ at: Date; url: string | null } | null> {
  const { rows } = await sql.query<{ starts_at: Date; meeting_url: string | null }>(
    `SELECT e.starts_at, e.meeting_url FROM learning.events e JOIN learning.event_attendees a ON a.event_id = e.id
      WHERE a.student_id = ANY($1::uuid[]) AND e.status = 'scheduled' AND e.starts_at > $2 ORDER BY e.starts_at LIMIT 1`,
    [studentIds, now],
  );
  return rows[0] ? { at: rows[0].starts_at, url: rows[0].meeting_url } : null;
}

const when = (at: Date, tz: string) => {
  const d = localDate(at, tz);
  return `${d.slice(8, 10)}.${d.slice(5, 7)} ${localTime(at, tz)}`;
};

async function generalValues(sql: Sql, teacher: string, kids: StudentForRecipients[], tz: string, now: Date) {
  const lesson = await nextLesson(sql, kids.map((k) => k.id), now);
  return {
    name: kids.map((k) => k.profile.firstName).join(', '),
    teacher,
    nextLesson: lesson ? when(lesson.at, tz) : undefined,
    lessonLink: lesson?.url ?? undefined,
  };
}

/** Something already went to this recipient in the last 24 hours (sent or waiting). */
async function recent(sql: Sql, to: { studentId?: string; payerId?: string }, now: Date): Promise<string | undefined> {
  const { rows } = await sql.query<{ at: Date }>(
    `SELECT COALESCE(sent_at, run_at) AS at FROM learning.outbox
      WHERE ${to.studentId ? 'student_id' : 'payer_id'} = $1 AND skipped IS NULL AND COALESCE(sent_at, run_at) > $2 AND COALESCE(sent_at, run_at) <= $3
      ORDER BY 1 DESC LIMIT 1`,
    [to.studentId ?? to.payerId, new Date(now.getTime() - 86_400_000), now],
  );
  return rows[0]?.at.toISOString();
}

const skip = (key: string, kind: Target['kind'], name: string, studentNames: string[], reason: NonNullable<Target['reason']>, extra: Partial<Target> = {}): Target => ({
  key,
  kind,
  name,
  studentNames,
  ok: false,
  reason,
  ...extra,
});

/** Who gets the message and what each one sees, worked out now (sending does it again). */
export async function targets(sql: Sql, teacherId: string, spec: MessageSpec, now: Date): Promise<Target[]> {
  const list = await students(sql, teacherId, spec);
  const payers = await payerMap(sql, teacherId);
  const out: Target[] = [];

  if (spec.kind === 'payment') {
    const byPayer = new Map<string, StudentForRecipients[]>();
    for (const s of list) {
      if (!s.payer_id || !payers.has(s.payer_id)) out.push(skip(`student:${s.id}`, 'student', nameOf(s.profile), [s.profile.firstName], 'no_payer', { studentId: s.id }));
      else byPayer.set(s.payer_id, [...(byPayer.get(s.payer_id) ?? []), s]);
    }
    for (const [payerId, kids] of byPayer) {
      const p = payers.get(payerId)!;
      const names = kids.map((k) => k.profile.firstName);
      const base = { payerId, payerTz: p.timezone };
      const problem = payerBlock(p, now);
      let first = true;
      let anyDue = false;
      for (const cur of CURRENCIES) {
        const due = await dueCharges(sql, p.id, cur);
        if (!due.length) continue;
        anyDue = true;
        const text = paymentText(p.locale, due, cur, spec.body, true);
        // The message covers everything this payer owes, so it names every child in it.
        for (const c of due) if (!names.includes(c.profile.firstName)) names.push(c.profile.firstName);
        const key = `pay:${p.id}:${cur}`;
        if (problem) out.push(skip(key, 'payer', p.name, names, problem, { ...base, text }));
        else if (!first || (await messagedToday(sql, p.id, p.timezone, now))) out.push(skip(key, 'payer', p.name, names, 'already_today', { ...base, text }));
        else {
          const recentAt = await recent(sql, { payerId: p.id }, now);
          out.push({ key, kind: 'payer', name: p.name, studentNames: names, ok: true, text, ...base, currency: cur, due, ...(recentAt ? { recentAt } : {}) });
          first = false;
        }
      }
      if (!anyDue) out.push(skip(`pay:${p.id}`, 'payer', p.name, names, 'no_debt', base));
    }
    return out;
  }

  const teacher = await teacherName(sql, teacherId);
  if (spec.audience !== 'parents') {
    for (const s of list) {
      const key = `student:${s.id}`;
      const name = nameOf(s.profile);
      if (!s.telegram_id) out.push(skip(key, 'student', name, [s.profile.firstName], 'student_not_linked', { studentId: s.id }));
      else if (!s.active) out.push(skip(key, 'student', name, [s.profile.firstName], 'paused', { studentId: s.id }));
      else {
        const text = render(spec.body, await generalValues(sql, teacher, [s], s.timezone, now));
        if (text === null) out.push(skip(key, 'student', name, [s.profile.firstName], 'missing_value', { studentId: s.id }));
        else {
          const recentAt = await recent(sql, { studentId: s.id }, now);
          out.push({ key, kind: 'student', name, studentNames: [s.profile.firstName], ok: true, text, studentId: s.id, ...(recentAt ? { recentAt } : {}) });
        }
      }
    }
    return out;
  }

  // Parents: the report parent, or a parent who pays. One copy per parent for all their children.
  const byParent = new Map<string, StudentForRecipients[]>();
  for (const s of list) {
    const tariffParent = s.payer_id && payers.get(s.payer_id)?.kind === 'parent' ? s.payer_id : null;
    const parentId = s.report_parent_id ?? tariffParent;
    if (!parentId || !payers.has(parentId)) out.push(skip(`student:${s.id}`, 'student', nameOf(s.profile), [s.profile.firstName], 'no_parent', { studentId: s.id }));
    else byParent.set(parentId, [...(byParent.get(parentId) ?? []), s]);
  }
  for (const [parentId, kids] of byParent) {
    const p = payers.get(parentId)!;
    const names = kids.map((k) => k.profile.firstName);
    const key = `parent:${p.id}`;
    const problem = parentProblem(p);
    if (problem) {
      out.push(skip(key, 'parent', p.name, names, problem, { payerId: p.id }));
      continue;
    }
    const text = render(spec.body, await generalValues(sql, teacher, kids, p.timezone, now));
    if (text === null) out.push(skip(key, 'parent', p.name, names, 'missing_value', { payerId: p.id }));
    else {
      const recentAt = await recent(sql, { payerId: p.id }, now);
      out.push({ key, kind: 'parent', name: p.name, studentNames: names, ok: true, text, payerId: p.id, payerTz: p.timezone, ...(recentAt ? { recentAt } : {}) });
    }
  }
  return out;
}

function payerBlock(p: PayerRow, now: Date): Target['reason'] | undefined {
  if (minorSelfPayer(p, now)) return 'minor_self_payer';
  if (p.kind === 'parent') return parentProblem(p);
  if (!chatOf(p, now)) return 'student_not_linked';
  if (p.paused_at) return 'paused';
  return undefined;
}

const publicTarget = (t: Target): MessageRecipient => {
  const { studentId, payerId, currency, due, payerTz, ...rest } = t;
  void [studentId, payerId, currency, due, payerTz];
  return rest;
};

export async function preview(sql: Sql, teacherId: string, body: Record<string, unknown> | undefined, now: Date): Promise<MessagePreview> {
  const spec = await checkSpec(sql, teacherId, body, now);
  const list = await targets(sql, teacherId, spec, now);
  return {
    recipients: list.map(publicTarget),
    count: list.filter((t) => t.ok).length,
    skipped: list.filter((t) => !t.ok).length,
    ...(spec.firstAt ? { firstAt: spec.firstAt.toISOString() } : {}),
  };
}

/** Sends one run: every recipient gets a queued message or a skipped row in the log. */
async function deliver(sql: Sql, teacherId: string, scheduleId: string, run: number, spec: MessageSpec, now: Date): Promise<void> {
  const list = await targets(sql, teacherId, spec, now);
  const rules = spec.kind === 'payment' ? await loadRules(sql, teacherId) : null;
  for (const t of list) {
    const dedup = `msg/${scheduleId}/${run}/${t.key}`;
    const to = t.payerId ? { payerId: t.payerId } : { studentId: t.studentId! };
    if (!t.ok) {
      await sql.query(
        `INSERT INTO learning.outbox(student_id, payer_id, dedup, event, run_at, sent_at, skipped) VALUES ($1, $2, $3, $4, $5, $5, $6) ON CONFLICT (dedup) DO NOTHING`,
        ['studentId' in to ? to.studentId : null, 'payerId' in to ? to.payerId : null, dedup, { kind: 'note', scheduleId, payment: spec.kind === 'payment' }, now, t.reason],
      );
      continue;
    }
    if (spec.kind === 'payment') {
      const total = t.due!.reduce((n, c) => n + Number(c.due), 0);
      const { rows } = await sql.query<{ id: string }>(
        `INSERT INTO learning.payment_requests(teacher_id, payer_id, currency, charge_ids, amount_minor, created_at, expires_at, custom_text)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
        [teacherId, t.payerId, t.currency, t.due!.map((c) => c.id), total, now, new Date(now.getTime() + REQUEST_TTL_MS), spec.body],
      );
      await enqueue(sql, { payerId: t.payerId! }, dedup, { kind: 'pay', requestId: rows[0]!.id }, payerSendTime(now, t.payerTz!, rules!));
    } else if (t.kind === 'student') {
      // The text stays in the app: a new conversation started by the teacher.
      const { rows } = await sql.query<{ id: string }>(`INSERT INTO learning.threads(student_id, category, created_at) VALUES ($1, 'other', $2) RETURNING id`, [t.studentId, now]);
      await sql.query(`INSERT INTO learning.messages(thread_id, author, payload, sent_at) VALUES ($1, 'teacher', $2, $3)`, [rows[0]!.id, { text: t.text, fileIds: [] }, now]);
      await enqueue(sql, to, dedup, { kind: 'note', scheduleId, threadId: rows[0]!.id }, now);
    } else {
      await enqueue(sql, to, dedup, { kind: 'note', scheduleId, text: t.text! }, now);
    }
  }
}

// --- Scheduled messages ------------------------------------------------------------------------

interface ScheduleRow {
  id: string;
  teacher_id: string;
  kind: Kind;
  audience: Audience;
  student_ids: string[];
  group_id: string | null;
  body: string;
  template_id: string | null;
  timezone: string;
  local_time: string;
  repeat: Repeat;
  month_day: number | null;
  next_at: Date | null;
  status: 'active' | 'done' | 'cancelled';
  runs: number;
  last_run_at: Date | null;
  created_at: Date;
}
const COLS = `id, teacher_id, kind, audience, student_ids, group_id, body, template_id, timezone, local_time, repeat, month_day, next_at, status, runs, last_run_at, created_at`;

function toScheduled(r: ScheduleRow): ScheduledMessage {
  return {
    id: r.id,
    kind: r.kind,
    audience: r.audience,
    studentIds: r.student_ids,
    ...(r.group_id ? { groupId: r.group_id } : {}),
    body: r.body,
    ...(r.template_id ? { templateId: r.template_id } : {}),
    timezone: r.timezone,
    localTime: r.local_time,
    repeat: r.repeat,
    ...(r.month_day ? { monthDay: r.month_day } : {}),
    ...(r.next_at ? { nextAt: r.next_at.toISOString() } : {}),
    status: r.status,
    runs: r.runs,
    ...(r.last_run_at ? { lastRunAt: r.last_run_at.toISOString() } : {}),
    createdAt: r.created_at.toISOString(),
  };
}

const specOf = (r: ScheduleRow): MessageSpec => ({
  kind: r.kind,
  audience: r.audience,
  studentIds: r.student_ids,
  groupId: r.group_id,
  body: r.body,
  templateId: r.template_id,
  timezone: r.timezone,
  localTime: r.local_time,
  repeat: r.repeat,
  monthDay: r.month_day,
  firstAt: r.next_at,
});

export async function listScheduled(sql: Sql, teacherId: string): Promise<ScheduledMessage[]> {
  const { rows } = await sql.query<ScheduleRow>(
    `SELECT ${COLS} FROM learning.scheduled_messages WHERE teacher_id = $1
      ORDER BY status <> 'active', next_at NULLS LAST, created_at DESC LIMIT 200`,
    [teacherId],
  );
  return rows.map(toScheduled);
}

async function scheduleRow(sql: Sql, teacherId: string, id: unknown): Promise<ScheduleRow> {
  if (typeof id !== 'string' || !UUID.test(id)) throw fail(404, 'NOT_FOUND', 'Message not found');
  const { rows } = await sql.query<ScheduleRow>(`SELECT ${COLS} FROM learning.scheduled_messages WHERE id = $1 AND teacher_id = $2 FOR UPDATE`, [id, teacherId]);
  if (!rows[0]) throw fail(404, 'NOT_FOUND', 'Message not found');
  return rows[0];
}

export async function createScheduled(sql: Sql, teacherId: string, body: Record<string, unknown> | undefined, now: Date): Promise<ScheduledMessage> {
  const spec = await checkSpec(sql, teacherId, body, now);
  const { rows: count } = await sql.query<{ n: number }>(`SELECT count(*)::int AS n FROM learning.scheduled_messages WHERE teacher_id = $1 AND status = 'active'`, [teacherId]);
  if (spec.firstAt && (count[0]?.n ?? 0) >= 100) throw fail(409, 'LIMIT', 'Up to 100 planned messages');
  const { rows } = await sql.query<ScheduleRow>(
    `INSERT INTO learning.scheduled_messages(teacher_id, kind, audience, student_ids, group_id, body, template_id, timezone, local_time, repeat, month_day, next_at, status, runs, last_run_at, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $16) RETURNING ${COLS}`,
    [
      teacherId,
      spec.kind,
      spec.audience,
      spec.studentIds,
      spec.groupId,
      spec.body,
      spec.templateId,
      spec.timezone,
      spec.localTime,
      spec.repeat,
      spec.monthDay,
      spec.firstAt,
      spec.firstAt ? 'active' : 'done',
      spec.firstAt ? 0 : 1,
      spec.firstAt ? null : now,
      now,
    ],
  );
  const r = rows[0]!;
  if (!spec.firstAt) await deliver(sql, teacherId, r.id, 1, spec, now);
  return toScheduled(r);
}

export async function updateScheduled(sql: Sql, teacherId: string, id: unknown, body: Record<string, unknown> | undefined, now: Date): Promise<ScheduledMessage> {
  const r = await scheduleRow(sql, teacherId, id);
  if (r.status !== 'active') throw fail(409, 'NOT_ACTIVE', 'Only a planned message can be changed');
  const spec = await checkSpec(sql, teacherId, body, now);
  const run = r.runs + 1;
  const { rows } = await sql.query<ScheduleRow>(
    `UPDATE learning.scheduled_messages SET kind = $2, audience = $3, student_ids = $4, group_id = $5, body = $6, template_id = $7, timezone = $8, local_time = $9,
            repeat = $10, month_day = $11, next_at = $12, status = $13, runs = $14, last_run_at = $15, updated_at = $16
      WHERE id = $1 RETURNING ${COLS}`,
    [
      r.id,
      spec.kind,
      spec.audience,
      spec.studentIds,
      spec.groupId,
      spec.body,
      spec.templateId,
      spec.timezone,
      spec.localTime,
      spec.repeat,
      spec.monthDay,
      spec.firstAt,
      spec.firstAt ? 'active' : 'done',
      spec.firstAt ? r.runs : run,
      spec.firstAt ? r.last_run_at : now,
      now,
    ],
  );
  if (!spec.firstAt) await deliver(sql, teacherId, r.id, run, spec, now);
  return toScheduled(rows[0]!);
}

export async function cancelScheduled(sql: Sql, teacherId: string, id: unknown, now: Date): Promise<ScheduledMessage> {
  const r = await scheduleRow(sql, teacherId, id);
  if (r.status !== 'active') throw fail(409, 'NOT_ACTIVE', 'Only a planned message can be cancelled');
  const { rows } = await sql.query<ScheduleRow>(`UPDATE learning.scheduled_messages SET status = 'cancelled', next_at = NULL, updated_at = $2 WHERE id = $1 RETURNING ${COLS}`, [r.id, now]);
  return toScheduled(rows[0]!);
}

/** Scheduler: due planned messages go out; a repeating one moves to its next local day. */
export async function runScheduled(sql: Sql, now: Date, limit = 20): Promise<number> {
  const { rows } = await sql.query<ScheduleRow>(
    `SELECT ${COLS} FROM learning.scheduled_messages WHERE status = 'active' AND next_at <= $1 ORDER BY next_at LIMIT $2 FOR UPDATE SKIP LOCKED`,
    [now, limit],
  );
  for (const r of rows) {
    const run = r.runs + 1;
    await deliver(sql, r.teacher_id, r.id, run, specOf(r), now);
    let next: Date | null = null;
    if (r.repeat !== 'none') {
      // Skip runs missed while the scheduler was down: the next one is in the future.
      let day = localDate(r.next_at!, r.timezone);
      do {
        day = nextDay(day, r.repeat, r.month_day);
        next = zonedInstant(day, r.local_time, r.timezone);
      } while (next.getTime() <= now.getTime());
    }
    await sql.query(
      `UPDATE learning.scheduled_messages SET runs = $2, last_run_at = $3, next_at = $4, status = $5, updated_at = $3 WHERE id = $1`,
      [r.id, run, now, next, next ? 'active' : 'done'],
    );
  }
  return rows.length;
}

// --- Log ---------------------------------------------------------------------------------------

/** What students and parents were sent, or why not. Messages to the teacher are left out. */
const LOGGED = ['note', 'pay', 'claim_rejected', 'parent_confirmed', 'report', 'reminder', 'deck', 'lesson', 'work', 'due', 'review', 'answer', 'lesson_soon', 'work_overdue', 'nudge'];

export async function messageLog(sql: Sql, teacherId: string, limit: unknown): Promise<MessageLogItem[]> {
  const n = limit === undefined ? 100 : Number(limit);
  if (!Number.isInteger(n) || n < 1 || n > 200) throw fail(422, 'VALIDATION', 'limit is 1–200');
  const { rows } = await sql.query<{
    id: string;
    at: Date;
    kind: string;
    student_profile: { firstName: string; lastName?: string } | null;
    payer_name: string | null;
    payer_kind: 'parent' | 'student' | null;
    sent_at: Date | null;
    skipped: string | null;
    last_error: string | null;
    attempts: number;
    schedule_id: string | null;
    payment: boolean;
  }>(
    `SELECT o.id, COALESCE(o.sent_at, o.run_at) AS at, o.event->>'kind' AS kind, s.profile AS student_profile, p.name AS payer_name, p.kind AS payer_kind,
            o.sent_at, o.skipped, o.last_error, o.attempts,
            COALESCE(o.event->>'scheduleId', substring(o.dedup FROM '^msg/([0-9a-f-]{36})/')) AS schedule_id, COALESCE((o.event->>'payment')::boolean, false) AS payment
       FROM learning.outbox o
       LEFT JOIN learning.students s ON s.id = o.student_id
       LEFT JOIN learning.payers p ON p.id = o.payer_id
      WHERE (s.teacher_id = $1 OR p.teacher_id = $1) AND o.event->>'kind' = ANY($2::text[])
      ORDER BY COALESCE(o.sent_at, o.run_at) DESC, o.id LIMIT $3`,
    [teacherId, LOGGED, n],
  );
  return rows.map((r) => {
    const failed = (r.skipped?.startsWith('telegram:') ?? false) || (!r.sent_at && r.attempts >= MAX_ATTEMPTS);
    const status: MessageLogItem['status'] = failed ? 'failed' : !r.sent_at ? 'scheduled' : r.skipped?.startsWith('unknown') ? 'unknown' : r.skipped ? 'skipped' : 'sent';
    const error = r.skipped ?? (status === 'failed' || status === 'scheduled' ? r.last_error : null);
    return {
      id: r.id,
      at: r.at.toISOString(),
      kind: r.kind === 'note' && r.payment ? 'pay' : r.kind,
      recipientKind: r.student_profile ? 'student' : r.payer_kind === 'parent' ? 'parent' : 'payer',
      recipient: r.student_profile ? nameOf(r.student_profile) : (r.payer_name ?? ''),
      status,
      ...(error ? { error } : {}),
      ...(r.schedule_id ? { scheduleId: r.schedule_id } : {}),
    };
  });
}
