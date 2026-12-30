import type { AutomationStatus, MonthlyReport, MonthMetrics } from '@/client/types';
import { hasFeature } from './plans';
import { checkAutomation, readAutomation, type Automation } from '@/domain/automation';
import { bestStreak, qualifies } from '@/domain/streak';
import { localDate, localTime, zonedInstant } from '@/domain/time';
import type { Sql } from '../db';
import { fail } from '../errors';
import { enqueue } from '../outbox';
import { payerMap, reportRecipient, studentsForRecipients, type StudentForRecipients } from './recipients';
import { loadRules } from './reminder-text';
import { UUID } from './students';

/**
 * «Уведомления и автоматизация» (Lumy redesign §7) and the monthly report. Settings live in
 * teacher_automation; an empty row means the defaults, which keep what was already sent before
 * (new assignment and due reminders on, everything new off).
 */

export async function loadAutomation(sql: Sql, teacherId: string): Promise<Automation> {
  const { rows } = await sql.query<{ settings: unknown }>('SELECT settings FROM learning.teacher_automation WHERE teacher_id = $1', [teacherId]);
  return readAutomation(rows[0]?.settings);
}

/** The zone used for the teacher's own view: the most common zone among their students. */
async function teacherZone(sql: Sql, teacherId: string): Promise<string> {
  const { rows } = await sql.query<{ timezone: string }>(
    `SELECT timezone FROM learning.students WHERE teacher_id = $1 AND archived_at IS NULL GROUP BY timezone ORDER BY count(*) DESC, timezone LIMIT 1`,
    [teacherId],
  );
  return rows[0]?.timezone ?? 'Europe/Kyiv';
}

const monthOf = (day: string) => day.slice(0, 7);
const firstOf = (month: string) => `${month}-01`;
function nextMonth(month: string): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
}
function prevMonth(month: string): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}

export async function automationStatus(sql: Sql, teacherId: string, now: Date): Promise<AutomationStatus> {
  const a = await loadAutomation(sql, teacherId);
  const linked = await sql.query<{ n: number }>('SELECT count(*)::int AS n FROM learning.students WHERE teacher_id = $1 AND telegram_id IS NOT NULL AND active AND archived_at IS NULL', [teacherId]);
  const noLinked = !linked.rows[0]?.n;
  const at = async (q: string, params: unknown[]) => (await sql.query<{ at: Date | null }>(q, params)).rows[0]?.at ?? null;
  const lessonAt = await at(
    `SELECT min(e.starts_at) - make_interval(mins => $3) AS at FROM learning.events e
      WHERE e.teacher_id = $1 AND e.status = 'scheduled' AND e.starts_at - make_interval(mins => $3) > $2`,
    [teacherId, now, a.lessonReminder.minutesBefore],
  );
  const openAssignments = `FROM learning.assignments x JOIN learning.students s ON s.id = x.student_id WHERE s.teacher_id = $1 AND x.revoked_at IS NULL AND x.state IN ('todo', 'returned')`;
  const opensAt = await at(`SELECT min(x.opens_at) AS at ${openAssignments} AND x.opens_at > $2`, [teacherId, now]);
  const dueAt = await at(`SELECT min(x.due_at) - interval '24 hours' AS at ${openAssignments} AND x.due_at - interval '24 hours' > $2`, [teacherId, now]);
  const overdueAt = await at(`SELECT min(x.due_at) AS at ${openAssignments} AND x.due_at > $2`, [teacherId, now]);
  const rules = await loadRules(sql, teacherId);
  const zone = await teacherZone(sql, teacherId);
  const reportAt = zonedInstant(firstOf(nextMonth(monthOf(localDate(now, zone)))), a.monthlyReport.time, zone);
  const item = (key: AutomationStatus['items'][number]['key'], enabled: boolean, nextAt: Date | null, empty?: string) => ({
    key,
    enabled,
    ...(enabled && nextAt && !noLinked ? { nextAt: nextAt.toISOString() } : {}),
    ...(!enabled ? { pause: 'off' } : noLinked ? { pause: 'no_linked' } : !nextAt && empty ? { pause: empty } : {}),
  });
  return {
    settings: a as AutomationStatus['settings'],
    items: [
      item('lessonReminder', a.lessonReminder.enabled, lessonAt, 'no_lessons'),
      item('homeworkNew', a.homeworkNew.enabled, opensAt),
      item('homeworkDue', a.homeworkDue.enabled, dueAt, 'no_assignments'),
      item('homeworkOverdue', a.homeworkOverdue.enabled, overdueAt, 'no_assignments'),
      item('noPractice', a.noPractice.enabled, null),
      item('payments', rules.enabled, null),
      item('monthlyReport', a.monthlyReport.enabled, reportAt),
    ],
  };
}

