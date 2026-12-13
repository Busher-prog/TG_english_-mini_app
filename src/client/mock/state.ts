import type { Content, Context, Message, Settings, Start, Student, Submission, Task, Term } from '../types';
import type { Rating } from '@/domain/srs';

/**
 * Internal demo storage. Mirrors the SQL schema (db/migrations/001_init.sql) closely enough that
 * the handlers read like the future server services. Never serialized to the UI directly.
 */

export interface DbWord {
  id: string;
  term: Term;
  normalized: string;
  sense: string;
  stage: number;
  revision: number;
  favorite: boolean;
  dueAt?: string;
  createdAt: string;
  source: 'teacher' | 'student';
  lessonIds: string[];
}

export interface DbLesson {
  id: string;
  version: number;
  content: Content;
  wordIds: string[];
  assignmentId?: string;
  publishedAt: string;
}

export interface DbAssignment {
  id: string;
  lessonId?: string;
  task: Task;
  state: 'todo' | 'submitted' | 'returned' | 'checked';
  submissions: Submission[];
  assignedAt: string;
}

export interface DbThread {
  id: string;
  category: string;
  context?: Context;
  messages: Message[];
  createdAt: string;
}

export type QueueKind = 'cards' | 'choice' | 'writing' | 'match';

export interface QueueOption {
  id: string;
  text: string;
  wordId: string;
}

export interface QueueItem {
  wordId: string;
  kind: QueueKind;
  /** Which side is shown: "en" shows English and asks for the native side. */
  side: 'en' | 'native';
  revision: number;
  prompt: string;
  options?: QueueOption[];
  accepted?: string[];
  solution?: string;
  /** Re-shown after `again` in the same session. */
  requeued?: boolean;
}

export interface DbPractice {
  id: string;
  start: Start;
  createdAt: string;
  finishedAt?: string;
  queue: QueueItem[];
  /** Number of answered positions. */
  completed: number;
  /** Words rated `again` that may be shown once more at the end. */
  pendingRequeue: { wordId: string; notBefore: string }[];
  activeSeconds: number;
  remembered: number;
  correct: number;
  errors: number;
}

export interface DbAnswer {
  id: string;
  practiceId: string;
  position: number;
  wordId: string;
  mode: QueueKind;
  scope: Start['scope'];
  at: string;
  seconds: number;
  rating?: Rating;
  correct?: boolean;
}

export interface DbFile {
  id: string;
  name: string;
  mime: string;
  bytes: number;
  status: 'pending' | 'ready';
  createdAt: string;
}

export interface DbIdempotency {
  fingerprint: string;
  response: unknown;
  at: string;
}

export interface DbState {
  schema: 1;
  seededAt: string;
  student: Student;
  words: DbWord[];
  lessons: DbLesson[];
  assignments: DbAssignment[];
  threads: DbThread[];
  practices: DbPractice[];
  answers: DbAnswer[];
  files: DbFile[];
  requests: Record<string, DbIdempotency>;
}

export const DEFAULT_SETTINGS: Settings = {
  reminder: true,
  localTime: '17:00',
  quietStart: '21:00',
  quietEnd: '08:00',
  ui: 'en',
  theme: 'auto',
  autoplay: false,
  hideExample: false,
};
