import { beforeEach, describe, expect, it } from 'vitest';
import { MockServer, type StateStore } from '@/client/mock/server';
import type { DbState } from '@/client/mock/state';
import { ApiError } from '@/client/errors';
import { mulberry32 } from '@/client/mock/seed';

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
let store: ReturnType<typeof memoryStore>;
const blobs = new Map<string, number>();

beforeEach(() => {
  clock = new Date('2026-12-13T10:00:00Z');
  store = memoryStore();
  blobs.clear();
  server = new MockServer({ store, blobs: { size: async (id) => blobs.get(id) ?? null }, now: () => clock, random: mulberry32(1) });
});

async function expectError(p: Promise<unknown>, status: number, code: string) {
  await expect(p).rejects.toSatisfy((e: unknown) => e instanceof ApiError && e.status === status && e.code === code);
}

describe('demo seed', () => {
  it('has 1 A2 student, 50 words, 5 lessons, 3 assignments and 30 days of history', async () => {
    const me = await server.call('get_me');
    expect(me.profile.level).toBe('A2');
    expect(await server.call('get_words', { query: { limit: 100 } })).toHaveLength(50);
    expect(await server.call('get_lessons')).toHaveLength(5);
    expect(await server.call('get_assignments')).toHaveLength(3);
    const stats = await server.call('get_progress', { query: { days: 30 } });
    expect(stats.days).toHaveLength(30);
    expect(stats.days.filter((d) => d.reviewed > 0).length).toBeGreaterThan(20);
    expect(stats.streak).toBe(7);
    expect(stats.difficult).toBe(2);
    expect(stats.tested).toBeGreaterThan(0);
  });

  it('home shows due and new words within the daily limit', async () => {
    const home = await server.call('get_home');
    expect(home.due).toBe(12);
    expect(home.new).toBe(9);
    expect(home.target).toBe(21);
    expect(home.latest?.content.title).toBe('Goals & Achievements');
    expect(home.upcoming?.overdue).toBe(true);
  });
});

describe('practice (cards)', () => {
  it('daily: due words first, then new; good on a new word sets stage 1 in 10 min', async () => {
    let p = await server.call('post_practice', { body: { mode: 'cards', scope: 'daily', direction: 'en' } });
    expect(p.total).toBe(21);
    expect(p.next?.word?.stage).toBeGreaterThan(0);
    // Answer the 12 due cards with "good", then the first new one.
    for (let i = 0; i < 12; i++) {
      const r = await server.call('post_practice_id_answers', { path: { id: p.id }, body: { position: i, rating: 'good', seconds: 5 } });
      p = r.practice;
    }
    const newWord = p.next!.word!;
    expect(newWord.stage).toBe(0);
    const r = await server.call('post_practice_id_answers', { path: { id: p.id }, body: { position: 12, rating: 'good', seconds: 5 } });
    expect(r.stage).toBe(1);
    expect(Date.parse(r.dueAt!) - clock.getTime()).toBe(10 * 60_000);
    const after = await server.call('get_words_id', { path: { id: newWord.id } });
    expect(after.revision).toBe(newWord.revision + 1);
  });

  it('rejects wrong positions and wrong answer shapes', async () => {
    const p = await server.call('post_practice', { body: { mode: 'cards', scope: 'daily', direction: 'mixed', limit: 3 } });
    await expectError(server.call('post_practice_id_answers', { path: { id: p.id }, body: { position: 1, rating: 'good', seconds: 1 } }), 409, 'STALE_ITEM');
    await expectError(server.call('post_practice_id_answers', { path: { id: p.id }, body: { position: 0, text: 'x', seconds: 1 } }), 422, 'VALIDATION');
  });

  it('is idempotent with the same key and refuses key reuse with another body', async () => {
    const p = await server.call('post_practice', { body: { mode: 'cards', scope: 'daily', direction: 'en', limit: 2 } });
    const args = { path: { id: p.id }, body: { position: 0, rating: 'easy' as const, seconds: 3 }, idempotencyKey: 'k1' };
    const a = await server.call('post_practice_id_answers', args);
    const b = await server.call('post_practice_id_answers', args);
    expect(b).toEqual(a);
    expect(b.practice.completed).toBe(1);
    await expectError(
      server.call('post_practice_id_answers', { ...args, body: { position: 0, rating: 'good', seconds: 3 } }),
      409,
      'KEY_REUSED',
    );
  });

  it('daily new-word limit counts words introduced today', async () => {
    const p = await server.call('post_practice', { body: { mode: 'cards', scope: 'new', direction: 'en' } });
    expect(p.total).toBe(9);
    for (let i = 0; i < 9; i++) await server.call('post_practice_id_answers', { path: { id: p.id }, body: { position: i, rating: 'good', seconds: 2 } });
    await server.call('post_words', { body: { en: 'brave', translation: 'хоробрий', examples: [] } });
    await server.call('post_words', { body: { en: 'lazy', translation: 'лінивий', examples: [] } });
    const again = await server.call('post_practice', { body: { mode: 'cards', scope: 'new', direction: 'en' } });
    expect(again.total).toBe(1); // dailyLimit 10, 9 already introduced today
  });

  it('again is re-shown at the end of the session only after 10 minutes', async () => {
    const p = await server.call('post_practice', { body: { mode: 'cards', scope: 'daily', direction: 'en', limit: 2 } });
    await server.call('post_practice_id_answers', { path: { id: p.id }, body: { position: 0, rating: 'again', seconds: 2 } });
    clock = new Date(clock.getTime() + 11 * 60_000);
    const r = await server.call('post_practice_id_answers', { path: { id: p.id }, body: { position: 1, rating: 'good', seconds: 2 } });
    expect(r.practice.total).toBe(3);
    expect(r.practice.finished).toBe(false);
    const last = await server.call('post_practice_id_answers', { path: { id: p.id }, body: { position: 2, rating: 'good', seconds: 2 } });
    expect(last.practice.finished).toBe(true);
    expect(last.practice.next).toBeUndefined();
  });

  it('finishing a daily practice keeps the streak going today', async () => {
    const p = await server.call('post_practice', { body: { mode: 'cards', scope: 'daily', direction: 'en', limit: 1 } });
    await server.call('post_practice_id_answers', { path: { id: p.id }, body: { position: 0, rating: 'good', seconds: 2 } });
    const stats = await server.call('get_progress');
    expect(stats.streak).toBe(8);
  });

  it('mistakes scope repeats hard/again words of a previous practice', async () => {
    const p = await server.call('post_practice', { body: { mode: 'cards', scope: 'daily', direction: 'en', limit: 3 } });
    await server.call('post_practice_id_answers', { path: { id: p.id }, body: { position: 0, rating: 'hard', seconds: 2 } });
    await server.call('post_practice_id_answers', { path: { id: p.id }, body: { position: 1, rating: 'good', seconds: 2 } });
    await server.call('post_practice_id_answers', { path: { id: p.id }, body: { position: 2, rating: 'good', seconds: 2 } });
    const m = await server.call('post_practice', { body: { mode: 'cards', scope: 'mistakes', direction: 'en', previousId: p.id } });
    expect(m.total).toBe(1);
    await expectError(server.call('post_practice', { body: { mode: 'cards', scope: 'mistakes', direction: 'en' } }), 422, 'VALIDATION');
  });
});

