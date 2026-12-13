import { addDays, localDate } from '@/domain/time';
import type { MessageKey } from './i18n';

type T = (key: MessageKey, vars?: Record<string, string | number>) => string;

/** "12 December 2026" for a YYYY-MM-DD date. */
export function formatDate(date: string, dateLocale: string, opts: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'long', year: 'numeric' }): string {
  return new Intl.DateTimeFormat(dateLocale, { ...opts, timeZone: 'UTC' }).format(new Date(`${date}T12:00:00Z`));
}

/** Calendar date of an instant (e.g. a deadline) in the student's time zone. */
export function formatInstantDate(iso: string, dateLocale: string, timeZone: string, opts?: Intl.DateTimeFormatOptions): string {
  return formatDate(localDate(new Date(iso), timeZone), dateLocale, opts);
}

/** Today / Tomorrow / Yesterday / "15 Dec" for an instant, in the student's time zone. */
export function formatDay(iso: string, t: T, dateLocale: string, timeZone: string, now = new Date()): string {
  const day = localDate(new Date(iso), timeZone);
  const today = localDate(now, timeZone);
  if (day === today) return t('common.today');
  if (day === addDays(today, 1)) return t('common.tomorrow');
  if (day === addDays(today, -1)) return t('common.yesterday');
  return formatDate(day, dateLocale, { day: 'numeric', month: 'short' });
}

export function formatDateTime(iso: string, dateLocale: string, timeZone: string): string {
  return new Intl.DateTimeFormat(dateLocale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone }).format(new Date(iso));
}

/** "in 3 days" / "in 4 h" / "2 days ago". */
export function relative(iso: string, t: T, now = new Date()): string {
  const diff = Date.parse(iso) - now.getTime();
  const abs = Math.abs(diff);
  const min = Math.round(abs / 60_000);
  const h = Math.round(abs / 3_600_000);
  const d = Math.round(abs / 86_400_000);
  if (diff >= 0) {
    if (min < 60) return t('time.inMinutes', { n: Math.max(1, min) });
    if (h < 24) return t('time.inHours', { n: h });
    return t('time.inDays', { n: d });
  }
  if (min < 1) return t('time.justNow');
  if (min < 60) return t('time.minutesAgo', { n: min });
  if (h < 24) return t('time.hoursAgo', { n: h });
  return t('time.daysAgo', { n: d });
}

export function minutesSeconds(total: number): { m: number; s: number } {
  return { m: Math.floor(total / 60), s: total % 60 };
}