export async function saveAutomation(sql: Sql, teacherId: string, body: unknown, now: Date): Promise<AutomationStatus> {
  let next: Automation;
  try {
    next = checkAutomation(body, await loadAutomation(sql, teacherId));
  } catch (e) {
    throw fail(422, 'VALIDATION', (e as Error).message);
  }
  await sql.query(
    `INSERT INTO learning.teacher_automation(teacher_id, settings, updated_at) VALUES ($1, $2, $3)
     ON CONFLICT (teacher_id) DO UPDATE SET settings = EXCLUDED.settings, updated_at = EXCLUDED.updated_at`,
    [teacherId, next, now],
  );
  return automationStatus(sql, teacherId, now);
}

/** Teachers with a setting on; the default counts for teachers without a row. */
async function teachersWith(sql: Sql, key: keyof Automation): Promise<Map<string, Automation>> {
  const { rows } = await sql.query<{ id: string; settings: unknown }>(
    `SELECT t.id, a.settings FROM learning.teachers t LEFT JOIN learning.teacher_automation a ON a.teacher_id = t.id
      WHERE COALESCE((a.settings->$1->>'enabled')::boolean, false) OR (a.settings->$1->>'enabled') IS NULL`,
    [key],
  );
  const out = new Map<string, Automation>();
  for (const r of rows) {
    const a = readAutomation(r.settings);
    if (a[key].enabled) out.set(r.id, a);
  }
  return out;
}

/** Scheduler: lesson reminders, overdue assignments and «no practice» nudges for teachers who turned them on. */
export async function planAutomation(sql: Sql, now: Date): Promise<number> {
  let n = 0;
  for (const [teacherId, a] of await teachersWith(sql, 'lessonReminder')) {
    const { rows } = await sql.query<{ event_id: string; student_id: string; starts_at: Date }>(
      `SELECT e.id AS event_id, x.student_id, e.starts_at FROM learning.events e
         JOIN learning.event_attendees x ON x.event_id = e.id JOIN learning.students s ON s.id = x.student_id
        WHERE e.teacher_id = $1 AND e.status = 'scheduled' AND e.starts_at > $2 AND e.starts_at <= $2 + make_interval(mins => $3)
          AND s.telegram_id IS NOT NULL AND s.active AND s.archived_at IS NULL`,
      [teacherId, now, a.lessonReminder.minutesBefore],
    );
    for (const r of rows) {
      await enqueue(sql, { studentId: r.student_id }, `lesson_soon/${r.event_id}/${r.student_id}/${r.starts_at.getTime()}`, { kind: 'lesson_soon', eventId: r.event_id, startsAt: r.starts_at.toISOString() }, now);
      n++;
    }
  }
  for (const teacherId of (await teachersWith(sql, 'homeworkOverdue')).keys()) {
    const { rows } = await sql.query<{ id: string; student_id: string }>(
      `SELECT x.id, x.student_id FROM learning.assignments x JOIN learning.students s ON s.id = x.student_id
        WHERE s.teacher_id = $1 AND x.revoked_at IS NULL AND x.state IN ('todo', 'returned') AND x.due_at <= $2 AND x.due_at > $2 - interval '3 days'
          AND s.telegram_id IS NOT NULL AND s.active AND s.archived_at IS NULL`,
      [teacherId, now],
    );
    for (const r of rows) {
      await enqueue(sql, { studentId: r.student_id }, `work_overdue/${r.id}`, { kind: 'work_overdue', assignmentId: r.id }, now);
      n++;
    }
  }
  for (const [teacherId, a] of await teachersWith(sql, 'noPractice')) {
    const { rows } = await sql.query<{ id: string; last: Date; timezone: string }>(
      `SELECT s.id, s.timezone, (SELECT max(answered_at) FROM learning.answers w WHERE w.student_id = s.id) AS last
         FROM learning.students s WHERE s.teacher_id = $1 AND s.telegram_id IS NOT NULL AND s.active AND s.archived_at IS NULL`,
      [teacherId],
    );
    for (const r of rows) {
      // A student who never practised gets no nudge: there is no pause to point at.
      if (!r.last || now.getTime() - r.last.getTime() < a.noPractice.days * 86_400_000) continue;
      await enqueue(sql, { studentId: r.id }, `nudge/${r.id}/${localDate(r.last, r.timezone)}`, { kind: 'nudge', days: a.noPractice.days }, now);
      n++;
    }
  }
  return n;
}