describe('practice (tests)', () => {
  it('choice: 4 distinct options, solution after answering, no schedule change', async () => {
    const p = await server.call('post_practice', { body: { mode: 'choice', scope: 'custom', direction: 'en', limit: 5 } });
    const item = p.next!;
    expect(item.word).toBeUndefined();
    expect(item.options).toHaveLength(4);
    expect(new Set(item.options!.map((o) => o.text)).size).toBe(4);
    const before = await server.call('get_words', { query: { limit: 100 } });
    const r = await server.call('post_practice_id_answers', { path: { id: p.id }, body: { position: 0, optionId: item.options![0]!.id, seconds: 4 } });
    expect(typeof r.correct).toBe('boolean');
    expect(r.solution).toBeTruthy();
    const after = await server.call('get_words', { query: { limit: 100 } });
    expect(after.map((w) => [w.stage, w.dueAt])).toEqual(before.map((w) => [w.stage, w.dueAt]));
    await expectError(server.call('post_practice_id_answers', { path: { id: p.id }, body: { position: 1, rating: 'good', seconds: 1 } }), 422, 'VALIDATION');
  });

  it('writing grades the typed answer', async () => {
    const p = await server.call('post_practice', { body: { mode: 'writing', scope: 'custom', direction: 'native', limit: 1 } });
    const words = await server.call('get_words', { query: { limit: 100 } });
    const word = words.find((w) => w.term.translation === p.next!.prompt)!;
    const r = await server.call('post_practice_id_answers', { path: { id: p.id }, body: { position: 0, text: `  ${word.term.en.toUpperCase()} `, seconds: 4 } });
    expect(r.correct).toBe(true);
  });

  it('match: 5 pairs, options shrink as pairs are matched', async () => {
    const p = await server.call('post_practice', { body: { mode: 'match', scope: 'custom', direction: 'en', limit: 5 } });
    expect(p.total).toBe(5);
    expect(p.next!.options).toHaveLength(5);
    const r = await server.call('post_practice_id_answers', { path: { id: p.id }, body: { position: 0, optionId: p.next!.options![0]!.id, seconds: 2 } });
    expect(r.practice.next!.options).toHaveLength(4);
  });

  it('NOT_ENOUGH_WORDS for match with fewer than 5 words', async () => {
    await expectError(server.call('post_practice', { body: { mode: 'match', scope: 'favorites', direction: 'en' } }), 422, 'NOT_ENOUGH_WORDS');
  });
});

