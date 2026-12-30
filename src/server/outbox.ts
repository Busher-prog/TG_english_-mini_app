import type pg from 'pg';
import type { Settings } from '@/client/types';
import { addDays, localDate, quietHoursEnd, zonedInstant } from '@/domain/time';
import { DEFAULT_SETTINGS } from '@/domain/profile';
import { tx, type Sql } from './db';
import { TelegramError, type Bot } from './telegram/api';
import { botLocale, texts } from './telegram/texts';
import { chatOf, claimForSending, formatMoney, payerRow, payerSendTime } from './services/billing';
import { overdueForSending, requestForSending } from './services/reminders';
import { loadAutomation, reportForSending } from './services/automation';
import type { MonthMetrics } from '@/client/types';

/**
 * Notification queue (TECH_SPEC «Планировщик»). Events are written in the same transaction as the
 * change that causes them and sent after commit. A worker leases due rows with FOR UPDATE SKIP
 * LOCKED, re-checks the recipient right before sending and retries failures with backoff up to
 * 5 attempts. A crash between sending and recording sent_at can repeat one notification.
 */

export type OutboxEvent =
  /** To the teacher: a student asked or added to a question. */
  | { kind: 'question'; threadId: string; messageId: string }
  /** To the student: the teacher answered. No text of the answer goes to Telegram. */
  | { kind: 'answer'; threadId: string }
  /** To the student: daily practice reminder for a local date. */
  | { kind: 'reminder'; date: string }
  /** To the student: the teacher sent a set of cards (one message per sending). */
  | { kind: 'deck'; assignmentId: string }
  /** To the student: a lesson was published for them (first publication only). */
  | { kind: 'lesson'; lessonId: string }
  /** To the student: a new assignment (sent when it opens). assignmentId is the student's row. */
  | { kind: 'work'; assignmentId: string }
  /** To the student: the assignment is due in 24 hours and is not done. */
  | { kind: 'due'; assignmentId: string }
  /** To the student: the teacher accepted or returned the latest attempt. No comment text goes to Telegram. */
  | { kind: 'review'; assignmentId: string; decision: 'checked' | 'returned' }
  /** To the teacher: a student submitted an attempt. */
  | { kind: 'submission'; assignmentId: string; submissionId: string }
  /** To a payer: what is due, with «Я оплатил». Amount and recipient are checked again when sending. */
  | { kind: 'pay'; requestId: string }
  /** To the teacher: a payer pressed «Я оплатил» (stale: still undecided after 48 hours). */
  | { kind: 'claim'; claimId: string; stale?: boolean }
  /** To the teacher: the last automatic reminder went out and the charges are still unpaid. */
  | { kind: 'overdue'; requestId: string }
  /** To the teacher: a test of the payer's message, to their own chat. */
  | { kind: 'test'; text: string }
  /** To the payer: the teacher did not find the transfer (with the teacher's reason). */
  | { kind: 'claim_rejected'; claimId: string }
  /** To the teacher: a parent opened their link and waits for confirmation. */
  | { kind: 'parent_linked'; payerId: string }
  /** To the teacher: a student opened the invite and connected Telegram. */
  | { kind: 'student_linked'; studentId: string }
  /** To the parent: the teacher confirmed their Telegram. */
  | { kind: 'parent_confirmed'; payerId: string }
  /**
   * A message from «Создать напоминание». To a student: only a notice, the text is in the app chat
   * (threadId). To a parent: the text itself. skipped rows carry neither.
   */
  | { kind: 'note'; scheduleId: string; threadId?: string; text?: string; payment?: boolean }
  /** To the student: a lesson starts soon (with the meeting link). */
  | { kind: 'lesson_soon'; eventId: string; startsAt: string }
  /** To the student: the due time passed and nothing was handed in (once). */
  | { kind: 'work_overdue'; assignmentId: string }
  /** To the student: no practice for some days (once per pause). */
  | { kind: 'nudge'; days: number }
  /** To the report recipient: last month's figures. */
  | { kind: 'report'; studentId: string; month: string };

export const MAX_ATTEMPTS = 5;
const LEASE_MS = 2 * 60_000;
const BACKOFF_MIN = [1, 5, 15, 60];
/** A reminder that could not go out for this long is dropped instead of arriving at an odd hour. */
const REMINDER_STALE_MS = 6 * 3_600_000;

