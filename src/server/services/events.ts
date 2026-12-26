import type { Attendance, AttendanceInput, Brief, BriefWord, CalendarEvent as Event, EventInput, EventStatus, EventUpdate, Repeat } from '@/client/types';
import { addDays, isValidTimeZone, localDate, localTime, zonedInstant } from '@/domain/time';
import type { Sql } from '../db';
import { fail } from '../errors';
import { billAttendance, type AttendeeBilling } from './billing';
import { cardReport } from './cards';
import { nameOf, recipients } from './decks';
import { getNotes, getStudent, UUID } from './students';
import { teacherThreads } from './threads';
import { teacherAssignments } from './works';

/**
 * The lesson calendar (TEACHER_SPEC §8). Each occurrence is its own row: moving a lesson keeps its
 * id, and attendance is kept per participant. A weekly series creates its lessons ahead of time
 * (26 weeks, then topped up by the scheduler). Nothing here touches money: billing on confirmed
 * lessons arrives in stage T6, and only a teacher's confirmation will count, never elapsed time.
 */

const HORIZON_DAYS = 26 * 7;
const MAX_OCCURRENCES = 200;
const RANGE_MAX_DAYS = 92;
const TITLE_MAX = 120;
const NOTE_MAX = 2000;
const STATUSES: readonly EventStatus[] = ['scheduled', 'done', 'cancelled', 'missed'];
const ATTENDANCE: readonly Attendance[] = ['present', 'absent', 'excused'];

interface EventRow {
  id: string;
  title: string;
  starts_at: Date;
  duration_min: number;
  status: EventStatus;
  moved_from: Date | null;
  series_id: string | null;
  group_id: string | null;
  group_name: string | null;
  lesson_id: string | null;
  lesson_title: string | null;
  note: string;
  meeting_url: string | null;
  weekdays: number[] | null;
  interval_weeks: number | null;
  until: string | null;
  timezone: string | null;
  attendees: { student_id: string; profile: { firstName: string; lastName?: string }; attendance: Attendance | null; billing: AttendeeBilling | null }[];
}

const EVENT = `
  SELECT e.id, e.title, e.starts_at, e.duration_min, e.status, e.moved_from, e.series_id, e.group_id, g.name AS group_name,
         e.lesson_id, COALESCE(l.published->>'title', l.draft->'content'->>'title') AS lesson_title, e.note, e.meeting_url,
         s.weekdays, s.interval_weeks, to_char(s.until, 'YYYY-MM-DD') AS until, s.timezone,
         COALESCE((SELECT json_agg(json_build_object('student_id', a.student_id, 'profile', st.profile, 'attendance', a.attendance, 'billing', a.billing)
                                   ORDER BY st.profile->>'firstName', a.student_id)
                     FROM learning.event_attendees a JOIN learning.students st ON st.id = a.student_id WHERE a.event_id = e.id), '[]') AS attendees
    FROM learning.events e
    LEFT JOIN learning.event_series s ON s.id = e.series_id
    LEFT JOIN learning.groups g ON g.id = e.group_id
    LEFT JOIN learning.lessons l ON l.id = e.lesson_id`;

function toEvent(r: EventRow, now: Date): Event {
  const ends = new Date(r.starts_at.getTime() + r.duration_min * 60_000);
  const title = r.title || r.group_name || r.attendees.map((a) => nameOf(a.profile)).join(', ');
  return {
    id: r.id,
    title,
    startsAt: r.starts_at.toISOString(),
    endsAt: ends.toISOString(),
    durationMin: r.duration_min,
    status: r.status,
    ...(r.moved_from ? { movedFrom: r.moved_from.toISOString() } : {}),
    ...(r.series_id ? { seriesId: r.series_id } : {}),
    ...(r.series_id && r.weekdays && r.timezone
      ? { repeat: { weekdays: r.weekdays, intervalWeeks: r.interval_weeks ?? 1, timezone: r.timezone, ...(r.until ? { until: r.until } : {}) } }
      : {}),
    ...(r.group_id ? { groupId: r.group_id } : {}),
    ...(r.group_name ? { groupName: r.group_name } : {}),
    ...(r.lesson_id ? { lessonId: r.lesson_id } : {}),
    ...(r.lesson_title ? { lessonTitle: r.lesson_title } : {}),
    note: r.note,
    ...(r.meeting_url ? { meetingUrl: r.meeting_url } : {}),
    attendees: r.attendees.map((a) => ({ studentId: a.student_id, name: nameOf(a.profile), ...(a.attendance ? { attendance: a.attendance } : {}), ...(a.billing ? { billing: a.billing } : {}) })),
    needsConfirmation: r.status === 'scheduled' && ends <= now,
  };
}

