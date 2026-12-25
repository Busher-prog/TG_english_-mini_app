import { englishAnswers, checkWriting, nativeAnswers } from '@/domain/grading';
import { normalize, normalizeAnswer } from '@/domain/normalization';
import { isDifficult, isRemembered, REQUEUE_DELAY_MS, schedule, statusOf, type Rating } from '@/domain/srs';
import { bestStreak, currentStreak, qualifies } from '@/domain/streak';
import { addDays, isValidTime, localDate } from '@/domain/time';
import { GROUP_NAME_MAX, STATUS_CHANGES, studentStatus } from '@/domain/student-status';
import { checkGroupInput, checkProfile, defaultSettingsFor as DEFAULT_SETTINGS_FOR } from '@/domain/profile';
import { routes, type OperationId } from '../generated/routes';
import { ApiError, newId } from '../errors';
import type {
  Assignment,
  CallArgs,
  Content,
  Day,
  Draft,
  Editor,
  Group,
  Home,
  Item,
  Lesson,
  Payload,
  Practice,
  Profile,
  ResponseBody,
  Result,
  Settings,
  Start,
  Stats,
  Student,
  Task,
  Term,
  Thread,
  Word,
} from '../types';
import { generateLesson, lookupTerm } from './ai';
import { createSeed } from './seed';
import { SCHEMA_VERSION, type DbAssignment, type DbGroup, type DbLesson, type DbPractice, type DbState, type DbStudent, type DbWord, type QueueItem, type QueueKind } from './state';

export interface StateStore {
  load(): DbState | null;
  save(state: DbState): void;
  clear(): void;
}

export interface BlobChecker {
  /** Size of an uploaded object, or null if nothing was uploaded under this id. */
  size(id: string): Promise<number | null>;
}

export interface MockServerOptions {
  store: StateStore;
  blobs: BlobChecker;
  now?: () => Date;
  random?: () => number;
  /** Telegram bot for invite links (t.me/<bot>?start=<token>). */
  botUsername?: string;
}

export type Role = 'student' | 'teacher';

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const FILE_MIMES = new Set(['application/pdf', 'image/jpeg', 'image/png', 'audio/ogg', 'audio/mpeg']);
const IDEMPOTENCY_TTL_MS = 24 * 3_600_000;
const INVITE_TTL_MS = 24 * 3_600_000;
const MAX_BATCH = 200;
const BLOCK_KINDS = ['summary', 'takeaways', 'grammar', 'mistakes', 'link'] as const;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
/** Responses that must not be kept in the idempotency cache (TECH_SPEC: open invites). */
const UNCACHED: ReadonlySet<OperationId> = new Set(['post_teacher_students_id_invite']);

type Handler = (args: CallArgs<OperationId>) => unknown | Promise<unknown>;

/**
 * Demo implementation of the HTTP API (docs/TECH_SPEC.md) for both roles. It enforces the same
 * rules as the future server: roles, ownership (a foreign id is 404), validation, error codes,
 * idempotency, SRS scheduling, practice queues, lesson publishing and rollback of failed writes.
 * The student role acts as `currentStudentId`, which stands in for the Telegram session.
 */
export class MockServer {
  private state: DbState;
  private readonly store: StateStore;
  private readonly blobs: BlobChecker;
  private readonly now: () => Date;
  private readonly random: () => number;
  private readonly bot: string;
  private readonly handlers: Partial<Record<OperationId, Handler>>;
  /** Student the current call is scoped to. */
  private sid = '';
  private role: Role = 'student';

  constructor(options: MockServerOptions) {
    this.store = options.store;
    this.blobs = options.blobs;
    this.now = options.now ?? (() => new Date());
    this.random = options.random ?? Math.random;
    this.bot = options.botUsername ?? 'MyLumyBot';
    this.state = this.load();
    this.store.save(this.state);
    this.handlers = this.buildHandlers();
  }

  private load(): DbState {
    const stored = this.store.load();
    return stored && stored.schema === SCHEMA_VERSION ? stored : createSeed(this.now());
  }

  async call<K extends OperationId>(op: K, args: CallArgs<K> = {}, role: Role = 'student'): Promise<ResponseBody<K>> {
    // Another tab (student app or admin) may have written in between: always start from storage.
    this.state = this.load();
    const route = routes[op];
    if (route.role !== 'both' && route.role !== role) {
      throw fail(403, 'FORBIDDEN', route.role === 'teacher' ? 'Teacher role required' : 'Student role required');
    }
    const handler = this.handlers[op];
    if (!handler) throw fail(403, 'FORBIDDEN', 'Operation not available');
    this.role = role;
    this.sid = '';
    const actor = role === 'student' ? this.enterStudent() : 'teacher';
    const isWrite = route.method !== 'GET';
    const key = args.idempotencyKey && !UNCACHED.has(op) ? `${role}:${actor}:${op}:${args.idempotencyKey}` : null;
    const fingerprint = JSON.stringify({ path: args.path ?? null, query: args.query ?? null, body: args.body ?? null });
    if (key) {
      this.pruneRequests();
      const cached = this.state.requests[key];
      if (cached) {
        if (cached.fingerprint !== fingerprint) throw fail(409, 'KEY_REUSED', 'Idempotency-Key was used with a different request');
        return structuredClone(cached.response) as ResponseBody<K>;
      }
    }
    // A failed write changes nothing (one transaction per request).
    const snapshot = isWrite ? structuredClone(this.state) : null;
    try {
      const response = await handler(args as CallArgs<OperationId>);
      if (key) this.state.requests[key] = { fingerprint, response: structuredClone(response), at: this.now().toISOString() };
      if (isWrite) this.persist();
      return response as ResponseBody<K>;
    } catch (e) {
      if (snapshot) this.state = snapshot;
      throw e;
    }
  }

  /** The student session: the demo stand-in for a verified Telegram user. */
  private enterStudent(): string {
    const s = this.state.students.find((x) => x.id === this.state.currentStudentId);
    if (!s || !s.linked) throw fail(401, 'UNAUTHORIZED', 'Open the app from the Telegram bot');
    if (!s.profile.active) throw fail(401, 'INACTIVE', 'Profile is not active');
    this.sid = s.id;
    return s.id;
  }

  // ---------------------------------------------------------------------------------------
  // Demo-only helpers (not part of the contract). They stand in for the Telegram bot and let
  // the student app try teacher-side reactions without the admin panel.
  // ---------------------------------------------------------------------------------------

  resetDemo(): void {
    this.store.clear();
    this.state = createSeed(this.now());
    this.persist();
  }

  /** Which student the Mini App acts as. */
  demoCurrentStudent(): { id: string; firstName: string } | null {
    this.state = this.load();
    const s = this.state.students.find((x) => x.id === this.state.currentStudentId);
    return s ? { id: s.id, firstName: s.profile.firstName } : null;
  }

  /** Open the Mini App as another linked, active student (the bot does this by Telegram ID). */
  demoOpenAs(studentId: string): boolean {
    this.state = this.load();
    const s = this.state.students.find((x) => x.id === studentId);
    if (!s || !s.linked || !s.profile.active) return false;
    this.state.currentStudentId = s.id;
    this.persist();
    return true;
  }

  /** The bot's confirmation step: a valid, unused invite links the student. */
  demoAcceptInvite(studentId: string): boolean {
    this.state = this.load();
    const s = this.state.students.find((x) => x.id === studentId);
    if (!s || s.linked || !s.invite || Date.parse(s.invite.expiresAt) < this.now().getTime()) return false;
    s.linked = true;
    s.consentAt = this.now().toISOString();
    delete s.invite;
    this.persist();
    return true;
  }

  /** Teacher reviews the latest submitted homework of the current student. */
  demoReview(decision: 'checked' | 'returned'): boolean {
    this.state = this.load();
    this.enterStudent();
    const target = this.assignments().find((a) => a.state === 'submitted');
    const last = target?.submissions[target.submissions.length - 1];
    if (!target || !last) return false;
    last.review =
      decision === 'checked'
        ? { decision, comment: 'Well done! Clear sentences and good use of the new words.', grade: '10/12' }
        : { decision, comment: 'Good start! Please add two more sentences and check the verb forms.' };
    last.reviewedAt = this.now().toISOString();
    target.state = decision;
    this.persist();
    return true;
  }

