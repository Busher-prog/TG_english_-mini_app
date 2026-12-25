import type { AnswerLog, CardReport, CardRow, DeckAssignment, MiniTest, Term } from '@/client/types';
import { isDifficult, isRemembered, type Rating } from '@/domain/srs';
import type { Sql } from '../db';
import { fail } from '../errors';
import { createDeck, studentDecks } from './decks';
import { assignDeckFromLibrary } from './works';
import { getStudent, UUID } from './students';
import { toWord, wordRows, type WordRow } from './words';

/**
 * What the teacher sees about a student's cards (TEACHER_SPEC §5 «Что видит преподаватель»):
 * self-ratings old → new, the last test, the next review, and the lists «Сложные», repeated test
 * mistakes and «Проверить на уроке». Every attempt is stored; nothing here writes.
 */

interface AnswerRow {
  word_id: string;
  rating: Rating | null;
  correct: boolean | null;
  response: { given?: string; rating?: string } | null;
  expected: string | null;
  answered_at: Date;
}

async function answersOf(sql: Sql, studentId: string): Promise<Map<string, AnswerRow[]>> {
  const { rows } = await sql.query<AnswerRow>(
    `SELECT word_id, rating, correct, response, expected, answered_at FROM learning.answers
      WHERE student_id = $1 ORDER BY answered_at, practice_id, position`,
    [studentId],
  );
  const by = new Map<string, AnswerRow[]>();
  for (const r of rows) {
    const list = by.get(r.word_id) ?? [];
    list.push(r);
    by.set(r.word_id, list);
  }
  return by;
}

/** Repeated test mistakes: at least two wrong among the last five test answers. */
export function repeatedMistakes(tests: readonly boolean[]): boolean {
  return tests.slice(-5).filter((c) => !c).length >= 2;
}

/** «Проверить на уроке»: the latest test of the word is wrong although the student rated it Good/Easy before. */
export function needsCheck(answers: readonly Pick<AnswerRow, 'rating' | 'correct'>[]): boolean {
  let lastTest = -1;
  for (let i = answers.length - 1; i >= 0; i--) {
    if (answers[i]!.correct !== null) {
      lastTest = i;
      break;
    }
  }
  if (lastTest < 0 || answers[lastTest]!.correct) return false;
  return answers.slice(0, lastTest).some((a) => a.rating !== null && isRemembered(a.rating));
}

function row(w: WordRow, answers: AnswerRow[]): CardRow {
  const tests = answers.filter((a) => a.correct !== null);
  const last = tests[tests.length - 1];
  const lastAt = answers[answers.length - 1]?.answered_at;
  return {
    word: toWord(w),
    ratings: w.ratings.slice(-6),
    ...(last
      ? {
          lastTest: {
            correct: last.correct!,
            ...(last.response?.given !== undefined ? { given: last.response.given } : {}),
            ...(last.expected ? { expected: last.expected } : {}),
            at: last.answered_at.toISOString(),
          },
        }
      : {}),
    difficult: isDifficult(w.ratings),
    mistakes: repeatedMistakes(tests.map((t) => t.correct!)),
    check: needsCheck(answers),
    ...(lastAt ? { lastAnswerAt: lastAt.toISOString() } : {}),
  };
}

export async function cardReport(sql: Sql, teacherId: string, studentId: unknown, filter: string | undefined, now: Date): Promise<CardReport> {
  const student = await getStudent(sql, teacherId, studentId, now);
  if (filter !== undefined && !['all', 'difficult', 'mistakes', 'check'].includes(filter)) throw fail(422, 'VALIDATION', 'Unknown filter');
  const words = await wordRows(sql, student.id);
  const answers = await answersOf(sql, student.id);
  const rows = words.map((w) => row(w, answers.get(w.id) ?? []));
  // First attempt of each word's tests apart from later attempts (TEACHER_SPEC §5).
  const firstTry = { correct: 0, total: 0 };
  const repeat = { correct: 0, total: 0 };
  for (const list of answers.values()) {
    list
      .filter((a) => a.correct !== null)
      .forEach((a, i) => {
        const acc = i === 0 ? firstTry : repeat;
        acc.total++;
        if (a.correct) acc.correct++;
      });
  }
  const shown = rows
    .filter((r) => (filter === 'difficult' ? r.difficult : filter === 'mistakes' ? r.mistakes : filter === 'check' ? r.check : true))
    .sort((a, b) => (b.lastAnswerAt ?? '').localeCompare(a.lastAnswerAt ?? '') || b.word.createdAt.localeCompare(a.word.createdAt) || a.word.id.localeCompare(b.word.id));
  return {
    rows: shown,
    total: rows.length,
    difficult: rows.filter((r) => r.difficult).length,
    mistakes: rows.filter((r) => r.mistakes).length,
    check: rows.filter((r) => r.check).length,
    firstTry,
    repeat,
    decks: await studentDecks(sql, student.id),
  };
}