export async function enqueue(
  sql: Sql,
  to: { studentId: string } | { teacherId: string } | { payerId: string },
  dedup: string,
  event: OutboxEvent,
  runAt: Date,
): Promise<void> {
  await sql.query(
    `INSERT INTO learning.outbox(student_id, teacher_id, payer_id, dedup, event, run_at) VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (dedup) DO NOTHING`,
    ['studentId' in to ? to.studentId : null, 'teacherId' in to ? to.teacherId : null, 'payerId' in to ? to.payerId : null, dedup, event, runAt],
  );
}

export interface DeliveryResult {
  sent: number;
  skipped: number;
  failed: number;
  postponed: number;
}

interface Row {
  id: string;
  student_id: string | null;
  teacher_id: string | null;
  payer_id: string | null;
  event: OutboxEvent;
  attempts: number;
  run_at: Date;
}

type Plan = { send: Record<string, unknown> } | { skip: string } | { later: Date };

export async function deliverDue(pool: pg.Pool, bot: Bot | null, now: Date, appUrl: string, limit = 25): Promise<DeliveryResult> {
  const result: DeliveryResult = { sent: 0, skipped: 0, failed: 0, postponed: 0 };
  if (!bot) return result;
  const rows = await tx(async (sql) => {
    const { rows } = await sql.query<Row>(
      `SELECT id, student_id, teacher_id, payer_id, event, attempts, run_at FROM learning.outbox
        WHERE sent_at IS NULL AND run_at <= $1 AND attempts < $2 AND (leased_until IS NULL OR leased_until < $1)
        ORDER BY run_at, id LIMIT $3 FOR UPDATE SKIP LOCKED`,
      [now, MAX_ATTEMPTS, limit],
    );
    if (rows.length) {
      await sql.query('UPDATE learning.outbox SET leased_until = $1 WHERE id = ANY($2)', [new Date(now.getTime() + LEASE_MS), rows.map((r) => r.id)]);
    }
    return rows;
  }, pool);

  for (const row of rows) {
    let plan: Plan;
    let calling = false;
    try {
      plan = await compose(pool, row, now, appUrl);
      calling = 'send' in plan;
      if ('send' in plan) await bot.call('sendMessage', plan.send);
    } catch (e) {
      if (e instanceof TelegramError && e.permanent) {
        plan = { skip: `telegram: ${e.description}`.slice(0, 200) };
      } else if (row.event.kind === 'pay' && calling && !(e instanceof TelegramError)) {
        // No answer from Telegram: the message may have arrived. Money reminders are not repeated blindly.
        plan = { skip: `unknown: ${(e instanceof Error ? e.message : String(e)).slice(0, 180)}` };
      } else {
        const attempts = row.attempts + 1;
        const wait = (e instanceof TelegramError && e.retryAfter ? e.retryAfter / 60 : 0) || BACKOFF_MIN[Math.min(attempts - 1, BACKOFF_MIN.length - 1)]!;
        await pool.query('UPDATE learning.outbox SET attempts = $2, run_at = $3, leased_until = NULL, last_error = $4 WHERE id = $1', [
          row.id,
          attempts,
          new Date(now.getTime() + wait * 60_000),
          (e instanceof Error ? e.message : String(e)).slice(0, 300),
        ]);
        result.failed++;
        continue;
      }
    }
    if ('send' in plan) {
      await pool.query('UPDATE learning.outbox SET sent_at = $2, leased_until = NULL, attempts = attempts + 1 WHERE id = $1', [row.id, now]);
      result.sent++;
    } else if ('skip' in plan) {
      await pool.query('UPDATE learning.outbox SET sent_at = $2, leased_until = NULL, skipped = $3 WHERE id = $1', [row.id, now, plan.skip]);
      result.skipped++;
    } else {
      await pool.query('UPDATE learning.outbox SET run_at = $2, leased_until = NULL WHERE id = $1', [row.id, plan.later]);
      result.postponed++;
    }
  }
  return result;
}

interface StudentInfo {
  telegram_id: string | null;
  active: boolean;
  archived_at: Date | null;
  timezone: string;
  daily_limit: number;
  settings: Partial<Settings>;
  profile: { firstName?: string; lastName?: string; ui?: string };
}

function webAppButton(text: string, appUrl: string, path: string) {
  // Telegram opens Mini Apps only from https addresses.
  return appUrl.startsWith('https://') ? [[{ text, web_app: { url: `${appUrl}${path}` } }]] : [];
}

