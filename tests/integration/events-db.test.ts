/**
 * Stage T5 against a real PostgreSQL: one-off and weekly lessons, groups with attendance per
 * participant, moving (same id), corrections with history, removing a series, the scheduler top-up
 * and «Перед уроком». Run with TEST_DATABASE_URL pointing at a disposable database.
 */
import { execFileSync } from 'node:child_process';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { Profile } from '@/client/types';
import { createPool, tx, type Sql } from '@/server/db';
import * as events from '@/server/services/events';
import * as groups from '@/server/services/groups';
import * as students from '@/server/services/students';
import { ensureTeacher } from '@/server/services/teachers';
import * as threads from '@/server/services/threads';
import * as works from '@/server/services/works';

const DB_URL = process.env.TEST_DATABASE_URL;
const A = { id: '11111111-1111-4111-8111-111111111111', email: 'anna.teacher@example.com' };
const B = { id: '22222222-2222-4222-8222-222222222222', email: 'boris.teacher@example.com' };
// Monday 2027-03-22, 10:00 in Kyiv (UTC+2; summer time starts on Sunday 2027-03-28).
const NOW = new Date('2027-03-22T08:00:00Z');
const at = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);
const TZ = 'Europe/Kyiv';

const profile = (firstName: string): Profile => ({ firstName, level: 'A2', native: 'uk', ui: 'uk', timezone: TZ, dailyLimit: 10, active: true });

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return 'ok';
  } catch (e) {
    return `${(e as { status?: number }).status} ${(e as { code?: string }).code}`;
  }
}

