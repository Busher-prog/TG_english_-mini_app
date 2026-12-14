import { normalize } from '@/domain/normalization';
import type { Block, Content, Task, Term } from '../types';
import { GLOSSARY, SEED_LESSONS } from './data';

/**
 * Offline stand-in for the AI lesson assistant (SPEC §14). It never calls a paid API: it reads the
 * teacher's notes, fills words from a small dictionary and grammar from a small library.
 * Rule from the spec: when the notes do not say something, the section stays empty.
 */

type Native = 'uk' | 'ru';

/** Dictionary lookup for bulk paste and lesson words. Unknown words come back with an empty translation. */
export function lookupTerm(en: string, native: Native, topic?: string): Term {
  const key = normalize(en);
  const g = GLOSSARY[key];
  if (g) {
    return {
      en: key,
      translation: native === 'uk' ? g.uk : g.ru,
      ipa: g.ipa,
      pos: g.pos,
      ...(topic ? { topic } : {}),
      examples: [{ en: g.example, translation: native === 'uk' ? g.uk_ex : g.ru_ex }],
    };
  }
  if (native === 'uk') {
    for (const lesson of SEED_LESSONS) {
      const t = lesson.terms.find((x) => normalize(x.en) === key);
      if (t) {
        return {
          en: t.en,
          translation: t.translation,
          ipa: t.ipa,
          pos: t.pos,
          ...(topic ? { topic } : {}),
          examples: [{ en: t.example, translation: t.exampleTranslation }],
        };
      }
    }
  }
  return { en: en.trim(), translation: '', ...(topic ? { topic } : {}), examples: [] };
}

export function knowsTerm(en: string, native: Native): boolean {
  return lookupTerm(en, native).translation !== '';
}

interface GrammarTopic {
  match: RegExp;
  title: string;
  grammar: Record<Native, string>;
  takeaways: Record<Native, string>;
}

const GRAMMAR: GrammarTopic[] = [
  {
    match: /present perfect(?! continuous)/i,
    title: 'Present Perfect',
    grammar: {
      uk: '**have / has + 3-тя форма дієслова** — про досвід і результат, коли важливо «що», а не «коли».\nI **have seen** this film. She **has finished** her homework.\nЗапитання: **Have** you ever **been** abroad? Заперечення: I **haven’t** tried it yet.',
      ru: '**have / has + 3-я форма глагола** — об опыте и результате, когда важно «что», а не «когда».\nI **have seen** this film. She **has finished** her homework.\nВопрос: **Have** you ever **been** abroad? Отрицание: I **haven’t** tried it yet.',
    },
    takeaways: {
      uk: '- he / she / it → **has**, інші → **have**.\n- Після have / has — завжди 3-тя форма: been, seen, done.\n- Точного часу (yesterday, last year) з Present Perfect не вживаємо.',
      ru: '- he / she / it → **has**, остальные → **have**.\n- После have / has — всегда 3-я форма: been, seen, done.\n- Точное время (yesterday, last year) с Present Perfect не используем.',
    },
  },
  {
    match: /\bsince\b.*\bfor\b|\bfor\b.*\bsince\b/i,
    title: 'since and for',
    grammar: {
      uk: '**for** + період: for two years, for a week.\n**since** + момент початку: since 2020, since Monday.\nI have lived here **for** five years = I have lived here **since** 2021.',
      ru: '**for** + период: for two years, for a week.\n**since** + момент начала: since 2020, since Monday.\nI have lived here **for** five years = I have lived here **since** 2021.',
    },
    takeaways: {
      uk: '- **for** відповідає на «скільки часу?».\n- **since** відповідає на «з якого моменту?».',
      ru: '- **for** отвечает на «сколько времени?».\n- **since** отвечает на «с какого момента?».',
    },
  },
  {
    match: /past simple/i,
    title: 'Past Simple',
    grammar: {
      uk: 'Минулий час: правильні дієслова + **-ed** (played, watched), неправильні — 2-га форма (went, saw).\nПитання і заперечення з **did**: **Did** you go? I **didn’t** go.',
      ru: 'Прошедшее время: правильные глаголы + **-ed** (played, watched), неправильные — 2-я форма (went, saw).\nВопрос и отрицание с **did**: **Did** you go? I **didn’t** go.',
    },
    takeaways: {
      uk: '- Після did дієслово без -ed: Did you **play**?\n- Слова-підказки: yesterday, last week, ago.',
      ru: '- После did глагол без -ed: Did you **play**?\n- Слова-подсказки: yesterday, last week, ago.',
    },
  },
  {
    match: /present simple/i,
    title: 'Present Simple',
    grammar: {
      uk: 'Звички та розклад: I **play** football on Sundays.\nДля he / she / it додаємо **-s / -es**: she **plays**, he **watches**.',
      ru: 'Привычки и расписание: I **play** football on Sundays.\nДля he / she / it добавляем **-s / -es**: she **plays**, he **watches**.',
    },
    takeaways: {
      uk: '- he / she / it + **-s**.\n- Запитання з do / does: **Does** she like music?',
      ru: '- he / she / it + **-s**.\n- Вопрос с do / does: **Does** she like music?',
    },
  },
  {
    match: /present continuous/i,
    title: 'Present Continuous',
    grammar: {
      uk: 'Дія зараз: **am / is / are + дієслово-ing**. I **am reading** now. They **are playing**.',
      ru: 'Действие сейчас: **am / is / are + глагол-ing**. I **am reading** now. They **are playing**.',
    },
    takeaways: {
      uk: '- Слова-підказки: now, at the moment, look!',
      ru: '- Слова-подсказки: now, at the moment, look!',
    },
  },
  {
    match: /going to|\bwill\b.*\bgoing to\b/i,
    title: 'going to and will',
    grammar: {
      uk: '**going to** — план, який уже є: I’m **going to** visit my grandma.\n**will** — рішення зараз або обіцянка: I **will** help you!',
      ru: '**going to** — план, который уже есть: I’m **going to** visit my grandma.\n**will** — решение сейчас или обещание: I **will** help you!',
    },
    takeaways: {
      uk: '- am / is / are + going to + дієслово.',
      ru: '- am / is / are + going to + глагол.',
    },
  },
  {
    match: /comparative|порівнян|сравнени|ступен/i,
    title: 'Comparatives',
    grammar: {
      uk: 'Короткі прикметники + **-er**: fast → **faster**. Довгі — **more**: more interesting. Порівнюємо з **than**.\nВинятки: good → **better**, bad → **worse**.',
      ru: 'Короткие прилагательные + **-er**: fast → **faster**. Длинные — **more**: more interesting. Сравниваем с **than**.\nИсключения: good → **better**, bad → **worse**.',
    },
    takeaways: {
      uk: '- -er + than: taller **than** me.',
      ru: '- -er + than: taller **than** me.',
    },
  },
];

