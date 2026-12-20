import type { OperationId } from '@/client/generated/routes';
import type { Sql } from './db';
import { fail } from './errors';
import * as app from './services/student-app';
import * as threads from './services/threads';

export interface StudentContext {
  sql: Sql;
  student: app.StudentPrincipal;
  now: Date;
  path: Record<string, string>;
  query: Record<string, string>;
  body: unknown;
}

type Handler = (c: StudentContext) => Promise<unknown>;

const num = (v: string | undefined) => (v === undefined || v === '' ? undefined : Number(v));
const empty: Handler = async () => [];
const notFound = (what: string): Handler => async () => {
  throw fail(404, 'NOT_FOUND', `${what} not found`);
};

/**
 * Mini App operations on real data (stage T2). The teacher fills words, lessons and homework from
 * stage T3/T4: until then those lists are empty and a single item reads as 404. Operations missing
 * here answer 501.
 */
export const studentHandlers: Partial<Record<OperationId, Handler>> = {
  get_me: (c) => app.me(c.sql, c.student, c.now),
  put_me_settings: (c) => app.putSettings(c.sql, c.student, c.body as never),
  get_home: (c) => app.home(c.sql, c.student, c.now),
  get_progress: (c) => app.stats(c.sql, c.student, num(c.query.days) ?? 30, c.now),
  get_words: empty,
  get_words_id: notFound('Word'),
  put_words_id_favorite: notFound('Word'),
  get_words_id_audio: notFound('Word'),
  get_lessons: empty,
  get_lessons_id: notFound('Lesson'),
  get_assignments: empty,
  post_assignments_id_submissions: notFound('Assignment'),
  post_practice: async () => {
    throw fail(422, 'NO_ITEMS', 'Nothing to practise right now');
  },
  get_threads: (c) => threads.studentThreads(c.sql, c.student.id, { offset: num(c.query.offset), limit: num(c.query.limit) }),
  post_threads: (c) => threads.createThread(c.sql, c.student, c.body as never, c.now),
  post_threads_id_messages: (c) => threads.studentMessage(c.sql, c.student, c.path.id, c.body as never, c.now),
};