export async function answerLog(sql: Sql, teacherId: string, studentId: unknown, wordId: unknown, now: Date): Promise<AnswerLog[]> {
  const student = await getStudent(sql, teacherId, studentId, now);
  if (typeof wordId !== 'string' || !UUID.test(wordId)) throw fail(404, 'NOT_FOUND', 'Word not found');
  const word = await sql.query('SELECT 1 FROM learning.words WHERE id = $1 AND student_id = $2', [wordId, student.id]);
  if (!word.rowCount) throw fail(404, 'NOT_FOUND', 'Word not found');
  const { rows } = await sql.query<{
    answered_at: Date;
    mode: AnswerLog['mode'] | null;
    side: 'en' | 'native' | null;
    prompt: string | null;
    response: { given?: string } | null;
    expected: string | null;
    rating: Rating | null;
    correct: boolean | null;
    seconds: number;
    stage_before: number | null;
    stage_after: number | null;
  }>(
    `SELECT answered_at, mode, side, prompt, response, expected, rating, correct, seconds, stage_before, stage_after
       FROM learning.answers WHERE word_id = $1 ORDER BY answered_at DESC, position DESC LIMIT 200`,
    [wordId],
  );
  return rows.map((r) => ({
    at: r.answered_at.toISOString(),
    mode: r.mode ?? (r.rating ? 'cards' : 'writing'),
    ...(r.side ? { side: r.side } : {}),
    ...(r.prompt ? { prompt: r.prompt } : {}),
    ...(r.response?.given !== undefined ? { given: r.response.given } : {}),
    ...(r.expected ? { expected: r.expected } : {}),
    ...(r.rating ? { rating: r.rating } : {}),
    ...(r.correct !== null ? { correct: r.correct } : {}),
    seconds: r.seconds,
    ...(r.stage_before !== null ? { stageBefore: r.stage_before } : {}),
    ...(r.stage_after !== null ? { stageAfter: r.stage_after } : {}),
  }));
}

const MINITEST_TITLE: Record<string, string> = { ru: 'Мини-тест', uk: 'Міні-тест', en: 'Mini test' };

/**
 * A short test from words the student already has (for example from «Проверить на уроке»).
 * It is saved as a small set in the library, so the teacher can find and resend it.
 */
export async function miniTest(sql: Sql, teacherId: string, studentId: unknown, body: Partial<MiniTest> | undefined, now: Date): Promise<DeckAssignment> {
  const student = await getStudent(sql, teacherId, studentId, now);
  const ids = Array.isArray(body?.wordIds) ? [...new Set(body.wordIds)] : [];
  if (!ids.length || ids.length > 30) throw fail(422, 'VALIDATION', 'Choose 1–30 words');
  if (ids.some((x) => typeof x !== 'string' || !UUID.test(x))) throw fail(422, 'VALIDATION', 'Invalid id');
  const words = await wordRows(sql, student.id, ids);
  if (words.length !== ids.length) throw fail(404, 'NOT_FOUND', 'Word not found');
  const { rows } = await sql.query<{ bot_locale: string }>('SELECT bot_locale FROM learning.teachers WHERE id = $1', [teacherId]);
  const date = new Intl.DateTimeFormat('ru-RU', { day: '2-digit', month: '2-digit', timeZone: student.profile.timezone }).format(now);
  const title = `${MINITEST_TITLE[rows[0]?.bot_locale ?? 'ru'] ?? MINITEST_TITLE.ru} · ${student.profile.firstName} · ${date}`;
  const deck = await createDeck(sql, teacherId, { title, native: student.profile.native, items: words.map((w) => ({ term: w.content as Term })) }, now);
  return assignDeckFromLibrary(sql, teacherId, deck.id, { studentIds: [student.id], groupIds: [], mode: 'test', ...(body?.dueAt ? { dueAt: body.dueAt } : {}) }, now);
}
