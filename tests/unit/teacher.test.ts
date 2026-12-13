import { beforeEach, describe, expect, it } from 'vitest';
import { MockServer, type StateStore } from '@/client/mock/server';
import type { DbState } from '@/client/mock/state';
import { ApiError } from '@/client/errors';
import { mulberry32 } from '@/client/mock/seed';
import { ANNA_ID, IVAN_ID, SOFIA_ID } from '@/client/mock/seed-extra';
import { generateLesson } from '@/client/mock/ai';
import type { CallArgs, Draft, OperationId, Profile, ResponseBody } from '@/client/types';

function memoryStore(): StateStore & { data: DbState | null } {
  return {
    data: null,
    load() {
      return this.data ? structuredClone(this.data) : null;
    },
    save(state) {
      this.data = structuredClone(state);
    },
    clear() {
      this.data = null;
    },
  };
}

let clock: Date;
let server: MockServer;

beforeEach(() => {
  clock = new Date('2026-12-13T10:00:00Z');
  server = new MockServer({ store: memoryStore(), blobs: { size: async () => null }, now: () => clock, random: mulberry32(1), botUsername: 'TestBot' });
});

const teacher = <K extends OperationId>(op: K, args: CallArgs<K> = {}): Promise<ResponseBody<K>> => server.call(op, args, 'teacher');
const student = <K extends OperationId>(op: K, args: CallArgs<K> = {}): Promise<ResponseBody<K>> => server.call(op, args, 'student');

async function expectError(p: Promise<unknown>, status: number, code: string) {
  await expect(p).rejects.toSatisfy((e: unknown) => e instanceof ApiError && e.status === status && e.code === code);
}

const profile = (firstName: string, native: 'uk' | 'ru' = 'uk'): Profile => ({
  firstName,
  level: 'A2',
  native,
  ui: native,
  timezone: 'Europe/Kyiv',
  dailyLimit: 10,
  active: true,
});

async function linkedStudent(name: string, native: 'uk' | 'ru' = 'uk') {
  const s = await teacher('post_teacher_students', { body: profile(name, native) });
  const invite = await teacher('post_teacher_students_id_invite', { path: { id: s.id } });
  expect(invite.url).toMatch(/^https:\/\/t\.me\/TestBot\?start=[A-Za-z0-9_-]{43}$/);
  expect(server.demoAcceptInvite(s.id)).toBe(true);
  return s;
}

const reachDraft = (studentIds: string[], homework = true): Draft => ({
  studentIds,
  content: {
    title: 'Reaching goals',
    date: '2026-12-13',
    blocks: [{ kind: 'summary', text: 'We talked about goals.' }],
    terms: [{ en: 'reach', translation: 'досягати', examples: [] }],
    fileIds: [],
    ...(homework ? { homework: { title: 'Goals', description: 'Write 5 sentences.', fileIds: [] } } : {}),
  },
});

describe('roles and dashboard', () => {
  it('the student cannot call teacher operations and the teacher cannot call student ones', async () => {
    await expectError(student('get_teacher_dashboard'), 403, 'FORBIDDEN');
    await expectError(teacher('get_home'), 403, 'FORBIDDEN');
  });

  it('dashboard: 4 students, pending review, unanswered question, inactive student', async () => {
    const d = await teacher('get_teacher_dashboard');
    expect(d.rows.map((r) => r.student.profile.firstName)).toEqual(['Anna', 'Ivan', 'Maksym', 'Sofia']);
    expect(d.pendingReviews).toBe(1);
    expect(d.unanswered).toBe(1);
    expect(d.activeToday).toBeGreaterThanOrEqual(1);
    const ivan = d.rows.find((r) => r.student.id === IVAN_ID)!;
    expect(ivan.overdue).toBe(1);
    expect(ivan.stats.streak).toBe(0);
    const maksym = d.rows.find((r) => r.student.profile.firstName === 'Maksym')!;
    expect(maksym.stats.total).toBe(50);
    expect(maksym.stats.streak).toBe(7);
    expect(d.rows.find((r) => r.student.id === SOFIA_ID)!.student.linked).toBe(false);
  });

  it('drafts are invisible to the student', async () => {
    const lessons = await teacher('get_teacher_lessons');
    expect(lessons.some((l) => l.publishedVersion === undefined)).toBe(true);
    expect(await student('get_lessons')).toHaveLength(5);
  });
});

