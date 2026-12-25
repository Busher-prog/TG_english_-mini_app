import { describe, expect, it } from 'vitest';
import { parsePairs } from '@/lib/pairs';
import { needsCheck, repeatedMistakes } from '@/server/services/cards';

describe('pasting a list of cards', () => {
  it('reads spreadsheet columns, semicolons, dashes and CSV', () => {
    const text = ['look after\tдоглядати за\textra', 'achieve; досягати', 'improve - покращувати', 'feed — годувати', '"set off","вирушати, рушати"', 'walk,вигулювати', '', 'lonely word', 'x - '].join('\n');
    expect(parsePairs(text)).toEqual([
      { en: 'look after', translation: 'доглядати за' },
      { en: 'achieve', translation: 'досягати' },
      { en: 'improve', translation: 'покращувати' },
      { en: 'feed', translation: 'годувати' },
      { en: 'set off', translation: 'вирушати, рушати' },
      { en: 'walk', translation: 'вигулювати' },
    ]);
  });

  it('keeps hyphenated words whole', () => {
    expect(parsePairs('well-known - відомий')).toEqual([{ en: 'well-known', translation: 'відомий' }]);
  });
});

describe('teacher lists', () => {
  it('repeated test mistakes: two wrong among the last five tests', () => {
    expect(repeatedMistakes([false])).toBe(false);
    expect(repeatedMistakes([false, true, false])).toBe(true);
    expect(repeatedMistakes([false, false, true, true, true, true, true])).toBe(false);
  });

  it('check in class: rated Good/Easy, then the latest test is wrong', () => {
    const a = (rating: 'again' | 'hard' | 'good' | 'easy' | null, correct: boolean | null) => ({ rating, correct });
    expect(needsCheck([a('good', null), a(null, false)])).toBe(true);
    expect(needsCheck([a('hard', null), a(null, false)])).toBe(false);
    expect(needsCheck([a('easy', null), a(null, false), a(null, true)])).toBe(false);
    expect(needsCheck([a(null, false), a('good', null)])).toBe(false);
    expect(needsCheck([a('good', null)])).toBe(false);
  });
});