async function compose(pool: pg.Pool, row: Row, now: Date, appUrl: string): Promise<Plan> {
  const e = row.event;
  if (e.kind === 'question') return composeQuestion(pool, row.teacher_id, e, appUrl);
  if (e.kind === 'submission') return composeSubmission(pool, row.teacher_id, e, appUrl);
  if (e.kind === 'pay') return composePay(pool, e, now, row.id);
  if (e.kind === 'overdue') return composeOverdue(pool, row.teacher_id, e, appUrl);
  if (e.kind === 'test') return composeTest(pool, row.teacher_id, e);
  if (e.kind === 'claim') return composeClaim(pool, row.teacher_id, e, appUrl);
  if (e.kind === 'claim_rejected') return composeClaimRejected(pool, e, now);
  if (e.kind === 'parent_linked') return composeParentLinked(pool, row.teacher_id, e, appUrl);
  if (e.kind === 'student_linked') return composeStudentLinked(pool, row.teacher_id, e, appUrl);
  if (e.kind === 'parent_confirmed') return composeToParent(pool, row.payer_id, now, (t) => t.parentConfirmed);
  if (e.kind === 'note' && row.payer_id) return e.text ? composeToParent(pool, row.payer_id, now, () => e.text!) : { skip: 'empty' };
  if (e.kind === 'report') return composeReport(pool, row, e, now, appUrl);

  const { rows } = await pool.query<StudentInfo>(
    'SELECT telegram_id, active, archived_at, timezone, daily_limit, settings, profile FROM learning.students WHERE id = $1',
    [row.student_id],
  );
  const s = rows[0];
  if (!s) return { skip: 'student deleted' };
  if (!s.telegram_id) return { skip: 'not linked' };
  if (!s.active || s.archived_at) return { skip: 'paused' };
  const settings = { ...DEFAULT_SETTINGS, ...s.settings };
  const t = texts(botLocale(settings.ui ?? s.profile.ui));

  if (e.kind === 'reminder') {
    if (!settings.reminder) return { skip: 'reminders off' };
    if (now.getTime() - row.run_at.getTime() > REMINDER_STALE_MS) return { skip: 'stale' };
    const left = await practiceLeft(pool, row.student_id!, s.daily_limit, now);
    if (left === 0) return { skip: 'nothing to practise' };
    const end = quietHoursEnd(now, s.timezone, settings.quietStart, settings.quietEnd);
    if (end > now) return { later: end };
    return { send: { chat_id: s.telegram_id, text: t.reminder(left), reply_markup: { inline_keyboard: webAppButton(t.open, appUrl, '/learn/home') } } };
  }

  if (e.kind === 'deck') {
    const { rows: sent } = await pool.query<{ mode: string; n: number; opened: boolean }>(
      `SELECT a.mode, jsonb_array_length(a.items)::int AS n, a.opened FROM learning.deck_assignments a
         JOIN learning.deck_recipients r ON r.assignment_id = a.id AND r.student_id = $2
        WHERE a.id = $1 AND a.revoked_at IS NULL`,
      [e.assignmentId, row.student_id],
    );
    const d = sent[0];
    if (!d) return { skip: 'revoked' };
    if (!d.opened) return { later: new Date(now.getTime() + 5 * 60_000) };
    const end = quietHoursEnd(now, s.timezone, settings.quietStart, settings.quietEnd);
    if (end > now) return { later: end };
    const text = d.mode === 'test' ? t.testAssigned(d.n) : t.deckAssigned(d.n);
    return { send: { chat_id: s.telegram_id, text, reply_markup: { inline_keyboard: webAppButton(t.open, appUrl, `/learn/decks/${e.assignmentId}`) } } };
  }

  if (e.kind === 'lesson') {
    const found = await pool.query(
      'SELECT 1 FROM learning.recipients r JOIN learning.lessons l ON l.id = r.lesson_id WHERE r.lesson_id = $1 AND r.student_id = $2 AND l.published IS NOT NULL AND l.archived_at IS NULL',
      [e.lessonId, row.student_id],
    );
    if (!found.rowCount) return { skip: 'lesson gone' };
    const end = quietHoursEnd(now, s.timezone, settings.quietStart, settings.quietEnd);
    if (end > now) return { later: end };
    return { send: { chat_id: s.telegram_id, text: t.lessonPublished, reply_markup: { inline_keyboard: webAppButton(t.open, appUrl, `/learn/lessons/${e.lessonId}`) } } };
  }

  if (e.kind === 'work' || e.kind === 'due') {
    // Teachers can turn these off in «Уведомления и автоматизация» (on by default, as before).
    const a = await loadAutomation(pool, await teacherOf(pool, row.student_id!));
    if (!(e.kind === 'work' ? a.homeworkNew : a.homeworkDue).enabled) return { skip: 'turned off' };
  }

  if (e.kind === 'note') {
    if (!e.threadId) return { skip: 'empty' };
    const thread = await pool.query('SELECT 1 FROM learning.threads WHERE id = $1 AND student_id = $2', [e.threadId, row.student_id]);
    if (!thread.rowCount) return { skip: 'thread deleted' };
    const end = quietHoursEnd(now, s.timezone, settings.quietStart, settings.quietEnd);
    if (end > now) return { later: end };
    return { send: { chat_id: s.telegram_id, text: t.teacherNote, reply_markup: { inline_keyboard: webAppButton(t.open, appUrl, `/learn/questions/${e.threadId}`) } } };
  }

  if (e.kind === 'lesson_soon') {
    const { rows: ev } = await pool.query<{ starts_at: Date; status: string; meeting_url: string | null }>(
      'SELECT e.starts_at, e.status, e.meeting_url FROM learning.events e JOIN learning.event_attendees x ON x.event_id = e.id AND x.student_id = $2 WHERE e.id = $1',
      [e.eventId, row.student_id],
    );
    const l = ev[0];
    if (!l || l.status !== 'scheduled' || l.starts_at.toISOString() !== e.startsAt || l.starts_at <= now) return { skip: 'lesson changed' };
    if (!(await loadAutomation(pool, await teacherOf(pool, row.student_id!))).lessonReminder.enabled) return { skip: 'turned off' };
    // A lesson reminder that would wait for the end of quiet hours is late: it is dropped.
    if (quietHoursEnd(now, s.timezone, settings.quietStart, settings.quietEnd) > now) return { skip: 'quiet hours' };
    const d = localDate(l.starts_at, s.timezone);
    const when = `${d.slice(8, 10)}.${d.slice(5, 7)} ${localTimeOf(l.starts_at, s.timezone)}`;
    const keyboard = [...(l.meeting_url?.startsWith('https://') ? [[{ text: t.lessonJoin, url: l.meeting_url }]] : []), ...webAppButton(t.open, appUrl, '/learn/home')];
    return { send: { chat_id: s.telegram_id, text: t.lessonSoon(when), reply_markup: { inline_keyboard: keyboard } } };
  }

  if (e.kind === 'work_overdue') {
    const { rows: found } = await pool.query<{ state: string; revoked_at: Date | null }>('SELECT state, revoked_at FROM learning.assignments WHERE id = $1 AND student_id = $2', [e.assignmentId, row.student_id]);
    const a = found[0];
    if (!a || a.revoked_at || !['todo', 'returned'].includes(a.state)) return { skip: 'done' };
    const end = quietHoursEnd(now, s.timezone, settings.quietStart, settings.quietEnd);
    if (end > now) return { later: end };
    return { send: { chat_id: s.telegram_id, text: t.workOverdue, reply_markup: { inline_keyboard: webAppButton(t.open, appUrl, `/learn/homework/${e.assignmentId}`) } } };
  }

  if (e.kind === 'nudge') {
    if (!settings.reminder) return { skip: 'reminders off' };
    const end = quietHoursEnd(now, s.timezone, settings.quietStart, settings.quietEnd);
    if (end > now) return { later: end };
    return { send: { chat_id: s.telegram_id, text: t.noPractice(e.days), reply_markup: { inline_keyboard: webAppButton(t.open, appUrl, '/learn/home') } } };
  }

  if (e.kind === 'work' || e.kind === 'due' || e.kind === 'review') {
    const { rows: found } = await pool.query<{ state: string; opens_at: Date | null; due_at: Date | null; revoked_at: Date | null }>(
      'SELECT state, opens_at, due_at, revoked_at FROM learning.assignments WHERE id = $1 AND student_id = $2',
      [e.assignmentId, row.student_id],
    );
    const a = found[0];
    if (!a || a.revoked_at) return { skip: 'assignment gone' };
    if (a.opens_at && a.opens_at > now) return { later: a.opens_at };
    if (e.kind === 'due' && (!['todo', 'returned'].includes(a.state) || !a.due_at || a.due_at <= now)) return { skip: 'done or past due' };
    const end = quietHoursEnd(now, s.timezone, settings.quietStart, settings.quietEnd);
    if (end > now) return { later: end };
    const text = e.kind === 'work' ? t.workAssigned : e.kind === 'due' ? t.workDue : e.decision === 'checked' ? t.workChecked : t.workReturned;
    return { send: { chat_id: s.telegram_id, text, reply_markup: { inline_keyboard: webAppButton(t.open, appUrl, `/learn/homework/${e.assignmentId}`) } } };
  }

  const thread = await pool.query('SELECT 1 FROM learning.threads WHERE id = $1 AND student_id = $2', [e.threadId, row.student_id]);
  if (!thread.rowCount) return { skip: 'thread deleted' };
  const end = quietHoursEnd(now, s.timezone, settings.quietStart, settings.quietEnd);
  if (end > now) return { later: end };
  return {
    send: { chat_id: s.telegram_id, text: t.teacherReplied, reply_markup: { inline_keyboard: webAppButton(t.open, appUrl, `/learn/questions/${e.threadId}`) } },
  };
}

