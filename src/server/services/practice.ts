import { randomUUID } from 'node:crypto';
import type { Answer, Item, Practice, Result, Start } from '@/client/types';
import { checkWriting, englishAnswers, nativeAnswers } from '@/domain/grading';
import { normalize, normalizeAnswer } from '@/domain/normalization';
import { REQUEUE_DELAY_MS, isDifficult, isRemembered, schedule, type Rating } from '@/domain/srs';
import { localDate, zonedInstant } from '@/domain/time';
import type { Sql } from '../db';
import { fail } from '../errors';
import type { StudentPrincipal } from './student-app';
import { UUID } from './students';
import { toWord, wordRows, type WordRow } from './words';
import { autoCheck } from './works';

/**
 * Practice sessions on the server (TECH_SPEC «Практика»): the same rules as the demo in
 * src/client/mock/server.ts. The queue with the right answers stays in the database; the student
 * only ever sees the prompt and the option texts.
 */

type Kind = 'cards' | 'choice' | 'writing' | 'match';
type Side = 'en' | 'native';

interface QueueOption {
  id: string;
  text: string;
  wordId: string;
}

interface QueueItem {
  wordId: string;
  kind: Kind;
  side: Side;
  revision: number;
  prompt: string;
  options?: QueueOption[];
  accepted?: string[];
  solution?: string;
  requeued?: boolean;
}

interface PracticeRow {
  id: string;
  start: Start;
  queue: QueueItem[];
  completed: number;
  remembered: number;
  correct: number;
  errors: number;
  active_seconds: number;
  pending: { wordId: string; notBefore: string }[];
  finished_at: Date | null;
}

const MODES = ['cards', 'choice', 'writing', 'match'] as const;
const SCOPES = ['daily', 'new', 'difficult', 'favorites', 'last', 'custom', 'mistakes'] as const;
const DIRECTIONS = ['en', 'native', 'mixed'] as const;

function shuffle<T>(items: T[]): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

const text = (w: WordRow, side: Side) => (side === 'en' ? w.content.en : w.content.translation);
const pickSide = (direction: Start['direction']): Side => (direction === 'mixed' ? (Math.random() < 0.5 ? 'en' : 'native') : direction);

