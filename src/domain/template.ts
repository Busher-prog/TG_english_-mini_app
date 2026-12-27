/**
 * Message templates (Lumy redesign §7). Variables are written {{name}} like the payment reminder
 * texts. A message never leaves with a marker that has no value.
 */
export type TemplateKind = 'general' | 'payment';

/** The service's real variables per kind. Payment ones are filled from the payer's open charges. */
export const VARIABLES: Record<TemplateKind, readonly string[]> = {
  general: ['name', 'teacher', 'nextLesson', 'lessonLink'],
  payment: ['name', 'balance', 'currency', 'dueDate', 'period'],
};

const MARKER = /\{\{\s*([a-zA-Z]+)\s*\}\}/g;

export function markers(text: string): string[] {
  return [...new Set([...text.matchAll(MARKER)].map((m) => m[1]!))];
}

/** Variables the kind does not know: such a text is refused. */
export function unknownMarkers(text: string, kind: TemplateKind): string[] {
  return markers(text).filter((m) => !VARIABLES[kind].includes(m));
}

/** Fills the markers; a marker without a value makes the whole text unsendable (null). */
export function render(text: string, values: Record<string, string | undefined>): string | null {
  let missing = false;
  const out = text.replace(MARKER, (_, k: string) => {
    const v = values[k];
    if (v === undefined || v === '') missing = true;
    return v ?? '';
  });
  return missing ? null : out;
}