async function composeQuestion(pool: pg.Pool, teacherId: string | null, e: Extract<OutboxEvent, { kind: 'question' }>, appUrl: string): Promise<Plan> {
  const { rows } = await pool.query<{ telegram_id: string | null; bot_locale: string; category: string; profile: StudentInfo['profile']; payload: { text?: string; fileIds: string[] } }>(
    `SELECT t.telegram_id, t.bot_locale, th.category, s.profile, m.payload
       FROM learning.teachers t
       JOIN learning.students s ON s.teacher_id = t.id
       JOIN learning.threads th ON th.student_id = s.id AND th.id = $2
       JOIN learning.messages m ON m.thread_id = th.id AND m.id = $3
      WHERE t.id = $1`,
    [teacherId, e.threadId, e.messageId],
  );
  const r = rows[0];
  if (!r) return { skip: 'thread deleted' };
  if (!r.telegram_id) return { skip: 'teacher not linked' };
  const t = texts(botLocale(r.bot_locale));
  const name = [r.profile.firstName, r.profile.lastName ? `${r.profile.lastName.slice(0, 1)}.` : ''].filter(Boolean).join(' ');
  const body = (r.payload.text ?? '').slice(0, 1500) + (r.payload.fileIds.length ? `\n📎 ${r.payload.fileIds.length}` : '');
  const keyboard: unknown[][] = [[{ text: t.replyButton, callback_data: `r:${e.threadId}` }]];
  if (appUrl.startsWith('https://')) keyboard.push([{ text: t.cabinetButton, url: `${appUrl}/teacher/messages?thread=${e.threadId}` }]);
  return { send: { chat_id: r.telegram_id, text: `${t.question(name, t.categories[r.category] ?? r.category)}\n\n${body}`, reply_markup: { inline_keyboard: keyboard } } };
}

