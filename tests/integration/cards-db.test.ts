/**
 * Stage T3 against a real PostgreSQL: the card library, sending a set to students and a group,
 * practice on the server, answer history and the teacher's lists. The end-to-end story is
 * «назначил → ответил → увидел». Run with TEST_DATABASE_URL pointing at a disposable database.
 */
import { execFileSync } from 'node:child_process';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { DeckInput, Profile, Term } from '@/client/types';
import { createPool, tx, type Sql } from '@/server/db';
import { deliverDue } from '@/server/outbox';
import * as cards from '@/server/services/cards';
import * as decks from '@/server/services/decks';
import * as groups from '@/server/services/groups';
import * as practice from '@/server/services/practice';
import * as app from '@/server/services/student-app';
import * as students from '@/server/services/students';
import { ensureTeacher } from '@/server/services/teachers';
import * as words from '@/server/services/words';
import type { Bot } from '@/server/telegram/api';
import type { BotCall } from '@/server/telegram/updates';

const DB_URL = process.env.TEST_DATABASE_URL;
const A = { id: '11111111-1111-4111-8111-111111111111', email: 'anna.teacher@example.com' };
const B = { id: '22222222-2222-4222-8222-222222222222', email: 'boris.teacher@example.com' };
const NOW = new Date('2026-12-20T10:00:00Z'); // 12:00 in Kyiv, outside quiet hours
const at = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);
const APP = 'https://lumi.example';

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

const term = (en: string, translation: string, extra: Partial<Term> = {}): Term => ({ en, translation, examples: [], ...extra });

const SET: DeckInput = {
  title: 'Pets',
  topic: 'Animals',
  level: 'A2',
  native: 'uk',
  items: [
    { term: term('look after', 'доглядати за', { examples: [{ en: 'I look after my dog.', translation: 'Я доглядаю за собакою.' }] }) },
    { term: term('achieve', 'досягати') },
    { term: term('improve', 'покращувати') },
    { term: term('feed', 'годувати') },
    { term: term('walk', 'вигулювати') },
  ],
};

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

