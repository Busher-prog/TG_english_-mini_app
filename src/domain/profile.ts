import { ApiError, newId } from '@/client/errors';
import type { Profile, Settings } from '@/client/types';
import { isBirthDate } from './recipients';

export const LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'] as const;

export const DEFAULT_SETTINGS: Settings = {
  reminder: true,
  localTime: '17:00',
  quietStart: '21:00',
  quietEnd: '08:00',
  ui: 'en',
  theme: 'auto',
  autoplay: false,
  hideExample: false,
};

export function defaultSettingsFor(profile: Profile): Settings {
  return { ...DEFAULT_SETTINGS, ui: profile.ui };
}

function invalid(message: string): ApiError {
  return new ApiError(422, { code: 'VALIDATION', message, requestId: newId() });
}

export function isTimeZone(tz: unknown): tz is string {
  if (typeof tz !== 'string' || !tz) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** Validates and normalizes a teacher-entered profile. Shared by the demo and the real server. */
export function checkProfile(p: Profile | undefined): Profile {
  if (!p || typeof p !== 'object') throw new ApiError(400, { code: 'BAD_JSON', message: 'Body is required', requestId: newId() });
  const firstName = typeof p.firstName === 'string' ? p.firstName.trim() : '';
  const lastName = typeof p.lastName === 'string' ? p.lastName.trim() : '';
  if (!firstName || firstName.length > 60 || lastName.length > 60) throw invalid('First name is required (up to 60 characters)');
  if (p.age !== undefined && (!Number.isInteger(p.age) || p.age < 4 || p.age > 99)) throw invalid('Age must be 4–99');
  const birthDate = p.birthDate === '' ? undefined : p.birthDate;
  if (birthDate !== undefined && !isBirthDate(birthDate, new Date().toISOString().slice(0, 10))) throw invalid('Birth date must be a real date, 3–100 years ago');
  if (!LEVELS.includes(p.level)) throw invalid('Unknown level');
  if (!['uk', 'ru'].includes(p.native) || !['uk', 'ru', 'en'].includes(p.ui)) throw invalid('Unknown language');
  if (!isTimeZone(p.timezone)) throw invalid('Unknown time zone');
  if (!Number.isInteger(p.dailyLimit) || p.dailyLimit < 1 || p.dailyLimit > 100) throw invalid('Daily limit must be 1–100');
  if (typeof p.active !== 'boolean') throw invalid('active must be boolean');
  return {
    firstName,
    ...(lastName ? { lastName } : {}),
    ...(p.age !== undefined ? { age: p.age } : {}),
    ...(birthDate !== undefined ? { birthDate } : {}),
    level: p.level,
    native: p.native,
    ui: p.ui,
    timezone: p.timezone,
    dailyLimit: p.dailyLimit,
    active: p.active,
  };
}

/** Group input shared by the demo and the real server. Ownership of studentIds is checked by the caller. */
export function checkGroupInput(body: { name?: unknown; studentIds?: unknown } | undefined, max = 80): { name: string; studentIds: string[] } {
  const name = typeof body?.name === 'string' ? body.name.trim().replace(/\s+/g, ' ') : '';
  if (!name || name.length > max) throw invalid(`Group name is required (up to ${max} characters)`);
  if (!Array.isArray(body?.studentIds) || body.studentIds.some((x) => typeof x !== 'string')) throw invalid('studentIds must be an array of ids');
  return { name, studentIds: [...new Set(body.studentIds as string[])] };
}