async function composeSubmission(pool: pg.Pool, teacherId: string | null, e: Extract<OutboxEvent, { kind: 'submission' }>, appUrl: string): Promise<Plan> {
  const { rows } = await pool.query<{ telegram_id: string | null; bot_locale: string; state: string; title: string; profile: StudentInfo['profile'] }>(
    `SELECT t.telegram_id, t.bot_locale, a.state, a.content->>'title' AS title, s.profile
       FROM learning.teachers t
       JOIN learning.students s ON s.teacher_id = t.id
       JOIN learning.assignments a ON a.student_id = s.id AND a.id = $2
       JOIN learning.submissions sb ON sb.assignment_id = a.id AND sb.id = $3
      WHERE t.id = $1`,
    [teacherId, e.assignmentId, e.submissionId],
  );
  const r = rows[0];
  if (!r) return { skip: 'assignment gone' };
  if (!r.telegram_id) return { skip: 'teacher not linked' };
  if (r.state !== 'submitted') return { skip: 'already reviewed' };
  const t = texts(botLocale(r.bot_locale));
  const name = [r.profile.firstName, r.profile.lastName ? `${r.profile.lastName.slice(0, 1)}.` : ''].filter(Boolean).join(' ');
  const keyboard = appUrl.startsWith('https://') ? [[{ text: t.reviewButton, url: `${appUrl}/teacher/assignments?review=${e.assignmentId}` }]] : [];
  return { send: { chat_id: r.telegram_id, text: t.submitted(name, r.title), reply_markup: { inline_keyboard: keyboard } } };
}

