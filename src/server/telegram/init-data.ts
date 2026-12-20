import { createHmac, timingSafeEqual } from 'node:crypto';

export interface TelegramUser {
  id: number;
  first_name?: string;
  language_code?: string;
}

export type InitDataResult = { ok: true; user: TelegramUser; authDate: Date } | { ok: false; reason: 'INVALID' | 'EXPIRED' };

/** TECH_SPEC: auth_date must be within 5 minutes; a later launch asks for a fresh start of the Mini App. */
export const INIT_DATA_MAX_AGE_MS = 5 * 60_000;

/**
 * Checks Telegram Mini App initData as documented by Telegram ("Validating data received via the
 * Mini App"): secret = HMAC_SHA256("WebAppData", bot token), hash = HMAC_SHA256(secret, data-check-string),
 * where the data-check-string is every field except `hash`, sorted by key, as `key=value` joined by \n.
 */
export function verifyInitData(raw: string, botToken: string, now: Date, maxAgeMs = INIT_DATA_MAX_AGE_MS): InitDataResult {
  if (!raw || !botToken || raw.length > 4096) return { ok: false, reason: 'INVALID' };
  const params = new URLSearchParams(raw);
  const hash = params.get('hash');
  if (!hash || !/^[0-9a-f]{64}$/.test(hash)) return { ok: false, reason: 'INVALID' };
  const pairs: string[] = [];
  for (const [key, value] of params) if (key !== 'hash') pairs.push(`${key}=${value}`);
  pairs.sort();
  const secret = createHmac('sha256', 'WebAppData').update(botToken).digest();
  const expected = createHmac('sha256', secret).update(pairs.join('\n')).digest();
  if (!timingSafeEqual(expected, Buffer.from(hash, 'hex'))) return { ok: false, reason: 'INVALID' };

  const authDate = Number(params.get('auth_date'));
  if (!Number.isInteger(authDate) || authDate <= 0) return { ok: false, reason: 'INVALID' };
  const age = now.getTime() - authDate * 1000;
  // A little tolerance for clocks running ahead; anything older than the window is stale.
  if (age > maxAgeMs || age < -60_000) return { ok: false, reason: 'EXPIRED' };

  let user: TelegramUser;
  try {
    user = JSON.parse(params.get('user') ?? '') as TelegramUser;
  } catch {
    return { ok: false, reason: 'INVALID' };
  }
  if (!user || !Number.isSafeInteger(user.id) || user.id <= 0) return { ok: false, reason: 'INVALID' };
  return { ok: true, user, authDate: new Date(authDate * 1000) };
}

/** Builds signed initData; used by tests and the local e2e run, never by the app itself. */
export function signInitData(fields: Record<string, string>, botToken: string): string {
  const pairs = Object.entries(fields)
    .map(([k, v]) => `${k}=${v}`)
    .sort();
  const secret = createHmac('sha256', 'WebAppData').update(botToken).digest();
  const hash = createHmac('sha256', secret).update(pairs.join('\n')).digest('hex');
  const params = new URLSearchParams(fields);
  params.set('hash', hash);
  return params.toString();
}