const MISTAKES: { match: RegExp; text: Record<Native, string> }[] = [
  {
    match: /трет(ью|ю) форм|3rd form|third form|past participle/i,
    text: {
      uk: 'Після have / has потрібна 3-тя форма: ~~I have saw~~ → I have **seen**, ~~I have went~~ → I have **gone / been**.',
      ru: 'После have / has нужна 3-я форма: ~~I have saw~~ → I have **seen**, ~~I have went~~ → I have **gone / been**.',
    },
  },
  {
    match: /-s\b|he \/ she|третье лицо|третя особа|окончани/i,
    text: {
      uk: 'Не забувай **-s** з he / she / it: ~~she play~~ → she **plays**.',
      ru: 'Не забывай **-s** с he / she / it: ~~she play~~ → she **plays**.',
    },
  },
  {
    match: /since.*for|for.*since/i,
    text: {
      uk: '~~for 2020~~ → **since** 2020; ~~since two years~~ → **for** two years.',
      ru: '~~for 2020~~ → **since** 2020; ~~since two years~~ → **for** two years.',
    },
  },
  {
    match: /артикл|article/i,
    text: {
      uk: 'Пам’ятай про артиклі: ~~I have dog~~ → I have **a** dog.',
      ru: 'Помни об артиклях: ~~I have dog~~ → I have **a** dog.',
    },
  },
];

const HEADINGS: [RegExp, Section][] = [
  [/^(title|тема|назва|название|topic)$/i, 'title'],
  [/^(summary|опис|описание|резюме|about)$/i, 'summary'],
  [/^(takeaways|key points|висновки|выводы|головне|главное)$/i, 'takeaways'],
  [/^(grammar|граматика|грамматика)$/i, 'grammar'],
  [/^(words|vocabulary|new words|слова|лексика|нові слова|новые слова)$/i, 'words'],
  [/^(mistakes|errors|помилки|ошибки)$/i, 'mistakes'],
  [/^(homework|hw|дз|д\/з|домашнє завдання|домашнее задание|домашка)$/i, 'homework'],
];

type Section = 'title' | 'summary' | 'takeaways' | 'grammar' | 'words' | 'mistakes' | 'homework';