describe('students', () => {
  it('validates, updates, keeps notes private, invites and erases', async () => {
    await expectError(teacher('post_teacher_students', { body: { ...profile(''), timezone: 'Mars/Base' } }), 422, 'VALIDATION');
    await expectError(teacher('post_teacher_students', { body: { ...profile('Olha'), timezone: 'Mars/Base' } }), 422, 'VALIDATION');
    const s = await teacher('post_teacher_students', { body: profile('Olha') });
    expect(s.linked).toBe(false);
    await teacher('put_teacher_students_id_notes', { path: { id: s.id }, body: { text: 'Likes cats' } });
    expect((await teacher('get_teacher_students_id_notes', { path: { id: s.id } })).text).toBe('Likes cats');
    const updated = await teacher('put_teacher_students_id', { path: { id: s.id }, body: { ...profile('Olha'), ui: 'en', level: 'B1' } });
    expect(updated.profile.level).toBe('B1');
    expect(updated.settings.ui).toBe('en');

    // A new invite revokes the old one.
    const first = await teacher('post_teacher_students_id_invite', { path: { id: s.id } });
    const second = await teacher('post_teacher_students_id_invite', { path: { id: s.id } });
    expect(second.url).not.toBe(first.url);
    clock = new Date(clock.getTime() + 25 * 3_600_000);
    expect(server.demoAcceptInvite(s.id)).toBe(false); // expired after 24 h
    await teacher('post_teacher_students_id_invite', { path: { id: s.id } });
    expect(server.demoAcceptInvite(s.id)).toBe(true);
    await expectError(teacher('post_teacher_students_id_invite', { path: { id: s.id } }), 409, 'ALREADY_LINKED');

    // Notes never reach the student.
    expect(server.demoOpenAs(s.id)).toBe(true);
    expect(JSON.stringify(await student('get_me'))).not.toContain('Likes cats');

    await expectError(teacher('post_teacher_students_id_erase', { path: { id: s.id }, body: { confirmId: ANNA_ID } }), 422, 'CONFIRM_MISMATCH');
    await teacher('post_teacher_students_id_erase', { path: { id: s.id }, body: { confirmId: s.id } });
    await expectError(teacher('get_teacher_students_id', { path: { id: s.id } }), 404, 'NOT_FOUND');
    // The app falls back to another linked student.
    expect(server.demoCurrentStudent()).not.toBeNull();
  });

  it('erasing a student keeps shared lessons for the others', async () => {
    const a = await linkedStudent('A');
    const b = await linkedStudent('B');
    const l = await teacher('post_teacher_lessons', { body: reachDraft([a.id, b.id]) });
    await teacher('post_teacher_lessons_id_publish', { path: { id: l.id }, body: { version: 1 } });
    await teacher('post_teacher_students_id_erase', { path: { id: a.id }, body: { confirmId: a.id } });
    const kept = await teacher('get_teacher_lessons_id', { path: { id: l.id } });
    expect(kept.draft.studentIds).toEqual([b.id]);
    server.demoOpenAs(b.id);
    expect((await student('get_lessons')).map((x) => x.id)).toContain(l.id);
  });
});