describe.skipIf(!DB_URL)('Calendar on PostgreSQL', () => {
  let pool: pg.Pool;
  const run = <T>(fn: (sql: Sql) => Promise<T>) => tx(fn, pool);
  const student = async (name: string, teacher = A.id) => (await run((sql) => students.createStudent(sql, teacher, profile(name), NOW))).id;
  const range = (fromMin: number, toMin: number) => ({ from: at(fromMin).toISOString(), to: at(toMin).toISOString() });

  beforeAll(async () => {
    pool = createPool(DB_URL!, 3);
    await pool.query('DROP SCHEMA IF EXISTS learning CASCADE; DROP TABLE IF EXISTS public.lumi_migrations');
    execFileSync('node', ['scripts/migrate.mjs'], { env: { ...process.env, DATABASE_URL: DB_URL! }, stdio: 'pipe' });
  });
  afterAll(async () => pool?.end());
  beforeEach(async () => {
    await pool.query('TRUNCATE learning.teachers, learning.students, learning.requests, learning.outbox CASCADE');
    await run(async (sql) => {
      await ensureTeacher(sql, A);
      await ensureTeacher(sql, B);
    });
  });

  it('weekly series keeps local time across summer time; a moved lesson keeps its id; corrections are logged', async () => {
    const maks = await student('Maks');
    // Mondays and Thursdays at 17:00 Kyiv, 8 lessons. Browsers may report the old alias Europe/Kiev,
    // which PostgreSQL does not always know: dates are worked out outside SQL.
    const created = await run((sql) =>
      events.createEvent(sql, A.id, { startsAt: '2027-03-22T15:00:00Z', durationMin: 60, studentIds: [maks], repeat: { weekdays: [1, 4], intervalWeeks: 1, count: 8, timezone: 'Europe/Kiev' } }, NOW),
    );
    expect(created).toHaveLength(8);
    expect(created[0]).toMatchObject({ title: 'Maks', status: 'scheduled', needsConfirmation: false, repeat: { weekdays: [1, 4], intervalWeeks: 1 } });
    // Before summer time 17:00 is 15:00 UTC, after it 14:00 UTC.
    expect(created.map((e) => e.startsAt.slice(0, 16))).toEqual([
      '2027-03-22T15:00',
      '2027-03-25T15:00',
      '2027-03-29T14:00',
      '2027-04-01T14:00',
      '2027-04-05T14:00',
      '2027-04-08T14:00',
      '2027-04-12T14:00',
      '2027-04-15T14:00',
    ]);
    expect(created.at(-1)!.repeat?.until).toBe('2027-04-15');
    // Nothing more is added by the scheduler for a series with a fixed count.
    expect(await run((sql) => events.extendSeries(sql, at(60 * 24 * 30)))).toBe(0);

    // Teacher B sees nothing and cannot touch it.
    expect(await run((sql) => events.listEvents(sql, B.id, range(0, 60 * 24 * 30), NOW))).toEqual([]);
    expect(await code(run((sql) => events.getEvent(sql, B.id, created[0]!.id, NOW)))).toBe('404 NOT_FOUND');

    // Move Thursday's lesson to Friday 18:00: same id, «Перенесено».
    const thu = created[1]!;
    const moved = await run((sql) => events.updateEvent(sql, A.id, thu.id, { startsAt: '2027-03-26T16:00:00Z', durationMin: 60 }, NOW));
    expect(moved).toMatchObject({ id: thu.id, startsAt: '2027-03-26T16:00:00.000Z', movedFrom: thu.startsAt });

    // The first lesson is over: it waits for confirmation; nothing happens by itself.
    const first = (await run((sql) => events.listEvents(sql, A.id, range(0, 60 * 24), at(9 * 60))))[0]!;
    expect(first.needsConfirmation).toBe(true);
    expect(await code(run((sql) => events.setAttendance(sql, A.id, created[2]!.id, { status: 'done', attendees: [] }, NOW)))).toBe('409 NOT_STARTED');
    expect(await code(run((sql) => events.setAttendance(sql, A.id, first.id, { status: 'done', attendees: [{ studentId: maks, attendance: 'absent' }] }, at(9 * 60))))).toBe('422 VALIDATION');
    const done = await run((sql) => events.setAttendance(sql, A.id, first.id, { status: 'done', attendees: [] }, at(9 * 60)));
    expect(done).toMatchObject({ status: 'done', needsConfirmation: false, attendees: [{ name: 'Maks', attendance: 'present' }] });
    expect(await code(run((sql) => events.updateEvent(sql, A.id, first.id, { startsAt: '2027-03-23T15:00:00Z', durationMin: 60 }, at(9 * 60))))).toBe('409 NOT_PLANNED');
    expect(await code(run((sql) => events.removeEvent(sql, A.id, first.id, 'one', at(9 * 60))))).toBe('409 NOT_PLANNED');

    // A wrong mark is corrected; both changes stay in the history.
    await run((sql) => events.setAttendance(sql, A.id, first.id, { status: 'missed', attendees: [] }, at(10 * 60)));
    const h = await pool.query('SELECT history FROM learning.events WHERE id = $1', [first.id]);
    expect(h.rows[0].history.map((x: { from: string; to: string }) => `${x.from}→${x.to}`)).toEqual(['scheduled→done', 'done→missed']);
    const back = await run((sql) => events.setAttendance(sql, A.id, first.id, { status: 'scheduled', attendees: [] }, at(11 * 60)));
    expect(back.attendees[0]!.attendance).toBeUndefined();

    // «This and following»: the rest of the series moves to 18:30, each on its own day.
    const third = created[2]!;
    await run((sql) => events.updateEvent(sql, A.id, third.id, { startsAt: '2027-03-29T15:30:00Z', durationMin: 45, scope: 'following' }, NOW));
    const later = await run((sql) => events.listEvents(sql, A.id, range(60 * 24 * 6, 60 * 24 * 30), NOW));
    expect(later.map((e) => e.startsAt.slice(0, 16))).toEqual(['2027-03-29T15:30', '2027-04-01T15:30', '2027-04-05T15:30', '2027-04-08T15:30', '2027-04-12T15:30', '2027-04-15T15:30']);
    expect(later.every((e) => e.durationMin === 45 && !e.movedFrom)).toBe(true);
    // Thursday's moved lesson is not touched.
    expect((await run((sql) => events.getEvent(sql, A.id, thu.id, NOW))).startsAt).toBe('2027-03-26T16:00:00.000Z');

    // Remove from the 5 April on: three lessons go, the series ends on 4 April.
    const fifth = later.find((e) => e.startsAt.startsWith('2027-04-05'))!;
    expect(await run((sql) => events.removeEvent(sql, A.id, fifth.id, 'following', NOW))).toEqual({ removed: 4 });
    const left = await run((sql) => events.listEvents(sql, A.id, range(-60, 60 * 24 * 30), NOW));
    expect(left).toHaveLength(4);
  });

  it('open-ended series are created 26 weeks ahead and topped up; archived students drop out of new lessons', async () => {
    const maks = await student('Maks');
    const olia = await student('Olia');
    const created = await run((sql) =>
      events.createEvent(sql, A.id, { startsAt: '2027-03-23T16:00:00Z', durationMin: 60, studentIds: [maks, olia], repeat: { weekdays: [2], intervalWeeks: 2, timezone: TZ } }, NOW),
    );
    expect(created).toHaveLength(14);
    expect(new Set(created.map((e) => new Date(e.startsAt).getUTCDay()))).toEqual(new Set([2]));
    expect(await run((sql) => events.extendSeries(sql, at(60))) ).toBe(0);
    await run((sql) => students.setStatus(sql, A.id, olia, { status: 'archived' }, NOW));
    // Three months later the scheduler keeps the horizon.
    const added = await run((sql) => events.extendSeries(sql, at(60 * 24 * 91)));
    expect(added).toBeGreaterThanOrEqual(6);
    const { rows } = await pool.query(
      `SELECT e.starts_at, array_agg(a.student_id) AS who FROM learning.events e JOIN learning.event_attendees a ON a.event_id = e.id GROUP BY e.id ORDER BY e.starts_at DESC LIMIT 1`,
    );
    expect(rows[0].who).toEqual([maks]);
  });

  it('a group lesson keeps attendance per participant; «Перед уроком» collects what changed since the last lesson', async () => {
    const maks = await student('Maks');
    const olia = await student('Olia');
    const other = await student('Ivan', B.id);
    const g = await run((sql) => groups.createGroup(sql, A.id, { name: 'Group A', studentIds: [maks, olia] }, NOW));
    expect(await code(run((sql) => events.createEvent(sql, A.id, { startsAt: NOW.toISOString(), durationMin: 60, studentIds: [other] }, NOW)))).toBe('404 NOT_FOUND');
    expect(await code(run((sql) => events.createEvent(sql, A.id, { startsAt: NOW.toISOString(), durationMin: 5, studentIds: [maks] }, NOW)))).toBe('422 VALIDATION');

    const [lesson] = await run((sql) => events.createEvent(sql, A.id, { startsAt: at(-120).toISOString(), durationMin: 60, studentIds: [], groupId: g.id }, NOW));
    expect(lesson).toMatchObject({ title: 'Group A', groupName: 'Group A' });
    expect(lesson!.attendees.map((a) => a.name)).toEqual(['Maks', 'Olia']);
    const marked = await run((sql) => events.setAttendance(sql, A.id, lesson!.id, { status: 'done', attendees: [{ studentId: olia, attendance: 'excused' }] }, NOW));
    expect(marked.attendees.map((a) => [a.name, a.attendance])).toEqual([
      ['Maks', 'present'],
      ['Olia', 'excused'],
    ]);
    const [next] = await run((sql) => events.createEvent(sql, A.id, { startsAt: at(60 * 24 * 2).toISOString(), durationMin: 60, studentIds: [maks] }, NOW));
    const listFor = await run((sql) => events.listEvents(sql, A.id, { ...range(-60 * 24, 60 * 24 * 7), studentId: olia }, NOW));
    expect(listFor.map((e) => e.id)).toEqual([lesson!.id]);

    // After the lesson: an open assignment, a question and a private note.
    await run((sql) => works.createWork(sql, A.id, { kind: 'text', title: 'Essay', instructions: 'Write it.', fileIds: [], studentIds: [maks], groupIds: [] }, at(5)));
    await run((sql) => threads.createThread(sql, { id: maks, teacherId: A.id }, { category: 'grammar', payload: { text: 'Why “has been”?', fileIds: [] } }, at(10)));
    await run((sql) => students.putNotes(sql, A.id, maks, { text: 'Works better with pictures.' }, NOW));
    const b = await run((sql) => events.brief(sql, A.id, maks, at(20)));
    expect(b).toMatchObject({ since: lesson!.startsAt, submitted: 0, practiceDays: 0, note: 'Works better with pictures.' });
    expect(b.lastEvent?.id).toBe(lesson!.id);
    expect(b.nextEvent?.id).toBe(next!.id);
    expect(b.open.map((a) => a.task.title)).toEqual(['Essay']);
    expect(b.questions).toHaveLength(1);
    // Olia was excused: the group lesson is not her last lesson.
    expect((await run((sql) => events.brief(sql, A.id, olia, at(20)))).lastEvent).toBeUndefined();
    expect(await code(run((sql) => events.brief(sql, B.id, maks, NOW)))).toBe('404 NOT_FOUND');
  });
});