/**
 * A financial message to a payer (TEACHER_SPEC §8): only to a linked private chat, never to a child
 * whose payer is a parent, at most one a day, out of quiet hours, and only if money is still due.
 */
async function composePay(pool: pg.Pool, e: Extract<OutboxEvent, { kind: 'pay' }>, now: Date, outboxId: string): Promise<Plan> {
  const r = await requestForSending(pool, e.requestId, outboxId, now);
  if ('skip' in r) return r;
  const at = payerSendTime(now, r.timezone, r.window);
  if (at > now) return { later: at };
  const t = texts(botLocale(r.locale));
  return { send: { chat_id: r.chatId, text: r.text, reply_markup: { inline_keyboard: r.button ? [[{ text: t.paidButton, callback_data: `pc:${e.requestId}` }]] : [] } } };
}

async function teacherOf(pool: pg.Pool, studentId: string): Promise<string> {
  const { rows } = await pool.query<{ teacher_id: string }>('SELECT teacher_id FROM learning.students WHERE id = $1', [studentId]);
  return rows[0]?.teacher_id ?? '';
}

const localTimeOf = (at: Date, tz: string) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(at);

async function composeParentLinked(pool: pg.Pool, teacherId: string | null, e: Extract<OutboxEvent, { kind: 'parent_linked' }>, appUrl: string): Promise<Plan> {
  if (!teacherId) return { skip: 'no teacher' };
  let p;
  try {
    p = await payerRow(pool, teacherId, e.payerId);
  } catch {
    return { skip: 'payer gone' };
  }
  if (!p.telegram_id || p.confirmed_at) return { skip: 'already decided' };
  const to = await teacherChat(pool, teacherId);
  if (!to) return { skip: 'teacher not linked' };
  const keyboard = appUrl.startsWith('https://') ? [[{ text: to.t.cabinetButton, url: p.student_ids[0] ? `${appUrl}/teacher/students/${p.student_ids[0]}` : `${appUrl}/teacher/payments` }]] : [];
  return { send: { chat_id: to.chat, text: to.t.parentLinked(p.name), reply_markup: { inline_keyboard: keyboard } } };
}

async function composeStudentLinked(pool: pg.Pool, teacherId: string | null, e: Extract<OutboxEvent, { kind: 'student_linked' }>, appUrl: string): Promise<Plan> {
  const { rows } = await pool.query<{ first: string | null; last: string | null; telegram_id: string | null }>(
    "SELECT profile->>'firstName' AS first, profile->>'lastName' AS last, telegram_id FROM learning.students WHERE id = $1 AND teacher_id = $2",
    [e.studentId, teacherId],
  );
  const s = rows[0];
  if (!s) return { skip: 'student deleted' };
  if (!s.telegram_id) return { skip: 'not linked' };
  const to = await teacherChat(pool, teacherId);
  if (!to) return { skip: 'teacher not linked' };
  const name = [s.first, s.last].filter(Boolean).join(' ');
  const keyboard = appUrl.startsWith('https://') ? [[{ text: to.t.cabinetButton, url: `${appUrl}/teacher/students/${e.studentId}` }]] : [];
  return { send: { chat_id: to.chat, text: to.t.studentLinked(name), reply_markup: { inline_keyboard: keyboard } } };
}

/** To a parent's own chat: confirmed by the teacher, not paused, out of the teacher's quiet window. */
async function composeToParent(pool: pg.Pool, payerId: string | null, now: Date, text: (t: ReturnType<typeof texts>) => string): Promise<Plan> {
  const { rows } = await pool.query<{ teacher_id: string }>('SELECT teacher_id FROM learning.payers WHERE id = $1', [payerId]);
  if (!rows[0]) return { skip: 'payer gone' };
  const p = await payerRow(pool, rows[0].teacher_id, payerId);
  if (p.kind !== 'parent') return { skip: 'not a parent' };
  const chat = chatOf(p, now);
  if (!chat) return { skip: p.telegram_id ? 'not confirmed' : 'not linked' };
  if (p.paused_at) return { skip: 'paused' };
  const at = payerSendTime(now, p.timezone);
  if (at > now) return { later: at };
  return { send: { chat_id: chat, text: text(texts(botLocale(p.locale))) } };
}

