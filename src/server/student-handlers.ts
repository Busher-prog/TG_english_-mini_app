import type { OperationId } from '@/client/generated/routes';
import type { Sql } from './db';
import { fail } from './errors';
import * as decks from './services/decks';
import * as files from './services/files';
import * as lessons from './services/lessons';
import * as practice from './services/practice';
import * as app from './services/student-app';
import * as threads from './services/threads';
import * as words from './services/words';
import * as works from './services/works';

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
const me = (c: StudentContext): files.Actor => ({ role: 'student', studentId: c.student.id, teacherId: c.student.teacherId });

/** Mini App operations on real data. Operations missing here answer 501. */
export const studentHandlers: Partial<Record<OperationId, Handler>> = {
  get_me: (c) => app.me(c.sql, c.student, c.now),
  put_me_settings: (c) => app.putSettings(c.sql, c.student, c.body as never),
  get_home: (c) => app.home(c.sql, c.student, c.now),
  get_progress: (c) => app.stats(c.sql, c.student, num(c.query.days) ?? 30, c.now),
  get_words: (c) => words.listWords(c.sql, c.student.id, { ...c.query, offset: num(c.query.offset), limit: num(c.query.limit) }),
  get_words_id: (c) => words.getWord(c.sql, c.student.id, c.path.id),
  put_words_id_favorite: (c) => words.setFavorite(c.sql, c.student.id, c.path.id, c.body as never),
  get_words_id_audio: async () => {
    throw fail(404, 'NO_AUDIO', 'No recording for this word');
  },
  get_decks: (c) => decks.studentDecks(c.sql, c.student.id),
  get_decks_id: (c) => decks.studentDeck(c.sql, c.student.id, c.path.id),
  get_lessons: (c) => lessons.studentLessons(c.sql, c.student.id, { offset: num(c.query.offset), limit: num(c.query.limit), q: c.query.q, from: c.query.from, to: c.query.to }, c.now),
  get_lessons_id: (c) => lessons.studentLesson(c.sql, c.student.id, c.path.id, c.now),
  get_assignments: (c) => works.studentAssignments(c.sql, c.student.id, { offset: num(c.query.offset), limit: num(c.query.limit) }, c.now),
  get_assignments_id: (c) => works.studentAssignment(c.sql, c.student.id, c.path.id, c.now),
  post_assignments_id_open: (c) => works.openAssignment(c.sql, c.student.id, c.path.id, c.now),
  post_assignments_id_submissions: (c) => works.submit(c.sql, c.student, c.path.id, c.body as never, c.now),
  post_files: (c) => files.createUpload(c.sql, me(c), c.body as never, c.now),
  post_files_id_complete: (c) => files.completeUpload(c.sql, me(c), c.path.id),
  get_files_id: (c) => files.fileUrl(c.sql, me(c), c.path.id, c.now),
  post_practice: (c) => practice.startPractice(c.sql, c.student, c.body as never, c.now),
  get_practice_id: (c) => practice.getPractice(c.sql, c.student, c.path.id),
  post_practice_id_answers: (c) => practice.answer(c.sql, c.student, c.path.id, c.body as never, c.now),
  get_threads: (c) => threads.studentThreads(c.sql, c.student.id, { offset: num(c.query.offset), limit: num(c.query.limit) }),
  post_threads: (c) => threads.createThread(c.sql, c.student, c.body as never, c.now),
  post_threads_id_messages: (c) => threads.studentMessage(c.sql, c.student, c.path.id, c.body as never, c.now),
};
