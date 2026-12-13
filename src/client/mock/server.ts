import { englishAnswers, checkWriting, nativeAnswers } from '@/domain/grading';
import { normalize, normalizeAnswer } from '@/domain/normalization';
import { isDifficult, isRemembered, REQUEUE_DELAY_MS, schedule, statusOf, type Rating } from '@/domain/srs';
import { bestStreak, currentStreak, qualifies } from '@/domain/streak';
import { addDays, isValidTime, localDate } from '@/domain/time';
import { routes, type OperationId } from '../generated/routes';
import { ApiError, newId } from '../errors';
import type {
  Assignment,
  CallArgs,
  Day,
  Home,
  Item,
  Lesson,
  Payload,
  Practice,
  ResponseBody,
  Result,
  Settings,
  Start,
  Stats,
  Term,
  Thread,
  Word,
} from '../types';
import { GLOSSARY } from './data';
import { createSeed } from './seed';
import type { DbAssignment, DbPractice, DbState, DbWord, QueueItem, QueueKind } from './state';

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
}

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const FILE_MIMES = new Set(['application/pdf', 'image/jpeg', 'image/png', 'audio/ogg', 'audio/mpeg']);
const IDEMPOTENCY_TTL_MS = 24 * 3_600_000;

type Handler = (args: CallArgs<OperationId>) => unknown | Promise<unknown>;

/**
 * Student-side mock of the HTTP API (docs/TECH_SPEC.md). It enforces the same rules as the
 * future server: validation, error codes, idempotency, SRS scheduling and practice queues.
 * Teacher operations answer 403, exactly as the real server does for a student session.
 */
export class MockServer {
  private state: DbState;
  private readonly store: StateStore;
  private readonly blobs: BlobChecker;
  private readonly now: () => Date;
  private readonly random: () => number;
  private readonly handlers: Partial<Record<OperationId, Handler>>;

  constructor(options: MockServerOptions) {
    this.store = options.store;
    this.blobs = options.blobs;
    this.now = options.now ?? (() => new Date());
    this.random = options.random ?? Math.random;
    this.state = this.store.load() ?? createSeed(this.now());
    this.store.save(this.state);
    this.handlers = this.buildHandlers();
  }

  async call<K extends OperationId>(op: K, args: CallArgs<K> = {}): Promise<ResponseBody<K>> {
    const handler = this.handlers[op];
    if (!handler) {
      const role = routes[op].role;
      throw fail(403, 'FORBIDDEN', role === 'teacher' ? 'Teacher role required' : 'Operation not available');
    }
    const isWrite = routes[op].method !== 'GET';
    const key = args.idempotencyKey ? `student:${op}:${args.idempotencyKey}` : null;
    if (key) {
      this.pruneRequests();
      const fingerprint = JSON.stringify({ path: args.path ?? null, query: args.query ?? null, body: args.body ?? null });
      const cached = this.state.requests[key];
      if (cached) {
        if (cached.fingerprint !== fingerprint) throw fail(409, 'KEY_REUSED', 'Idempotency-Key was used with a different request');
        return structuredClone(cached.response) as ResponseBody<K>;
      }
      const response = await handler(args as CallArgs<OperationId>);
      this.state.requests[key] = { fingerprint, response: structuredClone(response), at: this.now().toISOString() };
      this.persist();
      return response as ResponseBody<K>;
    }
    const response = await handler(args as CallArgs<OperationId>);
    if (isWrite) this.persist();
    return response as ResponseBody<K>;
  }

  // ---------------------------------------------------------------------------------------
  // Demo-only helpers (not part of the contract). They stand in for the teacher until the
  // admin panel exists, so every student flow can be tried end to end.
  // ---------------------------------------------------------------------------------------

  resetDemo(): void {
    this.store.clear();
    this.state = createSeed(this.now());
    this.persist();
  }