function reportText(t: ReturnType<typeof texts>, name: string, cur: MonthMetrics, prev: MonthMetrics, comment: string): string {
  const vs = (k: keyof MonthMetrics) => {
    const a = cur[k];
    const b = prev[k];
    return typeof a === 'number' && typeof b === 'number' ? t.reportVs(a - b) : '';
  };
  const lines: string[] = [];
  if (cur.lessonsHeld !== undefined && cur.lessonsAttended !== undefined) lines.push(t.reportLessons(cur.lessonsAttended, cur.lessonsHeld));
  if (cur.homeworkAssigned !== undefined && cur.homeworkDone !== undefined) lines.push(t.reportHomework(cur.homeworkDone, cur.homeworkAssigned));
  if (cur.wordsNew !== undefined) lines.push(t.reportWordsNew(cur.wordsNew) + vs('wordsNew'));
  if (cur.wordsLearned !== undefined) lines.push(t.reportWordsLearned(cur.wordsLearned) + vs('wordsLearned'));
  if (cur.wordsToReview !== undefined) lines.push(t.reportWordsReview(cur.wordsToReview));
  if (cur.practiceDays !== undefined) lines.push(t.reportPractice(cur.practiceDays) + vs('practiceDays'));
  if (cur.bestStreak !== undefined && cur.bestStreak > 0) lines.push(t.reportStreak(cur.bestStreak));
  const month = `${cur.month.slice(5, 7)}.${cur.month.slice(0, 4)}`;
  return [t.reportTitle(name, month), '', ...(lines.length ? lines : [t.reportNoData]), ...(comment ? ['', t.reportComment, comment.slice(0, 1000)] : [])].join('\n');
}

/** The monthly report: the age rule is checked again on the day of sending. No private notes go in it. */
async function composeReport(pool: pg.Pool, row: Row, e: Extract<OutboxEvent, { kind: 'report' }>, now: Date, appUrl: string): Promise<Plan> {
  const r = await reportForSending(pool, e.studentId, e.month, now);
  if (!r) return { skip: 'report gone' };
  if (!r.to.ok) return { skip: r.to.reason ?? 'no recipient' };
  if (r.to.to === 'parent') {
    if (!r.parent || r.parent.id !== row.payer_id) return { skip: 'recipient changed' };
    const at = payerSendTime(now, r.parent.timezone);
    if (at > now) return { later: at };
    return { send: { chat_id: r.parent.telegram_id, text: reportText(texts(botLocale(r.parent.locale)), r.name, r.current, r.previous, r.comment) } };
  }
  if (row.student_id !== e.studentId || !r.student.telegram_id) return { skip: 'recipient changed' };
  const { rows } = await pool.query<{ settings: Partial<Settings> }>('SELECT settings FROM learning.students WHERE id = $1', [e.studentId]);
  const settings = { ...DEFAULT_SETTINGS, ...rows[0]?.settings };
  const end = quietHoursEnd(now, r.student.timezone, settings.quietStart, settings.quietEnd);
  if (end > now) return { later: end };
  const t = texts(botLocale(settings.ui ?? r.student.profile.ui));
  return { send: { chat_id: r.student.telegram_id, text: reportText(t, r.name, r.current, r.previous, r.comment), reply_markup: { inline_keyboard: webAppButton(t.open, appUrl, '/learn/progress') } } };
}

async function teacherChat(pool: pg.Pool, teacherId: string | null) {
  const { rows } = await pool.query<{ telegram_id: string | null; bot_locale: string }>('SELECT telegram_id, bot_locale FROM learning.teachers WHERE id = $1', [teacherId]);
  return rows[0]?.telegram_id ? { chat: rows[0].telegram_id, t: texts(botLocale(rows[0].bot_locale)) } : null;
}

async function composeOverdue(pool: pg.Pool, teacherId: string | null, e: Extract<OutboxEvent, { kind: 'overdue' }>, appUrl: string): Promise<Plan> {
  const o = await overdueForSending(pool, e.requestId);
  if (!o || o.teacherId !== teacherId) return { skip: 'paid' };
  const to = await teacherChat(pool, teacherId);
  if (!to) return { skip: 'teacher not linked' };
  const keyboard = appUrl.startsWith('https://') ? [[{ text: to.t.claimButton, url: `${appUrl}/teacher/payments` }]] : [];
  return { send: { chat_id: to.chat, text: to.t.overdueToTeacher(o.payer, o.amount, o.students), reply_markup: { inline_keyboard: keyboard } } };
}

