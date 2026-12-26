/** Who receives what (Lumy redesign §6): age on the day of sending decides reports and money messages. */
export const ADULT_AGE = 18;

/** Full years on a local date (YYYY-MM-DD). Born on 29 February: the birthday is 1 March in other years. */
export function ageOn(birthDate: string, day: string): number {
  const [by, bm, bd] = birthDate.split('-').map(Number) as [number, number, number];
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  let age = y - by;
  if (m < bm || (m === bm && d < bd)) age--;
  return age;
}

/** A birth date as the cabinet sends it: a real day, not in the future, 3–100 years ago. */
export function isBirthDate(v: unknown, today: string): v is string {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v) return false;
  if (v > today) return false;
  const age = ageOn(v, today);
  return age >= 3 && age <= 100;
}

/** null: unknown birth date. */
export function isAdult(birthDate: string | undefined | null, day: string): boolean | null {
  return birthDate ? ageOn(birthDate, day) >= ADULT_AGE : null;
}