describe.skipIf(!DB_URL)('Cards and analytics on PostgreSQL', () => {
  let pool: pg.Pool;
  const run = <T>(fn: (sql: Sql) => Promise<T>) => tx(fn, pool);

  async function student(name: string, tg: number | null, extra: Partial<Profile> = {}, teacher = A.id) {
    const s = await run((sql) => students.createStudent(sql, teacher, profile(name, extra), NOW));
    if (tg !== null) await pool.query('UPDATE learning.students SET telegram_id = $2 WHERE id = $1', [s.id, tg]);
    return { id: s.id, teacherId: teacher, timezone: 'Europe/Kyiv', dailyLimit: extra.dailyLimit ?? 10 };
  }

  beforeAll(async () => {
    pool = createPool(DB_URL!, 3);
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

  it('library: validation, duplicates inside a set, isolation between teachers', async () => {
    expect(await code(run((sql) => decks.createDeck(sql, A.id, { ...SET, title: ' ' }, NOW)))).toBe('422 VALIDATION');
    expect(await code(run((sql) => decks.createDeck(sql, A.id, { ...SET, items: [{ term: term('a', '') }] }, NOW)))).toBe('422 VALIDATION');
    const dup = { ...SET, items: [{ term: term('Look  After', 'x') }, { term: term('look after', 'y') }] };
    expect(await code(run((sql) => decks.createDeck(sql, A.id, dup, NOW)))).toBe('422 DUPLICATE_CARD');
    // The same spelling with different meanings is two cards.
    const senses = { ...SET, title: 'Bank', topic: 'Money', items: [{ term: term('bank', 'банк', { sense: 'money' }) }, { term: term('bank', 'берег', { sense: 'river' }) }] };
    expect((await run((sql) => decks.createDeck(sql, A.id, senses, NOW))).items).toHaveLength(2);

    const d = await run((sql) => decks.createDeck(sql, A.id, SET, NOW));
    expect(d.items.map((x) => x.term.en)).toEqual(['look after', 'achieve', 'improve', 'feed', 'walk']);
    expect(d.revision).toBe(1);
    expect(await code(run((sql) => decks.getDeck(sql, B.id, d.id)))).toBe('404 NOT_FOUND');
    expect((await run((sql) => decks.listDecks(sql, B.id))).length).toBe(0);
    expect((await run((sql) => decks.listDecks(sql, A.id, 'anim'))).map((x) => x.title)).toEqual(['Pets']);
  });

  it('preview: group members are fixed at send time; known words are counted by spelling and meaning', async () => {
    const maks = await student('Maksym', 5001);
    const olia = await student('Olia', 5002);
    const ru = await student('Ivan', 5003, { native: 'ru' });
    await student('Other', 5004, {}, B.id);
    const g = await run((sql) => groups.createGroup(sql, A.id, { name: 'A2 kids', studentIds: [maks.id, olia.id] }, NOW));
    // Olia already has "achieve" with the same meaning, and "feed" with another meaning.
    const own = await run((sql) => decks.createDeck(sql, A.id, { title: 'Old', native: 'uk', items: [{ term: term('achieve', 'досягти') }, { term: term('feed', 'стрічка', { sense: 'news feed' }) }] }, NOW));
    await run((sql) => decks.assignDeck(sql, A.id, own.id, { studentIds: [olia.id], groupIds: [], mode: 'dictionary' }, NOW));

    const d = await run((sql) => decks.createDeck(sql, A.id, SET, NOW));
    const preview = await run((sql) => decks.previewAssign(sql, A.id, d.id, { studentIds: [ru.id], groupIds: [g.id] }, NOW));
    expect(preview.items).toBe(5);
    expect(preview.students.map((s) => [s.name, s.new, s.known, s.languageMismatch])).toEqual([
      ['Ivan', 5, 0, true],
      ['Maksym', 5, 0, false],
      ['Olia', 4, 1, false],
    ]);
    expect(await code(run((sql) => decks.assignDeck(sql, A.id, d.id, { studentIds: [ru.id], groupIds: [g.id], mode: 'practice' }, NOW)))).toBe('422 LANGUAGE_MISMATCH');
    expect(await code(run((sql) => decks.previewAssign(sql, B.id, d.id, { studentIds: [], groupIds: [] }, NOW)))).toBe('404 NOT_FOUND');
    expect(await code(run((sql) => decks.assignDeck(sql, A.id, d.id, { studentIds: [], groupIds: [], mode: 'practice' }, NOW)))).toBe('422 NO_RECIPIENTS');
    const otherTeachersKid = (await pool.query("SELECT id FROM learning.students WHERE profile->>'firstName' = 'Other'")).rows[0].id;
    expect(await code(run((sql) => decks.previewAssign(sql, A.id, d.id, { studentIds: [otherTeachersKid], groupIds: [] }, NOW)))).toBe('404 NOT_FOUND');

    const sent = await run((sql) => decks.assignDeck(sql, A.id, d.id, { studentIds: [], groupIds: [g.id], mode: 'practice', dueAt: at(3 * 24 * 60).toISOString() }, NOW));
    expect(sent.students.map((s) => [s.name, s.new, s.known])).toEqual([
      ['Maksym', 5, 0],
      ['Olia', 4, 1],
    ]);
    expect(sent.groupIds).toEqual([g.id]);
    // A student added to the group later does not get the earlier sending.
    const late = await student('Late', 5005);
    await run((sql) => groups.updateGroup(sql, A.id, g.id, { name: 'A2 kids', studentIds: [maks.id, olia.id, late.id] }, NOW));
    expect(await run((sql) => decks.studentDecks(sql, late.id))).toEqual([]);
    // Olia keeps her own copy of "achieve" (and its text); "feed" with another meaning is separate.
    const oliaWords = await run((sql) => words.listWords(sql, olia.id, { sort: 'alpha', limit: 100 }));
    expect(oliaWords.map((w) => `${w.term.en}:${w.term.translation}`).sort()).toEqual(['achieve:досягти', 'feed:годувати', 'feed:стрічка', 'improve:покращувати', 'look after:доглядати за', 'walk:вигулювати']);
  });

  it('notification: one message per student and sending, none for the not connected; revoked sendings stay silent', async () => {
    const maks = await student('Maksym', 5001);
    const noTg = await student('Nina', null);
    const d = await run((sql) => decks.createDeck(sql, A.id, SET, NOW));
    const sent = await run((sql) => decks.assignDeck(sql, A.id, d.id, { studentIds: [maks.id, noTg.id], groupIds: [], mode: 'dictionary' }, NOW));
    const bot = new FakeBot();
    const r = await deliverDue(pool, bot, NOW, APP);
    expect(r).toMatchObject({ sent: 1, skipped: 1 });
    expect(bot.calls[0]!.params.chat_id).toBe('5001');
    expect(String(bot.calls[0]!.params.text)).toContain('5');
    expect(JSON.stringify(bot.calls[0]!.params.reply_markup)).toContain(`/learn/decks/${sent.id}`);
    // The text names no words: messages to children carry no lesson content.
    expect(String(bot.calls[0]!.params.text)).not.toContain('look after');

    const again = await run((sql) => decks.assignDeck(sql, A.id, d.id, { studentIds: [maks.id], groupIds: [], mode: 'practice' }, NOW));
    await run((sql) => decks.revokeSending(sql, A.id, again.id, NOW));
    expect(await deliverDue(pool, bot, NOW, APP)).toMatchObject({ sent: 0, skipped: 1 });
  });

  it('assigned → answered → seen: practice on the server, history and the teacher lists', async () => {
    const kid = await student('Maksym', 5001);
    const d = await run((sql) => decks.createDeck(sql, A.id, SET, NOW));
    const sent = await run((sql) => decks.assignDeck(sql, A.id, d.id, { studentIds: [kid.id], groupIds: [], mode: 'practice' }, NOW));

    // The student sees the set and the words.
    const mine = await run((sql) => decks.studentDecks(sql, kid.id));
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ id: sent.id, title: 'Pets', mode: 'practice', total: 5, practiced: 0, passed: false });
    const home = await run((sql) => app.home(sql, kid, NOW));
    expect(home).toMatchObject({ due: 0, new: 5, target: 5 });

    // Cards over the set: the answers stay on the server, only prompts are visible.
    let p = await run((sql) => practice.startPractice(sql, kid, { mode: 'cards', scope: 'custom', direction: 'en', deckId: sent.id }, NOW));
    expect(p.total).toBe(5);
    expect(JSON.stringify(p)).not.toContain('accepted');
    const ratings: Record<string, 'again' | 'hard' | 'good' | 'easy'> = { 'look after': 'good', achieve: 'again', improve: 'easy', feed: 'good', walk: 'hard' };
    for (let i = 0; i < 5; i++) {
      const en = p.next!.word!.term.en;
      const res = await run((sql) => practice.answer(sql, kid, p.id, { position: i, rating: ratings[en]!, seconds: 4 }, at(1)));
      if (en === 'improve') expect(res.stage).toBe(2);
      if (en === 'achieve') expect(res.stage).toBe(1);
      p = res.practice;
    }
    // "again" is re-shown once at the end only after 10 minutes: here the session simply ends.
    expect(p).toMatchObject({ finished: true, completed: 5, remembered: 3, errors: 2 });
    expect(await code(run((sql) => practice.answer(sql, kid, p.id, { position: 5, rating: 'good', seconds: 1 }, at(2))))).toBe('409 FINISHED');

    // A writing test: "look after" is rated Good but written wrong → «Проверить на уроке».
    let t = await run((sql) => practice.startPractice(sql, kid, { mode: 'writing', scope: 'custom', direction: 'native', deckId: sent.id }, at(30)));
    for (let i = 0; i < t.total; i++) {
      const prompt = t.next!.prompt;
      const answerText = prompt === 'доглядати за' ? 'look afetr' : (SET.items.find((x) => x.term.translation === prompt)?.term.en ?? '');
      const res = await run((sql) => practice.answer(sql, kid, t.id, { position: i, text: answerText, seconds: 6 }, at(31)));
      if (prompt === 'доглядати за') expect(res).toMatchObject({ correct: false, solution: 'look after' });
      t = res.practice;
    }
    expect(t).toMatchObject({ finished: true, correct: 4, errors: 1 });

    const report = await run((sql) => cards.cardReport(sql, A.id, kid.id, undefined, at(40)));
    expect(report.total).toBe(5);
    const lookAfter = report.rows.find((r) => r.word.term.en === 'look after')!;
    expect(lookAfter.ratings).toEqual(['good']);
    expect(lookAfter.lastTest).toMatchObject({ correct: false, given: 'look afetr', expected: 'look after' });
    expect(lookAfter.check).toBe(true);
    expect(report.check).toBe(1);
    expect(report.firstTry).toEqual({ correct: 4, total: 5 });
    expect(report.decks[0]).toMatchObject({ practiced: 5, total: 5, passed: true, bestScore: 80 });
    expect((await run((sql) => cards.cardReport(sql, A.id, kid.id, 'check', at(40)))).rows.map((r) => r.word.term.en)).toEqual(['look after']);
    expect(await code(run((sql) => cards.cardReport(sql, B.id, kid.id, undefined, at(40))))).toBe('404 NOT_FOUND');

    // Every attempt with a snapshot of the question and the right answer at that moment.
    const log = await run((sql) => cards.answerLog(sql, A.id, kid.id, lookAfter.word.id, at(40)));
    expect(log.map((l) => [l.mode, l.rating ?? l.correct])).toEqual([
      ['writing', false],
      ['cards', 'good'],
    ]);
    expect(log[0]).toMatchObject({ side: 'native', prompt: 'доглядати за', given: 'look afetr', expected: 'look after', seconds: 6 });
    expect(log[1]).toMatchObject({ stageBefore: 0, stageAfter: 1 });

    // The teacher's view of the sending shows the same progress.
    const deck = await run((sql) => decks.getDeck(sql, A.id, d.id));
    expect(deck.assignments[0]!.students[0]).toMatchObject({ name: 'Maksym', practiced: 5, bestScore: 80 });

    // Mini test from «Проверить на уроке»: a new small set sent as a test to this student only.
    const mini = await run((sql) => cards.miniTest(sql, A.id, kid.id, { wordIds: [lookAfter.word.id] }, at(41)));
    expect(mini).toMatchObject({ mode: 'test', items: 1 });
    expect(mini.title).toContain('Maksym');
    expect(mini.students[0]).toMatchObject({ new: 0, known: 1 });

    // Statistics now come from the history.
    const stats = await run((sql) => app.stats(sql, kid, 7, at(40)));
    expect(stats).toMatchObject({ total: 5, sessions: 2, correct: 4, tested: 5 });
    expect(stats.days[6]!.reviewed).toBe(10);
  });

  it('daily limit: only the allowed number of new cards; the whole set is still reachable', async () => {
    const kid = await student('Maksym', 5001, { dailyLimit: 2 });
    const d = await run((sql) => decks.createDeck(sql, A.id, SET, NOW));
    const sent = await run((sql) => decks.assignDeck(sql, A.id, d.id, { studentIds: [kid.id], groupIds: [], mode: 'practice' }, NOW));
    const daily = await run((sql) => practice.startPractice(sql, kid, { mode: 'cards', scope: 'daily', direction: 'en' }, NOW));
    expect(daily.total).toBe(2);
    await run((sql) => practice.answer(sql, kid, daily.id, { position: 0, rating: 'good', seconds: 2 }, NOW));
    expect((await run((sql) => app.home(sql, kid, NOW))).new).toBe(1);
    const whole = await run((sql) => practice.startPractice(sql, kid, { mode: 'cards', scope: 'custom', direction: 'en', deckId: sent.id }, NOW));
    expect(whole.total).toBe(5);
    expect(await code(run((sql) => practice.startPractice(sql, kid, { mode: 'choice', scope: 'custom', direction: 'en', wordIds: [daily.next!.word!.id] }, NOW)))).toBe('ok');
  });

  it('editing: a corrected typo reaches sent copies on request and keeps progress; a new meaning is a new card', async () => {
    const kid = await student('Maksym', 5001);
    const d = await run((sql) => decks.createDeck(sql, A.id, { ...SET, items: [{ term: term('acheive', 'досягати') }, { term: term('bank', 'банк', { sense: 'money' }) }] }, NOW));
    await run((sql) => decks.assignDeck(sql, A.id, d.id, { studentIds: [kid.id], groupIds: [], mode: 'practice' }, NOW));
    const p = await run((sql) => practice.startPractice(sql, kid, { mode: 'cards', scope: 'new', direction: 'en' }, NOW));
    await run((sql) => practice.answer(sql, kid, p.id, { position: 0, rating: 'easy', seconds: 2 }, NOW));

    const [typo, bank] = d.items;
    const edited = await run((sql) =>
      decks.updateDeck(sql, A.id, d.id, { ...SET, items: [{ id: typo!.id, term: term('achieve', 'досягати') }, { id: bank!.id, term: term('bank', 'берег', { sense: 'river' }) }] }, at(1)),
    );
    expect(edited.revision).toBe(2);
    expect(edited.items[0]!.id).toBe(typo!.id);
    // The meaning changed: a new card with a new id.
    expect(edited.items[1]!.id).not.toBe(bank!.id);
    expect(edited.outdated).toBe(1);
    // Sent copies did not change by themselves.
    let mine = await run((sql) => words.listWords(sql, kid.id, { sort: 'alpha' }));
    expect(mine.map((w) => w.term.en)).toEqual(['acheive', 'bank']);

    const before = mine.find((w) => w.term.en === 'acheive')!;
    expect(await run((sql) => decks.syncDeck(sql, A.id, d.id))).toEqual({ updated: 1, skipped: 0 });
    mine = await run((sql) => words.listWords(sql, kid.id, { sort: 'alpha' }));
    const after = mine.find((w) => w.id === before.id)!;
    expect(after.term.en).toBe('achieve');
    expect(after.stage).toBe(before.stage);
    // The new meaning was not sent by sync.
    expect(mine.map((w) => w.term.translation)).toEqual(['досягати', 'банк']);
    expect((await run((sql) => decks.getDeck(sql, A.id, d.id))).outdated).toBe(0);
  });

  it('revoke: untouched copies disappear; words with answers and words from other sets stay', async () => {
    const kid = await student('Maksym', 5001);
    const one = await run((sql) => decks.createDeck(sql, A.id, SET, NOW));
    const other = await run((sql) => decks.createDeck(sql, A.id, { title: 'Other', native: 'uk', items: [{ term: term('feed', 'годувати') }] }, NOW));
    const sent = await run((sql) => decks.assignDeck(sql, A.id, one.id, { studentIds: [kid.id], groupIds: [], mode: 'practice' }, NOW));
    await run((sql) => decks.assignDeck(sql, A.id, other.id, { studentIds: [kid.id], groupIds: [], mode: 'dictionary' }, NOW));
    const walk = (await run((sql) => words.listWords(sql, kid.id, { q: 'walk' })))[0]!;
    const p = await run((sql) => practice.startPractice(sql, kid, { mode: 'cards', scope: 'custom', direction: 'en', wordIds: [walk.id] }, NOW));
    await run((sql) => practice.answer(sql, kid, p.id, { position: 0, rating: 'good', seconds: 2 }, NOW));

    await run((sql) => decks.revokeSending(sql, A.id, sent.id, at(1)));
    const left = await run((sql) => words.listWords(sql, kid.id, { sort: 'alpha' }));
    expect(left.map((w) => w.term.en)).toEqual(['feed', 'walk']);
    expect((await run((sql) => decks.studentDecks(sql, kid.id))).map((x) => x.title)).toEqual(['Other']);
    expect(await code(run((sql) => practice.startPractice(sql, kid, { mode: 'cards', scope: 'custom', direction: 'en', deckId: sent.id }, NOW)))).toBe('404 NOT_FOUND');
    expect(await code(run((sql) => decks.revokeSending(sql, B.id, sent.id, NOW)))).toBe('404 NOT_FOUND');
    // The library set itself stays and can be sent again.
    expect((await run((sql) => decks.getDeck(sql, A.id, one.id))).assignments[0]!.revokedAt).toBeDefined();
  });

  it('favorites and filters on the student side', async () => {
    const kid = await student('Maksym', 5001);
    const d = await run((sql) => decks.createDeck(sql, A.id, SET, NOW));
    await run((sql) => decks.assignDeck(sql, A.id, d.id, { studentIds: [kid.id], groupIds: [], mode: 'dictionary' }, NOW));
    const w = (await run((sql) => words.listWords(sql, kid.id, { q: 'дог' })))[0]!;
    expect(w.term.en).toBe('look after');
    await run((sql) => words.setFavorite(sql, kid.id, w.id, { favorite: true }));
    expect((await run((sql) => words.listWords(sql, kid.id, { filter: 'favorites' }))).map((x) => x.id)).toEqual([w.id]);
    const other = await student('Olia', 5002);
    expect(await code(run((sql) => words.getWord(sql, other.id, w.id)))).toBe('404 NOT_FOUND');
    expect(await code(run((sql) => words.setFavorite(sql, other.id, w.id, { favorite: true })))).toBe('404 NOT_FOUND');
  });
});
