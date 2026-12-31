/**
 * Teacher sign-in and sign-up with Telegram against a real PostgreSQL: the site starts a login,
 * the bot asks to confirm, the browser trades its own token for a 30-day session. A new Telegram
 * account becomes a teacher (Pro on the beta, notifications linked); the owner can close sign-up.
 */
import { execFileSync } from 'node:child_process';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { createPool, tx, type Sql } from '@/server/db';
import * as plans from '@/server/services/plans';
import * as owner from '@/server/services/owner';
import * as students from '@/server/services/students';
import * as login from '@/server/services/teacher-login';
import { ensureTeacher } from '@/server/services/teachers';
import type { Update } from '@/server/telegram/updates';
import { processWebhook } from '@/server/telegram/webhook';

const DB_URL = process.env.TEST_DATABASE_URL;
const A = { id: '11111111-1111-4111-8111-111111111111', email: 'anna.teacher@example.com' };
const NOW = new Date('2027-03-10T10:00:00Z');
const at = (min: number) => new Date(NOW.getTime() + min * 60_000);
const SECRET = 'webhook-secret-for-tests';
const OLGA = { id: 7001, first_name: 'Olga', last_name: 'Petrenko', username: 'olga_teach', language_code: 'uk' };

describe.skipIf(!DB_URL)('Teacher sign-in with Telegram on PostgreSQL', () => {
  let pool: pg.Pool;
  let updateId = 1;
  const run = <T>(fn: (sql: Sql) => Promise<T>) => tx(fn, pool);
  const hook = (u: Omit<Update, 'update_id'>, when = NOW) => processWebhook(pool, SECRET, SECRET, { update_id: updateId++, ...u }, when, 'https://lumi.example');
  const start = (from: typeof OLGA, token: string, when = NOW) =>
    hook({ message: { message_id: updateId, from, chat: { id: from.id, type: 'private' }, text: `/start tlg_${token}` } }, when);
  const press = (from: typeof OLGA, token: string, when = NOW) =>
    hook({ callback_query: { id: `cb${updateId}`, from, data: `tl:${token}`, message: { message_id: 1, chat: { id: from.id, type: 'private' } } } }, when);
  const text = (r: Awaited<ReturnType<typeof hook>>) => r.calls.map((c) => String(c.params.text ?? '')).join(' | ');
  const poll = (p: string, when = NOW) => run((sql) => login.pollLogin(sql, p, when));

  beforeAll(async () => {
    pool = createPool(DB_URL!, 3);
    await pool.query('DROP SCHEMA IF EXISTS learning CASCADE; DROP TABLE IF EXISTS public.lumi_migrations');
    execFileSync('node', ['scripts/migrate.mjs'], { env: { ...process.env, DATABASE_URL: DB_URL! }, stdio: 'pipe' });
  });
  afterAll(async () => pool?.end());
  beforeEach(async () => {
    await pool.query('TRUNCATE learning.teachers, learning.students, learning.platform_config, learning.teacher_logins, learning.telegram_updates CASCADE');
    await run((sql) => ensureTeacher(sql, A));
  });

  it('sign-up: confirm in the bot, then the browser gets a session; the teacher is created once', async () => {
    const l = await run((sql) => login.startLogin(sql, NOW));
    expect(await poll(l.poll)).toEqual({ status: 'pending' });
    // The bot asks first; only the button opens the cabinet.
    const asked = await start(OLGA, l.start);
    expect(text(asked)).toContain('Увійти в кабінет');
    expect(JSON.stringify(asked.calls[0]!.params.reply_markup)).toContain(`tl:${l.start}`);
    expect(await poll(l.poll)).toEqual({ status: 'pending' });
    expect(text(await press(OLGA, l.start))).toContain('Кабінет створено');

    const ok = await poll(l.poll);
    expect(ok.status).toBe('ok');
    // The poll token works once; the start link too.
    expect(await poll(l.poll)).toEqual({ status: 'expired' });
    expect(text(await press(OLGA, l.start))).toContain('недійсне');

    const me = await run((sql) => login.sessionTeacher(sql, (ok as { session: string }).session, NOW));
    expect(me).toMatchObject({ email: '' });
    const row = (await pool.query('SELECT display_name, telegram_id, telegram_username, bot_locale FROM learning.teachers WHERE id = $1', [me!.id])).rows[0];
    expect(row).toEqual({ display_name: 'Olga Petrenko', telegram_id: '7001', telegram_username: 'olga_teach', bot_locale: 'uk' });
    // Beta plan, and the owner sees @username instead of an e-mail.
    expect((await run((sql) => plans.teacherPlan(sql, me!.id, false, NOW))).plan).toBe('pro');
    expect((await run((sql) => owner.listTeachers(sql, NOW))).map((t) => t.email)).toContain('@olga_teach');

    // The second sign-in reaches the same cabinet.
    const again = await run((sql) => login.startLogin(sql, at(5)));
    await start(OLGA, again.start, at(5));
    expect(text(await press(OLGA, again.start, at(5)))).toContain('Повернися в браузер');
    const second = await poll(again.poll, at(5));
    expect((await run((sql) => login.sessionTeacher(sql, (second as { session: string }).session, at(5))))!.id).toBe(me!.id);
    expect((await pool.query('SELECT count(*)::int AS n FROM learning.teachers')).rows[0].n).toBe(2);

    // Sign-out deletes the session; an expired one is not accepted either.
    await run((sql) => login.endSession(sql, (ok as { session: string }).session));
    expect(await run((sql) => login.sessionTeacher(sql, (ok as { session: string }).session, NOW))).toBeNull();
    expect(await run((sql) => login.sessionTeacher(sql, (second as { session: string }).session, at(31 * 24 * 60)))).toBeNull();
  });

  it('an e-mail teacher with a linked Telegram signs in to the same cabinet; students and late links are refused', async () => {
    await pool.query('UPDATE learning.teachers SET telegram_id = 7002 WHERE id = $1', [A.id]);
    const a = await run((sql) => login.startLogin(sql, NOW));
    await press({ ...OLGA, id: 7002 }, a.start);
    const s = await poll(a.poll);
    expect((await run((sql) => login.sessionTeacher(sql, (s as { session: string }).session, NOW)))).toEqual({ id: A.id, email: A.email });

    const kid = await run((sql) => students.createStudent(sql, A.id, { firstName: 'Kid', level: 'A1', native: 'uk', ui: 'uk', timezone: 'Europe/Kyiv', dailyLimit: 10, active: true }, NOW));
    await pool.query('UPDATE learning.students SET telegram_id = 7003 WHERE id = $1', [kid.id]);
    const b = await run((sql) => login.startLogin(sql, NOW));
    expect(text(await start({ ...OLGA, id: 7003 }, b.start))).toContain('профілю учня');
    expect(text(await press({ ...OLGA, id: 7003 }, b.start))).toContain('профілю учня');
    expect(await poll(b.poll)).toEqual({ status: 'pending' });

    // Ten minutes to confirm.
    expect(text(await press(OLGA, b.start, at(11)))).toContain('недійсне');
    expect(await poll(b.poll, at(11))).toEqual({ status: 'expired' });
  });

  it('the owner closes sign-up: new accounts are refused, existing ones still sign in; cron forgets old logins', async () => {
    await run((sql) => plans.saveConfig(sql, { signupOpen: false }, 'owner@example.com', NOW));
    const l = await run((sql) => login.startLogin(sql, NOW));
    expect(text(await start(OLGA, l.start))).toContain('закрита');
    expect(text(await press(OLGA, l.start))).toContain('закрита');
    expect((await pool.query('SELECT count(*)::int AS n FROM learning.teachers')).rows[0].n).toBe(1);

    await pool.query('UPDATE learning.teachers SET telegram_id = 7001 WHERE id = $1', [A.id]);
    // The bot answers a known teacher in the cabinet's bot language (ru by default).
    expect(text(await press(OLGA, l.start))).toContain('Вернись в браузер');
    expect((await poll(l.poll)).status).toBe('ok');

    expect(await run((sql) => login.tidyLogins(sql, at(60)))).toBe(0);
    expect(await run((sql) => login.tidyLogins(sql, at(25 * 60)))).toBe(1);
  });
});
