import { normalize } from '@/domain/normalization';

/**
 * «AI-урок» (business model §7): one request turns a transcript into a summary for the teacher,
 * lesson sections for the student and up to N cards. The provider must answer in PACK_SCHEMA; the
 * server checks the answer with readPack before anything is stored, whatever the provider claims.
 */

export const SECTION_KINDS = ['summary', 'takeaways', 'grammar', 'mistakes'] as const;
export type SectionKind = (typeof SECTION_KINDS)[number];

export interface AiCard {
  en: string;
  translation: string;
  /** Meaning in this lesson, in the student's language. */
  sense?: string;
  pos?: string;
  example?: { en: string; translation: string };
  /** A short piece of the transcript (or its time mark) the card comes from. */
  quote?: string;
  reason?: string;
  /** new: not in the student's words; exists: already there; check: the teacher should look first. */
  status: 'new' | 'exists' | 'check';
  /** Practised before, not new material in this lesson. */
  review: boolean;
  /** The example was written by the AI, not said in the lesson. */
  authored: boolean;
}

export interface LessonPack {
  /** For the teacher only: what happened in the lesson. */
  teacherSummary: string;
  /** Sections for the student, in the student's interface language. Empty ones are left out. */
  sections: { kind: SectionKind; text: string }[];
  /** A suggestion: never assigned by itself. */
  homework: string;
  cards: AiCard[];
}

const str = { type: 'string' } as const;
/** JSON schema for structured output (strict: every property required, nothing extra). */
export const PACK_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['teacherSummary', 'summary', 'takeaways', 'grammar', 'mistakes', 'homework', 'cards'],
  properties: {
    teacherSummary: str,
    summary: str,
    takeaways: str,
    grammar: str,
    mistakes: str,
    homework: str,
    cards: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['en', 'translation', 'sense', 'pos', 'example', 'exampleTranslation', 'quote', 'reason', 'review', 'authored', 'unclear'],
        properties: {
          en: str,
          translation: str,
          sense: str,
          pos: str,
          example: str,
          exampleTranslation: str,
          quote: str,
          reason: str,
          review: { type: 'boolean' },
          authored: { type: 'boolean' },
          unclear: { type: 'boolean' },
        },
      },
    },
  },
} as const;

export class PackError extends Error {}

const LIMITS = { section: 3000, teacherSummary: 3000, homework: 1500, field: 120, long: 300 };

function text(v: unknown, max: number): string {
  if (typeof v !== 'string') throw new PackError('a text field is not a string');
  return v.trim().slice(0, max);
}

/** Lower case, letters and digits only: «Look after!» and "look  after" are the same. */
const loose = (s: string) => normalize(s).replace(/[^\p{L}\p{N}' ]+/gu, ' ').replace(/\s+/g, ' ').trim();

/**
 * Checks and cleans the provider's answer. Throws PackError for a wrong shape. Cards: empty ones are
 * dropped, duplicates merged, at most maxCards kept. A card already among the student's words is
 * «exists»; one marked unclear, or whose quote is not in the transcript, is «check».
 */
export function readPack(raw: unknown, ctx: { transcript: string; known: Iterable<string>; maxCards: number }): LessonPack {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new PackError('the answer is not an object');
  const r = raw as Record<string, unknown>;
  const sections = SECTION_KINDS.map((kind) => ({ kind, text: text(r[kind], LIMITS.section) })).filter((x) => x.text);
  if (!Array.isArray(r.cards)) throw new PackError('cards is not a list');
  const known = new Set([...ctx.known].map(normalize));
  const source = loose(ctx.transcript);
  const seen = new Set<string>();
  const cards: AiCard[] = [];
  for (const c of r.cards as unknown[]) {
    if (cards.length >= ctx.maxCards) break;
    if (!c || typeof c !== 'object') throw new PackError('a card is not an object');
    const x = c as Record<string, unknown>;
    const en = text(x.en, LIMITS.field);
    const translation = text(x.translation, LIMITS.field);
    if (!en || !translation) continue;
    const key = normalize(en);
    if (seen.has(key)) continue;
    seen.add(key);
    const quote = text(x.quote, LIMITS.long);
    const example = text(x.example, LIMITS.long);
    const exampleTranslation = text(x.exampleTranslation, LIMITS.long);
    const sense = text(x.sense, LIMITS.field);
    const pos = text(x.pos, 40);
    const reason = text(x.reason, LIMITS.long);
    const quoted = quote !== '' && (source.includes(loose(quote.replace(/^\[\d+:\d{2}\]\s*/, ''))) || /^\[?\d+:\d{2}\]?$/.test(quote));
    cards.push({
      en,
      translation,
      ...(sense ? { sense } : {}),
      ...(pos ? { pos } : {}),
      ...(example ? { example: { en: example, translation: exampleTranslation } } : {}),
      ...(quote ? { quote } : {}),
      ...(reason ? { reason } : {}),
      status: known.has(key) ? 'exists' : x.unclear === true || !quoted ? 'check' : 'new',
      review: x.review === true,
      authored: x.authored === true,
    });
  }
  return { teacherSummary: text(r.teacherSummary, LIMITS.teacherSummary), sections, homework: text(r.homework, LIMITS.homework), cards };
}