describe('dictionary', () => {
  it('filters, searches, sorts and prevents duplicates', async () => {
    expect((await server.call('get_words', { query: { filter: 'favorites' } })).length).toBe(3);
    expect((await server.call('get_words', { query: { filter: 'difficult' } })).length).toBe(2);
    expect((await server.call('get_words', { query: { q: 'досяг' } })).map((w) => w.term.en).sort()).toEqual(['achieve', 'reach']);
    const alpha = await server.call('get_words', { query: { sort: 'alpha', limit: 3 } });
    expect(alpha[0]!.term.en).toBe('a slice of');
    await expectError(server.call('post_words', { body: { en: ' Achieve ', translation: 'x', examples: [] } }), 409, 'DUPLICATE');
    await expectError(server.call('post_words', { body: { en: 'new', translation: '', examples: [] } }), 422, 'VALIDATION');
  });

  it('ai/term suggests offline or reports unavailability', async () => {
    const t = await server.call('post_ai_term', { body: { en: 'Brave' } });
    expect(t.translation).toBe('хоробрий');
    await expectError(server.call('post_ai_term', { body: { en: 'zzzz' } }), 503, 'AI_UNAVAILABLE');
    await expectError(server.call('post_ai_term', { body: { en: 'brave', studentId: '00000000-0000-4000-8000-000000000001' } }), 403, 'FORBIDDEN');
  });
});

describe('homework and questions', () => {
  it('submit → returned → resubmit keeps the first attempt', async () => {
    const todo = (await server.call('get_assignments')).find((a) => a.state === 'todo')!;
    await expectError(server.call('post_assignments_id_submissions', { path: { id: todo.id }, body: { fileIds: [] } }), 422, 'EMPTY');
    await server.call('post_assignments_id_submissions', { path: { id: todo.id }, body: { text: 'First try', fileIds: [] } });
    await expectError(server.call('post_assignments_id_submissions', { path: { id: todo.id }, body: { text: 'Again', fileIds: [] } }), 409, 'ALREADY_SUBMITTED');
    expect(server.demoReview('returned')).toBe(true);
    await server.call('post_assignments_id_submissions', { path: { id: todo.id }, body: { text: 'Second try', fileIds: [] } });
    const a = (await server.call('get_assignments')).find((x) => x.id === todo.id)!;
    expect(a.state).toBe('submitted');
    expect(a.submissions.map((s) => [s.attempt, s.payload.text])).toEqual([
      [1, 'First try'],
      [2, 'Second try'],
    ]);
    expect(a.submissions[0]!.review?.decision).toBe('returned');
  });

  it('files: reserve, upload, complete, attach', async () => {
    await expectError(server.call('post_files', { body: { name: 'a.exe', mime: 'application/x-msdownload', bytes: 10 } }), 422, 'FILE_TYPE');
    const up = await server.call('post_files', { body: { name: 'a.png', mime: 'image/png', bytes: 10 } });
    await expectError(server.call('post_files_id_complete', { path: { id: up.id } }), 422, 'UPLOAD_MISMATCH');
    blobs.set(up.id, 10);
    await server.call('post_files_id_complete', { path: { id: up.id } });
    const t = await server.call('post_threads', { body: { category: 'grammar', payload: { fileIds: [up.id] } } });
    expect(t.messages[0]!.payload.fileIds).toEqual([up.id]);
  });

  it('questions with context and teacher reply', async () => {
    const word = (await server.call('get_words'))[0]!;
    const t = await server.call('post_threads', { body: { category: 'vocabulary', context: { kind: 'word', id: word.id }, payload: { text: 'Why?', fileIds: [] } } });
    expect(t.context).toEqual({ kind: 'word', id: word.id });
    expect(server.demoReply()).toBe(true);
    const threads = await server.call('get_threads');
    expect(threads.find((x) => x.id === t.id)!.messages.at(-1)!.author).toBe('teacher');
  });

  it('teacher operations are forbidden for the student', async () => {
    await expectError(server.call('get_teacher_dashboard'), 403, 'FORBIDDEN');
  });

  it('persists state across server instances', async () => {
    const w = (await server.call('get_words'))[0]!;
    await server.call('put_words_id_favorite', { path: { id: w.id }, body: { favorite: !w.favorite } });
    const reloaded = new MockServer({ store, blobs: { size: async () => null }, now: () => clock });
    expect((await reloaded.call('get_words_id', { path: { id: w.id } })).favorite).toBe(!w.favorite);
  });
});
