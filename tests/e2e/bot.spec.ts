import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { expect, test, type APIRequestContext, type BrowserContext, type Page } from '@playwright/test';
import { signInitData } from '../../src/server/telegram/init-data';
import { middayZone } from './daytime';

/**
 * Stage T2 end to end on a real PostgreSQL: the teacher invites, the webhook binds the student's
 * Telegram, the Mini App signs in with signed initData, a question reaches the teacher's Telegram
 * and the answer comes back. Telegram itself is replaced by LUMI_FAKE_TELEGRAM_LOG (a file of the
 * calls the server would make). Needs DATABASE_URL, LUMI_TEST_AUTH_SECRET, TELEGRAM_BOT_TOKEN,
 * TELEGRAM_WEBHOOK_SECRET, BOT_USERNAME and LUMI_FAKE_TELEGRAM_LOG on the server.
 */
const SECRET = process.env.LUMI_TEST_AUTH_SECRET;
const TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const HOOK_SECRET = process.env.TELEGRAM_WEBHOOK_SECRET;
const LOG = process.env.LUMI_FAKE_TELEGRAM_LOG;
test.skip(!SECRET || !process.env.DATABASE_URL || !TOKEN || !HOOK_SECRET || !LOG, 'Bot e2e needs the T2 server environment');

let updateId = Date.now();

async function teacher(context: BrowserContext) {
  const id = randomUUID();
  await context.addCookies([{ name: 'lumi_test_teacher', value: `${id}|t-${id.slice(0, 8)}@example.test|${SECRET}`, domain: 'localhost', path: '/', httpOnly: true, sameSite: 'Lax', expires: -1 }]);
  await context.addInitScript(() => localStorage.setItem('lumi:teacher:lang', 'ru'));
}

async function webhook(request: APIRequestContext, body: Record<string, unknown>, secret = HOOK_SECRET!) {
  return request.post('/api/telegram/webhook', { data: { update_id: updateId++, ...body }, headers: { 'X-Telegram-Bot-Api-Secret-Token': secret } });
}

const press = (from: number, data: string) => ({ callback_query: { id: `cb${updateId}`, from: { id: from }, data, message: { message_id: 1, chat: { id: from, type: 'private' } } } });
const say = (from: number, text: string) => ({ message: { message_id: updateId, from: { id: from, language_code: 'ru' }, chat: { id: from, type: 'private' }, text } });

function calls(): { method: string; params: Record<string, unknown> }[] {
  if (!existsSync(LOG!)) return [];
  return readFileSync(LOG!, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l) as { method: string; params: Record<string, unknown> });
}

/** Opens the Mini App the way Telegram does: window.Telegram.WebApp with signed initData. */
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

test('webhook rejects a wrong secret', async ({ request }) => {
  expect((await webhook(request, say(1, '/start'), 'wrong')).status()).toBe(403);
  expect((await webhook(request, say(1, '/start'))).status()).toBe(200);
});

test('an unknown Telegram account sees the "not connected" screen and can open the demo', async ({ page }) => {
  await openInTelegram(page, 700_000 + Math.floor(Math.random() * 100_000), '/learn/home');
  await expect(page.getByTestId('access-screen')).toHaveAttribute('data-problem', 'NOT_LINKED');
  await expect(page.getByRole('heading', { name: 'Этот Telegram-аккаунт ещё не подключён' })).toBeVisible();
  await page.getByRole('button', { name: 'Посмотреть демо' }).click();
  await expect(page.getByTestId('access-screen')).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1 }).filter({ hasText: /\S/ }).first()).toBeVisible();
});

