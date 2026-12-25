import type { Term, Word } from '@/client/types';
import { normalize } from '@/domain/normalization';
import { isDifficult, statusOf, type Rating } from '@/domain/srs';
import type { Sql } from '../db';
import { fail } from '../errors';
import { deckWordIds } from './practice';
import { UUID } from './students';

/**
 * A student's personal dictionary (TECH_SPEC «Отображение моделей»). Words are copies: the teacher
 * edits the library, the student keeps progress on their own copy. Lists are small (hundreds of
 * words), so filtering and paging happen here after one query.
 */

export interface WordRow {
  id: string;
  content: Term;
  normalized: string;
  sense: string;
  stage: number;
  revision: number;
  favorite: boolean;
  due_at: Date | null;
  created_at: Date;
  source: 'teacher' | 'student';
  /** Card ratings, oldest first (the last ten). */
  ratings: Rating[];
  lesson_ids: string[];
}

const SELECT = `
  SELECT w.id, w.content, w.normalized, w.sense, w.stage, w.revision, w.favorite, w.due_at, w.created_at, w.source,
         COALESCE((SELECT array_agg(x.rating ORDER BY x.answered_at, x.position)
                     FROM (SELECT a.rating, a.answered_at, a.position FROM learning.answers a
                            WHERE a.word_id = w.id AND a.rating IS NOT NULL
                            ORDER BY a.answered_at DESC, a.position DESC LIMIT 10) x), '{}') AS ratings,
         COALESCE((SELECT array_agg(lw.lesson_id) FROM learning.lesson_words lw WHERE lw.word_id = w.id), '{}') AS lesson_ids
    FROM learning.words w
   WHERE w.student_id = $1`;

export function toWord(r: WordRow): Word {
  return {
    id: r.id,
    term: r.content,
    stage: r.stage,
    revision: r.revision,
    favorite: r.favorite,
    difficult: isDifficult(r.ratings),
    ...(r.due_at ? { dueAt: r.due_at.toISOString() } : {}),
    createdAt: r.created_at.toISOString(),
    source: r.source,
    lessonIds: r.lesson_ids,
  };
}

export async function wordRows(sql: Sql, studentId: string, ids?: string[]): Promise<WordRow[]> {
  const { rows } = ids
    ? await sql.query<WordRow>(`${SELECT} AND w.id = ANY($2::uuid[])`, [studentId, ids])
    : await sql.query<WordRow>(SELECT, [studentId]);
  return rows;
}

export interface WordQuery {
  offset?: number;
  limit?: number;
  q?: string;
  filter?: string;
  lessonId?: string;
  topic?: string;
  sort?: string;
  /** Only the words of one sending of a set (StudentDeck id). */
  deckId?: string;
}

export function filterWords(list: WordRow[], query: WordQuery): WordRow[] {
  let out = [...list];
  const q = query.q ? normalize(query.q) : '';
  if (q) out = out.filter((w) => w.normalized.includes(q) || normalize(w.content.translation).includes(q));
  switch (query.filter) {
    case 'new':
    case 'learning':
    case 'learned':
      out = out.filter((w) => statusOf(w.stage) === query.filter);
      break;
    case 'difficult':
      out = out.filter((w) => isDifficult(w.ratings));
      break;
    case 'favorites':
      out = out.filter((w) => w.favorite);
      break;
  }
  if (query.lessonId) out = out.filter((w) => w.lesson_ids.includes(query.lessonId!));
  if (query.topic) out = out.filter((w) => normalize(w.content.topic ?? '') === normalize(query.topic!));
  if (query.sort === 'alpha') out.sort((a, b) => a.normalized.localeCompare(b.normalized) || a.id.localeCompare(b.id));
  else out.sort((a, b) => b.created_at.getTime() - a.created_at.getTime() || b.id.localeCompare(a.id));
  return out;
}

export async function listWords(sql: Sql, studentId: string, query: WordQuery): Promise<Word[]> {
  const limit = Math.min(Math.max(query.limit ?? 30, 1), 100);
  const offset = Math.max(query.offset ?? 0, 0);
  let rows = await wordRows(sql, studentId);
  if (query.deckId) {
    const ids = new Set(await deckWordIds(sql, studentId, query.deckId));
    rows = rows.filter((w) => ids.has(w.id));
  }
  return filterWords(rows, query)
    .slice(offset, offset + limit)
    .map(toWord);
}

export async function getWord(sql: Sql, studentId: string, id: unknown): Promise<Word> {
  if (typeof id !== 'string' || !UUID.test(id)) throw fail(404, 'NOT_FOUND', 'Word not found');
  const r = (await wordRows(sql, studentId, [id]))[0];
  if (!r) throw fail(404, 'NOT_FOUND', 'Word not found');
  return toWord(r);
}

export async function setFavorite(sql: Sql, studentId: string, id: unknown, body: { favorite?: unknown } | undefined): Promise<Word> {
  if (typeof body?.favorite !== 'boolean') throw fail(422, 'VALIDATION', 'favorite must be boolean');
  if (typeof id !== 'string' || !UUID.test(id)) throw fail(404, 'NOT_FOUND', 'Word not found');
  const { rowCount } = await sql.query('UPDATE learning.words SET favorite = $3 WHERE student_id = $1 AND id = $2', [studentId, id, body.favorite]);
  if (!rowCount) throw fail(404, 'NOT_FOUND', 'Word not found');
  return getWord(sql, studentId, id);
}
