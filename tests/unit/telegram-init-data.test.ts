import { describe, expect, it } from 'vitest';
import { signInitData, verifyInitData } from '@/server/telegram/init-data';
import { inQuietHours, quietHoursEnd, zonedInstant } from '@/domain/time';
import { botLocale, TEXTS } from '@/server/telegram/texts';

const TOKEN = '123456:TEST-token';
const NOW = new Date('2026-12-20T12:00:00Z');
const fields = (over: Record<string, string> = {}) => ({
  auth_date: String(NOW.getTime() / 1000 - 30),
  query_id: 'AAE',
  user: JSON.stringify({ id: 777, first_name: 'Max', language_code: 'uk' }),
  ...over,
});

describe('Telegram initData', () => {
  it('accepts data signed with the bot token', () => {
    const r = verifyInitData(signInitData(fields(), TOKEN), TOKEN, NOW);
    expect(r).toMatchObject({ ok: true, user: { id: 777 } });
  });

  it('rejects a changed field, another bot and a missing hash', () => {
    const raw = signInitData(fields(), TOKEN);
    expect(verifyInitData(raw.replace('777', '778'), TOKEN, NOW)).toEqual({ ok: false, reason: 'INVALID' });
    expect(verifyInitData(raw, '999:other', NOW)).toEqual({ ok: false, reason: 'INVALID' });
    expect(verifyInitData(new URLSearchParams(fields()).toString(), TOKEN, NOW)).toEqual({ ok: false, reason: 'INVALID' });
    expect(verifyInitData('', TOKEN, NOW)).toEqual({ ok: false, reason: 'INVALID' });
  });

  it('rejects a launch older than 5 minutes', () => {
    const old = signInitData(fields({ auth_date: String(NOW.getTime() / 1000 - 301) }), TOKEN);
    expect(verifyInitData(old, TOKEN, NOW)).toEqual({ ok: false, reason: 'EXPIRED' });
  });

  it('rejects data without a user', () => {
    const { user: _user, ...rest } = fields();
    void _user;
    expect(verifyInitData(signInitData(rest, TOKEN), TOKEN, NOW)).toEqual({ ok: false, reason: 'INVALID' });
  });
});

describe('local time for reminders', () => {
  it('converts a Kyiv wall clock to UTC in winter and summer', () => {
    expect(zonedInstant('2026-12-20', '17:00', 'Europe/Kyiv').toISOString()).toBe('2026-12-20T15:00:00.000Z');
    expect(zonedInstant('2026-07-01', '17:00', 'Europe/Kyiv').toISOString()).toBe('2026-07-01T14:00:00.000Z');
    expect(zonedInstant('2026-03-29', '17:00', 'Europe/Kyiv').toISOString()).toBe('2026-03-29T14:00:00.000Z');
  });

  it('knows quiet hours across midnight and when they end', () => {
    expect(inQuietHours('22:30', '21:00', '08:00')).toBe(true);
    expect(inQuietHours('07:59', '21:00', '08:00')).toBe(true);
    expect(inQuietHours('08:00', '21:00', '08:00')).toBe(false);
    expect(inQuietHours('12:00', '12:00', '12:00')).toBe(false);
    // 23:00 in Kyiv (UTC+2) → quiet until 08:00 next day.
    expect(quietHoursEnd(new Date('2026-12-20T21:00:00Z'), 'Europe/Kyiv', '21:00', '08:00').toISOString()).toBe('2026-12-21T06:00:00.000Z');
    // 06:00 in Kyiv → quiet until 08:00 the same day.
    expect(quietHoursEnd(new Date('2026-12-20T04:00:00Z'), 'Europe/Kyiv', '21:00', '08:00').toISOString()).toBe('2026-12-20T06:00:00.000Z');
    const day = new Date('2026-12-20T10:00:00Z');
    expect(quietHoursEnd(day, 'Europe/Kyiv', '21:00', '08:00')).toBe(day);
  });
});

describe('bot texts', () => {
  it('maps Telegram languages and has the same keys in every language', () => {
    expect(botLocale('uk')).toBe('uk');
    expect(botLocale('ru-RU')).toBe('ru');
    expect(botLocale('de')).toBe('en');
    expect(botLocale(undefined)).toBe('en');
    const keys = Object.keys(TEXTS.ru).sort();
    expect(Object.keys(TEXTS.uk).sort()).toEqual(keys);
    expect(Object.keys(TEXTS.en).sort()).toEqual(keys);
    expect(TEXTS.ru.reminder(1)).toContain('1 карточка');
    expect(TEXTS.ru.reminder(3)).toContain('3 карточки');
    expect(TEXTS.ru.reminder(11)).toContain('11 карточек');
  });
});