  /** Teacher answers the oldest unanswered question of the current student. */
  demoReply(): boolean {
    this.state = this.load();
    this.enterStudent();
    const thread = this.threads()
      .filter((t) => t.messages[t.messages.length - 1]?.author === 'student')
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0];
    if (!thread) return false;
    thread.messages.push({
      id: newId(),
      author: 'teacher',
      sentAt: this.now().toISOString(),
      payload: { text: 'Thanks for the question! Let’s look at it together at our next lesson, and here is a short answer: practise it in 3 sentences of your own.', fileIds: [] },
    });
    this.persist();
    return true;
  }

  // ---------------------------------------------------------------------------------------

  private persist(): void {
    this.store.save(this.state);
  }

  private pruneRequests(): void {
    const limit = this.now().getTime() - IDEMPOTENCY_TTL_MS;
    for (const [k, v] of Object.entries(this.state.requests)) if (Date.parse(v.at) < limit) delete this.state.requests[k];
  }

  // --- Scope: everything a student call touches is filtered by this.sid --------------------

  private me(): DbStudent {
    const s = this.state.students.find((x) => x.id === this.sid);
    if (!s) throw fail(404, 'NOT_FOUND', 'Student not found');
    return s;
  }

  private withStudent<T>(id: string, fn: () => T): T {
    const prev = this.sid;
    this.sid = id;
    try {
      return fn();
    } finally {
      this.sid = prev;
    }
  }

  private words(): DbWord[] {
    return this.state.words.filter((w) => w.studentId === this.sid);
  }

  private answers() {
    return this.state.answers.filter((a) => a.studentId === this.sid);
  }

  private practices(): DbPractice[] {
    return this.state.practices.filter((p) => p.studentId === this.sid);
  }

  private assignments(): DbAssignment[] {
    return this.state.assignments.filter((a) => a.studentId === this.sid);
  }

  private threads() {
    return this.state.threads.filter((t) => t.studentId === this.sid);
  }

  /** Published snapshots this student received. Drafts are never visible to students. */
  private lessons(): { id: string; version: number; content: Content }[] {
    return this.state.lessons
      .filter((l) => l.published && l.publishedVersion !== undefined && l.recipients.includes(this.sid))
      .map((l) => ({ id: l.id, version: l.publishedVersion!, content: l.published! }));
  }

  private studentDto(s: DbStudent): Student {
    const now = this.now();
    const invite = s.invite && new Date(s.invite.expiresAt) > now ? s.invite.expiresAt : undefined;
    return {
      id: s.id,
      profile: structuredClone(s.profile),
      settings: structuredClone(s.settings),
      linked: s.linked,
      ...(s.consentAt ? { consentAt: s.consentAt } : {}),
      status: studentStatus({ archived: Boolean(s.archived), active: s.profile.active, linked: s.linked, inviteExpiresAt: invite, now }),
      groupIds: this.state.groups.filter((g) => g.studentIds.includes(s.id)).map((g) => g.id),
      ...(invite && !s.linked ? { inviteExpiresAt: invite } : {}),
      createdAt: s.createdAt,
    };
  }

  private groupDto(g: DbGroup): Group {
    return { id: g.id, name: g.name, studentIds: [...g.studentIds], createdAt: g.createdAt };
  }

  private checkGroup(body: { name?: unknown; studentIds?: unknown } | undefined, except?: string): { name: string; studentIds: string[] } {
    const g = checkGroupInput(body, GROUP_NAME_MAX);
    if (this.state.groups.some((x) => x.id !== except && x.name.toLowerCase() === g.name.toLowerCase())) throw fail(409, 'DUPLICATE', 'A group with this name already exists');
    for (const id of g.studentIds) this.studentById(id);
    return g;
  }

  private get tz(): string {
    return this.me().profile.timezone;
  }

  private today(): string {
    return localDate(this.now(), this.tz);
  }

  private dateOf(iso: string): string {
    return localDate(new Date(iso), this.tz);
  }

  private cardRatings(wordId: string): Rating[] {
    return this.answers().filter((a) => a.wordId === wordId && a.mode === 'cards' && a.rating).map((a) => a.rating!);
  }

  private wordDto(w: DbWord): Word {
    return {
      id: w.id,
      term: structuredClone(w.term),
      stage: w.stage,
      revision: w.revision,
      favorite: w.favorite,
      difficult: isDifficult(this.cardRatings(w.id)),
      ...(w.dueAt ? { dueAt: w.dueAt } : {}),
      createdAt: w.createdAt,
      source: w.source,
      lessonIds: [...w.lessonIds],
    };
  }

  private findWord(id: unknown): DbWord {
    const w = this.words().find((x) => x.id === id);
    if (!w) throw fail(404, 'NOT_FOUND', 'Word not found');
    return w;
  }

  private lessonDto(id: string): Lesson {
    const l = this.lessons().find((x) => x.id === id);
    if (!l) throw fail(404, 'NOT_FOUND', 'Lesson not found');
    const wordIds = this.words().filter((w) => w.lessonIds.includes(id)).map((w) => w.id);
    const assignmentId = this.assignments().find((a) => a.lessonId === id)?.id;
    return { id: l.id, version: l.version, content: structuredClone(l.content), wordIds, ...(assignmentId ? { assignmentId } : {}) };
  }

  private sortedLessons() {
    return [...this.lessons()].sort((a, b) => b.content.date.localeCompare(a.content.date) || b.id.localeCompare(a.id));
  }

  private assignmentDto(a: DbAssignment): Assignment {
    const due = a.task.dueAt ? Date.parse(a.task.dueAt) : Infinity;
    return {
      id: a.id,
      studentId: a.studentId,
      ...(a.lessonId ? { lessonId: a.lessonId } : {}),
      task: structuredClone(a.task),
      state: a.state,
      overdue: (a.state === 'todo' || a.state === 'returned') && due < this.now().getTime(),
      submissions: structuredClone(a.submissions),
    };
  }

  private threadDto(t: DbState['threads'][number]): Thread {
    return {
      id: t.id,
      studentId: t.studentId,
      category: t.category,
      ...(t.context ? { context: { ...t.context } } : {}),
      messages: structuredClone(t.messages),
    };
  }

  /** Distinct words first rated (cards) on the local day. */
  private introducedToday(): number {
    const today = this.today();
    const first = new Map<string, string>();
    for (const a of this.answers()) if (a.mode === 'cards' && !first.has(a.wordId)) first.set(a.wordId, a.at);
    return [...first.values()].filter((at) => this.dateOf(at) === today).length;
  }

  private newAllowance(): number {
    return Math.max(0, this.me().profile.dailyLimit - this.introducedToday());
  }

  private dueWords(): DbWord[] {
    const now = this.now().getTime();
    return this.words()
      .filter((w) => w.stage > 0 && w.dueAt && Date.parse(w.dueAt) <= now)
      .sort((a, b) => a.dueAt!.localeCompare(b.dueAt!) || a.id.localeCompare(b.id));
  }

  private newWords(): DbWord[] {
    return this.words()
      .filter((w) => w.stage === 0)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  }

  private stats(days: number): Stats {
    const facts = new Map<string, { dailyFinished: boolean; cardAnswers: number; submitted: boolean; reviewed: number; seconds: number; added: number }>();
    const fact = (date: string) => {
      let f = facts.get(date);
      if (!f) facts.set(date, (f = { dailyFinished: false, cardAnswers: 0, submitted: false, reviewed: 0, seconds: 0, added: 0 }));
      return f;
    };
    for (const a of this.answers()) {
      const f = fact(this.dateOf(a.at));
      f.reviewed++;
      f.seconds += a.seconds;
      if (a.mode === 'cards') f.cardAnswers++;
    }
    for (const p of this.practices()) {
      if (p.finishedAt && p.start.scope === 'daily' && p.completed > 0) fact(this.dateOf(p.finishedAt)).dailyFinished = true;
    }
    for (const a of this.assignments()) for (const s of a.submissions) fact(this.dateOf(s.submittedAt)).submitted = true;
    for (const w of this.words()) fact(this.dateOf(w.createdAt)).added++;

    const qualified = new Set([...facts].filter(([, f]) => qualifies(f)).map(([d]) => d));
    const today = this.today();
    const list: Day[] = [];
    for (let i = days - 1; i >= 0; i--) {
      const date = addDays(today, -i);
      const f = facts.get(date);
      list.push({ date, reviewed: f?.reviewed ?? 0, added: f?.added ?? 0, seconds: f?.seconds ?? 0, qualified: qualified.has(date) });
    }
    const tests = this.answers().filter((a) => a.correct !== undefined);
    return {
      total: this.words().length,
      learned: this.words().filter((w) => statusOf(w.stage) === 'learned').length,
      difficult: this.words().filter((w) => isDifficult(this.cardRatings(w.id))).length,
      streak: currentStreak(qualified, today),
      bestStreak: bestStreak(qualified),
      sessions: this.practices().filter((p) => p.finishedAt && p.completed > 0).length,
      correct: tests.filter((a) => a.correct).length,
      tested: tests.length,
      homeworkDone: this.assignments().filter((a) => a.state === 'checked' || a.state === 'submitted').length,
      days: list,
    };
  }

  // --- Practice ---------------------------------------------------------------------------

  private shuffle<T>(items: T[]): T[] {
    const a = [...items];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(this.random() * (i + 1));
      [a[i], a[j]] = [a[j]!, a[i]!];
    }
    return a;
  }

  private candidates(start: Start, mode: QueueKind): DbWord[] {
    const words = this.words();
    switch (start.scope) {
      case 'daily': {
        const fresh = mode === 'cards' ? this.newWords().slice(0, this.newAllowance()) : this.newWords();
        return [...this.dueWords(), ...fresh];
      }
      case 'new':
        return mode === 'cards' ? this.newWords().slice(0, this.newAllowance()) : this.newWords();
      case 'difficult':
        return this.shuffle(words.filter((w) => isDifficult(this.cardRatings(w.id))));
      case 'favorites':
        return this.shuffle(words.filter((w) => w.favorite));
      case 'last': {
        const last = this.sortedLessons()[0];
        return last ? this.shuffle(words.filter((w) => w.lessonIds.includes(last.id))) : [];
      }
      case 'custom': {
        let list = words;
        if (start.lessonId) {
          if (!this.lessons().some((l) => l.id === start.lessonId)) throw fail(404, 'NOT_FOUND', 'Lesson not found');
          list = list.filter((w) => w.lessonIds.includes(start.lessonId!));
        }
        if (start.topic) list = list.filter((w) => normalize(w.term.topic ?? '') === normalize(start.topic!));
        if (start.wordIds?.length) {
          const ids = new Set(start.wordIds);
          if ([...ids].some((id) => !words.some((w) => w.id === id))) throw fail(404, 'NOT_FOUND', 'Word not found');
          list = list.filter((w) => ids.has(w.id));
        }
        return this.shuffle(list);
      }
      case 'mistakes': {
        if (!start.previousId) throw fail(422, 'VALIDATION', 'previousId is required for scope=mistakes');
        if (!this.practices().some((p) => p.id === start.previousId)) throw fail(404, 'NOT_FOUND', 'Practice not found');
        const ids = new Set(
          this.answers()
            .filter((a) => a.practiceId === start.previousId && (a.rating === 'again' || a.rating === 'hard' || a.correct === false))
            .map((a) => a.wordId),
        );
        return words.filter((w) => ids.has(w.id));
      }
    }
  }

  private side(direction: Start['direction']): 'en' | 'native' {
    if (direction === 'mixed') return this.random() < 0.5 ? 'en' : 'native';
    return direction;
  }

  private text(w: DbWord, side: 'en' | 'native'): string {
    return side === 'en' ? w.term.en : w.term.translation;
  }

  private buildQueue(start: Start, picked: DbWord[]): QueueItem[] {
    const mode = start.mode;
    if (mode === 'cards') {
      return picked.map((w) => {
        const side = this.side(start.direction);
        return { wordId: w.id, kind: 'cards', side, revision: w.revision, prompt: this.text(w, side) };
      });
    }
    if (mode === 'writing') {
      return picked.map((w) => {
        // side = what is shown; the student types the other side.
        const side = this.side(start.direction);
        return {
          wordId: w.id,
          kind: 'writing',
          side,
          revision: w.revision,
          prompt: this.text(w, side),
          accepted: side === 'en' ? nativeAnswers(w.term) : englishAnswers(w.term),
          solution: side === 'en' ? w.term.translation : w.term.en,
        };
      });
    }
    if (mode === 'choice') {
      return picked.map((w) => {
        const side = this.side(start.direction);
        const answerSide = side === 'en' ? 'native' : 'en';
        const correct = this.text(w, answerSide);
        const seen = new Set([normalize(correct)]);
        const distractors: DbWord[] = [];
        for (const d of this.shuffle(this.words().filter((x) => x.id !== w.id))) {
          const key = normalize(this.text(d, answerSide));
          if (seen.has(key)) continue;
          seen.add(key);
          distractors.push(d);
          if (distractors.length === 3) break;
        }
        if (distractors.length < 3) throw fail(422, 'NOT_ENOUGH_WORDS', 'At least 4 different words are needed');
        const options = this.shuffle([w, ...distractors]).map((x) => ({ id: newId(), text: this.text(x, answerSide), wordId: x.id }));
        return { wordId: w.id, kind: 'choice', side, revision: w.revision, prompt: this.text(w, side), options, solution: correct };
      });
    }
    // match: groups of 5 distinct pairs, one position per pair.
    const side = start.direction === 'native' ? 'native' : 'en';
    const answerSide = side === 'en' ? 'native' : 'en';
    const distinct: DbWord[] = [];
    const seenPrompt = new Set<string>();
    const seenAnswer = new Set<string>();
    for (const w of picked) {
      const p = normalize(this.text(w, side));
      const a = normalize(this.text(w, answerSide));
      if (seenPrompt.has(p) || seenAnswer.has(a)) continue;
      seenPrompt.add(p);
      seenAnswer.add(a);
      distinct.push(w);
    }
    const usable = distinct.slice(0, Math.floor(distinct.length / 5) * 5);
    if (usable.length < 5) throw fail(422, 'NOT_ENOUGH_WORDS', 'At least 5 different words are needed');
    const queue: QueueItem[] = [];
    for (let g = 0; g < usable.length; g += 5) {
      const group = usable.slice(g, g + 5);
      group.forEach((w, j) => {
        const remaining = group.slice(j);
        queue.push({
          wordId: w.id,
          kind: 'match',
          side,
          revision: w.revision,
          prompt: this.text(w, side),
          options: this.shuffle(remaining).map((x) => ({ id: newId(), text: this.text(x, answerSide), wordId: x.id })),
          solution: this.text(w, answerSide),
        });
      });
    }
    return queue;
  }

  private itemDto(p: DbPractice, position: number): Item | undefined {
    const q = p.queue[position];
    if (!q) return undefined;
    const item: Item = { position, prompt: q.prompt };
    if (q.kind === 'cards') item.word = this.wordDto(this.findWord(q.wordId));
    if (q.options) item.options = q.options.map((o) => ({ id: o.id, text: o.text }));
    return item;
  }

  private practiceDto(p: DbPractice): Practice {
    const finished = Boolean(p.finishedAt);
    const next = finished ? undefined : this.itemDto(p, p.completed);
    return {
      id: p.id,
      total: p.queue.length,
      completed: p.completed,
      activeSeconds: p.activeSeconds,
      ...(next ? { next } : {}),
      finished,
      remembered: p.remembered,
      correct: p.correct,
      errors: p.errors,
    };
  }

  private findPractice(id: unknown): DbPractice {
    const p = this.practices().find((x) => x.id === id);
    if (!p) throw fail(404, 'NOT_FOUND', 'Practice not found');
    return p;
  }

  private startPractice(body: Start | undefined): Practice {
    if (!body) throw fail(400, 'BAD_JSON', 'Body is required');
    const modes = ['cards', 'choice', 'writing', 'match'] as const;
    const scopes = ['daily', 'new', 'difficult', 'favorites', 'last', 'custom', 'mistakes'] as const;
    const directions = ['en', 'native', 'mixed'] as const;
    if (!modes.includes(body.mode) || !scopes.includes(body.scope) || !directions.includes(body.direction)) {
      throw fail(422, 'VALIDATION', 'Unknown mode, scope or direction');
    }
    if (body.limit !== undefined && (!Number.isInteger(body.limit) || body.limit < 1 || body.limit > 100)) {
      throw fail(422, 'VALIDATION', 'limit must be 1–100');
    }
    const all = this.candidates(body, body.mode);
    const defaultLimit = body.scope === 'daily' ? 100 : 20;
    const picked = all.slice(0, body.limit ?? defaultLimit);
    if (!picked.length) throw fail(422, 'NO_ITEMS', 'Nothing to practise right now');
    const queue = this.buildQueue(body, body.mode === 'match' ? all.slice(0, Math.max(5, body.limit ?? defaultLimit)) : picked);
    const practice: DbPractice = {
      id: newId(),
      studentId: this.sid,
      start: structuredClone(body),
      createdAt: this.now().toISOString(),
      queue,
      completed: 0,
      pendingRequeue: [],
      activeSeconds: 0,
      remembered: 0,
      correct: 0,
      errors: 0,
    };
    this.state.practices.push(practice);
    return this.practiceDto(practice);
  }

  private answer(id: unknown, body: CallArgs<'post_practice_id_answers'>['body']): Result {
    if (!body) throw fail(400, 'BAD_JSON', 'Body is required');
    const p = this.findPractice(id);
    if (p.finishedAt) throw fail(409, 'FINISHED', 'Practice is already finished');
    if (!Number.isInteger(body.position) || !Number.isFinite(body.seconds)) throw fail(422, 'VALIDATION', 'position and seconds are required');
    if (body.position !== p.completed) throw fail(409, 'STALE_ITEM', 'Refresh the practice');
    const item = p.queue[body.position]!;
    const word = this.findWord(item.wordId);
    const seconds = Math.max(0, Math.min(120, Math.round(body.seconds)));
    const now = this.now();
    const result: Result = { practice: undefined as unknown as Practice };

    if (item.kind === 'cards') {
      if (!body.rating || body.optionId !== undefined || body.text !== undefined) throw fail(422, 'VALIDATION', 'Cards accept only rating');
      if (!['again', 'hard', 'good', 'easy'].includes(body.rating)) throw fail(422, 'VALIDATION', 'Unknown rating');
      if (word.revision !== item.revision) throw fail(409, 'STALE_ITEM', 'Refresh the practice');
      const next = schedule(word.stage, body.rating, now);
      word.stage = next.stage;
      word.dueAt = next.dueAt.toISOString();
      word.revision += 1;
      if (isRemembered(body.rating)) p.remembered++;
      else p.errors++;
      if (body.rating === 'again' && !item.requeued && !p.pendingRequeue.some((r) => r.wordId === word.id)) {
        p.pendingRequeue.push({ wordId: word.id, notBefore: new Date(now.getTime() + REQUEUE_DELAY_MS).toISOString() });
      }
      this.state.answers.push({ id: newId(), studentId: this.sid, practiceId: p.id, position: body.position, wordId: word.id, mode: 'cards', scope: p.start.scope, at: now.toISOString(), seconds, rating: body.rating });
      result.stage = word.stage;
      result.dueAt = word.dueAt;
    } else {
      if (body.rating !== undefined) throw fail(422, 'VALIDATION', 'Tests do not accept rating');
      let correct: boolean;
      if (item.kind === 'writing') {
        if (typeof body.text !== 'string' || body.optionId !== undefined) throw fail(422, 'VALIDATION', 'Writing requires text');
        correct = checkWriting(body.text, item.accepted ?? []);
      } else {
        if (!body.optionId || body.text !== undefined) throw fail(422, 'VALIDATION', 'optionId is required');
        const option = item.options?.find((o) => o.id === body.optionId);
        if (!option) throw fail(422, 'VALIDATION', 'Unknown option');
        correct = option.wordId === item.wordId || normalizeAnswer(option.text) === normalizeAnswer(item.solution ?? '');
      }
      if (correct) p.correct++;
      else p.errors++;
      this.state.answers.push({ id: newId(), studentId: this.sid, practiceId: p.id, position: body.position, wordId: word.id, mode: item.kind, scope: p.start.scope, at: now.toISOString(), seconds, correct });
      result.correct = correct;
      if (item.solution !== undefined) result.solution = item.solution;
    }

    p.completed++;
    p.activeSeconds += seconds;
    if (p.completed === p.queue.length) {
      // Re-show `again` cards once at the end, if 10 minutes have passed; otherwise next session.
      const ready = p.pendingRequeue.filter((r) => Date.parse(r.notBefore) <= now.getTime());
      p.pendingRequeue = [];
      for (const r of ready) {
        const w = this.findWord(r.wordId);
        const side = this.side(p.start.direction);
        p.queue.push({ wordId: w.id, kind: 'cards', side, revision: w.revision, prompt: this.text(w, side), requeued: true });
      }
      if (p.completed === p.queue.length) p.finishedAt = now.toISOString();
    }
    result.practice = this.practiceDto(p);
    return result;
  }

  private queryWords(query?: { q?: string; filter?: string; lessonId?: string; topic?: string; sort?: string }): DbWord[] {
    let list = [...this.words()];
    const q = query?.q ? normalize(query.q) : '';
    if (q) list = list.filter((w) => w.normalized.includes(q) || normalize(w.term.translation).includes(q));
    switch (query?.filter) {
      case 'new':
      case 'learning':
      case 'learned':
        list = list.filter((w) => statusOf(w.stage) === query.filter);
        break;
      case 'difficult':
        list = list.filter((w) => isDifficult(this.cardRatings(w.id)));
        break;
      case 'favorites':
        list = list.filter((w) => w.favorite);
        break;
    }
    if (query?.lessonId) list = list.filter((w) => w.lessonIds.includes(query.lessonId!));
    if (query?.topic) list = list.filter((w) => normalize(w.term.topic ?? '') === normalize(query.topic!));
    if (query?.sort === 'alpha') list.sort((a, b) => a.normalized.localeCompare(b.normalized) || a.id.localeCompare(b.id));
    else list.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
    return list;
  }

  // --- Payloads & files -------------------------------------------------------------------

  private checkPayload(payload: Payload | undefined): Payload {
    if (!payload || !Array.isArray(payload.fileIds)) throw fail(400, 'BAD_JSON', 'payload.fileIds is required');
    const text = payload.text?.trim() ?? '';
    if (!text && payload.fileIds.length === 0) throw fail(422, 'EMPTY', 'Add text or a file');
    for (const fid of payload.fileIds) {
      const f = this.state.files.find((x) => x.id === fid);
      if (!f) throw fail(404, 'NOT_FOUND', 'File not found');
      if (f.status !== 'ready') throw fail(422, 'FILE_NOT_READY', 'File upload is not complete');
    }
    return { ...(text ? { text } : {}), fileIds: [...payload.fileIds] };
  }

  private checkTerm(term: Term | undefined): Term {
    if (!term) throw fail(400, 'BAD_JSON', 'Body is required');
    const en = term.en?.trim() ?? '';
    const translation = term.translation?.trim() ?? '';
    if (!en || !translation) throw fail(422, 'VALIDATION', 'English and translation are required');
    if (!Array.isArray(term.examples)) throw fail(422, 'VALIDATION', 'examples must be an array');
    if (term.examples.length > 3) throw fail(422, 'VALIDATION', 'At most three examples');
    const examples = term.examples
      .map((e) => ({ en: e.en?.trim() ?? '', translation: e.translation?.trim() ?? '' }))
      .filter((e) => e.en);
    const clean: Term = { en, translation, examples };
    for (const k of ['sense', 'ipa', 'pos', 'topic'] as const) {
      const v = term[k]?.trim();
      if (v) clean[k] = v;
    }
    const accepted = term.accepted?.map((a) => a.trim()).filter(Boolean);
    if (accepted?.length) clean.accepted = accepted;
    return clean;
  }

  // --- Teacher: validation and helpers ------------------------------------------------------

  /** One teacher in v1: every student belongs to them. Unknown ids are 404. */
  private studentById(id: unknown): DbStudent {
    const s = this.state.students.find((x) => x.id === id);
    if (!s) throw fail(404, 'NOT_FOUND', 'Student not found');
    return s;
  }

  private checkProfile(p: Profile | undefined): Profile {
    return checkProfile(p);
  }

  private checkFiles(ids: unknown): string[] {
    if (!Array.isArray(ids)) throw fail(422, 'VALIDATION', 'fileIds must be an array');
    for (const fid of ids) {
      const f = this.state.files.find((x) => x.id === fid);
      if (!f) throw fail(404, 'NOT_FOUND', 'File not found');
      if (f.status !== 'ready') throw fail(422, 'FILE_NOT_READY', 'File upload is not complete');
    }
    return [...(ids as string[])];
  }

  private checkTask(t: Task | undefined): Task {
    if (!t || typeof t !== 'object') throw fail(400, 'BAD_JSON', 'Task is required');
    const title = t.title?.trim() ?? '';
    const description = t.description?.trim() ?? '';
    if (!title || !description) throw fail(422, 'VALIDATION', 'Homework needs a title and a description');
    if (t.dueAt !== undefined && Number.isNaN(Date.parse(t.dueAt))) throw fail(422, 'VALIDATION', 'Invalid due date');
    return { title, description, ...(t.dueAt ? { dueAt: new Date(t.dueAt).toISOString() } : {}), fileIds: this.checkFiles(t.fileIds) };
  }

  private checkRecipients(ids: unknown): string[] {
    if (!Array.isArray(ids) || ids.length === 0) throw fail(422, 'VALIDATION', 'Choose at least one student');
    const unique = [...new Set(ids as string[])];
    for (const id of unique) this.studentById(id);
    return unique;
  }

  private checkDraft(d: Draft | undefined): Draft {
    if (!d || typeof d !== 'object' || !d.content) throw fail(400, 'BAD_JSON', 'Body is required');
    const studentIds = this.checkRecipients(d.studentIds);
    const c = d.content;
    if (typeof c.title !== 'string' || c.title.length > 120) throw fail(422, 'VALIDATION', 'Title is too long');
    if (typeof c.date !== 'string' || !DATE_RE.test(c.date) || Number.isNaN(Date.parse(c.date))) throw fail(422, 'VALIDATION', 'Date must be YYYY-MM-DD');
    if (!Array.isArray(c.blocks) || !Array.isArray(c.terms)) throw fail(422, 'VALIDATION', 'blocks and terms must be arrays');
    const blocks = c.blocks.map((b) => {
      if (!BLOCK_KINDS.includes(b.kind)) throw fail(422, 'VALIDATION', 'Unknown block');
      const text = typeof b.text === 'string' ? b.text.trim() : '';
      if (b.kind === 'link') {
        if (!b.url || !/^https?:\/\/\S+$/.test(b.url.trim())) throw fail(422, 'VALIDATION', 'A link needs an http(s) URL');
        return { kind: b.kind, text: text || b.url.trim(), url: b.url.trim() };
      }
      if (!text) throw fail(422, 'VALIDATION', 'Remove empty sections or fill them in');
      return { kind: b.kind, text };
    });
    if (c.terms.length > MAX_BATCH) throw fail(422, 'VALIDATION', `At most ${MAX_BATCH} words`);
    const seen = new Set<string>();
    const terms = c.terms.map((t) => {
      const clean = this.checkTerm(t);
      const key = `${normalize(clean.en)}|${clean.sense ?? ''}`;
      if (seen.has(key)) throw fail(422, 'DUPLICATE', `“${clean.en}” is in the list twice`);
      seen.add(key);
      return clean;
    });
    const content: Content = {
      title: c.title.trim(),
      date: c.date,
      blocks,
      terms,
      fileIds: this.checkFiles(c.fileIds),
      ...(c.homework ? { homework: this.checkTask(c.homework) } : {}),
    };
    return { studentIds, content };
  }

  private editorDto(l: DbLesson): Editor {
    return { id: l.id, version: l.version, ...(l.publishedVersion !== undefined ? { publishedVersion: l.publishedVersion } : {}), draft: structuredClone(l.draft) };
  }

  private findLesson(id: unknown): DbLesson {
    const l = this.state.lessons.find((x) => x.id === id);
    if (!l) throw fail(404, 'NOT_FOUND', 'Lesson not found');
    return l;
  }

  private lockedRecipients(l: DbLesson, ids: string[]): void {
    if (l.publishedVersion === undefined) return;
    const same = ids.length === l.recipients.length && ids.every((id) => l.recipients.includes(id));
    if (!same) throw fail(409, 'RECIPIENTS_LOCKED', 'Students of a published lesson cannot be changed. Create a separate lesson.');
  }

  /** Personal word for a term: INSERT … ON CONFLICT (student, normalized, sense) DO NOTHING. */
  private ensureWord(studentId: string, term: Term, lessonId?: string): DbWord {
    const normalized = normalize(term.en);
    const sense = term.sense ?? '';
    let w = this.state.words.find((x) => x.studentId === studentId && x.normalized === normalized && x.sense === sense);
    if (!w) {
      w = {
        id: newId(),
        studentId,
        term: structuredClone(term),
        normalized,
        sense,
        stage: 0,
        revision: 0,
        favorite: false,
        createdAt: this.now().toISOString(),
        source: 'teacher',
        lessonIds: [],
      };
      this.state.words.push(w);
    }
    if (lessonId && !w.lessonIds.includes(lessonId)) w.lessonIds.push(lessonId);
    return w;
  }

  /** TECH_SPEC «Публикация»: one transaction; any error rolls everything back (see call()). */
  private publish(id: unknown, version: unknown): Editor {
    const l = this.findLesson(id);
    if (!Number.isInteger(version)) throw fail(422, 'VALIDATION', 'version is required');
    if (version !== l.version) throw fail(409, 'STALE_DRAFT', 'Refresh the lesson before publishing');
    if (l.publishedVersion === l.version) return this.editorDto(l);

    const draft = this.checkDraft(l.draft);
    const c = draft.content;
    if (!c.title) throw fail(422, 'VALIDATION', 'Add a title before publishing');
    this.lockedRecipients(l, draft.studentIds);
    const students = draft.studentIds.map((sid) => this.studentById(sid));
    if (new Set(students.map((s) => s.profile.native)).size > 1) {
      throw fail(422, 'MIXED_LANGUAGES', 'A shared lesson needs students with the same translation language');
    }

    for (const s of students) {
      // Words: insert missing, keep progress of existing ones, rebuild only the lesson links.
      const linked = new Set(c.terms.map((t) => this.ensureWord(s.id, t, l.id).id));
      for (const w of this.state.words) {
        if (w.studentId === s.id && !linked.has(w.id)) w.lessonIds = w.lessonIds.filter((x) => x !== l.id);
      }
      // Homework: one per student per lesson; only `todo` may change.
      const existing = this.state.assignments.find((a) => a.studentId === s.id && a.lessonId === l.id);
      if (c.homework && !existing) {
        this.state.assignments.push({ id: newId(), studentId: s.id, lessonId: l.id, task: structuredClone(c.homework), state: 'todo', submissions: [], assignedAt: this.now().toISOString() });
      } else if (existing && JSON.stringify(existing.task) !== JSON.stringify(c.homework ?? null)) {
        if (existing.state !== 'todo') throw fail(409, 'HOMEWORK_LOCKED', `${s.profile.firstName} has already submitted this homework`);
        if (c.homework) existing.task = structuredClone(c.homework);
        else this.state.assignments = this.state.assignments.filter((a) => a !== existing);
      }
    }

    const at = this.now().toISOString();
    l.published = structuredClone(c);
    l.publishedVersion = l.version;
    l.recipients = [...draft.studentIds];
    l.publishedAt ??= at;
    l.updatedAt = at;
    // The notification outbox (lesson/<id>/<version>/<studentId>) arrives with the bot in stage 4.
    return this.editorDto(l);
  }

  private lastActive(): string | undefined {
    let last = '';
    for (const a of this.answers()) if (a.at > last) last = a.at;
    for (const a of this.assignments()) for (const sub of a.submissions) if (sub.submittedAt > last) last = sub.submittedAt;
    for (const t of this.threads()) for (const m of t.messages) if (m.author === 'student' && m.sentAt > last) last = m.sentAt;
    return last || undefined;
  }

  private eraseStudent(id: string): void {
    const s = this.studentById(id);
    const st = this.state;
    st.students = st.students.filter((x) => x !== s);
    for (const g of st.groups) g.studentIds = g.studentIds.filter((x) => x !== id);
    st.words = st.words.filter((w) => w.studentId !== id);
    st.answers = st.answers.filter((a) => a.studentId !== id);
    st.practices = st.practices.filter((p) => p.studentId !== id);
    st.threads = st.threads.filter((t) => t.studentId !== id);
    st.assignments = st.assignments.filter((a) => a.studentId !== id);
    // Shared lessons stay for the other students; a lesson only for this student goes away.
    for (const l of st.lessons) {
      l.recipients = l.recipients.filter((x) => x !== id);
      l.draft.studentIds = l.draft.studentIds.filter((x) => x !== id);
    }
    st.lessons = st.lessons.filter((l) => l.draft.studentIds.length > 0 || l.recipients.length > 0);
    // MVP: drop the whole idempotency cache instead of finding the affected entries.
    st.requests = {};
    if (st.currentStudentId === id) st.currentStudentId = st.students.find((x) => x.linked && x.profile.active)?.id ?? null;
  }

  private inviteToken(): string {
    const bytes = new Uint8Array(32);
    if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(bytes);
    else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(this.random() * 256);
    let bin = '';
    for (const b of bytes) bin += String.fromCharCode(b);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  private teacherThreads(studentId?: string) {
    return this.state.threads
      .filter((t) => !studentId || t.studentId === studentId)
      .sort((a, b) => {
        const la = a.messages[a.messages.length - 1]?.sentAt ?? a.createdAt;
        const lb = b.messages[b.messages.length - 1]?.sentAt ?? b.createdAt;
        return lb.localeCompare(la) || b.id.localeCompare(a.id);
      });
  }

  // --- Handlers ---------------------------------------------------------------------------

  private buildHandlers(): Partial<Record<OperationId, Handler>> {
    const h = <K extends OperationId>(fn: (args: CallArgs<K>) => ResponseBody<K> | Promise<ResponseBody<K>>) => fn as unknown as Handler;
    const pageOf = <T,>(items: T[], query?: { offset?: number; limit?: number }): T[] => {
      const offset = Math.max(0, query?.offset ?? 0);
      const limit = Math.min(100, Math.max(1, query?.limit ?? 30));
      return items.slice(offset, offset + limit);
    };

    return {
      post_auth_telegram: h<'post_auth_telegram'>(({ body }) => {
        if (!body || typeof body.initData !== 'string') throw fail(400, 'BAD_JSON', 'initData is required');
        return {
          token: newId(),
          expiresAt: new Date(this.now().getTime() + 3_600_000).toISOString(),
          student: this.studentDto(this.me()),
        };
      }),

      get_me: h<'get_me'>(() => this.studentDto(this.me())),

      put_me_settings: h<'put_me_settings'>(({ body }) => {
        if (!body) throw fail(400, 'BAD_JSON', 'Body is required');
        const s = body as Settings;
        const times = [s.localTime, s.quietStart, s.quietEnd];
        if (!times.every((t) => typeof t === 'string' && isValidTime(t))) throw fail(422, 'VALIDATION', 'Times must be HH:mm');
        if (!['uk', 'ru', 'en'].includes(s.ui) || !['auto', 'light', 'dark'].includes(s.theme)) throw fail(422, 'VALIDATION', 'Invalid ui or theme');
        if (![s.reminder, s.autoplay, s.hideExample].every((b) => typeof b === 'boolean')) throw fail(422, 'VALIDATION', 'Invalid flags');
        const settings: Settings = {
          reminder: s.reminder,
          localTime: s.localTime,
          quietStart: s.quietStart,
          quietEnd: s.quietEnd,
          ui: s.ui,
          theme: s.theme,
          autoplay: s.autoplay,
          hideExample: s.hideExample,
        };
        this.me().settings = settings;
        this.me().profile.ui = settings.ui;
        return structuredClone(settings);
      }),

      get_home: h<'get_home'>((): Home => {
        const today = this.today();
        const due = this.dueWords().length;
        const fresh = Math.min(this.newWords().length, this.newAllowance());
        const completedToday = new Set(
          this.answers().filter((a) => a.mode === 'cards' && a.scope === 'daily' && this.dateOf(a.at) === today).map((a) => a.wordId),
        ).size;
        const latest = this.sortedLessons()[0];
        const upcoming = this.assignments()
          .filter((a) => a.state === 'todo' || a.state === 'returned')
          .sort((a, b) => (a.task.dueAt ?? '9999').localeCompare(b.task.dueAt ?? '9999'))[0];
        return {
          student: this.studentDto(this.me()),
          stats: this.stats(30),
          due,
          new: fresh,
          completedToday,
          target: completedToday + due + fresh,
          ...(latest ? { latest: this.lessonDto(latest.id) } : {}),
          ...(upcoming ? { upcoming: this.assignmentDto(upcoming) } : {}),
        };
      }),

      // Sets from the teacher exist only on the real server (stage T3); the demo has none.
      get_decks: h<'get_decks'>(() => []),
      get_decks_id: h<'get_decks_id'>(() => {
        throw fail(404, 'NOT_FOUND', 'Set not found');
      }),

      get_words: h<'get_words'>(({ query }) => pageOf(this.queryWords(query), query).map((w) => this.wordDto(w))),

      get_words_id: h<'get_words_id'>(({ path }) => this.wordDto(this.findWord(path?.id))),

      put_words_id_favorite: h<'put_words_id_favorite'>(({ path, body }) => {
        if (!body || typeof body.favorite !== 'boolean') throw fail(422, 'VALIDATION', 'favorite must be boolean');
        const w = this.findWord(path?.id);
        w.favorite = body.favorite;
        return this.wordDto(w);
      }),

      get_words_id_audio: h<'get_words_id_audio'>(({ path }) => {
        const w = this.findWord(path?.id);
        // No paid TTS on stage 1: the client speaks "speech:" URLs with the browser's speech engine.
        return { url: `speech:${encodeURIComponent(w.term.en)}`, expiresAt: new Date(this.now().getTime() + 300_000).toISOString() };
      }),

      get_lessons: h<'get_lessons'>(({ query }) => {
        let list = this.sortedLessons();
        if (query?.q) {
          const q = normalize(query.q);
          list = list.filter((l) => normalize(l.content.title).includes(q) || l.content.terms.some((t) => normalize(t.topic ?? '').includes(q)));
        }
        if (query?.from) list = list.filter((l) => l.content.date >= query.from!);
        if (query?.to) list = list.filter((l) => l.content.date <= query.to!);
        return pageOf(list, query).map((l) => this.lessonDto(l.id));
      }),

      get_lessons_id: h<'get_lessons_id'>(({ path }) => this.lessonDto(String(path?.id))),

      post_practice: h<'post_practice'>(({ body }) => this.startPractice(body)),

      get_practice_id: h<'get_practice_id'>(({ path }) => this.practiceDto(this.findPractice(path?.id))),

      post_practice_id_answers: h<'post_practice_id_answers'>(({ path, body }) => this.answer(path?.id, body)),

      get_progress: h<'get_progress'>(({ query }) => {
        const days = query?.days ?? 30;
        if (!Number.isInteger(days) || days < 1 || days > 365) throw fail(422, 'VALIDATION', 'days must be 1–365');
        return this.stats(days);
      }),

      get_assignments: h<'get_assignments'>(({ query }) =>
        pageOf(
          [...this.assignments()].sort((a, b) => b.assignedAt.localeCompare(a.assignedAt) || b.id.localeCompare(a.id)),
          query,
        ).map((a) => this.assignmentDto(a)),
      ),

      get_assignments_id: h<'get_assignments_id'>(({ path }) => {
        const a = this.assignments().find((x) => x.id === path?.id);
        if (!a) throw fail(404, 'NOT_FOUND', 'Assignment not found');
        return this.assignmentDto(a);
      }),

      post_assignments_id_open: h<'post_assignments_id_open'>(({ path }) => {
        if (!this.assignments().some((x) => x.id === path?.id)) throw fail(404, 'NOT_FOUND', 'Assignment not found');
        return { ok: true as const };
      }),

      post_assignments_id_submissions: h<'post_assignments_id_submissions'>(({ path, body }) => {
        const a = this.assignments().find((x) => x.id === path?.id);
        if (!a) throw fail(404, 'NOT_FOUND', 'Assignment not found');
        if (a.state !== 'todo' && a.state !== 'returned') throw fail(409, 'ALREADY_SUBMITTED', 'This work is already submitted');
        const payload = this.checkPayload(body);
        const submission = { id: newId(), attempt: a.submissions.length + 1, payload, submittedAt: this.now().toISOString() };
        a.submissions.push(submission);
        a.state = 'submitted';
        return structuredClone(submission);
      }),

      get_threads: h<'get_threads'>(({ query }) =>
        pageOf(
          [...this.threads()].sort((a, b) => {
            const la = a.messages[a.messages.length - 1]?.sentAt ?? a.createdAt;
            const lb = b.messages[b.messages.length - 1]?.sentAt ?? b.createdAt;
            return lb.localeCompare(la) || b.id.localeCompare(a.id);
          }),
          query,
        ).map((t) => this.threadDto(t)),
      ),

      post_threads: h<'post_threads'>(({ body }) => {
        if (!body) throw fail(400, 'BAD_JSON', 'Body is required');
        if (!['vocabulary', 'grammar', 'homework', 'lesson', 'other'].includes(body.category)) throw fail(422, 'VALIDATION', 'Unknown category');
        if (body.context) {
          const { kind, id } = body.context;
          const exists =
            (kind === 'word' && this.words().some((w) => w.id === id)) ||
            (kind === 'lesson' && this.lessons().some((l) => l.id === id)) ||
            (kind === 'assignment' && this.assignments().some((a) => a.id === id));
          if (!exists) throw fail(404, 'NOT_FOUND', 'Context not found');
        }
        const payload = this.checkPayload(body.payload);
        const at = this.now().toISOString();
        const thread = {
          id: newId(),
          studentId: this.sid,
          category: body.category,
          ...(body.context ? { context: { kind: body.context.kind, id: body.context.id } } : {}),
          createdAt: at,
          messages: [{ id: newId(), author: 'student' as const, sentAt: at, payload }],
        };
        this.state.threads.push(thread);
        return this.threadDto(thread);
      }),

      post_threads_id_messages: h<'post_threads_id_messages'>(({ path, body }) => {
        const t = this.threads().find((x) => x.id === path?.id);
        if (!t) throw fail(404, 'NOT_FOUND', 'Question not found');
        const message = { id: newId(), author: 'student' as const, sentAt: this.now().toISOString(), payload: this.checkPayload(body) };
        t.messages.push(message);
        return structuredClone(message);
      }),

      // --- Teacher ---------------------------------------------------------------------------

      get_teacher_dashboard: h<'get_teacher_dashboard'>(() => {
        let activeToday = 0;
        const rows = [...this.state.students]
          .sort((a, b) => a.profile.firstName.localeCompare(b.profile.firstName) || a.id.localeCompare(b.id))
          .map((s) =>
            this.withStudent(s.id, () => {
              const lastActive = this.lastActive();
              if (lastActive && this.dateOf(lastActive) === this.today()) activeToday++;
              return {
                student: this.studentDto(s),
                stats: this.stats(30),
                ...(lastActive ? { lastActive } : {}),
                overdue: this.assignments().filter((a) => this.assignmentDto(a).overdue).length,
              };
            }),
          );
        return {
          rows,
          pendingReviews: this.state.assignments.filter((a) => a.state === 'submitted').length,
          unanswered: this.state.threads.filter((t) => t.messages[t.messages.length - 1]?.author === 'student').length,
          activeToday,
        };
      }),

      get_teacher_students: h<'get_teacher_students'>(({ query }) =>
        pageOf(
          [...this.state.students].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id)),
          query,
        ).map((s) => this.studentDto(s)),
      ),

      post_teacher_students: h<'post_teacher_students'>(({ body }) => {
        const profile = this.checkProfile(body);
        const s: DbStudent = {
          id: newId(),
          profile,
          settings: { ...DEFAULT_SETTINGS_FOR(profile) },
          linked: false,
          notes: '',
          createdAt: this.now().toISOString(),
        };
        this.state.students.push(s);
        return this.studentDto(s);
      }),

      get_teacher_students_id: h<'get_teacher_students_id'>(({ path }) => this.studentDto(this.studentById(path?.id))),

      put_teacher_students_id: h<'put_teacher_students_id'>(({ path, body }) => {
        const s = this.studentById(path?.id);
        s.profile = this.checkProfile(body);
        s.settings.ui = s.profile.ui;
        return this.studentDto(s);
      }),

      post_teacher_students_id_erase: h<'post_teacher_students_id_erase'>(({ path, body }) => {
        const s = this.studentById(path?.id);
        if (!body || body.confirmId !== s.id) throw fail(422, 'CONFIRM_MISMATCH', 'confirmId must match the student id');
        this.eraseStudent(s.id);
        return { ok: true };
      }),

      put_teacher_students_id_status: h<'put_teacher_students_id_status'>(({ path, body }) => {
        const s = this.studentById(path?.id);
        const next = body?.status;
        if (!next || !STATUS_CHANGES.includes(next)) throw fail(422, 'VALIDATION', 'status must be active, paused or archived');
        s.archived = next === 'archived';
        s.profile.active = next === 'active';
        if (next === 'archived') delete s.invite;
        return this.studentDto(s);
      }),

      get_teacher_groups: h<'get_teacher_groups'>(() =>
        [...this.state.groups].sort((a, b) => a.name.localeCompare(b.name)).map((g) => this.groupDto(g)),
      ),

      post_teacher_groups: h<'post_teacher_groups'>(({ body }) => {
        const g: DbGroup = { id: newId(), ...this.checkGroup(body), createdAt: this.now().toISOString() };
        this.state.groups.push(g);
        return this.groupDto(g);
      }),

      put_teacher_groups_id: h<'put_teacher_groups_id'>(({ path, body }) => {
        const g = this.state.groups.find((x) => x.id === path?.id);
        if (!g) throw fail(404, 'NOT_FOUND', 'Group not found');
        Object.assign(g, this.checkGroup(body, g.id));
        return this.groupDto(g);
      }),

      delete_teacher_groups_id: h<'delete_teacher_groups_id'>(({ path }) => {
        const before = this.state.groups.length;
        this.state.groups = this.state.groups.filter((x) => x.id !== path?.id);
        if (this.state.groups.length === before) throw fail(404, 'NOT_FOUND', 'Group not found');
        return { ok: true };
      }),

      post_teacher_students_id_invite: h<'post_teacher_students_id_invite'>(({ path }) => {
        const s = this.studentById(path?.id);
        if (s.archived) throw fail(409, 'ARCHIVED', 'Restore the profile from the archive first');
        if (s.linked) throw fail(409, 'ALREADY_LINKED', 'This student is already connected to Telegram');
        if (!s.profile.active) throw fail(409, 'INACTIVE', 'Activate the profile first');
        const token = this.inviteToken();
        const expiresAt = new Date(this.now().getTime() + INVITE_TTL_MS).toISOString();
        s.invite = { token, expiresAt }; // a new link revokes the previous one
        return { url: `https://t.me/${this.bot}?start=${token}`, expiresAt };
      }),

      get_teacher_students_id_notes: h<'get_teacher_students_id_notes'>(({ path }) => ({ text: this.studentById(path?.id).notes })),

      put_teacher_students_id_notes: h<'put_teacher_students_id_notes'>(({ path, body }) => {
        const s = this.studentById(path?.id);
        if (!body || typeof body.text !== 'string') throw fail(422, 'VALIDATION', 'text is required');
        if (body.text.length > 5000) throw fail(422, 'VALIDATION', 'Notes are limited to 5000 characters');
        s.notes = body.text;
        return { text: s.notes };
      }),

      get_teacher_students_id_progress: h<'get_teacher_students_id_progress'>(({ path, query }) => {
        const s = this.studentById(path?.id);
        const days = query?.days ?? 30;
        if (!Number.isInteger(days) || days < 1 || days > 365) throw fail(422, 'VALIDATION', 'days must be 1–365');
        return this.withStudent(s.id, () => this.stats(days));
      }),

      get_teacher_students_id_words: h<'get_teacher_students_id_words'>(({ path, query }) => {
        const s = this.studentById(path?.id);
        return this.withStudent(s.id, () => pageOf(this.queryWords(query), query).map((w) => this.wordDto(w)));
      }),

      post_teacher_words: h<'post_teacher_words'>(({ body }) => {
        if (!body || !Array.isArray(body.terms)) throw fail(400, 'BAD_JSON', 'Body is required');
        const ids = this.checkRecipients(body.studentIds);
        if (body.terms.length === 0 || body.terms.length > MAX_BATCH) throw fail(422, 'VALIDATION', `Add 1–${MAX_BATCH} words`);
        const terms = body.terms.map((t) => this.checkTerm(t));
        const out: Word[] = [];
        for (const sid of ids) {
          for (const t of terms) {
            const w = this.ensureWord(sid, t);
            out.push(this.withStudent(sid, () => this.wordDto(w)));
          }
        }
        return out;
      }),

      put_teacher_words_id: h<'put_teacher_words_id'>(({ path, body }) => {
        const w = this.state.words.find((x) => x.id === path?.id);
        if (!w) throw fail(404, 'NOT_FOUND', 'Word not found');
        const term = this.checkTerm(body);
        const normalized = normalize(term.en);
        const sense = term.sense ?? '';
        if (this.state.words.some((x) => x !== w && x.studentId === w.studentId && x.normalized === normalized && x.sense === sense)) {
          throw fail(409, 'DUPLICATE', 'The student already has this word');
        }
        w.term = term;
        w.normalized = normalized;
        w.sense = sense;
        w.revision += 1; // open practice items with the old text become stale
        return this.withStudent(w.studentId, () => this.wordDto(w));
      }),

      get_teacher_lessons: h<'get_teacher_lessons'>(({ query }) => {
        let list = [...this.state.lessons];
        if (query?.studentId) list = list.filter((l) => l.draft.studentIds.includes(query.studentId!) || l.recipients.includes(query.studentId!));
        if (query?.q) {
          const q = normalize(query.q);
          list = list.filter((l) => normalize(l.draft.content.title).includes(q));
        }
        if (query?.from) list = list.filter((l) => l.draft.content.date >= query.from!);
        if (query?.to) list = list.filter((l) => l.draft.content.date <= query.to!);
        list.sort((a, b) => b.draft.content.date.localeCompare(a.draft.content.date) || b.id.localeCompare(a.id));
        return pageOf(list, query).map((l) => this.editorDto(l));
      }),

      post_teacher_lessons: h<'post_teacher_lessons'>(({ body }) => {
        const draft = this.checkDraft(body);
        const at = this.now().toISOString();
        const l: DbLesson = { id: newId(), version: 1, draft, recipients: [], createdAt: at, updatedAt: at };
        this.state.lessons.push(l);
        return this.editorDto(l);
      }),

      get_teacher_lessons_id: h<'get_teacher_lessons_id'>(({ path }) => this.editorDto(this.findLesson(path?.id))),

      put_teacher_lessons_id: h<'put_teacher_lessons_id'>(({ path, body, version }) => {
        const l = this.findLesson(path?.id);
        if (version === undefined) throw fail(400, 'BAD_REQUEST', 'X-Version header is required');
        if (version !== l.version) throw fail(409, 'STALE_DRAFT', 'The lesson was changed elsewhere. Reload it.');
        const draft = this.checkDraft(body);
        this.lockedRecipients(l, draft.studentIds);
        l.draft = draft;
        l.version += 1;
        l.updatedAt = this.now().toISOString();
        return this.editorDto(l);
      }),

      post_teacher_lessons_id_publish: h<'post_teacher_lessons_id_publish'>(({ path, body }) => this.publish(path?.id, body?.version)),

      get_teacher_assignments: h<'get_teacher_assignments'>(({ query }) => {
        if (query?.studentId) this.studentById(query.studentId);
        return pageOf(
          this.state.assignments
            .filter((a) => !query?.studentId || a.studentId === query.studentId)
            .sort((a, b) => b.assignedAt.localeCompare(a.assignedAt) || b.id.localeCompare(a.id)),
          query,
        ).map((a) => this.assignmentDto(a));
      }),

      post_teacher_assignments: h<'post_teacher_assignments'>(({ body }) => {
        if (!body) throw fail(400, 'BAD_JSON', 'Body is required');
        const ids = this.checkRecipients(body.studentIds);
        const task = this.checkTask(body.task);
        const at = this.now().toISOString();
        return ids.map((sid) => {
          const a: DbAssignment = { id: newId(), studentId: sid, task: structuredClone(task), state: 'todo', submissions: [], assignedAt: at };
          this.state.assignments.push(a);
          return this.assignmentDto(a);
        });
      }),

      put_teacher_submissions_id_review: h<'put_teacher_submissions_id_review'>(({ path, body }) => {
        const a = this.state.assignments.find((x) => x.submissions.some((s) => s.id === path?.id));
        if (!a) throw fail(404, 'NOT_FOUND', 'Submission not found');
        const last = a.submissions[a.submissions.length - 1]!;
        if (last.id !== path?.id || a.state !== 'submitted') throw fail(409, 'NOT_REVIEWABLE', 'Only the latest submitted attempt can be reviewed');
        if (!body || !['checked', 'returned'].includes(body.decision)) throw fail(422, 'VALIDATION', 'decision must be checked or returned');
        const comment = body.comment?.trim() ?? '';
        const grade = body.grade?.trim() ?? '';
        if (body.decision === 'returned' && !comment) throw fail(422, 'VALIDATION', 'Explain what to fix when returning the work');
        if (comment.length > 2000 || grade.length > 20) throw fail(422, 'VALIDATION', 'Comment or grade is too long');
        last.review = { decision: body.decision, ...(comment ? { comment } : {}), ...(grade ? { grade } : {}) };
        last.reviewedAt = this.now().toISOString();
        a.state = body.decision;
        return structuredClone(last);
      }),

      get_teacher_threads: h<'get_teacher_threads'>(({ query }) => {
        if (query?.studentId) this.studentById(query.studentId);
        return pageOf(this.teacherThreads(query?.studentId), query).map((t) => this.threadDto(t));
      }),

      post_teacher_threads_id_messages: h<'post_teacher_threads_id_messages'>(({ path, body }) => {
        const t = this.state.threads.find((x) => x.id === path?.id);
        if (!t) throw fail(404, 'NOT_FOUND', 'Question not found');
        const message = { id: newId(), author: 'teacher' as const, sentAt: this.now().toISOString(), payload: this.checkPayload(body) };
        t.messages.push(message);
        return structuredClone(message);
      }),

      post_teacher_ai_lesson: h<'post_teacher_ai_lesson'>(({ body }) => {
        if (!body) throw fail(400, 'BAD_JSON', 'Body is required');
        const s = this.studentById(body.studentId);
        const hasNotes = typeof body.notes === 'string' && body.notes.trim() !== '';
        if (hasNotes === Boolean(body.audioId)) throw fail(422, 'VALIDATION', 'Send either notes or audioId');
        if (body.audioId) throw fail(503, 'AI_UNAVAILABLE', 'Voice notes are not transcribed in the demo. Paste text notes instead.');
        if (body.notes!.length > 10_000) throw fail(422, 'VALIDATION', 'Notes are limited to 10 000 characters');
        if (body.section !== undefined && ![...BLOCK_KINDS, 'title', 'words', 'homework'].includes(body.section)) throw fail(422, 'VALIDATION', 'Unknown section');
        // Only the notes, level and language are used: no names or other personal data.
        return generateLesson({ notes: body.notes!, native: s.profile.native, date: localDate(this.now(), s.profile.timezone) });
      }),

      post_ai_term: h<'post_ai_term'>(({ body }) => {
        if (!body || typeof body.en !== 'string' || !body.en.trim()) throw fail(422, 'VALIDATION', 'en is required');
        if (!body.studentId) throw fail(422, 'VALIDATION', 'studentId is required');
        this.sid = this.studentById(body.studentId).id;
        const key = normalize(body.en);
        const known = this.words().find((w) => w.normalized === key);
        if (known) return { ...structuredClone(known.term), topic: known.term.topic ?? '' };
        const t = lookupTerm(key, this.me().profile.native);
        if (!t.translation) throw fail(503, 'AI_UNAVAILABLE', 'No suggestion available offline. Fill in the fields yourself.');
        return t;
      }),

      post_files: h<'post_files'>(({ body }) => {
        if (!body) throw fail(400, 'BAD_JSON', 'Body is required');
        if (!FILE_MIMES.has(body.mime)) throw fail(422, 'FILE_TYPE', 'Allowed: PDF, JPEG, PNG, OGG, MP3');
        if (!Number.isInteger(body.bytes) || body.bytes <= 0 || body.bytes > MAX_FILE_BYTES) throw fail(422, 'FILE_SIZE', 'Maximum file size is 10 MB');
        const id = newId();
        this.state.files.push({ id, name: String(body.name).slice(0, 200), mime: body.mime, bytes: body.bytes, status: 'pending', createdAt: this.now().toISOString() });
        return { id, putUrl: `mock-upload://${id}`, expiresAt: new Date(this.now().getTime() + 300_000).toISOString() };
      }),

      post_files_id_complete: h<'post_files_id_complete'>(async ({ path }) => {
        const f = this.state.files.find((x) => x.id === path?.id);
        if (!f) throw fail(404, 'NOT_FOUND', 'File not found');
        const size = await this.blobs.size(f.id);
        if (size === null || size !== f.bytes) throw fail(422, 'UPLOAD_MISMATCH', 'Uploaded file does not match');
        f.status = 'ready';
        return { ok: true };
      }),

      get_files_id: h<'get_files_id'>(({ path }) => {
        const f = this.state.files.find((x) => x.id === path?.id && x.status === 'ready');
        if (!f) throw fail(404, 'NOT_FOUND', 'File not found');
        return { url: `mock-file://${f.id}`, expiresAt: new Date(this.now().getTime() + 300_000).toISOString() };
      }),
    };
  }

  /** File metadata for rendering attachments in the demo (name and type). */
  fileInfo(id: string): { name: string; mime: string } | null {
    const f = this.state.files.find((x) => x.id === id);
    return f ? { name: f.name, mime: f.mime } : null;
  }
}

export function fail(status: number, code: string, message: string): ApiError {
  return new ApiError(status, { code, message, requestId: newId() });
}
