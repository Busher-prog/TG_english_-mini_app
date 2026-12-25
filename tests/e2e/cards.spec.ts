import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { signInitData } from '../../src/server/telegram/init-data';
import { middayZone } from './daytime';

/**
 * Stage T3 end to end on a real PostgreSQL: «назначил → ответил → увидел». The teacher builds a set
 * from a pasted list, sends it to a connected student, the student practises it in the Mini App,
 * and the teacher sees the ratings, the set progress and the answer history. Needs the same server
 * environment as bot.spec.ts.
 */
const SECRET = process.env.LUMI_TEST_AUTH_SECRET;
const TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const HOOK_SECRET = process.env.TELEGRAM_WEBHOOK_SECRET;
const LOG = process.env.LUMI_FAKE_TELEGRAM_LOG;
test.skip(!SECRET || !process.env.DATABASE_URL || !TOKEN || !HOOK_SECRET || !LOG, 'Cards e2e needs the T2 server environment');
test.use({ viewport: { width: 1280, height: 900 }, isMobile: false, hasTouch: false });

let updateId = Date.now() + 5_000_000;

async function webhook(request: APIRequestContext, body: Record<string, unknown>) {
  return request.post('/api/telegram/webhook', { data: { update_id: updateId++, ...body }, headers: { 'X-Telegram-Bot-Api-Secret-Token': HOOK_SECRET! } });
}

function calls(): { method: string; params: Record<string, unknown> }[] {
  if (!existsSync(LOG!)) return [];
  return readFileSync(LOG!, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l) as { method: string; params: Record<string, unknown> });
}

async function openInTelegram(page: Page, telegramId: number, path: string) {
  await page.route('https://telegram.org/**', (r) => r.abort());
  const initData = signInitData({ auth_date: String(Math.floor(Date.now() / 1000)), user: JSON.stringify({ id: telegramId, first_name: 'Kid', language_code: 'ru' }) }, TOKEN!);
  await page.addInitScript((data) => {
    (window as unknown as { Telegram: unknown }).Telegram = {
      WebApp: { initData: data, initDataUnsafe: { user: { language_code: 'ru' } }, ready() {}, expand() {}, close() {} },
    };
  }, initData);
  await page.goto(path);
}

test('teacher sends a set → student practises → teacher sees ratings, progress and history', async ({ page, context, browser }) => {
  test.setTimeout(120_000);
  const id = randomUUID();
  await context.addCookies([{ name: 'lumi_test_teacher', value: `${id}|t-${id.slice(0, 8)}@example.test|${SECRET}`, domain: 'localhost', path: '/', httpOnly: true, sameSite: 'Lax', expires: -1 }]);
  await context.addInitScript(() => localStorage.setItem('lumi:teacher:lang', 'ru'));
  const kid = 600_000 + Math.floor(Math.random() * 300_000);

  // A connected student (invite + the bot button), through the cabinet API.
  const created = await page.request.post('/api/v1/teacher/students', {
    headers: { 'Idempotency-Key': randomUUID() },
    data: { firstName: 'Тимур', level: 'A2', native: 'ru', ui: 'ru', timezone: middayZone(), dailyLimit: 10, active: true },
  });
  const student = (await created.json()) as { id: string };
  const invite = (await (await page.request.post(`/api/v1/teacher/students/${student.id}/invite`, { headers: { 'Idempotency-Key': randomUUID() } })).json()) as { url: string };
  await webhook(page.request, { callback_query: { id: 'cb', from: { id: kid }, data: `i:${new URL(invite.url).searchParams.get('start')}`, message: { message_id: 1, chat: { id: kid, type: 'private' } } } });

  // The library: a new set from two pasted spreadsheet columns.
  await page.goto('/teacher/cards');
  await expect(page.getByText('Наборов пока нет')).toBeVisible();
  await page.getByRole('link', { name: 'Новый набор' }).first().click();
  await page.getByLabel('Название').fill('Домашние животные');
  await page.getByLabel('Язык перевода').selectOption('ru');
  await page.getByTestId('deck-paste-toggle').click();
  await page.getByTestId('deck-paste').fill('look after\tприсматривать за\nfeed\tкормить\nwalk\tвыгуливать\npet\tдомашнее животное\ncage\tклетка');
  await page.getByTestId('deck-paste-add').click();
  await expect(page.getByText('Карточки · 5')).toBeVisible();
  await page.getByTestId('deck-save').click();
  await expect(page).toHaveURL(/\/teacher\/cards\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('heading', { name: 'Домашние животные' })).toBeVisible();

  // Sending: the preview counts new and known words before anything is written.
  const before = calls().length;
  await page.getByTestId('deck-send').click();
  await page.getByTestId('pick-Тимур').click();
  await expect(page.getByTestId('assign-preview')).toContainText('Тимур');
  await expect(page.getByTestId('assign-preview').locator('tbody tr').first()).toContainText('5');
  await page.getByTestId('assign-send').click();
  await expect(page.getByText('Набор выдан')).toBeVisible();
  await expect(page.getByTestId('deck-sendings')).toContainText('0 / 5');

  // One Telegram message with a link to the set, without the words themselves.
  await expect.poll(() => calls().slice(before).find((c) => c.params.chat_id === String(kid))).toBeTruthy();
  const note = calls().slice(before).find((c) => c.params.chat_id === String(kid))!;
  expect(String(note.params.text)).toContain('5');
  expect(String(note.params.text)).not.toContain('look after');

  // The student opens the set from Home and practises it.
  const kidContext = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const kidPage = await kidContext.newPage();
  await openInTelegram(kidPage, kid, '/learn/home');
  await expect(kidPage.getByTestId('decks')).toContainText('Домашние животные');
  await kidPage.getByTestId('decks').getByRole('link').first().click();
  await expect(kidPage.getByTestId('deck-progress')).toContainText('Пройдено 0 из 5');
  await kidPage.getByTestId('deck-practise').click();
  const failures: string[] = [];
  kidPage.on('response', (r) => {
    if (r.url().includes('/api/v1/') && r.status() >= 400) failures.push(`${r.status()} ${r.url()}`);
  });
  for (let i = 0; i < 12; i++) {
    if (await kidPage.getByTestId('results').isVisible()) break;
    await kidPage.getByTestId('card-front').click({ force: true });
    const rate = kidPage.getByTestId(i === 0 ? 'rate-again' : 'rate-good');
    await rate.click();
    await expect(rate).toBeHidden({ timeout: 5000 }).catch(() => {});
  }
  expect(failures).toEqual([]);
  await expect(kidPage.getByTestId('results')).toBeVisible();
  await kidContext.close();

  // The teacher sees the same: set progress, ratings per word and every attempt.
  await page.reload();
  await expect(page.getByTestId('deck-sendings')).toContainText('5 / 5');
  await page.goto(`/teacher/students/${student.id}?tab=words`);
  await expect(page.getByTestId('student-decks')).toContainText('5 / 5');
  await expect(page.getByTestId('cards-table')).toContainText('Знаю');
  await expect(page.getByTestId('cards-table')).toContainText('Не помню');
  await page.getByTestId('cards-table').locator('tbody tr').filter({ hasText: 'Не помню' }).first().click();
  await expect(page.getByTestId('answer-log')).toContainText('Карточка');
  await expect(page.getByTestId('answer-log')).toContainText('Не помню');
});
