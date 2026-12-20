import { normalize } from '@/domain/normalization';
import { schedule, type Rating } from '@/domain/srs';
import { addDays, localDate } from '@/domain/time';
import type { Content, Term } from '../types';
import { SEED_LESSONS } from './data';
import { seedExtraStudents } from './seed-extra';
import { eveningOf, mulberry32, seedId } from './seed-utils';
import { DEFAULT_SETTINGS, SCHEMA_VERSION, type DbAnswer, type DbAssignment, type DbLesson, type DbPractice, type DbState, type DbThread, type DbWord } from './state';

export const DEMO_STUDENT_ID = '7d0c2a8e-4b1f-4c3e-9a51-2f6b8d9e0a11';
const TZ = 'Europe/Kyiv';
const M = DEMO_STUDENT_ID;
const DAY = 86_400_000;

export { mulberry32 };

/** Target stage per word for each lesson; the history below is generated to land on these. */
const TARGET_STAGES: number[][] = [
  [7, 6, 6, 7, 8, 6, 6, 5, 6, 7],
  [5, 6, 4, 5, 6, 4, 5, 3, 4, 5],
  [3, 4, 2, 3, 4, 5, 2, 3, 1, 3],
  [2, 3, 1, 2, 3, 2, 1, 2, 3, 0],
  [1, 1, 0, 0, 0, 0, 0, 0, 0, 0],
];
/** Words that are due right now (lesson index, word index). */
const DUE_NOW: [number, number][] = [
  [0, 7], [0, 3], [1, 2], [1, 7], [1, 8], [2, 2], [2, 6], [2, 8], [3, 2], [3, 6], [4, 0], [4, 1],
];
/** Words that become "difficult": ≥3 × again in the last five ratings. */
const DIFFICULT: [number, number][] = [
  [2, 8],
  [2, 6],
];
/** Local days (days ago) without any practice: gives a 7-day streak that ended yesterday. */
const SKIPPED_DAYS = new Set([8, 13, 19, 20, 26]);

