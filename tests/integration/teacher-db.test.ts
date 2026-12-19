/**
 * Teacher services against a real PostgreSQL. Run with TEST_DATABASE_URL pointing at an empty,
 * disposable database (never production): the suite recreates the schema.
 */
import { execFileSync } from 'node:child_process';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { createPool, tx, type Sql } from '@/server/db';
import { idempotent } from '@/server/idempotency';
import * as groups from '@/server/services/groups';
import * as students from '@/server/services/students';
import { ensureTeacher } from '@/server/services/teachers';
import type { Profile } from '@/client/types';

const DB_URL = process.env.TEST_DATABASE_URL;
const A = { id: '11111111-1111-4111-8111-111111111111', email: 'anna.teacher@example.com' };
const B = { id: '22222222-2222-4222-8222-222222222222', email: 'boris.teacher@example.com' };
const NOW = new Date('2026-12-19T10:00:00Z');

const profile = (firstName: string, extra: Partial<Profile> = {}): Profile => ({
  firstName,
  level: 'A2',
  native: 'uk',
  ui: 'uk',
  timezone: 'Europe/Kyiv',
  dailyLimit: 10,
  active: true,
  ...extra,
});

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return 'ok';
  } catch (e) {
    return `${(e as { status?: number }).status} ${(e as { code?: string }).code}`;
  }
}

