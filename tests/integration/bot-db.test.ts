/**
 * Stage T2 against a real PostgreSQL with a recording fake Telegram: invite binding through the
 * webhook, Mini App sign-in, questions and answers in both directions, the outbox and reminders.
 * Run with TEST_DATABASE_URL pointing at a disposable database: the suite recreates the schema.
 */
import { execFileSync } from 'node:child_process';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { Profile } from '@/client/types';
import { createPool, tx, type Sql } from '@/server/db';
import { deliverDue, planReminders } from '@/server/outbox';
import * as app from '@/server/services/student-app';
import * as students from '@/server/services/students';
import { ensureTeacher } from '@/server/services/teachers';
import * as threads from '@/server/services/threads';
import { TelegramError, type Bot } from '@/server/telegram/api';
import { signInitData } from '@/server/telegram/init-data';
import { createTeacherLink, telegramStatus } from '@/server/telegram/setup';
import type { BotCall, Update } from '@/server/telegram/updates';
import { processWebhook } from '@/server/telegram/webhook';

const DB_URL = process.env.TEST_DATABASE_URL;
const A = { id: '11111111-1111-4111-8111-111111111111', email: 'anna.teacher@example.com' };
const B = { id: '22222222-2222-4222-8222-222222222222', email: 'boris.teacher@example.com' };
const NOW = new Date('2026-12-20T10:00:00Z'); // 12:00 in Kyiv
const LATER = new Date(NOW.getTime() + 60_000);
const TOKEN = '123456:TEST';
const SECRET = 'webhook-secret-for-tests';
const APP = 'https://lumi.example';
const KID = 5001;
const OTHER_KID = 5002;
const TEACHER_TG = 9001;

const profile = (firstName: string, extra: Partial<Profile> = {}): Profile => ({
  firstName,
  lastName: 'Koval',
  level: 'A2',
  native: 'uk',
  ui: 'uk',
  timezone: 'Europe/Kyiv',
  dailyLimit: 10,
  active: true,
  ...extra,
});

class FakeBot implements Bot {
  calls: BotCall[] = [];
  fail: Error | null = null;
  async call<T>(method: string, params: Record<string, unknown>): Promise<T> {
    if (this.fail) throw this.fail;
    this.calls.push({ method, params });
    return (method === 'getWebhookInfo' ? { url: `${APP}/api/telegram/webhook`, pending_update_count: 0 } : true) as T;
  }
}

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return 'ok';
  } catch (e) {
    return `${(e as { status?: number }).status} ${(e as { code?: string }).code}`;
  }
}

const text = (c: BotCall | undefined) => String(c?.params.text ?? '');

