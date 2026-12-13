/** NFKC, lower case, trim and collapse whitespace (docs/TECH_SPEC.md «Отображение моделей»). */
export function normalize(text: string): string {
  return text.normalize('NFKC').toLowerCase().trim().replace(/\s+/g, ' ');
}

/** Normalization for answer comparison: also ignores surrounding punctuation and apostrophe variants. */
export function normalizeAnswer(text: string): string {
  return normalize(text)
    .replace(/[’`ʼ]/g, "'")
    .replace(/^[\s.,!?;:"'«»()-]+|[\s.,!?;:"'«»()-]+$/g, '');
}

/** Splits a translation such as "досягати, досягти" into its acceptable variants. */
export function translationVariants(translation: string): string[] {
  return translation
    .split(/[,;/]/)
    .map((v) => v.trim())
    .filter(Boolean);
}