test('invite → bind in Telegram → Mini App → question → answer from Telegram', async ({ page, context, browser }) => {
  test.setTimeout(90_000);
  writeFileSync(LOG!, '');
  await teacher(context);
  const kid = 100_000 + Math.floor(Math.random() * 500_000);
  const teacherTg = kid + 1;

  // Teacher: a student and an invite (through the cabinet API with the session cookie).
  const created = await page.request.post('/api/v1/teacher/students', {
    headers: { 'Idempotency-Key': randomUUID() },
    data: { firstName: 'Тимур', level: 'A2', native: 'ru', ui: 'ru', timezone: middayZone(), dailyLimit: 10, active: true },
  });
  expect(created.ok()).toBeTruthy();
  const student = (await created.json()) as { id: string };
  const invite = (await (await page.request.post(`/api/v1/teacher/students/${student.id}/invite`, { headers: { 'Idempotency-Key': randomUUID() } })).json()) as { url: string };
  const token = new URL(invite.url).searchParams.get('start')!;

  // Child: /start shows a confirmation, the button binds the account.
  await webhook(page.request, say(kid, `/start ${token}`));
  expect(calls().at(-1)).toMatchObject({ method: 'sendMessage', params: { reply_markup: { inline_keyboard: [[{ callback_data: `i:${token}` }]] } } });
  expect(String(calls().at(-1)!.params.text)).not.toContain('Тимур');
  await webhook(page.request, press(kid, `i:${token}`));
  expect(String(calls().at(-1)!.params.text)).toContain('Готово');

  // Teacher links their own Telegram from the settings page.
  await page.goto('/teacher/settings');
  await expect(page.getByTestId('telegram-status')).toContainText('Бот @');
  await page.getByRole('button', { name: 'Получить ссылку' }).click();
  const link = await page.getByTestId('teacher-telegram-link').getAttribute('href');
  await webhook(page.request, say(teacherTg, `/start ${new URL(link!).searchParams.get('start')}`));
  await expect(page.getByText('Подключён. Вопросы учеников приходят вам в Telegram.')).toBeVisible({ timeout: 15_000 });

  // Child opens the Mini App inside Telegram and asks a question.
  const kidContext = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const kidPage = await kidContext.newPage();
  await openInTelegram(kidPage, kid, '/learn/home');
  await expect(kidPage.getByRole('heading', { name: /Привет, Тимур!/ })).toBeVisible();
  await kidPage.goto('/learn/questions/new');
  await kidPage.getByRole('button', { name: 'Грамматика' }).click();
  await kidPage.getByLabel('Напиши свой вопрос…').fill('Когда нужен Present Perfect?');
  await kidPage.getByRole('button', { name: 'Отправить' }).click();
  await expect(kidPage).toHaveURL(/\/learn\/questions\/[0-9a-f-]{36}$/);
  const threadId = kidPage.url().split('/').at(-1)!;

  // The teacher's Telegram gets the question with an "Answer" button bound to the thread.
  await expect.poll(() => calls().find((c) => String(c.params.text).includes('Present Perfect'))?.params.chat_id).toBe(String(teacherTg));
  await webhook(page.request, press(teacherTg, `r:${threadId}`));
  await webhook(page.request, say(teacherTg, 'Когда результат важен сейчас.'));
  expect(String(calls().at(-1)!.params.text)).toBe('Ответ отправлен.');

  // The child is notified without the text and sees the answer in the app.
  await expect.poll(() => calls().find((c) => c.params.chat_id === String(kid) && String(c.params.text).includes('ответил'))).toBeTruthy();
  expect(JSON.stringify(calls().filter((c) => c.params.chat_id === String(kid)))).not.toContain('результат важен');
  await kidPage.reload();
  await expect(kidPage.getByText('Когда результат важен сейчас.')).toBeVisible();

  // The cabinet shows the same thread as answered.
  await page.goto('/teacher/messages');
  await expect(page.getByTestId('conversation')).toContainText('Когда результат важен сейчас.');
  await expect(page.getByText('Отвечено').first()).toBeVisible();

  // Pausing the student closes the Mini App at once.
  await page.request.put(`/api/v1/teacher/students/${student.id}/status`, { headers: { 'Idempotency-Key': randomUUID() }, data: { status: 'paused' } });
  await openInTelegram(kidPage, kid, '/learn/home');
  await expect(kidPage.getByTestId('access-screen')).toHaveAttribute('data-problem', 'PROFILE_INACTIVE');
  await kidContext.close();
});

test('the teacher sees the student connect without reloading: status, «Новый», a notice', async ({ page, context, request }) => {
  await teacher(context);
  const kid = 700_000_000 + Math.floor(Math.random() * 1_000_000);
  // The cabinet remembers what it has already shown, so the first visit pops nothing up.
  await page.goto('/teacher/students');
  const created = await page.request.post('/api/v1/teacher/students', {
    headers: { 'Idempotency-Key': randomUUID() },
    data: { firstName: 'Лина', level: 'A2', native: 'uk', ui: 'uk', timezone: 'Europe/Kyiv', dailyLimit: 10, active: true },
  });
  const { id } = (await created.json()) as { id: string };
  await page.goto(`/teacher/students/${id}`);
  await page.getByRole('button', { name: 'Получить ссылку-приглашение' }).click();
  const url = await page.getByTestId('invite-url').inputValue();
  await expect(page.getByTestId('status').first()).toHaveText('Приглашён');

  // The student opens the link and confirms in Telegram, while the teacher's page stays open.
  const token = new URL(url).searchParams.get('start')!;
  expect((await webhook(request, say(kid, `/start ${token}`))).ok()).toBe(true);
  expect((await webhook(request, press(kid, `i:${token}`))).ok()).toBe(true);

  await expect(page.getByTestId('status').first()).toHaveText('Подключён', { timeout: 20_000 });
  await expect(page.getByTestId('linked-at')).toContainText('подключён');
  await expect(page.getByText('Лина подключился(лась) к Lumi')).toBeVisible();
  await page.goto('/teacher/students');
  await expect(page.getByRole('row').filter({ hasText: 'Лина' }).getByTestId('linked-new')).toHaveText('Новый');
});
