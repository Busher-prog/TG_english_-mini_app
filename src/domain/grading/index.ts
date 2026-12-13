import { normalizeAnswer, translationVariants } from '../normalization';

export interface GradableTerm {
  en: string;
  translation: string;
  accepted?: string[];
}

/** Acceptable answers when the student has to type the English side. */
export function englishAnswers(term: GradableTerm): string[] {
  const base = [term.en, ...(term.accepted ?? [])];
  const withoutTo = base
    .filter((v) => /^to\s+/i.test(v.trim()))
    .map((v) => v.trim().replace(/^to\s+/i, ''));
  return unique([...base, ...withoutTo]);
}

/** Acceptable answers when the student has to type the translation. */
export function nativeAnswers(term: GradableTerm): string[] {
  return unique([term.translation, ...translationVariants(term.translation)]);
}

/** Case, extra spaces and surrounding punctuation are ignored. */
export function checkWriting(input: string, accepted: readonly string[]): boolean {
  const given = normalizeAnswer(input);
  if (!given) return false;
  return accepted.some((a) => normalizeAnswer(a) === given);
}

function unique(values: string[]): string[] {
  return [...new Set(values.map((v) => v.trim()).filter(Boolean))];
}