describe('publishing (TECH_SPEC acceptance 2–3)', () => {
  it('shared lesson with "reach": personal progress, idempotency, republish without duplicates', async () => {
    const a = await linkedStudent('A');
    const b = await linkedStudent('B');
    const created = await teacher('post_teacher_lessons', { body: reachDraft([a.id, b.id]) });
    expect(created.version).toBe(1);

    // Draft only: nobody sees it.
    server.demoOpenAs(a.id);
    expect(await student('get_lessons')).toHaveLength(0);

    await expectError(teacher('post_teacher_lessons_id_publish', { path: { id: created.id }, body: { version: 2 } }), 409, 'STALE_DRAFT');
    const published = await teacher('post_teacher_lessons_id_publish', { path: { id: created.id }, body: { version: 1 } });
    expect(published.publishedVersion).toBe(1);
    // Publishing the same version again has no side effects.
    await teacher('post_teacher_lessons_id_publish', { path: { id: created.id }, body: { version: 1 } });

    // A: good on reach → stage 1 in 10 minutes.
    const lesson = (await student('get_lessons'))[0]!;
    expect(lesson.wordIds).toHaveLength(1);
    expect(lesson.assignmentId).toBeDefined();
    const practice = await student('post_practice', { body: { mode: 'cards', scope: 'daily', direction: 'en' } });
    const answer = { position: 0, rating: 'good' as const, seconds: 5 };
    const r1 = await student('post_practice_id_answers', { path: { id: practice.id }, body: answer, idempotencyKey: 'k-1' });
    const r2 = await student('post_practice_id_answers', { path: { id: practice.id }, body: answer, idempotencyKey: 'k-1' });
    expect(r1.stage).toBe(1);
    expect(r2).toEqual(r1);
    expect(Date.parse(r1.dueAt!) - clock.getTime()).toBe(10 * 60_000);
    expect((await student('get_progress', { query: { days: 1 } })).days[0]!.reviewed).toBe(1);

    // B: still stage 0. A foreign word id is 404.
    const aWord = lesson.wordIds[0]!;
    server.demoOpenAs(b.id);
    const bWords = await student('get_words');
    expect(bWords.map((w) => w.stage)).toEqual([0]);
    await expectError(student('get_words_id', { path: { id: aWord } }), 404, 'NOT_FOUND');

    // New version: edit the summary and add a word.
    const draft = reachDraft([a.id, b.id]);
    draft.content.blocks[0]!.text = 'Updated summary';
    draft.content.terms.push({ en: 'goal', translation: 'мета', examples: [] });
    await expectError(teacher('put_teacher_lessons_id', { path: { id: created.id }, body: draft, version: 5 }), 409, 'STALE_DRAFT');
    const v2 = await teacher('put_teacher_lessons_id', { path: { id: created.id }, body: draft, version: 1 });
    expect(v2.version).toBe(2);
    // Students still see version 1 until it is published.
    expect((await student('get_lessons_id', { path: { id: created.id } })).content.blocks[0]!.text).toBe('We talked about goals.');
    await teacher('post_teacher_lessons_id_publish', { path: { id: created.id }, body: { version: 2 } });

    server.demoOpenAs(a.id);
    const words = await student('get_words', { query: { sort: 'alpha' } });
    expect(words.map((w) => [w.term.en, w.stage])).toEqual([
      ['goal', 0],
      ['reach', 1],
    ]);
    expect(await student('get_assignments')).toHaveLength(1);
    expect((await student('get_lessons_id', { path: { id: created.id } })).content.blocks[0]!.text).toBe('Updated summary');
  });

  it('recipients are fixed after publishing and languages must match', async () => {
    const a = await linkedStudent('A');
    const r = await linkedStudent('R', 'ru');
    const mixed = await teacher('post_teacher_lessons', { body: reachDraft([a.id, r.id]) });
    await expectError(teacher('post_teacher_lessons_id_publish', { path: { id: mixed.id }, body: { version: 1 } }), 422, 'MIXED_LANGUAGES');

    const l = await teacher('post_teacher_lessons', { body: reachDraft([a.id]) });
    await teacher('post_teacher_lessons_id_publish', { path: { id: l.id }, body: { version: 1 } });
    await expectError(teacher('put_teacher_lessons_id', { path: { id: l.id }, body: reachDraft([a.id, ANNA_ID]), version: 1 }), 409, 'RECIPIENTS_LOCKED');
  });

  it('HOMEWORK_LOCKED after submission rolls the whole publish back', async () => {
    const a = await linkedStudent('A');
    const l = await teacher('post_teacher_lessons', { body: reachDraft([a.id]) });
    await teacher('post_teacher_lessons_id_publish', { path: { id: l.id }, body: { version: 1 } });
    server.demoOpenAs(a.id);
    const hw = (await student('get_assignments'))[0]!;
    await student('post_assignments_id_submissions', { path: { id: hw.id }, body: { text: 'Done', fileIds: [] } });

    const draft = reachDraft([a.id]);
    draft.content.terms.push({ en: 'goal', translation: 'мета', examples: [] });
    draft.content.homework!.description = 'Write 10 sentences.';
    await teacher('put_teacher_lessons_id', { path: { id: l.id }, body: draft, version: 1 });
    await expectError(teacher('post_teacher_lessons_id_publish', { path: { id: l.id }, body: { version: 2 } }), 409, 'HOMEWORK_LOCKED');

    expect((await student('get_words')).map((w) => w.term.en)).toEqual(['reach']); // no "goal": rolled back
    expect((await teacher('get_teacher_lessons_id', { path: { id: l.id } })).publishedVersion).toBe(1);
  });
});