describe.skipIf(!DB_URL)('Telegram bot and student sign-in on PostgreSQL', () => {
  let pool: pg.Pool;
  let updateId = 1;
  const run = <T>(fn: (sql: Sql) => Promise<T>) => tx(fn, pool);
  const hook = (u: Omit<Update, 'update_id'>, at = NOW, id = updateId++) => processWebhook(pool, SECRET, SECRET, { update_id: id, ...u }, at, APP);
  const msg = (from: number, textValue: string, lang = 'uk') => ({ message: { message_id: updateId, from: { id: from, language_code: lang }, chat: { id: from, type: 'private' }, text: textValue } });
  const press = (from: number, data: string) => ({ callback_query: { id: `cb${updateId}`, from: { id: from }, data, message: { message_id: 1, chat: { id: from, type: 'private' } } } });

  async function invitedStudent(teacher = A.id, name = 'Maksym') {
    const s = await run((sql) => students.createStudent(sql, teacher, profile(name), NOW));
    const invite = await run((sql) => students.inviteStudent(sql, teacher, s.id, 'LumiTestBot', NOW));
    return { id: s.id, token: new URL(invite.url).searchParams.get('start')! };
  }

  async function linkedStudent(tg = KID) {
    const s = await invitedStudent();
    await hook(press(tg, `i:${s.token}`));
    return s.id;
  }

  async function linkTeacher() {
    const link = await run((sql) => createTeacherLink(sql, A.id, NOW));
    return hook(msg(TEACHER_TG, `/start ${new URL(link.url).searchParams.get('start')}`, 'ru'));
  }

  beforeAll(async () => {
    process.env.BOT_USERNAME = 'LumiTestBot';
    pool = createPool(DB_URL!, 3);
    await pool.query('DROP SCHEMA IF EXISTS learning CASCADE; DROP TABLE IF EXISTS public.lumi_migrations');
    execFileSync('node', ['scripts/migrate.mjs'], { env: { ...process.env, DATABASE_URL: DB_URL! }, stdio: 'pipe' });
  });
  afterAll(async () => pool?.end());
  beforeEach(async () => {
    await pool.query('TRUNCATE learning.teachers, learning.students, learning.requests, learning.telegram_updates CASCADE');
    await run(async (sql) => {
      await ensureTeacher(sql, A);
      await ensureTeacher(sql, B);
    });
  });

  it('webhook: wrong secret is 403, missing secret 503, a repeated update changes nothing', async () => {
    expect((await processWebhook(pool, 'wrong', SECRET, { update_id: 1 }, NOW, APP)).status).toBe(403);
    expect((await processWebhook(pool, null, SECRET, { update_id: 1 }, NOW, APP)).status).toBe(403);
    expect((await processWebhook(pool, SECRET, '', { update_id: 1 }, NOW, APP)).status).toBe(503);
    expect((await processWebhook(pool, SECRET, SECRET, { nope: 1 }, NOW, APP)).status).toBe(400);

    const s = await invitedStudent();
    const first = await hook(press(KID, `i:${s.token}`), NOW, 500);
    const again = await hook(press(KID, `i:${s.token}`), NOW, 500);
    expect(first.calls.map((c) => c.method)).toEqual(['answerCallbackQuery', 'editMessageText']);
    expect(again).toEqual({ status: 200, calls: [], duplicate: true });
    const { rows } = await pool.query('SELECT count(*)::int AS n FROM learning.telegram_updates');
    expect(rows[0].n).toBe(1);
  });

  it('invite: /start shows a confirmation without child data; the button binds once', async () => {
    const s = await invitedStudent();
    const preview = await hook(msg(KID, `/start ${s.token}`));
    expect(preview.status).toBe(200);
    expect(text(preview.calls[0])).not.toContain('Maksym');
    expect(text(preview.calls[0])).toContain('Підключити');
    expect(preview.calls[0]!.params.reply_markup).toEqual({ inline_keyboard: [[{ text: 'Підключити', callback_data: `i:${s.token}` }]] });
    // Opening the link alone binds nothing.
    expect((await run((sql) => students.getStudent(sql, A.id, s.id, NOW))).status).toBe('invited');

    const done = await hook(press(KID, `i:${s.token}`));
    expect(text(done.calls[1])).toContain('Готово');
    expect(done.calls[1]!.params.reply_markup).toEqual({ inline_keyboard: [[{ text: 'Відкрити Lumi', web_app: { url: `${APP}/learn/home` } }]] });
    const after = await run((sql) => students.getStudent(sql, A.id, s.id, NOW));
    expect(after).toMatchObject({ status: 'connected', linked: true });

    // The same account again: "already connected"; another account: refused, the link stays with the first.
    expect(text((await hook(press(KID, `i:${s.token}`))).calls[1])).toContain('уже підключено');
    expect(text((await hook(press(OTHER_KID, `i:${s.token}`))).calls[1])).toContain('вже використане');
    const { rows } = await pool.query('SELECT telegram_id FROM learning.students WHERE id = $1', [s.id]);
    expect(rows[0].telegram_id).toBe(String(KID));
    // A new invite for a connected student is refused (T1 rule) and the old one is spent.
    expect(await code(run((sql) => students.inviteStudent(sql, A.id, s.id, 'LumiTestBot', NOW)))).toBe('409 ALREADY_LINKED');
  });

  it('invite: the teacher is told in Telegram and the cabinet shows when the student connected', async () => {
    const bot = new FakeBot();
    await linkTeacher();
    const s = await invitedStudent();
    expect((await run((sql) => students.getStudent(sql, A.id, s.id, NOW))).linkedAt).toBeUndefined();
    await hook(press(KID, `i:${s.token}`));
    expect(await run((sql) => students.getStudent(sql, A.id, s.id, NOW))).toMatchObject({ status: 'connected', linkedAt: NOW.toISOString() });
    expect(await deliverDue(pool, bot, NOW, APP)).toMatchObject({ sent: 1 });
    const m = bot.calls.pop()!;
    expect(m.params.chat_id).toBe(String(TEACHER_TG));
    expect(text(m)).toContain('Maksym Koval');
    expect(text(m)).toContain('подключился');
    expect(m.params.reply_markup).toEqual({ inline_keyboard: [[{ text: 'Открыть кабинет', url: `${APP}/teacher/students/${s.id}` }]] });
    // Pressing the button again changes nothing and tells the teacher nothing new.
    await hook(press(KID, `i:${s.token}`));
    expect(await deliverDue(pool, bot, NOW, APP)).toMatchObject({ sent: 0 });
  });

  it('invite: expired, paused, unknown and second-profile cases are refused', async () => {
    const late = await invitedStudent();
    const later = new Date(NOW.getTime() + 25 * 3_600_000);
    expect(text((await hook(press(KID, `i:${late.token}`), later)).calls[1])).toContain('недійсне');

    const paused = await invitedStudent(A.id, 'Olena');
    await pool.query('UPDATE learning.students SET active = false WHERE id = $1', [paused.id]);
    expect(text((await hook(press(KID, `i:${paused.token}`))).calls[1])).toContain('на паузі');

    expect(text((await hook(msg(KID, `/start ${'x'.repeat(43)}`))).calls[0])).toContain('недійсне');
    expect(text((await hook(msg(KID, '/start not-a-token'))).calls[0])).toContain('недійсне');

    // One Telegram account cannot hold two student profiles.
    const first = await invitedStudent(A.id, 'Ivan');
    await hook(press(KID, `i:${first.token}`));
    const second = await invitedStudent(B.id, 'Petro');
    expect(text((await hook(press(KID, `i:${second.token}`))).calls[1])).toContain('іншого профілю');
  });

  it('ignores group chats and bots', async () => {
    const s = await invitedStudent();
    const group = await hook({ message: { message_id: 1, from: { id: KID }, chat: { id: -100, type: 'group' }, text: `/start ${s.token}` } });
    expect(group.calls).toEqual([]);
    const fromBot = await hook({ message: { message_id: 1, from: { id: KID, is_bot: true }, chat: { id: KID, type: 'private' }, text: '/start' } });
    expect(fromBot.calls).toEqual([]);
  });

  it('sign-in: initData → 60-minute session; pause and archive revoke it', async () => {
    const id = await linkedStudent();
    const initData = (user: number, at = NOW) => signInitData({ auth_date: String(Math.floor(at.getTime() / 1000)), user: JSON.stringify({ id: user, first_name: 'M' }) }, TOKEN);

    expect(await code(run((sql) => app.login(sql, { initData: initData(KID) }, '', NOW)))).toBe('503 BOT_NOT_CONFIGURED');
    expect(await code(run((sql) => app.login(sql, { initData: initData(OTHER_KID) }, TOKEN, NOW)))).toBe('403 NOT_LINKED');
    expect(await code(run((sql) => app.login(sql, { initData: initData(KID, new Date(NOW.getTime() - 10 * 60_000)) }, TOKEN, NOW)))).toBe('401 INIT_DATA_EXPIRED');
    expect(await code(run((sql) => app.login(sql, { initData: initData(KID) + 'x' }, TOKEN, NOW)))).toBe('401 INIT_DATA_INVALID');

    const session = await run((sql) => app.login(sql, { initData: initData(KID) }, TOKEN, NOW));
    expect(session.student).toMatchObject({ id, status: 'connected' });
    expect(session.expiresAt).toBe(new Date(NOW.getTime() + 3_600_000).toISOString());
    const { rows } = await pool.query('SELECT token_hash FROM learning.sessions');
    expect(rows).toHaveLength(1);
    expect(Buffer.from(rows[0].token_hash).toString()).not.toContain(session.token);

    const me = await run((sql) => app.authenticate(sql, `Bearer ${session.token}`, NOW));
    expect(me).toMatchObject({ id, teacherId: A.id });
    expect(await code(run((sql) => app.authenticate(sql, `Bearer ${session.token}`, new Date(NOW.getTime() + 61 * 60_000))))).toBe('401 UNAUTHORIZED');
    expect(await code(run((sql) => app.authenticate(sql, 'Bearer nope', NOW)))).toBe('401 UNAUTHORIZED');

    await run((sql) => students.setStatus(sql, A.id, id, { status: 'paused' }, NOW));
    expect(await code(run((sql) => app.authenticate(sql, `Bearer ${session.token}`, NOW)))).toBe('401 UNAUTHORIZED');
    expect(await code(run((sql) => app.login(sql, { initData: initData(KID) }, TOKEN, NOW)))).toBe('403 PROFILE_INACTIVE');
  });

  it('student home, progress and settings on real data', async () => {
    const id = await linkedStudent();
    const p = { id, teacherId: A.id, timezone: 'Europe/Kyiv', dailyLimit: 10 };
    const home = await run((sql) => app.home(sql, p, NOW));
    expect(home).toMatchObject({ due: 0, new: 0, target: 0, completedToday: 0, student: { id } });
    expect(home.stats.days).toHaveLength(30);
    expect(home.stats.days.at(-1)!.date).toBe('2026-12-20');
    const settings = { reminder: false, localTime: '18:30', quietStart: '22:00', quietEnd: '07:30', ui: 'ru' as const, theme: 'dark' as const, autoplay: true, hideExample: false };
    expect(await run((sql) => app.putSettings(sql, p, settings))).toEqual(settings);
    expect((await run((sql) => app.me(sql, p, NOW))).profile.ui).toBe('ru');
    expect(await code(run((sql) => app.putSettings(sql, p, { ...settings, localTime: '25:00' })))).toBe('422 VALIDATION');
    expect(await code(run((sql) => app.stats(sql, p, 0, NOW)))).toBe('422 VALIDATION');
  });

  it('question → teacher Telegram with an Answer button → reply → student notified without text', async () => {
    const bot = new FakeBot();
    const id = await linkedStudent();
    const p = { id, teacherId: A.id };

    // Teacher not linked yet: the notifications (student connected, the question) are skipped, not retried forever.
    await run((sql) => threads.createThread(sql, p, { category: 'grammar', payload: { text: 'Why "has gone"?', fileIds: [] } }, NOW));
    expect(await deliverDue(pool, bot, NOW, APP)).toMatchObject({ sent: 0, skipped: 2 });

    expect(text((await linkTeacher()).calls[0])).toContain('Готово');
    const st = await run((sql) => telegramStatus(sql, A.id, bot, APP));
    expect(st).toMatchObject({ linked: true, botUsername: 'LumiTestBot', webhook: { ok: true } });

    const thread = await run((sql) => threads.createThread(sql, p, { category: 'vocabulary', payload: { text: 'What is "brave"?', fileIds: [] } }, NOW));
    expect(await deliverDue(pool, bot, NOW, APP)).toMatchObject({ sent: 1 });
    const q = bot.calls.pop()!;
    expect(q.params.chat_id).toBe(String(TEACHER_TG));
    expect(text(q)).toContain('Maksym K.');
    expect(text(q)).toContain('What is "brave"?');
    expect(q.params.reply_markup).toEqual({
      inline_keyboard: [[{ text: 'Ответить', callback_data: `r:${thread.id}` }], [{ text: 'Открыть кабинет', url: `${APP}/teacher/messages?thread=${thread.id}` }]],
    });

    // A stranger pressing the same button gets nothing.
    const stranger = await hook(press(OTHER_KID, `r:${thread.id}`));
    expect(stranger.calls).toHaveLength(1);
    expect(stranger.calls[0]!.params.show_alert).toBe(true);

    // Text without pressing Answer is not sent anywhere.
    expect(text((await hook(msg(TEACHER_TG, 'hello'))).calls[0])).toContain('нажми «Ответить»');

    const prompt = await hook(press(TEACHER_TG, `r:${thread.id}`));
    expect(text(prompt.calls[1])).toContain('Maksym');
    expect(prompt.calls[1]!.params.reply_markup).toMatchObject({ force_reply: true });
    const sent = await hook(msg(TEACHER_TG, 'Brave = смелый'), LATER);
    expect(text(sent.calls[0])).toBe('Ответ отправлен.');
    // The pending answer is used once.
    expect(text((await hook(msg(TEACHER_TG, 'one more'))).calls[0])).toContain('нажми «Ответить»');

    const list = await run((sql) => threads.studentThreads(sql, id, {}));
    expect(list[0]!.messages.map((m) => [m.author, m.payload.text])).toEqual([
      ['student', 'What is "brave"?'],
      ['teacher', 'Brave = смелый'],
    ]);

    expect(await deliverDue(pool, bot, LATER, APP)).toMatchObject({ sent: 1 });
    const n = bot.calls.pop()!;
    expect(n.params.chat_id).toBe(String(KID));
    expect(text(n)).toBe('Вчитель відповів на твоє питання.');
    expect(text(n)).not.toContain('смелый');
    expect(n.params.reply_markup).toEqual({ inline_keyboard: [[{ text: 'Відкрити Lumi', web_app: { url: `${APP}/learn/questions/${thread.id}` } }]] });
  });

  it('teacher threads are isolated and answers from the cabinet notify the student', async () => {
    const id = await linkedStudent();
    const thread = await run((sql) => threads.createThread(sql, { id, teacherId: A.id }, { category: 'other', payload: { text: 'Hi', fileIds: [] } }, NOW));
    expect(await run((sql) => threads.teacherThreads(sql, B.id, {}))).toEqual([]);
    expect(await code(run((sql) => threads.teacherReply(sql, B.id, thread.id, { text: 'x', fileIds: [] }, NOW)))).toBe('404 NOT_FOUND');
    expect(await code(run((sql) => threads.teacherThreads(sql, A.id, { studentId: 'nope' })))).toBe('404 NOT_FOUND');
    expect(await code(run((sql) => threads.teacherReply(sql, A.id, thread.id, { text: '  ', fileIds: [] }, NOW)))).toBe('422 EMPTY');
    expect(await code(run((sql) => threads.teacherReply(sql, A.id, thread.id, { text: 'x', fileIds: ['11111111-1111-4111-8111-111111111111'] }, NOW)))).toBe('404 NOT_FOUND');
    expect(await code(run((sql) => threads.createThread(sql, { id, teacherId: A.id }, { category: 'word', payload: { text: 'x', fileIds: [] } }, NOW)))).toBe('422 VALIDATION');
    expect(
      await code(run((sql) => threads.createThread(sql, { id, teacherId: A.id }, { category: 'vocabulary', context: { kind: 'word', id: thread.id }, payload: { text: 'x', fileIds: [] } }, NOW))),
    ).toBe('404 NOT_FOUND');

    await run((sql) => threads.teacherReply(sql, A.id, thread.id, { text: 'Hello!', fileIds: [] }, LATER));
    const [t] = await run((sql) => threads.teacherThreads(sql, A.id, { studentId: id }));
    expect(t!.messages.at(-1)).toMatchObject({ author: 'teacher', payload: { text: 'Hello!' } });
    const { rows } = await pool.query(`SELECT event->>'kind' AS kind, student_id FROM learning.outbox WHERE student_id IS NOT NULL`);
    expect(rows).toEqual([{ kind: 'answer', student_id: id }]);
  });

  it('outbox: quiet hours postpone, failures back off, a blocked bot is not retried', async () => {
    const bot = new FakeBot();
    const id = await linkedStudent();
    const thread = await run((sql) => threads.createThread(sql, { id, teacherId: A.id }, { category: 'other', payload: { text: 'Hi', fileIds: [] } }, NOW));
    await pool.query('DELETE FROM learning.outbox');
    const night = new Date('2026-12-20T20:30:00Z'); // 22:30 Kyiv
    await run((sql) => threads.teacherReply(sql, A.id, thread.id, { text: 'Late answer', fileIds: [] }, night));
    expect(await deliverDue(pool, bot, night, APP)).toMatchObject({ postponed: 1 });
    const { rows } = await pool.query('SELECT run_at FROM learning.outbox');
    expect(rows[0].run_at.toISOString()).toBe('2026-12-21T06:00:00.000Z');

    const morning = new Date('2026-12-21T06:00:00Z');
    bot.fail = new Error('network down');
    expect(await deliverDue(pool, bot, morning, APP)).toMatchObject({ failed: 1 });
    // Not due again until the backoff passes.
    expect(await deliverDue(pool, bot, morning, APP)).toMatchObject({ failed: 0, sent: 0 });
    bot.fail = new TelegramError(403, 'Forbidden: bot was blocked by the user');
    expect(await deliverDue(pool, bot, new Date(morning.getTime() + 60_000), APP)).toMatchObject({ skipped: 1 });
    const after = await pool.query('SELECT attempts, sent_at IS NOT NULL AS done, skipped FROM learning.outbox');
    expect(after.rows[0]).toMatchObject({ attempts: 1, done: true });
    expect(after.rows[0].skipped).toContain('blocked');
  });

  it('reminders: planned at local time once per day, skipped with nothing to practise or when paused', async () => {
    const bot = new FakeBot();
    const id = await linkedStudent();
    await linkedStudentNoReminder();
    // Only reminders are looked at here; «student connected» notices are tested above.
    await pool.query(`DELETE FROM learning.outbox WHERE event->>'kind' = 'student_linked'`);
    const planned = await run((sql) => planReminders(sql, NOW));
    expect(planned).toBe(2); // today 17:00 and tomorrow 17:00 for the student with reminders on
    expect(await run((sql) => planReminders(sql, NOW))).toBe(0);
    const { rows } = await pool.query(`SELECT dedup, run_at FROM learning.outbox WHERE event->>'kind' = 'reminder' ORDER BY run_at`);
    expect(rows.map((r) => [r.dedup, r.run_at.toISOString()])).toEqual([
      [`reminder/${id}/2026-12-20`, '2026-12-20T15:00:00.000Z'],
      [`reminder/${id}/2026-12-21`, '2026-12-21T15:00:00.000Z'],
    ]);

    // A changed reminder time moves the unsent reminder.
    await pool.query(`UPDATE learning.students SET settings = settings || '{"localTime":"18:00"}' WHERE id = $1`, [id]);
    expect(await run((sql) => planReminders(sql, NOW))).toBe(2);

    const at = new Date('2026-12-20T16:00:00Z');
    expect(await deliverDue(pool, bot, at, APP)).toMatchObject({ skipped: 1 }); // no words yet
    await pool.query(`INSERT INTO learning.words(student_id, normalized, content, source) VALUES ($1, 'brave', '{}', 'teacher'), ($1, 'calm', '{}', 'teacher')`, [id]);
    await pool.query(`UPDATE learning.outbox SET sent_at = NULL, skipped = NULL WHERE dedup = $1`, [`reminder/${id}/2026-12-20`]);
    expect(await deliverDue(pool, bot, at, APP)).toMatchObject({ sent: 1 });
    expect(text(bot.calls.pop())).toBe('Час повторити слова: 2 картки чекають на тебе.');

    await run((sql) => students.setStatus(sql, A.id, id, { status: 'paused' }, NOW));
    const tomorrow = new Date('2026-12-21T16:00:00Z');
    expect(await deliverDue(pool, bot, tomorrow, APP)).toMatchObject({ skipped: 1, sent: 0 });
    expect(await run((sql) => planReminders(sql, tomorrow))).toBe(0);

    async function linkedStudentNoReminder() {
      const s = await invitedStudent(B.id, 'Quiet');
      await hook(press(OTHER_KID, `i:${s.token}`));
      await pool.query(`UPDATE learning.students SET settings = settings || '{"reminder":false}' WHERE id = $1`, [s.id]);
    }
  });

  it('teacher link: one-time, 30 minutes, not for a student account', async () => {
    const link = await run((sql) => createTeacherLink(sql, A.id, NOW));
    const param = new URL(link.url).searchParams.get('start')!;
    expect(link.url).toMatch(/^https:\/\/t\.me\/LumiTestBot\?start=tch_/);
    await linkedStudent();
    expect(text((await hook(msg(KID, `/start ${param}`, 'ru'))).calls[0])).toContain('профилю ученика');
    expect(text((await hook(msg(TEACHER_TG, `/start ${param}`, 'ru'), new Date(NOW.getTime() + 31 * 60_000))).calls[0])).toContain('недействительна');
    expect(text((await hook(msg(TEACHER_TG, `/start ${param}`, 'ru'))).calls[0])).toContain('Готово');
    expect(text((await hook(msg(TEACHER_TG, `/start ${param}`, 'ru'))).calls[0])).toContain('недействительна');
    expect(text((await hook(msg(TEACHER_TG, '/start', 'ru'))).calls[0])).toContain('кабинету преподавателя');
  });
});
