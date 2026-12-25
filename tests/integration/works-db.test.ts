/**
 * Stage T4 against a real PostgreSQL: private files, lessons with publication, assignments of every
 * kind with per-student statuses, the review queue and notifications. Run with TEST_DATABASE_URL
 * pointing at a disposable database.
 */
import { execFileSync } from 'node:child_process';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { Content, DeckInput, Profile, Term } from '@/client/types';
import { createPool, tx, type Sql } from '@/server/db';
import { deliverDue } from '@/server/outbox';
import * as decks from '@/server/services/decks';
import * as files from '@/server/services/files';
import * as groups from '@/server/services/groups';
import * as lessons from '@/server/services/lessons';
import * as practice from '@/server/services/practice';
import * as app from '@/server/services/student-app';
import * as students from '@/server/services/students';
import { ensureTeacher } from '@/server/services/teachers';
import * as threads from '@/server/services/threads';
import * as works from '@/server/services/works';
import { databaseStore, setStore } from '@/server/storage';
import type { Bot } from '@/server/telegram/api';
import type { BotCall } from '@/server/telegram/updates';

const DB_URL = process.env.TEST_DATABASE_URL;
const A = { id: '11111111-1111-4111-8111-111111111111', email: 'anna.teacher@example.com' };
const B = { id: '22222222-2222-4222-8222-222222222222', email: 'boris.teacher@example.com' };
const NOW = new Date('2026-12-20T10:00:00Z'); // 12:00 in Kyiv, outside quiet hours
const at = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);
const APP = 'https://lumi.example';
const TEACHER_TG = 990001;

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
const OGG = Buffer.from('OggS\u0000\u0002audio-bytes');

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
const term = (en: string, translation: string): Term => ({ en, translation, examples: [] });
const content = (extra: Partial<Content> = {}): Content => ({ title: 'Present Perfect', date: '2026-12-20', blocks: [{ kind: 'summary', text: 'We talked about pets.' }], terms: [], fileIds: [], ...extra });

