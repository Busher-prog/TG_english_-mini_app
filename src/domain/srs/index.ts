/**
 * Spaced repetition (docs/SPEC.md §7.3, docs/TECH_SPEC.md «Практика»).
 * Pure functions: the current time is always passed in explicitly.
 */

export type Rating = 'again' | 'hard' | 'good' | 'easy';
export type WordStatus = 'new' | 'learning' | 'learned';

export const MAX_STAGE = 8;

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** Interval after reaching a stage. Index = stage. Stage 0 means "new, never scheduled". */
export const STAGE_INTERVALS_MS: readonly number[] = [
  0,
  10 * MINUTE,
  1 * DAY,
  3 * DAY,
  7 * DAY,
  14 * DAY,
  30 * DAY,
  60 * DAY,
  90 * DAY,
];

export interface Scheduled {
  stage: number;
  dueAt: Date;
}

function clampStage(stage: number): number {
  return Math.max(0, Math.min(MAX_STAGE, Math.trunc(stage)));
}

export function intervalFor(stage: number): number {
  return STAGE_INTERVALS_MS[clampStage(stage)] ?? 0;
}

/**
 * - again → stage 1 (10 min)
 * - hard  → same stage, half the interval; on stage 0 → stage 1 in 10 min
 * - good  → +1 stage
 * - easy  → +2 stages
 * Max stage is 8.
 */
export function schedule(stage: number, rating: Rating, now: Date): Scheduled {
  const current = clampStage(stage);
  let next: number;
  let interval: number;
  switch (rating) {
    case 'again':
      next = 1;
      interval = intervalFor(1);
      break;
    case 'hard':
      if (current === 0) {
        next = 1;
        interval = intervalFor(1);
      } else {
        next = current;
        interval = intervalFor(current) / 2;
      }
      break;
    case 'good':
      next = clampStage(current + 1);
      interval = intervalFor(next);
      break;
    case 'easy':
      next = clampStage(current + 2);
      interval = intervalFor(next);
      break;
  }
  return { stage: next, dueAt: new Date(now.getTime() + interval) };
}

export function statusOf(stage: number): WordStatus {
  if (stage <= 0) return 'new';
  if (stage >= 6) return 'learned';
  return 'learning';
}

/** Difficult: at least three `again` among the last five card ratings (oldest → newest). */
export function isDifficult(ratings: readonly Rating[]): boolean {
  return ratings.slice(-5).filter((r) => r === 'again').length >= 3;
}

/** A remembered card: good or easy. */
export function isRemembered(rating: Rating): boolean {
  return rating === 'good' || rating === 'easy';
}

/** Again re-queue delay inside a session. */
export const REQUEUE_DELAY_MS = 10 * MINUTE;