const WORDS_CUE = /(new words|words|vocabulary|нові слова|новые слова|слова|лексика)(?![a-zа-яіїєґ])\s*[:\-—]?\s*/i;
const HOMEWORK_CUE = /(на домашку|на дз|домашнє завдання|домашнее задание|домашка|homework|for homework)\s*[:\-—]?\s*/i;
const MISTAKE_CUE = /(забува|забыва|плута|путает|помил|ошиб|mistake|forgets|confuses)/i;
const LATIN_PHRASE = /^[a-z][a-z' -]*[a-z]$/i;

function splitWords(text: string): string[] {
  return text
    .split(/[,;\n]|\s+і\s+|\s+и\s+|\s+and\s+/)
    .map((w) => w.replace(/^[\s\-–•*]+|[\s.!?)]+$/g, '').replace(/^\(/, ''))
    .map((w) => w.split(/\s+[-—–:]\s+/)[0]!.trim())
    .filter((w) => LATIN_PHRASE.test(w) && w.length <= 40);
}

function sentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function capitalize(s: string): string {
  return s ? s[0]!.toUpperCase() + s.slice(1) : s;
}

/** Explicit "word - translation" pairs win over the dictionary. */
function pairFrom(line: string): { en: string; translation: string } | null {
  const m = /^[\s\-–•*]*([a-z][a-z' -]*[a-z])\s+[-—–:=]\s+(.+)$/i.exec(line);
  if (!m || !/[Ѐ-ӿ]/.test(m[2]!)) return null;
  return { en: m[1]!.trim(), translation: m[2]!.trim().replace(/[.;]$/, '') };
}

export interface GenerateInput {
  notes: string;
  native: Native;
  date: string;
}

export function generateLesson({ notes, native, date }: GenerateInput): Content {
  const buckets: Record<Section, string[]> = { title: [], summary: [], takeaways: [], grammar: [], words: [], mistakes: [], homework: [] };
  const free: string[] = [];
  let current: Section | null = null;

  for (const raw of notes.split('\n')) {
    const line = raw.trim();
    if (!line) {
      current = null;
      continue;
    }
    const head = /^([^:]{2,30}):\s*(.*)$/.exec(line);
    const section = head ? HEADINGS.find(([re]) => re.test(head[1]!.trim()))?.[1] : undefined;
    if (head && section) {
      current = section;
      if (head[2]) buckets[section].push(head[2]);
      continue;
    }
    if (current) buckets[current].push(line);
    else free.push(line);
  }

  // Free text: pick out words, homework and mistakes sentence by sentence.
  const summaryFree: string[] = [];
  for (const s of sentences(free.join('\n'))) {
    const pair = pairFrom(s);
    if (pair) {
      buckets.words.push(`${pair.en} - ${pair.translation}`);
      continue;
    }
    const hw = HOMEWORK_CUE.exec(s);
    if (hw) {
      buckets.homework.push(s.slice(hw.index + hw[0].length));
      continue;
    }
    const w = WORDS_CUE.exec(s);
    if (w && splitWords(s.slice(w.index + w[0].length)).length) {
      buckets.words.push(s.slice(w.index + w[0].length));
      continue;
    }
    if (/->|→/.test(s)) {
      buckets.mistakes.push(s);
      continue;
    }
    if (MISTAKE_CUE.test(s)) {
      buckets.mistakes.push(s);
      continue;
    }
    summaryFree.push(s);
  }

  const all = notes;
  const topics = GRAMMAR.filter((g) => g.match.test(all));

  // Words.
  const seen = new Set<string>();
  const terms: Term[] = [];
  const topicName = topics[0]?.title;
  for (const line of buckets.words) {
    const pair = pairFrom(line);
    const items = pair ? [pair.en] : splitWords(line);
    for (const en of items) {
      const key = normalize(en);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      const t = lookupTerm(en, native, topicName);
      if (pair) t.translation = pair.translation;
      terms.push(t);
    }
  }

  // Blocks: only what the notes support.
  const blocks: Block[] = [];
  const studied = topics.length ? `${native === 'uk' ? 'Сьогодні ми вивчали' : 'Сегодня мы изучали'}: ${topics.map((t) => t.title).join(', ')}.` : '';
  const newWords = terms.length ? ` ${native === 'uk' ? 'Нові слова' : 'Новые слова'}: ${terms.map((t) => t.en).join(', ')}.` : '';
  const summary = buckets.summary.length ? buckets.summary.join(' ') : studied ? studied + newWords : summaryFree.join(' ');
  if (summary.trim()) blocks.push({ kind: 'summary', text: summary.trim() });

  const takeaways = buckets.takeaways.length
    ? buckets.takeaways.map((t) => (t.startsWith('-') ? t : `- ${t}`)).join('\n')
    : topics.map((g) => g.takeaways[native]).join('\n');
  if (takeaways.trim()) blocks.push({ kind: 'takeaways', text: takeaways.trim() });

  const grammar = [...buckets.grammar, ...topics.map((g) => g.grammar[native])].join('\n\n');
  if (grammar.trim()) blocks.push({ kind: 'grammar', text: grammar.trim() });

  const mistakeTexts: string[] = [];
  for (const m of buckets.mistakes) {
    const known = MISTAKES.find((x) => x.match.test(m));
    const text = known ? known.text[native] : m.replace(/->/g, '→');
    if (!mistakeTexts.includes(text)) mistakeTexts.push(text);
  }
  if (mistakeTexts.length) blocks.push({ kind: 'mistakes', text: mistakeTexts.join('\n') });

  // Homework.
  let homework: Task | undefined;
  const hwText = buckets.homework.join(' ').trim().replace(/^[:\-—\s]+/, '');
  if (hwText) {
    const description = capitalize(hwText.replace(/\s+/g, ' '));
    const plain = description.replace(/[.!]$/, '');
    const title = plain.length <= 60 ? plain : `${plain.split(/\s+/).slice(0, 6).join(' ')}…`;
    homework = { title, description, fileIds: [] };
  }

  // Title: explicit, otherwise from the grammar topics, otherwise empty (teacher fills it in).
  const title = buckets.title[0]?.trim() || topics.map((t) => t.title).join(': ') || '';

  return { title, date, blocks, terms, fileIds: [], ...(homework ? { homework } : {}) };
}
