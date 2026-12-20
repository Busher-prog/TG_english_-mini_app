import { normalize } from '@/domain/normalization';
import { schedule, type Rating } from '@/domain/srs';
import { addDays, localDate } from '@/domain/time';
import type { Block, Content, Profile, Review, Term } from '../types';
import { GLOSSARY } from './data';
import { eveningOf, mulberry32, seedId } from './seed-utils';
import { DEFAULT_SETTINGS, type DbAnswer, type DbState, type DbWord } from './state';

/**
 * Extra synthetic students for the teacher panel (stage 2). Maksym stays exactly as in stage 1;
 * these students use their own PRNG so his data does not change.
 */

export const ANNA_ID = '3b9f6c2e-8a41-4d7e-b2c5-91e0f4a7d3b2';
export const IVAN_ID = '5e2a8d14-6c3b-4f9a-8e71-0d4b2c6a9f15';
export const SOFIA_ID = '9c4e1a7b-2d5f-4b8c-a3e6-7f1d0b5c8e24';

interface ExtraLesson {
  daysAgo: number;
  title: string;
  topic: string;
  keys: (keyof typeof GLOSSARY)[];
  blocks: Block[];
  /** Stage range the words end up in. */
  stages: [number, number];
  homework?: {
    title: string;
    description: string;
    dueInDays: number;
    state: 'todo' | 'submitted' | 'checked';
    submittedDaysAgo?: number;
    text?: string;
    review?: Review;
  };
}

interface ExtraStudent {
  id: string;
  profile: Profile;
  linked: boolean;
  notes: string;
  createdDaysAgo: number;
  lessons: ExtraLesson[];
  /** Local days (days ago, 0 = today) with a finished daily practice. */
  activeDays: number[];
  question?: { daysAgo: number; category: string; text: string; answer?: string };
}

const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

const EXTRA: ExtraStudent[] = [
  {
    id: ANNA_ID,
    profile: { firstName: 'Anna', lastName: 'Shevchenko', age: 14, level: 'B1', native: 'uk', ui: 'uk', timezone: 'Europe/Kyiv', dailyLimit: 12, active: true },
    linked: true,
    notes: 'Very motivated, reads a lot. Mixes up since and for.\nNext lesson: Present Perfect Continuous.',
    createdDaysAgo: 40,
    lessons: [
      {
        daysAgo: 13,
        title: 'Making Plans',
        topic: 'Plans',
        keys: ['promise', 'prepare', 'invite', 'choose', 'remember', 'forget', 'worry', 'win', 'goal', 'helpful'],
        stages: [3, 6],
        blocks: [
          { kind: 'summary', text: 'We talked about plans for the weekend and the summer holidays and compared *going to* and *will*.' },
          { kind: 'grammar', text: '**going to** — a plan you already have: I’m going to visit my grandma.\n**will** — a decision now or a promise: I’ll help you!' },
        ],
        homework: {
          title: 'My summer plans',
          description: 'Write 8 sentences about your plans for the summer. Use going to and will.',
          dueInDays: 4,
          state: 'checked',
          submittedDaysAgo: 10,
          text: 'This summer I am going to visit my grandma in Lviv. We are going to bake cakes. I will help her in the garden. I am going to read five books. My friends and I are going to swim in the lake. I will learn to ride a horse. I promise I will write to my teacher. I am going to prepare for school.',
          review: { decision: 'checked', comment: 'Excellent, Anna! Very natural sentences.', grade: '12/12' },
        },
      },
      {
        daysAgo: 4,
        title: 'Present Perfect: Life Experience',
        topic: 'Experience',
        keys: ['adventure', 'brave', 'journey', 'dream', 'famous', 'curious', 'succeed', 'surprise', 'knowledge', 'decide'],
        stages: [0, 3],
        blocks: [
          { kind: 'summary', text: 'We learnt the Present Perfect to talk about life experience and the difference between *since* and *for*.' },
          { kind: 'takeaways', text: '- have / has + 3rd form: I have **been**, she has **seen**.\n- ever / never for experience: Have you **ever** been abroad?\n- **for** + a period, **since** + a starting point.' },
          { kind: 'mistakes', text: '~~I have been there last year~~ → I **went** there last year.\n~~I know him since 2020~~ → I **have known** him since 2020.' },
        ],
        homework: {
          title: 'Ten things I have done',
          description: 'Write 10 sentences about your life experience in the Present Perfect.',
          dueInDays: 5,
          state: 'submitted',
          submittedDaysAgo: 1,
          text: 'I have been to Poland twice. I have never seen the ocean. I have read all Harry Potter books. I have tried sushi. I have known my best friend since 2018. I have learned to play the guitar for two years. I have never flown in a plane. I have won a chess competition. I have met a famous writer. I have decided to become a doctor.',
        },
      },
    ],
    activeDays: range(0, 11),
    question: { daysAgo: 0, category: 'grammar', text: 'Можна сказати "I have learned the guitar for two years" чи треба інакше?' },
  },
  {
    id: IVAN_ID,
    profile: { firstName: 'Ivan', lastName: 'Sokolov', age: 9, level: 'A1', native: 'ru', ui: 'ru', timezone: 'Europe/Kyiv', dailyLimit: 8, active: true },
    linked: true,
    notes: 'Shy at first, likes animals and drawing. Short tasks work best.',
    createdDaysAgo: 30,
    lessons: [
      {
        daysAgo: 16,
        title: 'Friends and Neighbours',
        topic: 'People',
        keys: ['friendly', 'lazy', 'neighbour', 'enjoy', 'weather', 'mistake', 'explain', 'borrow', 'practice', 'century'],
        stages: [0, 3],
        blocks: [
          { kind: 'summary', text: 'We described friends and neighbours and practised *he is / she is*.' },
          { kind: 'grammar', text: 'He **is** friendly. She **is** lazy. They **are** my neighbours.' },
        ],
        homework: {
          title: 'My neighbour',
          description: 'Draw your neighbour or friend and write 5 sentences about them.',
          dueInDays: 7,
          state: 'todo',
        },
      },
    ],
    activeDays: [16, 15, 14, 13, 11, 10, 9],
    question: {
      daysAgo: 12,
      category: 'vocabulary',
      text: 'Как сказать «сосед» по-английски, если это девочка?',
      answer: 'Отличный вопрос! Neighbour подходит и для мальчика, и для девочки.',
    },
  },
  {
    id: SOFIA_ID,
    profile: { firstName: 'Sofia', lastName: 'Bondar', age: 11, level: 'A2', native: 'uk', ui: 'uk', timezone: 'Europe/Kyiv', dailyLimit: 10, active: true },
    linked: false,
    notes: 'New student, first lesson next week. Parents asked to focus on speaking.',
    createdDaysAgo: 1,
    lessons: [],
    activeDays: [],
  },
];

