/**
 * Minimal Telegram Bot API client. Everything the server sends to Telegram goes through a Bot, so
 * tests replace it with a recording fake and no real request leaves the machine.
 */
export interface Bot {
  call<T = unknown>(method: string, params: Record<string, unknown>): Promise<T>;
}

export class TelegramError extends Error {
  constructor(
    readonly status: number,
    readonly description: string,
    readonly retryAfter?: number,
  ) {
    super(`Telegram ${status}: ${description}`);
  }
  /** The user blocked the bot or the chat is gone: retrying will not help. */
  get permanent(): boolean {
    return this.status === 403 || (this.status === 400 && /chat not found|user is deactivated/i.test(this.description));
  }
}

export function botToken(): string {
  return process.env.TELEGRAM_BOT_TOKEN ?? '';
}

export function botUsername(): string {
  return (process.env.BOT_USERNAME || process.env.NEXT_PUBLIC_BOT_USERNAME || '').replace(/^@/, '');
}

export function createBot(token: string, fetchImpl: typeof fetch = fetch): Bot {
  return {
    async call<T>(method: string, params: Record<string, unknown>): Promise<T> {
      const res = await fetchImpl(`https://api.telegram.org/bot${token}/${method}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params),
        signal: AbortSignal.timeout(10_000),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; result?: T; description?: string; parameters?: { retry_after?: number } };
      if (!res.ok || !data.ok) throw new TelegramError(res.status, data.description ?? res.statusText, data.parameters?.retry_after);
      return data.result as T;
    },
  };
}

let override: Bot | null = null;

/** Tests and the local e2e server install a fake here. */
export function setBotForTests(bot: Bot | null): void {
  override = bot;
}

/**
 * Local e2e runs: LUMI_FAKE_TELEGRAM_LOG=<file> records every call as a JSON line instead of
 * contacting Telegram. Ignored on Vercel.
 */
function fileBot(path: string): Bot {
  return {
    async call<T>(method: string, params: Record<string, unknown>): Promise<T> {
      const { appendFileSync } = await import('node:fs');
      appendFileSync(path, JSON.stringify({ method, params }) + '\n');
      if (method === 'getWebhookInfo') return { url: '', pending_update_count: 0 } as T;
      return true as T;
    },
  };
}

export function getBot(): Bot | null {
  if (override) return override;
  const log = process.env.LUMI_FAKE_TELEGRAM_LOG;
  if (log && process.env.VERCEL !== '1') return fileBot(log);
  const token = botToken();
  return token ? createBot(token) : null;
}