async function composeTest(pool: pg.Pool, teacherId: string | null, e: Extract<OutboxEvent, { kind: 'test' }>): Promise<Plan> {
  const to = await teacherChat(pool, teacherId);
  if (!to) return { skip: 'teacher not linked' };
  return { send: { chat_id: to.chat, text: `${to.t.testPrefix}\n\n${e.text}`, reply_markup: { inline_keyboard: [[{ text: to.t.paidButton, callback_data: 'pc:test' }]] } } };
}

async function composeClaim(pool: pg.Pool, teacherId: string | null, e: Extract<OutboxEvent, { kind: 'claim' }>, appUrl: string): Promise<Plan> {
  const c = await claimForSending(pool, e.claimId);
  if (!c || c.teacher_id !== teacherId) return { skip: 'claim gone' };
  if (c.status !== 'pending') return { skip: 'already resolved' };
  const { rows } = await pool.query<{ telegram_id: string | null; bot_locale: string }>('SELECT telegram_id, bot_locale FROM learning.teachers WHERE id = $1', [teacherId]);
  const teacher = rows[0];
  if (!teacher?.telegram_id) return { skip: 'teacher not linked' };
  const t = texts(botLocale(teacher.bot_locale));
  const names = c.students.map((s) => s.profile.firstName).join(', ');
  const keyboard = appUrl.startsWith('https://') ? [[{ text: t.claimButton, url: `${appUrl}/teacher/payments` }]] : [];
  const line = (e.stale ? t.claimStale : t.claimToTeacher)(c.payer_name, formatMoney(Number(c.amount_minor), c.currency), names);
  return { send: { chat_id: teacher.telegram_id, text: line, reply_markup: { inline_keyboard: keyboard } } };
}

async function composeClaimRejected(pool: pg.Pool, e: Extract<OutboxEvent, { kind: 'claim_rejected' }>, now: Date): Promise<Plan> {
  const c = await claimForSending(pool, e.claimId);
  if (!c || c.status !== 'rejected') return { skip: 'claim changed' };
  if (!c.payer_chat) return { skip: 'not linked' };
  const at = payerSendTime(now, c.payer_tz);
  if (at > now) return { later: at };
  return { send: { chat_id: c.payer_chat, text: texts(botLocale(c.payer_locale)).claimRejected(c.reason ?? '') } };
}

/** Cards a student could practise now: due reviews plus new words within the daily limit. */
export async function practiceLeft(sql: Sql, studentId: string, dailyLimit: number, now: Date): Promise<number> {
  const { rows } = await sql.query<{ due: number; fresh: number }>(
    `SELECT count(*) FILTER (WHERE stage > 0 AND due_at <= $2)::int AS due,
            count(*) FILTER (WHERE stage = 0)::int AS fresh
       FROM learning.words WHERE student_id = $1`,
    [studentId, now],
  );
  const r = rows[0] ?? { due: 0, fresh: 0 };
  return r.due + Math.min(r.fresh, dailyLimit);
}

/**
 * Queues today's and tomorrow's practice reminder for every connected, active student at their
 * local reminder time. Safe to run often: the dedup key is reminder/<student>/<local date>, and an
 * unsent reminder follows a changed reminder time.
 */
export async function planReminders(sql: Sql, now: Date): Promise<number> {
  const { rows } = await sql.query<{ id: string; timezone: string; settings: Partial<Settings> }>(
    `SELECT id, timezone, settings FROM learning.students
      WHERE telegram_id IS NOT NULL AND active AND archived_at IS NULL`,
  );
  let planned = 0;
  for (const s of rows) {
    const settings = { ...DEFAULT_SETTINGS, ...s.settings };
    if (!settings.reminder) continue;
    const today = localDate(now, s.timezone);
    for (const date of [today, addDays(today, 1)]) {
      const runAt = zonedInstant(date, settings.localTime, s.timezone);
      if (runAt.getTime() < now.getTime() - 10 * 60_000) continue;
      const r = await sql.query(
        `INSERT INTO learning.outbox(student_id, dedup, event, run_at) VALUES ($1, $2, $3, $4)
         ON CONFLICT (dedup) DO UPDATE SET run_at = EXCLUDED.run_at
          WHERE learning.outbox.sent_at IS NULL AND learning.outbox.attempts = 0 AND learning.outbox.run_at <> EXCLUDED.run_at`,
        [s.id, `reminder/${s.id}/${date}`, { kind: 'reminder', date } satisfies OutboxEvent, runAt],
      );
      planned += r.rowCount ?? 0;
    }
  }
  return planned;
}