describe.skipIf(!DB_URL)('teacher services on PostgreSQL', () => {
  let pool: pg.Pool;
  const run = <T>(fn: (sql: Sql) => Promise<T>) => tx(fn, pool);

  beforeAll(async () => {
    pool = createPool(DB_URL!, 2);
    await pool.query('DROP SCHEMA IF EXISTS learning CASCADE; DROP TABLE IF EXISTS public.lumi_migrations');
    execFileSync('node', ['scripts/migrate.mjs'], { env: { ...process.env, DATABASE_URL: DB_URL! }, stdio: 'pipe' });
  });
  afterAll(async () => pool?.end());
  beforeEach(async () => {
    await pool.query('TRUNCATE learning.teachers, learning.students, learning.requests CASCADE');
    await run(async (sql) => {
      await ensureTeacher(sql, A);
      await ensureTeacher(sql, B);
    });
  });

  it('creates, lists and updates a student; settings follow the interface language', async () => {
    const s = await run((sql) => students.createStudent(sql, A.id, profile(' Maksym ', { lastName: 'K', age: 11 }), NOW));
    expect(s).toMatchObject({ profile: { firstName: 'Maksym', lastName: 'K', age: 11, timezone: 'Europe/Kyiv', active: true }, status: 'not_invited', linked: false, groupIds: [] });
    expect(s.settings.ui).toBe('uk');
    const u = await run((sql) => students.updateStudent(sql, A.id, s.id, profile('Maksym', { ui: 'en', level: 'B1' }), NOW));
    expect(u.profile.level).toBe('B1');
    expect(u.settings.ui).toBe('en');
    expect((await run((sql) => students.listStudents(sql, A.id, NOW))).map((x) => x.id)).toEqual([s.id]);
    expect(await code(run((sql) => students.createStudent(sql, A.id, profile(''), NOW)))).toBe('422 VALIDATION');
  });

  it('a teacher never sees another teacher’s students, notes, invites or groups (spec §10.1)', async () => {
    const s = await run((sql) => students.createStudent(sql, A.id, profile('Anna'), NOW));
    await run((sql) => students.putNotes(sql, A.id, s.id, { text: 'Loves football' }, NOW));
    const g = await run((sql) => groups.createGroup(sql, A.id, { name: 'Tuesday', studentIds: [s.id] }, NOW));

    expect(await run((sql) => students.listStudents(sql, B.id, NOW))).toEqual([]);
    expect(await run((sql) => groups.listGroups(sql, B.id))).toEqual([]);
    const attempts: ((sql: Sql) => Promise<unknown>)[] = [
      (sql: Sql) => students.getStudent(sql, B.id, s.id, NOW),
      (sql: Sql) => students.getNotes(sql, B.id, s.id, NOW),
      (sql: Sql) => students.putNotes(sql, B.id, s.id, { text: 'x' }, NOW),
      (sql: Sql) => students.updateStudent(sql, B.id, s.id, profile('X'), NOW),
      (sql: Sql) => students.setStatus(sql, B.id, s.id, { status: 'archived' }, NOW),
      (sql: Sql) => students.inviteStudent(sql, B.id, s.id, 'bot', NOW),
      (sql: Sql) => students.eraseStudent(sql, B.id, s.id, { confirmId: s.id }, NOW),
      (sql: Sql) => groups.updateGroup(sql, B.id, g.id, { name: 'Mine', studentIds: [] }, NOW),
      (sql: Sql) => groups.deleteGroup(sql, B.id, g.id),
      (sql: Sql) => groups.createGroup(sql, B.id, { name: 'Steal', studentIds: [s.id] }, NOW),
    ];
    for (const attempt of attempts) {
      expect(await code(run(attempt))).toBe('404 NOT_FOUND');
    }
    expect((await run((sql) => students.getNotes(sql, A.id, s.id, NOW))).text).toBe('Loves football');
    expect(await code(run((sql) => students.getStudent(sql, A.id, 'not-a-uuid', NOW)))).toBe('404 NOT_FOUND');
  });

  it('invite: hashed token, 24 hours, a new link revokes the old one; statuses follow', async () => {
    const s = await run((sql) => students.createStudent(sql, A.id, profile('Sofia'), NOW));
    const first = await run((sql) => students.inviteStudent(sql, A.id, s.id, 'MyLumyBot', NOW));
    expect(first.url).toMatch(/^https:\/\/t\.me\/MyLumyBot\?start=[A-Za-z0-9_-]{43}$/);
    expect(first.expiresAt).toBe('2026-12-20T10:00:00.000Z');
    const second = await run((sql) => students.inviteStudent(sql, A.id, s.id, 'MyLumyBot', NOW));
    const stored = await pool.query('SELECT token_hash FROM learning.invitations WHERE student_id = $1', [s.id]);
    expect(stored.rows).toHaveLength(1);
    const token = new URL(second.url).searchParams.get('start')!;
    expect(stored.rows[0].token_hash.equals(students.hashToken(token))).toBe(true);
    expect((await run((sql) => students.getStudent(sql, A.id, s.id, NOW))).status).toBe('invited');
    expect((await run((sql) => students.getStudent(sql, A.id, s.id, new Date(NOW.getTime() + 25 * 3_600_000)))).status).toBe('not_invited');

    await pool.query('UPDATE learning.students SET telegram_id = 42 WHERE id = $1', [s.id]);
    expect((await run((sql) => students.getStudent(sql, A.id, s.id, NOW))).status).toBe('connected');
    expect(await code(run((sql) => students.inviteStudent(sql, A.id, s.id, 'bot', NOW)))).toBe('409 ALREADY_LINKED');
  });

  it('pause keeps history, archive revokes the invite, restore brings the profile back', async () => {
    const s = await run((sql) => students.createStudent(sql, A.id, profile('Ivan'), NOW));
    await run((sql) => students.inviteStudent(sql, A.id, s.id, 'bot', NOW));
    expect((await run((sql) => students.setStatus(sql, A.id, s.id, { status: 'paused' }, NOW))).status).toBe('paused');
    expect(await code(run((sql) => students.inviteStudent(sql, A.id, s.id, 'bot', NOW)))).toBe('409 INACTIVE');
    const archived = await run((sql) => students.setStatus(sql, A.id, s.id, { status: 'archived' }, NOW));
    expect(archived.status).toBe('archived');
    expect((await pool.query('SELECT 1 FROM learning.invitations WHERE student_id = $1', [s.id])).rowCount).toBe(0);
    // Editing the profile does not bring an archived student back.
    expect((await run((sql) => students.updateStudent(sql, A.id, s.id, profile('Ivan', { active: true }), NOW))).status).toBe('archived');
    expect(await code(run((sql) => students.inviteStudent(sql, A.id, s.id, 'bot', NOW)))).toBe('409 ARCHIVED');
    expect((await run((sql) => students.setStatus(sql, A.id, s.id, { status: 'active' }, NOW))).status).toBe('not_invited');
    expect(await code(run((sql) => students.setStatus(sql, A.id, s.id, { status: 'connected' }, NOW)))).toBe('422 VALIDATION');
  });

  it('groups: unique names per teacher, members are replaced, erase removes the student everywhere', async () => {
    const s1 = await run((sql) => students.createStudent(sql, A.id, profile('Anna'), NOW));
    const s2 = await run((sql) => students.createStudent(sql, A.id, profile('Ivan'), NOW));
    const g = await run((sql) => groups.createGroup(sql, A.id, { name: '  B1   evening ', studentIds: [s1.id, s2.id, s1.id] }, NOW));
    expect(g).toMatchObject({ name: 'B1 evening', studentIds: [s1.id, s2.id] });
    expect(await code(run((sql) => groups.createGroup(sql, A.id, { name: 'b1 EVENING', studentIds: [] }, NOW)))).toBe('409 DUPLICATE');
    // Another teacher may use the same name.
    expect(await code(run((sql) => groups.createGroup(sql, B.id, { name: 'B1 evening', studentIds: [] }, NOW)))).toBe('ok');
    const u = await run((sql) => groups.updateGroup(sql, A.id, g.id, { name: 'B1 evening', studentIds: [s2.id] }, NOW));
    expect(u.studentIds).toEqual([s2.id]);
    expect((await run((sql) => students.getStudent(sql, A.id, s2.id, NOW))).groupIds).toEqual([g.id]);

    expect(await code(run((sql) => students.eraseStudent(sql, A.id, s2.id, { confirmId: s1.id }, NOW)))).toBe('422 CONFIRM_MISMATCH');
    await run((sql) => students.eraseStudent(sql, A.id, s2.id, { confirmId: s2.id }, NOW));
    expect((await run((sql) => groups.listGroups(sql, A.id))).find((x) => x.id === g.id)!.studentIds).toEqual([]);
    expect(await code(run((sql) => students.getStudent(sql, A.id, s2.id, NOW)))).toBe('404 NOT_FOUND');
  });

  it('idempotency: a repeat returns the first result, another body with the same key conflicts', async () => {
    const req = { method: 'POST', path: '/api/v1/teacher/students', body: profile('Repeat') };
    const make = () => run((sql) => idempotent(sql, `teacher:${A.id}`, 'k1', req, NOW, () => students.createStudent(sql, A.id, req.body, NOW)));
    const first = await make();
    const again = await make();
    expect(again.id).toBe(first.id);
    expect(await run((sql) => students.listStudents(sql, A.id, NOW))).toHaveLength(1);
    const other = { ...req, body: profile('Other') };
    expect(await code(run((sql) => idempotent(sql, `teacher:${A.id}`, 'k1', other, NOW, async () => 1)))).toBe('409 KEY_REUSED');
    // The key belongs to the actor: another teacher can use the same key.
    expect(await code(run((sql) => idempotent(sql, `teacher:${B.id}`, 'k1', other, NOW, async () => 1)))).toBe('ok');
  });
});