describe('vocabulary, homework, messages, AI', () => {
  it('batch words for several students skip duplicates; PUT fixes a personal translation', async () => {
    const words = await teacher('post_teacher_words', {
      body: { studentIds: [ANNA_ID, IVAN_ID], terms: [{ en: 'brave', translation: 'x', examples: [] }, { en: 'Improve', translation: 'покращувати', examples: [] }] },
    });
    expect(words).toHaveLength(4);
    const annaBrave = words.find((w) => w.term.en === 'brave' && w.term.translation === 'хоробрий');
    expect(annaBrave).toBeDefined(); // existing word kept, not overwritten
    const fixed = await teacher('put_teacher_words_id', { path: { id: annaBrave!.id }, body: { ...annaBrave!.term, translation: 'сміливий' } });
    expect(fixed.term.translation).toBe('сміливий');
    expect(fixed.revision).toBe(annaBrave!.revision + 1);
    const list = await teacher('get_teacher_students_id_words', { path: { id: ANNA_ID }, query: { q: 'improve' } });
    expect(list).toHaveLength(1);
    await expectError(teacher('post_teacher_words', { body: { studentIds: [ANNA_ID], terms: Array.from({ length: 201 }, (_, i) => ({ en: `w${i}`, translation: 't', examples: [] })) } }), 422, 'VALIDATION');
  });

  it('reviews only the latest submitted attempt; returning needs a comment', async () => {
    const pending = (await teacher('get_teacher_assignments', { query: { studentId: ANNA_ID } })).find((a) => a.state === 'submitted')!;
    const sub = pending.submissions.at(-1)!;
    await expectError(teacher('put_teacher_submissions_id_review', { path: { id: sub.id }, body: { decision: 'returned' } }), 422, 'VALIDATION');
    const reviewed = await teacher('put_teacher_submissions_id_review', { path: { id: sub.id }, body: { decision: 'checked', comment: 'Great', grade: '12/12' } });
    expect(reviewed.review).toEqual({ decision: 'checked', comment: 'Great', grade: '12/12' });
    await expectError(teacher('put_teacher_submissions_id_review', { path: { id: sub.id }, body: { decision: 'checked' } }), 409, 'NOT_REVIEWABLE');

    const created = await teacher('post_teacher_assignments', { body: { studentIds: [ANNA_ID, IVAN_ID], task: { title: 'Read', description: 'Read a story', fileIds: [] } } });
    expect(created.map((a) => a.studentId)).toEqual([ANNA_ID, IVAN_ID]);
  });

  it('teacher replies reach the student thread', async () => {
    const waiting = (await teacher('get_teacher_threads')).find((t) => t.messages.at(-1)!.author === 'student')!;
    await teacher('post_teacher_threads_id_messages', { path: { id: waiting.id }, body: { text: 'Yes, with for: I have played…', fileIds: [] } });
    expect((await teacher('get_teacher_dashboard')).unanswered).toBe(0);
  });

  it('AI lesson: notes only, no invented sections, no auto-publish', async () => {
    const before = (await teacher('get_teacher_lessons')).length;
    await expectError(teacher('post_teacher_ai_lesson', { body: { studentId: ANNA_ID } }), 422, 'VALIDATION');
    await expectError(teacher('post_teacher_ai_lesson', { body: { studentId: ANNA_ID, audioId: '00000000-0000-4000-8000-000000000001' } }), 503, 'AI_UNAVAILABLE');
    const notes =
      'Сегодня с Аней проходили Present Perfect, разницу между since и for. Новые слова experience, recently, already, yet, abroad. Она постоянно забывает третью форму глагола. На домашку написать 10 предложений о своём жизненном опыте.';
    const c = await teacher('post_teacher_ai_lesson', { body: { studentId: ANNA_ID, notes } });
    expect(c.title).toBe('Present Perfect: since and for');
    expect(c.terms.map((t) => t.en)).toEqual(['experience', 'recently', 'already', 'yet', 'abroad']);
    expect(c.terms[0]!.translation).toBe('досвід, враження');
    expect(c.blocks.map((b) => b.kind)).toEqual(['summary', 'takeaways', 'grammar', 'mistakes']);
    expect(c.homework?.description).toMatch(/^Написать 10 предложений/);
    expect(JSON.stringify(c)).not.toContain('Аней');
    expect((await teacher('get_teacher_lessons')).length).toBe(before);
  });

  it('AI lesson leaves sections empty when the notes say nothing about them', () => {
    const c = generateLesson({ notes: 'Words: brave, journey', native: 'ru', date: '2026-12-13' });
    expect(c.title).toBe('');
    expect(c.blocks).toEqual([]);
    expect(c.homework).toBeUndefined();
    expect(c.terms.map((t) => t.translation)).toEqual(['храбрый', 'путешествие']);
  });

  it('ai/term for the teacher requires studentId and uses the student language', async () => {
    await expectError(teacher('post_ai_term', { body: { en: 'brave' } }), 422, 'VALIDATION');
    expect((await teacher('post_ai_term', { body: { en: 'journey', studentId: IVAN_ID } })).translation).toBe('путешествие');
  });
});