function termOf(key: string, native: 'uk' | 'ru', topic: string): Term {
  const g = GLOSSARY[key]!;
  return {
    en: key,
    translation: native === 'uk' ? g.uk : g.ru,
    ipa: g.ipa,
    pos: g.pos,
    topic,
    examples: [{ en: g.example, translation: native === 'uk' ? g.uk_ex : g.ru_ex }],
  };
}

export function seedExtraStudents(state: DbState, now: Date): void {
  const rand = mulberry32(42);
  const DAY = 86_400_000;
  state.groups.push({ id: '00000000-0000-4000-8000-00000000a001', name: 'Ukrainian speakers', studentIds: [ANNA_ID, SOFIA_ID], createdAt: now.toISOString() });

  for (const x of EXTRA) {
    const today = localDate(now, x.profile.timezone);
    state.students.push({
      id: x.id,
      profile: x.profile,
      settings: { ...DEFAULT_SETTINGS, ui: x.profile.ui },
      linked: x.linked,
      ...(x.linked ? { consentAt: eveningOf(addDays(today, -x.createdDaysAgo + 1), 0) } : {}),
      notes: x.notes,
      createdAt: eveningOf(addDays(today, -x.createdDaysAgo), 0),
    });

    const own: { word: DbWord; stages: [number, number] }[] = [];
    for (const l of x.lessons) {
      const date = addDays(today, -l.daysAgo);
      const publishedAt = eveningOf(date, -120);
      const lessonId = seedId(rand);
      const terms = l.keys.map((k) => termOf(k, x.profile.native, l.topic));
      for (const term of terms) {
        const word: DbWord = {
          id: seedId(rand),
          studentId: x.id,
          term,
          normalized: normalize(term.en),
          sense: '',
          stage: 0,
          revision: 0,
          favorite: false,
          createdAt: publishedAt,
          source: 'teacher',
          lessonIds: [lessonId],
        };
        state.words.push(word);
        own.push({ word, stages: l.stages });
      }
      let homework: Content['homework'];
      if (l.homework) {
        const due = addDays(date, l.homework.dueInDays);
        homework = { title: l.homework.title, description: l.homework.description, dueAt: new Date(`${due}T20:59:00Z`).toISOString(), fileIds: [] };
        const hw = l.homework;
        const submittedAt = hw.submittedDaysAgo !== undefined ? eveningOf(addDays(today, -hw.submittedDaysAgo), 30) : undefined;
        state.assignments.push({
          id: seedId(rand),
          studentId: x.id,
          lessonId,
          task: homework,
          state: hw.state,
          assignedAt: publishedAt,
          submissions:
            submittedAt && hw.text
              ? [
                  {
                    id: seedId(rand),
                    attempt: 1,
                    payload: { text: hw.text, fileIds: [] },
                    submittedAt,
                    ...(hw.review ? { review: hw.review, reviewedAt: new Date(Date.parse(submittedAt) + 20 * 3_600_000).toISOString() } : {}),
                  },
                ]
              : [],
        });
      }
      const content: Content = { title: l.title, date, blocks: l.blocks, terms, fileIds: [], ...(homework ? { homework } : {}) };
      state.lessons.push({
        id: lessonId,
        version: 1,
        publishedVersion: 1,
        draft: { studentIds: [x.id], content: structuredClone(content) },
        published: content,
        recipients: [x.id],
        createdAt: publishedAt,
        updatedAt: publishedAt,
        publishedAt,
      });
    }

    // Practice history: one finished daily cards session per active day.
    for (const daysAgo of [...x.activeDays].sort((a, b) => b - a)) {
      const date = addDays(today, -daysAgo);
      const pool = own.filter((o) => localDate(new Date(o.word.createdAt), x.profile.timezone) < date || daysAgo === 0);
      if (!pool.length) continue;
      const practiceId = seedId(rand);
      const createdAt = daysAgo === 0 ? new Date(now.getTime() - 2 * 3_600_000).toISOString() : eveningOf(date, Math.floor(rand() * 60));
      const chosen = [...pool].sort(() => rand() - 0.5).slice(0, 10 + Math.floor(rand() * 4));
      let seconds = 0;
      let remembered = 0;
      let errors = 0;
      chosen.forEach(({ word }, position) => {
        const s = 3 + Math.floor(rand() * 8);
        seconds += s;
        const r = rand();
        const rating: Rating = r < 0.05 ? 'again' : r < 0.18 ? 'hard' : r < 0.85 ? 'good' : 'easy';
        if (rating === 'good' || rating === 'easy') remembered++;
        else errors++;
        const answer: DbAnswer = {
          id: seedId(rand),
          studentId: x.id,
          practiceId,
          position,
          wordId: word.id,
          mode: 'cards',
          scope: 'daily',
          at: new Date(Date.parse(createdAt) + seconds * 1000).toISOString(),
          seconds: s,
          rating,
        };
        state.answers.push(answer);
      });
      state.practices.push({
        id: practiceId,
        studentId: x.id,
        start: { mode: 'cards', scope: 'daily', direction: 'mixed', limit: chosen.length },
        createdAt,
        finishedAt: new Date(Date.parse(createdAt) + seconds * 1000).toISOString(),
        queue: [],
        completed: chosen.length,
        pendingRequeue: [],
        activeSeconds: seconds,
        remembered,
        correct: 0,
        errors,
      });
    }

    // Final word stages and due dates.
    for (const { word, stages } of own) {
      const ratings = state.answers.filter((a) => a.wordId === word.id);
      word.revision = ratings.length;
      if (!ratings.length) continue;
      word.stage = stages[0] + Math.floor(rand() * (stages[1] - stages[0] + 1));
      if (word.stage === 0) word.stage = 1;
      if (rand() < 0.3) word.dueAt = new Date(now.getTime() - (1 + rand() * 30) * 3_600_000).toISOString();
      else {
        const full = schedule(word.stage - 1, 'good', now).dueAt.getTime() - now.getTime();
        word.dueAt = new Date(now.getTime() + Math.max(full * (0.2 + rand() * 0.7), DAY / 2)).toISOString();
      }
    }

    if (x.question) {
      const q = x.question;
      const askedAt = q.daysAgo === 0 ? new Date(now.getTime() - 3 * 3_600_000).toISOString() : eveningOf(addDays(today, -q.daysAgo), 15);
      state.threads.push({
        id: seedId(rand),
        studentId: x.id,
        category: q.category,
        createdAt: askedAt,
        messages: [
          { id: seedId(rand), author: 'student', sentAt: askedAt, payload: { text: q.text, fileIds: [] } },
          ...(q.answer
            ? [{ id: seedId(rand), author: 'teacher' as const, sentAt: new Date(Date.parse(askedAt) + 2 * 3_600_000).toISOString(), payload: { text: q.answer, fileIds: [] } }]
            : []),
        ],
      });
    }
  }

  // A draft lesson for Maksym: students never see drafts.
  const created = new Date(now.getTime() - 26 * 3_600_000).toISOString();
  state.lessons.push({
    id: seedId(rand),
    version: 2,
    draft: {
      studentIds: [state.students[0]!.id],
      content: {
        title: 'Present Perfect vs Past Simple',
        date: localDate(new Date(now.getTime() + 2 * DAY), 'Europe/Kyiv'),
        blocks: [{ kind: 'summary', text: 'Plan: compare *I have been* and *I went*. Use football stories.' }],
        terms: [termOf('succeed', 'uk', 'Experience'), termOf('famous', 'uk', 'Experience')],
        fileIds: [],
      },
    },
    recipients: [],
    createdAt: created,
    updatedAt: created,
  });
}