/** Distinct words first rated on a card today (local day): they use up the daily allowance of new words. */
export async function introducedToday(sql: Sql, p: Pick<StudentPrincipal, 'id' | 'timezone'>, now: Date): Promise<number> {
  const dayStart = zonedInstant(localDate(now, p.timezone), '00:00', p.timezone);
  const { rows } = await sql.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM (SELECT word_id, min(answered_at) AS first FROM learning.answers
       WHERE student_id = $1 AND mode = 'cards' GROUP BY word_id) x WHERE x.first >= $2`,
    [p.id, dayStart],
  );
  return rows[0]?.n ?? 0;
}

export async function newAllowance(sql: Sql, p: StudentPrincipal, now: Date): Promise<number> {
  return Math.max(0, p.dailyLimit - (await introducedToday(sql, p, now)));
}

export function dueWords(words: WordRow[], now: Date): WordRow[] {
  return words
    .filter((w) => w.stage > 0 && w.due_at && w.due_at.getTime() <= now.getTime())
    .sort((a, b) => a.due_at!.getTime() - b.due_at!.getTime() || a.id.localeCompare(b.id));
}

export function newWords(words: WordRow[]): WordRow[] {
  return words.filter((w) => w.stage === 0).sort((a, b) => a.created_at.getTime() - b.created_at.getTime() || a.id.localeCompare(b.id));
}

/** Words of one sending of a set to this student (revoked sendings read as not found). */
export async function deckWordIds(sql: Sql, studentId: string, assignmentId: string): Promise<string[]> {
  if (!UUID.test(assignmentId)) throw fail(404, 'NOT_FOUND', 'Set not found');
  const { rows } = await sql.query<{ word_ids: string[] | null }>(
    `SELECT (SELECT array_agg(dw.word_id) FROM learning.deck_words dw WHERE dw.assignment_id = a.id AND dw.student_id = r.student_id) AS word_ids
       FROM learning.deck_assignments a JOIN learning.deck_recipients r ON r.assignment_id = a.id
      WHERE a.id = $1 AND r.student_id = $2 AND a.revoked_at IS NULL`,
    [assignmentId, studentId],
  );
  if (!rows[0]) throw fail(404, 'NOT_FOUND', 'Set not found');
  return rows[0].word_ids ?? [];
}

async function candidates(sql: Sql, p: StudentPrincipal, start: Start, words: WordRow[], now: Date): Promise<WordRow[]> {
  const allowance = start.mode === 'cards' && (start.scope === 'daily' || start.scope === 'new') ? await newAllowance(sql, p, now) : Infinity;
  switch (start.scope) {
    case 'daily':
      return [...dueWords(words, now), ...newWords(words).slice(0, allowance)];
    case 'new':
      return newWords(words).slice(0, allowance);
    case 'difficult':
      return shuffle(words.filter((w) => isDifficult(w.ratings)));
    case 'favorites':
      return shuffle(words.filter((w) => w.favorite));
    case 'last':
      // Lessons arrive with stage T4.
      return [];
    case 'custom': {
      let list = words;
      if (start.lessonId) {
        const { rowCount } = await sql.query(
          `SELECT 1 FROM learning.recipients r JOIN learning.lessons l ON l.id = r.lesson_id
            WHERE r.student_id = $1 AND r.lesson_id = $2 AND l.published IS NOT NULL`,
          [p.id, start.lessonId],
        );
        if (!rowCount) throw fail(404, 'NOT_FOUND', 'Lesson not found');
        list = list.filter((w) => w.lesson_ids.includes(start.lessonId!));
      }
      if (start.deckId) {
        const ids = new Set(await deckWordIds(sql, p.id, start.deckId));
        list = list.filter((w) => ids.has(w.id));
      }
      if (start.topic) list = list.filter((w) => normalize(w.content.topic ?? '') === normalize(start.topic!));
      if (start.wordIds?.length) {
        const ids = new Set(start.wordIds);
        if ([...ids].some((id) => !words.some((w) => w.id === id))) throw fail(404, 'NOT_FOUND', 'Word not found');
        list = list.filter((w) => ids.has(w.id));
      }
      return shuffle(list);
    }
    case 'mistakes': {
      if (!start.previousId) throw fail(422, 'VALIDATION', 'previousId is required for scope=mistakes');
      if (!UUID.test(start.previousId)) throw fail(404, 'NOT_FOUND', 'Practice not found');
      const prev = await sql.query('SELECT 1 FROM learning.practice WHERE id = $1 AND student_id = $2', [start.previousId, p.id]);
      if (!prev.rowCount) throw fail(404, 'NOT_FOUND', 'Practice not found');
      const { rows } = await sql.query<{ word_id: string }>(
        `SELECT DISTINCT word_id FROM learning.answers WHERE practice_id = $1 AND (rating IN ('again', 'hard') OR correct = false)`,
        [start.previousId],
      );
      const ids = new Set(rows.map((r) => r.word_id));
      return words.filter((w) => ids.has(w.id));
    }
  }
}

function buildQueue(start: Start, picked: WordRow[], all: WordRow[]): QueueItem[] {
  const mode = start.mode;
  if (mode === 'cards') {
    return picked.map((w) => {
      const side = pickSide(start.direction);
      return { wordId: w.id, kind: 'cards', side, revision: w.revision, prompt: text(w, side) };
    });
  }
  if (mode === 'writing') {
    return picked.map((w) => {
      const side = pickSide(start.direction);
      return {
        wordId: w.id,
        kind: 'writing',
        side,
        revision: w.revision,
        prompt: text(w, side),
        accepted: side === 'en' ? nativeAnswers(w.content) : englishAnswers(w.content),
        solution: side === 'en' ? w.content.translation : w.content.en,
      };
    });
  }
  if (mode === 'choice') {
    return picked.map((w) => {
      const side = pickSide(start.direction);
      const answerSide: Side = side === 'en' ? 'native' : 'en';
      const correct = text(w, answerSide);
      const seen = new Set([normalize(correct)]);
      const distractors: WordRow[] = [];
      for (const d of shuffle(all.filter((x) => x.id !== w.id))) {
        const key = normalize(text(d, answerSide));
        if (seen.has(key)) continue;
        seen.add(key);
        distractors.push(d);
        if (distractors.length === 3) break;
      }
      if (distractors.length < 3) throw fail(422, 'NOT_ENOUGH_WORDS', 'At least 4 different words are needed');
      const options = shuffle([w, ...distractors]).map((x) => ({ id: randomUUID(), text: text(x, answerSide), wordId: x.id }));
      return { wordId: w.id, kind: 'choice', side, revision: w.revision, prompt: text(w, side), options, solution: correct };
    });
  }
  // match: groups of 5 distinct pairs, one position per pair.
  const side: Side = start.direction === 'native' ? 'native' : 'en';
  const answerSide: Side = side === 'en' ? 'native' : 'en';
  const distinct: WordRow[] = [];
  const seenPrompt = new Set<string>();
  const seenAnswer = new Set<string>();
  for (const w of picked) {
    const pk = normalize(text(w, side));
    const ak = normalize(text(w, answerSide));
    if (seenPrompt.has(pk) || seenAnswer.has(ak)) continue;
    seenPrompt.add(pk);
    seenAnswer.add(ak);
    distinct.push(w);
  }
  const usable = distinct.slice(0, Math.floor(distinct.length / 5) * 5);
  if (usable.length < 5) throw fail(422, 'NOT_ENOUGH_WORDS', 'At least 5 different words are needed');
  const queue: QueueItem[] = [];
  for (let g = 0; g < usable.length; g += 5) {
    const group = usable.slice(g, g + 5);
    group.forEach((w, j) => {
      queue.push({
        wordId: w.id,
        kind: 'match',
        side,
        revision: w.revision,
        prompt: text(w, side),
        options: shuffle(group.slice(j)).map((x) => ({ id: randomUUID(), text: text(x, answerSide), wordId: x.id })),
        solution: text(w, answerSide),
      });
    });
  }
  return queue;
}

async function toPractice(sql: Sql, studentId: string, r: PracticeRow): Promise<Practice> {
  const finished = r.finished_at !== null;
  let next: Item | undefined;
  const q = finished ? undefined : r.queue[r.completed];
  if (q) {
    next = { position: r.completed, prompt: q.prompt };
    if (q.kind === 'cards') {
      const w = (await wordRows(sql, studentId, [q.wordId]))[0];
      if (w) next.word = toWord(w);
    }
    if (q.options) next.options = q.options.map((o) => ({ id: o.id, text: o.text }));
  }
  return {
    id: r.id,
    total: r.queue.length,
    completed: r.completed,
    activeSeconds: r.active_seconds,
    ...(next ? { next } : {}),
    finished,
    remembered: r.remembered,
    correct: r.correct,
    errors: r.errors,
  };
}

const PRACTICE_COLUMNS = 'id, start, queue, completed, remembered, correct, errors, active_seconds, pending, finished_at';

async function findPractice(sql: Sql, studentId: string, id: unknown, lock = false): Promise<PracticeRow> {
  if (typeof id !== 'string' || !UUID.test(id)) throw fail(404, 'NOT_FOUND', 'Practice not found');
  const { rows } = await sql.query<PracticeRow>(
    `SELECT ${PRACTICE_COLUMNS} FROM learning.practice WHERE id = $1 AND student_id = $2${lock ? ' FOR UPDATE' : ''}`,
    [id, studentId],
  );
  if (!rows[0]) throw fail(404, 'NOT_FOUND', 'Practice not found');
  return rows[0];
}

export async function startPractice(sql: Sql, p: StudentPrincipal, body: Start | undefined, now: Date): Promise<Practice> {
  if (!body || typeof body !== 'object') throw fail(400, 'BAD_JSON', 'Body is required');
  if (!MODES.includes(body.mode) || !SCOPES.includes(body.scope) || !DIRECTIONS.includes(body.direction)) {
    throw fail(422, 'VALIDATION', 'Unknown mode, scope or direction');
  }
  if (body.limit !== undefined && (!Number.isInteger(body.limit) || body.limit < 1 || body.limit > 100)) throw fail(422, 'VALIDATION', 'limit must be 1–100');
  for (const id of [body.lessonId, body.deckId, body.previousId, ...(body.wordIds ?? [])]) {
    if (id !== undefined && (typeof id !== 'string' || !UUID.test(id))) throw fail(422, 'VALIDATION', 'Invalid id');
  }
  const words = await wordRows(sql, p.id);
  const all = await candidates(sql, p, body, words, now);
  // A whole set is practised at once: the teacher can send more than the default 20 cards.
  const defaultLimit = body.scope === 'daily' || body.deckId ? 100 : 20;
  const limit = body.limit ?? defaultLimit;
  const picked = all.slice(0, limit);
  if (!picked.length) throw fail(422, 'NO_ITEMS', 'Nothing to practise right now');
  const queue = buildQueue(body, body.mode === 'match' ? all.slice(0, Math.max(5, limit)) : picked, words);
  const start: Start = {
    mode: body.mode,
    scope: body.scope,
    direction: body.direction,
    ...(body.lessonId ? { lessonId: body.lessonId } : {}),
    ...(body.deckId ? { deckId: body.deckId } : {}),
    ...(body.topic ? { topic: body.topic } : {}),
    ...(body.wordIds?.length ? { wordIds: body.wordIds } : {}),
    ...(body.previousId ? { previousId: body.previousId } : {}),
    ...(body.limit ? { limit: body.limit } : {}),
  };
  const { rows } = await sql.query<PracticeRow>(
    `INSERT INTO learning.practice(student_id, mode, scope, queue, start, started_at) VALUES ($1, $2, $3, $4, $5, $6) RETURNING ${PRACTICE_COLUMNS}`,
    [p.id, body.mode, body.scope, JSON.stringify(queue), start, now],
  );
  return toPractice(sql, p.id, rows[0]!);
}

export async function getPractice(sql: Sql, p: StudentPrincipal, id: unknown): Promise<Practice> {
  return toPractice(sql, p.id, await findPractice(sql, p.id, id));
}

export async function answer(sql: Sql, p: StudentPrincipal, id: unknown, body: Answer | undefined, now: Date): Promise<Result> {
  if (!body || typeof body !== 'object') throw fail(400, 'BAD_JSON', 'Body is required');
  const r = await findPractice(sql, p.id, id, true);
  if (r.finished_at) throw fail(409, 'FINISHED', 'Practice is already finished');
  if (!Number.isInteger(body.position) || typeof body.seconds !== 'number' || !Number.isFinite(body.seconds)) throw fail(422, 'VALIDATION', 'position and seconds are required');
  if (body.position !== r.completed) throw fail(409, 'STALE_ITEM', 'Refresh the practice');
  const item = r.queue[body.position]!;
  const { rows: locked } = await sql.query<{ stage: number; revision: number }>(
    'SELECT stage, revision FROM learning.words WHERE id = $1 AND student_id = $2 FOR UPDATE',
    [item.wordId, p.id],
  );
  const word = locked[0];
  // The teacher may have revoked a set while the session was open: the card is gone.
  if (!word) throw fail(409, 'STALE_ITEM', 'Refresh the practice');
  const seconds = Math.max(0, Math.min(120, Math.round(body.seconds)));
  const result: Partial<Result> = {};
  const record = (cols: { response: unknown; correct?: boolean; rating?: Rating; stageAfter?: number }) =>
    sql.query(
      `INSERT INTO learning.answers(student_id, practice_id, position, word_id, response, correct, rating, stage_before, stage_after, answered_at,
                                    mode, scope, side, prompt, expected, seconds)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
      [
        p.id, r.id, body.position, item.wordId, cols.response, cols.correct ?? null, cols.rating ?? null, word.stage, cols.stageAfter ?? word.stage, now,
        item.kind, r.start.scope, item.side, item.prompt, item.solution ?? null, seconds,
      ],
    );

  if (item.kind === 'cards') {
    if (!body.rating || body.optionId !== undefined || body.text !== undefined) throw fail(422, 'VALIDATION', 'Cards accept only rating');
    if (!['again', 'hard', 'good', 'easy'].includes(body.rating)) throw fail(422, 'VALIDATION', 'Unknown rating');
    if (word.revision !== item.revision) throw fail(409, 'STALE_ITEM', 'Refresh the practice');
    const next = schedule(word.stage, body.rating, now);
    await sql.query('UPDATE learning.words SET stage = $2, due_at = $3, revision = revision + 1 WHERE id = $1', [item.wordId, next.stage, next.dueAt]);
    if (isRemembered(body.rating)) r.remembered++;
    else r.errors++;
    if (body.rating === 'again' && !item.requeued && !r.pending.some((x) => x.wordId === item.wordId)) {
      r.pending.push({ wordId: item.wordId, notBefore: new Date(now.getTime() + REQUEUE_DELAY_MS).toISOString() });
    }
    await record({ response: { rating: body.rating }, rating: body.rating, stageAfter: next.stage });
    result.stage = next.stage;
    result.dueAt = next.dueAt.toISOString();
  } else {
    if (body.rating !== undefined) throw fail(422, 'VALIDATION', 'Tests do not accept rating');
    let correct: boolean;
    let given: string;
    if (item.kind === 'writing') {
      if (typeof body.text !== 'string' || body.optionId !== undefined) throw fail(422, 'VALIDATION', 'Writing requires text');
      if (body.text.length > 200) throw fail(422, 'VALIDATION', 'Answer is too long');
      given = body.text;
      correct = checkWriting(body.text, item.accepted ?? []);
    } else {
      if (!body.optionId || body.text !== undefined) throw fail(422, 'VALIDATION', 'optionId is required');
      const option = item.options?.find((o) => o.id === body.optionId);
      if (!option) throw fail(422, 'VALIDATION', 'Unknown option');
      given = option.text;
      correct = option.wordId === item.wordId || normalizeAnswer(option.text) === normalizeAnswer(item.solution ?? '');
    }
    if (correct) r.correct++;
    else r.errors++;
    await record({ response: { given }, correct });
    result.correct = correct;
    if (item.solution !== undefined) result.solution = item.solution;
  }

  r.completed++;
  r.active_seconds += seconds;
  if (r.completed === r.queue.length) {
    // Re-show `again` cards once at the end if 10 minutes have passed; otherwise next session.
    const ready = r.pending.filter((x) => Date.parse(x.notBefore) <= now.getTime());
    r.pending = [];
    if (ready.length) {
      const rows = await wordRows(sql, p.id, ready.map((x) => x.wordId));
      for (const w of rows) {
        const side = pickSide(r.start.direction);
        r.queue.push({ wordId: w.id, kind: 'cards', side, revision: w.revision, prompt: text(w, side), requeued: true });
      }
    }
    if (r.completed === r.queue.length) r.finished_at = now;
  }
  await sql.query(
    `UPDATE learning.practice SET queue = $2, completed = $3, remembered = $4, correct = $5, errors = $6, active_seconds = $7, pending = $8, finished_at = $9
      WHERE id = $1`,
    [r.id, JSON.stringify(r.queue), r.completed, r.remembered, r.correct, r.errors, r.active_seconds, JSON.stringify(r.pending), r.finished_at],
  );
  // Set assignments with this word: started, and accepted once their condition is met.
  await autoCheck(sql, p.id, [item.wordId], now);
  return { ...result, practice: await toPractice(sql, p.id, r) };
}