// --- Monthly report ----------------------------------------------------------------------------

/** One month's figures. A figure without data is left out, never shown as zero. */
export async function monthMetrics(sql: Sql, s: Pick<StudentForRecipients, 'id' | 'timezone' | 'telegram_id'>, month: string, now: Date): Promise<MonthMetrics> {
  const tz = s.timezone;
  const from = zonedInstant(firstOf(month), '00:00', tz);
  const to = zonedInstant(firstOf(nextMonth(month)), '00:00', tz);
  const m: MonthMetrics = { month };
  const lessons = await sql.query<{ held: number; attended: number }>(
    `SELECT count(*) FILTER (WHERE e.status IN ('done', 'missed'))::int AS held, count(*) FILTER (WHERE x.attendance = 'present' OR (e.status = 'done' AND x.attendance IS NULL))::int AS attended
       FROM learning.events e JOIN learning.event_attendees x ON x.event_id = e.id
      WHERE x.student_id = $1 AND e.starts_at >= $2 AND e.starts_at < $3`,
    [s.id, from, to],
  );
  const l = lessons.rows[0];
  if (l && l.held > 0) Object.assign(m, { lessonsHeld: l.held, lessonsAttended: Math.min(l.attended, l.held) });
  const hw = await sql.query<{ assigned: number; done: number }>(
    `SELECT count(*)::int AS assigned, count(*) FILTER (WHERE state IN ('submitted', 'checked'))::int AS done FROM learning.assignments
      WHERE student_id = $1 AND revoked_at IS NULL AND COALESCE(opens_at, assigned_at) >= $2 AND COALESCE(opens_at, assigned_at) < $3`,
    [s.id, from, to],
  );
  const h = hw.rows[0];
  if (h && h.assigned > 0) Object.assign(m, { homeworkAssigned: h.assigned, homeworkDone: h.done });
  const words = await sql.query<{ n: number }>('SELECT count(*)::int AS n FROM learning.words WHERE student_id = $1 AND created_at >= $2 AND created_at < $3', [s.id, from, to]);
  // Practice figures exist only for a student who uses the app; then a zero is a real zero.
  const uses = s.telegram_id !== null;
  if (uses || (words.rows[0]?.n ?? 0) > 0) m.wordsNew = words.rows[0]?.n ?? 0;
  if (!uses) return m;
  const learned = await sql.query<{ n: number }>(
    `SELECT count(DISTINCT word_id)::int AS n FROM learning.answers WHERE student_id = $1 AND answered_at >= $2 AND answered_at < $3 AND stage_before < 6 AND stage_after >= 6`,
    [s.id, from, to],
  );
  m.wordsLearned = learned.rows[0]?.n ?? 0;
  if (to > now) {
    const review = await sql.query<{ n: number }>('SELECT count(*)::int AS n FROM learning.words WHERE student_id = $1 AND due_at <= $2', [s.id, now]);
    m.wordsToReview = review.rows[0]?.n ?? 0;
  }
  const day = (col: string) => `to_char(${col} AT TIME ZONE $4, 'YYYY-MM-DD')`;
  const cards = await sql.query<{ day: string; n: number }>(
    `SELECT ${day('answered_at')} AS day, count(*) FILTER (WHERE mode = 'cards')::int AS n FROM learning.answers
      WHERE student_id = $1 AND answered_at >= $2 AND answered_at < $3 GROUP BY 1`,
    [s.id, from, to, tz],
  );
  const daily = await sql.query<{ day: string }>(
    `SELECT DISTINCT ${day('finished_at')} AS day FROM learning.practice WHERE student_id = $1 AND finished_at >= $2 AND finished_at < $3 AND scope = 'daily' AND completed > 0`,
    [s.id, from, to, tz],
  );
  const submitted = await sql.query<{ day: string }>(
    `SELECT DISTINCT ${day('sb.submitted_at')} AS day FROM learning.submissions sb JOIN learning.assignments x ON x.id = sb.assignment_id
      WHERE x.student_id = $1 AND sb.submitted_at >= $2 AND sb.submitted_at < $3`,
    [s.id, from, to, tz],
  );
  const cardsBy = new Map(cards.rows.map((r) => [r.day, r.n]));
  const dailyDays = new Set(daily.rows.map((r) => r.day));
  const submittedDays = new Set(submitted.rows.map((r) => r.day));
  const qualified = new Set<string>();
  for (const d of new Set([...cardsBy.keys(), ...dailyDays, ...submittedDays])) {
    if (qualifies({ dailyFinished: dailyDays.has(d), cardAnswers: cardsBy.get(d) ?? 0, submitted: submittedDays.has(d) })) qualified.add(d);
  }
  m.practiceDays = qualified.size;
  m.bestStreak = bestStreak(qualified);
  return m;
}