function instant(v: unknown, what: string): Date {
  const d = typeof v === 'string' ? new Date(v) : null;
  if (!d || Number.isNaN(d.getTime())) throw fail(422, 'VALIDATION', `${what} must be a date and time`);
  return d;
}

/** An online lesson link: https only, so a child never opens an unexpected scheme. Empty clears it. */
export function meetingUrl(v: unknown): string | null {
  if (v === undefined || v === null || v === '') return null;
  if (typeof v !== 'string') throw fail(422, 'VALIDATION', 'Meeting link must be text');
  const t = v.trim();
  if (!t) return null;
  let u: URL;
  try {
    u = new URL(t);
  } catch {
    throw fail(422, 'VALIDATION', 'Meeting link must be a https:// address');
  }
  if (u.protocol !== 'https:' || t.length > 500 || u.username || u.password) throw fail(422, 'VALIDATION', 'Meeting link must be a https:// address');
  return u.toString();
}

function duration(v: unknown): number {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 15 || n > 480) throw fail(422, 'VALIDATION', 'A lesson lasts 15–480 minutes');
  return n;
}

function text(v: unknown, max: number, what: string): string {
  if (v === undefined || v === null) return '';
  if (typeof v !== 'string') throw fail(422, 'VALIDATION', `${what} must be text`);
  const t = v.trim();
  if (t.length > max) throw fail(422, 'VALIDATION', `${what} is too long`);
  return t;
}

async function checkLesson(sql: Sql, teacherId: string, id: unknown): Promise<string | null> {
  if (id === undefined || id === null) return null;
  if (typeof id !== 'string' || !UUID.test(id)) throw fail(404, 'NOT_FOUND', 'Lesson not found');
  const found = await sql.query('SELECT 1 FROM learning.lessons WHERE id = $1 AND teacher_id = $2 AND archived_at IS NULL', [id, teacherId]);
  if (!found.rowCount) throw fail(404, 'NOT_FOUND', 'Lesson not found');
  return id;
}

async function eventRow(sql: Sql, teacherId: string, id: unknown, lock = false): Promise<EventRow> {
  if (typeof id !== 'string' || !UUID.test(id)) throw fail(404, 'NOT_FOUND', 'Lesson not found');
  if (lock) await sql.query('SELECT 1 FROM learning.events WHERE id = $1 AND teacher_id = $2 FOR UPDATE', [id, teacherId]);
  const { rows } = await sql.query<EventRow>(`${EVENT} WHERE e.id = $1 AND e.teacher_id = $2`, [id, teacherId]);
  if (!rows[0]) throw fail(404, 'NOT_FOUND', 'Lesson not found');
  return rows[0];
}

export async function getEvent(sql: Sql, teacherId: string, id: unknown, now: Date): Promise<Event> {
  return toEvent(await eventRow(sql, teacherId, id), now);
}

export async function listEvents(sql: Sql, teacherId: string, q: { from?: string; to?: string; studentId?: string; groupId?: string }, now: Date): Promise<Event[]> {
  const from = instant(q.from, 'from');
  const to = instant(q.to, 'to');
  if (to <= from || to.getTime() - from.getTime() > RANGE_MAX_DAYS * 86_400_000) throw fail(422, 'VALIDATION', `The range is up to ${RANGE_MAX_DAYS} days`);
  if (q.studentId !== undefined && !UUID.test(q.studentId)) throw fail(404, 'NOT_FOUND', 'Student not found');
  if (q.groupId !== undefined && !UUID.test(q.groupId)) throw fail(404, 'NOT_FOUND', 'Group not found');
  const { rows } = await sql.query<EventRow>(
    `${EVENT}
      WHERE e.teacher_id = $1 AND e.starts_at < $3 AND e.starts_at + make_interval(mins => e.duration_min) > $2
        AND ($4::uuid IS NULL OR EXISTS (SELECT 1 FROM learning.event_attendees x WHERE x.event_id = e.id AND x.student_id = $4))
        AND ($5::uuid IS NULL OR e.group_id = $5)
      ORDER BY e.starts_at, e.id LIMIT 1000`,
    [teacherId, from, to, q.studentId ?? null, q.groupId ?? null],
  );
  return rows.map((r) => toEvent(r, now));
}