  /** Teacher reviews the latest submitted homework. */
  demoReview(decision: 'checked' | 'returned'): boolean {
    const target = this.state.assignments.find((a) => a.state === 'submitted');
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

  /** Teacher answers the oldest unanswered question. */
  demoReply(): boolean {
    const thread = this.state.threads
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

  private get tz(): string {
    return this.state.student.profile.timezone;
  }

  private today(): string {
    return localDate(this.now(), this.tz);
  }

  private dateOf(iso: string): string {
    return localDate(new Date(iso), this.tz);
  }

  private cardRatings(wordId: string): Rating[] {
    return this.state.answers.filter((a) => a.wordId === wordId && a.mode === 'cards' && a.rating).map((a) => a.rating!);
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
    const w = this.state.words.find((x) => x.id === id);
    if (!w) throw fail(404, 'NOT_FOUND', 'Word not found');
    return w;
  }

  private lessonDto(id: string): Lesson {
    const l = this.state.lessons.find((x) => x.id === id);
    if (!l) throw fail(404, 'NOT_FOUND', 'Lesson not found');
    return { id: l.id, version: l.version, content: structuredClone(l.content), wordIds: [...l.wordIds], ...(l.assignmentId ? { assignmentId: l.assignmentId } : {}) };
  }

  private sortedLessons() {
    return [...this.state.lessons].sort((a, b) => b.content.date.localeCompare(a.content.date) || b.id.localeCompare(a.id));
  }

  private assignmentDto(a: DbAssignment): Assignment {
    const due = a.task.dueAt ? Date.parse(a.task.dueAt) : Infinity;
    return {
      id: a.id,
      studentId: this.state.student.id,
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
      studentId: this.state.student.id,
      category: t.category,
      ...(t.context ? { context: { ...t.context } } : {}),
      messages: structuredClone(t.messages),
    };
  }

  /** Distinct words first rated (cards) on the local day. */
  private introducedToday(): number {
    const today = this.today();
    const first = new Map<string, string>();
    for (const a of this.state.answers) if (a.mode === 'cards' && !first.has(a.wordId)) first.set(a.wordId, a.at);
    return [...first.values()].filter((at) => this.dateOf(at) === today).length;
  }

  private newAllowance(): number {
    return Math.max(0, this.state.student.profile.dailyLimit - this.introducedToday());
  }

  private dueWords(): DbWord[] {
    const now = this.now().getTime();
    return this.state.words
      .filter((w) => w.stage > 0 && w.dueAt && Date.parse(w.dueAt) <= now)
      .sort((a, b) => a.dueAt!.localeCompare(b.dueAt!) || a.id.localeCompare(b.id));
  }

  private newWords(): DbWord[] {
    return this.state.words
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
    for (const a of this.state.answers) {
      const f = fact(this.dateOf(a.at));
      f.reviewed++;
      f.seconds += a.seconds;
      if (a.mode === 'cards') f.cardAnswers++;
    }
    for (const p of this.state.practices) {
      if (p.finishedAt && p.start.scope === 'daily' && p.completed > 0) fact(this.dateOf(p.finishedAt)).dailyFinished = true;
    }
    for (const a of this.state.assignments) for (const s of a.submissions) fact(this.dateOf(s.submittedAt)).submitted = true;
    for (const w of this.state.words) fact(this.dateOf(w.createdAt)).added++;

    const qualified = new Set([...facts].filter(([, f]) => qualifies(f)).map(([d]) => d));
    const today = this.today();
    const list: Day[] = [];
    for (let i = days - 1; i >= 0; i--) {
      const date = addDays(today, -i);
      const f = facts.get(date);
      list.push({ date, reviewed: f?.reviewed ?? 0, added: f?.added ?? 0, seconds: f?.seconds ?? 0, qualified: qualified.has(date) });
    }
    const tests = this.state.answers.filter((a) => a.correct !== undefined);
    return {
      total: this.state.words.length,
      learned: this.state.words.filter((w) => statusOf(w.stage) === 'learned').length,
      difficult: this.state.words.filter((w) => isDifficult(this.cardRatings(w.id))).length,
      streak: currentStreak(qualified, today),
      bestStreak: bestStreak(qualified),
      sessions: this.state.practices.filter((p) => p.finishedAt && p.completed > 0).length,
      correct: tests.filter((a) => a.correct).length,
      tested: tests.length,
      homeworkDone: this.state.assignments.filter((a) => a.state === 'checked' || a.state === 'submitted').length,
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
    const words = this.state.words;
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
          if (!this.state.lessons.some((l) => l.id === start.lessonId)) throw fail(404, 'NOT_FOUND', 'Lesson not found');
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
        if (!this.state.practices.some((p) => p.id === start.previousId)) throw fail(404, 'NOT_FOUND', 'Practice not found');
        const ids = new Set(
          this.state.answers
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
        for (const d of this.shuffle(this.state.words.filter((x) => x.id !== w.id))) {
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
    const p = this.state.practices.find((x) => x.id === id);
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
      this.state.answers.push({ id: newId(), practiceId: p.id, position: body.position, wordId: word.id, mode: 'cards', scope: p.start.scope, at: now.toISOString(), seconds, rating: body.rating });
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
      this.state.answers.push({ id: newId(), practiceId: p.id, position: body.position, wordId: word.id, mode: item.kind, scope: p.start.scope, at: now.toISOString(), seconds, correct });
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
        if (!this.state.student.profile.active) throw fail(403, 'INACTIVE', 'Profile is not active');
        return {
          token: newId(),
          expiresAt: new Date(this.now().getTime() + 3_600_000).toISOString(),
          student: structuredClone(this.state.student),
        };
      }),

      get_me: h<'get_me'>(() => structuredClone(this.state.student)),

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
        this.state.student.settings = settings;
        this.state.student.profile.ui = settings.ui;
        return structuredClone(settings);
      }),

      get_home: h<'get_home'>((): Home => {
        const today = this.today();
        const due = this.dueWords().length;
        const fresh = Math.min(this.newWords().length, this.newAllowance());
        const completedToday = new Set(
          this.state.answers.filter((a) => a.mode === 'cards' && a.scope === 'daily' && this.dateOf(a.at) === today).map((a) => a.wordId),
        ).size;
        const latest = this.sortedLessons()[0];
        const upcoming = this.state.assignments
          .filter((a) => a.state === 'todo' || a.state === 'returned')
          .sort((a, b) => (a.task.dueAt ?? '9999').localeCompare(b.task.dueAt ?? '9999'))[0];
        return {
          student: structuredClone(this.state.student),
          stats: this.stats(30),
          due,
          new: fresh,
          completedToday,
          target: completedToday + due + fresh,
          ...(latest ? { latest: this.lessonDto(latest.id) } : {}),
          ...(upcoming ? { upcoming: this.assignmentDto(upcoming) } : {}),
        };
      }),

      get_words: h<'get_words'>(({ query }) => {
        let list = [...this.state.words];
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
        return pageOf(list, query).map((w) => this.wordDto(w));
      }),

      post_words: h<'post_words'>(({ body }) => {
        const term = this.checkTerm(body);
        const normalized = normalize(term.en);
        const sense = term.sense ?? '';
        if (this.state.words.some((w) => w.normalized === normalized && w.sense === sense)) {
          throw fail(409, 'DUPLICATE', 'This word is already in your dictionary');
        }
        const w: DbWord = {
          id: newId(),
          term,
          normalized,
          sense,
          stage: 0,
          revision: 0,
          favorite: false,
          createdAt: this.now().toISOString(),
          source: 'student',
          lessonIds: [],
        };
        this.state.words.push(w);
        return this.wordDto(w);
      }),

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
          [...this.state.assignments].sort((a, b) => b.assignedAt.localeCompare(a.assignedAt) || b.id.localeCompare(a.id)),
          query,
        ).map((a) => this.assignmentDto(a)),
      ),

