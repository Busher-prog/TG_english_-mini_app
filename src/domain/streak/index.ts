import { addDays } from '../time';

export interface DayFacts {
  /** Finished a non-empty daily practice that day. */
  dailyFinished: boolean;
  /** Number of card answers that day. */
  cardAnswers: number;
  /** Submitted homework that day. */
  submitted: boolean;
}

export const CARDS_FOR_STREAK = 10;

/** docs/SPEC.md §11.3: a day counts for the streak. */
export function qualifies(facts: DayFacts): boolean {
  return facts.dailyFinished || facts.cardAnswers >= CARDS_FOR_STREAK || facts.submitted;
}

/**
 * Current streak by local dates. Until the end of today the streak may end yesterday.
 * `qualified` holds local dates (YYYY-MM-DD) that qualify.
 */
export function currentStreak(qualified: ReadonlySet<string>, today: string): number {
  let day = qualified.has(today) ? today : addDays(today, -1);
  let count = 0;
  while (qualified.has(day)) {
    count += 1;
    day = addDays(day, -1);
  }
  return count;
}

export function bestStreak(qualified: ReadonlySet<string>): number {
  const days = [...qualified].sort();
  let best = 0;
  let run = 0;
  let prev: string | null = null;
  for (const day of days) {
    run = prev !== null && addDays(prev, 1) === day ? run + 1 : 1;
    best = Math.max(best, run);
    prev = day;
  }
  return best;
}