export function createSeed(now: Date): DbState {
  const rand = mulberry32(20261213);
  const today = localDate(now, TZ);

  const words: DbWord[] = [];
  const lessons: DbLesson[] = [];
  const assignments: DbAssignment[] = [];
  const lessonWordIds: string[][] = [];

  SEED_LESSONS.forEach((seed) => {
    const date = addDays(today, -seed.daysAgo);
    const publishedAt = eveningOf(date, -120);
    const lessonId = seedId(rand);
    const terms: Term[] = seed.terms.map((t) => ({
      en: t.en,
      translation: t.translation,
      ipa: t.ipa,
      pos: t.pos,
      topic: seed.topic,
      examples: [{ en: t.example, translation: t.exampleTranslation }],
      ...(t.accepted ? { accepted: t.accepted } : {}),
    }));
    const ids = terms.map((term) => {
      const id = seedId(rand);
      words.push({
        id,
        studentId: M,
        term,
        normalized: normalize(term.en),
        sense: '',
        stage: 0,
        revision: 0,
        favorite: false,
        createdAt: publishedAt,
        source: 'teacher',
        lessonIds: [lessonId],
      });
      return id;
    });
    lessonWordIds.push(ids);

    let assignmentId: string | undefined;
    let homework: Content['homework'];
    if (seed.homework) {
      assignmentId = seedId(rand);
      const due = addDays(date, seed.homework.dueInDays);
      homework = {
        title: seed.homework.title,
        description: seed.homework.description,
        dueAt: new Date(`${due}T20:59:00Z`).toISOString(),
        fileIds: [],
      };
      assignments.push({
        id: assignmentId,
        studentId: M,
        lessonId,
        task: homework,
        state: 'todo',
        submissions: [],
        assignedAt: publishedAt,
      });
    }

    const content: Content = {
      title: seed.title,
      date,
      blocks: seed.blocks.map((b) => ({ kind: b.kind, text: b.text, ...(b.url ? { url: b.url } : {}) })),
      terms,
      fileIds: [],
      ...(homework ? { homework } : {}),
    };
    lessons.push({
      id: lessonId,
      version: 1,
      publishedVersion: 1,
      draft: { studentIds: [M], content: structuredClone(content) },
      published: content,
      recipients: [M],
      createdAt: publishedAt,
      updatedAt: publishedAt,
      publishedAt,
    });
  });

  // --- 30 days of practice history -------------------------------------------------------
  const practices: DbPractice[] = [];
  const answers: DbAnswer[] = [];
  const wordById = new Map(words.map((w) => [w.id, w]));

  const addSession = (
    date: string,
    minute: number,
    mode: DbAnswer['mode'],
    pool: DbWord[],
    count: number,
    ratingFor: (w: DbWord) => Rating | boolean,
  ) => {
    if (!pool.length) return;
    const practiceId = seedId(rand);
    const createdAt = eveningOf(date, minute);
    let remembered = 0;
    let correct = 0;
    let errors = 0;
    let seconds = 0;
    const chosen = [...pool].sort(() => rand() - 0.5).slice(0, count);
    chosen.forEach((w, position) => {
      const s = 3 + Math.floor(rand() * 9);
      seconds += s;
      const at = new Date(new Date(createdAt).getTime() + seconds * 1000).toISOString();
      const outcome = ratingFor(w);
      if (typeof outcome === 'string') {
        if (outcome === 'good' || outcome === 'easy') remembered++;
        else errors++;
        answers.push({ id: seedId(rand), studentId: M, practiceId, position, wordId: w.id, mode, scope: 'daily', at, seconds: s, rating: outcome });
      } else {
        if (outcome) correct++;
        else errors++;
        answers.push({ id: seedId(rand), studentId: M, practiceId, position, wordId: w.id, mode, scope: 'custom', at, seconds: s, correct: outcome });
      }
    });
    practices.push({
      id: practiceId,
      studentId: M,
      start: { mode, scope: mode === 'cards' ? 'daily' : 'custom', direction: 'mixed', limit: count },
      createdAt,
      finishedAt: new Date(new Date(createdAt).getTime() + seconds * 1000).toISOString(),
      queue: [],
      completed: chosen.length,
      pendingRequeue: [],
      activeSeconds: seconds,
      remembered,
      correct,
      errors,
    });
  };

  const difficultIds = new Set(DIFFICULT.map(([l, w]) => lessonWordIds[l]![w]!));
  for (let daysAgo = 29; daysAgo >= 1; daysAgo--) {
    if (SKIPPED_DAYS.has(daysAgo)) continue;
    const date = addDays(today, -daysAgo);
    const available = words.filter((w) => w.createdAt.slice(0, 10) < date && TARGET_STAGES.flat()[words.indexOf(w)]! > 0);
    const cardRating = (): Rating => {
      const r = rand();
      return r < 0.07 ? 'again' : r < 0.2 ? 'hard' : r < 0.82 ? 'good' : 'easy';
    };
    addSession(date, Math.floor(rand() * 60), 'cards', available.filter((w) => !difficultIds.has(w.id)), 8 + Math.floor(rand() * 10), cardRating);
    if (daysAgo % 3 === 0) addSession(date, 70, 'choice', available, 8, () => rand() < 0.86);
    if (daysAgo % 5 === 0) addSession(date, 90, 'writing', available, 6, () => rand() < 0.74);
  }
  // Recent struggles with the difficult words (yesterday and two days ago).
  for (const id of difficultIds) {
    const w = wordById.get(id)!;
    const pattern: Rating[] = ['again', 'good', 'again', 'hard', 'again'];
    pattern.forEach((rating, i) => {
      const date = addDays(today, i < 3 ? -2 : -1);
      answers.push({
        id: seedId(rand),
        studentId: M,
        practiceId: practices[practices.length - 1]!.id,
        position: 100 + i,
        wordId: w.id,
        mode: 'cards',
        scope: 'daily',
        at: eveningOf(date, 100 + i),
        seconds: 9,
        rating,
      });
    });
  }

  // Random history must not make other words "difficult" by accident.
  answers.sort((a, b) => a.at.localeCompare(b.at));
  for (const w of words) {
    if (difficultIds.has(w.id)) continue;
    const cards = answers.filter((a) => a.wordId === w.id && a.mode === 'cards');
    for (const a of cards.slice(-5)) if (a.rating === 'again') a.rating = 'hard';
  }

  // --- Final word state: stages and due dates --------------------------------------------
  const dueNow = new Set(DUE_NOW.map(([l, w]) => lessonWordIds[l]![w]!));
  words.forEach((w, index) => {
    const stage = TARGET_STAGES.flat()[index]!;
    w.stage = stage;
    w.revision = answers.filter((a) => a.wordId === w.id && a.mode === 'cards').length;
    if (stage === 0) return;
    if (dueNow.has(w.id)) {
      w.dueAt = new Date(now.getTime() - (1 + rand() * 20) * 3_600_000).toISOString();
    } else {
      const full = schedule(stage - 1, 'good', now).dueAt.getTime() - now.getTime();
      w.dueAt = new Date(now.getTime() + Math.max(full * (0.2 + rand() * 0.7), DAY / 2)).toISOString();
    }
  });
  words.find((w) => w.term.en === 'delicious')!.favorite = true;
  words.find((w) => w.term.en === 'souvenir')!.favorite = true;
  words.find((w) => w.term.en === 'achieve')!.favorite = true;

  // --- Homework states ---------------------------------------------------------------------
  const first = assignments[0]!;
  const firstLessonDate = lessons[0]!.published!.date;
  first.state = 'checked';
  first.submissions = [
    {
      id: seedId(rand),
      attempt: 1,
      payload: {
        text: 'I usually wake up at seven. I always have breakfast with my sister. Then I get dressed and go to school. After school I play football. I never go to bed late. In the evening I do my homework and read comics.',
        fileIds: [],
      },
      submittedAt: eveningOf(addDays(firstLessonDate, 3), 20),
      review: { decision: 'checked', comment: 'Great job, Maksym! Only one tip: "She goes", "He brushes" — don’t forget -s with he / she / it.', grade: '11/12' },
      reviewedAt: eveningOf(addDays(firstLessonDate, 4), -60),
    },
  ];

  // --- Questions ---------------------------------------------------------------------------
  const achieve = words.find((w) => w.term.en === 'achieve')!;
  const askedAt = eveningOf(addDays(today, -1), 10);
  const threads: DbThread[] = [
    {
      id: seedId(rand),
      studentId: M,
      category: 'vocabulary',
      context: { kind: 'word', id: achieve.id },
      createdAt: askedAt,
      messages: [
        { id: seedId(rand), author: 'student', sentAt: askedAt, payload: { text: 'А чим achieve відрізняється від reach?', fileIds: [] } },
        {
          id: seedId(rand),
          author: 'teacher',
          sentAt: eveningOf(addDays(today, -1), 55),
          payload: {
            text: 'Чудове питання! Achieve — коли ти досягаєш мети чи результату завдяки зусиллям: achieve a goal, achieve success. Reach — коли ти доходиш до місця або рівня: reach the top, reach 100 points. Іноді можна обидва: reach / achieve a goal.',
            fileIds: [],
          },
        },
      ],
    },
  ];

  const maksym: DbState['students'][number] = {
    id: DEMO_STUDENT_ID,
    profile: {
      firstName: 'Maksym',
      lastName: 'Kovalenko',
      age: 12,
      level: 'A2',
      native: 'uk',
      ui: 'en',
      timezone: TZ,
      dailyLimit: 10,
      active: true,
    },
    settings: { ...DEFAULT_SETTINGS },
    linked: true,
    consentAt: eveningOf(addDays(today, -30), 0),
    notes: 'Loves football and comics. Often forgets -s with he / she / it.\nNext lesson: Present Perfect vs Past Simple.',
    createdAt: eveningOf(addDays(today, -31), 0),
  };

  const state: DbState = {
    schema: SCHEMA_VERSION,
    seededAt: now.toISOString(),
    students: [maksym],
    groups: [],
    currentStudentId: DEMO_STUDENT_ID,
    words,
    lessons,
    assignments,
    threads,
    practices,
    answers,
    files: [],
    requests: {},
  };
  seedExtraStudents(state, now);
  return state;
}