      post_assignments_id_submissions: h<'post_assignments_id_submissions'>(({ path, body }) => {
        const a = this.state.assignments.find((x) => x.id === path?.id);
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
          [...this.state.threads].sort((a, b) => {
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
            (kind === 'word' && this.state.words.some((w) => w.id === id)) ||
            (kind === 'lesson' && this.state.lessons.some((l) => l.id === id)) ||
            (kind === 'assignment' && this.state.assignments.some((a) => a.id === id));
          if (!exists) throw fail(404, 'NOT_FOUND', 'Context not found');
        }
        const payload = this.checkPayload(body.payload);
        const at = this.now().toISOString();
        const thread = {
          id: newId(),
          category: body.category,
          ...(body.context ? { context: { kind: body.context.kind, id: body.context.id } } : {}),
          createdAt: at,
          messages: [{ id: newId(), author: 'student' as const, sentAt: at, payload }],
        };
        this.state.threads.push(thread);
        return this.threadDto(thread);
      }),

      post_threads_id_messages: h<'post_threads_id_messages'>(({ path, body }) => {
        const t = this.state.threads.find((x) => x.id === path?.id);
        if (!t) throw fail(404, 'NOT_FOUND', 'Question not found');
        const message = { id: newId(), author: 'student' as const, sentAt: this.now().toISOString(), payload: this.checkPayload(body) };
        t.messages.push(message);
        return structuredClone(message);
      }),

      post_ai_term: h<'post_ai_term'>(({ body }) => {
        if (!body || typeof body.en !== 'string' || !body.en.trim()) throw fail(422, 'VALIDATION', 'en is required');
        if (body.studentId !== undefined) throw fail(403, 'FORBIDDEN', 'studentId is allowed for teachers only');
        const key = normalize(body.en);
        const native = this.state.student.profile.native;
        const known = this.state.words.find((w) => w.normalized === key);
        if (known) return { ...structuredClone(known.term), topic: known.term.topic ?? '' };
        const g = GLOSSARY[key];
        if (!g) throw fail(503, 'AI_UNAVAILABLE', 'No suggestion available offline. Fill in the fields yourself.');
        return {
          en: key,
          translation: native === 'uk' ? g.uk : g.ru,
          ipa: g.ipa,
          pos: g.pos,
          examples: [{ en: g.example, translation: native === 'uk' ? g.uk_ex : g.ru_ex }],
        };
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
