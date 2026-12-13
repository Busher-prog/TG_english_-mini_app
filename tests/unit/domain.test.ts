import { describe, expect, it } from 'vitest';
import { isDifficult, schedule, statusOf } from '@/domain/srs';
import { checkWriting, englishAnswers, nativeAnswers } from '@/domain/grading';
import { normalize } from '@/domain/normalization';
import { bestStreak, currentStreak, qualifies } from '@/domain/streak';
import { addDays, localDate } from '@/domain/time';

const now = new Date('2026-12-13T12:00:00Z');
const MIN = 60_000;
const DAY = 86_400_000;

describe('srs.schedule', () => {
  it('good on a new word → stage 1 in 10 minutes', () => {
    const r = schedule(0, 'good', now);
    expect(r.stage).toBe(1);
    expect(r.dueAt.getTime() - now.getTime()).toBe(10 * MIN);
  });

  it('hard on stage 0 → stage 1 in 10 minutes', () => {
    const r = schedule(0, 'hard', now);
    expect(r.stage).toBe(1);
    expect(r.dueAt.getTime() - now.getTime()).toBe(10 * MIN);
  });

  it('hard keeps the stage and halves the interval', () => {
    const r = schedule(4, 'hard', now);
    expect(r.stage).toBe(4);
    expect(r.dueAt.getTime() - now.getTime()).toBe(3.5 * DAY);
  });

  it('again resets to stage 1', () => {
    expect(schedule(7, 'again', now).stage).toBe(1);
  });

  it('easy jumps two stages and is capped at 8', () => {
    expect(schedule(2, 'easy', now).stage).toBe(4);
    expect(schedule(7, 'easy', now).stage).toBe(8);
    expect(schedule(8, 'good', now).dueAt.getTime() - now.getTime()).toBe(90 * DAY);
  });

  it('uses the interval table', () => {
    const expected = [10 * MIN, DAY, 3 * DAY, 7 * DAY, 14 * DAY, 30 * DAY, 60 * DAY, 90 * DAY];
    for (let stage = 0; stage < 8; stage++) {
      expect(schedule(stage, 'good', now).dueAt.getTime() - now.getTime()).toBe(expected[stage]);
    }
  });

  it('status and difficulty', () => {
    expect(statusOf(0)).toBe('new');
    expect(statusOf(1)).toBe('learning');
    expect(statusOf(5)).toBe('learning');
    expect(statusOf(6)).toBe('learned');
    expect(isDifficult(['again', 'good', 'again', 'hard', 'again'])).toBe(true);
    expect(isDifficult(['again', 'again', 'again', 'good', 'good', 'good', 'good', 'good'])).toBe(false);
  });
});

describe('grading', () => {
  it('ignores case, spaces and punctuation', () => {
    expect(checkWriting('  Look   FORWARD to! ', ['look forward to'])).toBe(true);
    expect(checkWriting('', ['a'])).toBe(false);
  });

  it('accepts alternatives and translation variants', () => {
    expect(checkWriting('baggage', englishAnswers({ en: 'luggage', translation: 'багаж', accepted: ['baggage'] }))).toBe(true);
    expect(checkWriting('кип’ятити', nativeAnswers({ en: 'boil', translation: 'варити, кип’ятити' }))).toBe(true);
    expect(checkWriting('achieve', englishAnswers({ en: 'to achieve', translation: 'досягати' }))).toBe(true);
  });

  it('normalizes with NFKC', () => {
    expect(normalize('ＡＢＣ  def ')).toBe('abc def');
  });
});

describe('streak', () => {
  it('qualification rules', () => {
    expect(qualifies({ dailyFinished: true, cardAnswers: 0, submitted: false })).toBe(true);
    expect(qualifies({ dailyFinished: false, cardAnswers: 10, submitted: false })).toBe(true);
    expect(qualifies({ dailyFinished: false, cardAnswers: 9, submitted: false })).toBe(false);
    expect(qualifies({ dailyFinished: false, cardAnswers: 0, submitted: true })).toBe(true);
  });

  it('may end yesterday until today ends', () => {
    const days = new Set(['2026-12-10', '2026-12-11', '2026-12-12']);
    expect(currentStreak(days, '2026-12-13')).toBe(3);
    expect(currentStreak(new Set([...days, '2026-12-13']), '2026-12-13')).toBe(4);
    expect(currentStreak(days, '2026-12-14')).toBe(0);
    expect(bestStreak(new Set(['2026-01-01', '2026-01-02', '2026-01-05']))).toBe(2);
  });

  it('local date at the Europe/Kyiv day boundary', () => {
    // 21:59 UTC on Dec 12 is 23:59 in Kyiv (UTC+2), 22:00 UTC is already Dec 13.
    expect(localDate(new Date('2026-12-12T21:59:00Z'), 'Europe/Kyiv')).toBe('2026-12-12');
    expect(localDate(new Date('2026-12-12T22:00:00Z'), 'Europe/Kyiv')).toBe('2026-12-13');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });
});