// --- Series ------------------------------------------------------------------------------------

interface SeriesRow {
  id: string;
  teacher_id: string;
  title: string;
  weekdays: number[];
  interval_weeks: number;
  local_time: string;
  duration_min: number;
  timezone: string;
  starts_on: string;
  until: string | null;
  generated_until: string;
  group_id: string | null;
  student_ids: string[];
  note: string;
}

/** ISO weekday of a YYYY-MM-DD date: 1 = Monday … 7 = Sunday. */
const weekday = (date: string) => ((new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7) + 1;
const weekIndex = (start: string, date: string) => Math.floor((Date.parse(`${date}T12:00:00Z`) - Date.parse(`${addDays(start, 1 - weekday(start))}T12:00:00Z`)) / (7 * 86_400_000));

/** Planned days of a series in (after, to], in the series' own time zone. */
export function occurrences(s: Pick<SeriesRow, 'weekdays' | 'interval_weeks' | 'starts_on' | 'until'>, after: string, to: string, limit = MAX_OCCURRENCES): string[] {
  const out: string[] = [];
  const end = s.until && s.until < to ? s.until : to;
  for (let d = addDays(after < s.starts_on ? addDays(s.starts_on, -1) : after, 1); d <= end && out.length < limit; d = addDays(d, 1)) {
    if (s.weekdays.includes(weekday(d)) && weekIndex(s.starts_on, d) % s.interval_weeks === 0) out.push(d);
  }
  return out;
}

async function insertEvent(
  sql: Sql,
  teacherId: string,
  e: { seriesId: string | null; title: string; startsAt: Date; duration: number; groupId: string | null; lessonId: string | null; note: string; studentIds: string[] },
): Promise<string | null> {
  const { rows } = await sql.query<{ id: string }>(
    `INSERT INTO learning.events(teacher_id, series_id, title, starts_at, duration_min, group_id, lesson_id, note)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT DO NOTHING RETURNING id`,
    [teacherId, e.seriesId, e.title, e.startsAt, e.duration, e.groupId, e.lessonId, e.note],
  );
  const id = rows[0]?.id;
  if (!id) return null;
  await sql.query('INSERT INTO learning.event_attendees(event_id, student_id) SELECT $1, unnest($2::uuid[])', [id, e.studentIds]);
  return id;
}

/** Creates the series' lessons up to `to`; returns the new ids. */
async function generate(sql: Sql, s: SeriesRow, to: string, limit = MAX_OCCURRENCES): Promise<string[]> {
  // Members who were archived since the series was planned are left out of new lessons.
  const { rows: active } = await sql.query<{ id: string }>('SELECT id FROM learning.students WHERE id = ANY($1::uuid[]) AND archived_at IS NULL', [s.student_ids]);
  const ids: string[] = [];
  const days = occurrences(s, addDays(s.generated_until, 0), to, limit);
  for (const day of days) {
    const id = await insertEvent(sql, s.teacher_id, {
      seriesId: s.id,
      title: s.title,
      startsAt: zonedInstant(day, s.local_time, s.timezone),
      duration: s.duration_min,
      groupId: s.group_id,
      lessonId: null,
      note: s.note,
      studentIds: active.map((x) => x.id),
    });
    if (id) ids.push(id);
  }
  const last = days.length >= limit ? days.at(-1)! : s.until && s.until < to ? s.until : to;
  await sql.query('UPDATE learning.event_series SET generated_until = $2 WHERE id = $1', [s.id, last]);
  return ids;
}

/** Scheduler: keeps open-ended series planned 26 weeks ahead. */
export async function extendSeries(sql: Sql, now: Date): Promise<number> {
  const { rows } = await sql.query<SeriesRow>(
    `SELECT id, teacher_id, title, weekdays, interval_weeks, local_time, duration_min, timezone, to_char(starts_on, 'YYYY-MM-DD') AS starts_on,
            to_char(until, 'YYYY-MM-DD') AS until, to_char(generated_until, 'YYYY-MM-DD') AS generated_until, group_id, student_ids, note
       FROM learning.event_series WHERE (until IS NULL OR until > generated_until) AND generated_until < $1::date + ${HORIZON_DAYS - 7}
      ORDER BY generated_until LIMIT 50`,
    [localDate(now, 'UTC')],
  );
  let n = 0;
  for (const s of rows) n += (await generate(sql, s, addDays(localDate(now, s.timezone), HORIZON_DAYS))).length;
  return n;
}

function checkRepeat(r: Repeat, first: Date): Required<Pick<Repeat, 'weekdays' | 'intervalWeeks' | 'timezone'>> & { until: string | null; count: number | null } {
  if (!r || typeof r !== 'object') throw fail(422, 'VALIDATION', 'Invalid repeat');
  const weekdays = Array.isArray(r.weekdays) ? [...new Set(r.weekdays)].sort() : [];
  if (!weekdays.length || weekdays.some((d) => !Number.isInteger(d) || d < 1 || d > 7)) throw fail(422, 'VALIDATION', 'Choose the days of the week');
  const intervalWeeks = r.intervalWeeks ?? 1;
  if (!Number.isInteger(intervalWeeks) || intervalWeeks < 1 || intervalWeeks > 4) throw fail(422, 'VALIDATION', 'Repeat every 1–4 weeks');
  if (typeof r.timezone !== 'string' || !isValidTimeZone(r.timezone)) throw fail(422, 'VALIDATION', 'Unknown time zone');
  const until = r.until ?? null;
  if (until !== null && (typeof until !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(until) || until < localDate(first, r.timezone))) throw fail(422, 'VALIDATION', 'The end date is before the first lesson');
  const count = r.count ?? null;
  if (count !== null && (!Number.isInteger(count) || count < 1 || count > MAX_OCCURRENCES)) throw fail(422, 'VALIDATION', `Up to ${MAX_OCCURRENCES} lessons`);
  return { weekdays, intervalWeeks, timezone: r.timezone, until, count };
}

// --- Writes ------------------------------------------------------------------------------------

export async function createEvent(sql: Sql, teacherId: string, body: Partial<EventInput> | undefined, now: Date): Promise<Event[]> {
  if (!body || typeof body !== 'object') throw fail(400, 'BAD_JSON', 'Body is required');
  const startsAt = instant(body.startsAt, 'startsAt');
  const dur = duration(body.durationMin);
  const title = text(body.title, TITLE_MAX, 'Title');
  const note = text(body.note, NOTE_MAX, 'Note');
  const meeting = meetingUrl(body.meetingUrl);
  const lessonId = await checkLesson(sql, teacherId, body.lessonId);
  if (body.groupId !== undefined && (typeof body.groupId !== 'string' || !UUID.test(body.groupId))) throw fail(404, 'NOT_FOUND', 'Group not found');
  const r = await recipients(sql, teacherId, { studentIds: body.studentIds ?? [], groupIds: body.groupId ? [body.groupId] : [] }, now);
  if (!r.students.length) throw fail(422, 'NO_RECIPIENTS', 'Choose at least one student or a group with students');
  const studentIds = r.students.map((s) => s.id);
  const groupId = body.groupId ?? null;

  if (!body.repeat) {
    const id = (await insertEvent(sql, teacherId, { seriesId: null, title, startsAt, duration: dur, groupId, lessonId, note, studentIds }))!;
    if (meeting) await sql.query('UPDATE learning.events SET meeting_url = $2 WHERE id = $1', [id, meeting]);
    return [await getEvent(sql, teacherId, id, now)];
  }
  const rule = checkRepeat(body.repeat, startsAt);
  const firstDay = localDate(startsAt, rule.timezone);
  // The first lesson is the one picked in the form, even if its weekday is not in the rule.
  const weekdays = rule.weekdays.includes(weekday(firstDay)) ? rule.weekdays : [...rule.weekdays, weekday(firstDay)].sort();
  const { rows } = await sql.query<SeriesRow>(
    `INSERT INTO learning.event_series(teacher_id, title, weekdays, interval_weeks, local_time, duration_min, timezone, starts_on, until, generated_until, group_id, student_ids, note)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
     RETURNING id, teacher_id, title, weekdays, interval_weeks, local_time, duration_min, timezone, to_char(starts_on, 'YYYY-MM-DD') AS starts_on,
               to_char(until, 'YYYY-MM-DD') AS until, to_char(generated_until, 'YYYY-MM-DD') AS generated_until, group_id, student_ids, note`,
    [teacherId, title, weekdays, rule.intervalWeeks, localTime(startsAt, rule.timezone), dur, rule.timezone, firstDay, rule.until, addDays(firstDay, -1), groupId, studentIds, note],
  );
  const s = rows[0]!;
  const ids = await generate(sql, s, addDays(firstDay, rule.count ? 7 * rule.intervalWeeks * rule.count : HORIZON_DAYS), rule.count ?? MAX_OCCURRENCES);
  if (rule.count) {
    // A fixed number of lessons: the series ends on the last one.
    // Local dates are worked out here, not in SQL: the database may not know every zone alias (Europe/Kiev).
    const { rows: last } = await sql.query<{ at: Date | null }>('SELECT max(starts_at) AS at FROM learning.events WHERE series_id = $1', [s.id]);
    const end = last[0]?.at ? localDate(last[0].at, rule.timezone) : firstDay;
    await sql.query('UPDATE learning.event_series SET until = $2, generated_until = $2 WHERE id = $1', [s.id, end]);
  }
  if (lessonId && ids[0]) await sql.query('UPDATE learning.events SET lesson_id = $2 WHERE id = $1', [ids[0], lessonId]);
  if (meeting && ids.length) await sql.query('UPDATE learning.events SET meeting_url = $2 WHERE id = ANY($1::uuid[])', [ids, meeting]);
  const { rows: created } = await sql.query<EventRow>(`${EVENT} WHERE e.id = ANY($1::uuid[]) ORDER BY e.starts_at`, [ids]);
  return created.map((x) => toEvent(x, now));
}

export async function updateEvent(sql: Sql, teacherId: string, id: unknown, body: Partial<EventUpdate> | undefined, now: Date): Promise<Event> {
  const e = await eventRow(sql, teacherId, id, true);
  if (!body || typeof body !== 'object') throw fail(400, 'BAD_JSON', 'Body is required');
  const startsAt = instant(body.startsAt, 'startsAt');
  const dur = duration(body.durationMin);
  const title = body.title === undefined ? e.title : text(body.title, TITLE_MAX, 'Title');
  const note = body.note === undefined ? e.note : text(body.note, NOTE_MAX, 'Note');
  const meeting = body.meetingUrl === undefined ? e.meeting_url : meetingUrl(body.meetingUrl);
  const lessonId = body.lessonId === undefined ? e.lesson_id : await checkLesson(sql, teacherId, body.lessonId);
  const scope = body.scope ?? 'one';
  if (scope !== 'one' && scope !== 'following') throw fail(422, 'VALIDATION', 'scope is one or following');
  const changed = startsAt.getTime() !== e.starts_at.getTime();
  // Changing the time of the whole series on the same day is not «Перенесено».
  const sameDay = Boolean(e.timezone) && localDate(startsAt, e.timezone!) === localDate(e.starts_at, e.timezone!);
  const moved = changed && !(scope === 'following' && e.series_id && sameDay);
  if (changed && e.status !== 'scheduled') throw fail(409, 'NOT_PLANNED', 'Only a planned lesson can be moved. Set it back to planned first.');
  await sql.query(
    `UPDATE learning.events SET starts_at = $2, duration_min = $3, title = $4, note = $5, lesson_id = $6, updated_at = $7,
            moved_from = CASE WHEN $8 THEN COALESCE(moved_from, starts_at) ELSE moved_from END, meeting_url = $9
      WHERE id = $1`,
    [e.id, startsAt, dur, title, note, lessonId, now, moved, meeting],
  );
  if (scope === 'following' && e.series_id && e.timezone) {
    // Time of day, duration, title and note for the rest of the series; each keeps its own date.
    const time = localTime(startsAt, e.timezone);
    await sql.query('UPDATE learning.event_series SET local_time = $2, duration_min = $3, title = $4, note = $5 WHERE id = $1', [e.series_id, time, dur, title, note]);
    const { rows } = await sql.query<{ id: string; starts_at: Date }>(
      `SELECT id, starts_at FROM learning.events WHERE series_id = $1 AND id <> $2 AND status = 'scheduled' AND starts_at > $3 AND moved_from IS NULL FOR UPDATE`,
      [e.series_id, e.id, e.starts_at],
    );
    for (const r of rows) {
      const next = zonedInstant(localDate(r.starts_at, e.timezone), time, e.timezone);
      await sql.query(
        `UPDATE learning.events SET starts_at = $2, duration_min = $3, title = $4, note = $5, updated_at = $6, meeting_url = $7 WHERE id = $1`,
        [r.id, next, dur, title, note, now, meeting],
      );
    }
  }
  return getEvent(sql, teacherId, e.id, now);
}

/**
 * Took place, cancelled, missed, or back to planned. For a group each participant has their own
 * mark; a lesson is "missed" only when nobody came. Every change goes into the history.
 */
export async function setAttendance(sql: Sql, teacherId: string, id: unknown, body: Partial<AttendanceInput> | undefined, now: Date): Promise<Event> {
  const e = await eventRow(sql, teacherId, id, true);
  if (!body || !STATUSES.includes(body.status as EventStatus)) throw fail(422, 'VALIDATION', 'Unknown status');
  const status = body.status as EventStatus;
  const marks = new Map<string, Attendance>();
  const decisions = new Map<string, boolean>();
  for (const m of Array.isArray(body.attendees) ? body.attendees : []) {
    if (!e.attendees.some((a) => a.student_id === m?.studentId)) throw fail(422, 'VALIDATION', 'The student is not in this lesson');
    if (!ATTENDANCE.includes(m.attendance)) throw fail(422, 'VALIDATION', 'Unknown attendance');
    if (m.charge !== undefined && typeof m.charge !== 'boolean') throw fail(422, 'VALIDATION', 'charge is true or false');
    marks.set(m.studentId, m.attendance);
    if (typeof m.charge === 'boolean') decisions.set(m.studentId, m.charge);
  }
  // Defaults: «Проведено» means everyone came unless marked otherwise; «Пропуск» means nobody did.
  const final = new Map<string, Attendance | null>();
  for (const a of e.attendees) {
    const mark = marks.get(a.student_id);
    final.set(a.student_id, status === 'done' ? (mark ?? 'present') : status === 'missed' ? (mark ?? 'absent') : null);
  }
  if (status === 'done' && ![...final.values()].includes('present')) throw fail(422, 'VALIDATION', 'Nobody came: mark the lesson as missed');
  if (status === 'missed' && [...final.values()].includes('present')) throw fail(422, 'VALIDATION', 'Someone came: mark the lesson as done');
  if (status !== 'scheduled' && status !== 'cancelled' && e.starts_at > now) throw fail(409, 'NOT_STARTED', 'The lesson has not started yet');
  for (const [studentId, attendance] of final) {
    await sql.query('UPDATE learning.event_attendees SET attendance = $3, marked_at = $4 WHERE event_id = $1 AND student_id = $2', [
      e.id,
      studentId,
      attendance,
      attendance ? now : null,
    ]);
  }
  // The money side (stage T6): a charge, a lesson from a package, or nothing; corrections reverse.
  const billing = await billAttendance(
    sql,
    teacherId,
    { id: e.id, startsAt: e.starts_at, title: e.title || e.group_name || '', status },
    [...final].map(([studentId, attendance]) => ({ studentId, attendance, ...(decisions.has(studentId) ? { charge: decisions.get(studentId)! } : {}) })),
    now,
  );
  for (const [studentId, b] of billing) {
    await sql.query('UPDATE learning.event_attendees SET billing = $3 WHERE event_id = $1 AND student_id = $2', [e.id, studentId, status === 'scheduled' || status === 'cancelled' ? null : b]);
  }
  const marksChanged = e.attendees.some((a) => (a.attendance ?? null) !== final.get(a.student_id));
  if (status !== e.status || marksChanged) {
    await sql.query(`UPDATE learning.events SET status = $2, updated_at = $3, history = history || $4::jsonb WHERE id = $1`, [
      e.id,
      status,
      now,
      JSON.stringify([{ at: now.toISOString(), from: e.status, to: status, attendance: Object.fromEntries(final) }]),
    ]);
  }
  return getEvent(sql, teacherId, e.id, now);
}

/** Removes planned lessons made by mistake; lessons with a status other than planned stay. */
export async function removeEvent(sql: Sql, teacherId: string, id: unknown, scope: string | undefined, now: Date): Promise<{ removed: number }> {
  const e = await eventRow(sql, teacherId, id, true);
  if ((scope ?? 'one') === 'one') {
    if (e.status !== 'scheduled') throw fail(409, 'NOT_PLANNED', 'A lesson that took place, was cancelled or missed stays in the history');
    await sql.query('DELETE FROM learning.events WHERE id = $1', [e.id]);
    return { removed: 1 };
  }
  if (scope !== 'following') throw fail(422, 'VALIDATION', 'scope is one or following');
  if (!e.series_id || !e.timezone) throw fail(422, 'VALIDATION', 'This lesson does not repeat');
  const { rowCount } = await sql.query(`DELETE FROM learning.events WHERE series_id = $1 AND status = 'scheduled' AND coalesce(moved_from, starts_at) >= $2`, [
    e.series_id,
    e.moved_from ?? e.starts_at,
  ]);
  // The series stops the day before this lesson, so the scheduler adds nothing new.
  const end = addDays(localDate(e.moved_from ?? e.starts_at, e.timezone), -1);
  await sql.query('UPDATE learning.event_series SET until = $2, generated_until = GREATEST(starts_on, $2::date) WHERE id = $1', [e.series_id, end]);
  void now;
  return { removed: rowCount ?? 0 };
}

// --- Before the lesson ---------------------------------------------------------------------------

/** What changed since the last lesson that took place (TEACHER_SPEC §4): never sent to students. */
export async function brief(sql: Sql, teacherId: string, studentId: unknown, now: Date): Promise<Brief> {
  const student = await getStudent(sql, teacherId, studentId, now);
  const near = async (where: string, order: string) => {
    const { rows } = await sql.query<EventRow>(
      `${EVENT} WHERE e.teacher_id = $1 AND EXISTS (SELECT 1 FROM learning.event_attendees x WHERE x.event_id = e.id AND x.student_id = $2) AND ${where} ORDER BY ${order} LIMIT 1`,
      [teacherId, student.id, now],
    );
    return rows[0] ? toEvent(rows[0], now) : undefined;
  };
  const nextEvent = await near(`e.status = 'scheduled' AND e.starts_at + make_interval(mins => e.duration_min) > $3`, 'e.starts_at');
  const lastEvent = await near(
    `e.status = 'done' AND e.starts_at <= $3 AND EXISTS (SELECT 1 FROM learning.event_attendees x WHERE x.event_id = e.id AND x.student_id = $2 AND x.attendance = 'present')`,
    'e.starts_at DESC',
  );
  const since = lastEvent ? new Date(lastEvent.startsAt) : null;

  const assignments = await teacherAssignments(sql, teacherId, { studentId: student.id, limit: 100 }, now);
  const open = assignments.filter((a) => a.state === 'todo' || a.state === 'returned');
  const submitted = assignments.filter((a) => a.state === 'submitted').length;

  const report = await cardReport(sql, teacherId, student.id, undefined, now);
  const words: BriefWord[] = [];
  for (const reason of ['check', 'mistakes', 'difficult'] as const) {
    for (const r of report.rows.filter((x) => x[reason])) {
      if (words.length >= 5) break;
      if (words.some((w) => w.wordId === r.word.id)) continue;
      words.push({ wordId: r.word.id, en: r.word.term.en, translation: r.word.term.translation, reason });
    }
  }

  const threads = await teacherThreads(sql, teacherId, { studentId: student.id, limit: 50 });
  const questions = threads.filter((t) => t.messages.some((m) => m.author === 'student' && (!since || new Date(m.sentAt) > since))).slice(0, 10);

  const { rows: answered } = await sql.query<{ at: Date }>(
    `SELECT answered_at AS at FROM learning.answers WHERE student_id = $1 AND ($2::timestamptz IS NULL OR answered_at > $2) ORDER BY answered_at DESC LIMIT 5000`,
    [student.id, since],
  );
  const practiceDays = new Set(answered.map((a) => localDate(a.at, student.profile.timezone))).size;
  const note = (await getNotes(sql, teacherId, student.id, now)).text;
  return {
    ...(nextEvent ? { nextEvent } : {}),
    ...(lastEvent ? { lastEvent } : {}),
    ...(since ? { since: since.toISOString() } : {}),
    open,
    submitted,
    words,
    questions,
    practiceDays,
    ...(note ? { note } : {}),
  };
}