class FakeBot implements Bot {
  calls: BotCall[] = [];
  async call<T>(method: string, params: Record<string, unknown>): Promise<T> {
    this.calls.push({ method, params });
    return true as T;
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

describe.skipIf(!DB_URL)('Lessons, assignments and files on PostgreSQL', () => {
  let pool: pg.Pool;
  const run = <T>(fn: (sql: Sql) => Promise<T>) => tx(fn, pool);
  const teacherA: files.Actor = { role: 'teacher', teacherId: A.id };

  async function student(name: string, tg: number | null, extra: Partial<Profile> = {}, teacher = A.id) {
    const s = await run((sql) => students.createStudent(sql, teacher, profile(name, extra), NOW));
    if (tg !== null) await pool.query('UPDATE learning.students SET telegram_id = $2 WHERE id = $1', [s.id, tg]);
    return { id: s.id, teacherId: teacher, timezone: 'Europe/Kyiv', dailyLimit: extra.dailyLimit ?? 10 };
  }
  const actorOf = (s: { id: string; teacherId: string }): files.Actor => ({ role: 'student', studentId: s.id, teacherId: s.teacherId });

  /** POST /files, the bytes arrive (as through /api/files/{id}), then /complete. */
  async function upload(actor: files.Actor, name: string, mime: string, data: Buffer, complete = true): Promise<string> {
    const up = await run((sql) => files.createUpload(sql, actor, { name, mime, bytes: data.length }, NOW));
    expect(up.putUrl).toMatch(new RegExp(`^/api/files/${up.id}\\?t=`));
    await pool.query('INSERT INTO learning.file_blobs(file_id, data) VALUES ($1, $2)', [up.id, data]);
    if (complete) await run((sql) => files.completeUpload(sql, actor, up.id));
    return up.id;
  }

  async function outbox(): Promise<{ dedup: string; run_at: Date; event: { kind: string }; sent_at: Date | null }[]> {
    return (await pool.query('SELECT dedup, run_at, event, sent_at FROM learning.outbox ORDER BY run_at, dedup')).rows;
  }

  beforeAll(async () => {
    setStore(databaseStore);
    pool = createPool(DB_URL!, 3);
    await pool.query('DROP SCHEMA IF EXISTS learning CASCADE; DROP TABLE IF EXISTS public.lumi_migrations');
    execFileSync('node', ['scripts/migrate.mjs'], { env: { ...process.env, DATABASE_URL: DB_URL! }, stdio: 'pipe' });
  });
  afterAll(async () => {
    setStore(null);
    await pool?.end();
  });
  beforeEach(async () => {
    await pool.query('TRUNCATE learning.teachers, learning.students, learning.requests, learning.outbox CASCADE');
    await run(async (sql) => {
      await ensureTeacher(sql, A);
      await ensureTeacher(sql, B);
    });
    await pool.query('UPDATE learning.teachers SET telegram_id = $2 WHERE id = $1', [A.id, TEACHER_TG]);
  });

  it('files: type and size are checked, a student sees a teacher file only through something addressed to them', async () => {
    const kid = await student('Maks', 501);
    const other = await student('Olia', 502);
    expect(await code(run((sql) => files.createUpload(sql, teacherA, { name: 'x.exe', mime: 'application/x-msdownload', bytes: 10 }, NOW)))).toBe('422 FILE_TYPE');
    expect(await code(run((sql) => files.createUpload(sql, teacherA, { name: 'big.pdf', mime: 'application/pdf', bytes: 50 * 1024 * 1024 }, NOW)))).toBe('422 FILE_SIZE');

    // Declared PDF, arrived PNG: refused.
    const fake = await upload(teacherA, 'notes.pdf', 'application/pdf', PNG, false);
    expect(await code(run((sql) => files.completeUpload(sql, teacherA, fake)))).toBe('422 FILE_TYPE');
    // Not uploaded yet.
    const empty = await run((sql) => files.createUpload(sql, teacherA, { name: 'a.png', mime: 'image/png', bytes: PNG.length }, NOW));
    expect(await code(run((sql) => files.completeUpload(sql, teacherA, empty.id)))).toBe('422 UPLOAD_MISSING');

    const sheet = await upload(teacherA, 'C:\\docs\\sheet.png', 'image/png', PNG);
    const url = await run((sql) => files.fileUrl(sql, teacherA, sheet, NOW));
    expect(url).toMatchObject({ name: 'sheet.png', mime: 'image/png' });
    expect(url.url).toMatch(/^\/api\/files\//);
    expect(await code(run((sql) => files.fileUrl(sql, { role: 'teacher', teacherId: B.id }, sheet, NOW)))).toBe('404 NOT_FOUND');
    expect(await code(run((sql) => files.fileUrl(sql, actorOf(kid), sheet, NOW)))).toBe('404 NOT_FOUND');
    // Students cannot attach the teacher's file, and the other teacher cannot attach it either.
    expect(await code(run((sql) => files.checkAttachments(sql, actorOf(kid), [sheet])))).toBe('404 NOT_FOUND');
    expect(await code(run((sql) => files.checkAttachments(sql, { role: 'teacher', teacherId: B.id }, [sheet])))).toBe('404 NOT_FOUND');

    // Attached to an assignment for Maks: Maks can open it, Olia cannot.
    await run((sql) => works.createWork(sql, A.id, { kind: 'text', title: 'Essay', instructions: 'Write 5 sentences.', fileIds: [sheet], studentIds: [kid.id], groupIds: [] }, NOW));
    expect((await run((sql) => files.fileUrl(sql, actorOf(kid), sheet, NOW))).name).toBe('sheet.png');
    expect(await code(run((sql) => files.fileUrl(sql, actorOf(other), sheet, NOW)))).toBe('404 NOT_FOUND');

    // A student's own upload: theirs and their teacher's, nobody else's.
    const voice = await upload(actorOf(kid), 'voice.ogg', 'audio/ogg', OGG);
    expect((await run((sql) => files.fileUrl(sql, actorOf(kid), voice, NOW))).mime).toBe('audio/ogg');
    expect((await run((sql) => files.fileUrl(sql, teacherA, voice, NOW))).mime).toBe('audio/ogg');
    expect(await code(run((sql) => files.fileUrl(sql, actorOf(other), voice, NOW)))).toBe('404 NOT_FOUND');
    expect(await code(run((sql) => files.fileUrl(sql, { role: 'teacher', teacherId: B.id }, voice, NOW)))).toBe('404 NOT_FOUND');

    // Questions now carry files.
    const q = await run((sql) => threads.createThread(sql, kid, { category: 'homework', payload: { text: 'Is this right?', fileIds: [voice] } }, NOW));
    expect(q.messages[0]!.payload.fileIds).toEqual([voice]);
    const reply = await upload(teacherA, 'answer.png', 'image/png', PNG);
    await run((sql) => threads.teacherReply(sql, A.id, q.id, { fileIds: [reply] }, NOW));
    expect((await run((sql) => files.fileUrl(sql, actorOf(kid), reply, NOW))).name).toBe('answer.png');

    // Pending uploads older than a day are cleaned up.
    expect(await run((sql) => files.cleanupFiles(sql, at(25 * 60)))).toBe(2);
  });

  it('lessons: draft, versions, publication with words and one message per student, fixed recipients', async () => {
    const maks = await student('Maks', 501);
    const olia = await student('Olia', 502);
    const ru = await student('Ivan', 503, { native: 'ru' });
    // Maks already knows "feed" and has progress on it.
    await pool.query(`INSERT INTO learning.words(student_id, normalized, sense, content, source, stage) VALUES ($1, 'feed', '', $2, 'teacher', 3)`, [maks.id, term('feed', 'годувати')]);

    const draft = await run((sql) => lessons.createLesson(sql, A.id, { studentIds: [], content: content({ title: '' }) }, NOW));
    expect(draft).toMatchObject({ version: 1, draft: { studentIds: [] } });
    expect(draft.publishedVersion).toBeUndefined();
    expect(await code(run((sql) => lessons.publishLesson(sql, A.id, draft.id, { version: 1 }, NOW)))).toBe('422 VALIDATION');
    expect(await code(run((sql) => lessons.updateLesson(sql, A.id, draft.id, 7, { studentIds: [], content: content() }, NOW)))).toBe('409 STALE_DRAFT');
    expect(await code(run((sql) => lessons.updateLesson(sql, A.id, draft.id, 1, { studentIds: [], content: { ...content(), homework: { title: 'x', description: 'y', fileIds: [] } } }, NOW)))).toBe(
      '422 VALIDATION',
    );
    const words = [term('feed', 'годувати'), term('walk', 'вигулювати'), term('cage', 'клітка')];
    let v2 = await run((sql) => lessons.updateLesson(sql, A.id, draft.id, 1, { studentIds: [maks.id, olia.id], content: content({ terms: words }) }, NOW));
    expect(v2.version).toBe(2);
    expect(await code(run((sql) => lessons.publishLesson(sql, A.id, draft.id, { version: 1 }, NOW)))).toBe('409 STALE_DRAFT');
    expect(await code(run((sql) => lessons.getLesson(sql, B.id, draft.id)))).toBe('404 NOT_FOUND');

    // Nobody sees a draft.
    expect(await run((sql) => lessons.studentLessons(sql, maks.id, {}, NOW))).toEqual([]);

    v2 = await run((sql) => lessons.publishLesson(sql, A.id, draft.id, { version: 2 }, NOW));
    expect(v2).toMatchObject({ version: 2, publishedVersion: 2, publishedAt: NOW.toISOString() });
    // Publishing the same version again changes nothing.
    await run((sql) => lessons.publishLesson(sql, A.id, draft.id, { version: 2 }, NOW));

    const mine = await run((sql) => lessons.studentLesson(sql, maks.id, draft.id, NOW));
    expect(mine.content.terms.map((t) => t.en)).toEqual(['feed', 'walk', 'cage']);
    expect(mine.wordIds).toHaveLength(3);
    const feed = await pool.query(`SELECT stage FROM learning.words WHERE student_id = $1 AND normalized = 'feed'`, [maks.id]);
    expect(feed.rows[0].stage).toBe(3);
    expect(await code(run((sql) => lessons.studentLesson(sql, ru.id, draft.id, NOW)))).toBe('404 NOT_FOUND');
    expect((await run((sql) => app.home(sql, maks, NOW))).latest?.id).toBe(draft.id);

    // A correction: words are relinked, nobody gets a second message, recipients cannot change.
    const v3 = await run((sql) => lessons.updateLesson(sql, A.id, draft.id, 2, { studentIds: [maks.id, olia.id], content: content({ terms: words.slice(0, 2) }) }, NOW));
    await run((sql) => lessons.publishLesson(sql, A.id, draft.id, { version: v3.version }, at(5)));
    expect((await run((sql) => lessons.studentLesson(sql, olia.id, draft.id, at(5)))).wordIds).toHaveLength(2);
    // "cage" stays in Olia's dictionary.
    expect((await pool.query(`SELECT 1 FROM learning.words WHERE student_id = $1 AND normalized = 'cage'`, [olia.id])).rowCount).toBe(1);
    expect(await code(run((sql) => lessons.updateLesson(sql, A.id, draft.id, 3, { studentIds: [maks.id], content: content() }, NOW)))).toBe('409 RECIPIENTS_LOCKED');
    expect((await outbox()).filter((o) => o.event.kind === 'lesson').map((o) => o.dedup)).toEqual([`lesson/${draft.id}/${maks.id}`, `lesson/${draft.id}/${olia.id}`].sort());

    // Mixed translation languages need separate lessons.
    const mixed = await run((sql) => lessons.createLesson(sql, A.id, { studentIds: [maks.id, ru.id], content: content() }, NOW));
    expect(await code(run((sql) => lessons.publishLesson(sql, A.id, mixed.id, { version: 1 }, NOW)))).toBe('422 MIXED_LANGUAGES');

    const bot = new FakeBot();
    await deliverDue(pool, bot, NOW, APP);
    const texts = bot.calls.map((c) => String(c.params.text));
    expect(texts.filter((t) => t === 'Вчитель додав матеріали уроку.')).toHaveLength(2);
    expect(JSON.stringify(bot.calls)).not.toContain('Present Perfect');
    expect(JSON.stringify(bot.calls)).toContain(`/learn/lessons/${draft.id}`);
  });

  it('two assignments in one lesson: one accepted automatically, the other returned and resubmitted; every attempt stays', async () => {
    const kid = await student('Maks', 501);
    const set: DeckInput = { title: 'Pets', native: 'uk', items: [{ term: term('feed', 'годувати') }, { term: term('walk', 'вигулювати') }] };
    const deck = await run((sql) => decks.createDeck(sql, A.id, set, NOW));
    const lesson = await run((sql) => lessons.createLesson(sql, A.id, { studentIds: [kid.id], content: content() }, NOW));
    await run((sql) => lessons.publishLesson(sql, A.id, lesson.id, { version: 1 }, NOW));

    const cardsWork = await run((sql) =>
      works.createWork(sql, A.id, { kind: 'cards', title: 'Learn the pets', deckId: deck.id, lessonId: lesson.id, fileIds: [], studentIds: [kid.id], groupIds: [], dueAt: at(3 * 24 * 60).toISOString() }, NOW),
    );
    const essay = await run((sql) =>
      works.createWork(sql, A.id, { kind: 'text', title: 'My pet', instructions: 'Write about your pet.', lessonId: lesson.id, fileIds: [], studentIds: [kid.id], groupIds: [], dueAt: at(2 * 24 * 60).toISOString() }, NOW),
    );
    expect(cardsWork).toMatchObject({ kind: 'cards', deckTitle: 'Pets', lessonTitle: 'Present Perfect', toReview: 0 });
    expect(cardsWork.students[0]).toMatchObject({ name: 'Maks', status: 'assigned', practiced: 0, total: 2, attempts: 0 });
    expect((await run((sql) => lessons.studentLesson(sql, kid.id, lesson.id, NOW))).assignmentIds).toHaveLength(2);
    expect(await code(run((sql) => works.getWork(sql, B.id, essay.id, NOW)))).toBe('404 NOT_FOUND');

    // Viewing is recorded; the set is practised in the app and accepted when every card was answered.
    const list = await run((sql) => works.studentAssignments(sql, kid.id, {}, NOW));
    const cardsRow = list.find((a) => a.kind === 'cards')!;
    const essayRow = list.find((a) => a.kind === 'text')!;
    expect(cardsRow).toMatchObject({ status: 'assigned', lessonId: lesson.id, deckId: cardsWork.deckAssignmentId, total: 2 });
    await run((sql) => works.openAssignment(sql, kid.id, essayRow.id, at(1)));
    await run((sql) => works.openAssignment(sql, kid.id, essayRow.id, at(9)));
    expect((await run((sql) => works.studentAssignment(sql, kid.id, essayRow.id, at(10)))).openedAt).toBe(at(1).toISOString());
    expect(await code(run((sql) => works.submit(sql, kid, cardsRow.id, { text: 'done', fileIds: [] }, NOW)))).toBe('409 AUTO_CHECKED');

    let p = await run((sql) => practice.startPractice(sql, kid, { mode: 'cards', scope: 'custom', direction: 'en', deckId: cardsWork.deckAssignmentId }, at(2)));
    p = (await run((sql) => practice.answer(sql, kid, p.id, { position: 0, rating: 'good', seconds: 3 }, at(2)))).practice;
    expect((await run((sql) => works.getWork(sql, A.id, cardsWork.id, at(3)))).students[0]).toMatchObject({ status: 'in_progress', practiced: 1 });
    await run((sql) => practice.answer(sql, kid, p.id, { position: 1, rating: 'easy', seconds: 3 }, at(3)));
    expect((await run((sql) => works.studentAssignment(sql, kid.id, cardsRow.id, at(4)))).state).toBe('checked');
    expect((await run((sql) => works.getWork(sql, A.id, cardsWork.id, at(4)))).students[0]!.status).toBe('accepted');

    // The written work: first attempt, returned with a comment, second attempt, accepted.
    expect(await code(run((sql) => works.submit(sql, kid, essayRow.id, { text: ' ', fileIds: [] }, at(5))))).toBe('422 EMPTY');
    const first = await run((sql) => works.submit(sql, kid, essayRow.id, { text: 'My cat is sleep.', fileIds: [] }, at(5)));
    expect(first.attempt).toBe(1);
    expect(await code(run((sql) => works.submit(sql, kid, essayRow.id, { text: 'again', fileIds: [] }, at(6))))).toBe('409 ALREADY_SUBMITTED');
    const queue = await run((sql) => works.teacherAssignments(sql, A.id, { state: 'submitted' }, at(6)));
    expect(queue.map((a) => a.id)).toEqual([essayRow.id]);
    expect((await run((sql) => works.listWorks(sql, A.id, {}, at(6)))).find((w) => w.id === essay.id)!.toReview).toBe(1);
    expect(await code(run((sql) => works.review(sql, A.id, first.id, { decision: 'returned' }, at(7))))).toBe('422 VALIDATION');
    expect(await code(run((sql) => works.review(sql, B.id, first.id, { decision: 'checked' }, at(7))))).toBe('404 NOT_FOUND');
    await run((sql) => works.review(sql, A.id, first.id, { decision: 'returned', comment: 'Check the verb: "is sleeping".' }, at(7)));
    expect((await run((sql) => works.studentAssignment(sql, kid.id, essayRow.id, at(8)))).status).toBe('returned');
    const second = await run((sql) => works.submit(sql, kid, essayRow.id, { text: 'My cat is sleeping.', fileIds: [] }, at(9)));
    expect(second.attempt).toBe(2);
    expect(await code(run((sql) => works.review(sql, A.id, first.id, { decision: 'checked' }, at(10))))).toBe('409 NOT_REVIEWABLE');
    await run((sql) => works.review(sql, A.id, second.id, { decision: 'checked', grade: '5' }, at(10)));
    const done = await run((sql) => works.teacherAssignments(sql, A.id, { lessonId: lesson.id }, at(11)));
    expect(done.map((a) => a.status).sort()).toEqual(['accepted', 'accepted']);
    const history = done.find((a) => a.id === essayRow.id)!.submissions;
    expect(history.map((s) => [s.attempt, s.review?.decision])).toEqual([
      [1, 'returned'],
      [2, 'checked'],
    ]);
    expect((await run((sql) => app.stats(sql, kid, 30, at(11)))).homeworkDone).toBe(2);

    // Notifications: the student gets no comment text, the teacher gets "submitted" with a review link.
    const bot = new FakeBot();
    await deliverDue(pool, bot, at(12), APP);
    const sent = JSON.stringify(bot.calls);
    expect(sent).not.toContain('is sleeping');
    const toTeacher = bot.calls.filter((c) => c.params.chat_id === String(TEACHER_TG));
    // Both submissions were reviewed before delivery: the teacher is not pinged about finished work.
    expect(toTeacher).toHaveLength(0);
    const toKid = bot.calls.filter((c) => c.params.chat_id === '501').map((c) => String(c.params.text));
    expect(toKid).toContain('У тебе нове завдання.');
    expect(toKid).toContain('Вчитель повернув роботу на доопрацювання. Подивись коментар у застосунку.');
    expect(toKid).toContain('Вчитель перевірив твою роботу.');
  });

  it('statuses, overdue, deferred opening, due reminders, kinds that need a recording or a photo, withdrawal', async () => {
    const maks = await student('Maks', 501);
    const olia = await student('Olia', 502);
    const g = await run((sql) => groups.createGroup(sql, A.id, { name: 'Group A', studentIds: [maks.id, olia.id] }, NOW));

    // An audio task for the group, opening tomorrow at 09:00 UTC, due in three days.
    const opens = at(23 * 60);
    const due = at(3 * 24 * 60);
    const audio = await run((sql) =>
      works.createWork(sql, A.id, { kind: 'audio', title: 'Read aloud', instructions: 'Read the text and record it.', fileIds: [], studentIds: [], groupIds: [g.id], opensAt: opens.toISOString(), dueAt: due.toISOString() }, NOW),
    );
    expect(audio.students.map((s) => s.status)).toEqual(['assigned', 'assigned']);
    expect(await run((sql) => works.studentAssignments(sql, maks.id, {}, NOW))).toEqual([]);
    const planned = (await outbox()).filter((o) => o.dedup.startsWith('work/') || o.dedup.startsWith('due/'));
    expect(planned.filter((o) => o.dedup.startsWith('work/')).every((o) => o.run_at.getTime() === opens.getTime())).toBe(true);
    expect(planned.filter((o) => o.dedup.startsWith('due/')).every((o) => o.run_at.getTime() === due.getTime() - 24 * 3_600_000)).toBe(true);
    const bot = new FakeBot();
    await deliverDue(pool, bot, NOW, APP);
    expect(bot.calls).toHaveLength(0);

    const row = (await run((sql) => works.studentAssignments(sql, maks.id, {}, at(24 * 60))))[0]!;
    expect(row).toMatchObject({ kind: 'audio', status: 'assigned', overdue: false });
    expect(await code(run((sql) => works.submit(sql, maks, row.id, { text: 'I read it', fileIds: [] }, at(24 * 60))))).toBe('422 AUDIO_REQUIRED');
    const rec = await upload(actorOf(maks), 'rec.ogg', 'audio/ogg', OGG);
    await run((sql) => works.submit(sql, maks, row.id, { fileIds: [rec] }, at(24 * 60)));

    // The teacher gets the submission in Telegram with a link to the review queue.
    await deliverDue(pool, bot, at(24 * 60 + 1), APP);
    const toTeacher = bot.calls.find((c) => c.params.chat_id === String(TEACHER_TG))!;
    expect(String(toTeacher.params.text)).toBe('Maks сдал(а) работу «Read aloud».');
    expect(JSON.stringify(toTeacher.params.reply_markup)).toContain(`/teacher/assignments?review=${row.id}`);

    // Olia did nothing: the due reminder goes to her only; after the due date she is overdue.
    await deliverDue(pool, bot, at(2 * 24 * 60 + 1), APP);
    const reminders = bot.calls.filter((c) => c.params.text === 'Завтра термін здачі завдання.');
    expect(reminders.map((c) => c.params.chat_id)).toEqual(['502']);
    const later = await run((sql) => works.getWork(sql, A.id, audio.id, at(4 * 24 * 60)));
    expect(later.students.map((s) => [s.name, s.status, s.overdue])).toEqual([
      ['Maks', 'submitted', false],
      ['Olia', 'assigned', true],
    ]);

    // A photo task needs an image or a PDF.
    const photo = await run((sql) => works.createWork(sql, A.id, { kind: 'file', title: 'Workbook p. 12', instructions: 'Photo of exercise 3.', fileIds: [], studentIds: [maks.id], groupIds: [] }, NOW));
    const photoRow = (await run((sql) => works.teacherAssignments(sql, A.id, { workId: photo.id }, NOW)))[0]!;
    expect(await code(run((sql) => works.submit(sql, maks, photoRow.id, { fileIds: [rec] }, NOW)))).toBe('422 FILE_REQUIRED');
    const pic = await upload(actorOf(maks), 'ex3.png', 'image/png', PNG);
    await run((sql) => works.submit(sql, maks, photoRow.id, { fileIds: [pic] }, NOW));

    // Editing the text and due date updates every copy; the reminder moves with it.
    await run((sql) => works.updateWork(sql, A.id, audio.id, { title: 'Read aloud, part 1', instructions: 'Read the first paragraph.', fileIds: [], dueAt: at(5 * 24 * 60).toISOString() }, at(24 * 60)));
    const oliaRow = (await run((sql) => works.studentAssignments(sql, olia.id, {}, at(24 * 60))))[0]!;
    expect(oliaRow.task).toMatchObject({ title: 'Read aloud, part 1', description: 'Read the first paragraph.', dueAt: at(5 * 24 * 60).toISOString() });

    // Withdrawal hides untouched copies; Maks's submitted attempt stays in history.
    await run((sql) => works.revokeWork(sql, A.id, audio.id, at(24 * 60)));
    expect(await run((sql) => works.studentAssignments(sql, olia.id, {}, at(24 * 60)))).toEqual([]);
    expect((await run((sql) => works.studentAssignments(sql, maks.id, {}, at(24 * 60)))).map((a) => a.task.title)).toContain('Read aloud, part 1');
    expect((await run((sql) => works.listWorks(sql, A.id, { view: 'archived' }, NOW))).map((w) => w.id)).toEqual([audio.id]);

    // Templates are never issued.
    const tpl = await run((sql) => works.createWork(sql, A.id, { kind: 'text', title: 'Weekly diary', instructions: 'Five sentences about your week.', fileIds: [], studentIds: [], groupIds: [], template: true }, NOW));
    expect(tpl).toMatchObject({ template: true, students: [] });
    expect((await run((sql) => works.listWorks(sql, A.id, { view: 'templates' }, NOW))).map((w) => w.title)).toEqual(['Weekly diary']);
    expect(await code(run((sql) => works.createWork(sql, A.id, { kind: 'text', title: 'x', instructions: 'y', fileIds: [], studentIds: [], groupIds: [] }, NOW)))).toBe('422 NO_RECIPIENTS');
  });

  it('a test on a set with its own threshold, opening later: cards are copied when it opens', async () => {
    const kid = await student('Maks', 501);
    const set: DeckInput = {
      title: 'Verbs',
      native: 'uk',
      items: ['go:йти', 'see:бачити', 'eat:їсти', 'run:бігти', 'swim:плавати'].map((x) => ({ term: term(x.split(':')[0]!, x.split(':')[1]!) })),
    };
    const deck = await run((sql) => decks.createDeck(sql, A.id, set, NOW));
    expect(await code(run((sql) => works.createWork(sql, A.id, { kind: 'test', title: 'T', deckId: deck.id, passPercent: 0, fileIds: [], studentIds: [kid.id], groupIds: [] }, NOW)))).toBe('422 VALIDATION');
    const test = await run((sql) =>
      works.createWork(sql, A.id, { kind: 'test', title: 'Verb test', deckId: deck.id, passPercent: 60, opensAt: at(60).toISOString(), fileIds: [], studentIds: [kid.id], groupIds: [] }, NOW),
    );
    expect(test.passPercent).toBe(60);
    // Nothing is copied or visible before the opening.
    expect((await pool.query('SELECT count(*)::int AS n FROM learning.words WHERE student_id = $1', [kid.id])).rows[0].n).toBe(0);
    expect(await run((sql) => decks.studentDecks(sql, kid.id))).toEqual([]);
    expect(await run((sql) => decks.openDueSendings(sql, at(30)))).toBe(0);
    expect(await run((sql) => decks.openDueSendings(sql, at(61)))).toBe(1);
    expect((await run((sql) => decks.studentDecks(sql, kid.id)))[0]).toMatchObject({ mode: 'test', total: 5, passPercent: 60 });

    // A writing test with 3 of 5 right: 60% passes this threshold.
    let t = await run((sql) => practice.startPractice(sql, kid, { mode: 'writing', scope: 'custom', direction: 'native', deckId: test.deckAssignmentId }, at(62)));
    let right = 0;
    for (let i = 0; i < t.total; i++) {
      const prompt = t.next!.prompt;
      const en = set.items.find((x) => x.term.translation === prompt)!.term.en;
      const res = await run((sql) => practice.answer(sql, kid, t.id, { position: i, text: right < 3 ? en : 'nope', seconds: 3 }, at(63)));
      if (res.correct) right++;
      t = res.practice;
    }
    expect(t.finished).toBe(true);
    const row = (await run((sql) => works.studentAssignments(sql, kid.id, {}, at(64))))[0]!;
    expect(row).toMatchObject({ kind: 'test', state: 'checked', status: 'accepted', bestScore: 60, passPercent: 60 });

    // Sending a set for practice from the library is an assignment too.
    const fromLibrary = await run((sql) => works.assignDeckFromLibrary(sql, A.id, deck.id, { studentIds: [kid.id], groupIds: [], mode: 'practice' }, at(70)));
    const list = await run((sql) => works.listWorks(sql, A.id, {}, at(70)));
    expect(list.find((w) => w.deckAssignmentId === fromLibrary.id)).toMatchObject({ kind: 'cards', title: 'Verbs' });
  });
});