const reportKey = (studentId: string, month: string) => `report/${studentId}/${month}`;

/** Scheduler: on the 1st (catching up until the 3rd), last month's report for each student of teachers who turned it on. */
export async function planMonthlyReports(sql: Sql, now: Date): Promise<number> {
  let n = 0;
  for (const [teacherId, a] of await teachersWith(sql, 'monthlyReport')) {
    // Automatic reports to parents are part of the paid plans (business model §4).
    if (!(await hasFeature(sql, teacherId, 'parentReports'))) continue;
    const list = (await studentsForRecipients(sql, teacherId)).filter((s) => !s.archived_at);
    if (!list.length) continue;
    const payers = await payerMap(sql, teacherId);
    for (const s of list) {
      const today = localDate(now, s.timezone);
      const dom = Number(today.slice(8, 10));
      if (dom > 3 || (dom === 1 && localTime(now, s.timezone) < a.monthlyReport.time)) continue;
      const month = prevMonth(monthOf(today));
      const { rows: done } = await sql.query('SELECT 1 FROM learning.monthly_reports WHERE student_id = $1 AND month = $2 AND planned_at IS NOT NULL', [s.id, month]);
      if (done.length) continue;
      const to = reportRecipient(s, payers, now);
      const current = await monthMetrics(sql, s, month, now);
      const previous = await monthMetrics(sql, s, prevMonth(month), now);
      await sql.query(
        `INSERT INTO learning.monthly_reports(teacher_id, student_id, month, metrics, planned_at, skipped, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $5)
         ON CONFLICT (student_id, month) DO UPDATE SET metrics = EXCLUDED.metrics, planned_at = EXCLUDED.planned_at, skipped = EXCLUDED.skipped, updated_at = EXCLUDED.updated_at`,
        [teacherId, s.id, month, { current, previous }, now, to.ok ? null : (to.reason ?? 'no_recipient')],
      );
      if (to.ok) {
        await enqueue(sql, to.to === 'parent' ? { payerId: to.payerId! } : { studentId: s.id }, reportKey(s.id, month), { kind: 'report', studentId: s.id, month }, now);
        n++;
      }
    }
  }
  return n;
}

export async function reportForSending(sql: Sql, studentId: string, month: string, now: Date) {
  const { rows } = await sql.query<{ teacher_id: string; comment: string; metrics: { current: MonthMetrics; previous: MonthMetrics } | null }>(
    'SELECT teacher_id, comment, metrics FROM learning.monthly_reports WHERE student_id = $1 AND month = $2',
    [studentId, month],
  );
  const r = rows[0];
  if (!r?.metrics) return null;
  const [s] = await studentsForRecipients(sql, r.teacher_id, [studentId]);
  if (!s) return null;
  const payers = await payerMap(sql, r.teacher_id);
  const to = reportRecipient(s, payers, now);
  const parent = to.payerId ? payers.get(to.payerId) : undefined;
  return { student: s, name: s.profile.firstName, to, parent, comment: r.comment, ...r.metrics };
}

// --- Cabinet -----------------------------------------------------------------------------------

async function student(sql: Sql, teacherId: string, id: unknown): Promise<StudentForRecipients> {
  if (typeof id !== 'string' || !UUID.test(id)) throw fail(404, 'NOT_FOUND', 'Student not found');
  const [s] = await studentsForRecipients(sql, teacherId, [id]);
  if (!s) throw fail(404, 'NOT_FOUND', 'Student not found');
  return s;
}

export async function getReport(sql: Sql, teacherId: string, id: unknown, now: Date): Promise<MonthlyReport> {
  const s = await student(sql, teacherId, id);
  const a = await loadAutomation(sql, teacherId);
  const month = monthOf(localDate(now, s.timezone));
  const { rows } = await sql.query<{ comment: string }>('SELECT comment FROM learning.monthly_reports WHERE student_id = $1 AND month = $2', [s.id, month]);
  const { rows: last } = await sql.query<{
    month: string;
    skipped: string | null;
    planned_at: Date;
    metrics: { current: MonthMetrics; previous: MonthMetrics } | null;
    sent_at: Date | null;
    out_skipped: string | null;
    attempts: number | null;
  }>(
    `SELECT r.month, r.skipped, r.planned_at, r.metrics, o.sent_at, o.skipped AS out_skipped, o.attempts
       FROM learning.monthly_reports r LEFT JOIN learning.outbox o ON o.dedup = 'report/' || r.student_id || '/' || r.month
      WHERE r.student_id = $1 AND r.planned_at IS NOT NULL ORDER BY r.month DESC LIMIT 1`,
    [s.id],
  );
  const l = last[0];
  let lastOut: MonthlyReport['last'];
  if (l) {
    const reason = l.skipped ?? l.out_skipped ?? undefined;
    const status = l.skipped ? 'skipped' : l.out_skipped?.startsWith('telegram:') ? 'failed' : l.out_skipped ? 'skipped' : l.sent_at ? 'sent' : (l.attempts ?? 0) >= 5 ? 'failed' : 'planned';
    lastOut = {
      month: l.month,
      status,
      ...(reason ? { reason } : {}),
      at: (l.sent_at ?? l.planned_at).toISOString(),
      ...(l.metrics ? { current: l.metrics.current, previous: l.metrics.previous } : {}),
    };
  }
  return {
    month,
    sendOn: firstOf(nextMonth(month)),
    comment: rows[0]?.comment ?? '',
    enabled: a.monthlyReport.enabled,
    recipient: reportRecipient(s, await payerMap(sql, teacherId), zonedInstant(firstOf(nextMonth(month)), a.monthlyReport.time, s.timezone)),
    ...(lastOut ? { last: lastOut } : {}),
  };
}

/** The teacher's comment for the coming report. Optional: a report goes without it. */
export async function saveReportComment(sql: Sql, teacherId: string, id: unknown, body: { comment?: unknown } | undefined, now: Date): Promise<MonthlyReport> {
  const s = await student(sql, teacherId, id);
  if (typeof body?.comment !== 'string') throw fail(422, 'VALIDATION', 'comment must be text');
  const comment = body.comment.trim();
  if (comment.length > 1000) throw fail(422, 'VALIDATION', 'Comment is up to 1000 characters');
  const month = monthOf(localDate(now, s.timezone));
  await sql.query(
    `INSERT INTO learning.monthly_reports(teacher_id, student_id, month, comment, updated_at) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (student_id, month) DO UPDATE SET comment = EXCLUDED.comment, updated_at = EXCLUDED.updated_at`,
    [teacherId, s.id, month, comment, now],
  );
  return getReport(sql, teacherId, s.id, now);
}

